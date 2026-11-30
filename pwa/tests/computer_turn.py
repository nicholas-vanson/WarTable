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
            bounds = order.bounding_box()
            assert bounds["x"] < 1 and abs(bounds["width"]-width) < 1, bounds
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
        tree = page.locator("#journalTree")
        assert tree.locator("details[open]").count() == 0
        tree.locator(".journal-year > summary").click()
        tree.locator(".journal-round > summary").click()
        last_turn = tree.locator(".journal-turn").filter(has=page.locator("summary", has_text="Germany"))
        last_turn.locator(":scope > summary").click()
        def expand_phase(name):
            phase = last_turn.locator(".journal-phase").filter(has=page.locator(":scope > summary", has_text=name))
            phase.locator(":scope > summary").click()
            return phase
        purchase = expand_phase("Purchase and repair")
        purchase.locator(".journal-event > summary").click()
        receipt = next(e["detail"] for e in review["record"] if e["title"] == "Purchase & Repair")
        expect(purchase).to_contain_text(receipt)
        combat = last_turn.locator(".journal-phase").filter(has=page.get_by_text("Combat", exact=True))
        combat.locator(":scope > summary").click()
        france = combat.locator(".journal-battle").filter(has=page.locator("summary", has_text="France"))
        france.locator(":scope > summary").click()
        expect(france.locator(".journal-forces")).to_contain_text("Defending")
        assert france.locator(".journal-forces").inner_text().count("Lost") == 2
        france.get_by_text("Forces and losses by unit", exact=True).click()
        expect(france.locator(".journal-units")).to_contain_text("Infantry")
        saved = page.evaluate("localStorage.getItem('wartable.global1940.match.v1')")
        for label in ["Preview before move", "Locate on current map"]:
            button = france.get_by_role("button", name=label)
            button.click()
            expect(page.locator("#objectiveBack")).to_be_visible()
            if label.startswith("Preview"):
                assert page.locator("#reviewInk [data-review-route]").count() > 0
                expect(page.locator('#reviewInk [data-place="fr"][data-nation="France"]').first).to_be_attached()
            page.locator("#zoomOut").click()
            page.locator("#objectiveBack").click()
            expect(button).to_be_focused()
            assert saved == page.evaluate("localStorage.getItem('wartable.global1940.match.v1')")
        moves = expand_phase("Noncombat moves")
        moves.locator(".journal-event > summary").first.click()
        moves.get_by_role("button", name="Preview before move").first.click()
        expect(page.locator("#reviewMapKey")).to_contain_text("before noncombat moves")
        page.keyboard.press("Escape")
        expect(tree).to_be_visible()
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    check(sys.argv[1])
