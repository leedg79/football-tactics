// 앱 셸 — 상태, 화면 전환, 저장
import { migratePlayer } from './data/attributes.js';
import { makeTeam, mirrorTeam, fillSquad } from './data/generator.js';
import { makeTactic, fillDuties, autoLineup } from './tactics/resolve.js';
import { aiTactic } from './ai/manager.js';
import { loadState, saveState } from './save/store.js';
import { esc, I, EMBLEM, fitText } from './ui/dom.js';
import * as Home from './ui/screens/home.js';
import * as Settings from './ui/screens/settings.js';
import * as Title from './ui/screens/title.js';
import { photosDB } from './save/store.js';
import * as Squad from './ui/screens/squad.js';
import * as Profile from './ui/screens/profile.js';
import * as Tactics from './ui/screens/tactics.js';
import * as Match from './ui/screens/match.js';
import * as Records from './ui/screens/records.js';

const SCREENS = { home: Home, squad: Squad, profile: Profile, tactics: Tactics, match: Match, records: Records, settings: Settings, splash: Title.Splash, title: Title.Menu };
const RAIL = [['home', '홈', I.home], ['squad', '선수단', I.squad], ['tactics', '전술', I.tac], ['match', '경기', I.match], ['settings', '설정', I.gear]];
const NO_RAIL = new Set(['splash', 'title', 'records']);   // 게임 밖 화면: 로고, 초기 메뉴, 기록

function newState() {
  const our = makeTeam({ name: '우리 팀', short: 'OUR', seed: Math.floor(Math.random() * 1e6), ovr: 75, line: 'bal', kit: '#e6e9e8', kitText: '#202a31' });
  const A = fillDuties(makeTactic(our, '4-3-3 원볼란치'));
  our.tactics = { A: { ...A, name: 'A 기본' }, B: { ...JSON.parse(JSON.stringify(A)), name: 'B 리드 시' }, C: { ...JSON.parse(JSON.stringify(A)), name: 'C 추격 시' } };
  our.active = 'A';
  delete our.tactic;
  const oppCfg = { name: '상대 팀', ovr: 75, line: 'bal', style: 'none', seed: Math.floor(Math.random() * 1e6), foreignRate: 0.4, mirror: false };
  return { v: 1, attrScale: 100, our, oppCfg, opp: buildOpp(our, oppCfg), history: [] };
}

export function buildOpp(our, cfg) {
  const t = cfg.mirror ? mirrorTeam({ ...our, tactic: undefined }, `${our.name} (거울)`) : makeTeam({ name: cfg.name, short: 'OPP', seed: cfg.seed, ovr: cfg.ovr, line: cfg.line, style: cfg.style, foreignRate: cfg.foreignRate, kit: '#dc8784', kitText: '#321f22' });
  if (cfg.mirror) { t.teamColor = { line: cfg.line, style: cfg.style }; delete t.tactics; delete t.active; }
  t.tactic = aiTactic(t, cfg.seed % 1000);
  return t;
}

export const app = {
  state: null,
  ui: { screen: 'splash', tab: 'lineup', sel: null, pick: null, sheet: null, panel: null, profile: null, profileTeam: 'our', profileTab: 'info', editing: null, teamTab: 'def', previewMode: 'att', squadTeam: 'our', recordId: null, reportTab: 'summary' },
  root: null,
  get tactic() { return this.state.our.tactics[this.state.our.active]; },
  set tactic(t) { this.state.our.tactics[this.state.our.active] = t; },
  save() { return saveState(this.state); },
  go(screen, extra = {}) { if (screen !== this.ui.screen) SCREENS[this.ui.screen].leave?.(this); Object.assign(this.ui, { screen, sheet: null, editing: null }, extra); this.render(); },
  toast(msg, ms = 1800) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.getElementById('stage').appendChild(t); setTimeout(() => t.remove(), ms);
  },
  render() {
    const S = SCREENS[this.ui.screen];
    const railKey = this.ui.screen === 'profile' ? 'squad' : this.ui.screen;
    const rail = NO_RAIL.has(this.ui.screen) ? '' : `<nav class="rail"><button class="emb" data-a="nav" data-to="title" aria-label="초기 화면" style="border:0;background:none;padding:0">${EMBLEM}</button>${RAIL.map(([k, l, ic]) => `<button data-a="nav" data-to="${k}" class="${railKey === k ? 'on' : ''}">${ic}<span>${l}</span></button>`).join('')}</nav>`;
    this.root.innerHTML = rail + `<div class="main${rail ? '' : ' full'}">${S.render(this)}</div>`;
    S.after && S.after(this, this.root);
    fitText(this.root);
  },
  act(name, ds, ev) {
    const S = SCREENS[this.ui.screen];
    if (S.actions && S.actions[name]) return S.actions[name](this, ds, ev);
    if (name === 'noop') return;
    if (name === 'nav') return this.go(ds.to);
    if (name === 'closeSheet') { this.ui.sheet = null; return this.render(); }
    if (name === 'save') { this.save(); return this.toast('저장했음'); }
  },
};

// 공통 상단 바
export function topbar(app, title, sub = '', right = '') {
  const t = app.state.our;
  const tacBtn = `<button class="btn" data-a="tacMenu" style="padding:0 8px 0 4px;color:#fff"><span class="btn pri" style="width:22px;height:22px;padding:0;border-radius:6px;font:700 13px var(--n)">${t.active}</span>${esc(t.tactics[t.active].name.replace(/^[ABC] /, ''))}${I.chevD}</button>`;
  return `<div class="top"><h1>${esc(title)}</h1>${tacBtn}<span class="sub ell" data-fit>${sub}</span><span style="flex:1"></span>${right}
  <button class="btn icon" data-a="save" aria-label="저장">${I.save}</button>
  <button class="btn gold" data-a="nav" data-to="match">경기${I.next}</button></div>`;
}

// ── 시작 ──
// 화면 맞춤: 실제로 보이는 영역(visualViewport) 기준으로 왼쪽 위에서 확대 → 터치 좌표 어긋남 방지
// - 가로 터치 기기는 좌우 0.5cm(약 32px)씩 비움 (아이폰 전면 카메라·스피커 가림 방지)
// - 입력 중 키보드로 보이는 높이만 줄면 배율은 그대로 두고 입력칸이 보이도록 화면만 위로 옮김
const SIDE_PAD = 32;
let fit = null;   // 마지막으로 맞춘 크기 {w, h, k, tx, ty}
function typing() {
  const a = document.activeElement;
  return !!a && !!app.root && app.root.contains(a) && ((a.tagName === 'INPUT' && !/^(checkbox|radio|file|range|button)$/.test(a.type)) || a.tagName === 'TEXTAREA');
}
function scaleStage() {
  const st = document.getElementById('stage');
  const vv = window.visualViewport;
  const w = vv ? vv.width : window.innerWidth, h = vv ? vv.height : window.innerHeight;
  if (fit && typing() && Math.abs(w - fit.w) < 2 && h < fit.h - 40) {
    const top = vv ? vv.offsetTop : 0;
    const r = document.activeElement.getBoundingClientRect();
    const cur = fit.shift || 0;
    let shift = cur;
    if (r.bottom + 8 > top + h) shift = cur - (r.bottom + 8 - (top + h));
    else if (r.top - 8 < top) shift = cur + (top - (r.top - 8));
    shift = Math.min(0, shift);
    fit.shift = shift;
    st.style.transform = `translate(${fit.tx}px, ${fit.ty + shift}px) scale(${fit.k})`;
    return false;
  }
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const pad = coarse && w > h ? SIDE_PAD : 0;
  const k = Math.min((w - 2 * pad) / 844, h / 390);
  const tx = Math.round((w - 844 * k) / 2), ty = Math.round((h - 390 * k) / 2);
  st.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
  const changed = !fit || Math.abs(fit.k - k) > 1e-4;
  fit = { w, h, k, tx, ty, shift: 0 };
  app.scale = k;
  window.scrollTo(0, 0);
  return changed;
}
let rsT = 0;
function onResize() { scaleStage(); clearTimeout(rsT); rsT = setTimeout(() => { if (scaleStage()) app.render(); }, 300); }

export function boot() {
  app.root = document.getElementById('stage');
  app.state = loadState();
  if (!app.state || app.state.v !== 1) { app.state = newState(); app.save(); }
  if (app.state.attrScale !== 100) {
    for (const team of [app.state.our,app.state.opp].filter(Boolean)) {
      if(team.players.some(p=>p.attrScale!==100)) team.ovr=Math.round((team.ovr??90)/1.2);
      team.players.forEach(migratePlayer);
    }
    app.state.oppCfg.ovr=Math.round(app.state.oppCfg.ovr/1.2);
    app.state.attrScale=100; app.save();
  }
  if (!app.state.opp?.tactic) app.state.opp = buildOpp(app.state.our, app.state.oppCfg);
  if (fillSquad(app.state.our, Date.now() % 1e6)) { app.save(); }   // 선수단 25명으로 확대
  if (app.state.opp && !app.state.oppCfg.mirror && app.state.opp.players.length < 25) app.state.opp = buildOpp(app.state.our, app.state.oppCfg);
  for (const p of app.state.our.players) p.condition = 100;   // 싱글 모드: 컨디션은 항상 100%
  photosDB.get('__teamLogo__').then(v => { app.teamLogo = v || null; if (v && app.root.querySelector('.team-logo')) app.render(); }).catch(() => {});
  scaleStage();
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
  app.root.addEventListener('focusin', () => setTimeout(scaleStage, 50));
  app.root.addEventListener('focusout', () => setTimeout(() => { if (!typing()) scaleStage(); }, 120));
  app.root.addEventListener('click', ev => {
    const a = ev.target.closest('[data-a]');
    if (!a || a.disabled) return;
    if (a.dataset.a === 'tacMenu') { app.ui.sheet = 'tacMenu'; return app.render(); }
    if (a.dataset.a === 'tacSel') { app.state.our.active = a.dataset.k; app.ui.sheet = null; app.save(); return app.render(); }
    if (a.dataset.a === 'tacSave') { const o = app.state.our, list = (app.state.savedTactics ||= []); const nm = (app.root.querySelector('#tacName')?.value || '').trim() || `${o.tactics[o.active].formation} ${list.length + 1}`; list.unshift({ id: Date.now().toString(36), name: nm.slice(0, 30), at: Date.now(), tactic: JSON.parse(JSON.stringify(o.tactics[o.active])) }); app.save(); app.toast(`'${nm}' 전술을 저장했음`); return app.render(); }
    if (a.dataset.a === 'tacLoad') { const o = app.state.our, r = (app.state.savedTactics || []).find(x => x.id === a.dataset.id); if (!r) return; const t = JSON.parse(JSON.stringify(r.tactic)); const ids = new Set(o.players.map(p => p.id)); if (!t.lineup.every(id => ids.has(id)) || new Set(t.lineup).size !== t.lineup.length) t.lineup = autoLineup(o, t.formation); t.name = `${a.dataset.k} ${r.name}`; o.tactics[a.dataset.k] = t; app.save(); app.toast(`'${r.name}' 전술을 ${a.dataset.k}에 불러왔음`); return app.render(); }
    if (a.dataset.a === 'tacDel') { const r = (app.state.savedTactics || []).find(x => x.id === a.dataset.id); if (!r || !confirm(`'${r.name}' 전술을 삭제할까?`)) return; app.state.savedTactics = app.state.savedTactics.filter(x => x !== r); app.save(); return app.render(); }
    if (a.dataset.a === 'tacCopy') { const o = app.state.our; o.tactics[a.dataset.k] = { ...JSON.parse(JSON.stringify(o.tactics[o.active])), name: o.tactics[a.dataset.k].name }; app.save(); app.toast(`${o.active} 전술을 ${a.dataset.k}로 복사했음`); return app.render(); }
    app.act(a.dataset.a, a.dataset, ev);
  });
  app.root.addEventListener('change', ev => { const a = ev.target.closest('[data-c]'); if (a) app.act(a.dataset.c, { ...a.dataset, value: ev.target.value, checked: ev.target.checked }, ev); });
  app.root.addEventListener('input', ev => { const a = ev.target.closest('[data-i]'); if (a) app.act(a.dataset.i, { ...a.dataset, value: ev.target.value }, ev); });
  app.root.addEventListener('keydown', ev => { const a = ev.target.closest('[data-k]'); if (a) app.act(a.dataset.k, { ...a.dataset, value: ev.target.value, key: ev.key }, ev); });
  app.root.addEventListener('focusout', ev => { const a = ev.target.closest('[data-blur]'); if (a) app.act(a.dataset.blur, { ...a.dataset, value: ev.target.value }, ev); });
  app.render();
}

// 전술 프리셋 메뉴 (모든 화면 공통 시트)
export function tacMenuSheet(app) {
  if (app.ui.sheet !== 'tacMenu') return '';
  const o = app.state.our;
  const rows = ['A', 'B', 'C'].map(k => `<div style="display:flex;align-items:center;gap:8px;padding:4px 0">
    <button class="btn ${o.active === k ? 'pri' : ''}" data-a="tacSel" data-k="${k}" style="flex:1;justify-content:flex-start">${esc(o.tactics[k].name)} · ${esc(o.tactics[k].formation)}</button>
    ${o.active !== k ? `<button class="btn sm" data-a="tacCopy" data-k="${k}">${o.active} → ${k} 복사</button>` : '<span class="lbl" style="width:86px;text-align:center">사용 중</span>'}</div>`).join('');
  const saved = (app.state.savedTactics || []).map(r => `<div style="display:flex;align-items:center;gap:6px;padding:3px 0;border-bottom:1px solid var(--line)"><span class="ell" style="flex:1;min-width:0"><b>${esc(r.name)}</b> <span class="lbl">${esc(r.tactic.formation)}</span></span>${['A', 'B', 'C'].map(k => `<button class="btn sm" data-a="tacLoad" data-id="${r.id}" data-k="${k}">${k}로</button>`).join('')}<button class="btn sm" data-a="tacDel" data-id="${r.id}">삭제</button></div>`).join('') || '<span class="lbl dim">저장한 전술이 없음</span>';
  return `<div class="sheet-bg" data-a="closeSheet"><div class="sheet" data-a="noop" style="max-width:560px;border-radius:14px;margin-bottom:auto;margin-top:30px"><div class="grab"></div><h2>전술 프리셋 <span class="lbl">A 기본 · B 리드 시 · C 추격 시</span></h2>${rows}
    <h2 style="margin-top:8px">전술 저장 · 불러오기 <span class="lbl">포메이션·역할·임무·팀 지시·선발</span></h2>
    <div style="display:flex;gap:6px;align-items:center;padding:2px 0 6px"><input class="inl" id="tacName" maxlength="30" placeholder="전술 이름" style="flex:1;height:28px"><button class="btn pri" data-a="tacSave">${o.active} 전술 저장</button></div>
    <div class="scroll" style="max-height:130px">${saved}</div></div></div>`;
}
