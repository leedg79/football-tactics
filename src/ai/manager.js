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

export function teamInstructionsFor(color) {
  const t = { ...DEFAULT_TEAM_INSTR };
  const { line, style } = color;
  if (line === 'att') Object.assign(t, { line: 4, pressLine: 'high', pressIntensity: 4, shootPref: 4, attWidth: 4, onLoss: 'counterpress', runsBehind: true });
  if (line === 'def') Object.assign(t, { line: 2, pressLine: 'low', pressIntensity: 2, onLoss: 'regroup', onWin: 'counter', directness: 4, attWidth: 3 });
  if (style === 'possession') Object.assign(t, { buildUp: 'short', tempo: 2, directness: 2, onWin: 'keep', gkDist: 'short', creative: true });
  if (style === 'counter') Object.assign(t, { tempo: 5, directness: 5, onWin: 'counter', runsBehind: true, gkDist: 'long', buildUp: 'long' });
  if (style === 'press') Object.assign(t, { pressLine: 'high', pressIntensity: 5, onLoss: 'counterpress', line: Math.max(t.line, 4), triggers: ['backPass', 'badTouch', 'sidePass'] });
  if (style === 'physical') Object.assign(t, { buildUp: 'long', directness: 4, tackling: 'aggressive', gkDist: 'long' });
  return t;
}

export function aiTactic(team, seed = 7) {
  const form = chooseFormation(team, seed);
  const prefer = team.teamColor.line === 'att' ? 'att' : team.teamColor.line === 'def' ? 'def' : null;
  const t = makeTactic(team, form, prefer);
  fillDuties(t, prefer || 'bal');
  // 수비형 팀이라도 전원 '수비' 임무는 아님: 공격 자원은 균형 이상, 풀백 1명·중앙 미드 최대 2명은 균형
  if (prefer === 'def') {
    let fb = 0, cm = 0;
    t.roles.forEach((r, i) => {
      const R = ROLES[r]; if (!R || !R.duties.includes('bal')) return;
      if (['ST', 'W', 'AM', 'WM'].includes(R.group) && t.duties[i] === 'def') t.duties[i] = 'bal';
      else if ((R.group === 'FB' || R.group === 'WB') && fb < 1) { t.duties[i] = 'bal'; fb++; }
      else if (R.group === 'CM' && cm < 2) { t.duties[i] = 'bal'; cm++; }
    });
  }
  t.team = teamInstructionsFor(team.teamColor);
  t.name = 'AI 전술';
  return t;
}
