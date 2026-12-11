import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'contest-feed.js');
// V3 deadline filter: shared logic, kept identical in browser and sync script.
function contestDeadline(item) {
 const clean=v=>String(v||'').normalize('NFKC').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ');
 const title=clean(item.title||item.titile),body=clean(item.descriptionFilterHtml||item.comment);
 const posted=title.match(/^\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})(?!\d)/);
 const roc=title.replace(/^\s*\d{1,2}\/\d{1,2}\/20\d{2}\s*/,'').match(/(?:^|[^\d])(?:民國\s*)?(1\d{2})\s*年(?!\s*\d{1,2}\s*月)/);
 const rocYear=roc?+roc[1]+1911:null;
 // Only use an edition year when corroborated by a calendar year in the body.
 const corroborated=rocYear&&new RegExp(String(rocYear)+String.raw`\s*年\s*\d{1,2}\s*月`).test(body);
 const hint=posted?+posted[3]:corroborated?rocYear:null;
 const postedDate=posted?`${posted[3]}-${posted[1].padStart(2,'0')}-${posted[2].padStart(2,'0')}`:null;
 const token=String.raw`(?<![\d/])(?:(?:民國\s*)?(?:20\d{2}|\d{2,3})\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|20\d{2}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}[./-]\d{1,2})(?![\d/])`;
 const weekday=String.raw`(?:\s*[（(](?:星期|週|周)?[一二三四五六日天][）)])?`;
 const time=String.raw`(?:\s*(?:上午|下午|中午|晚上)?\s*\d{1,2}\s*(?::\s*\d{2}|[點時]\s*(?:\d{1,2}\s*分)?))?`;
 const label=String.raw`(?:(?:徵件|報名|投稿|收件|交件|繳件|徵稿|徵選|申請)(?:截止(?:日期|時間|日)?|期間|日期|時間|期限|至|到)|截止(?:收件|報名|投稿|徵件|日期|時間|日)|(?:延長|展延)(?:報名|徵件|投稿|收件)?(?:至|到)|競賽收件)`;
 const sep=String.raw`\s*[:：|｜╱/、]?\s*`;
 function parse(raw,yHint){
  const m=raw.match(/^(?:民國\s*)?(\d{2,4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$|^(20\d{2})[./-](\d{1,2})[./-](\d{1,2})$|^(\d{1,2})\s*月\s*(\d{1,2})\s*日$|^(\d{1,2})[./-](\d{1,2})$/);
  if(!m)return null;
  const explicit=!!(m[1]||m[4]);let y=m[1]?+m[1]:m[4]?+m[4]:yHint;
  if(explicit&&y<1912)y+=1911;
  const mo=+(m[2]||m[5]||m[7]||m[9]),d=+(m[3]||m[6]||m[8]||m[10]);
  if(!y||y<2000||y>2100||mo<1||mo>12||d<1||d>31)return null;
  const check=new Date(Date.UTC(y,mo-1,d));if(check.getUTCMonth()!==mo-1||check.getUTCDate()!==d)return null;
  return {date:`${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`,explicit};
 }
 const found=[];
 function add(raw,y){const p=parse(raw,y);if(p)found.push(p);}
 for(const t of [title,body]){
  const range=new RegExp(label+sep+'('+token+')'+weekday+time+String.raw`\s*(?:至|到|~|～|–|—)\s*(`+token+')','g');
  const ranges=[];
  for(const m of t.matchAll(range)){
   const start=parse(m[1],hint);
   let end=parse(m[2],start?+start.date.slice(0,4):hint);
   if(end&&start&&!end.explicit&&end.date<start.date)end=parse(m[2],+start.date.slice(0,4)+1);
   if(end)found.push({...end,explicit:end.explicit||!!start?.explicit});
   ranges.push([m.index,m.index+m[0].length]);
  }
  const prefix=new RegExp(label+sep+String.raw`(?:即日起\s*(?:至|到)?\s*|(?:至|到)\s*)?(`+token+')','g');
  for(const m of t.matchAll(prefix))if(!ranges.some(([a,b])=>m.index>=a&&m.index<b))add(m[1],hint);
  const suffix=new RegExp('('+token+')'+weekday+time+String.raw`\s*[:：]?\s*(?:截止(?:收件|報名|投稿|徵件)?|截稿)(?!\s*(?:前|後))`,'g');
  for(const m of t.matchAll(suffix))if(!ranges.some(([a,b])=>m.index>=a&&m.index<b))add(m[1],hint);
  const table=t.match(/(?:報名|投稿|徵件|收件)截止\s*(?:日期|時間)?[\s\S]{0,300}?組別\s*時間\s*([\s\S]{0,500}?)(?=\s*[一二三四五六七八九十]+、|參賽資格|$)/);
  if(table){const rows=new RegExp(String.raw`(?:學生組|職業組|社會組|一般組|[^\s]{1,12}組)\s*(`+token+')','g');for(const m of table[1].matchAll(rows))add(m[1],null);}
 }
 const explicit=found.filter(x=>x.explicit).sort((a,b)=>b.date.localeCompare(a.date))[0];
 const latest=found.sort((a,b)=>b.date.localeCompare(a.date))[0];
 if(latest&&(!explicit||latest.date>explicit.date)){
  // Do not assume an edition year alone is the submission year. Accept only
  // a corroborated ROC year or an unambiguous nearby date after publication.
  const daysAfter=postedDate?(Date.parse(latest.date)-Date.parse(postedDate))/86400000:NaN;
  const contextual=(!posted&&corroborated&&latest.date.startsWith(String(rocYear)+'-'))||
   (posted&&daysAfter>=0&&daysAfter<=183);
  return {date:latest.date,confidence:contextual?'contextual':'inferred'};
 }
 return explicit?{date:explicit.date,confidence:'explicit'}:{date:'',confidence:'unknown'};
}
function taipeiDate(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const get=k=>parts.find(p=>p.type===k).value;
 return `${get('year')}-${get('month')}-${get('day')}`;
}

// Verified, edition-specific submission deadlines, reviewed 2026-12-11.
// URLs and title markers must both match; a later explicit extension takes precedence.
const VERIFIED_DEADLINES=[
  [
    "https://www.gda-tw.org/news/newsbody.php?newsid=674",
    "115年資訊月海報徵選",
    "2026-06-30",
    "https://poster.itmonth.org.tw/115/page.php?p=rule"
  ],
  [
    "https://www.gda-tw.org/news/newsbody.php?newsid=679",
    "2026 臺北設計獎",
    "2026-06-30",
    "https://doit.gov.taipei/News_Content.aspx?n=E3D88B653EACBF6E&s=0A346D93B704AD80"
  ],
  [
    "https://www.gda-tw.org/news/newsbody.php?newsid=691",
    "2027羊年生肖圖",
    "2026-11-27",
    "https://kcdd-sheep.com/index2.html"
  ],
  [
    "https://vcd.ntua.edu.tw/zh/node/907",
    "第二屆創意丸天丼",
    "2026-10-31",
    "https://www.toridoll.com.tw/marugame/tw/news-detail/kandoviedo"
  ],
  [
    "https://vcd.ntua.edu.tw/zh/node/901",
    "創意狂想",
    "2026-09-18",
    "https://www.moi.gov.tw/News_Content.aspx?n=9&s=342166"
  ],
  [
    "https://vcd.ntua.edu.tw/zh/node/884",
    "第30屆桃城美展",
    "2026-05-31",
    "https://content.yunlin.gov.tw/News_Content.aspx?n=996&s=589137"
  ],
  [
    "https://vcd.ntua.edu.tw/zh/node/832",
    "第一屆 Porrima",
    "2025-10-20",
    "https://me.csu.edu.tw/p/406-1129-24227%2Cr365.php?Lang=zh-tw"
  ],
  [
    "https://vcd.ntua.edu.tw/zh/node/833",
    "第14屆 TBSA",
    "2025-10-20",
    "https://www.ace.ntnu.edu.tw/index.php/2025/09/04/20250904/"
  ]
];
function verifiedDeadline(item){
 const title=String(item.title||item.titile||'').normalize('NFKC').replace(/\s+/g,'');
 const urls=[item.sourceWebPromote,item.webSales,...(item.sourceLinks||[]).map(x=>x.url)];
 const row=VERIFIED_DEADLINES.find(([url,marker])=>urls.includes(url)&&title.includes(marker.normalize('NFKC').replace(/\s+/g,'')));
 return row?{date:row[2],confidence:'explicit',verifiedSource:row[3]}:null;
}
function resolvedDeadline(item){
 const parsed=contestDeadline(item),verified=verifiedDeadline(item),cached=item.deadlineInfo;
 const candidates=[parsed,verified,cached].filter(x=>x?.date);
 const confirmed=candidates.filter(x=>x.confidence==='explicit').sort((a,b)=>b.date.localeCompare(a.date))[0];
 const latest=candidates.sort((a,b)=>b.date.localeCompare(a.date))[0];
 return latest&&(!confirmed||latest.date>confirmed.date)?latest:(confirmed||parsed);
}

function isExpiredDeadline(info,today=taipeiDate()){
 return ['explicit','contextual'].includes(info?.confidence)&&!!info.date&&info.date<today;
}
function deadlineLabel(info){
 return info?.confidence==='explicit'?'截止：'+info.date:info?.confidence==='contextual'?'截止線索（依公告年份）：'+info.date:info?.date?'截止日期待確認（線索：'+info.date+'）':'截止日期待確認';
}

const FEEDS = [
  { name: '文化部競賽活動', url: 'https://cloud.culture.tw/frontsite/trans/SearchShowAction.do?category=13&method=doFindTypeJ', kind: '競賽' },
  { name: '文化部公開徵選', url: 'https://cloud.culture.tw/frontsite/trans/SearchShowAction.do?category=14&method=doFindTypeJ', kind: '徵選' }
];
const TARGET_SITES = [
 {name:'獎金獵人',url:'https://bhuntr.com/tw'},
 {name:'點子秀',url:'https://news.idea-show.com/',extraUrls:['https://news.idea-show.com/active/']},
 {name:'中華民國美術設計協會',url:'https://www.gda-tw.org/news/notelist.php'},
 {name:'臺灣藝術教育網',url:'https://ed.arte.gov.tw/ch/index.aspx',extraUrls:['https://ed.arte.gov.tw/ch/content/m_compete.aspx']},
 {name:'臺藝大視傳系',url:'https://vcd.ntua.edu.tw/compnews'},
 {name:'文化部獎補助資訊網',url:'https://grants.moc.gov.tw/'}
];
const RELEVANT = /設計|插畫|繪畫|美術|海報|漫畫|圖像|書法|攝影|動畫|影像|短影音|影片|視覺|藝術|創意|生成式|貼圖|平面|文學|文藝|詩|對聯|徵聯|標語|命名|徵稿|徵文|散文|小說|歌詞|文字|文案|劇本|寫作|音樂|歌曲|作曲|作詞|配樂|聲音|樂曲|徵件|競賽|比賽|徵選|公開徵求|創作|AI|logo/i;
const EXCLUDE = /才藝表演|舞蹈比賽|體育競賽|運動賽|歌唱選秀|合唱比賽|歌唱比賽|歌唱競賽|音樂會|演唱會|徵才|徵人|招聘/i;

function normalizePayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.result)) return payload.result;
  throw new Error('來源回傳格式不是預期的 JSON 陣列');
}
function searchableText(item) {
  return [item.title, item.titile, item.category, item.showUnit, item.masterUnit,
    item.descriptionFilterHtml, item.comment, item.sourceWebName].flat().join(' ');
}
function hostName(item) {
  return [item.masterUnit, item.showUnit, item.sourceWebName].flat().filter(Boolean).join('、');
}
function normalizeItem(item, kind) {
  return {
    UID: item.UID ?? item.uid ?? '',
    title: item.title ?? '',
    titile: item.titile ?? '',
    category: item.category ?? '',
    showUnit: item.showUnit ?? '',
    masterUnit: item.masterUnit ?? '',
    descriptionFilterHtml: item.descriptionFilterHtml ?? '',
    comment: item.comment ?? '',
    sourceWebName: item.sourceWebName ?? '',
    sourceWebPromote: item.sourceWebPromote ?? '',
    webSales: item.webSales ?? '',
    startDate: item.startDate ?? '',
    endDate: item.endDate ?? '',
    editModifyDate: item.editModifyDate ?? '',
    _kind: kind
  };
}
async function withRetry(label, operation, attempts=3) {
  let lastError;
  for(let attempt=1;attempt<=attempts;attempt++){
    try{return await operation();}
    catch(error){
      lastError=error;
      console.warn(label+' attempt '+attempt+'/'+attempts+': '+String(error));
      if(attempt<attempts)await new Promise(resolve=>setTimeout(resolve,1500*attempt));
    }
  }
  throw lastError;
}
async function fetchSource(feed) {
  return withRetry(feed.name, async()=>{
    const response = await fetch(feed.url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(35000) });
    if (!response.ok) throw new Error(feed.name + ' HTTP ' + response.status);
    const payload = await response.json();
    const items = normalizePayload(payload).filter(item => item && typeof item === 'object' && (item.title||item.titile));
    return items.map(item => normalizeItem(item, feed.kind));
  });
}
function decodeHtml(v){return String(v||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>').replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g,' ').trim();}
function extractPageText(html){
 const title=(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||'';
 const headings=[...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map(m=>decodeHtml(m[1])).filter(Boolean);
 const body=String(html||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<nav[\s\S]*?<\/nav>/gi,' ').replace(/<footer[\s\S]*?<\/footer>/gi,' ');
 return [decodeHtml(title),...headings,decodeHtml(body)].filter(Boolean).join(' ').slice(0,16000);
}
async function fetchHtml(url,timeout=16000){
 const res=await fetch(url,{headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (compatible; ContestScreenWorkbench/3.1; +https://github.com/BlackZero777/contest-screen-public)'},signal:AbortSignal.timeout(timeout)});
 if(!res.ok)throw new Error('HTTP '+res.status);
 return await res.text();
}
async function fetchTargetSite(site){
 const entryUrls=[site.url,...(site.extraUrls||[])];
 const pages=await Promise.allSettled(entryUrls.map(async url=>({url,html:await withRetry(site.name+' '+url,()=>fetchHtml(url),3)})));
 const successful=pages.filter(x=>x.status==='fulfilled').map(x=>x.value);
 if(!successful.length)throw new Error(pages.map(x=>x.reason?.message||'讀取失敗').join('; '));
 const candidates=[];
 for(const page of successful){
  const anchors=[...page.html.matchAll(/<a\b([^>]*)href=["']([^"'#]+)["']([^>]*)>([\s\S]*?)<\/a>/gi)];
  for(const m of anchors){
   const title=decodeHtml(m[4]).replace(/\s+/g,' ').trim();
   if(title.length<4)continue;
   let url;try{url=new URL(m[2],page.url).href;}catch{continue;}
   if(!/^https?:/i.test(url)||url===page.url)continue;
   if(candidates.some(x=>x.sourceWebPromote===url))continue;
   candidates.push(normalizeItem({UID:'site:'+url,title,sourceWebName:site.name,sourceWebPromote:url,comment:'直接從指定網站列表擷取的線索，詳細資格與截止資訊待核對。'},'指定網站線索'));
  }
 }
 const shortlist=candidates.filter(x=>{const t=[x.title,x.comment].join(' ');return RELEVANT.test(t)&&/競賽|比賽|大賽|徵件|徵選|徵稿|徵文|投稿|獎項|參賽|作品募集|公開徵求/i.test(t);}).slice(0,12);
 const details=await Promise.allSettled(shortlist.map(async item=>{
  const html=await fetchHtml(item.sourceWebPromote,12000);
  const text=extractPageText(html);
  return {...item,descriptionFilterHtml:text,comment:text||item.comment};
 }));
 const enriched=details.map((result,i)=>result.status==='fulfilled'?result.value:shortlist[i]);
 const kept=dedupe([...enriched,...candidates.filter(x=>!shortlist.some(y=>y.sourceWebPromote===x.sourceWebPromote))].filter(isUsefulSearchClue));
 return {fetched:candidates.length,items:kept,entryPages:successful.length,detailPages:details.filter(x=>x.status==='fulfilled').length};
}
const STUDENT_ONLY = /(?:僅限|只限|限於|限)\s*(?:全國)?(?:大專院校|大學|研究所|高中職|高中|高職|專科)?\s*(?:在學)?學生(?:參賽|報名|參加)?|學生專屬(?:競賽|比賽|徵件|組)?|限學生(?:參加|報名|參賽)?|在學學生限定|學生限定(?:競賽|比賽|徵件)?|(?:全國|全球)?(?:華文)?學生[^。；;]{0,12}(?:比賽|競賽|大賽|文學獎|創作獎)/i;
function isUsefulSearchClue(item) {
  const contentText = [item.title,item.titile,item.category,item.descriptionFilterHtml,item.comment].flat().join(' ');
  if (STUDENT_ONLY.test(contentText)) return false;
  const hasTopic = RELEVANT.test(contentText);
  const hasContestSignal = /競賽|比賽|大賽|徵件|徵選|徵稿|徵文|投稿|創作大賽|獎項|參賽|作品募集|公開徵求/i.test(contentText);
  const obviousNoise = /維基百科|wikipedia|自由行|旅遊攻略|觀光資訊網|總統府|首頁|新聞首頁|天氣預報|網站導覽|會員登入|聯絡我們|隱私權|網站地圖/i.test(String(item.title||''));
  return hasTopic && hasContestSignal && !obviousNoise && !EXCLUDE.test(contentText);
}
function dedupe(items) {
  const seen = new Set();
  return items.filter(item => {
    const key = item.UID || ((item.title || item.titile) + '|' + hostName(item));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function cleanTitle(value) {
  return decodeHtml(value).toLowerCase()
    .replace(/[（(](?:歡迎參加|歡迎報名|截止[^）)]*)[）)]/g, '')
    .replace(/[，,、]\s*(?:20\d{2}[年./-]\s*)?\d{1,2}[月./-]\s*\d{1,2}日?截止.*$/i, '')
    .replace(/[，,、]\s*(?:歡迎參加|歡迎報名).*$/i, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}
function contestKey(item) {
  const title = cleanTitle(item.title || item.titile || '');
  const hasEditionYear = /20\d{2}/.test(title);
  const dateYear = String(item.startDate || item.endDate || '').match(/20\d{2}/)?.[0] || '';
  return title + (hasEditionYear ? '' : '|year:' + dateYear);
}
function announcementSnapshot(item, observedAt) {
  const title = decodeHtml(item.title || item.titile || '');
  const description = decodeHtml(item.descriptionFilterHtml || item.comment || '').slice(0, 500);
  const sourceUrl = item.sourceWebPromote || item.webSales || '';
  const sourceName = item.sourceWebName || item.showUnit || item.masterUnit || '來源未提供';
  const fingerprint = [cleanTitle(title), item.startDate || '', item.endDate || '', description].join('|');
  return {sourceName,sourceUrl,title,startDate:item.startDate||'',endDate:item.endDate||'',description,fingerprint,observedAt};
}
function mergeContestRecords(items, previous, observedAt) {
  const previousMap = new Map((previous?.records || []).map(item => [item.recordKey || contestKey(item), item]));
  const groups = new Map();
  for (const item of items) {
    const key = contestKey(item);
    if (!key || key === '|year:') continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const merged = [];
  for (const [key, group] of groups) {
    const primary = group.find(x => x._kind !== '指定網站線索') || group[0];
    const prior = previousMap.get(key);
    const priorHistory = prior?.announcementHistory || [];
    const currentSnapshots = group.map(x => announcementSnapshot(x, observedAt));
    let announcementUpdated = false;
    const nextHistory = [...priorHistory];
    for (const snapshot of currentSnapshots) {
      const sameSource = nextHistory.filter(x => (x.sourceUrl || x.sourceName) === (snapshot.sourceUrl || snapshot.sourceName));
      const priorHasContent = sameSource.some(x => String(x.description || '').length >= 80 && !String(x.description || '').includes('直接從指定網站擷取的線索'));
      const currentHasContent = String(snapshot.description || '').length >= 80 && !String(snapshot.description || '').includes('直接從指定網站擷取的線索');
      if (priorHasContent && currentHasContent && !sameSource.some(x => x.fingerprint === snapshot.fingerprint)) announcementUpdated = true;
      if (!nextHistory.some(x => x.fingerprint === snapshot.fingerprint && x.sourceUrl === snapshot.sourceUrl && x.sourceName === snapshot.sourceName)) {
        snapshot.version = sameSource.length + 1;
        nextHistory.push(snapshot);
      }
    }
    const sourceLinks = [];
    for (const item of group) {
      const url = item.sourceWebPromote || item.webSales || '';
      const name = item.sourceWebName || item.showUnit || item.masterUnit || '來源未提供';
      if (!sourceLinks.some(x => x.url === url && x.name === name)) sourceLinks.push({name,url});
    }
    merged.push({
      ...primary,
      recordKey:key,
      editionKey:key,
      sourceLinks,
      announcementHistory:nextHistory.slice(-12),
      firstSeenAt:prior?.firstSeenAt || observedAt,
      lastSeenAt:observedAt,
      isNew:!prior,
      announcementUpdated
    });
  }
  return merged;
}

const outcomes = await Promise.allSettled(FEEDS.map(async feed => ({ feed, items: await fetchSource(feed) })));
const official = outcomes.flatMap(outcome => outcome.status === 'fulfilled' ? outcome.value.items : []);
for (const [i,outcome] of outcomes.entries()) {
  if(outcome.status==='rejected')console.warn('Official source unavailable: '+FEEDS[i].name+' '+String(outcome.reason));
}
// Official feeds and designated websites are independent; never abort before checking both.
let previous=null;
try{const oldText=await readFile(OUTPUT,'utf8');const marker='window.ContestDiscoveryFeed = ';const begin=oldText.indexOf(marker);const finish=oldText.lastIndexOf(';');if(begin<0||finish<=begin)throw new Error('舊版資料格式無法辨識，為避免遺失更新紀錄，停止覆寫。');previous=JSON.parse(oldText.slice(begin+marker.length,finish));}catch(error){if(error.code!=='ENOENT')throw error;}
const observedAt=new Date().toISOString();
const pausedSources=new Set((previous?.manualSearchSources||[]).map(x=>x.url));
const siteOutcomes=await Promise.allSettled(TARGET_SITES.map(site=>pausedSources.has(site.url)?Promise.resolve({manual:true,fetched:0,items:[],entryPages:0,detailPages:0}):fetchTargetSite(site)));
const rawSiteResults=siteOutcomes.map((o,i)=>({name:TARGET_SITES[i].name,url:TARGET_SITES[i].url,status:o.status==='fulfilled'?(o.value.manual?'manual':o.value.fetched?'success':'empty'):'failed',fetched:o.status==='fulfilled'?o.value.fetched:0,kept:o.status==='fulfilled'?o.value.items.length:0,entryPages:o.status==='fulfilled'?(o.value.entryPages||0):0,detailPages:o.status==='fulfilled'?(o.value.detailPages||0):0,error:o.status==='rejected'?String(o.reason?.message||o.reason):''}));
const sourceHealth={...(previous?.sourceHealth||{})};
const countThisRun=process.env.GITHUB_EVENT_NAME==='schedule';
for(const result of rawSiteResults){
 const oldHealth=sourceHealth[result.url]||{consecutiveNoData:0};
 if(result.status==='manual')continue;
 const noData=result.status==='failed'||result.kept===0;
 sourceHealth[result.url]={
  name:result.name,url:result.url,lastStatus:result.status,
  consecutiveNoData:countThisRun?(noData?Number(oldHealth.consecutiveNoData||0)+1:0):Number(oldHealth.consecutiveNoData||0),
  lastCheckedAt:observedAt
 };
}
const manualSearchSources=TARGET_SITES.map(site=>sourceHealth[site.url]).filter(x=>Number(x?.consecutiveNoData||0)>=3).map(x=>({...x,reason:'連續三次同步未取得可用競賽線索，已暫停自動抓取，請手動開啟來源檢查。'}));
const manualUrls=new Set(manualSearchSources.map(x=>x.url));
const siteResults=rawSiteResults.map(x=>manualUrls.has(x.url)?{...x,status:'manual',error:x.error||'已暫停自動抓取，請手動搜尋'}:x);
const siteItems=siteOutcomes.flatMap(o=>o.status==='fulfilled'?o.value.items:[]);
const all = [...official, ...siteItems];
// Keep confirmed deadline evidence when an expired detail page cannot be fetched.
const deadlineCache={...(previous?.deadlineCache||{})};
const deadlineKey=x=>x.sourceWebPromote||x.webSales||x.UID||'';
for(const x of previous?.records||[]){const key=deadlineKey(x),info=resolvedDeadline(x);if(key&&info.confidence==='explicit'&&!deadlineCache[key])deadlineCache[key]=info;}
for(const x of all){const key=deadlineKey(x),parsed=resolvedDeadline(x);const hasDetail=!!String(x.descriptionFilterHtml||'').trim();x.deadlineInfo=parsed.confidence==='explicit'?parsed:(!hasDetail&&key&&deadlineCache[key]?deadlineCache[key]:parsed);if(key&&parsed.confidence==='explicit')deadlineCache[key]=parsed;else if(key&&hasDetail&&parsed.date&&parsed.date>String(deadlineCache[key]?.date||''))delete deadlineCache[key];}

const filtered = dedupe(all.filter(isUsefulSearchClue))
  .sort((a, b) => {
    const aSearch = a._kind === '指定網站線索' ? 1 : 0;
    const bSearch = b._kind === '指定網站線索' ? 1 : 0;
    return aSearch - bSearch || String(b.editModifyDate || b.startDate || '').localeCompare(String(a.editModifyDate || a.startDate || ''));
  });
if (!filtered.length) throw new Error('公開來源讀取成功，但沒有符合篩選條件的活動；為避免清空現有資料，停止更新。');


const active=filtered.filter(x=>!isExpiredDeadline(x.deadlineInfo,taipeiDate(new Date(observedAt))));
const freshRecords=mergeContestRecords(active,previous,observedAt);
if(!freshRecords.length)throw new Error('所有來源均未取得有效且未過期的競賽線索；保留舊快取，不更新時間。');
const unavailableKinds=new Set(FEEDS.filter((f,i)=>outcomes[i].status==='rejected'||!outcomes[i].value.items.length).map(f=>f.kind));
const unavailableSites=new Set(rawSiteResults.filter(r=>r.status!=='success'||r.kept===0).map(r=>r.name));
const freshKeys=new Set(freshRecords.map(x=>x.recordKey));
const retained=(previous?.records||[]).filter(x=>{
  if(freshKeys.has(x.recordKey||contestKey(x)))return false;
  if(!isUsefulSearchClue(x)||isExpiredDeadline(resolvedDeadline(x),taipeiDate(new Date(observedAt))))return false;
  return unavailableKinds.has(x._kind)||(x._kind==='指定網站線索'&&(unavailableSites.has(x.sourceWebName)||(x.sourceLinks||[]).some(link=>unavailableSites.has(link.name))));
}).map(x=>({...x,isNew:false,announcementUpdated:false,retainedFromCache:true}));
const mergedRecords=[...freshRecords,...retained]
  .sort((a,b)=>Number(b.isNew)-Number(a.isNew)||Number(b.announcementUpdated)-Number(a.announcementUpdated)||String(b.editModifyDate||b.startDate||'').localeCompare(String(a.editModifyDate||a.startDate||'')))
  .slice(0,700);
const oldKeys=new Set((previous?.records||[]).map(x=>x.recordKey||contestKey(x)));
const added=mergedRecords.filter(x=>!oldKeys.has(x.recordKey)).length;
const updatedAnnouncements=mergedRecords.filter(x=>x.announcementUpdated).length;
const updateEntry={generatedAt:observedAt,added,updatedAnnouncements,total:mergedRecords.length,retained:retained.length,partial:unavailableKinds.size>0||unavailableSites.size>0,official:outcomes.map((o,i)=>({name:FEEDS[i].name,status:o.status==='fulfilled'?(o.value.items.length?'success':'empty'):'failed',fetched:o.status==='fulfilled'?o.value.items.length:0,error:o.status==='rejected'?String(o.reason?.message||o.reason):''})),sites:siteResults};
const syncHistory=[updateEntry,...(previous?.syncHistory||[])].slice(0,3);

const payload = {
  generatedAt: updateEntry.generatedAt,
  partial: updateEntry.partial,
  retainedCount: retained.length,
  syncHistory,
  sources: [
    ...FEEDS.map(({ name, url }) => ({ name, url, type: 'official_public_data' })),    { name: '獎金獵人', url: 'https://bhuntr.com/tw', type: 'targeted_search_clue' },
    { name: '點子秀', url: 'https://news.idea-show.com/', type: 'targeted_search_clue' },
    { name: '中華民國美術設計協會', url: 'https://www.gda-tw.org/news/notelist.php', type: 'targeted_search_clue' },
    { name: '臺灣藝術教育網', url: 'https://ed.arte.gov.tw/', type: 'targeted_search_clue' },
    { name: '臺藝大視傳系', url: 'https://vcd.ntua.edu.tw/compnews', type: 'targeted_search_clue' },
    { name: '文化部獎補助資訊網', url: 'https://grants.moc.gov.tw/', type: 'targeted_search_clue' }
  ],
  totalFetched: all.length,
  officialFetched: official.length,
  targetSites: siteResults,
  sourceHealth,
  manualSearchSources,
  deadlineCache,
  recordCount: mergedRecords.length,
  records: mergedRecords
};
const content = '/* Auto-generated by scripts/sync-contests.mjs. Do not edit manually. */\nwindow.ContestDiscoveryFeed = ' + JSON.stringify(payload, null, 2) + ';\n';
await writeFile(OUTPUT, content, 'utf8');
console.log('Retained '+retained.length+' cached records from unavailable sources; partial='+updateEntry.partial);
console.log('Synced ' + official.length + ' official records and ' + siteItems.length + ' direct-site clues; kept ' + filtered.length + ' candidates; excluded '+(filtered.length-active.length)+' expired deadlines.');
