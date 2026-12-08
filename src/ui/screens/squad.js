// 선수단 — 우리 팀 / 상대 팀 목록, 누르면 프로필
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, posBadge, attrColor } from '../dom.js';
import { overall, lineOfPos } from '../../data/attributes.js';
import { shortName } from '../../data/generator.js';
import { TEAM_LINES, TEAM_STYLES } from '../../data/generator.js';

const COLS = '44px 26px minmax(0,1fr) 34px 46px 44px 70px 48px 52px';
export function render(app) {
  const which = app.ui.squadTeam, team = which === 'opp' ? app.state.opp : app.state.our;
  const tac = which === 'opp' ? team.tactic : app.tactic;
  const order = ['GK', 'D', 'WB', 'DM', 'M', 'AM', 'ST'];
  const rank = p => { const i = order.findIndex(o => p.pos.startsWith(o)); return i < 0 ? 9 : i; };
  const list = [...team.players].sort((a, b) => rank(a) - rank(b) || a.number - b.number);
  const rows = list.map(p => {
    const ovr = overall(p.attrs, p.pos), starter = tac.lineup.includes(p.id);
    const foot = p.footL === 5 && p.footR === 5 ? '양발' : p.footR === 5 ? `오른발 · 왼${p.footL}` : `왼발 · 오른${p.footR}`;
    return `<button class="rw" style="grid-template-columns:${COLS}" data-a="open" data-id="${p.id}">
      <span>${posBadge(p.pos, lineOfPos(p.pos))}</span><span class="num" style="font-weight:700;color:var(--sub)">${p.number}</span><span class="ell" data-fit>${esc(shortName(p))}</span>
      <span class="num">${p.age}</span><span class="num">${p.height}cm</span><b class="num" style="color:${attrColor(ovr)};font-size:13px">${ovr}</b><span class="ell lbl">${foot}</span>
      <span class="tag" style="background:${starter ? '#43c27a22' : '#ffffff10'};color:${starter ? 'var(--ok)' : 'var(--dim)'}">${starter ? '선발' : '교체'}</span><span class="num" style="text-align:right">${Math.round(p.condition ?? 100)}%</span></button>`;
  }).join('');
  const seg = `<div class="seg" style="width:200px">${[['our', app.state.our.name], ['opp', app.state.opp.name]].map(([k, l]) => `<button class="${which === k ? 'on' : ''}" data-a="team" data-t="${k}">${esc(l)}</button>`).join('')}</div>`;
  const avg = Math.round(team.players.reduce((s, p) => s + overall(p.attrs, p.pos), 0) / team.players.length);
  const color = which === 'opp' ? ` · ${TEAM_LINES[team.teamColor.line]}${team.teamColor.style !== 'none' ? ' · ' + TEAM_STYLES[team.teamColor.style] : ''} · ${esc(team.tactic.formation)}` : '';
  return topbar(app, '선수단', `${team.players.length}명 · 평균 OVR ${avg}${color}`, seg) + `<div class="content"><div class="card tbl">
    <div class="hd" style="grid-template-columns:${COLS}"><span>포지션</span><span>#</span><span>이름</span><span>나이</span><span>키</span><span>OVR</span><span>주발</span><span>상태</span><span style="text-align:right">컨디션</span></div>
    <div class="scroll" style="flex:1;min-height:0;display:flex;flex-direction:column">${rows}</div>
    <div class="sep">${which === 'our' ? '선수를 누르면 프로필 · 능력치·이름·키·주발·등번호 수정' : '상대 선수는 보기 전용 · 리그 단계에서 에디터로 수정 예정'}</div></div></div>` + tacMenuSheet(app);
}
export const actions = {
  team(app, ds) { app.ui.squadTeam = ds.t; app.render(); },
  open(app, ds) { app.go('profile', { profile: ds.id, profileTeam: app.ui.squadTeam, profileTab: 'info', profileFrom: 'squad' }); },
};
