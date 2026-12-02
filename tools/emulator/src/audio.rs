//! Audio output: a cpal stream fed from a jitter-buffered sample queue with
//! DC-blocking and low-pass filtering to tame sample-and-hold aliasing (especially
//! on GBA Direct Sound PCM). If no output device exists (CI, ssh), everything
//! degrades to silent no-ops.

use std::collections::VecDeque;
use std::f32::consts::{FRAC_1_SQRT_2, PI};
use std::sync::{Arc, Mutex};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

/// Cap ~1/3 s of backlog; nominal-rate drift trims here instead of growing.
const QUEUE_CAP: usize = 16_384;
/// Exponential decay per sample on buffer underrun (~1.5 ms fade at 48 kHz)
/// to avoid sharp zero-snap clicks during frame jitter.
const UNDERRUN_DECAY: f32 = 0.985;

/// Per-channel DC blocker + 2nd-order Butterworth low-pass biquad.
#[derive(Clone, Copy)]
struct ChannelFilter {
    dc_r: f32,
    dc_prev_x: f32,
    dc_prev_y: f32,
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl ChannelFilter {
    fn new(sample_rate: u32, cutoff_hz: f32) -> Self {
        let fs = (sample_rate.max(8_000)) as f32;
        let dc_r = (-2.0 * PI * 30.0 / fs).exp();

        // Standard 2nd-order Butterworth low-pass (Q = 1 / sqrt(2)).
        let fc = cutoff_hz.clamp(1_000.0, fs * 0.45);
        let k = (PI * fc / fs).tan();
        let k2 = k * k;
        let norm = 1.0 / (1.0 + k / FRAC_1_SQRT_2 + k2);
        let b0 = k2 * norm;
        let b1 = 2.0 * b0;
        let b2 = b0;
        let a1 = 2.0 * (k2 - 1.0) * norm;
        let a2 = (1.0 - k / FRAC_1_SQRT_2 + k2) * norm;

        Self {
            dc_r,
            dc_prev_x: 0.0,
            dc_prev_y: 0.0,
            b0,
            b1,
            b2,
            a1,
            a2,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        // 1) DC blocker
        let hp = x - self.dc_prev_x + self.dc_r * self.dc_prev_y;
        self.dc_prev_x = x;
        self.dc_prev_y = hp;

        // 2) Direct Form II transposed biquad low-pass
        let y = self.b0 * hp + self.z1;
        self.z1 = self.b1 * hp - self.a1 * y + self.z2;
        self.z2 = self.b2 * hp - self.a2 * y;
        y.clamp(-1.0, 1.0)
    }
}

struct AudioQueue {
    buf: VecDeque<(f32, f32)>,
    prebuffer: usize,
    primed: bool,
    last: (f32, f32),
}

impl AudioQueue {
    fn new(sample_rate: u32) -> Self {
        // ~25 ms (~1.5 frames) absorbs normal frame-loop jitter without noticeable latency.
        let prebuffer = (sample_rate as usize / 40).clamp(512, 2048);
        Self {
            buf: VecDeque::with_capacity(prebuffer * 2),
            prebuffer,
            primed: false,
            last: (0.0, 0.0),
        }
    }

    fn push(&mut self, sample: (f32, f32)) {
        self.buf.push_back(sample);
        while self.buf.len() > QUEUE_CAP {
            self.buf.pop_front();
        }
    }

    fn pop(&mut self) -> (f32, f32) {
        if !self.primed {
            if self.buf.len() >= self.prebuffer {
                self.primed = true;
            } else {
                self.last.0 *= UNDERRUN_DECAY;
                self.last.1 *= UNDERRUN_DECAY;
                return self.last;
            }
        }
        if let Some(s) = self.buf.pop_front() {
            self.last = s;
            s
        } else {
            self.primed = false;
            self.last.0 *= UNDERRUN_DECAY;
            self.last.1 *= UNDERRUN_DECAY;
            self.last
        }
    }
}

pub struct Audio {
    queue: Arc<Mutex<AudioQueue>>,
    filters: Mutex<(ChannelFilter, ChannelFilter)>,
    _stream: Option<cpal::Stream>,
    pub sample_rate: u32,
}

impl Audio {
    pub fn with_lowpass(cutoff_hz: f32) -> Self {
        let queue = Arc::new(Mutex::new(AudioQueue::new(48_000)));
        let (stream, sample_rate) = Self::open_stream(queue.clone()).unzip();
        let rate = sample_rate.unwrap_or(48_000);
        if let Ok(mut q) = queue.lock() {
            q.prebuffer = (rate as usize / 40).clamp(512, 2048);
        }
        let f = ChannelFilter::new(rate, cutoff_hz);
        Self {
            queue,
            filters: Mutex::new((f, f)),
            _stream: stream,
            sample_rate: rate,
        }
    }

    fn open_stream(queue: Arc<Mutex<AudioQueue>>) -> Option<(cpal::Stream, u32)> {
        let device = cpal::default_host().default_output_device()?;
        let config = device.default_output_config().ok()?;
        let rate = config.sample_rate().0;
        let channels = config.channels() as usize;
        let stream = device
            .build_output_stream(
                &config.into(),
                move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    let mut q = queue.lock().unwrap();
                    for frame in data.chunks_mut(channels) {
                        let (l, r) = q.pop();
                        frame[0] = l;
                        if channels > 1 {
                            frame[1] = r;
                        }
                    }
                },
                |_err| {},
                None,
            )
            .ok()?;
        stream.play().ok()?;
        Some((stream, rate))
    }

    /// Filter and queue a frame's worth of samples, dropping the oldest past the cap.
    pub fn push(&self, samples: &mut Vec<(f32, f32)>) {
        let mut f = self.filters.lock().unwrap();
        let mut q = self.queue.lock().unwrap();
        for (l, r) in samples.drain(..) {
            q.push((f.0.process(l), f.1.process(r)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_removes_dc_offset_and_attenuates_high_frequency_aliasing() {
        let mut f_dc = ChannelFilter::new(48_000, 6_500.0);
        // Constant +0.5 DC offset settles near 0.
        let mut out = 0.0;
        for _ in 0..4000 {
            out = f_dc.process(0.5);
        }
        assert!(out.abs() < 0.01, "DC offset remained: {out}");

        // Nyquist-like square/alternating buzz (+1 / -1 at 24 kHz) is strongly attenuated.
        let mut f_hf = ChannelFilter::new(48_000, 6_500.0);
        let mut peak = 0.0f32;
        for i in 0..500 {
            let s = if i % 2 == 0 { 1.0 } else { -1.0 };
            let y = f_hf.process(s);
            if i > 100 {
                peak = peak.max(y.abs());
            }
        }
        assert!(peak < 0.05, "High-frequency aliasing peak too high: {peak}");
    }

    #[test]
    fn queue_prebuffers_and_decays_smoothly_on_underrun() {
        let mut q = AudioQueue::new(48_000);
        // Below prebuffer threshold: holds/decays smoothly from 0 without popping.
        for _ in 0..100 {
            q.push((0.8, 0.8));
        }
        assert_eq!(q.pop(), (0.0, 0.0));

        // Fill past prebuffer: drains queued samples cleanly.
        for _ in 0..q.prebuffer {
            q.push((0.8, 0.8));
        }
        let first = q.pop();
        assert!((first.0 - 0.8).abs() < 1e-6);

        // Drain to empty, then verify smooth decay instead of instant jump to 0.
        while q.buf.len() > 1 {
            q.pop();
        }
        let last_real = q.pop();
        assert!((last_real.0 - 0.8).abs() < 1e-6);
        let after = q.pop();
        assert!(
            after.0 > 0.7 && after.0 < 0.8,
            "expected smooth decay, got {after:?}"
        );
    }
}
