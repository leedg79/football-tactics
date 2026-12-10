// 저장 — 팀·전술·설정은 localStorage, 경기 기록과 선수 사진은 IndexedDB
const KEY = 'footballTactics.v1';

export function loadState() {
  try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch { return null; }
}
export function saveState(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}
export function clearState() { try { localStorage.removeItem(KEY); } catch {} }

// ── IndexedDB ──
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('IndexedDB 없음'));
    const r = indexedDB.open('footballTactics', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('matches')) d.createObjectStore('matches', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store);
    const req = fn(s);
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
  });
}

export const matchesDB = {
  put: (rec) => tx('matches', 'readwrite', s => s.put(rec)),
  get: (id) => tx('matches', 'readonly', s => s.get(id)),
  del: (id) => tx('matches', 'readwrite', s => s.delete(id)),
};
export const rostersDB = {   // 저장한 로스터 목록(선수 전체 정보) — localStorage 한도를 피하려고 IndexedDB에 둠
  all: async () => (await tx('photos', 'readonly', s => s.get('__rosters__'))) || [],
  set: (list) => tx('photos', 'readwrite', s => s.put(list, '__rosters__')),
};
export const photosDB = {
  put: (playerId, dataUrl) => tx('photos', 'readwrite', s => s.put(dataUrl, playerId)),
  get: (playerId) => tx('photos', 'readonly', s => s.get(playerId)),
  del: (playerId) => tx('photos', 'readwrite', s => s.delete(playerId)),
};

// 사진은 긴 변 480px로 줄여 JPEG로 저장
export function shrinkImage(file, max = 480, type = 'image/jpeg') {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(type, 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없음')); };
    img.src = url;
  });
}
