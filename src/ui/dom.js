// UI 보조 함수
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const svg = (inner, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
export const I = {
  home: svg('<path d="M4 11l8-6.5 8 6.5v8.5a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity=".18"/>'),
  squad: svg('<path d="M7.5 5.5l2.2-1.5h4.6l2.2 1.5 3 2-1.6 3-1.9-.9V19H7.5V9.6l-1.9.9L4 7.5z" fill="currentColor" fill-opacity=".18"/>'),
  tac: svg('<rect x="3.5" y="4" width="17" height="16" rx="2" fill="currentColor" fill-opacity=".18"/><path d="M3.5 12h17M12 4v16"/><circle cx="12" cy="12" r="2.6"/>'),
  match: svg('<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity=".18"/><path d="M12 7.6l3.2 2.3-1.2 3.8h-4l-1.2-3.8zM12 7.6V3.5M15.2 9.9l3.9-1.3M14 13.7l2.4 3.3M10 13.7l-2.4 3.3M8.8 9.9L4.9 8.6"/>'),
  data: svg('<rect x="4" y="12" width="3.5" height="8" rx="1" fill="currentColor" fill-opacity=".18"/><rect x="10.25" y="6" width="3.5" height="14" rx="1" fill="currentColor" fill-opacity=".18"/><rect x="16.5" y="9" width="3.5" height="11" rx="1" fill="currentColor" fill-opacity=".18"/>'),
  save: svg('<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" fill="currentColor" fill-opacity=".18"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>', 16),
  form: svg('<rect x="4" y="3.5" width="16" height="17" rx="2"/><circle cx="12" cy="7.5" r="1.3" fill="currentColor"/><circle cx="8" cy="11.5" r="1.3" fill="currentColor"/><circle cx="16" cy="11.5" r="1.3" fill="currentColor"/><circle cx="12" cy="16" r="1.3" fill="currentColor"/>', 16),
  shirt: svg('<path d="M7.5 5.5l2.2-1.5h4.6l2.2 1.5 3 2-1.6 3-1.9-.9V19H7.5V9.6l-1.9.9L4 7.5z"/>', 16),
  whistle: svg('<path d="M4 12a5 5 0 1 0 10 0V9h6V6H9a5 5 0 0 0-5 6z"/><circle cx="9" cy="12" r="1.2" fill="currentColor"/>', 16),
  flag: svg('<path d="M6 21V4M6 4h11l-2 4 2 4H6"/>', 16),
  target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/>', 16),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>', 16),
  cam: svg('<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5z" fill="currentColor" fill-opacity=".18"/><circle cx="12" cy="12.8" r="3.4"/>', 22),
  back: svg('<path d="M15 5l-7 7 7 7"/>', 16),
  left: svg('<path d="M15 5l-7 7 7 7"/>', 13),
  right: svg('<path d="M9 5l7 7-7 7"/>', 13),
  undo: svg('<path d="M9 7L4.5 11.5 9 16"/><path d="M5 11.5h9a5 5 0 0 1 0 10h-2"/>', 13),
  pencil: svg('<path d="M4 20l4-1 11-11-3-3L5 16z"/>', 12),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 13),
  play: svg('<path d="M7 5l12 7-12 7z" fill="currentColor"/>', 14),
  pause: svg('<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/>', 14),
  next: svg('<path d="M3 3l5 5-5 5M8 3l5 5-5 5"/>', 14),
  swap: svg('<path d="M4 8h13l-3-3M20 16H7l3 3"/>', 13),
  chevR: svg('<path d="M9 5l7 7-7 7"/>', 11),
  chevD: svg('<path d="M5 9l7 7 7-7"/>', 11),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor" fill-opacity=".3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 10),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>', 12),
};

export const EMBLEM = `<svg width="30" height="34" viewBox="0 0 30 34" role="img" aria-label="구단 엠블럼"><path d="M15 1l13 5v10c0 8-6 14-13 17C8 30 2 24 2 16V6z" fill="#2e2557" stroke="#ffd54a" stroke-width="1.5"/><path d="M15 7l2.2 4.5 5 .7-3.6 3.5.9 5L15 18.3 10.5 20.7l.9-5-3.6-3.5 5-.7z" fill="#ffd54a"/></svg>`;

export function stars(v, size = 10) {
  let s = '';
  for (let i = 1; i <= 5; i++) {
    const col = v >= i ? '#ffd54a' : v >= i - 0.5 ? '#ffd54a' : '#4a4178';
    const op = v >= i ? 1 : v >= i - 0.5 ? 0.5 : 1;
    s += `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z" fill="${col}" fill-opacity="${op}"/></svg>`;
  }
  return `<span class="stars" role="img" aria-label="적합도 ${v}">${s}</span>`;
}

export const POS_COLOR = { GK: '#f2b13a', DF: '#4aa3ff', MF: '#43c27a', FW: '#ff6b6b' };
export function posBadge(pos, line) {
  const c = POS_COLOR[line] || '#a58bff';
  return `<span class="badge" style="background:${c}26;border-color:${c}88;color:${c}">${esc(pos)}</span>`;
}
export function dutyTag(d) {
  const m = { att: ['공격적', '#ff9f5a'], bal: ['균형', '#d3cdee'], def: ['수비적', '#5fd0ff'] }[d] || ['-', '#8f88b8'];
  return `<span class="tag" style="background:${m[1]}22;color:${m[1]}">${m[0]}</span>`;
}
export function attrColor(v) { return v >= 105 ? '#ffd54a' : v >= 90 ? '#43c27a' : v >= 70 ? '#ffffff' : '#8f88b8'; }

// 넘치는 글자는 먼저 크기를 줄이고(최소 min px), 그래도 넘치면 말줄임
export function fitText(root, min = 8.5) {
  for (const el of root.querySelectorAll('[data-fit]')) {
    el.style.fontSize = '';
    let fs = parseFloat(getComputedStyle(el).fontSize);
    let guard = 12;
    while (el.scrollWidth > el.clientWidth + 0.5 && fs > min && guard--) { fs -= 0.5; el.style.fontSize = fs + 'px'; }
  }
}

export function miniPitchDots(points, h = 40, color = '#fff') {
  // points: [{x(길이 0~105), y(폭 0~68)}] — 세로 미니 피치, 위가 공격 방향
  const d = points.map(p => `<span class="d" style="left:${(p.y / 68 * 88 + 6).toFixed(1)}%;top:${((1 - p.x / 105) * 86 + 7).toFixed(1)}%;background:${color}"></span>`).join('');
  return `<span class="mini" style="height:${h}px"><span style="position:absolute;left:3px;right:3px;top:50%;border-top:1px solid #ffffff55"></span>${d}</span>`;
}
