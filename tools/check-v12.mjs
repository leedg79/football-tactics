import {makeTeam} from '../src/data/generator.js';
import {makeTactic,fillDuties} from '../src/tactics/resolve.js';
import {simulate} from '../src/engine/engine.js';
const mode=process.argv[2]||'mixed',seed=+(process.argv[3]||1),version=process.argv[4]||'11';
const sim=simulate;
const sides=[11,100].map((s,i)=>{const team=makeTeam({name:'T'+i,short:'T'+i,seed:s,ovr:90,line:'bal'});const t=makeTactic(team,i?'4-2-3-1':'4-3-3 원볼란치');t.roles=i?['GK:골키퍼','FB:풀백','CB:센터백','CB:센터백','FB:풀백','DM:딥라잉 플레이메이커','DM:디펜시브 MF','W:윙어','AM:엔간체','W:인사이드 포워드','ST:어드밴스드 포워드']:['GK:골키퍼','FB:풀백','CB:센터백','CB:센터백','FB:윙백','DM:딥라잉 플레이메이커','CM:메짤라','CM:박스투박스','W:윙어','ST:어드밴스드 포워드','W:인사이드 포워드'];if(!i)t.attackShape='3-2-5';t.team.buildUp=mode;return {team,tactic:fillDuties(t)};});
for(const side of sides)for(const p of side.team.players){p.attrs=Object.fromEntries(Object.entries(p.attrs).map(([k,v])=>[k,v*100/120]));p.attrScale=100;}
const profile=process.argv[4]||'normal';
if(profile==='elite')for(const side of sides){const p=side.team.players.find(p=>p.id===side.tactic.lineup[side.tactic.roles.findIndex(r=>r.startsWith('W:'))]);for(const k of ['dribbling','technique','decisions','flair','agility','acceleration','pace','composure'])p.attrs[k]=100;}
const eliteIds=sides.map(side=>side.tactic.roles.findIndex(r=>r.startsWith('W:')));
const l=sim({home:sides[0],away:sides[1],seed,frames:false});
const teams=[0,1].map(t=>{const p=l.events.filter(e=>e.type==='pass'&&e.team===t),tt=l.events.filter(e=>e.type==='tackle'&&e.team===t&&/^D(?!M)|^WB/.test(l.roster[e.p].pos));return {passes:p.length,completed:p.filter(e=>e.ok).length,forward:p.filter(e=>e.intentProg>3).length,back:p.filter(e=>e.intentProg< -3).length,tackles:tt.length,won:tt.filter(e=>e.ok).length,foul:tt.filter(e=>e.foul).length};});console.log(JSON.stringify({mode,seed,profile,eliteIndices:[eliteIds[0],11+eliteIds[1]],ticks:l.ticks,score:l.score,teams,roster:l.roster.map(({idx,team,pos,role})=>({idx,team,pos,role})),dribbles:l.events.filter(e=>e.type==='dribbleResult'),duels:l.events.filter(e=>e.type==='takeOnDuel'),intents:l.events.filter(e=>e.type==='dribbleIntent').length,aborts:l.events.filter(e=>e.type==='dribbleAbort').length,attempts:l.events.filter(e=>e.type==='dribbleAttempt').length,stamina:l.stamina}));
