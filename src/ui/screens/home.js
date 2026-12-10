// 홈 — 팀 요약 대시보드: 지금까지 치른 전술 실험 경기의 누적 기록
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, I } from '../dom.js';
import { matchesDB } from '../../save/store.js';
import { aggregate, rates, matchDigest, needsDigest } from '../../analysis/career.js';

const pct = v => `${Math.round(v * 100)}%`, f2 = v => (Math.round(v * 100) / 100).toFixed(2), f1 = v => (Math.round(v * 10) / 10).toFixed(1);
const RES = { w: ['승', '#264b3e'], d: ['무', '#4a4433'], l: ['패', '#5a3434'] };
const resOf = s => s[0] > s[1] ? 'w' : s[0] < s[1] ? 'l' : 'd';

function header(app, agg, r, hist) {
  const our = app.state.our, tac = app.tactic;
  const logo = app.teamLogo ? `<img src="${app.teamLogo}" alt="팀 로고">` : `<button class="lbl" data-a="nav" data-to="settings" style="border:0;background:none;color:var(--dim);font-size:10px">로고<br>넣기</button>`;
  const last = hist[hist.length - 1];
  const tile = (l, v, sub = '', c = '#fff') => `<div class="dash-tile"><span class="lbl">${l}</span><b class="num" style="color:${c}">${v}</b>${sub ? `<span class="lbl">${sub}</span>` : ''}</div>`;
  return `<div class="card dash-head">
    <div class="team-logo" style="width:54px;height:54px">${logo}</div>
    <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px"><span class="lbl">싱글 모드 · 전술 실험실</span><b class="ell" style="font-size:17px">${esc(our.name)}</b>
      <span class="lbl ell">사용 전술 ${esc(tac.formation)}${last ? ` · 마지막 경기 vs ${esc(last.opp)} ${last.score[0]}-${last.score[1]}` : ''}</span></div>
    ${tile('총 경기', agg.n)}${tile('승 · 무 · 패', `<span style="color:var(--ok)">${agg.w}</span><span class="dim">·</span><span style="color:var(--yel)">${agg.d}</span><span class="dim">·</span><span style="color:var(--bad)">${agg.l}</span>`)}${tile('승률', pct(r.winRate), '', 'var(--bar)')}
  </div>`;
}

function kpis(r, r10) {
  const k = (l, v, sub, good) => `<div class="card dash-kpi"><span class="lbl">${l}</span><b class="num">${v}</b><span class="lbl" style="color:${good == null ? 'var(--sub)' : good ? 'var(--ok)' : 'var(--bad)'}">${sub}</span></div>`;
  return `<div class="dash-kpis">
    ${k('경기당 득점', f2(r.gf), `최근 10경기 ${f2(r10.gf)}`, r10.gf >= r.gf)}
    ${k('경기당 실점', f2(r.ga), `최근 10경기 ${f2(r10.ga)}`, r10.ga <= r.ga)}
    ${k('xG / xGA', `${f2(r.xg)}<span class="dim" style="font-size:14px"> / ${f2(r.xga)}</span>`, `득점 − xG ${r.gf - r.xg >= 0 ? '+' : ''}${f2(r.gf - r.xg)}`, null)}
    ${k('경기당 xA', f2(r.xa), '슈팅 직전 패스의 xG 합', null)}
    ${k('패스 성공률', pct(r.passAcc), `점유율 ${Math.round(r.possession)}%`, null)}
    ${k('수비 성공률', pct(r.defAcc), `최근 10경기 ${pct(r10.defAcc)}`, r10.defAcc >= r.defAcc)}
  </div>`;
}

function formPanel(hist) {
  const last = hist.slice(-10);
  const chips = last.map(h => { const k = resOf(h.score); return `<div class="dash-chip" style="background:${RES[k][1]}"><b class="num">${RES[k][0]}</b><span class="num">${h.score[0]}-${h.score[1]}</span></div>`; }).join('');
  const W = 380, H = 92, n = Math.max(1, last.length), bw = W / 10, top = Math.max(3, ...last.map(h => Math.max(h.score[0], h.xg?.[0] || 0)));
  const y = v => H - 14 - v / top * (H - 22);
  const bars = last.map((h, i) => `<rect x="${i * bw + bw * 0.25}" y="${y(h.score[0])}" width="${bw * 0.5}" height="${Math.max(1.5, H - 14 - y(h.score[0]))}" rx="2" fill="#477e87"/>`).join('');
  const pts = last.map((h, i) => `${i * bw + bw / 2},${y(h.xg?.[0] || 0)}`).join(' ');
  const svg = last.length ? `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="최근 경기 득점과 xG">
    <line x1="0" x2="${W}" y1="${H - 14}" y2="${H - 14}" stroke="#2a3843"/>${bars}<polyline fill="none" stroke="#d4bd8d" stroke-width="2" points="${pts}"/>
    ${last.map((h, i) => `<circle cx="${i * bw + bw / 2}" cy="${y(h.xg?.[0] || 0)}" r="2.6" fill="#d4bd8d"/>`).join('')}</svg>` : '';
  void n;
  return `<div class="card dash-panel" style="flex:3 1 0"><div class="dash-h"><b>최근 ${last.length}경기 흐름</b><span class="lbl">막대 = 득점 · 선 = xG</span></div>
    <div class="dash-chips">${chips}</div>${svg}</div>`;
}

function tacticPanel(hist) {
  const by = {};
  for (const h of hist) (by[h.formation || '?'] ||= []).push(h);
  const rows = Object.entries(by).map(([f, L]) => { const a = aggregate(L), r = rates(a); return { f, n: a.n, win: r.winRate, gf: r.gf, ga: r.ga, xd: r.xg - r.xga }; }).sort((a, b) => b.n - a.n).slice(0, 6);
  const tr = rows.map(x => `<tr data-a="openTactic" data-f="${esc(x.f)}" style="cursor:pointer"><th scope="row" class="ell" style="text-align:left;font-weight:500;max-width:110px">${esc(x.f)}</th><td class="num" style="text-align:right">${x.n}</td><td class="num" style="text-align:right;color:${x.win >= 0.55 ? 'var(--ok)' : x.win < 0.45 ? 'var(--bad)' : '#fff'}">${pct(x.win)}</td><td class="num" style="text-align:right">${f1(x.gf)} / ${f1(x.ga)}</td><td class="num" style="text-align:right;color:${x.xd > 0.2 ? 'var(--ok)' : x.xd < -0.2 ? 'var(--bad)' : '#fff'}">${x.xd >= 0 ? '+' : ''}${f1(x.xd)}</td></tr>`).join('');
  return `<div class="card dash-panel" style="flex:2 1 0"><div class="dash-h"><b>전술별 성적</b><span class="lbl">시작 포메이션 기준 · 누르면 상세</span></div>
    <table class="dash-t"><thead><tr><th scope="col" style="width:38%;text-align:left">포메이션</th><th scope="col" style="width:12%;text-align:right">경기</th><th scope="col" style="width:16%;text-align:right">승률</th><th scope="col" style="width:20%;text-align:right">득/실</th><th scope="col" style="width:14%;text-align:right">xG차</th></tr></thead><tbody>${tr}</tbody></table></div>`;
}

const LEADS = [['apps', '출전'], ['goals', '골'], ['assists', '어시스트'], ['dribbles', '드리블 성공'], ['passOk', '패스 성공'], ['tacklesWon', '태클 성공'], ['aerials', '헤딩 경합 승'], ['saves', '세이브']];
function leaders(app, agg) {
  const ps = Object.values(agg.players), cur = Object.fromEntries(app.state.our.players.map(p => [p.id, p]));
  const cards = LEADS.map(([k, l]) => {
    const top = ps.filter(p => (p[k] || 0) > 0).sort((a, b) => (b[k] || 0) - (a[k] || 0))[0];
    const ph = top && app.photos?.[top.id];
    const name = top ? esc(cur[top.id]?.name ?? top.name) : '—';
    return `<button class="dash-lead" data-a="lead" data-k="${k}"><span class="dash-av">${ph ? `<img src="${ph}" alt="">` : top ? esc((cur[top.id]?.number ?? '') + '') : ''}</span><span style="min-width:0;display:flex;flex-direction:column"><span class="lbl">${l}</span><b class="ell" style="font-size:12px">${name}</b><b class="num" style="color:var(--bar);font-size:16px">${top ? (top[k]).toLocaleString('ko-KR') : '0'}</b></span></button>`;
  }).join('');
  return `<div class="card dash-panel" style="flex:3 1 0"><div class="dash-h"><b>부문별 최다 기록</b><span class="lbl">누적 · 누르면 상위 5명</span></div><div class="dash-leads">${cards}</div></div>`;
}

function stylePanel(agg) {
  const n = Math.max(1, agg.ns), u = agg.us, t = agg.them, air = u.aerials + t.aerials;
  const rows = [['점유율', u.possession / n, t.possession / n, v => `${Math.round(v)}%`, 100], ['전진 패스(경기당)', u.progPasses / n, t.progPasses / n, f1], ['박스 투입(경기당)', u.boxEntries / n, t.boxEntries / n, f1],
    ['상대 진영 탈취(경기당)', u.highRegains / n, t.highRegains / n, f1], ['슈팅(경기당)', u.shots / n, t.shots / n, f1], ['공중볼 경합 승률', air ? u.aerials / air * 100 : 50, air ? t.aerials / air * 100 : 50, v => `${Math.round(v)}%`, 100]];
  const bar = ([l, a, b, fmt, max]) => { const m = max || Math.max(a, b, 0.01) * 1.25;
    return `<div><div style="display:flex;justify-content:space-between"><span>${l}</span><span class="num">${fmt(a)} <span class="dim">· 상대 ${fmt(b)}</span></span></div><div class="dash-bar"><i style="width:${Math.min(100, a / m * 100)}%"></i><em style="left:${Math.min(99, b / m * 100)}%"></em></div></div>`; };
  return `<div class="card dash-panel" style="flex:2 1 0"><div class="dash-h"><b>팀 스타일</b><span class="lbl">막대 = 우리 · 눈금 = 상대 평균</span></div><div style="display:flex;flex-direction:column;gap:6px">${rows.map(bar).join('')}</div></div>`;
}

function shotPanel(agg) {
  const z = agg.us.zones, tot = Math.max(1, z.six[0] + z.boxC[0] + z.boxW[0] + z.out[0]);
  const p = k => Math.round(z[k][0] / tot * 100), cv = k => z[k][0] ? Math.round(z[k][1] / z[k][0] * 100) : 0;
  return `<div class="card dash-panel" style="flex:1 1 0"><div class="dash-h"><b>슈팅 지역</b><span class="lbl">비율 · 득점 전환</span></div>
  <svg viewBox="0 0 220 150" style="width:100%;height:auto" role="img" aria-label="슈팅 지역별 비율과 득점 전환율">
    <rect x="4" y="4" width="212" height="142" rx="5" fill="#264b3e"/><rect x="40" y="4" width="140" height="66" fill="#2c5d48" stroke="#c8d1d8" stroke-opacity=".45"/>
    <rect x="78" y="4" width="64" height="22" fill="#357556" stroke="#c8d1d8" stroke-opacity=".45"/><line x1="78" x2="78" y1="26" y2="70" stroke="#c8d1d8" stroke-opacity=".25" stroke-dasharray="3 3"/><line x1="142" x2="142" y1="26" y2="70" stroke="#c8d1d8" stroke-opacity=".25" stroke-dasharray="3 3"/>
    <g fill="#e8eef2" font-family="Barlow Condensed,sans-serif" text-anchor="middle" font-weight="700"><text x="110" y="20" font-size="13">${p('six')}%</text><text x="110" y="52" font-size="15">${p('boxC')}%</text><text x="59" y="44" font-size="13">${p('boxW')}%</text><text x="110" y="108" font-size="15">${p('out')}%</text></g>
    <g fill="#c8d1d8" font-size="9" text-anchor="middle"><text x="110" y="64">전환 ${cv('boxC')}%</text><text x="59" y="56">전환 ${cv('boxW')}%</text><text x="110" y="121">전환 ${cv('out')}%</text><text x="110" y="139">골문 앞 전환 ${cv('six')}%</text></g></svg></div>`;
}

function timePanel(agg) {
  const F = agg.goalsFor, A = agg.goalsAgainst, top = Math.max(1, ...F, ...A), H = 92, L = ['0-15', '16-30', '31-45', '46-60', '61-75', '76-90'];
  const y = v => H - 16 - v / top * (H - 30);
  const g = L.map((l, i) => { const x = 6 + i * 35; return `<rect x="${x}" y="${y(F[i])}" width="13" height="${H - 16 - y(F[i])}" rx="2" fill="#84b7bd"/><rect x="${x + 14}" y="${y(A[i])}" width="13" height="${H - 16 - y(A[i])}" rx="2" fill="#dc8784"/>
    <text x="${x + 7}" y="${y(F[i]) - 2}" font-size="8" text-anchor="middle" fill="#e8eef2">${F[i]}</text><text x="${x + 21}" y="${y(A[i]) - 2}" font-size="8" text-anchor="middle" fill="#e8eef2">${A[i]}</text><text x="${x + 13}" y="${H - 4}" font-size="8" text-anchor="middle" fill="#96a6b3">${l}</text>`; }).join('');
  return `<div class="card dash-panel" style="flex:1 1 0"><div class="dash-h"><b>시간대별 득실</b><span class="lbl"><span style="color:#84b7bd">■</span> 득점 <span style="color:#dc8784">■</span> 실점</span></div>
  <svg viewBox="0 0 220 ${H}" style="width:100%;height:auto" role="img" aria-label="15분 단위 득점과 실점">${g}</svg></div>`;
}

function expPanel(hist) {
  const idx = hist.map((h, i) => h.changes?.length ? i : -1).filter(i => i > 0).reverse().slice(0, 4);
  const items = idx.map(i => {
    const end = hist.findIndex((h, j) => j > i && h.changes?.length); const L = hist.slice(i, end < 0 ? undefined : end);
    const w = L.filter(h => resOf(h.score) === 'w').length, d = L.filter(h => resOf(h.score) === 'd').length, l = L.length - w - d;
    const col = w > l ? 'var(--ok)' : w < l ? 'var(--bad)' : 'var(--yel)', dt = new Date(hist[i].at);
    return `<div class="dash-exp"><div style="display:flex;justify-content:space-between" class="lbl"><span>${dt.getMonth() + 1}월 ${dt.getDate()}일 · ${esc(hist[i].formation || '')}</span><b class="num" style="color:${col}">${L.length}경기 ${w}승 ${d}무 ${l}패</b></div>
      <div class="ell">${esc(hist[i].changes.slice(0, 2).join(', '))}${hist[i].changes.length > 2 ? ` 외 ${hist[i].changes.length - 2}개` : ''}</div>
      <div class="lbl">득실 ${L.reduce((s, h) => s + h.score[0], 0)}-${L.reduce((s, h) => s + h.score[1], 0)} · xG ${f1(L.reduce((s, h) => s + (h.xg?.[0] || 0), 0) / L.length)} / ${f1(L.reduce((s, h) => s + (h.xg?.[1] || 0), 0) / L.length)}</div></div>`;
  }).join('') || '<span class="lbl">경기 사이에 전술을 바꾸면 바꾼 점과 그 뒤 결과가 여기 쌓임</span>';
  return `<div class="card dash-panel" style="flex:1.3 1 0"><div class="dash-h"><b>전술 실험 기록</b><span class="lbl">바꾼 것 → 그 뒤 결과</span></div><div style="display:flex;flex-direction:column;gap:5px">${items}</div></div>`;
}

function leadSheet(app, agg) {
  const k = app.ui.leadKey; if (!k) return '';
  const l = LEADS.find(x => x[0] === k)?.[1] || '', cur = Object.fromEntries(app.state.our.players.map(p => [p.id, p]));
  const top = Object.values(agg.players).filter(p => (p[k] || 0) > 0).sort((a, b) => (b[k] || 0) - (a[k] || 0)).slice(0, 5);
  const rows = top.map((p, i) => `<div style="display:grid;grid-template-columns:22px 40px minmax(0,1fr) 60px;gap:6px;align-items:center;height:26px;border-bottom:1px solid var(--line)"><b class="num">${i + 1}</b><span class="lbl">${esc(p.pos || '')}</span><span class="ell">${esc(cur[p.id]?.name ?? p.name)}</span><b class="num" style="text-align:right;color:var(--bar)">${(p[k]).toLocaleString('ko-KR')}</b></div>`).join('') || '<span class="lbl">기록이 없음</span>';
  return `<div class="sheet-bg" data-a="leadClose"><div class="sheet" data-a="noop" style="max-width:420px;border-radius:14px;margin-bottom:auto;margin-top:40px"><div class="grab"></div><h2>${l} 상위 5명 <span class="lbl">경기당 아님 · 누적</span></h2>${rows}</div></div>`;
}

export function render(app) {
  const hist = app.state.history || [], agg = aggregate(hist), r = rates(agg), r10 = rates(aggregate(hist.slice(-10)));
  const pending = hist.filter(needsDigest).length;
  if (!hist.length) return topbar(app, '홈', '팀 요약') + `<div class="content" style="flex-direction:column">${header(app, agg, r, hist)}<div class="card lbl" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px">경기를 치르면 여기에 팀 기록이 쌓임<button class="btn gold" data-a="nav" data-to="match">첫 경기 하기${I.next}</button></div></div>` + tacMenuSheet(app);
  const body = `<div class="dash scroll">
    ${header(app, agg, r, hist)}
    ${pending ? `<span class="lbl yel">옛 경기 ${pending}개의 기록을 정리하는 중…</span>` : ''}
    ${kpis(r, r10)}
    <div class="dash-row">${formPanel(hist)}${tacticPanel(hist)}</div>
    <div class="dash-row">${leaders(app, agg)}${stylePanel(agg)}</div>
    <div class="dash-row">${shotPanel(agg)}${timePanel(agg)}${expPanel(hist)}</div>
  </div>`;
  return topbar(app, '홈', `${agg.n}경기 누적`) + `<div class="content" style="padding:6px 10px">${body}</div>` + leadSheet(app, agg) + tacMenuSheet(app);
}

let backfilling = false;
export async function after(app) {
  const hist = app.state.history || [];
  if (backfilling || !hist.some(needsDigest)) return;
  backfilling = true;
  for (const h of hist.filter(needsDigest)) {
    try { const rec = await matchesDB.get(h.id); h.dg = rec?.log ? matchDigest(rec.log) : { v: 1, t: [{}, {}], goalsFor: [0, 0, 0, 0, 0, 0], goalsAgainst: [0, 0, 0, 0, 0, 0], players: [], network: { nodes: [], links: [] }, missing: true }; }
    catch { h.dg = null; break; }
  }
  backfilling = false; app.save();
  if (app.ui.screen === 'home') app.render();
}

export const actions = {
  lead(app, ds) { app.ui.leadKey = ds.k; app.render(); },
  leadClose(app) { app.ui.leadKey = null; app.render(); },
  openTactic(app, ds) { app.go('records', { recordId: null, recView: 'tactics', recTactic: ds.f }); },
};
