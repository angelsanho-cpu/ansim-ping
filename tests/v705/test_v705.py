"""안심핑 v7.0.5 — 새 방 간편 설정 마법사 · 공유 창 안내 · 알림 설정 한 줄 검증

- 서버 없이 이 기기 저장(local)으로만 동작합니다(supabase 요청은 끊음).
- 새 방은 첫 화면 [새로 시작하기] → 동의 2칸 → [동의하고 시작]으로 실제로 만듭니다.
실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v705/test_v705.py
"""
import http.server, socketserver, threading, json, os, sys
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 14, 10, 0, tzinfo=KST)
DAY = '2026-12-14'
FAILS = []
CHECKS = [0]
socketserver.TCPServer.allow_reuse_address = True


class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass


srv = socketserver.TCPServer(('127.0.0.1', 0), Q)
srv.daemon_threads = True
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d' % PORT


def check(name, ok, detail=''):
    CHECKS[0] += 1
    if not ok:
        FAILS.append((name, str(detail)[:400]))
        print('  FAIL', name, '|', str(detail)[:240])


def new_ctx(b, w=390, h=844):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul')
    c.route('**supabase.co/**', lambda route: route.abort())
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text)
          if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('dialog', lambda d: d.accept())
    return errs


def ms(dt):
    return int(dt.timestamp() * 1000)


def ratio_js(sel):
    return """() => {
      const el = document.querySelector(%s);
      if (!el) return null;
      const parse = c => { const m = (c||'').match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
        const p = m[1].split(',').map(x => parseFloat(x.trim())); return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}; };
      const lum = c => { const f = v => { v/=255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
        return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b); };
      let bgEl = el, bg = null;
      while (bgEl && bgEl.nodeType === 1) { const c = parse(getComputedStyle(bgEl).backgroundColor); if (c && c.a > 0.05) { bg = c; break; } bgEl = bgEl.parentElement; }
      bg = bg || {r:255,g:255,b:255,a:1};
      const fg = parse(getComputedStyle(el).color) || {r:0,g:0,b:0,a:1};
      const L1 = lum(fg), L2 = lum(bg);
      return { ratio: Math.round(((Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05))*100)/100,
               fg: getComputedStyle(el).color, bg: 'rgb(' + [bg.r,bg.g,bg.b].join(',') + ')',
               fs: parseFloat(getComputedStyle(el).fontSize) };
    }""" % json.dumps(sel)


def overflow(pg):
    return pg.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")


def small_fonts(pg, sel):
    return pg.evaluate("""(s) => Array.from(document.querySelectorAll(s))
        .filter(el => el.offsetParent).map(el => parseFloat(getComputedStyle(el).fontSize)).filter(f => f < 13.9)""", sel)


def room_of(pg):
    try:
        return pg.evaluate("() => window.__ansim.Sync.room")
    except Exception:
        return ''


def cfg(pg):
    return pg.evaluate("() => JSON.parse(JSON.stringify(window.__ansim.App.st.cfg))")


def make_room(b, w=390, h=844):
    """v7.2 첫 화면 → [새로 시작하기] → 새 방 (동의·보호자 로그인은 미리 둔 기기 — 새 방은 로그인 필수)"""
    c = new_ctx(b, w, h)
    c.add_init_script(script="try{localStorage.setItem('ansim:consent:v1',String(Date.now()));"
                      "localStorage.setItem('ansim:auth',JSON.stringify({access_token:'at-qa',refresh_token:'rt-qa',"
                      "expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'u-qa',email:'qa@example.com',provider:'email'}}));}catch(e){}")
    pg = c.new_page()
    errs = errwatch(pg)
    pg.clock.install(time=NOW)
    pg.goto(BASE + '/index.html', wait_until='load')
    pg.wait_for_timeout(500)
    pg.click('[data-a="newroom"]')
    pg.wait_for_timeout(1800)
    room = room_of(pg)
    check('새 방이 만들어짐', bool(room), room)
    return c, pg, errs, room


def wiz_visible(pg):
    return pg.evaluate("() => { const s=document.querySelector('#sheet:not([hidden]) .wiz-sheet'); return !!s; }")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()

        # ================= 1) 새 방 → 마법사 자동 =================
        c, pg, errs, room = make_room(b)
        pg.wait_for_timeout(600)
        check('새 방 직후 간편 설정 마법사가 저절로 뜬다', wiz_visible(pg))
        check('마법사 1단계 표시', '1/3' in pg.evaluate("() => (document.querySelector('.wiz-pg')||{}).textContent || ''"))
        check('1단계 질문은 복약 횟수', '몇 번' in pg.evaluate("() => (document.querySelector('.wiz-q')||{}).textContent || ''"))
        check('횟수 선택 4개(1·2·3·4회)',
              pg.evaluate("() => Array.from(document.querySelectorAll('[data-a=\"wiz-count\"]')).map(b=>b.innerText.replace(/\\s+/g,' ').trim())")
              == ['1회 아침만', '2회 아침·저녁', '3회 아침·점심·저녁', '4회 아침·점심·저녁·취침전'],
              pg.evaluate("() => Array.from(document.querySelectorAll('[data-a=\"wiz-count\"]')).map(b=>b.innerText)"))
        check('새 방 기본은 4회가 선택돼 있음',
              pg.evaluate("() => (document.querySelector('[data-a=\"wiz-count\"].on')||{}).getAttribute ? document.querySelector('[data-a=\"wiz-count\"].on').getAttribute('data-v') : ''") == '4')
        check('처음엔 시각 4칸(기본값)', pg.evaluate("() => document.querySelectorAll('.wiz-time input[type=time]').length") == 4)
        check('기본 시각 08:00/12:30/19:00/21:00',
              pg.evaluate("() => Array.from(document.querySelectorAll('.wiz-time input')).map(i=>i.value)") == ['08:00', '12:30', '19:00', '21:00'],
              pg.evaluate("() => Array.from(document.querySelectorAll('.wiz-time input')).map(i=>i.value)"))
        check('40대 어르신 기준 버튼 높이 44px 이상',
              pg.evaluate("() => Array.from(document.querySelectorAll('.wiz-opt')).every(b => b.getBoundingClientRect().height >= 44)"))
        check('마법사 글씨 14px 이상', not small_fonts(pg, '#sheet .wiz-sheet *'), small_fonts(pg, '#sheet .wiz-sheet *'))
        c1 = pg.evaluate(ratio_js('.wiz-opt.on b'))
        check('고른 횟수 글씨 대비 4.5:1 이상', c1 and c1['ratio'] >= 4.5, c1)
        c2 = pg.evaluate(ratio_js('.wiz-note'))
        check('안내 문구 대비 4.5:1 이상', c2 and c2['ratio'] >= 4.5, c2)

        # 2회로 바꾸면 시각 칸도 2개(아침·저녁)
        pg.click('[data-a="wiz-count"][data-v="2"]')
        pg.wait_for_timeout(300)
        check('2회를 고르면 시각 칸이 아침·저녁 2개',
              pg.evaluate("() => Array.from(document.querySelectorAll('.wiz-time input')).map(i=>i.id)") == ['wizT_am', 'wizT_dinner'],
              pg.evaluate("() => Array.from(document.querySelectorAll('.wiz-time input')).map(i=>i.id)"))
        # 저녁 시각을 18:30으로
        pg.fill('#wizT_dinner', '18:30')
        pg.click('[data-a="wiz-next"]')
        pg.wait_for_timeout(500)
        conf = cfg(pg)
        slots = conf['slots']
        check('저장: 아침·저녁만 켜짐', slots['am']['on'] and slots['dinner']['on'] and not slots['lunch']['on'] and not slots['bed']['on'],
              {k: slots[k]['on'] for k in slots})
        check('저장: 고른 시각 18:30 반영', conf['alarm']['dinner']['time'] == '18:30' and conf['alarm']['dinner']['on'], conf['alarm'])
        check('저장: 끈 칸의 알람도 꺼짐', conf['alarm']['lunch']['on'] is False and conf['alarm']['bed']['on'] is False)
        check('저장: 아침 시각은 그대로', conf['alarm']['am']['time'] == '08:00')
        check('2단계로 넘어감', '2/3' in pg.evaluate("() => (document.querySelector('.wiz-pg')||{}).textContent || ''"))
        check('2단계 질문은 주 체크 담당',
              '누가' in pg.evaluate("() => (document.querySelector('.wiz-q')||{}).textContent || ''"))
        check('담당 3개(요양보호사·어르신·가족)',
              pg.evaluate("() => Array.from(document.querySelectorAll('[data-a=\"wiz-who\"]')).map(b=>b.getAttribute('data-v'))") == ['caregiver', 'senior', 'family'])
        check('기본 담당은 요양보호사',
              pg.evaluate("() => (document.querySelector('.wiz-who.on')||{}).getAttribute ? document.querySelector('.wiz-who.on').getAttribute('data-v') : ''") == 'caregiver')
        check('담당 버튼도 44px 이상',
              pg.evaluate("() => Array.from(document.querySelectorAll('.wiz-who')).every(b => b.getBoundingClientRect().height >= 44)"))

        # 이전 → 다시 1단계, 고른 값 유지
        pg.click('[data-a="wiz-prev"]')
        pg.wait_for_timeout(400)
        check('이전으로 1단계 복귀', '1/3' in pg.evaluate("() => (document.querySelector('.wiz-pg')||{}).textContent || ''"))
        check('돌아와도 고른 2회·18:30 유지',
              pg.evaluate("() => (document.querySelector('[data-a=\"wiz-count\"].on')||{}).getAttribute ? document.querySelector('[data-a=\"wiz-count\"].on').getAttribute('data-v') : ''") == '2'
              and pg.evaluate("() => (document.getElementById('wizT_dinner')||{}).value") == '18:30',
              pg.evaluate("() => (document.getElementById('wizT_dinner')||{}).value"))
        pg.click('[data-a="wiz-next"]')
        pg.wait_for_timeout(400)
        pg.click('[data-a="wiz-who"][data-v="family"]')
        pg.wait_for_timeout(300)
        check('담당을 가족으로 바꿈', pg.evaluate("() => (document.querySelector('.wiz-who.on')||{}).getAttribute ? document.querySelector('.wiz-who.on').getAttribute('data-v') : ''") == 'family')
        pg.click('[data-a="wiz-next"]')
        pg.wait_for_timeout(500)
        check('3단계로 넘어감', '3/3' in pg.evaluate("() => (document.querySelector('.wiz-pg')||{}).textContent || ''"))
        check('3단계에 저장한 횟수·시각 요약', '아침 08:00' in pg.evaluate("() => (document.querySelector('.wiz-sheet .sheet-sub')||{}).textContent || ''")
              and '저녁 18:30' in pg.evaluate("() => (document.querySelector('.wiz-sheet .sheet-sub')||{}).textContent || ''")
              and '2회' in pg.evaluate("() => (document.querySelector('.wiz-sheet .sheet-sub')||{}).textContent || ''"))
        check('3단계에 공유 링크(가족 열쇠)', '#k=' in pg.evaluate("() => (document.getElementById('shLink')||{}).value || ''"))
        check('3단계에 카톡 보내기 버튼', pg.is_visible('[data-a="share-link"]'))

        # 공유 창과 같은 두 줄 안내가 3단계에도 보인다
        facts = pg.evaluate("() => (document.querySelector('#sheet .sh-facts')||{}).innerText || ''")
        check('3단계: 알림 조건 안내', '각 기기에서 권한을 켜 주세요' in facts, facts[:120])
        check('3단계: 링크 보안 안내', '비밀 열쇠' in facts, facts[:120])

        pg.click('[data-a="wiz-next"]')   # 마침
        pg.wait_for_timeout(600)
        check('[마침]을 누르면 시트가 닫힌다', pg.evaluate("() => document.getElementById('sheet').hidden"))
        check('[마침] 뒤에는 마법사가 다시 뜨지 않는다',
              pg.evaluate("() => localStorage.getItem('ansim:wiz:%s')" % room) is None)
        check('[마침] 뒤 이어서 하기 줄도 없다', pg.evaluate("() => document.querySelectorAll('.wiz-resume').length") == 0)
        names = pg.evaluate("() => Array.from(document.querySelectorAll('#app .slot-line .s-name')).map(e=>e.textContent)")
        check('첫 화면 약 칸이 아침·저녁 2개', names == ['아침', '저녁'], names)
        check('마법사 JS 오류 없음', not errs, errs[:3])
        pg.reload(wait_until='load')
        pg.wait_for_timeout(1000)
        check('새로 고쳐도 마법사가 다시 뜨지 않는다', not wiz_visible(pg))
        names2 = pg.evaluate("() => Array.from(document.querySelectorAll('#app .slot-line .s-name')).map(e=>e.textContent)")
        check('새로 고친 뒤에도 아침·저녁 2개', names2 == ['아침', '저녁'], names2)

        # ================= 2) [나중에 하기] · 이어서 하기 =================
        pg.evaluate("() => localStorage.setItem('ansim:wiz:%s', '1')" % room)
        pg.reload(wait_until='load')
        pg.wait_for_timeout(1200)
        check('표시가 있으면 마법사가 다시 뜬다', wiz_visible(pg))
        check('다시 열면 지금 설정(2회)이 골라져 있다',
              pg.evaluate("() => (document.querySelector('[data-a=\"wiz-count\"].on')||{}).getAttribute ? document.querySelector('[data-a=\"wiz-count\"].on').getAttribute('data-v') : ''") == '2')
        pg.click('[data-a="wiz-later"]')
        pg.wait_for_timeout(500)
        check('✕(나중에 하기)로 닫힌다', pg.evaluate("() => document.getElementById('sheet').hidden"))
        check('첫 화면에 [이어서 하기] 한 줄', pg.is_visible('[data-a="wiz-open"]'))
        rc = pg.evaluate(ratio_js('.wiz-resume .wr-t b'))
        check('이어서 하기 대비 4.5:1 이상', rc and rc['ratio'] >= 4.5, rc)
        check('이어서 하기 44px 이상', pg.evaluate("() => { const b=document.querySelector('.wiz-resume'); const r=b.getBoundingClientRect(); return r.height >= 44; }"))
        check('이어서 하기 글씨 14px 이상', not small_fonts(pg, '.wiz-resume *'), small_fonts(pg, '.wiz-resume *'))
        pg.click('[data-a="wiz-open"]')
        pg.wait_for_timeout(500)
        check('[이어서]를 누르면 마법사가 열린다', wiz_visible(pg))
        # 건너뛰기 → 다시 뜨지 않음
        pg.click('[data-a="wiz-skip"]')
        pg.wait_for_timeout(500)
        check('[건너뛰기]로 닫힌다', pg.evaluate("() => document.getElementById('sheet').hidden"))
        check('[건너뛰기] 뒤 표시가 지워진다', pg.evaluate("() => localStorage.getItem('ansim:wiz:%s')" % room) is None)
        pg.reload(wait_until='load')
        pg.wait_for_timeout(900)
        check('[건너뛰기] 뒤 새로 고쳐도 안 뜬다', not wiz_visible(pg))

        # ================= 3) 공유 창(🔗) 안내 위치 =================
        pg.click('[data-a="share"]')
        pg.wait_for_timeout(600)
        check('공유 창이 열린다', pg.evaluate("() => !document.getElementById('sheet').hidden"))
        order = pg.evaluate("""() => { const f=document.querySelector('#sheet .sh-facts'); const t=document.querySelector('#sheet .sh-tabs');
            return {f: f ? f.getBoundingClientRect().top : null, t: t ? t.getBoundingClientRect().top : null,
                    fv: !!f && f.offsetParent !== null}; }""")
        check('공유 창 안내가 역할 탭보다 위에 보인다', order['fv'] and order['f'] < order['t'], order)
        sfacts = pg.evaluate("() => (document.querySelector('#sheet .sh-facts')||{}).innerText || ''")
        check('공유 창: 알림 조건 문구', '각 기기에서 권한을 켜 주세요' in sfacts, sfacts[:160])
        check('공유 창: 아이폰 홈 화면 안내', '홈 화면에 추가' in sfacts)
        check('공유 창: 링크 보안 문구', '비밀 열쇠' in sfacts and '추측' in sfacts)
        check('공유 창 안내 글씨 14px 이상', not small_fonts(pg, '#sheet .sh-facts *'), small_fonts(pg, '#sheet .sh-facts *'))
        sc = pg.evaluate(ratio_js('#sheet .shf span'))
        check('공유 창 안내 대비 4.5:1 이상', sc and sc['ratio'] >= 4.5, sc)
        scb = pg.evaluate(ratio_js('#sheet .shf b'))
        check('공유 창 안내 제목 대비 4.5:1 이상', scb and scb['ratio'] >= 4.5, scb)
        pg.click('#sheet .sheet-head [data-a="close-sheet"]')
        pg.wait_for_timeout(400)

        # ================= 4) 알림 설정 한 줄 → 시트 =================
        check('첫 화면에 알림 한 줄', pg.is_visible('[data-a="push-sheet"]'))
        label = pg.evaluate("() => (document.querySelector('.push-quick')||{}).innerText || ''")
        check('알림 한 줄 문구', '알림' in label and ('켜기' in label or '설정' in label), label)
        pq = pg.evaluate(ratio_js('.push-quick .pq-t b'))
        check('알림 한 줄 대비 4.5:1 이상', pq and pq['ratio'] >= 4.5, pq)
        pqs = pg.evaluate(ratio_js('.push-quick .pq-t small'))
        check('알림 한 줄 보조 글씨 대비 4.5:1 이상', pqs and pqs['ratio'] >= 4.5, pqs)
        check('알림 한 줄 44px 이상', pg.evaluate("() => { const r=document.querySelector('.push-quick').getBoundingClientRect(); return r.height >= 44; }"))
        check('알림 한 줄 글씨 14px 이상', not small_fonts(pg, '.push-quick *'), small_fonts(pg, '.push-quick *'))
        pos = pg.evaluate("""() => { const q=document.querySelector('.push-quick'); const card=[...document.querySelectorAll('#app .card h3')].find(h=>h.innerText.includes('오늘 정규 복약'));
            return q && card ? q.getBoundingClientRect().top < card.getBoundingClientRect().top : null; }""")
        check('복약 카드보다 위(가까운 곳)에 있다', pos is True, pos)
        pg.click('[data-a="push-sheet"]')
        pg.wait_for_timeout(600)
        check('알림 설정 시트가 바로 열린다', pg.evaluate("() => !!document.querySelector('#sheet:not([hidden]) .push-sheet')"))
        check('알림 시트 제목', '알림 설정' in pg.evaluate("() => (document.querySelector('.push-sheet .sheet-head h2')||{}).textContent || ''"))
        check('알림 시트에 켜기/상태 안내', pg.evaluate("() => (document.querySelector('.push-sheet')||{}).innerText || ''").find('알림') >= 0)
        check('알림 시트 안내 글씨 14px 이상', not small_fonts(pg, '#sheet .push-sheet *'), small_fonts(pg, '#sheet .push-sheet *'))
        check('알림 시트 안내 대비 4.5:1 이상',
              [r for r in [pg.evaluate(ratio_js('.push-sheet .sheet-sub')), pg.evaluate(ratio_js('.push-sheet .wiz-note'))] if r and r['ratio'] >= 4.5] != [])
        check('알림 시트에 설정 바로가기', pg.is_visible('[data-a="push-more"]'))
        pg.click('#sheet .sheet-head [data-a="close-sheet"]')
        pg.wait_for_timeout(400)
        errs.clear()
        pg.reload(wait_until='load')
        pg.wait_for_timeout(900)
        check('알림 한 줄·오류 없음', pg.is_visible('[data-a="push-sheet"]') and not errs, errs[:3])

        # 360px·글씨 200%·다크에서 넘침 없음
        check('390px 글씨 200%%: 가로 넘침 없음', overflow(pg) <= 0, overflow(pg))
        c.close()

        for w, big, dark in ((360, '2', '0'), (360, '0', '1'), (390, '2', '1')):
            c = new_ctx(b, w, 800)
            pg = c.new_page()
            errs = errwatch(pg)
            pg.clock.install(time=NOW)
            pg.add_init_script(script="""try {
              localStorage.setItem('ansim:big:%s', '%s');
              localStorage.setItem('ansim:dark', '%s');
              if (!localStorage.getItem('ansim:consent:room:%s')) localStorage.setItem('ansim:consent:room:%s', String(Date.now()));
            } catch (e) {}""" % (room, big, dark, room, room))
            pg.goto(BASE + '/index.html?room=%s&mode=family' % room, wait_until='load')
            pg.wait_for_timeout(1000)
            check('%dpx 글씨%s%% 다크%s: 가로 넘침 없음' % (w, big, dark), overflow(pg) <= 0, overflow(pg))
            check('%dpx 글씨%s%% 다크%s: 알림 한 줄 유지' % (w, big, dark), pg.is_visible('[data-a="push-sheet"]'))
            if dark == '1':
                dq = pg.evaluate(ratio_js('.push-quick .pq-t b'))
                check('다크: 알림 한 줄 대비 4.5:1 이상', dq and dq['ratio'] >= 4.5, dq)
            check('%dpx 글씨%s%% 다크%s: JS 오류 없음' % (w, big, dark), not errs, errs[:3])
            c.close()

        # ================= 5) 다른 화면·기존 방·데모 방에는 없음 =================
        for mode in ('caregiver', 'senior', 'view'):
            c = new_ctx(b)
            pg = c.new_page()
            errs = errwatch(pg)
            pg.clock.install(time=NOW)
            pg.add_init_script(script="""try {
              localStorage.setItem('ansim:consent:room:%s', String(Date.now()));
            } catch (e) {}""" % room)
            pg.goto(BASE + '/index.html?room=%s&mode=%s' % (room, mode), wait_until='load')
            pg.wait_for_timeout(900)
            check('%s 화면: 간편 설정 마법사 없음' % mode, not wiz_visible(pg))
            check('%s 화면: 알림 한 줄 없음' % mode, pg.evaluate("() => document.querySelectorAll('.push-quick').length") == 0)
            c.close()

        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        pg.goto(BASE + '/index.html?room=pouchdemo77&mode=family', wait_until='load')
        pg.wait_for_timeout(900)
        check('데모 방: 간편 설정 마법사 없음', not wiz_visible(pg))
        check('데모 방: 알림 한 줄 없음', pg.evaluate("() => document.querySelectorAll('.push-quick').length") == 0)
        c.close()

        # 기존 방(이 기기에서 만든 게 아님) — 표시가 없으니 마법사가 없다
        c = new_ctx(b)
        pg = c.new_page()
        errs = errwatch(pg)
        pg.clock.install(time=NOW)
        old = [{'id': 'c-old', 't': ms(NOW) - 5 * 86400000, 'k': 'config',
                'v': {'elder': '김정자', 'slots': {'am': {'on': True}, 'lunch': {'on': True}, 'dinner': {'on': True}, 'bed': {'on': True}}}},
               {'id': 'c-consent', 't': ms(NOW) - 5 * 86400000, 'k': 'consent', 'v': {'at': ms(NOW), 'role': 'family'}}]
        pg.add_init_script(script="""try {
          localStorage.setItem('ansimping:oldroom1', %s);
          localStorage.setItem('ansim:consent:room:oldroom1', String(Date.now()));
        } catch (e) {}""" % json.dumps(json.dumps(old, ensure_ascii=False)))
        pg.goto(BASE + '/index.html?room=oldroom1&mode=family', wait_until='load')
        pg.wait_for_timeout(1200)
        check('기존 방: 간편 설정 마법사 없음', not wiz_visible(pg))
        check('기존 방: 오류 없음', not errs, errs[:3])
        c.close()
        b.close()

    print('\n== v7.0.5 점검: %d개 중 실패 %d' % (CHECKS[0], len(FAILS)))
    for n, d in FAILS:
        print('  -', n, '|', d[:300])
    return 1 if FAILS else 0


if __name__ == '__main__':
    sys.exit(main())
