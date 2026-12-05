import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

import render
import voice


class DemoTests(unittest.TestCase):
    def test_editing_one_line_detaches_only_its_take(self):
        with tempfile.TemporaryDirectory() as d, patch.object(voice, "WORK", Path(d)):
            text = "Une vraie prise."
            x = np.sin(np.arange(voice.SR*4)*.03).astype("float32")*.42
            src = Path(d)/"source.wav"
            voice.write_wave(src, x)
            voice.reference("fr", src, text)
            voice.write_wave(voice.take_file("fr", text), x)
            v = voice.Voices("fr")
            self.assertEqual(v.line(text), voice.take_file("fr", text))
            first = v.path("Nouveau texte.")
            self.assertFalse(first.exists())
            voice.reference("fr", src, "Une transcription corrigée.")
            v = voice.Voices("fr")
            self.assertNotEqual(first, v.path("Nouveau texte."))
            self.assertEqual(v.line(text), voice.take_file("fr", text))

    def test_respelling_changes_only_the_reading(self):
        with tempfile.TemporaryDirectory() as d, patch.object(voice, "WORK", Path(d)):
            text = "Inside a Herdr pane."
            x = np.sin(np.arange(voice.SR*4)*.03).astype("float32")*.42
            src = Path(d)/"source.wav"
            voice.write_wave(src, x)
            voice.reference("en", src, "Reference.")
            v = voice.Voices("en")
            say = {"Herdr pane": "Herder pane"}
            self.assertEqual(voice.spoken(text, say), "Inside a Herder pane.")
            self.assertEqual(v.path(text, say={}), v.path(text))
            self.assertNotEqual(v.path(text, say=say), v.path(text))
            self.assertEqual(v.path(text, say=say), v.path("Inside a Herder pane."))
            voice.write_wave(voice.take_file("en", text), x)
            self.assertEqual(v.line(text, say=say), voice.take_file("en", text))

    def test_caption_text_roundtrips_and_cues_cover_audio(self):
        x = np.sin(np.arange(voice.SR*6)*.04)
        for scene in voice.story():
            for loc in ("en", "fr"):
                for text in scene[loc]["lines"]:
                    cues = render.caption_cues(text, x)
                    self.assertEqual(" ".join(p for _, _, p in cues), text)
                    self.assertEqual((cues[0][0], cues[-1][1]), (0, len(x)))
                    for i,(b,e,p) in enumerate(cues):
                        self.assertLess(b,e)
                        self.assertLessEqual(len(p), 74)
                        if i: self.assertEqual(b,cues[i-1][1])

    def test_timing_tracks_real_pickup_length_without_touching_other_language(self):
        with tempfile.TemporaryDirectory() as d, patch.object(voice, "WORK", Path(d)):
            scenes = voice.story()[0:2]
            for s in scenes:
                for l in ("en","fr"):
                    for text in s[l]["lines"]:
                        voice.write_wave(voice.take_file(l,text), np.ones(voice.SR,dtype="f")*.4)
            fr, _ = render.timeline("fr",scenes=scenes)
            en, _ = render.timeline("en",scenes=scenes)
            voice.write_wave(voice.take_file("en",scenes[0]["en"]["lines"][0]),
                             np.ones(voice.SR*2,dtype="f")*.4)
            updated, waves = render.timeline("en",scenes=scenes)
            self.assertEqual(updated[1].start-en[1].start,voice.SR)
            self.assertEqual(fr,render.timeline("fr",scenes=scenes)[0])
            self.assertEqual(render.soundtrack(updated,waves).shape,(updated[-1].end,2))


if __name__ == "__main__":
    unittest.main()
