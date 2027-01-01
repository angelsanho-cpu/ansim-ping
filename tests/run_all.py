"""안심핑 출시 전 전체 검사 — 명령 하나로 로컬 검사를 모두 돌립니다.

    python3 tests/run_all.py          # 전체 (약 20분)
    python3 tests/run_all.py --quick  # 오래 걸리는 깊은 화면 점검(v65·v672)과 불안정 인터넷 2~3번째 시드는 빼고

- 날짜는 서울 시간 기준으로 고정합니다(앱이 하루를 서울 시간으로 셉니다).
- 실제 DB·실제 사이트에 접속하는 검사(live_*, e2e_live, live_online)는 넣지 않습니다.
- SQL 검사(tests/sql)는 외부 CDN이 필요하고 통과/실패를 종료 코드로 알려 주지 않아 넣지 않았습니다.
- 하나라도 실패하면 종료 코드 1. 실패한 검사의 마지막 줄들을 끝에 모아 보여 줍니다.
"""
import os, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QUICK = '--quick' in sys.argv

# (이름, 파일, 추가 인자, 제한 시간 초, quick 에서도 돌릴지)
SUITE = [
    ('v6.3 코드 대조',        'tests/v63/verify_v63.py',      [], 120, True),
    ('v6.3 기능',             'tests/v63/functional_v63.py',  [], 300, True),
    ('v6.3 화면 점검',        'tests/v63/audit_v63.py',       [], 300, True),
    ('UI 전체',               'tests/ui/test_v6.py',          [], 600, True),
    ('v6.5 깊은 화면',        'tests/v65/audit_v65.py',       [], 900, False),
    ('v6.7.2 깊은 화면',      'tests/v671/audit_v672.py',     [], 900, False),
    ('v6.7.2 페이지',         'tests/v671/pages_v672.py',     [], 300, True),
    ('v6.9.3 심평원 불러오기', 'tests/v693/e2e_import.py',     [], 300, True),
    ('v7.0.4',                'tests/v704/test_v704.py',      [], 300, True),
    ('v7.0.5',                'tests/v705/test_v705.py',      [], 300, True),
    ('v7.0.6',                'tests/v706/test_v706.py',      [], 300, True),
    ('v7.0.6 후기 관리',      'tests/v706/test_admin_reviews.py', [], 300, True),
    ('v7.0.7',                'tests/v707/test_v707.py',      [], 300, True),
    ('v7.0.8',                'tests/v708/test_v708.py',      [], 300, True),
    ('v7.0.9',                'tests/v709/test_v709.py',      [], 300, True),
    ('v7.1.0',                'tests/v710/test_v710.py',      [], 300, True),
    ('v7.1.1',                'tests/v711/test_v711.py',      [], 300, True),
    ('v7.1.2',                'tests/v712/test_v712.py',      [], 300, True),
    ('v7.1.3',                'tests/v713/test_v713.py',      [], 400, True),
    ('v7.1.4',                'tests/v714/test_v714.py',      [], 400, True),
    ('v7.1.5',                'tests/v715/test_v715.py',      [], 400, True),
    ('v7.2.0',                'tests/v716/test_v716.py',      [], 400, True),
    ('v7.2.1 체험 시각',       'tests/v721/test_v721.py',      [], 400, True),
    ('v7.2.2 교정 카피·체크율', 'tests/v722/test_v722.py',      [], 600, True),
    ('v7.2.3 로그인 문구 통일', 'tests/v723/test_v723.py',     [], 300, True),
    ('v7.2.4 약포지 카피·다듬기', 'tests/v724/test_v724.py',     [], 300, True),
    ('v7.2.5 안전문구·첫 화면', 'tests/v725/test_v725.py',     [], 400, True),
    ('v7.2.6 2차 수정 3건',   'tests/v726/test_v726.py',      [], 300, True),
    ('불안정 인터넷 seed 1',  'tests/release/chaos_test.py',  ['1'], 300, True),
    ('불안정 인터넷 seed 2',  'tests/release/chaos_test.py',  ['2'], 300, False),
    ('불안정 인터넷 seed 3',  'tests/release/chaos_test.py',  ['3'], 300, False),
    ('서버 5xx 때 앱 열림',   'tests/release/sw5xx_test.py',  [], 300, True),
    ('보안 자체 점검',        'tests/security/static_check.py', [], 120, True),
]

def main():
    env = dict(os.environ, TZ='Asia/Seoul', PYTHONDONTWRITEBYTECODE='1')
    rows, fails = [], []
    t0 = time.time()
    for name, path, args, limit, quick_ok in SUITE:
        if QUICK and not quick_ok:
            rows.append(('건너뜀', name, 0, '--quick'))
            continue
        s = time.time()
        try:
            r = subprocess.run([sys.executable, path] + args, cwd=ROOT, env=env,
                               capture_output=True, text=True, timeout=limit)
            out = (r.stdout or '') + (r.stderr or '')
            ok = r.returncode == 0
        except subprocess.TimeoutExpired as e:
            out = ((e.stdout or b'').decode('utf-8', 'replace') if isinstance(e.stdout, bytes) else (e.stdout or '')) + '\n제한 시간 %d초 초과' % limit
            ok = False
        lines = [l for l in out.splitlines() if l.strip()]
        last = lines[-1][:100] if lines else ''
        rows.append(('통과' if ok else '실패', name, int(time.time() - s), last))
        print('%s  %-22s %4ds  %s' % ('✅' if ok else '❌', name, int(time.time() - s), last), flush=True)
        if not ok:
            bad = [l for l in lines if 'FAIL' in l or '실패' in l or 'Error' in l or '✗' in l]
            fails.append((name, path, (bad or lines)[-12:]))
    n_ok = sum(1 for r in rows if r[0] == '통과')
    n_bad = sum(1 for r in rows if r[0] == '실패')
    print('\n== 전체 검사: 통과 %d · 실패 %d · 건너뜀 %d · %d분' % (n_ok, n_bad, len(rows) - n_ok - n_bad, int((time.time() - t0) / 60)))
    for name, path, ls in fails:
        print('\n--- 실패: %s (%s)' % (name, path))
        for l in ls:
            print('   ' + l[:220])
    sys.exit(1 if n_bad else 0)

if __name__ == '__main__':
    main()
