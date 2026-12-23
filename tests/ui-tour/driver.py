"""Small helper around uiautomator2: find by visible text or accessibility
label, tap, type, take numbered screenshots and record the screen."""
import json
import subprocess
import threading
import time
from pathlib import Path

import uiautomator2 as u2

PKG = "com.shiftlogichq.pantryrun"


class Tour:
    def __init__(self, out, serial="emulator-5554", tag=""):
        self.out = Path(out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.serial = serial
        self.tag = tag
        self.d = u2.connect(serial)
        self.d.settings["wait_timeout"] = 6
        # The emulator's own launcher can freeze and cover the app with a dialog.
        # Freezes in PantryRun still show in logcat.txt.
        self.adb("shell", "settings", "put", "global", "hide_error_dialogs", "1")
        self.n = 0
        self.problems = []

    def adb(self, *args, timeout=60):
        return subprocess.run(["adb", "-s", self.serial, *args], capture_output=True, text=True, timeout=timeout).stdout

    def clean_status_bar(self):
        """Full battery, full signal, 10:00 and no icons, as in store pictures."""
        self.adb("shell", "settings", "put", "global", "sysui_demo_allowed", "1")
        for extra in ("enter", "clock -e hhmm 1000", "notifications -e visible false",
                      "battery -e level 100 -e plugged false", "network -e wifi show -e level 4 -e fully true",
                      "network -e mobile show -e datatype none -e level 4 -e fully true"):
            self.adb("shell", "am", "broadcast", "-a", "com.android.systemui.demo", "-e", "command", *extra.split())

    def shot(self, name, wait=0.7, tree=True):
        time.sleep(wait)
        self.n += 1
        base = f"{self.tag}{self.n:03d}-{name}"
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

    def gone(self, label, timeout=6):
        """Wait for a closing sheet: Back pressed too soon only closes the sheet."""
        end = time.time() + timeout
        while self._find(label) is not None and time.time() < end:
            time.sleep(0.25)
        time.sleep(1)

    def count_items(self):
        """The 14 in "3 of 14 in the cart"."""
        return int(self.find("in the cart").info["contentDescription"].split(" of ")[1].split()[0])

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
        # A short pause after the first letter, as between any two a person types.
        for part in (text[:1], text[1:]):
            self.adb("shell", "input", "text", part.replace(" ", "%s").replace("'", "\\'"))
            time.sleep(0.4)

    def enter(self):
        self.adb("shell", "input", "keyevent", "66")

    def reach(self, label, tries=8):
        """Scroll down until label is clearly above the tab bar."""
        _, h = self.d.window_size()
        last = None
        for _ in range(tries):
            el = self.find(label, 0.8)
            y = el.center()[1] if el is not None else None
            if y is not None and (y < h * 0.8 or y == last):  # or the page ends here
                return True
            last = y
            self.scroll(0.3)
        return self.miss(f"reach {label}")

    def page_left(self):
        w, h = self.d.window_size()
        self.d.swipe(w * 0.85, h * 0.4, w * 0.15, h * 0.4, 0.15)

    def back(self):
        self.d.press("back")

    def scroll(self, frac=0.5):
        w, h = self.d.window_size()
        start = 0.75 if frac > 0 else 0.3
        self.d.swipe(w / 2, h * start, w / 2, h * (start - frac), 0.25)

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
        dev = f"/sdcard/{self.tag}{name}.mp4"
        t = threading.Thread(target=lambda: self.adb(
            "shell", "screenrecord", "--bit-rate", "12000000",
            "--time-limit", str(seconds), dev, timeout=seconds + 30))
        t.start()
        time.sleep(1.0)
        try:
            action()
        finally:
            t.join()
            self.adb("pull", dev, str(self.out / f"{self.tag}{name}.mp4"))

    def burst(self, name, action, seconds):
        """Stills one after another while action() runs. The screen recorder
        stalls during a cold start on the emulator; this does not."""
        t = threading.Thread(target=action)
        t.start()
        end, i = time.time() + seconds, 0
        while time.time() < end:
            png = subprocess.run(["adb", "-s", self.serial, "exec-out", "screencap", "-p"], capture_output=True).stdout
            (self.out / f"{self.tag}{name}-{i:02d}.png").write_bytes(png)
            i += 1
        t.join()

    def launch(self):
        self.adb("shell", "cmd", "statusbar", "collapse")
        self.d.app_start(PKG)

    def stop(self):
        self.d.app_stop(PKG)

    def finish(self):
        (self.out / f"{self.tag}problems.json").write_text(json.dumps(self.problems, indent=1))
        print("problems:", self.problems)
