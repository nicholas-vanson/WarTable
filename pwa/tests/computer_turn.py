"""Exercise a local computer-to-human handoff in a fresh phone-sized browser."""
import shutil
import sys

from playwright.sync_api import expect, sync_playwright


def check(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page(viewport={"width": 393, "height": 800}, is_mobile=True, has_touch=True)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        page.locator("#newGlobal").click()
        page.locator('input[value="total"]').check()
        page.locator('[data-seats="Allies"]').click()
        page.locator('[data-seat="Russians"]').select_option("3")
        page.locator("#startGame").click()

        toggle = page.locator('[data-act="computer-toggle"]')
        toggle.click()
        expect(toggle).to_have_text("Resume computer")
        toggle.click()
        page.locator("#exerciseMenu").click()
        page.locator("#continueGlobal").click()

        page.locator('[data-act="begin-turn"]').wait_for(timeout=120000)
        match = page.evaluate("JSON.parse(localStorage.getItem('wartable.global1940.match.v1'))")
        assert match["power"] == "Russians" and match["phase"] == "briefing"
        assert match["controllers"]["Russians"] == 3 and match["victoryMode"] == "total"
        review, = match["turnReviews"]
        assert review["controller"] == "computer" and review["record"][-1]["income"]
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    check(sys.argv[1])
