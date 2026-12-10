// 기록 — 경기 목록과 리포트
// 탭: 요약 · 선수 · 패스 네트워크 · 패스맵 · 슈팅맵 · 히트맵 · 공간 지배력 · 리플레이 · 전술 검증
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, I } from '../dom.js';
import { matchesDB } from '../../save/store.js';
import { teamStats, playerStats, tacticalCheck, passNetwork, shotList, ownGoalsFor, passArrows, smoothHeat, controlGrid, controlSummary } from '../../analysis/stats.js';
import { createReplay, attachScrub } from '../../replay/renderer.js';
import { fmtClock, scrubBar } from './match.js';
import { tacticMetrics } from '../../tactics/resolve.js';
import { ROLES } from '../../data/roles.js';
import { aggregate, rates, mergeNetworks } from '../../analysis/career.js';

let rp = null;
export function leave() { if (rp) { rp.destroy(); rp = null; } }
const TABS = [['summary', '요약'], ['players', '선수'], ['network', '패스 네트워크'], ['passmap', '패스맵'], ['shots', '슈팅맵'], ['heatmap', '히트맵'], ['control', '공간 지배력'], ['replay', '리플레이'], ['check', '전술 검증']];
const TEAM_COL = ['#3b82f6', '#f2f4f7'];   // 우리 팀 파랑, 상대 팀 흰색(유니폼 색)
const KIT = [{ fill: '#2f6fe4', line: '#e5484d', num: '#ffd84a' }, { fill: '#f2f4f7', line: '#111418', num: '#111418' }];
const GREY = '#8a94a3';
const L = 105, W = 68;

// ── 공통 ──
function teamSeg(app, log, key) {
  const v = app.ui[key] ?? 0;
  return `<div class="seg">${[0, 1].map(t => `<button class="${v === t ? 'on' : ''}" data-a="setUi" data-k2="${key}" data-v="${t}" data-num="1">${esc(log.teams[t].name)}</button>`).join('')}</div>`;
}
function segOf(app, key, opts, def) {
  const v = app.ui[key] ?? def;
  return `<div class="seg">${opts.map(([k, l]) => `<button class="${String(v) === String(k) ? 'on' : ''}" data-a="setUi" data-k2="${key}" data-v="${k}">${l}</button>`).join('')}</div>`;
}
function playerSelect(app, log, key, ti, allLabel = '팀 전체', filter = null) {
  const v = app.ui[key] ?? '';
  const opts = log.roster.filter(r => r.team === ti && (!filter || filter(r)));
  return `<select class="inl" style="height:26px;font-size:11px;width:100%" data-c="setUiSel" data-k2="${key}"><option value="">${allLabel}</option>${opts.map(r => `<option value="${r.idx}" ${String(v) === String(r.idx) ? 'selected' : ''}>${esc(r.pos)} - ${esc(r.name)}</option>`).join('')}</select>`;
}
function pitchLines(w, h, pad = 6) {
  const X = x => pad + x / L * (w - pad * 2), Y = y => pad + y / W * (h - pad * 2);
  const c = 'rgba(255,255,255,0.65)';
  let s = `<rect x="${X(0)}" y="${Y(0)}" width="${X(L) - X(0)}" height="${Y(W) - Y(0)}" fill="none" stroke="${c}" stroke-width="1.5"/>`;
  s += `<line x1="${X(L / 2)}" y1="${Y(0)}" x2="${X(L / 2)}" y2="${Y(W)}" stroke="${c}" stroke-width="1.5"/>`;
  s += `<ellipse cx="${X(L / 2)}" cy="${Y(W / 2)}" rx="${X(9.15) - X(0)}" ry="${Y(9.15) - Y(0)}" fill="none" stroke="${c}" stroke-width="1.5"/>`;
  for (const gx of [0, L]) {
    const d = gx ? -1 : 1;
    s += `<rect x="${Math.min(X(gx), X(gx + d * 16.5))}" y="${Y(W / 2 - 20.16)}" width="${X(16.5) - X(0)}" height="${Y(40.32) - Y(0)}" fill="none" stroke="${c}" stroke-width="1.5"/>`;
    s += `<rect x="${Math.min(X(gx), X(gx + d * 5.5))}" y="${Y(W / 2 - 9.16)}" width="${X(5.5) - X(0)}" height="${Y(18.32) - Y(0)}" fill="none" stroke="${c}" stroke-width="1.5"/>`;
  }
  return { s, X, Y };
}
const PW = 420, PH = 272;
function pitchBox(inner) { return `<div class="pitch h" style="width:${PW}px;height:${PH}px">${inner}</div>`; }
function dirTag(text = '') { return `<span style="position:absolute;left:50%;top:8px;transform:translateX(-50%);font-size:10px;background:#00000080;padding:2px 10px;border-radius:10px;white-space:nowrap">${text}</span>`; }

// ── 목록 ──
function list(app) {
  const h = (app.state.history || []).slice().reverse();
  const COLS = '26px 90px minmax(0,1fr) 120px 50px 80px';
  const rows = h.map(r => {
    const res = r.score[0] > r.score[1] ? ['승', 'var(--ok)'] : r.score[0] < r.score[1] ? ['패', 'var(--bad)'] : ['무', 'var(--sub)'];
    return `<button class="rw" style="grid-template-columns:${COLS};height:28px" data-a="open" data-id="${r.id}">
      <span class="tag" style="background:${res[1]}22;color:${res[1]};font-weight:700">${res[0]}</span><span class="lbl">${new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
      <span class="ell">vs ${esc(r.opp)} <span class="dim">· ${esc(r.oppFormation)}</span></span><span class="ell lbl">${esc(r.tactic || '')} · ${esc(r.formation)}</span><b class="num" style="font-size:14px">${r.score[0]} - ${r.score[1]}</b><span class="lbl num">xG ${r.xg[0].toFixed(2)}-${r.xg[1].toFixed(2)}</span></button>`;
  }).join('');
  return `<div class="card tbl"><div class="hd" style="grid-template-columns:${COLS}"><span></span><span>일시</span><span>상대</span><span>우리 전술</span><span>스코어</span><span>xG</span></div><div class="scroll" style="flex:1;min-height:0">${rows || '<div class="sep">아직 경기 기록이 없음 · 경기를 하면 여기에 쌓임</div>'}</div></div>`;
}

// ── 전술별 기록: 시작 포메이션별 통산 ──
function tacticRecords(app) {
  const hist = app.state.history || [];
  const forms = [...new Set(hist.map(h => h.formation).filter(Boolean))];
  if (!forms.length) return `<div class="card lbl" style="flex:1;display:flex;align-items:center;justify-content:center">아직 경기 기록이 없음</div>`;
  const cur = forms.includes(app.ui.recTactic) ? app.ui.recTactic : forms[0];
  const H = hist.filter(h => h.formation === cur), ag = aggregate(H), r = rates(ag), u = ag.us, ns = Math.max(1, ag.ns);
  const assists = Object.values(ag.players).reduce((a, p) => a + (p.assists || 0), 0);
  const tabs = `<div class="seg" style="flex:none;align-self:flex-start;min-width:${Math.min(4, forms.length) * 150}px">${forms.map(f => `<button class="${f === cur ? 'on' : ''}" data-a="setUi" data-k2="recTactic" data-v="${esc(f)}">${esc(f)} <span class="dim num">${hist.filter(h => h.formation === f).length}</span></button>`).join('')}</div>`;
  const per = (v, d = 1) => (v / ns).toFixed(d);
  const row = (l, a, b = '') => `<div style="display:flex;align-items:center;height:19px;border-bottom:1px solid var(--line);font-size:11px"><span class="lbl" style="flex:1">${l}</span><b class="num" style="width:84px;text-align:right;white-space:nowrap">${a}</b><span class="num dim" style="width:70px;text-align:right;white-space:nowrap">${b}</span></div>`;
  const stats = `<div class="card" style="min-width:0;display:flex;flex-direction:column"><div style="display:flex;justify-content:space-between"><b>${esc(cur)}</b><span class="lbl">경기당 · 합계</span></div><div class="scroll" style="flex:1;min-height:0">
    ${row('경기 (승·무·패)', ag.n, `${ag.w}·${ag.d}·${ag.l}`)}${row('승률', Math.round(r.winRate * 100) + '%')}
    ${row('득점 · 실점', r.gf.toFixed(2) + ' · ' + r.ga.toFixed(2), `${ag.gf} · ${ag.ga}`)}${row('도움', per(assists, 2), assists)}
    ${row('xG · 상대 xG', r.xg.toFixed(2) + ' · ' + r.xga.toFixed(2), u.xg.toFixed(1))}${row('xA', r.xa.toFixed(2), u.xa.toFixed(1))}
    ${row('점유율', Math.round(r.possession) + '%')}${row('패스 (성공률)', per(u.passes, 0), `${u.passes} · ${Math.round(r.passAcc * 100)}%`)}
    ${row('짧은 패스 15m 미만', per(u.short, 0), u.short)}${row('중간 패스 15~30m', per(u.mid, 0), u.mid)}${row('긴 패스 30m 이상', per(u.long, 0), u.long)}
    ${row('전진 패스', per(u.progPasses, 0), u.progPasses)}${row('박스 투입 패스', per(u.boxEntries), u.boxEntries)}
    ${row('슈팅 박스 안', per(u.shotsIn), u.shotsIn)}${row('슈팅 박스 밖', per(u.shotsOut), u.shotsOut)}${row('유효 슈팅', per(u.onTarget), u.onTarget)}
    ${row('크로스 (성공)', per(u.crosses), `${u.crosses} · ${u.crossOk}`)}${row('태클 (성공)', per(u.tackles), `${u.tackles} · ${u.tacklesWon}`)}
    ${row('가로채기', per(u.interceptions), u.interceptions)}${row('드리블 (성공)', per(u.dribbles), `${u.dribbles} · ${u.dribblesOk}`)}
    ${ag.ns < ag.n ? `<div class="lbl" style="margin-top:4px">세부 기록은 ${ag.ns}경기 기준(옛 경기는 기록 화면을 열면 채워짐)</div>` : ''}</div></div>`;
  // 합친 패스 네트워크
  const minN = app.ui.tnMin ?? 3, net = mergeNetworks(H.filter(h => h.dg?.network).map(h => h.dg.network), minN * Math.max(1, ag.ns) / 4 | 0 || 1);
  const NW = 300, NH = 194, { s: lines, X, Y } = pitchLines(NW, NH, 4), maxT = Math.max(1, ...net.nodes.map(n => n.n)), maxL = Math.max(1, ...net.links.map(l => l.n));
  const by = Object.fromEntries(net.nodes.map(n => [n.id, n])), top = [...net.nodes].sort((a, b) => b.n - a.n).slice(0, 11), shown = new Set(top.map(n => n.id));
  let svg = `<svg width="${NW}" height="${NH}" aria-label="전술 패스 네트워크">${lines}`;
  for (const l of [...net.links].sort((a, b) => a.n - b.n)) { if (!shown.has(l.a) || !shown.has(l.b)) continue; const a = by[l.a], b = by[l.b], k = l.n / maxL;
    svg += `<line x1="${X(a.x).toFixed(1)}" y1="${Y(a.y).toFixed(1)}" x2="${X(b.x).toFixed(1)}" y2="${Y(b.y).toFixed(1)}" stroke="${TEAM_COL[0]}" stroke-opacity="${(0.25 + 0.6 * k).toFixed(2)}" stroke-width="${(1 + 6 * k).toFixed(1)}" stroke-linecap="round"/>`; }
  for (const n of top) { const r = 6 + 4 * n.n / maxT;
    svg += `<circle cx="${X(n.x)}" cy="${Y(n.y)}" r="${r}" fill="${KIT[0].fill}" stroke="${KIT[0].line}" stroke-width="1.6"/><text x="${X(n.x)}" y="${Y(n.y) + r + 9}" text-anchor="middle" font-size="8.5" fill="#fff" stroke="#00000099" stroke-width="2" paint-order="stroke">${esc(n.name)}</text>`; }
  svg += '</svg>';
  const netCard = `<div class="card" style="flex:none;width:${NW + 24}px"><div style="display:flex;justify-content:space-between;align-items:center"><b>합친 패스 네트워크</b><span class="lbl">볼 관여 상위 11명</span></div>${net.nodes.length ? svg : '<div class="lbl" style="height:194px;display:flex;align-items:center;justify-content:center">세부 기록이 없음</div>'}</div>`;
  const ml = H.slice().reverse().map(h => { const res = h.score[0] > h.score[1] ? ['승', 'var(--ok)'] : h.score[0] < h.score[1] ? ['패', 'var(--bad)'] : ['무', 'var(--sub)'];
    return `<button class="rw" style="grid-template-columns:22px minmax(0,1fr) 40px;height:26px" data-a="open" data-id="${h.id}"><span class="tag" style="background:${res[1]}22;color:${res[1]};font-weight:700">${res[0]}</span><span class="ell" style="font-size:11px">vs ${esc(h.opp)} <span class="dim">${new Date(h.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}</span></span><b class="num">${h.score[0]}-${h.score[1]}</b></button>`; }).join('');
  const listCard = `<div class="card tbl" style="min-width:0;display:flex;flex-direction:column"><b style="padding:0 0 4px">경기 목록 <span class="lbl">눌러서 리포트</span></b><div class="scroll" style="flex:1;min-height:0">${ml}</div></div>`;
  return `<div style="display:flex;flex-direction:column;gap:8px;flex:1;min-height:0">${tabs}<div style="display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,200px);gap:8px;flex:1;min-height:0">${stats}${netCard}${listCard}</div></div>`;
}

// ── 요약 ──
function statBars(log) {
  const S = teamStats(log);
  const row = (label, a, b, va = null, vb = null) => {
    const A = va ?? (parseFloat(a) || 0), Bv = vb ?? (parseFloat(b) || 0), tot = (A + Bv) || 1;
    return `<div class="statrow"><b class="num" style="text-align:right;font-size:13px;white-space:nowrap">${a}</b><div style="display:flex;flex-direction:column;gap:2px;min-width:0"><span class="lbl ell" style="text-align:center">${label}</span><div class="bars"><span style="width:${A / tot * 100}%;background:${TEAM_COL[0]}"></span><span style="flex:1;background:${TEAM_COL[1]}"></span></div></div><b class="num" style="font-size:13px;white-space:nowrap">${b}</b></div>`;
  };
  const [a, b] = S;
  return `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px">
    <div>${row('점유율', a.possession + '%', b.possession + '%', a.possession, b.possession)}${row('슈팅 (유효)', `${a.shots} (${a.onTarget})`, `${b.shots} (${b.onTarget})`, a.shots, b.shots)}${row('기대 득점 xG', a.xg.toFixed(2), b.xg.toFixed(2), a.xg, b.xg)}
      ${row('패스 (성공률)', `${a.passes} (${a.passAcc}%)`, `${b.passes} (${b.passAcc}%)`, a.passes, b.passes)}${row('전진 패스', a.progPasses, b.progPasses)}${row('크로스 (성공)', `${a.crosses} (${a.crossOk})`, `${b.crosses} (${b.crossOk})`, a.crosses, b.crosses)}${row('원투·3자 움직임 (연결)', `${a.combos} (${a.combosOk})`, `${b.combos} (${b.combosOk})`, a.combos, b.combos)}${row('오버랩·언더랩 (연결)', `${a.overlaps} (${a.overlapsOk})`, `${b.overlaps} (${b.overlapsOk})`, a.overlaps, b.overlaps)}${row('수비 사이 침투', a.channels || 0, b.channels || 0)}${row('롱패스 (성공)', `${a.longPasses} (${a.longOk})`, `${b.longPasses} (${b.longOk})`, a.longPasses, b.longPasses)}${row('끌어모은 뒤 탈압박 (연결)', `${a.draws} (${a.drawsOk})`, `${b.draws} (${b.drawsOk})`, a.draws, b.draws)}${row('더미런 · 자리 바꾸기', `${a.decoys} · ${a.rotations}`, `${b.decoys} · ${b.rotations}`, a.decoys + a.rotations, b.decoys + b.rotations)}</div>
    <div>${row('태클 (성공)', `${a.tackles} (${a.tacklesWon})`, `${b.tackles} (${b.tacklesWon})`, a.tacklesWon, b.tacklesWon)}${row('가로채기', a.interceptions, b.interceptions)}${row('선방', a.saves, b.saves)}
      ${row('파울', a.fouls, b.fouls)}${row('코너킥', a.corners, b.corners)}${row('오프사이드', a.offsides, b.offsides)}${row('뛴 거리 km', a.distance, b.distance)}</div></div>`;
}
function summary(app, log) {
  const R = log.roster;
  const goals = t => log.events.filter(e => e.type === 'goal' && e.team === t).map(e => `<div class="lbl ell" style="color:#fff">${fmtClock(log, e.t / log.frameEvery)} ${esc(R[e.p].name)}${e.own ? ' (자책)' : ''}${e.a >= 0 ? ` <span class="dim">도움 ${esc(R[e.a].name)}</span>` : ''}</div>`).join('');
  const changes = (log.changes || []).map(c => `<div class="lbl ell yel">${fmtClock(log, c.tick / log.frameEvery)} 변경 ${esc(c.formation || '')}${c.shouts?.length ? ' · 지시 ' + c.shouts.length + '개' : ''}</div>`).join('');
  return `<div class="card scroll" style="flex:none;width:200px;padding:10px;display:flex;flex-direction:column;gap:6px">
      <div style="display:flex;align-items:center;gap:6px"><span class="ell" style="flex:1;font-size:12px;font-weight:700;text-align:right">${esc(log.teams[0].name)}</span><b class="num" style="font-size:26px;color:var(--yel);white-space:nowrap">${log.score[0]} - ${log.score[1]}</b><span class="ell" style="flex:1;font-size:12px;font-weight:700">${esc(log.teams[1].name)}</span></div>
      <div class="lbl" style="text-align:center">${esc(log.teams[0].formation)} vs ${esc(log.teams[1].formation)}</div>
      <div style="border-top:1px solid var(--line);padding-top:6px;display:flex;flex-direction:column;gap:2px">${goals(0) || '<span class="lbl dim">득점 없음</span>'}</div>
      <div style="border-top:1px solid var(--line);padding-top:6px;display:flex;flex-direction:column;gap:2px">${goals(1) || '<span class="lbl dim">실점 없음</span>'}</div>
      ${changes ? `<div style="border-top:1px solid var(--line);padding-top:6px">${changes}</div>` : ''}</div>
    <div class="card scroll" style="flex:1;min-width:0;padding:6px 12px">${statBars(log)}</div>`;
}

function players(app, log) {
  const P = playerStats(log);
  const COL = '32px minmax(0,1fr) 28px 16px 22px 50px 16px 32px 24px 28px';
  const tbl = t => {
    const rows = P.filter(p => p.team === t).sort((a, b) => b.rating - a.rating).map(p => `<div class="rw" style="grid-template-columns:${COL};display:grid;gap:4px;padding:0 6px">
      <span class="lbl">${esc(p.pos)}</span><span class="ell" data-fit>${esc(p.name)}</span><b class="num" style="color:${p.rating >= 7.5 ? 'var(--ok)' : p.rating < 6 ? 'var(--bad)' : '#fff'}">${p.rating.toFixed(1)}</b><span class="num">${p.goals}</span><span class="num">${p.assists}</span>
      <span class="num">${p.passOk}/${p.passes}</span><span class="num">${p.keyPasses}</span><span class="num">${p.tacklesWon}/${p.tackles}</span><span class="num">${p.interceptions}</span><span class="num">${(p.dist / 1000).toFixed(1)}</span></div>`).join('');
    return `<div class="card tbl"><div class="hd" style="grid-template-columns:${COL};gap:4px;padding:0 6px"><span>포지션</span><span class="ell">${esc(log.teams[t].name)}</span><span>평점</span><span>골</span><span>도움</span><span>패스</span><span>키</span><span>태클</span><span>차단</span><span>km</span></div><div class="scroll" style="flex:1;min-height:0">${rows}</div></div>`;
  };
  return tbl(0) + tbl(1);
}

// ── 패스 네트워크 ──
function network(app, log) {
  const ti = app.ui.nwTeam ?? 0, minN = app.ui.nwMin ?? 5;
  const net = passNetwork(log, ti, minN);
  const { s: lines, X, Y } = pitchLines(PW, PH);
  const col = TEAM_COL[ti], maxL = 30;   // 30회를 가장 두껍게, 넘어도 같은 두께, 그 아래는 비례
  const by = Object.fromEntries(net.nodes.map(n => [n.idx, n]));
  let svg = `<svg width="${PW}" height="${PH}" style="position:absolute;inset:0" aria-label="패스 네트워크">${lines}`;
  const rad = n => 9 + 5 * n.n / net.maxTouch;
  for (const l of [...net.links].sort((a, b) => a.n - b.n)) {
    const a = by[l.from], b = by[l.to]; if (!a.n || !b.n) continue;
    let x1 = X(a.x), y1 = Y(a.y), x2 = X(b.x), y2 = Y(b.y);
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1;
    if (d < rad(a) + rad(b) + 2) continue;
    x1 += dx / d * rad(a); y1 += dy / d * rad(a); x2 -= dx / d * rad(b); y2 -= dy / d * rad(b);
    const k = Math.min(1, l.n / maxL), wdt = 1 + 8 * k;
    svg += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${col}" stroke-opacity="${(0.3 + 0.6 * k).toFixed(2)}" stroke-width="${wdt.toFixed(1)}" stroke-linecap="round"><title>${esc(a.name)} ↔ ${esc(b.name)} ${l.n}회 (${esc(a.name)}→${esc(b.name)} ${l.ab}회, ${esc(b.name)}→${esc(a.name)} ${l.ba}회)</title></line>`;
  }
  for (const n of net.nodes) {
    if (!n.n) continue;
    const k = n.n / net.maxTouch, r = 9 + 5 * k;
    const kit = KIT[ti];   // 선수 표시는 유니폼 색(크기 = 볼 관여)
    svg += `<circle cx="${X(n.x)}" cy="${Y(n.y)}" r="${r}" fill="${kit.fill}" stroke="${kit.line}" stroke-width="2.2"/><text x="${X(n.x)}" y="${Y(n.y) + 4}" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="12" fill="${kit.num}">${n.number}</text>`;
    svg += `<text x="${X(n.x)}" y="${Y(n.y) + r + 11}" text-anchor="middle" font-family="Noto Sans KR,sans-serif" font-size="10" fill="#fff" stroke="#00000099" stroke-width="2.5" paint-order="stroke">${esc(n.name)}</text>`;
  }
  svg += '</svg>';
  const top = [...net.links].sort((a, b) => b.n - a.n).slice(0, 8).map(l => `<div style="display:flex;gap:6px;font-size:11px;height:18px;align-items:center"><span class="ell" style="flex:1">${esc(by[l.from].name)} ↔ ${esc(by[l.to].name)}</span><b class="num">${l.n}</b></div>`).join('');
  const side = `<div class="card" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:6px">${teamSeg(app, log, 'nwTeam')}
    <span class="lbl">최소 패스 횟수</span>${segOf(app, 'nwMin', [[3, '3회'], [5, '5회'], [8, '8회'], [12, '12회']], 5)}
    <span class="lbl" style="line-height:1.4">원 = 평균 볼 관여 위치, 클수록 관여 많음 · 선 = 두 선수 사이 패스(양방향 합계), 굵을수록 많음</span>
    <div class="scroll" style="flex:1;min-height:0">${top || '<span class="lbl dim">조건에 맞는 연결 없음</span>'}</div></div>`;
  return pitchBox(svg + dirTag(ti === 0 ? '공격 방향 →' : '← 공격 방향')) + side;
}

// ── 패스맵 ──
function passmap(app, log) {
  const ti = app.ui.pmTeam ?? 0;
  const filter = app.ui.pmFilter || 'box', result = app.ui.pmResult || 'all', half = String(app.ui.pmHalf || 'all');
  const player = app.ui.pmPlayer === '' || app.ui.pmPlayer == null ? null : +app.ui.pmPlayer;
  const arr = passArrows(log, ti, { filter, result, player, half });
  const { s: lines, X, Y } = pitchLines(PW, PH);
  const okC = TEAM_COL[ti];
  let svg = `<svg width="${PW}" height="${PH}" style="position:absolute;inset:0" aria-label="패스맵"><defs>
    <marker id="pa" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${okC}"/></marker>
    <marker id="pf" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${GREY}"/></marker></defs>${lines}`;
  if (filter === 'box') { const bx0 = ti === 0 ? X(88.5) : X(0), bw = Math.abs(X(16.5) - X(0)); svg += `<rect x="${bx0}" y="${Y(13.84)}" width="${bw}" height="${Math.abs(Y(54.16) - Y(13.84))}" fill="none" stroke="#c8bce9" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.8"/>`; }
  for (const a of arr) svg += `<line x1="${X(a.x1).toFixed(1)}" y1="${Y(a.y1).toFixed(1)}" x2="${X(a.x2).toFixed(1)}" y2="${Y(a.y2).toFixed(1)}" stroke="${a.ok ? okC : GREY}" stroke-width="${a.ok ? 1.8 : 1.2}" ${a.ok ? '' : 'stroke-dasharray="3 3" opacity="0.7"'} marker-end="url(#${a.ok ? 'pa' : 'pf'})"/>`;
  svg += '</svg>';
  const ok = arr.filter(a => a.ok).length;
  const side = `<div class="card scroll" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:6px">${teamSeg(app, log, 'pmTeam')}
    ${segOf(app, 'pmFilter', [['box', '박스 투입'], ['prog', '전진'], ['all', '전체']], 'box')}
    ${segOf(app, 'pmResult', [['all', '전체'], ['ok', '성공'], ['fail', '실패']], 'all')}
    ${segOf(app, 'pmHalf', [['all', '전·후반'], ['1', '전반'], ['2', '후반']], 'all')}
    ${playerSelect(app, log, 'pmPlayer', ti)}
    <div style="display:flex;gap:12px;align-items:baseline"><b class="num" style="font-size:22px">${arr.length}</b><span class="lbl">개 · 성공 ${ok} (${arr.length ? Math.round(ok / arr.length * 100) : 0}%)</span></div>
    <span class="lbl" style="display:flex;gap:10px"><span style="color:${okC}">━ 성공</span><span style="color:${GREY}">┅ 실패</span></span></div>`;
  return pitchBox(svg + dirTag(ti === 0 ? '공격 방향 →' : '← 공격 방향')) + side;
}

// ── 슈팅맵 ──
function shots(app, log) {
  const ti = app.ui.shTeam ?? 0;
  const player = app.ui.shPlayer === '' || app.ui.shPlayer == null ? null : +app.ui.shPlayer;
  const list = shotList(log, ti, player);
  const w = 300, h = 236, pad = 8, s = (w - pad * 2) / W;
  const X = y => pad + y * s, Y = x => pad + (L - x) * s;
  const c = 'rgba(255,255,255,0.65)';
  let svg = `<svg width="${w}" height="${h}" aria-label="슈팅맵">
    <rect x="${X(0)}" y="${Y(L)}" width="${W * s}" height="${(L / 2) * s}" fill="none" stroke="${c}" stroke-width="1.5"/>
    <rect x="${X(W / 2 - 20.16)}" y="${Y(L)}" width="${40.32 * s}" height="${16.5 * s}" fill="none" stroke="${c}" stroke-width="1.5"/>
    <rect x="${X(W / 2 - 9.16)}" y="${Y(L)}" width="${18.32 * s}" height="${5.5 * s}" fill="none" stroke="${c}" stroke-width="1.5"/>
    <circle cx="${X(W / 2)}" cy="${Y(L - 11)}" r="1.6" fill="${c}"/>
    <path d="M${X(W / 2 - 7.3)} ${Y(L - 16.5)} A ${9.15 * s} ${9.15 * s} 0 0 0 ${X(W / 2 + 7.3)} ${Y(L - 16.5)}" fill="none" stroke="${c}" stroke-width="1.5"/>
    <path d="M${X(W / 2 - 9.15)} ${Y(L / 2)} A ${9.15 * s} ${9.15 * s} 0 0 1 ${X(W / 2 + 9.15)} ${Y(L / 2)}" fill="none" stroke="${c}" stroke-width="1.5"/>
    <rect x="${X(W / 2 - 3.66)}" y="${Math.max(1, Y(L) - 2.4 * s)}" width="${7.32 * s}" height="${2.4 * s}" fill="#ffffff30" stroke="${c}" stroke-width="1.5"/>`;
  const col = TEAM_COL[ti];
  for (const sh of [...list].sort((a, b) => b.xg - a.xg)) {
    if (sh.x < L / 2) continue;
    const r = Math.max(sh.goal ? 3.5 : 0, 1.5 + Math.sqrt(Math.min(sh.xg, 1)) * 8.5);   // 최소는 점, xG 1.0에서 최대(반지름 10)
    // 골 = 팀색 / 선방 = 회색 / 골대 = 반 팀색·반 회색 / 빗나감 = 회색 테두리 / 막힘·굴절 = 회색 X
    const cx = X(sh.y).toFixed(1), cy = Y(sh.x).toFixed(1), rr = r.toFixed(1), tt = `<title>${sh.goal ? '골' : sh.post ? '골대' : sh.outcome === 'blocked' || sh.defl ? '막힘·굴절' : sh.outcome === 'saved' ? '선방' : '빗나감'} · xG ${sh.xg.toFixed(2)}</title>`;
    if (sh.goal) svg += `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="${col}" stroke="${col}" stroke-width="1.2">${tt}</circle>`;
    else if (sh.post) svg += `<g>${tt}<path d="M${cx} ${(+cy - r).toFixed(1)} A ${rr} ${rr} 0 0 0 ${cx} ${(+cy + r).toFixed(1)} Z" fill="${col}"/><path d="M${cx} ${(+cy - r).toFixed(1)} A ${rr} ${rr} 0 0 1 ${cx} ${(+cy + r).toFixed(1)} Z" fill="${GREY}"/></g>`;
    else if (sh.outcome === 'blocked' || sh.defl) { const q = Math.max(2.2, r * 0.75).toFixed(1); svg += `<g stroke="${GREY}" stroke-width="2" stroke-linecap="round">${tt}<line x1="${+cx - q}" y1="${+cy - q}" x2="${+cx + +q}" y2="${+cy + +q}"/><line x1="${+cx - q}" y1="${+cy + +q}" x2="${+cx + +q}" y2="${+cy - q}"/></g>`; }
    else if (sh.outcome === 'saved') svg += `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="${GREY}">${tt}</circle>`;
    else svg += `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="none" stroke="${GREY}" stroke-width="1.5">${tt}</circle>`;
  }
  svg += '</svg>';
  const og = player == null ? ownGoalsFor(log, ti) : 0;
  const goals = list.filter(x => x.goal).length, xg = list.reduce((a, b) => a + b.xg, 0), on = list.filter(x => x.goal || x.outcome === 'saved').length;
  const stat = (v, l, hi) => `<div style="display:flex;align-items:center;gap:10px;height:34px"><b class="num" style="width:44px;text-align:center;font-size:18px;${hi ? `background:${col};color:${ti ? '#111418' : '#fff'};border-radius:50%;height:34px;line-height:34px` : ''}">${v}</b><span class="lbl">${l}</span></div>`;
  const side = `<div class="card scroll" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:4px">${teamSeg(app, log, 'shTeam')}${playerSelect(app, log, 'shPlayer', ti, '팀 전체', r => log.events.some(e => e.type === 'shot' && e.p === r.idx))}
    ${stat(goals, og ? `골 · 상대 자책골 ${og} 별도` : '골', true)}${stat(xg.toFixed(2), 'xG')}${stat(list.filter(x => x.kind !== 'pass').length, '슈팅')}${stat(on, '유효 슈팅')}${stat(list.filter(x => x.kind !== 'pass').length ? (xg / list.filter(x => x.kind !== 'pass').length).toFixed(2) : '0.00', '슈팅당 xG')}
    <span class="lbl" style="line-height:1.4">크기 = xG · <span style="color:${col}">●</span> 골 · <span style="color:${GREY}">●</span> 선방 · <span style="color:${col}">◐</span> 골대 · <span style="color:${GREY}">○</span> 빗나감 · <span style="color:${GREY}">✕</span> 막힘·굴절</span></div>`;
  return `<div class="pitch v" style="width:${w}px;height:${h}px;flex:none;align-self:center">${svg}</div>` + side;
}

// ── 히트맵 ──
function heatmapView(app, log) {
  const who = String(app.ui.hmWho ?? 'team0'), mode = app.ui.hmMode || 'all';
  const ti = who === 'team1' || (+who >= 11) ? 1 : 0;
  // 양 팀 라인업: 팀 이름을 누르면 팀 전체 합산, 선수를 누르면 그 선수(다시 누르면 팀 전체)
  const col = t => { const team = log.roster.filter(r => r.team === t).sort((a, b) => a.idx - b.idx), tk = 'team' + t;
    return `<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px"><button class="btn sm ${who === tk ? 'pri' : ''}" data-a="hmPick" data-v="${tk}" style="justify-content:center"><span class="ell">${esc(log.teams[t].name)} 전체</span></button>
      ${team.map(r => `<button class="btn sm ${who === String(r.idx) ? 'pri' : ''}" data-a="hmPick" data-v="${who === String(r.idx) ? tk : r.idx}" style="justify-content:flex-start;gap:5px;height:22px"><span class="lbl" style="width:26px;flex:none">${esc(r.pos)}</span><span class="ell" style="font-size:11px">${esc(r.name)}</span></button>`).join('')}</div>`; };
  const ctl = `<div class="card scroll" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:6px">
    ${segOf(app, 'hmMode', [['all', '전체'], ['att', '공격'], ['def', '수비']], 'all')}
    <div style="display:flex;gap:6px">${col(0)}${col(1)}</div>
    <span class="lbl" style="line-height:1.4">선수를 고르지 않으면 팀 전체 합산 · 공을 뺏긴 뒤 3초는 공격 동작의 연장으로 봄(그 사이 수비 동작을 시작한 선수는 수비) · 우리 팀은 오른쪽, 상대 팀은 왼쪽으로 공격</span>
    <span style="display:flex;gap:4px;align-items:center" class="lbl">적음<span style="flex:1;height:8px;border-radius:4px;background:linear-gradient(90deg,#ffe14d33,#ffe14d,#ff9a2e,#e8442c)"></span>많음</span></div>`;
  return `<div class="pitch h" style="width:${PW}px;height:${PH}px"><canvas id="hmc" width="${PW * 2}" height="${PH * 2}" style="position:absolute;inset:0;width:${PW}px;height:${PH}px"></canvas>${dirTag(ti === 0 ? '공격 방향 →' : '← 공격 방향')}</div>` + ctl;
}
function drawHeat(app, log, root) {
  const cv = root.querySelector('#hmc'); if (!cv) return;
  const who = String(app.ui.hmWho ?? 'team0'), mode = app.ui.hmMode || 'all';
  const hm = smoothHeat(log, who === 'team0' || who === 'team1' ? who : +who, mode);
  const ctx = cv.getContext('2d'), k = 2;
  const { s: lines } = pitchLines(PW, PH);
  const sm = document.createElement('canvas'); sm.width = hm.gx; sm.height = hm.gy;
  const sc = sm.getContext('2d'), img = sc.createImageData(hm.gx, hm.gy);
  // 노랑 → 주황 → 빨강 연속 색
  const lerp = (a, b, t) => a + (b - a) * t;
  const ramp = v => v < 0.5 ? [255, lerp(230, 150, v * 2), lerp(80, 40, v * 2)] : [lerp(255, 225, (v - 0.5) * 2), lerp(150, 55, (v - 0.5) * 2), lerp(40, 40, (v - 0.5) * 2)];
  for (let i = 0; i < hm.g.length; i++) {
    const v0 = hm.max ? hm.g[i] / hm.max : 0, v = Math.pow(v0, 0.8); const [r, g, b] = ramp(v);
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = v < 0.14 ? 0 : Math.round(255 * Math.min(0.9, (v - 0.14) * 1.4 + 0.1));
  }
  sc.putImageData(img, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sm, 6 * k, 6 * k, (PW - 12) * k, (PH - 12) * k);
  const svg = new Image(); svg.onload = () => ctx.drawImage(svg, 0, 0, cv.width, cv.height);
  svg.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}">${lines}</svg>`);
}

// ── 공간 지배력 ──
function controlView(app, log) {
  const sm = app.reportLog.ctrl || (app.reportLog.ctrl = controlSummary(log));
  const bar = (label, v) => `<div style="display:flex;flex-direction:column;gap:2px"><span class="lbl" style="display:flex;justify-content:space-between;gap:4px"><span class="ell">${label}</span><span style="white-space:nowrap"><b style="color:${TEAM_COL[0]}">${v}%</b> · <b style="color:${TEAM_COL[1]}">${100 - v}%</b></span></span><div class="bars" style="height:7px"><span style="width:${v}%;background:${TEAM_COL[0]}"></span><span style="flex:1;background:${TEAM_COL[1]}"></span></div></div>`;
  return `<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px"><canvas class="match-canvas" id="rc" aria-label="공간 지배력"></canvas>${replayBar(app, log)}</div>
    <div class="card scroll" style="flex:none;width:170px;padding:8px;display:flex;flex-direction:column;gap:7px">
      <span class="lbl" style="line-height:1.4">각 지점에 어느 팀이 먼저 닿는지(위치·움직임·주력) · 진할수록 확실히 장악</span>
      ${bar('경기 전체', sm.all)}${bar('전반', sm.half[0])}${bar('후반', sm.half[1])}
      <span class="lbl">우리 팀 공격 방향 기준 구역</span>${bar('수비 지역', sm.thirds[0])}${bar('중원', sm.thirds[1])}${bar('공격 지역', sm.thirds[2])}</div>`;
}
function controlOverlay(log) {
  return (ctx, f, { X, Y, sx, sy, dpr }) => {
    const { g, gx, gy } = controlGrid(log, Math.min(log.nFrames - 1, f));
    const cw = L / gx, ch = W / gy;
    for (let cy = 0; cy < gy; cy++) for (let cx = 0; cx < gx; cx++) {
      const v = g[cy * gx + cx], a = Math.abs(v - 0.5) * 2;
      ctx.fillStyle = v > 0.5 ? `rgba(59,130,246,${(a * 0.55).toFixed(3)})` : `rgba(242,244,247,${(a * 0.55).toFixed(3)})`;
      ctx.fillRect(X(cx * cw), Y(cy * ch), cw * sx + 1, ch * sy + 1);
    }
    const F = log.frames, S = log.frameStride, o = f * S, op = Math.max(0, f - 2) * S;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.4 * dpr;
    for (let i = 0; i < 22; i++) {
      const x = F[o + i * 2] / 10, y = F[o + i * 2 + 1] / 10, px = F[op + i * 2] / 10, py = F[op + i * 2 + 1] / 10;
      const dx = (x - px) * 2.5, dy = (y - py) * 2.5; if (Math.hypot(dx, dy) < 0.8) continue;
      ctx.beginPath(); ctx.moveTo(X(x), Y(y)); ctx.lineTo(X(x + dx), Y(y + dy)); ctx.stroke();
    }
  };
}

// ── 리플레이 ──
const RP_SPEEDS = [1, 2, 4, 8, 16];
function replayBar(app, log) {
  return `<div style="flex:none;display:flex;align-items:center;gap:6px"><button class="btn icon" id="rpp" data-a="rpp" aria-label="재생">${I.play}</button><div style="flex:1;min-width:0">${scrubBar(log, app.ui.rpFrame || 0, 'r')}</div>
    <div class="seg" style="width:170px;flex:none">${RP_SPEEDS.map(s => `<button class="${(app.ui.rpSpeed || 2) === s ? 'on' : ''}" data-a="rspeed" data-s="${s}">${s}×</button>`).join('')}</div></div>`;
}
function replayView(app, log) {
  const hl = log.events.filter(e => e.type === 'goal' || (e.type === 'shot' && e.xg > 0.15)).map(e => `<button class="btn sm" data-a="jump" data-f="${Math.max(0, Math.floor(e.t / log.frameEvery) - 75)}" style="justify-content:flex-start;width:100%">${fmtClock(log, e.t / log.frameEvery)} ${e.type === 'goal' ? '⚽ 골' : '슈팅'} · <span class="ell">${esc(log.roster[e.p].name)}</span></button>`).join('');
  return `<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px"><canvas class="match-canvas" id="rc" aria-label="리플레이"></canvas>${replayBar(app, log)}</div>
    <div class="card scroll" style="flex:none;width:150px;padding:6px;display:flex;flex-direction:column;gap:4px">
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;height:26px;white-space:nowrap">공간 지배력<button class="sw ${app.ui.rpCtrl ? 'on' : ''}" data-a="rpCtrl" role="switch" aria-checked="${!!app.ui.rpCtrl}" aria-label="공간 지배력 겹쳐 보기"></button></div>
      <span class="lbl">하이라이트 (15초 전부터)</span>${hl || '<span class="lbl dim">없음</span>'}</div>`;
}

// ── 전술 검증 ──
function checkView(app, log) {
  const chk = tacticalCheck(log);
  return [0, 1].map(t => {
    const tac = log.tacticsSnapshot[t];
    const setLine = 30 + (tac.team.line - 3) * 5;
    const restSet = (() => { try { const team = { players: Object.entries(log.attrsSnapshot[t]).map(([id, attrs]) => ({ id, attrs, prof: {} })) }; return tacticMetrics(tac, tac.lineup.map(id => team.players.find(p => p.id === id))).rest; } catch { return '-'; } })();
    const c = chk[t];
    const diffLine = c.line - (setLine - 8);
    return `<div class="card scroll" style="flex:1;min-width:0;padding:8px 10px;display:flex;flex-direction:column;gap:6px">
      <span style="font-size:12px;font-weight:700" class="ell">${esc(log.teams[t].name)} · ${esc(tac.formation)}</span>
      <div class="tile"><span class="lbl">수비 라인 평균 높이 (비점유 시 뒤 4명)</span><span style="display:flex;gap:10px;align-items:baseline"><span class="lbl">설정 ${tac.team.line}단계</span><b class="num" style="font-size:16px">${c.line}m</b><span class="lbl ${Math.abs(diffLine) > 6 ? 'yel' : ''}">${diffLine > 6 ? '설정보다 높게 섰음' : diffLine < -6 ? '설정보다 많이 밀렸음' : '설정과 비슷함'}</span></span></div>
      <div class="tile"><span class="lbl">휴식 수비 (점유 시 공보다 5m 이상 뒤 필드 선수)</span><span style="display:flex;gap:10px;align-items:baseline"><span class="lbl">미리보기 ${restSet}명</span><b class="num" style="font-size:16px">${c.rest}명</b><span class="lbl ${c.rest < 4 ? 'yel' : ''}">${c.rest < 4 ? '역습 노출 많음' : '안정'}</span></span></div>
      <div class="tile"><span class="lbl">공격 시 폭 (필드 선수 좌우 간격)</span><span style="display:flex;gap:10px;align-items:baseline"><span class="lbl">공격 폭 ${tac.team.attWidth}단계</span><b class="num" style="font-size:16px">${c.width}m</b></span></div>
      <span class="lbl">역할: ${tac.roles.slice(1).map(r => esc(ROLES[r]?.name || '')).join(', ')}</span></div>`;
  }).join('');
}

export function render(app) {
  const id = app.ui.recordId;
  const menuBtns = `<button class="btn sm" data-a="nav" data-to="title">${I.left}메뉴</button><button class="btn sm" data-a="nav" data-to="home">게임으로</button>`;
  if (!id) {
    const rv = app.ui.recView || 'list';
    const vt = `<div class="seg" style="width:180px">${[['list', '경기 목록'], ['tactics', '전술별']].map(([k, l]) => `<button class="${rv === k ? 'on' : ''}" data-a="setUi" data-k2="recView" data-v="${k}">${l}</button>`).join('')}</div>`;
    return topbar(app, '기록', `${(app.state.history || []).length}경기`, vt + menuBtns) + `<div class="content">${rv === 'tactics' ? tacticRecords(app) : list(app)}</div>` + tacMenuSheet(app);
  }
  const rep = app.reportLog && app.reportLog.id === id ? app.reportLog : null;
  const tabs = `<div class="tabs">${TABS.map(([k, l]) => `<button data-a="rtab" data-t="${k}" class="${app.ui.reportTab === k ? 'on' : ''}"><span style="font-size:10px;white-space:nowrap">${l}</span></button>`).join('')}</div>`;
  const back = `<button class="btn sm" data-a="list">${I.left}목록</button>`;
  if (!rep) return topbar(app, '경기 리포트', '불러오는 중', back) + `<div class="content"><div class="card lbl" style="flex:1;display:flex;align-items:center;justify-content:center">${app.ui.reportErr ? esc(app.ui.reportErr) : '기록을 불러오는 중…'}</div></div>` + tabs;
  const log = rep.log;
  const views = { summary, players, network, passmap, shots, heatmap: heatmapView, control: controlView, replay: replayView, check: checkView };
  const tab = views[app.ui.reportTab] ? app.ui.reportTab : 'summary';
  const needFrames = ['heatmap', 'control', 'replay'].includes(tab) && !log.frames;
  const body = needFrames ? `<div class="card lbl" style="flex:1;display:flex;align-items:center;justify-content:center">이 경기는 위치 기록이 없어서 볼 수 없음</div>` : views[tab](app, log);
  return topbar(app, '경기 리포트', `vs ${esc(log.teams[1].name)} ${log.score[0]}-${log.score[1]}`, back) + `<div class="content">${body}</div>` + tabs + tacMenuSheet(app);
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
  if (!app.reportLog || !id) return;
  const log = app.reportLog.log;
  if (app.ui.reportTab === 'heatmap') drawHeat(app, log, root);
  if ((app.ui.reportTab === 'replay' || app.ui.reportTab === 'control') && log.frames) {
    const cv = root.querySelector('#rc');
    const ctrl = app.ui.reportTab === 'control' || app.ui.rpCtrl;
    rp = createReplay(cv, log, {
      start: app.ui.rpFrame || 0, speed: app.ui.rpSpeed || 2, scale: () => app.scale || 1,
      overlay: ctrl ? controlOverlay(log) : null,
      onFrame: f => rSync(app, root, log, f),
      onState: pl => { const b = root.querySelector('#rpp'); if (b) b.innerHTML = pl ? I.pause : I.play; },
    });
    const rtl = root.querySelector('#rtl');
    attachScrub(rtl, rp, log.nFrames, f => rSync(app, root, log, f), fine => rtl.classList.toggle('fine', fine));
  }
}

function rSync(app, root, log, f) {
  app.ui.rpFrame = f;
  const p = root.querySelector('#rtlpos'); if (p) p.style.left = (f / log.nFrames * 100) + '%';
  const c = root.querySelector('#rtltime'); if (c) c.textContent = fmtClock(log, f);
}

export const actions = {
  open(app, ds) { app.ui.recordId = ds.id; app.ui.reportTab = 'summary'; app.ui.rpFrame = 0; app.render(); },
  list(app) { app.ui.recordId = null; app.render(); },
  rtab(app, ds) { app.ui.reportTab = ds.t; app.render(); },
  setUi(app, ds) { const v = ds.num || /^\d+$/.test(ds.v) ? +ds.v : ds.v; app.ui[ds.k2] = v; if (ds.k2 === 'pmTeam') app.ui.pmPlayer = ''; if (ds.k2 === 'shTeam') app.ui.shPlayer = ''; app.render(); },
  setUiSel(app, ds) { app.ui[ds.k2] = ds.value; app.render(); },
  hmWho(app, ds) { app.ui.hmWho = ds.value; app.render(); },
  hmPick(app, ds) { app.ui.hmWho = String(ds.v); app.render(); },
  rpp() { rp && rp.toggle(); },
  step(app, ds) { if (!rp) return; rp.pause(); const log = app.reportLog.log, f = Math.max(0, Math.min(log.nFrames - 1, rp.frame + (+ds.s) * 10 / log.frameEvery)); rp.seek(f); rSync(app, app.root, log, f); },
  rpCtrl(app) { app.ui.rpCtrl = !app.ui.rpCtrl; app.render(); },
  rspeed(app, ds) { app.ui.rpSpeed = +ds.s; rp && rp.setSpeed(+ds.s); app.root.querySelectorAll('[data-a="rspeed"]').forEach(b => b.classList.toggle('on', b.dataset.s === ds.s)); },
  jump(app, ds) { if (rp) { rp.seek(+ds.f); rp.play(); } },
};
