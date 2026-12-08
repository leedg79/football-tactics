// 리그 모듈 (2단계) — 지금은 자리만 잡아 둠
// 계획: 팀 목록(teamColor 포함) → 일정 생성 → quickResult로 다른 경기 처리 → 순위표
// 팀·선수 에디터에서 teamColor와 능력치를 바꿀 수 있게 연결할 예정
export const LEAGUE_READY = false;

export function roundRobin(teamIds) {
  const ids = [...teamIds]; if (ids.length % 2) ids.push(null);
  const n = ids.length, rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const games = [];
    for (let i = 0; i < n / 2; i++) { const a = ids[i], b = ids[n - 1 - i]; if (a && b) games.push(r % 2 ? [b, a] : [a, b]); }
    rounds.push(games);
    ids.splice(1, 0, ids.pop());
  }
  return rounds;
}
