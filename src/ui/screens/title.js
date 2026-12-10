// 시작 로고 화면과 초기 메뉴(싱글 모드 · 기록)
import { esc, I } from '../dom.js';

let splashT = 0;
export const Splash = {
  render() {
    return `<div class="splash" data-a="skip"><img src="./icons/icon-512.png" alt="" class="splash-logo"><div class="splash-name">TACTICS LAB</div><div class="lbl">전술 축구</div></div>`;
  },
  after(app) { clearTimeout(splashT); splashT = setTimeout(() => { if (app.ui.screen === 'splash') app.go('title'); }, 1600); },
  leave() { clearTimeout(splashT); },
  actions: { skip(app) { app.go('title'); } },
};

export const Menu = {
  render(app) {
    const h = app.state.history || [], w = h.filter(x => x.score[0] > x.score[1]).length, d = h.filter(x => x.score[0] === x.score[1]).length;
    const logo = app.teamLogo ? `<img src="${app.teamLogo}" alt="팀 로고">` : `<img src="./icons/icon-192.png" alt="">`;
    return `<div class="title-screen">
      <div class="title-brand"><div class="team-logo" style="width:72px;height:72px">${logo}</div>
        <div><div class="splash-name" style="font-size:30px">TACTICS LAB</div><div class="lbl">${esc(app.state.our.name)} · ${h.length}경기 ${w}승 ${d}무 ${h.length - w - d}패</div></div></div>
      <div class="title-menu">
        <button class="title-btn" data-a="go" data-to="home"><span class="ti">${I.match}</span><span><b>싱글 모드</b><span class="lbl">전술을 짜고 경기를 돌려 실험</span></span>${I.chevR}</button>
        <button class="title-btn" data-a="go" data-to="records"><span class="ti">${I.data}</span><span><b>기록</b><span class="lbl">경기 리포트 · 전술별 기록</span></span>${I.chevR}</button>
      </div>
    </div>`;
  },
  actions: { go(app, ds) { app.go(ds.to, ds.to === 'records' ? { recordId: null } : {}); } },
};
