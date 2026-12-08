// 경기 실행 진입점 — playMatch(home, away, opts)
// home/away: { team, tactic } · opts: { seed, frames(리플레이 기록 여부), onProgress }
import { simulate } from '../engine/engine.js';

let worker = null, seq = 0;
const pending = new Map();

function getWorker() {
  if (worker !== null) return worker;
  try {
    worker = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      const { id, log, error, progress } = ev.data;
      const p = pending.get(id); if (!p) return;
      if (progress != null) { p.onProgress && p.onProgress(progress); return; }
      pending.delete(id);
      error ? p.reject(new Error(error)) : p.resolve(log);
    };
    worker.onerror = () => { worker = false; };
  } catch { worker = false; }
  return worker;
}

export function playMatch(home, away, opts = {}) {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const frames = opts.frames !== false;
  const payload = JSON.parse(JSON.stringify({ home, away, changes: opts.changes || [] }));
  const w = getWorker();
  if (!w) return Promise.resolve(simulate({ ...payload, seed, frames, onProgress: opts.onProgress }));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: opts.onProgress });
    w.postMessage({ id, ...payload, seed, frames });
  });
}

// 리그용 빠른 결과 (프레임 없이)
export function quickResult(home, away, seed) {
  return simulate({ home, away, seed, frames: false });
}
