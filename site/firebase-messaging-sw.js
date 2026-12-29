importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyBm358fZ6QGOF5noirexkqgIXF5UijR8Ss",
  authDomain: "jobboard-notification-49405.firebaseapp.com",
  projectId: "jobboard-notification-49405",
  storageBucket: "jobboard-notification-49405.firebasestorage.app",
  messagingSenderId: "346615742223",
  appId: "1:346615742223:web:92d069b0323afef6ef887a",
  measurementId: "G-1RQEEB4JFW"
});

const messaging = firebase.messaging();
messaging.onBackgroundMessage(payload => {
  const title = payload.notification?.title || payload.data?.title || "새 채용공고가 등록됐어요";
  const options = {
    body: payload.notification?.body || payload.data?.body || "취업하잡 채용 게시판에서 확인해 보세요.",
    icon: "./icon-192.png?v=20261228",
    badge: "./badge-96.png",
    data: payload.data || {},
    tag: payload.data?.jobId || "jobboard-new-job",
    renotify: true,
    vibrate: [200, 100, 200],
    timestamp: Date.now()
  };
  self.registration.showNotification(title, options);
});

// 새 버전을 바로 쓰게 함
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(clients.claim()));

// 시연(demo.js): 리모컨과 연결한 기기에서, 화면이 가려진 동안(최대 4분 반) 대신 신호를 기다렸다가 알림을 띄움
let demoRun = 0;
const demoPut = v => caches.open("jb-demo").then(c => c.put("last", new Response(JSON.stringify(v))));
const demoGet = () => caches.open("jb-demo").then(c => c.match("last")).then(r => r ? r.json() : null).catch(() => null);
async function demoWatch(m) {
  const run = ++demoRun, until = Date.now() + 27e4;
  while (run === demoRun && Date.now() < until) {
    try {
      const last = (await demoGet() || {}).n || 0;
      const j = await (await fetch(m.api + "&g=" + last, { cache: "no-store" })).json();
      if (run !== demoRun) return;
      if (j.ok && j.n && j.n !== last) {
        await demoPut({ n: j.n, i: j.i, at: Date.now() - (j.now - j.n) });
        const note = m.notes[j.i];
        if (note) await self.registration.showNotification(note.title, note.options);
        await fetch(m.api + "&g=" + j.n, { cache: "no-store" }).catch(() => {});
        if (j.i === -2) return;
      }
    } catch (e) {}
    await new Promise(r => setTimeout(r, 2500));
  }
}
self.addEventListener("message", event => {
  const m = event.data || {};
  if (m.type === "jb-demo-watch") event.waitUntil(demoWatch(m));
  if (m.type === "jb-demo-stop") demoRun++;
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = event.notification.data?.url || "./";
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        if (target && target !== "./" && "navigate" in client) await client.navigate(target);
        return;
      }
    }
    await clients.openWindow(target);
  })());
});
