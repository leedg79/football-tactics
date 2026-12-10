// 선수단 — 우리 팀 / 상대 팀 목록, 누르면 프로필
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, posBadge, attrColor } from '../dom.js';
import { playerOverall, lineOfPos } from '../../data/attributes.js';
import { shortName } from '../../data/generator.js';
import { TEAM_LINES, TEAM_STYLES } from '../../data/generator.js';
import { autoLineup } from '../../tactics/resolve.js';
import { photosDB, rostersDB } from '../../save/store.js';

const clone = o => JSON.parse(JSON.stringify(o));
function rosterSheet(app) {
  if (app.ui.sheet !== 'roster') return '';
  const list = app.rosters || [];
  const rows = list.map(r => {
    const avg = Math.round(r.players.reduce((s, p) => s + playerOverall(p), 0) / r.players.length);
    return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--line)">
      <span style="flex:1;min-width:0" class="ell"><b>${esc(r.name)}</b> <span class="lbl">${r.players.length}명 · 평균 OVR ${avg} · ${new Date(r.at).toLocaleDateString('ko-KR')}</span></span>
      <button class="btn sm pri" data-a="rosterLoad" data-id="${r.id}">불러오기</button><button class="btn sm" data-a="rosterDel" data-id="${r.id}">삭제</button></div>`;
  }).join('') || '<span class="lbl dim">저장한 로스터가 없음</span>';
  return `<div class="sheet-bg" data-a="closeSheet"><div class="sheet" data-a="noop" style="max-width:560px;border-radius:14px;margin-bottom:auto;margin-top:40px"><div class="grab"></div>
    <h2>로스터 저장 · 불러오기 <span class="lbl">선수 정보(능력치·포지션·주발·사진 등) 전체</span></h2>
    <div style="display:flex;gap:6px;align-items:center;padding:4px 0 8px"><input class="inl" id="rosterName" maxlength="30" placeholder="로스터 이름" style="flex:1;height:28px"><button class="btn pri" data-a="rosterSave">지금 선수단 저장</button></div>
    <div class="scroll" style="max-height:200px">${rows}</div></div></div>`;
}

const COLS = '44px 26px minmax(0,1fr) 34px 46px 44px 70px 48px 52px';
export function render(app) {
  const which = app.ui.squadTeam, team = which === 'opp' ? app.state.opp : app.state.our;
  const tac = which === 'opp' ? team.tactic : app.tactic;
  const order = ['GK', 'D', 'WB', 'DM', 'M', 'AM', 'ST'];
  const rank = p => { const i = order.findIndex(o => p.pos.startsWith(o)); return i < 0 ? 9 : i; };
  const list = [...team.players].sort((a, b) => rank(a) - rank(b) || a.number - b.number);
  const rows = list.map(p => {
    const ovr = playerOverall(p), starter = tac.lineup.includes(p.id);
    const foot = p.footL === 5 && p.footR === 5 ? '양발' : p.footR === 5 ? `오른발 · 왼${p.footL}` : `왼발 · 오른${p.footR}`;
    return `<button class="rw" style="grid-template-columns:${COLS}" data-a="open" data-id="${p.id}">
      <span>${posBadge(p.pos, lineOfPos(p.pos))}</span><span class="num" style="font-weight:700;color:var(--sub)">${p.number}</span><span class="ell" data-fit>${esc(shortName(p))}</span>
      <span class="num">${p.age}</span><span class="num">${p.height}cm</span><b class="num" style="color:${attrColor(ovr)};font-size:13px">${ovr}</b><span class="ell lbl">${foot}</span>
      <span class="tag" style="background:${starter ? '#a0c5b022' : '#ffffff10'};color:${starter ? 'var(--ok)' : 'var(--dim)'}">${starter ? '선발' : '교체'}</span><span class="num" style="text-align:right">${Math.round(p.condition ?? 100)}%</span></button>`;
  }).join('');
  const seg = `<div class="seg" style="width:200px">${[['our', app.state.our.name], ['opp', app.state.opp.name]].map(([k, l]) => `<button class="${which === k ? 'on' : ''}" data-a="team" data-t="${k}">${esc(l)}</button>`).join('')}</div>`;
  const avg = Math.round(team.players.reduce((s, p) => s + playerOverall(p), 0) / team.players.length);
  const color = which === 'opp' ? ` · ${TEAM_LINES[team.teamColor.line]}${team.teamColor.style !== 'none' ? ' · ' + TEAM_STYLES[team.teamColor.style] : ''} · ${esc(team.tactic.formation)}` : '';
  const rosterBtn = which === 'our' ? `<button class="btn" data-a="rosterOpen">로스터</button>` : '';
  return topbar(app, '선수단', `${team.players.length}명 · 평균 OVR ${avg}${color}`, rosterBtn + seg) + `<div class="content"><div class="card tbl">
    <div class="hd" style="grid-template-columns:${COLS}"><span>포지션</span><span>#</span><span>이름</span><span>나이</span><span>키</span><span>OVR</span><span>주발</span><span>상태</span><span style="text-align:right">컨디션</span></div>
    <div class="scroll" style="flex:1;min-height:0;display:flex;flex-direction:column">${rows}</div>
    <div class="sep">${which === 'our' ? '선수를 누르면 프로필 · 능력치·이름·키·주발·등번호 수정' : '상대 선수는 보기 전용 · 리그 단계에서 에디터로 수정 예정'}</div></div></div>` + tacMenuSheet(app) + rosterSheet(app);
}
export const actions = {
  team(app, ds) { app.ui.squadTeam = ds.t; app.render(); },
  open(app, ds) { app.go('profile', { profile: ds.id, profileTeam: app.ui.squadTeam, profileTab: 'info', profileFrom: 'squad' }); },
  async rosterOpen(app) {
    try { app.rosters = await rostersDB.all(); if (app.state.rosters?.length) { app.rosters = [...app.state.rosters, ...app.rosters]; await rostersDB.set(app.rosters); delete app.state.rosters; app.save(); } }
    catch { app.rosters = app.state.rosters || []; app.toast('기기 저장소를 열지 못했음'); }
    app.ui.sheet = 'roster'; app.render();
  },
  async rosterSave(app) {
    const our = app.state.our, list = (app.rosters ||= []);
    const name = (app.root.querySelector('#rosterName')?.value || '').trim() || `로스터 ${list.length + 1}`;
    const id = Date.now().toString(36), photoIds = [];
    for (const p of our.players) { try { const v = await photosDB.get(p.id); if (v) { await photosDB.put(`roster:${id}:${p.id}`, v); photoIds.push(p.id); } } catch {} }
    list.unshift({ id, name: name.slice(0, 30), at: Date.now(), players: clone(our.players), photoIds });
    try { await rostersDB.set(list); } catch { list.shift(); app.toast('기기 저장 공간이 부족해 로스터를 저장하지 못했음'); return app.render(); }
    app.toast(`'${name}' 로스터를 저장했음`); app.render();
  },
  async rosterLoad(app, ds) {
    const r = (app.rosters || []).find(x => x.id === ds.id); if (!r) return;
    if (!confirm(`'${r.name}' 로스터로 우리 팀 선수단을 바꿈. 지금 선수단은 덮어씀. 계속할까?`)) return;
    const our = app.state.our;
    our.players = clone(r.players);
    for (const pid of r.photoIds || []) { try { const v = await photosDB.get(`roster:${r.id}:${pid}`); if (v) await photosDB.put(pid, v); } catch {} }
    app.photos = {};
    // 전술 A/B/C의 선발 명단에 없는 선수가 있으면 새 선수단으로 다시 채움
    const ids = new Set(our.players.map(p => p.id));
    for (const k of ['A', 'B', 'C']) { const t = our.tactics?.[k]; if (t && !t.lineup.every(id => ids.has(id))) t.lineup = autoLineup(our, t.formation); }
    app.ui.sheet = null; app.save(); app.toast(`'${r.name}' 로스터를 불러왔음`); app.render();
  },
  async rosterDel(app, ds) {
    const list = app.rosters || [], r = list.find(x => x.id === ds.id); if (!r) return;
    if (!confirm(`'${r.name}' 로스터를 삭제할까?`)) return;
    for (const pid of r.photoIds || []) { try { await photosDB.del(`roster:${r.id}:${pid}`); } catch {} }
    app.rosters = list.filter(x => x !== r); try { await rostersDB.set(app.rosters); } catch { app.toast('삭제를 저장하지 못했음'); } app.render();
  },
};
