/* ============================================================
   안심핑 v5.0 — Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) 순수 구현
   ------------------------------------------------------------
   외부 라이브러리 없이 Deno/브라우저 공통 Web Crypto 만 씁니다.
   이 파일에는 Deno 전용 코드가 없어서, 브라우저에서 그대로 시험할 수 있습니다.
   (supabase/functions/ansim-push/index.ts 가 이 파일을 불러 씁니다)
   ============================================================ */

const TE = new TextEncoder();

export function b64uEncode(bytes) {
  let s = '';
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function concatBytes() {
  let len = 0, i;
  for (i = 0; i < arguments.length; i++) len += arguments[i].length;
  const out = new Uint8Array(len);
  let at = 0;
  for (i = 0; i < arguments.length; i++) { out.set(arguments[i], at); at += arguments[i].length; }
  return out;
}

/* HKDF-Extract(salt, ikm) → HKDF-Expand(info, length) 을 Web Crypto 로 한 번에 */
async function hkdf(ikm, salt, info, bits) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const out = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt, info: info },
    key,
    bits
  );
  return new Uint8Array(out);
}

/* RFC 8291 §3.4 — 구독 키(p256dh)로 aes128gcm 본문을 만듭니다.
   돌려주는 값은 그대로 POST body 로 보냅니다. */
export async function encryptPayload(payloadString, p256dhB64, authB64) {
  const uaPublic = b64uDecode(p256dhB64);
  const authSecret = b64uDecode(authB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('bad p256dh');
  if (authSecret.length !== 16) throw new Error('bad auth');

  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));

  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaKey }, asKeys.privateKey, 256
  ));

  /* IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0" || ua_public || as_public, 32) */
  const ikm = await hkdf(
    shared,
    authSecret,
    concatBytes(TE.encode('WebPush: info\0'), uaPublic, asPublic),
    256
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, TE.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(ikm, salt, TE.encode('Content-Encoding: nonce\0'), 96);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  /* 본문 마지막 0x02 = 마지막 레코드 표시(padding 구분자) */
  const plain = concatBytes(TE.encode(String(payloadString)), new Uint8Array([2]));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 }, key, plain
  ));

  /* 헤더: salt(16) | rs(4, 4096) | idlen(1, 65) | as_public(65) */
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = 65;
  header.set(asPublic, 21);
  return concatBytes(header, ct);
}

/* RFC 8292 VAPID — ES256 JWT (aud=푸시 서비스 주소, exp=12시간 뒤) */
export async function vapidAuthorization(endpoint, publicKeyB64, privateJwk, subject) {
  const aud = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const claims = {
    aud: aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject || 'mailto:angelsanho@gmail.com'
  };
  const signingInput = b64uEncode(TE.encode(JSON.stringify(header))) + '.' +
    b64uEncode(TE.encode(JSON.stringify(claims)));
  const jwk = typeof privateJwk === 'string' ? JSON.parse(privateJwk) : privateJwk;
  const key = await crypto.subtle.importKey(
    'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key, TE.encode(signingInput)
  ));
  return 'vapid t=' + signingInput + '.' + b64uEncode(sig) + ', k=' + publicKeyB64;
}
