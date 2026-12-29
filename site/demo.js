/* 시연 모드: 발표할 때 알림 기능을 보여 주는 용도.
 * 주소 끝에 ?demo=1 을 붙여 연 기기에서만 켜짐. 가짜 공고와 알림은 그 기기에만 보이고,
 * 실제 공고 데이터(data.json)나 다른 사람의 알림에는 아무것도 보내지 않음. */
(() => {
  const KEY = "jb-demo", ID = 999000001, MODE_MS = 12 * 36e5, POST_MS = 36e5;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
  const write = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (e) {} mem = v; };
  let mem = read();
  const q = new URLSearchParams(location.search);
  if (q.get("demo") === "1") write({ on: Date.now(), at: 0 });
  if (q.has("demo")) { q.delete("demo"); history.replaceState(null, "", location.pathname + (String(q) ? "?" + q : "")); }
  if (!mem || Date.now() - mem.on > MODE_MS) { write(null); return; }

  const day = n => { const d = new Date(Date.now() + n * 864e5), z = x => String(x).padStart(2, "0"); return "" + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()); };
  const item = () => ({
    id: ID, demo: 1, org: "취업하잡 시연기업", code: "", title: "[시연용] 전기직 신입사원 채용 공고",
    start: day(0), end: day(10), edu: "고졸", hire: "정규직", ncs: "전기.전자", region: "광주", kind: "신입", n: 2, url: "",
    ed: { k: "hs", w: "고등학교 졸업(예정)자면 지원할 수 있는 공고로 만든 예시예요." },
    gTags: [], certs: [], pts: [], cp: [], reqRaw: "",
    cv: { req: ["고등학교 졸업(예정)자", "전기기능사 이상 자격증"],
      certs: [{ name: "전기 산업기사", pts: "서류 10점", note: "" }, { name: "전기·승강기·신재생에너지발전설비 기능사", pts: "서류 5점", note: "" }, { name: "한국사능력검정시험 3급 이상", pts: "서류 3점", note: "" }],
      max: "서류 13점", rule: "전기 자격증은 가장 높은 등급 1개만 인정 (예시)" }
  });
  const live = () => mem && mem.at && Date.now() >= mem.at && Date.now() - mem.at < POST_MS;
  window.__jbDemoItem = () => live() ? item() : null;
  const sync = () => window.__jbDemoSync && window.__jbDemoSync();

  const box = document.createElement("div");
  box.id = "demoBox"; box.setAttribute("role", "region"); box.setAttribute("aria-label", "시연 모드");
  box.innerHTML = '<b>시연 모드</b><small id="demoMsg" role="status">이 기기에서만 보여요</small><div><button type="button" data-w="10">10초 뒤 알림</button><button type="button" data-w="0">바로 알림</button><button type="button" data-w="off" class="q">끄기</button></div>';
  const css = document.createElement("style");
  css.textContent = "#demoBox{position:fixed;left:12px;bottom:12px;z-index:15;max-width:calc(100vw - 24px);background:#fff;color:#102040;border:2px solid #e0a100;border-radius:14px;padding:10px 12px;box-shadow:0 4px 20px #0006;font-size:15px}#demoBox small{display:block;font-size:13px;line-height:1.45;color:#5a4a10;margin:2px 0 8px}#demoBox div{display:flex;gap:6px;flex-wrap:wrap}#demoBox button{min-height:44px;padding:0 12px;border:0;border-radius:10px;background:#1a5fe0;color:#fff;font:inherit;font-weight:700;cursor:pointer}#demoBox button.q{background:#e8edf6;color:#102040}#demoBox button:disabled{opacity:.5}";
  document.head.appendChild(css); document.body.appendChild(box);
  const msg = t => { box.querySelector("#demoMsg").textContent = t; };

  // 서비스 워커에 맡기면 다른 앱을 보거나 화면을 꺼도 알림이 울림. 옛 버전이라 답이 없으면 화면에서 직접 띄움
  async function schedule(reg, sec) {
    const title = "[시연] 새 채용공고 · 취업하잡 시연기업";
    const options = { body: "전기직 신입사원 채용 공고 (시연용)", icon: "./icon-192.png?v=20261228", badge: "./badge-96.png", vibrate: [200, 100, 200],
      tag: "jb-demo", renotify: true, data: { url: location.origin + location.pathname + "?job=" + ID } };
    const ok = await new Promise(res => {
      const w = reg.active; if (!w) return res(false);
      const ch = new MessageChannel(); ch.port1.onmessage = () => res(true); setTimeout(() => res(false), 1000);
      w.postMessage({ type: "jb-demo", delay: sec * 1000, title, options }, [ch.port2]);
    });
    if (!ok) setTimeout(() => reg.showNotification(title, options), sec * 1000);
  }
  let tick = 0;
  async function fire(sec) {
    if (!("serviceWorker" in navigator) || !("Notification" in window)) return msg("이 브라우저는 알림을 못 띄워요. Chrome이나 삼성 인터넷으로 열어 주세요.");
    const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (p !== "granted") return msg("알림이 꺼져 있어요. 주소창 왼쪽 자물쇠 → 권한 → 알림을 '허용'으로 바꿔 주세요.");
    const bs = [...box.querySelectorAll("button:not(.q)")]; bs.forEach(b => b.disabled = true);
    try {
      const reg = await navigator.serviceWorker.register("./firebase-messaging-sw.js"); await navigator.serviceWorker.ready;
      await schedule(reg, sec);
      write({ on: Date.now(), at: Date.now() + sec * 1000 }); sync();
      clearInterval(tick);
      const step = () => { const s = Math.ceil((mem.at - Date.now()) / 1000);
        if (s > 0) return msg(s + "초 뒤에 울려요. 다른 화면으로 가도 돼요.");
        clearInterval(tick); sync(); bs.forEach(b => b.disabled = false); msg("알림을 보냈어요. 알림을 누르면 공고가 열려요."); };
      tick = setInterval(step, 300); step();
    } catch (e) { console.error(e); bs.forEach(b => b.disabled = false); msg("알림을 띄우지 못했어요. 새로고침하고 다시 눌러 주세요."); }
  }
  box.addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.w === "off") { clearInterval(tick); write(null); sync(); box.remove(); return; }
    fire(+b.dataset.w); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
  sync();
})();
