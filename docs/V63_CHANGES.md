# 안심핑 v6.3 변경 내역 (2026-12-05)

출시 직전 마지막 대규모 업데이트입니다. **v6.2 최종 보고서에서 1순위로 꼽은 버그 4종**과
**OWASP ZAP 주의 2건**, 그리고 어르신·요양보호사·자녀 화면에서 체감되는 개선을 반영했습니다.

- 빌드: `app.js` `BUILD = 'v6.3'` · `BUILD_AT = '2026-12-05'`
- 정적 자원: `?v=85` (index·help·print-kit·sw) · 서비스 워커 캐시 `ansim-v63-1`
- 서버: `supabase/ansim_ping_v63_update.sql` (새 파일) — v61 다음에 실행
- 정책 판: `POLICY_VER = '2026-12-05'` (처리방침 저장 리전·위탁 표 변경)

모든 항목은 아래 표의 **근거(코드 위치)** 로 1:1 대조합니다. 자동 검증은
`tests/v63/verify_v63.py`(정적 1:1), `tests/v63/functional_v63.py`(브라우저 동작),
`tests/v63/audit_v63.py`(접근성·레이아웃), `tests/sql/run.html?scenario=63`(서버 SQL)입니다.

---

## ① v6.2 보고서가 1순위로 꼽은 버그 4종

| # | 문제 | v6.3에서 한 일 | 근거 |
|---|---|---|---|
| 1 | 서버가 **거절한 기록 1건** 때문에 뒤따르는 대기열이 계속 막힘 | 전송 결과를 `ok / retry / reject` 세 가지로 나눔. `reject`(권한 만료·형식·한도·보기 열쇠)는 **대기열에서 빼서 '보내지 못한 기록'으로 따로 보관**하고, 나머지 큐는 그대로 전송. 설정에 사유·재전송·정리 카드 추가 | `Sync.lastVerdict`, `Sync.failed`, `Sync.failOne`, `Sync.retryFailed`, `Sync.explainFailed`, `pushOne` 401/403·42501·viewreadonly 분기, `flush` 의 `continue`, 설정 카드 `fail-card` |
| 2 | 약국 기기에 **발급한 방 열쇠가 남음** (인쇄물 "약국은 열쇠를 보관하지 않아요"와 불일치) | 열쇠는 **이 창(메모리)에만** 두고, 발급 직후·재시도·인쇄 직후마다 기기 저장소에서 소거. 기기에는 `ansim:phissued:index`(**열쇠 없는** 방·성함·날짜)만 남김. 다시 열면 열쇠 없이 "발급 기록" 안내 + 가족에게 링크를 받아 재인쇄 안내. v6.2까지 남아 있던 `ansim:phissued:<방>`(열쇠 포함)은 처음 열 때 자동 소거. 표에 직접 쓰던 마지막 경로(`POST /rest/v1/ansim_ping_rooms`)도 제거 | `phIndex/phRemember/phEraseKeys`, `phCreate`(저장 제거), `publishRoom`(표 경로 제거), `ph-print`/`ph-retry` 소거, `renderPharmacyIssued`, `open-room` 레거시 정리 |
| 3 | 방이 2개 이상인 요양보호사 폰에서 **다른 어르신 방에 잘못 기록** | 방을 바꾸기 전 **"○○○ 어르신 맞나요?" 확인 창**(현재 방·바뀔 방·기록이 남을 방을 함께 표시), 바뀐 직후 **"○○○ 어르신 방으로 바뀌었어요" 띠**(확인 누를 때까지), 2개 이상이면 화면 위에 **"지금 ○○○ 어르신 · 이 화면의 기록은 이 방에만"** 대상 띠 상시 표시 | `App.roomAsk`, `renderRoomsSheet` 확인 화면, `switch-go/switch-cancel`, `switchInfo/clearSwitchInfo`, `targetBar` (요양보호사·자녀 화면) |
| 4 | 보기 전용(`?view=1`)이 **화면에서만** 막혀 서버는 쓰기 허용 | 방 열쇠에 **`v`(보기 열쇠)** 추가. 서버 `ansim_role` 이 `view` 를 돌려주고, `ansim_push` 는 view 열쇠에 `read-only token` 오류로 **쓰기·초기화를 거절**. 보기 열쇠로 읽은 config 에서는 가족·요양보호사·어르신 열쇠를 모두 `~` 로 가림(view 가 다른 열쇠를 얻지 못하게). 앱은 서버 모드가 `view` 면 `?view=1` 없이도 보기 전용으로 표시. 기존 방은 가족이 앱을 열 때 `v` 자동 발급 | SQL `ansim_role`·`ansim_push`·`ansim_create_room`·`ansim_mask_op`, 앱 `tokensOf/tokenFor/modeOfToken/linkFor/viewOnly/ensureTokens/viewLinkFor`, 자녀 공유 카드의 `view-key-make` |

## ② OWASP ZAP 주의 2건

| # | 문제 | v6.3에서 한 일 | 근거 |
|---|---|---|---|
| 5 | 외부 글꼴(jsDelivr) 파일 위조·외부 전송 | **외부 글꼴 파일을 완전히 제거**하고 기기 기본 글꼴(`Pretendard → Apple SD Gothic Neo → Malgun Gothic → system-ui`)로 전환. `preconnect`·CDN 스타일시트 삭제, CSP 에서 `cdn.jsdelivr.net` 제거, 처리방침 위탁 표에서 jsDelivr 삭제(접속 IP 가 외부로 가지 않음) | `index.html`·`help.html`·`privacy.html`·`print-kit.html` CSP, `style.css --font`, `privacy.html` ④ 위탁 표 |
| 6 | CSP 항목 보강 | 4개 페이지 모두 CSP 적용(도움말·처리방침은 새로 추가). `script-src 'self'`(인라인 없음)·`style-src 'self' 'unsafe-inline'`·`font-src 'self' data:`·`img-src 'self' data: blob:`·`connect-src`(앱: Supabase 하나 / 인쇄 키트: `none`)·`worker-src`·`manifest-src`·`frame-src`·`media-src 'none'`·`object-src 'none'`·`base-uri 'self'`·`form-action`·`upgrade-insecure-requests` | 각 HTML `<meta http-equiv="Content-Security-Policy">`, `tests/security/static_check.py` |

## ③ v6.2에서 미룬 실사용 개선 + 전수 마감

| # | 항목 | v6.3에서 한 일 | 근거 |
|---|---|---|---|
| 7 | 지난 날짜 재체크 시 기록 정렬 | 정렬 기준을 **기록한 시각(`rt`)** 으로. `op.t` 가 그 날 약 시각이어도 나중에 고친 기록이 이김. `rt` 없는 예전 기록은 `t` 로 정렬(결과 동일). 서버 `ansim_slots_for_day` 도 `rt → t → seq` 로 판정 | `derive()` 정렬, `Sync.send` 의 `rt`, SQL `ansim_slots_for_day` |
| 8 | 입원·외박 모드 (중단 기간 로직 활용) | 설정에 **입원·외박(쉬는 기간)**: 사유(입원/외박·여행/건강검진)+시작일+끝나는 날. 그 기간은 `activeSlots` 가 비어 **놓친 약·연속 일수·기록률에서 제외**, 화면에는 "○○○ 어르신 · 입원 중이에요" 안내(가족은 [지금 끝내기]). 서버는 `ansim_slots_for_day` 가 빈 결과를 돌려 **단계 알림·안부·밤사이 요약이 모두 자동으로 쉼** | `DEFAULT_CONFIG.pause`, `pauseOf/pausedOn/pauseWhyLabel`, `activeSlots`, `settingsPause`, `pauseScreen`, `pauseBand`, 액션 `pause-save/pause-off/pause-why`, SQL `ansim_slots_for_day` |
| 9 | 한국어 음성 미지원 폰 안내 | `speechSynthesis.getVoices()` 로 한국어 음성 확인. 없으면 소리 안내를 조용히 건너뛰고 설정에 "이 폰에는 한국어 음성이 없어요 — 텍스트 음성 변환에서 한국어를 받아 주세요" 안내 + 켤 때 토스트 | `koVoiceOk()`, `voiceNote()`, `say()` 가드, `tts-toggle` |
| 10 | 44px 터치 타겟 | 누르는 요소 전수 실측(3모드×2폭×라이트/다크×4탭). 스위치는 `::before` 로 46px 터치 영역 확보. 미달 0건 | `tests/v63/audit_v63.py`(TAP_JS), `style.css .switch::before` |
| 11 | 다크 모드·고대비 4.5:1 | 실측 대비 계산으로 **v5.9 다크 모드에서 빠져 있던 밝은 판 20여 종**(탭·칩·약포지 안내·요약 카드·스위치·기본 링크 등)과 어두운 글씨를 보정. 4.5:1 미달 0건(큰 글씨 3:1) | `style.css` 끝의 `v6.3 다크 모드` 블록 3개, `.v-off` |
| 12 | 오프라인 인쇄 키트 | 외부 글꼴 제거로 인터넷 없이도 동일하게 인쇄. 서비스 워커가 인쇄 키트(HTML/JS)를 캐시. 키트 화면에 "인터넷이 끊겨도 인쇄할 수 있어요" 안내 | `sw.js` ASSETS, `print-kit.html` 안내, CSP `connect-src 'none'` |
| 13 | 약포지 번호 표시 | 자녀 화면 복약 카드 아래 "지금 드실 약포지 번호는 08/60" 표시(약포지 켠 방) | `familyToday` 하단 문구 |
| 14 | 오타·조사(을/를·이/가·은/는) 전수 | 앱·도움말·인쇄 키트·처리방침의 **모든 리터럴 문장**을 받침 규칙으로 자동 스캔 → 실제 오류 0건. 동적 이름은 `josaOf()` 사용처 3곳 그대로 | `tests/v63/verify_v63.py` 조사 검사, `josaOf` |
| 15 | 보기 전용 링크 안내 정합성 | 공유 카드에서 보기 열쇠가 있으면 "서버에서도 기록 변경이 막혀요", 없으면 [보기 열쇠 만들기] 버튼. 보기 화면 안내에도 서버 차단 여부 표시 | `familyShareCard`, `viewOnlyBanner`, `view-key-make` |
| 16 | 보내지 못한 기록 UI | 설정에 건수·사유·시간 + [다시 보내기]·[목록에서 지우기] (지워도 기기 기록은 유지) | `fail-card`, `failed-retry`, `failed-clear` |
| 17 | 처리방침 빈칸 | 저장 리전 **대한민국 서울(ap-northeast-2)** 반영(표·안내문), 사업자등록번호·상세 주소는 "확인 중" 표기 유지 | `privacy.html` ④·3장 |
| 18 | 약국 발급 기록 관리 | `?mode=pharmacy` 화면에 "이 기기에서 발급한 방" 목록(열쇠 없음, 최근 5개), 기록 지우기 | `phIssuedList`, `ph-issued-del` |
| + | 버전·캐시 | `BUILD v6.3`·`?v=85`·캐시 `ansim-v63-1`·인쇄 키트 v6.3 표기 | `app.js`, `index.html`, `sw.js`, `print-kit.html` |

---

## 서버 SQL (`supabase/ansim_ping_v63_update.sql`)

실행 순서: … v59 → v60 → v61 → **v63(이 파일)**. 새 파일이며, 실행하지 않으면
보기 열쇠의 **서버 차단**과 **입원·외박 알림 정지**만 동작하지 않고 나머지는 그대로 동작합니다.

1. `ansim_role` — `view` 역할 추가
2. `ansim_create_room` — `v` 열쇠 저장(없어도 허용, 있으면 형식 검사)
3. `ansim_push` — `view` 는 `read-only token`(42501)으로 거절, 열쇠 교체 때 `v` 유지
4. `ansim_slots_for_day` — 입원·외박 기간이면 빈 결과, `rt` 기준 최신 기록 판정
5. `ansim_mask_op` — `view` 에게 다른 역할 열쇠를 주지 않음

로컬 PGlite(PostgreSQL) 시나리오 **28/28 통과** — `tests/sql/run.html?scenario=63`.

## 검증 결과 요약

| 검사 | 결과 |
|---|---|
| 기존 UI 전수(60) | 60/60 |
| v6.3 기능(브라우저) | 23/23 |
| 접근성·레이아웃(3모드×2폭×라이트/다크×4탭) | JS 오류 0 · 넘침 0 · 44px · 4.5:1 · 13px 전부 통과 |
| 서버 SQL(PGlite, v63 시나리오) | 28/28 |
| v6.0 SQL 회귀 시나리오 | 통과(별도 실행) |
| 정적 보안 점검(자체) | 통과 |
| 정적 1:1 대조 | `tests/v63/verify_v63.py` 65/65 PASS |
