# v6.7.1 변경 정리 (2026-12-07)

v6.7(`1896b93`) 리포트 검토 + 코드 수정 4건 + 배포 직전 모바일 전수 검증.

## 1. v6.7 코드 검토 (리포트 ↔ 실제 코드)

| 리포트 항목 | 코드 확인 | 결과 |
|---|---|---|
| V1 보기 전용 화면 꼬리말 「우리 부모님 약도 이렇게 보기」·숨기기 | `viewShareFoot()` (`app.js` 11885 부근), `share-hide` 허용 목록, `shareHidden('v')` | 일치 |
| V2 요양보호사 설정 「다른 어르신 댁에도 쓰기」·숨기기 | `careShareCard()` + `settingsCare` 화면 삽입(8070), `shareHidden('c')` | 일치 |
| V5 `?ref=share-v/c` 익명 집계 → 관리자만 | `track('share_v_open' …)`, `track('share_'+kind+'_room')`, `shareRefKind()` 7일 창, `supabase/ansim_ping_v67_share_metrics.sql`의 `support_admin_metrics`(관리자 토큰 없으면 `42501`) | 일치. **운영 DB에 v67 SQL 반영 확인** — anon 키로 호출 시 `401 42501 admin auth`, `ansim_room`은 200 응답 |
| `?ref=`를 방 기록·화면에서 제거 | `seedIfEmpty`에서 `cfg.ref` 제거, '소개한 곳' 줄 제거 | 일치 |
| Pretendard 직접 호스팅(외부 요청 0) | `fonts/pretendard/pretendard.css` + `index.html` 링크, CSP `font-src 'self' data:` | 일치. 실측: 본문/제목 `font-family`에 Pretendard 적용, 페이지 요청 중 외부 도메인 0건(127.0.0.1·supabase 제외) |
| 긴 설명 30곳 줄이기·복구 코드 한 줄 | `fl-sub`·`footnote` 문구 축약, `.rc-code` 17px + 그룹 단위 줄바꿈 | 일치 |

## 2. 고친 것 4가지

### ① 방 등록 실패 경고 버그
`Sync.bootstrap()`·`Sync.pushOne()`이 `ansim_create_room` 응답을 보지 않고 `this.roomExists = true`로 두던 것을 `var cr = await …; this.roomExists = !!cr.ok;`로 고쳤다. 시도 결과는 `Sync.lastCreate = {ok, status, at}`에 남긴다.
`roomNotOnServer()`도 `lastCreate.ok === false`면 화면 상태(`live`)와 무관하게 경고를 띄우도록 바꿨다(등록 시도 전에는 깜빡이지 않게).

검증(Playwright, iPhone 390 에뮬레이션, `ansim_create_room` 500 응답 스텁):
- 실패 → `.famlink-card.reg-fail` 「⚠️ 아직 서버에 방이 등록되지 않았어요」 + [🔄 다시 등록하기], QR·가족 링크·복구 코드 숨김, `Sync.roomExists === false`
- 스텁을 성공으로 바꾸고 [다시 등록하기] → `create_room` 재호출, 경고 사라짐, `roomExists === true`, 가족 링크 카드 복귀

### ② 자녀·요양보호사 화면 14px 미만 글씨 제거
- `style.css`의 중복 규칙 `.card h3 .side{font-size:13px}`(1939행, 앞의 14px 규칙을 덮고 있었음) → 14px
- `.sb-msg`·`.dn-pick`·`details.set-fold>summary small`·`.pouch-hero .ph-sub`(13.5px) → 14px
- 파일 끝에 v6.7.1 블록 추가: `.side`·`.set-group>span`·`.wk-note`·`.cnt`·`.esc-plan`·`.rx-state`·`.dg-row`·`.vitals-tip`·`.pt-lab`·`.r-sub`·`.vadd-tip`·`.chip`·`.meal`·`.ph-pack`·`.pg-q`·`.pg-b span`·`.dose-sticky span`·`.vt-when`·`.va-s`·`.rc-chip`·`.al-go`·`.si-dday`·`.stat span`·`.cyc-btn`·`.cyc-lab`·`.pl-k`·`.pl-m`·`.ho-time`·`.ho-cv b`·`.ps-packs button`·`.wk-top span` → 14px
- 인쇄물(`.rep-*`, 진료 요약서·근무 일지)과 어르신 화면(원래 18px+)은 그대로

검증: 375/390/360 에뮬레이션 × 3모드 × 라이트·다크 × 보통·아주 크게 36조합에서 **14px 미만 0건**.

### ③ 복구 코드 [닫기] 한 번 탭으로 접기
`newroom-tip-off` 처리에서 첫 탭이 `App.nrTipArm`만 세우고 카드를 다시 크게 그리던 것을, 첫 탭에 바로 `ansim:newroom:{room}='min'`(접힌 한 줄)으로 바꿨다. 「보관하셨나요?」 되묻기는 접힌 한 줄의 [다시 보기]/[✅ 보관했어요]에서 이어진다.

검증: 첫 탭 → `.famlink-min` 한 줄 등장, 큰 카드·복구 코드 사라짐(2번째 탭 불필요).

### ④ '혼자 써요' — 기존 요양보호사 링크 끊기 버튼
- `solo-toggle`은 그대로 두고(자동으로 링크를 끊지 않음 — 코드도 자동 끊기 없음 확인), 카드에 안내 문구 추가: "이미 보낸 요양보호사 링크는 그대로 열려 있으니, 필요하면 아래에서 끊으세요."
- `[🔗 기존 요양보호사 링크 끊기]`(`data-a="solo-cutcare"`) 추가 → `askConfirm()`(앱 안 확인창, 위험 동작이라 [취소]에 먼저 초점) → `cutCareLink()`가 `c` 열쇠를 새로 발급하고 `ansim_push`로 설정을 올린 뒤 `ansim_room`으로 새 열쇠가 실제로 `caregiver`로 인식되는지 확인, 안 되면 `restoreTokens()`로 되돌린다.
- 자녀(방 주인)·온라인일 때만 동작. 보기 전용 링크에서는 `VIEW_OK`에 없어 눌리지 않는다.

검증: 켤 때 `tokens.c` 불변 / 버튼·확인창 문구 / [취소] 시 열쇠 불변 / [링크 끊기] 시 `c` 새 값 + 가족 열쇠 불변 + 서버 전송 페이로드에 새 열쇠 포함.

## 3. 배포 직전 모바일 전수 검증 결과

- **모바일 에뮬레이션**: iPhone 375×812·390×844, Android 360×800 (`isMobile`, `hasTouch`, DPR 3, iOS/Android UA)
- 3모드 × 라이트·다크 × 보통·아주 크게 = **36조합**: JS 오류 0 · 가로 넘침 0 · 글자 잘림 0 · 44px 미만 터치 대상 0 · 다크 대비 4.5:1 미만 0 · 14px 미만 0 · `undefined`/`NaN` 0
- **깊은 화면 감사**(`tests/v65` 방식, 탭+시트+문의+관리자, 360/390 × 라이트/다크 × 보통/아주 크게): 전 조합 통과
- **터치 상호작용**(실제 `tap()`): 탭 전환 4개, 어르신 [약 먹었어요], 설정 시트 열기·닫기, 공유 시트 열기·닫기, 방 초기화 확인창 열기·[취소] — iPhone 375·Android 360 × 라이트·다크 60/60 통과
- **서비스워커 오프라인**: `ansim-v671-1` 캐시 13개 항목, 오프라인 새로고침에서 앱 껍데기(10,324자)와 Pretendard까지 정상, 탭 이동 가능
- **정적 테스트**: `tests/security/static_check.py` 실패 0 · `tests/v63/verify_v63.py` 94/94 · `tests/v63/functional_v63.py` 23/23

## 4. 확인하지 못한 것
- 실물 iOS 기기(Safari) 잠금 화면 푸시, 카메라 촬영 왕복, 홈 화면 추가 후 실행 — 이 환경에서는 확인 불가
- 가족 푸시 구독이 아직 0건이라 실제 알림 도달은 미검증
