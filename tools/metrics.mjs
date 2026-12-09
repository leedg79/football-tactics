// 엔진 지표 측정 — 단계마다 기준선과 비교
//   node tools/metrics.mjs                 측정만
//   node tools/metrics.mjs --save base     tools/baseline-base.json 으로 저장
//   node tools/metrics.mjs --compare base  저장한 기준선과 비교(±15% 넘게 바뀐 지표 표시)
//   --n 6  경기 수(조합별, 기본 6)
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { makeTeam, mirrorTeam } from '../src/data/generator.js';
import { aiTactic } from '../src/ai/manager.js';
import { makeTactic, fillDuties } from '../src/tactics/resolve.js';
import { simulate } from '../src/engine/engine.js';
import { teamStats, toLocal, dirAt } from '../src/analysis/stats.js';
import { ROLES } from '../src/data/roles.js';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const N = +(arg('--n') || 6);
const PLAYMAKER = ['딥라잉 플레이메이커', '레지스타', '공격형 플레이메이커', '로밍 플레이메이커', '엔간체', '트레콰르티스타', '와이드 플레이메이커', '측면 트레콰르티스타'];

// 한 경기에서 팀(ti)의 지표
function measure(log, ti) {
  const st = teamStats(log)[ti];
  const m = { goals: log.score[ti], shots: st.shots, onTarget: st.onTarget, xg: st.xg, passes: st.passes, passAcc: st.passAcc, distance: st.distance, offsides: st.offsides, tackles: st.tackles, possession: st.possession };
  // 패스 방향(각도 ±45°), 롱패스, 받은 패스 비중
  let fwd = 0, side = 0, back = 0, n = 0, long = 0, longOk = 0, progOk = 0;
  const plen = [[0, 0], [0, 0], [0, 0]];
  let hsN = 0, hsDiag = 0; const rcv = [0, 0, 0, 0, 0];
  for (const e of log.events) if (e.type === 'rcv' && e.team === ti) rcv[e.m]++;
  // 측면 마무리·역할별 움직임·포지션별 패스
  const wide = { high: 0, whip: 0, cutback: 0, drive: 0 }; let cutin = 0, byl = 0;
  const byLine = [[0, 0], [0, 0], [0, 0]];
  for (const e of log.events) {
    if (e.team !== ti) continue;
    if (e.type === 'pass') { if (e.cross && (e.pt === 'high' || e.pt === 'whip')) wide[e.pt]++; else if (/cutback|drive/.test(e.pt || '')) wide[e.pt.replace('*', '')]++;
      const r = log.roster[e.p]; const li = r.pos === 'GK' ? -1 : /^(DC|DL|DR|WBL|WBR|D)/.test(r.pos) ? 0 : /^(ST|AM)/.test(r.pos) ? 2 : 1; if (li >= 0 && !e.cross) { byLine[li][0]++; if (e.ok) byLine[li][1]++; } }
    if (e.type === 'move' && e.kind === 'cutin') cutin++;
    if (e.type === 'move' && e.kind === 'byline') byl++;
  }   // 수비 진영 / 중원 / 공격 진영 (성공 패스 길이 합, 수)
  const rec = {}, pairs = {}; let recTot = 0;
  for (const e of log.events) {
    if (e.type !== 'pass' || e.team !== ti || e.cross) continue;
    const [x1, y1] = toLocal(log, ti, e.t, e.x, e.y), [x2, y2] = toLocal(log, ti, e.t, e.x2, e.y2);
    const ang = Math.atan2(Math.abs(y2 - y1), x2 - x1) * 180 / Math.PI;
    n++; if (ang < 45) fwd++; else if (ang <= 135) side++; else back++;
    if (e.long) { long++; if (e.ok) longOk++; }
    if (e.ok && e.prog >= 10) progOk++;
    if (x1 > 40 && ((y1 > 13.6 && y1 < 27.2) || (y1 > 40.8 && y1 < 54.4)) && x2 - x1 > 4) { hsN++; const a = Math.atan2(Math.abs(y2 - y1), x2 - x1); if (a > 0.35 && a < 1.15) hsDiag++; }
    if (e.ok) { const z = x1 < 35 ? 0 : x1 < 70 ? 1 : 2; plen[z][0] += Math.hypot(x2 - x1, y2 - y1); plen[z][1]++; }
    if (e.ok && e.r >= 0 && log.roster[e.r]?.team === ti) {
      rec[e.r] = (rec[e.r] || 0) + 1; recTot++;
      const k = e.p < e.r ? `${e.p}-${e.r}` : `${e.r}-${e.p}`; pairs[k] = (pairs[k] || 0) + 1;
    }
  }
  const pl = z => plen[z][1] ? plen[z][0] / plen[z][1] : null;
  const rT = rcv[1] + rcv[2] + rcv[3] + rcv[4] || 1;
  const acc = z => byLine[z][0] ? byLine[z][1] / byLine[z][0] * 100 : null;
  Object.assign(m, { crossHigh: wide.high, crossWhip: wide.whip, cutbacks: wide.cutback, drives: wide.drive, cutin, byline: byl, accDef: acc(0), accMid: acc(1), accAtt: acc(2), covers: (log.coverN || 0) / 2, rcvOne: rcv[1] / rT * 100, rcvSet: rcv[2] / rT * 100, rcvTouch: rcv[3] / rT * 100, rcvShield: rcv[4] / rT * 100, hsDiag: hsN ? hsDiag / hsN * 100 : null, plDef: pl(0), plMid: pl(1), plAtt: pl(2), plAll: (plen[0][0] + plen[1][0] + plen[2][0]) / (plen[0][1] + plen[1][1] + plen[2][1] || 1), fwdPct: fwd / n * 100, sidePct: side / n * 100, backPct: back / n * 100, longPasses: long, longOk, progPasses: progOk });
  const pm = log.roster.filter(r => r.team === ti && PLAYMAKER.includes(ROLES[r.role]?.name)).map(r => r.idx);
  const recSorted = Object.entries(rec).sort((a, b) => b[1] - a[1]);
  m.playmakerShare = pm.length ? pm.reduce((s, i) => s + (rec[i] || 0), 0) / pm.length / recTot * 100 : null;
  m.topReceiverShare = recSorted.length ? recSorted[0][1] / recTot * 100 : 0;
  m.top3PairShare = Object.values(pairs).sort((a, b) => b - a).slice(0, 3).reduce((s, v) => s + v, 0) / (recTot || 1) * 100;
  // 프레임: 공격 지역·박스 진입, 공 없는 선수 속도, 센터백 높이
  let s10 = 0, s15 = 0, zPlus = 0, zN = 0, wA = 0, lA = 0, nA = 0, wD = 0, lD = 0, nD = 0;
  let entries3 = 0, entriesBox = 0, prevX = 0, prevBox = false, last = -1, runF = 0, offF = 0, cbSum = 0, cbN = 0, sprintMoves = 0;
  const S = log.frameStride, F = log.frames, dt = log.frameEvery / 10;
  const my = i => (ti === 0 ? i < 11 : i >= 11);
  for (let f = 1; f < log.nFrames; f++) {
    const o = f * S, ow = F[o + 47]; if (ow >= 0) last = ow < 11 ? 0 : 1;
    const tick = f * log.frameEvery;
    const [bx, by] = toLocal(log, ti, tick, F[o + 44] / 10, F[o + 45] / 10);
    const inBox = bx > 88.5 && Math.abs(by - 34) < 20.16;
    // 팀 폭·길이(필드 선수)
    { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < 22; i++) { if (!my(i) || log.roster[i].pos === 'GK') continue; const px = F[o + i * 2] / 10, py = F[o + i * 2 + 1] / 10; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
      if (last === ti) { wA += y1 - y0; lA += x1 - x0; nA++; } else if (last >= 0) { wD += y1 - y0; lD += x1 - x0; nD++; } }
    // 공 가진 선수 주변 지원·구역 수적 차이(반경 15m, 공 가진 선수 포함)
    if (ow >= 0 && my(ow)) {
      const ox = F[o + ow * 2] / 10, oy = F[o + ow * 2 + 1] / 10; let a = 1, b = 0;
      for (let i = 0; i < 22; i++) { if (i === ow || log.roster[i].pos === 'GK') continue; const d = Math.hypot(F[o + i * 2] / 10 - ox, F[o + i * 2 + 1] / 10 - oy); if (my(i)) { if (d < 10) s10++; if (d < 15) { s15++; a++; } } else if (d < 15) b++; }
      zN++; if (a > b) zPlus++;
    }
    if (last === ti) {
      if (bx >= 70 && prevX < 70) entries3++;
      if (inBox && !prevBox) entriesBox++;
      for (let i = 0; i < 22; i++) {
        if (!my(i) || i === ow || log.roster[i].pos === 'GK') continue;
        const p = (f - 1) * S, v = Math.hypot(F[o + i * 2] - F[p + i * 2], F[o + i * 2 + 1] - F[p + i * 2 + 1]) / 10 / dt;
        offF++; if (v > 5.5) runF++;
        if (/^DC/.test(log.roster[i].pos) && bx >= 60) { cbSum += toLocal(log, ti, tick, F[o + i * 2] / 10, 0)[0]; cbN++; }
      }
    }
    prevX = last === ti ? bx : 0; prevBox = last === ti && inBox;
  }
  Object.assign(m, { sup10: s10 / (zN || 1), sup15: s15 / (zN || 1), zonePlus: zPlus / (zN || 1) * 100, widthAtt: wA / (nA || 1), lenAtt: lA / (nA || 1), widthDef: wD / (nD || 1), lenDef: lD / (nD || 1), entries3, entriesBox, runPct: runF / (offF || 1) * 100, cbHeight: cbN ? cbSum / cbN : null });
  return m;
}

function avg(list) {
  const out = {};
  for (const k of Object.keys(list[0])) { const v = list.map(x => x[k]).filter(x => x != null); out[k] = v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; }
  return out;
}

function run() {
  const home = makeTeam({ name: 'A', short: 'A', seed: 11, ovr: 90 }); home.tactic = fillDuties(makeTactic(home, '4-3-3 원볼란치'));
  const colors = [['att', 'none'], ['bal', 'possession'], ['def', 'counter'], ['att', 'press'], ['bal', 'physical']];
  const vsAI = [], mirror = [], times = [];
  for (let i = 0; i < N; i++) {
    const [line, style] = colors[i % colors.length];
    const away = makeTeam({ name: 'B', short: 'B', seed: 100 + i, ovr: 90, line, style, foreignRate: 0.5 }); away.tactic = aiTactic(away, 5 + i);
    let t = Date.now();
    const log = simulate({ home: { team: home, tactic: home.tactic }, away: { team: away, tactic: away.tactic }, seed: 1 + i });
    times.push(Date.now() - t);
    vsAI.push(measure(log, 0));
    const b = mirrorTeam(home); const tb = JSON.parse(JSON.stringify(home.tactic)); tb.lineup = tb.lineup.map(id => id + 'm');
    t = Date.now();
    const log2 = simulate({ home: { team: home, tactic: home.tactic }, away: { team: b, tactic: tb }, seed: 50 + i });
    times.push(Date.now() - t);
    mirror.push(measure(log2, 0), measure(log2, 1));
  }
  return { n: N, vsAI: avg(vsAI), mirror: avg(mirror), msPerMatch: times.reduce((s, x) => s + x, 0) / times.length };
}

const LABEL = {
  goals: '골', shots: '슈팅', onTarget: '유효 슈팅', xg: 'xG', progPasses: '전진 패스(10m+ 성공)', entries3: '공격 지역(70m+) 진입', entriesBox: '박스 진입',
  passes: '패스', passAcc: '패스 성공률%', longPasses: '롱패스', longOk: '롱패스 성공', fwdPct: '앞 패스%', sidePct: '옆 패스%', backPct: '뒤 패스%',
  possession: '점유%', plAll: '패스 길이(성공) m', plDef: '패스 길이 수비 진영', plMid: '패스 길이 중원', plAtt: '패스 길이 공격 진영', crossHigh: '크로스 하이볼', crossWhip: '크로스 저탄도', cutbacks: '컷백', drives: '골문 앞 땅볼', cutin: '안쪽 돌파', byline: '엔드라인 돌파', accDef: '패스 성공% 수비수', accMid: '패스 성공% 미드필더', accAtt: '패스 성공% 공격수', covers: '빈자리 덮기 배정(누적)', rcvOne: '받기 원터치%', rcvSet: '받기 세우기%', rcvTouch: '받기 방향 터치%', rcvShield: '받기 버티기%', hsDiag: '하프스페이스 전진 중 대각선%', sup10: '공 주변 10m 동료', sup15: '공 주변 15m 동료', zonePlus: '공 구역 수적 우위%', widthAtt: '팀 폭(소유)', lenAtt: '팀 길이(소유)', widthDef: '팀 폭(비소유)', lenDef: '팀 길이(비소유)', distance: '이동 거리km', runPct: '공 없는 선수 달리기%', cbHeight: '센터백 높이(공 60m+)', playmakerShare: '플레이메이커 받은 패스%', topReceiverShare: '최다 수신 선수%', top3PairShare: '상위 3쌍 비중%', offsides: '오프사이드', tackles: '태클',
};
const ORDER = ['progPasses', 'entries3', 'entriesBox', 'shots', 'onTarget', 'goals', 'xg', 'passes', 'passAcc', 'longPasses', 'longOk', 'fwdPct', 'sidePct', 'backPct', 'possession', 'plAll', 'plDef', 'plMid', 'plAtt', 'crossHigh', 'crossWhip', 'cutbacks', 'drives', 'cutin', 'byline', 'accDef', 'accMid', 'accAtt', 'covers', 'rcvOne', 'rcvSet', 'rcvTouch', 'rcvShield', 'hsDiag', 'sup10', 'sup15', 'zonePlus', 'widthAtt', 'lenAtt', 'widthDef', 'lenDef', 'distance', 'runPct', 'cbHeight', 'playmakerShare', 'topReceiverShare', 'top3PairShare', 'offsides', 'tackles'];
const fmt = v => v == null ? '-' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1);

const res = run();
const save = arg('--save'), cmp = arg('--compare');
const base = cmp && existsSync(`tools/baseline-${cmp}.json`) ? JSON.parse(readFileSync(`tools/baseline-${cmp}.json`, 'utf8')) : null;
console.log(`팀당 평균 (조합별 ${N}경기) — 경기당 계산 ${res.msPerMatch.toFixed(0)}ms${base ? ` (기준 ${base.msPerMatch.toFixed(0)}ms)` : ''}`);
console.log('지표'.padEnd(22) + 'vs AI'.padStart(9) + '같은 팀'.padStart(9) + (base ? '   기준 vs AI  기준 같은 팀' : ''));
for (const k of ORDER) {
  const a = res.vsAI[k], m = res.mirror[k];
  let line = LABEL[k].padEnd(22) + fmt(a).padStart(9) + fmt(m).padStart(9);
  if (base) {
    const ba = base.vsAI[k], bm = base.mirror[k];
    const flag = (x, b) => (b && x != null && Math.abs(x - b) / Math.abs(b) > 0.15) ? (x > b ? ' ▲' : ' ▼') : '  ';
    line += fmt(ba).padStart(11) + flag(a, ba) + fmt(bm).padStart(11) + flag(m, bm);
  }
  console.log(line);
}
// 득점 단계 전환율
const f = res.vsAI, g = res.mirror;
const conv = r => `전진 패스 ${fmt(r.progPasses)} → 공격 지역 진입 ${fmt(r.entries3)} → 박스 진입 ${fmt(r.entriesBox)} (진입의 ${fmt(r.entriesBox / r.entries3 * 100)}%) → 슈팅 ${fmt(r.shots)} → 유효 ${fmt(r.onTarget)} (${fmt(r.onTarget / r.shots * 100)}%) → 골 ${fmt(r.goals)} (유효의 ${fmt(r.goals / (r.onTarget || 1) * 100)}%)`;
console.log('\n득점 단계 vs AI: ' + conv(f));
console.log('득점 단계 같은 팀: ' + conv(g));
if (save) { writeFileSync(`tools/baseline-${save}.json`, JSON.stringify(res, null, 1)); console.log(`\n기준선 저장: tools/baseline-${save}.json`); }
