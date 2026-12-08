// 경기 — 계산(워커) → 2D 중계(기록된 프레임 재생) → 리포트
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, I } from '../dom.js';
import { playMatch } from '../../match/match.js';
import { createReplay, clockAt } from '../../replay/renderer.js';
import { teamStats, playerStats } from '../../analysis/stats.js';
import { matchesDB } from '../../save/store.js';
import { TEAM_LINES, TEAM_STYLES } from '../../data/generator.js';

let replay = null;
const SPEEDS = [4, 8, 16, 32, 64];

export function leave(app) { if (replay) { if (app) app.ui.liveFrame = replay.frame; replay.destroy(); replay = null; } }

export function fmtClock(log, frame) {
  const sec = clockAt(log, frame), m = Math.floor(sec / 60);
  const h2 = frame * log.frameEvery >= (log.halves[1]?.start ?? Infinity);
  if (!h2 && m >= 45) return `45+${m - 44}'`;
  if (h2 && m >= 90) return `90+${m - 89}'`;
  return `${m}'`;
}

function scoreAt(log, frame) {
  const tick = frame * log.frameEvery, s = [0, 0];
  for (const e of log.events) { if (e.t > tick) break; if (e.type === 'goal') s[e.team]++; }
  return s;
}

function feed(log, frame) {
  const tick = frame * log.frameEvery, R = log.roster;
  const items = [];
  for (const e of log.events) {
    if (e.t > tick) break;
    if (e.type === 'goal') items.push(`<div class="ev goal"><span class="num" style="width:30px">${fmtClock(log, e.t / log.frameEvery)}</span>⚽ ${esc(R[e.p].name)}${e.own ? ' (자책)' : ''}${e.a >= 0 ? ` <span class="dim" style="font-weight:400">도움 ${esc(R[e.a].name)}</span>` : ''}</div>`);
    else if (e.type === 'shot' && e.outcome !== 'goal') items.push(`<div class="ev"><span class="num dim" style="width:30px">${fmtClock(log, e.t / log.frameEvery)}</span><span style="color:${e.team ? '#ff9b9b' : '#c9bcff'}">슈팅</span> ${esc(R[e.p].name)} · ${{ saved: '선방', off: '빗나감', blocked: '막힘' }[e.outcome] || ''} <span class="dim">xG ${e.xg.toFixed(2)}</span></div>`);
    else if (e.type === 'half' && e.n === 2) items.push(`<div class="ev" style="color:var(--yel)">— 후반 시작 —</div>`);
    else if (e.type === 'penalty') items.push(`<div class="ev" style="color:var(--yel)"><span class="num" style="width:30px">${fmtClock(log, e.t / log.frameEvery)}</span>페널티킥</div>`);
  }
  return items.reverse().join('');
}

export function render(app) {
  const ui = app.ui, { our, opp } = app.state;
  const phase = ui.matchPhase || 'pre';
  if (phase === 'pre' || phase === 'sim') {
    const tac = app.tactic;
    const content = `<div class="card" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:16px">
      <div style="display:flex;align-items:center;gap:24px">
        <div style="text-align:center;width:220px"><div class="lbl">홈</div><div class="ell" style="font-size:18px;font-weight:700">${esc(our.name)}</div><div class="lbl">${esc(tac.name)} · ${esc(tac.formation)}</div></div>
        <div class="num" style="font-size:28px;font-weight:700;color:var(--yel)">VS</div>
        <div style="text-align:center;width:220px"><div class="lbl">원정 · AI 감독</div><div class="ell" style="font-size:18px;font-weight:700">${esc(opp.name)}</div><div class="lbl">${TEAM_LINES[opp.teamColor.line]}${opp.teamColor.style !== 'none' ? ' · ' + TEAM_STYLES[opp.teamColor.style] : ''} · ${esc(opp.tactic.formation)}</div></div>
      </div>
      ${phase === 'sim' ? `<div style="width:360px;display:flex;flex-direction:column;gap:6px;align-items:center"><span class="lbl">경기 계산 중…</span><span class="meter" style="width:100%;height:8px"><span id="simbar" style="width:${Math.round((ui.simProgress || 0) * 100)}%;height:8px;background:linear-gradient(90deg,#6a46ec,#a58bff)"></span></span></div>`
      : `<div style="display:flex;gap:10px"><button class="btn" data-a="nav" data-to="tactics">전술 확인</button><button class="btn" data-a="nav" data-to="home">상대 설정</button><button class="btn gold" data-a="kick" style="height:36px;padding:0 22px">킥오프${I.next}</button></div>
        <span class="lbl">경기는 먼저 끝까지 계산한 뒤 2D로 재생함 · 같은 기록으로 리플레이·스탯·히트맵·패스맵을 만듦</span>`}
    </div>`;
    return topbar(app, '경기', phase === 'sim' ? '계산 중' : '킥오프 준비') + `<div class="content">${content}</div>` + tacMenuSheet(app);
  }
  // 중계
  const log = app.matchLog;
  const sc = scoreAt(log, 0);
  const speedSeg = SPEEDS.map(s => `<button class="${(ui.speed || 16) === s ? 'on' : ''}" data-a="speed" data-s="${s}">${s}×</button>`).join('');
  const right = `<div style="flex:none;width:236px;display:flex;flex-direction:column;gap:6px">
    <div class="card" style="padding:8px 10px;display:flex;flex-direction:column;gap:4px">
      <div style="display:flex;align-items:center;gap:6px"><span class="ell" style="flex:1;font-size:12px;font-weight:700;text-align:right">${esc(log.teams[0].name)}</span><b id="score" class="num" style="font-size:24px;color:var(--yel);white-space:nowrap">${sc[0]} - ${sc[1]}</b><span class="ell" style="flex:1;font-size:12px;font-weight:700">${esc(log.teams[1].name)}</span></div>
      <div style="display:flex;justify-content:center;gap:8px" class="lbl"><span id="clock" class="num" style="font-size:14px;color:#fff">0'</span></div></div>
    <div class="card scroll ev-list" id="feed" style="flex:1;min-height:0;padding:4px"></div>
    <div class="seg">${speedSeg}</div>
    <div style="display:flex;gap:6px"><button class="btn" id="pp" data-a="pp" style="flex:1;padding:0 6px">${I.pause}일시정지</button><button class="btn" data-a="nextHl" style="flex:1;padding:0 6px">다음 장면</button><button class="btn" data-a="toEnd" style="flex:1;padding:0 6px">끝으로</button></div>
    <button class="btn ${ui.matchPhase === 'done' ? 'gold' : ''}" data-a="report">경기 리포트${I.chevR}</button></div>`;
  return topbar(app, '경기', `${esc(log.teams[0].formation)} vs ${esc(log.teams[1].formation)}`) + `<div class="content"><div style="flex:1;min-width:0;display:flex"><canvas class="match-canvas" id="mc" aria-label="경기 2D 화면"></canvas></div>${right}</div>` + tacMenuSheet(app);
}

export function after(app, root) {
  if (!(app.ui.matchPhase === 'live' || app.ui.matchPhase === 'done')) return;
  const log = app.matchLog, cv = root.querySelector('#mc');
  const start = replay ? replay.frame : (app.ui.liveFrame || 0), wasPlaying = replay ? replay.playing : app.ui.matchPhase === 'live';
  if (replay) replay.destroy();
  let lastSec = -1;
  replay = createReplay(cv, log, {
    start, speed: app.ui.speed || 16, scale: () => app.scale || 1,
    onFrame: f => {
      const sec = Math.floor(clockAt(log, f));
      if (sec === lastSec) return; lastSec = sec;
      const s = scoreAt(log, f);
      const el = root.querySelector('#score'); if (el) el.textContent = `${s[0]} - ${s[1]}`;
      const ck = root.querySelector('#clock'); if (ck) ck.textContent = fmtClock(log, f);
      const fd = root.querySelector('#feed'); if (fd && sec % 2 === 0) fd.innerHTML = feed(log, f);
    },
    onEnd: () => { app.ui.matchPhase = 'done'; const fd = root.querySelector('#feed'); if (fd) fd.innerHTML = feed(log, log.nFrames - 1); const b = root.querySelector('[data-a="report"]'); if (b) b.classList.add('gold'); },
    onState: playing => { const b = root.querySelector('#pp'); if (b) b.innerHTML = playing ? `${I.pause}일시정지` : `${I.play}재생`; },
  });
  if (wasPlaying && app.ui.matchPhase === 'live') replay.play();
}

async function storeResult(app, log) {
  const id = 'm' + Date.now().toString(36);
  const ts = teamStats(log), ps = playerStats(log);
  const ratings = {};
  for (const p of ps) if (p.team === 0) ratings[p.id] = { rating: p.rating, goals: p.goals, assists: p.assists };
  const summary = { id, at: Date.now(), opp: log.teams[1].name, oppColor: app.state.opp.teamColor, score: log.score, formation: log.teams[0].formation, oppFormation: log.teams[1].formation, tactic: log.teams[0].tacticName, xg: ts.map(s => +s.xg.toFixed(2)), ratings, seed: log.seed };
  app.state.history = [...(app.state.history || []), summary].slice(-60);
  // 컨디션: 경기 후 남은 체력 반영 (다음 경기 전 일부 회복)
  log.roster.forEach((r, i) => { if (r.team !== 0) return; const p = app.state.our.players.find(q => q.id === r.id); if (p) p.condition = Math.min(100, Math.round(log.stamina[i] + (100 - log.stamina[i]) * 0.7)); });
  app.save();
  try { await matchesDB.put({ id, log, summary }); } catch (e) { app.toast('리플레이 저장 실패 · 결과만 남김'); }
  app.ui.lastMatchId = id;
  return id;
}

export const actions = {
  async kick(app) {
    const { our, opp } = app.state;
    app.ui.matchPhase = 'sim'; app.ui.simProgress = 0; app.render();
    try {
      const log = await playMatch({ team: { ...our, tactics: undefined }, tactic: app.tactic }, { team: opp, tactic: opp.tactic }, {
        onProgress: p => { app.ui.simProgress = p; const b = document.getElementById('simbar'); if (b) b.style.width = Math.round(p * 100) + '%'; },
      });
      app.matchLog = log; app.ui.liveFrame = 0;
      await storeResult(app, log);
      app.ui.matchPhase = 'live';
    } catch (e) { console.error(e); app.ui.matchPhase = 'pre'; app.toast('경기 계산 중 오류가 났음'); }
    if (app.ui.screen === 'match') app.render();
  },
  speed(app, ds) { app.ui.speed = +ds.s; replay && replay.setSpeed(+ds.s); app.root.querySelectorAll('[data-a="speed"]').forEach(b => b.classList.toggle('on', b.dataset.s === ds.s)); },
  pp(app) { replay && replay.toggle(); },
  nextHl(app) {
    if (!replay) return; const log = app.matchLog, now = replay.frame * log.frameEvery + 60;
    const e = log.events.find(v => v.t > now + 100 && (v.type === 'goal' || (v.type === 'shot' && v.xg > 0.08)));
    if (!e) { actions.toEnd(app); return; }
    replay.seek(Math.max(0, Math.floor(e.t / log.frameEvery) - 50)); replay.setSpeed(Math.min(replay.speed, 8)); app.ui.speed = Math.min(app.ui.speed || 16, 8);
    app.root.querySelectorAll('[data-a="speed"]').forEach(b => b.classList.toggle('on', +b.dataset.s === app.ui.speed));
    replay.play();
  },
  toEnd(app) { if (replay) { replay.pause(); replay.seek(app.matchLog.nFrames - 1); } app.ui.matchPhase = 'done'; const fd = app.root.querySelector('#feed'); if (fd) fd.innerHTML = feed(app.matchLog, app.matchLog.nFrames - 1); },
  report(app) { leave(); app.ui.liveFrame = 0; const id = app.ui.lastMatchId; app.ui.matchPhase = 'pre'; app.go('records', { recordId: id, reportTab: 'summary' }); },
};
