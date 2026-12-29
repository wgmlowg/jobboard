/* 시연(받는 쪽): 시연 리모컨(/demo/)의 QR이나 주소로 연 기기에서만 켜짐.
 * 리모컨이 신호를 보내면 이 기기에만 시연용 가짜 공고와 알림을 띄움. 실제 공고 데이터와 다른 구독자는 건드리지 않음. */
(() => {
  const KEY = "jb-demo", BASE_ID = 999000001, MODE_MS = 12 * 36e5, POST_MS = 36e5;
  const API = ((window.JB_CONFIG || {}).qaApi || ""), ITEMS = window.JB_DEMO || [];
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
  const save = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch (e) {} };
  const box = () => caches.open("jb-demo");
  const putLast = v => box().then(c => c.put("last", new Response(JSON.stringify(v)))).catch(() => {});
  const getLast = () => box().then(c => c.match("last")).then(r => r ? r.json() : null).catch(() => null);

  const q = new URLSearchParams(location.search), code = q.get("demo");
  let me = read(), fresh = false;
  if (code !== null) {
    if (/^[A-Z2-9]{8}$/.test(code)) { fresh = !me || me.code !== code; me = { code, on: Date.now(), d: Math.random().toString(36).slice(2, 12) }; save(me); }
    else { me = null; save(null); }
    q.delete("demo"); history.replaceState(null, "", location.pathname + (String(q) ? "?" + q : ""));
  }
  if (!me || !me.code || !API || !("caches" in window) || Date.now() - me.on > MODE_MS) { save(null); return; }

  const toast = t => { const n = document.createElement("div"); n.setAttribute("role", "status"); n.textContent = t;
    Object.assign(n.style, { position: "fixed", zIndex: "99999", left: "16px", right: "16px", top: "90px", maxWidth: "480px", margin: "0 auto", padding: "14px 18px", background: "#fff", color: "#102040", borderRadius: "14px", boxShadow: "0 4px 24px #0006", fontWeight: "700", fontSize: "16px", lineHeight: "1.5" });
    n.onclick = () => n.remove(); document.body.appendChild(n); setTimeout(() => n.remove(), 6000); };
  const day = n => { const d = new Date(Date.now() + n * 864e5), z = x => String(x).padStart(2, "0"); return "" + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()); };
  let last = null, busy = false, timer = 0, reg = null;
  window.__jbDemoItem = () => {
    const t = last && ITEMS[last.i];
    if (!t || Date.now() - last.at > POST_MS) return null;
    return { id: BASE_ID + last.i, demo: 1, org: window.JB_DEMO_ORG, code: "", title: "[시연용] " + t.title, start: day(0), end: day(10), edu: "고졸", hire: "정규직", ncs: t.ncs, region: "광주", kind: "신입", n: 2, url: "",
      ed: { k: "hs", w: "고등학교 졸업(예정)자면 지원할 수 있는 공고로 만든 예시예요." }, gTags: [], certs: [], pts: [], cp: [], reqRaw: "",
      cv: { req: t.req, certs: t.certs, max: "서류 13점", rule: "같은 분야 자격증은 가장 높은 등급 1개만 인정 (예시)" } };
  };
  const sync = () => window.__jbDemoSync && window.__jbDemoSync();
  const allowed = () => "Notification" in window && Notification.permission === "granted";
  const notes = ITEMS.map((t, i) => ({ title: "[시연] 새 채용공고 · " + window.JB_DEMO_ORG, options: { body: t.title + " (시연용)", icon: "./icon-192.png?v=20261228", badge: "./badge-96.png", vibrate: [200, 100, 200], tag: "jb-demo", renotify: true, data: { url: location.origin + location.pathname + "?job=" + (BASE_ID + i) } } }));
  const api = () => API + "?demo=" + me.code + "&d=" + me.d + "&p=" + (allowed() ? 1 : 0);
  const stopAll = () => { clearTimeout(timer); me = null; save(null); last = null; sync(); };

  async function poll() {
    if (busy || !me || document.hidden) return;
    busy = true;
    try {
      // 화면이 가려진 동안 서비스 워커가 먼저 받았으면 그 공고만 보여 주고 알림은 다시 안 띄움
      const c = await getLast();
      if (c && (!last || c.n !== last.n)) { last = c; if (c.i === -2) return stopAll(); sync(); }
      const j = await (await fetch(api() + "&g=" + (last ? last.n : 0), { cache: "no-store" })).json();
      if (j.ok && me) {
        if (!last) { last = { n: j.n || 1, i: -1, at: 0 }; await putLast(last); }   // 연결하기 전에 보낸 것은 무시
        else if (j.n && j.n !== last.n) {
          last = { n: j.n, i: j.i, at: Date.now() - (j.now - j.n) }; await putLast(last);
          if (j.i === -2) return stopAll();
          sync();
          if (notes[j.i]) { if (allowed() && reg) await reg.showNotification(notes[j.i].title, notes[j.i].options); else toast("🔔 " + notes[j.i].title + " — " + notes[j.i].options.body); }
        }
      }
    } catch (e) { console.warn("시연 연결 확인 실패", e); }
    finally { busy = false; if (me && !document.hidden) { clearTimeout(timer); timer = setTimeout(poll, 2500); } }
  }
  const tell = m => reg && reg.active && reg.active.postMessage(m);
  document.addEventListener("visibilitychange", () => {
    if (!me) return;
    if (document.hidden) { clearTimeout(timer); if (allowed()) tell({ type: "jb-demo-watch", api: api(), notes }); }
    else { tell({ type: "jb-demo-stop" }); poll(); }
  });
  (async () => {
    if (fresh) await box().then(c => c.delete("last")).catch(() => {});
    if ("serviceWorker" in navigator) { try { await navigator.serviceWorker.register("./firebase-messaging-sw.js"); reg = await navigator.serviceWorker.ready; tell({ type: "jb-demo-stop" }); } catch (e) { console.warn(e); } }
    if (code !== null) toast(allowed() ? "시연 리모컨과 연결했어요. 이 기기에만 시연용 공고가 떠요." : "시연 리모컨과 연결했어요. 위의 '🔔 알림 받기'를 눌러 알림을 허용해 주세요.");
    poll();
  })();
})();
