"""Two emulators, one family: the first phone shows its invite, the second joins
from it, then each changes the list while the other one is watched."""
import sys
import time
from urllib.parse import urlparse

import cv2

from driver import PKG, Tour

out, apk = sys.argv[1:3]
a = Tour(out, "emulator-5554", "a-")
b = Tour(out, "emulator-5556", "b-")
timings = []


def timed(what, phone, label, timeout=30):
    start = time.time()
    seen = phone.find(label, timeout) is not None
    timings.append(f"{what}: {time.time() - start:.1f}s" if seen else f"{what}: NOT SEEN in {timeout}s")
    return seen or phone.miss(what)


def read_invite():
    a.stop(); a.launch()
    a.tap("Family")
    a.reach("Show family QR code")
    a.tap("Show family QR code")
    a.tap("Show", timeout=10)
    a.reach("Hide family QR code")
    a.shot("invite-qr", 1.5)
    picture = cv2.imread(str(sorted(a.out.glob("a-*invite-qr.png"))[-1]))
    text, _, _ = cv2.QRCodeDetector().detectAndDecode(picture)
    if urlparse(text).scheme != "pantryrun":
        a.miss("QR code could not be read")
    return text


def join(link):
    b.clean_status_bar()
    b.launch()
    b.tap("I was invited", timeout=15)
    b.shot("join-first-run", 1.5)
    b.adb("shell", f"am start -a android.intent.action.VIEW -p {PKG} -d '{link}'")
    timed("second phone joins", b, "You're in")
    b.shot("joined")
    b.tap("See the lists")
    b.tap("Allow", timeout=3, optional=True)
    timed("lists reach the second phone", b, "This week")
    b.shot("lists-arrived", 1.5)


def shop_together():
    for phone in (a, b):
        phone.tap("Lists")
        phone.tap("This week", timeout=2, optional=True)
    for phone in (a, b):  # joining already opened the list on the second one
        phone.shot("same-list", 2)
    a.tap("Add an item")
    time.sleep(2)

    def add():
        a.type("oat milk")
        a.enter()
        timed("item added on one phone shows on the other", b, "added Oat Milk")
        time.sleep(1.5)
    b.record("item-arrives", add, 14)
    a.tap("Done adding")
    b.shot("after-add")

    def check():
        b.reach("Oat Milk, not checked")
        b.tap("Oat Milk, not checked")
        time.sleep(4)
    a.record("check-arrives", check, 14)
    a.shot("after-check")


def offline():
    """The second phone loses its connection, adds something, and comes back."""
    b.adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    before = a.count_items()
    b.tap("Add an item")
    time.sleep(2)
    b.type("ice cream")
    b.enter()
    b.tap("Done adding")
    b.shot("offline", 4)
    b.adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    timed("item added offline reaches the first phone", a, f"of {before + 1} in the cart", 60)
    a.shot("after-offline", 1)


def family_tab():
    for phone, name in ((a, "Sam"), (b, "Maya")):
        phone.tap("Family")
        phone.reach("Your name")
        phone.tap("Your name")
        phone.type(name)
        phone.tap("Save name")
        time.sleep(3)
        phone.scroll(-0.5); phone.scroll(-0.5)
        phone.shot("family", 1.5)
    timed("the second phone's name reaches the first", a, "Maya")
    timed("the first phone's name reaches the second", b, "Sam")
    a.shot("family-both", 1); b.shot("family-both", 1)


def store_pictures():
    """A real family's list, for the store listing."""
    for phone in (a, b):
        phone.clean_status_bar()
        phone.launch()
        phone.tap("Lists")
        phone.tap("This week", optional=True)
    b.shot("store-list", 2)
    a.shot("store-by-stop", 1)
    a.tap("Shop")
    a.shot("store-plan", 4)
    a.tap("See every price")
    a.shot("store-prices", 2)


b.adb("install", "-r", "-g", apk, timeout=240)
try:
    join(read_invite())
    for step in (family_tab, shop_together, offline, store_pictures):
        try:
            step()
        except Exception as e:  # keep going: one broken step must not hide the rest
            b.miss(f"{step.__name__}: {e!r}"[:200])
finally:
    (a.out / "two-phones.txt").write_text("\n".join(timings))
    print("\n".join(timings))
    a.finish(); b.finish()
