// 경기 요약(digest)과 누적 집계 — 홈 대시보드·전술별 기록이 쓰는 가벼운 기록
// 경기 로그 전체(프레임 포함)는 IndexedDB에 따로 있고, 이 요약만 history에 붙여 둠
import { toLocal, passNetwork, possession } from './stats.js';

export const DIGEST_V = 1;

// 전술 스냅숏과 바뀐 점(전술 실험 기록)
const TEAM_LABEL = { buildUp: '빌드업', tempo: '템포', attWidth: '공격 폭', directness: '직선성', focus: '공략 지역', shootPref: '슈팅 선호', runsBehind: '라인 뒤 침투', creative: '창의성 자유',
  onLoss: '공을 잃었을 때', onWin: '공을 뺏었을 때', gkDist: 'GK 배급', line: '수비 라인', pressLine: '압박 라인', pressIntensity: '압박 강도', defWidth: '수비 폭', funnel: '유도 방향', marking: '마크 방식', tackling: '태클', offsideTrap: '오프사이드 트랩' };
const VAL = { short: '짧게', mixed: '혼합', long: '길게', left: '왼쪽', center: '중앙', right: '오른쪽', counterpress: '재압박', balance: '균형', regroup: '즉시 복귀', counter: '역습', keep: '점유 유지',
  low: '로우', mid: '미드', high: '하이', wide: '측면으로', zonal: '지역', man: '대인', careful: '신중', normal: '보통', aggressive: '적극', true: '켬', false: '끔' };
const v = x => VAL[x] ?? x;
export function tacticSnap(t) { return { formation: t.formation, roles: [...(t.roles || [])], team: { ...(t.team || {}) }, attackShape: t.attackShape, defendShape: t.defendShape }; }
export function tacticDiff(a, b) {
  if (!a || !b) return [];
  const out = [];
  if (a.formation !== b.formation) out.push(`포메이션 ${a.formation} → ${b.formation}`);
  else { const n = (b.roles || []).filter((r, i) => r !== a.roles?.[i]).length; if (n) out.push(`역할 ${n}곳 변경`); }
  if (a.attackShape !== b.attackShape) out.push(`공격 시 형태 ${a.attackShape === 'auto' ? '자동' : a.attackShape} → ${b.attackShape === 'auto' ? '자동' : b.attackShape}`);
  if (a.defendShape !== b.defendShape) out.push(`수비 시 형태 ${a.defendShape === 'auto' ? '자동' : a.defendShape} → ${b.defendShape === 'auto' ? '자동' : b.defendShape}`);
  for (const k of Object.keys(TEAM_LABEL)) { const x = a.team?.[k], y = b.team?.[k]; if (x !== undefined && y !== undefined && JSON.stringify(x) !== JSON.stringify(y)) out.push(`${TEAM_LABEL[k]} ${v(x)} → ${v(y)}`); }
  return out;
}
const inBox = (x, y) => x > 88.5 && Math.abs(y - 34) < 20.16;

function side() {
  return { goals: 0, xg: 0, xa: 0, shots: 0, shotsIn: 0, shotsOut: 0, onTarget: 0, passes: 0, passOk: 0, short: 0, mid: 0, long: 0,
    progPasses: 0, boxEntries: 0, crosses: 0, crossOk: 0, tackles: 0, tacklesWon: 0, interceptions: 0, aerials: 0, blocks: 0,
    dribbles: 0, dribblesOk: 0, highRegains: 0, possession: 0, zones: { six: [0, 0], boxC: [0, 0], boxW: [0, 0], out: [0, 0] } };
}

// 한 경기 → 요약. 우리 팀은 항상 team 0
export function matchDigest(log) {
  const T = [side(), side()], P = {};
  const poss = possession(log); T[0].possession = poss[0]; T[1].possession = poss[1];
  T[0].goals = log.score[0]; T[1].goals = log.score[1];
  const roster = log.roster;
  for (const r of roster) if (r.team === 0) P[r.id] = { id: r.id, name: r.name, pos: r.pos, apps: r.sub ? 0 : 1, subApps: r.sub ? 1 : 0, goals: 0, assists: 0, xg: 0, xa: 0, dribbles: 0, passOk: 0, passes: 0, tacklesWon: 0, aerials: 0, saves: 0, interceptions: 0 };
  const pl = idx => { const r = roster[idx]; return r && r.team === 0 ? P[r.id] : null; };
  const goalsFor = [0, 0, 0, 0, 0, 0], goalsAgainst = [0, 0, 0, 0, 0, 0];
  const ev = log.events;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i], s = T[e.team]; if (!s) continue;
    const p = e.p != null ? pl(e.p) : null;
    switch (e.type) {
      case 'shot': {
        s.shots++; s.xg += e.xg || 0; if (e.outcome === 'goal' || e.outcome === 'saved') s.onTarget++;
        const [x, y] = toLocal(log, e.team, e.t, e.x, e.y), z = x > 99.5 && Math.abs(y - 34) < 9.16 ? 'six' : inBox(x, y) ? (Math.abs(y - 34) < 9.16 ? 'boxC' : 'boxW') : 'out';
        if (z === 'out') s.shotsOut++; else s.shotsIn++;
        s.zones[z][0]++; if (e.outcome === 'goal') s.zones[z][1]++;
        if (p) p.xg += e.xg || 0;
        for (let k = i - 1; k >= 0 && k > i - 6; k--) { const v = ev[k]; if (v.type === 'pass') { if (v.ok && v.r === e.p && v.team === e.team) { s.xa += e.xg || 0; const q = pl(v.p); if (q) q.xa += e.xg || 0; } break; } }
        break;
      }
      case 'pass': {
        s.passes++; if (p) p.passes++;
        if (e.cross) { s.crosses++; if (e.ok) s.crossOk++; }
        if (e.x2 != null) {
          const d = Math.hypot(e.x2 - e.x, e.y2 - e.y); if (d < 15) s.short++; else if (d < 30) s.mid++; else s.long++;
          if (e.ok) { const [ax, ay] = toLocal(log, e.team, e.t, e.x, e.y), [bx, by] = toLocal(log, e.team, e.t, e.x2, e.y2); if (inBox(bx, by) && !inBox(ax, ay)) s.boxEntries++; if (bx - ax >= 10) s.progPasses++; }
        }
        if (e.ok) { s.passOk++; if (p) p.passOk++; }
        break;
      }
      case 'tackle': s.tackles++; if (e.ok) { s.tacklesWon++; if (p) p.tacklesWon++; } break;
      case 'intercept': s.interceptions++; if (p) p.interceptions++; break;
      case 'aerial': s.aerials++; if (p) p.aerials++; break;
      case 'block': s.blocks++; break;
      case 'save': if (p) p.saves++; break;
      case 'dribbleResult': s.dribbles++; if (e.ok) { s.dribblesOk++; if (p) p.dribbles++; } break;
      case 'goal': {
        const b = Math.min(5, Math.floor((e.c || 0) / 60 / 15));
        if (e.team === 0) goalsFor[b]++; else goalsAgainst[b]++;
        if (!e.own && p) p.goals++; if (e.a >= 0) { const q = pl(e.a); if (q && e.team === 0) q.assists++; }
        break;
      }
    }
    if ((e.type === 'intercept' || e.type === 'recover' || (e.type === 'tackle' && e.ok)) && e.x != null) { const [x] = toLocal(log, e.team, e.t, e.x, e.y); if (x > 52.5) s.highRegains++; }
  }
  for (const s of T) { s.xg = +s.xg.toFixed(2); s.xa = +s.xa.toFixed(2); }
  for (const p of Object.values(P)) { p.xg = +p.xg.toFixed(2); p.xa = +p.xa.toFixed(2); }
  // 패스 네트워크(선수 id 기준) — 전술별로 합쳐 보기 위해 저장
  const net = passNetwork(log, 0, 1), idOf = idx => roster[idx]?.id;
  const network = { nodes: net.nodes.filter(n => n.n).map(n => ({ id: idOf(n.idx), name: n.name, number: n.number, pos: n.pos, x: +n.x.toFixed(1), y: +n.y.toFixed(1), n: n.n })), links: net.links.map(l => ({ a: idOf(l.from), b: idOf(l.to), n: l.n })) };
  return { v: DIGEST_V, t: T, players: Object.values(P), goalsFor, goalsAgainst, network };
}

// 여러 경기 요약을 더함
export function aggregate(hist) {
  const games = hist.filter(h => h.dg && !h.dg.missing && h.dg.t?.[0]?.passes != null);   // 세부 기록이 있는 경기
  const res = { n: hist.length, ns: games.length, w: 0, d: 0, l: 0, gf: 0, ga: 0, us: side(), them: side(), goalsFor: [0, 0, 0, 0, 0, 0], goalsAgainst: [0, 0, 0, 0, 0, 0], players: {} };
  const add = (a, b) => { for (const k in b) { if (k === 'zones') { for (const z in b.zones) { a.zones[z][0] += b.zones[z][0]; a.zones[z][1] += b.zones[z][1]; } } else if (typeof b[k] === 'number') a[k] = (a[k] || 0) + b[k]; } };
  for (const h of hist) { const [a, b] = h.score; if (a > b) res.w++; else if (a < b) res.l++; else res.d++; res.gf += a; res.ga += b; }
  for (const h of games) {
    add(res.us, h.dg.t[0]); add(res.them, h.dg.t[1]);
    h.dg.goalsFor.forEach((v, i) => res.goalsFor[i] += v); h.dg.goalsAgainst.forEach((v, i) => res.goalsAgainst[i] += v);
    for (const p of h.dg.players) { const q = res.players[p.id] ||= { id: p.id, name: p.name, pos: p.pos }; for (const k in p) if (typeof p[k] === 'number') q[k] = (q[k] || 0) + p[k]; q.name = p.name; }
  }
  return res;
}

// 경기당 평균 등 파생 지표
export function rates(agg) {
  const n = Math.max(1, agg.ns), u = agg.us, t = agg.them, nAll = Math.max(1, agg.n);
  const duels = u.tackles + u.interceptions + (u.aerials + t.aerials) + t.dribblesOk;
  return {
    gf: agg.gf / nAll, ga: agg.ga / nAll, xg: u.xg / n, xga: t.xg / n, xa: u.xa / n,
    passAcc: u.passes ? u.passOk / u.passes : 0, possession: u.possession / n,
    // 수비 성공률: (태클 성공 + 가로채기 + 공중볼 경합 승) ÷ (태클 시도 + 가로채기 + 공중볼 경합 전체 + 상대 드리블 성공)
    defAcc: duels ? (u.tacklesWon + u.interceptions + u.aerials) / duels : 0,
    winRate: agg.n ? agg.w / agg.n : 0,
  };
}

// 우리 팀(team 0) 기준 기록이 있는 경기 로그에서 요약을 다시 만듦 — 옛 기록 소급용
export function needsDigest(h) { return !h.dg || h.dg.v !== DIGEST_V; }

// 네트워크 합산(전술별 기록)
export function mergeNetworks(list, minN = 3) {
  const nodes = {}, links = {};
  for (const net of list) {
    for (const n of net.nodes) { const m = nodes[n.id] ||= { id: n.id, name: n.name, number: n.number, pos: n.pos, x: 0, y: 0, n: 0 }; m.x += n.x * n.n; m.y += n.y * n.n; m.n += n.n; m.name = n.name; m.number = n.number; m.pos = n.pos; }
    for (const l of net.links) { const k = l.a < l.b ? `${l.a}|${l.b}` : `${l.b}|${l.a}`; const m = links[k] ||= { a: l.a, b: l.b, n: 0 }; m.n += l.n; }
  }
  const ns = Object.values(nodes).filter(n => n.n).map(n => ({ ...n, x: n.x / n.n, y: n.y / n.n }));
  const ids = new Set(ns.map(n => n.id));
  return { nodes: ns, links: Object.values(links).filter(l => l.n >= minN && ids.has(l.a) && ids.has(l.b)) };
}
