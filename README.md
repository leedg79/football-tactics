# 전술 축구 (football-tactics)

이적·계약 없이 전술에만 집중하는 축구 감독 게임. 가로 화면 기준.

## 실행
빌드 과정 없음. 정적 서버로 `index.html`을 열면 됨.

```
python3 -m http.server 8000   # → http://localhost:8000
```

## 구조 (아래 방향으로만 의존)
- `src/core` 시드 고정 난수·수학
- `src/data` 능력치(기본 0~100 + 추가 보너스), 역할 59종(역할별 세부 수치 시트), 포메이션, 팀 생성기(팀 오버롤 + 팀 컬러)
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

## V2 검증
엔진 V2 통합. 원본 3경기 및 V2 2경기 실행 성공. 동일 조건 비교는 첫 경기만 해당. 통계 개선은 미확정. 브라우저 UI 미검증.

## V3 — 행동 의도 중심 공격 움직임 실험판
- 기존 포메이션 기준점과 역할·팀 지시를 유지하고 공격 위치 선정 로직을 교체했다. 잔류 수비, 반대편 폭, 침투, 지원, 기본 공간 점유 순으로 행동 후보를 조율한다.
- 시야 및 기억 기반 상대 인식, 도달 시간, 패스 경로, 동료의 배정 위치, 기존 행동 유지 가중치를 사용한다. 전역 조율과 실제 위치 기반 안전 제약을 함께 사용하므로 완전한 개인 독립 AI는 아니다.
- 수신 예상 위치를 기준으로 패스 진행 중에도 지원을 준비한다. 침투 후보는 온사이드 대기 위치와 수신 목표를 분리한다. 기존 무작위 원투/로테이션/공격 위치 보정 경로는 비활성화했다.
- 수비 AI, 체력, 심판, 슈팅 구조는 V2 기반을 유지한다. UI 변경 없음.
- `node tools/movement-check.mjs 1` (또는 2): 같은 4-3-3 상대 조건의 공격 소유 프레임 표본을 측정. localSpacePct는 공 주변 격자의 최근접 선수 거리 기준 대리지표(도달 시간 기반 실측 pitch control 아님). safeOptions는 거리 5~18m, 수신자 주변 상대 2m 이상, 경로 상대 1.5m 이상 기준. restAdequatePct는 공 뒤 수적 조건의 근사치. sharpReversePct는 표본 이동벡터의 급반전 비율. 두 시드의 양 팀 합산 프레임 통계이며 실제 장면의 자연스러움이나 전술별 성능을 보장하지 않는다.
- 두 시드에서 공간 점유 대리지표와 잔류 수비 숫자는 개선됐으나 안전한 패스 선택지와 지원 방향 수는 감소. 급반전은 시드별 결과가 다르다. 지원 및 수신 연계, 전술별 테스트, 브라우저 리플레이 확인이 후속 과제다.

## V4 — 전달 판단과 실행 분리
- 일반 패스 판단에서 수신자 퍼스트터치/경합 성공률을 제거. 전달 가능성, 조건부 공간 우위와 공간 가치, 실패 비용, 팀 지시를 비교한다. 기존 `pred` 필드는 이제 전달 추정값이며 패스 성공률과 직접 비교할 수 없다.
- 침착성 S자 보정, 중거리 슛/힘 기반 거리 한도(100/100=70m), 창의성 기반 공간 후보, 드리블 경합 및 기술 수행 보정.
- 상대 후방 잔류 숫자에 따라 역습 자원 최대 3명 유지. 공격 잔류 수비는 V3 유지.
- 기존 UI, 심판, 체력 및 슈팅 결과 선결정 구조 유지. 크로스와 GK 배급은 별도 기존 판단 구조를 사용한다. 감독 역량 별도 스탯 및 모든 행동에 대한 완전한 인지 모델은 미구현.
- 최종 헤드리스 2경기 통과: 패스 성공률 54–61%, 득점 4:4 및 2:4. 동일 시드 공간 측정에서 V3보다 안전한 지원 선택지 감소(1.12→0.69), 급반전 감소(0.156%→0.063%). 밸런스 개선이 완료된 버전은 아님. 브라우저 미검증. tools/test-v4.txt 및 tools/movement-v4-seed1.json 참고.

## V5 — 움직임·행동 시간·패스 강도 개선
- 주력 0~120에 대한 최고속도 15~36km/h 선형 변환. 초기화와 경기 중 전술 변경에 동일 적용.
- 땅볼 킥 속도 상한 65km/h, 거리별 초기속도와 낮은 강도의 후방 재전개, 공중 패스 수평속도 조정. 지면 감속 1.65m/s² + 속도 비례 항으로 수정, 도달시간 및 정지거리 계산에 동일 모델 적용. 공중 킥의 합성 초기속도는 별도이며 65km/h 상한은 땅볼에만 적용한다.
- 수신 이후 판단 지연: 0.8~6초 범위, 기술적 빠른 처리 0.5초, 압박 긴급처리 예외. 판단력·예측력·침착성·역할·위치·템포에 따른 차등 적용. 판단 중 근거리 공간을 선택하여 키핑 이동. 목표 도달 후 새 위치 탐색.
- 자기 진영 수비수의 인지된 위험 패스 후보 제외(전달 추정 79% 미만, 차단/공간 위협 등), 안전한 재전개 가치 가산, 위험 드리블 억제. 실제 인지 오류·실행 실패·탈취는 여전히 가능. 이 기준은 초기 실험값이다.
- 드리블/기술이 좋고 판단력/시야가 낮은 선수에게 드리블 효용 가산. 별도 선수 선호 설정은 추가하지 않았다.
- 패스 이벤트에 의도 거리/방향/킥 초기속도/킥 시각 기록. 기존 이벤트 거리와 구분. `decisionStats`는 실제 선택 횟수로, 드리블 성공 횟수가 아니다.
- 검증: `node tools/pass-check-v5.mjs 2 1` (최종 결과 `tools/test-v5-final.txt`). 동일 조건 두 경기 결과 각각 2:2. 팀별 평균 패스 302/501.5, 팀별 평균 성공률 70.5/74.0%, 크로스 제외 합산 1,564회·74.4%. 의도거리 평균 17.0m. 실제 땅볼 킥 평균 23.9km/h, 최대 43.7km/h. 기존 V4 `tools/test-v4.txt` 대비 패스 및 이동거리 감소, 태클 증가. 최종 패스 이벤트 중 의도 기록 누락 없음(2경기 표본). 전체 src JS 문법 검사 통과. 초기 테스트 `test-v5.txt`는 최종 수정 전 결과로 구분.
- 미검증: 브라우저 리플레이 자연스러움, 공간 지배/지원 각도, 전술별 효과, 볼호그 성향의 능력치 통제 실험, 다수 경기 밸런스. 드리블 선택 빈도와 태클 증가, 양 팀 패스 격차는 추가 분석 대상. UI/체력/심판/슈팅 시스템의 근본 구조는 유지했다.

## V6 — 슬라이딩 태클과 일반 경합 분리
- 슬라이딩 태클만 tackle 이벤트로 집계, 일반 경합은 duel 이벤트. 태클 성공은 합법적인 공 접촉이며 소유권 확보와는 다르다.
- 현재 위치에 대한 2D 접촉 반경 및 직선 경로 근사로 공/선수 접촉 순서 판정. 선수 먼저 접촉하면 파울, 공 먼저라도 강한 후속 충돌이면 파울. 실제 연속 충돌 물리 및 카드 판정은 아직 구현하지 않았다.
- 포지션/전술/위험 상황에 따른 시도 성향, 선수 우선 충돌 예상시 시도 억제, 시도 간 회복 시간 적용. 일반 경합은 별도 확률 모델 유지.
- 두 경기 검증: tools/test-v6-final.txt (node tools/tackle-check.mjs 2 1). 슬라이딩 34회/경기, 파울 21회/경기. 파울 비중 및 포지션별 빈도 추가 보정 필요. 스탠딩 태클은 별도 이벤트 미구현, 브라우저 미검증.

## V7 — 핵심 영역 및 압박 분담, 태클 판단 실험
- 공격 상위 줄의 전술 배정 위치를 핵심 영역으로 사용. 빈 담당 영역 이탈 비용, 다른 담당 선수 도달 가능성, 오프더볼·판단력·예측력·팀워크·적극성에 따른 후보 점수 및 인접 공간 탐색을 추가했다. 명시 공격 포메이션의 채널 메타데이터 및 역할별 배정 비용을 개선했다. 모든 포지션의 독립 인지 모델은 아직 아니다.
- 2차 압박자는 공 소유자에게 중복 접근하는 대신 상대 패스 경로를 차단하도록 변경.
- 태클 예상 성공 기준: 박스 95%, 자기 1/3 85%, 중원 70%, 상대 1/3 50%. 추격 및 커버 여부 평가와 전술적 파울 예외. 카드 이벤트는 잠정 판정 기록뿐이며 UI/실제 퇴장 및 누적 경고는 미구현.
- 기본 자동 전술 2경기(headless) 결과 tools/test-v7-final.txt: 경기당 패스 781회, 슈팅 46회, 태클 0.5회, 파울 0회. 태클 기준 적용 후 시도가 지나치게 억제되어 성공률 검증 불가. 기본 자동 전술 시드1 공간 지표 tools/movement-v7-seed1.json: 근사 공간점유 52.17%, 안전 패스 후보 0.805, 후방 숫자 충족 99.95%, 급반전 0.068%. V6 동일 조건 파일 포함. 실제 플레이 개선은 확정할 수 없음.
- 명시 3-2-5/3-3-4 역할 배정은 tools/shape-v7.txt에 별도 정적 검증. 명시 포메이션에서 실제 경기 중 채널 점유율, 카드/퇴장, 브라우저는 추가 검증 필요.

## V8 — 슬라이딩 태클 의사결정 및 패스 빈도 보정 (실험판)
- 상대 공격 방향, 위치, 전진 속도, 위협도, 추격·커버·몸싸움 가능성과 예상 볼 접촉 순서를 비교한다. 95/85/70/50% 지역별 기준에 용기·적극성·판단력·침착성 및 포지션 성향 보정을 적용한다. 기존 중복 확률 제한은 제거했다. 태클 방향 후보를 비교하고 공격자의 기술·드리블·민첩성·창의성·판단력에 따른 예상 밖 볼 위치 변화와 접촉 순서로 실제 결과를 계산한다. 카드 판정은 여전히 잠정 이벤트만 기록한다.
- 정상 태클 성공 통계(ok)는 볼을 먼저 접촉하고 파울 없이 루즈볼을 발생시킨 경우다. 소유권 획득을 요구하지 않는다. 이후 공격 시퀀스가 실제 종료되었는지, 아웃/회수/재공격이 발생했는지는 별도 추적하지 않는다. 연속 충돌 및 완전한 인지·행동 효용 모델은 미구현이다. 지역별 기준의 성향/포지션 보정은 실험 계수다.
- 패스: 짧은 거리 및 안전한 도착점 선호, 지상 패스 속도·정확도 및 수신 반경 보정, 패스 전 볼 유지 시간 보정. 중간 3.7배/짧은 2.65배의 수신 후 처리시간 계수는 임시 보정으로 과도한 보유 시간이 발생할 수 있다. 기존 1~3초 판단시간과의 정합성 검증 필요.
- 스로인 등 재개 때 후보 패스가 없는 경우 홀드가 반복되는 결함을 보완했다. 시드3 짧은 패스에서 확인된 약 44분 정체는 수정 후 재현되지 않았다.
- 재현: node tools/test-v8.mjs mixed 1 (또는 short, 시드 1/2/3). 각 전술 양 팀 동일 기본 지시에서 buildUp만 변경. 팀 생성 seed 11/100, OVR 90, 4-3-3 원볼란치. 결과 tools/v8-mixed-{1,2,3}.json, tools/v8-short-{1,2,3}.json. 중간 243.5회/73.92%, 짧은 302.33회/72.93%. 성공률은 성공패스 합계/패스 합계. 6경기 수비수(48 선수경기) 218시도/150성공/37파울. 수비수 4.54/3.13/0.77회. 미드필더 80/61/17(36 선수경기), 공격수 24/17/7(36 선수경기).
- 성향 테스트: node tools/test-v8-profiles.mjs mixed 1 HH (또는 LH, LL, HL). 양 팀 수비수 판단력/적극성·용기만 100 또는 40으로 변경. 결과 tools/v8-profile-*.json. HH 35/22/9, LH 46/27/9, LL 33/26/2, HL 21/17/2 (각 8명). LL 성공률이 예상보다 높고 HH 성공률이 낮아 성향 모델은 추가 개선 필요. 한 시드 비교이므로 일반화 불가.
- 브라우저 화면·실제 카드 누적 및 퇴장·구글 드라이브 저장 미검증/미완료. 중간 패스 횟수, 짧은 패스 성공률, 공격수 태클 성과 및 성향별 결과가 목표에 미달한다.

## V9 experimental engine
- Defensive anchor lateral shift reduced; two pressers maximum, distinct receiver coverage and spacing correction.
- Attack core lane priority strengthened, conditional playmaker pass preference (not forced).
- Dribble-action ordinary duel uses attacker/defender composite attributes; slide geometry still separate. Defender slide threshold increased, ordinary foul yellow probability 50% (higher for reckless/emergency). Full unified dribble-to-slide counterfactual and dismissals not implemented.
- `node tools/check-v9.mjs mixed 1` / `short 1` reproduces V9 test. Optional fourth CLI argument `8` requires sibling v8 directory. JSON files contain 2 seeds each for both versions and both pass settings. Metrics are positional proxies (distance-based, not arrival-time); role through is successful pass involvement, not consecutive relay. UI unchanged. V9 not a validated replacement for V8: defensive lane coverage improved, attack support and completion worsened.

## V12 engine validation (2026-12-09)
- UI unchanged. Relative opponent-based take-on intent, one actual contest per target, geometric completion (within 60 degrees of initial intended direction, opponent passed, ball retained). Non-contact cancelled intentions and pressure escapes are not counted as take-on attempts. Normal defense precedes optional sliding tackle; subsequent defenders remain active.
- `tools/check-v12.mjs mixed 1 normal` runs a full match; `short` is short passing, `elite` boosts the first winger of each side to 100 for the listed dribbling-related attributes. `tools/run-v12.sh` resumes a 40-match test matrix; 20 matches have actually been completed (seeds 1–5 for each tactic/profile). `tools/v12-results/` contains those raw results and `tools/v12-summary.json` aggregates them. `tools/v12-engine.patch` compares against V11.
- Normal take-ons: 70/112 (62.5%); boosted wingers: 104/128 (81.25%). Normal profile team averages: mixed 201.5 passes, 78.3% completion, 25.4% forward; short 260.7, 80.5%, 37.4% forward. Normal take-on success is slightly above the 45–60% target; short pass volume and defender tackle frequency/success remain below target. No browser replay or UI validation performed.


## V14 — UI 및 100점 체계 통합
- V13 `src/engine/engine.js` 및 `params.js` 원본 유지. 득점 및 찬스 창출 밸런스는 후속 과제.
- 기존 844×390 논리 화면, 메뉴와 주요 배치 유지. 흑연/슬레이트/저채도 청록 계열, 얕은 테두리, 절제된 강조색으로 변경.
- 새 선수·상대 팀 기본 능력치 0~100. 기존 120점 저장은 100/120로 환산하고 정수 반올림. 기본 팀 목표 90/120 → 75/100. 같은 브라우저 및 동일한 사이트 주소에서 기존 저장을 읽을 때 자동 변환. 다른 주소의 브라우저 저장은 자동 이동하지 않음.
- 프로필 능력치 수정 시 `100+5`처럼 입력하면 기본값과 보너스를 분리해 엔진에 전달. 숫자만 100 초과 입력하면 초과분은 보너스로 저장. 포지션 숙련도(1~20), 전술 강도 등 기존 별도 척도는 유지.
- `node tools/check-v14.mjs`: 100점 선수 생성, 변환, 보너스 입력/복원, 주요 6개 화면 HTML 렌더링, 프레임 포함 90분 경기 1회 검사 통과. `tools/test-v14.txt` 참고.
- Chromium 실제 페이지 탐색은 ERR_BLOCKED_BY_ADMINISTRATOR로 실패하여 시각적 레이아웃, 클릭/터치 통합, 실제 브라우저 저장 및 리플레이 재생은 미검증. 과거 통계는 각 버전의 결과이며 V14 재검증 결과가 아님.
- V13 검증 기록은 `tools/v13-results`, `tools/v13-summary.json` 및 `tools/check-v13.mjs` 참조. 과거 버전 도구는 해당 버전 소스에서 실행하는 것을 권장.

## V15 UI refresh
FM27-inspired muted violet/navy theme; existing layout and controls retained. Engine unchanged byte-for-byte from V14. Six screen render functions and JS syntax checked. Static preview screenshots only; live browser navigation blocked by ERR_BLOCKED_BY_ADMINISTRATOR.

## V16 UI
Three-column tactics workspace, phase switching on the main pitch, compact lineup and player detail, live match statistics. V15 engine unchanged. JS syntax and six screen render smoke test passed; interactive browser verification not performed.
