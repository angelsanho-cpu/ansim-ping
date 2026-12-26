/* ============================================================
   안심핑 v7.2 — 회원탈퇴 Edge Function (Supabase / Deno)
   ------------------------------------------------------------
   POST /functions/v1/ansim-account-delete
     Header: Authorization: Bearer <로그인한 사용자의 access_token>
     Body:   { "rooms": "delete" | "detach" }        (필수 — 기본값 없음)
               delete → 내가 소유(owner)한 방과 그 기록을 모두 삭제
               detach → 방·기록은 남기고 내 계정 연결(멤버 행)만 해제
                        (가족 링크를 가진 사람은 계속 사용, 다른 가족이 가족 링크로 다시 귀속 가능)

   하는 일
     1) 사용자 JWT 검증  (GET /auth/v1/user → user.id)
     2) 방 처리          (service_role 로 ansim_room_members · ansim_ping_rooms 정리)
     3) 카카오 연결 끊기 (auth.identities 의 provider='kakao' → kapi.kakao.com/v1/user/unlink)
        ※ 이메일 계정이면 건너뜀. 실패는 기록만 하고 탈퇴는 진행(응답의 kakao 값으로 구분)
     4) 계정 삭제        (DELETE /auth/v1/admin/users/{id}, service_role)

   필요한 시크릿: KAKAO_ADMIN_KEY (카카오 개발자 콘솔 > 앱 설정 > 일반 > 앱 키 > Admin 키)
     ※ 클라이언트·저장소에 넣지 않습니다. 시크릿이 없으면 카카오 연결 끊기만 건너뜁니다(kakao:'no_key').
   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 는 Supabase 가 자동으로 넣어 줍니다.

   ※ 이 파일을 고쳤으면 **재배포**해야 라이브에 반영됩니다:
      supabase functions deploy ansim-account-delete --project-ref dvguhjohruxjlynysams
   ============================================================ */

const VERSION = 'v1.0';
const SUPA_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const KAKAO_ADMIN_KEY = Deno.env.get('KAKAO_ADMIN_KEY') || '';
const KAKAO_UNLINK = 'https://kapi.kakao.com/v1/user/unlink';

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

/* service_role 요청 (Supabase REST / Admin API) */
async function admin(path: string, init: RequestInit = {}): Promise<Response> {
  return await fetch(SUPA_URL + path, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: 'Bearer ' + SERVICE_KEY,
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> || {})
    }
  });
}

type Identity = { provider?: string; provider_id?: string };

/* 카카오 연결 끊기 — 성공 'unlinked' · 해당 없음/키 없음 'skipped' · 실패 'failed' */
async function unlinkKakao(uid: string): Promise<string> {
  let ids: Identity[] = [];
  try {
    const r = await admin('/auth/v1/admin/users/' + encodeURIComponent(uid));
    if (r.ok) {
      const u = await r.json().catch(() => ({}));
      ids = Array.isArray(u && u.identities) ? u.identities : [];
    }
  } catch (_) { /* 아래에서 identities 조회 실패를 건너뜀으로 처리 */ }
  const kakao = ids.find((x) => x && x.provider === 'kakao' && x.provider_id);
  if (!kakao) return 'skipped';
  if (!KAKAO_ADMIN_KEY) return 'no_key';
  try {
    const res = await fetch(KAKAO_UNLINK, {
      method: 'POST',
      headers: {
        Authorization: 'KakaoAK ' + KAKAO_ADMIN_KEY,
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8'
      },
      body: 'target_id_type=user_id&target_id=' + encodeURIComponent(String(kakao.provider_id))
    });
    return res.ok ? 'unlinked' : 'failed';
  } catch (_) {
    return 'failed';
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  if (!SUPA_URL || !SERVICE_KEY) return json({ ok: false, error: 'not_configured' }, 500);

  /* 1) 사용자 JWT 검증 */
  const authz = req.headers.get('authorization') || '';
  const token = /^Bearer\s+(.+)$/i.exec(authz)?.[1] || '';
  if (!token) return json({ ok: false, error: 'login_required' }, 401);
  let uid = '';
  try {
    const ur = await fetch(SUPA_URL + '/auth/v1/user', {
      headers: { apikey: SERVICE_KEY, Authorization: 'Bearer ' + token }
    });
    if (!ur.ok) return json({ ok: false, error: 'invalid_token' }, 401);
    const u = await ur.json().catch(() => ({}));
    uid = String((u && u.id) || '');
  } catch (_) {
    return json({ ok: false, error: 'auth_unreachable' }, 503);
  }
  if (!uid) return json({ ok: false, error: 'invalid_token' }, 401);

  /* 2) 방 처리 선택 */
  let body: { rooms?: string } = {};
  try { body = await req.json(); } catch (_) { body = {}; }
  const mode = String(body && body.rooms || '');
  if (mode !== 'delete' && mode !== 'detach') {
    return json({ ok: false, error: 'rooms_choice_required' }, 400);
  }

  let roomsDeleted = 0;
  let detached = 0;
  try {
    if (mode === 'delete') {
      /* 내가 소유(owner·active)한 방 — 기록·푸시 구독·멤버 행은 FK cascade 로 함께 지워집니다 */
      const mr = await admin('/rest/v1/ansim_room_members?user_id=eq.' + encodeURIComponent(uid) +
        '&role=eq.owner&status=eq.active&select=room_id');
      const rows = mr.ok ? await mr.json().catch(() => []) : [];
      const ids: string[] = (Array.isArray(rows) ? rows : [])
        .map((x: { room_id?: string }) => String(x && x.room_id || ''))
        .filter((s: string) => /^[a-z0-9]{4,24}$/.test(s));
      if (ids.length) {
        const dr = await admin('/rest/v1/ansim_ping_rooms?id=in.(' + ids.join(',') + ')', {
          method: 'DELETE',
          headers: { Prefer: 'return=representation' }
        });
        if (dr.ok) {
          const gone = await dr.json().catch(() => []);
          roomsDeleted = Array.isArray(gone) ? gone.length : ids.length;
        } else {
          return json({ ok: false, error: 'room_delete_failed', status: dr.status }, 502);
        }
      }
    }
    /* 남은 멤버 행 정리 — delete 모드에서는 소유하지 않은 방(guardian·viewer) 연결,
       detach 모드에서는 모든 방 연결을 해제합니다 */
    const lr = await admin('/rest/v1/ansim_room_members?user_id=eq.' + encodeURIComponent(uid), {
      method: 'DELETE',
      headers: { Prefer: 'return=representation' }
    });
    if (lr.ok) {
      const left = await lr.json().catch(() => []);
      detached = Array.isArray(left) ? left.length : 0;
    }
  } catch (_) {
    return json({ ok: false, error: 'room_cleanup_failed' }, 502);
  }

  /* 3) 카카오 연결 끊기 (실패해도 탈퇴는 진행) */
  const kakao = await unlinkKakao(uid);

  /* 4) 계정 삭제 */
  let userDeleted = false;
  try {
    const dr = await admin('/auth/v1/admin/users/' + encodeURIComponent(uid), { method: 'DELETE' });
    userDeleted = dr.ok;
  } catch (_) { userDeleted = false; }
  if (!userDeleted) {
    return json({ ok: false, error: 'user_delete_failed', rooms_deleted: roomsDeleted, detached, kakao }, 502);
  }

  return json({ ok: true, rooms: mode, rooms_deleted: roomsDeleted, detached, kakao, user_deleted: true });
});

/* VERSION 은 배포 확인용 (응답 헤더에 보냄) */
export const __version = VERSION;
