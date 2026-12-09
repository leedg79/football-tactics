// 경기 엔진 v0 — 10Hz 고정 틱, 시드 고정, 순수 함수(DOM 없음)
// 결과는 MatchLog 하나: 프레임(5Hz, Int16, 10cm 단위) + 이벤트 + 선수 명단
import { makeRng, clamp, sigmoid } from '../core/rng.js';
import { phasePositions, mismatchPenalty, profAt } from '../tactics/resolve.js';
import { hungarian } from '../data/formations.js';
import { ROLES } from '../data/roles.js';
import { ATTR_KEYS } from '../data/attributes.js';
import { P } from './params.js';

const DT = 0.1, L = 105, W = 68, GH = 3.66, G = 9.81;
const HALF_TICKS = 45 * 60 * 10;
export const FRAME_EVERY = 2;          // 5Hz
export const FRAME_STRIDE = 48;        // 22선수×(x,y) + 공(x,y,z) + 소유자
export const ENGINE_VERSION = 1;

// changes: [{ tick, team, tactic?, shouts? }] — 경기 중 전술 변경·사이드라인 지시 (같은 시드로 다시 계산하면 그 전까지는 똑같음)
export function simulate({ home, away, seed = 1, frames = true, onProgress = null, changes = [] }) {
  const rng = makeRng(seed);
  const DIAG = globalThis.__passDiag || null;   // 측정용 (보통은 null)
  let lastAlt = null, lastOpts = [];
  const sides = [{ ...home }, { ...away }];
  const tacticsAtStart = sides.map(sd => JSON.parse(JSON.stringify(sd.tactic)));
  const E = [];                        // 22명
  const T = [0, 1].map(ti => ({ ti, dir: ti === 0 ? 1 : -1, inst: sides[ti].tactic.team, baseInst: sides[ti].tactic.team, shout: {}, shoutKeys: [], react: 0, possSince: 0 }));
  const events = [];
  const roster = [];

  // ── 선수 준비 ──
  sides.forEach((side, ti) => {
    const byId = Object.fromEntries(side.team.players.map(p => [p.id, p]));
    const players = side.tactic.lineup.map(id => byId[id]);
    const pp = phasePositions(side.tactic, players);
    players.forEach((pl, slot) => {
      const a = { ...pl.attrs };
      const pos = pp.slots[slot].pos;
      const prof = profAt(pl, pos);
      if (prof < 12) { a.decisions -= 6; a.positioning -= 8; a.concentration -= 4; }
      for (const m of pp.msgs.filter(m => m.slot === slot)) {
        const pen = mismatchPenalty(m.sev, prof);
        for (const k in pen) if (k !== 'displace') a[k] += pen[k];
      }
      const n = {}; for (const k of ATTR_KEYS) n[k] = clamp(a[k], 1, 120) / 120;
      const e = {
        ti, slot, idx: E.length, id: pl.id, pos, isGk: pos === 'GK', n, eff: pp.eff[slot],
        home: pp.pos[slot],              // base/att/def (로컬 좌표)
        x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0,
        stam: 100 * (pl.condition ?? 100) / 100,
        cool: 0, stun: 0, noTouch: 0, phase: 'def', runUntil: 0, action: null, dribT: null, mist: 0, wall: null,
        fx: ti === 0 ? 1 : -1, fy: 0, scanT: -999, scan: new Float32Array(44), relay: null, drawFor: -1, rot: null, decoyT: 0,
        roleName: ROLES[side.tactic.roles[slot]]?.name || '', roleGroup: ROLES[side.tactic.roles[slot]]?.group || '',
        vmax: 6.3 + 2.9 * n.pace, acc: 3.2 + 3.3 * n.acceleration,
        dist: 0,
      };
      e.scanEvery = Math.round(34 - 22 * n.vision - 6 * n.decisions);   // 고개 돌려 둘러보는 간격(틱)
      E.push(e);
      roster.push({ idx: e.idx, team: ti, id: pl.id, name: pl.foreign ? `${pl.firstName[0]}. ${pl.lastName}` : `${pl.lastName}${pl.firstName}`, number: pl.number, pos, role: side.tactic.roles[slot], vmax: +e.vmax.toFixed(2) });
    });
  });
  const teamOf = ti => E.filter(e => e.ti === ti);
  for (const t of T) t.minDef = Math.min(...E.filter(e => e.ti === t.ti && !e.isGk).map(e => e.home.def.x));

  // ── 좌표 변환 ──
  const lx = (ti, x) => (T[ti].dir > 0 ? x : L - x);
  const ly = (ti, y) => (T[ti].dir > 0 ? y : W - y);
  const wx = lx, wy = ly;   // 대칭이라 같은 식

  // ── 공 ──
  const B = { x: L / 2, y: W / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, lastTouch: -1, lastTeam: 0,
    pass: null, shot: null, dead: null, inHands: false, setPiece: false, cross: null, ctrl: null, off: 0.45 };

  let tick = 0, half = 0, halfStart = 0, stoppage = [rng.int(60, 180), rng.int(90, 240)];
  let halfEnd = HALF_TICKS + stoppage[0] * 10;
  const score = [0, 0];
  const clock = () => half === 0 ? Math.min((tick - halfStart) / 10, 45 * 60 + stoppage[0]) : 45 * 60 + (tick - halfStart) / 10;
  const ev = (type, o) => { const r = { t: tick, c: Math.round(clock()), type, ...o }; events.push(r); return r; };

  // 프레임 버퍼
  const maxFrames = Math.ceil((2 * HALF_TICKS + 600 * 10) / FRAME_EVERY) + 10;
  const buf = frames ? new Int16Array(maxFrames * FRAME_STRIDE) : null;
  let nFrames = 0;
  const record = () => {
    if (!buf) return;
    const o = nFrames * FRAME_STRIDE;
    for (let i = 0; i < 22; i++) { buf[o + i * 2] = Math.round(E[i].x * 10); buf[o + i * 2 + 1] = Math.round(E[i].y * 10); }
    buf[o + 44] = Math.round(B.x * 10); buf[o + 45] = Math.round(B.y * 10); buf[o + 46] = Math.round(B.z * 10); buf[o + 47] = B.owner;
    nFrames++;
  };

  // ── 보조 ──
  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const nearestOpp = (e) => { let best = null, bd = 1e9; for (const o of E) if (o.ti !== e.ti) { const d = d2(e, o); if (d < bd) { bd = d; best = o; } } return [best, bd]; };
  const possTeam = () => (B.owner >= 0 ? E[B.owner].ti : B.lastTeam);
  const fatigue = e => 0.82 + 0.18 * clamp(e.stam / 100, 0, 1);
  const goalX = ti => wx(ti, L);           // 공격 방향 골라인 (월드)
  // 도달 시간(초): 반응 + 몸 돌리기 + 현재 속도에서 가속해 (x,y) 월드 지점의 r 안까지 닿는 시간
  function reach(e, x, y, react = P.react0 + P.reactAnt * (1 - e.n.anticipation), r = 0) {
    const dx = x - e.x, dy = y - e.y, d0 = Math.hypot(dx, dy), d = d0 - r;
    if (d <= 0.05) return react * 0.5;
    const ux = dx / d0, uy = dy / d0;
    const a = e.acc * (1 + 0.4 * e.n.agility), vm = e.vmax * fatigue(e);
    const v0 = clamp(e.vx * ux + e.vy * uy, -vm, vm);
    const ta = (vm - v0) / a, da = (v0 + vm) / 2 * ta;
    const run = d <= da ? (-v0 + Math.sqrt(v0 * v0 + 2 * a * d)) / a : ta + (d - da) / vm;
    const turn = (1 - (e.fx * ux + e.fy * uy)) * 0.5 * P.turnT * (1.3 - e.n.agility);
    return react + turn + run;
  }
  // 땅볼 패스가 d m 가는 데 걸리는 시간(kickTo와 같은 속도 모델)
  function ballT(d, soft = false) {
    const vEnd = soft ? 3.5 + d * 0.1 : 6.5 + d * 0.15, v0 = clamp(Math.sqrt(vEnd * vEnd + 5.2 * d), 8, 28);
    return (v0 - Math.sqrt(Math.max(0, v0 * v0 - 5.2 * d))) / 2.6;
  }
  // 패스 받기 전 우선권 선수(패스 받을 선수, 첫 터치 뒤 공을 다시 잡으러 가는 선수)
  const prio = e => (B.pass && B.pass.to === e.idx) || (B.ctrl && B.ctrl.idx === e.idx);
  let chaseNow = [null, null];
  const chaseE = e => B.owner < 0 && chaseNow[e.ti] === e;

  // 오프사이드 라인 (로컬): 수비 팀의 뒤에서 두 번째 선수
  function secondLast(defTi, attTi) {
    const xs = teamOf(defTi).map(e => lx(attTi, e.x)).sort((a, b) => b - a);
    return xs[1] ?? 105;
  }

  // xG: 거리와 골문 각도
  function xgAt(ti, x, y) {
    const X = lx(ti, x), Y = ly(ti, y);
    const dx = L - X, d = Math.hypot(dx, Y - 34);
    const a1 = Math.atan2(34 + GH - Y, dx), a2 = Math.atan2(34 - GH - Y, dx);
    const ang = Math.abs(a1 - a2);
    return sigmoid(-1.1 + 1.6 * ang - 0.11 * d);
  }
  // 위치 가치 (로컬)
  function threat(X, Y) {
    const c = 1 - Math.min(1, Math.abs(Y - 34) / 34) * 0.7;
    // 골라인 가까이 측면으로 가면 슈팅 각도가 좁아져 위협이 줄어듦
    let a = 1;
    if (X > 94) { const dx = Math.max(0.5, 105 - X), ang = Math.abs(Math.atan2(34 + GH - Y, dx) - Math.atan2(34 - GH - Y, dx)); a = clamp(ang / 0.7, 0.25, 1); }
    return 0.008 + 0.24 * sigmoid((X - 88) / 6) * c * a + 0.04 * (X / 105) ** 2;
  }

  // 공 소유 가치 (로컬): 소유 자체 + 위협 + 전진 정도
  const POSS = P.poss;
  const V = (ti, X, Y) => POSS + 1.0 * threat(X, Y) + P.direct * X * (1 + (T[ti].inst.directness - 3) * 0.3);
  // 그 지점에서 공을 뺏겼을 때 손해: 소유 가치 + 상대 위협 + 우리 선수가 앞으로 많이 나가 있으면 역습 위험
  // 국면별 손해: 공 뒤(우리 골문 쪽) 우리 필드 선수 vs 그 앞에 남은 상대 공격수 → 수적 열세일수록, 지공일수록 크게
  function lossAt(ti, X, Y) {
    let behind = 0, oppFwd = 0;
    for (const m of E) {
      if (m.isGk) continue;
      const mx = lx(ti, m.x);
      if (m.ti === ti) { if (mx < X - 2) behind++; }
      else if (mx < X) oppFwd++;
    }
    const deficit = Math.max(0, oppFwd + 1 - behind);
    const ph = T[ti].phase, k = ph === 'counter' ? 0.6 : ph === 'settle' ? 1.2 : 1;
    return POSS + 1.15 * threat(105 - X, Y) * (1 + 0.35 * deficit) * k + 0.004 * deficit * k;
  }
  // ── 시야: 몸 방향 기준 ±100°, 그 밖은 최근에 둘러본 기억으로만 ──
  const FOV_COS = -0.17;
  const SPACE_DIRS = [[1, 0], [0.7, 0.7], [0.7, -0.7], [0, 1], [0, -1]];   // 공간 패스 방향(로컬)
  const sees = (e, m) => { const dx = m.x - e.x, dy = m.y - e.y, d = Math.hypot(dx, dy) || 1; return (dx * e.fx + dy * e.fy) / d >= FOV_COS; };
  function doScan(e) { e.scanT = tick; for (let k = 0; k < 22; k++) { e.scan[k * 2] = E[k].x; e.scan[k * 2 + 1] = E[k].y; } }
  const memTicks = e => 10 + Math.round(25 * e.n.vision);
  // e가 알고 있는 m의 위치(월드). 모르면 null
  function perceive(e, m) {
    if (e.isGk || sees(e, m)) return { x: m.x, y: m.y, vx: m.vx, vy: m.vy, live: true };
    if (tick - e.scanT <= memTicks(e)) return { x: e.scan[m.idx * 2], y: e.scan[m.idx * 2 + 1], vx: 0, vy: 0, live: false };
    return null;
  }
  function faceTo(e, dx, dy, k) { const d = Math.hypot(dx, dy); if (d < 1e-6) return; const nx = e.fx + (dx / d - e.fx) * k, ny = e.fy + (dy / d - e.fy) * k, n = Math.hypot(nx, ny) || 1; e.fx = nx / n; e.fy = ny / n; }
  // 등 뒤 압박: 몸이 향한 반대쪽 3m 안 상대
  function backPress(e) { let p = 0; for (const o of E) { if (o.ti === e.ti) continue; const dx = o.x - e.x, dy = o.y - e.y, d = Math.hypot(dx, dy); if (d < 3 && (dx * e.fx + dy * e.fy) / (d || 1) < -0.3) p = Math.max(p, 1 - d / 3); } return p; }

  // ── 재개 (데드볼) ──
  function setDead(type, ti, x, y, taker = null, wait = 30) {
    B.owner = -1; B.vx = B.vy = B.vz = 0; B.z = 0; B.x = clamp(x, 0, L); B.y = clamp(y, 0, W);
    B.pass = null; B.shot = null; B.cross = null; B.inHands = false; B.ctrl = null;
    if (taker == null) {
      let best = null, bd = 1e9;
      for (const e of teamOf(ti)) {
        if (e.isGk && type !== 'goalKick') continue;
        let d = Math.hypot(e.x - B.x, e.y - B.y);
        if (type === 'corner') d -= e.n.corners * 30;
        if (type === 'freeKick') d -= e.n.freeKicks * 10;
        if (type === 'penalty') d -= e.n.penalties * 40;
        if (type === 'kickoff') d = Math.abs(e.home.base.x - 75) + Math.abs(e.home.base.y - 34);
        if (d < bd) { bd = d; best = e; }
      }
      taker = best;
    }
    B.dead = { type, ti, taker: taker.idx, timer: wait };
    B.lastTeam = ti;
  }

  function kickoff(ti) {
    for (const e of E) {
      const b = e.home.base;
      const X = e.isGk ? 4 : clamp(b.x * 0.47 + 2, 3, 49);
      e.x = wx(e.ti, X); e.y = wy(e.ti, b.y); e.vx = e.vy = 0; e.phase = e.ti === ti ? 'att' : 'def'; e.fx = T[e.ti].dir; e.fy = 0;
    }
    setDead('kickoff', ti, L / 2, W / 2, null, 20);
    const tk = E[B.dead.taker]; tk.x = L / 2 - T[ti].dir * 0.6; tk.y = W / 2;
    ev('kickoff', { team: ti });
  }

  // ── 공 차기 ──
  function kickTo(e, tx, ty, kind, opts = {}) {
    const dx = tx - B.x, dy = ty - B.y, d = Math.hypot(dx, dy) || 0.1;
    const press = opts.pressure || 0;
    const skill = kind === 'cross' ? e.n.crossing : kind === 'long' ? (e.n.passing * 0.6 + e.n.technique * 0.4) : e.n.passing;
    const sig = 0.03 * (1.45 - skill) * (1 + d / 40 * (1 - skill)) * (1 + press * (1.1 - e.n.composure)) * (1.15 - 0.15 * fatigue(e)) * (kind === 'long' ? 1.8 + d / 50 : 1);
    const ang = Math.atan2(dy, dx) + rng.normal() * sig;
    const lenErr = 1 + rng.normal() * sig * 0.8;
    const dd = d * lenErr;
    const air = kind === 'long' || kind === 'cross' || kind === 'clear' || kind === 'goalKick';
    if (air) {
      const hs = clamp(13 + dd * 0.22, 14, 27) * (opts.low ? 1.45 : 1);
      const Tf = dd / hs;
      B.vx = Math.cos(ang) * hs; B.vy = Math.sin(ang) * hs; B.vz = G * Tf / 2 * (kind === 'cross' ? 0.9 : 1);
      B.z = 0.2;
    } else {
      const vEnd = opts.soft ? 3.5 + dd * 0.1 : 6.5 + dd * 0.15;
      const v0 = clamp(Math.sqrt(vEnd * vEnd + 2 * 2.6 * dd), 8, 28);
      B.vx = Math.cos(ang) * v0; B.vy = Math.sin(ang) * v0; B.vz = 0; B.z = 0;
    }
    B.owner = -1; B.inHands = false; B.setPiece = false; B.ctrl = null;
    B.lastTouch = e.idx; B.lastTeam = e.ti;
    e.noTouch = 4; e.cool = 0; e.action = null;
  }

  // ── 슈팅 ──
  function shoot(e, kind = 'open') {
    const ti = e.ti, opp = 1 - ti;
    const X = lx(ti, e.x), Y = ly(ti, e.y);
    const dist = Math.hypot(L - X, Y - 34);
    const [, pd] = nearestOpp(e);
    const pressure = clamp(1 - (pd - 0.8) / 4.5, 0, 1);
    // 슈팅 경로를 가린 수비 수
    let screen = 0;
    for (const o of teamOf(opp)) { if (o.isGk) continue; const OX = lx(ti, o.x), OY = ly(ti, o.y); if (OX <= X || OX > L) continue; const t = (OX - X) / (L - X); if (Math.abs(OY - (Y + (34 - Y) * t)) < 1.6 + 2 * t) screen++; }
    let xg = kind === 'penalty' ? 0.76 : xgAt(ti, e.x, e.y) * (1 - pressure * 0.45) * Math.pow(0.78, Math.min(screen, 4)) * (kind === 'open' ? curlK(e, lx(ti, e.x), ly(ti, e.y)) * (tick - (e.fromCross ?? -99) < 15 ? P.crossFinish : 1) : 1);
    if (kind === 'header') xg *= 0.55;
    if (kind === 'freeKick') xg = Math.min(xg, 0.07);
    const skill = kind === 'header' ? e.n.heading : kind === 'penalty' ? e.n.penalties : kind === 'freeKick' ? e.n.freeKicks : dist > 20 ? e.n.longShots : e.n.finishing;
    const gk = E.find(o => o.ti === opp && o.isGk);
    const gkQ = kind === 'header' ? gk.n.aerialReach * 0.4 + gk.n.reflexes * 0.6 : dist < 12 ? gk.n.oneOnOne * 0.5 + gk.n.reflexes * 0.5 : gk.n.reflexes * 0.6 + gk.n.handling * 0.4;
    const pGoal = clamp(0.85 * xg * (0.62 + 0.6 * skill) * (0.85 + 0.2 * e.n.composure) * (1.45 - 0.65 * gkQ), 0.004, 0.92);
    const pOn = clamp(0.32 + 0.45 * skill + 0.1 * e.n.composure - 0.006 * dist - pressure * 0.12, 0.15, 0.9);
    // 블록: 슈팅 경로 앞의 수비
    let blocked = false;
    if (kind !== 'penalty') for (const o of teamOf(opp)) {
      if (o.isGk) continue;
      const OX = lx(ti, o.x), OY = ly(ti, o.y);
      if (OX <= X || OX > X + 0.7 * (L - X)) continue;
      const t = (OX - X) / (L - X); const lineY = Y + (34 - Y) * t;
      if (Math.abs(OY - lineY) < 1.5 && rng.chance(0.5 * (0.6 + 0.4 * o.n.bravery))) { blocked = o; break; }
    }
    const r = rng.next();
    let outcome = blocked ? 'blocked' : r < pGoal ? 'goal' : r < Math.max(pOn, pGoal + 0.05) ? 'saved' : 'off';
    // 목표 지점 (로컬)
    let TY;
    if (outcome === 'goal') TY = 34 + (rng.next() * 2 - 1) * (GH - 0.4);
    else if (outcome === 'saved') TY = 34 + (rng.next() * 2 - 1) * 2.4;
    else TY = 34 + (rng.chance(0.5) ? 1 : -1) * (GH + 0.5 + rng.next() * 5);
    const TZ = outcome === 'off' && rng.chance(0.4) ? 2.6 + rng.next() : rng.next() * 2.1;
    const tx = wx(ti, L + 0.5), ty = wy(ti, TY);
    const dx = tx - B.x, dy = ty - B.y, d = Math.hypot(dx, dy);
    const sp = kind === 'header' ? 14 : 20 + 8 * e.n.technique;
    const Tf = d / sp;
    B.vx = dx / Tf; B.vy = dy / Tf; B.z = kind === 'header' ? 2 : 0.2; B.vz = (TZ - B.z) / Tf + G * Tf / 2;
    if (outcome === 'blocked') { const bx = blocked.x - B.x, by = blocked.y - B.y, bd = Math.hypot(bx, by) || 1; const s = sp; B.vx = bx / bd * s; B.vy = by / bd * s; B.vz = 1; }
    B.owner = -1; B.inHands = false; B.setPiece = false; B.lastTouch = e.idx; B.lastTeam = ti; B.pass = null;
    B.shot = { by: e.idx, ti, outcome, blocker: blocked ? blocked.idx : -1, gk: gk.idx, xg, kind };
    e.noTouch = 6; e.action = null;
    ev('shot', { team: ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1), xg: +xg.toFixed(3), outcome, kind });
  }

  // ── 볼 소유자 결정 ──
  function decide(e) {
    const ti = e.ti, opp = 1 - ti;
    const X = lx(ti, e.x), Y = ly(ti, e.y);
    const [no, nd] = nearestOpp(e);
    const pressure = clamp(1 - (nd - 1) / 4, 0, 1);
    const inst = T[ti].inst;
    const noise = () => rng.normal() * 0.012 * (1.35 - e.n.decisions) * (1.2 - 0.2 * fatigue(e));
    const sp = B.setPiece;
    const offLine = secondLast(opp, ti);
    const opts = [];

    const mates = teamOf(ti);
    // ── 패스: 전술·맥락 → 시야 → 경로 → 극복 방법(직접·띄우기·제3자·끌어모은 뒤 탈압박) ──
    // 공 가진 선수가 여유 있으면 고개 들어 둘러봄
    if (pressure < 0.6 && tick - e.scanT > 4 && rng.chance(0.3 + 0.5 * e.n.vision - 0.3 * pressure)) doScan(e);
    const misK = 0.07 * (1.2 - 0.5 * e.n.vision - 0.5 * e.n.decisions);
    const ballSide = (() => { let n = 0; for (const o of teamOf(opp)) if (!o.isGk && Math.abs(ly(ti, o.y) - Y) < 20) n++; return n; })();
    const direct = new Map();     // 동료별 가장 좋은 직접 연결 (제3자·탈압박 판단용)
    for (const m of mates) {
      if (m === e) continue;
      if (m.isGk && X > 40) continue;
      const pm = perceive(e, m);
      if (!pm) continue;                                   // 보이지도, 기억나지도 않는 동료는 후보가 아님
      const MX = lx(ti, pm.x), MY = ly(ti, pm.y);
      const MVX = T[ti].dir * pm.vx, MVY = T[ti].dir * pm.vy, msp = Math.hypot(MVX, MVY);
      const d0 = Math.hypot(MX - X, MY - Y);
      if (d0 < 4 || d0 > 62) continue;
      // 목표 지점: 발밑 / 달리는 경로에 리드 / 수비 뒤 스루패스
      const fl = msp > 0.5 ? Math.min(msp * 0.5, 4) / msp : 0;
      const tg = [{ type: 'feet', PX: MX + MVX * fl, PY: MY + MVY * fl }];
      if (pm.live && msp > 3) { const t = Math.min(d0 / 15 + 0.25, 0.9); tg.push({ type: 'lead', PX: MX + MVX * t, PY: MY + MVY * t }); }
      if (pm.live && MVX > 3 && MX > offLine - 8 && !m.isGk) tg.push({ type: 'through', PX: Math.min(Math.max(offLine + 4, MX + MVX * 1.1 + 3), 102), PY: MY + MVY * 1.1 });
      // 엔드라인 근처에서 골문 앞으로 빠르게 붙이는 땅볼(골키퍼와 수비 사이), 공보다 뒤에 있는 동료에게는 컷백
      if (pm.live && !m.isGk && !sp && X > 88 && Math.abs(Y - 34) > 8 && MX > 82 && Math.abs(MY - 34) < 14) {
        if (MX < X - 2) tg.push({ type: 'cutback', PX: MX + MVX * 0.3, PY: MY + MVY * 0.3 });
        else tg.push({ type: 'drive', PX: Math.min(Math.max(MX + MVX * 0.5, 97), 101), PY: MY + MVY * 0.5 });
      }
      // 공간으로: 서 있는 동료라도 몇 m 앞·옆 빈 곳으로 주고 받는 선수가 움직이며 받음(포켓·센터백-풀백 사이·수비 뒤)
      if (pm.live && !m.isGk && !sp) {
        for (const [ax, ay] of SPACE_DIRS) {
          const L1 = ax > 0.5 && MX > offLine - 14 ? [5, 9] : [4.5];
          for (const Ls of L1) { const QX = MX + ax * Ls + MVX * 0.3, QY = MY + ay * Ls + MVY * 0.3; if (QX < X - 6 || QY < 2 || QY > 66 || QX > 103) continue; tg.push({ type: ax > 0.5 && QX > offLine ? 'through' : 'space', PX: QX, PY: QY }); }
        }
      }
      let bestM = null;
      const tq = 0.4 * m.n.firstTouch + 0.2 * m.n.technique + 0.2 * m.n.composure + 0.1 * m.n.balance + 0.1 * m.n.strength;
      for (const g of tg) {
        const PX = clamp(g.PX, 1.5, 103.5), PY = clamp(g.PY, 1.5, 66.5);
        const d = Math.hypot(PX - X, PY - Y);
        if (d < 4 || d > 62) continue;
        const offside = PX > 52.5 && PX > X && MX > offLine + 0.3;
        if (offside && rng.next() < 0.4 + 0.5 * e.n.decisions) continue;
        const prog = PX - X;
        // 받는 지점 도착 시간: 공 / 받는 선수 / 가장 빠른 상대 → 받은 뒤 상대가 붙기까지 남는 시간(여유)
        const soft = g.type === 'space' || g.type === 'through';
        const LXw = wx(ti, PX), LYw = wy(ti, PY), tB = ballT(d, soft);
        const tRc = g.type === 'feet' ? 0 : reach(m, LXw, LYw, P.reactKnown, 0.6);
        if (tRc > tB + 0.1 && d <= 32 && g.type !== 'lead') continue;                 // 공이 먼저 지나가 버리는 공간은 아님
        let tOp = 1e9; for (const o of teamOf(opp)) tOp = Math.min(tOp, reach(o, LXw, LYw, undefined, P.legR));
        const gap = tOp - Math.max(tB, tRc);
        // 땅볼 경로 차단 (경로 위 상대가 공보다 먼저 닿는가)
        const ground = groundSurvive(ti, X, Y, PX, PY, d, -1);
        // 받는 선수: 받은 뒤 여유·받는 능력·오늘 실수
        const formK = 1 - 0.045 * Math.min(m.mist, 4) * (0.4 + 0.6 * e.n.decisions);
        const ctrlG = clamp(1 - (P.recvPress - 0.3 * tq) * sigmoid((0.3 - gap) * 4) - (g.type === 'through' ? 0.04 : 0), 0.3, 1) * (gap < 0 ? sigmoid(gap * 5 + 1.5) : 1);
        // 띄우는 패스: 경로 방해물을 넘기지만 체공 시간 동안 상대가 낙하지점에 먼저 닿을 수 있음 + 높은 공 받기
        const air = d > 32 || (ground < 0.72 && d >= 8 && d <= 40 && e.n.technique + e.n.passing > 1.05);
        let pAir = 0;
        if (air) {
          const hs = clamp(13 + d * 0.22, 14, 27), Tf = d / hs;
          const LX = wx(ti, PX), LY = wy(ti, PY);
          const tR = reach(m, LX, LY, P.reactKnown, 1.5);
          let tO = 1e9; for (const o of teamOf(opp)) tO = Math.min(tO, reach(o, LX, LY, undefined, 2.5));
          const contest = clamp(1 - (tO - Math.max(Tf, tR)) / 1.8, 0, 1);
          const pWin = sigmoid((tO - tR) * 2.5);
          const ctrlH = 0.6 + 0.25 * (0.5 * m.n.firstTouch + 0.3 * m.n.technique + 0.2 * m.n.composure);
          const accA = clamp(0.95 - d * 0.009 * (1.4 - (e.n.passing * 0.6 + e.n.technique * 0.4)) - pressure * 0.15 * (1 - e.n.composure), 0.3, 0.97);
          // 출발 직후(공이 아직 낮을 때)만 막힘
          pAir = accA * groundSurvive(ti, X, Y, PX, PY, d, 0.18) * (1 - contest * (1 - pWin)) * ctrlH * formK;
        }
        const accG = clamp(0.985 - d * 0.0045 * (1.45 - e.n.passing) - pressure * 0.12 * (1 - e.n.composure), 0.3, 0.99);
        const pGround = d <= 40 ? accG * ground * ctrlG * formK : 0;
        const lofted = air && pAir > pGround;
        let p = lofted ? pAir : pGround;
        if (p <= 0) continue;
        // 기억에만 의존한 패스(등 뒤·시야 밖)는 그 사이 동료가 움직였을 수 있어 덜 확실함
        if (!pm.live) p *= 0.94 - 0.12 * (tick - e.scanT) / memTicks(e);
        p = clamp(p + rng.normal() * misK, 0.02, 0.99);     // 시야·판단력이 낮을수록 잘못 읽음
        // 가치
        let value = V(ti, PX, PY) * (1 - P.gapValue * sigmoid((0.3 - gap) * 3)) + (inst.tempo - 3) * 0.002 * (prog > 0 ? 1 : 0);
        if (m.isGk) value -= 0.012;
        // 박스 안·박스 앞으로: 받은 선수가 바로 슈팅할 골 기대값을 가치에 넣음(골로 이어질 확률로 비교)
        if (PX > 82 && Math.abs(PY - 34) < 22 && !m.isGk) {
          const xgN = xgAt(ti, wx(ti, PX), wy(ti, PY)) * clamp(0.45 + 0.5 * gap, 0.2, 1) * (0.6 + 0.6 * m.n.finishing);
          value = Math.max(value, POSS + xgN * P.shotK * P.assistK);
        }
        // 하프스페이스에서 대각선 패스: 받는 선수가 골문을 보며 받음(센터백-풀백 사이 채널·안쪽 줄 사이·바깥 측면), 세로로 줄 사이에 넣으면 등지고 받음
        {
          const hsC = X > 40 && ((Y > 13.6 && Y < 27.2) || (Y > 40.8 && Y < 54.4));
          const ang = Math.atan2(Math.abs(PY - Y), PX - X);           // 0 = 정면, π/2 = 옆
          if (prog > 4 && ang > 0.35 && ang < 1.15) value += (hsC ? P.diagHS : P.diagHS * 0.4) * (1 + 0.5 * (e.roleName && /플레이메이커|레지스타|엔간체|트레콰르티스타/.test(e.roleName) ? 1 : 0)) + (hsC && PX > offLine - 2 && g.type !== 'feet' ? P.diagHS * 0.6 : 0);
          else if (prog > 6 && ang <= 0.25 && g.type === 'feet' && backPress(m) > 0.3) value -= P.diagHS * 0.5;
        }
        if (prog < -3 && !m.isGk) value += pressure * 0.014 * (1.3 - 0.1 * e.eff.passRisk) + (T[ti].phase === 'settle' ? 0.004 : 0);
        if (m.idx === e.lastFrom && prog < 4) value *= 0.8;
        const pk = e.idx < m.idx ? e.idx * 32 + m.idx : m.idx * 32 + e.idx, rep = (T[ti].pairs && T[ti].pairs[pk]) || 0;
        if (rep >= 1) value *= Math.pow(0.86, rep);
        if ((m.wall && m.wall.until > tick) || m.runUntil > tick) value += 0.012;
        if (e.relay && e.relay.to === m.idx && e.relay.until > tick) value += 0.02;      // 제3자 연결: 원터치로 넘김
        if (e.drawFor === m.idx) value += 0.008;                                        // 끌어모은 뒤 노린 동료
        if (inst.focus !== 'mixed' && prog > 0) value += ((inst.focus === 'left' && PY < 24) || (inst.focus === 'right' && PY > 44) || (inst.focus === 'wide' && (PY < 22 || PY > 46)) || (inst.focus === 'center' && PY >= 24 && PY <= 44)) ? 0.006 : 0;
        // 롱패스: 짧은 연결이 막혔을 때·전환·역습 뒷공간이 아니면 쓰지 않음
        const sw = Math.abs(PY - Y) > 26;
        if (sw || d > 32) {
          let nearR = 0; for (const o of teamOf(opp)) if (!o.isGk && Math.hypot(lx(ti, o.x) - PX, ly(ti, o.y) - PY) < 15) nearR++;
          const behindLine = g.type === 'through' && T[ti].phase === 'counter';
          value *= sw && ballSide >= 6 && nearR <= 1 && X < 65 ? 1.0 : sw && ballSide >= 6 && nearR <= 1 ? 0.7 : behindLine ? 1 : d > 32 ? 0.42 : 0.55;
          if (inst.buildUp === 'long') value *= 1.12;
        } else if (Math.abs(prog) < 8 && d > 26) value *= 0.85;
        if (lofted && d <= 32) value *= 0.94;   // 짧게 띄우는 건 차선책
        const loss = lossAt(ti, (X + PX) / 2, (Y + PY) / 2);
        // 위험 선호: 역할 패스 모험 + 위치(공격 진영의 공격 포지션은 과감, 자기 진영 수비수는 신중)
        const riskK = e.eff.passRisk + (X > 70 && isAttacker(e) ? P.riskAtt : 0) - (X < 35 && isDefender(e) ? P.riskDef : 0);
        const pe = Math.pow(p, Math.max(0.4, 1 + 0.3 * (3 - riskK)));
        const u = pe * value - (1 - pe) * loss;
        const o = { kind: lofted ? (d > 32 ? 'long' : 'chip') : 'pass', ptype: (lofted ? 'air' : g.type) + (pm.live ? '' : '*'), soft: soft && !lofted, to: m, tx: wx(ti, PX), ty: wy(ti, PY), p, u: u + noise(), offside, prog, value, PX, PY, d, ground, gap };
        opts.push(o);
        if (!bestM || o.u > bestM.u) bestM = o;
      }
      if (bestM) direct.set(m, bestM);
    }
    // ── 제3자 거쳐가기: 직접 가기 어려운 동료 C에게 가까운 B를 거쳐 원터치로 ──
    if (!sp) {
      for (const [C, oc] of direct) {
        if (oc.ground > 0.65 || oc.value < V(ti, X, Y) + 0.01 || C.isGk) continue;
        for (const [Bm, ob] of direct) {
          if (Bm === C || Bm.isGk || ob.kind !== 'pass' || ob.p < 0.82 || ob.d > 20) continue;
          const BX = ob.PX, BY = ob.PY;
          const dBC = Math.hypot(oc.PX - BX, oc.PY - BY); if (dBC < 5 || dBC > 25) continue;
          // B가 원터치로 넘길 수 있나: 퍼스트터치·기술, B 주변 압박
          let rdB = 1e9; for (const o of teamOf(opp)) rdB = Math.min(rdB, Math.hypot(lx(ti, o.x) - BX, ly(ti, o.y) - BY));
          const oneT = clamp(0.55 + 0.4 * (0.6 * Bm.n.firstTouch + 0.4 * Bm.n.technique) - Math.exp(-rdB / 2) * 0.35, 0.2, 0.95);
          const pBC = groundSurvive(ti, BX, BY, oc.PX, oc.PY, dBC, -1) * clamp(0.98 - dBC * 0.004, 0.5, 0.98);
          const pp = ob.p * oneT * pBC;
          const u = pp * oc.value - (1 - pp) * lossAt(ti, (X + oc.PX) / 2, (Y + oc.PY) / 2) + noise();
          if (u > oc.u + 0.004) opts.push({ ...ob, kind: 'pass', ptype: 'relay', relayTo: C.idx, u, p: ob.p });
        }
      }
    }
    // ── 끌어모은 뒤 탈압박: 동료 길을 막은 상대를 내 쪽으로 끌어들이고 열리는 길로 ──
    if (!sp && !B.inHands && !e.isGk && pressure < 0.85) {
      let near = 0; for (const o of teamOf(opp)) if (d2(o, e) < 6) near++;
      const keep = clamp(0.45 + 0.5 * (0.35 * e.n.dribbling + 0.2 * e.n.technique + 0.15 * e.n.agility + 0.15 * e.n.composure + 0.15 * e.n.strength) - 0.09 * near, 0.15, 0.95);
      let best = null;
      for (const [C, oc] of direct) {
        if (oc.ground > 0.6 || oc.value < V(ti, X, Y) + 0.008 || C.isGk) continue;
        // 길을 막는 주된 상대가 나에게 다가올 만큼 가까운가
        const blk = mainBlocker(ti, X, Y, oc.PX, oc.PY);
        if (!blk || d2(blk, e) > 13 || d2(blk, e) < 2) continue;
        // 나에게 끌려올 상대들(10m 안 + 길을 막던 상대)은 길에서 빠진다고 봄
        const drawn = new Set([blk]); for (const o of teamOf(opp)) if (!o.isGk && d2(o, e) < 10) drawn.add(o);
        const pAfter = groundSurvive(ti, X, Y, oc.PX, oc.PY, oc.d, -1, drawn) * clamp(0.97 - oc.d * 0.004, 0.5, 0.97);
        // 끌려온 상대만큼 받는 동료 주변이 비어 가치가 커짐
        const u = keep * (pAfter * (oc.value + 0.012) - (1 - pAfter) * lossAt(ti, (X + oc.PX) / 2, (Y + oc.PY) / 2)) - (1 - keep) * lossAt(ti, X, Y) + 0.003 * (e.eff.dribble - 3) + noise();
        if (!best || u > best.u) best = { kind: 'draw', drawFor: C.idx, toward: blk, u };
      }
      if (best) opts.push(best);
    }

    // 슈팅
    if (!sp && X > 70 && Math.abs(Y - 34) < 24) {
      let screen = 0;
      for (const o of teamOf(opp)) { if (o.isGk) continue; const OX = lx(ti, o.x), OY = ly(ti, o.y); if (OX <= X || OX > L) continue; const t = (OX - X) / (L - X); if (Math.abs(OY - (Y + (34 - Y) * t)) < 1.6 + 2 * t) screen++; }
      const xg = xgAt(ti, e.x, e.y) * (1 - pressure * 0.45) * Math.pow(0.78, Math.min(screen, 4)) * curlK(e, X, Y) * (tick - (e.fromCross ?? -99) < 15 ? P.crossFinish : 1);
      const dist = Math.hypot(L - X, Y - 34);
      const longW = dist > 18 ? (0.25 + 0.45 * e.n.longShots) * (1 - pressure * 0.5) : 1;
      const u = xg * (P.shotK + 0.25 * (e.eff.shoot - 3)) * longW + (inst.shootPref - 3) * 0.008 + 0.06;
      const thr = P.shotThr - (isAttacker(e) ? P.shotThrAtt : 0) - 0.012 * Math.min(e.drb || 0, 4) - 0.015 * (e.eff.shoot - 3) - (dist > 18 ? 0.065 * e.n.longShots : 0) - Math.min(0.05, 0.005 * (T[ti].chain || 0));
      if (xg >= thr) opts.push({ kind: 'shoot', u: u + noise() });
    }
    // 측면 마무리: 박스 안 동료 위치·공중볼 능력·수비 위치로 ① 먼 쪽 하이볼 ② 빠른 저탄도(니어·중앙) 중 고름
    //  (골문 앞 빠른 땅볼·땅볼 컷백·근처 동료에게 다시 주기는 패스 후보에서 박스 안 슈팅 기대값으로 비교)
    if (!sp && X > 78 && Math.abs(Y - 34) > 12) {
      const sideS = Y < 34 ? -1 : 1;
      const hs = m => 0.45 * m.n.heading + 0.35 * m.n.jumping + 0.2 * m.n.strength;
      const defs = teamOf(opp).filter(o => !o.isGk);
      let bestC = null, bestH = null, bestW = null;
      for (const m of mates) {
        if (m === e || m.isGk) continue;
        const MX = lx(ti, m.x) + T[ti].dir * m.vx * 0.6, MY = ly(ti, m.y) + T[ti].dir * m.vy * 0.6;
        if (MX < 86 || Math.abs(MY - 34) > 14) continue;
        let dn = null, dd = 1e9; for (const o of defs) { const d0 = Math.hypot(lx(ti, o.x) - MX, ly(ti, o.y) - MY); if (d0 < dd) { dd = d0; dn = o; } }
        const far = (MY - 34) * sideS < -1;
        // ① 하이볼: 공중볼 경합(헤더 능력 vs 가장 가까운 수비) → 헤더 골 기대값
        const pH = dd > 3 ? 0.75 : sigmoid((hs(m) - (dn ? hs(dn) : 0.4)) * 5 + (dd - 1.5) * 0.6);
        const uH = pH * (0.55 + 0.4 * e.n.crossing) * xgAt(ti, wx(ti, MX), wy(ti, MY)) * 0.7 * P.shotK * P.crossK * (far ? 1.3 : 0.85);
        // ② 빠른 저탄도: 니어·중앙으로 달려드는 선수, 수비와 떨어져 있을수록
        const near = (MY - 34) * sideS > -4 && MX > 90;
        const pW = clamp((dd - 1) / 4.5, 0.05, 0.5) * (0.5 + 0.45 * e.n.crossing) * (near ? 1 : 0.25);
        const uW = pW * xgAt(ti, wx(ti, MX), wy(ti, MY)) * 1.0 * P.shotK * P.crossK;
        const lossC = (1 - Math.max(pH, pW)) * lossAt(ti, X, Y) * 0.3;
        if (!bestH || uH - lossC > bestH.u) bestH = { kind: 'cross', ctype: 'high', u: uH - lossC, to: m, TX: clamp(MX + 1, 88, 100), TY: clamp(MY, 24, 44) };
        if (!bestW || uW - lossC > bestW.u) bestW = { kind: 'cross', ctype: 'whip', u: uW - lossC, to: m, TX: clamp(MX + 1.5, 90, 100.5), TY: clamp(MY, 26, 42) };
      }
      // 두 종류 중 기대값 비율로 고름(판단력이 높을수록 더 나은 쪽)
      if (bestH && bestW) { const a = Math.max(1e-4, bestH.u), b = Math.max(1e-4, bestW.u), pw = 1 + 2 * e.n.decisions; bestC = rng.chance(a ** pw / (a ** pw + b ** pw)) ? bestH : bestW; }
      else bestC = bestH || bestW;
      if (bestC) { bestC.u = bestC.u * (0.7 + 0.12 * e.eff.cross) * (Math.abs(Y - 34) < 21 ? 1.1 : 1) + noise(); opts.push(bestC); }
    }
    // 드리블: 목표 구역(골대·포켓·줄 사이)까지 자력으로 갈 수 있나 → 도착하면 포위되나 → 그때 선택지가 있나
    // 내다보는 깊이 1~3단계 = 침착성·판단력·예측력 (깊이 1이면 "공간이 있으니 간다")
    if (!sp && !B.inHands) {
      const plan = (e.n.composure + e.n.decisions + e.n.anticipation) / 3;
      const depth = 1 + (plan > 0.6 ? 1 : 0) + (plan > 0.72 ? 1 : 0);
      const take = e.n.dribbling * 0.5 + e.n.agility * 0.25 + e.n.flair * 0.25;
      const vm = e.vmax * (0.6 + 0.12 * e.n.dribbling);
      const lossHere = lossAt(ti, X, Y);
      // 방향 후보: 곧장 앞 / 안쪽(하프스페이스·골대 쪽) / 바깥
      const gy = X > 70 ? 34 : Y < 34 ? 20 : 48;
      const dirs = [[1, 0, 1], [0.8, clamp((gy - Y) / 20, -0.6, 0.6), 1], [0.85, Y < 34 ? -0.45 : 0.45, 1]];
      const sideS = Y < 34 ? -1 : 1, wideNow = Math.abs(Y - 34) > 10;
      // 인버티드 윙어·인사이드 포워드: 측면에서 박스 모서리로 대각선 돌파, 모서리 근처에서는 중앙으로 가로지름
      if (cutsIn(e) && wideNow && X > 55) {
        if (X < 84) { const cx = 89 - X, cy = 34 + sideS * 19 - Y; dirs.push([cx, cy, P.cutInK, 'cutin']); }
        else dirs.push([0.35, -sideS * 0.94, P.cutInK, 'cutin']);
      }
      // 윙어: 터치라인 따라 엔드라인 쪽으로
      if (byline(e) && Math.abs(Y - 34) > 16 && X > 58) dirs.push([1, sideS * 0.12, P.bylineK, 'byline']);
      let best = null;
      for (const [ddx, ddy, dk, dtag] of dirs) {
        const n = Math.hypot(ddx, ddy), ux = ddx / n, uy = ddy / n;
        const Lc = X > 78 ? 7 : 8;
        const QX = clamp(X + ux * Lc, 1, 100), QY = clamp(Y + uy * Lc, 2, 66);
        // 1단계: 내가 먼저 닿나 (경로 끝까지 상대 도착 시간 비교)
        const tM = Lc / vm;
        let tO = 1e9, near = 0;
        for (const o of teamOf(opp)) {
          const OX = lx(ti, o.x), OY = ly(ti, o.y);
          const t = clamp(((OX - X) * (QX - X) + (OY - Y) * (QY - Y)) / (Lc * Lc), 0, 1);
          tO = Math.min(tO, reach(o, wx(ti, X + (QX - X) * t), wy(ti, Y + (QY - Y) * t), undefined, P.legR) - t * tM);
          if (Math.hypot(OX - X, OY - Y) < 5) near++;
        }
        const first = sigmoid(tO * 4);
        let succ = first * 0.95 + (1 - first) * take * 0.45 * Math.pow(0.8, near);
        let val = V(ti, QX, QY), k = 1;
        if (depth >= 2) {
          // 2단계: 도착 순간 주변 상대(그 사이 다가올 수 있는 상대 포함)
          let sur = 0; for (const o of teamOf(opp)) { const dq = Math.hypot(lx(ti, o.x) - QX, ly(ti, o.y) - QY); if (dq < 3 + o.vmax * tM * 0.6) sur++; }
          k *= Math.pow(0.86, Math.max(0, sur - 1));
        }
        if (depth >= 3) {
          // 3단계: 그 지점에서 쓸 수 있는 선택지 수 (패스 길 열린 동료 + 슈팅)
          let optsN = 0;
          for (const m of mates) { if (m === e || m.isGk) continue; const MX = lx(ti, m.x), MY = ly(ti, m.y), dm = Math.hypot(MX - QX, MY - QY); if (dm < 6 || dm > 30) continue; if (laneGap(ti, QX, QY, MX, MY) > 2.5 && V(ti, MX, MY) > val - 0.01) optsN++; }
          if (QX > 82 && Math.abs(QY - 34) < 18) optsN++;
          k *= optsN === 0 ? 0.75 : optsN === 1 ? 0.92 : 1.04;     // 하나뿐이면 강요된 선택
        }
        const carrier = (e.roleName === '볼 플레잉 디펜더' || e.roleName === '리베로' || e.roleName === '와이드 CB' || e.roleName === '인버티드 풀백') && X < 62 && first > 0.7 ? 0.006 : 0;
        const u = succ * val * k * (1 + 0.012 * (e.eff.dribble - 3)) * (X > 80 ? Math.pow(0.9, e.drb || 0) : 1) - (1 - succ) * lossHere + carrier + (e.isGk ? -1 : 0);
        const uk = u * (u > 0 ? dk : 1);
        if (!best || uk > best.u) best = { kind: 'dribble', u: uk, QX, QY, tag: dtag };
      }
      best.u += noise();
      opts.push(best);
      const pressure2 = pressure;
      // 키핑: 템포가 느릴수록 덜 손해
      const ph = clamp(0.03 + pressure * (0.55 - 0.3 * (e.n.strength * 0.4 + e.n.balance * 0.3 + e.n.firstTouch * 0.3)), 0, 0.6);
      opts.push({ kind: 'hold', u: (1 - ph) * V(ti, X, Y) * (0.92 - 0.012 * (inst.tempo - 3) + 0.006 * (e.eff.hold - 3) - 0.02 * (e.holds || 0) - (X > 78 ? 0.14 : X > 68 ? 0.05 : 0)) - ph * lossAt(ti, X, Y) + noise() });
    }
    // 클리어 (위험 지역 압박)
    if (X < 25 && pressure > 0.6 && !e.isGk) opts.push({ kind: 'clear', u: 0.012 + (1 - e.n.composure) * 0.012 + noise() });

    opts.sort((a, b) => b.u - a.u);
    if (DIAG) lastAlt = opts.filter(o => o.kind === 'pass' || o.kind === 'long' || o.kind === 'chip').map(o => ({ p: o.p, prog: o.prog }));
    lastOpts = opts;
    return opts[0] || { kind: 'hold', u: 0 };
  }

  // ── 세부 전술: 패스 순간의 판단 (원투·3자 움직임) ──
  const runK = e => (e.eff.runs + e.eff.attack) / 2;   // 뛰어 들어가려는 성향
  function freeAhead(ti, X, Y, need = 5) { return spaceAt(ti, X, Y) > need && laneGap(ti, X - 8, Y, X, Y) > 1.5; }
  function microOnPass(e, to, X, Y, PX, PY) {
    const ti = e.ti, offLine = secondLast(1 - ti, ti);
    const d = Math.hypot(PX - X, PY - Y);
    // 원투: 짧게 주고 앞 빈 공간으로 뛰어 다시 받기
    if (!e.isGk && d < 22 && PX - X > -4 && X > 35 && X < 90 && runK(e) >= 2.5) {
      const RX = Math.min(Math.max(X, PX) + 9, offLine + 1), RY = clamp(Y + (PY - Y) * 0.3 + (Math.abs(PY - Y) < 6 ? (Y < 34 ? 5 : -5) : 0), 3, 65);
      const pr = 0.12 + 0.06 * (e.eff.runs - 3) + 0.2 * e.n.offTheBall + 0.1 * e.n.teamwork;
      if (freeAhead(ti, RX, RY) && rng.chance(pr)) { e.wall = { X: RX, Y: RY, until: tick + 28, kind: 'onetwo' }; ev('move', { team: ti, p: e.idx, kind: 'onetwo' }); return; }
    }
    // 3자 움직임: 받는 동료 앞쪽 제3의 선수가 미리 빈 곳으로 뜀
    let best = null, bs = 0;
    for (const c of teamOf(ti)) {
      if (c === e || c === to || c.isGk || c.wall || lineIdx(c) === 0 || runK(c) < 2.5) continue;
      const CX = lx(ti, c.x), CY = ly(ti, c.y);
      if (CX < PX - 2 || Math.hypot(CX - PX, CY - PY) > 26) continue;
      const RX = Math.min(CX + 10, offLine + 1), RY = clamp(CY + (34 - CY) * 0.15, 3, 65);
      if (!freeAhead(ti, RX, RY)) continue;
      const sc = (0.5 + c.n.offTheBall) * (0.6 + 0.1 * c.eff.runs) * (0.5 + 0.5 * c.n.anticipation);
      if (sc > bs) { bs = sc; best = { c, RX, RY }; }
    }
    if (best && rng.chance(0.1 + 0.1 * to.n.vision)) { best.c.wall = { X: best.RX, Y: best.RY, until: tick + 30, kind: 'thirdman' }; ev('move', { team: ti, p: best.c.idx, kind: 'thirdman' }); }
  }

  function execute(e, o) {
    const ti = e.ti;
    if (o.kind !== 'hold') e.holds = 0;
    e.drb = o.kind === 'dribble' ? (e.drb || 0) + 1 : 0;
    const [, nd] = nearestOpp(e);
    const pressure = clamp(1 - (nd - 1) / 4, 0, 1);
    const wasSP = B.setPiece;
    if (o.kind === 'pass' || o.kind === 'long' || o.kind === 'chip') {
      const X = lx(ti, e.x), PX = lx(ti, o.tx);
      kickTo(e, o.tx, o.ty, o.kind === 'pass' ? 'pass' : 'long', { pressure, soft: o.soft });
      B.pass = { from: e.idx, to: o.to.idx, t: tick, x0: e.x, y0: e.y, tx: o.tx, ty: o.ty, long: o.kind === 'long', lofted: o.kind !== 'pass', ptype: o.ptype, pred: o.p, offside: o.offside && !wasSP, prog: PX - X, sp: wasSP };
      if (o.ptype === 'through') o.to.runUntil = Math.max(o.to.runUntil, tick + 22);
      B.pass.lead = o.kind === 'pass' && /^(lead|space|through)/.test(o.ptype);
      if (B.pass.lead) o.to.runUntil = Math.max(o.to.runUntil, tick + Math.ceil(ballT(o.d, o.soft) * 10) + 4);
      if (o.kind !== 'pass') B.cross = { from: e.idx, t: tick, target: o.to.idx, lofted: true };   // 띄운 패스: 떨어지는 곳에서 공중볼 경합
      if (o.relayTo != null) { o.to.relay = { to: o.relayTo, until: tick + 30 }; ev('move', { team: ti, p: o.to.idx, kind: 'relay' }); }
      B.pass.drawFor = e.drawFor; e.drawFor = -1;
      e.cool = 3;
      if (DIAG) DIAG.push({ pred: o.p, dprog: PX - X, dy: ly(ti, o.ty) - ly(ti, e.y), pr: pressure, alt: lastAlt, ptype: o.ptype + (o.kind === 'long' ? '-long' : ''), d: Math.hypot(PX - X, ly(ti, o.ty) - ly(ti, e.y)) });
      if (!wasSP && o.kind === 'pass') microOnPass(e, o.to, X, ly(ti, e.y), PX, ly(ti, o.ty));
    } else if (o.kind === 'shoot') {
      shoot(e);
    } else if (o.kind === 'cross') {
      const tgt = o.to || null, TX = o.TX ?? 96, TY = o.TY ?? 34;
      kickTo(e, wx(ti, TX), wy(ti, TY), 'cross', { pressure, low: o.ctype === 'whip' });
      B.cross = { from: e.idx, t: tick, target: tgt ? tgt.idx : -1 };
      B.pass = { from: e.idx, to: tgt ? tgt.idx : -1, t: tick, x0: e.x, y0: e.y, tx: wx(ti, TX), ty: wy(ti, TY), long: true, cross: true, ptype: o.ctype || 'high', prog: TX - lx(ti, e.x) };
    } else if (o.kind === 'clear') {
      const TX = 60 + rng.next() * 20, TY = rng.next() * 68;
      kickTo(e, wx(ti, TX), wy(ti, TY), 'clear', { pressure });
      ev('clear', { team: ti, p: e.idx });
      B.pass = null;
    } else if (o.kind === 'draw') {
      // 끌어모으기: 그 상대 쪽으로 살짝 몰며 버팀, 곧 다시 판단
      e.action = 'dribble'; e.drawFor = o.drawFor;
      const X = lx(ti, e.x), Y = ly(ti, e.y), BX2 = lx(ti, o.toward.x), BY2 = ly(ti, o.toward.y), dd = Math.hypot(BX2 - X, BY2 - Y) || 1;
      e.dribT = { X: X + (BX2 - X) / dd * 2, Y: Y + (BY2 - Y) / dd * 2 };
      e.cool = Math.round(6 + rng.next() * 4);
      ev('move', { team: ti, p: e.idx, kind: 'draw' });
    } else if (o.kind === 'dribble') {
      e.action = 'dribble';
      if (o.tag && tick - (e.tagT || -999) > 60) { e.tagT = tick; ev('move', { team: ti, p: e.idx, kind: o.tag }); }
      const X = lx(ti, e.x), Y = ly(ti, e.y);
      // 앞쪽으로, 가까운 상대에게서 비켜서
      let ay = 0;
      for (const op of teamOf(1 - ti)) { const OX = lx(ti, op.x) - X, OY = ly(ti, op.y) - Y; const dd = Math.hypot(OX, OY); if (dd < 7 && OX > -2) ay -= Math.sign(OY || 1) * (7 - dd); }
      const inward = X > 70 ? (34 - Y) * 0.25 : 0;
      e.dribT = o.QX != null ? { X: Math.min(o.QX + (o.QX - X) * 0.2, 103), Y: clamp(o.QY + ay * 0.3, 2, 66) } : { X: Math.min(X + 9, 103), Y: clamp(Y + ay * 0.8 + inward, 2, 66) };
      e.cool = Math.round(4 + rng.next() * 5);
    } else {
      e.action = 'hold'; e.cool = Math.round(5 + rng.next() * 6); e.holds = (e.holds || 0) + 1;
    }
  }

  // ── 목표 위치 ──
  // 줄 번호 (0 수비, 1 미드, 2 공격) — 기본 위치 기준
  const lineIdx = e => (e.home.base.x < 30 ? 0 : e.home.base.x < 58 ? 1 : 2);
  // 상대와의 최소 거리 (로컬 좌표)
  function spaceAt(ti, X, Y) {
    let m = 99; for (const o of E) if (o.ti !== ti) { const d = Math.hypot(lx(ti, o.x) - X, ly(ti, o.y) - Y); if (d < m) m = d; } return m;
  }
  // A→P 패스 길에서 가장 가까운 상대까지 거리
  function laneGap(ti, AX, AY, PX, PY) {
    const vx = PX - AX, vy = PY - AY, L2 = vx * vx + vy * vy || 1; let m = 99;
    for (const o of E) { if (o.ti === ti) continue; const OX = lx(ti, o.x), OY = ly(ti, o.y); const t = clamp(((OX - AX) * vx + (OY - AY) * vy) / L2, 0.05, 0.95); const d = Math.hypot(OX - AX - vx * t, OY - AY - vy * t); if (d < m) m = d; }
    return m;
  }

  // 땅볼 경로 생존 확률: 경로 위 상대가 공보다 먼저 닿는가. fromT>0이면 그 구간 이후는 공이 떠 있어 무시(띄운 공)
  function groundSurvive(ti, X, Y, PX, PY, d, fromT, skip = null) {
    let survive = 1; const vx = PX - X, vy = PY - Y, dd = d * d || 1;
    for (const o of E) {
      if (o.ti === ti || o === skip || (skip && skip.has && skip.has(o))) continue;
      const OX = lx(ti, o.x), OY = ly(ti, o.y);
      const t = clamp(((OX - X) * vx + (OY - Y) * vy) / dd, 0, 1.05);
      if (fromT > 0 && t > fromT && t < 0.85) continue;
      if (fromT > 0 && t >= 0.85) continue;            // 낙하지점 경합은 따로 계산
      const ballT = t * d / 15 + 0.15;
      const oppT = reach(o, wx(ti, X + vx * t), wy(ti, Y + vy * t), undefined, P.legR);
      survive *= 1 - sigmoid((ballT - oppT) * 4 - 1.8) * (t > 0.9 ? 0.4 : P.laneBlock);
    }
    return survive;
  }
  // 경로를 가장 크게 막는 상대
  function mainBlocker(ti, X, Y, PX, PY) {
    const vx = PX - X, vy = PY - Y, dd = vx * vx + vy * vy || 1; let best = null, bd = 3;
    for (const o of E) { if (o.ti === ti || o.isGk) continue; const OX = lx(ti, o.x), OY = ly(ti, o.y); const t = clamp(((OX - X) * vx + (OY - Y) * vy) / dd, 0.1, 0.9); const ld = Math.hypot(OX - X - vx * t, OY - Y - vy * t); if (ld < bd) { bd = ld; best = o; } }
    return best;
  }
  const BXof = ti => lx(ti, B.owner >= 0 ? E[B.owner].x : B.x);
  // 침투 역할: 뛰어 들어가려는 성향이 큰 선수(공격 지역에서는 다가오기보다 공간으로 뜀)
  // 측면 역할: 안으로 파고드는 역할(인버티드 윙어·인사이드 포워드) / 터치라인 따라 크로스하는 윙어
  const cutsIn = e => /인버티드 윙어|인사이드 포워드/.test(e.roleName || '');
  const byline = e => e.roleName === '윙어' || ((e.roleGroup === 'W' || e.roleGroup === 'WM' || e.roleGroup === 'WB') && e.eff.width <= 1.5 && e.eff.cross >= 4);
  // 안으로 파고들어 박스 모서리에서 먼 포스트로 감아 차기
  const curlK = (e, X, Y) => cutsIn(e) && X > 82 && X < 94 && Math.abs(Y - 34) > 8 && Math.abs(Y - 34) < 22 ? P.curlXg : 1;
  // 공격 포지션(최전방·측면 공격·공격형 MF)
  const isAttacker = e => !e.isGk && (lineIdx(e) === 2 || e.roleGroup === 'W' || e.roleGroup === 'AM' || e.roleGroup === 'ST');
  const isDefender = e => !e.isGk && lineIdx(e) === 0;
  const isRunner = e => !e.isGk && (e.eff.runs >= 3 || runK(e) >= 3.5 || ((e.roleGroup === 'FB' || e.roleGroup === 'WB') && e.eff.overlap !== 'none' && e.eff.attack >= 3));
  // ── 공격 중 조직: 팀 길이 압축(라인 끌어올리기) → 비운 주요 자리 메우기(연쇄 2단계) → 너무 붙은 목표 밀어내기 ──
  let coverN = 0;
  function organize(ti, team, target, anchor, carrier, CX, CY, restSet, BX) {
    const opp = 1 - ti, inst = T[ti].inst;
    const field = team.filter(m => !m.isGk && m.idx !== B.owner && target.has(m));
    if (!field.length) return;
    const moving = m => (m.sup && m.sup.until > tick) || (m.wall && m.wall.until > tick) || m.runUntil > tick || m.crash;
    // 1) 팀 길이 상한: 가장 앞 선수(침투 중 제외) 기준 35~40m 뒤까지만, 뒷줄은 공 따라 올라옴
    let front = carrier ? CX : BX;
    for (const m of field) if (!m.runUntil || m.runUntil <= tick) front = Math.max(front, target.get(m).X);
    let oppTop = 105; for (const o of teamOf(opp)) { if (o.isGk) continue; const ox = lx(ti, o.x); if (ox < BX - 10) oppTop = Math.min(oppTop, ox); }
    const Lcap = 38 - (inst.line - 3) * 2.5;
    const minX = Math.min(front - Lcap, BX - 8, oppTop + 6);
    for (const m of field) { const t = target.get(m); if (t.X < minX) t.X = t.X + (minX - t.X) * 0.8; }
    // 2) 연쇄 커버: 전술 자리에서 8m 넘게 떠난 선수의 자리(공 주변 25m 안, 또는 공 뒤 중앙, 또는 휴식 수비)를
    //    비어 있는 동료와 한 번에 짝지어(헝가리안) 덮고, 덮으러 간 선수의 자리도 같은 방식으로 → 최대 3단계(50% → 35% → 20%)
    const bxc = carrier ? CX : BX, byc = carrier ? CY : 34;
    const used = new Set();
    let holes = [];
    for (const m of field) {
      const a = anchor.get(m), t = target.get(m); if (!a) continue;
      if (Math.hypot(t.X - a.X, t.Y - a.Y) < 8) continue;
      const nearBall = Math.hypot(a.X - bxc, a.Y - byc) < 25, behindC = a.X < bxc && Math.abs(a.Y - 34) < 22;
      if (nearBall || behindC || restSet.has(m)) holes.push({ X: a.X, Y: a.Y, who: m });
      used.add(m);
    }
    const K = [0.5, 0.35, 0.2];
    for (let lvl = 0; lvl < 3 && holes.length; lvl++) {
      const free = field.filter(m => !used.has(m) && !moving(m) && !(carrier && m === carrier));
      if (!free.length) break;
      const n = Math.max(holes.length, free.length), BIG = 1e4;
      const cost = Array.from({ length: n }, (_, hi) => Array.from({ length: n }, (_, fi) => {
        if (hi >= holes.length || fi >= free.length) return BIG / 2;
        const t = target.get(free[fi]), d = Math.hypot(t.X - holes[hi].X, t.Y - holes[hi].Y);
        return d > 20 ? BIG : d;
      }));
      const asg = hungarian(cost), next = [];
      for (let hi = 0; hi < holes.length; hi++) {
        const fi = asg[hi]; if (fi == null || fi >= free.length || cost[hi][fi] >= BIG) continue;
        const m = free[fi], t = target.get(m), ox = t.X, oy = t.Y;
        t.X += (holes[hi].X - t.X) * K[lvl]; t.Y += (holes[hi].Y - t.Y) * K[lvl];
        used.add(m); coverN++;
        if (Math.hypot(t.X - ox, t.Y - oy) > 3) next.push({ X: ox, Y: oy, who: m });
      }
      holes = next;
    }
    // 3) 간격 정리: 목표끼리 너무 붙으면(압박 근처 6m, 평소 8m) 서로 밀어냄 — 공 받으러 가는 선수·침투 중인 선수는 덜 움직임
    const press = carrier ? clamp(1 - (nearestOpp(carrier)[1] - 1.5) / 6, 0, 1) : 0;
    for (let i = 0; i < field.length; i++) for (let j = i + 1; j < field.length; j++) {
      const A = field[i], Bm = field[j], ta = target.get(A), tb = target.get(Bm);
      const near = carrier && Math.min(Math.hypot(ta.X - CX, ta.Y - CY), Math.hypot(tb.X - CX, tb.Y - CY)) < 15;
      const minD = near ? 8 - 2 * press : 8;
      const dx = tb.X - ta.X, dy = tb.Y - ta.Y, d = Math.hypot(dx, dy);
      if (d >= minD || d < 0.01) continue;
      const push = (minD - d) / 2, ux = dx / d, uy = dy / d;
      const wa = moving(A) ? 0.2 : 1, wb = moving(Bm) ? 0.2 : 1, ws = wa + wb;
      ta.X -= ux * push * 2 * wa / ws; ta.Y -= uy * push * 2 * wa / ws;
      tb.X += ux * push * 2 * wb / ws; tb.Y += uy * push * 2 * wb / ws;
      ta.Y = clamp(ta.Y, 2, 66); tb.Y = clamp(tb.Y, 2, 66);
    }
  }
  // ── 공 주변 지원: 공 가진 선수 둘레에 각도를 달리한 받을 자리 2~3곳(삼각형·사각형), 그 구역에서 상대보다 1명 더 ──
  // 공격 지역(66m+)에서는 침투 역할이 오버랩·언더랩·뒷공간 침투를 먼저 하고, 다가오는 지원은 그 밖의 선수가 맡음
  function supportBall(ti, team, target, carrier, CX, CY, offLine, restSet) {
    for (const m of team) if (m.sup && (m.sup.until <= tick || !carrier || m.sup.c !== carrier.idx)) m.sup = null;
    if (!carrier) return;
    const opp = 1 - ti, inst = T[ti].inst, sideS = CY < 34 ? -1 : 1;
    const [, nd] = nearestOpp(carrier);
    const press = clamp(1 - (nd - 1.5) / 6, 0, 1);
    const shortK = clamp(1 - (3 - inst.directness) * 0.08 - (3 - inst.tempo) * 0.03, 0.8, 1.2);   // 짧게 주고받는 팀일수록 가까이
    const Rn = (9.5 - 3 * press) * shortK, Rf = (13.5 - 4 * press) * shortK;
    const final = CX >= 66;
    // 1) 공격 지역: 침투 역할 선수의 오버랩·언더랩·채널 침투
    if (final) {
      let running = team.filter(m => m !== carrier && ((m.wall && m.wall.until > tick) || m.runUntil > tick)).length;
      for (const m of team) {
        if (running >= 2) break;
        if (m === carrier || m.isGk || !isRunner(m) || restSet.has(m) || (m.wall && m.wall.until > tick) || m.runUntil > tick) continue;
        const MX = lx(ti, m.x), MY = ly(ti, m.y);
        if (Math.hypot(MX - CX, MY - CY) > 30 || MX > offLine + 1) continue;
        if (!rng.chance(0.02 + 0.04 * m.n.offTheBall + 0.015 * (m.eff.runs - 3))) continue;
        const g = m.roleGroup, wideC = Math.abs(CY - 34) > 15, ballSideM = (MY - 34) * sideS > -6;
        let kind, RX, RY;
        if (wideC && ballSideM && (g === 'FB' || g === 'WB' || g === 'WM') && m.eff.overlap !== 'under' && MX < CX + 2) { kind = 'overlap'; RX = CX + 10; RY = 34 + sideS * 29; }
        else if (wideC && MX < CX + 4) { kind = 'underlap'; RX = CX + 8; RY = 34 + sideS * 12; }
        else {
          // 채널: 가장 가까운 상대 수비 둘 사이 틈으로 수비 뒤 침투
          const defs = teamOf(opp).filter(o => !o.isGk && lx(ti, o.x) > offLine - 6).map(o => ly(ti, o.y)).sort((a, b) => a - b);
          let gy = MY, gw = 0; for (let k = 0; k + 1 < defs.length; k++) { const w = defs[k + 1] - defs[k], cy = (defs[k] + defs[k + 1]) / 2; if (w > 6 && Math.abs(cy - MY) < 16 && w - Math.abs(cy - MY) * 0.3 > gw) { gw = w - Math.abs(cy - MY) * 0.3; gy = cy; } }
          kind = 'channel'; RX = Math.min(offLine + 7, 100); RY = gy;
          m.runUntil = tick + 25; m.runY = RY; ev('move', { team: ti, p: m.idx, kind: 'channel' }); running++; continue;
        }
        if (!freeAhead(ti, RX, RY, kind === 'underlap' ? 3 : 4)) continue;
        m.wall = { X: Math.min(RX, 102), Y: RY, until: tick + 30, kind }; ev('move', { team: ti, p: m.idx, kind }); running++;
      }
    }
    // 2) 지원 인원: 기본 2명, 압박이 세거나 구역 수적 우위가 없으면 3명
    const ZR = 15;
    let ours = 1, theirs = 0;
    for (const o of teamOf(opp)) if (!o.isGk && Math.hypot(lx(ti, o.x) - CX, ly(ti, o.y) - CY) < ZR) theirs++;
    const busy = m => m === carrier || m.isGk || (m.wall && m.wall.until > tick) || m.runUntil > tick || m.crash || (final && isRunner(m)) || (restSet.has(m) && CX > 45);
    const near = [];
    for (const m of team) { if (m === carrier || m.isGk) continue; const t = target.get(m); if (!t) continue; if (Math.hypot(t.X - CX, t.Y - CY) < ZR) { ours++; if (!busy(m) && Math.hypot(t.X - CX, t.Y - CY) <= Rf + 1) near.push(m); } }
    let need = 2 + (press > 0.55 || ours - 1 <= theirs ? 1 : 0);
    // 3) 받을 자리 후보: 공 둘레 두 반경 × 12방향, 패스 길이 열려 있고 빈 곳, 뒤로 너무 처지지 않게
    const spots = [];
    if (near.length < need && (tick / 3 | 0) % 2 === 0)
    for (const r of [Rn, Rf]) for (let k = 0; k < 12; k++) {
      const th = k * Math.PI / 6, X = CX + Math.cos(th) * r, Y = CY + Math.sin(th) * r;
      if (X < 3 || X > Math.max(offLine - 0.5, CX) || Y < 2 || Y > 66) continue;
      const fwd = Math.cos(th);
      const lane = clamp((laneGap(ti, CX, CY, X, Y) - 1) / 4, 0, 1), sp = Math.min(spaceAt(ti, X, Y), 8) / 8;
      spots.push({ X, Y, th, sc: 1.0 * lane + 0.7 * sp + 0.25 * fwd - (fwd < -0.6 ? 0.25 : 0) - (Math.abs(Y - 34) > 30 ? 0.3 : 0) });
    }
    spots.sort((a, b) => b.sc - a.sc);
    // 이미 공 근처에 있는 동료가 쓰는 방향은 빼고, 서로 60° 이상 벌어진 자리를 고름
    const used = near.map(m => { const t = target.get(m); return Math.atan2(t.Y - CY, t.X - CX); });
    const angOk = th => used.every(u => Math.abs(Math.atan2(Math.sin(th - u), Math.cos(th - u))) > Math.PI / 3.2);
    const pick = [];
    for (const sp of spots) { if (near.length + pick.length >= need) break; if (!angOk(sp.th)) continue; pick.push(sp); used.push(sp.th); }
    // 4) 자리마다 가장 빨리 닿는 비어 있는 동료를 배정(전술 자리에서 너무 멀면 제외)
    const taken = new Set(near);
    for (const sp of pick) {
      let bm = null, bt = 1e9;
      const SX = wx(ti, sp.X), SY = wy(ti, sp.Y);
      for (const m of team) {
        if (taken.has(m) || busy(m)) continue;
        const t = target.get(m); if (!t) continue;
        const far = Math.hypot(t.X - sp.X, t.Y - sp.Y); if (far > 22 + 4 * m.eff.freedom) continue;
        const tm = reach(m, SX, SY, 0.2) + far * 0.04 + (lineIdx(m) === 0 && CX > 55 ? 1.5 : 0);
        if (tm < bt) { bt = tm; bm = m; }
      }
      if (!bm) continue;
      taken.add(bm);
      bm.sup = { X: sp.X, Y: sp.Y, c: carrier.idx, until: tick + 12 };
    }
    for (const m of team) if (m.sup && m.sup.until > tick && !busy(m)) { target.set(m, { X: m.sup.X, Y: m.sup.Y }); m.spot = { X: m.sup.X, Y: m.sup.Y }; }
    // 5) 공 쪽으로 이동: 반대편 가장 넓은 공격수 1명만 넓게 두고 나머지는 공 쪽으로 조금
    const shift = clamp(0.18 + (3 - inst.attWidth) * 0.05, 0.05, 0.35);
    let farW = null, fd = -1;
    for (const m of team) { const t = target.get(m); if (!t || m.isGk) continue; const d = (34 - t.Y) * sideS; if (d > fd && lineIdx(m) >= 1) { fd = d; farW = m; } }
    for (const m of team) {
      if (m === farW || m.isGk || (m.sup && m.sup.until > tick) || (m.wall && m.wall.until > tick)) continue;
      const t = target.get(m); if (!t || (t.Y - CY) * sideS > 0) continue;
      t.Y = t.Y + (CY - t.Y) * shift;
    }
  }
  function updateTargets() {
    const pt = possTeam();
    const bxw = B.owner >= 0 ? E[B.owner].x : B.x, byw = B.owner >= 0 ? E[B.owner].y : B.y;
    // 공 경합: 팀별로 가장 빨리 닿을 선수
    const chase = [null, null];
    chaseNow = [null, null];
    if (B.owner < 0 && !B.dead && !B.shot) {
      const s = Math.hypot(B.vx, B.vy);
      const stop = B.z > 0.5 ? Math.min(s * (B.vz / G * 2 + 0.3), 40) : s * s / (2 * 2.6);
      const px = clamp(B.x + (s ? B.vx / s : 0) * stop * 0.7, 0, L), py = clamp(B.y + (s ? B.vy / s : 0) * stop * 0.7, 0, W);
      for (const ti of [0, 1]) {
        let best = null, bt = 1e9;
        for (const e of teamOf(ti)) {
          if (e.isGk && lx(ti, px) > 18) continue;
          const t = reach(e, px, py, prio(e) ? 0 : undefined, P.legR) - (prio(e) ? P.chaseBonus : 0);
          if (t < bt) { bt = t; best = e; }
        }
        chase[ti] = best ? { e: best, x: px, y: py } : null;
        chaseNow[ti] = best;
      }
    }
    for (const ti of ((tick / 3) | 0) % 2 ? [1, 0] : [0, 1]) {
      const inst = T[ti].inst, sh = T[ti].shout || {};
      const BX = lx(ti, bxw), BY = ly(ti, byw);
      const opp = 1 - ti;
      const mover = B.owner >= 0 ? E[B.owner] : B;
      const BXp = clamp(BX + (T[ti].dir > 0 ? mover.vx : -mover.vx) * 2.0, 0, 105);
      const team = teamOf(ti);
      const lineAdj = inst.line;
      // ── 압박할 선수 ──
      let pressers = [];
      if (pt === opp && B.owner >= 0 && !B.inHands && !B.dead) {
        const pl = inst.pressLine;
        const zone = pl === 'high' ? 105 : pl === 'mid' ? 68 : 45;
        const counter = inst.onLoss === 'counterpress' && tick - T[ti].possSince < 50;
        if (BX < zone || counter) {
          const gsx = wx(ti, Math.max(0, BX - 2));
          const cand = team.filter(e => !e.isGk && (counter || lx(ti, e.x) < BX + 3)).map(e => ({ e, d: Math.hypot(e.x - gsx, e.y - byw), t: reach(e, gsx, byw) })).sort((a, b) => a.t - b.t);
          const inten = inst.pressIntensity;
          const r = 9 + inten * 3 + (counter ? 8 : 0);
          if (cand[0] && cand[0].d < r + cand[0].e.eff.press * 2) pressers.push(cand[0].e);
          if (cand[1] && ((inten >= 4 || counter) && cand[1].e.eff.press >= 3 || BX < 32) && cand[1].d < r) pressers.push(cand[1].e);
          if (cand[2] && BX < 24 && cand[2].d < 12) pressers.push(cand[2].e);
        }
      }
      const offLine = secondLast(opp, ti);
      // 국면 전환
      for (const e of team) {
        if (e.idx === B.owner) continue;
        const want = pt === ti ? 'att' : 'def';
        const confirm = want === 'def' ? 3 : 10;
        if (e.phase !== want && tick - T[ti].possSince >= confirm + Math.round(3 * (1.5 - e.n.anticipation) * 2)) e.phase = want;
        e.rush = false;
      }
      // ── 팀 국면: 빌드업 / 전진 / 공격 정착 / 역습 ──
      const tp = T[ti];
      if (pt === ti) {
        let oppAhead = 0; for (const o of teamOf(opp)) if (!o.isGk && lx(ti, o.x) > BX) oppAhead++;
        if (tick - tp.possSince < 15 && BX > 30 && oppAhead <= 5) tp.counterUntil = tick + 90;
        if (oppAhead >= 8) tp.counterUntil = 0;
        tp.phase = (tp.counterUntil || 0) > tick ? 'counter' : BX < 38 ? 'build' : BX < 68 ? 'prog' : 'settle';
      } else tp.phase = 'def';
      // 상대 수비 줄·미드필드 줄 사이(포켓) 높이
      let pocketX = null;
      if (pt === ti) {
        const xs = teamOf(opp).filter(o => !o.isGk).map(o => lx(ti, o.x)).sort((a, b) => b - a);
        const defL = (xs[0] + xs[1] + xs[2] + xs[3]) / 4, midL = (xs[4] + xs[5] + xs[6] + xs[7]) / 4;
        if (defL - midL > 6) pocketX = (defL + midL) / 2;
      }
      // ── 기준점(앵커) ──
      const anchor = new Map();
      for (const e of team) {
        const h = e.home; let X, Y;
        if (e.isGk) continue;
        if (e.phase === 'att') {
          // 빌드업(기본 배치) → 전진 → 공격 정착(공격 시 형태)으로 공 위치에 따라 이어서 변함, 블록 전체가 공을 따라 올라감
          const BXa = Math.max(BX, Math.min(BXp, BX + 15));   // 공이 앞으로 가는 중이면 미리 올라감
          const f = clamp((BXa - 25) / 45, 0, 1);
          const bx = h.base.x + (h.base.x < 30 ? 2 : 6), by = h.base.y + (h.base.y - 34) * 0.18;
          X = bx + (h.att.x - bx) * f + clamp((BXa - 30) * 0.3, -6, 6) * (1 - f) + clamp((BXa - 75) * 0.35, -8, 9) * f + (lineAdj - 3) * 2 + (sh.attack || 0) * 3;
          Y = by + (h.att.y - by) * f + (BY - 34) * 0.18;
          if (h.att.x > 70 && BXa > 72 && h.att.lane !== 'H') X += clamp((BXa - 72) * 0.5, 0, 10);   // 공이 박스 쪽으로 가면 앞선은 박스 안까지
          // 하프스페이스 담당은 상대 두 줄 사이(포켓)에서 받을 준비
          if (h.att.lane === 'H' && pocketX && f > 0.4 && tp.phase !== 'counter') X = X + (Math.max(pocketX, BX - 4) - X) * Math.min(1, (f - 0.4) * 2.5);
          if (tp.phase === 'counter' && (lineIdx(e) === 2 || (lineIdx(e) === 1 && e.eff.attack >= 4))) X = Math.max(X, Math.min(BX + 16, 100));
          if (e.eff.drop >= 4 && BX < 65) { X -= (e.eff.drop - 3) * 4; Y += (BY - Y) * 0.15; }
          if (e.eff.overlap === 'over' && BX > 50 && Math.abs(BY - h.att.y) < 20) X += 4;
        } else {
          const baseLine = 30 + (lineAdj - 3) * 5;
          const bxl = Math.min(BX, BXp);
          const backLine = clamp(baseLine - 2 + (bxl - 50) * 0.45, Math.min(10, bxl - 3), Math.max(bxl - 6, 7));
          const pl = inst.pressLine;
          X = backLine + (h.def.x - T[ti].minDef) * 0.62 + (h.base.x > 60 ? (pl === 'high' ? 8 : pl === 'low' ? -7 : 0) : 0);
          Y = 34 + (h.def.y - 34) * 0.9 + (BY - 34) * 0.5;
          Y = 34 + (Y - 34) * (inst.funnel === 'center' ? 1.05 : 0.95);
          X = Math.min(X, BX + (h.base.x > 60 ? 6 : 1));
        }
        anchor.set(e, { X: clamp(X, 6, 100), Y: clamp(Y, 3, 65) });
      }
      // 지공 자리 바꾸기: 공격 정착 중 앞선 두 명이 일정 시간 서로 자리를 맞바꿈 (윙어↔하프스페이스, 스트라이커 내려오기)
      if (pt === ti && tp.phase === 'settle') {
        if (!tp.rotNext) tp.rotNext = tick + 60;
        if (tick >= tp.rotNext) {
          tp.rotNext = tick + 260 + Math.round(rng.next() * 200);
          const front = team.filter(m => !m.isGk && m.idx !== B.owner && m.home.att.x > 70 && anchor.has(m) && !(m.rot && m.rot.until > tick)).sort((a, b) => anchor.get(a).Y - anchor.get(b).Y);
          if (front.length >= 2) {
            const k = Math.floor(rng.next() * (front.length - 1)), A1 = front[k], A2 = front[k + 1];
            const fr = (A1.eff.freedom + A2.eff.freedom) / 2 + 2 * (A1.n.offTheBall + A2.n.offTheBall) / 2;
            if (rng.chance(clamp(0.25 + 0.12 * fr, 0.2, 0.9))) {
              const a1 = anchor.get(A1), a2 = anchor.get(A2);
              const st = A1.roleGroup === 'ST' ? A1 : A2.roleGroup === 'ST' ? A2 : null;
              A1.rot = { dX: a2.X - a1.X - (st === A1 ? 10 : 0), dY: a2.Y - a1.Y, until: tick + 80 };
              A2.rot = { dX: a1.X - a2.X - (st === A2 ? 10 : 0), dY: a1.Y - a2.Y, until: tick + 80 };
              ev('move', { team: ti, p: A1.idx, kind: 'rotate' });
            }
          }
        }
        for (const m of team) if (m.rot && m.rot.until > tick && anchor.has(m)) { const a = anchor.get(m); a.X += m.rot.dX; a.Y = clamp(a.Y + m.rot.dY, 3, 65); }
      } else if (pt !== ti) for (const m of team) m.rot = null;
      let restSet = new Set();
      // 휴식 수비: 상대 진영에 남은 상대 공격수 수 + 1명은 공 뒤, 그 공격수보다 골문 쪽에
      if (pt === ti) {
        let oppFwd = 0, oppTop = 105;
        for (const o of teamOf(opp)) { if (o.isGk) continue; const ox = lx(ti, o.x); if (ox < Math.min(BX - 15, 62)) { oppFwd++; oppTop = Math.min(oppTop, ox); } }
        const need = clamp(oppFwd + 1, 2, 4);
        const deep = team.filter(e => !e.isGk && e.idx !== B.owner && anchor.has(e)).sort((a, b) => a.home.att.x - b.home.att.x).slice(0, need);
        restSet = new Set(deep);
        for (const e of deep) { const a = anchor.get(e); a.X = Math.max(6, Math.min(a.X, BX - 8, oppTop + 6)); }
      }
      const target = new Map();
      if (pt !== ti) {
        // ── 수비: 빈자리 메우기 재배정 ──
        const field = team.filter(e => !e.isGk && e.idx !== B.owner);
        const free = field.filter(e => !pressers.includes(e));
        const slots = field.map(e => {
          const a = anchor.get(e);
          const imp = 100 - Math.hypot(a.X - BX, a.Y - BY) * 0.8 - Math.max(0, a.X - BX) * 0.6 - (a.X < 30 ? -12 : 0);
          return { owner: e, X: a.X, Y: a.Y, imp, line: lineIdx(e) };
        }).sort((a, b) => b.imp - a.imp).slice(0, free.length);
        if (free.length) {
          const cost = free.map(p => slots.map(sl => Math.hypot(lx(ti, p.x) - sl.X, ly(ti, p.y) - sl.Y) * 0.9 + Math.abs(lineIdx(p) - sl.line) * 9 + (sl.owner === p ? -5 : 0) + (p.eff.defend <= 2 && sl.line < lineIdx(p) ? 10 : 0)));
          const asg = hungarian(cost);
          free.forEach((p, k) => { const sl = slots[asg[k]]; target.set(p, { X: sl.X, Y: sl.Y, cover: sl.owner !== p }); });
        }
        // 마크: 한 상대에 한 명만
        const marked = new Set();
        const order = [...target.keys()].sort((a, b) => target.get(a).X - target.get(b).X);
        for (const e of order) {
          const t = target.get(e);
          const boxD = BX < 32 && lineIdx(e) === 0;
          const man = inst.marking === 'man';
          let mk = null, md = man || boxD ? 12 : 7;
          for (const o of teamOf(opp)) {
            if (o.isGk || marked.has(o) || o.idx === B.owner) continue;
            const d = Math.hypot(lx(ti, o.x) - t.X, ly(ti, o.y) - t.Y); if (d < md) { md = d; mk = o; }
          }
          if (mk) {
            marked.add(mk);
            const k = (boxD ? 0.85 : man ? 0.75 : inst.marking === 'mixed' ? 0.6 : 0.45) * (0.6 + 0.4 * e.n.marking);
            const MX = lx(ti, mk.x) - 1.5, MY = ly(ti, mk.y) + (34 - ly(ti, mk.y)) * 0.08;
            t.X += (MX - t.X) * k; t.Y += (MY - t.Y) * k;
          }
        }
      } else {
        // ── 공격: 빈 공간·패스 길·위협·지원 거리 ──
        const carrier = B.owner >= 0 && E[B.owner].ti === ti ? E[B.owner] : null;
        const CX = carrier ? lx(ti, carrier.x) : BX, CY = carrier ? ly(ti, carrier.y) : BY;
        const chosen = [];
        // 오버랩·언더랩: 측면에서 공을 가진 동료를 바깥(풀백·윙백) 또는 안쪽(중앙 MF)으로 지나쳐 뜀
        if (carrier && CX > 48 && CX < 92 && Math.abs(CY - 34) > 10 && (carrier.action === 'hold' || carrier.action === 'dribble' || carrier.cool > 2) && (tick + ti) % 5 === 0) {
          const sideS = CY < 34 ? -1 : 1, wide = Math.abs(CY - 34) > 18;
          for (const m of team) {
            if (m === carrier || m.isGk || m.wall || m.runUntil > tick) continue;
            const MX = lx(ti, m.x), MY = ly(ti, m.y);
            if ((MY - 34) * sideS < -4 || MX > CX + 2 || MX < CX - 22) continue;
            const g = m.roleGroup, ov = m.eff.overlap;
            let kind = null, RX, RY;
            if ((g === 'FB' || g === 'WB' || g === 'WM') && ov !== 'none' && ov !== 'under' && m.eff.attack >= 2.5 && Math.abs(CY - 34) < 27) { kind = 'overlap'; RX = CX + 9; RY = 34 + sideS * 30; }
            else if ((g === 'CM' || g === 'AM' || (g === 'FB' && ov === 'under') || (g === 'WB' && ov === 'under')) && wide && runK(m) >= 2.5) { kind = 'underlap'; RX = CX + 8; RY = 34 + sideS * 14; }
            if (!kind || !freeAhead(ti, RX, RY, kind === 'underlap' ? 3 : 4.5)) continue;
            if (rng.chance(0.05 + 0.04 * (m.eff.attack - 3) + 0.05 * m.n.offTheBall + 0.03 * m.n.teamwork)) { m.wall = { X: Math.min(RX, 102), Y: RY, until: tick + 35, kind }; ev('move', { team: ti, p: m.idx, kind }); break; }
          }
        }
        // 박스 침투: 측면 공격 지역에서 공을 가지면 니어·파·페널티 스폿으로 들어감
        const crash = new Map();
        if (carrier && CX > 74 && Math.abs(CY - 34) > 14) {
          const sideS = CY < 34 ? -1 : 1;
          const spots = [{ X: 97, Y: 34 + sideS * 4 }, { X: 95, Y: 34 - sideS * 6 }, { X: 92, Y: 34 }];
          const cands = team.filter(m => m !== carrier && !m.isGk && (lineIdx(m) === 2 || (lineIdx(m) === 1 && runK(m) >= 3)) && lx(ti, m.x) > 62)
            .sort((a, b) => (lineIdx(b) - lineIdx(a)) || (Math.abs(ly(ti, a.y) - 34) - Math.abs(ly(ti, b.y) - 34)));
          cands.slice(0, 3).forEach((m, k) => crash.set(m, { X: Math.min(spots[k].X, Math.max(offLine - 0.3, 90)), Y: spots[k].Y }));
        }
        const field = team.filter(e => !e.isGk && e.idx !== B.owner).sort((a, b) => Math.hypot(lx(ti, a.x) - CX, ly(ti, a.y) - CY) - Math.hypot(lx(ti, b.x) - CX, ly(ti, b.y) - CY));
        for (const e of field) {
          const a = anchor.get(e);
          const prev = e.spot;
          // 0.6~0.9초마다 다시 고름 (선수마다 엇갈리게)
          const due = !prev || (tick + e.idx * 3) % 10 === 0 || Math.hypot(prev.X - a.X, prev.Y - a.Y) > 12 + e.eff.freedom * 3;
          let best = prev;
          if (due) {
            const back0 = lineIdx(e) === 0 && e.home.att.x < 52;
            const R = back0 ? 4 + e.eff.freedom * 2.6 : 6 + e.eff.freedom * 3 + 5 * e.n.decisions + (sh.attack > 0 ? 2 : 0);   // 포메이션 자리는 담당 구역 기준
            const cands = [{ X: a.X, Y: a.Y }];
            for (let k = 0; k < 6; k++) { const th = k * Math.PI / 3 + (tick % 2) * Math.PI / 6; cands.push({ X: a.X + Math.cos(th) * R * 0.55, Y: a.Y + Math.sin(th) * R * 0.55 }, { X: a.X + Math.cos(th) * R, Y: a.Y + Math.sin(th) * R }); }
            if (carrier) { const dx = a.X - CX, dy = a.Y - CY, dd = Math.hypot(dx, dy) || 1; cands.push({ X: CX + dx / dd * 13, Y: CY + dy / dd * 13 }); }
            if (prev) cands.push({ X: prev.X, Y: prev.Y, keep: true });
            // 나를 따라붙는 상대(마크맨): 판단력·예측력이 높을수록 "내가 움직이면 어디로 따라올지"를 예상
            let marker = null, mdist = 6; for (const o of teamOf(opp)) { const dd = Math.hypot(lx(ti, o.x) - lx(ti, e.x), ly(ti, o.y) - ly(ti, e.y)); if (dd < mdist) { mdist = dd; marker = o; } }
            const foresee = (e.n.anticipation + e.n.decisions) / 2;
            // 지금 마크맨이 막고 있는 동료 패스 길 (더미런으로 열어줄 대상)
            const blocked = [];
            if (marker && carrier) for (const q of team) { if (q === e || q === carrier || q.isGk) continue; const QX = lx(ti, q.x), QY = ly(ti, q.y); const vx = QX - CX, vy = QY - CY, L2 = vx * vx + vy * vy; if (L2 < 25 || L2 > 900) continue; const MX0 = lx(ti, marker.x), MY0 = ly(ti, marker.y); const t = clamp(((MX0 - CX) * vx + (MY0 - CY) * vy) / L2, 0.1, 0.9); if (Math.hypot(MX0 - CX - vx * t, MY0 - CY - vy * t) < 2.5) blocked.push({ QX, QY, vx, vy, L2 }); }
            let bs = -1e9, bestDecoy = false;
            for (const c of cands) {
              c.X = clamp(c.X, 4, 102); c.Y = clamp(c.Y, 2, 66);
              if (e.runUntil <= tick && c.X > Math.max(offLine - 0.5, CX)) c.X = Math.max(offLine - 0.5, CX);
              const sp = Math.min(spaceAt(ti, c.X, c.Y), 10) / 10;
              let lane = carrier ? clamp((laneGap(ti, CX, CY, c.X, c.Y) - 1) / 5, 0, 1) : 0.5;
              let decoy = 0, arrive = 0;
              if (marker && carrier) {
                // 마크맨 예상 위치: 내 후보 지점의 골문 쪽 2m로 따라옴(상대 예측력만큼)
                const follow = 0.35 + 0.5 * marker.n.anticipation;
                const MX0 = lx(ti, marker.x), MY0 = ly(ti, marker.y);
                const PMX = MX0 + (c.X - 2 - MX0) * follow, PMY = MY0 + (c.Y + (34 - c.Y) * 0.05 - MY0) * follow;
                // 예상 마크맨 기준 패스 길: 마크맨이 길 위에 남으면 막힘
                const vx = c.X - CX, vy = c.Y - CY, L2 = vx * vx + vy * vy || 1, t = clamp(((PMX - CX) * vx + (PMY - CY) * vy) / L2, 0.05, 0.95);
                const gapM = Math.hypot(PMX - CX - vx * t, PMY - CY - vy * t);
                const lanePred = Math.min(lane, clamp((gapM - 1) / 5, 0, 1));
                lane = lane * (1 - foresee) + lanePred * foresee;
                // 더미런: 마크맨을 끌고 가서 막혀 있던 동료 길이 열리면 가산(팀워크·예측력)
                for (const b of blocked) { const t2 = clamp(((PMX - CX) * b.vx + (PMY - CY) * b.vy) / b.L2, 0.1, 0.9); if (Math.hypot(PMX - CX - b.vx * t2, PMY - CY - b.vy * t2) > 4) decoy = Math.max(decoy, 0.35 * (0.4 + 0.6 * e.n.teamwork) * foresee); }
              }
              // 도착 시간: 상대보다 먼저 그 자리에 닿으면 프리하게 받음
              { const CXw = wx(ti, c.X), CYw = wy(ti, c.Y); const tMe = reach(e, CXw, CYw, 0.1) * 1.07; let tOp = 1e9; for (const o of teamOf(opp)) tOp = Math.min(tOp, reach(o, CXw, CYw)); arrive = tMe < tOp ? 0.15 * foresee : 0; }
              const db = Math.hypot(c.X - CX, c.Y - CY);
              const supp = (e.eff.drop >= 3 || lineIdx(e) === 1) ? clamp(1 - Math.abs(db - 14) / 14, 0, 1) : clamp(1 - Math.abs(db - 22) / 22, 0, 1) * 0.5;
              let crowd = 0; for (const q of chosen) if (Math.hypot(q.X - c.X, q.Y - c.Y) < 8) crowd += 1;
              // 아직 자리를 안 고른 동료·공 가진 선수와도 최소 간격(약 10m)
              for (const q of team) { if (q === e || q.isGk) continue; const QX = q.spot && q.idx !== B.owner ? q.spot.X : lx(ti, q.x), QY = q.spot && q.idx !== B.owner ? q.spot.Y : ly(ti, q.y); const dq = Math.hypot(QX - c.X, QY - c.Y); if (dq < 10) crowd += (10 - dq) / 10; }
              const da = Math.hypot(c.X - a.X, c.Y - a.Y);
              const pull = -Math.pow(da / R, 2) * (back0 ? 0.75 - e.eff.freedom * 0.1 : 0.45 - e.eff.freedom * 0.05);
              const wide = (e.eff.width <= 2 && Math.abs(a.Y - 34) > 14) ? (Math.abs(c.Y - 34) / 34) * 0.25 * (3 - e.eff.width) : 0;
              const thr = threat(c.X, c.Y) * 3 * (0.55 + 0.15 * e.eff.attack + (sh.attack || 0) * 0.1);
              const back = lineIdx(e) === 0 && e.home.att.x < 52;   // 뒷줄(휴식 수비)은 자리 유지가 우선
              const sc = (back ? 0.3 : 0.9) * sp + 0.8 * lane + thr + 0.45 * supp + pull * (back ? 2.5 : 1) - 0.35 * crowd + wide + (back ? 0 : decoy + arrive) + (c.keep ? 0.12 : 0) + rng.next() * 0.03;
              if (sc > bs) { bs = sc; best = { X: c.X, Y: c.Y }; bestDecoy = decoy > 0.18 && !c.keep; }
            }
            e.spot = best;
            if (bestDecoy && tick - e.decoyT > 300) { e.decoyT = tick; ev('move', { team: ti, p: e.idx, kind: 'decoy' }); }
          }
          chosen.push(best);
          let X = best.X, Y = best.Y;
          // 원투·3자·오버랩·언더랩 움직임
          if (crash.has(e)) { X = crash.get(e).X; Y = crash.get(e).Y; e.crash = true; } else e.crash = false;
          if (e.wall && e.wall.until > tick) { X = e.wall.X; Y = e.wall.Y; }
          else if (e.wall) e.wall = null;
          // 침투
          if (e.runUntil > tick) { X = offLine + 6; if (e.runY != null) Y = e.runY; }
          else { e.runY = null; if (carrier && CX > 35 && e.eff.runs >= 3 && rng.chance(0.0018 * (e.eff.runs - 2) * (0.6 + e.n.offTheBall) * (inst.runsBehind ? 1.4 : 1) * (CX > 68 && lineIdx(e) === 2 ? 1.8 : 1))) e.runUntil = tick + 25; }
          if (e.runUntil <= tick) X = Math.min(X, Math.max(offLine - 0.5, CX));
          target.set(e, { X: clamp(X, 6, 102), Y });
        }
        // 레인 비우지 않기: 공격 정착 중 앞쪽(68m 이상) 5레인 중 빈 곳은 같은 레인에 둘 있는 쪽에서 가까운 선수가 채움
        if (tp.phase === 'settle') {
          const laneOf = Y => Y < 13.6 ? 0 : Y < 27.2 ? 1 : Y < 40.8 ? 2 : Y < 54.4 ? 3 : 4, LY = [7, 20, 34, 48, 61];
          const fr = [...target.entries()].filter(([m, t]) => t.X > 68 && !m.crash && !(m.wall && m.wall.until > tick) && m.runUntil <= tick);
          const cnt = [0, 0, 0, 0, 0]; for (const [, t] of fr) cnt[laneOf(t.Y)]++;
          if (B.owner >= 0 && E[B.owner].ti === ti && lx(ti, E[B.owner].x) > 68) cnt[laneOf(ly(ti, E[B.owner].y))]++;
          for (let l = 0; l < 5; l++) {
            if (cnt[l]) continue;
            let pick = null, pd = 1e9;
            for (const [m, t] of fr) { const ml = laneOf(t.Y); if (cnt[ml] < 2 || Math.abs(ml - l) > 1) continue; const dd = Math.abs(t.Y - LY[l]); if (dd < pd) { pd = dd; pick = [m, t]; } }
            if (pick) { cnt[laneOf(pick[1].Y)]--; pick[1].Y = LY[l]; cnt[l]++; }
          }
        }
        supportBall(ti, team, target, carrier, CX, CY, offLine, restSet);
        organize(ti, team, target, anchor, carrier, CX, CY, restSet, BX);
      }
      // ── 최종 목표 ──
      for (const e of team) {
        if (e.idx === B.owner) continue;
        let X, Y;
        if (e.isGk) {
          if (e.phase === 'att') { X = Math.max(e.home.att.x + Math.max(0, BX - 50) * 0.12 * (e.eff.attack / 3), 4); Y = 34; }
          else {
            const dx = BX, dy = BY - 34, dd = Math.hypot(dx, dy) || 1;
            const out = clamp(1.5 + dd * 0.06 + (BX > 50 ? (e.eff.attack - 1) * 2.5 : 0), 1.2, BX > 50 ? 16 : 6);
            X = Math.max(0.5, dx / dd * out); Y = 34 + dy / dd * out;
            if (B.owner >= 0 && E[B.owner].ti !== ti && BX < 18 && Math.abs(BY - 34) < 16) {
              const near = team.some(o => !o.isGk && Math.hypot(lx(ti, o.x) - BX, ly(ti, o.y) - BY) < 3 && lx(ti, o.x) < BX);
              if (!near) { const k = 0.35 + 0.5 * e.n.rushingOut; X = X + (BX - X) * k; Y = Y + (BY - Y) * k; e.rush = true; }
            }
          }
        } else {
          const t = target.get(e) || anchor.get(e) || { X: e.home.base.x, Y: e.home.base.y };
          X = t.X; Y = t.Y; e.cover = !!t.cover;
        }
        let tx = wx(ti, X), ty = wy(ti, Y);
        if (pressers.includes(e)) {
          const gx = wx(ti, 0), gy = 34, ddx = gx - bxw, ddy = gy - byw, dd = Math.hypot(ddx, ddy) || 1;
          const k = pressers[0] === e ? 0.9 : pressers[1] === e ? Math.min(4, dd * 0.3) : 1.5;
          tx = bxw + ddx / dd * k; ty = byw + ddy / dd * k;
        }
        if (chase[ti] && chase[ti].e === e) { tx = chase[ti].x; ty = chase[ti].y; }
        if (B.pass && B.pass.to === e.idx && B.owner < 0) {
          const s = Math.hypot(B.vx, B.vy), pa = B.pass;
          const ax = pa.tx - pa.x0, ay = pa.ty - pa.y0, prog = ((B.x - pa.x0) * ax + (B.y - pa.y0) * ay) / (ax * ax + ay * ay || 1);
          if (pa.lofted && B.z > 0.3) { const tl = (B.vz + Math.sqrt(Math.max(0, B.vz * B.vz + 2 * G * B.z))) / G; tx = B.x + B.vx * (tl + 0.1); ty = B.y + B.vy * (tl + 0.1); }   // 실제 떨어질 곳
          else if (pa.lead && prog < 0.85) { tx = pa.tx; ty = pa.ty; }              // 공간 패스: 공이 갈 곳으로 먼저 달려감
          else if (s > 1) { const ux = B.vx / s, uy = B.vy / s; const t = Math.max(1, (e.x - B.x) * ux + (e.y - B.y) * uy); tx = B.x + ux * t; ty = B.y + uy * t; }
          else { tx = B.x; ty = B.y; }
        }
        if (B.ctrl && B.ctrl.idx === e.idx && B.owner < 0) {                    // 첫 터치로 밀어 둔 공을 다시 잡으러 감
          const s = Math.hypot(B.vx, B.vy), stop = s * s / (2 * 2.6);
          tx = B.x + (s > 0.3 ? B.vx / s * stop * 0.75 : 0); ty = B.y + (s > 0.3 ? B.vy / s * stop * 0.75 : 0);
        }
        tx = clamp(tx, -1, L + 1); ty = clamp(ty, -1, W + 1);
        if (pt !== ti && e.wall) e.wall = null;
        const hot = pressers.includes(e) || (chase[ti] && chase[ti].e === e) || prio(e) || (e.sup && e.sup.until > tick) || e.runUntil > tick || e.rush || (e.wall && e.wall.until > tick) || (e.crash && pt === ti);
        // 목표 변화 완화 (급하지 않을 때)
        if (hot || e.tx == null) { e.tx = tx; e.ty = ty; }
        else { e.tx += (tx - e.tx) * 0.3; e.ty += (ty - e.ty) * 0.3; }
        const recover = e.phase === 'def' && lx(ti, e.tx) < lx(ti, e.x) - 6 && (e.home.base.x < 58 || e.eff.defend >= 4 || e.cover);
        const breakRun = e.phase === 'att' && (tick - T[ti].possSince < 40 || T[ti].phase === 'counter') && lx(ti, e.tx) > lx(ti, e.x) + 8 && e.eff.attack >= 3.5;
        e.urgent = hot || recover || breakRun;
        // 공을 따라 블록이 올라갈 때 뒷줄은 빠르게 따라붙음 (라인 올리기)
        e.stepUp = e.phase === 'att' && lx(ti, e.tx) > lx(ti, e.x) + 4;
        e.press = pressers.includes(e);
      }
    }
  }

  // ── 이동 ──
  function move(e) {
    if (e.stun > 0) { e.stun--; e.vx *= 0.7; e.vy *= 0.7; }
    // 몸 방향: 뛰면 진행 방향, 서 있으면 공 쪽 / 공을 가지면 공격 방향으로 몸을 돌림(등 뒤 압박이 있으면 느리게)
    {
      const sp = Math.hypot(e.vx, e.vy);
      if (e.idx === B.owner) { if (e.action === 'dribble' && sp > 1) faceTo(e, e.vx, e.vy, 0.35); else faceTo(e, T[e.ti].dir, 0, 0.14 * (0.5 + e.n.agility) * (1 - 0.85 * backPress(e))); }
      else if (sp > 2.2) faceTo(e, e.vx, e.vy, 0.25);
      else faceTo(e, B.x - e.x, B.y - e.y, 0.2);
      // 둘러보기: 공을 안 가졌을 때 주기적으로, 공이 나에게 오는 중이면 한 번 더
      if (e.idx !== B.owner && !e.isGk && (tick - e.scanT >= e.scanEvery || (B.pass && B.pass.to === e.idx && tick - e.scanT > 6 && rng.chance(0.15 + 0.5 * e.n.vision)))) doScan(e);
    }
    let tx = e.tx, ty = e.ty, urgent = e.urgent;
    if (e.idx === B.owner) {
      if (e.action === 'dribble' && e.dribT) { tx = wx(e.ti, e.dribT.X); ty = wy(e.ti, e.dribT.Y); urgent = true; }
      else { tx = e.x; ty = e.y; }
      if (B.inHands || B.setPiece) { tx = e.x; ty = e.y; }
    }
    const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy);
    let vmax = e.vmax * fatigue(e) * (e.idx === B.owner ? 0.6 + 0.12 * e.n.dribbling : 1);
    const jog = urgent ? 1 : e.stepUp ? clamp(0.25 + d / 36, 0.25, 0.6) : clamp(0.06 + d / 50, 0.06, 0.4);
    vmax *= jog;
    // 드리블 차단: 앞을 막은 수비가 있으면 느려짐
    if (e.idx === B.owner && d > 0.3) {
      for (const o of E) {
        if (o.ti === e.ti) continue;
        const ox = o.x - e.x, oy = o.y - e.y, od = Math.hypot(ox, oy);
        if (od < 2.3 && (ox * dx + oy * dy) / (od * d || 1) > 0.2) { vmax *= 0.3 + 0.35 * (e.n.agility * 0.5 + e.n.dribbling * 0.5); break; }
      }
    }
    let dvx, dvy;
    if (d < 0.25) { dvx = -e.vx; dvy = -e.vy; }
    else { const s = Math.min(vmax, d * (prio(e) || (chaseE(e)) ? 3 : 0.8)); dvx = dx / d * s - e.vx; dvy = dy / d * s - e.vy; }
    const dv = Math.hypot(dvx, dvy), amax = e.acc * DT * (1 + e.n.agility * 0.4);
    if (dv > amax) { dvx *= amax / dv; dvy *= amax / dv; }
    e.vx += dvx; e.vy += dvy;
    e.x += e.vx * DT; e.y += e.vy * DT;
    const sp = Math.hypot(e.vx, e.vy);
    e.dist += sp * DT;
    // 체력
    e.stam -= (0.0009 + 0.0032 * (sp / 8) ** 2) * (1.45 - e.n.stamina) * 1.15;
    if (sp < 2) e.stam += 0.0006 * e.n.recovery;
    e.stam = clamp(e.stam, 5, 100);
    e.mist *= 0.9996;   // 실수 기억은 몇 분에 걸쳐 옅어짐
  }

  // ── 공 물리 ──
  function ballPhysics() {
    if (B.owner >= 0) {
      const o = E[B.owner];
      const s = Math.hypot(o.vx, o.vy);
      // 드리블: 공을 툭 차고 따라가며 다시 닿음 → 빨리 달릴수록·공간이 넓을수록 몸에서 멀어짐(그동안은 상대가 발을 넣기 쉬움)
      let off = 0.45;
      if (o.action === 'dribble' && s > 2.5 && !B.inHands) {
        o.tch = (o.tch || 0) + 1;
        const per = Math.round(5 + 4 * o.n.dribbling), ph = (o.tch % per) / per;
        const Dm = 0.6 + (s / o.vmax) * 2.4 * (1.25 - 0.55 * o.n.dribbling) * (nearestOpp(o)[1] < 4 ? 0.45 : 1);
        off = ph < 0.25 ? 0.45 + (Dm - 0.45) * ph / 0.25 : Dm - (Dm - 0.45) * (ph - 0.25) / 0.75;
      } else o.tch = 0;
      B.off = off;
      B.x = o.x + (s > 0.5 ? o.vx / s : T[o.ti].dir) * off; B.y = o.y + (s > 0.5 ? o.vy / s : 0) * off; B.z = B.inHands ? 1 : 0;
      B.vx = B.vy = B.vz = 0;
      return;
    }
    B.px = B.x; B.py = B.y;
    B.x += B.vx * DT; B.y += B.vy * DT;
    if (B.z > 0 || B.vz > 0) {
      B.vz -= G * DT; B.z += B.vz * DT;
      if (B.z <= 0) { B.z = 0; if (Math.abs(B.vz) > 2.5) { B.vz = -B.vz * 0.42; B.vx *= 0.72; B.vy *= 0.72; } else B.vz = 0; }
    } else {
      const s = Math.hypot(B.vx, B.vy);
      if (s > 0) { const ns = Math.max(0, s - (2.6 + 0.02 * s) * DT); B.vx *= ns / s; B.vy *= ns / s; }
    }
  }

  // ── 공 획득 ──
  function giveBall(e, how) {
    const prev = B.lastTeam;
    const pass = B.pass, inS = Math.hypot(B.vx, B.vy), settle = B.ctrl && B.ctrl.idx === e.idx ? B.ctrl : null;
    if (DIAG && B.ctrl) DIAG.push({ ft: settle ? 'keep' : E[B.ctrl.idx].ti === e.ti ? 'mate' : 'lost' });
    B.ctrl = null;
    let touch = false;
    B.owner = e.idx; B.lastTouch = e.idx; B.lastTeam = e.ti; B.vx = B.vy = B.vz = 0;
    // 받는 순간 몸 방향: 공이 온 쪽을 보고, 판단력·퍼스트터치·기술이 좋으면 반쯤 열린 자세(공격 방향)로
    if (pass) {
      e.fx = pass.x0 - e.x; e.fy = pass.y0 - e.y; const fn = Math.hypot(e.fx, e.fy) || 1; e.fx /= fn; e.fy /= fn;
      const dg = Math.abs(Math.atan2(Math.abs(e.y - pass.y0), Math.abs(e.x - pass.x0)));   // 옆·대각선에서 온 공은 반쯤 돌아선 채 받기 쉬움
      const open = clamp((e.n.decisions + e.n.firstTouch + e.n.technique) / 3 * 1.15 - 0.45 * backPress(e) + (dg > 0.35 ? 0.15 : 0), 0, 0.9);
      faceTo(e, T[e.ti].dir, 0, open);
    }
    if (pass) {
      const succ = E[pass.from].ti === e.ti;
      // 오프사이드
      if (succ && pass.offside && pass.to === e.idx) {
        ev('offside', { team: e.ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1) });
        ev('pass', { team: E[pass.from].ti, p: pass.from, pt: pass.ptype, pr: pass.pred, r: e.idx, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +e.x.toFixed(1), y2: +e.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: 0 });
        B.pass = null;
        setDead('freeKick', 1 - e.ti, e.x, e.y, null, 25);
        return;
      }
      ev('pass', { team: E[pass.from].ti, p: pass.from, pt: pass.ptype, pr: pass.pred, r: e.idx, ok: succ ? 1 : 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +e.x.toFixed(1), y2: +e.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: succ ? +(lx(e.ti, e.x) - lx(e.ti, pass.x0)).toFixed(1) : 0 });
      if (!succ) { ev('intercept', { team: e.ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1) }); E[pass.from].mist += 0.7; }
      // 원투·3자·오버랩 움직임 성공
      if (succ && e.wall && e.wall.until > tick) { ev('moveOk', { team: e.ti, p: e.idx, kind: e.wall.kind }); e.wall = null; }
      const pf = E[pass.from];
      if (succ && pf.relay && pf.relay.to === e.idx && pf.relay.until > tick) ev('moveOk', { team: e.ti, p: e.idx, kind: 'relay' });
      if (succ && pass.drawFor === e.idx) ev('moveOk', { team: e.ti, p: e.idx, kind: 'draw' });
      pf.relay = null;
      // 제3자 연결을 맡은 선수는 원터치로 처리
      if (succ && e.relay && e.relay.until > tick) e.oneTouch = true;
      touch = succ && !e.isGk && !e.oneTouch && !pass.sp;
      if (succ && pass.cross) e.fromCross = tick;
      e.lastFrom = succ ? pass.from : -1;
      B.pass = null;
    } else if (how === 'loose' && prev !== e.ti) ev('recover', { team: e.ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1) });
    if (prev !== e.ti || how === 'gk') { T[e.ti].possSince = tick; T[e.ti].chain = 0; T[e.ti].pairs = {}; }
    else if (pass) { T[e.ti].chain = (T[e.ti].chain || 0) + 1; const a = pass.from, b = e.idx, k = a < b ? a * 32 + b : b * 32 + a; T[e.ti].pairs = T[e.ti].pairs || {}; T[e.ti].pairs[k] = (T[e.ti].pairs[k] || 0) + 1; }
    const zx = lx(e.ti, e.x);   // 뒤쪽에선 천천히, 공격 지역에선 빠르게 처리
    e.cool = Math.round((zx < 50 ? 12 : zx < 75 ? 8 : 5) + (1 - e.n.firstTouch) * 5 + rng.next() * 7 + (T[e.ti].inst.tempo <= 2 ? 4 : T[e.ti].inst.tempo >= 4 ? -3 : 0)
      + (zx > 70 && isAttacker(e) ? -2 : 0) + (zx < 35 && isDefender(e) ? 2 : 0) - Math.round(2 * (e.n.decisions - 0.5)));
    if (e.cool < 2) e.cool = 2;
    e.drawFor = -1;
    if (e.oneTouch) { e.cool = 2; e.oneTouch = false; }
    if (settle) e.cool = Math.max(1, e.cool - (tick - settle.t0) - 2);   // 첫 터치하며 이미 다음 동작을 보고 있었음
    e.action = null;
    if (touch) receivePlan(e, inS);
  }

  // 받기 전 판단: 받는 순간 다음 동작을 먼저 정하고 그에 맞게 받음
  //  1 원터치 — 앞쪽 동료가 여유 있게 받을 수 있으면 받자마자 패스
  //  2 세우기 — 급하지 않으면 발밑에 세움, 앞쪽 침투 선수가 아직 안 뛰면 뛰기 시작을 보고 넣어 줌
  //  3 방향 터치 — 상대보다 먼저 닿는 앞 공간으로 치고 나가거나, 압박을 피해 다음 플레이 쪽으로 짧게
  //  4 버티기 — 등지고 압박을 받으면 세운 채 몸으로 막고 가까운 동료에게 내줌
  function receivePlan(e, inS) {
    const ti = e.ti, opp = 1 - ti, X = lx(ti, e.x), Y = ly(ti, e.y);
    let tP = 1e9; for (const o of teamOf(opp)) tP = Math.min(tP, reach(o, e.x, e.y, undefined, P.legR));
    const skill = 0.4 * e.n.firstTouch + 0.3 * e.n.technique + 0.3 * e.n.decisions;
    const o = decide(e);
    const isPass = o.kind === 'pass' || o.kind === 'long' || o.kind === 'chip';
    const rcv = m => ev('rcv', { team: ti, p: e.idx, m });
    // 원터치 슈팅: 박스 안에서 받자마자 차는 게 최선이면
    if (o.kind === 'shoot' && X > 86 && rng.chance(clamp(0.35 + 0.5 * e.n.finishing + 0.2 * e.n.technique - (inS > 18 ? 0.2 : 0), 0.2, 0.9))) { e.cool = 1; rcv(1); return; }
    // 1 원터치: 앞으로 가는 패스가 확실하고(받는 쪽 여유·성공 예측) 받는 기술이 되면
    if (isPass && o.prog > 3 && (o.gap ?? 1) > 0.5 && o.p > 0.72 && inS < 20 && rng.chance(clamp(skill * 1.3 - 0.25 + (tP < 1.2 ? 0.15 : 0) + (T[ti].inst.tempo - 3) * 0.05, 0.05, 0.85))) {
      e.cool = 1; rcv(1); return;
    }
    // 4 버티기: 등 뒤에 상대가 붙어 곧 닿음
    if (backPress(e) > 0.35 && tP < 1.1) { e.cool = Math.max(2, Math.min(e.cool, 4)); e.action = 'hold'; rcv(4); return; }
    // 3 방향 터치: 앞 공간으로 치고 나가는 게 최선이거나, 압박이 곧 닿아 피해야 함
    if (o.kind === 'dribble' || tP < 0.9) { rcv(3); firstTouch(e, inS, o.kind === 'dribble' ? o : null, tP < 0.9); return; }
    // 2 세우기: 앞쪽 침투 선수에게 줄 길이 있는데 아직 안 뛰고 있으면 뛰는 걸 보고 넣어 줌
    if (tP > 1.1) {
      const offLine = secondLast(opp, ti);
      let run = null, rb = 0;
      for (const m of teamOf(ti)) {
        if (m === e || m.isGk || m.runUntil > tick || !(isRunner(m) || lineIdx(m) === 2)) continue;
        const MX = lx(ti, m.x), MY = ly(ti, m.y);
        if (MX < X + 6 || MX < offLine - 14 || Math.hypot(MX - X, MY - Y) > 42) continue;
        const RX = Math.min(offLine + 6, 100), lane = laneGap(ti, X, Y, RX, MY);
        if (lane < 2.2) continue;
        const sc = lane + m.n.offTheBall * 3 + (perceive(e, m) ? 2 : 0);
        if (sc > rb) { rb = sc; run = m; }
      }
      if (run && rng.chance(0.2 + 0.3 * e.n.vision)) {
        if (rng.chance(0.45 + 0.45 * run.n.offTheBall)) { run.runUntil = tick + 22; ev('move', { team: ti, p: run.idx, kind: 'channel' }); }
        e.cool = clamp(Math.round(4 + 4 * (1 - e.n.decisions)), 3, 9);
      }
    }
    rcv(2);
  }

  // 첫 터치: 공을 세우지 않고 다음 동작 쪽(앞·압박 반대·달리던 방향)으로 밀어 놓음
  // 방향 후보마다 "내가 그 공에 다시 닿는 시간 vs 상대가 닿는 시간"을 비교 → 다가오는 상대의 진행 방향 반대(역동작)가 유리해짐
  function firstTouch(e, inS, plan = null, escape = false) {
    const ti = e.ti, dir = T[ti].dir;
    const sp = Math.hypot(e.vx, e.vy);
    const tq = 0.4 * e.n.firstTouch + 0.25 * e.n.technique + 0.2 * e.n.composure + 0.15 * e.n.agility;
    const [, nd] = nearestOpp(e);
    const pressure = clamp(1 - (nd - 1) / 5, 0, 1);
    const base = Math.atan2(0, dir);
    const angs = [0, 0.6, -0.6, 1.2, -1.2, 2.0, -2.0, Math.PI];
    if (sp > 2) angs.push(Math.atan2(e.vy, e.vx) - base);
    let best = null;
    for (const a of angs) {
      const ux = Math.cos(base + a), uy = Math.sin(base + a);
      const Lt = 2 + sp * 0.4, px = e.x + ux * Lt, py = e.y + uy * Lt;
      if (px < 0.5 || px > L - 0.5 || py < 0.5 || py > W - 0.5) continue;
      const tMe = reach(e, px, py, 0.05, 0.5);
      let tO = 1e9; for (const o of teamOf(1 - ti)) tO = Math.min(tO, reach(o, px, py, undefined, P.legR));
      const margin = tO - tMe;
      const fwd = Math.cos(a);
      // 등지고 받은 상태에서 뒤로 돌아 나가는 터치는 기술이 필요
      const turnCost = Math.max(0, -(ux * e.fx + uy * e.fy)) * (0.6 - 0.4 * tq);
      // 다음 플레이 쪽: 치고 나갈 목표(드리블 판단 지점)와 같은 방향이면 가산
      let aim = 0;
      if (plan && plan.QX != null) { const gx = wx(ti, plan.QX) - e.x, gy = wy(ti, plan.QY) - e.y, gn = Math.hypot(gx, gy) || 1; aim = 0.6 * Math.max(0, (gx * ux + gy * uy) / gn); }
      const sc = clamp(margin, -1.5, 2) + aim + fwd * (0.35 + 0.25 * e.n.decisions) * (margin > 0.3 ? 1 : 0.3) - turnCost + rng.normal() * 0.35 * (1.1 - e.n.decisions);
      if (!best || sc > best.sc) best = { sc, ux, uy, margin, a };
    }
    if (!best) return;
    // 길이: 여유가 많으면 크게 치고 나감, 붙어 있으면 짧게 / 달리는 중이면 그 속도만큼 앞으로
    let Lt = escape ? clamp(0.6 + 0.5 * best.margin, 0.5, 1.6) + sp * 0.2 : clamp(1.5 + 0.8 * best.margin, 1.5, 4) + sp * 0.3;
    // 오차: 받는 능력·압박·들어온 공 속도 → 방향이 틀어지고 길게(무겁게) 흐름
    const sig = (1.25 - tq) * (0.1 + 0.3 * pressure + Math.max(0, inS - 12) * 0.015);
    const ang = Math.atan2(best.uy, best.ux) + rng.normal() * sig;
    Lt *= 1 + Math.abs(rng.normal()) * sig * 1.6;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const v = Math.sqrt(2 * 2.6 * Lt) + Math.max(0, e.vx * ux + e.vy * uy) * 0.9;
    B.owner = -1; B.x = e.x + ux * 0.45; B.y = e.y + uy * 0.45; B.vx = ux * v; B.vy = uy * v; B.vz = 0; B.z = 0;
    B.lastTouch = e.idx; B.lastTeam = e.ti;
    B.ctrl = { idx: e.idx, t0: tick, until: tick + 30 };
    faceTo(e, ux, uy, 0.5);
    e.noTouch = 2; e.tx = B.x + ux * Lt; e.ty = B.y + uy * Lt;
  }

  function controlCheck() {
    if (B.owner >= 0 || B.dead) return;
    const s = Math.hypot(B.vx, B.vy);
    // 슈팅 중이면 GK·블록만
    if (B.shot) return;
    // 크로스 도착: 공중볼 경합
    if (B.cross && B.z < 3 && B.vz < 0 && B.z > 1.2) {
      const near = E.filter(e => Math.hypot(e.x - B.x, e.y - B.y) < 3);
      if (near.length && aerial(near) !== false) return;
    }
    if (B.z > 2.2) return;
    if (B.ctrl && tick > B.ctrl.until) B.ctrl = null;
    const passTeam = B.pass ? E[B.pass.from].ti : -1;
    // 이번 틱에 공이 지나온 선분까지 거리(빠른 공이 선수를 건너뛰지 않게)
    const sx = (B.px ?? B.x), sy = (B.py ?? B.y), vx = B.x - sx, vy = B.y - sy, l2 = vx * vx + vy * vy;
    const tp = e => l2 > 1e-6 ? ((e.x - sx) * vx + (e.y - sy) * vy) / l2 : 0;
    const segD = e => { const t = l2 > 1e-6 ? clamp(((e.x - sx) * vx + (e.y - sy) * vy) / l2, 0, 1) : 1; return Math.hypot(e.x - sx - vx * t, e.y - sy - vy * t); };
    const cands = E.filter(e => e.noTouch <= 0 && e.stun <= 0 && segD(e) < (e.ti === passTeam || (B.ctrl && B.ctrl.idx === e.idx) ? P.recvR + (B.z > 0.4 ? 0.3 : 0) : 0.9) + (e.isGk ? 0.6 : 0)).sort((a, b) => tp(a) - tp(b));
    for (const e of cands) {
      const passTi = B.pass ? E[B.pass.from].ti : -1;
      let p;
      const inBox = lx(e.ti, e.x) < 16.5 && Math.abs(ly(e.ti, e.y) - 34) < 20.2;
      if (e.isGk && inBox && passTi !== e.ti) p = 0.75 + 0.2 * e.n.handling;
      else if (B.ctrl && B.ctrl.idx === e.idx) p = clamp(0.93 + 0.06 * e.n.firstTouch - Math.max(0, s - 6) * 0.03, 0.6, 0.99);
      else if (passTi === e.ti) p = clamp(0.9 + 0.08 * e.n.firstTouch - Math.max(0, s - 16) * 0.02 - (B.pass && B.pass.lofted ? 0.22 * (1 - e.n.firstTouch) + 0.04 : 0) - (B.pass && B.pass.cross ? 0.3 * (1.2 - e.n.firstTouch) : 0), 0.35, 0.99);
      else if (passTi >= 0) p = clamp(0.12 + 0.22 * e.n.anticipation + 0.1 * e.n.positioning - Math.max(0, s - 7) * 0.025, 0.03, 0.7);
      else p = clamp(0.75 + 0.2 * e.n.firstTouch - Math.max(0, s - 8) * 0.04, 0.3, 0.98);
      if (rng.chance(p)) {
        if (e.isGk && inBox && passTi !== e.ti && B.pass) { const pass = B.pass; ev('pass', { team: passTi, p: pass.from, pt: pass.ptype, pr: pass.pred, r: e.idx, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +e.x.toFixed(1), y2: +e.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: 0 }); ev('claim', { team: e.ti, p: e.idx }); B.pass = null; B.owner = e.idx; B.lastTeam = e.ti; B.lastTouch = e.idx; B.inHands = true; T[e.ti].possSince = tick; e.cool = 25 + rng.int(0, 20); return; }
        giveBall(e, 'loose');
        return;
      }
      // 실패: 굴절
      e.noTouch = 5;
      if (passTi === e.ti) e.mist += 1;
      const a = rng.next() * Math.PI * 2; const ns = Math.max(2, s * 0.4);
      B.vx = Math.cos(a) * ns + B.vx * 0.3; B.vy = Math.sin(a) * ns + B.vy * 0.3;
      B.lastTouch = e.idx;
      if (B.pass && E[B.pass.from].ti !== e.ti) {
        const pass = B.pass; if (DIAG) DIAG.push({ src: 'deflect', pt: pass.ptype }); ev('pass', { team: passTi, p: pass.from, pt: pass.ptype, pr: pass.pred, r: -1, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +B.x.toFixed(1), y2: +B.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: 0 }); B.pass = null;
      }
      B.lastTeam = e.ti;
      return;
    }
  }

  function aerial(near) {
    const cr = B.cross; B.cross = null;
    const atk = E[cr.from].ti;
    if (cr.lofted) {
      // 띄운 패스 낙하지점: 상대가 붙어 있을 때만 경합, 아니면 받는 선수가 그냥 받음
      const field = near.filter(e => !e.isGk);
      if (!field.some(e => e.ti !== atk) || !field.some(e => e.ti === atk)) { if (field.some(e => e.ti !== atk)) B.cross = null; return false; }
      const sc = e => (0.45 * e.n.jumping + 0.25 * e.n.strength + 0.15 * e.n.bravery + 0.15 * e.n.heading) * (0.8 + 0.4 * rng.next()) * (1 - Math.hypot(e.x - B.x, e.y - B.y) / 5);
      const win = field.sort((a, b) => sc(b) - sc(a))[0];
      ev('aerial', { team: win.ti, p: win.idx, x: +win.x.toFixed(1), y: +win.y.toFixed(1) });
      if (win.ti === atk && rng.chance(0.4 + 0.45 * win.n.firstTouch)) { B.z = 0; B.vz = 0; giveBall(win, 'loose'); return; }
      const pass = B.pass; B.pass = null;
      if (pass) ev('pass', { team: atk, p: pass.from, pt: pass.ptype, pr: pass.pred, r: win.ti === atk ? win.idx : -1, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +win.x.toFixed(1), y2: +win.y.toFixed(1), long: pass.long ? 1 : 0, cross: 0, prog: 0 });
      const a = rng.next() * Math.PI * 2; B.vx = Math.cos(a) * 7; B.vy = Math.sin(a) * 7; B.vz = 2; B.lastTouch = win.idx; B.lastTeam = win.ti; win.noTouch = 4;
      return;
    }
    const gk = near.find(e => e.isGk && e.ti !== atk);
    if (gk && rng.chance(0.2 + 0.45 * gk.n.aerialReach * gk.n.commandArea)) {
      const pass = B.pass; if (pass) ev('pass', { team: atk, p: pass.from, pt: pass.ptype, pr: pass.pred, r: gk.idx, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +gk.x.toFixed(1), y2: +gk.y.toFixed(1), long: 1, cross: 1, prog: 0 });
      B.pass = null; ev('claim', { team: gk.ti, p: gk.idx });
      B.owner = gk.idx; B.lastTeam = gk.ti; B.lastTouch = gk.idx; B.inHands = true; T[gk.ti].possSince = tick; gk.cool = 25 + rng.int(0, 20); return;
    }
    const score = e => (0.6 * e.n.jumping + 0.2 * e.n.strength + 0.2 * e.n.bravery) * (0.85 + 0.3 * rng.next()) * (1 - Math.hypot(e.x - B.x, e.y - B.y) / 5) + (e.ti === atk ? 0.05 * e.n.heading : 0);
    const field = near.filter(e => !e.isGk);
    if (!field.length) return;
    const win = field.sort((a, b) => score(b) - score(a))[0];
    const pass = B.pass; B.pass = null;
    ev('aerial', { team: win.ti, p: win.idx, x: +win.x.toFixed(1), y: +win.y.toFixed(1) });
    if (win.ti === atk) {
      if (pass) ev('pass', { team: atk, p: pass.from, pt: pass.ptype, pr: pass.pred, r: win.idx, ok: 1, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +win.x.toFixed(1), y2: +win.y.toFixed(1), long: 1, cross: 1, prog: +(lx(atk, win.x) - lx(atk, pass.x0)).toFixed(1), key: 1 });
      B.x = win.x; B.y = win.y;
      if (lx(atk, win.x) > 86 && rng.chance(0.55 + 0.35 * win.n.heading)) { B.owner = -1; shoot(win, 'header'); }
      else { const a = rng.next() * Math.PI * 2; B.vx = Math.cos(a) * 6; B.vy = Math.sin(a) * 6; B.vz = 1.5; B.lastTouch = win.idx; B.lastTeam = atk; win.noTouch = 4; }
    } else {
      if (pass) ev('pass', { team: atk, p: pass.from, pt: pass.ptype, pr: pass.pred, r: win.idx, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +win.x.toFixed(1), y2: +win.y.toFixed(1), long: 1, cross: 1, prog: 0 });
      ev('clear', { team: win.ti, p: win.idx });
      const TX = wx(win.ti, 45 + rng.next() * 20), TY = rng.next() * W;
      const dx = TX - B.x, dy = TY - B.y, dd = Math.hypot(dx, dy);
      B.vx = dx / dd * 17; B.vy = dy / dd * 17; B.vz = 6; B.lastTouch = win.idx; B.lastTeam = win.ti; win.noTouch = 4;
    }
  }

  // ── 태클 ──
  function tackles() {
    if (B.owner < 0 || B.inHands || B.setPiece || B.dead) return;
    const o = E[B.owner];
    // GK 1대1 / 덮치기
    const gk = E.find(g => g.isGk && g.ti !== o.ti);
    const gd = d2(gk, o);
    if (gd < 2.6 && lx(gk.ti, o.x) < 16.5 && Math.abs(ly(gk.ti, o.y) - 34) < 20 && rng.chance(0.3)) {
      const pW = sigmoid(((0.5 * gk.n.oneOnOne + 0.3 * gk.n.rushingOut + 0.2 * gk.n.agility) - (0.5 * o.n.dribbling + 0.3 * o.n.composure + 0.2 * o.n.agility)) * 10 + 0.2);
      if (rng.chance(pW)) {
        ev('smother', { team: gk.ti, p: gk.idx, v: o.idx });
        o.stun = 6; B.owner = gk.idx; B.lastTeam = gk.ti; B.lastTouch = gk.idx; B.inHands = true; T[gk.ti].possSince = tick; gk.cool = 25 + rng.int(0, 15);
        return;
      }
    }
    // 동시 경합: 배열 순서가 아니라 가까운 수비수부터(같은 거리면 무작위) 도전
    const bd = d => B.off > 1 ? Math.min(d2(d, o), Math.hypot(d.x - B.x, d.y - B.y) + 0.3) : d2(d, o);
    const near = teamOf(1 - o.ti).filter(d => d.stun <= 0 && !d.isGk && bd(d) <= 1.7).map(d => ({ d, k: bd(d) + rng.next() * 0.3 })).sort((a, b) => a.k - b.k).map(c => c.d);
    const loose = clamp((B.off - 0.9) / 1.5, 0, 1);   // 공이 몸에서 떨어져 있는 정도
    for (const d of near) {
      const tempo = T[d.ti].inst.tackling === 'aggressive' ? 1.3 : T[d.ti].inst.tackling === 'careful' ? 0.7 : 1;
      const ownThird = lx(d.ti, o.x) < 30 ? 2 : 1;
      if (!rng.chance((0.07 + 0.07 * d.n.aggression + 0.015 * (d.eff.tackle - 3)) * tempo * ownThird * P.tackleRate)) continue;
      const shield = o.action === 'hold';
      const A = (shield ? 0.45 * o.n.strength + 0.35 * o.n.balance + 0.2 * o.n.firstTouch : 0.35 * o.n.dribbling + 0.25 * o.n.agility + 0.2 * o.n.acceleration + 0.1 * o.n.balance + 0.1 * o.n.flair) * 120 * fatigue(o) * (1 - 0.25 * loose);
      const D = (0.35 * d.n.tackling + 0.25 * d.n.positioning + 0.2 * d.n.agility + 0.1 * d.n.anticipation + 0.1 * d.n.acceleration) * 120 * fatigue(d);
      const pWin = sigmoid((D - A) / 12 - 0.15 + (ownThird > 1 ? 0.45 : 0));
      if (rng.chance(pWin)) {
        ev('tackle', { team: d.ti, p: d.idx, v: o.idx, ok: 1, x: +o.x.toFixed(1), y: +o.y.toFixed(1) });
        o.stun = 6; o.action = null; o.mist += 0.6;
        if (rng.chance(0.55 + 0.25 * d.n.tackling)) { giveBall(d, 'tackle'); T[d.ti].possSince = tick; }
        else { B.owner = -1; const a = rng.next() * Math.PI * 2; B.vx = Math.cos(a) * 4; B.vy = Math.sin(a) * 4; B.lastTouch = d.idx; B.lastTeam = d.ti; d.noTouch = 3; o.noTouch = 4; }
        return;
      } else {
        d.stun = 8;
        const inBoxF = lx(o.ti, o.x) > 88.5 && Math.abs(ly(o.ti, o.y) - 34) < 20.16;
        const foulP = (0.18 + 0.22 * d.n.aggression) * tempo * (1.2 - d.n.tackling * 0.5) * (inBoxF ? 0.25 : 1);
        if (rng.chance(foulP)) {
          ev('foul', { team: d.ti, p: d.idx, v: o.idx, x: +o.x.toFixed(1), y: +o.y.toFixed(1) });
          const X = lx(o.ti, o.x), Y = ly(o.ti, o.y);
          if (X > 88.5 && Math.abs(Y - 34) < 20.16) { setDead('penalty', o.ti, wx(o.ti, 94), wy(o.ti, 34), null, 40); }
          else setDead('freeKick', o.ti, o.x, o.y, null, 30);
          return;
        }
        ev('tackle', { team: d.ti, p: d.idx, v: o.idx, ok: 0, x: +o.x.toFixed(1), y: +o.y.toFixed(1) });
      }
    }
  }

  // ── 아웃·골 ──
  function boundary() {
    if (B.owner >= 0 || B.dead) return;
    const sh = B.shot;
    // GK 세이브
    if (sh && sh.outcome === 'saved') {
      const gk = E[sh.gk];
      const crossed = gk.ti === 0 ? (T[0].dir > 0 ? B.x < 1 : B.x > L - 1) : (T[1].dir > 0 ? B.x < 1 : B.x > L - 1);
      if (Math.hypot(gk.x - B.x, gk.y - B.y) < 2.2 || crossed) {
        B.x = clamp(B.x, 0.6, L - 0.6);
        B.shot = null;
        ev('save', { team: gk.ti, p: gk.idx, s: sh.by });
        if (rng.chance(0.35 + 0.5 * gk.n.handling)) { B.owner = gk.idx; B.lastTeam = gk.ti; B.lastTouch = gk.idx; B.inHands = true; B.x = gk.x; B.y = gk.y; T[gk.ti].possSince = tick; gk.cool = 25 + rng.int(0, 20); B.vx = B.vy = B.vz = 0; B.z = 1; }
        else if (rng.chance(0.45)) { setDead('corner', sh.ti, wx(sh.ti, L), B.y < W / 2 ? 0.5 : W - 0.5, null, 45); ev('corner', { team: sh.ti }); }
        else { const s = 7; const a = (rng.next() - 0.5) * 2.4; const out = T[gk.ti].dir; B.vx = Math.cos(a) * s * out; B.vy = Math.sin(a) * s; B.vz = 1; B.lastTouch = gk.idx; B.lastTeam = gk.ti; gk.noTouch = 5; gk.stun = 5; }
        return;
      }
    }
    if (sh && sh.outcome === 'blocked') {
      const bl = E[sh.blocker];
      if (Math.hypot(bl.x - B.x, bl.y - B.y) < 1.5) {
        B.shot = null; ev('block', { team: bl.ti, p: bl.idx });
        if (rng.chance(0.3)) { setDead('corner', sh.ti, wx(sh.ti, L), B.y < W / 2 ? 0.5 : W - 0.5, null, 45); ev('corner', { team: sh.ti }); return; }
        const a = rng.next() * Math.PI * 2; B.vx = Math.cos(a) * 7; B.vy = Math.sin(a) * 7; B.vz = 1.5; B.lastTouch = bl.idx; B.lastTeam = bl.ti; bl.noTouch = 4;
        return;
      }
    }
    const inGoalY = Math.abs(B.y - 34) < GH && B.z < 2.44;
    if ((B.x < 0 || B.x > L || B.y < 0 || B.y > W) && B.pass) {
      const pass = B.pass; if (DIAG) DIAG.push({ src: 'out', pt: pass.ptype, z: B.z, gap: Math.hypot(B.x - pass.tx, B.y - pass.ty), rd: Math.hypot(E[pass.to].x - pass.tx, E[pass.to].y - pass.ty) });
      ev('pass', { team: E[pass.from].ti, p: pass.from, pt: pass.ptype, pr: pass.pred, r: -1, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +B.x.toFixed(1), y2: +B.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: 0, out: 1 });
      B.pass = null;
    }
    if (B.x < 0 || B.x > L) {
      const side = B.x < 0 ? 0 : 1;                 // 왼쪽 골라인 / 오른쪽
      const defTi = [0, 1].find(ti => (wx(ti, 0) < 1) === (side === 0));    // 이 골라인을 지키는 팀
      const atkTi = 1 - defTi;
      if (inGoalY && sh && sh.outcome !== 'goal') {
        // 결과가 정해진 슈팅은 골이 될 수 없음 — 빗나간 슈팅은 골킥
        B.shot = null; B.pass = null;
        ev('goalKick', { team: defTi }); const gk = E.find(e => e.ti === defTi && e.isGk); setDead('goalKick', defTi, wx(defTi, 5.5), 34, gk, 40);
        return;
      }
      if (inGoalY && !sh) {
        // 슈팅이 아닌 공이 골문으로: 수비 마지막 터치면 가끔 자책골, 아니면 코너/골킥
        const defTouch = E[B.lastTouch].ti === defTi;
        if (!(defTouch && rng.chance(0.12))) {
          B.pass = null; B.cross = null;
          if (defTouch) { ev('corner', { team: atkTi }); setDead('corner', atkTi, side ? L - 0.5 : 0.5, rng.chance(0.5) ? 0.5 : W - 0.5, null, 45); }
          else { ev('goalKick', { team: defTi }); const gk = E.find(e => e.ti === defTi && e.isGk); setDead('goalKick', defTi, wx(defTi, 5.5), 34, gk, 40); }
          return;
        }
      }
      if (inGoalY) {
        score[atkTi]++;
        const scorer = sh ? sh.by : B.lastTouch;
        const own = E[scorer].ti !== atkTi;
        // 도움: 직전 성공 패스의 패서
        let assist = -1;
        for (let k = events.length - 1; k >= 0 && k > events.length - 12; k--) { const v = events[k]; if (v.type === 'pass' && v.ok && v.r === scorer && v.team === atkTi) { assist = v.p; break; } if (v.type === 'kickoff') break; }
        ev('goal', { team: atkTi, p: scorer, a: own ? -1 : assist, own: own ? 1 : 0, score: [...score] });
        B.shot = null;
        kickoff(defTi);
        return;
      }
      B.shot = null; B.pass = null; B.cross = null;
      if (E[B.lastTouch].ti === defTi) { ev('corner', { team: atkTi }); setDead('corner', atkTi, side ? L - 0.5 : 0.5, B.y < W / 2 ? 0.5 : W - 0.5, null, 45); }
      else { ev('goalKick', { team: defTi }); const gk = E.find(e => e.ti === defTi && e.isGk); setDead('goalKick', defTi, wx(defTi, 5.5), 34, gk, 40); }
      return;
    }
    if (B.y < 0 || B.y > W) {
      const ti = 1 - E[B.lastTouch].ti;
      B.shot = null; B.pass = null; B.cross = null;
      ev('throwIn', { team: ti });
      setDead('throwIn', ti, B.x, B.y < 0 ? 0.3 : W - 0.3, null, 22);
    }
  }

  // ── 세트피스 진행 ──
  function deadBall() {
    const D = B.dead;
    const tk = E[D.taker];
    // 키커는 공으로
    tk.tx = B.x; tk.ty = B.y; tk.urgent = true;
    if (D.type === 'corner' || D.type === 'freeKick' || D.type === 'penalty') {
      // 공격수들 박스로, 수비수들 박스로
      const atk = D.ti;
      const inBox = D.type === 'corner' || (D.type === 'freeKick' && lx(atk, B.x) > 70);
      if (inBox || D.type === 'penalty') {
        const att = teamOf(atk).filter(e => e !== tk && !e.isGk).sort((a, b) => (b.n.heading + b.n.jumping) - (a.n.heading + a.n.jumping));
        att.forEach((e, k) => {
          if (D.type === 'penalty') { e.tx = wx(atk, 86 - k * 0.5); e.ty = wy(atk, 20 + k * 3); return; }
          if (k < 5) { e.tx = wx(atk, 93 + (k % 3) * 2.5); e.ty = wy(atk, 28 + k * 3); } else if (k < 7) { e.tx = wx(atk, 82); e.ty = wy(atk, 26 + (k - 5) * 16); } else { e.tx = wx(atk, 55); e.ty = wy(atk, 20 + (k - 7) * 28); }
        });
        const def = teamOf(1 - atk).filter(e => !e.isGk);
        def.forEach((e, k) => {
          if (D.type === 'penalty') { e.tx = wx(atk, 86 - k * 0.4); e.ty = wy(atk, 46 + (k % 5) * 3); return; }
          if (k < 8) { e.tx = wx(atk, 95 + (k % 4) * 2); e.ty = wy(atk, 27 + (k % 8) * 2); } else { e.tx = wx(atk, 80); e.ty = wy(atk, 30 + (k - 8) * 8); }
        });
        const gk = E.find(e => e.ti !== atk && e.isGk); gk.tx = wx(atk, 104.5); gk.ty = 34;
      }
    }
    if (--D.timer > 0) return;
    if (Math.hypot(tk.x - B.x, tk.y - B.y) > 2.5 && D.timer > -60) return;   // 키커가 아직 도착 전
    tk.x = B.x - T[tk.ti].dir * 0.3; tk.y = B.y; tk.vx = tk.vy = 0;
    B.dead = null;
    B.owner = tk.idx; B.lastTeam = tk.ti; B.lastTouch = tk.idx; B.setPiece = true;
    T[tk.ti].possSince = tick;
    if (D.type === 'penalty') { ev('penalty', { team: tk.ti, p: tk.idx }); shoot(tk, 'penalty'); return; }
    if (D.type === 'corner') {
      const tgt = teamOf(tk.ti).filter(e => e !== tk && !e.isGk).sort((a, b) => (b.n.heading + b.n.jumping) - (a.n.heading + a.n.jumping))[rng.int(0, 2)];
      kickTo(tk, tgt.x, tgt.y, 'cross');
      B.cross = { from: tk.idx, t: tick, target: tgt.idx };
      B.pass = { from: tk.idx, to: tgt.idx, t: tick, x0: B.x, y0: B.y, tx: tgt.x, ty: tgt.y, long: true, cross: true, sp: true };
      return;
    }
    if (D.type === 'freeKick') {
      const X = lx(tk.ti, B.x), Y = ly(tk.ti, B.y);
      if (X > 75 && X < 90 && Math.abs(Y - 34) < 14 && rng.chance(0.6)) { shoot(tk, 'freeKick'); return; }
    }
    if (D.type === 'goalKick') { tk.cool = 2; }
    else tk.cool = 1;
  }

  // GK 손에 든 공 배급
  function gkDistribute(e) {
    const inst = T[e.ti].inst;
    const mates = teamOf(e.ti).filter(m => m !== e);
    const longP = inst.gkDist === 'long' ? 0.8 : inst.gkDist === 'short' ? 0.15 : 0.45;
    if (rng.chance(longP)) {
      const fw = mates.sort((a, b) => lx(e.ti, b.x) - lx(e.ti, a.x)).slice(0, 3)[rng.int(0, 2)];
      kickTo(e, fw.x, fw.y, 'goalKick');
      B.pass = { from: e.idx, to: fw.idx, t: tick, x0: e.x, y0: e.y, tx: fw.x, ty: fw.y, long: true, prog: lx(e.ti, fw.x) - lx(e.ti, e.x) };
    } else {
      let best = null, bd = -1;
      for (const m of mates) { const [, od] = nearestOpp(m); const d = d2(m, e); if (d > 40) continue; const s = od - d * 0.05; if (s > bd) { bd = s; best = m; } }
      best = best || mates[0];
      const d = d2(best, e);
      if (d < 30 && B.inHands) { // 손으로 굴리기
        const dx = best.x - e.x, dy = best.y - e.y; const v0 = Math.sqrt(30 + 5.2 * d);
        B.vx = dx / d * v0; B.vy = dy / d * v0; B.vz = 0; B.z = 0; B.owner = -1; B.inHands = false; B.setPiece = false; B.lastTouch = e.idx; B.lastTeam = e.ti; e.noTouch = 4;
      } else kickTo(e, best.x, best.y, d > 30 ? 'long' : 'pass');
      B.pass = { from: e.idx, to: best.idx, t: tick, x0: e.x, y0: e.y, tx: best.x, ty: best.y, long: d > 30, prog: lx(e.ti, best.x) - lx(e.ti, e.x) };
    }
  }

  // ── 경기 중 변경 ──
  const pending = [...changes].sort((a, b) => a.tick - b.tick);
  function applyTactic(ti, tactic) {
    const side = sides[ti];
    const byId = Object.fromEntries(side.team.players.map(p => [p.id, p]));
    const onField = new Set(teamOf(ti).map(e => e.id));
    const lineup = tactic.lineup.filter(id => onField.has(id));
    if (lineup.length !== 11) return;          // 교체는 아직 지원하지 않음
    const players = lineup.map(id => byId[id]);
    const pp = phasePositions(tactic, players);
    lineup.forEach((id, slot) => {
      const e = E.find(q => q.id === id);
      e.slot = slot; e.pos = pp.slots[slot].pos; e.eff = pp.eff[slot]; e.home = pp.pos[slot]; e.spot = null;
      roster[e.idx].pos = e.pos; roster[e.idx].role = tactic.roles[slot];
    });
    side.tactic = tactic;
    T[ti].baseInst = tactic.team; T[ti].inst = applyShouts(tactic.team, T[ti].shoutKeys);
    T[ti].minDef = Math.min(...teamOf(ti).filter(e => !e.isGk).map(e => e.home.def.x));
  }
  function applyShoutList(ti, keys) {
    T[ti].shoutKeys = keys; T[ti].inst = applyShouts(T[ti].baseInst, keys); T[ti].shout = shoutMods(keys);
  }
  function processChanges() {
    while (pending.length && pending[0].tick <= tick) {
      const c = pending.shift();
      if (c.tactic) { applyTactic(c.team, c.tactic); ev('tactic', { team: c.team, formation: c.tactic.formation, name: c.tactic.name }); }
      if (c.shouts) { applyShoutList(c.team, c.shouts); ev('shout', { team: c.team, keys: c.shouts }); }
    }
  }

  // ── 진행 ──
  kickoff(0);
  ev('half', { n: 1 });
  record();
  const totalEst = 2 * HALF_TICKS + (stoppage[0] + stoppage[1]) * 10;
  while (true) {
    tick++;
    if (tick - halfStart >= halfEnd) {
      if (half === 0) {
        half = 1; halfStart = tick; halfEnd = HALF_TICKS + stoppage[1] * 10;
        T[0].dir *= -1; T[1].dir *= -1;
        ev('half', { n: 2 });
        // 하프타임 회복
        for (const e of E) e.stam = Math.min(100, e.stam + 6 + 6 * e.n.recovery);
        kickoff(1);
      } else break;
    }
    if (pending.length) processChanges();
    if (B.dead) deadBall();
    if (tick % 3 === 0 || B.dead) updateTargets();
    if (B.dead) {
      const tk = E[B.dead.taker]; tk.tx = B.x; tk.ty = B.y;
    }
    // 소유자 결정
    if (B.owner >= 0) {
      const o = E[B.owner];
      if (o.cool > 0) o.cool--;
      const [, nd] = nearestOpp(o);
      if (B.off > 1.1 && o.cool <= 0) o.cool = 1;            // 공을 앞으로 쳐 놓은 동안은 다시 닿을 때까지 기다림
      else if (o.cool <= 0 || (nd < 1.6 && o.cool > 2 && !B.inHands && rng.chance(0.25 + 0.3 * o.n.decisions))) {
        if (B.inHands || (o.isGk && B.setPiece)) gkDistribute(o);
        else execute(o, decide(o));
      }
    }
    for (const e of E) { if (e.noTouch > 0) e.noTouch--; move(e); }
    tackles();
    ballPhysics();
    controlCheck();
    boundary();
    if (frames && tick % FRAME_EVERY === 0) record();
    if (onProgress && tick % 3000 === 0) onProgress(tick / totalEst);
  }
  ev('end', { score: [...score] });

  return {
    v: ENGINE_VERSION,
    seed,
    teams: sides.map(s => ({ id: s.team.id, name: s.team.name, short: s.team.short, kit: s.team.kit, kitText: s.team.kitText, formation: s.tactic.formation, tacticName: s.tactic.name })),
    roster,
    score,
    halves: [{ start: 0, stoppage: stoppage[0] }, { start: events.find(v => v.type === 'half' && v.n === 2)?.t ?? 0, stoppage: stoppage[1] }],
    ticks: tick,
    frameEvery: FRAME_EVERY, coverN,
    frameStride: FRAME_STRIDE,
    nFrames,
    frames: buf ? buf.slice(0, nFrames * FRAME_STRIDE) : null,
    events,
    distance: E.map(e => Math.round(e.dist)),
    stamina: E.map(e => Math.round(e.stam)),
    tacticsSnapshot: tacticsAtStart,
    changes: changes.map(c => ({ tick: c.tick, team: c.team, formation: c.tactic?.formation, shouts: c.shouts })),
    attrsSnapshot: sides.map(s => Object.fromEntries(s.tactic.lineup.map(id => [id, { ...s.team.players.find(p => p.id === id).attrs }]))),
  };
}


// ── 사이드라인 지시 ──
export const SHOUTS = {
  attack: { label: '더 공격적으로', inst: { shootPref: +1, directness: +0.5, line: +0.5 }, mod: { attack: 1 } },
  defend: { label: '수비 집중', inst: { line: -1, pressIntensity: -1, directness: +0.5 }, mod: { attack: -1 } },
  keep: { label: '패스 돌려', inst: { tempo: -2, directness: -1.5, shootPref: -1 }, mod: {} },
  fast: { label: '빠르게 전개', inst: { tempo: +2, directness: +1.5 }, mod: {} },
  press: { label: '압박 강화', inst: { pressIntensity: +1.5, pressLine: 'high' }, mod: {} },
  lineUp: { label: '라인 올려', inst: { line: +1 }, mod: {} },
  lineDown: { label: '라인 내려', inst: { line: -1 }, mod: {} },
  wide: { label: '측면 공략', inst: { attWidth: +1.5, focus: 'wide' }, mod: {} },
  center: { label: '중앙 공략', inst: { attWidth: -1, focus: 'center' }, mod: {} },
  calm: { label: '침착하게', inst: { shootPref: -0.5, directness: -0.5, tackling: 'careful' }, mod: {} },
};
export const SHOUT_CONFLICT = [['attack', 'defend'], ['keep', 'fast'], ['lineUp', 'lineDown'], ['wide', 'center']];
export function applyShouts(base, keys = []) {
  const t = { ...base };
  for (const k of keys) {
    const sh = SHOUTS[k]; if (!sh) continue;
    for (const f in sh.inst) {
      const v = sh.inst[f];
      if (typeof v === 'number') t[f] = clamp((+t[f] || 3) + v, 1, 5); else t[f] = v;
    }
  }
  return t;
}
function shoutMods(keys = []) {
  const m = {};
  for (const k of keys) { const md = SHOUTS[k]?.mod || {}; for (const f in md) m[f] = typeof md[f] === 'number' ? (m[f] || 0) + md[f] : md[f]; }
  return m;
}
