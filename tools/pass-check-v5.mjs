// 헤드리스 경기 실행 — node tools/sim.mjs [경기 수] [시드]
import { makeTeam } from '../src/data/generator.js';
import { aiTactic } from '../src/ai/manager.js';
import { makeTactic, fillDuties } from '../src/tactics/resolve.js';
import { simulate } from '../src/engine/engine.js';
import { teamStats, toLocal } from '../src/analysis/stats.js';

const N = +(process.argv[2] || 5), S = +(process.argv[3] || 1);
const home = makeTeam({ name: '우리 팀', short: 'OUR', seed: 11, ovr: 90, line: 'bal' });
home.tactic = fillDuties(makeTactic(home, '4-3-3 원볼란치'));
const colors = [['att', 'none'], ['bal', 'possession'], ['def', 'counter'], ['att', 'press'], ['bal', 'physical']];
const agg = { g: [0, 0], sh: [0, 0], on: [0, 0], xg: [0, 0], pass: [0, 0], pacc: [0, 0], poss: [0, 0], tk: [0, 0], fouls: [0, 0], corners: [0, 0], offs: [0, 0], dist: [0, 0] };
const t0 = Date.now(); const bins={}; const intended={}, speeds={}; let totalIntent=0,totalEvents=0; function add(k,d,ok){const b=bins[k]??=[0,0,0,0];b[0]++;b[1]+=ok?1:0;b[2]+=d;b[3]+=ok?d:0;}
for (let i = 0; i < N; i++) {
  const [line, style] = colors[i % colors.length];
  const away = makeTeam({ name: `상대 ${i}`, short: 'OPP', seed: 100 + i, ovr: 90, line, style, foreignRate: 0.5 });
  away.tactic = aiTactic(away, 5 + i);
  const t1 = Date.now();
  const log = simulate({ home: { team: home, tactic: home.tactic }, away: { team: away, tactic: away.tactic }, seed: S + i, frames: true });
  const st = teamStats(log);
console.log('decisions',JSON.stringify(log.decisionStats));
for(const e of log.events){if(e.type==='pass'&&!e.cross){totalEvents++;if(Number.isFinite(e.intentD)){totalIntent++;const d=e.intentD,a=Math.atan2(Math.abs(e.intentDy),e.intentProg)*180/Math.PI;for(const k of ['all',a<45?'forward':a<=135?'side':'back',d<10?'0-10':d<20?'10-20':d<30?'20-30':'30+']){const b=intended[k]??=[0,0,0];b[0]++;b[1]+=e.ok?1:0;b[2]+=d;}const b=speeds[e.kickKind]??=[0,0,0];b[0]++;b[1]+=e.kickSpeed;b[2]=Math.max(b[2],e.kickSpeed);}}}
for(const e of log.events){if(e.type!=='pass'||e.cross)continue;const [x,y]=toLocal(log,e.team,e.t,e.x,e.y),[xx,yy]=toLocal(log,e.team,e.t,e.x2,e.y2);const d=Math.hypot(xx-x,yy-y);if(!Number.isFinite(d))continue;const a=Math.atan2(Math.abs(yy-y),xx-x)*180/Math.PI;for(const k of ['all',a<45?'forward':a<=135?'side':'back',d<10?'0-10':d<20?'10-20':d<30?'20-30':'30+',e.long?'long':'other'])add(k,d,e.ok);}

  console.log(`#${i} ${away.tactic.formation.padEnd(12)} ${line}/${style.padEnd(10)} ${log.score.join('-')}  슈팅 ${st[0].shots}(${st[0].onTarget})-${st[1].shots}(${st[1].onTarget})  xG ${st[0].xg.toFixed(2)}-${st[1].xg.toFixed(2)}  점유 ${st[0].possession}%  패스 ${st[0].passes}/${st[0].passAcc}%-${st[1].passes}/${st[1].passAcc}%  태클 ${st[0].tackles}-${st[1].tackles} 파울 ${st[0].fouls}-${st[1].fouls} 코너 ${st[0].corners}-${st[1].corners} 오프 ${st[0].offsides}-${st[1].offsides}  ${Date.now() - t1}ms frames ${log.nFrames}`);
  for (const k of [0, 1]) {
    agg.g[k] += log.score[k]; agg.sh[k] += st[k].shots; agg.on[k] += st[k].onTarget; agg.xg[k] += st[k].xg; agg.pass[k] += st[k].passes; agg.pacc[k] += st[k].passAcc;
    agg.poss[k] += st[k].possession; agg.tk[k] += st[k].tackles; agg.fouls[k] += st[k].fouls; agg.corners[k] += st[k].corners; agg.offs[k] += st[k].offsides; agg.dist[k] += st[k].distance;
  }
}
const avg = k => agg[k].map(v => (v / N).toFixed(1)).join(' / ');
console.log(`\n평균 (${N}경기, ${Date.now() - t0}ms) 골 ${avg('g')} | 슈팅 ${avg('sh')} | 유효 ${avg('on')} | xG ${avg('xg')} | 패스 ${avg('pass')} | 성공률 ${avg('pacc')} | 점유 ${avg('poss')} | 태클 ${avg('tk')} | 파울 ${avg('fouls')} | 코너 ${avg('corners')} | 오프사이드 ${avg('offs')} | 팀 이동거리 km ${avg('dist')}`);

for(const [k,b] of Object.entries(bins))console.log(k,b[0],(100*b[1]/b[0]).toFixed(1),(b[2]/b[0]).toFixed(1),(b[3]/b[1]).toFixed(1));
console.log("intent coverage",totalIntent,totalEvents);for(const [k,b] of Object.entries(intended))console.log("intent",k,b[0],(100*b[1]/b[0]).toFixed(1),(b[2]/b[0]).toFixed(1));for(const [k,b] of Object.entries(speeds))console.log("speed",k,b[0],(b[1]/b[0]).toFixed(1),b[2].toFixed(1));
