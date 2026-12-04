/* 안심핑 v6.3 SQL 시나리오 — PGlite(PostgreSQL)에서 실제 함수를 돌려 확인합니다.
   run.html 이 스키마(v63 포함)를 올린 뒤 이 파일을 불러와 run(db) 를 실행합니다. */

export const scenarios = [];

const K = (n) => String(n).padStart(2, '0');
function kstNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return { day: d.getUTCFullYear() + '-' + K(d.getUTCMonth() + 1) + '-' + K(d.getUTCDate()), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
const addDays = (day, n) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export async function run(db, dbq) {
  const rows = [];
  const q = dbq;
  const now = kstNow();
  const T = now.day;
  const step = (name, ok, detail) => rows.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) });

  const KEYS = { s: 'senior0001', c: 'caregiver1', f: 'family0001', v: 'view000001' };
  let seq = 0;
  const addOp = async (room, op) => {
    const id = 't' + (++seq) + '-' + room;
    await q('insert into public.ansim_ping_ops (room, op_id, op) values ($1,$2,$3::jsonb)', [room, id, JSON.stringify(op)]);
    return id;
  };
  const mkRoom = async (id, keys, cfgv) => {
    await q('insert into public.ansim_ping_rooms (id, ops, keys) values ($1, $2::jsonb, $3::jsonb)', [id, '[]', JSON.stringify(keys)]);
    if (cfgv) await addOp(id, { id: 'cfg' + (++seq), t: Date.now(), k: 'config', v: cfgv });
  };
  const expectError = async (sql, params, needle) => {
    try { await q(sql, params); return { ok: false, err: 'no error' }; }
    catch (e) { return { ok: String(e.message || e).includes(needle), err: String(e.message || e) }; }
  };
  const call = async (fn, params) => {
    const r = await q('select public.' + fn, params);
    return r.rows && r.rows[0] ? r.rows[0][Object.keys(r.rows[0])[0]] : null;
  };

  const baseCfg = {
    elder: '김순자',
    slots: { fast: { on: false }, am: { on: true }, lunch: { on: true }, dinner: { on: true }, bed: { on: true } },
    alarm: { fast: { on: false, time: '06:30' }, am: { on: true, time: '08:00' }, lunch: { on: true, time: '12:30' },
             dinner: { on: true, time: '19:00' }, bed: { on: true, time: '21:00' } }
  };

  /* 1) 역할 — 보기 열쇠 */
  await mkRoom('v63role', KEYS, baseCfg);
  step('역할 가족', (await call('ansim_role($1,$2)', ['v63role', KEYS.f])) === 'family');
  step('역할 요양보호사', (await call('ansim_role($1,$2)', ['v63role', KEYS.c])) === 'caregiver');
  step('역할 어르신', (await call('ansim_role($1,$2)', ['v63role', KEYS.s])) === 'senior');
  step('역할 보기(view)', (await call('ansim_role($1,$2)', ['v63role', KEYS.v])) === 'view');
  step('역할 없는 열쇠', (await call('ansim_role($1,$2)', ['v63role', 'zzzzzzzzzz'])) === '');

  /* 2) 보기 열쇠는 서버에서 쓰기 거절 */
  const wView = await expectError('select public.ansim_push($1,$2,$3::jsonb)', ['v63role', KEYS.v,
    JSON.stringify([{ id: 'viewop1', t: Date.now(), k: 'slot', date: T, slot: 'am', v: true }])], 'read-only');
  step('보기 열쇠 쓰기 거절(read-only)', wView.ok, wView.err);
  const wPurge = await expectError('select public.ansim_push($1,$2,$3::jsonb)', ['v63role', KEYS.v,
    JSON.stringify([{ id: 'viewop2', t: Date.now(), k: 'purge' }])], 'read-only');
  step('보기 열쇠 초기화 거절', wPurge.ok, wPurge.err);
  const nOpsView = (await q("select count(*)::int as n from public.ansim_ping_ops where room='v63role' and op_id like 'viewop%'")).rows[0].n;
  step('보기 열쇠 시도는 저장되지 않음', nOpsView === 0, 'n=' + nOpsView);

  /* 3) 요양보호사·가족은 그대로 저장 */
  const nC = await call('ansim_push($1,$2,$3::jsonb)', ['v63role', KEYS.c,
    JSON.stringify([{ id: 'careop1', t: Date.now(), k: 'slot', date: T, slot: 'am', v: true, by: 'caregiver' }])]);
  step('요양보호사 쓰기', nC === 1, 'n=' + nC);
  const nF = await call('ansim_push($1,$2,$3::jsonb)', ['v63role', KEYS.f,
    JSON.stringify([{ id: 'famop1', t: Date.now(), k: 'memo', date: T, v: '가족 메모' }])]);
  step('가족 쓰기', nF === 1, 'n=' + nF);
  const pullView = await call('ansim_pull($1,$2,$3,$4)', ['v63role', KEYS.v, 0, 300]);
  step('보기 열쇠는 읽기 가능', !!(pullView && pullView.ops && pullView.ops.length >= 2), 'ops=' + (pullView && pullView.ops ? pullView.ops.length : -1));

  /* 4) 열쇠 교체 때 v 보존 */
  const tNew = Date.now() + 5;
  await call('ansim_push($1,$2,$3::jsonb)', ['v63role', KEYS.f, JSON.stringify([
    { id: 'rot1', t: tNew, k: 'config', v: { tokens: { s: KEYS.s, c: 'newcare001', f: KEYS.f } } }
  ])]);
  let krow = (await q("select keys from public.ansim_ping_rooms where id='v63role'")).rows[0].keys;
  step('열쇠 교체 뒤에도 보기 열쇠 유지', krow.v === KEYS.v, JSON.stringify(krow));
  step('열쇠 교체 반영(요양보호사)', krow.c === 'newcare001', krow.c);
  await call('ansim_push($1,$2,$3::jsonb)', ['v63role', KEYS.f, JSON.stringify([
    { id: 'rot2', t: Date.now() + 10, k: 'config', v: { tokens: { s: KEYS.s, c: 'newcare001', f: KEYS.f, v: 'newview001' } } }
  ])]);
  krow = (await q("select keys from public.ansim_ping_rooms where id='v63role'")).rows[0].keys;
  step('새 보기 열쇠로 교체', krow.v === 'newview001', krow.v);

  /* 5) 방 만들기 — v 열쇠 */
  const cr = await call('ansim_create_room($1,$2::jsonb)', ['v63new1', JSON.stringify(KEYS)]);
  const nk = (await q("select keys from public.ansim_ping_rooms where id='v63new1'")).rows[0].keys;
  step('방 만들기 v 열쇠 저장', cr === true && nk.v === KEYS.v, JSON.stringify(nk));
  const weak = await expectError('select public.ansim_create_room($1,$2::jsonb)', ['v63new2', JSON.stringify({ s: KEYS.s, c: KEYS.c, f: KEYS.f, v: 'x' })], 'weak keys');
  step('짧은 보기 열쇠 거부', weak.ok, weak.err);

  /* 6) 입원·외박 — 쉬는 기간에는 약 칸 없음 */
  const pauseCfg = JSON.parse(JSON.stringify(baseCfg));
  pauseCfg.pause = { on: true, from: addDays(T, -1), to: addDays(T, 1), why: 'hosp' };
  await mkRoom('v63pause', KEYS, pauseCfg);
  const sIn = await q('select * from public.ansim_slots_for_day($1,$2::date)', ['v63pause', T]);
  step('쉬는 기간(오늘) 약 칸 0', sIn.rows.length === 0, 'n=' + sIn.rows.length);
  const sInY = await q('select * from public.ansim_slots_for_day($1,$2::date)', ['v63pause', addDays(T, -1)]);
  step('쉬는 기간(어제) 약 칸 0', sInY.rows.length === 0, 'n=' + sInY.rows.length);
  const sOut = await q('select * from public.ansim_slots_for_day($1,$2::date)', ['v63pause', addDays(T, 2)]);
  step('쉬는 기간 뒤에는 약 칸 복귀', sOut.rows.length === 4, 'n=' + sOut.rows.length);

  /* 7) 정렬 — 나중에 고친 기록(rt)이 이긴다 */
  await mkRoom('v6rt', KEYS, baseCfg);
  const early = { id: 'rt-old', t: Date.now() - 60000, rt: Date.now() - 60000, k: 'slot', date: T, slot: 'am', v: true };
  const late = { id: 'rt-new', t: Date.now() - 7200000, rt: Date.now() - 1000, k: 'slot', date: T, slot: 'am', v: 'skip', reason: '입원' };
  await addOp('v6rt', early);
  await addOp('v6rt', late);
  const sd = await q("select * from public.ansim_slots_for_day($1,$2::date) where sid='am'", ['v6rt', T]);
  step('rt 늦은 기록(못 먹음)이 이김', sd.rows.length === 1 && sd.rows[0].open === false, JSON.stringify(sd.rows[0] || {}));

  /* 8) 쉬는 기간에는 단계 알림이 없음 */
  const duePaused = await call('ansim_push_due2($1,$2,$3)', ['v63pause', 15, 60]);
  const hasPaused = JSON.stringify(duePaused || []).includes('v63pause');
  step('쉬는 기간 방은 단계 알림 없음', !hasPaused, JSON.stringify(duePaused).slice(0, 160));

  /* 8-1) 보기 열쇠로 읽을 때 다른 열쇠가 가려짐 */
  const pv = await call('ansim_pull($1,$2,$3,$4)', ['v63role', 'newview001', 0, 300]);
  const cfgOp = (pv.ops || []).filter((o) => o.k === 'config' && o.v && o.v.tokens).pop();
  step('보기 열쇠가 받는 config 에서 가족 열쇠 가림', !!cfgOp && cfgOp.v.tokens.f === '~', JSON.stringify(cfgOp && cfgOp.v.tokens));
  step('보기 열쇠는 자기 열쇠(v)만 보임', !!cfgOp && cfgOp.v.tokens.v === 'newview001', JSON.stringify(cfgOp && cfgOp.v.tokens));
  step('보기 열쇠가 어르신 열쇠를 받지 않음', !!cfgOp && cfgOp.v.tokens.s === '~', JSON.stringify(cfgOp && cfgOp.v.tokens));
  const pf = await call('ansim_pull($1,$2,$3,$4)', ['v63role', KEYS.f, 0, 300]);
  const cfgF = (pf.ops || []).filter((o) => o.k === 'config' && o.v && o.v.tokens).pop();
  step('가족은 모든 열쇠를 그대로 받음', !!cfgF && cfgF.v.tokens.f === KEYS.f && cfgF.v.tokens.v === 'newview001', JSON.stringify(cfgF && cfgF.v.tokens));

  /* 9) 보기 열쇠가 없는 기존 방도 그대로 동작 */
  await mkRoom('v63old', { s: 'oldsenior1', c: 'oldcare001', f: 'oldfamily1' }, baseCfg);
  step('기존 방(보기 열쇠 없음) 보기 역할 없음', (await call('ansim_role($1,$2)', ['v63old', KEYS.v])) === '');
  const oldPull = await call('ansim_pull($1,$2,$3,$4)', ['v63old', 'oldfamily1', 0, 50]);
  step('기존 방 읽기 그대로', !!(oldPull && oldPull.ops));
  const sdOld = await q('select * from public.ansim_slots_for_day($1,$2::date)', ['v63old', T]);
  step('기존 방 약 칸 그대로', sdOld.rows.length === 4, 'n=' + sdOld.rows.length);

  return rows;
}
