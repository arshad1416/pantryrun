import sys
import time

from driver import PKG, Tour

t = Tour(sys.argv[1])
SERVER = "ws://10.0.2.2"
connected = False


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
    t.clean_status_bar()
    t.burst("burst-first-launch", t.launch, 9)
    t.shot("welcome-1")
    t.tap("Got it", timeout=2, optional=True)
    def swipe_pages():
        for i in (2, 3, 4):
            t.page_left()
            t.shot(f"welcome-{i}", 2.5)
    t.record("welcome-pages", swipe_pages, 14)
    t.tap("Start a family list")
    t.shot("backup-offer", 1.5)
    t.tap("Keep them only on this phone")
    t.shot("empty-list", 2.5)


def add_items():
    t.clean_status_bar()  # the first launch can knock the clean bar out
    t.record("open-add", lambda: (t.tap("Add an item"), time.sleep(2.5)), 6)
    t.shot("add-sheet")
    t.type("mil")
    t.shot("add-suggestions", 1)
    for _ in range(3):
        t.adb("shell", "input", "keyevent", "67")
    for text in ("milk", "eggs, bananas and bread", "2 kg chicken breast", "butter", "cheddar cheese",
                 "baby spinach", "basmati rice", "tomatoes", "coffee", "birthday candles"):
        t.type(text)
        t.enter()
        time.sleep(1.6)  # keys sent while the list redraws arrive out of order
    t.shot("add-many")
    t.tap("Done adding")
    t.shot("list-full", 1.5)
    t.scroll()
    t.shot("list-scrolled")
    t.scroll(-0.5)


def use_list():
    def check():
        for name in ("Bananas", "Baby Spinach"):
            t.tap(f"{name}, not checked")
            time.sleep(1.2)
    t.record("check-items", check, 9)
    t.shot("checked")
    t.tap("2 of")
    t.shot("cart-open", 1.5)
    t.tap("In the cart", optional=True)
    t.scroll(-0.5)
    t.scroll(-0.5)
    t.record("swipe", lambda: (t.swipe_left("=Butter"), time.sleep(1.5), t.tap("Undo"), time.sleep(1)), 7)
    t.shot("after-swipe", 1)
    t.long("=Tomatoes")
    t.shot("item-menu", 1)
    t.back()


def editor(prefix=""):
    t.long("=Tomatoes")
    t.tap("Edit")
    t.shot(f"{prefix}edit-item", 1)
    for row in ("Aisle", "Brand", "Price"):
        t.tap(f"{row}, ")
        t.shot(f"{prefix}edit-{row.lower()}", 1)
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
    t.shot(f"{prefix}barcode-consent", 1)
    t.tap("Turn on & scan", timeout=2, optional=True)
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
    for name, items in (("Costco", "paper towels, olive oil, frozen berries"), ("Cottage weekend", "burgers, corn, marshmallows")):
        t.tap("New list")
        time.sleep(2)
        t.type(name)
        t.tap("Create list")
        t.tap("Add an item")
        time.sleep(2)
        t.type(items)
        t.enter()
        t.tap("Done adding")
        t.gone("Done adding")
        t.back()
    t.tap("Cottage weekend")
    for _ in range(3):
        t.tap("not checked off", timeout=3, optional=True)
        time.sleep(1.5)
    t.shot("finished-list", 6)
    t.tap("Clear the cart")
    t.shot("cleared-list", 1.5)
    t.tap("Undo")
    t.shot("cleared-undone", 1.5)
    t.back()
    t.shot("home", 1.5)
    if t.find("Nothing on it yet", 1):
        t.miss("Home counts are out of date")
    # Shop and the next launches use the list touched last: make it the full one.
    t.tap("This week")
    t.tap("Add an item")
    time.sleep(2)
    t.type("honey")
    t.enter()
    t.tap("Done adding")


def connect_server():
    """Point the app at the local relay. Backup and prices need a server, so
    those steps run only once this one is confirmed."""
    global connected
    t.tap("Family")
    t.reach("Join a family")
    t.tap("Join a family")
    pages("join", 2)
    t.reach("I run my own server")
    t.tap("I run my own server")
    t.reach("Server address")
    t.tap("Server address")
    t.type(SERVER)
    t.enter()
    t.reach("Connect")
    t.tap("Connect")
    t.shot("server-connected", 3)
    connected = t.find("Connected to your server", 3) is not None
    t.tap("OK", timeout=1, optional=True)
    t.back()


def backup():
    if not connected:
        return t.miss("backup skipped: not on the local relay")
    t.launch()
    t.tap("Family")
    t.reach("Back up my lists")
    t.shot("backup-off")
    t.tap("Back up my lists")
    t.shot("backup-result", 4)
    t.tap("See my 12 words")
    t.shot("recovery-words", 1.5)
    t.reach("I've written them down")
    t.tap("I've written them down")
    t.shot("recovery-check", 1.5)
    t.back()
    t.shot("backup-on", 1)


def shop():
    if not connected:
        return t.miss("shop skipped: not on the local relay")
    t.tap("Lists")
    time.sleep(1)
    t.tap("This week", optional=True)
    t.tap("Shop")
    t.tap("Postal code")
    t.type("M5V2T6")
    t.shot("shop-postal")
    t.enter()
    t.shot("shop-loading", 1.5)
    t.shot("shop-plan", 8)
    t.tap("See every price")
    t.shot("prices", 1.5)
    t.tap("Close prices")
    t.scroll()
    t.shot("shop-plan-2")
    t.scroll(-0.5)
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
    t.adb("shell", "cmd", "uimode", "night", "yes")
    t.stop(); t.launch()
    t.shot("dark-list", 5)
    editor("dark-")
    other_ways_to_add("dark-")
    t.launch()
    t.tap("Shop")
    t.shot("dark-shop", 3)
    t.scroll(); t.shot("dark-shop-2")
    t.tap("Family")
    pages("dark-family", 3)
    t.tap("Lists")
    t.shot("dark-home", 1)
    t.tap("Settings")
    pages("dark-settings", 3)
    t.adb("shell", "cmd", "uimode", "night", "no")
    t.adb("shell", "settings", "put", "system", "font_scale", "1.5")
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
    t.adb("shell", "settings", "put", "system", "font_scale", "1.0")


def cold_start():
    t.stop()
    t.burst("burst-cold-start", t.launch, 7)
    t.shot("cold-start-end")
    (t.out / "start-time.txt").write_text(
        t.adb("shell", "am", "force-stop", PKG) + t.adb("shell", "am", "start", "-W", f"{PKG}/.MainActivity"))
    (t.out / "gfxinfo.txt").write_text(t.adb("shell", "dumpsys", "gfxinfo", PKG)[:4000])


for f in (first_run, add_items, use_list, editor, other_ways_to_add, tabs, connect_server, backup, shop, settings, looks, cold_start):
    part(f)
t.finish()
