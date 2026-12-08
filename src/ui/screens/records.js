// 기록 — 경기 목록과 리포트 (요약·선수·패스맵·히트맵·리플레이·전술 검증)
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, I } from '../dom.js';
import { matchesDB } from '../../save/store.js';
import { teamStats, playerStats, heatmap, passMap, tacticalCheck } from '../../analysis/stats.js';
import { createReplay, clockAt } from '../../replay/renderer.js';
import { fmtClock } from './match.js';
import { tacticMetrics } from '../../tactics/resolve.js';
import { ROLES } from '../../data/roles.js';

let rp = null;
export function leave() { if (rp) { rp.destroy(); rp = null; } }
const TABS = [['summary', '요약'], ['players', '선수'], ['passmap', '패스맵'], ['heatmap', '히트맵'], ['replay', '리플레이'], ['check', '전술 검증']];

function list(app) {
  const h = (app.state.history || []).slice().reverse();
  const rows = h.map(r => {
    const res = r.score[0] > r.score[1] ? ['승', 'var(--ok)'] : r.score[0] < r.score[1] ? ['패', 'var(--bad)'] : ['무', 'var(--sub)'];
    return `<button class="rw" style="grid-template-columns:26px 90px minmax(0,1fr) 120px 50px 80px;height:28px" data-a="open" data-id="${r.id}">
      <span class="tag" style="background:${res[1]}22;color:${res[1]};font-weight:700">${res[0]}</span><span class="lbl">${new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
      <span class="ell">vs ${esc(r.opp)} <span class="dim">· ${esc(r.oppFormation)}</span></span><span class="ell lbl">${esc(r.tactic || '')} · ${esc(r.formation)}</span><b class="num" style="font-size:14px">${r.score[0]} - ${r.score[1]}</b><span class="lbl num">xG ${r.xg[0].toFixed(2)}-${r.xg[1].toFixed(2)}</span></button>`;
  }).join('');
  return `<div class="card tbl"><div class="hd" style="grid-template-columns:26px 90px minmax(0,1fr) 120px 50px 80px"><span></span><span>일시</span><span>상대</span><span>우리 전술</span><span>스코어</span><span>xG</span></div><div class="scroll" style="flex:1;min-height:0">${rows || '<div class="sep">아직 경기 기록이 없음 · 경기를 하면 여기에 쌓임</div>'}</div></div>`;
}

function statBars(log) {
  const S = teamStats(log);
  const row = (label, a, b, fmt = v => v, pa = null, pb = null) => {
    const va = pa ?? a, vb = pb ?? b, tot = (va + vb) || 1;
    return `<div class="statrow"><b class="num" style="text-align:right;font-size:13px;white-space:nowrap">${fmt(a)}</b><div style="display:flex;flex-direction:column;gap:2px;min-width:0"><span class="lbl ell" style="text-align:center">${label}</span><div class="bars"><span style="width:${va / tot * 100}%;background:var(--bar)"></span><span style="flex:1;background:#ff6b6b"></span></div></div><b class="num" style="font-size:13px;white-space:nowrap">${fmt(b)}</b></div>`;
  };
  const [a, b] = S;
  return `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px">
    <div>${row('점유율', a.possession + '%', b.possession + '%', v => v, a.possession, b.possession)}${row('슈팅 (유효)', `${a.shots} (${a.onTarget})`, `${b.shots} (${b.onTarget})`, v => v, a.shots, b.shots)}${row('기대 득점 xG', a.xg.toFixed(2), b.xg.toFixed(2), v => v, a.xg, b.xg)}
      ${row('패스 (성공률)', `${a.passes} (${a.passAcc}%)`, `${b.passes} (${b.passAcc}%)`, v => v, a.passes, b.passes)}${row('전진 패스', a.progPasses, b.progPasses)}${row('크로스 (성공)', `${a.crosses} (${a.crossOk})`, `${b.crosses} (${b.crossOk})`, v => v, a.crosses, b.crosses)}</div>
    <div>${row('태클 (성공)', `${a.tackles} (${a.tacklesWon})`, `${b.tackles} (${b.tacklesWon})`, v => v, a.tacklesWon, b.tacklesWon)}${row('가로채기', a.interceptions, b.interceptions)}${row('선방', a.saves, b.saves)}
      ${row('파울', a.fouls, b.fouls)}${row('코너킥', a.corners, b.corners)}${row('오프사이드', a.offsides, b.offsides)}${row('뛴 거리 km', a.distance, b.distance)}</div></div>`;
}

function summary(log) {
  const R = log.roster;
  const goals = t => log.events.filter(e => e.type === 'goal' && e.team === t).map(e => `<div class="lbl ell" style="color:#fff">${fmtClock(log, e.t / log.frameEvery)} ${esc(R[e.p].name)}${e.own ? ' (자책)' : ''}${e.a >= 0 ? ` <span class="dim">도움 ${esc(R[e.a].name)}</span>` : ''}</div>`).join('');
  return `<div class="card" style="flex:none;width:200px;padding:10px;display:flex;flex-direction:column;gap:6px">
      <div style="display:flex;align-items:center;gap:6px"><span class="ell" style="flex:1;font-size:12px;font-weight:700;text-align:right">${esc(log.teams[0].name)}</span><b class="num" style="font-size:26px;color:var(--yel);white-space:nowrap">${log.score[0]} - ${log.score[1]}</b><span class="ell" style="flex:1;font-size:12px;font-weight:700">${esc(log.teams[1].name)}</span></div>
      <div class="lbl" style="text-align:center">${esc(log.teams[0].formation)} vs ${esc(log.teams[1].formation)}</div>
      <div style="border-top:1px solid var(--line);padding-top:6px;display:flex;flex-direction:column;gap:2px">${goals(0) || '<span class="lbl dim">득점 없음</span>'}</div>
      <div style="border-top:1px solid var(--line);padding-top:6px;display:flex;flex-direction:column;gap:2px">${goals(1) || '<span class="lbl dim">실점 없음</span>'}</div></div>
    <div class="card scroll" style="flex:1;min-width:0;padding:6px 12px">${statBars(log)}</div>`;
}

function players(log) {
  const P = playerStats(log);
  const COL = '34px minmax(0,1fr) 34px 22px 22px 60px 24px 34px 26px 34px';
  const tbl = t => {
    const rows = P.filter(p => p.team === t).sort((a, b) => b.rating - a.rating).map(p => `<div class="rw" style="grid-template-columns:${COL};display:grid">
      <span class="lbl">${esc(p.pos)}</span><span class="ell" data-fit>${esc(p.name)}</span><b class="num" style="color:${p.rating >= 7.5 ? 'var(--ok)' : p.rating < 6 ? 'var(--bad)' : '#fff'}">${p.rating.toFixed(1)}</b><span class="num">${p.goals}</span><span class="num">${p.assists}</span>
      <span class="num">${p.passOk}/${p.passes}</span><span class="num">${p.keyPasses}</span><span class="num">${p.tacklesWon}/${p.tackles}</span><span class="num">${p.interceptions}</span><span class="num">${(p.dist / 1000).toFixed(1)}</span></div>`).join('');
    return `<div class="card tbl"><div class="hd" style="grid-template-columns:${COL}"><span>포지션</span><span>${esc(log.teams[t].name)}</span><span>평점</span><span>골</span><span>도움</span><span>패스</span><span>키</span><span>태클</span><span>차단</span><span>km</span></div><div class="scroll" style="flex:1;min-height:0">${rows}</div></div>`;
  };
  return tbl(0) + tbl(1);
}

function hPitch(w, h, inner) {
  return `<div class="pitch h" style="width:${w}px;height:${h}px"><div class="ln" style="left:5px;right:5px;top:5px;bottom:5px"></div><div class="ln" style="top:5px;bottom:5px;left:50%;border-width:0 0 0 1.5px"></div>
    <div class="ln" style="left:50%;top:50%;width:${Math.round(h * 0.27)}px;height:${Math.round(h * 0.27)}px;transform:translate(-50%,-50%);border-radius:50%"></div>
    <div class="ln" style="top:21%;bottom:21%;left:5px;width:${Math.round(w * 0.15)}px;border-left:0"></div><div class="ln" style="top:21%;bottom:21%;right:5px;width:${Math.round(w * 0.15)}px;border-right:0"></div>${inner}
    <span style="position:absolute;right:10px;top:6px;font-size:10px;background:#00000066;padding:1px 8px;border-radius:10px">공격 방향 →</span></div>`;
}

function passmapView(app, log) {
  const ti = app.ui.pmTeam || 0, pm = passMap(log, ti);
  const w = 470, h = 304, X = x => 5 + x / 105 * (w - 10), Y = y => 5 + y / 68 * (h - 10);
  const by = Object.fromEntries(pm.nodes.map(n => [n.idx, n]));
  const maxN = Math.max(1, ...pm.pairs.map(p => p.n));
  let svg = `<svg width="${w}" height="${h}" style="position:absolute;inset:0" aria-label="패스맵">`;
  for (const p of pm.pairs.sort((a, b) => a.n - b.n)) {
    const a = by[p.a], b = by[p.b]; if (!a?.n || !b?.n) continue;
    const r = p.ok / p.n, col = r >= 0.85 ? '#43c27a' : r >= 0.7 ? '#ffd54a' : '#ff6b6b';
    svg += `<line x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(b.x)}" y2="${Y(b.y)}" stroke="${col}" stroke-opacity="${0.35 + 0.55 * p.n / maxN}" stroke-width="${1 + 6 * p.n / maxN}" stroke-linecap="round"><title>${p.n}회 · 성공 ${Math.round(r * 100)}%</title></line>`;
  }
  const maxT = Math.max(1, ...pm.nodes.map(n => n.n));
  for (const n of pm.nodes) {
    if (!n.n) continue;
    const r = 8 + 6 * n.n / maxT;
    svg += `<circle cx="${X(n.x)}" cy="${Y(n.y)}" r="${r}" fill="${ti ? '#ff6b6b' : '#f4f1ff'}" stroke="${ti ? '#2a0a0a' : '#7b57f5'}" stroke-width="2"/><text x="${X(n.x)}" y="${Y(n.y) + 4}" text-anchor="middle" font-family="Barlow Condensed" font-weight="700" font-size="12" fill="${ti ? '#2a0a0a' : '#1b1533'}">${n.number}</text>`;
  }
  svg += '</svg>';
  const leg = `<div class="card" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:6px">
    <div class="seg">${[0, 1].map(t => `<button class="${ti === t ? 'on' : ''}" data-a="pmTeam" data-t="${t}">${esc(log.teams[t].name)}</button>`).join('')}</div>
    <span class="lbl">원 = 평균 볼 터치 위치(크기 = 터치 수) · 선 굵기 = 두 선수 사이 패스 횟수(2회 이상)</span>
    <span class="lbl" style="display:flex;gap:10px"><span style="color:#43c27a">● 85% 이상</span><span style="color:#ffd54a">● 70~85%</span><span style="color:#ff6b6b">● 70% 미만</span></span>
    <div class="scroll" style="flex:1;min-height:0">${pm.nodes.filter(n => n.n).sort((a, b) => b.n - a.n).map(n => `<div style="display:flex;gap:6px;font-size:11px;height:18px;align-items:center"><span class="num" style="width:20px;color:var(--sub)">${n.number}</span><span class="ell" style="flex:1">${esc(n.name)}</span><span class="num">${n.n}</span></div>`).join('')}</div></div>`;
  return hPitch(w, h, svg) + leg;
}

function heatmapView(app, log) {
  const who = app.ui.hmWho ?? 'team0', mode = app.ui.hmMode || 'all';
  const hm = heatmap(log, who === 'team0' || who === 'team1' ? who : +who, mode);
  const w = 470, h = 304, cw = (w - 10) / hm.gx, ch = (h - 10) / hm.gy;
  let svg = `<svg width="${w}" height="${h}" style="position:absolute;inset:0" aria-label="히트맵">`;
  for (let y = 0; y < hm.gy; y++) for (let x = 0; x < hm.gx; x++) {
    const v = hm.g[y * hm.gx + x] / (hm.max || 1); if (v < 0.04) continue;
    const col = v > 0.7 ? '255,80,60' : v > 0.4 ? '255,170,60' : '255,230,90';
    svg += `<rect x="${5 + x * cw}" y="${5 + y * ch}" width="${cw + 0.5}" height="${ch + 0.5}" fill="rgba(${col},${(0.15 + 0.6 * v).toFixed(2)})"/>`;
  }
  svg += '</svg>';
  const opts = [['team0', log.teams[0].name + ' 전체'], ['team1', log.teams[1].name + ' 전체'], ...log.roster.map(r => [String(r.idx), `${r.team ? '상대' : '우리'} #${r.number} ${r.name}`])];
  const ctl = `<div class="card" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:8px">
    <label class="lbl" style="display:flex;flex-direction:column;gap:3px">대상<select class="inl" style="height:26px;font-size:11px" data-c="hmWho">${opts.map(([v, l]) => `<option value="${v}" ${String(who) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <div class="seg">${[['all', '전체'], ['att', '점유 시'], ['def', '비점유 시']].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-a="hmMode" data-m="${k}">${l}</button>`).join('')}</div>
    <span class="lbl">21×14 구역 · 항상 왼쪽→오른쪽 공격 기준으로 맞춤</span></div>`;
  return hPitch(w, h, svg) + ctl;
}

function replayView(app, log) {
  const marks = log.events.filter(e => e.type === 'goal' || e.type === 'shot').map(e => `<span class="mk" style="left:${e.t / log.ticks * 100}%;background:${e.type === 'goal' ? 'var(--yel)' : e.team ? '#ff9b9b' : '#c9bcff'};${e.type === 'goal' ? 'height:16px;top:2px;width:4px' : 'opacity:.7'}"></span>`).join('');
  const hl = log.events.filter(e => e.type === 'goal' || (e.type === 'shot' && e.xg > 0.15)).map(e => `<button class="btn sm" data-a="jump" data-f="${Math.max(0, Math.floor(e.t / log.frameEvery) - 75)}" style="justify-content:flex-start;width:100%">${fmtClock(log, e.t / log.frameEvery)} ${e.type === 'goal' ? '⚽ 골' : '슈팅'} · ${esc(log.roster[e.p].name)}</button>`).join('');
  return `<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px"><canvas class="match-canvas" id="rc" aria-label="리플레이"></canvas>
    <div style="flex:none;display:flex;align-items:center;gap:6px"><button class="btn icon" id="rpp" data-a="rpp" aria-label="재생">${I.play}</button><span id="rclock" class="num" style="width:44px;font-size:13px">0'</span>
    <div class="timeline" id="tl" style="flex:1">${marks}<span class="pos" id="tlpos" style="left:0"></span></div>
    <div class="seg" style="width:170px">${[1, 2, 4, 8].map(s => `<button class="${(app.ui.rpSpeed || 2) === s ? 'on' : ''}" data-a="rspeed" data-s="${s}">${s}×</button>`).join('')}</div></div></div>
    <div class="card scroll" style="flex:none;width:150px;padding:6px;display:flex;flex-direction:column;gap:4px"><span class="lbl">하이라이트 (15초 전부터)</span>${hl || '<span class="lbl dim">없음</span>'}</div>`;
}

function checkView(app, log) {
  const chk = tacticalCheck(log);
  const rows = [0, 1].map(t => {
    const tac = log.tacticsSnapshot[t];
    const setLine = 30 + (tac.team.line - 3) * 5;
    const restSet = (() => { try { const team = { players: Object.entries(log.attrsSnapshot[t]).map(([id, attrs]) => ({ id, attrs })) }; return tacticMetrics(tac, tac.lineup.map(id => team.players.find(p => p.id === id))).rest; } catch { return '-'; } })();
    const c = chk[t];
    const diffLine = c.line - (setLine - 8);
    return `<div class="card" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:6px">
      <span style="font-size:12px;font-weight:700" class="ell">${esc(log.teams[t].name)} · ${esc(tac.formation)}</span>
      <div class="tile"><span class="lbl">수비 라인 평균 높이 (비점유 시 뒤 4명)</span><span style="display:flex;gap:10px;align-items:baseline"><span class="lbl">설정 ${tac.team.line}단계</span><b class="num" style="font-size:16px">${c.line}m</b><span class="lbl ${Math.abs(diffLine) > 6 ? 'yel' : ''}">${diffLine > 6 ? '설정보다 높게 섰음' : diffLine < -6 ? '설정보다 많이 밀렸음' : '설정과 비슷함'}</span></span></div>
      <div class="tile"><span class="lbl">휴식 수비 (점유 시 공보다 5m 이상 뒤 필드 선수)</span><span style="display:flex;gap:10px;align-items:baseline"><span class="lbl">미리보기 ${restSet}명</span><b class="num" style="font-size:16px">${c.rest}명</b><span class="lbl ${c.rest < 4 ? 'yel' : ''}">${c.rest < 4 ? '역습 노출 많음' : '안정'}</span></span></div>
      <div class="tile"><span class="lbl">공격 시 폭 (필드 선수 좌우 간격)</span><span style="display:flex;gap:10px;align-items:baseline"><span class="lbl">공격 폭 ${tac.team.attWidth}단계</span><b class="num" style="font-size:16px">${c.width}m</b></span></div>
      <span class="lbl">역할: ${tac.roles.slice(1).map(r => esc(ROLES[r]?.name || '')).join(', ')}</span></div>`;
  });
  return rows.join('');
}

export function render(app) {
  const id = app.ui.recordId;
  if (!id) return topbar(app, '기록', `${(app.state.history || []).length}경기`) + `<div class="content">${list(app)}</div>` + tacMenuSheet(app);
  const rep = app.reportLog && app.reportLog.id === id ? app.reportLog : null;
  const tabs = `<div class="tabs">${TABS.map(([k, l]) => `<button data-a="rtab" data-t="${k}" class="${app.ui.reportTab === k ? 'on' : ''}"><span style="font-size:11px">${l}</span></button>`).join('')}</div>`;
  const back = `<button class="btn sm" data-a="list">${I.left}목록</button>`;
  if (!rep) return topbar(app, '경기 리포트', '불러오는 중', back) + `<div class="content"><div class="card" style="flex:1;display:flex;align-items:center;justify-content:center" class="lbl">${app.ui.reportErr ? esc(app.ui.reportErr) : '기록을 불러오는 중…'}</div></div>` + tabs;
  const log = rep.log;
  const views = { summary, players, passmap: l => passmapView(app, l), heatmap: l => heatmapView(app, l), replay: l => replayView(app, l), check: l => checkView(app, l) };
  return topbar(app, '경기 리포트', `vs ${esc(log.teams[1].name)} ${log.score[0]}-${log.score[1]}`, back) + `<div class="content">${views[app.ui.reportTab](log)}</div>` + tabs + tacMenuSheet(app);
}

export function after(app, root) {
  if (rp) { rp.destroy(); rp = null; }
  const id = app.ui.recordId;
  if (id && (!app.reportLog || app.reportLog.id !== id)) {
    app.ui.reportErr = null;
    matchesDB.get(id).then(r => {
      if (!r) { app.ui.reportErr = '이 경기의 상세 기록이 이 기기에 없음'; } else app.reportLog = { id, log: r.log };
      if (app.ui.screen === 'records' && app.ui.recordId === id) app.render();
    }).catch(() => { app.ui.reportErr = '기록을 열 수 없음'; app.render(); });
    return;
  }
  if (app.ui.reportTab === 'replay' && app.reportLog) {
    const log = app.reportLog.log, cv = root.querySelector('#rc');
    if (!log.frames) return;
    rp = createReplay(cv, log, {
      start: app.ui.rpFrame || 0, speed: app.ui.rpSpeed || 2, scale: () => app.scale || 1,
      onFrame: f => { app.ui.rpFrame = f; const p = root.querySelector('#tlpos'); if (p) p.style.left = (f / log.nFrames * 100) + '%'; const c = root.querySelector('#rclock'); if (c) c.textContent = fmtClock(log, f); },
      onState: pl => { const b = root.querySelector('#rpp'); if (b) b.innerHTML = pl ? I.pause : I.play; },
    });
    const tl = root.querySelector('#tl');
    tl.addEventListener('pointerdown', ev => { const r = tl.getBoundingClientRect(); rp.seek((ev.clientX - r.left) / r.width * log.nFrames); });
  }
}

export const actions = {
  open(app, ds) { app.ui.recordId = ds.id; app.ui.reportTab = 'summary'; app.ui.rpFrame = 0; app.render(); },
  list(app) { app.ui.recordId = null; app.render(); },
  rtab(app, ds) { app.ui.reportTab = ds.t; app.render(); },
  pmTeam(app, ds) { app.ui.pmTeam = +ds.t; app.render(); },
  hmWho(app, ds) { app.ui.hmWho = ds.value; app.render(); },
  hmMode(app, ds) { app.ui.hmMode = ds.m; app.render(); },
  rpp() { rp && rp.toggle(); },
  rspeed(app, ds) { app.ui.rpSpeed = +ds.s; rp && rp.setSpeed(+ds.s); app.root.querySelectorAll('[data-a="rspeed"]').forEach(b => b.classList.toggle('on', b.dataset.s === ds.s)); },
  jump(app, ds) { if (rp) { rp.seek(+ds.f); rp.play(); } },
};
