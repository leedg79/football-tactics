// 선수 프로필 — 사진, 능력 육각형, 능력치(바로 수정), 포지션 숙련도, 이름·나이·키·주발·등번호·포지션 수정
import { esc, I, stars, posBadge, attrColor } from '../dom.js';
import { ATTR_GROUPS, ATTR_LABEL, effectiveAttr, playerOverall, lineOfPos, ATTR_MIN, ATTR_MAX } from '../../data/attributes.js';
import { POS_GROUPS, GROUP_XY, posGroup } from '../../data/formations.js';
import { fullName, shortName } from '../../data/generator.js';
import { ROLES, rolesForPos } from '../../data/roles.js';
import { roleStars, profLevel } from '../../tactics/resolve.js';
import { slotsOf } from '../../data/formations.js';
import { photosDB, shrinkImage } from '../../save/store.js';

const PROF_COL = { 숙련: '#a7c6b2', 우수: '#a0c5b0', 보통: '#c8bce9' };
const PROF_NEXT = { 숙련: 16, 우수: 13, 보통: 9, 미흡: 1, 불가: 20 };   // 누를 때마다 숙련 → 우수 → 보통 → 미흡 → 삭제 → 숙련
const MAIN_POS = { GK: 'GK', DC: 'DC', DL: 'DL', DR: 'DR', WBL: 'WBL', WBR: 'WBR', DM: 'DMC', MC: 'MC', ML: 'ML', MR: 'MR', AMC: 'AMC', AML: 'AML', AMR: 'AMR', ST: 'STC' };
const POS_NAME = { GK: '골키퍼', DC: '센터백', DL: '왼쪽 풀백', DR: '오른쪽 풀백', WBL: '왼쪽 윙백', WBR: '오른쪽 윙백', DM: '수비형 MF', MC: '중앙 MF', ML: '왼쪽 MF', MR: '오른쪽 MF', AMC: '공격형 MF', AML: '왼쪽 윙어', AMR: '오른쪽 윙어', ST: '스트라이커' };
const showPos = pos => pos === 'STC' ? 'ST' : pos;
// 편집 중 입력값 — 화면을 다시 그려도 유지
const dv = (app, k, v) => (app.ui.draft && app.ui.draft[k] != null ? app.ui.draft[k] : v);
const HEX = [['속도', ['pace', 'acceleration', 'agility']], ['마무리', ['finishing', 'longShots', 'composure']], ['기술', ['technique', 'dribbling', 'firstTouch']], ['패스', ['passing', 'vision', 'crossing']], ['신체', ['strength', 'stamina', 'balance', 'jumping']], ['수비', ['tackling', 'marking', 'positioning', 'anticipation']]];
const HEX_GK = [['반사', ['reflexes', 'agility']], ['핸들링', ['handling', 'concentration']], ['1대1', ['oneOnOne', 'rushingOut']], ['공중볼', ['aerialReach', 'jumping', 'commandArea']], ['배급', ['kicking', 'throwing', 'passing']], ['위치', ['positioning', 'anticipation', 'decisions']]];

function ctx(app) {
  const team = app.ui.profileTeam === 'opp' ? app.state.opp : app.state.our;
  const list = team.players;
  let idx = list.findIndex(p => p.id === app.ui.profile); if (idx < 0) idx = 0;
  return { team, list, idx, p: list[idx], editable: app.ui.profileTeam !== 'opp' };
}

function hexagon(p, size = 122) {
  const axes = p.pos === 'GK' ? HEX_GK : HEX;
  const vals = axes.map(([, ks]) => Math.round(ks.reduce((s, k) => s + effectiveAttr(p,k), 0) / ks.length));
  const cx = size / 2, cy = size / 2 + 2, R = size * 0.34;
  const pt = (i, r) => [cx + r * Math.sin(Math.PI * 2 * i / 6), cy - r * Math.cos(Math.PI * 2 * i / 6)];
  const poly = (r, f) => '<polygon points="' + [0, 1, 2, 3, 4, 5].map(i => pt(i, r).map(v => v.toFixed(1)).join(',')).join(' ') + `" fill="${f}" stroke="#41495e" stroke-width="1"/>`;
  let g = poly(R, '#121a22') + [0.8, 0.6, 0.4, 0.2].map(f => poly(R * f, 'none')).join('');   // 눈금 20·40·60·80·100
  for (let i = 0; i < 6; i++) { const [x, y] = pt(i, R); g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#41495e"/>`; }
  const rr = v => R * Math.max(0.06, Math.min(1, v / 100));   // 0 → 중심, 100 이상 → 끝
  g += '<polygon points="' + vals.map((v, i) => pt(i, rr(v)).map(n => n.toFixed(1)).join(',')).join(' ') + '" fill="#b3a5f155" stroke="#b3a5f1" stroke-width="1.6" stroke-linejoin="round"/>';
  vals.forEach((v, i) => { const [x, y] = pt(i, rr(v)); g += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.2" fill="#fff"/>`; });
  const lab = axes.map(([n], i) => { const [x, y] = pt(i, R + 13); return `<span style="position:absolute;left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;line-height:1.05;white-space:nowrap"><span style="font-size:9px;color:var(--sub)">${n}</span><span class="num" style="font-size:11px;font-weight:500">${vals[i]}</span></span>`; }).join('');
  return `<div style="position:relative;width:${size}px;height:${size + 4}px;margin:0 auto"><svg width="${size}" height="${size + 4}" viewBox="0 0 ${size} ${size + 4}" role="img" aria-label="능력 육각형">${g}</svg>${lab}</div>`;
}

function attrRow(app, p, key, editable) {
  const base = p.attrs[key], bonus = p.bonusAttrs?.[key] || 0, v = bonus ? `${base}+${bonus}` : base, c = attrColor(base+bonus), edited = (p.base && p.base[key] !== base) || bonus > 0;
  const ed = app.ui.editing && app.ui.editing.k === 'attr' && app.ui.editing.key === key;
  const val = ed
    ? `<input class="av" type="text" inputmode="text" maxlength="7" value="${esc(dv(app, 'attr:' + key, v))}" data-i="draft" data-d="attr:${key}" data-k="attrKey" data-blur="attrBlur" data-key="${key}" aria-label="${ATTR_LABEL[key]} 값">`
    : `<button class="av" ${editable ? `data-a="editAttr" data-key="${key}"` : 'disabled'} style="background:${c}14;color:${c};cursor:${editable ? 'pointer' : 'default'}" aria-label="${ATTR_LABEL[key]} ${v}">${v}</button>`;
  return `<div class="attr-row ${ed ? 'editing' : ''}"><span class="an">${ATTR_LABEL[key]}</span><span class="dot ${edited ? 'on' : ''}" title="${edited ? `수정한 값 (생성값 ${p.base[key]})` : ''}"></span>${val}</div>`;
}

function posPitch(p, edit) {
  const w = 112, h = 158, main = posGroup(p.pos);
  let s = `<div class="pitch v" style="width:${w}px;height:${h}px;margin:0 auto;border-radius:8px;background-size:auto"><div class="ln" style="left:4px;right:4px;top:4px;bottom:4px;border-width:1px;border-color:#ffffff60"></div><div class="ln" style="left:4px;right:4px;top:50%;border-width:1px 0 0;border-color:#ffffff60"></div>
    <div class="ln" style="left:24%;right:24%;bottom:4px;height:18px;border-width:1px;border-bottom:0;border-color:#ffffff60"></div><div class="ln" style="left:24%;right:24%;top:4px;height:18px;border-width:1px;border-top:0;border-color:#ffffff60"></div>`;
  for (const g of POS_GROUPS) {
    const lv = profLevel(p.prof[g] || 1); const c = PROF_COL[lv];
    if (!c && !edit) continue;
    const [x, y] = GROUP_XY[g];
    const look = c ? `background:${c};color:#172820;box-shadow:none`
      : lv === '미흡' ? 'background:#96a6b3;color:#202a31;opacity:.75' : 'background:#00000033;color:#ffffffaa;border:1px dashed #ffffff88';
    const ring = edit && g === main ? ';outline:1.5px solid #fff;outline-offset:1px' : '';
    s += `<${edit ? `button data-a="profCycle" data-g="${g}" aria-label="${POS_NAME[g]} ${c || lv === '미흡' ? lv : '없음'}"` : 'span'} title="${g} ${p.prof[g]} · ${lv}" style="position:absolute;left:${(y / 68 * 84 + 8).toFixed(1)}%;top:${((1 - x / 105) * 86 + 7).toFixed(1)}%;transform:translate(-50%,-50%);min-width:28px;height:15px;padding:0 4px;border-radius:8px;${look};font:700 10px/15px var(--n);text-align:center${ring}">${g}</${edit ? 'button' : 'span'}>`;
  }
  return s + '</div>';
}

function header(app, c) {
  const { p, editable, team } = c;
  const e = app.ui.editing;
  const ovr = playerOverall(p);
  const tac = team === app.state.our ? app.tactic : team.tactic;
  const slot = tac.lineup.indexOf(p.id);
  const pos = slot >= 0 ? slotsOf(tac.formation)[slot].pos : p.pos;
  const roleId = slot >= 0 ? tac.roles[slot] : rolesForPos(p.pos)[0]?.id;
  const best = rolesForPos(pos).map(r => ({ r, s: roleStars(p, r.id) })).sort((a, b) => b.s - a.s)[0];
  const num = e && e.k === 'number'
    ? `<input class="inl num" style="width:38px;height:38px;border-radius:50%;text-align:center;font-size:17px;font-weight:700" inputmode="numeric" maxlength="2" value="${esc(dv(app, 'number', p.number))}" data-i="draft" data-d="number" data-k="metaKey" data-blur="metaBlur" data-f="number" aria-label="등번호">`
    : `<button ${editable ? 'data-a="editMeta" data-f="number"' : 'disabled'} aria-label="등번호 ${p.number}${editable ? ' 수정' : ''}" style="position:relative;flex:none;padding:0;border:0;background:none"><span class="tok pl" style="position:static;transform:none;width:38px;height:38px;font-size:17px">${p.number}</span>${editable ? `<span style="position:absolute;right:-5px;bottom:-3px;width:16px;height:16px;border-radius:50%;background:#242a39;border:1px solid #41495e;color:var(--sub);display:flex;align-items:center;justify-content:center">${I.pencil}</span>` : ''}</button>`;
  const name = e && e.k === 'name'
    ? `<span style="display:flex;align-items:center;gap:4px"><input class="inl" style="width:58px;height:22px" value="${esc(dv(app, 'lastName', p.lastName))}" data-i="draft" data-d="lastName" data-k="nameKey" data-f="lastName" aria-label="성" placeholder="성"><input class="inl" style="width:90px;height:22px" value="${esc(dv(app, 'firstName', p.firstName))}" data-i="draft" data-d="firstName" data-k="nameKey" data-f="firstName" aria-label="이름" placeholder="이름">
       <label class="lbl" style="display:flex;align-items:center;gap:3px"><input type="checkbox" data-c="foreign" ${p.foreign ? 'checked' : ''}>외국인</label><button class="btn sm pri" data-a="nameOk">확인</button></span>`
    : `<span style="display:flex;align-items:center;gap:6px;min-width:0"><button ${editable ? 'data-a="editMeta" data-f="name"' : 'disabled'} class="${editable ? 'editable' : ''} ell" data-fit style="font-size:17px;font-weight:700;min-width:0;max-width:220px;text-align:left;${editable ? '' : 'border:0;background:none;padding:0;color:#fff'}" title="${esc(fullName(p))}">${esc(fullName(p))}</button>${editable ? `<span style="color:var(--dim);display:flex">${I.pencil}</span>` : ''}${posBadge(showPos(p.pos), lineOfPos(p.pos))}</span>`;
  const height = e && e.k === 'height'
    ? `<input class="inl" style="width:46px;height:18px" inputmode="numeric" maxlength="3" value="${esc(dv(app, 'height', p.height))}" data-i="draft" data-d="height" data-k="metaKey" data-blur="metaBlur" data-f="height" aria-label="키">`
    : editable ? `<button class="editable" data-a="editMeta" data-f="height">${p.height}cm</button>` : `<span>${p.height}cm</span>`;
  const age = e && e.k === 'age'
    ? `<input class="inl" style="width:34px;height:18px" inputmode="numeric" maxlength="2" value="${esc(dv(app, 'age', p.age))}" data-i="draft" data-d="age" data-k="metaKey" data-blur="metaBlur" data-f="age" aria-label="나이">`
    : editable ? `<button class="editable" data-a="editMeta" data-f="age">${p.age}세</button>` : `<span>${p.age}세</span>`;
  const pips = (label, f, n) => `<span style="display:flex;align-items:center;gap:4px;white-space:nowrap">${label}<span style="display:flex;gap:2px">${[1, 2, 3, 4, 5].map(k => `<button ${editable ? `data-a="foot" data-f="${f}" data-v="${k}"` : 'disabled'} aria-label="${label} 숙련도 ${k}" style="width:9px;height:9px;padding:0;border:0;border-radius:50%;background:${k <= n ? '#a0c5b0' : '#303747'};cursor:${editable ? 'pointer' : 'default'}"></button>`).join('')}</span></span>`;
  const cond = Math.round(p.condition ?? 100);
  return `<div class="card" style="flex:none;height:62px;padding:0 12px;display:flex;align-items:center;gap:12px">${num}
    <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px">${name}
      <span style="display:flex;align-items:center;gap:10px;font-size:11px;color:var(--sub);white-space:nowrap;overflow:hidden">${age}${height}${pips('왼발', 'footL', p.footL)}${pips('오른발', 'footR', p.footR)}</span></div>
    <div style="flex:none;display:flex;flex-direction:column;gap:3px;width:118px"><span class="lbl ell">${roleId ? esc(ROLES[roleId].name) : '-'}${slot >= 0 ? '' : ' (후보)'}</span>${roleId ? stars(roleStars(p, roleId)) : ''}<span class="lbl ell">추천 ${esc(best?.r.name || '-')} ${best?.s ?? ''}</span></div>
    <div style="flex:none;display:flex;flex-direction:column;gap:3px;width:70px"><span class="lbl">컨디션</span><span class="meter" style="height:5px"><span style="width:${cond}%;height:5px;background:linear-gradient(90deg,#a0c5b0aa,#a0c5b0)"></span></span><span class="num" style="font-weight:600;font-size:12px;color:var(--ok)">${cond}%</span></div>
    <div style="flex:none;width:50px;height:50px;border-radius:50%;background:conic-gradient(var(--yel) 0 ${Math.min(100,ovr)}%,#303747 ${Math.min(100,ovr)}% 100%);display:flex;align-items:center;justify-content:center"><span style="width:40px;height:40px;border-radius:50%;background:#191d28;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1"><b class="num" style="font-size:17px;color:var(--yel)">${ovr}</b><span style="font-size:8px;color:var(--sub)">OVR</span></span></div></div>`;
}

function photoBox(app, p, editable) {
  const src = app.photos?.[p.id];
  const input = editable ? `<input type="file" accept="image/*" data-c="photo" style="display:none" id="photoIn">` : '';
  if (src) return `<div class="photo has"><img src="${src}" alt="${esc(fullName(p))} 사진">${editable ? `<div class="ph-actions"><label class="btn sm" for="photoIn">변경</label><button class="btn sm" data-a="photoDel">${I.trash}삭제</button></div>${input}` : ''}</div>`;
  return `<div class="photo"><span style="width:36px;height:36px;border-radius:4px;background:#222737;border:1px solid #41495e;color:var(--bar);display:flex;align-items:center;justify-content:center">${I.cam}</span>
    ${editable ? `<label class="btn pri" for="photoIn">사진 추가</label>${input}<span class="lbl dim" style="text-align:center;line-height:1.35">JPG · PNG</span>` : '<span class="lbl dim">사진 없음</span>'}</div>`;
}

export function render(app) {
  const c = ctx(app), { p, list, idx, editable } = c;
  const tabs = [['info', '개요'], ['roles', '역할 적합도'], ['games', '경기 기록']].map(([k, l]) => `<button class="${app.ui.profileTab === k ? 'on' : ''}" data-a="ptab" data-t="${k}">${l}</button>`).join('');
  const top = `<div class="top"><button class="btn icon" data-a="back" aria-label="뒤로">${I.back}</button><h1>선수 프로필</h1>
    <button class="btn icon" data-a="pnav" data-d="-1" aria-label="이전 선수">${I.left}</button><span class="num" style="font-weight:600;font-size:12px;color:var(--sub);white-space:nowrap">${idx + 1} / ${list.length}</span><button class="btn icon" data-a="pnav" data-d="1" aria-label="다음 선수">${I.right}</button>
    <div class="seg" style="margin-left:6px;width:250px">${tabs}</div><span style="flex:1"></span>
    ${editable ? `<span class="chip" style="background:#2c293d55;border-color:#c8bce955;color:var(--yel)">능력치 편집 가능</span>` : `<span class="chip">${esc(c.team.name)} · 보기 전용</span>`}</div>`;
  let lower;
  if (app.ui.profileTab === 'roles') {
    const tac = c.team === app.state.our ? app.tactic : c.team.tactic;
    const slot = tac.lineup.indexOf(p.id);
    const pos = slot >= 0 ? slotsOf(tac.formation)[slot].pos : p.pos;
    const rows = rolesForPos(pos).map(r => ({ r, s: roleStars(p, r.id) })).sort((a, b) => b.s - a.s).map(({ r, s }) => `<div style="display:flex;align-items:center;gap:8px;height:22px;padding:0 6px;font-size:11px;border-radius:6px;${slot >= 0 && tac.roles[slot] === r.id ? 'background:#c8bce91c;color:var(--yel);font-weight:700' : ''}"><span class="ell" style="flex:1">${esc(r.name)}</span><span class="lbl">${esc(r.cat)}</span>${stars(s)}</div>`).join('');
    lower = `<div class="card scroll" style="flex:1;min-width:0;padding:6px 10px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:14px;align-content:start"><span class="lbl" style="grid-column:1/-1;padding-bottom:4px">${pos} 자리에서 고를 수 있는 역할 · 능력치 기준 적합도</span>${rows}</div>`;
  } else if (app.ui.profileTab === 'games') {
    const games = (app.state.history || []).filter(h => h.ratings && h.ratings[p.id] != null).slice(-12).reverse();
    lower = `<div class="card scroll" style="flex:1;min-width:0;padding:6px 10px">${games.length ? games.map(h => { const r = h.ratings[p.id]; return `<div style="display:grid;grid-template-columns:70px 1fr 50px 40px 40px;gap:8px;align-items:center;height:22px;font-size:11px"><span class="lbl">${new Date(h.at).toLocaleDateString('ko-KR')}</span><span class="ell">vs ${esc(h.opp)} ${h.score[0]}-${h.score[1]}</span><b class="num" style="color:${r.rating >= 7.5 ? 'var(--ok)' : r.rating < 6 ? 'var(--bad)' : '#fff'}">${r.rating.toFixed(1)}</b><span class="lbl">골 ${r.goals}</span><span class="lbl">도움 ${r.assists}</span></div>`; }).join('') : '<span class="lbl">아직 경기 기록이 없음</span>'}</div>`;
  } else {
    const groups = p.pos === 'GK' ? [ATTR_GROUPS[3], ATTR_GROUPS[1], ATTR_GROUPS[2]] : ATTR_GROUPS.slice(0, 3);
    const nEdited = Object.keys(p.attrs).filter(k => (p.base && p.base[k] !== p.attrs[k]) || p.bonusAttrs?.[k]).length;
    const legend = [['90+', '#c8bce9'], ['75+', '#a0c5b0'], ['60+', '#ffffff'], ['0~59', '#96a6b3']].map(([t, cc]) => `<span style="display:flex;align-items:center;gap:4px;white-space:nowrap"><span style="width:8px;height:8px;border-radius:2px;background:${cc}"></span>${t}</span>`).join('');
    const extra = `<div style="margin-top:8px;padding:6px 8px;border-radius:9px;background:#11141d88;border:1px solid #303747;display:flex;flex-direction:column;gap:6px"><span class="lbl" style="display:flex;flex-wrap:wrap;gap:4px 8px">${legend}</span><span class="lbl dim">기본 0–100 · 보너스: 100+5 입력</span>
      ${editable ? `<span class="lbl" style="display:flex;align-items:center;gap:6px"><span style="width:6px;height:6px;border-radius:50%;background:var(--yel)"></span><span style="white-space:nowrap">수정 ${nEdited}개</span><span style="flex:1"></span><button class="btn sm" data-a="revert" ${nEdited ? '' : 'disabled'}>${I.undo}되돌리기</button></span>` : ''}</div>`;
    const col = (g, ex = '') => {
      const avg = Math.round(g.keys.reduce((s, [k]) => s + effectiveAttr(p,k), 0) / g.keys.length);
      return `<div style="min-width:0;display:flex;flex-direction:column"><div style="display:flex;align-items:center;height:20px;padding:0 4px;font-size:11px;font-weight:700;border-bottom:1px solid var(--line);margin-bottom:3px">${g.label}<span style="flex:1"></span><span class="lbl dim" style="font-weight:400">평균 ${avg}</span></div>${g.keys.map(([k]) => attrRow(app, p, k, editable)).join('')}${ex}</div>`;
    };
    const pe = editable && app.ui.posEdit;
    const legendPos = Object.entries(PROF_COL).map(([t, cc]) => `<span style="display:flex;align-items:center;gap:4px;white-space:nowrap"><span style="width:8px;height:8px;border-radius:50%;background:${cc}"></span>${t}</span>`).join('');
    lower = `<div class="card" style="flex:1;min-width:0;padding:6px 10px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:12px">${col(groups[0])}${col(groups[1])}${col(groups[2], extra)}</div>
      <div class="card" style="flex:none;width:132px;padding:6px 8px;display:flex;flex-direction:column;gap:6px"><span style="display:flex;align-items:center;height:18px;font-size:11px;font-weight:700">포지션 숙련도<span style="flex:1"></span>${editable ? `<button class="btn sm ${pe ? 'pri' : ''}" style="height:18px;padding:0 6px" data-a="posEdit">${pe ? '완료' : I.pencil + '수정'}</button>` : ''}</span>${posPitch(p, pe)}${pe
        ? `<select class="inl" style="height:20px;font-size:10px;width:100%" data-c="mainPos" aria-label="주 포지션">${POS_GROUPS.map(g => `<option value="${g}" ${posGroup(p.pos) === g ? 'selected' : ''}>주 ${g} · ${POS_NAME[g]}</option>`).join('')}</select>`
        : `<span class="lbl" style="display:flex;justify-content:space-between">${legendPos}</span>`}</div>`;
  }
  const left = `<div style="flex:none;width:136px;display:flex;flex-direction:column;gap:8px">${photoBox(app, p, editable)}<div class="card" style="flex:1;min-height:0;padding:5px 6px;display:flex;flex-direction:column;align-items:center;justify-content:center"><span class="lbl" style="align-self:flex-start;font-weight:700;color:#fff">능력 분포</span>${hexagon(p)}</div></div>`;
  return top + `<div class="content">${left}<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px">${header(app, c)}<div style="flex:1;min-height:0;display:flex;gap:8px">${lower}</div></div></div>`;
}

export function after(app, root) {
  const { p } = ctx(app);
  app.photos = app.photos || {};
  if (!(p.id in app.photos)) {
    app.photos[p.id] = null;
    photosDB.get(p.id).then(v => { if (v) { app.photos[p.id] = v; if (app.ui.screen === 'profile' && app.ui.profile === p.id) app.render(); } }).catch(() => {});
  }
  const keep = app.ui.focusD && root.querySelector(`input[data-d="${app.ui.focusD}"]`);
  const inp = keep || root.querySelector('input.av, input.inl');
  if (inp && document.activeElement !== inp) { inp.focus({ preventScroll: true }); if (!(app.ui.draft && app.ui.draft[inp.dataset.d] != null)) inp.select && inp.select(); else { const n = inp.value.length; try { inp.setSelectionRange(n, n); } catch {} } }
}

function endEdit(app) { app.ui.editing = null; app.ui.draft = null; app.ui.focusD = null; }

function commitAttr(app, key, raw) {
  const { p } = ctx(app);
  const m = String(raw).trim().match(/^(\d{1,3})(?:\s*\+\s*(\d{1,3}))?$/);
  endEdit(app);
  if (!m) { app.toast('0~100 또는 100+5 형식으로 입력'); app.render(); return; }
  const n=Number(m[1]), v=Math.max(ATTR_MIN,Math.min(ATTR_MAX,n));
  p.attrs[key]=v; p.bonusAttrs ??= {}; p.bonusAttrs[key]=Number(m[2]||0)+Math.max(0,n-100);
  app.save(); app.render();
}
function commitMeta(app, f, raw) {
  const { p, team } = ctx(app);
  endEdit(app);
  const n = parseInt(String(raw).replace(/[^0-9]/g, ''), 10);
  if (!Number.isNaN(n)) {
    if (f === 'height') p.height = Math.max(150, Math.min(210, n));
    if (f === 'age') { const v = Math.max(15, Math.min(45, n)); if (v !== n) app.toast(`나이는 15~45세 사이라 ${v}세로 맞췄음`); p.age = v; }
    if (f === 'number') {
      const v = Math.max(1, Math.min(99, n));
      const dup = team.players.find(q => q !== p && q.number === v);
      if (dup) { dup.number = p.number; app.toast(`${shortName(dup)}와 등번호를 맞바꿨음`); }
      p.number = v;
    }
    app.save();
  }
  app.render();
}

export const actions = {
  back(app) { app.go(app.ui.profileFrom || 'squad'); },
  ptab(app, ds) { app.ui.profileTab = ds.t; endEdit(app); app.render(); },
  pnav(app, ds) { const { list, idx } = ctx(app); app.ui.profile = list[(idx + +ds.d + list.length) % list.length].id; endEdit(app); app.render(); },
  editAttr(app, ds) { endEdit(app); app.ui.editing = { k: 'attr', key: ds.key }; app.render(); },
  draft(app, ds) { app.ui.draft = { ...(app.ui.draft || {}), [ds.d]: ds.value }; app.ui.focusD = ds.d; },
  attrKey(app, ds, ev) {
    if (ds.key === 'Enter') { ev.preventDefault(); commitAttr(app, ev.target.dataset.key, ds.value); }
    else if (ds.key === 'Escape') { endEdit(app); app.render(); }
    else if (ds.key === 'Tab') {   // 다음 능력치로
      ev.preventDefault(); const keys = ATTR_GROUPS.flatMap(g => g.keys.map(k => k[0])); const cur = ev.target.dataset.key;
      commitAttr(app, cur, ds.value); const nx = keys[(keys.indexOf(cur) + (ev.shiftKey ? -1 : 1) + keys.length) % keys.length]; app.ui.editing = { k: 'attr', key: nx }; app.render();
    }
  },
  attrBlur(app, ds, ev) { if (app.ui.editing?.k === 'attr' && app.ui.editing.key === ev.target.dataset.key) commitAttr(app, ev.target.dataset.key, ds.value); },
  editMeta(app, ds) { endEdit(app); app.ui.editing = { k: ds.f }; app.render(); },
  metaKey(app, ds, ev) { if (ds.key === 'Enter') { ev.preventDefault(); commitMeta(app, ev.target.dataset.f, ds.value); } else if (ds.key === 'Escape') { endEdit(app); app.render(); } },
  metaBlur(app, ds, ev) { if (app.ui.editing?.k === ev.target.dataset.f) commitMeta(app, ev.target.dataset.f, ds.value); },
  nameKey(app, ds, ev) { if (ds.key === 'Enter') { ev.preventDefault(); actions.nameOk(app); } else if (ds.key === 'Escape') { endEdit(app); app.render(); } },
  nameOk(app) {
    const { p } = ctx(app); const root = app.root;
    const val = f => String(root.querySelector(`input[data-f="${f}"]`)?.value ?? app.ui.draft?.[f] ?? '').trim();
    const ln = val('lastName'), fn = val('firstName');
    if (ln) p.lastName = ln.slice(0, 20); if (fn) p.firstName = fn.slice(0, 24);
    endEdit(app); app.save(); app.render();
  },
  foreign(app, ds) { const { p } = ctx(app); p.foreign = !!ds.checked; app.save(); },
  posEdit(app) { app.ui.posEdit = !app.ui.posEdit; app.render(); },
  profCycle(app, ds) {
    const { p } = ctx(app); const g = ds.g, main = posGroup(p.pos);
    const nx = PROF_NEXT[profLevel(p.prof[g] || 1)];
    if (g === main && nx === 1) { p.prof[g] = 20; app.toast('주 포지션은 삭제할 수 없음 — 주 포지션을 먼저 바꿔야 함'); }
    else p.prof[g] = nx;
    app.save(); app.render();
  },
  mainPos(app, ds) {
    const { p } = ctx(app); const g = ds.value; if (!MAIN_POS[g]) return;
    p.pos = MAIN_POS[g]; p.prof[g] = 20; app.save(); app.toast(`주 포지션을 ${POS_NAME[g]}(${g})로 바꿨음`); app.render();
  },
  foot(app, ds) { const { p } = ctx(app); p[ds.f] = +ds.v; app.save(); app.render(); },
  revert(app) { const { p } = ctx(app); if (p.base) p.attrs = { ...p.base }; p.bonusAttrs = {}; app.save(); app.toast('생성 당시 능력치로 되돌렸음'); app.render(); },
  async photo(app, ds, ev) {
    const { p } = ctx(app); const f = ev.target.files && ev.target.files[0]; if (!f) return;
    try { const url = await shrinkImage(f); await photosDB.put(p.id, url); app.photos[p.id] = url; app.render(); }
    catch (e) { app.toast('사진을 저장하지 못했음'); }
  },
  async photoDel(app) { const { p } = ctx(app); try { await photosDB.del(p.id); } catch {} app.photos[p.id] = null; app.render(); },
};
