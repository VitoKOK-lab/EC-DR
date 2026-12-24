// ===================================================================
// EC-DR 精簡版 — 只保留三件事：月排程、新片上架、舊片重覆上架
// 角色：管理員（Vito）＋ 剪輯。已移除：交辦、KPI、日報、稽核、二創、商品庫。
// 資料層走 Firestore（fb.js 提供 window.DB）；商業邏輯都在前端。
// ===================================================================
// 職位。intl＝巴基斯坦團隊（全英文介面，做英/泰版二創）。
// mkt／svc／ship 是後來加的不剪片職位，權限與畫面比照 cs。
// pick＝選品行銷（v138）：從「商品」出發幫商品配一支影片、送老闆審核，畫面與權限比照 cs，
// （原本額外多一頁「選品配對」，v175 整頁移除，老闆要重新設計。）
// design＝設計師（v210）：**已於後續版本移除**（唯一用過這個職位的人 Jessica 帳號已刪除，
// 選品清單功能對所有人關閉——見下方 PERMS 移除 curate 的說明）。底下的選品清單程式碼
// （viewCurate 以及一大段輔助函式）刻意保留沒刪，純粹是不會再被任何入口叫到的死碼；
// 之後真的要重新設計選品功能，這些邏輯可以參考回收。
const ROLE_LABEL = {boss:"管理員", manager:"經理人", editor:"剪輯", mkt:"行銷", pick:"選品行銷",
                    svc:"客服", ship:"出貨", cs:"員工", hr:"人資", intl:"巴基斯坦"};
const ROLE_LABEL_EN = {boss:"Admin", manager:"Manager", editor:"Editor", mkt:"Marketing", pick:"Curation Marketing",
                       svc:"Customer service", ship:"Shipping", cs:"Staff", hr:"HR", intl:"Pakistan"};
const roleEn=(r)=>ROLE_LABEL_EN[r]||ROLE_LABEL_EN.editor;
// 篩選下拉是在挑「一群人」，用複數才讀得順（個人徽章仍用上面的單數）
const ROLE_GROUP_EN={boss:"Admins", manager:"Managers", editor:"Editors", mkt:"Marketing", pick:"Curation Marketing",
                     svc:"Customer service", ship:"Shipping", cs:"Staff", hr:"HR", intl:"Pakistan"};
// 會打卡、進團隊看板與出勤的所有職位（不含管理員／經理人）。顯示順序見 ROLE_ORDER。
const STAFF_ROLES=["editor","mkt","pick","svc","ship","cs","hr","intl"];
// 不剪片的職位：不顯示影片數字、不指派毛片、不用選一創／二創分工
const NO_EDIT_ROLES=["mkt","pick","svc","ship","cs","hr"];
// 這個職位的畫面用不用得到影片資料。
// ⚠️ 判斷依據不是「他有沒有影片庫分頁」，也不是「他剪不剪片」，
//    而是逐頁比對過「拿掉影片資料畫出來有沒有變」——
//    「選品行銷」不剪片，但仍然拿得到影片資料（新設計要用）—— 見 NO_VIDEO_ROLES。
//    以後新增職位或新增卡片，請照同一個方法驗一次（tests/smoke-v139.js 有現成的比對），
//    不要用猜的。
//
// ⚠️⚠️ v152 更正：這裡原本寫「人資看起來像是要用，實測他那兩頁完全沒差」——
//    那句話是錯的，而且 smoke-v139 的比對當時是**空轉**的（樣本影片沒有 editor、
//    完成日也不在當月，有沒有影片資料兩邊都是 0，所以比得出「一樣」）。
//    拿正式資料在真瀏覽器實測：團隊看板的「本月完成」管理員看到 168、
//    人資／行銷／客服／出貨看到 **0**。那不是空白，是**假數字** ——
//    十三個人每天在看一份說「這個月沒人做事」的表。
//    現在分兩邊處理：
//      ① 人資要查剪輯的完成狀況（v152 的新分頁），所以他真的需要影片資料 → 移出這份清單。
//      ② 其他不剪片的職位照舊不下載，但團隊看板上那幾個算不出來的欄位與圖表
//         直接**不顯示**（見 viewTeam 的 needVideos() 判斷），不再假裝是 0。
// 不需要影片資料的職位 —— 他們的畫面（每日工作／看板／溝通）算不出剪輯產量，
// 硬載 986 支影片只是讓手機開得慢。
// v181：選品行銷（pick）加進來 —— 她們不剪片，看板上「剪片速度／平均工時」
// 那幾欄對她們永遠是「—」，卻要付整包影片的下載成本。
const NO_VIDEO_ROLES=["mkt","svc","ship","cs","pick"];
function needVideos(role){
  const r=role||currentRole();
  return !NO_VIDEO_ROLES.includes(r);
}
// 這個人需要影片資料、但一支都還沒到 ＝ 還在載入中（不是「沒有影片」）。
// 用來把「找不到影片」跟「還沒載完」分開講，也用來在畫面上提示。
function videosLoading(){
  if(!needVideos()) return false;
  if(!(window.DB && window.DB.videosWatched && window.DB.videosWatched())) return true;
  return !((STATE&&STATE.videosAll)||[]).length;
}
const ROLE_TABS = {
  // 月排程合一：一個「月排程」分頁，裡面用平台選單切換（社群媒體／海外 TikTok／蝦皮／馬來）
  // 「團隊看板」全員都看得到：誰被交辦了什麼、處理到哪、今日與本月成效（純檢視、不能操作）
  // v181：儀表板＋流程中控＋團隊看板 → 一個「看板」（三頁在手機上合計 45 個螢幕，
  //       而且同一個人的卡片同時出現在三頁）。操作紀錄與回收桶收進「設定」——
  //       兩個都是偶爾才用的維護工具，不該佔導覽列。老闆 11 個分頁 → 8 個。
  //
  // ⚠️ v207 起，「影片成效／剪輯產出／出勤／大流量影片」**不准寫在這裡** ——
  //    老闆：「不要有人有任何預設的權限，都要可以勾選的。」那四頁改由 PERMS 的
  //    勾選決定（myTabs 在下面補進來）。寫回這裡等於偷偷給一個預設值，
  //    而且權限頁上完全看不出來。這裡只剩「每個人本來就要有的基本頁」。
  boss:    [["board","看板"],["videos","影片庫"],["cal","月排程"]],
  // 經理人也有儀表板（老闆要求）。儀表板上的卡片本來就各自分角色：
  // 員工視角只有主管看得到、指派毛片看 canAssignWork()，所以直接給整頁是安全的。
  // 放第一個 —— 她最常用的多選交辦卡就在那上面。
  manager: [["board","看板"],["videos","影片庫"],["cal","月排程"]],   // 經理人（Regina）：流程中控（備片警示＋指派＋交辦回報）＋影片庫＋月排程；管理員看得到同一頁
  // 台灣剪輯與巴基斯坦剪輯分頁完全相同（只差介面語言）；二創區已整合進「上班計畫」的「建立二創版本」卡
  editor:  [["work","每日工作"],["board","看板"],["videos","影片庫"],["cal","月排程"]],
  intl:    [["work","My Day"],["board","Board"],["videos","Library"],["cal","Schedule"]],
  cs:      [["work","每日工作"],["board","看板"]],   // 不剪片的職位：只做交辦工作與每日匯報
  // 人資：看板是基本頁；剪輯產出與出勤改成在權限頁勾（v207）
  hr:      [["board","看板"]],
};
// 行銷／客服／出貨：畫面與權限比照「員工」
ROLE_TABS.mkt = ROLE_TABS.svc = ROLE_TABS.ship = ROLE_TABS.cs;
// 選品行銷：畫面與權限比照「員工」。
ROLE_TABS.pick = ROLE_TABS.cs;
const PUB_TIMES = ["10:00","12:00","16:00"];   // 固定三個上片時間
// ── 上片時間一律只選「整點」（v177，老闆指定：「以整點選就好，不用分」）──
// 為什麼不用 <input type="time">：那個一定會出現分鐘，手機上還要撥兩個滾輪，
// 而實際上片時間本來就是抓整點（PUB_TIMES 也都是整點）。改成 24 個選項的下拉，
// 一次點到位，也不可能存進 10:37 這種對不上排程的時間。
const HOURS=Array.from({length:24},(_,h)=>String(h).padStart(2,"0")+":00");
// 舊資料可能有 10:30 這種：不丟掉，補進選單裡（不然一存檔就被洗成別的時間）
function hourOptions(cur, blankLabel){
  const v=String(cur||"").slice(0,5);
  const list=HOURS.slice();
  if(v && !list.includes(v)) list.push(v);          // 舊的非整點值，保留
  list.sort();
  return `<option value="">${esc(blankLabel||T("不指定","No time"))}</option>`
    + list.map(t=>`<option value="${t}" ${t===v?"selected":""}>${t}${HOURS.includes(t)?"":T("（舊資料）"," (legacy)")}</option>`).join("");
}
let STATE = null, CUR_TAB = null, ONLINE = true, LAST_RAW = null, BULK_BUSY = false;
// 本機還有沒送出去的寫入（打卡、交辦…）。這種東西自己看得到、別人看不到，
// 一定要標出來 —— 出過事：員工看到自己打了卡，主管看到他沒打卡。
let PENDING = false;
// fb.js 偵測到「連不連得上 Firestore」與「有沒有東西還沒送出去」時回呼這裡。
// ⚠️ ONLINE 以前宣告成 true 之後**整份程式碼再也沒有人更新它**，
//    所以那條「目前離線」的紅色橫幅永遠不會出現 —— 等於完全沒有離線偵測。
window.__onNet = function(st){
  const on=!!(st&&st.online), pd=!!(st&&st.pending);
  if(on===ONLINE && pd===PENDING) return;
  ONLINE=on; PENDING=pd;
  if(STATE) try{ render(); }catch(e){}
};
let VIEW_AS = null;   // 管理員「員工視角」：暫時以某員工身分檢視（唯讀預覽）
// 台灣時間（UTC+8）的今天／昨天。
// 這兩個值以前是 const，載入時算一次就固定 —— 分頁掛著跨過午夜之後，
// 交辦、新增工作、打卡都會被蓋上「前一天」的日期，然後隔天在自己的頁面上找不到。
// 現在改成每次重繪、每次寫入日期之前都用 refreshToday() 重算，並由午夜守衛主動翻頁。
function todayTW(){ return new Date(Date.now()+288e5).toISOString().slice(0,10); }
function ydayTW(){ return new Date(Date.now()+288e5-864e5).toISOString().slice(0,10); }
let today = todayTW();
let yesterday = ydayTW();
// 重算「今天」；真的跨日了才回 true（呼叫端可以順手重繪）
function refreshToday(){ const t=todayTW(); if(t===today) return false;
  today=t; yesterday=ydayTW(); return true; }
// 午夜守衛：分頁掛著跨過午夜時，主動把畫面翻到新的一天。
// 有彈窗開著或正在打字就先不翻（不打斷手上的編輯），today 維持舊值、下一輪再試 ——
// 期間只要有任何互動觸發 render()，日期還是會被 refreshToday() 補正，寫入不會蓋錯天。
function midnightWatch(){
  if(todayTW()===today) return;                                        // 還沒跨日
  const mr=document.getElementById("modalRoot");
  if(mr && String(mr.innerHTML||"").trim()) return;                    // 彈窗開著
  const ae=document.activeElement;
  if(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName||"")) return;   // 正在打字
  const oldY=yesterday;
  refreshToday();
  if(SHIFT_DATE===oldY) SHIFT_DATE=yesterday;   // 「每日匯報」的預設值沒被手動改過才跟著翻
  buildNav(); render();
}
if(typeof window!=="undefined" && window.addEventListener && typeof setInterval==="function"){
  const h=setInterval(midnightWatch, 30000);
  if(h && typeof h.unref==="function") h.unref();          // Node 測試環境不要卡住行程
  window.addEventListener("visibilitychange", midnightWatch);   // 手機切回前景時立刻補一次（背景計時器會被節流）
  window.addEventListener("focus", midnightWatch);
}

function realUser(){ return localStorage.getItem("ecdr_user") || ""; }
function currentUser(){ return VIEW_AS || realUser(); }   // 員工視角啟用時，畫面一律以該員工身分呈現
function setUser(n){ localStorage.setItem("ecdr_user", n); }
function currentRole(){
  const u = (STATE?.users||[]).find(x=>x.name===currentUser());
  return (u && u.role) || localStorage.getItem("ecdr_role") || "editor";
}
function ownerName(){ return (STATE && STATE.settings && STATE.settings.ownerName) || "Vito"; }
// 雙語：海外剪輯(intl)看英文、其他角色看中文（海外員工看到的畫面都要是英文）
function T(zh,en){ return currentRole()==="intl" ? en : zh; }
// 登入畫面專用：那時候 ecdr_role 還沒寫進 localStorage（海外同事第一次換裝置就會踩到），
// T() 會誤判成中文。改用手上已知的那個人的職位來決定語言。
function roleT(role){ return (zh,en)=> (role==="intl" ? en : zh); }
// 標點也要跟著語言走：中文用全形（）＋，英文用半形 () +
function paren(x){ return T("（"+x+"）"," ("+x+")"); }
function PLUS(){ return T("＋","+"); }
// 「看起來像介面、其實是設定資料」的中文詞（標籤、片源、影片類型）：
// 海外剪輯看到的畫面全是英文，這些混在裡面就很突兀。內建常見的幾個；
// 管理員可以在設定用「中文=English」自己加或改（settings.dataEn）。
// 沒有對照的就照原樣顯示 —— 品牌名、人名不硬翻。
const DATA_EN={
  "新片":"New","舊片":"Old","寵粉":"Fan perks","代理招商":"Agent recruiting","銷售":"Sales",
  "教育":"Education","個人成長":"Personal growth","珠寶介紹":"Jewelry","子女傳承":"Family legacy",
  "行業揭密":"Industry insider","經典語錄":"Quotes","生活分享":"Lifestyle","異國文化":"Culture",
  "行銷活動":"Campaign","流量型":"Reach","帶貨型":"Selling","官方IP":"Official IP",
};
function dataLabel(x){
  const t=String(x==null?"":x).trim();
  if(!t || currentRole()!=="intl") return t;
  const custom=(STATE&&STATE.settings&&STATE.settings.dataEn)||{};
  return custom[t] || DATA_EN[t] || t;
}
const ADMIN_NAME = "管理員"; // 管理員登入（設定／成員管理）
// v183（老闆指定「要改成 vito」）：畫面上顯示「Vito」，**資料庫照舊寫「管理員」**。
// 為什麼不直接改 ADMIN_NAME：正式資料裡已經有幾百筆 createdBy／assignedBy／logs
// 寫著「管理員」，改掉識別字串等於讓那些紀錄變成另一個人的。所以只換顯示的那一層。
// 職稱那一欄仍是「管理員」（老闆：「管理員就好」），頂列會是「Vito・管理員」。
const ADMIN_DISPLAY = "Vito";
function dispName(n){ const s=String(n==null?"":n); return s===ADMIN_NAME ? ADMIN_DISPLAY : s; }
function isOwner(){ return currentUser()===ADMIN_NAME; }
function myTabs(){ const t=(ROLE_TABS[currentRole()]||ROLE_TABS.editor).slice();
  // v178：「傳訊息」是每個人都有的（老闆的三塊之一）。放在最前面 ——
  // 有人找你、或你派出去的有回音，是每天最先要處理的事。
  // v183 改名：本來叫「溝通」，老闆說「把『溝通』名字改成『傳訊息』」。
  t.unshift(["chat", currentRole()==="intl"?"Messages":"傳訊息"]);
  // v185（老闆指定）：外包人員看不到月排程 —— 那是全公司的上片計畫，
  // 他只做被指派的片。（看板與成效那一層在 teamBoardBody 擋。）
  // ⚠️ v216：這裡以前是 `return t.filter(...)` —— **先回傳，跳過下面「勾起來的權限補成分頁」**
  //    那一段。結果外包的人不管在權限表勾了什麼，分頁永遠只有「傳訊息」。
  //    老闆 2026-09-15：「Jessica 為什麼有選品 但沒有這一頁」—— 陳鋒也一直是這樣。
  //    權限是老闆一格一格勾的，外包也算數；只有月排程照舊不給。改成最後才把 cal 拿掉。
  const ext=isOutsourced();
  // v196：「找影片」給拿到權限的人（老闆、經理人、或設定裡勾過的人）。
  // ⚠️ 海外剪輯（intl）不給 —— 這一頁整頁是中文的素材庫，他們用不到，
  //    而且給了就會有中文漏進英文介面（audit-lang 會抓）。
  if(currentRole()!=="intl" && canFindAssets()) t.push(["assets","Google Drive 影片搜尋"]);
  // v202：在權限表上被勾起來的分頁，補進來。
  // 海外剪輯（intl）一律不補 —— 這幾頁整頁是中文的，給了就是中文漏進英文介面。
  if(currentRole()!=="intl") PERM_KEYS.forEach(k=>{ const P=PERMS[k];
    if(P.tab && hasPerm(k) && !t.some(x=>x[0]===P.tab)) t.push([P.tab, P.label]); });
  // v262（老闆指定）：影片重排小工具，只有 Regina／Vito／管理員看得到
  if(canResch()){ t.push(["resch","影片重新排程"]); }
  if(isOwner()){ t.push(["settings","設定"]); }
  if(ext) return t.filter(x=>x[0]!=="cal").sort((a,b)=>tabPos(a[0])-tabPos(b[0]));
  // v207：分頁順序由 TAB_ORDER 決定，不是由「誰先被 push 進來」決定。
  // 權限改成逐人勾之後，同樣一個人今天勾兩項、明天勾三項，導覽列就會換位置 ——
  // 每天在用的人是靠位置點的，位置會跳比少一頁還難用。
  return t.slice().sort((a,b)=>tabPos(a[0])-tabPos(b[0])); }
// 導覽列的固定順序。不在表上的排到最後（順序照舊，不會被吃掉）。
const TAB_ORDER = ["chat","work","board","output","attend","videos","videosDF","cal","assets","perf","resch","settings"];
function tabPos(k){ const i=TAB_ORDER.indexOf(k); return i<0 ? TAB_ORDER.length : i; }
function nowIso(){ return new Date(Date.now()+288e5).toISOString().slice(0,19); } // 台灣時間 UTC+8
function weekdayZh(ds){ return "日一二三四五六"[new Date((ds||today)+"T00:00:00").getDay()]; }
function durationMin(a,b){ const s=new Date(a), e=new Date(b||nowIso()); if(isNaN(s)||isNaN(e)||e<s) return null; return Math.round((e-s)/60000); }

function toast(msg, isErr){
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "toast show" + (isErr?" err":"");
  setTimeout(()=>{ t.className = "toast"; }, 2600);
}

// ---------- ID / 影片預設記錄 ----------
// 文件編號產生器：時間戳（跨裝置不同）＋同一頁的遞增序號（同毫秒連按也不同）＋亂數（跨裝置保險）
let UID_SEQ=0;
function uid(prefix){
  UID_SEQ=(UID_SEQ+1)%1296;
  return prefix + Date.now().toString(36)
       + UID_SEQ.toString(36).padStart(2,"0")
       + Math.floor(Math.random()*46656).toString(36).padStart(3,"0");
}
// 影片文件 ID：一定要「跨裝置不會撞號」。
// 舊版是掃自己這台看到的最大編號 +1 → 兩個人幾乎同時新增會算出同一個 ID，
// 後寫的那筆會整份覆蓋前一筆（Firestore set），先建的影片就這樣無聲消失。
// 也會撞到回收桶裡（已軟刪除、不在 STATE.videos）的舊編號。
// 改成 時間戳(base36) + 亂數，各自產生、永不重複。
function newVideoId(){ return uid("V"); }
// 人看的編號：民國年＋月日（7 碼）＋當日序號（3 碼）。含回收桶一起掃，才不會重覆。
// 每一家公司有自己的一套編號（v132）。
// code 是「人看的編號」，不是文件 ID（那個是 V+時間戳+亂數，本來就永不重複），
// 所以各家各自從 001 開始不會有任何資料問題。
// 想在編號上一眼看出是哪一家，就在設定裡給那家一個前綴（例如 C、S）——
// 留空就跟原本一模一樣。前綴只留英數與 -，免得跑進正規式裡爆掉。
// 各家的標籤／片源／投放平台完全不一樣（長照的關鍵字跟珠寶毫無關係），
// 所以這幾個設定欄位要跟著帳號走。做法：欄位名加上帳號代號的後綴。
//   第一家 → videoTags / sources / postPlatforms（原本的欄位，既有資料不動）
//   其他家 → videoTags__care / sources__care / postPlatforms__care
// 這樣連 Firestore 的 arrayAdd／arrayDel 都能照用（欄位名本來就是參數）。
function brandField(base){ return BRAND ? (base+"__"+BRAND) : base; }
function brandSetting(base){ const st=(STATE&&STATE.settings)||{}; return st[brandField(base)]; }
function brandCodePrefix(id){
  const b=brandList().find(x=>x.id===String(id===undefined?BRAND:(id||"")));
  return String((b&&b.codePrefix)||"").replace(/[^A-Za-z0-9-]/g,"").slice(0,6);
}
function nextVideoCode(seen){
  const [Y,M,D]=today.split("-");
  const pre=brandCodePrefix()+`${(+Y-1911)}${M}${D}`;
  const re=new RegExp("^"+pre.replace(/[-]/g,"\\$&")+"(\\d{3})$");
  let seq=0;
  const scan=(arr)=>(arr||[]).forEach(v=>{ const m=String((v&&v.code)||"").match(re); if(m) seq=Math.max(seq,+m[1]); });
  // 只掃這一家的（STATE.videos 已經依品牌切過）＋這一家回收桶裡的。
  // 各家獨立計號，所以不需要、也不應該掃到別家去。
  scan(STATE&&STATE.videos); scan(STATE&&STATE.deletedVideos); scan(seen);
  return pre+String(seq+1).padStart(3,"0");
}
// 影片的「完整標準結構」— 對應 SCHEMA.md（schemaVersion 2）。每筆寫入都用這個確保一致。
function newVideoRecord(over){
  const s=STATE.settings||{};
  const rec={ id: newVideoId(), code: nextVideoCode(),
    brand: BRAND,   // 目前在哪一家就建在哪一家（"" ＝第一家，既有資料天生就是）
    name:"", rawName:"", finalTitle:"", videoCopy:"", tags:[], subTag:"",
    mainType:"",   // 預設不分類（流量型是多數，不特別標）
    source:((brandSetting("sources")||[])[0])||"", stage:"待處理",
    editor:"", claimedBy:"", claimedAt:"", finishedAt:"", durationMin:null, assignedTo:"",
    createdBy:(typeof currentUser==="function"?(currentUser()||""):""), createdAt:nowIso(),   // 誰、何時建立（全員權限相同，靠這個追蹤）
    updatedAt:"", scheduledDate:null, publishTime:"", platforms:[],
    products:[], productUrl:"", note:"",
    reviewStatus:"", reviewNote:"", reviewedBy:"", reviewedAt:"",
    metrics:[], metricsAt:"",   // 平台成效（後端以「影片標題」比對後自動填）：每筆 {platform, account, views, likes, comments, shares, at}
    // 跨語言二創：locale=""＝台灣中文源片、"en"＝英文版；sourceVideoId＝英文版指回源片；nameEn/videoCopyEn＝源片選填英文摘要
    // account＝在地化版本上傳的海外帳號名（同源片同語言可有多支、各自帳號/成片）
    locale:"", sourceVideoId:"", nameEn:"", videoCopyEn:"", account:"",
    // 國內二創：channel="shopee"＝蝦皮版本（同語言、不同平台再剪一次）；沿用 sourceVideoId／account（蝦皮帳號名）
    channel:"",
    // 一創語言（原本影片是什麼語言拍的）：""＝中文（預設）、"th"泰、"en"英、"my"馬來
    origLang:"",
    driveFolder:"", publishedLink:"", socialLink:"", rawLink:"",
    refLink:"",   // 參考來源網址：這支的靈感／參考影片是哪來的
    cover:"",     // 封面圖網址（Firebase Storage，上傳時已壓縮）
    usageHistory:[], totalUsed:0,
    // 影片庫：""＝影片庫A（走完整生產流程）、"大流"＝影片庫大流（直接放成品）
    lib:"",
    // 大流的二創：不另外開一筆影片，直接記在原片底下。名字、封面、存檔資料夾都沿用原片
    remakes:[],
    locked:false, published:false, backupDone:false, socialScheduled:false };
  return Object.assign(rec, over||{});
}

// ---------- 選品配對：v175 整個移除（老闆要重新設計）----------
// 原本這裡有 products／matches 兩個集合的資料形狀（newProductRecord／newMatchRecord）
// 與三個判斷（matchVidDone／matchVidScript／videoAwaitingCuration）。
// 工作台整頁拿掉之後就沒有人用了，留著只會讓下一個讀 code 的人以為還有這個功能。
// 資料庫裡那兩個集合沒有動。

// ---------- 衍生計算 ----------
function parseDate(s){ s=String(s||"").slice(0,10); const d=new Date(s+"T00:00:00"); return isNaN(d)?null:d; }
function usedInWindow(v, days){
  const cut=new Date(); cut.setDate(cut.getDate()-days); const cutD=new Date(cut.toISOString().slice(0,10)+"T00:00:00"); let c=0;
  (v.usageHistory||[]).forEach(d=>{ const ds=(d&&typeof d==="object")?d.date:d; const dd=parseDate(ds); if(dd && dd>=cutD) c++; });
  return c;
}
function usageList(v){ return ((v&&v.usageHistory)||[]).map(d=> (d&&typeof d==="object")?{date:d.date,link:d.link||"",by:d.by||""}:{date:d,link:"",by:""})
  .filter(x=>x.date).sort((a,b)=>String(a.date).localeCompare(String(b.date))); }
// 某日的影片 = 手動排片(slots) ∪ 已完成且上片日=該日的影片（去重）
function dayVideoList(date){
  const seen=new Set(); const out=[];
  // 排程裡的每一格都是一次明確的「排片」動作，各自列一列 —— 不能按 videoId 併掉：
  // 大流的二創沿用原片的名字與 id，同一天排原片＋第 2 版的話，併掉就少一列，
  // 月曆上的「已排 N」也會跟看得到的列數對不上。slotIdx 帶出去給搬天／移出用。
  ((STATE.schedule||{})[date]?.slots||[]).forEach((s,i)=>{ if(s.videoId){ seen.add(s.videoId); out.push({videoId:s.videoId, slot:s, slotIdx:i}); } });
  // 海外二創(locale)／蝦皮二創(channel)版本走各自的排程月曆，不計入台灣月排程
  // 排程與剪輯是兩條獨立的線：一個人先把日期排好，其他人再照著剪。
  // 所以「排到這天」的影片一律算進來，不管剪完了沒 —— v99 之前這裡卡了 stage，
  // 導致排了日期但還沒剪完的片在月曆上完全看不到（等於排了也不知道自己排過）。
  // 出片面：影片庫A 與大流一起算。大流的片是成品，排進來就是當天要出的其中一支，
  // 「今天到底出幾支」不該分它從哪個庫來（生產面的數字才要分，見 decorate）。
  // 二創殼（isRemake）也要收：它是版本殼，isSourceVid 是 false，但它就是那天要出的片。
  // 少了它，排片人排的「上片日期」在月曆上完全看不到 —— 而那正是第三步的第一個動作。
  allLibVideos().forEach(v=>{ if((isSourceVid(v)||isRemake(v)) && schedLineOf(v)==="tw" && v.scheduledDate===date && !seen.has(v.id)){ seen.add(v.id); out.push({videoId:v.id, fromVideo:true}); } });
  return out;
}
// 每天上片目標：依「星期幾」設定 流量／寵粉／代理招商 各幾支（帶貨已併入寵粉，不分平假日）
const TYPE_ORDER=["流量型","寵粉","代理招商"];
const TYPE_SHORT={"流量型":"流","寵粉":"寵","代理招商":"代"};
const WD_ORDER=[1,2,3,4,5,6,0]; const WD_LABEL={0:"日",1:"一",2:"二",3:"三",4:"四",5:"五",6:"六"};
function defaultWeekdayTargets(){ const o={}; for(let d=0;d<7;d++) o[d]={"流量型":3,"寵粉":1,"代理招商":0}; return o; }
function weekdayTargets(){ const w=STATE.settings&&STATE.settings.weekdayTargets; return (w&&typeof w==="object")?w:defaultWeekdayTargets(); }
function dayTargets(date){ const wd=new Date((date||today)+"T00:00:00").getDay(); const w=weekdayTargets(); const t=w[wd]||w[String(wd)]||{};
  return {"流量型":+t["流量型"]||0,"寵粉":(+t["寵粉"]||0)+(+t["帶貨型"]||0),"代理招商":+t["代理招商"]||0}; }   // 舊資料的帶貨型併入寵粉
function daySumLegacy(date){ const t=dayTargets(date); return (t["流量型"]||0)+(t["寵粉"]||0)+(t["代理招商"]||0); }
// 每日應上片數（單一數字，不分類型）；未設定則沿用舊的「星期×類型」加總
function daySum(date){
  // 各家可以有自己的每日上片目標；沒設就沿用全公司那個數字
  const b=brandList().find(x=>x.id===BRAND);
  if(b && b.dailyTarget>0) return b.dailyTarget;
  const v=STATE.settings&&STATE.settings.dailyTarget;
  return (v!=null&&v!=="")?(+v||0):daySumLegacy(date); }
// 某天已排數量、缺口、是否排滿（以「總支數」計，不分類型）
function dayBreakdown(date){ const list=dayVideoList(date);
  const target=daySum(date), total=list.length;
  return {total, target, short:Math.max(0,target-total), full: total>=target}; }
// ── 「要不要去拍片」只能數新片（v194，老闆指定）─────────────────────
// 老闆：「雖然我們每天要排四支影片，但關於拍片這一件事情其實是一天一支新的影片，
//        其他三支是已經上過的舊片重新使用……並不是每天都要四支新的影片」。
//
// 原本「⚠ 要拍片了」是拿 dayBreakdown 算的 —— 那是**總支數 vs 每日上片目標**，
// 重播、大流全部算進去，所以它量的是「排程有沒有洞」，不是「還要不要去拍」。
// 正式資料實測（2026-09-10，未來 120 天）：每天實際排 2～5 支、最常見 3 支，
// 目標卻是 4 → 今天就不滿 → 連續排滿天數 **0 天** → 那張卡永遠亮紅字，等於沒有。
// 改成數新片之後是 **82 天**（連續排到 11/30），跟老闆說的「到 11 月都排滿了」對得上。
//
// 不算新片的兩種：① 重播格（slot.reused）—— 那支早就拍過了，重排不用再拍
//                ② 大流的片 —— 成品直接拿進來，沒經過拍片（理由見 decorate）
function dayNewList(date){
  return dayVideoList(date).filter(it=>{
    if(it.slot && it.slot.reused) return false;
    const v=vid(it.videoId);
    return !(v && isDF(v));
  });
}
// 每日新片目標（＝一天要拍幾支）。各家可以自己設，沒設就是 1。
// ⚠️ 預設**不能**跟著 daySum 走 —— 那正是老闆說錯掉的地方（上片 4 支 ≠ 要拍 4 支）。
function dayNewTarget(){
  const b=brandList().find(x=>x.id===BRAND);
  if(b && b.dailyNewTarget>0) return +b.dailyNewTarget;
  const v=STATE.settings&&STATE.settings.dailyNewTarget;
  return (v!=null&&v!=="")?Math.max(0,+v||0):1;
}
function dayNewBreak(date){ const total=dayNewList(date).length, target=dayNewTarget();
  return {total, target, short:Math.max(0,target-total), full: total>=target}; }
// 我目前進行中的影片數
// 進行中支數（顯示用，無上限）；bucket 可另傳做單一平台的顯示計數
function inProgressCount(name, bucket){ bucket=bucket||(x=>true);
  return (STATE.videos||[]).filter(v=>v.stage==="剪輯中"&&(v.claimedBy===name||v.editor===name)&&bucket(v)).length; }
function myInProgressCount(bucket){ return inProgressCount(currentUser(), bucket); }
// 新片＝該做的都做完、也上傳好了，排進上片日等著播出（預排上片日還沒到）
// 舊片＝過了預排上片日（已經播過，可以重播）
// 是否已過預排上片日（→ 已上傳、視為舊片，可重播）
function airedPast(v){ const d=String(v.scheduledDate||"").slice(0,10); return !!d && d < today; }

// ===== 公司／品牌（v131）==============================================
// 同一批剪輯服務好幾家公司。人、出勤、交辦是共用的（一天只上一次班），
// 分開的只有「內容」那一半：影片庫、月排程、待認領、毛片庫存、指派、成效。
//
// 第一家用空字串 "" —— 既有幾百支影片沒有 brand 欄位，天生就屬於它，
// 一筆資料都不用搬。跟 origLang:""＝中文、locale:""＝台灣同一個手法。
const BRAND_DEF={id:"", name:"泰熙爾札娜"};
function brandList(){
  const s=(STATE&&STATE.settings)||{};
  const extra=(Array.isArray(s.brands)?s.brands:[])
    .filter(b=>b && String(b.id||"").trim() && String(b.name||"").trim())
    .map(b=>({id:String(b.id).trim(), name:String(b.name).trim(), dailyTarget:+b.dailyTarget||0,
              dailyNewTarget:+b.dailyNewTarget||0, codePrefix:String(b.codePrefix||"")}));
  const first={id:"", name:String(s.brandName||"").trim()||BRAND_DEF.name, dailyTarget:0,
    dailyNewTarget:0, codePrefix:String(s.brandCodePrefix||"")};
  const seen=new Set([""]);
  return [first].concat(extra.filter(b=>!seen.has(b.id) && seen.add(b.id)));
}
function brandIds(){ return brandList().map(b=>b.id); }
function brandOf(v){ return String((v&&v.brand)||""); }

// ── 影片庫大流（v137）──────────────────────────────────────────────
// 兩個影片庫：A＝原本那個（走毛片→剪輯→審片的完整流程），大流＝直接放成品。
// 沿用這個專案一路在用的「空字串＝預設」寫法，既有 610 支影片一筆都不用改。
const DF_LIB="大流";
function isDF(v){ return String((v&&v.lib)||"")===DF_LIB; }
// 大流的片：decorate 把它從 STATE.videos 抽出去了，要看它一律走這裡
function dfVideos(){ return (STATE&&STATE.videosDF)||[]; }
// 兩個庫加在一起 —— 只有「出片面」的東西該用它（月排程、當天已排幾支）。
// ⚠️ 生產面（毛片庫存、待認領、審片、未拍、剪輯 KPI）一律不准用，那是 STATE.videos。
// 快取住是因為 vidxBuild 的快取靠陣列身分比對；每次回傳新陣列會讓索引每次重建。
let ALLLIB=null, ALLLIB_A=null, ALLLIB_D=null;
function allLibVideos(){
  const a=(STATE&&STATE.videos)||[], d=(STATE&&STATE.videosDF)||[];
  if(ALLLIB && ALLLIB_A===a && ALLLIB_D===d) return ALLLIB;
  ALLLIB = d.length ? a.concat(d) : a;    // 沒有大流就直接沿用原陣列，不多配置也不破壞索引快取
  ALLLIB_A=a; ALLLIB_D=d; return ALLLIB;
}
// 誰看得到「影片庫大流」：管理員、經理人、剪輯（海外不做大流）
// ===================================================================
// 權限（v202）
// ===================================================================
// 老闆：「這個功能要開權限，現在我的後台都沒有做好，權限還沒有明確可以依照人員新增。」
//
// 以前：職位決定一切，只有三個旗標（canAssign／canFindAssets／outsourced）能逐人開。
// 結果是 ——「想讓 Regina 看『影片成效』，只能把她升成管理員」，連設定、成員、
// 回收桶、操作紀錄一起給出去。中間沒有檔位。
//
// 現在（v207）：每一項功能一個 key，而且**職位一律不給任何預設**。
// 老闆：「不要有人有任何預設的權限，都要可以勾選的。」
//   ── 想給誰什麼，就去「設定 → 權限」把那一格勾起來，勾了才有，沒勾就是沒有。
//   ── 唯一的例外是管理員本人（ADMIN_NAME）：他是最高權限，全部都有，也不出現在表上。
//      （不然第一次設定會變成沒有人給得了權限，包含他自己。）
//
// 所有判斷一律走 hasPerm() —— 不要各寫一份條件，不然改了一邊，另一邊會默默不一樣
// （canMarkUrgent 共用 canAssignWork 就是這個理由，v195 已經吃過一次虧）。
//
// ⚠️ 設定／成員／回收桶／操作紀錄**刻意不在這張表裡**（老闆選的）：
//    拿到設定的人可以再把權限發給別人，那等於多配一把管理員鑰匙。
//    那一項照舊只認 isOwner()。
//
// ⚠️ ROLE_TABS 裡也不准再放這張表管得到的分頁（perf／output／attend／videosDF）——
//    放回去等於偷偷給一個預設值，而且畫面上完全看不出來。
// ⚠️ v208（老闆：「你的權限名要和上面的名字一樣，不然我不知這打勾是給什麼權，
//    像商品主檔是什麼？？」）：
//
//    `label` **必須跟畫面上看得到的字一模一樣**，不准自己取一個新詞。
//    有分頁的（有 tab 的那幾個）label 就是導覽列上的分頁名 —— 這一點是天生成立的，
//    因為 myTabs() 補分頁時用的就是這個 label；但**進去之後的 <h2> 也要同一個字**，
//    不然點進去看到另一個名字，一樣認不出來（剪輯產出／大流量影片就吃過這一虧）。
//
//    沒有分頁的那三個（指派毛片、改商品資料、看板主管版）本來就是藏在別頁裡的功能，
//    所以每一個都要寫 `where`：一路點到那裡的路徑，照畫面上的字寫。
//    權限表會把它印在欄名底下 —— 「這個勾是給什麼」要看得出來，不能靠猜。
const PERMS = {
  // 看板上那張卡的標題就是「🎬 指派毛片給員工」
  assign:{ label:"指派毛片", where:"看板 → 指派毛片給員工", legacy:"canAssign",
           why:"指派毛片給剪輯、排二創、標急件" },
  find:  { label:"Google Drive 影片搜尋", where:"上面的分頁", legacy:"canFindAssets",
           why:"搜尋 Google Drive 素材庫" },
  perf:  { label:"meta成效", where:"上面的分頁", tab:"perf", zhOnly:true,
           why:"各平台累計觀看、影片排行（含二創建議與排二創）、帶貨商品排行、剪輯二創成效" },
  output:{ label:"剪輯產出", where:"上面的分頁", tab:"output", zhOnly:true,
           why:"誰做完幾支、審過沒、檔案在哪" },
  // v243（老闆指定）：「巧芸可以按所有剪輯的影片審核」——她是一般員工（editor
  // 職位），不是主管。v242 讓 HR 審得動是借用她已經有的「lead」（看板主管版）
  // 權限，但 lead 同時還開了備片存量、指派毛片、未來排程、員工視角那一整組
  // 跟審片無關的東西——巧芸只要能審片，比照辦理等於多給一堆她不需要的東西。
  // 所以另外開一個單獨的權限，只管審片這一件事，不跟 lead 綁在一起。
  // 沒有獨立分頁，所以照 prod／plan 那幾個的規矩寫 where，不寫 tab。
  review:{ label:"審片", where:"剪輯產出 → 點進某一支片", zhOnly:true,
           why:"通過或退回剪輯剪好的片，不限於自己剪的那些" },
  attend:{ label:"出勤",     where:"上面的分頁", tab:"attend", zhOnly:true,
           why:"打卡紀錄、遲到早退、月報表" },
  // v240（老闆指定）：「把這一頁的標題移除不要讓人家選擇，因為這個頁面已經跟
  // 影片成效重複了」——「大流量影片」這個分頁（tab:"videosDF"）拿掉，導覽列
  // 不會再有這個按鈕，不管誰的權限表怎麼勾都選不到。
  // ⚠️ 這個權限鍵沒有整個刪掉：它還兼管「meta成效 → 影片排行 → 未建檔那幾筆」
  // 右邊的「補登到資料庫」按鈕（canAddOldVideo()，跟大流是同一批人但不是建進
  // 大流——見 v206 那段註解）。分頁關掉了，但補登舊片這件事還在用，所以改成
  // 用那顆按鈕的名字當 label（v208 規矩：label 要跟畫面上看得到的字一模一樣）。
  df:    { label:"補登到資料庫", where:"meta成效 → 影片排行 → 未建檔那幾筆", zhOnly:true,
           why:"把系統裡沒有的舊貼文手動補進正式影片庫（不是建進大流，大流分頁已經關掉）" },
  // v206：商品資料改錯會讓排行上兩個商品黏在一起、或一段歷史斷掉。
  // v208 改名：本來叫「商品主檔」—— 那是資料庫的講法，畫面上沒有那四個字。
  prod:  { label:"改商品資料", where:"meta成效 → 帶貨商品排行 → 點商品", zhOnly:true,
           why:"建檔、改名、換官網連結、標下架、把重複的兩筆合併" },
  // v208 改名：本來叫「主管看板」，但導覽列上只有「看板」一個分頁，
  //            沒有哪一頁叫「主管看板」—— 它是同一頁上主管才看得到的那幾區。
  lead:  { label:"看板（主管版）", where:"看板 → 全隊交辦、備片存量、今日成效", zhOnly:true,
           why:"全隊交辦、備片存量、成效" },
  // v210（選品 A-1）：這兩項先只是「勾得起來」，分頁與畫面在 A-2。
  // ⚠️ 刻意**還沒有** tab —— 有 tab 就會長出一個點進去空白的分頁。
  //    A-2 把畫面做出來時才補上 tab:"curate"。
  // 選品清單功能已關閉（唯一用過的人 Jessica 帳號已刪除）：curate 這一項整個拿掉，
  // 沒有任何入口能再點進 viewCurate()，那段程式碼保留但成為死碼。
  // plan 保留 ——「meta成效 → 帶貨商品排行」的「排二創」按鈕也靠這個權限
  // （見 canPlanRemake()），不是選品專屬，拿掉會波及那個無關的功能。
  plan:  { label:"排影片", where:"meta成效 → 帶貨商品排行 → 點商品", zhOnly:true,
           why:"幫商品排二創或開新片" },
};
const PERM_KEYS = Object.keys(PERMS);
function permsOf(u){ return Array.isArray(u&&u.perms) ? u.perms : []; }
// 這個人有沒有這一項。**只認逐人給的**（users.perms ∪ 舊旗標），職位不給任何東西。
// 沒有指名就看「現在畫面上是誰」—— 員工視角要看**被預覽的那個人**的權限，
// 不是看管理員自己的，不然預覽出來的畫面是假的。currentUser() 已經處理了 VIEW_AS。
function hasPerm(key, name){
  const P=PERMS[key]; if(!P) return false;
  const who = name || currentUser();
  // 管理員＝最高權限。他不在權限表上，也不需要誰來勾他。
  // ⚠️ 一定要比對**名字**不是職位：職位是可以在設定裡改的，比對職位就等於
  //    「把誰改成 boss，誰就變成管理員」。
  if(who===ADMIN_NAME) return true;
  const u = (STATE&&STATE.users||[]).find(x=>x&&x.name===who) || null;
  // 名單裡找不到這個人 → 什麼都沒有。
  // ⚠️ 這裡**絕對不能**退回 currentRole()：那個函式找不到人時會讀 localStorage 裡
  //    管理員自己的職位，於是預覽一個不存在的名字就借到了管理員權限。
  //    tests/smoke-v196.js 在守這一條。
  if(!u) return false;
  // 中文頁不給海外剪輯 —— 給了就是中文漏進英文介面（audit-lang 會抓）。
  // 權限頁上那幾格本來就不給勾，這裡是第二道：舊旗標或手改資料庫也擋得住。
  if(P.zhOnly && (u.role||"editor")==="intl") return false;
  if(permsOf(u).indexOf(key)>=0) return true;
  return !!(P.legacy && u[P.legacy]);   // 舊旗標照樣算數，資料庫不用搬
}
function seesDF(){ return hasPerm("df"); }
function brandName(id){ const b=brandList().find(x=>x.id===String(id||"")); return b?b.name:String(id||""); }
function brandMulti(){ return brandList().length>1; }        // 只有一家時整組 UI 不出現
// 選過的帳號記在 localStorage。**「有沒有選過」跟「選了哪一家」是兩件事** ——
// 空字串是合法的答案（＝第一家），所以要看 key 在不在，不能看值是不是空的。
let BRAND=(()=>{ try{ return localStorage.getItem("ecdr_brand")||""; }catch(e){ return ""; } })();
function brandPicked(){ try{ return localStorage.getItem("ecdr_brand")!==null; }catch(e){ return true; } }
function setBrand(id){
  const v=brandIds().includes(String(id||"")) ? String(id||"") : "";
  const first=!brandPicked();
  try{ localStorage.setItem("ecdr_brand", v); }catch(e){}
  if(v===BRAND && !first) return;
  BRAND=v;
  // 換家等於換一整份資料：重新切片再重畫（月曆／分頁的暫存狀態也一起歸零）
  CAL_YM=null; INTL_CAL_YM=null; CH_CAL={shopee:{ym:null,acct:""},ms:{ym:null,acct:""}};
  VID_Q=""; POOL_Q=""; AFP_Q=""; WORK_Q=""; POOL_FILTER="all"; VID_TAGS=new Set(); CUR_TAB=null;
  applyState(LAST_RAW);
}
// 齒輪選單裡的「切換影音帳號」：忘掉這次的選擇，回到選擇畫面
function pickBrandAgain(){
  try{ localStorage.removeItem("ecdr_brand"); }catch(e){}
  applyState(LAST_RAW);
}
// 登入後選一次的畫面。只有兩家以上、而且還沒選過的時候才出現 ——
// 大部分的人一輩子只會看到這一次，所以不做成每一頁都佔一條的常駐切換列。
function brandPickHTML(){
  const list=brandList();
  return `<div class="brandpick">
    <div class="bp-t">${T("要處理哪一個影音帳號？","Which account are you working on?")}</div>
    <div class="bp-s">${T("選一次就好，之後每次登入都會直接進到這一個。<br>要換的時候，按右上角齒輪裡的「切換影音帳號」。",
      "Pick once — you'll land here every time from now on.<br>To change it later, use “Switch account” in the gear menu.")}</div>
    <div class="bp-list">${list.map(b=>{
      const n=((STATE&&STATE.videosAll)||[]).filter(v=>brandOf(v)===b.id).length;
      return `<button class="brandb ${BRAND===b.id&&brandPicked()?'on':''}" onclick="setBrand('${esc(jsEsc(b.id))}')">
        <span>${esc(b.name)}</span><span class="n">${T(n+" 支影片", n+" videos")}</span></button>`;
    }).join("")}</div></div>`;
}

// ---------- 寫入路由（操作 Firestore） ----------
// 操作紀錄／回收桶用的反查：跨品牌都要找得到，不然別家的片在紀錄上只剩一串 ID
function vidLocal(id){ return (STATE.videosAll||STATE.videos||[]).find(v=>v.id===id)
  || (STATE.deletedVideosAll||STATE.deletedVideos||[]).find(v=>v.id===id); }
// 操作紀錄（稽核）：記下「誰、何時、做了什麼、對象」
function logTarget(path){ const seg=String(path||"").split("/").filter(Boolean); // api, videos, V190, finish
  if(seg[1]==="videos" && seg[2]){ const v=vidLocal(seg[2]); return v?vidTitle(v):seg[2]; }
  if(seg[1]==="users" && seg[2]) return "成員 "+decodeURIComponent(seg[2]);
  if(seg[1]==="schedule" && seg[2]) return "排程 "+seg[2];
  if(seg[1]==="settings") return "系統設定";
  // 商品：選品清單要用（A-2），操作紀錄也靠這一行才看得到名字而不是一串 id
  if(seg[1]==="products" && seg[2]){ const p=(STATE.products||[]).find(x=>x.id===seg[2]); return p?("商品 "+p.name):seg[2]; }
  // ⚠️ matches 在 v210 退役了（老闆：v175 那版「設計錯誤、沒人用」，重做就好）。
  //    舊的操作紀錄裡還留著幾筆 matches，現在會顯示成原始 id —— 那是刻意的：
  //    為了四筆測試資料養一個集合、一條安全規則、一個即時訂閱，不划算。
  return path||""; }
function logA(action, target){
  try{ if(!window.DB) return; const id=uid("L");
    window.DB.set("logs", id, {id, at:nowIso(), user:currentUser()||"(未登入)", role:currentRole()||"",
      action:String(action||"").slice(0,80), target:String(target||"").slice(0,200)}).catch(()=>{});
  }catch(e){}
}
// 多人同時操作的原子寫入包裝：window.DB 有 arrayAdd/arrayDel/bump 就用伺服器端加減，
// 沒有（舊的快取版 fb.js、測試替身）就退回原本的「讀出→改→整份寫回」。
function dbArrayAdd(coll, id, field, val, fallback){
  if(window.DB && window.DB.arrayAdd) return window.DB.arrayAdd(coll, id, field, val);
  return fallback();
}
function dbArrayDel(coll, id, field, val, fallback){
  if(window.DB && window.DB.arrayDel) return window.DB.arrayDel(coll, id, field, val);
  return fallback();
}
function dbBump(coll, id, field, n, fallback){
  if(window.DB && window.DB.bump) return window.DB.bump(coll, id, field, n);
  return fallback();
}
// 去掉 'api'，每一段都解碼回來。
//
// ⚠️ v209 正式環境的災情：在「設定 → 權限」勾一個中文名字的人，Firestore 回
//    「No document to update: …/users/%E9%99%B3%E9%8B%92%EF%BC%88…」。
//    setMemberPerm 把名字 encodeURIComponent 進網址是對的（名字可能有 / 或 #），
//    錯在這裡從來不解碼 —— 文件 id 就變成那串百分號編碼，那個文件當然不存在。
//    英文名字（Regina、HR）編碼前後一樣，所以從 v202 上線到現在都沒被發現。
//
//    decodeURIComponent 遇到單獨一個 % 會丟例外（舊的呼叫端有些沒編碼就把名字塞進來），
//    所以包 try —— 解不開就照原樣用，至少不會整個動作當掉。
function segOf(path){
  return path.split("/").filter(Boolean).slice(1)
    .map(s=>{ try{ return decodeURIComponent(s); }catch(e){ return s; } });
}
async function route(method, path, body){
  if(!window.DB) throw new Error("尚未連線，請稍候");
  const seg=segOf(path), head=seg[0], user=currentUser();
  if(head==="settings" && method==="PUT"){ await window.DB.setSettings(body.settings||{}); return; }
  if(head==="users"){
    if(method==="POST"){ const name=(body.name||"").trim(), role=body.role||"editor";
      if(!name) throw new Error("請輸入名稱");
      if((STATE.users||[]).some(u=>u.name===name)) throw new Error("名稱已存在");
      const rec={name, role, isDefault:false, pw:"0000", pwSet:false};   // 第一次登入會被要求自己設密碼
      if(body.craft!=null) rec.craft=body.craft;                  // 舊的一創／二創分工：介面已移除（v115 改用分區），欄位保留不動，之後要回頭還救得到
      if(body.intlLocale!=null) rec.intlLocale=body.intlLocale;   // 海外剪輯：帳號綁定語言（en/th/ms）
      await window.DB.set("users", name, rec); return; }
    if(method==="PUT"){ const patch={}; if(body.role!=null) patch.role=body.role; if(body.pw!=null) patch.pw=String(body.pw);
      if(body.intlLocale!=null) patch.intlLocale=body.intlLocale;
      if(body.pwHash!=null) patch.pwHash=String(body.pwHash);   // 只存雜湊，明文一律寫成 ""
      if(body.pwSet!=null) patch.pwSet=!!body.pwSet;
      if(body.pwAt!=null) patch.pwAt=String(body.pwAt);          // 出勤起算時間（只寫第一次）
      if(body.flexHours!=null) patch.flexHours=!!body.flexHours; // 變動工時：不判遲到早退
      // 可以指派剪輯工作（v195 起也含標急件）。⚠️ 這一格是白名單，沒列進來的欄位會被默默丟掉 ——
      // 加新欄位時很容易忘記這裡，忘了就是「勾了沒反應」而且不會有任何錯誤訊息。
      if(body.canAssign!=null) patch.canAssign=!!body.canAssign;
      // v196：可以看「找影片」那一頁
      if(body.canFindAssets!=null) patch.canFindAssets=!!body.canFindAssets;
      // v202：逐人權限（設定→權限那張表）。⚠️ 跟上面幾個一樣，這裡是白名單 ——
      //       忘了加就是「勾了沒反應」，而且不會有任何錯誤訊息。
      if(body.perms!=null) patch.perms=(Array.isArray(body.perms)?body.perms:[]).map(String);
      // v185：外包人員（老闆：「陳鋒（原李浩），這是外包的人員，不要讓他看到
      // 公司其他人的看板，和成效」）。用旗標不是把名字寫死 —— 換人、多一個人
      // 在設定裡勾一下就好。
      if(body.outsourced!=null) patch.outsourced=!!body.outsourced;
      if(body.workStart!=null) patch.workStart=String(body.workStart);
      if(body.workEnd!=null) patch.workEnd=String(body.workEnd);
      await window.DB.update("users", seg[1], patch); return; }
    if(method==="DELETE"){ await window.DB.del("users", seg[1]); return; }
  }
  if(head==="videos"){
    if(method==="POST" && seg.length===1){
      const inc=Object.assign({}, body.video); delete inc.id;
      const v=newVideoRecord(inc); v.updatedAt=nowIso(); await window.DB.set("videos", v.id, v); return;
    }
    const id=seg[1], v=vidLocal(id), action=seg[2];
    // 「找不到影片」跟「影片還沒載完」是兩件事，訊息不能一樣 ——
    // 後者講成前者，使用者會以為自己的資料不見了（v138 上線後海外同事就是這樣回報的）。
    if(!v && method!=="DELETE") throw new Error(
      videosLoading() ? T("影片資料還在載入中，請等幾秒再試一次","Videos are still loading — try again in a few seconds")
                      : T("找不到影片","Video not found"));
    if(action==="claim"){
      // 同時在手上的支數不設上限（2026-07 取消 3 支上限）；「上班計畫」仍顯示進行中支數與天數警示
      await window.DB.update("videos",id,{claimedBy:user,claimedAt:nowIso(),editor:v.editor||user,stage:"剪輯中",workStep:0,updatedAt:nowIso()}); return; }
    if(action==="unclaim"){
      await window.DB.update("videos",id,{stage:"待處理",claimedBy:"",claimedAt:"",editor:"",workStep:0,updatedAt:nowIso()}); return; }
    if(action==="finish"){
      const date=body.scheduledDate||null;   // 預排上片日可留空 → 進「新片未排程」
      const ed=v.editor||v.claimedBy||user;
      const patch={stage:"已完成",finishedAt:nowIso(),editor:ed,locked:true,updatedAt:nowIso(),
        scheduledDate:date, published:true, backupDone:true, socialScheduled:true};
      if(v.claimedAt) patch.durationMin=durationMin(v.claimedAt, patch.finishedAt);
      if(body.driveFolder) patch.driveFolder=body.driveFolder; if(body.name) patch.name=body.name;
      if(body.publishTime) patch.publishTime=body.publishTime;
      if(Array.isArray(body.tags)) patch.tags=body.tags; if(body.subTag!==undefined) patch.subTag=body.subTag;
      if(Array.isArray(body.platforms)) patch.platforms=body.platforms;
      if(Array.isArray(body.products)) patch.products=body.products;
      if(body.productUrl!==undefined) patch.productUrl=body.productUrl;
      if(body.note!==undefined) patch.note=body.note;
      if(body.publishedLink) patch.publishedLink=body.publishedLink; if(body.socialLink) patch.socialLink=body.socialLink;
      await window.DB.update("videos",id,patch); return;
    }
    if(action==="reuse" && method==="POST"){
      const date=body.date; const link=(body.link||"").trim(); const time=body.time||""; const drive=(body.drive||"").trim();
      if(!date) throw new Error("請選擇重播上片日期");
      const ver=Math.max(1, Math.min(99, +body.ver||1));   // 1＝原片；2 以上＝第幾版二創（大流才用得到）
      const slot={videoId:id, publishedLink:link, driveFolder:drive, reused:true, by:user, at:nowIso(), time, ver};
      await dbArrayAdd("schedule", date, "slots", slot, ()=>{
        const day=(STATE.schedule||{})[date]||{slots:[]};
        return window.DB.scheduleSet(date,{slots:(day.slots||[]).concat([slot])}); });
      const use={date, link, drive, time, by:user, at:nowIso()};
      await dbArrayAdd("videos", id, "usageHistory", use, ()=>
        window.DB.update("videos", id, {usageHistory:(v.usageHistory||[]).concat([use])}));
      await dbBump("videos", id, "totalUsed", 1, ()=>
        window.DB.update("videos", id, {totalUsed:(v.totalUsed||0)+1}));
      if(drive && drive!==v.driveFolder) await window.DB.update("videos", id, {driveFolder:drive}); // 同步存檔位置回影片
      return;
    }
    if(action==="restore"){ await window.DB.update("videos",id,{deleted:false,deletedBy:"",deletedAt:""}); return; }
    if(method==="PUT"){ const patch=Object.assign({}, body.video); delete patch.id; patch.updatedAt=nowIso();
      // 從編輯視窗把階段改成「已完成／已上片」時，也要蓋上完成時間。
      // 少了它，這支在「今日完成」「團隊看板」「剪片速度」通通算不到 —— 影片庫看得到，剪輯自己的清單卻沒有。
      const nextStage = patch.stage!==undefined ? patch.stage : v.stage;
      const nextFin   = patch.finishedAt!==undefined ? patch.finishedAt : v.finishedAt;
      if(["已完成","已上片"].includes(nextStage) && !String(nextFin||"").trim()){
        patch.finishedAt=nowIso();
        if(v.claimedAt && patch.durationMin==null && v.durationMin==null) patch.durationMin=durationMin(v.claimedAt, patch.finishedAt);
      }
      await window.DB.update("videos",id,patch); return; }
    if(method==="DELETE"){
      if(action==="purge"){ await window.DB.del("videos",id); return; }                       // 永久刪除（管理員）
      await window.DB.update("videos",id,{deleted:true,deletedBy:user,deletedAt:nowIso()}); return;  // 軟刪除：進回收桶，可復原
    }
  }
  if(head==="schedule"){
    const date=seg[1], sub=seg[2]; const day=(STATE.schedule||{})[date]||{slots:[]}; const slots=(day.slots||[]).slice();
    if(sub==="slot" && method==="POST"){
      const slot=body.slot||{}; const tv=vidLocal(slot.videoId);
      await dbArrayAdd("schedule", date, "slots", slot, ()=>window.DB.scheduleSet(date,{slots:slots.concat([slot])}));
      if(tv && !slot.reused) await window.DB.update("videos", slot.videoId, {scheduledDate:date}); return;
    }
    // 刪除一格：用「整格的內容」比對，不用索引。
    // 用索引的話，別人同時剛好新增／刪除同一天，索引會位移 → 刪到別人的排片。
    if(sub==="slot" && method==="DELETE"){
      const idx=parseInt(seg[3]); if(!(idx>=0 && idx<slots.length)) throw new Error("找不到這一格排片");
      const slot=slots[idx];
      if(slot.locked) throw new Error("此排片已上架鎖定");
      await dbArrayDel("schedule", date, "slots", slot, ()=>{
        const rest=slots.slice(); rest.splice(idx,1); return window.DB.scheduleSet(date,{slots:rest}); });
      return;
    }
  }
  // 選品清單（v210）。matches 在這一版退役了，products 重新啟用。
  if(head==="products"){
    if(method==="POST"){
      const url=shopUrlNorm(body.officialUrl);
      if(!isShopProductUrl(url)) throw new Error("請貼單一商品頁的網址");
      const id=uid("PD"), now=nowIso();
      await window.DB.set("products", id, {
        id, name:String(body.name||"").trim(), officialUrl:url,
        sku:"", image:"", aliases:[], oldUrls:[], status:"on", offAt:"",
        priceMin:0, priceMax:0, listMin:0, listMax:0, variants:[],
        // 還沒抓過。按「同步」才會去官網把名稱、照片、價格補上來。
        fetchStatus:"pending", fetchError:"", fetchedAt:"",
        picks:[{month:String(body.month||curMonth()), by:user, at:now, note:String(body.note||"")}],
        createdBy:user, createdAt:now, updatedAt:now });
      return id;
    }
    const pid=seg[1];
    if(!pid) throw new Error("不支援的操作");
    if(method==="DELETE"){ await window.DB.del("products", pid); return; }
    if(method==="PUT"){
      // ⚠️ 白名單：沒列進來的欄位會被默默丟掉。加新欄位時很容易忘記這裡。
      const patch={};
      // v218：urgentDate（急件，值就是日期）與 noasset（缺圖文）—— 兩個各自獨立、可以同時標。
      // flag／flagDate 是 v218 第一版的單選欄位，留著只為了把舊值清掉。⚠️ status 是「下架」那一格（v205），不要混用。
      ["name","image","sku","fetchStatus","fetchError","fetchedAt","note","status","offAt","urgentDate","flag","flagDate"]
        .forEach(k=>{ if(body[k]!=null) patch[k]=String(body[k]); });
      if(body.noasset!=null) patch.noasset=(body.noasset===true||body.noasset==="true");   // 布林，不要存成 "false" 字串（那是 truthy）
      ["priceMin","priceMax","listMin","listMax"]
        .forEach(k=>{ if(body[k]!=null) patch[k]=+body[k]||0; });
      if(Array.isArray(body.variants)) patch.variants=body.variants.map(String).slice(0,20);
      if(Array.isArray(body.picks))    patch.picks=body.picks;
      if(body.officialUrl!=null){
        const url=shopUrlNorm(body.officialUrl);
        if(!isShopProductUrl(url)) throw new Error("請貼單一商品頁的網址");
        patch.officialUrl=url;
      }
      patch.updatedAt=nowIso();
      await window.DB.update("products", pid, patch); return;
    }
  }
  throw new Error("不支援的操作");
}
function delay(ms){ return new Promise(r=>setTimeout(r,ms)); }

// ── 批次寫入：分批平行 ＋ 誠實回報 ────────────────────────────────
// 以前每個批次迴圈都長這樣：`try{ await update(...); n++; }catch(e){}`，
// 然後只報 n。指派 100 支、掉了 30 支，畫面照樣說「已指派 70 支」——
// 沒有人會發現那 30 支還留在公用池。這跟 v127 的「下班按了沒反應卻不報錯」
// 是同一個病：**吞掉失敗就等於假裝成功**。
// 一次一趟也慢：100 支＝100 趟來回，期間 BULK_BUSY 把整個畫面凍住十幾秒。
// 分批平行的 allSettled 一次解決兩件事 —— 快十倍，而且天生就知道誰失敗。
const BULK_CHUNK=10;   // 一次送 10 筆：夠快，又不會一口氣打爆連線
async function bulkRun(items, fn){
  const list=Array.from(items||[]); const ok=[], bad=[];
  for(let i=0;i<list.length;i+=BULK_CHUNK){
    const part=list.slice(i, i+BULK_CHUNK);
    // fn 同步就丟例外的話，map 會在進 allSettled 之前先炸掉 —— 包一層擋住
    const rs=await Promise.allSettled(part.map(it=>Promise.resolve().then(()=>fn(it))));
    rs.forEach((r,j)=>{ (r.status==="fulfilled"?ok:bad).push(part[j]); });
  }
  return {ok, bad, done:ok.length, failed:bad.length};
}
// toast 只有一格，第二則會蓋掉第一則 —— 成功與失敗要併成同一句講完
function bulkToast(r, okMsg, unit){
  const u=unit||T("筆","");
  if(r && r.failed) toast(okMsg + T("；但有 "+r.failed+" "+u+"沒有寫進去，請檢查網路後再按一次",
                                    "; "+r.failed+" "+u+" failed to save — check your connection and try again"), true);
  else toast(okMsg);
}
async function write(method, path, body, okMsg){
  if(VIEW_AS){ toast("員工視角為唯讀預覽，離開後才能操作",true); return false; }
  try{ await route(method, path, body||{}); await delay(140); logA(okMsg||(method+" "+path), logTarget(path)); if(okMsg) toast(okMsg); return true; }
  catch(e){ toast(e.message, true); return false; }
}
async function withAdmin(fn){ return fn(); }  // 已取消密碼，直接執行
async function writeAdmin(method,path,body,okMsg){
  if(VIEW_AS){ toast("員工視角為唯讀預覽，離開後才能操作",true); return false; }
  try{ await route(method,path,body||{}); await delay(140); logA(okMsg||(method+" "+path), logTarget(path)); if(okMsg)toast(okMsg); closeModal(); return true; }catch(e){ toast(e.message,true); return false; } }
// 員工視角（管理員）：以某員工身分檢視（唯讀），不用切換帳號
function enterViewAs(name){ if(!name){ toast("請選擇員工",true); return; } VIEW_AS=name; CUR_TAB=null; buildNav(); applyState(LAST_RAW); }
function exitViewAs(){ VIEW_AS=null; CUR_TAB=null; buildNav(); applyState(LAST_RAW); }

// ---------- 登入 / 導覽 ----------
function navHot(id){ return id==="resch"; }
function buildNav(){
  const bz=document.getElementById("brandZh"); if(bz) bz.textContent = APP_TITLE();   // 海外看英文標題
  syncDocTitle();
  const nav = document.getElementById("nav"); nav.innerHTML="";
  myTabs().forEach(([id,label])=>{
    const b = document.createElement("button"); b.textContent = label; b.dataset.tab = id;
    if(id===CUR_TAB) b.classList.add("active");
    // 名字太長塞不進一行的分頁（目前只有「Google Drive 影片搜尋」）就給它換行，
    // 不要整排導覽被撐開或字被切掉。
    if(id==="assets") b.classList.add("navwrap");
    // 老闆要選單亮起來上色——「影片重新排程」這個分頁在導覽列用底色標出來，一眼找得到
    if(navHot(id)) b.classList.add("navhot");
    // v183（老闆指定）：「有人傳訊給你，『傳訊息』會有小紅點提醒」。
    // 數字直接印出來 —— 只有一個點的話，看到了也不知道是一則還是十則。
    if(id==="chat"){ const n=commUnread();
      if(n){ const d=document.createElement("span"); d.className="navdot";
        d.textContent = n>9 ? "9+" : String(n);
        b.title = T(n+" 則等你處理", n+" waiting for you"); b.appendChild(d); } }
    // 進月排程一律回到當月（hub 內各平台月曆各自的年月也一起重設）
    b.onclick = ()=>{ if(id==='cal'){ CAL_YM=null; INTL_CAL_YM=null; CH_CAL.shopee.ym=null; CH_CAL.ms.ym=null; } CUR_TAB = id; buildNav(); render(); };
    nav.appendChild(b);
  });
}
// ── v186：分頁標題掛數字 ────────────────────────────────────────────
// 老闆：「Regina 晚上九點派一件急事…小葵要自己打開系統才會看到那顆紅點」——
// 導覽列的紅點要**已經在看這一頁**才看得到。全公司都用桌機、整天開著這個分頁，
// 所以把數字寫進分頁標題：去別的分頁繞一圈切回來，一眼就看到有幾件事等他。
//
// 為什麼先做這個而不是瀏覽器通知：這一招不用問任何人權限、不裝任何東西、
// 不經過任何外部服務，而且**不會打斷任何人**。先看一週夠不夠，不夠再加通知。
//
// ⚠️ 數字跟導覽列那顆紅點是**同一個** commUnread() —— 兩個地方講不同的數字，
//    人就不知道該信哪一個。
function APP_TITLE(){ return currentRole()==="intl" ? "E-Commerce Workspace" : "電商部協作系統"; }
function syncDocTitle(){
  try{
    const base=APP_TITLE();
    // 還沒登入（或還沒載到資料）就不要掛數字
    const app=document.getElementById("app");
    const inApp=!!(app && app.classList && !app.classList.contains("hidden"));
    const n=inApp?commUnread():0;
    document.title = n ? "("+n+") "+base : base;
  }catch(e){}
}
// 頂列齒輪選單（收納新手教學／改密碼）：點齒輪開關、點外面自動關閉
function toggleHeaderMenu(e){ if(e) e.stopPropagation();
  const pop=document.getElementById("hmenuPop"), gear=document.getElementById("hgearBtn"); if(!pop) return;
  const open=pop.classList.contains("hidden");
  pop.classList.toggle("hidden", !open); if(gear) gear.classList.toggle("on", open); }
function closeHeaderMenu(){
  const pop=document.getElementById("hmenuPop"), gear=document.getElementById("hgearBtn"); if(!pop) return;
  pop.classList.add("hidden"); if(gear) gear.classList.remove("on"); }
document.addEventListener("click", (e)=>{ if(!e.target.closest(".hmenu")) closeHeaderMenu(); });
// 摺疊開合的記錄：toggle 不會冒泡，所以掛在捕獲階段（往下走的時候一樣會經過 document）
try{ document.addEventListener("toggle", (e)=>{
  const d=e&&e.target; if(!d||d.tagName!=="DETAILS") return;
  const k=d.getAttribute&&d.getAttribute("data-fold"); if(k) FOLD_OPEN[k]=!!d.open;
  // 幾千個節點的清單收起來時不放進畫面，打開的那一刻才畫（清單本身照樣完整、不截斷）
  const lz=d.getAttribute&&d.getAttribute("data-lazy");
  if(lz && d.open) try{ lazyFill(lz); }catch(err){}
}, true); }catch(e){}
// data-lazy 的值就是要畫哪一條線的來源清單（shopee／ms／en／th）
function lazyFill(zone){
  if(zone==="en"||zone==="th") intlFilter(); else if(CHANNELS[zone]) chFilter(zone);
}
// 關分頁／重新整理／按上一頁時，如果彈窗裡還有沒存的修改就先問一聲。
// （文案打了一大段還沒存，手滑重整就沒了 —— 這是唯一救得回來的時機）
// 瀏覽器只認「有沒有取消事件」，自訂訊息現在都被忽略，所以文字寫什麼不重要。
if(typeof window!=="undefined" && window.addEventListener){
  window.addEventListener("beforeunload", (e)=>{ if(!MODAL_DIRTY) return;
    e.preventDefault(); e.returnValue=""; return ""; });
}
// 這台電腦上次是誰登入的 —— 記起來，下次只要按「直接登入」，不用在一堆名字裡找自己
let LOGIN_ALL=false;
function lastUserHere(){ return localStorage.getItem("ecdr_last")||""; }
function loginSwitchAccount(){ LOGIN_ALL=true; bootLogin(); }
function bootLogin(){
  const g = document.getElementById("userGrid"); g.innerHTML = "";
  // 這台裝置上次登入過的人：只顯示他一個，按「直接登入」再輸入密碼
  const lastName=lastUserHere();
  const lastU=lastName? ((STATE?.users)||[]).find(x=>x.name===lastName) : null;
  if(lastU && !LOGIN_ALL){
    const wrap=document.createElement("div"); wrap.className="quickLogin";
    const who=document.createElement("div"); who.className="qlName"; who.textContent=lastU.name;
    // 這台裝置認得他是誰了 → 用他的職位決定語言（還沒登入，T() 這時候不可靠）
    const tr=roleT(lastU.role);
    const role=document.createElement("div"); role.className="qlRole";
    role.textContent=tr(ROLE_LABEL[lastU.role||"editor"]||"", "Intl Editor");
    const go=document.createElement("button"); go.className="btn qlGo"; go.textContent=tr("直接登入","Log in");
    go.onclick=()=>loginAs(lastU);
    const sw=document.createElement("button"); sw.className="adminLink qlSwitch"; sw.textContent=tr("不是我，切換帳號","Not me — switch account");
    sw.onclick=loginSwitchAccount;
    wrap.appendChild(who); wrap.appendChild(role); wrap.appendChild(go); wrap.appendChild(sw);
    g.appendChild(wrap); return;
  }
  const all=staffSorted(((STATE?.users)||[]).filter(u=>STAFF_ROLES.concat("manager").includes(u.role||"editor")));   // 一創→兩種→二創，英文名在後
  if(!all.length){ const n=document.createElement("p"); n.className="muted"; n.style.cssText="width:100%;text-align:center"; n.textContent="尚無成員，請按「管理員登入」進入後新增"; g.appendChild(n); return; }
  const mkBtn=(u)=>{ const b=document.createElement("button"); b.className="userBtn";
    b.innerHTML = esc(u.name); b.onclick=()=>loginAs(u); return b; };
  const section=(title, list)=>{ if(!list.length) return;
    const h=document.createElement("div"); h.className="loginGroup"; h.textContent=title; g.appendChild(h);
    list.forEach(u=>g.appendChild(mkBtn(u))); };
  // 分區順序：台灣（剪輯行銷 → 其他）→ 外包 → 巴基斯坦 → 管理層（Regina 放最下面，靠近「管理員登入」）
  // ⚠️ 跟看板、整區通知共用 staffSections —— 不要在這裡自己再篩一次職位（v215 之前就是這樣，
  //    設計師沒加進那張表，Jessica 在登入頁上直接消失）。
  staffSections(all.filter(u=>u.role!=="manager")).forEach(g=> section(g.zh, g.people));
  section("管理層", all.filter(u=>u.role==="manager"));
}
// 上下班要用公司電腦打卡：一般員工不給手機登入（經理人／人資／管理員不受限，他們要能隨時處理事情）
function pcOnlyOn(){ const s=(STATE&&STATE.settings)||{}; return s.pcOnly!==false; }
// 個別開放手機打卡（v125）：全公司只能用電腦是預設，但總有人本來就不在辦公室
// （外務、跑倉庫、外派），逼他們回公司才能打卡沒有意義。
// 在設定裡逐一勾選，勾到的人不受「只能用電腦」限制 —— 而且他們用手機打卡
// 不再被出勤報表標成異常（不然人資每天都會收到一整排紅字）。
function mobileAllowList(){ const s=(STATE&&STATE.settings)||{};
  return Array.isArray(s.mobileAllow) ? s.mobileAllow.map(x=>String(x||"").trim()).filter(Boolean) : []; }
function mobileAllowed(name){ const n=String(name||"").trim(); return !!n && mobileAllowList().includes(n); }
function blockedOnMobile(role, name){
  return pcOnlyOn() && isMobileUA()
      && !["manager","hr","boss"].includes(role||"editor")
      && !mobileAllowed(name); }
// ---------- 密碼：只存雜湊，不存明文（v84）----------
// PBKDF2-SHA256＋每人一組隨機鹽。算得出來、推不回去 ——
// 就算整個資料庫被讀走，也拿不到任何人的真實密碼。
// 格式：pbkdf2$<次數>$<鹽 base64>$<雜湊 base64>
const PW_ITER=210000;           // 每猜一次都要跑這麼多輪，暴力破解才會慢下來
const PW_MIN=6;                 // 最少 6 碼（舊制是 4 碼，v84 起全員重設）
const pwB64=(buf)=>btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(buf))));
const pwUnb64=(s)=>Uint8Array.from(atob(String(s)), c=>c.charCodeAt(0));
async function pwDerive(pw, salt, iter){
  const key=await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pw)), "PBKDF2", false, ["deriveBits"]);
  return pwB64(await crypto.subtle.deriveBits({name:"PBKDF2", salt, iterations:iter, hash:"SHA-256"}, key, 256));
}
async function pwMakeHash(pw){
  const salt=crypto.getRandomValues(new Uint8Array(16));
  return "pbkdf2$"+PW_ITER+"$"+pwB64(salt)+"$"+await pwDerive(pw, salt, PW_ITER);
}
async function pwVerifyHash(pw, stored){
  const p=String(stored||"").split("$");
  if(p.length!==4 || p[0]!=="pbkdf2" || !(+p[1]>0)) return false;
  try{ return (await pwDerive(pw, pwUnb64(p[2]), +p[1]))===p[3]; }catch(e){ return false; }
}
// 登入時驗證：已經是雜湊就比對雜湊；還沒轉換的舊帳號才比對明文。
// 舊帳號驗證過之後照樣會被「請設定新密碼」擋下來，設完就只剩雜湊。
async function pwCheck(u, input){
  if(u && u.pwHash) return pwVerifyHash(input, u.pwHash);
  return input===String((u&&u.pw)==null?"0000":u.pw);
}
// 新密碼的規定（設定密碼與自行修改共用同一套）
function pwRuleError(a, b){
  if(a.length<PW_MIN) return T("新密碼至少 "+PW_MIN+" 碼","New password needs at least "+PW_MIN+" characters");
  if(/^0+$/.test(a))  return T("不能用全部是 0 的密碼","Can't use all zeros");
  if(b!=null && a!==b) return T("兩次輸入不一致，請重來","Passwords don't match, try again");
  return "";
}
async function loginAs(u){
  // 這裡還不能用 T()：ecdr_role 要登入成功才寫進去，海外同事第一次在新裝置登入時
  // currentRole() 會退回預設的 editor（＝中文）。手上就有 u.role，直接拿它判斷。
  const tr=roleT(u&&u.role);
  if(blockedOnMobile(u.role, u.name)){
    alert(tr("請用公司電腦登入。\n\n上下班打卡要在公司電腦上進行，手機不能登入。\n（如有特殊需要請找管理員）",
             "Please log in from a company computer.\n\nClock-in and clock-out must be done on a company computer; phones can't log in.\n(Ask the admin if you need an exception.)"));
    return; }
  const pw=prompt(tr("請輸入「"+u.name+"」的密碼（預設 0000）：",
                     "Enter the password for \""+u.name+"\" (default 0000):")); if(pw===null) return;
  if(!await pwCheck(u, String(pw).trim())){ toast(tr("密碼錯誤。預設為 0000，忘記請找主管線上重設",
                     "Wrong password. The default is 0000 — ask your manager to reset it if you forgot."),true); return; }
  setUser(u.name); localStorage.setItem("ecdr_role", u.role||"editor");
  localStorage.setItem("ecdr_last", u.name);   // 這台裝置下次直接顯示他
  CUR_TAB=null; LOGIN_ALL=false;
  ensurePwAt(u);
  clockIn(u.name); autoCloseOpenShifts(); logA("登入","上班打卡"); applyState(LAST_RAW); }
// 出勤起算點補登：在加這個功能之前就自己改過密碼的人沒有 pwAt，
// 那就以他這次登入當起算點。還在用預設密碼的人不補，等他改密碼那一刻才開始算。
function ensurePwAt(u){
  try{
    if(!u || u.pwAt || !window.DB) return;
    if(u.pwSet===false) return;
    if(!u.pwHash) return;              // 還沒設好自己的密碼 → 等他設完，那一刻才是起算點
    window.DB.update("users", u.name, {pwAt:nowIso()}).catch(()=>{});
  }catch(e){}
}
// 員工自行修改密碼（需先輸入舊密碼）
async function changeMyPw(){
  const me=currentUser(); const u=(STATE.users||[]).find(x=>x.name===me);
  const T=(zh,en)=>currentRole()==="intl"?en:zh;   // 海外剪輯看英文提示
  if(!u){ toast(T("找不到你的帳號","Account not found"),true); return; }
  const old=prompt(T("請輸入目前密碼：","Current password:")); if(old===null) return;
  if(!await pwCheck(u, String(old).trim())){ toast(T("目前密碼錯誤","Wrong current password"),true); return; }
  const n1=prompt(T("請設定新密碼（至少 "+PW_MIN+" 碼）：","New password (at least "+PW_MIN+" characters):")); if(n1===null) return;
  const np=String(n1).trim();
  const n2=prompt(T("請再輸入一次新密碼：","Repeat the new password:")); if(n2===null) return;
  const err=pwRuleError(np, String(n2).trim()); if(err){ toast(err,true); return; }
  const body={pwHash: await pwMakeHash(np), pw:"", pwSet:true};
  if(!u.pwAt) body.pwAt=nowIso();   // 只有第一次設密碼才是出勤起算點
  await write("PUT","/api/users/"+encodeURIComponent(me),body,T("密碼已更新，下次登入請用新密碼","Password updated — use it next login")); }
// 上班打卡：記錄當天第一次登入時間（只給管理員看）
function shiftId(name,date){ return name+"__"+date; }
// 寫入逾時：離線的時候 Firestore 的 setDoc **不會拋錯，而是永遠不 resolve**。
// 所以光包 try/catch 什麼都抓不到 —— 一定要自己設一個時限。
// ⚠️ 逾時不代表要放棄：那筆寫入還排在本機佇列裡，網路回來會自己送出去。
//    逾時只是「該告訴使用者現在還沒送到」。
const PUNCH_WAIT=8000;
function writeWithin(p, ms){
  return Promise.race([ Promise.resolve(p).then(()=>true),
    new Promise(r=>setTimeout(()=>r(false), ms||PUNCH_WAIT)) ]);
}
async function clockIn(name){ refreshToday();
  // 外包不打卡（見 needsClock）。擋在這裡而不是擋在登入那一行 —— 這是唯一
  // 真正寫進 shifts 的地方，擋在這裡就不會有第二條路繞過去。
  if(!needsClock(name)) return true;
  // 員工視角是唯讀預覽。write()／writeAdmin()／dbWrite() 三個入口都擋了，
  // 只有這裡直接呼叫 window.DB.set，繞過了全部三個 —— 實測管理員在預覽底下
  // 叫這個函式會**真的幫員工打一張上班卡**。
  // 目前畫面上不會畫出打卡鈕，所以滑鼠點不到（不是現在的災情），但這是唯一
  // 一條沒有守門的寫入路徑，補起來，不要留給下一個人踩。
  if(dbBlocked()) return false;
  const id=shiftId(name,today);
  try{ const ex=(STATE&&STATE.shifts&&STATE.shifts[id])||null;
    if(ex&&ex.clockIn) return true;   // 已打過上班卡
    const env=punchEnv(); const isNew=!isKnownDevice(name, env.dev);
    const okSent=await writeWithin(window.DB.set("shifts", id, {id, user:name, date:today, clockIn:nowIso(), clockOut:"",
      inDev:env.dev, inDevUA:env.ua, inMobile:env.mobile, inNewDev:isNew, inGeo:null, autoOut:false}));
    rememberDevice(name, env);
    // GPS 是選配：拿到再補寫，拿不到或使用者不給權限都不影響打卡
    grabGeo().then(g=>{ if(g) window.DB.update("shifts", id, {inGeo:g}).catch(()=>{}); });
    if(!okSent) punchStuckWarn();
    return okSent;
  }catch(e){ punchStuckWarn(); return false; }
}
// 上班卡沒送出去時要講的話。
// 不能寫成「請再按一次」—— 那筆寫入已經排在本機佇列，畫面上也已經顯示成打過卡了，
// 再登入一次會因為「已打過上班卡」直接跳過，什麼都不會發生。
function punchStuckWarn(){
  toast(T("上班卡還沒送到伺服器（網路可能不通）。先不要關掉這個分頁，連上網路會自動補送 —— 在那之前主管看不到你已經上班。",
          "Your clock-in hasn't reached the server yet (network may be down). Don't close this tab — it will send itself once you're back online. Until then your manager can't see that you're on shift."), true);
}
function myShift(){ return (STATE&&STATE.shifts&&STATE.shifts[shiftId(currentUser(),today)])||null; }
// 管理員密碼也只存雜湊（v89）。第一次用舊密碼登入成功時當場轉換，你不會察覺。
async function adminPwCheck(input){
  const s=(STATE&&STATE.settings)||{};
  if(String(s.adminPwHash||"").trim()) return pwVerifyHash(input, s.adminPwHash);
  return input===String(s.adminPassword==null?"1234":s.adminPassword);
}
async function ownerLogin(){ if(!STATE){ toast("連線中，請稍候再試",true); return; }
  const pw=prompt("請輸入管理員密碼："); if(pw===null) return;
  const p=String(pw).trim();
  if(!await adminPwCheck(p)){ toast("密碼錯誤",true); return; }
  // 還是舊的明文 → 這一刻已經驗證過了，直接換成雜湊、把明文清掉
  if(!String((STATE.settings&&STATE.settings.adminPwHash)||"").trim()){
    try{ await window.DB.setSettings({adminPwHash: await pwMakeHash(p), adminPassword:""}); }catch(e){}
  }
  setUser(ADMIN_NAME); localStorage.setItem("ecdr_role","boss"); CUR_TAB=null; logA("管理員登入",""); applyState(LAST_RAW); }
// 登出：跳回登入頁
function logout(){ showGoodbye(); }
// 登出：簡單說再見 → 跳回登入頁（無動畫）
function showGoodbye(){
  const wasIntl=currentRole()==="intl";   // 清除登入資訊前先記住角色，再見畫面才知道用哪個語言
  localStorage.removeItem("ecdr_user"); localStorage.removeItem("ecdr_role");
  try{ const gt=document.querySelector("#goodbye .gtitle"); if(gt) gt.textContent=wasIntl?"Goodbye!":"再見！";
       const gs=document.querySelector("#goodbye .gsub"); if(gs) gs.textContent=wasIntl?"See you tomorrow":"明天見"; }catch(e){}
  CUR_TAB=null; try{ closeModal(); }catch(e){}
  const st=document.getElementById("gstage"); if(st) st.innerHTML=`<span style="font-size:64px"></span>`;
  document.getElementById("app")?.classList.add("hidden");
  document.getElementById("login")?.classList.add("hidden");
  document.getElementById("goodbye")?.classList.add("show");
  setTimeout(reLogin, 1200);
}
function reLogin(){ location.reload(); }

// ---------- 狀態套用（Firestore snapshot 進來時呼叫） ----------
function decorate(raw){
  const st=JSON.parse(JSON.stringify(raw));
  // 軟刪除：把 deleted 的影片抽到「回收桶」，其餘畫面一律只看到未刪除的
  const allV=st.videos||[];
  st.deletedVideosAll=allV.filter(v=>v.deleted);
  st.videosAll=allV.filter(v=>!v.deleted);
  // ── 公司／品牌切片（v131）────────────────────────────────────────
  // 品牌是一個橫跨整個系統的維度：影片庫、月排程、待認領、毛片庫存、指派、
  // 儀表板、成效…… 有 48 個地方在讀 STATE.videos。與其改 48 個地方
  // （改漏一個就是某家的片混進另一家的數字裡），在資料進來的這一刻就切好，
  // 其餘全部自動繼承正確行為。
  // 要跨品牌看的只有三種人：編號產生器（全公司不能撞號）、品牌切換器的計數、
  // 操作紀錄的片名反查 —— 那幾個明確去讀 videosAll／deletedVideosAll。
  STATE=st;                                    // brandOf/brandIds 要讀 settings，先接上
  const bset=new Set(brandIds());
  if(BRAND && !bset.has(BRAND)) BRAND="";      // 品牌被刪掉了就退回預設那家
  st.videos=st.videosAll.filter(v=>brandOf(v)===BRAND);
  st.deletedVideos=st.deletedVideosAll.filter(v=>brandOf(v)===BRAND);
  // ── 影片庫大流（v137）─────────────────────────────────────────────
  // 大流的片是「成果」不是「生產」：它沒經過拍片、沒經過剪片，直接就是成品。
  // 所以生產面的每一個數字都不能算它 —— 毛片庫存、待認領池、審片清單、未拍、
  // 剪輯 KPI。混進去的話「還要不要去拍片」這種判斷會整個失真。
  //
  // 切法刻意跟品牌相反：品牌是把「別家的」濾掉，這裡是把「大流的」**抽出去**，
  // 讓 STATE.videos 只剩影片庫A。理由是生產流程有幾十個地方在讀 STATE.videos，
  // 而要看到大流的只有月排程那少少幾個地方 —— 讓多數自動正確、少數明確加回來，
  // 比反過來安全得多（改漏一個生產流程的地方，數字錯了不會有人發現）。
  st.videosDF=st.videos.filter(isDF);
  st.videos=st.videos.filter(v=>!isDF(v));
  st.deletedVideosDF=st.deletedVideos.filter(isDF);
  st.deletedVideos=st.deletedVideos.filter(v=>!isDF(v));
  const s=st.settings||{}; const win=s.reuseWindowDays||30;
  (st.videos||[]).forEach(v=>{ v.last30dUsed=usedInWindow(v,win); });
  return st;
}
// ── 只在「這一頁真的吃到的資料」變了才重繪（v153 ②）────────────────
//
// 量出來的事實：一次同步，全公司每個人都把整頁重畫一遍 —— 但七成畫出來跟原本一模一樣。
//   管理員 88 組「分頁×集合」裡 64 組無關（73%）　剪輯 40 組裡 28 組（70%）
//   人資   24 組裡 16 組（67%）　　　　　　　　　客服 16 組裡 12 組（75%）
// 具體一點：人資整天待在「出勤」（手機上重繪一次 2628 毫秒），有人存了一支影片
// 就凍結 2.6 秒，然後畫出一模一樣的東西。剪輯在影片庫，同事每打一次卡也重畫一次。
//
// ⚠️⚠️ 這張表**寧可多寫不可少寫**。
//    少寫 ＝ 資料該更新卻沒更新，使用者盯著舊畫面而且不會發現 —— 最糟的那種 bug。
//    多寫 ＝ 多重繪一次，只是浪費，看不出來。
//    所以：① 沒登記在表裡的分頁一律照畫（不是「一律不畫」）。
//         ② users／settings 影響職位、語言、分頁本身，一律照畫，不進這張表。
//         ③ 只登記「人多、或重繪特別貴」而且我逐一量過的那幾頁；
//            冷門的管理頁（設定、操作紀錄、回收桶、平台成效）
//            故意不登記 —— 省下來的沒幾毫秒，不值得冒表寫錯的風險。
//
// 這張表的來源是三份東西的**聯集**：正式資料實測、合成資料實測、逐頁讀 code。
// 只用其中一份會漏 —— 正式快照裡根本沒有 products／matches，光看它會以為
// 合成資料的影片沒有 metrics，光看它會以為平台成效
// 什麼都不吃。tests/smoke-v154.js 會逐一實測把關，漏寫就變紅。
const GLOBAL_COLLS=["users","settings"];
const TAB_DEPS={
  attend:   ["shifts"],
  // v183：「我的出勤」搬到看板了（老闆：「員工的『我的出勤』應該和看板放在
  //       一起吧」），所以每日工作不用再盯 shifts。
  work:     ["videos","tasks"],
  videos:   ["videos"],
  // v240：「大流量影片」分頁已經整個拿掉（不再有 tab，選不到），沒有使用者
  // 會停在這一頁等著被重繪，這一條登記拿掉——留著也是量不出來的死條目
  // （tests/smoke-v154.js 的「樣本夠厚」會抓這個）。
  output:   ["videos"],
  cal:      ["videos","schedule"],
  // v181：看板＝儀表板＋流程中控＋團隊看板合起來，四個集合都要盯
  board:    ["videos","tasks","shifts","schedule"],
  chat:     ["tasks"],
  // v196：找影片吃的是自己載入的 driveindex，不在 STATE 裡 ——
  // 任何集合變動都不影響它（權限來自 users，那是全域、一律照畫）。
  assets:   [],
};
function tabNeedsRender(tab, changed){
  if(!Array.isArray(changed) || !changed.length) return true;   // 不知道改了什麼 → 照畫
  if(LAST_RENDER_TAB==null) return true;                        // 還沒畫過第一次 → 一定要畫
  if(changed.some(c=>GLOBAL_COLLS.indexOf(c)>=0)) return true;
  const deps=TAB_DEPS[tab];
  if(!deps) return true;                                        // 沒登記的分頁 → 照畫
  return changed.some(c=>deps.indexOf(c)>=0);
}
function applyState(raw, changed){
  if(!raw) return;
  if(BULK_BUSY){ LAST_RAW=raw; return; }
  LAST_RAW=raw; decorate(raw);
  const has=(STATE.users||[]).some(u=>u.name===currentUser());
  const isBoss=localStorage.getItem("ecdr_role")==="boss";
  if(currentUser() && (has||isBoss)){
    document.getElementById("login").classList.add("hidden");
    document.getElementById("app").classList.remove("hidden");
    document.getElementById("whoName").textContent=dispName(currentUser());
    const isIntl=currentRole()==="intl";
    document.getElementById("whoRole").textContent="・"+(isIntl?"Intl Editor":(ROLE_LABEL[currentRole()]||""));
    { const pb=document.getElementById("pwBtn"); if(pb){ pb.style.display=(currentRole()!=="boss")?"":"none"; pb.textContent=isIntl?"🔒 Change password":"🔒 改密碼"; } }
    // 海外剪輯：頂列全英文；新手教學內容是中文，對海外剪輯直接隱藏
    { const tb=document.getElementById("tutBtn"); if(tb){ tb.style.display=isIntl?"none":""; } }
    // 「切換影音帳號」只有真的有兩家以上時才長出來
    { const bb=document.getElementById("brandBtn");
      if(bb){ bb.style.display=brandMulti()?"":"none";
        bb.textContent=(brandMulti()&&brandPicked())?("🎬 "+T("切換影音帳號（目前：","Switch account (now: ")+brandName(BRAND)+(currentRole()==="intl"?")":"）")):("🎬 "+T("切換影音帳號","Switch account")); } }
    { const lb=document.getElementById("logoutBtn"); if(lb) lb.textContent=isIntl?"Log out":"登出"; }
    { const gb=document.getElementById("hgearBtn"); if(gb) gb.title=isIntl?"More settings":"更多設定"; }
    if(!CUR_TAB || !myTabs().some(t=>t[0]===CUR_TAB)) CUR_TAB=myTabs()[0][0];
    // STATE 一定是最新的（上面 decorate 過了），只是「畫不畫」看這一頁吃不吃得到。
    // 跳過重繪不會讓資料變舊 —— 切到別的分頁時 setTab() 會重畫，拿到的是新的 STATE。
    buildNav();
    if(tabNeedsRender(CUR_TAB, changed)) render();
    autoMoveOrigLang();   // 每次載入跑一次；沒東西可搬就立刻結束（見 origAutoMovable）
  } else {
    document.getElementById("app").classList.add("hidden");
    document.getElementById("login").classList.remove("hidden");
    bootLogin();
    syncDocTitle();          // 登出之後標題要把數字拿掉（不然上一個人的數字會留著）
  }
}
window.__onState = applyState;

// ═══════════════════════════════════════════════════════════════════
// v192：上線了新版本，開著的分頁要知道
//
// 老闆：「我在手機版本還是看不到」「也沒有看到搜尋欄」—— 搜尋欄是更早兩版就
// 上線的東西，他連那個都看不到，代表他手機上那個分頁至少落後三個版本。
//
// 為什麼會這樣：index.html 的 cache-control 只有 600 秒，但**分頁一直開著就
// 不會重新抓**。手機把背景分頁凍起來、桌機整天開著同一個分頁工作，兩種都一樣。
// 27 個人整天開著 —— 我每上線一次，等於每個人都要自己想到「關掉重開」。
//
// 做法：記住自己載入時的版本戳，之後定期跟線上的比。不一樣就掛一條橫幅讓他
// 按一下更新 —— **不自動重整**：正在打字、正在勾選毛片的時候被強制重整，
// 東西會不見。要不要現在更新是他的決定。
// ═══════════════════════════════════════════════════════════════════
const VER_NOW=(function(){
  try{
    const el=document.querySelector('script[src*="app.js?v="]');
    const m=el && String(el.getAttribute("src")||"").match(/app\.js\?v=([0-9a-f]+)/);
    return m?m[1]:"";
  }catch(e){ return ""; }
})();
let VER_NEW="";                       // 線上的版本戳（跟自己不一樣才有值）
const VER_EVERY=30*60*1000;           // 三十分鐘查一次；切回這個分頁也查一次
let VER_LAST=0;
async function verCheck(force){
  if(!VER_NOW) return;                          // 讀不到自己的版本就不要瞎猜
  if(VER_NEW) return;                           // 已經知道有新版了，不用再問
  const t=Date.now();
  if(!force && t-VER_LAST<VER_EVERY) return;
  VER_LAST=t;
  try{
    const r=await fetch("index.html?cb="+t, {cache:"no-store"});
    if(!r.ok) return;
    const m=String(await r.text()).match(/app\.js\?v=([0-9a-f]+)/);
    if(m && m[1] && m[1]!==VER_NOW){ VER_NEW=m[1]; verBanner(); }
  }catch(e){}                                   // 連不上就算了，下次再說
}
function verBanner(){
  if(document.getElementById("verBar")) return;
  const d=document.createElement("div");
  d.id="verBar"; d.className="verbar";
  d.innerHTML=`<span>${T("系統已經更新了，你現在看到的是舊版。",
                        "A new version is available — you're on an older one.")}</span>`;
  const b=document.createElement("button");
  b.className="btn sm"; b.textContent=T("重新整理","Reload");
  // 用 window.location 不是裸的 location —— 裸的在瀏覽器裡沒問題，但測試是在
  // node 裡跑的，那裡沒有全域 location，會被 catch 吞掉、等於這顆鍵沒測到。
  b.onclick=()=>{ try{ window.location.reload(); }catch(e){} };
  d.appendChild(b);
  try{ document.body.appendChild(d); }catch(e){}
}
// ⚠️ 計時器要 unref() —— 瀏覽器裡 setInterval 回的是數字（沒有 unref，等於沒事），
//    但測試是在 node 裡跑的，沒有 unref 的話事件迴圈永遠不結束、整套測試會卡在那裡。
//    （第一版就是這樣，run-all 直接跑不完。）
const verIdle=(t)=>{ try{ if(t && typeof t.unref==="function") t.unref(); }catch(e){} return t; };
try{
  verIdle(setInterval(()=>verCheck(false), VER_EVERY));
  // 切回這個分頁的時候查一次 —— 手機把分頁凍在背景，計時器根本不會跑
  document.addEventListener("visibilitychange", ()=>{ if(!document.hidden) verCheck(true); });
  window.addEventListener("focus", ()=>verCheck(false));
  verIdle(setTimeout(()=>verCheck(true), 5000));   // 開起來五秒後先查一次
}catch(e){}
window.__needSetup = function(){ document.getElementById("setup").classList.remove("hidden"); document.getElementById("login").classList.add("hidden"); };
window.__authError = function(msg){ toast("登入失敗："+msg, true); };

// ===== 小工具 =====
const esc = s => String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
// 給字串型 onclick="fn('...')" 用：跳脫反斜線與單引號，避免名稱含 ' 時把 JS 字串截斷
const jsEsc = s => String(s==null?"":s).replace(/\\/g,"\\\\").replace(/'/g,"\\'");
// ── 留言裡的網址變成可點的連結 ───────────────────────────────────
// ⚠️ 安全性：這是全公司都寫得進去的欄位，等於「別人打的字會變成我畫面上的 HTML」。
//    規矩只有兩條，破一條就是 XSS：
//    ① **一律先 esc() 再找網址**。順序反過來的話，網址以外的地方就能塞 <script>。
//    ② **只認 http:// 與 https://**。javascript: / data: / vbscript: 一律當純文字 ——
//       有人貼 javascript:… 而我們照做成 <a href>，點下去就是在別人的帳號裡執行他的程式。
// 比對是在**跳脫過的字串**上做的，所以 & 已經是 &amp;，樣式要跟著認（見 [^\s<]）。
// 網址結尾常見的中英文標點不算網址的一部分（「看這裡：https://a.com。」）。
const URL_RE=/\bhttps?:\/\/[^\s<]+/g;
const URL_TAIL=/[)\]}>,.;:!?、，。；：！？「」『』（）]+$/;
function linkify(s){
  return esc(s).replace(URL_RE, (m)=>{
    let tail="";
    const cut=m.match(URL_TAIL);
    if(cut){ tail=cut[0]; m=m.slice(0, m.length-tail.length); }
    if(!m) return tail;
    // esc() 把 & 變成 &amp;，放回 href 才是原本的網址；再 esc 一次確保屬性安全。
    const href=m.replace(/&amp;/g,"&");
    return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${m}</a>`+tail;
  });
}
// ── 同時被交辦的人，用顏色分得出誰是誰 ──────────────────────────
// 色盤用的是這個系統本來就在用的低彩度色，彼此拉開色相，深色字配淺色底才看得清楚。
const PERSON_COLORS=[
  {fg:"#8A5A2B",bg:"#F6EDE2"}, {fg:"#2C8077",bg:"#EAF8F6"}, {fg:"#5A5AA8",bg:"#ECECF8"},
  {fg:"#B12468",bg:"#FBE9F2"}, {fg:"#937C44",bg:"#FAF6EA"}, {fg:"#4A7A3A",bg:"#EDF5EA"},
  {fg:"#A0522D",bg:"#F8EEE8"}, {fg:"#3A6E8F",bg:"#E9F2F7"}, {fg:"#7A4E8E",bg:"#F2EBF6"},
  {fg:"#1F6F5C",bg:"#E7F4F0"}, {fg:"#9A6A1E",bg:"#F9F0E0"}, {fg:"#4C6EA8",bg:"#EAEFF8"},
];
// 名字 → 色盤位置。>>>0 保持無號，長名字才不會變負數。
// ⚠️ 這支雜湊的品質**沒有**被測試釘住，是刻意的：色盤 12 色配 28 個同仁，
//    換成更講究的雜湊（FNV-1a＋雪崩）實測反而略差（用到 10 色 vs 12 色）——
//    也就是說換掉它不會讓任何人分不出誰是誰，寫一條測試去釘它只是自欺。
//    真正保證「同一組分得開」的是下面的 groupColors，那個有測試（而且突變會變紅）。
function personHash(name){
  const s=String(name||"");
  let h=0; for(let i=0;i<s.length;i++){ h=(h*31 + s.charCodeAt(i))>>>0; }
  return h;
}
function personColor(name){ return PERSON_COLORS[personHash(name)%PERSON_COLORS.length]; }
// ⚠️ 光靠名字的雜湊**不可能**保證同一組裡不撞色 —— 12 個顏色配 28 個人，
//    隨機 5 個人就有很高的機率有兩個人同色（生日問題），那顏色就白標了。
//    而老闆要的是「同時被交辦的這幾個人分得出來」，不是「全公司都不同色」。
//    所以：以名字的顏色為第一志願，同一組裡被佔走了就往後挪到第一個空位。
//    → 同組保證不同色（人數 ≤ 色盤時），跨組也盡量維持同一個人同一個色。
//    名單先排序再配，同一組在誰的畫面上、什麼時候看都是同一套顏色。
function groupColors(names){
  const list=Array.from(new Set((names||[]).map(n=>String(n||"")))).sort();
  const used={}, out={};
  list.forEach(n=>{
    let i=personHash(n)%PERSON_COLORS.length;
    for(let k=0;k<PERSON_COLORS.length && used[i];k++) i=(i+1)%PERSON_COLORS.length;
    used[i]=true; out[n]=PERSON_COLORS[i];
  });
  return out;
}
// 名字做成一顆有顏色的小標籤。傳 colors（groupColors 的結果）就照那一組的配色，
// 沒傳就用名字自己的顏色。
function personChip(name, extra, colors){
  const c=(colors && colors[String(name||"")]) || personColor(name);
  return `<span class="pchip" style="color:${c.fg};background:${c.bg};border:1px solid ${c.fg}33">${esc(dispName(name))}${extra||""}</span>`;
}
// 注音／拼音選字的時候按 Enter 只是「挑這個字」，不是要送出。
// 那一下的 keydown 照樣會跑進來、event.key 也還是 'Enter' ——
// 沒擋掉的話字還沒選完就被送出，而且直接存檔（回報：格子的文字會被送出而且存檔）。
// isComposing 是標準做法；少數舊瀏覽器不給就退回看 keyCode 229（IME 專用碼）。
function enterKey(e){ return !!e && e.key==="Enter" && !e.isComposing && e.keyCode!==229; }
// ===== 簡體 → 繁體（OpenCC，只在「顯示」時轉換，不動資料庫）=====
// v259（老闆回報）：「我只要打娘都會變成孃」——存的資料是對的（娘），壞在
// 這裡：OpenCC 的 cn→tw 詞典除了「字」的對照，還帶了一份「詞彙」對照表
// （STPhrases，給「姑娘」「乳娘」這類詞用的），那份詞彙表把「娘」在很多
// 詞裡都換成「孃」——問題是「娘」根本不是簡體字、兩岸寫法一樣，老闆本來就
// 打對了，詞彙表卻自作主張「校正」成少用的異體字。
// 改法：先用這張「真正的簡體字」字元表自己判斷一次——整段文字裡一個簡體字
// 都沒有，代表本來就是繁體，直接跳過 OpenCC，詞彙表就沒機會亂改。真的有
// 簡體字才交給 OpenCC 轉換（海外同事偶爾貼簡體內容進來，這個情況還是要轉）。
const __SIMP_CHARS=new Set("㐷㐹㐽㑇㑈㑔㑩㓆㓥㓰㔉㖊㖞㘎㚯㛀㛟㛠㛣㛤㛿㟆㟜㟥㡎㤘㤽㥪㧏㧐㧑㧟㧰㨫㭎㭏㭣㭤㭴㱩㱮㲿㳔㳕㳠㳡㳢㳽㴋㶉㶶㶽㺍㻅㻏㻘䀥䁖䂵䃅䅉䅟䅪䇲䉤䌶䌷䌸䌹䌺䌻䌼䌽䌾䌿䍀䍁䍠䎬䏝䑽䓓䓕䓖䓨䗖䘛䘞䙊䙌䙓䜣䜤䜥䜧䜩䝙䞌䞍䞎䞐䟢䢀䢁䢂䥺䥽䥾䥿䦀䦁䦂䦃䦅䦆䦶䦷䩄䭪䯃䯄䯅䲝䲞䲟䲠䲡䲢䲣䴓䴔䴕䴖䴗䴘䴙䶮万与丑专业丛东丝丢两严丧个丰临为丽举么义乌乐乔习乡书买乱争于亏云亘亚产亩亲亵亸亿仅仆从仑仓仪们价众优伙会伛伞伟传伡伣伤伥伦伧伪伫体余佣佥侠侣侥侦侧侨侩侪侬侭俣俦俨俩俪俫俭债倾偬偻偾偿傤傥傧储傩儿兑兖党兰关兴兹养兽冁内冈册写军农冯冲决况冻净凄准凉减凑凛几凤凫凭凯凶击凿刍划刘则刚创删别刬刭刹刽刾刿剀剂剐剑剥剧劝办务劢动励劲劳势勋勚匀匦匮区医华协单卖占卢卤卧卫却卺厂厅历厉压厌厍厐厕厘厢厣厦厨厩厮县叁参叆叇双发变叙叠台叶号叹叽吁吃后吓吕吗吨听启吴呐呒呓呕呖呗员呙呛呜咏咙咛咝咤咨咸响哑哒哓哔哕哗哙哜哝哟唇唛唝唠唡唢唤啧啬啭啮啯啰啴啸喷喽喾嗫嗳嘘嘤嘱噜嚣团园囱围囵国图圆圣圹场坏块坚坛坜坝坞坟坠垄垅垆垒垦垩垫垭垯垱垲垴埘埙埚堑堕塆墙壮声壳壶壸处备复够头夸夹夺奁奂奋奖奥妆妇妈妩妪妫姗姹娄娅娆娇娈娱娲娴婳婴婵婶媪媭嫒嫔嫱嬷孙学孪宁宝实宠审宪宫宽宾寝对寻导寿将尔尘尝尧尴尸尽层屃屉届属屡屦屿岁岂岖岗岘岚岛岩岭岳岽岿峃峄峡峣峤峥峦峰崂崃崄崭嵘嵚嵝巅巩巯币帅师帏帐帘帜带帧帮帱帻帼幂干并广庄庆床庐庑库应庙庞废庼廪开异弃弑张弥弪弯弹强归当录彟彦彨彻征径徕忆忏忧忾怀态怂怃怄怅怆怜总怼怿恋恒恳恶恸恹恺恻恼恽悦悫悬悭悮悯惊惧惨惩惫惬惭惮惯愠愤愦愿慑慭懑懒懔戆戋戏戗战戬戯户扑托执扩扪扫扬扰抚抛抟抠抡抢护报担拟拢拣拥拦拧拨择挂挚挛挜挝挞挟挠挡挢挣挤挥挦捝捞损捡换捣据掳掴掷掸掺掼揽揾揿搀搁搂搄搅携摄摅摆摇摈摊撄撑撵撷撸撺擜擞攒敌敚敛敩数斋斓斗斩断无旧时旷旸昙昵昼昽显晋晒晓晔晕晖暂暅暧术朴机杀杂权杠条来杨杩杰极构枞枢枣枥枧枨枪枫枭柜柠柽栀栅标栈栉栊栋栌栎栏树栖栗样栾桠桡桢档桤桥桦桧桨桩桪梦梼梾梿检棁棂椁椝椟椠椢椤椫椭椮楼榄榅榇榈榉榝槚槛槟槠横樯樱橥橱橹橼檩欢欤欧歼殁殇残殒殓殚殡殴毁毂毕毙毡毵毶氇气氢氩氲汇汉汤汹沄沟没沣沤沥沦沧沨沩沪泞泪泶泷泸泺泻泼泽泾洁洒洼浃浅浆浇浈浉浊测浍济浏浐浑浒浓浔浕涂涌涚涛涝涞涟涠涡涢涣涤润涧涨涩淀渊渌渍渎渐渑渔渖渗温游湾湿溁溃溅溆溇滗滚滞滟滠满滢滤滥滦滨滩滪潆潇潋潍潜潴澛澜濑濒灏灭灯灵灶灾灿炀炉炖炜炝点炼炽烁烂烃烛烟烦烧烨烩烫烬热焕焖焘煴熏爱爷牍牦牵牺犊状犷犸犹狈狝狞独狭狮狯狰狱狲猃猎猕猡猪猫猬献獭玑玙玚玛玮环现玱玺珐珑珰珲琎琏琐琼瑶瑷瑸璎瓒瓮瓯电画畅畴疖疗疟疠疡疬疭疮疯疱疴痈痉痒痖痨痪痫痴瘅瘆瘗瘘瘪瘫瘾瘿癞癣癫皂皑皱皲盏盐监盖盗盘眍眦眬睁睐睑瞆瞒瞩矫矶矾矿砀码砖砗砚砜砺砻砾础硁硕硖硗硙硚确硵硷碍碛碜碱礼祃祎祢祯祷祸禀禄禅离秃秆种秘积称秽秾稆税稣稳穑穞穷窃窍窎窑窜窝窥窦窭竖竞笃笋笔笕笺笼笾筑筚筛筜筝筹筼签筿简箓箦箧箨箩箪箫篑篓篮篯篱簖籁籴类籼粜粝粤粪粮粽糁糇糍紧絷緼縆纟纠纡红纣纤纥约级纨纩纪纫纬纭纮纯纰纱纲纳纴纵纶纷纸纹纺纻纼纽纾线绀绁绂练组绅细织终绉绊绋绌绍绎经绐绑绒结绔绕绖绗绘给绚绛络绝绞统绠绡绢绣绤绥绦继绨绩绪绫绬续绮绯绰绱绲绳维绵绶绷绸绹绺绻综绽绾绿缀缁缂缃缄缅缆缇缈缉缊缋缌缍缎缏缐缑缒缓缔缕编缗缘缙缚缛缜缝缞缟缠缡缢缣缤缥缦缧缨缩缪缫缬缭缮缯缰缱缲缳缴缵罂网罗罚罢罴羁羟羡群翘翙翚耢耧耸耻聂聋职聍联聩聪肃肠肤肮肴肾肿胀胁胆胜胧胨胪胫胶脉脍脏脐脑脓脔脚脱脶脸腊腌腘腭腻腼腽腾膑膻臜舆舣舰舱舻艰艳艺节芈芗芜芦苁苇苈苋苌苍苎苏苧苹范茎茏茑茔茕茧荆荐荙荚荛荜荝荞荟荠荡荣荤荥荦荧荨荩荪荫荬荭荮药莅莱莲莳莴莶获莸莹莺莼萚萝萤营萦萧萨葱蒀蒇蒉蒋蒌蒏蓝蓟蓠蓣蓥蓦蔂蔷蔹蔺蔼蕰蕲蕴薮藓藴蘖虏虑虚虫虬虮虱虽虾虿蚀蚁蚂蚃蚕蚝蚬蛊蛎蛏蛮蛰蛱蛲蛳蛴蜕蜗蜡蝇蝈蝉蝎蝼蝾螀螨蟏衅衔补衬衮袄袅袆袜袭袯装裆裈裢裣裤裥褛褴襕见观觃规觅视觇览觉觊觋觌觍觎觏觐觑觞触觯訚詟誉誊讠计订讣认讥讦讧讨让讪讫讬训议讯记讱讲讳讴讵讶讷许讹论讻讼讽设访诀证诂诃评诅识诇诈诉诊诋诌词诎诏诐译诒诓诔试诖诗诘诙诚诛诜话诞诟诠诡询诣诤该详诧诨诩诪诫诬语诮误诰诱诲诳说诵诶请诸诹诺读诼诽课诿谀谁谂调谄谅谆谇谈谉谊谋谌谍谎谏谐谑谒谓谔谕谖谗谘谙谚谛谜谝谞谟谠谡谢谣谤谥谦谧谨谩谪谫谬谭谮谯谰谱谲谳谴谵谶豮贝贞负贠贡财责贤败账货质贩贪贫贬购贮贯贰贱贲贳贴贵贶贷贸费贺贻贼贽贾贿赀赁赂赃资赅赆赇赈赉赊赋赌赍赎赏赐赑赒赓赔赕赖赗赘赙赚赛赜赝赞赟赠赡赢赣赪赵赶趋趱趸跃跄跖跞践跶跷跸跹跻踌踪踬踯蹑蹒蹰蹿躏躜躯輼车轧轨轩轪轫转轭轮软轰轱轲轳轴轵轶轷轸轹轺轻轼载轾轿辀辁辂较辄辅辆辇辈辉辊辋辌辍辎辏辐辑辒输辔辕辖辗辘辙辚辞辟辩辫边辽达迁过迈运还这进远违连迟迩迳迹适选逊递逦逻遗遥邓邝邬邮邹邺邻郁郏郐郑郓郦郧郸酂酝酦酱酽酾酿醖采释里鉴銮錾钅钆钇针钉钊钋钌钍钎钏钐钑钒钓钔钕钖钗钘钙钚钛钜钝钞钟钠钡钢钣钤钥钦钧钨钩钪钫钬钭钮钯钰钱钲钳钴钵钶钷钸钹钺钻钼钽钾钿铀铁铂铃铄铅铆铇铈铉铊铋铌铍铎铏铐铑铒铓铔铕铖铗铘铙铚铛铜铝铞铟铠铡铢铣铤铥铦铧铨铩铪铫铬铭铮铯铰铱铲铳铴铵银铷铸铹铺铻铼铽链铿销锁锂锃锄锅锆锇锈锉锊锋锌锍锎锏锐锑锒锓锔锕锖锗锘错锚锛锜锝锞锟锠锡锢锣锤锥锦锧锨锩锪锫锬锭键锯锰锱锲锳锴锵锶锷锸锹锺锻锼锽锾锿镀镁镂镃镄镅镆镇镈镉镊镋镌镍镎镏镐镑镒镓镔镕镖镗镘镙镚镛镜镝镞镟镠镡镢镣镤镥镦镧镨镩镪镫镬镭镮镯镰镱镲镳镴镵镶长门闩闪闫闬闭问闯闰闱闲闳间闵闶闷闸闹闺闻闼闽闾闿阀阁阂阃阄阅阆阇阈阉阊阋阌阍阎阏阐阑阒阓阔阕阖阗阘阙阚阛队阳阴阵阶际陆陇陈陉陕陦陧陨险随隐隶隽难雇雏雠雳雾霁霉霡霭靓靔静靥鞑鞒鞯鞲韦韧韨韩韪韫韬韵页顶顷顸项顺须顼顽顾顿颀颁颂颃预颅领颇颈颉颊颋颌颍颎颏颐频颒颓颔颕颖颗题颙颚颛颜额颞颟颠颡颢颣颤颥颦颧风飏飐飑飒飓飔飕飖飗飘飙飚飞飨餍饣饤饥饦饧饨饩饪饫饬饭饮饯饰饱饲饳饴饵饶饷饸饹饺饻饼饽饾饿馀馁馂馃馄馅馆馇馈馉馊馋馌馍馎馏馐馑馒馓馔馕马驭驮驯驰驱驲驳驴驵驶驷驸驹驺驻驼驽驾驿骀骁骂骃骄骅骆骇骈骉骊骋验骍骎骏骐骑骒骓骔骕骖骗骘骙骚骛骜骝骞骟骠骡骢骣骤骥骦骧髅髋髌鬓鬶魇魉鱼鱽鱾鱿鲀鲁鲂鲃鲄鲅鲆鲇鲈鲉鲊鲋鲌鲍鲎鲏鲐鲑鲒鲓鲔鲕鲖鲗鲘鲙鲚鲛鲜鲝鲞鲟鲠鲡鲢鲣鲤鲥鲦鲧鲨鲩鲪鲫鲬鲭鲮鲯鲰鲱鲲鲳鲴鲵鲶鲷鲸鲹鲺鲻鲼鲽鲾鲿鳀鳁鳂鳃鳄鳅鳆鳇鳈鳉鳊鳋鳌鳍鳎鳏鳐鳑鳒鳓鳔鳕鳖鳗鳘鳙鳚鳛鳜鳝鳞鳟鳠鳡鳢鳣鳤鸟鸠鸡鸢鸣鸤鸥鸦鸧鸨鸩鸪鸫鸬鸭鸮鸯鸰鸱鸲鸳鸴鸵鸶鸷鸸鸹鸺鸻鸼鸽鸾鸿鹀鹁鹂鹃鹄鹅鹆鹇鹈鹉鹊鹋鹌鹍鹎鹏鹐鹑鹒鹓鹔鹕鹖鹗鹘鹙鹚鹛鹜鹝鹞鹟鹠鹡鹢鹣鹤鹥鹦鹧鹨鹩鹪鹫鹬鹭鹮鹯鹰鹱鹲鹳鹴鹾麦麸麹麺麽黄黉黡黩黪黾鼋鼌鼍鼹齐齑齿龀龁龂龃龄龅龆龇龈龉龊龋龌龙龚龛龟鿎鿏鿒鿔𠀾𠆲𠆿𠇹𠉂𠉗𠋆𠚳𠛅𠛆𠛾𠡠𠮶𠯟𠯠𠰱𠰷𠱞𠲥𠴛𠴢𠵸𠵾𡋀𡋗𡋤𡍣𡒄𡝠𡞋𡞱𡠟𡥧𡭜𡭬𡳃𡳒𡶴𡸃𡺃𡺄𢋈𢗓𢘙𢘝𢘞𢙏𢙐𢙑𢙒𢙓𢛯𢠁𢢐𢧐𢫊𢫞𢫬𢬍𢬦𢭏𢽾𣃁𣆐𣈣𣍨𣍯𣍰𣎑𣏢𣐕𣐤𣑶𣒌𣓿𣔌𣗊𣗋𣗙𣘐𣘓𣘴𣘷𣚚𣞎𣨼𣭤𣯣𣱝𣲗𣲘𣳆𣶩𣶫𣶭𣷷𣸣𣺼𣺽𣽷𤆡𤆢𤇃𤇄𤇭𤇹𤈶𤈷𤊀𤊰𤋏𤎺𤎻𤙯𤝢𤞃𤞤𤠋𤦀𤩽𤳄𤶊𤶧𤻊𤽯𤾀𤿲𥁢𥅘𥅴𥅿𥆧𥇢𥎝𥐟𥐯𥐰𥐻𥞦𥧂𥩟𥩺𥫣𥬀𥬞𥬠𥭉𥮋𥮜𥮾𥱔𥹥𥺅𥺇𦈈𦈉𦈋𦈌𦈎𦈏𦈐𦈑𦈒𦈓𦈔𦈕𦈖𦈗𦈘𦈙𦈚𦈛𦈜𦈝𦈞𦈟𦈠𦈡𦍠𦛨𦝼𦟗𦨩𦰏𦰴𦶟𦶻𦻕𧉐𧉞𧌥𧏖𧏗𧑏𧒭𧜭𧝝𧝧𧮪𧳕𧹑𧹒𧹓𧹔𧹕𧹖𧹗𧿈𨀁𨀱𨁴𨂺𨄄𨅛𨅫𨅬𨉗𨐅𨐆𨐇𨐈𨐉𨐊𨑹𨟳𨠨𨡙𨡺𨤰𨰾𨰿𨱀𨱁𨱂𨱃𨱄𨱅𨱆𨱇𨱈𨱉𨱊𨱋𨱌𨱍𨱎𨱏𨱐𨱑𨱒𨱓𨱔𨱕𨱖𨷿𨸀𨸁𨸂𨸃𨸄𨸅𨸆𨸇𨸉𨸊𨸋𨸌𨸎𨸘𨸟𩏼𩏽𩏾𩏿𩐀𩓋𩖕𩖖𩖗𩙥𩙦𩙧𩙨𩙩𩙪𩙫𩙬𩙭𩙮𩙯𩙰𩟿𩠀𩠁𩠂𩠃𩠅𩠆𩠇𩠈𩠉𩠊𩠋𩠌𩠎𩠏𩠠𩡖𩧦𩧨𩧩𩧪𩧫𩧬𩧭𩧮𩧯𩧰𩧱𩧲𩧳𩧴𩧵𩧶𩧸𩧺𩧻𩧼𩧿𩨀𩨁𩨂𩨃𩨄𩨅𩨆𩨇𩨈𩨉𩨊𩨋𩨌𩨍𩨎𩨏𩨐𩩈𩬣𩬤𩭹𩯒𩰰𩲒𩴌𩽹𩽺𩽻𩽼𩽽𩽾𩽿𩾁𩾂𩾃𩾄𩾅𩾆𩾇𩾈𩾊𩾋𩾌𩾎𪉂𪉃𪉄𪉅𪉆𪉈𪉉𪉊𪉋𪉌𪉍𪉎𪉏𪉐𪉑𪉒𪉔𪉕𪎈𪎉𪎊𪎋𪎌𪑅𪔭𪚏𪚐𪜎𪞝𪟎𪟝𪠀𪠟𪠡𪠳𪠵𪠸𪠺𪠽𪡀𪡃𪡋𪡏𪡛𪡞𪡺𪢌𪢐𪢒𪢕𪢖𪢠𪢮𪢸𪣆𪣒𪣻𪤄𪤚𪥠𪥫𪥰𪥿𪧀𪧘𪨊𪨗𪨧𪨩𪨶𪨷𪨹𪩇𪩎𪩘𪩛𪩷𪩸𪪏𪪑𪪞𪪴𪪼𪫌𪫡𪫷𪫺𪬚𪬯𪭝𪭢𪭧𪭯𪭵𪭾𪮃𪮋𪮖𪮳𪮶𪯋𪰶𪱥𪱷𪲎𪲔𪲛𪲮𪳍𪳗𪴙𪵑𪵣𪵱𪶄𪶒𪶮𪷍𪷽𪸕𪸩𪹀𪹠𪹳𪹹𪺣𪺪𪺭𪺷𪺸𪺻𪺽𪻐𪻨𪻲𪻺𪼋𪼴𪽈𪽝𪽪𪽭𪽮𪽴𪽷𪾔𪾢𪾣𪾦𪾸𪿊𪿞𪿫𪿵𫀌𫀓𫀨𫀬𫀮𫁂𫁟𫁡𫁱𫁲𫁳𫁷𫁺𫂃𫂆𫂈𫂖𫂿𫃗𫄙𫄚𫄛𫄜𫄝𫄞𫄟𫄠𫄡𫄢𫄣𫄤𫄥𫄦𫄧𫄨𫄩𫄪𫄫𫄬𫄭𫄮𫄯𫄰𫄱𫄲𫄳𫄴𫄵𫄶𫄷𫄸𫄹𫅅𫅗𫅥𫅭𫅼𫆏𫆝𫆫𫇘𫇛𫇪𫇭𫇴𫇽𫈉𫈎𫈟𫈵𫉁𫉄𫊪𫊮𫊸𫊹𫊻𫋇𫋌𫋲𫋷𫋹𫋻𫌀𫌇𫌋𫌨𫌪𫌫𫌬𫌭𫌯𫍐𫍙𫍚𫍛𫍜𫍝𫍞𫍟𫍠𫍡𫍢𫍣𫍤𫍥𫍦𫍧𫍨𫍩𫍪𫍫𫍬𫍭𫍮𫍯𫍰𫍱𫍲𫍳𫍴𫍵𫍶𫍷𫍸𫍹𫍺𫍻𫍼𫍽𫍾𫍿𫎆𫎌𫎦𫎧𫎨𫎩𫎪𫎫𫎬𫎭𫎱𫎳𫎸𫎺𫏃𫏆𫏋𫏌𫏐𫏑𫏕𫏞𫏨𫐄𫐅𫐆𫐇𫐈𫐉𫐊𫐋𫐌𫐍𫐎𫐏𫐐𫐑𫐒𫐓𫐔𫐕𫐖𫐗𫐘𫐙𫐷𫑘𫑡𫑷𫓥𫓦𫓧𫓨𫓩𫓪𫓫𫓬𫓭𫓮𫓯𫓰𫓱𫓲𫓳𫓴𫓵𫓶𫓷𫓸𫓹𫓺𫓻𫓼𫓽𫓾𫓿𫔀𫔁𫔂𫔃𫔄𫔅𫔆𫔇𫔈𫔉𫔊𫔋𫔌𫔍𫔎𫔏𫔐𫔑𫔒𫔓𫔔𫔕𫔖𫔭𫔮𫔯𫔰𫔲𫔴𫔵𫔶𫔽𫕚𫕥𫕨𫖃𫖅𫖇𫖑𫖒𫖓𫖔𫖕𫖖𫖪𫖫𫖬𫖭𫖮𫖯𫖰𫖱𫖲𫖳𫖴𫖵𫖶𫖷𫖸𫖹𫖺𫗇𫗈𫗉𫗊𫗋𫗚𫗞𫗟𫗠𫗡𫗢𫗣𫗤𫗥𫗦𫗧𫗨𫗩𫗪𫗫𫗬𫗭𫗮𫗯𫗰𫗱𫗳𫗴𫗵𫘛𫘜𫘝𫘞𫘟𫘠𫘡𫘣𫘤𫘥𫘦𫘧𫘨𫘩𫘪𫘫𫘬𫘭𫘮𫘯𫘰𫘱𫘽𫙂𫚈𫚉𫚊𫚋𫚌𫚍𫚎𫚏𫚐𫚑𫚒𫚓𫚔𫚕𫚖𫚗𫚘𫚙𫚚𫚛𫚜𫚝𫚞𫚟𫚠𫚡𫚢𫚣𫚤𫚥𫚦𫚧𫚨𫚩𫚪𫚫𫚬𫚭𫛚𫛛𫛜𫛝𫛞𫛟𫛠𫛡𫛢𫛣𫛤𫛥𫛦𫛧𫛨𫛩𫛪𫛫𫛬𫛭𫛮𫛯𫛰𫛱𫛲𫛳𫛴𫛵𫛶𫛷𫛸𫛹𫛺𫛻𫛼𫛽𫛾𫜀𫜁𫜂𫜃𫜄𫜅𫜊𫜑𫜒𫜓𫜔𫜕𫜙𫜟𫜨𫜩𫜪𫜫𫜬𫜭𫜮𫜯𫜰𫜲𫜳𫝈𫝋𫝦𫝧𫝨𫝩𫝪𫝫𫝬𫝭𫝮𫝵𫞅𫞗𫞚𫞛𫞝𫞠𫞡𫞢𫞣𫞥𫞦𫞧𫞨𫞩𫞷𫟃𫟄𫟅𫟆𫟇𫟑𫟕𫟞𫟟𫟠𫟡𫟢𫟤𫟥𫟦𫟫𫟬𫟲𫟳𫟴𫟵𫟶𫟷𫟸𫟹𫟺𫟻𫟼𫟽𫟾𫟿𫠀𫠁𫠂𫠅𫠆𫠇𫠈𫠊𫠋𫠌𫠏𫠐𫠑𫠒𫠖𫠜𫢸𫧃𫧮𫫇𫬐𫭟𫭢𫭼𫮃𫰛𫵷𫶇𫷷𫸩𬀩𬀪𬂩𬃊𬇕𬇙𬇹𬉼𬊈𬊤𬍛𬍡𬍤𬒈𬒗𬕂𬘓𬘘𬘡𬘩𬘫𬘬𬘭𬘯𬙂𬙊𬙋𬜬𬜯𬞟𬟁𬟽𬣙𬣞𬣡𬣳𬤇𬤊𬤝𬨂𬨎𬩽𬪩𬬩𬬭𬬮𬬱𬬸𬬹𬬻𬬿𬭁𬭊𬭎𬭚𬭛𬭤𬭩𬭬𬭭𬭯𬭳𬭶𬭸𬭼𬮱𬮿𬯀𬯎𬱖𬱟𬳵𬳶𬳽𬳿𬴂𬴃𬴊𬶋𬶍𬶏𬶐𬶟𬶠𬶨𬶭𬶮𬷕𬸘𬸚𬸣𬸦𬸪𬸯𬹼𬺈𬺓𰬸𰰨𰶎𰾄𰾭𱊜");
function hasSimplified(s){ for(const ch of s){ if(__SIMP_CHARS.has(ch)) return true; } return false; }
let __s2t=null; const __s2tCache=new Map();
function zhTW(s){
  s=(s==null?"":String(s)); if(!__s2t||!s||!hasSimplified(s)) return s;
  let r=__s2tCache.get(s); if(r===undefined){ try{ r=__s2t(s); }catch(e){ r=s; } __s2tCache.set(s,r); } return r;
}
(function loadOpenCC(){
  function init(){ try{ if(window.OpenCC&&OpenCC.Converter){ __s2t=OpenCC.Converter({from:"cn",to:"tw"}); __s2tCache.clear(); try{ __qnCache.clear(); }catch(e){} if(typeof render==="function") try{ render(); }catch(e){} } }catch(e){} }
  if(window.OpenCC) return init();
  try{ const s=document.createElement("script"); s.src="https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/dist/umd/full.js"; s.async=true; s.onload=init; document.head.appendChild(s); }catch(e){}
})();
// ===================================================================
// v264：搜尋的共用規則（老闆：「非常難用，還經常找不到東西」）。
// 以前每個搜尋框都是「整串字要一字不差地連續出現」——打兩個關鍵詞、
// 少打一個空白、用簡體字，全部找不到。實測 400 支片：照原文連續打找得到 400，
// 其他打法幾乎是 0。現在所有片名搜尋都走 qMatch：
//   ・空白分開的每個詞都要符合，順序不拘
//   ・比對前兩邊都先正規化：簡轉繁、全形轉半形、不分大小寫、拿掉空白與標點、異體字對齊
// ⚠️ 新增搜尋框請直接用 qMatch，不要再寫 .includes(q)（smoke-v264 會抓）。
// ===================================================================
const __VARIANT={ "鍊":"鏈", "臺":"台", "裏":"裡", "綫":"線", "羣":"群", "衞":"衛", "啓":"啟", "牀":"床" };
const __qnCache=new Map();
function qNorm(s){
  s=(s==null?"":String(s)); if(!s) return "";
  let r=__qnCache.get(s); if(r!==undefined) return r;
  r=zhTW(s).normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,"").replace(/[鍊臺裏綫羣衞啓牀]/g,c=>__VARIANT[c]);
  if(__qnCache.size>8000) __qnCache.clear();
  __qnCache.set(s,r); return r;
}
function qTerms(q){ return String(q==null?"":q).split(/\s+/).map(qNorm).filter(Boolean); }
function qMatch(text, q){
  const t=qTerms(q); if(!t.length) return true;
  const h=qNorm(text); return t.every(x=>h.includes(x));
}
// ── 建檔前先找相似（老闆：「重複資料一直建檔」）──
// 正式資料：67 個資料夾各掛了兩筆以上的影片，累計刪掉的佔全部建檔 22%，
// 而新增影片那一步完全沒有比對。這裡回傳「可能是同一支」的既有影片：
//   strong＝片名相同（忽略空白標點、前面的流水號）或同一個存檔資料夾 → 存檔前要問一次
//   其餘＝片名很像 → 只在畫面上提示，不擋
function dupKey(s){ return qNorm(s).replace(/^\d{1,3}(?=\D)/,""); }
function folderKey(u){ return String(u||"").trim().split(/[?#]/)[0].replace(/\/+$/,""); }
function __bigrams(s){ const m=new Set(); for(let i=0;i<s.length-1;i++) m.add(s.slice(i,i+2)); return m; }
function vidSimilar(name, link, excludeId){
  const k=dupKey(name), f=folderKey(link), out=[];
  const useName=k.length>=4, useFolder=f.length>=10;
  if(!useName && !useFolder) return out;
  const kb=useName?__bigrams(k):null;
  const all=((typeof LAST_RAW!=="undefined" && LAST_RAW && LAST_RAW.videos) || (STATE&&STATE.videos) || []);
  for(const v of all){
    if(!v || v.deleted || v.id===excludeId) continue;
    let why="", strong=false;
    if(useFolder && folderKey(v.driveFolder)===f){ why=T("同一個存檔資料夾","Same Drive folder"); strong=true; }
    if(useName){
      const vk=dupKey(v.rawName||v.name);
      if(vk && vk===k){ why=T("片名相同","Same title"); strong=true; }
      else if(!why && vk.length>=4){
        let like = Math.min(vk.length,k.length)>=6 && (vk.includes(k)||k.includes(vk));
        if(!like){ const vb=__bigrams(vk); let c=0; kb.forEach(x=>{ if(vb.has(x)) c++; });
          like = (kb.size+vb.size)>0 && (2*c/(kb.size+vb.size))>=0.75; }
        if(like) why=T("片名很像","Similar title");
      }
    }
    if(why) out.push({v, why, strong});
  }
  out.sort((a,b)=>(b.strong?1:0)-(a.strong?1:0));
  return out.slice(0,5);
}
function svDupHTML(name, link){
  const list=vidSimilar(zhTW(String(name||"").trim()), String(link||"").trim());
  if(!list.length) return "";
  return `<div class="prodhint" style="display:block;border-color:var(--gold,#c9a84c)">
    <b>⚠ ${T("系統裡已經有 "+list.length+" 支很像的，是同一支嗎？","Found "+list.length+" similar video(s) — is it one of these?")}</b>
    ${list.map(x=>`<div class="row" style="gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap">
      <span class="tag">${esc(x.why)}</span>
      <span style="flex:1;min-width:140px"><b>${esc(vidCode(x.v)||"")}</b> ${esc(zhTW(x.v.rawName||x.v.name||""))}
        <span class="muted" style="font-size:12px">${esc(stageLabel(dispStage(x.v)))}${x.v.editor?" · "+esc(x.v.editor):""}</span></span>
      <button class="btn sm" type="button" onclick="closeModal();openVideoModal('${esc(x.v.id)}',false)">${T("就是這支，打開它","That's it — open")}</button>
    </div>`).join("")}
    <div class="muted" style="font-size:12px;margin-top:6px">${T("確定是全新的，或是同一段毛片剪的另一支，就照常往下填。","If it's genuinely new, or another cut from the same footage, just carry on.")}</div>
  </div>`;
}
function svDupRefresh(){ const el=document.getElementById("sv_dup"); if(el) el.innerHTML=svDupHTML(val("sv_name"), val("sv_link")); }

// ── 影片索引：影片庫每一列都要問「這支的版本有哪些」，沒有索引就是每一列掃一次全表
// （主管視角 4000 支片實測 4.8 秒，剪輯視角只要 0.13 秒 —— 差在那三次全表掃描）。
// decorate() 每次同步都把 STATE.videos 換成新陣列，拿陣列身分當快取鍵就夠；
// 再比一次長度，是因為測試會就地 push（app.js 本身一律整個換掉，不就地改）。
// ⚠️ 要新增／移除影片請整個換掉 STATE.videos，不要就地 push。
let VIDX=null, VIDX_SRC=null, VIDX_N=-1;
function vidxBuild(){
  // 索引要含大流：vid(id) 是全系統的通用反查，月排程、操作紀錄、二創都靠它。
  // STATE.videos 已經把大流抽走了，所以這裡要自己接回來（見 decorate 的說明）。
  const vs=allLibVideos();
  if(VIDX_SRC===vs && VIDX_N===vs.length) return VIDX;
  const byId=new Map(), bySrc=new Map();
  vs.forEach(v=>{ byId.set(v.id, v);
    if(!v.sourceVideoId) return;
    let a=bySrc.get(v.sourceVideoId); if(!a) bySrc.set(v.sourceVideoId, a=[]); a.push(v); });
  VIDX={byId, bySrc}; VIDX_SRC=vs; VIDX_N=vs.length; return VIDX;
}
function vid(id){ return vidxBuild().byId.get(id); }
// ⚠️ 內部用：回傳的是索引裡的共用陣列。呼叫端一律要再 filter 出自己要的那些
// （filter 會產生新陣列），絕對不能拿去就地 sort，否則索引就被改壞了。
function versionsOfSrc(sourceId){ return vidxBuild().bySrc.get(sourceId)||[]; }
function val(id){ const e=document.getElementById(id); return e?e.value:""; }
// 只標出「寵粉／代理招商」；流量型與未分類不顯示（多數都是流量型，不必特別寫）

// ===================================================================
// 畫面路由
// ===================================================================
// （每頁自動說明卡已於 PR #33 移除，改用頂列「新手教學」hover 模式；此處不再保留死程式）
let LAST_RENDER_TAB=null;
// 還在用預設密碼（或從沒自己設過）→ 進系統前一定要先改，改完才能用
function mustSetPw(){
  if(VIEW_AS || isOwner()) return false;
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===realUser());
  if(!u) return false;
  if(u.pwSet===false) return true;      // 管理員剛重設 → 下次登入要自己再設一次
  return !u.pwHash;                     // 還沒轉成雜湊（舊制的 4 碼或預設 0000）→ 全員重設一次
}
function pwGateHTML(){
  return `<div class="card" style="max-width:460px;margin:40px auto;border-color:var(--gold)">
    <b style="font-size:18px">${T("請先設定你自己的密碼","Set your own password first")}</b>
    <div class="muted" style="font-size:13px;margin-top:6px;line-height:1.8">
      ${T("設定一組只有你知道的密碼之後才能開始使用。<br>系統不會保留你的密碼原文，忘記只能請管理員重設。",
          "Pick a password only you know before you start.<br>We never store your password itself — if you forget it, only the admin can reset it.")}</div>
    <label style="margin-top:14px">${T("新密碼（至少 "+PW_MIN+" 碼）","New password (at least "+PW_MIN+" characters)")}</label>
    <input id="pwg1" type="password" autocomplete="new-password" placeholder="${T("輸入新密碼","Enter a new password")}">
    <label style="margin-top:10px">${T("再輸入一次","Enter it again")}</label>
    <input id="pwg2" type="password" autocomplete="new-password" placeholder="${T("再輸入一次","Enter it again")}" onkeydown="if(enterKey(event))savePwGate()">
    <button class="btn" style="width:100%;margin-top:14px;font-size:16px;padding:12px" onclick="savePwGate()">${T("設定密碼並開始使用","Save and start")}</button>
    <div class="muted" style="font-size:12px;margin-top:10px">${T("忘記密碼時，請管理員到「設定 → 成員」幫你重設。","If you forget it, ask the admin to reset it in Settings → Members.")}</div>
  </div>`;
}
async function savePwGate(){
  const a=(val("pwg1")||"").trim(), b=(val("pwg2")||"").trim();
  const err=pwRuleError(a,b); if(err){ toast(err,true); return; }
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===realUser());
  if(await pwCheck(u, a)){ toast(T("不能沿用原本的密碼","You can't reuse your current password"),true); return; }
  // pw:"" ＝ 把明文清掉；之後只留 pwHash
  const body={pwHash: await pwMakeHash(a), pw:"", pwSet:true};
  // 出勤從這一刻開始算。第二次改密碼不會重設，否則等於把之前的出勤洗掉。
  if(!(u&&u.pwAt)) body.pwAt=nowIso();
  const okDone=await write("PUT","/api/users/"+encodeURIComponent(realUser()),body,T("密碼已設定，開始使用吧","Password saved — you're all set"));
  if(okDone){ applyState(LAST_RAW); }
}
function render(){
  if(!STATE) return;
  refreshToday();   // 分頁掛著跨午夜也不會拿到昨天的日期
  const v = document.getElementById("view");
  if(mustSetPw()){ v.classList.remove("anim"); v.innerHTML=pwGateHTML(); LAST_RENDER_TAB="__pw"; return; }
  // 同一頁重繪（新增/編輯/同步）時保留捲動位置，不跳回頂端；切換分頁則回到頂端
  const same=(LAST_RENDER_TAB===CUR_TAB);
  const sy=same?window.scrollY:0;
  const vsOld=v.querySelector(".vidscroll"); const vst=(same&&vsOld)?vsOld.scrollTop:0;
  // 自己會捲動的區塊（待認領清單…）也要記位置。認領一支之後清單重畫，
  // 沒有這段就會跳回那一塊的最上面，下一支要重新捲下去找。
  const keep=same?keepScrollSnapshot(v):{};
  // 正在打字的那一格（同一頁重繪才接回去；換分頁本來就該重來）
  const foc=same?focusSnapshot(v):null;
  const viewAsBanner = VIEW_AS ? `<div class="card" style="border:1px solid var(--accent);background:var(--espresso);color:#F6ECDA;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
    <b>👁 員工視角：${esc(dispName(VIEW_AS))}　<span style="font-weight:400;opacity:.85;font-size:13px">（你是管理員，正在預覽他看到的畫面・唯讀）</span></b>
    <button class="btn sm" style="white-space:nowrap" onclick="exitViewAs()">離開員工視角</button></div>` : "";
  // 兩種狀況要講，而且要一直掛在畫面上（toast 會消失，這種事不能只講一次）：
  //   ① 連不上 —— 你現在做的任何事別人都看不到
  //   ② 連上了但還有東西沒送出去 —— 你看得到、別人看不到
  const banner = !ONLINE
    ? `<div class="card" style="border-color:var(--red)"><b style="color:var(--red)">⚠ ${T("連不上伺服器","Can't reach the server")}</b>
        <div style="font-size:13px;margin-top:4px">${T(
          "你現在做的事（打卡、交辦、回報）只存在這台電腦上，主管跟同事都看不到。先不要關掉這個分頁 —— 網路恢復就會自動補送。一直不行請跟主管說一聲。",
          "Anything you do now (clock-in, tasks, updates) only exists on this computer — nobody else can see it. Don't close this tab; it will send itself once you're back online. Tell your manager if it doesn't clear.")}</div></div>`
    : (PENDING
    ? `<div class="card" style="border-color:var(--gold)"><b style="color:var(--gold-dk)">⏳ ${T("有資料還沒送出去","Some changes haven't been sent yet")}</b>
        <div style="font-size:13px;margin-top:4px">${T(
          "還在送，先不要關掉這個分頁。送完這行字會自己消失。",
          "Still sending — don't close this tab. This message disappears once it's through.")}</div></div>`
    : "");
  // 操作紀錄只有管理員看得到，點進來才去訂閱（其他 21 個人不用白白下載）
  if(CUR_TAB==="log"){ try{ if(window.DB&&window.DB.watchLogs) window.DB.watchLogs(); }catch(e){} }
  // 影片（874 筆）也是按需訂閱：行銷／客服／出貨的每一個分頁，
  // 有影片資料跟沒有影片資料畫出來的東西一模一樣（逐頁比對過），他們是純粹白下載。
  // （人資 v152 移出去了 —— 他有「剪輯成效」要查，真的用得到。）
  // watchVideos 自己有防重，呼叫幾次都只會訂閱一條。
  if(needVideos()){ try{ if(window.DB&&window.DB.watchVideos) window.DB.watchVideos(); }catch(e){} }
  // v196：素材索引 4.8 MB，只有真的打開「找影片」的人才下載，一次連線只下載一次。
  try{ needAssets(); }catch(e){}
  const fn = { chat:viewChat, board:viewBoard, dashboard:viewDashboard, flow:viewFlow, team:viewTeam, output:viewOutput, attend:viewAttend, cal:viewCal, work:viewWork, videos:viewVideos, videosDF:viewVideosDF, assets:viewAssets, settings:viewSettings, log:viewLog, trash:viewTrash, perf:viewPerf, resch:viewResch, }[CUR_TAB] || (()=>"");
  v.classList.toggle("anim", !same);   // 只在「切換分頁」時做進場動畫；同頁資料同步重繪不動畫（避免閃動）
  // 有兩家以上、而且這台裝置還沒選過 → 先讓他選一次，選完就再也不問
  if(brandMulti() && !brandPicked()){
    v.classList.remove("anim"); v.innerHTML = brandPickHTML(); LAST_RENDER_TAB="__brand"; return;
  }
  v.innerHTML = viewAsBanner + banner + fn();
  LAST_RENDER_TAB=CUR_TAB;
  const vsNew=v.querySelector(".vidscroll"); if(vsNew && vst) vsNew.scrollTop=vst;
  keepScrollRestore(v, keep);
  focusRestore(v, foc);
  tdClampScan(v);          // 全員卡片：內容滿出來的才畫下緣漸層
  if(same && sy) requestAnimationFrame(()=>window.scrollTo(0,sy));
}
// 帶 class="keepscroll" 且有 id 的區塊，重繪前後把捲動位置接回去
function keepScrollSnapshot(v){
  const m={};
  try{ (v.querySelectorAll(".keepscroll[id]")||[]).forEach(el=>{ if(el.scrollTop) m[el.id]=el.scrollTop; }); }catch(e){}
  return m;
}
function keepScrollRestore(v, m){
  if(!m) return;
  try{ Object.keys(m).forEach(id=>{ const el=v.querySelector('[id="'+id+'"]'); if(el) el.scrollTop=m[id]; }); }catch(e){}
}
// ── 正在打字的那一格，重繪前後要接回去（v153）──────────────────────
// render() 是把整個 #view 的 innerHTML 重寫一遍，所以正在編輯的那個 <input>
// 會被連根換掉 —— 打到一半的字、游標位置、焦點，全部沒了。
//
// 26 個人共用同一份 Firestore，任何人打卡／完成交辦／存影片都會推一次快照，
// 全公司跟著重繪。實測正式資料的 5502 筆操作紀錄：一般時段每 6.7 分鐘一次，
// **最忙的時段每 29 秒一次**；而打一則工作回報要 20–40 秒。
// 所以「打到一半整段不見」是天天在發生 —— 只是這種事員工只會覺得「怪怪的」，
// 回報不出來，所以一直沒被抓到。（真瀏覽器實測：管理員交辦、剪輯工作回報、
// 客服新增工作，三個都是同事一動作就整段清空。）
//
// 程式裡本來就有這道防護，但只裝在跨午夜的 midnightWatch 上（「正在打字就先不翻」），
// 同步觸發的那條路沒裝。這裡照 keepScroll 那組的做法補上。
// 彈窗不受影響 —— render() 不碰 #modalRoot。
function focusSnapshot(v){
  try{
    const ae=document.activeElement;
    if(!ae || !ae.id || !v.contains || !v.contains(ae)) return null;
    if(!/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName||"")) return null;
    const o={id:ae.id, value:ae.value, checked:!!ae.checked};
    // 游標位置只有文字類欄位讀得到（date、checkbox 讀 selectionStart 會丟例外）
    try{ o.s=ae.selectionStart; o.e=ae.selectionEnd; }catch(err){}
    return o;
  }catch(e){ return null; }
}
function focusRestore(v, f){
  if(!f) return;
  try{
    const el=v.querySelector('[id="'+f.id+'"]');   // 跟 keepScrollRestore 同一種找法
    if(!el) return;
    // ⚠️ 手上正在編輯的內容永遠贏過重繪出來的值 —— 那是他還沒送出的東西，
    //    重繪只是「別人做了別的事」，沒有理由蓋掉他打到一半的字。
    if(typeof f.value==="string" && el.value!==f.value) el.value=f.value;
    if(el.type==="checkbox"||el.type==="radio") el.checked=f.checked;
    // preventScroll：focus() 預設會把畫面捲到該元素，那會跟下面接捲動位置的那段打架
    try{ el.focus({preventScroll:true}); }catch(err){ try{ el.focus(); }catch(e2){} }
    if(f.s!=null && el.setSelectionRange){ try{ el.setSelectionRange(f.s, f.e); }catch(err){} }
  }catch(e){}
}

// ===================================================================
// 月排程（＋ 舊片重覆上架）
// ===================================================================
let CAL_YM = null;
let SHIFT_DATE = yesterday;   // 管理員「每日匯報」預設看昨天的工作進度
function shiftDateMove(n){ const d=new Date(SHIFT_DATE+"T00:00:00"); d.setDate(d.getDate()+n);
  const nd=new Date(d.getTime()+288e5).toISOString().slice(0,10); if(nd>today) return; SHIFT_DATE=nd; render(); }
function shiftDateSet(v){ if(v){ SHIFT_DATE=(v>today?today:v); render(); } }
// 台灣社群媒體月曆（月排程 hub 的「社群媒體」平台內容）
function calTWBody(){
  if(!CAL_YM){ const t=new Date(); CAL_YM=[t.getFullYear(), t.getMonth()]; }
  const [y,m] = CAL_YM;
  const first = new Date(y,m,1), startDow=first.getDay(), days=new Date(y,m+1,0).getDate();
  const d10=new Date(today+"T00:00:00"); d10.setDate(d10.getDate()+10); const d10s=d10.toISOString().slice(0,10);
  // 剪輯視角：標出「這天有排到我剪的片」的日子（金色 ✦），一眼看到自己的死線
  const me=currentUser(), isEd=currentRole()==="editor";
  const dayIsMine=(ds)=> isEd && dayVideoList(ds).some(it=>{ const v0=vid(it.videoId); return v0 && (v0.editor===me||v0.claimedBy===me||v0.assignedTo===me); });
  let cells = "";
  for(let i=0;i<startDow;i++) cells += `<div class="day out"></div>`;
  for(let d=1;d<=days;d++){
    const ds = `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
    const isToday = ds===today;
    const tmk = isToday?`<span class="todaymk">${T("今天","Today")}</span>`:"";
    const within10 = ds>=today && ds<=d10s;
    const b = dayBreakdown(ds);
    const filled = b.full;
    const empty = (b.total||0)===0;                 // 一支都還沒排
    const cls = filled ? "filled" : (empty ? "empty" : (within10 ? "bad urgent" : "blank"));
    // v187：有來不及的片就把整格描一圈色邊 —— 角標一個小數字太容易被略過
    const dw = calDayWarn(ds);
    cells += `<div class="day ${cls} ${isToday?'today':''}${dw.n?(" haswarn"+(dw.late?" late":"")):""}" onclick="openDay('${ds}')">
      ${tmk}<div class="dnum">${d}</div>
      <div class="big">${b.total||"·"}<span style="font-size:14px;color:var(--muted);font-weight:600">${b.target?("/"+b.target):""}</span></div>
      ${filled?`<div class="pmk" style="color:var(--green)">${T("已排滿","Full")}</div>`:(empty?`<div class="pmk" style="color:${within10?'#F0A89E':'#C9BFB4'}">${T("未排","None")}${within10?T('（近期）',' (soon)'):''}</div>`:`<div class="pmk" style="color:var(--red)">${T("缺","Need ")}${b.short}</div>`)}
      ${dayIsMine(ds)?`<span class="mymk" title="${T("這天有你剪的片","You have work this day")}">✦</span>`:''}
      ${/* v185（老闆指定）：來不及的那幾天，在月曆上就要看得到 ——
            點進去才知道等於沒提醒。數字＝這天有幾支還沒好。 */''}
      ${dw.n?`<span class="calwarn${dw.late?" late":""}" title="${esc(dw.tip)}">⚠ ${dw.n}</span>`:""}
    </div>`;
  }
  return `
  <div class="card">
    <div class="calhead">
      <button class="calnav" onclick="calMove(-1)" title="${T("上月","Previous month")}">‹</button>
      <div class="calmonth">${currentRole()==="intl"?`${MONTHS_EN[m]} ${y}`:`${y} <span>年</span> ${m+1} <span>月</span>`}</div>
      <button class="calnav" onclick="calMove(1)" title="${T("下月","Next month")}">›</button>
    </div>
    <div class="cal">
      ${(currentRole()==="intl"?["Sun","Mon","Tue","Wed","Thu","Fri","Sat"]:["日","一","二","三","四","五","六"]).map(x=>`<div class="dow">${x}</div>`).join("")}
      ${cells}
    </div>
    <div class="callegend">
      <span><i class="lg-g"></i>${T("已排滿","Full")}</span>
      <span><i class="lg-r"></i>${T("待補","Behind")}</span>
      <span><i class="lg-b"></i>${T("未排","None")}</span>
      <span><i class="lg-t"></i>${T("今天","Today")}</span>
      ${isEd?`<span style="color:var(--accent)">✦ ${T("有你剪的片","Your work")}</span>`:''}
    </div>
  </div>`;
}
function calMove(n){ let [y,m]=CAL_YM; m+=n; if(m<0){m=11;y--;} if(m>11){m=0;y++;} CAL_YM=[y,m]; render(); }
// ── 月排程「清單」檢視（v172，老闆指定；v225 加編號／原始片名欄）──────
// 月曆一格只放得下一個數字，看得到「這天排了幾支」，看不到「排了哪幾支」。
// 想核對整個月排了什麼，只能一天一天點開 —— 三十天就是三十次。
// 清單模式把整個月攤成一張表：日期／幾點／編號與原始片名／影片貼文文案，
// 由上往下一路看完。
//
// 兩條規矩：
//   ① **只能看**。要改還是照舊 —— 點日期，開那天的視窗，一次改一天。
//      （所以每一列的日期都是可以點的，點下去就是原本那個視窗。）
//   ② v172 原本「不印編號」，v225 老闆改口：貼文文案跟原始片名常常不一樣，
//      要能對得回系統裡的那一筆，所以拆成兩欄 —— 左邊編號／原始片名，
//      右邊才是貼文文案（沒填才退回原始片名）。
let CAL_MODE="grid";                     // grid＝月曆｜list＝清單
// v231（老闆指定）：「我只切換到這一頁『清單』頁，就要自動跳到今天的日期」。
// 清單不像月曆有月份格子可以一眼看出「現在是哪個月」，之前看到哪個月、切模式
// 照樣停在那個月，容易忘記自己在看的不是這個月。切進清單一律跳回今天所在的
// 那個月，再把畫面捲到今天那一列（cl-today 那個 class 本來就有，直接拿來當錨點）。
function calSetMode(m){
  CAL_MODE=(m==="list")?"list":"grid";
  if(CAL_MODE==="list") calJumpToday();
  render();
  if(CAL_MODE==="list") calScrollToday();
}
// 跳到今天所在的月份 —— 依目前選的平台，各自的月份狀態各存各的（見 calListFor）。
function calJumpToday(){
  const [y,mo]=today.split("-").map(Number), ym=[y, mo-1];
  if(CAL_PLAT==="en"||CAL_PLAT==="th") INTL_CAL_YM=ym;
  else if(CAL_PLAT==="shopee"||CAL_PLAT==="ms"){ if(!CH_CAL[CAL_PLAT]) CH_CAL[CAL_PLAT]={}; CH_CAL[CAL_PLAT].ym=ym; }
  else CAL_YM=ym;
}
function calScrollToday(){
  const row=document.querySelector(".callist tr.cl-today");
  if(row && row.scrollIntoView) row.scrollIntoView({block:"center"});
}
function calModeTabs(){
  const b=(k,label)=>`<button class="vtab ${CAL_MODE===k?'on':''}" onclick="calSetMode('${k}')"><span>${label}</span></button>`;
  return `<div class="vtabs" style="margin:0 0 12px">${b("grid",T("月曆","Calendar"))}${b("list",T("清單","List"))}</div>`;
}
// 版本殼的名字：自己沒填貼文文案就用源片的，不要印成「(未命名)」
function calRowName(v){
  if(!v) return T("(未命名)","(untitled)");
  const own=stripHash(zhTW(v.name||v.rawName||""));
  if(own) return own;
  const s=srcOf(v); return (s?vidName(s):"") || T("(未命名)","(untitled)");
}
// 左欄：編號／原始片名（v225，老闆指定）。跟 calRowName 分開算 —— 那個抓的是
// 「貼文文案，沒填退回原始片名」；這個要的是「原始片名本身」，兩者常常不一樣，
// 混在一起就對不回系統裡的那一筆。版本殼自己沒填原始片名時，比照 calRowName 退回源片。
// v238（老闆指定）：「(podcast)」這種標籤太長，換成麥克風圖示＋紅色方塊，
// 不要再印出括號跟英文字——只動這一欄（原始片名），因為老闆截圖裡太長的
// 正是這一段；半形全形括號、大小寫都要認得出來，畢竟是剪輯自己手動打的。
// v239（老闆指定）：「在編輯影片內容的時候在下面的關鍵字可以有一個Podcast的
// 選項，只要有打勾的都可以出現這個圖案不用另外在檔案名稱輸入這個字」——
// 勾了「Podcast」標籤（見 videoTags()）也要冒出同一顆圖示，不必再手動把
// 「(podcast)」打進片名裡；但舊片名裡還留著這段文字的，照舊認得出來、照樣拿掉
// （兩條路徑都留著，才不會讓已經打好的舊片名一夕之間看起來「沒轍到」）。
const PODCAST_TAG=/[（(]\s*podcast\s*[）)]\s*/i;
function calRowRaw(v){
  if(!v) return "";
  let raw=stripHash(zhTW(v.rawName||""));
  if(!raw){ const s=srcOf(v); raw=s?stripHash(zhTW(s.rawName||s.name||"")):""; }
  raw=raw||T("(未命名)","(untitled)");
  const hasPodcast=PODCAST_TAG.test(raw) || (v.tags||[]).includes("Podcast");
  if(PODCAST_TAG.test(raw)) raw=raw.replace(PODCAST_TAG,"");
  const badge=hasPodcast?'<span class="cl-podcast" title="Podcast">🎙</span>':"";
  const code=esc(v.code||"");
  return `${code?`<span class="cl-code">${code}</span>`:""}<span class="cl-rawt">${badge}${esc(raw)}</span>`;
}
const calTimeSort=(a,b)=>String(a.time||"99:99").localeCompare(String(b.time||"99:99"));
// 台灣社群那一條：排程格（含大流二創）＋預排上片日落在這天的片
function calRowsTW(ds){
  return dayVideoList(ds).map(it=>{
    const v=vid(it.videoId), re=it.slot&&it.slot.reused;
    return {time:(re?(it.slot.time||""):(v&&v.publishTime)||""), name:calRowName(v),
            open:v?vidOpenFn(v):"", v:v||null};
  }).sort(calTimeSort);
}
// 海外／蝦皮／馬來那三條：lineDayList 回的是影片本身
function calRowsLine(list){
  return (list||[]).map(v=>({time:v.publishTime||"", name:calRowName(v), open:"", v:v||null})).sort(calTimeSort);
}
function calListBody(cfg){
  const {ym, move, dayOpen, rows, head, printLabel} = cfg;
  const [y,m]=ym, days=new Date(y,m+1,0).getDate();
  let total=0, body="";
  for(let d=1;d<=days;d++){
    const ds=`${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
    const list=rows(ds); total+=list.length;
    const wd=WD_LABEL[new Date(ds+"T00:00:00").getDay()];
    const isToday=ds===today;
    // 日期那一格：整格可以點，點下去就是原本改排程的視窗（清單本身只能看）
    const dcell=`<span class="cl-dt"><a href="javascript:void(0)" onclick="${dayOpen(ds)}" style="font-weight:700"
        title="${T("點日期改這天的排程","Click the date to edit this day")}">${m+1}/${d}</a><span class="muted" style="font-size:11px">（${wd}）</span></span>${isToday?`<span class="pill wa" style="font-size:10px">${T("今天","Today")}</span>`:""}`;
    if(!list.length){
      body+=`<tr class="${isToday?'cl-today':''}"><td class="cl-when">${dcell}</td>
        <td class="muted" colspan="2" style="font-style:italic">${T("（這天還沒排）","(nothing scheduled)")}</td></tr>`;
      continue;
    }
    list.forEach((r,i)=>{
      // v187（老闆指定）：「這個還沒審或是還沒剪好，沒有商品連結，要明顯，
      // 一看就知道」。原本只在片名後面掛一顆小藥丸 —— 一個月 98 列滑下來，
      // 那顆藥丸跟其他字長得一樣重，等於沒有。改成**整列**標出來：
      // 左邊一條粗色帶＋整列淡底色，掃過去就看得到是哪幾列有問題。
      const w=r.v?calWarn(r.v):null;
      const miss=r.v?(prodMissing(r.v)?"prod":""):"";
      const rowCls=[isToday?"cl-today":"",
        w?("cl-warn"+(w.late?" late":"")):(miss?"cl-warn miss":"")].filter(Boolean).join(" ");
      body+=`<tr class="${rowCls}">
        ${/* v194（老闆指定）：「日期跟時間不需要佔到兩個格子，他在同一個就可以了，
              然後時間數字可以小一點，空間要留給文字」。兩欄併一欄、時間縮成小字排在
              日期底下 —— 省下來的寬度全部給片名，手機上一行才裝得下比較多字。 */''}
        <td class="cl-when">${i===0?dcell:""}<span class="cl-tm">${esc(r.time)||'—'}</span></td>
        ${/* v225（老闆指定）：貼文文案跟原始片名常常不一樣，要能對回系統裡的那一筆 ——
              拆一欄出來印編號＋原始片名，跟右邊的貼文文案分開看。 */''}
        ${/* v234（老闆指定）：手機上要看得出這一行是「原名」還是「貼文」——
              桌機有表頭撐著不會搞混，手機把表頭藏了（見下面 media query），
              少了表頭就得自己標。.cl-lbl 平常（桌機／列印）藏起來，只在手機
              那段 media query 裡冒出來。 */''}
        <td class="cl-raw"><span class="cl-lbl">${T("原名：","Raw: ")}</span>${calRowRaw(r.v)}</td>
        ${/* v184（老闆指定）：「如果沒有，在月排程或影片庫，都要有小提醒，讓人看到去補」。
              影片庫本來就有這顆燈（missingPill），清單檢視漏了 —— 補上同一顆，
              不是另做一個，兩份標準遲早會不一樣。 */''}
        ${/* v193（老闆指定）：「在手機版面，名字留一排就好了，要畫面精簡然後讓我看得到
              還沒剪好，還沒有審查或者是缺影片這些才是重點」。
              片名包一層 .cl-t，手機上才切得成一行（超過就 …）；警示標籤自己一行。
              沒問題的那些變成一列一行，101 支滑起來才看得完。 */''}
        <td><span class="cl-lbl">${T("貼文：","Post: ")}</span><span class="cl-t">${r.open?`<a href="javascript:void(0)" onclick="${r.open}">${esc(r.name)}</a>`:esc(r.name)}</span>${
          /* v231（老闆指定）：清單裡的片名旁邊也要有「改時間」——本來只有影片庫的
             鎖住列有這顆鍵，這裡的每一列都對應著一支真的影片，同一個 openQuickSchedule
             搬過來就能用，不用另外寫一套（它本來就不挑「有沒有被指派鎖住」）。 */
          r.v?`<button class="btn sm sec noprint" style="margin-left:6px;padding:1px 8px;font-size:11px" onclick="event.stopPropagation();openQuickSchedule('${esc(jsEsc(r.v.id))}')">${T("改時間","Change time")}</button>`:""
        }${r.v?calWarnPill(r.v):""}${r.v?missingPill(r.v):""}${r.v?reviewStatusPill(r.v):""}</td></tr>`;
    });
  }
  // v227（老闆指定）：「匯出表格格式，用 A4 格式列印，一次一個月份」。
  // 不做另一套匯出檔案——清單本來就是攤成一張表，印表機／存 PDF 本來就是瀏覽器
  // 內建功能，缺的只是「印出來要長得像一張表」。做法：
  //   ① 整張卡包一層 print-target，@media print 只留它可見（其他一律隱藏），
  //      不用去追殺 header／nav／登入畫面／彈窗這些跟清單無關的東西。
  //   ② 卡片裡再分兩種：.noprint（按鈕、上下月箭頭、下拉選單、「只能看」提示——
  //      紙本上按不動、選不了，印出來只是佔位置）平常看得到、印的時候藏起來；
  //      .printonly（帳號／平台這行字）平常藏起來、印的時候才冒出來，因為那些
  //      資訊平常是靠螢幕上的下拉選單傳達的，下拉選單一藏，紙上就沒人知道印的
  //      是哪個帳號。
  //   ③ 一次一個月：本來就是這樣——清單本來就只顯示 ym 這一個月，跟印表機沒關係。
  return `<div class="card print-target">
    <div class="row noprint" style="justify-content:flex-end;margin-bottom:6px">
      <button class="btn sm sec" onclick="window.print()">🖨 ${T("列印本月（A4）","Print this month (A4)")}</button>
    </div>
    ${printLabel?`<div class="printonly" style="font-weight:700;margin-bottom:4px">${esc(printLabel)}</div>`:""}
    <div class="noprint">${head||""}</div>
    <div class="calhead">
      <button class="calnav noprint" onclick="${move(-1)}" title="${T("上月","Previous month")}">‹</button>
      <div class="calmonth">${currentRole()==="intl"?`${MONTHS_EN[m]} ${y}`:`${y} <span>年</span> ${m+1} <span>月</span>`}</div>
      <button class="calnav noprint" onclick="${move(1)}" title="${T("下月","Next month")}">›</button>
    </div>
    <div class="muted noprint" style="font-size:12px;margin:2px 0 8px">${T("整個月共 ","This month: ")}<b>${total}</b>${T(" 支。只能看 —— 要改排程請點左邊的日期。"," scheduled. View only — click a date on the left to edit that day.")}</div>
    <div style="overflow-x:auto">
      <table class="vtable callist"><colgroup><col class="cl-cw"><col class="cl-rw"><col class="cl-cap"></colgroup>
        <thead><tr><th>${T("日期・時間","Date · time")}</th><th>${T("編號／原始片名","ID / raw title")}</th><th>${T("影片貼文文案（不填則同原始片名）","Post caption (defaults to raw title)")}</th></tr></thead>
        <tbody>${body}</tbody></table>
    </div>
  </div>`;
}
// 各平台各自的清單體：狀態初始化跟月曆那邊一模一樣，不然換模式會炸在 null 上
function calListFor(plat){
  if(plat==="en"||plat==="th"){
    const loc=INTL_LOCALES.includes(plat)?plat:"en";
    INTL_LOC=loc;
    const accts=intlAccountsFor(loc).map(a=>a.name);
    if(!INTL_ACCT || !accts.includes(INTL_ACCT)) INTL_ACCT=accts[0]||"";
    if(!INTL_CAL_YM){ const t=new Date(); INTL_CAL_YM=[t.getFullYear(), t.getMonth()]; }
    if(!accts.length) return `<div class="card"><p class="muted" style="padding:18px 4px">${T("這個語言還沒有 TikTok 帳號。","No TikTok accounts for this language yet.")}</p></div>`;
    const acc=intlCurAcct();
    return calListBody({ ym:INTL_CAL_YM, move:(n)=>`calMoveIntl(${n})`, dayOpen:(ds)=>`openDayIntl('${ds}')`,
      rows:(ds)=>calRowsLine(intlDayList(ds,acc)),
      printLabel:`${loc==="en"?T("英文","English"):T("泰文","Thai")} · ${acc}`,
      head:`<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px"><b>${T("帳號","Account")}</b>
        <select onchange="intlSetAcct(this.value)" style="font-size:13px;padding:6px 10px">${accts.map(a=>`<option ${a===acc?'selected':''}>${esc(a)}</option>`).join("")}</select></div>` });
  }
  if(plat==="shopee"||plat==="ms"){
    const accts=chAccounts(plat), st=CH_CAL[plat];
    if(!st.ym){ const t=new Date(); st.ym=[t.getFullYear(), t.getMonth()]; }
    if(!accts.length) return `<div class="card"><p class="muted" style="padding:18px 4px">${T("還沒有這個平台的帳號。","No accounts for this platform yet.")}</p></div>`;
    const acc=chCurAcct(plat);
    return calListBody({ ym:st.ym, move:(n)=>`calMoveCh('${plat}',${n})`, dayOpen:(ds)=>`openDayCh('${plat}','${ds}')`,
      rows:(ds)=>calRowsLine(chDayList(plat,ds,acc)),
      printLabel:`${plat==="shopee"?T("蝦皮","Shopee"):T("馬來西亞","Malaysia")} · ${acc}`,
      head:`<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px"><b>${T("帳號","Account")}</b>
        <select onchange="chSetAcct('${plat}',this.value)" style="font-size:13px;padding:6px 10px">${accts.map(a=>`<option ${a===acc?'selected':''}>${esc(a)}</option>`).join("")}</select></div>` });
  }
  if(!CAL_YM){ const t=new Date(); CAL_YM=[t.getFullYear(), t.getMonth()]; }
  return calListBody({ ym:CAL_YM, move:(n)=>`calMove(${n})`, dayOpen:(ds)=>`openDay('${ds}')`, rows:calRowsTW,
    printLabel:T("中文社群媒體","Chinese social media") });
}
// ---- 月排程合一：一個分頁、下面選平台（社群媒體／海外 TikTok／蝦皮／馬來）----
// CAL_PLAT_FOR＝這個預設是為哪個職位套的。職位沒變就不再套，使用者選了什麼就是什麼。
let CAL_PLAT="tw", CAL_PLAT_FOR=null;
// 使用者自己選了就記下「這個職位的預設已經套過了」，之後不再蓋掉他的選擇
function calSetPlat(p){ CAL_PLAT=p; CAL_PLAT_FOR=currentRole(); render(); }
function viewCal(){
  // 依分區：台灣看 中文／蝦皮，海外看 英文。
  // 順序按區分組，這樣自動落點（plats[0]）對兩邊都是最常用的那一個。
  // v250（老闆指定）：「月排程 泰國馬來西亞可以拿掉」——只拿掉這裡平台選單的
  // 「馬來西亞」「泰文」這兩個選項，不動其他功能（影片庫、審核、成效都不碰）。
  // 既有的泰文／馬來西亞影片資料照舊留著，只是月排程這個切換器選不到了；
  // 下面「選了的平台不在清單裡就退回第一個」那條防呆本來就有，不用額外處理。
  const allPlats=[["tw",T("中文","Chinese")],["shopee",T("蝦皮","Shopee")],
                  ["sunny","Boss Sunny"],
                  ["en",T("英文","English")]];
  const plats=allPlats.filter(([k])=> seesZone(zoneOfPlat(k)));
  // 預設落在哪個平台依「職位」給，海外落在英文。
  // ⚠️ 每個職位只套一次：寫成「每次重繪都套」的話，使用者切到別的平台會被彈回來；
  //    寫成「全域只套一次」的話，換人登入就套不到了（同一個分頁換帳號）。
  // ⚠️ 以前是靠「這個人看得到哪些平台」推出來的 —— v142 之後人人都看得到全部，
  //    那個推法就失效了（海外會落在中文）。預設跟權限是兩件事。
  { const r=currentRole();
    if(CAL_PLAT_FOR!==r){ CAL_PLAT_FOR=r; CAL_PLAT=(r==="intl")?"en":"tw"; } }
  if(!plats.some(([k])=>k===CAL_PLAT)) CAL_PLAT=(plats[0]||allPlats[0])[0];
  const sel=`<div class="row" style="gap:8px;align-items:center;margin-bottom:14px">
    <label style="margin:0">${T("平台","Platform")}</label>
    <select onchange="calSetPlat(this.value)" style="width:auto;min-width:170px">
      ${plats.map(([k,l])=>`<option value="${k}" ${CAL_PLAT===k?'selected':''}>${esc(l)}</option>`).join("")}
    </select></div>`;
  const body= CAL_MODE==="list" ? calListFor(CAL_PLAT)
    : (CAL_PLAT==="en"||CAL_PLAT==="th") ? calIntlBody(CAL_PLAT)
    : (CAL_PLAT==="shopee"||CAL_PLAT==="ms") ? calChBody(CAL_PLAT) : calTWBody();
  return `<h2>${T("月排程","Schedule")}</h2>${sel}${calModeTabs()}${body}`;
}

function openDay(ds){
  // 依上片時間排序（早→晚）；沒時間的排最後
  const odTime = it => ((it.slot&&it.slot.reused)?(it.slot.time||""):(vid(it.videoId)?.publishTime||"")) || "99:99";
  const list = dayVideoList(ds).slice().sort((a,b)=> odTime(a).localeCompare(odTime(b)));
  const rows = list.map((it)=>{
    const v = vid(it.videoId);
    const reused = it.slot && it.slot.reused;
    const ed = reused ? (it.slot.by||"") : (v?.editor||"");
    const upLink = reused ? (it.slot.publishedLink||"") : (v?.publishedLink||v?.socialLink||"");
    const drive = reused ? (it.slot.driveFolder||v?.driveFolder||"") : (v?.driveFolder||"");
    // 同一支片同一天可能有兩格（原片＋二創），所以要指名是第幾格，不然永遠動到第一格
  const si = (it.slotIdx==null?-1:it.slotIdx);
  const onChg = reused ? `moveReuse('${it.videoId}','${ds}',this.value,${si})` : `rescheduleVid('${it.videoId}',this.value,'${ds}')`;
    const tm = reused ? (it.slot.time||"") : (v?.publishTime||"");
    // 剪輯・時間・連結併成標題下方一行小字（省空間、避免欄位被擠到逐字換行）
    const sub=[ ed?`${T("剪輯","Editor")} ${esc(ed)}${reused?T('（重播）',' (rerun)'):''}`:'', tm?esc(tm):'',
      upLink?`<a href="${esc(upLink)}" target="_blank">${T("上傳","Upload")}</a>`:'', drive?`<a href="${esc(drive)}" target="_blank">${T("存檔","File")}</a>`:'' ].filter(Boolean).join(' ・ ');
    // v185（老闆指定）：「這些片名，不要出現『編號』」。編號是系統流水號，
    // 每一列開頭都長得差不多，會把真正要看的片名擠掉 —— 月排程的清單檢視
    // v173 就拿掉了，這裡（當日影片、排一支影片到這天）當時漏掉。
    // 搜尋照樣打得到編號（那是比對資料，不是顯示）。
    // v256（老闆指定）：「文字太長了，留20個字就好」——貼文文案常常是一整段，
    // 整句印在這張「當日影片」清單裡會把一列撐成十幾行。只在這裡（顯示用）截斷，
    // vidName() 本身不動（搜尋、編輯視窗、其他清單都還是讀全文），滑鼠移上去
    // 用 title 屬性看得到完整內容。
    const titleFull=v?vidName(v):(it.videoId||"");
    const titleTxt=esc(titleFull.length>20?titleFull.slice(0,20)+"…":titleFull);
    return `<tr>
      <td data-label="${T("影片","Video")}"><a href="javascript:void(0)" onclick="${vidOpenFn(v||{id:it.videoId})}" title="${esc(titleFull)}">${titleTxt}</a>${v?calWarnPill(v):""}${v?missingPill(v):""}${v?reviewStatusPill(v):""}${v?typeTagOf(v):""}${reused?` <span class="tag" style="background:var(--chip);color:var(--gold-dk)">${T("重播","Rerun")}</span>`:''}${reused?dfVerPill(it.slot):''}
        <div class="muted" style="font-size:12px;margin-top:3px">${sub||'—'}</div></td>
      <td data-label="${T("改上片日","Move to")}"><input type="date" value="${ds}" style="font-size:12px;padding:4px;min-width:128px" onchange="${onChg}"></td>
      <td data-label="${T("操作","Action")}"><button class="btn sec sm" style="white-space:nowrap" onclick="${reused?`unscheduleReuse('${it.videoId}','${ds}',${si})`:`unscheduleVid('${it.videoId}','${ds}')`}" title="${T("只把這支移出這天的排程，影片本身不會刪除","Removes from this day only — the video stays")}">${T("移出排程","Unschedule")}</button></td>
    </tr>`;
  }).join("");
  // 排一支影片到這天：所有影片都能選（排程與剪輯是兩條獨立的線）；當天已排過的不再出現
  const dayCount = list.length; const autoTime = PUB_TIMES[dayCount] || PUB_TIMES[PUB_TIMES.length-1];
  // 時間欄給彈性寬、按鈕不縮 —— 原本兩者都沒設 flex，窄螢幕上 time input 會撐爆把按鈕壓過去
  const timeField = `<div style="flex:1 1 130px;min-width:0"><label style="margin:0 0 2px">${T("上片時間","Time")}</label>
    ${/* v177：跟編輯視窗同一套 —— 只選整點 */''}
    <select id="od_time" style="width:100%">${hourOptions(autoTime)}</select></div>`;
  OD_DS=ds;
  const picker = `<div class="card" style="border-color:var(--accent)"><b>${T("排一支影片到這天","Schedule a video on this day")}</b>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center">
      <input id="od_q" placeholder="${T("搜尋編號／片名","Search code / title")}" value="${esc(OD_Q)}" oninput="OD_Q=this.value;odFilter()" style="flex:1;min-width:140px">
      <label style="display:inline-flex;align-items:center;gap:5px;margin:0;font-size:12px;white-space:nowrap"
        title="${T("已經排在今天或之後的不列出來；舊片可以重播，所以照樣看得到","Hides videos already placed on today or later; old videos stay — they can be rerun")}">
        <input type="checkbox" id="od_uns" ${OD_UNSCHED?"checked":""} onchange="OD_UNSCHED=this.checked;odFilter()" style="width:auto;margin:0">
        ${T("只看還沒排的","Unscheduled only")}</label>
    </div>
    <div id="od_cats">${odCatTabs(ds)}</div>
    <div id="od_list" style="margin-top:8px">${odSelectHTML(ds)}</div>
    <div class="row" style="gap:8px;margin-top:8px;align-items:flex-end;flex-wrap:nowrap">
      ${timeField}
      <button class="btn" id="od_add" style="flex:0 0 auto;min-height:44px;white-space:nowrap" onclick="odAdd('${ds}')">${T("排入","Add")}</button>
    </div>
    <div id="od_hint" class="muted" style="font-size:12px;margin-top:6px"></div>
    <div id="od_ver" style="display:none">
      <label style="margin:8px 0 2px">${T("要排哪一版","Which version")}</label>
      <select id="od_verSel"></select>
      <div class="muted" style="font-size:12px;margin-top:4px">${T(
        "二創沿用原片的名字，所以排進來會長得一樣 —— 選了版本之後，月排程上會標一個數字分辨。",
        "Remakes reuse the original's name; picking a version tags it with a number on the schedule.")}</div>
    </div>
    <div id="od_reuse" style="display:none">
      <label style="margin:8px 0 2px">${T("存檔位置（雲端備份・自動帶入，同一支都一樣）","File location (auto-filled)")}</label>
      <input id="od_drive" placeholder="${T("這支影片的雲端備份連結","Cloud backup link")}">
      <label style="margin:8px 0 2px">${T("上傳連結（這次發佈的社群網址・每次可能不同，手動貼上）","Upload URL (this rerun's post — paste manually)")}</label>
      <input id="od_link" placeholder="${T("貼上這次重播要發佈的連結（可先排、之後再補）","Paste the post URL (can add later)")}">
    </div>
  </div>`;
  const b = dayBreakdown(ds);
  const summary = `<div class="row" style="gap:8px;margin-bottom:8px">`+
    `<span class="pill ${b.full?'ok':'em'}">${T("已排","Scheduled")} ${b.total}/${b.target}${b.full?'':T(`（還缺 ${b.short}）`,` (need ${b.short})`)}</span></div>`;
  showModal(`${ds}（${currentRole()==="intl"?["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(ds+"T00:00:00").getDay()]:weekdayZh(ds)}）`, `
    <div class="card"><b>${T("當日影片","Videos this day")}</b>
      ${summary}
      <table class="responsive daytbl"><thead><tr><th>${T("影片（剪輯・時間・連結）","Video (editor · time · links)")}</th><th>${T("改上片日","Move to")}</th><th>${T("操作","Action")}</th></tr></thead>
      <tbody>${rows||`<tr><td class="muted">${T("當日尚無影片","Nothing scheduled")}</td></tr>`}</tbody></table>
    </div>
    ${picker}`, null);
  odPickVid();   // 帶出第一支的說明與（舊片才有的）重播欄位
}
// ── 月曆某天的「排一支影片」選單 ──────────────────────────────
// 所有影片都能選：排日期的人跟剪片的人可以分頭做，不必等剪完才排得進去。
let OD_DRIVE={}, OD_Q="", OD_UNSCHED=false, OD_CAT="all", OD_DS="";
// 三類（互斥、涵蓋全部）：舊片＝播過了、已剪好的新片＝剪完但還沒到上片日、還沒剪好的毛片＝待處理／剪輯中
function odCat(v){ return vidIsOld(v) ? "old" : (isPublished(v) ? "done" : "raw"); }
const OD_CATS=[["all","全部","All"],["raw","還沒剪好的毛片","Raw · not cut"],
               ["done","已剪好的新片","New · cut"],["old","舊片","Old"]];
// 分類鈕之前的共同底：排除當天已排過的，再套「只看還沒排的」
function odBase(ds){
  const used=new Set(dayVideoList(ds).map(it=>it.videoId));
  // 大流的片也排得進來（成果面共用同一份月排程）；版本殼走各自的月曆
  let list=allLibVideos().filter(v=>isSourceVid(v) && !used.has(v.id));
  // 「只看還沒排的」＝濾掉已經排在今天或之後的；舊片的排程日在過去，重播不受影響
  if(OD_UNSCHED) list=list.filter(v=>!(v.scheduledDate && String(v.scheduledDate).slice(0,10)>=today));
  return list;
}
function odCandidates(ds){
  const q=String(OD_Q||"").toLowerCase().trim();
  let list=odBase(ds);
  if(OD_CAT!=="all") list=list.filter(v=>odCat(v)===OD_CAT);
  if(q) list=list.filter(v=>qMatch([v.name,v.rawName,v.finalTitle,v.code,v.editor].join("  "), q));
  // 還沒播過的排前面（那是這次要排的主角），舊片墊後；同群依編號
  return list.sort((a,b)=> (vidIsOld(a)?1:0)-(vidIsOld(b)?1:0)
    || String(vidCode(a)).localeCompare(String(vidCode(b))));
}
// 分類快選：沿用影片庫那排分頁籤的樣式與講法
function odCatTabs(ds){
  const base=odBase(ds), n={all:base.length, old:0, done:0, raw:0};
  base.forEach(v=>{ n[odCat(v)]++; });
  return `<div class="vtabs" style="margin-top:8px">${OD_CATS.map(([k,zh,en])=>
    `<button class="vtab ${OD_CAT===k?'on':''}" onclick="odSetCat('${k}')"><span>${T(zh,en)}</span> <span class="vtab-n">${n[k]}</span></button>`
  ).join("")}</div>`;
}
function odSetCat(k){ OD_CAT=OD_CATS.some(c=>c[0]===k)?k:"all"; odFilter(); }
function odSelectHTML(ds){
  const list=odCandidates(ds);
  // 存檔位置（雲端備份）＝這支影片本來的存檔，重播都一樣 → 切換影片時自動帶入
  OD_DRIVE={}; list.forEach(v=>{ OD_DRIVE[v.id]=v.driveFolder||""; });
  if(!list.length) return `<p class="muted" style="margin:0;font-size:13px">${T("沒有符合的影片。","No matching videos.")}</p>`;
  return `<label style="margin:0 0 2px">${T("選一支影片","Pick a video")}${paren(list.length)}</label>
    <select id="od_vid" onchange="odPickVid()">${list.map(v=>{
      const tail=vidIsOld(v) ? T("・舊片・已用 "+usageList(v).length+" 次"," · old · used "+usageList(v).length+"x")
                             : "・"+stageLabel(v.stage);
      return `<option value="${v.id}">${esc(vidName(v))}${esc(tail)}</option>`; }).join("")}</select>`;
}
function odFilter(){
  const c=document.getElementById("od_cats"); if(c) c.innerHTML=odCatTabs(OD_DS);   // 數字會跟著「只看還沒排的」變
  const e=document.getElementById("od_list"); if(e) e.innerHTML=odSelectHTML(OD_DS);
  odPickVid();
}
// 換一支影片時：帶出存檔位置、切換重播專用欄位、把「按下去會發生什麼」寫清楚
function odPickVid(){
  const id=val("od_vid"), v=vid(id), old=!!v && vidIsOld(v);
  // 版本選單只在「大流的片、而且真的做過二創」時出現 —— 沒做過二創就只有原片一個選項，
  // 多一個永遠只能選同一項的下拉只是雜訊
  { const opts=(v&&isDF(v))?dfVerOptions(v):[];
    const box=document.getElementById("od_ver"); const sel=document.getElementById("od_verSel");
    const on=opts.length>1;
    if(box) box.style.display=on?"":"none";
    if(sel && on) sel.innerHTML=opts.map(([n,l])=>`<option value="${n}">${esc(l)}</option>`).join(""); }
  const d=document.getElementById("od_drive"); if(d) d.value=OD_DRIVE[id]||"";
  const box=document.getElementById("od_reuse"); if(box) box.style.display=old?"":"none";
  const btn=document.getElementById("od_add"); if(btn) btn.textContent=old?T("排入重播","Add rerun"):T("排入","Add");
  const hint=document.getElementById("od_hint");
  if(hint) hint.textContent = !v ? ""
    : old ? T("這支已經播過 → 排成「重播」，原本的預排上片日不會被改掉。",
              "Already aired → added as a rerun; its original scheduled date stays.")
          : T("這支還沒播過 → 直接把它的「預排上片日」設成這天（還沒剪完也可以先排）。",
              "Not aired yet → sets its scheduled upload date to this day (fine even if editing is unfinished).");
}
// 排入：舊片＝重播（另存一筆排片紀錄）；其餘＝直接設定它的預排上片日
function odAdd(ds){
  const id=val("od_vid"); if(!id){ toast(T("請先選一支影片","Pick a video first"),true); return; }
  const v=vid(id)||{};
  if(vidIsOld(v)){
    // 大流的二創沿用原片的名字，排進來會長得一樣 —— 帶上版本號才分得出是哪一版
    const ver=(isDF(v) && document.getElementById("od_verSel")) ? (+val("od_verSel")||1) : 1;
    write("POST",`/api/videos/${id}/reuse`,{date:ds,time:val("od_time"),link:(val("od_link")||"").trim(),drive:(val("od_drive")||"").trim(),ver},
      T(ver>1?("已排入第 "+ver+" 版"):"已排入重播","Rerun scheduled")).then(ok=>{ if(ok) openDay(ds); });
  }else{
    write("PUT",`/api/videos/${id}`,{video:{scheduledDate:ds, publishTime:val("od_time")}},
      T("已排到 "+ds,"Scheduled for "+ds)).then(ok=>{ if(ok) openDay(ds); });
  }
}
// 移動「重播」排片到別天（同步更新使用紀錄的日期）
async function moveReuse(id, oldDate, newDate, slotIdx){ if(!newDate||newDate===oldDate) return; if(dbBlocked()) return;
  const day=(STATE.schedule||{})[oldDate]||{slots:[]};
  // slotIdx 指名是哪一格（同一支片同一天可能排了原片＋二創兩格）；沒帶就退回找第一格
  const idx=(slotIdx!=null && slotIdx>=0 && (day.slots||[])[slotIdx] && day.slots[slotIdx].videoId===id)
    ? slotIdx : (day.slots||[]).findIndex(s=>s.videoId===id && s.reused);
  const link=(idx>=0?(day.slots[idx].publishedLink||""):"");
  const ver=(idx>=0?dfVerOf(day.slots[idx]):1);   // 版本號要跟著搬，不然搬完就分不出是哪一版
  try{
    if(idx>=0) await route("DELETE",`/api/schedule/${oldDate}/slot/${idx}`,{});
    await route("POST",`/api/schedule/${newDate}/slot`,{slot:{videoId:id,publishedLink:link,reused:true,by:currentUser(),at:nowIso(),ver}});
    const v=vid(id);
    const hits=(v.usageHistory||[]).filter(u=>u&&typeof u==="object"&&u.date===oldDate);
    if(window.DB&&window.DB.arrayDel){
      for(const u of hits){ await window.DB.arrayDel("videos", id, "usageHistory", u);
        await window.DB.arrayAdd("videos", id, "usageHistory", Object.assign({},u,{date:newDate})); }
    }else{
      await window.DB.update("videos", id, {usageHistory:(v.usageHistory||[]).map(u=>
        (u&&typeof u==="object"&&u.date===oldDate)?Object.assign({},u,{date:newDate}):u)});
    }
    logA("重播改期至 "+newDate, vidTitle(vid(id)||{}));
    await delay(140); toast("已改重播日至 "+newDate); openDay(newDate);
  }catch(e){ toast(e.message||"改期失敗",true); }
}
// 改上片日期（移動時間，不刪除）
function rescheduleVid(id,newDate,ds){ if(!newDate||newDate===ds) return;
  write("PUT",`/api/videos/${id}`,{video:{scheduledDate:newDate}},"已改上片日至 "+newDate).then(ok=>{ if(ok) openDay(ds); }); }
// 移出排程（新片）：只把這支移出這天，影片本身保留 → 回到「新片未排程」，可重新再排
async function unscheduleVid(id, ds){
  const v=vid(id)||{};
  if(!confirm("把「"+vidTitle(v)+"」移出「"+ds+"」的排程？\n\n只是移出這天，影片本身不會刪除，之後可重新再排。")) return;
  try{
    const slots=((STATE.schedule||{})[ds]||{}).slots||[];
    const idx=slots.findIndex(s=>s.videoId===id && !s.reused);
    if(idx>=0) await route("DELETE",`/api/schedule/${ds}/slot/${idx}`,{});
    await route("PUT",`/api/videos/${id}`,{video:{scheduledDate:null}});
    await delay(140); toast("已移出排程（影片保留，可重新排）"); openDay(ds);
  }catch(e){ toast(e.message||"移出失敗",true); }
}
// 移出排程（舊片重播）：只移除這天的重播，影片保留、使用次數同步退回
async function unscheduleReuse(id, ds, slotIdx){ if(dbBlocked()) return;
  const v=vid(id)||{};
  const slots=((STATE.schedule||{})[ds]||{}).slots||[];
  const idx=(slotIdx!=null && slotIdx>=0 && slots[slotIdx] && slots[slotIdx].videoId===id)
    ? slotIdx : slots.findIndex(s=>s.videoId===id && s.reused);
  if(idx<0){ toast("找不到這天的重播排程",true); return; }
  if(!confirm("把「"+vidTitle(v)+"」的重播移出「"+ds+"」？\n\n只移除這天的重播排程，影片不會刪除。")) return;
  try{
    await route("DELETE",`/api/schedule/${ds}/slot/${idx}`,{});
    const hits=(v.usageHistory||[]).filter(u=>u&&typeof u==="object"&&u.date===ds);
    for(const u of hits) await dbArrayDel("videos", id, "usageHistory", u, ()=>Promise.resolve());
    if(!(window.DB&&window.DB.arrayDel)){   // 舊環境：退回整份寫回
      await window.DB.update("videos", id, {usageHistory:(v.usageHistory||[]).filter(u=>!hits.includes(u))}); }
    await dbBump("videos", id, "totalUsed", -Math.max(1,hits.length), ()=>
      window.DB.update("videos", id, {totalUsed:Math.max(0,(v.totalUsed||0)-1)}));
    logA("移出重播排程 "+ds, vidTitle(v));
    await delay(140); toast("已移出這天的重播（影片保留）"); openDay(ds);
  }catch(e){ toast(e.message||"移出失敗",true); }
}

// ===================================================================
// 今日工作（新片上架）
// ===================================================================
// 排程速覽：連續排滿天數（安全天數）＋未來 14 天缺口
function scheduleGlance(){
  const dsOf=(off)=>{ const d=new Date(today+"T00:00:00"); d.setDate(d.getDate()+off); return d.toISOString().slice(0,10); };
  let runway=0;
  for(let off=0;off<=120;off++){ if(dayBreakdown(dsOf(off)).full) runway++; else break; }
  const defs=[];
  for(let off=0;off<14;off++){ const ds=dsOf(off);
    const b=dayBreakdown(ds); if(!b.full){ defs.push({ds,short:b.short}); } }
  // v194（老闆指定）：拍片存量另外算一條 —— 只數新片，重播與大流不算。
  // 兩條要並存，不能互相取代：newRunway 回答「還要不要去拍」，
  // runway 回答「排程有沒有洞（那天湊不湊得滿）」，是兩個不同的問題。
  let newRunway=0;
  for(let off=0;off<=120;off++){ if(dayNewBreak(dsOf(off)).full) newRunway++; else break; }
  const newDefs=[];
  for(let off=0;off<14;off++){ const ds=dsOf(off);
    const b=dayNewBreak(ds); if(!b.full){ newDefs.push({ds,short:b.short}); } }
  return {runway, defs, todayTarget:daySum(today),
          newRunway, newDefs, newTarget:dayNewTarget()};
}
// 日期欄位下方的一排小字：接下來 14 天各排了幾支、還缺幾支，點一下直接填進欄位。
// （手機上的日期選擇器是作業系統畫的，沒辦法在它裡面加東西，所以資訊放在欄位下方）
// 14 天速覽：數字一定要跟「這支片實際會排進去的那個月曆」是同一本。
// 以前寫死中文月曆 —— 海外排英文片的時候看到的是別人的數字（v147）。
function nextDaysStrip(fieldId, days, line, acct){
  const k=line||"tw";
  const brk=(ds)=> k==="tw" ? dayBreakdown(ds) : lineDayBreak(k, ds, acct||"");
  const n=days||14, out=[];
  for(let off=0;off<n;off++){
    const d=new Date(today+"T00:00:00"); d.setDate(d.getDate()+off);
    const ds=d.toISOString().slice(0,10);
    const b=brk(ds);
    out.push(`<button type="button" class="dchip${b.full?' full':''}" onclick="pickDate('${fieldId}','${ds}')"
      title="${T(ds+"：已排 "+b.total+" 支／目標 "+b.target+" 支", ds+": "+b.total+" of "+b.target+" scheduled")}">${fmtMD(ds)}
      <b>${b.total}</b><span>/${b.target}</span></button>`);
  }
  return `<div class="muted" style="font-size:12px;margin-top:6px">${T("接下來 14 天各排了幾支（點一下帶入）：","Next 14 days — scheduled / target (tap to fill):")}</div>
    <div class="dstrip">${out.join("")}</div>`;
}
// 編輯視窗裡「這支片會排進哪一本月曆」那一塊。
//
// 中文／馬來西亞拍的源片 → 中文月曆，跟以前一樣，什麼都不用選。
// 英文／泰文拍的源片 → 英文／泰文月曆，而那些月曆是**依帳號**分的，
// 所以要多選一個帳號，不然這支排了日期會兩邊都看不到。
function schedLineLabel(k){
  return k==="tw" ? T("中文月排程","Chinese schedule")
       : k==="en" ? T("英文 TikTok 排程","English TikTok schedule")
       : k==="th" ? T("泰文 TikTok 排程","Thai TikTok schedule")
       : (CHANNELS[k] ? T(CHANNELS[k].label+"排程", CHANNELS[k].labelEn+" schedule") : k);
}
function schedBoxHTML(v, langOverride, acctOverride){
  const lang = langOverride!=null ? langOverride : origLangOf(v);
  const k = INTL_LOCALES.includes(lang) ? lang : (lineOf(v)||"tw");
  const isLine = k!=="tw";
  const accts = isLine ? lineAccounts(k) : [];
  const cur = acctOverride!=null ? acctOverride : String((v&&v.account)||"");
  const acctSel = (isLine && accts.length) ? `
    <label style="margin-top:8px">${T("排到哪個帳號的月曆","Which account's schedule")}</label>
    <select id="e_acct" onchange="renderSchedBox()">
      <option value="">${T("— 請選擇 —","— pick one —")}</option>
      ${accts.map(a=>`<option ${a===cur?'selected':''}>${esc(a)}</option>`).join("")}
    </select>` : "";
  const noAcct = (isLine && !accts.length) ? `<div class="muted" style="font-size:11px;margin-top:6px;color:var(--red)">${T(
      "「"+schedLineLabel(k)+"」還沒有設定帳號，請管理員先到設定頁加。",
      "No account set up for the "+schedLineLabel(k)+" yet — ask the admin to add one.")}</div>` : "";
  const where = `<div class="muted" style="font-size:11px;margin-top:6px">${T(
      "這支會排進「"+schedLineLabel(k)+"」。","This one goes on the "+schedLineLabel(k)+".")}</div>`;
  return where + acctSel + noAcct + nextDaysStrip("e_date", 14, k, isLine?cur:"");
}
function renderSchedBox(){
  const box=document.getElementById("e_schedbox"); if(!box) return;
  const lang=(typeof val==="function" && document.getElementById("e_lang")) ? val("e_lang") : null;
  const acct=document.getElementById("e_acct") ? val("e_acct") : null;
  box.innerHTML=schedBoxHTML(vid(MODAL_VID)||{}, lang, acct);
}
function pickDate(fieldId, ds){
  const e=document.getElementById(fieldId); if(!e) return;
  e.value=ds; MODAL_DIRTY=true;
  if(typeof e.dispatchEvent==="function" && typeof Event==="function"){ try{ e.dispatchEvent(new Event("change",{bubbles:true})); }catch(err){} }
}
// ===================================================================
// 統一資料寫入包裝：所有直接寫資料庫的動作都走這裡
//   ① 員工視角（VIEW_AS）一律唯讀，避免管理員預覽時誤改到員工的資料
//   ② 自動寫入操作紀錄（誰、何時、做了什麼、對象）
//   ③ 失敗統一提示；回傳 Promise<boolean>
// ===================================================================
function dbBlocked(){ if(VIEW_AS){ toast(T("員工視角為唯讀預覽，離開後才能操作","Read-only preview — leave it first"),true); return true; } return false; }
function dbWrite(op, coll, id, payload, log){
  if(dbBlocked()) return Promise.resolve(false);
  const p = op==="del" ? window.DB.del(coll, id)
          : op==="set" ? window.DB.set(coll, id, payload)
          : window.DB.update(coll, id, payload);
  return p.then(()=>{ if(log) logA(log.action, log.target||""); return true; })
          .catch(()=>{ toast(T("更新失敗，請稍後再試","Update failed — please try again"),true); return false; });
}
function dbUpdate(coll, id, p, log){ return dbWrite("update", coll, id, p, log); }
function dbDel(coll, id, log){ return dbWrite("del", coll, id, null, log); }

// ===== 交辦工作（剪輯以外）：tasks/{id} =====
function taskById(id){ return Object.values((STATE&&STATE.tasks)||{}).find(x=>x&&x.id===id)||null; }
// HR 通知與交辦共用 tasks 集合，用 kind 分流：kind==="notice" 是 HR 通知（只要按「收到」，不用回報、不計交辦成效）
function isNotice(t){ return !!(t && t.kind==="notice"); }
function isMsg(t){ return !!(t && t.kind==="msg"); }        // 員工主動發給人資／主管的訊息
// 一般交辦與自己排的工作＝沒有 kind 的那些。用「正面判斷」而不是逐一排除，
// 以後再多一種 kind 也不會漏掉，混進交辦成效的數字裡。
function isTask(t){ return !!(t && !t.kind); }
function realTasks(list){ return (list||[]).filter(isTask); }
function allNotices(){ return Object.values((STATE&&STATE.tasks)||{}).filter(isNotice); }
// 今天要做的事：今天排的 ＋ **以前排的但還沒做完的**。
// 原本只有「主管交辦的」會延到隔天，自己排的沒做完隔天就消失 —— 那等於幫人忘記，
// 而且看板上也查不到它去哪了。沒做完就一直留在原本的位置，直到打勾為止。
// 排在未來的不算（那些在「預排工作提醒」，到那天才會進來）。
function taskOverdue(t){ return isTask(t) && !t.done && String(t.date||"")<today; }
// 做完的當天還要留著，隔天才收掉。勾完就當場消失會讓人以為東西不見了，也沒辦法反悔。
// 要看 doneAt（哪一天做完的）不是 date（哪一天排的）—— 一件拖了三天的事今天才做完，
// 它的 date 是三天前，只看 date 的話一打勾就從畫面上蒸發。
function taskDoneToday(t){ return !!(t && t.done && String(t.doneAt||"").slice(0,10)===today); }
function myTasks(){ return Object.values((STATE&&STATE.tasks)||{})
  .filter(t=>isTask(t) && t.user===currentUser() && (t.date===today || taskOverdue(t) || taskDoneToday(t)))
  .sort((a,b)=>String(a.date||"").localeCompare(String(b.date||""))
             || String(a.createdAt||"").localeCompare(String(b.createdAt||""))); }
// 沒做完的事拖了幾天（今天排的回 0）。畫面上要標出來，不然清單會無聲地越積越長。
function taskLateDays(t){ const d=String((t&&t.date)||""); if(!d || d>=today) return 0; return daysBetween(d, today); }
function taskLatePill(t){ const n=taskLateDays(t); if(!n) return "";
  return ` <span class="pill ${n>=3?'em':'wa'}" style="font-size:10px">${
    n===1?T("昨天沒做完","from yesterday"):T(n+" 天前的", n+"d overdue")}</span>`; }
// 我的 HR 通知：今天發的，加上以前發但我還沒按「收到」的（不會漏看）
function myNotices(){ return allNotices()
  .filter(t=>t.user===currentUser() && (t.date===today || !t.ack))
  .sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))); }
function noticesOf(name){ return allNotices()
  .filter(t=>t.user===name && (t.date===today || !t.ack))
  .sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""))); }
// 對接窗口：後台名單（settings.contacts）＋ 任務曾用過的窗口，合併去重做成下拉
function settingsContacts(){ const sc=(STATE&&STATE.settings&&STATE.settings.contacts); return Array.isArray(sc)?sc.slice():[]; }
function contactOptions(){ const set=new Set();
  settingsContacts().forEach(c=>{ const v=String(c||"").trim(); if(v) set.add(v); });
  Object.values((STATE&&STATE.tasks)||{}).forEach(t=>{ const c=t&&t.contact&&String(t.contact).trim(); if(c) set.add(c); });
  return Array.from(set).sort((a,b)=>String(a).localeCompare(String(b))); }
function contactDatalist(id){ return `<datalist id="${id}">${contactOptions().map(c=>`<option value="${esc(c)}"></option>`).join("")}</datalist>`; }
// 任務裡輸入的新窗口，自動寫入後台名單，方便日後在設定裡修改／刪除
function rememberContact(name){ if(VIEW_AS) return;   // 員工視角是唯讀預覽，連順手記下的窗口都不該寫進去
  const c=String(name||"").trim(); if(!c) return;
  const cur=settingsContacts(); if(cur.some(x=>String(x).trim()===c)) return;
  cur.push(c); try{ window.DB.setSettings({contacts:cur}); }catch(e){} }
// 後台名單管理（限管理員・設定頁）
function addContact(){ if(dbBlocked()) return; const v=(val("ct_name")||"").trim(); if(!v){ toast("請輸入窗口名稱",true); return; }
  const cur=settingsContacts(); if(cur.some(x=>String(x).trim()===v)){ toast("已有相同窗口",true); return; }
  dbArrayAdd("meta","settings","contacts",v,()=>window.DB.setSettings({contacts:cur.concat([v])}))
    .then(()=>{ const i=document.getElementById('ct_name'); if(i)i.value=''; toast("已新增窗口「"+v+"」"); }).catch(()=>toast("新增失敗",true)); }
function delContact(name){ if(dbBlocked()) return; if(!confirm("刪除對接窗口「"+name+"」？（不影響已建立的交辦）")) return;
  const cur=settingsContacts().filter(x=>String(x).trim()!==String(name).trim());
  dbArrayDel("meta","settings","contacts",name,()=>window.DB.setSettings({contacts:cur}))
    .then(()=>toast("已刪除")).catch(()=>toast("刪除失敗",true)); }
function renameContact(name){ if(dbBlocked()) return; const input=prompt("修改對接窗口名稱：", name); if(input===null) return; const nn=input.trim();
  if(!nn||nn===name) return; const cur=settingsContacts(); const i=cur.findIndex(x=>String(x).trim()===String(name).trim()); if(i<0) return;
  if(cur.some((x,j)=>j!==i&&String(x).trim()===nn)){ toast("已有相同窗口",true); return; }
  cur[i]=nn;
  (window.DB&&window.DB.arrayDel
    ? window.DB.arrayDel("meta","settings","contacts",name).then(()=>window.DB.arrayAdd("meta","settings","contacts",nn))
    : window.DB.setSettings({contacts:cur})
  ).then(()=>toast("已改為「"+nn+"」")).catch(()=>toast("修改失敗",true)); }
// 常用工作項目：一鍵加入當日工作計畫（HR 每日確認會看到這些）
// ── 每日固定工作範本（v85）──────────────────────────────────────
// 本來寫死在程式裡，改成管理員可以在「設定」自己維護：
//   settings.dailyTemplates = [{t:"標題", r:"editor"|"cs"|"intl"|"all"}]
// 沒設定時沿用下面這兩組預設，行為跟以前一樣。
const WORK_PRESETS=["剪輯當日影片","調整過往未審核影片／封面","吾家影片／封面製作","影片清單整理","文案內容整理"];
const CS_PRESETS=["回覆客戶訊息","訂單處理／出貨","退換貨處理","客訴追蹤","商品資訊更新"];
const TPL_ROLES=[["all","全部"],["editor","剪輯"],["mkt","行銷"],["pick","選品行銷"],["svc","客服"],["ship","出貨"],["cs","員工"],["intl","巴基斯坦"]];
function dailyTemplates(){
  const s=(STATE&&STATE.settings&&STATE.settings.dailyTemplates);
  if(Array.isArray(s) && s.length) return s.filter(x=>x&&String(x.t||"").trim());
  return WORK_PRESETS.map(t=>({t, r:"editor"})).concat(CS_PRESETS.map(t=>({t, r:"cs"})));
}
// 我這個角色的固定工作
function workPresets(){
  const r=currentRole();
  return dailyTemplates().filter(x=>x.r==="all"||x.r===r).map(x=>String(x.t).trim());
}
// 今天已經有的（不管是自己加的還是主管交辦的）就不要重複帶入
// 設定頁：多長一列公司出來（純畫面，按「確認送出設定」才會存）
function addBrandRow(){
  const tb=(document.querySelectorAll(".brd_name")[0]||{}).closest ? document.querySelectorAll(".brd_name")[0].closest("tbody") : null;
  if(!tb){ toast("找不到公司清單",true); return; }
  const tr=document.createElement("tr");
  tr.innerHTML='<td data-label="代號"><input class="brd_id" placeholder="care" style="font-size:13px"></td>'
    +'<td data-label="公司名稱"><input class="brd_name" placeholder="長照機構" style="font-size:13px"></td>'
    +'<td data-label="編號前綴"><input class="brd_pfx" maxlength="6" placeholder="例 C" style="font-size:13px"></td>'
    +'<td data-label="每日上片目標"><input class="brd_target" type="number" min="0" max="99" placeholder="沿用上面的" style="font-size:13px"></td>'
    +'<td data-label="每日要拍幾支新的"><input class="brd_newtarget" type="number" min="0" max="99" placeholder="沿用上面的" style="font-size:13px"></td>'
    +'<td data-label=""><button class="btn sec sm" onclick="this.closest(\'tr\').remove()">✕</button></td>';
  tb.appendChild(tr);
}
function presetPending(){
  // 只看「今天」已經帶進來的。myTasks() 現在會把以前沒做完的一起帶著（v130），
  // 拿它來判斷會讓昨天沒做完的那件「填寫今日工作日誌」把今天的按鈕吃掉 ——
  // 每日固定工作是一天一件，昨天那件是昨天的帳。
  const have=new Set(myTasks().filter(t=>t.date===today).map(t=>String(t.title||"").trim()));
  return workPresets().filter(t=>!have.has(t));
}
async function addPresetTask(title){ refreshToday();
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽","Read-only preview"),true); return; }
  const id=uid("T");
  try{ await window.DB.set("tasks", id, {id, user:currentUser(), date:today, title, contact:"", report:"", done:false, assignedBy:"", ack:true, createdAt:nowIso()}); }
  catch(e){ toast(T("新增失敗，請稍後再試","Failed to add, try again"),true); }
}
// 一次把今天還沒有的固定工作全部帶進待辦
async function addAllPresets(){
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽","Read-only preview"),true); return; }
  const list=presetPending();
  if(!list.length){ toast(T("今天的固定工作都已經在清單裡了","All daily items are already on your list")); return; }
  BULK_BUSY=true; let n=0;
  try{ for(const t of list){ await addPresetTask(t); n++; } }
  finally{ BULK_BUSY=false; applyState(LAST_RAW); }
  toast(T("已帶入 "+n+" 件固定工作", "Added "+n+" daily items"));
}
async function createTask(){ refreshToday(); const isIntl=currentRole()==="intl";
  if(VIEW_AS){ toast(isIntl?"Read-only preview":"員工視角為唯讀預覽",true); return; }
  const t=val("wp_newtask").trim(); if(!t){ toast(isIntl?"Please enter a task":"請輸入工作項目",true); return; }
  const contact=(val("wp_contact")||"").trim();
  const when=(val("wp_date")||"").slice(0,10) || today;      // 可以排到之後的日期，那天才會出現在待辦
  const id=uid("T");
  try{ await window.DB.set("tasks", id, {id, user:currentUser(), date:(when<today?today:when), title:t, contact, report:"", done:false, assignedBy:"", ack:true, createdAt:nowIso()});
    if(contact) rememberContact(contact);
    if(when>today) toast(isIntl?("Scheduled for "+when):("已排到 "+when+"，那天會出現在你的待辦"));
    const inp=document.getElementById('wp_newtask'); if(inp) inp.value=''; const c=document.getElementById('wp_contact'); if(c) c.value=''; }
  catch(e){ toast(isIntl?"Failed to add, please try again":"新增失敗，請稍後再試",true); } }
// 主管交辦給指定員工：自動出現在他的頁面（今天），需按「收到」
// 勾選要交辦的對象（可複選）。回傳勾起來的名字。
function asgPicked(){
  return Array.from(document.querySelectorAll(".asg_p:checked")).map(x=>x.value).filter(Boolean);
}
function asgToggleAll(btn){
  const boxes=Array.from(document.querySelectorAll(".asg_p"));
  const on=boxes.some(b=>!b.checked);      // 只要還有沒勾的就是「全選」，全勾了才變「全部取消」
  boxes.forEach(b=>{ b.checked=on; });
  if(btn) btn.textContent=on?"全部取消":"全選";
  asgCount();
}
// 勾了幾個人即時顯示在送出鈕上 —— 一次發給 12 個人跟發給 1 個人差很多，要看得到
function asgCount(){
  const names=asgPicked(), n=names.length;
  const b=document.getElementById("asg_go");
  // 挑了未來的日期 → 鍵上直接寫「9/12 送出」，不然按下去會以為是現在就發
  const d=String((document.getElementById("asg_date")||{}).value||"").slice(0,10);
  const later=d && d>today;
  const when=later ? d.slice(5).replace("-","/") : "";
  if(b) b.textContent = later ? T(when+" 送出"+(n?("給 "+n+" 人"):""), "Send on "+when)
                       : n ? T("送出給 "+n+" 人","Send to "+n) : T("送出","Send");
  // 收合的時候標題就要說「現在要發給誰」—— 不然點開之前完全看不出勾了什麼
  const who=document.getElementById("asg_who");
  if(who){
    who.textContent = n
      ? T("已選 "+n+" 人：","To ("+n+"): ") + names.slice(0,4).join("、") + (n>4?T(" 等","…"):"")
      : T("選擇員工…","Pick people…");
    who.className = n ? "asgwho on" : "asgwho";
  }
}
// 交辦時附的圖。送出之前還沒有交辦 id，Storage 沒有地方可以放，
// 所以先在瀏覽器壓好放在記憶體，等 assignTaskSel 拿到 groupId 再上傳一次。
// 一次交辦給 N 個人＝N 筆 task，但圖只上傳一次、N 筆共用同一個網址。
// ASG_PIC＝剛選好、還沒上傳的圖（Blob）；ASG_PIC_URL＝已經在 Storage 上的圖（從草稿載回來的）。
// 兩個要分開：草稿裡的圖早就傳上去了，送出時再傳一次等於同一張圖在 Storage 裡存兩份。
let ASG_PIC=null, ASG_PIC_URL="", ASG_FROM_DRAFT="";
async function pickAsgPic(input){
  const file=input && input.files && input.files[0];
  if(input) input.value="";
  if(!file) return;
  if(dbBlocked()) return;
  if(!/^image\//.test(String(file.type||""))){ toast(T("請選圖片檔（JPG／PNG）","Pick an image file (JPG / PNG)"),true); return; }
  if(file.size>TASKPIC_SRC_MAX){ toast(T("這個檔案太大了（超過 12MB），確認一下是不是選到影片檔","That file is over 12MB — did you pick a video by mistake?"),true); return; }
  try{
    ASG_PIC=await coverCompress(file);
    ASG_PIC_URL="";                       // 自己選了新的圖 → 草稿帶回來的那張就不算數了
    asgPicShow(String(file.name||""));
  }catch(e){ ASG_PIC=null; toast(coverErrMsg(e), true); }
}
function asgPicShow(name){
  const box=document.getElementById("asg_pic_box"); if(!box) return;
  const has=!!ASG_PIC || !!ASG_PIC_URL;
  box.innerHTML = has
    ? `<span class="pill ok" style="font-size:11px">${T("已選一張圖","1 image")}${name?"："+esc(String(name).slice(0,20)):""}</span>
       <a href="javascript:void(0)" class="muted" style="font-size:11px;margin-left:6px" onclick="asgPicClear()">${T("取消","remove")}</a>`
    : "";
}
function asgPicClear(){ ASG_PIC=null; ASG_PIC_URL=""; asgPicShow(""); }
// 訊息框：平常一行，打到第二行自己長高（老闆：「訊息這個是多行訊息，平常只顯示
// 一行，多行要自動打開」）。上限 10 行，再多就自己捲 —— 不然貼一篇長文會把
// 送出鍵推到螢幕外面。
function asgGrow(el){
  if(!el) return;
  try{ el.style.height="auto";
    const max=10*21+16;                       // 10 行 × 行高 ＋ 上下 padding
    el.style.height=Math.min(el.scrollHeight, max)+"px";
    el.style.overflowY = el.scrollHeight>max ? "auto" : "hidden";
  }catch(e){}
}
async function assignTaskSel(){ refreshToday(); if(dbBlocked()) return;
  // v183：對接窗口整欄拿掉（老闆：「對接窗口先移除，都不用了」）。
  // 舊資料上的 contact 還在、畫面上照樣看得到，只是不再有地方新增。
  const names=asgPicked(); const t=val("asg_txt").trim(); const contact="";
  // v185：外包人員只能傳給管理層。名單上本來就只列管理層，但只縮小名單不算防護 ——
  // 名字是從畫面上的勾選盒讀回來的，改一下就送得出去。
  if(isOutsourced() && names.some(n=>!isMgmtName(n))){
    toast(T("外包人員只能傳訊息給主管或管理員","External contractors can only message management"),true); return; }
  // v184：可以預排 —— 挑未來的日期，那天才會出現在對方畫面上。
  // 過去的日期不收（打錯的話對方永遠看不到，而且會一直卡在「拖了 N 天」）。
  const when=String(val("asg_date")||today).slice(0,10) || today;
  if(when<today){ toast(T("出現日期不能挑過去的","Pick today or a future date"),true); return; }
  if(!names.length){ toast("請先勾選要指派的員工",true); return; }
  if(!t){ toast("請輸入要指派的工作內容",true); return; }
  // 一次發給很多人是不小心手滑全選就送出去的高風險動作，先問一聲
  if(names.length>=6 && !confirm((commTracks()?"要把這件事同時交辦給 ":"要把這則訊息同時傳給 ")+names.length+" 個人嗎？\n\n「"+t+"」\n\n"+names.join("、"))) return;
  // 同一次交辦共用一個 groupId，畫面才知道「這幾筆是同一件事」
  const gid=uid("G");
  const stamp=nowIso();
  // 附的圖只上傳一次（路徑用 groupId），N 筆共用同一個網址 ——
  // 一人上傳一次的話，同一張圖會在 Storage 裡存 N 份。
  // 從草稿載回來的圖早就在 Storage 上了 → 直接用那個網址，不要再傳一次
  let picUrl=ASG_PIC_URL||"";
  if(ASG_PIC){
    const DB=(typeof window!=="undefined")&&window.DB;
    if(!DB||!DB.uploadTaskPic){ toast(T("連線還沒就緒，稍等一下再送","Not connected yet — try again in a moment"),true); return; }
    try{ picUrl=await DB.uploadTaskPic(gid, uid("P"), ASG_PIC); }
    catch(err){ toast(coverErrMsg(err), true); return; }   // 圖傳不上去就整筆不要送，不然人家看不到你說的那張圖
  }
  // ── v178：同一個輸入框，送出來的東西依「誰在發」分兩種 ────────────
  // 主管／人資／小主管發的 → 交辦（進對方的每日工作、要按 OK 才收）
  // 同事之間發的           → 訊息（對方看得到、可以一直來回，但不變成他的工作）
  // 兩種都能多選收件人、都能貼圖、都有留言串 —— 差別只有「會不會變成工作」。
  const tracks=commTracks();
  // id 先產好再送 —— 文件裡的 id 欄位必須等於文件本身的 id（全站都靠 t.id 找人）
  const rows=names.map(name=>({id:uid(tracks?"T":"P"), name}));
  // ⚠️ 走 bulkRun，不要自己寫 for + await：那個形狀會在中間某一筆失敗時
  //    默默少發給一個人，而且是一筆一筆等，人多的時候很慢。（smoke-v134 會擋）
  let r={done:0, failed:0, bad:[]};
  BULK_BUSY=true;
  try{
    r=await bulkRun(rows, (row)=>window.DB.set("tasks", row.id, tracks
      ? {id:row.id, user:row.name, date:when, title:t, contact, report:"",
         done:false, assignedBy:currentUser(), ack:false, createdAt:stamp, groupId:gid,
         msgs: picUrl?[{at:stamp, by:currentUser(), text:"", pic:picUrl}]:[]}
      // 訊息：kind:"p2p" —— isTask() 認不得它，所以不會跑進對方的今日待辦、
      // 也不會混進交辦成效。但它一樣有 msgs 留言串跟圖片。
      : {id:row.id, kind:"p2p", user:row.name, from:currentUser(), date:when, title:t,
         ack:false, ackAt:"", reply:"", replyAt:"", fromSeen:false, fromSeenAt:"",
         createdAt:stamp, groupId:gid,
         msgs: picUrl?[{at:stamp, by:currentUser(), text:"", pic:picUrl}]:[]}));
  }finally{ BULK_BUSY=false; applyState(LAST_RAW); }
  if(contact && r.done) rememberContact(contact);
  if(r.done){
    logA(tracks?("交辦工作（"+r.done+" 人）"):("傳訊息給同事（"+r.done+" 人）"), t);
    const a=document.getElementById('asg_txt'); if(a){ a.value=''; asgGrow(a); }
    const dd=document.getElementById('asg_date'); if(dd) dd.value=today;
    document.querySelectorAll(".asg_p").forEach(x=>{ x.checked=false; }); asgCount();
    asgPicClear();
    // 「等發送出去才會離開草稿」—— 真的送出去了才刪，送失敗的話草稿要留著
    if(ASG_FROM_DRAFT){ const d=ASG_FROM_DRAFT; ASG_FROM_DRAFT="";
      window.DB.del("tasks", d).catch(()=>{}); }
  }
  // 部分失敗要講清楚是誰沒收到，不然老闆以為全都發出去了
  if(r.failed) toast("有 "+r.failed+" 人沒送出："+(r.bad||[]).map(x=>x.name).join("、")+"，請重試",true);
  else toast(tracks ? (r.done>1?("已交辦給 "+r.done+" 位同仁"):("已指派給 "+names[0]))
                    : (r.done>1?("已傳給 "+r.done+" 位同仁"):("已傳給 "+names[0])));
}
// ── 草稿（v174）：先寫下來，還沒決定要發給誰 ─────────────────────
// 老闆：「我要加一個草稿，可以先預寫訊息，讓自己可以先記錄，然後還沒有決定要發給誰
//        （包含可以用照片的訊息），等發送出去才會離開草稿。」
//
// 草稿是**只有自己看得到**的東西：kind:"draft"，沒有收件人（user 留空）。
// 用 kind 分流，isTask() 只認沒有 kind 的那些 —— 草稿不會混進交辦成效、
// 不會出現在任何人的待辦、也不會被算成「派出去了」。
function isDraft(t){ return !!(t && t.kind==="draft"); }
function myDrafts(){
  const me=currentUser();
  return Object.values((STATE&&STATE.tasks)||{})
    .filter(t=>isDraft(t) && String(t.by||"")===me)
    .sort((a,b)=>String(b.updatedAt||b.createdAt||"").localeCompare(String(a.updatedAt||a.createdAt||"")));
}
const DRAFT_MAX=60;                  // 一個人最多存幾則（草稿是暫存區，不是資料庫）
async function saveDraft(){ refreshToday();
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽","Read-only preview"),true); return; }
  if(dbBlocked()) return;
  const text=(val("asg_txt")||"").trim();
  const contact="";                    // v183：對接窗口整欄拿掉
  if(!text && !ASG_PIC && !ASG_PIC_URL){ toast(T("先寫點東西或選一張圖再存草稿","Write something or attach an image first"),true); return; }
  const mine=myDrafts();
  // 改的是既有草稿就不算新增一則，所以只有「真的要新增」時才擋
  if(!ASG_FROM_DRAFT && mine.length>=DRAFT_MAX){ toast(T("草稿太多了（上限 "+DRAFT_MAX+" 則），先送出或刪掉幾則","Too many drafts"),true); return; }
  const id=ASG_FROM_DRAFT||uid("D");
  let pic=ASG_PIC_URL||"";
  if(ASG_PIC){
    const DB=(typeof window!=="undefined")&&window.DB;
    if(!DB||!DB.uploadTaskPic){ toast(T("連線還沒就緒，稍等一下再存","Not connected yet — try again in a moment"),true); return; }
    try{ pic=await DB.uploadTaskPic(id, uid("P"), ASG_PIC); }
    catch(err){ toast(coverErrMsg(err), true); return; }
  }
  const stamp=nowIso();
  const old=taskById(id);
  try{
    await window.DB.set("tasks", id, {id, kind:"draft", by:currentUser(), user:"",
      text:text.slice(0,TASK_MSG_MAX), pic, contact,
      createdAt:(old&&old.createdAt)||stamp, updatedAt:stamp});
    const a=document.getElementById('asg_txt'); if(a){ a.value=''; asgGrow(a); }
    asgPicClear(); ASG_FROM_DRAFT="";
    logA(old?"改草稿":"存草稿", text.slice(0,40)||"（只有圖）");
    toast(T("已存成草稿（只有你看得到）","Saved as a draft — only you can see it"));
    render();
  }catch(e){ toast(T("草稿存不起來，請稍後再試","Could not save the draft — try again"),true); }
}
// 把草稿載回上面那張交辦卡：這時候還沒送出去，所以草稿**還留著**
function loadDraft(id){
  const d=taskById(id); if(!d || !isDraft(d)) return;
  if(String(d.by||"")!==currentUser()){ toast(T("只能用自己的草稿","That draft isn't yours"),true); return; }
  ASG_FROM_DRAFT=id;
  ASG_PIC=null;
  ASG_PIC_URL=picSafe(d.pic)?String(d.pic):"";
  render();
  const a=document.getElementById('asg_txt'); if(a){ a.value=String(d.text||""); asgGrow(a); try{ a.focus(); }catch(e){} }
  asgPicShow("");
  toast(T("草稿帶上來了，勾好人就可以送出","Draft loaded — pick who to send it to"));
}
function delDraft(id){
  const d=taskById(id); if(!d) return;
  if(String(d.by||"")!==currentUser()){ toast(T("只能刪自己的草稿","That draft isn't yours"),true); return; }
  if(!confirm(T("刪掉這則草稿？","Delete this draft?"))) return;
  if(ASG_FROM_DRAFT===id){ ASG_FROM_DRAFT=""; ASG_PIC_URL=""; }
  dbDel("tasks", id, {action:"刪草稿", target:String(d.text||"").slice(0,40)||"（只有圖）"});
}
// 人資發 HR 通知：可以指定一個人或全體；對方畫面會跳出來，按小小的「收到」即可（不用回報、不算交辦）
async function hrNotify(){ refreshToday(); if(dbBlocked()) return;
  const who=val("hrn_who"); const txt=val("hrn_txt").trim();
  if(!txt){ toast("請輸入通知內容",true); return; }
  const targets = noticeTargets(who);
  if(!targets.length){ toast("請先選擇要通知的對象",true); return; }
  try{
    for(const name of targets){
      const id=uid("N");
      await window.DB.set("tasks", id, {id, kind:"notice", user:name, date:today, title:txt, contact:"", report:"",
        done:false, assignedBy:currentUser(), ack:false, createdAt:nowIso()});
    }
    logA("發出 HR 通知（"+targets.length+" 人）", txt);
    const a=document.getElementById("hrn_txt"); if(a) a.value="";
    toast(targets.length>1?("已通知 "+targets.length+" 位同仁"):("已通知 "+targets[0]));
  }catch(e){ toast("發送失敗，請稍後再試",true); }
}
// 人資收回自己發的通知（打錯字或發錯人）
function hrNotifyDel(id){ const t=taskById(id);
  if(!confirm("收回這則通知？\n「"+((t&&t.title)||"")+"」")) return;
  dbDel("tasks", id, {action:"收回 HR 通知", target:(t&&t.title)||id}); }
// 管理員指派毛片給指定員工（只分配、不啟動計時；員工自己認領才開始計時）
function afpToggleAll(btn){ const boxes=Array.from(document.querySelectorAll('.afp_vid'));
  const turnOn=boxes.some(b=>!b.checked); boxes.forEach(b=>b.checked=turnOn); if(btn) btn.textContent=turnOn?"全部取消":"全選"; }
async function assignFootage(){
  if(dbBlocked()) return;
  // 卡片不畫出來只是第一道門；真正的擋門在這裡（不然誰都能直接呼叫這支）
  if(!canAssignWork()){ toast(T("你沒有指派剪輯工作的權限","You can't assign editing work"),true); return; }
  const who=val("afp_who");
  if(!who){ toast("請先選擇員工",true); return; }
  const ids=Array.from(document.querySelectorAll('.afp_vid:checked')).map(o=>o.value).filter(Boolean);
  if(!ids.length){ toast("請勾選至少一支毛片",true); return; }
  // 清單不再截斷之後「全選」是真的全選，一次幾百支不該手滑就送出去
  if(ids.length>=20 && !confirm("要把 "+ids.length+" 支毛片一次指派給「"+who+"」嗎？")) return;
  BULK_BUSY=true; let r={done:0,failed:0};
  try{ r=await bulkRun(ids, id=>window.DB.update("videos",id,{assignedTo:who,updatedAt:nowIso()})); }
  finally{ BULK_BUSY=false; applyState(LAST_RAW); }
  logA("指派毛片 "+r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""), who);
  await delay(300); bulkToast(r, "已指派 "+r.done+" 支給「"+who+"」（他認領後才開始計時）", "支");
}
// 收回指派給某員工、但他還沒認領（仍待處理）的毛片，回到公用池
// 防呆：只收回台灣毛片；海外/蝦皮二創殼的 assignedTo＝建立者本人，收回會讓它跑進所有人的清單
async function unassignEditor(name){
  if(dbBlocked()) return;
  const list=(STATE.videos||[]).filter(v=>isSourceVid(v) && v.stage==="待處理" && v.assignedTo===name);
  if(!list.length){ toast("「"+name+"」沒有待認領的指派毛片",true); return; }
  if(!confirm("把指派給「"+name+"」但還沒認領的 "+list.length+" 支毛片收回公用池？")) return;
  BULK_BUSY=true; let r={done:0,failed:0};
  try{ r=await bulkRun(list, v=>window.DB.update("videos",v.id,{assignedTo:""})); }
  finally{ BULK_BUSY=false; applyState(LAST_RAW); }
  logA("收回指派毛片 "+r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""), name);
  await delay(300); bulkToast(r, "已收回 "+r.done+" 支到公用池", "支");
}
function ackTask(id){ const t=taskById(id);
  dbUpdate("tasks", id, {ack:true, ackAt:nowIso()}, {action:isNotice(t)?"收到 HR 通知":"收到交辦工作", target:(t&&t.title)||id}); }
function noticeReply(id, v){ if(VIEW_AS) return; window.DB.update("tasks", id, {report:v}).catch(()=>{}); }

// ── 員工主動發訊息給人資或主管（v83）──────────────────────────────
// 交辦與 HR 通知都是「由上往下」，員工只能在既有的事情上回應。
// 這裡讓員工可以自己起一個頭：選人資或主管，寫一句話，對方一定要回。
// 沒有訊息時畫面上完全不會出現任何東西（收件卡整張不渲染）。
function allMsgs(){ return Object.values((STATE&&STATE.tasks)||{}).filter(isMsg); }
const msgSort=(a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||""));
function myMsgs(){ return allMsgs().filter(m=>m.user===currentUser()).sort(msgSort); }
// 誰收得到：人資收 to==="hr"、經理人收 to==="boss"；
// 管理員兩種都收得到（人資由管理員考核，看得到人資的一切）
function msgInboxFor(role){
  return role==="hr" ? ["hr"] : role==="manager" ? ["boss"] : role==="boss" ? ["hr","boss"] : [];
}
function msgsForMe(){
  const want=msgInboxFor(currentRole()); if(!want.length) return [];
  return allMsgs().filter(m=>want.includes(m.to||"boss")).sort(msgSort);
}
const msgOpen=(m)=>!String((m&&m.reply)||"").trim();      // 還沒被回覆
// ⚠️ sendMsg()（舊的「找主管／人資說一件事」送出鍵）v183 移除了。
//    老闆：「找主管，找hr也是一種溝通呀，全部移到溝通去…這不是說好要整合在一起嗎?」
//    要找主管或人資，現在就是在「傳訊息」那張卡上把他勾起來（見 asgPickerHTML
//    多帶的 manager／hr／boss）—— 跟傳給任何一個同事完全一樣的動作。
//    已經存在的 kind:"msg" 舊資料照樣看得到、回得了（見 commRow），
//    只是不會再產生新的。
// 人資／主管回覆
function msgReply(id){
  const v=(val("mr_"+id)||"").trim();
  if(v.length<2){ toast("請簡單回覆一下",true); return; }
  const m=taskById(id);
  dbUpdate("tasks", id, {reply:v, replyBy:currentUser(), replyAt:nowIso(), seen:false},
    {action:"回覆同仁來訊", target:(m&&m.user)||id});
}
// 發訊的人看過回覆了 → 清掉小紅點
function msgSeen(id){ if(VIEW_AS) return;
  dbUpdate("tasks", id, {seen:true}, {action:"已看過回覆", target:id}); }
// 還沒被回覆之前可以自己收回
function msgDel(id){
  const m=taskById(id); if(!m) return;
  if(m.user!==currentUser()){ toast(T("只能收回自己發的訊息","You can only withdraw your own message"),true); return; }
  if(!msgOpen(m)){ toast(T("對方已經回覆了，不能收回","Already answered — can't withdraw"),true); return; }
  if(!confirm(T("收回這則訊息？","Withdraw this message?"))) return;
  dbDel("tasks", id, {action:"收回訊息", target:id});
}
function taskReport(id, v){ if(VIEW_AS) return; window.DB.update("tasks", id, {report:v}).catch(()=>{}); }   // 逐字輸入不記錄、不打擾
// ── 一次交辦給多個人：多筆各自獨立的 task，共用一個 groupId ────────
// 為什麼不是「一筆塞多個人」：完成、接收、耗時、交辦成效統計全都是一人一筆在算的，
// 塞成一筆的話「他做完了沒」就沒有答案，整套統計要重寫。
// 一人一筆＝每個人各自完成、各自留言，統計完全不用動；groupId 只是讓畫面知道
// 「這幾筆是同一件事」，好顯示「同時交辦給誰」。
// 同組成員是**算出來的**，不另外存一份名單 —— 存了就要在轉移／刪除時同步維護，
// 遲早會有一邊忘記更新。
function taskGroupOf(t){
  const gid=String((t&&t.groupId)||"");
  if(!gid) return t?[t]:[];
  return Object.values((STATE&&STATE.tasks)||{}).filter(x=>x && String(x.groupId||"")===gid);
}
// 同組所有人的名字（含自己），排序後回傳，好讓大家看到的順序與配色一致
function taskMates(t){
  return Array.from(new Set(taskGroupOf(t).map(x=>String((x&&x.user)||"")))).filter(Boolean).sort();
}
// ── 留言串 ────────────────────────────────────────────────
// 一筆 task 一串留言，不是整組共用一串 —— 老闆在小葵那一串講的話是對小葵講的。
const TASK_MSG_MAX=1000;                 // 單則上限；Firestore 單筆文件 1MB，留言是陣列要留餘裕
function taskMsgs(t){
  const a=Array.isArray(t&&t.msgs)?t.msgs:[];
  // 只有圖沒有字的留言也要留下來 —— 只看 text 的話，貼圖不打字就整則消失
  return a.filter(m=>m&&(m.text||m.pic)).slice()
    .sort((x,y)=>String(x.at||"").localeCompare(String(y.at||"")));
}
// 這件事的「處理狀況」（report）沿用原本的欄位，交辦成效、下班匯報、團隊看板
// 都在讀它，不能廢掉。改成由留言自動帶出來：
// **只有被交辦的本人、而且寫得夠完整（≥12 字）的那一則**才會覆蓋掉 report。
// ⚠️ 為什麼要有 12 字這道門檻：打勾完成的條件本來就是「report 滿 12 字」。
//    若每則留言都無條件覆蓋，員工回一句「好」就會把先前寫好的處理狀況洗掉，
//    連帶讓已經可以打勾的工作又變成不能打勾 —— 這是回歸，不是新規矩。
function msgBecomesReport(t, msg){
  return !!(t && msg && String(msg.by||"")===String(t.user||"") && String(msg.text||"").trim().length>=12);
}
async function postTaskMsg(id, pic){
  if(dbBlocked()) return;
  const box=document.getElementById("tm_"+id);
  const text=String((box&&box.value)||"").trim();
  if(!text && !pic) return;                       // 沒字也沒圖就不要送空的
  const t=taskById(id); if(!t) return;
  const msg={at:nowIso(), by:currentUser(), text:text.slice(0,TASK_MSG_MAX)};
  if(pic) msg.pic=String(pic);
  const patch={msgs:[...(Array.isArray(t.msgs)?t.msgs:[]), msg]};
  if(msgBecomesReport(t, msg)) patch.report=msg.text;
  try{
    await window.DB.update("tasks", id, patch);
    if(box) box.value="";
  }catch(e){ toast(T("留言送不出去，請稍後再試","Could not post — try again"),true); }
}
// ── 交辦留言貼圖 ────────────────────────────────────────────
// 走的是封面上傳那一套現成管線：先在瀏覽器壓縮（長邊 720、JPEG 0.72），
// 再上傳 Storage，最後把網址存進留言。壓縮是流量費用的關鍵 ——
// 手機直出一張 4MB，壓完大約 60–100KB。
const TASKPIC_SRC_MAX=12*1024*1024;   // 選檔上限：跟封面同一條，擋的是「選到影片檔」
async function pickTaskPic(id, input){
  const file=input && input.files && input.files[0];
  if(input) input.value="";                       // 先清掉，不然同一張圖選第二次不會觸發 change
  if(!file) return;
  if(dbBlocked()) return;
  if(!/^image\//.test(String(file.type||""))){ toast(T("請選圖片檔（JPG／PNG）","Pick an image file (JPG / PNG)"),true); return; }
  if(file.size>TASKPIC_SRC_MAX){ toast(T("這個檔案太大了（超過 12MB），確認一下是不是選到影片檔","That file is over 12MB — did you pick a video by mistake?"),true); return; }
  const DB=(typeof window!=="undefined")&&window.DB;
  if(!DB||!DB.uploadTaskPic){ toast(T("連線還沒就緒，稍等一下再上傳","Not connected yet — try again in a moment"),true); return; }
  const btn=document.getElementById("tp_"+id);
  if(btn) btn.textContent=T("傳送中…","Uploading…");
  try{
    const blob=await coverCompress(file);
    const url=await DB.uploadTaskPic(id, uid("P"), blob);
    await postTaskMsg(id, url);                   // 圖跟同時打的字會一起變成同一則留言
  }catch(e){ toast(coverErrMsg(e), true); }
  finally{ if(btn) btn.textContent="📷"; }
}
function taskDone(id, done){ const isIntl=currentRole()==="intl"; const t2=taskById(id);
  if(done){ const t=Object.values((STATE&&STATE.tasks)||{}).find(x=>x&&x.id===id);
    if(t && t.assignedBy && !t.ack){ toast(isIntl?"Press “Got it” first before marking done":"請先按「收到」再回報完成",true);
      const c=document.getElementById('tc_'+id); if(c) c.checked=false; return; }
    if(t && (t.report||'').trim().length<12){ toast(isIntl?"Write a full progress note before marking done":"請填寫完整處理狀況及後續才能打勾完成",true);
      const c=document.getElementById('tc_'+id); if(c) c.checked=false; return; } }
  dbUpdate("tasks", id, {done:!!done, doneAt: done?nowIso():""}, {action:done?"交辦工作標記完成":"交辦工作改回進行中", target:(t2&&t2.title)||id}); }
function delTask(id){ const isIntl=currentRole()==="intl"; const t=taskById(id);
  if(!confirm(isIntl?"Delete this task?":"刪除這項交辦工作？")) return;
  dbDel("tasks", id, {action:"刪除交辦工作", target:(t&&t.title)||id}); }
// 管理員：把交辦工作轉移給其他員工（原員工會消失，新員工需重新按「收到」）
function transferTask(id){
  const t=Object.values((STATE&&STATE.tasks)||{}).find(x=>x&&x.id===id);
  if(!t){ toast("找不到這項交辦",true); return; }
  // 交辦可指派給台灣剪輯或海外剪輯，轉移對象也一致
  const editors=staffNamesSorted(["editor","intl"]).filter(n=>n!==t.user);
  if(!editors.length){ toast("沒有其他員工可轉移",true); return; }
  const menu=editors.map((n,i)=>`${i+1}. ${n}`).join("\n");
  const ans=prompt("把「"+t.title+"」轉移給哪位員工？輸入編號：\n"+menu); if(ans===null) return;
  const idx=parseInt(String(ans).trim(),10)-1;
  if(isNaN(idx)||idx<0||idx>=editors.length){ toast("編號不正確",true); return; }
  const to=editors[idx];
  dbUpdate("tasks", id, {user:to, ack:false, ackAt:"", done:false, doneAt:""}, {action:"轉移交辦工作給 "+to, target:t.title})
    .then(()=>toast("已轉移給「"+to+"」，等對方按「收到」重新計時"))
    .catch(()=>toast("轉移失敗",true));
}

// 上班計畫：審片進度卡（被退回要修／已審過通過／待審核 三段；剪完 → 審 → 通過才上傳補連結）
function workReviewCard(me){
  const myVids=(STATE.videos||[]).filter(v=>!v.deleted && (v.editor===me||v.claimedBy===me));
  const rejected=myVids.filter(v=>v.reviewStatus==="退回");
  const waitingReview=myVids.filter(needsReview);
  // 已審過（不論 Regina 按的還是剪輯自己按的）都要「亮出來」，不能沈下去：
  // 還缺連結 → 一直提醒到補齊；連結補齊 → 顯示「已審過 ✓」，剪輯按「知道了」才收起（審過 7 天後自動不顯示）
  const d7=new Date(Date.now()+288e5-7*864e5).toISOString().slice(0,10);
  // 源片只看存檔連結（那一格填得到），二創殼才連上片連結一起看。
  // ⚠️ 二創殼的存檔位置一律跟源片同一個資料夾、而且是唯讀的，它永遠不會有「自己的」
  //    資料夾 —— 所以這裡要看整個家族有沒有（familyDrive），不能看它自己有沒有
  //    （ownDrive）。看錯的話「已審過」會永遠掛在這張卡上叫，跟之前那顆熄不掉的
  //    「缺上片連結」是同一個病。
  const linksDone=(v)=>!!((isVersion(v)?familyDrive(v):ownDrive(v))
    && (!needPostLink(v) || String(v.publishedLink||"").trim()));
  const approvedTodo=myVids.filter(v=>v.stage==="已完成" && v.reviewStatus==="通過" && !v.reviewAck
    && (!linksDone(v) || String(v.reviewedAt||"").slice(0,10)>=d7));
  const openFn=vidOpenFn;   // v153：這行本來是把 vidOpenFn 的內容再抄一遍
  const nRev=rejected.length+approvedTodo.length+waitingReview.length;
  const rejCard = nRev?`<div class="card" style="border-color:${rejected.length?'var(--red)':(approvedTodo.length?'var(--gold)':'var(--line)')}">
    <div class="row" style="justify-content:space-between;align-items:center">
      <b style="font-size:16px">${T("審片進度（別忘了這些）","Review status (don't forget these)")}</b>
      <span class="pill ${(rejected.length||approvedTodo.length)?'wa':'ok'}">${nRev}</span></div>
    ${rejected.length?`<div style="margin-top:8px"><b style="color:var(--red);font-size:13px">✕ ${T("被退回，要修","Sent back — fix these")}（${rejected.length}）</b>
      ${rejected.map(v=>`<div style="margin-top:6px;padding:9px;background:var(--redbg);border-radius:5px">
        <a href="javascript:void(0)" onclick="${openFn(v)}"><b>${shpBadge(v)}${esc(vidTitle(v))}</b></a>
        ${v.reviewNote?`<div class="muted" style="font-size:12px;margin-top:2px">${T("退回原因","Reason")}：${esc(v.reviewNote)}</div>`:''}</div>`).join("")}</div>`:''}
    ${/* 順序＝該處理的先來：被退回（要動手）→ 還在等（要追）→ 已審過（做完了，收起來）。
          v128 之前「已審過」排在「待審核」上面，7 支通過的把該追的擠到最下面，
          使用者的說法是「審片還是在最下面」。 */''}
    ${/* v183：超過 6 支就收起來。正式資料實測有人待審 20 支，攤開來是 20 列，
          把「今天要做的事」推到三個螢幕以下 —— 老闆說的「不可以切壓迫到彼此的區塊」。
          支數寫在標題上，收起來也知道還欠幾支，不是把它藏掉。 */''}
    ${waitingReview.length?`<div style="margin-top:10px">${waitingReview.length>6?`<details class="fold revfold" ${foldState("work.waitrev", false)}><summary>`:""}<b class="muted" style="font-size:13px">⏳ ${T("待審核 — Regina 說 OK 後，自己按「已審過」進下一步","In review — once Regina says OK, tap “Approved” to move on")}（${waitingReview.length}）</b>${waitingReview.length>6?`</summary><div class="foldbody">`:""}
      ${/* v183：手機上這一列本來是 flex-wrap:wrap ——「已審過，下一步」那顆鍵塞不下就
            掉到自己一行，變成整條黑磚。20 支待審就是 20 塊，整張卡把「今天要做什麼」
            擠到三個螢幕以下。改成不換行、鍵縮短成「已審過」，完整說明留在 title。 */''}
      ${waitingReview.map(v=>`<div style="margin-top:6px;padding:7px 9px;background:var(--panel2);border-radius:5px;font-size:13px;display:flex;justify-content:space-between;gap:8px;align-items:center">
        <span style="flex:1;min-width:0"><a href="javascript:void(0)" onclick="${openFn(v)}">${shpBadge(v)}${esc(vidTitle(v))}</a>${reviewWaitPill(v)} <span class="muted" style="font-size:12px">${T("完成於","done")} ${esc(String(v.finishedAt||"").slice(0,10))}</span></span>
        ${/* v184 曾經只讓 Regina／管理員按得動，剪輯那邊畫成一個「待審」的字樣。
              2026-09-11 老闆決定復原：「先幫我復原回去給每一位剪輯，先讓他們可以
              自己按『已審核』」—— Regina 口頭說 OK，剪輯自己按這顆往下走，
              不必等她一個人幫全部人點（上面那句說明講的就是這個流程）。
              剩下的「待審」字樣只留給按不得的情況：員工視角（唯讀預覽）。
              按不動就不要畫鍵 —— 那比沒有還糟：會以為系統壞了。 */''}
        ${canReview()
          ? `<button class="btn sec sm" style="flex:none;padding:4px 10px;font-size:12px;white-space:nowrap" onclick="editorMarkReviewed('${v.id}')" title="${T("審過了 → 標記通過，剪輯就能上傳雲端＋補連結","Approve — the editor can then upload & add links")}">✓ ${T("審過","Approve")}</button>`
          : `<span class="pill wa" style="font-size:10px;flex:none">${T("待審","In review")}</span>`}</div>`).join("")}${waitingReview.length>6?`</div></details>`:""}</div>`:''}
    ${approvedTodo.length?`<details class="fold" ${foldState("work.approved", false)} style="margin-top:10px"><summary style="color:var(--gold-dk);font-size:13px">✓ ${T("已審過（通過）","Approved")}<span class="n">${approvedTodo.length}</span>${
      // 收起來也要看得出還有幾支要去補連結，不然收合等於忘記
      (()=>{ const n=approvedTodo.filter(v=>!linksDone(v)).length;
        return n?`<span class="pill em" style="font-size:10px;margin-left:6px">${T(n+" 支還缺連結", n+" need links")}</span>`:""; })()
      }</summary><div class="foldbody">
      ${approvedTodo.map(v=>{ const who=reviewByLabel(v, me);
        if(!linksDone(v)) return `<div style="margin-top:6px;padding:9px;background:var(--amberbg);border-radius:5px">
          <a href="javascript:void(0)" onclick="${openFn(v)}"><b>${shpBadge(v)}${esc(vidTitle(v))}</b></a> <span class="pill ok" style="font-size:10px">${T("已審過","Approved")}</span>
          <div class="muted" style="font-size:12px;margin-top:2px">${who}</div></div>`;
        return `<div style="margin-top:6px;padding:9px;background:var(--greenbg);border-radius:5px;display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">
          <span style="min-width:0"><a href="javascript:void(0)" onclick="${openFn(v)}"><b>${shpBadge(v)}${esc(vidTitle(v))}</b></a> <span class="pill ok" style="font-size:10px">${T("已審過","Approved")}</span>
          <span class="muted" style="font-size:12px"> ${who}・${T("連結都補齊了","links all set")}</span></span>
          <button class="btn sec sm" style="flex:none" onclick="ackReviewedVid('${v.id}')" title="${T("收起這則通知","Dismiss this notice")}">${T("知道了","Got it")}</button></div>`; }).join("")}
      </div></details>`:''}
  </div>`:'';
  return rejCard;
}
// 「是誰按下通過的」寫成一句不會被誤讀的話。
// 原本寫「泓儒 已審過・2026-08-03」—— 這份清單本來就只有自己的片，
// 但名字擺在最前面，看的人會以為那一列是泓儒的。名字要包在「由 … 審過」中間。
function reviewByLabel(v, me){
  const by=String((v&&v.reviewedBy)||"");
  const when=(v&&v.reviewedAt)?("・"+esc(String(v.reviewedAt).slice(5,10))):"";
  if(by && by===me) return T("自己標的","self-marked")+when;
  return T("由 ","approved by ")+esc(dispName(by||"Regina"))+T(" 審過","")+when;
}
// ── 審片狀態：一支片現在到底審了沒（v128）──────────────────────────
// 這支等審等幾天了（剪完那天算第 1 天）。
// 「等 5 天」跟「好像還沒審」是兩回事 —— 前者拿得出去講，後者只能猜。
function reviewWaitDays(v){ const f=String((v&&v.finishedAt)||"").slice(0,10);
  if(!f) return null; return daysBetween(f, today)+1; }
function reviewWaitPill(v){ const d=reviewWaitDays(v); if(d==null) return "";
  const cls=d>=3?"em":(d>=2?"wa":"");
  return ` <span class="pill ${cls}" style="font-size:10px">${T("等 "+d+" 天","waiting "+d+"d")}</span>`; }
// 一支片的審片狀態，寫成人看得懂的一句話。
// 「通過」要寫出是誰按的 —— 剪輯自己按的跟 Regina 按的長得一樣，不寫出來就分不出來。
function reviewStateHTML(v){
  if(!v) return "";
  if(needsReview(v)) return `<span class="pill wa" style="font-size:10px">${T("還沒審","Not reviewed")}</span>${reviewWaitPill(v)}`;
  if(v.reviewStatus==="退回") return `<span class="pill em" style="font-size:10px">${T("退回","Sent back")}</span>`
    + (v.reviewNote?` <span class="muted" style="font-size:11px">${esc(v.reviewNote)}</span>`:"");
  if(v.reviewStatus==="通過")
    return `<span class="pill ok" style="font-size:10px">${T("已審過","Approved")}</span>`
      + `<span class="muted" style="font-size:11px;margin-left:5px">${reviewByLabel(v, currentUser())}</span>`;
  if(v.stage==="已上片" || String(v.publishedLink||"").trim())
    return `<span class="pill ok" style="font-size:10px">${T("已上片","Published")}</span>`;
  return `<span class="muted" style="font-size:11px">${T("不需審核","No review needed")}</span>`;
}
// 最近 7 天剪完的片（預設摺疊）：一眼看得出哪幾支審過了、哪幾支還在等、等多久。
// 上面那張「審片進度」只講今天要處理的事；這一張是給剪輯自己盤點用的 ——
// 「這三支等五天了」拿得出去提醒主管，「好像還沒審」不行。
// 清單本身（workRecent7Card 跟 workFilter 共用，搜尋重畫時不要抄第二份）
function workRecent7List(me){
  // v184（老闆指定）：「目前的待審的片子，記錄七天，改成沒有上限，
  //   只要還沒審過的都會出現」。七天一到就消失，等於幫人忘記 ——
  //   等超過七天本來就很常見（當時只有 Regina 能按「審過」，更常見；
  //   2026-09-11 復原給剪輯自己按之後，這條規矩照舊有用）。
  //   規矩：**還沒審過的一律留著**，審過的才只留最近七天。
  const from=new Date(Date.now()+288e5-6*864e5).toISOString().slice(0,10);   // 含今天共 7 天
  return (STATE.videos||[]).filter(v=>!v.deleted && (v.editor===me||v.claimedBy===me)
      && String(v.finishedAt||"").trim()
      && (needsReview(v) || String(v.finishedAt||"").slice(0,10)>=from))
    .sort((a,b)=>String(b.finishedAt||"").localeCompare(String(a.finishedAt||"")));
}
function workRecent7Rows(shown){
  const openFn=vidOpenFn;   // v153：這行本來是把 vidOpenFn 的內容再抄一遍
  if(!shown.length) return `<p class="muted" style="font-size:13px;margin:8px 0 0">${T("找不到符合的片","Nothing matches")}</p>`;
  // ⚠️（老闆截圖回報：「這些鴻儒還是不能按已審核」）這張卡以前**只講狀態、不給動作**——
  // 「還沒審／等 N 天」是給剪輯自己盤點、拿去問 Regina 用的參考清單，真正能按的
  // 「✓ 審過」鍵原本只長在上面那張「審片進度」卡的「待審核」那一段。同一支片在
  // 同一頁分成兩張卡出現，一張能按一張不能按，剪輯很自然會點著看得到「還沒審」
  // 字樣的這一張，點不下去就以為系統壞了。兩張卡背後是同一份 needsReview 清單，
  // 沒有理由讓其中一張變成「看得到、按不到」——這裡比照那邊的鍵，一併補上。
  return shown.map(v=>`<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line)">
      <span style="min-width:0;flex:1 1 220px">
        <a href="javascript:void(0)" onclick="${openFn(v)}">${shpBadge(v)}${esc(vidTitle(v))}</a>
        <span class="muted" style="font-size:11px;margin-left:5px">${T("剪完","done")} ${esc(String(v.finishedAt||"").slice(5,10))}</span></span>
      <span style="flex:none;display:flex;gap:6px;align-items:center">${reviewStateHTML(v)}${
        needsReview(v)&&canReview()?`<button class="btn sec sm" style="padding:4px 10px;font-size:12px;white-space:nowrap" onclick="editorMarkReviewed('${v.id}')" title="${T("審過了 → 標記通過，剪輯就能上傳雲端＋補連結","Approve — the editor can then upload & add links")}">✓ ${T("審過","Approve")}</button>`:""
      }</span></div>`).join("");
}
function workRecent7Card(me){
  const list=workRecent7List(me);
  if(!list.length) return "";
  const nWait=list.filter(needsReview).length;
  const shown=list.filter(workMatch);
  return `<details class="fold" ${foldState("work.recent7", false)}>
    <summary>${nWait?T("剪完等審的片","Finished — waiting on review"):T("最近 7 天剪完的片","Finished in the last 7 days")}<span id="work_n" class="n">${list.length}</span>${
      nWait?`<span class="pill wa" style="font-size:10px;margin-left:6px">${T(nWait+" 支還沒審", nWait+" not reviewed")}</span>`:""}</summary>
    <div class="foldbody">
      <div class="muted" style="font-size:12px;margin-bottom:4px">${T(
        "還沒審過的**一直留在這裡**（不管過多久），審過的只留最近七天。等了幾天會寫出來，可以直接拿這個去問 Regina。",
        "Anything still unreviewed stays here no matter how old; approved ones drop off after 7 days.")}</div>
      ${/* v260（老闆指定）：「幫我加一個搜尋欄位」——久了這張卡會愈堆愈長 */''}
      <div class="row" style="gap:6px;margin-bottom:6px;flex-wrap:wrap">
        <input id="work_q" value="${esc(WORK_Q)}" placeholder="${T("找影片（片名、編號、網址、備註…）","Find a video (name, code, URL, notes…)")}"
          style="flex:1;min-width:150px" oninput="setWorkQ(this.value)" onkeydown="if(enterKey(event))setWorkQ(this.value)">
        <span id="work_clear">${workClearHTML()}</span>
      </div>
      <div id="work_list">${workRecent7Rows(shown)}</div></div></details>`;
}
// 邊打邊篩（比照待認領的 poolFilter）：只換清單跟清除鍵，折疊維持展開、游標留在搜尋框
function workFilter(){
  const l=document.getElementById("work_list"); if(!l){ render(); return; }
  const me=currentUser(), list=workRecent7List(me), shown=list.filter(workMatch);
  l.innerHTML=workRecent7Rows(shown);
  const clr=document.getElementById("work_clear"); if(clr) clr.innerHTML=workClearHTML();
  // 折疊標題上的數字維持「總共幾支」不跟著搜尋變——跟待認領那顆「全部/符合」
  // 雙數字不同，這裡只有一個數字，改成「符合幾支」反而會讓人誤以為片不見了。
  const n=document.getElementById("work_n"); if(n) n.textContent=String(list.length);
}
// 天數標記：今天＝新，昨天＝2，前天＝3…（越久顏色越警示）
function dayBadge(v){ const b=claimDayBadge(v); const n=(b==="新")?1:(+b); const col=n>=4?'var(--red)':(n>=2?'var(--amber)':'var(--accent)');
  return `<span style="display:inline-flex;min-width:30px;height:30px;padding:0 9px;border-radius:5px;background:${col};color:#fff;font-weight:900;font-size:14px;align-items:center;justify-content:center">${b==="新"?T("新","New"):b}</span>`; }
// 天數是「管理用」的資訊 —— 給管理員／經理人／人資看誰卡住了，剪輯自己的工作頁不顯示
// （盯著自己的天數只會有壓力，對他要做的事沒有幫助）。
// 員工視角（VIEW_AS）＝預覽員工看到的畫面，所以也不顯示。
function canSeeEditDays(){ return !VIEW_AS && ["boss","manager","hr"].includes(currentRole()); }
// 小字版：主管／人資的清單很密，用一行小字標天數，顏色照樣會警示
function daySmall(v){
  if(!v || v.stage!=="剪輯中" || !canSeeEditDays()) return "";
  const b=claimDayBadge(v), n=(b==="新")?1:(+b);
  const col=n>=4?'var(--red)':(n>=2?'var(--amber)':'var(--muted)');
  return ` <span style="font-size:11px;flex:none;color:${col};font-weight:${n>=2?700:400}">${b==="新"?T("今天領","new"):T("第 "+b+" 天","d"+b)}</span>`;
}
// 平台/語言小圖示（蝦/馬/EN/TH）：跟一般影片合併同一份清單顯示，靠這個小圖分辨
function shpBadge(v){ return isRemake(v)
  // v261（老闆指定）：「要讓接收到的人清楚知道這是要做二創（三創/四創/五創 以此類推）」——
  // 這顆小圖示本來寫死「二創」，不管實際上是第幾次都一樣，剪輯分不出這支跟
  // 上一支是不是同一輪。改成讀 rmkOrdLabel()，系統自己算是第幾創。
  ? `<span class="pill" style="font-size:10px;background:var(--accent);color:#fff;margin-right:5px" title="${esc(rmkOrdLabel(v))}（原片再剪一次，第 ${rmkNoOf(v)} 次）">${esc(rmkOrdLabel(v))}</span>`
  : (v.channel&&CHANNELS[v.channel])
  ? `<span class="pill" style="font-size:10px;background:var(--accent);color:#fff;margin-right:5px" title="${T(CHANNELS[v.channel].verName,CHANNELS[v.channel].verNameEn)}">${T(CHANNELS[v.channel].short,CHANNELS[v.channel].shortEn)}</span>`
  : v.locale ? `<span class="pill" style="font-size:10px;background:var(--accent);color:#fff;margin-right:5px" title="${esc(localeName(v.locale))} version">${localeShort(v.locale)}</span>` : ''; }
// 待認領卡裡會跟著搜尋／快選變動的幾塊，各自抽成函式 —— 打字時只換這幾塊，不整頁重繪
function poolCountLabel(pool, shown){ return (POOL_FILTER==="all"&&!POOL_Q)?String((pool||[]).length):((shown||[]).length+"/"+(pool||[]).length); }
function poolTabsHTML(poolCnt){ return poolCatList().map(([k,l])=>`<button class="vtab ${POOL_FILTER===k?'on':''}" onclick="setPoolFilter('${k}')"><span>${l}</span> <span class="vtab-n">${poolCnt[k]||0}</span></button>`).join(""); }
function poolClearHTML(){ return POOL_Q?`<button class="btn sec sm" style="flex:none" onclick="document.getElementById('pool_q').value='';setPoolQ('')">${T("清除","Clear")}</button>`:""; }
function poolRowsHTML(poolShown){
  // 急件那一列整列變紅（class urg），一眼就看得到要先做哪一支
  return (poolShown||[]).map(v=>`<tr${isUrgent(v)?' class="urg"':''}>
        <td data-label="${T("影片","Video")}">${urgentPill(v)}<a href="javascript:void(0)" onclick="${vidOpenFn(v)}">${shpBadge(v)}${esc(vidTitle(v))}</a>${missingPill(v,["raw"])} <span class="muted" style="font-size:12px">${esc(dataLabel(v.source||""))}</span>${isVersion(v)&&v.createdBy?`<span class="muted" style="font-size:12px"> · ${T("由 "+esc(dispName(v.createdBy))+" 建立","added by "+esc(dispName(v.createdBy)))}</span>`:''}${enSubLine(v)}</td>
        <td data-label="${T("動作","Action")}"><div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" onclick="claimVid('${v.id}')" title="${T('按一下＝認領並開始剪（變剪輯中、進我的工作、開始計時）','Claim & start (timer begins)')}">${T('認領開始剪','Claim & start')}</button>${poolDiscardBtn(v)}</div></td>
      </tr>`).join("")||`<tr><td colspan="2" class="muted">${POOL_Q?T("找不到符合「"+esc(POOL_Q)+"」的項目","Nothing matches “"+esc(POOL_Q)+"”"):(POOL_FILTER==="all"?T("目前沒有可以認領的項目（主管指派給你的會直接出現在上面的每日工作）","Nothing to claim — anything assigned to you appears in My Day above"):T("這一類目前沒有可認領的項目（點「全部」看其他）","Nothing to claim in this group — tap All to see the rest"))}</td></tr>`;
}
// 上班計畫：待認領卡（快選列＋搜尋＋清單＋認領/退回鍵）
function workPoolCard(pool, poolShown, poolCnt, me){
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center">
      <b style="font-size:16px">${T("待認領（毛片＋二創版本）","To claim (raw + versions)")}</b>
      <span id="pool_n" class="pill ${poolShown.length?'ok':'wa'}">${poolCountLabel(pool, poolShown)}</span>
    </div>
    <div id="pool_tabs" class="vtabs" style="margin-top:10px">${poolTabsHTML(poolCnt)}</div>
    <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
      <input id="pool_q" value="${esc(POOL_Q)}" placeholder="${T("找影片（片名、編號、網址、備註…）","Find a video (name, code, URL, notes…)")}"
        style="flex:1;min-width:150px" oninput="setPoolQ(this.value)" onkeydown="if(enterKey(event))setPoolQ(this.value)">
      <span id="pool_clear">${poolClearHTML()}</span>
    </div>
    <div id="pool_wrap" class="keepscroll" style="margin-top:8px${poolShown.length>5?';max-height:300px;overflow-y:auto':''}">
    <table class="responsive daytbl"><thead><tr><th>${T("影片","Video")}</th><th style="width:150px">${T("動作","Action")}</th></tr></thead>
    <tbody id="pool_list">${poolRowsHTML(poolShown)}</tbody></table>
    </div>
  </div>`;
}
// 折疊區塊：次要的東西收進來，點了才展開
// ── 摺疊的開合狀態要撐得過重繪（v129）──────────────────────────────
// Firestore 一同步就整頁重繪。認領一支毛片之後，「待認領」自己收起來、
// 使用者被丟回頁面上方 —— 要再點開、再捲下去才能認領下一支，一連認領五支就痛苦五次。
// 只記使用者「明確按過」的那幾個；沒碰過的照原本的預設值。
let FOLD_OPEN={};
// 只標一個 data-fold；開合由下面那個委派監聽器記錄。
// 不用 inline 的 ontoggle —— 那要把 key 逃脫兩層，屬性值裡還會冒出 this.open。
// data-fold 放的是標題的雜湊、不是標題本身：標題原文寫進屬性等於把同一段字
// 在 DOM 裡出現兩次，任何「找到標題再往後看」的程式（含測試）都會被前面那個假的絆倒。
function foldKey(s){ let h=0; const t=String(s==null?"":s);
  for(let i=0;i<t.length;i++) h=(h*31 + t.charCodeAt(i))|0;
  return "f"+(h>>>0).toString(36); }
function foldIsOpen(key, defOpen){
  const k=foldKey(key);
  return Object.prototype.hasOwnProperty.call(FOLD_OPEN, k) ? !!FOLD_OPEN[k] : !!defOpen;
}
function foldState(key, defOpen){
  return `data-fold="${foldKey(key)}"${foldIsOpen(key, defOpen)?" open":""}`;
}
// ⚠️ 空的一折絕對不能畫出來 —— 按下去沒東西比沒有這一折還糟：
//    人會以為是壞掉了、或以為自己權限不夠，然後回頭問主管。
//    這裡本來只擋 `!body`（呼叫端回 "" 的那種），可是幾乎所有呼叫端都是
//    多行的樣板字串，湊出來是 "\n      \n      " —— 那是**有值**的，
//    於是照樣畫出一個空盒子。所以要 trim 過再判斷。
//    （v144 把「存檔資料夾」從「上片後」搬到主畫面之後，剪輯與海外看到的
//      「上片後」就一直是這種空盒子 —— 成效表只有老闆／主管看得到。）
function fold(title, count, body, open, id){
  if(!String(body==null?"":body).trim()) return "";
  return `<details class="fold"${id?` id="${esc(id)}"`:""} ${foldState(title, open)}><summary>${esc(title)}${count!=null?`<span class="n">${count}</span>`:""}</summary>
    <div class="foldbody">${body}</div></details>`;
}
// 「這支要導購」的提醒條。勾了寵粉／銷售才顯示（見 prodHintSync）。
function prodHintHTML(prefix, on){
  return `<div id="${esc(prefix)}_prodhint" class="prodhint"${on?"":' style="display:none"'}>${T(
    "這支標了「寵粉」或「銷售」＝要導購的片。<b>商品名稱</b>和<b>商品官網連結</b>兩個都要填 —— 少一個，觀眾看完不知道去哪買。",
    "Tagged for selling: fill in <b>both</b> the product name and the product page URL — without them viewers can't find the product.")}</div>`;
}
// 我排在未來的工作（到那天才會進今日待辦）
function myFutureTasks(){ return Object.values((STATE&&STATE.tasks)||{})
  .filter(t=>isTask(t) && t.user===currentUser() && String(t.date||"")>today)
  .sort((a,b)=>String(a.date).localeCompare(String(b.date))); }
function taskSetDate(id, d){ if(!d) return; const t=taskById(id);
  dbUpdate("tasks", id, {date:String(d).slice(0,10)}, {action:"改工作日期", target:(t&&t.title)||id}); }
// 「今天要做的事」裡影片那幾列的日期小字（v160）。
//
// 剪輯中的那幾支寫「接手日」—— 這一列什麼時候出現在他頁面上（claimedAt，
// 認領或被指派的那一刻）。那也是清單的排序依據，看得到才知道為什麼這樣排。
// 今天完成的寫完成時刻（那已經是結果了）。
//
// ⚠️ 這裡只寫日期，不寫「第幾天」。天數是管理用的資訊，canSeeEditDays() 已經
//    幫主管／人資在同一列的右邊掛了 dayBadge；剪輯自己的頁面刻意不顯示天數
//    （見 canSeeEditDays 的說明：盯著自己的天數只會有壓力）。這裡不能繞過那條。
function workSchedTag(v){
  if(v && v.stage!=="剪輯中"){
    const t=String(v.finishedAt||"").slice(11,16);
    return t? T("完成 "+t, "done "+t) : "";
  }
  const iso=String((v&&v.claimedAt)||"");
  const d=iso.slice(0,10);
  if(!d) return "";                                  // 沒有接手日就不要瞎編一個
  const md=(+d.slice(5,7))+"/"+(+d.slice(8,10));
  const t=iso.slice(11,16);
  const full=t?(md+" "+t):md;
  const lab= d===today ? T("今天接手","today")
           : d===ydayTW() ? T("昨天接手","yesterday")
           : T(md+" 接手", md);
  return `<span title="${T("這一支是 "+full+" 進到你的清單的","Added to your list "+full)}">${lab}</span>`;
}
// ── 「這件事同時交辦給誰」的那一排色標 ────────────────────────
// 只有真的不只一個人才顯示 —— 一個人的時候印一顆自己的名字是廢話。
function mateChips(t){
  const mates=taskMates(t);
  if(mates.length<2) return "";
  const colors=groupColors(mates);
  const me=currentUser();
  const done={};
  taskGroupOf(t).forEach(x=>{ if(x&&x.done) done[String(x.user||"")]=true; });
  return `<div class="row" style="gap:4px;flex-wrap:wrap;margin-top:5px;align-items:center">
    <span class="muted" style="font-size:11px">${T("同時交辦","Also assigned")}：</span>
    ${mates.map(n=>personChip(n,
        (done[n]?' <span style="opacity:.75">✔</span>':'')+(n===me?' <span style="opacity:.75">'+T("（你）","(you)")+'</span>':''),
        colors)).join("")}</div>`;
}
// ── 留言串 ────────────────────────────────────────────────
// 老闆與被交辦的人在同一串裡對話。網址會變成可以點的連結（linkify）。
// canPost=false 時只顯示不給輸入（例如主管在看別人的清單）。
// 留言圖片的網址檢查：只放行 https。
// pic 這個欄位跟留言文字一樣是「別人寫得進資料庫的東西」，直接塞進 <img src>
// 等於讓人指定瀏覽器要去載什麼；javascript: / data: 一律不認。
function picSafe(u){ return /^https:\/\//i.test(String(u||"")); }
function taskThread(t, canPost){
  const msgs=taskMsgs(t);
  const me=currentUser();
  const list=msgs.map(m=>{
    const who=String(m.by||"");
    const c=personColor(who);
    // 圖片：縮圖點一下開新分頁看原圖。⚠️ 只吃 https 的網址 ——
    // pic 是存在資料庫的字串，跟留言內容一樣是別人寫得進來的，直接塞進 src 等於開後門。
    const pic=picSafe(m.pic) ? `<a href="${esc(m.pic)}" target="_blank" rel="noopener noreferrer"
        title="${T("點一下看原圖","Open full size")}"><img class="tmsg-pic" src="${esc(m.pic)}" alt="${T("留言圖片","Attached image")}" loading="lazy"></a>` : "";
    return `<div class="tmsg${who===me?' me':''}">
      <div class="tmsg-h"><b style="color:${c.fg}">${esc(dispName(who))}</b> ${esc(String(m.at||"").slice(5,16).replace("T"," "))}</div>
      ${linkify(m.text)}${pic}</div>`;
  }).join("");
  const box=canPost?`<div class="tmsg-in">
      <input id="tm_${esc(t.id)}" placeholder="${T("回覆一句…（可以貼網址、傳圖片）","Reply…")}"
        onkeydown="if(enterKey(event))postTaskMsg('${esc(jsEsc(t.id))}')">
      <label class="btn sec sm tmsg-pick" id="tp_${esc(t.id)}" title="${T("傳一張圖片（會自動壓縮）","Attach an image (auto-compressed)")}">📷<input
        type="file" accept="image/*" style="display:none" onchange="pickTaskPic('${esc(jsEsc(t.id))}',this)"></label>
      <button class="btn sm" onclick="postTaskMsg('${esc(jsEsc(t.id))}')">${T("送出","Send")}</button>
    </div>`:"";
  if(!list && !box) return "";
  return `<div class="tmsgs">${list}</div>${box}`;
}
// 今日待辦的一列
function todoRow(kind, title, sub, actions, doneCls, cls){
  return `<div class="todo ${doneCls?'done':''} ${cls||''}"><span class="tkind">${kind}</span>
    <div class="tmain"><div class="ttitle">${title}</div>${sub?`<div class="tsub">${sub}</div>`:""}</div>
    <div class="tact">${actions||""}</div></div>`;
}
// ── 今天要做的事：把通知、交辦、自己排的工作、手上的影片合成一條清單 ──
// 每日工作上，交辦那一列的第二行：誰派的 ＋ 一顆「回覆」跳到聊天室。
// 有幾則留言直接印在鍵上 —— 不然不點開不知道對方有沒有回話。
function commJump(t){
  const n=taskMsgs(t).length;
  const rep=String(t.report||"").trim();
  return `<div class="row" style="gap:6px;margin-top:5px;align-items:center;flex-wrap:wrap">
    <button class="btn sec sm" style="flex:none;padding:3px 11px;font-size:12px"
      onclick="gotoComm('${esc(jsEsc(t.id))}')"
      title="${T("到「傳訊息」跟他繼續講","Open the thread in Messages")}">${T("回覆","Reply")}${n?" 💬 "+n:""}</button>
    ${rep?`<span class="muted" style="font-size:12px;overflow-wrap:anywhere">${T("處理狀況","Progress")}：${esc(rep.slice(0,24))}${rep.length>24?"…":""}</span>`:
      `<span class="muted" style="font-size:12px">${T("回一句就會變成處理狀況","Your reply becomes the progress note")}</span>`}
  </div>`;
}
function todayListCard(tasks, myWork, workBtn, undoBtn){
  const rows=[];
  // ① HR 通知（只要按收到）
  const notices=myNotices();
  notices.forEach(n=>rows.push(todoRow("📣", esc(n.title),
    `${T("HR 通知","HR notice")}・${esc(String(n.date||"").slice(5))}`
    + `<input id="nr_${n.id}" value="${esc(n.report||'')}" style="margin-top:6px;font-size:13px;padding:6px 10px"
         onchange="noticeReply('${n.id}',this.value)" placeholder="${T("想回覆什麼可以寫在這裡（選填）…","Reply here (optional)…")}">`,
    n.ack? `<span class="pill ok" style="font-size:10px">${T("已收到","Received")} ${String(n.ackAt||"").slice(11,16)}</span>`
         : `<button class="btn sm" style="padding:4px 14px" onclick="ackTask('${n.id}')">${T("收到","Got it")}</button>`,
    n.ack)));
  // ② 交辦與自己排的工作
  tasks.forEach(t=>{
    const assigned=!!t.assignedBy, needAck=assigned&&!t.ack;
    const can=(t.report||'').trim().length>=12;
    const sub=[assigned?(T("交辦","From")+" "+esc(dispName(t.assignedBy))):T("自己排的","Self"),
               t.contact?T("窗口 ","Contact ")+esc(t.contact):""].filter(Boolean).join("・");
    const act = needAck
      ? `<button class="btn sm" style="padding:4px 14px" onclick="ackTask('${t.id}')">${T("收到","Got it")}</button>`
      : `<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;color:${t.done?'var(--green)':'var(--amber)'}">
           <input type="checkbox" id="tc_${t.id}" ${t.done?'checked':''} ${can||t.done?'':'disabled'}
             onchange="taskDone('${t.id}',this.checked)" style="width:auto;margin:0"> ${t.done?T('完成','Done'):T('未完成','Open')}</label>
         ${assigned?'':`<button class="btn sec sm" style="padding:3px 9px" onclick="delTask('${t.id}')">✕</button>`}`;
    // 主管交辦的用留言串（要跟老闆來回討論）；自己排的沒有對象可以講話，
    // 維持原本那一格「處理狀況」就好 —— 給自己開一個聊天室很奇怪。
    // 兩邊都還是靠 report 滿 12 字才能打勾完成；交辦的 report 由留言自動帶出來
    // （見 msgBecomesReport），所以不必打兩次字。
    // v182（老闆指定「文字太多的點開再展開」）：回報框改成點了才展開。
    // 一天四件事就是四個輸入框攤在畫面上，佔掉大半個手機螢幕，而真正要打字的
    // 通常只有一件。**已經寫過的預設展開** —— 收起來會讓人以為自己沒寫。
    const rep=String(t.report||"").trim();
    const repInput=`<input id="tr_${t.id}" value="${esc(t.report||'')}" style="margin-top:6px;font-size:13px;padding:6px 10px"
         oninput="var c=document.getElementById('tc_${t.id}');if(c)c.disabled=this.value.trim().length<12"
         onchange="taskReport('${t.id}',this.value)" placeholder="${T("處理狀況及後續（滿 12 字才能打勾完成）…","Progress note (12+ chars to tick done)…")}">`;
    // v183（老闆指定）：「如果是 regina 和 hr 傳的會出現一條在每日工作現在的地方，
    // 但要回覆，溝通還是要跳回聊天室」。所以這裡只留**一條**（誰派的＋回覆鍵），
    // 留言串整串留在「傳訊息」那一頁 —— 兩邊都畫一次就是老闆說的重複。
    const note = needAck ? ""
      : assigned ? mateChips(t)+commJump(t)
      : `<details class="fold repfold"${rep?" open":""}><summary>${
           rep ? T("處理狀況","Progress")+"：<span class=\"muted\">"+esc(rep.slice(0,16))+(rep.length>16?"…":"")+"</span>"
               : `<span class="muted">${T("寫處理狀況…","Add a progress note…")}</span>`
         }</summary><div class="foldbody">${repInput}</div></details>`;
    // 交辦內容本身也可能是一條網址（老闆貼給你看的東西），要點得開
    const ttl=linkify(t.title)+((assigned&&currentRole()==="intl")?` <a class="tricon" href="${gtranslate(t.title,'en')}" target="_blank" title="Translate">文<span>A</span></a>`:"");
    rows.push(todoRow(assigned?"📌":"•", ttl+taskLatePill(t), sub+note, act, t.done));
  });
  // ③ 手上的影片
  myWork.forEach(v=>{
    const days=(canSeeEditDays() && v.stage==="剪輯中")?dayBadge(v):"";
    // 三種狀態：主管指派給我還沒開始的／手上正在剪的／今天已經完成的
    const waiting = v.stage==="待處理";
    const label = waiting ? T("主管指派給你","Assigned to you")
                : v.stage==="剪輯中" ? T("剪輯中","In progress")
                : T("今天完成","Done today");
    rows.push(todoRow(waiting?"📥":"🎬",
      `${urgentPill(v)}<a href="javascript:void(0)" onclick="${vidOpenFn(v)}">${shpBadge(v)}${esc(vidTitle(v))}</a>${missingPill(v)}${enSubLine(v)}`,
      [label, esc(dataLabel(v.source||"")), workSchedTag(v)].filter(Boolean).join("・"),
      `${days}${workBtn(v)}${undoBtn(v)}`,
      // 「已完成」才變灰。待處理的是還沒開始，把它畫成灰的等於叫人略過它
      v.stage!=="剪輯中" && !waiting,
      // 已經做完的就不要再紅了 —— 紅色是「快去做」，不是「這支很重要」
      (isUrgent(v)&&(waiting||v.stage==="剪輯中"))?"urg":""));
  });
  const nOpen=rows.filter(r=>!r.includes("todo done")).length;
  // 每日固定工作：今天還沒帶進來的才顯示；全部帶完了這一排就消失
  const pend=presetPending();
  const presets=!pend.length?"":`<div class="row" style="gap:6px;flex-wrap:wrap;margin:10px 0 6px">
      <span class="muted" style="font-size:12px;align-self:center">${T("每日固定：","Daily:")}</span>
      ${pend.map(p=>`<button class="btn sec sm" style="padding:4px 10px;font-size:12px" onclick="addPresetTask('${esc(jsEsc(p))}')">＋ ${esc(p)}</button>`).join("")}
      ${pend.length>1?`<button class="btn sm" style="padding:4px 10px;font-size:12px" onclick="addAllPresets()">${T("全部帶入","Add all")}（${pend.length}）</button>`:""}</div>`;
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">${T("今天要做的事","Today")}</b>
      ${notices.filter(n=>!n.ack).length?`<span class="pill em">📣 ${T(notices.filter(n=>!n.ack).length+" 則未讀", notices.filter(n=>!n.ack).length+" unread")}</span>`:""}
      <span class="pill ${nOpen?'wa':'ok'}">${nOpen?T("還有 "+nOpen+" 件","„"+nOpen+" left").replace("„","")+"":T("都做完了 ✓","All done ✓")}</span></div>
    <div style="margin-top:6px">${rows.join("")||`<div class="emptyState"><span class="es-mk">✦</span>${T("今天沒有待辦，可以到下面認領工作","Nothing today — claim something below")}</div>`}</div>
    ${presets}
    ${/* v184（老闆指定）：「這個地方應該是『預排工作提醒』，這是給自己用的」。
          本來這一排只有一個「新增一件事…」的框，沒有標題 —— 看起來像「幫別人加一件事」。
          它其實是**自己記給自己的**：寫下來、挑一天，那天才會跳出來提醒你。 */''}
    <div class="wpnew">
      <label style="margin-top:10px">${T("預排工作提醒","Remind myself")}</label>
      <div class="muted" style="font-size:12px;margin:-2px 0 6px">${T(
        "自己記給自己的。挑今天就是今天要做；挑未來的日期，那天才會跳出來提醒你。",
        "A note to yourself. Pick today to do it now, or a future date and it appears that day.")}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <input id="wp_newtask" placeholder="${T("要提醒自己什麼…","What should I remember…")}" style="flex:2;min-width:140px" onkeydown="if(enterKey(event))createTask()">
      ${/* v183：對接窗口拿掉（老闆：「對接窗口先移除，都不用了」）。
            createTask() 讀不到這個欄位就會存空字串，舊資料上的窗口照樣看得到。 */''}
      <input id="wp_date" type="date" value="${today}" min="${today}" style="width:auto" title="${T("要哪一天做？預設今天","Which day? Defaults to today")}">
      <button class="btn sm" style="flex:none" onclick="createTask()">${PLUS()} ${T("加入","Add")}</button>
    </div></div>
  </div>`;
}
// ⚠️ myMsgFold()（工作頁上那張「找主管／人資說一件事」）v183 移除了 ——
//    整併進「傳訊息」。舊資料的回覆與「知道了」現在畫在 commRow 裡面。

// ===================================================================
// 同事之間傳訊息（v120）：kind:"p2p"，一次傳給一位同區同事。
// 三步做完才算結束：① 收件人按「收到」 ② 收件人回覆 ③ 發訊人看完回覆按「收到」。
// 任何一步沒做完，它就一直留在「該做那一步的人」畫面上 —— 完成才會消失。
// 用 kind 分流是為了不混進交辦成效：isTask() 只認沒有 kind 的那些。
// ===================================================================
function isP2P(t){ return !!(t && t.kind==="p2p"); }
function allP2P(){ return Object.values((STATE&&STATE.tasks)||{}).filter(isP2P); }
const p2pReplied=(m)=>!!String((m&&m.reply)||"").trim();
// 我收到的：還沒按「收到」，或按了還沒回覆 → 留著
function p2pInbox(){ return allP2P()
  .filter(m=>m.user===currentUser() && (!m.ack || !p2pReplied(m))).sort(msgSort); }
// 我發出的：對方還沒回，或回了我還沒按「收到」→ 留著
function p2pSent(){ return allP2P()
  .filter(m=>m.from===currentUser() && !m.fromSeen).sort(msgSort); }
// 可以傳給誰：同區的同事。管理層走「找主管／人資說一件事」那條，不重複開一條路
// 可以傳給誰：除了自己與管理層之外的同仁。
// ⚠️ v142 之前這裡是寫 `zoneOfUser(u)==="both"` 來排除管理層 —— 那是拿「分區」
//    當「是不是管理層」的代名詞。分區拆掉之後人人都是 both，那一行會把**所有人**
//    都排掉、名單整個變空。要問什麼就直接問什麼：管理層就是看職位。
const MGMT_ROLES=["boss","manager","hr"];
function p2pTargets(){
  return staffSorted((STATE.users||[]).filter(u=>{
    if(!STAFF_ROLES.includes(u.role||"editor")) return false;
    if(u.name===currentUser()) return false;
    if(MGMT_ROLES.includes(u.role)) return false;   // 管理層走「找主管／人資說一件事」那條
    return true;                                     // 其餘同仁都傳得到（不再分區）
  }));
}
async function sendP2P(){ refreshToday();
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽","Read-only preview"),true); return; }
  const to=(val("p2p_to")||"").trim();
  if(!to){ toast(T("請先選擇要傳給誰","Pick who to send it to"),true); return; }
  const t=(val("p2p_txt")||"").trim();
  if(!t){ toast(T("請先寫下你想說的事","Write your message first"),true); return; }
  const id=uid("P");
  try{ await window.DB.set("tasks", id, {id, kind:"p2p", user:to, from:currentUser(), date:today,
        title:t, ack:false, ackAt:"", reply:"", replyAt:"", fromSeen:false, fromSeenAt:"", createdAt:nowIso()});
    const i=document.getElementById("p2p_txt"); if(i) i.value="";
    toast(T("已傳給「"+to+"」，等他按收到","Sent to "+to));
    logA("傳訊息給同事", to+"："+t.slice(0,30));
  }catch(e){ toast(T("送出失敗，請稍後再試","Failed to send, try again"),true); }
}
// ① 收件人按「收到」
function p2pAck(id){ const m=taskById(id)||{};
  dbUpdate("tasks", id, {ack:true, ackAt:nowIso()},
    {action:"收到同事訊息", target:(m.from||"")+"："+String(m.title||"").slice(0,30)}); }
// ② 收件人回覆
function p2pReply(id){
  const v=(val("p2pr_"+id)||"").trim();
  if(v.length<2){ toast(T("請簡單回覆一下","Write a short reply"),true); return; }
  const m=taskById(id)||{};
  dbUpdate("tasks", id, {reply:v, replyAt:nowIso()},
    {action:"回覆同事訊息", target:(m.from||"")+"："+v.slice(0,30)}); }
// ③ 發訊人看完回覆按「收到」→ 這條結束，雙方畫面上收起來
function p2pSeen(id){ const m=taskById(id)||{};
  dbUpdate("tasks", id, {fromSeen:true, fromSeenAt:nowIso()},
    {action:"看過同事回覆", target:(m.user||"")+"："+String(m.title||"").slice(0,30)}); }
// ⚠️ p2pInboxCard()（工作頁上那張「同事來訊」）v183 移除了 —— 收到的訊息
//    現在跟其他每一種訊息一起排在「傳訊息」的「我的對話」裡。
// ⚠️ p2pFold()（工作頁上那張「傳訊息給同事」）v183 移除了 —— 發訊息只剩
//    「傳訊息」頁上那一張卡，主管、人資、同事都在同一份勾選清單裡。
// ── 同事之間的訊息（主管／管理員）：工作上的溝通要追蹤得到 ──
// ===================================================================
// 溝通（v178）：**一套**訊息，取代原本四套
//
// 老闆：「我覺的要切兩塊，溝通（雙向都能看到和對話，就是溝通用的，老闆和 HR、
//        主管交辨的才會後需要剛才加的完成和封存）和看版…第三個區塊是「每日工作」」
//        「合成一套，都能雙向，都能傳照片，整合成一樣，雙向，差別是 regina hr
//         指派的問題或工作，會跳到今日的工作交辨（要有小圖 ok）然後如果有多次的
//         雙向對話回覆，點擊再打開就好」
//
// 為什麼非整合不可（正式資料 2026-09-09）：
//     交辦（別人派的）    70    有留言串、能貼圖、要完成、要封存
//     同事訊息 p2p         3    一來一回就結束，不能貼圖，沒有留言串
//     找主管／人資說       1    只能回一次
//     HR 通知              0    單向，只能按「收到」
// 四套各做一半，所以三套幾乎沒人用。合成一套之後，能做的事一模一樣：
// 都能多選收件人、都能貼圖、都能一直來回、網址都會變成連結。
//
// **唯一的差別**：誰發的。
//   ・主管／人資／小主管發的 → 是「交辦」，會跳進對方的每日工作，而且要按 OK 才收
//   ・同事之間發的           → 就是訊息，不會變成對方的工作
// 這條規則寫在 commTracks() 一個地方，畫面上也直接寫給使用者看，不要讓人猜。
// ===================================================================
// 我發出去的東西會不會變成對方的工作？
const MGMT_ASSIGN_ROLES=["boss","manager","hr"];
function commTracks(){
  if(VIEW_AS) return false;
  // ⚠️ 只有主管／經理人／人資。**小主管不算** —— 老闆更正：
  //    「他只能是剪輯部的小主管，只能指派影片」。指派影片跟「派事情給人做」
  //    是兩回事：前者是排剪輯工作，後者會變成對方的待辦、還要追蹤完成。
  return MGMT_ASSIGN_ROLES.includes(currentRole());
}
// 一則「溝通」＝交辦、同事訊息、找主管說一件事、HR 通知，四種都算
function isComm(t){
  if(!t) return false;
  if(isP2P(t)||isMsg(t)||isNotice(t)) return true;
  return isTask(t) && !!String(t.assignedBy||"").trim();   // 自己排給自己的工作不是溝通
}
// 這一則跟我有關嗎（我發的、或發給我的）
// ⚠️ kind:"msg"（舊的「找主管／人資說一件事」）的欄位形狀跟其他三種相反：
//    user 是**發訊的人**，收訊方寫在 to 裡（"boss" 或 "hr"，不是名字）。
//    v183 之前這裡沒有分開處理，所以主管／人資在「傳訊息」裡**看不到**員工發給
//    他們的那些 —— 那正是舊的 myMsgFold／msgInboxCard 還得留著的原因。
function commMine(t){
  const me=currentUser();
  if(isMsg(t)){
    if(String(t.user||"")===me) return true;                        // 我發的
    // 誰收得到照舊由 msgInboxFor() 決定（人資收 hr、經理人收 boss、
    // 管理員兩種都收）—— 這裡不要自己再寫一份規則，兩份遲早會不一樣。
    return msgInboxFor(currentRole()).includes(String(t.to||"boss"));
  }
  return String(t.user||"")===me || String(t.from||"")===me || String(t.assignedBy||"")===me;
}
function commFrom(t){ return String(t.from || t.assignedBy || t.user || ""); }
function commTo(t){
  if(isMsg(t)) return String(t.to||"")==="hr" ? T("人資","HR") : T("主管","Manager");
  return String(t.user||"");
}
// 對方是誰（畫面上要顯示的那個人）
function commPeer(t){ const me=currentUser(); return commFrom(t)===me ? commTo(t) : commFrom(t); }
// 最後一次有動靜是什麼時候 —— 排序用，新的在最上面
function commLastAt(t){
  const ms=taskMsgs(t);
  const last=ms.length?String(ms[ms.length-1].at||""):"";
  return [last, String(t.replyAt||""), String(t.ackAt||""), String(t.createdAt||""), String(t.date||"")]
    .filter(Boolean).sort().pop() || "";
}
// 這一則有沒有等我做的事（用來排序、標紅點）
function commWaitingMe(t){
  const me=currentUser();
  if(commScheduled(t)) return false;      // 還沒到那天，誰都不用急
  // 舊的「找主管／人資」：收訊方是角色不是名字，要另外問
  if(isMsg(t)){
    return String(t.user||"")===me ? (!msgOpen(t) && !t.seen)       // 對方回了，我還沒按知道了
                                   : msgOpen(t);                    // 發給我這個角色的，我還沒回
  }
  if(commTo(t)===me && !t.ack) return true;                         // 我還沒按收到
  if(isTracked(t) && commTo(t)===me && !t.done) return true;        // 派給我、還沒做完
  if(commFrom(t)===me && isTracked(t) && t.done && !taskArchived(t)) return true;  // 對方做完了，等我按 OK
  // 同事訊息：對方接收了、或回了話，就換我看完按 OK 收起來
  if(commFrom(t)===me && isP2P(t) && !taskArchived(t)
     && (t.ack || p2pReplied(t) || taskMsgs(t).some(m=>String((m&&m.by)||"")!==me))) return true;
  return false;
}
const isTracked=(t)=>isTask(t) && !!String(t.assignedBy||"").trim();
// 收合時只顯示前 N 個字（老闆指定 12 字），點開才看全文
const COMM_SNIP=12;
function commSnip(s){
  const t=String(s||"").replace(/\s+/g," ").trim();
  return t.length>COMM_SNIP ? t.slice(0,COMM_SNIP)+"…" : (t||T("（沒有內容）","(empty)"));
}
// 導覽列小紅點的數字：沒收起來、而且**等我做點什麼**的有幾則。
// 「有人傳訊給你」是最常見的一種，但等我按 OK 的、等我回的也一樣要提醒 ——
// 標準就一條：commWaitingMe()，跟「傳訊息」頁最上面那個「等你處理」是同一個數字，
// 兩邊對不起來的話使用者會不知道該信哪一個。
function commUnread(){
  try{
    if(VIEW_AS || !STATE || !currentUser()) return 0;
    return commList().filter(t=>!taskArchived(t) && commWaitingMe(t)).length;
  }catch(e){ return 0; }
}
// 從「每日工作」點「回覆」跳過來時，要打開的是哪一則
let COMM_OPEN="";
// 從一張卡跳到另一個分頁。只跳得到這個人本來就有的分頁 —— 沒有那一頁就講清楚，
// 不要切到一個空白畫面（v220，飛輪的卡片要互相跳）。
function goTab(k){
  if(!myTabs().some(t=>t[0]===k)){ toast("你沒有那一頁的權限",true); return false; }
  CUR_TAB=k; buildNav(); render(); return true;
}
function gotoComm(id){
  COMM_OPEN=String(id||"");
  // 跳到「那一則真的在的」分頁 —— 已經收起來的留在進行中頁會找不到，
  // 按了會像沒反應
  COMM_TAB = taskArchived(taskById(id)) ? "done" : "open";
  CUR_TAB="chat"; buildNav(); render();
  try{ requestAnimationFrame(()=>{
    const el=document.getElementById("comm_"+COMM_OPEN);
    if(el && el.scrollIntoView) el.scrollIntoView({block:"center"});
  }); }catch(e){}
}
// v184：預排的訊息（挑了未來的日期）——**那天之前收訊方看不到**。
// 不擋的話「預排」等於沒有：東西照樣立刻出現在對方畫面上，只是日期寫著未來。
// 發訊方自己看得到（要知道排出去了、也要能反悔），但標成「還沒送出」。
const commScheduled=(t)=>String((t&&t.date)||"")>today;
function commList(){
  const me=currentUser();
  return Object.values((STATE&&STATE.tasks)||{})
    .filter(t=>isComm(t) && commMine(t))
    .filter(t=>!(commScheduled(t) && commFrom(t)!==me))
    .sort((a,b)=>{
      const aw=commWaitingMe(a), bw=commWaitingMe(b);
      if(aw!==bw) return aw?-1:1;                                   // 等我做的排最前面
      return String(commLastAt(b)).localeCompare(String(commLastAt(a)));   // 其餘照最後動靜
    });
}
// 一則的標題列（收合時看到的就只有這一行）
function commRow(t){
  const me=currentUser();
  const out=commFrom(t)===me;
  const peer=commPeer(t);
  const c=personColor(peer||"");
  const tracked=isTracked(t);
  const arch=taskArchived(t);
  const n=taskMsgs(t).length;
  const wait=commWaitingMe(t);
  const sch = commScheduled(t)
    ? `<span class="pill wa" style="font-size:10px">${T(String(t.date||"").slice(5).replace("-","/")+" 才送出",
        "sends "+String(t.date||"").slice(5))}</span>` : "";
  const st = !tracked ? ""
    : arch ? `<span class="pill" style="font-size:10px">${T("已封存","Archived")}</span>`
    : t.done ? `<span class="pill ok" style="font-size:10px">${T("回報完成","Done")}</span>`
    : !t.ack ? `<span class="pill em" style="font-size:10px">${T("還沒看","Unopened")}</span>`
    : `<span class="pill wa" style="font-size:10px">${T("進行中","In progress")}</span>`;
  // 小小的 OK（老闆指定「要有小圖ok」）：只有派的人自己看得到、按得動。
  // v183：對方回報完成、正等我按的那一顆要**看得出來是一顆鍵**（.on）——
  // v182 把它做成透明線框，結果在一長串裡完全看不到（老闆：「如果完成要有
  // 完成可以按，沒有看見」）。還沒回報完成的維持淡的，那時候它不是重點。
  // 員工視角是唯讀預覽，按不動 —— 但要**畫出來**，不然預覽會看起來像功能不見了。
  // 我發出去的都收得起來（交辦、同事訊息都算）—— 老闆：「都會留在發訊方，
  // 直到發訊方按下「ok」才會封存起來」。收到的那一方沒有這顆鍵。
  const mayArchive = out && !isNotice(t) && (canArchiveTask(t) ||
    (VIEW_AS && (String(t.assignedBy||t.from||"")===currentUser())));
  const okBtn = !mayArchive ? ""
    : VIEW_AS
      ? `<button class="btn sm commok" disabled title="${T("員工視角是唯讀預覽","Read-only preview")}">OK</button>`
      : arch
        ? `<button class="btn sec sm commok" onclick="event.stopPropagation();archiveTask('${esc(jsEsc(t.id))}',false)"
             title="${T("放回還沒收的清單","Reopen")}">↩</button>`
        : `<button class="btn sm commok${t.done?" on":""}" onclick="event.stopPropagation();archiveTask('${esc(jsEsc(t.id))}',true)"
             title="${T("這件事我認可了，收起來","Archive — I'm happy with it")}">${t.done?T("完成","Done"):"OK"}</button>`;
  const head=`<div class="commhead">
      <span class="commdir" title="${out?T("我發的","Sent"):T("收到的","Received")}">${out?"↗":"↘"}</span>
      ${personChip(peer||T("（全體）","(everyone)"), "", null)}
      <span class="commtxt">${esc(commSnip(t.title))}</span>
      ${sch}${st}${n?`<span class="pill" style="font-size:10px">💬 ${n}</span>`:""}
      ${wait?`<span class="commdot" title="${T("等你處理","Needs you")}"></span>`:""}
      <span class="muted commwhen">${esc(String(commLastAt(t)).slice(5,16).replace("T"," "))}</span>
      ${okBtn}
    </div>`;
  const body=`<div class="commbody">
      <div style="font-size:13.5px;overflow-wrap:anywhere;white-space:pre-wrap">${linkify(t.title)}</div>
      ${tracked&&(t.report||"").trim()?`<div class="muted" style="font-size:12px;margin-top:4px">${T("處理狀況","Progress")}：${linkify(t.report)}</div>`:""}
      ${(commTo(t)===me && (tracked||isP2P(t)||isNotice(t)) && !t.ack)
        ? `<div style="margin-top:6px"><button class="btn sm" onclick="ackTask('${esc(jsEsc(t.id))}')">${T("收到","Got it")}</button></div>` : ""}
      ${/* v183：舊的「找主管／人資說一件事」整個收進這裡。那一種的回覆走 reply 欄位
            （不是留言串），所以要各自畫 —— 但**畫在同一個地方**，使用者不會知道
            底下有兩種資料形狀，那正是老闆要的「整合在一起」。 */''}
      ${/* 舊的同事訊息（v120～v182）回在 reply 欄位，不是留言串 —— 不畫出來的話
            那些回覆等於憑空消失。新的訊息一律走留言串。 */''}
      ${(isP2P(t) && p2pReplied(t))
        ? `<div style="margin-top:6px;font-size:13.5px"><b>${esc(dispName(t.user||""))}</b> ${T("回覆","replied")}
             <span class="muted" style="font-size:11px">${esc(String(t.replyAt||"").slice(5,16).replace("T"," "))}</span>：${linkify(t.reply)}</div>`
        : ""}
      ${(isMsg(t) && String(t.user||"")!==me && msgOpen(t))
        ? `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
             <input id="mr_${esc(jsEsc(t.id))}" placeholder="${T("回覆他…","Reply…")}" style="flex:1;min-width:150px"
               onkeydown="if(enterKey(event))msgReply('${esc(jsEsc(t.id))}')">
             <button class="btn sm" style="flex:none" onclick="msgReply('${esc(jsEsc(t.id))}')">${T("回覆","Reply")}</button></div>`
        : ""}
      ${(isMsg(t) && String(t.user||"")===me && !msgOpen(t))
        ? `<div style="margin-top:8px">
             <div style="font-size:13.5px"><b>${esc(dispName(t.replyBy||""))}</b> ${T("回覆","replied")}：${linkify(t.reply)}</div>
             ${t.seen?"":`<div style="margin-top:6px"><button class="btn sm" onclick="msgSeen('${esc(jsEsc(t.id))}')">${T("知道了","OK")}</button></div>`}</div>`
        : ""}
      ${(isMsg(t) && String(t.user||"")===me && msgOpen(t))
        ? `<div class="row" style="gap:6px;margin-top:8px;align-items:center;flex-wrap:wrap">
             <span class="muted" style="font-size:12px">${T("等對方回覆中…","Waiting for a reply…")}</span>
             <button class="btn sec sm" style="flex:none;padding:3px 9px" onclick="msgDel('${esc(jsEsc(t.id))}')">${T("收回","Withdraw")}</button></div>`
        : ""}
      ${/* v183：點開之後也要有得按。老闆說「沒有看見」—— 標題列那一顆很小，
            展開之後看的是內容，眼睛不會再回到那一行的最右邊去找它。 */''}
      ${(mayArchive && !arch && !VIEW_AS)
        ? `<div style="margin-top:8px"><button class="btn sm" onclick="archiveTask('${esc(jsEsc(t.id))}',true)"
             title="${T("這件事我認可了，收起來","Archive — I'm happy with it")}">${
             t.done?T("完成，收起來","Done — archive it"):T("我認可了，收起來","Archive it")}</button></div>` : ""}
      ${taskThread(t, true)}
    </div>`;
  // 手機上狀態藥丸會被藏起來（塞不下），改用左邊一條色帶表示 —— 資訊沒有消失
  const stCls = !tracked ? "" : arch ? "" : t.done ? " st-done" : !t.ack ? " st-new" : " st-doing";
  // 從「每日工作」按「回覆」跳過來的那一則要直接是打開的（見 gotoComm）
  const jumped = COMM_OPEN && COMM_OPEN===String(t.id||"");
  return `<details id="comm_${esc(String(t.id||""))}" class="commrow${arch?" arch":""}${stCls}${jumped?" jumped":""}"${
    jumped?" open":""}><summary>${head}</summary>${body}</details>`;
}
// v183（老闆指定）：「這裡的列表寫 今日新增、進行中、已完成」
//   new  今日新增 —— 今天才進來的（不管做完沒），一天的開頭先看這個
//   open 進行中   —— 還沒被按 OK 收起來的
//   done 已完成   —— 按過 OK 收起來的
let COMM_TAB="open";
function setCommTab(v){ COMM_TAB=v; render(); }
const commIsToday=(t)=>String(t.createdAt||t.date||"").slice(0,10)===today;
function viewChat(){
  const all=commList();
  const open=all.filter(t=>!taskArchived(t));
  const arch=all.filter(taskArchived);
  const fresh=all.filter(commIsToday);
  const list=COMM_TAB==="done"?arch:COMM_TAB==="new"?fresh:open;
  const wait=open.filter(commWaitingMe).length;
  const tab=(k,label,n)=>`<button class="vtab ${COMM_TAB===k?'on':''}" onclick="setCommTab('${k}')"><span>${label}</span> <span class="vtab-n">${n}</span></button>`;
  const tracks=commTracks();
  return `<h2>${T("傳訊息","Messages")}</h2>
  ${wait?`<div class="focusbar"><div><span class="fn warn">${wait}</span><span class="fl">${T("等你處理","Needs you")}</span></div>
    <div><span class="fn">${open.length}</span><span class="fl">${T("進行中","Open")}</span></div>
    <div><span class="fn">${arch.length}</span><span class="fl">${T("已收起","Archived")}</span></div></div>`:""}
  ${dashAssignTaskCard({title: T("傳訊息","Send a message"),
                        hint: tracks?T("你是主管／人資，所以你發的會變成對方的工作，做完你要按 OK 才收起來。",
                                       "You're a manager — what you send becomes their work, and only closes when you press OK.")
                                   :T("同事之間的訊息：對方看得到、可以一直來回，但不會變成他的工作。",
                                       "A colleague message — they can reply, but it won't become a task for them.")})}
  <div class="card">
    <b style="font-size:16px">${T("我的對話","My conversations")}</b>
    <div class="muted" style="font-size:12px;margin-top:4px">${T(
      "我發的和收到的都在這裡。收合時只看得到前 "+COMM_SNIP+" 個字 —— 點一下展開看全文、看圖、繼續回。",
      "Everything you sent and received. Tap a line to open the full thread.")}</div>
    <div class="vtabs" style="margin-top:8px">${tab("new",T("今日新增","New today"),fresh.length)}${tab("open",T("進行中","Open"),open.length)}${tab("done",T("已完成","Done"),arch.length)}</div>
    <div style="margin-top:6px">${list.map(commRow).join("")
      ||`<p class="muted" style="font-size:13px;margin:10px 0 0">${T("這一類目前沒有東西","Nothing here")}</p>`}</div>
  </div>
  ${/* v183：這三張本來散在「每日工作」跟「看板」上 —— 老闆：「找主管，找hr也是一種
        溝通呀，全部移到溝通去」。訊息相關的東西只留這一頁，其他頁一張都不留。 */''}
  ${dashAssignTrackCard()}
  ${p2pWatchCard()}
  ${asgDraftFold()}`;
}
function p2pWatchCard(){
  if(!["boss","manager"].includes(currentRole())) return "";
  const list=allP2P().sort(msgSort);
  if(!list.length) return "";
  const open=list.filter(m=>!p2pReplied(m));
  const rows=list.slice(0,30).map(m=>`<div style="padding:8px 0;border-bottom:1px solid var(--line)">
      <div style="font-size:13.5px"><b>${esc(dispName(m.from||""))}</b> → <b>${esc(dispName(m.user||""))}</b>
        <span class="muted" style="font-size:11px">${esc(String(m.createdAt||"").slice(5,16).replace("T"," "))}</span>
        <span class="pill ${p2pReplied(m)?'ok':(m.ack?'wa':'em')}" style="font-size:10px;margin-left:5px">${
          p2pReplied(m)?T("已回覆","Replied"):(m.ack?T("已收到","Opened"):T("未接收","Unopened"))}</span></div>
      <div style="font-size:13px;margin-top:3px;white-space:pre-wrap">${esc(m.title||"")}</div>
      ${p2pReplied(m)?`<div class="muted" style="font-size:12px;margin-top:3px">${T("回","Re")}：${esc(m.reply)}</div>`:''}
    </div>`).join("");
  return fold(T("同事之間的訊息","Messages between colleagues"), open.length||null,
    `<div>${rows}${list.length>30?`<p class="muted" style="font-size:12px;margin:6px 0 0">${T("只顯示最近 30 則","Showing the latest 30")}</p>`:''}</div>`, false);
}
// ── 同仁來訊（人資／主管）：沒有訊息就整張卡都不出現 ──
function msgInboxCard(){
  const list=msgsForMe(); if(!list.length) return "";
  const open=list.filter(msgOpen);
  const label=(m)=>m.to==="boss"?"給主管":"給人資";
  return `<div class="card"${open.length?' style="border-color:var(--gold)"':''}>
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">📨 同仁來訊</b>
      <span class="pill ${open.length?'em':'ok'}">${open.length?open.length+" 則待回覆":"都回覆了"}</span></div>
    ${list.map(m=>`<div style="margin-top:10px;padding-top:9px;border-top:1px dashed var(--line)">
      <div style="font-size:13.5px"><b>${esc(dispName(m.user))}</b>
        <span class="muted" style="font-size:11px">${esc(String(m.createdAt||"").slice(5,16).replace("T"," "))}${currentRole()==="boss"?"・"+label(m):""}</span></div>
      <div style="margin-top:3px">${esc(m.title)}</div>
      ${msgOpen(m)
        ? `<div class="row" style="gap:6px;margin-top:6px">
             <input id="mr_${m.id}" placeholder="回覆他…" style="flex:1;min-width:0" onkeydown="if(enterKey(event))msgReply('${m.id}')">
             <button class="btn sm" style="flex:none" onclick="msgReply('${m.id}')">回覆</button></div>`
        : `<div style="margin-top:4px;font-size:13px"><span class="muted">${esc(dispName(m.replyBy||""))} 回覆：</span>${esc(m.reply)}
             <span class="muted" style="font-size:11px">${esc(String(m.replyAt||"").slice(5,16).replace("T"," "))}</span></div>`}
    </div>`).join("")}
  </div>`;
}
// ── 預排工作提醒（折疊）：自己排給自己、排在未來的那些 ──
function futureTasksBody(){
  const list=myFutureTasks(); if(!list.length) return "";
  return list.map(t=>`<div class="todo">
    <span class="tkind">🗓</span>
    <div class="tmain"><div class="ttitle">${esc(t.title)}</div>
      <div class="tsub">${esc(String(t.date).slice(5))}（${weekdayZh(t.date)}）${t.assignedBy?"・"+T("主管交辦","Assigned"):""}</div></div>
    <div class="tact">
      <input type="date" value="${esc(t.date)}" min="${today}" style="width:auto;padding:4px 6px;font-size:12px" onchange="taskSetDate('${t.id}',this.value)">
      ${t.assignedBy?'':`<button class="btn sec sm" style="padding:3px 9px" onclick="delTask('${t.id}')">✕</button>`}
    </div></div>`).join("");
}
// ===================================================================
// 員工顯示順序（所有清單共用）：台灣（剪輯 → 行銷 → 客服 → 出貨 → 員工 → 人資）→ 海外一律排最後；同組內中文名在前、英文名在後
// 職位在台灣區裡的先後：剪輯 → 行銷 →（其餘）客服 → 出貨 → 員工 → 人資
const ROLE_ORDER={editor:0, mkt:1, pick:1.5, svc:2, ship:3, cs:4, manager:5, hr:6};
// 台灣（0）在前、巴基斯坦（1）在後
const regionRank=(role)=> role==="intl" ? 1 : 0;
function staffRank(u){
  const role = u.role||"editor";
  const byRegion = regionRank(role);
  const byRole   = ROLE_ORDER[role]!=null ? ROLE_ORDER[role] : 7;
  const byName   = /^[A-Za-z]/.test(String(u.name||"")) ? 1 : 0;   // 英文名字排後面
  return [byRegion, byRole, byName];
}
function staffSorted(list){
  return (list||[]).slice().sort((a,b)=>{
    const ra=staffRank(a), rb=staffRank(b);
    return (ra[0]-rb[0]) || (ra[1]-rb[1]) || (ra[2]-rb[2])
        || String(a.name).localeCompare(String(b.name),"zh-Hant");
  });
}
// 下拉選單的分組：剪輯 / 其他職位 / 巴基斯坦（順序即顯示順序）
// 依職位細分組（剪輯／行銷／選品行銷…）。下拉與交辦的勾選清單共用同一套 ——
// 各寫一份的話，之後新增職位一定會有一邊漏掉（v162 我就先漏了一次：
// 誤用了登入頁那套粗分區 staffByGroup，交辦清單的分組名整個不對）。
// 回傳 [{label, people}]，只留有人的組。
function staffRoleGroups(roles){
  const rs = roles || ["editor","intl"];
  const pool = staffSorted((STATE.users||[]).filter(u=>rs.includes(u.role||"editor")));
  const isEd=(u)=>(u.role||"editor")==="editor";
  // v174：這份分組現在也出現在員工自己的畫面上（交辦卡不再是主管專用），
  // 海外同仁看的是英文介面 —— 標題寫死中文會直接漏出去，所以一律走 T()。
  const groups=[
    [T("剪輯","Editing"),         isEd],
    [T("行銷","Marketing"),       u=>u.role==="mkt"],
    [T("選品行銷","Curation"),    u=>u.role==="pick"],
    [T("客服","Customer service"),u=>u.role==="svc"],
    [T("出貨","Shipping"),        u=>u.role==="ship"],
    [T("員工","Staff"),           u=>u.role==="cs"],
    [T("巴基斯坦","Pakistan"),    u=>u.role==="intl"],
    [T("經理人","Manager"),       u=>u.role==="manager"],
    [T("人資","HR"),              u=>u.role==="hr"],
  ];
  const used=new Set();
  return groups.map(([label,test])=>{
    const people=pool.filter(u=>!used.has(u.name) && test(u));
    people.forEach(u=>used.add(u.name));
    return {label, people};
  }).filter(g=>g.people.length);
}
function staffOptGroups(roles){
  return staffRoleGroups(roles).map(g=>
    `<optgroup label="${esc(g.label)}">${g.people.map(u=>`<option value="${esc(u.name)}">${esc(u.name)}</option>`).join("")}</optgroup>`
  ).join("");
}
// 分區塊：台灣先分兩排（做內容的／其餘），巴基斯坦自成一區排最後。
// 每一區列出屬於它的職位，之後要調哪個職位歸哪一排，改這裡就好。
// ⚠️ 每一個 STAFF_ROLES 裡的職位都必須落在某一區 —— 沒落在任何一區的人**登入頁上直接消失**。
//    v210 加了「設計師」沒有加進來，Jessica 就從登入頁不見了（老闆 2026-09-15 截圖抓到）。
//    smoke-v210 現在守著這一條：STAFF_ROLES 每一個職位都要在這張表裡出現一次。
const STAFF_GROUPS=[
  ["twmake", "台灣・剪輯行銷", "Taiwan · Editing & Marketing", ["editor","mkt","pick"]],
  ["twrest", "台灣・其他",     "Taiwan · Others",              ["svc","ship","cs","hr"]],
  ["pk",     "巴基斯坦",       "Pakistan",                     ["intl"]],
];
// 外包自成一區（v215，老闆：「外包的 統一一個群組」）。
// 外包不是職位、是旗標 —— 陳鋒是剪輯、Jessica 是設計師，都是外包。照職位分的話
// 他們散在兩區，而且看不出是外包。所以**先把外包抽出來**，其餘的再照職位分。
// ⚠️ 登入頁、看板分組、整區通知三個地方都走這一個函式。各寫一份的話，
//    哪天有人只改一邊，登入頁跟通知名單就對不起來。
const EXT_GROUP=["ext", "外包", "Contractors"];
function staffSections(pool){
  const out=[];
  STAFF_GROUPS.forEach(([key,zh,en,roles])=>{
    out.push({role:key, key, zh, en, roles, people:pool.filter(u=>!u.outsourced && roles.includes(u.role||"editor"))});
    // 外包排在台灣兩區後面、巴基斯坦前面（他們是台灣這邊的外包）
    if(key==="twrest") out.push({role:"ext", key:"ext", zh:EXT_GROUP[1], en:EXT_GROUP[2], roles:[],
      people:pool.filter(u=>u.outsourced && STAFF_ROLES.includes(u.role||"editor"))});
  });
  return out;
}
function staffByGroup(list){
  const pool = staffSorted(list || (STATE.users||[]).filter(u=>STAFF_ROLES.includes(u.role||"editor")));
  return staffSections(pool).filter(g=>g.people.length);
}
// HR 通知的收件對象代碼 → 職位清單。
// 支援 __all__、每個區塊（__twmake__／__twrest__／__pk__）與每個職位（__editor__…）。
// 認不出來的（例如直接選某個人的名字）回 null，由呼叫端當成單一收件人。
function noticeTargetRoles(who){
  if(who==="__all__") return STAFF_ROLES;
  const g=STAFF_GROUPS.find(([key])=>("__"+key+"__")===who);
  if(g) return g[3];
  const m=/^__(.+)__$/.exec(String(who||""));
  return (m && STAFF_ROLES.includes(m[1])) ? [m[1]] : null;
}
// 整區通知的收件人（名單，不是職位）。「全體外包」是旗標不是職位，職位解不出來，
// 所以這裡直接照 staffSections 的分區給名單 —— 畫面上列在哪一區，通知就發給那一區。
function noticeTargets(who){
  if(who==="__all__") return staffNamesSorted(STAFF_ROLES);
  const m=/^__(.+)__$/.exec(String(who||""));
  if(m){
    const g=staffByGroup().find(x=>x.key===m[1]);
    if(g) return g.people.map(u=>u.name);
    if(STAFF_ROLES.includes(m[1])) return staffNamesSorted([m[1]]);
    return [];
  }
  return who ? [who] : [];
}
function staffNamesSorted(roles){
  const rs = roles || ["editor","intl"];
  return staffSorted((STATE.users||[]).filter(u=>rs.includes(u.role||"editor"))).map(u=>u.name);
}
// ===================================================================
// 分區：台灣（中文源片＋蝦皮＋馬來西亞）／海外（英文＋泰文，巴基斯坦團隊做）
//
// 這裡有三個很容易混在一起的名詞，務必分清楚 ——
//   isSourceVid(v)  這是「源片」，不是版本殼
//   isVersion(v)    這是「版本殼」（蝦皮／馬來／英文／泰文）
//   zoneOfVideo(v)  這支屬於哪一「區」
// 程式裡原本有十幾處 `!v.locale && !v.channel`，看起來都一樣，其實絕大多數
// 是在問「這是不是源片」而不是「這是哪一區」。把蝦皮／馬來殼誤判成海外，
// 會讓它們從毛片庫存、指派清單、儀表板數字裡整批消失。
// ===================================================================
const ZONE_LABEL={tw:["台灣","Taiwan"], intl:["海外","Overseas"]};
// 這支影片屬於哪一區。三種情況分開看：
//   ① 有 locale（en/th）＝海外做的版本殼
//   ② 有 channel（shopee/ms）＝台灣做的版本殼 —— 版本殼不等於海外
//   ③ 都沒有＝源片，看它「原本是用什麼語言拍的」：泰文／英文＝海外的原創，
//      中文與馬來西亞＝台灣。（用泰文／英文拍的原創確實存在，v119 修正）
function zoneOfVideo(v){
  if(!v) return "tw";
  if(v.locale) return "intl";
  if(v.channel) return "tw";
  return zoneOfOrigLang(origLangOf(v));
}
// 「原本語言」對應到哪一區（源片與待認領池的分類共用這一份）
function zoneOfOrigLang(l){ return (l==="en"||l==="th") ? "intl" : "tw"; }
// 這個人看得到哪幾區。
//
// ⚠️ v142 起一律回傳 "both" —— 台灣與海外**不再互相看不到**。
//    新的做法是：一份腳本同時發給兩組人、兩邊各拍各的語言、毛片放進同一個池子，
//    任何人都挑得到任何一支去剪。語言變成「成品的屬性」，不再是「流程的牆」。
//
//    所以「區」現在只剩兩個用途，都不是權限：
//      ① 影片庫上方的中文／海外分頁 —— 那是**篩選器**，不是牆（curZone/ZONE_VIEW）
//      ② zoneOfVideo() 把一支片歸類到哪一邊 —— 給那個篩選器用的
//    函式留著沒有拿掉，是因為那兩個用途還在，而且哪天要恢復分區也只要改這裡。
function zoneOfUser(name){
  return "both";
}
// 舊版的判斷留在這裡當註解，方便對照：
//   boss/manager/hr → both；intl → intl；其餘 → tw
function myZone(){ return zoneOfUser(currentUser()); }
// 看不看得到「這個人」：管理層（zone 是 both）永遠看得到，其餘只看同區
function seesPerson(name){ const z=zoneOfUser(name); return z==="both" || seesZone(z); }
// ── 外包人員（v185，老闆指定）────────────────────────────────────────
// 老闆：「陳鋒（原李浩），這是外包的人員，不要讓他看到公司其他人的看板，和成效」
// 他照樣有自己的每日工作、自己那張卡、自己的出勤 —— 看不到的是**別人的**。
// 用 users 上的旗標，不是把名字寫死在程式裡：外包換人、多一個人，
// 在設定的成員管理勾一下就好，不用改程式重新部署。
// 這個名字是不是管理層（主管／人資／管理員）
function isMgmtName(n){
  const name=String(n||"");
  if(name===ADMIN_NAME) return true;                 // 管理員沒有 users 文件
  const u=(STATE&&STATE.users||[]).find(x=>x&&x.name===name);
  return !!(u && ["boss","manager","hr"].includes(u.role));
}
function isOutsourced(name){
  const n=String(name==null?currentUser():name);
  const u=(STATE&&STATE.users||[]).find(x=>x&&x.name===n);
  return !!(u && u.outsourced);
}
// 這個人要不要打卡（v211，老闆指定：「外包人員是不用打卡的，也不會出現在出勤畫面，
// 但可以對話」）。
//
// 外包不是我們的員工 —— 他沒有上下班時間，替他記遲到早退是假的數字，
// 而且會讓人資的出勤頁每天掛著一排永遠不會消失的「未打卡」。
//
// ⚠️ 規則只寫在這一個地方。打卡、出勤名單、下班匯報、異常提醒、手機打卡名單
//    全部問這個函式 —— 散成五份的話，改一個忘四個，而畫面上看不出來。
// ⚠️ 只擋出勤，**不擋對話**。老闆那句話的後半段就是這個：他照樣要能傳訊息。
function needsClock(name){ return !isOutsourced(name); }
function seesZone(z){ const m=myZone(); return m==="both" || m===z; }
function seesTW(){ return seesZone("tw"); }
function seesIntl(){ return seesZone("intl"); }
// 平台代碼屬於哪一區（月排程的平台選單、建立版本卡的線別都用它推）
function zoneOfPlat(k){ return (k==="en"||k==="th") ? "intl" : "tw"; }   // sunny 跟蝦皮／馬來同一側
// 「現在看的是哪一區」只有影片庫需要 —— 月排程與建立版本卡選了平台就等於選了區。
// 只有同時看得到兩區的人（管理員／經理人／人資）才會用到這個開關。
// null＝還沒自己選過，依職位給一個合理的預設。
// ⚠️ 這是**預設值**不是牆：海外預設落在海外那一份（他們的畫面是英文的），
//    但按一下就切得到台灣那一份 —— v142 之後兩邊互相看得到。
let ZONE_VIEW=null;
function curZone(){
  if(ZONE_VIEW==="tw"||ZONE_VIEW==="intl") return ZONE_VIEW;
  // v146：不再依職位給不同的預設。海外要看自己語言的片，按上面那個分頁就有；
  // 但「今天有什麼腳本可以拍」在台灣那一份裡，讓他們一進來只看到 14 支不合理。
  return "tw";
}
function setZoneView(z){ ZONE_VIEW=(z==="intl")?"intl":"tw"; VID_TAGS.clear(); VID_Q=""; render(); }
// 源片 vs 版本殼（跟「分區」是兩件事，不要混用）
function isVersion(v){ return !!(v && (v.locale||v.channel)); }
function isSourceVid(v){ return !!v && !v.locale && !v.channel; }
// 已封存：版本殼上片後就完成任務，不用再佔清單版面（資料仍留在資料庫）
function isArchived(v){ return isVersion(v) && (v.stage==="已上片" || (v.stage==="已完成" && String(v.publishedLink||"").trim())); }
// 上班計畫：自動帶出製作中影片（標天數）＋ 交辦工作 ＋ 下班匯報
// 不剪片的員工：本日工作只有交辦工作與每日匯報，完全不碰影片
function viewWorkCS(me){
  const tasks=myTasks();
  const nDone=tasks.filter(t=>t.done).length;
  const nAck=tasks.filter(t=>t.assignedBy&&!t.ack).length;
  const nNoReport=tasks.filter(t=>!t.done&&!(t.report||"").trim()).length;
  const nFuture=myFutureTasks().length;
  return `
  <h2>${T("每日工作","My Day")}（${esc(me)}）</h2>
  <div class="focusbar">
    <div><span class="fn ${tasks.length&&nDone<tasks.length?'warn':''}">${nDone}<i>/${tasks.length}</i></span><span class="fl">交辦完成</span></div>
    <div><span class="fn ${nAck?'warn':''}">${nAck}</span><span class="fl">待接收</span></div>
    <div><span class="fn ${nNoReport?'warn':''}">${nNoReport}</span><span class="fl">未回報</span></div>
  </div>
  ${workIssueCard()}
  ${todayListCard(tasks, [], ()=>"", ()=>"")}
  ${/* v183：交辦卡、交辦追蹤、同事來訊、找主管／人資、傳訊息給同事 —— 五張全部
        搬到「傳訊息」了。老闆：「你就新增了溝通，為什麼每日工作裡又有溝通…
        這不是說好要整合在一起嗎?」這一頁現在只留「今天要做什麼」。
        我的出勤也搬走了（跟看板放在一起）。 */''}
  ${fold(T("預排工作提醒","Reminders"), nFuture, futureTasksBody())}
  <div class="card" style="text-align:center">
    <div><button class="btn" style="font-size:16px;padding:14px 34px" onclick="clockOutReport()">${needsClock(currentUser())?"下班匯報":"今日回報"}</button></div>
  </div>`;
}
function viewWork(){
  const me = currentUser();
  if(NO_EDIT_ROLES.includes(currentRole())) return viewWorkCS(me);   // 行銷／客服／出貨／員工：只有交辦工作那一版
  const inProg = myInProgressCount(); const atLimit = false;   // 已取消同時支數上限（2026-07）；只顯示支數
  // 全員畫面一致（只分中/英介面）：台灣毛片＋蝦皮/馬來/EN/TH 版本全部合併同一份清單，小圖（蝦/馬/EN/TH）分辨
  // v160：依「這一列什麼時候出現在他頁面上」排，新的在上面。
  // 那個時間點就是 claimedAt —— 認領（/claim）跟主管指派都是從那一刻起這支
  // 才進他的清單。原本是由舊到新（先領的在上面），現在反過來。
  // 沒有 claimedAt 的排最後（資料不全，不知道什麼時候進來的）。
  // ⚠️ 已知的小洞：主管把已完成的片「退回重剪」時（reworkVideo）沒有重設
  //    claimedAt，所以那種片顯示的會是它**第一次**被認領的日子。
  //    正式資料現在一筆這種都沒有（查過），先不動寫入行為 —— 動了會連帶影響
  //    editDays（剪片速度 KPI）的定義。
  // 主管指派給我、但我還沒開始剪的：直接進「本日工作」。
  // v164 之前這些只出現在收合的「待認領」裡 —— 被指派的人要自己去點開才看得到，
  // 等於主管派了他也不知道。現在派了就會出現在他今天的清單上。
  const myAssigned = myAssignedVids();
  const mine = (STATE.videos||[]).filter(v=>(v.claimedBy===me||v.editor===me) && v.stage==="剪輯中")
    .sort((a,b)=>{ const ac=String(a.claimedAt||""), bc=String(b.claimedAt||"");
      if(!ac && !bc) return String(a.id).localeCompare(String(b.id));
      if(!ac) return 1; if(!bc) return -1;
      return bc.localeCompare(ac) || String(a.id).localeCompare(String(b.id)); });
  // 待剪池：指派給我的 ＋ 還沒指派的公用毛片/版本（別人被指派的不顯示）；指派給我的排前面
  // 待剪順序：依預排上片日期 過去→未來（沒填日期的排最後、再依編號）
  // 依分工過濾：一創只看毛片/原創、二創只看各平台語言版本（兩種都做的看全部）
  const pool = poolAll();
  const poolCnt = poolCntOf(pool);
  const poolShown = poolShownOf(pool);
  // 「這支是不是我的」：以剪輯人員為準；剪輯人員沒填時退回看認領人（避免完成後從自己的清單消失）
  const isMine=(v)=> v.editor===me || (!v.editor && v.claimedBy===me);
  const doneToday = (STATE.videos||[]).filter(v=>isMine(v) && isPublished(v) && String(v.finishedAt||"").slice(0,10)===today);
  // 我的剪輯工作 = 進行中(剪輯中) ＋ 今天完成的
  //   完成的用 isPublished（含「已上片」）：上片後階段會變成已上片，只認「已完成」會讓它整支消失。
  //   隔天自然不再出現（靠 finishedAt 是今天）；按過下班也照樣看得到今天做了什麼。
  const myDoneToday = (STATE.videos||[]).filter(v=>isMine(v) && isPublished(v) && v.stage!=="剪輯中" && String(v.finishedAt||"").slice(0,10)===today)
    .sort((a,b)=>String(a.finishedAt||"").localeCompare(String(b.finishedAt||"")));
  // 影片區的順序＝一個人該做的順序：
  //   ① 急件（不管認領了沒）② 手上正在剪的 ③ 指派給我、還沒開始的 ④ 今天完成的
  // 急件拉到最前面是刻意的：主管標它就是要它先被看到，埋在五支進行中的下面等於沒標。
  const myWork = []
    .concat(mine.filter(isUrgent), myAssigned.filter(isUrgent))
    .concat(mine.filter(v=>!isUrgent(v)))
    .concat(myAssigned.filter(v=>!isUrgent(v)))
    .concat(myDoneToday);
  const tasks = myTasks();
  const g=scheduleGlance();

  // 我的剪輯工作狀態按鈕：我作業中…→（按）編輯內容 ▶（進編輯畫面，存檔＝已完成）；平台/海外二創版走各自專屬編輯視窗/完成流程
  const workBtn=(v)=>{
    // 主管指派給我、還沒開始的：給認領鍵。認領才會開始計時，跟待認領池同一顆
    // （claimVid 對毛片／蝦皮／馬來／海外版本都通用）。
    if(v.stage==="待處理") return `<button class="btn sm" onclick="claimVid('${v.id}')"
      title="${T('按一下＝認領並開始剪（變剪輯中、開始計時）','Claim & start (timer begins)')}">${T('認領開始剪','Claim & start')}</button>`;
    if(v.stage==="已完成") return dispStage(v)==="待審核"
      ? `<button class="btn sm" disabled style="opacity:1;background:var(--amber);box-shadow:none">${T("待審核","In review")}</button>`
      : `<button class="btn sm" disabled style="opacity:1;background:var(--green);box-shadow:none">${T("剪輯完成","Done")}</button>`;
    if(v.channel&&CHANNELS[v.channel]) return `<button class="btn sec sm" onclick="openChModal('${v.channel}','${v.id}')">${T("編輯內容","Edit")}</button>
      <button class="btn sm" onclick="chFinish('${v.channel}','${v.id}')" title="${T("剪好了→標記完成（進入待審核），畫面留在這頁","Mark done (goes to In review) — you stay on this page")}">${T("完成","Done")} ✔</button>`;
    if(v.locale) return `<button class="btn sec sm" onclick="openIntlModal('${v.id}')">${T("編輯內容","Edit")}</button>
      <button class="btn sm" onclick="intlFinish('${v.id}')" title="${T("剪好了→標記完成（進入待審核），畫面留在這頁","Mark done (goes to In review) — you stay on this page")}">${T("完成","Done")} ✔</button>`;
    // 編輯內容：按「儲存修改」只存、留在原地；要結案再按「完成」→ 標記剪輯完成（畫面一律留在原本那頁）
    return `<button class="btn sec sm" onclick="openVideoModal('${v.id}',true,false)" title="${T("編輯內容（按「儲存修改」只存、留在這頁）","Edit content (Save keeps you here)")}">${T("編輯內容","Edit")}</button>
      <button class="btn sm" onclick="finishWork('${v.id}')" title="${T("剪好了→標記「剪輯完成」（進入待審核），畫面留在這頁","Mark done (goes to In review) — you stay on this page")}">${T("完成","Done")} ✔</button>`; };
  // 退回鍵：把認領的毛片/版本放回待剪清單重選
  const undoBtn=(v)=> v.stage!=="剪輯中" ? '' : (v.channel&&CHANNELS[v.channel])
    ? `<button class="btn sec sm" onclick="chUnclaim('${v.channel}','${v.id}')" title="${T("後悔了？退回待處理清單重選","Return to the to-do pool")}">${T("退回","Return")}</button>`
    : v.locale
      ? `<button class="btn sec sm" onclick="intlUnclaim('${v.id}')" title="${T("後悔了？退回海外待處理清單重選","Return to the to-do pool")}">${T("退回","Return")}</button>`
      : `<button class="btn sec sm" onclick="unclaimVid('${v.id}')" title="${T("後悔了？退回給大家重選","Return to the shared pool")}">${T("退回","Return")}</button>`;
  const rejCard=workReviewCard(me);

  // 今日焦點列：開頁一眼看到自己今天的狀態（缺口才轉紅）
  const nTaskDone=tasks.filter(t=>t.done).length;
  const focusBar=`<div class="focusbar">
    <div><span class="fn">${inProg}</span><span class="fl">${T("製作中","In progress")}</span></div>
    <div><span class="fn">${doneToday.length}</span><span class="fl">${T("今日完成","Done today")}</span></div>
    <div><span class="fn ${tasks.length&&nTaskDone<tasks.length?'warn':''}">${nTaskDone}<i>/${tasks.length}</i></span><span class="fl">${T("交辦完成","Tasks done")}</span></div>
    <div><span class="fn">${pool.length}</span><span class="fl">${T("待認領","To claim")}</span></div>
  </div>`;
  const nFuture=myFutureTasks().length;
  return `
  <h2>${T("每日工作","My Day")}${paren(esc(me))}</h2>
  ${focusBar}
  ${reviewSpotlightCard()}
  ${/* 卡片順序＝一天的工作順序：先看「有沒有事情在等我」，再做手上的，
        再去抓新的來剪；少用的一律摺疊放到下面，不佔畫面。 */''}
  ${workIssueCard()}
  ${rejCard}
  ${/* 上面那張只講今天要處理的；這一張是最近七天的盤點，預設收起來 */''}
  ${workRecent7Card(me)}

  ${todayListCard(tasks, myWork, workBtn, undoBtn)}

  ${fold(T("待認領","To claim"), pool.length, workPoolCard(pool, poolShown, poolCnt, me), !!POOL_Q||POOL_FILTER!=="all")}
  ${/* v190：指派毛片搬到「看板」了（跟 Regina 的同一個位置）——
        同一件事擺兩個地方，遲早會變成「我在哪一頁指派過？」 */''}
  ${lowStockCard()}

  ${fold(T("建立其他版本","Create a version"), null, createZoneCard())}
  ${/* v183：訊息相關的五張卡全部搬到「傳訊息」；我的出勤搬到「看板」。
        這一頁只留「今天要做什麼」。 */''}
  ${fold(T("預排工作提醒","Reminders"), nFuture, futureTasksBody())}
  ${fold(T("今天已完成","Finished today"), doneToday.length, doneToday.length
      ? doneToday.map(v=>`<div class="todo done"><span class="tkind">✓</span><div class="tmain">
          <div class="ttitle">${esc(vidTitle(v))}</div>
          <div class="tsub">${T("完成","Done")} ${esc(String(v.finishedAt||"").slice(11,16))}・${T("剪 ","")}${editDaysLabel(v)||"-"} ${T("天","d")}</div></div></div>`).join("")
      : "")}

  <div class="card" style="text-align:center">
    <div><button class="btn" style="font-size:16px;padding:14px 34px" onclick="clockOutReport()">${needsClock(currentUser())?T("下班匯報","Clock-out report"):T("今日回報","Daily report")}</button></div>
  </div>`
}
// 建立二創版本卡（整合原本的 蝦皮/馬來/海外 三個二創區分頁）：平台下拉切換來源清單
let WORK_ZONE="shopee";
function setWorkZone(z){ WORK_ZONE=z; render(); }
// 待認領快選：all=全部、tw=台灣毛片/原本、shopee/ms=平台殼、en/th=語言殼
let POOL_FILTER="all";
function setPoolFilter(k){ POOL_FILTER=k; poolFilter(); }
// v260（老闆指定）：「剪完等審的片，幫我加一個搜尋欄位」——這張卡不會過期
// （還沒審過的一律留著，見下面 workRecent7Card 的註解），久了會愈堆愈長，
// 要找特定一支只能用眼睛掃。做法照抄「待認領」那欄搜尋（poolFilter 那一套）：
// 邊打邊篩，只換清單跟清除鍵，不整頁重繪——不然這個折疊會被重繪收回去。
let WORK_Q="";
function setWorkQ(v){ WORK_Q=String(v||"").trim(); workFilter(); }
function workMatch(v){ if(!WORK_Q) return true; return qMatch(vidSearchText(v), WORK_Q); }
function workClearHTML(){ return WORK_Q?`<button class="btn sec sm" style="flex:none" onclick="document.getElementById('work_q').value='';setWorkQ('')">${T("清除","Clear")}</button>`:""; }
// 待認領的搜尋（v86）：影片變多了，快選分類之外還要能直接找
let POOL_Q="";
// 邊打邊篩（比照影片庫）：只重畫待認領那張卡的內容，不整頁重繪 ——
// 整頁重繪會把「待認領」折疊收回去（要再點一次才看得到結果），游標也會跳出搜尋框。
function setPoolQ(v){ POOL_Q=String(v||"").trim(); poolFilter(); }
// 待認領池：指派給我的 ＋ 還沒指派的公用毛片/版本（別人被指派的不顯示）
// 依分工過濾：一創只看毛片/原創、二創只看各平台語言版本（兩種都做的看全部）
// 還沒拍的（只有文案）不放進來：認領了也沒毛片可剪
// 排序：預排上片日期 過去→未來（沒填日期的排最後、再依編號）
// 待認領池 ＝ **還沒指派給任何人**的毛片／版本。
// ⚠️ v164 起「指派給我的」不在這裡了 —— 它們改成直接進「本日工作」（見 myAssigned）。
//    以前兩邊都放，等於同一支片在同一頁出現兩次；而且被指派的人要自己去點開
//    收合的「待認領」才看得到主管派給他的東西，等於沒派。
function poolAll(){
  const zoneOK=(v)=> seesZone(zoneOfVideo(v));
  return (STATE.videos||[]).filter(v=>zoneOK(v) && v.stage==="待處理" && !vidNotShot(v) && !v.assignedTo)
    // 急件排最前面（主管標的＝要它先被做）；其餘照預排上片日，沒排的沉到最後
    .sort((a,b)=>{ const ad=a.scheduledDate?String(a.scheduledDate).slice(0,10):"9999"; const bd=b.scheduledDate?String(b.scheduledDate).slice(0,10):"9999";
      return (isUrgent(b)?1:0)-(isUrgent(a)?1:0) || ad.localeCompare(bd) || String(a.id).localeCompare(String(b.id)); });
}
// 主管指派給我、我還沒開始剪的。條件跟待認領池一模一樣，只差在「指派給我」——
// 兩邊合起來就是原本的 poolAll，一支都不會漏掉、也不會重複。
function myAssignedVids(){ const me=currentUser();
  const zoneOK=(v)=> seesZone(zoneOfVideo(v));
  return (STATE.videos||[]).filter(v=>zoneOK(v) && v.stage==="待處理" && !vidNotShot(v) && v.assignedTo===me)
    .sort((a,b)=>{ const ad=a.scheduledDate?String(a.scheduledDate).slice(0,10):"9999"; const bd=b.scheduledDate?String(b.scheduledDate).slice(0,10):"9999";
      return (isUrgent(b)?1:0)-(isUrgent(a)?1:0) || ad.localeCompare(bd) || String(a.id).localeCompare(String(b.id)); });
}
function poolCatList(){ return [["all",T("全部","All")]]
  .concat(seesTW()  ? [["tw",T("中文毛片","Chinese raw")],["shopee",T("蝦皮","Shopee")],["ms",T("馬來西亞","Malaysia")]] : [])
  .concat(seesIntl()? [["en",T("英文","English")],["th",T("泰文","Thai")]] : []); }
// 快選上的數字跟著搜尋一起變 —— 搜「珠寶」時就看得出各類各有幾支符合
function poolCntOf(pool){ const hit=(pool||[]).filter(poolMatch);
  const c={all:hit.length}; hit.forEach(v=>{ const k=poolCat(v); c[k]=(c[k]||0)+1; }); return c; }
function poolShownOf(pool){ return (POOL_FILTER==="all"?(pool||[]):(pool||[]).filter(v=>poolCat(v)===POOL_FILTER)).filter(poolMatch); }
// 只換掉待認領卡裡會變的四塊（數量徽章／快選數字／清除鍵／清單），折疊維持展開、游標留在搜尋框
function poolFilter(){
  const list=document.getElementById("pool_list"); if(!list){ render(); return; }
  const pool=poolAll(), shown=poolShownOf(pool), me=currentUser();
  list.innerHTML=poolRowsHTML(shown);
  const n=document.getElementById("pool_n");
  if(n){ n.textContent=poolCountLabel(pool, shown); n.className="pill "+(shown.length?"ok":"wa"); }
  const tabs=document.getElementById("pool_tabs"); if(tabs) tabs.innerHTML=poolTabsHTML(poolCntOf(pool));
  const clr=document.getElementById("pool_clear"); if(clr) clr.innerHTML=poolClearHTML();
  const wrap=document.getElementById("pool_wrap");
  if(wrap){ wrap.style.maxHeight=shown.length>5?"300px":""; wrap.style.overflowY=shown.length>5?"auto":""; }
}
// 比對片名、編號、來源、標籤、平台／語言 —— 剪輯記得哪個字就能找到
function poolMatch(v){
  if(!POOL_Q) return true;
  return qMatch(vidSearchText(v), POOL_Q);   // 跟影片庫同一份欄位清單
}
// 待認領池的快選分類。源片沒有 locale，要看「原本語言」才知道它是中文毛片還是海外原創
function poolCat(v){
  if(v.channel&&CHANNELS[v.channel]) return v.channel;
  if(v.locale) return v.locale;
  const l=origLangOf(v); return zoneOfOrigLang(l)==="intl" ? l : "tw";
}
function createZoneCard(){
  // 全員相同：四個二創排程線合在同一個選單（蝦皮／馬來西亞／英文／泰文），任何人都能新增任一線
  const zones=[["shopee",T("蝦皮","Shopee")],["ms",T("馬來西亞","Malaysia")],["sunny","Boss Sunny"],["en",T("英文 TikTok","English (TikTok)")],["th",T("泰文 TikTok","Thai (TikTok)")]]
    .filter(([k])=>seesZone(zoneOfPlat(k)))
    // v261（老闆指定）：「二創版本現在只能做蝦皮跟馬來影片的版本，改成不限版本——
    // 預防溱姐想要臨時增加什麼版本的二創就可以馬上分派給剪輯師處理，讓系統上也能有
    // 資料可以做紀錄」。上面五條線都是「自己挑、自己做」，綁死在固定平台（各自有
    // 帳號、排程、日目標）；溱姐要的是「不管什麼版本，先指派給剪輯、系統留紀錄」——
    // 那正是既有的「二創流程」（openRmkPlan，channel="remake"）在做的事：
    // 片名自取、不綁平台、直接指定剪輯，而且第幾次做（二創/三創/四創…）系統自己算，
    // 一直都有，只是入口被藏在「選品」「成效排行」兩個頁面，溱姐/老闆平常不會點進去。
    // 這裡加一個入口，沒有重做一套——共用同一條寫入路徑。
    // 只有排得動工作的人（canPlanRemake）看得到：這是「指派給別人」，不是「自己挑來做」。
    .concat(canPlanRemake()?[["remake",T("其他／自訂版本（指派給剪輯）","Other / custom version (assign)")]]:[]);
  if(!zones.length) return "";   // 這個人沒有任何一條線可以建（fold 收到空字串就整塊不出現）
  if(!zones.some(z=>z[0]===WORK_ZONE)) WORK_ZONE=zones[0][0];
  const sel=`<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
    <b style="font-size:16px">${T("建立二創版本","Create a version")}</b>
    <select onchange="setWorkZone(this.value)" style="width:auto;min-width:190px">
      ${zones.map(([k,l])=>`<option value="${k}" ${WORK_ZONE===k?'selected':''}>${esc(l)}</option>`).join("")}
    </select>
    </div>`;
  // ⚠️ 這張卡的來源清單是「所有舊片」—— 實測 321 支就是 3110 個 DOM 節點，
  // 佔掉剪輯整頁的 77%。而且每次有人改任何東西、全公司的畫面都要重畫一次，
  // 每次都得把這幾千個節點重排一遍。清單不能截斷（v121：要動手處理的清單一律不截斷），
  // 所以改成收起來 —— 打開的那一刻才畫（見 lazyFill）。要挑片的人才付這個成本。
  const K="work.mkver", open=foldIsOpen(K, false);
  const isIntl=(WORK_ZONE==="en"||WORK_ZONE==="th");
  const isRmkMk=WORK_ZONE==="remake";
  const pool=isIntl?intlSourcePool():isRmkMk?lineSourcePool():chSourcePool();
  const listId=isIntl?"intl_list":isRmkMk?"rmk_mk_list":(CHANNELS[WORK_ZONE].pfx+"_list");
  const qId=isIntl?"intl_q":isRmkMk?"rmk_mk_q":(CHANNELS[WORK_ZONE].pfx+"_q");
  const qVal=isIntl?INTL_Q:isRmkMk?RMK_MK_Q:CH_Q[WORK_ZONE];
  const onIn=isIntl?"INTL_Q=this.value;intlFilter()"
             :isRmkMk?"RMK_MK_Q=this.value;rmkMkFilter()"
             :`CH_Q['${WORK_ZONE}']=this.value;chFilter('${WORK_ZONE}')`;
  const body=`<details class="fold" ${foldState(K,false)} data-lazy="${esc(WORK_ZONE)}" style="margin-top:10px">
      <summary>${T("挑一支舊片來做","Pick an old video")}<span class="n">${pool.length}</span></summary>
      <input id="${qId}" placeholder="🔍 ${T("搜尋片名／編號","Search title / code")}" value="${esc(qVal||"")}" oninput="${onIn}" style="width:100%;max-width:360px;margin:10px 0">
      <div id="${listId}" class="${pool.length>8?'vidscroll':''}">${open?(isIntl?intlLibRows(WORK_ZONE):isRmkMk?rmkMkLibRows():chLibRows(WORK_ZONE)):""}</div>
    </details>`;
  return `<div class="card" style="margin-top:16px">${sel}${body}</div>`;
}
// v261：「其他／自訂版本」的清單——跟蝦皮／馬來那份共用同一個來源池
// （lineSourcePool，已完整上傳的中文舊片），但按下去不是「自己領」，是開
// openRmkPlan 直接指派給指定的剪輯（片名自取、不綁平台、第幾創系統自己算）。
let RMK_MK_Q="";
function rmkMkFilter(){ const el=document.getElementById("rmk_mk_list"); if(el) el.innerHTML=rmkMkLibRows(); }
function rmkMkLibRows(){
  const q=String(RMK_MK_Q||'').toLowerCase().trim();
  let src=lineSourcePool();
  if(q) src=src.filter(v=>qMatch([v.name,v.rawName,v.finalTitle,v.code].join("  "), q));
  src.sort((a,b)=>String(b.updatedAt||b.finishedAt||"").localeCompare(String(a.updatedAt||a.finishedAt||"")));
  if(!src.length) return `<div class="emptyState"><span class="es-mk">✦</span>${T("目前沒有可以排二創的影片（要是完整已上傳的舊片）。","No videos available yet — they must be fully published.")}</div>`;
  return src.map(v=>{
    const zhTitle=stripHash(v.name||v.rawName)||"(未命名)";
    const kids=remakesOfSrc(v.id);
    const chips=kids.map(k=>`<span class="pill ${(k.published||k.stage==='已完成')&&dispStage(k)!=='待審核'?'ok':'wa'}" style="cursor:pointer;font-size:11px"
        onclick="editVideo('${k.id}')" title="${esc(k.editor||k.claimedBy||k.assignedTo||'')}">${esc(rmkOrdLabel(k))} · ${esc(k.editor||k.claimedBy||k.assignedTo||'')||T('未指定','unassigned')}</span>`).join(" ");
    const prodChips=(v.products||[]).filter(p=>p&&p.name).map(p=>`<span class="tag">${esc(p.name)}</span>`).join(" ");
    return `<div class="ilib-card">
      <div style="min-width:0;flex:1">
        <div class="ilib-zh">${esc(zhTitle)} <span class="ilib-code">${esc(vidCode(v))}</span></div>
        ${prodChips?`<div class="ilib-meta">${prodChips}</div>`:''}
        ${chips?`<div class="ilib-meta">${chips}</div>`:''}
      </div>
      <div class="ilib-actions">
        <div class="row" style="gap:6px;align-items:center;width:100%">
          <button class="btn sm" style="flex:1" onclick="openRmkPlan('${v.id}')">${PLUS()} ${T("排"+rmkOrdLabelOfN(kids.length+1),"Assign version (#"+(kids.length+1)+")")}</button>
        </div>
      </div>
    </div>`;
  }).join("");
}
// 下班匯報：自動彙整今日完成上架 ＋ 交辦工作狀況；確認後打下班卡並回登入頁
function clockOutReport(){
  if(VIEW_AS){ toast("員工視角為唯讀預覽，無法代為下班打卡",true); return; }
  // ⚠️ v212 第一版把這顆鍵對外包整個藏掉 —— 老闆當天就抓到：「以前員工有一個下班回報
  //    的選項不見了，他是外包員工」。這顆鍵其實做兩件事：列今天做了什麼（回報）＋
  //    寫下班卡（打卡）。外包不打卡，**但他每天照樣要回報**。拆開：外包走「只回報」。
  const clock=needsClock(currentUser());
  const me=currentUser();
  const doneVids=(STATE.videos||[]).filter(v=>v.editor===me && isPublished(v) && String(v.finishedAt||"").slice(0,10)===today);
  const wip=(STATE.videos||[]).filter(v=>(v.claimedBy===me||v.editor===me) && v.stage==="剪輯中");
  const tasks=myTasks();
  const isCS=currentRole()==="cs";
  const body=`
    ${isCS?'':`<div class="card" style="background:var(--panel2)"><b>${T("今日完成上架","Done today")}（${doneVids.length}）</b>
      ${doneVids.length?doneVids.map(v=>`<div style="margin-top:6px">• ${esc(vidTitle(v))} <span class="pill ok" style="font-size:10px">${T("已完成","Done")}</span> <span class="muted" style="font-size:12px">${T("剪 "+editDaysLabel(v)+" 天",editDaysLabel(v)?editDaysLabel(v)+" day(s)":"")}</span></div>`).join("")
        :`<p class="muted" style="margin:6px 0 0">${T("今日尚無完成上架","Nothing finished today")}</p>`}
      ${wip.length?`<p class="muted" style="font-size:12px;margin:8px 0 0">${T("尚有 "+wip.length+" 支製作中（未完成，保留至明天）",wip.length+" still in progress (kept for tomorrow)")}</p>`:''}
    </div>`}
    <div class="card" style="background:var(--panel2)"><b>${T("交辦工作","Tasks")}（${tasks.filter(t=>t.done).length}/${tasks.length}）</b>
      ${tasks.length?tasks.map(t=>`<div style="margin-top:6px">• ${esc(t.title)} ${t.done?`<span class="pill ok" style="font-size:10px">${T("已完成","Done")}</span>`:`<span class="pill em" style="font-size:10px">${T("未完成","Not done")}</span>`}${t.report?` <span class="muted" style="font-size:12px">— ${esc(t.report)}</span>`:''}</div>`).join("")
        :`<p class="muted" style="margin:6px 0 0">${T("今日無交辦工作","No tasks today")}</p>`}
    </div>`;
  showModal(clock?T("下班匯報","Clock-out report"):T("今日回報","Daily report"), body, async ()=>{
    // 外包：回報看完就結束，**不寫班表**。
    if(!clock){ closeModal(); toast(T("辛苦了，今天的回報收到了","Great work — report received")); setTimeout(showGoodbye,300); return true; }
    // 沒有真的寫進去就不能把人登出 —— 他會以為自己下班了，隔天才發現沒有紀錄
    if(!await doClockOut()){
      toast(T("下班沒有記錄成功，可能是網路斷了。確認有網路之後再按一次；一直不行請跟主管說一聲。",
              "Clock-out didn't save — you may be offline. Check your connection and press it again."), true);
      return false; }
    closeModal(); toast(T("辛苦了，已下班 ","Great work — clocked out")); setTimeout(showGoodbye,300); return true;
  }, clock?T("確認下班","Confirm clock-out"):T("送出回報","Send report"));
}
// 回傳「有沒有真的寫進資料庫」。
// 以前這裡把所有錯誤吞掉，外面照樣說「辛苦了，已下班」然後把人登出 ——
// 寫失敗的人根本沒有下班紀錄，卻完全不知道。這是「無法下班」最惡劣的一種：它裝作成功。
async function doClockOut(){
  if(!window.DB) return false;
  // 外包沒有班表要寫。這裡回 false 是對的：**沒有寫、也不該寫**，呼叫的人不准把它當成功。
  // （clockOutReport 對外包根本不會走到這裡；這一行是擋直接呼叫的。）
  if(!needsClock(currentUser())) return false;
  let id, env;
  try{ refreshToday(); id=shiftId(currentUser(),today); env=punchEnv(); }catch(e){ return false; }
  try{
    if(myShift()) await window.DB.update("shifts",id,{clockOut:nowIso(), outDev:env.dev, outDevUA:env.ua, outMobile:env.mobile, autoOut:false});
    else await window.DB.set("shifts",id,{id,user:currentUser(),date:today,clockIn:nowIso(),clockOut:nowIso(),
      inDev:env.dev,inDevUA:env.ua,inMobile:env.mobile,outDev:env.dev,outDevUA:env.ua,outMobile:env.mobile,autoOut:false});
  }catch(e){ return false; }
  // 以下是加分項：記不記得住裝置、拿不拿得到座標，都不影響「已經下班」這件事
  try{ rememberDevice(currentUser(), env); }catch(e){}
  try{ grabGeo().then(g=>{ if(g) window.DB.update("shifts", id, {outGeo:g}).catch(()=>{}); }); }catch(e){}
  return true;
}
// ===================================================================
// 出勤：班表設定、打卡環境記錄、遲到早退計算、月報表
// 打卡「只記錄不擋」—— 記下裝置、是不是手機、GPS 座標與離公司多遠，
// 報表上標出異常，由人資自己判斷。沒有任何一種網頁打卡擋得住有心作弊。
// ===================================================================
const DEF_WORK={start:"09:00", end:"18:00", grace:10};
// 這台裝置的代碼：同一台裝置幫好幾個人打卡時，報表上看得出來
// localStorage 不是永遠都能用（無痕模式、封鎖第三方儲存、空間滿了都會丟例外）。
// 這裡是打卡的必經之路，寧可拿一個記不住的臨時代碼，也不能讓整個下班流程炸掉。
function deviceId(){
  let d=null;
  try{ d=localStorage.getItem("ecdr_dev"); }catch(e){}
  if(!d){ d=Math.random().toString(36).slice(2,8).toUpperCase();
          try{ localStorage.setItem("ecdr_dev",d); }catch(e){} }
  return d;
}
function isMobileUA(){ return /Mobi|Android|iPhone|iPad|iPod/i.test((navigator&&navigator.userAgent)||""); }
// 裝置摘要：作業系統＋瀏覽器。裝置代碼存在瀏覽器裡，清快取就會變；
// 這串摘要不會變，人資對照時看得出「還是同一台 Windows 的 Chrome」還是真的換機器了。
function devUA(){
  const u=(navigator&&navigator.userAgent)||"";
  const os = /Windows/i.test(u)?"Windows" : /Mac OS X|Macintosh/i.test(u)?"Mac" : /iPhone|iPad|iPod/i.test(u)?"iPhone/iPad"
           : /Android/i.test(u)?"Android" : /Linux/i.test(u)?"Linux" : "其他";
  const br = /Edg\//i.test(u)?"Edge" : /OPR\//i.test(u)?"Opera" : /Chrome\//i.test(u)?"Chrome"
           : /Firefox\//i.test(u)?"Firefox" : /Safari\//i.test(u)?"Safari" : "其他";
  return os+"・"+br;
}
// 這台裝置是不是這個人用過的？沒有就是「陌生裝置」
function knownDevices(name){
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===name)||{};
  return Array.isArray(u.devices)?u.devices:[];
}
function isKnownDevice(name, id){ return knownDevices(name).some(d=>d&&d.id===id); }
// 第一次看到的裝置就自動記起來（不用核准；人資在出勤頁會看到「換了新裝置」的提醒）
function rememberDevice(name, env){
  if(!window.DB || isKnownDevice(name, env.dev)) return Promise.resolve(false);
  const rec={id:env.dev, ua:env.ua, mobile:env.mobile, firstAt:nowIso()};
  return dbArrayAdd("users", name, "devices", rec, ()=>{
    const cur=knownDevices(name).concat([rec]);
    return window.DB.update("users", name, {devices:cur});
  }).then(()=>true).catch(()=>false);
}
// 變動工時：沒有固定上下班時間，所以不判遲到早退，只記上下班與工時。
// 人資屬於變動工時（他要配合面試、勞健保、外出辦事），管理員可以在設定裡改。
function isFlexUser(u){ return !!(u && (u.flexHours!=null ? u.flexHours : u.role==="hr")); }
// 全公司一套班表，個人可以有例外
function workHoursOf(name){
  const s=(STATE&&STATE.settings)||{};
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===name)||{};
  return { start: u.workStart || s.workStart || DEF_WORK.start,
           end:   u.workEnd   || s.workEnd   || DEF_WORK.end,
           grace: (s.lateGraceMin!=null? +s.lateGraceMin : DEF_WORK.grace),
           custom: !!(u.workStart||u.workEnd),
           flex: isFlexUser(u) };
}
// 出勤從哪一天開始算：以「他自己設好密碼」那天為準（pwAt）。
// 正式啟用前的打卡留著當參考，但不判遲到早退。
// 管理員另外可以在設定填一個全公司起算日，兩者取比較晚的那一天。
function attendStartOf(name){
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===name)||{};
  const s=(STATE&&STATE.settings)||{};
  const mine=String(u.pwAt||"").slice(0,10), all=String(s.attendStart||"").slice(0,10);
  if(mine&&all) return mine>all?mine:all;
  return mine||all||null;     // 都沒有＝還沒開始算
}
function attendCounted(sh){
  if(!sh||!sh.date) return false;
  const st=attendStartOf(sh.user);
  return !!st && String(sh.date)>=st;
}
function hhmmToMin(t){ const m=String(t||"").match(/^(\d{1,2}):(\d{2})/); return m? (+m[1]*60 + +m[2]) : null; }
function minToHm(m){ if(m==null) return "—"; const s=m<0?"-":""; m=Math.abs(m); return s+(Math.floor(m/60)?Math.floor(m/60)+"h":"")+(m%60)+"m"; }
// 兩點距離（公尺）
function distM(a,b){
  if(!a||!b||a.lat==null||b.lat==null) return null;
  const R=6371000, r=x=>x*Math.PI/180;
  const dLat=r(b.lat-a.lat), dLng=r(b.lng-a.lng);
  const h=Math.sin(dLat/2)**2 + Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(dLng/2)**2;
  return Math.round(2*R*Math.asin(Math.sqrt(h)));
}
// 取 GPS：拿不到就算了，絕不擋住打卡
function grabGeo(){
  return new Promise(res=>{
    if(!navigator.geolocation) return res(null);
    let done=false; const fin=(v)=>{ if(!done){ done=true; res(v); } };
    setTimeout(()=>fin(null), 6000);
    try{ navigator.geolocation.getCurrentPosition(
      p=>fin({lat:+p.coords.latitude.toFixed(6), lng:+p.coords.longitude.toFixed(6), acc:Math.round(p.coords.accuracy||0)}),
      ()=>fin(null), {enableHighAccuracy:false, timeout:5500, maximumAge:60000}); }catch(e){ fin(null); }
  });
}
// 打卡時記下的環境
function punchEnv(){ return {dev:deviceId(), ua:devUA(), mobile:isMobileUA()}; }
// 一筆班次的出勤判讀
function attendOf(sh){
  if(!sh||!sh.clockIn) return {in:null,out:null,work:null,late:0,early:0,none:true};
  const wh=workHoursOf(sh.user);
  const inMin=hhmmToMin(String(sh.clockIn).slice(11,16));
  const outMin=sh.clockOut? hhmmToMin(String(sh.clockOut).slice(11,16)) : null;
  const sMin=hhmmToMin(wh.start), eMin=hhmmToMin(wh.end);
  // 沒列入計算（正式啟用前）或變動工時 → 只留時間與工時，不判遲到早退
  const judge=attendCounted(sh) && !wh.flex;
  const late=(judge&&inMin!=null&&sMin!=null)? Math.max(0, inMin-sMin-wh.grace) : 0;
  const early=(judge&&outMin!=null&&eMin!=null)? Math.max(0, eMin-outMin) : 0;
  const work=(inMin!=null&&outMin!=null)? Math.max(0,outMin-inMin) : null;
  return {in:sh.clockIn, out:sh.clockOut||"", work, late, early, none:false,
          counted:attendCounted(sh), flex:wh.flex,
          auto:!!sh.autoOut, manual:!!sh.manualBy, manualBy:sh.manualBy||"", manualNote:sh.manualNote||"",
          dev:sh.inDev||"", devUA:sh.inDevUA||"", mobile:!!sh.inMobile,
          newDev:!!sh.inNewDev, geo:sh.inGeo||null};
}
// 打卡地點離公司多遠（沒設公司座標就不算）
function officeDist(geo){
  const o=(STATE&&STATE.settings&&STATE.settings.officeGeo)||null;
  if(!o||o.lat==null||!geo) return null;
  return distM(geo,o);
}
// 昨天以前忘了打下班的，登入時自動補起來（標記為系統補登，報表上看得出來）
async function autoCloseOpenShifts(){
  if(VIEW_AS || !window.DB) return;
  const me=currentUser(); if(!me) return;
  const open=Object.values((STATE&&STATE.shifts)||{})
    .filter(s=>s&&s.user===me&&s.clockIn&&!s.clockOut&&String(s.date||"")<today);
  const wh=workHoursOf(me);
  // 這支是登入時的背景補登，不跳 toast（開機就彈一則系統訊息只會嚇到人）；
  // 但失敗也不能無聲無息 —— 寫進操作紀錄。反正沒補成功的下次登入還會再補一次。
  const r=await bulkRun(open, s=>window.DB.update("shifts", s.id,
    {clockOut:String(s.date)+"T"+wh.end+":00", autoOut:true}));
  if(r.failed) logA("自動補下班失敗 "+r.failed+" 筆", me);
}
// ── 手動補登出勤（v149）──────────────────────────────────────
//
// 為什麼要有這個：打卡是靠員工自己的瀏覽器寫的。網路不通的時候那筆會卡在他那台
// （他自己看得到、伺服器上沒有），真的掉了就沒有人救得回來 —— 在這之前整個系統
// 寫得到出勤的只有三個地方：自己打上班、自己打下班、系統自動補下班。
// 出勤是算薪水的依據，不能有「壞了只能認了」的東西。
//
// 兩個原則：
//   ① 一定要留痕跡。補登過的紀錄永遠標著「人工補登」，寫明是誰補的、為什麼補。
//      出勤資料被人改過而看不出來，比不能改更糟。
//   ② 原因必填。事後要查得出這一筆為什麼長這樣。
function canFixAttend(){ return ["boss","hr"].includes(currentRole()); }
// 時間格式檢查。hhmmToMin 只負責解析、不管範圍（"25:99" 它也算得出數字），
// 而補登的時間是人手動打進去的 —— 要真的擋。
function validHm(t){ const m=String(t||"").match(/^(\d{1,2}):(\d{2})$/);
  return !!m && +m[1]>=0 && +m[1]<=23 && +m[2]>=0 && +m[2]<=59; }
function attManualPill(sh){
  const by=String((sh&&sh.manualBy)||"").trim(); if(!by) return "";
  const note=String((sh&&sh.manualNote)||"").trim();
  const at=String((sh&&sh.manualAt)||"").slice(0,16).replace("T"," ");
  return ` <span class="pill em" style="font-size:10px" title="${esc(dispName(by)+" 補登"+(at?("／"+at):"")+(note?("："+note):""))}">人工補登</span>`;
}
function attFixBtn(name, date){
  if(!canFixAttend()) return "";
  const has=!!((STATE&&STATE.shifts)||{})[shiftId(name,date)];
  return `<button class="btn sec sm" style="padding:3px 9px;font-size:12px"
    onclick="attFix('${esc(jsEsc(name))}','${esc(date)}')">${has?"修改":"補登"}</button>`;
}
// 補登任一天：個人明細只列得出「已經有紀錄」的日子 —— 整天完全沒紀錄的過去日期
// （正是打卡掉了的那種）在那張表上根本不會出現，所以要有一個指定人＋指定日期的入口。
function attFixAnyCard(){
  if(!canFixAttend()) return "";
  const staff=attStaff();
  return `<div class="card">
    <b style="font-size:15px">補登出勤</b>
    <div class="muted" style="font-size:12px;margin-top:4px">
      打卡沒送出去、忘記打卡、系統當機都用這裡補。補過的會標「人工補登」，並記下是誰補的、為什麼。
    </div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:10px">
      <div style="flex:1;min-width:150px"><label style="margin:0">同仁</label>
        <select id="afx_who">${staff.map(u=>`<option>${esc(u.name)}</option>`).join("")}</select></div>
      <div style="flex:1;min-width:150px"><label style="margin:0">日期</label>
        <div class="dateField"><span class="dateIco">🗓</span><input id="afx_date" type="date" value="${esc(today)}" max="${esc(today)}"></div></div>
      <button class="btn sm" onclick="attFixAny()">補登這一天</button>
    </div>
  </div>`;
}
function attFixAny(){
  const who=String(val("afx_who")||"").trim();
  const date=String(val("afx_date")||"").trim();
  if(!who){ toast("請先選同仁",true); return; }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){ toast("請選日期",true); return; }
  attFix(who, date);
}
function attFix(name, date){
  if(!canFixAttend()){ toast("只有管理員與人資可以補登出勤",true); return; }
  if(dbBlocked()) return;
  refreshToday();
  if(String(date)>today){ toast("不能補未來的日期",true); return; }
  const sh=((STATE&&STATE.shifts)||{})[shiftId(name,date)]||null;
  const hm=(x)=>String(x||"").slice(11,16);
  showModal(`補登出勤 — ${name}`, `
    <div class="muted" style="font-size:13px">${esc(date)}（${weekdayZh(date)}）</div>
    <div class="grid cols2" style="margin-top:10px">
      <div><label>上班時間 · 必填</label>
        <input id="af_in" type="time" value="${esc(hm(sh&&sh.clockIn))}"></div>
      <div><label>下班時間（還沒下班就留空）</label>
        <input id="af_out" type="time" value="${esc(hm(sh&&sh.clockOut))}"></div>
    </div>
    <label style="margin-top:10px">為什麼要補 · 必填</label>
    <input id="af_note" value="${esc((sh&&sh.manualNote)||"")}" placeholder="例：網路不通打卡沒送出、忘記打卡、系統當機">
    <div class="muted" style="font-size:11px;margin-top:6px;line-height:1.6">
      補登過的紀錄會永遠標著「人工補登」，並記下是誰補的、什麼時候補的、原因。<br>
      出勤是算薪水的依據 —— 留得住紀錄，之後才查得清楚。
    </div>`, async ()=>{
    const tin=String(val("af_in")||"").trim();
    const tout=String(val("af_out")||"").trim();
    const note=String(val("af_note")||"").trim();
    if(!tin){ toast("請填上班時間",true); return false; }
    if(!validHm(tin)){ toast("上班時間格式不對（要像 09:30）",true); return false; }
    if(tout && !validHm(tout)){ toast("下班時間格式不對（要像 18:00）",true); return false; }
    if(tout && hhmmToMin(tout) < hhmmToMin(tin)){ toast("下班時間不能早於上班時間",true); return false; }
    if(!note){ toast("請填補登原因 —— 出勤是算薪水的依據，一定要查得出為什麼",true); return false; }
    const id=shiftId(name,date);
    const patch={ id, user:name, date,
      clockIn:date+"T"+tin+":00", clockOut: tout?(date+"T"+tout+":00"):"",
      manualBy:currentUser(), manualAt:nowIso(), manualNote:note,
      autoOut:false };
    // 補登是覆蓋既有那一筆的上下班時間，但不要洗掉打卡當下記的裝置／位置等稽核資料
    const keep=sh?{inDev:sh.inDev||"", inDevUA:sh.inDevUA||"", inMobile:!!sh.inMobile,
      inNewDev:!!sh.inNewDev, inGeo:sh.inGeo||null, outGeo:sh.outGeo||null,
      issueNote:sh.issueNote||"", issueAt:sh.issueAt||""}:{};
    const okSent=await writeWithin(window.DB.set("shifts", id, Object.assign({}, keep, patch)));
    if(!okSent){ toast("補登還沒送到伺服器（網路可能不通）。確認網路之後再看一次，沒進去請再補一次。",true); return false; }
    logA("補登出勤", name+" "+date+" "+tin+"–"+(tout||"…")+"（"+note+"）");
    toast("已補登 "+name+" "+date);
    return true;
  }, "確認補登");
}
// 出勤異常＝遲到或早退（系統補下班也算，因為當天沒打下班）
function attIssues(sh){
  const a=attendOf(sh); const out=[];
  if(a.none || !a.counted) return out;   // 正式啟用（他設好密碼）之前的紀錄只做參考，不算異常
  if(a.late>0) out.push("遲到 "+a.late+" 分");
  if(a.early>0) out.push("早退 "+a.early+" 分");
  if(a.auto) out.push("忘了打下班（系統補登）");
  return out;
}
function myIssueShifts(){
  const me=currentUser();
  return Object.values((STATE&&STATE.shifts)||{})
    .filter(s=>s&&s.user===me&&attIssues(s).length&&!String(s.issueNote||"").trim())
    .sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,7);
}
// 員工填異常原因 → 直接寫在那天的打卡紀錄上，人資在出勤頁看得到
function saveIssueNote(id){
  const v=(val("isn_"+id)||"").trim();
  if(v.length<2){ toast("請簡單說明原因",true); return; }
  dbUpdate("shifts", id, {issueNote:v, issueAt:nowIso()}, {action:"填寫出勤異常原因", target:id});
}
// 要不要請員工說明出勤異常。預設關 —— 上下班規則還沒定案之前，
// 系統只默默記上下班時間與登入的電子紀錄（裝置／UA／手機與否／GPS），
// 不要拿「遲到早退」去煩員工。規則定好後在設定頁打開即可，歷史紀錄都在。
function attIssueAskOn(){ const s=(STATE&&STATE.settings)||{}; return s.attIssueAsk===true; }
// 工作頁最上面的異常提醒卡（有未說明的異常、且已開啟這個功能才出現）
function workIssueCard(){
  if(!attIssueAskOn()) return "";
  if(!needsClock(currentUser())) return "";   // 外包不打卡，就不會有出勤異常
  const list=myIssueShifts(); if(!list.length) return "";
  return `<div class="card" style="border-color:var(--red)">
    <b style="font-size:16px;color:var(--red)">⚠ ${T("出勤異常待說明","Attendance to explain")}（${list.length}）</b>
    <div class="muted" style="font-size:12px;margin-top:4px">${T("填一下原因，人資才知道怎麼處理。","Write the reason so HR knows how to handle it.")}</div>
    ${list.map(s=>`<div style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)">
      <div style="font-size:13.5px;font-weight:600">${esc(String(s.date).slice(5))}（${weekdayZh(s.date)}）・${esc(attIssues(s).join("、"))}</div>
      <div class="muted" style="font-size:12px;margin-top:2px">${T("上班","In")} ${esc(String(s.clockIn||"").slice(11,16)||"—")}　${T("下班","Out")} ${esc(String(s.clockOut||"").slice(11,16)||"—")}</div>
      <div class="row" style="gap:6px;margin-top:6px">
        <input id="isn_${esc(s.id)}" placeholder="${T("原因（例：交通事故、看醫生、主管同意提早離開）","Reason")}" style="flex:1;min-width:0"
          onkeydown="if(enterKey(event))saveIssueNote('${esc(jsEsc(s.id))}')">
        <button class="btn sm" style="flex:none" onclick="saveIssueNote('${esc(jsEsc(s.id))}')">${T("送出","Send")}</button>
      </div></div>`).join("")}
  </div>`;
}
// 出勤頁（人資與管理員）：今日狀況 ＋ 月報表
let ATT_YM=null;
function attYM(){ if(!ATT_YM){ const t=new Date(Date.now()+288e5); ATT_YM=[t.getFullYear(), t.getMonth()]; } return ATT_YM; }
function attMonthMove(n){ const [y,m0]=attYM(); let y2=y,m=m0+n; if(m<0){m=11;y2--;} if(m>11){m=0;y2++;} ATT_YM=[y2,m];
  attEnsureMonth(`${y2}-${String(m+1).padStart(2,"0")}`); render(); }
// 打卡紀錄常駐只訂閱最近兩個月（省讀取量）。往前翻到更早的月份時，跟資料庫補讀那一個月。
function attEnsureMonth(ym){
  try{
    const from=(window.DB&&window.DB.shiftsFrom)||"";
    if(!from || !window.DB.loadShiftMonth) return;
    if(ym > from.slice(0,7)) return;        // 整個月都在訂閱範圍內，不用補讀
    window.DB.loadShiftMonth(ym).catch(()=>{});
  }catch(e){}
}
// 交辦事項常駐只訂閱最近 45 天（省讀取量，見 fb.js 的 TASKS_FROM）。
// 往前翻到更早的月份時，跟資料庫補讀那一個月 —— 少了這個，
// 舊月份的「交辦完成 x/y」會顯示成 0/0，看起來像那個月沒人做事。
function taskEnsureMonth(ym){
  try{
    const from=(window.DB&&window.DB.tasksFrom)||"";
    if(!from || !window.DB.loadTaskMonth) return;
    if(ym > from.slice(0,7)) return;        // 整個月都在訂閱範圍內，不用補讀
    window.DB.loadTaskMonth(ym).catch(()=>{});
  }catch(e){}
}
// ⚠️ 外包不列進出勤（老闆指定）。他不打卡，列進來就是每天一排「未打卡」，
//    紅字久了人資就不看了 —— 那會把真正沒打卡的人一起蓋掉。
function attStaff(){ return staffSorted((STATE.users||[]).filter(u=>
  STAFF_ROLES.includes(u.role||"editor") && needsClock(u.name))); }
// 某人某月的每日出勤
function attRows(name, ym){
  return Object.values((STATE&&STATE.shifts)||{})
    .filter(s=>s&&s.user===name&&String(s.date||"").slice(0,7)===ym)
    .sort((a,b)=>String(a.date).localeCompare(String(b.date)));
}
function attSum(name, ym){
  const rows=attRows(name,ym).map(attendOf);
  const mins=rows.map(r=>r.work).filter(x=>typeof x==="number");
  return { days:rows.length, work:mins.reduce((a,b)=>a+b,0),
    late:rows.filter(r=>r.late>0).length, lateMin:rows.reduce((a,r)=>a+r.late,0),
    early:rows.filter(r=>r.early>0).length, auto:rows.filter(r=>r.auto).length,
    noOut:attRows(name,ym).filter(s=>!s.clockOut).length };
}
// 名字後面的班別小字。誰還沒起算在「今日出勤」標題統一講一次，不用每一列都掛。
function shiftTag(name){
  const w=workHoursOf(name);
  if(w.flex) return ' <span class="pill" style="font-size:10px">變動工時</span>';
  if(w.custom) return ' <span class="muted" style="font-size:11px">個人班表 '+esc(w.start)+'–'+esc(w.end)+'</span>';
  return "";
}
// 自己的出勤：人資看得到自己每天幾點上下班、這個月累積多少工時
function myAttendCard(){
  const me=currentUser();
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===me);
  if(!u || !STAFF_ROLES.includes(u.role||"")) return "";   // 管理員不打卡
  const [y,m]=attYM(); const ym=`${y}-${String(m+1).padStart(2,"0")}`;
  const w=workHoursOf(me), st=attendStartOf(me);
  const a=attendOf((STATE.shifts||{})[shiftId(me,today)]||null);
  const s=attSum(me, ym);
  const cell=(v,l,muted)=>`<div><div class="n ${muted?'muted':''}">${v}</div><div class="l">${l}</div></div>`;
  // v180：這張卡從「只有人資看得到」變成**每個人都看得到自己的**（老闆指定），
  // 所以連海外同仁也會看到 —— 每一句都要走 T()，不然英文介面會整張漏中文。
  return `<div class="card" style="border-color:var(--gold)">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">${T("我的出勤","My attendance")} <span class="muted" style="font-size:12px;font-weight:400">${esc(me)}</span></b>
      <span class="muted" style="font-size:12px">${w.flex
        ?T("變動工時（不判遲到早退，只記工時）","Flexible hours — hours logged, no late/early check")
        :T("正常班 "+esc(w.start)+"–"+esc(w.end), "Shift "+esc(w.start)+"–"+esc(w.end))}</span></div>
    <div class="mstat" style="margin-top:10px">
      ${cell(a.in?esc(String(a.in).slice(11,16)):"—",T("今天上班","Clock in"),!a.in)}
      ${cell(a.out?esc(String(a.out).slice(11,16)):(a.in?T("上班中","On shift"):"—"),T("今天下班","Clock out"),!a.out)}
      ${cell(minToHm(a.work),T("今天工時","Hours today"),a.work==null)}
      ${cell(minToHm(s.work),T((m+1)+" 月累計工時","Hours this month"),!s.work)}
    </div>
    <div class="muted" style="font-size:12px;margin-top:8px">
      ${T((m+1)+" 月出勤 "+s.days+" 天", s.days+" days on this month")}${w.flex?"":T(
        "・遲到 "+s.late+" 次・早退 "+s.early+" 次", " · late "+s.late+" · left early "+s.early)}${
        s.noOut?T("・"+s.noOut+" 天沒打下班", " · "+s.noOut+" days without clock-out"):""}
      ${/* ⚠️ 這裡以前是一個全形空白（U+3000）當間距 —— 那也算中文標點，
             海外介面的語言檢查會抓到（smoke-v94）。改用 CSS 的 margin。 */''}
      ${st?`<span style="opacity:.75;margin-left:10px">${T("出勤自 "+esc(st)+" 起算","Counted from "+esc(st))}</span>`
          :`<span style="opacity:.75;margin-left:10px">${T("還沒開始起算（設定密碼後才開始）","Not counted yet — set your password first")}</span>`}</div>
    ${attRows(me,ym).length?`<details class="fold" ${foldState("work.attend", false)} style="margin-top:10px"><summary>${T("我這個月的每日紀錄","My daily records")}<span class="n">${attRows(me,ym).length}</span></summary>
      <div class="foldbody">${attDetailTable(me, ym)}</div></details>`:""}
  </div>`;
}
// 一個人某個月的每日出勤明細表（個人明細與「我的出勤」共用）
// v180：這張表現在也長在每個人的「我的出勤」裡（老闆指定），海外同仁看得到，
// 所以每一格都要走 T() —— 以前它只出現在中文的出勤頁，寫死中文沒事。
const WD_EN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
function attDetailTable(name, ym){
  const list=attRows(name, ym);
  const fix=canFixAttend();
  const wd=(ds)=>T("（"+weekdayZh(ds)+"）"," "+WD_EN[new Date((ds||today)+"T00:00:00").getDay()]);
  return `<table class="responsive" style="margin-top:8px">
    <thead><tr><th>${T("日期","Date")}</th><th>${T("上班","In")}</th><th>${T("下班","Out")}</th><th>${T("工時","Hours")}</th><th>${T("狀況","Status")}</th>${fix?`<th>${T("補登","Fix")}</th>`:""}</tr></thead>
    <tbody>${list.map(sh=>{ const a=attendOf(sh); const d=a.geo?officeDist(a.geo):null;
      const f=!a.counted ? T("未列入計算","Not counted")
        : [a.late>0?T(`遲到 ${a.late} 分`,`late ${a.late}m`):'', a.early>0?T(`早退 ${a.early} 分`,`left early ${a.early}m`):'',
           a.auto?T('系統補下班','auto clock-out'):'',
           (d!=null&&d>500)?T(`離公司 ${d} 公尺`,`${d}m from office`):''].filter(Boolean).join(T("・"," · "));
      const normal=a.counted&&!f;
      return `<tr><td data-label="${T("日期","Date")}">${esc(String(sh.date).slice(5))}${wd(sh.date)}</td>
        <td data-label="${T("上班","In")}">${esc(String(sh.clockIn||"").slice(11,16))||"—"}</td>
        <td data-label="${T("下班","Out")}">${esc(String(sh.clockOut||"").slice(11,16))||"—"}</td>
        <td data-label="${T("工時","Hours")}">${minToHm(a.work)}</td>
        <td data-label="${T("狀況","Status")}" class="${normal?'':'muted'}">${normal?T('正常','OK'):esc(f)}${attManualPill(sh)}</td>
        ${fix?`<td data-label="${T("補登","Fix")}">${attFixBtn(name, sh.date)}</td>`:""}</tr>`; }).join("")}</tbody></table>`;
}
function viewAttend(){
  const [y,m]=attYM(); const ym=`${y}-${String(m+1).padStart(2,"0")}`;
  const staff=attStaff();
  const s=(STATE&&STATE.settings)||{};
  const wh={start:s.workStart||DEF_WORK.start, end:s.workEnd||DEF_WORK.end, grace:(s.lateGraceMin!=null?+s.lateGraceMin:DEF_WORK.grace)};
  // ── 今日 ──
  const todayRows=staff.map(u=>({u, sh:(STATE.shifts||{})[shiftId(u.name,today)]||null}));
  const arrived=todayRows.filter(r=>r.sh&&r.sh.clockIn);
  const lateToday=arrived.filter(r=>attendOf(r.sh).late>0);
  const notYet=todayRows.filter(r=>!r.sh||!r.sh.clockIn);
  const todayCard=`<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">今日出勤 <span class="muted" style="font-size:12px;font-weight:400">${today}（${weekdayZh(today)}）・正常班 ${esc(wh.start)}–${esc(wh.end)}</span></b>
      <span class="row" style="gap:6px">
        <span class="pill ok">已到 ${arrived.length}</span>
        ${lateToday.length?`<span class="pill em">遲到 ${lateToday.length}</span>`:''}
        ${notYet.length?`<span class="pill wa">未打卡 ${notYet.length}</span>`:''}
        ${(()=>{ // 已經開放手機打卡的人不算異常 —— 不然人資每天都會看到一整排紅字
          const n=arrived.filter(r=>r.sh.inMobile && !mobileAllowed(r.u.name)).length;
          return n?`<span class="pill em">用手機打卡 ${n}</span>`:''; })()}
        ${arrived.filter(r=>r.sh.inNewDev).length?`<span class="pill wa">換新裝置 ${arrived.filter(r=>r.sh.inNewDev).length}</span>`:''}
      </span></div>
    ${(()=>{ const ns=staff.filter(u=>!attendStartOf(u.name));
      return ns.length?`<div class="muted" style="font-size:12px;margin-top:6px">尚未起算 ${ns.length} 人（${ns.map(u=>esc(u.name)).join("、")}）—— 他們設好自己的密碼之後才開始計算遲到早退。</div>`:""; })()}
    ${/* v176：手機上一列＝一張小卡，26 個人就是 26 張，這張卡原本 7312px（8.7 個螢幕）。
           上面那排藥丸（已到／遲到／未打卡）就是「一眼要看的」，逐人明細改成點開再看。 */''}
    ${fold("逐人明細", todayRows.length, `<table class="responsive" style="margin-top:10px">
      <thead><tr><th>同仁</th><th>上班</th><th>下班</th><th>工時</th><th>狀況</th><th>裝置</th>${canFixAttend()?"<th>補登</th>":""}</tr></thead>
      <tbody>${todayRows.map(({u,sh})=>{ const a=attendOf(sh); const d=a.geo?officeDist(a.geo):null;
        const note=String((sh&&sh.issueNote)||"").trim();
        const hasIssue=attIssues(sh).length>0;
        const flags=[a.late>0?`<span class="pill em" style="font-size:10px">遲到 ${a.late} 分</span>`:'',
                     a.early>0?`<span class="pill wa" style="font-size:10px">早退 ${a.early} 分</span>`:'',
                     a.auto?'<span class="pill" style="font-size:10px">系統補下班</span>':'',
                     a.manual?attManualPill(sh).trim():'',
                     a.newDev?'<span class="pill wa" style="font-size:10px">換了新裝置</span>':'',
                     a.mobile?(mobileAllowed(u.name)
                        ? '<span class="pill" style="font-size:10px">手機（已開放）</span>'
                        : '<span class="pill em" style="font-size:10px">用手機打的</span>'):'',
                     (d!=null&&d>500)?`<span class="pill em" style="font-size:10px">離公司 ${d} 公尺</span>`:''].filter(Boolean).join(" ")
          + (hasIssue? (note?`<div style="font-size:12px;margin-top:3px"><span class="muted">說明：</span>${esc(note)}</div>`
                            :'<div style="font-size:12px;margin-top:3px;color:var(--red)">尚未說明原因</div>') : '');
        const state = a.none ? '<span class="muted">未打卡</span>'
          : !a.counted ? '<span class="muted">未列入計算</span>'
          : '<span class="pill ok" style="font-size:10px">正常</span>';
        return `<tr>
          <td data-label="同仁"><b>${esc(u.name)}</b>${shiftTag(u.name)}</td>
          <td data-label="上班">${a.in?esc(String(a.in).slice(11,16)):'<span class="muted">—</span>'}</td>
          <td data-label="下班">${a.out?esc(String(a.out).slice(11,16)):(a.in?'<span class="pill wa" style="font-size:10px">上班中</span>':'<span class="muted">—</span>')}</td>
          <td data-label="工時">${minToHm(a.work)}</td>
          <td data-label="狀況">${flags||state}</td>
          <td data-label="裝置">${a.in?`<span class="muted" style="font-size:11px">${esc(a.dev||"—")}${a.devUA?"・"+esc(a.devUA):""}</span>`:'<span class="muted">—</span>'}</td>
          ${canFixAttend()?`<td data-label="補登">${attFixBtn(u.name, today)}</td>`:""}
        </tr>`; }).join("")}</tbody></table>`)}
  </div>`;
  // ── 同一台裝置幫多人打卡 ──
  const byDev={};
  todayRows.forEach(({u,sh})=>{ const d=sh&&sh.inDev; if(d){ (byDev[d]=byDev[d]||[]).push(u.name); } });
  const shared=Object.entries(byDev).filter(([,ns])=>ns.length>1);
  const devCard=shared.length?`<div class="card" style="border-color:var(--red)">
    <b style="font-size:15px;color:var(--red)">⚠ 同一台裝置幫多人打卡</b>
    ${shared.map(([d,ns])=>`<div style="font-size:13px;margin-top:6px">裝置 <b>${esc(d)}</b>：${ns.map(esc).join("、")}（${ns.length} 人）</div>`).join("")}
  </div>`:"";
  // ── 換了新裝置：人資去關心一下 ──
  const newDevs=todayRows.filter(r=>r.sh&&r.sh.inNewDev);
  const devChangeCard=newDevs.length?`<div class="card" style="border-color:var(--gold)">
    <b style="font-size:15px">🖥 今天有人換了新裝置</b>
    <div class="muted" style="font-size:12px;margin-top:4px">第一次用這台打卡。換電腦、清了瀏覽器資料、或換人操作都會出現，去確認一下就好。</div>
    ${newDevs.map(({u,sh})=>`<div style="font-size:13px;margin-top:6px">
      <b>${esc(u.name)}</b>　<span class="muted">${esc(sh.inDev||"")}・${esc(sh.inDevUA||"")}${sh.inMobile?"・手機":""}</span>
      <span class="muted">（已登記 ${knownDevices(u.name).length} 台）</span></div>`).join("")}
  </div>`:"";
  // ── 異常說明：誰填了、誰還沒填 ──
  const issueRows=Object.values((STATE&&STATE.shifts)||{})
    .filter(s=>s&&String(s.date||"").slice(0,7)===ym&&attIssues(s).length)
    .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  const noNote=issueRows.filter(s=>!String(s.issueNote||"").trim());
  const issueCard=issueRows.length?`<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">出勤異常與說明 <span class="muted" style="font-size:12px;font-weight:400">${y}/${m+1}</span></b>
      <span class="pill ${noNote.length?'em':'ok'}">${noNote.length?`${noNote.length} 筆還沒說明`:"都說明了"}</span></div>
    ${/* v176：這張卡原本 17326px＝20 個螢幕（101 列，手機上每列一張小卡）。
           要看的結論在上面那顆藥丸，逐筆內容改成點開再看。 */''}
    ${fold("逐筆異常", issueRows.length, `<table class="responsive" style="margin-top:10px">
      <thead><tr><th>日期</th><th>同仁</th><th>異常</th><th>本人說明</th></tr></thead>
      <tbody>${issueRows.map(s=>`<tr>
        <td data-label="日期">${esc(String(s.date).slice(5))}（${weekdayZh(s.date)}）</td>
        <td data-label="同仁"><b>${esc(s.user)}</b></td>
        <td data-label="異常">${esc(attIssues(s).join("、"))}</td>
        <td data-label="本人說明">${String(s.issueNote||"").trim()?esc(s.issueNote):'<span class="pill em" style="font-size:10px">尚未說明</span>'}</td>
      </tr>`).join("")}</tbody></table>`)}
  </div>`:"";
  // ── 月報表 ──
  const rows=staff.map(u=>({u, s:attSum(u.name, ym)}));
  const monthCard=`<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">月報表</b>
      <span class="row" style="gap:6px;align-items:center">
        <button class="calnav" style="width:30px;height:30px;font-size:16px" onclick="attMonthMove(-1)">‹</button>
        <b style="font-size:14px">${y} 年 ${m+1} 月</b>
        <button class="calnav" style="width:30px;height:30px;font-size:16px" onclick="attMonthMove(1)">›</button>
      </span></div>
    ${fold("逐人月統計", rows.length, `<table class="responsive" style="margin-top:10px">
      <thead><tr><th>同仁</th><th>出勤天數</th><th>總工時</th><th>遲到</th><th>早退</th><th>沒打下班</th></tr></thead>
      <tbody>${rows.map(({u,s})=>{ const flex=workHoursOf(u.name).flex; return `<tr>
        <td data-label="同仁"><b>${esc(u.name)}</b>${shiftTag(u.name)}</td>
        <td data-label="出勤天數">${s.days}</td>
        <td data-label="總工時">${minToHm(s.work)}</td>
        <td data-label="遲到" class="${!flex&&s.late?'':'muted'}">${flex?'—':(s.late?`${s.late} 次・${s.lateMin} 分`:'0')}</td>
        <td data-label="早退" class="${!flex&&s.early?'':'muted'}">${flex?'—':(s.early||0)}</td>
        <td data-label="沒打下班" class="${s.noOut||s.auto?'':'muted'}">${s.noOut?`${s.noOut} 天未結`:(s.auto?`${s.auto} 天系統補`:'0')}</td>
      </tr>`; }).join("")||'<tr><td colspan="6" class="muted">這個月還沒有打卡紀錄</td></tr>'}</tbody></table>`)}
    <div class="muted" style="font-size:12px;margin-top:8px">遲到＝超過上班時間 ${wh.grace} 分鐘寬限；「系統補」＝當天忘了打下班、隔天由系統以下班時間補登。<br>
      每個人從「自己設定密碼」那天起才開始計算遲到早退，之前的打卡只留著參考。變動工時的人只算工時，遲到早退顯示「—」。</div>
  </div>`;
  // ── 個人明細 ──
  const detail=staff.map(u=>{
    if(!attRows(u.name, ym).length) return "";
    // v176：一個人的明細在手機上就是 2100px，5 個人就 10 個螢幕。改成一人一折。
    return `<div class="card">${fold(u.name+" "+y+"/"+(m+1)+" 明細", attRows(u.name, ym).length,
      attDetailTable(u.name, ym))}</div>`; }).join("");
  return `<h2>出勤</h2>${myAttendCard()}${attFixAnyCard()}${todayCard}${devChangeCard}${devCard}${issueCard}${monthCard}
    <h3 style="margin:20px 0 10px">個人明細</h3>${detail||'<div class="card muted">這個月還沒有打卡紀錄</div>'}`;
}
// ===================================================================
// 流程中控（Regina 首頁；管理員也看得到）— 手機優先、單欄
// 她的三件事：①盯「排程有沒有排到兩個月後」→ 不夠就去準備腳本拍毛片
//            ②指派毛片給剪輯 ③逐一交辦工作、看每個人的回報
// ===================================================================
const RUNWAY_TARGET=60;   // 目標：排程隨時排滿到 60 天（兩個月）後
function fmtMD(ds){ const p=String(ds||"").split("-"); return p.length===3?`${+p[1]}/${+p[2]}`:ds; }
// 逐一交辦：每位員工卡片上的快速指派（比照 assignTaskSel，只是對象固定）
async function flowAssign(idx, name){ refreshToday();
  if(VIEW_AS){ toast("員工視角為唯讀預覽",true); return; }
  const t=val("fa_"+idx).trim(); if(!t){ toast("請輸入要交辦的內容",true); return; }
  const id=uid("T");
  try{ await window.DB.set("tasks", id, {id, user:name, date:today, title:t, contact:"", report:"", done:false, assignedBy:currentUser(), ack:false, createdAt:nowIso()});
    const inp=document.getElementById("fa_"+idx); if(inp) inp.value="";
    toast("已交辦給 "+name+"（等他按「收到」）"); }
  catch(e){ toast("交辦失敗，請稍後再試",true); }
}
// 流程中控①：備片存量警報（連續排到幾天後 vs 兩個月目標、缺口、各平台排到哪天）
//
// v194（老闆指定）：這張卡上的「⚠ 要拍片了」改成**只看新片**。
// 老闆：「並不是每天都要四支新的影片」—— 一天一支新的，其餘是舊片重播。
// 舊算法（總支數 vs 每日上片目標 4）今天就不滿，那顆燈永遠是紅的。
// 排程總支數的缺口沒有刪掉，降成下面一行小字：那是「湊不湊得滿」，不是「要不要去拍」。
function flowRunwayCard(g, okRunway, pct){
  // ---- ① 兩個月備片警報（新片）----
  const gapChips=(g.newDefs||[]).slice(0,6).map(d=>`<span class="pill em" style="font-size:11px">${fmtMD(d.ds)} 缺${d.short}</span>`).join(" ");
  const slotGap=(g.defs||[]).length;
  // 各平台排到哪天（二創殼的最遠預排日）
  const platMax=(pred)=>{ const ds=(STATE.videos||[]).filter(v=>!v.deleted&&pred(v)).map(v=>String(v.scheduledDate||"").slice(0,10)).filter(Boolean).sort().pop(); return ds?fmtMD(ds):"未排"; };
  const platChips=[["蝦皮",v=>v.channel==="shopee"],["馬來",v=>v.channel==="ms"],["英文",v=>v.locale==="en"],["泰文",v=>v.locale==="th"]]
    .map(([l,p])=>`<span class="tag" style="font-size:11px">${l}排到 ${platMax(p)}</span>`).join(" ");
  const runwayCard=`<div class="card" style="border-color:${okRunway?'var(--green)':'var(--red)'}">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">📅 新片存量（目標：新片排到兩個月後）</b>
      <span class="pill ${okRunway?'ok':'em'}">${okRunway?'✓ 不用急著拍':'⚠ 要拍片了'}</span></div>
    <div style="font-size:15px;margin-top:10px">每天至少 ${g.newTarget} 支新片，連續排了 <b style="font-size:22px;color:${okRunway?'var(--green)':'var(--red)'}">${g.newRunway}</b> 天${okRunway?'':`，距離兩個月還缺 <b style="color:var(--red)">${RUNWAY_TARGET-g.newRunway}</b> 天`}</div>
    <div class="flowbar" style="margin-top:8px"><i style="width:${pct}%;${okRunway?'':'background:linear-gradient(90deg,#B0473A,#D98A5F)'}"></i></div>
    <div class="muted" style="font-size:12px;margin-top:6px">舊片重播不用再拍，所以不算在這個數字裡。</div>
    ${okRunway?'':`<div style="margin-top:10px;padding:10px;background:var(--redbg);border-radius:6px;font-size:13px;line-height:1.7">
      <b style="color:var(--red)">下一步：</b>準備腳本 → 拍毛片 → 「＋新增毛片」進資料庫 → 指派給剪輯開工。</div>`}
    ${gapChips?`<div style="margin-top:10px;font-size:12px" class="muted">近 14 天缺新片：</div><div class="row" style="gap:6px;flex-wrap:wrap;margin-top:4px">${gapChips}</div>`:''}
    <div class="muted" style="font-size:12px;margin-top:10px;padding-top:8px;border-top:1px solid var(--line)">
      另外看排程湊不湊得滿（含重播）：連續排滿 <b>${g.runway}</b> 天${slotGap?`，近 14 天有 <b>${slotGap}</b> 天不到 ${g.todayTarget} 支 —— 那是排片的事，不用去拍。`:'。'}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:12px">${platChips}</div>
    <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
      <button class="btn sm" onclick="batchNewFootage()">＋ 批次新增毛片</button>
      <button class="btn sec sm" onclick="CUR_TAB='cal';buildNav();render()">看月排程</button></div>
  </div>`;
  return runwayCard;
}
// 看板：已播出卻沒有上片連結的存量（v197）
// 為什麼要有這張卡：月排程上只標最近 14 天的（那是補得回來的），更舊的不標。
// 不標很容易變成「不存在」—— 這張卡就是不讓它消失的那個數字。
function pubLinkCard(){
  const {fresh, old}=pubLinkSplit();
  if(!old.length && !fresh.length) return "";
  const sample=old.slice().sort((a,b)=>String(b.scheduledDate||"").localeCompare(String(a.scheduledDate||"")));
  return `<div class="card" style="padding:12px">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">🔗 上片連結</b>
      <span class="row" style="gap:6px;flex-wrap:wrap">
        ${fresh.length?`<span class="pill em">最近 ${PUB_LINK_DAYS} 天有 ${fresh.length} 支要補</span>`:`<span class="pill ok">最近 ${PUB_LINK_DAYS} 天都補齊了</span>`}
        ${old.length?`<span class="pill wa">更早的還有 ${old.length} 支</span>`:""}</span></div>
    <div class="muted" style="font-size:13px;margin-top:8px;line-height:1.8">
      那條網址是「我們這支片」對上「平台上那則貼文」的唯一鑰匙 ——
      沒有它，平台的觀看數接不回任何一支片，「哪支流量好、該拿去二創」就永遠判斷不了。
      ${old.length?`<br>更早的 ${old.length} 支不會在月排程上標紅（人已經想不起來是哪一則了），要靠平台對接自動補。`:""}
    </div>
    ${/* v220 飛輪：最近要補的直接列出來、一鍵開片 —— 以前只有數字，要補的人得去月排程一格一格找紅的 */''}
    ${fresh.length?`<div style="margin-top:8px">${fresh.slice().sort((a,b)=>String(b.scheduledDate||"").localeCompare(String(a.scheduledDate||""))).slice(0,30).map(v=>
      `<div style="padding:5px 2px;border-bottom:1px solid var(--line);font-size:13px;display:flex;gap:8px;align-items:center">
        <span class="muted" style="flex:none">${esc(String(v.scheduledDate||"").slice(5))}</span>
        <a href="javascript:void(0)" onclick="${vidOpenFn(v)}" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(vidTitle(v))}</a>
        <button class="btn sm" style="flex:none" onclick="${vidOpenFn(v)}">補連結</button></div>`).join("")}
      ${fresh.length>30?`<div class="muted" style="font-size:12px;padding:6px 2px">…還有 ${fresh.length-30} 支</div>`:""}</div>`:""}
    ${sample.length?`<details class="fold" style="margin-top:8px"><summary style="font-size:13px">看更早那 ${old.length} 支<span class="n">${old.length}</span></summary>
      <div class="foldbody" style="max-height:260px;overflow:auto">${sample.slice(0,200).map(v=>
        `<div style="padding:5px 2px;border-bottom:1px solid var(--line);font-size:13px">
          <span class="muted">${esc(String(v.scheduledDate||"").slice(5))}</span>
          <a href="javascript:void(0)" onclick="${vidOpenFn(v)}">${esc(vidTitle(v))}</a></div>`).join("")}
        ${old.length>200?`<div class="muted" style="font-size:12px;padding:6px 2px">…還有 ${old.length-200} 支</div>`:""}</div></details>`:""}
  </div>`;
}
// 流程中控②：毛片庫存警示。
// ⚠️ 指派的操作**不在這裡**（老闆決定集中到儀表板）——
//    儀表板與中控本來各有一份指派毛片，同一件事兩個入口、兩套畫面。
//    這裡只留「還剩幾支、要不要去拍片」，那是中控獨有、也是老闆真正要看的。
function flowStockCard(staff, pool, unassigned, stockDays){
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">🎬 毛片庫存</b>
      <span class="pill ${rawStockLow(pool.length)?'em':'ok'}">${pool.length} 支毛片・約可剪 ${stockDays} 天</span></div>
    ${!rawStockLow(pool.length)?'':`<div style="margin-top:10px;padding:10px;background:var(--redbg);border-radius:6px;font-size:13.5px;line-height:1.7">
      <b style="color:var(--red)">⚠ 毛片剩 ${pool.length} 支，低於 ${LOW_STOCK} 支了 —— 要去拍片了。</b><br>
      剪輯一天可以剪好幾支，存量不補上來他們就會沒片可剪。</div>`}
    ${pool.length?'':'<p class="muted" style="font-size:13px;margin:8px 0 0">毛片池空了 — 剪輯沒有東西可以剪，請先拍毛片！</p>'}
    ${unassigned.length
      ? `<p class="muted" style="font-size:12px;margin:8px 0 0">還有 <b>${unassigned.length}</b> 支沒有指派 —— 要指派請到<b>儀表板</b>的「指派毛片給員工」。</p>`
      : `<p class="muted" style="font-size:13px;margin:8px 0 0">目前沒有未指派的毛片${pool.length?'（都已指派，等認領）':''}</p>`}
  </div>`;
}
// 流程中控③：待你審片（剪輯完成、還沒審的片，含各平台二創殼）
// ── 飛輪 v220：待拍 —— 排了片、寫了文案，但還沒有毛片 ──
// 老闆的飛輪第三步「拍片」以前完全在系統外：行銷開了新片，拍片的人要自己去影片庫翻「未拍」。
// 這張卡把它拉到看板最上面：急件先、日期近的先，文案跟商品都印出來，看完就能去拍。
function shootQueue(){
  return (STATE.videos||[]).filter(v=>v&&!v.deleted&&isSourceVid(v)&&v.stage==="待處理"&&!vidShot(v))   // STATE.videos 本來就沒有大流（decorate 抽掉了），不用再擋一次
    .sort((a,b)=>(isUrgent(b)?1:0)-(isUrgent(a)?1:0)
      || String(a.scheduledDate||"9999").localeCompare(String(b.scheduledDate||"9999")));
}
function shootQueueCard(){
  const list=shootQueue(); if(!list.length) return "";
  const rows=list.slice(0,30).map(v=>{ const d=String(v.scheduledDate||"").slice(0,10);
    const prods=(Array.isArray(v.products)?v.products:[]).map(p=>p&&p.name).filter(Boolean).join("、");
    return `<div style="padding:7px 2px;border-bottom:1px solid var(--line);font-size:13px">
      <div style="display:flex;gap:8px;align-items:center">
        ${urgentPill(v)}<span class="muted" style="flex:none${d&&d<today?";color:var(--red);font-weight:700":""}">${esc(d?d.slice(5):"沒排日期")}</span>
        <a href="javascript:void(0)" onclick="${vidOpenFn(v)}" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600">${esc(vidTitle(v))}</a>
        ${prods?`<span class="muted" style="font-size:12px;flex:none">🛒 ${esc(prods)}</span>`:""}</div>
      ${v.videoCopy?`<div class="muted" style="font-size:12px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(String(v.videoCopy).slice(0,80))}</div>`:""}</div>`; }).join("");
  return fold("🎥 待拍（排了片、還沒有毛片）", list.length, `<div class="muted" style="font-size:12.5px;margin:2px 0 6px">拍好、毛片上傳後，到片子裡按「毛片已上傳」，它就會從這裡消失、進待認領。</div>${rows}${
    list.length>30?`<div class="muted" style="font-size:12px;padding:6px 2px">…還有 ${list.length-30} 支</div>`:""}`);
}
function flowReviewQueueCard(){
  // ---- ③ 待你審片：剪輯完成、還沒審的（審過剪輯才會上傳雲端）----
  const pendingReview=(STATE.videos||[]).filter(v=>!v.deleted && needsReview(v))
    .sort((a,b)=>String(a.finishedAt||"").localeCompare(String(b.finishedAt||"")));
  const openRev=vidOpenFn;   // v153：同上，不要再抄一份
  const reviewQueueCard=fold("🎞 待你審片", pendingReview.length, `<div>
    ${/* 全部列出來：折疊上的數字說有幾支，就要有幾支點得到，不然審不到的那些等於被忘記 */''}
    ${pendingReview.length?pendingReview.map(v=>`<div style="padding:8px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:8px;align-items:center">
        <div style="min-width:0"><a href="javascript:void(0)" onclick="${openRev(v)}" style="font-weight:600">${esc(vidTitle(v))}</a>${reviewWaitPill(v)}
          <div class="muted" style="font-size:12px">${esc(v.editor||v.claimedBy||"")}・完成 ${esc(String(v.finishedAt||"").slice(0,10))}</div></div>
        <button class="btn sm" style="flex:none" onclick="${openRev(v)}">審片</button></div>`).join("")
      :'<p class="muted" style="font-size:13px;margin:8px 0 0">目前沒有等審的片 ✓</p>'}
  </div>`);
  return reviewQueueCard;
}
// 流程中控④：單一剪輯卡（上線狀態、進行中/完成、拖延警示、今日交辦與回報、一鍵交辦）
function flowStaffCard(u, idx, allTasks, readOnly){

  // ---- ④ 每位剪輯：狀態＋交辦＋回報 ----

    const name=u.name;
    const sh=(STATE.shifts||{})[shiftId(name,today)];
    const on=sh&&sh.clockIn, off=sh&&sh.clockOut;
    const isCS=NO_EDIT_ROLES.includes(u.role);   // 不剪片的角色：不顯示影片數字
    const dot=off?`<span class="pill" style="font-size:10px">已下班 ${String(sh.clockOut).slice(11,16)}</span>`
      : on?`<span class="pill ok" style="font-size:10px">上班中</span>`
      : `<span class="pill wa" style="font-size:10px">今天還沒上線</span>`;
    const wip=(STATE.videos||[]).filter(v=>(v.claimedBy===name||v.editor===name)&&v.stage==="剪輯中");
    const done=(STATE.videos||[]).filter(v=>v.editor===name&&isPublished(v)&&String(v.finishedAt||"").slice(0,10)===today);
    const late=wip.filter(v=>{ const b=claimDayBadge(v); return b!=="新"&&+b>=4; });
    const wipRows=wip.slice(0,4).map(v=>{ const b=claimDayBadge(v); const slow=b!=="新"&&+b>=4;
      return `<div style="font-size:13px;padding:3px 0;display:flex;gap:6px;align-items:flex-start;min-width:0">
        <span class="pill ${slow?'em':'wa'}" style="font-size:10px;flex:none">${b==="新"?"新":("第"+b+"天")}</span>
        <span class="linetitle">${esc(vidTitle(v))}</span></div>`; }).join("");
    // 跟員工自己看到的那份一致：今天排的 ＋ 以前排的但還沒做完的（不分是誰排的）
    const tasks=realTasks(allTasks).filter(t=>t.user===name&&(t.date===today||taskOverdue(t)||taskDoneToday(t)))
      .sort((a,b)=>String(a.date||"").localeCompare(String(b.date||""))||String(a.createdAt||"").localeCompare(String(b.createdAt||"")));
    const taskRows=tasks.map(t=>{
      const st=t.done?'<span class="pill ok" style="font-size:10px">完成</span>'
        :(t.assignedBy&&!t.ack)?'<span class="pill em" style="font-size:10px">未讀</span>'
        :'<span class="pill wa" style="font-size:10px">進行中</span>';
      return `<div style="padding:7px 0;border-bottom:1px solid var(--line)">
        <div style="display:flex;gap:6px;align-items:center;justify-content:space-between">
          <span style="font-size:13px;font-weight:600;min-width:0">${esc(t.title)}</span><span style="flex:none">${st}</span></div>
        ${(t.report||'').trim()?`<div class="muted" style="font-size:12px;margin-top:3px">回報：${esc(t.report)}</div>`:(t.done?'':`<div class="muted" style="font-size:12px;margin-top:3px">（還沒回報）</div>`)}
      </div>`; }).join("");
    return `<div class="card">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b style="font-size:15px">${esc(name)}${(u.role==="intl")?' <span class="muted" style="font-size:11px;font-weight:400">海外</span>':(isCS?` <span class="muted" style="font-size:11px;font-weight:400">${esc(ROLE_LABEL[u.role]||"")}</span>`:'')}</b>${dot}</div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">
        ${isCS?'':`<span class="pill ${wip.length?'wa':''}" style="font-size:11px">進行中 ${wip.length}</span>
        <span class="pill ${done.length?'ok':''}" style="font-size:11px">今日完成 ${done.length}</span>
        ${late.length?`<span class="pill em" style="font-size:11px">⚠ ${late.length} 支拖太久</span>`:''}`}
        <span class="pill" style="font-size:11px">交辦 ${tasks.filter(t=>t.done).length}/${tasks.length}</span></div>
      ${(wipRows&&!isCS)?`<div style="margin-top:8px">${wipRows}</div>`:''}
      ${taskRows?`<div style="margin-top:8px">${taskRows}</div>`:`<p class="muted" style="font-size:12px;margin:8px 0 0">今天還沒有交辦事項</p>`}
      ${readOnly?'':`<div class="row" style="gap:6px;margin-top:10px">
        <input id="fa_${idx}" placeholder="交辦 ${esc(name)} 一件事…" style="flex:1;min-width:0" onkeydown="if(enterKey(event))flowAssign(${idx},'${esc(jsEsc(name))}')">
        <button class="btn sm" style="flex:none" onclick="flowAssign(${idx},'${esc(jsEsc(name))}')">交辦</button></div>`}
    </div>`; }
function viewFlow(){
  const staff=staffSorted((STATE.users||[]).filter(u=>STAFF_ROLES.includes(u.role||"editor")));
  const allTasks=Object.values((STATE&&STATE.tasks)||{});
  const g=scheduleGlance();
  const pool=rawStock();   // 只算真的有毛片的（有腳本沒毛片的還不能剪，不算存量）
  const unassigned=pool.filter(v=>!v.assignedTo).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const doneToday=(STATE.videos||[]).filter(v=>isPublished(v)&&String(v.finishedAt||"").slice(0,10)===today);
  const wipAll=(STATE.videos||[]).filter(v=>v.stage==="剪輯中");
  const daily=Math.max(1,+daySum(today)||4);
  const stockDays=Math.floor(pool.length/daily);
  // v194：紅綠燈改看**新片**存量 —— 「要拍片了」是拍片的問題，不是排片的問題。
  const okRunway=g.newRunway>=RUNWAY_TARGET;
  const pct=Math.min(100, Math.round(g.newRunway/RUNWAY_TARGET*100));

  const runwayCard=flowRunwayCard(g, okRunway, pct);

  const stockCard=flowStockCard(staff.filter(u=>!NO_EDIT_ROLES.includes(u.role)), pool, unassigned, stockDays);   // 毛片只指派給剪輯

  const reviewQueueCard=flowReviewQueueCard();

  let fi=0;
  const staffCards=staffByGroup(staff).map(g=>
    `<h4 style="margin:16px 0 8px;font-size:14px;color:var(--muted);letter-spacing:.06em">${esc(g.zh)}（${g.people.length}）</h4>`
    + g.people.map(u=>flowStaffCard(u, fi++, allTasks)).join("")).join("");

  // ---- 頂部焦點列 ----
  const focus=`<div class="focusbar">
    ${/* v194：焦點列這一格是拿來決定「要不要去拍片」的，所以數的是新片存量。
          原本放的是總支數排滿天數（含重播），跟旁邊那張卡的紅綠燈對不起來。 */''}
    <div><span class="fn ${okRunway?'':'warn'}">${g.newRunway}<i>/${RUNWAY_TARGET}</i></span><span class="fl">新片存量(天)</span></div>
    <div><span class="fn ${rawStockLow(pool.length)?'warn':''}">${pool.length}</span><span class="fl">毛片庫存</span></div>
    <div><span class="fn">${wipAll.length}</span><span class="fl">製作中</span></div>
    <div><span class="fn">${doneToday.length}</span><span class="fl">今日完成</span></div>
  </div>`;

  // 「待你審片」擺在毛片庫存的下一個 —— 原本在整頁最後面，滑到那裡的人不多，
  // 結果剪輯剪完的片一直沒人審。預設仍然摺疊（標題上的數字就說得完該不該點開）。
  return `<h2>流程中控 <span class="muted" style="font-size:13px">${today}</span></h2>
  ${/* v204：「進行中的二創」從二創那一頁搬過來。它是生產面的事（誰收到了沒、
        上片日到了還沒人按收到），跟成效無關 —— 成效那半邊留在影片成效頁。
        擺在「待你審片」後面：兩張都是「有人卡住了要去戳他」的卡。 */''}
  ${focus}${msgInboxCard()}${runwayCard}${stockCard}${reviewQueueCard}${rmkWipCard()}
  <h3 style="margin:18px 0 10px">團隊交辦＆回報</h3>
  ${staffCards||'<p class="muted">還沒有成員</p>'}`;
}

// ===== 儀表板：小工具（各卡片共用）=====
const dashHM=iso=>String(iso||"").slice(11,16);                       // ISO → HH:MM
const dashDur=(a,b)=>{ const m=durationMin(a,b); if(m==null) return "—"; const h=Math.floor(m/60), mm=m%60; return (h?h+"h":"")+mm+"m"; };
const dashMin=(m)=> (typeof m==="number")?((Math.floor(m/60)?Math.floor(m/60)+"h":"")+(m%60)+"m"):"—";
// 出勤小藥丸。
// ⚠️ 自己那張卡如果還有沒送出去的打卡，一定要標出來 —— 不標的話它跟「已經送到、
//    全公司都看得到」長得一模一樣，員工就會以為打好了（這正是出過事的那一次）。
//    只標自己的：別人的卡片上那筆一定是從伺服器來的，我這台不可能有他的待送寫入。
function dashPendingMark(s){
  if(!PENDING || !s || String(s.user||"")!==currentUser()) return "";
  return ` <span class="pill em" style="font-size:10px" title="${T("這筆還在你這台電腦上，主管還看不到","Still on your computer — your manager can't see it yet")}">${T("還沒同步","not synced")}</span>`;
}
const dashStatusPill=(s)=> !s||!s.clockIn ? `<span class="pill em">${T("未上班","Off")}</span>`
    : (s.clockOut?`<span class="pill ok">${T("已下班","Clocked out")}</span>${dashPendingMark(s)}`
                 :`<span class="pill wa">${T("上班中","On shift")}</span>${dashPendingMark(s)}`);
// 一支影片一行：片名太長就用「…」截掉，後面的狀態與工時一定看得到，不會被擠到下一行。
// 想看完整片名點進去就有。
const dashVLine=(v,extra)=>`<div style="margin:5px 0;display:flex;gap:6px;align-items:baseline">
  <a href="javascript:void(0)" onclick="${vidOpenFn(v)}"
     style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
     title="${esc(vidTitle(v))}">• ${esc(vidTitle(v))}</a>
  ${extra?`<span style="flex:none;white-space:nowrap">${extra}</span>`:""}</div>`;

// 每位剪輯在「所選日期」的當日明細（各線合併計入，跟該剪輯自己的上班計畫一致）
function dashEditorRows(editors, shifts, allTasks, D, isToday){
  return editors.map(name=>{
    const s=shifts.find(x=>x.user===name && x.date===D);
    const done=(STATE.videos||[]).filter(v=>v.editor===name && isPublished(v) && String(v.finishedAt||"").slice(0,10)===D)
      .sort((a,b)=>String(a.finishedAt||"").localeCompare(String(b.finishedAt||"")));
    const wip=isToday?(STATE.videos||[]).filter(v=>(v.claimedBy===name||v.editor===name) && v.stage==="剪輯中"):[];
    const tasks=realTasks(allTasks).filter(t=>t.user===name && t.date===D);
    // 我交辦給他的：只看「所選日期當天」的交辦 → 昨天的留在昨天的工作日誌，不會跑到今天
    const assignedOpen=realTasks(allTasks).filter(t=>t.user===name && t.assignedBy && t.date===D && !t.done)
      .sort((a,b)=>String(b.createdAt||b.date||"").localeCompare(String(a.createdAt||a.date||"")));
    const assignedDone=realTasks(allTasks).filter(t=>t.user===name && t.assignedBy && t.date===D && t.done)
      .sort((a,b)=>String(b.doneAt||"").localeCompare(String(a.doneAt||"")));
    const sales=done.filter(v=>(v.productUrl||"").trim()||(Array.isArray(v.products)&&v.products.some(p=>p&&p.name))).length;
    const mins=done.map(v=>v.durationMin).filter(x=>typeof x==="number");
    const sumMin=mins.reduce((a,b)=>a+b,0);
    return {name,s,done,wip,tasks,assignedOpen,assignedDone,sales,sumMin};
  });
}
// 儀表板：單一剪輯的當日卡（出勤、完成、進行中、交辦回報、我交辦給他的追蹤）
function dashEditorCard(e, isToday){
  const hm=dashHM, dur=dashDur, minLabel=dashMin, statusPill=dashStatusPill, vline=dashVLine;
    const att=e.s&&e.s.clockIn? `${hm(e.s.clockIn)}–${e.s.clockOut?hm(e.s.clockOut):'…'}　工時 ${dur(e.s.clockIn,e.s.clockOut||(isToday?nowIso():e.s.clockIn))}` : '—';
    const doneHTML=e.done.length? e.done.map(v=>vline(v,` <span class="pill ok" style="font-size:10px">完成</span> <span class="muted" style="font-size:12px">剪 ${editDaysLabel(v)||'-'} 天・工時 ${minLabel(v.durationMin)}</span>`)).join("")
        : '<div class="muted" style="font-size:13px;margin-top:4px">當日無完成</div>';
    const wipHTML=isToday?(e.wip.length? e.wip.map(v=>vline(v,' <span class="pill wa" style="font-size:10px">進行中</span>'+daySmall(v))).join("")
        : '<div class="muted" style="font-size:13px;margin-top:4px">目前無進行中</div>'):'';
    const ackPill=(t)=> t.assignedBy ? (t.ack?' <span class="pill ok" style="font-size:10px">已接收</span>':' <span class="pill em" style="font-size:10px">尚未接收</span>') : '';
    const taskHTML=e.tasks.length? e.tasks.map((t,ti)=>`<div style="margin:5px 0"><b style="color:var(--muted)">${ti+1}.</b> ${esc(t.title)}${t.assignedBy?' <span class="muted" style="font-size:11px">[指派]</span>':''}${t.done?'':ackPill(t)} ${t.done?'<span class="pill ok" style="font-size:10px">完成</span>':'<span class="pill em" style="font-size:10px">未完成</span>'}${t.contact?`<div class="muted" style="font-size:12px;margin:1px 0 0 16px">對接窗口：<b style="color:var(--gold-dk)">${esc(t.contact)}</b></div>`:''}${t.report?`<div class="muted" style="font-size:12px;margin:1px 0 0 16px">回報：${esc(t.report)}</div>`:'<div class="muted" style="font-size:12px;margin:1px 0 0 16px">（未填回報）</div>'}</div>`).join("")
        : '<div class="muted" style="font-size:13px;margin-top:4px">當日無交辦工作</div>';
    // 我交辦給他的：跨日期追蹤，知道交給誰、收到沒、花多久、處理結果、下一步、做完沒
    const openHTML=e.assignedOpen.map(t=>{
      const elapsed=t.ackAt?durationMin(t.ackAt,nowIso()):null;
      const timeLine=t.ackAt
        ? `<div style="font-size:12px;margin-top:2px"><span class="muted">已接收 ${hm(t.ackAt)} ·</span> <b style="color:var(--gold-dk)">計時中 ${minLabel(elapsed)}</b></div>`
        : `<div style="font-size:12px;margin-top:2px;color:var(--red);font-weight:700">尚未接收</div>`;
      return `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--gold)">
        <div style="font-weight:600;font-size:13.5px">${esc(t.title)} ${t.ack?'<span class="pill ok" style="font-size:10px">已接收</span>':'<span class="pill em" style="font-size:10px">尚未接收</span>'} <span class="pill em" style="font-size:10px">未完成</span></div>
        <div class="muted" style="font-size:11px;margin-top:2px">交辦日 ${esc((t.date||'').slice(5)||'-')}</div>
        ${t.contact?`<div style="font-size:12px;margin-top:2px"><span class="muted">對接窗口：</span><b style="color:var(--gold-dk)">${esc(t.contact)}</b></div>`:''}
        ${timeLine}
        <div style="font-size:12px;margin-top:3px"><span class="muted">處理結果／下一步：</span>${t.report?linkify(t.report):'<span style="color:var(--red);font-weight:600">尚未回報</span>'}</div>
        ${mateChips(t)}${taskThread(t, true)}
        <div class="row" style="gap:6px;margin-top:6px">
          <button class="btn sec sm" style="padding:4px 10px" onclick="transferTask('${t.id}')">轉移</button>
          <button class="btn danger sm" style="padding:4px 10px" onclick="delTask('${t.id}')">刪除</button>
        </div>
      </div>`;}).join("");
    const doneHTMLa=e.assignedDone.map(t=>{
      const took=durationMin(t.ackAt||t.createdAt,t.doneAt);
      return `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--gold)">
        <div style="font-weight:600;font-size:13.5px">${esc(t.title)} <span class="pill ok" style="font-size:10px">已完成</span></div>
        <div class="muted" style="font-size:11px;margin-top:2px">完成 ${String(t.doneAt||'').slice(5,10)} ${hm(t.doneAt)} · <b style="color:var(--green)">耗時 ${minLabel(took)}</b></div>
        ${t.contact?`<div style="font-size:12px;margin-top:2px"><span class="muted">對接窗口：</span><b style="color:var(--gold-dk)">${esc(t.contact)}</b></div>`:''}
        ${t.report?`<div style="font-size:12px;margin-top:3px"><span class="muted">結果：</span>${esc(t.report)}</div>`:''}
        <div class="row" style="gap:6px;margin-top:6px">
          <button class="btn sec sm" style="padding:4px 10px" onclick="delTask('${t.id}')">刪除</button>
        </div>
      </div>`;}).join("");
    const trackHTML=(e.assignedOpen.length||e.assignedDone.length)?`<div style="margin-top:12px;padding:10px 12px;background:var(--amberbg);border:1px solid var(--gold);border-radius:6px">
      <b style="font-size:13px;color:var(--gold-dk)">我交辦給他的</b>
      ${e.assignedOpen.length?`<div style="margin-top:4px"><span class="pill wa" style="font-size:10px">待辦 ${e.assignedOpen.length}</span></div>${openHTML}`:''}
      ${e.assignedDone.length?`<div style="margin-top:10px"><span class="pill ok" style="font-size:10px">當日完成 ${e.assignedDone.length}</span></div>${doneHTMLa}`:''}
    </div>`:'';
    return `<div class="card">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px">
        <b style="font-size:16px">${esc(e.name)}</b>
        <span>${statusPill(e.s)}</span>
      </div>
      <div class="muted" style="font-size:13px;margin-top:2px">上班 ${att}</div>
      <div class="mstat">
        <div><div class="n ${e.done.length?'':'muted'}">${e.done.length}</div><div class="l">完成上架</div></div>
        <div><div class="n ${e.tasks.length&&e.tasks.filter(t=>t.done).length<e.tasks.length?'warn':''} ${e.tasks.length?'':'muted'}">${e.tasks.filter(t=>t.done).length}/${e.tasks.length}</div><div class="l">交辦完成</div></div>
      </div>
      ${trackHTML}
      <div style="margin-top:12px"><b style="font-size:13px">剪輯進度</b>${doneHTML}</div>
      ${isToday?`<div style="margin-top:10px"><b style="font-size:13px">進行中（未完成）</b>${wipHTML}</div>`:''}
      <div style="margin-top:10px"><b style="font-size:13px">交辦回報</b>${taskHTML}</div>
    </div>`;
}
// 儀表板：累計 KPI（剪片量/速度/工時/寵粉/交辦）＋綜合之星
function dashKpi(editors, fin, allTasks){
  const kpi=editors.map(name=>{ const my=fin.filter(v=>v.editor===name);
    const days=my.map(editDays).filter(x=>x!=null); const avgDays=days.length?(days.reduce((a,b)=>a+b,0)/days.length):null;
    const mins=my.map(v=>v.durationMin).filter(x=>typeof x==="number"); const avgMin=mins.length?Math.round(mins.reduce((a,b)=>a+b,0)/mins.length):null;
    const sales=my.filter(v=>(v.productUrl||"").trim()||(Array.isArray(v.products)&&v.products.some(p=>p&&p.name))).length;
    const aDone=realTasks(allTasks).filter(t=>t.user===name && t.assignedBy && t.done);
    const aMins=aDone.map(t=>durationMin(t.ackAt||t.createdAt,t.doneAt)).filter(x=>typeof x==="number");
    const aAvg=aMins.length?Math.round(aMins.reduce((a,b)=>a+b,0)/aMins.length):null;
    return {name, count:my.length, avgDays, avgMin, sales, aCount:aDone.length, aAvg}; });
  // 各項最佳（用於標綠）：剪片最快＝平均天數最低、交辦最多、交辦最快
  const okEditors=kpi.length>1;
  const bestEdit=Math.min(Infinity,...kpi.filter(k=>k.avgDays!=null).map(k=>k.avgDays));
  const bestACount=Math.max(0,...kpi.map(k=>k.aCount));
  const bestATime=Math.min(Infinity,...kpi.filter(k=>k.aAvg!=null).map(k=>k.aAvg));
  // 綜合之星：以「產量(剪片完成)」為主，剪片速度次之，交辦完成/速度只當加分
  // 標準化 0~1；若該項只有一人有值(無差異)就不給分，避免「唯一一人」直接拿滿分而蓋過大量剪片
  let starName=null;
  if(okEditors){
    const norm=(v,arr,low)=>{ const xs=arr.filter(x=>x!=null); if(!xs.length) return 0; const mn=Math.min(...xs),mx=Math.max(...xs);
      if(v==null) return 0; if(mx===mn) return 0; return low?(mx-v)/(mx-mn):(v-mn)/(mx-mn); };
    const cC=kpi.map(k=>k.count), cD=kpi.map(k=>k.avgDays), cA=kpi.map(k=>k.aCount), cT=kpi.map(k=>k.aAvg);
    // 權重：剪片完成 3、剪片速度 1.5、交辦完成 1、交辦速度 0.5
    const scored=kpi.map(k=>({name:k.name, s:3*norm(k.count,cC,false)+1.5*norm(k.avgDays,cD,true)+1*norm(k.aCount,cA,false)+0.5*norm(k.aAvg,cT,true), act:(k.count||0)+(k.aCount||0)}))
      .filter(x=>x.act>0).sort((a,b)=>b.s-a.s);
    if(scored.length && scored[0].s>0) starName=scored[0].name;
  }

  return {kpi, okEditors, bestEdit, bestACount, bestATime, starName};
}
// 儀表板：排程健康／毛片庫存＋未來 35 天視覺帶
function dashSchedule(){
  // 防呆：指派毛片只針對台灣毛片，海外(locale)/蝦皮(channel)二創殼不列入計數與可指派清單
  // v252（老闆指定）：「Asmeer 自己新增的內容，台灣的剪輯不需要看到」——Asmeer
  // 這種海外同事自己原創拍英文/泰文內容，locale／channel 都是空的（它們是「源片」
  // 不是「版本殼」），isSourceVid() 判斷不出語言，上面那句註解的防呆其實沒做到——
  // 一樣會被算進這個池子，混進台灣管理層指派給中文剪輯的清單。改成同時用
  // zoneOfVideo() 擋掉海外語言的源片，跟影片庫原本「源片看原本語言分區」的規矩
  // 一致，不是另外發明一條。
  const g=scheduleGlance();
  const poolAll=(STATE.videos||[]).filter(v=>isSourceVid(v) && v.stage==="待處理" && zoneOfVideo(v)==="tw");
  const poolN=poolAll.length;
  // 指派清單照「預排上片日期」排：先要上片的先派。沒排日期的沉到最下面 ——
  // 它們沒有時間壓力，混在有日期的中間只會把急的那些擠下去。
  // 急件插到最前面（主管自己標的，標了就是要它先被看到）。
  // 以前是照 id 排（≈ 建檔順序），跟「什麼時候要上片」完全無關。
  // v246（老闆指定）：「影片指派時，如果沒有建立雲端連結只有名字，不要出現在指派
  // 的區域」——只有片名、毛片連結還沒開的那些片，指派給剪輯也沒東西可剪，
  // 不該混進這張挑片清單。
  // v249（老闆指定）：「指派的畫面，裡面的清單，只要出現帶剪的、不要未拍的」——
  // 這句話講的就是影片庫本來就有的「未拍／待剪」分界（vidShot，見下面的定義），
  // 比單看雲端連結精準：換成 vidShot(v) 之後 v246 要擋的那種「只有名字」舊片
  // 也一樣會被擋下來（沒連結就不會有 shotAt／rawLink／claimedBy，vidShot 一樣是
  // false），不用兩條規則各管各的。
  const unassignedPool=poolAll.filter(v=>!v.assignedTo && vidShot(v)).sort((a,b)=>
      (isUrgent(b)?1:0)-(isUrgent(a)?1:0)
   || String(a.scheduledDate?String(a.scheduledDate).slice(0,10):"9999").localeCompare(
      String(b.scheduledDate?String(b.scheduledDate).slice(0,10):"9999"))
   || String(a.id).localeCompare(String(b.id)));
  const assignCount={}; poolAll.forEach(v=>{ if(v.assignedTo) assignCount[v.assignedTo]=(assignCount[v.assignedTo]||0)+1; });
  const noSchedN=(STATE.videos||[]).filter(v=>isSourceVid(v) && vidSegment(v)==="newNoSched").length;
  const wipN=(STATE.videos||[]).filter(v=>isSourceVid(v) && v.stage==="剪輯中").length;
  const runwayCls=g.runway>=7?'ok':(g.runway>=3?'wa':'em');
  // ---- 未來 35 天排程視覺帶 ----
  const STRIP_N=35; const strip=[];
  for(let off=0;off<STRIP_N;off++){ const d=new Date(today+"T00:00:00"); d.setDate(d.getDate()+off); const ds=d.toISOString().slice(0,10);
    const b=dayBreakdown(ds); strip.push({ds,off,total:b.total,target:b.target,st:b.full?'full':(b.total>0?'part':'none')}); }
  const reD=new Date(today+"T00:00:00"); reD.setDate(reD.getDate()+Math.max(g.runway-1,0)); const runwayEnd=reD.toISOString().slice(0,10);
  const gapN=strip.filter(x=>x.st!=='full').length;
  const stripHTML=strip.map(x=>{ const wd="日一二三四五六"[new Date(x.ds+"T00:00:00").getDay()];
    return `<div class="sday sd-${x.st} ${x.off===0?'sd-today':''}" title="${x.ds}（${wd}）已排 ${x.total}/${x.target}" onclick="CUR_TAB='cal';CAL_YM=null;buildNav();render()">
      <span class="sd-wd">${wd}</span><span class="sd-n">${+x.ds.slice(8,10)}</span><span class="sd-c">${x.total}/${x.target}</span></div>`; }).join("");

  return {g, poolN, unassignedPool, assignCount, noSchedN, wipN, stripHTML, runwayEnd, gapN};
}
// 儀表板：員工視角卡（管理員專用，以員工身分唯讀預覽）
function dashViewAsCard(){
  return `<div class="card" style="border-color:var(--accent)">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <div><b style="font-size:16px">👁 員工視角</b></div>
      <div class="row" style="gap:8px">
        <select id="va_who" style="min-width:140px"><option value="">— 選擇員工 —</option>${/* ⚠️ v217：以前這裡是手寫的職位清單，加了「設計師」沒人記得改，老闆：「我看不到 Jessica 的員工視角」。
      員工視角就是「每一個人」—— 直接用 STAFF_ROLES，以後加職位不會再漏。 */''}${staffOptGroups(STAFF_ROLES.concat("manager"))}</select>
        <button class="btn sm" onclick="enterViewAs(document.getElementById('va_who').value)">進入</button>
      </div>
    </div>
  </div>`;
}
// ── 交辦追蹤：不分日期、涵蓋所有職位 ────────────────────────────
// 老闆：「老闆交辦的任務要怎麼樣能夠回看，看有沒有完成，不要隔一天就消失」。
//
// 原本的問題（正式資料實測 2026-09-08）：交辦共 70 筆、散在 9 個不同日期，
// 但畫面上一律只看「今天」那一天 —— 今天日期的只有 2 筆，另外 68 筆得先知道
// 是哪一天派的、再逐日往回點才找得到。
// 更糟的是 70 筆裡有 34 筆派給非剪輯（客服 19、選品 5、出貨 5、海外 2、人資 1），
// 而儀表板的個人卡只列剪輯 —— 那 34 筆連往回點都看不到。
//
// 這張卡刻意**不看日期**：未完成的一律列出來（拖幾天都跑不掉），
// 已完成的照完成時間由新到舊，看得到是誰、什麼時候做完的。
// ── 交辦追蹤（v174 改成「留在發訊方，按 OK 才封存」）───────────────
// 老闆：「就是看誰發出去的（包含員工）對方有回或是沒有回，都會留在發訊方，
//        直到發訊方按下『OK』才會封存起來，不然可以一直互動，互傳。」
//
// 兩個關鍵字：
//   ① **發訊方**：這張卡問的是「我派出去的」，不是「派給我的」。誰派的就留在誰那裡。
//      所以它不再是主管專用 —— 員工派給員工的，也留在那個員工自己的畫面上。
//   ② **按 OK 才收**：收掉的條件不是「對方打勾完成」，是**發訊的人自己認可**。
//      對方說做完了但做得不對，一樣留著；沒按 OK 就可以一直在留言串裡來回。
let ASG_TRACK="open";                    // open＝還沒收（未封存）｜arch＝已封存｜all
let ASG_SCOPE="mine";                    // mine＝我派的｜all＝全公司（只有主管切得動）
function setAsgTrack(v){ ASG_TRACK=v; render(); }
function setAsgScope(v){ ASG_SCOPE=(v==="all")?"all":"mine"; render(); }
const canSeeAllAssigned=()=>!VIEW_AS && currentRole()==="boss";
// 我派出去的交辦。主管可以切成「全公司」（含 Regina 與同事之間派的）——
// 老闆要看得到整間公司交辦了什麼，但預設仍然是「我派的」，不然自己派的會被淹掉。
function myAssignedOut(){
  const me=currentUser();
  const all=canSeeAllAssigned() && ASG_SCOPE==="all";
  return Object.values((STATE&&STATE.tasks)||{})
    .filter(t=>isTask(t) && String(t.assignedBy||"").trim() && (all || t.assignedBy===me));
}
const taskArchived=(t)=>!!(t && t.archived);
// 誰可以按 OK：派這件事的人本人。主管另外有一把萬能鑰匙（他要能清掉離職同事留下的）
function canArchiveTask(t){
  if(VIEW_AS || !t) return false;
  // v183：同事之間的訊息（kind:"p2p"）發訊人寫在 from、不是 assignedBy。
  // 老闆訂的規矩是「都會留在發訊方，直到發訊方按下 OK 才會封存起來」——
  // 那條規矩沒有分「交辦」還是「訊息」，所以兩種都要收得起來。
  return String(t.assignedBy||t.from||"")===currentUser() || currentRole()==="boss";
}
function archiveTask(id, on){
  const t=taskById(id);
  if(!canArchiveTask(t)){ toast(T("只有交辦的人可以收起來","Only the person who assigned it can archive it"),true); return; }
  dbUpdate("tasks", id,
    on ? {archived:true, archivedAt:nowIso(), archivedBy:currentUser()}
       : {archived:false, archivedAt:"", archivedBy:""},
    {action: on?"交辦封存（按 OK）":"交辦取消封存", target:(t&&t.title)||id});
}
function asgTrackRow(t){
  const arch=taskArchived(t);
  const st = t.done ? `<span class="pill ok" style="font-size:10px">${T("對方回報完成","Marked done")} ${String(t.doneAt||"").slice(5,16).replace("T"," ")}</span>`
           : !t.ack ? `<span class="pill em" style="font-size:10px">${T("還沒看","Unopened")}</span>`
           : `<span class="pill wa" style="font-size:10px">${T("進行中","In progress")}</span>`;
  // 拖了幾天：只對還沒做完、也還沒收起來的算。做完的、封存的講天數沒有意義
  const late = (!t.done && !arch && String(t.date||"")<today) ? daysBetween(String(t.date).slice(0,10), today) : 0;
  const mates=taskMates(t);
  const okBtn = canArchiveTask(t)
    ? (arch ? `<button class="btn sec sm" style="flex:none;padding:3px 10px;font-size:11px"
                 onclick="archiveTask('${esc(jsEsc(t.id))}',false)"
                 title="${T("放回還沒收的清單","Put it back on the open list")}">${T("重新打開","Reopen")}</button>`
            : `<button class="btn sm" style="flex:none;padding:3px 14px;font-size:12px;font-weight:800"
                 onclick="archiveTask('${esc(jsEsc(t.id))}',true)"
                 title="${T("這件事我認可了，收起來","I'm happy with this — archive it")}">OK</button>`)
    : "";
  return `<div style="padding:9px 0;border-bottom:1px solid var(--line)${arch?';opacity:.62':''}">
    <div class="row" style="gap:6px;align-items:baseline;flex-wrap:wrap">
      <span class="muted" style="font-size:11px;flex:none">${esc(String(t.date||"").slice(5))}</span>
      ${personChip(String(t.user||""), "", mates.length>1?groupColors(mates):null)}
      ${st}
      ${late>0?`<span class="pill em" style="font-size:10px">${T("拖了 "+late+" 天", late+"d late")}</span>`:''}
      ${arch?`<span class="pill" style="font-size:10px">${T("已封存","Archived")} ${String(t.archivedAt||"").slice(5,10)}</span>`:''}
      ${(ASG_SCOPE==="all"&&t.assignedBy&&t.assignedBy!==currentUser())?`<span class="muted" style="font-size:11px">${esc(dispName(t.assignedBy))} ${T("派的","assigned")}</span>`:''}
      <span style="flex:1"></span>${okBtn}
    </div>
    <div style="font-size:13.5px;margin-top:3px;overflow-wrap:anywhere">${linkify(t.title)}</div>
    ${(t.report||"").trim()
      ? `<div class="muted" style="font-size:12px;margin-top:2px">${T("處理狀況","Progress")}：${linkify(t.report)}</div>`
      : (t.done?'':`<div style="font-size:12px;margin-top:2px;color:var(--red)">${T("還沒回報","No progress note yet")}</div>`)}
    ${fold(T("留言與圖片","Messages & images"), taskMsgs(t).length||null, taskThread(t, true))}
  </div>`;
}
// 草稿那一折（就在交辦追蹤裡面）：只有自己看得到
function asgDraftFold(){
  const list=myDrafts();
  const rows=list.map(d=>{
    const pic=picSafe(d.pic)?`<a href="${esc(d.pic)}" target="_blank" rel="noopener noreferrer"><img class="tmsg-pic" src="${esc(d.pic)}" alt="${T("草稿圖片","Draft image")}" loading="lazy"></a>`:"";
    const on=ASG_FROM_DRAFT===d.id;
    return `<div style="padding:9px 0;border-bottom:1px solid var(--line)${on?';background:var(--amberbg)':''}">
      <div class="row" style="gap:6px;align-items:baseline;flex-wrap:wrap">
        <span class="muted" style="font-size:11px">${esc(String(d.updatedAt||d.createdAt||"").slice(5,16).replace("T"," "))}</span>
        ${on?`<span class="pill wa" style="font-size:10px">${T("正在上面編輯","Loaded above")}</span>`:''}
        <span style="flex:1"></span>
        <button class="btn sm" style="flex:none;padding:3px 12px;font-size:11px" onclick="loadDraft('${esc(jsEsc(d.id))}')">${T("拿上去用","Use it")}</button>
        <button class="btn sec sm" style="flex:none;padding:3px 10px;font-size:11px" onclick="delDraft('${esc(jsEsc(d.id))}')">${T("刪除","Delete")}</button>
      </div>
      <div style="font-size:13.5px;margin-top:3px;overflow-wrap:anywhere;white-space:pre-wrap">${linkify(d.text||"")}</div>${pic}
    </div>`;
  }).join("");
  const body=`<div class="muted" style="font-size:12px;margin-top:4px">${T(
    "先寫下來、還沒決定要發給誰的都放這裡。只有你看得到；按「拿上去用」帶回上面那張卡，勾好人送出去它才會離開草稿。",
    "Things you've written but haven't decided who to send to. Only you can see these.")}</div>
    <div style="margin-top:4px">${rows||`<p class="muted" style="font-size:13px;margin:10px 0 0">${T("還沒有草稿","No drafts yet")}</p>`}</div>`;
  return fold(T("📝 我的草稿","📝 My drafts"), list.length||null, body, false);
}
function dashAssignTrackCard(){
  if(VIEW_AS) return "";
  const all=myAssignedOut();
  // 「還沒收」＝沒封存的，不管對方做完沒 —— 收掉的條件是我按 OK，不是他打勾
  const open=all.filter(t=>!taskArchived(t))
    .sort((a,b)=>{
      // 沒做完的排前面（拖最久的最上面），對方回報完成的排後面（等我按 OK）
      if(!!a.done!==!!b.done) return a.done?1:-1;
      return a.done ? String(b.doneAt||b.date||"").localeCompare(String(a.doneAt||a.date||""))
                    : String(a.date||"").localeCompare(String(b.date||""));
    });
  const arch=all.filter(taskArchived)
    .sort((a,b)=>String(b.archivedAt||b.date||"").localeCompare(String(a.archivedAt||a.date||"")));
  const list = ASG_TRACK==="arch" ? arch : ASG_TRACK==="all" ? open.concat(arch) : open;
  const tab=(k,label,n)=>`<button class="vtab ${ASG_TRACK===k?'on':''}" onclick="setAsgTrack('${k}')"><span>${label}</span> <span class="vtab-n">${n}</span></button>`;
  const scope=canSeeAllAssigned()
    ? `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
        <button class="btn ${ASG_SCOPE==="mine"?"":"sec"} sm" style="padding:3px 12px;font-size:11px" onclick="setAsgScope('mine')">${T("我派的","Mine")}</button>
        <button class="btn ${ASG_SCOPE==="all"?"":"sec"} sm" style="padding:3px 12px;font-size:11px" onclick="setAsgScope('all')">${T("全公司","Everyone's")}</button>
       </div>` : "";
  const body=`
    <div class="muted" style="font-size:12px;margin-top:4px">${T(
      "你派出去的都留在這裡，不分日期、隔天不會消失。對方有沒有回都一樣 —— 你按下「OK」才會收起來。",
      "Everything you assigned stays here regardless of date. It only goes away when you press OK.")}</div>
    ${scope}
    <div class="vtabs" style="margin-top:8px">${tab("open",T("還沒收","Open"),open.length)}${tab("arch",T("已封存","Archived"),arch.length)}${tab("all",T("全部","All"),all.length)}</div>
    ${/* v184：這一格會自己捲動。每次資料同步（幾秒一次）就整頁重畫，
          沒有 keepscroll 的話捲動位置會歸零 —— 老闆：「我往下滑看過去的留言，
          你停約三秒就會跳回最上面? 我無法看。」
          ⚠️ keepscroll **一定要帶 id**，render() 是靠 id 對回去的。 */''}
    <div id="asgtrack_scroll" class="keepscroll" style="margin-top:6px${list.length>8?';max-height:520px;overflow-y:auto':''}">
      ${list.map(asgTrackRow).join("")||`<p class="muted" style="font-size:13px;margin:10px 0 0">${T("這一類目前沒有東西","Nothing here")}</p>`}</div>`;
    // ⚠️ 草稿夾**不放這裡** —— 這張卡跟草稿夾現在同在「傳訊息」頁上，
    //    兩份的話 asg_draft_* 那些 id 會重複，點編輯會抓到上面那一份。
  // 還沒收的件數放在標題上 —— 收起來的時候也看得到還欠幾件
  return fold(T("📋 交辦追蹤（我派出去的）","📋 What I assigned"), open.length||null, body, ASG_TRACK!=="open");
}
// 交辦卡（v174 起全公司共用一張）。
// 老闆問「不然他們平日怎麼互動?」—— 以前這張卡只有儀表板有，而儀表板只有
// 主管跟經理人看得到，所以同事之間根本派不了事情給對方。現在人人都有，
// 卡片本身完全一樣（多選、附圖、網址自動變連結、留言串），差別只有標題那一行。
//
// ⚠️ 收件清單要拿掉自己 —— 自己排給自己的工作走「＋新增工作」那條，
//    從交辦進來會變成「我交辦給我自己」，交辦成效跟追蹤都會多一筆假的。
function dashAssignTaskCard(opts){
  const o=opts||{};
  const title=o.title || T("① 指派交辦給員工","① Assign work");
  return `<div class="card" style="border-color:var(--gold)">
    <div class="row" style="align-items:baseline;gap:8px">
      <b style="font-size:16px">${esc(title)}</b>
    </div>
    ${o.hint?`<div class="muted" style="font-size:12px;margin-top:4px">${esc(o.hint)}</div>`:""}
    ${/* v182（老闆指定）：「選擇員工不要一直開在那裡佔這麼大畫面，點開再展開」。
          27 個人的勾選清單攤開就是大半個螢幕，而且大部分時候只勾一兩個人。
          收合時標題上寫「已選：小美、泓儒」—— 不點開也知道現在要發給誰。 */''}
    <details class="fold asgfold" id="asg_fold" style="margin-top:12px">
      <summary><span id="asg_who">${T("選擇員工…","Pick people…")}</span></summary>
      <div class="foldbody">
        <div class="row" style="justify-content:flex-end;margin-bottom:4px">
          <button class="btn sec sm" style="flex:none;padding:2px 10px;font-size:11px" onclick="asgToggleAll(this)">${T("全選","All")}</button>
        </div>
        ${/* v183：管理層也要選得到 —— 舊的「找主管／人資說一件事」就是被這一行取代的 */''}
        ${asgPickerHTML(["editor","intl","cs","mkt","pick","svc","ship","manager","hr","boss"])}
      </div>
    </details>
    ${/* v183（老闆指定）：訊息框跟附圖鍵同一行；訊息是多行的，平常只有一行高，
          打到第二行自己長高（見 asgGrow）。對接窗口整個拿掉，「都不用了」。 */''}
    <div style="margin-top:10px"><label>${T("訊息內容","Message")}</label>
      <div class="asgmsg">
        <textarea id="asg_txt" rows="1" oninput="asgGrow(this)"
          placeholder="${T("想說的事…（可以直接貼網址）","What's on your mind… (URLs become links)")}"></textarea>
        <label class="btn sec sm" id="asg_pic_btn"
          title="${T("附一張圖（會自動壓縮）","Attach an image (auto-compressed)")}">📷<input type="file" accept="image/*"
          style="display:none" onchange="pickAsgPic(this)"></label>
      </div>
      <span id="asg_pic_box"></span></div>
    ${/* v184（老闆指定）：「傳訊息給同事，要能夠選出現的日期，可以預排」。
          預設今天＝現在就送出去。挑未來的日期＝那天才會出現在對方的清單上，
          發訊人這邊也是那天才進「進行中」。 */''}
    <div class="row" style="gap:8px;margin-top:10px;align-items:flex-end;flex-wrap:wrap">
      <div style="flex:1;min-width:150px">
        <label style="margin:0 0 3px">${T("哪一天出現","When it appears")}</label>
        <div class="dateField"><span class="dateIco">🗓</span>
          <input id="asg_date" type="date" value="${today}" min="${today}" onchange="asgCount()"
            title="${T("預設今天＝馬上送出。挑未來的日期，那天才會出現在對方畫面上。","Defaults to today. Pick a future date to schedule it.")}"></div>
      </div>
    </div>
    <div class="row" style="gap:8px;margin-top:10px">
      <button class="btn" id="asg_go" style="flex:2" onclick="assignTaskSel()">${T("送出","Send")}</button>
      ${/* 還沒決定要發給誰的，先存起來 —— 存草稿不需要勾任何人 */''}
      <button class="btn sec" id="asg_draft" style="flex:1" onclick="saveDraft()"
        title="${T("還沒決定要發給誰？先存下來，只有你看得到","Not sure who to send it to yet? Save it — only you can see it")}">${
        ASG_FROM_DRAFT?T("更新草稿","Update draft"):T("存成草稿","Save draft")}</button>
    </div>
  </div>`;
}
// 交辦對象的勾選清單。用勾選盒不用 <select multiple>：
// 手機上的多選下拉要長按、看不到已選了誰，老闆主要是在手機上交辦的。
function asgPickerHTML(roles){
  // 自己不出現在名單上 —— 「我交辦給我自己」在追蹤與交辦成效裡都是一筆假的。
  // 要記自己的事走「＋新增工作」那條。（主管沒有 users 文件，本來就不在名單裡）
  const me=currentUser();
  const groups=staffRoleGroups(roles)        // 跟交辦下拉同一套分組，不要自己再分一次
    .map(g=>({label:g.label, people:g.people.filter(u=>u.name!==me)}))
    .filter(g=>g.people.length);
  // v185（老闆指定）：外包人員「不能傳訊息給所有同事」—— 名單上只留管理層。
  // 他有事情要問就找主管，不必也不該一個一個問同事。
  const soloSend=isOutsourced(me);
  if(soloSend){
    groups.length=0;
    const mgmt=staffSorted((STATE.users||[]).filter(u=>["manager","hr"].includes(u.role)&&u.name!==me));
    if(mgmt.length) groups.push({label:T("主管","Management"), people:mgmt});
  }
  // v183：管理員沒有 users 文件（他不是「員工」），所以永遠不會出現在上面那份名單裡。
  // 但老闆說「找主管，找hr也是一種溝通呀，全部移到溝通去」—— 要能在這裡選得到他，
  // 舊的「找主管／人資說一件事」才真的被取代掉，而不是換個地方再開一條路。
  if((roles||[]).includes("boss") && me!==ADMIN_NAME){
    groups.push({label:T("管理員","Admin"), people:[{name:ADMIN_NAME}]});
  }
  if(!groups.length) return `<p class="muted" style="font-size:12px;margin:6px 0 0">${T("還沒有可以交辦的同仁","No colleagues to assign to yet")}</p>`;
  return `<div class="asgbox">${groups.map(g=>`
    <div class="asggrp"><div class="asggrp-t">${esc(g.label)}</div>
      <div class="asggrp-p">${g.people.map(u=>{
        const c=personColor(u.name);
        return `<label class="asgp" style="border-color:${c.fg}55">
          <input type="checkbox" class="asg_p" value="${esc(u.name)}" onchange="asgCount()">
          <span style="color:${c.fg}">${esc(dispName(u.name))}</span></label>`; }).join("")}</div>
    </div>`).join("")}</div>`;
}
// 儀表板：指派毛片給員工（勾選＋收回未認領）
// ── v189（老闆指定）：指派毛片也要有搜尋欄 ──────────────────────────
// 正式資料實測：未指派的毛片一次有一百多支，要指派某一支得在 240px 高的框裡
// 慢慢捲。搜尋用的是**跟影片庫、待認領同一份欄位清單**（vidSearchText）——
// 片名、編號、文案、網址、備註都找得到，不要另外再寫一份比對規則。
let AFP_Q="";
function afpMatch(v){
  if(!AFP_Q) return true;
  return qMatch(vidSearchText(v), AFP_Q);
}
function afpShownOf(pool){ return (pool||[]).filter(afpMatch); }
// 只換掉清單那一塊，不整頁重畫 —— 整頁重畫會把游標踢出搜尋框、
// 而且已經勾好的那幾支會被清掉（勾選狀態只在 DOM 上）。
function setAfpQ(v){
  AFP_Q=String(v||"").trim();
  const box=document.getElementById("afp_list");
  if(!box){ render(); return; }
  const pool=(typeof dashSchedule==="function") ? (dashSchedule().unassignedPool||[]) : [];
  const shown=afpShownOf(pool);
  box.innerHTML=afpRowsHTML(shown);
  const n=document.getElementById("afp_n");
  if(n) n.textContent = AFP_Q ? (shown.length+"/"+pool.length) : String(pool.length);
  const clr=document.getElementById("afp_clear");
  if(clr) clr.innerHTML = AFP_Q
    ? `<button type="button" class="btn sec sm" style="flex:none" onclick="document.getElementById('afp_q').value='';setAfpQ('')">清除</button>` : "";
}
function afpRowsHTML(list){
  if(!list.length) return `<span class="muted" style="font-size:13px">${AFP_Q?("找不到符合「"+esc(AFP_Q)+"」的毛片"):"目前沒有未指派的待剪毛片"}</span>`;
  return list.map(v=>{
    const d=v.scheduledDate?String(v.scheduledDate).slice(0,10):"";
    // 上片日就是排序的依據，要看得到 —— 只印片名的話，老闆沒辦法確認順序對不對
    const late=d && d<today;
    const day=d?`<span style="font-size:11px;flex:none;color:${late?'var(--red)':'var(--gold-dk)'};font-weight:${late?800:600}"
        title="${T("預排上片日"+(late?"（已經過期）":""),"Scheduled"+(late?" (overdue)":""))}">${esc(d.slice(5))}</span>`
      :`<span class="muted" style="font-size:11px;flex:none" title="${T("還沒排上片日","No date yet")}">${T("沒排","—")}</span>`;
    return `<label style="display:flex;align-items:center;gap:8px;padding:5px 2px;cursor:pointer;border-bottom:1px solid var(--panel2)">
      <input type="checkbox" class="afp_vid" value="${esc(v.id)}" style="width:auto;margin:0;flex:none">
      ${day}<span style="flex:1;min-width:0">${urgentPill(v)}${esc(vidTitle(v))}</span>${urgentBtn(v)}</label>`;
  }).join("");
}
function dashAssignFootageCard(editors, poolN, unassignedPool, assignCount){
  const shown=afpShownOf(unassignedPool);
  return `<div class="card" style="border-color:var(--gold)">
    <b style="font-size:16px">🎬 指派毛片給員工</b>
    <div class="muted" style="font-size:12px;margin-top:4px">目前待剪毛片 <b>${poolN}</b> 支（未指派 <b id="afp_n">${AFP_Q?(shown.length+"/"+unassignedPool.length):unassignedPool.length}</b> 支）</div>
    <div class="grid cols2" style="margin-top:10px">
      <div><label>選擇員工</label>
        <select id="afp_who"><option value="">— 選擇員工 —</option>${editors.map(n=>`<option value="${esc(n)}">${esc(n)}${assignCount[n]?`（已指派 ${assignCount[n]}）`:""}</option>`).join("")}</select></div>
      <div><label>選擇毛片（勾選，可多選）</label>
        ${/* v189：搜尋框。⚠️ 全選只會勾**目前列出來的**那些 —— 搜尋完按全選，
              勾的是搜尋結果，不是全部一百多支。 */''}
        <div class="row" style="gap:6px;margin-bottom:6px;flex-wrap:wrap">
          <input id="afp_q" value="${esc(AFP_Q)}" placeholder="找毛片（片名、編號、文案、備註…）"
            style="flex:1;min-width:140px" oninput="setAfpQ(this.value)">
          <span id="afp_clear">${AFP_Q?`<button type="button" class="btn sec sm" style="flex:none" onclick="document.getElementById('afp_q').value='';setAfpQ('')">清除</button>`:""}</span>
          ${unassignedPool.length?`<button type="button" class="btn sec sm" style="flex:none" onclick="afpToggleAll(this)">全選</button>`:''}
        </div>
        <div id="afp_scroll" class="keepscroll" style="max-height:240px;overflow-y:auto;border:1.5px solid var(--line);border-radius:var(--rs);padding:6px 10px;background:#fff">
        <div id="afp_list">${afpRowsHTML(shown)}</div>
        </div></div>
    </div>
    <button class="btn" style="width:100%;margin-top:10px" onclick="assignFootage()">指派給該員工</button>
    ${Object.keys(assignCount).length?`<div style="margin-top:10px;border-top:1px solid var(--line);padding-top:8px">
      ${editors.filter(n=>assignCount[n]).map(n=>`<div class="row" style="justify-content:space-between;gap:8px;margin:4px 0">
        <span>${esc(n)}：待剪已指派 <b>${assignCount[n]}</b> 支</span>
        <button class="btn sec sm" onclick="unassignEditor('${esc(jsEsc(n))}')">收回未認領</button></div>`).join("")}
    </div>`:''}
  </div>`;
}
// 儀表板②：所選日期的團隊進度摘要（日期切換器＋四個數字）
function dashProgressCard(D, isToday, dayLabel, present, editors, teamDone, teamTasks, teamTasksDone, teamAssignedOpen){
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px">
      <b style="font-size:16px">② 工作進度與交辦回報</b>
      <div class="row" style="gap:6px;align-items:center;flex-wrap:nowrap">
        <button class="btn sec sm" onclick="shiftDateMove(-1)" title="前一天">‹</button>
        <input type="date" max="${today}" value="${D}" onchange="shiftDateSet(this.value)" style="width:auto">
        <button class="btn sec sm" onclick="shiftDateMove(1)" title="後一天" ${D>=today?'disabled style="opacity:.4"':''}>›</button>
      </div>
    </div>
    <div class="muted" style="font-size:13px;margin-top:8px"><b style="color:var(--txt)">${D}（${weekdayZh(D)}）</b> <span class="pill ${isToday?'wa':'ok'}" style="font-size:10px;margin-left:4px">${dayLabel}</span></div>
    <div class="mstat">
      <div><div class="n ${present<editors.length?'warn':''}">${present}/${editors.length}</div><div class="l">出勤人數</div></div>
      <div><div class="n ${teamDone?'':'muted'}">${teamDone}</div><div class="l">完成上架</div></div>
      <div><div class="n ${teamTasks&&teamTasksDone<teamTasks?'warn':''} ${teamTasks?'':'muted'}">${teamTasksDone}/${teamTasks}</div><div class="l">交辦完成</div></div>
      ${teamAssignedOpen?`<div><div class="n warn">${teamAssignedOpen}</div><div class="l">交辦待結</div></div>`:''}
    </div>
  </div>`;
}
// 儀表板③：未來影片排程（連續排滿天數＋35 天視覺帶）
function dashRunwayCard(g, runwayEnd, stripHTML, gapN, poolN, wipN, noSchedN){
  return `<div class="card">
    <b style="font-size:16px">③ 未來影片排程</b>
    <div style="display:flex;align-items:baseline;gap:10px;margin-top:12px;flex-wrap:wrap">
      <span style="font-family:var(--serif);font-size:40px;font-weight:700;line-height:1;color:${g.runway>=7?'var(--green)':(g.runway>=3?'var(--gold-dk)':'var(--red)')}">${g.runway}</span>
      <span style="font-size:15px">天完整排程</span>
      <span class="muted" style="font-size:13px">從今天起連續排滿到 <b style="color:var(--txt)">${g.runway>0?runwayEnd+'（'+weekdayZh(runwayEnd)+'）':'—（今天就缺）'}</b></span>
    </div>
    ${/* v194（老闆指定）：「並不是每天都要四支新的影片」。上面那個數字是「湊不湊得滿」
          （重播也算），下面這行才是「還要不要去拍」。兩件事分開寫，不要混成一個數字。 */''}
    <div style="display:flex;align-items:baseline;gap:10px;margin-top:8px;flex-wrap:wrap">
      <span style="font-family:var(--serif);font-size:26px;font-weight:700;line-height:1;color:${g.newRunway>=RUNWAY_TARGET?'var(--green)':(g.newRunway>=14?'var(--gold-dk)':'var(--red)')}">${g.newRunway}</span>
      <span style="font-size:14px">天有新片</span>
      <span class="muted" style="font-size:12px">每天至少 ${g.newTarget} 支新的${g.newRunway>=RUNWAY_TARGET?'　✓ 不用急著拍':'　⚠ 要拍片了'}</span>
    </div>
    <div class="sstrip" style="margin-top:12px">${stripHTML}</div>
    <div class="row" style="gap:14px;margin-top:4px;font-size:11px">
      <span class="muted"><i class="slg slg-full"></i> 已排滿</span>
      <span class="muted"><i class="slg slg-part"></i> 不足</span>
      <span class="muted"><i class="slg slg-none"></i> 未排（缺片）</span>
    </div>
    <div class="row" style="gap:8px;margin-top:14px;border-top:1px solid var(--line);padding-top:12px">
      <span class="pill ${gapN?'em':'ok'}">未來 35 天缺 ${gapN} 天</span>
      <span class="pill ${poolN?'wa':'ok'}">待剪毛片 ${poolN}</span>
      <span class="pill wa">製作中 ${wipN}</span>
      <span class="pill ${noSchedN?'wa':'ok'}">新片未排程 ${noSchedN}</span>
    </div>
  </div>`;
}
// 儀表板④：員工長期績效（累計）＋綜合之星
function dashKpiCard(kpi, starName, okEditors, bestEdit, bestACount, bestATime){
  const minLabel=dashMin;
  return `<div class="card">
    <b style="font-size:16px">④ 員工長期績效（累計・全期）</b>
    ${starName?`<div style="margin-top:10px;padding:10px 14px;background:var(--amberbg);border:1px solid var(--gold);border-radius:6px;display:flex;align-items:center;gap:10px">
      <span style="font-size:22px;color:var(--signal)">✦</span>
      <div><div style="font-family:var(--serif);font-size:17px;font-weight:700">綜合表現之星　${esc(starName)}</div>
      <div class="muted" style="font-size:12px">以產量(剪片完成)為主，兼看剪片速度與交辦表現</div></div></div>`:''}
    <div class="muted" style="font-size:12px;margin-top:8px">綠色＝該項表現最佳：剪片最快、交辦完成最多、交辦完成最快</div>
    <table class="responsive" style="margin-top:10px"><thead><tr><th>剪輯</th><th>剪片完成</th><th>剪片速度</th><th>平均工時</th><th>寵粉</th><th>交辦完成</th><th>交辦速度</th></tr></thead>
    <tbody>${kpi.map(k=>`<tr><td data-label="剪輯"><b>${k.name===starName?'<span style="color:var(--signal)">✦</span> ':''}${esc(k.name)}</b></td>
      <td data-label="剪片完成">${k.count}</td>
      <td data-label="剪片速度" class="${okEditors&&k.avgDays!=null&&k.avgDays===bestEdit?'pos':''}">${k.avgDays!=null?k.avgDays.toFixed(1)+' 天':'—'}</td>
      <td data-label="平均工時">${minLabel(k.avgMin)}</td>
      <td data-label="寵粉">${k.sales}</td>
      <td data-label="交辦完成" class="${okEditors&&k.aCount&&k.aCount===bestACount?'pos':''}">${k.aCount}</td>
      <td data-label="交辦速度" class="${okEditors&&k.aAvg!=null&&k.aAvg===bestATime?'pos':''}">${k.aAvg!=null?minLabel(k.aAvg):'—'}</td></tr>`).join("")||'<tr><td colspan="7" class="muted">尚無資料</td></tr>'}</tbody></table>
    <div style="margin-top:14px"><a class="btn sec sm" href="${META_DASH_URL}" target="_blank">開啟短影音外部成效儀表板 →</a></div>
  </div>`;
}

// ===================================================================
// 團隊看板（全員都看得到）：大家互相知道彼此今天在做什麼
// 三塊 —— ①今日成效（每人一張卡：出勤、完成、進行中、老闆交辦了什麼＋處理狀況）
//         ②本月成效（一張表）
// 純檢視：沒有按鍵、沒有連結、不寫任何資料。人資只有這一頁。
// ===================================================================
// 團隊看板只列同區的人 —— 卡片上會寫出每個人今天完成的影片標題，
// 不分區的話台灣看得到英文／泰文片名、海外看得到中文毛片名。
// 管理層（管理員／經理人／人資）看全部，也永遠對所有人可見（大家要找得到主管）。
function teamStaff(){
  return staffSorted((STATE.users||[]).filter(u=>STAFF_ROLES.includes(u.role||"editor") && seesPerson(u.name)));
}
// 某人「今天」的成效：出勤、今日完成、進行中、交辦完成
function teamDayStat(name, allTasks){
  const s=(STATE.shifts||{})[shiftId(name,today)];
  const done=(STATE.videos||[]).filter(v=>v.editor===name&&isPublished(v)&&String(v.finishedAt||"").slice(0,10)===today);
  const wip=(STATE.videos||[]).filter(v=>(v.claimedBy===name||v.editor===name)&&v.stage==="剪輯中");
  const tasks=realTasks(allTasks).filter(t=>t.user===name&&t.date===today)
    .sort((a,b)=>String(a.createdAt||"").localeCompare(String(b.createdAt||"")));
  const workMin=(s&&s.clockIn)?durationMin(s.clockIn, s.clockOut||nowIso()):null;
  return {s, done, wip, tasks, notices:noticesOf(name), workMin};
}
// 某人「某個月」的成效：完成量、剪片速度、平均工時、帶商品、出勤天數、交辦完成
function teamMonthStat(name, allTasks, ym){
  const fin=(STATE.videos||[]).filter(v=>v.editor===name&&countsAsDone(v)&&String(v.finishedAt||"").slice(0,7)===ym);
  const days=fin.map(editDays).filter(x=>x!=null);
  const mins=fin.map(v=>v.durationMin).filter(x=>typeof x==="number");
  const tasks=realTasks(allTasks).filter(t=>t.user===name&&String(t.date||"").slice(0,7)===ym);
  return {
    count: fin.length,
    avgDays: days.length?(days.reduce((a,b)=>a+b,0)/days.length):null,
    avgMin: mins.length?Math.round(mins.reduce((a,b)=>a+b,0)/mins.length):null,
    sales: fin.filter(v=>(v.productUrl||"").trim()||(Array.isArray(v.products)&&v.products.some(p=>p&&p.name))).length,
    att: Object.values(STATE.shifts||{}).filter(s=>s&&s.user===name&&String(s.date||"").slice(0,7)===ym&&s.clockIn).length,
    tDone: tasks.filter(t=>t.done).length,
    tAll: tasks.length,
  };
}
// ── 本月成效的圖表（v126）────────────────────────────────────────────
// 原本只有一張七欄的表。表能給精確值，但看不出「誰在哪幾天有產出、誰斷檔、
// 月底有沒有塞車」—— 那是形狀問題，要用圖。表留著，圖加在上面。
//
// 兩張圖各自回答一個問題：
//   熱力圖  這個月每一天、每個人各完成幾支（時間×人的分布）
//   長條圖  這個月誰做了多少（單一量的排序比較）
// 兩張都只列會剪片的人 —— 行銷／客服／出貨不剪片，畫出來整列是空的，
// 看起來像「這個人沒做事」，那是騙人的。他們的交辦完成在下面的表裡。

// 一個月有幾天（ym = "YYYY-MM"）
function ymDays(ym){ const y=+String(ym).slice(0,4), m=+String(ym).slice(5,7); return new Date(y,m,0).getDate(); }
// ym 這個月第 d 天是禮拜幾
function ymDow(ym,d){ return new Date(`${ym}-${String(d).padStart(2,"0")}T00:00:00`).getDay(); }
// 一人一列、一天一格：那天完成上片幾支
function teamHeatData(staff, ym){
  const days=ymDays(ym);
  const idx={}; const rows=staff.map(u=>{ const r={u, cells:new Array(days).fill(0), total:0}; idx[u.name]=r; return r; });
  (STATE.videos||[]).forEach(v=>{
    if(!countsAsDone(v)) return;
    const f=String(v.finishedAt||"").slice(0,10);
    if(f.slice(0,7)!==ym) return;
    const r=idx[v.editor]; if(!r) return;
    const d=+f.slice(8,10); if(!(d>=1&&d<=days)) return;
    r.cells[d-1]++; r.total++;
  });
  const dayTotals=new Array(days).fill(0);
  rows.forEach(r=>r.cells.forEach((n,i)=>{ dayTotals[i]+=n; }));
  const max=rows.reduce((a,r)=>Math.max(a, ...r.cells), 0);
  // 多的排上面，跟下面的長條圖同一個順序 —— 兩張圖的列對得起來才好互相參照
  rows.sort((a,b)=>b.total-a.total || String(a.u.name).localeCompare(String(b.u.name)));
  return {days, rows, dayTotals, max};
}
// 幾支 → 第幾階顏色（0＝沒有）。五階，最大值撐滿最深的那一階。
function heatLevel(n, max){
  if(!n) return 0;
  if(max<=1) return 5;
  return Math.max(1, Math.min(5, Math.ceil(n/max*5)));
}
function teamHeatCard(staff, ym){
  const list=staff.filter(u=>!noEdit(u));
  if(!list.length) return "";
  const {days, rows, dayTotals, max}=teamHeatData(list, ym);
  const todayD=(today.slice(0,7)===ym)? +today.slice(8,10) : days;   // 這個月的話，今天之後還沒發生
  const dow=T("日,一,二,三,四,五,六","Su,Mo,Tu,We,Th,Fr,Sa").split(",");   // 中文一個字、英文兩個字母
  const head=Array.from({length:days},(_,i)=>{ const d=i+1, w=ymDow(ym,d);
    return `<th class="hm-d${(w===0||w===6)?' wk':''}${d===todayD?' now':''}" title="${ym}-${String(d).padStart(2,"0")}（${dow[w]}）">${d}</th>`; }).join("");
  const body=rows.map(r=>`<tr>
      <th class="hm-n" title="${esc(r.u.name)}">${esc(r.u.name)}</th>
      ${r.cells.map((n,i)=>{ const d=i+1, future=d>todayD;
        if(future) return `<td class="hm-c hm-f"></td>`;
        const lv=heatLevel(n,max);
        const tip=`${r.u.name}・${ym}-${String(d).padStart(2,"0")} ${dow[ymDow(ym,d)]}　`
          + (n? T("完成 "+n+" 支","published "+n) : T("沒有完成上片","nothing published"));
        return `<td class="hm-c l${lv}" title="${esc(tip)}">${n?`<span>${n}</span>`:""}</td>`;
      }).join("")}
      <td class="hm-t">${r.total}</td></tr>`).join("");
  const foot=`<tr><th class="hm-n hm-sum">${T("每日合計","Daily")}</th>
      ${dayTotals.map((n,i)=>`<td class="hm-c hm-sum">${(i+1)<=todayD&&n?n:""}</td>`).join("")}
      <td class="hm-t hm-sum">${dayTotals.reduce((a,b)=>a+b,0)}</td></tr>`;
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap">
      <b style="font-size:15px">${T("每天完成上片","Published per day")}</b>
      <span class="hm-key">${T("少","less")}
        ${[0,1,2,3,4,5].map(l=>`<i class="hm-c l${l}"></i>`).join("")}
        ${T("多","more")}${max?`　<span class="muted">${T("單日最多 "+max+" 支","peak "+max)}</span>`:""}</span>
    </div>
    <div class="muted" style="font-size:12px;margin-top:4px">${T(
      "顏色越深＝那天完成越多，淺灰格＝那天沒有完成上片。<b>Regina 審過的才算</b>，還在待審的先不計入。",
      "Darker = more finished that day; a pale cell means none. Only clips Regina has approved are counted.")
      + (today.slice(0,7)===ym ? T("今天之後的日子不畫格子。"," Days after today are left undrawn.") : "")}</div>
    <div class="hm-wrap"><table class="hm">
      <thead><tr><th class="hm-n"></th>${head}<th class="hm-t">${T("合計","Total")}</th></tr></thead>
      <tbody>${body}${foot}</tbody></table></div>
  </div>`;
}
// 本月完成上片排行：單一數量的比較，橫條最好讀（名字長度不影響、直接標數字）
function teamBarCard(months, ym){
  const list=months.filter(x=>!noEdit(x.u)).slice().sort((a,b)=>b.m.count-a.m.count || String(a.u.name).localeCompare(String(b.u.name)));
  if(!list.length) return "";
  const max=Math.max(1, ...list.map(x=>x.m.count));
  return `<div class="card">
    <b style="font-size:15px">${(!ym||ym===today.slice(0,7))
      ? T("本月完成上片","Published this month")
      : T((+ym.slice(0,4))+" 年 "+(+ym.slice(5,7))+" 月完成上片", ym+" published")}</b>
    <div class="muted" style="font-size:12px;margin-top:4px">${T(
      "括號是其中有帶商品的支數。","In brackets: how many carried a product.")}</div>
    <div class="barlist">${list.map(({u,m})=>`
      <div class="bl-row" title="${esc(u.name)}：${T("完成 "+m.count+" 支","published "+m.count)}${m.sales?T("，帶商品 "+m.sales+" 支",", "+m.sales+" with product"):""}">
        <span class="bl-n">${esc(u.name)}</span>
        <span class="bl-track"><span class="bl-bar" style="width:${m.count?Math.max(2,Math.round(m.count/max*100)):0}%"></span></span>
        <span class="bl-v">${m.count}${m.sales?`<i>（${m.sales}）</i>`:""}</span>
      </div>`).join("")}</div>
  </div>`;
}
// 一件交辦的顯示：誰交辦的 → 收到沒 → 做完沒 → 處理結果
//
// v178（老闆指定）：看板上**每一則只顯示 12 個字，點擊再展開**。
// 團隊看板是「掃過去看誰卡住了」的地方，不是逐字讀內容的地方 ——
// 攤開全文會讓 28 個人的卡片變成一面字牆（實測 19.9 個螢幕）。
// 收合時保留的是「狀態」跟「誰交辦的」：那才是掃的時候要判斷的東西。
function teamTaskRow(t){
  const st=t.done?`<span class="pill ok" style="font-size:10px">${T("完成","Done")}</span>`
    :(t.assignedBy&&!t.ack)?`<span class="pill em" style="font-size:10px">${T("還沒接收","Not seen")}</span>`
    :`<span class="pill wa" style="font-size:10px">${T("處理中","In progress")}</span>`;
  const from=t.assignedBy?`<span class="muted" style="font-size:11px">${T("主管交辦","Assigned")}</span>`
    :`<span class="muted" style="font-size:11px">${T("自己安排","self")}</span>`;
  const full=String(t.title||"");
  const short=commSnip(full);
  const body=`<div class="commbody">
    <div style="font-size:13px;overflow-wrap:anywhere;white-space:pre-wrap">${linkify(full)}</div>
    <div style="margin-top:3px">${from}${t.contact?` <span class="muted" style="font-size:11px">・${T("窗口","contact")} ${esc(t.contact)}</span>`:''}</div>
    ${(t.report||"").trim()?`<div class="muted" style="font-size:12px;margin-top:2px">${T("處理狀況","Update")}：${linkify(t.report)}</div>`
      :(t.done?'':`<div class="muted" style="font-size:12px;margin-top:2px">（${T("還沒回報","no update yet")}）</div>`)}
  </div>`;
  return `<details class="commrow"><summary><div class="commhead">
      <span class="commtxt" style="font-weight:600">${esc(short)}</span>
      <span style="flex:none">${st}</span></div></summary>${body}</details>`;
}
// 今日成效卡（一人一張）：純文字，沒有任何可以按的東西
// v183（老闆指定）：「所有人預設統一大小，才會整齊，每人預設 4 行，如果有人太多，
// 不需要文字說明，點擊會自動打開看全部，再點一次就縮回來」。
// 高度寫死在 CSS（.tdclamp），不是逐張算 —— 逐張算就不會一樣高，那就白做了。
// 沒有「展開／收合」四個字：卡片下緣的漸層就是那句話。
// ⚠️ 展開收合**不寫 onclick**，改用下面那個委派監聽。
//    「員工的看板是純檢視、按不動任何東西」這條保證，v55／v66／v67／v70／v83
//    五支測試是靠「這一頁畫出來的 HTML 裡沒有 onclick」在釘的。
//    在這裡加一個 onclick 會讓那五支變成永遠通不過 —— 而那條保證本身還是對的：
//    展開看內容不是「操作」，它不會改到任何人的資料。
function tdClamp(html){ return `<div class="tdclamp">${html}</div>`; }
try{ document.addEventListener("click", (e)=>{
  const t=e&&e.target; if(!t||!t.closest) return;
  const box=t.closest(".tdclamp"); if(!box) return;
  // 卡片裡的連結／按鈕照常運作，不要被展開收合吃掉
  if(t.closest("a,button,input,select,textarea,label,details")) return;
  box.classList.toggle("open");
}); }catch(e){}
// 內容真的滿出來的才畫漸層 —— 每張都畫的話，短的卡片會看起來像被切掉。
// 重繪之後量一次（DOM 進去了才量得到）。
function tdClampScan(root){
  try{ (( root||document).querySelectorAll(".tdclamp")||[]).forEach(el=>{
    el.classList.toggle("over", el.scrollHeight > el.clientHeight + 2);
  }); }catch(e){}
}
function teamDayCard(u, allTasks){
  // isCS＝**被看的人**不剪片（那幾格對他沒意義）；needVideos()＝**看的人**手上有沒有影片資料。
  // 兩個都要問：行銷／客服／出貨沒下載影片，那幾格會全部算成 0 —— 那不是「他今天沒做」，
  // 是「我算不出來」。算不出來就不要畫（v152）。
  const name=u.name, minLabel=dashMin, hm=dashHM, isCS=noEdit(u)||!needVideos();
  const {s, done, wip, tasks, notices, workMin}=teamDayStat(name, allTasks);
  const att=(s&&s.clockIn)?`${hm(s.clockIn)}–${s.clockOut?hm(s.clockOut):"…"}・${T("工時","Hours")} ${minLabel(workMin)}`:T("今天還沒上線","Not clocked in yet");
  const list=(arr,label,cls)=>arr.length?arr.map(v=>`<div style="font-size:13px;padding:3px 0;display:flex;gap:6px;align-items:flex-start;min-width:0">
      <span class="pill ${cls}" style="font-size:10px;flex:none">${label}</span>
      <span class="linetitle">${esc(vidTitle(v))}</span>${daySmall(v)}</div>`).join(""):"";
  const nDone=tasks.filter(t=>t.done).length;
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:15px">${esc(name)} <span class="muted" style="font-size:11px;font-weight:400">${T(ROLE_LABEL[u.role||"editor"]||"", roleEn(u.role||"editor"))}</span></b>
      ${dashStatusPill(s)}</div>
    <div class="muted" style="font-size:12px;margin-top:2px">${T("上班","Shift")} ${att}</div>
    <div class="mstat">
      ${isCS?'':`<div><div class="n ${done.length?'':'muted'}">${done.length}</div><div class="l">${T("今日完成","Done today")}</div></div>
      <div><div class="n ${wip.length?'':'muted'}">${wip.length}</div><div class="l">${T("進行中","In progress")}</div></div>`}
      <div><div class="n ${tasks.length&&nDone<tasks.length?'warn':''} ${tasks.length?'':'muted'}">${nDone}/${tasks.length}</div><div class="l">${T("交辦完成","Tasks done")}</div></div>
    </div>
    ${isCS?'':list(done,T("完成","Done"),"ok")+list(wip.slice(0,4),T("進行中","In progress"),"wa")}
    ${tasks.map(teamTaskRow).join("")||`<p class="muted" style="font-size:12px;margin:8px 0 0">${T("今天沒有交辦事項","No tasks today")}</p>`}
    ${notices.length?`<div style="margin-top:8px;border-top:1px dashed var(--gold);padding-top:6px">
      ${notices.map(n=>`<div style="font-size:12px;padding:3px 0;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <span class="pill ${n.ack?'ok':'em'}" style="font-size:10px;flex:none">${n.ack?T("已收到","Received"):T("未讀","Unread")}</span>
        <span style="min-width:0">📣 ${esc(n.title)}</span>
        ${(n.report||"").trim()?`<span class="muted" style="width:100%;padding-left:2px">${T("回覆","Reply")}：${esc(n.report)}</span>`:''}</div>`).join("")}
    </div>`:''}
  </div>`;
}
// 人資專用：發 HR 通知（可指定一人或全體）＋看自己發出去的誰收到了
function teamNoticeCompose(staff){
  const groups=staffByGroup(staff);
  const mine=allNotices().filter(t=>t.assignedBy===currentUser())
    .sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
  const sent={};
  mine.forEach(t=>{ const k=(t.title||"")+"__"+String(t.createdAt||"").slice(0,16); (sent[k]=sent[k]||[]).push(t); });
  const rows=Object.values(sent).map(g=>{
    const t=g[0], got=g.filter(x=>x.ack), replies=g.filter(x=>(x.report||"").trim());
    return `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
      <div style="font-size:13.5px;font-weight:600;overflow-wrap:anywhere">${esc(t.title)}</div>
      <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px">
        <span class="pill ${got.length===g.length?'ok':'wa'}" style="font-size:10px;flex:none">已收到 ${got.length}/${g.length}</span>
        <button class="btn sec sm" style="flex:none;padding:3px 9px" onclick="hrNotifyDel('${t.id}')" title="收回這則通知">✕</button>
      </div>
      <div class="muted" style="font-size:11px;margin-top:2px">${esc(String(t.date||"").slice(5))} ${String(t.createdAt||"").slice(11,16)}・${g.map(x=>esc(dispName(x.user))+(x.ack?"✓":"")).join("、")}</div>
      ${replies.map(x=>`<div style="font-size:12px;margin-top:3px"><b>${esc(dispName(x.user))}</b> <span class="muted">回覆：</span>${esc(x.report)}</div>`).join("")}
    </div>`; }).join("");
  return `<div class="card" style="border-color:var(--gold)">
    <b style="font-size:16px">📣 發出 HR 通知</b>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <select id="hrn_who" style="width:auto;min-width:150px">
        <option value="__all__">全體同仁</option>
        ${groups.map(g=>`<option value="__${esc(g.key)}__">全體${esc(g.zh)}（${g.people.length}）</option>`).join("")}
        ${STAFF_ROLES.map(r=>{ const n=staff.filter(u=>(u.role||"editor")===r).length;
            return n?`<option value="__${r}__">全體${esc(ROLE_LABEL[r])}（${n}）</option>`:""; }).join("")}
        ${groups.map(g=>`<optgroup label="${esc(g.zh)}">${g.people.map(u=>`<option value="${esc(u.name)}">${esc(u.name)}</option>`).join("")}</optgroup>`).join("")}</select>
      <input id="hrn_txt" placeholder="要通知大家的事…" style="flex:1;min-width:180px" onkeydown="if(enterKey(event))hrNotify()">
      <button class="btn sm" style="flex:none" onclick="hrNotify()">送出通知</button>
    </div>
    ${rows?`<div style="margin-top:12px"><b style="font-size:13px">我發出的通知</b>${rows}</div>`:''}
  </div>`;
}
const noEdit=(u)=>NO_EDIT_ROLES.includes(u&&u.role);   // 不剪片的角色
// ── 團隊看板的篩選（v85）：22 個人一次看太長，先縮到自己要看的那一群 ──
// 只是換個看法，不會改到任何資料；看板上依然沒有任何會動到資料的按鍵。
let TEAM_GROUP="all", TEAM_Q="";
function teamSetGroup(v){ TEAM_GROUP=String(v||"all"); render(); }
function teamSetQ(v){ TEAM_Q=String(v||"").trim(); render(); }
function teamFilter(list){
  return (list||[]).filter(u=>{
    if(TEAM_GROUP!=="all" && (u.role||"editor")!==TEAM_GROUP) return false;
    if(TEAM_Q && !String(u.name||"").toLowerCase().includes(TEAM_Q.toLowerCase())) return false;
    return true; });
}
function teamFilterBar(all, shown){
  const opt=(k,zh,en)=>`<option value="${k}" ${TEAM_GROUP===k?"selected":""}>${T(zh,en)}${paren(k==="all"?all.length:all.filter(u=>(u.role||"editor")===k).length)}</option>`;
  return `<div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin:10px 0 4px">
    <select style="width:auto" onchange="teamSetGroup(this.value)">
      ${opt("all","全部","Everyone")}${STAFF_ROLES
        .filter(r=>all.some(u=>(u.role||"editor")===r) || TEAM_GROUP===r)   // 沒有人的職位不列出來（剛開的職位不佔位）
        .map(r=>opt(r, ROLE_LABEL[r], ROLE_GROUP_EN[r])).join("")}</select>
    <input value="${esc(TEAM_Q)}" placeholder="${T("找人…","Find someone…")}" style="flex:1;min-width:110px"
      onchange="teamSetQ(this.value)" onkeydown="if(enterKey(event))teamSetQ(this.value)">
    ${(TEAM_GROUP!=="all"||TEAM_Q)?`<span class="muted" style="font-size:12px">${T("顯示 "+shown.length+" / "+all.length+" 人","Showing "+shown.length+" of "+all.length)}</span>`:""}
  </div>`;
}
// 團隊看板的「月成效」看哪一個月。
// 本來寫死當月 —— 但月底檢討、算獎金、跟上個月比，都需要往前翻。
// 底下的 teamMonthStat／teamHeatCard 本來就吃 ym 參數，所以只要把月份變成可選的。
let TEAM_YM=null;
function teamYM(){
  if(!TEAM_YM) TEAM_YM=today.slice(0,7);
  return TEAM_YM;
}
function teamSetYM(ym){
  if(!/^\d{4}-\d{2}$/.test(String(ym||"")) || ym>today.slice(0,7)) return;
  TEAM_YM=ym;
  // 出勤天數要看打卡紀錄、交辦完成要看交辦事項，兩個常駐訂閱都有時間窗 ——
  // 往前翻要各自補讀那一個月，不然那個月會看起來像沒人做事
  attEnsureMonth(ym);
  taskEnsureMonth(ym);
  render();
}
// 有資料的月份：從最早那一筆到這個月。
// 不寫死「最近 12 個月」——資料只有三個月的時候不該給九個空月份可選。
//
// ⚠️ 只看交辦與打卡，**不能看 STATE.videos** —— 行銷／客服／出貨／人資根本不下載
//    影片資料（v138 的效能修正），拿影片來算的話他們的月份清單會跟別人不一樣，
//    而且會把那個「不下載也長一樣」的保證打破（smoke-v139 就是在釘這件事）。
//    實務上也不缺：有人上了片，那天一定有打卡與交辦。
function teamMonths(){
  const cur=today.slice(0,7);
  let min=cur;
  const take=(d)=>{ const m=String(d||"").slice(0,7); if(/^\d{4}-\d{2}$/.test(m) && m<min) min=m; };
  Object.values((STATE&&STATE.tasks)||{}).forEach(t=>take(t.date));
  Object.values((STATE&&STATE.shifts)||{}).forEach(x=>take(x.date));
  const out=[]; let [y,m]=min.split("-").map(Number);
  // 給個上限，資料再久也不要生出幾百個選項
  for(let i=0;i<60;i++){
    const ym=`${y}-${String(m).padStart(2,"0")}`;
    out.push(ym);
    if(ym>=cur) break;
    m++; if(m>12){ m=1; y++; }
  }
  return out.reverse();   // 新的在上面（最常看的是最近幾個月）
}
// ⚠️ 這裡刻意用下拉、不用按鍵：團隊看板全公司都看得到，規矩是「除了篩選之外
//    不能操作任何東西」（smoke-v55／v66／v67／v70／v83 都在釘這件事）。
//    換月份是看的方式、不是動資料，所以走跟現有篩選一樣的形式。
function teamMonthPicker(ym){
  const opts=teamMonths();
  if(!opts.includes(ym)) opts.unshift(ym);
  return `<select onchange="teamSetYM(this.value)" style="width:auto;min-width:130px;margin-left:10px;font-size:13px;padding:4px 8px">
    ${opts.map(x=>{ const [y,m]=x.split("-").map(Number);
      return `<option value="${x}" ${x===ym?"selected":""}>${T(y+" 年 "+m+" 月", x)}${x===today.slice(0,7)?T("（本月）"," (current)"):""}</option>`;
    }).join("")}</select>`;
}
// v180：這一段（團隊今天在做什麼＋月成效）現在是「看板」的下半部，
// 兩個進入點共用同一份 —— 複製一份出去，兩邊遲早會各自演化成不一樣。
function viewTeam(){ return `<h2>${T("團隊看板","Team Board")}</h2>${teamBoardBody()}`; }
function teamBoardBody(){
  // v185（老闆指定）：外包人員只看得到自己 —— 全員卡片、月成效圖表、
  // 逐人統計表全部不畫。他自己那一張卡與自己的出勤照舊看得到。
  const solo=isOutsourced();
  const everyone=teamStaff();
  const staff=teamFilter(everyone);
  const allTasks=Object.values((STATE&&STATE.tasks)||{});
  const ym=teamYM(), minLabel=dashMin;
  const curYM=today.slice(0,7);
  if(!everyone.length) return `<div class="card muted">${T("還沒有成員","No members yet")}</div>`;
  if(!staff.length) return `${teamFilterBar(everyone, staff)}
    <div class="card muted">${T("沒有符合的人","Nobody matches")}</div>`;
  // v152：不下載影片資料的職位（行銷／客服／出貨）算不出剪輯的產量 ——
  // 以前那幾欄跟兩張圖照畫，全部是 0。那不是「還沒有資料」，是**假數字**：
  // 正式資料實測，同一天管理員看到 168、客服看到 0。看到 0 的人只會以為大家沒做事。
  // 算不出來就不要畫。他們真正要看的（出勤、交辦）本來就在同一張表裡。
  const vidOK=needVideos();
  const months=staff.map(u=>({u, m:teamMonthStat(u.name, allTasks, ym)}));
  const dayStats=staff.map(u=>teamDayStat(u.name, allTasks));
  const dayDone=dayStats.reduce((a,d)=>a+d.done.length,0);
  const dayOn=dayStats.filter(d=>d.s&&d.s.clockIn).length;
  const dayTaskAll=dayStats.reduce((a,d)=>a+d.tasks.length,0);
  const dayTaskDone=dayStats.reduce((a,d)=>a+d.tasks.filter(t=>t.done).length,0);
  // 上面那條速覽是「現在的狀況」，不能跟著往前翻的月份跑 —— 永遠算當月
  const monDone=(ym===curYM)
    ? months.reduce((a,x)=>a+x.m.count,0)
    : staff.reduce((a,u)=>a+teamMonthStat(u.name, allTasks, curYM).count, 0);
  const rows=months.map(({u,m})=>`<tr>
    <td data-label="${T("成員","Member")}"><b>${esc(u.name)}</b> <span class="muted" style="font-size:11px">${T(ROLE_LABEL[u.role||"editor"]||"", roleEn(u.role||"editor"))}</span></td>
    ${vidOK?`<td data-label="${T("完成上架","Published")}">${noEdit(u)?"—":m.count}</td>
    <td data-label="${T("剪片速度","Days/clip")}">${noEdit(u)?"—":(m.avgDays!=null?m.avgDays.toFixed(1)+T(" 天"," d"):"—")}</td>
    <td data-label="${T("平均工時","Avg time")}">${noEdit(u)?"—":minLabel(m.avgMin)}</td>
    <td data-label="${T("帶商品","With product")}">${noEdit(u)?"—":m.sales}</td>`:''}
    <td data-label="${T("出勤天數","Days on")}">${m.att}</td>
    <td data-label="${T("交辦完成","Tasks done")}">${m.tAll?`${m.tDone}/${m.tAll}`:"—"}</td></tr>`).join("");
  return `
  ${/* v183：人資的來訊匣、同事訊息監看、人資自己的「找主管」 —— 三張都搬到
        「傳訊息」了（老闆：「全部移到溝通去」）。看板上只留看板的東西。
        全體公告留著：那是**發布**，不是一對一的對話。 */''}
  ${["hr","boss"].includes(currentRole())?teamNoticeCompose(staff):''}
  ${/* v182：篩選 25 個人的下拉與搜尋框是**主管的工具** —— 員工只看得到
        自己那一張卡，擺著它只是佔位子還讓人以為可以看別人。 */''}
  ${seesLeadBoard()?teamFilterBar(everyone, staff):''}
  <div class="focusbar">
    <div><span class="fn">${dayOn}<i>/${staff.length}</i></span><span class="fl">${T("今日出勤","On today")}</span></div>
    ${vidOK?`<div><span class="fn">${dayDone}</span><span class="fl">${T("今日完成","Done today")}</span></div>`:''}
    <div><span class="fn ${dayTaskAll&&dayTaskDone<dayTaskAll?'warn':''}">${dayTaskDone}<i>/${dayTaskAll}</i></span><span class="fl">${T("交辦完成","Tasks done")}</span></div>
    ${vidOK?`<div><span class="fn">${monDone}</span><span class="fl">${T("本月完成","Done this month")}</span></div>`:''}
  </div>
  ${/* v183（老闆改的順序）：「先出現，我今天、我的出勤，然後下面還是把全員的
        都帶進來」。v180 那版只給員工自己那一張、其他人全部藏起來 —— 他要的是
        「自己的先出現」，不是「別人的看不到」。所以先自己、再出勤、再全員。
        全員那一片每張卡**一樣高**（見 .tdclamp）：不一樣高排起來像壞掉的磁磚。 */''}
  ${(()=>{ const me=(staff.find(u=>u.name===currentUser())
             || (STATE.users||[]).find(u=>u.name===currentUser()));
     if(seesLeadBoard() || !me) return "";
     return `<h3 style="margin:18px 0 10px">${T("我今天","My day")} <span class="muted" style="font-size:13px;font-weight:400">${today}${T("（"+weekdayZh(today)+"）","")}</span></h3>
       <div class="teamgrid">${teamDayCard(me, allTasks)}</div>
       ${/* v183：我的出勤從「每日工作」搬過來 —— 老闆：「員工的『我的出勤』
             應該和看板放在一起吧」。的確：出勤是看板的東西，不是今天要做的事。 */''}
       <div style="margin-top:12px">${fold(T("我的出勤","My attendance"), null, myAttendCard())}</div>`; })()}
  ${solo?"":`
  <h3 style="margin:18px 0 10px">${seesLeadBoard()?T("今日成效","Today"):T("大家今天","The team today")} <span class="muted" style="font-size:13px;font-weight:400">${today}${T("（"+weekdayZh(today)+"）","")}</span></h3>
  ${seesLeadBoard()
    ? staffByGroup(staff).map(g=>`<h4 style="margin:14px 0 8px;font-size:14px;color:var(--muted);letter-spacing:.06em">${T(g.zh,g.en)}${paren(g.people.length)}</h4>
        <div class="teamgrid">${g.people.map(u=>tdClamp(teamDayCard(u, allTasks))).join("")}</div>`).join("")
    : `<div class="teamgrid">${everyone.map(u=>tdClamp(teamDayCard(u, allTasks))).join("")}</div>`}`}
  ${/* v180：月成效整段收進折疊。熱圖在手機上是 6827px（8 個螢幕）——
        那是月底才看的東西，不該擋在「今天大家在做什麼」後面每天滑過去。
        標題那一行（含換月）留在外面，不點開也知道在看哪個月。 */''}
  ${solo?`<div class="muted" style="font-size:12px;margin-top:18px">${T(
      "你是外包人員，這裡只看得到自己的部分。","You're an external contractor — you only see your own view.")}</div>`:`
  <h3 style="margin:24px 0 10px;display:flex;align-items:center;flex-wrap:wrap">${ym===curYM?T("本月成效","This month"):T("月成效","Monthly")}${teamMonthPicker(ym)}</h3>
  ${fold(T("看圖表與逐人統計","Charts & per-person stats"), staff.length, `
  ${vidOK?teamHeatCard(staff, ym):''}
  ${vidOK?teamBarCard(months, ym):''}
  ${(vidOK&&staff.some(noEdit))?`<div class="muted" style="font-size:12px;margin:-4px 0 10px">${T(
    "上面兩張圖只列會剪片的同仁 —— 行銷／客服／出貨不剪片，畫進去整列都是空的，看起來會像沒做事。他們的交辦完成與出勤在下面的表裡。",
    "The two charts above only list people who cut videos. Everyone else's tasks and attendance are in the table below.")}</div>`:''}
  <div class="card">
    <table class="responsive"><thead><tr><th>${T("成員","Member")}</th>${vidOK?`<th>${T("完成上架","Published")}</th><th>${T("剪片速度","Days/clip")}</th><th>${T("平均工時","Avg time")}</th><th>${T("帶商品","With product")}</th>`:''}<th>${T("出勤天數","Days on")}</th><th>${T("交辦完成","Tasks done")}</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>`)}`}`;
}
// ===================================================================
// 看板（v180）：儀表板 ＋ 流程中控 ＋ 團隊看板 → 併成一頁、分兩層
//
// 老闆：「看版（看板再分，給老闆、hr、主管看的，和員工互相看到團隊工作的）」
//
// 為什麼非併不可（正式資料實測，手機 390×844）：
//   儀表板 11.1 個螢幕・流程中控 14.3・團隊看板 19.9  ＝ 三頁 45 個螢幕
//   而且**同一個人的卡片同時出現在三頁**：流程中控 21 張員工卡、
//   團隊看板 25 張、儀表板 9 張剪輯卡。三頁各自演化，就變成老闆說的「超級混亂」。
//
// 併法 —— 一頁兩層：
//   **下層**（大家都看得到）＝ teamBoardBody()：團隊今天在做什麼＋月成效。
//                             這一份跟原本的團隊看板是**同一份程式碼**，
//                             所以「員工看到的是純檢視、不能操作」那條保證原封不動。
//   **上層**（只有主管／人資）＝ 要做決定用的：備片存量、毛片庫存、指派毛片、
//                              待審片、當日進度、未來排程、員工視角。
//
// 丟掉的：流程中控的員工卡、儀表板的剪輯卡 —— 跟下層那一份是同一件事。
function viewBoard(){
  const lead=seesLeadBoard();
  if(!lead){
    // v190（老闆回報）：「鴻儒要分配影片給別人剪輯那個畫面我找不到哪裡可以選擇要指定給誰剪」
    //
    // 功能一直都在，但藏在「每日工作」往下 37%（157,497 字元的頁面）而且是收起來的折疊。
    // Regina 的同一張卡在**看板**上 —— 小主管當然也去看板找。搬過來，兩個人同一個位置。
    // ⚠️ 這是**看板上唯一一個會動到資料的東西**，只有拿到指派權的人才畫得出來
    //    （canAssignWork()）。一般同仁的看板照舊是純檢視、一顆按鍵都沒有 ——
    //    那條保證有五支測試在釘，不能因為多了這張卡就破掉。
    return `<h2>${T("看板","Board")}</h2>${workAssignFold()}${teamBoardBody()}`;
  }

  const allTasks=Object.values((STATE&&STATE.tasks)||{});
  const editors=staffNamesSorted(["editor"]);
  const shifts=Object.values((STATE&&STATE.shifts)||{});
  const staff=teamFilter(teamStaff());
  const D=SHIFT_DATE, isToday=(D===today);
  const perEditor=dashEditorRows(editors, shifts, allTasks, D, isToday);
  const present=perEditor.filter(e=>e.s&&e.s.clockIn).length;
  const teamDone=perEditor.reduce((a,e)=>a+e.done.length,0);
  const teamTasksDone=perEditor.reduce((a,e)=>a+e.tasks.filter(t=>t.done).length,0);
  const teamTasks=perEditor.reduce((a,e)=>a+e.tasks.length,0);
  const teamAssignedOpen=perEditor.reduce((a,e)=>a+e.assignedOpen.length,0);
  const {g, poolN, unassignedPool, assignCount, noSchedN, wipN, stripHTML, runwayEnd, gapN}=dashSchedule();
  // v194：紅綠燈改看**新片**存量 —— 「要拍片了」是拍片的問題，不是排片的問題。
  const okRunway=g.newRunway>=RUNWAY_TARGET;
  const pct=Math.min(100, Math.round(g.newRunway/RUNWAY_TARGET*100));
  const pool=rawStock();
  const unassigned=pool.filter(v=>!v.assignedTo).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const daily=Math.max(1,+daySum(today)||4);
  const dd=daysBetween(D,today);
  const dayLabel=D===today?T("今天","today"):(D===yesterday?T("昨天","yesterday"):T(dd+" 天前", dd+"d ago"));
  // 順序＝主管早上打開來的動作順序：
  //   還有片可以出嗎 → 還有毛片可以剪嗎 → 派給誰 → 有沒有片等我審 → 誰在做什麼 → 排到哪了
  return `<h2>${T("看板","Board")}</h2>
  <div class="muted" style="font-size:12px;margin:-6px 0 12px">${T(
    "上半部是主管在用的（要不要去拍片、派誰剪、誰卡住了）；下半部全公司都看得到。",
    "The top half is for managers; everything below is what everyone sees.")}</div>
  ${/* v184（老闆指定）：「這個是 vito 管理員要看的，用其他人的視角，要移到最上面，
        我隨時要用」。本來排在主管區的最後一張，要滑過五張卡才看得到。 */''}
  ${currentRole()==="boss"?dashViewAsCard():""}
  ${flowRunwayCard(g, okRunway, pct)}
  ${flowStockCard(staff.filter(u=>!NO_EDIT_ROLES.includes(u.role)), pool, unassigned, Math.floor(pool.length/daily))}
  ${canAssignWork()?fold(T("🎬 指派毛片給員工","Assign footage"), unassignedPool.length,
      dashAssignFootageCard(editors, poolN, unassignedPool, assignCount)):""}
  ${curUrgentCard()}
  ${shootQueueCard()}
  ${flowReviewQueueCard()}
  ${pubLinkCard()}
  ${prodMissCard()}
  ${dashProgressCard(D, isToday, dayLabel, present, editors, teamDone, teamTasks, teamTasksDone, teamAssignedOpen)}
  ${dashRunwayCard(g, runwayEnd, stripHTML, gapN, poolN, wipN, noSchedN)}
  <h3 style="margin:26px 0 10px;padding-top:14px;border-top:2px solid var(--line)">${T("團隊今天在做什麼","What the team is doing")}
    <span class="muted" style="font-size:13px;font-weight:400">${T("（下面這一段全公司都看得到）","(everyone sees this part)")}</span></h3>
  ${teamBoardBody()}`;
}
// ===================================================================
// 剪輯成效（v152）—— 只有管理員與人資看得到
//
// 要回答的就三件事：這個月每個剪輯做完幾支、審過了沒、**檔案在哪個資料夾**。
// 最後那一項是重點 —— 審過之後要能直接點進去看成片，不用再去問人。
//
// 為什麼不塞進團隊看板：那一頁全公司都看得到，而且是刻意「除了篩選之外不能
// 操作任何東西」（smoke-v55／v66／v67／v70／v83 五支在釘「沒有 <button>、
// 沒有 onclick」）。這一頁的重點正好相反 —— 就是要能點 —— 而且是管理用的，
// 所以獨立一頁、限定管理員與人資。
//
// 這一頁完全不寫資料，純查詢。
// ===================================================================
let OUT_FILTER="all";                 // all｜ok 審過｜wait 還沒審｜back 退回｜nodrive 缺資料夾
// 現在在看誰。空字串＝先給一張「每個人一列」的名單，點下去才進那個人的清單（v158）。
// 為什麼要分兩層：十個剪輯的片一次全攤開就是一張總表（實測 168 列），
// 要「檢查某個人這個月做了什麼」得先在裡面找到他。主管與人資每個月的動作是
// 「一個人一個人看」，所以介面就照那個動作分兩層。
let OUT_WHO="";
function canSeeOutput(){ return hasPerm("output"); }
function setOutFilter(k){ OUT_FILTER=OUT_FILTER===k?"all":k; render(); }
// 點某個人 → 進他的清單。預設就停在「審過」那一格 —— 主管與人資要檢查的
// 是「這個月審過的成品」，不是全部。其他幾格還在，一按就切。
function outPick(name){ OUT_WHO=String(name||""); OUT_FILTER="ok"; render(); }
function outBackAll(){ OUT_WHO=""; OUT_FILTER="all"; render(); }
// 一支片的審核狀態（沒有 reviewStatus ＝ 還沒審）
function outState(v){ return v.reviewStatus==="通過" ? "ok" : (v.reviewStatus==="退回" ? "back" : "wait"); }
// 某人某月「做完的片」。用 editor 而不是 claimedBy —— 完成的功勞記在剪輯身上。
// 二創版本也算（那也是他剪的），所以不篩 isSourceVid。
function outVideosOf(name, ym){
  // ⚠️ 這一頁**不套** countsAsDone —— 它整頁的重點就是「審到哪了」：
  //    審過幾支、還沒審幾支、退回幾支。把還沒審的濾掉，那三個數字就沒得算了。
  return (STATE.videos||[]).filter(v=>v.editor===name && isPublished(v)
      && String(v.finishedAt||"").slice(0,7)===ym)
    .sort((a,b)=>String(b.finishedAt||"").localeCompare(String(a.finishedAt||"")));
}
// 這個月「認領了但還沒做完」的片。沒完成就沒有 finishedAt，所以歸月份要看認領日。
// ⚠️ 用 claimedBy 也要看 —— 有些片指派給人但 editor 還沒寫上去。
function outWipOf(name, ym){
  return (STATE.videos||[]).filter(v=>(v.editor===name||v.claimedBy===name) && v.stage==="剪輯中"
      && String(v.claimedAt||"").slice(0,7)===ym)
    .sort((a,b)=>String(a.claimedAt||"").localeCompare(String(b.claimedAt||"")));   // 拖最久的排前面
}
// 從認領到今天過了幾天（1＝今天領的）
function outHeldDays(v){ const c=String(v.claimedAt||"").slice(0,10); if(!c) return null; return daysBetween(c, today)+1; }
function outCounts(list){
  const c={all:(list||[]).length, ok:0, wait:0, back:0, nodrive:0};
  (list||[]).forEach(v=>{ c[outState(v)]++; if(!familyDrive(v)) c.nodrive++; });
  return c;
}
function outApply(list){
  if(OUT_FILTER==="all") return list;
  if(OUT_FILTER==="nodrive") return list.filter(v=>!familyDrive(v));
  return list.filter(v=>outState(v)===OUT_FILTER);
}
// ⚠️ 前五格算的是「這個月做完的片」，最後一格「還在剪」算的是**另一批**
//    ——這個月認領但還沒做完的。所以第一格叫「完成」不叫「全部」，
//    不然會讓人以為 24 支還在剪的也含在那 56 裡面。
const OUT_CATS=[["all","完成","Finished"],["ok","審過","Approved"],["wait","還沒審","Not reviewed"],
                ["back","退回","Sent back"],["nodrive","缺資料夾","No folder"],
                ["wip","還在剪","In progress"]];
function outFilterBar(total){
  return `<div class="vtabs" style="margin:10px 0">${OUT_CATS.map(([k,zh,en])=>
    `<button class="vtab ${OUT_FILTER===k?'on':''}" onclick="setOutFilter('${k}')"><span>${T(zh,en)}</span> <span class="vtab-n">${total[k]||0}</span></button>`).join("")}</div>`;
}
// 日期＋時刻。實測正式資料：八月完成的 170 支**全部**都有時分。
//
// ⚠️ 這個時刻是「**按下完成的時間**」，不是工時，也不是「他做到那麼晚」。
//    查過正式資料就知道差別：八月 21 點後的 43 支全是同一個人，而且是連發的
//    ——23:59:41／43／50／52 四支在 11 秒內、22:48:58 到 22:50:32 九支在 94 秒內。
//    那是有人一次把積著的片按掉，不是剪片剪到半夜。
//    所以標記的字要寫「按完成的時間」，不能寫成「工作到幾點」——
//    寫錯會讓主管拿一個假的結論去問人。
function outWhen(iso){
  const s=String(iso||"");
  const d=s.slice(5,10), t=s.slice(11,16);
  if(!d) return `<span class="muted">—</span>`;
  if(!t) return `<span class="muted" style="font-size:12px">${esc(d)}</span>`;
  const late=+t.slice(0,2)>=21 || +t.slice(0,2)<6;
  return `<span class="muted" style="font-size:12px">${esc(d)}</span>
    <span style="font-size:12px;margin-left:5px;${late?'color:var(--gold-dk);font-weight:700':'opacity:.75'}"
      ${late?`title="${T("晚上 9 點之後才按「完成」——這是按鍵的時間，不代表工時",
                          "Marked done after 9pm — this is when the button was pressed, not hours worked")}"`:''}>${esc(t)}</span>`;
}
// 一支片一列：片名 → 完成日 → 審核狀態 → 資料夾
function outRow(v){
  const st=outState(v);
  const pill = st==="ok"   ? `<span class="pill ok" style="font-size:10px">${T("審過","Approved")}</span>`
             : st==="back" ? `<span class="pill em" style="font-size:10px">${T("退回","Sent back")}</span>`
             :               `<span class="pill wa" style="font-size:10px">${T("還沒審","Not reviewed")}</span>`;
  const d=familyDrive(v);
  // 資料夾連結一律開新分頁，而且 rel 要帶 noopener —— 這是外部網址。
  const drive = d
    ? `<a class="btn sec sm" href="${esc(d)}" target="_blank" rel="noopener noreferrer">📁 ${T("開資料夾","Open folder")}</a>`
    : `<span class="muted" style="font-size:12px">${T("沒有存檔資料夾","No folder yet")}</span>`;
  // 人資不能編輯影片（NO_EDIT_ROLES），所以片名對他就是純文字；管理員點得開。
  const title = currentRole()==="boss"
    ? `<a href="javascript:void(0)" onclick="${vidOpenFn(v)}">${shpBadge(v)}${esc(vidTitle(v))}</a>`
    : `${shpBadge(v)}${esc(vidTitle(v))}`;
  return `<tr>
    <td data-label="${T("影片","Video")}">${title}</td>
    <td data-label="${T("完成","Finished")}">${outWhen(v.finishedAt)}</td>
    <td data-label="${T("審核","Review")}">${pill}</td>
    <td data-label="${T("檔案","Files")}">${drive}</td></tr>`;
}
// list 由呼叫端算好傳進來 —— viewOutput 上面統計總數時已經掃過一次，
// 這裡再掃一次等於每個人掃兩遍（10 個剪輯就是 20 次全表掃描）。這是我 v152 的疏失。
// 名單那一層：一個人一列，點下去進他的清單
// 還在剪的一列：片名 → 認領時間 → 已經幾天 → 資料夾
function outWipRow(v){
  const d=outHeldDays(v);
  const col=d==null?"var(--muted)":(d>=14?"var(--red)":(d>=7?"var(--gold-dk)":"var(--muted)"));
  const drive=familyDrive(v);
  return `<tr>
    <td data-label="${T("影片","Video")}">${currentRole()==="boss"
      ? `<a href="javascript:void(0)" onclick="${vidOpenFn(v)}">${shpBadge(v)}${esc(vidTitle(v))}</a>`
      : `${shpBadge(v)}${esc(vidTitle(v))}`}</td>
    <td data-label="${T("認領","Claimed")}">${outWhen(v.claimedAt)}</td>
    <td data-label="${T("已經","Held")}">${d==null?'<span class="muted">—</span>'
      :`<span style="font-size:12px;color:${col};font-weight:${d>=7?700:400}">${T(d+" 天",d+"d")}</span>`}</td>
    <td data-label="${T("檔案","Files")}">${drive
      ? `<a class="btn sec sm" href="${esc(drive)}" target="_blank" rel="noopener noreferrer">📁 ${T("開資料夾","Open folder")}</a>`
      : `<span class="muted" style="font-size:12px">${T("還沒有資料夾","No folder yet")}</span>`}</td></tr>`;
}
function outPersonRow(u, c){
  const n=(k,cls,zh,en)=>c[k]
    ? `<span class="pill ${cls}">${T(zh+" "+c[k], en+" "+c[k])}</span>`
    : `<span class="muted">—</span>`;
  return `<tr onclick="outPick('${jsEsc(u.name)}')" style="cursor:pointer" title="${T("點一下看他這個月的清單","Open this person's list")}">
    <td data-label="${T("剪輯","Editor")}"><b>${esc(u.name)}</b> <span class="muted" style="font-size:11px">${T(ROLE_LABEL[u.role||"editor"]||"", roleEn(u.role||"editor"))}</span></td>
    <td data-label="${T("完成","Done")}">${c.all||`<span class="muted">—</span>`}</td>
    <td data-label="${T("審過","Approved")}">${n("ok","ok","審過","approved")}</td>
    <td data-label="${T("還沒審","Not reviewed")}">${n("wait","wa","還沒審","waiting")}</td>
    <td data-label="${T("退回","Sent back")}">${n("back","em","退回","back")}</td>
    <td data-label="${T("缺資料夾","No folder")}">${n("nodrive","em","缺資料夾","no folder")}</td>
    <td data-label="${T("還在剪","In progress")}">${n("wip","wa","還在剪","in progress")}</td>
    <td data-label=""><span class="muted">${T("看清單 →","Open →")}</span></td></tr>`;
}
// bare＝上面那張卡已經印過名字與統計了，這裡就不要再印一次（v158 的第二層）
function outPersonCard(u, ym, list, bare, wip){
  const all=list||outVideosOf(u.name, ym);
  const w=wip||outWipOf(u.name, ym);
  const c=outCounts(all); c.wip=w.length;
  const shown=outApply(all);
  const head=bare?"":`<div class="row" style="justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">${esc(u.name)}</b>
      <span class="row" style="gap:6px;flex-wrap:wrap">
        <span class="pill">${T("完成 "+c.all+" 支","done "+c.all)}</span>
        ${c.ok?`<span class="pill ok">${T("審過 "+c.ok,"approved "+c.ok)}</span>`:''}
        ${c.wait?`<span class="pill wa">${T("還沒審 "+c.wait,"waiting "+c.wait)}</span>`:''}
        ${c.back?`<span class="pill em">${T("退回 "+c.back,"sent back "+c.back)}</span>`:''}
        ${c.nodrive?`<span class="pill em">${T("缺資料夾 "+c.nodrive,"no folder "+c.nodrive)}</span>`:''}
        ${c.wip?`<span class="pill wa">${T("還在剪 "+c.wip,"in progress "+c.wip)}</span>`:''}
      </span></div>`;
  // 「還在剪」是另一批片，欄位也不一樣（沒有完成日、沒有審核狀態），所以自己一張表
  const body = OUT_FILTER==="wip"
    ? (!w.length
      ? `<div class="muted" style="font-size:13px;margin-top:8px">${T("這個月他沒有還在剪的片。","Nothing in progress this month.")}</div>`
      : `<div${w.length>8?` id="outw_${foldKey(u.name)}" class="keepscroll" style="max-height:340px;overflow-y:auto;margin-top:8px"`:''}>
         <table class="responsive"${w.length>8?'':' style="margin-top:8px"'}><thead><tr>
          <th>${T("影片","Video")}</th><th>${T("認領","Claimed")}</th><th>${T("已經","Held")}</th><th>${T("檔案","Files")}</th>
        </tr></thead><tbody>${w.map(outWipRow).join("")}</tbody></table></div>`)
    : !c.all
    ? `<div class="muted" style="font-size:13px;margin-top:8px">${T("這個月還沒有完成的影片。","Nothing finished this month.")}</div>`
    : !shown.length
    ? `<div class="muted" style="font-size:13px;margin-top:8px">${T("這個月他沒有符合目前篩選的影片。","Nothing matches the current filter.")}</div>`
    // 產量高的人一個月七十幾支 —— 全部攤平的話整頁要捲很久，而且看不出還有誰在下面。
    // 超過 8 列就裝進自己的捲動框，一個人一格，卡片高度就穩定了。
    // ⚠️ keepscroll 只有**帶 id** 才接得回捲動位置（見 render 的 keepScroll）。
    //    沒有 id 的話，背景每同步一次就把人彈回最上面 —— 正在翻七十幾列的時候
    //    這比沒有捲動框還煩。id 用名字的雜湊，重繪前後才會是同一個。
    : `<div${shown.length>8?` id="out_${foldKey(u.name)}" class="keepscroll" style="max-height:340px;overflow-y:auto;margin-top:8px"`:''}>
       <table class="responsive"${shown.length>8?'':' style="margin-top:8px"'}><thead><tr>
        <th>${T("影片","Video")}</th><th>${T("完成","Finished")}</th><th>${T("審核","Review")}</th><th>${T("檔案","Files")}</th>
      </tr></thead><tbody>${shown.map(outRow).join("")}</tbody></table></div>`;
  return `<div class="card">${head}${body}</div>`;
}
function viewOutput(){
  if(!canSeeOutput()) return `<h2>${T("剪輯產出","Editor output")}</h2>
    <div class="card muted">${T("這一頁只有管理員與人資看得到。","This page is for admins and HR only.")}</div>`;
  const ym=teamYM(), curYM=today.slice(0,7);
  // 會剪片的人才列 —— 行銷／客服／出貨不剪片，列進來整張卡都是空的，看起來像沒做事。
  const staff=staffSorted((STATE.users||[]).filter(u=>["editor","intl"].includes(u.role||"editor")));
  if(!staff.length) return `<h2>${T("剪輯產出","Editor output")}</h2>
    <div class="card muted">${T("還沒有剪輯成員","No editors yet")}</div>`;
  if(videosLoading()) return `<h2>${T("剪輯產出","Editor output")}</h2>
    <div class="card muted">${T("影片資料還在載入…","Loading videos…")}</div>`;
  // 一個人只掃一次，名單與清單共用同一份
  const per=staff.map(u=>({u, list:outVideosOf(u.name, ym), wip:outWipOf(u.name, ym)}));
  const ymLabel=(+ym.slice(0,4))+T(" 年 "," / ")+(+ym.slice(5,7))+T(" 月","");
  const head=(extra)=>`<h2 style="display:flex;align-items:center;flex-wrap:wrap">${
      ym===curYM?T("本月剪輯產出","Editor output — this month"):T("剪輯產出","Editor output")
    }${teamMonthPicker(ym)}${extra||""}</h2>`;

  // ── 第二層：某一個人這個月的清單 ──
  const picked=OUT_WHO ? per.find(x=>x.u.name===OUT_WHO) : null;
  if(OUT_WHO && picked){
    const c=outCounts(picked.list); c.wip=picked.wip.length;
    return `${head()}
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="row" style="gap:10px;align-items:baseline;flex-wrap:wrap">
          <button class="btn sec sm" type="button" onclick="outBackAll()">← ${T("回到全部","All editors")}</button>
          <b style="font-size:17px">${esc(picked.u.name)}</b>
          <span class="muted" style="font-size:13px">${esc(ymLabel)}</span>
        </span>
        <span class="row" style="gap:6px;flex-wrap:wrap">
          <span class="pill">${T("完成 "+c.all+" 支","done "+c.all)}</span>
          ${c.wip?`<span class="pill wa">${T("還在剪 "+c.wip+" 支","in progress "+c.wip)}</span>`:''}
        </span>
      </div>
      ${c.nodrive?`<div class="muted" style="font-size:12px;margin-top:6px">${T(
        "「缺資料夾」的那 "+c.nodrive+" 支還沒有人填存檔位置，所以點不進去 —— 要回頭請他補。",
        c.nodrive+" of these have no storage location filled in yet, so there is nothing to open.")}</div>`:''}
      ${outFilterBar(c)}
    </div>
    ${outPersonCard(picked.u, ym, picked.list, true, picked.wip)}`;
  }

  // ── 第一層：一個人一列的名單，點下去進他的清單 ──
  const total={all:0,ok:0,wait:0,back:0,nodrive:0,wip:0};
  per.forEach(({list,wip})=>{ const c=outCounts(list); c.wip=wip.length;
    Object.keys(total).forEach(k=>{ total[k]+=(c[k]||0); }); });
  const rows=per.map(x=>{ const c=outCounts(x.list); c.wip=x.wip.length; return outPersonRow(x.u, c); }).join("");
  return `${head()}
  <div class="muted" style="font-size:12px;margin:0 0 8px">${T(
    "點一個人，看他這個月審過的影片清單 —— 每一支都能直接點進雲端資料夾檢查檔案。",
    "Pick someone to see the videos they got approved this month — each one opens straight into its Drive folder.")}</div>
  <div class="card">
    <div class="row" style="justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">${esc(ymLabel)}</b>
      <span class="row" style="gap:6px;flex-wrap:wrap">
        <span class="pill">${T("完成 "+total.all+" 支","done "+total.all)}</span>
        ${total.ok?`<span class="pill ok">${T("審過 "+total.ok,"approved "+total.ok)}</span>`:''}
        ${total.wait?`<span class="pill wa">${T("還沒審 "+total.wait,"waiting "+total.wait)}</span>`:''}
        ${total.nodrive?`<span class="pill em">${T("缺資料夾 "+total.nodrive,"no folder "+total.nodrive)}</span>`:''}
        ${total.wip?`<span class="pill wa">${T("還在剪 "+total.wip,"in progress "+total.wip)}</span>`:''}
      </span></div>
    <table class="responsive" style="margin-top:10px"><thead><tr>
      <th>${T("剪輯","Editor")}</th><th>${T("完成","Done")}</th><th>${T("審過","Approved")}</th>
      <th>${T("還沒審","Not reviewed")}</th><th>${T("退回","Sent back")}</th>
      <th>${T("缺資料夾","No folder")}</th><th>${T("還在剪","In progress")}</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>`;
}
// 被授權「可以指派剪輯工作」的人（canAssign）在自己的「上班計畫」也看得到這張卡。
// 他沒有儀表板那一頁 —— 只給旗標不給入口，等於沒給。
// 主管／經理人不走這裡（他們沒有「上班計畫」分頁，卡片在自己的頁面上）。
// 「這個人的畫面上**看得到**指派卡嗎」——跟「他現在按不按得動」是兩件事。
// 員工視角預覽要用這一個：預覽的重點就是「他看到什麼」，把它藏掉等於預覽在說謊。
// 真正的擋門在 canAssignWork()（畫面）與 assignFootage()（寫入），兩道都還在。
//
// v244（老闆回報）：「巧芸指派某剪輯去剪」結果那支片還是掉進待認領池，等於沒指派。
// 查出來是這支函式只認舊旗標 u.canAssign，完全沒看 hasPerm("assign")（設定→權限
// 那張表勾的）——就算幫她在「設定→權限」勾了「assign」，canAssignWork()（真正
// 擋寫入的那道門）認得出來、理論上按得下去，但 canAssignShown()（決定這張卡畫
// 不畫出來）只認舊欄位，卡片根本不會出現在她的「上班計畫」上，她只好改用
// 「新增影片」——那個表單沒有「指定剪輯」這一格，新片自然生出來就是沒人認領的。
// 改法：兩道門都改成同一條 hasPerm("assign")（內建已經相容舊旗標，見 hasPerm()
// 最後一行），不要各寫一份、各自過期一次。這也連帶拿掉了舊版「boss／manager
// 職位直接給」那個例外——跟這個系統其他地方一樣，職位不再自動帶權限，一律
// 逐人勾（v207 的規矩），正式資料裡 Regina／Vito 本來就已經各自勾過 assign，
// 這條線收緊不影響他們現在看到的畫面。
function canAssignShown(){
  return hasPerm("assign", VIEW_AS || currentUser());
}
function workAssignFold(){
  if(!canAssignShown()) return "";
  const d=dashSchedule();
  // 標題跟主管那一張一字不差 —— 兩個人講的是同一件事，名字不一樣只會讓人以為是兩個功能。
  // 預設**打開**：小主管上看板就是為了派片，不該再點一下才看得到。
  const card=dashAssignFootageCard(staffNamesSorted(["editor"]), d.poolN, d.unassignedPool, d.assignCount);
  // v191（老闆回報「沒看到」——他是用員工視角在看的）：
  // 預覽時**照樣畫出來**，但整張包在 <fieldset disabled> 裡，裡面的下拉、勾選框、
  // 按鈕全部按不動（瀏覽器原生行為，不必逐一加 disabled）。
  // 藏掉的話，老闆想確認「泓儒到底看不看得到」時，看到的是一片空白 —— 那不是預覽，是誤導。
  const body = VIEW_AS
    ? `<div class="muted" style="font-size:12px;margin-bottom:8px">${T(
        "👁 員工視角是唯讀預覽 —— 這張卡他看得到、也按得動，但你在預覽狀態下按不動。",
        "Read-only preview — they can use this card, but you can't while previewing.")}</div>
       <fieldset disabled style="border:0;padding:0;margin:0;min-width:0;opacity:.75">${card}</fieldset>`
    : card;
  return fold(T("🎬 指派毛片給員工","Assign footage"), d.unassignedPool.length, body, true);
}
// 管理員儀表板：今日進度＋排程健康/庫存＋每日匯報＋累計KPI
// v181：儀表板與流程中控已經併進 viewBoard()（導覽列上沒有這兩頁了）。
// 名字留著當**別名**，不是留兩套實作 —— 全站與十幾支既有測試在叫它們，
// 指向同一份才不會有「兩個頁面各自演化」的老問題。
// ⚠️ v181：導覽列上已經沒有「儀表板」與「流程中控」了 —— 它們的內容
//    整批搬進 viewBoard()（看板的上半部）。下面這兩支函式**不再有任何分頁指向它們**，
//    留著只是因為十幾支既有測試仍在直接呼叫，用來驗那些卡片本身的行為。
//    ⚠️ 要改看板的內容請改 viewBoard()，不要改這兩支 —— 改了使用者也看不到。
//    （試過把它們做成 viewBoard 的別名，會連帶弄壞 18 支測試裡對
//      「這一頁應該有／不應該有什麼」的假設，那是另一件事，不混在這一版做。）
function viewDashboard(){
  const editors=staffNamesSorted(["editor"]);
  const shifts=Object.values((STATE&&STATE.shifts)||{});
  const allTasks=Object.values((STATE&&STATE.tasks)||{});
  const D=SHIFT_DATE, isToday=(D===today);
  const hm=dashHM, dur=dashDur, minLabel=dashMin;
  const fin=(STATE.videos||[]).filter(v=>countsAsDone(v)&&v.finishedAt&&v.editor);
  const perEditor=dashEditorRows(editors, shifts, allTasks, D, isToday);
  const present=perEditor.filter(e=>e.s&&e.s.clockIn).length;
  const teamDone=perEditor.reduce((a,e)=>a+e.done.length,0);
  const teamSales=perEditor.reduce((a,e)=>a+e.sales,0);
  const teamTasksDone=perEditor.reduce((a,e)=>a+e.tasks.filter(t=>t.done).length,0);
  const teamTasks=perEditor.reduce((a,e)=>a+e.tasks.length,0);
  const teamAssignedOpen=perEditor.reduce((a,e)=>a+e.assignedOpen.length,0);

  const cards=perEditor.map(e=>dashEditorCard(e,isToday)).join("")||'<div class="card muted">尚無剪輯成員</div>';

  const {kpi, okEditors, bestEdit, bestACount, bestATime, starName}=dashKpi(editors, fin, allTasks);

  const {g, poolN, unassignedPool, assignCount, noSchedN, wipN, stripHTML, runwayEnd, gapN}=dashSchedule();

  const D2=daysBetween(D,today); const dayLabel = D===today?'今天':(D===yesterday?'昨天':(D2+' 天前'));

  return `<h2>儀表板</h2>

  ${currentRole()==="boss"?dashViewAsCard():''}

  <div class="dgrid">
  ${["boss","manager"].includes(currentRole())?dashAssignTaskCard():''}

  ${canAssignWork()?dashAssignFootageCard(editors, poolN, unassignedPool, assignCount):''}

  ${dashAssignTrackCard()}

  ${dashProgressCard(D, isToday, dayLabel, present, editors, teamDone, teamTasks, teamTasksDone, teamAssignedOpen)}
  </div>
  <div class="dgrid-ed">${cards}</div>

  ${dashRunwayCard(g, runwayEnd, stripHTML, gapN, poolN, wipN, noSchedN)}

  ${dashKpiCard(kpi, starName, okEditors, bestEdit, bestACount, bestATime)}`;
}
// ① 批次建檔新毛片：一行一支片名，一次建立多支「待剪新片」
function batchNewFootage(){ if(dbBlocked()) return;
  let blocks="";
  for(let i=0;i<5;i++){
    blocks+=`<fieldset style="border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin:0 0 10px">
      <legend style="font-size:13px;color:var(--muted);padding:0 6px">${T("第 "+(i+1)+" 支","Clip "+(i+1))}</legend>
      <label>${T("原始片名（編號自動產生：民國年＋月日＋當日序號）","Raw title (code auto-generated)")}</label>
      <input id="bn${i}" placeholder="${T("毛片片名（留空＝不建立這支）","Raw title (leave empty to skip)")}">
      <label>${T("影片文案（口播台詞）· 填了片名就必填","Script (spoken lines) · required once a title is filled")}</label>
      <input id="bv${i}" autocomplete="off" placeholder="${T("這支要講什麼","What this clip should say")}">
      <label>${T("存檔資料夾 · 填了片名就必填","Drive folder · required once a title is filled")}</label>
      <input id="bl${i}" placeholder="${T("Google 雲端硬碟資料夾網址","Google Drive folder URL")}">
      ${/* v184：日期與時間也必填 —— 跟單支新增同一條規矩 */''}
      <div class="grid cols2">
        <div><label>${T("預排上片日期 · 必填","Scheduled date · required")}</label>
          <div class="dateField"><span class="dateIco">🗓</span><input id="bd${i}" type="date" value=""></div></div>
        <div><label>${T("上片時間 · 必填","Upload time · required")}</label>
          <select id="bt${i}" style="width:100%">${hourOptions("", T("— 選時間 —","— pick a time —"))}</select></div>
      </div>
      ${productRows("b"+i, [])}
    </fieldset>`;
  }
  showModal(T("新增毛片（一次最多 5 支，可帶商品）","Add raw footage (up to 5, with products)"), `
    <style>.modal .box{max-width:760px}</style>
    <label>${T("原本語言（這批影片是什麼語言拍的，五支共用）","Original language (shared by all 5 clips)")}</label>
    <select id="b_lang" style="margin-bottom:10px">${ORIG_LANGS.map(([k,l],i)=>`<option value="${k}" ${VID_LANG===k?'selected':''}>${T(l,["Chinese","Thai","English","Malaysia"][i])}</option>`).join("")}</select>
    ${blocks}
  `, async ()=>{
    const bLang=val("b_lang")||"";
    const items=[];
    for(let i=0;i<5;i++){ const name=zhTW((val("bn"+i)||"").trim()); if(!name) continue;
      // 有片名就一定要有文案（同上：只有片名＝空殼，拍片的人接不下去）
      const vcopy=zhTW((val("bv"+i)||"").trim());
      if(!vcopy){ toast(T("第 "+(i+1)+" 支有片名但沒填文案，請補上（或把片名清空跳過這支）",
                          "Clip "+(i+1)+" has a title but no script — fill it in, or clear the title to skip"),true); return false; }
      const link=(val("bl"+i)||"").trim();
      if(!link){ toast(T("第 "+(i+1)+" 支還沒填存檔資料夾","Clip "+(i+1)+" has no drive folder"),true); return false; }
      const d=String(val("bd"+i)||"").slice(0,10);
      if(!d){ toast(T("第 "+(i+1)+" 支還沒選預排上片日期","Clip "+(i+1)+" has no scheduled date"),true); return false; }
      const tm=String(val("bt"+i)||"").trim();
      if(!tm){ toast(T("第 "+(i+1)+" 支還沒選上片時間","Clip "+(i+1)+" has no upload time"),true); return false; }
      items.push({name, videoCopy:vcopy, driveFolder:link, scheduledDate:d, publishTime:tm,
                  products:collectProducts("b"+i)}); }
    if(!items.length){ toast(T("請至少輸入一支片名","Enter at least one title"),true); return false; }
    // ID 與編號都由 newVideoRecord 產生（ID 跨裝置不撞號；編號含本批已產生的一起算，避免同批重覆）
    // 編號要先全部算完再寫：nextVideoCode(made) 得看著已產生的那幾支才不會撞號，
    // 這段是同步的，跟寫入無關，所以先跑完再一次批次送出去。
    const made=[];
    for(let i=0;i<items.length;i++){
      made.push(newVideoRecord({code:nextVideoCode(made), name:items[i].name, rawName:items[i].name,
        videoCopy:items[i].videoCopy,
        driveFolder:items[i].driveFolder, scheduledDate:items[i].scheduledDate,
        publishTime:items[i].publishTime, products:items[i].products, origLang:bLang,
        tags:(items[i].products||[]).some(p=>p&&p.name)?["寵粉"]:[]}));   // 有銷售商品 → 自動帶「寵粉」
    }
    BULK_BUSY=true; let r={done:0,failed:0};
    try{
      r=await bulkRun(made, rec=>window.DB.set("videos", rec.id, rec));
      if(r.done) logA("批次新增毛片 "+r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""), "");
    } finally { BULK_BUSY=false; applyState(LAST_RAW); }
    await delay(300);
    bulkToast(r, T("已新增 "+r.done+" 支毛片", r.done+" clips added"), T("支","clips"));
    return true;
  });
}
function claimVid(id){ write("POST",`/api/videos/${id}/claim`,{},T("已認領，加入我的工作","Claimed — added to your work")); }
// 退回：把已認領的毛片放回共用「待剪毛片」清單，重新給大家選
function unclaimVid(id){ if(!confirm(T("退回這支毛片到待剪清單？大家就能重新認領。","Return this to the shared pool so others can claim it?"))) return; write("POST",`/api/videos/${id}/unclaim`,{},T("已退回待剪毛片清單","Returned to the pool")); }
// 我的剪輯工作：作業中 →（按一下）編輯內容
function setWorkStep(id, step){ dbUpdate("videos", id, {workStep:step, updatedAt:nowIso()}); }
// 完成：剪輯按了才標「剪輯完成」（編輯時的「儲存修改」只存內容、不完成）
function finishWork(id){ const v=vid(id)||{};
  if(!confirm(T("「"+vidTitle(v)+"」剪好了？\n完成後進入「待審核」，等 Regina 審過再上傳雲端＋補連結。","Done cutting \""+vidTitle(v)+"\"?\nIt moves to In review — upload & add links after Regina approves."))) return;
  write("POST","/api/videos/"+id+"/finish",{scheduledDate:v.scheduledDate||null},T("剪輯完成","Done")).then(ok=>{ if(ok) render(); });
}
// 移回剪輯中（重剪）：管理員／經理人把已完成的影片退回該剪輯的今日工作
// 同上：先存再把它移走
function reworkVideo(id){ afterFlush(()=>reworkVideoGo(id)); }
function reworkVideoGo(id){
  const v=vid(id)||{};
  let who=v.editor||v.claimedBy||"";
  if(!who){   // 沒有指定剪輯（孤兒影片）→ 讓管理員選一位；海外二創版列海外剪輯、其餘列台灣剪輯
    const wantRole=v.locale?"intl":"editor";
    const eds=(STATE.users||[]).filter(u=>(u.role||"editor")===wantRole).map(u=>u.name);
    if(!eds.length){ toast("尚無剪輯成員可指派",true); return; }
    const ans=prompt("這支沒有指定剪輯，要移到哪位的今日工作？輸入編號：\n"+eds.map((n,i)=>(i+1)+". "+n).join("\n"));
    if(ans===null) return; const idx=parseInt(ans)-1;
    if(!(idx>=0 && idx<eds.length)){ toast("輸入無效",true); return; } who=eds[idx];
  }
  if(!confirm("把「"+vidTitle(v)+"」移到「"+who+"」的今日工作（剪輯中）？")) return;
  write("PUT","/api/videos/"+id,{video:{stage:"剪輯中",editor:who,claimedBy:who,published:false,finishedAt:"",backupDone:false,socialScheduled:false,workStep:1}},"已移到「"+who+"」的今日工作（剪輯中）").then(ok=>{ if(ok) closeModal(); });
}
// 編輯影片視窗：商品頁網址輸入一次，下方各平台用「按鈕」呈現，按一下＝複製該平台 utm 連結
function editLinksHTML(url){ url=(url||"").trim(); if(!url) return "";
  return `<div class="card" style="background:var(--panel2)"><b>${T("導購連結","Shopping links")}</b>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
    ${postPlatforms().map(p=>`<button class="btn sm" type="button" onclick="copyStr('${encodeURIComponent(platformUtm(url,p.utm))}')">${esc(p.name)}</button>`).join("")}
    </div></div>`;
}
function renderEditLinks(){ const box=document.getElementById("e_links"); if(box) box.innerHTML=editLinksHTML(val("e_url")); }
// 複製一段文字到剪貼簿（連結直接內嵌、免選取輸入框）
function copyStr(enc){ const t=decodeURIComponent(enc);
  if(navigator.clipboard&&navigator.clipboard.writeText){ navigator.clipboard.writeText(t).then(()=>toast("已複製連結")).catch(()=>fallbackCopy(t)); }
  else fallbackCopy(t); }
function fallbackCopy(t){ try{ const ta=document.createElement("textarea"); ta.value=t; ta.style.position="fixed"; ta.style.opacity="0"; document.body.appendChild(ta); ta.focus(); ta.select(); document.execCommand("copy"); document.body.removeChild(ta); toast("已複製連結"); }catch(e){ toast("複製失敗，請手動",true); } }
// v241（老闆指定）：「新增影片，我要強制檔名不能使用() {}[] 「」，只讓員工使用
// 純文字，任何備註要使用標籤或寫在備註」。半形／全形括號都擋（老闆自己在
// v238 的訊息裡就同時打過「(」跟「（」，剪輯手動打字不會分那麼細）。
const BANNED_NAME_CHARS=/[()（）\[\]{}「」]/;
function firstBannedNameChar(s){ const m=String(s||"").match(BANNED_NAME_CHARS); return m?m[0]:""; }
// 新增影片：原始片名 ＋ 影片文案 ＋ 商品
// prefill：從選品清單開新片時帶進來的商品（名稱＋官網連結），行銷不用再複製貼上。
// ⚠️ 預設是空陣列 —— 原本所有呼叫點都不帶參數，行為一個字都不能變。
// opts（v220）：從選品「排片」開過來時帶的 —— urgent＝商品是急件、date＝急件日期（拿來當上片日預設）。
// v265（老闆指定，臨時做法，之後可能再改）：按「新增一支」先選是哪一種。
// 「有一個 Jessica 的設計師，他做來的影片都已經審查完成了，不需要從毛片拍攝、剪輯、
//   完成的流程，也不需要審核」→ 選「Jessica 成品」建的片，存下去直接是剪輯完成＋已審過，
//   帶「Jessica」標籤，接下來只剩排日期；欄位跟一般已完成的片一樣都能改。
// 之後要加別的來源：多一顆按鈕、opts.done 傳那個名字就好（名字同時是標籤與剪輯人員）。
function newVideoPick(){
  showModal(T("新增影片：這支是哪一種？","Add video: which kind?"), `
    <div style="display:flex;flex-direction:column;gap:10px">
      <button class="btn" type="button" style="text-align:left;padding:14px 16px" onclick="newSimpleVideo()">
        <b>${T("一般新增","Regular")}</b><br><span style="font-weight:400;font-size:13px">${T("要拍、要剪、要審的片（原本的流程）","Needs shooting, editing and review (the usual flow)")}</span></button>
      <button class="btn sec" type="button" style="text-align:left;padding:14px 16px" onclick="newSimpleVideo(null,{done:'Jessica'})">
        <b>${T("Jessica 成品","Jessica — finished piece")}</b><br><span style="font-weight:400;font-size:13px">${T("已經做好、審過的成片，建檔後直接排日期","Already finished and approved — goes straight to scheduling")}</span></button>
    </div>`, null);
}
function newSimpleVideo(prefill, opts){
  opts=opts||{};
  const urgentDate=String(opts.date||"").slice(0,10);
  const doneBy=String(opts.done||"").trim();   // v265：成品直接建檔（目前只有 "Jessica"）
  showModal(doneBy?T("新增影片（"+doneBy+" 成品）","Add video ("+doneBy+" — finished)"):T("新增影片","Add video"), `
    ${doneBy?`<div class="prodhint" style="display:block">${T("這支是 <b>"+esc(doneBy)+"</b> 做好的成品：存檔後直接是<b>剪輯完成、已審過</b>，會帶「"+esc(doneBy)+"」標籤，接下來只要排日期。",
        "A finished piece by <b>"+esc(doneBy)+"</b>: saved straight as <b>done and approved</b>, tagged “"+esc(doneBy)+"” — only scheduling is left.")}</div>`:""}
    ${opts.urgent?`<div class="prodhint" style="display:block">這個商品標了<b>急件</b>${urgentDate?`（${esc(urgentDate.slice(5))} 前）`:""}—— 這支片存檔後會直接是急件，上片日先幫你填了那一天。</div>`:""}
    <label>${T("原本語言（這支影片是什麼語言拍的）","Original language (what language was it shot in)")}</label>
    <select id="sv_lang">${ORIG_LANGS.map(([k,l],i)=>`<option value="${k}" ${VID_LANG===k?'selected':''}>${T(l,["Chinese","Thai","English","Malaysia"][i])}</option>`).join("")}</select>
    <label>${T("原始片名","Raw title")}</label><input id="sv_name" oninput="svDupRefresh()" placeholder="${T("毛片名稱","Raw footage name")}">
    <div id="sv_dup"></div>
    ${/* v184（老闆指定）：「在新增影片時，預排日期和時間和儲存位置是必填，沒有寫，不給存檔」。
          正式資料的月排程清單上一整排「—」就是這樣來的：建檔時可以先跳過，
          結果沒有人回頭補。改成當場擋下來。
          v245（老闆指定）：「新增影片，不用輸入日期也可以按下新增」——日期這一格
          改回選填，存檔位置／文案兩個必填照舊不動。日期沒填存成 null，月曆本來就是
          用 null 判斷「沒排」（跟急件那條路一致，見下面存檔那段的註解）。
          v248（老闆指定）：「現在的存資料夾 和 日期 不用寫必填」——存檔資料夾也
          改回選填。沒有連結的片本來就進不了 v246 新開的指派清單（vidHasRaw 擋住
          的就是這個），之後補上連結就會自動出現，不會卡在「新增」這一步。
          v251（老闆指定）：「現在還是要填時間才能送出」——上片時間是最後一個還在
          擋的欄位，也改選填。片名跟文案是唯一還必填的兩格，其他（存檔資料夾、
          日期、時間）都可以先空著存起來，之後再回來補。 */''}
    <label>${T("存檔資料夾（可先不填，之後再補）","Drive folder (optional, can add later)")}</label>
    <input id="sv_link" oninput="svDupRefresh()" placeholder="${T("Google 雲端硬碟資料夾網址","Google Drive folder URL")}">
    <label>${doneBy?T("影片文案（可不填）","Script (optional)"):T("影片文案（影片中 IP 的口播台詞）· 必填","Script (spoken lines in the video) · required")}</label>
    <input id="sv_vcopy" autocomplete="off" placeholder="${T("要講什麼？沒有文案，拍片的人不知道要拍什麼","What should be said? Without it nobody knows what to shoot")}">
    <div class="grid cols2">
      <div><label>${T("預排上片日期（可先不填，之後再排）","Scheduled upload date (optional, can set later)")}</label>
        <div class="dateField"><span class="dateIco">🗓</span><input id="sv_date" type="date" value="${esc(urgentDate)}"></div></div>
      <div><label>${T("上片時間（可先不填，之後再排）","Upload time (optional, can set later)")}</label>
        <select id="sv_time" style="width:100%">${hourOptions("", T("— 選時間 —","— pick a time —"))}</select></div>
    </div>
    ${productRows("sv", Array.isArray(prefill)?prefill:[])}
  `, async ()=>{
    const name=zhTW(val("sv_name").trim());
    if(!name){ toast(T("請輸入原始片名","Enter the raw title"),true); return false; }
    // v241（老闆指定）：「新增影片，我要強制檔名不能使用() {}[] 「」，只讓員工
    // 使用純文字，任何備註要使用標籤或寫在備註」——(podcast) 這種寫法就是這樣
    // 混進片名的，混進去之後又要花一輪改版才能在畫面上補救（見 v238／v239）。
    // 從源頭擋下來，比事後在清單上一支一支修簡單。
    const badChar=firstBannedNameChar(name);
    if(badChar){ toast(T(`原始片名不能用「${badChar}」這個符號——純文字就好，備註寫在下面的標籤或備註欄`,
                          `Raw title can't contain "${badChar}" — plain text only; use tags or the note field for extra context`),true); return false; }
    // 文案必填：片名只是代號，文案才說得出要拍什麼。留空的話這支到了拍片那邊等於空殼。
    const vcopy=zhTW(val("sv_vcopy").trim());
    if(!vcopy && !doneBy){ toast(T("請輸入影片文案（口播台詞）——只有片名的話，拍片的人不知道要拍什麼","Enter the script — a title alone doesn’t tell anyone what to shoot"),true); return false; }
    // v184：存檔位置跟時間必填，缺一個就不給存——沒有存檔位置的片剪完不知道要放哪、
    // 之後也找不回來；沒有上片時間排不進當天的排程。
    // v245（老闆指定）：「新增影片，不用輸入日期也可以按下新增」——日期那一格原本
    // 也在這裡擋，現在拿掉，讓片名／文案/存檔位置都寫好的人可以先存起來，上片日期
    // 之後再回來排（跟急件商品開的片一樣，沒日期就是 null，不會卡在這一步）。
    // v248（老闆指定）：「現在的存資料夾 和 日期 不用寫必填」——存檔資料夾這一格
    // 原本也在這裡擋，現在拿掉。只有片名、沒有連結的片本來就不會混進 v246 的
    // 指派清單（vidHasRaw 擋住），之後補上連結自然就會出現，不用先擋在新增這步。
    // v251（老闆指定）：「現在還是要填時間才能送出」——上片時間是 v184 那三個
    // 必填裡最後一個還在擋的，一起拿掉。沒填就存成空字串（跟 od_time／qs_time
    // 那幾條既有的「補排時間」路一致），之後補排日期的同時補上就行。
    const svLink=val("sv_link").trim();
    // v264：片名相同或同一個資料夾 → 存檔前問一次（只是「很像」的不擋，畫面上已經提示）。
    // 同一段毛片剪很多支是正常的，所以是「問」不是「擋」。
    const dups=vidSimilar(name, svLink).filter(x=>x.strong);
    if(dups.length && !confirm(T("系統裡已經有：\n","Already in the system:\n")
        + dups.map(x=>"・"+(vidCode(x.v)||"")+" "+zhTW(x.v.rawName||x.v.name||"")+"（"+x.why+"）").join("\n")
        + T("\n\n確定還要再建一支新的嗎？（同一段毛片剪的另一支可以按確定）","\n\nCreate another one anyway? (OK if it's another cut from the same footage)"))) return false;
    const svTime=String(val("sv_time")||"").trim();
    const svDate=String(val("sv_date")||"").slice(0,10);
    const svProducts=collectProducts("sv");
    // 預排上片日期：新增時就填得起來（以前只能先存、再點開編輯視窗補一次）。
    // 沒填就是 null —— 跟 newVideoRecord 的預設一致，不要塞空字串（月曆是用 null 判斷「沒排」的）。
    const video={name, rawName:name, driveFolder:svLink, videoCopy:vcopy, products:svProducts,
      origLang:val("sv_lang")||"", scheduledDate:svDate||null, publishTime:svTime,
      tags:svProducts.some(p=>p&&p.name)?["寵粉"]:[]};   // 有銷售商品 → 自動帶「寵粉」標籤
    // v220：急件商品開的片就是急件 —— 跟主管在指派清單上按的那顆寫一樣的欄位
    if(opts.urgent){ video.urgent=true; video.urgentAt=nowIso(); video.urgentBy=currentUser(); }
    // v265：成品直接建檔。旗標跟按「剪輯完成」那條路（/finish）寫的一模一樣，再加上審片通過 ——
    // 少寫審片狀態的話它會掉進「待審核」，那正是老闆說不需要的那一步。
    if(doneBy){
      const now=nowIso();
      Object.assign(video, { readyMade:doneBy, stage:"已完成", finishedAt:now, editor:doneBy, locked:true,
        published:true, backupDone:true, socialScheduled:true,
        reviewStatus:"通過", reviewedBy:currentUser(), reviewedAt:now,
        tags:[...new Set([doneBy].concat(video.tags||[]))] });
      await persistNewTags(video.tags);
      return await write("POST","/api/videos",{video},T("已建檔，直接是剪輯完成 —— 接下來排日期","Saved as done — schedule it next"));
    }
    return await write("POST","/api/videos",{video},T("已新增影片","Video added"));
  });
}

// ===================================================================
// 影片標籤（可複選＋可新增），預設清單存在 settings.videoTags
// ===================================================================
const DEFAULT_TAGS=["新片","舊片","寵粉","珠寶介紹","子女傳承","代理招商","銷售"];
// 標籤正規化：舊名 → 新名（每日寵粉→寵粉、珠寶→珠寶介紹、招商/代理→代理招商）
const TAG_RENAME={"每日寵粉":"寵粉","珠寶":"珠寶介紹","招商":"代理招商","代理":"代理招商"};
function renameTag(t){ t=String(t||"").trim(); return TAG_RENAME[t]||t; }
const NEWOLD_TAGS=["新片","舊片"];
function videoTags(){ const t=brandSetting("videoTags");
  // DEFAULT_TAGS 與下面那組補進來的都是珠寶生意的字。只有第一家該吃到 ——
  // 長照的關鍵字跟珠寶毫無關係，硬塞給它等於每次選標籤都要跳過一半（v132）。
  const src=(Array.isArray(t)&&t.length)?t : (BRAND?["新片","舊片"]:DEFAULT_TAGS);
  const out=[]; src.forEach(x=>{ const r=renameTag(x); if(r&&!out.includes(r)) out.push(r); });
  // v239（老闆指定）：「在編輯影片內容的時候在下面的關鍵字可以有一個Podcast的
  // 選項，只要有打勾的都可以出現這個圖案不用另外在檔案名稱輸入這個字」——
  // 「Podcast」不管 Firestore 的 settings.videoTags 裡存的是什麼，永遠讓它
  // 出現在標籤清單裡可以勾（跟下面那組寵粉／珠寶介紹一樣的做法），不用先手動
  // 用「新增標籤」加過一次才看得到。
  if(!BRAND) ["寵粉","珠寶介紹","子女傳承","代理招商","Podcast"].forEach(x=>{ if(!out.includes(x)) out.push(x); });
  return out; }
// 「其他標籤」= 設定的標籤清單，去掉新舊片（新舊由預排上片日自動判斷，僅供排序）
function otherTags(){ const skip=new Set(NEWOLD_TAGS); return videoTags().filter(t=>!skip.has(t)); }
function tagChip(id,t,checked){ return `<label style="display:inline-flex;align-items:center;gap:4px;background:var(--panel2);padding:4px 10px;border-radius:6px;cursor:pointer;font-size:13px">
  <input type="checkbox" class="${id}_tag" value="${esc(t)}" ${checked?"checked":""} style="width:auto;margin:0"
    onchange="prodHintSync('${esc(jsEsc(id))}')"> ${esc(dataLabel(t))}</label>`; }
// v184（老闆指定）：勾了「寵粉」或「銷售」，就當場把「商品與導購」打開、亮出提醒。
// 提醒要在**他勾的當下**出現 —— 等到存檔才擋，他已經在想別的事了。
function prodHintSync(prefix){
  try{
    const on=Array.from(document.querySelectorAll("."+prefix+"_tag:checked"))
      .some(x=>PRODUCT_TAGS.includes(String(x.value)));
    const hint=document.getElementById(prefix+"_prodhint");
    if(hint) hint.style.display = on ? "" : "none";
    if(on){ const f=document.getElementById(prefix+"_prodfold"); if(f) f.open=true; }
  }catch(e){}
}
// 標籤：只留可複選的其他標籤（新舊片自動、不設選單）
// 標籤越加越多，全部攤開在手機上佔掉一大塊。預設只露前兩個 ——
// 已經勾起來的一定要露（不然看不出這支選了什麼），其餘收進「更多標籤」。
const TAG_SHOW_MIN=2;
function tagPickerHTML(id, selected){ const sel=new Set(selected||[]);
  const skip=new Set(NEWOLD_TAGS);
  const all=otherTags().slice(); (selected||[]).forEach(t=>{ if(!skip.has(t)&&!all.includes(t)) all.push(t); });
  const head=[], rest=[];
  all.forEach(t=>{ (sel.has(t) || head.length<TAG_SHOW_MIN) ? head.push(t) : rest.push(t); });
  return `<label>${T("標籤（可複選）","Tags (multi-select)")}</label>
    <div id="${id}_box" style="display:flex;flex-wrap:wrap;gap:6px">${head.map(t=>tagChip(id,t,sel.has(t))).join("")}</div>
    ${rest.length?`<details class="fold" style="margin-top:6px"><summary>${T("更多標籤","More tags")}<span class="n">${rest.length}</span></summary>
      <div class="foldbody"><div id="${id}_more" style="display:flex;flex-wrap:wrap;gap:6px">${rest.map(t=>tagChip(id,t,false)).join("")}</div></div></details>`:""}
    <div class="row" style="gap:6px;margin-top:6px"><input id="${id}_new" placeholder="${T("新增標籤…","New tag…")}" style="flex:1"><button type="button" class="btn sm sec" onclick="addTagOpt('${id}')">${PLUS()} ${T("加入","Add")}</button></div>`; }
function collectTags(id){ return Array.from(document.querySelectorAll('.'+id+'_tag:checked')).map(x=>x.value); }
// 有填銷售商品 → 自動勾「寵粉」標籤
function autoPamperTag(prefix){
  let has=false; for(let i=0;i<PRODUCT_MAX;i++){ const e=document.getElementById(prefix+"_pn"+i); if(e&&e.value.trim()){ has=true; break; } }
  if(!has) return;
  const cb=document.querySelector('.'+prefix+'_tag[value="寵粉"]'); if(cb && !cb.checked) cb.checked=true;
}
function addTagOpt(id){ const inp=document.getElementById(id+'_new'); if(!inp) return; const v=(inp.value||'').trim(); if(!v){ return; }
  const box=document.getElementById(id+'_box');
  // 收在「更多標籤」裡的也要算進去，不然同一個標籤會被加兩次
  const more=document.getElementById(id+'_more');
  const has=(el)=>!!el && Array.from(el.querySelectorAll('input')).some(x=>x.value===v);
  if(box && !has(box) && !has(more)){ box.insertAdjacentHTML('beforeend', tagChip(id,v,true)); }
  inp.value=''; }
async function persistNewTags(tags){
  // ⚠️ saveVideo 是先叫這支、後面才走有守衛的寫入。員工視角下影片存不進去，
  //    新標籤卻會偷偷寫進設定裡 —— 唯讀預覽就該完全不留痕跡。
  if(VIEW_AS) return;
  const cur=videoTags(); const add=(tags||[]).filter(t=>t && !cur.includes(t));
  if(!add.length || !window.DB) return;
  try{
    const F=brandField("videoTags");
    if(window.DB.arrayAdd){ for(const t of add) await window.DB.arrayAdd("meta","settings",F,t); }
    else if(window.DB.setSettings){ await window.DB.setSettings({[F]:cur.concat(add)}); }
  }catch(e){} }
// 標籤編輯器（管理員・設定頁）
async function addVideoTagSel(){ if(dbBlocked()) return;
  const t=(val("tag_new")||"").trim(); if(!t){ toast("請輸入標籤名稱",true); return; }
  const cur=videoTags(); if(cur.includes(t)){ toast("已有這個標籤",true); return; }
  try{ const F=brandField("videoTags");
    await dbArrayAdd("meta","settings",F,t,()=>window.DB.setSettings({[F]:cur.concat([t])})); logA("新增標籤",t);
    const e=document.getElementById("tag_new"); if(e) e.value=""; toast("已新增標籤「"+t+"」"); }catch(e){ toast("新增失敗",true); } }
async function delVideoTag(t){ if(dbBlocked()) return;
  if(!confirm("刪除標籤「"+t+"」？（已套用在影片上的不受影響）")) return;
  try{ const F=brandField("videoTags");
    await dbArrayDel("meta","settings",F,t,()=>window.DB.setSettings({[F]:videoTags().filter(x=>x!==t)})); logA("刪除標籤",t); toast("已刪除標籤「"+t+"」"); }catch(e){ toast("刪除失敗",true); } }

// ===================================================================
// 影片庫
// ===================================================================
// 是否剪好（可標新/舊片）：已完成上架，或手選過新/舊片
function isPublished(v){ return !!(v && (v.published===true || ["已完成","已上片"].includes(v.stage))); }
// ── v184（老闆指定）：產出的數字要「Regina 審片完成後才算」──────────────
// 老闆：「這邊的數量需要以 Regina 審片完成後才算」
//
// ⚠️ 不能寫成 `reviewStatus==="通過"` 就好 —— 審核制度是 2026-07-27 才上路的
//    （settings.reviewSince），在那之前的片沒有人審過、reviewStatus 一律是空的。
//    只認「通過」的話，六月以前的產出會整片歸零。所以要問的是「還在等審嗎」，
//    不是「有沒有審過」。
// 正式資料實測：653 支算作完成的 → 587 支。被扣掉的 66 支**全部**是
//    「剪完、還在等審」（reviewStatus 空白＋已完成），六月的舊片一支都沒被誤傷。
function reviewOK(v){
  const r=String((v&&v.reviewStatus)||"");
  if(r==="通過") return true;
  if(r==="退回") return false;    // 被退回＝還要修，當然不算完成
  return !needsReview(v);         // 沒有審核紀錄：只有「還在等審」的不算
}
// 「這支算不算一支產出」—— 所有**成效統計**一律走這一個判斷，不要各自寫一份。
// ⚠️ 只用在**月成效**那一層（熱圖、月統計表、長條圖、剪輯產出、KPI）。
//    「今天完成幾支」故意不套：審片是 Regina 隔天才按的，套下去每天的數字
//    幾乎永遠是 0，那個欄位就廢了。當日看的是「今天做完了什麼」，
//    月成效看的是「真正過關的有幾支」——兩個問題不一樣。
function countsAsDone(v){ return isPublished(v) && reviewOK(v); }
// ── 指派鎖（v124，v255 老闆指定拿掉）───────────────────────────────────
// 曾經是：主管把某支毛片指派給某位剪輯之後，其他剪輯照樣看得到，但點不開、
// 整列變灰，直到上片完成才恢復。v255：「不鎖了，開放編輯，讓所有剪輯可以
// 進去改，因為需要寫上『上片連結』」——鎖住反而擋到這件事，整個拿掉。
// v257：清掉跟著鎖一起死掉的程式碼（assignLocked 一律 false 之後，
// assignLockTip／assignLockPill／assignAired 跟呼叫端的 lk 判斷都沒有用了，
// 不是功能被砍了才留著一堆用不到的函式）。
function assignLocked(v){
  return false;
}
// 單純顯示「指派給誰」的資訊，不再是鎖的提示——openQuickSchedule 的視窗
// 用得到（跟老闆講這支原本是誰在做）。
function assignedToTip(v){ const w=String((v&&v.assignedTo)||"");
  return w ? T("指派給　"+w, "Assigned to "+w) : ""; }
// v228（老闆指定）：「指派給別人的影片沒有辦法去修改上片的時間…我現在需要有這個
// 修改的功能」。老闆的印象是對的——月排程（openDay）本來就沒被指派鎖擋住，
// 改期、移出排程一直都能做（見那邊的註解「排程跟剪輯是兩條獨立的線」）。
// 漏掉的是影片庫：那邊的鎖是「整列一次鎖死、沒有例外」，連改時間都點不到。
// 這裡補一個小出口：只開放改「上片日期／時間」這兩格，其餘欄位（片名、文案、
// 連結…）維持鎖住——不是把整支片解鎖，指派鎖原本要擋的「別人手滑改到剪輯內容」
// 這件事沒有變。
function openQuickSchedule(id){
  const v=vid(id); if(!v) return;
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽，離開後才能操作","Read-only preview — leave it first"),true); return; }
  const atip=assignedToTip(v);
  showModal(T("改上片時間","Change publish time"), `
    ${atip?`<div class="muted" style="font-size:12px;margin-bottom:10px">${esc(atip)}</div>`:''}
    <label>${T("上片日期","Publish date")}</label>
    <input id="qs_date" type="date" value="${esc(v.scheduledDate||"")}">
    <label style="margin-top:10px">${T("上片時間","Publish time")}</label>
    <select id="qs_time">${hourOptions(v.publishTime)}</select>
  `, ()=>saveQuickSchedule(id), T("儲存","Save"));
}
async function saveQuickSchedule(id){
  return write("PUT",`/api/videos/${id}`,
    {video:{scheduledDate:val("qs_date")||null, publishTime:val("qs_time")||""}},
    T("已改上片時間","Publish time updated"));
}
// 審片流程上線日：這天之前完成的舊片不回溯要求審核（可在 settings.reviewSince 調整）
function reviewSince(){ return String((STATE&&STATE.settings&&STATE.settings.reviewSince)||"2026-07-27").slice(0,10); }
// 是否「待審核」＝三個條件同時成立：①剪輯完成 ②還沒審過 ③還沒有上傳網址（有網址＝早就上片，不用審）
// 再加時間界線：流程上線前完成的舊片一律不算，否則幾百支歷史影片會一次全湧進待審清單
function needsReview(v){
  if(!v || v.stage!=="已完成" || v.reviewStatus) return false;
  if(String(v.publishedLink||"").trim()) return false;
  return String(v.finishedAt||"").slice(0,10) >= reviewSince();
}
// 顯示用階段（流程：待處理→剪輯中→待審核→剪輯完成→已上片）；審過（通過）才顯示剪輯完成
function dispStage(v){ return needsReview(v) ? "待審核" : ((v&&v.stage)||""); }
// 狀態顯示文字：「已完成」對使用者顯示為「剪輯完成」（只代表剪輯工作完成，不代表排程/上片完成；內部值不變）
function stageLabel(s){ if(currentRole()==="intl"){ return ({"待處理":"To do","剪輯中":"In progress","待審核":"In review","已完成":"Done","已上片":"Published"})[s]||s||""; }
  return s==="已完成" ? "剪輯完成" : (s||""); }
// 是否歸為「舊片」：手選舊片、或已過預排上片日（已上傳）
function vidIsOld(v){
  const t=Array.isArray(v.tags)?v.tags:[];
  if(t.includes("舊片")&&!t.includes("新片")) return true;
  if(t.includes("新片")&&!t.includes("舊片")) return false;
  return isPublished(v) && airedPast(v);   // 必須「已完成」＋過了排程日才算舊片（剪太慢過期但沒剪完的不算）
}
// 「這支有東西可剪了沒」是「未拍」與「待剪」的分界，判斷寫在下面的 vidShot，
// 分段見再下面的 vidSegment。⚠️ v161 起這題**不看資料夾**，理由在 vidShot 上面。
// 毛片放在哪：就是這支的資料夾。
// 「毛片雲端連結」跟「存檔位置」本來就是同一個地方 —— 第一個拍好毛片的人開的那個
// 資料夾，毛片、成片、二創、封面全在裡面。以前拆成兩格只是在讓人把同一條網址貼兩次。
// 舊資料各自填過的 rawLink 照樣認（不回頭改資料），沒有的就看資料夾。
const vidRawLink=(v)=>String(v&&v.rawLink||"").trim() || familyDrive(v);
// ⚠️ 這個是「有沒有連結可以打開」（位置），**不是**「拍了沒」（狀態）。
//    兩個問題自從 v145 把毛片連結與存檔資料夾併成一格之後就分家了，見下面 vidShot。
const vidHasRaw=(v)=>!!vidRawLink(v);
// 原始片名每一支都有（新增時必填），文案則常常晚一點才補，
// 所以「有沒有文案」不能拿來判斷拍了沒 —— 只填片名就排日期的那些，
// 以前會被當成待剪片，其實根本還沒拍。
// 剪輯認領了也沒東西可剪，所以這些不放進待認領（v89）。
// 只對一創原本適用：二創殼本來就沒有毛片連結（素材來自源片），不能一起排除。
// ── 「這支拍了沒」（v161）──────────────────────────────────────────
//
// 以前這題是用「毛片那一格有沒有東西」回答的，因為當時只有**拍完的人**會去
// 開資料夾、貼連結 —— 有連結就等於拍完了。
//
// 現在流程改了：**寫腳本的人就先把資料夾開好**，為的是後面剪輯統一存同一個地方。
// 於是資料夾變成「東西要放哪裡」，不再是「東西已經在了」——
// 那一格一有值，還沒開拍的腳本就整批被算成「已拍」，跑到待剪去。
// 正式資料實測：240 支待處理的片裡有 51 支是這樣（其中 27 支是併欄之後才建的）。
//
// 所以「拍了沒」改成看四件事，資料夾**完全不參與**：
//   ① 有人按過「毛片已上傳」（shotAt）—— 這是現在唯一明確的信號
//   ② 有毛片連結（rawLink）—— 舊資料相容：以前是拍完的人自己貼的
//   ③ 已經有人認領或指定了剪輯 —— 剪輯不會去認領沒東西剪的片
//   ④ 已經剪完／上片了 —— 都播出去了當然拍過（正式資料裡這種有 292 支）
//   ⑤ 二創殼一律算已拍 —— 它本來就沒有自己的毛片，素材來自源片
function vidShot(v){
  if(!v) return false;
  if(isVersion(v)) return true;                              // ⑤
  if(isPublished(v)) return true;                            // ④
  if(String(v.shotAt||"").trim()) return true;               // ①
  if(String(v.rawLink||"").trim()) return true;              // ②
  if(String(v.claimedBy||"").trim()||String(v.editor||"").trim()) return true;   // ③
  return false;
}
const vidNotShot=(v)=> !vidShot(v);
// 標記／取消「毛片已上傳」。誰都能按 —— 這是一件事實，不是權限。
// 按錯了在「待剪」那一頁按「↩ 還沒上傳」就收得回來。
// ⚠️ 按鈕上寫「已上傳」，欄位卻叫 shotAt/shotBy、分頁叫「未拍」——
//    這不是筆誤：對剪輯來說有沒有東西可剪的關鍵是「檔案進資料夾了沒」，
//    所以畫面上講上傳；欄位沿用既有的 shot 命名，才不會跟「未拍」那一頁對不起來。
//    要改就兩邊一起改，不要只改一半。
function markShot(id){ const v=vid(id)||{};
  dbUpdate("videos", id, {shotAt:nowIso(), shotBy:currentUser(), updatedAt:nowIso()},
    {action:"標記毛片已上傳", target:vidTitle(v)}); }
function unmarkShot(id){ const v=vid(id)||{};
  dbUpdate("videos", id, {shotAt:"", shotBy:"", updatedAt:nowIso()},
    {action:"取消「毛片已上傳」", target:vidTitle(v)}); }
// ── 急件 ──────────────────────────────────────────────────────
// 主管指派毛片時可以把某一支標成急件；被指派的人畫面上那一列會變紅、排到最前面。
// ⚠️ 這是「插隊」的權力，不是誰都能按 —— 誰都能標的話，大家都標急件，
//    紅色就沒有意義了（跟「全部都是第一優先＝沒有第一優先」是同一回事）。
//    真正的擋門在 canMarkUrgent()，按鈕只是不畫出來而已。
// v195（老闆指定）：小主管也放行。老闆問「鴻儒怎麼沒有急件的按鈕」，
//    決定「有『可指派』權限的人就能標」。理由：派片的人本來就在決定誰先剪什麼，
//    要他為了插一支隊回頭找主管，等於多一道沒有意義的關卡。
//    範圍沒有變大 —— 能標的還是同一批「被明確授權派片的人」（今天全公司一個）。
// ── 誰可以指派剪輯工作 ────────────────────────────────────────
// 主管與經理人本來就可以。除此之外，可以**逐一**給某個人這個權限
// （users/{name}.canAssign）—— 用旗標而不是把名字寫死在程式裡：
// 換人、多一個人、拿掉權限，都在「設定 → 成員」勾一下就好，不必改程式重新部署。
// ⚠️ 這個權限給的是「派片」那一組事：指派剪輯工作＋標急件（v195 老闆加的）。
//    **不含**看薪資、改設定、主管看板那些。要再擴張請明確再開一個旗標，
//    不要偷偷讓它變成半個管理員。
function canAssignWork(){ return !VIEW_AS && hasPerm("assign"); }
// ── 小主管（v178）─────────────────────────────────────────────────
// 老闆：「regina 還有鴻儒，干脆把鴻儒變成小主管，但他不用看到儀表版」
//
// 不新增職位 —— 用他早就打勾的 canAssign 當開關就好。多一個職位要同時維護
// ROLE_TABS、ROLE_LABEL、STAFF_GROUPS、登入頁分組、交辦名單…（v138 那次就是
// 漏了其中幾處，選品行銷的人整個從登入頁消失）。
//
// 老闆更正（v179）：「他只能是**剪輯部的**小主管，**只能指派影片**，看不到主管看板」
// 所以小主管拿到的就只有一件事：**把毛片指派給剪輯**。
//   ・他派出去的訊息**不會**變成對方的工作（那是主管才有的，見 commTracks）
//   ・他**看不到**主管版看板
//   ・當然也沒有儀表板、出勤、設定、操作紀錄、回收桶
function isSubLead(){
  if(VIEW_AS) return false;
  if(["boss","manager"].includes(currentRole())) return false;   // 主管本來就是主管，不叫小主管
  const u=(STATE.users||[]).find(x=>x && x.name===currentUser());
  return !!(u && u.canAssign);
}
// 誰看得到「主管版」的團隊看板（多出：交辦追蹤全隊、備片存量、成效）
// ⚠️ 小主管不在裡面 —— 他只管指派影片，不看管理面的東西。
// 海外剪輯一律不給 —— 主管看板整頁是中文的。畫面上勾不到，但「勾不到」不等於
// 「資料裡不會有」（舊資料、手改、將來多一個入口），所以這裡再擋一道。
function seesLeadBoard(){ return !VIEW_AS && currentRole()!=="intl" && hasPerm("lead"); }
// v195：小主管（canAssign）也能標 —— 跟 canAssignWork() 同一批人，刻意共用同一個定義，
//       不要各寫一份條件，不然哪天改了一邊，另一邊會默默不一樣。
function canMarkUrgent(){ return canAssignWork(); }
const isUrgent=(v)=> !!(v && v.urgent);
function toggleUrgent(id){
  if(dbBlocked()) return;
  const v=vid(id)||{};
  if(!canMarkUrgent()){ toast(T("只有主管跟小主管可以標急件","Only managers and team leads can flag a rush job"),true); return; }
  const on=!isUrgent(v);
  dbUpdate("videos", id,
    on ? {urgent:true, urgentAt:nowIso(), urgentBy:currentUser(), updatedAt:nowIso()}
       : {urgent:false, urgentAt:"", urgentBy:"", updatedAt:nowIso()},
    {action: on?"標為急件":"取消急件", target:vidTitle(v)});
}
// 急件的紅色標記。被指派的人跟主管看到的是同一顆，不要各寫一份。
function urgentPill(v){
  if(!isUrgent(v)) return "";
  const who=String(v.urgentBy||"");
  return `<span class="pill" style="font-size:10px;background:var(--redbg);color:var(--red);border:1px solid var(--red);font-weight:800"
    title="${T((who?who+" ":"")+"標為急件"+(v.urgentAt?("："+String(v.urgentAt).slice(5,16).replace("T"," ")):""),
               "Rush job"+(who?" — flagged by "+who:""))}">${T("急件","RUSH")}</span>`;
}
// 主管在指派清單上按的那顆
function urgentBtn(v){
  if(!v || !canMarkUrgent()) return "";
  return isUrgent(v)
    ? `<button type="button" class="btn sec sm" style="flex:none;padding:2px 8px;font-size:11px"
        onclick="event.preventDefault();event.stopPropagation();toggleUrgent('${esc(jsEsc(v.id))}')"
        title="${T("取消急件","Clear the rush flag")}">${T("取消急件","Clear rush")}</button>`
    : `<button type="button" class="btn sm" style="flex:none;padding:2px 8px;font-size:11px"
        onclick="event.preventDefault();event.stopPropagation();toggleUrgent('${esc(jsEsc(v.id))}')"
        title="${T("標成急件：被指派的人畫面上這一列會變紅並排到最前面","Flag as rush: turns red and jumps to the top of their list")}">${T("標急件","Rush")}</button>`;
}
// ── 毛片存量 ──────────────────────────────────────────────────
// 「有腳本沒毛片」的還不能剪，不算存量 —— 這是老闆判斷「要不要去拍片」的依據，
// 把還沒拍的算進去會讓數字虛胖（157 支裡有 128 支其實是只有腳本），警戒線就永遠不會響。
// 跟待認領池（poolAll 用 !vidNotShot）同一個標準。
const LOW_STOCK=20;                       // 低於這個支數，老闆就該去拍片了
// v252（老闆指定）：跟 dashSchedule 的指派清單同一條規矩——海外同事（如 Asmeer）
// 自己原創的英文/泰文源片不算進台灣的毛片存量，不然台灣存量其實很少、
// 卻被海外那邊的片墊高，警戒線響不起來。
function rawStock(){ return (STATE.videos||[]).filter(v=>isSourceVid(v) && v.stage==="待處理" && vidShot(v) && zoneOfVideo(v)==="tw"); }
// 「毛片存量不足」只能有一個定義。以前這支沒有人呼叫，兩個用到它的地方各自
// 把 `< LOW_STOCK` 抄了一遍 —— 門檻哪天要改就會改漏一個。
// 已經算好數量的呼叫端可以直接傳進來，不必再掃一次 STATE.videos。
function rawStockLow(n){ return (n==null?rawStock().length:n) < LOW_STOCK; }
// 剪輯也要看得到存量：沒片可剪是他們先發現的，要讓他們叫得動老闆。
// 只在真的不足時才出現 —— 平常不佔畫面。
// ⚠️ v142 之前這裡擋掉海外，理由是「海外不剪台灣毛片」。那個理由已經不成立 ——
//    現在是同一個毛片池，海外也在剪，沒片可剪他們一樣會被卡住，所以要看得到。
function lowStockCard(){
  const n=rawStock().length; if(!rawStockLow(n)) return "";
  const sentToday=allMsgs().some(m=>m.topic==="shoot" && String(m.createdAt||"").slice(0,10)===today);
  return `<div class="card" style="border-color:var(--red)">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">🎬 ${T("毛片快沒了","Raw footage running out")}</b>
      <span class="pill em">${n}/${LOW_STOCK}</span></div>
    <div style="font-size:13.5px;margin-top:8px;line-height:1.7">${T(
      "待剪的毛片只剩 <b>"+n+"</b> 支（低於 "+LOW_STOCK+" 支）。剪完就沒得剪了，早點讓老闆知道要去拍片。",
      "Only <b>"+n+"</b> clips left to cut (below "+LOW_STOCK+"). Let the boss know it's time to shoot.")}</div>
    <div class="row" style="gap:8px;margin-top:10px;align-items:center;flex-wrap:wrap">
      ${sentToday
        ? `<span class="pill ok">${T("今天已經提醒過了","Already reminded today")}</span>`
        : `<button class="btn sm" onclick="remindBossShoot()">${T("提醒老闆拍片","Remind the boss to shoot")}</button>`}
      <span class="muted" style="font-size:12px">${T("同一天只會送一次，不會轟炸","Only one reminder a day")}</span></div>
  </div>`;
}
// 一鍵提醒老闆：走既有的「找主管說一件事」那條路（老闆在流程中控的「同仁來訊」看得到並回覆）
async function remindBossShoot(){ refreshToday();
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽","Read-only preview"),true); return; }
  const n=rawStock().length;
  if(allMsgs().some(m=>m.topic==="shoot" && String(m.createdAt||"").slice(0,10)===today)){
    toast(T("今天已經有人提醒過了","Someone already reminded today"),true); return; }
  const id=uid("M");
  const txt=T("毛片剩 "+n+" 支（低於 "+LOW_STOCK+" 支），要拍片了。","Only "+n+" clips left (below "+LOW_STOCK+") — time to shoot.");
  try{ await window.DB.set("tasks", id, {id, kind:"msg", topic:"shoot", user:currentUser(), to:"boss", date:today,
        title:txt, reply:"", replyBy:"", replyAt:"", seen:false, createdAt:nowIso()});
    toast(T("已提醒老闆（毛片剩 "+n+" 支）","Boss notified"));
    logA("提醒老闆拍片", "毛片剩 "+n+" 支");
  }catch(e){ toast(T("送出失敗，請稍後再試","Failed to send, try again"),true); }
}
// 影片庫七分段。兩個獨立的軸交叉出來的：
//   拍了沒（毛片連結）→ 剪了沒（已完成）→ 過期沒；每一段再分 有沒有排上片日。
//   ① 未拍・未排程   還沒拍、也還沒排 → 要補排日期的在這裡
//   ② 未拍・已排程   日期卡好了，等拍片
//   ③ 待剪・未排程   拍好了但還沒排 → 要補排日期的在這裡
//   ④ 待剪・已排程   拍好也排好了，等剪輯認領
//   ⑤ 剪完・未排程   剪完了但沒排 → 要補排日期的在這裡
//   ⑥ 新片完成       剪完＋排好＋還沒到日子
//   ⑦ 舊片           剪完＋排好＋日子過了
function vidSegment(v){
  if(vidIsOld(v)) return "old";                                            // ⑦
  if(!isPublished(v)){
    if(vidNotShot(v)) return v.scheduledDate ? "scriptSched" : "scriptNoSched";   // ①②
    return v.scheduledDate ? "rawSched" : "rawNoSched";                    // ③④
  }
  return v.scheduledDate ? "newSched" : "newNoSched";                      // ⑤⑥
}
const VID_SEGS=["scriptNoSched","scriptSched","rawNoSched","rawSched","newNoSched","newSched","old"];
function vidOrderRank(v){ const i=VID_SEGS.indexOf(vidSegment(v)); return i<0?9:i; }
// 同類排序鍵：有排程用預排上片日；沒排程的排在後面、用編號(上傳先後)
function vidSortVal(v){ return v.scheduledDate ? String(v.scheduledDate).slice(0,10) : ("9999-"+String(v.id)); }
// 影片的顯示標籤（去重）：文案類型 + 其他標籤
// 新/舊片不放進來 → 由上方分頁代表，避免與標籤重覆
function videoTagsOf(v){
  const base=Array.isArray(v.tags)&&v.tags.length?v.tags.slice():(v.subTag?[String(v.subTag)]:[]);
  let t=base.map(x=>renameTag(x)).filter(s=>s && s!=="新片" && s!=="舊片");
  return [...new Set(t)];
}
// 天數差（b - a，以日為單位）
function daysBetween(a,b){ const d1=new Date(String(a).slice(0,10)+"T00:00:00"), d2=new Date(String(b).slice(0,10)+"T00:00:00");
  if(isNaN(d1)||isNaN(d2)) return 0; return Math.round((d2-d1)/86400000); }
// 上班計畫的天數標記：今天拉的＝新，昨天＝2，前天＝3…
function claimDayBadge(v){ const c=String(v.claimedAt||"").slice(0,10); if(!c) return "新"; const d=daysBetween(c,today); return d<=0?"新":String(d+1); }
// 剪輯耗時（天）：認領→完成，當天完成＝「-」，跨 2 天＝2，3 天＝3…（KPI 用）
function editDays(v){ const c=String(v.claimedAt||"").slice(0,10), f=String(v.finishedAt||"").slice(0,10); if(!c||!f) return null; return daysBetween(c,f)+1; }
function editDaysLabel(v){ const d=editDays(v); if(d==null) return ""; return d<=1?"-":String(d); }
// 審片卡：一創與蝦皮/馬來/英/泰二創視窗共用
// v242（老闆指定）：「讓 HR 也可以幫他審」（陳鋒的片）——HR 的權限表裡本來就
// 已經勾了「lead」（看板主管版，含「待你審片」那份清單），但清單只是列出來、
// 點進去沒有「通過／退回」這兩顆鍵可按，因為這裡原本寫死只認 boss／manager
// 職位，沒有看 lead 這個權限。改成「職位是 boss/manager，或是有 lead 權限」
// 都算——跟 seesLeadBoard() 用同一條權限，誰看得到那份待審清單、誰就按得動，
// 不然清單列出來卻按不下去，等於沒給。用 || 加一條、不是整個換掉：
// 原本寫死 boss／manager 那條照舊留著，不會動到 Regina／管理員現有的使用方式。
// v243（老闆指定）：「巧芸可以按所有剪輯的影片審核」——她是一般員工，給她
// lead 等於連備片存量、指派毛片那些不相干的東西一起給了，所以另外開一個只管
// 審片的 review 權限（見 PERMS.review），不跟 lead 綁在一起。
// 標題原本寫死「審片（Regina／管理員）」——現在會審片的人不只這兩種身分，
// 繼續寫死這兩個名字反而誤導（巧芸會看到一塊寫著別人名字的卡），照 v208
// 的規矩把標題改回不點名的「審片」，畫面跟誰在看都對得上。
// v247：抽出來給下面的「陳鋒待審」臨時卡共用——誰看得到審片視窗裡的通過／退回，
// 誰就看得到那張快速審核卡，同一條權限來源，不要各寫一份各自過期。
function canSeeReviewButtons(){
  return ["boss","manager"].includes(currentRole()) || hasPerm("lead") || hasPerm("review");
}
function reviewCardHTML(v){
  if(!v||!v.id||!canSeeReviewButtons()) return "";
  return `<div class="card" style="background:var(--panel2)"><b>審片</b>
      <div class="row" style="gap:8px;margin-top:6px;align-items:center;flex-wrap:wrap">
        <button class="btn sm" type="button" onclick="reviewVid('${v.id}','通過')">通過</button>
        <button class="btn sm danger" type="button" onclick="reviewVid('${v.id}','退回')">× 退回</button>
        <span class="muted">目前：${v.reviewStatus?(esc(v.reviewStatus)+(v.reviewNote?'（'+esc(v.reviewNote)+'）':'')):'未審'}</span>
      </div></div>`;
}
// ===================================================================
// v247（老闆指定・臨時功能，到期自動消失，到時可以直接刪掉這一段）：
// 「幫巧芸做一個頁面，把陳鋒所有需要審查審核的影片列出來，讓他可以快速按下審核
// 確認，還要確定他按得下去，因為有的他無法按」——某個剪輯的片積了一批待審，
// 審片的人一支一支開進影片視窗點「審片」太慢，直接在清單上列出來、按鈕按下去
// 就是 reviewVid()，跟審片視窗叫的是同一支函式，不是另外寫一套（兩套「審核」
// 邏輯遲早分岔，v242／v244 都是這種分岔的教訓）。
// ⚠️ 要審誰的片、到哪天——**不寫死在這裡**。v185 釘死了一條規矩：旗標／對象
// 是可以在設定裡設的，不是把名字寫死在程式邏輯裡（那條本來就是在管陳鋒）。
// 所以對象跟到期日都放 settings.reviewSpotlight（{who, until}），這裡只負責
// 讀；沒設就什麼都不顯示，跟這段程式碼完全沒掛進去一樣——到期不用等人回來改
// 程式，設定清掉或日期一過，卡片自動消失。
function reviewSpotlight(){ return (STATE&&STATE.settings&&STATE.settings.reviewSpotlight)||null; }
function reviewSpotlightVids(){
  const sp=reviewSpotlight(); if(!sp||!sp.who) return [];
  return (STATE.videos||[]).filter(v=>!v.deleted && needsReview(v) && (v.editor||v.claimedBy)===sp.who);
}
function canSeeReviewSpotlight(){
  const sp=reviewSpotlight();
  return !!(sp && sp.who && sp.until && todayTW()<=String(sp.until).slice(0,10) && canSeeReviewButtons());
}
function reviewSpotlightCard(){
  if(!canSeeReviewSpotlight()) return "";
  const sp=reviewSpotlight();
  const list=reviewSpotlightVids();
  if(!list.length) return "";
  const rows=list.map(v=>`<div class="row" style="justify-content:space-between;align-items:center;gap:8px;padding:6px 2px;border-bottom:1px solid var(--panel2)">
      <span style="flex:1;min-width:0">${esc(vidTitle(v))}</span>
      <button class="btn sm" type="button" onclick="reviewVid('${v.id}','通過')">通過</button>
      <button class="btn sm danger" type="button" onclick="reviewVid('${v.id}','退回')">× 退回</button>
    </div>`).join("");
  return `<div class="card" style="border-color:var(--gold)">
    <b style="font-size:16px">🎬 ${esc(sp.who)}待審影片</b>
    <div class="muted" style="font-size:12px;margin-top:4px">共 ${list.length} 支，直接按通過／退回，不用點進去</div>
    <div style="margin-top:8px">${rows}</div>
  </div>`;
}
// 已審過通知「知道了」：連結都補齊後，剪輯自己收起（reviewAck）；在那之前會一直亮在審片進度卡
function ackReviewedVid(id){ write("PUT",`/api/videos/${id}`,{video:{reviewAck:true}},T("已收起","Got it")).then(ok=>{ if(ok) render(); }); }
// 剪輯自己按「已審過」：Regina 口頭審過後，剪輯在等審清單按這顆 → 進下一步（上傳雲端＋補連結）
//
// v184（老闆指定）曾經改成「只有 Regina／管理員按得動」：理由是自己按等於自己
// 給自己打分數（v184 起產出統計以「審過」為準）。
//
// 2026-09-11 老闆決定改回來：「我前幾天好像把審核完畢的按鈕，只留給 Regina 可以按
// 其他人的按鈕被取消掉，先幫我復原回去給每一位剪輯，先讓他們可以自己按『已審核』」。
// 實際跑起來變成 Regina 一個人要幫全部人按，片子卡在待審清單上不會動；而且 Regina
// 本來就是「口頭說 OK」，這顆鍵的意思一直是「她說可以了，我往下走」，不是審核本身。
// 真正的審核（通過／退回附原因）在影片庫的審片視窗（reviewVid），那個沒有動。
//
// 唯一還擋著的是 VIEW_AS：管理員用「員工視角」預覽別人的畫面時一律唯讀，
// 不可以代替員工按下去（跟全站其他寫入的規矩一致）。
function canReview(){ return !VIEW_AS; }
function editorMarkReviewed(id){ const v=vid(id)||{};
  if(!canReview()){ toast(T("員工視角為唯讀預覽，離開後才能操作","Read-only preview — leave it first"),true); return; }
  if(!confirm(T(`Regina 已經審過「${vidTitle(v)}」了嗎？\n按下後進入下一步：上傳雲端＋補連結。`,
    `Has Regina approved "${vidTitle(v)}"?\nNext step: upload to the cloud & add the links.`))) return;
  write("PUT",`/api/videos/${id}`,{video:{reviewStatus:"通過",reviewedBy:currentUser(),reviewedAt:nowIso()}},
    T("已標記審過 → 快上傳雲端＋補連結","Marked as approved — now upload & add the links")).then(ok=>{ if(ok) render(); });
}
// 老闆娘選擇性審核（不擋上架）：通過／退回(附原因)；退回會在剪輯的今日工作出現
// 同一個視窗裡改過的欄位先存，不然按下「通過」視窗一關就沒了
function reviewVid(id, status){ afterFlush(()=>reviewVidGo(id, status)); }
function reviewVidGo(id, status){
  let note="";
  if(status==="退回"){ note=prompt("退回原因（給剪輯修正）："); if(note===null) return; if(!note.trim()){ toast("請填退回原因",true); return; } }
  const v=vid(id)||{};
  dbUpdate("videos", id, {reviewStatus:status, reviewNote:note.trim(), reviewedBy:currentUser(), reviewedAt:nowIso(), updatedAt:nowIso()},
    {action:"審片"+status, target:vidTitle(v)+(note.trim()?("・"+note.trim()):"")})
    .then(ok=>{ if(ok){ toast(status==="通過"?"已通過 ":"已退回，剪輯會收到 "); closeModal(); } });
}
let VID_VIEW="raw";        // 影片庫分頁（四類，見 VID_GROUPS）
let VID_UNSCHED=false;     // 只看還沒排日期的（矩陣的第二軸抽成開關）
// 影片庫的瀏覽方式：list＝原本的清單、grid＝封面圖平鋪。
// 記在這台裝置上（每個人習慣不同，也不值得為了它多寫一次資料庫）。
let VID_MODE=(typeof localStorage!=="undefined" && localStorage.getItem("ecdr_vidmode")==="grid")?"grid":"list";
let VID_TAGS=new Set();   // 標籤篩選（可複選）
let VID_Q="";   // 搜尋字存全域：資料同步重繪時還原，打到一半不會被清掉
// 一創語言（原本影片的語言）：影片庫用上面的「原本語言」下拉切換
const ORIG_LANGS=[["","中文"],["th","泰文"],["en","英文"],["my","馬來西亞"]];
const ORIG_LANG_KEYS=ORIG_LANGS.map(x=>x[0]);
let VID_LANG="";   // 影片庫目前檢視的一創語言（""＝中文）
function origLangOf(v){ const l=String((v&&v.origLang)||""); return ORIG_LANG_KEYS.includes(l)?l:""; }
// v122：清單每一列不再掛語言徽章。上面的「原本語言」下拉一次只顯示一種語言，
// 選中文就整頁中文、選馬來西亞就整頁馬來 —— 每列再標一次是在重複下拉已經說過的話。
// 語言只在單支影片的詳細視窗裡標示（那裡才是在看「這一支」而不是一整份清單）。
// 一創語言的顯示名（依介面語言）："" 中文/Chinese、th 泰文/Thai…
function origLangLabel(l){ const i=ORIG_LANGS.findIndex(x=>x[0]===l);
  return T((ORIG_LANGS[i]||[])[1]||"中文", ["Chinese","Thai","English","Malaysia"][i<0?0:i]); }
// 海外視角：中文標題下加一行小字英文（資料庫已翻好的 nameEn）；中文同仁不顯示
function enSubLine(v){ if(currentRole()!=="intl"||!v||v.locale) return "";
  const en=stripHash(v.nameEn||""); if(!en) return "";
  return `<div class="vt-en">${esc(en)}</div>`; }
// 待剪池的「退回資料庫」：只有從資料庫拉出來的二創版本殼可退（台灣毛片不適用）；purge 殼、絕不動源片
function poolDiscardBtn(v){ if(!v||v.stage!=="待處理") return "";
  const tip=T("退回資料庫（不會刪除任何影片，源片可重選）","Return to the library — nothing is deleted; the source can be picked again");
  if(v.channel&&CHANNELS[v.channel]) return `<button class="btn sec sm" onclick="chDiscard('${v.channel}','${v.id}')" title="${tip}">✕ ${T("退回","Remove")}</button>`;
  if(v.locale) return `<button class="btn sec sm" onclick="intlDiscard('${v.id}')" title="${tip}">✕ ${T("退回","Remove")}</button>`;
  return ""; }
// 一列 = 一支影片
function vidOpenFn(v){
  return (v.channel&&CHANNELS[v.channel]) ? `openChModal('${v.channel}','${v.id}')`
       : v.locale ? `openIntlModal('${v.id}')`
       : `editVideo('${v.id}')`;
}
// 「毛片已上傳 ✔」／「↩ 還沒上傳」。清單與圖片檢視共用一顆，不要各寫一份。
// ⚠️ 整列／整張卡本身是可以點開編輯視窗的，所以這顆一定要 stopPropagation，
//    不然按下去會連編輯視窗一起彈出來。
function shotBtn(v){
  if(!v || isVersion(v)) return "";
  if(vidNotShot(v))
    return `<button class="btn sm" style="padding:2px 9px;font-size:11px;white-space:nowrap"
      onclick="event.stopPropagation();markShot('${esc(jsEsc(v.id))}')"
      title="${T("毛片已經上傳到資料夾了？按一下，這支就會進到待剪清單","Footage uploaded to the folder? Tap to move it to the editing queue")}">${T("毛片已上傳 ✔","Footage uploaded ✔")}</button>`;
  // 只有「用按鈕標過」的才給收回鍵 —— 有毛片連結或已經有人在剪的不需要，
  // 那些本來就不是靠這顆鈕進來的。
  if(String(v.shotAt||"").trim())
    return `<button class="btn sec sm" style="padding:2px 9px;font-size:11px;white-space:nowrap"
      onclick="event.stopPropagation();unmarkShot('${esc(jsEsc(v.id))}')"
      title="${T((v.shotBy?v.shotBy+" ":"")+"標記過毛片已上傳。按錯的話按這裡收回。", "Marked as uploaded"+(v.shotBy?" by "+v.shotBy:"")+". Tap to undo.")}">↩ ${T("還沒上傳","Not uploaded")}</button>`;
  return "";
}
function vidTableRow(v){
  const stageCol={"待處理":"var(--muted)","剪輯中":"var(--accent)","待審核":"var(--amber)","已完成":"var(--green)","已上片":"var(--green)"}[dispStage(v)]||"var(--muted)";
  const tags=videoTagsOf(v);
  const tagHTML=tags.length?tags.map(t=>`<span class="tag" style="font-size:11px">${esc(dataLabel(t))}</span>`).join(" "):'<span class="muted" style="font-size:12px">—</span>';
  const prod=(v.productUrl||"").trim();
  const prodCount=(Array.isArray(v.products)?v.products.filter(p=>p&&p.name):[]).length;
  const prodHTML=prod?`<a href="${esc(prod)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${T("商品頁","Product")}${prodCount?paren(prodCount):""}</a>`
    :(prodCount?`<span class="muted" style="font-size:12px">${T(prodCount+" 項",prodCount+" items")}</span>`:'<span class="muted" style="font-size:12px">—</span>');
  // v258（老闆說明）：「沒審過的片，是泓儒會去追蹤、丟上來給我們審——主要是他
  // 在分辨哪些快要上片了可是還沒審」。光是「未審核」還不夠分輕重緩急，加上
  // calWarnPill（月排程表本來就有的「還沒審」／「過期還沒審」，快到上片日才會
  // 冒出來、過期還會變紅），影片庫也看得到哪些是急件，不用切去月排程才看得到。
  const rev=reviewStatusPill(v, {noExpiry:true})+calWarnPill(v);
  const sch=v.scheduledDate?String(v.scheduledDate).slice(0,10):"";
  // 手機版的影片庫只留片名那一格，其他欄位一律收起來（見 index.html 的
  // `table.vtable.responsive td:not(.cv-name){display:none}`）—— 那條規則寫在
  // 「狀態欄只有一顆灰色階段標籤」的年代，很合理。但現在狀態欄裡可能有一顆
  // **要人按的按鈕**，被收起來就等於手機上根本按不到（老闆就是這樣回報找不到的）。
  // 所以有按鈕的時候掛上 has-act，讓 CSS 把這一格留下來。
  // ⚠️ 只有「有東西可按」才掛 —— 沒按鈕的列照舊收起來，不然手機卡片會被灰標籤灌爆。
  // 狀態欄裡可能有兩顆鈕（毛片已上傳／標急件）—— 手機要留住這一格，只要其中一顆在就掛
  const sb=shotBtn(v);
  const ub=urgentBtn(v);
  // 標示：在地化版本標自身語言（EN）；源片的管理指標「翻了幾種語言 🌐N、重播 ↻M」
  // 只給管理員／經理人看 — 剪輯不需要這些資訊，隱藏讓畫面更乾淨
  const isAdminView=["boss","manager"].includes(currentRole());
  const langBadge = v.locale
    ? `<span class="pill" style="font-size:10px;background:var(--accent);color:#fff">${localeShort(v.locale)}</span>`
    : (v.channel&&CHANNELS[v.channel])
      ? `<span class="pill" style="font-size:10px;background:var(--accent);color:#fff">${esc(T(CHANNELS[v.channel].label, CHANNELS[v.channel].labelEn))}</span>`
      : (!isAdminView ? "" : (function(){ const nLang=localizedVersionsOfSrc(v.id).length, nUse=+v.totalUsed||0; let o="";
          if(nLang) o+=`<span class="pill" style="font-size:10px;background:transparent;border:1px solid var(--accent);color:var(--accent)" title="已翻譯 ${nLang} 種語言">🌐 ${nLang}</span>`;
          Object.keys(CHANNELS).forEach(ch=>{ const n=chVersionsOfSrc(ch,v.id).length;
            if(n) o+=` <span class="pill" style="font-size:10px;background:transparent;border:1px solid var(--accent);color:var(--accent)" title="已建立 ${n} 個${CHANNELS[ch].verName}">${CHANNELS[ch].srcBadge} ${n}</span>`; });
          if(nUse) o+=` <span class="pill" style="font-size:10px;background:transparent;border:1px solid var(--line);color:var(--muted)" title="重播 ${nUse} 次">↻ ${nUse}</span>`;
          return o; })());
  // 手機版精簡：沒有內容的欄位標 na（手機隱藏、桌機照舊顯示 —）
  // 二創殼開它自己的視窗（蝦皮／馬來走 openChModal、英／泰走 openIntlModal），
  // 源片才走主編輯視窗 —— 其他清單本來就是這個三元式，影片庫以前漏掉了。
  return `<tr onclick="${vidOpenFn(v)}" style="cursor:pointer">
    <td data-label="${T("影片","Video")}" class="cv-name"><span class="vt-line">
      ${coverThumbHTML(v)}<span class="vt-code" title="${T("影片編號","Video code")}">${esc(vidCode(v))}</span>
      <span class="vt-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(vidNameZoned(v))}</span>${missingPill(v, vidImplied())}${langBadge}</span>${enSubLine(v)}</td>
    <td data-label="${T("標籤","Tags")}"${tags.length?'':' class="na"'}>${tagHTML}</td>
    <td data-label="${VID_VIEW==="old"?T("上片日期","Aired"):T("預排上片","Scheduled")}"${sch?'':' class="na"'} style="white-space:nowrap">${sch||'<span class="muted">—</span>'}</td>
    <td data-label="${T("商品","Products")}"${(prod||prodCount)?'':' class="na"'}>${prodHTML}</td>
    <td data-label="${T("剪輯","Editor")}"${(v.editor||v.claimedBy)?'':' class="na"'}>${esc(v.editor||v.claimedBy||"")||'<span class="muted">—</span>'}</td>
    <td data-label="${T("狀態","Status")}"${(sb||ub)?' class="has-act"':''}><span class="ststack">
      <span class="pill" style="font-size:11px;background:transparent;border:1px solid ${stageCol};color:${stageCol}">${esc(stageLabel(v.stage))}</span>
      ${rev}${urgentPill(v)}${sb}${ub}</span></td>
  </tr>`;
}
// 版本殼的「原本語言」跟著它的源片走（殼自己沒有 origLang）
// 影片庫上面那個語言下拉要看哪一個語言。
//
// 二創殼自己有 locale（英文版／泰文版），要用它自己的 —— 不能跟著源片走。
// 一支從中文源片做出來的英文版，源片的原本語言是「中文」，跟著源片走的話它在
// 海外那一頁會被語言下拉直接濾掉，整頁變空（v146 兩頁共用同一份清單之後才會踩到）。
// 台灣那一頁的蝦皮／馬來殼沒有 locale，照舊跟著源片＝中文，行為沒變。
function effOrigLang(v){ return String((v&&v.locale)||"") || origLangOf(anchorOf(v)); }
// 台灣影片庫的母體：中文源片 ＋ 蝦皮版 ＋ 馬來版（同一區的都列在一起）
function vidAllOfLang(){
  const zone=curZone();   // 台灣／海外分頁＝篩選器（v146 兩邊同一套畫面）
  return (STATE.videos||[]).filter(v=>zoneOfVideo(v)===zone && effOrigLang(v)===VID_LANG);
}
// 搜尋範圍含版本自己的欄位，也含源片的片名與編號 ——
// 這樣打源片的中文片名，找得到它底下的蝦皮版。
// ── 一支影片「搜得到的字」 ──────────────────────────────────────
// 影片庫與待認領池共用同一份欄位清單 —— 各寫一份的話，之後加欄位一定會有一邊漏掉
// （這兩處本來就已經漂開了：一邊搜得到文案、另一邊搜得到標籤）。
// 網址也要搜得到：老闆手上常常只有一條雲端連結，要反查「這是哪一支」。
function vidSearchText(v){
  if(!v) return "";
  const a=anchorOf(v);
  return [v.name, v.rawName, v.finalTitle, v.nameEn, v.videoCopy, v.code, v.editor, v.claimedBy,
          v.source, v.channel, v.locale, v.account,
          v.driveFolder,        // 儲存資料夾網址
          v.rawLink,            // 舊資料的毛片連結（v145 之後併進 driveFolder，舊的還在）
          v.refLink,            // 參考來源網址
          v.productUrl,         // 商品連結
          v.note,               // 備註
          Array.isArray(v.tags)?v.tags.join(" "):"",
          Array.isArray(v.products)?v.products.map(p=>p&&p.name).join(" "):"",
          a.name, a.code]
    .map(x=>String(x||"")).join("  ").toLowerCase();
}
function vidMatchQ(v){
  const q=String(VID_Q||'').trim(); if(!q) return true;
  return qMatch(vidSearchText(v), q);
}
function vidVisibleList(){
  let list=vidAllOfLang().filter(v=> vidGroupOf(v)===VID_VIEW).filter(vidMatchQ).filter(vidMatchSched);
  // 標籤看源片的 —— 版本殼自己的 tags 是空的，不這樣做一開標籤篩選版本就全不見
  if(VID_TAGS.size) list=list.filter(v=>videoTagsOf(anchorOf(v)).some(t=>VID_TAGS.has(t)));
  // 排序以源片為主鍵，版本殼緊跟在自己的源片後面（蝦皮在前、馬來在後）。
  // 源片與它的版本落在不同分頁時，版本會在自己那一頁單獨出現，但位置仍照源片算。
  const ORD=["shopee","ms"];
  list.sort((a,b)=>{ const A=anchorOf(a), B=anchorOf(b);
    return vidOrderRank(A)-vidOrderRank(B)
        || vidSortVal(A).localeCompare(vidSortVal(B))
        || String(A.id).localeCompare(String(B.id))
        || (isSourceVid(a)?0:1)-(isSourceVid(b)?0:1)
        || ORD.indexOf(a.channel)-ORD.indexOf(b.channel)
        || String(a.id).localeCompare(String(b.id)); });
  return list;
}
// 圖片模式：一支一張封面卡
function vidCardHTML(v){
  const sch=v.scheduledDate?String(v.scheduledDate).slice(0,10):"";
  const stageCol={"待處理":"var(--muted)","剪輯中":"var(--accent)","待審核":"var(--amber)","已完成":"var(--green)","已上片":"var(--green)"}[dispStage(v)]||"var(--muted)";
  return `<div class="vcard" onclick="${vidOpenFn(v)}" title="${esc(vidTitle(v))}">
    <div class="vcard-img">${coverThumbHTML(v,"vcard-th")}</div>
    <div class="vcard-b">
      <div class="vcard-t">${esc(vidNameZoned(v))}${missingPill(v, vidImplied())}</div>
      <div class="vcard-m">
        <span class="pill" style="font-size:10px;background:transparent;border:1px solid ${stageCol};color:${stageCol}">${esc(stageLabel(v.stage))}</span>
        ${reviewStatusPill(v, {noExpiry:true})}${calWarnPill(v)}
        ${sch?`<span class="muted" style="font-size:11px">${esc(sch)}</span>`:''}
        <span class="vt-code" title="${T("影片編號","Video code")}">${esc(vidCode(v))}</span>
        ${shotBtn(v)}
      </div>
    </div></div>`;
}
function vidRowsHTML(){
  const list=vidVisibleList();
  if(!list.length) return `<div class="emptyState"><span class="es-mk">✦</span>${T("沒有符合的影片","No matching videos")}</div>`;
  const total=`<p class="muted" style="margin-top:8px;font-size:12px">${T("共","Total")} ${list.length} ${T("支","videos")}</p>`;
  if(VID_MODE==="grid") return `<div class="vgrid">${list.map(vidCardHTML).join("")}</div>${total}`;
  return `<div class="${list.length>8?'vidscroll':''}"><table class="vtable responsive">
    <colgroup><col class="c-vid"><col class="c-tag"><col class="c-sch"><col class="c-prod"><col class="c-ed"><col class="c-st"></colgroup>
    <thead><tr><th>${T("影片","Video")}</th><th>${T("標籤","Tags")}</th><th>${VID_VIEW==="old"?T("上片日期","Aired"):T("預排上片","Scheduled")}</th><th>${T("商品","Products")}</th><th>${T("剪輯師","Editor")}</th><th>${T("狀態","Status")}</th></tr></thead>
    <tbody>${list.map(vidTableRow).join("")}</tbody></table></div>${total}`;
}
function vidSetMode(m){
  VID_MODE=(m==="grid")?"grid":"list";
  try{ localStorage.setItem("ecdr_vidmode", VID_MODE); }catch(e){}
  render();
}
// 分頁只留四個。內部仍然是七段（見 vidSegment），但「排了沒」這一軸抽成一個開關 ——
// 攤平成七顆等於逼使用者用眼睛做二維查表，而且要看完所有沒排日期的片得點三個分頁。
// 開關打開＝一次看完全部還沒排的，補排日期不用跳頁。
const VID_GROUPS=[
  ["script","未拍","Not shot", ["scriptNoSched","scriptSched"]],
  ["raw",   "待剪","To edit",  ["rawNoSched","rawSched"]],
  ["done",  "剪完","Done",     ["newNoSched","newSched"]],
  ["old",   "舊片","Old",      ["old"]],
];
function vidGroupOf(v){ const s=vidSegment(v);
  const g=VID_GROUPS.find(x=>x[3].includes(s)); return g?g[0]:"raw"; }
// 「只看還沒排日期的」：舊片本來就一定有排程日，開關打開時那一頁自然是 0
function vidMatchSched(v){ return !VID_UNSCHED || !v.scheduledDate; }
// 分頁數字跟著搜尋與開關一起變 —— 打「農曆七月」就看得出它落在哪一個分頁
function vidSegCounts(){
  const c={}; VID_GROUPS.forEach(g=>c[g[0]]=0);
  vidAllOfLang().filter(vidMatchQ).filter(vidMatchSched).forEach(v=>{ const g=vidGroupOf(v); if(c[g]!=null) c[g]++; });
  return c;
}
function vidTabsHTML(){
  const c=vidSegCounts();
  return VID_GROUPS.map(([k,zh,en])=>
    `<button class="vtab ${VID_VIEW===k?'on':''}" onclick="vidSetView('${k}')"><span>${T(zh,en)}</span> <span class="vtab-n">${c[k]}</span></button>`
  ).join("");
}
// 標籤鈕：只列出「這個分頁、這次搜尋結果裡實際有的標籤」並標數量 → 按了一定對得上影片
function vidTagBtnsHTML(){
  const viewList=vidAllOfLang().filter(vidMatchQ).filter(vidMatchSched).filter(v=>vidGroupOf(v)===VID_VIEW);
  // 標籤看源片的（版本殼自己沒有標籤）
  const tagCount={}; viewList.forEach(v=>videoTagsOf(anchorOf(v)).forEach(t=>{ tagCount[t]=(tagCount[t]||0)+1; }));
  const order=videoTags();
  const present=Object.keys(tagCount).sort((a,b)=>{ const ia=order.indexOf(a),ib=order.indexOf(b); return (ia<0?99:ia)-(ib<0?99:ib) || a.localeCompare(b); });
  return present.length
    ? present.map(t=>`<button class="btn sm ${VID_TAGS.has(t)?'':'sec'}" onclick="vidTagToggle('${esc(jsEsc(t))}',this)">${esc(dataLabel(t))} <span style="opacity:.7">${tagCount[t]}</span></button>`).join("")
      +`<a href="javascript:void(0)" onclick="VID_TAGS.clear();render()" class="muted" style="font-size:12px;margin-left:4px">${T("清除篩選","Clear")}</a>`
    : `<span class="muted" style="font-size:12px">${T("此分頁的影片尚未加標籤","No tags on this tab yet")}</span>`;
}
// 邊打邊篩：只換清單、分段數字、標籤數字三塊，不整頁重繪（游標留在搜尋框）
function vidFilter(){
  const l=document.getElementById('vid_list'); if(!l){ render(); return; }
  l.innerHTML=vidRowsHTML();
  const t=document.getElementById('vid_tabs'); if(t) t.innerHTML=vidTabsHTML();
  const g=document.getElementById('vid_tags'); if(g) g.innerHTML=vidTagBtnsHTML();
}
function vidTagToggle(t, el){ if(VID_TAGS.has(t)){ VID_TAGS.delete(t); el.classList.add('sec'); } else { VID_TAGS.add(t); el.classList.remove('sec'); } vidFilter(); }
function vidSetView(view){ VID_VIEW=view; VID_TAGS.clear(); render(); }
// 開關只換清單與數字，不整頁重繪（跟搜尋同一條路）
function vidSetUnsched(on){ VID_UNSCHED=!!on; vidFilter(); }
function vidSetLang(lang){ VID_LANG=ORIG_LANG_KEYS.includes(lang)?lang:""; VID_TAGS.clear(); render(); }
// 影片庫分兩套：台灣的是完整管線（七段／四分頁），海外的是單純的來源清單。
// 同時看得到兩區的人（管理員／經理人／人資）上面多一排區切換。
function viewVideos(){ return viewVideosLib(); }

// ===================================================================
// 影片庫大流（v137）
// 影片庫A 走的是「寫腳本→排日期→拍毛片→剪→審→上片」那一整條線。
// 大流不是 —— 它放的是**已經做完的成品**（以前沒進過系統的舊片），直接建檔就好。
// 所以這裡只有四個欄位：檔名、封面、存檔連結、文案。沒有毛片、沒有認領、沒有審片。
// ===================================================================
let DF_Q="";
// 存檔連結顯示成一顆短連結，不要把整條網址攤在清單上（一條 Google Drive 網址
// 有 80 幾個字，三支片就把整列擠爆了）
function dfDriveLink(v, label){
  const u=String((v&&v.driveFolder)||"").trim();
  if(!u) return '<span class="muted">—</span>';
  return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="${esc(u)}">${esc(label||"存檔")}</a>`;
}
function dfRemakes(v){ return Array.isArray(v&&v.remakes)?v.remakes:[]; }
// ── 版本編號：原片＝1，第 n 次二創＝n+1 ───────────────────────────
// 二創沿用原片的名字，所以月排程上兩支長得一模一樣。加一個數字才分得出
// 「這天出的是原片，那天出的是重剪過的第 2 版」。1 不標（那是原片，標了只是雜訊）。
function dfVerOf(slot){ const n=+((slot&&slot.ver)||1); return (n>=1&&n<=99)?n:1; }
function dfVerPill(slot){
  const n=dfVerOf(slot); if(n<2) return "";
  return ` <span class="tag verpill" title="${T("這是重剪過的第 "+n+" 版（二創）","Re-cut version "+n)}">${n}</span>`;
}
// 這支片可以排的版本：原片 ＋ 已經做過的每一次二創
function dfVerOptions(v){
  const out=[[1, T("原片","Original")]];
  dfRemakes(v).forEach((r,i)=>out.push([i+2, T("第 "+(i+2)+" 版（二創・"+(r.by||"")+"）","Version "+(i+2))]));
  return out;
}
// 大流清單：新的排前面
function dfList(){
  const q=String(DF_Q||"").trim().toLowerCase();
  let list=dfVideos().filter(v=>!isVersion(v));
  if(q) list=list.filter(v=>qMatch([v.name,v.rawName,v.finalTitle,v.code,v.videoCopy].join("  "), q));
  return list.slice().sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
}
function dfSetQ(s){ DF_Q=s; const el=document.getElementById("df_rows"); if(el) el.innerHTML=dfRowsHTML(); }
function dfRowsHTML(){
  const list=dfList();
  if(!list.length) return `<p class="muted" style="margin:10px 0 0">${DF_Q?"沒有符合的影片。":"還沒有影片 —— 按上面的「＋ 直接加一支」開始。"}</p>`;
  return list.map(v=>{
    const rm=dfRemakes(v);
    // 二創沿用原片的名字與資料夾，所以清單上永遠只有一列；做過幾次寫在名字旁邊
    const rmPill=rm.length?`<span class="pill wa" title="${esc(rm.map(r=>`${r.by}・${String(r.at||"").slice(0,10)}`).join("\n"))}">${T("二創","Remake")} ×${rm.length}</span>`:"";
    const sch=String(v.scheduledDate||"").slice(0,10);
    const schPill=sch?`<span class="pill ok">${esc(sch.slice(5))} ${T("已排","scheduled")}</span>`:`<span class="muted" style="font-size:12px">${T("還沒排","not scheduled")}</span>`;
    return `<div class="row" style="gap:10px;align-items:center;padding:9px 2px;border-bottom:1px solid var(--line);flex-wrap:wrap">
      ${coverThumbHTML(v,"vthumb")}
      <div style="flex:1;min-width:140px">
        <div style="font-weight:600">${esc(zhTW(v.name||v.rawName||""))}</div>
        <div class="muted" style="font-size:12px;margin-top:2px">${dfDriveLink(v)}${rmPill?" · ":""}${rmPill} · ${schPill}</div>
      </div>
      <button class="btn sec sm" onclick="dfEdit('${v.id}')">${T("編輯","Edit")}</button>
      ${seesDF()?`<button class="btn sm" onclick="dfRemake('${v.id}')">${T("做二創","Remake")}</button>`:""}
    </div>`;
  }).join("");
}
function viewVideosDF(){
  if(!seesDF()) return `<h2>大流量影片</h2><div class="card"><p class="muted">這個分頁沒有開放給你的職位。</p></div>`;
  const list=dfList(), n=dfVideos().filter(v=>!isVersion(v)).length;
  const nRemake=dfVideos().reduce((a,v)=>a+dfRemakes(v).length,0);
  const nSched=dfVideos().filter(v=>String(v.scheduledDate||"").slice(0,10)>=today).length;
  return `<h2>大流量影片</h2>
  <div class="card">
    <div class="muted" style="font-size:13px;line-height:1.7">
      這裡放<b>已經做完的成品</b>（以前沒進過系統的舊片），直接建檔就好，不用經過拍毛片跟剪片。<br>
      所以大流的片<b>不會</b>算進毛片庫存、待認領、審片、未拍那些生產面的數字 —— 但它<b>會</b>排進月排程，也算進當天的出片數。
    </div>
    <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center">
      <span class="pill">${n} 支</span>
      <span class="pill ${nSched?'ok':''}">${nSched} 支已排程</span>
      <span class="pill ${nRemake?'wa':''}">二創 ${nRemake} 次</span>
      <span class="spacer" style="flex:1"></span>
      <button class="btn sm" onclick="dfAdd()">${PLUS()} 直接加一支</button>
    </div>
    <div class="row" style="gap:8px;margin-top:10px">
      <input id="df_q" placeholder="搜尋檔名／文案" value="${esc(DF_Q)}" oninput="dfSetQ(this.value)" style="flex:1;min-width:150px">
    </div>
    <div id="df_rows" class="keepscroll" style="margin-top:6px${list.length>12?';max-height:560px;overflow-y:auto':''}">${dfRowsHTML()}</div>
  </div>`;
}
// ── 直接加一支（檔名／封面／存檔連結／文案）──────────────────────
// 封面要上傳到 Firebase Storage、檔名用影片 id，所以新增的時候還沒有 id 可以掛。
// 那一格只在「編輯」時出現（先建檔、再補封面），跟影片庫A 的編輯視窗用同一個元件。
function dfFormHTML(v, id){
  v=v||{};
  return `
    ${id?coverSlotHTML(v, id):""}
    <label>檔名 · 必填</label>
    <input id="df_name" value="${esc(zhTW(v.name||v.rawName||""))}" placeholder="這支影片的名字" onkeydown="if(enterKey(event))document.getElementById('modalConfirm').click()">
    <label style="margin-top:10px">存檔連結（雲端資料夾或檔案）</label>
    <input id="df_drive" value="${esc(v.driveFolder||"")}" placeholder="https://drive.google.com/...">
    <div class="muted" style="font-size:12px;margin-top:4px">貼整條網址就好，清單上只會顯示成一顆「存檔」的連結。</div>
    ${/* v197：大流的片一樣會排上片，一樣需要那條「發在哪一則」的網址。
          ⚠️ 這一格要先存在，vidMissing 才可以對大流亮「缺上片連結」——
             先亮燈再補格子＝指著一個沒地方填的欄位叫人去填（v136 的教訓）。 */''}
    <label style="margin-top:10px">上片連結（發在平台上的那一則）</label>
    <input id="df_pub" value="${esc(v.publishedLink||"")}" placeholder="https://www.facebook.com/... / https://www.instagram.com/...">
    <div class="muted" style="font-size:12px;margin-top:4px">之後要對得回觀看數、判斷哪支流量好，靠的就是它。</div>
    <label style="margin-top:10px">文案</label>
    <textarea id="df_copy" style="min-height:96px" placeholder="貼文文案／口播稿">${esc(zhTW(v.videoCopy||""))}</textarea>
    ${id?"":'<div class="muted" style="font-size:12px;margin-top:10px">封面在建好之後按「編輯」上傳。</div>'}`;
}
function dfAdd(){
  if(dbBlocked()) return;
  showModal("直接加一支到大流", dfFormHTML(null, ""), async ()=>{
    const name=zhTW(val("df_name").trim());
    if(!name){ toast("請輸入檔名",true); return false; }
    // 直接就是成品：stage 一步到位，不進待處理、不進待認領、不進審片
    const video={ lib:DF_LIB, name, rawName:name,
      videoCopy:zhTW(val("df_copy").trim()), driveFolder:val("df_drive").trim(),
      publishedLink:val("df_pub").trim(),
      stage:"已完成", published:true, finishedAt:nowIso(), backupDone:true, socialScheduled:true,
      reviewStatus:"通過", reviewedBy:currentUser(), reviewedAt:nowIso(),   // 成品不需要審，先標好免得跑進審片清單
      tags:["舊片"] };
    return await write("POST","/api/videos",{video},"已加入影片庫大流");
  });
}
function dfEdit(id){
  if(dbBlocked()) return;
  const v=vid(id); if(!v||!isDF(v)){ toast("找不到這支影片",true); return; }
  showModal("編輯（大流）", dfFormHTML(v, id), async ()=>{
    const name=zhTW(val("df_name").trim());
    if(!name){ toast("請輸入檔名",true); return false; }
    // 封面不在這裡送 —— 它是上傳當下就寫進資料庫的（coverChosen），這裡再送一次會蓋掉
    return await write("PUT","/api/videos/"+id,
      {video:{name, rawName:name, videoCopy:zhTW(val("df_copy").trim()),
              driveFolder:val("df_drive").trim(),
              publishedLink:val("df_pub").trim()}}, "已更新");
  });
}
// ── 二創：不另開一筆影片，直接記在原片底下 ────────────────────────
// 名字、封面、存檔資料夾全部沿用原片 —— 所以清單上永遠只有一列，
// 資料夾也只需要顯示一個（成品本來就都存在同一個地方）。
function dfRemake(id){
  if(dbBlocked()) return;
  const v=vid(id); if(!v||!isDF(v)){ toast("二創只能選影片庫大流裡面的片",true); return; }
  const rm=dfRemakes(v);
  const hist=rm.length?`<div class="muted" style="font-size:12px;margin-top:8px;line-height:1.8">已經做過 ${rm.length} 次：<br>${
    rm.map((r,i)=>`${i+1}. ${esc(r.by||"")}・${esc(String(r.at||"").slice(0,10))}${r.note?("・"+esc(r.note)):""}`).join("<br>")}</div>`:"";
  showModal("做二創：" + zhTW(v.name||v.rawName||""), `
    <div class="muted" style="font-size:13px;line-height:1.7">
      二創剪好之後存回<b>同一個資料夾</b>，名字也沿用原片 —— 系統不會另外開一筆，
      只會在這支片底下記一次。
    </div>
    <div class="row" style="gap:8px;margin-top:10px;align-items:center">
      <span class="muted" style="font-size:13px">存檔位置</span>${dfDriveLink(v,"開啟資料夾")}
    </div>
    <label style="margin-top:10px">備註（選填）</label>
    <input id="dfr_note" placeholder="這次改了什麼？（選填）">
    ${hist}`, async ()=>{
    const entry={ id:uid("R"), by:currentUser(), at:nowIso(), note:val("dfr_note").trim() };
    const ok=await dbArrayAdd("videos", id, "remakes", entry,
      ()=>window.DB.update("videos", id, {remakes:dfRemakes(vid(id)).concat([entry]), updatedAt:nowIso()}));
    logA("大流二創", vidTitle(v));
    toast("已記下這次二創（第 "+(rm.length+1)+" 次）");
    return ok!==false;
  });
}
function zoneSwitchHTML(){
  if(myZone()!=="both") return "";
  const n=(z)=>(STATE.videos||[]).filter(v=>zoneOfVideo(v)===z).length;
  return `<div class="vtabs" style="margin-bottom:10px">`+
    ["tw","intl"].map(z=>`<button class="vtab ${curZone()===z?'on':''}" onclick="setZoneView('${z}')">`+
      `<span>${T(ZONE_LABEL[z][0],ZONE_LABEL[z][1])}</span> <span class="vtab-n">${n(z)}</span></button>`).join("")+
    `</div>`;
}
// ── 原本語言可能設錯（主管／管理員）──────────────────────────────────
// 分區靠「原本語言」判斷源片，但這個欄位埋在編輯視窗的「進階」裡、預設收起來，
// 舊資料幾乎都沒設 → 泰文／英文拍的原創會一直留在台灣區。
// 判斷語言不能只看標題 —— 腳本都是老闆寫的，泰文片的標題常常還是中文。
// 真正洩漏語言的是「影片文案」（口播稿），所以三個欄位一起看。
const RE_TH=/[฀-๿]/, RE_CJK=/[㐀-鿿぀-ヿ]/, RE_LAT=/[A-Za-z]/;
// 回傳 {lang, sure}：sure＝不必問人就能直接改（誤判機率低到可以忽略）
function origLangGuess(v){
  if(!v) return {lang:"",sure:false};
  const copy=String(v.videoCopy||"");
  const all=String(v.rawName||"")+" "+String(v.name||"")+" "+copy;
  // 泰文字母不可能誤入中文片，只要出現就是泰文 —— 確定
  if(RE_TH.test(all)) return {lang:"th", sure:true};
  // 有英文口播稿、整支片一個中日韓字都沒有 —— 中文片的口播稿一定是中文，所以也確定
  if(copy.trim() && RE_LAT.test(copy) && !RE_CJK.test(all)) return {lang:"en", sure:true};
  // 只有標題是純英文、沒有口播稿佐證 —— 可能只是英文品牌名（「SKII vs Lancome」），要人看過
  if(RE_LAT.test(all) && !RE_CJK.test(all)) return {lang:"en", sure:false};
  return {lang:"", sure:false};
}
function guessOrigLang(v){ return origLangGuess(v).lang; }
// 「確定」的那幾支不必問人，管理員／經理人一進來就自動搬過去。
// 會寫進操作紀錄、也會跳一則說明；搬錯了在影片裡把「原本語言」改回中文就好。
function origAutoMovable(v){ return isSourceVid(v) && origLangOf(v)==="" && origLangGuess(v).sure; }
function origAutoList(){ return (STATE.videos||[]).filter(origAutoMovable); }
let ORIG_AUTO_RAN=false;
async function autoMoveOrigLang(){
  if(ORIG_AUTO_RAN || VIEW_AS || !window.DB) return;
  if(!["boss","manager"].includes(currentRole())) return;
  const list=origAutoList(); if(!list.length) return;
  ORIG_AUTO_RAN=true;   // 先鎖住：寫入會再觸發一次同步，不能讓它自己叫自己
  const plan=list.map(v=>({v, to:origLangGuess(v).lang}));
  BULK_BUSY=true; let r={ok:[],done:0,failed:0};
  try{ r=await bulkRun(plan, p=>window.DB.update("videos", p.v.id, {origLang:p.to, updatedAt:nowIso()})); }
  finally{ BULK_BUSY=false; applyState(LAST_RAW); }
  // ⚠️ 失敗了也**不能**把 ORIG_AUTO_RAN 放開：這支是在 applyState 裡被呼叫的，
  // 而它自己的 finally 又會呼叫 applyState —— 放開鎖就是「失敗→重試→失敗」的無限迴圈。
  // 沒搬成的下次重新整理頁面才會再試一次，失敗數用 toast 講出來就好。
  if(!r.done && !r.failed) return;
  if(!r.done){ await delay(300); bulkToast(r, T("原本語言沒有調整成功","Nothing was moved"), T("支","clips")); return; }
  logA("自動調整原本語言 "+r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""),
       r.ok.map(p=>vidTitle(p.v)+"→"+p.to).join("、").slice(0,200));
  await delay(300);
  bulkToast(r, T("已自動把 "+r.done+" 支泰文／英文原創移到海外區（操作紀錄查得到，改回中文就會搬回來）",
                 "Moved "+r.done+" Thai/English originals to the overseas area"), T("支","clips"));
}
// 猜得到、但不夠確定的才留給人確認
function origLangSuspects(){
  return (STATE.videos||[]).filter(v=>isSourceVid(v) && origLangOf(v)==="" && guessOrigLang(v)!=="" && !origLangGuess(v).sure)
    .sort((a,b)=>String(a.code||a.id).localeCompare(String(b.code||b.id)));
}
function origLangFixCard(){
  if(!["boss","manager"].includes(currentRole())) return "";
  const list=origLangSuspects(); if(!list.length) return "";
  const rows=list.map(v=>`<div class="row" style="gap:8px;align-items:center;padding:7px 2px;border-bottom:1px solid var(--line);flex-wrap:nowrap">
      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(vidTitle(v))}</span>
      <select id="olf_${v.id}" style="width:auto;flex:none;font-size:13px;padding:5px 7px">
        ${ORIG_LANGS.map(([k,l],i)=>`<option value="${k}" ${guessOrigLang(v)===k?'selected':''}>${T(l,["Chinese","Thai","English","Malaysia"][i])}</option>`).join("")}
      </select></div>`).join("");
  return `<div class="card" style="border-color:var(--gold)">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">🌐 ${T("原本語言可能要調整","Check the original language")}</b>
      <span class="pill em">${list.length}</span></div>
    <div class="muted" style="font-size:13px;margin-top:6px;line-height:1.7">${T(
      "泰文片、以及口播稿是英文的，系統已經自動移到海外區了。<br>剩下這幾支只有標題像英文、沒有口播稿可以佐證（也可能只是英文品牌名），要你看一眼再決定。",
      "Thai videos and ones with an English script have already been moved automatically.<br>These only look English by title with no script to confirm it — take a look before deciding.")}</div>
    <div id="origlang_scroll" class="keepscroll" style="margin-top:8px${list.length>8?';max-height:320px;overflow-y:auto':''}">${rows}</div>
    <div class="row" style="gap:8px;margin-top:10px">
      <button class="btn sm" onclick="saveOrigLangFixes()">${T("儲存","Save")}</button>
      <span class="muted" style="font-size:12px">${T("維持「中文」的那幾支不會被動到","Rows left on Chinese are not touched")}</span></div>
  </div>`;
}
async function saveOrigLangFixes(){
  if(dbBlocked()) return;
  const list=origLangSuspects();
  const changes=list.map(v=>({v, to:val("olf_"+v.id)||""})).filter(x=>x.to && x.to!==origLangOf(x.v));
  if(!changes.length){ toast(T("沒有要調整的（都還是中文）","Nothing to change"),true); return; }
  if(!confirm(T("要調整 "+changes.length+" 支影片的原本語言嗎？\n設成泰文或英文的會移到海外區。",
               "Update the original language of "+changes.length+" videos?"))) return;
  BULK_BUSY=true; let r={ok:[],done:0,failed:0};
  try{ r=await bulkRun(changes, c=>window.DB.update("videos", c.v.id, {origLang:c.to, updatedAt:nowIso()})); }
  finally{ BULK_BUSY=false; applyState(LAST_RAW); }
  logA("調整原本語言 "+r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""),
       r.ok.map(c=>vidTitle(c.v)).join("、").slice(0,120));
  await delay(300); bulkToast(r, T("已調整 "+r.done+" 支","Updated "+r.done), T("支","clips"));
}
// 影片庫：上面那兩個分頁（台灣／海外）現在**只是篩選器**，兩邊功能一模一樣 ——
// 未拍／待剪／剪完／舊片、清單／圖片、標籤、新增一支、批次新增全都有。
//
// v146 之前海外那一頁是另一個東西：一份「挑台灣已上片的片來做二創」的清單。
// 那份清單在「上班計畫」的建立二創版本卡裡本來就有一模一樣的一份，所以這裡不是
// 少了功能，是重複的那份被拿掉了。真正少的是：海外沒辦法自己開腳本、自己拍、
// 自己傳 —— 因為他們永遠進不到編輯視窗。
function viewVideosLib(){
  const zone=curZone();
  const allSrc=(STATE.videos||[]).filter(v=>zoneOfVideo(v)===zone);
  const langCount={}; allSrc.forEach(v=>{ const l=effOrigLang(v); langCount[l]=(langCount[l]||0)+1; });
  const langs=ORIG_LANGS.map((x,i)=>[x[0],x[1],["Chinese","Thai","English","Malaysia"][i]]).filter(([k])=>zoneOfOrigLang(k)===zone);
  // 換分頁的時候原本語言要跟著換到這一區有的（海外沒有「中文」這個選項）
  if(!langs.some(([k])=>k===VID_LANG)) VID_LANG=(zone==="intl")?"en":"";
  const langSel=`<div class="row" style="gap:8px;align-items:center;margin-bottom:10px">
    <label style="margin:0">${zone==="intl"?T("語言","Language"):T("原本語言","Original language")}</label>
    <select onchange="vidSetLang(this.value)" style="width:auto;min-width:150px">
      ${langs.map(([k,zh,en])=>`<option value="${k}" ${VID_LANG===k?'selected':''}>${T(zh,en)}${paren(langCount[k]||0)}</option>`).join("")}
    </select></div>`;
  return `<h2>${T("影片庫","Library")}</h2>
  ${origLangFixCard()}
  <div class="card">
    ${zoneSwitchHTML()}
    ${langSel}
    <div class="vtabs" id="vid_tabs">${vidTabsHTML()}</div>
    <label style="display:inline-flex;align-items:center;gap:5px;margin:8px 0 0;font-size:12px;white-space:nowrap"
      title="${T("四個分頁都只列還沒填預排上片日的，一次補齊不用跳頁","Shows only videos with no scheduled date — across all four tabs")}">
      <input type="checkbox" id="vid_uns" ${VID_UNSCHED?"checked":""} onchange="vidSetUnsched(this.checked)" style="width:auto;margin:0">
      ${T("只看還沒排日期的","Unscheduled only")}</label>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px">
      <input id="vid_q" placeholder="${T("搜尋編號／片名／網址／備註","Search code / title / URL / notes")}" value="${esc(VID_Q)}" oninput="VID_Q=this.value;vidFilter()" style="flex:1;min-width:150px">
      <div class="vmode" role="group" aria-label="${T("瀏覽方式","View mode")}">
        <button class="vmode-b ${VID_MODE==="list"?"on":""}" onclick="vidSetMode('list')" title="${T("清單","List")}">☰ ${T("清單","List")}</button>
        <button class="vmode-b ${VID_MODE==="grid"?"on":""}" onclick="vidSetMode('grid')" title="${T("圖片","Covers")}">▦ ${T("圖片","Covers")}</button>
      </div>
      <button class="btn sm" onclick="newVideoPick()">${PLUS()} ${T("新增一支","Add one")}</button>
      <button class="btn sec sm" onclick="batchNewFootage()">${T("批次新增","Batch add")}</button>
    </div>
    ${/* 標籤預設收起來（手機上 8 顆按鈕會佔掉三行）。已經選了的照樣寫在收合列上，
         不然使用者會忘記自己開著篩選 —— 這是漸進揭露，不是把資訊藏起來。 */''}
    <details class="fold tagfold" id="vid_tagfold" ${foldState("vid.tags", VID_TAGS.size>0)} style="margin-top:10px">
      <summary>${T("標籤篩選","Tags")}${VID_TAGS.size
        ? `<span class="n">${VID_TAGS.size}</span>`
        : `<span class="muted" style="font-weight:400;font-size:12px;margin-left:6px">${T("點開來挑","tap to filter")}</span>`}</summary>
      <div class="foldbody"><div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">
        <span id="vid_tags">${vidTagBtnsHTML()}</span>
      </div></div>
    </details>
    <div id="vid_list" style="margin-top:6px">${vidRowsHTML()}</div>
  </div>`;
}
// 刪除影片：二次確認，無法復原
function delVideo(id){
  const v=vid(id)||{};
  if(!confirm(T("確定要刪除「"+vidTitle(v)+"」？\n\n（會移到「回收桶」並記錄是誰刪的，管理員可復原）","Delete \""+vidTitle(v)+"\"?\n\n(It goes to the recycle bin with your name logged — the admin can restore it.)"))) return;
  write("DELETE","/api/videos/"+id,{},T("已刪除「"+vidTitle(v)+"」（移到回收桶，管理員可復原）","Deleted \""+vidTitle(v)+"\" — moved to the recycle bin; the admin can restore it")).then(ok=>{ if(ok) closeModal(); });
}
// 回收桶（管理員）：復原 / 永久刪除
function restoreVideo(id){ const v=vidLocal(id)||{}; write("POST","/api/videos/"+id+"/restore",{},"已復原「"+vidTitle(v)+"」"); }
function purgeVideo(id){ const v=vidLocal(id)||{};
  if(!confirm("永久刪除「"+vidTitle(v)+"」？此動作無法復原。")) return;
  write("DELETE","/api/videos/"+id+"/purge",{},"已永久刪除「"+vidTitle(v)+"」"); }
// 操作紀錄（管理員）：誰・何時・做了什麼・對象
// ── 操作紀錄的查詢條件（v85）──
let LOG_Q="", LOG_WHO="", LOG_FROM="", LOG_TO="";
function logSetQ(v){ LOG_Q=String(v||"").trim(); render(); }
function logSetWho(v){ LOG_WHO=String(v||""); render(); }
function logSetFrom(v){ LOG_FROM=String(v||"").slice(0,10); render(); }
function logSetTo(v){ LOG_TO=String(v||"").slice(0,10); render(); }
function logClear(){ LOG_Q=""; LOG_WHO=""; LOG_FROM=""; LOG_TO=""; render(); }
function logHasFilter(){ return !!(LOG_Q||LOG_WHO||LOG_FROM||LOG_TO); }
// 再往前多載一些。只有管理員按得到，一次只多讀那幾百筆。
function logMore(){
  const cur=(window.DB&&window.DB.logsLimit)?window.DB.logsLimit():300;
  if(window.DB&&window.DB.watchLogs){ window.DB.watchLogs(cur+700); toast("正在載入更早的紀錄…"); }
}
function logMatch(l){
  const day=String(l.at||"").slice(0,10);
  if(LOG_FROM && day<LOG_FROM) return false;
  if(LOG_TO   && day>LOG_TO)   return false;
  if(LOG_WHO  && l.user!==LOG_WHO) return false;
  if(LOG_Q){ const hay=[l.user,l.action,l.target,ROLE_LABEL[l.role]||l.role].join(" ").toLowerCase();
    if(!hay.includes(LOG_Q.toLowerCase())) return false; }
  return true;
}
function viewLog(){
  const all=((STATE&&STATE.logs)||[]).slice().sort((a,b)=>String(b.at||"").localeCompare(String(a.at||"")));
  const logs=all.filter(logMatch);
  const shown=logs.slice(0,400);
  const who=Array.from(new Set(all.map(l=>l.user).filter(Boolean))).sort((a,b)=>String(a).localeCompare(String(b)));
  const loaded=(window.DB&&window.DB.logsLimit)?window.DB.logsLimit():300;
  const rows=shown.map(l=>`<tr>
    <td data-label="時間">${esc((l.at||"").replace("T"," "))}</td>
    <td data-label="誰"><b>${esc(dispName(l.user||""))}</b> <span class="muted" style="font-size:11px">${esc(ROLE_LABEL[l.role]||l.role||"")}</span></td>
    <td data-label="動作">${esc(l.action||"")}</td>
    <td data-label="對象">${esc(l.target||"")}</td></tr>`).join("");
  const empty = all.length ? "沒有符合條件的紀錄" : "目前沒有紀錄";
  return `<h2>操作紀錄</h2>
    <div class="card">
      <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">
        <input id="lg_q" value="${esc(LOG_Q)}" placeholder="搜尋人名、動作、對象…" style="flex:2;min-width:150px"
          onchange="logSetQ(this.value)" onkeydown="if(enterKey(event))logSetQ(this.value)">
        <select id="lg_who" style="width:auto" onchange="logSetWho(this.value)">
          <option value="">全部的人</option>
          ${who.map(n=>`<option value="${esc(n)}" ${LOG_WHO===n?"selected":""}>${esc(n)}</option>`).join("")}</select>
        <span class="row" style="gap:6px;flex-wrap:nowrap;align-items:center;flex:1 1 235px;min-width:235px">
          <input id="lg_from" type="date" value="${esc(LOG_FROM)}" style="flex:1;min-width:0" title="從哪一天" onchange="logSetFrom(this.value)">
          <span class="muted" style="flex:none">–</span>
          <input id="lg_to" type="date" value="${esc(LOG_TO)}" style="flex:1;min-width:0" title="到哪一天" onchange="logSetTo(this.value)">
        </span>
        ${logHasFilter()?`<button class="btn sec sm" style="flex:none" onclick="logClear()">清除</button>`:""}
      </div>
      <div class="muted" style="font-size:12px;margin-top:8px">
        ${logHasFilter()?`符合 <b>${logs.length}</b> 筆`:`共 <b>${all.length}</b> 筆`}${logs.length>shown.length?`（只顯示最近 ${shown.length} 筆）`:""}
        ・已載入最近 ${all.length} 筆紀錄
        <button class="btn sec sm" style="padding:2px 9px;font-size:11px;margin-left:6px" onclick="logMore()">載入更早的</button>
      </div>
      <div class="${shown.length>10?'vidscroll':''}" style="margin-top:8px">
      <table class="responsive"><thead><tr><th>時間</th><th>誰</th><th>動作</th><th>對象</th></tr></thead>
      <tbody>${rows||`<tr><td colspan="4" class="muted">${empty}</td></tr>`}</tbody></table>
    </div></div>`;
}
// 回收桶（管理員）：被刪除的影片可復原或永久刪除
function viewTrash(){
  const list=((STATE&&STATE.deletedVideos)||[]).slice().sort((a,b)=>String(b.deletedAt||"").localeCompare(String(a.deletedAt||"")));
  const rows=list.map(v=>`<tr>
    <td data-label="影片"><b>${esc(vidTitle(v))}</b></td>
    <td data-label="刪除者">${esc(v.deletedBy||"")}</td>
    <td data-label="刪除時間">${esc((v.deletedAt||"").replace("T"," "))}</td>
    <td data-label="操作"><div class="row" style="gap:6px">
      <button class="btn sm" onclick="restoreVideo('${esc(jsEsc(v.id))}')">復原</button>
      <button class="btn danger sm" onclick="purgeVideo('${esc(jsEsc(v.id))}')">永久刪除</button></div></td></tr>`).join("");
  return `<h2>回收桶</h2>
    <div class="card"><div class="${list.length>10?'vidscroll':''}">
      <table class="responsive"><thead><tr><th>影片</th><th>刪除者</th><th>刪除時間</th><th>操作</th></tr></thead>
      <tbody>${rows||`<tr><td colspan="4" class="muted">回收桶是空的</td></tr>`}</tbody></table>
    </div></div>`;
}
// ===================================================================
// 影片的類型：用人標的，不要用數字猜（v199）
//
// 老闆要看得出「泛流量內容」跟「賣貨型」的差別。我第一版是**算**出來的 ——
// 用「每千次觀看有幾則留言」，2‰ 以上算賣貨型。
//
// 他退回來的理由一句話就把它打穿了：
//     「有時候大流量也可能很多人留言，我們真的要留言也會引導觀眾留言。」
//
// 留言多是**因為我們叫他們留言**。所以那個數字量的不是觀眾的反應，
// 是我們自己下的決定。我當時還拿「留言率高的片，89% 文案裡有叫人留言」
// 當成驗證 —— 那是循環論證，兩個訊號根本不獨立。
//
// 而且系統裡早就有這個欄位：mainType，由剪輯選的標籤自動帶出來
// （寵粉／帶貨／銷售 → 寵粉；代理／招商 → 代理招商）。
// 正式資料：寵粉 162 支、流量型 71 支、代理招商 31 支。
// 拿它跟我算的交叉比對：人標「寵粉」的 10 支，我全部算成賣貨型 —— 完全一致；
// 打架的 0 支。也就是說我那個算法在**有人標的地方沒有加任何價值**，
// 只在沒人標的 23 支上瞎猜。
//
// 所以：類型用 mainType（人標的意圖），留言率只當**數字**擺旁邊。
// 留言率仍然有用，但它回答的是另一個問題：
//     寵粉片 → 叫人留言的那句話有沒有奏效
//     流量型 → 沒叫人留言卻有人留言，那是內容真的打到人（更難得）
// 兩種都是好事，不該被塞進同一個二選一的標籤裡。
// ===================================================================
function vidMetricRows(v){ return Array.isArray(v&&v.metrics)?v.metrics:[]; }
// ⚠️ v206：一則貼文的觀看要分三種情況，不能全都印成數字。
// 2026-09-13 老闆在畫面上看到「觀看 1、讚 182、分享 29」—— 那不是成績，是壞數字。
// 後來又抓到兩則 FB 圖文貼文印著「觀看 0、讚 282、留言 309」：圖文貼文本來就
// 沒有播放數，那是「沒有這個數字」，不是「數字是 0」。
// 把兩者都印成 0，看的人會以為這支片沒人看，然後把一支好片判死。
function metricViewCell(m){
  if(m && m.notVideo)
    return `<span class="muted" title="圖文／連結貼文沒有播放數，不是沒人看">—<span style="font-size:11px">　圖文貼文</span></span>`;
  if(m && m.viewsMissing)
    return `<span class="muted" title="這一則的播放數問不到（不是 0）">—<span style="font-size:11px">　問不到</span></span>`;
  return (+((m&&m.views))||0).toLocaleString();
}
function vidViews(v){ return vidMetricRows(v).reduce((a,m)=>a+(+m.views||0),0); }
function vidComments(v){ return vidMetricRows(v).reduce((a,m)=>a+(+m.comments||0),0); }
function vidCommentRate(v){ const n=vidViews(v); return n?1000*vidComments(v)/n:0; }
// 留言率要有意義，分母不能太小 —— 觀看幾百的片，1 則留言就能把它推到任何一邊
const RATE_MIN_VIEWS=5000;
function rateShown(v){ return vidViews(v)>=RATE_MIN_VIEWS; }
// 三種類型互斥且窮盡：一支片不是帶貨、就是招商，要不然就是內容。
// 從標籤推，推不出來再看文案 —— **不存進資料庫**，每次現算。
// 現算的好處：舊資料自己會修正。正式資料裡有 28 支存著「流量型」卻掛著
// 「寵粉」標籤（那 71 支流量型全是 createdAt 空的原始匯入資料，
//  而現在的建檔規則根本產生不出「流量型」這個值）。
const TYPE_SELL=["寵粉","帶貨","銷售"];
const TYPE_BIZ=["代理","招商","代理招商"];
// 文案裡「叫人行動」的話。⚠️ 這一條跟我被退回的那個留言率規則差在哪：
// 它讀的是**我們自己寫了什麼**（意圖，直接可讀），不是**觀眾做了什麼**
// （反應，會被我們自己的 CTA 帶動）。用反應去倒推意圖是循環論證，
// 用我們寫的字判斷我們的意圖不是。
const TYPE_CTA=/留言|關鍵字|私訊|下單|限量|寵粉價|市價|特價|快搶|團購/;
function vidType(v){
  const tags=(v&&v.tags||[]).map(String);
  if(tags.some(t=>TYPE_BIZ.includes(t))) return "代理招商";
  if(tags.some(t=>t.includes("寵粉")||TYPE_SELL.includes(t))) return "寵粉";
  // 標籤沒填的時候看文案 —— 正式資料 23 支「看起來像流量型」裡有 4 支
  // 其實是寵粉（片名就寫著「留言：【寶石】」，405 則留言全場最高）
  if(TYPE_CTA.test([v&&v.name,v&&v.rawName,v&&v.videoCopy].map(x=>String(x||"")).join(" ")))
    return "寵粉";
  return "流量型";
}
// 成效頁：三種都標（那一頁就是在看分類）
function typePill(v){
  const t=vidType(v);
  return `<span class="tag ${t==="寵粉"?"sales":""}">${esc(t)}</span>`;
}
// 清單上：只標帶貨與招商。流量型是多數，每一列都標一次等於沒標。
function typeTagOf(v){
  const t=vidType(v);
  return t==="流量型" ? "" : `<span class="tag ${t==="寵粉"?"sales":""}">${esc(t)}</span>`;
}

// 每一種類型旁邊那句話 —— 講它的目的，不是講它的好壞
const TYPE_WHY={"寵粉":"帶貨：文案會引導留言關鍵字","代理招商":"招代理／招商","流量型":"衝觸及，不直接賣"};
// 「未建檔」的候選也用同一套規則猜類型（v221，老闆：「可是你才91支，我其實有2~300支能被選中」）。
// ⚠️ 只用在**數不確定要不要算進去**的地方（成效頁上面那張卡的數字、按了「只看寵粉」還看不看得到它）——
//    排行那一列的「類型」欄故意留破折號，不把這個猜測寫進去（見 unfiledRowHTML，smoke-v205 在守這一條：
//    系統裡根本沒有那一筆，不要編一個型別出來當成定案）。這裡只是用來決定「算不算進候選」，不是在斷言事實。
//    未建檔沒有 tags 可看，只能靠文案猜，猜不出代理招商（那要靠人標的標籤，文案沒有固定寫法）。
function unfiledType(x){ return TYPE_CTA.test(String((x&&x.cap)||"")) ? "寵粉" : "流量型"; }

// ===================================================================
// 二創建議（v200）：哪幾支片值得再剪一次
//
// 老闆的排法：「綜合排序，流量最重要，第二是留言，日期（第一次上傳日，
// 多久沒有二次使用，也不能太常用），誰剪的（每一次的二創都會不同人）。」
// 後來他補充：「誰剪的」不進排序 —— 那是要看誰剪的成效好，是歸因不是派工。
// 留言的部分他選了「只跟同類型比」。
//
// 所以分數 ＝ 熱度 × 隔多久沒用 × 用過幾次
//   熱度：觀看百分位 × 0.7 ＋ 留言百分位 × 0.3，**在自己的類型裡算**
//         （寵粉片的留言是叫來的，拿去跟流量型比會系統性佔便宜）
//   隔多久沒用：剛用過的先別再用
//   用過幾次：用越多次越該讓它休息
//
// ⚠️ 為什麼「隔多久沒用」這條那麼重要：第一次做出來的時候，37 支候選有
//    36 支被它排除 —— 因為那時只抓了 30 天的資料，而冷卻期也是 30 天，
//    兩個 30 天互相抵銷，池子必然是空的。補抓半年之後才有東西可排。
// ===================================================================
const RMK_MIN_VIEWS=5000;   // 進候選池的門檻（跟老闆說的「至少 5000 點閱」同一條線）
const RMK_COOL_DAYS=30;     // 這麼近才用過的，先別再用
const RMK_VIEW_W=0.7;       // 熱度裡觀看佔的比重（老闆：流量最重要）
function rmkAired(v){
  const o=[];
  const d=String(v&&v.scheduledDate||"").slice(0,10); if(d) o.push(d);
  ((v&&v.usageHistory)||[]).forEach(u=>{ const x=String((u||{}).date||"").slice(0,10); if(x) o.push(x); });
  // 二創也是一次「再用」。老闆：「多久沒有二次使用，也不能太常用」——
  // 少了這一段，一支片被二創三次之後，建議選單上還是寫「用過 1 次、83 天沒用」，
  // 然後它會一直排在最前面被推薦去二創第四次。
  // 還沒到上片日的不算（下面那道 <=today 會濾掉）——排了不等於出了。
  if(!isRemake(v)) remakesOfSrc(v&&v.id).forEach(k=>{
    const x=String((k||{}).scheduledDate||"").slice(0,10); if(x) o.push(x); });
  // ⚠️ v205：**平台上真正的發文日**才是最硬的證據，排程日只是「打算什麼時候發」。
  // 正式資料實測（168 支有發文日的片）：只有 100 支兩者對得起來，47 支差超過 7 天、
  // 7 支排程日還在未來卻早就發了、14 支根本沒填排程日 —— 也就是 68 支的
  // 「多久沒用／用過幾次」是錯的，而那正是二創建議排序的兩個乘數之一。
  // 最誇張的一支：排程說「32 天沒用、用過 1 次」，實際上三個月內重發了 7 次、
  // 最近一次是 4 天前 —— 系統卻把它排在推薦的第 11 名。
  //
  // 日期本身去重就夠了：同一天的 FB＋IG 自動算一天。**不要再做鄰近日期合併** ——
  // 量過，相隔剛好一天的 7 對裡只有 1 對是跨平台時差，另外 6 對都是同一個粉專
  // 隔天又發一次（那是真的重發）。為了修 1 個時差吃掉 6 次真重發，划不來。
  ((v&&v.metrics)||[]).forEach(m=>{ const x=String((m||{}).postAt||"").slice(0,10); if(x) o.push(x); });
  return [...new Set(o)].filter(x=>x<=today).sort();
}
function rmkDaysSince(v){
  const a=rmkAired(v); if(!a.length) return null;
  return Math.round((new Date(today+"T00:00:00")-new Date(a[a.length-1]+"T00:00:00"))/864e5);
}
function rmkTimeK(v){ const g=rmkDaysSince(v);
  if(g==null) return 0; if(g<RMK_COOL_DAYS) return 0;
  return g<60?0.6:g<90?0.85:1.0; }
// 用過越多次，再推薦的價值越低 —— 但**不歸零**。
// 老闆：「用過幾次 不要四個就歸 0，還是能用，只是上面要註明一個小數字，已經用過幾次。」
// 一支片出過 4 次不代表它死了，只是該排在沒用過的後面。真正要擋的是「剛用過」
// （rmkTimeK 的 30 天冷卻）—— 那是時間問題，不是次數問題。
// 所以 4 次以後繼續遞減（每多一次 ×0.6），但踩在 RMK_USED_FLOOR 上：永遠排得出來，
// 只是排在後面。次數本身用 rmkUsedBadge 標在片名旁邊，讓人自己判斷還要不要再用。
const RMK_USED_FLOOR=0.1;
function rmkUsedK(v){
  const n=rmkAired(v).length;
  if(n<=0) return 0;                        // 還沒出過，談不上「再利用」
  const base=({1:1,2:0.7,3:0.4})[n];
  if(base!=null) return base;
  return Math.max(RMK_USED_FLOOR, 0.4*Math.pow(0.6, n-3));
}
// 用過次數的小標，掛在片名旁邊。用過 1 次不標 —— 多數片都是 1 次，每列都標等於沒標。
function rmkUsedBadge(v){
  const n=rmkAired(v).length;
  if(n<2) return "";
  return `<span class="pill${n>=4?" wa":""}" style="font-size:10px;padding:1px 7px;margin-left:5px"
    title="這支片已經出過 ${n} 次（含它的二創）">${n}</span>`;
}
// 百分位：比自己低的算 1 分、一樣的算半分。同分的片不會因為排序順序而分高下。
function rmkPct(sorted, x){
  let lo=0, eq=0; sorted.forEach(a=>{ if(a<x) lo++; else if(a===x) eq++; });
  return sorted.length ? (lo+0.5*eq)/sorted.length : 0;
}
// 候選池＝影片庫A ＋ 大流。
// 正式資料實測：公司到目前為止做過的 5 次二創**全部都在大流**，而大流有 11 支
// 觀看 5000 以上、也排過上片日。只讀 STATE.videos 的話這 11 支一支都推薦不到 ——
// 建議選單正好漏掉真正在被二創的那個庫（而且它就掛在大流那一頁上）。
// 這是出片／再利用面，不是生產面：毛片庫存、待認領、剪輯 KPI 的數字一個都沒動。
function rmkAll(){ return allLibVideos(); }
function rmkPool(){
  return rmkAll().filter(v=>!isVersion(v) && vidViews(v)>=RMK_MIN_VIEWS && rmkAired(v).length);
}
// 搜尋要找的東西：片名、原始檔名、文案、**帶貨商品**。
// 老闆：「有時候是先有商品，再來找能用的影片。」—— 從商品名找回影片，
// 所以 products 一定要進去，那正是這個用法的入口。
function rmkHay(v){
  return [v.name, v.rawName, v.finalTitle, v.videoCopy, ((v.products||[]).map(p=>p&&p.name).join(" "))]
    .map(x=>zhTW(String(x||""))).join(" ").toLowerCase();
}
// 有搜尋的時候，池子**放寬成整個影片庫**（不限成效、不限 5,000 觀看）——
// 因為這時候他要的是「能用的影片」，不是「成效好的影片」。
// 成效只拿來排序，不拿來擋人。
function rmkSearchPool(q){
  const k=zhTW(String(q||"")).trim().toLowerCase();
  if(!k) return [];
  return rmkAll().filter(v=>!isVersion(v) && qMatch(rmkHay(v), q));
}
function rmkRank(pool){
  pool=pool||rmkPool();
  const byType={};
  pool.forEach(v=>{ (byType[vidType(v)]||(byType[vidType(v)]=[])).push(v); });
  const out=[];
  Object.keys(byType).forEach(t=>{
    const vs=byType[t];
    const vw=vs.map(vidViews).sort((a,b)=>a-b), cm=vs.map(vidComments).sort((a,b)=>a-b);
    vs.forEach(v=>{
      // ⚠️ 沒有成效數字的片，百分位算出來會是 0.5（沒有人比它低、也沒有人比它高），
      // 看起來像「中等」—— 但「沒有數字」不等於「中等」。那種片一律 0 分，
      // 讓它落到「先不推薦」那一堆，並且講明是「還沒有成效數字」。
      const heat=vidViews(v)>0
        ? RMK_VIEW_W*rmkPct(vw,vidViews(v))+(1-RMK_VIEW_W)*rmkPct(cm,vidComments(v))
        : 0;
      out.push({v, heat, tk:rmkTimeK(v), uk:rmkUsedK(v), score:heat*rmkTimeK(v)*rmkUsedK(v),
                gap:rmkDaysSince(v), used:rmkAired(v).length, type:t});
    });
  });
  return out.sort((a,b)=>b.score-a.score);
}
function rmkWhyNot(r){
  if(r.gap==null) return "還沒排過上片日";
  if(r.gap<RMK_COOL_DAYS) return `${r.gap} 天前才用過`;
  // v204 起「用過 4 次」不再是不推薦的理由（老闆指定）—— 它只會被 rmkUsedK 壓到
  // 後面，並在片名旁邊標一個小數字。這裡要是還留著那一行，會變成分數 > 0 的片
  // 被寫上「已經用過 4 次」當不推薦理由，自相矛盾。
  if(!vidViews(r.v)) return "還沒有成效數字";
  if(vidViews(r.v)<RMK_MIN_VIEWS) return `觀看只有 ${num(vidViews(r.v))}`;
  return "";
}
let RMK_Q="";
function rmkSetQ(x){ RMK_Q=x; const el=document.getElementById("rmk_rows");
  if(el) el.innerHTML=perfRankRowsHTML(); }

// ===================================================================
// 二創流程（第三步・v201）
// ===================================================================
// 老闆：「一樣要有一個人先安排片源的『上片日期』，和新的片名（原始腳本名和原毛片名
//        禁止修改）給指定的剪輯，他們收到（才等同新片有拿到毛片）才開始剪，
//        然後剪完再次上傳後我才能再回到第一步，再次追蹤。」
//
// 二創＝一筆**版本殼**（channel="remake" ＋ sourceVideoId），跟蝦皮／馬來／英／泰
// 同一個形狀。排日期、指派、認領計時、審片、完成、拖延警示、團隊看板那一整套
// 因此全部沿用 —— 不必為二創再寫第二套流程（兩套流程最後一定會長歪成兩個樣子）。
//
// 跟那四條線只差兩件事：
//   ① 它跟原片走**同一本月曆**（見 schedLineOf）—— 二創就是台灣當天要出的片
//   ② 片名由排片人現取，不自動加後綴；原毛片名沿用原片並鎖住（老闆指定）
//
// ⚠️ 殼的 lib 永遠是 ""（影片庫A），就算原片在大流也一樣。
//    生產面（每日工作、待認領、團隊看板）讀的是 STATE.videos，大流那半邊已經被
//    decorate 切到 videosDF 去了 —— 殼放大流＝被指派的剪輯永遠看不到自己有工作。
const RMK_CH="remake";
function isRemake(v){ return !!(v && v.channel===RMK_CH && String(v.sourceVideoId||"")); }
// 誰可以排二創 —— 走既有的「工作指派」權限（canAssignWork），不另外發明一套。
// 老闆：「要新增一個權限『工作指派』（目前是管理員和泓儒能做，以後可能會換人）。」
// 那個權限系統裡已經有了：設定→成員的「工作指派」勾勾（users.canAssign），
// 泓儒早就打勾了。排二創跟指派毛片本來就是同一件事（把工作分給誰），
// 共用同一個開關，換人的時候只要改一個地方 —— 兩份定義遲早會不一致。
// v211：加上 hasPerm("plan")。那個權限的說明本來就寫著「幫選中的商品排二創或開新片」——
// 勾了卻排不動，等於那一格是假的。（本來只有「指派工作」那一群人排得動。）
function canPlanRemake(){ return canAssignWork() || hasPerm("plan"); }
// 原片 → 它的二創。建一次表，不要每問一支就掃一次全庫 ——
// 排序那裡是「每支片都問一次」，掃全庫的話 1,045 支就變成一百萬次比對。
// 快取靠陣列本身的身分認（跟 allLibVideos 同一招）：資料一換就自動重建。
let RMKX=null, RMKX_SRC=null;
function rmkIndex(){
  const a=(STATE&&STATE.videos)||[];
  if(RMKX && RMKX_SRC===a) return RMKX;
  const m={};
  a.forEach(v=>{ if(isRemake(v)){ const k=String(v.sourceVideoId); (m[k]||(m[k]=[])).push(v); } });
  Object.keys(m).forEach(k=>m[k].sort((x,y)=>String(x.createdAt||"").localeCompare(String(y.createdAt||""))));
  RMKX=m; RMKX_SRC=a; return m;
}
function remakesOfSrc(id){ return rmkIndex()[String(id||"")] || []; }
function rmkSrcOf(v){ return isRemake(v) ? vid(v.sourceVideoId) : null; }
function rmkNoOf(v){ const s=rmkSrcOf(v); if(!s) return 0;
  return remakesOfSrc(s.id).findIndex(x=>x.id===v.id)+1; }
// v261（老闆指定）：「要讓接收到的人清楚知道這是要做二創（三創/四創/五創 以此類推）」——
// 原片本身算「一創」，它的第 1 支衍生版本就是「二創」、第 2 支是「三創」……
// 以此類推，所以中文序數要再 +1。中文數字只排到十五（這套系統一支片很難真的
// 二創超過十次），超過的話退回「第 N 創」，不要印出空字串。
const RMK_ORD_CN=["","一","二","三","四","五","六","七","八","九","十","十一","十二","十三","十四","十五"];
// n＝第幾支衍生版本（1 起算）；回傳給人看的「二創／三創／四創…」字樣。
function rmkOrdLabelOfN(n){ if(!n) return "";
  const ord=n+1; return ord<RMK_ORD_CN.length ? RMK_ORD_CN[ord]+"創" : "第"+ord+"創"; }
function rmkOrdLabel(v){ return rmkOrdLabelOfN(rmkNoOf(v)); }
// 最後一次二創是誰剪的。建議選單的「上次誰剪」要看這個，不是原片的剪輯 ——
// 要排下一次的人想知道的是「上一次交給誰」，不是半年前第一次是誰剪的。
// 「上次誰剪」跟「上次二創幾成」必須是**同一個人、同一支**。
// 第一版分成兩個函式各自取，畫面上就出現「巧芸　上次二創 50%」——
// 那 50% 是陳鋒剪的，巧芸那支還在剪。同一格裡兩個數字指到不同的人，看的人一定誤會。
// 所以：有成績的話，人跟數字都取**最近一支有成績的**；都還沒有成績，就只顯示
// 最近被指派的那個人、不給數字（沒有數字不等於零）。
function rmkLastCut(v){
  const ks=remakesOfSrc(v&&v.id);
  for(let i=ks.length-1;i>=0;i--){
    const c=rmkCompare(ks[i]);
    if(c.r!=null) return {who:rmkEditorOf(ks[i]), c};
  }
  const done=ks.filter(k=>rmkEditorOf(k));
  const k=done[done.length-1];
  return {who: k?rmkEditorOf(k):String((v&&(v.editor||v.claimedBy))||""), c:null};
}
function rmkLastEditor(v){ return rmkLastCut(v).who; }
// 老闆問的四件事之一是「要不要再次剪這一支」——
// 上次剪出來只有原本的兩成，跟上次剪得比原本還好，是兩個完全不同的決定。
function rmkLastResult(v){ return rmkLastCut(v).c; }
// 原片第一則貼文到今天幾天。比值旁邊一定要寫這個數字。
// 老闆選的是「照算，也拿來排剪輯」—— 那就更要把年齡擺出來：原片累積了 155 天、
// 二創才跑 30 天，比值天生就難看。看得到年齡，才分得出「這個剪輯不行」
// 還是「這支本來就比得不公平」。
function rmkSrcAgeDays(v){
  const ats=((v&&v.metrics)||[]).map(m=>String((m||{}).postAt||"").slice(0,10)).filter(Boolean).sort();
  if(!ats.length) return null;
  return Math.round((new Date(today+"T00:00:00")-new Date(ats[0]+"T00:00:00"))/864e5);
}
// 二創比原片幾成。回 null＝其中一邊還沒有數字 ——
// 沒有數字不等於零，也不等於中等（v200 那個 0.5 百分位就是這樣來的）。
function rmkRatio(k){ const s=rmkSrcOf(k); if(!s) return null;
  const a=vidViews(s); if(!a) return null;
  const b=vidViews(k); if(!b) return null;
  return b/a; }
// 二創要掛在誰底下。二創的二創一律掛回**原片** ——
// 成效永遠拿原片當基準；鏈子一節一節接下去，「比原本好還是壞」會越比越糊塗
// （第 3 版比第 2 版好 8%、第 2 版比原片差 60%，那第 3 版到底行不行？）。
function rmkPlanTarget(v){ return isRemake(v) ? (vid(v.sourceVideoId)||v) : v; }
function rmkStagePill(k){
  if(dispStage(k)==="待審核") return `<span class="pill wa" style="font-size:10px">待審核</span>`;
  if(k.published||k.stage==="已完成"||k.stage==="已上片") return `<span class="pill ok" style="font-size:10px">完成</span>`;
  if(k.stage==="剪輯中") return `<span class="pill wa" style="font-size:10px">剪輯中</span>`;
  return `<span class="pill" style="font-size:10px">${k.claimedBy?"待剪":"等他收到"}</span>`;
}

// ── 排二創：排上片日期 ＋ 取新片名 ＋ 指定剪輯 ───────────────────────
// 這三格全是必填。少任何一格，這支片就會卡在某個沒有人會看的地方：
// 沒日期＝月曆上看不到；沒片名＝清單上跟原片長得一模一樣；沒指定人＝沒有人知道該他剪。
function openRmkPlan(sourceId){
  if(dbBlocked()) return;
  if(!canPlanRemake()){ toast("只有管理員／經理人可以排二創",true); return; }
  const s0=vid(sourceId);
  if(!s0){ toast("找不到這支影片",true); return; }
  const s=rmkPlanTarget(s0);
  const eds=(STATE.users||[]).filter(u=>u.role==="editor").map(u=>u.name);
  if(!eds.length){ toast("成員名單裡還沒有剪輯可以指派",true); return; }
  const done=remakesOfSrc(s.id);
  const nextOrd=rmkOrdLabelOfN(done.length+1);
  const hist=done.length?`<div class="muted" style="font-size:12px;margin-top:10px;line-height:1.8">
      這支已經二創過 ${done.length} 次：<br>${done.map((k,i)=>
        `${i+1}. （${esc(rmkOrdLabelOfN(i+1))}）${esc(zhTW(k.name||""))}・${esc(k.editor||k.claimedBy||k.assignedTo||"")}・${
          esc(String(k.scheduledDate||"").slice(0,10))||"沒排日期"}`).join("<br>")}</div>`:"";
  const copy=String(s.videoCopy||"");
  showModal("排二創："+zhTW(vidTitle(s)), `
    <div class="muted" style="font-size:13px;line-height:1.7">
      <b style="color:var(--text)">這次排的是「${esc(nextOrd)}」</b>——排好之後這支會出現在指定剪輯的「每日工作」，
      上面會清楚標著「${esc(nextOrd)}」，他按 <b>認領開始剪</b> 才算拿到舊片素材、
      才開始計剪片天數。剪完存回同一個資料夾，走原本的審片、上片流程。
    </div>
    <div class="card" style="background:var(--panel2);margin-top:10px">
      <div style="font-size:13px"><b>原毛片名</b>　${esc(zhTW(s.rawName||s.name||""))||'<span class="muted">—</span>'}</div>
      <div style="font-size:13px;margin-top:4px"><b>原始腳本</b>　${
        esc(zhTW(copy.slice(0,60)))||'<span class="muted">—</span>'}${copy.length>60?"…":""}</div>
      <div class="muted" style="font-size:11px;margin-top:6px">
        這兩樣二創不會動到，也鎖起來不給改 —— 改掉就對不回原片，成效沒辦法前後比。</div>
    </div>
    <label style="margin-top:10px">新的片名 <span class="muted" style="font-weight:400">（這次二創要用的名字）</span></label>
    <input id="rp_name" placeholder="例：${esc(zhTW(String(s.name||s.rawName||"").slice(0,12)))}－二創${done.length+1}">
    <label style="margin-top:10px">上片日期</label>
    <input type="date" id="rp_date">
    <label style="margin-top:10px">指定剪輯</label>
    <select id="rp_editor"><option value="">請選一個人</option>${
      eds.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join("")}</select>
    ${hist}`, async ()=>{
    const name=zhTW(val("rp_name").trim());
    const date=String(val("rp_date")||"").slice(0,10);
    const who=String(val("rp_editor")||"").trim();
    if(!name){ toast("要先取一個新的片名",true); return false; }
    if(!date){ toast("要先排上片日期",true); return false; }
    if(!who){ toast("要指定一個剪輯",true); return false; }
    const rec=newVideoRecord({
      channel:RMK_CH, sourceVideoId:s.id, lib:"",            // 殼一律放影片庫A，理由見上面那段
      rawName:String(s.rawName||s.name||""),                 // 原毛片名沿用，鎖住不給改
      name,                                                  // 新片名（排片人現取）
      videoCopy:String(s.videoCopy||""),                     // 口播稿是同一支片的，沿用
      driveFolder:String(s.driveFolder||"").trim(),          // 剪完存回同一個資料夾
      products:(s.products||[]).filter(p=>p&&p.name).map(p=>({name:p.name,price:p.price||"",salePrice:p.salePrice||"",link:p.link||""})),
      productUrl:s.productUrl||"", mainType:s.mainType||"", source:s.source||"",
      tags:(s.tags||[]).slice(), subTag:(s.tags||[])[0]||"",
      platforms:(s.platforms||[]).slice(),                   // 成效歸戶靠「上片日期＋帳號」，平台先跟著原片
      stage:"待處理", assignedTo:who, scheduledDate:date });
    const ok=await write("POST","/api/videos",{video:rec}, "已排給 "+who+"："+date+" 上片");
    if(ok) render();
    return ok!==false;
  });
}

// ── 原片視窗的「二創」卡：第幾次、誰剪的、排哪天、比原片如何 ─────────
function rmkVersionsCard(v){
  if(!v||!v.id) return "";
  if(isRemake(v)) return lineBackToSourceCard(v,
    {head:"原片（這支是它的二創）", tail:rmkOrdLabel(v)+"（第 "+rmkNoOf(v)+" 次）"});
  const kids=remakesOfSrc(v.id); if(!kids.length) return "";
  const age=rmkSrcAgeDays(v), sv=vidViews(v);
  const rows=kids.map((k,i)=>{ const c=rmkCompare(k);
    return `<tr>
      <td data-label="第幾次">${i+1}</td>
      <td data-label="片名"><a href="javascript:void(0)" onclick="${vidOpenFn(k)}">${esc(zhTW(k.name||k.rawName||""))}</a></td>
      <td data-label="剪輯">${esc(k.editor||k.claimedBy||k.assignedTo||"")||'<span class="muted">—</span>'}</td>
      <td data-label="狀態">${rmkStagePill(k)}</td>
      <td data-label="上片日">${esc(String(k.scheduledDate||"").slice(0,10))||'<span class="muted">—</span>'}</td>
      <td data-label="觀看">${vidViews(k)?num(vidViews(k)):'<span class="muted">—</span>'}</td>
      <td data-label="比原片">${c.r==null?'<span class="muted">—</span>'
        :`<b>${pctTxt(c.r)}</b>${c.basis==="same"?`<span class="muted" style="font-size:11px">　同齡 ${RMK_CMP_DAYS} 天</span>`:""}`}</td></tr>`;
  }).join("");
  const allSame=kids.length>0 && kids.every(k=>rmkCompare(k).basis==="same");
  return `<div class="card" style="background:var(--panel2)"><b>二創（${kids.length}）</b>
    <span class="muted" style="font-size:12px">原片 ${sv?num(sv)+" 觀看":"還沒有成效數字"}${
      age!=null?"・上片 "+age+" 天":""}</span>
    <table class="responsive" style="margin-top:8px"><thead><tr><th>第幾次</th><th>片名</th><th>剪輯</th><th>狀態</th><th>上片日</th><th>觀看</th><th>比原片</th></tr></thead>
    <tbody>${rows}</tbody></table>
    ${(()=>{ const t=rmkTrend(v); if(!t) return "";
      return `<div style="margin-top:8px;font-size:12.5px">
        <b>${t.vals.map(x=>pctTxt(x)).join(" → ")}</b>${
          t.read?`<span class="muted">　${esc(t.read)}</span>`
                :`<span class="muted">　有高有低，還看不出是題材還是剪輯</span>`}</div>`; })()}
    ${(!allSame&&age!=null&&age>60)?`<div class="muted" style="font-size:11px;margin-top:6px">
      ⚠ 原片那個數字是 ${age} 天累積來的，二創才剛開始跑 —— 比值天生偏低，看的時候要把這件事算進去。</div>`:""}
  </div>`;
}
// ── 同齡比較：有快照才算得出來 ───────────────────────────────────
// Meta 只給「到現在為止的累計」，所以原片（半年前上的）跟二創（上了 30 天）
// 的數字天生不同基準。後端從 v201 開始每次同步存一個點（metricsHist），
// 存滿之後這裡就能拿「原片第 30 天」對「二創第 30 天」。
// 老片補不回來 —— 那種只能用累計比，畫面上會標出原片幾天。
const RMK_CMP_DAYS=30;
function rmkHist(v){ return Array.isArray(v&&v.metricsHist)?v.metricsHist:[]; }
// 這支片「上片後第 n 天」的觀看。每天一個點（v226 起），所以取第一個 age>=n 的點。
// ⚠️ 要**每一則貼文都有**那個點才算數：一支片在兩個帳號各發一次，只拿到其中
//    一則的數字就去比，等於拿半支片比整支片 —— 那比沒有數字更糟。
function rmkViewsAtAge(v, n){
  const post={}; ((v&&v.metrics)||[]).forEach(m=>{
    const pid=String((m||{}).postId||""); const pa=String((m||{}).postAt||"").slice(0,10);
    if(pid&&pa) post[pid]=pa; });
  const ids=Object.keys(post); if(!ids.length) return null;
  const best={};
  rmkHist(v).forEach(h=>{
    const pid=String((h||{}).postId||""), d=String((h||{}).d||"").slice(0,10);
    if(!post[pid]||!d) return;
    const age=Math.round((new Date(d+"T00:00:00")-new Date(post[pid]+"T00:00:00"))/864e5);
    if(age<n) return;
    if(best[pid]==null||age<best[pid].age) best[pid]={age, views:+h.views||0};
  });
  if(Object.keys(best).length!==ids.length) return null;   // 有貼文還沒跑到第 n 天
  return ids.reduce((s,pid)=>s+best[pid].views, 0);
}
// 這一支二創跟原片怎麼比。回 {r, basis, age}：
//   basis="same"＝兩邊都有第 30 天的數字，這個比值是真的
//   basis="total"＝只能拿累計比，age 就是原片累積了幾天（一定要寫出來）
function rmkCompare(k){
  const s=rmkSrcOf(k);
  if(!s) return {r:null, basis:"", age:null};
  const a=rmkViewsAtAge(s,RMK_CMP_DAYS), b=rmkViewsAtAge(k,RMK_CMP_DAYS);
  if(a&&b) return {r:b/a, basis:"same", age:null};
  return {r:rmkRatio(k), basis:"total", age:rmkSrcAgeDays(s)};
}
function rmkBasisNote(c){
  if(c.basis==="same") return "同齡 "+RMK_CMP_DAYS+" 天";
  return c.age!=null ? ("原片累積 "+c.age+" 天") : "";
}

// ── 剪輯二創成效：「你能不能比原本更好」──────────────────────────
// 老闆：「剪輯成效一定是前原本來比較，因為我們會選出來都是比較好的，所以二剪要看的
//        是，你能不比原本更好，如果是合理衰退，比例多少合不合理，跟其他剪輯比的是
//        這個（好的東西給誰剪是浪費的感覺，這樣分配的人才知道怎麼配，或是有人剪很快，
//        但都亂剪）。」
function rmkShells(){ return (STATE.videos||[]).filter(isRemake); }
function rmkEditorOf(k){ return String((k&&(k.editor||k.claimedBy||k.assignedTo))||""); }
// 用中位數不用平均：一支爆片就能把一個人的平均拉到天上，那不叫穩定。
function rmkMedian(a){
  if(!a.length) return null;
  const s=a.slice().sort((x,y)=>x-y), m=s.length>>1;
  return s.length%2 ? s[m] : (s[m-1]+s[m])/2;
}
function rmkEditorStats(){
  const by={};
  rmkShells().forEach(k=>{
    const n=rmkEditorOf(k); if(!n) return;
    const o=by[n]||(by[n]={name:n, rs:[], ages:[], pend:0});
    const c=rmkCompare(k);
    if(c.r==null){ o.pend++; return; }      // 還沒有數字：算在「進行中」，不進比值
    o.rs.push(c.r);
    const a=rmkSrcAgeDays(rmkSrcOf(k)); if(a!=null) o.ages.push(a);
  });
  return Object.keys(by).map(n=>{ const o=by[n];
    return Object.assign(o, { n:o.rs.length, med:rmkMedian(o.rs),
      best:o.rs.length?Math.max.apply(null,o.rs):null,
      worst:o.rs.length?Math.min.apply(null,o.rs):null,
      age:o.ages.length?Math.round(o.ages.reduce((a,b)=>a+b,0)/o.ages.length):null }); })
    .sort((a,b)=>(b.med==null?-1:b.med)-(a.med==null?-1:a.med));
}
const pctTxt=(r)=>Math.round(r*100)+"%";
let RMK_LIST_OPEN=false;
function rmkListToggle(){ RMK_LIST_OPEN=!RMK_LIST_OPEN; render(); }
// ── 進行中的二創：排下去了、還沒上片的那幾支 ────────────────────────
// 排片人排完就看不到後續了，這張卡就是給他看的：交出去幾天了、對方收了沒。
// 「等他收到」卡最久的那幾支最值得看 —— 排了沒人收，等於沒排。
function rmkWipCard(){
  const wip=rmkShells().filter(k=>!(k.published||k.stage==="已上片"))
    .sort((a,b)=>String(a.scheduledDate||"9999").localeCompare(String(b.scheduledDate||"9999")));
  if(!wip.length) return "";
  const rows=wip.map(k=>{ const s=rmkSrcOf(k);
    const d=String(k.scheduledDate||"").slice(0,10);
    const left=d?Math.round((new Date(d+"T00:00:00")-new Date(today+"T00:00:00"))/864e5):null;
    const gotAt=String(k.claimedAt||"").slice(0,10);
    const days=gotAt?Math.round((new Date(today+"T00:00:00")-new Date(gotAt+"T00:00:00"))/864e5):null;
    return `<tr style="cursor:pointer" onclick="${vidOpenFn(k)}">
      <td data-label="二創"><a href="javascript:void(0)">${esc(zhTW(k.name||k.rawName||""))}</a></td>
      <td data-label="原片">${s?esc(zhTW(vidTitle(s))):'<span class="muted">原片不見了</span>'}</td>
      <td data-label="剪輯">${esc(rmkEditorOf(k))||'<span class="muted">—</span>'}</td>
      <td data-label="狀態" class="pr-k">${rmkStagePill(k)}${
        days!=null?`<span class="muted" style="font-size:11px">　剪 ${days} 天</span>`:""}</td>
      <td data-label="上片日" class="pr-k">${d?esc(d):'<span class="muted">—</span>'}${
        left==null?"":`<span class="muted" style="font-size:11px">　${
          left>0?("還有 "+left+" 天"):(left===0?"就是今天":("過了 "+(-left)+" 天"))}</span>`}</td></tr>`;
  }).join("");
  const late=wip.filter(k=>!k.claimedBy && String(k.scheduledDate||"")<=today).length;
  return `<div class="card"><b>進行中的二創（${wip.length}）</b>
    <span class="muted" style="font-size:12px">排下去了、還沒上片的</span>
    ${late?`<div class="muted" style="font-size:12px;margin-top:6px;color:var(--red)">
      ⚠ 其中 ${late} 支上片日到了還沒人按「收到」—— 排了沒人收，等於沒排</div>`:""}
    <div class="${wip.length>10?'vidscroll':''}" style="margin-top:8px">
    <table class="responsive perfrank"><colgroup><col><col><col><col class="pr-k"><col class="pr-k"></colgroup>
    <thead><tr><th>二創</th><th>原片</th><th>剪輯</th><th>狀態</th><th>上片日</th></tr></thead>
    <tbody>${rows}</tbody></table></div></div>`;
}
// ── 二創：自己一頁（v203）──────────────────────────────────────────
// 老闆：「我這裡是新的頁面新的表單，跟原本的大流量不要有關係，未來這邊用的順手了，
//        我會直接把大流量那一整頁直接刪掉」
//        「現在舊的那一個大流量頁面，那邊的資料不是那麼準確」
//
// 二創本來掛在「大流量影片」那一頁上（建議卡）跟「影片成效」那一頁上（剪輯成效）。
// 那一頁是過渡期的東西 —— 以前沒進系統的舊片直接建檔放那裡，欄位是人工填的，
// 資料本來就不準；成效引擎接起來之後它就沒有存在的必要了。
// 二創長在它上面的話，那一頁一刪，二創就跟著陪葬。
//
// ⚠️ 「大流量」這件事本身（找出高流量的片拿來再用）是核心，沒有被移除 ——
//    二創建議的候選池照樣含大流的片（公司做過的 5 次二創全部都在大流）。
//    搬走的只是**畫面**，不是資料。
function rmkPerfCard(){
  const shells=rmkShells(); if(!shells.length) return "";
  const st=rmkEditorStats();
  const rows=st.map(o=>`<tr>
      <td data-label="剪輯">${esc(o.name)}</td>
      <td data-label="有數字的" class="pr-k">${o.n} 支${o.pend?`<span class="muted" style="font-size:11px">　進行中 ${o.pend}</span>`:""}</td>
      <td data-label="比原片（中位數）" class="pr-v">${o.med==null?'<span class="muted">—</span>':"<b>"+pctTxt(o.med)+"</b>"}</td>
      <td data-label="最好" class="pr-v">${o.best==null?'<span class="muted">—</span>':pctTxt(o.best)}</td>
      <td data-label="最差" class="pr-v">${o.worst==null?'<span class="muted">—</span>':pctTxt(o.worst)}</td>
      <td data-label="他分到的原片" class="pr-v">${o.age==null?'<span class="muted">—</span>':"平均 "+o.age+" 天"}</td></tr>`).join("");
  const list=shells.slice().sort((a,b)=>String(b.scheduledDate||"").localeCompare(String(a.scheduledDate||"")))
    .map(k=>{ const s=rmkSrcOf(k), c=rmkCompare(k), note=rmkBasisNote(c);
      return `<tr style="cursor:pointer" onclick="${vidOpenFn(k)}">
      <td data-label="原片">${s?esc(zhTW(vidTitle(s))):'<span class="muted">原片不見了</span>'}</td>
      <td data-label="二創"><a href="javascript:void(0)">${esc(zhTW(k.name||k.rawName||""))}</a></td>
      <td data-label="剪輯">${esc(rmkEditorOf(k))||'<span class="muted">—</span>'}</td>
      <td data-label="狀態" class="pr-k">${rmkStagePill(k)}</td>
      <td data-label="上片日" class="pr-k">${esc(String(k.scheduledDate||"").slice(0,10))||'<span class="muted">—</span>'}</td>
      <td data-label="原片觀看" class="pr-v">${s&&vidViews(s)?num(vidViews(s)):'<span class="muted">—</span>'}</td>
      <td data-label="二創觀看" class="pr-v">${vidViews(k)?num(vidViews(k)):'<span class="muted">—</span>'}</td>
      <td data-label="比原片" class="pr-v">${c.r==null?'<span class="muted">還沒有數字</span>'
        :`<b>${pctTxt(c.r)}</b>${note?`<span class="muted" style="font-size:11px">　${esc(note)}</span>`:""}`}</td></tr>`; }).join("");
  const anySame=shells.some(k=>rmkCompare(k).basis==="same");
  return `<div class="card"><b>剪輯二創成效</b>
    <span class="muted" style="font-size:12px">比值＝二創觀看 ÷ 原片觀看；用中位數排（一支爆片不代表穩定）</span>
    <div class="${st.length>10?'vidscroll':''}" style="margin-top:8px">
    <table class="responsive perfrank"><colgroup><col><col class="pr-k"><col class="pr-v"><col class="pr-v"><col class="pr-v"><col class="pr-v"></colgroup>
    <thead><tr><th>剪輯</th><th>有數字的</th><th>比原片（中位數）</th><th>最好</th><th>最差</th><th>他分到的原片</th></tr></thead>
    <tbody>${rows||'<tr><td colspan="6" class="muted">還沒有二創有成效數字</td></tr>'}</tbody></table></div>
    ${anySame?"":`<div class="muted" style="font-size:11px;margin-top:6px">
      ⚠ 現在的比值是拿<b>累計</b>算的：原片累積了好幾個月，二創才跑幾週，比值天生偏低。
      「他分到的原片」那一欄就是在講這件事 —— 有人平均分到 150 天的老片，比值難看不一定是他的問題。
      系統從現在開始存每天一個點，等新片累積兩三個月，就會自動換成「同齡 ${RMK_CMP_DAYS} 天對 ${RMK_CMP_DAYS} 天」。</div>`}
    <button class="btn sm" style="margin-top:8px" onclick="rmkListToggle()">${
      RMK_LIST_OPEN?"收起每一支":`看每一支二創（${shells.length}）`}</button>
    ${RMK_LIST_OPEN?`<div class="${shells.length>10?'vidscroll':''}" style="margin-top:8px">
    <table class="responsive perfrank"><colgroup><col><col><col><col class="pr-k"><col class="pr-k"><col class="pr-v"><col class="pr-v"><col class="pr-v"></colgroup>
    <thead><tr><th>原片</th><th>二創</th><th>剪輯</th><th>狀態</th><th>上片日</th><th>原片觀看</th><th>二創觀看</th><th>比原片</th></tr></thead>
    <tbody>${list}</tbody></table></div>`:""}
  </div>`;
}

// 原片的「原毛片名／原始片名」該不該鎖。
// 老闆：「原始腳本名和原毛片名禁止修改」。鎖的理由不只是規矩 ——
// 成效是拿這些欄位去跟平台貼文比對的，改掉名字＝那支片的成效整批對不回來。
// 這支**自己**出去過沒有（上片日到了／已經上片）。
// 不看它的二創 —— 鎖的理由是「平台上已經有這支的貼文在對比成效」，那是它自己的事。
function rmkSelfAired(v){
  if(!v) return false;
  if(v.published || v.stage==="已上片") return true;
  const d=String(v.scheduledDate||"").slice(0,10);
  if(d && d<=today) return true;
  return ((v.usageHistory)||[]).some(u=>{
    const x=String((u||{}).date||"").slice(0,10); return !!x && x<=today; });
}
function rmkNameLock(v){
  if(!v) return "";
  // 老闆：「鎖死，是在影片上架日過後再鎖，以免要修改。」
  // 上片之前名字怎麼改都沒關係 —— 平台上還沒有這支片的貼文，沒有東西會對不上，
  // 而那正是最需要能改的時候（打錯字、片名臨時要換）。
  // 上片日過了才鎖：那時候成效已經靠這幾個欄位在比對，改掉就整批對不回來。
  if(!rmkSelfAired(v)) return "";
  if(isRemake(v)) return "這支二創已經上片，原始片名鎖起來 —— 改掉就對不回原片了";
  if(v.id && remakesOfSrc(v.id).length) return "這支已經上片、而且有二創，原始片名鎖住 —— 改掉成效會對不回來";
  return "";
}
// 一支片被二創好幾次之後，是「題材到頂了」還是「某個人剪壞」——
// 老闆：「如果已經剪了二創 3 次，每次都退步，那就話題不行了，還是剪輯爛。」
// 兩者的形狀不一樣：題材到頂是**一路往下**，剪輯問題是**同一支片有高有低**。
// 形狀不明顯就只把數字排出來，不下判斷（兩三個點本來就撐不起結論）。
function rmkTrend(v){
  const rs=remakesOfSrc(v&&v.id).map(k=>({k, c:rmkCompare(k)})).filter(x=>x.c.r!=null);
  if(rs.length<2) return null;
  const vals=rs.map(x=>x.c.r);
  const hi=Math.max.apply(null,vals), lo=Math.min.apply(null,vals);
  const people=new Set(rs.map(x=>rmkEditorOf(x.k)).filter(Boolean));
  let read="";
  if(rs.length>=3 && vals.every((x,i)=>i===0||x<vals[i-1]))
    read="每一次都比上一次差 —— 比較像這個題材到頂了，不是哪個人剪壞";
  else if(people.size>1 && hi>=0.5 && hi>=lo*1.8)
    read="同一支片，有人剪到 "+pctTxt(hi)+"、有人只剩 "+pctTxt(lo)+" —— 差在剪輯，不是題材";
  return {rows:rs, vals, read};
}

// ===== meta成效：平台總覽 → 影片排行(帶貨/剪輯) → 點影片看跨平台；商品排行 =====
// v202 改名：分頁本來叫「影片流量」，頁面標題卻寫「平台成效」—— 同一頁兩個名字。
// 老闆：「影片流量這個名字不好，不明意義」。三處（分頁、標題、權限表）統一成「影片成效」。
// 影片視窗裡那張卡照舊叫「平台成效」—— 那是「這一支片在各平台的成績」，是另一件事。
let PERF_PLAT=null;   // 選中的平台（null＝全部平台）
let PERF_KIND=null;   // 選中的類型（null＝全部；值是 mainType，或 "（沒標）"）
function perfSetPlat(p){ PERF_PLAT=(PERF_PLAT===p)?null:p; render(); }
function perfSetKind(k){ PERF_KIND=(PERF_KIND===k)?null:k; render(); }
function num(n){ return (+n||0).toLocaleString(); }
// ── 商品的身分（v205）────────────────────────────────────────────────
// 老闆：「點商品，我要能看到有什麼影片賣過這個商品（用相同官網連結為主）。」
//
// 連結才是商品的身分證 —— 同一個東西會被寫成好幾種名字，連結不會。
// ⚠️ 我一開始跟老闆說「217 個商品要有人去填連結」，那是**錯的** ——
//    影片上早就有 productUrl 了，158 支填了，而且長成
//    https://www.tzgrotw.tw/products/<商品名>，商品名就在網址裡。老闆說得對。
//
// 所以連結按這個順序找，全部**現算**、不寫進資料庫（跟 vidType 一樣，舊資料自己會修正）：
//   ① 商品自己的 link 欄位（人明確填的，最準）
//   ② 這支片的 productUrl，而且**這支片只有一個商品** —— 那就是它，不用比名字
//   ③ 這支片有好幾個商品 → 只有網址裡那段名字跟它一模一樣才算（比錯比不比更糟）
// 正式資料實測：② 有 100 支、③ 再多 6 支，共 106 支不用任何人填就連得上。
//
// ⚠️ 不要「聰明地」把名字正規化後模糊比對：實測 217 個商品名裡只有 2 組寫法接近，
//    而那 2 組（925銀誕生石寶寶吊墜／18K金誕生石寶寶吊墜）是**不同材質的不同商品**，
//    合併反而錯。網址裡也有「天然鉍晶體 vs 橄欖石黑碧璽｜裸石」這種根本不同的，
//    模糊比對只會把它們黏在一起。
// 網址拿來「看」的樣子：中文解碼回來。⚠️ 只用在顯示，href 一律用原樣。
function prettyUrl(u){ try{ return decodeURIComponent(String(u||"")); }catch(e){ return String(u||""); } }
function prodPageName(url){
  const u=String(url||"").split("#")[0].split("?")[0].replace(/\/+$/,"");
  const i=u.indexOf("/products/");
  if(i<0) return "";                       // 分類頁（/categories/…）不算商品頁
  try{ return decodeURIComponent(u.slice(i+10)); }catch(e){ return u.slice(i+10); }
}
function prodLink(p, v){
  const own=String((p&&p.link)||"").trim();
  if(/^https?:\/\//i.test(own)) return own;
  const url=String((v&&v.productUrl)||"").trim();
  if(!/^https?:\/\//i.test(url) || !prodPageName(url)) return "";
  const ps=((v&&v.products)||[]).filter(x=>x&&String(x.name||"").trim());
  if(ps.length===1) return url;                                   // 只有一個商品，那就是它
  return prodPageName(url).trim()===String((p&&p.name)||"").trim() ? url : "";
}
// 網址正規化：尾巴的 / 、查詢字串、# 片段都不算身分的一部分
// （同一頁常被複製成好幾種形狀）。中文有沒有編碼過也要一致。
function prodUrlKey(u){
  const s=String(u||"").split("#")[0].split("?")[0].replace(/\/+$/,"");
  if(!s) return "";
  let d=s; try{ d=decodeURIComponent(s); }catch(e){}
  return d.toLowerCase();
}

// ── 商品主檔（v206）──────────────────────────────────────────────────
// 老闆：「很有可能官網會變更…若是以後官網的連結失去了，可能官網的商品下架了，
//        但是已經建檔的排序名單我還是希望能夠找得到、能夠在上面，只是可以註明
//        已下架，讓我可以再次新增商品再次販售，然後可以保持是同一個連貫的紀錄。」
//
// 他戳到 v205 的弱點：我把**連結當成商品的身分證**，而連結會變。
// 連結一換，系統就當成新商品，舊紀錄接不起來 —— 正是他擔心的事。
// 身分不能是會變的東西，只能是一個不會變的編號。
//
// ⚠️ products 這個集合**早就存在**（選品配對 v138 建的，v175 把工作台整頁拿掉、
//    集合留著，正式資料只有 2 筆測試資料）。rules 與備份清單也早就涵蓋 ——
//    所以是接上去，不是另開一個。欄位沿用既有的 name/sku/officialUrl/
//    shoplineLink/image，再加 aliases／oldUrls／status／offAt。
//
// ⚠️ **影片那邊不加 pid**。主檔的「現用名字＋別名」和「現用連結＋舊連結」
//    已經足夠把影片認回來了，不必去動一百多筆影片文件。
//    換連結＝把舊的推進 oldUrls；改名＝把舊的推進 aliases；合併＝把另一筆的
//    名字與連結全部收過來再刪掉它 —— 三個動作都只寫主檔那一筆。
function prodAll(){ return (STATE&&STATE.products)||[]; }
function prodById(id){ return prodAll().find(x=>x&&x.id===id)||null; }
function prodIsOff(m){ return !!(m && m.status==="off"); }
function prodNames(m){ return [String((m&&m.name)||"").trim()].concat(((m&&m.aliases)||[]).map(x=>String(x||"").trim())).filter(Boolean); }
function prodUrls(m){ return [String((m&&m.officialUrl)||"").trim()].concat(((m&&m.oldUrls)||[]).map(x=>String(x||"").trim())).filter(Boolean); }

// ── 選品清單（v210 / A-1）：先做資料形狀，畫面在 A-2 ──────────────────
//
// 老闆要的流程：設計師從官網挑商品 → 一次貼十條網址 → 系統抓回名稱／照片／價格。
// 這一段是那些網址進資料庫**之前**的規矩，全部是純函式，測得到也測得準。
//
// ⚠️ 為什麼要正規化網址：它是整條「選品 → 影片 → 投廣 → 算錢」的身分證。
//    同一個商品貼成兩種寫法就會變成兩列，這個品的營收從此被拆成兩半。

// 網址正規化：去掉追蹤參數與錨點、統一小寫網域、砍掉尾斜線。
// 路徑大小寫**不動** —— Shopline 的網址帶中文，動了就對不回去。
function shopUrlNorm(u){
  const s=String(u||"").trim();
  if(!s) return "";
  const m=s.match(/^(https?:)\/\/([^/?#]+)([^?#]*)/i);
  if(!m) return "";
  const path=String(m[3]||"").replace(/\/+$/,"");
  return m[1].toLowerCase()+"//"+m[2].toLowerCase()+path;
}
// 只收單一商品頁。實測現有 166 支影片貼的網址，只有 125 支是 /products/，
// 其餘是分類頁（15）、活動頁（26）、首頁（1）—— 那些對不回單一商品，
// 收進來就是讓後面的 ROAS 出現「賣了八萬但不知道是哪個商品」。
function isShopProductUrl(u){
  const s=shopUrlNorm(u);
  return !!s && /\/products\/[^/]+$/i.test(s);
}
// 把貼上的一整段文字拆成網址。一行一個是主要寫法，但從 Excel 或聊天室
// 複製過來常常夾著空白、逗號、引號，所以用「抓出所有 http 開頭的東西」而不是逐行切。
function parseUrlLines(text){
  const hits=String(text||"").match(/https?:\/\/[^\s,、"'<>）)]+/gi)||[];
  const out=[], seen=new Set();
  hits.forEach(h=>{ const n=shopUrlNorm(h); if(!n||seen.has(n)) return; seen.add(n); out.push(n); });
  return out;
}
// 台灣時間的「這個月」。跟 today 同一個基準，不要各算各的。
function curMonth(){ return String(today||"").slice(0,7); }
// 這個商品被選過的月份紀錄。picks 是陣列，**商品永遠只有一列** ——
// 同一個品十月選一次、十二月又選一次，是同一列上多一筆 pick。
function prodPicks(p){ return Array.isArray(p&&p.picks) ? p.picks.filter(x=>x&&x.month) : []; }
function prodPickedIn(p, ym){ return prodPicks(p).some(x=>x.month===ym); }
function prodPickMonths(p){ return [...new Set(prodPicks(p).map(x=>x.month))].sort().reverse(); }
// 價格是區間不是單一數字：實測一頁有 4 款，售價 990／3,000／3,500。
function prodPriceText(p, lo, hi){
  const a=+((p||{})[lo]), b=+((p||{})[hi]);
  if(!isFinite(a)||!a) return "";
  const n=(x)=>"NT$"+Math.round(x).toLocaleString();
  return (isFinite(b)&&b&&b!==a) ? (n(a)+"～"+n(b)) : n(a);
}
function prodSaleText(p){ return prodPriceText(p,"priceMin","priceMax"); }
function prodListText(p){ return prodPriceText(p,"listMin","listMax"); }
// 連結→主檔、名字→主檔。快取靠陣列身分認（跟 rmkIndex 同一招）。
let PDX=null, PDX_SRC=null;
function prodIndex(){
  const a=prodAll();
  if(PDX && PDX_SRC===a) return PDX;
  const byUrl={}, byName={};
  a.forEach(m=>{ if(!m||!m.id) return;
    prodUrls(m).forEach(u=>{ const k=prodUrlKey(u); if(k && !byUrl[k]) byUrl[k]=m; });
    prodNames(m).forEach(n=>{ if(n && !byName[n]) byName[n]=m; }); });
  PDX={byUrl, byName}; PDX_SRC=a; return PDX;
}
// 這一筆商品屬於主檔的哪一個？連結優先（名字會被寫成好幾種寫法，連結不會）。
function prodMasterOf(p, v){
  const ix=prodIndex();
  const u=prodUrlKey(prodLink(p, v));
  if(u && ix.byUrl[u]) return ix.byUrl[u];
  return ix.byName[String((p&&p.name)||"").trim()] || null;
}
function prodKey(p, v){
  const m=prodMasterOf(p, v);
  if(m) return "m:"+m.id;                 // 建檔了就用編號 —— 連結怎麼換都接得起來
  const u=prodLink(p, v);
  if(!u) return "n:"+String((p&&p.name)||"").trim();
  return "u:"+prodUrlKey(u);
}
// 點商品 → 哪些影片賣過它
function openProdVids(key){
  const hits=[];
  allLibVideos().forEach(v=>{ if(v.deleted) return;
    (v.products||[]).forEach(p=>{ if(p&&p.name&&prodKey(p,v)===key) hits.push({v,p}); }); });
  const m=String(key||"").startsWith("m:") ? prodById(key.slice(2)) : null;
  if(!hits.length && !m){ toast("找不到這個商品的影片",true); return; }
  const names=[...new Set((m?prodNames(m):[]).concat(hits.map(h=>h.p.name)))];
  const link=(m&&String(m.officialUrl||"").trim())||(hits.map(h=>prodLink(h.p,h.v)).find(Boolean))||"";
  hits.sort((a,b)=>vidViews(b.v)-vidViews(a.v));
  const rows=hits.map(h=>{ const v=h.v, d=rmkAired(v);
    // ⚠️ v223（老闆回報「點下去跳不到影片」）：vidOpenFn(v) 回的已經是一段可以直接嵌進
    //    onclick 的程式碼（例如 editVideo('V1')），不是一個要塞進單引號裡的「值」——
    //    之前多包了一層 jsEsc()，把程式碼裡本來就有的單引號也跳脫成 \'，
    //    瀏覽器把 onclick 屬性編譯成函式時整段變成無效語法，點了自然沒反應
    //    （全站其他地方都是 onclick="${vidOpenFn(v)}"，不加 jsEsc，這裡是唯一一個包錯的）。
    return `<tr style="cursor:pointer" onclick="closeModal();${vidOpenFn(v)}">
      <td data-label="影片"><a href="javascript:void(0)">${esc(vidTitle(v))}</a>${rmkUsedBadge(v)}</td>
      <td data-label="剪輯">${esc(v.editor||v.claimedBy||"")||'<span class="muted">—</span>'}</td>
      <td data-label="最近出片">${d.length?esc(d[d.length-1]):'<span class="muted">還沒出</span>'}</td>
      <td data-label="觀看" class="pr-v">${vidViews(v)?`<b>${num(vidViews(v))}</b>`:'<span class="muted">—</span>'}</td>
      <td data-label="留言" class="pr-c">${vidViews(v)?num(vidComments(v)):''}</td>
      <td data-label="售價" class="pr-v">${h.p.salePrice?num(h.p.salePrice):(h.p.price?`<span class="muted">${num(h.p.price)}</span>`:'<span class="muted">—</span>')}</td></tr>`;
  }).join("");
  const total=hits.reduce((a,h)=>a+vidViews(h.v),0);
  showModal((m&&m.name)||names[0], `
    ${m?`<div class="muted" style="font-size:12px;margin-bottom:6px">商品編號 <b>${esc(m.id)}</b>${
        m.sku?`　貨號 ${esc(m.sku)}`:""}${
        prodIsOff(m)?` <span class="pill wa" style="font-size:10px">已下架${m.offAt?"（"+esc(String(m.offAt).slice(0,10))+"）":""}</span>`
                    :` <span class="pill ok" style="font-size:10px">在售</span>`}</div>`
      :`<div class="muted" style="font-size:12px;margin-bottom:6px">還沒建檔 —— 建了檔之後，官網換網址或下架都不會弄丟這段紀錄。</div>`}
    ${/* ⚠️ 同一個連結底下出現好幾個名字，有兩種可能，而且我們分不出來：
          ①同一個東西的不同寫法（那就對了，正是老闆要的合併）
          ②有人貼錯網址（正式資料上 90 個連結裡有 1 個是這種，其中一個商品名叫「十十十十」）
          分不出來就**不要猜**，把名字全列出來，讓看的人自己判斷、自己去修。 */''}
    ${names.length>1?`<div class="muted" style="font-size:12px;margin-bottom:4px">
       這個連結底下有 <b>${names.length}</b> 種商品名：${esc(names.join("、"))}<br>
       同一個東西的不同寫法就沒事；如果不是，表示有影片貼錯網址 —— 到那支片的「商品與導購」改掉。</div>`:""}
    ${/* 網址上的中文會被編碼成 %E5%80%AB… 一長串，貼在畫面上沒有人看得懂。
          連結本身照原樣用（解碼過的不一定連得過去），只有**顯示**的時候解碼。 */''}
    ${link?`<div style="margin-bottom:8px;word-break:break-all"><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(prettyUrl(link))} ↗</a></div>`
          :`<div class="muted" style="font-size:12px;margin-bottom:8px">找不到官網連結 —— 賣它的影片裡，${
              hits.some(h=>String(h.v.productUrl||"").trim())
                ? "有人填的是分類頁，或那支片有好幾個商品、認不出網址指的是哪一個。"
                : "沒有一支填了「商品頁網址」。"}<br>在影片的「商品與導購」補上網址之後，名字寫法不同的同一個商品就會自動合併成一列。</div>`}
    <div class="muted" style="font-size:13px;margin-bottom:6px"><b>${hits.length}</b> 支影片賣過它，觀看合計 <b>${num(total)}</b>（觸及，不是銷售）</div>
    <div class="${hits.length>10?'vidscroll':''}">
    <table class="responsive perfrank"><colgroup><col><col class="pr-e"><col class="pr-k"><col class="pr-v"><col class="pr-c"><col class="pr-v"></colgroup>
    <thead><tr><th>影片</th><th>剪輯</th><th>最近出片</th><th>觀看</th><th>留言</th><th>售價</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    ${prodAdminHTML(m, key, names, link)}`);
}
// 誰能動主檔：改錯會讓排行上兩個商品黏在一起，或一段歷史斷掉 —— 不是人人都該碰。
function canEditProducts(){ return !VIEW_AS && hasPerm("prod"); }
// 商品彈窗底下那一塊管理區。沒權限的人整塊看不到（看得到但按不動最讓人火大）。
function prodAdminHTML(m, key, names, link){
  if(!canEditProducts()) return "";
  const others=prodAll().filter(x=>x&&x.id&&(!m||x.id!==m.id))
    .sort((a,b)=>String(a.name||"").localeCompare(String(b.name||"")));
  if(!m){
    return `<div class="card" style="background:var(--panel2);margin-top:10px"><b>建檔</b>
      <div class="muted" style="font-size:12px;margin-top:4px;line-height:1.7">
        建檔之後這個商品就有一個**不會變的編號**。之後官網換網址、下架、重新上架，
        都只是改這一筆的內容 —— 排行上的紀錄一路連著，不會斷。</div>
      <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
        <input id="pd_new_name" value="${esc(names[0]||"")}" placeholder="商品名稱" style="flex:2;min-width:150px">
        <input id="pd_new_sku" placeholder="貨號（選填）" style="flex:1;min-width:100px">
      </div>
      <input id="pd_new_url" value="${esc(link)}" placeholder="官網連結（選填）" style="margin-top:6px">
      <div class="row" style="gap:8px;margin-top:8px">
        <button class="btn sm" onclick="prodCreate('${esc(jsEsc(key))}')">建檔</button>
        ${names.length>1?`<span class="muted" style="font-size:11px">其餘 ${names.length-1} 個寫法會存成別名，之後照樣認得回來</span>`:""}
      </div></div>`;
  }
  return `<div class="card" style="background:var(--panel2);margin-top:10px"><b>改商品資料</b>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
      <input id="pd_name" value="${esc(m.name||"")}" placeholder="商品名稱" style="flex:2;min-width:150px">
      <input id="pd_sku" value="${esc(m.sku||"")}" placeholder="貨號（選填）" style="flex:1;min-width:100px">
    </div>
    <input id="pd_url" value="${esc(m.officialUrl||"")}" placeholder="官網連結" style="margin-top:6px">
    <div class="muted" style="font-size:11px;margin-top:4px">
      改名字或換網址，舊的會自動留成別名／舊連結 —— 用舊寫法建檔的影片照樣認得回來。
      ${(m.aliases||[]).length?`<br>別名：${esc((m.aliases||[]).join("、"))}`:""}
      ${(m.oldUrls||[]).length?`<br>舊連結：${esc((m.oldUrls||[]).map(prettyUrl).join("　"))}`:""}
    </div>
    <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">
      <button class="btn sm" onclick="prodSave('${esc(jsEsc(m.id))}')">儲存</button>
      ${prodIsOff(m)
        ? `<button class="btn sm sec" onclick="prodSetOff('${esc(jsEsc(m.id))}',false)">重新上架</button>`
        : `<button class="btn sm sec" onclick="prodSetOff('${esc(jsEsc(m.id))}',true)">標為已下架</button>`}
    </div>
    <div class="muted" style="font-size:11px;margin-top:10px">
      同一個商品被建成兩筆？選另一筆合併過來 —— 它的名字、別名、舊連結全部收進這一筆，
      兩段歷史接成一段。</div>
    <div class="row" style="gap:8px;margin-top:6px;flex-wrap:wrap">
      <select id="pd_merge" style="flex:1;min-width:170px">
        <option value="">（選一筆要合併進來的商品）</option>
        ${others.map(x=>`<option value="${esc(x.id)}">${esc(x.name||x.id)}${prodIsOff(x)?"（已下架）":""}</option>`).join("")}
      </select>
      <button class="btn sm sec" onclick="prodMerge('${esc(jsEsc(m.id))}')">合併進來</button>
    </div></div>`;
}
function prodCreate(key){
  if(dbBlocked()) return;
  const name=(val("pd_new_name")||"").trim();
  if(!name){ toast("請填商品名稱",true); return; }
  // 這個 key 底下用過的所有寫法都收成別名 —— 不然改天有人用舊寫法建檔就認不回來
  const seen=new Set(); const alias=[];
  allLibVideos().forEach(v=>{ if(v.deleted) return;
    (v.products||[]).forEach(p=>{ if(p&&p.name&&prodKey(p,v)===key){
      const n=String(p.name).trim(); if(n && n!==name && !seen.has(n)){ seen.add(n); alias.push(n); } } }); });
  const id=uid("PD");
  const rec={id, name, sku:(val("pd_new_sku")||"").trim(), officialUrl:(val("pd_new_url")||"").trim(),
             shoplineLink:"", image:"", aliases:alias, oldUrls:[], status:"on", offAt:"",
             assignedCurator:"", activeVideoId:"",
             createdAt:nowIso(), updatedAt:nowIso(), createdBy:currentUser()};
  dbWrite("set","products",id,rec,{action:"商品建檔",target:name}).then(ok=>{ if(ok){ closeModal(); toast("已建檔 "+name); } });
}
function prodSave(id){
  if(dbBlocked()) return;
  const m=prodById(id); if(!m) return;
  const name=(val("pd_name")||"").trim();
  if(!name){ toast("請填商品名稱",true); return; }
  const url=(val("pd_url")||"").trim();
  // ⚠️ 舊名字與舊網址一定要留著。丟掉的話，用舊寫法建檔的影片下一秒就對不回來了 ——
  //    那正是老闆擔心的「紀錄斷掉」。
  const aliases=(m.aliases||[]).slice();
  if(m.name && m.name!==name && aliases.indexOf(m.name)<0) aliases.push(m.name);
  const oldUrls=(m.oldUrls||[]).slice();
  if(m.officialUrl && m.officialUrl!==url && oldUrls.indexOf(m.officialUrl)<0) oldUrls.push(m.officialUrl);
  dbUpdate("products", id, {name, sku:(val("pd_sku")||"").trim(), officialUrl:url,
                            aliases, oldUrls, updatedAt:nowIso()},
           {action:"商品改資料", target:name}).then(ok=>{ if(ok){ closeModal(); toast("已儲存"); } });
}
function prodSetOff(id, off){
  if(dbBlocked()) return;
  const m=prodById(id); if(!m) return;
  dbUpdate("products", id, {status:off?"off":"on", offAt:off?nowIso():"", updatedAt:nowIso()},
           {action:off?"商品標下架":"商品重新上架", target:m.name||id})
    .then(ok=>{ if(ok){ closeModal(); toast(off?"已標為下架（紀錄照樣留著）":"已重新上架"); } });
}
function prodMerge(keepId){
  if(dbBlocked()) return;
  const gone=val("pd_merge"); if(!gone){ toast("先選一筆要合併進來的商品",true); return; }
  const a=prodById(keepId), b=prodById(gone);
  if(!a||!b||a.id===b.id) return;
  if(!confirm(`把「${b.name||b.id}」併進「${a.name||a.id}」？\n\n` +
              `「${b.name||b.id}」那一筆會被刪掉，它的名字、別名、舊連結全部收進「${a.name||a.id}」，\n` +
              `兩邊的影片紀錄接成一段。這個動作不能復原。`)) return;
  const aliases=[...new Set((a.aliases||[]).concat(prodNames(b)).filter(n=>n&&n!==a.name))];
  const oldUrls=[...new Set((a.oldUrls||[]).concat(prodUrls(b)).filter(u=>u&&u!==a.officialUrl))];
  dbUpdate("products", a.id, {aliases, oldUrls, updatedAt:nowIso()},
           {action:"商品合併", target:(b.name||b.id)+" → "+(a.name||a.id)})
    .then(ok=>{ if(!ok) return;
      return dbDel("products", b.id, {action:"商品合併後刪除", target:b.name||b.id})
        .then(()=>{ closeModal(); toast("已合併"); }); });
}

// ── 未在資料庫裡的影片（v206）────────────────────────────────────────
// 老闆：「這個系統是新的，才做不到半年，可是我們 meta 裡面的資料有 2 年，
//        所以你找到很多的是『系統裡面沒有建檔的』。」
//
// 我原本提議「自動把對不到的貼文全部建成影片」（估算約 1,300 支）。他否決了：
//   「不行，因為這是因為我們人為的問題。那如果是，你只是給成效清單，然後標注
//     『未建檔』這樣會比較簡單嗎？我們選中的再自己手動去找輸入，然後就歸進到舊片。」
// 他是對的 —— 自動生 1,300 支，等於把人為的疏漏變成一千三百筆系統垃圾，
// 而且沒有人會回頭清。所以這張卡**只列出來**，建不建是人的決定。
//
// 清單是 meta_sync 跑完寫進 meta/settings.unfiledPosts 的（同一份資料，
// 不必讓前端自己去打 Meta API）。沒跑過同步就沒有這張卡。
function unfiledList(){
  const u=(STATE&&STATE.settings&&STATE.settings.unfiledPosts)||null;
  return (u&&Array.isArray(u.items))?u.items:[];
}
// 未建檔的貼文在排行上長什麼樣：跟影片同一張表、同一個排序，
// 差別只有「系統裡沒有這一筆」—— 所以類型／剪輯／帶貨／二創那幾欄都是破折號，
// 最右邊那顆鍵不是「排二創」而是「新增進系統」。
function unfiledRowHTML(x, ui, i, canPlan){
  const last=String(x.last||x.first||"").slice(0,10);
  const gap=last?Math.round((new Date(today+"T00:00:00")-new Date(last+"T00:00:00"))/864e5):null;
  const cap=String(x.cap||"").replace(/\s+/g," ").trim();
  return `<tr style="background:var(--amberbg)">
      <td data-label="#">${i+1}</td>
      <td data-label="影片">${x.link?`<a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" title="點開那則貼文">${esc(cap.slice(0,42))}</a>`:esc(cap.slice(0,42))}
        <span class="pill wa" style="font-size:10px;margin-left:5px" title="平台上有這則貼文，系統裡沒有這支片">未建檔</span>${
        (+x.n||0)>1?`<span class="muted" style="font-size:11px">　發過 ${x.n} 次</span>`:""}</td>
      <td data-label="類型" class="pr-k"><span class="muted">—</span></td>
      <td data-label="剪輯"><span class="muted">—</span></td>
      <td data-label="帶貨商品"><span class="muted">—</span></td>
      <td data-label="觀看" class="pr-v">${(+x.views)?`<b>${num(x.views)}</b>`
        :'<span class="muted" title="這則沒被問過觀看數（同步用了 --no-unfiled-views 或 --from-file）">—</span>'}</td>
      <td data-label="留言" class="pr-c">${num(x.comments)}</td>
      <td data-label="多久沒用" class="pr-v">${gap==null?'<span class="muted">—</span>':gap+" 天"}</td>
      <td data-label="上次二創" class="pr-e"><span class="muted">—</span></td>
      ${canPlan?`<td data-label="">${canAddOldVideo()
        ? `<button class="btn sm" style="white-space:nowrap" onclick="event.stopPropagation();unfiledAdd(${ui})"
             title="把這支片補進影片庫（文案與上片連結會自動帶進去）">補登到資料庫</button>`
        : '<span class="muted" style="font-size:11px">未建檔</span>'}</td>`:""}</tr>`;
}
// 誰能把舊片補進來：能加片的人（跟「大流」那顆同一批，但**不是**建進大流）。
function canAddOldVideo(){ return !VIEW_AS && hasPerm("df"); }
// 按「建檔」→ 把這支舊片補進**正式影片庫**，文案與上片連結先填好。
//
// ⚠️ v206 老闆：「不要建到大流，我們不是說好『等這裡做好，大流量影片庫要刪掉』。」
//    他是對的 —— 建進一個準備拆掉的庫，等於製造下一次搬家。
//    而且查過了：擋住生產面的**不是 lib，是 stage** ——
//      poolAll()（待認領）與 rawStock()（毛片庫存）都要求 stage==="待處理"
//      needsReview()（審片）要求沒有 reviewStatus
//    所以建成「已完成 ＋ 已審過」就不會跑進去，跟在哪個庫無關。
//
// ⚠️ finishedAt 要用**貼文那天**，不是今天。用 nowIso() 的話，兩年前的舊片
//    會跑進「今日完成」（doneToday 就是比對 finishedAt===today），
//    看板上會出現一支今天根本沒人剪的片。
// ⚠️ 檔名與雲端資料夾**故意不代填**：那要人自己去 Drive 找回毛片，
//    代填一個猜的名字只會讓人按過去就存檔，然後留下一支找不到原檔的片。
// v223 老闆把這顆鍵改名：「新增進系統」→「補登到資料庫」，同時要求補進來的片
// 如果是寵粉／帶貨，要能填商品名稱跟官網連結 —— 不然它補進來也上不了「帶貨商品排行」，
// 選品那邊的「以前選過、成效好」也找不到它（那兩處都靠 products[].link 認商品）。
function unfiledAdd(i){
  const x=unfiledList()[i]; if(!x) return;
  if(dbBlocked()) return;
  const when=String(x.first||x.last||"").slice(0,10);
  // 用同一套關鍵字規則猜這支是不是寵粉（v221 已經在算未建檔候選的類型），猜是的話
  // 商品那一折直接打開 —— 不用人先點開才發現有這一區可以填。
  const guessSell=unfiledType(x)==="寵粉";
  showModal("把這支舊片補進影片庫", `
    <div class="muted" style="font-size:12px;margin-bottom:8px;line-height:1.7">
      這支片平台上發過，系統裡沒有。補進來之後，下一次同步就會把觀看數對回它 ——
      因為文案跟平台上那則<b>一模一樣</b>。<br>
      它會直接是<b>已上片的舊片</b>，不會跑進待認領，也不會跑進待審。</div>
    <label>檔名 · 必填</label>
    <input id="uf_name" placeholder="這支片叫什麼（去雲端硬碟找回毛片，用它的資料夾名）">
    <label style="margin-top:10px">上片日期 · 必填</label>
    <div class="dateField"><span class="dateIco">🗓</span><input id="uf_date" type="date" value="${esc(when)}"></div>
    <div class="muted" style="font-size:12px;margin-top:4px">預設帶的是<b>第一則貼文的日期</b>（${esc(when||"沒有日期")}）。</div>
    <label style="margin-top:10px">存檔資料夾（找不到就留空）</label>
    <input id="uf_drive" placeholder="https://drive.google.com/...">
    <label style="margin-top:10px">上片連結</label>
    <input id="uf_pub" value="${esc(String(x.link||""))}">
    <label style="margin-top:10px">文案（跟平台上那則一樣，不要改）</label>
    <textarea id="uf_copy" style="min-height:110px">${esc(String(x.cap||""))}</textarea>
    ${fold("商品與導購（這支如果是寵粉／帶貨，填了才會進「帶貨商品排行」）", null, `
      ${productRows("uf", [])}
      <label style="margin-top:10px">商品官網連結（有填商品名稱才需要）</label>
      <input id="uf_url" placeholder="https://www.tzgrotw.tw/products/...">`, guessSell, "uf_prodfold")}
  `, async ()=>{
    const name=zhTW((val("uf_name")||"").trim());
    if(!name){ toast("請填檔名",true); return false; }
    const when2=String(val("uf_date")||"").slice(0,10);
    if(!when2){ toast("請選上片日期 —— 沒有日期，「多久沒用」就算不出來",true); return false; }
    const copy=(val("uf_copy")||"").trim();
    if(!copy){ toast("文案不要清掉 —— 那是下次同步對回成效的唯一依據",true); return false; }
    // 跟一般編輯視窗（saveVideo）同一條規矩：商品名稱與官網連結要一起填或一起空白，
    // 只填一邊會讓這支片有商品卻導不了購、或有連結卻不知道連的是哪個商品。
    const products=collectProducts("uf"); const productUrl=(val("uf_url")||"").trim();
    const hasProd=products.some(p=>p&&p.name);
    if(hasProd && !productUrl){ toast("有填商品名稱就要一起填「商品官網連結」，否則無法導購",true); return false; }
    if(productUrl && !hasProd){ toast("有填「商品官網連結」就要至少填一個商品名稱",true); return false; }
    const video={ name, rawName:name, videoCopy:copy, products, productUrl,
      driveFolder:(val("uf_drive")||"").trim(), publishedLink:(val("uf_pub")||"").trim(),
      scheduledDate:when2,
      // 已經是成品：一步到位，不進待處理、不進待認領、不進審片
      stage:"已完成", published:true, finishedAt:when2, backupDone:true, socialScheduled:true,
      reviewStatus:"通過", reviewedBy:currentUser(), reviewedAt:nowIso(),
      tags:hasProd?["舊片","寵粉"]:["舊片"] };   // 有填商品 → 跟一般新增影片同一條規矩，自動帶「寵粉」標籤
    return await write("POST","/api/videos",{video},"已補進影片庫");
  });
}

// 影片排行的排法：views＝依觀看｜remake＝依二創建議（v204 把二創建議併進這張表）
let PERF_SORT="views";
function perfSetSort(s){ PERF_SORT=(s==="remake")?"remake":"views"; render(); }
function prodCell(v){ const ps=((v&&v.products)||[]).filter(p=>p&&p.name).map(p=>esc(p.name));
  return ps.length?ps.join("、"):'<span class="muted">—</span>'; }
// ── 影片排行（v204：原本的「二創建議」整張併進來了）──────────────────
// 老闆：「二創理論上不就該和影片成效是一樣的嗎？只是多了一個『二創』的按鍵，
//        還有小主管能夠指派，然後指派後還能新增回原片的影片資料裡面。」
// 所以不再有獨立的二創建議表 —— 同一張排行，換一個排法而已：
//   ① 有搜尋　　→ 池子放寬成整個影片庫（不限成效、不限 5,000），照觀看排。
//                  「先有商品再找能用的影片」要的是**能用**的片，不是成效好的片。
//   ② 依二創建議 → 排法與池子跟原本那張表**一字不動**（rmkRank 的預設池）。
//                  熱度是百分位，池子一換分數就全變，所以絕不能拿全庫去算。
//   ③ 依觀看　　→ 原本影片排行的行為（預設）。
// 表格單獨拆成一個函式，是為了搜尋框打字時只重畫這一塊；整頁 render 會讓輸入框
// 失焦，打一個字就要重點一次（這是原本二創那頁 rmk_rows 的作法，照搬過來）。
function perfRankCard(){
  const byRmk=!String(RMK_Q||"").trim() && PERF_SORT==="remake";
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <b>影片排行${PERF_KIND?`（只看${esc(PERF_KIND)}）`:(PERF_PLAT?`（${esc(PERF_PLAT)}）`:'（全平台）')}</b>
      <div class="row" style="gap:6px;align-items:center">
        <button class="btn sm${byRmk?" sec":""}" onclick="perfSetSort('views')">依觀看</button>
        <button class="btn sm${byRmk?"":" sec"}" onclick="perfSetSort('remake')">依二創建議</button>
      </div>
    </div>
    <div class="muted" style="font-size:12px;margin-top:4px">${byRmk
      ? "依「成效 × 隔多久沒用 × 用過幾次」排，成效在同類型裡比。片名旁邊的小數字＝這支已經出過幾次（含它的二創）"
      : `依觀看排，前 50 名。點影片看跨平台明細與帶貨${
          unfiledList().length?`。<b>系統裡沒有的片也排在裡面</b>（標「未建檔」），右邊按「補登到資料庫」就補得進來`:""}`}</div>
    <div class="row" style="gap:8px;margin-top:8px">
      <input id="rmk_q" placeholder="先有商品？打商品名或關鍵字找影片" value="${esc(RMK_Q)}"
             oninput="rmkSetQ(this.value)" style="flex:1;min-width:170px">
    </div>
    <div id="rmk_rows" style="margin-top:8px">${perfRankRowsHTML()}</div>
    ${perfNoDataNote()}
  </div>`;
}
// 排行上看不到的那幾支：已經上片了，但一個成效數字都沒有。
//
// 老闆 2026-09-14 看著排行說「我覺得你找出來的好像太少」。查下去一部分原因在這裡：
// 正式資料上這兩年標「已上片」的 319 支，**上片連結只有 1 支有填**。
// 那條網址是「我們這支片」對上「平台上那則貼文」的唯一鑰匙；沒有它就只能拿文案硬比，
// 比不到就一個數字都沒有，而那支片**在排行上根本不出現**。
//
// ⚠️ 不出現比排在最後面更糟：排在最後面看得出「它成效差」，不出現看起來像「沒這支片」。
//    老闆：「這個就注明缺上片連結就好」—— 所以這裡只把數字說出來、指去補的地方，
//    不自作主張改比對規則（門檻降下去會把 A 片的成效算到 B 片頭上，比沒資料更糟）。
function perfNoData(){
  return allLibVideos().filter(v=>{
    if(!v || v.deleted) return false;
    if((Array.isArray(v.metrics)?v.metrics:[]).length) return false;   // 有數字就不算
    const sch=String(v.scheduledDate||"").slice(0,10);
    return !!sch && sch<=today;                                        // 已經播出去了
  });
}
function perfNoDataNote(){
  const list=perfNoData(); if(!list.length) return "";
  const nolink=list.filter(v=>!String(v.publishedLink||"").trim()).length;
  return `<div class="muted" style="font-size:12px;margin-top:10px;padding-top:8px;border-top:1px solid var(--line);line-height:1.8">
    另外有 <b>${num(list.length)}</b> 支已經上片的影片<b>完全沒有成效數字</b>，所以不在這張排行上。${
    nolink?`<br>其中 <b>${num(nolink)}</b> 支<b>缺上片連結</b> —— 那條網址是這支片對上平台那則貼文的唯一鑰匙，
      沒有它就只能拿文案硬比，比不到就一個數字都沒有。到<b>看板 → 🔗 上片連結</b>補。`:""}
  </div>`;
}
function perfRankRowsHTML(){
  const q=String(RMK_Q||"").trim();
  const canPlan=canPlanRemake();   // 排二創是「工作指派」權限的事，剪輯只是看得到建議
  const inScope=m=> !PERF_PLAT || m.platform===PERF_PLAT;
  const rowsOf=v=>(Array.isArray(v&&v.metrics)?v.metrics:[]).filter(inScope);
  const sViews=v=>rowsOf(v).reduce((a,m)=>a+(+m.views||0),0);
  const sCmts =v=>rowsOf(v).reduce((a,m)=>a+(+m.comments||0),0);
  const byRmk=!q && PERF_SORT==="remake";
  let list;
  if(q){
    // 搜尋時照觀看排（老闆：「我要找強片為了某個品項銷售」），但二創狀態照樣標在
    // 旁邊 —— **只標不擋**。所以還是走 rmkRank 拿到 r，只是把順序換掉；
    // 分數是在搜尋池裡算的百分位，跟推薦模式的池子本來就不是同一個。
    list=rmkRank(rmkSearchPool(q))
      .sort((a,b)=>(sViews(b.v)-sViews(a.v))||(sCmts(b.v)-sCmts(a.v)))
      .map(r=>({v:r.v, r}));
  }else if(byRmk){
    list=rmkRank().map(r=>({v:r.v, r}));
  }else{
    // ⚠️ v207 老闆：「我不是要這樣，我要原本的成效排行…你的排行都是依照 meta 來的
    //    資料，只是說『有的你找的到系統中』，有的沒有，沒有的只要右邊加一個
    //    『新增進系統』，但排序和排行放在一起。」
    //    他是對的 —— 另外開一張卡等於把同一件事拆成兩個榜，人要自己在腦裡合併。
    //    **一份排行**：Meta 上的東西全部排在一起，系統裡找得到的照舊，
    //    找不到的右邊給一顆「新增進系統」。
    list=allLibVideos().filter(v=>!v.deleted && rowsOf(v).length)
      .map(v=>({v, views:sViews(v)}))
      .concat(unfiledList().map((x,i)=>({u:x, ui:i, views:+x.views||0})))
      .sort((a,b)=>b.views-a.views);
  }
  const total=list.length;
  // 未建檔的也篩得進來（v221）：類型欄照樣留破折號（不編一個定案出來），
  // 但按「只看寵粉」的時候，它們是排行上真正找得到的候選，不該無聲消失。
  const kindOfEntry=(o)=> o.v ? vidType(o.v) : unfiledType(o.u);
  const show=list.filter(o=>!PERF_KIND||kindOfEntry(o)===PERF_KIND).slice(0,50);
  const cols=canPlan?10:9;
  // ⚠️ rmkLastCut 在「這支從來沒二創過」的時候會退回原片自己的剪輯 —— 那在原本
  //    「上次誰剪」那一欄是對的，但這一欄叫「上次二創」，印出來會變成「昱丞剪過
  //    這支的二創」，而他根本沒剪過。沒有二創就留一個破折號。
  const body=show.map((o,i)=>{
    if(o.u) return unfiledRowHTML(o.u, o.ui, i, canPlan);
    const v=o.v, gap=rmkDaysSince(v), vw=sViews(v),
      L=remakesOfSrc(v.id).length?rmkLastCut(v):{who:"",c:null},
      why=(o.r && !o.r.score)?rmkWhyNot(o.r):"";
    return `<tr style="cursor:pointer" onclick="${vidOpenFn(v)}">
      <td data-label="#">${i+1}</td>
      <td data-label="影片"><a href="javascript:void(0)">${esc(vidTitle(v))}</a>${rmkUsedBadge(v)}${
        why?`<span class="muted" style="font-size:11px">　${esc(why)}</span>`:""}</td>
      <td data-label="類型" class="pr-k">${typePill(v)}</td>
      <td data-label="剪輯">${esc(v.editor||v.claimedBy||"")||'<span class="muted">—</span>'}</td>
      <td data-label="帶貨商品">${prodCell(v)}</td>
      <td data-label="觀看" class="pr-v">${vw?`<b>${num(vw)}</b>`:'<span class="muted">—</span>'}</td>
      <td data-label="留言" class="pr-c">${vw?num(sCmts(v)):''}${
        rateShown(v)?`<span class="muted" style="font-size:11px">・${vidCommentRate(v).toFixed(1)}‰</span>`:''}</td>
      <td data-label="多久沒用" class="pr-v">${gap==null?'<span class="muted">—</span>':gap+" 天"}</td>
      <td data-label="上次二創" class="pr-e">${(esc(L.who)||'<span class="muted">—</span>')
        + (L.c?`<span class="muted" style="font-size:11px">　${pctTxt(L.c.r)}</span>`:"")}</td>
      ${canPlan?`<td data-label="">${isVersion(v)?'<span class="muted" style="font-size:11px">版本片</span>'
        :`<button class="btn sm" style="white-space:nowrap" onclick="event.stopPropagation();openRmkPlan('${v.id}')"
           title="排上片日期、取新片名、指定剪輯">排二創</button>`}</td>`:""}</tr>`;
  }).join("");
  const note=q
    ? `找到 ${total} 支${total>50?"（列前 50 支）":""}　—— 搜尋時不限成效、不限觀看，照觀看排`
    : (byRmk?`候選 ${total} 支（觀看 ${num(RMK_MIN_VIEWS)} 以上、排過上片日）`:"");
  return `${note?`<div class="muted" style="font-size:12px;margin-bottom:6px">${note}</div>`:""}
    <div class="${show.length>10?'vidscroll':''}">
    <table class="responsive perfrank"><colgroup><col class="pr-n"><col><col class="pr-k"><col class="pr-e"><col class="pr-p"><col class="pr-v"><col class="pr-c"><col class="pr-v"><col class="pr-e">${canPlan?'<col class="pr-k">':''}</colgroup>
    <thead><tr><th>#</th><th>影片</th><th>類型</th><th>剪輯</th><th>帶貨商品</th><th>觀看</th><th>留言</th><th>多久沒用</th><th>上次二創</th>${canPlan?"<th></th>":""}</tr></thead>
    <tbody>${body||`<tr><td colspan="${cols}" class="muted">${
      q?`找不到「${esc(q)}」。試試商品名、片名裡的關鍵字，或文案裡的一句話。`
       :(PERF_KIND?'這個類型還沒有影片':'尚無資料')}</td></tr>`}</tbody></table></div>`;
}
function viewPerf(){
  // ⚠️ v204：這裡本來讀 STATE.videos，也就是**看不到大流那半邊**。
  // 正式資料實測：大流 47 支裡有 13 支有成效數字，觀看合計 1,467,885 ——
  // 那 146 萬從來沒被算進平台總覽，那 13 支也從來沒排進影片排行。
  // 成效是出片面不是生產面（毛片庫存、待認領、剪輯 KPI 才不准兩庫相加），
  // 所以這裡該用 allLibVideos()。二創建議本來就用它，合併後兩邊才對得起來。
  const vids=allLibVideos();
  const rows=[]; vids.forEach(v=>{ (Array.isArray(v.metrics)?v.metrics:[]).forEach(m=>rows.push(Object.assign({v},m))); });
  const hasData=rows.length>0;
  // 平台彙總（累計）
  const plats={}; rows.forEach(r=>{ const p=r.platform||"其他"; const o=plats[p]||(plats[p]={views:0,likes:0,vids:new Set()}); o.views+=(+r.views||0); o.likes+=(+r.likes||0); o.vids.add(r.v.id); });
  const platKeys=Object.keys(plats).sort((a,b)=>plats[b].views-plats[a].views);
  // 影片排行（依選中平台，否則全部）
  const inScope=r=> !PERF_PLAT || r.platform===PERF_PLAT;
  const perVid={}; rows.filter(inScope).forEach(r=>{ const o=perVid[r.v.id]||(perVid[r.v.id]={v:r.v,views:0,likes:0}); o.views+=(+r.views||0); o.likes+=(+r.likes||0); });
  // 分類看的是「這支片的全部成效」，不是選中平台那一份 —— 只看一個帳號的留言率
  // 會因為那個帳號的貼文剛好沒帶 CTA 就翻面，那不是這支片的性質。
  const vAll=Object.values(perVid);
  const kindOf=(o)=>vidType(o.v);
  const kindCount={};
  vAll.forEach(o=>{ kindCount[kindOf(o)]=(kindCount[kindOf(o)]||0)+1; });
  // 「未建檔」的候選（下面排行上標橘色「未建檔」那些）以前完全不算進這幾張卡 ——
  // 於是卡片上的數字只講得出「系統裡已經有、也對得到成效的」那一小塊，跟排行上
  // 真正找得到的候選對不起來（老闆按下「只看寵粉」，一堆他覺得算數的片憑空消失）。
  // 一起算進去、但分開記——卡片上把兩塊都講出來，不是只丟一個總數讓人猜。
  const unfiledByKind={};
  unfiledList().forEach(u=>{ const k=unfiledType(u); unfiledByKind[k]=(unfiledByKind[k]||0)+1; kindCount[k]=(kindCount[k]||0)+1; });
  const kindKeys=["寵粉","代理招商","流量型"].filter(k=>kindCount[k]);
  // 商品排行（reach＝帶此商品影片的觀看加總；不是銷售）
  // v205 老闆：「點商品，我要能看到有什麼影片賣過這個商品（用相同官網連結為主）。」
  const prod={}; vids.forEach(v=>{ const vv=(Array.isArray(v.metrics)?v.metrics:[]).filter(inScope).reduce((a,m)=>a+(+m.views||0),0);
    (v.products||[]).forEach(p=>{ if(!p||!p.name) return; const k=prodKey(p,v);
      const o=prod[k]||(prod[k]={views:0,vids:new Set(),names:new Set(),link:"",m:prodMasterOf(p,v)});
      o.views+=vv; o.vids.add(v.id); o.names.add(p.name);
      if(!o.link && prodLink(p,v)) o.link=prodLink(p,v); }); });
  // 已下架的商品**照樣排進來**（老闆指定：「排序名單我還是希望能夠找得到」）——
  // 只是在名字旁邊標一個「已下架」。下架的是官網那一頁，不是這裡的歷史紀錄。
  const pRank=Object.entries(prod).sort((a,b)=>b[1].views-a[1].views).slice(0,50);

  const platCards=platKeys.map(p=>`<button class="card" onclick="perfSetPlat('${esc(jsEsc(p))}')" style="text-align:left;cursor:pointer;border-color:${PERF_PLAT===p?'var(--accent)':'var(--line)'};min-width:150px;flex:1">
      <b>${esc(p)}</b><div style="font-family:var(--serif);font-size:24px;font-weight:900;margin-top:4px">${num(plats[p].views)}</div>
      <div class="muted" style="font-size:12px">觀看累計・讚 ${num(plats[p].likes)}・${plats[p].vids.size} 支發過</div></button>`).join("");
  // ⚠️ v206 老闆：「fb 和 ig 幾乎是同時同一支影片上兩邊，不能算成 2 支影片。」
  //    他說得對，而且**系統本來就沒有算成兩支** —— 排行上那是一列，觀看是兩邊相加
  //    （兩邊的觀看是不同的人看的，本來就該相加）。
  //    會誤會是因為卡片上那兩個數字擺在一起很像可以相加：正式資料 FB 152 支、
  //    IG 107 支，但其中 91 支是同一批片，不重複只有 168 支。所以把不重複的數字
  //    明講出來，不要讓人自己去加。
  const uniqVids=new Set(); Object.keys(plats).forEach(k=>plats[k].vids.forEach(id=>uniqVids.add(id)));
  const platNote=platKeys.length>1
    ? `<div class="muted" style="font-size:12px;margin:-2px 0 8px">上面各平台的支數會重複算到同一支片（同一支通常 FB、IG 都發）——
        不重複合計 <b>${uniqVids.size}</b> 支，下面的排行就是這 ${uniqVids.size} 支。</div>`
    : "";

  return `<h2>meta成效${PERF_PLAT?` <span class="muted" style="font-size:13px">目前只看：${esc(PERF_PLAT)}</span>`:""}</h2>
  ${!hasData?`<div class="card" style="border-color:var(--accent);background:var(--amberbg)">
    <b>尚無 meta 成效數據</b>
    <div class="muted" style="margin-top:6px;line-height:1.8;color:var(--txt)">成效由 Mac mini 上的同步工作抓回來（FB 粉專／IG），以<b>貼文文案</b>比對回影片後自動填入。這頁的數字要等第一次同步跑完才會出現。<br>備註：<b>「本週」</b>總成效需要每天存一份快照才算得出來（官方 API 只給當下的累計數字）；<b>商品實際「銷售」</b>要另接 Shopline 訂單，這裡顯示的是觀看／觸及。</div>
  </div>`:''}
  ${platKeys.length?`<div class="row" style="gap:10px;margin-bottom:6px">${platCards}</div>`:''}
  ${platNote}
  ${hasData?`<div class="row" style="gap:10px;margin-bottom:6px">${
    kindKeys.map(k=>
    `<button class="card" onclick="perfSetKind('${esc(jsEsc(k))}')" style="text-align:left;cursor:pointer;border-color:${PERF_KIND===k?'var(--accent)':'var(--line)'};min-width:140px;flex:1">
      <b>${esc(k)}</b><div style="font-family:var(--serif);font-size:24px;font-weight:900;margin-top:4px">${kindCount[k]}</div>
      <div class="muted" style="font-size:12px">${esc(TYPE_WHY[k]||"")}${unfiledByKind[k]?`　·　含 ${unfiledByKind[k]} 支未建檔（照文案猜的）`:""}</div></button>`).join("")
    }</div>`:''}
  ${perfRankCard()}
  ${rmkPerfCard()}
  <div class="card"><b>帶貨商品排行${PERF_PLAT?`（${esc(PERF_PLAT)}）`:''}</b> <span class="muted" style="font-size:12px">前 50 名</span> <span class="muted" style="font-size:12px">依「帶此商品的影片觀看加總」排（觸及，非銷售）</span>
    <div class="${pRank.length>10?'vidscroll':''}" style="margin-top:8px">
    <table class="responsive"><thead><tr><th>#</th><th>商品</th><th>出現影片</th><th>觀看(觸及)</th></tr></thead>
    <tbody>${pRank.map((e,i)=>{ const o=e[1], names=[...o.names];
      return `<tr style="cursor:pointer" onclick="openProdVids('${esc(jsEsc(e[0]))}')" title="點開看哪些影片賣過它">
      <td data-label="#">${i+1}</td>
      <td data-label="商品"><a href="javascript:void(0)"><b>${esc((o.m&&o.m.name)||names[0])}</b></a>${
        prodIsOff(o.m)?` <span class="pill wa" style="font-size:10px" title="官網已下架；這裡的紀錄照樣留著">已下架</span>`:""}${
        names.length>1?`<span class="muted" style="font-size:11px">　也寫成：${esc(names.slice(1).join("、"))}</span>`:""}${
        o.link?` <a href="${esc(o.link)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="開官網商品頁" style="font-size:11px">官網 ↗</a>`:""}</td>
      <td data-label="出現影片">${o.vids.size} 支</td>
      <td data-label="觀看(觸及)"><b>${num(o.views)}</b></td></tr>`; }).join("")||`<tr><td colspan="4" class="muted">尚無帶貨商品資料</td></tr>`}</tbody></table>
    </div>
  </div>`;
}

// ===================================================================
// 選品配對工作台：v175 整個移除（老闆決定重新設計）
//
// 原本是「選品行銷從商品出發，幫商品挑一支影片來賣，送老闆審核」那一整套：
// 一頁工作台（商品選單＋候選影片牆＋主選/備選＋送審）＋老闆的審核佇列＋歷史紀錄。
//
// 為什麼整個拿掉而不是留著改：老闆說要重新設計，留著舊的會有兩個問題 ——
// 一是新舊兩套並存，同事會走錯入口；二是舊的那 320 行會一直牽制新設計的形狀。
// 正式資料實測：products 2 筆、matches 2 筆（上線至今幾乎沒被用過），
// 所以拿掉不會讓任何人手上的工作消失。
//
// ⚠️ 資料庫裡的 products／matches 那兩個集合**沒有動**，4 筆資料原封不動留著。
//    要不要清是另一件事，等新設計定案再說。
// ===================================================================
// 影片內容：預設檢視（不可改）；右上「編輯」才進編輯、右上「×」關閉
// 所有點影片的入口（影片庫、月排程日視窗、待認領池）最後都走這裡。
// v255（老闆指定）：指派鎖整個拿掉了，誰都直接進編輯模式，不用先過唯讀視窗。
function editVideo(id){ openVideoModal(id, true); }
// 編輯模式離開保護：有改動時，必須按「儲存修改」或「取消編輯」
function cancelVideoEdit(){ MODAL_DIRTY=false; closeModal(); }
function tryExitVideoEdit(){ if(MODAL_DIRTY){ warnUnsaved(); return; } closeModal(); }
// 文案欄平常收成一排（版面才不會被一大塊空白占掉），點下去展開成 6 排好編輯。
// 展開後就不收回去 —— 打到一半突然縮回去比占版面更煩。
// 傳 id 進來就可以給別的欄位共用（貼文文案也是一整段，同樣需要展開）。
// 不傳＝口播台詞那一格，維持舊呼叫方式不變。
function vcopyOpen(id){ const t=document.getElementById(id||"e_vcopy");
  if(t && !(t.classList&&t.classList.contains("open"))){ t.rows=6; if(t.classList) t.classList.add("open"); } }
// 影片視窗：平台成效卡（管理員／經理人可見）
// 一支片投了多少廣告（v214，老闆選 A：系統自己去跟 Meta 要）。
// tools/ads_sync.py 把每一則廣告每一個區間寫成 v.ads[] 一列。
// ⚠️ 這裡只有「花了多少」。「賺回多少」要等 Shopline 月報表對訂單，那是另一段。
function vidAdSpend(v){
  const rows=(v&&Array.isArray(v.ads))?v.ads.filter(r=>r&&typeof r==="object"):[];
  const sum=(k)=>rows.reduce((a,r)=>a+(+r[k]||0),0);
  return {n:rows.length, spend:sum("spend"), reach:sum("reach"), clicks:sum("clicks"), purchases:sum("purchases"),
          last:rows.reduce((m,r)=>String(r.until||"")>m?String(r.until||""):m,"")};
}
function vidAdLine(v){
  const a=vidAdSpend(v); if(!a.n) return "";
  return `<div style="font-size:12.5px;margin-top:6px"><b>廣告</b>　花費 <b>NT$${num(Math.round(a.spend))}</b>${
    a.reach?`　觸及 ${num(a.reach)}`:""}${a.clicks?`　點連結 ${num(a.clicks)}`:""}${
    a.purchases?`　購買 ${num(a.purchases)}`:""}<span class="muted">　${a.n} 則廣告${a.last?"・到 "+esc(a.last.slice(5)):""}</span></div>`;
}
function vidMetricsCard(v){
  const mx=Array.isArray(v.metrics)?v.metrics:[];
  const mTotal=mx.reduce((a,m)=>a+(+m.views||0),0);
  const html = (currentRole()==="boss"||currentRole()==="manager") ? `<div class="card" style="background:var(--panel2)"><div class="row" style="justify-content:space-between;align-items:center">
      <b>平台成效</b><span class="row" style="gap:6px">${typePill(v)}${mx.length?`<span class="pill ok" style="font-size:10px">總觀看 ${mTotal.toLocaleString()}</span>`:''}</span></div>
    ${vidAdLine(v)}
    ${/* ⚠️ 一定要有「發文日」這一欄。老闆看到三列都寫「FB 粉專（Zanagems）」問
          「出現三個一樣的平台、帳號，什麼意思」—— 那其實是同一支片在同一個粉專
          發了三次（8/10、9/08、9/12），不是重複資料。沒有日期就分不出來。
          這一欄不只是好看：分不出重發，就會把真的重發當成誤配去刪掉 ——
          2026-09-12 我就是這樣刪掉了 7 列真資料。 */''}
    ${mx.length?`<table class="responsive" style="margin-top:8px"><thead><tr><th>發文日</th><th>平台／帳號</th><th>觀看</th><th>讚</th><th>留言</th><th>分享</th></tr></thead><tbody>
      ${mx.slice().sort((a,b)=>String(b.postAt||"").localeCompare(String(a.postAt||""))).map(m=>`<tr><td data-label="發文日" style="white-space:nowrap">${
        m.link?`<a href="${esc(m.link)}" target="_blank" rel="noopener noreferrer" title="點開這則貼文">${esc(String(m.postAt||"").slice(0,10))||"—"}</a>`
              :esc(String(m.postAt||"").slice(0,10))||'<span class="muted">—</span>'}</td><td data-label="平台／帳號">${esc(m.platform||"")} ${esc(m.account||"")}</td><td data-label="觀看">${metricViewCell(m)}</td><td data-label="讚">${(+m.likes||0).toLocaleString()}</td><td data-label="留言">${(+m.comments||0).toLocaleString()}</td><td data-label="分享">${(+m.shares||0).toLocaleString()}</td></tr>`).join("")}
      ${/* ⚠️ v205：這裡本來寫「同一支片發了 N 次」，N 是**貼文則數**。
            但 FB 一則 ＋ IG 一則是同一次上片發到兩個平台，不是發了兩次 ——
            老闆在畫面上看到「發了 2 次」，旁邊排行卻寫「多久沒用 —」，兩個數字打架。
            改成講**出過幾天**（同一天的跨平台算一次），跟排行的「用過幾次」同一個算法，
            兩邊才對得起來。則數另外講，因為它也是有用的（點得開每一則）。 */''}
      </tbody></table>${(()=>{ const days=[...new Set(mx.map(m=>String(m.postAt||"").slice(0,10)).filter(Boolean))];
        if(mx.length<2) return "";
        return `<div class="muted" style="font-size:11px;margin-top:4px">${
          days.length>1?`這支片出過 <b>${days.length}</b> 次`:"同一次上片"}，共 ${mx.length} 則貼文（點日期可以開那則）</div>`; })()}<div class="muted" style="font-size:11px;margin-top:4px">${
        rateShown(v)?`每千次觀看 ${vidCommentRate(v).toFixed(1)} 則留言　・　`:''
      }更新於 ${esc((v.metricsAt||"").replace("T"," "))}</div>`
      :`<div class="muted" style="font-size:12px;margin-top:6px">尚無成效數據。同步工作會以<b>貼文文案</b>比對 IG／FB 的貼文，把觀看、讚、留言填進這裡。對不到的話，通常是這支片沒有文案、或平台上用了完全不同的行銷文案發。</div>`}
  </div>` : "";
  // 跨語言：源片列出各語言版本（中英一起看）；英文版顯示回連源片
  return html;
}
// 影片視窗：檢視模式（唯讀明細＋各語言版本／成效／審片卡）
// 影片視窗：檢視模式（唯讀明細＋各語言版本／成效／審片／使用紀錄）
// ===================================================================
// 影片封面圖 —— 先在瀏覽器壓縮，再放 Firebase Storage
// 為什麼一定要壓：手機截圖動輒 3–5MB。22 個人各傳幾百張就是好幾 GB，
// 而且每個人翻影片庫都會把縮圖再下載一次（流量是另外算錢的）。
// 壓成長邊 720px 的 JPEG 之後約 60–90KB，縮圖跟原圖肉眼看不出差別，
// 儲存與流量都省 50 倍左右。
// ===================================================================
const COVER_MAX=720;                  // 壓縮後的長邊上限（像素）
const COVER_Q=0.72;                   // JPEG 品質
const COVER_SRC_MAX=12*1024*1024;     // 原始檔上限：再大就是拿錯檔案了（例如把影片檔當圖片選）
function coverUrl(v){ return String((v&&v.cover)||"").trim(); }
function hasCover(v){ return !!coverUrl(v); }

// 把使用者選的圖畫到 canvas 上縮小，輸出成 JPEG blob
function coverCompress(file){
  return new Promise((resolve,reject)=>{
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>{
      URL.revokeObjectURL(url);
      const w=img.naturalWidth||img.width, h=img.naturalHeight||img.height;
      if(!w||!h){ reject(new Error(T("這個檔案讀不出圖片","Could not read that image"))); return; }
      const k=Math.min(1, COVER_MAX/Math.max(w,h));   // 只縮不放大：本來就小的圖保持原樣
      const cw=Math.max(1,Math.round(w*k)), ch=Math.max(1,Math.round(h*k));
      const cv=document.createElement("canvas"); cv.width=cw; cv.height=ch;
      const cx=cv.getContext("2d");
      cx.fillStyle="#ffffff"; cx.fillRect(0,0,cw,ch);   // 透明底的 PNG 轉 JPEG 會變黑，先鋪白
      cx.drawImage(img,0,0,cw,ch);
      cv.toBlob(b=> b?resolve(b):reject(new Error(T("圖片壓縮失敗，換一張試試","Compression failed — try another image"))),
        "image/jpeg", COVER_Q);
    };
    img.onerror=()=>{ URL.revokeObjectURL(url); reject(new Error(T("這個檔案不是圖片","That file is not an image"))); };
    img.src=url;
  });
}
function coverBusy(on){ const b=document.getElementById("cv_box"); if(b) b.classList.toggle("busy", !!on); }
// Storage 規則沒開的時候錯誤訊息是 storage/unauthorized，講白話一點才知道要去做什麼
function coverErrMsg(e){
  const m=String((e&&(e.code||e.message))||"");
  if(m.includes("unauthorized")||m.includes("403")) return T("沒有上傳權限 —— Firebase 主控台的 Storage 規則還沒設定","No permission — the Firebase Storage rules are not set up yet");
  if(m.includes("quota")||m.includes("retry-limit")) return T("上傳逾時，網路不穩定，請再試一次","Upload timed out — check your connection and retry");
  return (e&&e.message)||T("上傳失敗","Upload failed");
}
function coverPickFile(){ const el=document.getElementById("cv_file"); if(el) el.click(); }
async function coverChosen(input, id){
  const file=input&&input.files&&input.files[0];
  if(input) input.value="";        // 清掉才能「再選同一張」（onchange 只在值有變時才觸發）
  if(!file) return;
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽，離開後才能上傳","Read-only preview — leave it to upload"),true); return; }
  if(!/^image\//.test(String(file.type||""))){ toast(T("請選圖片檔（JPG／PNG）","Pick an image file (JPG / PNG)"),true); return; }
  if(file.size>COVER_SRC_MAX){ toast(T("這個檔案太大了（超過 12MB），確認一下是不是選到影片檔","That file is over 12MB — did you pick a video by mistake?"),true); return; }
  const DB=(typeof window!=="undefined")&&window.DB;
  if(!DB||!DB.uploadCover){ toast(T("連線還沒就緒，稍等一下再上傳","Not connected yet — try again in a moment"),true); return; }
  coverBusy(true);
  try{
    const blob=await coverCompress(file);
    const url=await DB.uploadCover(id, blob);
    // 圖已經在 Storage 了，這裡只是把網址記到這支影片上；不等「儲存修改」是刻意的，
    // 不然使用者傳完圖卻按取消，Storage 會留一張沒人指向的孤兒圖。
    const done=await write("PUT",`/api/videos/${id}`,{video:{cover:url}},T("封面已更新","Cover updated"));
    if(done) coverRefresh(id, url);   // 只換封面那一格，沒存的欄位留著
  }catch(e){ toast(coverErrMsg(e), true); }
  finally{ coverBusy(false); }
}
async function coverRemove(id){
  if(VIEW_AS){ toast(T("員工視角為唯讀預覽","Read-only preview"),true); return; }
  if(!confirm(T("移除這支影片的封面？","Remove this video's cover?"))) return;
  const DB=(typeof window!=="undefined")&&window.DB;
  const done=await write("PUT",`/api/videos/${id}`,{video:{cover:""}},T("已移除封面","Cover removed"));
  // 檔案刪不掉不算失敗（可能早就被蓋掉了）；影片上的 cover 清掉才是真正的「移除」
  if(DB&&DB.deleteCover) { try{ await DB.deleteCover(id); }catch(e){} }
  if(done) coverRefresh(id, "");
}
// 編輯畫面左上角那一格
function coverSlotHTML(v, id){ return `<div class="cv-slot" id="cv_slot">${coverSlotInner(v, id)}</div>`; }
function coverSlotInner(v, id){
  const u=coverUrl(v);
  const inner=u
    ? `<img src="${esc(u)}" alt="${T("影片封面","Cover")}" loading="lazy">`
    : `<span class="cv-empty">${PLUS()}<br><span>${T("加封面","Add cover")}</span></span>`;
  return `<div class="cv-box${u?' has':''}" id="cv_box" onclick="coverPickFile()"
         title="${T("點一下上傳封面（會自動壓縮）","Click to upload a cover (auto-compressed)")}">
      ${inner}<span class="cv-spin"></span></div>
    <input type="file" id="cv_file" accept="image/*" style="display:none" onchange="coverChosen(this,'${esc(jsEsc(id))}')">
    ${u?`<a href="javascript:void(0)" class="cv-rm" onclick="coverRemove('${esc(jsEsc(id))}')">${T("移除","Remove")}</a>`
       :`<span class="cv-hint">${T("選填","Optional")}</span>`}`;
}
// 換封面之後只重畫封面那一格。
// 以前是整個編輯視窗重開 —— 那會把還沒按儲存的欄位（成片連結、文案…）
// 通通換回資料庫裡的舊值，等於使用者剛打的字被吃掉。
// nextCover 直接帶新網址，不必等 Firestore 同步回來。
function coverRefresh(id, nextCover){
  const slot=document.getElementById("cv_slot");
  const v=Object.assign({}, vid(id)||{});
  if(nextCover!==undefined) v.cover=nextCover;
  if(!slot){ openVideoModal(id, true); return; }   // 不在編輯視窗（少見）才退回重開
  slot.innerHTML=coverSlotInner(v, id);
}
// 清單／格子用的小縮圖（沒封面就維持原本的 ▶ 底色方塊）
// 沒寫文案的小橘點。片名只是代號，沒文案等於拍片的人接不下去 ——
// 新增時已經擋住了（v110），這個點是給既有那批沒文案的舊資料用的：
// 邊看邊補，補完就自己不見。二創殼的文案是之後翻譯的，不算。
// 版本殼在清單上要標出是哪個版本。這是顯示層 —— 既有那批 name 空白或沒後綴的
// 舊資料靠它補齊，不回寫資料庫（新建立的會在存檔時就帶上，見 createLineVersion）。
const VER_SUFFIX={shopee:["（蝦皮版）"," (Shopee)"], ms:["（馬來西亞版）"," (Malay)"],
                  en:["（英文版）"," (English)"], th:["（泰文版）"," (Thai)"]};
function verSuffixOf(v){ const p=VER_SUFFIX[lineOf(v)]; return p?T(p[0],p[1]):""; }
function vidNameZoned(v){
  if(isSourceVid(v)) return vidName(v);
  const sfx=verSuffixOf(v);
  const base=stripHash(v.name||"") || vidName(anchorOf(v));
  if(!sfx) return base;
  // 已經帶過後綴的不要疊第二次（比對時把括號與空白拿掉，中英兩版都認得）
  const bare=sfx.replace(/[（）()\s]/g,"");
  return base.replace(/[（）()\s]/g,"").includes(bare) ? base : (base+sfx);
}
// ── 「這支還缺什麼」小燈號 ───────────────────────────────────────
// 依工作流程：寫腳本 → 排日期 → 拍毛片 → 剪 → 上片貼連結。
// 每一支片在流程中的哪一步卡住，就在片名旁邊直接寫出來，不用點進去才知道。
// 只有「該上片了卻還沒貼連結」是紅的（那是真的落後）；其餘是還沒輪到的步驟，用琥珀色。
// 影片庫目前這個分頁／篩選已經表達的事
function vidImplied(){
  const out=[];
  if(VID_VIEW==="script") out.push("raw");    // 「未拍」＝整頁都還沒拍
  if(VID_UNSCHED) out.push("date");           // 勾了「只看還沒排日期的」
  return out;
}
// 「上片連結」誰該有。
//
// v136 當初把源片排除掉，理由是「台灣源片的編輯視窗根本沒有這個輸入格」——
// 拿一個填不了的欄位當缺漏，等於亮一個永遠熄不掉的紅字，燈號整組失去意義。
// 那個判斷完全正確，而且救過這個系統一次。
//
// v197（老闆指定）把它放回來，但**先補上了輸入格**（編輯視窗「上片後」那一區的
// e_pub），前提才成立。順序不能反 —— 先開燈號再補格子，中間那段時間就是
// 對 400 多支片亮著一個沒人能處理的紅字。
function needPostLink(v){ return isVersion(v) || needsPubLink(v); }
// v184（老闆指定）：「是寵粉或銷售的我要有地方要提醒他們，輸入商品名稱
// 還有這個商品的官網連結」。這兩種標籤就是要導購的片 —— 沒有商品名稱與
// 官網連結，觀眾看完不知道去哪買，那支片等於白剪。
const PRODUCT_TAGS=["寵粉","銷售"];
function needsProduct(v){
  const tags=(v&&Array.isArray(v.tags))?v.tags:[];
  return tags.some(t=>PRODUCT_TAGS.includes(String(t)));
}
function prodMissing(v){
  if(!needsProduct(v)) return null;
  const hasName=(Array.isArray(v.products)?v.products:[]).some(p=>p&&String(p.name||"").trim());
  const hasUrl=!!String((v&&v.productUrl)||"").trim();
  if(hasName && hasUrl) return null;
  return !hasName && !hasUrl ? {k:"prod", zh:"缺商品與連結", en:"needs product & link"}
       : !hasName          ? {k:"prod", zh:"缺商品名稱",   en:"needs product name"}
                           : {k:"prod", zh:"缺商品官網連結", en:"needs product URL"};
}
// ── 寵粉／銷售片缺商品頁：看板上的那張卡（v212）────────────────────
// 老闆 2026-09-14：「沒有商品頁的影片如果是寵粉或銷售類的要提醒。」
//
// ⚠️ 這個提醒**本來就有**（v184 的 missingPill，每一列旁邊那顆燈）——
//    問題是它看不見。正式資料實測：31 支寵粉／銷售片商品資料不全，
//    其中 **28 支那顆燈被別的缺漏蓋掉**（missingPill 只把第一項寫成字，
//    商品排在最後）。V002 被「缺文案」蓋掉、V196 被「缺上片連結」蓋掉。
//
//    所以不是再加一顆燈，是**在看板上給它一個自己的數字** ——
//    跟 🔗 上片連結那張卡同一個做法、同一個理由：
//    「不標」很容易變成「不存在」。
//
// ⚠️ 已經上片的排在最前面：觀眾已經看到那支片了，卻沒有地方可以買 ——
//    那不是「資料不齊」，是**當下正在漏單**。
// ⚠️ 只看影片庫A，**不含大流**。老闆 2026-09-14：「大流量影片這一頁是手動的，
//    未來要刪掉，跟我們流程無關。」量過：31 支缺商品頁的全部在影片庫A、大流 0 支，
//    而大流那 47 支一個商品頁網址都沒填 —— 算進來只會在它被刪掉之前灌一堆雜訊進這張卡。
function prodMissList(){
  const out=[];
  ((STATE&&STATE.videos)||[]).forEach(v=>{ if(v.deleted) return;
    const m=prodMissing(v); if(!m) return;
    out.push({v, m, aired:!!v.published});
  });
  out.sort((a,b)=>(b.aired-a.aired) ||
    String(b.v.scheduledDate||"").localeCompare(String(a.v.scheduledDate||"")));
  return out;
}
function prodMissCard(){
  const list=prodMissList(); if(!list.length) return "";
  const aired=list.filter(x=>x.aired);
  return `<div class="card" style="padding:12px${aired.length?';border-left:4px solid #C0392B':''}">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">🛒 寵粉／銷售片的商品頁</b>
      <span class="row" style="gap:6px;flex-wrap:wrap">
        ${aired.length?`<span class="pill em">已上片但沒有導購連結 ${aired.length} 支</span>`:""}
        ${list.length-aired.length?`<span class="pill wa">還沒上片的 ${list.length-aired.length} 支</span>`:""}</span></div>
    <div class="muted" style="font-size:13px;margin-top:8px;line-height:1.8">
      標了「寵粉」或「銷售」就是要導購的片。沒有商品名稱與官網連結，
      觀眾看完不知道去哪買 —— 那支片等於白剪。${aired.length?`<br>
      <b style="color:#C0392B">上面那 ${aired.length} 支已經發出去了，現在就在漏單。</b>`:""}
      ${/* 這顆燈在影片列上會被「缺文案」「缺上片連結」蓋掉（只寫第一項），
            所以這張卡才是唯一看得到全部的地方。 */''}
      <br>點片名進去，在「商品與導購」那一區補商品名稱與官網連結。</div>
    <details class="fold" style="margin-top:8px"><summary style="font-size:13px">看是哪幾支<span class="n">${list.length}</span></summary>
      <div class="foldbody" style="max-height:280px;overflow:auto">${list.slice(0,200).map(x=>
        `<div style="padding:5px 2px;border-bottom:1px solid var(--line);font-size:13px">
          ${x.aired?'<span class="pill em" style="font-size:10px">已上片</span> ':''}
          <span class="muted">${esc(String(x.v.scheduledDate||"").slice(5))||"　　"}</span>
          <a href="javascript:void(0)" onclick="${vidOpenFn(x.v)}">${esc(vidTitle(x.v))}</a>
          <span class="muted" style="font-size:12px">　${esc(x.m.zh)}</span></div>`).join("")}
        ${list.length>200?`<div class="muted" style="font-size:12px;padding:6px 2px">…還有 ${list.length-200} 支</div>`:""}</div></details>
  </div>`;
}
// ── 缺上片連結：只提醒「還補得回來」的那幾支（v197）──────────────────
// 正式資料實測（2026-09-11）：416 支已播出的片一支都沒有上片連結，
// 最早可以追到五月。全部標紅的話整個月排程從五月紅到現在 —— 那就變成
// 「全部都是第一優先＝沒有第一優先」，跟急件那顆紅燈一樣會被無視。
//
// 所以只標最近 PUB_LINK_DAYS 天內播出的：那段時間剪輯還記得自己發在哪一則，
// 補得回來。更舊的靠 Meta 對接自動補（人早就忘了是哪一則，逼他猜只會填錯）。
//
// ⚠️ 但「不標」不等於「不算」—— 超過窗期的總數要在看板上寫出來（pubLinkBacklog），
//    不然每天有幾支默默滑出窗期，這個洞會一直長大而且沒有人看得到。
//    （跟 v184 那條「待審七天就消失＝幫人忘記」是同一個教訓。）
const PUB_LINK_DAYS=14;
// 這支片發在哪幾則貼文上 —— 同步每次都把每一則的 link 寫進 metrics[]。
// 正式資料：559 列 metrics 全部有 link；已上片卻沒填上片連結的 561 支裡，128 支其實這裡早就有。
// ⚠️ 一支片平均發 3 則（FB＋IG＋重發），publishedLink 只有一格本來就裝不下 ——
//    這個函式才是「上片連結」真正的來源，publishedLink 只是人補的那一條。
function vidPostLinks(v){
  const out=[], seen=new Map();
  // 同一條網址出現兩次（人填的＋同步對到的）只留一筆，但**平台／帳號／日期要補齊** ——
  // 人填的那一條沒有平台，同步那一則才有；丟掉後者等於把資訊丟掉。
  const add=(u,plat,acc,at)=>{ u=String(u||"").trim(); if(!u) return;
    const at10=String(at||"").slice(0,10);
    const ex=seen.get(u);
    if(ex){ if(!ex.platform&&plat) ex.platform=plat; if(!ex.account&&acc) ex.account=acc; if(!ex.at&&at10) ex.at=at10; return; }
    const row={link:u,platform:plat||"",account:acc||"",at:at10}; seen.set(u,row); out.push(row); };
  add(v&&v.publishedLink, "", "", "");
  ((v&&Array.isArray(v.metrics))?v.metrics:[]).forEach(m=>{ if(m) add(m.link, m.platform, m.account, m.postAt); });
  return out;
}
function needsPubLink(v){
  if(!v || isVersion(v)) return false;              // 版本殼走它自己那一段
  const sch=String(v.scheduledDate||"").slice(0,10);
  if(!sch || sch>today) return false;               // 還沒播出，不用急
  // v213：同步已經對到貼文的，就不缺連結 —— 那條網址在 metrics 裡，而且比人填的準
  return vidPostLinks(v).length===0;
}
function pubLinkFresh(v){
  if(!needsPubLink(v)) return false;
  const d=new Date(today+"T00:00:00"); d.setDate(d.getDate()-PUB_LINK_DAYS);
  return String(v.scheduledDate).slice(0,10) >= d.toISOString().slice(0,10);
}
// 還缺上片連結的片，分成「還補得回來」與「已經滑出窗期」兩堆。
// ⚠️ 用 allLibVideos（影片庫＋大流）是刻意的：上片連結是**出片面**的事，
//    大流的成品一樣會排上片、一樣需要那條網址。生產面的數字才不准碰大流。
//    只呼叫一次就把兩堆都算出來 —— 那道「生產面不准偷用 allLibVideos」的
//    守門是數出現次數的，能少一次是一次。
function pubLinkSplit(){
  const fresh=[], old=[];
  allLibVideos().forEach(v=>{ if(!needsPubLink(v)) return;
    (pubLinkFresh(v)?fresh:old).push(v); });
  return {fresh, old};
}
function vidMissing(v){
  if(!v) return [];
  const out=[];
  // 商品那一項排在最後 —— 缺文案／缺毛片是「今天不能開工」，缺商品是「上片前補得完」。
  // missingPill 只把第一項寫成字，順序等於優先順序。
  const pm=prodMissing(v);
  const done=()=>{ if(pm) out.push(pm); return out; };
  const sch=String(v.scheduledDate||"").slice(0,10);
  const pub=String(v.publishedLink||"").trim();
  if(isVersion(v)){                                   // 版本殼：沒有腳本／毛片這兩步
    // ① 該上片了卻還沒貼連結 —— 排程日到了或過了，這是唯一會轉紅的
    if(sch && sch<=today && !pub) out.push({k:"pub", zh:"缺上片連結", en:"needs post link", late:true});
    if(!sch) out.push({k:"date", zh:"沒排日期", en:"no date"});
    // 存檔位置跟源片同一個資料夾（唯讀），版本殼不會有自己的 —— 所以問「這一家有沒有」，
    // 不是問「它自己有沒有」。問錯就是又一顆永遠熄不掉的燈號。
    if(isPublished(v) && !familyDrive(v)) out.push({k:"drive", zh:"缺存檔連結", en:"needs file link"});
    return done();
  }
  if(isDF(v)){
    // 大流放的是成品：沒有毛片這一步（它本來就不用拍），所以不能標「缺毛片」——
    // 那會變成又一個永遠熄不掉的燈號。它只有三件事真的可能缺。
    if(pubLinkFresh(v)) out.push({k:"pub", zh:"缺上片連結", en:"needs post link", late:true});
    if(!String(v.driveFolder||"").trim()) out.push({k:"drive", zh:"缺存檔連結", en:"needs file link"});
    if(!String(v.videoCopy||"").trim())   out.push({k:"copy",  zh:"缺文案",     en:"needs script"});
    return done();
  }
  // ── v197（老闆指定）：「缺上片連結」一般台灣片也要標 ─────────────────
  // 本來只有二創版本殼（上面那個 isVersion 分支）在檢查這一項，一般片整段漏掉 ——
  // 正式資料實測（2026-09-11）：**410 支已經播出的片，上片連結 100% 是空的**，
  // 而且一支都沒被提醒過。
  //
  // 為什麼這件事要緊到值得一顆紅燈：那條網址是「我們這支片」對上「平台上那則貼文」
  // 的**唯一鑰匙**。沒有它，Meta 回來的觀看數接不回任何一支片 ——
  // 「哪支片流量好、該拿去二創」這個判斷就永遠做不了。
  //
  // 排在最前面（比缺文案、缺毛片還前面）是刻意的：那兩個是「還沒開工」，
  // 這個是「已經播出去了卻沒記下來」，過了就補不回來（人會忘記發在哪一則）。
  if(pubLinkFresh(v)) out.push({k:"pub", zh:"缺上片連結", en:"needs post link", late:true});
  // v265：成品直接建檔的片（readyMade）沒有口播稿這一步，不亮「缺文案」——
  // 建檔時那一格就是選填，亮了就是一顆叫人去補不必補的東西的燈。
  if(!String(v.videoCopy||"").trim() && !v.readyMade) out.push({k:"copy", zh:"缺文案", en:"needs script"});
  if(!vidShot(v))                      out.push({k:"raw",  zh:"缺毛片",  en:"needs footage"});
  if(!sch)                             out.push({k:"date", zh:"沒排日期", en:"no date"});
  if(isPublished(v) && !ownDrive(v))   out.push({k:"drive", zh:"缺存檔連結", en:"needs file link"});
  return done();
}
// v223（老闆：「缺上片連結、缺文案、缺商品與連結」這三個提示，點下去要能自動打開視窗，
// 遊標要自動移到該輸入的位置）：這三項各對應編輯視窗裡唯一一個欄位，點了就直接跳過去。
// ⚠️ 只接這三個 —— 其餘（缺毛片／沒排日期／缺存檔連結）沒有單一對應的輸入欄位可以跳
//    （缺毛片是「按一下標記」不是打字；存檔連結依片的種類走不同函式，欄位 id 不固定）。
const JUMP_FIELD={pub:"e_pub", copy:"e_vcopy", prod:"e_url"};
const JUMP_FOLD ={pub:"e_postfold", prod:"e_prodfold"};
function jumpToField(id, k){
  const fid=JUMP_FIELD[k]; if(!fid) return;
  editVideo(id);   // 片被鎖住的話這裡會直接 toast 擋下、視窗開不出來，下面找不到欄位自然沒事發生
  const foldId=JUMP_FOLD[k];
  if(foldId){ const d=document.getElementById(foldId); if(d && "open" in d) d.open=true; }
  const el=document.getElementById(fid); if(!el) return;
  if(fid==="e_vcopy") vcopyOpen();   // 文案欄平常收成一排，跳過去之前先展開，不然看不到游標在哪
  if(el.scrollIntoView) el.scrollIntoView({block:"center"});
  el.focus();
}
// v255（老闆指定）：「月報表加上圖示『審核完成』、『未審核』，在上片日過後自動消失」
// 月排程清單（calListBody／calRowsLine 那張表）本來沒有審核狀態，加這顆燈：
// 通過→審核完成、還在等審→未審核；排定的上片日一過，這顆燈就不再出現
// （已經上片的舊片不需要再提醒誰去審）。沒有審核紀錄（reviewSince 之前的舊片）
// 不算「未審核」，跟 needsReview() 原本的規矩一致，不要把幾百支舊片都標成未審。
//
// v258（老闆回報）：「綠色剪輯完成 是審過了 但是點進去是沒審過的，然後有的是
// 多一個已審的標籤」——影片庫（vidTableRow／vidCardHTML）那顆綠色「剪輯完成」
// 只是**階段**顏色（剪完＝已完成，跟月排程、已上片共用同一個綠色），不代表
// 審過了；旁邊另外有一顆獨立的「已審」小標籤（舊措辭，跟這裡的「審核完成」
// 不是同一套字），而且沒過審的那些列乾脆什麼都不顯示，看起來像是「少了一塊」，
// 老闆才會覺得忽有忽無、搞不清楚規則。改成影片庫也用這同一顆燈，字一致、
// 退回也顯示，而且不跟著上片日過期（opts.noExpiry）——影片庫是常駐清單，
// 不是排程表，審核狀態要一直看得到，不能因為日期過了就不見。
function reviewStatusPill(v, opts){
  if(!v) return "";
  if(!(opts && opts.noExpiry)){
    const sd=String(v.scheduledDate||"").slice(0,10);
    if(sd && sd < todayTW()) return "";   // 上片日過後自動消失（只有排程表這樣）
  }
  if(v.reviewStatus==="通過") return `<span class="pill ok" style="font-size:10px">✔ ${T("審核完成","Reviewed")}</span>`;
  if(v.reviewStatus==="退回") return `<span class="pill em" style="font-size:10px">× ${T("退回","Sent back")}</span>`;
  if(needsReview(v)) return `<span class="pill wa" style="font-size:10px">${T("未審核","Not reviewed")}</span>`;
  return "";
}
// 小燈號：只寫最要緊的那一項，其餘掛在 title 裡（手機上點不到 hover，所以主要那項一定用文字寫出來）
// implied＝這個畫面／分頁已經說明過的事，不用在每一列再寫一次。
// 例：人在「未拍」分頁，整頁都是缺毛片，每列再標一次「缺毛片」是廢話（v122）。
function missingPill(v, implied){
  let m=vidMissing(v);
  if(implied && implied.length) m=m.filter(x=>implied.indexOf(x.k)<0);
  if(!m.length) return "";
  const first=m[0], late=!!first.late;
  const all=m.map(x=>T(x.zh,x.en)).join("、");
  const more=m.length>1?`+${m.length-1}`:"";
  // 二創殼／海外／蝦皮／馬來走的是別的視窗（openChModal／openIntlModal），欄位 id
  // 跟一般片不一樣，貿然套用會點了沒反應 —— 只給一般片跟大流成品（都走 editVideo）點。
  const clickable=!isVersion(v) && JUMP_FIELD[first.k];
  const attrs=clickable?` onclick="event.stopPropagation();jumpToField('${esc(jsEsc(v.id))}','${esc(first.k)}')" style="cursor:pointer"`:"";
  return `<span class="misspill${late?' late':''}"${attrs} title="${esc(all)}${clickable?"　·　點一下直接跳過去填":""}">${esc(T(first.zh,first.en))}${more}</span>`;
}
// 舊的「沒文案」小圓點：保留函式名，改成走同一套燈號
function coverThumbHTML(v, cls){
  const u=coverUrl(v);
  return u ? `<img class="${cls||"vthumb"}" src="${esc(u)}" alt="" loading="lazy" decoding="async">`
           : `<span class="${cls||"vthumb"}">▶</span>`;
}

// 影片最終標題：拍完、開始剪（認領後進「剪輯中」）才打得開（老闆指定）。待處理的片一律鎖住。
function finalTitleOpen(v){ return !!v && (v.stage==="剪輯中" || v.stage==="已完成" || isPublished(v)); }

function vidViewModal(v, id, head, tags, prodList, localizedCard, metricsCard, reviewCard, usageCard){
  const row=(l,c)=>`<div style="display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)"><div class="muted" style="width:100px;flex:none;font-size:13px">${l}</div><div style="flex:1;min-width:0">${c||'<span class="muted">—</span>'}</div></div>`;
  const body=`
      ${hasCover(v)?`<div class="cv-view"><img src="${esc(coverUrl(v))}" alt="${T("影片封面","Cover")}" loading="lazy"></div>`:''}
      ${row(T("編號","Code"), esc(vidCode(v)))}
      ${row(T("影片最終標題","Final title"), esc(zhTW(v.finalTitle||"")))}
      ${row(T("原始片名","Raw title"), esc(zhTW(v.rawName||"")))}
      ${row(T("影片貼文文案","Post caption"), esc(zhTW(v.name||""))+enSubLine(v))}
      ${row(T("影片文案","Script"), (v.videoCopy?esc(zhTW(v.videoCopy)).replace(/\n/g,'<br>'):'')+((currentRole()==="intl"&&!v.locale&&v.videoCopyEn)?`<div class="vt-en">${esc(v.videoCopyEn).replace(/\n/g,'<br>')}</div>`:''))}
      ${row(T("參考來源","Reference"), v.refLink?`<a href="${esc(v.refLink)}" target="_blank" rel="noopener noreferrer">${T("開啟參考來源","Open reference")}</a>`:'')}
      ${row(T("標籤","Tags"), tags.length?tags.map(t=>`<span class="tag">${esc(dataLabel(t))}</span>`).join(" "):'')}
      ${isSourceVid(v)?row(T("原本語言","Original language"), esc(origLangLabel(origLangOf(v)))):''}
      ${row(T("片源","Source"), esc(dataLabel(v.source||"")))}
      ${row(T("階段","Stage"), `<span class="pill ${dispStage(v)==='待審核'?'wa':(v.stage==='已上片'||v.stage==='已完成'?'ok':(v.stage==='剪輯中'?'wa':''))}">${esc(stageLabel(dispStage(v)))}</span>`)}
      ${row(T("剪輯人員","Editor"), esc(v.editor||""))}
      ${row(T("建立者","Created by"), v.createdBy?`${esc(dispName(v.createdBy))}${v.createdAt?` <span class="muted" style="font-size:12px">${esc(String(v.createdAt).slice(0,10))}</span>`:''}`:'')}
      ${row(T("商品","Products"), prodList.length?prodList.map(p=>esc(p.name)+(p.price?`（NT$${esc(p.price)}${p.salePrice?T(`／寵粉價 NT$${esc(p.salePrice)}`,` / Fan price NT$${esc(p.salePrice)}`):''}）`:"")).join("、"):'')}
      ${row(T("商品頁網址","Product page"), v.productUrl?`<a href="${esc(v.productUrl)}" target="_blank">${esc(v.productUrl)}</a>`:'')}
      ${row(T("預排上片日","Scheduled"), esc(v.scheduledDate||""))}
      ${row(T("存檔資料夾（毛片・成片・二創・封面都在這）","Drive folder (footage, cuts, remakes, cover)"),
            vidRawLink(v)?`<a href="${esc(vidRawLink(v))}" target="_blank">${T("開啟","Open")}</a>`:'')}
      ${editLinksHTML(v.productUrl)}
      ${localizedCard}
      ${metricsCard}
      ${reviewCard}
      ${usageCard}`;
    MODAL_DIRTY=false;
    document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">${head}${body}</div></div>`;
    return;
}
function openVideoModal(id, edit, fromWork){
  const v = vid(id)||{};
  // v146：海外進來的守門拿掉了。
  //
  // 舊的守門把海外導到一張唯讀卡，那張卡假設「一定有台灣拍好的毛片跟成片可以看」——
  // 對還沒拍的腳本整段都是錯的，而且沒有編輯視窗就沒有存檔資料夾、沒有階段、
  // 不能認領，等於海外根本不能自己拍自己傳。
  //
  // 新流程是一份腳本發給兩組人各拍各的語言，所以海外要的就是**同一個視窗**，
  // 只是介面走 T() 出英文。這個視窗本來就整份 T() 過了。
  const s=STATE.settings||{};
  const sources=brandSetting("sources")||["老闆自拍","外部公司"];
  const users=(STATE.users||[]).filter(u=>u.role==="editor").map(u=>u.name);
  const stages=["待處理","剪輯中","已完成","已上片"];
  const tags=videoTagsOf(v);
  const prodList=(Array.isArray(v.products)?v.products.filter(p=>p&&p.name):[]);
  const reviewCard = reviewCardHTML(v);
  const metricsCard=vidMetricsCard(v);
  // 一創剪輯不需要看到二創版本的狀況（減少干擾）；做二創的人與管理層才顯示
  const localizedCard = (seesIntl() ? localizedVersionsCard(v) : "")
                      + (seesTW()   ? (shopeeVersionsCard(v) + msVersionsCard(v) + rmkVersionsCard(v)) : "");
  const rawLock=rmkNameLock(v);   // 原毛片名鎖不鎖（老闆：原始腳本名和原毛片名禁止修改）
  const usageCard = id&&usageList(v).length?`<div class="card" style="background:var(--panel2)"><b>使用紀錄（共 ${usageList(v).length} 次）</b>
      <table class="responsive"><thead><tr><th>上片日期</th><th>連結</th><th>排片人</th></tr></thead><tbody>
      ${usageList(v).map(u=>`<tr><td data-label="上片日期">${esc(u.date)}</td><td data-label="連結">${u.link?`<a href="${esc(u.link)}" target="_blank">開啟</a>`:'<span class="muted">—</span>'}</td><td data-label="排片人">${esc(u.by||"")}</td></tr>`).join("")}
      </tbody></table></div>`:"";
  const head=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 14px">
      <h3 style="margin:0">${T("影片內容","Video details")}</h3>
      <div style="display:flex;gap:6px;align-items:center">
        ${edit?'':`<button class="btn sec sm" type="button" onclick="openVideoModal('${id}',true)">${T("編輯","Edit")}</button>`}
        <button class="btn sec sm" type="button" onclick="${edit?'tryExitVideoEdit()':'closeModal()'}" title="${T("關閉","Close")}">×</button>
      </div></div>`;

  if(!edit){ vidViewModal(v, id, head, tags, prodList, localizedCard, metricsCard, reviewCard, usageCard); return; }

  // 折疊分組（v111）：四個人輪流做全部的事，所以不能依角色隱藏 —— 依「資料類型」折。
  // 每次都要看的留在上面；其餘收起來，但只要裡面已經有資料就自動展開（不然會以為是空的）。
  const hasProd = prodList.length>0 || !!String(v.productUrl||"").trim();
  // 存檔資料夾從這一折搬到上面（拍毛片的人一進來就要看到，不是上片後才填），
  // 所以這裡不再拿 driveFolder 當「有沒有料」的依據。
  // v197：還沒補上片連結而且已經該補了 → 這一區自己打開。
  // 收起來的輸入格等於不存在，燈號叫人去補、點進來又找不到，比沒有還糟。
  const hasPost = usageList(v).length>0 || (Array.isArray(v.metrics)&&v.metrics.length>0) || pubLinkFresh(v);
  // 「進階」一律收起來（都是選填、少碰的欄位）。裡面有東西時在標題上標個數字
  // 提示，這樣不用打開也知道有料 —— 比自動展開安靜，又不會讓人漏看。
  // 注意 name 不能拿來判斷：存檔時它預設會跟原始片名一樣，等於永遠有值。
  const advFilled = [ String(v.name||"").trim() && String(v.name||"").trim()!==String(v.rawName||"").trim(),
                      String(v.refLink||"").trim(), String(v.note||"").trim() ].filter(Boolean).length;
  const body=`
    <div class="cv-head">
      ${coverSlotHTML(v, id)}
      <div class="cv-head-f">
        <label style="margin-top:0" for="e_final">${T("影片最終標題","Final title")}</label>
        <input id="e_final" value="${esc(v.finalTitle||"")}" placeholder="${finalTitleOpen(v)?T("成片實際用的標題","The title the finished video goes out with"):T("開始剪輯後才能填","Opens once editing starts")}"
          ${finalTitleOpen(v)?'style="width:100%"':`readonly title="${T("拍攝完畢、開始剪輯後才能填","Filmed and in editing first")}" style="width:100%;background:var(--panel2);color:var(--muted)"`}>
        ${finalTitleOpen(v)?"":`<div class="muted" style="font-size:11px;margin-top:4px">🔒 ${T("拍攝完畢、開始剪輯後才能填","Opens once the video is filmed and in editing")}</div>`}
        <label>${T("編號 ／ 原始片名","Code / Raw title")}</label>
        <div class="row" style="gap:8px">
          <input id="e_code" value="${esc(vidCode(v))}" style="flex:none;width:78px;text-align:center" placeholder="${T("編號","Code")}">
          <input id="e_raw" value="${esc(v.rawName||"")}" placeholder="${T("原始片名","Raw title")}"
            style="flex:1;min-width:0${rawLock?";background:var(--panel2);color:var(--muted)":""}"
            ${rawLock?`readonly title="${esc(rawLock)}"`:""}>
        </div>
        ${rawLock?`<div class="muted" style="font-size:11px;margin-top:4px">🔒 ${esc(rawLock)}</div>`:""}
        ${enFieldHTML("e_nameEn", T("英文片名","English title"), v.nameEn||"", "e_raw")}
      </div>
    </div>
    ${isSourceVid(v)?`<label>${T("原本語言（這支影片是什麼語言拍的）","Original language")}</label>
    <select id="e_lang" onchange="renderSchedBox()">${ORIG_LANGS.map(([k,l],i)=>`<option value="${k}" ${origLangOf(v)===k?'selected':''}>${T(l,["Chinese","Thai","English","Malaysia"][i])}</option>`).join("")}</select>
    <div class="muted" style="font-size:11px;margin:4px 0 0">${T(
      "這只是標「這支是用什麼語言拍的」。設成泰文或英文，它會歸到影片庫上面的「海外」分頁 —— 大家照樣看得到，只是分開放。",
      "This only records what language it was shot in. Thai or English files it under the “Overseas” tab in the library — everyone can still see it, it's just kept separately.")}</div>`:''}
    <label>${T("影片文案（影片中 IP 的口播台詞）","Script (spoken lines)")}</label>
    <textarea id="e_vcopy" class="grow" rows="1" autocomplete="off" onfocus="vcopyOpen()"
      title="${T("點一下展開成 6 排比較好編輯","Click to expand for easier editing")}">${esc(v.videoCopy||"")}</textarea>
    ${enFieldHTML("e_vcopyEn", T("英文腳本","English script"), v.videoCopyEn||"", "e_vcopy", true)}
    ${familyDriveField(v,"e_drive") || ownerDriveField(v,"e_drive")}
    <label>${T("預排上片日期","Scheduled upload date")}</label>
    <div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap">
      <div style="flex:2 1 170px;min-width:0">
        <div class="dateField"><span class="dateIco">🗓</span><input id="e_date" type="date" value="${esc(v.scheduledDate||"")}"></div></div>
      ${/* v177：日期旁邊多一格「幾點」，只選整點 */''}
      <div style="flex:1 1 116px;min-width:0">
        <label style="margin:0 0 2px;font-size:12px">${T("幾點上片","Time")}</label>
        <select id="e_time" style="width:100%">${hourOptions(v.publishTime)}</select></div>
    </div>
    <div id="e_schedbox">${schedBoxHTML(v)}</div>
    ${tagPickerHTML("e", v.tags||(v.subTag?[v.subTag]:[]))}
    ${reviewCard}
    ${fold(T("商品與導購","Products & links"), prodList.length||null, `
      ${prodHintHTML("e", needsProduct(v))}
      ${productRows("e", v.products)}
      <label>${T("商品官網連結","Product page URL")}</label><input id="e_url" value="${esc(v.productUrl||"")}" oninput="renderEditLinks()" placeholder="https://www.tzgrotw.tw/products/...">
      <div id="e_links">${editLinksHTML(v.productUrl)}</div>`, hasProd || needsProduct(v), "e_prodfold")}
    ${/* v197（老闆指定）：台灣源片也要有「上片連結」這一格。
          v136 當初把「缺上片連結」的燈號從源片拿掉，理由是「那一格根本沒有地方可以填」——
          拿填不了的欄位當缺漏＝亮一個永遠熄不掉的紅字。那個理由完全正確，
          所以這次的順序是**先補上輸入格**，燈號才跟著回來（見 needPostLink）。
          為什麼要緊：那條網址是「我們這支片」對上「平台上那則貼文」的唯一鑰匙 ——
          沒有它，平台回來的觀看數接不回任何一支片。 */''}
    ${fold(T("上片後","After publishing"), null, `
      <label>${T("上片連結（這支片發在平台上的那一則）","Post link (where this went live)")}</label>
      <input id="e_pub" value="${esc(v.publishedLink||"")}" placeholder="https://www.facebook.com/... / https://www.instagram.com/...">
      ${(()=>{ const n=vidPostLinks(v).filter(x=>x.link!==String(v.publishedLink||"").trim()).length;
        return n?`<div class="muted" style="font-size:12px;margin-top:4px">同步已經對到這支片的 <b>${n}</b> 則貼文（看下面「平台成效」，日期點得開）—— 這一格不填也對得回來。</div>`:""; })()}
      <div class="muted" style="font-size:12px;margin-top:4px">${T(
        "貼上這支片實際發出去的那一則貼文網址。之後要對得回觀看數、判斷哪支流量好，靠的就是它。",
        "Paste the actual post URL. This is what ties the video back to its view counts.")}</div>
      ${metricsCard}
      ${usageCard}`, hasPost, "e_postfold")}
    ${localizedCard?fold(T("其他語言版本","Other language versions"), null, localizedCard, false):''}
    ${fold(T("進階","Advanced"), advFilled||null, `
      <label>${T("影片貼文文案（不填則同原始片名）","Post caption (defaults to raw title)")}</label>
      ${/* 貼文文案是一整段（含換行、標籤），跟口播台詞一樣要能展開成多行；
           以前是單行 <input>，長文案只看得到最前面一小截。點一下展開成 6 排。 */''}
      <textarea id="e_name" class="grow" rows="1" autocomplete="off" onfocus="vcopyOpen('e_name')"
        placeholder="${T("影片貼文文案","Post caption")}"
        title="${T("點一下展開成 6 排比較好編輯","Click to expand for easier editing")}">${esc(v.name||"")}</textarea>
      <label>${T("參考來源的網址（選填）","Reference link (optional)")}</label>
      <input id="e_ref" type="url" value="${esc(v.refLink||"")}" placeholder="${T("這支的靈感／參考影片是哪來的，貼網址","Where this idea came from — paste a link")}">
      ${/* 存檔資料夾的輸入框住在這裡（主畫面那一格只顯示連結）。
           空的時候這裡是空盒子，輸入框還在主畫面上等人填。 */''}
      ${advDriveField(v,"e_drive")}
      <div class="grid cols2">
        <div><label>${T("片源","Source")}</label><select id="e_src">${sources.map(c=>`<option value="${esc(c)}" ${v.source===c?"selected":""}>${esc(dataLabel(c))}</option>`).join("")}</select></div>
        <div><label>${T("階段","Stage")}</label>
          ${["boss","manager"].includes(currentRole())
            ? `<select id="e_stage">${stages.map(c=>`<option value="${esc(c)}" ${v.stage===c?"selected":""}>${esc(stageLabel(c)||c)}</option>`).join("")}</select>`
            : `<input id="e_stage" value="${esc(stageLabel(v.stage||"待處理")||v.stage||"待處理")}" readonly disabled style="background:var(--panel2)">
               <div class="muted" style="font-size:11px;margin:4px 0 0">${T("剪好了請用工作頁的「完成 ✔」，階段會自動走","Use “Done ✔” on your work page — the stage moves itself")}</div>`}</div>
      </div>
      <label>${T("剪輯人員","Editor")}</label><select id="e_editor"><option value="">—</option>${(v.editor&&!users.includes(v.editor)?[v.editor]:[]).concat(users).map(u=>`<option ${v.editor===u?"selected":""}>${esc(u)}</option>`).join("")}</select>
      <label>${T("備註","Notes")}</label><input id="e_note" value="${esc(v.note||"")}" placeholder="${T("補充說明（選填）","Optional notes")}">`, false)}
    ${((currentRole()==="boss"||currentRole()==="manager") && (isPublished(v) || (v.stage==="剪輯中" && !(v.editor||v.claimedBy))))?`<div class="card" style="border-color:var(--accent)">
      <button class="btn sm" type="button" onclick="reworkVideo('${id}')">移到剪輯的今日工作</button>
      <span class="muted" style="font-size:12px;margin-left:8px">${(v.editor||v.claimedBy)?`退回「${esc(v.editor||v.claimedBy)}」重剪`:"這支無人認領，按下可指定剪輯"}</span>
    </div>`:''}
    ${/* 主管也要退得了片（決策 8：不新增組長職位，改把這顆補給 boss／manager，與上面那顆並存） */
      (v.stage==="剪輯中")?`<div class="card">
      <button class="btn sec sm" type="button" onclick="closeModal();unclaimVid('${id}')">${T("退回（放回待剪清單）","Return to the pool")}</button>
      <span class="muted" style="font-size:12px;margin-left:8px">${T("不會刪除影片，只是退回給大家重選","Nothing is deleted — it goes back to the shared pool")}</span>
    </div>`:''}
    <div class="card" style="border-color:var(--red)">
      <button class="btn danger sm" type="button" onclick="delVideo('${id}')">${T("刪除這支影片","Delete this video")}</button>
      <span class="muted" style="font-size:12px;margin-left:8px">${T("需二次確認：移到回收桶（會記錄是誰刪的），管理員可救回","Asks to confirm — goes to the recycle bin (logged with your name); the admin can restore it")}</span>
    </div>`;
  const foot=`<div class="modalFoot">
      <button class="btn sec" type="button" onclick="cancelVideoEdit()">${T("取消編輯","Cancel")}</button>
      <button class="btn" id="vmSave" type="button">${fromWork?T('儲存並完成','Save & finish'):T('儲存修改','Save')}</button></div>`;
  MODAL_DIRTY=false; MODAL_SAVE=()=>saveVideo(id); MODAL_VID=id;
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()" oninput="MODAL_DIRTY=true" onchange="MODAL_DIRTY=true">${head}${body}${foot}</div></div>`;
  document.getElementById("vmSave").onclick=async()=>{ const ok=await saveVideo(id); if(!ok) return;
    if(fromWork){ await write("POST",`/api/videos/${id}/finish`,{scheduledDate:val("e_date")||null},"已完成（保留在工作列，下班後消失）"); }
    closeModal(); };
}
async function saveVideo(id){
  const v0=vid(id)||{};   // 毛片連結那一格已經併進資料夾，舊值原封不動留著
  // 銷售商品 與 商品頁網址 須一起填或一起空白（只填一邊 → 擋下不存）
  const products=collectProducts("e"); const productUrl=val("e_url").trim();
  const hasProd=products.some(p=>p&&p.name);
  if(hasProd && !productUrl){ toast(T("有填銷售商品就要一起填『商品頁網址』，否則無法導購","Products need the product page URL too"),true); return false; }
  if(productUrl && !hasProd){ toast(T("有填『商品頁網址』就要至少填一個銷售商品（品名）","A product page URL needs at least one product name"),true); return false; }
  // 英／泰拍的源片排的是英／泰月曆，而那些月曆依帳號分。排了日期卻沒選帳號的話，
  // 這支會兩本月曆都看不到 —— 排了等於沒排，所以擋下來。
  if(document.getElementById("e_acct")){
    const lang=val("e_lang")||"";
    if(INTL_LOCALES.includes(lang) && String(val("e_date")||"").trim() && !String(val("e_acct")||"").trim()){
      toast(T("這支是"+origLangLabel(lang)+"拍的，排程要一起選帳號 —— 不然它不會出現在任何一本月曆上",
              "This one was shot in "+origLangLabel(lang)+" — pick the account too, or it won't show on any schedule"),true);
      return false; }
  }
  const tags=[...new Set(collectTags("e").map(renameTag))];
  if(hasProd && !tags.includes("寵粉")) tags.push("寵粉");   // 有銷售商品 → 自動帶「寵粉」標籤
  await persistNewTags(tags);
  const mainType = tags.some(t=>["代理","招商","代理招商"].includes(t))?"代理招商"
    :((tags.some(t=>String(t).includes("寵粉"))||tags.some(t=>["帶貨","銷售"].includes(t)))?"寵粉":"");  // 無對應標籤＝不分類
  // 鎖住的原始片名一律回存舊值，不讀畫面上那一格。唯讀只是擋手滑，
  // 擋不住 devtools 或舊分頁 —— 而這個欄位一改，那支片的成效就整批對不回來。
  const rawName = rmkNameLock(v0) ? String(v0.rawName||"") : zhTW(val("e_raw"));
  // 沒有這一格的視窗（二創殼等）、或這支片還沒開始剪（鎖住）時，不要動到舊值
  const finalTitle=(document.getElementById("e_final") && finalTitleOpen(v0)) ? zhTW(val("e_final").trim()) : String(v0.finalTitle||"");
  const video={code:val("e_code").trim(), rawName, finalTitle, name:zhTW(val("e_name").trim()||rawName.trim()), videoCopy:zhTW(val("e_vcopy").trim()), mainType,tags,subTag:tags[0]||"",
    products, productUrl,
    source:val("e_src"),
    // 階段：只有管理員／經理人那一格是真的下拉；其他人看到的是 disabled 的唯讀格
    // （而且顯示的是介面語言的字），讀它會把畫面上的字寫進資料庫。
    stage:["boss","manager"].includes(currentRole())?val("e_stage"):String(v0.stage||"待處理"),
    editor:val("e_editor"),
    scheduledDate:val("e_date")||null,
    // v177：幾點上片（只有整點）。沒有這一格的視窗（二創殼等）不要動到舊值
    publishTime:document.getElementById("e_time") ? val("e_time") : String(v0.publishTime||""),
    driveFolder:val("e_drive"), rawLink:String(v0.rawLink||""),
    // v197：上片連結。沒有這一格的視窗（二創殼走 i_pub／{p}_pub）不要動到舊值
    publishedLink:document.getElementById("e_pub") ? val("e_pub").trim() : String(v0.publishedLink||""),
    // 帳號：只有英／泰源片那一格會出現；沒出現就不要動舊值（二創殼的帳號是建立時定的）
    account:document.getElementById("e_acct") ? val("e_acct").trim() : String(v0.account||""), refLink:val("e_ref").trim(), note:zhTW(val("e_note").trim()),
    // 英文欄位：人工貼回來的，一律照原樣存（不要跑簡繁轉換，那是給中文用的）
    nameEn:val("e_nameEn").trim(), videoCopyEn:val("e_vcopyEn").trim()};
  if(document.getElementById("e_lang")) video.origLang=val("e_lang")||"";   // 一創原本才有這個欄位
  const ok=await write("PUT",`/api/videos/${id}`,{video},T("已更新影片","Video updated"));
  // 改「剪輯人員」＝把這支片派給某個人。實務上大家都是走這條，不是走儀表板那張
  // 「指派毛片」卡（正式資料：那張卡兩個月只用過 2 次，但用改欄位派工的有一千多次）。
  // 這條路刻意不擋 —— 擋了會卡住四五個人每天在做的事。但要留下紀錄，
  // 不然老闆事後查不到「這支是誰派給誰的」。
  if(ok) logEditorChange(v0, video.editor);
  return ok;
}
// 只有真的換人才記：存個檔沒動到這一格的不要洗版
function logEditorChange(v0, next){
  const before=String((v0&&v0.editor)||"").trim(), after=String(next||"").trim();
  if(before===after) return;
  const who=currentUser();
  const act = !after ? "取消指定剪輯"
            : !before ? (after===who ? "指定自己剪" : "指派剪輯給 "+after)
            : (after===who ? "改成自己剪（原本 "+before+"）" : "改派剪輯：" +before+" → "+after);
  logA(act, vidTitle(v0));
}

// ===================================================================
// 海外剪輯（Intl Editor）— 全英文：挑台灣完成片 → 建英文版 → 翻譯重剪 → 上傳
// 英文版＝一筆 locale:"en" 的影片，sourceVideoId 指回台灣源片；沿用認領/完成流程與影片庫。
// ===================================================================
let INTL_Q="";
let INTL_LIB_LOC="";      // 海外影片庫的語言篩選（""＝全部）
let INTL_LOC="en";        // 海外月曆現在看的語言（en/th）
// 在地化語言（海外二創）：一種角色、建立時選語言；皆用英文操作介面
// 馬來西亞已移到台灣區（channel:"ms"，比照蝦皮由台灣剪輯做），海外只剩 英/泰
// ===================================================================
// 衍生版本線（四條）：蝦皮／馬來西亞走 channel 欄位，英文／泰文走 locale 欄位。
// 建立／認領／退回／完成／改期／月曆計數 全部共用下面這組 line* 函式 ——
// 改流程只要改一次，四條線同時生效（顯示文字仍各線自訂，由呼叫端傳入）。
// ===================================================================
const LINES={
  shopee:{ key:"shopee", field:"channel", priceKey:"shopee", acctKey:"shopeeAccounts", targetKey:"shopeeDailyTarget" },
  ms:    { key:"ms",     field:"channel", priceKey:"ms",     acctKey:"msAccounts",     targetKey:"msDailyTarget" },
  // Boss Sunny（v142）：本來是一家獨立公司，但它只需要自己的一份上片行事曆，
  // 不需要獨立的影片庫／編號／標籤。降級成一條「線」剛好 —— 跟蝦皮、馬來同一套機制。
  sunny: { key:"sunny",  field:"channel", priceKey:"shopee", acctKey:"sunnyAccounts",  targetKey:"sunnyDailyTarget" },
  en:    { key:"en",     field:"locale",  priceKey:"en",     acctKey:"",               targetKey:"intlDailyTarget" },
  th:    { key:"th",     field:"locale",  priceKey:"th",     acctKey:"",               targetKey:"intlDailyTarget" },
};
function lineOf(v){ return String((v&&(v.channel||v.locale))||""); }                 // 這支屬於哪條線（空＝台灣源片）
function lineMatch(v,k){ const L=LINES[k]; return !!L && String((v||{})[L.field]||"")===k; }
// 這支片的**排程**屬於哪一個月曆。
//
// 二創殼看它自己那條線（蝦皮／馬來／Boss Sunny／英文／泰文）。
// 源片看它是用什麼語言拍的 —— 英文／泰文拍的源片排的是英文／泰文月曆，不是中文的。
//
// v147 之前源片一律算中文月曆。那時候海外根本建不了英文源片，所以踩不到；
// v146 打開「海外可以自己拍」之後就會踩到：海外排了日期，中文月曆多算一支英文片，
// 英文月曆卻看不到它 —— 兩邊的數字都是錯的。
function schedLineOf(v){
  // 二創殼跟原片走**同一本月曆**：二創就是台灣當天要出的其中一支，不像蝦皮／馬來／
  // 英／泰那樣各有自己的行事曆。少了這一行，lineOf 會回 "remake"，這支就掉進一本
  // 不存在的月曆 —— 排了日期卻哪裡都看不到，等於排了也不知道自己排過。
  // 只往上找一層：二創的二創一律掛回原片（建立時就擋掉了），這裡再保險一次，
  // 免得資料壞掉時互相指來指去把瀏覽器轉死。
  if(isRemake(v)){ const s=vid(v.sourceVideoId); return (s&&!isRemake(s))?schedLineOf(s):"tw"; }
  const l=lineOf(v); if(l) return l;
  const o=origLangOf(v);
  return INTL_LOCALES.includes(o) ? o : "tw";
}
function lineAccounts(k){ const L=LINES[k]; if(!L) return [];
  if(L.acctKey){ const a=STATE.settings&&STATE.settings[L.acctKey]; return Array.isArray(a)?a.filter(x=>String(x||"").trim()):[]; }
  return intlAccountsFor(k).map(a=>a.name); }
function lineTarget(k){ const L=LINES[k]; if(!L) return 2;
  const v=STATE.settings&&STATE.settings[L.targetKey]; return (v!=null&&v!=="")?(+v||0):2; }
function lineVersionsOfSrc(k, sourceId){ return versionsOfSrc(sourceId).filter(v=>lineMatch(v,k)); }
// 用 schedLineOf 不是 lineMatch：英／泰月曆除了二創殼，還要收「用那個語言拍的源片」。
// 蝦皮／馬來／Boss Sunny 的 schedLineOf 就等於它的 channel，行為完全沒變。
function lineDayList(k, date, acct){ return (STATE.videos||[]).filter(v=>schedLineOf(v)===k && v.account===acct && String(v.scheduledDate||"").slice(0,10)===date); }
function lineDayBreak(k, date, acct){ const total=lineDayList(k,date,acct).length, target=lineTarget(k);
  return {total, target, short:Math.max(0,target-total), full: total>=target}; }
// 來源片池：四條線共用「已完整上傳的中文舊片」，互相排除彼此的衍生版本
function lineSourcePool(){ return (STATE.videos||[]).filter(v=> isSourceVid(v) && isPublished(v) && vidIsOld(v)); }
// 建立版本殼（指派給自己；同源片同帳號不重複）。msg 由各線提供，行為只有這一份
// 建立版本時自動帶的名稱後綴。寫進資料庫的字串不能用 T()：
// 存進去的值不該跟著「現在是誰在看」變。英／泰用英文後綴，那是它們自己畫面的語言。
const VER_SUFFIX_RAW={ shopee:"（蝦皮版）", ms:"（馬來西亞版）",
                       en:" (English version)", th:" (Thai version)" };
// 已經帶過後綴的不再補第二次（重覆建立、或人工改過名字都算）
function withVerSuffix(base, k){
  const sfx=VER_SUFFIX_RAW[k]||""; base=String(base||"").trim();
  if(!sfx || !base) return base;
  const bare=sfx.replace(/[（）()\s]/g,"");
  return base.replace(/[（）()\s]/g,"").includes(bare) ? base : (base+sfx);
}
function createLineVersion(k, sourceId, account, msg){
  const L=LINES[k]; if(!L){ toast(T("未知的平台","Unknown line"),true); return; }
  account=account||"";
  const s=vid(sourceId); if(!s){ toast(msg.notFound,true); return; }
  if(!isPublished(s)){ toast(msg.notPublished,true); return; }
  if(account && (STATE.videos||[]).some(v=>v.sourceVideoId===sourceId && lineMatch(v,k) && v.account===account)){
    toast(msg.dup(account),true); return; }
  // 名稱：海外（英／泰）優先用源片的英文名當底，台灣（蝦皮／馬來）用中文名；再一律補上該線的後綴。
  // 剪輯還是可以自己改，這只是省一次複製貼上，順便讓片名一眼看得出是哪一版。
  const draft=(INTL_LOCALES.includes(k) ? stripHash(s.nameEn||"") : "") || stripHash(s.name||s.rawName||"");
  const rec=newVideoRecord({ [L.field]:k, account, sourceVideoId:sourceId,
    rawName:(s.name||s.rawName||""), name:withVerSuffix(draft,k), videoCopy:"",
    driveFolder:String(s.driveFolder||"").trim(),   // 存檔位置跟源片同一個資料夾（剪好後自己換成自己的檔案連結）
    products:(s.products||[]).filter(p=>p&&p.name).map(p=>({name:p.name,price:p.price||"",salePrice:p.salePrice||"",link:p.link||""})),
    productUrl:s.productUrl||"", mainType:s.mainType||"", source:s.source||"",
    stage:"待處理", assignedTo:currentUser() });
  write("POST","/api/videos",{video:rec},msg.ok(account)).then(ok=>{ if(ok) render(); });   // 留在原頁刷新，不跳走
}
// 退回待處理（放回公用池重選）
function lineUnclaim(id, askMsg, okMsg){ if(!confirm(askMsg)) return; write("POST",`/api/videos/${id}/unclaim`,{},okMsg); }
// 完成：不強制先填上傳連結（先排日期、到日子上傳後再回來補）→ 進入「待審核」
function lineFinish(id, askMsg, okMsg){ const v=vid(id)||{};
  if(!confirm(askMsg)) return;
  write("POST","/api/videos/"+id+"/finish",{name:v.name||null,driveFolder:v.driveFolder||"",publishedLink:v.publishedLink||"",scheduledDate:v.scheduledDate||null},okMsg).then(ok=>{ if(ok) render(); });
}
// 退回資料庫：只移除「還沒開始做」的版本殼，不動源片、不進回收桶
function lineDiscard(k, id, msg){ const v=vid(id)||{};
  if(!(lineMatch(v,k) && v.stage==="待處理")){ toast(msg.notAllowed,true); return; }
  if(!confirm(msg.ask(v))) return;
  write("DELETE","/api/videos/"+id+"/purge",{},msg.ok(v)).then(ok=>{ if(ok) render(); });
}
// 排程調整：只改預排上片日／移出當天，影片本身不動
function lineReschedule(id, nd, okMsg, after){ if(!nd) return; write("PUT",`/api/videos/${id}`,{video:{scheduledDate:nd}},okMsg).then(ok=>{ if(ok&&after) after(); }); }
function lineUnschedule(id, askMsg, okMsg, after){ if(!confirm(askMsg)) return;
  write("PUT",`/api/videos/${id}`,{video:{scheduledDate:null}},okMsg).then(ok=>{ if(ok&&after) after(); }); }
const INTL_LOCALES=["en","th"];
const LOCALE_NAME={en:"English",th:"ไทย (Thai)",ms:"Bahasa (Malay)"};   // ms 保留給顯示/翻譯用
const LOCALE_SHORT={en:"EN",th:"TH",ms:"MS"};
const LOCALE_GT={en:"en",th:"th",ms:"ms"};   // Google 翻譯目標語言
function localeName(l){ return LOCALE_NAME[l]||String(l||"").toUpperCase(); }
function localeShort(l){ return LOCALE_SHORT[l]||String(l||"").toUpperCase(); }
function gtranslate(text, tl){ return "https://translate.google.com/?sl=zh-TW&tl="+(tl||"en")+"&op=translate&text="+encodeURIComponent(String(text||"").slice(0,1800)); }
// ── 中文欄位底下配一個英文欄位（v141）────────────────────────────────
// 第一格中文、第二格英文，旁邊一顆翻譯圖示：點下去開 Google 翻譯，
// **中文內容已經帶在網址裡**，人只要複製結果貼回第二格，之後想改就自己改。
// 刻意做成半自動：不串翻譯 API，翻出來的東西一定有人看過才會存進去。
// srcId＝旁邊那個中文欄位的 id，按下去的當下才去讀它（使用者可能剛改過還沒存）。
function enFieldHTML(id, label, val0, srcId, big){
  return `<label style="margin-top:10px">${esc(label)}
      <a class="tricon" href="javascript:void(0)" onclick="trOpen('${esc(jsEsc(srcId))}')"
         title="${T("用 Google 翻譯這一格的中文，翻好自己貼回來","Translate the Chinese above with Google Translate, then paste it back")}">文<span>A</span></a>
    </label>
    ${/* 展開要走 vcopyOpen：只寫 this.rows=6 的話不會加上 open class，
          CSS 的 .grow.open{overflow:auto} 就不生效，展開後長文字會被裁掉看不到。 */''}
    ${big ? `<textarea id="${esc(id)}" class="grow" rows="1" autocomplete="off" onfocus="vcopyOpen('${esc(jsEsc(id))}')"
              placeholder="${T("英文腳本（按上面的翻譯，貼回來後可以自己改）","English script — translate above, paste back, edit freely")}">${esc(val0)}</textarea>`
          : `<input id="${esc(id)}" value="${esc(val0)}"
              placeholder="${T("英文片名（按上面的翻譯，貼回來後可以自己改）","English title — translate above, paste back, edit freely")}">`}`;
}
// 開 Google 翻譯，把那一格當下的中文帶過去
function trOpen(srcId){
  const t=String(val(srcId)||"").trim();
  if(!t){ toast(T("上面那一格還沒有中文可以翻","Nothing to translate yet"),true); return; }
  try{ window.open(gtranslate(t,"en"), "_blank", "noopener"); }
  catch(e){ toast(T("開不了翻譯視窗，請檢查瀏覽器有沒有擋彈出視窗","Couldn't open the translator — check your popup blocker"),true); }
}
// 商品原價／售價（寵粉價）換算：海外二創依「源片」商品價格即時換算成對應幣別顯示（唯讀，只有源片能編輯）
// 每個平台（含蝦皮）另有「加乘」倍數：顯示價 = 源片價 × 匯率 × 加乘（蝦皮同幣別，匯率固定 1、只吃加乘）
const DEFAULT_CURRENCY={en:"USD",th:"THB",ms:"MYR",shopee:"TWD"};
const CURRENCY_SYMBOL={USD:"$",THB:"฿",MYR:"RM",TWD:"NT$"};
function exchangeRateOf(key){ if(key==="shopee") return 1;   // 蝦皮＝台幣，不換匯
  const r=STATE.settings&&STATE.settings.exchangeRates&&STATE.settings.exchangeRates[key];
  return (r&&+r.rate>0)?+r.rate:1; }
function priceMultOf(key){ const r=STATE.settings&&STATE.settings.exchangeRates&&STATE.settings.exchangeRates[key];
  return (r&&+r.mult>0)?+r.mult:1; }
function currencyCodeOf(key){ if(key==="shopee") return "TWD";
  const r=STATE.settings&&STATE.settings.exchangeRates&&STATE.settings.exchangeRates[key];
  return (r&&r.code)||DEFAULT_CURRENCY[key]||"TWD"; }
// products＝來源片商品陣列；key＝"shopee"（台幣×加乘）或 en/th/ms（匯率×加乘）
function productPriceLine(products, key){
  const list=(products||[]).filter(p=>p&&p.name); if(!list.length) return '<span class="muted">—</span>';
  const f=exchangeRateOf(key)*priceMultOf(key);
  const sym=CURRENCY_SYMBOL[currencyCodeOf(key)]||"";
  const saleLabel=(currentRole()==="intl"||key==="en"||key==="th")?"Fan price":"寵粉價";   // 海外視角一律英文；台灣區平台給中文同仁看中文
  return list.map(p=>{
    const orig=+p.price||0, sale=+p.salePrice||0;
    // 換算後無條件進位到整數（有小數就往上進，不讓匯率吃掉利潤）
    const priceTxt=orig?` ${sym}${Math.ceil(orig*f).toLocaleString()}`:'';   // 沒填原價就不顯示 0
    const saleTxt=sale?` <span style="color:var(--red)">${saleLabel} ${sym}${Math.ceil(sale*f).toLocaleString()}</span>`:'';
    return `${esc(p.name)}${priceTxt}${saleTxt}`;
  }).join(T('、',', '));
}
function srcOf(v){ return v&&v.sourceVideoId?vid(v.sourceVideoId):null; }
// 版本殼要跟著哪一支源片一起看（清單排序、標籤、語言都以它為準）。
// 源片被刪掉時退回自己，避免整個清單排序丟例外。
function anchorOf(v){ return isSourceVid(v) ? v : (srcOf(v)||v); }
// 建立版本時會把源片的存檔位置一起帶進來，方便存在同一個資料夾。
// 但那還是「源片的檔案」—— 要等剪輯換成自己剪好的那一支，才算這支自己的存檔連結。
function ownDrive(v){
  const d=String((v&&v.driveFolder)||"").trim(); if(!d) return false;
  if(isSourceVid(v)) return true;
  const s=srcOf(v); return !s || d!==String(s.driveFolder||"").trim();
}
// ── 存檔資料夾：一支片的家族只有一個（v142）──────────────────────
// 第一個拍好毛片的人建的那個資料夾就是唯一的位置，之後這支片衍生出來的
// 中文版、英文版、一創、二創**全部存在裡面**。
//
// 以前每個版本殼都有自己的「存檔連結」欄位，結果大家在每一格填一模一樣的東西
// （實際資料：501 支片配 486 個資料夾，平均一個資料夾放 1.0 支）—— 那些欄位
// 只是在製造重複輸入的機會，順便製造「填不一樣」的機會。
//
// 舊資料不回頭補：既有的片各自的資料夾就留著，新的走新規矩。
function familyDrive(v){
  if(!v) return "";
  const own=String(v.driveFolder||"").trim();
  if(own) return own;                         // 自己有就用自己的（含所有舊資料）
  const s=srcOf(v); return s?String(s.driveFolder||"").trim():"";   // 沒有就沿用源片的
}
// 資料夾這條規矩三個地方都要講（源片那一格、二創那一格、海外看源片的卡片），
// 所以只寫一次 —— 三個地方各寫一份遲早會走鐘。中英文都在，因為海外看的是英文介面。
function driveRuleLine(){
  return T("這支延伸出去的全部影片（中文版／英文版、一創／二創）跟封面，通通放進同一個資料夾。",
           "Everything that comes from this video — Chinese and English versions, first cuts and remakes, and the cover — all go in that same folder.");
}
// 版本殼的存檔欄位改成「唯讀＋說明」：位置由源片決定，不再讓人各填各的
function familyDriveField(v, idAttr){
  const d=familyDrive(v);
  const src=isSourceVid(v);
  if(src) return "";   // 源片自己那一格照舊（那就是「第一個人建的」那一格）
  // 有網址就顯示成點得開的連結（這一格本來就是唯讀的，沒有「編輯」）。
  // ⚠️ input 一定要留在畫面上（只是藏起來）—— 存檔是讀 val(idAttr)，
  //    把它拿掉的話存檔會把資料夾洗成空的。
  const ok=/^https?:\/\//i.test(d);
  return `<label>${T("存檔位置","File location")}</label>
    ${ok?`<div class="drivelink"><a href="${esc(d)}" target="_blank" rel="noopener noreferrer">${esc(d)}</a></div>`:""}
    <input id="${esc(idAttr)}" value="${esc(d)}" readonly
      style="background:var(--panel2)${ok?";display:none":""}" placeholder="${T("由源片決定","Set by the source video")}">
    <div class="muted" style="font-size:11px;margin-top:4px;line-height:1.6">${T(
      "這個資料夾是第一個拍好毛片的人開的，名字就是源片的檔名。",
      "This folder was created by whoever shot the raw footage first, and is named after the source video's file name.")}<br>
      ${driveRuleLine()}${T("你不用自己填。"," Nothing to fill in here.")}</div>`;
}
// 源片那一格：這是「第一個拍好毛片的人」要去 Google 雲端硬碟開資料夾的地方。
// 規矩寫在欄位旁邊，中英文都寫 —— 不然新人只會看到一個空白欄位，不知道要填什麼、
// 更不知道資料夾要取什麼名字。名字一律用這支的檔名，這樣資料夾跟片子對得起來。
//
// ── 輸入框住哪裡（v172，老闆指定）────────────────────────────────
// 網址一填完就變成超連結，**當下就變**，不用先存檔、也不用關掉再打開。
// 要改的話到下面「進階」裡面改 —— 主畫面這一格只負責「點開它」。
//
// 為什麼要這樣：這一格平常真正要做的動作是點開資料夾，不是改網址。
// 之前填完還是一長串網址躺在輸入框裡（老闆截圖就是這個畫面），
// 一長串看不出對不對、又佔一整格，而且很容易被誤按改掉。
//
// ⚠️ 全畫面只有**一個** id=e_drive 的 input，saveVideo 讀的就是它。
//    有網址時它一開始就長在「進階」裡；空的時候長在主畫面（拍毛片的人要馬上看得到）。
//    填完當下用 appendChild 把它整顆搬進「進階」—— 搬動不是複製，
//    複製一份會變成兩個同 id，val() 讀到哪一個就看運氣了。
const DRIVE_ADV_SLOT=(id)=>id+"_advslot";      // 「進階」裡放輸入框的位置
function driveIsUrl(s){ return /^https?:\/\//i.test(String(s||"").trim()); }
// 輸入框打完字（change／blur）：是網址就立刻變成連結，並把輸入框搬進「進階」
function driveTyped(id){
  const inp=document.getElementById(id); if(!inp) return;
  const val=String(inp.value||"").trim();
  const view=document.getElementById(id+"_view");
  const link=document.getElementById(id+"_a");
  const hint=document.getElementById(id+"_hint");
  const slot=document.getElementById(DRIVE_ADV_SLOT(id));
  if(!driveIsUrl(val)){                        // 還沒填完／貼錯 → 維持輸入框，不要搶著變
    if(view) view.style.display="none";
    if(hint) hint.style.display="none";
    return;
  }
  if(link){ link.setAttribute("href", val); link.textContent=val; }
  if(view) view.style.display="";
  if(hint) hint.style.display="";
  if(slot && inp.parentNode!==slot){ try{ slot.appendChild(inp); }catch(e){} }
}
function ownerDriveField(v, idAttr){
  if(!isSourceVid(v)) return "";
  const nm=String((v&&(v.rawName||v.name))||"").trim();
  const cur=String((v&&v.driveFolder)||"").trim();
  const ok=driveIsUrl(cur);
  // 已經有網址 → 輸入框不在這裡（在「進階」），這一格只有連結
  const input=`<input id="${esc(idAttr)}" value="${esc(cur)}" onchange="driveTyped('${esc(jsEsc(idAttr))}')"
      onblur="driveTyped('${esc(jsEsc(idAttr))}')"
      placeholder="${T("貼上 Google 雲端硬碟的資料夾網址","Paste the Google Drive folder URL")}">`;
  return `<label>${T("存檔資料夾（這支片的所有東西都放這裡）","Drive folder (everything for this video lives here)")}</label>
    <div class="drivelink" id="${esc(idAttr)}_view" ${ok?"":'style="display:none"'}>
      <a id="${esc(idAttr)}_a" href="${esc(ok?cur:"about:blank")}" target="_blank" rel="noopener noreferrer">${esc(cur)}</a>
    </div>
    ${ok?"":input}
    <div class="muted" id="${esc(idAttr)}_hint" style="font-size:11px;margin-top:4px${ok?"":";display:none"}">${T(
      "要換成別的資料夾：拉到下面的「進階」裡改。","To point this at a different folder, change it under “Advanced” below.")}</div>
    <div class="muted" style="font-size:11px;margin-top:4px;line-height:1.6">
      ${T("第一個拍好毛片的人：先到 Google 雲端硬碟開一個新資料夾，名字就用這支的檔名",
          "Whoever shoots the raw footage first: create a new folder in Google Drive, named after this video's file name")}${
      nm?` —— <b>${esc(nm)}</b> <a href="javascript:void(0)" onclick="copyStr('${esc(jsEsc(encodeURIComponent(nm)))}')">${T("複製檔名","copy")}</a>`:""}${T("。","." )}<br>
      ${driveRuleLine()}
    </div>`;
}
// 「進階」裡的存檔資料夾：輸入框真正的家。
// 空的時候這裡只有一個空盒子 —— 輸入框還在主畫面上，填完才會被搬進來。
function advDriveField(v, idAttr){
  if(!isSourceVid(v)) return "";
  const cur=String((v&&v.driveFolder)||"").trim();
  const ok=driveIsUrl(cur);
  const input=`<input id="${esc(idAttr)}" value="${esc(cur)}" onchange="driveTyped('${esc(jsEsc(idAttr))}')"
      onblur="driveTyped('${esc(jsEsc(idAttr))}')"
      placeholder="${T("貼上 Google 雲端硬碟的資料夾網址","Paste the Google Drive folder URL")}">`;
  return `<label>${T("改存檔資料夾","Change the Drive folder")}</label>
    <div id="${esc(DRIVE_ADV_SLOT(idAttr))}">${ok?input:""}</div>
    <div class="muted" style="font-size:11px;margin-top:4px">${T(
      "上面那條連結就是這一格的內容。改了要按「儲存」才算數。",
      "The link above is this field's value. Press Save for a change to take effect.")}</div>`;
}
// 海外 TikTok 帳號清單（設定維護）：每筆 {locale, name}；每帳號每日目標
function intlAccounts(){ const a=STATE.settings&&STATE.settings.intlAccounts; return Array.isArray(a)?a.filter(x=>x&&x.name):[]; }
function intlAccountsFor(loc){ return intlAccounts().filter(a=>a.locale===loc); }
function intlDailyTarget(){ return lineTarget("en"); }
function localizedVersionsOfSrc(sourceId){ return versionsOfSrc(sourceId).filter(v=>v.locale); }
// 版本卡（源片視窗用，四條線共用）：列出這支源片在某條線的所有版本；
// 欄位／狀態顏色只有這一份，差異只有「標題、是否顯示語言欄、是否顯示觀看數」
function lineVersionsCard(cfg){
  const {kids, title, hint, cols} = cfg;
  if(!kids.length) return "";
  const rows=kids.map(k=>{
    const st=dispStage(k)==="待審核"?`<span class="pill wa" style="font-size:10px">${T("待審核","In review")}</span>`:(k.published||k.stage==="已完成")?`<span class="pill ok" style="font-size:10px">${T("完成","Done")}</span>`:(k.stage==="剪輯中"?`<span class="pill wa" style="font-size:10px">${T("製作中","In progress")}</span>`:`<span class="pill" style="font-size:10px">${T("待製作","To do")}</span>`);
    const link=k.publishedLink?`<a href="${esc(k.publishedLink)}" target="_blank">${T("上傳連結","Upload link")}</a>`:'<span class="muted">—</span>';
    const doneAt=String(k.finishedAt||"").slice(0,10)||'<span class="muted">—</span>';
    const sched=k.scheduledDate?esc(String(k.scheduledDate).slice(0,10)):'<span class="muted">—</span>';
    const mv=(Array.isArray(k.metrics)?k.metrics:[]).reduce((a,m)=>a+(+m.views||0),0);
    return `<tr>
      ${cols.lang?`<td data-label="${T("語言","Language")}">${esc(localeName(k.locale))}</td>`:''}
      <td data-label="${T("帳號","Account")}">${esc(k.account||"")||'<span class="muted">—</span>'}</td>
      <td data-label="${T("剪輯","Editor")}">${esc(k.editor||k.claimedBy||"")||'<span class="muted">—</span>'}</td>
      <td data-label="${T("狀態","Status")}">${st}</td>
      <td data-label="${T("完成日","Finished")}">${doneAt}</td>
      <td data-label="${T("預排上片","Scheduled")}">${sched}</td>
      <td data-label="${T("上傳連結","Upload")}">${link}</td>
      ${cols.views?`<td data-label="${T("觀看","Views")}">${mv?num(mv):'<span class="muted">—</span>'}</td>`:''}
      <td data-label=""><a href="javascript:void(0)" onclick="${vidOpenFn(k)}">${T("開啟","Open")}</a></td></tr>`;
  }).join("");
  return `<div class="card" style="background:var(--panel2)"><b>${title}（${kids.length}）</b> <span class="muted" style="font-size:12px">${hint}</span>
    <table class="responsive" style="margin-top:8px"><thead><tr>${cols.lang?`<th>${T("語言","Language")}</th>`:''}<th>${T("帳號","Account")}</th><th>${T("剪輯","Editor")}</th><th>${T("狀態","Status")}</th><th>${T("完成日","Finished")}</th><th>${T("預排上片","Scheduled")}</th><th>${T("上傳連結","Upload")}</th>${cols.views?"<th>"+T("觀看","Views")+"</th>":''}<th></th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
// 版本回連源片的小卡（各線共用）
function lineBackToSourceCard(v, label){ const s=srcOf(v);
  return `<div class="card" style="background:var(--panel2)"><b>${label.head}</b>
      <div style="margin-top:6px">${s?`<a href="javascript:void(0)" onclick="editVideo('${s.id}')">${esc(vidTitle(s))}</a>`:`<span class="muted">${T("來源片已不存在","Source video no longer exists")}</span>`} <span class="muted" style="font-size:12px">・${label.tail}</span></div></div>`; }
// 源片視窗的「各語言版本」卡（中／英泰馬一起看）＋在地化版本回連源片
function localizedVersionsCard(v){
  if(!v||!v.id) return "";
  if(v.locale) return lineBackToSourceCard(v, {head:T("來源片（台灣）","Source video (Taiwan)"), tail:esc(localeName(v.locale))});
  const kids=localizedVersionsOfSrc(v.id).slice().sort((a,b)=>INTL_LOCALES.indexOf(a.locale)-INTL_LOCALES.indexOf(b.locale));
  return lineVersionsCard({ kids, title:T("各語言版本","Language versions"),
    hint:T("誰剪的・何時完成・預排何時上片，一起看","editor · finished date · scheduled date, at a glance"),
    cols:{lang:true, views:true} });
}
function stripHash(s){ return String(s||"").split(/[#＃]/)[0].trim(); }
// ---- Library：只列「已上傳的中文舊片」（完整已上傳＝已完成且過了上片日）----
function intlSourcePool(){ return lineSourcePool(); }
// 站內影片預覽播放器：能嵌入就播（Drive 檔案 / YouTube / 直接影片檔），資料夾或受保護貼文則給「開新分頁」
function playableEmbed(url){ url=String(url||"").trim();
  let m=url.match(/drive\.google\.com\/file\/d\/([-\w]+)/); if(m) return {t:'iframe',src:'https://drive.google.com/file/d/'+m[1]+'/preview'};
  if(url.indexOf('drive.google')>=0){ m=url.match(/[?&]id=([-\w]+)/); if(m) return {t:'iframe',src:'https://drive.google.com/file/d/'+m[1]+'/preview'}; }
  m=url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([-\w]{11})/); if(m) return {t:'iframe',src:'https://www.youtube.com/embed/'+m[1]};
  if(/\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(url)) return {t:'video',src:url};
  return {t:'open',src:url}; }
function openVidPreview(enc){ const url=decodeURIComponent(enc); const e=playableEmbed(url);
  let inner = e.t==='iframe' ? `<iframe src="${esc(e.src)}" allow="autoplay;fullscreen" allowfullscreen style="width:100%;aspect-ratio:16/9;max-height:64vh;border:0;border-radius:8px;background:#000"></iframe>`
    : e.t==='video' ? `<video src="${esc(e.src)}" controls autoplay playsinline style="width:100%;max-height:64vh;border-radius:8px;background:#000"></video>`
    : `<div class="muted" style="padding:26px 16px;text-align:center;line-height:1.7">This link can't play inside the app<br>(it looks like a cloud folder or a protected post).<br><a class="btn sm" style="margin-top:12px" href="${esc(url)}" target="_blank">Open in new tab ↗</a></div>`;
  const w=document.createElement('div'); w.className='modal'; w.style.zIndex='9999';
  w.onclick=function(ev){ if(ev.target===w) w.remove(); };
  w.innerHTML=`<div class="box" style="max-width:860px" onclick="event.stopPropagation()">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b>Preview</b><button class="btn sec sm" onclick="this.closest('.modal').remove()">×</button></div>
    ${inner}
    <div style="margin-top:8px;text-align:right"><a class="muted" href="${esc(url)}" target="_blank" style="font-size:12px">Open original ↗</a></div>
  </div>`;
  document.body.appendChild(w); }
function intlLibRows(loc){
  loc = INTL_LOCALES.includes(loc) ? loc : "";
  const q=String(INTL_Q||'').toLowerCase().trim();
  let src=intlSourcePool();
  if(q) src=src.filter(v=>qMatch([v.name,v.rawName,v.finalTitle,v.nameEn,v.videoCopyEn,v.code].join("  "), q));
  src.sort((a,b)=>String(b.updatedAt||b.finishedAt||"").localeCompare(String(a.updatedAt||a.finishedAt||"")));
  if(!src.length) return `<div class="emptyState"><span class="es-mk">✦</span>${T("目前沒有可做二創的影片（要是完整已上傳的舊片）。","No uploaded videos available to localize yet — new videos appear here once fully published.")}</div>`;
  const accts=intlAccounts();                                        // 全清單：option 的 value 用這裡的索引（createLocalFromAcct 依此取帳號）
  const locs = loc ? [loc] : INTL_LOCALES;                            // 指定語言時只列該語言的帳號／版本
  const shownAccts = loc ? intlAccountsFor(loc) : accts;
  const cards=src.map(v=>{
    const zhTitle=stripHash(v.name||v.rawName)||T("(未命名)","(untitled)");   // 去掉 # 標籤
    const enT=stripHash(v.nameEn);
    // 分開：一支源片可有多支版本；chip 只顯示「語言色點＋狀態」(不寫 US/TH，帳號放 title 提示)
    const kidsAll=localizedVersionsOfSrc(v.id).filter(k=>!loc||k.locale===loc);
    const nArch=kidsAll.filter(isArchived).length;                 // 已上片＝完成任務，封存不再列出
    const kids=kidsAll.filter(k=>!isArchived(k)).sort((a,b)=>INTL_LOCALES.indexOf(a.locale)-INTL_LOCALES.indexOf(b.locale));
    const chips=kids.map(k=>{ const ds=dispStage(k); const done=(k.published||k.stage==='已完成')&&ds!=='待審核';
      return `<span class="pill ${done?'ok':'wa'}" style="cursor:pointer;font-size:11px" onclick="openIntlModal('${k.id}')" title="${esc(localeName(k.locale))}${k.name?(' · '+esc(stripHash(k.name))):''}${k.account?(' · '+esc(k.account)):''}${k.editor?(' · '+esc(k.editor)):''}${k.createdBy?(' · '+T('由 '+esc(k.createdBy)+' 建立','added by '+esc(k.createdBy))):''}">${localeShort(k.locale)} · ${ds==='待審核'?T('待審','in review'):done?T('完成','done'):T('進行中','in progress')}</span>`;
    }).join(" ") + (nArch?`<span class="pill" style="font-size:11px;background:transparent;border:1px solid var(--line);color:var(--muted)" title="${T("已上片、已封存","Published & archived")}">${T("已封存","Archived")} ${nArch}</span>`:'');
    // 動作收成一排：▶ Preview 圖示 ＋ 帳號下拉 ＋ Add(選取後才建立、不跳走)
    const previewBtn=(v.publishedLink||v.driveFolder)?`<button class="btn sec sm ibtn" onclick="openVidPreview('${encodeURIComponent(v.publishedLink||v.driveFolder)}')" title="${T("預覽中文成片","Preview finished Chinese")}">▶</button>`:'';
    // 看內容：唯讀四欄（標題／文案／毛片連結／完成影片連結）—— 海外做自己的語言版本只需要這些
    const briefBtn=`<button class="btn sec sm" style="flex:none" onclick="openSourceForIntl('${v.id}')" title="${T("看標題、文案、毛片與成片連結","Title, copy, raw & finished links")}">${T("看內容","Details")}</button>`;
    const addRow = shownAccts.length
      ? `<div class="row" style="gap:6px;align-items:center;width:100%;flex-wrap:nowrap">
          ${previewBtn}${briefBtn}
          <select id="addacct_${v.id}" style="font-size:13px;padding:7px 8px;flex:1;min-width:0">
            <option value="">${PLUS()} ${T("加版本 — 選帳號","Add version — pick account")}</option>
            ${locs.filter(l=>intlAccountsFor(l).length).map(l=>`<optgroup label="${esc(localeName(l))}">${intlAccountsFor(l).map(a=>`<option value="${accts.indexOf(a)}">${esc(a.name)}</option>`).join("")}</optgroup>`).join("")}
          </select>
          <button class="btn sm" style="flex:none" onclick="createLocalPick('${v.id}')" title="${T("建立這個版本並加入待認領","Create this version and add it to the pool")}">${PLUS()} ${T("加入","Add")}</button>
        </div>`
      : `<div class="row" style="gap:6px;align-items:center;width:100%">${previewBtn}${briefBtn}<span class="muted" style="font-size:12px">${loc?T(`還沒有${localeName(loc)}帳號 — 請管理員到設定新增`,`No ${localeName(loc)} accounts yet — ask the admin to add them in Settings`):T("請管理員先到設定新增帳號","Ask admin to add accounts in Settings")}</span></div>`;
    const prodChips=(v.products||[]).filter(p=>p&&p.name).map(p=>`<span class="tag">${esc(p.name)}</span>`).join(" ");
    return `<div class="ilib-card">
      <div style="min-width:0;flex:1">
        <div class="ilib-zh">${esc(zhTitle)} <span class="ilib-code">${esc(vidCode(v))}</span></div>
        ${enT?`<div class="ilib-en">${esc(enT)}</div>`:''}
        ${prodChips?`<div class="ilib-meta">${prodChips}</div>`:''}
      </div>
      <div class="ilib-actions">
        ${chips?`<div class="verrow">${chips}</div>`:''}
        ${addRow}
      </div>
    </div>`;
  }).join("");
  return cards;
}
function intlFilter(){ const el=document.getElementById('intl_list'); if(el) el.innerHTML=intlLibRows((WORK_ZONE==="en"||WORK_ZONE==="th")?WORK_ZONE:""); }
// ---- 海外月歷（Schedule）：依帳號看每天排幾支、目標＝每帳號 intlDailyTarget（預設 2）----
let INTL_CAL_YM=null; let INTL_ACCT="";
function intlCurAcct(){ const list=intlAccounts(); if(!list.length) return ""; if(!INTL_ACCT || !list.some(a=>a.name===INTL_ACCT)){ INTL_ACCT=list[0].name; } return INTL_ACCT; }
function intlSetAcct(name){ INTL_ACCT=name||""; render(); }
function calMoveIntl(n){ let [y,m]=INTL_CAL_YM; m+=n; if(m<0){m=11;y--;} if(m>11){m=0;y++;} INTL_CAL_YM=[y,m]; render(); }
// 某日某帳號已排的在地化版本（依上傳預排日 scheduledDate；不分階段＝看整體計畫）
// 跟蝦皮／馬來線一樣走 lineDayList，語言也要對得上 —— 英文帳號跟泰文帳號同名時
// 才不會互相灌數（月曆是照語言分頁看的，INTL_LOC 由 calIntlBody 設定）
function intlDayList(date, acct){ acct=acct!=null?acct:intlCurAcct();
  return lineDayList(INTL_LOCALES.includes(INTL_LOC)?INTL_LOC:"en", date, acct); }
function intlDayBreak(date, acct){ const total=intlDayList(date,acct).length, target=intlDailyTarget();
  return {total, target, short:Math.max(0,target-total), full: total>=target}; }
const MONTHS_EN=["January","February","March","April","May","June","July","August","September","October","November","December"];
// 月曆內容體（四條線共用）：格子計數／顏色／今日標記／缺片提示邏輯只有這一份，
// 各線只提供「帳號清單、目前帳號、年月狀態、點日期與換月要呼叫誰」
function calLineBody(cfg){
  const {accts, acc, ym, emptyHTML, dayOpen, setAcct, move, targetTip} = cfg;
  if(!accts.length) return emptyHTML;
  const [y,m]=ym;
  const first=new Date(y,m,1), startDow=first.getDay(), days=new Date(y,m+1,0).getDate();
  const d10=new Date(today+"T00:00:00"); d10.setDate(d10.getDate()+10); const d10s=d10.toISOString().slice(0,10);
  let cells="";
  for(let i=0;i<startDow;i++) cells+=`<div class="day out"></div>`;
  for(let d=1;d<=days;d++){
    const ds=`${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
    const isToday=ds===today; const tmk=isToday?`<span class="todaymk">${T("今天","Today")}</span>`:"";
    const within10=ds>=today && ds<=d10s;
    const b=cfg.dayBreak(ds,acc); const filled=b.full; const empty=(b.total||0)===0;
    const cls=filled?"filled":(empty?"empty":(within10?"bad urgent":"blank"));
    cells+=`<div class="day ${cls} ${isToday?'today':''}" onclick="${dayOpen(ds)}">
      ${tmk}<div class="dnum">${d}</div>
      <div class="big">${b.total||"·"}<span style="font-size:14px;color:var(--muted);font-weight:600">${b.target?("/"+b.target):""}</span></div>
      ${filled?`<div class="pmk" style="color:var(--green)">${T("已排滿","Full")}</div>`:(empty?`<div class="pmk" style="color:${within10?'#F0A89E':'#C9BFB4'}">${T("未排","None")}${within10?T('（近期）',' (soon)'):''}</div>`:`<div class="pmk" style="color:var(--red)">${T("缺","Need ")}${b.short}</div>`)}
    </div>`;
  }
  const acctSel=`<select onchange="${setAcct}" style="font-size:13px;padding:6px 10px">${accts.map(a=>`<option ${a===acc?'selected':''}>${esc(a)}</option>`).join("")}</select>`;
  return `
  <div class="card">
    <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px"><b>${T("帳號","Account")}</b> ${acctSel} <span class="muted" style="font-size:12px">${targetTip}</span></div>
    <div class="calhead">
      <button class="calnav" onclick="${move(-1)}" title="${T("上月","Previous month")}">‹</button>
      <div class="calmonth">${currentRole()==="intl"?`${MONTHS_EN[m]} ${y}`:`${y} <span>年</span> ${m+1} <span>月</span>`}</div>
      <button class="calnav" onclick="${move(1)}" title="${T("下月","Next month")}">›</button>
    </div>
    <div class="cal">
      ${(currentRole()==="intl"?["Sun","Mon","Tue","Wed","Thu","Fri","Sat"]:["日","一","二","三","四","五","六"]).map(x=>`<div class="dow">${x}</div>`).join("")}
      ${cells}
    </div>
    <div class="callegend"><span><i class="lg-g"></i>${T("已排滿","Full")}</span><span><i class="lg-r"></i>${T("待補","Behind")}</span><span><i class="lg-b"></i>${T("未排","None")}</span><span><i class="lg-t"></i>${T("今天","Today")}</span></div>
  </div>`;
}
// 海外月曆內容體（依語言：en／th 各自的 TikTok 帳號）：月排程 hub 用
function calIntlBody(loc){
  loc=INTL_LOCALES.includes(loc)?loc:"en";
  INTL_LOC=loc;                                                        // 這一頁的語言：intlDayList／openDayIntl 都靠它
  const accts=intlAccountsFor(loc).map(a=>a.name);
  if(!INTL_ACCT || !accts.includes(INTL_ACCT)) INTL_ACCT=accts[0]||"";   // 目前帳號要屬於這個語言
  if(!INTL_CAL_YM){ const t=new Date(); INTL_CAL_YM=[t.getFullYear(), t.getMonth()]; }
  return calLineBody({ accts, acc:INTL_ACCT, ym:INTL_CAL_YM,
    emptyHTML:`<div class="card"><p class="muted" style="padding:18px 4px">${T("這個語言還沒有 TikTok 帳號。請管理員到「設定 → 海外設定」新增（格式 "+loc+"=帳號名）。","No "+loc.toUpperCase()+" TikTok accounts yet. Ask the admin to add them in Settings → Overseas.")}</p></div>`,
    dayBreak:(ds,acc)=>intlDayBreak(ds,acc),
    dayOpen:(ds)=>`openDayIntl('${ds}')`,
    setAcct:`intlSetAcct(this.value)`,
    move:(n)=>`calMoveIntl(${n})`,
    targetTip:`${intlDailyTarget()} ${T("支／帳號／天","per account / day")}` });
}
function openDayIntl(ds){
  const acc=intlCurAcct(); const b=intlDayBreak(ds,acc); const list=intlDayList(ds,acc);
  const rows=list.map(v=>{ const done=(v.published||v.stage==="已完成"); const s=srcOf(v);
    return `<tr>
      <td data-label="${T("影片","Video")}"><a href="javascript:void(0)" onclick="openIntlModal('${v.id}')">${esc(stripHash(v.name)||(s?stripHash(s.nameEn||s.name||s.rawName):"")||T("(未命名)","(untitled)"))}</a>
        <span class="pill" style="font-size:10px;background:var(--accent);color:#fff;margin-left:5px">${localeShort(v.locale)}</span></td>
      <td data-label="${T("狀態","Status")}"><span class="pill ${done&&dispStage(v)!=='待審核'?'ok':(v.stage==='剪輯中'||dispStage(v)==='待審核'?'wa':'')}" style="font-size:10px">${dispStage(v)==='待審核'?T('待審核','In review'):done?T('已完成','Done'):(v.stage==='剪輯中'?T('製作中','In progress'):T('待處理','To do'))}</span></td>
      <td data-label="${T("剪輯","Editor")}">${esc(v.editor||v.claimedBy||"")||'<span class="muted">—</span>'}</td>
      <td data-label="${T("上傳連結","Upload")}">${v.publishedLink?`<a href="${esc(v.publishedLink)}" target="_blank">${T("開啟","Link")}</a>`:'<span class="muted">—</span>'}</td>
      <td data-label="${T("改期","Move to")}"><input type="date" value="${ds}" style="font-size:12px;padding:4px;min-width:128px" onchange="intlReschedule('${v.id}',this.value,'${ds}')"></td>
      <td data-label="${T("操作","Action")}"><button class="btn sec sm" style="white-space:nowrap" onclick="intlUnschedule('${v.id}','${ds}')" title="${T("只移出這天，影片本身不會刪除","Remove from this day only — the video itself stays")}">${T("移出排程","Unschedule")}</button></td></tr>`;
  }).join("");
  const wd=(currentRole()==="intl"?["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(ds+"T00:00:00").getDay()]:"日一二三四五六"[new Date(ds+"T00:00:00").getDay()]);
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h3 style="margin:0">${esc(ds)} (${wd}) · ${esc(acc)}</h3>
      <button class="btn sec sm" onclick="closeModal()">×</button></div>
    <div class="muted" style="margin-bottom:8px">${T("已排","Scheduled")} ${b.total}/${b.target}${b.short?T(`（缺 ${b.short}）`,` (need ${b.short})`):T('・已排滿',' · Full')}</div>
    ${list.length?`<table class="responsive daytbl"><thead><tr><th>${T("影片","Video")}</th><th>${T("狀態","Status")}</th><th>${T("剪輯","Editor")}</th><th>${T("上傳連結","Upload")}</th><th>${T("改期","Move to")}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`:`<div class="emptyState"><span class="es-mk">✦</span>${T("這天這個帳號還沒有排片。到版本的編輯視窗填「預排上片日期」就會出現在這裡。","Nothing scheduled for this account on this day — set the scheduled upload date in a version's edit window.")}</div>`}
  </div></div>`;
}
// 海外排程調整（比照中文版月曆）：改上片日／移出這一天 — 只動排程日期，影片本身不動
function intlReschedule(id,nd,ds){ if(nd===ds) return; lineReschedule(id, nd, T("已改期至 ","Moved to ")+nd, ()=>openDayIntl(ds)); }
function intlUnschedule(id,ds){ lineUnschedule(id,
  T("把這支移出 "+ds+"？只是移出這天，影片本身不會刪除。","Remove from "+ds+"? Only the schedule changes — the video itself stays."),
  T("已移出排程","Removed from this day"), ()=>openDayIntl(ds)); }

// ---- 從 Library 的帳號選單建立版本：value = 帳號在 intlAccounts() 的索引 ----
function createLocalFromAcct(sourceId, idx){ const a=intlAccounts()[+idx]; if(!a){ toast(T("請先選擇帳號","Pick an account"),true); return; }
  createLocalVersion(sourceId, a.locale, a.name); }
// ---- 建立在地化版本（衍生影片，指派給自己；語言＋帳號帶入；同源片同語言同帳號不重複）----
function createLocalVersion(sourceId, locale, account){
  locale=locale||"en";
  if(!INTL_LOCALES.includes(locale)){ toast(T("未知的語言","Unknown language"),true); return; }
  createLineVersion(locale, sourceId, account, {
    notFound:T("找不到源片","Source not found"),
    notPublished:T("只有已完成上片的影片可以做二創","Only finished videos can be localized"),
    dup:(a)=>T("「"+a+"」的"+localeName(locale)+"版本已存在",localeName(locale)+" version for “"+a+"” already exists"),
    ok:(a)=>localeName(locale)+(a?(" · "+a):"")+T(" 版本已加入待處理"," added to the pool") });
}
// 從 Library 的帳號下拉＋按鈕確認建立（避免誤觸馬上跳走）
function createLocalPick(sourceId){ const sel=document.getElementById('addacct_'+sourceId); const idx=sel?sel.value:'';
  if(idx===''){ toast(T("請先選擇帳號","Pick an account first"),true); return; } createLocalFromAcct(sourceId, idx); }
function intlUnclaim(id){ lineUnclaim(id, T("退回這支版本，重新排隊給大家選？","Return this version to the shared pool?"), T("已退回待處理","Returned to the pool")); }
// 退回資料庫：只移除 To do 裡「還沒開始做」的版本殼（無任何內容），源片立即回到 Library 可重選。
// 不動源片、不進回收桶 — 海外版全是二創，絕不能刪到原始檔。
function intlDiscard(id){ const v0=vid(id)||{}; const k=INTL_LOCALES.includes(v0.locale)?v0.locale:"";   // 只放行海外（英/泰）殼
  const title=(v)=>{ const s=srcOf(v); return stripHash(v.name)||stripHash(s?(s.nameEn||s.name||s.rawName):"")||v.rawName||T("這支版本","this version"); };
  lineDiscard(k, id, { notAllowed:T("只有還沒開始的項目可以退回","Only unstarted To-do items can be returned"),
    ask:(v)=>T(`把「${title(v)}」退回資料庫？\n不會刪除任何影片，源片會回到清單可以重選。`,`Return "${title(v)}" to the library?\nNothing is deleted — the original video stays and can be picked again.`),
    ok:(v)=>T(`已退回資料庫：「${title(v)}」（沒有刪除任何影片）`,`Returned to the library: "${title(v)}" — no video was deleted`) }); }

// ── v185（老闆指定）：「審核過關，他是必要的，要審完才算完成，才能上架」──
// 還沒審過就不給填上片連結。以前只是靠一句提示文字在勸，勸不動就照樣上了 ——
// 而 v184 起產出成效是以審過為準的，先上架後補審等於把關卡繞過去。
// 已經有連結的舊資料不擋（那是既成事實，擋了只會讓人連存檔都存不了）。
// ── v185（老闆指定）：月排程上的倒數提示 ──────────────────────────────
// 老闆：「審完才能上架，會在月排程出現提示，他依然能夠先排程，但沒有審在前一天
//         在月排程會出現提示（還沒剪好，要在二天前提示，還沒審要在一天前）」
//
// 排程照排 —— 這裡只是提早叫人，不擋任何動作。兩種狀況、兩個提前量：
//   還沒剪好 → 上片日的 **2 天前**開始提示（剪一支要時間，兩天才來得及）
//   剪好沒審 → 上片日的 **1 天前**開始提示（審一支是幾分鐘的事）
// 過了上片日還沒好的一律紅字（那已經是遲到，不是提醒）。
const CAL_WARN_CUT=2, CAL_WARN_REVIEW=1;
function calWarn(v){
  if(!v) return null;
  const ds=String(v.scheduledDate||"").slice(0,10); if(!ds) return null;
  if(String(v.publishedLink||"").trim() || v.stage==="已上片") return null;   // 已經上了
  const left=daysBetween(today, ds);          // 還有幾天（負數＝已經過了）
  if(!isPublished(v)){
    if(left>CAL_WARN_CUT) return null;
    return {k:"cut", late:left<0,
      zh:left<0?"過期還沒剪好":"還沒剪好", en:left<0?"overdue — not cut":"not cut yet"};
  }
  if(needsReview(v)){
    if(left>CAL_WARN_REVIEW) return null;
    return {k:"rev", late:left<0,
      zh:left<0?"過期還沒審":"還沒審", en:left<0?"overdue — not reviewed":"not reviewed"};
  }
  return null;
}
// 某一天有幾支「來不及」—— 月曆格子上那顆角標
function calDayWarn(ds){
  let n=0, late=false; const kinds={};
  try{
    dayVideoList(ds).forEach(it=>{
      const v=vid(it.videoId); if(!v) return;
      if(it.slot && it.slot.reused) return;          // 重播用的是排程格上的連結，不走這條
      const w=calWarn(v); if(!w) return;
      n++; if(w.late) late=true; kinds[w.zh]=(kinds[w.zh]||0)+1;
    });
  }catch(e){ return {n:0}; }
  const tip=Object.keys(kinds).map(k=>k+" "+kinds[k]+T(" 支"," ")).join("・");
  return {n, late, tip};
}
function calWarnPill(v){
  const w=calWarn(v); if(!w) return "";
  return ` <span class="pill ${w.late?"em":"wa"}" style="font-size:10px"
    title="${esc(T("預排上片 "+String((v&&v.scheduledDate)||"").slice(0,10),"scheduled "+String((v&&v.scheduledDate)||"").slice(0,10)))}">${T(w.zh,w.en)}</span>`;
}
function publishBlocked(v, newLink){
  const link=String(newLink||"").trim();
  if(!link) return false;                                  // 沒要填連結，不關這條的事
  if(String((v&&v.publishedLink)||"").trim()) return false; // 本來就有，不是現在才上架
  // 「審過關了嗎」跟成效算不算是同一個判斷（reviewOK）—— 兩邊各寫一份的話，
  // 遲早會變成「被退回的不算成效、卻上得了架」這種對不起來的狀態。
  return !reviewOK(v);
}
function publishBlockMsg(){
  return T("這支還沒審過 —— Regina 審過才能上架。先請她審，審完再回來補連結。",
           "Not approved yet — Regina has to approve before it goes live.");
}
// ---- 在地化版本編輯視窗（全英文；語言隨版本）----
// 完成不強制先填上傳連結：實務上是先排日期、到日子上傳後才有連結，之後再回來補
function intlFinish(id){ const v=vid(id)||{}; const t=v.name||v.rawName||T("這支影片","this video");
  lineFinish(id, T(`「${t}」剪好了？\n完成後進入「待審核」，等 Regina 審過再上傳＋補連結。`,
    `Done cutting "${t}"?\nIt moves to In review — upload & add links after Regina approves.`),
    T("已完成（進入待審核）","Done — in review"));
}
async function intlSaveVideo(id){
  const v=vid(id)||{};   // 存檔位置由家族決定，要先把這一筆撈出來
  if(publishBlocked(v, val("i_pub"))){ toast(publishBlockMsg(), true); return false; }
  const video={ name:val("i_name").trim(), videoCopy:val("i_vcopy").trim(),
    driveFolder:familyDrive(v), publishedLink:val("i_pub").trim(), scheduledDate:val("i_date")||null };
  if(document.getElementById("i_acct")) video.account=val("i_acct");
  return await write("PUT",`/api/videos/${id}`,{video},T("已儲存","Saved"));
}
// 源片簡介卡：海外做版本時需要的四樣 —— 標題、文案、毛片連結、完成影片連結。
// openIntlModal（做版本）與 openSourceForIntl（純看內容）共用同一份，
// 這樣海外永遠不會走到台灣版的編輯視窗（那裡有月排程、標籤、商品、階段、刪除）。
function srcBriefCard(s, loc){
  s=s||{};
  const tl=LOCALE_GT[loc]||"en"; const lname=localeName(loc);
  const lnameT=T(({en:"英文",th:"泰文"})[loc]||lname, lname);
  const srcTitle=stripHash(s.nameEn||s.name||s.rawName||"");
  const srcCopy=s.videoCopyEn||s.videoCopy||"";
  // nameEn/videoCopyEn 只是「英文」；非英文語系一律提供翻譯到自己語言的按鈕
  const needTitleTr=(loc!=="en")||!s.nameEn;
  const needScriptTr=!!s.videoCopy && ((loc!=="en")||!s.videoCopyEn);
  // ⚠️ 這裡問的是「有沒有東西可以下載」（位置），不是「拍了沒」（狀態）——
  //    海外要做二創，在意的是拿不拿得到素材。所以用 vidHasRaw，不要換成 vidShot。
  const warn=[!vidHasRaw(s)?T('毛片','raw footage'):'', !(s.driveFolder||s.publishedLink)?T('中文成片','finished Chinese version'):''].filter(Boolean).join(T(' 和 ',' & '));
  const trIcon=(text)=>`<a class="tricon" href="${gtranslate(text,tl)}" target="_blank" title="${T("翻譯成"+esc(lnameT),"Translate to "+esc(lname))}">文<span>A</span></a>`;
  return `<div class="card" style="background:var(--panel2)">
    <div class="muted" style="font-size:11px;letter-spacing:.12em;text-transform:uppercase">${T("來源・台灣","Source · Taiwan")}</div>
    <div style="font-weight:700;font-size:15px;margin-top:4px">${esc(srcTitle||T("(未命名)","(untitled)"))}${needTitleTr?trIcon(s.name||s.rawName):''}</div>
    ${srcCopy?`<div class="muted" style="font-size:13px;margin-top:8px;white-space:pre-wrap;max-height:110px;overflow:auto;line-height:1.6">${esc(srcCopy)}${needScriptTr?trIcon(s.videoCopy):''}</div>`:''}
    <div class="icallout">
      <div style="font-weight:700;margin-bottom:6px">${T("怎麼做這支"+esc(lnameT)+"版本","How to make this "+esc(lname)+" version")}</div>
      <div style="font-size:13px;line-height:1.75">
        ${T(`<b>1.</b> 先看我們的中文成片 — 學它的節奏跟鉤子。<br><b>2.</b> 用<b>毛片</b>（不是中文成片）重剪出你的${esc(lnameT)}版本，同一套邏輯。`,
            `<b>1.</b> Watch our finished Chinese version — learn its pacing & hooks.<br><b>2.</b> Re-cut your own ${esc(lname)} version <b>from the raw footage</b> (not the Chinese cut), same logic.`)}
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
        ${(s.publishedLink||s.driveFolder)?`<button class="btn sec sm" type="button" onclick="openVidPreview('${encodeURIComponent(s.publishedLink||s.driveFolder)}')">▶ ${T("看中文成片","Watch Chinese")}</button>`:''}
        ${s.driveFolder?`<a class="btn sec sm" href="${esc(s.driveFolder)}" target="_blank">⬇ ${T("下載成片","Download original file")}</a>`:''}
        ${vidHasRaw(s)?`<a class="btn sm" href="${esc(vidRawLink(s))}" target="_blank">⬇ ${T("下載毛片","Download raw footage")}</a>`:''}
      </div>
      <div class="muted" style="font-size:11px;margin-top:10px;line-height:1.6">🗂 ${
        s.driveFolder?`<a href="${esc(s.driveFolder)}" target="_blank">${T("這一支的資料夾","This video's folder")}</a> · `:''
      }${driveRuleLine()}</div>
      ${warn?`<div style="color:var(--red);font-size:11px;margin-top:10px">⚠ ${T("缺少"+warn+"連結 — 請管理員補上。","No "+warn+" linked — ask the admin to add it.")}</div>`:''}
    </div>
  </div>`;
}
// 海外從清單點源片：只給看，不給編輯（台灣的月排程／標籤／商品／階段都不出現）
function openSourceForIntl(id){
  const s=vid(id)||{};
  const loc=(INTL_LIB_LOC||INTL_LOC||"en");
  const head=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 14px">
      <h3 style="margin:0">${T("影片內容","Video details")} <span class="muted" style="font-size:12px;font-weight:400">${esc(vidCode(s)||"")}</span></h3>
      <button class="btn sec sm" type="button" onclick="closeModal()" title="${T("關閉","Close")}">×</button></div>`;
  MODAL_DIRTY=false; MODAL_SAVE=null;
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">${head}${srcBriefCard(s, loc)}</div></div>`;
}
function openIntlModal(id){
  const v=vid(id)||{}; const s=srcOf(v)||{};
  const lname=localeName(v.locale);
  const lnameT=T(({en:"英文",th:"泰文"})[v.locale]||lname, lname);   // 顯示用語言名（中文介面給中文）
  // 商品價格即時從源片換算（唯讀，不能改；源片改價這裡自動跟著變）
  const prod=productPriceLine(s.products, v.locale);
  const head=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 14px">
      <h3 style="margin:0">${T(esc(lnameT)+"版本",esc(lname)+" version")} <span class="muted" style="font-size:12px;font-weight:400">${esc(vidCode(s)||"")}</span></h3>
      <button class="btn sec sm" type="button" onclick="closeModal()" title="${T("關閉","Close")}">×</button></div>`;
  const sourceCard=srcBriefCard(s, v.locale);
  const body=`
    ${sourceCard}
    <div style="font-weight:700;font-size:15px;margin:16px 0 2px">${T("你的"+esc(lnameT)+"版本","Your "+esc(lname)+" version")}</div>
    ${v.account?`<label>${T("帳號","Account")}</label><div style="padding:6px 0 2px;font-weight:600">${esc(v.account)} <span class="muted" style="font-weight:400;font-size:12px">· ${esc(localeShort(v.locale))} TikTok</span></div>`:''}
    <label>${T("標題（貼文文案）","Title (post caption)")}</label><input id="i_name" value="${esc(v.name||(v.locale==="en"?stripHash(s.nameEn||""):""))}" placeholder="${T(esc(lnameT)+"標題／貼文",esc(lname)+" title / caption")}">
    <div class="muted" style="font-size:12px;margin:8px 0 0">${T("商品","Products")}: ${prod}${s.productUrl?` · <a href="${esc(s.productUrl)}" target="_blank">🛍 ${T("商品頁","page")}</a>`:''}</div>
    <label>${T("文案（口播台詞）","Script / copy")}</label><textarea id="i_vcopy" style="min-height:80px" placeholder="${T("翻譯／改編的文案","Translated / adapted script")}">${esc(v.videoCopy||"")}</textarea>
    <div class="grid cols2">
      <div>${familyDriveField(v,"i_drive")}</div>
      <div><label>${T("上傳連結（TikTok 貼文）","Upload URL (the TikTok post)")}</label><input id="i_pub" value="${esc(v.publishedLink||"")}" placeholder="https://www.tiktok.com/@.../video/..."></div>
    </div>
    <label>${T("預排上片日期","Scheduled upload date (when it will go live)")}</label>
    <div class="dateField"><span class="dateIco">🗓</span><input id="i_date" type="date" value="${esc(v.scheduledDate||"")}"></div>
`;
  const foot=`<div class="modalFoot">
      <button class="btn sec" type="button" onclick="closeModal()">${T("取消","Cancel")}</button>
      <button class="btn" type="button" onclick="intlSaveVideo('${id}').then(function(ok){if(ok)closeModal();})">${T("儲存","Save")}</button></div>`;
  MODAL_DIRTY=false; MODAL_SAVE=()=>intlSaveVideo(id);
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()" oninput="MODAL_DIRTY=true" onchange="MODAL_DIRTY=true">${head}${body}${reviewCardHTML(v)}${foot}</div></div>`;
}

// ===================================================================
// 台灣區「換平台二創」通用模組：蝦皮(shopee)＋馬來西亞(ms) 共用同一套流程——
// 同一支已上傳中文舊片，換一個平台重新剪一次上傳。掛在既有「剪輯」角色下
// （不開新角色/新登入；任何國內剪輯登入都看得到，比照海外的帳號＋每日目標模式）
// ===================================================================
const CHANNELS={
  shopee:{ label:"蝦皮", labelEn:"Shopee", short:"蝦", shortEn:"SP", pfx:"shp", zoneName:"影片蝦皮二創區", calName:"蝦皮排程", verName:"蝦皮版本", verNameEn:"Shopee version",
    setName:"蝦皮設定", acctKey:"shopeeAccounts", targetKey:"shopeeDailyTarget", priceKey:"shopee",
    upLabel:"上傳連結（蝦皮貼文）", upPh:"https://shopee.tw/...", srcBadge:"🛍️", gt:"" },
  sunny:{ label:"Boss Sunny", labelEn:"Boss Sunny", short:"BS", shortEn:"BS", pfx:"bsy", zoneName:"Boss Sunny 區", calName:"Boss Sunny 排程", verName:"Boss Sunny 版本", verNameEn:"Boss Sunny version",
    setName:"Boss Sunny 設定", acctKey:"sunnyAccounts", targetKey:"sunnyDailyTarget", priceKey:"shopee",
    upLabel:"上傳連結（Boss Sunny 貼文）", upPh:"https://...", srcBadge:"☀️", gt:"" },
  ms:{ label:"馬來", labelEn:"Malay", short:"馬", shortEn:"MY", pfx:"mys", zoneName:"影片馬來二創區", calName:"馬來排程", verName:"馬來版本", verNameEn:"Malay version",
    setName:"馬來設定", acctKey:"msAccounts", targetKey:"msDailyTarget", priceKey:"ms",
    upLabel:"上傳連結（TikTok 貼文）", upPh:"https://www.tiktok.com/@.../video/...", srcBadge:"🇲🇾", gt:"ms" },   // 馬來版要翻成馬來文 → 文A
};
function chAccounts(ch){ return lineAccounts(ch); }
function chDailyTarget(ch){ return lineTarget(ch); }
// 來源片池：跟海外共用「已完整上傳的中文舊片」定義，互相排除彼此的衍生版本
function chSourcePool(){ return lineSourcePool(); }
function chVersionsOfSrc(ch, sourceId){ return lineVersionsOfSrc(ch, sourceId); }

// ---- 建立版本（衍生影片，指派給自己；帳號帶入；同源片同帳號不重複）----
function createChVersion(ch, sourceId, account){
  const C=CHANNELS[ch]; if(!C){ toast("未知的平台",true); return; }
  createLineVersion(ch, sourceId, account, {
    notFound:"找不到源片",
    notPublished:T("只有已完成上片的影片可以做"+C.verName,"Only fully-published videos can be localized"),
    dup:(a)=>T("「"+a+"」的"+C.verName+"已存在",C.verNameEn+" for "+a+" already exists"),
    ok:(a)=>T((a?("「"+a+"」"):"")+C.verName+"已加入待處理",C.verNameEn+(a?(" ("+a+")"):"")+" added to the pool") });
}
// 從清單的帳號下拉＋按鈕確認建立（避免誤觸馬上跳走）
function createChPick(ch, sourceId){ const sel=document.getElementById(CHANNELS[ch].pfx+'acct_'+sourceId); const acct=sel?sel.value:'';
  if(!acct){ toast(T("請先選擇"+CHANNELS[ch].label+"帳號","Pick a "+CHANNELS[ch].labelEn+" account first"),true); return; } createChVersion(ch, sourceId, acct); }

function chUnclaim(ch,id){ lineUnclaim(id, T("退回這支"+CHANNELS[ch].verName+"，重新排隊給大家選？","Return this "+CHANNELS[ch].verNameEn+" to the shared pool?"), T("已退回待處理","Returned to the pool")); }
// 完成不強制先填上傳連結：先排日期、到日子上傳後再回來補連結
function chFinish(ch,id){ const C=CHANNELS[ch]; const v=vid(id)||{};
  lineFinish(id, T(`「${(v.name||v.rawName||"這支"+C.verName)}」剪好了？\n完成後進入「待審核」，等 Regina 審過再上傳＋補連結。`,
    `Done cutting "${(v.name||v.rawName||"this "+C.verNameEn)}"?\nIt moves to In review — upload & add links after Regina approves.`),
    T("已完成","Done"));
}
// 退回資料庫：只移除「還沒開始做」的版本殼，不動源片、不進回收桶
function chDiscard(ch,id){ const C=CHANNELS[ch];
  const title=(v)=>v.name||v.rawName||T("這支"+C.verName,"this "+C.verNameEn);
  lineDiscard(ch, id, { notAllowed:T("只有還沒開始的項目可以退回","Only unstarted items can be returned"),
    ask:(v)=>T(`把「${title(v)}」退回資料庫？\n不會刪除任何影片，源片會回到清單可以重選。`,`Return "${title(v)}" to the library?\nNothing is deleted — the original stays and can be picked again.`),
    ok:(v)=>T(`已退回資料庫：「${title(v)}」（沒有刪除任何影片）`,`Returned to the library: "${title(v)}" (nothing deleted)`) });
}
async function chSaveVideo(ch,id){ const p=CHANNELS[ch].pfx;
  const v=vid(id)||{};   // 存檔位置由家族決定，要先把這一筆撈出來
  if(publishBlocked(v, val(p+"_pub"))){ toast(publishBlockMsg(), true); return false; }
  const video={ name:val(p+"_name").trim(), videoCopy:val(p+"_vcopy").trim(),
    driveFolder:familyDrive(v), publishedLink:val(p+"_pub").trim(), scheduledDate:val(p+"_date")||null };
  return await write("PUT",`/api/videos/${id}`,{video},T("已儲存","Saved"));
}
function openChModal(ch,id){
  const C=CHANNELS[ch]; const p=C.pfx;
  const v=vid(id)||{}; const s=srcOf(v)||{};
  // 商品價格即時從源片取得（唯讀，不能改）：蝦皮＝台幣×加乘；馬來＝MYR 匯率×加乘
  const prod=productPriceLine(s.products, C.priceKey);
  // 馬來版要翻成馬來文 → 標題/文案旁給 文A 翻譯小圖示
  const trIcon=(text)=> C.gt?`<a class="tricon" href="${gtranslate(text,C.gt)}" target="_blank" title="${T("翻譯成"+C.label+"文","Translate to "+C.labelEn)}">文<span>A</span></a>`:'';
  const head=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 14px">
      <h3 style="margin:0">${T(C.verName,C.verNameEn)} <span class="muted" style="font-size:12px;font-weight:400">${esc(vidCode(s)||"")}</span></h3>
      <button class="btn sec sm" type="button" onclick="closeModal()" title="${T("關閉","Close")}">×</button></div>`;
  // 同上：這是「拿不拿得到素材」，不是「拍了沒」。
  const warn=[!vidHasRaw(s)?T('毛片','raw footage'):'', !(s.driveFolder||s.publishedLink)?T('中文完成片','finished cut'):''].filter(Boolean).join(T('、',' & '));
  const sourceCard=`<div class="card" style="background:var(--panel2)">
    <div class="muted" style="font-size:11px;letter-spacing:.12em;text-transform:uppercase">${T("來源 · 中文版","Source · Original")}</div>
    <div style="font-weight:700;font-size:15px;margin-top:4px">${esc(stripHash(s.name||s.rawName||"")||T("(未命名)","(untitled)"))}${trIcon(s.name||s.rawName)}</div>
    ${s.videoCopy?`<div class="muted" style="font-size:13px;margin-top:8px;white-space:pre-wrap;max-height:110px;overflow:auto;line-height:1.6">${esc(s.videoCopy)}${trIcon(s.videoCopy)}</div>`:''}
    <div class="icallout">
      <div style="font-weight:700;margin-bottom:6px">${T("怎麼剪這支"+C.verName,"How to make this "+C.verNameEn)}</div>
      <div style="font-size:13px;line-height:1.75">
        <b>1.</b> ${T("先看過中文完成片，抓一下節奏跟賣點。","Watch the finished original — learn its pacing & hooks.")}<br>
        <b>2.</b> ${T("用<b>毛片</b>（不是中文成片）重新剪成"+C.verName+"，符合"+C.label+"平台的規格。","Re-cut from the <b>raw footage</b> (not the finished cut) to fit "+C.labelEn+".")}
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
        ${(s.publishedLink||s.driveFolder)?`<button class="btn sec sm" type="button" onclick="openVidPreview('${encodeURIComponent(s.publishedLink||s.driveFolder)}')">▶ ${T("看中文成片","Watch original")}</button>`:''}
        ${s.driveFolder?`<a class="btn sec sm" href="${esc(s.driveFolder)}" target="_blank">⬇ ${T("下載完成片存檔","Download finished cut")}</a>`:''}
        ${vidHasRaw(s)?`<a class="btn sm" href="${esc(vidRawLink(s))}" target="_blank">⬇ ${T("下載毛片","Download raw footage")}</a>`:''}
      </div>
      ${warn?`<div style="color:var(--red);font-size:11px;margin-top:10px">⚠ ${T("缺"+warn+"連結，請請管理員補上。","No "+warn+" linked — ask the admin to add it.")}</div>`:''}
    </div>
  </div>`;
  const body=`
    ${sourceCard}
    <div style="font-weight:700;font-size:15px;margin:16px 0 2px">${T("你的"+C.verName,"Your "+C.verNameEn)}</div>
    ${v.account?`<label>${T("帳號","Account")}</label><div style="padding:6px 0 2px;font-weight:600">${esc(v.account)}</div>`:''}
    <label>${T("片名／貼文標題","Title (post caption)")}</label><input id="${p}_name" value="${esc(v.name||"")}" placeholder="${T(C.verName+"標題"+(C.gt?`（${C.label}文）`:''),C.verNameEn+" title")}">
    <div class="muted" style="font-size:12px;margin:8px 0 0">${T("商品","Products")}：${prod}${s.productUrl?` · <a href="${esc(s.productUrl)}" target="_blank">🛍 ${T("商品頁","page")}</a>`:''}</div>
    <label>${T("文案","Script / copy")}</label><textarea id="${p}_vcopy" style="min-height:80px" placeholder="${T(C.verName+"文案（可跟中文版不同）","Adapted script")}">${esc(v.videoCopy||"")}</textarea>
    <div class="grid cols2">
      <div>${familyDriveField(v,p+"_drive")}</div>
      <div><label>${T(C.upLabel,"Upload URL")}</label><input id="${p}_pub" value="${esc(v.publishedLink||"")}" placeholder="${C.upPh}"></div>
    </div>
    <label>${T("預排上片日期","Scheduled upload date")}</label>
    <div class="dateField"><span class="dateIco">🗓</span><input id="${p}_date" type="date" value="${esc(v.scheduledDate||"")}"></div>
`;
  const foot=`<div class="modalFoot">
      <button class="btn sec" type="button" onclick="closeModal()">${T("取消","Cancel")}</button>
      <button class="btn" type="button" onclick="chSaveVideo('${ch}','${id}').then(function(ok){if(ok)closeModal();})">${T("儲存","Save")}</button></div>`;
  MODAL_DIRTY=false; MODAL_SAVE=()=>chSaveVideo(ch,id);
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()" oninput="MODAL_DIRTY=true" onchange="MODAL_DIRTY=true">${head}${body}${reviewCardHTML(v)}${foot}</div></div>`;
}

// ---- 二創區頁（可製作清單 ＋ 我的工作，合併一頁；比照上班計畫風格）----
let CH_Q={shopee:"",ms:""};   // 搜尋字存全域：資料同步重繪時還原
function chLibRows(ch){
  const C=CHANNELS[ch];
  const q=String(CH_Q[ch]||'').toLowerCase().trim();
  let src=chSourcePool();
  if(q) src=src.filter(v=>qMatch([v.name,v.rawName,v.finalTitle,v.code].join("  "), q));
  src.sort((a,b)=>String(b.updatedAt||b.finishedAt||"").localeCompare(String(a.updatedAt||a.finishedAt||"")));
  if(!src.length) return `<div class="emptyState"><span class="es-mk">✦</span>${T("目前沒有可製作"+C.verName+"的影片（要是完整已上傳的舊片）。","No videos available yet — they must be fully published.")}</div>`;
  const accts=chAccounts(ch);
  return src.map(v=>{
    const zhTitle=stripHash(v.name||v.rawName)||"(未命名)";
    const kidsAll=chVersionsOfSrc(ch, v.id);
    const nArch=kidsAll.filter(isArchived).length;                 // 已上片＝完成任務，封存不再列出
    const kids=kidsAll.filter(k=>!isArchived(k));
    const chips=kids.map(k=>{ const ds=dispStage(k); const done=(k.published||k.stage==='已完成')&&ds!=='待審核';
      return `<span class="pill ${done?'ok':'wa'}" style="cursor:pointer;font-size:11px" onclick="openChModal('${ch}','${k.id}')" title="${esc(k.account||'')}${k.editor?(' · '+esc(k.editor)):''}${k.createdBy?(' · '+T('由 '+esc(k.createdBy)+' 建立','added by '+esc(k.createdBy))):''}">${esc(k.account||C.label)} · ${ds==='待審核'?T('待審','in review'):done?T('完成','done'):(k.stage==='剪輯中'?T('製作中','in progress'):T('待處理','to do'))}</span>`;
    }).join(" ") + (nArch?`<span class="pill" style="font-size:11px;background:transparent;border:1px solid var(--line);color:var(--muted)" title="${T("已上片、已封存","Published & archived")}">${T("已封存","Archived")} ${nArch}</span>`:'');
    const previewBtn=(v.publishedLink||v.driveFolder)?`<button class="btn sec sm ibtn" onclick="openVidPreview('${encodeURIComponent(v.publishedLink||v.driveFolder)}')" title="${T("預覽成片","Preview the finished cut")}">▶</button>`:'';
    // 只有一個帳號時不用選，按一下直接加入（少一個步驟）；有多個帳號才需要選單
    const addRow = accts.length>1
      ? `<div class="row" style="gap:6px;align-items:center;width:100%;flex-wrap:nowrap">
          ${previewBtn}
          <select id="${C.pfx}acct_${v.id}" style="font-size:13px;padding:7px 8px;flex:1;min-width:0">
            <option value="">${PLUS()} ${T("加"+C.verName+" — 選帳號","Add "+C.verNameEn+" — pick account")}</option>
            ${accts.map(a=>`<option value="${esc(a)}">${esc(a)}</option>`).join("")}
          </select>
          <button class="btn sm" style="flex:none" onclick="createChPick('${ch}','${v.id}')">${PLUS()} ${T("加入","Add")}</button>
        </div>`
      : accts.length===1
        ? `<div class="row" style="gap:6px;align-items:center;width:100%">${previewBtn}<button class="btn sm" style="flex:1" onclick="createChVersion('${ch}','${v.id}','${esc(jsEsc(accts[0]))}')">${PLUS()} ${T("加"+C.verName,"Add "+C.verNameEn)}</button></div>`
        : `<div class="row" style="gap:6px;align-items:center;width:100%">${previewBtn}<span class="muted" style="font-size:12px">${T("請管理員先到設定新增"+C.label+"帳號","Ask the admin to add "+C.labelEn+" accounts in Settings")}</span></div>`;
    const prodChips=(v.products||[]).filter(p=>p&&p.name).map(p=>`<span class="tag">${esc(p.name)}</span>`).join(" ");
    return `<div class="ilib-card">
      <div style="min-width:0;flex:1">
        <div class="ilib-zh">${esc(zhTitle)} <span class="ilib-code">${esc(vidCode(v))}</span></div>
        ${prodChips?`<div class="ilib-meta">${prodChips}</div>`:''}
        ${chips?`<div class="ilib-meta">${chips}</div>`:''}
      </div>
      <div class="ilib-actions">
        ${addRow}
      </div>
    </div>`;
  }).join("");
}
function chFilter(ch){ const el=document.getElementById(CHANNELS[ch].pfx+'_list'); if(el) el.innerHTML=chLibRows(ch); }
// ---- 排程（月曆）：依帳號看每天排幾支，目標＝每帳號 chDailyTarget（預設 2）----
let CH_CAL={shopee:{ym:null,acct:""},ms:{ym:null,acct:""}};
function chCurAcct(ch){ const list=chAccounts(ch); if(!list.length) return ""; const st=CH_CAL[ch]; if(!st.acct || !list.includes(st.acct)){ st.acct=list[0]; } return st.acct; }
function chSetAcct(ch,name){ CH_CAL[ch].acct=name||""; render(); }
function calMoveCh(ch,n){ const st=CH_CAL[ch]; let [y,m]=st.ym; m+=n; if(m<0){m=11;y--;} if(m>11){m=0;y++;} st.ym=[y,m]; render(); }
function chDayList(ch, date, acct){ return lineDayList(ch, date, acct!=null?acct:chCurAcct(ch)); }
function chDayBreak(ch, date, acct){ return lineDayBreak(ch, date, acct!=null?acct:chCurAcct(ch)); }
// 平台月曆內容體：月排程 hub 共用
function calChBody(ch){
  const C=CHANNELS[ch]; const accts=chAccounts(ch); const st=CH_CAL[ch];
  if(!st.ym){ const t=new Date(); st.ym=[t.getFullYear(), t.getMonth()]; }
  return calLineBody({ accts, acc:chCurAcct(ch), ym:st.ym,
    emptyHTML:`<div class="card"><p class="muted" style="padding:18px 4px">${T("還沒有"+C.label+"帳號。請管理員到「設定 → "+C.setName+"」新增，之後就能依帳號排程。","No "+C.labelEn+" accounts yet. Ask the admin to add them in Settings.")}</p></div>`,
    dayBreak:(ds,acc)=>chDayBreak(ch,ds,acc),
    dayOpen:(ds)=>`openDayCh('${ch}','${ds}')`,
    setAcct:`chSetAcct('${ch}',this.value)`,
    move:(n)=>`calMoveCh('${ch}',${n})`,
    targetTip:`${T("每帳號每天","per account / day:")} ${chDailyTarget(ch)} ${T("支","")}` });
}
function openDayCh(ch,ds){
  const C=CHANNELS[ch];
  const acc=chCurAcct(ch); const b=chDayBreak(ch,ds,acc); const list=chDayList(ch,ds,acc);
  const rows=list.map(v=>{ const done=(v.published||v.stage==="已完成"); const s=srcOf(v);
    return `<tr>
      <td data-label="${T("影片","Video")}"><a href="javascript:void(0)" onclick="openChModal('${ch}','${v.id}')">${esc(stripHash(v.name)||(s?stripHash(s.name||s.rawName):"")||T("(未命名)","(untitled)"))}</a></td>
      <td data-label="${T("狀態","Status")}"><span class="pill ${done&&dispStage(v)!=='待審核'?'ok':(v.stage==='剪輯中'||dispStage(v)==='待審核'?'wa':'')}" style="font-size:10px">${dispStage(v)==='待審核'?T('待審核','In review'):done?T('已完成','Done'):(v.stage==='剪輯中'?T('製作中','In progress'):T('待處理','To do'))}</span></td>
      <td data-label="${T("剪輯","Editor")}">${esc(v.editor||v.claimedBy||"")||'<span class="muted">—</span>'}</td>
      <td data-label="${T("上傳連結","Upload")}">${v.publishedLink?`<a href="${esc(v.publishedLink)}" target="_blank">${T("開啟","Open")}</a>`:'<span class="muted">—</span>'}</td>
      <td data-label="${T("改期","Move to")}"><input type="date" value="${ds}" style="font-size:12px;padding:4px;min-width:128px" onchange="chReschedule('${ch}','${v.id}',this.value,'${ds}')"></td>
      <td data-label="${T("操作","Action")}"><button class="btn sec sm" style="white-space:nowrap" onclick="chUnschedule('${ch}','${v.id}','${ds}')" title="${T("只移出這天，影片本身不會刪除","Removes from this day only")}">${T("移出排程","Unschedule")}</button></td></tr>`;
  }).join("");
  const wd=(currentRole()==="intl"?["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(ds+"T00:00:00").getDay()]:"日一二三四五六"[new Date(ds+"T00:00:00").getDay()]);
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h3 style="margin:0">${esc(ds)}（${wd}）· ${esc(acc)}</h3>
      <button class="btn sec sm" onclick="closeModal()">×</button></div>
    <div class="muted" style="margin-bottom:8px">${T("已排","Scheduled")} ${b.total}/${b.target}${b.short?T(`（缺 ${b.short}）`,` (need ${b.short})`):T('・已排滿',' · Full')}</div>
    ${list.length?`<table class="responsive daytbl"><thead><tr><th>${T("影片","Video")}</th><th>${T("狀態","Status")}</th><th>${T("剪輯","Editor")}</th><th>${T("上傳連結","Upload")}</th><th>${T("改期","Move to")}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`:`<div class="emptyState"><span class="es-mk">✦</span>${T("這天這個帳號還沒有排片。到版本的編輯視窗填「預排上片日期」就會出現在這裡。","Nothing scheduled for this account on this day — set the scheduled upload date in a version's edit window.")}</div>`}
  </div></div>`;
}
function chReschedule(ch,id,nd,ds){ if(nd===ds) return; lineReschedule(id, nd, T("已改期至 ","Moved to ")+nd, ()=>openDayCh(ch,ds)); }
function chUnschedule(ch,id,ds){ lineUnschedule(id,
  T("把這支移出 "+ds+"？只是移出這天，影片本身不會刪除。","Remove from "+ds+"? Only the schedule changes — the video stays."),
  T("已移出排程","Removed from schedule"), ()=>openDayCh(ch,ds)); }

// ---- 源片視窗的「○○版本」卡（誰剪的・何時完成・預排何時上片）＋ 版本回連源片 ----
function chVersionsCard(ch,v){
  const C=CHANNELS[ch];
  if(!v||!v.id) return "";
  if(v.channel===ch) return lineBackToSourceCard(v, {head:T("來源片（中文版）","Source video (Chinese)"), tail:T(C.verName,C.verNameEn)});
  if(v.channel) return "";   // 其他平台的衍生版本 → 由該平台的卡處理
  return lineVersionsCard({ kids:chVersionsOfSrc(ch,v.id), title:T(C.verName,C.verNameEn),
    hint:T("誰剪的・何時完成・預排何時上片，一起看","editor · finished date · scheduled date, at a glance"),
    cols:{lang:false, views:false} });
}
function shopeeVersionsCard(v){ return chVersionsCard("shopee",v); }
function msVersionsCard(v){ return chVersionsCard("ms",v); }
function shopeeAccounts(){ return chAccounts("shopee"); }
function msAccounts(){ return chAccounts("ms"); }

// ===================================================================
// 找影片（v196）—— Google Drive 素材搜尋
// ===================================================================
// 老闆：「我要新增一個找影片引擎的頁面（要有權限，給權限的人才能讀），
//        然後這個資料庫可以更新」
//        「15 萬筆不要全進，你要先做功課，有意義的檔名或資料夾名，和不知名的
//         大檔影片，要留，有很多是明確和影片腳本無關的不用進去」
//
// ── 為什麼搜尋單位是「資料夾」不是「檔案」──────────────────────────
// 拿正式的 Drive 清單（153,211 筆）實測出來的事實：**名字看不懂的影片，
// 100% 都住在名字看得懂的資料夾裡**。
//     IMG_1618.MOV  186MB  ←  …/01待剪毛片區/[中文版] Three…
//     CameraVideo92984E40…mov 186MB  ←  …/市價3折 拿下 祖母綠 選兩件再折1000
// 意義在資料夾名字上。把 6,827 支 IMG_*.MOV 各自丟進搜尋索引沒有用 ——
// 它們永遠只會透過「路徑」被命中，而那條路徑就是資料夾本身。
//
// 改成「資料夾＝候選卡、檔案掛在它底下當素材摘要」之後：
//     153,211 筆 → 26,007 筆　　183.5 MB → 4.8 MB（gzip 1.55 MB）
// **大檔影片一支都沒丟**（老闆特別交代要留），只是不佔搜尋索引 ——
// 卡片上直接列出那個資料夾裡最大的三支影片，點下去就是 Drive。
//
// ⚠️ 掛檔案回資料夾一定要用**完整路徑**當鑰匙，不能用資料夾名字 ——
//    實測有 1,111 組同名資料夾，用名字會掛到別人身上。
//
// ⚠️ 名字自己就看得懂的檔案（文案 .txt、.srt、有中文名的成片）另外進索引：
//    實測 19,403 個裡有 13,125 個**光靠資料夾名字搜不到**
//    （「片尾.mp4」「2025 排片流量表.xlsx」都直接掛在最上層）。
// ===================================================================

// 誰看得到這一頁。跟系統其他頁同一個標準：介面上擋。
// ⚠️ 這**不是**真的擋得住讀取 —— 登入是匿名的、repo 是公開的，
//    任何人拿到 firebase-config.js 就讀得到 Firestore（firestore.rules
//    開頭寫得很清楚）。老闆知道且同意：「跟現在其他頁一樣就好」。
//    要真的擋住得先把登入換成 Google 帳號＋白名單，那是另一件事。
function canFindAssets(){ return hasPerm("find"); }
// 只有管理員能重建索引（那是整份換掉，不是改一筆）
function canRebuildAssets(){ return !VIEW_AS && currentRole()==="boss"; }

let ASSET_IDX=null;        // {folders:[], files:[], meta:{}}
let ASSET_GROUPS={};       // 人工確認過的：{資料夾driveId: {...}}
let ASSET_STATE="idle";    // idle | loading | ready | empty | error
let ASSET_ERR="";
let ASSET_Q="", ASSET_HITS=null, ASSET_LOOSE=false, ASSET_SEL="";
let ASSET_BUSY="";         // 匯入中的進度字串

const DRIVE_FOLDER_URL=(id)=>"https://drive.google.com/drive/folders/"+encodeURIComponent(String(id||""));
const DRIVE_FILE_URL  =(id)=>"https://drive.google.com/file/d/"+encodeURIComponent(String(id||""))+"/view";

// 素材類型代號（索引裡用單字母存，2.6 萬筆省下來的空間不少）
const AK_LABEL={v:"影片",i:"圖",s:"字幕",d:"文件",a:"音訊",o:"其他"};
const AK_ORDER=["v","i","s","d","a","o"];

// ── 搜尋 ────────────────────────────────────────────────────────────
// 用「整段字串比對」而不是切詞索引：中文沒有空格，切詞會漏掉詞中間的片段
// （搜「寶溢」找不到「大牌珠寶溢價多可怕」），而 2.6 萬筆掃一遍只要幾毫秒。
function assetNorm(s){ return String(s==null?"":s).toLowerCase()
  .replace(/[\s._\-–—()（）\[\]【】「」『』《》,，、。!！?？:：;；#＃/／\\|]+/g," ").trim(); }
function assetTerms(q){ return assetNorm(q).split(" ").filter(Boolean).slice(0,8); }

// 每一列的可搜尋文字（第一次搜尋時才算，算完留著）
function assetPrep(){
  if(!ASSET_IDX || ASSET_IDX._prepped) return;
  const F=ASSET_IDX.folders||[];
  F.forEach(f=>{ f._n=assetNorm(f.n); f._p=assetNorm(f.p);
    f._b=(f.b||[]).map(x=>assetNorm(x.n)).join(" "); });
  (ASSET_IDX.files||[]).forEach(x=>{ x._n=assetNorm(x.n); });
  ASSET_IDX._prepped=true;
}
// 一列命中幾分、為什麼命中。requireAll＝每個詞都要中；回 null＝不算候選。
function assetScoreFolder(f, terms, kidHits, requireAll){
  let s=0, any=false; const why=[];
  for(const t of terms){
    // 命中的地方按「詞」歸成一句，不要每個地方各印一行 ——
    // 一列印成「資料夾名「祖母綠」、路徑「祖母綠」、影片檔名「祖母綠」、12 個檔案叫「祖母綠」」
    // 掃過去只看得到同一個詞重複四次，等於沒講。
    const at=[]; let hit=false;
    if(f._n.includes(t)){ s+=30; hit=true; at.push("資料夾名"); }
    if(f._p.includes(t)){ s+=15; hit=true; at.push("路徑"); }
    if(f._b.includes(t)){ s+=25; hit=true; at.push("影片檔名"); }
    const kid=(kidHits[t]||[]).length;
    if(kid){ s+=20; hit=true; at.push(kid+" 個檔案"); }
    if(String(f.i).toLowerCase()===t){ s+=100; hit=true; at.push("Drive ID 完全相符"); }
    if(at.length) why.push("「"+t+"」在 "+at.join("、"));
    if(hit) any=true; else if(requireAll) return null;
  }
  if(!any) return null;
  if(ASSET_GROUPS[f.i]) s+=60;                       // 有人確認過的排前面（規格 +60）
  s+=Math.min(12, (f.k&&f.k.v)||0);                  // 影片多的資料夾略優先
  return {score:s, why};
}
// 搜尋。先用「每個詞都要命中」，一筆都沒有才自動放寬成「命中任一個」，
// 並在畫面上講明白已經放寬 —— 規格要的是「不要漏可能性」，但預設不能洗版。
function assetSearch(q){
  assetPrep();
  const terms=assetTerms(q);
  ASSET_Q=String(q||""); ASSET_LOOSE=false; ASSET_SEL="";
  if(!terms.length){ ASSET_HITS=null; return; }
  const F=(ASSET_IDX&&ASSET_IDX.folders)||[], FI=(ASSET_IDX&&ASSET_IDX.files)||[];
  function run(requireAll){
    // 檔名命中的檔案，先歸到它所屬的資料夾底下（那是候選卡的「命中原因」之一）
    const kids=new Map(), orphan=[];
    FI.forEach(x=>{
      const hit=terms.filter(t=>x._n.includes(t));
      if(!hit.length) return;
      if(requireAll && hit.length<terms.length && x.f<0) return;
      if(x.f>=0){ let m=kids.get(x.f); if(!m){ m={}; kids.set(x.f,m); }
        hit.forEach(t=>{ (m[t]=m[t]||[]).push(x); }); }
      else orphan.push({x, hit});
    });
    const out=[];
    F.forEach((f,idx)=>{
      const r=assetScoreFolder(f, terms, kids.get(idx)||{}, requireAll);
      if(r) out.push({t:"f", f, idx, score:r.score, why:r.why});
    });
    // 不屬於索引內資料夾的檔案（直接掛在最上層那些）自己當一張卡
    orphan.forEach(o=>out.push({t:"x", x:o.x, score:25+5*o.hit.length,
      why:["檔名「"+o.hit.join("、")+"」"]}));
    out.sort((a,b)=>b.score-a.score || String(a.t).localeCompare(String(b.t)));
    return out;
  }
  let hits=run(true);
  if(!hits.length && terms.length>1){ ASSET_LOOSE=true; hits=run(false); }
  ASSET_HITS=hits;
}

// ── 匯入：Google Drive 匯出的 CSV → 瘦身後的索引 ─────────────────────
// CSV 欄位對照（跟老闆給的匯出檔一致）：
//   檔案/資料夾名稱 → name｜類型 → mime｜建檔日期／最後修改日期｜檔案ID → drive_id
//   大小 (Bytes)｜檔案網址。第三欄的表頭是匯出時被當成資料的檔名，內容其實是
//   上層路徑，所以用「位置」而不是「表頭名字」去讀它（表頭每次匯出都不一樣）。
const CSV_COL={name:"檔案/資料夾名稱", mime:"類型", created:"建檔日期",
               modified:"最後修改日期", id:"檔案ID", size:"大小 (Bytes)", url:"檔案網址"};
// 逐字元的 CSV 解析：欄位裡有逗號、換行、跳脫的雙引號，用 split(",") 一定會壞。
function csvParse(text){
  const rows=[]; let row=[], cell="", q=false;
  const s=String(text||"").replace(/^﻿/,"");     // 去掉 Excel 的 BOM
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(q){
      if(c==='"'){ if(s[i+1]==='"'){ cell+='"'; i++; } else q=false; }
      else cell+=c;
    } else if(c==='"'){ q=true; }
    else if(c===","){ row.push(cell); cell=""; }
    else if(c==="\n"){ row.push(cell); cell=""; rows.push(row); row=[]; }
    else if(c!=="\r"){ cell+=c; }
  }
  if(cell.length||row.length){ row.push(cell); rows.push(row); }
  return rows.filter(r=>r.length>1 || (r[0]||"").trim());
}
// 副檔名／類型判斷（對齊原型那支 Python 的分類）
const AK_EXT={ mp4:"v",mov:"v",m4v:"v",avi:"v",mkv:"v",webm:"v",wmv:"v",flv:"v",
  jpg:"i",jpeg:"i",png:"i",gif:"i",heic:"i",webp:"i",avif:"i",bmp:"i",tiff:"i",
  srt:"s",vtt:"s",ass:"s",
  txt:"d",doc:"d",docx:"d",pdf:"d",rtf:"d",xls:"d",xlsx:"d",csv:"d",ppt:"d",pptx:"d",pages:"d",
  mp3:"a",wav:"a",m4a:"a",aac:"a",flac:"a",aif:"a",aiff:"a" };
const assetExt=(n)=>{ const m=String(n||"").match(/\.([A-Za-z0-9]{1,5})$/); return m?m[1].toLowerCase():""; };
const assetStem=(n)=>String(n||"").replace(/\.[A-Za-z0-9]{1,5}$/,"").trim();
function assetKindOf(name, mime){
  const m=String(mime||"").toLowerCase();
  if(m==="folder"||m.includes("folder")) return "folder";
  const e=assetExt(name);
  if(AK_EXT[e]) return AK_EXT[e];
  if(m.startsWith("video")) return "v";
  if(m.startsWith("image")) return "i";
  if(m.startsWith("audio")) return "a";
  if(m.includes("document")||m.includes("text")||m.includes("sheet")||m.includes("pdf")) return "d";
  return "o";
}
// ── 明確是垃圾、跟影片腳本無關的（老闆：「有很多是明確和影片腳本無關的不用進去」）
// 每一條都是拿正式資料數過的，數字寫在後面，不是憑感覺列的。
const ASSET_JUNK=[
  [/^\._/,                       "macOS 資源分叉"],          // 39,169 筆，每個 0KB 的影子檔
  [/^\.?DS_Store$/i,             ".DS_Store"],                //    206 筆
  [/FreidBuffer/i,               "剪輯軟體暫存"],            // 21,436 筆，每個都是 4KB
  [/^(IMG|DSC|DSCF|MVI|VID|MOV|PXL|GOPR|DJI)[-_ ]?\d{2,}$/i, "相機自動命名"],   // 15,348 筆
  [/^S__\d+(_\d+)?$/,            "LINE 自動命名"],           //  1,003 筆
  [/^(Screenshot|Screen Shot|螢幕擷取畫面|螢幕快照|螢幕錄製)/i, "螢幕截圖／錄影"],
  [/^[\d.\-_ ]+$/,               "純數字檔名"],              // 31,218 筆
  [/^(Track ?\d+|Stereo Mix|Audio ?\d+|未命名(檔案|文件|資料夾)?)$/i, "無名軌／未命名"],
  [/^(copy|副本|複本|下載|download|new file)\s*\d*$/i, "副本／下載"],
];
const ASSET_JUNK_EXT=/^(dat|tmp|bak|ini|db|lnk|url|plist|log)$/i;
function assetJunk(name){
  if(ASSET_JUNK_EXT.test(assetExt(name))) return "垃圾副檔名";
  const st=assetStem(name);
  for(const [rx,why] of ASSET_JUNK) if(rx.test(st)) return why;
  return "";
}
// ⚠️⚠️ 兩種「垃圾」要分開，混用會出大事（v196 第一版就是這樣寫錯的）：
//
//   assetJunk()      ＝「這個名字**搜不到東西**」→ 決定它要不要自己佔一列搜尋索引
//   assetSystemJunk() ＝「這根本不是檔案」→ 決定它算不算**資料夾的內容**
//
// IMG_1618.MOV（186 MB 的毛片）在第一種裡是垃圾（名字搜不到），
// 但它在第二種裡**不是垃圾** —— 它就是老闆要找的那支片。
// 第一版兩邊都用 assetJunk()，結果「整個資料夾只放 IMG_*.MOV」的
// 被判成空資料夾整個丟掉：正式資料實測 6,604 → 5,558 個資料夾，
// 少掉的 1,046 個幾乎都是毛片資料夾，正好是老闆交代「要留」的那些。
const ASSET_SYSJUNK=/^\._|^\.?DS_Store$|FreidBuffer/i;
const ASSET_SYSJUNK_EXT=/^(dat|tmp|bak|ini|db|plist|log)$/i;
function assetSystemJunk(name){
  return ASSET_SYSJUNK.test(String(name||"")) || ASSET_SYSJUNK_EXT.test(assetExt(name));
}
// 名字自己講得出是什麼：兩個以上中文字，或三個以上英文詞
function assetMeaningful(name){
  const s=assetStem(name);
  if((s.match(/[一-鿿]/g)||[]).length>=2) return true;
  return s.split(/[^A-Za-z]+/).filter(w=>w.length>=3).length>=3;
}
const assetPath=(p)=>String(p||"").split("/").map(x=>x.trim()).filter(Boolean).join(" / ");

// CSV → 索引。回 {folders, files, stat}
function assetBuildIndex(rows){
  if(!rows.length) throw new Error("CSV 是空的");
  const head=rows[0].map(h=>String(h||"").trim());
  const col={};
  for(const k in CSV_COL){ col[k]=head.indexOf(CSV_COL[k]); }
  // 第三欄（索引 2）是路徑 —— 它的表頭在匯出時被寫成某個檔名，所以認位置不認名字
  col.path=2;
  const miss=["name","mime","id"].filter(k=>col[k]<0);
  if(miss.length) throw new Error("CSV 少了必要欄位："+miss.map(k=>CSV_COL[k]).join("、"));
  const get=(r,k)=> col[k]>=0 ? String(r[col[k]]==null?"":r[col[k]]).trim() : "";

  const seen=new Set(), items=[];
  for(let i=1;i<rows.length;i++){
    const r=rows[i];
    const id=get(r,"id"); if(!id || seen.has(id)) continue;
    seen.add(id);
    const name=get(r,"name"), mime=get(r,"mime");
    const sz=get(r,"size").replace(/[^\d]/g,"");
    items.push({ id, n:name, k:assetKindOf(name,mime), p:assetPath(get(r,"path")),
      c:get(r,"created").slice(0,10), m:get(r,"modified").slice(0,10),
      sz: sz?+sz:0 });
  }
  // ① 資料夾：它自己的完整路徑＝「上層路徑 / 自己的名字」，那正是底下檔案的路徑欄
  const folderAt=new Map();
  items.forEach(d=>{ if(d.k==="folder") folderAt.set(assetPath((d.p?d.p+" / ":"")+d.n), d); });
  // ② 檔案掛回資料夾（用完整路徑，不用名字 —— 實測 1,111 組同名資料夾）
  // ⚠️ 這裡用 assetSystemJunk（不是 assetJunk）—— 名字看不懂的毛片**要算內容**，
  //    見上面那段說明。用錯的話毛片資料夾會整個消失。
  const inside=new Map();
  let junk=0;
  items.forEach(d=>{
    if(d.k==="folder") return;
    if(assetSystemJunk(d.n)){ junk++; return; }
    const arr=inside.get(d.p); if(arr) arr.push(d); else inside.set(d.p,[d]);
  });
  // ③ 索引：只收「底下真的有東西」的資料夾
  const folders=[], idxOf=new Map();
  folderAt.forEach((f, full)=>{
    const kids=inside.get(full); if(!kids || !kids.length) return;
    const cnt={}; let mb=0;
    kids.forEach(x=>{ cnt[x.k]=(cnt[x.k]||0)+1; mb+=x.sz; });
    const vids=kids.filter(x=>x.k==="v").sort((a,b)=>b.sz-a.sz).slice(0,3);
    idxOf.set(full, folders.length);
    folders.push({ i:f.id, n:f.n, p:f.p, c:f.c, m:f.m, k:cnt,
      mb:Math.round(mb/1048576*10)/10,
      b:vids.map(v=>({i:v.id, n:v.n, mb:Math.round(v.sz/1048576*10)/10})) });
  });
  // ④ 名字自己就看得懂的檔案，另外進索引（13,125 個光靠資料夾名字搜不到）
  const files=[];
  items.forEach(d=>{
    // 這裡才用 assetJunk：名字搜不到的檔案不必自己佔一列（它會透過資料夾被找到）
    if(d.k==="folder" || assetJunk(d.n) || !assetMeaningful(d.n)) return;
    const fi=idxOf.has(d.p)?idxOf.get(d.p):-1;
    files.push({ i:d.id, n:d.n, t:d.k, f:fi, c:d.c, mb:Math.round(d.sz/1048576*10)/10 });
  });
  return { folders, files,
    stat:{ 讀到:items.length, 丟掉的垃圾:junk, 資料夾:folders.length, 檔案:files.length } };
}

// ── 載入（按需，一次連線只載一次）───────────────────────────────────
async function assetLoad(force){
  if(ASSET_STATE==="loading") return;
  if(ASSET_IDX && !force) return;
  if(!window.DB || !window.DB.loadAssetIndex){ ASSET_STATE="error"; ASSET_ERR="資料層還沒連上"; return; }
  ASSET_STATE="loading"; ASSET_ERR=""; render();
  try{
    const [got, groups]=await Promise.all([
      window.DB.loadAssetIndex(),
      window.DB.loadAssetGroups ? window.DB.loadAssetGroups() : Promise.resolve([]) ]);
    ASSET_GROUPS={}; (groups||[]).forEach(g=>{ if(g&&g.id) ASSET_GROUPS[g.id]=g; });
    if(!got || !got.json){ ASSET_IDX=null; ASSET_STATE="empty"; render(); return; }
    const parsed=JSON.parse(got.json);
    ASSET_IDX={ folders:parsed.folders||[], files:parsed.files||[], meta:got.meta||{} };
    ASSET_STATE="ready";
  }catch(e){
    // 接不起來的 JSON 最可能的原因是「分段寫到一半」——講清楚要怎麼救，不要只說失敗
    ASSET_IDX=null; ASSET_STATE="error";
    ASSET_ERR=(e&&e.message)||"讀取失敗";
  }
  render();
}
// 這一頁是唯一「開了才下載」的重資料頁，所以進頁時才觸發（比照 needVideos）
function needAssets(){ if(CUR_TAB==="assets" && ASSET_STATE==="idle") assetLoad(false); }

function setAssetQ(v){
  const box=document.getElementById("as_res");
  assetSearch(v);
  if(box) box.innerHTML=assetResultsHTML(); else render();
  const n=document.getElementById("as_n");
  if(n) n.textContent=ASSET_HITS?String(ASSET_HITS.length):"";
}
function assetPick(i){ ASSET_SEL=(ASSET_SEL===String(i))?"":String(i);
  const box=document.getElementById("as_res"); if(box) box.innerHTML=assetResultsHTML(); else render(); }

// 確認「這個資料夾就是那支片的主成片資料夾」
async function assetConfirm(driveId, title){
  if(dbBlocked()) return;
  if(!canFindAssets()){ toast("你沒有這一頁的權限",true); return; }
  const id=String(driveId||""); if(!id) return;
  const now=nowIso();
  const rec={ id, title:String(title||""), status:"confirmed",
              by:currentUser(), at:now, q:ASSET_Q, updatedAt:now };
  try{
    await window.DB.set("assetgroups", id, rec);
    ASSET_GROUPS[id]=rec;
    logA("確認主成片資料夾：「"+(title||id)+"」", "Google Drive 影片搜尋");
    toast("已確認 —— 下次搜尋這個會排在前面");
    if(ASSET_Q) assetSearch(ASSET_Q);
    render();
  }catch(e){ toast("存不進去，請稍後再試",true); }
}
async function assetUnconfirm(driveId){
  if(dbBlocked()) return;
  const id=String(driveId||""); if(!id || !ASSET_GROUPS[id]) return;
  if(!confirm("取消這個資料夾的「已確認」？\n（只是取消標記，Google Drive 一個字都不會動）")) return;
  try{
    await window.DB.del("assetgroups", id);
    const t=(ASSET_GROUPS[id]||{}).title||id; delete ASSET_GROUPS[id];
    logA("取消確認主成片資料夾：「"+t+"」", "Google Drive 影片搜尋");
    toast("已取消確認");
    if(ASSET_Q) assetSearch(ASSET_Q);
    render();
  }catch(e){ toast("取消失敗，請稍後再試",true); }
}

// ── 重建索引（管理員上傳 Drive 匯出的 CSV）──────────────────────────
function assetPickCSV(){ const el=document.getElementById("as_csv"); if(el) el.click(); }
async function assetImport(input){
  const file=input && input.files && input.files[0];
  if(input) input.value="";                       // 選同一個檔案還要能再觸發
  if(!file) return;
  if(!canRebuildAssets()){ toast("只有管理員可以重建索引",true); return; }
  if(dbBlocked()) return;
  if(!confirm("用「"+file.name+"」整份重建索引？\n\n"+
              "・這只是重建搜尋用的索引，Google Drive 一個字都不會動\n"+
              "・已經人工確認過的資料夾不會受影響\n"+
              "・重建期間別關掉這一頁")) return;
  const step=(s)=>{ ASSET_BUSY=s; const el=document.getElementById("as_busy");
    if(el) el.textContent=s; else render(); };
  try{
    step("讀檔案…");
    const text=await file.text();
    step("解析 CSV…");
    const rows=csvParse(text);
    step("整理索引…（"+(rows.length-1)+" 筆）");
    const built=assetBuildIndex(rows);
    if(!built.folders.length && !built.files.length) throw new Error("這份 CSV 整理不出任何東西，欄位對不對？");
    const json=JSON.stringify({v:1, folders:built.folders, files:built.files});
    const meta={ built:nowIso(), by:currentUser(), folders:built.folders.length,
                 files:built.files.length, rows:rows.length-1, source:file.name };
    await window.DB.saveAssetIndex(json, meta, (i,n)=>step("上傳第 "+i+" / "+n+" 份…"));
    logA("重建影片素材索引："+Object.entries(built.stat).map(([k,v])=>k+" "+v).join("、"), "Google Drive 影片搜尋");
    ASSET_BUSY="";
    ASSET_IDX=null; ASSET_STATE="idle";
    await assetLoad(true);
    toast("索引更新好了：資料夾 "+built.folders.length+"、檔案 "+built.files.length);
  }catch(e){
    ASSET_BUSY="";
    toast((e&&e.message)||"重建失敗", true);
    render();
  }
}

// ── 畫面 ────────────────────────────────────────────────────────────
const AS_MAX=20;                                   // 規格：預設回前 20 個候選
function assetKindChips(k){
  return AK_ORDER.filter(x=>(k||{})[x]).map(x=>
    `<span class="tag" style="font-size:11px">${AK_LABEL[x]} ${k[x]}</span>`).join(" ");
}
function assetFolderCard(h){
  const f=h.f, done=ASSET_GROUPS[f.i];
  const big=(f.b||[]).map(v=>
    `<div style="font-size:12px;margin-top:2px"><a href="${DRIVE_FILE_URL(v.i)}" target="_blank" rel="noopener">${esc(v.n)}</a>
      <span class="muted">${v.mb} MB</span></div>`).join("");
  return `<div class="card" style="padding:12px;${done?'border-color:var(--green)':''}">
    <div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">
      <b style="font-size:15px">📁 ${esc(f.n)}</b>
      <span class="row" style="gap:6px;flex-wrap:wrap">
        ${done?`<span class="pill ok" style="font-size:10px">已確認・${esc(dispName(done.by||""))}</span>`:""}
        <span class="muted" style="font-size:11px">可能性 ${h.score}</span></span></div>
    <div class="muted" style="font-size:12px;margin-top:4px;word-break:break-all">${esc(f.p||"（最上層）")}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">${assetKindChips(f.k)}
      ${f.mb?`<span class="tag" style="font-size:11px">${f.mb} MB</span>`:""}
      ${f.c?`<span class="muted" style="font-size:11px">建 ${esc(f.c)}</span>`:""}
      ${f.m?`<span class="muted" style="font-size:11px">改 ${esc(f.m)}</span>`:""}</div>
    <div style="margin-top:8px;padding:7px 9px;background:var(--panel2);border-radius:6px;font-size:12px;line-height:1.7">
      為什麼中：${esc((h.why||[]).join("、"))}</div>
    ${big?`<div style="margin-top:8px"><span class="muted" style="font-size:12px">最大的影片：</span>${big}</div>`:""}
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <a class="btn sm" style="text-decoration:none" href="${DRIVE_FOLDER_URL(f.i)}" target="_blank" rel="noopener">開 Drive 資料夾</a>
      ${done
        ? `<button class="btn sec sm" onclick="assetUnconfirm('${esc(jsEsc(f.i))}')">取消確認</button>`
        : `<button class="btn sec sm" onclick="assetConfirm('${esc(jsEsc(f.i))}','${esc(jsEsc(f.n))}')">確認是這一支的主資料夾</button>`}
    </div>
    <div class="muted" style="font-size:11px;margin-top:6px;word-break:break-all">Drive ID ${esc(f.i)}</div>
  </div>`;
}
function assetFileCard(h){
  const x=h.x;
  return `<div class="card" style="padding:12px">
    <div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">
      <b style="font-size:14px">${esc(AK_LABEL[x.t]||"檔案")}｜${esc(x.n)}</b>
      <span class="muted" style="font-size:11px">可能性 ${h.score}</span></div>
    <div class="muted" style="font-size:12px;margin-top:4px">這個檔案不在任何索引到的資料夾底下（直接掛在最上層）</div>
    <div style="margin-top:8px;padding:7px 9px;background:var(--panel2);border-radius:6px;font-size:12px">
      為什麼中：${esc((h.why||[]).join("、"))}</div>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <a class="btn sm" style="text-decoration:none" href="${DRIVE_FILE_URL(x.i)}" target="_blank" rel="noopener">開 Drive 檔案</a>
      ${x.mb?`<span class="tag" style="font-size:11px">${x.mb} MB</span>`:""}
      ${x.c?`<span class="muted" style="font-size:11px">建 ${esc(x.c)}</span>`:""}</div>
  </div>`;
}
function assetResultsHTML(){
  if(ASSET_HITS==null){
    return `<p class="muted" style="font-size:13px">打一段短文案、商品名、片名，或任何你記得的片段。</p>`;
  }
  if(!ASSET_HITS.length){
    return `<div class="card" style="padding:14px">
      <b>找不到「${esc(ASSET_Q)}」</b>
      <div class="muted" style="font-size:13px;margin-top:6px;line-height:1.8">
        試試看：只打其中兩三個字、改用商品名、改用日期（例如 20260713）、
        或用剪輯的名字。索引是資料夾為主，記得片名的一小段通常就夠了。</div></div>`;
  }
  const shown=ASSET_HITS.slice(0, AS_MAX);
  const more=ASSET_HITS.length-shown.length;
  return (ASSET_LOOSE?`<div class="card" style="padding:10px;border-color:var(--amber);background:var(--amberbg);font-size:13px;margin-bottom:10px">
      每個字都要中的話一筆都沒有，所以自動放寬成「中其中一個就算」—— 下面的結果會比較雜。</div>`:"")
    + `<div class="muted" style="font-size:12px;margin-bottom:8px">${ASSET_HITS.length} 個候選${more>0?`，先列前 ${AS_MAX} 個`:""}</div>`
    + shown.map(h=>h.t==="f"?assetFolderCard(h):assetFileCard(h)).join("");
}
// ===================================================================
// 選品清單（v210 / A-2）
// ===================================================================
// 老闆要的流程：
//   設計師從官網挑商品 → 一次貼十條網址 → 按「同步」→ 系統抓回名稱、照片、
//   價格 → 按月份列出「這個月選了哪些品」。不用審核、不用檔期。
//
// ⚠️ 為什麼要按「檢查」才寫進去：貼十條一定會有一兩條重複或貼錯。
//    直接寫進資料庫的話他不會發現 —— 先給他看一張對帳單，一秒的事。
//
// ⚠️ 為什麼抓資料要繞一圈：官網沒有開 CORS（實測：回應裡沒有
//    Access-Control-Allow-Origin、/products.json 只回同一頁 HTML、
//    /api/... 全部轉走）。瀏覽器發出去的一定被擋，跟是不是手動按的無關。
//    所以走 cloudflare/shopline-proxy.mjs 代抓，設定在「設定 → 平台」。
function canCurate(){ return !VIEW_AS && hasPerm("curate"); }
function shopProxy(){ return String((STATE&&STATE.settings&&STATE.settings.shopProxy)||"").trim(); }
function prodList(){ return ((STATE&&STATE.products)||[]).filter(p=>p&&p.id); }
function prodById(id){ return prodList().find(p=>p.id===id)||null; }
// 這個網址已經在清單裡了嗎（用正規化之後的網址比，不是比字面）
function prodByUrl(url){ const u=shopUrlNorm(url); if(!u) return null;
  return prodList().find(p=>prodUrls(p).some(x=>shopUrlNorm(x)===u))||null; }

let CUR_PREV=null;     // 按過「檢查」之後的對帳單
let CUR_BUSY=false;

// 貼上的一整段 → 分成四類。這就是對帳單的內容。
function curClassify(text, ym){
  const month=ym||curMonth();
  const out={add:[], dupMonth:[], dupOther:[], bad:[]};
  parseUrlLines(text).forEach(u=>{
    if(!isShopProductUrl(u)){ out.bad.push(u); return; }
    const hit=prodByUrl(u);
    if(!hit) out.add.push(u);
    else if(prodPickedIn(hit, month)) out.dupMonth.push({url:u, p:hit});
    else out.dupOther.push({url:u, p:hit});
  });
  return out;
}
function curCheck(){
  if(!canCurate()){ toast("你沒有這一頁的權限",true); return; }
  const t=val("cur_paste")||"";
  const r=curClassify(t);
  if(!r.add.length && !r.dupMonth.length && !r.dupOther.length && !r.bad.length){
    toast("這裡面找不到網址",true); return;
  }
  CUR_PREV=r; render();
}
function curCancel(){ CUR_PREV=null; render(); }
// 確認之後才真的寫。用 bulkRun：分批平行，而且失敗會誠實報出來 ——
// 不會發生「說加了 12 筆其實只進 9 筆」。
async function curConfirm(){
  if(!canCurate()||!CUR_PREV||CUR_BUSY) return;
  const r=CUR_PREV, month=curMonth();
  CUR_BUSY=true; render();
  try{
    const mk=await bulkRun(r.add, u=>route("POST","/api/products",{officialUrl:u, month}));
    // 以前選過、這次要補掛到這個月的：不新建，只在原本那一列加一筆 pick
    const re=await bulkRun(r.dupOther, x=>route("PUT","/api/products/"+encodeURIComponent(x.p.id),
      {picks: prodPicks(x.p).concat([{month, by:currentUser(), at:nowIso(), note:""}])}));
    const n=mk.done+re.done, bad=mk.failed+re.failed;
    logA("選品：新增 "+mk.done+" 個、補掛 "+re.done+" 個", "選品清單");
    bulkToast({failed:bad}, n?("已加入 "+n+" 個商品"):"沒有要加的", "個");
    CUR_PREV=null;
    const box=document.getElementById("cur_paste"); if(box) box.value="";
  }catch(e){ toast(e.message||"加不進去，請稍後再試", true); }
  CUR_BUSY=false; render();
}
// 按「同步」：把還沒抓過的商品，一個一個送去代抓、寫回來。
// 只跑「被選中那幾個」—— 沒人按就完全不動（老闆指定的做法）。
function curPending(){ return prodList().filter(p=>String(p.fetchStatus||"")!=="ok"); }
async function curSync(){
  if(!canCurate()||CUR_BUSY) return;
  const proxy=shopProxy();
  if(!proxy){ toast("還沒設定抓商品資料的網址（設定 → 平台）",true); return; }
  const list=curPending();
  if(!list.length){ toast("沒有需要抓的"); return; }
  CUR_BUSY=true; render();
  let done=0, bad=0;
  for(const p of list){
    try{
      const r=await fetch(proxy+"?url="+encodeURIComponent(p.officialUrl));
      const d=await r.json();
      if(!d||!d.ok) throw new Error((d&&d.error)||("HTTP "+r.status));
      await route("PUT","/api/products/"+encodeURIComponent(p.id), {
        name:d.name, image:d.image||"", sku:d.sku||"",
        priceMin:d.priceMin, priceMax:d.priceMax, listMin:d.listMin, listMax:d.listMax,
        variants:d.variants||[], fetchStatus:"ok", fetchError:"", fetchedAt:nowIso() });
      done++;
    }catch(e){
      bad++;
      try{ await route("PUT","/api/products/"+encodeURIComponent(p.id),
        {fetchStatus:"failed", fetchError:String(e.message||e).slice(0,120), fetchedAt:nowIso()}); }catch(e2){}
    }
  }
  logA("選品：同步商品資料 "+done+" 個成功、"+bad+" 個失敗", "選品清單");
  toast(bad?("抓回 "+done+" 個，"+bad+" 個抓不到（可以自己填名稱）"):("抓回 "+done+" 個商品"), !!bad);
  CUR_BUSY=false; render();
}
function curRename(id){
  const p=prodById(id); if(!p||!canCurate()) return;
  const n=prompt("商品名稱：", p.name||""); if(n===null) return;
  const name=String(n).trim(); if(!name){ toast("名稱不能空白",true); return; }
  writeAdmin("PUT","/api/products/"+encodeURIComponent(id), {name, fetchStatus:"ok"}, "已改名為「"+name+"」");
}
function curDel(id){
  const p=prodById(id); if(!p||!canCurate()) return;
  if(!confirm("把「"+(p.name||p.officialUrl)+"」從選品清單移除？\n（只是移除這一筆，官網上的商品不會有任何變化）")) return;
  writeAdmin("DELETE","/api/products/"+encodeURIComponent(id), {}, "已移除");
}
// 依月份分組：新的月份排前面。一個商品選過幾個月就會出現在那幾個月裡，
// 但資料庫裡永遠只有一列（picks 是陣列）。
function curByMonth(){
  const m={};
  prodList().forEach(p=>prodPicks(p).forEach(k=>{ (m[k.month]=m[k.month]||[]).push(p); }));
  return Object.keys(m).sort().reverse().map(ym=>({ym, items:m[ym]}));
}
// 現在正在看哪一個月。null ＝ 還沒選過 → 用最新那個月（通常就是這個月）。
// 老闆：「需要用月來整理」—— 月份是上面那排標籤，不是一路往下捲。
let CUR_YM=null, CUR_VIEW="card";
function curYM(){ const g=curByMonth(); if(CUR_YM && g.some(x=>x.ym===CUR_YM)) return CUR_YM;
  return g.length ? g[0].ym : curMonth(); }
function curSetYM(ym){ CUR_YM=String(ym||""); render(); }
function curSetView(v){ CUR_VIEW=(v==="list"?"list":"card"); render(); }
function curMonthItems(){ const g=curByMonth().find(x=>x.ym===curYM()); if(!g) return [];
  // v218 老闆：「有狀態的要排序在上面」。急件照日期近的先；其餘保持原本順序（穩定排序）。
  return g.items.map((p,i)=>({p,i,r:curFlagRank(p)}))
    .sort((a,b)=>(a.r[0]-b.r[0]) || (a.r[1]<b.r[1]?-1:a.r[1]>b.r[1]?1:0) || (a.r[2]-b.r[2]) || (a.i-b.i))
    .map(x=>x.p); }

// 月份標籤。每個月旁邊標幾個品 —— 一眼看得出哪個月在做事。
function curMonthTabs(){
  const g=curByMonth();
  if(!g.length) return "";
  const now=curYM();
  const tab=(ym,n)=>{ const [y,m]=ym.split("-").map(Number); const on=(ym===now);
    return `<button type="button" onclick="curSetYM('${esc(ym)}')" class="curtab${on?' on':''}"
      title="${y} 年 ${m} 月">${m} 月<span>${n}</span></button>`; };
  return `<div class="curseg">${g.slice(0,12).map(x=>tab(x.ym, x.items.length)).join("")}</div>`;
}
// 卡片／列表。挑品的時候看圖，處理一整批的時候看列表。
function curViewToggle(){
  const ic={card:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect></svg>`,
             list:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"></path></svg>`};
  const b=(v,label)=>`<button type="button" onclick="curSetView('${v}')" class="curtab${CUR_VIEW===v?' on':''}">${ic[v]}${label}</button>`;
  return `<div class="curseg">${b("card","卡片")}${b("list","列表")}</div>`;
}
function curPrevHTML(){
  const r=CUR_PREV; if(!r) return "";
  const line=(dot,label,n,tip)=>n?`<div class="row" style="gap:9px;margin-top:7px;flex-wrap:nowrap">
    <span style="width:7px;height:7px;border-radius:999px;background:${dot};flex:none"></span>
    <b style="flex:1;min-width:0">${label}</b><b>${n}</b>
    ${tip?`<span class="muted" style="font-size:12px;flex:none">${esc(tip)}</span>`:""}</div>`:"";
  const badList=r.bad.length?`<div class="muted" style="font-size:12px;margin-top:8px;line-height:1.7;
    border-top:1px solid var(--line);padding-top:8px">${
    r.bad.slice(0,6).map(u=>esc(prettyUrl(u))).join("<br>")}${r.bad.length>6?"<br>…":""}</div>`:"";
  const total=r.add.length+r.dupOther.length;
  return `<div class="card" style="border-color:var(--accent)">
    <b>檢查結果</b>
    ${line("var(--green)","新的",r.add.length,"會建檔")}
    ${line("var(--gold-dk)","以前選過",r.dupOther.length,"補掛到這個月，不會變成兩筆")}
    ${line("var(--faint)","這個月已經有了",r.dupMonth.length,"跳過")}
    ${line("var(--red)","不是商品頁",r.bad.length,"分類頁、活動頁對不回單一商品")}
    ${badList}
    <div class="row" style="gap:8px;margin-top:14px">
      <button class="btn" ${total&&!CUR_BUSY?"":"disabled"} onclick="curConfirm()">
        ${CUR_BUSY?"寫入中…":"確認加入 "+total+" 個"}</button>
      <button class="btn sec" onclick="curCancel()">取消</button>
    </div></div>`;
}
// ── 這個品賣過嗎（v211）────────────────────────────────────────────────
// 老闆指著 meta 報告：「貼過幾次都找的出來，可是你的都沒有。」
//
// 資料是 Shopline 匯出的「貼文銷售」，由 tools/postsale_sync.py 寫進
// meta/settings.postsale。設計師挑品的時候一眼看得到「這個品我們推過幾次、
// 最近一次什麼時候、帶了多少留言」—— 重複推同一個品之前，先知道推過。
//
// ⚠️ psKey 的規則跟 tools/postsale_sync.py 的 prod_key **必須一模一樣**。
//    不一樣的話，同步寫進去的東西畫面上查不到，而畫面只會顯示「沒有資料」，
//    看不出是兩邊的比對規則不同步。tests/postsale.py 逐字盯著這兩份。
//
// ⚠️ 只放寬到分隔符號、空白、括號、大小寫。再往下猜（去掉「寵粉」這種前綴、
//    比相似度）就會把不同材質的兩個商品合成一個 —— 那比查不到更糟。
function psKey(s){
  return String(s==null?"":s)
    .replace(/[｜|·・\-－—_/\\、,，.。\s]+/g,"")
    .replace(/[（）()【】\[\]「」『』]/g,"")
    .toLowerCase();
}
function psData(){ const d=(STATE&&STATE.settings&&STATE.settings.postsale)||null;
  return (d&&Array.isArray(d.items)) ? d : null; }
let PS_INDEX=null, PS_INDEX_SRC=null;
function psOf(name){
  const d=psData(); if(!d) return null;
  const k=psKey(name); if(!k) return null;
  // 索引只建一次 —— 選品頁一次要查幾十個商品，每次線性掃 523 筆是白花的。
  // ⚠️ 快取的鍵要用 items 這個**陣列本身**，不要用 at 那個時間戳：
  //    時間戳一樣、內容換掉的時候（重新整理狀態、測試裡換一份假資料）索引不會重建，
  //    查出來的是上一份的答案 —— 而畫面上看起來完全正常。
  if(PS_INDEX_SRC!==d.items){ PS_INDEX={}; (d.items||[]).forEach(x=>{ if(x&&x.k) PS_INDEX[x.k]=x; }); PS_INDEX_SRC=d.items; }
  return PS_INDEX[k]||null;
}
// 「推過 N 次・最近 X」。沒查到就回空字串 —— 不要寫「推過 0 次」，
// 那是在講一件我們其實不知道的事（很可能只是名字對不上）。
function psLine(p){
  const g=psOf(curTitle(p)); if(!g||!(+g.n)) return "";
  const when=String(g.last||"").slice(0,10);
  return `<div class="muted" style="font-size:12px;margin-top:6px">
    <b style="color:var(--gold-dk)">推過 ${+g.n} 次</b>${when?`　最近 ${esc(when)}`:""}
    ${(+g.c)?`　留言 ${num(+g.c)}`:""}${(+g.a)?`　加購 ${num(+g.a)}`:""}</div>`;
}
// ── 商品的「狀態」（v218，老闆指定）：缺圖文／急件（急件要有日期），有狀態的排最上面 ──
// 這是**人標的**，跟 fetchStatus（抓沒抓到資料）是兩回事。
// ⚠️ 老闆：「這兩種都會並行，不是擇一」—— 所以是兩個獨立的欄位，不是一個下拉：
//    urgentDate（非空就是急件，值就是日期）、noasset（true 就是缺圖文）。
//    第一版做成單選的 flag／flagDate，這裡還讀得懂舊值，寫的時候順手清掉。
// 設計師跟行銷都標得動（選品／排影片任一個權限）—— 缺圖文是設計師發現的，急件是行銷定的。
function curUrgentDate(p){
  if(!p) return "";
  if(p.urgentDate) return String(p.urgentDate);
  return p.flag==="urgent" ? String(p.flagDate||"") : "";
}
function curIsUrgent(p){ return !!(p && (p.urgentDate || p.flag==="urgent")); }
function curIsNoasset(p){ return !!(p && (p.noasset || p.flag==="noasset")); }
function curCanFlag(){ return !VIEW_AS && (hasPerm("curate")||hasPerm("plan")); }
// 排序用的權重：急件（日期近的先、沒填日期的排急件最後）→ 缺圖文 → 其餘照原本順序。
// 同一天的急件，兼缺圖文的排前面（它比較沒著落）。
function curFlagRank(p){
  const u=curIsUrgent(p), n=curIsNoasset(p);
  return [u?0:(n?1:2), u?(curUrgentDate(p)||"9999-99-99"):"", n?0:1];
}
function curFlagPill(p){
  let h="";
  if(curIsUrgent(p)){ const d=curUrgentDate(p).slice(5,10);
    h+=`<span class="pill em" style="font-size:10px">急件${d?" "+esc(d):""}</span>`; }
  if(curIsNoasset(p)) h+=`<span class="pill wa" style="font-size:10px">缺圖文</span>`;
  return h;
}
function curFlagCtl(p){
  if(!curCanFlag()) return "";
  const id=esc(jsEsc(p.id)), u=curIsUrgent(p), n=curIsNoasset(p), d=curUrgentDate(p).slice(5,10);
  // ⚠️ 勾選框一定要掛 .curflag —— 全站的 input 預設是 width:100%＋padding 11px（給文字欄用的），
  //    裸的 checkbox 會被撐成一大塊壓在字上面（2026-09-15 老闆截圖抓到的）。
  return `<label class="curflag" title="缺圖文：還沒有圖或文案"><input type="checkbox" ${n?"checked":""} onchange="curSetNoasset('${id}',this.checked)">缺圖文</label>
    <label class="curflag" title="急件：要填哪一天之前"><input type="checkbox" ${u?"checked":""} onchange="curSetUrgent('${id}',this.checked)">急件</label>${u?`<button class="curflagdate" onclick="curSetUrgent('${id}',true)" title="改日期">${d?esc(d):"填日期"}</button>`:""}`;
}
// 舊版單選欄位有值的話，一起清掉 —— 不然勾掉之後舊值又會把它讀回來
function curFlagPatch(p, patch){ if(p.flag||p.flagDate){ patch.flag=""; patch.flagDate=""; } return patch; }
function curSetNoasset(id, on){
  const p=prodById(id); if(!p) return;
  if(!curCanFlag()){ toast("你沒有標狀態的權限",true); return; }
  const patch=curFlagPatch(p,{ noasset: !!on });
  // 舊值是 urgent 的話清掉 flag 會連急件一起丟 —— 把它搬到新欄位
  if(p.flag==="urgent" && !p.urgentDate) patch.urgentDate=String(p.flagDate||"");
  writeAdmin("PUT","/api/products/"+encodeURIComponent(id), patch, on?"已標「缺圖文」":"已取消「缺圖文」");
}
function curSetUrgent(id, on){
  const p=prodById(id); if(!p) return;
  if(!curCanFlag()){ toast("你沒有標狀態的權限",true); return; }
  let urgentDate="";
  if(on){
    // 急件一定要有日期 —— 沒有日期的急件等於「都很急」，那就沒有急件了
    const d=prompt("急件要在哪一天之前？（YYYY-MM-DD）", curUrgentDate(p)||today);
    if(d===null){ render(); return; }
    urgentDate=String(d).trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(urgentDate) || isNaN(new Date(urgentDate+"T00:00:00"))){ toast("日期要像 2026-09-30 這樣",true); render(); return; }
  }
  const patch=curFlagPatch(p,{ urgentDate });
  if(p.flag==="noasset" && !p.noasset) patch.noasset=true;
  writeAdmin("PUT","/api/products/"+encodeURIComponent(id), patch, on?"已標「急件 "+urgentDate.slice(5)+"」":"已取消「急件」");
}
// 商品的四種狀態，兩個模式共用同一份判斷
function curState(p){
  const st=String(p.fetchStatus||"");
  if(st==="ok")     return {k:"ok",   pill:"ok", label:"已抓好"};
  if(st==="failed") return {k:"bad",  pill:"em", label:"抓不到"};
  return                   {k:"wait", pill:"wa", label:"還沒抓"};
}
function curTitle(p){
  // 還沒抓到名稱時用網址最後那一段：Shopline 的網址本來就是商品名，
  // 印整串 https://… 又長又看不懂
  return p.name || prodPageName(p.officialUrl) || prettyUrl(p.officialUrl);
}
// part：不給就是全部（列表一列放得下）；"flags"／"btns" 是卡片用的 —— 卡片一格只有四分之一寬，
// 狀態勾選框跟按鍵擠同一列會把「看官網」壓成直排（2026-09-15 老闆截圖），所以分兩列。
function curActs(p, part){
  const s=curState(p);
  // v218 老闆：「這裡改名字不需要」—— 名稱是官網抓回來的，只有抓不到的才給「自己填名稱」。
  const rename=(canCurate()&&s.k==="bad")?`<button class="btn sec sm" onclick="curRename('${esc(jsEsc(p.id))}')">自己填名稱</button>`:"";
  const del=canCurate()?`<button class="btn sm danger" onclick="curDel('${esc(jsEsc(p.id))}')">移除</button>`:"";
  // 往下一步的入口（v219 老闆：「我現在用管理員的也看不到」）——
  // 開新片／排二創本來只藏在「點商品名」開出來的視窗裡，卡片上沒有一顆鍵說要去哪。
  // 有「排影片」權限的人在每個品上都看得到一顆「排片」，按了就是那個視窗。
  const plan=canPlanVideo()?`<button class="btn sm" onclick="curOpen('${esc(jsEsc(p.id))}')" title="看成效、開新片或排二創">排片</button>`:"";
  if(part==="flags") return curFlagCtl(p);
  if(part==="btns")  return `${plan}${rename}${del}`;
  return `${curFlagCtl(p)}${plan}${rename}${del}`;
}
// ── 點商品：看它的成效，然後排二創／開新片（v211）────────────────────
// 老闆的流程：設計師挑品 → **行銷排檔期** → 二創或新片 → FB 投廣 → ROAS。
// 「排影片」這個權限（PERMS.plan）之前勾得起來但不做事，就是缺這一段。
//
// 這個視窗要回答行銷三件事，然後讓他當場動手：
//   ① 這個品我們推過幾次（Shopline 貼文銷售）
//   ② 哪幾支影片賣過它、成效如何
//   ③ 要拿哪一支去二創，還是開一支新片
function canPlanVideo(){ return !VIEW_AS && hasPerm("plan"); }
// 賣過這個品的影片。用**官網連結**認，不是用名字 ——
// 同一個商品在不同影片上被寫成不同名字（v205 量過），名字認不得，連結認得出來。
function curVidsFor(p){
  const want=shopUrlNorm(p&&p.officialUrl); if(!want) return [];
  const out=[];
  allLibVideos().forEach(v=>{ if(v.deleted) return;
    let hit = shopUrlNorm(v.productUrl)===want;
    if(!hit) (v.products||[]).forEach(x=>{ if(x&&shopUrlNorm(x.link)===want) hit=true; });
    if(hit) out.push(v);
  });
  return out.sort((a,b)=>vidViews(b)-vidViews(a));
}
function curOpen(id){
  const p=(STATE.products||[]).find(x=>x&&x.id===id); if(!p){ toast("找不到這個商品",true); return; }
  const g=psOf(curTitle(p)), vids=curVidsFor(p), plan=canPlanVideo();
  const s=curState(p), sale=prodSaleText(p), lst=prodListText(p);
  const rows=vids.map(v=>`<tr>
    <td data-label="影片"><a href="javascript:void(0)" onclick="closeModal();${jsEsc(vidOpenFn(v))}">${esc(vidTitle(v))}</a></td>
    <td data-label="剪輯">${esc(v.editor||v.claimedBy||"")||'<span class="muted">—</span>'}</td>
    <td data-label="觀看" class="pr-v">${vidViews(v)?`<b>${num(vidViews(v))}</b>`:'<span class="muted">—</span>'}</td>
    ${plan?`<td data-label="">${isVersion(v)?'<span class="muted" style="font-size:11px">版本片</span>'
      :`<button class="btn sm" style="white-space:nowrap" onclick="closeModal();openRmkPlan('${esc(jsEsc(v.id))}')">排二創</button>`}</td>`:""}
  </tr>`).join("");
  showModal(curTitle(p), `
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:baseline">
      ${sale?`<b class="curprice" style="font-size:17px">${esc(sale)}</b>`:""}
      ${lst?`<span class="muted curlist">${esc(lst)}</span>`:""}
      <span class="pill ${s.pill}">${s.label}</span>
    </div>
    <div style="margin-top:6px;word-break:break-all">
      <a href="${esc(p.officialUrl)}" target="_blank" rel="noopener noreferrer">${esc(prettyUrl(p.officialUrl))} ↗</a></div>
    ${/* ⚠️ 查不到就整段不顯示，不要寫「推過 0 次」—— 那是在講一件我們不知道的事。 */''}
    ${(g&&+g.n)?`<div class="card" style="background:var(--panel2);margin-top:10px">
      <b style="color:var(--gold-dk)">Shopline 上推過 ${+g.n} 次</b>
      <div class="muted" style="font-size:12.5px;margin-top:4px">
        ${g.first?esc(String(g.first).slice(0,10))+" ～ ":""}${esc(String(g.last||"").slice(0,10))}
        ${(+g.c)?`　·　留言 ${num(+g.c)}`:""}${(+g.a)?`　·　留言加購 ${num(+g.a)}`:""}</div></div>`
      :`<div class="muted" style="font-size:12.5px;margin-top:10px">Shopline 的貼文銷售裡查不到這個品 —— 可能還沒推過，也可能是名字寫法對不上。</div>`}
    <div class="muted" style="font-size:13px;margin:12px 0 6px">
      <b>${vids.length}</b> 支影片賣過它${vids.length?`，觀看合計 <b>${num(vids.reduce((a,v)=>a+vidViews(v),0))}</b>（觸及，不是銷售）`:""}${
      (()=>{ const sp=vids.reduce((a,v)=>a+vidAdSpend(v).spend,0); return sp?`　·　廣告花費 <b>NT$${num(Math.round(sp))}</b>`:""; })()}</div>
    ${vids.length?`<div class="${vids.length>8?'vidscroll':''}">
      <table class="responsive perfrank"><thead><tr><th>影片</th><th>剪輯</th><th>觀看</th>${plan?"<th></th>":""}</tr></thead>
      <tbody>${rows}</tbody></table></div>`
      :`<div class="muted" style="font-size:12.5px">還沒有影片賣過這個品。${plan?"下面開一支新的。":""}</div>`}
    ${plan?`<div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
      <button class="btn" onclick="closeModal();curNewVideo('${esc(jsEsc(p.id))}')">開新片</button>
      <span class="muted" style="font-size:12px;flex:1;min-width:160px">拿上面某一支去二創，或開一支新的 —— 商品名與官網連結會自動帶進去。</span>
      </div>`:""}`);
}
// 從選品清單開一支新片：把商品名與官網連結先填好，行銷不用再複製貼上。
function curNewVideo(id){
  const p=(STATE.products||[]).find(x=>x&&x.id===id); if(!p){ toast("找不到這個商品",true); return; }
  if(!canPlanVideo()){ toast("你沒有「排影片」的權限",true); return; }
  // v220 飛輪：商品是急件的話，這支片直接就是急件、上片日預設那一天 —— 行銷不用再填第二次。
  newSimpleVideo([{name:curTitle(p), link:p.officialUrl, salePrice:(+p.priceMin||0)||null}],
    { urgent:curIsUrgent(p), date:curUrgentDate(p) });
}
// ── 卡片模式：挑品的時候看圖 ──
function curCardHTML(p){
  const s=curState(p), sale=prodSaleText(p), lst=prodListText(p), n=(p.variants||[]).length;
  const months=prodPickMonths(p).length;
  // 圖掛掉（官網換網址、商品下架）就讓它消失，露出底下那塊帶狀態色的底。
  // 破圖圖示比「沒有圖」更糟 —— 看起來像系統壞了。
  const cover = p.image
    ? `<div class="curimg cur-${s.k}"><img src="${esc(p.image)}" alt="" class="curimg"
         onerror="this.style.display='none'"></div>`
    : `<div class="curimg cur-${s.k}"></div>`;
  return `<div class="card curcard cur-b-${s.k}">
    <div class="curimgwrap">${cover}
      ${s.k!=="ok"?`<span class="pill ${s.pill}" style="position:absolute;top:10px;left:10px">${s.label}</span>`:""}
      ${s.k==="ok"&&n>1?`<span class="pill curchip" style="position:absolute;top:10px;left:10px">${n} 款</span>`:""}
      ${months>1?`<span class="pill curchip" style="position:absolute;top:10px;right:10px;color:var(--gold-dk)">選過 ${months} 個月</span>`:""}
    </div>
    <div style="padding:13px 14px 15px">
      <div class="curname">${curFlagPill(p)}${curFlagPill(p)?" ":""}<a href="javascript:void(0)" onclick="curOpen('${esc(jsEsc(p.id))}')">${esc(curTitle(p))}</a></div>
      ${psLine(p)}
      ${sale?`<div style="margin-top:7px"><b class="curprice">${esc(sale)}</b></div>
              ${lst?`<div class="muted curlist">${esc(lst)}</div>`:`<div class="curgap"></div>`}`
            :`<div class="muted" style="font-size:12px;margin-top:7px">${
                s.k==="bad"?esc(p.fetchError||"抓不到商品資料"):"按上面的「同步」把資料抓回來"}</div>`}
      ${curCanFlag()?`<div class="row" style="gap:10px;margin-top:10px">${curActs(p,"flags")}</div>`:""}
      <div class="row" style="gap:6px;margin-top:10px;flex-wrap:nowrap">
        <a href="${esc(p.officialUrl)}" target="_blank" rel="noopener" style="font-size:12px;flex:1;white-space:nowrap">看官網</a>
        ${curActs(p,"btns")}
      </div>
    </div>
  </div>`;
}
// ── 列表模式：處理一整批的時候，欄位對齊掃得快 ──
function curRowHTML(p){
  const s=curState(p), sale=prodSaleText(p), lst=prodListText(p), n=(p.variants||[]).length;
  const months=prodPickMonths(p).length;
  const th = p.image
    ? `<div class="curth cur-${s.k}"><img src="${esc(p.image)}" alt="" class="curth"
         onerror="this.style.display='none'"></div>`
    : `<div class="curth cur-${s.k}"></div>`;
  return `<div class="currow cur-r-${s.k}">
    ${th}
    <div style="min-width:0">
      <div class="curname" style="min-height:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${curFlagPill(p)}${curFlagPill(p)?" ":""}<a href="javascript:void(0)" onclick="curOpen('${esc(jsEsc(p.id))}')">${esc(curTitle(p))}</a></div>
      <div style="font-size:12px">
        <a href="${esc(p.officialUrl)}" target="_blank" rel="noopener">看官網</a>
        ${s.k==="ok"&&n>1?`<span class="muted">　${n} 款</span>`:""}
        ${months>1?`<span style="color:var(--gold-dk)">　選過 ${months} 個月</span>`:""}
        ${(()=>{ const g=psOf(curTitle(p)); return (g&&+g.n)
          ? `<span style="color:var(--gold-dk)" title="${esc("最近 "+String(g.last||"").slice(0,10)+"・留言 "+num(+g.c||0))}">　推過 ${+g.n} 次</span>` : ""; })()}
        ${s.k==="bad"?`<span style="color:var(--red)">　${esc(p.fetchError||"")}</span>`:""}
      </div>
    </div>
    <div>${sale?`<b class="curprice" style="font-size:14.5px">${esc(sale)}</b>
      ${lst?`<div class="muted curlist">${esc(lst)}</div>`:""}`:`<span class="muted">—</span>`}</div>
    <div><span class="pill ${s.pill}">${s.label}</span></div>
    <div class="row" style="gap:6px;justify-content:flex-end;flex-wrap:nowrap">${curActs(p)}</div>
  </div>`;
}
// ── 飛輪 v220：選品頁上面那一條「急件／缺圖文」＋ 看板的「急件還沒排片」 ──
// 老闆：「這一頁要怎連到後面的步驟」。急件、缺圖文標了之後不能只是排序，
// 要變成有人的工作：急件 → 行銷排片；缺圖文 → 設計師補。
let CUR_FILTER=null;   // null＝全部、"urgent"＝只看急件、"noasset"＝只看缺圖文
function curSetFilter(k){ CUR_FILTER=(CUR_FILTER===k)?null:k; render(); }
function curFilterFn(){ return CUR_FILTER==="urgent"?curIsUrgent : CUR_FILTER==="noasset"?curIsNoasset : null; }
// 急件、但一支片都還沒開（新片或二創都算開了）
function curUnplanned(p){ return curIsUrgent(p) && !curVidsFor(p).length; }
function curFlagStrip(items){
  const urg=items.filter(curIsUrgent), noa=items.filter(curIsNoasset);
  if(!urg.length && !noa.length) return "";
  const unpl=urg.filter(curUnplanned).length;
  return `<div class="row" style="gap:8px;margin:-8px 0 14px;flex-wrap:wrap">
    ${urg.length?`<button class="btn sm ${CUR_FILTER==="urgent"?"":"sec"}" onclick="curSetFilter('urgent')">急件 ${urg.length}${unpl?`・${unpl} 個還沒排片`:""}</button>`:""}
    ${noa.length?`<button class="btn sm ${CUR_FILTER==="noasset"?"":"sec"}" onclick="curSetFilter('noasset')">缺圖文 ${noa.length}</button>`:""}
    ${CUR_FILTER?`<span class="muted" style="font-size:12px">只看${CUR_FILTER==="urgent"?"急件":"缺圖文"}，再按一次回到全部</span>`:""}</div>`;
}
// 所有月份裡「急件但還沒排片」的品，日期早的先、沒日期的最後
function curUrgentList(){
  const k=(p)=>curUrgentDate(p)||"9999-99-99";
  return prodList().filter(curUnplanned).sort((a,b)=>k(a)<k(b)?-1:k(a)>k(b)?1:0);
}
// 看板那張卡：只給看得到選品、又排得了片的人（其他人看到也做不了什麼）
function curUrgentCard(){
  if(!hasPerm("curate")||!hasPerm("plan")) return "";
  const list=curUrgentList(); if(!list.length) return "";
  const late=list.filter(p=>{ const d=curUrgentDate(p); return d && d<today; }).length;
  return `<div class="card" style="padding:12px;border-left:4px solid var(--red)">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
      <b style="font-size:16px">🔥 急件還沒排片</b>
      <span class="row" style="gap:6px;flex-wrap:wrap"><span class="pill em">${list.length} 個品</span>${late?`<span class="pill em">${late} 個已過日期</span>`:""}</span></div>
    <div class="muted" style="font-size:13px;margin-top:8px;line-height:1.8">
      設計師標了急件，但一支片都還沒開。按「排片」開新片或拿舊片二創 —— 商品名、連結、急件、日期都會自動帶進去。</div>
    <div style="margin-top:8px">${list.slice(0,30).map(p=>{ const d=curUrgentDate(p);
      return `<div style="padding:5px 2px;border-bottom:1px solid var(--line);font-size:13px;display:flex;gap:8px;align-items:center">
        <span class="muted" style="flex:none${d&&d<today?";color:var(--red);font-weight:700":""}">${esc(d?d.slice(5):"沒日期")}</span>
        <a href="javascript:void(0)" onclick="curOpen('${esc(jsEsc(p.id))}')" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(curTitle(p))}</a>
        <button class="btn sm" style="flex:none" onclick="curOpen('${esc(jsEsc(p.id))}')">排片</button></div>`; }).join("")}
      ${list.length>30?`<div class="muted" style="font-size:12px;padding:6px 2px">…還有 ${list.length-30} 個</div>`:""}</div></div>`;
}
// ── 飛輪 v220：成效回到選品 —— 「以前選過、成效好、這個月還沒選」 ──
// 老闆的飛輪最後一步是「成效回來 → 下個月再選」。以前這一步靠人記得；現在把它擺在選品頁最上面。
function curRepickList(){
  const ym=curMonth();
  return prodList()
    .filter(p=>Array.isArray(p.picks)&&p.picks.length&&!p.picks.some(k=>k&&k.month===ym))
    .map(p=>({ p, views:curVidsFor(p).reduce((a,v)=>a+vidViews(v),0), n:+((psOf(curTitle(p))||{}).n||0),
               last:p.picks.map(k=>String((k&&k.month)||"")).sort().pop()||"" }))
    .filter(x=>x.views>0||x.n>0)
    .sort((a,b)=>(b.views-a.views)||(b.n-a.n)||(b.last<a.last?-1:b.last>a.last?1:0))
    .slice(0,5);
}
function curRepickCard(){
  if(!canCurate()||curYM()!==curMonth()) return "";
  const l=curRepickList(); if(!l.length) return "";
  return `<div class="card" style="border-left:4px solid var(--gold-dk)">
    <b>📈 以前選過、成效好、這個月還沒選</b>
    <div class="muted" style="font-size:12.5px;margin-top:2px">影片觀看加起來最多的前 ${l.length} 個。要再推的話按一下就加進這個月。</div>
    <div style="margin-top:8px">${l.map(x=>`<div style="padding:5px 2px;border-bottom:1px solid var(--line);font-size:13px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <a href="javascript:void(0)" onclick="curOpen('${esc(jsEsc(x.p.id))}')" style="flex:1;min-width:160px">${esc(curTitle(x.p))}</a>
        <span class="muted" style="font-size:12px;flex:none">${x.views?`觀看 ${num(x.views)}`:""}${x.n?`　推過 ${x.n} 次`:""}　上次 ${esc(x.last.replace("-","/"))}</span>
        <button class="btn sm sec" style="flex:none" onclick="curRepick('${esc(jsEsc(x.p.id))}')">再選這個月</button></div>`).join("")}</div></div>`;
}
function curRepick(id){
  const p=prodById(id); if(!p){ toast("找不到這個商品",true); return; }
  if(!canCurate()){ toast("你沒有「選品」的權限",true); return; }
  const ym=curMonth();
  if((p.picks||[]).some(k=>k&&k.month===ym)){ toast("這個月已經選過了"); return; }
  const picks=(Array.isArray(p.picks)?p.picks:[]).concat([{month:ym, by:currentUser(), at:nowIso(), note:"從「成效好、這個月還沒選」再選"}]);
  writeAdmin("PUT","/api/products/"+encodeURIComponent(id), {picks}, "已加進這個月的選品");
}
function viewCurate(){
  if(!hasPerm("curate")) return `<h2>選品</h2>
    <div class="card muted">這一頁要有「選品」權限才看得到。</div>`;
  const all=curMonthItems(), pend=curPending().length, list=(CUR_VIEW==="list");
  const ff=curFilterFn(), items=ff?all.filter(ff):all;
  const [yy,mm]=curYM().split("-").map(Number);

  const head=`<div class="row" style="gap:14px;margin-bottom:18px">
    <h2 style="margin:0">選品</h2>${curMonthTabs()}
    <span style="flex:1"></span>${curViewToggle()}</div>${curFlagStrip(all)}`;

  // 列表模式下「貼網址」收成一條，按「展開」才長出來 —— 處理一整批的時候
  // 不需要一直看到那個大框
  const pasteBox=`<textarea id="cur_paste" rows="4" style="margin-top:8px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;line-height:1.9"
      placeholder="https://www.tzgrotw.tw/products/…&#10;https://www.tzgrotw.tw/products/…"></textarea>
    <div class="row" style="justify-content:space-between;margin-top:10px">
      <span class="muted" style="font-size:12px">只收單一商品頁 · 重複的會自動合併</span>
      <button class="btn" onclick="curCheck()">檢查這些網址</button></div>`;
  const paste=!canCurate() ? ""
    : list ? `<details class="card curfold"><summary><b>加商品</b>
        <span class="muted" style="font-size:12.5px">一行一個網址，貼幾條都可以</span></summary>
        ${pasteBox}</details>${curPrevHTML()}`
           : `<div class="card"><b>加商品</b>
        <div class="muted" style="font-size:12.5px;margin-top:2px">從官網複製商品網址，一行一個，貼幾條都可以。</div>
        ${pasteBox}</div>${curPrevHTML()}`;

  const syncCard=(canCurate()&&pend)?`<div class="card cursync">
    <div style="flex:1;min-width:0">
      <b>${pend} 個商品還沒抓資料</b>
      <div class="muted" style="font-size:12.5px">
        ${shopProxy()?"按一下去官網把名稱、照片、價格抓回來。只跑這幾個。"
                     :"還沒設定抓商品資料的網址（設定 → 平台）。在那之前可以自己填名稱。"}</div>
    </div>
    <button class="btn" style="flex:none" ${(!shopProxy()||CUR_BUSY)?"disabled":""} onclick="curSync()">
      ${CUR_BUSY?"抓取中…":"同步"}</button></div>`:"";

  let body;
  if(!items.length && all.length){
    body=`<div class="card muted">${mm} 月沒有${CUR_FILTER==="urgent"?"急件":"缺圖文"}的品。</div>`;
  }else if(!items.length){
    body=`<div class="card muted">${yy} 年 ${mm} 月還沒有選品。${canCurate()?"貼幾個商品網址上去就有了。":""}</div>`;
  }else if(list){
    body=`<div class="card" style="padding:0;overflow:hidden">
      <div class="currow curhead"><span></span><span>商品</span><span>售價 ／ 原價</span><span>狀態</span><span></span></div>
      ${items.map(curRowHTML).join("")}</div>
      <div class="muted" style="font-size:12.5px;margin-top:10px">${mm} 月共 ${items.length} 個商品${
        pend?`　·　${pend} 個還沒抓資料`:""}</div>`;
  }else{
    body=`<div class="curgrid">${items.map(curCardHTML).join("")}</div>`;
  }
  return `${head}${curRepickCard()}${paste}${syncCard}${body}${psFootNote()}`;
}
// 「推過幾次」這份資料有多新。
//
// ⚠️ 這一行是必要的，不是裝飾。那份「貼文銷售」CSV **不是自動產生的** ——
//    是人從 Shopline 匯出的。沒有這一行，資料停在三個月前也看不出來，
//    設計師會拿著舊數字判斷「這個品沒推過」。默默變舊的資料比沒有資料更糟。
function psFootNote(){
  const d=psData();
  if(!d) return `<div class="muted" style="font-size:12px;margin-top:14px">
    還沒接上「這個品推過幾次」的資料（Shopline 貼文銷售）。</div>`;
  const day=String(d.dataAt||"").slice(0,10);
  const age=day?Math.floor((new Date(today+"T00:00:00")-new Date(day+"T00:00:00"))/864e5):null;
  const old=(age==null)||age>45;
  return `<div class="muted" style="font-size:12px;margin-top:14px${old?";color:#C0392B":""}">
    「推過幾次」來自 Shopline 貼文銷售，<b>資料到 ${esc(day||"不明")}</b>${
    age!=null?`（${age<=0?"今天":age+" 天前"}）`:""}・${num((d.items||[]).length)} 個商品。${
    old?"<b>這份資料舊了</b> —— 要重新從 Shopline 匯出一次。":""}</div>`;
}

function viewAssets(){
  if(!canFindAssets()) return `<h2>Google Drive 影片搜尋</h2><p class="muted">你沒有這一頁的權限。</p>`;
  const m=(ASSET_IDX&&ASSET_IDX.meta)||{};
  const head=`<h2>Google Drive 影片搜尋</h2>
    <div class="muted" style="font-size:12px;margin:-6px 0 12px">
      這一頁只讀索引、只帶你去 Drive —— <b>不會動到 Google Drive 上的任何東西</b>。</div>`;
  if(ASSET_STATE==="loading") return head+`<div class="card" style="padding:16px">索引載入中…（第一次會比較久，之後就留在這個分頁裡）</div>`;
  if(ASSET_STATE==="error") return head+`<div class="card" style="padding:16px;border-color:var(--red)">
      <b style="color:var(--red)">索引讀不起來</b>
      <div class="muted" style="font-size:13px;margin-top:6px">${esc(ASSET_ERR)}</div>
      <div class="muted" style="font-size:13px;margin-top:6px">
        最常見的原因是上次重建到一半被中斷。${canRebuildAssets()?"重新上傳一次 CSV 就會整份蓋掉。":"請管理員重新匯入一次。"}</div>
      <div class="row" style="gap:8px;margin-top:10px">
        <button class="btn sec sm" onclick="assetLoad(true)">再試一次</button>
        ${canRebuildAssets()?`<button class="btn sm" onclick="assetPickCSV()">重新匯入 CSV</button>`:""}</div>
      ${assetImportUI()}</div>`;
  if(ASSET_STATE==="empty"||!ASSET_IDX) return head+`<div class="card" style="padding:16px">
      <b>還沒有索引</b>
      <div class="muted" style="font-size:13px;margin-top:6px;line-height:1.8">
        ${canRebuildAssets()
          ? "把 Google Drive 匯出的檔案清單 CSV 傳上來，我就把它整理成搜尋索引。"
          : "請管理員先匯入一次 Google Drive 的檔案清單。"}</div>
      ${canRebuildAssets()?`<div class="row" style="gap:8px;margin-top:10px"><button class="btn sm" onclick="assetPickCSV()">選 CSV 檔</button></div>`:""}
      ${assetImportUI()}</div>`;
  const nf=(ASSET_IDX.folders||[]).length, nx=(ASSET_IDX.files||[]).length;
  return head
    + `<div class="card" style="padding:12px">
        <label style="font-weight:700">找什麼</label>
        <input id="as_q" value="${esc(ASSET_Q)}" placeholder="短文案、商品名、片名、日期…（例如：祖母綠 平替）"
          oninput="setAssetQ(this.value)" style="margin-top:6px">
        <div class="muted" style="font-size:12px;margin-top:6px">
          索引裡有 <b>${nf}</b> 個資料夾、<b>${nx}</b> 個檔案${m.built?`・${esc(String(m.built).slice(0,16).replace("T"," "))} 更新`:""}
          ${m.rows?`・來源 ${esc(String(m.source||"CSV"))}（${m.rows} 筆）`:""}
          ${canRebuildAssets()?` ・<a href="javascript:void(0)" onclick="assetPickCSV()">重新匯入</a>`:""}
        </div>
        ${assetImportUI()}
      </div>
      <div id="as_res" style="margin-top:12px">${assetResultsHTML()}</div>`;
}
// 檔案選擇器＋進度。只有管理員畫得出來 —— 但真正的擋門在 assetImport()。
function assetImportUI(){
  if(!canRebuildAssets()) return "";
  return `<input type="file" id="as_csv" accept=".csv,text/csv" style="display:none" onchange="assetImport(this)">
    ${ASSET_BUSY?`<div id="as_busy" class="muted" style="font-size:12px;margin-top:8px">${esc(ASSET_BUSY)}</div>`:""}`;
}

// ===================================================================
// 設定（管理員）
// ===================================================================
// 設定：海外（英/泰）TikTok 帳號與每帳號每日目標
function setIntlCard(s){
  const intlAcctStr=(Array.isArray(s.intlAccounts)?s.intlAccounts:[]).map(a=>a.locale+"="+a.name).join("\n");
  const intlTargetVal=(s.intlDailyTarget!=null&&s.intlDailyTarget!=="")?s.intlDailyTarget:2;
  return `<div class="card"><b>海外設定</b>
    <label style="margin-top:8px">海外 TikTok 帳號（一行一個，格式 <code>語言=帳號名</code>，語言用 en／th；馬來西亞已移到台灣區的「馬來設定」）</label>
    <textarea id="set_intlacct" style="min-height:96px" placeholder="en=TikTok US（@zana_us）&#10;th=TikTok TH（@zana_th）">${esc(intlAcctStr)}</textarea>
    <label style="margin-top:12px">海外每日目標（每個帳號每天幾支）</label>
    <div class="row" style="gap:8px"><input type="number" min="0" id="set_intltarget" value="${intlTargetVal}" style="max-width:120px;text-align:center">
      <span class="muted">支／帳號／天 —— 海外月歷以此判斷「已排滿／缺幾支」。</span></div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>`;
}
// 匯率／加乘讀取：讀不出合法數字時，**原封不動保留原本存著的那個數字**。
//
// 以前是 parseFloat(val(...)) → 空白或全形字就是 NaN → (rate>0?rate:1) → 悄悄存成 1。
// 後果是海外平台的售價把台幣數字掛上美金符號（10000 元變成 $10,000）—— 看起來很正常的錯，
// 沒有人會發現。改成 1 是最糟的選擇：它既不是使用者的意思，也不是原本的值。
//
// 為什麼不是直接擋下整份設定？因為匯率跟班表、密碼、標籤是同一顆「確認送出設定」，
// 為了一格匯率把管理員剛改好的班表一起退回去，比留著舊匯率更討厭。
// 所以：舊值照留、其他設定照存，然後用紅字明確告訴他哪一格沒吃進去。
const RATE_ROW_LABEL={en:"英文", th:"泰文", ms:"馬來", shopee:"蝦皮"};
function readRates(prev){
  const old=prev||{}; const rates={}; const bad=[];
  ["en","th","ms","shopee"].forEach(loc=>{
    const o=old[loc]||{};
    const keep={rate:(+o.rate>0?+o.rate:1), mult:(+o.mult>0?+o.mult:1)};
    const got={};
    ["rate","mult"].forEach(kind=>{
      if(loc==="shopee" && kind==="rate"){ got.rate=1; return; }   // 蝦皮＝台幣，畫面上沒有匯率欄
      const el=document.getElementById("set_"+kind+"_"+loc);
      if(!el){ got[kind]=keep[kind]; return; }                     // 這一格沒渲染出來就不管它，也不用警告
      const raw=String(el.value==null?"":el.value).trim();
      const n=Number(raw);   // 用 Number 不用 parseFloat："1.2abc" 要被擋掉，不能只取前面那段
      if(raw==="" || !isFinite(n) || n<=0){ got[kind]=keep[kind]; bad.push(RATE_ROW_LABEL[loc]+(kind==="rate"?"匯率":"加乘")); }
      else got[kind]=n;
    });
    rates[loc]={code:DEFAULT_CURRENCY[loc], rate:got.rate, mult:got.mult};
  });
  return {rates, bad,
    warn: bad.length ? ("「"+bad.join("」「")+"」沒有填成大於 0 的數字，那幾格維持原本的設定沒有變動") : ""};
}
// 設定：四平台商品價格換算（匯率＋售價加乘倍數）
function setRatesCard(s){
  const rateRow=(loc,label)=>{ const r=(s.exchangeRates&&s.exchangeRates[loc])||{}; const code=r.code||DEFAULT_CURRENCY[loc];
    const rate=(r.rate!=null&&r.rate!=="")?r.rate:1; const mult=(r.mult!=null&&r.mult!=="")?r.mult:1;
    return `<div><label>${label}（${code}）</label>
      <div class="row" style="gap:6px;flex-wrap:nowrap">
        ${loc==="shopee"?'<span class="muted" style="font-size:12px;flex:1">台幣，不換匯</span>':`<input type="number" min="0" step="0.001" id="set_rate_${loc}" value="${esc(rate)}" placeholder="1 台幣＝? ${code}" title="匯率：1 台幣可換多少 ${code}" style="flex:1">`}
        <span class="muted" style="flex:none">×</span>
        <input type="number" min="0" step="0.01" id="set_mult_${loc}" value="${esc(mult)}" placeholder="加乘" title="加乘倍數：該平台售價＝原價×匯率×加乘" style="flex:1">
      </div></div>`; };
  return `<div class="card"><b>商品價格換算（四個平台）</b>
    <div class="muted" style="font-size:12px;margin-top:4px">源片的商品原價／售價（寵粉價）只在台灣影片編輯畫面輸入；各平台編輯畫面依「匯率 × 加乘」即時換算顯示，唯讀不能改。加乘＝該平台的售價倍數（例 1.2＝加價 2 成），1＝不加乘；蝦皮是台幣、只有加乘。</div>
    <div class="grid cols2" style="margin-top:10px">
      ${rateRow("en","英文 匯率×加乘")}
      ${rateRow("th","泰文 匯率×加乘")}
      ${rateRow("ms","馬來 匯率×加乘")}
      ${rateRow("shopee","蝦皮 加乘")}
    </div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>`;
}
// 設定：蝦皮／馬來西亞帳號與每帳號每日目標
function setChannelCards(s){
  const shopeeAccountStr=(Array.isArray(s.shopeeAccounts)?s.shopeeAccounts:[]).join("\n");
  const shopeeTargetVal=(s.shopeeDailyTarget!=null&&s.shopeeDailyTarget!=="")?s.shopeeDailyTarget:2;
  const msAccountStr=(Array.isArray(s.msAccounts)?s.msAccounts:[]).join("\n");
  const msTargetVal=(s.msDailyTarget!=null&&s.msDailyTarget!=="")?s.msDailyTarget:2;
  const sunnyAccountStr=(Array.isArray(s.sunnyAccounts)?s.sunnyAccounts:[]).join("\n");
  const sunnyTargetVal=(s.sunnyDailyTarget!=null&&s.sunnyDailyTarget!=="")?s.sunnyDailyTarget:2;
  return `<div class="card"><b>蝦皮設定</b>
    <div class="muted" style="font-size:12px;margin-top:4px">國內二創：挑已上傳的中文舊片，換個平台重新剪一次上傳蝦皮（同語言、不用翻譯），掛在「剪輯」角色下，任何國內剪輯登入都看得到。</div>
    <label style="margin-top:8px">蝦皮帳號（一行一個）</label>
    <textarea id="set_shpacct" style="min-height:88px" placeholder="蝦皮官方旗艦店&#10;蝦皮XX店">${esc(shopeeAccountStr)}</textarea>
    <label style="margin-top:12px">蝦皮每日目標（每個帳號每天幾支）</label>
    <div class="row" style="gap:8px"><input type="number" min="0" id="set_shptarget" value="${shopeeTargetVal}" style="max-width:120px;text-align:center">
      <span class="muted">支／帳號／天 —— 蝦皮排程以此判斷「已排滿／缺幾支」。</span></div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>
  <div class="card"><b>馬來設定</b>
    <div class="muted" style="font-size:12px;margin-top:4px">馬來西亞已移到台灣區（比照蝦皮）：由國內剪輯在「影片馬來二創區」挑片、翻成馬來文重剪上傳；價格依「商品價格換算」的馬來 匯率×加乘換算成 MYR 顯示。</div>
    <label style="margin-top:8px">馬來帳號（一行一個）</label>
    <textarea id="set_msacct" style="min-height:88px" placeholder="tiktok-Malaysia（@zana_my）">${esc(msAccountStr)}</textarea>
    <label style="margin-top:12px">馬來每日目標（每個帳號每天幾支）</label>
    <div class="row" style="gap:8px"><input type="number" min="0" id="set_mstarget" value="${msTargetVal}" style="max-width:120px;text-align:center">
      <span class="muted">支／帳號／天 —— 馬來排程以此判斷「已排滿／缺幾支」。</span></div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>
  <div class="card"><b>Boss Sunny 設定</b>
    <div class="muted" style="font-size:12px;margin-top:4px">Boss Sunny 本來是一家獨立公司，但它需要的只是自己的一份上片行事曆 —— 所以改成跟蝦皮、馬來同一套：挑片重剪、上傳到自己的帳號、有自己的月排程。影片庫與編號跟主帳號共用。</div>
    <label style="margin-top:8px">Boss Sunny 帳號（一行一個）</label>
    <textarea id="set_bsyacct" style="min-height:88px" placeholder="Boss Sunny（@bosssunny）">${esc(sunnyAccountStr)}</textarea>
    <label style="margin-top:12px">Boss Sunny 每日目標（每個帳號每天幾支）</label>
    <div class="row" style="gap:8px"><input type="number" min="0" id="set_bsytarget" value="${sunnyTargetVal}" style="max-width:120px;text-align:center">
      <span class="muted">支／帳號／天 —— Boss Sunny 排程以此判斷「已排滿／缺幾支」。</span></div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>`;
}
// 設定：成員名單（角色、改名、重設密碼、刪除）
function setMembersCard(members, memberRows){
  return `<div class="card"><b>成員（${members.length}）</b>
    <div class="muted" style="font-size:12px;margin-top:4px">權限：<b>管理員</b>＝最高(改設定、成員、回收桶、紀錄)；<b>經理人</b>＝可指派工作/影片、看排程與影片庫；<b>剪輯</b>＝接案剪片（含蝦皮/馬來二創區）；<b>巴基斯坦</b>＝全英文介面，挑台灣已上傳舊片做英/泰版上傳海外 TikTok；<b>行銷／客服／出貨／員工</b>＝只做交辦工作與每日匯報，不碰影片；<b>選品行銷</b>＝比照員工（選品配對工作台重新設計中）；<b>人資</b>＝只看團隊看板，不能操作。</div>
    ${/* v176：27 個人在手機上就是 27 張小卡，這張卡原本 7851px。
           平常來設定頁是為了改某一項設定，不是為了看整份名單 —— 名單改成點開再看。 */''}
    ${fold("成員名單", members.length, `<table class="responsive" style="margin-top:8px"><thead><tr><th>名字</th><th>角色</th><th>區域</th><th>上下班</th><th title="這個人被額外開了幾項權限；要改去「權限」那一頁">權限</th><th></th></tr></thead>
    <tbody>${memberRows||`<tr><td class="muted">尚無成員</td></tr>`}</tbody></table>`)}
    <div class="row" style="gap:8px;margin-top:12px"><input id="mb_name" placeholder="新增成員名字" style="flex:1;min-width:130px">
      <select id="mb_role" style="width:auto">${STAFF_ROLES.concat("manager").map(r=>`<option value="${r}">${esc(ROLE_LABEL[r])}</option>`).join("")}</select>
      <button class="btn" onclick="addMember()">＋ 新增成員</button></div>
  </div>`;
}
// 設定：上下班時間（全公司一套；個人例外在成員清單那裡設）
function setWorkHoursCard(s){
  const o=s.officeGeo||{};
  return `<div class="card"><b>上下班時間</b>
    <div class="muted" style="font-size:12px;margin-top:4px">全公司共用這一組；需要不同時間的同仁，在下面「成員」那一列單獨設定。</div>
    <div class="grid cols3" style="margin-top:10px">
      <div><label>上班時間</label><input id="set_wstart" type="time" value="${esc(s.workStart||DEF_WORK.start)}"></div>
      <div><label>下班時間</label><input id="set_wend" type="time" value="${esc(s.workEnd||DEF_WORK.end)}"></div>
      <div><label>遲到寬限（分鐘）</label><input id="set_grace" type="number" min="0" max="120" value="${s.lateGraceMin!=null?+s.lateGraceMin:DEF_WORK.grace}"></div>
    </div>
    <label style="margin-top:14px">每日固定工作（一行一件，格式「角色=工作內容」）</label>
    <textarea id="set_tpl" rows="6" placeholder="剪輯=剪輯當日影片&#10;員工=回覆客戶訊息&#10;全部=填寫今日工作日誌">${esc(dailyTemplates().map(x=>{
      const r=(TPL_ROLES.find(p=>p[0]===x.r)||TPL_ROLES[0])[1]; return r+"="+String(x.t).trim(); }).join("\n"))}</textarea>
    <div class="muted" style="font-size:12px;margin-top:4px">角色可填：${TPL_ROLES.map(p=>p[1]).join("／")}。沒寫「＝」就當作全部。
      這些會出現在該角色的工作頁上方，按一下就加進今天的待辦；當天已經有同名的就不再出現。</div>

    <label style="margin-top:14px">海外同仁看到的英文說法（一行一個，格式「中文=English」）</label>
    <textarea id="set_dataen" rows="6" placeholder="寵粉=Fan perks&#10;吾家=Wu Jia&#10;官方IP=Official IP">${esc(Object.entries(Object.assign({}, DATA_EN, (s.dataEn||{}))).map(([k,v])=>k+"="+v).join("\n"))}</textarea>
    <div class="muted" style="font-size:12px;margin-top:4px">標籤、片源、影片類型這些是你自己設的中文，海外剪輯的畫面全是英文，混在裡面會很突兀。
      上面是內建的對照，可以改也可以加；沒列到的就照原樣顯示（品牌名、人名本來就不該硬翻）。</div>

    ${(()=>{ const list=brandList();
      return `<label style="margin-top:18px">公司／品牌</label>
      <div class="muted" style="font-size:12px;margin:-2px 0 6px">同一批剪輯服務好幾家公司時用。<b>人、出勤、交辦是共用的</b>（一天只上一次班），
        分開的只有影片庫、月排程、待認領、毛片庫存與成效。第一家是原本的資料，只能改名字不能刪。
        代號請用英文或數字（存進資料庫用的，之後不要再改）。</div>
      <table class="responsive"><thead><tr><th>代號</th><th>公司名稱</th><th style="width:120px">編號前綴</th><th style="width:120px">每日上片目標</th><th style="width:120px">每日要拍幾支新的</th><th style="width:70px"></th></tr></thead>
      <tbody>${list.map((b,i)=>`<tr>
        <td data-label="代號">${i===0?'<span class="muted">（原本的）</span>'
          :`<input class="brd_id" value="${esc(b.id)}" placeholder="care" style="font-size:13px">`}</td>
        <td data-label="公司名稱"><input class="brd_name" value="${esc(b.name)}" style="font-size:13px"></td>
        <td data-label="編號前綴"><input class="brd_pfx" value="${esc(b.codePrefix||"")}" maxlength="6"
          placeholder="${i===0?"（不加）":"例 C"}" style="font-size:13px"></td>
        <td data-label="每日上片目標"><input class="brd_target" type="number" min="0" max="99" value="${b.dailyTarget||""}"
          placeholder="沿用上面的" style="font-size:13px"></td>
        <td data-label="每日要拍幾支新的"><input class="brd_newtarget" type="number" min="0" max="99" value="${b.dailyNewTarget||""}"
          placeholder="沿用上面的" style="font-size:13px"></td>
        <td data-label="">${i===0?'':`<button class="btn sec sm" onclick="this.closest('tr').remove()">✕</button>`}</td></tr>`).join("")}
      </tbody></table>
      <div class="row" style="gap:8px;margin-top:8px">
        <button class="btn sec sm" onclick="addBrandRow()">＋ 新增一家公司</button>
        <span class="muted" style="font-size:12px">刪掉一家不會刪影片 —— 那些片會回到第一家，之後把代號加回來就找得回來。</span>
      </div>`; })()}

    <label style="margin-top:14px">全公司出勤起算日（選填）</label>
    <div class="row" style="gap:8px;align-items:center">
      <input id="set_attstart" type="date" value="${esc(s.attendStart||"")}" style="max-width:180px">
      <span class="muted" style="font-size:12px">留白＝各人從自己設定密碼那天起算。填了就以這一天為準（兩者取比較晚的）。這一天之前的打卡只留著參考，不算遲到早退。</span>
    </div>
    <label style="margin-top:12px;display:flex;align-items:center;gap:8px">
      <input type="checkbox" id="set_pconly" ${s.pcOnly!==false?"checked":""} style="width:auto;margin:0"> 只能用電腦登入（一般員工不給手機登入；經理人／人資／管理員不受限）</label>
    ${(()=>{ const allow=mobileAllowList();
      const list=staffSorted((STATE.users||[]).filter(u=>
        STAFF_ROLES.includes(u.role||"editor") && needsClock(u.name)));
      if(!list.length) return "";
      return `<div style="margin:8px 0 0 24px">
        <div class="muted" style="font-size:12px">上面打開的時候，這裡勾到的人<b>可以</b>用手機打卡（外務、跑倉庫、外派用）。
          他們用手機打的卡不會被出勤報表標成異常，但裝置與 GPS 照常記錄。</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
          ${list.map(u=>`<label style="display:inline-flex;align-items:center;gap:5px;background:var(--panel2);padding:4px 10px;border-radius:6px;cursor:pointer;font-size:13px">
            <input type="checkbox" class="mba_u" value="${esc(u.name)}" ${allow.includes(u.name)?"checked":""} style="width:auto;margin:0">
            ${esc(u.name)}<span class="muted" style="font-size:11px">${esc(ROLE_LABEL[u.role||"editor"]||"")}</span></label>`).join("")}
        </div></div>`; })()}
    <label style="margin-top:12px;display:flex;align-items:center;gap:8px">
      <input type="checkbox" id="set_attask" ${s.attIssueAsk===true?"checked":""} style="width:auto;margin:0"> 請員工說明出勤異常（遲到／早退／忘打下班）</label>
    <div class="muted" style="font-size:12px;margin-top:4px">預設關著。關著的時候員工的工作頁不會跳出「出勤異常待說明」，
      但上下班時間與登入的電子紀錄（裝置、手機與否、GPS）照常記錄，人資在出勤頁也照常看得到。
      上下班規則定好之後再打開，先前的紀錄不會遺失。</div>
    <label style="margin-top:12px">公司座標（選填，用來標出「打卡地點離公司很遠」）</label>
    <div class="grid cols2">
      <div><input id="set_olat" placeholder="緯度 例 25.033964" value="${o.lat!=null?esc(String(o.lat)):""}"></div>
      <div><input id="set_olng" placeholder="經度 例 121.564468" value="${o.lng!=null?esc(String(o.lng)):""}"></div>
    </div>
    <div class="muted" style="font-size:12px;margin-top:6px">打卡一律成功、不會被擋；系統只把裝置、是不是手機、GPS 座標記下來，出勤報表上標出異常讓人資判斷。</div>
  </div>`;
}
// ── 設定 → 權限：一個人一列，一項權限一欄（v202；v207 全面改成勾選）──────
// 老闆：「不是『管理員』是權限，把我其他員工的各式權限都整合給我在後台設定。」
//       「不要有人有任何預設的權限，都要可以勾選的。」
//
// 只有兩種狀態，看得出差別才叫「明確」：
//   打勾　 ＝ 開給他的（users.perms）
//   空白　 ＝ 沒有
// 沒有「職位」那一檔了 —— 職位不再送任何權限，全部要人動手勾。
// 唯一的例外是管理員本人：最高權限，不出現在這張表上（見第一行的說明）。
//
// 設定／成員／回收桶／操作紀錄不在這張表裡（老闆選的）：拿到設定的人可以再把權限
// 發給別人，那等於多配一把管理員鑰匙。
function setPermsCard(members){
  // 欄名底下寫「它在哪裡」—— 老闆：「不然我不知這打勾是給什麼權，像商品主檔是什麼？？」
  // 名字照畫面上的字，再加一行路徑，勾之前就看得出勾的是什麼。
  const head=PERM_KEYS.map(k=>`<th title="${esc(PERMS[k].why)}" style="white-space:nowrap;vertical-align:bottom">
    ${esc(PERMS[k].label)}
    <div class="muted" style="font-size:10px;font-weight:400;margin-top:2px">${esc(PERMS[k].where)}</div></th>`).join("");
  const adminRow=`<tr><td data-label="名字"><b>${esc(ADMIN_DISPLAY)}</b>
    <div class="muted" style="font-size:11px">管理員</div></td>
    ${PERM_KEYS.map(k=>`<td data-label="${esc(PERMS[k].label)}"><span class="pill ok" style="font-size:10px">最高</span></td>`).join("")}
    <td data-label="外包"><span class="muted" style="font-size:12px">—</span></td></tr>`;
  const rows=members.map(u=>{
    const role=u.role||"editor";
    const cells=PERM_KEYS.map(k=>{
      if(role==="intl" && PERMS[k].zhOnly)
        return `<td data-label="${esc(PERMS[k].label)}"><span class="muted" style="font-size:12px">—</span></td>`;
      return `<td data-label="${esc(PERMS[k].label)}"><input type="checkbox" ${hasPerm(k,u.name)?"checked":""}
        style="width:auto;margin:0" onchange="setMemberPerm('${esc(jsEsc(u.name))}','${k}',this.checked)"
        title="${esc(PERMS[k].why)}"></td>`;
    }).join("");
    const out=["boss","manager","hr"].includes(role)
      ? '<span class="muted" style="font-size:12px">—</span>'
      : `<input type="checkbox" ${u.outsourced?"checked":""} style="width:auto;margin:0"
          onchange="setMemberOutsourced('${esc(jsEsc(u.name))}',this.checked)"
          title="外包人員：看不到其他同事的看板與成效，也看不到月排程">`;
    return `<tr><td data-label="名字"><b>${esc(u.name)}</b>
      <div class="muted" style="font-size:11px">${esc(ROLE_LABEL[role]||"")}</div></td>
      ${cells}<td data-label="外包">${out}</td></tr>`;
  }).join("");
  return `<div class="card"><b>權限（${members.length} 人可勾）</b>
    <span class="muted" style="font-size:12px">職位不給任何預設權限 —— 勾起來才有，沒勾就是沒有</span>
    <div class="vidscroll permwrap" style="margin-top:8px">
    <table class="responsive permtable"><thead><tr><th>名字</th>${head}
      <th title="外包人員：看不到其他同事的看板與成效，也看不到月排程" style="white-space:nowrap">外包</th></tr></thead>
    <tbody>${adminRow}${rows||'<tr><td class="muted">還沒有成員</td></tr>'}</tbody></table></div>
    <div class="muted" style="font-size:12px;margin-top:10px;line-height:1.9">
      ${PERM_KEYS.map(k=>`<b>${esc(PERMS[k].label)}</b>（${esc(PERMS[k].where)}）：${esc(PERMS[k].why)}`).join("<br>")}<br>
      <b>外包</b>：看不到其他同事的看板與成效，也看不到月排程
    </div>
    <div class="muted" style="font-size:11px;margin-top:10px">
      設定、成員、回收桶、操作紀錄不在這張表裡 —— 拿到設定的人可以再把權限發給別人，
      那等於多配一把管理員鑰匙。要給誰這些，只能換管理員本人。<br>
      管理員（${esc(ADMIN_DISPLAY)}）是最高權限，全部都有，不需要也不能在這裡勾。<br>
      海外剪輯那幾格是「—」：那幾頁整頁是中文的，給了就是中文漏進英文介面。
    </div>
  </div>`;
}
// 勾／取消一項權限。存成 users.perms 陣列。
function setMemberPerm(name, key, on){
  if(!PERMS[key]){ toast("不認得這個權限："+key,true); return; }
  const u=(STATE.users||[]).find(x=>x&&x.name===name);
  if(!u){ toast("找不到這個成員",true); return; }
  const cur=permsOf(u).filter(k=>PERMS[k]);          // 順便把不認得的舊值濾掉
  const next=on ? [...new Set(cur.concat([key]))] : cur.filter(k=>k!==key);
  // 舊旗標跟著一起動，不然「取消了卻還是有」——
  // hasPerm 會同時看 perms 與舊旗標，只清一邊等於沒清。
  const body={perms:next};
  if(PERMS[key].legacy) body[PERMS[key].legacy]=!!on;
  writeAdmin("PUT","/api/users/"+encodeURIComponent(name), body,
    (on?"已開給 ":"已收回 ")+name+"：" + PERMS[key].label);
}
// 設定：對接窗口名單
function setContactsCard(contactList, contactRows){
  return `<div class="card"><b>對接窗口名單（${contactList.length}）</b>
    <table class="responsive" style="margin-top:8px"><thead><tr><th>窗口名稱</th><th></th></tr></thead>
    <tbody>${contactRows||`<tr><td class="muted">尚無對接窗口</td></tr>`}</tbody></table>
    <div class="row" style="gap:8px;margin-top:12px"><input id="ct_name" placeholder="新增對接窗口名稱" style="flex:1;min-width:150px" onkeydown="if(enterKey(event))addContact()">
      <button class="btn" onclick="addContact()">＋ 新增窗口</button></div>
  </div>`;
}
// v188：設定分成五個子頁（見 viewSettings 裡的說明）
let SET_TAB="basic";
function setSetTab(k){ SET_TAB=k; render(); try{ window.scrollTo(0,0); }catch(e){} }
function viewSettings(){
  const s=STATE.settings||{};
  const dailyTargetVal=(s.dailyTarget!=null&&s.dailyTarget!=="")?s.dailyTarget:daySumLegacy(today);
  const dailyNewVal=dayNewTarget();   // 沒設過就會拿到預設的 1
  const platStr=postPlatforms().map(p=>p.name+"="+p.utm).join("\n");
  const members=(STATE.users||[]).filter(u=>STAFF_ROLES.concat("manager").includes(u.role||"editor"));
  const ROLE_PICK=STAFF_ROLES.concat("manager");   // 可以指派的職位（管理員不在清單裡）
  const roleSel=(u)=>`<select onchange="setMemberRole('${esc(jsEsc(u.name))}',this.value)" style="width:auto;padding:4px 8px;font-size:13px">
      ${ROLE_PICK.map(r=>`<option value="${r}" ${(u.role||"editor")===r?"selected":""}>${esc(ROLE_LABEL[r])}</option>`).join("")}</select>`;
  // 剪輯才需要分工；管理員/經理人/人資固定看全部
  // 區域由職位決定（巴基斯坦＝海外，其餘＝台灣，管理層兩區都看），所以是唯讀顯示：
  // 要換區就改職位，只有一個真相來源
  const zoneCell=(u)=>{
    if(NO_EDIT_ROLES.includes(u.role)) return '<span class="muted" style="font-size:12px">不剪片</span>';
    // v142 拆掉分區之後每個人都看得到全部，這一欄改成寫「他是哪一邊的人」——
    // 那還是有意義的（誰在巴基斯坦），只是不再代表看得到什麼。
    return `<span class="muted" style="font-size:12px">${u.role==="intl"?"巴基斯坦":"台灣"}</span>`;
  };
  const whSel=(u)=>{ const w=workHoursOf(u.name);
    const flexBox=`<label class="row" style="gap:4px;align-items:center;font-size:11px;white-space:nowrap;margin:0">
      <input type="checkbox" ${w.flex?"checked":""} style="width:auto;margin:0" onchange="setMemberFlex('${esc(jsEsc(u.name))}',this.checked)">變動工時</label>`;
    if(w.flex) return `<span class="row" style="gap:6px;align-items:center;flex-wrap:wrap"><span class="muted" style="font-size:12px">不判遲到早退</span>${flexBox}</span>`;
    return `<span class="row" style="gap:4px;align-items:center;flex-wrap:wrap">
      <input type="time" value="${esc(w.start)}" style="width:auto;padding:4px 6px;font-size:12px" onchange="setMemberHours('${esc(jsEsc(u.name))}',this.value,null)">
      <span class="muted">–</span>
      <input type="time" value="${esc(w.end)}" style="width:auto;padding:4px 6px;font-size:12px" onchange="setMemberHours('${esc(jsEsc(u.name))}',null,this.value)">
      ${w.custom?`<button class="btn sec sm" style="padding:2px 7px;font-size:11px" onclick="setMemberHours('${esc(jsEsc(u.name))}','','')" title="改回全公司時間">↺</button>`:''}
      ${flexBox}
    </span>`; };
  // v196：「找影片」那一頁的權限（老闆：「要有權限，給權限的人才能讀」）。
  // ⚠️ 這是**介面上**的權限，跟這個系統其他頁同一個標準 —— 擋得住同事，
  //    擋不住懂技術的外人（登入是匿名的，見 firebase/firestore.rules 開頭）。
  // 成員表只顯示「額外開了幾項」，要改去「權限」那一頁 ——
  // 老闆：「把我其他員工的各式權限都整合給我在後台設定」。
  // 以前三個勾勾各自散在這張表的三欄裡，加第四項就擠不下了。
  const permCell=(u)=>{
    const got=PERM_KEYS.filter(k=>hasPerm(k,u.name));
    return `<button class="btn sec sm" style="white-space:nowrap" onclick="setSetTab('perms')"
      title="${esc(got.length?("開了："+got.map(k=>PERMS[k].label).join("、")):"一項都沒開")}"
      >${got.length?("開了 "+got.length+" 項"):'<span class="muted">都沒開</span>'}</button>`;
  };
  const memberRows=members.map(u=>`<tr>
    <td data-label="名字"><b>${esc(u.name)}</b>${u.pwAt?`<div class="muted" style="font-size:11px">出勤自 ${esc(String(u.pwAt).slice(0,10))} 起算</div>`:'<div class="muted" style="font-size:11px">還沒設密碼・尚未起算</div>'}</td>
    <td data-label="角色">${roleSel(u)}</td>
    <td data-label="區域">${zoneCell(u)}</td>
    <td data-label="上下班">${whSel(u)}</td>
    <td data-label="權限">${permCell(u)}</td>
    <td data-label=""><button class="btn sm sec" onclick="renameMember('${esc(jsEsc(u.name))}')">改名</button>
      <button class="btn sm sec" onclick="resetMemberPw('${esc(jsEsc(u.name))}')">重設密碼</button>
      <button class="btn sm danger" onclick="delMember('${esc(jsEsc(u.name))}')">刪除</button></td>
  </tr>`).join("");
  const contactList=contactOptions();
  const contactRows=contactList.map(c=>`<tr>
    <td data-label="窗口名稱"><b>${esc(c)}</b></td>
    <td data-label=""><button class="btn sm sec" onclick="renameContact('${esc(jsEsc(c))}')">改名</button>
      <button class="btn sm danger" onclick="delContact('${esc(jsEsc(c))}')">刪除</button></td>
  </tr>`).join("");
  // 備份狀態：Mac mini 上的 tools/backup.py 每天回報到 meta/settings.backupStatus。
  // 放這裡的理由 —— 沒有人會為了確認備份有沒有跑而去開終端機。
  // 要讓人看得到，就得放在他本來每天就會開的系統裡。
  // 沒收到回報時明講「還沒收到」，不要顯示成正常 —— 假的安心比沒有更糟。
  //
  // ⚠️ v188 把設定分成五個子頁之後，這張卡刻意放在子頁列**上面**（五頁都看得到），
  //    沒有收進「維護」子頁。理由跟當初放進系統是同一個：會特地點進維護頁去查
  //    備份的人，本來就會自己開終端機；真正要接住的是「不會去查的人」。
  const bs = s.backupStatus || null;
  const backupCard = (()=>{
    if(!bs || !bs.at) return `<div class="card">
      <b style="font-size:16px">🛟 資料備份</b>
      <div class="muted" style="font-size:12px;margin-top:4px">
        還沒收到任何備份回報。若已在 Mac mini 設好排程，第一次跑完（凌晨三點）就會出現在這裡。</div></div>`;
    // at 是台灣時間（UTC+8）的字串。明確標上時區，換裝置或換時區看才不會差幾小時。
    const t = new Date(String(bs.at)+"+08:00").getTime();
    const days = isNaN(t) ? NaN : Math.floor((Date.now()-t)/864e5);
    const stale = !(days>=0) || days>3;          // 算不出來也當成不正常
    const when = String(bs.at).replace("T"," ").slice(0,16);
    const ago  = isNaN(days) ? "時間不明" : (days<=0 ? "今天" : (days===1 ? "昨天" : days+" 天前"));
    return `<div class="card"${stale?' style="border-left:4px solid #C0392B"':''}>
      <b style="font-size:16px">${stale?"⚠️ 資料備份可能停了":"🛟 資料備份正常"}</b>
      <div style="font-size:13px;margin-top:6px">
        最後一次：<b>${esc(when)}</b>（${esc(ago)}）・${esc(String(bs.docs||"?"))} 筆・封面 ${esc(String(bs.covers||0))} 張${bs.sizeMB?"・"+esc(String(bs.sizeMB))+" MB":""}</div>
      ${stale?`<div style="font-size:12px;margin-top:6px;color:#C0392B">
        超過 3 天沒更新。到 Mac mini 的終端機執行 <code>bash tools/install-schedule.sh --status</code> 看排程還在不在。</div>`
      :`<div class="muted" style="font-size:12px;margin-top:4px">
        每天凌晨三點自動備份到 Mac mini。這張卡超過 3 天沒更新就會變紅。</div>`}
    </div>`;
  })();

  // 成效同步狀態：Mac mini 上的 tools/meta_sync.py 每天回報到 meta/settings.metaSyncStatus。
  // 跟備份那張卡同一個理由 —— 沒有人會為了確認同步有沒有跑而去開終端機。
  //
  // ⚠️ v211 加這張卡，是因為 2026-09-14 那次：老闆在 Mac mini 上 `git pull` 失敗
  //    （那台機器停在被 force-push 的分支上），但他是用換行接著同步指令，
  //    所以**同步照跑、跑的是舊程式**，而畫面上完全看不出來 —— 我們兩個都以為
  //    新功能上線了。那是最糟的失敗形狀：它不像故障，像正常。
  //    現在排程自己更新程式（tools/_pull-main.sh），沒更新成功就在這裡變紅字。
  const ms = s.metaSyncStatus || null;
  const CODE_OK = ["updated", "current"];
  const syncCard = (()=>{
    if(!ms || !ms.at) return `<div class="card">
      <b style="font-size:16px">📊 平台成效同步</b>
      <div class="muted" style="font-size:12px;margin-top:4px">
        還沒收到任何同步回報。若已在 Mac mini 設好排程，第一次跑完就會出現在這裡。</div></div>`;
    const t = new Date(String(ms.at)+"+08:00").getTime();
    const days = isNaN(t) ? NaN : Math.floor((Date.now()-t)/864e5);
    // v226：排程改成每天跑一次，門檻比照備份那張卡，一樣是 3 天
    const stale = !(days>=0) || days>3;
    const code  = String(ms.code||"");
    // ⚠️ 沒回報 code 的是舊版的同步程式，那本身就代表「跑的是舊程式」—— 但不能
    //    硬當成故障（第一次升級之前每一台都是這樣），所以只提示、不變紅。
    const codeBad = !!code && CODE_OK.indexOf(code)<0;
    const bad = stale || !ms.ok || codeBad;
    const when = String(ms.at).replace("T"," ").slice(0,16);
    const ago  = isNaN(days) ? "時間不明" : (days<=0 ? "今天" : (days===1 ? "昨天" : days+" 天前"));
    const why = stale ? "超過 3 天沒更新"
              : !ms.ok ? "上一次有影片寫不進去（"+num(+ms.failed||0)+" 支失敗）"
              : codeBad ? String(ms.codeNote||"跑的是舊程式") : "";
    return `<div class="card"${bad?' style="border-left:4px solid #C0392B"':''}>
      <b style="font-size:16px">${bad?"⚠️ 平台成效同步有問題":"📊 平台成效同步正常"}</b>
      <div style="font-size:13px;margin-top:6px">
        最後一次：<b>${esc(when)}</b>（${esc(ago)}）・更新 ${num(+ms.videos||0)} 支・達標 ${num(+ms.hits||0)} 則・看過 ${num(+ms.posts||0)} 則貼文</div>
      ${bad?`<div style="font-size:12px;margin-top:6px;color:#C0392B">${esc(why)}</div>`:`
      <div class="muted" style="font-size:12px;margin-top:4px">
        Mac mini 每天自動同步 FB／IG 成效，跑之前會自己把程式更新到最新版。
        停掉、失敗、或跑到舊程式，這張卡都會變紅。</div>`}
    </div>`;
  })();

  // ── v188（老闆指定：「管理員的設定太多了，要分類分頁面」）─────────────
  // 正式資料實測：整頁 83,951 字元、14 個區塊、**221 個輸入欄位**擠在同一頁。
  // 光是成員名單 27 個人就佔掉一半以上（每人四顆鍵）。要改「每天上片目標」
  // 得先滑過蝦皮、馬來、Boss Sunny、27 個人。
  //
  // 分成五個子頁，規則是「什麼時候會用到」而不是「功能像不像」：
  //   基本  每天都可能動的（上片目標、上下班時間、密碼）
  //   成員  人事異動才動（最長的一區，自己一頁）
  //   平台  接新平台／改匯率才動
  //   分類  標籤這種偶爾補一個的
  //   維護  出事才用的（操作紀錄、回收桶、一次性轉檔）
  // 只有一層子分頁，不再往下分 —— 再分下去就變成「東西藏在哪一層」的猜謎。
  const TABS=[["basic","基本"],["members","成員"+paren(members.length)],["perms","權限"],
              ["plat","平台"],["tags","分類"],["maint","維護"]];
  if(!TABS.some(t=>t[0]===SET_TAB)) SET_TAB="basic";
  const tabBar=`<div class="vtabs" style="margin-bottom:14px">${TABS.map(([k,label])=>
    `<button class="vtab ${SET_TAB===k?'on':''}" onclick="setSetTab('${k}')"><span>${esc(label)}</span></button>`).join("")}</div>`;

  const basic=`
  <div class="card"><b>每天上片目標</b>
    <label style="margin-top:6px">每日應上片數</label>
    <div class="row" style="gap:8px"><input type="number" min="0" id="set_daily" value="${dailyTargetVal}" style="max-width:120px;text-align:center">
      <span class="muted">支／天 —— 社群媒體月排程以此判斷「已排滿／缺幾支」，不分影片類型。</span></div>
    ${/* v194（老闆指定）：「並不是每天都要四支新的影片」—— 上片 4 支裡面，
          真正要去拍的只有 1 支，其餘是舊片重播。這兩個數字一定要分開設，
          用同一個的話「要拍片了」那顆燈會永遠是紅的（實測今天就不滿）。 */''}
    <label style="margin-top:14px">每日要拍幾支新的</label>
    <div class="row" style="gap:8px"><input type="number" min="0" id="set_dailynew" value="${dailyNewVal}" style="max-width:120px;text-align:center">
      <span class="muted">支／天 —— 「要不要去拍片」只看這個數字。舊片重播與大流的片不算，那些不用再拍。</span></div>
  </div>
  <div class="card"><b>排程與網站</b>
    <label style="margin-top:6px">預排天數視窗</label>
    <input type="number" id="set_horizon" value="${s.scheduleHorizonDays||30}" style="max-width:160px">
    <label style="margin-top:12px">Shopline 網址</label>
    <input id="set_shop" value="${esc(s.shoplineBase||'')}" placeholder="https://你的店.shoplineapp.com">
    <label style="margin-top:12px">抓商品資料的網址</label>
    <input id="set_shopproxy" value="${esc(s.shopProxy||'')}" placeholder="https://xxxx.workers.dev">
    <div class="muted" style="font-size:12px;margin-top:4px">
      選品清單「同步」用的。官網沒開 CORS，瀏覽器抓不到，要靠這一段代抓。
      還沒設好的話，設計師貼完網址只會看到「還沒設定」，可以自己手動填商品名。
      設定方式見 <code>docs/選品清單-Cloudflare-部署.md</code>。</div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>
  <div class="card"><b>管理員密碼</b>
    <label style="margin-top:6px">登入用，可自行修改</label>
    <input id="set_pw" type="password" autocomplete="new-password" placeholder="要改才填，留空＝維持原本的密碼">
    <div class="muted" style="font-size:12px;margin-top:4px">系統只留密碼的雜湊、不留原文，所以這裡不會顯示你目前的密碼。忘記的話只能從資料庫改。</div>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>
  ${setWorkHoursCard(s)}`;

  const plat=`
  <div class="card"><b>投放平台</b>
    <label style="margin-top:6px">顯示名稱=utm代號，一行一個</label>
    <textarea id="set_plat" style="min-height:88px">${esc(platStr)}</textarea>
    <div class="modalFoot"><button class="btn" onclick="saveSettings()">確認送出設定</button></div>
  </div>
  ${setIntlCard(s)}
  ${setRatesCard(s)}
  ${setChannelCards(s)}`;

  const tags=`
  <div class="card"><b>影片標籤</b>
    <div class="muted" style="font-size:12px;margin-top:4px">新增／編輯影片時可勾選的標籤。刪除標籤不影響已套用在影片上的。</div>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      ${otherTags().map(t=>`<span class="tag" style="display:inline-flex;align-items:center;gap:6px">${esc(t)} <a href="javascript:void(0)" onclick="delVideoTag('${esc(jsEsc(t))}')" style="color:var(--red);text-decoration:none;font-weight:800">×</a></span>`).join("")||'<span class="muted">尚無自訂標籤</span>'}
    </div>
    <div class="row" style="gap:8px;margin-top:12px"><input id="tag_new" placeholder="新增標籤名稱" style="flex:1;min-width:150px" onkeydown="if(enterKey(event))addVideoTagSel()">
      <button class="btn" onclick="addVideoTagSel()">＋ 新增標籤</button></div>
  </div>`;

  const maint=`
  ${/* v181：操作紀錄與回收桶從導覽列收進設定（兩個都是偶爾才用的維護工具）。
        ⚠️ 一定要有入口 —— 把分頁拿掉卻沒補入口，等於整個功能消失。 */''}
  <div class="card">
    <b style="font-size:16px">維護工具</b>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <button class="btn sec" onclick="CUR_TAB='log';buildNav();render()">📜 操作紀錄</button>
      <button class="btn sec" onclick="CUR_TAB='trash';buildNav();render()">🗑 回收桶</button>
    </div>
  </div>
  <div class="card"><b>資料維護</b>
    <div class="muted" style="font-size:12px;margin-top:4px">一次性的整理，跑過就不用再跑。</div>
    <div class="row" style="gap:8px;margin-top:8px"><span class="muted" style="flex:1">把「現有」影片標題與文案裡的簡體字一次轉成繁體存回資料庫（新增/編輯時本來就會自動轉）。</span>
      <button class="btn sec sm" onclick="convertExistingToTW()" style="white-space:nowrap">現有簡體轉繁體</button></div>
    <div class="row" style="gap:8px;margin-top:10px"><span class="muted" style="flex:1">把所有影片與標籤清單裡的「每日寵粉」標籤改成「寵粉」。</span>
      <button class="btn sec sm" onclick="migratePamperTag()" style="white-space:nowrap">每日寵粉 → 寵粉</button></div>
  </div>
  ${/* v183 把「對接窗口」那一格從交辦卡與新增工作上拿掉了（老闆：「都不用了」），
        所以這份名單現在沒有任何地方在用它。資料留著、管理介面收到維護區，
        要真的刪再說 —— 靜靜刪掉別人的資料不是我該做的決定。 */''}
  ${setContactsCard(contactList, contactRows)}`;

  const body = SET_TAB==="members" ? setMembersCard(members, memberRows)
             : SET_TAB==="perms"   ? setPermsCard(members)
             : SET_TAB==="plat"    ? plat
             : SET_TAB==="tags"    ? tags
             : SET_TAB==="maint"   ? maint
             : basic;
  return `<h2>設定</h2>${backupCard}${syncCard}${tabBar}${body}`;
}
// 一次性：把現有影片的標題/文案簡體字轉繁體並存回（新存的本來就會自動轉）
// 一次性：把「每日寵粉」標籤改成「寵粉」（影片 tags/subTag ＋ 設定的標籤清單）
async function migratePamperTag(){ if(dbBlocked()) return;
  if(!confirm("把所有影片與標籤清單裡的「每日寵粉」改成「寵粉」？")) return;
  const hit=(STATE.videos||[]).concat(STATE.deletedVideos||[])
    .filter(v=>(Array.isArray(v.tags)?v.tags:[]).includes("每日寵粉"));
  BULK_BUSY=true; let r={done:0,failed:0}; let setErr=false;
  try{
    r=await bulkRun(hit, v=>{ const nt=[...new Set(v.tags.map(t=>t==="每日寵粉"?"寵粉":t))];
      const patch={tags:nt}; if(v.subTag==="每日寵粉") patch.subTag="寵粉";
      return window.DB.update("videos",v.id,patch); });
    const cur=videoTags();
    if(cur.includes("每日寵粉")){
      try{ await window.DB.setSettings({[brandField("videoTags")]:[...new Set(cur.map(t=>t==="每日寵粉"?"寵粉":t))]}); }
      catch(e){ setErr=true; }   // 標籤清單沒改到＝下拉選單裡還會看到舊名字，要講
    }
  } finally { BULK_BUSY=false; applyState(LAST_RAW); }
  logA("整理標籤 每日寵粉→寵粉", r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""));
  await delay(300);
  if(setErr) toast("已改 "+r.done+" 支影片，但標籤清單本身沒更新成功，請再按一次",true);
  else bulkToast(r, "完成：已把 "+r.done+" 支影片的「每日寵粉」改成「寵粉」", "支");
}
async function convertExistingToTW(){ if(dbBlocked()) return;
  if(!__s2t){ toast("簡繁轉換尚未就緒（可能網路載入中），請稍候再試",true); return; }
  const vids=(STATE.videos||[]);
  if(!confirm("把現有 "+vids.length+" 支影片的標題與文案的簡體字轉成繁體存回？此動作會直接更新資料。")) return;
  // 先算出真的要改的（沒有簡體字的不必送出去），再一次批次寫
  const jobs=[];
  vids.forEach(v=>{ const patch={};
    ["name","rawName","finalTitle","videoCopy","note"].forEach(k=>{ const o=v[k]||""; const c=zhTW(o); if(c!==o) patch[k]=c; });
    if(Object.keys(patch).length) jobs.push({v, patch}); });
  BULK_BUSY=true; let r={done:0,failed:0};
  try{ r=await bulkRun(jobs, j=>window.DB.update("videos",j.v.id,j.patch)); }
  finally { BULK_BUSY=false; applyState(LAST_RAW); }
  logA("簡體轉繁體 "+r.done+" 支"+(r.failed?("（失敗 "+r.failed+" 支）"):""), "影片庫");
  await delay(300); bulkToast(r, "完成：已把 "+r.done+" 支影片的簡體字轉為繁體", "支");
}
async function saveSettings(){
  const plats=(val("set_plat")||"").split("\n").map(s=>s.trim()).filter(Boolean).map(line=>{
    const i=line.indexOf("="); const name=(i>=0?line.slice(0,i):line).trim(); const utm=(i>=0?line.slice(i+1):line).trim()||name; return {name,utm}; });
  // ⚠️ v194 修掉一個 v188 埋下的洞：設定頁拆成分頁之後，沒被畫出來的欄位
  //    val() 一律回空字串 —— 這三個原本沒有 if 保護，所以站在「平台／分類／維護」
  //    任何一頁按「確認送出設定」，就會把每日上片目標寫成 0、預排天數重設成 30、
  //    Shopline 網址**整條清掉**（正式資料現在是 https://www.tzgrotw.tw/）。
  //    每日上片目標一變 0，每天都算「排滿」，排程存量會直接跳到 120 天。
  //    底下每一個區塊本來就都有 if 保護，就這一行漏掉。
  const settings={};
  if(document.getElementById("set_daily")){
    settings.dailyTarget=parseInt(val("set_daily"))||0;
    settings.dailyNewTarget=Math.max(0, parseInt(val("set_dailynew"))||0);
  }
  if(document.getElementById("set_horizon")) settings.scheduleHorizonDays=parseInt(val("set_horizon"))||30;
  if(document.getElementById("set_shop")) settings.shoplineBase=(val("set_shop")||"").trim();
  if(document.getElementById("set_shopproxy")) settings.shopProxy=(val("set_shopproxy")||"").trim();
  let rateWarn="";
  // 管理員密碼：留空＝不改；要改的話存雜湊、把明文清掉（跟員工密碼同一套規則）
  const pw=(val("set_pw")||"").trim();
  if(pw){
    const err=pwRuleError(pw); if(err){ toast("管理員密碼："+err,true); return; }
    settings.adminPwHash=await pwMakeHash(pw); settings.adminPassword="";
  }
  if(document.getElementById("set_wstart")){
    settings.workStart=(val("set_wstart")||DEF_WORK.start);
    settings.workEnd=(val("set_wend")||DEF_WORK.end);
    settings.lateGraceMin=Math.max(0, parseInt(val("set_grace"))||0);
    settings.attendStart=(val("set_attstart")||"").trim();
    // 公司／品牌：第一列是原本那家（只存名字），其餘要有代號才算數
    { const ids=Array.from(document.querySelectorAll(".brd_id"));
      const names=Array.from(document.querySelectorAll(".brd_name"));
      const tgs=Array.from(document.querySelectorAll(".brd_target"));
      const ntg=Array.from(document.querySelectorAll(".brd_newtarget"));
      const pfx=Array.from(document.querySelectorAll(".brd_pfx"));
      if(names.length){
        settings.brandName=String(names[0].value||"").trim()||"泰熙爾札娜";
        settings.brandCodePrefix=String((pfx[0]&&pfx[0].value)||"").replace(/[^A-Za-z0-9-]/g,"").slice(0,6);
        const out=[], seen=new Set([""]);
        // 第一列沒有代號欄，所以 ids 比 names 少一個 —— 用 names 的索引往回推
        for(let i=1;i<names.length;i++){
          const id=String((ids[i-1]&&ids[i-1].value)||"").trim();
          const nm=String(names[i].value||"").trim();
          if(!id || !nm || seen.has(id)) continue;
          seen.add(id);
          out.push({id, name:nm, dailyTarget:+((tgs[i]&&tgs[i].value)||0)||0,
                    dailyNewTarget:+((ntg[i]&&ntg[i].value)||0)||0,
                    codePrefix:String((pfx[i]&&pfx[i].value)||"").replace(/[^A-Za-z0-9-]/g,"").slice(0,6)});
        }
        settings.brands=out;
      } }
    // 海外英文說法：一行一個「中文=English」；跟內建一樣的就不用另外存
    settings.dataEn=(val("set_dataen")||"").split("\n").reduce((acc,line)=>{
      const i=line.indexOf("="); if(i<0) return acc;
      const zh=line.slice(0,i).trim(), en=line.slice(i+1).trim();
      if(zh && en && DATA_EN[zh]!==en) acc[zh]=en;
      return acc; },{});
    // 每日固定工作：一行一件，「角色=內容」；角色寫錯或沒寫都當作「全部」
    settings.dailyTemplates=(val("set_tpl")||"").split("\n").map(line=>{
      const i=line.indexOf("="); const label=(i>=0?line.slice(0,i):"").trim(); const t=(i>=0?line.slice(i+1):line).trim();
      const hit=TPL_ROLES.find(p=>p[1]===label||p[0]===label);
      return {t, r:hit?hit[0]:"all"}; }).filter(x=>x.t);
    const pcEl=document.getElementById("set_pconly"); settings.pcOnly = pcEl? !!pcEl.checked : true;
    // 個別開放手機打卡：這一區只有出勤設定畫面才有，所以跟 set_pconly 綁在同一個 if 裡
    settings.mobileAllow = Array.from(document.querySelectorAll('.mba_u:checked')).map(x=>String(x.value||"").trim()).filter(Boolean);
    const aiEl=document.getElementById("set_attask"); settings.attIssueAsk = aiEl? !!aiEl.checked : false;
    const la=parseFloat(val("set_olat")), ln=parseFloat(val("set_olng"));
    settings.officeGeo=(isFinite(la)&&isFinite(ln))?{lat:la,lng:ln}:{};
  }
  if(plats.length) settings[brandField("postPlatforms")]=plats;
  // 海外設定：帳號清單（語言=帳號名）＋每帳號每日目標
  if(document.getElementById("set_intlacct")){
    settings.intlAccounts=(val("set_intlacct")||"").split("\n").map(s=>s.trim()).filter(Boolean).map(line=>{
      const i=line.indexOf("="); const loc=(i>=0?line.slice(0,i):"en").trim().toLowerCase(); const name=(i>=0?line.slice(i+1):line).trim();
      return {locale:loc, name}; }).filter(a=>a.name && ["en","th"].includes(a.locale));   // 只收 en/th；馬來帳號請填在「馬來設定」
    settings.intlDailyTarget=parseInt(val("set_intltarget"))||0;
    const rr=readRates((STATE&&STATE.settings||{}).exchangeRates);   // 讀不出來的那幾格保留原本的值，不會靜默變成 1
    settings.exchangeRates=rr.rates; rateWarn=rr.warn;
  }
  // 蝦皮設定：帳號清單（一行一個）＋每帳號每日目標
  if(document.getElementById("set_shpacct")){
    settings.shopeeAccounts=(val("set_shpacct")||"").split("\n").map(s=>s.trim()).filter(Boolean);
    settings.shopeeDailyTarget=parseInt(val("set_shptarget"))||0;
  }
  // 馬來設定：帳號清單（一行一個）＋每帳號每日目標
  if(document.getElementById("set_msacct")){
    settings.msAccounts=(val("set_msacct")||"").split("\n").map(s=>s.trim()).filter(Boolean);
    settings.msDailyTarget=parseInt(val("set_mstarget"))||0;
  }
  // Boss Sunny 設定（v142：從一家公司降級成一條上片線）
  if(document.getElementById("set_bsyacct")){
    settings.sunnyAccounts=(val("set_bsyacct")||"").split("\n").map(s=>s.trim()).filter(Boolean);
    settings.sunnyDailyTarget=parseInt(val("set_bsytarget"))||0;
  }
  // 匯率有格子讀不出來的話，成功訊息要換成紅字警告 —— toast 只有一格，
  // 讓 writeAdmin 先跳「已更新設定」再被蓋掉的話，人只會看到後面那一則，
  // 所以乾脆不讓它跳，由我們自己講完整的那一句。
  const okSave=await writeAdmin("PUT","/api/settings",{settings}, rateWarn?"":"已更新設定");
  if(okSave && rateWarn) toast("設定已更新，但"+rateWarn, true);
}

// ===================================================================
// 成員管理（限管理員・併入設定頁）
// ===================================================================
function addMember(){ const name=val("mb_name").trim(); if(!name){ toast("請輸入名字",true); return; }
  const role=val("mb_role")||"editor";
  write("POST","/api/users",{name,role},"已新增成員（"+(ROLE_LABEL[role]||role)+"）"); }
// 個人班表例外：兩個都清空＝改回全公司時間
function setMemberHours(name, start, end){
  const u=((STATE&&STATE.users)||[]).find(x=>x.name===name)||{};
  const patch={};
  if(start!==null) patch.workStart=String(start||"");
  if(end!==null)   patch.workEnd=String(end||"");
  const ns=patch.workStart!==undefined?patch.workStart:(u.workStart||"");
  const ne=patch.workEnd!==undefined?patch.workEnd:(u.workEnd||"");
  const msg=(ns||ne)?("已設定「"+name+"」的上下班時間 "+(ns||"—")+"–"+(ne||"—")):("「"+name+"」改回全公司時間");
  writeAdmin("PUT","/api/users/"+encodeURIComponent(name), patch, msg);
}
// 變動工時：沒有固定上下班，只記工時，不判遲到早退（人資預設就是）
function setMemberFlex(name, on){
  writeAdmin("PUT","/api/users/"+encodeURIComponent(name),{flexHours:!!on},
    on?("「"+name+"」改為變動工時（只記工時，不判遲到早退）"):("「"+name+"」改回固定班表")); }
// 逐一給某個人「可以指派剪輯工作」的權限。用旗標而不是把名字寫死在程式裡：
// 換人、多一個人、拿掉權限，在這裡勾一下就好，不必改程式重新部署。
// v202：工作指派／找影片的開關改走 setMemberPerm（設定→權限那一頁）——
// 一個權限一條寫入路徑，兩條遲早會不一致。
// v185：外包人員 —— 看不到其他同事的看板與成效（自己那一份照舊看得到）
function setMemberOutsourced(name, on){
  writeAdmin("PUT","/api/users/"+encodeURIComponent(name),{outsourced:!!on},
    on?("「"+name+"」設為外包人員（看不到其他同事的看板與成效）"):("「"+name+"」改回一般同仁")); }
function setMemberRole(name, role){ if(!STAFF_ROLES.concat("manager").includes(role)) return;
  writeAdmin("PUT","/api/users/"+encodeURIComponent(name),{role},"已將「"+name+"」設為"+(ROLE_LABEL[role]||role)); }
function delMember(name){ if(!confirm("確定刪除成員「"+name+"」？")) return;
  writeAdmin("DELETE","/api/users/"+encodeURIComponent(name),{},"已刪除成員"); }
// 主管線上重設員工密碼為 0000，員工再自行修改
function resetMemberPw(name){
  if(!confirm("確定把「"+name+"」的密碼重設為 0000？\n請通知他登入後自行修改。")) return;
  // pwHash 清空 → 他下次登入用 0000 進來，然後一定會被「請設定新密碼」擋住
  writeAdmin("PUT","/api/users/"+encodeURIComponent(name),{pw:"0000",pwHash:"",pwSet:false},"已將「"+name+"」密碼重設為 0000（他下次登入要自己重設）"); }
function renameMember(oldName){ if(dbBlocked()) return;
  const input=prompt("將成員「"+oldName+"」改名為：", oldName); if(input===null) return;
  const nn=input.trim(); if(!nn || nn===oldName) return;
  if((STATE.users||[]).some(u=>u.name===nn)){ toast("已有同名成員「"+nn+"」",true); return; }
  return withAdmin(async ()=>{   // 回傳 promise：呼叫端（和測試）才等得到它真的做完
    // ⚠️ videosAll 不是 videos：STATE.videos 只有「目前這家公司」的片（v131 的品牌切片），
    // 拿它改名的話，同一個剪輯在另外兩家公司的片會永遠掛在舊名字上、而且沒有人會發現。
    // ⚠️ assignedTo 也要改：漏掉的話那支片會被鎖給一個不存在的人，誰都點不開（v124 的指派鎖）。
    const all=(STATE.videosAll||STATE.videos||[]);
    const jobs=[];
    all.forEach(v=>{ const patch={};
      if(v.editor===oldName) patch.editor=nn;
      if(v.claimedBy===oldName) patch.claimedBy=nn;
      if(v.assignedTo===oldName) patch.assignedTo=nn;
      if(Object.keys(patch).length) jobs.push({v, patch}); });
    BULK_BUSY=true; let r={done:0,failed:0}; let swapped=false, why="";
    try{
      // 順序很重要：先改影片、全部成功了才動 users。
      // 反過來做的話，中途失敗會讓「新名字已存在」，下次再按改名會被同名檢查擋住 —— 修不回來。
      // 先改影片的話，舊帳號原封不動還在，管理員直接再按一次改名就能把剩下的補完。
      r=await bulkRun(jobs, j=>window.DB.update("videos", j.v.id, j.patch));
      if(r.failed){ why="有 "+r.failed+" 筆影片沒改到"; }
      else{
        const u=(STATE.users||[]).find(x=>x.name===oldName)||{name:oldName};
        try{
          await window.DB.set("users", nn, Object.assign({}, u, {name:nn}));
          await window.DB.del("users", oldName);
          swapped=true;
        }catch(e){ why="影片都改好了，但帳號本身沒換過來"; }
      }
    } finally { BULK_BUSY=false; applyState(LAST_RAW); }
    if(!swapped){
      logA("成員改名未完成","「"+oldName+"」→「"+nn+"」（"+why+"）");
      await delay(300);
      toast("改名沒有完成："+why+"，帳號仍然是「"+oldName+"」。請檢查網路後再按一次改名",true);
      return;
    }
    logA("成員改名","「"+oldName+"」→「"+nn+"」");
    await delay(300); toast("已將「"+oldName+"」改名為「"+nn+"」（影片 "+r.done+" 筆同步）");
  });
}
// ===================================================================
// 成效：流量連到 meta-dashboard；Shopline 用一條固定導購連結
// ===================================================================
const META_DASH_URL="https://vitokok-lab.github.io/meta-dashboard/index.html";
function shoplineBase(){ return (STATE.settings&&STATE.settings.shoplineBase)||""; }
const DEFAULT_PLATFORMS=[
  {name:"IG 溱姐主（@tzgems1111）", utm:"ig_tzgems1111"},
  {name:"IG 泰熙爾汗（@tzgems5588）", utm:"ig_tzgems5588"},
  {name:"IG 英文（@tzgrotwofficial）", utm:"ig_tzgrotwofficial"},
  {name:"IG 代理（@tzgems666）", utm:"ig_tzgems666"},
  {name:"IG 官方（@tzgrotw）", utm:"ig_tzgrotw"},
  {name:"FB 粉專（Zanagems）", utm:"fb_zanagems"},
  {name:"LINE 社群（珠寶社群）", utm:"line_group"}
];
function postPlatforms(){ const p=brandSetting("postPlatforms"); return (Array.isArray(p)&&p.length)?p:DEFAULT_PLATFORMS; }
// 依平台一條導購連結，最短：只用 utm_source（月底靠訂單時間對應商品）
function platformUtm(base, utm){ if(!base) return ""; const sep=base.includes("?")?"&":"?"; return base+sep+"utm_source="+encodeURIComponent(utm||""); }
// 影片編號（無自訂 code 則取 id 數字，如 V001→001）；外顯片名以成品標題名稱為主
function vidCode(v){ return (v&&v.code) || String((v&&v.id)||"").replace(/^V/,""); }
// 清單上顯示的片名：把後面那一長串 #標籤 去掉，只留看得懂是哪一支的部分。
// 標籤是貼文用的，在清單裡只會把每一列撐成兩三行。完整的貼文文案在影片詳情
// 與編輯框裡照樣看得到（那兩處直接讀 v.name，不經過這裡），資料本身也不動。
function vidName(v){
  const raw=zhTW((v&&(v.name||v.rawName))||"");
  return stripHash(raw) || raw || T("(未命名)","(untitled)");   // 整串都是標籤時退回原文，不要變成空的
}
// 純文字場合（確認視窗、toast、操作紀錄）用這個：編號＋片名，一行講完是哪一支。
// 有版面的清單改用 vidName() 把片名放前面、編號用小灰字靠右（見 .vt-code）——
// 編號是系統流水號，每一列都長得差不多，擺在開頭會把真正要看的片名擠掉。
function vidTitle(v){
  const t=vidName(v), c=vidCode(v); return c?(c+" "+t):t;
}
// 已用過的商品名（下拉選用，讓品名一致）
function knownProducts(){ const set=new Set(); (STATE.videos||[]).forEach(v=>{ (v.products||[]).forEach(p=>{ if(p&&p.name) set.add(p.name); }); }); return [...set].sort(); }
// 商品列：最多 4 個，每個 品名(下拉)+單價(手動)
// 商品：以前固定攤開 4 列＝12 格，九成是空的，在手機上佔掉一大段。
// 改成有幾個商品就長幾列，沒有就一列都不長，要填再按「＋ 加商品」。
const PRODUCT_MAX=4;
function productRowHTML(prefix, i, p){
  p=p||{};
  return `<div class="row" style="gap:8px;margin-bottom:6px" id="${prefix}_prow${i}">
      <input id="${prefix}_pn${i}" list="${prefix}_plist" value="${esc(p.name||"")}" oninput="autoPamperTag('${prefix}')" placeholder="${T("商品 "+(i+1)+"（品名）","Product "+(i+1)+" (name)")}" style="flex:2;min-width:130px">
      <input id="${prefix}_pp${i}" type="number" min="0" value="${(p.price!=null&&p.price!=="")?esc(p.price):''}" placeholder="${T("原價","List price")}" style="flex:1;min-width:80px">
      <input id="${prefix}_ps${i}" type="number" min="0" value="${(p.salePrice!=null&&p.salePrice!=="")?esc(p.salePrice):''}" placeholder="${T("售價(寵粉價)","Fan price")}" style="flex:1;min-width:100px">
      ${/* v205 老闆：「這裡以商品為主的排序，我希望有連結，點商品，我要能看到有什麼
            影片賣過這個商品（用相同官網連結為主）。」
            連結同時是**商品的身分證** —— 名字同一個東西會被寫成好幾種寫法，
            連結不會。有填就用連結歸戶，沒填就退回用名字（見 prodKey）。 */''}
      <input id="${prefix}_pl${i}" value="${esc(p.link||"")}" placeholder="${T("官網連結（選填）","Product URL (optional)")}" style="flex:2;min-width:150px">
    </div>`;
}
function productRows(prefix, products){
  const ps=(Array.isArray(products)?products:[]).filter(p=>p&&p.name).slice(0,PRODUCT_MAX);
  return `<label>${T("銷售商品（最多 4 個・選填）","Products (up to 4, optional)")}</label>
    <div id="${prefix}_prows">${ps.map((p,i)=>productRowHTML(prefix,i,p)).join("")}</div>
    <button type="button" class="btn sm sec" id="${prefix}_padd" style="${ps.length>=PRODUCT_MAX?'display:none':''}"
      onclick="addProductRow('${esc(jsEsc(prefix))}')">${PLUS()} ${T("加商品","Add product")}</button>
    <datalist id="${prefix}_plist">${knownProducts().map(n=>`<option value="${esc(n)}">`).join("")}</datalist>`;
}
// 按一下長一列；滿 4 列就把按鈕收起來
function addProductRow(prefix){
  const box=document.getElementById(prefix+"_prows"); if(!box) return;
  let i=0; while(i<PRODUCT_MAX && document.getElementById(prefix+"_prow"+i)) i++;
  if(i>=PRODUCT_MAX) return;
  box.insertAdjacentHTML("beforeend", productRowHTML(prefix,i,null));
  if(i+1>=PRODUCT_MAX){ const b=document.getElementById(prefix+"_padd"); if(b) b.style.display="none"; }
  const f=document.getElementById(prefix+"_pn"+i); if(f&&f.focus) f.focus();
}
function collectProducts(prefix){ const out=[];
  for(let i=0;i<PRODUCT_MAX;i++){ const name=(val(prefix+"_pn"+i)||"").trim(); if(!name) continue;
    out.push({name, price:parseInt(val(prefix+"_pp"+i))||0, salePrice:parseInt(val(prefix+"_ps"+i))||0,
              link:(val(prefix+"_pl"+i)||"").trim()}); }
  return out;
}

// ===================================================================
// 彈窗
// ===================================================================
let MODAL_DIRTY=false;
function showModal(title, inner, onConfirm, confirmLabel){
  const root=document.getElementById("modalRoot");
  MODAL_DIRTY=false;
  // 點視窗外（背景）即可關閉；但只要動過任何欄位就不關，避免誤觸丟資料
  const html=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()" oninput="MODAL_DIRTY=true" onchange="MODAL_DIRTY=true">
    <h3>${esc(title)}</h3>${inner}
    <div class="modalFoot">
      <button class="btn sec" onclick="closeModal()">${T("取消","Cancel")}</button>
      ${onConfirm?`<button class="btn" id="modalConfirm">${esc(confirmLabel||T("確認送出","Submit"))}</button>`:""}
    </div></div></div>`;
  root.innerHTML = html;
  // 確認鍵：按下去到做完之間先鎖住（避免連點兩次做兩遍），而且**絕不能靜靜失敗** ——
  // 原本 onConfirm 一丟例外，closeModal 就不會跑，畫面完全沒反應，
  // 使用者看到的就是「這顆按鈕點不下去」，然後開始重整、重按、找人問。
  if(onConfirm){ const btn=document.getElementById("modalConfirm");
    btn.onclick=async()=>{
      if(btn.disabled) return;
      btn.disabled=true; const label=btn.textContent; btn.textContent=T("處理中…","Working…");
      try{ const r=await onConfirm(); if(r!==false) closeModal(); }
      catch(e){ toast(T("這個動作沒有完成："+((e&&e.message)||e), "That didn't go through: "+((e&&e.message)||e)), true); }
      finally{ if(btn.isConnected){ btn.disabled=false; btn.textContent=label; } }
    }; }
}
// 改到一半想離開時的提醒（× 鍵與點視窗外都用這一則，講法一致）
function warnUnsaved(){ toast(T("還沒存檔喔 —— 請按「儲存修改」，不要的話按「取消編輯」",
  "Not saved yet — press Save, or Cancel to discard"), true); }
// 點視窗外（背景）即可關閉；但只要動過任何欄位就不關，並且要講出來為什麼沒關 ——
// 原本是靜靜不理，使用者會以為系統當掉，然後直接重整把改的東西丟掉。
function modalBackdrop(e){ if(e.target&&e.target.classList&&e.target.classList.contains("modal")){ if(MODAL_DIRTY){ warnUnsaved(); return; } closeModal(); } }
// 目前開著的編輯視窗要怎麼存。視窗內的動作鍵（審片、移到今日工作…）在關掉視窗之前
// 先用它把還沒存的欄位收起來 —— 不然使用者剛打的字會被靜默丟掉。
let MODAL_SAVE=null;
let MODAL_VID="";   // 目前這個編輯視窗在編哪一支（重畫「排到哪本月曆」那一塊要用）
// 有沒存的東西就先存。存不起來（例如商品與網址沒配對）回 false，呼叫端要停手。
async function modalFlushEdits(){
  if(!MODAL_DIRTY || typeof MODAL_SAVE!=="function") return true;
  const ok=await MODAL_SAVE();
  if(ok===false) return false;
  MODAL_DIRTY=false; return true;
}
// 視窗內的動作鍵共用：沒東西要存就直接做（維持同步），有才先存完再做。
// 存不起來就停手，不然使用者剛打的字會被關掉的視窗帶走。
function afterFlush(fn){
  if(!MODAL_DIRTY || typeof MODAL_SAVE!=="function"){ fn(); return; }
  modalFlushEdits().then(ok=>{ if(ok) fn(); });
}
function closeModal(){ MODAL_DIRTY=false; MODAL_SAVE=null; document.getElementById("modalRoot").innerHTML=""; }

// ===================================================================
// 新手教學模式：開啟後，把游標停在任何按鈕／欄位上會出現說明
//   - 桌機：滑鼠停留約 0.3 秒顯示；手機：點一下顯示（此模式下不會執行動作）
//   - 大部分元件用「通用解析」自動取標題/說明，重要按鈕另給完整教學
// ===================================================================
let TUT_ON=false, TUT_TIMER=null, TUT_CUR=null;
const TUT_RULES=[
  {oc:"claimVid",        title:"認領開始剪", text:"從共用的待剪毛片清單把這支拉給自己，狀態變「剪輯中」、進入「我的今日工作」，其他剪輯就看不到、不會重複剪。"},
  {oc:"setWorkStep",     title:"我作業中…", text:"剪好了？按一下進到「編輯內容 ▶」，再進編輯畫面填資料。"},
  {oc:"unclaimVid",      title:"退回", text:"後悔了或想改選？把這支退回共用的待剪清單，大家可重新認領。"},
  {oc:"batchNewFootage", title:"＋ 新增毛片", text:"一次最多新增 5 支新影片，每支可填原始片名＋最多 4 個商品；其餘細節剪片時再補。"},
  {oc:"newSimpleVideo",  title:"新增影片", text:"建立一支新影片，填原始片名、影片文案與商品。"},
  {oc:"editVideo",       title:"打開影片內容", text:"點影片名稱可看這支片的完整資料；裡面再按「編輯」才能修改。"},
  {oc:"vidSetView",      title:"影片庫分頁", text:"切換影片清單：毛片待剪／新片未排程／新片已排程／舊片。"},
  {oc:"odAdd",           title:"排入這一天", text:"把選好的影片排到這一天。還沒播過的＝設定它的預排上片日（沒剪完也可以先排）；舊片＝排成重播。"},
  {oc:"openDay",         title:"打開這一天", text:"查看這天要上的影片、調整上片日，或把別支影片排進來。"},
  {oc:"clockOutReport",  title:"下班匯報", text:"下班前按這裡，會列出今天完成／未完成的工作並打卡下班。"},
  {oc:"reviewVid",       title:"老闆娘審核", text:"通過或退回這支影片；退回會回到剪輯的今日工作。"},
  {oc:"delVideo",        title:"刪除影片", text:"把這支影片移到「回收桶」（軟刪除）；管理員可在回收桶復原或永久刪除。"},
  {oc:"createTask",      title:"新增工作項目", text:"把今天要做的事加進上班計畫，做完填回報狀況再打勾完成。"},
  {oc:"calMove",         title:"切換月份", text:"看上個月／下個月的排程。"},
  {oc:"copyStr",         title:"複製導購連結", text:"按一下複製這個平台的帶 UTM 導購連結，貼到貼文就能追成效。"},
  {sel:"#nav button",    title:"功能分頁", text:"切換主要畫面：上班計畫、社群媒體月排程、影片庫等。"},
  {sel:"#vid_q",         title:"搜尋影片", text:"輸入編號、片名或剪輯師名字，即時篩選下面清單。"},
  {sel:"#tutBtn",        title:"新手教學", text:"目前在教學模式：把游標停在任何按鈕或欄位上看說明；再按一次即可關閉。"},
  {sel:'input[type="date"]', title:"改上片日", text:"選日期即更新這支影片的預排上片日。"},
];
function tutMatchEl(target, r){
  if(r.sel){ return target.closest(r.sel); }
  if(r.oc){ let n=target; while(n && n!==document.body){ const oc=(n.getAttribute&&n.getAttribute("onclick"))||""; if(oc.indexOf(r.oc)>=0) return n; n=n.parentElement; } }
  return null;
}
function tutLabelFor(el){
  let p=el.previousElementSibling;
  while(p){ if(p.tagName==="LABEL") return (p.textContent||"").trim(); if(["INPUT","SELECT","TEXTAREA"].includes(p.tagName)) break; p=p.previousElementSibling; }
  const cl=el.closest("label"); if(cl) return (cl.textContent||"").trim();
  const row=el.closest(".row,.grid>div"); if(row){ const pr=row.previousElementSibling; if(pr&&pr.tagName==="LABEL") return (pr.textContent||"").trim();
    const inner=row.querySelector("label"); if(inner) return (inner.textContent||"").trim(); }
  return "";
}
function tutResolve(target){
  for(const r of TUT_RULES){ const m=tutMatchEl(target,r); if(m) return {el:m, title:r.title, text:r.text}; }
  const act=target.closest('button,a[href],a[onclick],.vtab,[data-tab],input,select,textarea,td[onclick]');
  if(!act) return null;
  if(["INPUT","SELECT","TEXTAREA"].includes(act.tagName)){
    const t=tutLabelFor(act)||act.getAttribute("placeholder")||act.getAttribute("title")||"輸入欄位";
    return {el:act, title:"填寫欄位", text:t};
  }
  const ttl=act.getAttribute("title");
  const txt=(act.textContent||"").replace(/\s+/g," ").trim().slice(0,40);
  return {el:act, title:(txt||"按鈕"), text:(ttl||("點這個會執行："+(txt||"動作")))};
}
function toggleTutorial(){
  TUT_ON=!TUT_ON;
  const b=document.getElementById("tutBtn"), ban=document.getElementById("tutBanner");
  document.body.classList.toggle("tut",TUT_ON);
  if(b) b.classList.toggle("on",TUT_ON);
  if(TUT_ON){ if(ban){
    // 橫幅上直接放一顆關閉鍵：這是教學模式裡最好找、也最不會被擋到的出口。
    // 只寫「再按一次教學關閉」不夠 —— 那顆藏在齒輪選單裡，找不到的人就卡住了。
    // 文字寫短一點，關閉鍵才跟它同一行 —— 被擠到第二行的按鈕看起來像另一件事
    ban.innerHTML='<span>教學模式：把游標停在任何按鈕上看說明（點下去不會真的執行）</span>'
      + '<button id="tutOff" onclick="toggleTutorial()">關閉教學</button>';
    ban.classList.remove("hidden"); } }
  else { if(ban) ban.classList.add("hidden"); tutHide(); }
}
function tutHide(){ const tip=document.getElementById("tutTip"); if(tip) tip.classList.add("hidden"); if(TUT_CUR){ TUT_CUR.classList.remove("tut-hl"); TUT_CUR=null; } clearTimeout(TUT_TIMER); }
function tutShowFor(target){
  const tip=document.getElementById("tutTip"); if(!tip) return;
  const r=tutResolve(target); if(!r){ tutHide(); return; }
  if(TUT_CUR && TUT_CUR!==r.el) TUT_CUR.classList.remove("tut-hl");
  TUT_CUR=r.el; r.el.classList.add("tut-hl");
  tip.innerHTML="<b>"+esc(r.title)+"</b>"+esc(r.text);
  tip.classList.remove("hidden");
  const rect=r.el.getBoundingClientRect(), tw=tip.offsetWidth, th=tip.offsetHeight;
  let top=rect.bottom+8, left=rect.left;
  if(top+th>window.innerHeight-8) top=Math.max(8, rect.top-th-8);
  if(left+tw>window.innerWidth-8) left=window.innerWidth-tw-8;
  if(left<8) left=8;
  tip.style.top=top+"px"; tip.style.left=left+"px";
}
document.addEventListener("mouseover", function(e){ if(!TUT_ON) return; clearTimeout(TUT_TIMER); const t=e.target; TUT_TIMER=setTimeout(()=>tutShowFor(t),280); });
document.addEventListener("mouseleave", function(){ if(TUT_ON) tutHide(); });
document.addEventListener("click", function(e){ if(!TUT_ON) return;
  // ⚠️ 出口一定要放行，而且是「整條路」都要放行。
  // 原本只放行 #tutBtn，但那顆在齒輪選單裡 —— 齒輪自己也是 button，一樣被擋掉，
  // 選單根本打不開，於是教學模式**開了就關不掉**（回報：新手教學按了以後關不掉）。
  // 現在放行：關閉鍵、齒輪、整個齒輪選單、以及底部橫幅上的關閉鍵。
  if(e.target.closest("#tutBtn, #tutOff, #hgearBtn, .hmenu")) return;
  const act=e.target.closest('button,a,input,select,textarea,.vtab,[data-tab],td[onclick]');
  if(!act) return;
  e.preventDefault(); e.stopPropagation();
  tutShowFor(e.target);
}, true);
// 再給一條退路：按 Esc 直接離開教學模式（滑鼠點不到的時候至少鍵盤救得回來）
document.addEventListener("keydown", function(e){ if(TUT_ON && e.key==="Escape") toggleTutorial(); });

// ===================================================================
// v262（老闆指定）：影片重排小工具
// ===================================================================
// 老闆：「我要做一個影片重排小工具，他要可視化，用多種方式，也可用拖拉，
// 也可用多選，也可以依照關鍵字分類排（例：家庭類、已拍完、未上片，
// 重新分配到每個星期五，範圍是多大），然後也可以交換時間，用拉的，
// 也可以選，把剩下的隨機排，然後可以用多種排法，也可以用建議」。
// 只給 Regina、Vito、管理員看得到（老闆指定），其他人看不到這個分頁。
//
// 做法：草稿模式（grill-me 確認過）——打開工具時把目前的排程拉一份快照，
// 所有拖拉／交換／分配／隨機排／建議都只改這份草稿，畫面上看得到「改了
// 什麼」，按「套用」才真的寫回 Firestore（全公司會看到），而且套用前
// 有異動對照表（舊→新）。AI 建議（真的呼叫 Claude API）需要一個不會
// 把金鑰暴露在這個公開前端的後端代理，目前還沒有，先用規則排一版
// 預設的；等老闆那邊設好 Cloudflare Worker，「建議」按鈕再接上去
// （串接的位置寫在 reschSuggest 裡）。
function canResch(){ return !VIEW_AS && (isOwner() || ["Regina","Vito"].includes(currentUser())); }
// 這個工具裡顯示片名一律不要帶編號／篇號（vidTitle 會自動加 vidCode 前綴，
// 老闆：排的時候只看片名，數字沒意義反而分心）——只有寫進操作紀錄（logA）
// 那種內部留底的地方才留編號方便查，畫面上一律用這支。
function reschTitle(v){ return vidName(v); }
// 老闆：「加一些彩色，底色或框，讓我可以快速看出狀態」——底色用全站既有的
// 流量型／代理招商／寵粉配色（跟其他頁面一致，不是另外發明一套），
// 急件再疊加一條跟待辦清單同一套的紅色左框，兩個可以同時出現。
function reschStatusClasses(v){
  const t=vidType(v);
  let cls = t==="代理招商" ? " resch-t-biz" : t==="寵粉" ? " resch-t-sell" : " resch-t-traffic";
  if(isUrgent(v)) cls+=" resch-urgent";
  return cls;
}
// 工具管的範圍：台灣源片（中文、一創）、還沒真的上片。二創殼不排（老闆：「就留重排新片就好了」）
// （已經上片的就不用再「重排」了，那是已經發生過的事），而且一定要「已經拍完」——
// 老闆：「未拍的不要進來」，毛片都還沒有，排日期沒有意義，也容易跟真正能上片的片搞混。
// ⚠️ 排程日期已經過去的片＝已經播出，一律不進來。
//    實際上片後沒有人會回來把 stage 改成「已上片」（大多停在「已完成」），只看 stage 的話，
//    歷年播過的幾百支全部會被當成「還沒上片的新片」（正式資料曾經算出 886 支），
//    按「全部拿掉」再套用就會把歷史排程整個清空。所以用「排的日期 < 今天」當已播出的判斷。
// 「這支片播出了沒」全工具只有這一個判斷（進不進池子、套用時跳不跳過都問它）：
//   階段是「已上片」，或正式排程的日期已經過去。
// ⚠️ 不能用 isPublished()、也不能看 v.published：剪完按「完成」時系統會同時寫
//    stage:"已完成" + published:true，那只是「成品好了」。認了它，排在未來的片幾乎全部會被當成已播。
function reschIsDone(v){ return !!(v && (v.stage==="已完成" || v.stage==="已上片" || v.published===true)); }   // 成品好了
// 播出了＝階段「已上片」，或成品好了而且排的日期已經過去。
// 排的日期過了、但成品根本還沒好（剪輯太慢或忘了）→ 不算播出，見 reschIsOverdue。
function reschIsAired(v){ return !!(v && (v.stage==="已上片" || (reschIsDone(v) && v.scheduledDate && v.scheduledDate<today))); }
// 逾期沒上：早就排了日期，日期已過，成品卻還沒好。老闆：「已經排上去還沒有剪完那種…這個都要拿回來重排」
function reschIsOverdue(v){ return !!(v && v.scheduledDate && v.scheduledDate<today && !reschIsDone(v) && v.stage!=="已上片"); }
// 起排日：老闆：「從下禮拜三開始，隔三天」——今天起算往後 3 天才是第一個可以排的日子（今天週日 → 週三）。
// 起排日之前（今天～起排日前一天）已經排好的片不動、也不進工具，那幾天照原本的上。
const RESCH_LEAD_DAYS=3;
function reschStartDate(){ return RESCH ? RESCH.from : addDaysStr(today, RESCH_LEAD_DAYS); }
// 這支片工具不碰：已播出，或排在起排日之前（逾期沒上的例外，要拿回來）。
function reschIsLocked(v){ return reschIsAired(v) || !!(v && v.scheduledDate && v.scheduledDate<reschStartDate() && !reschIsOverdue(v)); }
// 一支片在草稿裡的起點：逾期沒上的當成「還沒排」（回到待排），其他照正式排程。
function reschBaseOf(v){ return reschIsOverdue(v) ? {scheduledDate:null, publishTime:""} : {scheduledDate:v.scheduledDate||null, publishTime:v.publishTime||""}; }
// 畫一次畫面會問很多次「池子裡有誰」「某天排了幾支」，答案在同一次畫面裡不會變——
// 用 reschWithMemo 包住畫面，裡面每個問題只算一次；沒包（按鈕動作、測試直接呼叫）就每次現算。
let RESCH_MEMO=null;
function reschMemo(key, fn){ if(!RESCH_MEMO) return fn(); return (key in RESCH_MEMO) ? RESCH_MEMO[key] : (RESCH_MEMO[key]=fn()); }
function reschWithMemo(fn){ const outer=RESCH_MEMO; RESCH_MEMO=outer||{}; try{ return fn(); } finally{ RESCH_MEMO=outer; } }
function reschPool(){
  return reschMemo("pool", ()=>(STATE.videos||[]).filter(v=> v && !v.deleted && !reschIsLocked(v) && vidShot(v)
    && isSourceVid(v) && zoneOfVideo(v)==="tw"));
}
// 快選的 1~7（週一…週日）對到 Date.getDay() 的 0~6（日…六）
const RESCH_WD_MAP=[1,2,3,4,5,6,0];
// 草稿裡某一天排了幾支（全部影片合計）；exceptId＝不把這一支自己算進去（拖拉時用）
function reschDayCounts(){ return reschMemo("dayCounts", ()=>{ const m={}; Object.values(RESCH.draft).forEach(x=>{ if(x.scheduledDate) m[x.scheduledDate]=(m[x.scheduledDate]||0)+1; }); return m; }); }
function reschCountOn(ds, exceptId){
  if(!RESCH || !ds) return 0;
  let n=reschDayCounts()[ds]||0;
  if(exceptId && RESCH.draft[exceptId] && RESCH.draft[exceptId].scheduledDate===ds) n--;
  return n;
}
// ⚠️ 日期字串的加減一律用 UTC 算（"…T00:00:00Z" + setUTCDate + toISOString）。
//    原本用本地時間建日期、再用 toISOString（UTC）轉回字串：在台灣（UTC+8）本地午夜是前一天 16:00 UTC，
//    結果「+0 天」變成前一天、「+1 天」還是同一天、「+7 天」只加 6 天——快選會排到錯的星期幾、看板每週對不齊。
//    測試機是 UTC 所以一直沒抓到；tests/smoke-v262-tz.js 會在台灣時區再跑一次。
function addDaysStr(ds, n){ const d=new Date(ds+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
function reschDateRange(from, to){ const out=[]; let d=from, guard=0;
  while(d<=to && guard<400){ out.push(d); d=addDaysStr(d,1); guard++; } return out; }
function reschWd(ds){ return new Date(ds+"T00:00:00Z").getUTCDay(); }   // 0=日...6=六，對應 weekdayZh 的索引
// 自動排程時，被排的上片時間預設五點、六點、七點（同一天第 1/2/3 支依序套用）。
// 使用者自己手動改過的時間不會被蓋掉——只有「新排進去、之前沒時間」才套這個預設。
const RESCH_TIME_SLOTS=["05:00","06:00","07:00"];
// 那一天還沒被用掉的第一個時段（05→06→07）；三個都有人用了才照支數輪。exceptId＝不算它自己。
function reschTimeForSlot(ds, exceptId){
  if(!RESCH) return "";
  const used=new Set(Object.keys(RESCH.draft).filter(k=>k!==exceptId && RESCH.draft[k].scheduledDate===ds).map(k=>RESCH.draft[k].publishTime));
  const free=RESCH_TIME_SLOTS.find(t=>!used.has(t));
  return free || RESCH_TIME_SLOTS[reschCountOn(ds, exceptId) % RESCH_TIME_SLOTS.length];
}
// 把一支片排到 ds 時該用什麼上片時間：
//   本來就有排日期（只是換天）→ 保留它原本的時間；
//   本來沒排（從待排排進來）→ 一律給 05/06/07 的預設。
// ⚠️ 不能寫成「它有時間就沿用」：沒排日期的片身上常留著建檔時的預設 10:00，
//    沿用的話同一天三支新片會全部 10:00（正式資料實測），老闆要的五點／六點／七點根本沒套到。
function reschTimeFor(id, ds){
  const cur=RESCH.draft[id]||{};
  return (cur.scheduledDate && cur.publishTime) ? cur.publishTime : reschTimeForSlot(ds, id);
}
// 開著工具的時候，別人把某支片改成「已拍完」或新增了片，它會即時同步進來變成池子的一員，
// 但草稿快照裡沒有它——不補的話整頁會直接壞掉（讀不到它的草稿）。每次畫畫面前補上：
// 用它現在的正式排程當基準，所以不會憑空多出異動。
function reschSyncPool(){
  if(!RESCH) return;
  reschPool().forEach(v=>{ if(!RESCH.draft[v.id]){
    RESCH.orig[v.id]=reschBaseOf(v); RESCH.draft[v.id]=reschBaseOf(v); } });
}

let RESCH=null;
// 打開工具：拉一份草稿快照。一打開不會自動排任何片——新片留給「排新片快選」
// （點星期幾、自己的每日上限 1~3）自己排。
//
// 重複打開（例如切分頁又切回來）不會弄丟正在改的草稿，只有明確按「重新載入」才會真的放棄重來。
function reschOpen(){
  if(!canResch()) return;
  if(RESCH) return;
  const pool=reschPool();   // 這時 RESCH 還是 null，reschStartDate() 會用「今天＋3 天」
  const orig={}; pool.forEach(v=>{ orig[v.id]=reschBaseOf(v); });
  const start=reschStartDate();
  RESCH={ from:start, to:addDaysStr(start,89),   // 從起排日起 90 天
    tagFilter:new Set(), dateFilter:"all", filtersOpen:false,   // 關鍵字/排程狀態篩選預設收起來，不佔版面
    selected:new Set(), weekdays:new Set(), capacity: +((STATE.settings||{}).dailyTarget)||4,
    week:0,          // 看板一次只看一週（從今天那一週算第 0 週），按上一週／下一週換
    newCapacity:1,   // 「排新片」快選區自己的每日上限，預設 1，跟整體的 capacity 分開算
    newPickView:"card",   // 排新片快選的顯示方式：card＝有封面（預設），list＝條列式（看不到封面）
    draft:JSON.parse(JSON.stringify(orig)), orig };
}
function reschReload(){ RESCH=null; reschOpen(); render(); }
function reschSetRange(from,to){ if(!RESCH) return; if(from) RESCH.from=from; if(to) RESCH.to=to; render(); }
// 改起排日：不能早於明天。往後挪之後，落在新起排日之前的草稿日期一律退回待排（那幾天不排了）；
// 因此變成「工具不碰」的片（原本就排在那幾天）還原成正式排程。
function reschSetStart(d){
  if(!RESCH || !d) return;
  const min=addDaysStr(today,1);
  if(d<min){ toast("最早只能從明天開始排",true); d=min; }
  RESCH.from=d; RESCH.to=addDaysStr(d,89); RESCH.week=0; RESCH.undoStack=[]; RESCH.clearBackup=null;
  const inPool=new Set(reschPool().map(v=>v.id));
  Object.keys(RESCH.draft).forEach(id=>{
    if(!inPool.has(id)){ if(RESCH.orig[id]) RESCH.draft[id]=JSON.parse(JSON.stringify(RESCH.orig[id])); return; }
    const x=RESCH.draft[id]; if(x.scheduledDate && x.scheduledDate<d) RESCH.draft[id]={scheduledDate:null, publishTime:""};
  });
  reschSyncPool();
  render();
}
function reschToggleTag(t){ if(!RESCH) return; if(RESCH.tagFilter.has(t)) RESCH.tagFilter.delete(t); else RESCH.tagFilter.add(t); render(); }
function reschSetDateFilter(v){ if(!RESCH) return; RESCH.dateFilter=v; render(); }
function reschToggleFiltersOpen(){ if(!RESCH) return; RESCH.filtersOpen=!RESCH.filtersOpen; render(); }
function reschSetNewPickView(v){ if(!RESCH) return; RESCH.newPickView=v; render(); }
function reschToggleWd(n){ if(!RESCH) return; n=+n; if(RESCH.weekdays.has(n)) RESCH.weekdays.delete(n); else RESCH.weekdays.add(n); render(); }
function reschSetCapacity(n){ if(!RESCH) return; RESCH.capacity=Math.max(1,+n||1); render(); }
function reschToggleSel(id){ if(!RESCH) return; if(RESCH.selected.has(id)) RESCH.selected.delete(id); else RESCH.selected.add(id); render(); }
function reschClearSel(scope){
  if(!RESCH) return;
  if(!scope){ RESCH.selected.clear(); render(); return; }
  reschFilteredPool(scope).forEach(v=>RESCH.selected.delete(v.id));
  render();
}
// 拿掉排程：選取的影片清空日期（回到「未排日期」欄），之後再用分配/隨機/建議重排。
// 大量重排的標準流程是「先拿掉、再排」，不是逐支改——這支就是那個「拿掉」。
function reschUnschedule(){
  if(!RESCH) return;
  const ids=Array.from(RESCH.selected);
  if(!ids.length){ toast("先選影片（打勾）",true); return; }
  ids.forEach(id=>{ if(RESCH.draft[id]) RESCH.draft[id]={scheduledDate:null, publishTime:""}; });
  toast(`已把 ${ids.length} 支清空日期，回到「未排日期」`);
  render();
}
// ------- 排新片快選（一張卡＋週一～週日 1~7 按鈕）-------
// 只排「新片」（不含二創殼），每天上限是自己獨立的一個數字（newCapacity），
// 跟整體工具的「每天上限」分開算，預設 1 支，老闆可以自己調整（例如改 2）。
//
// 老闆：「舊片是分開的，先排完新片，再來排舊片」——「舊片」是指標籤裡
// 有「舊片」字樣的（例如「2025年大流量舊片」），這些重新拿出來上架的
// 舊片不算進「排新片快選」，不然新舊混在一起沒辦法先排完新片再處理舊片。
// 這些舊片還是在整體池子（reschPool）裡，留給「二創／批次操作設定」
// 那邊的篩選器（勾舊片的標籤）＋「看板＋批次操作」處理。
// 「全部拿掉，從頭排」（老闆：「我怎麼一開始就滿六週？我不是要拉掉，全部重排嗎？」）
// 一打開時「滿幾週」是因為正式排程裡本來就排了新片。這顆按鈕把草稿裡所有新片的日期清掉、
// 全部回到快選，從空的開始排。只動草稿、不問確認；舊片不動；按錯可以「還原」。
function reschNewScheduled(){ return RESCH ? reschNewPool().filter(v=>RESCH.draft[v.id] && RESCH.draft[v.id].scheduledDate) : []; }
function reschClearAllNew(){
  if(!RESCH) return;
  reschSyncPool();
  const list=reschNewScheduled();
  if(!list.length){ toast("新片目前都沒有排日期",true); return; }
  // 不跳確認視窗：這只是草稿（老闆：「這個是草稿，有什麼好提醒的？要真的替換再提醒」），
  // 確認留給真的寫進正式排程的「套用」；按錯有「還原成清空之前」。
  RESCH.clearBackup={};
  list.forEach(v=>{ RESCH.clearBackup[v.id]=Object.assign({}, RESCH.draft[v.id]); RESCH.draft[v.id]={scheduledDate:null, publishTime:""}; });
  RESCH.undoStack=[];
  toast(`已拿掉 ${list.length} 支新片的日期，可以從頭排了`);
  render();
}
function reschRestoreCleared(){
  if(!RESCH || !RESCH.clearBackup) return;
  Object.keys(RESCH.clearBackup).forEach(id=>{ if(RESCH.draft[id]) RESCH.draft[id]=RESCH.clearBackup[id]; });
  RESCH.clearBackup=null; RESCH.undoStack=[];
  toast("已還原成清空之前的樣子");
  render();
}
function reschIsOldRecycled(v){ return videoTagsOf(v).some(t=>String(t||"").includes("舊片")); }
function reschSetNewCapacity(n){ if(!RESCH) return; RESCH.newCapacity=Math.min(3,Math.max(1,+n||1)); render(); }
function reschNewPool(){ return reschMemo("newPool", ()=>reschPool().filter(v=>!isRemake(v) && !reschIsOldRecycled(v))); }
function reschNewCandidates(){
  if(!RESCH) return [];
  return reschNewPool().filter(v=>!(RESCH.draft[v.id]||{}).scheduledDate);
}
function reschNewCountOf(ds){
  if(!RESCH) return 0;
  const m=reschMemo("newDayCounts", ()=>{ const c={}; reschNewPool().forEach(v=>{ const d=(RESCH.draft[v.id]||{}).scheduledDate; if(d) c[d]=(c[d]||0)+1; }); return c; });
  return m[ds]||0;
}
// 這個星期幾目前排到第幾週了（給排的人即時看，選哪天比較空）：
// 從範圍內第一個這個星期幾開始算，連續被排滿（新片上限）了幾週；
// 回傳 0 代表最近那一次都還有空，不是 0 代表前面幾週都滿了，下一個空檔在「這個數字+1」週。
function reschWeekdayProgress(wdNum){
  if(!RESCH) return 0;
  const wd=RESCH_WD_MAP[(+wdNum)-1]; if(wd===undefined) return 0;
  let d=RESCH.from, guard=0;
  while(reschWd(d)!==wd && guard<7){ d=addDaysStr(d,1); guard++; }
  let week=0, loops=0;
  while(d<=RESCH.to && loops<60){
    if(reschNewCountOf(d)<RESCH.newCapacity) break;
    week++; d=addDaysStr(d,7); loops++;
  }
  return week;
}
// 點卡片上的 1~7（週一～週日）：立刻排進範圍內「這個星期幾」最近的一天；
// 那天新片額滿了就自動捲到下一週同一天，一路找到有空額為止（先點的人先拿到比較近的日子）。
function reschQuickPick(id, wdNum){
  if(!RESCH || !RESCH.draft[id]) return;
  const wd=RESCH_WD_MAP[(+wdNum)-1]; if(wd===undefined) return;
  let d=RESCH.from, guard=0;
  while(reschWd(d)!==wd && guard<7){ d=addDaysStr(d,1); guard++; }
  let landed=null; guard=0;
  while(d<=RESCH.to && guard<60){
    if(reschNewCountOf(d)<RESCH.newCapacity){ landed=d; break; }
    d=addDaysStr(d,7); guard++;
  }
  if(landed==null){ toast("這個星期幾在範圍內都排滿了",true); return; }
  reschPushUndo(id);   // 按太快也能叫回來
  RESCH.draft[id]={scheduledDate:landed, publishTime:reschTimeFor(id, landed)};
  closeModal();
  render();
}
// 快選的「復原」：記住最近幾次點擊前的狀態，最多留 5 筆，按太快可以叫回來
function reschPushUndo(id){
  if(!RESCH) return;
  if(!RESCH.undoStack) RESCH.undoStack=[];
  RESCH.undoStack.push({ id, prev: Object.assign({}, RESCH.draft[id]) });
  if(RESCH.undoStack.length>5) RESCH.undoStack.shift();
}
function reschUndoQuickPick(){
  if(!RESCH || !RESCH.undoStack || !RESCH.undoStack.length){ toast("沒有可以復原的動作了",true); return; }
  const last=RESCH.undoStack.pop();
  RESCH.draft[last.id]=last.prev;
  toast(`已復原「${esc(reschTitle(vid(last.id)))}」`);
  render();
}
// 卡片太長的片名／要看文案：點卡片本身打開大圖＋完整片名＋文案，裡面一樣可以點 1~7
function reschOpenPickDetail(id){
  const v=vid(id); if(!v) return;
  const cv=hasCover(v) ? `<img src="${esc(coverUrl(v))}" alt="" style="width:220px;max-width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:8px;display:block;margin:0 auto">`
                       : `<div style="width:220px;max-width:100%;aspect-ratio:9/16;border-radius:8px;background:var(--line);display:flex;align-items:center;justify-content:center;font-size:14px;margin:0 auto" class="muted">沒做封面</div>`;
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">
    ${cv}
    <h3 style="margin-top:10px">${esc(reschTitle(v))}</h3>
    ${v.videoCopy?`<p style="font-size:13px;white-space:pre-wrap">${esc(v.videoCopy)}</p>`:'<p class="muted" style="font-size:13px">（沒有文案）</p>'}
    <div class="muted" style="font-size:12px;margin:8px 0 6px">點星期幾就排進去（1～5＝週一～週五）：</div>
    <div class="resch-wdbtns resch-wd7">${RESCH_WD_LABELS.map((w,i)=>`<button type="button" class="resch-wdbtn${i>=5?' we':''}" onclick="reschQuickPick('${esc(jsEsc(id))}',${i+1})">${w}</button>`).join("")}</div>
    <div class="row" style="margin-top:14px"><button class="btn sec sm" onclick="closeModal()">關閉</button></div>
  </div></div>`;
}
// 篩選後「可以操作的池子」——依關鍵字（標籤）、排程狀態兩個維度篩
// （拍攝狀態不用篩了：reschPool() 一律只放「已經拍完」的片，未拍的根本不會進來）。
// scope: 不給就是全部；"remake" 只要二創殼；"new" 只要非二創（新片＋舊片）——
// 老闆：「二創的不要放在一起，多一頁來做」，兩頁各自只看自己那一半。
function reschFilteredPool(scope){
  if(!RESCH) return [];
  return reschMemo("filtered:"+(scope||""), ()=>reschPool().filter(v=>{
    if(scope==="remake" && !isRemake(v)) return false;
    if(scope==="new" && isRemake(v)) return false;
    if(RESCH.tagFilter.size && !videoTagsOf(v).some(t=>RESCH.tagFilter.has(t))) return false;
    const d=(RESCH.draft[v.id]||{}).scheduledDate;
    if(RESCH.dateFilter==="scheduled" && !d) return false;
    if(RESCH.dateFilter==="unscheduled" && d) return false;
    return true;
  }));
}
function reschSelectAllFiltered(scope){ if(!RESCH) return; reschFilteredPool(scope).forEach(v=>RESCH.selected.add(v.id)); render(); }
// 單支拖拉／點選改日期（看板上一格一格放）。清空日期（ds 空字串/null）不受上限限制。
function reschSetDate(id, ds){ if(!RESCH || !RESCH.draft[id]) return;
  const t = ds ? reschTimeFor(id, ds) : "";
  RESCH.draft[id]={scheduledDate:ds||null, publishTime:t}; render(); }
function reschDragStart(e,id){ e.dataTransfer.setData("text/plain", id); }
// 拖拉放到看板的某一天：那天還沒滿就直接放進去；已經滿了（到上限）就跳出選擇——
// 要跟其中一支「對換」日期，還是這天「多排一支」（允許超過上限，是老闆自己決定要硬塞）。
function reschDrop(e, ds){
  e.preventDefault();
  const id=e.dataTransfer.getData("text/plain"); if(!id || !RESCH || !RESCH.draft[id]) return;
  if(!ds){ reschSetDate(id, ds); return; }   // 拖回「未排日期」欄，一定放得進去
  if(RESCH.draft[id].scheduledDate===ds){ reschSetDate(id, ds); return; }   // 放回原本那天
  reschPlaceOrAsk(id, ds);
}
// 把一支片放到某一天：那天（不算它自己）還沒到上限就直接放，滿了就問「對換」還是「多排一支」
function reschPlaceOrAsk(id, ds){
  if(reschCountOn(ds, id)<RESCH.capacity) reschSetDate(id, ds); else reschOpenDropConflict(id, ds);
}
// 已經到上限時的選擇視窗：對換 or 多排一支
function reschOpenDropConflict(id, ds){
  const occ=Object.keys(RESCH.draft).filter(k=>k!==id && RESCH.draft[k].scheduledDate===ds);
  const rows=occ.map(oid=>{ const v=vid(oid);
    return `<div class="row" style="justify-content:space-between;align-items:center;margin-top:6px;gap:8px;flex-wrap:nowrap">
      <span style="font-size:13px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(reschTitle(v))}</span>
      <button class="btn sec sm" style="white-space:nowrap;flex:none" onclick="reschSwapWith('${esc(jsEsc(id))}','${esc(jsEsc(oid))}')">跟這支對換</button>
    </div>`; }).join("");
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">
    <h3>${esc(ds)} 已經排了 ${occ.length} 支（上限 ${RESCH.capacity}）</h3>
    <p class="muted" style="font-size:13px">要跟哪一支對換日期？還是這天多排一支（超過上限）？</p>
    ${rows}
    <div class="row" style="margin-top:14px;gap:8px">
      <button class="btn sm" onclick="reschForcePlace('${esc(jsEsc(id))}','${esc(jsEsc(ds))}')">這天多排一支（超過上限）</button>
      <button class="btn sec sm" onclick="closeModal()">取消</button>
    </div>
  </div></div>`;
}
function reschSwapWith(idA, idB){
  if(!RESCH || !RESCH.draft[idA] || !RESCH.draft[idB]) return;
  const a=RESCH.draft[idA], b=RESCH.draft[idB];
  RESCH.draft[idA]={scheduledDate:b.scheduledDate, publishTime:b.publishTime};
  RESCH.draft[idB]={scheduledDate:a.scheduledDate, publishTime:a.publishTime};
  closeModal(); render();
}
function reschForcePlace(id, ds){
  if(!RESCH || !RESCH.draft[id]) return;
  RESCH.draft[id]={scheduledDate:ds, publishTime:reschTimeFor(id, ds)};
  closeModal(); render();
}
// 依星期重新分配：選取的影片，依序塞進日期範圍裡符合勾選星期、還沒額滿的那幾天。
// 塞不下的（整個範圍＋星期都滿了）會停下來告知，不會硬塞超過額度。
function reschAssignToWeekdays(){
  if(!RESCH) return;
  const ids=Array.from(RESCH.selected);
  if(!ids.length){ toast("先選影片（打勾）",true); return; }
  if(!RESCH.weekdays.size){ toast("先勾要排的星期幾",true); return; }
  const days=reschDateRange(RESCH.from, RESCH.to).filter(d=>RESCH.weekdays.has(reschWd(d)));
  if(!days.length){ toast("這個日期範圍裡沒有符合勾選星期的日子",true); return; }
  const countOf=reschCountOn;
  let di=0, placed=0;
  for(const id of ids){
    let tries=0, landed=null;
    while(tries<days.length){
      const cand=days[di%days.length]; di++;
      if(countOf(cand)<RESCH.capacity){ landed=cand; break; }
      tries++;
    }
    if(landed==null) break;
    RESCH.draft[id]={scheduledDate:landed, publishTime:reschTimeFor(id, landed)};
    placed++;
  }
  toast(placed<ids.length ? `排了 ${placed} 支，範圍＋星期已經滿了，剩下 ${ids.length-placed} 支沒排到` : `已分配 ${placed} 支到草稿裡`, placed<ids.length);
  render();
}
// 交換時間：剛好選兩支，互換彼此的上片日期／時間
function reschSwapTwo(){
  if(!RESCH) return;
  const ids=Array.from(RESCH.selected);
  if(ids.length!==2){ toast("要剛好選兩支才能交換時間",true); return; }
  const [a,b]=ids, da=RESCH.draft[a], db=RESCH.draft[b];
  RESCH.draft[a]={scheduledDate:db.scheduledDate, publishTime:db.publishTime};
  RESCH.draft[b]={scheduledDate:da.scheduledDate, publishTime:da.publishTime};
  render();
}
// 把選取的影片裡「還沒排日期」的那些，隨機塞進範圍內還有空額的日子
function reschRandomizeSelected(){
  if(!RESCH) return;
  const ids=Array.from(RESCH.selected).filter(id=>!RESCH.draft[id].scheduledDate);
  if(!ids.length){ toast("選取的裡面沒有還沒排日期的影片",true); return; }
  const days=reschDateRange(RESCH.from, RESCH.to);
  const countOf=reschCountOn;
  const shuffled=ids.slice().sort(()=>Math.random()-0.5);
  let placed=0;
  for(const id of shuffled){
    const open=days.filter(d=>countOf(d)<RESCH.capacity);
    if(!open.length) break;
    const d=open[Math.floor(Math.random()*open.length)];
    RESCH.draft[id]={scheduledDate:d, publishTime:reschTimeFor(id, d)};
    placed++;
  }
  toast(placed<ids.length ? `隨機排了 ${placed} 支，範圍已經滿了，剩下 ${ids.length-placed} 支沒排到` : `已隨機排好 ${placed} 支`, placed<ids.length);
  render();
}
// 規則排法的核心（不 toast、不 render），給「開工具自動預排」用：
// 急件優先、同一天盡量不同類型（流量型／寵粉／代理招商輪流），由早到晚的空額依序塞。
// v262 原本還有一顆「建議排法」按鈕重複呼叫這支，老闆說暫時不接真的 AI
// 留著也沒用，已經拿掉——開工具那一輪自動預排用的就是這套規則，效果一樣。
function reschPlaceCore(candidates){
  if(!RESCH || !candidates.length) return {placed:0, total:0};
  const byType={};
  candidates.forEach(v=>{ const t=vidType(v); (byType[t]=byType[t]||[]).push(v); });
  Object.values(byType).forEach(arr=>arr.sort((a,b)=>(isUrgent(b)?1:0)-(isUrgent(a)?1:0)));
  const order=[]; let more=true;
  while(more){ more=false; for(const t of Object.keys(byType)){ const arr=byType[t]; if(arr.length){ order.push(arr.shift()); more=true; } } }
  const days=reschDateRange(RESCH.from, RESCH.to);
  const countOf=reschCountOn;
  let placed=0;
  for(const v of order){
    const open=days.filter(d=>countOf(d)<RESCH.capacity);
    if(!open.length) break;
    RESCH.draft[v.id]={scheduledDate:open[0], publishTime:reschTimeFor(v.id, open[0])};
    placed++;
  }
  return {placed, total:order.length};
}
// 異動：草稿跟套用前最後一次基準（orig）比，只列真的有改的。
// scope 同 reschFilteredPool：不給＝全部，"remake"＝只看二創，"new"＝只看新片＋舊片。
function reschDiff(scope){
  if(!RESCH) return [];
  const out=[];
  Object.keys(RESCH.draft).forEach(id=>{
    const o=RESCH.orig[id], d=RESCH.draft[id]; if(!o) return;
    if(scope){ const v=vid(id); if(!v) return; if(scope==="remake" && !isRemake(v)) return; if(scope==="new" && isRemake(v)) return; }
    if(o.scheduledDate!==d.scheduledDate || o.publishTime!==d.publishTime) out.push({id, before:o, after:d});
  });
  return out;
}
function reschDiscard(scope){
  if(!RESCH) return;
  if(scope!=="remake"){ RESCH.clearBackup=null; RESCH.undoStack=[]; }   // 草稿都丟了，「還原清空」「復原上一步」也跟著失效
  if(!scope){ RESCH.draft=JSON.parse(JSON.stringify(RESCH.orig)); render(); return; }
  reschDiff(scope).forEach(d=>{ RESCH.draft[d.id]=JSON.parse(JSON.stringify(RESCH.orig[d.id])); });
  render();
}
// 草稿可能開了好幾天才按套用，這段時間裡有些片可能已經上片、或草稿排的日期
// 已經過了——這種「過期」的異動不該被推到正式排程（不論開草稿的這幾天裡
// 排了多少天，套用時一律只送「還沒過期」的那幾支，過期的留著不動，等使用者
// 自己決定要不要重排）。
function reschIsExpired(d){
  const v=vid(d.id);
  if(!v || reschIsAired(v)) return true;   // 這段期間已經播出了（判斷規則見 reschIsAired）
  if(d.after.scheduledDate && d.after.scheduledDate<today) return true;   // 排的日期已經過去了
  return false;
}
// 套用：只把真的有改的那幾支寫回去（updateMask 精神——只動 scheduledDate／
// publishTime 這兩格），過期的異動自動跳過不送；套用完把目前結果當成新的基準。
async function reschApply(scope){
  if(!RESCH) return;
  const diff=reschDiff(scope);
  if(!diff.length){ toast("沒有異動可以套用",true); return; }
  const applicable=diff.filter(d=>!reschIsExpired(d));
  const expiredN=diff.length-applicable.length;
  if(!applicable.length){ toast(`這 ${diff.length} 支異動都已經過期或上片了，沒有可以套用的`,true); return; }
  if(!confirm(`確定要套用 ${applicable.length} 支影片的排程異動？這是正式資料庫，全公司會看到新的排程。${expiredN?`\n\n（另外 ${expiredN} 支已經過期或上片，會自動跳過不送）`:""}`)) return;
  let ok=0, fail=0;
  for(const d of applicable){
    const v=vid(d.id); const label=`影片重新排程：${vidTitle(v)||d.id}　${d.before.scheduledDate||"未排"}→${d.after.scheduledDate||"未排"}`;
    const r=await write("PUT", `/api/videos/${d.id}`, {video:{scheduledDate:d.after.scheduledDate||null, publishTime:d.after.publishTime||""}}, null);
    try{ logA(label, "videos/"+d.id); }catch(e){}
    if(r!==false) ok++; else fail++;
  }
  if(scope!=="remake") RESCH.clearBackup=null;   // 套用之後就是新的正式排程，不能再「還原成清空之前」
  // 過期的那幾支維持原本的 orig（不當成已套用），其餘才推進新基準，
  // 下次異動清單還會繼續顯示那些過期的（提醒使用者要處理）。
  applicable.forEach(d=>{ if(RESCH.orig[d.id]) RESCH.orig[d.id]=JSON.parse(JSON.stringify(RESCH.draft[d.id])); });
  toast(fail ? `已套用 ${ok} 支，${fail} 支失敗（請檢查網路後重開工具再試）${expiredN?`，${expiredN} 支過期已跳過`:""}`
             : `已套用 ${ok} 支排程異動${expiredN?`，${expiredN} 支過期已跳過`:""}`, fail>0);
  render();
}
// 老闆：「異動清單也沒有義意了，我們就全部重排了，一定全不一樣」——
// 全部重排的情況下，逐支列出「原本→改成」沒有人會真的一行一行看。
// 改成只給一句話總結（總共幾支、幾支過期會跳過），安全網是套用當下
// window.confirm 跳出來的那句（講清楚幾支、寫進正式資料庫），不是靠這張表。
function reschDiffHTML(scope){
  const diff=reschDiff(scope);
  if(!diff.length) return `<p class="muted" style="font-size:13px;margin:0">還沒有改動。</p>`;
  const expiredN=diff.filter(reschIsExpired).length;
  return `<p style="font-size:13px;margin:0">草稿跟正式排程不一樣的有 <b>${diff.length}</b> 支。${expiredN?`其中 <b style="color:var(--red)">${expiredN}</b> 支已經過期或上片了，按「套用」時會自動跳過不送。`:""}</p>`;
}
// 快選按鈕上的字：老闆指定「1 2 3 4 5 六 日」（平日用數字、週末用國字，一眼分得出來）
const RESCH_WD_LABELS=["1","2","3","4","5","六","日"];
function reschWdBtnsHTML(id){
  return `<div class="resch-wdbtns">${RESCH_WD_LABELS.map((w,i)=>`<button type="button" class="resch-wdbtn${i>=5?' we':''}" aria-label="排到週${"一二三四五六日"[i]}" onclick="reschQuickPick('${esc(jsEsc(id))}',${i+1})">${w}</button>`).join("")}</div>`;
}
// ---- 看板一次看一週（老闆：「還要往右滑還是要選下一週，看不懂」）----
// 左邊固定是「待排的片」，右邊固定七欄＝週一到週日，上面「上一週／下一週」換週，不用橫向捲。
function reschWeekMonday(k){ let d=RESCH.from, g=0; while(reschWd(d)!==1 && g<7){ d=addDaysStr(d,-1); g++; } return addDaysStr(d, 7*(+k||0)); }
function reschWeekCount(){ let n=1; while(reschWeekMonday(n)<=RESCH.to && n<60) n++; return n; }
function reschSetWeek(k){ if(!RESCH) return; RESCH.week=Math.max(0, Math.min(reschWeekCount()-1, +k||0)); render(); }
// 把卡片拖到「上一週／下一週」按鈕上＝同一個星期幾、挪一週（那天滿了一樣會問對換還是多排）
function reschDropShift(e, delta){
  e.preventDefault();
  const id=e.dataTransfer.getData("text/plain"); if(!id || !RESCH || !RESCH.draft[id]) return;
  const cur=RESCH.draft[id].scheduledDate;
  if(!cur){ toast("還沒排日期的片，請直接拖到某一天",true); return; }
  const ds=addDaysStr(cur, delta);
  if(ds<RESCH.from || ds>RESCH.to){ toast("超出可以排的範圍了",true); return; }
  reschPlaceOrAsk(id, ds);
}
function reschCardHTML(v){
  const id=v.id, sel=RESCH.selected.has(id);
  const t=vidType(v);
  const cv=hasCover(v) ? `<img class="resch-thumb" src="${esc(coverUrl(v))}" alt="" loading="lazy">`
                       : `<span class="resch-thumb resch-nocover muted">沒做<br>封面</span>`;
  return `<div class="resch-card${sel?' sel':''}${reschStatusClasses(v)}" draggable="true" ondragstart="reschDragStart(event,'${esc(jsEsc(id))}')">
    <label class="resch-cardin">
      <input type="checkbox" ${sel?'checked':''} onchange="reschToggleSel('${esc(jsEsc(id))}')">
      ${cv}
      <span class="resch-cardtx">
        <span class="resch-cardtt">${esc(reschTitle(v))}</span>
        <span class="resch-cardsub muted">${esc(v.editor||v.claimedBy||v.assignedTo||"—")}${isRemake(v)?' · '+esc(rmkOrdLabel(v)):''} · ${esc(t)}</span>
      </span>
    </label>
    <button type="button" class="resch-datebtn" onclick="reschOpenMove('${esc(jsEsc(id))}')">${(RESCH.draft[id]||{}).scheduledDate?'換日期':'排日期'}</button></div>`;
}
// 點卡片的「換日期」：跳出這一週七天讓你點（可切上一週／下一週），手機不用拖拉也能換日期。
// 那天滿了一樣會問「對換」還是「多排一支」；已經過去的日子不能點。
function reschWeekIndexOf(ds){ const m0=reschWeekMonday(0); return Math.floor((new Date(ds+"T00:00:00Z")-new Date(m0+"T00:00:00Z"))/(7*864e5)); }
function reschOpenMove(id, wk){
  if(!RESCH || !RESCH.draft[id]) return;
  const v=vid(id), cur=RESCH.draft[id].scheduledDate, nWeeks=reschWeekCount();
  if(wk==null) wk = cur ? reschWeekIndexOf(cur) : (RESCH.week||0);   // 預設打開它現在那一週；還沒排就開看板正在看的那一週
  wk=Math.max(0, Math.min(nWeeks-1, +wk||0));
  const mon=reschWeekMonday(wk), md=(d)=>(+d.slice(5,7))+"/"+(+d.slice(8,10)), qid=esc(jsEsc(id));
  const days=[0,1,2,3,4,5,6].map(i=>{
    const d=addDaysStr(mon,i), out=d<RESCH.from||d>RESCH.to, n=reschCountOn(d,id), full=n>=RESCH.capacity, here=d===cur;
    return `<button type="button" class="resch-mvday${here?' here':''}${full&&!out?' full':''}${i>=5?' we':''}" ${out?'disabled':''} onclick="reschMoveTo('${qid}','${d}')">
      <b>週${"一二三四五六日"[i]}</b><span>${md(d)}</span><i>${out?'不排':here?'現在在這天':`${n}/${RESCH.capacity}${full?' 滿':''}`}</i></button>`;
  }).join("");
  document.getElementById("modalRoot").innerHTML=`<div class="modal" onclick="modalBackdrop(event)"><div class="box" onclick="event.stopPropagation()">
    <h3>${esc(reschTitle(v))}</h3>
    <p class="muted" style="font-size:13px">${cur?`現在排在 ${md(cur)}（${"日一二三四五六"[reschWd(cur)]}）`:'還沒排日期'}，點要換到的那一天：</p>
    <div class="resch-mvnav">
      <button class="btn sec sm" ${wk<=0?'disabled':''} onclick="reschOpenMove('${qid}',${wk-1})">‹ 上一週</button>
      <b>${wk===0?'這一週':`第 ${wk+1} 週`}　${md(mon)}～${md(addDaysStr(mon,6))}</b>
      <button class="btn sec sm" ${wk>=nWeeks-1?'disabled':''} onclick="reschOpenMove('${qid}',${wk+1})">下一週 ›</button>
    </div>
    <div class="resch-mvdays">${days}</div>
    <div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap">
      ${cur?`<button class="btn sec sm" onclick="reschMoveTo('${qid}','')">拿掉排程（退回待排）</button>`:''}
      <button class="btn sec sm" onclick="closeModal()">取消</button>
    </div>
  </div></div>`;
}
function reschMoveTo(id, ds){
  if(!RESCH || !RESCH.draft[id]) return;
  closeModal();
  if(!ds){ reschSetDate(id, ""); return; }
  if(ds<RESCH.from || ds>RESCH.to){ toast("這一天不能排",true); return; }
  if(RESCH.draft[id].scheduledDate===ds) return;   // 點到原本那天＝不動
  reschPlaceOrAsk(id, ds);   // 沒滿直接放；滿了會再跳視窗問對換還是多排
}
// 看板＋篩選＋批次操作＋套用列這一整套，新片頁（scope="new"）跟二創頁（scope="remake"）
// 共用同一份邏輯，只差篩選範圍跟按鈕上 onclick 帶的 scope 參數。
// 老闆：「二創的不要放在一起，多一頁來做」——拆成兩頁用同一套看板元件。
// UX 整理：設定、選取、批次動作全部收在看板這一張卡裡（同一組功能放一起），
// 「捨棄／套用」做成黏在畫面底部的一條，排到哪裡都按得到，不用捲到最下面找。
function reschBoardSectionsHTML(scope){
  const filtered=reschFilteredPool(scope);
  const unsched=filtered.filter(v=>!(RESCH.draft[v.id]||{}).scheduledDate);
  const selN=filtered.filter(v=>RESCH.selected.has(v.id)).length;
  const filterOn = RESCH.tagFilter.size>0 || RESCH.dateFilter!=='all';
  return `<div class="card">
    <div class="resch-hd">
      <b class="resch-hdt">看板＋批次多選排<span class="resch-hds muted">　共 ${filtered.length} 支，${unsched.length} 支還沒排</span></b>
      <div class="resch-tools">
        <label class="resch-lbl muted">每天上限 <input type="number" min="1" style="width:58px" value="${RESCH.capacity}" onchange="reschSetCapacity(this.value)"></label>
        <button class="btn ${filterOn?'':'sec'} sm" aria-expanded="${RESCH.filtersOpen?'true':'false'}" onclick="reschToggleFiltersOpen()">篩選${filterOn?'（使用中）':''} ${RESCH.filtersOpen?'▲':'▼'}</button>
        <button class="btn sec sm" onclick="reschReload()" title="丟掉草稿，重新抓正式排程">重新載入</button>
      </div>
    </div>
    ${RESCH.filtersOpen?reschFiltersHTML():""}
    ${reschBatchHTML(scope, selN)}
    ${reschWeekHTML(scope, filtered, unsched)}
  </div>

  ${reschApplyBarHTML(scope)}`;
}
// 篩選（展開時才畫）：排程狀態／關鍵字／範圍
function reschFiltersHTML(){
  const allTags=Array.from(new Set((STATE.videos||[]).flatMap(v=>videoTagsOf(v)))).sort();
  return `<div class="resch-filters">
      <div>
        <div class="resch-flbl muted">排程狀態</div>
        <div class="resch-chips">
          <button class="btn ${RESCH.dateFilter==='all'?'':'sec'} sm" onclick="reschSetDateFilter('all')">全部</button>
          <button class="btn ${RESCH.dateFilter==='scheduled'?'':'sec'} sm" onclick="reschSetDateFilter('scheduled')">已排程</button>
          <button class="btn ${RESCH.dateFilter==='unscheduled'?'':'sec'} sm" onclick="reschSetDateFilter('unscheduled')">未上片（草稿裡還沒排）</button>
        </div>
      </div>
      <div>
        <div class="resch-flbl muted">關鍵字／標籤</div>
        <div class="resch-chips">${allTags.map(t=>
          `<button class="btn ${RESCH.tagFilter.has(t)?'':'sec'} sm" style="padding:3px 9px;font-size:11px" onclick="reschToggleTag('${esc(jsEsc(t))}')">${esc(dataLabel(t))}</button>`).join("")||'<span class="muted" style="font-size:12px">（沒有標籤資料）</span>'}</div>
      </div>
      <div>
        <div class="resch-flbl muted">範圍（起排日起 90 天，一般不用改）</div>
        <label><input type="date" min="${addDaysStr(today,1)}" value="${RESCH.from}" onchange="reschSetStart(this.value)"> ～ <input type="date" value="${RESCH.to}" onchange="reschSetRange(null,this.value)"></label>
      </div>
    </div>`;
}
// 批次列：有勾選時亮起來；沒勾選時動作按鈕停用
function reschBatchHTML(scope, selN){
  return `<div class="resch-batch${selN?' on':''}">
      <div class="resch-tools">
        <b style="font-size:13px">${selN?`已選 ${selN} 支`:'先勾影片，再按這裡的動作'}</b>
        <button class="btn sec sm" onclick="reschSelectAllFiltered('${scope}')">全選</button>
        <button class="btn sec sm" ${selN?'':'disabled'} onclick="reschClearSel('${scope}')">清除選取</button>
      </div>
      <div class="resch-assign">
        <div class="resch-wdtogs">${[1,2,3,4,5,6,0].map(i=>`<button class="btn ${RESCH.weekdays.has(i)?'':'sec'} sm resch-wdtog" aria-label="週${"日一二三四五六"[i]}" aria-pressed="${RESCH.weekdays.has(i)?'true':'false'}" onclick="reschToggleWd(${i})">${"日一二三四五六"[i]}</button>`).join("")}</div>
        <button class="btn sm" ${selN?'':'disabled'} onclick="reschAssignToWeekdays()">分配到這些星期</button>
      </div>
      <div class="resch-acts">
        <button class="btn sec sm" ${selN?'':'disabled'} onclick="reschRandomizeSelected()">隨機排</button>
        <button class="btn sec sm" ${selN?'':'disabled'} onclick="reschSwapTwo()">兩支交換</button>
        <button class="btn sec sm" ${selN?'':'disabled'} title="退回「未排日期」那一欄" onclick="reschUnschedule()">拿掉排程</button>
      </div>
    </div>`;
}
// 一週看板：左邊待排、右邊這一週七天
function reschWeekHTML(scope, filtered, unsched){
  const today=todayTW();
  const nWeeks=reschWeekCount(), wk=Math.max(0,Math.min(nWeeks-1,RESCH.week||0));
  const mon=reschWeekMonday(wk);
  const weekDays=[0,1,2,3,4,5,6].map(i=>addDaysStr(mon,i));
  const md=(d)=>(+d.slice(5,7))+"/"+(+d.slice(8,10));
  // 一次把 filtered 依日期分好，七欄跟「每週幾支」都從這裡拿，不用每欄各掃一次
  const byDate={}; filtered.forEach(v=>{ const d=(RESCH.draft[v.id]||{}).scheduledDate; if(d) (byDate[d]=byDate[d]||[]).push(v); });
  const weekTotal=(k)=>{ const m=reschWeekMonday(k); let n=0; for(let i=0;i<7;i++) n+=(byDate[addDaysStr(m,i)]||[]).length; return n; };
  const cols=weekDays.map((d,i)=>{
    const out = d<RESCH.from || d>RESCH.to;   // 已經過去、或超出範圍的日子：看得到但不能排
    const inDay=byDate[d]||[];
    const n=reschCountOn(d), full=n>=RESCH.capacity;
    return `<div id="resch_col_${scope}_${d}" class="resch-col keepscroll${i>=5?' we':''}${d===today?' today':''}${out?' out':''}" ${out?'':`ondragover="event.preventDefault()" ondrop="reschDrop(event,'${d}')"`}>
      <div class="resch-colhd ${full&&!out?'full':''}"><span>週${"一二三四五六日"[i]} <i>${md(d)}</i></span><span class="resch-colcnt">${out?'不排':`${n}/${RESCH.capacity}${full?' 滿':''}`}</span></div>
      ${inDay.map(reschCardHTML).join("")||`<div class="resch-empty muted">${out?'':'空'}</div>`}
    </div>`;
  }).join("");
  return `<div class="resch-wk">
      <div class="resch-wkside">
        <div class="resch-wktitle"><b>待排的片</b><span class="muted">${unsched.length} 支</span></div>
        <div id="resch_col_${scope}_unsched" class="resch-col resch-unsched keepscroll" ondragover="event.preventDefault()" ondrop="reschDrop(event,'')">
          ${unsched.map(reschCardHTML).join("")||'<div class="resch-empty muted">都排完了</div>'}
        </div>
      </div>
      <div class="resch-wkmain">
        <div class="resch-wknav">
          <button class="btn sec sm" ${wk<=0?'disabled':''} onclick="reschSetWeek(${wk-1})" ondragover="event.preventDefault()" ondrop="reschDropShift(event,-7)">‹ 上一週</button>
          <div class="resch-wktitle"><b>${wk===0?'這一週':`第 ${wk+1} 週`}　${md(mon)}（一）～${md(weekDays[6])}（日）</b><span class="muted">這週排了 ${weekTotal(wk)} 支</span></div>
          <button class="btn sec sm" ${wk>=nWeeks-1?'disabled':''} onclick="reschSetWeek(${wk+1})" ondragover="event.preventDefault()" ondrop="reschDropShift(event,7)">下一週 ›</button>
          <select class="resch-inlsel" aria-label="跳到第幾週" onchange="reschSetWeek(this.value)">${Array.from({length:nWeeks},(_,k)=>`<option value="${k}" ${k===wk?'selected':''}>${k===0?'這一週':`第 ${k+1} 週`}（${md(reschWeekMonday(k))} 起，${weekTotal(k)} 支）</option>`).join("")}</select>
        </div>
        <div class="resch-week">${cols}</div>
      </div>
    </div>`;
}
// 黏在畫面底部的「捨棄／套用」
function reschApplyBarHTML(scope){
  const diff=reschDiff(scope);
  return `<div class="resch-applybar">
    <div class="resch-applytx">${reschDiffHTML(scope)}</div>
    <div class="row" style="gap:8px;flex:none">
      <button class="btn sec sm" ${diff.length?'':'disabled'} onclick="reschDiscard('${scope}')">捨棄草稿</button>
      <button class="btn sm" ${diff.length?'':'disabled'} onclick="reschApply('${scope}')">套用到正式排程</button>
    </div>
  </div>`;
}
// 教學頁不另外佔一個導覽分頁（老闆的分頁上限 11 個，smoke-v181 有守），
// 做成「影片重排」裡面的一頁：按「看圖文教學」進去、按「開始排」回來。
let RESCH_GUIDE_ON=false;
function reschShowGuide(on){ RESCH_GUIDE_ON=!!on; if(on && CUR_TAB!=="resch") goTab("resch"); else render(); window.scrollTo&&window.scrollTo(0,0); }
function viewResch(){
  if(!canResch()) return `<p class="muted">沒有權限看這一頁</p>`;
  if(RESCH_GUIDE_ON) return viewReschGuide();
  reschOpen();
  return reschWithMemo(()=>{ reschSyncPool(); return reschPickPageHTML(); });
}
function reschPickPageHTML(){
  const newPickCandidates=reschNewCandidates();
  const canUndo=!!(RESCH.undoStack && RESCH.undoStack.length);
  const emptyMsg='<div class="resch-empty muted" style="padding:24px 0">新片都排完了，可以到下面看板微調，或直接按底部的「套用」。</div>';
  return `<div class="resch-hd resch-pagehd">
    <h2 class="resch-h2">影片重新排程<span class="pill resch-draftpill">草稿，套用才生效</span></h2>
    <button class="btn sec sm" onclick="reschShowGuide(true)">怎麼用？看圖文教學</button>
  </div>
  <div class="card">
    <div class="resch-hd">
      <b class="resch-hdt">排新片快選（一個一個排）<span class="resch-hds muted">　還有 ${newPickCandidates.length} 支沒排</span></b>
      <div class="resch-tools">
        <label class="muted" style="font-size:12px;display:flex;align-items:center;gap:6px;margin:0">從哪天開始排 <input type="date" class="resch-inlsel" min="${addDaysStr(today,1)}" value="${RESCH.from}" onchange="reschSetStart(this.value)"></label>
        <label class="muted" style="font-size:12px;display:flex;align-items:center;gap:6px;margin:0">新片每天上限 <select class="resch-inlsel" onchange="reschSetNewCapacity(this.value)">${[1,2,3].map(n=>`<option value="${n}" ${RESCH.newCapacity===n?'selected':''}>${n} 支</option>`).join("")}</select></label>
        <div class="row" style="gap:0">
          <button class="btn ${RESCH.newPickView==='card'?'':'sec'} sm" aria-pressed="${RESCH.newPickView==='card'}" onclick="reschSetNewPickView('card')">封面</button>
          <button class="btn ${RESCH.newPickView==='list'?'':'sec'} sm" aria-pressed="${RESCH.newPickView==='list'}" onclick="reschSetNewPickView('list')">條列</button>
        </div>
      </div>
    </div>
    ${(()=>{ const n=reschNewScheduled().length;
      if(RESCH.clearBackup) return `<div class="resch-clearbar"><span>已經把原本排好的新片全部拿掉，現在是從頭排。</span><button class="btn sec sm" onclick="reschRestoreCleared()">還原成清空之前</button></div>`;
      return n ? `<div class="resch-clearbar"><span>正式排程裡已經有 <b>${n}</b> 支新片排了日期，所以下面會顯示「滿幾週」。</span><button class="btn sm" onclick="reschClearAllNew()">全部拿掉，從頭排</button></div>` : ""; })()}
    ${(()=>{ const od=reschPool().filter(reschIsOverdue).length; const md=(d)=>(+d.slice(5,7))+"/"+(+d.slice(8,10));
      return `<div class="resch-startnote muted">從 <b>${md(RESCH.from)}（${"日一二三四五六"[reschWd(RESCH.from)]}）</b>開始排，之前幾天照原本的排程不動。${od?`有 <b>${od}</b> 支早就排了日期、但到現在還沒剪完的片，已經拿回待排。`:""}</div>`; })()}
    <div class="resch-pickbar">
      <button class="btn sec sm resch-undo${canUndo?' on':''}" ${canUndo?'':'disabled'} onclick="reschUndoQuickPick()">↩ 復原上一步${canUndo?`（可退 ${RESCH.undoStack.length} 步）`:''}</button>
      <div class="resch-prog" title="每個星期幾目前排滿到第幾週">
        ${["一","二","三","四","五","六","日"].map((w,i)=>{
          const wk=reschWeekdayProgress(i+1);
          return `<span class="resch-progi${wk>0?' busy':''}"><b>${w}</b><i>${wk>0?`滿${wk}週`:'有空'}</i></span>`;
        }).join("")}
      </div>
    </div>
    ${RESCH.newPickView==='list' ? `<div id="resch_newpick_scroll" class="keepscroll resch-pickscroll">
      ${newPickCandidates.map(v=>`<div class="resch-quickrow${reschStatusClasses(v)}">
        <span class="resch-quickrowtt" onclick="reschOpenPickDetail('${esc(jsEsc(v.id))}')" title="點看完整片名、文案">${esc(reschTitle(v))}</span>
        ${reschWdBtnsHTML(v.id)}
      </div>`).join("") || emptyMsg}
    </div>` : `<div id="resch_newpick_scroll" class="keepscroll resch-pickscroll"><div class="resch-quickgrid">
      ${newPickCandidates.map(v=>{
        const cv=hasCover(v) ? `<img src="${esc(coverUrl(v))}" alt="" loading="lazy" style="width:100%;aspect-ratio:9/16;object-fit:cover;display:block">`
                             : `<div style="width:100%;aspect-ratio:9/16;background:var(--line);display:flex;align-items:center;justify-content:center;font-size:12px" class="muted">沒做封面</div>`;
        return `<div class="resch-quickcard${reschStatusClasses(v)}">
          <div style="cursor:pointer" onclick="reschOpenPickDetail('${esc(jsEsc(v.id))}')" title="點看大圖、完整片名、文案">
            ${cv}
            <div class="resch-quicktt">${esc(reschTitle(v))}</div>
          </div>
          <div style="padding:0 6px 6px">${reschWdBtnsHTML(v.id)}</div>
        </div>`;
      }).join("")}</div>${newPickCandidates.length?'':emptyMsg}</div>`}
  </div>

  <div style="margin-top:10px">${reschBoardSectionsHTML("new")}</div>`;
}
// 重排教學——獨立一頁、但不佔導覽分頁（老闆：「做一頁，有畫面截圖，說明教學的」）。
// 兩段：先「照順序做」一步一步帶；再「如果你想要…可以怎麼選」當查表用。
// 圖放在 guide/resch-*.jpg（實際畫面截的，剪輯師名字已遮掉，因為網站是公開的）。
const RESCH_GUIDE_STEPS=[
  ["打開「影片重新排程」","上面一區是還沒排日期的新片，一張卡片一支。下面的看板是目前的排程。這一頁怎麼改都只是草稿。預設從三天後開始排（今天週日就是週三），右上角「從哪天開始排」可以改；早就排了卻還沒剪完的片會自動回到待排。","resch-1-pick.jpg"],
  ["要全部重排：先按「全部拿掉，從頭排」","原本正式排程裡排好的新片會佔住日子，所以一打開會看到「滿幾週」。按這顆，所有新片回到快選、每個星期幾變成有空。這只是草稿；按錯就按「還原成清空之前」。只想補排沒排的片，就跳過這一步。","resch-0-clear.jpg"],
  ["一支一支點星期幾","卡片下面的 1 2 3 4 5 六 日 就是週一到週日。點下去，這支會排進最近有空的那一天，卡片消失、跑到下面看板。那天滿了會自動排到下一週同一天。",null],
  ["看上面那排小格子，挑比較空的日子","每格寫的是這個星期幾已經排滿幾週。排了一支之後「復原上一步」會亮起來，按錯就按它，最多可以退 5 步。","resch-2-undo.jpg"],
  ["片名太長、想看文案：點封面","會跳出大圖、完整片名和文案，裡面一樣可以直接點星期幾。","resch-3-detail.jpg"],
  ["到看板微調","左邊是待排的片，右邊是一週七天，按「下一週」看後面。勾幾支影片，上面那一列會亮起來並顯示已選幾支，再按要做的動作。電腦也可以直接把卡片拖到別的日期。","resch-4-board.jpg"],
  ["確定了就按底部的「套用到正式排程」","底部那一條會寫改了幾支。按套用才會真的寫進排程；日期已經過去、或已經上片的會自動跳過。不要了就按「捨棄草稿」。","resch-6-apply.jpg"],
];
const RESCH_GUIDE_IFS=[
  ["按錯星期幾","按「復原上一步」（最多 5 步）。"],
  ["一天想排 2～3 支新片","快選右上角「新片每天上限」改成 2 或 3。"],
  ["不想看封面，想排快一點","快選右上角切到「條列」。"],
  ["把某一支換到別天","按卡片上的「換日期」，跳出一週七天，點要換到的那一天（可以切上一週／下一週）。手機、電腦都能用。電腦也可以直接把卡片拖到那一天。","resch-7-move.jpg"],
  ["看後面幾週排了什麼","看板一次顯示一週（週一到週日）。按「上一週／下一週」，或用旁邊的選單直接跳到第幾週。"],
  ["兩支互換日期","勾這兩支 → 「兩支交換」。不同週也可以：勾第一支，按「下一週」再勾第二支，勾選會留著。"],
  ["拖過去那天已經滿了","會跳出視窗：選「跟這支對換」，或「這天多排一支」。","resch-5-conflict.jpg"],
  ["一次把很多支排到固定的星期","勾起來（或按「全選」）→ 點星期（例如二、四）→ 「分配到這些星期」。"],
  ["懶得挑，隨便排","勾起來 → 「隨機排」。"],
  ["把排好的退回去重排","勾起來 → 「拿掉排程」，會回到「未排日期」那一欄，新片也會回到上面的快選。"],
  ["只看某個關鍵字／只看還沒排的","看板右上角「篩選」。"],
  ["原本排好的全部不要，從頭排","快選上方按「全部拿掉，從頭排」，所有新片回到快選、每個星期幾都變成有空。按錯可以按「還原成清空之前」。"],
  ["全部不要了，重來","底部「捨棄草稿」；或看板右上角「重新載入」重抓正式排程。"],
];
function viewReschGuide(){
  if(!canResch()) return `<p class="muted">沒有權限看這一頁</p>`;
  const img=(f,alt)=>f?`<img class="resch-gimg" src="guide/${f}" alt="${esc(alt)}" loading="lazy">`:"";
  return `<div class="resch-hd resch-pagehd">
    <h2 class="resch-h2">重排教學</h2>
    <button class="btn sm" onclick="reschShowGuide(false)">開始排</button>
  </div>
  <div class="card">
    <b style="font-size:15px">一、照順序做</b>
    ${RESCH_GUIDE_STEPS.map(([t,d,f],i)=>`<div class="resch-gstep">
      <div class="resch-gnum">${i+1}</div>
      <div class="resch-gbody"><b>${t}</b><p>${d}</p>${img(f,t)}</div>
    </div>`).join("")}
  </div>
  <div class="card" style="margin-top:10px">
    <b style="font-size:15px">二、如果你想要…</b>
    ${RESCH_GUIDE_IFS.map(([q,a,f])=>`<div class="resch-gif"><b>${q}</b><p>${a}</p>${img(f,q)}</div>`).join("")}
  </div>`;
}
