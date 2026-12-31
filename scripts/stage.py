"""配信画面だけの動きを、手元で確かめる。先に npm run build を実行しておく。

  uv run --with playwright python scripts/stage.py

- 窓の大きさを変えても、8人のしずくを押した人が開く
- 新しい版が出たら自分で読み込み直し、見ていた画面へ戻る
"""

import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from playwright.sync_api import Browser, Page, Route, expect, sync_playwright

# 通信はすべて差し替えるので、実際には開かないドメイン
SITE = "https://stage.test"
WEB = Path(__file__).parent.parent / "dist/web"
SIZES = [(1280, 720), (1920, 1080), (2560, 1300)]
RELOAD_CHECK_MS = 17_500
STATE = {"phase": "talks", "generation": 0, "voters": 0, "predictors": 64, "pokes": 1240}


class Site:
    """ビルドした画面を配る。next_version を呼ぶと、ファイル名だけが違う新しい版になる"""

    def __init__(self) -> None:
        self.html = (WEB / "stage.html").read_text()
        self.script = re.search(r"assets/stage-[\w-]+\.js", self.html)[0]
        self.next_script = "assets/stage-NEXT.js"
        self.loads = 0

    def next_version(self) -> None:
        self.html = self.html.replace(self.script, self.next_script)

    def serve(self, route: Route) -> None:
        path = route.request.url.removeprefix(SITE)
        if path.startswith("/api/"):
            route.fulfill(json={**STATE, "now": int(time.time() * 1000)})
        elif path.startswith("/stage"):
            self.loads += route.request.is_navigation_request()
            route.fulfill(body=self.html, content_type="text/html")
        else:
            name = path.split("?")[0].lstrip("/")
            file = WEB / (self.script if name == self.next_script else name)
            route.fulfill(path=file) if file.is_file() else route.fulfill(status=404)


def open_stage(browser: Browser, site: Site, size: tuple[int, int]) -> Page:
    page = browser.new_page(viewport={"width": size[0], "height": size[1]})
    page.route("**/*", site.serve)
    page.goto(f"{SITE}/stage?r=practice")
    page.locator(".start").click()
    page.locator(".cta").wait_for()
    page.wait_for_timeout(1_000)
    return page


def focused_talk(page: Page) -> int:
    return page.evaluate("[...document.querySelectorAll('.talk')].findIndex((e) => e.classList.contains('focused'))")


def check_taps(browser: Browser, width: int, height: int) -> None:
    page = open_stage(browser, Site(), (width, height))
    opened = []
    for i in range(8):
        if i == 4:
            page.set_viewport_size({"width": width - 200, "height": height - 60})
        page.keyboard.press("ArrowUp")
        page.wait_for_timeout(500)
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(1_900)
        box = page.locator(".talk").nth(i).bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_timeout(400)
        opened.append(focused_talk(page))
    assert opened == list(range(8)), f"{width}x{height}: {opened}"
    # 押して開いた人からも、矢印キーで隣へ進む
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(400)
    assert focused_talk(page) == 6, focused_talk(page)
    print(f"OK {width}x{height} で8人を押す")


def check_reload(browser: Browser) -> None:
    site = Site()
    page = open_stage(browser, site, (1512, 830))
    for _ in range(4):
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(200)
    page.wait_for_timeout(RELOAD_CHECK_MS)
    assert (site.loads, focused_talk(page)) == (1, 3)

    site.next_version()
    page.wait_for_timeout(RELOAD_CHECK_MS)
    assert (site.loads, focused_talk(page)) == (2, 3), (site.loads, focused_talk(page))
    expect(page.locator(".start")).to_have_count(0)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(1_000)
    assert focused_talk(page) == 4
    page.wait_for_timeout(RELOAD_CHECK_MS)
    assert site.loads == 2, site.loads
    print("OK 新しい版へ1回だけ読み込み直し、見ていた人へ戻る")


def run(check, *args) -> str | None:
    """並べて流せるよう、確認ごとに別のブラウザを使う"""
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", args=["--mute-audio"])
        try:
            check(browser, *args)
        except AssertionError as error:
            return f"NG {check.__name__}{args}: {error}"
        finally:
            browser.close()
    return None


def main() -> None:
    checks = [(check_reload,), *((check_taps, *size) for size in SIZES)]
    with ThreadPoolExecutor(len(checks)) as pool:
        failures = [message for message in pool.map(lambda check: run(*check), checks) if message]
    sys.exit("\n".join(failures) or None)


if __name__ == "__main__":
    main()
