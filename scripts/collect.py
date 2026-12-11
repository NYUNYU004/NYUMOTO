import concurrent.futures
import email.utils
import hashlib
import http.client
import json
import os
import re
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.robotparser import RobotFileParser

import feedparser
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "config/sources.json"
SEED = ROOT / "config/seed.json"
PUBLIC = ROOT / "site/data/feed.json"
STATE = ROOT / ".state/state.json"
STATS_CACHE = ROOT / ".state/youtube.json"
AGENT = "NYUMOTOFeed/1.0"
NOW = datetime.now(timezone.utc)
AT = NOW.isoformat(timespec="seconds")
ROUTERS = {}
HOSTS = {}
HOST_LAST_REQUEST = {}
LOCK = threading.Lock()
LOG_LOCK = threading.Lock()


class Limited(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = build_opener(NoRedirect)


def log(message):
    with LOG_LOCK:
        print(message, flush=True)


def clean(value):
    return " ".join(BeautifulSoup(str(value or ""), "html.parser").get_text(" ", strip=True).split())


def load(path, default):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temporary.replace(path)


def canonical(value):
    u = urlsplit(value)
    query = sorted((k, v) for k, v in parse_qsl(u.query, keep_blank_values=True)
                   if not k.lower().startswith("utm_") and k not in {"RSS", "fbclid", "gclid"})
    return urlunsplit((u.scheme, u.netloc.lower(), u.path, urlencode(query), ""))


def board_key(value):
    parts = urlsplit(value)
    params = dict(parse_qsl(parts.query))
    if "idx" in params and (parts.hostname or "").endswith(("ducati-korea.com","ysk.co.kr","kmnews.net")):
        host = (parts.hostname or "").removeprefix("www.")
        return (host,parts.path,params["idx"])
    return value


def https_only(value):
    u = urlsplit(value)
    if u.scheme != "https" or not u.hostname or u.username or u.password or u.port not in (None,443):
        raise Limited("허용된 HTTPS 주소만 확인합니다")
    return value


def request_once(url, headers, delay=.4):
    https_only(url)
    host = urlsplit(url).netloc
    with LOCK:
        host_lock = HOSTS.setdefault(host, threading.Lock())
    with host_lock:
        remaining = HOST_LAST_REQUEST.get(host,0) + delay - time.monotonic()
        if remaining > 0:
            time.sleep(remaining)
        HOST_LAST_REQUEST[host] = time.monotonic()
        request = Request(url, headers={"User-Agent": AGENT, **headers})
        with OPENER.open(request, timeout=9) as response:
            data = response.read(3_500_001)
            if len(data) > 3_500_000:
                raise Limited("응답 크기 한도")
            return data, response.headers


def robots(url):
    host = urlsplit(url).netloc
    with LOCK:
        pair = ROUTERS.setdefault(host, [threading.Lock(),None])
    with pair[0]:
        if pair[1] is None:
            parser = RobotFileParser()
            try:
                body, _ = request_once("https://" + host + "/robots.txt", {})
                parser.parse(body.decode("utf-8", errors="replace").splitlines())
            except HTTPError as exc:
                if exc.code not in (404,410):
                    pair[1] = False
                    raise Limited("robots.txt 확인 제한") from None
                parser.parse(["User-agent: *","Allow: /"])
            except (URLError, TimeoutError, OSError, http.client.HTTPException):
                pair[1] = False
                raise Limited("robots.txt 확인 불가") from None
            pair[1] = parser
        parser = pair[1]
        if parser is False or not parser.can_fetch(AGENT, url):
            raise Limited("robots.txt 접근 제한")
        rate = parser.request_rate(AGENT)
        interval = max(.4, parser.crawl_delay(AGENT) or 0, rate.seconds/rate.requests if rate and rate.requests else 0)
        if interval > 30:
            raise Limited("출처의 요청 간격이 수집 실행 시간 한도를 초과합니다")
        return interval


def fetch(url, headers=None, policy=True):
    headers = headers or {}
    for _ in range(4):
        gap = robots(url) if policy else .4
        for attempt in range(2):
            try:
                body, info = request_once(url, headers, gap)
                return 200, body, info, url
            except HTTPError as exc:
                if exc.code == 304:
                    return 304, b"", exc.headers, url
                if exc.code in (301,302,303,307,308) and exc.headers.get("Location"):
                    url = https_only(urljoin(url, exc.headers["Location"]))
                    break
                if exc.code in (401,403,429,451):
                    raise Limited(f"출처 접근 제한 (HTTP {exc.code})") from None
                if exc.code < 500 or attempt:
                    raise RuntimeError(f"HTTP {exc.code}") from None
            except (URLError, TimeoutError, OSError, http.client.HTTPException):
                if attempt:
                    raise RuntimeError("출처 연결 불가") from None
            time.sleep(1)
    raise Limited("리디렉션 한도")


def date_values(raw):
    value = clean(raw)
    if not value:
        return {}
    try:
        dt = datetime.fromisoformat(value.replace("Z","+00:00"))
        if dt.tzinfo:
            return {"publishedAt":dt.astimezone(timezone.utc).isoformat(timespec="seconds")}
    except ValueError:
        pass
    try:
        dt = email.utils.parsedate_to_datetime(value)
        if dt.tzinfo:
            return {"publishedAt":dt.astimezone(timezone.utc).isoformat(timespec="seconds")}
    except (ValueError, TypeError):
        pass
    match = re.search(r"(?<!\d)(20\d\d)[./년-]\s*(\d{1,2})[./월-]\s*(\d{1,2})(?!\d)",value)
    if match:
        try:
            return {"publishedDate":datetime(*map(int,match.groups())).date().isoformat()}
        except ValueError:
            pass
    for pattern in ("%d.%m.%Y","%b %d, %Y","%B %d, %Y","%d %B %Y","%B%d,%Y","%a %b %d %H:%M:%S %Y"):
        try:
            return {"publishedDate":datetime.strptime(value.strip("."),pattern).date().isoformat()}
        except ValueError:
            continue
    return {}


def tag_for(text, region):
    tags = [
        ("리콜",r"recall|리콜|무상수리|서비스 캠페인"),
        ("프로모션",r"promotion|프로모션|할인|구매 혜택"),
        ("레이싱",r"motogp|worldsbk|motocross|hard enduro|레이싱|슈퍼바이크"),
        ("행사",r"시승|페스티벌|rally|라이딩 행사|festival|이벤트|adventure tour"),
        ("기술",r"technology|rider.assist|센싱|신기술|기술 공개"),
        ("국내 출시" if region=="kr" else "신차",r"launch|unveil|world premiere|신형|출시|라인업|연식"),
        ("서비스",r"warranty|service|정비|보증|서비스"),
    ]
    return next((label for label, pattern in tags if re.search(pattern,text,re.I)),"")


def standard(raw, source):
    key = ("yt:"+raw["videoId"]) if raw.get("videoId") else canonical(raw["url"])+raw.get("identitySuffix","")
    return {
        **raw,"url":canonical(raw["url"]), "id":hashlib.sha256(key.encode()).hexdigest()[:20],
        "sourceId":source["id"], "sourceName":source["name"], "brand":source.get("brand"),
        "kind":source.get("kind","article"), "region":source["region"], "origin":source["origin"],
        "language":source.get("language","en"),
        "tag":raw.get("tag") or tag_for(raw["title"],source["region"]),
    }


def description(value,limit=260):
    value = clean(value)
    if len(value) <= limit:
        return value
    end = value.rfind(" ",0,limit)
    return value[:end if end>limit//2 else limit]+"…"


def feed_items(body, source):
    parsed = feedparser.parse(body)
    if not parsed.version:
        raise RuntimeError("피드 형식을 인식하지 못했습니다")
    result = []
    for entry in parsed.entries[:30]:
        title = clean(entry.get("title"))
        href = entry.get("link")
        if not href or not title:
            continue
        category = " ".join(tag.get("term","") for tag in entry.get("tags",[]))
        if source.get("include") and not re.search(source["include"],title+" "+category,re.I):
            continue
        record = {"title":title,"url":href,**date_values(entry.get("published") or entry.get("created"))}
        video = entry.get("yt_videoid")
        if video and re.fullmatch(r"[\w-]{11}",video):
            record["videoId"] = video
            record["image"] = "https://i.ytimg.com/vi/"+video+"/mqdefault.jpg"
            record["summary"] = description(entry.get("media_description"),420)
        elif source.get("summaryAllowed"):
            record["summary"] = description(entry.get("summary"))
        result.append(record)
    return result


def field(soup,selectors):
    for selector in selectors:
        node = soup.select_one(selector)
        if node:
            return node.get("content") or node.get("datetime") or node.get_text(" ",strip=True)
    return ""


def json_article(soup):
    queue = []
    for node in soup.select('script[type="application/ld+json"]'):
        try:
            queue.append(json.loads(node.string or ""))
        except ValueError:
            continue
    while queue:
        item = queue.pop()
        if isinstance(item,list):
            queue.extend(item)
        if isinstance(item,dict):
            if "Article" in str(item.get("@type")) or item.get("datePublished") and item.get("headline"):
                return item
            queue.extend(item.get("@graph",[]))
    return {}


def listing_date(neighbor):
    if not neighbor:
        return {}
    date = field(neighbor,["time[datetime]","time",".date",".board-date",".news-date","td:last-child"])
    if date:
        found = date_values(date)
        if found:
            return found
    text = neighbor.get_text(" ",strip=True)
    for pattern in [r"20\d\d[./년-]\s*\d{1,2}[./월-]\s*\d{1,2}",r"\b\d{2}\.\d{2}\.20\d\d",r"[A-Z][a-z]+ ?\d{1,2}, ?20\d\d"]:
        match = re.search(pattern,text)
        if match:
            return date_values(match[0])
    return {}


def html_items(body, base, source, known):
    soup = BeautifulSoup(body,"html.parser")
    links = []
    seen = set()
    for anchor in soup.select(source.get("anchor","a[href]")):
        href = urljoin(base,anchor.get("href",""))
        if urlsplit(href).netloc != urlsplit(base).netloc and urlsplit(href).netloc not in source.get("linkedHosts",[]):
            continue
        if not re.search(source["pattern"],href,re.I):
            continue
        href = canonical(href)
        label = clean(anchor.get_text(" ",strip=True) or anchor.get("aria-label"))
        nested_title = anchor.select_one("h2,h3,h4,.title,.tit,.subject")
        if nested_title:
            label = clean(nested_title.get_text(" ",strip=True))
        holder = anchor.find_parent(["tr","li","article"]) or anchor.parent
        context = clean(holder.get_text(" ",strip=True)) if holder else label
        if source.get("include") and not re.search(source["include"],context,re.I):
            continue
        if source.get("titleInclude") and not re.search(source["titleInclude"],label,re.I):
            continue
        if source.get("titleExclude") and re.search(source["titleExclude"],label,re.I):
            continue
        if href in seen:
            continue
        seen.add(href)
        links.append((href,label,listing_date(holder)))
        if len(links) >= source.get("limit",18):
            break
    if not links:
        raise RuntimeError("게시물 링크를 확인하지 못했습니다")
    result = []
    detail_calls = 0
    for href,label,published in links:
        if href in known:
            continue
        if detail_calls >= source.get("detailLimit",4):
            break
        if source.get("detail",True):
            detail_calls += 1
            try:
                _, document, _, _ = fetch(href)
                detail = BeautifulSoup(document,"html.parser")
                info = json_article(detail)
                candidate = clean(info.get("headline") or field(detail,["h1","meta[property='og:title']"]))
                if candidate and len(candidate)>7:
                    label = candidate
                published = date_values(info.get("datePublished") or field(detail,[
                    "meta[property='article:published_time']","meta[name='datePublished']","[itemprop='datePublished']","article time","main time"
                ])) or published
            except (RuntimeError, Limited):
                if not label or len(label)<9 or label.endswith(("…","...")):
                    continue
        if label and len(label)>8 and label.lower() not in {"read more","learn more","자세히 보기","더 알아보기"}:
            date_suffix = re.search(r"\b[A-Z][a-z]+ ?\d{1,2}, ?20\d\d$",label)
            if date_suffix and not published:
                published = date_values(date_suffix[0])
            if date_suffix and published:
                label = label[:date_suffix.start()].rstrip()
            result.append({"title":label,"url":href,**published})
    return result, bool(links and not all(href in known or any(record["url"]==href for record in result) for href,_,_ in links))


def monitor_product(body, source, state, base):
    soup = BeautifulSoup(body,"html.parser")
    current = {}
    for prop in source["fields"]:
        nodes = soup.select(prop["selector"])
        value = clean(nodes[0].get_text(" ",strip=True)) if len(nodes)==1 else ""
        if not re.fullmatch(prop["valuePattern"],value):
            raise Limited("제품 제원 필드 확인 불가")
        current[prop["label"]] = value
    if not current:
        raise Limited("검증할 제품 제원이 설정되지 않았습니다")
    baseline = state.get("baseline")
    candidate = state.pop("candidate",None)
    if not baseline:
        state["baseline"] = current
        return []
    if baseline == current:
        return []
    if candidate != current:
        state["candidate"] = current
        return []
    changed = [f"{label} {baseline[label]} → {value}" for label,value in current.items() if baseline[label]!=value]
    state["baseline"] = current
    title = source["model"]+" 공식 제원 변경"
    return [{"url":base,"title":title,"titleKo":title,"summaryKo":" · ".join(changed),"specs":changed,
             "tag":"기술","identitySuffix":AT}]


def collect(source, previous, all_items):
    revision = hashlib.sha256(("robots-spacing-v2"+json.dumps(source,sort_keys=True)).encode()).hexdigest()[:12]
    if previous.get("revision") != revision:
        previous = {k:v for k,v in previous.items() if k in {"status","lastSuccess"}}
    state = {**previous,"lastChecked":AT,"revision":revision}
    known = {item["url"] for item in all_items.values() if item["sourceId"]==source["id"]}
    if not source.get("adapter"):
        return source["id"],{**state,"status":"disabled","note":source.get("note","자동 연결 대기")},[]
    if previous.get("lastChecked"):
        elapsed = (NOW-datetime.fromisoformat(previous["lastChecked"])).total_seconds()
        interval = source.get("minutes",60 if source["adapter"]=="monitor" else 10)
        if previous.get("status")=="limited":
            interval=max(interval,60)
        elif previous.get("status")=="error":
            interval=max(interval,20)
        if elapsed < interval*60-60:
            return source["id"],previous,[]
    headers = {}
    if not previous.get("backlog") and source["adapter"]!="monitor":
        if previous.get("etag"):
            headers["If-None-Match"] = previous["etag"]
        if previous.get("modified"):
            headers["If-Modified-Since"] = previous["modified"]
    try:
        source_url = source["url"].replace("{year}",str(NOW.year))
        code,body,info,base = fetch(source_url,headers,policy=source["adapter"]!="youtube")
        backlog = False
        records = []
        if code != 304:
            if source["adapter"] in {"feed","youtube"}:
                records = feed_items(body,source)
            elif source["adapter"] == "monitor":
                records = monitor_product(body,source,state,base)
            else:
                records,backlog = html_items(body,base,source,known)
                if not records and not known:
                    raise RuntimeError("게시물 제목을 확인하지 못했습니다")
        records = [standard(record,source) for record in records]
        state.update(status="ok",lastSuccess=AT,note="",backlog=backlog,
                     etag=info.get("ETag") or (previous.get("etag") if code==304 else None),
                     modified=info.get("Last-Modified") or (previous.get("modified") if code==304 else None))
        log(f"{source['id']} ok ({len(records)} entries)")
        return source["id"],state,records
    except Limited as exc:
        state.update(status="limited",note=str(exc))
    except Exception as exc:
        state.update(status="error",note=str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__)
    log(f"{source['id']} {state['status']} {state['note']}")
    return source["id"],state,[]


def ordered(item):
    published = item.get("publishedAt") or item.get("publishedDate") or ""
    return (published,item.get("firstSeenAt") or "")


def video_stats(items):
    key = os.environ.get("YOUTUBE_API_KEY")
    if not key:
        return "미연결"
    cache = load(STATS_CACHE,{"videos":{}})
    videos = [i for i in items if i.get("videoId")][:100]
    if not videos:
        return "영상 수집 대기"
    by_id = {item["videoId"]:item for item in videos}
    ids = list(by_id)
    cache["videos"] = {video: row for video,row in cache["videos"].items() if video in by_id and
                       (NOW-datetime.fromisoformat(row["statsAt"])).total_seconds()<24*3600}
    previous = cache.get("lastTried")
    if previous and (NOW-datetime.fromisoformat(previous)).total_seconds()<29*60:
        for video,row in cache["videos"].items():
            by_id[video].update(row)
        return cache.get("status","확인 대기")
    cache["lastTried"] = AT
    cache["status"] = "정상"
    try:
        for offset in range(0,len(ids),50):
            query = urlencode({"part":"statistics,contentDetails","id":",".join(ids[offset:offset+50]),"key":key})
            _, body, _, _ = fetch("https://www.googleapis.com/youtube/v3/videos?"+query,policy=False)
            batch = json.loads(body).get("items",[])
            for video in ids[offset:offset+50]:
                cache["videos"].pop(video,None)
            for result in batch:
                stats = {name:int(result["statistics"][field]) for name,field in (
                    ("views","viewCount"),("likes","likeCount"),("comments","commentCount")
                ) if result.get("statistics",{}).get(field,"").isdigit()}
                cache["videos"][result["id"]] = {"stats":stats,"statsAt":AT,"duration":result.get("contentDetails",{}).get("duration")}
    except (RuntimeError, Limited, KeyError, ValueError, OSError):
        cache["status"] = "통계 수집 제한"
    for video,row in cache["videos"].items():
        by_id[video].update(row)
    save(STATS_CACHE,cache)
    return cache["status"]


def translate(items,state):
    usage = state.get("translationBudget",{})
    today = NOW.date().isoformat()
    used = usage.get("used",0) if usage.get("day")==today else 0
    checked = 0
    exhausted = False

    def translate_text(text):
        nonlocal used,checked,exhausted
        units = len(text.encode("utf-8"))
        if units>420 or used+units>3500 or checked>=8 or exhausted:
            return None
        used += units
        checked += 1
        # The quota counter reserves capacity before the request.
        params = urlencode({"q":text,"langpair":"en|ko","mt":"1"})
        try:
            _, body, _, _ = fetch("https://api.mymemory.translated.net/get?"+params,policy=False)
            response = json.loads(body)
            if str(response.get("responseStatus"))!="200":
                exhausted=True
                return None
            result = clean(response.get("responseData",{}).get("translatedText"))
            if re.search(r"[가-힣]",result) and sorted(re.findall(r"\d+",text))==sorted(re.findall(r"\d+",result)):
                return result
        except (RuntimeError, Limited, ValueError, OSError):
            exhausted=True
        return None

    for item in items:
        if item.get("language")!="en" or item.get("translationRetryDay")==today:
            continue
        if exhausted or used>=3500 or checked>=8:
            break
        if not item.get("titleKo"):
            translated=translate_text(item["title"])
            if translated:
                item.update(titleKo=translated,translation="machine")
            else:
                item["translationRetryDay"]=today
        if item.get("summary") and not item.get("summaryKo"):
            translated=translate_text(description(item["summary"],300))
            if translated:
                item["summaryKo"]=translated
    state["translationBudget"]={"day":today,"used":3500 if exhausted else used}


def main():
    config = load(CONFIG,[])
    seed = load(SEED,[])
    state = load(STATE,{"sources":{},"data":{"items":[]}})
    by_source = {source["id"]:source for source in config}
    items = {}
    for item in state["data"]["items"]:
        source = by_source.get(item["sourceId"])
        if not source:
            continue
        if source.get("titleInclude") and not re.search(source["titleInclude"],item["title"],re.I):
            continue
        if source.get("titleExclude") and re.search(source["titleExclude"],item["title"],re.I):
            continue
        items[item["id"]]=item
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        jobs = [pool.submit(collect,source,state["sources"].get(source["id"],{}),items) for source in config]
        results = [job.result() for job in jobs]
    for source_id, status, records in results:
        state["sources"][source_id]=status
        for item in records:
            if item["id"] in items:
                old = items[item["id"]]
                if old["title"]!=item["title"] and old.get("translation")=="machine":
                    for key in ("titleKo","summaryKo","translation","translationRetryDay"):
                        old.pop(key,None)
                item = {**old,**item}
            else:
                item["firstSeenAt"]=AT
            items[item["id"]]=item
    for record in seed:
        item = standard(record,by_source[record["sourceId"]])
        if item["id"] not in items:
            items[item["id"]]=item
        else:
            override = {k:v for k,v in item.items() if k in {"titleKo","summaryKo","specs","publishedAt","publishedDate"}}
            if item.get("titleKo"):
                override["translation"]="editorial"
            items[item["id"]].update(override)
    unique = {}
    links = set()
    for item in sorted(items.values(),key=ordered,reverse=True):
        signature = (item["kind"],item["brand"],item["region"],item["origin"],re.sub(r"[\W_]","",item["title"].casefold()),item.get("identitySuffix"))
        link = (board_key(item["url"]),item.get("identitySuffix"))
        if signature not in unique and link not in links:
            unique[signature] = item
            links.add(link)
    newest = list(unique.values())[:450]
    for item in newest:
        for field in ("stats","statsAt","duration","history"):
            item.pop(field,None)
    state["statsStatus"]=video_stats(newest)
    try:
        translate(newest,state)
    except (RuntimeError, Limited, ValueError, OSError):
        log("번역 서비스 확인 불가")
    source_states = []
    for source in config:
        status=state["sources"][source["id"]]
        source_states.append({k:source.get(k) for k in ("id","name","brand","region","origin","kind","officialUrl")}|
                             {k:status.get(k) for k in ("status","note","lastChecked","lastSuccess")})
    updated=max((s["lastSuccess"] for s in source_states if s["lastSuccess"]),default=None)
    state["data"]={"items":[{k:v for k,v in item.items() if k not in {"stats","statsAt","duration"}} for item in newest]}
    save(STATE,state)
    save(PUBLIC,{"updatedAt":updated,"sources":source_states,"statsStatus":state["statsStatus"],
                 "items":[{k:v for k,v in item.items() if k not in {"history","translationRetryDay"}} for item in newest]})


if __name__ == "__main__":
    sys.exit(main())
