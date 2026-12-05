import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image
import soundfile as sf

import film
from check_film import check_music
import pointer
import render
import score
import voice
from cue import mix_feature


class FeatureTests(unittest.TestCase):
    def test_cuts_use_every_frame_once(self):
        scene={"cut":[{"clip":"one","weight":.3},{"clip":"two","weight":.4},{"card":"outro","weight":.3}]}
        cuts=list(film.spans(scene,301))
        self.assertEqual([n for _,n in cuts],[90,121,90])
        self.assertEqual(film.source_window({"clip":"one"},12,7),(0,7,1.0))
        with self.assertRaises(ValueError):
            film.source_window({"clip":"one"},2,12)
        with self.assertRaises(ValueError):
            film.source_window({"clip":"one","in":10,"out":14},12,4)

    def test_real_motion_survives_time_remap(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"test-pattern.mp4"
            subprocess.run([film.FF,"-v","error","-f","lavfi","-i","testsrc2=s=320x180:r=16:d=1",
                            "-c:v","libx264","-pix_fmt","yuv420p",str(p)],check=True)
            c={"clip":"test-pattern","in":.1,"out":.9,"crop":[.2,.1,.7,.8]}
            with patch.object(film,"FRAME",(320,180)):
                frames=list(film.video_frames(p,c,16))
            self.assertEqual(len(frames),16)
            self.assertFalse(np.array_equal(frames[0], frames[-1]))

    def test_longer_reading_does_not_move_the_play_action_relative_to_the_music(self):
        scene={"shot":"sound","audition":{"seconds":4.5},"cut":[{"clip":"controls"},
               {"clip":"browse"},{"clip":"press-play","during":"audition"}]}
        for total in (350,481):
            durations=[n for _,n in film.spans(scene,total)]
            self.assertEqual(durations[-1],108)
            self.assertEqual(sum(durations),total)

    def test_play_trim_comes_from_the_recorded_frame_not_the_requested_click(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"player.mp4"
            path.with_suffix(".json").write_text('{"decoded_cues":{"fps":24,"play":258,"stop":366}}')
            got=film.recorded_marks({"in_mark":"play","out_mark":"stop"},path)
            self.assertEqual((got["in"],got["out"]),(10.75,15.25))
            with self.assertRaises(ValueError):
                film.recorded_marks({"in_mark":"play","in":10},path)

    def test_no_fallback_to_old_stills(self):
        scene={"shot":"routes","cut":[{"clip":"not-a-recording"}]}
        with tempfile.TemporaryDirectory() as d, self.assertRaises(FileNotFoundError):
            film.plan([render.Shot(scene,0,voice.SR*4)],Path(d))

    def test_sound_audition_is_exactly_one_local_excerpt_after_speech(self):
        sr=voice.SR
        spec={"file":"song.wav","seconds":4.5,"title":"Test song"}
        sh=render.Shot({"shot":"sound","audition":spec},0,8*sr,lines=[0])
        speech=np.ones(3*sr,dtype="f")*.18
        t=np.arange(round(spec["seconds"]*sr))/sr
        song=np.column_stack([np.sin(t*1731),np.cos(t*621)])*.25
        bed=np.full((sh.end,2),.03,dtype="f")
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/spec["file"]
            with self.assertRaises(FileNotFoundError):
                mix_feature(bed.copy(),[sh],[(0,speech)],Path(d))
            sf.write(path,song,sr,subtype="FLOAT")
            mixed,(event,)=mix_feature(bed.copy(),[sh],[(0,speech)],Path(d))
            start=sh.end-len(t)
            self.assertEqual((event["start_sample"],event["samples"]),(start,len(t)))
            np.testing.assert_array_equal(mixed[:start],bed[:start])
            for ch in range(2):
                self.assertGreater(np.corrcoef(mixed[start+sr:start+3*sr,ch],song[sr:3*sr,ch])[0,1],.9999)
            wav=Path(d)/"mix.wav"
            movie=Path(d)/"audio.mp4"
            sf.write(wav,mixed,sr)
            subprocess.run([film.FF,"-v","error","-i",str(wav),"-ar","48000","-c:a","aac",
                            "-b:a","208k",str(movie)],check=True)
            check_music(movie,Path(d),event)
            with self.assertRaisesRegex(ValueError,"too short"):
                mix_feature(bed.copy(),[sh],[(0,np.zeros(sr*4))],Path(d))
            sf.write(path,song[:sr],sr)
            with self.assertRaisesRegex(ValueError,"expected"):
                mix_feature(bed.copy(),[sh],[(0,speech)],Path(d))

    def test_pointer_rests_on_a_click_and_hides_between_runs(self):
        track=[[1,.2,.2],[2,.5,.5,"click"],[3,.9,.9],[3.5,.9,.9,"hide"],[6,.1,.1],[7,.1,.1,"hide"]]
        self.assertIsNone(pointer.state(track,.5))
        self.assertIsNone(pointer.state(track,4.5))
        x,y,_,press,ring=pointer.state(track,2+(pointer.PRESS+pointer.DWELL)/2)
        self.assertEqual((x,y,press),(.5,.5,0))
        self.assertEqual(ring[1:],(.5,.5))
        self.assertEqual(pointer.state(track,6.5)[:2],(.1,.1))
        x,y,*_=pointer.state(track,2.6)
        self.assertTrue(.5<x<.9 and .5<y<.95)

    def test_pointer_lands_on_the_cropped_control(self):
        frame=Image.new("RGB",film.FRAME,"black")
        with patch.object(pointer,"edit",return_value={"tracks":{"take":[[0,.75,.25,"click"],[1,.75,.25,"hide"]]},
                                                         "keys":{"take":[[0,"⌃ ⇧ 2","Changes"]]}}):
            out=pointer.overlay(frame,"take",.05,[.5,0,.5,.5],(1920,1080))
        # The crop shows the top-right quarter, so (.75, .25) is the frame's centre.
        cx,cy=film.FRAME[0]//2,film.FRAME[1]//2
        self.assertNotEqual(out.getpixel((cx+4,cy+12)),(0,0,0))
        self.assertEqual(out.getpixel((cx-60,cy-60)),(0,0,0))
        self.assertNotEqual(out.getpixel((cx,film.FRAME[1]-78)),(0,0,0))

    def test_score_is_continuous_steps_aside_for_the_audition_and_ends_on_the_card(self):
        sr=voice.SR
        n=30*sr; gap=(18*sr,23*sr)
        music=score.compose(n,cue_gap=gap)
        self.assertEqual(music.shape,(n,2))
        np.testing.assert_array_equal(music[gap[0]:gap[1]],0)
        self.assertGreater(np.abs(music[2*sr:16*sr]).max(),.02)
        self.assertGreater(np.abs(music[n-int(2.5*sr):n-sr]).max(),.005,"the cadence rings into the card")
        np.testing.assert_array_equal(music,score.compose(n,cue_gap=gap),"deterministic")
        sh=render.Shot({"shot":"x"},0,n)
        line=np.full(sr,.1,dtype="f")
        mixed=score.feature_bed([sh],[(5*sr,line)])
        alone=score.compose(n)
        np.testing.assert_allclose(mixed[5*sr+sr//2]-line[0],alone[5*sr+sr//2]*score.LEVEL*.42,atol=1e-6)


if __name__=="__main__":
    unittest.main()
