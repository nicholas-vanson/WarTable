"""Exercise map navigation in Chromium. Pass a hosted site or standalone HTML URL."""
import json
import sys
from math import isclose
from pathlib import Path

from playwright.sync_api import sync_playwright

KEY = 'wartable.global1940.match.v1'
SURVEY = json.loads((Path(__file__).resolve().parents[1]/'assets/world-sectors.json').read_text())
PERIOD = SURVEY['projection']['width']


def ready(page):
    page.wait_for_function("document.querySelector('#scale').textContent.includes('%')")


def set_camera(page, x, y, z):
    page.evaluate("""([key,x,y,z])=>{
      const match=JSON.parse(localStorage.getItem(key));
      match.combat.view={x,y,z,projection:'printed-1940',surveyZoom:true};
      localStorage.setItem(key,JSON.stringify(match));
    }""", [KEY,x,y,z])
    page.reload()
    ready(page)


def camera(page):
    return page.evaluate("""()=>{
      const b=document.querySelector('#map').viewBox.baseVal;
      return [b.x+b.width/2,b.y+b.height/2,b.width];
    }""")


def gameplay(page):
    return page.evaluate("""key=>{
      const match=JSON.parse(localStorage.getItem(key));delete match.combat.view;return match;
    }""",KEY)


def screen_point(page, x, y):
    return page.locator('#map').evaluate("""(m,xy)=>{
      const p=new DOMPoint(...xy).matrixTransform(m.getScreenCTM());return [p.x,p.y];
    }""",[x,y])


def focus(page,name,lap=0,touch=True):
    x,y = SURVEY['sectors'][name]['center']
    px,py = screen_point(page,x+lap*PERIOD,y)
    assert page.evaluate("([x,y])=>!!document.elementFromPoint(x,y)?.closest('#map')",[px,py]),(name,px,py)
    before=camera(page)
    state=gameplay(page)
    if touch:
        page.touchscreen.tap(px,py)
        page.touchscreen.tap(px+1,py)
    else:
        page.mouse.dblclick(px,py,delay=35)
    page.wait_for_timeout(350)
    cx,cy,width=camera(page)
    assert abs((cx-x+PERIOD/2)%PERIOD-PERIOD/2)<1 and abs(cy-y)<1,(name,cx,cy,x,y)
    assert isclose(before[2]/width,1.25,rel_tol=.002),(before,width)
    assert gameplay(page)==state,name
    return px,py


def check(url):
    with sync_playwright() as w:
        browser=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
        context=browser.new_context(viewport={'width':412,'height':894},is_mobile=True,has_touch=True,
                                    reduced_motion='reduce',service_workers='block')
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url.split('#')[0]+'#global');ready(page)
        if not page.locator('#ordersPanel').is_hidden():page.locator('#ordersButton').click()
        assert page.locator('#polar-margins [data-place],#polar-margins [data-sea]').count()==0
        assert page.locator('#regions [data-place],#seaZones [data-place]').count()==len(SURVEY['sectors'])
        for name in ('north','south'):
            el=page.locator('#polar-'+name)
            assert el.evaluate("e=>Number(e.getAttribute('width'))===16000 && !!e.getAttribute('href')")
            page.evaluate("""async name=>{const i=new Image();i.src=document.querySelector('#polar-'+name).getAttribute('href');await i.decode();}""",name)
        # Test an ordinary target and both directions of the cut sheet.
        x,y=SURVEY['sectors']['France']['center']
        set_camera(page,x+90,y+40,.8);focus(page,'France',touch=False)
        for name,x,lap in [('British Columbia',80,-1),('Alberta Saskatchewan Manitoba',15935,1)]:
            y=SURVEY['sectors'][name]['center'][1]
            set_camera(page,x,y,.65);focus(page,name,lap)
        # Overview must allow a focus even when the entire playable board fits on a phone.
        page.locator('#overview').click()
        focus(page,'Greenland')
        # A sea zone and its adjacent decorative ocean have distinct hit behavior.
        x,y=SURVEY['sectors']['59 Sea Zone']['center']
        set_camera(page,x-200,y-15,.8);focus(page,'59 Sea Zone')
        set_camera(page,6500,8140,.8)
        where=camera(page);state=gameplay(page)
        pt=screen_point(page,6530,8140)
        page.touchscreen.tap(*pt);page.touchscreen.tap(*pt);page.wait_for_timeout(340)
        assert camera(page)==where and state==gameplay(page)
        assert 'S' in page.locator('#coordinates').inner_text()
        # A drag after a tap must stay a drag, never a delayed selection.
        x,y=SURVEY['sectors']['France']['center']
        set_camera(page,x+50,y,.8)
        pt=screen_point(page,x,y);state=gameplay(page);before=camera(page)
        page.mouse.click(*pt);page.mouse.move(*pt);page.mouse.down()
        page.mouse.move(pt[0]+55,pt[1]+16,steps=5);page.mouse.up();page.wait_for_timeout(350)
        assert isclose(camera(page)[2],before[2]) and gameplay(page)==state
        cdp=context.new_cdp_session(page)
        for kind,gap in [('touchStart',12),('touchMove',22),('touchMove',36),('touchEnd',0)]:
            points=[{'x':pt[0]+d,'y':pt[1],'id':i} for i,d in enumerate([-gap,gap])] if gap else []
            cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        page.wait_for_timeout(350)
        assert camera(page)[2]<before[2] and gameplay(page)==state
        # Single taps still inspect. At the zoom ceiling, centering remains available.
        set_camera(page,x+60,y,2)
        pt=screen_point(page,x,y);page.touchscreen.tap(*pt);page.wait_for_timeout(350)
        assert gameplay(page)['combat']['ui'].get('inspect')=='fr'
        state=gameplay(page);page.touchscreen.tap(*pt);page.touchscreen.tap(*pt);page.wait_for_timeout(350)
        cx,cy,_=camera(page)
        assert abs(cx-x)<1 and abs(cy-y)<1 and gameplay(page)==state
        assert page.locator('#scale').inner_text()=='200%'
        # Double-tapping an eligible attack target must not start a route or move units.
        if page.locator('#ordersPanel').is_hidden():page.locator('#ordersButton').click()
        page.locator('[data-act="begin-turn"]').click()
        for control,after in [('#skipResearch','#confirmOrder'),('#confirmOrder','#hold')]:
            page.locator(control).focus();page.keyboard.down('Enter')
            try:page.locator(after).wait_for(state='attached')
            finally:page.keyboard.up('Enter')
        set_camera(page,x+80,y,.8)
        page.locator('#forces [data-place="wg"][data-unit="inf"][data-role="home"]').first.press('Enter')
        assert gameplay(page)['combat']['ui']['stack']=='inf'
        focus(page,'France')
        pt=screen_point(page,x,y);page.touchscreen.tap(*pt);page.wait_for_timeout(350)
        orders=gameplay(page)['combat']['game']['orders']
        assert len(orders)==1 and orders[0]['from']=='wg' and orders[0]['to']=='fr'
        # On the bounded Western Front sheet a phone can see past both edges at overview.
        page.close();page=context.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url.split('#')[0]+'#exercise/west');ready(page)
        page.locator('#overview').click();before=camera(page)
        x,y=571,1087
        pt=screen_point(page,x,y);page.touchscreen.tap(*pt);page.touchscreen.tap(*pt)
        page.wait_for_timeout(350);cx,cy,width=camera(page)
        assert abs(cx-x)<1 and abs(cy-y)<1 and isclose(before[2]/width,1.25,rel_tol=.002)
        assert not errors,errors
        browser.close()


if __name__=='__main__':
    check(sys.argv[1])
