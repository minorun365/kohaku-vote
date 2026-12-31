"""票の数と画面の幅を変えて撮る。同数・0票・大量の票など、通しでは出にくい画面を見る。API の返事だけを差し替える。

  uv run --with playwright python scripts/cases.py <URL> <画像の保存先>
"""

import json
import sys
import time
from datetime import datetime
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright

BASE_URL = sys.argv[1].rstrip("/")
OUTPUT = Path(sys.argv[2])
DAY_MS = 86_400_000
# shared/event.ts の見本で、予想の締切と投票を始められる時刻の間
DURING_TALKS_MS = int(datetime.fromisoformat("2026-12-31T19:20:00+09:00").timestamp() * 1000)


def now_ms() -> int:
    return int(time.time() * 1000)


def result(red: int, white: int) -> dict:
    return {"vote": {"red": red, "white": white}, "prediction": {"red": 40, "white": 24}}


def open_page(browser: Browser, path: str, size: tuple[int, int], state: dict, *, saved=None, revealed=None) -> Page:
    """saved はこのブラウザで選んだ組、revealed は配信画面が読む結果"""
    page = browser.new_context(viewport={"width": size[0], "height": size[1]}).new_page()
    base = {"generation": 0, "voters": 80, "predictors": 64, "pokes": 1240}
    page.route("**/api/state*", lambda route: route.fulfill(json={**base, "now": now_ms(), **state}))
    page.route("**/api/host", lambda route: route.fulfill(json=revealed))
    for kind, side in (saved or {}).items():
        page.add_init_script(f"localStorage.setItem('kohaku.main.0.{kind}', {json.dumps(side)})")
    page.goto(BASE_URL + path)
    return page


def stage_cases(browser: Browser) -> dict[str, Page]:
    cases = {
        "tie": (result(31, 31), 60),
        "many": (result(312, 290), 60),
        "zero": (result(0, 0), 60),
        "counting": (result(45, 36), 13),
    }
    pages = {}
    for name, (votes, seconds_ago) in cases.items():
        reveal_at = now_ms() - seconds_ago * 1000
        revealed = {"result": votes, "revealAt": reveal_at}
        state = {"phase": "revealing", "revealAt": reveal_at}
        page = open_page(browser, "/stage", (1920, 1080), state, revealed=revealed)
        page.locator(".start").click()
        pages[f"stage-{name}"] = page
    return pages


def phone_cases(browser: Browser) -> dict[str, Page]:
    phone, small = (390, 844), (375, 553)
    voting = {"phase": "voting", "endsAt": now_ms() + 200_000}
    voted_red, voted_white = {"vote": "red"}, {"vote": "white"}
    won, tied = {"phase": "done", "result": result(45, 36)}, {"phase": "done", "result": result(31, 31)}
    upcoming = {"phase": "upcoming", "opensAt": now_ms() + 5 * DAY_MS}
    hurry = {"phase": "voting", "endsAt": now_ms() + 9_500}
    cases = {
        "phone-won": (phone, won, {"prediction": "red"}),
        "phone-tie": (phone, tied, {"prediction": "red"}),
        "phone-talks": (phone, {"phase": "talks"}, None),
        "narrow-talks": ((320, 568), {"phase": "talks"}, None),
        "desktop-talks": ((1280, 800), {"phase": "talks"}, None),
        "phone-upcoming": (phone, upcoming, None),
        "phone-hurry": (phone, hurry, voted_red),
        "small-none": (small, voting, None),
        "small-white": (small, voting, voted_white),
        "narrow-red": ((320, 568), voting, voted_red),
        "desktop-red": ((1280, 800), voting, voted_red),
    }
    return {name: open_page(browser, "/", size, state, saved=saved) for name, (size, state, saved) in cases.items()}


def host_cases(browser: Browser) -> dict[str, Page]:
    before, deadline = DURING_TALKS_MS - 20 * 60_000, DURING_TALKS_MS - 15 * 60_000
    cases = {
        "host-predicting": {"phase": "predicting", "voters": 0, "now": before, "predictionEndsAt": deadline},
        "host-talks": {"phase": "talks", "voters": 0, "now": DURING_TALKS_MS, "predictionEndsAt": deadline},
        "host-voting": {"phase": "voting", "endsAt": now_ms() + 200_000},
    }
    pages = {}
    for name, state in cases.items():
        checked = {"generation": 0, "voters": 80, "predictors": 64, "pokes": 1240, "now": now_ms(), **state}
        page = open_page(browser, "/host#dev", (390, 844), state, revealed=checked)
        page.locator("summary").click()
        pages[name] = page
    return pages


def prediction_cases(browser: Browser) -> dict[str, Page]:
    votes = {"prediction": {"red": 512, "white": 688}, "predictors": 1200}
    now = now_ms()
    cases = {
        "prediction-open": {"phase": "predicting", "predictionEndsAt": now + 600_000},
        "prediction-countdown": {"phase": "predicting", "predictionEndsAt": now + 12_000},
        "prediction-closed": {"phase": "talks", "predictionEndsAt": now - 60_000},
    }
    pages = {}
    for name, state in cases.items():
        page = open_page(browser, "/stage", (1920, 1080), {**votes, **state})
        page.locator(".start").click()
        page.locator(".cta").wait_for()
        page.keyboard.press("Enter")
        pages[name] = page
    return pages


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    overflowing = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", args=["--mute-audio"])
        pages = {**stage_cases(browser), **phone_cases(browser), **host_cases(browser), **prediction_cases(browser)}
        time.sleep(4.5)
        for name, page in pages.items():
            page.screenshot(path=OUTPUT / f"{name}.png")
            if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
                overflowing.append(name)
        browser.close()
    if overflowing:
        sys.exit(f"横にはみ出しています: {', '.join(overflowing)}")
    print("OK")


if __name__ == "__main__":
    main()
