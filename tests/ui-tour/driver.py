"""Small helper around uiautomator2: find by visible text or accessibility
label, tap, type, take numbered screenshots and record the screen."""
import json
import subprocess
import threading
import time
from pathlib import Path

import uiautomator2 as u2

PKG = "com.shiftlogichq.pantryrun"


def adb(*args, timeout=60):
    return subprocess.run(["adb", *args], capture_output=True, text=True, timeout=timeout).stdout


class Tour:
    def __init__(self, out):
        self.out = Path(out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.d = u2.connect()
        self.d.settings["wait_timeout"] = 6
        self.n = 0
        self.problems = []

    def shot(self, name, wait=0.7, tree=True):
        time.sleep(wait)
        self.n += 1
        base = f"{self.n:03d}-{name}"
        self.d.screenshot(str(self.out / f"{base}.png"))
        if tree:
            (self.out / f"{base}.xml").write_text(self.d.dump_hierarchy())
        print("shot", base, flush=True)

    def _find(self, label):
        d = self.d
        if label.startswith("="):  # visible text only, e.g. an item's name in its row
            el = d(textStartsWith=label[1:])
            return el[0] if el.exists else None
        for sel in (
            d(description=label), d(text=label),
            d(descriptionStartsWith=label), d(textStartsWith=label),
            d(descriptionContains=label), d(textContains=label),
        ):
            if sel.exists:
                return sel[0]
        return None

    def find(self, label, timeout=6):
        end = time.time() + timeout
        while time.time() < end:
            el = self._find(label)
            if el is not None:
                return el
            time.sleep(0.25)
        return None

    def miss(self, what):
        self.problems.append(what)
        print("MISS", what, flush=True)
        self.shot("MISS-" + "".join(c if c.isalnum() else "-" for c in what)[:40])
        return False

    def tap(self, label, timeout=6, optional=False):
        el = self.find(label, timeout)
        if el is None:
            return False if optional else self.miss(f"tap {label}")
        x, y = el.center()
        self.d.click(x, y)
        return True

    def long(self, label):
        el = self.find(label)
        if el is None:
            return self.miss(f"long {label}")
        self.d.long_click(*el.center(), 0.8)
        return True

    def type(self, text):
        # Real key events, so onChangeText fires as it does for a person.
        adb("shell", "input", "text", text.replace(" ", "%s").replace("'", "\\'"))

    def enter(self):
        adb("shell", "input", "keyevent", "66")

    def reach(self, label, tries=8):
        """Scroll down until label is clearly above the tab bar."""
        _, h = self.d.window_size()
        for _ in range(tries):
            el = self.find(label, 0.8)
            if el is not None and el.center()[1] < h * 0.8:
                return True
            self.scroll(0.3)
        return self.miss(f"reach {label}")

    def page_left(self):
        w, h = self.d.window_size()
        self.d.swipe(w * 0.85, h * 0.4, w * 0.15, h * 0.4, 0.15)

    def back(self):
        self.d.press("back")

    def scroll(self, frac=0.5):
        w, h = self.d.window_size()
        self.d.swipe(w / 2, h * 0.75, w / 2, h * (0.75 - frac), 0.25)

    def swipe_left(self, label):
        el = self.find(label)
        if el is None:
            return self.miss(f"swipe {label}")
        w, _ = self.d.window_size()
        _, y = el.center()
        self.d.swipe(w * 0.8, y, w * 0.25, y, 0.2)
        return True

    def record(self, name, action, seconds=8):
        """Record the screen while action() runs."""
        dev = f"/sdcard/{name}.mp4"
        t = threading.Thread(target=lambda: adb(
            "shell", "screenrecord", "--bit-rate", "12000000",
            "--time-limit", str(seconds), dev, timeout=seconds + 30))
        t.start()
        time.sleep(1.0)
        try:
            action()
        finally:
            t.join()
            adb("pull", dev, str(self.out / f"{name}.mp4"))

    def launch(self):
        self.d.app_start(PKG)

    def stop(self):
        self.d.app_stop(PKG)

    def finish(self):
        (self.out / "problems.json").write_text(json.dumps(self.problems, indent=1))
        print("problems:", self.problems)
