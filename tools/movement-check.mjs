import { makeTeam } from '../src/data/generator.js';
import { aiTactic } from '../src/ai/manager.js';
import { makeTactic, fillDuties } from '../src/tactics/resolve.js';
import { simulate } from '../src/engine/engine.js';
const seed=+(process.argv[2]||1);
const home=makeTeam({name:'우리 팀',short:'OUR',seed:11,ovr:90,line:'bal'});home.tactic=fillDuties(makeTactic(home,'4-3-3 원볼란치'));
const away=makeTeam({name:'상대',short:'OPP',seed:100,ovr:90,line:'att',style:'none',foreignRate:0.5});away.tactic=aiTactic(away,5);
const log=simulate({home:{team:home,tactic:home.tactic},away:{team:away,tactic:away.tactic},seed,frames:true});
const f=log.frames,S=log.frameStride,dt=log.frameEvery/10;let n=0,control=0,support=0,angle=0,rest=0,spread=0,turn=0,move=0;
const xy=(k,i)=>[f[k*S+2*i]/10,f[k*S+2*i+1]/10];
const d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
for(let k=5;k<log.nFrames;k+=5){const own=f[k*S+47];if(own<0||own>=22||log.roster[own].pos==='GK')continue;const ti=log.roster[own].team,dir=(ti===0?1:-1)*(k*log.frameEvery<log.halves[1].start?1:-1),b=xy(k,own),X=dir>0?b[0]:105-b[0];if(X<45)continue;
 const allies=log.roster.filter(r=>r.team===ti&&r.pos!=='GK'&&r.idx!==own).map(r=>r.idx),ops=log.roster.filter(r=>r.team!==ti&&r.pos!=='GK').map(r=>r.idx),ap=allies.map(i=>xy(k,i)),op=ops.map(i=>xy(k,i));
 n++;let win=0,grid=0;for(let x=Math.max(5,X-15);x<=Math.min(100,X+30);x+=5)for(let y=5;y<68;y+=5){const p=[dir>0?x:105-x,y];const da=Math.min(d(p,b),...ap.map(q=>d(q,p))),db=Math.min(...op.map(q=>d(q,p)));win+=da<db?1:0;grid++;}control+=win/grid;
 const safe=ap.filter(p=>{const l=d(p,b);if(l<5||l>18||Math.min(...op.map(q=>d(q,p)))<2)return false;const dx=p[0]-b[0],dy=p[1]-b[1];return op.every(q=>{const t=((q[0]-b[0])*dx+(q[1]-b[1])*dy)/(l*l);return t<0.12||t>0.9||Math.hypot(q[0]-b[0]-t*dx,q[1]-b[1]-t*dy)>1.5;});});support+=safe.length;const bins=new Set(safe.map(p=>Math.floor((Math.atan2(p[1]-b[1],p[0]-b[0])+Math.PI)/(Math.PI/3))));angle+=bins.size;
 const behind=p=>dir*(p[0]-b[0]) < -5;rest+=ap.filter(behind).length>=Math.min(4,Math.max(2,op.filter(p=>dir*(p[0]-b[0]) < -15).length+1))?1:0;spread+=Math.max(...ap.map(p=>p[1]),b[1])-Math.min(...ap.map(p=>p[1]),b[1]);
 for(const i of allies){const p=xy(k,i),q=xy(k-2,i),r=xy(k-4,i);const u=[p[0]-q[0],p[1]-q[1]],v=[q[0]-r[0],q[1]-r[1]],a=Math.hypot(...u),c=Math.hypot(...v);if(a<0.5||c<0.5||a>5||c>5)continue;move++;if((u[0]*v[0]+u[1]*v[1])/(a*c)<-0.3)turn++;}
}
console.log(JSON.stringify({version:log.v,seed,score:log.score,samples:n,localSpacePct:100*control/n,safeOptions:support/n,supportDirections:angle/n,restAdequatePct:100*rest/n,widthM:spread/n,sharpReversePct:100*turn/Math.max(1,move),offsides:log.events.filter(e=>e.type==='offside').length},null,2));
