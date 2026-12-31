"""練習用の部屋で、司会画面の「予定どおりに進まないとき」の操作を順に押し、スマホと配信の画面がついてくるかを見る。

  KOHAKU_KEY=<司会用の鍵> uv run --with playwright python scripts/recovery.py <URL>

練習用の部屋の票は消える。
"""

import os
import sys

from playwright.sync_api import Page, expect, sync_playwright

BASE_URL = sys.argv[1].rstrip("/")
HOST_KEY = os.environ["KOHAKU_KEY"]


def operate(host: Page, name: str, title: str) -> None:
    """2回押して実行し、司会画面の見出しが変わるのを待つ"""
    button = host.locator("details li", has_text=name).locator("button")
    button.click()
    expect(button).to_have_text("もう一度押す")
    button.click()
    expect(host.locator("h1")).to_have_text(title, timeout=8_000)
    print("OK", name, "→", title)


def press_twice(host: Page, label: str) -> None:
    host.get_by_role("button", name=label).click()
    host.locator("button.primary, nav button", has_text="もう一度押すと").click()


def main() -> None:
    errors: list[str] = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", args=["--mute-audio"])
        desktop = browser.new_context(viewport={"width": 1920, "height": 1080})
        host, stage = desktop.new_page(), desktop.new_page()
        phone = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True).new_page()
        for page in (host, stage, phone):
            page.on("pageerror", lambda error: errors.append(str(error)))

        host.goto(f"{BASE_URL}/host?r=practice#{HOST_KEY}")
        press_twice(host, "最初に戻す")
        stage.goto(f"{BASE_URL}/stage?r=practice")
        stage.locator(".start").click()
        phone.goto(f"{BASE_URL}/?r=practice")
        phone.locator(".half.red .pick").click()
        phone.wait_for_selector(".is-red")
        host.locator("summary").click()

        # 1回押しただけでは実行せず、3秒で元の表示に戻る
        close = host.locator("details li", has_text="予想を今すぐ締め切る").locator("button")
        close.click()
        expect(close).to_have_text("実行", timeout=5_000)
        expect(host.locator("h1")).to_have_text("予想の受付中")

        operate(host, "予想を今すぐ締め切る", "LTの最中")
        expect(phone.locator(".join.during-talks")).to_be_visible(timeout=8_000)
        stage.bring_to_front()
        stage.keyboard.press("Enter")
        expect(stage.locator(".leader")).to_contain_text("予想の受付終了", timeout=8_000)
        operate(host, "予想を5分だけ再開する", "予想の受付中")
        expect(stage.locator(".deadline")).to_contain_text("締切", timeout=8_000)

        press_twice(host, "投票を始める")
        phone.wait_for_selector(".choose .time", timeout=8_000)
        phone.locator(".half.white .pick").click()
        phone.wait_for_selector(".is-white")
        operate(host, "投票前に戻す", "予想の受付中")
        expect(phone.locator(".choose .time")).to_have_count(0, timeout=8_000)
        expect(stage.locator(".cta")).to_be_visible(timeout=8_000)

        press_twice(host, "投票を始める")
        # 戻す前の票が残っている
        expect(host.locator(".people b")).to_have_text("1")
        phone.wait_for_selector(".is-white .time", timeout=8_000)
        operate(host, "投票を今すぐ締め切る", "遅れて届く票を待っています")
        expect(host.locator("h1")).to_have_text("投票を締め切りました", timeout=25_000)
        press_twice(host, "結果を発表する")
        stage.wait_for_selector(".ballot-count", timeout=8_000)
        operate(host, "発表を取り消す", "投票を締め切りました")
        stage.wait_for_selector(".sealed", timeout=8_000)
        phone.wait_for_selector(".counting", timeout=8_000)
        browser.close()
    if errors:
        sys.exit("\n".join(errors))
    print("OK")


if __name__ == "__main__":
    main()
