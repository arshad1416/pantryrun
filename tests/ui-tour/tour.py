import sys
import time

from driver import Tour, adb

t = Tour(sys.argv[1])


def part(fn):
    try:
        fn()
    except Exception as e:  # keep going: one broken step must not hide the rest
        t.miss(f"{fn.__name__}: {e!r}"[:200])


def first_run():
    t.record("splash", lambda: (t.launch(), time.sleep(9)), 12)
    t.shot("welcome-1", 1)
    t.shot("welcome-1-later", 4, tree=False)
    for i in (2, 3, 4):
        t.tap("Next", optional=True)
        t.shot(f"welcome-{i}", 3)


def list_basics():
    t.tap("Start")
    t.shot("empty-list", 2)
    t.tap("Add an item")
    t.shot("add-sheet", 1.5)
    t.type("mil")
    t.shot("add-suggestions", 1)


def explore():
    t.back(); t.back()
    t.shot("after-back", 1)
    for tab in ("Shop", "Family", "Lists"):
        t.tap(tab)
        t.shot(f"tab-{tab}", 2)
    t.tap("Settings")
    for i in range(6):
        t.shot(f"settings-{i}", 1)
        t.scroll()


for f in (first_run, list_basics, explore):
    part(f)
t.finish()
