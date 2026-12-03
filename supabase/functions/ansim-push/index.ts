/* ============================================================
   안심핑 v5.9 — 웹 푸시 Edge Function (Supabase / Deno)
   ------------------------------------------------------------
   v5.9: 미복용 리마인드(크론)를 요양보호사 폰에도 보낼 수 있습니다(방 설정 care.toCare).
         조용한 시간·처방 종료일은 SQL(ansim_push_due v5.9)이 걸러 냅니다.
   ※ 이 파일을 고쳤으면 **재배포**해야 라이브에 반영됩니다:
      supabase functions deploy ansim-push --project-ref dvguhjohruxjlynysams
   ------------------------------------------------------------
   POST /functions/v1/ansim-push
     { mode: 'test',  room, token }                     → 내 기기(내 역할)로 시험 알림
     { mode: 'event', room, token, event, slot, label, who, to, exclude }
                                                        → 복약 기록·못 먹음 등 가족에게 알림
     { mode: 'cron' }  + 헤더 x-ansim-cron: <ANSIM_CRON_SECRET>
                                                        → 미복용 방 리마인드(스케줄)
   필요한 시크릿:
     VAPID_PUBLIC_KEY, VAPID_PRIVATE_JWK, VAPID_SUBJECT(선택), ANSIM_CRON_SECRET
   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 는 Supabase 가 자동으로 넣어 줍니다.
   ============================================================ */

import { encryptPayload, vapidAuthorization } from './push_crypto.ts';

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
async function sendTo(subs: Sub[], payload: unknown, exclude: string): Promise<SendResult> {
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
          'TTL': '86400',
          'Urgency': 'normal'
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
  if (!role) return json({ ok: false, error: 'unauthorized' }, 403);

  const mode = clean(b.mode, 10) || 'event';
  if (mode === 'test') {
    const subs = await subsOf(room, role);
    const r = await sendTo(subs, {
      title: '🔔 안심핑 테스트 알림',
      body: '이 기기로 푸시가 잘 와요 · ' + kstNow().hm,
      url: '?room=' + room,
      tag: 'ansim-test-' + room
    }, '');
    /* v5.8 ...r 의 ok(보낸 건수)가 ok:true 를 덮어 앱이 실패로 보던 것 — 건수는 sent 로 */
    return json({ ok: true, mode: 'test', devices: subs.length, sent: r.ok, failed: r.failed, removed: r.removed, skipped: r.skipped });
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
  return json({ ok: true, mode: 'event', event: event, to: to, devices: subs.length, sent: r.ok, failed: r.failed, removed: r.removed, skipped: r.skipped });
}

/* ---------------- 크론 — 미복용 리마인드 ---------------- */
async function handleCron(req: Request): Promise<Response> {
  if (!CRON_SECRET || req.headers.get('x-ansim-cron') !== CRON_SECRET) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }
  const r = await rest('/rest/v1/rpc/ansim_push_due', {
    method: 'POST',
    body: JSON.stringify({ p_grace_min: 15, p_window_min: 180 })
  });
  if (!r.ok) return json({ ok: false, error: 'due query failed', status: r.status }, 500);
  const due = await r.json().catch(() => []);
  const list = Array.isArray(due) ? due : [];
  const total: SendResult = { ok: 0, failed: 0, removed: 0, skipped: 0 };
  const sentRooms: string[] = [];

  for (const d of list) {
    const room = clean(d.room, 24);
    if (!room) continue;
    /* v5.9 조용한 시간 · 처방 종료일은 SQL(ansim_push_due)이 이미 걸러 냅니다.
       여기서는 요양보호사 수신 선택(toCare)만 추가로 처리합니다. */
    const toCare = !!(d as Record<string, unknown>).toCare;
    const roles: string[] = toCare ? ['family', 'caregiver'] : ['family'];
    const who = d.noname ? '복약 체크' : (clean(d.elder, 20) ? clean(d.elder, 20) + ' 어르신' : '어르신');
    const label = slotLabelOf(clean(d.slot, 8), clean(d.label, 20));
    for (const role of roles) {
      const subs = await subsOf(room, role);
      if (!subs.length) continue;
      const res = await sendTo(subs, {
        title: '💊 ' + label + ' 드실 시간이에요',
        body: who + ' · ' + clean(d.dueAt, 5) + ' · 아직 기록이 없어요',
        url: '?room=' + room,
        tag: 'ansim-remind-' + room + '-' + clean(d.slot, 8)
      }, '');
      total.ok += res.ok; total.failed += res.failed; total.removed += res.removed;
    }
    sentRooms.push(room + ':' + clean(d.slot, 8));
  }

  return json({ ok: true, mode: 'cron', due: list.length, sentRooms: sentRooms, sent: total.ok, failed: total.failed, removed: total.removed });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);
  if (!meOk()) return json({ ok: false, error: 'server not configured (VAPID secrets missing)' }, 503);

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
    return json({ ok: false, error: String((e && (e as Error).message) || e) }, 500);
  }
});
