"""청년일자리 Open API에서 진행 중 공고를 받아 site/data.json 으로 저장합니다.

GEMINI_KEY 가 있으면 새 공고를 Gemini로 정리해 함께 저장합니다(없으면 건너뜀).
환경변수 ALIO_KEY 에 청년일자리 사이트에서 받은 인증키를 "받은 그대로" 넣으세요.
(풀어서 넣으면 동작하지 않습니다)

    ALIO_KEY=... python scripts/collect.py
"""
import json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta

API = "https://opendata.alio.go.kr/new/v1/recruit/list.do"
OUT = os.path.join(os.path.dirname(__file__), "..", "site", "data.json")
KST = timezone(timedelta(hours=9))

# 게시판에 올릴 직무 분야 (NCS 이름에 이 글자가 하나라도 있으면 포함)
KEEP = re.compile(r"기계|전기|정보통신|환경\.에너지|건설|경영\.회계")

TAGS = [
    ("보훈", r"취업지원대상|국가유공|보훈"), ("장애인", r"장애"),
    ("저소득", r"저소득|기초생활|수급자|한부모|차상위|취약계층"), ("북한이탈", r"북한이탈"),
    ("다문화", r"다문화"), ("자립준비청년", r"자립"), ("지역인재", r"지역인재|이전지역|지역주민"),
    ("자격증", r"자격"), ("한국사", r"한국사"), ("경력", r"경력|경험자"), ("고졸", r"고졸|특성화|마이스터"),
]
CERT = re.compile(r"[가-힣A-Za-z0-9·]{2,12}(?:기능사|산업기사|기사|기능장|기술사|복지사 ?\d급|관리사|중개사)")
HIRE = {"청년인턴(체험형)": "체험형 인턴", "청년인턴(채용형)": "채용형 인턴"}


def clean(s):
    return re.sub(r"\s+", " ", (s or "")).replace("「", "").replace("」", "").strip()


def fetch_page(key, page):
    q = urllib.parse.urlencode({"serviceKey": key, "pageNo": page, "numOfRows": 100,
                                "ongoingYn": "Y", "resultType": "json"})
    req = urllib.request.Request(f"{API}?{q}", method="POST",
                                 headers={"User-Agent": "jobboard-collector/1.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # 네트워크 오류는 두 번 더 시도
            if attempt == 2:
                raise
            time.sleep(3)


def gajeom(x):
    pc, pn = clean(x.get("prefCondCn")), clean(x.get("prefCn"))
    allt = pc + " " + pn
    if re.search(r"우대사항 없음|해당 ?없음", pc) and len(pn) < 15:
        return [], [], []
    tags = [n for n, r in TAGS if re.search(r, allt)]
    certs = []
    for c in CERT.findall(allt):
        if not re.match(r"^(국가|관련|해당|직무)", c) and c not in certs:
            certs.append(c)
    pts = []
    for s in re.split(r"(?<=[.)])\s|[-○□※o]\s", pn):
        s = re.sub(r"^[-○□※o·ㆍ\s]+", "", s.strip())
        if re.search(r"\d+ ?(%|점)", s):
            s = s[:90]
            if s not in pts:
                pts.append(s)
        if len(pts) == 2:
            break
    return tags, certs[:4], pts


# 학생들이 많이 따는 자격증 (공고 글에서 이름과 옆의 점수를 찾음)
CERT_WATCH = [
    ("한국사", r"한국사(?:능력검정(?:시험)?)?\s*(?:\(?심화\)?)?\s*\d?\s*급?\s*(?:이상)?"),
    ("컴퓨터활용능력", r"컴퓨터활용능력\s*\d?\s*급?|컴활\s*\d\s*급"),
    ("TOEIC Speaking", r"(?:TOEIC|토익)\s*(?:Speaking|스피킹)\s*(?:Lv\.?\s*\d|IM\d?|IH|AL|레벨\s*\d)?\s*(?:이상)?"),
    ("TOEIC", r"(?:TOEIC|토익)(?!\s*(?:Speaking|스피킹))\s*\d{0,3}\s*점?\s*(?:이상)?"),
    ("자격증", r"[가-힣]{2,14}(?:기능사|산업기사|기능장|기술사|기사)"),
]
PTS = re.compile(r"(\d+(?:\.\d+)?)\s*(%|점)")


def cert_points(text):
    found = []
    for _, rx in CERT_WATCH:
        for m in re.finditer(rx, text):
            name = m.group(0).strip()
            if len(name) < 3 or re.match(r"^(국가|관련|해당|직무|분야)", name):
                continue
            near = PTS.search(text[m.end():m.end() + 45])
            pts = (near.group(1) + near.group(2)) if near else ""
            if not any(f["name"] == name for f in found):
                found.append({"name": name, "pts": pts})
    return found[:12]


def edu_kind(edu, kind, text):
    """학력 표시: hs 고졸(공고에 고졸이 적힘) / any 학력무관 / univ 대졸수준 / deg 대졸 이상 / hard 경력직"""
    if kind.strip() == "경력":
        return {"k": "hard", "w": "경력직 채용이에요."}
    if not re.search(r"고졸|학력무관|중졸", edu):
        return {"k": "deg", "w": ""}
    if re.search(r"대졸\s*수준", text) and not re.search(r"고졸", edu + text):
        return {"k": "univ", "w": "공고에 대졸수준 채용이라고 적혀 있어요."}
    if re.search(r"고졸", edu) or "고졸" in text:
        return {"k": "hs", "w": ""}
    return {"k": "any", "w": ""}


def to_item(x):
    regions = [r for r in (x.get("workRgnNmLst") or "").split(",") if r]
    tags, certs, pts = gajeom(x)
    return {
        "id": x["recrutPblntSn"], "org": x.get("instNm", ""), "code": x.get("pblntInstCd", ""),
        "title": clean(x.get("recrutPbancTtl"))[:90],
        "start": x.get("pbancBgngYmd", ""), "end": x.get("pbancEndYmd", ""),
        "edu": x.get("acbgCondNmLst") or "", "hire": ",".join(HIRE.get(h, h) for h in (x.get("hireTypeNmLst") or "").split(",") if h),
        "ncs": x.get("ncsCdNmLst") or "", "region": "전국" if len(regions) > 4 else ",".join(regions),
        "ed": edu_kind(x.get("acbgCondNmLst") or "", x.get("recrutSeNm") or "",
                       " ".join(clean(x.get(k)) for k in ("aplyQlfcCn", "prefCondCn", "prefCn"))),
        "kind": x.get("recrutSeNm") or "", "n": x.get("recrutNope") or 0,
        "url": clean(x.get("srcUrl"))[:200], "replace": x.get("replmprYn") == "Y",
        "gTags": tags, "certs": certs, "pts": pts,
        "cp": cert_points(clean(x.get("prefCn")) + " " + clean(x.get("aplyQlfcCn"))),
        "reqRaw": clean(x.get("aplyQlfcCn"))[:220],
        "_raw": {k: clean(x.get(k))[:1500] for k in
                 ("aplyQlfcCn", "prefCondCn", "prefCn", "scrnprcdrMthdExpln", "disqlfcRsn")},
    }


# ---------------- 첨부 공고문(HWP/HWPX/PDF) 읽기 ----------------
DETAIL = "https://opendata.alio.go.kr/new/v1/recruit/detail.do"
EXT_CTRL = set(range(1, 10)) | {11, 12} | set(range(14, 24))


def hwp_text(data):
    """HWP 5.x 본문 글자만 뽑기 (olefile 필요)"""
    import io, olefile, struct, zlib
    ole = olefile.OleFileIO(io.BytesIO(data))
    compressed = bool(ole.openstream("FileHeader").read()[36] & 1)
    out = []
    secs = sorted([e for e in ole.listdir() if e[0] == "BodyText"], key=lambda e: int(e[1][7:] or 0))
    for e in secs:
        raw = ole.openstream(e).read()
        if compressed:
            raw = zlib.decompress(raw, -15)
        i = 0
        while i + 4 <= len(raw):
            h = struct.unpack_from("<I", raw, i)[0]; i += 4
            tag, size = h & 0x3FF, (h >> 20) & 0xFFF
            if size == 0xFFF:
                size = struct.unpack_from("<I", raw, i)[0]; i += 4
            if tag == 67:  # HWPTAG_PARA_TEXT
                w = struct.unpack_from(f"<{size // 2}H", raw, i)
                j, line = 0, []
                while j < len(w):
                    c = w[j]
                    if c in EXT_CTRL:
                        j += 8; continue
                    if c in (10, 13):
                        line.append("\n")
                    elif c >= 32:
                        line.append(chr(c))
                    j += 1
                out.append("".join(line))
            i += size
    return "\n".join(out)


def hwpx_text(data):
    import io, zipfile
    z = zipfile.ZipFile(io.BytesIO(data))
    parts = sorted(n for n in z.namelist() if re.match(r"Contents/section\d+\.xml", n))
    txt = []
    for n in parts:
        x = z.read(n).decode("utf-8", "ignore")
        x = re.sub(r"</hp:p>", "\n", x)
        txt.append(re.sub(r"<[^>]+>", "", x))
    return "\n".join(txt)


_OPENER = None


def opener():
    """브라우저처럼 사이트에 먼저 들어가 쿠키를 받은 뒤 첨부파일을 받음"""
    global _OPENER
    if _OPENER is None:
        import http.cookiejar
        _OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        _OPENER.addheaders = [("User-Agent", "Mozilla/5.0 (jobboard-collector)"),
                              ("Referer", "https://opendata.alio.go.kr/new/odaApiMng/recrutInquiryList.do")]
        try:
            _OPENER.open("https://opendata.alio.go.kr/new/odaApiMng/recrutInquiryList.do", timeout=30).read()
        except Exception as e:
            print(f"첨부파일용 사이트 접속 실패: {e}")
    return _OPENER


def notice_doc(key, sn):
    """공고문(첨부 유형 A) 한 개를 받아 (글자, PDF바이트) 로 돌려줌. 실패하면 ("", None)"""
    try:
        q = urllib.parse.urlencode({"serviceKey": key, "sn": sn, "resultType": "json"})
        with urllib.request.urlopen(urllib.request.Request(f"{DETAIL}?{q}", method="POST"), timeout=30) as r:
            files = (json.loads(r.read().decode("utf-8")).get("result") or {}).get("files") or []
        files = [f.get("file", f) for f in files]
        f = next((f for f in files if f.get("atchFileType") == "A"), None) or (files[0] if files else None)
        if not f or not f.get("url"):
            return "", None
        name = (f.get("atchFileNm") or "").lower()
        with opener().open(f["url"], timeout=60) as r:
            data = r.read(15_000_000)
        if data[:1] == b"<" or data[:15].lower().startswith(b"<!doctype"):
            print(f"공고문 대신 웹페이지가 옴 ({sn}): 첨부파일을 받을 수 없음")
            return "", None
        if name.endswith(".pdf"):
            return "", data
        if name.endswith(".hwpx"):
            return hwpx_text(data)[:40000], None
        if name.endswith(".hwp"):
            try:
                t = hwp_text(data)
            except Exception as e:
                print(f"HWP 본문 읽기 실패, 미리보기 글자로 대신 ({sn}): {e}")
                t = ""
            if len(t) < 200:  # 본문을 못 읽으면 HWP 안의 미리보기 글자(앞부분)라도 사용
                import io, olefile
                ole = olefile.OleFileIO(io.BytesIO(data))
                if ole.exists("PrvText"):
                    t = ole.openstream("PrvText").read().decode("utf-16-le", "ignore")
            return t[:40000], None
    except Exception as e:
        print(f"공고문 읽기 실패 ({sn}): {e}")
    return "", None


# ---------------- Gemini로 공고 정리 (GEMINI_KEY가 있을 때만) ----------------
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "") or "gemini-flash-latest"
# 붐빌 때(503)나 응답이 늦을 때 차례로 바꿔 써 볼 모델
GEMINI_FALLBACK = [m for m in [GEMINI_MODEL, "gemini-flash-lite-latest", "gemini-3.5-flash-lite"] if m]
AI_BUDGET = float(os.environ.get("AI_BUDGET", "420"))   # 한 번 실행에서 AI 정리에 쓸 최대 시간(초)
MAX_AI = int(os.environ.get("MAX_AI", "40"))      # 한 번 실행에 새로 정리할 최대 공고 수
AI_GAP = float(os.environ.get("AI_GAP", "6"))     # 호출 간격(초). 무료 한도에 맞춰 천천히
AI_KEYS = ("one", "more", "docs", "steps", "check")

PROMPT = """너는 특성화고 취업지원부 선생님이야. 아래 공공기관 채용공고를 고등학생이 바로 이해하도록 정리해.
규칙: 공고에 적힌 내용만 쓰고 추측하지 마. 합격 가능성, 커트라인, "안정권" 같은 판단은 절대 하지 마.
공고에 없는 내용은 "공고문 확인 필요"라고 써. 각 항목은 짧은 한 줄, 목록은 4개 이하.
특히 자격증 가점표를 꼼꼼히 찾아. 한국사능력검정시험, 컴퓨터활용능력 1·2급, TOEIC, TOEIC Speaking,
전기·신재생에너지발전설비(태양광)·설비보전·승강기·철도전기신호·반도체장비유지보수 기능사,
전기·전기공사·전자·생산자동화 산업기사 등 공고에 적힌 자격증마다 몇 점(%)인지, 어느 전형에 주는지 적어.
"기능사 이상", "상위 자격 인정", "가장 높은 1개만 인정", "자격증 가점 합계 최대 N점" 같은 규칙도 적어.
공고문에 자격증 가점이 없으면 certs는 빈 목록.
edu에는 갓 졸업하는 고등학생이 볼 학력 구분을 하나만 적어: "고졸"(고졸 전형·고졸 이상·고졸 우대가 적혀 있음), "학력무관"(제한 없음),
"대졸수준"(학력 제한이 없어도 대졸수준·대졸공채라고 적혀 있음), "조건"(모든 모집 분야가 경력·면허·전문자격·학위·만 50세 이상 등을 꼭 요구해 고졸 신입이 지원할 수 없음). 확실하지 않으면 빈 문자열.
eduWhy에는 그렇게 본 근거를 공고 문구로 짧은 한 문장.
필수 자격요건(없으면 지원 불가인 조건: 필수 자격증, 면허, 거주지, 연령, 경력 등)은 req에 따로 적어.
req에는 지원서를 낼 수 없는 조건만 적어. 점수를 매기는 항목(자격 15점, 경력 15점 등), 우대사항, 가점은 req에 절대 넣지 마.
모집 분야마다 조건이 다르면 "분야 이름: 조건"으로 나눠 적고, 조건이 없는 분야도 "제한 없음"이라고 적어.
등록 장애인·보훈 대상자만 지원할 수 있거나, 특정 날짜까지 졸업해야 하면 req 맨 앞에 적어.
자격증 분류표가 붙어 있으면 "기능사급"이라고 뭉뚱그리지 말고 표에 있는 자격증 이름을 등급별로 적고, 표에 없는 전기·승강기·신재생 등은 적지 마.
JSON으로만 답해: {"one":"한 줄 요약","req":["필수 자격요건"],"more":["서류 가점·우대 받는 조건과 정도"],"docs":["준비할 서류"],"steps":["전형 단계 순서"],"check":["꼭 확인할 점"],
"certs":[{"name":"자격증 이름(등급·점수 기준 포함, 예: 한국사능력검정시험 3급 이상)","pts":"가점(예: 서류 3점, 만점의 5%)","note":"인정 조건(예: 기능사 이상 인정)"}],
"certMax":"자격증 가점 최대치(공고에 있으면, 없으면 빈 문자열)","certRule":"중복·상위 자격 인정 규칙(있으면)","edu":"고졸|학력무관|대졸수준|조건","eduWhy":"근거"}
공고:
"""


PREV_ITEMS = []   # 직전 data.json 의 공고 (마감 공고를 이어 붙이는 데 씀)
CLOSED_DAYS = int(os.environ.get("CLOSED_DAYS", "14"))  # 마감 탭에 남길 기간(일)


def load_prev():
    """이전에 정리해 둔 결과를 다시 써서 같은 공고를 두 번 정리하지 않음"""
    prev = {}
    url = os.environ.get("SITE_URL", "").strip()
    olds = []
    if url:   # 배포된 사이트의 직전 데이터
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                olds.append(json.loads(r.read().decode("utf-8")))
        except Exception as e:
            print(f"배포된 이전 데이터를 못 불러옴(처음이면 정상): {e}")
    try:      # 저장소에 들어 있는 data.json (처음 올린 자료)
        with open(OUT, encoding="utf-8") as f:
            olds.append(json.load(f))
    except Exception:
        pass
    seen = {}
    for old in olds:
        for it in old.get("items", []):
            seen.setdefault(it.get("id"), it)
            if it.get("ai") and it["id"] not in prev:
                prev[it["id"]] = it["ai"]
    PREV_ITEMS[:] = list(seen.values())
    return prev


def gemini(key, item, doc_text="", pdf=None):
    last = None
    for model in GEMINI_FALLBACK:
        try:
            return gemini_one(key, item, doc_text, pdf, model)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 503):
                last = e; continue          # 붐빔 → 다음 모델
            raise
        except (TimeoutError, OSError) as e:
            last = e; continue              # 시간 초과 → 다음 모델
    raise last


def gemini_one(key, item, doc_text, pdf, model):
    info = {"기관": item["org"], "제목": item["title"], "접수": f'{item["start"]}~{item["end"]}',
            "학력": item["edu"], "고용형태": item["hire"], "직무분야": item["ncs"], "근무지": item["region"],
            "채용구분": item["kind"], "인원": item["n"], **item["_raw"]}
    if doc_text:
        info["첨부 공고문"] = doc_text
    parts = [{"text": PROMPT + json.dumps(info, ensure_ascii=False)}]
    if pdf:
        import base64
        parts.append({"inline_data": {"mime_type": "application/pdf", "data": base64.b64encode(pdf).decode()}})
    body = {"contents": [{"parts": parts}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2}}
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        data=json.dumps(body).encode("utf-8"), method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=75) as r:
        j = json.loads(r.read().decode("utf-8"))
    t = j["candidates"][0]["content"]["parts"][0]["text"]
    m = re.search(r"\{[\s\S]*\}", t)
    a = json.loads(m.group(0) if m else t)
    out = {"one": str(a.get("one", ""))[:120]}
    for k in AI_KEYS[1:]:
        v = a.get(k) or []
        out[k] = [str(x)[:120] for x in (v if isinstance(v, list) else [v])][:4]
    out["certs"] = [{"name": str(c.get("name", ""))[:220], "pts": str(c.get("pts", ""))[:120], "note": str(c.get("note", ""))[:200]}
                    for c in (a.get("certs") or []) if isinstance(c, dict) and c.get("name")][:18]
    out["req"] = [str(x)[:120] for x in (a.get("req") or [])][:5]
    out["certMax"] = str(a.get("certMax") or "")[:80]
    out["certRule"] = str(a.get("certRule") or "")[:120]
    out["edu"] = str(a.get("edu") or "")[:10]
    out["eduWhy"] = str(a.get("eduWhy") or "")[:90]
    out["v"] = 2
    out["nl"] = 1   # 자격증 이름을 자르지 않고 저장한 결과
    return out


def cut_off(ai):
    """예전에 자격증 이름·점수가 60자(설명 80자)에서 잘린 결과인지"""
    return not ai.get("nl") and any(len(c.get("name", "")) >= 60 or len(c.get("pts", "")) >= 60 or len(c.get("note", "")) >= 80
                                    for c in ai.get("certs") or [])


def add_ai(items):
    key = os.environ.get("GEMINI_KEY", "").strip()
    prev = load_prev()
    done = new = 0
    for it in items:
        if it["id"] in prev and prev[it["id"]].get("v") == 2:
            it["ai"] = prev[it["id"]]
            done += 1
    if not key:
        print("GEMINI_KEY가 없어 새 공고 AI 정리는 건너뜀")
        return
    todo = sorted([it for it in items if "ai" not in it or cut_off(it["ai"])], key=lambda it: ("ai" in it, it["end"]))[:MAX_AI]
    t0 = time.time()
    for it in todo:   # 마감 가까운 공고부터
        if time.time() - t0 > AI_BUDGET:
            print(f"AI 정리 시간({AI_BUDGET:.0f}초)을 다 써서 나머지는 다음 실행 때 이어서 합니다")
            break
        try:
            txt, pdf = notice_doc(os.environ.get("ALIO_KEY", "").strip(), it["id"])
            old = it.get("ai")
            if old and not txt and not pdf:
                continue          # 다시 정리하는 건데 공고문을 못 읽었으면 예전 결과를 그대로 둠
            got = gemini(key, it, txt, pdf)
            if old and old.get("certs") and not got.get("certs"):
                got["certs"] = old["certs"]
            it["ai"] = got
            new += 1
        except urllib.error.HTTPError as e:
            body = e.read()[:300]
            print(f"Gemini 오류 {e.code} ({it['id']}): {body!r}")
            if e.code in (401, 403, 404) or (e.code == 400 and b"API key" in body):
                print("Gemini 키 또는 모델 이름 문제라 AI 정리를 멈춥니다. GEMINI_KEY Secret을 확인하세요.")
                break
            if e.code == 429:
                time.sleep(30)
        except Exception as e:
            print(f"정리 실패 ({it['id']}): {e}")
        time.sleep(AI_GAP)
    left = sum(1 for it in items if "ai" not in it)
    print(f"AI 정리: 재사용 {done}건, 새로 {new}건, 남은 {left}건(다음 실행 때 이어서)")


def merge_edu(items):
    """학력 표시 확정: 직접 확인한 site/edu.json > Gemini가 공고문에서 찾은 것 > 공고 정보"""
    try:
        with open(os.path.join(os.path.dirname(OUT), "edu.json"), encoding="utf-8") as f:
            fix = json.load(f)
    except FileNotFoundError:
        fix = {}
    names = {"고졸": "hs", "대졸수준": "univ", "조건": "hard"}
    for it in items:
        a = it.get("ai") or {}
        if str(it.get("id")) in fix:
            f = dict(fix[str(it["id"])])
            rq = f.pop("req", None)
            if rq:
                it["rq"] = rq          # 원문과 대조해 고친 필수 자격요건
            if f.get("k"):
                it["ed"] = {**f, "c": 1}
        if (it.get("ed") or {}).get("c") == 1:
            continue
        if a.get("edu") in names and (it.get("ed") or {}).get("k") in ("any", "hs"):
            it["ed"] = {"k": names[a["edu"]], "w": a.get("eduWhy") or ""}


def merge_links(items):
    """회사 첫 화면만 적힌 공고는 회사의 채용공고 화면(site/links.json)으로 바꿈"""
    try:
        with open(os.path.join(os.path.dirname(OUT), "links.json"), encoding="utf-8") as f:
            lk = json.load(f)
    except FileNotFoundError:
        return
    for it in items:
        one = lk.get("id", {}).get(str(it.get("id")))
        if one:
            it["url"], it["lk"] = one, "post"
            continue
        # 도메인만 있는 주소(회사 첫 화면)일 때만 바꿈
        if re.fullmatch(r"(https?://)?[\w-]+(\.[\w-]+)+(:\d+)?/*", (it.get("url") or "").strip()):
            org = re.sub(r"\(.*?\)|\s", "", it.get("org") or "")
            if lk.get("org", {}).get(org):
                it["url"], it["lk"] = lk["org"][org], "list"


def merge_cv(items):
    """Claude가 공고문을 직접 읽고 확인한 내용(site/cv.json)이 있으면 붙임"""
    try:
        with open(os.path.join(os.path.dirname(OUT), "cv.json"), encoding="utf-8") as f:
            cv = json.load(f)
    except FileNotFoundError:
        return
    for it in items:
        if str(it.get("id")) in cv and isinstance(cv[str(it["id"])], dict):
            it["cv"] = cv[str(it["id"])]


def keep_old(why):
    """공고 API가 안 될 때: 직전 데이터를 그대로 두고 사이트 화면 수정은 배포되게 함"""
    print(f"::warning::{why} → 직전 공고 데이터를 그대로 쓰고 사이트만 다시 배포합니다.")
    old = None
    url = os.environ.get("SITE_URL", "").strip()
    if url:
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                old = json.loads(r.read().decode("utf-8"))
        except Exception as e:
            print(f"배포된 데이터도 못 불러옴: {e}")
    if not old or not old.get("items"):
        try:
            with open(OUT, encoding="utf-8") as f:
                old = json.load(f)
        except Exception:
            sys.exit("직전 데이터도 없어서 배포를 멈춥니다.")
    merge_cv(old["items"])
    merge_links(old["items"])
    merge_edu(old["items"])
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(old, f, ensure_ascii=False, separators=(",", ":"))
    print(f"직전 데이터 {len(old['items'])}건(갱신 {old.get('updated')})으로 배포")
    sys.exit(0)


def main():
    key = os.environ.get("ALIO_KEY", "").strip()
    if not key:
        sys.exit("ALIO_KEY 환경변수가 비어 있습니다.")
    seen, items, total, page = set(), [], None, 1
    while True:
        try:
            j = fetch_page(key, page)
        except Exception as e:
            keep_old(f"공고 API 연결 실패({type(e).__name__})")
        if "result" not in j:
            keep_old(f"API 오류: {j.get('resultMsg') or j}")
        total = j.get("totalCount", 0)
        rows = j.get("result") or []
        for x in rows:
            sn = x.get("recrutPblntSn")
            if sn in seen:          # 중복 공고 방지
                continue
            seen.add(sn)
            if KEEP.search(x.get("ncsCdNmLst") or ""):
                items.append(to_item(x))
        if not rows or len(seen) >= total or page >= 30:
            break
        page += 1
    if not items:
        keep_old("받은 공고가 0건")
    add_ai(items)
    # 진행 중 목록에서 빠진 공고 중 최근 CLOSED_DAYS일 안에 마감된 것은 마감 탭에 남김
    cut = (datetime.now(KST) - timedelta(days=CLOSED_DAYS)).strftime("%Y%m%d")
    today = datetime.now(KST).strftime("%Y%m%d")
    have = {it["id"] for it in items}
    kept = [it for it in PREV_ITEMS if it.get("id") not in have and cut <= str(it.get("end", "")) < today]
    items.extend(kept)
    print(f"마감 공고 {len(kept)}건을 마감 탭에 남김 (최근 {CLOSED_DAYS}일)")
    merge_cv(items)
    merge_links(items)
    merge_edu(items)
    for it in items:
        it.pop("_raw", None)
    data = {"updated": datetime.now(KST).strftime("%Y-%m-%d %H:%M"), "total": total, "items": items}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"진행 중 {total}건 중 {len(items)}건 저장 → {OUT}")


if __name__ == "__main__":
    main()
