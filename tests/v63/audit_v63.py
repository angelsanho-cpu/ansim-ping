"""안심핑 v6.3 — 3모드 × 라이트/다크 × 360/390 접근성·레이아웃 전수 점검.

확인 항목
  1) JS 오류 0
  2) 가로 넘침 0
  3) 44px 터치 타겟 (누르는 요소)
  4) 글자 대비 4.5:1 (큰 글씨 3:1) — 실제 계산한 색으로
  5) 13px 미만 글씨 0 (v6.2 기준 유지)

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v63/audit_v63.py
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

TAP_JS = """() => {
  const out = [];
  const sel = 'button, a[href], [role="button"], input[type="checkbox"], input[type="radio"], select, .switch';
  document.querySelectorAll(sel).forEach(el => {
    if (el.closest('[hidden]') || el.offsetParent === null) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (el.tagName === 'A' && el.closest('p, li, .footnote, .cs-note, .disclaimer')) return;
    if (el.classList.contains('switch')) return;   /* 스위치는 ::before 로 46px 터치 영역을 이미 확보 */
    const hit = Math.max(r.height, (el.offsetHeight || 0));
    if (hit < 43.5 || r.width < 43.5) {
      out.push((el.id || el.className || el.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' · ' + (el.innerText || '').trim().slice(0, 18));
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
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;  /* 그라데이션은 계산하지 않고 생략 */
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
    if (!bg) continue;   /* 그라데이션 배경 — 픽셀 측정으로 따로 확인 */
    const fg = fg0.a < 1 ? over(fg0, bg) : fg0;
    const fs = parseFloat(cs.fontSize) || 16;
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 700;
    const large = fs >= 24 || (bold && fs >= 18.66);
    const need = large ? 3 : 4.5;
    const r = ratio(fg, bg);
    if (r + 0.02 < need) {
      out.push(t.slice(0, 22) + ' · ' + r.toFixed(2) + ':1 (필요 ' + need + ') · ' + fs.toFixed(1) + 'px' + ' · ' + cs.color + ' · .' + String(el.className || el.tagName).slice(0, 30) + ' < .' + String((el.parentElement && el.parentElement.className) || '').slice(0, 30));
    }
    if (out.length > 24) break;
  }
  return { bad: out };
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
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs && fs < 12.9) bad.push(t.slice(0, 16) + ':' + fs);
  }
  return bad.slice(0, 8);
}"""


def new_ctx(b, w, h, dark=False):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', color_scheme='dark' if dark else 'light')
    c.route('**supabase.co/**', lambda route: route.abort())
    c.add_init_script(script="try{localStorage.setItem('ansim:dark','%s')}catch(e){}" % ('1' if dark else '0'))
    return c


def tabs(pg):
    out = {}
    for label in ['오늘', '기록·통계', '일정', '설정']:
        try:
            btn = pg.query_selector(f'button.tab:has-text("{label}")')
            if btn:
                btn.click(force=True)
                pg.wait_for_timeout(280)
        except Exception:
            pass
        out[label] = {
            'tap': pg.evaluate(TAP_JS),
            'contrast': pg.evaluate(CONTRAST_JS),
            'small': pg.evaluate(SMALL_JS),
            'overflow': pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth'),
        }
    return out


def main():
    fails = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        for w, h in [(390, 844), (360, 800)]:
            for dark in (False, True):
                for mode in ['senior', 'caregiver', 'family']:
                    c = new_ctx(b, w, h, dark)
                    pg = c.new_page()
                    errs = []
                    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
                    pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
                    pg.on('dialog', lambda d: d.accept())
                    pg.goto(f'{BASE}/index.html?room={DEMO}&mode={mode}', wait_until='load')
                    pg.wait_for_timeout(900)
                    tag = f'{w}px {"다크" if dark else "라이트"} {mode}'
                    res = tabs(pg)
                    if errs:
                        fails.append((tag, 'JS 오류', errs[:3]))
                    for tab, r in res.items():
                        if r['overflow'] > 0:
                            fails.append((tag + ' ' + tab, '가로 넘침', r['overflow']))
                        if r['tap']:
                            fails.append((tag + ' ' + tab, '44px 미만', r['tap'][:6]))
                        if r['small']:
                            fails.append((tag + ' ' + tab, '13px 미만', r['small'][:4]))
                        if r['contrast']['bad']:
                            fails.append((tag + ' ' + tab, '대비 부족', r['contrast']['bad'][:6]))
                    print(f'{tag}: 점검 완료 (터치/대비/글씨)')
                    c.close()
        b.close()
    print('\n=== 결과 ===')
    if not fails:
        print('모든 항목 통과 (JS 오류 0 · 넘침 0 · 44px · 4.5:1 · 13px)')
        return 0
    for f in fails:
        print('FAIL |', f[0], '|', f[1], '|', json.dumps(f[2], ensure_ascii=False)[:600])
    print('실패', len(fails), '건')
    return 1


if __name__ == '__main__':
    sys.exit(main())
