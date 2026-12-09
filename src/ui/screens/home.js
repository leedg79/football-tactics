// 홈 — 다음 경기 상대 설정(팀 오버롤·팀 컬러), 최근 결과
import { topbar, tacMenuSheet, buildOpp } from '../../app.js';
import { esc, I } from '../dom.js';
import { overall } from '../../data/attributes.js';
import { TEAM_LINES, TEAM_STYLES } from '../../data/generator.js';

export function render(app) {
  const { our, opp, oppCfg, history } = app.state;
  const ovr = t => Math.round(t.players.reduce((s, p) => s + overall(p.attrs, p.pos), 0) / t.players.length);
  const tac = app.tactic;
  const segL = Object.entries(TEAM_LINES).map(([k, l]) => `<button class="${oppCfg.line === k ? 'on' : ''}" data-a="cfg" data-k2="line" data-v="${k}">${l}</button>`).join('');
  const segS = Object.entries(TEAM_STYLES).map(([k, l]) => `<button class="${oppCfg.style === k ? 'on' : ''}" data-a="cfg" data-k2="style" data-v="${k}">${l}</button>`).join('');
  const recent = (history || []).slice(-8).reverse().map(h => {
    const res = h.score[0] > h.score[1] ? ['승', 'var(--ok)'] : h.score[0] < h.score[1] ? ['패', 'var(--bad)'] : ['무', 'var(--sub)'];
    return `<button class="rw" style="grid-template-columns:22px minmax(0,1fr) 40px;display:grid;gap:6px;align-items:center;height:26px;padding:0 6px;border:0;background:none;color:#fff;text-align:left;width:100%" data-a="openRec" data-id="${h.id}">
      <span class="tag" style="background:${res[1]}22;color:${res[1]};font-weight:700">${res[0]}</span><span class="ell" style="font-size:11px">vs ${esc(h.opp)}</span><b class="num" style="text-align:right;font-size:13px">${h.score[0]}-${h.score[1]}</b></button>`;
  }).join('') || '<span class="lbl">아직 경기 기록이 없음</span>';
  const content = `
  <div class="card" style="flex:none;width:200px;padding:10px;display:flex;flex-direction:column;gap:8px">
    <span class="lbl">우리 팀</span><span style="font-size:15px;font-weight:700" class="ell">${esc(our.name)}</span>
    <div style="display:flex;gap:10px"><div><span class="lbl">평균 OVR</span><div class="num" style="font-size:22px;font-weight:700;color:var(--yel)">${ovr(our)}</div></div><div style="min-width:0"><span class="lbl">사용 전술</span><div class="ell" style="font-size:12px;font-weight:700">${esc(tac.name)}</div><div class="lbl ell">${esc(tac.formation)}</div></div></div>
    <button class="btn" data-a="nav" data-to="tactics">전술 설정${I.chevR}</button><button class="btn" data-a="nav" data-to="squad">선수단${I.chevR}</button>
  </div>
  <div class="card" style="flex:1;min-width:0;padding:10px 12px;display:flex;flex-direction:column;gap:7px">
    <div style="display:flex;flex-direction:column;gap:1px"><span style="font-size:13px;font-weight:700;white-space:nowrap">다음 경기 상대</span><span class="lbl ell">팀 오버롤과 팀 컬러로 자동 생성 · AI 감독이 포메이션을 스스로 고름</span></div>
    <div style="display:flex;gap:12px;align-items:flex-end">
      <label class="lbl" style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:0">팀 이름<input class="inl" style="height:26px;font-size:12px;width:100%" value="${esc(oppCfg.name)}" data-c="cfgName" maxlength="20" ${oppCfg.mirror ? 'disabled' : ''}></label>
      <label class="lbl" style="display:flex;flex-direction:column;gap:3px;width:150px;flex:none"><span style="display:flex;justify-content:space-between">팀 오버롤 <b class="num" style="font-size:13px;color:#fff">${oppCfg.ovr}</b></span><input type="range" min="50" max="115" value="${oppCfg.ovr}" data-c="cfgOvr" style="width:100%" ${oppCfg.mirror ? 'disabled' : ''}></label>
      <div style="flex:none;display:flex;flex-direction:column;gap:3px;align-items:center"><span class="lbl" style="white-space:nowrap">거울 팀</span><button class="sw ${oppCfg.mirror ? 'on' : ''}" data-a="mirror" role="switch" aria-checked="${!!oppCfg.mirror}" aria-label="거울 팀"></button></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:3px"><span class="lbl">팀 컬러 · 라인 강조</span><div class="seg">${segL}</div></div>
    <div style="display:flex;flex-direction:column;gap:3px"><span class="lbl">스타일</span><div class="seg">${segS}</div></div>
    <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:9px;background:#0f0b2088;border:1px solid #1c2f4d">
      <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:1px"><b class="ell" style="font-size:12px">${esc(opp.name)}</b><span class="lbl" style="white-space:nowrap">평균 OVR ${ovr(opp)} · AI <b class="yel">${esc(opp.tactic.formation)}</b></span></span>
      <button class="btn sm" data-a="regen">${oppCfg.mirror ? '다시 복제' : '선수 다시 생성'}</button><button class="btn sm" data-a="oppSquad">선수 보기</button></div>
    <span style="flex:1"></span>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn gold" data-a="nav" data-to="match" style="height:34px;padding:0 18px">경기 화면으로${I.next}</button></div>
  </div>
  <div class="card" style="flex:none;width:190px;padding:10px;display:flex;flex-direction:column;gap:6px"><span style="font-size:12px;font-weight:700">최근 결과</span><div class="scroll" style="flex:1;min-height:0">${recent}</div></div>`;
  return topbar(app, '홈', '') + `<div class="content">${content}</div>` + tacMenuSheet(app);
}

function rebuild(app, newSeed = false) {
  const cfg = app.state.oppCfg;
  if (newSeed) cfg.seed = Math.floor(Math.random() * 1e6);
  app.state.opp = buildOpp(app.state.our, cfg);
  app.save(); app.render();
}
export const actions = {
  cfg(app, ds) { app.state.oppCfg[ds.k2] = ds.v; rebuild(app); },
  cfgName(app, ds) { app.state.oppCfg.name = ds.value.slice(0, 20) || '상대 팀'; rebuild(app); },
  cfgOvr(app, ds) { app.state.oppCfg.ovr = +ds.value; rebuild(app); },
  mirror(app) { app.state.oppCfg.mirror = !app.state.oppCfg.mirror; rebuild(app); },
  regen(app) { rebuild(app, true); app.toast('상대 팀을 새로 만들었음'); },
  oppSquad(app) { app.go('squad', { squadTeam: 'opp' }); },
  openRec(app, ds) { app.go('records', { recordId: ds.id, reportTab: 'summary' }); },
};
