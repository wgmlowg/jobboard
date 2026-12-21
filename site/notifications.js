/* Firebase Cloud Messaging setup for Jobboard.
 * Public web config only. Server credentials never belong in this file.
 */
(() => {
 const firebaseConfig = {
  apiKey: "AIzaSyBm358fZ6QGOF5noirexkqgIXF5UijR8Ss",
  authDomain: "jobboard-notification-49405.firebaseapp.com",
  projectId: "jobboard-notification-49405",
  storageBucket: "jobboard-notification-49405.firebasestorage.app",
  messagingSenderId: "346615742223",
  appId: "1:346615742223:web:92d069b0323afef6ef887a",
  measurementId: "G-1RQEEB4JFW"
};
  
  const vapidKey = "BG8LRY7En2xVomOVsl0jJU_nuh145HjWKcBf1pdDmwSmBQ6IsuVxXAbJtI0GU-IoIKGXfQU4v_-2oC433rlGtZc";

  const button = document.getElementById("pushEnable");
  if (!button || !("serviceWorker" in navigator) || !("Notification" in window)) {
    if (button) { button.disabled = true; button.textContent = "이 기기에서는 알림을 지원하지 않아요"; }
    return;
  }

  firebase.initializeApp(firebaseConfig);
  const auth = firebase.auth();
  const db = firebase.firestore();
  const messaging = firebase.messaging();

  const toast = (msg) => {
    const n = document.createElement("div");
    n.setAttribute("role", "status");
    n.textContent = msg;
    Object.assign(n.style, { position:"fixed", zIndex:"99999", left:"16px", right:"16px", top:"90px", maxWidth:"560px", margin:"0 auto", padding:"16px 18px", background:"#fff", color:"#102040", borderRadius:"14px", boxShadow:"0 4px 24px #0006", fontWeight:"700", fontSize:"16px", lineHeight:"1.5" });
    n.addEventListener("click", () => n.remove());
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 9000);
  };
  const BLOCKED = "이 브라우저에서 알림이 '차단'돼 있어요. 주소창 왼쪽 자물쇠(또는 ⓘ) → 권한(사이트 설정) → 알림을 '허용'으로 바꾼 뒤 새로고침하고 다시 눌러 주세요.";

  const setButton = (label, disabled = false) => {
    button.textContent = label;
    button.disabled = disabled;
  };

  async function enablePush() {
    setButton("알림 설정 중…", true);
    try {
      if (!("PushManager" in window)) throw new Error("이 브라우저는 웹 푸시를 지원하지 않아요.");
      if (Notification.permission === "denied") throw new Error(BLOCKED);
      const permission = await Notification.requestPermission();
      if (permission === "denied") throw new Error(BLOCKED);
      if (permission !== "granted") throw new Error("알림 허용 창에서 '허용'을 눌러야 알림을 받을 수 있어요.");

      const credential = await auth.signInAnonymously();
      const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
      await navigator.serviceWorker.ready;
      const token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: registration });
      if (!token) throw new Error("푸시 토큰을 만들지 못했어요. 잠시 후 다시 시도해 주세요.");

      await db.collection("users").doc(credential.user.uid)
        .collection("tokens").doc(token)
        .set({ token, platform: /Android|iPhone|iPad/i.test(navigator.userAgent) ? "mobile" : "desktop", updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });

      setButton("✓ 이 기기 알림 켜짐", true);
      localStorage.setItem("jobboard-push-enabled", "1");
    } catch (error) {
      console.error("Push setup failed:", error);
      setButton("🔔 알림 받기");
      toast(error.message || "알림 설정에 실패했어요. 잠시 후 다시 시도해 주세요.");
    }
  }

  button.addEventListener("click", enablePush);
  if (Notification.permission === "granted" && localStorage.getItem("jobboard-push-enabled") === "1") {
    setButton("✓ 이 기기 알림 켜짐", true);
  }

  messaging.onMessage(payload => {
    const title = payload.notification?.title || payload.data?.title || "새 채용공고";
    const options = {
      body: payload.notification?.body || payload.data?.body || "새로운 채용공고가 등록됐어요.",
      icon: "./icon-192.png",
      data: payload.data || {}
    };
    if (document.visibilityState === "visible") {
      const note = document.createElement("div");
      note.textContent = title + " — " + options.body;
      Object.assign(note.style, { position:"fixed", zIndex:"99999", left:"16px", right:"16px", bottom:"16px", padding:"16px", background:"#fff", color:"#102040", borderRadius:"14px", boxShadow:"0 4px 24px #0005", fontWeight:"700" });
      note.addEventListener("click", () => { if (options.data.url) location.href = options.data.url; note.remove(); });
      document.body.appendChild(note);
      setTimeout(() => note.remove(), 8000);
    }
  });
})();
