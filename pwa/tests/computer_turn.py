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
        order = page.get_by_role("list", name="National turn order")
        powers = ["Germany", "Soviet Union", "Japan", "United States", "China",
                  "United Kingdom", "Italy", "ANZAC", "France"]
        assert order.locator("li").evaluate_all("(items) => items.map(i => i.getAttribute('aria-label'))") == powers
        current = order.locator('[aria-current="step"]')
        expect(current).to_have_attribute("aria-label", "Germany")
        heading = page.locator("#exerciseHeader h1")
        expect(heading).to_contain_text("Germany’s turn")
        expect(heading).to_contain_text("Round 1 · Computer")
        for width, height in [(320, 640), (844, 390), (1280, 720)]:
            page.set_viewport_size({"width": width, "height": height})
            assert order.locator("li").evaluate_all("""items => items.every(item => {
              const r = item.getBoundingClientRect();
              return r.left >= 0 && r.right <= innerWidth + 1 && r.width >= item.scrollWidth - 1;
            })""")
        page.set_viewport_size({"width": 393, "height": 800})
        toggle.click()
        page.locator("#exerciseMenu").click()
        page.locator("#continueGlobal").click()

        page.locator('[data-act="begin-turn"]').wait_for(timeout=120000)
        match = page.evaluate("JSON.parse(localStorage.getItem('wartable.global1940.match.v1'))")
        assert match["power"] == "Russians" and match["phase"] == "briefing"
        assert match["controllers"]["Russians"] == 3 and match["victoryMode"] == "total"
        review, = match["turnReviews"]
        assert review["controller"] == "computer" and review["record"][-1]["income"]
        expect(current).to_have_attribute("aria-label", "Soviet Union")
        expect(heading).to_contain_text("Soviet Union’s turn")
        expect(heading).to_contain_text("Round 1 · Player 3")
        page.locator("#journal").click()
        last_turn = page.locator("#dialogBody > details[open]")
        expect(last_turn.locator(":scope > summary")).to_contain_text("Germany · Computer")
        receipt = next(e["detail"] for e in review["record"] if e["title"] == "Purchase & Repair")
        for entry in [receipt, "Mobilized", "Income collected"]:
            expect(last_turn).to_contain_text(entry)
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    check(sys.argv[1])
