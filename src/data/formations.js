// 포메이션 — 좌표는 "우리 골대 = x 0, 상대 골대 = x 105", y는 왼쪽 터치라인 0 ~ 오른쪽 68
// 기본 좌표는 미드 블록에서의 기준 위치

export const PITCH = { L: 105, W: 68 };

export const POS_XY = {
  GK: [5, 34],
  DL: [24, 8], DCL: [22, 25], DC: [21, 34], DCR: [22, 43], DR: [24, 60],
  WBL: [34, 6], WBR: [34, 62],
  DML: [35, 26], DMC: [35, 34], DMR: [35, 42],
  ML: [50, 8], MCL: [47, 24], MC: [47, 34], MCR: [47, 44], MR: [50, 60],
  AML: [64, 9], AMCL: [61, 26], AMC: [61, 34], AMCR: [61, 42], AMR: [64, 59],
  STCL: [73, 28], STC: [75, 34], STCR: [73, 40],
};

// 스리백일 때 좌우 CB는 더 넓게
const BACK3 = { DCL: [22, 20], DC: [20, 34], DCR: [22, 48] };

const F = (name, group, positions) => ({ name, group, positions });
export const FORMATIONS = [
  F('4-4-2', 4, ['GK','DL','DCL','DCR','DR','ML','MCL','MCR','MR','STCL','STCR']),
  F('4-4-2 다이아', 4, ['GK','DL','DCL','DCR','DR','DMC','MCL','MCR','AMC','STCL','STCR']),
  F('4-3-3 원볼란치', 4, ['GK','DL','DCL','DCR','DR','DMC','MCL','MCR','AML','STC','AMR']),
  F('4-3-3 더블', 4, ['GK','DL','DCL','DCR','DR','DML','DMR','MC','AML','STC','AMR']),
  F('4-2-3-1', 4, ['GK','DL','DCL','DCR','DR','DML','DMR','AML','AMC','AMR','STC']),
  F('4-1-4-1', 4, ['GK','DL','DCL','DCR','DR','DMC','ML','MCL','MCR','MR','STC']),
  F('4-3-1-2', 4, ['GK','DL','DCL','DCR','DR','MCL','MC','MCR','AMC','STCL','STCR']),
  F('4-2-2-2', 4, ['GK','DL','DCL','DCR','DR','DML','DMR','AMCL','AMCR','STCL','STCR']),
  F('4-5-1', 4, ['GK','DL','DCL','DCR','DR','ML','MCL','MC','MCR','MR','STC']),
  F('3-5-2', 3, ['GK','DCL','DC','DCR','WBL','DMC','MCL','MCR','WBR','STCL','STCR']),
  F('3-4-3', 3, ['GK','DCL','DC','DCR','WBL','MCL','MCR','WBR','AML','STC','AMR']),
  F('3-4-2-1', 3, ['GK','DCL','DC','DCR','WBL','MCL','MCR','WBR','AMCL','AMCR','STC']),
  F('3-4-1-2', 3, ['GK','DCL','DC','DCR','WBL','MCL','MCR','WBR','AMC','STCL','STCR']),
  F('5-3-2', 5, ['GK','WBL','DCL','DC','DCR','WBR','MCL','MC','MCR','STCL','STCR']),
  F('5-4-1', 5, ['GK','WBL','DCL','DC','DCR','WBR','ML','MCL','MCR','MR','STC']),
  F('5-2-3', 5, ['GK','WBL','DCL','DC','DCR','WBR','MCL','MCR','AML','STC','AMR']),
];
export const FORMATION_BY_NAME = Object.fromEntries(FORMATIONS.map(f => [f.name, f]));

export function slotsOf(formName) {
  const f = FORMATION_BY_NAME[formName] || FORMATIONS[2];
  const back3 = f.positions.includes('DC');
  return f.positions.map(pos => {
    const [x, y] = (back3 && BACK3[pos]) || POS_XY[pos];
    // 5백의 윙백은 수비 라인 근처에 둠
    const wb5 = f.group === 5 && (pos === 'WBL' || pos === 'WBR');
    return { pos, x: wb5 ? 27 : x, y };
  });
}

// 국면 포메이션 — 뒤에서부터 줄별 인원수 (GK 제외)
export const ATTACK_SHAPES = {
  '3-2-5': [3, 2, 5], '2-3-5': [2, 3, 5], '3-1-6': [3, 1, 6], '2-3-2-3': [2, 3, 2, 3],
  '3-2-2-3 박스': [3, 2, 2, 3], '3-3-4': [3, 3, 4], '4-2-4': [4, 2, 4], '2-2-6': [2, 2, 6],
};
export const DEFEND_SHAPES = {
  '4-4-2': [4, 4, 2], '4-4-1-1': [4, 4, 1, 1], '4-5-1': [4, 5, 1], '4-1-4-1': [4, 1, 4, 1], '4-3-3': [4, 3, 3],
  '5-4-1': [5, 4, 1], '5-3-2': [5, 3, 2], '5-2-3': [5, 2, 3], '3-4-3': [3, 4, 3],
};

// 줄 인원수로 좌표 만들기. 공격 시는 넓고 길게, 수비 시는 좁고 짧게
export function shapePoints(rows, mode) {
  const n = rows.length;
  const x0 = mode === 'att' ? 50 : 20, x1 = mode === 'att' ? 81 : 56;   // 공격 시 = 상대 진영 공략 형태(공 75m 기준)
  const pts = [];
  rows.forEach((cnt, r) => {
    const x = n === 1 ? (x0 + x1) / 2 : x0 + (x1 - x0) * r / (n - 1);
    const span = mode === 'att' ? (cnt >= 5 ? 54 : cnt === 4 ? 48 : cnt === 3 ? 34 : cnt === 2 ? 20 : 0)
                                : (cnt >= 5 ? 50 : cnt === 4 ? 40 : cnt === 3 ? 26 : cnt === 2 ? 16 : 0);
    for (let i = 0; i < cnt; i++) {
      const y = cnt === 1 ? 34 : 34 - span / 2 + span * i / (cnt - 1);
      pts.push({ x, y });
    }
  });
  return pts;
}

// 헝가리안 배정 (n×n 비용 행렬 → 행별 열 인덱스)
export function hungarian(cost) {
  const n = cost.length, INF = 1e18;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0), p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Array(n + 1).fill(INF), used = new Array(n + 1).fill(false);
    do {
      used[j0] = true; const i0 = p[j0]; let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) if (!used[j]) {
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const res = new Array(n);
  for (let j = 1; j <= n; j++) res[p[j] - 1] = j - 1;
  return res;
}

// 포지션 코드 → 위치 그룹 (숙련도용)
export const POS_GROUPS = ['GK','DC','DL','DR','WBL','WBR','DM','MC','ML','MR','AMC','AML','AMR','ST'];
export function posGroup(pos) {
  if (pos === 'GK') return 'GK';
  if (/^DC/.test(pos)) return 'DC';
  if (pos === 'DL' || pos === 'DR' || pos === 'WBL' || pos === 'WBR' || pos === 'ML' || pos === 'MR' || pos === 'AML' || pos === 'AMR') return pos;
  if (/^DM/.test(pos)) return 'DM';
  if (/^MC/.test(pos)) return 'MC';
  if (/^AMC/.test(pos)) return 'AMC';
  return 'ST';
}
// 숙련도 미니 피치 표시 위치 [x(길이), y(폭)]
export const GROUP_XY = { GK:[5,34], DC:[22,34], DL:[24,8], DR:[24,60], WBL:[36,6], WBR:[36,62], DM:[36,34], MC:[50,34], ML:[52,8], MR:[52,60], AMC:[64,34], AML:[68,9], AMR:[68,59], ST:[80,34] };
