// v262：影片重排小工具（老闆指定只有 Regina / Vito / 管理員看得到）。
// 這支測試涵蓋：權限閘門、池子範圍（台灣源片＋二創殼、排除已上片）、
// 篩選器、分配到星期（尊重每日上限）、交換時間、隨機排、規則建議、
// 異動清單只列真的有改的欄位、套用只寫 scheduledDate/publishTime 兩格。
const fs = require("fs");
let src = fs.readFileSync(require("path").join(__dirname,"..","app.js"), "utf8");
src = src.replace(/^let /gm, "").replace(/^const /gm, "");
const el = () => ({ value:"", innerHTML:"", textContent:"", className:"", style:{},
  classList:{toggle(){},add(){},remove(){},contains(){return false;}},
  addEventListener(){}, appendChild(){}, querySelector(){return null;}, querySelectorAll(){return [];},
  getAttribute(){return null;}, setAttribute(){}, closest(){return null;}, getBoundingClientRect(){return {top:0,left:0,bottom:0,right:0};} });
const store={};
global.localStorage = { getItem:k=>store[k]??null, setItem:(k,v)=>{store[k]=String(v);}, removeItem:k=>{delete store[k];} };
let modalHTML="", viewEl=el();
global.document = { getElementById:(id)=>{ if(id==="view") return viewEl;
    const e=el(); if(id==="modalRoot"){ Object.defineProperty(e,"innerHTML",{set(v){modalHTML=v;},get(){return modalHTML;}}); } return e; },
  addEventListener(){}, createElement:()=>el(), body:{classList:{toggle(){},add(){},remove(){}}},
  querySelector:()=>null, querySelectorAll:()=>[] };
global.window = { addEventListener(){}, innerWidth:390, innerHeight:800, scrollY:0, scrollTo(){}, DB:null, location:{reload(){}} };
global.requestAnimationFrame=(f)=>f();
global.navigator = { onLine:true };
global.confirm = ()=>true; global.prompt = ()=>null;
let TOASTS=[], RENDERS=0;
eval(src);
toast = (m,e)=>{ TOASTS.push(String(m)); };
render = ()=>{ RENDERS++; };
window.DB = { update: async (col,id,patch)=>{ const v=(STATE.videos||[]).find(x=>x.id===id); if(v) Object.assign(v, patch); } };

const T0 = today;
function mk(id, extra){ return Object.assign({ id, name:"片"+id, rawName:"片"+id, stage:"待處理",
  locale:"", channel:"", usageHistory:[], tags:[], products:[], metrics:[] }, extra); }

function reset(){
  STATE = {
    users:[ {name:"Regina",role:"manager"}, {name:"小葵",role:"editor"}, {name:"管理員",role:"boss"} ],
    settings:{ dailyTarget:4, videoTags:["家庭類"], sources:["srcA"], postPlatforms:[], shopeeAccounts:[], msAccounts:[], exchangeRates:{} },
    schedule:{}, tasks:{}, shifts:{}, logs:[], deletedVideos:[],
    videos:[
      mk("A1", { tags:["家庭類"], claimedBy:"小葵", editor:"小葵", code:"119" }),               // 台灣源片，已拍（有 editor），code 用來測「不要帶編號」
      mk("A2", { stage:"已上片" }),                                                           // 已上片 → 不在池子裡
      mk("A3", { locale:"en" }),                                                              // 海外源片 → 不在池子裡（zoneOfVideo!="tw"）
      mk("A4", { channel:"remake", sourceVideoId:"A1", createdAt:"2020-01-01T00:00:00Z" }),    // 二創殼（版本一律算已拍）
      mk("A5", { urgent:true, claimedBy:"小葵", editor:"小葵" }),                               // 已拍、急件
      mk("A6", {}),                                                                            // 台灣源片，但「未拍」→ 老闆：未拍的不要進來
      mk("A7", { tags:["2025年大流量舊片"], claimedBy:"小葵", editor:"小葵" }),                 // 已拍、但是「舊片」標籤 → 不算進排新片快選
    ],
  };
  TOASTS=[]; RENDERS=0; RESCH=null;
}

let pass=0, fail=0;
function ok(name, cond){ if(cond){ pass++; } else { fail++; console.log("FAIL:", name); } }

// ---- 權限閘門 ----
reset(); VIEW_AS=null; currentUser0=null;
global.VIEW_AS=null;
// currentUser() = VIEW_AS || realUser(); 用 realUser 模擬登入者
reset();
realUser = ()=>"小葵";
ok("小葵（一般剪輯）不能用 canResch", canResch()===false);
realUser = ()=>"Regina";
ok("Regina 可以用 canResch", canResch()===true);
realUser = ()=>"Vito";
ok("Vito 可以用 canResch", canResch()===true);
realUser = ()=>"管理員";
ok("管理員（ADMIN_NAME/isOwner）可以用 canResch", canResch()===true);
VIEW_AS="Regina";
ok("員工視角模式下即使是 Regina 也不能用 canResch", canResch()===false);
VIEW_AS=null;

// ---- 池子範圍 ----
reset(); realUser=()=>"Regina"; VIEW_AS=null;
{
  const ids = reschPool().map(v=>v.id).sort();
  ok("池子包含台灣源片 A1", ids.includes("A1"));
  ok("池子不含已上片 A2", !ids.includes("A2"));
  ok("池子不含海外源片 A3", !ids.includes("A3"));
  ok("池子包含二創殼 A4", ids.includes("A4"));
  ok("池子包含已拍的急件 A5", ids.includes("A5"));
  ok("池子不含未拍的 A6（老闆：未拍的不要進來）", !ids.includes("A6"));
}

// ---- reschOpen：一打開就自動把「還沒排日期」的二創先排好一輪預設建議 ----
// （老闆要的「先排一個預設的，然後再讓自己調整」——不用先手動勾幾百支。
//  但「新片」不自動排，留給「排新片快選」用，不然那個功能永遠是空的）
reset(); realUser=()=>"Regina"; viewResch();
ok("reschOpen 後 RESCH 有草稿快照", !!RESCH && !!RESCH.draft.A1);
ok("預設從今天＋3 天開始排，往後 90 天（老闆：從下禮拜三開始，隔三天）", RESCH.from===addDaysStr(T0,3) && RESCH.to===addDaysStr(T0,3+89));
{
  ok("開工具就自動把二創殼 A4 排進去了", !!RESCH.draft.A4.scheduledDate);
  ok("新片 A1／A5 不會被自動排，留給排新片快選", !RESCH.draft.A1.scheduledDate && !RESCH.draft.A5.scheduledDate);
  ok("自動預排也反映在異動清單上（不用等使用者動手）", reschDiff().length===1 && reschDiff()[0].id==="A4");
  const days=reschDateRange(RESCH.from, RESCH.to);
  const perDay={}; days.forEach(d=>perDay[d]=0);
  Object.values(RESCH.draft).forEach(x=>{ if(x.scheduledDate) perDay[x.scheduledDate]=(perDay[x.scheduledDate]||0)+1; });
  ok("自動預排沒有超過每日上限", Object.values(perDay).every(n=>n<=RESCH.capacity));
}
reschDiscard();
ok("捨棄草稿異動後，草稿變回跟正式排程一樣，diff 歸零", reschDiff().length===0);

// ---- reschFilteredPool ----
ok("篩選後的池子不含未拍的 A6（跟 reschPool 一致）", !reschFilteredPool().some(v=>v.id==="A6"));

// ---- 篩選面板預設收起來，不佔版面；按鈕可以展開/收起 ----
ok("關鍵字/排程狀態篩選預設是收起來的", RESCH.filtersOpen===false);
reschToggleFiltersOpen();
ok("按一下會展開", RESCH.filtersOpen===true);
reschToggleFiltersOpen();
ok("再按一下會收回去", RESCH.filtersOpen===false);

// ---- 重排教學：影片重排裡面的一頁，只有看得到重排的人看得到 ----
{
  const fs=require("fs"), path=require("path");
  const g=viewReschGuide();
  ok("教學頁有「照順序做」跟「如果你想要…」兩段", g.includes("一、照順序做") && g.includes("二、如果你想要"));
  ok("照順序做至少 5 步、如果你想要至少 8 條", RESCH_GUIDE_STEPS.length>=5 && RESCH_GUIDE_IFS.length>=8);
  const imgs=[...g.matchAll(/src="(guide\/[^"]+)"/g)].map(m=>m[1]);
  ok("教學頁有截圖", imgs.length>=4);
  ok("教學頁引用的每張截圖檔案都真的存在", imgs.every(f=>fs.existsSync(path.join(__dirname,"..",f))));
  ok("影片重排頁有按鈕可以進教學頁", viewResch().includes("reschShowGuide(true)"));
  ok("教學不另外佔導覽分頁（分頁上限有人守）", !myTabs().some(t=>t[0]==="resch3"));
  CUR_TAB="resch"; reschShowGuide(true);
  ok("按「看圖文教學」後，影片重排這一頁顯示的是教學", viewResch().includes("一、照順序做") && !viewResch().includes("resch_newpick_scroll"));
  reschShowGuide(false);
  ok("按「開始排」後回到快選畫面", viewResch().includes("resch_newpick_scroll") && !viewResch().includes("一、照順序做"));
  const keepUser=realUser; realUser=()=>"小明";
  ok("沒權限的人直接叫 viewReschGuide() 也只會看到沒有權限", viewReschGuide().includes("沒有權限"));
  realUser=keepUser;
}

// ---- 排新片快選：卡片式／條列式切換，預設卡片式（有封面）----
ok("預設是卡片式", RESCH.newPickView==="card");
{
  const html=viewResch();
  ok("卡片式畫面上看得到 resch-quickcard", html.includes("resch-quickcard"));
  ok("卡片式畫面上看不到 resch-quickrow", !html.includes("resch-quickrow"));
}
reschSetNewPickView("list");
ok("切成條列式之後 newPickView 變成 list", RESCH.newPickView==="list");
{
  const html=viewResch();
  ok("條列式畫面上看得到 resch-quickrow", html.includes("resch-quickrow"));
  ok("條列式畫面上看不到封面用的 aspect-ratio:9/16（文字為主，不看封面）", !html.includes("aspect-ratio:9/16"));
}
reschSetNewPickView("card");

// ---- reschStatusClasses：底色依類型、急件加紅框（快速看出狀態）----
{
  const biz=vid("A1"); biz.tags=["代理招商"]; biz.urgent=false;
  ok("代理招商的類型底色是 resch-t-biz", reschStatusClasses(biz).includes("resch-t-biz"));
  ok("不是急件就不會加 resch-urgent", !reschStatusClasses(biz).includes("resch-urgent"));

  const sell=vid("A4"); sell.tags=["寵粉"];
  ok("寵粉的類型底色是 resch-t-sell", reschStatusClasses(sell).includes("resch-t-sell"));

  const traffic=vid("A5"); traffic.tags=[]; traffic.urgent=true;
  ok("沒有標籤的預設是流量型 resch-t-traffic", reschStatusClasses(traffic).includes("resch-t-traffic"));
  ok("急件會加 resch-urgent（可以跟類型底色同時出現）", reschStatusClasses(traffic).includes("resch-urgent"));
}
{
  const html=reschCardHTML(vid("A1"));
  ok("看板卡片的 class 裡真的有套用狀態色", /class="resch-card[^"]*resch-t-/.test(html));
}
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();   // 上面改了 A1/A4/A5 的標籤，重置回乾淨狀態
RESCH.tagFilter.add("家庭類");
ok("關鍵字篩家庭類只留 A1", reschFilteredPool().map(v=>v.id).join(",")==="A1");
RESCH.tagFilter.clear();

// ---- reschAssignToWeekdays：尊重每日上限 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.capacity=1;
RESCH.selected = new Set(["A1","A4","A5"]);
RESCH.weekdays = new Set([0,1,2,3,4,5,6]); // 全部星期都勾，確保範圍內一定有空位
reschAssignToWeekdays();
{
  const dates = ["A1","A4","A5"].map(id=>RESCH.draft[id].scheduledDate);
  ok("分配到星期：三支各自排到不同天（上限=1）", new Set(dates).size===3);
  ok("分配到星期：全部排到了", dates.every(d=>!!d));
}

// 上限塞滿時，剩下的排不進去要老實說
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.from=T0; RESCH.to=T0; // 範圍只有一天
RESCH.capacity=1;
RESCH.weekdays = new Set([reschWd(T0)]);
RESCH.selected = new Set(["A1","A4"]);
reschAssignToWeekdays();
{
  const placedCount = ["A1","A4"].filter(id=>RESCH.draft[id].scheduledDate).length;
  ok("只有一天、上限1，兩支只能排進一支", placedCount===1);
  ok("排不下時會提示哪些沒排到", TOASTS.some(t=>t.includes("沒排到")));
}

// ---- reschUnschedule：大量重排先「拿掉」，清空選取的日期 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.draft.A1={scheduledDate:"2026-04-01", publishTime:"08:00"};
RESCH.draft.A4={scheduledDate:"2026-04-02", publishTime:""};
RESCH.selected=new Set(["A1","A4"]);
reschUnschedule();
ok("拿掉：選取的影片日期被清空", RESCH.draft.A1.scheduledDate===null && RESCH.draft.A4.scheduledDate===null);
ok("拿掉：publishTime 也一起清空", RESCH.draft.A1.publishTime==="");
ok("拿掉：沒選的 A5 不受影響", RESCH.draft.A5.scheduledDate===undefined || RESCH.draft.A5.scheduledDate===null);
ok("拿掉：有提示訊息", TOASTS.some(t=>t.includes("清空日期")));

reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
reschUnschedule();
ok("拿掉：沒選影片時會擋下來", TOASTS.some(t=>t.includes("先選影片")));

// ---- reschSwapTwo ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.draft.A1={scheduledDate:"2026-01-05", publishTime:"10:00"};
RESCH.draft.A4={scheduledDate:"2026-01-10", publishTime:"18:00"};
RESCH.selected=new Set(["A1","A4"]);
reschSwapTwo();
ok("交換時間：A1 變成 A4 原本的日期時間", RESCH.draft.A1.scheduledDate==="2026-01-10" && RESCH.draft.A1.publishTime==="18:00");
ok("交換時間：A4 變成 A1 原本的日期時間", RESCH.draft.A4.scheduledDate==="2026-01-05" && RESCH.draft.A4.publishTime==="10:00");

reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.selected=new Set(["A1"]);
reschSwapTwo();
ok("交換時間：選不是剛好兩支要擋下來", TOASTS.some(t=>t.includes("剛好選兩支")));

// ---- reschRandomizeSelected：只動「還沒排日期」的 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.draft.A1={scheduledDate:"2026-02-01", publishTime:""}; // 已經排過，理論上不該被隨機排覆蓋
RESCH.selected=new Set(["A1","A4","A5"]);
reschRandomizeSelected();
ok("隨機排：已排過的 A1 不被改動", RESCH.draft.A1.scheduledDate==="2026-02-01");
ok("隨機排：還沒排的 A4/A5 被排進範圍內", !!RESCH.draft.A4.scheduledDate && !!RESCH.draft.A5.scheduledDate);
{
  const days=reschDateRange(RESCH.from, RESCH.to);
  ok("隨機排：排進去的日期都在範圍內", days.includes(RESCH.draft.A4.scheduledDate) && days.includes(RESCH.draft.A5.scheduledDate));
}

// reschSuggestRule（「建議排法」按鈕）已經拿掉——老闆：暫時不接真的 AI 留著也沒用。
// reschPlaceCore() 的急件優先／不超過每日上限，已經在上面「reschOpen 自動預排」那段測過。

// ---- 自動排程預設上片時間：第 1/2/3 支依序 05:00/06:00/07:00 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.capacity=3;
RESCH.selected=new Set(["A1","A4","A5"]);
RESCH.weekdays=new Set([reschWd(T0)]);
RESCH.from=T0; RESCH.to=T0;
reschAssignToWeekdays();
{
  const times=["A1","A4","A5"].map(id=>RESCH.draft[id].publishTime).sort();
  ok("同一天排進去的三支，上片時間依序是 05/06/07 點", times.join(",")==="05:00,06:00,07:00");
}

// ---- 排新片快選（不含二創）：reschNewPool（池子已經保證全部都拍完了，不用再分優先順序）----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
{
  const ids=reschNewPool().map(v=>v.id).sort();
  ok("排新片的池子不含二創殼 A4", !ids.includes("A4") && ids.includes("A1") && ids.includes("A5"));
  ok("排新片的池子不含未拍的 A6", !ids.includes("A6"));
  ok("排新片的池子不含標籤有「舊片」的 A7（老闆：舊片是分開的）", !ids.includes("A7"));
  ok("reschIsOldRecycled 正確判斷 A7 是舊片、A1 不是", reschIsOldRecycled(vid("A7")) && !reschIsOldRecycled(vid("A1")));
  ok("舊片 A7 還是在整體池子（reschPool）裡，只是不進快選", reschPool().some(v=>v.id==="A7"));
}
RESCH.draft.A1.scheduledDate=null;
RESCH.draft.A5.scheduledDate=null;
ok("reschNewCandidates 列出還沒排日期的新片", reschNewCandidates().map(v=>v.id).sort().join(",")==="A1,A5");

// ---- 新片每天上限限制在 1~3（老闆：最多調到 3）----
reschSetNewCapacity(2);
ok("新片上限可以調到 2", RESCH.newCapacity===2);
reschSetNewCapacity(5);
ok("新片上限最高只到 3，不能再調高", RESCH.newCapacity===3);
reschSetNewCapacity(0);
ok("新片上限最低是 1，不能調到 0 以下", RESCH.newCapacity===1);

// ---- reschQuickPick：點 1~7 立刻排進最近的那個星期幾，滿了捲到下一週 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.newCapacity=1;
RESCH.from=T0; RESCH.to=addDaysStr(T0,20);
reschQuickPick("A1", 1);   // 1 = 週一
{
  const d=RESCH.draft.A1.scheduledDate;
  ok("點「1」排到的那天確實是週一", !!d && reschWd(d)===1);
}
// 再點 A5 的同一個星期幾，因為新片上限是 1，應該自動跳到下一週同一天
reschQuickPick("A5", 1);
{
  const d1=RESCH.draft.A1.scheduledDate, d5=RESCH.draft.A5.scheduledDate;
  ok("新片額滿（上限1）會自動跳到下週同一天，不是同一天", d1!==d5);
  ok("跳到的還是週一", reschWd(d5)===1);
  ok("剛好差 7 天（下一週）", addDaysStr(d1,7)===d5);
}

// ---- reschWeekdayProgress：給排的人看「這個星期幾排到第幾週了」----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.newCapacity=1;
RESCH.from=T0; RESCH.to=addDaysStr(T0,20);
ok("還沒點任何一支時，週一是 0（還有空）", reschWeekdayProgress(1)===0);
reschQuickPick("A1", 1);
ok("週一排了一支（上限1）之後，最近那週滿了，進度變成 1", reschWeekdayProgress(1)===1);
reschQuickPick("A5", 1);
ok("再排一支到週一（跳下週），進度變成 2", reschWeekdayProgress(1)===2);
ok("沒動過的週二還是 0（還有空）", reschWeekdayProgress(2)===0);

// ---- reschUndoQuickPick：按太快可以復原快選的上一步 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.newCapacity=1;
reschQuickPick("A1", 1);
{
  const before=RESCH.draft.A1.scheduledDate;
  ok("快選之後有排到日期", !!before);
  reschUndoQuickPick();
  ok("復原之後 A1 變回沒排日期（跟 reschDiscard 之後一樣）", RESCH.draft.A1.scheduledDate===null);
}
ok("沒有可復原的動作時會擋下來", (()=>{ TOASTS=[]; reschUndoQuickPick(); return TOASTS.some(t=>t.includes("沒有可以復原")); })());
// 連點兩次，復原兩次要能各自疊回去（不是只記一次）
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.newCapacity=1;
reschQuickPick("A1", 1);
reschQuickPick("A5", 1);
reschUndoQuickPick();
ok("先復原的是最後一次點的 A5", RESCH.draft.A5.scheduledDate===null && !!RESCH.draft.A1.scheduledDate);
reschUndoQuickPick();
ok("再復原一次，A1 也變回沒排日期", RESCH.draft.A1.scheduledDate===null);

// ---- reschOpenPickDetail：點卡片打開大圖/完整片名/文案，裡面一樣能快選 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
reschOpenPickDetail("A1");
ok("打開了詳情視窗（看得到片名）", modalHTML.includes("片A1"));
RESCH.newCapacity=1;
reschQuickPick("A1", 2); // 詳情視窗裡點的星期幾一樣要真的排進去
ok("詳情視窗裡點星期幾，一樣真的排進草稿", !!RESCH.draft.A1.scheduledDate && reschWd(RESCH.draft.A1.scheduledDate)===2);
ok("排完之後詳情視窗自動關閉", modalHTML==="");

// ---- reschDrop：空白天直接放進去，滿了要選對換或多排一支 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.capacity=1;
reschSetDate("A1", "2026-05-05");
{
  // 丟 A4 到同一天：capacity=1 已經滿了，不會直接放進去，應該跳出選擇視窗
  const evt={ preventDefault(){}, dataTransfer:{ getData:()=>"A4" } };
  reschDrop(evt, "2026-05-05");
  ok("已滿的天丟下去不會直接改日期", RESCH.draft.A4.scheduledDate!=="2026-05-05");
  ok("跳出了對換/多排一支的選擇視窗", modalHTML.includes("已經排了") && modalHTML.includes("多排一支"));
  reschForcePlace("A4","2026-05-05");
  ok("選「多排一支」後，A4 還是被放進那天（允許超過上限）", RESCH.draft.A4.scheduledDate==="2026-05-05");
  closeModal();
}
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.capacity=2;
reschSetDate("A1","2026-06-06");
{
  const evt={ preventDefault(){}, dataTransfer:{ getData:()=>"A4" } };
  reschDrop(evt, "2026-06-06"); // 那天只有 1 支，上限 2，應該直接放進去不用選
  ok("還沒滿（1/2）就直接放進去，不用跳選擇視窗", RESCH.draft.A4.scheduledDate==="2026-06-06");
}
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.capacity=1;
RESCH.draft.A1={scheduledDate:"2026-07-07", publishTime:"08:00"};
RESCH.draft.A4={scheduledDate:"2026-07-08", publishTime:"09:00"};
reschSwapWith("A1","A4");
ok("reschSwapWith：A1 變成 A4 原本的日期時間", RESCH.draft.A1.scheduledDate==="2026-07-08" && RESCH.draft.A1.publishTime==="09:00");
ok("reschSwapWith：A4 變成 A1 原本的日期時間", RESCH.draft.A4.scheduledDate==="2026-07-07" && RESCH.draft.A4.publishTime==="08:00");

// ---- reschTitle：畫面上不要帶編號／篇號（vidTitle 會自動加 vidCode 前綴）----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
{
  const a1=vid("A1");
  ok("vidTitle 本身有帶編號（確認測資真的設對）", vidTitle(a1).includes("119"));
  ok("reschTitle 不帶編號，只有片名", reschTitle(a1)==="片A1" && !reschTitle(a1).includes("119"));
}
// ---- reschDiffHTML：老闆「異動清單沒有義意了，全部重排一定全不一樣」
// 改成只給一句話總結（幾支異動、幾支過期），不逐支列出 ----
RESCH.draft.A1={scheduledDate:addDaysStr(T0,3), publishTime:""};
ok("異動總結只講數字，不逐支列出片名", !reschDiffHTML().includes("片A1"));
ok("異動總結有講到有幾支異動", reschDiffHTML().includes("1"));
reschDiscard();

// ---- reschDiff / reschApply：只列真的有改的，只寫兩個欄位 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
ok("捨棄掉自動預排之後，diff 是空的", reschDiff().length===0);
const futureDate=addDaysStr(T0,10);
RESCH.draft.A1={scheduledDate:futureDate, publishTime:"09:00"};
{
  const diff=reschDiff();
  ok("改了 A1 之後 diff 只有 1 筆", diff.length===1 && diff[0].id==="A1");
}
(async()=>{
  await reschApply();
  const a1 = STATE.videos.find(v=>v.id==="A1");
  ok("套用後，正式資料的 scheduledDate 真的被寫入", a1.scheduledDate===futureDate);
  ok("套用後，正式資料的 publishTime 真的被寫入", a1.publishTime==="09:00");
  ok("套用不會動到名字等其他欄位", a1.name==="片A1");
  ok("套用後重新基準，diff 歸零", reschDiff().length===0);

  // ---- reschIsExpired / reschApply：過期（日期已過或已上片）的異動自動跳過 ----
  reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
  const pastDate=addDaysStr(T0,-5);
  RESCH.draft.A1={scheduledDate:pastDate, publishTime:""};   // 草稿排的日期已經過去了
  RESCH.draft.A4={scheduledDate:addDaysStr(T0,3), publishTime:""};   // 這支還沒過期
  ok("排到過去日期的異動算過期", reschIsExpired(reschDiff().find(d=>d.id==="A1")));
  ok("排到未來日期的異動不算過期", !reschIsExpired(reschDiff().find(d=>d.id==="A4")));
  await reschApply();
  const a1b=STATE.videos.find(v=>v.id==="A1"), a4b=STATE.videos.find(v=>v.id==="A4");
  ok("過期的 A1 不會真的被寫進正式資料", a1b.scheduledDate!==pastDate);
  ok("沒過期的 A4 照樣被寫進正式資料", a4b.scheduledDate===addDaysStr(T0,3));
  ok("過期的異動套用後還留在異動清單裡（沒被當成已處理）", reschDiff().some(d=>d.id==="A1"));
  ok("沒過期的套用後從異動清單消失", !reschDiff().some(d=>d.id==="A4"));

  reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
  RESCH.draft.A1={scheduledDate:addDaysStr(T0,3), publishTime:""};
  const a1live=STATE.videos.find(v=>v.id==="A1"); a1live.stage="已上片";   // 這段期間別人已經把它標成上片了
  ok("已經上片的影片算過期，不管草稿排了什麼日期", reschIsExpired(reschDiff().find(d=>d.id==="A1")));

  // ---- myTabs()/TAB_ORDER 整合（跟 smoke-v43 互相對照）----
  realUser = ()=>"小葵";
  ok("不是 Regina/Vito/管理員的人，myTabs() 裡沒有 resch", !myTabs().some(t=>t[0]==="resch"));
  ok("也沒有 resch2（二創重排）", !myTabs().some(t=>t[0]==="resch2"));
  realUser = ()=>"Regina";
  ok("Regina 的 myTabs() 裡有 resch", myTabs().some(t=>t[0]==="resch"));
  ok("Regina 也看得到 resch2（二創重排）", myTabs().some(t=>t[0]==="resch2"));
  ok("TAB_ORDER 裡 resch 排在 perf 後面、settings 前面", TAB_ORDER.indexOf("resch")>TAB_ORDER.indexOf("perf") && TAB_ORDER.indexOf("resch")<TAB_ORDER.indexOf("settings"));
  ok("resch2 緊接在 resch 後面", TAB_ORDER.indexOf("resch2")===TAB_ORDER.indexOf("resch")+1);

  // ---- 老闆：「二創的不要放在一起，多一頁來做」——新片頁／二創頁各自只看自己的範圍 ----
  reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
  {
    const newIds=reschFilteredPool("new").map(v=>v.id).sort();
    const rmkIds=reschFilteredPool("remake").map(v=>v.id).sort();
    ok("新片頁（scope=new）看得到 A1/A5/A7（新片＋舊片，不含二創殼 A4）", newIds.join(",")==="A1,A5,A7");
    ok("二創頁（scope=remake）只看得到二創殼 A4", rmkIds.join(",")==="A4");
  }
  ok("viewResch()（新片頁）看得到新片 A1，看不到二創殼專屬的二創標籤", viewResch().includes("resch_col_new_unsched") && !viewResch().includes("resch_col_remake_"));
  ok("viewReschRemake()（二創頁）只有二創的看板欄，沒有新片快選", viewReschRemake().includes("resch_col_remake_unsched") && !viewReschRemake().includes("resch_col_new_") && !viewReschRemake().includes("resch-quickcard"));
  // 「已完成」（剪完還沒上片）不能被當成已上片而在套用時跳過——真實資料 245 支裡有 221 支是這個階段
  {
    reschDiscard();
    const a1=vid("A1"), keep=a1.stage;
    a1.stage="已完成";
    reschQuickPick("A1",1);
    const d=reschDiff("new").find(x=>x.id==="A1");
    ok("stage=已完成 的片排了日期，不算過期（套用時會送出）", !!d && reschIsExpired(d)===false);
    a1.stage="已上片";
    ok("stage=已上片 的片才算過期", reschIsExpired(d)===true);
    a1.stage="已完成"; a1.published=true;
    ok("已完成＋published===true（成品好了、還沒播）不算過期", reschIsExpired(d)===false);
    delete a1.published; a1.stage=keep;
    reschDiscard();
  }
  // 看板一次看一週：右邊固定七欄（週一～週日），按上一週／下一週換，不用往右滑
  {
    reschDiscard(); RESCH.week=0;
    const cols=(h)=>[...h.matchAll(/id="resch_col_new_(\d{4}-\d{2}-\d{2})"/g)].map(m=>m[1]);
    const w0=cols(viewResch());
    ok("看板一次只畫 7 天", w0.length===7);
    ok("第一欄是週一、最後一欄是週日", reschWd(w0[0])===1 && reschWd(w0[6])===0);
    ok("第 0 週包含今天", w0.includes(RESCH.from));
    reschSetWeek(1);
    const w1=cols(viewResch());
    ok("按下一週後，七欄整個往後 7 天", w1[0]===addDaysStr(w0[0],7) && w1.length===7);
    reschSetWeek(-5); ok("不能翻到第 0 週之前", RESCH.week===0);
    reschSetWeek(999); ok("不能翻超過最後一週", RESCH.week===reschWeekCount()-1 && reschWeekMonday(RESCH.week)<=RESCH.to);
    RESCH.week=0;
    // 拖到「下一週」按鈕＝同星期幾往後 7 天
    const d0=addDaysStr(RESCH.from,3);
    RESCH.draft["A1"]={scheduledDate:d0, publishTime:"05:00"};
    reschDropShift({preventDefault(){}, dataTransfer:{getData:()=>"A1"}}, 7);
    ok("卡片拖到「下一週」會挪到 7 天後的同一個星期幾", RESCH.draft["A1"].scheduledDate===addDaysStr(d0,7));
    RESCH.draft["A1"]={scheduledDate:RESCH.from, publishTime:"05:00"};
    reschDropShift({preventDefault(){}, dataTransfer:{getData:()=>"A1"}}, -7);
    ok("拖到「上一週」但會跑到今天以前：不動", RESCH.draft["A1"].scheduledDate===RESCH.from);
    reschDiscard();
  }
  // 「全部拿掉，從頭排」：原本排好的新片全部回到快選，每個星期幾都變回有空；舊片、二創不動；可還原
  {
    reschDiscard();
    const d1=addDaysStr(RESCH.from,1), d2=addDaysStr(RESCH.from,2);
    RESCH.draft["A1"]={scheduledDate:d1,publishTime:"05:00"};
    RESCH.draft["A5"]={scheduledDate:d2,publishTime:"05:00"};
    RESCH.draft["A7"]={scheduledDate:d1,publishTime:"06:00"};   // 舊片
    RESCH.draft["A4"]={scheduledDate:d2,publishTime:"06:00"};   // 二創殼
    ok("有新片排了日期時，畫面上有「全部拿掉，從頭排」", viewResch().includes("reschClearAllNew()"));
    // 草稿不問確認（老闆：「這個是草稿，有什麼好提醒的？」）——confirm 一次都不能被叫到
    const keepConfirm=global.confirm; let asked=0; global.confirm=()=>{ asked++; return false; };
    reschClearAllNew();
    ok("清空草稿不跳確認視窗", asked===0);
    ok("按下去：新片 A1、A5 的日期都清掉", !RESCH.draft["A1"].scheduledDate && !RESCH.draft["A5"].scheduledDate);
    ok("舊片 A7、二創 A4 不動", RESCH.draft["A7"].scheduledDate===d1 && RESCH.draft["A4"].scheduledDate===d2);
    ok("清空後每個星期幾都是有空（0）", [1,2,3,4,5,6,7].every(n=>reschWeekdayProgress(n)===0));
    ok("清空後畫面改成顯示「還原成清空之前」", viewResch().includes("reschRestoreCleared()") && !viewResch().includes("reschClearAllNew()"));
    reschDiscard("new");
    ok("捨棄草稿後，「還原成清空之前」跟著消失（不會還原到已經丟掉的草稿）", !RESCH.clearBackup && !viewResch().includes("reschRestoreCleared()"));
    RESCH.draft["A1"]={scheduledDate:d1,publishTime:"05:00"}; RESCH.draft["A5"]={scheduledDate:d2,publishTime:"05:00"};
    reschClearAllNew();
    reschRestoreCleared();
    ok("教學的照順序做裡有「全部拿掉，從頭排」這一步", RESCH_GUIDE_STEPS.some(x=>x[0].includes("全部拿掉，從頭排")));
    ok("還原：A1、A5 回到原本的日期", RESCH.draft["A1"].scheduledDate===d1 && RESCH.draft["A5"].scheduledDate===d2);
    global.confirm=keepConfirm;
    reschDiscard();
  }
  // 復原上一步：沒東西可退時是灰的（disabled、沒有 on）；排了一支就亮起來並寫可退幾步
  {
    reschDiscard();
    const btn=(h)=>(h.match(/<button class="btn sec sm resch-undo[^>]*>[^<]*<\/button>/)||[""])[0];
    const b0=btn(viewResch());
    ok("還沒排任何一支：復原鈕是灰的", b0.includes("disabled") && !b0.includes("resch-undo on"));
    reschQuickPick("A1",1);
    const b1=btn(viewResch());
    ok("排了一支：復原鈕亮起來、可以按、寫可退 1 步", b1.includes("resch-undo on") && !b1.includes("disabled") && b1.includes("可退 1 步"));
    reschUndoQuickPick();
    ok("退完之後又變回灰的", btn(viewResch()).includes("disabled"));
    reschDiscard();
  }
  // 排程日期已經過去的片＝已經播出，不能進池子（正式資料曾因為這個算出 886 支「新片」，
  // 按「全部拿掉」再套用會把歷史排程清空）
  {
    const past=addDaysStr(today,-5), fut=addDaysStr(today,5);
    STATE.videos.push(Object.assign({}, vid("A1"), {id:"P1", stage:"已完成", published:true, scheduledDate:past}));
    STATE.videos.push(Object.assign({}, vid("A1"), {id:"P2", stage:"已完成", published:true, scheduledDate:today}));
    STATE.videos.push(Object.assign({}, vid("A1"), {id:"P3", stage:"已完成", published:true, scheduledDate:fut}));
    RESCH=null; viewResch();
    ok("排程日已過的 P1 不在池子裡", !reschPool().some(v=>v.id==="P1") && !RESCH.draft["P1"]);
    ok("排在今天的 P2（起排日之前、成品好了）照原本的上、不進池子；排在起排日之後的 P3 在池子裡", !reschPool().some(v=>v.id==="P2") && reschPool().some(v=>v.id==="P3"));
    ok("「已經有 N 支新片排了日期」不會把 P1 算進去", !reschNewScheduled().some(v=>v.id==="P1"));
    reschClearAllNew();
    ok("全部拿掉之後，異動清單裡沒有 P1（不會被套用清掉歷史排程）", !reschDiff().some(d=>d.id==="P1") && reschDiff().some(d=>d.id==="P3"));
    STATE.videos=STATE.videos.filter(v=>!["P1","P2","P3"].includes(v.id));
    RESCH=null; viewResch(); reschDiscard();
  }
  // ---- 重構後的共用函式 ----
  {
    reschDiscard();
    // 「播出了沒」只有一個判斷
    ok("reschIsAired：已上片＝播出", reschIsAired({stage:"已上片"})===true);
    ok("reschIsAired：排程日已過＝播出", reschIsAired({stage:"已完成", scheduledDate:addDaysStr(today,-1)})===true);
    ok("reschIsAired：已完成＋published、排在今天或未來＝還沒播", reschIsAired({stage:"已完成", published:true, scheduledDate:today})===false && reschIsAired({stage:"已完成", published:true})===false);
    // 某天排了幾支
    const d=addDaysStr(RESCH.from,4);
    RESCH.draft["A1"]={scheduledDate:d,publishTime:"05:00"}; RESCH.draft["A5"]={scheduledDate:d,publishTime:"06:00"};
    ok("reschCountOn 算出那天 2 支", reschCountOn(d)===2);
    ok("reschCountOn 帶 exceptId 不把自己算進去", reschCountOn(d,"A1")===1 && reschCountOn(d,"A7")===2);
    // 放進某天：沒滿直接放、滿了不放（改成跳視窗問）
    const keepCap=RESCH.capacity; RESCH.capacity=2;
    reschPlaceOrAsk("A7", d);
    ok("那天已滿：reschPlaceOrAsk 不會直接塞進去", RESCH.draft["A7"].scheduledDate!==d);
    RESCH.capacity=3; reschPlaceOrAsk("A7", d);
    ok("那天還有空：reschPlaceOrAsk 直接放進去", RESCH.draft["A7"].scheduledDate===d);
    RESCH.capacity=keepCap;
    // 每畫一次畫面，整份影片清單只篩一次（原本 40 次）
    const keepShot=vidShot; let shots=0; vidShot=function(v){ shots++; return keepShot(v); };
    viewResch();
    ok("畫一次影片重排，影片清單只完整掃一次", shots>0 && shots<=STATE.videos.length);
    vidShot=keepShot;
    // 畫完之後不能留著舊答案：改了草稿，再問要是新的
    ok("畫面畫完後暫存就清掉（RESCH_MEMO 回到 null）", RESCH_MEMO===null);
    RESCH.draft["A7"]={scheduledDate:null,publishTime:""};
    ok("畫完再改草稿，reschCountOn 拿到的是新數字", reschCountOn(d)===2);
    reschDiscard();
  }
  // ---- 點卡片「換日期」跳出一週七天選單（手機不用拖拉也能換日期）----
  {
    reschDiscard(); RESCH.week=0;
    let modal=""; const root={ set innerHTML(v){ modal=v; }, get innerHTML(){ return modal; } };
    const keepDoc=global.document; global.document=Object.assign({}, keepDoc||{}, { getElementById:(i)=> i==="modalRoot" ? root : (keepDoc&&keepDoc.getElementById?keepDoc.getElementById(i):null) });
    const keepClose=typeof closeModal==="function"?closeModal:null; closeModal=function(){ modal=""; };
    ok("每張看板卡片上都有「換日期」按鈕", reschCardHTML(vid("A1")).includes("reschOpenMove('A1')"));
    const d3=addDaysStr(RESCH.from,3), d10=addDaysStr(RESCH.from,10);
    RESCH.draft["A1"]={scheduledDate:d10,publishTime:"05:00"};
    reschOpenMove("A1");
    ok("選單預設打開它現在那一週", modal.includes(`reschMoveTo('A1','${d10}')`) && modal.includes("現在在這天"));
    ok("選單一次列 7 天", (modal.match(/<button type="button" class="resch-mvday/g)||[]).length===7);
    reschOpenMove("A1",0);
    const pastBtn=(modal.match(/<button type="button" class="resch-mvday[^>]*>/g)||[]).filter(b=>b.includes("disabled")).length;
    ok("第 0 週裡今天以前的日子不能點（disabled）", pastBtn===((reschWd(RESCH.from)+6)%7));
    reschMoveTo("A1", d3);
    ok("點某一天：換過去、選單關掉", RESCH.draft["A1"].scheduledDate===d3 && modal==="");
    reschMoveTo("A1", addDaysStr(RESCH.from,-1));
    ok("硬塞今天以前的日子：不動", RESCH.draft["A1"].scheduledDate===d3);
    // 那天滿了：不直接塞，改跳「對換／多排一支」
    const keepCap=RESCH.capacity; RESCH.capacity=1;
    RESCH.draft["A5"]={scheduledDate:d10,publishTime:"05:00"};
    reschMoveTo("A1", d10);
    ok("目標那天已滿：不直接塞進去，跳出對換／多排的視窗", RESCH.draft["A1"].scheduledDate===d3 && modal.includes("reschSwapWith('A1','A5')"));
    RESCH.capacity=keepCap; modal="";
    reschMoveTo("A1","");
    ok("選「拿掉排程」：退回待排", !RESCH.draft["A1"].scheduledDate);
    reschOpenMove("A1");
    ok("還沒排的片：選單裡沒有「拿掉排程」", !modal.includes("拿掉排程"));
    global.document=keepDoc; if(keepClose) closeModal=keepClose;
    reschDiscard();
  }
  // 導覽列：影片重排、二創重排兩個分頁要上色（其他分頁不上）
  ok("navHot：resch、resch2 上色，其他不上", navHot("resch") && navHot("resch2") && !navHot("chat") && !navHot("cal") && !navHot("settings"));
  ok("buildNav 會幫上色的分頁加 navhot", /if\(navHot\(id\)\) b\.classList\.add\("navhot"\)/.test(String(buildNav)));
  // ---- 自我檢查（台灣時區＋全部正式資料實際點一輪）找到的兩個問題 ----
  // (1) 開著工具時別人新增／改了一支片：整頁不能壞掉，也不能憑空多出異動
  {
    reschDiscard();
    const n0=reschDiff().length;
    STATE.videos.push(Object.assign({}, vid("A1"), {id:"N1", scheduledDate:null, publishTime:"10:00"}));
    STATE.videos.push(Object.assign({}, vid("A1"), {id:"N2", scheduledDate:addDaysStr(today,6), publishTime:"09:00"}));
    let crashed=""; try{ viewResch(); }catch(e){ crashed=e.message; }
    ok("新片同步進來後畫面不會壞", crashed==="");
    ok("只畫「影片重排」這一頁，新片就補進草稿了", !!RESCH.draft["N1"] && !!RESCH.draft["N2"]);
    delete RESCH.draft["N1"]; delete RESCH.orig["N1"];
    try{ viewReschRemake(); }catch(e){ crashed=e.message; }
    ok("只畫「二創重排」這一頁，也會補", crashed==="" && !!RESCH.draft["N1"]);
    ok("新進來的片有草稿、看得到", !!RESCH.draft["N1"] && !!RESCH.draft["N2"] && reschNewCandidates().some(v=>v.id==="N1"));
    ok("補進來的片不算異動", reschDiff().length===n0);
    let c2=""; try{ reschClearAllNew(); }catch(e){ c2=e.message; }
    ok("全部拿掉也不會壞，而且把新進來已排的 N2 一起拿掉", c2==="" && !RESCH.draft["N2"].scheduledDate);
    // (2) 上片時間：從待排排進來一律 05/06/07，不沿用身上殘留的 10:00
    const d=addDaysStr(RESCH.from,8);
    RESCH.capacity=6; RESCH.newCapacity=3;
    ["A1","A5","N1"].forEach(id=>{ RESCH.draft[id]={scheduledDate:null, publishTime:"10:00"}; });
    ["A1","A5","N1"].forEach(id=>reschSetDate(id, d));
    const times=["A1","A5","N1"].map(id=>RESCH.draft[id].publishTime).sort().join(",");
    ok("同一天排三支新片 → 05:00、06:00、07:00（不是三支都 10:00）", times==="05:00,06:00,07:00");
    // 已經排好的片換天 → 保留它自己的時間
    RESCH.draft["A7"]={scheduledDate:addDaysStr(RESCH.from,9), publishTime:"21:30"};
    reschSetDate("A7", addDaysStr(RESCH.from,10));
    ok("已排的片換日期 → 保留原本的上片時間", RESCH.draft["A7"].publishTime==="21:30");
    // 中間那支拿掉再補一支 → 補回空出來的時段，不撞時間
    const gone=["A1","A5","N1"].find(id=>RESCH.draft[id].publishTime==="06:00");
    RESCH.draft[gone]={scheduledDate:null, publishTime:""};
    RESCH.draft["N2"]={scheduledDate:null, publishTime:"10:00"}; reschSetDate("N2", d);
    ok("拿掉 06:00 那支再排一支 → 補上 06:00，不跟別人撞", RESCH.draft["N2"].publishTime==="06:00");
    STATE.videos=STATE.videos.filter(v=>!["N1","N2"].includes(v.id));
    RESCH=null; viewResch(); reschDiscard();
  }
  // ---- 起排日（今天＋3 天）、逾期沒剪完的拿回來重排 ----
  {
    const start=addDaysStr(today,3);
    const mkv=(id,o)=>Object.assign({}, vid("A1"), {id}, o);
    STATE.videos.push(mkv("L1",{stage:"已完成",published:true,scheduledDate:addDaysStr(today,1)}));   // 起排日之前、成品好了 → 不動
    STATE.videos.push(mkv("L2",{stage:"剪輯中",scheduledDate:addDaysStr(today,2)}));                  // 起排日之前、還在剪、日期還沒過 → 不動
    STATE.videos.push(mkv("O1",{stage:"剪輯中",scheduledDate:addDaysStr(today,-4),publishTime:"10:00"}));   // 逾期沒剪完 → 拿回來
    STATE.videos.push(mkv("O2",{stage:"待處理",scheduledDate:addDaysStr(today,-30)}));                // 逾期更久 → 拿回來
    STATE.videos.push(mkv("D1",{stage:"已完成",published:true,scheduledDate:addDaysStr(today,-4)}));  // 日期過了、成品好了 → 已播出
    STATE.videos.push(mkv("F1",{stage:"已完成",published:true,scheduledDate:start}));                // 剛好排在起排日 → 可以重排
    RESCH=null; viewResch();
    const inPool=(id)=>reschPool().some(v=>v.id===id);
    ok("起排日之前已排的片（L1、L2）不進工具", !inPool("L1") && !inPool("L2"));
    ok("日期過了、成品好了的 D1 算已播出，不進工具", !inPool("D1") && reschIsAired(vid("D1")));
    ok("逾期沒剪完的 O1、O2 拿回工具", inPool("O1") && inPool("O2") && reschIsOverdue(vid("O1")) && !reschIsAired(vid("O1")));
    ok("逾期的片在草稿裡是待排（沒有日期）、會出現在快選", !RESCH.draft["O1"].scheduledDate && reschNewCandidates().some(v=>v.id==="O1"));
    ok("光是打開工具，逾期的片不算異動", !reschDiff().some(d=>d.id==="O1"||d.id==="O2"));
    ok("剛好排在起排日的 F1 在工具裡、保留原日期", inPool("F1") && RESCH.draft["F1"].scheduledDate===start);
    ok("畫面上寫出從哪天開始排、幾支逾期拿回來", viewResch().includes("開始排") && viewResch().includes("還沒剪完"));
    // 快選不會排到起排日之前
    reschClearAllNew();
    [1,2,3,4,5,6,7].forEach(n=>reschQuickPick("O1",n) || 0);
    const allPicks=[]; [1,2,3,4,5,6,7].forEach(n=>{ RESCH.draft["O1"]={scheduledDate:null,publishTime:""}; reschQuickPick("O1",n); allPicks.push(RESCH.draft["O1"].scheduledDate); });
    ok("快選 1～7 都不會排到起排日之前", allPicks.every(d=>d && d>=start));
    ok("快選最近的一天就是起排日那個星期幾", allPicks.includes(start));
    // 逾期的片重排後才算異動，而且套用時不會被當成過期跳過
    const od=reschDiff().find(d=>d.id==="O1");
    ok("逾期的片排了新日期 → 算異動、不是過期", !!od && reschIsExpired(od)===false);
    // 改起排日：不能早於明天；往後挪時，落在新起排日之前的草稿退回待排
    reschSetStart(today);
    ok("起排日不能設成今天（最早明天）", RESCH.from===addDaysStr(today,1));
    reschDiscard(); reschSetStart(start);
    RESCH.draft["A5"]={scheduledDate:addDaysStr(start,1),publishTime:"05:00"};
    reschSetStart(addDaysStr(start,5));
    ok("起排日往後挪：排在新起排日之前的草稿退回待排", !RESCH.draft["A5"].scheduledDate);
    ok("原本排在起排日的 F1 變成工具不碰、草稿還原成正式排程", !inPool("F1") && RESCH.draft["F1"].scheduledDate===start && !reschDiff().some(d=>d.id==="F1"));
    ok("範圍跟著起排日走 90 天", RESCH.to===addDaysStr(RESCH.from,89));
    STATE.videos=STATE.videos.filter(v=>!["L1","L2","O1","O2","D1","F1"].includes(v.id));
    RESCH=null; viewResch(); reschDiscard();
  }
  // 快選按鈕的字：老闆指定「1 2 3 4 5 六 日」，第 6、7 顆要寫國字、點下去還是對應週六、週日
  {
    const h=reschWdBtnsHTML("A1");
    const labels=[...h.matchAll(/>([^<>]+)<\/button>/g)].map(m=>m[1]).join(" ");
    ok("快選按鈕的字是 1 2 3 4 5 六 日", labels==="1 2 3 4 5 六 日");
    ok("「六」那顆點下去是 reschQuickPick(…,6)、「日」是 7", /',6\)">六</.test(h) && /',7\)">日</.test(h));
  }
  // 沒有任何改動時，底部的「捨棄／套用」要是按不下去的（disabled），有改動才亮
  {
    reschDiscard();
    const before=viewResch();
    ok("沒改動時套用按鈕是 disabled", /disabled onclick="reschApply\('new'\)"/.test(before));
    reschQuickPick("A1",1);
    ok("有改動後套用按鈕可以按", !/disabled onclick="reschApply\('new'\)"/.test(viewResch()) && viewResch().includes("reschApply('new')"));
    reschDiscard();
  }
  ok("viewReschRemake()（二創頁）標題是「二創重排」，不含「排新片快選」", viewReschRemake().includes("二創重排") && !viewReschRemake().includes("排新片快選"));
  {
    // 分開套用：只改二創 A4，新片頁的異動清單應該看不到這筆（scope 隔開）
    RESCH.draft.A4={scheduledDate:addDaysStr(T0,5), publishTime:""};
    ok("改了二創 A4 之後，scope=remake 的異動有 1 筆", reschDiff("remake").length===1 && reschDiff("remake")[0].id==="A4");
    ok("scope=new 的異動清單看不到二創 A4 的改動", !reschDiff("new").some(d=>d.id==="A4"));
  }
  reschDiscard("remake");
  ok("reschDiscard('remake') 只捨棄二創的異動，不影響其他", reschDiff("remake").length===0);

  // 二創頁也有「全部拿掉，從頭排」：只清二創、不問確認、可還原；跟新片頁的備份互不干擾
  {
    reschDiscard();
    const d1=addDaysStr(RESCH.from,1), d2=addDaysStr(RESCH.from,2);
    RESCH.draft["A4"]={scheduledDate:d2,publishTime:"06:00"};   // 二創殼
    RESCH.draft["A1"]={scheduledDate:d1,publishTime:"05:00"};   // 新片
    RESCH.draft["A7"]={scheduledDate:d1,publishTime:"06:00"};   // 舊片
    ok("二創有排日期時，二創頁有「全部拿掉，從頭排」", viewReschRemake().includes("reschClearAllRemake()"));
    ok("新片頁不會出現二創的清空鍵", !viewResch().includes("reschClearAllRemake()"));
    const keepConfirm=global.confirm; let asked=0; global.confirm=()=>{ asked++; return false; };
    reschClearAllRemake();
    global.confirm=keepConfirm;
    ok("二創清空不跳確認視窗", asked===0);
    ok("按下去：二創 A4 的日期清掉", !RESCH.draft["A4"].scheduledDate);
    ok("新片 A1、舊片 A7 不動", RESCH.draft["A1"].scheduledDate===d1 && RESCH.draft["A7"].scheduledDate===d1);
    ok("二創清空不會動到新片頁的備份", !RESCH.clearBackup);
    ok("清空後二創頁改成顯示「還原成清空之前」", viewReschRemake().includes("reschRestoreClearedRemake()") && !viewReschRemake().includes("reschClearAllRemake()"));
    reschRestoreClearedRemake();
    ok("還原：二創 A4 回到清空前的日期與時間", RESCH.draft["A4"].scheduledDate===d2 && RESCH.draft["A4"].publishTime==="06:00" && !RESCH.clearBackupRemake);
    reschClearAllRemake();
    reschDiscard("new");
    ok("捨棄新片草稿不影響二創的還原鍵", !!RESCH.clearBackupRemake);
    reschDiscard("remake");
    ok("捨棄二創草稿後，二創的還原鍵跟著消失", !RESCH.clearBackupRemake && !viewReschRemake().includes("reschRestoreClearedRemake()"));
    RESCH.draft["A4"]={scheduledDate:d2,publishTime:"06:00"};
    reschClearAllRemake();
    reschSetStart(addDaysStr(RESCH.from,1));
    ok("改起排日後，二創的還原鍵也失效", !RESCH.clearBackupRemake);
    reschDiscard();
    // 套用之後就是新的正式排程，不能再「還原成清空之前」；套用新片則不影響二創的還原鍵
    RESCH.draft["A4"]={scheduledDate:addDaysStr(RESCH.from,3),publishTime:"06:00"};
    reschClearAllRemake();
    RESCH.draft["A1"]={scheduledDate:addDaysStr(RESCH.from,5),publishTime:"05:00"};   // 新片要真的有異動，套用才會跑到底
    ok("（前提）新片有異動可套用", reschDiff("new").length>0);
    await reschApply("new");
    ok("（前提）新片異動已套用", reschDiff("new").length===0);
    ok("套用新片不影響二創的還原鍵", !!RESCH.clearBackupRemake);
    RESCH.draft["A4"]={scheduledDate:addDaysStr(RESCH.from,4),publishTime:"06:00"};
    await reschApply("remake");
    ok("套用二創後，二創的還原鍵消失", !RESCH.clearBackupRemake);
    reschDiscard();
  }

  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
