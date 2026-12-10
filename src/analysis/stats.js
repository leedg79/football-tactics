// 경기 후 산출물 — 모두 MatchLog(프레임 + 이벤트)에서 계산
const L = 105, W = 68;

export function dirAt(log, ti, tick) {
  const second = tick >= (log.halves[1]?.start || Infinity);
  return (ti === 0 ? 1 : -1) * (second ? -1 : 1);
}
// 팀 기준(항상 오른쪽으로 공격) 좌표
export function toLocal(log, ti, tick, x, y) {
  return dirAt(log, ti, tick) > 0 ? [x, y] : [L - x, W - y];
}

export function frameAt(log, f) {
  const o = f * log.frameStride, F = log.frames;
  const p = [];
  for (let i = 0; i < 22; i++) p.push([F[o + i * 2] / 10, F[o + i * 2 + 1] / 10]);
  return { p, ball: [F[o + 44] / 10, F[o + 45] / 10, F[o + 46] / 10], owner: F[o + 47] };
}

export function possession(log) {
  const cnt = [0, 0];
  if (log.frames) {
    let last = 0;
    for (let f = 0; f < log.nFrames; f++) {
      const ow = log.frames[f * log.frameStride + 47];
      if (ow >= 0) last = ow < 11 ? 0 : 1;
      cnt[last]++;
    }
  } else {
    for (const e of log.events) if (e.type === 'pass') cnt[e.team]++;
  }
  const t = cnt[0] + cnt[1] || 1;
  const a = Math.round(cnt[0] / t * 100);
  return [a, 100 - a];
}

export function teamStats(log) {
  const poss = possession(log);
  const S = [0, 1].map(ti => ({
    goals: log.score[ti], shots: 0, onTarget: 0, xg: 0, passes: 0, passOk: 0, passAcc: 0, progPasses: 0, crosses: 0, crossOk: 0,
    tackles: 0, tacklesWon: 0, interceptions: 0, fouls: 0, corners: 0, offsides: 0, saves: 0, possession: poss[ti],
    distance: 0, pressures: 0, combos: 0, combosOk: 0, overlaps: 0, overlapsOk: 0, draws: 0, drawsOk: 0, decoys: 0, rotations: 0, longPasses: 0, longOk: 0,
  }));
  for (const e of log.events) {
    const s = S[e.team];
    if (!s) continue;
    switch (e.type) {
      case 'shot': s.shots++; s.xg += e.xg; if (e.outcome === 'goal' || e.outcome === 'saved') s.onTarget++; break;
      case 'pass': if (e.long && !e.cross) { s.longPasses++; if (e.ok) s.longOk++; } s.passes++; if (e.ok) { s.passOk++; if (e.prog >= 10) s.progPasses++; } if (e.cross) { s.crosses++; if (e.ok) s.crossOk++; } break;
      case 'tackle': s.tackles++; if (e.ok) s.tacklesWon++; break;
      case 'intercept': s.interceptions++; break;
      case 'foul': s.fouls++; break;
      case 'corner': s.corners++; break;
      case 'offside': s.offsides++; break;
      case 'save': s.saves++; break;
      case 'move': { const k = e.kind; if (k === 'onetwo' || k === 'thirdman' || k === 'relay') s.combos++; else if (k === 'overlap' || k === 'underlap') s.overlaps++; else if (k === 'draw') s.draws++; else if (k === 'decoy') s.decoys++; else if (k === 'rotate') s.rotations++; else if (k === 'channel') s.channels = (s.channels || 0) + 1; break; }
      case 'moveOk': { const k = e.kind; if (k === 'onetwo' || k === 'thirdman' || k === 'relay') s.combosOk++; else if (k === 'overlap' || k === 'underlap') s.overlapsOk++; else if (k === 'draw') s.drawsOk++; break; }
    }
  }
  for (const s of S) s.passAcc = s.passes ? Math.round(s.passOk / s.passes * 100) : 0;
  log.distance.forEach((d, i) => { S[log.roster[i]?.team ?? (i < 11 ? 0 : 1)].distance += (d || 0) / 1000; });
  for (const s of S) s.distance = +s.distance.toFixed(1);
  return S;
}

// 선수별 기록과 평점(1~10)
export function playerStats(log) {
  const P = log.roster.map(r => ({ ...r, passes: 0, passOk: 0, keyPasses: 0, progPasses: 0, shots: 0, onTarget: 0, goals: 0, assists: 0, xg: 0,
    tackles: 0, tacklesWon: 0, interceptions: 0, recoveries: 0, fouls: 0, saves: 0, aerials: 0, clears: 0, dist: log.distance[r.idx], stam: log.stamina[r.idx], touches: 0, conceded: 0 }));
  for (const e of log.events) {
    const p = P[e.p];
    switch (e.type) {
      case 'pass': if (p) { p.passes++; if (e.ok) { p.passOk++; if (e.prog >= 10) p.progPasses++; } } break;
      case 'shot': if (p) { p.shots++; p.xg += e.xg; if (e.outcome === 'goal' || e.outcome === 'saved') p.onTarget++; } break;
      case 'goal': if (p && !e.own) p.goals++; if (e.a >= 0) P[e.a].assists++; break;
      case 'tackle': if (p) { p.tackles++; if (e.ok) p.tacklesWon++; } break;
      case 'intercept': if (p) p.interceptions++; break;
      case 'recover': if (p) p.recoveries++; break;
      case 'foul': if (p) p.fouls++; break;
      case 'save': if (p) p.saves++; break;
      case 'aerial': if (p) p.aerials++; break;
      case 'clear': if (p) p.clears++; break;
    }
  }
  // 키 패스: 슈팅 직전 성공 패스
  const ev = log.events;
  for (let i = 0; i < ev.length; i++) if (ev[i].type === 'shot') {
    for (let k = i - 1; k >= 0 && k > i - 6; k--) { const v = ev[k]; if (v.type === 'pass') { if (v.ok && v.r === ev[i].p && v.team === ev[i].team) P[v.p].keyPasses++; break; } }
  }
  const conceded = [log.score[1], log.score[0]];
  for (const p of P) {
    const gd = log.score[p.team] - log.score[1 - p.team];
    const cap = (v, m) => Math.min(m, v);
    let r = 6.05 + gd * 0.12;
    r += p.goals * 0.9 + p.assists * 0.55 + cap(p.keyPasses * 0.1, 0.6) + cap(Math.max(0, p.xg - p.goals * 0.5) * 0.3, 0.4);
    r += (p.passes >= 10 ? (p.passOk / p.passes - 0.8) * 1.5 : 0) + cap(p.progPasses * 0.015, 0.4);
    r += cap(p.tacklesWon * 0.06 + p.interceptions * 0.05 + p.recoveries * 0.02 + p.clears * 0.03 + p.aerials * 0.03, 0.9) - p.fouls * 0.08;
    if (p.pos === 'GK') r += cap(p.saves * 0.15, 1.2) - conceded[p.team] * 0.3 + (conceded[p.team] === 0 ? 0.5 : 0);
    if (/^D|WB/.test(p.pos) && p.pos !== 'GK') r -= conceded[p.team] * 0.12 - (conceded[p.team] === 0 ? 0.3 : 0);
    p.rating = Math.max(3, Math.min(10, Math.round(r * 10) / 10));
  }
  return P;
}

// 히트맵 21×14 — who: 선수 idx 또는 'team0'/'team1', mode: all|att|def
export function heatmap(log, who, mode = 'all', gx = 21, gy = 14) {
  const g = new Float32Array(gx * gy);
  if (!log.frames) return { g, gx, gy, max: 0 };
  const idxs = typeof who === 'number' ? [who] : (who === 'team0' ? [...Array(11).keys()] : [...Array(11).keys()].map(i => i + 11));
  const ti = idxs[0] < 11 ? 0 : 1;
  let last = 0;
  for (let f = 0; f < log.nFrames; f++) {
    const o = f * log.frameStride, ow = log.frames[o + 47];
    if (ow >= 0) last = ow < 11 ? 0 : 1;
    if (mode === 'att' && last !== ti) continue;
    if (mode === 'def' && last === ti) continue;
    const tick = f * log.frameEvery;
    for (const i of idxs) {
      const [x, y] = toLocal(log, ti, tick, log.frames[o + i * 2] / 10, log.frames[o + i * 2 + 1] / 10);
      const cx = Math.min(gx - 1, Math.max(0, Math.floor(x / L * gx))), cy = Math.min(gy - 1, Math.max(0, Math.floor(y / W * gy)));
      g[cy * gx + cx]++;
    }
  }
  let max = 0; for (const v of g) max = Math.max(max, v);
  return { g, gx, gy, max };
}

// 패스맵 — 평균 터치 위치 + 패스 조합(굵기 = 횟수, 색 = 성공률)
export function passMap(log, ti) {
  const avg = log.roster.filter(r => r.team === ti).map(r => ({ idx: r.idx, x: 0, y: 0, n: 0, name: r.name, number: r.number, pos: r.pos }));
  const by = Object.fromEntries(avg.map(a => [a.idx, a]));
  const pairs = {};
  for (const e of log.events) {
    if (e.type !== 'pass' || e.team !== ti) continue;
    const [x, y] = toLocal(log, ti, e.t, e.x, e.y);
    const a = by[e.p]; if (a) { a.x += x; a.y += y; a.n++; }
    if (e.r >= 0 && by[e.r]) {
      const key = e.p < e.r ? `${e.p}-${e.r}` : `${e.r}-${e.p}`;
      const pr = pairs[key] || (pairs[key] = { a: Math.min(e.p, e.r), b: Math.max(e.p, e.r), n: 0, ok: 0 });
      pr.n++; if (e.ok) pr.ok++;
      if (e.ok) { const [x2, y2] = toLocal(log, ti, e.t, e.x2, e.y2); const r = by[e.r]; r.x += x2; r.y += y2; r.n++; }
    }
  }
  for (const a of avg) if (a.n) { a.x /= a.n; a.y /= a.n; }
  return { nodes: avg, pairs: Object.values(pairs).filter(p => p.n >= 2) };
}

// 전술 검증: 설정 대비 실제 (수비 라인 높이, 휴식 수비 인원)
export function tacticalCheck(log) {
  const out = [0, 1].map(() => ({ lineSum: 0, lineN: 0, restSum: 0, restN: 0, widthSum: 0, widthN: 0 }));
  if (!log.frames) return out;
  for (let f = 0; f < log.nFrames; f += 5) {
    const fr = frameAt(log, f), tick = f * log.frameEvery;
    const owner = fr.owner;
    for (const ti of [0, 1]) {
      const ids = [...Array(11).keys()].map(i => i + ti * 11).filter(i => log.roster[i].pos !== 'GK');
      const xs = ids.map(i => toLocal(log, ti, tick, fr.p[i][0], fr.p[i][1]));
      const [bx] = toLocal(log, ti, tick, fr.ball[0], fr.ball[1]);
      const o = out[ti];
      if (owner >= 0 && (owner < 11 ? 0 : 1) !== ti) {
        // 수비 라인: 가장 뒤 4명 평균
        const back = xs.map(p => p[0]).sort((a, b) => a - b).slice(0, 4);
        o.lineSum += back.reduce((s, v) => s + v, 0) / back.length; o.lineN++;
      } else if (owner >= 0) {
        o.restSum += xs.filter(p => p[0] < bx - 5).length; o.restN++;
        const ys = xs.map(p => p[1]); o.widthSum += Math.max(...ys) - Math.min(...ys); o.widthN++;
      }
    }
  }
  return out.map(o => ({ line: o.lineN ? +(o.lineSum / o.lineN).toFixed(1) : 0, rest: o.restN ? +(o.restSum / o.restN).toFixed(1) : 0, width: o.widthN ? +(o.widthSum / o.widthN).toFixed(1) : 0 }));
}

// ── 리포트 분석 화면용 ──────────────────────────────────────
// 보기 좌표: 우리 팀(0)은 왼쪽→오른쪽 공격, 상대(1)는 오른쪽→왼쪽 공격 (한 경기장에 같이 그리는 방송 화면 기준)
export function viewXY(log, ti, tick, x, y) {
  const [lx, ly] = toLocal(log, ti, tick, x, y);
  return ti === 0 ? [lx, ly] : [L - lx, W - ly];
}

// 패스 네트워크 — 두 선수 사이 연결(A→B + B→A 합계, 방향별 횟수도 보관), 평균 터치 위치, 터치 수
export function passNetwork(log, ti, minN = 5) {
  const nodes = log.roster.filter(r => r.team === ti).map(r => ({ idx: r.idx, name: r.name, number: r.number, pos: r.pos, x: 0, y: 0, n: 0, passes: 0 }));
  const by = Object.fromEntries(nodes.map(n => [n.idx, n]));
  const links = {};
  for (const e of log.events) {
    if (e.type !== 'pass' || e.team !== ti) continue;
    const a = by[e.p]; if (!a) continue;
    const [x, y] = viewXY(log, ti, e.t, e.x, e.y); a.x += x; a.y += y; a.n++; a.passes++;
    if (e.ok && by[e.r]) {
      const b = by[e.r]; const [x2, y2] = viewXY(log, ti, e.t, e.x2, e.y2); b.x += x2; b.y += y2; b.n++;
      const lo = Math.min(e.p, e.r), hi = Math.max(e.p, e.r), k = `${lo}-${hi}`; const l = links[k] = (links[k] || { from: lo, to: hi, n: 0, ab: 0, ba: 0 }); l.n++; if (e.p === lo) l.ab++; else l.ba++;
    }
  }
  for (const n of nodes) if (n.n) { n.x /= n.n; n.y /= n.n; }
  return { nodes, links: Object.values(links).filter(l => l.n >= minN), maxTouch: Math.max(1, ...nodes.map(n => n.n)) };
}

// 슈팅 목록 — 공격 방향 기준 좌표(골문 x=105)
export function shotList(log, ti, playerIdx = null) {
  // 실제 득점(goal 이벤트)과 맞춤: 선방·굴절 뒤 들어간 골은 직전 슛을 골로, 슛 없이 들어간 골(패스·크로스가 그대로 들어감)은 그 킥 위치를 골로 추가. 자책골은 제외(ownGoals로 따로 셈)
  const all = [], ev = log.events;
  for (const e of ev) if (e.type === 'shot' && e.team === ti) {
    const [x, y] = toLocal(log, ti, e.t, e.x, e.y);
    all.push({ x, y, xg: e.xg, goal: e.outcome === 'goal', outcome: e.outcome, kind: e.kind, p: e.p, t: e.t, post: !!e.post, defl: !!e.defl });
  }
  for (let j = 0; j < ev.length; j++) {
    const g = ev[j]; if (g.type !== 'goal' || g.team !== ti || g.own) continue;
    const sh = [...all].reverse().find(s => s.t <= g.t && g.t - s.t <= 60);
    if (sh) { sh.goal = true; continue; }
    const k = [...ev.slice(0, j + 1)].reverse().find(x => x.t <= g.t && g.t - x.t <= 60 && x.team === ti && (x.type === 'pass' || x.type === 'cross'));
    const src = k || g; if (src.x == null) continue;
    const [x, y] = toLocal(log, ti, src.t ?? g.t, src.x, src.y);
    all.push({ x, y, xg: 0, goal: true, outcome: 'goal', kind: 'pass', p: k ? k.p : g.p, t: g.t, post: false, defl: false });
  }
  all.sort((a, b) => a.t - b.t);
  return playerIdx == null ? all : all.filter(s => s.p === playerIdx);
}
export function ownGoalsFor(log, ti) { return log.events.filter(e => e.type === 'goal' && e.team === ti && e.own).length;
}

// 패스 화살표 — filter: final3(파이널 서드 진입) | prog(전진) | all
export function passArrows(log, ti, { filter = 'box', result = 'all', player = null, half = 'all' } = {}) {
  const h2 = log.halves[1]?.start ?? Infinity;
  const out = [];
  for (const e of log.events) {
    if (e.type !== 'pass' || e.team !== ti) continue;
    if (player != null && e.p !== player) continue;
    if (half === '1' && e.t >= h2) continue; if (half === '2' && e.t < h2) continue;
    if (result === 'ok' && !e.ok) continue; if (result === 'fail' && e.ok) continue;
    const [ax, ay] = toLocal(log, ti, e.t, e.x, e.y), [bx, by] = toLocal(log, ti, e.t, e.x2, e.y2);
    const inBox = (x, y) => x > 88.5 && Math.abs(y - 34) < 20.16;
    if (filter === 'box' && !(inBox(bx, by) && !inBox(ax, ay))) continue;                       // 박스 투입: 박스 밖에서 박스 안으로
    if (filter === 'prog' && !(bx - ax >= 10 || (ax < 70 && bx >= 70) || (inBox(bx, by) && !inBox(ax, ay)))) continue;   // 전진: 10m 이상 전진·파이널 서드 진입·박스 투입
    const v1 = ti === 0 ? [ax, ay] : [L - ax, W - ay], v2 = ti === 0 ? [bx, by] : [L - bx, W - by];
    out.push({ x1: v1[0], y1: v1[1], x2: v2[0], y2: v2[1], ok: !!e.ok, p: e.p, cross: !!e.cross });
  }
  return out;
}

// 부드러운 히트맵 — 촘촘한 격자 + 가우시안 비슷한 흐림
// 기록 번호 → 화면 슬롯과 뛴 구간(틱). 교체로 들어온 선수는 slotE부터, 나간 선수는 toTick까지
export function slotSpan(log, ridx) {
  const r = log.roster[ridx]; if (!r) return { slot: ridx, from: 0, to: Infinity };
  return { slot: r.sub ? r.slotE : ridx, from: r.fromTick ?? 0, to: r.toTick ?? Infinity };
}
export function smoothHeat(log, who, mode = 'all', gx = 84, gy = 54) {
  const g = new Float32Array(gx * gy);
  if (!log.frames) return { g, gx, gy, max: 0 };
  const span = typeof who === 'number' ? slotSpan(log, who) : null;
  const idxs = span ? [span.slot] : (who === 'team0' ? [...Array(11).keys()] : [...Array(11).keys()].map(i => i + 11));
  const ti = idxs[0] < 11 ? 0 : 1;
  // 공격·수비 구분: 공을 뺏긴 뒤 3초는 공격 동작의 연장으로 봄. 그 사이라도 수비 동작(태클·가로채기·파울·블록·걷어내기 또는 공 4m 안 접근)을 시작한 선수는 그때부터 수비
  const DEF_EV = new Set(['tackle', 'intercept', 'foul', 'block', 'clear', 'smother']);
  const defEv = new Map(); for (const e of log.events) if (DEF_EV.has(e.type) && e.p != null) { if (!defEv.has(e.p)) defEv.set(e.p, []); defEv.get(e.p).push(e.t); }
  const grace = Math.round(30 / log.frameEvery);
  let last = 0, lossF = -1e9, started = new Set();
  for (let f = 0; f < log.nFrames; f++) {
    const o = f * log.frameStride, ow = log.frames[o + 47];
    if (ow >= 0) { const nt = ow < 11 ? 0 : 1; if (nt !== last && nt !== ti) { lossF = f; started = new Set(); } last = nt; }
    const bx = log.frames[o + 44] / 10, by = log.frames[o + 45] / 10, tk = f * log.frameEvery;
    if (span && (tk < span.from || tk >= span.to)) continue;
    for (const i of idxs) {
      let ph = last === ti ? 'att' : 'def';
      if (ph === 'def' && f - lossF <= grace && !started.has(i)) {
        const px = log.frames[o + i * 2] / 10, py = log.frames[o + i * 2 + 1] / 10, ev = defEv.get(i);
        if (Math.hypot(px - bx, py - by) < 4 || (ev && ev.some(t => t <= tk && t >= lossF * log.frameEvery))) started.add(i); else ph = 'att';
      }
      if (mode === 'att' && ph !== 'att') continue;
      if (mode === 'def' && ph !== 'def') continue;
      const [x, y] = viewXY(log, ti, f * log.frameEvery, log.frames[o + i * 2] / 10, log.frames[o + i * 2 + 1] / 10);
      const cx = Math.min(gx - 1, Math.max(0, Math.floor(x / L * gx))), cy = Math.min(gy - 1, Math.max(0, Math.floor(y / W * gy)));
      g[cy * gx + cx]++;
    }
  }
  // 상자 흐림 3번 ≈ 가우시안
  const tmp = new Float32Array(g.length), r = 3;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < gx) { s += g[y * gx + xx]; n++; } } tmp[y * gx + x] = s / n; }
    for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < gy) { s += tmp[yy * gx + x]; n++; } } g[y * gx + x] = s / n; }
  }
  let max = 0; for (const v of g) max = Math.max(max, v);
  return { g, gx, gy, max, ti };
}

// 공간 지배력 — 각 칸에 누가 먼저 닿는지 (위치 + 0.7초 진행 + 주력)
export function controlGrid(log, f, gx = 42, gy = 27) {
  const F = log.frames, S = log.frameStride, o = f * S, op = Math.max(0, f - 1) * S;
  const P = [];
  for (let i = 0; i < 22; i++) {
    const x = F[o + i * 2] / 10, y = F[o + i * 2 + 1] / 10;
    const vx = (F[o + i * 2] - F[op + i * 2]) / 10 * (10 / log.frameEvery), vy = (F[o + i * 2 + 1] - F[op + i * 2 + 1]) / 10 * (10 / log.frameEvery);
    P.push({ x: x + vx * 0.7, y: y + vy * 0.7, v: log.roster[i].vmax || 7.5, team: i < 11 ? 0 : 1 });
  }
  const g = new Float32Array(gx * gy);
  for (let cy = 0; cy < gy; cy++) for (let cx = 0; cx < gx; cx++) {
    const X = (cx + 0.5) / gx * L, Y = (cy + 0.5) / gy * W;
    let a = 1e9, b = 1e9;
    for (const p of P) { const t = Math.hypot(p.x - X, p.y - Y) / p.v; if (p.team === 0) { if (t < a) a = t; } else if (t < b) b = t; }
    g[cy * gx + cx] = 1 / (1 + Math.exp(-(b - a) * 4));   // 1 = 홈 팀이 장악
  }
  return { g, gx, gy };
}

// 경기 전체 공간 지배 요약 (5초마다 표본) — 홈 팀 기준 비율, 구역별
export function controlSummary(log) {
  if (!log.frames) return null;
  const h2 = log.halves[1]?.start ?? Infinity;
  const res = { all: [0, 0], half: [[0, 0], [0, 0]], thirds: [[0, 0], [0, 0], [0, 0]] };
  const step = Math.round(25 / 1);  // 25프레임 = 5초
  for (let f = 0; f < log.nFrames; f += step) {
    const { g, gx, gy } = controlGrid(log, f, 21, 14);
    const tick = f * log.frameEvery, second = tick >= h2;
    for (let cy = 0; cy < gy; cy++) for (let cx = 0; cx < gx; cx++) {
      const v = g[cy * gx + cx];
      // 홈 팀 공격 방향 기준 구역 (전반은 오른쪽, 후반은 왼쪽 공격)
      const xHome = second ? (gx - 1 - cx) : cx;
      const third = Math.min(2, Math.floor(xHome / gx * 3));
      res.all[0] += v; res.all[1]++; res.half[second ? 1 : 0][0] += v; res.half[second ? 1 : 0][1]++;
      res.thirds[third][0] += v; res.thirds[third][1]++;
    }
  }
  const pct = ([s, n]) => n ? Math.round(s / n * 100) : 0;
  return { all: pct(res.all), half: res.half.map(pct), thirds: res.thirds.map(pct) };
}
