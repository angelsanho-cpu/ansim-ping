#!/usr/bin/env python3
"""안심핑 v6.9.3 — 심평원 엑셀·CSV 불러오기 E2E (390×844)

로컬(기본) 또는 라이브에서 실제로 파일을 올려 파싱 → 미리보기 → 일괄 등록 →
병원별 묶기 → 냉장고 시간표까지 밟습니다. 서버 동기화는 끊고 이 기기 기록만 씁니다.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v693/e2e_import.py
  LIVE=1 ... python3 tests/v693/e2e_import.py      # 라이브 사이트로 같은 검사
"""
import http.server, socketserver, threading, json, os, re, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
SAMPLES = os.path.join(HERE, 'samples')
OUT = '/workspace/reports/2026-12-08'
WORK = '/workspace/work/ansim-qa'
os.makedirs(OUT, exist_ok=True)
os.makedirs(WORK, exist_ok=True)
LIVE = os.environ.get('LIVE') == '1'

SRC = open(os.path.join(ROOT, 'tests/v671/audit_v672.py'), encoding='utf-8').read()
NS = {}
for name in ['TAP_JS', 'SMALL_JS', 'CLIP_JS', 'ART_JS', 'CONTRAST_JS']:
    m = re.search(name + r' = """(.*?)"""', SRC, re.S)
    NS[name] = m.group(1)

RES = {'checks': [], 'fails': []}


def check(name, ok, detail=''):
    RES['checks'].append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:300]})
    if not ok:
        RES['fails'].append({'name': name, 'detail': str(detail)[:600]})
    print(('  OK   ' if ok else '  FAIL ') + name + ('' if ok else ' · ' + str(detail)[:300]))


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


socketserver.TCPServer.allow_reuse_address = True
if LIVE:
    BASE = 'https://angelsanho-cpu.github.io/ansim-ping'
else:
    srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
    PORT = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    BASE = 'http://127.0.0.1:%d' % PORT

ROOM = 'hiraqa01'
NOW = int(time.time() * 1000)
OPS = [
    {'id': 'seedcfg', 't': NOW, 'k': 'config', 'v': {'elder': '김순자', 'tokens': {'s': 'seniorkey1', 'c': 'carekey1', 'f': 'famkey1'}}},
    {'id': 'seeddrg', 't': NOW + 1, 'k': 'drug', 'did': 'g_seed1',
     'v': {'name': '아모디핀정5밀리그램(암로디핀베실산염)', 'hosp': '서울내과의원', 'otc': False,
           'cat': '', 'when': ['am'], 'note': '1알 · 아침'}, 'by': 'family', 'dv': 'dseed'},
]


def seed(pg):
    pg.add_init_script(script=(
        "try{localStorage.setItem('ansimping:%s', %s);"
        "localStorage.setItem('ansim:consent:room:%s', String(%d));}catch(e){}"
    ) % (ROOM, json.dumps(json.dumps(OPS, ensure_ascii=False), ensure_ascii=False), ROOM, NOW))


def open_app(ctx):
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text[:160]) if (m.type == 'error' and 'Failed to load resource' not in m.text) else None)
    seed(pg)
    pg.goto(BASE + '/index.html?room=' + ROOM + '&mode=family', wait_until='load')
    pg.wait_for_timeout(1600)
    return pg, errs


def to_stats(pg):
    pg.click('[data-a="tab"][data-v="stats"]')
    pg.wait_for_timeout(500)


def open_sheet(pg):
    pg.click('[data-a="hira-open"]')
    pg.wait_for_selector('#hiraFile', state='attached')
    pg.wait_for_timeout(200)


def upload(pg, path, wait=1):
    pg.set_input_files('#hiraFile', path)
    pg.wait_for_timeout(int(wait * 1000))


def rows(pg):
    return pg.eval_on_selector_all('.hi-row', 'els => els.map(e=>e.innerText)')


def body(pg):
    return pg.inner_text('body')


results_extra = {}

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                        locale='ko-KR', timezone_id='Asia/Seoul')
    ctx.route('**supabase.co/**', lambda r: r.abort())
    pg, errs = open_app(ctx)

    # 0) 자녀 화면에 불러오기 버튼
    to_stats(pg)
    check('약 목록 카드에 [심평원 엑셀 불러오기] 버튼', pg.locator('[data-a="hira-open"]').count() == 1)
    check('기존 약 1개 시드', '1개' in pg.inner_text('.drug-card'))

    # 1) 시트 안내
    open_sheet(pg)
    t = body(pg)
    check('시트 안내: 본인인증·다운로드 단계', '내가 먹는 약' in t and '다운로드' in t)
    check('시트 안내: 비밀번호(생년월일 8자리) 풀고 저장', '생년월일 8자리' in t and '비밀번호를 풀고' in t)
    check('시트 안내: 파일은 이 폰에서만', '이 폰에서만' in t)
    check('일반약 안내 유지(심평원 내역에 없음)', '심평원 조제 내역에 나오지 않아요' in t)
    check('파일 선택 input(.xlsx/.csv)', pg.locator('#hiraFile').count() == 1)

    # 2) 실제 .xlsx 파싱 → 미리보기
    upload(pg, os.path.join(SAMPLES, 'hira-sample.xlsx'), 1.4)
    rs = rows(pg)
    check('xlsx: 약 7가지 인식(같은 약 재처방 합침)', len(rs) == 7, rs)
    names = ' | '.join(rs)
    for nm in ['아모디핀정5밀리그램', '메트포르민정500밀리그램', '아토르바스타틴정10밀리그램',
               '세레콕시브캡슐200밀리그램', '에페리손염산염정50밀리그램', '오메프라졸캡슐20밀리그램',
               '아세트아미노펜정500밀리그램']:
        check('xlsx: %s' % nm, nm in names)
    check('xlsx: 병원(처방기관) 붙음', '서울내과의원' in names and '연세정형외과의원' in names)
    check('xlsx: 용법 요약(1회·1일·일수)', '1회 1정 · 1일 2회 · 30일' in names)
    check('xlsx: 이미 목록에 있는 약 표시', '이미 목록에 있어요' in names)
    check('xlsx: 같은 약 2번 처방 표시', '2번 처방' in names)
    check('xlsx: 읽은 열 안내', '읽은 열' in body(pg) and '처방기관' in body(pg))
    check('xlsx: 이미 있는 약은 기본 해제 → 6개 고름', '6개 고름' in body(pg), body(pg)[:0])
    check('xlsx: 제목 줄·빈 줄 건너뜀(번호 1 등 없음)', '번호' not in names)
    results_extra['xlsx_rows'] = len(rs)

    # 미리보기 스크린샷
    pg.evaluate("() => { const s=document.querySelector('#sheet .sheet-inner'); const l=document.querySelector('.hi-list'); if(s&&l) s.scrollTop = Math.max(0, l.offsetTop - s.offsetTop - 90); }")
    pg.wait_for_timeout(250)
    pg.screenshot(path=os.path.join(OUT, 'ansim-excel-preview.png'))
    pg.evaluate("() => { const s=document.querySelector('#sheet .sheet-inner'); if(s) s.scrollTop = 0; }")
    pg.wait_for_timeout(150)
    pg.set_viewport_size({'width': 360, 'height': 800})
    pg.wait_for_timeout(300)
    of360 = pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
    small360 = pg.evaluate(NS['SMALL_JS'])
    check('360px 미리보기 가로 넘침 0', of360 <= 0, of360)
    check('360px 미리보기 14px 미만 0', not small360, small360)
    pg.set_viewport_size({'width': 390, 'height': 844})
    pg.wait_for_timeout(250)

    # 3) 미리보기 조작: 모두 풀기 → 모두 고르기
    pg.click('[data-a="hira-all"]')
    pg.wait_for_timeout(250)
    check('모두 풀기 → 0개 고름', '0개 고름' in body(pg), body(pg)[:200])
    pg.click('[data-a="hira-all"]')
    pg.wait_for_timeout(250)
    check('모두 고르기 → 중복 1개 빼고 6개', '6개 고름' in body(pg))
    idx = pg.evaluate("()=>{const c=document.querySelector('.hi-ck:checked'); c.click(); return c.getAttribute('data-i');}")
    pg.wait_for_timeout(200)
    check('체크 하나 해제 → 5개 고름', '5개 고름' in body(pg), body(pg)[:120])
    pg.evaluate("(i)=>{const c=document.querySelector('.hi-ck[data-i=\"'+i+'\"]'); if(c) c.click();}", idx)
    pg.wait_for_timeout(200)
    check('다시 체크 → 6개 고름', '6개 고름' in body(pg), body(pg)[:120])

    # 4) 일괄 등록 → 병원별 묶기 → 냉장고 시간표
    pg.click('[data-a="hira-import"]')
    pg.wait_for_timeout(700)
    check('등록 뒤 시트 닫힘', pg.locator('#sheet').is_hidden())
    check('등록 뒤 알림 문구', '6개를 약 목록에 넣었어요' in body(pg))
    card = pg.inner_text('.drug-card')
    check('약 목록 7개(기존 1 + 불러온 6)', '7개' in card, card[:300])
    check('병원 3곳으로 묶임', '병원 3곳' in card, card[:200])
    check('병원별 제목', card.count('🏥') >= 3, card[:300])
    check('최근 바뀐 약에 추가 기록', '추가' in card)
    pg.click('[data-a="drug-fridge"]')
    pg.wait_for_timeout(500)
    fr = pg.inner_text('#report')
    check('냉장고 시간표에 불러온 약 반영', '에페리손염산염정50밀리그램' in fr)
    check('먹는 때 미정 칸에 모임(엑셀엔 먹는 때 없음)', '먹는 때 미정' in fr)
    pg.click('[data-a="report-close"]')
    pg.evaluate("() => { const t = document.getElementById('toast'); if (t) t.style.display = 'none'; }")
    pg.wait_for_timeout(300)
    pg.locator('.drug-card').screenshot(path=os.path.join(OUT, 'ansim-excel-imported.png'))
    pg.evaluate("() => { const t = document.getElementById('toast'); if (t) t.style.display = ''; }")

    # 5) 열 이름·순서가 다른 CSV
    open_sheet(pg)
    upload(pg, os.path.join(SAMPLES, 'hira-variant.csv'), 1.0)
    names2 = ' | '.join(rows(pg))
    check('CSV 변형: 열 이름 달라도 3가지 인식', len(rows(pg)) == 3, rows(pg))
    check('CSV 변형: 약품명·약국·병원·횟수·일수 매핑', '레바미피드정100밀리그램' in names2 and '연세정형외과의원' in names2)
    check('CSV 변형: 날짜(2026.11.20) 인식', '레바미피드' in names2)
    check('CSV 변형: 이미 넣은 메트포르민은 중복 처리', '이미 목록에 있어요' in names2)
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(300)

    # 5-2) 시트가 둘(요약 + 상세)인 파일
    open_sheet(pg)
    upload(pg, os.path.join(SAMPLES, 'hira-twosheet.xlsx'), 1.2)
    ts = ' | '.join(rows(pg))
    check('두 시트: 두 번째 상세 시트를 찾아 읽음', len(rows(pg)) == 3 and '메트포르민정500밀리그램' in ts, rows(pg))
    check('두 시트: 시트 이름 안내', '상세 시트' in body(pg), body(pg)[:200])
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(300)

    # 6) EUC-KR CSV
    open_sheet(pg)
    upload(pg, os.path.join(SAMPLES, 'hira-euckr.csv'), 1.0)
    names3 = ' | '.join(rows(pg))
    check('EUC-KR CSV: 한글 안 깨짐 2가지', len(rows(pg)) == 2 and '판토프라졸정40밀리그램' in names3, names3)
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(300)

    # 7) 비밀번호 잠긴 엑셀(.xls/OLE)
    open_sheet(pg)
    upload(pg, os.path.join(SAMPLES, 'hira-locked.xls'), 1.0)
    t = body(pg)
    check('잠긴 파일: 비밀번호 풀고 다시 저장 안내', '비밀번호(생년월일 8자리)를 풀고' in t, t[:300])
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(300)

    # 8) 웹페이지 저장본(.csv 이름의 HTML)
    fake = os.path.join(WORK, 'fake-page.csv')
    open(fake, 'w', encoding='utf-8').write('<html><body><h1>내가 먹는 약</h1></body></html>')
    open_sheet(pg)
    upload(pg, fake, 0.8)
    check('웹페이지 저장본: 안내', '웹페이지로 저장된 파일' in body(pg), body(pg)[:300])
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(300)

    # 9) 엑셀이 아닌 파일(이미지)
    img = os.path.join(WORK, 'not-excel.xlsx')
    open(img, 'wb').write(bytes(range(256)) * 8)
    open_sheet(pg)
    upload(pg, img, 0.8)
    check('엑셀 아닌 파일: 읽지 못함 안내', '읽지 못했어요' in body(pg) or '심평원 엑셀에서 받은 파일인지' in body(pg), body(pg)[:300])
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(300)

    # 10) XSS — 약 이름에 태그가 들어와도 글자로만
    xss = os.path.join(WORK, 'xss.csv')
    open(xss, 'w', encoding='utf-8').write(
        '제품명,조제일자,처방기관,1회 투약량,1일 투여횟수,총 투약일수\n'
        '"<img src=x onerror=""window.__xss=1"">타이레놀정500밀리그램",2026-11-20,성모이비인후과의원,1,3,5\n')
    open_sheet(pg)
    upload(pg, xss, 1.0)
    check('XSS: 태그가 글자로 표시', '<img' in body(pg))
    check('XSS: 스크립트 실행 안 됨', pg.evaluate('() => window.__xss || 0') == 0)

    # 11) 시트 열린 채 390px 넘침·작은 글씨
    of = pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
    check('시트 열린 390px 가로 넘침 0', of <= 0, of)
    small = pg.evaluate(NS['SMALL_JS'])
    check('시트 글씨 14px 미만 0', not small, small)
    pg.screenshot(path=os.path.join(OUT, 'ansim-excel-xss.png'))
    pg.click('.sheet-head [data-a="close-sheet"]')
    pg.wait_for_timeout(250)
    check('JS 오류 0', not errs, errs[:4])
    ctx.close()

    # 12) 권한: 보기 전용 · 요양보호사에게는 버튼 없음
    for mode, tag, extra in [('family', '보기 전용', '&view=1'), ('caregiver', '요양보호사', '')]:
        c2 = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', locale='ko-KR')
        c2.route('**supabase.co/**', lambda r: r.abort())
        pg2, errs2 = open_app(c2)
        if extra:
            pg2.goto(BASE + '/index.html?room=' + ROOM + '&mode=family' + extra, wait_until='load')
            pg2.wait_for_timeout(1200)
        else:
            pg2.goto(BASE + '/index.html?room=' + ROOM + '&mode=caregiver', wait_until='load')
            pg2.wait_for_timeout(1200)
        pg2.click('[data-a="tab"][data-v="stats"]')
        pg2.wait_for_timeout(500)
        n = pg2.locator('[data-a="hira-open"]').count()
        check('%s: 불러오기 버튼 없음' % tag, n == 0, n)
        pg2.evaluate("() => { const b=document.createElement('button'); b.setAttribute('data-a','hira-open'); document.body.appendChild(b); b.click(); }")
        pg2.wait_for_timeout(300)
        check('%s: 눌러도 시트 안 열림(권한 막음)' % tag, pg2.locator('#hiraFile').count() == 0)
        check('%s: JS 오류 0' % tag, not errs2, errs2[:3])
        c2.close()

    # 13) 다크 모드 미리보기 — 대비·넘침·글씨
    c3 = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                       locale='ko-KR', color_scheme='dark')
    c3.route('**supabase.co/**', lambda r: r.abort())
    pg3, errs3 = open_app(c3)
    to_stats(pg3)
    open_sheet(pg3)
    upload(pg3, os.path.join(SAMPLES, 'hira-sample.xlsx'), 1.4)
    check('다크: 미리보기 7가지', pg3.locator('.hi-row').count() == 7)
    dk = pg3.evaluate(NS['CONTRAST_JS'])
    check('다크: 대비 4.5:1 미만 0', not dk, dk)
    ofd = pg3.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
    check('다크: 가로 넘침 0', ofd <= 0, ofd)
    pg3.evaluate("() => { const s=document.querySelector('#sheet .sheet-inner'); const l=document.querySelector('.hi-list'); if(s&&l) s.scrollTop = Math.max(0, l.offsetTop - s.offsetTop - 60); }")
    pg3.wait_for_timeout(250)
    pg3.screenshot(path=os.path.join(OUT, 'ansim-excel-dark.png'))
    check('다크: JS 오류 0', not errs3, errs3[:3])
    c3.close()

    b.close()

fails = RES['fails']
print('\n=== 결과: %d/%d 통과 ===' % (len(RES['checks']) - len(fails), len(RES['checks'])))
json.dump(RES, open('/workspace/work/ansim-qa/v693-e2e.json', 'w'), ensure_ascii=False, indent=1)
if fails:
    for f in fails:
        print('FAIL |', f['name'], '|', f['detail'])
sys.exit(0 if not fails else 1)
