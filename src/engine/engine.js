// 경기 엔진 v0 — 10Hz 고정 틱, 시드 고정, 순수 함수(DOM 없음)
// 결과는 MatchLog 하나: 프레임(5Hz, Int16, 10cm 단위) + 이벤트 + 선수 명단
import { makeRng, clamp, sigmoid } from '../core/rng.js';
import { phasePositions, mismatchPenalty, profAt } from '../tactics/resolve.js';
import { hungarian } from '../data/formations.js';
import { ROLES } from '../data/roles.js';
import { ATTR_KEYS } from '../data/attributes.js';
import { P } from './params.js';

// ── 역할별 패스 우선순위(1~4순위 + 제외). 키는 받는 동료의 관계(명세 claude/tactics-game-role-zone-spec.md 4장) ──
const PLAYMAKER = /딥라잉 플레이메이커|레지스타|로밍 플레이메이커|공격형 플레이메이커|와이드 플레이메이커|엔간체|트레콰르티스타/;
const ROLE_PRI = {
  '골키퍼': [['CB'], ['DM'], ['FB'], ['LONG']], '볼 플레잉 키퍼': [['DM'], ['CB'], ['FB'], ['LONG']], '스위퍼 키퍼': [['CB'], ['DM'], ['FB'], ['LONG']],
  '센터백': [['sameFB'], ['DM'], ['sameCM'], ['CB']], '노 넌센스 CB': [['SAFE'], ['sameFB'], ['LONG'], ['CB']],
  '볼 플레잉 디펜더': [['HS2'], ['SIDEATT'], ['DM', 'sameCM'], ['CB', 'sameFB']], '스토퍼': [['DM'], ['sameFB'], ['CM'], ['CB']],
  '커버': [['CB'], ['sameFB'], ['DM'], ['GK']], '리베로': [['HS2'], ['SWITCH'], ['sameFB'], ['CB']], '와이드 CB': [['sameFB'], ['sameCM'], ['HS2'], ['CB']],
  '노 넌센스 풀백': [['sameW'], ['sameCB'], ['sameCM'], ['SAFE']], '풀백': [['sameW'], ['sameCM'], ['HS2'], ['sameCB']],
  '윙백': [['sameW'], ['BOX'], ['sameCM'], ['sameCB']], '인버티드 풀백': [['CM'], ['HS2'], ['DM'], ['sameCB']],
  '컴플리트 윙백': [['BOX'], ['sameW'], ['HS2'], ['sameCB']], '인버티드 윙백': [['CM'], ['HS2'], ['ST'], ['sameCB']],
  '디펜시브 MF': [['CM'], ['sameFB'], ['CB'], ['SWITCH']], '앵커': [['CM'], ['CB'], ['FB'], ['SAFE']], '볼 위닝 MF': [['PMK', 'CM'], ['SIDEATT'], ['CB', 'DM'], ['SAFE']],
  '하프백': [['CB'], ['FB'], ['CM'], ['SWITCH']], '중앙 MF': [['sameW', 'HS2'], ['ST'], ['OPPCM'], ['DM']], '박스투박스': [['HS2'], ['ST'], ['SIDEATT'], ['DM']],
  '카릴레로': [['sameFB'], ['DM'], ['sameW'], ['CB']], '메짤라': [['sameW'], ['ST'], ['RUN'], ['sameFB']],
  '공격형 MF': [['ST'], ['sameW'], ['RUN'], ['CM']], '섀도 스트라이커': [['ST'], ['HS2'], ['sameW'], ['CM']],
  '디펜시브 윙어': [['sameFB'], ['sameCM'], ['ST'], ['SAFE']], '와이드 MF': [['sameFB'], ['BOX'], ['sameCM'], ['ST']],
  '윙어': [['BOX'], ['sameFB'], ['HS2'], ['CM']], '인버티드 윙어': [['ST'], ['HS2'], ['OPPW'], ['sameFB']],
  '인사이드 포워드': [['ST'], ['OPPW'], ['HS2'], ['sameFB']], '라움도이터': [['ST'], ['BOX'], ['CM'], ['RET']], '와이드 타깃맨': [['LAYOFF'], ['sameFB'], ['BOX'], ['ST']],
  '어드밴스드 포워드': [['RUN'], ['OPPW'], ['RET'], ['LAYOFF']], '포처': [['RET'], ['HS2'], ['OPPW'], ['SAFE']],
  '딥라잉 포워드': [['HS2'], ['RUN'], ['sameW'], ['LAYOFF']], '펄스나인': [['RUN'], ['HS2'], ['OPPW'], ['CM']],
  '타깃맨': [['LAYOFF'], ['RUN'], ['sameW'], ['SIDEATT']], '프레싱 포워드': [['RET'], ['HS2'], ['RUN'], ['SAFE']], '컴플리트 포워드': [['RUN'], ['HS2'], ['LAYOFF'], ['SIDEATT']],
};
const ROLE_EX = { '센터백': ['SWITCH'], '노 넌센스 CB': ['HS2', 'SWITCH'], '노 넌센스 풀백': ['SWITCH', 'BOX'], '풀백': ['SWITCH'], '윙백': ['SWITCH'], '인버티드 풀백': ['BOX'], '인버티드 윙백': ['BOX'], '앵커': ['RUN'] };
const PRI_BONUS = [0.012, 0.008, 0.005, 0];

const DT = 0.1, L = 105, W = 68, GH = 3.66, G = 9.81;
const TS = 1.25;   // 표시 시계 1초 = 실제 계산 0.8초: 72분을 계산해 90분으로 보여줌(플레이 수를 실제 경기에 맞춤)
const HALF_TICKS = Math.round(45 * 60 * 10 / TS);
export const FRAME_EVERY = 2;          // 5Hz
export const FRAME_STRIDE = 48;        // 22선수×(x,y) + 공(x,y,z) + 소유자
export const ENGINE_VERSION = 13;

// changes: [{ tick, team, tactic?, shouts? }] — 경기 중 전술 변경·사이드라인 지시 (같은 시드로 다시 계산하면 그 전까지는 똑같음)
export function simulate({ home, away, seed = 1, frames = true, onProgress = null, changes = [] }) {
  const rng = makeRng(seed);
  const DIAG = globalThis.__passDiag || null;   // 측정용 (보통은 null)
  let lastAlt = null, lastOpts = [];
  const sides = [{ ...home }, { ...away }];
  const tacticsAtStart = sides.map(sd => JSON.parse(JSON.stringify(sd.tactic)));
  const E = [];                        // 22명
  const T = [0, 1].map(ti => ({ ti, dir: ti === 0 ? 1 : -1, inst: sides[ti].tactic.team, baseInst: sides[ti].tactic.team, shout: {}, shoutKeys: [], react: 0, possSince: 0 }));
  const events = [], conditionHistory = [];
  // Explicit scale marker: unmarked existing saves retain legacy 120-point contract.
  const normalized = (pl,a,k) => Math.max(0,(a[k] ?? 0)/(pl.attrScale===100 ? 100 : 120)+(pl.bonusAttrs?.[k] ?? 0)/100);
  const MENTAL = new Set(['composure', 'concentration', 'decisions', 'anticipation', 'teamwork', 'positioning', 'vision', 'offTheBall']);
  const fatigueWeight = k => ['pace','acceleration'].includes(k)?.40:['agility','balance','strength','jumping','reflexes','rushingOut'].includes(k)?.45:['dribbling','tackling','passing','technique','firstTouch','crossing','finishing','longShots','heading'].includes(k)?.35:['marking','workRate'].includes(k)?.30:MENTAL.has(k)?.10:['aggression','bravery','teamwork','leadership','determination'].includes(k)?.15:.25;
  const losingT = [false, false], moraleTrace = [];
  function refresh(e){
    const det=e.baseN.determination, f=(1-e.stam/100)**1.6*(1-0.6*det), mo=e.mor??1;
    const mk=mo>=1?1+0.04*Math.min(1,(mo-1)/0.2):1-0.12*Math.min(1,(1-mo)/0.4)*(1-0.6*det);   // 사기: 정신 능력치 ±, 투지가 저하를 상쇄
    for(const k of ATTR_KEYS){let v=e.baseN[k]*(1-fatigueWeight(k)*f);if(MENTAL.has(k))v*=mk;if(losingT[e.ti]&&(k==='workRate'||k==='aggression'))v*=1+0.05*det;e.n[k]=v;}
  }

  const passIntent=new Map(), decisionStats={};
  // 위치 기록(수비 반응 지연용, 최근 1.6초) · 오프더볼 움직임 통계
  const HP = new Float32Array(16 * 44), offBall = {};
  const lagPos = (o, lag) => { if (B.dead || tick < 16) return [o.x, o.y]; const k = ((tick - clamp(lag, 0, 15)) % 16) * 44 + o.idx * 2; return [HP[k], HP[k + 1]]; };
  // 수비수가 상대 움직임을 보고 반응하기까지(틱): 예측·판단·집중력이 좋을수록 빠름 (0.2~0.8초)
  // 우리 박스 안·바로 앞(약 22m)에서는 집중력에 비례해 반응·인지가 빨라짐(10~30%)
  const boxK = e => (lx(e.ti, e.x) < 22 && Math.abs(ly(e.ti, e.y) - 34) < 24) ? 0.9 - 0.2 * e.n.concentration : 1;
  // ── 역할별 레인(왼쪽부터 1~5, 13.6m씩): 핵심·가끔 레인, 그 밖은 금지. 오른쪽 선수는 대칭 ──
  function laneSet(e, att, final3) {
    const yb = e.home.base.y, side = yb < 29 ? 'L' : yb > 39 ? 'R' : 'C', g = e.roleGroup, inv = /인버티드/.test(e.roleName || '');
    let core, occ;
    if (g === 'CM' || g === 'AM') { core = side === 'C' ? [2, 3, 4] : [2, 3]; occ = att ? (side === 'C' ? [1, 5] : [1, 4]) : []; }
    else if (g === 'W' || g === 'WM') { core = att && final3 ? [1, 2, 3] : [1, 2]; occ = att && !final3 ? [3] : []; }
    else if (g === 'FB' || g === 'WB') { core = att ? (inv ? [2] : [1]) : [1, 2]; occ = att ? (inv ? [1, 3] : [2]) : []; }
    else if (g === 'CB') { core = side === 'C' ? [2, 3, 4] : [2, 3]; occ = side === 'C' ? [] : [1, 4]; }
    else if (g === 'DM') { core = [2, 3, 4]; occ = att ? [1, 5] : []; }
    else if (g === 'ST') { core = side === 'C' ? [2, 3, 4] : [2, 3]; occ = side === 'C' ? [1, 5] : [1, 4]; }
    else return null;
    if (side === 'R') { core = core.map(l => 6 - l); occ = occ.map(l => 6 - l); }
    const lo = a => (Math.min(...a) - 1) * 13.6, hi = a => Math.max(...a) * 13.6, all = [...core, ...occ];
    return { cLo: lo(core), cHi: hi(core), aLo: lo(all), aHi: hi(all) };
  }
  const reactLag = e => Math.round((2 + 6 * (1 - (0.4 * e.n.anticipation + 0.35 * e.n.decisions + 0.25 * e.n.concentration))) * boxK(e));
  // 주발·약발: 오른쪽(+Y)으로 보내면 왼발, 왼쪽(-Y)으로 보내면 오른발이 자연스러움, 정면이면 주발
  const strongFoot = e => (e.footR >= e.footL ? 'R' : 'L');
  const footLv = (e, f) => (f === 'R' ? e.footR : e.footL);
  const kickFoot = (e, dxl, dyl) => ((e.footOver || 0) > tick ? strongFoot(e) : dyl > 0.3 * Math.abs(dxl) ? 'L' : dyl < -0.3 * Math.abs(dxl) ? 'R' : strongFoot(e));
  // 공격 패턴 가중치: 공격 폭·방향 지시 → 측면 공격 / 하프스페이스 플레이메이킹 / 중앙 포스트업
  const patW = ti => { const i = T[ti].inst, w = i.attWidth ?? 3, f = i.focus || 'mixed';
    const sideF = f === 'wide' || f === 'left' || f === 'right';
    return { side: clamp(1 + (w - 3) * 0.2 + (sideF ? 0.25 : 0) - (f === 'center' ? 0.3 : 0), 0.4, 1.4),
             hs: clamp(1 - Math.abs(w - 3) * 0.08 + (f === 'mixed' || f === 'center' ? 0.1 : 0), 0.6, 1.2),
             post: clamp(0.9 - (w - 3) * 0.2 + (f === 'center' ? 0.3 : 0), 0.4, 1.4) }; };
  // 치고 달리기: 앞이 비면 공을 2~5m 앞으로 쳐 놓고 따라감, 수비수와 같은 선상이면 뒷공간으로 길게 쳐 스피드 경합
  function tryKnock(e, tx, ty) {
    if (B.inHands || B.setPiece || B.dead || tick < (e.knockT || 0)) return false;
    const run = e.dribbleRun; if (run && run.kind === 'breakthrough' && !run.won) return false;
    let ux = tx - e.x, uy = ty - e.y; const dd = Math.hypot(ux, uy); if (dd < 1) return false; ux /= dd; uy /= dd;
    const sp = Math.max(0, e.vx * ux + e.vy * uy);
    if (sp < 2.5) return false;
    let block = [], free = 12;
    for (const o of teamOf(1 - e.ti)) { const ox = o.x - e.x, oy = o.y - e.y, ah = ox * ux + oy * uy, lat = Math.abs(ox * uy - oy * ux);
      if (ah > 0 && ah < 12 && lat < 2.5 + 0.35 * ah) { block.push({ o, ah }); free = Math.min(free, ah); } }
    let Lk, race = false;
    if (!block.length || free > 9) {
      Lk = clamp(2 + 0.25 * (free - 6) + rng.next(), 2, 5) * (0.8 + 0.3 * e.n.dribbling);
    } else if (block.length <= 2 && block[0].ah > 2 && block[0].ah < 9 && (block.length === 1 || block[1].ah > block[0].ah + 6) && !o_isGk(block[0].o)) {
      const D = block[0].o, side = ((D.x - e.x) * uy - (D.y - e.y) * ux) > 0 ? -1 : 1;
      const px = D.x + ux * 6 + (-uy) * side * 2.2, py = D.y + uy * 6 + ux * side * 2.2;
      if (px < 1 || px > L - 1 || py < 1 || py > W - 1) return false;
      const tA = reach(e, px, py, 0.05, 0.5), tD = reach(D, px, py, undefined, P.legR);
      let tO = 9; for (const o of teamOf(1 - e.ti)) if (o !== D) tO = Math.min(tO, reach(o, px, py, undefined, P.legR));
      if (!(tA < tD - 0.1 && tA < tO - 0.2)) return false;
      if (!rng.chance(clamp(0.3 + 0.4 * e.n.flair + 0.6 * (e.n.pace + e.n.acceleration - D.n.pace - D.n.acceleration), 0.1, 0.8))) { e.knockT = tick + 10; return false; }
      ux = (px - e.x); uy = (py - e.y); Lk = Math.hypot(ux, uy); ux /= Lk; uy /= Lk; race = true;
    } else return false;
    const vb = sp * 0.95 + Math.sqrt(3.6 * Lk) * (race ? 1.25 : 1);
    B.owner = -1; B.x = e.x + ux * 0.5; B.y = e.y + uy * 0.5; B.vx = ux * vb; B.vy = uy * vb; B.vz = 0; B.z = 0;
    B.lastTouch = e.idx; B.lastTeam = e.ti; B.ctrl = { idx: e.idx, t0: tick, until: tick + 45 };
    e.noTouch = 2; e.knockRun = true; e.knockT = tick + 10 + Math.round(rng.next() * 4); e.tx = B.x + ux * Lk; e.ty = B.y + uy * Lk;
    offBall[race ? 'knockRace' : 'knock'] = (offBall[race ? 'knockRace' : 'knock'] || 0) + 1;
    return true;
  }
  const o_isGk = o => o.isGk;
  // 압박 체감(0~1): 상대 압박 설정 50% + 최근 압박에 뺏긴 정도 50%
  const pressFelt = ti => { const o = T[1 - ti].inst; const base = clamp((o.pressIntensity - 1) / 4 * 0.6 + (o.pressLine === 'high' ? 0.4 : o.pressLine === 'mid' ? 0.2 : 0), 0, 1); return clamp(0.5 * base + 0.5 * Math.min(1, (T[ti].lossE || 0) * 1.5), 0, 1); };
  // 용기 성향·탈압박 기술
  const courageOf = e => 0.35 * e.n.bravery + 0.25 * e.n.aggression + 0.2 * e.n.determination + 0.2 * e.n.composure;
  const escapeOf = e => 0.25 * e.n.firstTouch + 0.25 * e.n.dribbling + 0.2 * e.n.technique + 0.15 * e.n.agility + 0.15 * e.n.balance;
  // 개인 체감(마크 거리 반영, 침착·집중 낮으면 더 강하게) → 앞에서 받을 의지(0~1)
  const frontWill = (e, mkd) => { const felt = clamp((pressFelt(e.ti) * 0.6 + (mkd == null ? 0 : clamp((5 - mkd) / 5, 0, 1) * 0.4)) * (0.85 + 0.3 * (1 - e.n.composure) + 0.15 * (1 - e.n.concentration)), 0, 1);
    return clamp(1 - felt * (1.35 - 0.9 * Math.max(courageOf(e), escapeOf(e))), 0, 1); };
  // 새 위협(교차·침투해 들어온 다른 선수)을 알아채기까지(틱)
  const recogLag = e => Math.round((1 + 14 * (1 - (0.4 * e.n.anticipation + 0.35 * e.n.decisions + 0.25 * e.n.positioning)) + rng.next() * 2) * boxK(e));
  const roster = [];
  const nameOf = pl => pl.name || (pl.foreign ? `${pl.firstName[0]}. ${pl.lastName}` : `${pl.lastName}${pl.firstName}`);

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
      const n = {}; for (const k of ATTR_KEYS) n[k] = normalized(pl,a,k);
      const e = {
        ti, slot, idx: E.length, id: pl.id, pos, isGk: pos === 'GK', baseN: {...n}, n, eff: pp.eff[slot],
        home: pp.pos[slot],              // base/att/def (로컬 좌표)
        x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0,
        stam: 100 * (pl.condition ?? 100) / 100,
        cool: 0, stun: 0, noTouch: 0, phase: 'def', runUntil: 0, action: null, dribT: null, mist: 0, wall: null,
        fx: ti === 0 ? 1 : -1, fy: 0, scanT: -999, scan: new Float32Array(44), relay: null, drawFor: -1, rot: null, decoyT: 0,
        roleName: ROLES[side.tactic.roles[slot]]?.name || '', roleGroup: ROLES[side.tactic.roles[slot]]?.group || '', freeRole: !!side.tactic.free?.[slot],
        vmax: (15 + 21*n.pace)/3.6, acc: 3.2 + 3.3 * n.acceleration,
        dist: 0, footL: pl.footL ?? 5, footR: pl.footR ?? 5,
      };
      e.scanEvery = Math.round(34 - 22 * n.vision - 6 * n.decisions);   // 고개 돌려 둘러보는 간격(틱)
      refresh(e); E.push(e);
      roster.push({ idx: e.idx, team: ti, id: pl.id, name: nameOf(pl), number: pl.number, pos, role: side.tactic.roles[slot], vmax: +e.vmax.toFixed(2) });
    });
  });
  const squads = [E.filter(e => e.ti === 0), E.filter(e => e.ti === 1)];
  // ── 교체: 슬롯(E 번호)은 그대로 두고 그 자리의 선수만 바뀜. 기록(roster)에는 새 번호로 추가 ──
  const curR = E.map(e => e.idx), subsUsed = [0, 0], subWindows = [0, 0], subbedOut = [new Set(), new Set()], subLog = [], distOut = {}, stamOut = {};
  const MAX_SUBS = 5, MAX_WINDOWS = 3;
  const teamOf = ti => squads[ti];
  for (const t of T) t.minDef = Math.min(...E.filter(e => e.ti === t.ti && !e.isGk).map(e => e.home.def.x));

  // ── 좌표 변환 ──
  const lx = (ti, x) => (T[ti].dir > 0 ? x : L - x);
  const ly = (ti, y) => (T[ti].dir > 0 ? y : W - y);
  const wx = lx, wy = ly;   // 대칭이라 같은 식

  // ── 공 ──
  const B = { x: L / 2, y: W / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, lastTouch: -1, lastTeam: 0,
    pass: null, shot: null, dead: null, inHands: false, setPiece: false, cross: null, ctrl: null, off: 0.45 };

  let tick = 0, half = 0, halfStart = 0, stoppage = [rng.int(60, 180), rng.int(90, 240)];
  let halfEnd = HALF_TICKS + Math.round(stoppage[0] * 10 / TS);
  const score = [0, 0];
  const clock = () => half === 0 ? Math.min((tick - halfStart) / 10 * TS, 45 * 60 + stoppage[0]) : 45 * 60 + (tick - halfStart) / 10 * TS;
  const ev = (type, o) => { const r = { t: tick, c: Math.round(clock()), type, ...o }; if(type==='pass'){const k=passIntent.get(o.p);if(k){Object.assign(r,k);passIntent.delete(o.p);}} events.push(r); moraleOn(type, o); return r; };
  // ── 사기(0.6~1.2): 팀 전체·개인 사건으로 오르내림. 주장 리더십은 하락 폭만 줄이고, 침착성이 높으면 개인 변동이 작음 ──
  const capOf = ti => { let c = null; for (const m of teamOf(ti)) if (!c || m.baseN.leadership > c.baseN.leadership) c = m; return c; };
  function moraleTeam(ti, d, quiet) { const cap = capOf(ti), k = d < 0 ? 1 - 0.4 * (cap ? cap.baseN.leadership : 0) : 1; for (const m of teamOf(ti)) { m.mor = clamp((m.mor ?? 1) + d * k, 0.6, 1.2); if (!quiet && Math.abs(d) >= 0.03) refresh(m); } }
  function moraleInd(e, d) { if (!e) return; const cap = capOf(e.ti), k = (d < 0 ? 1 - 0.4 * (cap ? cap.baseN.leadership : 0) : 1) * (1 - 0.5 * e.baseN.composure); e.mor = clamp((e.mor ?? 1) + d * k, 0.6, 1.2); }
  function moraleOn(type, o) {
    if (!o || o.team == null || !E || !E.length) return;
    const t = o.team, late = clock() > 75 * 60;
    if (type === 'goal') { moraleTeam(t, 0.08); moraleTeam(1 - t, late ? -0.13 : -0.10); if (!o.own && o.p >= 0) moraleInd(E[o.p], 0.06); if (o.a >= 0) moraleInd(E[o.a], 0.04); }
    else if (type === 'shot') { const xg = o.xg || 0;
      if (o.outcome === 'goal' || o.outcome === 'saved') { const d = Math.min(0.02, 0.02 * xg / 0.3); moraleTeam(t, d, true); moraleInd(E[o.p], 0.01); moraleTeam(1 - t, -d, true); }
      if (o.outcome !== 'goal' && xg >= 0.3) { moraleTeam(t, -0.015, true); moraleInd(E[o.p], -0.03); moraleTeam(1 - t, 0.01, true); } }
    else if (type === 'save') { const xg = B.shot?.xg || 0, sup = xg >= 0.3; moraleInd(E[o.p], sup ? 0.03 : 0.01); moraleTeam(t, sup ? 0.03 : 0.005, true); if (sup) { moraleTeam(1 - t, -0.02, true); moraleInd(E[o.s], -0.02); } }
    else if (type === 'block') { moraleTeam(t, 0.01, true); moraleInd(E[o.p], 0.02); }
    else if (type === 'tackle') { if (o.ok) moraleInd(E[o.p], 0.01); }
    else if (type === 'intercept') moraleInd(E[o.p], 0.01);
    else if (type === 'dribbleResult') { if (o.ok) { moraleTeam(t, 0.005, true); moraleInd(E[o.p], 0.015); } else moraleInd(E[o.p], -0.01); }
    else if (type === 'foul') moraleInd(E[o.p], -0.005);
    else if (type === 'card') { if (o.card === 'red') { moraleTeam(t, -0.06); moraleTeam(1 - t, 0.05); } else moraleInd(E[o.p], -0.02); }
    else if (type === 'penalty') moraleTeam(1 - t, -0.04);
  }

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
  // 가장 가까운 상대: 같은 틱·같은 위치면 다시 계산하지 않음(속도 최적화)
  const noCache = new Array(22).fill(null);
  const nearestOpp = (e) => {
    const c = noCache[e.idx];
    if (c && c.t === tick && c.x === e.x && c.y === e.y) return c.r;
    let best = null, bd = 1e9;
    for (const o of E) if (o.ti !== e.ti) { const dx = e.x - o.x, dy = e.y - o.y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = o; } }
    const r = [best, Math.sqrt(bd)];
    noCache[e.idx] = { t: tick, x: e.x, y: e.y, r };
    return r;
  };
  const possTeam = () => (B.owner >= 0 ? E[B.owner].ti : B.lastTeam);
  const fatigue = e => (15+21*e.n.pace)/(15+21*e.baseN.pace);
  const accelFactor = e => (3.2+3.3*e.n.acceleration)/(3.2+3.3*e.baseN.acceleration);
  const goalX = ti => wx(ti, L);           // 공격 방향 골라인 (월드)
  // 도달 시간(초): 반응 + 몸 돌리기 + 현재 속도에서 가속해 (x,y) 월드 지점의 r 안까지 닿는 시간
  function reach(e, x, y, react = P.react0 + P.reactAnt * (1 - e.n.anticipation), r = 0) {
    const dx = x - e.x, dy = y - e.y, d0 = Math.sqrt(dx * dx + dy * dy), d = d0 - r;
    if (d <= 0.05) return react * 0.5;
    const ux = dx / d0, uy = dy / d0;
    const a = e.acc * accelFactor(e) * (1 + 0.4 * e.n.agility), vm = e.vmax * fatigue(e);
    const v0 = clamp(e.vx * ux + e.vy * uy, -vm, vm);
    const ta = (vm - v0) / a, da = (v0 + vm) / 2 * ta;
    const run = d <= da ? (-v0 + Math.sqrt(v0 * v0 + 2 * a * d)) / a : ta + (d - da) / vm;
    const turn = (1 - (e.fx * ux + e.fy * uy)) * 0.5 * P.turnT * (1.3 - e.n.agility);
    return react + turn + run;
  }
  // reach의 하한(직선 거리 ÷ 최고 속도): 이미 더 빠른 선수가 있으면 계산을 건너뜀(속도 최적화)
  const reachLB = (e, x, y, r) => { const dx = x - e.x, dy = y - e.y; return Math.max(0, Math.sqrt(dx * dx + dy * dy) - r) / e.vmax; };
  function minReach(list, x, y, r, cap = 1e9, react) {
    let best = cap;
    for (const o of list) { if (reachLB(o, x, y, r) >= best) continue; const t = reach(o, x, y, react, r); if (t < best) best = t; }
    return best;
  }
  // 땅볼 패스가 d m 가는 데 걸리는 시간(kickTo와 같은 속도 모델)
  const groundSpeed = (d, soft = false) => {
    const end = soft ? 4.0 + d * 0.035 : 6.5 + d * 0.09;
    return clamp(Math.sqrt(end * end + 2 * (P.ballDrag + 0.15) * d), 3, 65/3.6);
  };
  const airSpeed=d=>clamp(5.5+d*0.29,6,22);
  const groundStop = v => { const q=1-P.ballSpeedDrag*DT,c=P.ballDrag/P.ballSpeedDrag,n=Math.ceil(Math.log(c/(v+c))/Math.log(q)); return Math.max(0,DT*((v+c)*(1-q**n)/(1-q)-c*n)); };
  const groundStep = v => Math.max(0, v - (P.ballDrag + P.ballSpeedDrag * v) * DT);
  // 실제 틱 물리와 동일한 감속 모델의 닫힌 형태 (틱 사이 보간).
  const BQ = 1 - P.ballSpeedDrag * DT, BQP = new Float64Array(3001); BQP[0] = 1; for (let i = 1; i <= 3000; i++) BQP[i] = BQP[i - 1] * BQ;   // q^n 미리 계산
  function ballT(d, soft = false, path = d) {
    const v = groundSpeed(d, soft), q = BQ;
    const c = P.ballDrag / P.ballSpeedDrag;
    const stop = Math.min(3000, Math.ceil(Math.log(c / (v + c)) / Math.log(q)));
    const distance = n => DT * ((v + c) * (1 - BQP[n]) / (1 - q) - c * n);
    if (path <= 0) return 0;
    if (path > distance(stop)) return 30;
    let lo = 0, hi = stop;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (distance(m) < path) lo = m; else hi = m; }
    return DT * (lo + (path - distance(lo)) / Math.max(1e-9, distance(hi) - distance(lo)));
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
  const composureLoss = (e, pressure) => {const c=clamp(e.n.composure,0,1);return clamp(pressure,0,1)*(1-3*c*c+2*c*c*c);};
  const pressureAt = e => clamp(1-(nearestOpp(e)[1]-1)/4,0,1);
  const perf = (e, weight, pressure=pressureAt(e)) => 1-weight*composureLoss(e,pressure);
  const maxPass = (e, pressure=pressureAt(e)) => 84*(0.6*e.n.longShots+0.4*e.n.strength)*perf(e,0.4,pressure);
  const sees = (e, m) => { const dx = m.x - e.x, dy = m.y - e.y, d = Math.hypot(dx, dy) || 1; return (dx * e.fx + dy * e.fy) / d >= FOV_COS; };
  function doScan(e) { e.scanT = tick; for (let k = 0; k < 22; k++) { e.scan[k * 2] = E[k].x; e.scan[k * 2 + 1] = E[k].y; } }
  const memTicks = e => 10 + Math.round(25 * e.n.vision);
  // e가 알고 있는 m의 위치(월드). 모르면 null
  // 같은 틱 안에서 (보는 선수, 보이는 선수) 결과를 기억해 다시 계산하지 않음(속도 최적화)
  const pcT = new Int32Array(22 * 22).fill(-1), pcV = new Array(22 * 22).fill(null);
  function perceive(e, m) {
    const k = e.idx * 22 + m.idx;
    if (pcT[k] === tick) return pcV[k];
    const pk = perf(e, 1, e.idx === B.owner ? pressureAt(e) : 0);
    const dx = m.x - e.x, dy = m.y - e.y, dd = dx * dx + dy * dy, rng2 = (8 + 85 * e.n.vision * pk) ** 2;
    let r = null;
    if (dd <= rng2) {
      if (e.isGk || sees(e, m)) r = { x: m.x, y: m.y, vx: m.vx, vy: m.vy, live: true };
      else if (tick - e.scanT <= memTicks(e) * pk) r = { x: e.scan[m.idx * 2], y: e.scan[m.idx * 2 + 1], vx: 0, vy: 0, live: false };
    }
    pcT[k] = tick; pcV[k] = r;
    return r;
  }
  function faceTo(e, dx, dy, k) { const d = Math.hypot(dx, dy); if (d < 1e-6) return; const nx = e.fx + (dx / d - e.fx) * k, ny = e.fy + (dy / d - e.fy) * k, n = Math.hypot(nx, ny) || 1; e.fx = nx / n; e.fy = ny / n; }
  // 등 뒤 압박: 몸이 향한 반대쪽 3m 안 상대
  function backPress(e) { let p = 0; for (const o of E) { if (o.ti === e.ti) continue; const dx = o.x - e.x, dy = o.y - e.y, d = Math.hypot(dx, dy); if (d < 3 && (dx * e.fx + dy * e.fy) / (d || 1) < -0.3) p = Math.max(p, 1 - d / 3); } return p; }

  // ── 재개 (데드볼) ──
  function closePendingPass(reason){if(!B.pass)return;const p=B.pass;ev('pass',{team:E[p.from].ti,p:p.from,pt:p.ptype,r:-1,ok:0,x:p.x0,y:p.y0,x2:B.x,y2:B.y,long:+!!p.long,cross:+!!p.cross,reason});B.pass=null;}
  function setDead(type, ti, x, y, taker = null, wait = 30) {
    closePendingPass('restart');passIntent.clear();
    B.owner = -1; B.vx = B.vy = B.vz = 0; B.z = 0; B.x = clamp(x, 0, L); B.y = clamp(y, 0, W);
    B.pass = null; B.shot = null; B.cross = null; B.inHands = false; B.ctrl = null; B.off = .45; B.setPiece = false; B.spKick = null;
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
      e.intent = null; e.x = wx(e.ti, X); e.y = wy(e.ti, b.y); e.vx = e.vy = 0; e.phase = e.ti === ti ? 'att' : 'def'; e.fx = T[e.ti].dir; e.fy = 0;
    }
    setDead('kickoff', ti, L / 2, W / 2, null, 20);
    const tk = E[B.dead.taker]; tk.x = L / 2 - T[ti].dir * 0.6; tk.y = W / 2;
    ev('kickoff', { team: ti });
  }

  // ── 공 차기 ──
  function kickTo(e, tx, ty, kind, opts = {}) {
    const dx = tx - B.x, dy = ty - B.y, d = Math.hypot(dx, dy) || 0.1;
    const press = opts.pressure ?? pressureAt(e);
    const skill = (kind === 'cross' ? e.n.crossing : kind === 'goalKick' ? e.n.kicking : e.n.passing)*perf(e,0.8,press);
    const dir0 = T[e.ti].dir, foot = opts.foot || kickFoot(e, dx * dir0, dy * dir0), lvl = footLv(e, foot);
    const weakK = 1 + (5 - lvl) * (kind === 'cross' ? 0.45 : kind === 'long' ? 0.22 : kind === 'goalKick' ? 0.1 : 0.1);
    // 크로스: 기본 오차 크게, 달리는 속도·옆 수비 거리에 따라 더 흔들림
    let crossK = 1;
    if (kind === 'cross') { const [, nd0] = nearestOpp(e); crossK = P.crossErrK * (1 + 0.6 * clamp(Math.hypot(e.vx, e.vy) / e.vmax, 0, 1)) * (1 + 0.8 * clamp((3 - nd0) / 3, 0, 1)) * (opts.halfSpace ? 0.85 : 1); }
    const sig = 0.022 * (1.45 - skill) * (1 + d / 40 * (1 - skill)) * (1 + press * (1.1 - e.n.composure)) * (1.15 - 0.15 * fatigue(e)) * (kind === 'long' ? (1.8 + d / 50) * P.longErrK : 1) * weakK * crossK;
    if (lvl < 5) offBall['weak_' + kind] = (offBall['weak_' + kind] || 0) + 1;
    const ang = Math.atan2(dy, dx) + rng.normal() * sig;
    let lenErr = 1 + rng.normal() * sig * 0.8;
    // 빗맞음: 크로스가 너무 길거나 짧아 끊김(약발·크로스 능력 낮을수록)
    if (kind === 'cross' && rng.chance(0.1 + 0.12 * (1 - e.n.crossing) + 0.05 * (5 - lvl))) lenErr *= rng.chance(0.5) ? 0.6 : 1.35;
    const dd = Math.max(0.1,Math.min(d * lenErr, kind==='goalKick'? 84*e.n.kicking : maxPass(e,press)));
    const air = kind === 'long' || kind === 'cross' || kind === 'clear' || kind === 'goalKick';
    if (air) {
      const hs = airSpeed(dd)*(opts.low?1.18:1);
      const Tf = dd / hs;
      B.vx = Math.cos(ang) * hs; B.vy = Math.sin(ang) * hs; B.vz = G * Tf / 2 * (kind === 'cross' ? 0.9 : 1);
      B.z = 0.2;
    } else {
      const vEnd = opts.soft ? 3.5 + dd * 0.1 : 6.5 + dd * 0.15;
      const v0 = groundSpeed(dd, opts.soft);
      B.vx = Math.cos(ang) * v0; B.vy = Math.sin(ang) * v0; B.vz = 0; B.z = 0;
    }
    if(['pass','long','cross','goalKick'].includes(kind))passIntent.set(e.idx,{intentD:d,kickSpeed:Math.hypot(B.vx,B.vy,B.vz)*3.6,kickTick:tick,kickKind:kind,originX:B.x,originY:B.y,targetX:tx,targetY:ty,intentProg:T[e.ti].dir*(tx-B.x),intentDy:ty-B.y});
    B.spKick = B.setPiece ? { by: e.idx, type: B.restartType } : null;   // 세트피스에서 찬 공(다른 선수가 닿기 전까지)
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
    if (kind === 'header') xg *= P.headXgK;
    const sFoot = kind === 'header' ? null : kickFoot(e, L - X, 34 - Y), sLv = sFoot ? footLv(e, sFoot) : 5;
    if (kind === 'freeKick') xg = Math.min(xg, 0.07);
    const skill = (kind === 'header' ? e.n.heading : kind === 'penalty' ? e.n.penalties : kind === 'freeKick' ? e.n.freeKicks : dist > 20 ? e.n.longShots : e.n.finishing)*perf(e,kind==='header'?0.2:0.9,kind==='penalty'?1:pressure);
    const gk = E.find(o => o.ti === opp && o.isGk);
    const gkQ = kind === 'header' ? gk.n.aerialReach * 0.4 + gk.n.reflexes * 0.6 : dist < 12 ? gk.n.oneOnOne * 0.5 + gk.n.reflexes * 0.5 : gk.n.reflexes * 0.6 + gk.n.handling * 0.4;
    let pOn = clamp(0.32 + 0.45 * skill + 0.1 * e.n.composure - 0.006 * dist - pressure * 0.12 - (5 - sLv) * 0.03, 0.15, 0.9);
    if (kind === 'header') pOn = clamp(0.1 + 0.32 * skill - pressure * 0.1, 0.08, 0.5);   // 헤더는 노마크라도 빗나가는 경우가 많음
    let pGoal = Math.min(clamp(0.85 * xg * (0.62 + 0.6 * skill) * (0.85 + 0.2 * e.n.composure) * (1.45 - 0.65 * gkQ) * (1 - (5 - sLv) * 0.05), 0.004, 0.92), kind === 'header' ? 0.8 * pOn : 1);
    // 급한 슈팅: 가까운 수비가 있을 때 침착성·집중력·판단력이 낮을수록 서둘러 정확도·힘 조절이 흔들림
    const calm = 0.5 * e.n.composure + 0.25 * e.n.concentration + 0.25 * e.n.decisions;
    if (kind !== 'penalty' && kind !== 'freeKick' && pd < 3 && rng.chance(clamp(pressure * (1 - calm) * 1.3, 0, 0.6))) { pOn *= 0.6; pGoal *= 0.5; offBall.rushedShot = (offBall.rushedShot || 0) + 1; }
    // 블록·굴절: 슈팅 경로 근처 수비가 몸을 던져 닿는 정도(터치 비율)로 완전 블록 / 굴절 / 살짝 스침
    let blocked = false, deflect = null;
    if (kind !== 'penalty') for (const o of teamOf(opp)) {
      if (o.isGk) continue;
      const OX = lx(ti, o.x), OY = ly(ti, o.y);
      if (OX <= X || OX > X + 0.85 * (L - X)) continue;
      const t = (OX - X) / (L - X), dl = Math.abs(OY - (Y + (34 - Y) * t)), rr = 1.1 + 1.0 * o.n.bravery + 0.5 * o.n.agility;
      if (dl > rr) continue;
      const pT = clamp((1.15 - dl / rr) * (0.7 + 0.3 * o.n.anticipation), 0, 0.95);
      if (!rng.chance(pT)) continue;
      const f = clamp(1 - dl / rr + rng.normal() * 0.2, 0.05, 1);
      if (f >= 0.6) blocked = o; else deflect = { o, f };
      break;
    }
    const r = rng.next();
    let outcome = blocked ? 'blocked' : r < pGoal ? 'goal' : r < Math.max(pOn, pGoal + 0.05) ? 'saved' : 'off';
    if (deflect) {
      if (deflect.f >= 0.2 && outcome !== 'off' && rng.chance(clamp(deflect.f * 1.3, 0, 0.9))) outcome = 'off';   // 굴절돼 골문 밖(대부분 코너킥)
      else if (deflect.f < 0.2 && outcome === 'saved' && rng.chance(0.08)) outcome = 'goal';                     // 살짝 스쳐 골키퍼 역동작
      ev('deflect', { team: deflect.o.ti, p: deflect.o.idx, f: +deflect.f.toFixed(2), outcome });
    }
    // 목표 지점 (로컬)
    let TY;
    if (outcome === 'goal') TY = 34 + (rng.next() * 2 - 1) * (GH - 0.4);
    else if (outcome === 'saved') TY = 34 + (rng.next() * 2 - 1) * 2.4;
    // 골대 맞고 나감: 빗나간 슛 일부(정확도가 높을수록 골대 근처로 빗나감)
    const post = outcome === 'off' && !deflect && kind !== 'penalty' && rng.chance(0.06 + 0.06 * skill);
    if (outcome !== 'goal' && outcome !== 'saved') TY = 34 + (rng.chance(0.5) ? 1 : -1) * (post ? GH + 0.15 : GH + 0.5 + rng.next() * 5);
    const TZ = post ? rng.next() * 2.2 : outcome === 'off' && rng.chance(0.4) ? 2.6 + rng.next() : rng.next() * 2.1;
    const tx = wx(ti, L + 0.5), ty = wy(ti, TY);
    const dx = tx - B.x, dy = ty - B.y, d = Math.hypot(dx, dy);
    const sp = kind === 'header' ? 14 : 20 + 8 * e.n.technique;
    const Tf = d / sp;
    B.vx = dx / Tf; B.vy = dy / Tf; B.z = kind === 'header' ? 2 : 0.2; B.vz = (TZ - B.z) / Tf + G * Tf / 2;
    if (outcome === 'blocked') { const bx = blocked.x - B.x, by = blocked.y - B.y, bd = Math.hypot(bx, by) || 1; const s = sp; B.vx = bx / bd * s; B.vy = by / bd * s; B.vz = 1; }
    B.owner = -1; B.inHands = false; B.setPiece = false; B.lastTouch = e.idx; B.lastTeam = ti; B.pass = null;
    if (deflect) { B.lastTouch = deflect.o.idx; B.lastTeam = deflect.o.ti; }
    B.shot = { by: e.idx, ti, outcome, blocker: blocked ? blocked.idx : -1, gk: gk.idx, xg, kind };
    e.noTouch = 6; e.action = null;
    ev('shot', { team: ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1), xg: +xg.toFixed(3), outcome, kind, ...(post ? { post: 1 } : {}), ...(deflect ? { defl: 1 } : {}) });
  }

  // ── 볼 소유자 결정 ──
  const dribA=e=>.25*e.n.dribbling+.20*e.n.technique+.15*e.n.decisions+.15*e.n.flair+.15*e.n.agility+.10*e.n.acceleration;
  const dribD=e=>.20*e.n.decisions+.20*e.n.anticipation+.25*e.n.positioning+.15*e.n.agility+.10*e.n.acceleration+.10*e.n.strength;
  const dribP=(a,d)=>sigmoid(10*(dribA(a)*perf(a,.22)-dribD(d)*perf(d,.12))+P.takeOnBias);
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
    const cognition=perf(e,0.9,pressure), vision=e.n.vision*perf(e,1,pressure), creativity=e.n.flair*perf(e,1,pressure), range=maxPass(e,pressure);
    const misK = 0.12 * (1-0.5*vision-0.5*e.n.decisions*cognition);
    const ballSide = (() => { let n = 0; for (const o of teamOf(opp)) if (!o.isGk && Math.abs(ly(ti, o.y) - Y) < 20) n++; return n; })();
    // 공 쪽 과밀(상대가 공 쪽에 몰렸는지)과 우리 진영 수적 우위(앞 20m 안 상대 수)
    const farSide = (() => { let n = 0; for (const o of teamOf(opp)) if (!o.isGk && Math.abs(ly(ti, o.y) - Y) >= 25) n++; return n; })();
    const oppNear = (() => { let n = 0; for (const o of teamOf(opp)) { const ox = lx(ti, o.x); if (!o.isGk && ox > X - 5 && ox < X + 20 && Math.abs(ly(ti, o.y) - Y) < 25) n++; } return n; })();
    const freeBuild = X < 52.5 && pressure < 0.25 && oppNear <= 1;
    const direct = new Map();     // 동료별 가장 좋은 직접 연결 (제3자·탈압박 판단용)
    for (const m of mates) {
      if (m === e) continue;
      if (m.isGk && X > 55) continue;
      const pm = perceive(e, m);
      if (!pm) continue;                                   // 보이지도, 기억나지도 않는 동료는 후보가 아님
      const MX = lx(ti, pm.x), MY = ly(ti, pm.y);
      const MVX = T[ti].dir * pm.vx, MVY = T[ti].dir * pm.vy, msp = Math.hypot(MVX, MVY);
      const d0 = Math.hypot(MX - X, MY - Y);
      if (d0 < 2.5 || d0 > range+9) continue;
      // 목표 지점: 발밑 / 달리는 경로에 리드 / 수비 뒤 스루패스
      const fl = msp > 0.5 ? Math.min(msp * 0.5, 4) / msp : 0;
      const tg = [{ type: 'feet', PX: MX + MVX * fl, PY: MY + MVY * fl }];
      if (!m.isGk && !sp && X < 70 && (ballSide - farSide >= 1 || freeBuild) && Math.abs(MY - Y) >= 20 && MX < 100) tg.push({ type: 'feet', PX: MX + 1.5, PY: MY });   // 전환: 공간이 아니라 받는 선수에게 직접(길이 막히면 로빙)
      if (pm.live && m.intent && m.intent.kind === 'run' && MX <= offLine + 0.2) tg.push({type:'through',PX:m.intent.receiveX??m.intent.X,PY:m.intent.receiveY??m.intent.Y});
      if (pm.live && msp > 3) { const t = Math.min(d0 / 15 + 0.25, 0.9); tg.push({ type: 'lead', PX: MX + MVX * t, PY: MY + MVY * t }); }
      if (pm.live && MVX > 3 && MX > offLine - 8 && !m.isGk) tg.push({ type: 'through', PX: Math.min(Math.max(offLine + 4, MX + MVX * 1.1 + 3), 102), PY: MY + MVY * 1.1 });
      // 엔드라인 근처에서 골문 앞으로 빠르게 붙이는 땅볼(골키퍼와 수비 사이), 공보다 뒤에 있는 동료에게는 컷백
      if (pm.live && !m.isGk && !sp && X > 88 && Math.abs(Y - 34) > 8 && MX > 82 && Math.abs(MY - 34) < 14) {
        if (MX < X - 2) tg.push({ type: 'cutback', PX: MX + MVX * 0.3, PY: MY + MVY * 0.3 });
        else tg.push({ type: 'drive', PX: Math.min(Math.max(MX + MVX * 0.5, 97), 101), PY: MY + MVY * 0.5 });
      }
      // 공간으로: 서 있는 동료라도 몇 m 앞·옆 빈 곳으로 주고 받는 선수가 움직이며 받음(포켓·센터백-풀백 사이·수비 뒤)
      if (pm.live && !m.isGk && !sp) {
        for (const [ax, ay] of SPACE_DIRS.slice(0,2+Math.floor(3.99*creativity))) {
          const L1 = ax > 0.5 && MX > offLine - 14 ? [5, 9] : [4.5];
          for (const Ls of L1) { const QX = MX + ax * Ls + MVX * 0.3, QY = MY + ay * Ls + MVY * 0.3; if (QX < X - 6 || QY < 2 || QY > 66 || QX > 103) continue; tg.push({ type: ax > 0.5 && QX > offLine ? 'through' : 'space', PX: QX, PY: QY }); }
        }
      }
      let bestM = null;
      
      for (const g of tg) {
        const PX = clamp(g.PX, 1.5, 103.5);
        // 사이드 전환·대각선 공간패스: 공이 흘러 나가지 않게 목표를 사이드라인에서 10m 안쪽으로
        const PY = g.type !== 'feet' && g.type !== 'cutback' && Math.abs(g.PY - Y) >= 15 ? clamp(g.PY, 10, 58) : clamp(g.PY, 1.5, 66.5);
        const d = Math.hypot(PX - X, PY - Y);
        if (PX < 6 && Math.abs(PY - 34) < 12) continue;   // 우리 골문 앞(골라인 6m·중앙 좌우 12m)으로 보내는 패스는 고르지 않음
        if (e.isGk && PX < X + 1) continue;                // 골키퍼는 자기 골라인 쪽으로 패스하지 않음
        if (d < 2.5 || d > range) continue;
        const offside = MX > 52.5 && MX > lx(ti, B.x) && MX > offLine + 0.3;
        // 공간 패스(선수가 이동해서 받음)는 수직·대각선 전진일 때만. 옆으로 가는 연결은 발밑 패스로 처리
        const spaceT = g.type === 'space' || g.type === 'through' || g.type === 'lead';
        if (spaceT && (PX - X <= 0 || PX - X < 0.55 * Math.abs(PY - Y))) continue;
        if (offside && rng.next() < 0.4 + 0.5 * e.n.decisions) continue;
        const prog = PX - X;
        // 받는 지점 도착 시간: 공 / 받는 선수 / 가장 빠른 상대 → 받은 뒤 상대가 붙기까지 남는 시간(여유)
        const soft = (X<52.5 && pressure<0.25 && prog<5 && g.type==='feet') || g.type==='space';
        const LXw = wx(ti, PX), LYw = wy(ti, PY), tB = ballT(d, soft);
        // Sender estimates delivery only; receiver ability and control are not probabilities here.
        // 공간 패스: 목표가 수비수 시선의 등 뒤쪽이면 알아채는 지연이 더해짐(예측·집중력 낮을수록 김)
        let tOp=4; for(const o of teamOf(opp)){const q=perceive(e,o);if(!q)continue;const ob=q.live?o:{...o,x:q.x,y:q.y,vx:0,vy:0};
          let blind=0;if(spaceT){const vx2=LXw-ob.x,vy2=LYw-ob.y,vl=Math.hypot(vx2,vy2)||1;if((o.fx*vx2+o.fy*vy2)/vl<-0.3)blind=0.2+0.3*(1-(o.n.anticipation+o.n.concentration)/2);}
          if(reachLB(ob,LXw,LYw,P.legR)+blind>=tOp)continue;tOp=Math.min(tOp,reach(ob,LXw,LYw,undefined,P.legR)+blind);}
        let gap=tOp-tB;
        // 공간 패스: 받는 선수가 그 지점에 닿는 시간(패스를 예상하고 먼저 움직이므로 반응이 빠름: 오프더볼·예측)
        const tR = spaceT && pm.live ? reach(m, LXw, LYw, 0.05, P.legR) - (0.1 + 0.2 * (m.n.offTheBall + m.n.anticipation) / 2) : 0;
        if (spaceT) gap = tOp - Math.max(tB, tR);
        const ground=groundSurvive(ti,X,Y,PX,PY,d,-1,null,e,soft);
        const accuracy=e.n.passing*perf(e,0.8,pressure);
        const ratio=d/Math.max(1,range);
        const accG=clamp(0.995-0.20*(1-accuracy)-0.30*ratio**2-0.0025*Math.max(0,d-12),0.1,0.99);
        const air=d>30 || (d>=10 && d<=20 && ground<(inst.buildUp==='short'?.65:.85));
        const accAir=(0.5*e.n.passing+0.5*e.n.technique)*perf(e,0.8,pressure*1.2);   // 로빙·롱볼: 기술 반영, 차는 동작이 길어 압박 영향 큼
        const pAir=air?clamp(0.99-0.24*(1-accAir)-0.34*ratio**2-0.003*Math.max(0,d-15),0.1,0.99)*groundSurvive(ti,X,Y,PX,PY,d,0.18,null,e)*(0.85+0.15*m.n.firstTouch):0;
        const pGround=d<=40 && tB<30?accG*ground:0;
        const lofted = air && pAir > pGround;
        if(lofted)gap=tOp-Math.max(d/airSpeed(d),spaceT?tR:0);
        // 롱패스 정리: 뒤로 가는 30m 이상은 강한 압박에서 골키퍼·센터백에게만 / 우리 진영 측면·구석에서 반대편 전환은 완전히 자유로울 때만 / 공격 3분의 1의 긴 횡·대각 띄움은 받는 선수가 자유로울 때만
        if (d >= 30 && prog < -5 && !(pressure > 0.75 && (m.isGk || m.roleGroup === 'CB'))) continue;
        if (X < 35 && Math.abs(Y - 34) > 20 && Math.abs(PY - Y) >= 25 && !(pressure < 0.3 && gap > 1.2)) continue;
        if (X > 70 && d > 25 && prog < 0.8 * d && !(gap > 1.2)) continue;
        let p = lofted ? pAir : pGround;
        if (lofted && (PY < 4 || PY > 64)) p *= 0.8;   // 터치라인 4m 안쪽으로 떨어지는 공중볼: 밖으로 나갈 위험
        if (p <= 0) continue;
        // 기억에만 의존한 패스(등 뒤·시야 밖)는 그 사이 동료가 움직였을 수 있어 덜 확실함
        if (!pm.live) p *= 0.94 - 0.12 * (tick - e.scanT) / memTicks(e);
        p = clamp(p + rng.normal() * misK, 0.02, 0.99);     // 시야·판단력이 낮을수록 잘못 읽음
        // 가치
        let value = V(ti, PX, PY) * (0.65+0.35*sigmoid(gap*2)) + (inst.tempo - 3) * 0.002 * (prog > 0 ? 1 : 0);
        if (spaceT && pm.live) {
          const ux = (PX - X) / d, uy = (PY - Y) / d, Lo = lofted ? 4 : clamp(3 + d * 0.08, 3, 7), OX = PX + ux * Lo, OY = PY + uy * Lo;
          if (OX > 104.5 || OY < 0.5 || OY > 67.5) value -= 0.01;
          else { const OXw = wx(ti, OX), OYw = wy(ti, OY), tRo = reach(m, OXw, OYw, 0.05, P.legR); let tOo = 9, gkF = false;
            for (const o of teamOf(opp)) { if (reachLB(o, OXw, OYw, P.legR) >= tOo) continue; const t2 = reach(o, OXw, OYw, undefined, P.legR); if (t2 < tOo) { tOo = t2; gkF = o.isGk; } }
            if (tOo < tRo) value -= gkF ? 0.012 : 0.006; }
        }
        if (m.isGk) value -= X<45?0.002:0.012;
        if(X<52.5 && prog<5 && gap>0.3)value+=0.025*clamp(0.4+(pressure-0.15)*2.5,0.4,1);   // 짧은 안전 패스 가산: 압박 없으면 40%만(전진·운반 쪽으로)
        if(freeBuild && prog>8 && gap>0.3)value+=0.01;                                  // 압박 없고 수적 우위면 전진 패스 우대
        // 전환: 공 쪽에 상대가 몰렸고 반대편 받는 곳이 비어 있으면 가산(조금 부정확해도 공간이 넓으면 선택)
        const isSwitch = X < 70 && prog > -8 && Math.abs(PY - Y) >= 20 && gap > 0.6;
        let switchK = 0;
        if (isSwitch) { let o2 = 0; for (const o of teamOf(opp)) if (Math.hypot(lx(ti, o.x) - PX, ly(ti, o.y) - PY) < 12) o2++; if (o2 <= 1 && (ballSide - farSide >= 1 || freeBuild)) switchK = 0.004 + 0.005 * clamp(ballSide - farSide, 0, 5) + 0.004 * clamp(gap - 0.6, 0, 2); value += switchK; }
        // 박스 안·박스 앞으로: 받은 선수가 바로 슈팅할 골 기대값을 가치에 넣음(골로 이어질 확률로 비교)
        if (PX > 82 && Math.abs(PY - 34) < 22 && !m.isGk) {
          const xgN = xgAt(ti, wx(ti, PX), wy(ti, PY)) * clamp(0.45 + 0.5 * gap, 0.2, 1) ;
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
        if (m.idx === e.lastFrom && prog < 4) value *= pressure>.45? .98:.88;
        const pk = e.idx < m.idx ? e.idx * 32 + m.idx : m.idx * 32 + e.idx, rep = (T[ti].pairs && T[ti].pairs[pk]) || 0;
        if (rep >= 1) value *= Math.pow(0.86, rep);
        if ((m.wall && m.wall.until > tick) || m.runUntil > tick) value += 0.012;
        if (m.intent && m.intent.pat && PX > 60) value += 0.006;                                                   // 약속된 패턴 위치의 동료
        if (PX > 68) { const pw = patW(ti); if (Math.abs(PY - 34) > 20) value *= 1 + 0.08 * (pw.side - 1); else if (Math.abs(PY - 34) >= 6.8) value *= 1 + 0.08 * (pw.hs - 1); else if (m.roleGroup === 'ST') value *= 1 + 0.08 * (pw.post - 0.9); }
        if (e.retTo === m.idx && tick - (e.gotT ?? 0) < 6) value += 0.02;                                          // 침투형 스트라이커의 빠른 리턴
        if (PX > 70 && prog < -6 && !m.isGk) value -= 0.012;                                                      // 파이널 서드 백패스는 마지막 선택지
        // 역할별 패스 우선순위 가산(공격 패턴 가중치를 곱함), 제외 항목은 감점(능력 조건 넘으면 반대편 전환 허용)
        if (!PLAYMAKER.test(e.roleName) && !e.freeRole) {
          const pri = ROLE_PRI[e.roleName];
          if (pri) {
            const side = Math.abs(Y - 34) < 5 ? 0 : Math.sign(Y - 34), mSide = Math.sign(MY - 34), same = side === 0 || side === mSide, g2 = m.roleGroup;
            const isW = g2 === 'W' || g2 === 'WM', isFB = g2 === 'FB' || g2 === 'WB';
            const has = k => k === 'sameW' ? isW && same : k === 'OPPW' ? isW && !same : k === 'W' ? isW : k === 'sameFB' ? isFB && same : k === 'FB' ? isFB
              : k === 'sameCM' ? g2 === 'CM' && same : k === 'OPPCM' ? g2 === 'CM' && !same : k === 'CM' ? g2 === 'CM' || g2 === 'AM' : k === 'sameCB' ? g2 === 'CB' && same : k === 'CB' ? g2 === 'CB'
              : k === 'DM' ? g2 === 'DM' : k === 'ST' ? g2 === 'ST' : k === 'GK' ? m.isGk : k === 'PMK' ? PLAYMAKER.test(m.roleName)
              : k === 'HS2' ? (g2 === 'AM' || g2 === 'CM' || isW) && Math.abs(PY - 34) >= 6.8 && Math.abs(PY - 34) <= 20.4 && PX > X + 5
              : k === 'SIDEATT' ? (isW || isFB) && Math.abs(PY - 34) > 20 && PX > X : k === 'BOX' ? PX > 88 && Math.abs(PY - 34) < 20 : k === 'SWITCH' ? Math.abs(PY - Y) >= 25
              : k === 'RUN' ? (m.intent?.kind === 'run' || m.runUntil > tick) : k === 'LAYOFF' ? MX < X - 2 && d < 14 : k === 'RET' ? m.idx === e.lastFrom
              : k === 'SAFE' ? d < 15 && prog < 3 : k === 'LONG' ? d > 35 : false;
            const pw = patW(ti), mult = k => (k === 'sameW' || k === 'BOX' || k === 'SIDEATT' || k === 'OPPW') ? pw.side : k === 'HS2' ? pw.hs : (k === 'ST' || k === 'LAYOFF') ? pw.post : 1;
            for (let r = 0; r < pri.length; r++) { const k = pri[r].find(has); if (k) { value += PRI_BONUS[r] * mult(k); break; } }
            const ex = ROLE_EX[e.roleName]; if (ex) for (const k of ex) if (has(k) && !(k === 'SWITCH' && (e.n.passing + e.n.vision + e.n.technique) / 3 >= 0.75)) { value -= 0.02; break; }
          }
        }
        // 플레이메이커·프리롤 몰아주기: 10m 안이면 1순위만큼, 15m까지 줄어듦(마크당하거나 길이 막히면 절반)
        if ((PLAYMAKER.test(m.roleName) || m.freeRole) && (['CM', 'DM', 'W', 'WM', 'ST', 'AM'].includes(e.roleGroup) || /볼 플레잉 디펜더/.test(e.roleName))) {
          const dd = Math.hypot(m.x - e.x, m.y - e.y); let pb = dd <= 10 ? 0.012 : dd <= 15 ? 0.012 * (15 - dd) / 5 : 0;
          if (pb > 0 && (nearestOpp(m)[1] < 1.5 || gap < 0)) pb *= 0.5;
          value += pb;
        }
        if (e.relay && e.relay.to === m.idx && e.relay.until > tick) value += 0.02;      // 제3자 연결: 원터치로 넘김
        if (e.drawFor === m.idx) value += 0.008;                                        // 끌어모은 뒤 노린 동료
        if (inst.focus !== 'mixed' && prog > 0) value += ((inst.focus === 'left' && PY < 24) || (inst.focus === 'right' && PY > 44) || (inst.focus === 'wide' && (PY < 22 || PY > 46)) || (inst.focus === 'center' && PY >= 24 && PY <= 44)) ? 0.006 : 0;
        // Conditional spatial advantage, independent of receiver technique.
        let own=0,other=0;for(const q of E){const r=perceive(e,q);if(!r)continue;if(Math.hypot(r.x-LXw,r.y-LYw)<10){if(q.ti===ti)own++;else other++;}}
        const advantage=clamp(sigmoid(gap*1.5+(own-other)*0.45+prog/35)+rng.normal()*0.18*(1-e.n.anticipation*cognition),0.05,0.99);
        value = 0.04 + Math.max(0,value-0.04)*advantage;
        value *= clamp(1+rng.normal()*0.35*(1-e.n.decisions*cognition),0.35,1.65);
        const preference=clamp((inst.directness-3)*0.12+(inst.buildUp==='long'?0.22:inst.buildUp==='short'?-0.18:0),-0.45,0.45);
        if(d>30){const exceptional=(advantage>0.85&&p>0.85)||(switchK>0.012&&p>0.7);const emergency=pressure>0.85;const targetman=/타깃맨/.test(m.roleName);value*=1+preference-(exceptional||emergency?0:0.16)+(targetman?0.12:0);}
        else if(d<=20)value*=1-preference*0.5;
        if(/플레이메이커|레지스타|엔간체/.test(m.roleName)&&gap>0.4)value*=1+.08*(m.n.vision+m.n.passing+m.n.decisions)/3;
        if(inst.buildUp==='short')value*=(d<=15?1.30:d<=25?1.04:0.72)*(.70+.35*p)*(.85+.20*sigmoid(gap*2));
        if(lofted&&d<=20)value*=0.96;
        if(!sp && X<52.5 && isDefender(e) && (offside || p<(switchK>0.012?0.66:P.defSafeP) || gap< -0.45 || (!lofted && ground<0.78) || (other>own && gap<0.45)))continue;
        const loss = lossAt(ti, (X + PX) / 2, (Y + PY) / 2);
        // 위험 선호: 역할 패스 모험 + 위치(공격 진영의 공격 포지션은 과감, 자기 진영 수비수는 신중)
        const riskK = e.eff.passRisk + (X > 70 && isAttacker(e) ? P.riskAtt : 0) - (X < 35 && isDefender(e) ? P.riskDef : 0);
        const pe = Math.pow(p, Math.max(0.4, 1 + 0.3 * (3 - riskK) + (inst.buildUp==='short'?0.35:0)));
        const recycle = !sp && prog<3 && gap>.5 && p>.72 ? (X>65?.026:.012)*(1+.6*pressure)*(inst.buildUp==='short'?1.35:1)*P.recycleK : 0;
        const progressCost=prog>3 ? (0.018+0.0012*Math.min(30,prog))*(1-0.65*advantage)*(1+0.35*e.n.decisions)*(d>30?1:P.progressCostK) : 0;
        const switchValue=prog<=3&&gap>.4 ? (.012+.018*Math.min(1,Math.abs(PY-Y)/22))*P.recycleK : 0;
        const u = pe * (value+recycle+switchValue) - (1 - pe) * (loss+0.045) - progressCost - (d >= 30 && prog < -5 ? 0.02 : 0);
        const o = { kind: lofted ? (d > 30 ? 'long' : 'chip') : 'pass', delivery:g.type, ptype: (lofted ? 'air' : g.type) + (pm.live ? '' : '*'), soft: soft && !lofted, to: m, tx: wx(ti, PX), ty: wy(ti, PY), p, advantage, u: u + noise(), offside, prog, value, PX, PY, d, ground, gap };
        opts.push(o);
        if (!bestM || o.u > bestM.u) bestM = o;
      }
      if (bestM) direct.set(m, bestM);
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
      if (bestC) {
        bestC.u = bestC.u * (0.7 + 0.12 * e.eff.cross) * (Math.abs(Y - 34) < 21 ? 1.1 : 1) * patW(ti).side;
        const cf = kickFoot(e, 1, (Y < 34 ? 1 : -1)), clv = footLv(e, cf);
        if (clv < 5) {
          const uStrong = bestC.u;
          bestC.u *= 0.15 + 0.2 * clv;                                                    // 약발 크로스는 크게 감점(1~2 거의 안 함)
          if (clv <= 3 && pressure < 0.55) opts.push({ kind: 'hold', turnCross: true, u: uStrong * 0.85 - 0.004 + noise() });   // 멈춰서 공을 접어 주발로
        }
        bestC.u += noise(); bestC.halfSpace = Math.abs(Y - 34) < 21; opts.push(bestC);
      }
    }
    // 드리블: 목표 구역(골대·포켓·줄 사이)까지 자력으로 갈 수 있나 → 도착하면 포위되나 → 그때 선택지가 있나
    // 내다보는 깊이 1~3단계 = 침착성·판단력·예측력 (깊이 1이면 "공간이 있으니 간다")
    if (!sp && !B.inHands) {
      const plan = (e.n.composure + e.n.decisions + e.n.anticipation) / 3 * perf(e,0.9,pressure);
      const depth = 1 + (plan > 0.6 ? 1 : 0) + (plan > 0.72 ? 1 : 0);
      const take = dribA(e)*perf(e,.22,pressure);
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
      if(pressure>.35&&no){const dx=X-lx(ti,no.x),dy=Y-ly(ti,no.y);dirs.push([dx,dy,1,'escape'],[-1,0,.95,'escape']);}
      let best = null;
      const safePass = [...direct.values()].some(o=>!o.offside && o.p>=.70 && o.gap>=-.15);
      for(const m of teamOf(opp)){
        const dx=lx(ti,m.x)-X,dy=ly(ti,m.y)-Y,d=Math.hypot(dx,dy);
        if(m.isGk||d<.7||d>3.8||T[ti].dir*(dx*e.fx+dy*e.fy)<-.3*d)continue;
        const a=Math.atan2(dy,dx);for(const side of [-1,1])dirs.push([Math.cos(a+side*.48),Math.sin(a+side*.48),1,'takeon',m,side]);
      }
      for (const [ddx, ddy, dk, dtag, targetMarker, side] of dirs) {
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
        const stepIn = freeBuild && QX > X + 2 ? 0.015 : 0;   // 압박 없고 앞이 비면 앞 공간으로 몰고 나가 상대를 끌어냄
        const carrier = stepIn + (e.roleName === '볼 플레잉 디펜더' || e.roleName === '리베로' || e.roleName === '와이드 CB' || e.roleName === '인버티드 풀백') && X < 62 && first > 0.7 ? 0.006 : 0;
        const u = succ * val * k * (1 + 0.012 * (e.eff.dribble - 3)) * (X > 80 ? Math.pow(0.9, e.drb || 0) : 1) - (1 - succ) * lossHere + carrier + (e.isGk ? -1 : 0);
        const destGap=Math.min(...teamOf(opp).map(o=>Math.hypot(lx(ti,o.x)-QX,ly(ti,o.y)-QY)));
        const marker=teamOf(opp).filter(o=>!o.isGk).map(o=>({o,x:lx(ti,o.x)-X,y:ly(ti,o.y)-Y})).filter(r=>r.x*ux+r.y*uy>0&&r.x*ux+r.y*uy<Lc+1&&Math.abs(r.x*uy-r.y*ux)<2.5).sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y))[0];
        const kind=targetMarker?'breakthrough':(pressure>.35&&(marker||dtag==='escape'))?'escape':'carry';
        if(kind==='escape'){
          if(safePass || destGap<nd+.6)continue;
          const opens=[...mates].some(m=>m!==e && !m.isGk && Math.hypot(lx(ti,m.x)-QX,ly(ti,m.y)-QY)<35 && laneGap(ti,QX,QY,lx(ti,m.x),ly(ti,m.y))>1.7 && laneGap(ti,X,Y,lx(ti,m.x),ly(ti,m.y))<1.7);
          if(!opens)continue;
        }
        const gain=val-V(ti,X,Y), useful=destGap>3&&gain>.006;
        const cost=kind==='breakthrough'?(.012+(useful?0:.060))*(1.1-e.n.flair*.3)+(isDefender(e)?.035:0):kind==='carry'?.012:.018;
        let uk = u * (u > 0 ? dk : 1)-cost+(kind==='escape'&&destGap>nd+2?.025:0);
        if(targetMarker){const p=dribP(e,targetMarker),room=clamp(destGap/4,.12,1),role=byline(e)||cutsIn(e)?1.16:isAttacker(e)?1.04:.88;
          uk=p*(val*k+.07*room+.55*Math.max(0,gain))*role-(1-p)*lossHere-cost-.025*(1-room);
          if(destGap<2||(isAttacker(e)&&!byline(e)&&!cutsIn(e)&&near>1))uk-=.09;
          if(kind==='breakthrough')uk+=(e.n.bravery-0.5)*0.03;   // 용기: 1대1에서 안전한 선택과 위험한 선택 중 어느 쪽으로 기우는가
        }
        if (!best || uk > best.u) best = { kind: 'dribble', u: uk, QX, QY, tag: dtag, dribbleKind:kind, marker:targetMarker?.idx??no?.idx, side, destGap };
      }
      const hog=Math.max(0,(e.n.dribbling+e.n.technique)/2-0.55)*(1-e.n.decisions)*(1.35-e.n.vision);
      if(best){best.u+=noise()+hog*0.22*(0.75+0.08*e.eff.dribble);
      if(X<52.5 && isDefender(e) && !(best.dribbleKind==='carry' && pressure<0.3))best.u-=0.08;   // 압박 없으면 수비수도 앞 공간으로 운반
      opts.push(best);}
      const pressure2 = pressure;
      // 키핑: 템포가 느릴수록 덜 손해
      const ph = clamp(0.03 + pressure * (0.55 - 0.3 * (e.n.strength * 0.4 + e.n.balance * 0.3 + e.n.firstTouch * 0.3)), 0, 0.6);
      opts.push({ kind: 'hold', u: (1 - ph) * V(ti, X, Y) * (0.92 - 0.012 * (inst.tempo - 3) + 0.006 * (e.eff.hold - 3) - 0.02 * (e.holds || 0) - (X > 78 ? 0.14 : X > 68 ? 0.05 : 0)) - ph * lossAt(ti, X, Y) + noise() });
    }
    // 클리어 (위험 지역 압박)
    if (X < 52.5 && pressure > 0.65 && !e.isGk) opts.push({ kind: 'clear', u: 0.012 + (1 - e.n.composure) * 0.012 + noise() });

    if(!sp && X<52.5 && isDefender(e))for(let i=opts.length-1;i>=0;i--)if(opts[i].kind==='dribble' && pressure>0.35 && opts[i].u<0.03)opts.splice(i,1);
    if(sp && !opts.some(o=>['pass','long','chip','clear'].includes(o.kind))){
      // A restart must be taken even when vision/memory supplied no safe candidate.
      const mate=mates.filter(m=>m!==e).map(m=>({m,d:d2(e,m),space:nearestOpp(m)[1]})).sort((a,b)=>(a.d-.6*a.space)-(b.d-.6*b.space))[0];
      if(mate)opts.push({kind:mate.d>30?'long':'pass',ptype:'restart',to:mate.m,tx:clamp(mate.m.x,.5,104.5),ty:clamp(mate.m.y,.5,67.5),p:0,prog:lx(ti,mate.m.x)-X,u:0});
    }
    if(sp)for(let i=opts.length-1;i>=0;i--)if(!['pass','long','chip','clear'].includes(opts[i].kind))opts.splice(i,1);
    // ── 구역별 선호(사용자 지시) ──
    // 미드필드(35~70m)의 미드필더·공격수: 앞쪽 좋은 패스 길이 없으면 공을 지키며 운반, 5초가 지나도 없으면 횡·백패스
    // 공격 구역(70m+): 2초 안에 결정, 박스 근처(80m+)에서는 백패스보다 크로스·박스 투입 선호
    {
      const held = (tick - (e.gotT ?? tick)) / 10;
      const isPassO = o => o.kind === 'pass' || o.kind === 'long' || o.kind === 'chip';
      // 자기 진영에서 옆·뒤로 계속 돌리면 점점 앞 패스·운반 쪽으로
      if (!sp && X < 52.5 && (T[ti].lat || 0) > 2) {
        const k = Math.min(T[ti].lat - 2, 8) * P.latPen;
        for (const o of opts) { if (isPassO(o) && o.prog < 3) o.u -= k; if (o.kind === 'dribble' && o.dribbleKind === 'carry') o.u += k * 0.5; }
      }
      if (!sp && X >= 35 && X < 70 && !e.isGk && lineIdx(e) >= 1) {
        const fwdOk = opts.some(o => isPassO(o) && !o.offside && o.prog > 5 && o.p > P.fwdRouteP && (o.gap ?? 0) > 0.2);
        if (!fwdOk && held < P.midHoldS) {
          for (const o of opts) {
            if (isPassO(o) && o.prog < 3) o.u -= P.midRecyclePen * (1 - held / P.midHoldS);
            if (o.kind === 'dribble' && o.dribbleKind === 'carry') o.u += P.midCarryK;
            if (o.kind === 'hold') o.u += P.midCarryK * 0.6;
          }
        }
      }
      if (!sp && X >= 70 && !e.isGk) {
        if (held >= P.attDecideS) for (const o of opts) if (o.kind === 'hold' || (o.kind === 'dribble' && o.dribbleKind === 'carry')) o.u -= 0.05;
        if (X >= 80) for (const o of opts) {
          if (isPassO(o) && o.prog < -3) o.u -= P.boxBackPen;
          if (o.kind === 'cross') o.u += P.boxEntryK * 0.3;
          if (isPassO(o) && o.PX > 88.5 && Math.abs(o.PY - 34) < 20.16) o.u += P.boxEntryK;
        }
      }
    }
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

  function endDribble(e,reason){const r=e.dribbleRun;if(!r)return;const [,gap]=nearestOpp(e),travel=Math.hypot(e.x-r.x,e.y-r.y);
    if(r.kind==='breakthrough'&&r.contested)ev('dribbleResult',{team:e.ti,p:e.idx,kind:r.kind,ok:+!!r.passed,reason:r.passed?'beaten':reason,travel:+travel.toFixed(2),gap:+gap.toFixed(2),chance:r.chance??null,skill:+dribA(e).toFixed(3)});
    else if(r.kind==='breakthrough')ev('dribbleAbort',{team:e.ti,p:e.idx,reason,marker:r.marker});
    e.dribbleRun=null;
  }
  function updateTakeOn(e){const r=e.dribbleRun;if(!r||r.kind!=='breakthrough')return;const m=E[r.marker];if(!m)return;
    const dx=e.x-r.x,dy=e.y-r.y,t=Math.hypot(dx,dy),p=dx*r.ux+dy*r.uy,rel=(e.x-m.x)*r.ux+(e.y-m.y)*r.uy;
    if(r.won&&t>1.4&&p>=.5*t&&rel>.35&&d2(e,m)>1.1){r.passed=true;endDribble(e,'beaten');e.cool=0;}
  }
  function execute(e, o) {
    endDribble(e,'nextDecision');
    const ti = e.ti;
    decisionStats[o.kind]=(decisionStats[o.kind]||0)+1; if(o.kind!=='hold')ev('decision',{team:ti,p:e.idx,kind:o.kind,x:e.x,y:e.y});
    if (o.kind !== 'hold') e.holds = 0;
    e.drb = o.kind === 'dribble' ? (e.drb || 0) + 1 : 0;
    const [, nd] = nearestOpp(e);
    const pressure = clamp(1 - (nd - 1) / 4, 0, 1);
    const wasSP = B.setPiece;
    const offsideExempt = ['throwIn', 'goalKick', 'corner'].includes(B.restartType) && wasSP;
    const offsidePlayers = offsideExempt ? [] : teamOf(ti).filter(m => m !== e && lx(ti, m.x) > Math.max(52.5, lx(ti, B.x), secondLast(1-ti, ti)) + 0.05).map(m => m.idx);
    if (o.kind === 'pass' || o.kind === 'long' || o.kind === 'chip') {
      const X = lx(ti, e.x), PX = lx(ti, o.tx);
      kickTo(e, o.tx, o.ty, o.kind === 'pass' ? 'pass' : 'long', { pressure, soft: o.soft });
      B.pass = { from: e.idx, to: o.to.idx, t: tick, x0: e.x, y0: e.y, tx: o.tx, ty: o.ty, long: o.kind === 'long', lofted: o.kind !== 'pass', ptype: o.ptype, pred: o.p, advantage:o.advantage, offside: offsidePlayers.includes(o.to.idx), offsidePlayers, prog: PX - X, sp: wasSP };
      if (o.ptype === 'through') o.to.runUntil = Math.max(o.to.runUntil, tick + 22);
      if(passIntent.has(e.idx))passIntent.get(e.idx).delivery=o.delivery;
      B.pass.lead = o.kind === 'pass' && /^(lead|space|through)/.test(o.ptype);
      if (B.pass.lead) o.to.runUntil = Math.max(o.to.runUntil, tick + Math.ceil(ballT(o.d, o.soft) * 10) + 4);
      if (o.kind !== 'pass') B.cross = { from: e.idx, t: tick, target: o.to.idx, lofted: true };   // 띄운 패스: 떨어지는 곳에서 공중볼 경합
      if (o.relayTo != null) { o.to.relay = { to: o.relayTo, until: tick + 30 }; ev('move', { team: ti, p: o.to.idx, kind: 'relay' }); }
      B.pass.drawFor = e.drawFor; e.drawFor = -1;
      e.cool = 3;
      T[ti].lat = o.prog < 3 ? (T[ti].lat || 0) + 1 : 0;   // 앞으로 못 가고 옆·뒤로 돌린 횟수
      if (DIAG) DIAG.push({ pred: o.p, advantage:o.advantage, team:ti, dprog: PX - X, dy: ly(ti, o.ty) - ly(ti, e.y), pr: pressure, alt: lastAlt, ptype: o.ptype + (o.kind === 'long' ? '-long' : ''), d: Math.hypot(PX - X, ly(ti, o.ty) - ly(ti, e.y)) });
      // Off-ball intentions are coordinated by planAttack.
    } else if (o.kind === 'shoot') {
      shoot(e);
    } else if (o.kind === 'cross') {
      const tgt = o.to || null, TX = o.TX ?? 96, TY = o.TY ?? 34;
      kickTo(e, wx(ti, TX), wy(ti, TY), 'cross', { pressure, low: o.ctype === 'whip', halfSpace: o.halfSpace });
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
      e.dribbleRun={kind:o.dribbleKind||'carry',start:tick,x:e.x,y:e.y,marker:o.marker,gap:nd,tx:wx(ti,o.QX),ty:wy(ti,o.QY),dir:T[ti].dir};
      if(e.dribbleRun.kind==='breakthrough'){const r=e.dribbleRun,m=E[r.marker],dx=m.x-e.x,dy=m.y-e.y,dd=Math.hypot(dx,dy)||1;r.ux=dx/dd;r.uy=dy/dd;r.depth=dd;r.side=o.side||1;ev('dribbleIntent',{team:ti,p:e.idx,kind:r.kind});}
      if(e.dribbleRun.kind==='breakthrough')e.stam=Math.max(0,e.stam-.30);else if(e.dribbleRun.kind==='escape')e.stam=Math.max(0,e.stam-.10);
      if (o.tag && tick - (e.tagT || -999) > 60) { e.tagT = tick; ev('move', { team: ti, p: e.idx, kind: o.tag }); }
      const X = lx(ti, e.x), Y = ly(ti, e.y);
      // 앞쪽으로, 가까운 상대에게서 비켜서
      let ay = 0;
      for (const op of teamOf(1 - ti)) { const OX = lx(ti, op.x) - X, OY = ly(ti, op.y) - Y; const dd = Math.hypot(OX, OY); if (dd < 7 && OX > -2) ay -= Math.sign(OY || 1) * (7 - dd); }
      const inward = X > 70 ? (34 - Y) * 0.25 : 0;
      e.dribT = o.QX != null ? { X: o.QX, Y: o.QY } : { X: Math.min(X + 9, 103), Y: clamp(Y + ay * 0.8 + inward, 2, 66) };
      e.cool = Math.round(4 + rng.next() * 5);
    } else {
      e.action='hold';e.carryUntil=0;e.cool=Math.round(5 + rng.next() * 6); e.holds = (e.holds || 0) + 1;
      if (o.turnCross) { e.footOver = tick + 30; e.cool = Math.round(5 + 4 * (1 - e.n.agility)); offBall.turnCross = (offBall.turnCross || 0) + 1; }   // 공을 접는 동안 시간이 듦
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
  function groundSurvive(ti, X, Y, PX, PY, d, fromT, skip = null, observer=null, soft=false) {
    let survive = 1; const vx = PX - X, vy = PY - Y, dd = d * d || 1;
    for (const o of E) {
      if (o.ti === ti || o === skip || (skip && skip.has && skip.has(o))) continue;
      const q=observer?perceive(observer,o):null; if(observer&&!q)continue;
      const observed=q&&!q.live?{...o,x:q.x,y:q.y,vx:0,vy:0}:o;
      const OX = lx(ti, observed.x), OY = ly(ti, observed.y);
      const t = clamp(((OX - X) * vx + (OY - Y) * vy) / dd, 0, 1.05);
      if (fromT > 0 && t > fromT && t < 0.85) continue;
      if (fromT > 0 && t >= 0.85) continue;            // 낙하지점 경합은 따로 계산
      const arrival = fromT > 0 ? t * d / airSpeed(d) : ballT(d, soft, t * d);
      if (reachLB(observed, wx(ti, X + vx * t), wy(ti, Y + vy * t), P.legR) - arrival > 1.6) continue;   // 한참 늦는 상대는 영향 거의 0
      const oppT = reach(observed, wx(ti, X + vx * t), wy(ti, Y + vy * t), undefined, P.legR);
      survive *= 1 - sigmoid((arrival - oppT) * 4 - 1.8) * (t > 0.9 ? 0.4 : P.laneBlock);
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
  // Cooperative intention planner. Reserve jobs before moving, not after.
  function planAttack(ti, team, anchor, target, carrier, CX, CY, offLine, restSet) {
    const inst = T[ti].inst, opponents = teamOf(1-ti);
    const field = team.filter(e => !e.isGk && e !== carrier);
    const reserved = [], assigned = new Set();
    const front = team.filter(e=>!e.isGk && e.home.att.x>=72);
    const core = new Map(front.map(e=>[e,{X:anchor.get(e).X,Y:e.home.att.y}]));
    const radiusCore=front.length===4?7:6;
    const iq=e=>.30*e.n.offTheBall+.30*e.n.decisions+.25*e.n.anticipation+.15*e.n.teamwork;
    const occupied=e=>{const c=core.get(e);return c&&team.some(m=>m!==e&&!m.isGk&&Math.abs(ly(ti,m.y)-c.Y)<radiusCore&&Math.abs(lx(ti,m.x)-c.X)<10);};
    const coreCost=(e,X,Y)=>{const c=core.get(e);let v=0;if(c&&CX>55&&!occupied(e))v+=Math.max(0,Math.abs(Y-c.Y)-radiusCore)*(.28+.40*iq(e));for(const [m,z] of core)if(m!==e&&!assigned.has(m)&&Math.abs(Y-z.Y)<radiusCore&&Math.abs(X-z.X)<10&&reach(m,wx(ti,X),wy(ti,Y),.15)<reach(e,wx(ti,X),wy(ti,Y),.15)+.6)v+=1.5*iq(e);return v;};
    const memory=T[ti].attackPlan;
    const carrierId=carrier?.idx ?? -1; if(carrier)carrier.intent=null;
    for(const e of field){e.sup=null;e.crash=false;e.wall=null;}
    // Re-evaluate on a changed carrier/shape or when the ball moves; otherwise commit.
    if(!B.dead && memory && ((carrierId===memory.carrier && tick-memory.tick<9 && Math.hypot(CX-memory.X,CY-memory.Y)<5) || (carrierId<0 && B.pass && tick-B.pass.t<22)) && field.every(e=>e.intent || e.idx===B.pass?.from)) {
      for(const e of field){if(e.mv&&e.mv.f2&&tick>=e.mv.f2.at&&e.intent){e.intent.X=e.mv.f2.X;e.intent.Y=e.mv.f2.Y;}const a=e.intent||anchor.get(e);target.set(e,{X:a.X,Y:a.Y});}
      return;
    }
    T[ti].attackPlan={tick,carrier:carrierId,X:CX,Y:CY};
    const limit = Math.max(CX, offLine - 0.6);
    const phase = T[ti].phase;
    // 이동 범위: 기준 위치에서 너무 멀리 가지 않고, 측면 선수는 중앙을 넘어 반대편으로 가지 않음
    const crossSide = (e, Y) => Math.abs(e.home.att.y - 34) > 16 && (Y - 34) * (e.home.att.y - 34) < 0 && Math.abs(Y - 34) > 5 && phase !== 'counter';
    // 포지셔널 규칙: 이미 자리 잡은 선수(+공 가진 선수)로 그 레인이 2명 찼는지
    const laneOf5 = y => clamp(Math.floor(y / 13.6), 0, 4);
    const laneN = (Y, except) => { const L = laneOf5(Y); let n = carrier && laneOf5(CY) === L ? 1 : 0; for (const r of reserved) if (r.e !== except && r.kind !== 'cover' && lineIdx(r.e) >= 1 && laneOf5(r.Y) === L) n++; return n; };
    const leash = (e, X, Y, R = 16) => { const a = anchor.get(e); return !crossSide(e, Y) && Math.hypot(X - a.X, Y - a.Y) <= R && Math.abs(Y - a.Y) <= R - 2; };
    if (phase !== 'counter') {
      // 앞선 지그재그: 상대 최종라인에 붙는 선수는 빌드업 1명·전진 2명·공격 정착 2~3명, 나머지는 한 칸 아래에서 높이를 엇갈림
      const fg = field.filter(e => !restSet.has(e) && anchor.get(e).X >= limit - 9).sort((a, b) => anchor.get(a).Y - anchor.get(b).Y);
      if (fg.length >= 2) {
        if (T[ti].zigPoss !== T[ti].possSince) { T[ti].zigPoss = T[ti].possSince; T[ti].zig = rng.chance(0.5) ? 3 : 2; }
        const k = phase === 'build' ? 1 : phase === 'prog' ? 2 : Math.min(fg.length - 1, fg.length >= 5 ? T[ti].zig : Math.ceil(fg.length / 2));
        const want = e => (isRunner(e) ? 1 : 0) + (e.roleGroup === 'ST' ? 0.8 : 0) + (e.home.att.lane === 'H' ? -0.5 : 0) + (/플레이메이커|레지스타|엔간체|트레콰르티스타|가짜 9번/.test(e.roleName || '') ? -0.8 : 0) + (e.home.att.x - 70) / 20 + (e.intent?.kind === 'run' ? 1 : 0);
        const order = fg.map((e, i) => ({ e, i, w: want(e) })).sort((a, b) => b.w - a.w), hi = new Set();
        for (const o of order) if (hi.size < k && ![...hi].some(j => Math.abs(j - o.i) === 1)) hi.add(o.i);
        for (const o of order) if (hi.size < k) hi.add(o.i);
        let alt = 0;
        fg.forEach((e, i) => { const a = anchor.get(e); if (hi.has(i)) a.X = Math.max(a.X, limit - 0.6); else a.X = Math.min(a.X, limit - (phase === 'build' ? 9 : 6) - (alt++ % 2) * 4); });
      }
      // 같은 높이(±2.5m)에 3명 이상 서지 않게 엇갈림
      const fl = field.filter(e => !restSet.has(e)).sort((a, b) => anchor.get(a).Y - anchor.get(b).Y);
      for (let pass = 0; pass < 2; pass++) fl.forEach((e, i) => {
        const a = anchor.get(e), same = fl.filter(m => m !== e && Math.abs(anchor.get(m).X - a.X) < 2.5 && Math.abs(anchor.get(m).Y - a.Y) < 26);
        if (same.length >= 2) a.X = clamp(i % 2 ? a.X - 4.5 : Math.min(a.X + 3, limit - 0.6), 6, 100);
      });
    }
    const put = (e, X, Y, kind) => {
      X = clamp(X, 2, 103); Y = clamp(Y, 2, 66);
      const old = e.intent;
      const changed = !old || old.kind !== kind || Math.hypot(old.X-X,old.Y-Y)>5;
      e.intent = {kind,X,Y,since: changed ? tick : old.since, carrier: carrier?.idx ?? -1};
      target.set(e,{X,Y}); reserved.push({X,Y,kind,e}); assigned.add(e);
    };
    // Rest defence is a constraint: do not spend these players on support or runs.
    // 남는 수비: 가로 폭을 인원수대로 나눠 각자 한 구역을 맡고(공 쪽으로 구역 안에서만 치우침), 공 쪽 측면 수비는 역할·적극성만큼 5~10m 전진해 연결에 관여
    {
      const rest=field.filter(e=>restSet.has(e)).sort((a,b)=>a.home.base.y-b.home.base.y), N=rest.length, zw=68/Math.max(1,N);
      if(CX<55)for(const e of rest){const a=anchor.get(e);let X=Math.min(a.X,Math.max(3,CX-7)),Y=a.Y;
        if(carrier && CX-X<24 && Math.abs(Y-CY)<24){let best=-1e9;for(const dy of [0,-4,4,-8,8]){const y=clamp(Y+dy,3,65),d=Math.hypot(CX-X,CY-y);if(d<6||d>22)continue;const sc=laneGap(ti,CX,CY,X,y)-0.15*Math.abs(d-12)-0.15*Math.abs(dy);if(sc>best){best=sc;a.coverY=y;}}Y=a.coverY??Y;}
        put(e,X,Y,'cover');}
      else rest.forEach((e,i)=>{
        const a=anchor.get(e), lo=i*zw, hi=(i+1)*zw, c=(lo+hi)/2;
        let X=Math.min(a.X,Math.max(3,CX-7));
        const Y=clamp(c+(CY-34)*0.35,Math.max(4,lo+2),Math.min(64,hi-2));
        const ballZone=CY>=lo&&CY<hi, side=N>=2&&(i===0||i===N-1);
        if(ballZone&&side){const go=clamp(0.5*e.n.aggression+0.5*(e.eff.attack-1)/4,0,1);X=Math.min(X+5+5*go,CX-3);}
        else X-=(N===3&&i===1?1.5:0);   // 가운데는 조금 뒤(일렬로 서지 않게)
        a.coverY=Y;put(e,X,Y,'cover');
      });
    }
    // Keep the opposite outlet where the tactical shape provides one.
    const side=CY<34?1:-1;
    const outlet=field.filter(e=>!assigned.has(e) && lineIdx(e)>=1 && (anchor.get(e).Y-34)*side>13)
      .sort((a,b)=>side*(anchor.get(b).Y-anchor.get(a).Y))[0];
    if(outlet){const a=anchor.get(outlet); put(outlet,Math.min(a.X,limit),a.Y,'width');}
    // ── 파이널 서드 약속 패턴(측면 연계·하프스페이스 허브·포스트업) + 끌려 나온 수비 뒷공간 침투 ──
    if(carrier && B.owner===carrier.idx && !B.inHands && !B.dead && phase!=='counter' && CX>=55){
      const W8=patW(ti), free=()=>field.filter(m=>!assigned.has(m)&&!restSet.has(m));
      const near=(arr,X,Y)=>arr.sort((a,b)=>reach(a,wx(ti,X),wy(ti,Y),0.1)-reach(b,wx(ti,X),wy(ti,Y),0.1))[0];
      const sideS=CY<34?-1:1;
      const runTo=(m,X,Y,tag)=>{if(!m)return;put(m,Math.min(X,limit-0.7),clamp(Y,3,65),'run');m.intent.receiveX=Math.min(X,101);m.intent.receiveY=clamp(Y,3,65);m.intent.pat=tag;offBall['pat_'+tag]=(offBall['pat_'+tag]||0)+1;};
      const spotTo=(m,X,Y,tag)=>{if(!m)return;put(m,clamp(Math.min(X,limit-0.6),3,102),clamp(Y,3,65),'support');m.intent.pat=tag;offBall['pat_'+tag]=(offBall['pat_'+tag]||0)+1;};
      const isST=m=>m.roleGroup==='ST',isW=m=>m.roleGroup==='W'||m.roleGroup==='WM',isFB=m=>m.roleGroup==='FB'||m.roleGroup==='WB',isCM=m=>m.roleGroup==='CM'||m.roleGroup==='AM',isDM=m=>m.roleGroup==='DM';
      const sameSide=m=>(ly(ti,m.y)-34)*(CY-34)>0;
      if(Math.abs(CY-34)>15){
        const bl=opponents.filter(o=>!o.isGk&&lx(ti,o.x)>=offLine-5).sort((a,b)=>sideS*(ly(ti,b.y)-ly(ti,a.y)));   // 공 쪽 바깥부터
        if(bl.length>=2){const y1=ly(ti,bl[0].y),y2=ly(ti,bl[1].y),gw=Math.abs(y1-y2);
          if(gw>=8){const GY=(y1+y2)/2,GX=Math.min(offLine+3,101);
            const cand=free().filter(m=>m!==carrier&&!m.isGk&&(isCM(m)||isW(m)||isST(m))&&lx(ti,m.x)>CX-22&&(gw/8)*(0.5+0.5*(m.n.offTheBall+m.n.anticipation)/2)>0.9);
            const r=near(cand,GX,GY);if(r)runTo(r,GX,GY,'channel');}}
      }
      // 드리블러에게 상대 수비라인 선수가 끌려 나오면 그가 비운 틈으로 침투
      if(carrier.action==='dribble'&&CX>=55){
        const bl=opponents.filter(o=>!o.isGk&&lx(ti,o.x)>=offLine-4);
        const pulled=bl.filter(o=>Math.hypot(o.x-carrier.x,o.y-carrier.y)<6)[0];
        if(pulled){const PY=ly(ti,pulled.y),nb=bl.filter(o=>o!==pulled).sort((a,b)=>Math.abs(ly(ti,a.y)-PY)-Math.abs(ly(ti,b.y)-PY))[0];
          const gY=nb?(PY+ly(ti,nb.y))/2:PY+(34-PY)*0.4;
          const r=near(free().filter(m=>m!==carrier&&(isST(m)||isCM(m)||isW(m))&&(e=>e.eff.attack>=3)(m)&&Math.hypot(lx(ti,m.x)-offLine,ly(ti,m.y)-gY)<28),offLine+4,gY);
          runTo(r,Math.min(101,offLine+5),gY,'vacated');}
      }
      const gate=(T[ti].pg&&T[ti].pg.c===carrier.idx)?T[ti].pg.v:(T[ti].pg={c:carrier.idx,v:rng.next()}).v;
      const wideC=Math.abs(CY-34)>17&&CX>=70;
      const hsC=!wideC&&Math.abs(CY-34)>=5&&Math.abs(CY-34)<=21&&CX>=64&&CX<=92&&!isST(carrier)&&!isDM(carrier);
      const postC=isST(carrier)&&CX>=58&&CX<=92&&(carrier.fx*T[ti].dir<0.5||nearestOpp(carrier)[1]<3);
      const boxRuns=()=>{const st=near(free().filter(isST),97,34+sideS*3.5);runTo(st,97,34+sideS*3.5,'near');
        const fw=near(free().filter(m=>isW(m)&&!sameSide(m)),96,34-sideS*6);runTo(fw,96,34-sideS*6,'far');};
      if(wideC&&gate<W8.side){
        const fb=near(free().filter(m=>isFB(m)&&sameSide(m)&&m.eff.attack>=2.5),86,34+sideS*18)||near(free().filter(m=>isCM(m)&&sameSide(m)),86,34+sideS*18);
        spotTo(fb,Math.min(CX-3,87),34+sideS*17,'corner');
        const cm=near(free().filter(m=>isCM(m)||isDM(m)),82,34);spotTo(cm,82,34+sideS*3,'z14');
        boxRuns();
        const am=near(free().filter(m=>isCM(m)&&(m.eff.runs||3)>=3),92,34);runTo(am,92,34-sideS*2,'spot');
      } else if(hsC&&gate<W8.hs){
        T[ti].hub={idx:carrier.idx,tick};
        boxRuns();
        const sw=near(free().filter(m=>isW(m)&&sameSide(m)),98,34+sideS*25);runTo(sw,Math.min(100,offLine+5),34+sideS*25,'wingIn');
        const fb=near(free().filter(m=>isFB(m)&&sameSide(m)),CX-6,34+sideS*29);spotTo(fb,CX-6,34+sideS*29,'fbBack');
        const arc=near(free().filter(m=>isCM(m)||isDM(m)),84,34);spotTo(arc,84,34,'arc');
        const oh=near(free().filter(m=>(isCM(m)||isW(m))&&!sameSide(m)),CX,34-sideS*14);spotTo(oh,CX,34-sideS*14,'oppHS');
        const dm=near(free().filter(isDM),CX-12,34);spotTo(dm,CX-12,34,'dmBack');
      } else if(postC&&gate<W8.post){
        const bl=opponents.filter(o=>!o.isGk&&lx(ti,o.x)>=offLine-4).map(o=>ly(ti,o.y)).sort((a,b)=>a-b);
        let gY=34,gw=-9;for(let i=1;i<bl.length;i++){const w=bl[i]-bl[i-1]-Math.abs((bl[i]+bl[i-1])/2-34)*0.2;if(w>gw){gw=w;gY=(bl[i]+bl[i-1])/2;}}
        const r1=near(free().filter(m=>(isW(m)||isCM(m))&&(m.eff.runs||3)>=2.5),offLine+4,gY);runTo(r1,Math.min(101,offLine+5),gY,'gap');
        const lay=near(free().filter(m=>isCM(m)||isDM(m)),CX-7,CY);spotTo(lay,CX-7,CY+(CY<34?3:-3),'layoff');
        const fw=near(free().filter(m=>isW(m)&&!sameSide(m)),CX,34-sideS*26);spotTo(fw,CX-2,34-sideS*26,'width');
      }
      // 허브가 다른 선수(아크 등)에게 준 뒤: 원래 허브는 박스 침투(2대1) 또는 반대편 하프스페이스
      const hb=T[ti].hub;
      if(hb&&hb.idx!==carrier.idx&&tick-hb.tick<30){const h=E[hb.idx];if(h&&!assigned.has(h)&&field.includes(h)){
        if(rng.chance(clamp(0.3+0.4*h.n.offTheBall*((h.eff.runs||3)/3),0.2,0.85)))runTo(h,93,34+(ly(ti,h.y)<34?-2:2),'hubBox');else spotTo(h,CX,68-ly(ti,h.y),'hubSwitch');T[ti].hub=null;}}
    }
    const candidates=[], obsOf=new Map();   // 선수별 인지한 상대 목록(계획 1회당 한 번만 만듦)
    const space=(X,Y)=>minReach(opponents,wx(ti,X),wy(ti,Y),1);
    const add=(e,X,Y,kind,bonus=0)=>{
      if(X<3||X>102||Y<3||Y>65||crossSide(e,Y)) return;
      const a=anchor.get(e), d=Math.hypot(X-CX,Y-CY), own=reach(e,wx(ti,X),wy(ti,Y),0.15,0.5);
      // Player-specific perception: unknown opponents make space estimates less certain.
      let seenTime=4, unknown=0;
      const WXc=wx(ti,X),WYc=wy(ti,Y);
      let ob=obsOf.get(e);
      if(!ob){ob={list:[],unknown:0};for(const o of opponents){const q=perceive(e,o);if(!q){ob.unknown++;continue;}ob.list.push(q.live?o:{...o,x:q.x,y:q.y,vx:0,vy:0});}obsOf.set(e,ob);}
      unknown=ob.unknown;
      for(const observed of ob.list){
        if(reachLB(observed,WXc,WYc,1)>=seenTime)continue;
        seenTime=Math.min(seenTime,reach(observed,WXc,WYc,undefined,1));}
      const gap=seenTime-own-unknown*0.08*(1-e.n.vision), lane=laneGap(ti,CX,CY,X,Y);
      const prior=e.intent, same=prior?.kind===kind && Math.hypot(prior.X-X,prior.Y-Y)<5;
      const freedom=clamp(e.eff.freedom||3,1,5);
      let score=bonus+0.35*clamp(gap,-2,2)+0.28*clamp(lane,0,5)-0.16*own-0.035*Math.hypot(X-a.X,Y-a.Y)*(6-freedom)/3;
      score-=coreCost(e,X,Y); score+=(.55+.45*e.n.aggression)*.3*clamp(gap,-1,2)+iq(e)*.25*clamp(lane-2,-2,3);
      if(same) score+=0.8+(tick-prior.since<18?0.8:0);
      if(prior && prior.kind!==kind && tick-prior.since<12) score-=0.5;
      if(kind==='run')score+=0.25*(e.n.anticipation+e.n.decisions);
      if(inst.focus==='left'&&Y<24 || inst.focus==='right'&&Y>44 || inst.focus==='center'&&Math.abs(Y-34)<10 || inst.focus==='wide'&&Math.abs(Y-34)>20)score+=0.2;
      if(kind==='run') score+=0.2*(e.eff.runs-3)+0.4*e.n.offTheBall;
      if(kind==='support') score+=0.25*e.n.teamwork+0.45*clamp(lane-1.5,0,3)+0.4*clamp(gap, -2,2)-0.5*own-0.05*Math.abs(d-10);
      candidates.push({e,X,Y,kind,score,d});
    };
    // A run is useful only if the carrier can plausibly deliver the ball.
    if(carrier && B.owner===carrier.idx && CX>28 && !B.inHands && !B.dead){
      const pressure=nearestOpp(carrier)[1];
      for(const e of field){if(assigned.has(e)||!isRunner(e)||lx(ti,e.x)>limit+0.5)continue;
        const ex=lx(ti,e.x),ey=ly(ti,e.y); if(ex<CX-8||Math.hypot(ex-CX,ey-CY)>35)continue;
        for(const dy of [-5,0,5]){const X=Math.min(101,offLine+5),Y=clamp(ey+dy,4,64),d=Math.hypot(X-CX,Y-CY);
          if(X<ex+3||X<CX+5||d>42||laneGap(ti,CX,CY,X,Y)<1.8||space(X,Y)<0.8)continue;
          if(reach(e,wx(ti,X),wy(ti,Y),0.1,0.6)>ballT(d,true)+1.0)continue;
          if(!perceive(carrier,e)&&pressure<3)continue;
          add(e,X,Y,'run',1.1+0.2*(inst.directness-3)+(inst.runsBehind?0.5:0)+Math.min(pressure,6)*0.1);
        }
      }
      const run=candidates.filter(c=>c.kind==='run').sort((a,b)=>b.score-a.score)[0];
      if(run && run.score>1.4){
        // Start the run onside; the pass receiver takes over after the kick.
        put(run.e,Math.min(run.X,limit-0.7),run.Y,'run');
        run.e.intent.receiveX=run.X; run.e.intent.receiveY=run.Y;
      }
    }
    // ── 공 주변 오프더볼: 마크당한 선수가 상황에 맞는 움직임을 골라 마크를 떼어내고, 짝은 반대로 보완 ──
    if(carrier && B.owner===carrier.idx && !B.inHands && !B.dead && phase!=='counter'){
      const markerOf=(e,R=4.5)=>{let m=null,md=R;for(const o of opponents){if(o.isGk)continue;const q=perceive(e,o);if(!q)continue;const d=Math.hypot(q.x-e.x,q.y-e.y);if(d<md){md=d;m={o,x:q.x,y:q.y,d};}}return m;};
      const dB=e=>Math.hypot(lx(ti,e.x)-CX,ly(ti,e.y)-CY);
      let movers=0;
      // 이미 고른 움직임은 정해진 시간 동안 이어감
      for(const e of field){if(assigned.has(e)||!e.mv||e.mv.until<=tick||e.mv.carrier!==carrierId)continue;
        let X=e.mv.X,Y=e.mv.Y;if(e.mv.f2&&tick>=e.mv.f2.at){X=e.mv.f2.X;Y=e.mv.f2.Y;}
        put(e,X,Y,e.mv.kind==='spin'?'run':'support');if(e.mv.kind==='spin'){e.intent.receiveX=e.mv.rx;e.intent.receiveY=e.mv.ry;}
        if(dB(e)<26)movers++;}
      for(const e of field){const lu=e.mv?.lure;if(!lu||e.mv.until>tick)continue;
        const own=Math.hypot(e.x-lu.x,e.y-lu.y),mo=E[lu.o],mm=mo?Math.hypot(mo.x-lu.mx,mo.y-lu.my):own;
        if(own>2.5&&mm<0.4*own){e.noFollow=tick+30;offBall.noFollow=(offBall.noFollow||0)+1;} e.mv.lure=null;}
      const near=field.filter(e=>!assigned.has(e)&&dB(e)<26).sort((a,b)=>dB(a)-dB(b)).slice(0,4);
      const zone=CX>=70?2:CX>=40?1:0;
      for(const e of near){
        if(movers>=3)break; if(assigned.has(e))continue;
        const ex=lx(ti,e.x),ey=ly(ti,e.y);
        const mk=markerOf(e); if(!mk)continue;                          // 자유로운 선수는 그 자리에서 받을 준비(기존 지원·형태)
        if(laneGap(ti,CX,CY,ex,ey)>3&&mk.d>3)continue;                  // 이미 받을 수 있음
        const mX=lx(ti,mk.x),mY=ly(ti,mk.y),awX=ex-mX,awY=ey-mY,aw=Math.hypot(awX,awY)||1,tbX=CX-ex,tbY=CY-ey,tb=Math.hypot(tbX,tbY)||1;
        const opts=[];
        // 보여 주기: 마크에서 멀어지며 공 쪽으로
        for(const w of [0.35,0.65])for(const L of [5,8]){const ux=awX/aw*(1-w)+tbX/tb*w,uy=awY/aw*(1-w)+tbY/tb*w,u=Math.hypot(ux,uy)||1;opts.push({kind:'show',X:ex+ux/u*L,Y:ey+uy/u*L,b:zone===0?0.3:0.05});}
        // 붙잡고 돌아 뛰기: 마크가 붙어 있을 때 뒷공간으로
        if(mk.d<3.2&&ex>CX-12){const RX=Math.min(101,Math.max(ex+9,offLine+4)),RY=clamp(ey+(34-ey)*0.15,4,64);
          opts.push({kind:'spin',X:Math.min(RX,limit-0.7),Y:RY,rx:RX,ry:RY,b:(zone===2?0.45:zone===1?0.2:-0.4)+0.15*((e.eff.runs||3)-3)+(e.pinT&&tick-e.pinT>8?0.45:0)});}
        // 역동작: 한쪽으로 가는 척하다 반대로
        {const px=-awY/aw,py=awX/aw,sd=ey<CY?1:-1;opts.push({kind:'feint',X:ex+px*sd*3,Y:ey+py*sd*3,f2:{X:ex-px*sd*4+tbX/tb*4,Y:ey-py*sd*4+tbY/tb*4},b:0.05+0.25*e.n.agility});}
        // 블라인드 사이드: 수비가 공을 보는 동안 등 뒤로
        {const dm=Math.hypot(mX-CX,mY-CY)||1,sX=mX+(mX-CX)/dm*2.5,sY=mY+(mY-CY)/dm*2.5;if(sX<=limit)opts.push({kind:'blind',X:sX,Y:sY,b:zone>=1?0.25:-0.2});}
        // 고정하기: 수비를 붙잡아 두어 동료 공간을 만듦
        opts.push({kind:'pin',X:ex,Y:ey,b:(lineIdx(e)===2?0.1:-0.25)+0.3*(e.n.strength-0.5)});
        // 받고 돌아서기: 압박이 약하면 상대가 근처에 있어도 앞쪽·줄 사이에서 받아 돌아섬
        for(const k of [4,7])for(const dy of [0,-3,3])opts.push({kind:'front',X:ex+k,Y:ey+dy,b:-0.05});
        // 수비 쪽 접근: 상대 최종라인 두 수비수 사이 바로 앞으로 들어가 끌어냄
        {const dl=opponents.filter(o=>!o.isGk&&lx(ti,o.x)>=offLine-5).map(o=>({o,X:lx(ti,o.x),Y:ly(ti,o.y)})).sort((a,b)=>Math.hypot(a.X-ex,a.Y-ey)-Math.hypot(b.X-ex,b.Y-ey));
          if(dl.length>=2)opts.push({kind:'pull',X:(dl[0].X+dl[1].X)/2-2,Y:(dl[0].Y+dl[1].Y)/2,b:0});}
        // 옆으로 끌기: 측면 쪽으로 빠져 마크맨·수비를 옆으로 끌어냄
        opts.push({kind:'drag',X:ex+1,Y:ey+(ey<34?-8:8),b:-0.05});
        // 넓게 벌리기
        if(Math.abs(e.home.att.y-34)>14)opts.push({kind:'wide',X:ex+1,Y:e.home.att.y<34?3.5:64.5,b:0});
        // 자리 바꾸기: 마크당한 옆 동료와 엇갈림
        if(!(e.swp&&e.swp.until>tick)){const nb=field.filter(m=>m!==e&&(!assigned.has(m)||m.mv?.kind==='show'||m.mv?.kind==='pin')&&!restSet.has(m)&&!(m.swp&&m.swp.until>tick)&&Math.hypot(m.x-e.x,m.y-e.y)>4&&Math.hypot(m.x-e.x,m.y-e.y)<14).sort((a,b)=>Math.hypot(a.x-e.x,a.y-e.y)-Math.hypot(b.x-e.x,b.y-e.y))[0];
          if(nb&&markerOf(nb,7))opts.push({kind:'swap',X:lx(ti,nb.x),Y:ly(ti,nb.y),nb,b:zone===2?0.8:zone===1?0.6:0.3});}
        const scored=[],lagS=reactLag(mk.o)/10,fw=frontWill(e,mk.d),esc=escapeOf(e),nf=(e.noFollow||0)>tick;
        for(const o of opts){
          o.X=clamp(Math.min(o.X,limit-0.3),3,102);o.Y=clamp(o.Y,3,65);
          if(o.kind!=='pin'&&!leash(e,o.X,o.Y,o.kind==='swap'?20:16))continue;
          if(o.kind==='swap'&&!leash(o.nb,ex,ey,20))continue;
          const own=reach(e,wx(ti,o.X),wy(ti,o.Y),0.1,0.5),gain=clamp(space(o.X,o.Y)+lagS-own,-2,3);
          const ln=clamp(o.kind==='spin'?laneGap(ti,CX,CY,o.rx,o.ry):laneGap(ti,CX,CY,o.X,o.Y),0,5);
          const purposeful=o.kind==='swap'||o.kind==='pull'||o.kind==='drag';
          const crowd=reserved.reduce((v,r)=>v+(r.e===o.nb?0:Math.max(0,(purposeful?7:8)-Math.hypot(r.X-o.X,r.Y-o.Y))),0)*(purposeful?1:1.4);
          let still=0;if(!purposeful)for(const m of field){if(m===e||m===carrier)continue;if(Math.hypot(lx(ti,m.x)-o.X,ly(ti,m.y)-o.Y)<6&&Math.hypot(m.vx,m.vy)<1.5)still+=0.35;}   // 가만히 있는 동료에게 의도 없이 다가감
          // 전진 가치가 맨 앞: 받는 지점이 앞으로 갈수록(압박이 약할수록 더) 가산
          const fv=clamp(((o.kind==='spin'?o.rx:o.X)-ex)/8,-1,1.2)*(0.35+0.3*fw);
          const lureK=o.kind==='pull'||o.kind==='drag'?0.5*(1-fw)+(nf?0.45:0)-0.2:o.kind==='show'?(e.eff.drop>=4?0:-0.35*fw)+(nf?-0.3:0):o.kind==='front'?0.3*fw+0.2*esc-0.2:0;
          scored.push({o,s:o.b+fv+lureK+0.45*gain+0.3*ln-0.25*crowd-still-(laneN(o.Y,e)>=2&&o.kind!=='pin'&&o.kind!=='swap'?0.35:0)-(e.lastMv===o.kind?0.45:0)+(o.kind==='pin'?0:0.3*e.n.offTheBall)});
        }
        if(!scored.length)continue;
        // 점수가 비슷하면 확률로 고름(판단력이 낮을수록 덜 좋은 선택도 함)
        const temp=0.18+0.3*(1-e.n.decisions),mxs=Math.max(...scored.map(q=>q.s));let tot=0;for(const q of scored){q.w=Math.exp((q.s-mxs)/temp);tot+=q.w;}
        let r=rng.next()*tot,best=scored[0].o;for(const q of scored){r-=q.w;if(r<=0){best=q.o;break;}}
        const dur=best.kind==='spin'?30:best.kind==='feint'?18:best.kind==='pin'?12:15;
        e.mv={kind:best.kind,X:best.X,Y:best.Y,until:tick+dur,carrier:carrierId,rx:best.rx,ry:best.ry,f2:best.f2?{X:clamp(Math.min(best.f2.X,limit-0.3),3,102),Y:clamp(best.f2.Y,3,65),at:tick+6}:null};
        e.lastMv=best.kind;offBall[best.kind]=(offBall[best.kind]||0)+1;offBall[best.kind+(fw>0.6?'_약':fw<0.35?'_강':'_중')]=(offBall[best.kind+(fw>0.6?'_약':fw<0.35?'_강':'_중')]||0)+1;
        if(best.kind==='show')e.mv.lure={x:e.x,y:e.y,o:mk.o.idx,mx:mk.o.x,my:mk.o.y};
        e.pinT=best.kind==='pin'?(e.pinT&&tick-e.pinT<30?e.pinT:tick):0;
        if(best.kind==='swap'){const nb=best.nb,a1=anchor.get(e),a2=anchor.get(nb);
          e.swp={dX:a2.X-a1.X,dY:a2.Y-a1.Y,until:tick+120};nb.swp={dX:a1.X-a2.X,dY:a1.Y-a2.Y,until:tick+120};
          nb.mv={kind:'swap',X:ex,Y:ey,until:tick+15,carrier:carrierId};nb.lastMv='swap';put(nb,ex,ey,'support');ev('move',{team:ti,p:e.idx,kind:'swap'});}
        put(e,best.X,best.Y,best.kind==='spin'?'run':'support');
        if(best.kind==='spin'){e.intent.receiveX=best.rx;e.intent.receiveY=best.ry;}
        movers++;
        // 짝 보완: 침투하면 내려오고, 내려오면 올라가고, 안으로 파고들면 바깥으로, 바깥으로 빠지면 안으로
        const pr=field.filter(m=>!assigned.has(m)&&!restSet.has(m)&&Math.hypot(m.x-e.x,m.y-e.y)<16).sort((a,b)=>Math.hypot(a.x-e.x,a.y-e.y)-Math.hypot(b.x-e.x,b.y-e.y))[0];
        if(pr&&best.kind!=='swap'&&best.kind!=='pin'){const px=lx(ti,pr.x),py=ly(ti,pr.y);let X=px,Y=py,kind=null;
          if(best.kind==='spin'||best.kind==='blind'){X=Math.max(px-6,CX-14);Y=py+(CY-py)*0.2;kind='drop';}
          else if(best.kind==='show'&&best.X<ex-2){X=px+6;kind='push';}
          else if(Math.abs(best.Y-34)<Math.abs(ey-34)-3){Y=py+(py<34?-6:6);kind='outside';}
          else if(Math.abs(best.Y-34)>Math.abs(ey-34)+3){Y=py+(py<34?6:-6);kind='inside';}
          X=clamp(Math.min(X,limit-0.6),3,102);Y=clamp(Y,3,65);
          if(kind&&leash(pr,X,Y)){pr.mv={kind,X,Y,until:tick+15,carrier:carrierId};put(pr,X,Y,'support');offBall['pair_'+kind]=(offBall['pair_'+kind]||0)+1;}
        }
      }
    }
    // Support from distinct directions; no two players chase the same pocket.
    if(carrier && !B.inHands && !B.dead){
      const pressure=nearestOpp(carrier)[1], radius=clamp(11+(inst.directness-3)*1.3-(pressure<4?2:0),7,15);
      // 지원 후보 지점(공 둘레 24곳)과 패스 길 열림은 선수와 무관하므로 한 번만 계산(속도 최적화)
      const ring=[];
      for(const r of [radius-2,radius+3])for(let k=0;k<12;k++){const th=k*Math.PI/6,X=Math.min(limit,CX+Math.cos(th)*r),Y=CY+Math.sin(th)*r;
        if(Math.hypot(X-CX,Y-CY)<5||laneGap(ti,CX,CY,X,Y)<2.0)continue; ring.push([X,Y,th]);}
      for(const e of field){if(assigned.has(e))continue;
        const a=anchor.get(e); if(Math.hypot(a.X-CX,a.Y-CY)>34)continue;
        for(const [X,Y,th] of ring) add(e,X,Y,'support',1.4+(pressure<4?0.5:0)+0.15*Math.cos(th));
      }
      const supports=[];
      // Count already available passing angles before calling more players.
      for(const r of reserved){const X=lx(ti,r.e.x),Y=ly(ti,r.e.y),d=Math.hypot(X-CX,Y-CY);if(d>=5&&d<=radius+4&&laneGap(ti,CX,CY,X,Y)>2.5&&space(X,Y)>1.0)supports.push(Math.atan2(Y-CY,X-CX));}
      for(const e of field){if(assigned.has(e))continue;const X=lx(ti,e.x),Y=ly(ti,e.y),d=Math.hypot(X-CX,Y-CY),a=anchor.get(e);
        if(d<5||d>radius+3||X>limit||laneGap(ti,CX,CY,X,Y)<2.5||space(X,Y)<1.1||Math.hypot(a.X-X,a.Y-Y)>9)continue;
        const ang=Math.atan2(Y-CY,X-CX);if(supports.some(q=>Math.abs(Math.atan2(Math.sin(q-ang),Math.cos(q-ang)))<1))continue;
        if(supports.length>=(pressure<4?4:3))break;
        if(laneN(Y,e)>=2)continue;
        put(e,X,Y,'support');supports.push(ang);
      }
      for(const c of candidates.filter(c=>c.kind==='support').sort((a,b)=>b.score-a.score)){
        if(supports.length>=(pressure<4?4:3))break;
        if(assigned.has(c.e)||c.score<0.25||reserved.some(r=>Math.hypot(r.X-c.X,r.Y-c.Y)<7)||laneN(c.Y,c.e)>=2)continue;
        const ang=Math.atan2(c.Y-CY,c.X-CX);
        if(supports.some(a=>Math.abs(Math.atan2(Math.sin(a-ang),Math.cos(a-ang)))<1.0))continue;
        put(c.e,c.X,c.Y,'support'); supports.push(ang);
      }
    }
    // Remaining players hold the formation, or choose a nearby better pocket.
    for(const e of field){if(assigned.has(e))continue;
      const a=anchor.get(e),c=core.get(e),R=3+clamp(e.eff.freedom||3,1,5)+3*e.n.offTheBall;
      if(c&&CX>55)a.Y=c.Y;
      const spots=[[a.X,a.Y]];
      for(let k=0;k<6;k++)spots.push([a.X+R*Math.cos(k*Math.PI/3),a.Y+R*Math.sin(k*Math.PI/3)]);
      for(const dy of [-9,9]){const y=a.Y+dy;if(y>3&&y<65&&!crossSide(e,y))spots.push([a.X,y]);}
      if(iq(e)>.45&&CX>40)for(const [m,z] of core){if(m===e||m===carrier)continue;const x=Math.min(limit,z.X),y=z.Y;if(Math.hypot(x-a.X,y-a.Y)>22||reserved.some(r=>Math.hypot(r.X-x,r.Y-y)<8))continue;if(reach(e,wx(ti,x),wy(ti,y),.1)+1<reach(m,wx(ti,x),wy(ti,y),.1))spots.push([x,y]);}
      if(e.intent?.kind==='shape')spots.push([e.intent.X,e.intent.Y]);
      let best=null;
      for(const [x,y] of spots){const X=clamp(Math.min(x,limit),3,102),Y=clamp(y,3,65);
        const crowd=reserved.reduce((v,r)=>v+Math.max(0,8-Math.hypot(r.X-X,r.Y-Y)),0)+(laneN(Y,e)>=2?1.5:0);
        const sc=0.4*Math.min(space(X,Y),3)+0.25*Math.min(laneGap(ti,CX,CY,X,Y),5)-0.13*Math.hypot(X-a.X,Y-a.Y)-0.4*crowd-0.12*reach(e,wx(ti,X),wy(ti,Y),0.1)+(e.intent?.kind==='shape'&&Math.hypot(e.intent.X-X,e.intent.Y-Y)<3?0.6:0);
        const score=sc-coreCost(e,X,Y)+(c&&CX>55&&!occupied(e)?2.2*iq(e)*Math.max(0,1-Math.abs(Y-c.Y)/radiusCore):0)+.2*e.n.offTheBall*clamp(space(X,Y)-reach(e,wx(ti,X),wy(ti,Y),.1),-2,2);
        if(!best||score>best.sc)best={X,Y,sc:score};
      }
      put(e,best.X,best.Y,'shape');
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
      const stop = B.z > 0.5 ? Math.min(s * (B.vz / G * 2 + 0.3), 40) : groundStop(s);
      const px = clamp(B.x + (s ? B.vx / s : 0) * stop * 0.7, 0, L), py = clamp(B.y + (s ? B.vy / s : 0) * stop * 0.7, 0, W);
      const ranked = [0, 1].map(ti => teamOf(ti).filter(e => !(e.isGk && lx(ti, px) > 18)).map(e => ({ e, t: reach(e, px, py, prio(e) ? 0 : undefined, P.legR) - (prio(e) ? P.chaseBonus : 0) })).sort((a, b) => a.t - b.t));
      for (const ti of [0, 1]) {
        const r = ranked[ti], oppT = ranked[1 - ti][0]?.t ?? 9;
        let pick = r[0];
        // 수비라인 앞에 떨어진 공: 상대보다 0.4초 이상 확실히 먼저 닿지 않으면 수비라인은 나가지 않고 미드가 처리
        if (pick && !prio(pick.e) && lineIdx(pick.e) === 0 && T[ti].lineX != null && lx(ti, px) > T[ti].lineX + 3 && oppT - pick.t < 0.4) pick = r.find(q => lineIdx(q.e) >= 1 || q.e.isGk) || pick;
        chase[ti] = pick ? { e: pick.e, x: px, y: py } : null;
        chaseNow[ti] = pick ? pick.e : null;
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
        const zone = pl === 'high' ? 105 : pl === 'mid' ? 69 : 52.5;   // 압박 시작: 높음 상대 박스부터, 중간 상대 아크~하프라인 중간, 낮음 하프라인
        const counter = inst.onLoss === 'counterpress' && tick - T[ti].possSince < 50;
        if (BX < zone || counter) {
          const gsx = wx(ti, Math.max(0, BX - 2));
          const cand = team.filter(e => !e.isGk && (counter || lx(ti, e.x) < BX + 3) && (lineIdx(e) >= 1 || BX < 24)).map(e => ({ e, d: Math.hypot(e.x - gsx, e.y - byw), t: reach(e, gsx, byw) })).sort((a, b) => a.t - b.t);
          const inten = inst.pressIntensity;
          const r = 9 + inten * 3 + (counter ? 8 : 0);
          if (cand[0] && cand[0].d < r + cand[0].e.eff.press * 2) pressers.push(cand[0].e);
          if (cand[1] && ((inten >= 4 || counter) && cand[1].e.eff.press >= 3 || BX < 32) && cand[1].d < r) pressers.push(cand[1].e);
          // Third player remains in cover.
        }
      }
      const offLine = secondLast(opp, ti);
      // 국면 전환
      for (const e of team) {
        if (e.idx === B.owner) continue;
        const want = pt === ti ? 'att' : 'def';
        const confirm = want === 'def' ? 3 : e.eff.attack >= 3 ? 5 : 10;
        if (e.phase !== want && tick - T[ti].possSince >= confirm + Math.round(3 * (1.5 - e.n.anticipation) * 2)) e.phase = want;
        if (want === 'att' && T[ti].transRun && T[ti].transPoss === T[ti].possSince && T[ti].transRun.has(e.idx)) e.phase = 'att';   // 전환 질주 선수는 바로 공격 국면
        e.rush = false;
      }
      // ── 팀 국면: 빌드업 / 전진 / 공격 정착 / 역습 ──
      const tp = T[ti];
      if (pt === ti) {
        let oppAhead = 0; for (const o of teamOf(opp)) if (!o.isGk && lx(ti, o.x) > BX) oppAhead++;
        if (tick - tp.possSince < 15 && BX > 30 && oppAhead <= 5) tp.counterUntil = tick + 90;
        // 공격 전환: 공을 되찾는 순간 역할에 따라 1~3명이 앞 공간으로 4~6초 전력 질주(수비 가담했던 윙어·공격수·공격형 미드)
        if (tp.transPoss !== tp.possSince) { tp.transPoss = tp.possSince; tp.transRun = new Set();
          if (BX < 70) { const k = (tp.inst.onWin === 'counter' ? 3 : 2) + (oppAhead <= 4 ? 1 : 0);
            const cand = team.filter(m => !m.isGk && m.idx !== B.owner && (['W', 'WM', 'ST', 'AM'].includes(m.roleGroup) || (m.roleGroup === 'CM' && m.eff.attack >= 4)) && m.eff.defend < 4.5)
              .sort((a, b) => (b.eff.attack + b.n.offTheBall + (b.roleGroup === 'ST' || b.roleGroup === 'W' ? 0.5 : 0)) - (a.eff.attack + a.n.offTheBall + (a.roleGroup === 'ST' || a.roleGroup === 'W' ? 0.5 : 0))).slice(0, Math.min(3, k));
            for (const m of cand) tp.transRun.add(m.idx); offBall.transRun = (offBall.transRun || 0) + cand.length; } }
        if (oppAhead >= 8) tp.counterUntil = 0;
        tp.phase = (tp.counterUntil || 0) > tick ? 'counter' : BX < 38 ? 'build' : BX < 68 ? 'prog' : 'settle';
      } else tp.phase = 'def';
      // 상대 수비 줄·미드필드 줄 사이(포켓) 높이
      let pocketX = null;
      if (pt === ti) {
        const xs = teamOf(opp).filter(o => !o.isGk).map(o => lx(ti, o.x)).sort((a, b) => b - a);
        const defL = (xs[0] + xs[1] + xs[2] + xs[3]) / 4, midL = (xs[4] + xs[5] + xs[6] + xs[7]) / 4;
        if (defL - midL > 6) pocketX = (defL + midL) / 2;
        tp.oppMidL = midL; tp.oppDefL = defL;
      }
      // ── 기준점(앵커) ──
      const anchor = new Map();
      // 빌드업 형태: 기본 포메이션의 줄 구조를 유지하되 앞뒤 길이를 약 38m로 압축해 공과 함께 이동
      const dxs = team.filter(m => !m.isGk).map(m => m.home.def.x), dMin = Math.min(...dxs), dMax = Math.max(...dxs);
      const bxs = team.filter(m => !m.isGk).map(m => m.home.base.x), baseMin = Math.min(...bxs), cmp = Math.min(1, 38 / Math.max(20, Math.max(...bxs) - baseMin));
      // 빌드업에서 내려와 받는 미드필더 1명: 내려오기 성향이 가장 크거나 가장 깊은 미드필더
      const dropper = pt === ti ? team.filter(m => !m.isGk && lineIdx(m) === 1).sort((a, b) => (b.eff.drop || 3) - (a.eff.drop || 3) || a.home.base.x - b.home.base.x)[0] : null;
      for (const e of team) {
        const h = e.home; let X, Y;
        if (e.isGk) continue;
        if (e.phase === 'att') {
          // 빌드업(기본 배치) → 전진 → 공격 정착(공격 시 형태)으로 공 위치에 따라 이어서 변함, 블록 전체가 공을 따라 올라감
          const BXa = Math.max(BX, Math.min(BXp, BX + 15));   // 공이 앞으로 가는 중이면 미리 올라감
          // 빌드업(공 38m 이하) → 전진 → 파이널 서드(72m) 공격 시 형태
          const f = clamp((BXa - 38) / 34, 0, 1);
          const backX = clamp(BXa - 6, 16, 48);
          const bx = backX + (h.base.x - baseMin) * cmp, by = h.base.y + (h.base.y - 34) * 0.18;
          let bxR = bx;
          // 중앙 미드필더(내려오는 1명 제외)는 압축하지 않고 상대 미드필드 줄 높이·포켓에서 전방 연결을 준비
          if (lineIdx(e) === 1 && e !== dropper && tp.oppMidL) bxR = Math.max(bx, Math.min(tp.oppMidL - 1 + (e.eff.attack - 3) * 2, (tp.oppDefL || 100) - 5));
          // 풀백·윙백은 빌드업부터 센터백보다 10~15m 높은 측면
          if (e.roleGroup === 'FB' || e.roleGroup === 'WB') bxR = Math.max(bx, backX + 10 + (e.eff.attack - 3) * 2.5);
          X = bxR + (h.att.x - bxR) * f + clamp((BXa - 75) * 0.35, -8, 9) * f + (lineAdj - 3) * 2 + (sh.attack || 0) * 3;
          Y = by + (h.att.y - by) * f + (BY - 34) * 0.18;
          var Y0 = by + (h.att.y - by) * f;
          if (h.att.x > 70 && BXa > 72 && h.att.lane !== 'H') X += clamp((BXa - 72) * 0.5, 0, 10);   // 공이 박스 쪽으로 가면 앞선은 박스 안까지
          // 하프스페이스 담당은 상대 두 줄 사이(포켓)에서 받을 준비
          if (h.att.lane === 'H' && pocketX && f > 0.4 && tp.phase !== 'counter') X = X + (Math.max(pocketX, BX - 4) - X) * Math.min(1, (f - 0.4) * 2.5);
          if (tick - tp.possSince < 30 && tp.phase !== 'counter' && e.eff.attack >= 3 && (lineIdx(e) >= 1 || ((e.roleGroup === 'FB' || e.roleGroup === 'WB') && e.eff.attack >= 3.5))) X = Math.max(X, Math.min(BX + (lineIdx(e) === 2 ? 14 : 8), 100));
          if (tp.transRun && tp.transRun.has(e.idx) && tick - tp.possSince < 40 + 20 * e.n.workRate) { X = Math.max(X, Math.min(BX + 25, 100)); e.phase = 'att'; e.transUntil = tick + 3; }
          if (tp.phase === 'counter' && (lineIdx(e) === 2 || (lineIdx(e) === 1 && e.eff.attack >= 3) || ((e.roleGroup === 'FB' || e.roleGroup === 'WB') && e.eff.attack >= 3.5))) X = Math.max(X, Math.min(BX + (lineIdx(e) === 2 ? 16 : 10), 100));
          if (e.eff.drop >= 4 && BX < 65) { X -= (e.eff.drop - 3) * 4; Y += (BY - Y) * 0.15; }
          var dY = Y - (Y0 + (BY - 34) * 0.18);
          if (e.eff.overlap === 'over' && BX > 50 && Math.abs(BY - h.att.y) < 20) X += 4;
        } else {
          // 블록 높이: 최전방을 압박 시작선(높음 88·중간 69·낮음 52m)에, 수비라인은 그 30m(낮음 36m) 아래, 미드필드 줄은 그 사이
          // 공이 그 선보다 우리 골문 쪽으로 들어오면 블록 전체가 공 뒤로 물러남
          const pl = inst.pressLine, bxl = Math.min(BX, BXp);
          const F = (pl === 'high' ? 88 : pl === 'mid' ? 69 : 52) + (lineAdj - 3) * 2, Lm = pl === 'low' ? 36 : 30;
          const frontX = clamp(Math.min(F, bxl + 8), 22, 92), backX = clamp(Math.min(frontX - Lm, Math.max(bxl - 6, 6)), 6, 62);
          X = backX + (h.def.x - dMin) / Math.max(1, dMax - dMin) * (frontX - backX);
          Y = 34 + (h.def.y - 34) * 0.9 + (BY - 34) * 0.27;
          Y = 34 + (Y - 34) * (inst.funnel === 'center' ? 1.05 : 0.95);
          X = Math.min(X, BX + (h.base.x > 60 ? 18 : 6));
          var Y0 = 34 + (h.def.y - 34) * 0.9 * (inst.funnel === 'center' ? 1.05 : 0.95), dY = 0;
        }
        anchor.set(e, { X: clamp(X, 6, 100), Y: clamp(Y, 3, 65), Y0, dY });
      }
      // ── 움직이는 팀 블록: 포메이션 모양(공 이동 전 Y)을 블록 폭에 맞춰 늘이거나 줄이고, 블록 전체를 공 쪽으로 평행 이동 ──
      // 블록 폭: 공격 폭 지시 1~5 → 41~49m, 수비 폭 지시 1~5 → 36~44m(5백 +2m), 좌우 이동 비율 수비 0.6·공격 0.45
      {
        const ys = [...anchor.values()].map(a => a.Y0), mnY = Math.min(...ys), mxY = Math.max(...ys), midY = (mnY + mxY) / 2, span = Math.max(10, mxY - mnY);
        const five = team.filter(m => !m.isGk && lineIdx(m) === 0).length >= 5;
        const Wb = pt === ti ? 45 + clamp((inst.attWidth ?? 3) - 3, -2, 2) * 2 : 40 + clamp((inst.defWidth ?? 3) - 3, -2, 2) * 2 + (five ? 2 : 0);   // 공격 41~49m(3단계 45m), 수비 36~44m(3단계 40m, 5백 +2m)
        const Yc = clamp(34 + (BY - 34) * (pt === ti ? 0.45 : 0.6), 2 + Wb / 2, 66 - Wb / 2);
        for (const [, a] of anchor) a.Y = clamp(Yc + (a.Y0 - midY) * Wb / span + (a.dY || 0), 3, 65);
        T[ti].blockW = Wb; T[ti].blockC = Yc;
      }
      // ── 골키퍼가 공을 가졌을 때: 넓은 U자(센터백은 박스 모서리 바깥으로 벌리고, 풀백·윙백은 높고 넓게, 미드 1명이 가운데로 내려옴) ──
      if (pt === ti && B.owner >= 0 && E[B.owner].isGk && E[B.owner].ti === ti) {
        const backs = team.filter(m => !m.isGk && lineIdx(m) === 0 && m.roleGroup !== 'WB').sort((a, b) => a.home.base.y - b.home.base.y);
        const cbs = backs.filter(m => m.roleGroup === 'CB'), fbs = backs.filter(m => m.roleGroup === 'FB');
        const halfback = team.find(m => /하프백/.test(m.roleName));
        const set = (m, X, Y) => { const a = anchor.get(m); if (a) { a.X = X; a.Y = Y; a.gkU = true; } };
        if (cbs.length === 2) { const w = halfback ? 24 : 19; set(cbs[0], 11, 34 - w); set(cbs[1], 11, 34 + w); }
        else if (cbs.length >= 3) { set(cbs[0], 11, 34 - 22); set(cbs[cbs.length - 1], 11, 34 + 22); for (const m of cbs.slice(1, -1)) set(m, 8, 34); }
        for (const m of fbs) set(m, 27, m.home.base.y < 34 ? 5 : 63);
        for (const m of team.filter(m => m.roleGroup === 'WB')) set(m, 40, m.home.base.y < 34 ? 4 : 64);
        if (halfback) set(halfback, 12, 34); else if (dropper) set(dropper, cbs.length >= 3 ? 24 : 20, 34);
        offBall.gkU = (offBall.gkU || 0) + 1;
      }
      // 지공 자리 바꾸기: 공격 정착 중 앞선 두 명이 일정 시간 서로 자리를 맞바꿈 (윙어↔하프스페이스, 스트라이커 내려오기)
      if (pt === ti && tp.phase === 'settle' && tp.legacyRotation === true) {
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
      // 교차로 자리를 바꾼 두 선수는 한동안 바뀐 자리를 기준 위치로 씀
      if (pt === ti) { for (const m of team) if (m.swp && m.swp.until > tick && anchor.has(m)) { const a = anchor.get(m); a.X = clamp(a.X + m.swp.dX, 6, 100); a.Y = clamp(a.Y + m.swp.dY, 3, 65); } }
      else for (const m of team) { m.swp = null; m.mv = null; }
      if (pt === ti) for (const m of team) m.mk = null;
      {
        // ── 공 쪽으로 좁히기: 공이 측면에 있으면 반대편 끝 선수가 공 쪽 터치라인에서 약 45m(수비 시 40m) 안쪽 ──
        const toT = y => BY < 34 ? y : 68 - y, fromT = t => BY < 34 ? t : 68 - t;
        if (pt !== ti) {
          // 수비: 같은 줄 옆 선수 간격 15m 이내(공 쪽부터 맞춤), 최전방~최후방 30m(라인 낮음 38m)
          for (const li of [0, 1, 2]) {
            const ln = [...anchor].filter(([m]) => lineIdx(m) === li).map(([, a]) => a).sort((a, b) => toT(a.Y) - toT(b.Y));
            for (let i = 1; i < ln.length; i++) { const t0 = toT(ln[i - 1].Y), t1 = toT(ln[i].Y); if (t1 - t0 > 15) ln[i].Y = clamp(fromT(t0 + 15), 3, 65); }
          }
          const xs = [...anchor.values()].map(a => a.X), back = Math.min(...xs), front = Math.max(...xs);
          const Lmax = inst.pressLine === 'low' || lineAdj <= 2 ? 38 : 30;
          if (front - back > Lmax) for (const [, a] of anchor) a.X = back + (a.X - back) * Lmax / (front - back);
        } else {
          // 공격: 포지셔널 규칙 — 세로 5레인 중 같은 레인 최대 2명(공 가진 선수 포함), 넘치면 원래 있던 선수가 옆 레인으로
          const laneOf = y => clamp(Math.floor(y / 13.6), 0, 4);
          const car = B.owner >= 0 && E[B.owner].ti === ti ? E[B.owner] : null, carL = car ? laneOf(ly(ti, car.y)) : -1;
          for (let pass = 0; pass < 2; pass++) {
            const cnt = [0, 0, 0, 0, 0]; if (carL >= 0) cnt[carL]++;
            for (const [m, a] of anchor) if (lineIdx(m) >= 1) cnt[laneOf(a.Y)]++;   // 수비라인(휴식 수비)은 제외
            for (let L = 0; L < 5; L++) {
              if (cnt[L] <= 2) continue;
              const occ = [...anchor].filter(([m, a]) => lineIdx(m) >= 1 && laneOf(a.Y) === L).map(q => [q[0], q[1], q[0].swp?.until > tick ? 0 : Math.abs(laneOf(q[0].home.att.y) - L)]).sort((p1, p2) => p2[2] - p1[2]);   // 뒤에서 꺼내는 쪽 = 원래 그 레인 선수
              while (cnt[L] > 2 && occ.length) {
                const [m, a] = occ.pop();
                const cands = [L - 1, L + 1].filter(q => q >= 0 && q <= 4 && cnt[q] < 2 && !(Math.abs(m.home.att.y - 34) > 16 && (q * 13.6 + 6.8 - 34) * (m.home.att.y - 34) < -40));
                if (!cands.length) continue;
                const q = cands.sort((q1, q2) => Math.abs(q1 * 13.6 + 6.8 - a.Y) - Math.abs(q2 * 13.6 + 6.8 - a.Y))[0];
                a.Y = q < L ? q * 13.6 + 11.6 : q * 13.6 + 2; cnt[L]--; cnt[q]++;
              }
            }
          }
        }
      }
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
        const rear=teamOf(opp).filter(o=>!o.isGk && lx(ti,o.x)>Math.max(52.5,BX+18));
        const keep=clamp(rear.length-1,0,3);
        const outlets=field.filter(e=>!pressers.includes(e)&&lineIdx(e)>=1).sort((a,b)=>(b.home.base.x-a.home.base.x)+2*(a.eff.defend-b.eff.defend)).slice(0,keep);
        for(const e of outlets){const a=anchor.get(e);target.set(e,{X:clamp(Math.max(BX+18,Math.min(e.home.base.x,Math.min(...rear.map(o=>lx(ti,o.x)))-4)),25,90),Y:e.home.base.y});}
        const free = field.filter(e => !pressers.includes(e)&&!outlets.includes(e));
        const slots = field.filter(e=>!outlets.includes(e)).map(e => {
          const a = anchor.get(e);
          const imp = 100 - Math.hypot(a.X - BX, a.Y - BY) * 0.8 - Math.max(0, a.X - BX) * 0.6 - (a.X < 30 ? -12 : 0);
          return { owner: e, X: a.X, Y: a.Y, imp, line: lineIdx(e) };
        }).sort((a, b) => b.imp - a.imp).slice(0, free.length);
        if (free.length) {
          const cost = free.map(p => slots.map(sl => Math.hypot(lx(ti, p.x) - sl.X, ly(ti, p.y) - sl.Y) * 0.9 + Math.abs(lineIdx(p) - sl.line) * 9 + (sl.owner === p ? -5 : 0) + (p.eff.defend <= 2 && sl.line < lineIdx(p) ? 10 : 0)));
          const asg = hungarian(cost);
          free.forEach((p, k) => { const sl = slots[asg[k]]; target.set(p, { X: sl.X, Y: sl.Y, cover: sl.owner !== p }); });
        }
        // Allocate dangerous receivers to distinct defenders, balancing lane denial and shape.
        const threats=teamOf(opp).filter(o=>!o.isGk&&o.idx!==B.owner).map(o=>{
          const X=lx(ti,o.x+o.vx*.5),Y=ly(ti,o.y+o.vy*.5),dist=Math.hypot(X-BX,Y-BY);
          return {o,X,Y,weight:clamp((BX-X+15)/30,0,1)*1.5+1.3*(1-X/105)+.6*(1-Math.abs(Y-34)/34)-dist/65};
        }).filter(q=>q.X<BX+10&&q.X<75).sort((a,b)=>b.weight-a.weight);
        const used=new Set();
        for(const q of threats){
          let best=null;
          for(const e of free){if(used.has(e))continue;const t=target.get(e);if(!t)continue;
            const iq=(e.n.positioning+e.n.decisions+e.n.anticipation+e.n.teamwork)/4;
            // 수비는 상대가 움직인 걸 보고 반응: 반응 지연만큼 이전 위치를 기준으로 섬
            const [qx,qy]=lagPos(q.o,reactLag(e)),X=clamp(lx(ti,qx)-1.8,3,100),Y=ly(ti,qy);
            const delta=Math.hypot(t.X-X,t.Y-Y);if(delta>12+9*iq)continue;
            const score=q.weight*3-delta*.16-reach(e,wx(ti,X),wy(ti,Y))*.45;
            if(!best||score>best.score)best={e,t,X,Y,score,iq};
          }
          if(!best||best.score<.2)continue;
          let {e,t,X,Y,iq}=best;used.add(e);
          // 맡던 선수 대신 다른 선수(교차·침투)가 위협이 되면, 알아채기까지는 원래 선수를 계속 따라가고 늦게 알아채면 잠깐 멈칫함
          const old=e.mk&&E[e.mk.o];
          if(old&&e.mk.o!==q.o.idx&&Math.hypot(old.x-e.x,old.y-e.y)<14){
            if(e.mk.pend!==q.o.idx){e.mk.pend=q.o.idx;e.mk.at=tick+recogLag(e);}
            if(tick<e.mk.at){const [ox,oy]=lagPos(old,reactLag(e));X=clamp(lx(ti,ox)-1.8,3,100);Y=ly(ti,oy);}
            else{e.mk={o:q.o.idx,since:tick};offBall.markSwitch=(offBall.markSwitch||0)+1;
              const r=0.4*e.n.anticipation+0.35*e.n.decisions+0.25*e.n.positioning;
              const nw=q.o,run=Math.hypot(nw.vx,nw.vy)>3.5&&Math.hypot(nw.x-e.x,nw.y-e.y)<12;
              if(run&&rng.chance(clamp((1-r)*1.6,0,0.8))){e.hesUntil=tick+Math.round(3+4*(1-r)+rng.next()*2);offBall.hesitate=(offBall.hesitate||0)+1;}}
          } else if(!old||e.mk.o!==q.o.idx) e.mk={o:q.o.idx,since:tick};
          const f=clamp(.12+.10*iq,0,.25),mx=X+(BX-X)*f,my=Y+(BY-Y)*f;
          const k=clamp(.45+.35*iq+(inst.marking==='man'?.12:0),0,.95);
          t.X+=(mx-t.X)*k;t.Y+=(my-t.Y)*k;
        }
        // Maintain separation in remaining cover positions rather than converging on the ball.
        for(const e of free){const t=target.get(e);if(!t)continue;for(const m of free){if(m===e)continue;const u=target.get(m);if(!u)continue;const dx=t.X-u.X,dy=t.Y-u.Y,d=Math.hypot(dx,dy);if(d>0.1&&d<5){t.X+=dx/d*(5-d)*.25;t.Y+=dy/d*(5-d)*.25;}}t.X=clamp(t.X,3,102);t.Y=clamp(t.Y,3,65);}
        // ── 대인 압박: 상대가 압박 시작선 안에서 공을 가지면 각자 마크맨을 정함(높음 전원·중간 미드필드부터, 낮음은 지역) ──
        {
          const pl=inst.pressLine, pzone=pl==='high'?105:pl==='mid'?69:52.5;
          const own=B.owner>=0?E[B.owner]:(B.pass&&B.owner<0?E[B.pass.from]:null);
          // 압박 시작선 안(engaged)이면 압박 밀착, 밖이거나 낮음이면 '견제'(공 근처 5m 안, 먼 쪽 5~8m, 자기 구역 밖으로는 안 따라감)
          const engaged=pl!=='low'&&BX<pzone;
          if(own&&own.ti===opp&&!B.dead){
            const oppF=teamOf(opp).filter(o=>!o.isGk&&o!==own);
            const rank=[...teamOf(opp).filter(o=>!o.isGk)].sort((a,b)=>lx(ti,b.x)-lx(ti,a.x));
            const oLine=o=>{const r=rank.indexOf(o);return r<4?2:r<7?1:0;};
            let mk=field.filter(e=>!pressers.includes(e)&&(lineIdx(e)>=1||(engaged&&pl==='high'&&(e.roleGroup==='FB'||e.roleGroup==='WB'))));   // 수비라인은 지역 수비(위험 선수 골문 쪽 커버) 유지, 높은 대인 압박일 때만 마크
            if(engaged&&pl==='high'&&inst.pressIntensity<5){const sp=mk.filter(e=>lineIdx(e)===0).sort((a,b)=>Math.abs(anchor.get(a).Y-34)-Math.abs(anchor.get(b).Y-34))[0];if(sp)mk=mk.filter(e=>e!==sp);}   // 최후방 1명은 커버
            if(mk.length&&oppF.length){
              const n=Math.max(mk.length,oppF.length),cost=[];
              for(let i=0;i<n;i++){const row=[];for(let j=0;j<n;j++){const e=mk[i],o=oppF[j];
                if(!e)row.push(0);else if(!o)row.push(60);
                else{const a=anchor.get(e),OX=lx(ti,o.x),OY=ly(ti,o.y);row.push(Math.hypot(a.X-OX,a.Y-OY)+Math.abs(lineIdx(e)-oLine(o))*10+Math.hypot(OX-BX,OY-BY)*0.25);}}cost.push(row);}
              const asg=hungarian(cost);
              const taken=new Set();
              const tact=(pl==='high'?1:pl==='mid'?0.6:0.3)*(0.6+0.1*(inst.pressIntensity??3))+(inst.onLoss==='counterpress'&&tick-T[opp].possSince<30?0.3:0);
              const depth=clamp((BX-20)/60,0.15,1);
              const willOf=e=>clamp(tact*depth*(lineIdx(e)===2?1:lineIdx(e)===1?0.6:0.25),0,1.3);   // 벗어나려는 의지: 전술 × 공이 우리 골문에서 먼 정도 × 줄
              const markPos=(e,o,tight)=>{const [ox,oy]=lagPos(o,reactLag(e)),OX=lx(ti,ox),OY=ly(ti,oy);
                const dB=Math.hypot(OX-BX,OY-BY),k=clamp((dB-20)/15,0,1);
                const off=tight?(1.5+k*7)*(1.25-0.5*e.n.marking):(dB<25?3.5:3.5+clamp((dB-25)/15,0,1)*4.5)*(1.2-0.4*e.n.marking);
                const gx=-OX,gy=34-OY,gl=Math.hypot(gx,gy)||1,bx2=BX-OX,by2=BY-OY,bl=Math.hypot(bx2,by2)||1,w=0.35+0.4*k;
                const ux=gx/gl*(1-w)+bx2/bl*w,uy=gy/gl*(1-w)+by2/bl*w,ul=Math.hypot(ux,uy)||1;
                let X=OX+ux/ul*off,Y=OY+uy/ul*off;
                if(!tight){const a=anchor.get(e);if(lineIdx(e)===0){X=Math.min(a.X,OX-1);Y=a.Y+clamp(Y-a.Y,-4,4);}   // 수비라인은 라인 높이를 지키고 옆으로 4m 안에서만 마크 쪽으로
                  else{const R=5+18*willOf(e),dd=Math.hypot(X-a.X,Y-a.Y);if(dd>R){X=a.X+(X-a.X)*R/dd;Y=a.Y+(Y-a.Y)*R/dd;}}}
                return {X:clamp(X,3,102),Y:clamp(Y,3,65),dB};};
              for(let i=0;i<mk.length;i++){const e=mk[i];let o=oppF[asg[i]];if(!o||cost[i][asg[i]]>50)continue;
                const tight=engaged&&(pl==='high'||lineIdx(e)>=1);taken.add(o);
                // 마크맨이 바뀌면 알아채기까지는 원래 선수를 따라감
                const old=e.mk&&E[e.mk.o];
                if(old&&e.mk.o!==o.idx&&old.ti===opp&&Math.hypot(old.x-e.x,old.y-e.y)<14){if(e.mk.pend!==o.idx){e.mk.pend=o.idx;e.mk.at=tick+recogLag(e);}if(tick<e.mk.at)o=old;else e.mk={o:o.idx,since:tick};}
                else if(!old||e.mk.o!==o.idx)e.mk={o:o.idx,since:tick};
                // 공 근처는 1~2m 바짝(압박)·5m 안(견제), 먼 쪽은 여유를 두고 공 쪽으로 치우침
                const mp=markPos(e,o,tight);target.set(e,{X:mp.X,Y:mp.Y});
                e.tightMark=tight&&mp.dB<22?tick+3:0; e.checkUntil=!tight&&mp.dB<30?tick+3:0;
                // 마크맨에게 패스가 가는 중이면 받는 지점으로 달려들어 받는 순간 압박
                if(tight&&B.owner<0&&B.pass&&B.pass.to===o.idx){const PX=lx(ti,B.pass.tx),PY=ly(ti,B.pass.ty);if(Math.hypot(PX-lx(ti,e.x),PY-ly(ti,e.y))<14){const gd=Math.hypot(PX,PY-34)||1;target.set(e,{X:PX-PX/gd*1.2,Y:PY-(PY-34)/gd*1.2});e.jumpUntil=tick+6;offBall.jump=(offBall.jump||0)+1;}}
              }
              // 공 주변 20m 안에 마크 없는 상대가 있으면 가장 가까운 남는 수비가 맡음
              const usedM=new Set(mk.filter((e,i)=>oppF[asg[i]]&&cost[i][asg[i]]<=50&&taken.has(oppF[asg[i]])));
              for(const o of oppF){if(taken.has(o))continue;const OX=lx(ti,o.x),OY=ly(ti,o.y);if(Math.hypot(OX-BX,OY-BY)>20)continue;
                const lineX=Math.min(...field.filter(m=>lineIdx(m)===0).map(m=>anchor.get(m).X));
                const e=field.filter(m=>!pressers.includes(m)&&!usedM.has(m)&&lineIdx(m)>=1).sort((a,b)=>Math.hypot(lx(ti,a.x)-OX,ly(ti,a.y)-OY)-Math.hypot(lx(ti,b.x)-OX,ly(ti,b.y)-OY))[0];
                if(!e||Math.hypot(lx(ti,e.x)-OX,ly(ti,e.y)-OY)>22)continue;
                usedM.add(e);taken.add(o);const mp=markPos(e,o,engaged);target.set(e,{X:mp.X,Y:mp.Y});offBall.cover20=(offBall.cover20||0)+1;}
            }
          }
        }
        // ── 슈팅 위협: 공 가진 상대가 우리 박스 근처에서 골문을 보면, 알아챈 가까운 1~2명이 슈팅 경로로 빠르게 들어가 각을 좁히고 막음 ──
        {
          const car=B.owner>=0&&E[B.owner].ti===opp?E[B.owner]:null;
          if(car&&!B.dead){const CXl=lx(ti,car.x),CYl=ly(ti,car.y);
            if(CXl<27&&Math.abs(CYl-34)<22&&car.fx*T[opp].dir>0.2){
              const bl=field.filter(m=>tick-(car.gotT??0)>=reactLag(m)).sort((a,b)=>Math.hypot(a.x-car.x,a.y-car.y)-Math.hypot(b.x-car.x,b.y-car.y)).slice(0,2);
              bl.forEach((m,i)=>{const gy=34+(i===0?0:(CYl<34?-2.5:2.5)),vx=-CXl,vy=gy-CYl,vl=Math.hypot(vx,vy)||1,off=i===0?1.8:3.2;
                target.set(m,{X:clamp(CXl+vx/vl*off,0.5,104),Y:clamp(CYl+vy/vl*off,1,67)});m.blockUntil=tick+3;offBall.shotBlockPos=(offBall.shotBlockPos||0)+1;});
            }}
        }
        // ── 수비라인: 센터백·풀백은 하나의 높이를 공유(한 명만 튀어나가면 그 뒤가 오프사이드 없는 위험 공간) ──
        {
          const backs=field.filter(e=>lineIdx(e)===0);
          if(backs.length){
            let LX=backs.reduce((v,e)=>v+anchor.get(e).X,0)/backs.length;
            const car=B.owner>=0&&E[B.owner].ti===opp?E[B.owner]:null;
            if(car){let pd=99;for(const m of field)pd=Math.min(pd,Math.hypot(m.x-car.x,m.y-car.y));const facing=car.fx*T[opp].dir;
              if(pd<3)LX+=2;else if(pd>8&&facing>0.3)LX-=3;
              if(pd>4&&facing>0.2){let ov=0;for(const o of teamOf(opp)){if(o.isGk)continue;const ox=lx(ti,o.x);if(ox>LX-3&&ox<LX+14)ov=Math.max(ov,o.vmax);}
                const ourV=backs.reduce((v,m)=>v+m.vmax,0)/backs.length;if(ov>ourV){LX-=clamp((ov-ourV)*2.5,0,4);offBall.lineDrop=(offBall.lineDrop||0)+1;}}}                                 // 공 가진 상대가 압박받으면 올리고, 앞을 보고 자유로우면 내림
            if(B.owner<0&&B.pass&&E[B.pass.from]?.ti===opp&&lx(ti,B.pass.tx)>lx(ti,B.pass.x0)+2){LX+=inst.offsideTrap?5:3;offBall.trapStep=(offBall.trapStep||0)+1;}   // 상대가 뒤로 돌리면 라인을 함께 올림
            LX=clamp(Math.min(LX,BX-2),6,70);
            const org=clamp(0.5*backs.reduce((v,e)=>v+e.n.concentration,0)/backs.length+0.5*backs.reduce((v,e)=>v+e.n.positioning,0)/backs.length,0,1);
            const cbs=backs.filter(e=>e.roleGroup==='CB').sort((a,b)=>anchor.get(a).Y-anchor.get(b).Y);
            for(const e of backs){
              const t={...(target.get(e)||anchor.get(e))};
              const X0=LX+((e.idx*37)%7-3)/3*(1-org)*1.5;                                   // 라인 맞추는 정확도: 집중력·포지셔닝·지휘
              if(e.roleGroup==='CB'){
                const sweeper=cbs.length>=3&&e===cbs[1];
                const step=cbs.length>=3?(sweeper?0:7):(/스토퍼/.test(e.roleName)||(e.n.pace+e.n.acceleration)/2>0.88)?4:0;   // 3백 스토퍼·빠른 센터백만 앞으로 나와 견제
                const base=sweeper?X0-2:X0;
                t.X=clamp(t.X,base-1,base+step);
              } else t.X=clamp(t.X,X0,X0+8);                                                // 풀백·윙백: 센터백보다 뒤로 가지 않고, 측면 공격수 견제는 8m까지
              target.set(e,t);
            }
            T[ti].lineX=LX;
            {
              const car=B.owner>=0&&E[B.owner].ti===opp?E[B.owner]:null;
              if(car&&!B.dead&&BX<75&&Math.abs(BY-34)>15){
                const sd=Math.sign(BY-34),CXl=lx(ti,car.x),CYl=ly(ti,car.y);
                const fb=field.filter(m=>lineIdx(m)===0&&(anchor.get(m).Y-34)*sd>6&&!pressers.includes(m)).sort((a,b)=>d2(a,car)-d2(b,car))[0];
                const closer=pressers.some(m=>d2(m,car)<(fb?d2(fb,car):99)-2);
                if(fb&&!closer&&d2(fb,car)<20){const vx=-CXl,vy=34-CYl,vl=Math.hypot(vx,vy)||1;
                  target.set(fb,{X:clamp(CXl+vx/vl*1.8,1,104),Y:clamp(CYl+vy/vl*1.8,1,67)});fb.engageUntil=tick+3;
                  if(!fb.engT||tick-fb.engT>40){fb.engT=tick;offBall.fbEngage=(offBall.fbEngage||0)+1;}}
              }
            }
            // 미드필드 줄과 수비라인 간격(높음 15m·그 외 12m): 메울 동료가 있을 때 한 명만 더 나감, 성향(규율)에 따라 조금 더 끌려감
            const gapMax=inst.pressLine==='high'?15:12;
            const mids=field.filter(e=>lineIdx(e)===1&&!pressers.includes(e)&&!((e.jumpUntil||0)>tick)).sort((a,b)=>Math.hypot(lx(ti,a.x)-BX,ly(ti,a.y)-BY)-Math.hypot(lx(ti,b.x)-BX,ly(ti,b.y)-BY));
            let outN=0;
            for(const e of mids){const t=target.get(e);if(!t||t.X<=LX+gapMax)continue;
              const disc=clamp(0.3*e.n.positioning+0.3*e.n.decisions+0.2*e.n.teamwork+0.2*e.n.concentration-0.3*e.n.aggression+0.15,0,1);
              const cover=mids.some(m=>m!==e&&target.get(m)&&target.get(m).X<=LX+gapMax&&Math.abs(target.get(m).Y-t.Y)<14);
              if(outN<1&&cover){outN++;continue;}
              const tactW=(inst.pressLine==='high'?1:inst.pressLine==='mid'?0.6:0.3)*clamp((BX-20)/60,0.15,1);
              t.X=Math.min(t.X,LX+gapMax+(1-disc)*6+tactW*6);}
            // 센터백 앞(두 줄 사이)으로 들어온 상대: 가장 가까운 미드가 내려와 패스·드리블 길을 막음(센터백은 튀어나가지 않음)
            for(const o of teamOf(opp)){if(o.isGk||o.idx===B.owner)continue;const OX=lx(ti,o.x),OY=ly(ti,o.y);
              if(OX<=LX+1||OX>LX+gapMax||Math.hypot(OX-BX,OY-BY)>22)continue;
              const m=mids.filter(q=>!q.screen||q.screen<tick).sort((a,b)=>Math.hypot(lx(ti,a.x)-OX,ly(ti,a.y)-OY)-Math.hypot(lx(ti,b.x)-OX,ly(ti,b.y)-OY))[0];
              if(!m||Math.hypot(lx(ti,m.x)-OX,ly(ti,m.y)-OY)>16)continue;
              const gd=Math.hypot(OX,OY-34)||1;target.set(m,{X:OX-OX/gd*1.5,Y:OY-(OY-34)/gd*1.5});m.screen=tick+3;offBall.screen=(offBall.screen||0)+1;}
          }
        }

      } else {
        const receiver = B.owner<0 && B.pass && B.pass.to>=0 && E[B.pass.to]?.ti===ti ? E[B.pass.to] : null;
        const carrier = B.owner >= 0 && E[B.owner].ti === ti ? E[B.owner] : receiver;
        const CX = receiver ? lx(ti,B.pass.tx) : carrier ? lx(ti,carrier.x) : BX, CY = receiver ? ly(ti,B.pass.ty) : carrier ? ly(ti,carrier.y) : BY;
        planAttack(ti,team,anchor,target,carrier,CX,CY,offLine,restSet);
        // 골키퍼 소유 중에는 넓은 U자 위치가 다른 계획보다 우선
        for (const [m, a] of anchor) if (a.gkU) { target.set(m, { X: a.X, Y: a.Y }); m.recoverUntil = tick + 4; }   // 빠르게 자리 잡음
      }
      // ── 같은 줄 좌우 순서·최소 간격(수비 6m·공격 8m): 순서가 뒤집히면 둘을 벌려 원래 순서로 ──
      {
        const gapMin = pt === ti ? 8 : 6;
        const exempt = e => e.idx === B.owner || (pt !== ti && (e.press || (e.jumpUntil || 0) > tick || (e.blockUntil || 0) > tick || (e.engageUntil || 0) > tick || ((e.tightMark || 0) > tick && Math.hypot(lx(ti, e.x) - BX, ly(ti, e.y) - BY) < 3)))
          || (pt === ti && ((e.swp && e.swp.until > tick) || e.intent?.kind === 'run' || /swap|pull|drag|feint/.test(e.mv?.kind || '')));
        for (const li of [0, 1, 2]) {
          const grp = team.filter(m => !m.isGk && lineIdx(m) === li).sort((a, b) => a.home.base.y - b.home.base.y);
          if (grp.length < 2) continue;
          const pts = grp.map(m => { let t = target.get(m); if (!t) { const a = anchor.get(m); if (!a) return null; t = { X: a.X, Y: a.Y }; target.set(m, t); } return t; });
          for (let i = 1; i < grp.length; i++) if (pts[i] && pts[i - 1] && pts[i].Y < pts[i - 1].Y && (exempt(grp[i]) || exempt(grp[i - 1]))) offBall.markFail = (offBall.markFail || 0) + 1;
          for (let pass = 0; pass < 3; pass++) for (let i = 1; i < grp.length; i++) {
            const a = pts[i - 1], b = pts[i]; if (!a || !b || exempt(grp[i]) || exempt(grp[i - 1])) continue;
            if (b.Y - a.Y < gapMin) { if (pass === 0 && b.Y < a.Y) offBall.orderFix = (offBall.orderFix || 0) + 1; const mid = (a.Y + b.Y) / 2; a.Y = clamp(mid - gapMin / 2, 3, 65); b.Y = clamp(mid + gapMin / 2, 3, 65); }
          }
        }
      }
      // ── 수비: 수비라인은 블록 폭을 인원수대로 나눈 세로 구역을 지킴, 서로 자리를 바꾸지 않음(뺏긴 직후 8초는 여유 없이) ──
      if (pt !== ti && !B.dead) {
        const grp = team.filter(m => !m.isGk && lineIdx(m) === 0).sort((a, b) => a.home.base.y - b.home.base.y), n = grp.length;
        if (n >= 3) { const Wb = T[ti].blockW || 40, Yc = T[ti].blockC || 34, zw = Wb / n, tr = tick - T[opp].possSince < 80;
          grp.forEach((m, i) => { if (m.press || pressers.includes(m) || (m.engageUntil || 0) > tick || (m.blockUntil || 0) > tick || (m.jumpUntil || 0) > tick) return;
            const t = target.get(m); if (!t) return; const sl = tr ? 1 : 3;
            const lo = i === 0 ? 1 : Yc - Wb / 2 + i * zw - sl, hi = i === n - 1 ? 67 : Yc - Wb / 2 + (i + 1) * zw + sl, y2 = clamp(t.Y, lo, hi);
            if (Math.abs(y2 - t.Y) > 0.01) { t.Y = y2; offBall.laneLock = (offBall.laneLock || 0) + 1; } }); }
      }
      // ── 최종 목표 ──
      for (const e of team) {
        if (e.idx === B.owner) continue;
        let X, Y;
        if (e.isGk) {
          const ourBall = (B.owner >= 0 && E[B.owner].ti === ti) || (B.owner < 0 && B.pass && E[B.pass.from].ti === ti);   // 골키퍼는 국면 확인 지연 없이: 우리 공일 때만 공격 위치
          if (ourBall) { X = Math.max(e.home.att.x + Math.max(0, BX - 50) * 0.12 * (e.eff.attack / 3), 4); Y = 34; }
          else {
            // ── 기본 위치: 공에서 두 골포스트로 그은 각의 이등분선 위, 골라인과 우리 수비라인 사이 ──
            const d1 = Math.hypot(BX, BY - 30.34), d2 = Math.hypot(BX, BY - 37.66);
            const yStar = (d2 * 30.34 + d1 * 37.66) / (d1 + d2);              // 이등분선이 골라인과 만나는 점(가까운 포스트 쪽으로 치우침)
            const dx = BX, dy = BY - yStar, dd = Math.hypot(dx, dy) || 1;
            const fieldLx = team.filter(o => !o.isGk).map(o => lx(ti, o.x));
            const LXd = Math.min(...fieldLx);   // 실제로 가장 깊은 우리 필드 선수(수비라인)
            const maxOut = 12 + 6 * e.n.rushingOut;
            let out = clamp(1.5 + dd * 0.06 + (BX > 50 ? (e.eff.attack - 1) * 2.5 : 0), 1.2, BX > 50 ? maxOut : 6);
            out = Math.min(out, Math.max(0.5, LXd - 4) / Math.max(0.3, dx / dd));   // 수비라인보다 최소 4m 뒤
            X = Math.max(0.5, dx / dd * out); Y = clamp(yStar + dy / dd * out, 31, 37);
            // ── 수비라인 돌파·뒷공간 공: 소유 안정도와 도달 경쟁으로 나올지 물러날지 ──
            const car = B.owner >= 0 ? E[B.owner] : null;
            const oppBall = car ? car.ti !== ti : (B.pass ? E[B.pass.from].ti !== ti : B.lastTeam !== ti);
            let PXw = B.x, PYw = B.y;
            if (!car) { if (B.pass) { PXw = B.pass.tx; PYw = B.pass.ty; } else { PXw = B.x + B.vx * 0.6; PYw = B.y + B.vy * 0.6; } }
            const PXl = lx(ti, PXw), minF = LXd;
            if (oppBall && !B.dead && !B.inHands && PXl < minF + 1 && PXl < 45 && PXl > 5) {   // 공(패스 도착 지점)이 우리 필드 선수 전원보다 골문 쪽: 수비라인이 뚫림
              let stab;
              if (!car) stab = 0;
              else {
                stab = 0.35 + 0.4 * (car.n.firstTouch + car.n.dribbling) / 2 - (tick - (car.gotT ?? -99) < 8 ? 0.3 : 0) - Math.max(0, (B.off || 0.45) - 1.2) * 0.35 - (Math.hypot(car.vx, car.vy) > 6 ? 0.1 : 0);
                const lead = 0.25 + Math.max(0, (B.off || 0.45) - 0.6) * 0.3;
                PXw = B.x + car.vx * lead; PYw = B.y + car.vy * lead;
              }
              stab = clamp(stab, 0, 1);
              const gkT = reach(e, PXw, PYw) * (1 + (1 - e.n.decisions) * 0.25 * rng.normal());   // 판단력이 낮으면 어림이 흔들림
              const attT = Math.min(...teamOf(1 - ti).filter(o => !o.isGk).map(o => reach(o, PXw, PYw)));
              const defT = Math.min(...team.filter(o => !o.isGk).map(o => reach(o, PXw, PYw)));
              if (stab < 0.5 && gkT < attT - (0.15 - 0.2 * e.n.rushingOut) && defT > gkT - 0.2) {
                X = clamp(lx(ti, PXw), 0.5, 45); Y = clamp(ly(ti, PYw), 1, 67); e.rush = true;   // 뛰쳐나와 먼저 처리
                if (!e.sweepT || tick - e.sweepT > 30) { e.sweepT = tick; offBall.gkSweep = (offBall.gkSweep || 0) + 1; }
              } else if (BX > 12) {
                const k = Math.min(out, 4 + 2 * clamp((BX - 12) / 20, 0, 1));                 // 물러나 골문 앞 4~6m에서 각을 좁힘
                X = Math.max(0.5, dx / dd * k); Y = clamp(yStar + dy / dd * k, 31, 37);
              }
            }
            if (!e.rush && X > LXd - 3) X = Math.max(0.5, LXd - 3);
            offBall.gkDefT = (offBall.gkDefT || 0) + 1; if (!e.rush && lx(ti, e.x) > LXd) offBall.gkAhead = (offBall.gkAhead || 0) + 1;
            if (B.owner >= 0 && E[B.owner].ti !== ti && BX < 18 && Math.abs(BY - 34) < 16) {
              const near = team.some(o => !o.isGk && Math.hypot(lx(ti, o.x) - BX, ly(ti, o.y) - BY) < 3 && lx(ti, o.x) < BX);
              if (!near) { const k = 0.35 + 0.5 * e.n.rushingOut; X = X + (BX - X) * k; Y = Y + (BY - Y) * k; e.rush = true; }
            }
          }
          // 모든 국면: 우리 최종 수비수보다 최소 3m 뒤(공을 가졌거나 뛰쳐나온 경우 제외), 넘어 있으면 빠르게 복귀
          if (!e.rush && B.owner !== e.idx) { const mnF = Math.min(...team.filter(o => !o.isGk).map(o => lx(ti, o.x))); if (X > mnF - 3) X = Math.max(0.5, mnF - 3); if (lx(ti, e.x) > mnF - 2) e.recoverUntil = tick + 3; }
        } else {
          const t = target.get(e) || anchor.get(e) || { X: e.home.base.x, Y: e.home.base.y };
          X = t.X; Y = t.Y; e.cover = !!t.cover;
          // 역할별 레인 규율: 핵심 레인 밖으로 나간 거리를 공 위치 구역별 엄격도(수비 지역 0.95·미드 0.75·공격 지역 0.5)만큼 되돌리고, 금지 레인은 넘지 않음
          const exemptL = B.dead || e.press || pressers.includes(e) || (e.engageUntil || 0) > tick || (e.blockUntil || 0) > tick || (e.jumpUntil || 0) > tick || restSet.has(e) || anchor.get(e)?.gkU || ((e.tightMark || 0) > tick && Math.hypot(lx(ti, e.x) - BX, ly(ti, e.y) - BY) < 4);
          const LS = !exemptL && laneSet(e, pt === ti, pt === ti && BX >= 70);
          if (LS) { const sK = BX < 35 ? 0.95 : BX < 70 ? 0.75 : 0.5, Y0l = Y;
            if (Y < LS.cLo) Y += (LS.cLo - Y) * sK; else if (Y > LS.cHi) Y -= (Y - LS.cHi) * sK;
            Y = clamp(Y, Math.max(1.5, LS.aLo + 0.5), Math.min(66.5, LS.aHi - 0.5));
            if (Math.abs(Y - Y0l) > 0.5) offBall.laneFix = (offBall.laneFix || 0) + 1; }
        }
        let tx = wx(ti, X), ty = wy(ti, Y);
        if (pressers.includes(e)) {
          const gx = wx(ti, 0), gy = 34, ddx = gx - bxw, ddy = gy - byw, dd = Math.hypot(ddx, ddy) || 1;
          let k = pressers[0] === e ? 0.9 : pressers[1] === e ? Math.min(4, dd * 0.3) : 1.5;
          if (pressers[0] === e) {
            const car = B.owner >= 0 ? E[B.owner] : null, trg = inst.triggers || [];
            const trig = !car || car.ti === ti || car.fx * T[car.ti].dir < -0.2 || Math.abs(ly(ti, car.y) - 34) > 29
              || (tick - (car.gotT ?? 0) < 10 && ((car.recvBack && trg.includes('backPass')) || (car.recvSide && trg.includes('sidePass'))))
              || (car.badT && tick - car.badT < 15) || (car.dribbleRun && car.dribbleRun.kind === 'carry' && Math.hypot(car.vx, car.vy) > 5);
            if (!trig) {
              if (!(e.diveT > tick - 30)) { e.diveT = tick; e.dive = rng.chance(clamp(e.n.aggression * (1 - e.n.decisions) * 0.5, 0, 0.3)); }
              if (!e.dive) { k = BX < 25 ? 2 : 3; offBall.contain = (offBall.contain || 0) + 1; } else offBall.dive = (offBall.dive || 0) + 1;   // 안정된 상대: 3m(박스 앞 2m) 견제
            } else offBall.trigger = (offBall.trigger || 0) + 1;
          }
          tx = bxw + ddx / dd * k; ty = byw + ddy / dd * k;
          if(pressers[0]!==e){const threats=teamOf(opp).filter(m=>!m.isGk&&m.idx!==B.owner&&lx(ti,m.x)<BX-2&&Math.hypot(m.x-bxw,m.y-byw)<25).sort((a,b)=>Math.hypot(a.x-e.x,a.y-e.y)-Math.hypot(b.x-e.x,b.y-e.y));const m=threats[pressers.indexOf(e)-1];if(m){const f=pressers.indexOf(e)===1?.42:.62;tx=bxw+(m.x-bxw)*f;ty=byw+(m.y-byw)*f;}else{tx=bxw+ddx/dd*5;ty=byw+ddy/dd*5+(e.y<byw?-3:3);}}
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
          const s = Math.hypot(B.vx, B.vy), stop = groundStop(s);
          tx = B.x + (s > 0.3 ? B.vx / s * stop * 0.75 : 0); ty = B.y + (s > 0.3 ? B.vy / s * stop * 0.75 : 0);
        }
        tx = clamp(tx, -1, L + 1); ty = clamp(ty, -1, W + 1);
        if (pt !== ti) { e.wall = null; e.intent = null; e.mv = null; T[ti].attackPlan=null; }
        const hot = (e.jumpUntil || 0) > tick || (e.blockUntil || 0) > tick || (e.engageUntil || 0) > tick || (e.transUntil || 0) > tick || ((e.recoverUntil || 0) > tick && Math.hypot(tx - e.x, ty - e.y) > 3) || (e.tightMark || 0) > tick || (pt === ti && e.intent?.kind === 'run') || pressers.includes(e) || (chase[ti] && chase[ti].e === e) || prio(e) || (e.sup && e.sup.until > tick) || e.runUntil > tick || e.rush || (e.wall && e.wall.until > tick) || (e.crash && pt === ti);
        // 목표 변화 완화 (급하지 않을 때)
        if (hot || e.tx == null) { e.tx = tx; e.ty = ty; }
        else { const k=e.intent?.kind==='support'?0.5:0.3; e.tx += (tx - e.tx) * k; e.ty += (ty - e.ty) * k; }
        const recover = e.phase === 'def' && lx(ti, e.tx) < lx(ti, e.x) - 6 && (e.home.base.x < 58 || e.eff.defend >= 4 || e.cover);
        const breakRun = e.phase === 'att' && (tick - T[ti].possSince < 40 || T[ti].phase === 'counter') && lx(ti, e.tx) > lx(ti, e.x) + 6 && e.eff.attack >= (lineIdx(e) === 2 ? 3.5 : 3);
        e.urgent = hot || recover || breakRun;
        // 공을 따라 블록이 올라갈 때 뒷줄은 빠르게 따라붙음 (라인 올리기)
        e.stepUp = e.phase === 'att' && lx(ti, e.tx) > lx(ti, e.x) + 4;
        if (e.press && !pressers.includes(e)) e.recoverUntil = tick + 25;
        e.press = pressers.includes(e);
      }
    }
  }

  // ── 이동 ──
  function carryTarget(e){
    const X=lx(e.ti,e.x),Y=ly(e.ti,e.y),pr=pressureAt(e),defensive=isDefender(e)&&X<52.5;
    if(e.carryUntil>tick && e.carry && Math.hypot(e.carry.X-X,e.carry.Y-Y)>0.7 && Math.abs(pr-e.carry.press)<0.25)return e.carry;
    let best=null;
    for(const a of [0,0.65,-0.65,1.4,-1.4,2.3,-2.3,Math.PI]){
      const x=clamp(X+Math.cos(a)*3.5,1.5,103.5),y=clamp(Y+Math.sin(a)*3.5,1.5,66.5),d=Math.hypot(x-X,y-Y);if(d<0.8)continue;
      let margin=5;for(const o of teamOf(1-e.ti))margin=Math.min(margin,reach(o,wx(e.ti,x),wy(e.ti,y),undefined,0.8)-reach(e,wx(e.ti,x),wy(e.ti,y),0,0.3));
      const alignment=(e.vx*T[e.ti].dir*(x-X)+e.vy*T[e.ti].dir*(y-Y))/Math.max(1,d*Math.hypot(e.vx,e.vy));
      const score=margin+0.25*alignment+Math.cos(a)*(defensive&&pr>=0.25?0.06:0.24);
      if(!best||score>best.score)best={X:x,Y:y,score,press:pr};
    }
    e.carry=best||{X,Y,press:pr};e.carryUntil=tick+12;return e.carry;
  }
  function move(e) {
    if((e.beatUntil||0)>tick){e.vx*=.68;e.vy*=.68;e.x+=e.vx*DT;e.y+=e.vy*DT;e.dist+=Math.hypot(e.vx,e.vy)*DT;e.stun=Math.max(0,e.stun-1);return;}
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
      if (e.action === 'dribble' && e.dribT && Math.hypot(lx(e.ti,e.x)-e.dribT.X,ly(e.ti,e.y)-e.dribT.Y)>0.7) { tx = wx(e.ti, e.dribT.X); ty = wy(e.ti, e.dribT.Y); urgent = true; }
      else {const c=carryTarget(e);tx=wx(e.ti,c.X);ty=wy(e.ti,c.Y);urgent=false;}
      if (B.inHands || B.setPiece) { tx = e.x; ty = e.y; }
    }
    if (e.idx === B.owner && e.action === 'dribble' && tryKnock(e, tx, ty)) return;
    const run=e.idx===B.owner?e.dribbleRun:null;
    if(run?.kind==='breakthrough'){const m=E[run.marker];if(m&&!run.won){tx=clamp(m.x-run.ux*.35-run.uy*run.side*1.1,.6,L-.6);ty=clamp(m.y-run.uy*.35+run.ux*run.side*1.1,.6,W-.6);}else{tx=run.tx;ty=run.ty;}urgent=true;}
    const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy);
    let vmax = e.vmax * fatigue(e) * (e.idx === B.owner ? 0.6 + 0.12 * e.n.dribbling : 1);
    const jog = urgent ? 1 : (e.checkUntil || 0) > tick ? clamp(0.4 + d / 10, 0.4, 0.95) : e.intent?.kind==='support' ? clamp(0.34+d/20,0.34,0.85) : e.stepUp ? clamp(0.25 + d / 36, 0.25, 0.6) : clamp(0.06 + d / 50, 0.06, 0.4);
    vmax *= e.idx===B.owner && e.action!=='dribble'?0.48:jog;
    if ((e.hesUntil || 0) > tick) vmax *= 0.3;   // 새 위협을 늦게 알아채 멈칫
    // 드리블 차단: 앞을 막은 수비가 있으면 느려짐
    if (e.idx === B.owner && d > 0.3) {
      for (const o of E) {
        if (o.ti === e.ti) continue;
        const ox = o.x - e.x, oy = o.y - e.y, od = Math.hypot(ox, oy);
        if (od < 2.3 && (ox * dx + oy * dy) / (od * d || 1) > 0.2) { if(run?.won&&o.idx===run.marker)continue; vmax *= run?.kind==='breakthrough'?.72+.22*dribA(e):.3+.35*(e.n.agility*.5+e.n.dribbling*.5);break; }
      }
    }
    let dvx, dvy;
    if (d < 0.25) { dvx = -e.vx; dvy = -e.vy; }
    else { const s = Math.min(vmax, Math.sqrt(2 * e.acc * accelFactor(e) * Math.max(0,d-0.15)), d * (prio(e) || (chaseE(e)) ? 3 : 0.8)); dvx = dx / d * s - e.vx; dvy = dy / d * s - e.vy; }
    const dv = Math.hypot(dvx, dvy), amax = e.acc * accelFactor(e) * DT * (1 + e.n.agility * 0.4);
    if (dv > amax) { dvx *= amax / dv; dvy *= amax / dv; }
    e.vx += dvx; e.vy += dvy;
    e.x += e.vx * DT; e.y += e.vy * DT;
    const sp = Math.hypot(e.vx, e.vy);
    e.dist += sp * DT;
    // 체력
    const load = 0.00055 + 0.0045*(sp/8)**2 + 0.00065*Math.min(1,dv/Math.max(.1,amax))**2 + (e.dribbleRun?.kind==='breakthrough'?.0045:e.dribbleRun?.kind==='escape'?.0036:0);
    e.stam -= load * (1.45-.65*Math.min(1,e.baseN.stamina)) * TS;   // 표시 시간 기준 체력 소모
    if(sp<2)e.stam+=.00045*e.baseN.recovery*TS;
    e.stam=clamp(e.stam,0,100);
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
      if (s > 0) { const ns = groundStep(s); B.vx *= ns / s; B.vy *= ns / s; }
    }
  }

  // ── 공 획득 ──
  function giveBall(e, how) {
    const prev = B.lastTeam;
    const pass = B.pass, inS = Math.hypot(B.vx, B.vy), settle = B.ctrl && B.ctrl.idx === e.idx ? B.ctrl : null;
    if (DIAG && B.ctrl) DIAG.push({ ft: settle ? 'keep' : E[B.ctrl.idx].ti === e.ti ? 'mate' : 'lost' });
    B.ctrl = null;
    let touch = false;
    if (settle && e.knockRun) {   // 치고 달리던 공을 다시 잡음: 드리블 이어감
      e.knockRun = false; B.owner = e.idx; B.lastTouch = e.idx; B.lastTeam = e.ti; B.vx = B.vy = B.vz = 0; B.pass = null;
      e.action = 'dribble'; e.cool = Math.max(e.cool, 2); return;
    }
    e.knockRun = false;
    if (settle) e.badT = tick;                                                 // 불안정 터치를 다시 잡음
    if (pass) { const dxp = lx(e.ti, e.x) - lx(e.ti, pass.x0); e.recvBack = dxp < -3; e.recvSide = Math.abs(dxp) <= 3 && Math.abs(e.y - pass.y0) > 8; } else { e.recvBack = e.recvSide = false; }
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
      if (succ && (pass.offsidePlayers ? pass.offsidePlayers.includes(e.idx) : pass.offside && pass.to === e.idx)) {
        ev('offside', { team: e.ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1) });
        ev('pass', { team: E[pass.from].ti, p: pass.from, pt: pass.ptype, pr: pass.pred, r: e.idx, ok: 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +e.x.toFixed(1), y2: +e.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: 0 });
        B.pass = null;
        setDead('freeKick', 1 - e.ti, e.x, e.y, null, 25);
        return;
      }
      ev('pass', { team: E[pass.from].ti, p: pass.from, pt: pass.ptype, pr: pass.pred, r: e.idx, ok: succ ? 1 : 0, x: +pass.x0.toFixed(1), y: +pass.y0.toFixed(1), x2: +e.x.toFixed(1), y2: +e.y.toFixed(1), long: pass.long ? 1 : 0, cross: pass.cross ? 1 : 0, prog: succ ? +(lx(e.ti, e.x) - lx(e.ti, pass.x0)).toFixed(1) : 0 });
      if (!succ) { ev('intercept', { team: e.ti, p: e.idx, x: +e.x.toFixed(1), y: +e.y.toFixed(1) }); E[pass.from].mist += 0.7; moraleInd(E[pass.from], lx(E[pass.from].ti, e.x) < 52.5 ? -0.02 : -0.01); }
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
    if (prev !== e.ti && prev >= 0 && (how === 'duel' || how === 'loose') && !B.dead) T[prev].lossE = Math.min(1, (T[prev].lossE || 0) + 0.12);   // 압박에 뺏김 → 압박 체감 상승
    if (prev !== e.ti || how === 'gk') { T[e.ti].lat = 0; T[e.ti].possSince = tick; T[e.ti].chain = 0; T[e.ti].pairs = {}; }
    else if (pass) { T[e.ti].chain = (T[e.ti].chain || 0) + 1; const a = pass.from, b = e.idx, k = a < b ? a * 32 + b : b * 32 + a; T[e.ti].pairs = T[e.ti].pairs || {}; T[e.ti].pairs[k] = (T[e.ti].pairs[k] || 0) + 1; }
    const zx = lx(e.ti, e.x);   // 뒤쪽에선 천천히, 공격 지역에선 빠르게 처리
    const pr=pressureAt(e),tempo=T[e.ti].inst.tempo,cognitive=e.n.decisions*perf(e,0.9,pr);
    // 판단 대기(타이밍만 51d476a 값): 위치·퍼스트터치·템포·포지션·판단력(압박 속 인지 저하 반영)
    e.cool=Math.round((zx<50?12:zx<75?8:5)+(1-e.n.firstTouch)*5+rng.next()*7+(tempo<=2?4:tempo>=4?-3:0)+(zx>70&&isAttacker(e)?-2:0)+(zx<35&&isDefender(e)?2:0)-Math.round(2*(cognitive-0.5)));
    if(e.cool<2)e.cool=2;
    e.gotT=tick;
    e.drawFor=-1;e.carryUntil=0;e.drb=0;
    if(e.oneTouch){e.cool=2;e.oneTouch=false;}
    if(settle)e.cool=Math.max(1,e.cool-(tick-settle.t0)-2);
    e.action=null;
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
    const stHolder = /타깃맨|딥라잉 포워드|컴플리트 포워드/.test(e.roleName), stRunner = /포처|어드밴스드 포워드|프레싱 포워드/.test(e.roleName);
    e.retTo = null;
    if (stRunner && backPress(e) > 0.3 && tP < 1.4 && e.lastFrom >= 0 && X > 55) { e.retTo = e.lastFrom; e.cool = 1; offBall.stReturn = (offBall.stReturn || 0) + 1; rcv(1); return; }
    if (backPress(e) > 0.35 && tP < 1.1) {
      const turnK = clamp(0.5 * frontWill(e, null) + 0.5 * escapeOf(e) - 0.35, 0, 0.6);
      if (rng.chance(turnK)) { offBall.turn = (offBall.turn || 0) + 1; rcv(3); firstTouch(e, inS, null, true); return; }
      e.cool = stHolder ? Math.round(4 + 6 * e.n.strength * e.n.balance) : Math.max(2, Math.min(e.cool, 4)); e.action = 'hold'; if (stHolder) offBall.stHold = (offBall.stHold || 0) + 1; rcv(4); return; }
    // 3 방향 터치: 앞 공간으로 치고 나가는 게 최선이거나, 압박이 곧 닿아 피해야 함
    if ((o.kind==='dribble' && !(X<52.5 && isDefender(e) && tP>1)) || tP<0.65) { rcv(3); firstTouch(e, inS, o.kind === 'dribble' ? o : null, tP < 0.9); return; }
    // 2 세우기: 앞쪽 침투 선수에게 줄 길이 있는데 아직 안 뛰고 있으면 뛰는 걸 보고 넣어 줌
    if (T[ti].legacyRotation === true && tP > 1.1) {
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
    const tq = (0.4 * e.n.firstTouch + 0.25 * e.n.technique + 0.2 * e.n.composure + 0.15 * e.n.agility)*perf(e,0.7);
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
    const v = Math.sqrt(2 * P.ballDrag * Lt) + Math.max(0, e.vx * ux + e.vy * uy) * 0.9;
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
    const cands = E.filter(e => e.noTouch <= 0 && e.stun <= 0 && segD(e) < (e.ti === passTeam || (B.ctrl && B.ctrl.idx === e.idx) ? P.recvR + .20*e.n.firstTouch + (B.z > 0.4 ? 0.3 : 0) : 0.9) + (e.isGk ? 0.6 : 0)).sort((a, b) => tp(a) - tp(b));
    for (const e of cands) {
      const passTi = B.pass ? E[B.pass.from].ti : -1;
      let p;
      const inBox = lx(e.ti, e.x) < 16.5 && Math.abs(ly(e.ti, e.y) - 34) < 20.2;
      if (e.isGk && inBox && passTi !== e.ti) p = 0.75 + 0.2 * e.n.handling;
      else if (B.ctrl && B.ctrl.idx === e.idx) p = clamp(0.93 + 0.06 * e.n.firstTouch - Math.max(0, s - 6) * 0.03, 0.6, 0.99);
      else if (passTi === e.ti) p = clamp(0.9 + 0.08 * e.n.firstTouch - Math.max(0, s - 16) * 0.02 - (B.pass && B.pass.lofted ? 0.22 * (1 - e.n.firstTouch) + 0.04 + (B.pass.long ? P.longRecvPen : 0) : 0) - (B.pass && B.pass.cross ? 0.3 * (1.2 - e.n.firstTouch) : 0), 0.35, 0.99);
      else if (passTi >= 0) p = clamp(0.12 + 0.22 * e.n.anticipation + 0.1 * e.n.positioning - Math.max(0, s - 7) * 0.025, 0.03, 0.7);
      else p = clamp(0.75 + 0.2 * e.n.firstTouch - Math.max(0, s - 8) * 0.04, 0.3, 0.98);
      p *= perf(e,passTi===e.ti?0.7:0.15);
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
      const win = field.map(e=>({e,v:sc(e)*perf(e,0.2)})).sort((a,b)=>b.v-a.v)[0].e;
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
    const win = field.map(e=>({e,v:score(e)*perf(e,0.2)})).sort((a,b)=>b.v-a.v)[0].e;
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
    const run=o.dribbleRun;
    if(run?.kind==='breakthrough'&&!run.contested){
      const m=E[run.marker];if(m&&d2(m,o)<2.15){
        run.contested=true;run.chance=dribP(o,m);run.pending=rng.chance(run.chance);
        ev('dribbleAttempt',{team:o.ti,p:o.idx,kind:run.kind,marker:m.idx});
        ev('takeOnDuel',{team:o.ti,p:o.idx,v:m.idx,chance:run.chance,ok:+run.pending});
        if(!run.pending){endDribble(o,'defended');o.stun=3;giveBall(m,'duel');return;}
      }
    }
    const speed=Math.hypot(o.vx,o.vy), bx=o.x+B.off*(speed>.5?o.vx/speed:T[o.ti].dir), by=o.y+B.off*(speed>.5?o.vy/speed:0);
    const contact=(d,ux,uy,x,y,r)=>{const px=x-d.x,py=y-d.y,t=px*ux+py*uy,q=px*px+py*py-t*t;if(px*px+py*py<=r*r)return 0;if(t<0||q>r*r)return Infinity;return t-Math.sqrt(Math.max(0,r*r-q));};
    for(const d of teamOf(1-o.ti).filter(d=>!d.isGk&&d.stun<=0&&(d.duelUntil||0)<=tick).sort((a,b)=>d2(a,o)-d2(b,o))){
      if(run?.won&&d.idx===run.marker&&tick<(d.beatUntil||0))continue;
      const dist=d2(d,o), bd=Math.hypot(d.x-bx,d.y-by);if(dist>3.2&&bd>2.8)continue;
      const mode=T[d.ti].inst.tackling, k=mode==='aggressive'?1.4:mode==='careful'?.55:1, line=lineIdx(d), danger=lx(d.ti,o.x)<35;
      // Evaluate the next attacking action and viable alternatives, not possession alone.
      const X=lx(d.ti,o.x), Y=ly(d.ti,o.y), box=X<16.5&&Math.abs(Y-34)<20.16;
      // 측면 드리블: 사이드라인 8m 안쪽 상대를 안쪽에서 막고, 대형이 덜 갖춰졌으면 몸싸움·찔러넣기로 밖으로 내보내 스로인을 주고 정비
      {const edge=Math.min(o.y,68-o.y);
        if(edge<8&&!box&&X<80&&dist<1.9&&Math.abs(d.y-34)<Math.abs(o.y-34)-0.2&&(d.clearT||0)<tick){
          const behind=teamOf(d.ti).filter(m=>!m.isGk&&lx(d.ti,m.x)<X-1).length, trans=tick-T[o.ti].possSince<60;
          const cov=teamOf(d.ti).some(m=>m!==d&&!m.isGk&&lx(d.ti,m.x)<X-1&&Math.hypot(m.x-o.x,m.y-o.y)<12);
          const disorg=(behind<5?0.5:0)+(trans?0.3:0)+(cov?0:0.3)+(X<35?0.2:0), jd=d.n.decisions*perf(d,.9), bl=(d.n.aggression+d.n.bravery)/2;
          const want=clamp(0.04+0.12*disorg+0.06*bl-(cov&&!trans?0.05:0),0,0.3)*(dist<(1.2+0.5*(1-jd))?1:0.3);   // 판단력이 낮으면 너무 이른 거리에서 들어감
          d.clearT=tick+5;
          if(rng.chance(want)){
            d.clearT=tick+30;const shoulder=dist<1.3;
            const pS=shoulder?sigmoid(((0.6*d.n.strength+0.4*d.n.balance)-(0.4*o.n.strength+0.6*o.n.balance))*6+0.4*(1-edge/8)):clamp(0.3+0.5*d.n.tackling-0.25*o.n.dribbling+0.2*(1-edge/8),0.05,0.9);
            const pF=shoulder?0.04:0.04+0.08*(1-d.n.tackling);
            offBall.clearOutTry=(offBall.clearOutTry||0)+1;
            if(rng.chance(pF)){ev('foul',{team:d.ti,p:d.idx,v:o.idx,x:o.x,y:o.y});if(rng.chance(P.yellowP))ev('card',{team:d.ti,p:d.idx,v:o.idx,card:'yellow',provisional:true});setDead('freeKick',o.ti,o.x,o.y,null,30);return;}
            if(rng.chance(pS)){
              ev('tackle',{team:d.ti,p:d.idx,v:o.idx,ok:1,kind:shoulder?'shoulderOut':'pokeOut',x:d.x,y:d.y});offBall.clearOut=(offBall.clearOut||0)+1;
              endDribble?.(o,'defended');B.owner=-1;B.x=bx;B.y=by;B.z=0;B.vx=o.vx*0.3;B.vy=(o.y<34?-1:1)*(6+rng.next()*2);B.vz=0;B.lastTouch=d.idx;B.lastTeam=d.ti;d.noTouch=4;o.noTouch=6;o.stun=4;return;
            }
            d.stun=5;d.beatUntil=tick+15;continue;
          }
        }}
      const base=box?.95:X<35?.85:X<70?.70:.50;
      const judgement=d.n.decisions*perf(d,.9), bold=(d.n.aggression+d.n.bravery)/2;
      const riskBias=(1-judgement)*(.07+.25*bold)+.18*(bold-.65)-.06*d.n.composure;
      const hesitation=.45*(1-bold)*(1-judgement);
      const threshold=clamp(base-riskBias+(box?.07:0)+(line===2?.22:line===1?.06:-.04),box?.88:.38,.99);
      const forward=Math.max(0,-T[d.ti].dir*o.vx), gapGoal=Math.abs(Y-34);
      const threat=clamp(.25+.45*(1-X/105)+.17*forward/7+.16*(1-gapGoal/34)+.12*(o.action==='dribble'),0,1);
      const cognition=(d.n.vision+d.n.anticipation+d.n.teamwork+judgement)/4;
      const horizon=.14+.20*d.n.anticipation;
      const px=o.x+o.vx*horizon,py=o.y+o.vy*horizon;
      const fx=bx+o.vx*horizon,fy=by+o.vy*horizon;
      const len=2.15+.65*d.n.agility+.35*bold;
      const sigma=.09+.38*(1-d.n.tackling)+.17*(1-d.n.agility)+(line===2?.12:0);
      const aim=Math.atan2(fy-d.y,fx-d.x);
      const assess=(ang,bx1,by1,ox,oy)=>{const ux=Math.cos(ang),uy=Math.sin(ang);return [contact(d,ux,uy,bx1,by1,.43),contact(d,ux,uy,ox,oy,.57)];};
      let best=null;
      for(const shift of [-.32,-.16,0,.16,.32]){
        let clean=0, foul=0;
        for(let j=-4;j<=4;j++){const [tb,tp]=assess(aim+shift+j*sigma*.45,fx,fy,px,py);const w=5-Math.abs(j);if(tb<=len&&tb<tp)clean+=w;else if(tp<=len&&tp<=tb)foul+=w;}
        const score=(clean-.8*foul)/25;if(!best||score>best.score)best={angle:aim+shift,clean:clean/25,foul:foul/25,score};
      }
      const predicted=clamp(best.clean+.10*(1-judgement)-.08*(1-d.n.anticipation),0,1);
      const cover=teamOf(d.ti).some(m=>m!==d&&!m.isGk&&lx(d.ti,m.x)<X-1&&reach(m,px,py)<.85+.35*cognition);
      const pursuing=reach(d,px,py,0,.8)<.35 && forward<d.vmax*.85;
      const shoulder=dist<1.35 && bd<1.25;
      const contain=clamp((cover?.53:0)+(pursuing?.25:0)+(shoulder?.24:0)+.12*d.n.positioning,0,.88);
      const alternative=contain*(.7+.3*cognition);
      const emergency=!cover&&X<30&&gapGoal<15&&threat>.83&&predicted<threshold&&bold>.72;
      const advantage=predicted-alternative+(1-judgement)*bold*.22-(box?best.foul*(1+1.2*judgement)+.04:0);   // 박스 안: 접촉 위험(페널티킥·카드)을 판단력만큼 피함
      if(bd>.55&&bd<2.75&&(d.slideUntil||0)<=tick&&(predicted>=threshold||emergency&&(!box||judgement<.4))&&advantage>.10+.18*(1-bold)+hesitation+(box?.08*judgement:0)+(line===2?.20:line===1?.08:-.09)&&threat>(line===2?.58:line===1?.35:.27)){
        d.stam=Math.max(0,d.stam-.14);d.slideUntil=tick+35;d.duelUntil=tick+18;d.stun=10;
        const attackSkill=(o.n.technique+o.n.dribbling+o.n.agility+o.n.flair+o.n.decisions)/5;
        const evade=(.08+.36*attackSkill)*(1-.65*d.n.anticipation);
        const actualX=fx+rng.normal()*evade,actualY=fy+rng.normal()*evade;
        const ang=best.angle+rng.normal()*sigma*.78,ux=Math.cos(ang),uy=Math.sin(ang);
        const [tb,tp]=assess(ang,actualX,actualY,px,py);
        const intensity=clamp((Math.hypot(d.vx-o.vx,d.vy-o.vy)+1.5+2.5*bold)/10*(box?1-.3*(.6*judgement+.4*d.n.composure):1),0,1);   // 박스 안: 판단력·침착성만큼 조심스럽게 들어감
        const foul=tp<=len&&(tp<=tb||tb<=len&&intensity>.85),hit=tb<=len&&!foul;
        ev('tackle',{team:d.ti,p:d.idx,v:o.idx,ok:hit?1:0,first:tp<=len&&tp<=tb?'player':tb<=len?'ball':'none',intensity,predicted,emergency,foul:foul?1:0,x:d.x,y:d.y,threshold,threat,alternative});
        if(foul){ev('foul',{team:d.ti,p:d.idx,v:o.idx,x:o.x,y:o.y});const card=(emergency&&X<30&&!cover&&gapGoal<15)||(intensity>.97&&rng.chance(P.redRough))?'red':emergency||(intensity>.92&&rng.chance(P.yellowRough))||rng.chance(P.yellowP)?'yellow':null;if(card)ev('card',{team:d.ti,p:d.idx,v:o.idx,card,provisional:true});if(box)setDead('penalty',o.ti,wx(o.ti,94),34,null,40);else setDead('freeKick',o.ti,o.x,o.y,null,30);return;}
        if(hit){B.owner=-1;B.x=actualX;B.y=actualY;B.z=0;B.vx=ux*6;B.vy=uy*6;B.vz=0;B.lastTouch=d.idx;B.lastTeam=d.ti;d.noTouch=3;o.noTouch=5;return;}
        continue;
      }
      if(run?.pending&&d.idx===run.marker)continue; // already resolved normal contest; slide remains available above
      if(dist>1.45&&bd>.95||!rng.chance(.045*k*(.7+.6*d.n.aggression)))continue;
      d.stam=Math.max(0,d.stam-.035);d.duelUntil=tick+12;
      const A=(o.action==='dribble'? .30*o.n.dribbling+.20*o.n.technique+.15*o.n.flair+.20*o.n.agility+.15*o.n.acceleration : .35*o.n.strength+.25*o.n.balance+.25*o.n.dribbling+.15*o.n.agility)*perf(o,.35)*(1-.2*clamp((B.off-.45)/1.4,0,1));
      const D=(o.action==='dribble'? .20*d.n.decisions+.20*d.n.anticipation+.25*d.n.positioning+.15*d.n.agility+.10*d.n.acceleration+.10*d.n.strength : .35*d.n.strength+.25*d.n.positioning+.25*d.n.tackling+.15*d.n.balance)*perf(d,.15);
      const win=rng.chance(sigmoid((D-A)*8-.65));ev('duel',{team:d.ti,p:d.idx,v:o.idx,ok:win?1:0,x:o.x,y:o.y});if(win){o.action=null;o.stun=3;giveBall(d,'duel');return;}
    }
    if(run?.pending&&B.owner===o.idx){
      const m=E[run.marker];run.pending=false;run.won=true;run.winTick=tick;
      // Keep the ball on the outside of the defender and proceed beyond his line.
      const lateral=(o.x-m.x)*(-run.uy)+(o.y-m.y)*run.ux;
      const side=Math.abs(lateral)>.25?Math.sign(lateral):run.side;
      const past=2.7,wide=1.45;
      run.tx=clamp(m.x+past*run.ux-wide*side*run.uy,.6,L-.6);
      run.ty=clamp(m.y+past*run.uy+wide*side*run.ux,.6,W-.6);
      const delay=Math.round(8+10*o.n.agility+6*(1-m.n.agility));
      m.beatUntil=tick+delay;m.duelUntil=tick+delay;
    }
  }

  // ── 아웃·골 ──
  function boundary() {
    if (B.dead) return;
    if (B.owner >= 0) {
      if (B.x >= 0 && B.x <= L && B.y >= 0 && B.y <= W) return;
      B.owner = -1; B.inHands = false;
    }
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
      // 규칙: 골킥·프리킥·스로인·코너킥이 다른 선수에게 닿지 않고 자기 골문에 들어가면 자책골이 아니라 상대 코너킥
      if (inGoalY && !sh && B.spKick && B.spKick.by === B.lastTouch && E[B.lastTouch].ti === defTi) {
        B.pass = null; B.spKick = null; setDead('corner', atkTi, wx(atkTi, L), B.y < W / 2 ? 0.5 : W - 0.5, null, 45); ev('corner', { team: atkTi }); return;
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
    B.owner = tk.idx; B.lastTeam = tk.ti; B.lastTouch = tk.idx; B.setPiece = true; B.restartType = D.type;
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
        const dx = best.x - B.x, dy = best.y - B.y, dd=Math.max(0.1,Math.hypot(dx,dy)); const v0 = groundSpeed(dd,true);
        passIntent.set(e.idx,{intentD:dd,kickSpeed:v0*3.6,kickTick:tick,kickKind:"roll",originX:B.x,originY:B.y,targetX:best.x,targetY:best.y,intentProg:T[e.ti].dir*dx,intentDy:dy});
        B.vx = dx / dd * v0; B.vy = dy / dd * v0; B.vz = 0; B.z = 0; B.owner = -1; B.inHands = false; B.setPiece = false; B.lastTouch = e.idx; B.lastTeam = e.ti; e.noTouch = 4;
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
    const lineup = tactic.lineup;
    if (lineup.length !== 11 || new Set(lineup).size !== 11 || !lineup.every(id => byId[id])) return false;
    const incoming = lineup.filter(id => !onField.has(id)), outgoing = teamOf(ti).filter(e => !lineup.includes(e.id));
    if (incoming.length !== outgoing.length) return false;
    if (incoming.length && (subsUsed[ti] + incoming.length > MAX_SUBS || subWindows[ti] >= MAX_WINDOWS || incoming.some(id => subbedOut[ti].has(id)))) return false;   // 최대 5명, 3번, 나간 선수는 다시 못 들어옴
    const players = lineup.map(id => byId[id]);
    const pp = phasePositions(tactic, players);
    if (pp.slots.filter(p => p.pos === 'GK').length !== 1) return false;
    if (incoming.length) { subsUsed[ti] += incoming.length; subWindows[ti]++; }
    lineup.forEach((id, slot) => {
      let e = teamOf(ti).find(q => q.id === id);
      if (!e) { e = outgoing.shift(); doSub(ti, e, byId[id], pp.slots[slot].pos); }
      e.slot = slot; e.pos = pp.slots[slot].pos; e.eff = pp.eff[slot]; e.home = pp.pos[slot]; e.spot = null; e.intent = null;
      e.isGk = e.pos === 'GK';
      e.roleName = ROLES[tactic.roles[slot]]?.name || '';
      e.roleGroup = ROLES[tactic.roles[slot]]?.group || '';
      const pl = byId[id], a = { ...pl.attrs }, prof = profAt(pl, e.pos);
      if (prof < 12) { a.decisions -= 6; a.positioning -= 8; a.concentration -= 4; }
      for (const m of pp.msgs.filter(m => m.slot === slot)) {
        const pen = mismatchPenalty(m.sev, prof);
        for (const k in pen) if (k !== 'displace') a[k] += pen[k];
      }
      for (const k of ATTR_KEYS) e.baseN[k] = normalized(pl,a,k);
      e.footL = pl.footL ?? 5; e.footR = pl.footR ?? 5;
      refresh(e);
      e.vmax = (15 + 21*e.baseN.pace)/3.6; e.acc = 3.2 + 3.3 * e.baseN.acceleration;
      e.scanEvery = Math.round(34 - 22 * e.n.vision - 6 * e.n.decisions);
      e.wall = null; e.relay = null; e.rot = null; e.runUntil = 0;
      roster[curR[e.idx]].vmax = +e.vmax.toFixed(2);
      roster[curR[e.idx]].pos = e.pos; roster[curR[e.idx]].role = tactic.roles[slot];
    });
    side.tactic = tactic;
    T[ti].attackPlan=null; T[ti].baseInst = tactic.team; T[ti].inst = applyShouts(tactic.team, T[ti].shoutKeys);
    T[ti].minDef = Math.min(...teamOf(ti).filter(e => !e.isGk).map(e => e.home.def.x));
    return true;
  }
  function doSub(ti, e, pl, pos) {
    const outR = curR[e.idx], ri = roster.length;
    distOut[outR] = Math.round(e.dist); stamOut[outR] = Math.round(e.stam); subbedOut[ti].add(e.id);
    roster.push({ idx: ri, team: ti, id: pl.id, name: nameOf(pl), number: pl.number, pos, role: '', vmax: 0, sub: true, slotE: e.idx, fromTick: tick });
    roster[outR].toTick = tick;
    subLog.push({ tick, team: ti, slotE: e.idx, out: outR, in: ri });
    ev('sub', { team: ti, slotE: e.idx, out: outR, in: ri, c2: Math.round(clock()) });
    curR[e.idx] = ri;
    const mor = teamOf(ti).reduce((v, m) => v + (m.mor ?? 1), 0) / 11;
    Object.assign(e, { id: pl.id, stam: 100 * (pl.condition ?? 100) / 100, dist: 0, mor, cool: 0, stun: 0, noTouch: 0, action: null, dribT: null, dribbleRun: null, mist: 0, press: false, intent: null, spot: null, relay: null, rot: null, runUntil: 0, jumpUntil: 0, blockUntil: 0, engageUntil: 0, transUntil: 0, recoverUntil: 0 });
  }
  // AI 감독 교체: 58분 이후 10분마다, 지친 필드 선수를 같은 포지션에 잘 맞는 벤치 선수로(최대 5명·3번)
  function aiSubs(ti) {
    if (subsUsed[ti] >= MAX_SUBS || subWindows[ti] >= MAX_WINDOWS || B.dead) return;
    const side = sides[ti], onField = new Set(teamOf(ti).map(e => e.id));
    const bench = side.team.players.filter(p => !onField.has(p.id) && !subbedOut[ti].has(p.id));
    if (!bench.length) return;
    const behind = score[ti] < score[1 - ti];
    const tired = teamOf(ti).filter(e => !e.isGk && (e.stam < 58 || (behind && e.roleGroup !== 'CB' && e.stam < 70))).sort((a, b) => a.stam - b.stam).slice(0, Math.min(2, MAX_SUBS - subsUsed[ti]));
    if (!tired.length) return;
    const lineup = [...side.tactic.lineup], used = new Set();
    const avg = pl => ATTR_KEYS.reduce((v, k) => v + (pl.attrs[k] ?? 50), 0) / ATTR_KEYS.length;
    for (const e of tired) {
      const cand = bench.filter(p => !used.has(p.id)).map(p => ({ p, sc: profAt(p, e.pos) * 3 + avg(p) })).sort((a, b) => b.sc - a.sc)[0];
      if (!cand || profAt(cand.p, e.pos) < 8) continue;
      used.add(cand.p.id); lineup[lineup.indexOf(e.id)] = cand.p.id;
    }
    if (!used.size) return;
    const t = { ...side.tactic, lineup };
    if (applyTactic(ti, t)) ev('tactic', { team: ti, formation: t.formation, name: t.name, subs: used.size });
  }
  function applyShoutList(ti, keys) {
    T[ti].shoutKeys = keys; T[ti].inst = applyShouts(T[ti].baseInst, keys); T[ti].shout = shoutMods(keys);
  }
  function processChanges() {
    while (pending.length && pending[0].tick <= tick) {
      const c = pending.shift();
      if (![0, 1].includes(c.team)) continue;
      if (c.tactic && applyTactic(c.team, c.tactic)) { ev('tactic', { team: c.team, formation: c.tactic.formation, name: c.tactic.name }); }
      if (c.shouts) { applyShoutList(c.team, c.shouts); ev('shout', { team: c.team, keys: c.shouts }); }
    }
  }

  // ── 진행 ──
  kickoff(0);
  ev('half', { n: 1 });
  record();
  const totalEst = 2 * HALF_TICKS + Math.round((stoppage[0] + stoppage[1]) * 10 / TS);
  while (true) {
    tick++;
    { const b = (tick % 16) * 44; for (const e of E) { HP[b + e.idx * 2] = e.x; HP[b + e.idx * 2 + 1] = e.y; } }
    if (tick - halfStart >= halfEnd) {
      if (half === 0) {
        closePendingPass('half');half = 1; halfStart = tick; halfEnd = HALF_TICKS + Math.round(stoppage[1] * 10 / TS);
        T[0].dir *= -1; T[1].dir *= -1;
        ev('half', { n: 2 });
        // 하프타임 회복
        for (const e of E) {e.stam = Math.min(100, e.stam + 4 + 4 * e.n.recovery);refresh(e);}
        kickoff(1);
      } else break;
    }
    if (tick % 300 === 0 && clock() >= 60 * 60 && Math.floor(clock() / 600) !== (T[1].lastSubCheck ?? -1)) { T[1].lastSubCheck = Math.floor(clock() / 600); aiSubs(1); }
    if(tick%50===0){for(const ti of [0,1]){losingT[ti]=score[ti]<score[1-ti];for(const m of teamOf(ti))m.mor=(m.mor??1)+(1-(m.mor??1))*0.05*(5*TS/60);if(losingT[ti])moraleTeam(ti,-(clock()>75*60?0.008:0.004)*(5*TS/60),true);}
      for(const e of E)refresh(e);
      if(tick%600===0)moraleTrace.push([Math.round(clock()/60),...[0,1].map(ti=>+(teamOf(ti).reduce((v,m)=>v+(m.mor??1),0)/teamOf(ti).length).toFixed(3))]);for(const t of T)t.lossE=(t.lossE||0)*0.992;}   // 압박 체감은 1분에 약 10%씩 줄어듦   // 체력 반영 능력치는 5초마다(속도 최적화)
    if(tick%7200===0)conditionHistory.push({minute:Math.round(tick/600*TS),values:E.map(e=>+e.stam.toFixed(2))});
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
      else if(o.dribbleRun?.kind==='breakthrough'&&tick-o.dribbleRun.start<(o.dribbleRun.contested?45:23)&&o.cool<=0)o.cool=1;
      else if(o.dribbleRun&&o.dribbleRun.kind!=='breakthrough'&&tick-o.dribbleRun.start<18&&o.cool<=0)o.cool=1;
      else if (o.cool <= 0 || (!o.dribbleRun && nd<1.3 && o.cool>5 && !B.inHands && rng.chance(0.09+0.15*o.n.decisions))) {
        if (B.inHands || (o.isGk && B.setPiece)) gkDistribute(o);
        else execute(o, decide(o));
      }
    }
    for (const e of E) { if (e.noTouch > 0) e.noTouch--; move(e); }
    tackles();
    ballPhysics();
    controlCheck();
    boundary();
    for(const e of E)if(e.dribbleRun){if(B.owner!==e.idx&&!(B.ctrl&&B.ctrl.idx===e.idx&&e.knockRun))endDribble(e,"lost");else if(B.owner===e.idx)updateTakeOn(e);}
    if (frames && tick % FRAME_EVERY === 0) record();
    if (onProgress && tick % 3000 === 0) onProgress(tick / totalEst);
  }
  closePendingPass('end');for(const e of E)if(e.dribbleRun)endDribble(e,'end');
  ev('end', { score: [...score] });
  if (subLog.length) {   // 교체가 있었으면 이벤트의 선수 번호(슬롯)를 그 시점의 기록 번호로 바꿈
    const cur = E.map(e => e.idx), KEYS = ['p', 'r', 'a', 'v', 's'];
    for (const v of events) {
      if (v.type === 'sub') { cur[v.slotE] = v.in; continue; }
      for (const k of KEYS) if (typeof v[k] === 'number' && v[k] >= 0 && v[k] < 22) v[k] = cur[v[k]];
    }
  }
  const finalOf = (arr, i) => { if (i in arr) return arr[i]; const sl = curR.indexOf(i); return sl >= 0 ? null : 0; };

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
    decisionStats, offBall, moraleTrace, timeScale: TS,
    distance: roster.map((r, i) => finalOf(distOut, i) ?? Math.round(E[curR.indexOf(i)].dist)),
    stamina: roster.map((r, i) => finalOf(stamOut, i) ?? Math.round(E[curR.indexOf(i)].stam)), subs: subLog, conditionHistory, effectiveAttrs:E.map(e=>Object.fromEntries(ATTR_KEYS.map(k=>[k,+(e.n[k]*100).toFixed(2)]))),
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
