/* v6.0 SQL 시나리오 — PGlite(PostgreSQL)에서 실제 함수를 돌려 확인합니다.
   run.html 이 스키마를 올린 뒤 이 파일을 불러와 run(db) 를 실행합니다. */
export const scenarios = [];

const K = (n) => String(n).padStart(2, '0');
function kstNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return { day: d.getUTCFullYear() + '-' + K(d.getUTCMonth() + 1) + '-' + K(d.getUTCDate()), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
function hm(mins) { const m = ((mins % 1440) + 1440) % 1440; return K(Math.floor(m / 60)) + ':' + K(m % 60); }

export async function run(db, dbq) {
  const out = [];
  const q = dbq;
  const now = kstNow();
  const T = now.day;
  let seq = 0;
  const addOp = async (room, op) => {
    const id = 't' + (++seq) + '-' + room;
    await q('insert into public.ansim_ping_ops (room, op_id, op) values ($1,$2,$3::jsonb)', [room, id, JSON.stringify(op)]);
  };
  const OFF = { fast:{on:false}, lunch:{on:false}, dinner:{on:false}, bed:{on:false} };
  const mkRoom = async (id, keys, cfgs) => {
    await q('insert into public.ansim_ping_rooms (id, ops, keys) values ($1, $2::jsonb, $3::jsonb)', [id, '[]', JSON.stringify(keys)]);
    for (let ci = 0; ci < (cfgs || []).length; ci++) {
      const c = cfgs[ci];
      const v = Object.assign({}, c);
      if (ci === 0) v.slots = Object.assign({}, OFF, (c.slots || {}));
      v.alarm = Object.assign({ drinks: 0, fast:{on:false}, lunch:{on:false}, dinner:{on:false}, bed:{on:false} }, (c.alarm || {}));
      delete v.alarm.drinks;
      await addOp(id, { id: 'cfg' + (++seq), t: Date.now() + seq, k: 'config', v: v });
    }
  };
  const slot = async (room, sid, v) => {
    await addOp(room, { id: 'sl' + (++seq), t: Date.now() + seq, k: 'slot', date: T, slot: sid, v: v, by: 'caregiver' });
  };
  const sub = async (room, role, ep) => {
    await q('insert into public.ansim_push_subs (room_id, role, endpoint, p256dh, auth) values ($1,$2,$3,$4,$5)',
      [room, role, 'https://push.example/' + ep, 'B'.repeat(64), 'a'.repeat(20)]);
  };
  const check = (name, ok, detail) => out.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });

  const keysA = { s: 'sssss111', c: 'ccccc111', f: 'fffff111' };
  const dueNow = hm(now.min - 20);   /* 20분 전 = first 알림 대상 (grace 15, window 240) */

  /* ---------- A. 조각 설정 — v59 회귀가 v60에도 없는지 ---------- */
  await mkRoom('testrooma', keysA, [
    { elder: '에이', slots: { am: { on: true }, lunch: { on: true }, dinner: { on: false }, bed: { on: false } }, alarm: { am: { on: true, time: dueNow }, lunch: { on: true, time: dueNow }, dinner: { on: false }, bed: { on: false } } },
    /* 조각 설정 — 하나만 뒤에 저장 (예전 v50 정의는 이걸로 모든 칸이 꺼졌습니다) */
    { alarm: { lunch: { time: dueNow } } }
  ]);
  await sub('testrooma', 'family', 'a1');

  /* ---------- B. 처방 종료일 지난 방 — v6는 계속 보냄 / 중단한 방은 멈춤 ---------- */
  await mkRoom('testroomb', { s: 'sssss222', c: 'ccccc222', f: 'fffff222' }, [
    { elder: '비', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } }, rx: { end: '2020-01-01' } }
  ]);
  await sub('testroomb', 'family', 'b1');
  await mkRoom('testroomc', { s: 'sssss333', c: 'ccccc333', f: 'fffff333' }, [
    { elder: '씨', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } }, rx: { end: '2020-01-01', stop: T } }
  ]);
  await sub('testroomc', 'family', 'c1');

  /* ---------- C. 조용한 시간 — 지금이 조용한 시간이면 제외 ---------- */
  const qf = hm(now.min - 120), qt = hm(now.min + 120);
  await mkRoom('testroomd', { s: 'sssss444', c: 'ccccc444', f: 'fffff444' }, [
    { elder: '디', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } }, care: { quietOn: true, quietFrom: qf, quietTo: qt } }
  ]);
  await sub('testroomd', 'family', 'd1');

  /* ---------- E. 체크한 방은 제외, 체크했다 취소한 방은 보냄 ---------- */
  await mkRoom('testroome', { s: 'sssss555', c: 'ccccc555', f: 'fffff555' }, [
    { elder: '이', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } } }
  ]);
  await sub('testroome', 'family', 'e1');
  await slot('testroome', 'am', true);

  await mkRoom('testroomf', { s: 'sssss666', c: 'ccccc666', f: 'fffff666' }, [
    { elder: '에프', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } } }
  ]);
  await sub('testroomf', 'family', 'f1');
  await slot('testroomf', 'am', true);
  await slot('testroomf', 'am', false);   /* 취소 */

  /* ---------- F. 주 1회 — 다른 요일은 제외 ---------- */
  const dow = new Date(T + 'T00:00:00Z').getUTCDay();
  const otherDow = (dow + 3) % 7;
  await mkRoom('testroomg', { s: 'sssss777', c: 'ccccc777', f: 'fffff777' }, [
    { elder: '지', slots: { am: { on: true, cycle: 'weekly', dow: [otherDow] } }, alarm: { am: { on: true, time: dueNow } } }
  ]);
  await sub('testroomg', 'family', 'g1');

  /* ---------- H. 단계 알림 (첫 알림 기록을 과거로) ---------- */
  await mkRoom('testroomh', { s: 'sssss888', c: 'ccccc888', f: 'fffff888' }, [
    { elder: '에이치', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } }, care: { escOn: true, escCare: 15, escFam: 60, toCare: true } }
  ]);
  await sub('testroomh', 'family', 'h1');
  await sub('testroomh', 'caregiver', 'h2');

  /* ---------- I. 안부 확인(0건) ---------- */
  await mkRoom('testroomi', { s: 'sssss999', c: 'ccccc999', f: 'fffff999' }, [
    { elder: '아이', slots: { am: { on: true } }, alarm: { am: { on: true, time: dueNow } }, care: { nudgeOn: true, nudgeAt: '00:00', quietOn: false } }
  ]);
  await sub('testroomi', 'family', 'i1');

  /* ---------- J. 밤사이 요약 ---------- */
  const dq = hm(now.min - 30), dto = hm(now.min - 10);
  await mkRoom('testroomj', { s: 'sssss000', c: 'ccccc000', f: 'fffff000' }, [
    { elder: '제이', slots: { am: { on: true } }, alarm: { am: { on: true, time: '03:00' } }, care: { quietOn: true, quietFrom: dq, quietTo: dto, quietDigest: true } }
  ]);
  await sub('testroomj', 'family', 'j1');

  /* ---------- K. 초대 기한 ---------- */
  await mkRoom('testroomk', { s: 'sssssaaa', c: 'cccccaaa', f: 'fffffaaa' }, [
    { elite: '케이', invite: { exp: '2020-01-01' } },
    { invite: { exp: T } }
  ]);
  await mkRoom('testrooml', { s: 'sssssbbb', c: 'cccccbbb', f: 'fffffbbb' }, [{ invite: { exp: '2020-01-01' } }]);

  try {
    /* v5.9.1 검증 — 저장소의 ansim_push_due(v55 기반 수정본)가 조각 설정 방을 제대로 잡는지 */
    const v59 = await q("select public.ansim_push_due(15, 240) as r");
    const l59 = v59.rows[0].r || [];
    check('v5.9.1 SQL: 조각 설정 방에서 리마인드 2건(회귀 수정 확인)', l59.filter((x) => x.room === 'testrooma').length === 2,
      JSON.stringify(l59.filter((x) => x.room === 'testrooma').map((x) => x.slot)));
    check('v5.9(이전 규칙): 처방 종료일 지난 방은 제외 — v6.0이 바꾼 지점', !l59.some((x) => x.room === 'testroomb'));
    await q("delete from public.ansim_push_sent where room_id like 'testroom%'");

    /* A — 조각 설정 */
    const due1 = await q("select public.ansim_push_due2('first', 15, 240) as r");
    const list1 = due1.rows[0].r || [];
    const inA = list1.filter((x) => x.room === 'testrooma');
    check('A 조각 설정 방: 두 칸 모두 대상', inA.length === 2, JSON.stringify(inA.map((x) => x.slot)));

    /* B — 처방 종료 vs 중단 */
    check('B 처방 종료일 지난 방도 알림 유지', list1.some((x) => x.room === 'testroomb'));
    check('B 중단한 방은 알림 없음', !list1.some((x) => x.room === 'testroomc'));

    /* C — 조용한 시간 */
    check('C 조용한 시간 방은 제외', !list1.some((x) => x.room === 'testroomd'));

    /* E — 체크/취소 */
    check('E 체크한 방은 제외', !list1.some((x) => x.room === 'testroome'), JSON.stringify(list1.map(x=>x.room+':'+x.slot)));
    check('E 체크 취소한 방은 발송', list1.some((x) => x.room === 'testroomf'));

    /* F — 주 1회 */
    check('F 주 1회 다른 요일은 제외', !list1.some((x) => x.room === 'testroomg'), 'dow=' + dow + '/' + otherDow + ' ' + JSON.stringify(list1.filter(x=>x.room==='testroomg')));

    /* 중복 방지 */
    const due2 = await q("select public.ansim_push_due2('first', 15, 240) as r");
    check('중복: 같은 분에 다시 실행하면 0건', (due2.rows[0].r || []).length === 0, JSON.stringify(due2.rows[0].r));

    /* H — 단계 알림: 첫 알림을 20분 전으로 당겨 요양보호사 단계 확인 */
    await q("update public.ansim_push_sent set sent_at = now() - interval '20 minutes' where room_id = 'testroomh' and slot = 'am'");
    const care = await q("select public.ansim_push_due2('care', 15, 240) as r");
    const careList = care.rows[0].r || [];
    check('H 15분 뒤 요양보호사 단계 발송', careList.some((x) => x.room === 'testroomh' && x.stage === 'care'), JSON.stringify(careList.map((x) => x.room + ':' + x.stage)));
    check('H 단계 알림은 첫 알림 방에만', !careList.some((x) => x.room === 'testroomc'));

    /* 자녀 2차: 첫 알림 시각을 70분 전으로 당겨 다시 */
    await q("update public.ansim_push_sent set sent_at = now() - interval '70 minutes' where room_id = 'testroomh' and slot = 'am'");
    const fam2 = await q("select public.ansim_push_due2('fam2', 15, 240) as r");
    const f2 = fam2.rows[0].r || [];
    check('H 60분 뒤 자녀에게 한 번 더', f2.some((x) => x.room === 'testroomh' && x.stage === 'fam2'), JSON.stringify(f2.map((x) => x.room)));
    const fam3 = await q("select public.ansim_push_due2('fam2', 15, 240) as r");
    check('H 자녀 2차도 중복 없음', (fam3.rows[0].r || []).length === 0);

    /* I — 안부 확인 */
    const n1 = await q('select public.ansim_nudge_due() as r');
    const nl = n1.rows[0].r || [];
    check('I 오늘 기록 0건 방에 안부 확인', nl.some((x) => x.room === 'testroomi'), JSON.stringify(nl.map((x) => x.room)));
    check('I 기록이 있는 방은 안부 확인 제외', !nl.some((x) => x.room === 'testroome'));
    const n2 = await q('select public.ansim_nudge_due() as r');
    check('I 안부 확인은 하루 한 번', (n2.rows[0].r || []).length === 0);

    /* J — 밤사이 요약 */
    const d1 = await q('select public.ansim_quiet_digest() as r');
    const dl = d1.rows[0].r || [];
    check('J 조용한 시간이 끝나면 밤사이 요약', dl.some((x) => x.room === 'testroomj'), JSON.stringify(dl));
    const d2 = await q('select public.ansim_quiet_digest() as r');
    check('J 요약도 하루 한 번', (d2.rows[0].r || []).length === 0);

    /* K — 초대 기한 */
    const inv = await q("select public.ansim_invite_state('testrooml', 'fffffbbb') as r");
    check('K 지난 초대 기한을 서버가 안다', inv.rows[0].r && inv.rows[0].r.expired === true, JSON.stringify(inv.rows[0].r));
    const inv2 = await q("select public.ansim_invite_state('testroomk', 'fffffaaa') as r");
    check('K 기한이 오늘까지면 아직 유효', inv2.rows[0].r && inv2.rows[0].r.expired === false, JSON.stringify(inv2.rows[0].r));
    let invBad = false;
    try { await q("select public.ansim_invite_state('testrooml', 'wrongtoken')"); } catch (e) { invBad = String(e.message).indexOf('unauthorized') >= 0; }
    check('K 틀린 열쇠는 거부', invBad);

    /* L — 크론 상태 */
    await q("select public.ansim_cron_note('v6.0-test', 'first', 2, 2)");
    const cs = await q("select public.ansim_cron_status('testrooma', 'fffff111') as r");
    check('L 크론 상태에 마지막 실행·버전', !!(cs.rows[0].r && cs.rows[0].r.last && cs.rows[0].r.version === 'v6.0-test'), JSON.stringify(cs.rows[0].r));

    /* M — 정리 */
    try {
    await addOp('testrooma', { id: 'old-access-1', t: Date.now() - 40 * 864e5, k: 'access', by: 'family' });
    check('M-1 오래된 열람 op 넣기', true);
    const before = await q("select count(*)::int as n from public.ansim_ping_ops where room='testrooma' and op->>'k'='access'");
    check('M-2 열람 op 개수', before.rows[0].n >= 1, String(before.rows[0].n));
    const cl = await q('select public.ansim_v60_cleanup() as r');
    const after = await q("select count(*)::int as n from public.ansim_ping_ops where room='testrooma' and op->>'k'='access'");
    check('M 30일 지난 열람 기록 정리', before.rows[0].n >= 1 && after.rows[0].n === 0, JSON.stringify(cl.rows[0].r));
    } catch (e) { check('M 정리 실행', false, String(e.message || e)); }

    /* N — 기기 상한(역할당 5대) — 실제 RPC로 확인 */
    await mkRoom('testroomn', { s: 'sssssccc', c: 'cccccccc', f: 'fffffccc' }, [{ elder: '엔' }]);
    let okN = 0, capErr = '';
    for (let i = 0; i < 6; i++) {
      try {
        await q("select public.ansim_push_subscribe('testroomn','fffffccc','family',$1,$2,$3,'test')",
          ['https://push.example/n' + i, 'C'.repeat(64), 'b'.repeat(20)]);
        okN++;
      } catch (e) { capErr = String(e.message); break; }
    }
    check('N 역할별 기기 5대까지 저장·6대는 거부', okN === 5 && /too many devices/.test(capErr), okN + ' / ' + capErr.slice(0, 60));

    /* O — v59 함수는 그대로 남아 있음(되돌리기 가능) */
    const oldFn = await q("select count(*)::int as n from pg_proc where proname in ('ansim_push_due','ansim_push_due2')");
    check('O v59·v60 함수가 함께 존재', oldFn.rows[0].n === 2, String(oldFn.rows[0].n));
  } catch (e) {
    check('시나리오 실행', false, String(e.message || e));
  }

  /* 정리 — 테스트 방 삭제 */
  try {
    await q("delete from public.ansim_ping_ops where room like 'testroom%'");
    await q("delete from public.ansim_ping_rooms where id like 'testroom%'");
  } catch (e) { out.push({ name: '정리', ok: false, detail: String(e.message || e) }); }

  return out;
}
