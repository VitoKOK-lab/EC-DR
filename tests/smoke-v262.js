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
      mk("A1", { tags:["家庭類"], claimedBy:"小葵", editor:"小葵" }),                         // 台灣源片，已拍（有 editor）
      mk("A2", { stage:"已上片" }),                                                           // 已上片 → 不在池子裡
      mk("A3", { locale:"en" }),                                                              // 海外源片 → 不在池子裡（zoneOfVideo!="tw"）
      mk("A4", { channel:"remake", sourceVideoId:"A1", createdAt:"2020-01-01T00:00:00Z" }),    // 二創殼
      mk("A5", { urgent:true }),                                                               // 未拍、急件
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
  ok("池子包含未拍急件 A5", ids.includes("A5"));
}

// ---- reschOpen：一打開就自動把「還沒排日期」的全部先排好一輪預設建議 ----
// （老闆要的「先排一個預設的，然後再讓自己調整」——不用先手動勾幾百支）
reset(); realUser=()=>"Regina"; viewResch();
ok("reschOpen 後 RESCH 有草稿快照", !!RESCH && !!RESCH.draft.A1);
ok("預設範圍是今天起 28 天", RESCH.to === addDaysStr(T0,27));
{
  const unsched=["A1","A4","A5"]; // 這三支在 reset() 裡本來就沒有 scheduledDate
  ok("開工具就自動把本來沒排日期的都排進去了", unsched.every(id=>!!RESCH.draft[id].scheduledDate));
  ok("自動預排也反映在異動清單上（不用等使用者動手）", reschDiff().length===unsched.length);
  const days=reschDateRange(RESCH.from, RESCH.to);
  const perDay={}; days.forEach(d=>perDay[d]=0);
  Object.values(RESCH.draft).forEach(x=>{ if(x.scheduledDate) perDay[x.scheduledDate]=(perDay[x.scheduledDate]||0)+1; });
  ok("自動預排沒有超過每日上限", Object.values(perDay).every(n=>n<=RESCH.capacity));
}
reschDiscard();
ok("捨棄草稿異動後，草稿變回跟正式排程一樣，diff 歸零", reschDiff().length===0);

// ---- reschFilteredPool ----
RESCH.shotFilter="shot";
{
  const ids=reschFilteredPool().map(v=>v.id);
  ok("拍攝狀態=已拍完 只留有 editor/claimedBy 的 A1（A4 是版本一律算已拍）", ids.includes("A1") && ids.includes("A4") && !ids.includes("A5"));
}
RESCH.shotFilter="notshot";
ok("拍攝狀態=未拍 只留 A5", reschFilteredPool().map(v=>v.id).join(",")==="A5");
RESCH.shotFilter="all";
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

// ---- reschSuggestRule：急件優先、不超過每日上限 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
RESCH.capacity=1;
RESCH.from=T0; RESCH.to=addDaysStr(T0,1);
reschSuggestRule();
ok("規則建議：有排出東西（提示訊息出現）", TOASTS.some(t=>t.includes("建議排")));
{
  const days=reschDateRange(RESCH.from, RESCH.to);
  const perDay = {}; days.forEach(d=>perDay[d]=0);
  Object.values(RESCH.draft).forEach(x=>{ if(x.scheduledDate) perDay[x.scheduledDate]=(perDay[x.scheduledDate]||0)+1; });
  ok("規則建議：沒有任何一天超過每日上限", Object.values(perDay).every(n=>n<=RESCH.capacity));
}

// ---- reschDiff / reschApply：只列真的有改的，只寫兩個欄位 ----
reset(); realUser=()=>"Regina"; viewResch(); reschDiscard();
ok("捨棄掉自動預排之後，diff 是空的", reschDiff().length===0);
RESCH.draft.A1={scheduledDate:"2026-03-03", publishTime:"09:00"};
{
  const diff=reschDiff();
  ok("改了 A1 之後 diff 只有 1 筆", diff.length===1 && diff[0].id==="A1");
}
(async()=>{
  await reschApply();
  const a1 = STATE.videos.find(v=>v.id==="A1");
  ok("套用後，正式資料的 scheduledDate 真的被寫入", a1.scheduledDate==="2026-03-03");
  ok("套用後，正式資料的 publishTime 真的被寫入", a1.publishTime==="09:00");
  ok("套用不會動到名字等其他欄位", a1.name==="片A1");
  ok("套用後重新基準，diff 歸零", reschDiff().length===0);

  // ---- myTabs()/TAB_ORDER 整合（跟 smoke-v43 互相對照）----
  realUser = ()=>"小葵";
  ok("不是 Regina/Vito/管理員的人，myTabs() 裡沒有 resch", !myTabs().some(t=>t[0]==="resch"));
  realUser = ()=>"Regina";
  ok("Regina 的 myTabs() 裡有 resch", myTabs().some(t=>t[0]==="resch"));
  ok("TAB_ORDER 裡 resch 排在 perf 後面、settings 前面", TAB_ORDER.indexOf("resch")>TAB_ORDER.indexOf("perf") && TAB_ORDER.indexOf("resch")<TAB_ORDER.indexOf("settings"));

  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
