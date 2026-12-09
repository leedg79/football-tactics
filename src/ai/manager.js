// AI 감독 — 팀 컬러(라인 강조 + 스타일)와 선수 구성을 보고 포메이션·역할·팀 지시를 스스로 고른다
import { FORMATIONS } from '../data/formations.js';
import { makeTactic, autoLineup, effectiveOvr, fillDuties, DEFAULT_TEAM_INSTR } from '../tactics/resolve.js';
import { slotsOf } from '../data/formations.js';
import { makeRng } from '../core/rng.js';
import { ROLES } from '../data/roles.js';

const LIKES = {
  att: { '4-3-3 원볼란치': 6, '4-2-3-1': 4, '3-4-3': 5, '4-3-3 더블': 3, '3-4-2-1': 3, '4-4-2 다이아': 2, '4-2-2-2': 3 },
  bal: { '4-4-2': 4, '4-2-3-1': 5, '4-3-3 더블': 4, '4-1-4-1': 3, '3-5-2': 2, '4-3-1-2': 2 },
  def: { '5-4-1': 6, '4-5-1': 5, '5-3-2': 5, '4-1-4-1': 4, '4-4-2': 3, '5-2-3': 2 },
};

export function chooseFormation(team, seed = 7) {
  const rng = makeRng(seed);
  const likes = LIKES[team.teamColor.line] || LIKES.bal;
  let best = null;
  for (const f of FORMATIONS) {
    const ids = autoLineup(team, f.name);
    const slots = slotsOf(f.name);
    const byId = Object.fromEntries(team.players.map(p => [p.id, p]));
    const fit = ids.reduce((s, id, i) => s + effectiveOvr(byId[id], slots[i].pos), 0) / 11;
    const score = fit + (likes[f.name] || 0) * 0.8 + rng.next() * 1.5;
    if (!best || score > best.score) best = { name: f.name, score, fit };
  }
  return best.name;
}

export function teamInstructionsFor(color, rng = makeRng(1)) {
  const t = { ...DEFAULT_TEAM_INSTR };
  const { line, style } = color;
  // 공격 폭·템포는 팀마다 무작위(2~4)
  t.attWidth = 2 + Math.floor(rng.next() * 3); t.tempo = 2 + Math.floor(rng.next() * 3);
  if (line === 'att') Object.assign(t, { line: 4, pressLine: 'high', pressIntensity: 4, shootPref: 4, onLoss: 'counterpress', runsBehind: true });
  if (line === 'def') Object.assign(t, { line: 2, pressLine: 'low', pressIntensity: 2, onLoss: 'regroup', onWin: 'counter', directness: 4 });
  if (style === 'possession') Object.assign(t, { buildUp: 'short', tempo: 2, directness: 2, onWin: 'keep', gkDist: 'short', creative: true });
  if (style === 'counter') Object.assign(t, { tempo: 5, directness: 5, onWin: 'counter', runsBehind: true, gkDist: 'long', buildUp: 'long' });
  if (style === 'press') Object.assign(t, { pressLine: 'high', pressIntensity: 5, onLoss: 'counterpress', line: Math.max(t.line, 4), triggers: ['backPass', 'badTouch', 'sidePass'] });
  if (style === 'physical') Object.assign(t, { buildUp: 'long', directness: 4, tackling: 'aggressive', gkDist: 'long' });
  return t;
}

// 임무 배분: 균형 = 공격 임무 3명·수비 임무 3명, 수비형 = 수비 +1·공격 −1, 공격형 = 반대(나머지는 균형)
function assignDuties(t, line) {
  const slots = slotsOf(t.formation);
  const can = (i, d) => !!ROLES[t.roles[i]]?.duties.includes(d);
  const nAtt = line === 'att' ? 4 : line === 'def' ? 2 : 3, nDef = line === 'att' ? 2 : line === 'def' ? 4 : 3;
  const field = slots.map((s, i) => ({ i, x: s.x })).filter(o => slots[o.i].pos !== 'GK');
  t.duties = slots.map((s, i) => (can(i, 'bal') ? 'bal' : ROLES[t.roles[i]]?.duties[0] || 'bal'));
  let a = 0; for (const o of [...field].sort((p, q) => q.x - p.x)) { if (a >= nAtt) break; if (can(o.i, 'att')) { t.duties[o.i] = 'att'; a++; } }
  let d = 0; for (const o of [...field].sort((p, q) => p.x - q.x)) { if (d >= nDef) break; if (t.duties[o.i] !== 'att' && can(o.i, 'def')) { t.duties[o.i] = 'def'; d++; } }
}

export function aiTactic(team, seed = 7) {
  const form = chooseFormation(team, seed);
  const line = team.teamColor.line;
  const prefer = line === 'att' ? 'att' : line === 'def' ? 'def' : null;
  const t = makeTactic(team, form, prefer);
  assignDuties(t, line);
  t.team = teamInstructionsFor(team.teamColor, makeRng(seed * 7 + 3));
  t.name = 'AI 전술';
  return t;
}
