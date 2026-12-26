#!/usr/bin/env python3
"""안심핑 자체 보안 점검 (무료, 외부 서비스 없음).
GitHub Actions 에서 푸시마다 실행됩니다. '실패'가 하나라도 있으면 빨간불."""
import base64, json, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parents[2]
fails, warns = [], []
PAGES = ['index.html', 'help.html', 'privacy.html', 'print-kit.html', 'auth/callback.html']


def read(p):
    return (root / p).read_text(encoding='utf-8', errors='replace')


# 1) CSP: 인라인 스크립트·eval 허용 금지
idx = read('index.html')
m = re.search(r'http-equiv="Content-Security-Policy"\s+content="([^"]+)"', idx)
if not m:
    fails.append('index.html 에 CSP 가 없어요')
else:
    sp = re.search(r"script-src([^;]*)", m.group(1))
    if not sp or "'unsafe-inline'" in sp.group(1) or "'unsafe-eval'" in sp.group(1):
        fails.append('CSP script-src 에 unsafe-inline/unsafe-eval 이 있거나 script-src 가 없어요')

# 1-1) v7.2 로그인 콜백 페이지: CSP — 스크립트는 self 만, Supabase 로만 connect
cbh = read('auth/callback.html')
cm = re.search(r'http-equiv="Content-Security-Policy"\s+content="([^"]+)"', cbh)
if not cm:
    fails.append('auth/callback.html 에 CSP 가 없어요')
else:
    ccsp = cm.group(1)
    cs = re.search(r'script-src([^;]*)', ccsp)
    if not cs or "'self'" not in cs.group(1) or "'unsafe-inline'" in cs.group(1) or "'unsafe-eval'" in cs.group(1):
        fails.append("auth/callback.html CSP script-src 는 'self' 만 허용해야 해요")
    if 'https://dvguhjohruxjlynysams.supabase.co' not in ccsp:
        fails.append('auth/callback.html CSP connect-src 에 Supabase 주소가 없어요')
# 1-2) v7.2 카카오 Admin 키(서버 시크릿)는 클라이언트에 없어야
for cf in ('app.js', 'auth/callback.js'):
    if 'KAKAO_ADMIN_KEY' in read(cf):
        fails.append(cf + ': 서버 전용 시크릿 이름(KAKAO_ADMIN_KEY)이 클라이언트에 있어요')

# 2) 인라인 스크립트 (JSON-LD 데이터 블록은 허용하되 JSON 형식 확인)
for f in PAGES:
    s = read(f)
    for sm in re.finditer(r'<script(?![^>]*\bsrc=)([^>]*)>(.*?)</script>', s, re.S):
        if 'application/ld+json' in sm.group(1):
            try:
                json.loads(sm.group(2))
            except Exception as e:
                fails.append(f'{f}: 구조화 데이터 JSON 오류 {e}')
            continue
        if sm.group(2).strip():
            (fails if f == 'index.html' else warns).append(f'{f}: 인라인 스크립트')
    if re.search(r'\son(click|load|error|submit)\s*=\s*["\']', s, re.I):
        warns.append(f'{f}: 인라인 이벤트 속성(onclick 등)')

# 3) 클릭재킹 방지 코드 (v6.2)
boot = read('boot.js')
if 'window.top === window.self' not in boot and 'window.top !== window.self' not in boot:
    fails.append('boot.js 에 iframe(클릭재킹) 방지 코드가 없어요')

# 4) 비밀키 패턴 — 공개 anon 키는 원래 공개라 통과, service_role·개인키는 실패
secret_pats = [
    (r'-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----', '개인키'),
    (r'sk_live_[0-9a-zA-Z]{16,}', '결제 비밀키'),
    (r'ghp_[0-9A-Za-z]{30,}', 'GitHub 토큰'),
    (r'AKIA[0-9A-Z]{16}', 'AWS 키'),
]
skip_ext = {'.png', '.jpg', '.jpeg', '.webp', '.ico', '.pdf', '.gif'}
for p in root.rglob('*'):
    if not p.is_file() or '.git' in p.parts or p.suffix.lower() in skip_ext:
        continue
    try:
        s = p.read_text(encoding='utf-8', errors='ignore')
    except Exception:
        continue
    rel = p.relative_to(root)
    for pat, name in secret_pats:
        if re.search(pat, s):
            fails.append(f'{rel}: {name}로 보이는 문자열')
    for jm in re.finditer(r'eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}', s):
        seg = jm.group(1) + '=' * (-len(jm.group(1)) % 4)
        try:
            if json.loads(base64.urlsafe_b64decode(seg)).get('role') == 'service_role':
                fails.append(f'{rel}: service_role 키가 들어 있어요')
        except Exception:
            pass

# 5) v6.2 에서 없앤 '표 직접 쓰기' 경로가 다시 살아나지 않았는지
app = read('app.js')
if 'pushTable' in app and not re.search(r'pushTable: async function \(depth\) \{\s*return false;', app):
    fails.append('app.js: 표 직접 쓰기(pushTable)가 다시 켜졌어요')
if "apiMode = 'table'" in app:
    fails.append("app.js: 서버 함수 실패 때 표 모드로 바뀌는 코드가 있어요")

# 6) 새 창 링크에 rel=noopener
for f in PAGES:
    for a in re.findall(r'<a [^>]*target="_blank"[^>]*>', read(f)):
        if 'noopener' not in a and 'noreferrer' not in a:
            warns.append(f'{f}: target=_blank 링크에 rel=noopener 없음')

for w in warns:
    print('주의 ', w)
for x in fails:
    print('실패 ', x)
print(f'== 자체 보안 점검: 실패 {len(fails)} · 주의 {len(warns)}')
sys.exit(1 if fails else 0)
