// 전술 화면 — 포메이션, 선수·역할, 세부 조정, 팀 지시, 미리보기
import { topbar, tacMenuSheet } from '../../app.js';
import { esc, I, stars, posBadge, dutyTag, miniPitchDots } from '../dom.js';
import { FORMATIONS, slotsOf, ATTACK_SHAPES, DEFEND_SHAPES, shapePoints } from '../../data/formations.js';
import { ROLES, SLIDER_LABEL, ROLE_ONLY, rolesForPos, DUTY_LABEL } from '../../data/roles.js';
import { lineOfPos } from '../../data/attributes.js';
import { shortName } from '../../data/generator.js';
import { roleStars, effectiveSliders, phasePositions, changeFormation, backCountOf, profAt, profLevel, tacticMetrics, defaultDuty } from '../../tactics/resolve.js';

const TABS = [['formation', '포메이션', I.form], ['lineup', '선수·역할', I.shirt], ['team', '팀 지시', I.whistle], ['setpiece', '세트피스', I.flag], ['opp', '상대 지시', I.target], ['preview', '미리보기', I.eye]];

const players = app => { const t = app.tactic, by = Object.fromEntries(app.state.our.players.map(p => [p.id, p])); return t.lineup.map(id => by[id]); };
const posPct = (x, y) => ({ l: 6 + y / 68 * 88, t: 4 + (1 - x / 105) * 92 });

function vpitch(app, w, h, { dim = false } = {}) {
  const t = app.tactic, slots = slotsOf(t.formation), ps = players(app);
  const pp = phasePositions(t, ps);
  const warn = new Set(pp.msgs.map(m => m.slot));
  let s = `<div class="pitch v" style="width:${w}px;height:${h}px">
    <div class="ln" style="left:5px;right:5px;top:5px;bottom:5px;border-radius:2px"></div><div class="ln" style="left:5px;right:5px;top:50%;border-width:1.5px 0 0"></div>
    <div class="ln" style="left:50%;top:50%;width:${Math.round(w * 0.26)}px;height:${Math.round(w * 0.26)}px;transform:translate(-50%,-50%);border-radius:50%"></div>
    <div class="ln" style="left:21%;right:21%;top:5px;height:${Math.round(h * 0.14)}px;border-top:0"></div><div class="ln" style="left:21%;right:21%;bottom:5px;height:${Math.round(h * 0.14)}px;border-bottom:0"></div>
    <div class="ln" style="left:36%;right:36%;top:5px;height:${Math.round(h * 0.05)}px;border-top:0"></div><div class="ln" style="left:36%;right:36%;bottom:5px;height:${Math.round(h * 0.05)}px;border-bottom:0"></div>`;
  slots.forEach((sl, i) => {
    const q = pp.pos[i][app.ui.boardMode || "base"] || sl; const p = posPct(q.x, q.y), pl = ps[i];
    const cls = ['tok', 'pl', sl.pos === 'GK' ? 'gk' : '', app.ui.sel === i ? 'sel' : '', dim && app.ui.sel !== i ? 'dimmed' : ''].join(' ');
    s += `<button class="${cls}" style="left:${p.l}%;top:${p.t}%" data-a="slot" data-i="${i}" aria-label="${esc(sl.pos)} ${esc(shortName(pl))}">${pl.number}<span class="pitch-pos">${esc(sl.pos)}</span>${warn.has(i) ? '<span class="warn">!</span>' : ''}${t.free[i] ? '<span class="cap" style="background:#b3a5f1;color:#fff">F</span>' : ''}</button>`;
  });
  return s + '</div>';
}

function phaseCards(app) {
  const t=app.tactic, pp=phasePositions(t,players(app));
  const mode=app.ui.boardMode || 'base';
  const items=[['base','기본',t.formation.split(' ')[0],'formation'],['att','공격 시',t.attackShape==='auto'?(pp.auto?.att||'자동'):t.attackShape,'attackShape'],['def','수비 시',t.defendShape==='auto'?(pp.auto?.def||'자동'):t.defendShape,'defendShape']];
  return `<section class="card tactics-board"><div class="board-heading"><b>전술 보드</b><span class="lbl">${mode==='base'?'기본 배치':mode==='att'?'공격 위치':'수비 위치'}</span></div><div class="board-modes">${items.map(([k,l,n,key])=>`<button class="${mode===k?'on':''}" data-a="boardMode" data-m="${k}" aria-pressed="${mode===k}"><span>${l}</span><b>${esc(n)}</b></button>`).join('')}</div>${vpitch(app,142,219)}<button class="btn board-config" data-a="sheet" data-s="${items.find(x=>x[0]===mode)[3]}">포메이션 설정 ${I.chevR}</button></section>`;
}

const COLS = '34px minmax(0,1fr) 92px 40px';
function squadTable(app) {
  const t = app.tactic, slots = slotsOf(t.formation), ps = players(app);
  const bench = app.state.our.players.filter(p => !t.lineup.includes(p.id));
  let rows = '';
  slots.forEach((sl, i) => {
    const p = ps[i], cond = Math.round(p.condition ?? 100), cc = cond < 80 ? 'var(--yel)' : 'var(--ok)';
    rows += `<button class="rw ${app.ui.sel === i ? 'on' : ''}" style="grid-template-columns:${COLS}" data-a="row" data-i="${i}">
      <span>${posBadge(sl.pos, lineOfPos(sl.pos))}</span><span class="ell" data-fit>${esc(shortName(p))}</span><span class="ell dim" title="${esc(ROLES[t.roles[i]].name)}" style="color:var(--sub)">${t.free[i] ? '프리롤' : esc(ROLES[t.roles[i]].name)}</span>
      <span class="num" style="font-weight:600;font-size:10px;color:${cc};text-align:right">${cond}%</span></button>`;
  });
  rows += `<div class="sep">교체 명단 ${bench.length} · 벤치 선수와 선발 선수를 순서 상관없이 연달아 누르면 교체</div>`;
  for (const p of bench) {
    rows += `<button class="rw bench ${app.ui.pick === p.id ? 'pick' : ''}" style="grid-template-columns:${COLS}" data-a="bench" data-id="${p.id}">
      <span>${posBadge(p.pos, lineOfPos(p.pos))}</span><span class="ell" data-fit>${esc(shortName(p))}</span><span class="ell dim">#${p.number}</span><span class="num" style="text-align:right">${Math.round(p.condition ?? 100)}%</span></button>`;
  }
  return `<div class="card tbl tactics-lineup"><div class="board-heading"><b>선발 라인업</b><span class="lbl">11 / 11</span></div><div class="hd" style="grid-template-columns:${COLS}"><span>포지션</span><span>이름</span><span>역할</span><span style="text-align:right">컨디션</span></div><div class="scroll" style="flex:1;min-height:0;display:flex;flex-direction:column">${rows}</div></div>`;
}

function panelHead(app, i) {
  const t = app.tactic, sl = slotsOf(t.formation)[i], p = players(app)[i];
  const pr = profAt(p, sl.pos);
  return `<div style="flex:none;display:flex;align-items:center;gap:10px;padding:6px 10px;border-bottom:1px solid var(--line);background:#222737">
    <span class="tok pl sel" style="position:static;transform:none">${p.number}</span>
    <span style="display:flex;flex-direction:column;min-width:0;flex:1"><button class="editable ell" data-a="profile" data-id="${p.id}" style="font-size:13px;font-weight:700;border-bottom-style:solid;border-color:transparent;text-align:left">${esc(shortName(p))}</button>
    <span class="lbl">${posBadge(sl.pos, lineOfPos(sl.pos))} 숙련도 ${pr} · ${profLevel(pr)} · 컨디션 ${Math.round(p.condition ?? 100)}%</span></span>
    <span style="display:flex;flex-direction:column;align-items:flex-end;gap:2px"><span class="lbl">역할 적합도</span>${stars(roleStars(p, t.roles[i]))}</span>
    <button class="btn icon" data-a="closePanel" aria-label="닫기" style="width:28px;height:28px">${I.close}</button></div>`;
}

function rolePanel(app) {
  const i = app.ui.sel, t = app.tactic, sl = slotsOf(t.formation)[i], p = players(app)[i];
  const list = rolesForPos(sl.pos, backCountOf(t.formation), sl.pos === 'DC');
  const cats = {}; for (const r of list) (cats[r.cat] = cats[r.cat] || []).push(r);
  let lst = '';
  for (const c in cats) {
    lst += `<div style="display:flex;flex-direction:column"><div class="lbl" style="padding:4px 6px 2px;display:flex;align-items:center;gap:6px"><span>${esc(c)}</span><span style="flex:1;height:1px;background:var(--line)"></span></div>`;
    for (const r of cats[c]) {
      const on = t.roles[i] === r.id;
      lst += `<button data-a="role" data-r="${esc(r.id)}" style="display:flex;align-items:center;gap:7px;min-height:26px;padding:0 4px;border-radius:8px;border:1px solid ${on ? '#c8bce966' : 'transparent'};background:${on ? 'linear-gradient(90deg,#c8bce922,#242a39)' : 'none'};color:#fff;text-align:left">
        <span style="flex:none;width:15px;height:15px;border-radius:50%;border:2px solid ${on ? 'var(--yel)' : '#536673'};display:flex;align-items:center;justify-content:center;background:${on ? 'none' : 'var(--rail)'}">${on ? '<span style="width:7px;height:7px;border-radius:50%;background:var(--yel)"></span>' : ''}</span>
        <span class="ell" data-fit style="flex:1;font-size:11px;font-weight:${on ? 700 : 400}">${esc(r.name)}</span>${stars(roleStars(p, r.id), 7)}</button>`;
    }
    lst += '</div>';
  }
  const role = ROLES[t.roles[i]];
  const duty = t.duties[i] || defaultDuty(role.id);
  const seg = ['def', 'bal', 'att'].map(d => `<button class="${duty === d && !t.free[i] ? 'on ' + (d === 'att' ? 'att' : d === 'def' ? 'def' : '') : ''}" data-a="duty" data-d="${d}" ${role.duties.includes(d) && !t.free[i] ? '' : 'disabled'}>${role.duties.includes(d) ? '' : I.lock}${DUTY_LABEL[d]}</button>`).join('');
  const right = `<div style="flex:none;width:178px;display:flex;flex-direction:column;gap:6px;padding:6px 10px 6px 0">
    <div style="padding:6px 8px;border-radius:10px;background:#11141d88;border:1px solid #303747;display:flex;flex-direction:column;gap:3px">
      <span style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700" class="ell">${esc(role.name)}<span class="tag" style="background:#b3a5f122;color:var(--bar);font-weight:500">${esc(role.cat)}</span></span>
      <span class="lbl" style="line-height:1.4">${esc(roleDesc(role))}</span></div>
    <div style="display:flex;flex-direction:column;gap:3px"><span class="lbl">성향</span><div class="seg">${seg}</div></div>
    <div style="display:flex;gap:6px">
      <div style="flex:1;display:flex;align-items:center;justify-content:space-between;gap:4px;height:32px;padding:0 6px;border-radius:9px;background:#11141d88;border:1px solid #303747"><span style="font-size:11px;white-space:nowrap">프리롤</span><button class="sw ${t.free[i] ? 'on' : ''}" data-a="free" role="switch" aria-checked="${!!t.free[i]}" aria-label="프리롤" ${sl.pos === 'GK' ? 'disabled' : ''}></button></div>
      <button class="btn" data-a="detail" style="flex:1;height:32px;padding:0 6px;justify-content:space-between;color:#fff" ${t.free[i] ? 'disabled' : ''}>세부 조정${I.chevR}</button></div>
    ${t.free[i] ? '<span class="lbl" style="color:var(--yel)">프리롤: 역할·성향·세부 조정을 무시하고 능력치(창의성·판단력 등)로 스스로 움직임</span>' : ''}
    ${t.free.filter(Boolean).length >= 2 ? '<span class="alert"><i>!</i>프리롤이 2명 이상이면 위치가 겹치거나 비는 곳이 생길 수 있음</span>' : ''}
  </div>`;
  return `<div class="card" style="flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden">${panelHead(app, i)}
    <div style="flex:1;min-height:0;display:flex;gap:8px"><div class="scroll" style="flex:1;min-width:0;padding:4px 0 4px 6px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:6px;row-gap:2px;align-content:start">${lst}</div>${right}</div></div>`;
}

function compactRole(app) {
  const i=app.ui.sel ?? 0,t=app.tactic,p=players(app)[i],sl=slotsOf(t.formation)[i],r=ROLES[t.roles[i]];
  const choices=rolesForPos(sl.pos,backCountOf(t.formation),sl.pos==='DC');
  const duty=t.duties[i]||defaultDuty(r.id);
  return `<section class="card tactics-inspector"><div class="board-heading"><b>선수·역할</b><span class="lbl">${esc(sl.pos)}</span></div><div class="inspector-player"><span class="inspector-number">${p.number}</span><div><button class="editable" data-a="profile" data-id="${p.id}">${esc(shortName(p))}</button><div class="lbl">${esc(r.name)} · ${Math.round(p.condition??100)}%</div></div></div><div class="inspector-body scroll"><label class="lbl">역할</label><select class="role-select" data-c="roleSelect">${choices.map(x=>`<option value="${esc(x.id)}" ${x.id===r.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select><div class="lbl">임무</div><div class="seg">${['def','bal','att'].map(d=>`<button class="${d===duty&&!t.free[i]?'on':''}" data-a="duty" data-d="${d}" ${r.duties.includes(d)&&!t.free[i]?'':'disabled'}>${DUTY_LABEL[d]}</button>`).join('')}</div><div class="role-summary"><b>${esc(r.name)}</b><div class="lbl">${esc(roleDesc(r))}</div></div><div class="inspector-fit"><span class="lbl">역할 적합도</span>${stars(roleStars(p,r.id))}</div><div class="inspector-fit"><span>프리롤</span><button class="sw ${t.free[i]?'on':''}" data-a="free" aria-label="프리롤" ${sl.pos==='GK'?'disabled':''}></button></div><button class="btn" data-a="detail" ${t.free[i]?'disabled':''}>세부 조정 ${I.chevR}</button></div></section>`;
}

function roleDesc(r) {
  const b = r.base, parts = [];
  if (r.group === 'GK') return b.attack >= 4 ? '라인 뒤 공간까지 나와서 처리하고 빌드업에 참여함' : b.drop >= 4 ? '짧은 패스로 빌드업 시작점 역할을 함' : '골문을 지키는 데 집중함';
  if (b.attack >= 5) parts.push('공격에 적극 가담'); else if (b.attack <= 1) parts.push('자기 위치를 지킴');
  if (b.runs >= 5) parts.push('수비 뒷공간 침투'); if (b.drop >= 4) parts.push('내려와서 볼을 받음');
  if (b.press >= 5) parts.push('강하게 압박'); if (b.defend >= 5 && b.attack <= 2) parts.push('수비 커버 중심');
  if (b.passRisk >= 5) parts.push('결정적인 패스를 노림'); if (b.dribble >= 5) parts.push('드리블 돌파');
  if (b.shoot >= 5) parts.push('슈팅 기회를 적극적으로 노림'); if (b.cross >= 5) parts.push('측면 크로스');
  if (b.width >= 4 && r.group !== 'CB') parts.push('안쪽으로 좁혀 들어옴'); if (b.width === 1) parts.push('측면 폭을 넓게 유지');
  if (b.freedom >= 5) parts.push('위치 제약 없이 자유롭게 움직임');
  if (r.note) parts.push(r.note);
  return (parts.length ? parts.join(', ') : '균형 있게 공수에 참여') ;
}

const USER_KEYS = [['위치·움직임', ['attack', 'defend', 'press', 'runs', 'drop', 'width']], ['볼 보유', ['passRisk', 'shoot', 'dribble', 'cross']]];
function detailPanel(app) {
  const i = app.ui.sel, t = app.tactic, role = ROLES[t.roles[i]], p = players(app)[i];
  const eff = effectiveSliders(t, i, p);
  const duty = t.duties[i] || 'bal';
  const d = duty === 'att' ? 1 : duty === 'def' ? -1 : 0;
  const cols = USER_KEYS.map(([title, keys]) => `<div style="display:flex;flex-direction:column"><span class="lbl" style="padding-bottom:2px">${title}</span>${keys.map(k => {
    const base = role.base[k]; if (base == null) return '';
    const lock = role.locks[k]; const lo = lock ? lock[0] : 1, hi = lock ? lock[1] : 5;
    const user = t.detail[i][k];
    const dutyAdj = ['attack', 'runs', 'shoot', 'passRisk'].includes(k) ? d : k === 'defend' ? -d : 0;
    const cur = Math.round(user ?? Math.min(hi, Math.max(lo, base + dutyAdj)));
    let tag = '';
    if (user != null) tag = `<small style="color:var(--yel)">직접 설정</small>`;
    else if (dutyAdj) tag = `<small style="color:var(--att)">기본 ${base} ${dutyAdj > 0 ? '+1' : '−1'} 성향</small>`;
    else if (lock) tag = `<small class="dim">잠금 ${lo}~${hi}</small>`;
    if (k === 'width') tag = `<small class="dim">측면 ↔ 안쪽</small>`;
    const teamAdj = Math.round((eff[k] - cur) * 10) / 10;
    if (teamAdj && k === 'press') tag += ` <small style="color:var(--def)">팀 지시 ${teamAdj > 0 ? '+' : ''}${teamAdj}</small>`;
    return `<label class="sl"><span class="nm">${SLIDER_LABEL[k]}${tag}</span><input type="range" min="${lo}" max="${hi}" step="1" value="${cur}" data-c="slider" data-k2="${k}" aria-label="${SLIDER_LABEL[k]}"><b>${cur}</b></label>`;
  }).join('')}${title === '볼 보유' && role.group !== 'GK' ? overlapSeg(t, i, role) : ''}</div>`).join('');
  return `<div class="card" style="flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden">${panelHead(app, i)}
    <div style="flex:none;display:flex;align-items:center;gap:10px;padding:4px 10px;font-size:10px;color:var(--sub)"><button class="btn sm" data-a="backRole">${I.left}역할</button>
      <span class="ell">${esc(role.name)} · <span style="color:${duty === 'att' ? 'var(--att)' : duty === 'def' ? 'var(--def)' : 'var(--sub)'};font-weight:700">${DUTY_LABEL[duty]}</span></span>
      <span class="ell"><span style="color:var(--att)">성향</span> · <span style="color:var(--def)">팀 지시</span> 보정 · 자유도·볼 보유·태클은 역할이 정함</span><span style="flex:1"></span>
      <button class="btn sm" data-a="resetDetail">역할 기본값으로</button></div>
    <div class="scroll" style="flex:1;min-height:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px;padding:0 12px">${cols}</div></div>`;
}
function overlapSeg(t, i, role) {
  const cur = t.detail[i].overlap || role.overlap;
  const opts = [['none', '안 함'], ['over', '오버랩'], ['under', '언더랩'], ['auto', '상황 따라']];
  return `<div style="display:flex;flex-direction:column;gap:3px;padding-top:4px"><span style="font-size:11px">오버랩·언더랩</span><div class="seg">${opts.map(([k, l]) => `<button class="${cur === k ? 'on' : ''}" data-a="overlap" data-o="${k}">${l}</button>`).join('')}</div></div>`;
}

// ── 팀 지시 ──
const TEAM_UI = {
  att: [
    ['seg', 'buildUp', '빌드업', [['short', '짧게'], ['mixed', '혼합'], ['long', '길게']]],
    ['range', 'tempo', '템포'], ['range', 'attWidth', '공격 폭'], ['range', 'directness', '직선성'],
    ['seg', 'focus', '공략 지역', [['left', '왼쪽'], ['center', '중앙'], ['right', '오른쪽'], ['mixed', '골고루']]],
    ['range', 'shootPref', '슈팅 선호'], ['switch', 'runsBehind', '라인 뒤 침투'], ['switch', 'creative', '창의성 자유'],
  ],
  trans: [
    ['seg', 'onLoss', '공을 잃었을 때', [['counterpress', '재압박'], ['balance', '균형'], ['regroup', '즉시 복귀']]],
    ['seg', 'onWin', '공을 뺏었을 때', [['counter', '역습'], ['balance', '균형'], ['keep', '점유 유지']]],
    ['seg', 'gkDist', 'GK 배급', [['short', '짧게'], ['mixed', '혼합'], ['long', '길게']]],
  ],
  def: [
    ['range', 'line', '수비 라인 높이'], ['seg', 'pressLine', '압박 라인', [['low', '로우'], ['mid', '미드'], ['high', '하이']]],
    ['range', 'pressIntensity', '압박 강도'], ['range', 'defWidth', '수비 폭'],
    ['seg', 'funnel', '유도 방향', [['wide', '측면으로'], ['center', '중앙으로']]],
    ['seg', 'marking', '마크 방식', [['zonal', '지역'], ['man', '대인'], ['mixed', '혼합']]],
    ['seg', 'tackling', '태클', [['careful', '신중'], ['normal', '보통'], ['aggressive', '적극']]], ['switch', 'offsideTrap', '오프사이드 트랩'],
  ],
};
function teamPanel(app) {
  const t = app.tactic, tab = app.ui.teamTab;
  const tabs = [['att', '공격', 'var(--att)', '빌드업·공략'], ['trans', '전환', 'var(--yel)', '뺏겼을 때·뺏었을 때'], ['def', '수비', 'var(--def)', '라인·압박·마크']].map(([k, l, c, s]) =>
    `<button class="${tab === k ? 'card' : ''}" data-a="teamTab" data-t="${k}" style="height:50px;border-radius:12px;text-align:left;padding:0 10px;display:flex;flex-direction:column;justify-content:center;gap:2px;${tab === k ? `box-shadow:inset 3px 0 0 ${c},0 4px 12px #00000040;color:#fff;font-weight:700` : 'border:1px solid transparent;background:none;color:var(--sub)'}">
    <span style="display:flex;align-items:center;gap:6px;font-size:12px"><span style="width:7px;height:7px;border-radius:50%;background:${c}"></span>${l}</span><span class="lbl" style="font-weight:400">${s}</span></button>`).join('');
  const ctl = TEAM_UI[tab].map(([type, k, label, opts]) => {
    const v = t.team[k];
    if (type === 'range') return `<label class="sl"><span class="nm">${label}</span><input type="range" min="1" max="5" value="${v}" data-c="team" data-k2="${k}"><b>${v}</b></label>`;
    if (type === 'switch') return `<div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;height:28px">${label}<button class="sw ${v ? 'on' : ''}" data-a="teamSw" data-k2="${k}" role="switch" aria-checked="${!!v}" aria-label="${label}"></button></div>`;
    return `<div style="display:flex;flex-direction:column;gap:3px;padding:3px 0"><span style="font-size:11px">${label}</span><div class="seg">${opts.map(([ov, ol]) => `<button class="${v === ov ? 'on' : ''}" data-a="teamSeg" data-k2="${k}" data-v="${ov}">${ol}</button>`).join('')}</div></div>`;
  });
  const half = Math.ceil(ctl.length / 2);
  let side = '';
  if (tab === 'def') {
    const lineM = 30 + (t.team.line - 3) * 5, pressM = t.team.pressLine === 'high' ? 72 : t.team.pressLine === 'mid' ? 55 : 40;
    const m = tacticMetrics(t, players(app));
    side = `<div style="flex:none;width:130px;display:flex;flex-direction:column;gap:5px">
      <div class="pitch v" style="width:130px;height:196px"><div class="ln" style="left:5px;right:5px;top:5px;bottom:5px"></div><div class="ln" style="left:5px;right:5px;top:50%;border-width:1.5px 0 0"></div>
      <div style="position:absolute;left:12px;right:12px;top:${(1 - pressM / 105) * 100}%;bottom:${lineM / 105 * 100}%;border-radius:6px;background:linear-gradient(180deg,#a6b5d040,#a6b5d020);border:1.5px solid var(--def);box-shadow:0 0 12px #a6b5d055"></div>
      <span style="position:absolute;left:8px;top:calc(${(1 - pressM / 105) * 100}% - 16px);font-size:10px;background:#00000066;padding:0 4px;border-radius:3px">압박 ${pressM}m</span>
      <span style="position:absolute;left:8px;bottom:calc(${lineM / 105 * 100}% - 16px);font-size:10px;background:#00000066;padding:0 4px;border-radius:3px">라인 ${lineM}m</span></div>
      <span style="display:flex;align-items:baseline;justify-content:space-between"><span class="lbl">블록 깊이</span><b class="num" style="font-size:18px;color:var(--def)">${pressM - lineM}m</b></span>
      ${m.behindLevel !== 'ok' ? `<span class="lbl yel" style="line-height:1.3">뒷공간 위험 · 수비진 평균 속도 ${m.defPace}</span>` : ''}</div>`;
  }
  return `<div style="flex:none;width:118px;display:flex;flex-direction:column;gap:6px">${tabs}</div>
    <div class="card scroll" style="flex:1;min-width:0;padding:6px 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px;align-content:start">
      <div style="display:flex;flex-direction:column">${ctl.slice(0, half).join('')}</div><div style="display:flex;flex-direction:column">${ctl.slice(half).join('')}</div></div>${side}`;
}

// ── 미리보기 ──
function previewPanel(app) {
  const t = app.tactic, ps = players(app), pp = phasePositions(t, ps), mode = app.ui.previewMode;
  const w = 400, h = 262;
  const X = x => x / 105 * 100, Y = y => y / 68 * 100;
  const col = mode === 'att' ? 'var(--att)' : mode === 'def' ? 'var(--def)' : '#fff';
  let s = `<div class="pitch h" style="width:${w}px;height:${h}px"><div class="ln" style="left:5px;right:5px;top:5px;bottom:5px"></div><div class="ln" style="top:5px;bottom:5px;left:50%;border-width:0 0 0 1.5px"></div>
    <div class="ln" style="left:50%;top:50%;width:62px;height:62px;transform:translate(-50%,-50%);border-radius:50%"></div>
    <div class="ln" style="top:21%;bottom:21%;left:5px;width:${Math.round(w * 0.15)}px;border-left:0"></div><div class="ln" style="top:21%;bottom:21%;right:5px;width:${Math.round(w * 0.15)}px;border-right:0"></div>`;
  if (mode !== 'base') {
    s += `<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%" aria-hidden="true"><g fill="none" stroke="${mode === 'att' ? '#c5bdd8' : '#a6b5d0'}" stroke-width="2" stroke-dasharray="4 3" stroke-linecap="round">`;
    pp.pos.forEach(p => { s += `<line x1="${X(p.base.x)}" y1="${Y(p.base.y)}" x2="${X(p[mode].x)}" y2="${Y(p[mode].y)}" vector-effect="non-scaling-stroke"/>`; });
    s += '</g></svg>';
    pp.pos.forEach(p => { s += `<span class="tok ghost" style="left:${X(p.base.x)}%;top:${Y(p.base.y)}%"></span>`; });
  }
  const warn = new Set(pp.msgs.filter(m => m.mode === mode).map(m => m.slot));
  pp.pos.forEach((p, i) => {
    const q = p[mode], gk = pp.slots[i].pos === 'GK';
    s += `<span class="tok pl ${gk ? 'gk' : mode === 'att' ? 'att' : ''}" style="left:${X(q.x)}%;top:${Y(q.y)}%;${mode === 'def' && !gk ? 'background:#a6b5d0;color:#18242c;box-shadow:0 0 0 2px #fff' : ''}">${ps[i].number}${warn.has(i) ? '<span class="warn">!</span>' : ''}</span>`;
  });
  s += `<span style="position:absolute;right:10px;top:8px;font-size:10px;background:#00000066;padding:2px 8px;border-radius:10px">공격 방향 →</span></div>`;
  const m = tacticMetrics(t, ps);
  const lv = { ok: ['var(--ok)', ''], warn: ['var(--yel)', 'warn'], bad: ['var(--bad)', 'bad'] };
  const tile = (label, val, level, pct) => `<div class="tile ${lv[level][1]}"><span style="display:flex;align-items:center;gap:5px" class="lbl"><span class="ell">${label}</span><span style="flex:1"></span><b style="font-size:11px;color:${lv[level][0]}">${val}</b></span><span class="meter"><span style="width:${pct}%;background:${lv[level][0]}"></span></span></div>`;
  const msgs = pp.msgs.map(mm => {
    const p = ps[mm.slot], sl = pp.slots[mm.slot];
    return `<div class="alert"><i>!</i><span>${esc(shortName(p))}(${sl.pos}) ${mm.mode === 'att' ? '공격 시' : '수비 시'} ${mm.sev === 'severe' ? '역할과 크게 다른 줄' : '역할과 다른 줄'}로 ${mm.moved}m 이동 · ${mm.sev === 'severe' ? '판단력·포지셔닝·집중력 −10, 팀워크 −6' : '판단력·포지셔닝 −4'}${profAt(p, sl.pos) >= 15 ? ' (숙련도 15 이상이라 절반)' : ''}</span></div>`;
  }).join('');
  const extra = [];
  if (mode === 'att') for (const nt of pp.notes || []) extra.push(`<div class="alert"><i>!</i><span>${esc(nt.text)}</span></div>`);
  if (m.restLevel !== 'ok') extra.push(`<div class="alert"><i>!</i><span>공격 시 휴식 수비 ${m.rest}명 · 볼을 잃으면 역습에 약함</span></div>`);
  if (m.loadLevel === 'bad') extra.push(`<div class="alert"><i>!</i><span>공격·수비·압박 부담이 큰 지시가 많음 · 후반 체력 저하</span></div>`);
  const shape = mode === 'att' ? t.attackShape : mode === 'def' ? t.defendShape : t.formation;
  return s + `<div class="card scroll" style="flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;padding:8px 10px">
    <div class="seg">${[['base', '기본'], ['att', '공격 시'], ['def', '수비 시']].map(([k, l]) => `<button class="${mode === k ? 'on ' + (k === 'base' ? '' : k) : ''}" data-a="pmode" data-m="${k}">${l}</button>`).join('')}</div>
    <div style="display:flex;align-items:baseline;gap:8px"><span class="num ell" data-fit style="font-weight:700;font-size:22px;line-height:1;color:${col}">${esc(shape === 'auto' ? '자동 ' + (pp.auto?.[mode] || '') : shape)}</span><span class="lbl">${mode === 'base' ? '기본 배치' : shape === 'auto' ? (mode === 'att' ? '역할로 5레인 자동 배정' : '역할로 블록 자동 구성') : '지정 포메이션'}</span></div>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px">
      ${tile('휴식 수비', m.rest + '명', m.restLevel, m.rest / 7 * 100)}${tile('전환 부담', m.transLevel === 'ok' ? '보통' : m.transLevel === 'warn' ? '높음' : '매우 높음', m.transLevel, Math.min(100, m.transition / 36 * 100))}
      ${tile('체력 부담', m.loadLevel === 'ok' ? '보통' : m.loadLevel === 'warn' ? '높음' : '매우 높음', m.loadLevel, Math.min(100, m.load / 5 * 100))}${tile('뒷공간', m.behindLevel === 'ok' ? '안정' : m.behindLevel === 'warn' ? '주의' : '위험', m.behindLevel, Math.min(100, Math.max(5, m.behind)))}
    </div>${msgs}${extra.join('')}${!msgs && !extra.length ? '<span class="lbl">불일치 경고 없음</span>' : ''}</div>`;
}

// ── 시트 ──
function sheet(app) {
  const k = app.ui.sheet, t = app.tactic;
  if (k === 'tacMenu') return tacMenuSheet(app);
  if (!k) return '';
  let title = '', body = '';
  if (k === 'formation') {
    title = '기본 포메이션 <span class="lbl">고르면 선수는 가까운 자리로 자동 이동</span>';
    body = `<div class="fcards">${FORMATIONS.map(f => `<button class="fcard ${t.formation === f.name ? 'on' : ''}" data-a="setForm" data-f="${esc(f.name)}">${miniPitchDots(slotsOf(f.name).filter(s => s.pos !== 'GK'), 46, t.formation === f.name ? '#c8bce9' : '#fff')}<span class="ell">${esc(f.name)}</span></button>`).join('')}</div>`;
  } else {
    const att = k === 'attackShape', table = att ? ATTACK_SHAPES : DEFEND_SHAPES, cur = t[k];
    title = `${att ? '공격 시' : '수비 시'} 포메이션 <span class="lbl">역할은 바뀌지 않음 · 역할과 맞지 않으면 경고와 능력치 비용</span>`;
    body = `<div class="fcards"><button class="fcard ${cur === 'auto' ? 'on' : ''}" data-a="setShape" data-k2="${k}" data-f="auto"><span class="mini" style="height:46px;display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--sub)">역할 기준</span><span>자동</span></button>
      ${Object.entries(table).map(([n, rows]) => `<button class="fcard ${cur === n ? 'on' : ''}" data-a="setShape" data-k2="${k}" data-f="${esc(n)}">${miniPitchDots(shapePoints(rows, att ? 'att' : 'def'), 46, cur === n ? '#c8bce9' : att ? '#c5bdd8' : '#a6b5d0')}<span class="ell">${esc(n)}</span></button>`).join('')}</div>`;
  }
  return `<div class="sheet-bg" data-a="closeSheet"><div class="sheet" data-a="noop"><div class="grab"></div><h2>${title}<span style="flex:1"></span><button class="btn sm" data-a="closeSheet">닫기</button></h2><div class="scroll">${body}</div></div></div>`;
}

export function render(app) {
  const ui = app.ui, t = app.tactic;
  let content = '';
  const tab = ui.tab === 'formation' ? 'lineup' : ui.tab;
  if (tab === 'lineup') {
    if (ui.sel == null) ui.sel=0;
    if (ui.panel === 'detail') content = vpitch(app, 186, 270, { dim: true }) + detailPanel(app);
    else content = phaseCards(app) + squadTable(app) + compactRole(app);
  } else if (tab === 'team') content = teamPanel(app);
  else if (tab === 'preview') content = previewPanel(app);
  else content = `<div class="card" style="flex:1;display:flex;align-items:center;justify-content:center;color:var(--sub);font-size:12px">${tab === 'setpiece' ? '세트피스 설정은 다음 단계에서 추가' : '상대 지시는 다음 단계에서 추가'}</div>`;
  const avgFit = (players(app).reduce((s, p, i) => s + roleStars(p, t.roles[i]), 0) / 11).toFixed(1);
  const sub = { lineup: `선발 11 · 평균 적합도 ${avgFit} · 행을 눌러 역할 설정`, team: '팀 지시', preview: '미리보기', setpiece: '세트피스', opp: '상대 지시' }[tab];
  const tabs = `<div class="tabs">${TABS.map(([k, l, ic]) => `<button data-a="tab" data-t="${k}" class="${(k === tab || (k === 'formation' && ui.sheet === 'formation')) ? 'on' : ''}">${ic}<span>${l}</span></button>`).join('')}</div>`;
  return topbar(app, '전술', sub, `<button class="btn" data-a="tacMenu">전술 저장·불러오기</button>`) + `<div class="content">${content}</div>` + tabs + sheet(app);
}

export const actions = {
  boardMode(app,ds) { app.ui.boardMode=ds.m; app.render(); },
  roleSelect(app,ds) { actions.role(app,{r:ds.value}); },
  tab(app, ds) { if (ds.t === 'formation') { app.ui.tab = 'lineup'; app.ui.panel = null; app.ui.sheet = 'formation'; } else { app.ui.tab = ds.t; app.ui.sheet = null; } app.render(); },
  sheet(app, ds) { app.ui.sheet = ds.s; app.render(); },
  setForm(app, ds) { app.tactic = changeFormation(app.state.our, app.tactic, ds.f); app.ui.sheet = null; app.ui.sel = null; app.ui.panel = null; app.save(); app.render(); },
  setShape(app, ds) { app.tactic[ds.k2] = ds.f; app.ui.sheet = null; app.save(); app.render(); },
  slot(app, ds) { actions.row(app, ds); },
  row(app, ds) {
    const i = +ds.i, t = app.tactic;
    if (app.ui.pick) {   // 교체
      const out = t.lineup[i]; t.lineup[i] = app.ui.pick; app.ui.pick = null;
      app.toast('선수를 바꿨음'); app.save(); app.ui.sel = i; app.ui.panel=null; app.render(); return;
    }
    if (app.ui.sel != null && app.ui.sel !== i && app.ui.panel == null && app.ui.swapMode) {
      [t.lineup[i], t.lineup[app.ui.sel]] = [t.lineup[app.ui.sel], t.lineup[i]]; app.save();
    }
    app.ui.lastTap = 'slot'; app.ui.sel = i; app.ui.panel = 'role'; app.ui.tab = 'lineup'; app.render();
  },
  bench(app, ds) {
    // 선발(피치·명단)을 먼저 누르고 바로 벤치 선수를 누르면 교체
    if (app.ui.lastTap === 'slot' && app.ui.sel != null && !app.ui.pick) {
      const i = app.ui.sel; app.tactic.lineup[i] = ds.id; app.ui.lastTap = null; app.ui.panel = null;
      app.toast('선수를 바꿨음'); app.save(); app.render(); return;
    }
    app.ui.lastTap = 'bench'; app.ui.pick = app.ui.pick === ds.id ? null : ds.id; if (app.ui.pick) app.toast('바꿀 선발 선수를 누르면 교체됨'); app.render();
  },
  closePanel(app) { app.ui.panel = null; app.ui.sel = null; app.ui.lastTap = null; app.render(); },
  backRole(app) { app.ui.panel = 'role'; app.render(); },
  detail(app) { app.ui.panel = 'detail'; app.render(); },
  profile(app, ds) { app.go('profile', { profile: ds.id, profileTeam: 'our', profileTab: 'info' }); },
  role(app, ds) {
    const t = app.tactic, i = app.ui.sel; t.roles[i] = ds.r; t.detail[i] = {};
    if (!ROLES[ds.r].duties.includes(t.duties[i])) t.duties[i] = defaultDuty(ds.r);
    app.save(); app.render();
  },
  duty(app, ds) { app.tactic.duties[app.ui.sel] = ds.d; app.save(); app.render(); },
  free(app) { const t = app.tactic, i = app.ui.sel; t.free[i] = !t.free[i]; app.save(); app.render(); },
  slider(app, ds) { app.tactic.detail[app.ui.sel][ds.k2] = +ds.value; app.save(); app.render(); },
  overlap(app, ds) { app.tactic.detail[app.ui.sel].overlap = ds.o; app.save(); app.render(); },
  resetDetail(app) { app.tactic.detail[app.ui.sel] = {}; app.save(); app.render(); },
  teamTab(app, ds) { app.ui.teamTab = ds.t; app.render(); },
  team(app, ds) { app.tactic.team[ds.k2] = +ds.value; app.save(); app.render(); },
  teamSeg(app, ds) { app.tactic.team[ds.k2] = ds.v; app.save(); app.render(); },
  teamSw(app, ds) { app.tactic.team[ds.k2] = !app.tactic.team[ds.k2]; app.save(); app.render(); },
  pmode(app, ds) { app.ui.previewMode = ds.m; app.render(); },
};
