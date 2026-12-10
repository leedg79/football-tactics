// 경기 — 계산(워커) → 2D 중계(기록된 프레임 재생) → 리포트
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, I, posBadge } from '../dom.js';
import { lineOfPos } from '../../data/attributes.js';
import { playMatch } from '../../match/match.js';
import { createReplay, clockAt, attachScrub } from '../../replay/renderer.js';
import { teamStats, playerStats } from '../../analysis/stats.js';
import { matchDigest, tacticSnap, tacticDiff } from '../../analysis/career.js';
import { matchesDB } from '../../save/store.js';
import { TEAM_LINES, TEAM_STYLES } from '../../data/generator.js';
import { SHOUTS, SHOUT_CONFLICT } from '../../engine/engine.js';
import { FORMATIONS, ATTACK_SHAPES, DEFEND_SHAPES } from '../../data/formations.js';
import { changeFormation } from '../../tactics/resolve.js';

let replay = null;
const SPEEDS = [2, 4, 8, 16, 32, 64];

export function leave(app) { if (replay) { if (app) app.ui.liveFrame = replay.frame; replay.destroy(); replay = null; } }

export function fmtClock(log, frame) {
  const sec = clockAt(log, frame), m = Math.floor(sec / 60) + 1;     // 0:00~0:59 = 1분
  const h2 = frame * log.frameEvery >= (log.halves[1]?.start ?? Infinity);
  if (!h2 && m > 45) return `45+${m - 45}'`;
  if (h2 && m > 90) return `90+${m - 90}'`;
  return `${m}'`;
}

function scoreAt(log, frame) {
  const tick = frame * log.frameEvery, s = [0, 0];
  for (const e of log.events) { if (e.t > tick) break; if (e.type === 'goal') s[e.team]++; }
  return s;
}

// Current replay position only; never show future events.
export function liveStats(log, frame) {
  const tick=frame*log.frameEvery, S=[0,1].map(()=>({shots:0,target:0,xg:0,passes:0,ok:0,fouls:0,corners:0,saves:0,poss:0,tackles:0,crosses:0}));
  for(const e of log.events){if(e.t>tick)break;const x=S[e.team];if(!x)continue;
    if(e.type==='shot'){x.shots++;x.xg+=e.xg||0;if(['goal','saved'].includes(e.outcome))x.target++;}
    if(e.type==='pass'){x.passes++;if(e.ok)x.ok++;if(e.cross||e.kickKind==='cross')x.crosses++;}if(e.type==='tackle'&&e.ok)x.tackles++;if(e.type==='foul')x.fouls++;if(e.type==='corner')x.corners++;if(e.type==='save')x.saves++;
  }
  const counts=[0,0];let last=-1;
  if(log.frames)for(let f=0;f<=Math.min(log.nFrames-1,Math.floor(frame));f++){const owner=log.frames[f*log.frameStride+47];if(owner>=0&&owner<22)last=owner<11?0:1;if(last>=0)counts[last]++;}
  const total=counts[0]+counts[1];S[0].poss=total?Math.round(100*counts[0]/total):50;S[1].poss=100-S[0].poss;
  return S;
}
function overviewHTML(log,frame){
 const s=liveStats(log,frame);return [['poss','점유율'],['shots','슈팅'],['xg','xG 누적'],['ok','패스 성공'],['tackles','태클 성공'],['crosses','크로스']].map(([k,l])=>{const a=s[0][k],b=s[1][k],v=a+b?100*a/(a+b):50;
  const fmt=t=>k==='poss'?t.poss+'%':k==='xg'?t.xg.toFixed(2):k==='ok'?`${t.ok}<small> ${t.passes?Math.round(100*t.ok/t.passes):0}%</small>`:t[k];
  return `<div class="live-stat"><div><b>${fmt(s[0])}</b><span>${l}</span><b>${fmt(s[1])}</b></div><div class="live-meter"><i style="width:${v}%"></i></div></div>`}).join('');
}
function liveStatsHTML(log,frame){
 const s=liveStats(log,frame);return [['poss','점유율','%'],['shots','슈팅',''],['target','유효 슈팅',''],['xg','xG',''],['passes','패스',''],['ok','패스 성공',''],['corners','코너킥',''],['fouls','파울',''],['saves','선방','']].map(([k,l,u])=>{const a=s[0][k],b=s[1][k],v=a+b?100*a/(a+b):50;const fmt=x=>(k==='xg'?x.toFixed(2):x)+u;return `<div class="live-stat"><div><b>${fmt(a)}</b><span>${l}</span><b>${fmt(b)}</b></div><div class="live-meter"><i style="width:${v}%"></i></div></div>`}).join('');
}

function feed(log, frame) {
  const tick = frame * log.frameEvery, R = log.roster;
  const items = [];
  for (const e of log.events) {
    if (e.t > tick) break;
    if (e.type === 'goal') items.push(`<div class="ev goal"><span class="num" style="width:30px">${fmtClock(log, e.t / log.frameEvery)}</span>⚽ ${esc(R[e.p].name)}${e.own ? ' (자책)' : ''}${e.a >= 0 ? ` <span class="dim" style="font-weight:400">도움 ${esc(R[e.a].name)}</span>` : ''}</div>`);
    else if (e.type === 'shot' && e.outcome !== 'goal') items.push(`<div class="ev"><span class="num dim" style="width:30px">${fmtClock(log, e.t / log.frameEvery)}</span><span style="color:${e.team ? '#ff9b9b' : '#a9cbff'}">슈팅</span> ${esc(R[e.p].name)} · ${{ saved: '선방', off: '빗나감', blocked: '막힘' }[e.outcome] || ''} <span class="dim">xG ${e.xg.toFixed(2)}</span></div>`);
    else if (e.type === 'half' && e.n === 2) items.push(`<div class="ev" style="color:var(--yel)">— 후반 시작 —</div>`);
    else if (e.type === 'penalty') items.push(`<div class="ev" style="color:var(--yel)"><span class="num" style="width:30px">${fmtClock(log, e.t / log.frameEvery)}</span>페널티킥</div>`);
  }
  return items.reverse().join('');
}

// 진행 막대: 화면 폭 전체, 골·슈팅 표시, 앞뒤 버튼(일시정지하고 한 칸씩), 위아래로 손가락을 떼면 정밀 끌기
export function scrubBar(log, f, p) {
  const marks = log.events.filter(e => e.type === 'goal' || e.type === 'shot').map(e => `<span class="mk" style="left:${e.t / log.ticks * 100}%;background:${e.type === 'goal' ? 'var(--yel)' : e.team ? '#ff9b9b' : '#a9cbff'};${e.type === 'goal' ? 'height:20px;top:2px;width:4px' : 'opacity:.7'}"></span>`).join('');
  const st = (s, l) => `<button class="btn" data-a="step" data-s="${s}" data-p="${p}" aria-label="${l}">${l}</button>`;
  return `<div class="scrub">${st(-10, '−10초')}${st(-2, '−2초')}<div class="timeline" id="${p}tl" style="flex:1" aria-label="경기 진행 위치">${marks}<span class="pos" id="${p}tlpos" style="left:${(f / log.nFrames * 100).toFixed(2)}%"></span></div>${st(2, '+2초')}${st(10, '+10초')}<span class="num tl-time" id="${p}tltime">${fmtClock(log, f)}</span></div>`;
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
      ${phase === 'sim' ? `<div style="width:360px;display:flex;flex-direction:column;gap:6px;align-items:center"><span class="lbl">경기 계산 중…</span><span class="meter" style="width:100%;height:8px"><span id="simbar" style="width:${Math.round((ui.simProgress || 0) * 100)}%;height:8px;background:linear-gradient(90deg,#3c646d,#b3a5f1)"></span></span></div>`
      : `<div style="display:flex;gap:10px"><button class="btn" data-a="nav" data-to="tactics">전술 확인</button><button class="btn" data-a="nav" data-to="settings">상대 설정</button><button class="btn gold" data-a="kick" style="height:36px;padding:0 22px">킥오프${I.next}</button></div>
        <span class="lbl">경기는 먼저 끝까지 계산한 뒤 2D로 재생함 · 같은 기록으로 리플레이·스탯·히트맵·패스맵을 만듦</span>`}
    </div>`;
    return topbar(app, '경기', phase === 'sim' ? '계산 중' : '킥오프 준비') + `<div class="content">${content}</div>` + tacMenuSheet(app);
  }
  // 중계
  const log = app.matchLog;
  const f=ui.liveFrame||0,sc=scoreAt(log,f);
  const scoreboard=`<div class="match-score"><div><b class="ell">${esc(log.teams[0].name)}</b><span class="lbl">${esc(app.live?.tactic.formation||log.teams[0].formation)}</span></div><div class="score-center"><span id="clock" class="lbl">${fmtClock(log,f)}</span><b id="score" class="num">${sc[0]} - ${sc[1]}</b></div><div><b class="ell">${esc(log.teams[1].name)}</b><span class="lbl">${esc(log.teams[1].formation)}</span></div></div>`;
  const right = `<div class="match-events">
    <div class="card match-feed">${scoreboard}<div class="board-heading"><b>경기 개요</b></div><div class="scroll" id="overview">${overviewHTML(log,f)}</div></div>
    <div class="seg">${SPEEDS.map(s => `<button class="${(ui.speed || 16) === s ? 'on' : ''}" data-a="speed" data-s="${s}">${s}×</button>`).join('')}</div>
    <div style="display:flex;gap:6px"><button class="btn" id="pp" data-a="pp" style="flex:1;padding:0 6px">${I.pause}일시정지</button><button class="btn" data-a="nextHl" style="flex:1;padding:0 6px">다음 장면</button><button class="btn" data-a="toEnd" style="flex:1;padding:0 6px">끝으로</button></div>
    <div style="display:flex;gap:6px"><button class="btn pri" data-a="openLive" style="flex:1" ${ui.matchPhase === 'done' ? 'disabled' : ''}>교체·전술</button><button class="btn ${ui.matchPhase === 'done' ? 'gold' : ''}" data-a="report" style="flex:1">리포트${I.chevR}</button></div>
    ${app.live && app.live.shouts.length ? `<span class="lbl ell yel">지시: ${app.live.shouts.map(k => SHOUTS[k].label).join(' · ')}</span>` : ''}</div>`;
  return topbar(app, '경기', '실시간 경기 분석') + `<div class="match-workspace"><div class="match-grid"><section class="card match-pitch" style="position:relative"><canvas class="match-canvas" id="mc" aria-label="경기 2D 화면"></canvas>${ui.waitStart && ui.matchPhase === 'live' ? `<div class="start-ov" id="startOv"><button class="btn gold" data-a="startPlay" style="height:40px;padding:0 28px;font-size:15px">${I.play}경기 시작</button><span class="lbl">오른쪽에서 배속을 고른 뒤 시작</span></div>` : ''}</section>${right}</div>${scrubBar(log,f,'m')}</div>`+livePanel(app)+tacMenuSheet(app);
}

export function after(app, root) {
  if (!(app.ui.matchPhase === 'live' || app.ui.matchPhase === 'done')) return;
  const log = app.matchLog, cv = root.querySelector('#mc');
  const start = replay ? replay.frame : (app.ui.liveFrame || 0), wasPlaying = replay ? replay.playing : app.ui.matchPhase === 'live' && !app.ui.waitStart;
  if (replay) replay.destroy();
  let lastSec = -1;
  replay = createReplay(cv, log, {
    start, speed: app.ui.speed || 16, scale: () => app.scale || 1,
    onFrame: f => {
      const tp = root.querySelector('#mtlpos'); if (tp) tp.style.left = (f / log.nFrames * 100) + '%';
      const tt = root.querySelector('#mtltime'); if (tt) tt.textContent = fmtClock(log, f);
      const sec = Math.floor(clockAt(log, f));
      if (sec === lastSec) return; lastSec = sec;
      const s = scoreAt(log, f);
      const el = root.querySelector('#score'); if (el) el.textContent = `${s[0]} - ${s[1]}`;
      const ck = root.querySelector('#clock'); if (ck) ck.textContent = fmtClock(log, f);
      const fd = root.querySelector('#feed'); if (fd && sec % 2 === 0) fd.innerHTML = feed(log, f); const ls=root.querySelector('#liveStats');if(ls)ls.innerHTML=liveStatsHTML(log,f);const ov=root.querySelector('#overview');if(ov)ov.innerHTML=overviewHTML(log,f);
    },
    onEnd: () => { app.ui.matchPhase = 'done'; const fd = root.querySelector('#feed'); if (fd) fd.innerHTML = feed(log, log.nFrames - 1); const ov = root.querySelector('#overview'); if (ov) ov.innerHTML = overviewHTML(log, log.nFrames - 1); const b = root.querySelector('[data-a="report"]'); if (b) b.classList.add('gold'); },
    onState: playing => { const b = root.querySelector('#pp'); if (b) b.innerHTML = playing ? `${I.pause}일시정지` : `${I.play}재생`; },
  });
  if (wasPlaying && app.ui.matchPhase === 'live') replay.play();
  const tl = root.querySelector('#mtl');
  attachScrub(tl, replay, log.nFrames, f => syncTo(app, root, log, f), fine => tl.classList.toggle('fine', fine));
  lastSync = () => { lastSec = -1; };
}


let lastSync = () => {};
function syncTo(app, root, log, f) {
  app.ui.liveFrame = f; lastSync();
  const s = scoreAt(log, f), el = root.querySelector('#score'); if (el) el.textContent = `${s[0]} - ${s[1]}`;
  const ck = root.querySelector('#clock'); if (ck) ck.textContent = fmtClock(log, f);
  const fd = root.querySelector('#feed'); if (fd) fd.innerHTML = feed(log, f); const ls=root.querySelector('#liveStats');if(ls)ls.innerHTML=liveStatsHTML(log,f);const ov=root.querySelector('#overview');if(ov)ov.innerHTML=overviewHTML(log,f);
  const tp = root.querySelector('#mtlpos'); if (tp) tp.style.left = (f / log.nFrames * 100) + '%';
  const tt = root.querySelector('#mtltime'); if (tt) tt.textContent = fmtClock(log, f);
}

// ── 경기 중 전술·사이드라인 지시 ──
const LIVE_TEAM = [
  ['line', '수비 라인', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]],
  ['pressLine', '압박 라인', [['low', '로우'], ['mid', '미드'], ['high', '하이']]],
  ['pressIntensity', '압박 강도', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]],
  ['tempo', '템포', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]],
  ['directness', '직선성', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]],
  ['attWidth', '공격 폭', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]],
  ['defWidth', '수비 폭', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]],
];
function livePanel(app) {
  if (!app.ui.livePanel || !app.live) return '';
  const t = app.live.tactic, o = app.state.our, log = app.matchLog;
  const presets = ['A', 'B', 'C'].map(k => `<button class="btn sm" data-a="livePreset" data-k="${k}" style="flex:1">${esc(o.tactics[k].name)}</button>`).join('');
  const sel = (key, opts, cur, label) => `<label class="lbl" style="display:flex;flex-direction:column;gap:2px">${label}<select class="inl" style="height:24px;font-size:11px" data-c="liveSel" data-k2="${key}">${opts.map(v => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v === 'auto' ? '자동' : v)}</option>`).join('')}</select></label>`;
  const left = `<div style="display:flex;flex-direction:column;gap:6px;min-width:0">
    <span class="lbl">프리셋 불러오기 (지금 뛰는 11명 유지)</span><div style="display:flex;gap:4px">${presets}</div>
    ${sel('formation', FORMATIONS.map(f => f.name), t.formation, '포메이션')}
    ${sel('attackShape', ['auto', ...Object.keys(ATTACK_SHAPES)], t.attackShape, '공격 시')}
    ${sel('defendShape', ['auto', ...Object.keys(DEFEND_SHAPES)], t.defendShape, '수비 시')}</div>`;
  const mid = `<div style="display:flex;flex-direction:column;gap:3px;min-width:0">${LIVE_TEAM.map(([k, l, opts]) => `<div style="display:flex;align-items:center;gap:6px"><span class="lbl" style="width:54px;flex:none">${l}</span><div class="seg" style="flex:1">${opts.map(([v, tl]) => `<button class="${String(t.team[k]) === String(v) ? 'on' : ''}" data-a="liveTeam" data-k2="${k}" data-v="${v}">${tl}</button>`).join('')}</div></div>`).join('')}</div>`;
  const shouts = Object.entries(SHOUTS).map(([k, v]) => `<button class="btn sm ${app.live.shouts.includes(k) ? 'pri' : ''}" data-a="shout" data-k="${k}">${v.label}</button>`).join('');
  const right = `<div style="display:flex;flex-direction:column;gap:6px;min-width:0"><span class="lbl">사이드라인 지시 · 여러 개 가능</span><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px">${shouts}</div></div>`;
  const clock = fmtClock(log, replay ? replay.frame : (app.ui.liveFrame || 0));
  const tabs = `<div class="seg" style="width:220px">${[['sub', '선수 교체'], ['tac', '전술·지시']].map(([k, l]) => `<button class="${(app.ui.liveTab || 'sub') === k ? 'on' : ''}" data-a="liveTab" data-t="${k}">${l}</button>`).join('')}</div>`;
  const bodyHTML = (app.ui.liveTab || 'sub') === 'sub' ? subPanel(app) : `<div style="display:grid;grid-template-columns:180px minmax(0,1fr) 210px;gap:12px">${left}${mid}${right}</div>`;
  return `<div class="sheet-bg" data-a="closeLive"><div class="sheet" data-a="noop"><div class="grab"></div>
    <h2>${clock} 경기 운영 ${tabs} <span class="lbl">적용하면 이 시점부터 다시 계산함 · 지금까지의 경기는 그대로</span><span style="flex:1"></span><button class="btn sm" data-a="closeLive">취소</button><button class="btn sm gold" data-a="applyLive">적용</button></h2>
    ${bodyHTML}</div></div>`;
}

// ── 선수 교체: 피치 위 선수와 벤치 선수를 순서 상관없이 연달아 누르면 교체(최대 5명, 3번) ──
function subState(app) {
  const log = app.matchLog, now = (replay ? replay.frame : (app.ui.liveFrame || 0)) * log.frameEvery;
  const done = (log.subs || []).filter(s => s.team === 0 && s.tick <= now);
  const outIds = new Set(done.map(s => log.roster[s.out]?.id));
  const startL = app.ui.liveDraft?.tactic.lineup || app.live.tactic.lineup, curL = app.live.tactic.lineup;
  const pending = curL.filter(id => !startL.includes(id)).length;
  return { now, done, outIds, pending, used: done.length + pending, windows: new Set(done.map(s => s.tick)).size + (pending ? 1 : 0), startL };
}
function staminaNow(app, id) {
  const log = app.matchLog, st = subState(app), hist = log.conditionHistory || [];
  const slot = log.roster.findIndex(r => r.id === id && r.team === 0); if (slot < 0) return null;
  const sl = log.roster[slot].sub ? log.roster[slot].slotE : slot;
  const rec = [...hist].reverse().find(h => h.minute * 60 <= (st.now / 10) * (log.timeScale || 1));
  return rec ? Math.round(rec.values[sl]) : 100;
}
function subPanel(app) {
  const o = app.state.our, byId = Object.fromEntries(o.players.map(p => [p.id, p])), st = subState(app), L = app.live.tactic.lineup, pick = app.ui.subPick;
  const onRows = L.map((id, slot) => { const p = byId[id]; if (!p) return ''; const fresh = !st.startL.includes(id), stam = staminaNow(app, id);
    return `<button class="sub-row ${pick?.id === id ? 'pick' : ''} ${fresh ? 'fresh' : ''}" data-a="subTap" data-side="on" data-id="${id}">${posBadge(p.pos, lineOfPos(p.pos))}<span class="num dim">${p.number}</span><span class="ell">${esc(p.name || p.lastName + p.firstName)}</span><span class="num" style="color:${stam != null && stam < 50 ? 'var(--bad)' : stam != null && stam < 70 ? 'var(--yel)' : 'var(--ok)'}">${fresh ? '교체 투입' : stam == null ? '' : '체력 ' + stam + '%'}</span></button>`; }).join('');
  const bench = o.players.filter(p => !L.includes(p.id));
  const benchRows = bench.map(p => { const out = st.outIds.has(p.id) || (st.startL.includes(p.id) && !L.includes(p.id));
    return `<button class="sub-row ${pick?.id === p.id ? 'pick' : ''}" data-a="subTap" data-side="bench" data-id="${p.id}" ${out ? 'disabled' : ''}>${posBadge(p.pos, lineOfPos(p.pos))}<span class="num dim">${p.number}</span><span class="ell">${esc(p.name || p.lastName + p.firstName)}</span><span class="lbl">${st.outIds.has(p.id) ? '교체되어 나감' : out ? '나갈 예정' : ''}</span></button>`; }).join('');
  return `<div style="display:flex;gap:10px;align-items:center;margin-bottom:6px"><span class="lbl">교체 <b class="num" style="color:#fff">${st.used}</b> / 5명 · 기회 <b class="num" style="color:#fff">${st.windows}</b> / 3번 · 두 선수를 연달아 누르면 바뀜 · '적용'을 누르면 이 시점부터 다시 계산</span>${st.pending ? `<button class="btn sm" data-a="subUndo">교체 되돌리기</button>` : ''}</div>
    <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px"><div><span class="lbl">경기 중인 11명</span><div class="scroll" style="max-height:190px">${onRows}</div></div><div><span class="lbl">벤치 ${bench.length}명</span><div class="scroll" style="max-height:190px">${benchRows}</div></div></div>`;
}

async function storeResult(app, log, reuseId = null) {
  const id = reuseId || 'm' + Date.now().toString(36);
  const ts = teamStats(log), ps = playerStats(log);
  const ratings = {};
  for (const p of ps) if (p.team === 0) ratings[p.id] = { rating: p.rating, goals: p.goals, assists: p.assists };
  const prevH = (app.state.history || []).filter(h => h.id !== id).slice(-1)[0];
  const startTac = app.matchSetup?.home?.tactic || app.tactic, snap = tacticSnap(startTac);
  let dg = null; try { dg = matchDigest(log); } catch (e) { console.error(e); }
  const summary = { id, at: Date.now(), opp: log.teams[1].name, oppColor: app.state.opp.teamColor, score: log.score, formation: startTac.formation || log.teams[0].formation, oppFormation: log.teams[1].formation, tactic: log.teams[0].tacticName, xg: ts.map(s => +s.xg.toFixed(2)), ratings, seed: log.seed,
    snap, changes: tacticDiff(prevH?.snap, snap), liveChanges: (app.matchSetup?.changes || []).length, dg };
  app.state.history = [...(app.state.history || []).filter(h => h.id !== id), summary].slice(-60);
  // 컨디션: 경기 후 남은 체력 반영 (다음 경기 전 일부 회복) — 경기 시작 때 값 기준
  const startCond = app.matchSetup ? Object.fromEntries(app.matchSetup.home.team.players.map(p => [p.id, p.condition ?? 100])) : {};
  // 컨디션: 싱글 모드는 경기마다 100%에서 시작(경기 사이 회복 개념 없음)
  void startCond;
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
      const setup = JSON.parse(JSON.stringify({ home: { team: { ...our, tactics: undefined }, tactic: app.tactic }, away: { team: opp, tactic: opp.tactic } }));
      app.matchSetup = { ...setup, seed: Math.floor(Math.random() * 1e9), changes: [] };
      app.live = { tactic: JSON.parse(JSON.stringify(app.tactic)), shouts: [] };
      const t0 = performance.now();
      const log = await playMatch(setup.home, setup.away, { seed: app.matchSetup.seed,
        onProgress: p => { app.ui.simProgress = p; const b = document.getElementById('simbar'); if (b) b.style.width = Math.round(p * 100) + '%'; },
      });
      app.ui.calcMs = performance.now() - t0;
      app.matchLog = log; app.ui.liveFrame = 0;
      await storeResult(app, log);
      app.ui.matchPhase = 'live'; app.ui.waitStart = true;   // 배속 등을 고른 뒤 '시작'을 눌러야 재생
    } catch (e) { console.error(e); app.ui.matchPhase = 'pre'; app.toast('경기 계산 중 오류가 났음'); }
    if (app.ui.screen === 'match') app.render();
  },
  openLive(app) { if (replay) { replay.pause(); app.ui.liveFrame = replay.frame; } app.ui.livePanel = true; app.ui.liveDraft = JSON.parse(JSON.stringify(app.live)); app.render(); },
  closeLive(app) { if (app.ui.liveDraft) app.live = app.ui.liveDraft; app.ui.livePanel = false; app.ui.liveDraft = null; app.render(); },
  livePreset(app, ds) {
    const team = app.matchSetup.home.team, pre = JSON.parse(JSON.stringify(app.state.our.tactics[ds.k]));
    let t = changeFormation(team, app.live.tactic, pre.formation);
    t = { ...t, name: pre.name, roles: pre.roles, duties: pre.duties, free: pre.free, detail: pre.detail, team: pre.team, attackShape: pre.attackShape, defendShape: pre.defendShape };
    app.live.tactic = t; app.toast(`${pre.name}의 전술을 지금 선수들에게 적용`); app.render();
  },
  liveSel(app, ds) {
    if (ds.k2 === 'formation') app.live.tactic = changeFormation(app.matchSetup.home.team, app.live.tactic, ds.value);
    else app.live.tactic[ds.k2] = ds.value;
    app.render();
  },
  liveTab(app, ds) { app.ui.liveTab = ds.t; app.render(); },
  subUndo(app) { app.live.tactic.lineup = [...subState(app).startL]; app.ui.subPick = null; app.render(); },
  subTap(app, ds) {
    const pick = app.ui.subPick, L = app.live.tactic.lineup;
    if (!pick || pick.side === ds.side) { app.ui.subPick = pick?.id === ds.id ? null : { side: ds.side, id: ds.id }; return app.render(); }
    const onId = ds.side === 'on' ? ds.id : pick.id, benchId = ds.side === 'bench' ? ds.id : pick.id, st = subState(app);
    const wasIn = !st.startL.includes(onId);   // 방금 넣은 선수를 다시 바꾸는 경우는 교체 수가 늘지 않음
    if (!wasIn && st.used >= 5) { app.ui.subPick = null; app.toast('교체는 최대 5명까지'); return app.render(); }
    if (!wasIn && !st.pending && st.windows >= 3) { app.ui.subPick = null; app.toast('교체 기회 3번을 모두 썼음'); return app.render(); }
    L[L.indexOf(onId)] = benchId; app.ui.subPick = null; app.render();
  },
  liveTeam(app, ds) { app.live.tactic.team[ds.k2] = isNaN(+ds.v) ? ds.v : +ds.v; app.render(); },
  shout(app, ds) {
    const L = app.live.shouts, k = ds.k;
    if (L.includes(k)) app.live.shouts = L.filter(x => x !== k);
    else { const pair = SHOUT_CONFLICT.find(p => p.includes(k)); app.live.shouts = [...L.filter(x => !(pair && pair.includes(x))), k]; }
    app.render();
  },
  async applyLive(app) {
    const log = app.matchLog, f = replay ? replay.frame : (app.ui.liveFrame || 0);
    const tick = Math.floor(f) * log.frameEvery + 1;
    const setup = app.matchSetup;
    setup.changes = [...setup.changes.filter(c => c.tick < tick), { tick, team: 0, tactic: JSON.parse(JSON.stringify(app.live.tactic)), shouts: [...app.live.shouts] }];
    app.ui.livePanel = false; app.ui.liveDraft = null;
    app.toast('이 시점부터 다시 계산하는 중…', 1500);
    try {
      const t0 = performance.now();
      const nl = await playMatch(setup.home, setup.away, { seed: setup.seed, changes: setup.changes });
      app.ui.calcMs = performance.now() - t0;
      app.matchLog = nl; app.ui.liveFrame = f; leave();
      await storeResult(app, nl, app.ui.lastMatchId);
      app.ui.matchPhase = 'live';
    } catch (e) { console.error(e); app.toast('다시 계산하지 못했음'); }
    if (app.ui.screen === 'match') app.render();
  },
  speed(app, ds) { app.ui.speed = +ds.s; replay && replay.setSpeed(+ds.s); app.root.querySelectorAll('[data-a="speed"]').forEach(b => b.classList.toggle('on', b.dataset.s === ds.s)); },
  pp(app) { if (app.ui.waitStart) return actions.startPlay(app); replay && replay.toggle(); },
  startPlay(app) { app.ui.waitStart = false; app.root.querySelector('#startOv')?.remove(); replay && replay.play(); },
  step(app, ds) { if (!replay) return; replay.pause(); const log = app.matchLog, f = Math.max(0, Math.min(log.nFrames - 1, replay.frame + (+ds.s) * 10 / log.frameEvery)); replay.seek(f); syncTo(app, app.root, log, f); },
  nextHl(app) {
    if (!replay) return; app.ui.waitStart = false; app.root.querySelector('#startOv')?.remove(); const log = app.matchLog, now = replay.frame * log.frameEvery + 60;
    const e = log.events.find(v => v.t > now + 100 && (v.type === 'goal' || (v.type === 'shot' && v.xg > 0.08)));
    if (!e) { actions.toEnd(app); return; }
    replay.seek(Math.max(0, Math.floor(e.t / log.frameEvery) - 50)); replay.setSpeed(Math.min(replay.speed, 8)); app.ui.speed = Math.min(app.ui.speed || 16, 8);
    app.root.querySelectorAll('[data-a="speed"]').forEach(b => b.classList.toggle('on', +b.dataset.s === app.ui.speed));
    replay.play();
  },
  toEnd(app) { app.ui.waitStart = false; app.root.querySelector('#startOv')?.remove(); if (replay) { replay.pause(); replay.seek(app.matchLog.nFrames - 1); } app.ui.matchPhase = 'done'; const fd = app.root.querySelector('#feed'); if (fd) fd.innerHTML = feed(app.matchLog, app.matchLog.nFrames - 1); const ov = app.root.querySelector('#overview'); if (ov) ov.innerHTML = overviewHTML(app.matchLog, app.matchLog.nFrames - 1); },
  report(app) { leave(); app.ui.liveFrame = 0; const id = app.ui.lastMatchId; app.ui.matchPhase = 'pre'; app.go('records', { recordId: id, reportTab: 'summary' }); },
};
