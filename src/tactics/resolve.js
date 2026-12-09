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
  for (const k in w) { s += (player.attrs[k]+(player.bonusAttrs?.[k]||0)*(player.attrScale===100?1:1.2)) * w[k]; t += w[k]; }
  return s / t;
}
export function roleStars(player, roleId) {
  return clamp(Math.round(((roleScore(player, roleId) * (player.attrScale===100?1.2:1) - 50) / 10) * 2) / 2, 0.5, 5);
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
  const base = overall(Object.fromEntries(Object.entries(player.attrs).map(([k,v])=>[k,v+(player.bonusAttrs?.[k]||0)*(player.attrScale===100?1:1.2)])), pos);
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
    if (!prefer || prefer === 'bal') {
      // 기본(균형) 선택 보정: 가장 수비적인 역할로만 채워지지 않게
      if (r.group === 'FB' || r.group === 'WB') s += ((r.base.attack || 3) - 1) * 0.6;
      if (r.group === 'W' || r.group === 'AM') s += (r.base.defend || 2) * 0.8;
      if (r.group === 'CM') s += Math.max(0, r.vec.fwd) * 1.2;
      if (r.group === 'CB' && r.name === '커버') s -= 1;
    }
    if (s > bs) { bs = s; best = r; }
  }
  return best.id;
}
// 같은 줄 중앙 MF·수비형 MF가 같은 역할이면 두 번째 선수는 다른 성격의 역할로 (예: 딥라잉 + 박스투박스)
function diversify(roles, slots, players, formName) {
  const out = roles.slice();
  for (const grp of ['CM', 'DM']) {
    const idx = slots.map((s, i) => i).filter(i => ROLES[out[i]].group === grp);
    if (idx.length < 2) continue;
    const seen = new Set();
    for (const i of idx.sort((a, b) => roleScore(players[b], out[b]) - roleScore(players[a], out[a]))) {
      if (!seen.has(out[i])) { seen.add(out[i]); continue; }
      const prevFwd = Math.max(...[...seen].map(id => ROLES[id].vec.fwd));
      const list = rolesForPos(slots[i].pos, backCountOf(formName), false).filter(r => !seen.has(r.id));
      let best = null, bs = -1e9;
      for (const r of list) { const sc = roleScore(players[i], r.id) + (prevFwd < 0.5 ? r.vec.fwd * 3 : -Math.abs(r.vec.fwd) * 2); if (sc > bs) { bs = sc; best = r; } }
      if (best) { out[i] = best.id; seen.add(best.id); }
    }
  }
  return out;
}
// 센터백 역할 섞기: 같은 수비 전용 역할 둘 대신 패스 좋은 선수를 볼 플레잉 디펜더로
function mixCentreBacks(roles, slots, players, formName) {
  const cb = slots.map((s, i) => i).filter(i => /^DC/.test(slots[i].pos));
  if (cb.length < 2 || backCountOf(formName) !== 4) return roles;
  if (cb.some(i => ROLES[roles[i]].name === '볼 플레잉 디펜더' || ROLES[roles[i]].name === '리베로')) return roles;
  const bpd = rolesForPos('DC', 4, true).find(r => r.name === '볼 플레잉 디펜더');
  if (!bpd) return roles;
  const pass = p => p.attrs.passing + p.attrs.vision + p.attrs.composure + p.attrs.firstTouch;
  const best = cb.slice().sort((a, b) => pass(players[b]) - pass(players[a]))[0];
  const out = roles.slice(); out[best] = bpd.id;
  return out;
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
    roles: diversify(mixCentreBacks(slots.map((s, i) => defaultRole(byId[lineup[i]], s.pos, formName, prefer)), slots, lineup.map(id => byId[id]), formName), slots, lineup.map(id => byId[id]), formName),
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
    const a = player.attrs, avg = (...ks) => ks.reduce((s, k) => s + a[k] + (player.bonusAttrs?.[k]||0)*(player.attrScale===100?1:1.2), 0) / ks.length;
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
// 공격 시 = 상대 수비가 갖춰진 뒤의 공략 형태(공이 상대 진영 75m 근처일 때 기준 위치)
// 수비 시 = 블록 모양(상대 공 위치에 따라 엔진이 블록 전체를 이동)
export const LANE_Y = [7, 20, 34, 48, 61];
export const LANE_NAME = ['왼쪽 측면', '왼쪽 하프스페이스', '중앙', '오른쪽 하프스페이스', '오른쪽 측면'];
const FRONT5 = [[77, 7, 'W'], [80, 20, 'H'], [83, 34, 'C'], [80, 48, 'H'], [77, 61, 'W']];
const ATT_TPL = {
  '2-3-5': { pen: 0, pts: [[51, 24, 'B'], [51, 44, 'B'], [62, 21, 'M'], [60, 34, 'M'], [62, 47, 'M'], ...FRONT5] },
  '3-2-5': { pen: 0, pts: [[50, 16, 'B'], [49, 34, 'B'], [50, 52, 'B'], [62, 27, 'M'], [62, 41, 'M'], ...FRONT5] },
  '4-2-4': { pen: 9, pts: [[47, 11, 'B'], [46, 27, 'B'], [46, 41, 'B'], [47, 57, 'B'], [61, 27, 'M'], [61, 41, 'M'], [77, 9, 'W'], [81, 27, 'H'], [81, 41, 'H'], [77, 59, 'W']] },
};
const LINE_OF = { B: 0, M: 1, W: 2, H: 2, C: 2 };
const ATT_PREF = { CB: 0, FB: 0.75, WB: 1.5, DM: 0.85, CM: 1.15, WM: 1.6, AM: 1.85, W: 2, ST: 2.1 };
// 공격 시 얼마나 앞줄로 가려는지 (0 뒷줄 ~ 2 최전방)
function attPref(role, e) {
  if (role.name === '하프백') return -0.2;
  if (/인버티드 (풀백|윙백)/.test(role.name)) return 1.05;
  return ATT_PREF[role.group] + (role.group === 'CB' ? 0.3 : 0.45) * role.vec.fwd + 0.12 * (e.attack - 3);
}
function autoAttack(slots, roles, eff, tm) {
  const idx = slots.map((s, i) => i).filter(i => slots[i].pos !== 'GK');
  const info = idx.map(i => {
    const role = ROLES[roles[i]], e = eff[i], s = slots[i];
    const side = clamp(Math.abs(s.y - 34) / 26, 0, 1);
    const wp = clamp(side * (1 - (e.width - 1) / 4 * 0.85) + (role.group === 'CM' && role.vec.inside < 0 ? 0.15 : 0), 0, 1);
    return { i, role, g: role.group, p: attPref(role, e), wp, s };
  });
  let best = null;
  for (const [name, tpl] of Object.entries(ATT_TPL)) {
    const cost = info.map(q => tpl.pts.map(([x, y, lane]) => {
      const line = LINE_OF[lane];
      let c = Math.abs(q.p - line) * 18 + Math.abs(q.s.y - y) * 0.25;
      if ((q.s.y - 34) * (y - 34) < -40) c += 12;                        // 반대편 측면으로 넘어가지 않게
      if (lane === 'W') c += (1 - q.wp) * 14 + (q.g === 'ST' ? 10 : 0);
      if (lane === 'H') c += Math.max(0, q.wp - 0.6) * 15;
      if (lane === 'C') c += q.g === 'ST' ? 0 : q.g === 'AM' ? 4 : 9;
      if (q.g === 'CB' && line >= 1) c += 15;
      return c;
    }));
    const asg = hungarian(cost);
    const total = asg.reduce((s, j, k) => s + cost[k][j], 0) + tpl.pen;
    if (!best || total < best.total) best = { name, tpl, asg, total };
  }
  const pos = {}, notes = [];
  info.forEach((q, k) => {
    const [x, y, lane] = best.tpl.pts[best.asg[k]];
    const e = eff[q.i];
    pos[q.i] = { x: x + clamp((e.attack - 3) * 1.2, -3, 3), y: 34 + (y - 34) * (0.86 + 0.07 * (tm.attWidth - 1)), lane };
    if (LINE_OF[lane] === 2 && q.p < (lane === 'W' ? 1.0 : 1.35)) {
      const li = LANE_Y.reduce((b, ly, n) => Math.abs(ly - y) < Math.abs(LANE_Y[b] - y) ? n : b, 0);
      notes.push({ mode: 'att', slot: q.i, text: `${LANE_NAME[li]} 담당 공격수 없음 — ${q.role.name}이(가) 올라가서 메움` });
    }
  });
  return { name: best.name, pos, notes };
}
function autoDefend(slots, roles, eff, tm) {
  const idx = slots.map((s, i) => i).filter(i => slots[i].pos !== 'GK');
  const isWB = i => /^WB/.test(slots[i].pos);
  let back = idx.filter(i => slots[i].x < 30);
  if (back.length === 3) back = back.concat(idx.filter(i => isWB(i) && !back.includes(i)));
  const rest = idx.filter(i => !back.includes(i));
  let front = rest.filter(i => /^ST/.test(slots[i].pos));
  // 수비 가담이 가장 낮은 공격 역할만 위에 남김
  const lazy = rest.filter(i => !front.includes(i) && /^AM/.test(slots[i].pos) && eff[i].defend <= 1.6);
  front = front.concat(lazy.sort((a, b) => eff[a].defend - eff[b].defend)).slice(0, 2);
  if (!front.length) { const am = rest.filter(i => /^AM/.test(slots[i].pos)).sort((a, b) => eff[a].defend - eff[b].defend); if (am.length) front = [am[0]]; }
  let mid = rest.filter(i => !front.includes(i));
  const pos = {};
  const byY = arr => arr.slice().sort((a, b) => slots[a].y - slots[b].y);
  const spread = (arr, x, gap) => byY(arr).forEach((i, k) => { pos[i] = { x, y: 34 + (k - (arr.length - 1) / 2) * gap }; });
  spread(back, 20, back.length >= 5 ? 11.5 : back.length === 4 ? 14 : 12);
  let rows = [back.length];
  const dms = mid.filter(i => /^DM/.test(slots[i].pos));
  if (mid.length === 5 && dms.length === 1) { pos[dms[0]] = { x: 28, y: 34 }; spread(mid.filter(i => i !== dms[0]), 36, 13); rows.push(1, 4); }
  else { spread(mid, 35, mid.length >= 5 ? 11 : mid.length === 4 ? 13 : 12); rows.push(mid.length); }
  if (front.length === 2 && front.some(i => /^AMC/.test(slots[i].pos)) && front.some(i => /^ST/.test(slots[i].pos))) {
    for (const i of front) pos[i] = /^ST/.test(slots[i].pos) ? { x: 50, y: 34 } : { x: 43, y: 34 };
    rows.push(1, 1);
  } else if (front.length) { spread(front, 49, 13); rows.push(front.length); }
  for (const i of idx) {
    const e = eff[i];
    pos[i] = { x: pos[i].x - (e.defend - 3) * 0.8 + (e.press - 3) * 0.6, y: 34 + (pos[i].y - 34) * (0.9 + 0.05 * (tm.defWidth - 3)) };
  }
  return { name: rows.join('-'), pos };
}

export function phasePositions(t, players) {
  const slots = slotsOf(t.formation);
  const tm = t.team;
  const eff = slots.map((s, i) => effectiveSliders(t, i, players[i]));
  const autoA = autoAttack(slots, t.roles, eff, tm), autoD = autoDefend(slots, t.roles, eff, tm);
  const out = slots.map((s, i) => {
    const e = eff[i];
    if (s.pos === 'GK') return { base: { x: s.x, y: s.y }, att: { x: 9 + (e.attack - 1) * 1.5, y: 34 }, def: { x: 5, y: 34 } };
    const a = autoA.pos[i], d = autoD.pos[i];
    return { base: { x: s.x, y: s.y }, att: { x: clamp(a.x, 14, 90), y: clamp(a.y, 3, 65), lane: a.lane }, def: { x: clamp(d.x, 10, 70), y: clamp(d.y, 4, 64) } };
  });
  const msgs = [];
  const notes = t.attackShape === 'auto' || !ATTACK_SHAPES[t.attackShape] ? autoA.notes : [];
  for (const [mode, key, table] of [['att', 'attackShape', ATTACK_SHAPES], ['def', 'defendShape', DEFEND_SHAPES]]) {
    const shapeName = t[key];
    if (!shapeName || shapeName === 'auto' || !table[shapeName]) continue;
    const rows = table[shapeName];
    const pts = shapePoints(rows, mode);
    const outIdx = out.map((o, i) => i).filter(i => slots[i].pos !== 'GK');
    const cost = outIdx.map(i => pts.map(p => {
      let c=Math.hypot(out[i][mode].x-p.x,(out[i][mode].y-p.y)*1.3);
      if(mode==='att' && rows.at(-1)===5){
        const role=ROLES[t.roles[i]], front=p.x>80;
        if(!front && (role.name==='메짤라'||role.name==='인사이드 포워드'||role.name==='윙어'||role.name==='윙백'||role.group==='ST')) c+=24;
        if(front && (role.name==='박스투박스'||role.name==='중앙 MF') ) c+=18;
      }
      if(mode==='att' && rows.at(-1)>=4 && p.x>80){
        const role=ROLES[t.roles[i]], wide=Math.abs(p.y-34)>19, middle=Math.abs(p.y-34)<5;
        if(role.name==='윙어') c+=wide? -12:15;
        if(role.name==='메짤라'||role.name==='인사이드 포워드'||role.name==='인버티드 윙어') c+=wide||middle?28:-18;
        if(role.group==='ST') c+=wide?22:middle?-14:0;
        if(/윙백/.test(role.name)&&!role.name.includes('인버티드'))c+=wide?-20:25;
      }
      return c;
    }));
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
      out[i][mode] = { x: clamp(nx, 10, 92), y: clamp(ny, 3, 65), ...(mode==='att' ? {lane: rowOf[asg[k]]===rows.length-1 ? (Math.abs(p.y-34)>19?'W':Math.abs(p.y-34)>4?'H':'C') : 'M'} : {}) };
    });
  }
  return { slots, pos: out, eff, msgs, notes, auto: { att: autoA.name, def: autoD.name } };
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
  const rest = outfield.filter(p => p.att.x < 66).length;   // 공격 정착 시 뒷줄·중간 줄(앞선 5명 제외)
  // 전환 부담: 공격 정착 위치에서 공을 잃었을 때 중간 블록(뒷줄 33m)의 수비 자리까지 돌아가는 평균 거리
  const minDef = Math.min(...outfield.map(p => p.def.x));
  const trans = outfield.reduce((s, p) => s + Math.hypot(p.att.x - (p.def.x - minDef + 33), p.att.y - p.def.y), 0) / outfield.length;
  const load = eff.reduce((s, e, i) => s + (slots[i].pos === 'GK' ? 0 : (e.attack + e.defend + e.press) / 3), 0) / 10;
  const defs = players.filter((p, i) => /^D|WB/.test(slots[i].pos) && slots[i].pos !== 'GK');
  const defPace = defs.reduce((s, p) => s + (p.attrs.pace + p.attrs.acceleration) / 2, 0) / Math.max(1, defs.length);
  const behind = (t.team.line - 1) * 18 + (t.team.offsideTrap ? 6 : 0) - (defPace - (players[0]?.attrScale===100?70/1.2:70));
  return {
    rest, restLevel: rest >= 5 ? 'ok' : rest === 4 ? 'warn' : 'bad',
    transition: trans, transLevel: trans < 26 ? 'ok' : trans < 32 ? 'warn' : 'bad',
    load, loadLevel: load < 3.2 ? 'ok' : load < 3.8 ? 'warn' : 'bad',
    behind, behindLevel: behind < 20 ? 'ok' : behind < 40 ? 'warn' : 'bad',
    defPace: Math.round(defPace),
  };
}
