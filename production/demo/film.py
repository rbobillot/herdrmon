"""English feature master. Cut real recordings to the measured narration timeline."""
import argparse
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess as sp
import tempfile

from PIL import Image, ImageDraw
import soundfile as sf
from imageio_ffmpeg import get_ffmpeg_exe

from cue import mix_feature
import pointer
import score
from picture import (DEEP, GOLD, INK, MINT, MUTED, PAPER, ROOT, SIZE, Picture,
                     caption_plate, mark, native, paste, rect, text)
from render import FPS, SR, stamp, soundtrack, timeline
from voice import HERE, WORK

FF = get_ffmpeg_exe()
MEDIA = WORK / "footage"
STEM = "Herdrmon-Feature-EN"
FRAME = (1888, 866)


def load_edit():
    return json.loads((HERE / "film.json").read_text())


@lru_cache(maxsize=64)
def source_size(file):
    p = sp.run([FF,"-hide_banner","-i",str(file)],capture_output=True,text=True)
    m = re.search(r"Video:.*?(\d{2,5})x(\d{2,5})",p.stderr)
    if not m:
        raise ValueError(f"No readable video size: {file}")
    return int(m.group(1)),int(m.group(2))


@lru_cache(maxsize=64)
def source_info(file):
    p = sp.run([FF,"-hide_banner","-i",str(file)],capture_output=True,text=True)
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)",p.stderr)
    if not m or "Video:" not in p.stderr:
        raise ValueError(f"No readable video track: {file}")
    h,mins,s = m.groups()
    return int(h)*3600+int(mins)*60+float(s)


def spans(shot, frames, reserved_frames=None):
    cuts=shot["cut"]
    # Pin the visible Play action to the excerpt instead of letting edits to
    # the spoken copy slide the button change away from the first note.
    pinned=[i for i,c in enumerate(cuts) if "during" in c]
    reserved=0
    if pinned:
        if pinned!=[len(cuts)-1] or len(cuts)<2 or cuts[-1]["during"]!="audition":
            raise ValueError(f"Only the last cut can follow the music audition in {shot['shot']}")
        reserved=round(shot["audition"]["seconds"]*FPS) if reserved_frames is None else reserved_frames
        if not 0<reserved<frames:
            raise ValueError("The soundtrack audition does not fit the chapter")
    intro=cuts[:-1] if pinned else cuts
    weights=[x.get("weight",1) for x in intro]
    if not intro or not all(math.isfinite(w) and w>0 for w in weights):
        raise ValueError(f"Bad cut weights for {shot['shot']}")
    used=0
    for i,c in enumerate(intro):
        end=round((frames-reserved)*sum(weights[:i+1])/sum(weights))
        if end<=used:
            raise ValueError("A picture cut is shorter than one frame")
        yield c,end-used
        used=end
    if pinned:
        yield cuts[-1],reserved


def source_window(c, seconds, requested):
    first=float(c.get("in",0))
    available=float(c.get("out",seconds))-first
    if not 0<=first<seconds or not 0<available<=seconds-first+.03:
        raise ValueError(f"Source trim outside {seconds:.2f}s: {c}")
    # Either keep normal speed or use the declared excerpt. Never loop a short
    # take to masquerade as a longer recording. Recut or record a longer take.
    length=min(available,requested) if "out" not in c else available
    speed=length/requested
    if not .48<=speed<=2.1:
        raise ValueError(f"{c['clip']}: {length:.2f}s of action for {requested:.2f}s on screen ({speed:.2f}×); recut this shot")
    return first,length,speed


def recorded_marks(cut, path):
    """Resolve visible UI events from the recording's frame measurements, not click-request time."""
    if not any(k in cut for k in ("in_mark","out_mark")):
        return cut
    labels=json.loads(path.with_suffix(".json").read_text())["decoded_cues"]
    result=dict(cut)
    for bound in ("in","out"):
        key=bound+"_mark"
        if key in cut:
            if bound in cut:
                raise ValueError(f"{path.name}: choose a time or a measured frame for {bound}")
            result[bound]=labels[cut[key]]/labels["fps"]
    return result


def video_frames(path, c, frames):
    first,length,speed=source_window(c,source_info(path),frames/FPS)
    x,y,w,h = c.get("crop",(0,0,1,1))
    if min(x,y)<0 or min(w,h)<=0 or x+w>1.00001 or y+h>1.00001:
        raise ValueError(f"Invalid normalized crop: {c}")
    fw,fh=FRAME
    filt=(f"crop=trunc(iw*{w}/2)*2:trunc(ih*{h}/2)*2:iw*{x}:ih*{y},"
          f"setpts=(PTS-STARTPTS)/{speed:.10f},fps={FPS},"
          f"scale={fw}:{fh}:force_original_aspect_ratio=decrease:flags=lanczos,"
          f"pad={fw}:{fh}:(ow-iw)/2:(oh-ih)/2:color=0x102522,setsar=1,"
          "tpad=stop_mode=clone:stop_duration=0.4")
    args=[FF,"-nostdin","-v","error","-ss",str(first),"-t",str(length),"-i",str(path),
          "-an","-vf",filt,"-frames:v",str(frames),"-threads","2","-pix_fmt","rgb24","-f","rawvideo","-"]
    with sp.Popen(args,stdout=sp.PIPE) as p:
        try:
            n=fw*fh*3
            for _ in range(frames):
                b=p.stdout.read(n)
                if len(b)!=n:
                    raise ValueError(f"Short decoded video: {path.name}")
                yield Image.frombytes("RGB",FRAME,b)
            p.stdout.close()
            if p.wait():
                raise ValueError(f"Decoder failed: {path}")
        finally:
            if p.poll() is None: p.kill()


@lru_cache(maxsize=32)
def plate(label, index, total):
    im=Image.new("RGB",SIZE,INK)
    d=ImageDraw.Draw(im)
    mark(d,43,23,4,MINT)
    text(d,96,50,"HERDRMON",31,PAPER,"pixel")
    text(d,321,49,"/  FIELD GUIDE",23,MUTED,"pixel")
    text(d,1875,49,f"{label}     {index+1:02} / {total:02}",25,PAPER,"pixel","rs")
    rect(d,32,69,1856,2,"#365c50")
    return im


@lru_cache(maxsize=1)
def variations():
    im=Image.new("RGB",FRAME,INK)
    d=ImageDraw.Draw(im)
    for j,(asset,label) in enumerate((("treecko-front.png","REGULAR"),("treecko-front-shiny.png","SHINY"))):
        x=145+j*830
        rect(d,x,57,764,739,DEEP)
        p=native("mons/"+asset)
        p=p.crop(p.getbbox())
        p=p.resize((p.width*11,p.height*11),Image.Resampling.NEAREST)
        paste(im,p,x+(764-p.width)//2,400-p.height//2)
        text(d,x+382,721,label,48,GOLD if j else MINT,"pixel","ms")
    return im


def annotate(im, caption, elapsed, total, inset=True):
    if caption:
        cap=caption_plate(caption)
        if inset:
            h=min(105,cap.height)
            cap=cap.resize((round(cap.width*h/cap.height),h),Image.Resampling.LANCZOS)
        paste(im,cap,(SIZE[0]-cap.width)//2,1054-cap.height)
    if inset:
        d=ImageDraw.Draw(im); rect(d,32,1069,1856,3,"#33594a")
        rect(d,32,1069,1856*elapsed/total,3,MINT)


def plan(shots, media):
    decisions=[]
    identities={}
    for i,sh in enumerate(shots):
        start=math.ceil(sh.start*FPS/SR); end=math.ceil(sh.end*FPS/SR)
        reserved=None
        if "audition" in sh.scene:
            play_sample=sh.end-round(sh.scene["audition"]["seconds"]*SR)
            reserved=end-round(play_sample*FPS/SR)
        for cut,count in spans(sh.scene,end-start,reserved):
            entry={"shot":sh.scene["shot"],"chapter":i+1,"start_frame":start,"frames":count}
            if "clip" in cut:
                path=media/(cut["clip"]+".mp4")
                if not path.is_file():
                    raise FileNotFoundError(f"Missing live recording {path}; no still-image fallback")
                if path not in identities:
                    with path.open("rb") as file:
                        identities[path]=hashlib.file_digest(file,"sha256").hexdigest()
                first,length,speed=source_window(recorded_marks(cut,path),source_info(path),count/FPS)
                entry.update(source=path.name,source_in=round(first,4),source_seconds=round(length,4),
                             source_sha256=identities[path],speed=round(speed,3),crop=cut.get("crop",[0,0,1,1]))
            elif cut.get("card") in ("outro","variations"):
                entry["art_card"]=cut["card"]
            else:
                raise ValueError(f"Unknown picture cut: {cut}")
            decisions.append(entry)
            start+=count
    return decisions


def check_chapters(movie, scenes):
    p=sp.run([FF,"-v","error","-i",str(movie),"-map_chapters","0","-f","ffmetadata","-"],
             check=True,capture_output=True,text=True)
    names=[re.search(r"^title=(.*)$",c,re.M) for c in p.stdout.split("[CHAPTER]")[1:]]
    if [m.group(1) if m else None for m in names] != [s["en"]["title"] for s in scenes]:
        raise ValueError(f"Chapter names did not survive the MP4 mux: {movie}")


def export(media, out, pace, music="gen3"):
    script=HERE/"film.json"
    content=script.read_bytes()
    scenes=json.loads(content)
    shots,waves=timeline("en",pace,scenes)
    sec=shots[-1].end/SR
    if not 120<=sec<=180:
        raise ValueError(f"Feature is {sec:.2f}s; adjust copy or pace to fit 2–3 minutes")
    edit=plan(shots,media)
    totalframes=sum(c["frames"] for c in edit)
    live=sum(c["frames"] for c in edit if "source" in c)/totalframes
    if live<=.5: raise ValueError("A majority of the film must be real footage")
    print(f"{sec:.2f}s, {live:.1%} live capture, {len(scenes)} chapters",flush=True)
    out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out,prefix=".film-") as tmp:
        tmp=Path(tmp); audio=tmp/"mix.wav"; video=tmp/(STEM+".mp4")
        bed=score.feature_bed(shots,waves) if music=="gen3" else soundtrack(shots,waves)
        mix,auditions=mix_feature(bed,shots,waves,media)
        sf.write(audio,mix,SR,subtype="FLOAT")
        for event in auditions:
            sh=next(sh for sh in shots if sh.scene["shot"]==event["shot"])
            start=event["start_sample"]
            sh.cues.append((start,start+event["samples"],f"[Music: {event['title']}]"))
        srt=tmp/(STEM+".srt")
        cues=[cue for sh in shots for cue in sh.cues]
        srt.write_text("\n\n".join(f"{i}\n{stamp(b)} --> {stamp(e)}\n{p}" for i,(b,e,p) in enumerate(cues,1))+"\n")
        chapters=tmp/"chapters.txt"
        chapters.write_text(";FFMETADATA1\n"+"".join(
            f"[CHAPTER]\nTIMEBASE=1/{SR}\nSTART={sh.start}\nEND={sh.end}\ntitle={sh.scene['en']['title']}\n"
            for sh in shots))
        cmd=[FF,"-nostdin","-v","error","-f","rawvideo","-pix_fmt","rgb24","-s","1920x1080",
             "-r",str(FPS),"-i","-","-i",str(audio),"-f","ffmetadata","-i",str(chapters),
             "-map","0:v","-map","1:a","-map_chapters","2","-map_metadata","2",
             "-vf","scale=out_color_matrix=bt709","-c:v","libx264","-preset","veryfast","-crf","17",
             "-pix_fmt","yuv420p","-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709",
             "-af","aresample=48000,alimiter=limit=0.83:level=false:latency=true","-c:a","aac","-b:a","208k",
             "-metadata:s:a:0","language=eng","-metadata","title=Herdrmon — A field guide","-movflags","+faststart",str(video)]
        pic=Picture("en")
        with sp.Popen(cmd,stdin=sp.PIPE) as dest:
            try:
                for take in edit:
                    i=take["chapter"]-1; sh=shots[i]; n=take["frames"]
                    print(f"{take['shot']}: {take.get('source') or take['art_card']} ({n/FPS:.1f}s)",flush=True)
                    if "source" in take:
                        c={"clip":take["source"],"in":take["source_in"],
                           "out":take["source_in"]+take["source_seconds"],"crop":take["crop"]}
                        seq=video_frames(media/take["source"],c,n)
                    else:
                        seq=(None for _ in range(n))
                    for j,frame in enumerate(seq):
                        sample=(take["start_frame"]+j)*SR//FPS
                        t=(sample-sh.start)/SR
                        cap=next((p for b,e,p in sh.cues if b<=sample<e),"")
                        if take.get("art_card")=="outro":
                            im=pic.frame(sh.scene,i,len(scenes),t,(sh.end-sh.start)/SR,0,cap)
                        else:
                            if frame is not None:
                                frame=pointer.overlay(frame,Path(take["source"]).stem,
                                                      take["source_in"]+j*take["source_seconds"]/n,
                                                      take["crop"],source_size(media/take["source"]))
                            im=plate(sh.scene["label"],i,len(scenes)).copy()
                            im.paste(variations() if frame is None else frame,(16,77))
                            annotate(im,cap,sample/SR,sec)
                        dest.stdin.write(im.tobytes())
                dest.stdin.close()
                if dest.wait(): raise RuntimeError("Encoder failed")
            except BaseException:
                dest.kill()
                raise
        sp.run([FF,"-v","error","-xerror","-i",str(video),"-map","0:v:0","-map","0:a:0","-f","null","-"],check=True)
        check_chapters(video,scenes)
        for name,expected in {c["source"]:c["source_sha256"] for c in edit if "source" in c}.items():
            with (media/name).open("rb") as file:
                if hashlib.file_digest(file,"sha256").hexdigest()!=expected:
                    raise ValueError(f"{name} changed during this edit. Render again with the finished take.")
        if script.read_bytes()!=content:
            raise ValueError("Script changed during the render; the earlier cut was not published.")
        edl=tmp/(STEM+".edit.json")
        edl.write_text(json.dumps({"fps":FPS,"seconds":sec,"live_fraction":live,"pace":pace,"score":music,
                                   "script_sha256":hashlib.sha256(content).hexdigest(),
                                   "cuts":edit,"auditions":auditions},indent=2)+"\n")
        for f in (srt,edl,video): f.replace(out/f.name)
    print(out/video.name)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",type=Path,default=Path.home()/"Downloads/Herdrmon-Demo")
    p.add_argument("--footage",type=Path,default=MEDIA)
    p.add_argument("--pace",type=float,default=1.)
    p.add_argument("--narration-only",action="store_true")
    p.add_argument("--score",choices=("gen3","plucks"),default="gen3",help="original Gen 3-style score, or the quiet plucked bed")
    a=p.parse_args()
    if a.narration_only:
        for sh in timeline("en",a.pace,load_edit())[0]:
            print(f"{sh.start/SR:6.2f} – {sh.end/SR:6.2f}   {sh.scene['shot']}")
    else:
        export(a.footage,a.out,a.pace,a.score)
