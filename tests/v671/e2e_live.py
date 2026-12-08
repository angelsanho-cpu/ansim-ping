"""안심핑 v6.7.1 — 출시 직전 라이브 E2E 검수

실제 라이브(https://angelsanho-cpu.github.io/ansim-ping/)에서 사용자가 처음부터 끝까지
누르는 흐름을 Playwright로 밟습니다. 테스트 방은 새로 만들어 끝나면 서버에서 지웁니다
(ansim_delete_room · 가족 열쇠). 1:1 문의는 유효성 검증까지만 하고 실제로 보내지 않습니다.

실행:
  LD_LIBRARY_PATH=/workspace/.local/sysroot/usr/lib/x86_64-linux-gnu:/workspace/.local/sysroot/lib/x86_64-linux-gnu \
  python3 tests/v671/e2e_live.py
"""
import json, os, re, sys, time, datetime
from playwright.sync_api import sync_playwright

LIVE = 'https://angelsanho-cpu.github.io/ansim-ping'
SUPA = 'https://dvguhjohruxjlynysams.supabase.co'
KEY = 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol'
ST = '/workspace/work/ansim-qa'
os.makedirs(ST, exist_ok=True)
RES = {'checks': [], 'fails': [], 'notes': []}


def check(name, ok, detail=''):
    RES['checks'].append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:600]})
    if not ok:
        RES['fails'].append({'name': name, 'detail': str(detail)[:1200]})
    print(('  OK   ' if ok else '  FAIL ') + name + ('' if ok else ' · ' + str(detail)[:400]))


norm = lambda x: re.sub(r'[^A-Z0-9]', '', (x or '').upper())


def note(msg):
    RES['notes'].append(msg)
    print('  NOTE ' + msg)


def rpc(ctx, fn, body):
    r = ctx.request.post(f'{SUPA}/rest/v1/rpc/{fn}',
                         headers={'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'},
                         data=body)
    try:
        return r.status, r.json()
    except Exception:
        return r.status, None


def attach(pg, bucket):
    pg.on('pageerror', lambda e: bucket.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: bucket.append('console: ' + m.text[:160]) if m.type == 'error' else None)
    pg.on('response', lambda r: bucket.append('http %d %s' % (r.status, r.url.split('/rpc/')[-1].split('?')[0]))
           if r.status >= 400 else None)
    pg.on('requestfailed', lambda r: bucket.append('netfail ' + r.url.split('/rpc/')[-1].split('?')[0] + ' ' + str(r.failure)))


def dismiss_consent(pg):
    if pg.evaluate("()=>!!document.querySelector('[data-a=\"cs-ok\"]')"):
        pg.click('[data-a="cs-a"]')
        pg.click('[data-a="cs-b"]')
        pg.click('[data-a="cs-ok"]')
        pg.wait_for_timeout(2200)
        return True
    return False


def click_js(pg, act, val=None):
    n = pg.evaluate("""([act,val]) => {
      const vis = [...document.querySelectorAll('[data-a="'+act+'"]')].filter(e=>e.offsetParent!==null && !e.classList.contains('sheet-back'));
      const el = (val!==null ? vis.find(e=>(e.getAttribute('data-v')||'')===val) : null) || vis[0];
      if (!el) return 0; el.click(); return 1;
    }""", [act, val])
    pg.wait_for_timeout(450)
    return n


def close_sheet(pg):
    pg.evaluate("""()=>{const b=[...document.querySelectorAll('#sheet [data-a="close-sheet"]')].filter(e=>e.offsetParent!==null && !e.classList.contains('sheet-back')); if(b[0]) b[0].click();}""")
    pg.wait_for_timeout(350)


def tab(pg, label):
    pg.evaluate("(l)=>{const b=[...document.querySelectorAll('button.tab')].find(x=>x.innerText.includes(l)); if(b) b.click();}", label)
    pg.wait_for_timeout(400)


def body(pg):
    return pg.inner_text('body')


def create_room(browser):
    """처음 온 사람처럼 동의 → 새로 시작하기 → 방 생성. 토큰·URL을 저장해 돌려줍니다."""
    c = browser.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                            timezone_id='Asia/Seoul', locale='ko-KR', permissions=['clipboard-read', 'clipboard-write'])
    pg = c.new_page()
    errs = []
    attach(pg, errs)
    pg.goto(LIVE + '/?', wait_until='networkidle')
    pg.wait_for_timeout(700)
    pg.click('[data-a="newroom"]')
    pg.wait_for_timeout(400)
    check('새로 시작 → 동의 창이 먼저 뜬다', pg.evaluate("()=>!!document.querySelector('[data-a=\"cs-ok\"]')"))
    dis = pg.evaluate("()=>document.querySelector('[data-a=\"cs-ok\"]').disabled")
    pg.click('[data-a="cs-a"]')
    pg.wait_for_timeout(200)
    dis1 = pg.evaluate("()=>document.querySelector('[data-a=\"cs-ok\"]').disabled")
    pg.click('[data-a="cs-b"]')
    pg.wait_for_timeout(200)
    dis2 = pg.evaluate("()=>document.querySelector('[data-a=\"cs-ok\"]').disabled")
    check('동의 2칸 모두 체크해야 [동의하고 시작]이 열린다', dis and dis1 and not dis2, {'처음': dis, '한 칸': dis1, '두 칸': dis2})
    pg.click('[data-a="cs-ok"]')
    pg.wait_for_timeout(2600)
    url = pg.url
    room = re.search(r'room=([a-z0-9]+)', url).group(1)
    ls = pg.evaluate("()=>Object.fromEntries(Object.entries(localStorage))")
    cfg = None
    for k, v in ls.items():
        if k == 'ansimping:' + room:
            ops = json.loads(v)
            for o in ops:
                if o.get('k') == 'config' and o.get('v', {}).get('tokens'):
                    cfg = o['v']
    tok = cfg['tokens']
    st, data = rpc(c, 'ansim_room', {'p_room': room, 'p_token': tok['f']})
    check('새 방이 서버에 등록된다', st == 200 and data and data.get('exists') is True, {'status': st, 'data': data})
    info = {'room': room, 'tokens': tok, 'base': LIVE + '/?room=' + room,
            'links': {
                'senior': LIVE + '/?room=' + room + '#k=' + tok['s'],
                'caregiver': LIVE + '/?room=' + room + '#k=' + tok['c'],
                'family': LIVE + '/?room=' + room + '#k=' + tok['f'],
                'view': LIVE + '/?room=' + room + '&view=1#k=' + tok['v']}}
    return c, pg, info, errs


def main():
    t0 = time.time()
    with sync_playwright() as p:
        b = p.chromium.launch()
        # 이전 실행이 중간에 멈춰 남긴 테스트 방이 있으면 먼저 정리합니다
        try:
            old_info = json.load(open(ST + '/room_live.json'))
            oc = b.new_context()
            st, dd = rpc(oc, 'ansim_delete_room', {'p_room': old_info['room'], 'p_token': old_info['tokens']['f']})
            print('이전 테스트 방 정리:', old_info['room'], st, dd)
            oc.close()
        except Exception as e:
            pass
        c, pg, info, errs = create_room(b)
        room, tok = info['room'], info['tokens']
        json.dump(info, open(ST + '/room_live.json', 'w'), ensure_ascii=False)
        c.storage_state(path=ST + '/family_live.json')
        print('ROOM', room)

        # ---------- 1. 첫 화면·리소스 ----------
        print('\n[1] 첫 화면·리소스')
        check('라이브 첫 화면 제목', '안심핑' in pg.title(), pg.title())
        check('라이브 빌드 표기 최신(v6.9.3)', 'v6.9.3' in pg.inner_text('body'), body(pg)[-80:])
        for path in ['/', '/index.html', '/app.js', '/style.css', '/sw.js', '/admin.html', '/privacy.html',
                     '/help.html', '/print-kit.html', '/manifest.webmanifest', '/fonts/pretendard/pretendard.css']:
            r = c.request.get(LIVE.rsplit('/ansim-ping', 1)[0] + '/ansim-ping' + path)
            check('리소스 200 ' + path, r.status == 200, r.status)
        home = c.request.get(LIVE + '/').text()
        check('index 캐시 버전 v=109 일치', 'app.js?v=109' in home and 'style.css?v=109' in home and 'boot.js?v=109' in home)
        sw = c.request.get(LIVE + '/sw.js').text()
        check('서비스워커 캐시 ansim-v693-2', "ansim-v693-2" in sw)
        js = c.request.get(LIVE + '/app.js').text()
        check('라이브 app.js BUILD 최신(v6.9.3)', "var BUILD = 'v6.9.3'" in js)

        # ---------- 2. 복구 코드 카드 ----------
        print('\n[2] 복구 코드 카드')
        txt = body(pg)
        m = re.search(r'\b([A-Z0-9]{4}(?:-[A-Z0-9]{4}){4})\b', txt)
        check('복구 코드 5묶음 표시', bool(m), m.group(1) if m else txt[:200])
        code = m.group(1) if m else ''
        check('복구 코드가 방·가족 열쇠로 시작', norm(code).startswith((room + tok['f'][:2]).upper()), {'code': code, 'room': room})
        pg.click('[data-a="rc-copy"]')
        pg.wait_for_timeout(400)
        clip = pg.evaluate("()=>navigator.clipboard.readText()")
        check('복구 코드 복사', norm(clip) == norm(code), {'clip': clip[:60], 'code': code})
        pg.click('[data-a="newroom-tip-off"]')
        pg.wait_for_timeout(500)
        check('[닫기] 한 번 탭 → 접힌 한 줄', pg.evaluate("()=>!!document.querySelector('.famlink-min')"))
        check('[닫기] 한 번 탭 → 큰 카드·복구 코드 사라짐', not pg.evaluate("()=>[...document.querySelectorAll('.rc-code')].some(e=>e.offsetParent!==null)"))
        pg.evaluate("()=>{const e=document.querySelector('[data-a=\"newroom-tip-show\"]'); e&&e.click()}")
        pg.wait_for_timeout(400)
        check('[다시 보기] → 복구 코드 복귀', pg.evaluate("()=>[...document.querySelectorAll('.rc-code')].some(e=>e.offsetParent!==null)"))
        click_js(pg, 'newroom-tip-done')
        pg.wait_for_timeout(300)
        check('[보관했어요] → 카드 완전히 사라짐', '보관하셨나요' not in body(pg))
        pg.reload(wait_until='networkidle')
        pg.wait_for_timeout(1200)
        check('[보관했어요] 새로고침 뒤에도 안 뜸', '보관하셨나요' not in body(pg))

        # ---------- 3. 성함·약 시간 저장 ----------
        print('\n[3] 성함·약 시간 저장')
        tab(pg, '설정')
        pg.fill('#elderName', '김순자')
        pg.fill('#careName', '이정희')
        pg.fill('#al_dinner', '18:30')
        click_js(pg, 'savecfg')
        pg.wait_for_timeout(1200)
        check('설정 저장 토스트', '설정을 저장했어요' in pg.inner_text('#toast'), pg.inner_text('#toast'))
        check('성함이 화면 머리에 반영', '김순자' in body(pg)[:300], body(pg)[:200])
        pg.reload(wait_until='networkidle')
        pg.wait_for_timeout(1600)
        check('새로고침 뒤 성함 유지', '김순자' in body(pg)[:300])
        tab(pg, '설정')
        check('저녁 알람 18:30 저장 유지', pg.evaluate("()=>document.getElementById('al_dinner').value") == '18:30')
        # 되돌리기
        pg.fill('#al_dinner', '19:00')
        click_js(pg, 'savecfg')
        pg.wait_for_timeout(900)

        # ---------- 3b. 약 사진 등록 ----------
        print('\n[3b] 약 사진 등록')
        tab(pg, '설정')
        click_js(pg, 'med-add')
        opened_med = pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')")
        check('약 사진 등록 창 열림', opened_med)
        if opened_med:
            click_js(pg, 'med-save')
            pg.wait_for_timeout(300)
            check('빈 이름 저장 거부', '이름을 적어' in pg.inner_text('#toast'), pg.inner_text('#toast'))
            pg.fill('#medLabel', '저녁 혈압약')
            click_js(pg, 'med-save')
            pg.wait_for_timeout(300)
            check('사진 없이 저장 거부', '사진을 먼저' in pg.inner_text('#toast'), pg.inner_text('#toast'))
            pg.set_input_files('#medPhoto', '/workspace/repos/ansim-ping/icon-192.png')
            pg.wait_for_timeout(1200)
            pg.fill('#medLabel', '저녁 혈압약')
            click_js(pg, 'med-save')
            pg.wait_for_timeout(1200)
            check('약 사진·이름 저장', '약 사진을 저장했어요' in pg.inner_text('#toast'), pg.inner_text('#toast'))
            check('약 목록에 표시', '저녁 혈압약' in body(pg), '저녁 혈압약' in body(pg))

        # ---------- 4. 일정 추가 ----------
        print('\n[4] 일정 추가')
        tab(pg, '일정')
        click_js(pg, 'sched-new')
        opened = pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')")
        check('일정 추가 창 열림', opened)
        if opened:
            click_js(pg, 'sched-save')
            pg.wait_for_timeout(400)
            check('빈 일정 이름 저장 거부', pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')") and ('이름' in body(pg) or '적어' in pg.inner_text('#toast')), pg.inner_text('#toast'))
            pg.fill('#seTitle', '병원 방문')
            pg.fill('#seTime', '10:30')
            pg.select_option('select#seType', index=1) if pg.evaluate("()=>!!document.querySelector('select#seType')") else None
            click_js(pg, 'sched-save')
            pg.wait_for_timeout(1200)
            check('일정 저장 → 일정 화면에 표시', '병원 방문' in body(pg), body(pg)[:600])
            # 수정 창에서 삭제(2단계 확인)
            pg.evaluate("""()=>{const b=[...document.querySelectorAll('[data-a="sched-edit"]')].find(e=>e.offsetParent); b&&b.click()}""")
            pg.wait_for_timeout(600)
            check('일정 수정 창 열림', pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')"))
            click_js(pg, 'sched-del')
            click_js(pg, 'sched-del')
            pg.wait_for_timeout(1600)
            left = pg.evaluate("()=>[...document.querySelectorAll('[data-a=\"sched-edit\"]')].filter(e=>e.offsetParent).length")
            check('일정 삭제', left == 0 and '일정을 삭제했어요' in pg.inner_text('#toast'), {'left': left, 'toast': pg.inner_text('#toast')})

        # ---------- 5. 혈압·혈당 ----------
        print('\n[5] 혈압·혈당')
        tab(pg, '설정')
        click_js(pg, 'toggle-vitals')
        pg.wait_for_timeout(900)
        check('혈압·혈당 일지 켜기', '혈압·혈당 일지' in pg.inner_text('#toast'), pg.inner_text('#toast'))
        tab(pg, '오늘')
        has = pg.evaluate("()=>[...document.querySelectorAll('[data-a=\"vital-new\"]')].filter(e=>e.offsetParent).length")
        check('오늘 화면에 혈압 입력 버튼', has > 0, has)
        if has:
            click_js(pg, 'vital-new', 'bp')
            check('혈압 입력 창', pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')"))
            pg.fill('#vfSys', '300'); pg.fill('#vfDia', '180')
            click_js(pg, 'vital-save-sheet')
            pg.wait_for_timeout(500)
            check('혈압 범위 밖(300/180) 저장 거부', '숫자를 확인' in pg.inner_text('#toast') and pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')"), pg.inner_text('#toast'))
            pg.fill('#vfSys', '128'); pg.fill('#vfDia', '82')
            click_js(pg, 'vital-save-sheet')
            pg.wait_for_timeout(1200)
            check('혈압 128/82 저장', '128' in body(pg), pg.inner_text('#toast'))
        tab(pg, '설정')
        click_js(pg, 'toggle-vitals')
        pg.wait_for_timeout(700)

        # ---------- 6. 보기 전용 링크 ----------
        print('\n[6] 보기 전용 링크')
        cv = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                           timezone_id='Asia/Seoul', locale='ko-KR')
        vp = cv.new_page(); verrs = []
        attach(vp, verrs)
        vp.goto(info['links']['view'], wait_until='networkidle'); vp.wait_for_timeout(1000)
        dismiss_consent(vp)
        vt = body(vp)
        check('보기 전용 안내 표시', '보기 전용' in vt, vt[:120])
        check('보기 전용 — 복약 체크 버튼 없음', not vp.evaluate("()=>!!document.querySelector('[data-a=\"slot\"], [data-a=\"sr-take\"]')"))
        check('보기 전용 — 가족에게 전달 안 된 기록 경고 없음', '전달 안 된 기록' not in vt, [l for l in vt.split('\n') if '전달' in l])
        check('v6.7 보기 전용 꼬리말 "우리 부모님 약도"', '우리 부모님 약도' in vt)
        if '우리 부모님 약도' in vt:
            vp.evaluate("()=>{const b=document.querySelector('[data-a=\"share-hide\"][data-v=\"v\"]'); b&&b.click()}")
            vp.wait_for_timeout(500)
            check('꼬리말 숨기기', '우리 부모님 약도' not in body(vp))
            vp.reload(wait_until='networkidle'); vp.wait_for_timeout(1200)
            check('꼬리말 숨김 유지', '우리 부모님 약도' not in body(vp))
        check('보기 전용 화면 콘솔 오류 없음', not verrs, verrs[:4])
        cv.close()

        # ---------- 7. 어르신 화면 ----------
        print('\n[7] 어르신 화면')
        cs = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                           timezone_id='Asia/Seoul', locale='ko-KR')
        sp = cs.new_page(); serrs = []
        attach(sp, serrs)
        sp.goto(info['links']['senior'], wait_until='networkidle'); sp.wait_for_timeout(900)
        dismiss_consent(sp)
        st = body(sp)
        check('어르신 화면 — 큰 약 버튼', sp.evaluate("()=>!!document.querySelector('[data-a=\"sr-take\"]')"), st[:120])
        check('어르신 화면 — 성함 표시', '김순자' in st)
        sp.click('[data-a="sr-take"]'); sp.wait_for_timeout(600)
        if sp.evaluate("()=>!!document.querySelector('[data-a=\"sr-take-go\"]')"):
            sp.click('[data-a="sr-take-go"]'); sp.wait_for_timeout(1200)
        check('약 먹었어요 기록', '드셨어요' in body(sp) or '먹었어요' in body(sp), body(sp)[:300])
        check('30초 취소 버튼', sp.evaluate("()=>!!document.querySelector('[data-a=\"sr-cancel\"]')"))
        sp.evaluate("()=>{const b=document.querySelector('[data-a=\"sr-cancel\"]'); b&&b.click()}")
        sp.wait_for_timeout(1200)
        check('취소 → 기록 사라짐', not sp.evaluate("()=>!!document.querySelector('[data-a=\"sr-cancel\"]')"))
        # 다시 기록 (가족 화면 반영 확인용)
        sp.click('[data-a="sr-take"]'); sp.wait_for_timeout(600)
        if sp.evaluate("()=>!!document.querySelector('[data-a=\"sr-take-go\"]')"):
            sp.click('[data-a="sr-take-go"]'); sp.wait_for_timeout(1200)
        # 아주 크게
        sp.evaluate("()=>{const b=[...document.querySelectorAll('[data-a=\"big-ask\"]')].find(e=>(e.getAttribute('data-v')||'')==='2'); b&&b.click()}")
        sp.wait_for_timeout(700)
        big = sp.evaluate("""()=>{
          const out={overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth, clip:[]};
          document.querySelectorAll('.sr-slot b, .sr-slot small, .sr-hero .big, .tab, button').forEach(el=>{
            if(el.offsetParent===null) return;
            const cs=getComputedStyle(el);
            if(cs.overflowX==='hidden'&&el.scrollWidth>el.clientWidth+1&&(el.innerText||'').trim()) out.clip.push(el.innerText.trim().slice(0,18));
          });
          return out;}""")
        check('아주 크게 — 가로 넘침 없음', big['overflow'] <= 0, big)
        check('아주 크게 — 글자 잘림 없음', not big['clip'], big['clip'][:5])
        sp.screenshot(path='/workspace/reports/2026-12-07/ansim-qa-1.png')
        check('어르신 화면 콘솔 오류 없음', not serrs, serrs[:4])

        # 가족 화면에 반영 (어르신 기록 → 가족)
        tab(pg, '오늘')
        seen = False
        for _ in range(8):
            pg.wait_for_timeout(2500)
            if '1/4' in body(pg) or '드셨어요' in body(pg):
                seen = True; break
        check('어르신 기록이 가족 화면에 실시간 반영', seen, body(pg)[:300])
        cs.close()

        # ---------- 8. 요양보호사 화면 ----------
        print('\n[8] 요양보호사 화면')
        cc = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                           timezone_id='Asia/Seoul', locale='ko-KR')
        cp = cc.new_page(); cerrs = []
        attach(cp, cerrs)
        cp.goto(info['links']['caregiver'], wait_until='networkidle'); cp.wait_for_timeout(900)
        dismiss_consent(cp)
        ct = body(cp)
        check('요양보호사 화면 — 복약 칸', cp.evaluate("()=>!!document.querySelector('[data-a=\"slot\"]')"), ct[:160])
        # 점심 칸 체크
        cp.evaluate("()=>{const b=[...document.querySelectorAll('[data-a=\"slot\"]')].find(e=>(e.getAttribute('data-v')||'')==='lunch'); b&&b.click()}")
        cp.wait_for_timeout(1200)
        check('요양보호사 복약 체크', '완료' in body(cp) or '1/4' in body(cp), body(cp)[:300])
        # 인수인계
        if cp.evaluate("()=>!!document.querySelector('[data-a=\"ho-toggle\"]')"):
            cp.evaluate("()=>{const b=document.querySelector('[data-a=\"ho-toggle\"]'); b&&b.click()}")
            cp.wait_for_timeout(500)
            if cp.evaluate("()=>!!document.querySelector('#hoText')"):
                cp.fill('#hoText', '오후 산책 다녀오심')
                click_js(cp, 'ho-save')
                cp.wait_for_timeout(1000)
                check('인수인계 저장', '산책' in body(cp), cp.inner_text('#toast'))
        # 못 드신 약 기록창
        if cp.evaluate("()=>!!document.querySelector('[data-a=\"cg-skip-open\"]')"):
            click_js(cp, 'cg-skip-open')
            slots = cp.evaluate("()=>[...document.querySelectorAll('[data-a=\"cg-skip-slot\"]')].filter(e=>e.offsetParent).length")
            check('못 드신 약 창 — 약 고르기', slots > 0, slots)
            click_js(cp, 'cg-skip-slot', 'dinner')
            reasons = cp.evaluate("()=>[...document.querySelectorAll('[data-a=\"cg-skip-reason\"]')].filter(e=>e.offsetParent && !e.disabled).length")
            check('못 드신 약 창 — 이유 고르기', reasons > 0, reasons)
            click_js(cp, 'cg-skip-close')
        check('요양보호사 화면 콘솔 오류 없음', not cerrs, cerrs[:4])
        cc.close()

        # ---------- 9. 혼자 써요 · 요양보호사 링크 끊기 ----------
        print('\n[9] 혼자 써요 · 링크 끊기')
        pg.reload(wait_until='networkidle'); pg.wait_for_timeout(1500)
        tab(pg, '설정')
        click_js(pg, 'set-jump', 'rec')
        pg.wait_for_timeout(500)
        pg.evaluate("()=>{const d=document.getElementById('set-rec'); if(d) d.open=true;}")
        pg.wait_for_timeout(500)
        click_js(pg, 'solo-toggle')
        pg.wait_for_timeout(1200)
        sl = body(pg)
        check('혼자 써요 켜짐', '이미 보낸 요양보호사 링크는 그대로 열려 있으니' in sl, [l for l in sl.split('\n') if '요양보호사 링크' in l])
        check('요양보호사 링크 끊기 버튼', pg.evaluate("()=>!!document.querySelector('[data-a=\"solo-cutcare\"]')"))
        click_js(pg, 'solo-cutcare')
        pg.wait_for_timeout(600)
        dlg = pg.evaluate("()=>{const d=document.getElementById('askbox'); return d? d.innerText.slice(0,160):''}")
        check('링크 끊기 확인창', '요양보호사' in dlg and pg.evaluate("()=>!!document.querySelector('#askbox .ask-ok')"), dlg)
        before = pg.evaluate("()=>{const v=Object.entries(localStorage).find(([k])=>k.startsWith('ansimping:')); const ops=JSON.parse(v[1]); const c=ops.filter(o=>o.k==='config'); return JSON.stringify((c[c.length-1]||{}).v&&(c[c.length-1].v.tokens||{}))}")
        pg.evaluate("()=>{const b=document.querySelector('#askbox .ask-no'); b&&b.click()}")
        pg.wait_for_timeout(600)
        after = pg.evaluate("()=>{const v=Object.entries(localStorage).find(([k])=>k.startsWith('ansimping:')); const ops=JSON.parse(v[1]); const c=ops.filter(o=>o.k==='config'); return JSON.stringify((c[c.length-1]||{}).v&&(c[c.length-1].v.tokens||{}))}")
        check('[취소] → 열쇠 그대로', before == after, {'before': before[:100], 'after': after[:100]})
        # 실제 끊기
        click_js(pg, 'solo-cutcare'); pg.wait_for_timeout(500)
        pg.evaluate("()=>{const b=document.querySelector('#askbox .ask-ok'); b&&b.click()}")
        pg.wait_for_timeout(2600)
        newtok = pg.evaluate("()=>{const v=Object.entries(localStorage).find(([k])=>k.startsWith('ansimping:')); const ops=JSON.parse(v[1]); const c=ops.filter(o=>o.k==='config'); return (c[c.length-1]||{}).v && (c[c.length-1].v.tokens||{})}")
        check('링크 끊기 → 요양보호사 열쇠 새로 발급', isinstance(newtok, dict) and newtok.get('c') and newtok.get('c') != tok['c'], {'old': tok['c'], 'new': (newtok or {}).get('c')})
        st_old, d_old = rpc(c, 'ansim_room', {'p_room': room, 'p_token': tok['c']})
        check('옛 요양보호사 링크는 서버에서 거절', st_old == 200 and (not d_old or d_old.get('mode') != 'caregiver' or d_old.get('exists') is False), {'status': st_old, 'data': d_old})
        st_new, d_new = rpc(c, 'ansim_room', {'p_room': room, 'p_token': (newtok or {}).get('c')})
        check('새 요양보호사 열쇠는 서버에서 인정', st_new == 200 and d_new and d_new.get('mode') == 'caregiver', {'status': st_new, 'data': d_new})
        # 가족 열쇠는 그대로
        st_f, d_f = rpc(c, 'ansim_room', {'p_room': room, 'p_token': tok['f']})
        check('가족 열쇠는 그대로', st_f == 200 and d_f and d_f.get('mode') == 'family', d_f)

        # ---------- 10. 1:1 오류 문의 ----------
        print('\n[10] 1:1 오류 문의')
        tab(pg, '설정')
        click_js(pg, 'support-open')
        so = pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')")
        check('문의 창 열림', so)
        if so:
            stxt = pg.inner_text('#sheet')
            check('문의 창 — 사진 첨부 안내', '사진' in stxt, stxt[:160])
            click_js(pg, 'sup-send') if pg.evaluate("()=>!!document.querySelector('[data-a=\"sup-send\"]')") else None
            pg.wait_for_timeout(500)
            check('빈 문의 전송 거부(5자 미만)', '5자 이상' in pg.inner_text('#sheet'), pg.inner_text('#sheet')[-300:])
            close_sheet(pg)
            check('문의 창 닫기', not pg.evaluate("()=>!!document.querySelector('#sheet:not([hidden])')"))
        # 실제 전송은 하지 않음 (DB에 시험 티켓을 남기지 않기 위해)

        # ---------- 11. 개인정보처리방침 ----------
        print('\n[11] 개인정보처리방침')
        pr = c.request.get(LIVE + '/privacy.html')
        ptxt = pr.text()
        check('privacy 200', pr.status == 200)
        check('privacy — 운영 연락처 이메일', 'angelsanho@gmail.com' in ptxt)
        check('privacy — 사업자등록번호·주소 빈칸 없음', not re.search(r'사업자[^<]{0,20}(등록번호)?[^\w]{0,20}(<td>\s*</td>|-|미정|없음)', ptxt), re.findall(r'사업자[^<]{0,40}', ptxt)[:3])
        check('privacy — 버전 표기 최신(v6.7.7)', 'v6.7.7' in ptxt, re.findall(r'안심핑 v[0-9.]+', ptxt)[:3])
        vtxt = ((pr.request if False else None))
        pv = pg
        pv.goto(LIVE + '/privacy.html', wait_until='networkidle')
        pv.wait_for_timeout(400)
        pf = pv.evaluate("""()=>{const cells=[...document.querySelectorAll('td')].filter(e=>e.offsetParent); const bad=cells.filter(e=>!e.innerText.trim()||e.innerText.trim()==='-'); return {bad:bad.length, overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};}""")
        check('privacy — 빈 표 칸 없음', pf['bad'] == 0, pf)
        check('privacy — 390px 가로 넘침 없음', pf['overflow'] <= 0, pf)
        pv.goto(info['base'] + '#k=' + tok['f'], wait_until='networkidle'); pv.wait_for_timeout(1600)

        # ---------- 12. 관리자 ----------
        print('\n[12] 통합 관리자')
        ad = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block',
                           timezone_id='Asia/Seoul', locale='ko-KR')
        ap = ad.new_page(); aerrs = []
        attach(ap, aerrs)
        ap.goto(LIVE + '/admin.html', wait_until='networkidle'); ap.wait_for_timeout(800)
        check('관리자 페이지 로드·로그인 폼', ap.evaluate("()=>!!document.querySelector('input[type=\"password\"]')"))
        check('관리자 — 로그인 버튼', ap.evaluate("()=>!!document.getElementById('loginBtn')"))
        pw = ap.query_selector('input#pw')
        pw.fill('wrong-password-qa') if pw else None
        ap.click('#loginBtn')
        for _ in range(8):
            ap.wait_for_timeout(700)
            if ap.evaluate("()=>!!document.querySelector('.err')"):
                break
        atxt = ap.inner_text('body')
        check('관리자 — 틀린 비밀번호 거절', ap.evaluate("()=>!!document.querySelector('.err')") and ('비밀번호' in atxt or '맞지' in atxt or '틀렸' in atxt), atxt[:300])
        check('관리자 — 목록은 보이지 않음', '문의 목록' not in atxt and '답변' not in atxt[:200], atxt[:200])
        check('관리자 — 콘솔 오류 없음', not aerrs, aerrs[:4])
        ap.screenshot(path='/workspace/reports/2026-12-07/ansim-qa-2.png')
        ad.close()

        # ---------- 13. 약국 인쇄 키트·도움말 ----------
        print('\n[13] 도움말·인쇄 키트')
        hp = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', locale='ko-KR').new_page()
        herr = []; attach(hp, herr)
        hp.goto(LIVE + '/help.html', wait_until='networkidle'); hp.wait_for_timeout(500)
        check('도움말 로드', '자주 묻는 질문' in body(hp), body(hp)[:100])
        check('도움말 가로 넘침 없음', hp.evaluate("()=>document.documentElement.scrollWidth-document.documentElement.clientWidth") <= 0)
        hp.goto(LIVE + '/print-kit.html', wait_until='networkidle'); hp.wait_for_timeout(700)
        pk = body(hp)
        check('약국 인쇄 키트 로드', '약국 인쇄 키트' in pk and 'v6.7.7' in pk, pk[:120])
        check('인쇄 키트 — 폼·QR 미리보기', hp.evaluate("()=>!!document.querySelector('#nm') && !!document.querySelector('.qr-slot svg')"))
        check('도움말·인쇄 키트 콘솔 오류 없음', not herr, herr[:4])

        # ---------- 13b. 소개 링크·외부 요청·잘못된 링크 ----------
        print('\n[13b] 소개 링크·잘못된 링크')
        lc = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', locale='ko-KR')
        lp = lc.new_page(); lerr = []; hosts = []
        attach(lp, lerr)
        lp.on('request', lambda r: hosts.append(r.url.split('/')[2] if '://' in r.url else ''))
        lp.goto(LIVE + '/?', wait_until='networkidle'); lp.wait_for_timeout(900)
        hrefs = lp.evaluate("()=>[...document.querySelectorAll('a[href]')].map(a=>a.getAttribute('href'))")
        check('첫 화면 — 자주 묻는 질문 링크', any('help.html' in (h or '') for h in hrefs), hrefs[:8])
        check('첫 화면 — 개인정보 처리방침 링크', any('privacy.html' in (h or '') for h in hrefs), hrefs[:8])
        check('첫 화면 — 약국 인쇄 키트 링크', any('print-kit.html' in (h or '') for h in hrefs), hrefs[:8])
        ext = sorted(set(h for h in hosts if h and h not in ('angelsanho-cpu.github.io',)))
        check('첫 화면 외부 도메인 요청 없음', not [h for h in ext if 'supabase' not in h], ext)
        check('첫 화면 콘솔 오류 없음', not [e for e in lerr if 'netfail ansim_track' not in e], lerr[:4])
        import random, string
        while True:
            nr = 'qa' + ''.join(random.choice(string.ascii_lowercase + string.digits) for _ in range(6))
            _, nrd = rpc(c, 'ansim_room', {'p_room': nr, 'p_token': None})
            if not (nrd and nrd.get('exists')):
                break
        lp.goto(LIVE + '/?room=' + nr, wait_until='networkidle'); lp.wait_for_timeout(1200)
        dismiss_consent(lp)
        lp.wait_for_timeout(1800)
        zt = body(lp)
        check('없는 방 — 안내 화면', '찾지 못했어요' in zt or '다시 확인' in zt, zt[:200])
        lp.goto(info['base'] + '#k=wrongtoken123', wait_until='networkidle'); lp.wait_for_timeout(1000)
        dismiss_consent(lp)
        lp.wait_for_timeout(1800)
        wt = body(lp)
        check('틀린 열쇠 — 링크 만료/방 안내', ('만료' in wt) or ('찾지 못했어요' in wt) or ('다시 확인' in wt), wt[:200])
        check('없는 방·틀린 열쇠 화면 JS 오류 없음', not [e for e in lerr if 'netfail ansim_track' not in e], lerr[:4])
        lc.close()

        # ---------- 13c. 보기 전용은 서버도 거절 ----------
        print('\n[13c] 보기 전용 서버 거절')
        st_w, d_w = rpc(c, 'ansim_push', {'p_room': room, 'p_token': tok['v'],
                                          'p_ops': [{'id': 'qa-view-write', 't': int(time.time() * 1000), 'k': 'slot', 'date': '2026-12-07', 'slot': 'bed', 'v': True, 'by': 'view'}]})
        msg = json.dumps(d_w, ensure_ascii=False) if d_w else ''
        check('보기 전용 열쇠로 기록 전송 → 서버 거절', st_w >= 400 and 'read-only' in msg.lower(), {'status': st_w, 'data': str(d_w)[:200]})
        rr = c.request.get(SUPA + '/rest/v1/ansim_ping_rooms?select=id&limit=3',
                           headers={'apikey': KEY, 'Authorization': 'Bearer ' + KEY})
        check('공개 열쇠로 방 표 직접 읽기 차단', rr.status in (401, 403) or rr.text() in ('[]', ''), {'status': rr.status, 'body': rr.text()[:100]})

        # ---------- 13d. 오프라인(PWA) ----------
        print('\n[13d] 오프라인')
        oc = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='allow', locale='ko-KR')
        op = oc.new_page(); oerr = []; attach(op, oerr)
        op.goto(LIVE + '/?', wait_until='networkidle'); op.wait_for_timeout(1500)
        try:
            op.evaluate("()=>navigator.serviceWorker.ready.then(r=>r.active&&r.active.state)")
        except Exception:
            pass
        op.wait_for_timeout(2500)
        oc.set_offline(True)
        try:
            op.reload(wait_until='domcontentloaded', timeout=15000)
            op.wait_for_timeout(1500)
            ot = body(op)
            check('오프라인 새로고침 — 앱 껍데기가 열린다', '안심핑' in ot and len(ot) > 200, ot[:150])
        except Exception as e:
            check('오프라인 새로고침 — 앱 껍데기가 열린다', False, str(e)[:200])
        oc.set_offline(False)
        oc.close()

        # ---------- 14. 마무리: 새 방 등록 상태 ----------
        print('\n[14] 마무리')
        st, d = rpc(c, 'ansim_room', {'p_room': room, 'p_token': tok['f']})
        check('검수 후에도 방이 서버에 있음', st == 200 and d and d.get('exists') is True, d)
        # 테스트 방 삭제 (실사용 데이터 아님)
        st, d = rpc(c, 'ansim_delete_room', {'p_room': room, 'p_token': tok['f']})
        check('테스트 방 정리(삭제)', st == 200 and d is True, {'status': st, 'data': d})
        st, d = rpc(c, 'ansim_room', {'p_room': room, 'p_token': tok['f']})
        check('삭제 확인 — 방 없음', st == 200 and d and d.get('exists') is False, d)

        # 첫 생성 과정 콘솔/네트워크
        errs_clean = [e for e in errs if 'Failed to load resource' not in e and not e.startswith('http 401') and 'netfail ansim_track' not in e]
        check('방 생성·핵심 흐름 콘솔 오류 없음', not errs_clean, errs[:6])
        if len(errs) != len(errs_clean):
            note('방 생성 중 401 네트워크 로그: ' + '; '.join(errs[:6]))

        b.close()

    okn = sum(1 for x in RES['checks'] if x['ok'])
    total = len(RES['checks'])
    print('\n===== 결과: %d/%d 통과, 실패 %d · %.0f초 =====' % (okn, total, len(RES['fails']), time.time() - t0))
    for f in RES['fails']:
        print('FAIL |', f['name'], '|', f['detail'][:500])
    json.dump(RES, open(ST + '/results.json', 'w'), ensure_ascii=False, indent=1)
    return 0 if not RES['fails'] else 1


if __name__ == '__main__':
    sys.exit(main())
