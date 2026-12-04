/* ============================================================
   안심핑 v6.2 — 웹 푸시 Edge Function (Supabase / Deno)
   ------------------------------------------------------------
   v6.2: 밤사이 요약에 '외 n건' 표시
   v6.0: ① 단계 알림(first → care → fam2) ② 「오늘 기록 0건」 안부 확인
         ③ 밤사이 놓친 약 요약 ④ 크론 실행 기록(ansim_cron_log)
         ⑤ 초대 링크 기한 확인(ansim_invite_state)
   ※ 이 파일을 고쳤으면 **재배포**해야 라이브에 반영됩니다:
      supabase functions deploy ansim-push --project-ref dvguhjohruxjlynysams
   ------------------------------------------------------------
   POST /functions/v1/ansim-push
     { mode: 'test',  room, token }                     → 내 기기(내 역할)로 시험 알림
     { mode: 'event', room, token, event, slot, label, who, to, exclude }
                                                        → 복약 기록·못 먹음 등 가족에게 알림
     { mode: 'cron' }  + 헤더 x-ansim-cron: <ANSIM_CRON_SECRET>
                                                        → 미복용 단계 알림 · 안부 · 밤사이 요약
   필요한 시크릿:
     VAPID_PUBLIC_KEY, VAPID_PRIVATE_JWK, VAPID_SUBJECT(선택), ANSIM_CRON_SECRET
   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 는 Supabase 가 자동으로 넣어 줍니다.
   ============================================================ */

import { encryptPayload, vapidAuthorization } from './push_crypto.ts';

const VERSION = 'v6.2';
const SUPA_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY') || '';
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_JWK') || '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') || 'mailto:angelsanho@gmail.com';
const CRON_SECRET = Deno.env.get('ANSIM_CRON_SECRET') || '';

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-ansim-cron',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const SLOT_LABEL: Record<string, string> = {
  fast: '아침 공복 약',
  am: '아침 약',
  lunch: '점심 약',
  dinner: '저녁 약',
  bed: '취침 전 약'
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function clean(s: unknown, max: number): string {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function kstNow(): { hm: string; day: string } {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    hm: p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()),
    day: d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate())
  };
}

function meOk(): boolean {
  return !!(SUPA_URL && SERVICE_KEY && VAPID_PUBLIC && VAPID_PRIVATE);
}

/* ---------------- Supabase REST (service_role) ---------------- */
async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    Authorization: 'Bearer ' + SERVICE_KEY,
    'Content-Type': 'application/json'
  };
  return await fetch(SUPA_URL + path, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> || {}) }
  });
}

async function roleOf(room: string, token: string): Promise<string> {
  const r = await rest('/rest/v1/rpc/ansim_role', {
    method: 'POST',
    body: JSON.stringify({ p_room: room, p_token: token })
  });
  if (!r.ok) return '';
  const v = await r.json().catch(() => '');
  return typeof v === 'string' ? v : '';
}

type Sub = { id: number; endpoint: string; p256dh: string; auth: string };

async function subsOf(room: string, role: string): Promise<Sub[]> {
  const q = '/rest/v1/ansim_push_subs?room_id=eq.' + encodeURIComponent(room) +
    '&role=eq.' + encodeURIComponent(role) + '&select=id,endpoint,p256dh,auth';
  const r = await rest(q);
  if (!r.ok) return [];
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

async function noteResult(id: number, ok: boolean, status: number): Promise<void> {
  try {
    if (ok) {
      await rest('/rest/v1/ansim_push_subs?id=eq.' + id, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ last_ok_at: new Date().toISOString(), fail_count: 0 })
      });
    } else if (status === 404 || status === 410) {
      /* 브라우저에서 구독을 지웠거나 만료 — 사본을 지웁니다 */
      await rest('/rest/v1/ansim_push_subs?id=eq.' + id, { method: 'DELETE' });
    } else {
      await rest('/rest/v1/rpc/ansim_push_fail', {
        method: 'POST',
        body: JSON.stringify({ p_id: id })
      });
    }
  } catch (_) { /* 기록 실패는 알림 발송 결과에 영향을 주지 않습니다 */ }
}

type SendResult = { ok: number; failed: number; removed: number; skipped: number };

/* ---------------- 실제 발송 ---------------- */
/* v6.1 메시지마다 유효 시간(TTL)·긴급도 — 폰이 꺼져 있다가 다음 날 '아침 약 드실 시간'이 뒤늦게 오지 않게.
   미복용 리마인드는 1시간, 안부·밤사이 요약은 3시간, 복용 소식은 6시간, 테스트는 10분 */
type SendOpt = { ttl?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' };
async function sendTo(subs: Sub[], payload: unknown, exclude: string, opt: SendOpt = {}): Promise<SendResult> {
  const ttl = String(Math.max(60, Math.min(86400, Math.round(opt.ttl || 21600))));
  const urgency = opt.urgency || 'normal';
  const bodyText = JSON.stringify(payload);
  const out: SendResult = { ok: 0, failed: 0, removed: 0, skipped: 0 };
  if (!subs.length) return out;

  await Promise.all(subs.map(async (s) => {
    if (exclude && s.endpoint === exclude) { out.skipped++; return; }
    try {
      const auth = await vapidAuthorization(s.endpoint, VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT);
      const body = await encryptPayload(bodyText, s.p256dh, s.auth);
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          'Authorization': auth,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          'TTL': ttl,
          'Urgency': urgency
        },
        body: body
      });
      if (res.ok) { out.ok++; await noteResult(s.id, true, res.status); }
      else {
        out.failed++;
        if (res.status === 404 || res.status === 410) out.removed++;
        await noteResult(s.id, false, res.status);
      }
    } catch (_) {
      out.failed++;
      await noteResult(s.id, false, 0);
    }
  }));

  return out;
}

/* ---------------- 알림 문구 (서버가 만듭니다) ---------------- */
function slotLabelOf(slot: string, label: string): string {
  const fromSlot = SLOT_LABEL[slot];
  if (fromSlot) return fromSlot;
  const l = clean(label, 20);
  if (!l) return '약';
  return /약$/.test(l) ? l : l + ' 약';
}

function eventMessage(event: string, slot: string, label: string, who: string, hm: string) {
  const lab = slotLabelOf(clean(slot, 8), label);
  const w = clean(who, 20) || '복약 체크';
  if (event === 'take') return { title: '💊 ' + lab + ' 복용', body: w + ' · ' + hm };
  if (event === 'skip') return { title: '💊 ' + lab + ' 못 먹음', body: w + ' · 앱에서 이유를 확인하세요' };
  if (event === 'thanks') return { title: '👏 자녀가 마음을 보냈어요', body: w };
  return { title: '🔔 안심핑 알림', body: w + ' · 새 소식이 있어요' };
}

/* ---------------- 이벤트/테스트 ---------------- */
async function handleEvent(b: Record<string, unknown>): Promise<Response> {
  const room = clean(b.room, 24).toLowerCase();
  const token = String(b.token == null ? '' : b.token);
  if (!/^[a-z0-9]{4,24}$/.test(room) || token.length < 4) {
    return json({ ok: false, error: 'bad room or token' }, 400);
  }
  const role = await roleOf(room, token);
  if (!role) return json({ ok: false, error: 'unauthorized', version: VERSION }, 403);

  /* v6.0 초대 링크 기한 확인 — 지난 열쇠로는 알림 요청도 받지 않습니다 */
  const inv = await rest('/rest/v1/rpc/ansim_invite_state', {
    method: 'POST',
    body: JSON.stringify({ p_room: room, p_token: token })
  });
  if (inv.ok) {
    const st = await inv.json().catch(() => null);
    if (st && st.expired === true) return json({ ok: false, error: 'invite expired', version: VERSION }, 403);
  }

  const mode = clean(b.mode, 10) || 'event';
  if (mode === 'test') {
    const subs = await subsOf(room, role);
    const r = await sendTo(subs, {
      title: '🔔 안심핑 테스트 알림',
      body: '이 기기로 푸시가 잘 와요 · ' + kstNow().hm,
      url: '?room=' + room,
      tag: 'ansim-test-' + room
    }, '', { ttl: 600, urgency: 'high' });
    /* v5.8 ...r 의 ok(보낸 건수)가 ok:true 를 덮어 앱이 실패로 보던 것 — 건수는 sent 로 */
    return json({ ok: true, mode: 'test', version: VERSION, devices: subs.length, sent: r.ok, failed: r.failed, removed: r.removed, skipped: r.skipped });
  }

  const event = clean(b.event, 12);
  if (['take', 'skip', 'thanks'].indexOf(event) < 0) {
    return json({ ok: false, error: 'bad event' }, 400);
  }
  const to = ['family', 'caregiver', 'senior'].indexOf(clean(b.to, 10)) >= 0 ? clean(b.to, 10) : 'family';
  if (event === 'thanks') {
    /* 마음은 어르신 폰으로 (구독이 있으면) */
  }
  const subs = await subsOf(room, to);
  const msg = eventMessage(event, clean(b.slot, 8), clean(b.label, 20), clean(b.who, 20), kstNow().hm);
  const r = await sendTo(subs, {
    title: msg.title,
    body: msg.body,
    url: '?room=' + room,
    tag: 'ansim-' + event + '-' + room + '-' + clean(b.slot, 8) + '-' + kstNow().day
  }, clean(b.exclude, 800));
  return json({ ok: true, mode: 'event', version: VERSION, event: event, to: to, devices: subs.length, sent: r.ok, failed: r.failed, removed: r.removed, skipped: r.skipped });
}

/* ---------------- v6.0 크론 — 단계 알림 · 안부 · 밤사이 요약 ---------------- */
async function rpc(name: string, body: unknown): Promise<any[]> {
  const r = await rest('/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(body || {}) });
  if (!r.ok) return [];
  const v = await r.json().catch(() => []);
  return Array.isArray(v) ? v : (v ? [v] : []);
}

const STAGES: { stage: string; grace: number; window: number }[] = [
  { stage: 'first', grace: 15, window: 240 },
  { stage: 'care', grace: 15, window: 300 },
  { stage: 'fam2', grace: 15, window: 360 }
];

async function handleCron(req: Request): Promise<Response> {
  if (!CRON_SECRET || req.headers.get('x-ansim-cron') !== CRON_SECRET) {
    return json({ ok: false, error: 'forbidden', version: VERSION }, 403);
  }
  const total: SendResult = { ok: 0, failed: 0, removed: 0, skipped: 0 };
  const notes: Record<string, number> = {};
  let dueTotal = 0;

  for (const st of STAGES) {
    const list = await rpc('ansim_push_due2', { p_stage: st.stage, p_grace_min: st.grace, p_window_min: st.window });
    dueTotal += list.length;
    for (const d of list) {
      const room = clean(d.room, 24);
      if (!room) continue;
      const toCare = !!d.toCare;
      const isCare = st.stage === 'care';
      const isFam2 = st.stage === 'fam2';
      /* 단계별 수신자 — 첫 알림은 자녀(+toCare면 요양보호사), 2단계는 요양보호사, 3단계는 자녀 */
      const roles: string[] = isCare ? ['caregiver'] : (isFam2 ? ['family'] : (toCare ? ['family', 'caregiver'] : ['family']));
      const label = slotLabelOf(clean(d.slot, 8), clean(d.label, 20));
      const mins = Number((d as Record<string, unknown>).mins || 0);
      for (const role of roles) {
        const subs = await subsOf(room, role);
        if (!subs.length) continue;
        /* v6.0 요양보호사 폰에는 성함을 숨기는 것이 기본 */
        const hideName = role === 'caregiver' ? ((d as Record<string, unknown>).nonameCare !== false) : !!d.noname;
        const who = hideName ? '복약 체크' : (clean(d.elder, 20) ? clean(d.elder, 20) + ' 어르신' : '어르신');
        const title = isCare
          ? '⏰ ' + label + ' 아직 기록이 없어요'
          : isFam2
            ? '⏰ ' + label + ' 확인이 필요해요'
            : '💊 ' + label + ' 드실 시간이에요';
        const body = isCare
          ? who + ' · ' + clean(d.dueAt, 5) + ' 약 시각 · ' + mins + '분 지남'
          : isFam2
            ? who + ' · ' + clean(d.dueAt, 5) + ' · ' + mins + '분째 기록 없음'
            : who + ' · ' + clean(d.dueAt, 5) + ' · 아직 기록이 없어요';
        const res = await sendTo(subs, {
          title: title,
          body: body,
          url: '?room=' + room,
          tag: 'ansim-' + st.stage + '-' + room + '-' + clean(d.slot, 8)
        }, '', { ttl: 3600, urgency: 'high' });
        total.ok += res.ok; total.failed += res.failed; total.removed += res.removed;
      }
    }
    notes[st.stage] = list.length;
  }

  /* 「오늘 기록 0건」 안부 확인 — 하루 한 번 */
  const nudge = await rpc('ansim_nudge_due', {});
  for (const n of nudge) {
    const room = clean(n.room, 24);
    if (!room) continue;
    const subs = await subsOf(room, 'family');
    if (!subs.length) continue;
    const who = n.noname ? '복약 체크' : (clean(n.elder, 20) ? clean(n.elder, 20) + ' 어르신' : '어르신');
    const res = await sendTo(subs, {
      title: '🫶 오늘 아직 소식이 없어요',
      body: who + ' · 복약 기록이 하나도 없어요. 안부를 한 번 여쭤봐 주세요',
      url: '?room=' + room,
      tag: 'ansim-nudge-' + room
    }, '', { ttl: 10800, urgency: 'normal' });
    total.ok += res.ok; total.failed += res.failed; total.removed += res.removed;
  }
  notes.nudge = nudge.length;

  /* 조용한 시간이 끝나면 밤사이 놓친 약 요약 — 하루 한 번 */
  const digest = await rpc('ansim_quiet_digest', {});
  for (const g of digest) {
    const room = clean(g.room, 24);
    if (!room) continue;
    const subs = await subsOf(room, 'family');
    if (!subs.length) continue;
    const who = g.noname ? '복약 체크' : (clean(g.elder, 20) ? clean(g.elder, 20) + ' 어르신' : '어르신');
    /* v6.1 SQL v61 은 실제로 놓친 칸이 있을 때만 돌려주고, 칸 목록(items)을 함께 줍니다 */
    const items: any[] = Array.isArray((g as Record<string, unknown>).items) ? (g as any).items : [];
    const n = Number((g as Record<string, unknown>).n || items.length || 0);
    /* v6.2 세 칸이 넘으면 '외 n건'을 붙임 */
    const names = items.slice(0, 3).map((x) => (x && x.yday ? '어젯밤 ' : '') + slotLabelOf(clean(x && x.slot, 8), clean(x && x.label, 20))).join(', ') +
      (items.length > 3 ? ' 외 ' + (items.length - 3) + '건' : '');
    const res = await sendTo(subs, {
      title: n ? '🌙 밤사이 기록 없는 약 ' + n + '건' : '🌙 밤사이 알림을 쉬었어요',
      body: who + ' · ' + (names ? names + ' · ' : '') + clean(g.from, 5) + '~' + clean(g.to, 5) + ' 조용한 시간이었어요. 지금 드셔도 되는지는 약사에게 확인해 주세요',
      url: '?room=' + room,
      tag: 'ansim-digest-' + room
    }, '', { ttl: 10800, urgency: 'normal' });
    total.ok += res.ok; total.failed += res.failed; total.removed += res.removed;
  }
  notes.digest = digest.length;

  /* 실행 기록 — 앱의 [크론 상태 확인]이 읽습니다 */
  await rest('/rest/v1/rpc/ansim_cron_note', {
    method: 'POST',
    body: JSON.stringify({ p_version: VERSION, p_stage: 'cron', p_due: dueTotal, p_sent: total.ok })
  });

  return json({ ok: true, mode: 'cron', version: VERSION, due: dueTotal, stages: notes, sent: total.ok, failed: total.failed, removed: total.removed });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);
  if (!meOk()) return json({ ok: false, error: 'server not configured (VAPID secrets missing)', version: VERSION }, 503);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch (_) {
    return json({ ok: false, error: 'bad json' }, 400);
  }

  try {
    if (clean(body.mode, 10) === 'cron') return await handleCron(req);
    return await handleEvent(body);
  } catch (e) {
    return json({ ok: false, error: String((e && (e as Error).message) || e), version: VERSION }, 500);
  }
});
