import assert from 'node:assert/strict';
import {makeTeam} from '../src/data/generator.js';
import {migratePlayer,effectiveAttr,playerOverall} from '../src/data/attributes.js';
import {makeTactic,fillDuties} from '../src/tactics/resolve.js';
import {simulate} from '../src/engine/engine.js';
import {app,buildOpp} from '../src/app.js';
import * as Home from '../src/ui/screens/home.js';
import * as Squad from '../src/ui/screens/squad.js';
import * as Profile from '../src/ui/screens/profile.js';
import * as Tactics from '../src/ui/screens/tactics.js';
import * as Match from '../src/ui/screens/match.js';
import * as Records from '../src/ui/screens/records.js';
const our=makeTeam({name:'우리 팀',short:'OUR',seed:11,ovr:75});
assert(our.players.every(p=>p.attrScale===100&&Object.values(p.attrs).every(v=>v>=0&&v<=100)));
const legacy=makeTeam({name:'Legacy',short:'L',seed:11,ovr:90,attrScale:120});
for(let i=0;i<our.players.length;i++){migratePlayer(legacy.players[i]);assert.deepEqual(legacy.players[i].attrs,our.players[i].attrs);}
const t=fillDuties(makeTactic(our,'4-3-3 원볼란치'));our.tactics={A:{...t,name:'A 기본'},B:{...t,name:'B 리드 시'},C:{...t,name:'C 추격 시'}};our.active='A';
const oppCfg={name:'상대 팀',ovr:75,line:'bal',style:'none',seed:100,foreignRate:.4,mirror:false};const opp=buildOpp(our,oppCfg);
app.state={v:1,attrScale:100,our,oppCfg,opp,history:[]};app.ui.profile=our.players[0].id;
const oldSave=app.save,oldRender=app.render;app.save=()=>{};app.render=()=>{};app.toast=()=>{};
Profile.actions.attrKey(app,{key:'Enter',value:'100+5'},{preventDefault(){},target:{dataset:{key:'pace'}}});
assert.equal(our.players[0].attrs.pace,100);assert.equal(our.players[0].bonusAttrs.pace,5);assert.equal(effectiveAttr(our.players[0],'pace'),105);
assert(Profile.render(app).includes('100+5'));Profile.actions.revert(app);assert.equal(our.players[0].bonusAttrs.pace,undefined);app.save=oldSave;app.render=oldRender;
for(const [name,screen] of Object.entries({home:Home,squad:Squad,profile:Profile,tactics:Tactics,match:Match,records:Records})){const html=screen.render(app);assert(html.length>100);assert(!html.includes('NaN'));console.log('render',name,html.length);}
const log=simulate({home:{team:our,tactic:our.tactics.A},away:{team:opp,tactic:opp.tactic},seed:1,frames:true});
assert(log.ticks>=54000);assert(log.nFrames>27000);assert(log.roster.length===22);console.log('90-minute engine smoke',JSON.stringify({score:log.score,ticks:log.ticks,frames:log.nFrames,events:log.events.length}));
