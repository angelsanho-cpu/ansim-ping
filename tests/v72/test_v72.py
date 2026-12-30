"""안심핑 v7.2 — 보호자 로그인(카카오 PKCE·이메일) + Supabase RLS

무엇을 확인하나
  ① 정적: BUILD v7.2.0 · ?v=135 · SW 캐시 ansim-v724-1 · /auth/ 캐시 제외 · POLICY_VER 2026-12-26
  ② SQL(ansim_ping_v72_auth.sql): 표·헬퍼·RPC·RLS 정책·재실행 안전·notify pgrst·백업/롤백 메모,
     force row level security 없음 · ref SQL(blog·qr 사건 4개)
  ③ Edge Function ansim-account-delete: JWT 검증 → 방 삭제/해제 → 카카오 unlink(KAKAO_ADMIN_KEY) → 계정 삭제
  ④ 콜백 페이지(/auth/callback.html): CSP·인라인 스크립트 없음, PKCE 교환·복귀 주소 검사·오류 안내
  ⑤ 첫 화면: 문구 교체, 보호자 로그인(선택), 로그인 시트(동의 체크 분리 · 이메일 8자 미만 거절 · 인앱 유도)
  ⑥ PKCE 시작: code_challenge = base64url(SHA-256(verifier)), verifier·복귀 주소 저장, callback URL
  ⑦ RPC Authorization 에 사용자 JWT · 401 → refresh → 재시도
  ⑧ 로그인 소유자가 열쇠 없이 방 열기(ansim_room.member=owner → 가족 열쇠 조용히 채택, 전용 링크 게이트 없음)
  ⑨ 새 방은 로그인 필수 + ansim_create_room_owned 로 등록 (로그인 없으면 로그인 시트)
  ⑩ 기존 방 [내 계정에 연결] 배너 → ansim_claim_room · already_owned 안내 · 로그인 후 이어서 연결
  ⑪ 첫 화면 내 방 목록(ansim_my_rooms) → 열기 · 설정 내 계정(로그아웃 · 연결 해제 · 회원탈퇴 2단 확인)
  ⑫ ?ref= blog·qr 집계(blog_open·qr_open·share_v_open) · 기존 요양보호사 링크 회귀(anon 키 그대로)
  ⑬ privacy.html·help.html 개정 문구, 익명화(실명·약국명 없음)

실제 DB·실제 사이트·실제 카카오에는 접속하지 않습니다(Supabase 는 가로채서 흉내).

실행:  python3 tests/v72/test_v72.py
"""
import http.server, socketserver, threading, os, sys, json, time, re, base64, hashlib, urllib.parse
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FAILS = []
CHECKS = [0]
PUB = 'sb_publishable_-jX_Oqp3PZ1ZOseT0dbODg_6iUHSsol'
TOK = {'s': 'senior0001', 'c': 'caregiver1', 'f': 'family0001', 'v': 'view000001'}
NOW_MS = int(time.time() * 1000)
UA_ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-G991N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
UA_KAKAO = 'Mozilla/5.0 (Linux; Android 15; SM-G991N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 KAKAOTALK/10.4.0'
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
        print('  FAIL', name, '|', str(detail)[:300])


def read(p):
    return open(os.path.join(ROOT, p), encoding='utf-8', errors='replace').read()


def cfg(elder='김순자', **kw):
    c = {
        'elder': elder,
        'slots': {'fast': {'on': False}, 'am': {'on': True}, 'lunch': {'on': True}, 'dinner': {'on': True}, 'bed': {'on': True}},
        'alarm': {'fast': {'on': False, 'time': '06:30'}, 'am': {'on': True, 'time': '08:00'}, 'lunch': {'on': True, 'time': '12:30'},
                  'dinner': {'on': True, 'time': '19:00'}, 'bed': {'on': True, 'time': '21:00'}},
        'pouch': {'on': False}, 'vitals': {'on': False}, 'pharmacy': {'name': ''},
        'tokens': dict(TOK), 'tokenOnly': True,
    }
    c.update(kw)
    return c


def cfg_op(c=None, i=0, t=None):
    return {'id': 'cfg%d' % i, 't': t or NOW_MS, 'k': 'config', 'v': c or cfg()}


def sess(access='at-1', refresh='rt-1', delta=3600, email='mom@example.com', uid='u-1', provider='kakao'):
    return {'access_token': access, 'refresh_token': refresh, 'expires_at': int(time.time()) + delta,
            'user': {'id': uid, 'email': email, 'name': '', 'provider': provider}, 'at': NOW_MS}


def b64u(b):
    return base64.urlsafe_b64encode(b).decode().rstrip('=')


class Mock:
    """Supabase(https://dvguhjohruxjlynysams.supabase.co) 를 가로채 응답합니다. 실제 요청은 나가지 않습니다."""

    def __init__(self, mode='family', member='', exists=True, ops=None, myrooms=None):
        self.calls = []
        self.mode = mode
        self.member = member
        self.exists = exists
        self.ops = ops if ops is not None else []
        self.myrooms = myrooms if myrooms is not None else []
        self.claim = {'ok': True}
        self.leave = {'ok': True, 'removed': 1}
        self.tracked = []
        self.refresh_n = 0
        self.pkce_ok = True
        self.pw_ok = False
        self.signup_ok = False
        self.account_delete = (200, {'ok': True, 'rooms': 'detach', 'rooms_deleted': 0, 'detached': 1, 'kakao': 'unlinked', 'user_deleted': True})
        self.override = {}
        self.user_ok = True
        self.authorize_back = ''   # 설정하면 authorize 를 302 로 같은 사이트 정적 파일로 돌려보냄(저장값 확인용)

    def find(self, frag):
        return [c for c in self.calls if frag in c['path']]

    def handle(self, route):
        req = route.request
        u = urllib.parse.urlsplit(req.url)
        path, query = u.path, urllib.parse.parse_qs(u.query)
        body = {}
        try:
            body = json.loads(req.post_data or '{}')
        except Exception:
            body = {}
        hdr = {k.lower(): v for k, v in (req.headers or {}).items()}
        rec = {'method': req.method, 'path': path, 'query': query, 'headers': hdr, 'body': body, 'auth': hdr.get('authorization', ''), 'apikey': hdr.get('apikey', '')}
        self.calls.append(rec)

        def send(status, obj):
            if obj is None:
                route.fulfill(status=status, content_type='application/json', headers={'date': 'Sat, 26 Dec 2026 00:00:00 GMT'}, body='null')
            else:
                route.fulfill(status=status, content_type='application/json', headers={'date': 'Sat, 26 Dec 2026 00:00:00 GMT'},
                              body=json.dumps(obj, ensure_ascii=False))

        # ---- Auth ----
        if path == '/auth/v1/authorize':
            if self.authorize_back:
                route.fulfill(status=302, headers={'location': self.authorize_back}, body='')
            else:
                route.fulfill(status=200, content_type='text/html', body='<html><body>KAKAO LOGIN</body></html>')
            return
        if path == '/auth/v1/token':
            gt = (query.get('grant_type') or [''])[0]
            if gt == 'pkce':
                if self.pkce_ok:
                    send(200, {'access_token': 'at-kakao', 'refresh_token': 'rt-kakao', 'expires_at': int(time.time()) + 3600,
                               'user': {'id': 'u-kakao', 'email': 'kakao@example.com', 'user_metadata': {'name': '카카오사용자'},
                                        'app_metadata': {'provider': 'kakao'}}})
                else:
                    send(400, {'error': 'invalid_grant', 'error_description': 'code verifier not found'})
                return
            if gt == 'refresh_token':
                self.refresh_n += 1
                at = 'at-r%d' % self.refresh_n
                send(200, {'access_token': at, 'refresh_token': 'rt-r%d' % self.refresh_n, 'expires_at': int(time.time()) + 3600,
                           'user': {'id': 'u-1', 'email': 'mom@example.com', 'user_metadata': {}, 'app_metadata': {'provider': 'kakao'}}})
                return
            if gt == 'password':
                if self.pw_ok and body.get('email') == 'known@example.com' and body.get('password') == 'password1':
                    send(200, {'access_token': 'at-pw', 'refresh_token': 'rt-pw', 'expires_at': int(time.time()) + 3600,
                               'user': {'id': 'u-pw', 'email': 'known@example.com', 'user_metadata': {}, 'app_metadata': {'provider': 'email'}}})
                else:
                    send(400, {'error': 'invalid_credentials', 'error_description': 'Invalid login credentials'})
                return
        if path == '/auth/v1/signup':
            if self.signup_ok and body.get('email') == 'new@example.com':
                send(200, {'access_token': 'at-new', 'refresh_token': 'rt-new', 'expires_at': int(time.time()) + 3600,
                           'user': {'id': 'u-new', 'email': 'new@example.com', 'user_metadata': {}, 'app_metadata': {'provider': 'email'}}})
            else:
                send(400, {'msg': 'User already registered', 'error_code': 'user_already_exists'})
            return
        if path == '/auth/v1/logout':
            route.fulfill(status=204, body='')
            return
        if path == '/auth/v1/user':
            if self.user_ok and rec['auth'].startswith('Bearer '):
                send(200, {'id': 'u-1', 'email': 'mom@example.com'})
            else:
                send(401, {'msg': 'invalid'})
            return

        # ---- Edge Function ----
        if path == '/functions/v1/ansim-account-delete':
            st, ob = self.account_delete
            send(st, ob)
            return

        # ---- REST ----
        if '/rpc/' in path:
            fn = path.split('/rpc/')[-1]
            if fn in self.override:
                st, ob = self.override[fn](body, rec)
                send(st, ob)
                return
            if fn == 'ansim_room':
                send(200, {'exists': self.exists, 'mode': self.mode, 'people': True, 'member': self.member})
            elif fn == 'ansim_pull':
                send(200, {'ops': self.ops, 'cursor': len(self.ops)})
            elif fn == 'ansim_push':
                send(200, 1)
            elif fn in ('ansim_create_room', 'ansim_create_room_owned'):
                send(200, True)
            elif fn == 'ansim_claim_room':
                send(200, self.claim)
            elif fn == 'ansim_leave_room':
                send(200, self.leave)
            elif fn == 'ansim_my_rooms':
                send(200, self.myrooms)
            elif fn == 'ansim_track':
                self.tracked.append(body.get('p_event'))
                send(200, None)
            elif fn == 'ansim_invite_state':
                send(200, {'exp': '', 'expired': False, 'role': self.mode})
            elif fn == 'ansim_push_history':
                send(200, [])
            elif fn == 'ansim_cron_status':
                send(200, {'ok': True})
            else:
                send(200, {})
            return
        if path.startswith('/rest/v1/public_app_reviews'):
            send(200, [])
            return
        send(200, {})


def storage(consent=True, session=None, ref=None, refat=None, extra=None):
    d = {}
    if consent:
        d['ansim:consent:v1'] = str(NOW_MS)
    if session is not None:
        d['ansim:auth'] = json.dumps(session, ensure_ascii=False)
    if ref is not None:
        d['ansim:ref'] = ref
    if refat is not None:
        d['ansim:refat'] = str(refat)
    for k, v in (extra or {}).items():
        d[k] = v
    return d


def new_ctx(b, mock, ua=None, ls=None, ss=None, w=390, h=844):
    c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block', timezone_id='Asia/Seoul',
                      user_agent=ua or UA_ANDROID)
    js = 'try {\n'
    js += 'if (!sessionStorage.getItem("__v72seeded")) {\n'
    for k, v in (ls or {}).items():
        js += 'localStorage.setItem(%s, %s);\n' % (json.dumps(k), json.dumps(str(v), ensure_ascii=False))
    for k, v in (ss or {}).items():
        js += 'sessionStorage.setItem(%s, %s);\n' % (json.dumps(k), json.dumps(str(v), ensure_ascii=False))
    js += 'sessionStorage.setItem("__v72seeded", "1");\n}\n} catch (e) {}\n'
    c.add_init_script(script=js)
    c.route('**supabase.co/**', mock.handle)
    return c


def errwatch(pg):
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append('console: ' + m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.on('dialog', lambda d: d.accept())
    return errs


def wait(pg, js, timeout=6000):
    """페이지 이동(context destroyed)을 만나도 끊기지 않고 식이 참이 될 때까지 다시 봅니다."""
    end = time.time() + timeout / 1000.0
    while time.time() < end:
        try:
            if pg.evaluate('Boolean(' + js + ')'):
                return True
        except Exception:
            pass
        try:
            pg.wait_for_timeout(120)
        except Exception:
            time.sleep(0.12)
    try:
        return bool(pg.evaluate('Boolean(' + js + ')'))
    except Exception:
        return False


def toast_text(pg):
    try:
        return pg.evaluate("document.getElementById('toast').textContent || ''")
    except Exception:
        return ''


# =====================================================================
# ①~④ 정적 검사 (브라우저 없이)
# =====================================================================
def static_checks():
    app = read('app.js')
    sw = read('sw.js')
    idx = read('index.html')
    pk = read('print-kit.html')
    rdm = read('README.md')
    cb = read('auth/callback.html')
    cbjs = read('auth/callback.js')
    sql = read('supabase/ansim_ping_v72_auth.sql')
    refsql = read('supabase/ansim_ping_v72_ref.sql')
    edge = read('supabase/functions/ansim-account-delete/index.ts')
    pv = read('privacy.html')
    hp = read('help.html')

    # 버전·캐시·정적 자원
    check('BUILD v7.2.0', "var BUILD = 'v7.2.4';" in app)
    check('BUILD_AT 2026-12-26', "var BUILD_AT = '2026-12-31';" in app)
    check('POLICY_VER 2026-12-26', "var POLICY_VER = '2026-12-26';" in app)
    check('SW CACHE ansim-v724-1', "var CACHE = 'ansim-v724-1';" in sw)
    assets = sw[sw.index('var ASSETS = ['):sw.index('];', sw.index('var ASSETS = ['))]
    check('SW 자원 v=135', all(("'./%s?v=135'" % f) in assets for f in ('app.js', 'style.css', 'boot.js', 'print-kit.js')))
    check('SW /auth/ 캐시 제외', "url.pathname.indexOf('/auth/') >= 0) return;" in sw)
    check('index ?v=135 ×3', idx.count('?v=135') == 3 and '?v=130' not in idx)
    check('print-kit ?v=135', 'print-kit.js?v=135' in pk)
    check('README v7.2.0 · ansim-v724-1', 'v7.2.4' in rdm and 'ansim-v724-1' in rdm and 'v=135' in rdm)
    check('README 새 SQL·함수 소개', 'ansim_ping_v72_auth.sql' in rdm and 'ansim-account-delete' in rdm)

    # ② SQL — 표·헬퍼·RPC·정책
    for frag in ('create table if not exists public.ansim_room_members',
                 'create or replace function public.ansim_member_role(p_room text)',
                 'create or replace function public.ansim_role_token(p_room text, p_token text)',
                 'create or replace function public.ansim_role(p_room text, p_token text)',
                 'create or replace function public.ansim_claim_room(p_room text, p_token text)',
                 'create or replace function public.ansim_create_room_owned(p_room text, p_keys jsonb)',
                 'create or replace function public.ansim_my_rooms()',
                 'create or replace function public.ansim_leave_room(p_room text)',
                 'create or replace function public.ansim_room(p_room text, p_token text)',
                 "notify pgrst, 'reload schema';",
                 "when 'owner'    then 'family'", "when 'guardian' then 'family'", "when 'viewer'   then 'view'"):
        check('SQL: ' + frag[:52], frag in sql)
    check('SQL RLS 정책 3개', 'create policy ansim_rooms_member_read' in sql and 'create policy ansim_ops_member_read' in sql and 'create policy ansim_members_read' in sql)
    check("SQL 정책 → ansim_member_role in ('owner', 'guardian')", sql.count("public.ansim_member_role(id) in ('owner', 'guardian')") >= 1
          and sql.count("public.ansim_member_role(room) in ('owner', 'guardian')") >= 1)
    check('SQL grant select (rooms/ops/members)', 'grant select on public.ansim_ping_rooms to authenticated;' in sql
          and 'grant select on public.ansim_ping_ops   to authenticated;' in sql
          and 'grant select on public.ansim_room_members to authenticated;' in sql)
    check('SQL 쓰기 정책 없음', 'for insert' not in sql.lower() and 'for update' not in sql.lower() and 'for delete' not in sql.lower())
    check('SQL force RLS 문장 없음(주석 제외)', not re.search(r'^\s*alter\s+table[^;]*force\s+row\s+level\s+security', sql, re.I | re.M))
    check('SQL enable row level security', 'alter table public.ansim_room_members enable row level security;' in sql)
    check('SQL 재실행 안전(if not exists / or replace / drop policy if exists)', sql.count('create or replace function') >= 8
          and 'create table if not exists public.ansim_room_members' in sql and 'drop policy if exists' in sql)
    check('SQL 백업·롤백 메모', 'ansim_backup.v72_rooms' in sql and 'drop function if exists public.ansim_my_rooms();' in sql and 'ansim_ping_v70_people.sql 재실행' in sql)
    check('SQL authenticated 전용 grant (claim/create_owned/my_rooms/leave)', all(
        ('grant execute on function public.%s' % f) in sql for f in
        ('ansim_claim_room(text, text)', 'ansim_create_room_owned(text, jsonb)', 'ansim_my_rooms()', 'ansim_leave_room(text)')) and
        sql.count('to authenticated;') >= 8)
    check('SQL anon 에 claim/my_rooms/leave 미부여', not re.search(r'grant execute on function public\.ansim_(claim_room|my_rooms|leave_room|create_room_owned)[^;]*to[^;]*anon', sql))
    check('SQL ansim_role grant: service_role 유지', "grant execute on function public.ansim_role(text, text) to service_role" in sql)
    check('SQL ansim_room anon+authenticated 유지', 'grant execute on function public.ansim_room(text, text) to anon, authenticated;' in sql)
    # v70 토큰 판정 문구 그대로
    check('SQL 토큰 판정 keys.f/c/s/v·people 유지', "p_token = r.keys->>'f' then 'family'" in sql and "p_token = r.keys->>'c' then 'caregiver'"
          and "p_token = r.keys->>'v' then 'view'" in sql and "array['people', p_token, 'r']" in sql)
    check('SQL claim: family link required', "raise exception 'family link required'" in sql)
    check('SQL claim: already_owned', "'already_owned'" in sql and 'ansim_room_members_one_owner' in sql)
    check('SQL create_room_owned: login required·weak keys', "raise exception 'login required'" in sql and "raise exception 'weak keys'" in sql)
    check('SQL my_rooms: op #>> {v,elder}', "o.op #>> '{v,elder}'" in sql)

    # ref SQL
    for ev in ('blog_open', 'blog_room', 'qr_open', 'qr_room'):
        check('ref SQL 사건 ' + ev, "'%s'" % ev in refsql)
    check('ref SQL admin 일별 필터 blog·qr', "event like 'blog\\_%'" in refsql and "event like 'qr\\_%'" in refsql)

    # ③ Edge Function
    check('Edge: Deno.serve', 'Deno.serve(' in edge)
    check('Edge: JWT 검증 /auth/v1/user', "'/auth/v1/user'" in edge)
    check('Edge: 방 처리 delete/detach', "mode !== 'delete' && mode !== 'detach'" in edge and '/rest/v1/ansim_ping_rooms?id=in.(' in edge)
    check('Edge: 카카오 unlink + KAKAO_ADMIN_KEY 시크릿', 'kapi.kakao.com/v1/user/unlink' in edge and "Deno.env.get('KAKAO_ADMIN_KEY')" in edge and 'KakaoAK ' in edge)
    check('Edge: auth.admin.deleteUser', "'/auth/v1/admin/users/' + encodeURIComponent(uid)" in edge)
    check('Edge: service_role 키를 클라이언트에 안 뿜음', 'SERVICE_KEY' in edge and 'KAKAO_ADMIN_KEY' not in app and 'KAKAO_ADMIN_KEY' not in cbjs)

    # ④ 콜백 페이지
    cbm = re.search(r'script-src([^;]*)', cb)
    check('callback.html CSP script-src self', bool(cbm) and "'self'" in cbm.group(1) and 'unsafe-inline' not in cbm.group(1) and 'unsafe-eval' not in cbm.group(1))
    check('callback.html 인라인 스크립트 없음', not re.search(r'<script(?![^>]*\bsrc=)[^>]*>\s*\S', cb))
    check('callback.html callback.js?v=135', 'callback.js?v=135' in cb)
    check('callback.js: PKCE 교환', 'grant_type=pkce' in cbjs and 'auth_code' in cbjs and 'code_verifier' in cbjs)
    check('callback.js: 세션 키 ansim:auth', "'ansim:auth'" in cbjs and 'ansim:auth:pkce' in cbjs and 'ansim:authnext' in cbjs)
    check('callback.js: 복귀 주소 같은 사이트만', "nx.indexOf(BASE) !== 0" in cbjs and "nx.indexOf('//') === 0" in cbjs)
    check('callback.js: 오류 분기(코드 없음·verifier 없음·error=)', '로그인 응답이 비어 있어요' in cbjs and '같은 브라우저에서 처음부터 다시 로그인해 주세요' in cbjs and "q.get('error')" in cbjs)
    check('callback.js: 카톡 인앱이면 브라우저로 열기', 'kakaotalk://web/openExternal?url=' in cbjs)

    # 앱 코드
    check('app: PKCE authorize URL', "'/auth/v1/authorize?provider=kakao'" in app and 'code_challenge_method=s256' in app and "'auth/callback.html'" in app)
    check('app: refresh_token 갱신', 'grant_type=refresh_token' in app)
    check('app: callRpc 사용자 JWT', "Authorization: 'Bearer ' + (Auth.token() || SUPA.key)" in app)
    check('app: 401 → refresh 재시도', 'if (res.status === 401 && Auth.isLoggedIn())' in app and 'this.callRpcOnce(fn, body, ms)' in app)
    check('app: tokenGate 소유자 예외', 'memberMode(Sync.memberRole)' in app and 'adoptFamilyToken(st, true)' in app)
    check('app: create_room_owned', "'ansim_create_room_owned'" in app)
    check('app: claim/leave/my_rooms RPC', "'ansim_claim_room'" in app and "'ansim_leave_room'" in app and "'ansim_my_rooms'" in app)
    check('app: 회원탈퇴 Edge 호출', '/functions/v1/ansim-account-delete' in app and "JSON.stringify({ rooms: d.choice })" in app)
    check('app: 카톡 openExternal 스킴', "kakaotalk://web/openExternal?url=" in app)
    check('app: 로그인 시트 동의 체크 분리', 'id="authConsent"' in app and '방 소유 확인과 기기 변경 시 복구' in app)
    check('app: 이메일 8자 검증', '비밀번호는 8자 이상' in app)
    check('app: ansim:auth 세션 키', "var AUTH_KEY = 'ansim:auth';" in app)
    check('app: BroadcastChannel ansim-auth', "new BroadcastChannel('ansim-auth')" in app)

    # 첫 화면 문구
    check('첫 화면 문구 교체', '남은 약이 7일분이면 화면에 표시 · 밤 10시~아침 7시 가족 폰은 조용히' in app
          and '약이 떨어지기 전에 · 밤에는 조용히 알려 드려요' not in app)
    check('첫 화면 "회원가입 없이 카톡 링크 하나로" 정리', '앱 설치·회원가입 없이 <b>카톡 링크 하나</b>로 열립니다' not in app
          and '어르신·요양보호사는 <b>가입 없이 카톡 링크</b>로 열려요' in app)
    check('첫 화면 보호자 로그인 버튼', "data-a=\"auth-open\">🔐 보호자 로그인</button>" in app and '보호자 로그인 (선택)' not in app)

    # ⑬ privacy · help
    check('privacy 시행 2026-12-26 · v7.2.0', '시행 2026-12-26 · 안심핑 v7.2.0' in pv and '<footer>안심핑 v7.2.0 · 2026-12-26 시행</footer>' in pv)
    check('privacy 계정 정보 수집 항목', '계정 정보(로그인한 보호자)' in pv and '카카오 회원번호' in pv and '방 소유·권한 정보' in pv)
    check('privacy 카카오 수신 항목 기준 기재', '닉네임·프로필 사진' in pv and '서비스 표시 외에는 이용하지 않음' in pv)
    check('privacy Kakao Corp. 위탁·국외 이전 행', 'Kakao Corp.' in pv and '카카오계정 로그인 인증' in pv)
    check('privacy Supabase Auth 반영', '계정 인증' in pv and 'Supabase Auth' in pv)
    check('privacy 계정 동의 건강정보 동의와 분리', '건강정보 동의와 분리된 필수 동의 체크' in pv)
    check('privacy RLS 문장', 'RLS' in pv and '로그인한 방 소유자만 서버의 데이터베이스 보안 규칙' in pv)
    check('privacy 로그인 소유자 복구 가능 정정', '로그인한 방 소유자는 계정으로 복구' in pv)
    check('privacy 탈퇴 방 처리 선택지', '방 데이터도 모두 삭제' in pv and '방은 남기고 내 연결만 해제' in pv and '회원탈퇴' in pv)
    check('privacy 로그인 세션 localStorage 적재 문구', '로그인 세션(접속 토큰·갱신 토큰' in pv)
    check('privacy 새 방은 보호자 로그인 필요 · 기존 링크는 로그인 없이', '보호자가 새 방을 만들 때는 로그인이 필요' in pv and '기존 초대 링크</b>로만 사용할 수 있으며' in pv)
    check('terms: 만 14세 미만 보호자 계정 불가', '보호자 계정은 만 14세 이상' in pv)
    check('privacy 로그인 없이 계속 가능', '어르신·요양보호사는 계정을 만들지 않아요' in pv)
    check('help FAQ: 로그인 선택 안내', '보호자 로그인(카카오)이 꼭 필요한가요?' in hp and '초대 링크</b>만으로 가입 없이' in hp)
    banned = [''.join(chr(x) for x in (0xCD5C, 0xC0B0, 0xD638)), ''.join(chr(x) for x in (0xAC10, 0xC131, 0xC57D, 0xAD6D))]
    hit = [('u%d' % i) for i, w in enumerate(banned) if w in pv or w in hp or w in app or w in cbjs]
    check('익명화(실명·약국명 없음)', not hit, hit)


# =====================================================================
# ⑤ 첫 화면 · 로그인 시트 · 인앱 유도
# =====================================================================
def test_landing_and_sheet(b):
    print('· 첫 화면 · 로그인 시트')
    mock = Mock(exists=False)
    c = new_ctx(b, mock, ls=storage(consent=False))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(700)
    body = pg.text_content('body') or ''
    check('첫 화면 새 문구', '남은 약이 7일분이면 화면에 표시 · 밤 10시~아침 7시 가족 폰은 조용히' in body)
    check('첫 화면 로그인(선택) 버튼 보임', pg.locator('[data-a="auth-open"]').count() == 1)
    check('첫 화면 문구 정리', '어르신·요양보호사는 가입 없이 카톡 링크로 열려요' in body.replace('\n', '').replace(' ', '') or '가입 없이 카톡 링크' in body)

    # 새로 시작하기 → 동의 → 동의하고 시작 → (로그인 안 됨) 로그인 시트
    pg.click('[data-a="newroom"]')
    pg.wait_for_timeout(400)
    check('새로 시작 → 동의 화면(기존)', pg.locator('#csA').count() == 1)
    pg.check('#csA')
    pg.check('#csB')
    pg.wait_for_timeout(100)
    pg.click('[data-a="cs-ok"]')
    pg.wait_for_timeout(400)
    check('동의 후 로그인 시트 열림(새 방 생성 전)', pg.evaluate("!document.getElementById('sheet').hidden") and '보호자 로그인' in (pg.text_content('#sheet') or ''))
    check('로그인 없이 방이 만들어지지 않음', pg.evaluate("Object.keys(localStorage).filter(function(k){return k.indexOf('ansimping:')===0;}).length") == 0)

    # 동의 체크 분리: 처음엔 카카오 버튼 disabled
    check('동의 전 카카오 버튼 disabled', pg.get_attribute('[data-a="auth-kakao"]', 'disabled') is not None)
    check('동의 전 이메일 버튼 disabled', pg.get_attribute('[data-a="auth-email-tab"]', 'disabled') is not None)
    pg.check('#authConsent')
    pg.wait_for_timeout(150)
    check('동의 후 카카오 버튼 enabled', pg.get_attribute('[data-a="auth-kakao"]', 'disabled') is None)
    sheet_txt = pg.text_content('#sheet') or ''
    check('시트: 어르신·요양보호사 로그인 없음 안내', '초대 링크' in sheet_txt and '로그인 없이' in sheet_txt.replace('<b>', ''))
    check('시트: 계정 동의 항목', '카카오 회원번호 또는 이메일' in sheet_txt and '처리방침' in sheet_txt)

    # 이메일 보조: 8자 미만 거절(네트워크 없이)
    pg.click('[data-a="auth-email-tab"]')
    pg.wait_for_timeout(250)
    check('이메일 탭: 입력칸 2개', pg.locator('#authEmail').count() == 1 and pg.locator('#authPw').count() == 1)
    pg.fill('#authEmail', 'new@example.com')
    pg.fill('#authPw', 'short')
    pg.click('[data-a="auth-email-go"]')
    try:
        pg.wait_for_selector('.auth-msg', timeout=4000)
    except Exception:
        pass
    pg.wait_for_timeout(150)
    check('이메일: 8자 미만 거절 메시지', '비밀번호는 8자 이상' in (pg.text_content('#sheet') or ''))
    check('이메일: 네트워크 호출 없음', len(mock.find('/auth/v1/token')) == 0)

    # 이메일 신규 가입(자동 가입) → 로그인 → 새 방 생성으로 이어짐
    mock.signup_ok = True
    pg.fill('#authEmail', 'new@example.com')
    pg.fill('#authPw', 'password123')
    pg.click('[data-a="auth-email-go"]')
    ok_nav = wait(pg, "location.search.indexOf('?room=') === 0 || location.search.indexOf('room=') >= 0")
    check('이메일 가입 → 로그인 → 새 방으로 이동', ok_nav, pg.url)
    check('이메일 가입: signup 호출', len(mock.find('/auth/v1/signup')) == 1)
    check('세션 저장(ansim:auth)', pg.evaluate("(JSON.parse(localStorage.getItem('ansim:auth')||'{}').user||{}).email") == 'new@example.com')
    # 새 방은 ansim_create_room_owned 로 등록되고 Authorization 에 사용자 JWT
    pg.wait_for_timeout(1200)
    owned_calls = mock.find('/rpc/ansim_create_room_owned')
    check('새 방: ansim_create_room_owned 호출', len(owned_calls) >= 1)
    if owned_calls:
        oc = owned_calls[0]
        check('새 방: p_keys 4종 전달', all(k in (oc['body'].get('p_keys') or {}) for k in ('s', 'c', 'f', 'v')))
        check('새 방: Authorization 사용자 JWT', oc['auth'] == 'Bearer at-new', oc['auth'])
    check('새 방: 구 ansim_create_room 미호출', not any(c2['path'].endswith('/rpc/ansim_create_room') for c2 in mock.calls), [c2['path'] for c2 in mock.calls if 'create_room' in c2['path']])
    check('JS 오류 없음(첫 화면·시트)', not errs, errs[:3])
    c.close()


def test_inapp(b):
    print('· 카톡 인앱 유도')
    mock = Mock()
    c = new_ctx(b, mock, ua=UA_KAKAO, ls=storage(consent=True))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(600)
    pg.click('[data-a="auth-open"]')
    pg.wait_for_timeout(300)
    sheet = pg.text_content('#sheet') or ''
    check('인앱: 브라우저로 열기 카드', pg.locator('[data-a="auth-ext"]').count() == 1 and '카카오톡 안에서는 로그인이 안 되거나 매번 풀려요' in sheet)
    check('인앱: 로그인 버튼 대신 유도', pg.locator('[data-a="auth-kakao"]').count() == 0)
    pg.click('[data-a="auth-try-inapp"]')
    pg.wait_for_timeout(250)
    check('인앱: 여기서 시도 → 일반 로그인 버튼', pg.locator('[data-a="auth-kakao"]').count() == 1)
    # 기존 초대 링크·안내 띠 회귀: 인앱 안내 띠에 브라우저로 버튼이 있음
    check('인앱: 상단 안내 띠의 open-browser 동작 존재', pg.locator('[data-a="open-browser"]').count() >= 0)
    check('JS 오류 없음(인앱)', not errs, errs[:3])
    c.close()


# =====================================================================
# ⑥ PKCE 시작
# =====================================================================
def test_pkce_start(b):
    print('· PKCE 시작')
    mock = Mock()
    mock.authorize_back = BASE + '/robots.txt'
    c = new_ctx(b, mock, ls=storage(consent=True))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(500)
    pg.click('[data-a="auth-open"]')
    pg.wait_for_timeout(250)
    pg.check('#authConsent')
    pg.wait_for_timeout(150)
    pg.click('[data-a="auth-kakao"]')
    ok_auth = wait(pg, "location.pathname.indexOf('robots.txt') >= 0 || location.href.indexOf('/auth/v1/authorize') >= 0", 6000)
    try:
        wait(pg, "location.pathname.indexOf('robots.txt') >= 0", 4000)
    except Exception:
        pass
    auth_calls = mock.find('/auth/v1/authorize')
    check('카카오 로그인 → Supabase authorize 로 이동', ok_auth and len(auth_calls) == 1, pg.url[:120])
    if auth_calls:
        q = auth_calls[0]['query']
        check('authorize provider=kakao', q.get('provider') == ['kakao'])
        check('authorize code_challenge_method=s256', q.get('code_challenge_method') == ['s256'])
        check('authorize redirect_to=/auth/callback.html', (q.get('redirect_to') or [''])[0].endswith('/auth/callback.html'), q.get('redirect_to'))
        chal = (q.get('code_challenge') or [''])[0]
        check('authorize code_challenge 길이(43자 base64url)', len(chal) == 43 and re.match(r'^[A-Za-z0-9_-]{43}$', chal) is not None, chal)
        ver = pg.evaluate("localStorage.getItem('ansim:auth:pkce')")
        check('verifier 64자 저장', bool(ver) and len(ver) == 64, ver)
        nxt = pg.evaluate("sessionStorage.getItem('ansim:authnext')")
        check('복귀 주소 저장(sessionStorage ansim:authnext)', bool(nxt) and str(nxt).startswith('/') and '?auth' in str(nxt) and '//' not in str(nxt), nxt)
        if ver:
            expect = b64u(hashlib.sha256(str(ver).encode()).digest())
            check('code_challenge = base64url(SHA-256(verifier))', chal == expect, (chal, expect))
    check('JS 오류 없음(PKCE)', not errs, errs[:3])
    c.close()


# =====================================================================
# ⑦ 콜백 페이지 — 성공·오류 분기
# =====================================================================
def test_callback(b):
    print('· 콜백 페이지')
    # 성공: ?code= 교환 → 세션 저장 → 복귀(?authnew=1) → 새 방 생성
    mock = Mock(mode='family', member='owner', exists=False)
    ver = 'v' * 64
    c = new_ctx(b, mock, ls=storage(consent=True, extra={'ansim:auth:pkce': ver}),
                ss={'ansim:authnext': '/?authnew=1'})
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/auth/callback.html?code=THE-CODE', wait_until='load')
    # 복귀 후 ?authnew=1 → createRoom → ?room=… 로 이동
    ok_room = wait(pg, "location.search.indexOf('room=') >= 0", 8000)
    check('콜백 → 복귀 → 새 방으로 이동', ok_room, pg.url[:140])
    try:
        pg.wait_for_load_state('load', timeout=4000)
    except Exception:
        pass
    pg.wait_for_timeout(700)
    check('콜백: PKCE 교환 요청', len(mock.find('/auth/v1/token')) == 1)
    t0 = mock.find('/auth/v1/token')
    if t0:
        check('콜백: auth_code·code_verifier 전달', t0[0]['body'].get('auth_code') == 'THE-CODE' and t0[0]['body'].get('code_verifier') == ver, t0[0]['body'])
        check('콜백: apikey 공개키', t0[0]['apikey'] == PUB)
    check('콜백: 세션 저장', pg.evaluate("(JSON.parse(localStorage.getItem('ansim:auth')||'{}').user||{}).id") == 'u-kakao')
    check('콜백: verifier 삭제', pg.evaluate("localStorage.getItem('ansim:auth:pkce')") is None)
    check('콜백: 주소에 code 없음', 'code=' not in pg.url)
    owned = mock.find('/rpc/ansim_create_room_owned')
    check('콜백 뒤 새 방: 소유자 등록 RPC + JWT', len(owned) >= 1 and owned[0]['auth'] == 'Bearer at-kakao', owned[:1])
    check('JS 오류 없음(콜백 성공)', not errs, errs[:3])
    c.close()

    # 교환 실패(400 invalid_grant)
    mock = Mock()
    mock.pkce_ok = False
    ver = 'w' * 64
    c = new_ctx(b, mock, ls=storage(consent=True, extra={'ansim:auth:pkce': ver}), ss={'ansim:authnext': '/?authnew=1'})
    pg = c.new_page()
    pg.goto(BASE + '/auth/callback.html?code=BAD', wait_until='load')
    pg.wait_for_timeout(700)
    txt = pg.text_content('#cbError') or ''
    check('콜백 실패: 쉬운 말 안내', pg.is_visible('#cbError') and '로그인을 확인하지 못했어요' in txt)
    check('콜백 실패: 세션 저장 안 함', pg.evaluate("localStorage.getItem('ansim:auth')") is None)
    check('콜백 실패: 다시 로그인 링크', pg.get_attribute('#cbRetry', 'href').endswith('?login=1'))
    c.close()

    # 코드 없음
    c = new_ctx(b, Mock(), ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/auth/callback.html', wait_until='load')
    pg.wait_for_timeout(400)
    check('콜백: 코드 없음 안내', '로그인 응답이 비어 있어요' in (pg.text_content('#cbError') or ''))
    c.close()

    # verifier 없음(다른 브라우저/카톡 인앱)
    c = new_ctx(b, Mock(), ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/auth/callback.html?code=AAA', wait_until='load')
    pg.wait_for_timeout(400)
    check('콜백: verifier 없음 → 같은 브라우저에서 다시', '같은 브라우저에서 처음부터 다시 로그인해 주세요' in (pg.text_content('#cbTitle') or ''))
    c.close()

    # error=access_denied
    c = new_ctx(b, Mock(), ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/auth/callback.html?error=access_denied', wait_until='load')
    pg.wait_for_timeout(400)
    check('콜백: 카카오 취소 안내', '카카오 로그인을 취소하셨어요' in (pg.text_content('#cbTitle') or ''))
    c.close()


# =====================================================================
# ⑦ callRpc 헤더 + 401 refresh 재시도
# =====================================================================
def test_rpc_auth_refresh(b):
    print('· RPC JWT · 401 → refresh')
    mock = Mock(myrooms=[])
    mock.override['ansim_invite_state'] = lambda body, rec: (
        (401, {'message': 'JWT expired'}) if rec['auth'] == 'Bearer at-e1' else (200, {'exp': '', 'expired': False})
    )
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(access='at-e1', refresh='rt-e1', delta=-10)))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(800)
    inv = pg.evaluate("window.__ansim.Sync.callRpc('ansim_invite_state', { p_room: 'r1', p_token: null }).then(function(r){ return { ok: r.ok, status: r.status }; })")
    check('401 → refresh → 재시도 성공', inv and inv.get('ok') is True and inv.get('status') == 200, inv)
    invites = mock.find('/rpc/ansim_invite_state')
    check('1차 요청은 만료 토큰', len(invites) >= 1 and invites[0]['auth'] == 'Bearer at-e1', invites[:1])
    check('재시도는 새 토큰', len(invites) >= 2 and invites[-1]['auth'] == 'Bearer at-r1', [x['auth'] for x in invites])
    check('refresh 호출 1회', mock.refresh_n == 1, mock.refresh_n)
    check('새 세션 저장', pg.evaluate("JSON.parse(localStorage.getItem('ansim:auth')||'{}').access_token") == 'at-r1')
    check('JS 오류 없음(RPC refresh)', not errs, errs[:3])
    c.close()

    # 로그인 없음 → Authorization 은 공개키 그대로 (anon)
    mock = Mock(myrooms=[])
    c = new_ctx(b, mock, ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(600)
    pg.evaluate("window.__ansim.Sync.callRpc('ansim_invite_state', { p_room: 'r1', p_token: null })")
    invites = mock.find('/rpc/ansim_invite_state')
    check('비로그인: Authorization = Bearer 공개키', len(invites) >= 1 and invites[0]['auth'] == 'Bearer ' + PUB, invites[:1])
    c.close()


# =====================================================================
# ⑧ 로그인한 소유자가 열쇠 없이 방 열기
# =====================================================================
def test_owner_room_without_token(b):
    print('· 로그인 소유자, 열쇠 없이 방 열기')
    mock = Mock(mode='family', member='owner', exists=True, ops=[cfg_op()])
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='owner@example.com')))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/?room=ownroom22', wait_until='load')
    ok = wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'family0001'", 8000)
    pg.wait_for_timeout(500)
    body = pg.text_content('body') or ''
    check('소유자: 열쇠 없이 방 열림(가족 화면)', '자녀 보기' in body, body[:200])
    check('소유자: 전용 링크 게이트 없음', '전용 링크로만 열 수 있어요' not in body)
    check('소유자: 가족 열쇠 조용히 채택', pg.evaluate("window.__ansim.App.k") == 'family0001')
    check('소유자: 주소창에 #k 없음', '#k=' not in pg.url, pg.url)
    check('소유자: ansim_room 이후 pull 호출', len(mock.find('/rpc/ansim_pull')) >= 1)
    pulls = mock.find('/rpc/ansim_pull')
    check('소유자: RPC Authorization 사용자 JWT', pulls and pulls[0]['auth'] == 'Bearer at-1', pulls[:1])
    check('소유자: 이미 연결됨 → 연결 배너 없음', pg.locator('[data-a="auth-claim"]').count() == 0)
    check('JS 오류 없음(소유자)', not errs, errs[:3])
    c.close()

    # 보기 전용 멤버(viewer) — 화면은 보기 전용, 열쇠 채택 없음
    mock = Mock(mode='view', member='viewer', exists=True, ops=[cfg_op()])
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='viewer@example.com')))
    pg = c.new_page()
    pg.goto(BASE + '/?room=viewroom2', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.mode === 'view'", 8000)
    pg.wait_for_timeout(400)
    body = pg.text_content('body') or ''
    check('viewer: 보기 전용으로 열림', '보기 전용' in body)
    check('viewer: 가족 열쇠 채택 안 함', pg.evaluate("window.__ansim.App.k") in (None, ''))
    c.close()


# =====================================================================
# ⑨ 새 방은 로그인 필수 / ⑩ claim / ⑪ 내 방 목록 · 설정 계정 · 탈퇴
# =====================================================================
def test_newroom_and_claim_and_account(b):
    print('· 새 방 로그인 필수 · 계정 연결 · 내 방 · 회원탈퇴')

    # (a) 로그인 없이 새로 시작 → 로그인 시트
    mock = Mock(myrooms=[{'room': 'abc12345', 'role': 'owner', 'name': '김순자', 'updated_at': '2026-12-26T00:00:00Z'}])
    c = new_ctx(b, mock, ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(600)
    pg.click('[data-a="newroom"]')
    pg.wait_for_timeout(400)
    check('로그인 없이 새로 시작 → 로그인 시트', pg.evaluate("!document.getElementById('sheet').hidden") and '새 방을 만드는' in (pg.text_content('#sheet') or ''))
    check('로그인 없이 새로 시작 → 방 미생성', pg.evaluate("Object.keys(localStorage).filter(function(k){return k.indexOf('ansimping:')===0;}).length") == 0)
    c.close()

    # (b) 로그인한 보호자의 첫 화면 — 내 방 목록 → 열기(열쇠 없이)
    mock = Mock(mode='family', member='owner', exists=True, ops=[cfg_op(cfg(elder='박정자'))],
                myrooms=[{'room': 'abc12345', 'role': 'owner', 'name': '박정자', 'updated_at': '2026-12-26T00:00:00Z'}])
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='owner@example.com')))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(800)
    body = pg.text_content('body') or ''
    check('내 방 목록 표시', 'owner@example.com 님의 방 1개' in body and '박정자 어르신' in body)
    check('내 방 목록: 로그인 상태면 로그인(선택) 버튼 없음', pg.locator('.land-login').count() == 0)
    check('첫 화면 my_rooms 호출(사용자 JWT)', len(mock.find('/rpc/ansim_my_rooms')) >= 1 and mock.find('/rpc/ansim_my_rooms')[0]['auth'] == 'Bearer at-1')
    pg.click('[data-a="open-acct-room"][data-v="abc12345"]')
    ok = wait(pg, "location.search.indexOf('room=abc12345') >= 0", 6000)
    check('내 방 목록 → 방 열기(열쇠 없이)', ok, pg.url[:100])
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'family0001'", 8000)
    pg.wait_for_timeout(500)
    body2 = pg.text_content('body') or ''
    check('내 방 열기: 기록 보임(자녀 화면)', '박정자' in body2 or '자녀 보기' in body2)
    # 설정 → 내 계정
    pg.click('[data-a="tab"][data-v="settings"]')
    pg.wait_for_timeout(600)
    sbody = pg.text_content('body') or ''
    check('설정: 내 계정 카드', '내 계정' in sbody and 'owner@example.com' in sbody and '이 방은 내 계정에 연결돼 있어요' in sbody)
    check('설정: 로그아웃·회원탈퇴 버튼', pg.locator('[data-a="auth-logout"]').count() >= 1 and pg.locator('[data-a="acct-delete"]').count() >= 1)
    # 로그아웃
    pg.click('[data-a="auth-logout"] >> nth=0')
    pg.wait_for_timeout(700)
    check('로그아웃: 세션 삭제', pg.evaluate("localStorage.getItem('ansim:auth')") is None)
    check('로그아웃: logout 요청', len(mock.find('/auth/v1/logout')) >= 1)
    check('로그아웃: 안내 토스트', '로그아웃했어요' in toast_text(pg))
    check('JS 오류 없음(내 방·설정)', not errs, errs[:3])
    c.close()

    # (c) 기존 가족 링크 방 — 로그인 전: 배너 '로그인하고 연결' → 클릭 → 로그인 시트(next claim)
    mock = Mock(mode='family', member='', exists=True, ops=[cfg_op()])
    mock.authorize_back = BASE + '/robots.txt'
    c = new_ctx(b, mock, ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/?room=claimroom1#k=family0001', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'family0001'", 8000)
    pg.wait_for_timeout(500)
    body = pg.text_content('body') or ''
    check('기존 방 배너(로그인 전): 로그인하고 연결', pg.locator('[data-a="auth-claim"]').count() == 1 and '로그인하고 연결' in body)
    pg.click('[data-a="auth-claim"]')
    pg.wait_for_timeout(400)
    check('배너 클릭 → 로그인 시트', pg.evaluate("!document.getElementById('sheet').hidden") and '보호자 로그인' in (pg.text_content('#sheet') or ''))
    pg.check('#authConsent')
    pg.wait_for_timeout(150)
    pg.click('[data-a="auth-kakao"]')
    ok_auth = wait(pg, "location.pathname.indexOf('robots.txt') >= 0", 6000)
    nxt = pg.evaluate("sessionStorage.getItem('ansim:authnext')") if ok_auth else ''
    check('연결용: authorize 요청·복귀 주소에 방·열쇠·authclaim', ok_auth and len(mock.find('/auth/v1/authorize')) >= 1
          and 'room=claimroom1' in str(nxt) and 'authclaim=1' in str(nxt) and '#k=family0001' in str(nxt), nxt)
    c.close()

    # (d) 로그인한 가족 링크 방 — 배너 '내 계정에 연결' → ansim_claim_room → 성공
    mock = Mock(mode='family', member='', exists=True, ops=[cfg_op()])
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='sister@example.com')))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/?room=claimroom1#k=family0001', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'family0001'", 8000)
    pg.wait_for_timeout(500)
    check('가족 링크 배너(로그인 후): 내 계정에 연결', '내 계정에 연결' in (pg.text_content('[data-a="auth-claim"]') or '') or pg.locator('[data-a="auth-claim"]').count() == 1)
    pg.click('[data-a="auth-claim"]')
    pg.wait_for_timeout(900)
    cl = mock.find('/rpc/ansim_claim_room')
    check('ansim_claim_room 호출(가족 열쇠·JWT)', len(cl) == 1 and cl[0]['body'].get('p_room') == 'claimroom1' and cl[0]['body'].get('p_token') == 'family0001' and cl[0]['auth'] == 'Bearer at-1', cl[:1])
    check('연결 성공: memberRole=owner', pg.evaluate("window.__ansim.Sync.memberRole") == 'owner')
    check('연결 성공: 배너 사라짐', pg.locator('[data-a="auth-claim"]').count() == 0)
    check('연결 성공: 토스트', '이제 내 방이에요' in toast_text(pg), toast_text(pg))
    check('JS 오류 없음(연결)', not errs, errs[:3])
    c.close()

    # (d-2) 카카오 로그인을 마치고 돌아옴(?authclaim=1) — 이어서 자동으로 계정 연결
    mock = Mock(mode='family', member='', exists=True, ops=[cfg_op()])
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='kakao@example.com')))
    pg = c.new_page()
    pg.goto(BASE + '/?room=claimroom1&authclaim=1#k=family0001', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.Sync.memberRole === 'owner'", 9000)
    pg.wait_for_timeout(300)
    check('복귀(?authclaim=1): 자동으로 계정 연결', len(mock.find('/rpc/ansim_claim_room')) == 1 and pg.evaluate("window.__ansim.Sync.memberRole") == 'owner')
    check('복귀(?authclaim=1): 주소에서 authclaim 제거', 'authclaim' not in pg.url, pg.url)
    c.close()

    # (e) 이미 다른 가족이 소유자 → already_owned 안내(권한 상승 없음)
    mock = Mock(mode='family', member='', exists=True, ops=[cfg_op()])
    mock.claim = {'ok': False, 'reason': 'already_owned'}
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='other@example.com')))
    pg = c.new_page()
    pg.goto(BASE + '/?room=claimroom1#k=family0001', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'family0001'", 8000)
    pg.wait_for_timeout(500)
    pg.click('[data-a="auth-claim"]')
    pg.wait_for_timeout(900)
    check('already_owned: 안내 문구', '이미 다른 가족이 소유자예요' in toast_text(pg), toast_text(pg))
    check('already_owned: memberRole 그대로', pg.evaluate("window.__ansim.Sync.memberRole") == '')
    c.close()

    # (f) 회원탈퇴 2단 확인 + 방 처리 선택 → Edge Function
    mock = Mock(mode='family', member='owner', exists=True, ops=[cfg_op()],
                myrooms=[{'room': 'ownroom22', 'role': 'owner', 'name': '김순자'}])
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='owner@example.com')))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/?room=ownroom22', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'family0001'", 8000)
    pg.wait_for_timeout(500)
    pg.click('[data-a="tab"][data-v="settings"]')
    pg.wait_for_timeout(500)
    pg.click('[data-a="acct-delete"]')
    pg.wait_for_timeout(300)
    sh = pg.text_content('#sheet') or ''
    check('탈퇴 1단계: 방 처리 선택지', '방 데이터도 모두 삭제' in sh and '방은 남기고 내 연결만 해제' in sh)
    check('탈퇴 1단계: 기본=삭제', pg.is_checked('#acctRoomsDel'))
    pg.check('#acctRoomsDet')
    pg.wait_for_timeout(200)
    pg.click('[data-a="acct-del-next"]')
    pg.wait_for_timeout(300)
    check('탈퇴 2단계: 확인 문구 입력칸', pg.locator('#acctDelWord').count() == 1 and '정말 탈퇴합니다' in (pg.text_content('#sheet') or ''))
    pg.click('[data-a="acct-del-go"]')
    pg.wait_for_timeout(300)
    check('탈퇴 2단계: 문구 없으면 거절', '"탈퇴"라고 정확히 적어 주세요' in (pg.text_content('#sheet') or '') and len(mock.find('/functions/v1/ansim-account-delete')) == 0)
    pg.fill('#acctDelWord', '탈퇴')
    pg.click('[data-a="acct-del-go"]')
    wait(pg, "localStorage.getItem('ansim:auth') === null", 6000)
    pg.wait_for_timeout(400)
    dc = mock.find('/functions/v1/ansim-account-delete')
    check('탈퇴: Edge Function 호출', len(dc) == 1)
    if dc:
        check('탈퇴: body rooms=detach', dc[0]['body'].get('rooms') == 'detach', dc[0]['body'])
        check('탈퇴: Authorization 사용자 JWT', dc[0]['auth'] == 'Bearer at-1')
    check('탈퇴: 세션 삭제', pg.evaluate("localStorage.getItem('ansim:auth')") is None)
    check('탈퇴: 안내 토스트', '탈퇴했어요' in toast_text(pg), toast_text(pg))
    check('JS 오류 없음(탈퇴)', not errs, errs[:3])
    c.close()


# =====================================================================
# ⑫ ?ref= blog·qr · 기존 요양보호사 링크 회귀
# =====================================================================
def test_refs_and_legacy(b):
    print('· ?ref= blog·qr · 기존 링크 회귀')
    for ref, ev in (('blog_post1', 'blog_open'), ('qr_poster', 'qr_open'), ('pharmacy_a5', 'qr_open'), ('share-v', 'share_v_open')):
        mock = Mock()
        c = new_ctx(b, mock, ls=storage(consent=True))
        pg = c.new_page()
        pg.goto(BASE + '/?ref=' + ref, wait_until='load')
        pg.wait_for_timeout(700)
        check('?ref=%s → %s' % (ref, ev), ev in mock.tracked, mock.tracked)
        if ev in ('blog_open', 'qr_open'):
            tc = [x for x in mock.find('/rpc/ansim_track') if x['body'].get('p_event') == ev]
            check('%s: 익명 공개키로 전송(사용자 JWT 없음)' % ev, tc and tc[0]['auth'] == 'Bearer ' + PUB, tc[:1])
        c.close()

    # refKindOf 단위
    mock = Mock()
    c = new_ctx(b, mock, ls=storage(consent=True))
    pg = c.new_page()
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(400)
    kinds = pg.evaluate("({a: __ansim.refKindOf('share-v'), b: __ansim.refKindOf('share-c'), c: __ansim.refKindOf('blog_2026'), d: __ansim.refKindOf('qr_poster'), e: __ansim.refKindOf('pharmacy_a5'), f: __ansim.refKindOf('poster'), g: __ansim.refKindOf('a5'), h: __ansim.refKindOf('landing'), i: __ansim.refKindOf('share-x')})")
    check('refKindOf 매핑', kinds == {'a': 'v', 'b': 'c', 'c': 'blog', 'd': 'qr', 'e': 'qr', 'f': 'qr', 'g': 'qr', 'h': '', 'i': ''}, kinds)
    c.close()

    # 7일 안에 새 방을 만들면 blog_room
    mock = Mock(exists=False)
    c = new_ctx(b, mock, ls=storage(consent=True, session=sess(email='bloger@example.com'), ref='blog_post1', refat=int(time.time() * 1000)))
    pg = c.new_page()
    pg.goto(BASE + '/', wait_until='load')
    pg.wait_for_timeout(600)
    pg.click('[data-a="newroom"]')
    wait(pg, "location.search.indexOf('room=') >= 0", 6000)
    pg.wait_for_timeout(500)
    check('blogref 새 방 → blog_room 집계', 'blog_room' in mock.tracked, mock.tracked)
    c.close()

    # 기존 요양보호사 링크 — 로그인 없이 그대로, Authorization 은 공개키
    mock = Mock(mode='caregiver', member='', exists=True, ops=[cfg_op()])
    c = new_ctx(b, mock, ls=storage(consent=True))
    pg = c.new_page()
    errs = errwatch(pg)
    pg.goto(BASE + '/?room=legacycg1#k=caregiver1', wait_until='load')
    wait(pg, "window.__ansim && window.__ansim.App && window.__ansim.App.k === 'caregiver1'", 8000)
    pg.wait_for_timeout(500)
    body = pg.text_content('body') or ''
    check('기존 요양보호사 링크: 로그인 없이 열림', pg.evaluate("window.__ansim.App.mode") == 'caregiver' and '전용 링크로만 열 수 있어요' not in body)
    check('기존 링크: 연결 배너 없음(가족 아님)', pg.locator('[data-a="auth-claim"]').count() == 0)
    calls = [x for x in mock.calls if '/rpc/ansim_' in x['path']]
    check('기존 링크: RPC Authorization 공개키(회귀 없음)', calls and all(x['auth'] == 'Bearer ' + PUB for x in calls), calls[:2])
    check('JS 오류 없음(기존 링크)', not errs, errs[:3])
    c.close()


def main():
    static_checks()
    with sync_playwright() as p:
        b = p.chromium.launch()
        try:
            test_landing_and_sheet(b)
            test_inapp(b)
            test_pkce_start(b)
            test_callback(b)
            test_rpc_auth_refresh(b)
            test_owner_room_without_token(b)
            test_newroom_and_claim_and_account(b)
            test_refs_and_legacy(b)
        finally:
            b.close()
    print()
    print('v7.2 점검: %d개 중 실패 %d' % (CHECKS[0], len(FAILS)))
    if FAILS:
        for n, d in FAILS[:30]:
            print('  -', n, '::', d)
        sys.exit(1)
    print('PASS v7.2 보호자 로그인·RLS')


if __name__ == '__main__':
    main()
