"""練習用の部屋で、予想から発表までをスマホ・司会・配信の画面で通し、画像を残す。手元でも公開した環境でも使える。

  KOHAKU_KEY=<司会用の鍵> uv run --with playwright python scripts/flow.py <URL> <画像の保存先>
"""

import os
import sys
import time
from pathlib import Path

from playwright.sync_api import Browser, BrowserContext, Page, expect, sync_playwright

BASE_URL = sys.argv[1].rstrip("/")
OUTPUT = Path(sys.argv[2])
HOST_KEY = os.environ["KOHAKU_KEY"]
POKES = 12

errors: list[str] = []


def shoot(page: Page, name: str, settle: float = 1.0) -> None:
    time.sleep(settle)
    page.screenshot(path=OUTPUT / f"{name}.png")


def open_page(context: BrowserContext, name: str, path: str) -> Page:
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(f"{name}: {error}"))
    page.on("console", lambda message: message.type == "error" and errors.append(f"{name}: {message.text}"))
    page.goto(BASE_URL + path)
    return page


def new_phone(browser: Browser, screen_height: int) -> BrowserContext:
    """画面の大きさを変えて、別の端末として見分けられるようにする"""
    return browser.new_context(
        viewport={"width": 390, "height": 844},
        screen={"width": 390, "height": screen_height},
        device_scale_factor=2,
        has_touch=True,
        is_mobile=True,
    )


def press_twice(host: Page, label: str) -> None:
    host.get_by_role("button", name=label).click()
    host.locator("button", has_text="もう一度押すと").click()


def drag(page: Page, start_y: int, end_y: int, steps: int = 12) -> None:
    page.mouse.move(200, start_y)
    page.mouse.down()
    for step in range(1, steps + 1):
        page.mouse.move(200, start_y + (end_y - start_y) * step / steps)
        time.sleep(0.016)


def read_pokes(phone: Page) -> int:
    return int(phone.locator(".pokes b").inner_text().replace(",", ""))


def check_predictions(phone: Page, other_phone: Page) -> None:
    phone.wait_for_selector(".choose")
    shoot(phone, "04-predict")
    phone.mouse.click(60, 250)
    phone.wait_for_selector(".is-red")
    shoot(phone, "05-predicted-red")
    other_phone.locator(".half.white .pick").click()
    other_phone.wait_for_selector(".is-white")
    shoot(other_phone, "06-predicted-white")


def check_talks(phone: Page) -> None:
    drag(phone, 600, 330)
    shoot(phone, "07-dragging", settle=0)
    phone.mouse.up()
    phone.wait_for_selector(".talks-visible")
    shoot(phone, "08-talks", settle=1.6)

    phone.mouse.click(105, 300)
    expect(phone.locator(".talk.focused p")).to_be_visible()
    shoot(phone, "09-talk-focused", settle=1.2)
    phone.mouse.click(200, 400)
    time.sleep(0.8)

    before = read_pokes(phone)
    for _ in range(POKES):
        phone.mouse.click(195, 788)
        time.sleep(0.03)
    expect(phone.locator(".pokes b")).to_have_text(f"{before + POKES:,}")

    drag(phone, 200, 560)
    phone.mouse.up()
    expect(phone.locator(".talks-visible")).to_have_count(0)
    expect(phone.locator(".is-red")).to_have_count(1)


def check_vote(host: Page, stage: Page, phone: Page, other_phone: Page) -> None:
    host.get_by_role("button", name="お試しの票").click()
    time.sleep(1)
    press_twice(host, "投票を始める")
    phone.wait_for_selector(".choose .time", timeout=8_000)
    other_phone.wait_for_selector(".choose .time", timeout=8_000)
    shoot(phone, "10-vote")
    phone.locator(".half.red .pick").click()
    phone.wait_for_selector(".is-red")
    # 選び直せる
    other_phone.locator(".half.white .pick").click()
    other_phone.wait_for_selector(".is-white")
    other_phone.locator(".half.red .pick").click()
    other_phone.wait_for_selector(".is-red")
    for _ in range(2):
        host.get_by_role("button", name="お試しの票").click()
        time.sleep(1.2)
    shoot(stage, "11-stage-vote")
    shoot(host, "12-host-vote", settle=0)

    stage.wait_for_selector(".voting.hurry", timeout=70_000)
    shoot(stage, "13-stage-hurry", settle=3)
    stage.wait_for_selector(".sealed", timeout=40_000)
    shoot(stage, "14-stage-sealed", settle=2)
    shoot(phone, "15-sealed", settle=0)


def check_reveal(host: Page, stage: Page, phone: Page) -> None:
    press_twice(host, "結果を発表する")
    stage.wait_for_selector(".ballot-count", timeout=8_000)
    shoot(stage, "16-stage-count", settle=12)
    # 配信で発表が済むまで、スマホには結果を出さない
    expect(phone.locator("h1").first).to_have_text("配信で発表中")
    stage.wait_for_selector(".banner", timeout=40_000)
    shoot(stage, "17-stage-winner", settle=3)
    phone.wait_for_selector(".done", timeout=60_000)
    shoot(phone, "18-done", settle=2)
    stage.bring_to_front()
    stage.keyboard.press("Enter")
    expect(stage.locator(".survey")).to_be_visible()
    shoot(stage, "19-stage-survey")
    stage.keyboard.press("Enter")
    expect(stage.locator(".banner")).to_be_visible()


def check_overflow(page: Page, name: str) -> None:
    if page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"):
        errors.append(f"{name}: 横にはみ出しています")


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", args=["--mute-audio"])
        desktop = browser.new_context(viewport={"width": 1920, "height": 1080})
        host = open_page(desktop, "司会", f"/host?r=practice#{HOST_KEY}")
        host.set_viewport_size({"width": 900, "height": 800})
        press_twice(host, "最初に戻す")
        shoot(host, "01-host", settle=2)

        stage = open_page(desktop, "配信", "/stage?r=practice")
        shoot(stage, "02-stage-start")
        stage.locator(".start").click()
        shoot(stage, "03-stage-lobby", settle=1.5)

        phone = open_page(new_phone(browser, 844), "スマホ", "/?r=practice")
        other_phone = open_page(new_phone(browser, 852), "別のスマホ", "/?r=practice")
        check_predictions(phone, other_phone)
        check_talks(phone)
        stage.bring_to_front()
        stage.keyboard.press("ArrowDown")
        shoot(stage, "09-stage-talks", settle=2)
        stage.keyboard.press("ArrowRight")
        shoot(stage, "09-stage-talk-focused", settle=2)
        stage.keyboard.press("Enter")
        expect(stage.locator(".prediction-board")).to_be_visible()
        shoot(stage, "09-stage-prediction", settle=5)
        stage.keyboard.press("Escape")
        expect(stage.locator(".cta")).to_be_visible()
        check_vote(host, stage, phone, other_phone)
        check_reveal(host, stage, phone)
        for page, name in [(phone, "スマホ"), (host, "司会")]:
            check_overflow(page, name)
        browser.close()
    if errors:
        sys.exit("\n".join(errors))
    print("OK")


if __name__ == "__main__":
    main()
