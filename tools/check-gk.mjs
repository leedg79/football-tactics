import {makeTeam} from '../src/data/generator.js';
import {makeTactic,fillDuties} from '../src/tactics/resolve.js';
import {simulate} from '../src/engine/engine.js';
const mode=process.argv[2]||'mixed',seed=+(process.argv[3]||1),version=process.argv[4]||'11';
const sim=simulate;
const sides=[11,100].map((s,i)=>{const team=makeTeam({name:'T'+i,short:'T'+i,seed:s,ovr:90,attrScale:120,line:'bal'});const t=makeTactic(team,i?'4-2-3-1':'4-3-3 원볼란치');t.roles=i?['GK:골키퍼','FB:풀백','CB:센터백','CB:센터백','FB:풀백','DM:딥라잉 플레이메이커','DM:디펜시브 MF','W:윙어','AM:엔간체','W:인사이드 포워드','ST:어드밴스드 포워드']:['GK:골키퍼','FB:풀백','CB:센터백','CB:센터백','FB:윙백','DM:딥라잉 플레이메이커','CM:메짤라','CM:박스투박스','W:윙어','ST:어드밴스드 포워드','W:인사이드 포워드'];if(!i)t.attackShape='3-2-5';t.team.buildUp=mode;return {team,tactic:fillDuties(t)};});
for(const side of sides)for(const p of side.team.players){p.attrs=Object.fromEntries(Object.entries(p.attrs).map(([k,v])=>[k,v*100/120]));p.attrScale=100;}
const profile=process.argv[4]||'normal';
if(profile==='elite')for(const side of sides){const p=side.team.players.find(p=>p.id===side.tactic.lineup[side.tactic.roles.findIndex(r=>r.startsWith('W:'))]);for(const k of ['dribbling','technique','decisions','flair','agility','acceleration','pace','composure'])p.attrs[k]=100;}
const eliteIds=sides.map(side=>side.tactic.roles.findIndex(r=>r.startsWith('W:')));
const l=sim({home:sides[0],away:sides[1],seed,frames:false});
const teams=[0,1].map(t=>{const ev=l.events.filter(e=>e.team===t),opp=l.events.filter(e=>e.team===1-t),n=(a,k)=>a.filter(e=>e.type===k).length;return {goals:l.score[1-t],saves:n(ev,'save'),claims:n(ev,'claim'),smothers:n(ev,'smother'),shotsAgainst:n(opp,'shot'),xga:opp.filter(e=>e.type==='shot').reduce((a,e)=>a+e.xg,0),intendedOn:opp.filter(e=>e.type==='shot'&&['goal','saved'].includes(e.outcome)).length,ownGoals:opp.filter(e=>e.type==='goal'&&e.own).length};});console.log(JSON.stringify({mode,seed,score:l.score,teams}));