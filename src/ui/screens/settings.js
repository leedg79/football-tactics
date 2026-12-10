// 설정 — 우리 팀 이름·로고, 다음 경기 상대 설정(팀 오버롤·팀 컬러)
import { topbar, tacMenuSheet, buildOpp } from '../../app.js';
import { esc, I } from '../dom.js';
import { photosDB, shrinkImage } from '../../save/store.js';
import { playerOverall } from '../../data/attributes.js';
import { TEAM_LINES, TEAM_STYLES } from '../../data/generator.js';

export function render(app) {
  const { our, opp, oppCfg, history } = app.state;
  const ovr = t => Math.round(t.players.reduce((s, p) => s + playerOverall(p), 0) / t.players.length);
  const tac = app.tactic;
  const segL = Object.entries(TEAM_LINES).map(([k, l]) => `<button class="${oppCfg.line === k ? 'on' : ''}" data-a="cfg" data-k2="line" data-v="${k}">${l}</button>`).join('');
  const segS = Object.entries(TEAM_STYLES).map(([k, l]) => `<button class="${oppCfg.style === k ? 'on' : ''}" data-a="cfg" data-k2="style" data-v="${k}">${l}</button>`).join('');
  const logo = app.teamLogo;
  const ourCard = `<div class="card" style="flex:none;width:210px;padding:10px;display:flex;flex-direction:column;gap:8px">
    <span style="font-size:13px;font-weight:700">우리 팀</span>
    <div style="display:flex;gap:10px;align-items:center">
      <div class="team-logo" style="width:64px;height:64px">${logo ? `<img src="${logo}" alt="팀 로고">` : `<span class="lbl">로고 없음</span>`}</div>
      <div style="display:flex;flex-direction:column;gap:4px"><label class="btn sm pri" for="logoIn">${logo ? '로고 변경' : '로고 넣기'}</label>${logo ? `<button class="btn sm" data-a="logoDel">${I.trash}삭제</button>` : ''}<input type="file" accept="image/*" data-c="logo" id="logoIn" style="display:none"></div>
    </div>
    <label class="lbl" style="display:flex;flex-direction:column;gap:3px">팀 이름<input class="inl" style="height:26px;font-size:12px;width:100%" value="${esc(our.name)}" data-c="ourName" maxlength="20"></label>
    <span class="lbl" style="line-height:1.4">평균 OVR <b class="num" style="color:var(--yel);font-size:14px">${ovr(our)}</b> · 사용 전술 ${esc(tac.name)}</span>
    <span style="flex:1"></span>
    <button class="btn" data-a="nav" data-to="squad">선수단${I.chevR}</button></div>`;
  const content = `${ourCard}
  <div class="card" style="flex:1;min-width:0;padding:10px 12px;display:flex;flex-direction:column;gap:7px">
    <div style="display:flex;flex-direction:column;gap:1px"><span style="font-size:13px;font-weight:700;white-space:nowrap">다음 경기 상대</span><span class="lbl ell">팀 오버롤과 팀 컬러로 자동 생성 · AI 감독이 포메이션을 스스로 고름</span></div>
    <div style="display:flex;gap:12px;align-items:flex-end">
      <label class="lbl" style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:0">팀 이름<input class="inl" style="height:26px;font-size:12px;width:100%" value="${esc(oppCfg.name)}" data-c="cfgName" maxlength="20" ${oppCfg.mirror ? 'disabled' : ''}></label>
      <label class="lbl" style="display:flex;flex-direction:column;gap:3px;width:150px;flex:none"><span style="display:flex;justify-content:space-between">팀 오버롤 <b class="num" style="font-size:13px;color:#fff">${oppCfg.ovr}</b></span><input type="range" min="0" max="100" value="${oppCfg.ovr}" data-c="cfgOvr" style="width:100%" ${oppCfg.mirror ? 'disabled' : ''}></label>
      <div style="flex:none;display:flex;flex-direction:column;gap:3px;align-items:center"><span class="lbl" style="white-space:nowrap">거울 팀</span><button class="sw ${oppCfg.mirror ? 'on' : ''}" data-a="mirror" role="switch" aria-checked="${!!oppCfg.mirror}" aria-label="거울 팀"></button></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:3px"><span class="lbl">팀 컬러 · 라인 강조</span><div class="seg">${segL}</div></div>
    <div style="display:flex;flex-direction:column;gap:3px"><span class="lbl">스타일</span><div class="seg">${segS}</div></div>
    <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:9px;background:#11141d88;border:1px solid #303747">
      <span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:1px"><b class="ell" style="font-size:12px">${esc(opp.name)}</b><span class="lbl" style="white-space:nowrap">평균 OVR ${ovr(opp)} · AI <b class="yel">${esc(opp.tactic.formation)}</b></span></span>
      <button class="btn sm" data-a="regen">${oppCfg.mirror ? '다시 복제' : '선수 다시 생성'}</button><button class="btn sm" data-a="oppSquad">선수 보기</button></div>
    <span style="flex:1"></span>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn gold" data-a="nav" data-to="match" style="height:34px;padding:0 18px">경기 화면으로${I.next}</button></div>
  </div>
`;
  return topbar(app, '설정', '우리 팀 · 다음 경기 상대') + `<div class="content">${content}</div>` + tacMenuSheet(app);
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
  ourName(app, ds) { app.state.our.name = ds.value.trim().slice(0, 20) || '우리 팀'; app.save(); app.render(); },
  async logo(app, ds, ev) {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    try { const url = await shrinkImage(f, 256, 'image/png'); await photosDB.put('__teamLogo__', url); app.teamLogo = url; app.render(); app.toast('팀 로고를 넣었음'); }
    catch { app.toast('로고를 저장하지 못했음'); }
  },
  async logoDel(app) { try { await photosDB.del('__teamLogo__'); } catch {} app.teamLogo = null; app.render(); },
};
