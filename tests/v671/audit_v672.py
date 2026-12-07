"""안심핑 v6.7.4 — 깊은 화면 감사 (탭 + 시트 + 문의 + 관리자)

3모드 × 360/390 × 라이트/다크 × 글씨 보통/아주 크게에서
탭 화면과 모든 시트/대화상자를 열어
  - JS 오류 0 / 가로 넘침 0 / 44px 미만 0 / 4.5:1 미만 0 / 13px 미만 0
  - 글자 잘림 0 / 화면에 찍힌 'undefined'·'NaN' 0
을 확인합니다. v6.3 audit_v63.py가 탭 화면(보통 글씨)만 보던 것을 넓힌 것입니다.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v65/audit_v65.py [--shots]
"""
import http.server, socketserver, threading, json, os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DEMO = 'pouchdemo77'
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
import datetime as _dt
_kst = _dt.timezone(_dt.timedelta(hours=9))
FIXED_NOW = _dt.datetime.now(_kst).replace(hour=int(os.environ.get('AUDIT_HOUR', '14')), minute=0, second=0, microsecond=0)

TAP_JS = """() => {
  const out = [];
  const sel = 'button, a[href], [role="button"], input[type="checkbox"], input[type="radio"], select, .switch, [data-a]';
  document.querySelectorAll(sel).forEach(el => {
    if (el.closest('[hidden]') || el.offsetParent === null) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (el.tagName === 'A' && el.closest('p, li, .footnote, .cs-note, .disclaimer')) return;
    if (el.classList.contains('switch')) return;
    if (el.tagName === 'INPUT' && el.closest('label') && el.closest('label').getBoundingClientRect().height >= 43.5) return;
    const hit = Math.max(r.height, (el.offsetHeight || 0));
    if (hit < 43.5 || r.width < 43.5) {
      out.push((el.className || el.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' · ' + (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g,' ').slice(0, 24));
    }
  });
  return out;
}"""

CONTRAST_JS = """() => {
  function parse(c) {
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map(x => parseFloat(x.trim()));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lum(c) {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function over(fg, bg) {
    const a = fg.a;
    return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
  }
  function bgOf(el) {
    let n = el;
    while (n && n.nodeType === 1) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0.05) return c;
      n = n.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }
  function ratio(a, b) {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  const out = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walk.nextNode())) {
    const t = (n.textContent || '').trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || el.offsetParent === null) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    if (parseFloat(cs.opacity) < 0.6) continue;
    const fg0 = parse(cs.color);
    if (!fg0) continue;
    const bg = bgOf(el);
    if (!bg) continue;
    const fg = fg0.a < 1 ? over(fg0, bg) : fg0;
    const fs = parseFloat(cs.fontSize) || 16;
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 700;
    const large = fs >= 24 || (bold && fs >= 18.66);
    const need = large ? 3 : 4.5;
    const r = ratio(fg, bg);
    if (r + 0.02 < need) {
      out.push(t.slice(0, 20) + ' · ' + r.toFixed(2) + ':1/' + need + ' · ' + fs.toFixed(0) + 'px · .' + String(el.className || el.tagName).slice(0, 26));
    }
    if (out.length > 30) break;
  }
  return out;
}"""

SMALL_JS = """() => {
  const bad = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walk.nextNode())) {
    const t = (n.textContent || '').trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || !el.offsetParent) continue;
    if (el.closest('.rep, svg, .sr-only, [aria-hidden="true"]')) continue;   /* 인쇄물·차트 축은 제외 (v6.7.1 기준) */
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs && fs < 13.9) bad.push(t.slice(0, 14) + ':' + fs.toFixed(1));
  }
  return bad.slice(0, 10);
}"""

CLIP_JS = """() => {
  const out = [];
  document.querySelectorAll('button, [data-a], .btn, .btn-ghost, .tab, .chip, .pill, h1, h2, h3, label, .r-lab, .footnote, td, th, span, b, small, div').forEach(el => {
    if (el.offsetParent === null) return;
    if (el.closest('.sr-only, .vh, [aria-hidden="true"]')) return;
    const cs = getComputedStyle(el);
    if (cs.overflowX !== 'hidden' && cs.overflowX !== 'clip') return;
    const txt = (el.innerText || '').trim();
    if (!txt) return;
    if (cs.textOverflow === 'ellipsis') return;
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
      out.push((el.className || el.tagName) + ' ' + el.clientWidth + '<' + el.scrollWidth + ' · ' + txt.replace(/\\s+/g,' ').slice(0, 26));
    }
  });
  return out.slice(0, 12);
}"""

GRADIENT_JS = """() => {
  /* 그라데이션 배경은 배경색이 투명해 대비 계산에서 빠지기 쉽습니다.
     그라데이션의 각 색 정지점과 글자색을 모두 계산해 가장 나쁜 값을 씁니다. */
  function parse(c){const m=c.match(/rgba?\(([^)]+)\)/); if(!m) return null;
    const p=m[1].split(',').map(x=>parseFloat(x.trim())); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1};}
  function lum(c){const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};
    return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);}
  function ratio(a,b){const l1=lum(a),l2=lum(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);}
  const out=[];
  document.querySelectorAll('*').forEach(el=>{
    if(el.offsetParent===null) return;
    const own=[...el.childNodes].some(n=>n.nodeType===3&&(n.textContent||'').trim());
    if(!own) return;
    const cs=getComputedStyle(el);
    if(!cs.backgroundImage||!cs.backgroundImage.includes('gradient')) return;
    const stops=[...cs.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map(m=>parse(m[0])).filter(c=>c&&c.a>0.5);
    if(!stops.length) return;
    const fg=parse(cs.color); if(!fg) return;
    const fs=parseFloat(cs.fontSize)||16, bold=(parseInt(cs.fontWeight,10)||400)>=700;
    const need=(fs>=24||(bold&&fs>=18.66))?3:4.5;
    let worst=99, bg=null;
    stops.forEach(c=>{const r=ratio(fg,c); if(r<worst){worst=r;bg=c;}});
    if(worst+0.02<need){
      out.push((el.innerText||'').trim().replace(/\s+/g,' ').slice(0,20)+' · '+worst.toFixed(2)+':1/'+need+
               ' · '+(el.className||el.tagName).toString().slice(0,26)+' · rgb('+bg.r+','+bg.g+','+bg.b+')');
    }
  });
  return out.slice(0, 20);
}"""

ART_JS = """() => {
  const txt = document.body.innerText || '';
  const bad = [];
  ['undefined', 'NaN', 'null', '[object', '\\uFFFD'].forEach(w => {
    const i = txt.indexOf(w);
    if (i >= 0) bad.push(w + ' → ' + txt.slice(Math.max(0, i - 18), i + 22).replace(/\\s+/g, ' '));
  });
  return bad;
}"""


def stub(ctx):
    def handle(route):
        url = route.request.url
        fn = url.split('/rpc/')[-1].split('?')[0]
        out = {}
        if fn == 'ansim_room':
            out = {'exists': True, 'mode': 'demo'}
        elif fn == 'ansim_pull':
            out = {'ops': [], 'cursor': 0}
        elif fn == 'ansim_push':
            out = 1
        elif fn == 'ansim_invite_state':
            out = {'exp': '', 'expired': False}
        elif fn == 'ansim_cron_status':
            out = {'ok': True, 'version': 'v6.5-test', 'last': '2026-12-06T00:00:00Z'}
        elif fn == 'ansim_support_send':
            out = {'ok': True, 'id': 'test', 'code': 'ABCD1234'}
        elif fn == 'ansim_support_list':
            out = {'items': [], 'code': 'ABCD1234'}
        elif fn in ('ansim_touch', 'ansim_track'):
            out = None
        route.fulfill(status=200, content_type='application/json', body=json.dumps(out))

    ctx.route('**/rest/v1/rpc/**', handle)


SHEETS = {
    'senior': [('', '설정시트', 'sr-settings', ''), ('', '자녀에게보내기', 'proud-open', ''), ('', '그밖의약', 'sr-other', ''),
               ('', '1:1문의', 'support-open', '')],
    'caregiver': [('오늘', '못드심기록', 'cg-skip-open', ''), ('오늘', '인수인계', 'ho-toggle', ''), ('오늘', '근무일지', 'worklog', ''),
                  ('오늘', '혈압입력', 'vital-new', 'bp'), ('오늘', '혈당입력', 'vital-new', 'glu'),
                  ('오늘', '처방변경', 'pouch-new-sheet', ''), ('설정', '1:1문의', 'support-open', '')],
    'family': [('설정', '1:1문의', 'support-open', ''), ('기록·통계', '월요약서', 'report-open', ''),
               ('일정', '일정추가', 'sched-new', ''),
               ('설정', '동의내용', 'consent-view', ''), ('설정', '암호백업열기', 'enc-open', ''),
               ('설정', '복구안내', 'recover-guide', ''), ('설정', '알림그림', 'pw-guide', ''),
               ('설정', '역할링크만들기', 'token-issue', ''), ('설정', '공유QR', 'share', ''),
               ('설정', '발송기록', 'push-hist', ''), ('설정', '약추가', 'med-add', '')],
}

AFTER = {
    'caregiver': [('설정', '가짜서버알림확인', 'push-state-check', ''), ('설정', '정기확인상태', 'cron-check', '')],
    'family': [('설정', '가짜서버알림확인', 'push-state-check', ''), ('설정', '정기확인상태', 'cron-check', '')],
}


def audit_state(pg):
    return {
        'tap': pg.evaluate(TAP_JS),
        'contrast': pg.evaluate(CONTRAST_JS),
        'small': pg.evaluate(SMALL_JS),
        'clip': pg.evaluate(CLIP_JS),
        'art': pg.evaluate(ART_JS),
        'gradient': pg.evaluate(GRADIENT_JS),
        'overflow': pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth'),
        'sheetbox': pg.evaluate("""() => { const s=document.querySelector('#sheet:not([hidden]) .sheet-inner'); if(!s) return null; const r=s.getBoundingClientRect(); return {w:Math.round(r.width), h:Math.round(r.height), top:Math.round(r.top)}; }"""),
    }


def close_any(pg):
    # 동의 보기처럼 #app 전체를 바꾸는 화면도 있어 한 번씩만 누르고 넉넉히 기다립니다
    if pg.evaluate("() => !!document.querySelector('.consent [data-a=\"cs-cancel\"]')"):
        pg.evaluate("() => { const b=[...document.querySelectorAll('.consent [data-a=\"cs-cancel\"]')].find(x=>x.offsetParent!==null); if(b)b.click(); }")
        pg.wait_for_timeout(500)
    for _ in range(2):
        try:
            if pg.evaluate("() => !!document.querySelector('#sheet:not([hidden])')"):
                pg.evaluate("() => { const b=[...document.querySelectorAll('#sheet [data-a=\"close-sheet\"], #sheet [data-a=\"sr-close\"]')].find(x=>x.offsetParent!==null); if(b)b.click(); }")
                pg.wait_for_timeout(400)
                if pg.evaluate("() => !!document.querySelector('#sheet:not([hidden])')"):
                    pg.keyboard.press('Escape')
                    pg.wait_for_timeout(300)
            if pg.evaluate("() => !!document.querySelector('#report:not([hidden])')"):
                pg.evaluate("() => { const b=document.querySelector('#report [data-a=\"report-close\"]'); if(b) b.click(); }")
                pg.wait_for_timeout(150)
        except Exception:
            pass


def click_action(pg, act, val):
    ok = pg.evaluate("""([act,val]) => {
      const all = [...document.querySelectorAll('[data-a="'+act+'"]')];
      const vis = all.filter(e=>e.offsetParent!==null);
      const el = vis.find(e => (e.getAttribute('data-v')||'') === val) || vis[0] ||
                 all.find(e => (e.getAttribute('data-v')||'') === val) || all[0];
      if (!el) return false;
      el.click();
      return true;
    }""", [act, val])
    pg.wait_for_timeout(420)
    return ok


def main():
    fails = []
    shotdir = '/workspace/work/ansim-qa/shots-v674'
    os.makedirs(shotdir, exist_ok=True)
    do_shots = '--shots' in sys.argv
    combos = [(360, 800, False), (360, 800, True), (390, 844, False), (390, 844, True)]
    with sync_playwright() as p:
        b = p.chromium.launch()
        for mode in ['senior', 'caregiver', 'family']:
            for w, h, dark in combos:
                for big in ('0', '2'):
                    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block',
                                      color_scheme='dark' if dark else 'light', timezone_id='Asia/Seoul')
                    stub(c)
                    c.add_init_script(script="try{localStorage.setItem('ansim:dark','%s');localStorage.setItem('ansim:big:%s','%s');}catch(e){}"
                                      % ('1' if dark else '0', DEMO, big))
                    pg = c.new_page()
                    # 감사 시각 고정(한국 오후 2시, AUDIT_HOUR로 바꿔 아침·밤 상태도 확인): 새벽에 돌리면 오늘 기록이 없어 '자녀에게 보내기' 등이 설계대로 숨어 실패로 보임
                    pg.clock.install(time=FIXED_NOW)
                    errs = []
                    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
                    pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
                    pg.on('dialog', lambda d: d.accept())
                    pg.goto(f'{BASE}/index.html?room={DEMO}&mode={mode}', wait_until='load')
                    pg.wait_for_timeout(1000)
                    tag = f'{w}{"D" if dark else "L"}b{big}'
                    cutoff = len(fails)

                    def run(name):
                        r = audit_state(pg)
                        for k, label in [('tap', '44px미만'), ('contrast', '대비부족'), ('gradient', '그라데이션대비'),
                                         ('small', '14px미만'), ('clip', '글자잘림'), ('art', '깨진문구')]:
                            if r[k]:
                                fails.append((tag, name + ' ' + label, r[k][:8]))
                        if r['overflow'] > 0:
                            fails.append((tag, name + ' 가로넘침', r['overflow']))
                        if errs:
                            fails.append((tag, name + ' JS오류', errs[:3]))
                            errs.clear()
                        if do_shots:
                            pg.screenshot(path=os.path.join(shotdir, f'{"D" if dark else "L"}{w}b{big}__{mode}__{name}.png'))

                    labels = ['오늘', '기록·통계', '일정', '설정'] if mode != 'senior' else ['첫화면']
                    for label in labels:
                        if mode != 'senior':
                            pg.evaluate("(l)=>{const b=[...document.querySelectorAll('button.tab')].find(x=>x.innerText.includes(l)); if(b)b.click();}", label)
                            pg.wait_for_timeout(330)
                        run(label)
                    def goto(tab):
                        if tab:
                            pg.evaluate("(l)=>{const b=[...document.querySelectorAll('button.tab')].find(x=>x.innerText.includes(l)); if(b)b.click();}", tab)
                            pg.wait_for_timeout(320)
                    NOSHEET = {'enc-open', 'token-issue', 'push-hist', 'push-state-check', 'cron-check', 'cg-skip-open', 'ho-toggle', 'consent-view', 'proud-open', 'sr-other'}
                    for tab, name, act, val in SHEETS[mode]:
                        goto(tab)
                        if not click_action(pg, act, val):
                            # 이른 아침엔 오늘 드신 약이 없어 '자녀에게 보내기'가 설계대로 숨습니다
                            if act == 'proud-open' and FIXED_NOW.hour < 9:
                                continue
                            fails.append((tag, name + ' 열기실패', act))
                            continue
                        opened = pg.evaluate("() => !!(document.querySelector('#sheet:not([hidden])') || document.querySelector('#report:not([hidden])'))")
                        if opened or act in NOSHEET:
                            run(name)
                        else:
                            fails.append((tag, name + ' 시트안열림', act))
                        close_any(pg)
                    for tab, name, act, val in AFTER.get(mode, []):
                        goto(tab)
                        if click_action(pg, act, val):
                            run(name)
                        close_any(pg)
                    print(tag, mode, 'done · 실패', len(fails) - cutoff)
                    c.close()
        b.close()
    print('\n=== 결과 ===')
    if not fails:
        print('모든 깊은 화면 통과')
        return 0
    for f in fails:
        print('FAIL |', f[0], '|', f[1], '|', json.dumps(f[2], ensure_ascii=False)[:700])
    print('실패', len(fails), '건')
    return 1


if __name__ == '__main__':
    sys.exit(main())
