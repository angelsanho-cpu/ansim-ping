"""안심핑 v6.4 — 1:1 오류 문의 · 처리방침 · 관리자 화면 검증.

  A) 처리방침: "확인 중"/사업자등록번호 빈칸 없음 · 이메일 표시 · 서울 리전 유지
  B) 앱 1:1 문의: 설정에서 열기 · 분류/제목/내용 입력 · 사진 2장 자동 축소(가로 1000px·300KB 이하)
     · 보내기(support_submit 실제 스펙) · 내 문의·답변 렌더 · 방 없는 기기 코드 모드 · 다크 모드
  C) admin.html: 비밀번호 → SHA-256(support_admin_list) · 틀린 비밀번호 안내 · 필터 · 사진 크게 보기
     · 기기/버전 메타 · 답변 저장(support_admin_reply) · noindex · 비밀번호/해시 하드코딩 없음

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/support/support_v1.py
"""
import http.server, socketserver, threading, json, os, re, sys, time, base64, hashlib, io
from playwright.sync_api import sync_playwright
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = '/workspace/reports/support-v1'
os.makedirs(OUT, exist_ok=True)
socketserver.TCPServer.allow_reuse_address = True

class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a):
        pass

srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{PORT}'

FAILS = []
CHECKS = [0]
def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:300])

# 큰 사진(2400x3200) — 자동 축소 확인용
photo_path = os.path.join(OUT, 'test-photo-2400.jpg')
im = Image.new('RGB', (2400, 3200), (240, 245, 250))
px = im.load()
for y in range(0, 3200, 8):
    for x in range(0, 2400, 8):
        px[x, y] = ((x * 7) % 256, (y * 5) % 256, 120)
im.save(photo_path, 'JPEG', quality=95)

# 작은 PNG(썸네일 확인용)
buf = io.BytesIO()
Image.new('RGB', (120, 90), (30, 120, 90)).save(buf, 'PNG')
SMALL_PNG = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()

NOW_MS = int(time.time() * 1000)
RIGHT_HASH = hashlib.sha256(b'right-password').hexdigest()
TICKETS = [
    {'id': 2, 'no': 'AN-3F9A2C71', 'app': 'ansim', 'room': 'pouchdemo77', 'cat': 'screen',
     'title': '체크 버튼이 안 눌려요', 'body': '오늘 체크에서 아침약을 눌러도 표시가 안 됩니다.\n두 번 눌러 봤어요.',
     'photos': [SMALL_PNG], 'meta': {'ver': 'v6.4', 'role': 'family', 'theme': 'light', 'fs': '1', 'px': '390x844',
                                      'lang': 'ko-KR', 'ua': 'Mozilla/5.0 (Linux; Android 14) Chrome/131'},
     'status': 'answered', 'answer': '사진 감사합니다. 다음 업데이트에서 고치겠습니다.', 'at': NOW_MS - 3600_000,
     'ansAt': NOW_MS - 1800_000, 'expAt': NOW_MS + 29 * 86400_000},
    {'id': 1, 'no': 'JS-77AA11BB', 'app': 'jaksim', 'room': None, 'cat': 'other',
     'title': '작심삼공일 문의', 'body': '나무가 안 자라요', 'photos': [],
     'meta': {'ver': 'v3.5', 'role': 'child', 'theme': 'dark', 'fs': '0', 'px': '360x780', 'lang': 'ko-KR', 'ua': 'SamsungBrowser'},
     'status': 'open', 'answer': None, 'at': NOW_MS - 7200_000, 'ansAt': None, 'expAt': NOW_MS + 29 * 86400_000},
]
MYLIST = [
    {'no': 'AN-3F9A2C71', 'cat': 'screen', 'title': '체크 버튼이 안 눌려요', 'body': '오늘 체크에서 아침약을 눌러도 표시가 안 됩니다.',
     'photos': 1, 'status': 'answered', 'answer': '사진 감사합니다. 다음 업데이트에서 고치겠습니다.', 'at': NOW_MS - 3600_000,
     'ansAt': NOW_MS - 1800_000, 'expAt': NOW_MS + 29 * 86400_000},
]

captured = {'submit': [], 'my': [], 'admin': [], 'reply': []}

def handle_rpc(route, request):
    body = {}
    try:
        body = json.loads(request.post_data or '{}')
    except Exception:
        pass
    name = request.url.rsplit('/rpc/', 1)[-1]
    if name == 'support_submit':
        captured['submit'].append(body)
        ph = body.get('p_photos') or []
        ok_photos = len(ph) <= 2 and all(str(u).startswith('data:image/jpeg;base64,') and len(u) <= 420000 for u in ph)
        if not ok_photos:
            route.fulfill(status=200, content_type='application/json', body=json.dumps({'ok': False, 'err': 'photos'}))
            return
        route.fulfill(status=200, content_type='application/json', body=json.dumps(
            {'ok': True, 'no': 'AN-TEST0001', 'at': NOW_MS, 'expires': NOW_MS + 30 * 86400000, 'photos': len(ph)}))
        return
    if name == 'support_my_list':
        captured['my'].append(body)
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'ok': True, 'now': NOW_MS, 'list': MYLIST}))
        return
    if name == 'support_admin_list':
        captured['admin'].append(body)
        if str(body.get('p_admin_hash', '')) == RIGHT_HASH:
            route.fulfill(status=200, content_type='application/json', body=json.dumps(TICKETS))
        else:
            route.fulfill(status=403, content_type='application/json', body=json.dumps(
                {'code': '42501', 'message': 'admin auth', 'details': None, 'hint': None}))
        return
    if name == 'support_admin_reply':
        captured['reply'].append(body)
        route.fulfill(status=200, content_type='application/json', body='true')
        return
    route.fulfill(status=404, content_type='application/json', body='{}')

def consent(pg):
    if pg.locator('[data-a="cs-ok"]').count():
        try:
            pg.evaluate("""() => { const a=document.querySelector('#csA'), b=document.querySelector('#csB');
              if(a&&!a.checked){a.click();} if(b&&!b.checked){b.click();} }""")
            pg.click('[data-a="cs-ok"]')
            pg.wait_for_timeout(500)
        except Exception as e:
            print('  consent skip:', str(e)[:80])

with sync_playwright() as p:
    b = p.chromium.launch()

    # ---------- A) 처리방침 ----------
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.goto(f'{BASE}/privacy.html')
    body_txt = pg.inner_text('body')
    check('처리방침: "확인 중" 없음', '확인 중' not in body_txt)
    check('처리방침: 사업자등록번호 행 없음', '사업자등록번호' not in body_txt)
    check('처리방침: 이메일 표시', 'angelsanho@gmail.com' in body_txt)
    check('처리방침: 서울 리전 유지', 'ap-northeast-2' in body_txt and '대한민국 서울' in body_txt)
    check('처리방침: 문의 30일 자동 삭제 안내', '30일' in body_txt and '문의' in body_txt)
    check('처리방침: 1:1 오류 문의 안내', '1:1 오류 문의' in body_txt)
    pg.screenshot(path=f'{OUT}/01-privacy.png', full_page=True)
    pg.close()

    # ---------- B) 앱 1:1 문의 ----------
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.route('**/rest/v1/rpc/**', handle_rpc)
    pg.goto(f'{BASE}/?room=pouchdemo77&mode=family&tab=settings')
    pg.wait_for_timeout(900)
    consent(pg)
    btn = pg.locator('[data-a="support-open"]').first
    check('설정: [1:1 오류 문의] 버튼 있음', btn.count() > 0)
    btn.scroll_into_view_if_needed()
    btn.click()
    pg.wait_for_timeout(700)
    check('문의 시트 열림', pg.locator('.sup-sheet').count() > 0)
    check('분류 4개', pg.locator('.sup-sheet [data-a="sup-cat"]').count() == 4)
    sheet_txt = pg.inner_text('.sup-sheet')
    check('30일 삭제 안내', '30일 뒤' in sheet_txt, sheet_txt[:200])
    check('민감정보 안내', '민감한' in sheet_txt)
    check('내 문의 목록 표시(접수번호)', 'AN-3F9A2C71' in sheet_txt, sheet_txt[:300])
    check('관리자 답변 표시', '다음 업데이트에서 고치겠습니다' in sheet_txt)
    check('support_my_list 호출(p_app=ansim, 64자 해시, limit 20)',
          bool(captured['my']) and captured['my'][0].get('p_app') == 'ansim'
          and bool(re.fullmatch(r'[0-9a-f]{64}', str(captured['my'][0].get('p_lookup_hash', ''))))
          and captured['my'][0].get('p_limit') == 20,
          captured['my'][:1])

    pg.click('[data-a="sup-cat"][data-v="notify"]')
    pg.fill('#supTitle', '알림이 오지 않아요')
    pg.fill('#supBody', '아침 8시 알람을 켰는데 오늘은 알림이 오지 않았습니다. 두 번째도 그랬어요.')
    pg.set_input_files('#supPhoto', photo_path)
    pg.wait_for_timeout(1500)
    pg.set_input_files('#supPhoto', photo_path)
    pg.wait_for_timeout(1500)
    ph = pg.evaluate("""() => Array.from(document.querySelectorAll('.sup-ph img')).map(i => ({w:i.naturalWidth,h:i.naturalHeight,len:i.src.length,src:i.src.slice(0,30)}))""")
    check('사진 2장 들어감', len(ph) == 2, ph)
    check('사진 가로 1000px 이하', all(x['w'] <= 1000 for x in ph), ph)
    check('사진 1장 40만 자(약 300KB) 이하', all(x['len'] <= 400000 for x in ph), ph)
    check('사진 JPEG data URL', all(x['src'].startswith('data:image/jpeg;base64') for x in ph), ph)
    check('사진 2장이면 추가 버튼 숨김', pg.locator('#supPhoto').count() == 0)
    pg.screenshot(path=f'{OUT}/02-app-support-form.png', full_page=True)

    pg.click('[data-a="sup-send"]')
    pg.wait_for_timeout(1200)
    s = captured['submit'][-1] if captured['submit'] else {}
    check('support_submit 호출됨', bool(s), captured['submit'])
    check('p_app=ansim', s.get('p_app') == 'ansim', s.get('p_app'))
    # 체험 방(pouchdemo77)은 여러 사람이 함께 쓰는 방이라 방 번호를 보내지 않고 기기 코드로 구분합니다
    check('p_room: 체험 방은 null(기기 코드)', s.get('p_room') is None, s.get('p_room'))
    check('p_category=notify', s.get('p_category') == 'notify', s.get('p_category'))
    check('p_lookup_hash 64자 소문자 hex', bool(re.fullmatch(r'[0-9a-f]{64}', str(s.get('p_lookup_hash', '')))))
    check('p_photos 2장', isinstance(s.get('p_photos'), list) and len(s['p_photos']) == 2)
    meta = s.get('p_meta') or {}
    check('meta: ver/role/theme/px/ua', all(meta.get(k) for k in ('ver', 'role', 'theme', 'px', 'ua')), meta)
    check('제목·본문 그대로', s.get('p_title') == '알림이 오지 않아요' and '아침 8시' in str(s.get('p_body')))
    check('보낸 뒤 접수번호 안내', 'AN-TEST0001' in pg.inner_text('.sup-sheet'), pg.inner_text('.sup-sheet')[:300])
    pg.screenshot(path=f'{OUT}/03-app-support-sent.png', full_page=True)

    ov = pg.evaluate("() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")
    check('앱: 가로 넘침 0', ov == 0, ov)
    small = pg.evaluate("""() => {
      const out=[];
      document.querySelectorAll('.sup-sheet button, .sup-sheet label.sup-add, .sup-sheet input, .sup-sheet textarea').forEach(el=>{
        const r=el.getBoundingClientRect(); if(!r.width) return;
        if (r.height < 43.5) out.push((el.id||el.className)+' '+Math.round(r.width)+'x'+Math.round(r.height));
      }); return out;
    }""")
    check('앱: 문의 시트 터치 44px', not small, small)

    pg.close()

    # 다크 모드 — 앱 설정대로(시트는 흰 바탕 유지) 글자가 읽히는지 실제 색으로 대비 계산
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.add_init_script("try { localStorage.setItem('ansim:dark','1'); } catch(e) {}")
    pg.route('**/rest/v1/rpc/**', handle_rpc)
    pg.goto(f'{BASE}/?room=pouchdemo77&mode=family&tab=settings')
    pg.wait_for_timeout(900)
    consent(pg)
    pg.locator('[data-a="support-open"]').first.scroll_into_view_if_needed()
    pg.locator('[data-a="support-open"]').first.click()
    pg.wait_for_timeout(800)
    pg.evaluate("() => { const e=document.querySelector('.sup-sheet'); if(e) e.scrollTop = 900; }")
    pg.wait_for_timeout(300)
    dark = pg.evaluate(r"""() => {
      function lum(c){ const m=c.match(/[\d.]+/g).map(Number); const f=m.slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}); return 0.2126*f[0]+0.7152*f[1]+0.0722*f[2]; }
      function ratio(a,b){ const l1=lum(a),l2=lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
      function bgOf(el){ let e=el; while(e){ const c=getComputedStyle(e).backgroundColor; if(c&&c!=='rgba(0, 0, 0, 0)'&&c!=='transparent') return c; e=e.parentElement; } return 'rgb(255,255,255)'; }
      const out=[];
      [['.sup-item-title','제목'],['.sup-item-body','본문'],['.sup-status','상태'],['.sup-tag','분류'],['.sup-date','날짜'],['.sup-reply span','답변']].forEach((pair)=>{
        const el=document.querySelector(pair[0]); if(!el) return;
        const cs=getComputedStyle(el); const r=ratio(cs.color, bgOf(el));
        out.push({lab:pair[1], r:Math.round(r*100)/100, color:cs.color, bg:bgOf(el)});
      });
      return {dark: document.body.classList.contains('dark'), items: out};
    }""")
    check('다크 모드 적용됨', dark['dark'] is True, dark)
    check('다크 모드: 시트 글자 대비 4.5:1 이상',
          all(x['r'] >= 4.5 for x in dark['items']), [x for x in dark['items'] if x['r'] < 4.5])
    pg.screenshot(path=f'{OUT}/04-app-support-dark.png', full_page=False)
    pg.close()

    # 첫 화면(방 없음) 푸터 · 기기 코드 모드
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.route('**/rest/v1/rpc/**', handle_rpc)
    pg.goto(f'{BASE}/')
    pg.wait_for_timeout(700)
    footer_btn = pg.locator('[data-a="support-open"]')
    check('첫 화면 푸터: 1:1 오류 문의 버튼', footer_btn.count() > 0)
    footer_btn.first.click()
    pg.wait_for_timeout(800)
    check('방 없이도 문의 시트 열림', pg.locator('.sup-sheet').count() > 0)
    check('방 없을 때 기기 코드 안내', '기기에서 보낸 문의만' in pg.inner_text('.sup-sheet'), pg.inner_text('.sup-sheet')[-200:])
    pg.screenshot(path=f'{OUT}/05-app-support-landing.png', full_page=True)
    pg.close()

    # ?support=1 (도움말 링크)
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.route('**/rest/v1/rpc/**', handle_rpc)
    pg.goto(f'{BASE}/?support=1')
    pg.wait_for_timeout(1300)
    check('?support=1 로 문의 시트 자동 열림', pg.locator('.sup-sheet').count() > 0)
    pg.close()

    # ---------- C) 관리자 화면 (PC) ----------
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    aerrs = []
    pg.on('pageerror', lambda e: aerrs.append(str(e)))
    pg.route('**/rest/v1/rpc/**', handle_rpc)
    pg.goto(f'{BASE}/admin.html')
    pg.wait_for_timeout(400)
    check('admin: noindex, nofollow', 'noindex, nofollow' in pg.content())
    check('admin: CSP 있음', 'Content-Security-Policy' in pg.content())
    admin_js = open(os.path.join(ROOT, 'admin.js'), encoding='utf-8').read()
    check('admin.js: 64자 해시/비밀번호 문자열 없음', not re.search(r"[0-9a-f]{64}", admin_js), '64자 hex 발견')
    check('admin.js: SQL 안내는 계산한 해시를 넣음', ("values ('admin_hash', '" in admin_js) and ('+ h +' in admin_js))

    pg.fill('#pw', 'wrong-password')
    pg.click('#loginBtn')
    pg.wait_for_timeout(900)
    check('admin: 틀린 비밀번호 안내', '비밀번호가 맞지 않아요' in pg.inner_text('body'), pg.inner_text('body')[:200])
    check('admin: 틀렸을 때 목록 없음', pg.locator('.ticket').count() == 0)
    check('admin: 비밀번호 HTML 속성에 남지 않음', 'wrong-password' not in pg.content())

    pg.fill('#pw', 'right-password')
    pg.click('#loginBtn')
    pg.wait_for_timeout(1000)
    check('admin: 로그인 성공', pg.locator('.ticket').count() == 2, pg.inner_text('body')[:300])
    check('admin: 비밀번호 해시(64자)로 호출', captured['admin'] and bool(re.fullmatch(r'[0-9a-f]{64}', str(captured['admin'][-1].get('p_admin_hash', '')))), captured['admin'][-1:])
    check('admin: 앱 필터 3개', pg.locator('[data-app]').count() == 3)
    check('admin: 상태 필터 3개', pg.locator('[data-st]').count() == 3)
    check('admin: 접수번호 표시', 'AN-3F9A2C71' in pg.inner_text('body'))
    pg.locator('details.meta summary').first.click()
    pg.wait_for_timeout(200)
    check('admin: 기기·버전 메타', 'v6.4' in pg.inner_text('body') and '390x844' in pg.inner_text('body'), pg.inner_text('body')[-300:])
    check('admin: 기존 답변 표시', '다음 업데이트에서 고치겠습니다' in pg.inner_text('body'))
    pg.screenshot(path=f'{OUT}/06-admin-list.png', full_page=True)

    pg.click('[data-app="ansim"]')
    pg.wait_for_timeout(800)
    check('admin: 앱 필터 전달', captured['admin'][-1].get('p_app') == 'ansim', captured['admin'][-1])
    pg.click('[data-st="all"]')
    pg.wait_for_timeout(800)
    check('admin: 상태 필터 전달', captured['admin'][-1].get('p_status') == 'all', captured['admin'][-1])

    thumbs = pg.locator('[data-photo]')
    check('admin: 첨부 사진 썸네일', thumbs.count() >= 1, thumbs.count())
    if thumbs.count():
        thumbs.first.click()
        pg.wait_for_timeout(300)
        check('admin: 사진 크게 보기 열림', pg.locator('#viewer img').count() == 1)
        pg.screenshot(path=f'{OUT}/07-admin-photo.png', full_page=False)
        pg.click('#viewerClose')
        pg.wait_for_timeout(200)
    pg.close()

    # ---------- C2) 관리자 화면 (모바일) · 답변 ----------
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('pageerror', lambda e: aerrs.append(str(e)))
    pg.route('**/rest/v1/rpc/**', handle_rpc)
    pg.goto(f'{BASE}/admin.html')
    pg.fill('#pw', 'right-password')
    pg.click('#loginBtn')
    pg.wait_for_timeout(1000)
    ta = pg.locator('[data-reply]').first
    ta.fill('확인했습니다. 다음 업데이트에 반영할게요.')
    pg.locator('[data-save]').first.click()
    pg.wait_for_timeout(900)
    r = captured['reply'][-1] if captured['reply'] else {}
    check('admin: support_admin_reply 호출', bool(r), captured['reply'])
    check('admin: 답변·상태 전달', r.get('p_status') == 'answered' and '다음 업데이트' in str(r.get('p_reply')), r)
    check('admin: 해시로 답변', bool(re.fullmatch(r'[0-9a-f]{64}', str(r.get('p_admin_hash', '')))), r)
    check('admin: 접수번호로 답변', r.get('p_no') in ('AN-3F9A2C71', 'JS-77AA11BB'), r)
    ov2 = pg.evaluate("() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)")
    check('admin 모바일: 가로 넘침 0', ov2 == 0, ov2)
    pg.screenshot(path=f'{OUT}/08-admin-mobile.png', full_page=True)

    pg.click('#logout')
    pg.wait_for_timeout(300)
    pg.click('#pwToggle')
    pg.wait_for_timeout(200)
    pg.fill('#pw1', 'new-password-123')
    pg.fill('#pw2', 'new-password-123')
    pg.click('#pwMake')
    pg.wait_for_timeout(500)
    sql_txt = pg.inner_text('pre.sql') if pg.locator('pre.sql').count() else ''
    expect = hashlib.sha256('new-password-123'.encode()).hexdigest()
    check('admin: 비밀번호 바꾸기 SQL(해시 일치)', expect in sql_txt, sql_txt[:160])
    pg.screenshot(path=f'{OUT}/09-admin-pwgen.png', full_page=True)
    pg.close()

    check('admin: JS 오류 0', not aerrs, aerrs[:3])
    check('앱: JS 오류 0', not errs, errs[:3])
    b.close()

srv.shutdown()
print(f'\n=== 결과: {CHECKS[0] - len(FAILS)}/{CHECKS[0]} 통과, 실패 {len(FAILS)} ===')
print(f'스크린샷: {OUT}')
sys.exit(1 if FAILS else 0)
