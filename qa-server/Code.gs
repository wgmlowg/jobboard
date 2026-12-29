/**
 * 취업지원부 게시판 - 질문·답변 공용 저장소 (Google Apps Script)
 *
 * 구글 시트 하나에 질문·답변을 저장하고, 사진은 구글 드라이브 폴더에 저장합니다.
 * 모든 기기(태블릿, 휴대폰, PC)가 같은 질문·답변을 보게 됩니다.
 *
 * 누구나 쓰고 지울 수 있으며, 지우면 글 내용과 사진 파일도 함께 지웁니다.
 *
 * 설치: README의 "질문·답변 공유 설정"을 따라 하세요.
 */
const SHEET = 'QA';
const PHOTO_FOLDER = '취업지원부 게시판 사진';
const MAX_TEXT = 300, MAX_NAME = 12, MAX_IMGS = 3, MAX_IMG_BYTES = 900 * 1024;
const HEAD = ['id', 'parent', 'name', 'text', 'imgs', 'at', 'deleted'];

/** 시트에 붙은 프로젝트면 그 시트, 따로 만든 프로젝트면 '취업지원부 질문답변' 시트를 만들어 씀 */
function book_() {
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (ss) return ss;
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('SHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  ss = SpreadsheetApp.create('취업지원부 질문답변');
  p.setProperty('SHEET_ID', ss.getId());
  return ss;
}

/** 처음 한 번 실행해서 권한을 허용하고 시트를 만듦 (편집기에서 이 함수를 골라 실행) */
function setup() {
  const s = sheet_();
  savePhotoFolder_();
  cleanDeleted_(s);
  Logger.log('준비 완료: ' + s.getParent().getUrl());
}

function savePhotoFolder_() {
  const it = DriveApp.getFoldersByName(PHOTO_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(PHOTO_FOLDER);
}

function sheet_() {
  const ss = book_();
  let s = ss.getSheetByName(SHEET);
  if (!s) {
    s = ss.insertSheet(SHEET);
    s.appendRow(HEAD);
    s.setFrozenRows(1);
  }
  return s;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * 시연 리모컨(발표용): 연결 코드마다 '몇 번 공고를 언제 보냈는지'만 잠깐(최대 6시간) 기억함.
 * 글 내용은 받지 않으므로 이 길로는 정해 둔 시연용 공고만 띄울 수 있음.
 */
const DEMO_CODE = /^[A-Z2-9]{8}$/, DEMO_KEEP = 21600;
function demo_(b) {
  const code = String(b.demo || '');
  if (!DEMO_CODE.test(code)) return { ok: false, error: 'bad code' };
  const c = CacheService.getScriptCache(), k = 'demo:' + code, dk = k + ':d', now = Date.now();
  if (b.op === 'demoSend') c.put(k, JSON.stringify({ n: now, i: Math.max(0, Math.min(9, Number(b.i) || 0)) }), DEMO_KEEP);
  if (b.op === 'demoClear') c.put(k, JSON.stringify({ n: now, i: -1 }), DEMO_KEEP);
  if (b.op === 'demoEnd') c.put(k, JSON.stringify({ n: now, i: -2 }), DEMO_KEEP);
  const st = JSON.parse(c.get(k) || '{"n":0,"i":-1}'), devs = JSON.parse(c.get(dk) || '{}');
  const d = String(b.d || '').replace(/[^a-z0-9]/g, '').slice(0, 12);
  if (d) {   // 받는 기기: 연결 상태를 남김
    const me = devs[d] || {}, g = Number(b.g) || 0, p = b.p === '1' ? 1 : 0;
    if (now - (me.t || 0) > 6000 || me.g !== g || me.p !== p) {
      Object.keys(devs).forEach(x => { if (now - devs[x].t > 90000) delete devs[x]; });
      if (devs[d] || Object.keys(devs).length < 40) devs[d] = { t: now, g: g, p: p };
      c.put(dk, JSON.stringify(devs), DEMO_KEEP);
    }
    return { ok: true, n: st.n, i: st.i, now: now };
  }
  const on = Object.keys(devs).map(x => devs[x]).filter(x => now - x.t < 25000);
  return { ok: true, n: st.n, i: st.i, now: now, on: on.length, allow: on.filter(x => x.p).length, got: on.filter(x => x.g === st.n).length };
}

/** 목록: 지워지지 않은 질문과 답변 */
function doGet(e) {
  if (e && e.parameter && e.parameter.demo) return out_(demo_({ demo: e.parameter.demo, d: e.parameter.d, g: e.parameter.g, p: e.parameter.p }));
  const rows = sheet_().getDataRange().getValues().slice(1).filter(r => r[0] && !r[6]);
  const qs = {}, ans = [];
  rows.forEach(r => {
    const o = { id: String(r[0]), name: String(r[2] || '익명'), text: String(r[3] || ''),
                imgs: r[4] ? JSON.parse(r[4]) : [], at: Number(r[5]) || 0 };
    if (r[1]) ans.push([String(r[1]), o]); else qs[o.id] = Object.assign(o, { a: [] });
  });
  ans.sort((x, y) => x[1].at - y[1].at).forEach(([p, o]) => { if (qs[p]) qs[p].a.push(o); });
  return out_({ ok: true, qs: Object.values(qs) });
}

/** 쓰기: {op:'add', parent?, name, text, imgs:[dataURL]} / {op:'del', id} */
function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad json' }); }
  if (/^demo/.test(String(b.op || ''))) return out_(demo_({ op: b.op, demo: b.demo, i: b.i }));
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const s = sheet_();
    if (b.op === 'add') {
      const text = String(b.text || '').slice(0, MAX_TEXT).trim();
      const name = String(b.name || '익명').trim().slice(0, MAX_NAME) || '익명';
      const parent = b.parent ? String(b.parent) : '';
      if (parent && !findRow_(s, parent)) return out_({ ok: false, error: 'no question' });
      const imgs = (Array.isArray(b.imgs) ? b.imgs : []).slice(0, MAX_IMGS).map(savePhoto_).filter(Boolean);
      if (!text && !imgs.length) return out_({ ok: false, error: 'empty' });
      const id = Utilities.getUuid();
      // 앞에 '를 붙여 =로 시작하는 글도 수식이 아니라 글자 그대로 저장 (읽을 때는 '가 빠짐)
      const T = v => "'" + v;
      const row = s.getLastRow() + 1;
      s.getRange(row, 1, 1, HEAD.length).setValues([[id, parent, T(name), T(text || '(사진)'), JSON.stringify(imgs), Date.now(), '']]);
      return out_({ ok: true, id: id });
    }
    if (b.op === 'del') {
      const id = String(b.id || '');
      const vals = s.getDataRange().getValues();
      // 질문을 지우면 그 질문의 답변도 함께 지움
      for (let i = 1; i < vals.length; i++) {
        if (!vals[i][6] && (String(vals[i][0]) === id || String(vals[i][1]) === id)) wipe_(s, i + 1, vals[i]);
      }
      return out_({ ok: true });
    }
    return out_({ ok: false, error: 'unknown op' });
  } finally {
    lock.releaseLock();
  }
}

/** 글 한 줄을 지움: 사진은 공유를 끊고 휴지통으로, 이름·글 내용은 시트에서 비움 */
function wipe_(s, row, r) {
  photoIds_(r[4]).forEach(trash_);
  s.getRange(row, 3, 1, 5).setValues([['', '', '', r[5], 1]]);
}

function photoIds_(v) {
  return (String(v || '').match(/[?&]id=[\w-]+/g) || []).map(x => x.slice(4));
}

function trash_(id) {
  try {
    const f = DriveApp.getFileById(id);
    f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.VIEW);
    f.setTrashed(true);
  } catch (e) { Logger.log('사진 삭제 실패 ' + id + ': ' + e); }
}

/** 예전에 지운 글의 내용과, 어느 글에도 쓰이지 않는 사진을 정리 (setup을 실행하면 함께 됨) */
function cleanDeleted_(s) {
  const live = {}, vals = s.getDataRange().getValues();
  let rows = 0, files = 0;
  for (let i = 1; i < vals.length; i++) {
    if (!vals[i][6]) photoIds_(vals[i][4]).forEach(id => { live[id] = 1; });
    else if (vals[i][2] || vals[i][3] || vals[i][4]) { wipe_(s, i + 1, vals[i]); rows++; }
  }
  const it = savePhotoFolder_().getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/^qa-\d+\.jpg$/.test(f.getName()) && !live[f.getId()]) { trash_(f.getId()); files++; }
  }
  Logger.log('정리: 지운 글 ' + rows + '건, 남은 사진 ' + files + '장');
}

function findRow_(s, id) {
  return s.getDataRange().getValues().some((r, i) => i > 0 && String(r[0]) === id && !r[6]);
}

/** data:image/jpeg;base64,... 를 드라이브에 저장하고 미리보기 주소를 돌려줌 */
function savePhoto_(u) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(u || ''));
  if (!m) return null;
  const bytes = Utilities.base64Decode(m[1]);
  if (bytes.length > MAX_IMG_BYTES) return null;
  const f = savePhotoFolder_().createFile(Utilities.newBlob(bytes, 'image/jpeg', 'qa-' + Date.now() + '.jpg'));
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/thumbnail?id=' + f.getId() + '&sz=w1000';
}
