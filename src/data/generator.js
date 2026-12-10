// 팀·선수 자동 생성 — 팀 오버롤 + 팀 컬러(라인 강조 + 스타일)
import { makeRng, clamp } from '../core/rng.js';
import { ATTR_KEYS, KEY_ATTRS, keyGroupOfPos, lineOfPos, overall } from './attributes.js';
import { POS_GROUPS, posGroup } from './formations.js';

export const TEAM_LINES = { att: '공격형', bal: '밸런스형', def: '수비형' };
export const TEAM_STYLES = { none: '없음', possession: '점유형', counter: '역습형', press: '압박형', physical: '피지컬형' };

const LINE_OFFSET = {
  att: { FW: 6, MF: 2, DF: -4, GK: -2 },
  bal: { FW: 0, MF: 0, DF: 0, GK: 0 },
  def: { FW: -4, MF: 0, DF: 6, GK: 2 },
};
const STYLE_BOOST = {
  possession: { passing: 8, firstTouch: 8, composure: 7, decisions: 6, vision: 4, technique: 4 },
  counter: { pace: 8, acceleration: 8, offTheBall: 7, dribbling: 4, finishing: 3 },
  press: { workRate: 9, stamina: 8, aggression: 7, teamwork: 4, anticipation: 3 },
  physical: { strength: 9, jumping: 8, heading: 6, bravery: 5, balance: 3 },
  none: {},
};

// 25명 구성 (주 포지션) — 앞 18명은 예전 구성 그대로, 뒤 7명 추가
const SQUAD_POS = ['GK','GK','DCL','DCR','DC','DC','DL','DR','DMC','DMC','MCL','MCR','MC','AML','AMR','AMC','STC','STC','GK','DC','DL','DR','MC','AMR','STC'];
export const SQUAD_SIZE = SQUAD_POS.length;

const KO_LAST = ['김','이','박','최','정','강','조','윤','장','임','한','오','서','신','권','황','안','송','류','홍','전','고','문','양','손','배','백','허','남','심'];
const KO_FIRST = ['민준','서준','도윤','예준','시우','하준','주원','지호','지후','준우','현우','도현','건우','우진','선우','서진','민재','현준','연우','유준','정우','승우','승현','시윤','준혁','은찬','태오','하람','지훈','재윤','유찬','도경','태민','수호','이안','로운','한결','시후','윤호','재민'];
const FO_FIRST = ['알렉스','마르코','루카스','다니엘','토마스','조나단','라파엘','마테오','파블로','안드레','니콜라스','세바스티안','브루노','디에고','하비에르','미겔','올리버','에밀','칼','레온'];
const FO_LAST = ['페레이라','콜린스','판데르벨트','실바','로드리게스','무어','에르난데스','슈미트','로시','베르통','카르발류','모레노','디아스','쿠퍼','보르헤스','라슨','노바크','마르티니','올센','칸테로'];

function genAttrs(rng, pos, target, style) {
  const w = KEY_ATTRS[keyGroupOfPos(pos)];
  const a = {};
  for (const k of ATTR_KEYS) {
    const isGk = ['handling','reflexes','oneOnOne','aerialReach','rushingOut','commandArea','kicking','throwing'].includes(k);
    let base;
    if (pos === 'GK') base = isGk || w[k] ? target * 1.02 : target * 0.62;
    else if (isGk) base = 12 + rng.next() * 18;
    else base = w[k] ? target * (1 + 0.025 * w[k]) : target * 0.8;
    a[k] = base + rng.normal() * 9;
  }
  const boost = STYLE_BOOST[style] || {};
  for (const k in boost) a[k] += boost[k];
  // OVR이 목표치에 맞도록 보정
  for (let i = 0; i < 3; i++) {
    const diff = target - overall(a, pos);
    for (const k of ATTR_KEYS) a[k] += diff * (w[k] ? 1 : 0.6);
  }
  for (const k of ATTR_KEYS) a[k] = clamp(Math.round(a[k]), 1, 120);
  return a;
}

// 포지션 숙련도 1~20 — 주 포지션 20, 인접 포지션은 높게
const NEAR = {
  GK: {}, DC: { DM: 13, DL: 10, DR: 10 }, DL: { WBL: 18, DC: 11, ML: 12, DR: 9 }, DR: { WBR: 18, DC: 11, MR: 12, DL: 9 },
  WBL: { DL: 17, ML: 14 }, WBR: { DR: 17, MR: 14 }, DM: { MC: 16, DC: 12 }, MC: { DM: 15, AMC: 14, ML: 10, MR: 10 },
  ML: { AML: 16, MC: 11, WBL: 12 }, MR: { AMR: 16, MC: 11, WBR: 12 }, AMC: { MC: 14, ST: 13, AML: 11, AMR: 11 },
  AML: { ML: 16, AMR: 14, AMC: 12, ST: 11 }, AMR: { MR: 16, AML: 14, AMC: 12, ST: 11 }, ST: { AMC: 13, AML: 10, AMR: 10 },
};
function genProficiency(rng, pos) {
  const g = posGroup(pos);
  const p = {};
  for (const k of POS_GROUPS) p[k] = 1 + Math.floor(rng.next() * 5);
  for (const k in NEAR[g]) p[k] = clamp(NEAR[g][k] + rng.int(-3, 2), 1, 19);
  p[g] = 20;
  return p;
}

let uid = 0;
export function makePlayer(rng, { pos, target, style = 'none', foreign = false, number, attrScale = 100 }) {
  const legacy = genAttrs(rng, pos, target * (attrScale === 100 ? 1.2 : 1), style);
  const attrs = attrScale === 100 ? Object.fromEntries(Object.entries(legacy).map(([k,v])=>[k,Math.round(v/1.2)])) : legacy;
  const right = rng.chance(0.72);
  const weak = rng.pick([1, 1, 2, 2, 2, 3, 3, 4]);
  const hBase = pos === 'GK' ? 189 : /^D/.test(pos) && !/DL|DR/.test(pos) ? 186 : /^ST/.test(pos) ? 182 : 177;
  return {
    id: `p${Date.now().toString(36)}${(uid++).toString(36)}${rng.int(0, 9999)}`,
    firstName: foreign ? rng.pick(FO_FIRST) : rng.pick(KO_FIRST),
    lastName: foreign ? rng.pick(FO_LAST) : rng.pick(KO_LAST),
    foreign,
    number,
    age: rng.int(19, 33),
    height: Math.round(hBase + rng.normal() * 5),
    footL: right ? weak : 5,
    footR: right ? 5 : weak,
    pos,
    prof: genProficiency(rng, pos),
    attrs, attrScale, bonusAttrs: {},
    base: { ...attrs },     // 생성값 — 되돌리기 기준
    condition: 100,
  };
}

// 표시용 이름: 한국 선수는 성+이름, 외국 선수는 "이니셜. 성"
export function shortName(p) {
  if (!p) return '';
  if (p.name) return p.name;
  return p.foreign ? `${p.firstName[0]}. ${p.lastName}` : `${p.lastName}${p.firstName}`;
}
export function fullName(p) {
  if (p.name) return p.name;
  return p.foreign ? `${p.firstName} ${p.lastName}` : `${p.lastName}${p.firstName}`;
}

const NUMS = { GK: [1, 31, 13], DCL: [4], DCR: [5], DC: [15, 23, 25], DL: [3, 12], DR: [2, 22], DMC: [6, 16], MCL: [8], MCR: [14], MC: [18, 20], AML: [7], AMR: [11, 17], AMC: [10], STC: [9, 19, 21] };

export function makeTeam({ name, short, seed = 1, ovr = 75, attrScale = 100, line = 'bal', style = 'none', foreignRate = 0, kit = '#f4f1ff', kitText = '#1b1533' }) {
  const rng = makeRng(seed);
  const used = {};
  const players = SQUAD_POS.map((pos, i) => {
    const line2 = lineOfPos(pos);
    const starter = [0,2,3,6,7,8,10,11,13,14,16].includes(i);
    const target = ovr + (LINE_OFFSET[line][line2] + rng.normal() * 3.5 + (starter ? 2 : -4)) * (attrScale === 100 ? 1/1.2 : 1);
    const list = NUMS[pos]; used[pos] = (used[pos] || 0);
    const number = list[used[pos]++] ?? (20 + i);
    return makePlayer(rng, { pos, target, style, foreign: rng.chance(foreignRate), number, attrScale });
  });
  return {
    id: `t${seed}`, name, short, kit, kitText,
    teamColor: { line, style },
    ovr,
    players,
    tactic: null,
  };
}

// 예전 18명 선수단을 25명으로 채움 — 모자란 포지션만 새로 만듦(번호는 비어 있는 번호)
export function fillSquad(team, seed = 1) {
  if (team.players.length >= SQUAD_POS.length) return 0;
  const rng = makeRng(seed);
  const have = {}; for (const p of team.players) have[p.pos] = (have[p.pos] || 0) + 1;
  const need = {}; for (const pos of SQUAD_POS) need[pos] = (need[pos] || 0) + 1;
  const usedNum = new Set(team.players.map(p => p.number));
  const avg = team.players.reduce((v, p) => v + (p.ovr ?? 0), 0) / team.players.length;
  const target = (team.ovr ?? 75) - 3;
  void avg;
  let added = 0;
  for (const pos of Object.keys(need)) {
    for (let k = have[pos] || 0; k < need[pos] && team.players.length < SQUAD_POS.length; k++) {
      let number = (NUMS[pos] || []).find(n => !usedNum.has(n)); for (let n = 12; !number; n++) if (!usedNum.has(n)) number = n;
      usedNum.add(number);
      team.players.push(makePlayer(rng, { pos, target: target + rng.normal() * 2.5, number })); added++;
    }
  }
  return added;
}

// 거울 팀 — 같은 선수 구성 복제
export function mirrorTeam(team, name = `${team.name} (거울)`) {
  const t = JSON.parse(JSON.stringify(team));
  t.id = team.id + 'm'; t.name = name; t.short = team.short + 'M';
  t.kit = '#ff6b6b'; t.kitText = '#2a0a0a';
  t.players.forEach(p => { p.id = p.id + 'm'; });
  return t;
}
