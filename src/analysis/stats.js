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
    distance: 0, pressures: 0,
  }));
  for (const e of log.events) {
    const s = S[e.team];
    if (!s) continue;
    switch (e.type) {
      case 'shot': s.shots++; s.xg += e.xg; if (e.outcome === 'goal' || e.outcome === 'saved') s.onTarget++; break;
      case 'pass': s.passes++; if (e.ok) { s.passOk++; if (e.prog >= 10) s.progPasses++; } if (e.cross) { s.crosses++; if (e.ok) s.crossOk++; } break;
      case 'tackle': s.tackles++; if (e.ok) s.tacklesWon++; break;
      case 'intercept': s.interceptions++; break;
      case 'foul': s.fouls++; break;
      case 'corner': s.corners++; break;
      case 'offside': s.offsides++; break;
      case 'save': s.saves++; break;
    }
  }
  for (const s of S) s.passAcc = s.passes ? Math.round(s.passOk / s.passes * 100) : 0;
  log.distance.forEach((d, i) => { S[i < 11 ? 0 : 1].distance += d / 1000; });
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
      case 'pass': if (p) { p.passes++; if (e.ok) { p.passOk++; if (e.prog >= 10) p.progPasses++; if (e.key) p.keyPasses++; } } break;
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
    let r = 6.2 + gd * 0.15;
    r += p.goals * 1.0 + p.assists * 0.6 + p.keyPasses * 0.15 + (p.xg - p.goals * 0.3) * 0.4;
    r += (p.passes ? (p.passOk / p.passes - 0.78) * 2 : 0) + p.progPasses * 0.03;
    r += p.tacklesWon * 0.12 + p.interceptions * 0.1 + p.recoveries * 0.03 + p.clears * 0.04 + p.aerials * 0.05 - p.fouls * 0.1;
    if (p.pos === 'GK') r += p.saves * 0.3 - conceded[p.team] * 0.35 + (conceded[p.team] === 0 ? 0.6 : 0);
    if (/^D|WB/.test(p.pos) && p.pos !== 'GK') r -= conceded[p.team] * 0.15;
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
