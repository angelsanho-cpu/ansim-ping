"""안심핑 v6.7.5 — 문서 페이지·특수 상태 감사 (라이브 + 로컬)

- 첫 화면 / 처리방침 / 도움말 / 약국 인쇄 키트 / 관리자: 360·390 × 라이트·다크
  가로 넘침 0 · 44px 미만 터치 0 · 대비 4.5:1 미만 0 · 글자 잘림 0 · undefined/NaN 0 · JS 오류 0
- 특수 상태: 보기 전용 꼬리말, 새 방 등록 실패 경고·다시 등록, 없는 방 안내
실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v671/pages_v672.py
"""
import http.server, socketserver, threading, json, os, re, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
LIVE = 'https://angelsanho-cpu.github.io/ansim-ping'
SRC = open(os.path.join(ROOT, 'tests/v671/audit_v672.py'), encoding='utf-8').read()
NS = {}
for name in ['TAP_JS', 'CONTRAST_JS', 'SMALL_JS', 'CLIP_JS', 'ART_JS', 'GRADIENT_JS']:
    m = re.search(name + r' = """(.*?)"""', SRC, re.S)
    NS[name] = m.group(1)
fails = []


def audit(pg, tag):
    r = {
        'tap': pg.evaluate(NS['TAP_JS']), 'contrast': pg.evaluate(NS['CONTRAST_JS']),
        'gradient': pg.evaluate(NS['GRADIENT_JS']), 'small': pg.evaluate(NS['SMALL_JS']),
        'clip': pg.evaluate(NS['CLIP_JS']), 'art': pg.evaluate(NS['ART_JS']),
        'overflow': pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')}
    if tag.split()[0] in ('인쇄키트', '처리방침', '도움말', '관리자'):
        r['tap'] = [x for x in r['tap'] if ' · ' not in x]   # 본문 속 인라인 링크는 44px 규칙 예외
    if tag.split()[0] == '인쇄키트':
        r['small'], r['clip'] = [], []                    # 인쇄물 미리보기(축소 화면)는 제외
    r['gradient'] = [x for x in r['gradient'] if 'logo' not in x]   # 이모지 아이콘
    for k, label in [('tap', '44px미만'), ('contrast', '대비부족'), ('gradient', '그라데이션대비'),
                     ('small', '14px미만'), ('clip', '글자잘림'), ('art', '깨진문구')]:
        if r[k]:
            fails.append((tag, label, r[k][:6]))
    if r['overflow'] > 0:
        fails.append((tag, '가로넘침', r['overflow']))
    print(' ', tag, 'done')


def stub(ctx, create_status=200, created=None):
    st = {'created': True if created is None else created}
    def handle(route):
        fn = route.request.url.split('/rpc/')[-1].split('?')[0]
        out = {'ansim_room': {'exists': st['created'], 'mode': 'demo' if st['created'] else ''},
               'ansim_pull': {'ops': [], 'cursor': 0}, 'ansim_push': 1,
               'ansim_invite_state': {'exp': '', 'expired': False},
               'ansim_cron_status': {'ok': True, 'version': 'v6', 'last': ''},
               'ansim_support_send': {'ok': True, 'id': 't', 'code': 'A'}, 'ansim_support_list': {'items': [], 'code': 'A'}}
        if fn in ('ansim_create_room', 'ansim_create_room_owned'):
            if create_status != 200:
                return route.fulfill(status=create_status, content_type='application/json', body='{"message":"boom"}')
            st['created'] = True
            return route.fulfill(status=200, content_type='application/json', body='true')
        route.fulfill(status=200, content_type='application/json', body=json.dumps(out.get(fn)))
    ctx.route('**/rest/v1/rpc/**', handle)


socketserver.TCPServer.allow_reuse_address = True


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d' % PORT

with sync_playwright() as p:
    b = p.chromium.launch()
    pages = [('첫화면', '/?'), ('처리방침', '/privacy.html'), ('도움말', '/help.html'),
             ('인쇄키트', '/print-kit.html'), ('관리자', '/admin.html')]
    for name, path in pages:
        for w, h in [(360, 800), (390, 844)]:
            for dark in (False, True):
                c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block',
                                  color_scheme='dark' if dark else 'light', locale='ko-KR')
                pg = c.new_page(); errs = []
                pg.on('pageerror', lambda e: errs.append(str(e)))
                pg.on('console', lambda m: errs.append(m.text[:120]) if m.type == 'error' else None)
                pg.goto(BASE + path, wait_until='networkidle'); pg.wait_for_timeout(700)
                audit(pg, '%s %d%s' % (name, w, 'D' if dark else 'L'))
                if errs:
                    fails.append(('%s %d%s' % (name, w, 'D' if dark else 'L'), 'JS오류', errs[:4]))
                c.close()

    # 보기 전용 꼬리말·공유 카드 (로컬 · 데모)
    for w, dark in [(360, False), (390, True)]:
        c = b.new_context(viewport={'width': w, 'height': 844}, service_workers='block',
                          color_scheme='dark' if dark else 'light', locale='ko-KR')
        stub(c)
        c.add_init_script(script="try{localStorage.setItem('ansim:viewonly:qaview01','1');localStorage.setItem('ansim:consent:room:qaview01',String(Date.now()));}catch(e){}")
        pg = c.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text[:120]) if m.type == 'error' else None)
        pg.goto(BASE + '/index.html?room=qaview01&mode=family', wait_until='load'); pg.wait_for_timeout(1500)
        txt = pg.inner_text('body')
        if '우리 부모님 약도' not in txt:
            fails.append(('보기전용 %d' % w, '꼬리말 없음', txt[:120]))
        if '전달 안 된 기록' in txt:
            fails.append(('보기전용 %d' % w, '전달 안 된 기록 오탐', [l for l in txt.split('\n') if '전달' in l]))
        audit(pg, '보기전용 %d%s' % (w, 'D' if dark else 'L'))
        if errs:
            fails.append(('보기전용 %d' % w, 'JS오류', errs[:4]))
        c.close()

    # 새 방 등록 실패 → 경고 · 다시 등록 성공 (v7.2: 새 방은 보호자 로그인 후 ansim_create_room_owned)
    c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', locale='ko-KR')
    stub(c, create_status=500, created=False)
    c.add_init_script(script="try{localStorage.setItem('ansim:consent:v1',String(Date.now()));"
                      "localStorage.setItem('ansim:auth',JSON.stringify({access_token:'at-qa',refresh_token:'rt-qa',"
                      "expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'u-qa',email:'qa@example.com',provider:'email'}}));}catch(e){}")
    pg = c.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/index.html', wait_until='load'); pg.wait_for_timeout(800)
    pg.evaluate("()=>{const a=document.querySelector('[data-a=\"newroom\"]'); a&&a.click()}"); pg.wait_for_timeout(300)
    if pg.evaluate("()=>!!document.querySelector('[data-a=\"cs-ok\"]')"):
        pg.click('[data-a="cs-a"]'); pg.click('[data-a="cs-b"]'); pg.click('[data-a="cs-ok"]'); pg.wait_for_timeout(2600)
    for _ in range(10):
        if '아직 서버에 방이 등록되지 않았어요' in pg.inner_text('body'):
            break
        pg.wait_for_timeout(700)
    t = pg.inner_text('body')
    if '아직 서버에 방이 등록되지 않았어요' not in t:
        fails.append(('등록실패', '경고 없음', t[:300]))
    if pg.evaluate("()=>!!document.querySelector('.rc-code')"):
        fails.append(('등록실패', '실패인데 복구 코드 노출', 'rc-code visible'))
    ok = pg.evaluate("()=>{const b=[...document.querySelectorAll('[data-a=\"room-retry\"]')].filter(e=>e.offsetParent); if(!b.length) return 0; b[0].click(); return 1}")
    if ok:
        # 이번엔 성공 응답으로 바꿉니다
        c.unroute('**/rest/v1/rpc/**'); stub(c, create_status=200, created=False)
        pg.evaluate("()=>{const b=[...document.querySelectorAll('[data-a=\"room-retry\"]')].filter(e=>e.offsetParent); if(b[0])b[0].click()}")
        pg.wait_for_timeout(2200)
        t2 = pg.inner_text('body')
        if '아직 서버에 방이 등록되지 않았어요' in t2:
            fails.append(('등록재시도', '경고가 사라지지 않음', t2[:250]))
        if not pg.evaluate("()=>!!document.querySelector('[data-a=\"share\"]')"):
            fails.append(('등록재시도', '가족 링크 카드 복귀 안 함', t2[:250]))
    else:
        fails.append(('등록실패', '다시 등록 버튼 없음', t[:300]))
    if errs:
        fails.append(('등록실패', 'JS오류', errs[:4]))
    c.close()
    b.close()

print('\n=== 결과 ===')
if not fails:
    print('모든 문서·특수 상태 통과')
else:
    for f in fails:
        print('FAIL |', f[0], '|', f[1], '|', json.dumps(f[2], ensure_ascii=False)[:500])
    print('실패', len(fails), '건')
sys.exit(0 if not fails else 1)
