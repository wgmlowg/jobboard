/**
 * 취업지원부 게시판 - 질문·답변 공용 저장소 (Google Apps Script)
 *
 * 구글 시트 하나에 질문·답변을 저장하고, 사진은 구글 드라이브 폴더에 저장합니다.
 * 모든 기기(태블릿, 휴대폰, PC)가 같은 질문·답변을 보게 됩니다.
 *
 * 삭제: 선생님(비밀번호 확인) 또는 글쓴 사람만 할 수 있고, 지우면 글 내용과 사진 파일도 함께 지웁니다.
 * 선생님 비밀번호: 코드에 적지 말고 [프로젝트 설정 > 스크립트 속성]에 TEACHER_PW 로 넣으세요.
 *
 * 설치: README의 "질문·답변 공유 설정"을 따라 하세요.
 */
const SHEET = 'QA';
const PHOTO_FOLDER = '취업지원부 게시판 사진';
const MAX_TEXT = 300, MAX_NAME = 12, MAX_IMGS = 3, MAX_IMG_BYTES = 900 * 1024;
const HEAD = ['id', 'parent', 'name', 'text', 'imgs', 'at', 'deleted', 'teacher', 'key'];
const LOGIN_SEC = 3600, MAX_FAIL = 10, LOCK_SEC = 600;
// 선생님으로 오해할 수 있는 이름은 비밀번호를 확인한 사람만 쓸 수 있음
const RESERVED = /선생|쌤|교사|교장|교감|담임|취업지원부|취업하잡|관리자|운영자|admin|teacher/i;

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
  if (s.getRange(1, 9).getValue() !== 'key') s.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);
  return s;
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** 목록: 지워지지 않은 질문과 답변 */
function doGet() {
  const rows = sheet_().getDataRange().getValues().slice(1).filter(r => r[0] && !r[6]);
  const qs = {}, ans = [];
  rows.forEach(r => {
    const o = { id: String(r[0]), name: String(r[2] || '익명'), text: String(r[3] || ''),
                imgs: r[4] ? JSON.parse(r[4]) : [], at: Number(r[5]) || 0, t: r[7] ? 1 : 0 };
    if (r[1]) ans.push([String(r[1]), o]); else qs[o.id] = Object.assign(o, { a: [] });
  });
  ans.sort((x, y) => x[1].at - y[1].at).forEach(([p, o]) => { if (qs[p]) qs[p].a.push(o); });
  return out_({ ok: true, qs: Object.values(qs) });
}

/**
 * 쓰기: {op:'add', parent?, name, text, imgs:[dataURL], key, tok?} / {op:'del', id, key?, tok?} / {op:'login', pw}
 * key: 글쓴 기기가 만든 임의의 값(시트에는 해시만 저장), tok: 선생님 확인 후 받은 1시간짜리 표
 */
function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad json' }); }
  if (b.op === 'login') return out_(login_(b.pw));
  const teacher = isTeacher_(b.tok);
  if (b.tok && !teacher) return out_({ ok: false, error: 'expired' });
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const s = sheet_();
    if (b.op === 'add') {
      const text = String(b.text || '').slice(0, MAX_TEXT).trim();
      const name = String(b.name || '익명').replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim().slice(0, MAX_NAME) || '익명';
      if (!teacher && RESERVED.test(name.replace(/\s/g, ''))) return out_({ ok: false, error: 'reserved name' });
      const parent = b.parent ? String(b.parent) : '';
      if (parent && !findRow_(s, parent)) return out_({ ok: false, error: 'no question' });
      const imgs = (Array.isArray(b.imgs) ? b.imgs : []).slice(0, MAX_IMGS).map(savePhoto_).filter(Boolean);
      if (!text && !imgs.length) return out_({ ok: false, error: 'empty' });
      const id = Utilities.getUuid();
      const key = /^[0-9a-f]{32}$/.test(String(b.key || '')) ? hash_(b.key) : '';
      // 앞에 '를 붙여 =로 시작하는 글도 수식이 아니라 글자 그대로 저장 (읽을 때는 '가 빠짐)
      const T = v => "'" + v;
      const row = s.getLastRow() + 1;
      s.getRange(row, 1, 1, HEAD.length).setValues([[id, parent, T(name), T(text || '(사진)'), JSON.stringify(imgs), Date.now(), '', teacher ? '1' : '', key]]);
      return out_({ ok: true, id: id });
    }
    if (b.op === 'del') {
      const id = String(b.id || '');
      const vals = s.getDataRange().getValues();
      const me = vals.findIndex((r, i) => i > 0 && String(r[0]) === id && !r[6]);
      if (me < 0) return out_({ ok: true });
      const mine = /^[0-9a-f]{32}$/.test(String(b.key || '')) && vals[me][8] && String(vals[me][8]) === hash_(b.key);
      if (!teacher && !mine) return out_({ ok: false, error: 'not allowed' });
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

/** 선생님 확인: 틀린 비밀번호가 이어지면 10분 동안 막음 */
function login_(pw) {
  const real = PropertiesService.getScriptProperties().getProperty('TEACHER_PW');
  if (!real) return { ok: false, error: 'no password set' };
  const c = CacheService.getScriptCache(), fail = Number(c.get('fail')) || 0;
  if (fail >= MAX_FAIL) return { ok: false, error: 'locked' };
  if (hash_(String(pw || '')) !== hash_(real)) {
    c.put('fail', String(fail + 1), LOCK_SEC);
    return { ok: false, error: 'wrong' };
  }
  c.remove('fail');
  const tok = Utilities.getUuid().replace(/-/g, '');
  c.put('T' + tok, '1', LOGIN_SEC);
  return { ok: true, tok: tok, sec: LOGIN_SEC };
}

function isTeacher_(tok) {
  return /^[0-9a-f]{32}$/.test(String(tok || '')) && CacheService.getScriptCache().get('T' + tok) === '1';
}

function hash_(v) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(v), Utilities.Charset.UTF_8)
    .map(x => ('0' + (x & 255).toString(16)).slice(-2)).join('');
}

/** 글 한 줄을 지움: 사진은 공유를 끊고 휴지통으로, 이름·글 내용은 시트에서 비움 */
function wipe_(s, row, r) {
  photoIds_(r[4]).forEach(trash_);
  s.getRange(row, 3, 1, 7).setValues([['', '', '', r[5], 1, '', '']]);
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
