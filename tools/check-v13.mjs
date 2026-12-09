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
const half=l.halves[1].start;
const cross=e=>e.kickKind==='cross'||e.cross===1||['cutback','drive'].includes(e.delivery)||/^(cutback|drive|high|whip)/.test(e.pt||'');
const passRows=['all','finalThird','box','forward','lateral','back','short','medium','long','cross','nonCross'];
const teams=[0,1].map(t=>{const ev=l.events.filter(e=>e.team===t),shots=ev.filter(e=>e.type==='shot');const counts=Object.fromEntries(passRows.map(k=>[k,{n:0,ok:0}]));let missing=0,xa=0,assistedShots=0,prev=null;
for(const e of l.events){if(['half','kickoff','goal','throwIn','goalKick','corner','foul','offside','end','save','claim','smother'].includes(e.type))prev=null;
if(e.type==='pass'){prev=e.ok?e:null;}else if((e.type==='duel'&&e.ok)||(e.type==='tackle'&&e.ok)||e.type==='recover'||e.type==='clear'||e.type==='intercept')prev=null;
if(e.type==='shot'){if(e.team===t&&prev?.team===t&&prev.r===e.p&&prev.p!==e.p&&e.kind!=='penalty'&&e.kind!=='freeKick'){xa+=e.xg;assistedShots++;}prev=null;}}
for(const e of ev.filter(e=>e.type==='pass')){const isC=cross(e),dir=(t===0?1:-1)*((e.kickTick??e.t)<half?1:-1),X=x=>dir===1?x:105-x;const sx=X(e.originX??e.x),sy=e.originY??e.y,tx=e.targetX!=null?X(e.targetX):sx+e.intentProg,ty=e.targetY??sy+e.intentDy,rx=X(e.x2),ry=e.y2,dist=e.intentD,prog=tx-sx;const box=(x,y)=>x>=88.5&&x<=105&&Math.abs(y-34)<=20.16;const add=(k,ok=e.ok)=>{counts[k].n++;counts[k].ok+=+!!ok;};add('all');if(isC)add('cross');else add('nonCross');if(![tx,ty,dist,prog].every(Number.isFinite)){missing++;continue;}if(sx<70&&tx>=70)add('finalThird',e.ok&&rx>=70);if(!isC&&!box(sx,sy)&&box(tx,ty))add('box',e.ok&&box(rx,ry));add((sx<70&&tx>=70)||prog>3?'forward':prog< -3?'back':'lateral');add(dist<15?'short':dist<=30?'medium':'long');}
const tally=type=>ev.filter(e=>e.type===type),tack=tally('tackle'),drib=tally('dribbleResult'),duel=tally('duel');return {goals:l.score[t],shots:shots.length,xg:shots.reduce((a,e)=>a+e.xg,0),xa,assistedShots,counts,missing,drib:{n:drib.length,ok:drib.filter(e=>e.ok).length},tackle:{n:tack.length,ok:tack.filter(e=>e.ok).length,foul:tack.filter(e=>e.foul).length},intercepts:tally('intercept').length,duel:{n:duel.length,ok:duel.filter(e=>e.ok).length},aerial:tally('aerial').length,defenders:tack.filter(e=>/^D(?!M)|^WB/.test(l.roster[e.p].pos)).length,stamina:l.stamina.slice(t*11,t*11+11).reduce((a,b)=>a+b,0)/11};});
console.log(JSON.stringify({mode,seed,profile,ticks:l.ticks,score:l.score,teams}));
