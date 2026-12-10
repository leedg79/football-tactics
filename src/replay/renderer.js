// 2D 리플레이 — MatchLog 프레임을 캔버스에 그린다 (경기 중계와 다시보기 공용)
const L = 105, W = 68;

export function drawPitch(ctx, cw, ch, pad = 10) {
  // 비율 유지: 가로세로 같은 배율로, 가운데 정렬
  const k = Math.min((cw - pad * 2) / L, (ch - pad * 2) / W);
  const sx = k, sy = k;
  const ox = (cw - L * k) / 2, oy = (ch - W * k) / 2;
  ctx.save();
  ctx.fillStyle = '#101b28'; ctx.fillRect(0, 0, cw, ch);
  pad = 0;
  ctx.translate(ox, oy);
  // 잔디 줄무늬
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 ? '#2f6b3f' : '#2a6139';   // 잔디(어두운 화면에 맞춘 차분한 초록)
    ctx.fillRect(pad + (i * L / stripes) * sx, pad, (L / stripes) * sx + 1, W * sy);
  }
  const vg = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.3, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = vg; ctx.fillRect(pad, pad, L * sx, W * sy);
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.5;
  const X = x => pad + x * sx, Y = y => pad + y * sy;
  ctx.strokeRect(X(0), Y(0), L * sx, W * sy);
  ctx.beginPath(); ctx.moveTo(X(L / 2), Y(0)); ctx.lineTo(X(L / 2), Y(W)); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(X(L / 2), Y(W / 2), 9.15 * sx, 9.15 * sy, 0, 0, Math.PI * 2); ctx.stroke();
  for (const side of [0, 1]) {
    const gx = side ? L : 0, d = side ? -1 : 1;
    ctx.strokeRect(Math.min(X(gx), X(gx + d * 16.5)), Y(W / 2 - 20.16), 16.5 * sx, 40.32 * sy);
    ctx.strokeRect(Math.min(X(gx), X(gx + d * 5.5)), Y(W / 2 - 9.16), 5.5 * sx, 18.32 * sy);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.arc(X(gx + d * 11), Y(W / 2), 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(X(gx + d * 11), Y(W / 2), 9.15 * sx, 9.15 * sy, 0, side ? Math.PI * 0.705 : -Math.PI * 0.295, side ? Math.PI * 1.295 : Math.PI * 0.295); ctx.stroke();
    // 골문
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(side ? X(L) : X(-1.6), Y(W / 2 - 3.66), 1.6 * sx, 7.32 * sy);
    ctx.strokeRect(side ? X(L) : X(-1.6), Y(W / 2 - 3.66), 1.6 * sx, 7.32 * sy);
  }
  ctx.restore();
  return { X: x => ox + x * sx, Y: y => oy + y * sy, sx, sy };
}

function lerp(a, b, t) { return a + (b - a) * t; }

export function createReplay(canvas, log, opts = {}) {
  const ctx = canvas.getContext('2d');
  let frame = opts.start ?? 0, speed = opts.speed ?? 1, playing = false, raf = 0, last = 0;
  const fps = 10 / log.frameEvery;          // 5 프레임/초
  const roster = log.roster;
  // 교체: 슬롯별로 시점에 맞는 선수(번호·포지션)를 그림
  const subsBySlot = {}; for (const sb of log.subs || []) (subsBySlot[sb.slotE] ||= []).push(sb);
  const rosterAt = (i, tk) => { let r = roster[i]; for (const sb of subsBySlot[i] || []) if (sb.tick <= tk) r = roster[sb.in]; return r; };
  const kits = log.teams.map(t => ({ fill: t.kit || '#e6e9e8', text: t.kitText || '#202a31' }));
  if (kits[0].fill.toLowerCase() === kits[1].fill.toLowerCase()) kits[1] = { fill: '#dc8784', text: '#321f22' };
  let flash = null;
  const faceAng = [];
  const evByFrame = new Map();
  for (const e of log.events) {
    if (!['goal', 'shot', 'save', 'foul', 'offside', 'corner', 'tackle'].includes(e.type)) continue;
    const f = Math.floor(e.t / log.frameEvery); if (!evByFrame.has(f)) evByFrame.set(f, []); evByFrame.get(f).push(e);
  }

  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(3, (window.devicePixelRatio || 1) * (opts.scale ? opts.scale() : 1));
    const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return { w, h, dpr };
  }

  function draw() {
    const { w, h, dpr } = size();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const pad = 4 * dpr;
    const { X, Y, sx, sy } = drawPitch(ctx, w, h, pad);
    if (api.overlay) api.overlay(ctx, Math.round(frame), { X, Y, sx, sy, dpr });
    const f0 = Math.floor(frame), f1 = Math.min(log.nFrames - 1, f0 + 1), t = frame - f0;
    const F = log.frames, S = log.frameStride, o0 = f0 * S, o1 = f1 * S;
    const R = Math.max(6.8 * dpr, 1.7 * sx);
    // 배색: 우리 팀(홈) 파랑 원·붉은 테두리·노란 번호, 상대 흰 원·검은 테두리·검은 번호, 골키퍼는 따로
    const KIT = [{ fill: '#1f4fc4', line: '#e2303f', num: '#ffd84a' }, { fill: '#ffffff', line: '#15181d', num: '#15181d' }];
    const GKK = [{ fill: '#7a1b45', line: '#3a0c20', num: '#ffffff' }, { fill: '#e3242b', line: '#5a0b0e', num: '#ffffff' }];
    const fp = Math.max(0, f0 - 1), fn = Math.min(log.nFrames - 1, f0 + 2), op = fp * S, on = fn * S;
    const bxNow = lerp(F[o0 + 44], F[o1 + 44], t) / 10, byNow = lerp(F[o0 + 45], F[o1 + 45], t) / 10;
    // 선수 — 공 가진 선수는 맨 위에 그림
    const order = [...Array(22).keys()]; const own = F[o0 + 47]; if (own >= 0) { order.splice(order.indexOf(own), 1); order.push(own); }
    for (const i of order) {
      const x = lerp(F[o0 + i * 2], F[o1 + i * 2], t) / 10, y = lerp(F[o0 + i * 2 + 1], F[o1 + i * 2 + 1], t) / 10;
      const r = rosterAt(i, f0 * log.frameEvery), gk = r.pos === 'GK', c = (gk ? GKK : KIT)[r.team];
      // 몸 방향: 움직이면 진행 방향, 서 있으면 공 쪽 (부드럽게 돌림)
      let dx = (F[on + i * 2] - F[op + i * 2]) / 10, dy = (F[on + i * 2 + 1] - F[op + i * 2 + 1]) / 10;
      if (Math.hypot(dx, dy) < 0.6) { dx = bxNow - x; dy = byNow - y; }
      const want = Math.atan2(dy, dx), prev = faceAng[i] ?? want;
      const ang = prev + Math.atan2(Math.sin(want - prev), Math.cos(want - prev)) * 0.35; faceAng[i] = ang;
      const cx = X(x), cy = Y(y);
      ctx.beginPath(); ctx.arc(cx, cy + R * 0.22, R, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fill();
      // 방향 화살표(테두리에 붙은 작은 삼각형)
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * R * 1.5, cy + Math.sin(ang) * R * 1.5);
      ctx.lineTo(cx + Math.cos(ang + 0.55) * R * 0.92, cy + Math.sin(ang + 0.55) * R * 0.92);
      ctx.lineTo(cx + Math.cos(ang - 0.55) * R * 0.92, cy + Math.sin(ang - 0.55) * R * 0.92);
      ctx.closePath(); ctx.fillStyle = c.line; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = c.fill; ctx.fill();
      ctx.lineWidth = Math.max(1.6 * dpr, R * 0.2); ctx.strokeStyle = c.line; ctx.stroke();
      if (F[o0 + 47] === i) { ctx.beginPath(); ctx.arc(cx, cy, R + 3 * dpr, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,213,74,0.7)'; ctx.lineWidth = 2 * dpr; ctx.stroke(); }
      ctx.font = `700 ${Math.round(R * 1.1)}px "Barlow Condensed", "Arial Narrow", "Noto Sans KR", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = c.num; ctx.fillText(String(r.number), cx, cy + 0.6 * dpr);
    }
    // 공
    const bx = lerp(F[o0 + 44], F[o1 + 44], t) / 10, by = lerp(F[o0 + 45], F[o1 + 45], t) / 10, bz = lerp(F[o0 + 46], F[o1 + 46], t) / 10;
    const br = Math.max(4.3 * dpr, 0.8 * sx) * (1 + bz * 0.07);
    ctx.beginPath(); ctx.ellipse(X(bx) + bz * 1.2 * dpr, Y(by) + bz * 1.6 * dpr, br, br * 0.6, 0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
    ctx.beginPath(); ctx.arc(X(bx), Y(by) - bz * 1.2 * dpr, br, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.lineWidth = 1.6 * dpr; ctx.strokeStyle = '#202a31'; ctx.stroke();
    ctx.beginPath(); ctx.arc(X(bx), Y(by) - bz * 1.2 * dpr, br * 0.38, 0, Math.PI * 2); ctx.fillStyle = '#202a31'; ctx.fill();
    // 이벤트 문구
    const evs = evByFrame.get(f0);
    if (evs) for (const e of evs) {
      const label = { goal: '골!', shot: '슈팅', save: '선방', foul: '파울', offside: '오프사이드', corner: '코너킥', tackle: e.ok ? '태클 성공' : null }[e.type];
      if (label) flash = { label, until: frame + (e.type === 'goal' ? 20 : 6), goal: e.type === 'goal' };
    }
    if (flash && frame < flash.until) {
      ctx.font = `700 ${Math.round((flash.goal ? 26 : 15) * dpr)}px "Noto Sans KR", sans-serif`;
      const tw = ctx.measureText(flash.label).width + 22 * dpr, th = (flash.goal ? 40 : 26) * dpr;
      ctx.fillStyle = flash.goal ? 'rgba(255,213,74,0.95)' : 'rgba(8,16,30,0.8)';
      const fx = w / 2 - tw / 2, fy = 16 * dpr;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(fx, fy, tw, th, 8 * dpr) : ctx.rect(fx, fy, tw, th); ctx.fill();
      ctx.fillStyle = flash.goal ? '#2c261c' : '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(flash.label, w / 2, fy + th / 2);
    }
    opts.onFrame && opts.onFrame(frame);
  }

  function loop(ts) {
    if (!playing) return;
    if (!last) last = ts;
    const dt = Math.min(0.25, (ts - last) / 1000); last = ts;
    frame = Math.min(log.nFrames - 1, frame + dt * fps * speed);
    draw();
    if (frame >= log.nFrames - 1) { playing = false; opts.onEnd && opts.onEnd(); return; }
    raf = requestAnimationFrame(loop);
  }

  const api = {
    play() { if (playing) return; if (frame >= log.nFrames - 1) frame = 0; playing = true; last = 0; raf = requestAnimationFrame(loop); opts.onState && opts.onState(true); },
    pause() { playing = false; cancelAnimationFrame(raf); opts.onState && opts.onState(false); },
    toggle() { playing ? api.pause() : api.play(); },
    seek(f) { frame = Math.max(0, Math.min(log.nFrames - 1, f)); flash = null; draw(); },
    setSpeed(s) { speed = s; },
    get frame() { return frame; }, get playing() { return playing; }, get speed() { return speed; },
    draw,
    overlay: opts.overlay || null,
    destroy() { playing = false; cancelAnimationFrame(raf); },
  };
  draw();
  return api;
}

// 프레임 → 경기 시계 (초)
export function clockAt(log, frame) {
  const tick = frame * log.frameEvery;
  const h2 = log.halves[1]?.start ?? Infinity;
  const ts = log.timeScale || 1;   // 72분 계산 → 90분 표시
  if (tick < h2) return tick / 10 * ts;
  return 45 * 60 + (tick - h2) / 10 * ts;
}
export function fmtClock(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  if (m >= 90) return `90+${m - 89}'`;
  if (m >= 45 && sec < 45 * 60 + 1) return `45'`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// 타임라인 끌기: 누른 채 좌우로 움직이면 그 시점으로 이동
// 손가락을 막대에서 위아래로 40px 넘게 떼고 움직이면 정밀 모드(이동량 1/5)
export function attachScrub(el, rp, nFrames, onSeek, onFine) {
  if (!el || !rp) return;
  let down = false, y0 = 0, fine = false, ax = 0, af = 0;
  const W = () => el.getBoundingClientRect();
  const go = f => { f = Math.max(0, Math.min(nFrames - 1, f)); rp.seek(f); onSeek && onSeek(f); return f; };
  const at = ev => {
    const r = W(), isFine = Math.abs(ev.clientY - y0) > 40;
    if (isFine !== fine) { fine = isFine; ax = ev.clientX; af = rp.frame; onFine && onFine(fine); }
    if (fine) go(af + (ev.clientX - ax) / r.width * (nFrames - 1) * 0.2);
    else go((ev.clientX - r.left) / r.width * (nFrames - 1));
  };
  el.addEventListener('pointerdown', ev => { down = true; fine = false; y0 = ev.clientY; try { el.setPointerCapture(ev.pointerId); } catch {} at(ev); });
  el.addEventListener('pointermove', ev => { if (down) at(ev); });
  const up = ev => { down = false; if (fine) { fine = false; onFine && onFine(false); } try { el.releasePointerCapture(ev.pointerId); } catch {} };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}
