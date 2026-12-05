// Window-only, no audio, no pointer. Called by capture_live.py with the PID and
// bundle ID of its newly launched private Herdr, never the active/front window.
import AVFoundation
import AppKit
import CoreMedia
import Foundation
import ScreenCaptureKit

enum Failure: Error { case input, noWindow, writer, noImage }

final class Sink: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let lock = NSLock()
    var latest: CVPixelBuffer?
    var count = 0
    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
                          as? [[SCStreamFrameInfo: Any]])?.first,
              let status = info[.status] as? Int, status == SCFrameStatus.complete.rawValue,
              let pb = CMSampleBufferGetImageBuffer(sample) else { return }
        lock.lock(); latest = pb; count += 1; lock.unlock()
    }
    func image() -> CVPixelBuffer? {
        lock.lock(); defer { lock.unlock() }; return latest
    }
}

@main struct Capture {
    @MainActor static func main() async {
        // ScreenCaptureKit's independent-window filter queries display bounds.
        // A command-line process lacks the usual AppKit CGS initialization.
        _ = NSApplication.shared
        _ = NSScreen.screens
        do { try await record() }
        catch { FileHandle.standardError.write(Data("\(error)\n".utf8)); exit(1) }
    }

    static func record() async throws {
        let a = CommandLine.arguments
        guard a.count >= 6, let pid = Int32(a[1]), pid > 0 else { throw Failure.input }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
        guard CGPreflightScreenCaptureAccess(),
              let exe = NSRunningApplication(processIdentifier: pid)?.executableURL?.resolvingSymlinksInPath(),
              Bundle(url: exe.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent())?
                  .bundleIdentifier == a[5] else { throw Failure.input }
        let candidates = content.windows.filter {
            $0.owningApplication?.processID == pid
                && $0.windowLayer == 0 && $0.frame.width > 500 && $0.frame.height > 300
        }
        guard candidates.count == 1, let win = candidates.first else { throw Failure.noWindow }
        guard let seconds = Int(a[2]), let fps = Int32(a[3]), seconds >= 1, fps > 0 else { throw Failure.input }
        let filter = SCContentFilter(desktopIndependentWindow: win)
        let cfg = SCStreamConfiguration()
        let w = 1920, h = 2 * Int((CGFloat(w) * win.frame.height / win.frame.width / 2).rounded())
        cfg.width = w; cfg.height = h
        cfg.pixelFormat = kCVPixelFormatType_32BGRA
        cfg.minimumFrameInterval = CMTime(value: 1, timescale: fps)
        cfg.queueDepth = 5; cfg.showsCursor = false; cfg.capturesAudio = false
        if #available(macOS 14.0, *) {
            cfg.ignoreShadowsSingleWindow = true
            cfg.ignoreGlobalClipSingleWindow = true
            cfg.presenterOverlayPrivacyAlertSetting = .never
        }
        if #available(macOS 14.2, *) { cfg.includeChildWindows = false }
        let sink = Sink()
        let stream = SCStream(filter: filter, configuration: cfg, delegate: sink)
        let q = DispatchQueue(label: "herdrmon.private.window")
        try stream.addStreamOutput(sink, type: .screen, sampleHandlerQueue: q)
        let url = URL(fileURLWithPath: a[4])
        let writer = try AVAssetWriter(url: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 20_000_000,
                                               AVVideoMaxKeyFrameIntervalKey: fps,
                                               AVVideoAllowFrameReorderingKey: false],
        ])
        input.expectsMediaDataInRealTime = true
        let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? Failure.writer }
        writer.startSession(atSourceTime: .zero)
        try await stream.startCapture()
        for _ in 0..<150 {
            if sink.image() != nil { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        guard sink.image() != nil else { throw Failure.noImage }
        print("READY \(w) \(h)"); fflush(stdout)
        let start = DispatchTime.now().uptimeNanoseconds
        for n in 0..<(seconds * Int(fps)) {
            let target = start + UInt64(n) * 1_000_000_000 / UInt64(fps)
            let now = DispatchTime.now().uptimeNanoseconds
            if target > now { try await Task.sleep(nanoseconds: target - now) }
            while !input.isReadyForMoreMediaData {
                if writer.status == .failed { throw writer.error ?? Failure.writer }
                try await Task.sleep(nanoseconds: 1_000_000)
            }
            guard let image = sink.image(),
                  adapter.append(image, withPresentationTime: CMTime(value: Int64(n), timescale: fps))
            else { throw writer.error ?? Failure.writer }
        }
        try await stream.stopCapture()
        writer.endSession(atSourceTime: CMTime(value: Int64(seconds), timescale: 1))
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? Failure.writer }
        print("SAMPLES \(sink.count)")
    }
}
