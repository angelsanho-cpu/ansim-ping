# 💊 안심핑 — 어르신 복약·돌봄 공유 링크

요양보호사는 **큰 버튼 한 번**, 자녀는 **실시간 확인**. 앱 설치 없이 카톡 링크 하나로 열립니다.

- 라이브: https://angelsanho-cpu.github.io/ansim-ping/
- 두 화면 동시 보기: https://angelsanho-cpu.github.io/ansim-ping/preview.html?room=ansimdemo
- 만든 목적: 60~70대 요양보호사가 5초 안에 오늘 복약을 체크하고, 40~50대 자녀가 같은 화면에서 바로 확인

## 화면 두 가지

| 링크 | 누가 | 무엇을 |
|---|---|---|
| `?room=방번호&mode=caregiver` | 요양보호사 | 아침·점심·저녁·취침전 복약 체크, 필요시 약, 컨디션, 오늘 일정 완료 |
| `?room=방번호&mode=family` | 자녀 | 오늘 진행률·타임라인 확인, 약 설정(식전/식후·필요시 약), 방문목욕·병원 일정, 링크 복사 |

방은 첫 화면의 **[새로 시작하기]** 로 만들고, 각 화면 오른쪽 위 🔗 에서 두 링크를 복사해 카톡으로 보냅니다.

## 설계 원칙

- 기본 글자 18px, 요양보호사 버튼은 높이 116px·글자 23px (엄지 한 번)
- 복약 완료는 **초록 채움 + `✓ 08:15 완료`**, 미체크는 흰 바탕 + `체크 전` — 색만이 아니라 글자로도 구분
- 화면 폭 최대 480px, 세로 한 줄 흐름. 한 화면에 결정 하나
- 오타 입력 없이 쓰도록 메모는 **칩 버튼**(식사 잘하심·어지러워하심·물 적게 드심…)
- 필요시 약은 누를 때마다 횟수·시각이 쌓이고, 잘못 눌렀으면 ↺ 로 하루 기록을 되돌림

## 동기화 (실제 동작, 2026-11-30 검증)

앱은 아래 순서로 연결을 시도하고, 지금 어느 단계인지 오른쪽 위 칩에 표시합니다.

1. **Supabase — 지금 쓰는 경로.** 같은 프로젝트의 `ansim_ping_rooms` 테이블에 방 1개를 행 1개로 두고
   이벤트 배열(`ops`)을 저장합니다. 다른 기기의 기록은 4초 주기 조회로 따라잡습니다.
2. **ntfy 실시간** — Supabase에 접근할 수 없을 때. 방 번호별 토픽(`ansimping-방번호`)을 스트림으로 받습니다.
3. **기기 저장** — 네트워크가 없으면 `localStorage` + 탭 간 BroadcastChannel. 칩이 `이 기기 저장` 으로 바뀝니다.

이벤트는 `{id, t, k, date, ...}` 형태의 작은 기록이고, 화면은 이 기록들을 시간순으로 접어서 상태를 만듭니다
(`slot` 복약, `prn` 필요시 약, `mood` 컨디션, `chips`/`memo` 메모, `task` 일정 완료, `config` 약 설정, `sched` 일정).
같은 이벤트 id는 한 번만 반영되므로, 여러 기기가 동시에 써도 중복되지 않습니다.

### DB 준비 (이미 완료)

`supabase/ansim_ping_rooms.sql` 참고. 테이블 `ansim_ping_rooms`(id text PK, ops jsonb, created_at, updated_at),
RLS 켜짐 + 전체 허용 정책 `ansim_public_all`, `anon`/`authenticated`에 select·insert·update 권한.
기존 `portal_*` 테이블과 데이터는 그대로입니다.

## 파일

```
index.html      화면 틀
style.css       큰 글씨·큰 버튼 스타일
app.js          상태 계산 · 화면 · 동기화
preview.html    두 화면을 폰 크기(390px)로 나란히 보는 검수용 페이지 (?only=caregiver|family 로 한 화면만)
manifest.webmanifest, icon-*.png   홈 화면 추가용
supabase/ansim_ping_rooms.sql      Supabase 테이블·정책·권한 SQL
preview_both.png                     두 화면 나란히 (390px)
preview_caregiver.png / preview_caregiver_bottom.png
preview_family.png / preview_family_bottom.png
```

## 주의

- 이 서비스는 가족과 돌봄 인력 간 **확인 기록용**이며 의학적 진단·처방을 대신하지 않습니다.
- 방 번호를 아는 사람은 내용을 볼 수 있습니다(로그인 없음). 실제 환자 정보로 쓰기 전에는 방 정책을 좁히거나
  Supabase Auth로 방마다 접근을 나누세요.
- 데이터가 쌓이면 `ops` 배열이 길어집니다. 하루 단위로 정리(스냅샷)하는 후속 작업이 필요합니다.
