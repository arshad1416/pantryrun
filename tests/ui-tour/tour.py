import sys
import time

from driver import PKG, Tour, adb

t = Tour(sys.argv[1])
SERVER = "ws://10.0.2.2"


def part(fn):
    try:
        fn()
    except Exception as e:  # keep going: one broken step must not hide the rest
        t.miss(f"{fn.__name__}: {e!r}"[:200])


def pages(name, n):
    """Screenshots down a long page, then back to the top."""
    for i in range(n):
        t.shot(f"{name}-{i}", 0.8)
        t.scroll()
    for _ in range(n):
        t.scroll(-0.5)


def first_run():
    t.record("splash", lambda: (t.launch(), time.sleep(8)), 11)
    t.shot("welcome-1")
    t.tap("Got it", timeout=2, optional=True)
    t.record("welcome-next", lambda: (t.tap("Next"), time.sleep(1.5), t.tap("Next"), time.sleep(1.5), t.tap("Next", optional=True), time.sleep(1.5)), 9)
    t.shot("welcome-last")
    t.tap("Start a family list")
    t.shot("backup-offer", 1.5)
    t.tap("Keep them only on this phone")
    t.shot("empty-list", 2.5)


def add_items():
    t.record("open-add", lambda: (t.tap("Add an item"), time.sleep(2.5)), 6)
    t.shot("add-sheet")
    t.type("mil")
    t.shot("add-suggestions", 1)
    for _ in range(3):
        adb("shell", "input", "keyevent", "67")
    for text in ("milk", "eggs, bananas and bread", "2 kg chicken breast", "butter", "cheddar cheese",
                 "baby spinach", "basmati rice", "tomatoes", "coffee", "birthday candles"):
        t.type(text)
        t.enter()
        time.sleep(0.8)
    t.shot("add-many")
    t.tap("Done adding")
    t.shot("list-full", 1.5)
    t.scroll()
    t.shot("list-scrolled")
    t.scroll(-0.5)


def use_list():
    def check():
        for name in ("Milk", "Eggs", "Bananas"):
            t.tap(f"Check {name}", timeout=2, optional=True) or t.tap(name)
            time.sleep(1.2)
    t.record("check-items", check, 9)
    t.shot("checked")
    t.tap("In the cart", optional=True)
    t.shot("cart-open", 1)
    t.tap("In the cart", optional=True)
    t.record("swipe", lambda: (t.swipe_left("Butter"), time.sleep(3)), 7)
    t.shot("after-swipe")
    t.tap("Undo", timeout=2, optional=True)
    t.long("Tomatoes")
    t.shot("item-menu", 1)
    t.back()
    t.tap("Bread")
    t.shot("item-open", 1.5)
    t.back()


def editor(prefix=""):
    t.long("Tomatoes")
    t.tap("Edit")
    pages(f"{prefix}edit-item", 3)
    t.back()


def other_ways_to_add(prefix=""):
    t.tap("Add an item")
    t.tap("Paste a list")
    t.shot(f"{prefix}paste-list", 1.5)
    t.back()
    if t.find("Add an item", 2) is None:
        t.back()
    t.tap("Add an item")
    t.tap("Scan barcode")
    t.tap("While using the app", timeout=4, optional=True)
    t.shot(f"{prefix}scanner", 2.5)
    t.tap("Close camera", optional=True)
    t.tap("Done adding", optional=True)


def tabs():
    t.launch()
    t.tap("Shop")
    t.shot("shop-setup", 1.5)
    t.tap("Family")
    pages("family", 3)
    t.tap("Lists")
    t.shot("home", 1.5)


def connect_server():
    t.tap("Family")
    t.scroll(); t.scroll(-0.5)
    t.tap("Join a family")
    pages("join", 2)
    t.scroll(0.6)
    t.tap("I run my own server")
    t.scroll(0.6)
    if t.tap("Server address"):
        t.type(SERVER)
        t.enter()
    t.scroll(0.4)
    t.tap("Connect")
    t.shot("server-connected", 3)
    t.back()
    if t.find("Join a family", 1) is None:
        t.back()
    t.scroll(0.6); t.scroll(0.6)
    t.shot("backup-off")
    t.tap("Back up my lists")
    t.shot("backup-result", 4)
    t.tap("OK", optional=True)
    t.shot("backup-on", 1)
    t.tap("recovery words", optional=True)
    t.shot("recovery-words", 1.5)
    t.back()


def shop():
    t.tap("Lists")
    time.sleep(1)
    t.tap("Groceries", optional=True)
    t.tap("Shop")
    t.tap("Postal code")
    t.type("M5V2T6")
    t.shot("shop-postal")
    t.enter()
    t.shot("shop-loading", 1.5)
    t.shot("shop-plan", 8)
    t.scroll()
    t.shot("shop-plan-2")
    t.tap("See every price")
    t.shot("prices", 1.5)
    t.tap("Close prices")
    t.tap("More options")
    t.scroll()
    t.shot("shop-more")
    t.record("start-shopping", lambda: (t.tap("Start shopping"), time.sleep(3)), 7)
    t.shot("list-by-store")


def settings():
    t.back()
    t.tap("Settings")
    pages("settings", 8)
    t.tap("Help", optional=True)
    pages("help", 2)
    t.back()
    for _ in range(5):
        if t.find("Privacy & your data", 0.6):
            break
        t.scroll(-0.4)
    t.tap("Privacy & your data")
    pages("privacy", 4)
    t.back(); t.back()


def looks():
    """Dark mode, then large text, then a cold start with everything kept."""
    adb("shell", "cmd", "uimode", "night", "yes")
    t.stop(); t.launch()
    t.shot("dark-list", 5)
    editor("dark-")
    other_ways_to_add("dark-")
    t.tap("Shop")
    t.shot("dark-shop", 3)
    t.scroll(); t.shot("dark-shop-2")
    t.tap("Family")
    pages("dark-family", 3)
    t.tap("Lists")
    t.shot("dark-home", 1)
    t.tap("Settings")
    pages("dark-settings", 3)
    adb("shell", "cmd", "uimode", "night", "no")
    adb("shell", "settings", "put", "system", "font_scale", "1.5")
    t.stop(); t.launch()
    t.shot("large-list", 5)
    t.tap("Add an item")
    t.shot("large-add", 1.5)
    t.tap("Done adding", optional=True)
    t.tap("Shop")
    t.shot("large-shop", 3)
    t.scroll(); t.shot("large-shop-2")
    t.tap("Family")
    pages("large-family", 3)
    adb("shell", "settings", "put", "system", "font_scale", "1.0")


def cold_start():
    t.stop()
    t.record("cold-start", lambda: (t.launch(), time.sleep(5)), 8)
    t.shot("cold-start-end")
    (t.out / "start-time.txt").write_text(
        adb("shell", "am", "force-stop", PKG) + adb("shell", "am", "start", "-W", f"{PKG}/.MainActivity"))
    (t.out / "gfxinfo.txt").write_text(adb("shell", "dumpsys", "gfxinfo", PKG)[:4000])


for f in (first_run, add_items, use_list, editor, other_ways_to_add, tabs, connect_server, shop, settings, looks, cold_start):
    part(f)
t.finish()
