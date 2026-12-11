const $ = id => document.getElementById(id);
const safe = value => String(value ?? "").replace(/[&<>"']/g, char => (
  {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]
));
const url = value => {
  try { const parsed = new URL(value); return parsed.protocol === "https:" ? safe(parsed.href) : ""; }
  catch { return ""; }
};
const icons = {
  home:"M3 10l9-7 9 7v10h-6v-6H9v6H3z",
  brands:"M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
  latest:"M12 8v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  saved:"M6 4h12v17l-6-4-6 4z",
  settings:"M4 7h16 M4 12h16 M4 17h16 M9 4v6 M15 9v6 M8 14v6",
  search:"M21 21l-4-4 M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  refresh:"M20 7v5h-5 M4 17v-5h5 M5.5 8a7.5 7.5 0 0 1 13-2l1.5 3 M4 15l1.5 3a7.5 7.5 0 0 0 13-2",
  play:"M8 5l12 7-12 7z",
  article:"M5 3h11l3 3v15H5z M8 9h8 M8 13h8 M8 17h5",
  hot:"M13 2L5 14h6l-1 8 9-12h-6z",
  arrow:"M9 6l6 6-6 6",
  share:"M12 15V3 M8 7l4-4 4 4 M5 12v8h14v-8",
  pin:"M12 22s7-6 7-13a7 7 0 1 0-14 0c0 7 7 13 7 13z M12 7v4",
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>';
const nav = {home:"홈",brands:"브랜드",latest:"최신",saved:"저장",settings:"내 메뉴"};
const brands = ["KTM","DUCATI","BMW","HONDA","YAMAHA"];
const aliases = {KTM:"케이티엠",DUCATI:"두카티",BMW:"비엠더블유 모토라드",HONDA:"혼다",YAMAHA:"야마하"};
const regions = {all:"국내외",global:"글로벌",kr:"국내"};
const types = {all:"전체",article:"글",video:"영상"};
const statusText = {ok:"정상",error:"수집 오류",limited:"수집 제한",pending:"확인 대기",disabled:"미연결"};
const defaults = {theme:"dark",scale:100,read:[],saved:{},favorite:[],models:""};
const storageKey = "nyu-moto-preferences-v1";
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function persist(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}
let prefs = {...defaults,...readStorage(storageKey,{})};
const previousVisit = readStorage("nyu-moto-visit",null);
persist("nyu-moto-visit",new Date().toISOString());
let data = {items:[],sources:[]};
let fetching = false;
let loadFailure = "";
let filterState = {};
let limit = 18;
let noticeTimer;
const mediaTheme = matchMedia("(prefers-color-scheme: light)");
const dateLong = new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"long",day:"numeric",weekday:"long"});
const timeShort = new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",hour:"numeric",minute:"2-digit",hour12:true});
const number = new Intl.NumberFormat("ko-KR");
const route = () => {
  const [page,value] = location.hash.slice(1).split("/");
  try { return [page || "home",decodeURIComponent(value || "")]; }
  catch { return ["home",""]; }
};
function dateOnly(value) {
  const [year,month,day] = value.split("-");
  return year+"년 "+Number(month)+"월 "+Number(day)+"일";
}
function dateText(value) {
  return dateLong.format(new Date(value))+" "+timeShort.format(new Date(value));
}
function dateKey(value) {
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value));
}
function relative(value) {
  const minutes = Math.max(0,Math.floor((Date.now()-Date.parse(value))/60000));
  if (minutes < 1) return "방금 전";
  if (minutes < 60) return minutes+"분 전";
  if (minutes < 1440) return Math.floor(minutes/60)+"시간 전";
  if (minutes < 10080) return Math.floor(minutes/1440)+"일 전";
  return dateOnly(dateKey(value));
}
function timing(item, full = false) {
  if (item.publishedAt) return full ? dateText(item.publishedAt) : relative(item.publishedAt);
  if (item.publishedDate) return dateOnly(item.publishedDate);
  return item.firstSeenAt ? "최초 확인 "+(full ? dateText(item.firstSeenAt) : relative(item.firstSeenAt)) : "게시 시각 확인 불가";
}
function tick() {
  const now = new Date();
  $("clock").dateTime = now.toISOString();
  $("clock").textContent = dateText(now);
  const updated = data.updatedAt;
  const late = updated && Date.now()-Date.parse(updated)>40*60000;
  const partial = data.sources.some(source => ["error","limited"].includes(source.status));
  $("health").textContent = updated ? (dateKey(updated)===dateKey(now) ? timeShort.format(new Date(updated)) : dateText(updated))+" 갱신"+(late?" · 갱신 지연":partial?" · 일부 출처 오류":"") : (loadFailure || "수집 확인 대기");
  $("health").dataset.good = Boolean(updated && !late && !partial);
}
function theme() {
  const light = prefs.theme==="light" || prefs.theme==="system" && mediaTheme.matches;
  document.documentElement.dataset.theme = light ? "light" : "dark";
  document.documentElement.style.setProperty("--scale",prefs.scale+"%");
  const logo = document.querySelector(".logo img");
  if (logo) logo.src = "./assets/logo-"+(light?"light":"dark")+".png";
  document.querySelector('meta[name="theme-color"]').content = light ? "#fff9f5" : "#141114";
}
function alertText(message) {
  $("notice").textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(()=>$("notice").textContent="",3500);
}
function updatePrefs(values) {
  prefs = {...prefs,...values};
  if (!persist(storageKey,prefs)) alertText("이 브라우저의 저장 공간을 사용할 수 없습니다.");
}
const title = item => item.titleKo || item.title;
const stamp = item => item.publishedAt || item.publishedDate || item.firstSeenAt || "";
const published = item => item.publishedAt || item.publishedDate || "";
const recent = (a,b) => published(b).localeCompare(published(a)) || stamp(b).localeCompare(stamp(a));
const official = item => item.origin === "official";
const read = item => prefs.read.includes(item.id);
const fresh = item => previousVisit && item.firstSeenAt && item.firstSeenAt>previousVisit;
const itemLink = item => "#item/"+encodeURIComponent(item.id);
const duration = value => {
  const match = value?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return "";
  const [,hours,minutes="0",seconds="0"] = match;
  return (hours ? hours+":"+minutes.padStart(2,"0") : minutes)+":"+seconds.padStart(2,"0");
};
const statLine = item => [ ["views","조회"],["likes","좋아요"],["comments","댓글"] ]
  .filter(([key])=>Number.isFinite(item.stats?.[key]))
  .map(([key,label])=>label+" "+number.format(item.stats[key]));
function score(item) {
  const age = published(item) ? Math.max(0,(Date.now()-Date.parse(published(item)))/86400000) : 21;
  const category = {"리콜":5,"국내 출시":4,"신차":3,"기술":2,"레이싱":1}[item.tag] || 0;
  return 10/(1+age/3)+(official(item)?2:0)+category/(1+age/5);
}
function meta(item, full = false) {
  const mark = read(item) ? '<span class="sr-only">읽은 소식</span>' : '<span class="dot" aria-hidden="true"></span><span class="sr-only">읽지 않은 소식</span>';
  return '<div class="meta">'+mark+'<span class="brand-label">'+safe(item.brand || (item.kind==="video"?"영상":"글"))+'</span><span>'+safe(item.sourceName)+'</span><span>'+safe(regions[item.region])+'</span>'+((item.kind==="video"&&item.brand)?'<span>영상</span>':"")+'<span>'+safe(item.tag)+'</span><time datetime="'+safe(stamp(item))+'">'+safe(timing(item,full))+'</time></div>';
}
function bookmark(item) {
  const saved = Boolean(prefs.saved[item.id]);
  return '<button class="icon bookmark" data-save="'+safe(item.id)+'" aria-label="'+(saved?"저장 취소":"저장")+'" aria-pressed="'+saved+'">'+icon("saved")+'</button>';
}
function row(item) {
  const video = item.kind==="video";
  const image = url(item.image);
  const thumb = image || video ? '<a class="thumb" aria-label="'+safe(title(item))+'" href="'+itemLink(item)+'">'+(image?'<img src="'+image+'" alt="" loading="lazy" decoding="async">':"")+(video?icon("play"):"")+(item.duration?'<span>'+safe(duration(item.duration))+'</span>':"")+'</a>' : "";
  const stats = statLine(item);
  const sub = item.summaryKo || (item.language==="ko" ? item.summary : "");
  return '<article class="row '+(read(item)?"read ":"")+(thumb?"":"no-thumb")+'">'+thumb+'<div>'+meta(item)+'<h3><a href="'+itemLink(item)+'">'+safe(title(item))+'</a></h3>'+(sub&&!video?'<p>'+safe(sub)+'</p>':"")+(stats.length || item.language!=="ko"&&!item.titleKo?'<div class="meta">'+safe([...(item.language!=="ko"&&!item.titleKo?["번역 대기"]:[]),...stats].join(" · "))+'</div>':"")+'</div>'+bookmark(item)+'</article>';
}
const empty = label => '<p class="empty">'+safe(label)+'</p>';
function rows(items,label="표시할 소식이 없습니다.") {
  return items.length ? '<div class="rows">'+items.map(row).join("")+'</div>' : empty(label);
}
function heading(name, glyph, link) {
  return '<div class="section-title"><h2>'+icon(glyph)+safe(name)+'</h2>'+(link?'<a class="text-button" href="'+link+'">더보기 '+icon("arrow")+'</a>':"")+'</div>';
}
function section(name,glyph,items,link,label) {
  return "<section>"+heading(name,glyph,link)+rows(items,label)+"</section>";
}
function hero(item) {
  const img = url(item.image);
  return '<a href="'+itemLink(item)+'" class="hero">'+(img?'<img src="'+img+'" alt="" fetchpriority="high">':"")+'<span class="hot">HOT</span><div class="hero-copy">'+meta(item)+'<h3>'+safe(title(item))+'</h3><p>'+safe(item.summaryKo || (item.language==="ko" ? item.summary : "") || (item.kind==="video"?"공식 영상 보기":"소식 자세히 보기"))+'</p></div></a>';
}
function navLinks(page) {
  return Object.entries(nav).map(([key,label])=>'<a class="nav-link" href="#'+key+'"'+(key===page?' aria-current="page"':"")+'>'+icon(key)+'<span>'+label+'</span></a>').join("");
}
function pill(key,value,label,selected) {
  return '<button class="pill" data-filter="'+key+'" data-value="'+safe(value)+'" aria-pressed="'+(value===selected)+'">'+safe(label)+'</button>';
}
function select(key,label,options,value) {
  return '<select aria-label="'+label+'" data-filter="'+key+'">'+Object.entries(options).map(([id,text])=>'<option value="'+id+'"'+(id===value?" selected":"")+'>'+text+'</option>').join("")+'</select>';
}
function filterBar(page,value) {
  if (["item","settings"].includes(page)) return "";
  const f = filterState;
  const kind = f.kind || "all";
  const tabs = '<div class="tabs" role="group" aria-label="콘텐츠 종류">'+Object.entries(types).map(([id,text])=>'<button data-filter="kind" data-value="'+id+'" aria-pressed="'+(id===kind)+'">'+text+'</button>').join("")+'</div>';
  const names = '<div class="brands" role="group" aria-label="브랜드">'+pill("brand","all","전체",f.brand || value || "all")+brands.map(name=>pill("brand",name,name,f.brand || value || "all")).join("")+'</div>';
  const orders = {recent:"최신순",score:"주목도순"};
  if (kind==="video") {
    if (data.items.some(item=>Number.isFinite(item.stats?.views))) orders.views="조회수순";
    if (data.items.some(item=>Number.isFinite(item.stats?.likes))) orders.likes="좋아요순";
  }
  return '<section class="filterbar" aria-label="소식 필터">'+tabs+names+'<div class="controls">'+select("region","지역",regions,f.region || "all")+select("sort","정렬",orders,f.sort || "recent")+
    (kind!=="all" || page==="latest" || f.origin ? select("origin","출처",{all:"전체 출처",official:kind==="video"?"공식 영상":kind==="article"?"공식 홈페이지":"공식 출처",media:"미디어·기타"},f.origin || "all"):"")+
    (page==="latest" || page==="saved" ? select("read","읽음 상태",{all:"읽음 전체",unread:"읽지 않음",read:"읽은 소식"},f.read || "all"):"")+
    (Object.values(f).some(v=>v!=="all"&&v!=="recent")?'<button class="text-button" data-action="reset">초기화</button>':"")+'</div></section>';
}
function filter(items,value) {
  const f = filterState;
  const brand = f.brand || value;
  const query = (f.query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(item => {
    const search = [item.brand,aliases[item.brand],item.title,item.titleKo,item.summaryKo,item.summary,item.sourceName,item.tag,...(item.keywords || [])].join(" ").toLowerCase();
    return (!brand || brand==="all" || item.brand===brand || item.brands?.includes(brand)) &&
      (!f.region || f.region==="all" || f.region===item.region) &&
      (!f.kind || f.kind==="all" || f.kind===item.kind) &&
      (!f.origin || f.origin==="all" || f.origin===item.origin) &&
      (!f.read || f.read==="all" || (f.read==="read")===read(item)) &&
      query.every(term=>search.includes(term));
  }).sort((a,b)=>{
    if (f.sort==="score") return score(b)-score(a)||recent(a,b);
    const key = {views:"views",likes:"likes"}[f.sort];
    return key ? ((b.stats?.[key] ?? -1)-(a.stats?.[key] ?? -1)) || recent(a,b) : recent(a,b);
  });
}
function dashboard(items,brand) {
  const featured = [...items].sort((a,b)=>score(b)-score(a)).slice(0,4);
  if (featured[0] && !featured[0].image) {
    const freshVisual = items.find(item=>item.kind==="video"&&official(item)&&item.image&&
      published(item)&&Date.now()-Date.parse(published(item))<7*86400000);
    if (freshVisual) {
      const index = featured.indexOf(freshVisual);
      if (index>0) featured.splice(index,1);
      featured.unshift(freshVisual);
      featured.length = Math.min(featured.length,4);
    }
  }
  const used = new Set(featured.map(item=>item.id));
  const choose = (matches,max) => matches.filter(item=>!used.has(item.id)).slice(0,max).map(item=>(used.add(item.id),item));
  const articles = items.filter(item=>item.kind==="article"&&official(item));
  const videos = [...items.filter(item=>item.kind==="video")].sort((a,b)=>Number(official(b))-Number(official(a))||recent(a,b));
  const domestic = articles.filter(item=>item.region==="kr");
  const media = items.filter(item=>!official(item));
  const articleFeed = choose(articles,5);
  const videoFeed = choose(videos,4);
  const expand = kind => "#latest/"+encodeURIComponent([kind,brand || "all"].join(","));
  const officialRows = section("공식 홈페이지 최신 글","article",articleFeed.length?articleFeed:articles.slice(0,2),expand("article"),"공식 사이트 소식을 수집하는 중입니다.");
  const videoRows = section("최신 영상","play",videoFeed.length?videoFeed:videos.slice(0,2),expand("video"),"확인된 영상이 없습니다.");
  const krRows = section("국내 라이더 소식","pin",choose(domestic,4),expand("kr"),domestic.length?"위 공식 소식에서 국내 게시물을 확인할 수 있습니다.":"확인된 국내 라이더 소식이 없습니다.");
  const mediaRows = section("미디어·기타 소식","article",choose(media,4),expand("media"));
  const spotlight = "<section>"+heading("지금 주목할 소식","hot",expand("score"))+(featured.length?'<div class="feature-grid">'+hero(featured[0])+rows(featured.slice(1))+"</div>":empty("확인된 공식 소식이 들어오면 여기에 표시됩니다."))+"</section>";
  const aside = '<aside class="wide-aside"><div class="panel"><h2>빠른 이동</h2><a href="#brands">'+icon("brands")+'브랜드별 소식</a><a href="'+expand("video")+'">'+icon("play")+'영상 모아보기</a><a href="'+expand("kr")+'">'+icon("pin")+'국내 라이더 소식</a></div><div class="panel"><h2>업데이트 현황</h2><p class="meta">'+data.sources.filter(s=>s.status==="ok").length+'개 출처 정상 확인</p><a href="#settings">'+icon("settings")+'출처별 수집 상태</a></div></aside>';
  return '<div class="home-grid"><div class="stack">'+spotlight+'<div class="split">'+officialRows+videoRows+'</div><div class="split">'+krRows+mediaRows+'</div></div>'+aside+'</div>';
}
function listing(items, page) {
  if (!items.length) return empty(loadFailure || "조건에 맞는 소식이 없습니다.");
  const visible = items.slice(0,limit);
  let boundary = false;
  const latest = page==="latest" && (!filterState.sort || filterState.sort==="recent");
  const stream = [];
  let group = "";
  for (const item of visible) {
    const key = item.publishedDate || (item.publishedAt ? dateKey(item.publishedAt) : "unknown");
    if (latest && key !== group) {
      group = key;
      stream.push('<h2 class="group-date">'+(key==="unknown"?"게시 날짜 확인 불가":dateOnly(key))+'</h2>');
    }
    if (latest && previousVisit && !fresh(item) && !boundary) {
      boundary=true;
      stream.push('<p class="visit">지난 방문 이전에 확인한 소식</p>');
    }
    let block = stream.at(-1);
    if (!Array.isArray(block)) { block=[]; stream.push(block); }
    block.push(item);
  }
  return stream.map(group=>Array.isArray(group)?rows(group):group).join("")+(items.length>limit?'<button class="text-button" data-action="more">더보기 '+icon("arrow")+'</button>':"");
}
function sourceList(sources, health = true) {
  return '<ul class="source-list">'+sources.map(source=>{
    const href = url(source.officialUrl || source.url);
    const name = safe(source.name);
    const label = href ? '<a href="'+href+'" target="_blank" rel="noopener noreferrer">'+name+'</a>' : name;
    const info = [regions[source.region],health?statusText[source.status]:"",health&&source.lastSuccess?"마지막 정상 확인 "+dateText(source.lastSuccess):"",health?source.note:""].filter(Boolean).join(" · ");
    return '<li>'+label+' <span class="meta">'+safe(info)+'</span></li>';
  }).join("")+'</ul>';
}
function settings() {
  const choice = (key,value,label,on) => '<button class="pill" data-pref="'+key+'" data-value="'+safe(value)+'" aria-pressed="'+on+'">'+safe(label)+'</button>';
  return '<div class="page-head"><h1>내 메뉴</h1><p>설정과 저장 기록은 현재 브라우저에 보관됩니다.</p></div><div class="settings-grid">'+
    '<section class="setting"><h2>화면 테마</h2><fieldset aria-label="화면 테마">'+Object.entries({dark:"다크",light:"라이트",system:"시스템"}).map(([v,label])=>choice("theme",v,label,v===prefs.theme)).join("")+'</fieldset></section>'+
    '<section class="setting"><h2>글자 크기</h2><fieldset aria-label="글자 크기">'+[[90,"작게"],[100,"기본"],[115,"크게"],[130,"아주 크게"]].map(([v,label])=>choice("scale",v,label+" "+v+"%",v===prefs.scale)).join("")+'</fieldset><button class="text-button" data-action="font-reset">기본 크기로 되돌리기</button><div class="preview"><h3>공식 홈페이지 최신 글</h3><p>브랜드의 신차 발표와 주요 제원, 국내 출시 소식을 확인할 수 있습니다.</p></div></section>'+
    '<section class="setting"><h2>관심 브랜드와 모델</h2><fieldset aria-label="관심 브랜드">'+brands.map(name=>choice("favorite",name,name,prefs.favorite.includes(name))).join("")+'</fieldset><label>관심 모델 <input type="text" data-models value="'+safe(prefs.models)+'" placeholder="모델명 입력"></label></section>'+
    '<section class="setting"><h2>저장 및 읽음 기록</h2><a href="#saved" class="text-button">저장한 소식 '+Object.keys(prefs.saved).length+'건</a><a href="#saved/read" class="text-button">읽은 소식 확인</a><div><button class="text-button" data-action="clear-read">읽음 기록 초기화</button><button class="text-button" data-action="clear-prefs">화면·관심 설정 초기화</button></div></section>'+
    '<section class="setting"><h2>데이터 수집 출처</h2><p>'+(data.updatedAt?"마지막 정상 갱신 "+dateText(data.updatedAt):"정상 수집 시각 확인 대기")+
    '</p><p>영상 통계 '+safe(data.statsStatus || "확인 대기")+' · 번역 대기 '+data.items.filter(item=>item.language!=="ko"&&!item.titleKo).length+'건</p>'+sourceList(data.sources)+'</section>'+
    '<section class="setting"><h2>서비스 정보</h2><p>버전 1.0.0</p><p>NYU MOTO 주목도는 공식 발표 여부, 최신성, 신차·리콜 등 소식의 종류를 반영합니다.</p><p>영상 통계는 YouTube 제공 값입니다. 국내외 출처 구분은 해당 채널의 운영 지역을 뜻합니다.</p></section></div>';
}
function detail(item) {
  if (!item) return empty(loadFailure || "이 소식을 찾을 수 없습니다. 원문 링크를 확인해 주세요.");
  const image = url(item.image), video = item.kind==="video", validVideo = /^[A-Za-z0-9_-]{11}$/.test(item.videoId || "");
  const player = video && validVideo ? '<button class="player poster" data-play="'+item.videoId+'" aria-label="사이트에서 영상 재생">'+(image?'<img src="'+image+'" alt="">':"")+'<span>'+icon("play")+'영상 재생</span></button>' : image?'<figure><img src="'+image+'" alt="'+safe(item.imageAlt || title(item))+'"></figure>':"";
  const related = data.items.filter(i=>i.id!==item.id&&i.brand===item.brand&&i.kind===item.kind).sort(recent).slice(0,5);
  const summary = item.summaryKo || (item.language==="ko"?item.summary:"");
  const stats = [...statLine(item),...(item.duration?["재생 "+duration(item.duration)]:[])];
  return '<div class="detail-grid"><article class="detail">'+meta(item,true)+'<h1>'+safe(title(item))+'</h1>'+
    (item.titleKo&&item.title!==item.titleKo?'<details><summary>원문 제목'+(item.translation==="machine"?" · 자동 번역":"")+'</summary><p>'+safe(item.title)+'</p></details>':"")+
    (!item.titleKo&&item.language!=="ko"?'<p class="meta">번역 대기</p>':"")+
    player+(stats.length?'<p class="meta">'+safe(stats.join(" · "))+'</p>':"")+
    (summary?'<h2>'+(video?"공식 영상 설명":"핵심 요약")+'</h2><p>'+safe(summary)+'</p>':"")+
    (item.detailKo?'<h2>상세 내용</h2><p>'+safe(item.detailKo)+'</p>':"")+
    (item.specs?.length?'<h2>주요 제원</h2><ul>'+item.specs.map(spec=>'<li>'+safe(spec)+'</li>').join("")+'</ul>':"")+
    '<div class="detail-actions"><a class="action primary" href="'+url(item.url)+'" target="_blank" rel="noopener noreferrer">'+(video?"YouTube에서 보기":"원문 보기")+'</a>'+bookmark(item)+'<button class="icon" aria-label="공유" data-action="share">'+icon("share")+'</button></div></article>'+
    '<aside>'+section(video?"관련 영상":"관련 소식",video?"play":"article",related)+"</aside></div>";
}
function render(preserveFocus = false) {
  const [page,value] = route();
  const active = document.activeElement;
  const control = preserveFocus && active?.dataset ? {...active.dataset} : {};
  const isBrand = page==="brands" && brands.includes(value);
  $("desktop-nav").innerHTML = $("mobile-nav").innerHTML = navLinks(page);
  $("filters").innerHTML = filterBar(page,isBrand?value:"");
  const items = filter(page==="saved"&&value!=="read"?Object.values(prefs.saved):data.items,isBrand?value:"");
  const item = data.items.find(i=>i.id===value) || prefs.saved[value];
  let body;
  if (page==="settings") body=settings();
  else if (page==="item") body=detail(item);
  else if (page==="brands"&&!isBrand) body='<div class="page-head"><h1>브랜드</h1></div><div class="settings-grid">'+[...brands].sort((a,b)=>Number(prefs.favorite.includes(b))-Number(prefs.favorite.includes(a))).map(brand=>'<a class="setting" href="#brands/'+brand+'"><h2>'+brand+'</h2><p>'+items.filter(item=>item.brand===brand).length+'건의 소식</p></a>').join("")+'</div>';
  else if ((page==="home" || isBrand)&&(!filterState.kind||filterState.kind==="all")&&(!filterState.sort||filterState.sort==="recent")&&(!filterState.origin||filterState.origin==="all")) body=(isBrand?'<div class="page-head"><h1>'+safe(value)+'</h1><details><summary>공식 채널</summary>'+sourceList(data.sources.filter(s=>s.brand===value&&s.origin==="official"&&(filterState.region==="all"||!filterState.region||s.region===filterState.region)),false)+'</details></div>':"")+dashboard(items,isBrand?value:filterState.brand);
  else {
    const label = {search:"검색",saved:value==="read"?"읽은 소식":"저장한 소식",latest:"최신 소식",brands:value}[page] || types[filterState.kind] || "전체 소식";
    const form = page==="search"?'<form id="search-form"><label class="sr-only" for="q">브랜드, 모델, 키워드 검색</label><input id="q" name="q" type="search" placeholder="브랜드, 모델, 키워드 검색" value="'+safe(filterState.query)+'"></form>':"";
    const visits = page==="latest"&&previousVisit?'<p class="visit">지난 방문 이후 새로운 소식 '+items.filter(fresh).length+'건</p>':"";
    body='<div class="page-head"><h1>'+safe(label)+'</h1>'+form+'</div>'+visits+listing(items,page);
  }
  $("view").innerHTML = body;
  if (control.pref || control.filter || control.save) {
    const key = control.pref?"pref":control.filter?"filter":"save";
    const candidate = [...document.querySelectorAll("[data-"+key+"]")].find(node=>node.dataset[key]===control[key]&&(!control.value||node.dataset.value===control.value));
    candidate?.focus({preventScroll:true});
  }
}
function changedRoute() {
  const [page,value] = route();
  filterState = {};
  limit = 18;
  if (page==="latest") {
    const [preset,brand] = value.split(",");
    if (["article","video"].includes(preset)) filterState = {kind:preset,origin:"official"};
    if (preset==="media") filterState.origin="media";
    if (preset==="kr") filterState = {region:"kr",origin:"official"};
    if (preset==="score") filterState.sort="score";
    if (brands.includes(brand)) filterState.brand=brand;
  }
  if (page==="saved"&&value==="read") filterState.read="read";
  if (page==="item"&&value&&!prefs.read.includes(value)) updatePrefs({read:[...prefs.read,value].slice(-3000)});
  render();
  window.scrollTo(0,0);
  if (page==="search") $("q")?.focus(); else $("content").focus({preventScroll:true});
}
async function refresh(manual=false) {
  if (fetching) return;
  fetching=true;
  $("refresh").disabled=true;
  try {
    const response=await fetch("./data/feed.json",{cache:"no-cache"});
    if (!response.ok) throw new Error("Feed unavailable");
    const next=await response.json();
    if (!Array.isArray(next.items)||!Array.isArray(next.sources)) throw new Error("Invalid feed");
    data=next;
    loadFailure="";
    render(true);
    if (manual) alertText("공개된 최신 데이터를 불러왔습니다.");
  } catch {
    loadFailure="갱신 데이터를 불러오지 못했습니다.";
    if (!data.items.length) $("view").innerHTML=empty(loadFailure);
    if (manual) alertText(loadFailure);
  } finally {
    fetching=false;
    $("refresh").disabled=false;
    $("view").setAttribute("aria-busy","false");
    tick();
  }
}
function setFilter(key,value) {
  if (key==="brand"&&route()[0]==="brands") { location.hash="#brands"+(value==="all"?"":"/"+value); return; }
  filterState[key]=value;
  if (key==="kind") { delete filterState.origin; delete filterState.sort; }
  limit=18;
  render(true);
}
document.addEventListener("click",async event=>{
  if (event.target.closest(".skip")) {
    event.preventDefault();
    $("content").focus();
    return;
  }
  const button = event.target.closest("button");
  if (!button) return;
  const d=button.dataset;
  if (button.id==="open-search") { if(route()[0]==="search") $("q")?.focus(); else location.hash="#search"; return; }
  if (button.id==="refresh") { refresh(true); return; }
  if (d.filter) { setFilter(d.filter,d.value); return; }
  if (d.save) {
    const saved = {...prefs.saved};
    const existing = saved[d.save];
    if (existing) delete saved[d.save];
    else {
      const item=data.items.find(item=>item.id===d.save);
      if (!item) return;
      saved[d.save]=item;
    }
    updatePrefs({saved});
    alertText(existing?"저장을 취소했습니다.":"저장했습니다.");
    render(true);
    return;
  }
  if (d.pref) {
    const value = d.pref==="scale"?Number(d.value):d.pref==="favorite"?(prefs.favorite.includes(d.value)?prefs.favorite.filter(v=>v!==d.value):[...prefs.favorite,d.value]):d.value;
    updatePrefs({[d.pref]:value}); theme(); render(true); return;
  }
  if (d.play && /^[A-Za-z0-9_-]{11}$/.test(d.play)) {
    const iframe=document.createElement("iframe");
    iframe.className="player"; iframe.title="공식 YouTube 영상"; iframe.allowFullscreen=true;
    iframe.referrerPolicy="strict-origin-when-cross-origin";
    iframe.src="https://www.youtube-nocookie.com/embed/"+d.play+"?autoplay=0";
    button.replaceWith(iframe); iframe.focus(); return;
  }
  switch(d.action) {
    case "reset": filterState={}; limit=18; break;
    case "more": limit+=18; break;
    case "font-reset": updatePrefs({scale:100}); theme(); break;
    case "clear-read": if(confirm("이 브라우저의 읽음 기록을 초기화할까요?")) updatePrefs({read:[]}); break;
    case "clear-prefs": updatePrefs({theme:"dark",scale:100,favorite:[],models:""}); theme(); break;
    case "share":
      try {
        if (navigator.share) await navigator.share({title:document.querySelector(".detail h1").textContent,url:location.href});
        else { await navigator.clipboard.writeText(location.href); alertText("링크를 복사했습니다."); }
      } catch(error) { if(error.name!=="AbortError") prompt("공유 링크 복사",location.href); }
      return;
    default: return;
  }
  render(true);
});
document.addEventListener("error",event=>{
  if (event.target.matches?.(".logo img")) {
    event.target.hidden=true; document.querySelector(".logo-text").hidden=false;
  } else if (event.target.matches?.("img")) event.target.hidden=true;
},true);
document.addEventListener("load",event=>{
  if (event.target.matches?.(".logo img")) {
    event.target.hidden=false; document.querySelector(".logo-text").hidden=true;
  }
},true);
document.addEventListener("change",event=>{
  const target=event.target;
  if (target.matches("select[data-filter]")) setFilter(target.dataset.filter,target.value);
  if (target.matches("[data-models]")) updatePrefs({models:target.value.trim()});
});
document.addEventListener("submit",event=>{
  if (event.target.id!=="search-form") return;
  event.preventDefault();
  filterState.query=$("q").value;
  limit=18;
  render();
  $("q").focus();
});
window.addEventListener("hashchange",changedRoute);
mediaTheme.addEventListener?.("change",theme);
$("open-search").innerHTML=icon("search");
$("refresh").innerHTML=icon("refresh");
theme();
tick();
setTimeout(function minute(){tick();setTimeout(minute,60000-Date.now()%60000);},60000-Date.now()%60000);
changedRoute();
refresh();
