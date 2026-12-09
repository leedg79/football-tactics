import fs from 'node:fs';
import {app,buildOpp} from '../src/app.js';
import {makeTeam} from '../src/data/generator.js';
import {makeTactic,fillDuties} from '../src/tactics/resolve.js';
import {I,EMBLEM} from '../src/ui/dom.js';
import * as T from '../src/ui/screens/tactics.js';
import * as P from '../src/ui/screens/profile.js';
import * as H from '../src/ui/screens/home.js';
import * as S from '../src/ui/screens/squad.js';
import * as M from '../src/ui/screens/match.js';
import * as R from '../src/ui/screens/records.js';
const our=makeTeam({name:'우리 팀',short:'OUR',seed:11,ovr:75});const t=fillDuties(makeTactic(our,'4-3-3 원볼란치'));our.tactics={A:{...t,name:'A 기본'},B:{...t,name:'B 리드 시'},C:{...t,name:'C 추격 시'}};our.active='A';const oppCfg={name:'상대 팀',ovr:75,line:'bal',style:'none',seed:100,foreignRate:.4,mirror:false};app.state={v:1,attrScale:100,our,oppCfg,opp:buildOpp(our,oppCfg),history:[]};app.ui.profile=our.players.find(p=>p.pos!=='GK').id;
const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
for(const [name,screen] of Object.entries({tactics:T,profile:P,home:H,squad:S,match:M,records:R})){
 const active=name==='profile'?'squad':name; const rail=`<nav class="rail"><div class="emb">${EMBLEM}</div>${[['home','홈',I.home],['squad','선수단',I.squad],['tactics','전술',I.tac],['match','경기',I.match],['records','기록',I.data]].map(([k,l,i])=>`<button class="${k===active?'on':''}">${i}<span>${l}</span></button>`).join('')}</nav>`;
 const html=screen.render(app);if(html.length<100||html.includes('NaN'))throw Error(name);console.log(name,html.length);
 if(['tactics','profile'].includes(name))fs.writeFileSync(`/tmp/v15-${name}.html`,`<!doctype html><html lang="ko"><meta charset="utf-8"><style>${css}</style><div id="stage">${rail}<div class="main">${html}</div></div></html>`);
}
