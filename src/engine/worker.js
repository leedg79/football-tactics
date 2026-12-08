// 엔진 워커 — 경기 계산을 UI와 분리
import { simulate } from './engine.js';

self.onmessage = (ev) => {
  const { id, home, away, seed, frames, changes } = ev.data;
  try {
    const log = simulate({ home, away, seed, frames, changes, onProgress: p => self.postMessage({ id, progress: p }) });
    const transfer = log.frames ? [log.frames.buffer] : [];
    self.postMessage({ id, log }, transfer);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
