"""Check the board toolbar in Chromium standalone app mode. Pass a local playtest URL."""
import shutil
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def phone_window(session, width, height, *, smaller_by=0, **insets):
    session.send('Emulation.setDeviceMetricsOverride', {
        'width': width, 'height': height, 'deviceScaleFactor': 2.625, 'mobile': True,
        'screenWidth': width, 'screenHeight': height,
        'screenOrientation': {'type': 'portraitPrimary' if width < height else 'landscapePrimary',
                              'angle': 0 if width < height else 90},
    })
    session.send('Emulation.setTouchEmulationEnabled', {'enabled': True})
    session.send('Emulation.setSmallViewportHeightDifferenceOverride', {'difference': smaller_by})
    session.send('Emulation.setSafeAreaInsetsOverride', {'insets': insets})


def toolbar(page, usable_height, left=0, right=0, top=0):
    # Both bars must fit and accept taps in the *same* visible rectangle.
    page.wait_for_function("""([bottom,left,right,top])=>{
      const view=visualViewport, header=document.getElementById('exerciseHeader').getBoundingClientRect();
      const nav=document.getElementById('boardNav'), keys=[...nav.querySelectorAll('button')];
      const box=nav.getBoundingClientRect(), board=document.getElementById('exerciseBoard').getBoundingClientRect();
      const root=document.scrollingElement;
      return Math.abs(header.top-Math.max(top,view.offsetTop))<1.1 && Math.abs(header.bottom-board.top)<1.1 &&
        root.scrollTop===0 && root.scrollHeight<=Math.max(innerHeight,root.clientHeight)+1 &&
        keys.length===5 && Math.abs(box.bottom-bottom)<1.1 && Math.abs(box.top-board.bottom)<1.1 &&
        [document.getElementById('boardSettings'),...keys].every(key=>{
          const r=key.getBoundingClientRect();
          return r.height>=44 && r.width>=44 && r.left>=Math.max(left,view.offsetLeft)-1 &&
            r.right<=Math.min(innerWidth-right,view.offsetLeft+view.width)+1 && r.bottom<=bottom+1 &&
            key.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
    }""", arg=[usable_height,left,right,top], timeout=5000)


def tap(session,button):
    rect=button.bounding_box()
    session.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[
        {'x':rect['x']+rect['width']/2,'y':rect['y']+rect['height']/2}]})
    session.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})


def swipe_up(session, x, start_y, distance):
    for step in range(9):
        session.send('Input.dispatchTouchEvent',{'type':'touchMove' if step else 'touchStart',
                     'touchPoints':[{'x':x,'y':start_y-distance*step/8}]})
    session.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})


def check(url):
    with sync_playwright() as playwright, TemporaryDirectory() as profile:
        chromium=shutil.which('chromium')
        context=playwright.chromium.launch_persistent_context(
            profile,executable_path=chromium,headless=False,no_viewport=True,
            args=['--ozone-platform=headless','--app='+url,'--no-sandbox','--disable-dev-shm-usage'])
        page=context.pages[0]
        session=context.new_cdp_session(page)
        phone_window(session,412,820)
        page.goto(url+'#global')
        page.wait_for_selector('#scale:not(:empty)')
        assert page.evaluate("matchMedia('(display-mode: standalone)').matches")

        # 100dvh can still be 820px when the unobstructed viewport is only 756px.
        session.send('Emulation.setSmallViewportHeightDifferenceOverride', {'difference':64})
        toolbar(page,756)
        page.locator('#resizePanel').press('End')
        toolbar(page,756)
        for _ in range(2):
            expanded=page.locator('#ordersButton').get_attribute('aria-expanded')
            tap(session,page.locator('#ordersButton'))
            expect(page.locator('#ordersButton')).to_have_attribute('aria-expanded','false' if expanded=='true' else 'true')
            toolbar(page,756)
        for button in ('warStatus','journal','help'):
            tap(session,page.locator('#'+button))
            expect(page.locator('#dialog')).to_be_visible()
            tap(session,page.locator('#closeDialog'))
            toolbar(page,756)

        for bottom in (24,48):
            phone_window(session,360,740,bottom=bottom,top=24)
            toolbar(page,740-bottom,top=24)
        # Android can describe one obstruction through more than one metric.
        phone_window(session,360,740,smaller_by=48,bottom=48,bottomMax=48)
        toolbar(page,692)
        phone_window(session,820,412,smaller_by=24,bottomMax=48,right=48)
        toolbar(page,364,right=48)

        # Some system overlays resize only the visual viewport. Restore that metric on resume.
        phone_window(session,412,820)
        page.evaluate("""()=>{
          Object.defineProperty(visualViewport,'height',{configurable:true,value:700});
          visualViewport.dispatchEvent(new Event('resize'));
        }""")
        toolbar(page,700)
        page.evaluate("""()=>{delete visualViewport.height;window.dispatchEvent(new Event('pageshow'));}""")
        toolbar(page,820)

        page.locator('[data-act="begin-turn"]').click()
        page.locator('#resizePanel').press('Home')
        panel=page.locator('.panel-scroll')
        rect=panel.bounding_box()
        assert panel.evaluate('p=>p.scrollHeight>p.clientHeight && p.scrollTop===0')
        swipe_up(session,rect['x']+rect['width']/2,rect['y']+rect['height']*.85,rect['height']*.7)
        page.wait_for_function("document.querySelector('.panel-scroll').scrollTop>0")
        toolbar(page,820)
        page.evaluate("window.scrollTo(0,600)")
        toolbar(page,820)

        # Magnification reduces the visible height even with identical device metrics.
        session.send('Emulation.setPageScaleFactor',{'pageScaleFactor':1.25})
        page.wait_for_function("Math.abs(visualViewport.scale-1.25)<.01")
        toolbar(page,page.evaluate("visualViewport.offsetTop+visualViewport.height"))
        # Android can pan the visible rectangle without another resize event.
        bar=page.locator('#boardNav').bounding_box()
        swipe_up(session,bar['width']/2,bar['y']+bar['height']/2,230)
        page.wait_for_function("Math.abs(visualViewport.offsetTop+visualViewport.height-innerHeight)<1")
        toolbar(page,820)
        session.send('Emulation.setPageScaleFactor',{'pageScaleFactor':1})
        toolbar(page,820)

        # Refresh, then follow the actual Menu and Continue controls with a shorter app window.
        # A document reload during either transition loses Chromium's reported small viewport.
        page.reload()
        page.wait_for_selector('#scale:not(:empty)')
        session.send('Emulation.setSmallViewportHeightDifferenceOverride', {'difference':64})
        toolbar(page,756)
        document_start=page.evaluate('performance.timeOrigin')
        snapshot=page.evaluate("localStorage.getItem('wartable.global1940.match.v1')")
        assert snapshot and page.locator('#skipResearch').is_visible()
        for _ in range(2):
            tap(session,page.locator('#exerciseMenu'))
            expect(page.locator('#continueGlobal')).to_be_visible()
            assert abs(page.locator('#launcher').bounding_box()['height']-756)<1
            page.locator('#continueGlobal').scroll_into_view_if_needed()
            tap(session,page.locator('#continueGlobal'))
            toolbar(page,756)
            assert page.evaluate('performance.timeOrigin')==document_start
            assert page.evaluate("localStorage.getItem('wartable.global1940.match.v1')")==snapshot
        # System bars and orientation can also change while the player is in the menu.
        page.go_back()
        expect(page.locator('#launcher')).to_be_visible()
        phone_window(session,820,412,bottomMax=48,right=48)
        page.go_forward()
        toolbar(page,364,right=48)
        tap(session,page.locator('#exerciseMenu'))
        expect(page.locator('#launcher')).to_be_visible()
        expect(page.locator('#boardNav')).to_be_hidden()

        page.goto(url+'#exercise/west')
        page.wait_for_selector('#scale:not(:empty)')
        phone_window(session,320,568,smaller_by=48)
        toolbar(page,520)
        context.close()

        browser=playwright.chromium.launch(executable_path=chromium,args=['--no-sandbox'])
        tab=browser.new_context(is_mobile=True,has_touch=True,service_workers='block').new_page()
        session=tab.context.new_cdp_session(tab)
        phone_window(session,412,820)
        tab.goto(url+'#global');tab.wait_for_selector('#scale:not(:empty)')
        session.send('Emulation.setSmallViewportHeightDifferenceOverride', {'difference':64})
        assert tab.evaluate("matchMedia('(display-mode: browser)').matches")
        toolbar(tab,820)
        browser.close()


if __name__=='__main__':
    check(sys.argv[1])
