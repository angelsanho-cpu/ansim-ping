#!/usr/bin/env python3
"""안심핑 v6.3 — 문서(V63_CHANGES.md) 항목 ↔ 실제 코드 1:1 대조.

v6.3에서 바꾼 항목이 코드·SQL·HTML 에 실제로 있는지 확인합니다.
(동작 검증은 functional_v63.py, 접근성은 audit_v63.py, 서버는 run.html?scenario=63)

실행: python3 tests/v63/verify_v63.py
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
checks = []


def read(p):
    return (ROOT / p).read_text(encoding='utf-8', errors='replace')


def has(name, path, *needles):
    s = read(path)
    missing = [n for n in needles if n not in s]
    checks.append((name, not missing, f'{path}: 없음 {missing}' if missing else ''))


def hasnot(name, path, *needles):
    s = read(path)
    found = [n for n in needles if n in s]
    checks.append((name, not found, f'{path}: 남아 있음 {found}' if found else ''))


app = 'app.js'
sql = 'supabase/ansim_ping_v63_update.sql'
css = 'style.css'

# ---------- ① 버그 4종 ----------
has('1. 거절 기록 분리(자료구조)', app, 'failed: new Map()', 'failOne: function', 'loadFailed:', 'saveFailed:')
has('1. 거절/재시도 판정', app, "lastVerdict = 'reject'", "lastVerdict = 'retry'", "lastVerdict === 'reject'")
has('1. 대기열이 거절에서 멈추지 않고 계속', app, 'rejected++;\n          continue;')
has('1. 보내지 못한 기록 카드·재전송', app, 'fail-card', 'failed-retry', 'failed-clear', 'retryFailed: function')
has('2. 약국 열쇠 저장소 소거', app, 'function phEraseKeys(room)', "'ansim:phissued:',", "'ansim:ktoken:',")
has('2. 발급 기록(열쇠 없음) 인덱스', app, "var PH_INDEX = 'ansim:phissued:index'", 'phRemember', 'phIndexDel')
has('2. 발급 뒤 저장소에 열쇠를 남기지 않음', app, 'phEraseKeys(room);\n    phRemember(App.phDone);')
hasnot('2. 약국 발급이 기기에 방 상태를 저장하지 않음', app, "lsSet('ansimping:' + room, JSON.stringify([op]))")
hasnot('2. 표 직접 쓰기 경로 제거', app, 'body: JSON.stringify({ id: room, ops: ops })')
has('2. 열쇠 지운 발급 기록 화면', app, 'function renderPharmacyIssued', 'keysGone')
has('3. 방 전환 확인 창', app, 'App.roomAsk', 'switch-go', 'switch-cancel', '맞나요?')
has('3. 바뀐 방 대상 표시', app, 'function targetBar', '방으로 바뀌었어요', '이 화면의 기록은 이 방에만 저장돼요')
has('3. 두 화면에 대상 띠', app, 'pauseBand(st) + targetBar(st)')
has('4. 보기 열쇠(앱)', app, "mode === 'view' ? t.v", "if (t.v && k === t.v) return 'view';")
has('4. 보기 열쇠 링크 발급', app, 'function linkFor(mode, st)', "'&view=1'")
has('4. 서버 view 모드도 보기 전용', app, "Sync.serverMode === 'view'", "App.mode === 'view'")
has('4. 기존 방 자동 발급(가족만)', app, '!tk0.v && roleNow(st) === \'family\' && !viewOnly(st)')
has('4. SQL view 역할', sql, "then 'view'", "r.keys->>'v'")
has('4. SQL view 쓰기 거절', sql, "raise exception 'read-only token'")
has('4. SQL 열쇠 교체 시 v 유지', sql, "'v', case when coalesce(v_tk->>'v', '')")
has('4. SQL create_room v 저장', sql, "'v', coalesce(p_keys->>'v', '')")
has('4. SQL view 열쇠 가리기', sql, "when p_role = 'view' then jsonb_set(")

# ---------- ② 보안 ----------
for f in ['index.html', 'help.html', 'privacy.html', 'print-kit.html']:
    hasnot(f'{f}: 외부 글꼴 제거', f, 'cdn.jsdelivr.net', 'pretendardvariable-dynamic-subset')
    has(f'{f}: CSP 적용', f, 'Content-Security-Policy')
has('index CSP: 강화 항목', 'index.html', "style-src 'self' 'unsafe-inline'", 'upgrade-insecure-requests', "frame-src 'self'")
has('인쇄 키트 CSP: 외부 연결 없음', 'print-kit.html', "connect-src 'none'", "script-src 'self'")
has('도움말·처리방침 CSP', 'help.html', "default-src 'none'")
hasnot('처리방침에 jsDelivr 의존 없음(주소·위탁 행)', 'privacy.html', 'cdn.jsdelivr.net', 'jsdelivr.com/terms', '<td>jsDelivr</td>')
has('처리방침 저장 리전 확정', 'privacy.html', 'ap-northeast-2', '대한민국 서울')
has('처리방침 운영자 정보 이메일 표기', 'privacy.html', 'angelsanho@gmail.com')
hasnot('처리방침 빈칸(확인 중) 없음', 'privacy.html', '확인 중', '사업자등록번호')

# ---------- ③ UX ----------
has('7. 기록 시각(rt) 정렬', app, 'a.rt || a.t', 'if (!op.rt) op.rt = Date.now();')
has('7. SQL 도 rt 기준 판정', sql, "o.op ->> 'rt'")
has('8. 입원·외박 설정', app, "pause: { on: false, from: '', to: '', why: '' }", 'function pauseOf', 'function pausedOn')
has('8. 쉬는 기간은 약 칸 비움', app, 'if (pausedOn(cfg, d0)) return [];')
has('8. 입원 안내 화면·띠', app, 'function pauseScreen', 'function pauseBand', '입원 중이에요')
has('8. 설정 카드·저장', app, 'function settingsPause', 'data-a="pause-save"', 'data-a="pause-off"')
has('8. SQL 쉬는 기간 제외', sql, 'p_day between p.f::date and p.t::date')
has('9. 한국어 음성 확인·안내', app, 'function koVoiceOk', '한국어 음성', 'function voiceNote')
has('10. 스위치 44px 터치 영역', css, '.switch::before{content:"";position:absolute;inset:-6px -4px}')
has('11. 다크 모드 보정 블록', css, 'v6.3 다크 모드', 'body.dark .tabs{background:#182335}', 'body.dark .chipbtn.on')
has('12. 인쇄 키트 오프라인 안내', 'print-kit.html', '인터넷이 끊겨도 인쇄할 수 있어요')
has('12. 서비스 워커가 인쇄 키트 캐시', 'sw.js', "'./print-kit.html'", "'./print-kit.js?v=133'")
has('13. 약포지 번호(자녀 화면)', app, '지금 드실 약포지는')
has('15. 보기 열쇠 만들기 버튼', app, 'view-key-make')
has('15. 보기 화면 서버 차단 안내', app, '서버에서도 바꿀 수 없게 막혀 있어요')
has('16. 실패 사유 표시', app, 'function failReason', '보기 전용 열쇠', '링크 권한 만료')
has('17. 약국 발급 기록 목록', app, 'function phIssuedList', 'ph-issued-del')
has('18. 꺼짐 표시 다크 대응(app)', app, 'class="v-off"')
has('18. 꺼짐 표시 다크 대응(css)', css, '.v-off{color:var(--muted)')

# ---------- 버전·캐시 ----------
has('버전 v7.1', app, "var BUILD = 'v7.2.2';", "var BUILD_AT = '2026-12-30';")
has('정책 판 갱신', app, "var POLICY_VER = '2026-12-26';")
for f in ['index.html', 'sw.js', 'print-kit.html']:
    has(f'{f}: 정적 자원 v=133', f, '?v=133')
hasnot('남은 v=114 없음', 'index.html', '?v=114')
has('서비스 워커 캐시 v714-1', 'sw.js', "var CACHE = 'ansim-v722-1';")
has('v7.0.7 지금 시각 기준 다음 복용 약 우선 노출', app, 'function doseOrderNow(', 'function doseNowLabel(', "class=\"dose-nx\"")
has('v7.0.7 우선 노출 스타일', css, '.dose .dose-nx{', '.slot-line.nx{')
has('v7.0.3 서비스워커 일시적 오류 때 캐시 앱', 'sw.js', 'res.status >= 500 || res.status === 408 || res.status === 429')
has('v7.0.3 기록 한 곳·3연타 막기', app, 'function recordSlotTake(', 'App.slotJustDone', "'맞아요, 기록'")
has('v7.0.3 요양보호사 성함 안내 1회', app, 'function cgFirstSnack(')
has('v7.0.3 초대장 경로', app, 'function inviteLink(', '가족이 ')
has('v7.0.3 초대장 페이지', 'invite/index.html', 'og-invite-2.png', 'noindex', 'go.js')
has('v7.0.3 초대장 이동', 'invite/go.js', "location.replace(to)", "'../' + location.search + location.hash")
has('v7.0.3 요금 경계', 'help.html', '월 2,900원', '월 150,000원', '월 50,000원', '역할당 기기 5대')
has('v7.0.3 일시적 서버 오류는 다시 보내기', app, 'rr.status >= 500 || rr.status === 429 || rr.status === 408')
hasnot('v7.0.3 폐기 요금 없음', 'help.html', '4,900')
has('v7.0 보기 링크 끊기·타일 동작 라벨', app, "a === 'token-reissue-v'", 'dose-hint', "devKey('tilehint')")
has('v6.9.4 역할 전환 재동기화', app, 'function roleResync', 'serverModeTok')
has('인쇄 키트 v7.0 표기', 'print-kit.html', 'v7.0</span>')
has('v7.0.1 사람별 동의', app, 'function renderSeniorConsent', 'function renderCgConsentSheet', 'function srShareNoBand', "a === 'vbar-ok'", "by: cRole === 'family' ? 'proxy' : 'self'")
has('v7.0.4 지난 시간 기록 없음', app, "missNow ? slotClock(cfg, s.id) + ' · ' + stq.text", 'class="s-badge miss"', "var missNow = !!(stq && stq.cls === 'late')")
has('v7.0.4 오늘 밤 당번', app, 'function dutyLine(', 'function dutyPick(', 'function dutySave(', "a === 'duty-next'", "a === 'duty-save'", "devKey('duty')")
has('v7.0.4 오늘 밤 당번 스타일', css, '.duty-line{', '.slot-line.miss{', '.s-badge.miss{')
has('v7.0.5 새 방 간편 설정 마법사', app, 'var WIZ_KEY', 'function renderWizard(', "a === 'wiz-count'", "a === 'wiz-who'", "a === 'wiz-next'", "a === 'wiz-skip'", 'function maybeWizard(', 'lsSet(WIZ_KEY + id, \'1\')')
has('v7.0.5 마법사는 새 방 1회', app, "if (wizFlag() !== '1') return;", 'function wizResumeRow(', "a === 'wiz-open'")
has('v7.0.5 공유 창 알림 조건·링크 보안', app, 'function shareFactsHtml(', 'shareFactsHtml() +   /* v7.0.5', '각 기기에서 권한을 켜 주세요', '비밀 열쇠')
has('v7.0.5 알림 설정 한 줄·시트', app, 'function pushQuickRow(', 'function renderPushSheet(', "a === 'push-sheet'", "a === 'push-more'", 'function openPushSheet(')
has('v7.0.5 스타일', css, '.wiz-sheet{', '.wiz-opt{', '.wiz-who{', '.sh-facts{', '.push-quick{', 'body.dark .push-quick{')
has('v7.0.2 킬러 테스트 반영', app, 'function firstDoShown', 'function saveElderNameNow', "a === 'sr-take-empty'", 'function peopleCard', "a === 'cgcs-more'", "a === 'famtip-go'", 'function lastLinkRole')

# ---------- v6.5.1 출시 마감 (화면 감사에서 찾은 것) ----------
has('v6.5.1 다크 시트 글씨', css, 'body.dark .sheet-inner .footnote', 'body.dark .sheet-inner .sh-g-row', 'body.dark .sheet-inner.recover-sheet .rec-steps')
has('v6.5.1 좌우 여백 변수', css, '--gutter:16px', 'calc(-1 * (var(--gutter) + 2px))', '--gutter:12px', '--gutter:11px')
has('v6.5.1 큰 글씨 배지 잘림 없음', css, 'body.bigtext2 .elder-head .badges .badge{max-width:none}')
has('v6.5.2 다크 시간 지남 글씨', css, 'body.dark .dose.late .dose-st{color:#FCD34D}', 'body.dark .dose-sticky .ds-late{color:#FBBF24}')
has('v6.5.3 작심 체험 반영', css, '.sr-skip-hint{', '.fam-slot-note{', '.sr-nw{white-space:nowrap}')
has('v6.5.4 방 만든 날 기준 통일', app, 'function slotBeforeRoomOn(st, sid, k)', 'if (slotBeforeRoomOn(st, o.id, k) && !d.slots[o.id]) return;', "lsSet('ansim:newroom:' + Sync.room, 'min')")
has('v6.5.4 시간 전 칸 확인·스위치 즉시 반영', app, 'App.slotEarlyArm = { slot: v, day: vday, t: Date.now() };', 'function refreshSrSheet()', "'일정 이름을 적어 주세요 (예: 내과 방문)'")
has('v6.6 앱 안 확인창 (confirm 0)', app, 'function askConfirm(msg, okLabel, onOk, opts)', "role=\"alertdialog\"")
checks.append(('v6.6 window.confirm 0곳', 'window.confirm(' not in read(app), ''))
has('v6.6 방 등록 실패·혼자 써요·혈압 질문', app, 'function roomNotOnServer()', "if (a === 'room-retry')", "if (a === 'solo-toggle')", 'function vitalsAskCard(st)', "this.serverMode === 'view' || (App && App.mode === 'view')")
has('v6.6 스타일', css, '.askbox{', '.famlink-card.reg-fail', '.solo-card.on', '.vask .vask-t')
has('v6.7 공유 장치 V1·V2·V5', app, 'function viewShareFoot(st)', 'function careShareCard(st)', "if (a === 'share-hide')", "if (a === 'share-app')", "track(refEventRoom(shk), false, true)")
# ---------- v6.7.1 ----------
has('v6.7.1 방 등록 결과 확인', app, 'var cr = await this.createRoomRpc(this.room, keys)', 'this.roomExists = !!cr.ok;', 'var cr2 = await this.createRoomRpc(this.room, keys)', 'this.roomExists = !!cr2.ok;', 'ansim_create_room_owned')
has('v6.7.1 등록 시도 기록·경고 조건', app, 'lastCreate: null', 'if (Sync.lastCreate && !Sync.lastCreate.ok) return true;')
has('v6.7.1 복구 코드 [닫기] 한 번에 접힘', app, "if (a === 'newroom-tip-off') {\n      /* v6.7.1", "lsSet('ansim:newroom:' + Sync.room, 'min'); render(); return;")
has('v6.7.1 기존 요양보호사 링크 끊기 버튼', app, "data-a=\"solo-cutcare\"", "if (a === 'solo-cutcare')", 'async function cutCareLink(st)')
has('v6.7.1 14px 스타일', css, 'v6.7.1 자녀·요양보호사 화면 글씨 최소 14px', '.card h3 .side,.cg-ro h3 .side{font-size:14px}')
checks.append(('v6.7 소개한 곳 화면·방 기록에서 뺌', ('소개한 곳</span>' not in read(app)) and ('cfg.ref = ref0' not in read(app)), ''))
has('v6.7 공유 유입 SQL·관리자', 'supabase/ansim_ping_v67_share_metrics.sql', "'share_v_open', 'share_v_room', 'share_c_open', 'share_c_room'", 'function public.support_admin_metrics', "raise exception 'admin auth' using errcode = '42501'")
has('v6.7 관리자 공유 유입 화면', 'admin.js', "rpc('support_admin_metrics'", 'function metPanel()')
has('v6.7 스타일', css, '.share-foot{', '.share-card .sc-btns{')
for f in ['index.html', 'help.html', 'print-kit.html']:
    has(f'v6.7 {f}: Pretendard 직접 호스팅', f, 'fonts/pretendard/pretendard.css')
has('v6.7 글꼴 파일·라이선스', 'fonts/pretendard/pretendard.css', "url(./woff2-dynamic-subset/PretendardVariable.subset.0.woff2)", 'font-display: swap')
has('v6.7 글꼴 라이선스 OFL', 'fonts/pretendard/LICENSE.txt', 'SIL Open Font License')
has('v6.8 홈 화면 추가 띠', app, 'function a2hsBar()', "if (a === 'a2hs-go')", "if (a === 'a2hs-off')", "'beforeinstallprompt'", "'a2hs-go': 1, 'a2hs-off': 1")
has('v6.8.1 설정 홈 화면 추가 줄', app, 'function a2hsRow()', 'a2hsRow() +')
has('v6.8.2 온보딩 홈 화면 체크는 실제 설치로만', app, "function obHomeDone() { return !!App.standalone || lsGet('ansim:a2hs:done') === '1'; }")
has('v6.9 약 목록 기록', app, "if (k === 'drug') {")
has('v6.9.1 일반약은 조제 내역에 안 나옴', app, '심평원 조제 내역에 나오지 않아요')
has('v6.9 진료 질문', app, 'function drugQuestions(st)')
has('v6.9 다제약물 안내', app, '1577-1000')
has('v6.9 바뀐 약 띠', app, 'drugChangeBand(st) + dayNav()')
# ---------- v6.9.3 심평원 엑셀 불러오기 ----------
has('v6.9.3 엑셀 불러오기 진입·시트', app, 'data-a="hira-open"', 'function openHiraSheet', 'function renderHiraSheet')
has('v6.9.3 유연한 헤더 매핑', app, 'function hiraFieldOf', 'function hiraFindHeader', "'약품명'", "'조제기관'", "'투약량'")
has('v6.9.3 xlsx 내장 파서(외부 라이브러리 없음)', app, 'function hiraZipList', 'function hiraXlsxBook', 'DecompressionStream', 'deflate-raw')
has('v6.9.3 csv·euc-kr·비밀번호 안내', app, 'function hiraCsvRows', "TextDecoder('euc-kr')", '비밀번호(생년월일 8자리)를 풀고')
has('v6.9.3 미리보기·일괄 등록·중복 제외', app, 'function hiraImport', "k: 'drug'", '이미 목록에 있어요', 'hi-ck')
checks.append(('v6.9.3 외부 CDN·엑셀 라이브러리 없음', not any(x in read(app) for x in ['cdn.', 'unpkg', 'jsdelivr', 'SheetJS', 'xlsx.full.min']), ''))
has('v6.9.3 스타일', css, '.hi-pick{', '.hi-row{', '.hi-err{')
has('v6.9.3 알림 띠 14px', css, '.netbar{border-radius:14px;font-size:14px}')
has('v6.9.3 도움말 안내', 'help.html', '심평원 엑셀 불러오기')
has('v6.9 요약서 병원별', app, 'rep-drugs')
has('v6.9 스타일', 'style.css', '.dg-band{')
has('v6.8.3 등록 전 공유 막기', app, 'if (regGuard()) return;')
has('v6.8.3 링크 화면 자동 재확인', app, 'function gateAutoRetry()')
has('v6.8.3 등록 실패 방에 보내지 않음(잠김 방지)', app, "this.lastErr = { code: 'unreg', at: Date.now() }; return false; }")
has('v6.8.3 등록 중 머리 띠', app, "txt = '◐ 방 등록 중'")
has('v6.8.3 하루는 서울 시간 (해외 가족)', app, 'd = d || kNow();')
hasnot('v6.8.3 기기 날짜로 기록 날짜 계산 없음', app, 'dayKey(new Date(')
has('v6.8 띠 스타일', css, '.a2hs{', '.a2hs-sp{')
hasnot('v6.7 외부 글꼴 서버 없음', 'index.html', 'cdn.jsdelivr', 'fonts.googleapis')
has('v7.0.1 처리방침 판 표기', 'privacy.html', 'v7.2.0', '2026-12-26 시행', '동의한 사람 기록')

# ---------- 조사·오타 전수 (리터럴 문장) ----------
def has_final(ch):
    o = ord(ch)
    if 0xAC00 <= o <= 0xD7A3:
        return (o - 0xAC00) % 28 != 0
    return None


bad_josa = []
STOP = set('없있먹하되나오가보붙싣만알받주두지')
for f in ['app.js', 'help.html', 'print-kit.html', 'index.html', 'privacy.html']:
    s = read(f)
    for m in re.finditer(r"'([^'\n]{2,90})'", s):
        t = m.group(1)
        for wrong, need_final in (('을', True), ('를', False)):
            for mm in re.finditer(wrong + r'(?=$|[\s,.;:!?)\]}"<·…])', t):
                i = mm.start()
                if i == 0:
                    continue
                prev = t[i - 1]
                hf = has_final(prev)
                if hf is None or hf == need_final:
                    continue
                if prev in STOP:
                    continue
                bad_josa.append((f, wrong, t[max(0, i - 14):i + 2]))
checks.append(('조사(을/를) 리터럴 오류 0', not bad_josa, str(bad_josa[:5])))

typos = ['되요', '됬', '몇일', '할께', '갈께', '금새', '역활', '않되', '이예요', '오랫만', '설겆이']
found = []
for f in ['app.js', 'help.html', 'print-kit.html', 'index.html', 'privacy.html']:
    s = read(f)
    found += [(f, t) for t in typos if t in s]
checks.append(('흔한 오타 0', not found, str(found[:5])))

# ---------- 결과 ----------
fails = [c for c in checks if not c[1]]
print('v6.3 코드 1:1 대조: %d/%d 통과' % (len(checks) - len(fails), len(checks)))
for name, ok, detail in checks:
    if not ok:
        print('  FAIL', name, '|', detail)
sys.exit(0 if not fails else 1)
