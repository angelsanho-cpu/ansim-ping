import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'v63'))
import functional_v63 as F
from playwright.sync_api import sync_playwright
res=[]
def chk(n, ok, d=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + ('' if ok else ' | ' + str(d)[:300]))
with sync_playwright() as p:
    b=p.chromium.launch()
    for code in (500, 502, 503, 429):
        ctx=b.new_context(viewport={'width':390,'height':844}, service_workers='allow')
        F.stub_supabase(ctx, mode='caregiver'); pg=ctx.new_page(); errs=F.errwatch(pg)
        F.seed(pg,'sw01',[F.op_cfg(F.cfg())])
        pg.goto(F.BASE+'/index.html?room=sw01#k=caregiver1', wait_until='load'); pg.wait_for_timeout(1500)
        pg.evaluate("navigator.serviceWorker.ready.then(()=>1)"); pg.wait_for_timeout(1500)
        ctl = pg.evaluate("!!navigator.serviceWorker.controller")
        if not ctl: pg.reload(); pg.wait_for_timeout(1500); ctl = pg.evaluate("!!navigator.serviceWorker.controller")
        state={'on':True}; seen=[]
        def bad(route):
            if route.request.url.split('?')[0].endswith('/index.html'): seen.append(route.request.resource_type)
            if state['on'] and route.request.url.split('?')[0].endswith('/index.html'):
                return route.fulfill(status=code, body='<h1>SERVER ERROR %d</h1>' % code, content_type='text/html')
            return route.fallback()
        ctx.route('**/*', bad)
        pg.reload(); pg.wait_for_timeout(2500)
        t=pg.inner_text('body')
        chk('%d 서비스워커 제어 중' % code, ctl); print('   요청 종류:', seen[:3])
        chk('%d 새로고침 때 오류 페이지 대신 앱이 열림' % code, 'SERVER ERROR' not in t and pg.locator('.dose[data-a="slot"]').count()>=4, t[:120])
        state['on']=False
        ctx.close()
    # 정상일 땐 네트워크 우선 그대로 + 404 같은 다른 응답은 그대로
    ctx=b.new_context(viewport={'width':390,'height':844}, service_workers='allow'); pg=ctx.new_page()
    pg.goto(F.BASE+'/index.html', wait_until='load'); pg.wait_for_timeout(2500); pg.reload(); pg.wait_for_timeout(1500)
    r=pg.goto(F.BASE+'/no-such-page-xyz.html'); pg.wait_for_timeout(800)
    chk('404는 그대로 404', r is not None and r.status==404, r.status if r else None)
    ctx.close(); b.close()
print(f'{sum(res)}/{len(res)}')
sys.exit(0 if all(res) else 1)
