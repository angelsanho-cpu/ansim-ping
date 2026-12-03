# 안심핑 v5.0 — 🔔 무료 웹 푸시 알림 설치 안내

앱을 닫아 두어도 **잠금 화면**에 알림이 오게 합니다. ntfy 앱 설치도, 공개 토픽도,
유료 알림톡도 필요 없는 **0원** 방식이에요.
브라우저 표준 **Web Push(RFC 8291 · RFC 8292 VAPID)** 를 그대로 씁니다.

```
[폰 브라우저]                     [Supabase]                        [푸시 서비스]
  이 기기 켜기 ──구독 저장──▶  ansim_push_subs 테이블        (FCM / Mozilla / Apple)
  복약 체크   ──이벤트────▶  Edge Function ansim-push ──암호화 발송──▶  잠금 화면 🔔
  (매 10분 크론)            ansim_push_due → 미복용 방
```

- 알림을 누르면 **그 방**이 열립니다. 방 열쇠는 그 기기 저장소에 있고, 푸시 본문에는
  열쇠를 넣지 않습니다.
- 알림 본문에는 **약 시간·복약칸**만 넣고, 성함은 앱의 [알림에 성함 넣지 않기] 설정을
  따릅니다.
- 구독이 실패하거나 함수가 아직 배포 전이어도 **복약 기록·화면은 그대로** 동작합니다.
  (앱은 조용히 넘어가고, [🧪 내 폰으로 테스트]만 이 기기 미리보기로 대신 보여 줍니다)

---

## 0. 준비물

| 무엇 | 어디서 |
|---|---|
| Supabase 프로젝트 (현재 `dvguhjohruxjlynysams`) | 이미 사용 중 |
| VAPID 공개키 · 비밀키 | 이 저장소 밖 `scratch/ansim_vapid_keys.json` (2026-12-03 생성) |
| Supabase CLI | `npm i -g supabase` 또는 `npx supabase` |

> ⚠️ **비밀키는 절대 GitHub에 올리지 마세요.** 이 저장소는 공개입니다.
> `scratch/ansim_vapid_keys.json` 은 저장소 밖에 있고, `.gitignore` 로도 막아 두었습니다.
> 비밀키를 잃어버리면 새로 만들면 됩니다(아래 5번). 새로 만들면 **모든 기기가 다시 켜야** 합니다.

---

## 1. SQL 실행 (한 번)

Supabase 대시보드 → **SQL Editor** → 아래 파일 전체를 붙여넣고 **Run**.

```
supabase/ansim_ping_v50_push.sql
supabase/ansim_ping_v55_push_fix.sql   ← v5.5 필수, 반드시 v50 바로 다음에
supabase/ansim_ping_v56_hardening.sql  ← v5.6 운영 안전장치(인덱스·보유기간 정리·사용량·방 생성 한도), 마지막
```

> ⚠️ **v5.5 필수 보정** — `v50_push.sql` 만 실행하면 알림이 한 번도 울리지 않습니다(PostgreSQL 16 재현).
> 구독 저장 함수가 `p256dh` 오타로 매번 `column "p256dh" does not exist` 오류를 내고,
> 미복용 리마인드는 조각 설정 기록이 하나라도 뒤에 오면 0건이 됩니다.
> `ansim_ping_v55_push_fix.sql` 이 두 함수를 고치고, 격일·주 1회 약과 '체크 후 취소'까지 앱과 같게 판단합니다.
> 앱도 v5.5(`app.js?v=72`)부터 매개변수 이름 `p_p256dh` 로 보냅니다 — v5.4 앱은 서버를 고쳐도 404 가 납니다.
> v5.6(`app.js?v=73`)은 여기에 더해 인덱스·180일 정리 함수·방별 사용량 뷰·방 생성 한도 함수를 `ansim_ping_v56_hardening.sql` 로 추가합니다.

만드는 것:

- `ansim_push_subs` — 기기 구독(endpoint·p256dh·auth)을 방·역할별로 보관. RLS 켜고 정책 없음.
- `ansim_push_sent` — 같은 날 같은 약 리마인드를 두 번 보내지 않게 하는 기록.
- `ansim_push_subscribe` / `ansim_push_unsubscribe` — 방 열쇠를 확인한 뒤에만 저장·삭제.
- `ansim_push_due` — 크론이 부르는 "약 시각이 지났는데 기록이 없는 방" 목록 (service_role 전용).
- `ansim_push_fail` — 발송 실패 누적, 8번 연속 실패한 구독은 정리.

실행 뒤 확인:

```sql
select relname, relrowsecurity from pg_class
 where relname in ('ansim_push_subs','ansim_push_sent');   -- 둘 다 true
```

---

## 2. 시크릿 등록

`scratch/ansim_vapid_keys.json` 열어 값을 복사합니다.

```json
{
  "publicKey": "BBTu…(87자)",
  "privateJwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…", "d": "…" }
}
```

대시보드 → **Project Settings → Edge Functions → Secrets** (또는 CLI):

```bash
supabase secrets set \
  VAPID_PUBLIC_KEY='BBTu…' \
  VAPID_PRIVATE_JWK='{"kty":"EC","crv":"P-256","x":"…","y":"…","d":"…"}' \
  VAPID_SUBJECT='mailto:angelsanho@gmail.com' \
  ANSIM_CRON_SECRET='(길고 무작위인 문자열 — 예: openssl rand -hex 24)' \
  --project-ref dvguhjohruxjlynysams
```

- `VAPID_PRIVATE_JWK` 는 **JSON 한 줄 전체**를 따옴표로 감싸 넣습니다(공백·줄바꿈 없이).
- `ANSIM_CRON_SECRET` 은 크론 호출 확인용입니다. 아무도 모르게 보관하세요.
- `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY` 는 Supabase 가 자동으로 넣어 줍니다.

---

## 3. Edge Function 배포

```bash
supabase functions deploy ansim-push \
  --project-ref dvguhjohruxjlynysams \
  --no-verify-jwt
```

- `--no-verify-jwt` 가 **필요합니다**. 앱은 `sb_publishable_…` 키를 쓰는데 이는 JWT 가 아니라서,
  JWT 검사를 켜 두면 브라우저 호출이 401 로 막힙니다.
  대신 함수 안에서 **방 열쇠(토큰)를 `ansim_role` 로 확인**하므로 아무나 보낼 수는 없습니다.
- 배포 뒤 주소: `https://dvguhjohruxjlynysams.supabase.co/functions/v1/ansim-push`

빠른 확인(터미널):

```bash
curl -s -X POST 'https://dvguhjohruxjlynysams.supabase.co/functions/v1/ansim-push' \
  -H 'Content-Type: application/json' \
  -d '{"mode":"test","room":"없는방","token":"xxxx"}'
# → {"ok":false,"error":"bad room or token"} 이면 정상 배포 (503 이면 시크릿 누락)
```

---

## 4. 크론 (미복용 리마인드)

Supabase 는 `pg_cron` + `pg_net` 으로 함수를 주기적으로 부를 수 있습니다.
SQL Editor 에서 한 번만 실행하세요. `<ref>`·`<secret>` 은 실제 값으로 바꿉니다.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'ansim-push-cron',
  '*/10 * * * *',                         -- 10분마다
  $$
  select net.http_post(
    url     := 'https://dvguhjohruxjlynysams.supabase.co/functions/v1/ansim-push',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-ansim-cron', '<ANSIM_CRON_SECRET>'),
    body    := '{"mode":"cron"}'::jsonb
  );
  $$
);
```

- 기본값: **약 시각 +15분**이 지났는데 오늘 기록이 없으면, **3시간 안쪽**일 때만 한 번 보냅니다.
  (밤새 밀린 알림을 아침에 몰아 보내지 않게)
- 같은 방·같은 날·같은 복약칸은 `ansim_push_sent` 로 한 번만 갑니다.
- 잠시 끄려면: `select cron.unschedule('ansim-push-cron');`

직접 확인:

```sql
select public.ansim_push_due();   -- 지금 보낼 목록(없으면 [])
```

---

## 5. VAPID 키 새로 만들기 (선택)

```bash
python3 - <<'PY'
import base64, json
from cryptography.hazmat.primitives.asymmetric import ec
k = ec.generate_private_key(ec.SECP256R1()); n = k.private_numbers(); p = n.public_numbers
b = lambda x: base64.urlsafe_b64encode(x).rstrip(b'=').decode()
x, y, d = p.x.to_bytes(32,'big'), p.y.to_bytes(32,'big'), n.private_value.to_bytes(32,'big')
print('PUBLIC:', b(b'\x04'+x+y))
print('JWK   :', json.dumps({'kty':'EC','crv':'P-256','x':b(x),'y':b(y),'d':b(d)}))
PY
```

- 공개키는 `app.js` 의 `VAPID_PUBLIC` 상수에 넣고 **정적 자원 버전(v=)** 을 올립니다.
- 비밀키는 시크릿만 바꿉니다. **저장소에는 절대 넣지 않습니다.**
- 키를 바꾸면 기존 구독은 무효가 됩니다 → 가족들이 [🔕 끄기] → [🔔 켜기] 를 한 번씩.

---

## 6. 앱에서 확인

1. 방을 가족(또는 요양보호사) 링크로 엽니다.
2. ⚙️ 설정 → **🔔 무료 푸시 알림 (이 기기)** → **[🔔 이 기기 푸시 알림 켜기]** → 브라우저 알림 **허용**.
3. **[🧪 내 폰으로 테스트]** → 잠금 화면에 알림이 오면 성공.
4. 다른 폰에서 약을 체크하거나, 약 시각이 지나도록 기록하지 않으면 알림이 옵니다.

> 아이폰: 사파리에서 열고 **공유(□↑) → 홈 화면에 추가** 후, 홈 화면 아이콘으로 다시 열어야
> 푸시를 켤 수 있습니다(iOS 16.4 이상). 사파리 탭 상태에서는 알림이 오지 않아요.

---

## 7. 문제가 생기면

| 증상 | 확인 |
|---|---|
| 앱에서 "서버에 저장하지 못했어요" | 1번 SQL(v50)을 실행했는지, 함수 배포 전인지 확인 |
| 테스트가 "이 기기 미리보기"만 뜸 | 함수 미배포(404) 또는 시크릿 누락(503). `supabase functions logs ansim-push` |
| 403 unauthorized | 방 열쇠(토큰)가 서버와 불일치 — 가족 링크로 다시 열기 |
| 알림이 410/404 로 실패 | 폰에서 구독이 지워짐 — 앱에서 [끄기] → [켜기] |
| 알림이 몇 분 늦음 | 폰 배터리 절약(삼성·샤오미 절전)에서 브라우저를 예외로 |
| 크론이 안 돔 | `ANSIM_CRON_SECRET` 과 `x-ansim-cron` 헤더가 같은지, `cron.job_run_details` 확인 |

로그:

```bash
supabase functions logs ansim-push --project-ref dvguhjohruxjlynysams
```

---

## 8. 비용·개인정보

- Web Push 자체는 **무료**입니다. 비용은 Supabase Edge Function 호출 수(무료 한도 넉넉)와
  DB 행 수뿐입니다.
- 저장하는 것: 푸시 주소(endpoint), 브라우저 공개키(p256dh), 인증 비밀(auth), 역할, 기기 UA.
  **성함·약 이름·전화번호는 저장하지 않습니다.**
- 알림 본문은 푸시 서비스로 갈 때 암호화(aes128gcm)되고, 서버 DB에는 남기지 않습니다.
- [🔕 알림 끄기] 를 누르면 이 기기 구독이 서버에서도 지워집니다. 방을 지우면 함께 지워집니다.
- 180일 지난 방은 기존 정리(v46·v47)로 사라지고, 구독도 cascade 로 함께 지워집니다.
