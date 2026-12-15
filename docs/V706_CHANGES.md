# 안심핑 v7.0.6 — 한 줄 후기 (후기 벽 · 후기 모달 · 성공 순간 1회 부탁 · 관리자 승인)

2026-12-15 · 정적 자원 `v=118` · 캐시 `ansim-v706-1` · 빌드 `v7.0.6`

## 왜

후기가 0건이면 "써 본 사람이 없다"는 사실이 그대로 보여야 하고, 후기를 모아도
**승인 전에는 절대 첫 화면에 나가면 안 된다**. 그래서 세 앱(안심핑·작심삼공일·여행 콘솔)이
같은 표를 쓰되, 앱은 **공개 뷰만 읽고**, 승인은 기존 1:1 문의와 같은 2시간 입장권으로 한다.
가짜 후기·가짜 이용자 수는 어디에도 쓰지 않는다.

## 서버 — `supabase/app_reviews_v1.sql` (적용 완료 · 2026-12-15)

| 대상 | 내용 |
|---|---|
| `public.app_reviews` | `id`(uuid) · `app_id`('ansim-ping'/'jaksim301'/'travel-console') · `stars`(1~5) · `content`(2~160자) · `role` · `display_month`(기본 `2026년 12월`) · `consent_public`(기본 true) · `improvement_note`(비공개) · `is_event` · `approved`(기본 false) · `created_at` |
| RLS | `anon`/`authenticated`는 **insert만**. `with check (approved = false and is_event = false)`. 표 select/update/delete는 권한 회수로 차단 |
| `public.public_app_reviews` | `approved = true and consent_public = true`만 · 8칸(`id, app_id, stars, content, role, display_month, is_event, created_at`)만. `improvement_note` 없음. anon/authenticated select 허용 |
| `review_admin_list(p_token, p_app default 'all')` | 입장권 확인(`support__admin_tok`) 후 최신 300건 — 미승인·비공개·아쉬운 점까지 |
| `review_admin_update(p_token, p_id, p_approved, p_is_event)` | null을 넘긴 칸은 그대로. 승인/숨김·이벤트 표시 |

실제 호출로 확인한 것(2026-12-15): 표 직접 select 401 `permission denied` · `approved:true` insert 401 `new row violates row-level security policy` · 정상 insert 201(공개 뷰에는 안 보임) → 관리자 승인 → 노출 → `is_event` 토글 → 반영 → 승인 취소 → 숨김 · `improvement_note` 컬럼 조회 400(뷰에 없음) · 잘못된 토큰 401 `admin auth`. 검증용 행·임시 입장권은 삭제했다(표 0건).

## 앱 — 안심핑

- **후기 벽 `#review-wall`** : 첫 화면(방이 없을 때) 맨 아래, 안내 링크 위. `public_app_reviews?app_id=eq.ansim-ping&limit=3` 한 번만 조회. 카드에는 별점(★·`aria-label`), 한 줄, 역할, 월, `🎁 이벤트 참여 후기` 배지. 0건이면 `아직 첫 후기를 기다리고 있어요. 써보신 분의 한 줄이 이 자리의 첫 번째가 됩니다.` + `[한 줄 후기 남기기 (30초)]`. 실패하면 `후기를 불러오지 못했어요…` + `[다시 불러오기]`(가짜로 채우지 않음). 서버가 3건 넘게 보내도 화면은 3장까지.
- **후기 모달** : 별점 1~5(48px 버튼) · 한 줄 2~160자(글자 수 표시) · 역할 4지선다 · 첫 화면 공개 동의 2지선다(**직접 골라야 전송**) · 선택 입력 `아쉬웠던 점 한 줄 (비공개)`. 검증 실패는 시트 안 한 줄 안내. 성공 시 `소중한 한 줄 고맙습니다! 확인 후 첫 화면에 반영돼요.` + 닫기.
- **보내는 값** : `app_id, stars, content, role, consent_public, improvement_note, approved:false, is_event:false` — 승인·이벤트는 앱이 스스로 켜지 않는다(서버 RLS가 한 번 더 막음).
- **성공 순간 1회 부탁** : `recordSlotTake()`(모든 복약 체크가 지나는 길목) 뒤에 `rvAskAfterRecord()` → `복약 확인이 기록됐어요` 띠 + `[한 줄 남기기]`/`[나중에]`. 보기 전용·데모 방은 제외. 닫거나 후기 모달을 열면 `ansim:review:ask`에 기록해 이 기기에서는 다시 묻지 않고, 남기면 `ansim:review:done`.
- **관리자**(`admin.html` / `admin.js?v=6`) : `🛠️ 1:1 문의` / `⭐ 한 줄 후기 승인` 탭. 앱 필터(전체·안심핑·작심삼공일·여행 콘솔), 상태 필터(미승인·승인됨·전체), 카드에서 `[첫 화면에 올리기]`·`[첫 화면에서 숨기기]`·`[🎁 이벤트 참여 표시]`, 비공개 아쉬운 점 표시, 미승인 건수 배지. 로그인·입장권은 기존 그대로(2시간, 메모리 보관).

## 검사

- `tests/v706/test_v706.py` — 65개 통과: 빈 상태 문장·버튼 · 가짜 숫자 없음 · 모달 검증(별점→글자→역할→공개 동의 순서)와 전송 값 · 최대 3장·이벤트 표기 · 첫 복약 기록 직후 부탁/닫기/새로고침 뒤 안 물음 · 360·390px 넘침 0 · 44px · 대비 4.5:1 · JS 오류 0.
- `tests/v705/test_v705.py` 94개 통과(회귀), `tests/security/static_check.py` 실패 0.

## 남은 것

- 실제 후기는 운영자가 `admin.html` → `⭐ 한 줄 후기 승인`에서 승인해야 첫 화면에 나온다(현재 0건 — 정직한 빈 상태).
- 여행 콘솔 앱 화면에는 후기 벽을 넣지 않았다(브리프: 현재 v3.5.7 작업 중이라 건드리지 않음). 표·관리자에는 `travel-console` 자리가 준비돼 있다.
