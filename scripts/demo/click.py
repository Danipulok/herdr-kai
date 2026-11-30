#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.14"
# dependencies = ["python-xlib==0.33"]
# ///
"""Move, click and type in the screenshot sandbox through XTest.

The display is the one `DISPLAY` and `XAUTHORITY` name, and coordinates are window pixels,
as `herdr-app shot` saves them: `click.py click 190 474 --button 3`, `click.py move 1500 900`,
`click.py key Escape`. Linux only, since the sandbox draws on Xvfb.
"""

import argparse
import os
import time
from typing import TYPE_CHECKING, Final

from Xlib import XK, X, display
from Xlib.ext import xtest

if TYPE_CHECKING:
    from Xlib.xobject.drawable import Window

__all__: list[str] = []

_MIN_APP_WIDTH: Final[int] = 1000
_SETTLE_SECONDS: Final[float] = 0.4


def _app_window(screen: display.Display) -> Window:
    for window in screen.screen().root.query_tree().children:
        if (
            window.get_geometry().width > _MIN_APP_WIDTH
            and window.get_attributes().map_state == X.IsViewable
        ):
            return window

    msg = "no Herdr window on the display"
    raise SystemExit(msg)


def _move(screen: display.Display, *, x: int, y: int) -> None:
    origin = _app_window(screen).translate_coords(screen.screen().root, 0, 0)
    xtest.fake_input(screen, X.MotionNotify, x=x - origin.x, y=y - origin.y)
    screen.sync()
    time.sleep(0.15)


def _click(screen: display.Display, *, button: int) -> None:
    xtest.fake_input(screen, X.ButtonPress, button)
    screen.sync()
    time.sleep(0.05)

    xtest.fake_input(screen, X.ButtonRelease, button)
    screen.sync()


def _key(screen: display.Display, *, keysym: str) -> None:
    code = screen.keysym_to_keycode(XK.string_to_keysym(keysym))
    xtest.fake_input(screen, X.KeyPress, code)
    xtest.fake_input(screen, X.KeyRelease, code)
    screen.sync()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    for name in ("click", "move"):
        action = actions.add_parser(name)
        action.add_argument("x", type=int)
        action.add_argument("y", type=int)
        if name == "click":
            action.add_argument("--button", type=int, default=1, help="1 left, 2 middle, 3 right")

    actions.add_parser("key").add_argument("keysym", help="an X keysym name: Escape, Return, a")
    arguments = parser.parse_args()

    screen = display.Display(os.environ["DISPLAY"])
    if arguments.action == "key":
        _key(screen, keysym=arguments.keysym)
        time.sleep(_SETTLE_SECONDS)
        return

    _move(screen, x=arguments.x, y=arguments.y)
    if arguments.action == "click":
        _click(screen, button=arguments.button)

    time.sleep(_SETTLE_SECONDS)


if __name__ == "__main__":
    main()
