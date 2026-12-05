"""Capture the tab change back to the same project after playing Pokémon Blue."""
import argparse
import json
from pathlib import Path
import tempfile
import time

from capture_live import APP
from capture_pokemon import Blue, ROM


class ReturnToWork(Blue):
    def plan(self, name):
        windows=json.loads(self.run(APP,"ls"))["spaces"]
        tab=next(t["id"] for s in windows if s["active"] for t in s["tabs"]
                 if any(term["terminal"]==self.term for term in t["terminals"]))
        def return_to_work():
            self.do("tab.select",{"id":tab})
            state=json.loads(self.run(APP,"ls"))["spaces"]
            if not any(t["active"] and t["id"]==tab for s in state for t in s["tabs"]):
                raise ValueError("Work tab did not become active")
        return 6,[(2,return_to_work)]


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--rom",type=Path,default=ROM)
    args=p.parse_args()
    with tempfile.TemporaryDirectory(prefix="hf-blue-exit-",dir="/tmp") as tmp:
        fixture=ReturnToWork(Path(tmp))
        try:
            fixture.setup(args.rom.expanduser())
            time.sleep(max(0,fixture.boot+13-time.monotonic()))
            fixture.tidy_pane()
            fixture.take("blue-return")
        finally:
            fixture.finish()
