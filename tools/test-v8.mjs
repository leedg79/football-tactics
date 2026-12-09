import { makeTeam } from '../src/data/generator.js';
import { makeTactic, fillDuties } from '../src/tactics/resolve.js';
import { simulate } from '../src/engine/engine.js';
import { teamStats } from '../src/analysis/stats.js';
const mode=process.argv[2]||'mixed', seed=+(process.argv[3]||1);
const sides=[11,100].map((s,i)=>{const team=makeTeam({name:'Team '+i,short:'T'+i,seed:s,ovr:90,line:'bal'});const tactic=fillDuties(makeTactic(team,'4-3-3 원볼란치'));tactic.team.buildUp=mode;return {team,tactic};});
const log=simulate({home:sides[0],away:sides[1],seed,frames:true});
const stats=teamStats(log),groups={};
const important=log.events.filter(e=>["pass","shot","tackle","duel","throwIn","goalKick","kickoff","half","end"].includes(e.type));const gaps=important.slice(1).map((e,i)=>({seconds:(e.t-important[i].t)/10,from:important[i].type,to:e.type,t:important[i].t})).sort((a,b)=>b.seconds-a.seconds).slice(0,3);for(const r of log.roster){if(r.pos==='GK')continue;const k=/^D(?!M)|^WB/.test(r.pos)?'DF':/^ST|^AM[LR]/.test(r.pos)?'FW':'MF';const g=groups[k]??={n:0,attempt:0,ok:0,foul:0};g.n++;for(const e of log.events){if(e.type==='tackle'&&e.p===r.idx){g.attempt++;g.ok+=e.ok;g.foul+=e.foul;}}}
console.log(JSON.stringify({mode,seed,stats:stats.map(s=>({passes:s.passes,passOk:s.passOk,acc:s.passAcc,tackles:s.tackles,won:s.tacklesWon,fouls:s.fouls,goals:s.goals,shots:s.shots,distance:s.distance})),groups,score:log.score,gaps,ticks:log.ticks}));
