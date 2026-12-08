# 전술 축구 (football-tactics)

이적·계약 없이 전술에만 집중하는 축구 감독 게임. 가로 화면 기준.

## 실행
빌드 과정 없음. 정적 서버로 `index.html`을 열면 됨.

```
python3 -m http.server 8000   # → http://localhost:8000
```

## 구조 (아래 방향으로만 의존)
- `src/core` 시드 고정 난수·수학
- `src/data` 능력치(1~120), 역할 59종(역할별 세부 수치 시트), 포메이션, 팀 생성기(팀 오버롤 + 팀 컬러)
- `src/tactics` 전술 해석: 역할 → 성향 → 세부 조정 → 프리롤 → 팀 지시, 국면 포메이션·불일치 비용
- `src/ai` AI 감독: 팀 컬러와 선수 구성으로 포메이션·역할·팀 지시 선택
- `src/engine` 10Hz 경기 엔진(순수 함수) + Web Worker
- `src/match` `playMatch(home, away, opts)` 진입점, 리그용 `quickResult`
- `src/analysis` 스탯·평점·히트맵·패스맵·전술 검증 (모두 MatchLog에서 계산)
- `src/replay` 캔버스 2D 중계·리플레이
- `src/save` localStorage(팀·전술) + IndexedDB(경기 기록·선수 사진)
- `src/league` 리그 모듈 자리 (2단계)
- `src/ui` 화면

## 엔진 점검
```
node tools/sim.mjs 20      # 20경기 평균 스탯
```

## 데이터 주의
FM 등 상용 게임 데이터는 저장소에 올리지 않음. 가져오기 기능이 생겨도 데이터는 브라우저 안에만 둠.
