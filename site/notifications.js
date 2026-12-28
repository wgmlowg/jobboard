/* Firebase Cloud Messaging setup for Jobboard (휴대폰·태블릿 웹 푸시).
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
  if (!button) return;

  const toast = (msg, ms = 10000) => {
    const n = document.createElement("div");
    n.setAttribute("role", "status");
    n.textContent = msg;
    Object.assign(n.style, { position:"fixed", zIndex:"99999", left:"16px", right:"16px", top:"90px", maxWidth:"560px", margin:"0 auto", padding:"16px 18px", background:"#fff", color:"#102040", borderRadius:"14px", boxShadow:"0 4px 24px #0006", fontWeight:"700", fontSize:"16px", lineHeight:"1.5", whiteSpace:"pre-line" });
    n.addEventListener("click", () => n.remove());
    document.body.appendChild(n);
    setTimeout(() => n.remove(), ms);
  };
  const setButton = (label, disabled = false) => { button.textContent = label; button.disabled = disabled; };

  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone === true;
  const inApp = /KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(ua);
  const supported = "serviceWorker" in navigator && "Notification" in window && "PushManager" in window;
  const BLOCKED = "이 브라우저에서 알림이 '차단'돼 있어요.\n주소창 왼쪽 자물쇠(또는 ⓘ) → 권한(사이트 설정) → 알림 '허용'으로 바꾸고 새로고침한 뒤 다시 눌러 주세요.\n휴대폰은 설정 → 애플리케이션 → Chrome(또는 삼성 인터넷) → 알림도 켜져 있어야 해요.";

  // 카카오톡·네이버 앱 안의 브라우저는 알림을 못 받음 → 진짜 브라우저로 열도록 안내
  if (inApp) {
    setButton("🔔 알림 받기");
    button.addEventListener("click", () => toast("카카오톡·네이버 앱 안에서는 알림을 받을 수 없어요.\n오른쪽 위 ⋮(또는 공유) → '다른 브라우저로 열기'로 Chrome이나 삼성 인터넷에서 열고 다시 눌러 주세요."));
    return;
  }
  // 아이폰·아이패드: 홈 화면에 추가한 앱에서만 웹 푸시 가능 (iOS 16.4 이상)
  if (isIOS && !standalone) {
    setButton("🔔 알림 받기");
    button.addEventListener("click", () => toast("아이폰·아이패드는 홈 화면에 추가해야 알림을 받을 수 있어요.\n① Safari 아래쪽 공유 버튼(□↑) → '홈 화면에 추가'\n② 홈 화면에 생긴 '취업지원부' 아이콘으로 열기\n③ 거기서 '🔔 알림 받기' 누르기 (iOS 16.4 이상)", 15000));
    return;
  }
  if (!supported) {
    setButton("🔔 알림 받기");
    button.addEventListener("click", () => toast("지금 연 브라우저는 알림을 받을 수 없어요.\n• 갤럭시: Chrome이나 삼성 인터넷 앱으로 열어 주세요 (비밀 모드·시크릿 창은 안 돼요).\n• 아이폰: Safari로 열고 공유 → '홈 화면에 추가' 한 뒤, 홈 화면 아이콘으로 열어 주세요.\n• 카카오톡·네이버에서 열었다면 '다른 브라우저로 열기'를 눌러 주세요.", 15000));
    return;
  }

  firebase.initializeApp(firebaseConfig);
  const auth = firebase.auth();
  const db = firebase.firestore();
  const messaging = firebase.messaging();

  async function register(prompt) {
    if (prompt) {
      if (Notification.permission === "denied") throw new Error(BLOCKED);
      const permission = await Notification.requestPermission();
      if (permission === "denied") throw new Error(BLOCKED);
      if (permission !== "granted") throw new Error("알림 허용 창에서 '허용'을 눌러야 알림을 받을 수 있어요.");
    }
    const credential = auth.currentUser ? { user: auth.currentUser } : await auth.signInAnonymously();
    const registration = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
    await navigator.serviceWorker.ready;
    const token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: registration });
    if (!token) throw new Error("알림 연결을 만들지 못했어요. 잠시 후 다시 시도해 주세요.");
    if (localStorage.getItem("jobboard-push-token") !== token || prompt) {
      await db.collection("users").doc(credential.user.uid).collection("tokens").doc(token)
        .set({ token, platform: /Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop", updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
      localStorage.setItem("jobboard-push-token", token);
    }
    localStorage.setItem("jobboard-push-enabled", "1");
    return registration;
  }

  async function enablePush() {
    setButton("알림 설정 중…", true);
    try {
      const reg = await register(true);
      setButton("✓ 알림 켜짐 (눌러서 시험)");
      button.onclick = () => testNote(reg);
      await testNote(reg);
    } catch (error) {
      console.error("Push setup failed:", error);
      setButton("🔔 알림 받기");
      toast(error.message || "알림 설정에 실패했어요. 잠시 후 다시 시도해 주세요.");
    }
  }

  // 알림이 실제로 울리는지 이 기기에서 바로 확인
  async function testNote(reg) {
    try {
      await (reg || await navigator.serviceWorker.ready).showNotification("알림이 켜졌어요 🔔", {
        body: "새 채용공고가 올라오면 이렇게 알려 드려요.",
        icon: "./icon-192.png?v=20261228", badge: "./badge-96.png", vibrate: [200, 100, 200], tag: "jobboard-test"
      });
      toast("시험 알림을 보냈어요. 소리나 진동이 없으면 휴대폰 설정 → 알림에서 이 브라우저 알림 소리를 켜 주세요.", 7000);
    } catch (e) { console.error(e); }
  }

  if (Notification.permission === "granted" && localStorage.getItem("jobboard-push-enabled") === "1") {
    setButton("✓ 알림 켜짐 (눌러서 시험)");
    button.addEventListener("click", () => testNote());
    // 들어올 때마다 연결을 조용히 새로 고침 (알림 연결이 바뀌어도 계속 받도록)
    register(false).catch(e => console.warn("Push refresh failed:", e));
  } else {
    if (Notification.permission === "denied") setButton("🔕 알림 차단됨");
    button.addEventListener("click", () => { if (!button.onclick) enablePush(); });
  }

  messaging.onMessage(payload => {
    const title = payload.notification?.title || payload.data?.title || "새 채용공고";
    const body = payload.notification?.body || payload.data?.body || "새로운 채용공고가 등록됐어요.";
    const data = payload.data || {};
    if (document.visibilityState === "visible") {
      const note = document.createElement("div");
      note.textContent = "🔔 " + title + " — " + body;
      Object.assign(note.style, { position:"fixed", zIndex:"99999", left:"16px", right:"16px", bottom:"16px", padding:"16px", background:"#fff", color:"#102040", borderRadius:"14px", boxShadow:"0 4px 24px #0005", fontWeight:"700" });
      note.addEventListener("click", () => { if (data.url) location.href = data.url; note.remove(); });
      document.body.appendChild(note);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      setTimeout(() => note.remove(), 8000);
    } else {
      navigator.serviceWorker.ready.then(r => r.showNotification(title, { body, icon: "./icon-192.png?v=20261228", badge: "./badge-96.png", vibrate: [200, 100, 200], data, tag: data.jobId || "jobboard-new-job" }));
    }
  });
})();
