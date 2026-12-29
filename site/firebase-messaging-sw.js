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

// 시연 모드(demo.js): 그 기기에서만 몇 초 뒤 알림을 띄움
self.addEventListener("message", event => {
  const m = event.data || {};
  if (m.type !== "jb-demo") return;
  if (event.ports[0]) event.ports[0].postMessage("ok");
  event.waitUntil(new Promise(r => setTimeout(r, Math.min(Number(m.delay) || 0, 20000)))
    .then(() => self.registration.showNotification(m.title, m.options)));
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
