// 기본 능력치 0~100, 추가 보너스 별도
export const ATTR_GROUPS = [
  { id: 'tech', label: '기술', keys: [
    ['passing','패스'],['technique','기술'],['dribbling','드리블'],['firstTouch','퍼스트터치'],['finishing','골 결정력'],
    ['longShots','중거리 슛'],['corners','코너킥'],['crossing','크로스'],['freeKicks','프리킥'],['heading','헤딩'],
    ['longThrows','롱스로인'],['marking','마킹'],['penalties','페널티'],['tackling','태클'] ] },
  { id: 'ment', label: '정신', keys: [
    ['vision','시야'],['decisions','판단력'],['composure','침착성'],['flair','창의성'],['offTheBall','오프더볼'],
    ['anticipation','예측력'],['teamwork','팀워크'],['workRate','활동량'],['aggression','적극성'],['bravery','용기'],
    ['concentration','집중력'],['determination','투지'],['leadership','리더십'],['positioning','포지셔닝'] ] },
  { id: 'phys', label: '신체', keys: [
    ['acceleration','가속도'],['agility','민첩성'],['balance','균형'],['jumping','점프'],['recovery','체력 회복력'],
    ['pace','주력'],['stamina','지구력'],['strength','힘'] ] },
  { id: 'gk', label: '골키퍼', keys: [
    ['handling','핸들링'],['reflexes','반사신경'],['oneOnOne','1대1'],['aerialReach','공중볼 장악'],['rushingOut','뛰쳐나오기'],
    ['commandArea','수비 지휘'],['kicking','킥'],['throwing','스로잉'] ] },
];
export const ATTR_LABEL = Object.fromEntries(ATTR_GROUPS.flatMap(g => g.keys));
export const ATTR_KEYS = ATTR_GROUPS.flatMap(g => g.keys.map(k => k[0]));
export const ATTR_MIN = 0, ATTR_MAX = 100;

// 포지션 라인별 핵심 능력치 가중치 (OVR 계산과 생성에 사용)
export const KEY_ATTRS = {
  GK: { reflexes:3, handling:2, oneOnOne:2, aerialReach:2, positioning:2, commandArea:1, kicking:1, concentration:1, composure:1, rushingOut:1, agility:1 },
  CB: { marking:3, tackling:3, positioning:3, heading:2, strength:2, jumping:2, anticipation:2, concentration:2, bravery:1, pace:1, composure:1, passing:1 },
  FB: { tackling:2, marking:2, positioning:2, pace:2, acceleration:2, stamina:2, crossing:2, workRate:2, teamwork:1, dribbling:1, passing:1, anticipation:1 },
  DM: { tackling:3, positioning:3, passing:2, anticipation:2, decisions:2, teamwork:2, marking:2, composure:2, stamina:1, strength:1, concentration:1 },
  CM: { passing:3, vision:2, decisions:2, firstTouch:2, technique:2, teamwork:2, stamina:2, workRate:2, composure:1, tackling:1, offTheBall:1 },
  AM: { passing:2, vision:3, technique:2, firstTouch:2, flair:2, dribbling:2, decisions:2, offTheBall:2, longShots:1, finishing:1, agility:1, composure:1 },
  W:  { dribbling:3, pace:3, acceleration:3, crossing:2, technique:2, agility:2, flair:2, offTheBall:2, finishing:1, firstTouch:1, passing:1 },
  ST: { finishing:3, offTheBall:3, composure:2, firstTouch:2, heading:2, acceleration:2, pace:1, anticipation:2, dribbling:1, strength:1, technique:1 },
};

export function lineOfPos(pos) {
  if (pos === 'GK') return 'GK';
  if (/^(D|WB)/.test(pos)) return 'DF';
  if (/^(ST)/.test(pos) || pos === 'AML' || pos === 'AMR') return 'FW';
  return 'MF';
}
export function keyGroupOfPos(pos) {
  if (pos === 'GK') return 'GK';
  if (pos === 'DL' || pos === 'DR' || pos === 'WBL' || pos === 'WBR') return 'FB';
  if (/^DM/.test(pos)) return 'DM';
  if (/^D/.test(pos)) return 'CB';
  if (pos === 'AML' || pos === 'AMR' || pos === 'ML' || pos === 'MR') return 'W';
  if (/^AM/.test(pos)) return 'AM';
  if (/^ST/.test(pos)) return 'ST';
  return 'CM';
}

export function overall(attrs, pos) {
  const w = KEY_ATTRS[keyGroupOfPos(pos)];
  let s = 0, t = 0;
  for (const k in w) { s += (attrs[k] || 0) * w[k]; t += w[k]; }
  return Math.round(s / t);
}

// Legacy saves have no marker. Preserve identity, tactics and records.
export const effectiveAttr = (p,k) => (p.attrs[k] ?? 0) * (p.attrScale === 100 ? 1 : 100/120) + (p.bonusAttrs?.[k] ?? 0);
export const effectiveAttrs = p => Object.fromEntries(ATTR_KEYS.map(k=>[k,effectiveAttr(p,k)]));
export const playerOverall = (p,pos=p.pos) => overall(effectiveAttrs(p),pos);
export function migratePlayer(p) {
  if(p.attrScale===100) return p;
  const convert = a => Object.fromEntries(ATTR_KEYS.map(k=>[k,Math.max(0,Math.min(100,Math.round((a?.[k]??0)*100/120)))]));
  const attrs=convert(p.attrs);
  p.base=convert(p.base??p.attrs); p.attrs=attrs; p.attrScale=100; p.bonusAttrs={...p.bonusAttrs};
  return p;
}
