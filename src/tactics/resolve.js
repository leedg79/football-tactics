// 전술 해석 — 역할 → 성향 → 세부 조정 → 프리롤 → 팀 지시 순으로 선수별 실제 값을 만든다
import { ROLES, SLIDERS, ROLE_ONLY, rolesForPos, roleGroupForPos } from '../data/roles.js';
import { KEY_ATTRS, keyGroupOfPos, overall } from '../data/attributes.js';
import { slotsOf, FORMATION_BY_NAME, ATTACK_SHAPES, DEFEND_SHAPES, shapePoints, hungarian, posGroup } from '../data/formations.js';
import { clamp } from '../core/rng.js';

export const DEFAULT_TEAM_INSTR = {
  // 공격
  buildUp: 'mixed', tempo: 3, attWidth: 3, directness: 3, focus: 'mixed', shootPref: 3, runsBehind: false, creative: false,
  // 전환
  onLoss: 'balance', onWin: 'balance', gkDist: 'mixed',
  // 수비
  line: 3, pressLine: 'mid', pressIntensity: 3, triggers: ['backPass'], defWidth: 3, funnel: 'wide', marking: 'zonal', tackling: 'normal', offsideTrap: false,
};

// ── 역할 적합도 ──────────────────────────────────────────────
const SLIDER_ATTRS = {
  attack: ['offTheBall'], runs: ['offTheBall', 'pace', 'acceleration'], shoot: ['finishing', 'longShots', 'composure'],
  dribble: ['dribbling', 'agility', 'flair'], passRisk: ['vision', 'passing', 'flair'], drop: ['firstTouch', 'passing', 'technique'],
  press: ['workRate', 'aggression', 'stamina'], defend: ['tackling', 'marking', 'positioning', 'teamwork'],
  hold: ['strength', 'balance', 'firstTouch'], cross: ['crossing'], tackle: ['tackling'],
};
const GROUP_KEY = { ST: 'ST', W: 'W', AM: 'AM', CM: 'CM', DM: 'DM', WM: 'W', CB: 'CB', FB: 'FB', WB: 'FB', GK: 'GK' };

export function roleWeights(role) {
  const w = {};
  const add = (k, v) => { w[k] = (w[k] || 0) + v; };
  const kw = KEY_ATTRS[GROUP_KEY[role.group]];
  for (const k in kw) add(k, kw[k] * 0.6);
  if (role.group === 'GK') {
    if (role.base.attack >= 4) { add('rushingOut', 3); add('pace', 1.5); add('oneOnOne', 1); }
    if (role.base.drop >= 3) { add('kicking', 2); add('passing', 2); add('composure', 1.5); add('firstTouch', 1); }
    return w;
  }
  for (const s in SLIDER_ATTRS) {
    const v = role.base[s];
    if (v == null) continue;
    const g = Math.max(0, v - 2.5);
    if (g) for (const a of SLIDER_ATTRS[s]) add(a, g);
  }
  return w;
}
export function roleScore(player, roleId) {
  const role = ROLES[roleId]; if (!role) return 0;
  const w = roleWeights(role); let s = 0, t = 0;
  for (const k in w) { s += player.attrs[k] * w[k]; t += w[k]; }
  return s / t;
}
export function roleStars(player, roleId) {
  return clamp(Math.round(((roleScore(player, roleId) - 50) / 10) * 2) / 2, 0.5, 5);
}
export function bestRoles(player, pos, backCount = 4, isCentre = true, n = 3) {
  return rolesForPos(pos, backCount, isCentre)
    .map(r => ({ id: r.id, name: r.name, stars: roleStars(player, r.id), score: roleScore(player, r.id) }))
    .sort((a, b) => b.score - a.score).slice(0, n);
}

// ── 숙련도 ─────────────────────────────────────────────────
export function profAt(player, pos) { return player.prof[posGroup(pos)] || 1; }
export function profLevel(v) { return v >= 18 ? '숙련' : v >= 15 ? '우수' : v >= 12 ? '보통' : v >= 8 ? '미흡' : '불가'; }
export function effectiveOvr(player, pos) {
  const base = overall(player.attrs, pos);
  const pr = profAt(player, pos);
  return Math.round(base * (pr >= 18 ? 1 : pr >= 15 ? 0.96 : pr >= 12 ? 0.9 : pr >= 8 ? 0.8 : 0.65));
}

// ── 전술 기본값 ─────────────────────────────────────────────
export function backCountOf(formName) {
  const f = FORMATION_BY_NAME[formName]; return f ? f.group === 5 ? 3 : f.group : 4;
}
export function slotMeta(formName, i) {
  const slots = slotsOf(formName); const pos = slots[i].pos;
  return { pos, backCount: backCountOf(formName), isCentre: pos === 'DC' };
}

// 11자리에 선수 배정 — 헝가리안으로 (자리별 실효 OVR 합 최대)
export function autoLineup(team, formName, exclude = []) {
  const slots = slotsOf(formName);
  const pool = team.players.filter(p => !exclude.includes(p.id));
  const n = Math.max(slots.length, pool.length);
  const cost = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    for (let j = 0; j < n; j++) row.push(i < slots.length && j < pool.length ? 200 - effectiveOvr(pool[j], slots[i].pos) : (i < slots.length ? 1000 : 0));
    cost.push(row);
  }
  const asg = hungarian(cost);
  return slots.map((s, i) => pool[asg[i]].id);
}

export function defaultRole(player, pos, formName, prefer = null) {
  const m = { backCount: backCountOf(formName), isCentre: pos === 'DC' };
  const list = rolesForPos(pos, m.backCount, m.isCentre);
  let best = list[0], bs = -1;
  for (const r of list) {
    let s = roleScore(player, r.id);
    if (prefer === 'att') s += (r.base.attack || 3) * 1.2;
    if (prefer === 'def') s += (r.base.defend || 3) * 1.2;
    if (s > bs) { bs = s; best = r; }
  }
  return best.id;
}
export function defaultDuty(roleId, prefer = 'bal') {
  const d = ROLES[roleId].duties;
  if (d.includes(prefer)) return prefer;
  return d.includes('bal') ? 'bal' : d[0];
}

export function makeTactic(team, formName = '4-3-3 원볼란치', prefer = null) {
  const lineup = autoLineup(team, formName);
  const slots = slotsOf(formName);
  const byId = Object.fromEntries(team.players.map(p => [p.id, p]));
  return {
    name: 'A 기본 전술',
    formation: formName,
    lineup,
    roles: slots.map((s, i) => defaultRole(byId[lineup[i]], s.pos, formName, prefer)),
    duties: slots.map((s, i) => null),
    free: slots.map(() => false),
    detail: slots.map(() => ({})),
    attackShape: 'auto',
    defendShape: 'auto',
    team: { ...DEFAULT_TEAM_INSTR },
  };
}
export function fillDuties(t, prefer = 'bal') {
  t.duties = t.roles.map((r, i) => t.duties[i] || defaultDuty(r, prefer));
  return t;
}

// 포메이션 바꾸기 — 가까운 자리로 선수 이동, 역할은 새 자리에 맞게
export function changeFormation(team, t, formName) {
  const oldSlots = slotsOf(t.formation), newSlots = slotsOf(formName);
  const n = newSlots.length;
  const cost = newSlots.map(() => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const ns = newSlots[i], os = oldSlots[j];
    cost[i][j] = Math.hypot(ns.x - os.x, ns.y - os.y) + (((ns.pos === 'GK') !== (os.pos === 'GK')) ? 999 : 0);
  }
  const asg = hungarian(cost);
  const byId = Object.fromEntries(team.players.map(p => [p.id, p]));
  const lineup = asg.map(j => t.lineup[j]);
  const roles = newSlots.map((s, i) => {
    const old = t.roles[asg[i]];
    const ok = rolesForPos(s.pos, backCountOf(formName), s.pos === 'DC').some(r => r.id === old);
    return ok ? old : defaultRole(byId[lineup[i]], s.pos, formName);
  });
  return {
    ...t, formation: formName, lineup, roles,
    duties: roles.map((r, i) => (ROLES[r].duties.includes(t.duties[asg[i]]) ? t.duties[asg[i]] : defaultDuty(r))),
    free: asg.map((j, i) => t.free[j] && newSlots[i].pos !== 'GK'),
    detail: asg.map(j => ({ ...t.detail[j] })),
  };
}

// ── 선수별 실제 수치 ────────────────────────────────────────
const n = v => (v - 1) / 4;
export function effectiveSliders(t, i, player) {
  const role = ROLES[t.roles[i]];
  const isGk = role.group === 'GK';
  const e = {};
  for (const k of SLIDERS) e[k] = role.base[k] ?? 3;
  e.overlap = t.detail[i]?.overlap || role.overlap;

  if (t.free[i] && !isGk) {
    const a = player.attrs, avg = (...ks) => ks.reduce((s, k) => s + a[k], 0) / ks.length;
    const to5 = v => clamp(1 + (v - 50) / 15, 1, 5);
    e.attack = to5(avg('offTheBall', 'workRate')); e.defend = to5(avg('teamwork', 'workRate')); e.press = to5(avg('aggression', 'workRate'));
    e.runs = to5(avg('offTheBall', 'anticipation')); e.drop = to5(avg('vision', 'firstTouch')); e.passRisk = to5(avg('flair', 'vision'));
    e.shoot = to5(avg('finishing', 'longShots', 'flair')); e.dribble = to5(avg('dribbling', 'flair')); e.freedom = 5;
  } else {
    const duty = t.duties[i] || 'bal';
    const d = duty === 'att' ? 1 : duty === 'def' ? -1 : 0;
    if (isGk) { e.attack += d; e.drop += d; }
    else { e.attack += d; e.runs += d; e.shoot += d; e.passRisk += d; e.defend -= d; }
    for (const k in t.detail[i] || {}) if (k !== 'overlap' && !ROLE_ONLY.includes(k)) e[k] = t.detail[i][k];
    for (const k in role.locks) e[k] = clamp(e[k], role.locks[k][0], role.locks[k][1]);
  }
  // 팀 지시 보정
  const tm = t.team;
  e.press += (tm.pressIntensity - 3) * 0.5 + (tm.pressLine === 'high' ? 0.4 : tm.pressLine === 'low' ? -0.4 : 0);
  e.passRisk += (tm.directness - 3) * 0.4 + (tm.creative ? 0.4 : 0);
  e.shoot += (tm.shootPref - 3) * 0.5;
  if (tm.runsBehind) e.runs += 0.6;
  if (tm.tackling === 'aggressive') e.tackle += 0.8; else if (tm.tackling === 'careful') e.tackle -= 0.8;
  for (const k of SLIDERS) e[k] = clamp(e[k], 1, 5);
  return e;
}

// ── 국면 위치 ───────────────────────────────────────────────
export function phasePositions(t, players) {
  const slots = slotsOf(t.formation);
  const tm = t.team;
  const eff = slots.map((s, i) => effectiveSliders(t, i, players[i]));
  const out = slots.map((s, i) => {
    const role = ROLES[t.roles[i]], e = eff[i], v = role.vec;
    if (s.pos === 'GK') return { base: { x: s.x, y: s.y }, att: { x: 9 + (e.attack - 1) * 1.5, y: 34 }, def: { x: 5, y: 34 } };
    const side = s.y < 30 ? -1 : s.y > 38 ? 1 : 0;
    // 공격 시
    let ax = s.x + 8 + v.fwd * (3 + 3.2 * (e.attack - 1)) + (e.runs - 3) * 1.5 - (e.drop - 3) * 2;
    let ay = s.y;
    if (side) {
      const inward = v.inside * (e.width - 1) / 4;      // 0 측면 유지 ~ 1 안쪽
      const toLine = (1 - inward);
      const wideY = side < 0 ? 5 : 63;
      ay = s.y + (wideY - s.y) * 0.5 * toLine * (e.attack >= 3 ? 1 : 0.4) + (34 - s.y) * inward * 0.55;
    }
    if (role.name === '하프백') { ax = 24; ay = 34; }
    ay = 34 + (ay - 34) * (0.86 + 0.07 * (tm.attWidth - 1));
    // 수비 시
    let dx = s.x - 3 - (e.defend - 3) * 2.2 + (e.press - 3) * 1.2;
    let dy = 34 + (s.y - 34) * (0.78 + 0.05 * (tm.defWidth - 1));
    if (role.group === 'WB' || (role.group === 'FB' && slots.length && s.pos.startsWith('WB'))) dx = Math.min(dx, 24);
    return { base: { x: s.x, y: s.y }, att: { x: clamp(ax, 14, 90), y: clamp(ay, 3, 65) }, def: { x: clamp(dx, 10, 70), y: clamp(dy, 4, 64) } };
  });
  const msgs = [];
  for (const [mode, key, table] of [['att', 'attackShape', ATTACK_SHAPES], ['def', 'defendShape', DEFEND_SHAPES]]) {
    const shapeName = t[key];
    if (!shapeName || shapeName === 'auto' || !table[shapeName]) continue;
    const rows = table[shapeName];
    const pts = shapePoints(rows, mode);
    const outIdx = out.map((o, i) => i).filter(i => slots[i].pos !== 'GK');
    const cost = outIdx.map(i => pts.map(p => Math.hypot(out[i][mode].x - p.x, (out[i][mode].y - p.y) * 1.3)));
    const asg = hungarian(cost);
    // 줄 번호
    const rowOf = []; rows.forEach((c, r) => { for (let k = 0; k < c; k++) rowOf.push(r); });
    const autoSorted = [...outIdx].sort((a, b) => out[a][mode].x - out[b][mode].x);
    outIdx.forEach((i, k) => {
      const p = pts[asg[k]];
      const e = eff[i];
      const nx = p.x + (mode === 'att' ? (e.attack - 3) * 1.25 : -(e.defend - 3) * 1.25);
      const ny = p.y + (slots[i].y < 34 ? -1 : 1) * (mode === 'att' ? (3 - e.width) : 0);
      const autoRow = rowOf[autoSorted.indexOf(i)];
      const diff = Math.abs(autoRow - rowOf[asg[k]]);
      const moved = Math.hypot(out[i][mode].x - nx, out[i][mode].y - ny);
      if (diff >= 2 || (diff === 1 && moved > 14)) msgs.push({ mode, slot: i, sev: diff >= 2 ? 'severe' : 'minor', moved: Math.round(moved) });
      out[i][mode] = { x: clamp(nx, 10, 92), y: clamp(ny, 3, 65) };
    });
  }
  return { slots, pos: out, eff, msgs };
}

// 불일치 비용 (능력치 보정값) — 숙련도 15 이상이면 절반
export function mismatchPenalty(sev, prof) {
  const half = prof >= 15 ? 0.5 : 1;
  if (sev === 'severe') return { decisions: -10 * half, positioning: -10 * half, concentration: -10 * half, teamwork: -6 * half, displace: 1 + 0.3 * half };
  if (sev === 'minor') return { decisions: -4 * half, positioning: -4 * half, displace: 1 };
  return null;
}

// 미리보기 지표 — 5 이상 정상, 4 주의, 3 이하 위험 (휴식 수비 기준)
export function tacticMetrics(t, players) {
  const { pos, eff, slots } = phasePositions(t, players);
  const outfield = pos.filter((p, i) => slots[i].pos !== 'GK');
  const rest = outfield.filter(p => p.att.x < 46).length;
  const trans = outfield.reduce((s, p) => s + Math.hypot(p.att.x - p.def.x, p.att.y - p.def.y), 0) / outfield.length;
  const load = eff.reduce((s, e, i) => s + (slots[i].pos === 'GK' ? 0 : (e.attack + e.defend + e.press) / 3), 0) / 10;
  const defs = players.filter((p, i) => /^D|WB/.test(slots[i].pos) && slots[i].pos !== 'GK');
  const defPace = defs.reduce((s, p) => s + (p.attrs.pace + p.attrs.acceleration) / 2, 0) / Math.max(1, defs.length);
  const behind = (t.team.line - 1) * 18 + (t.team.offsideTrap ? 6 : 0) - (defPace - 70);
  return {
    rest, restLevel: rest >= 5 ? 'ok' : rest === 4 ? 'warn' : 'bad',
    transition: trans, transLevel: trans < 18 ? 'ok' : trans < 24 ? 'warn' : 'bad',
    load, loadLevel: load < 3.2 ? 'ok' : load < 3.8 ? 'warn' : 'bad',
    behind, behindLevel: behind < 20 ? 'ok' : behind < 40 ? 'warn' : 'bad',
    defPace: Math.round(defPace),
  };
}
