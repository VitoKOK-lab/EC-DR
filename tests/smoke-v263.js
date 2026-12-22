// v263：影片明細多一格「影片最終標題」（排在原始片名上面），打它也搜得到。
const fs=require("fs"), path=require("path");
const APP=fs.readFileSync(path.join(__dirname,"..","app.js"),"utf8");
let src=APP.replace(/^let /gm,"").replace(/^const /gm,"");
const el=()=>({value:"",innerHTML:"",textContent:"",className:"",style:{},checked:false,tagName:"DIV",dataset:{},
  disabled:false,readOnly:false,isConnected:true,scrollTop:0,rows:1,
  classList:{toggle(){},add(){},remove(){},contains(){return false;}},
  addEventListener(){},appendChild(){},querySelector(){return null;},querySelectorAll(){return [];},
  getAttribute(){return null;},setAttribute(){},closest(){return null;},focus(){},click(){},
  insertAdjacentHTML(p,h){ this.innerHTML+=h; },
  getBoundingClientRect(){return{top:0,left:0,bottom:0,right:0};}});
const store={};
global.localStorage={getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v);},removeItem:k=>{delete store[k];}};
let modalHTML="", viewEl=el(), fields={};
// showModal 用 btn.onclick=… 掛確認鍵 —— 每次 getElementById 回新物件的話那個 handler 就掉了，
// 所以這顆要固定同一個
const confirmBtn=el();
global.document={getElementById:(id)=>{ if(id==="view") return viewEl;
    if(id==="modalConfirm") return confirmBtn;
    if(fields[id]===undefined && /^(e_rawlink|bl\d)$/.test(id)) return null;   // 併掉的欄位真的不在
    const e=el(); if(fields[id]!=null) e.value=fields[id];
    if(id==="modalRoot"){Object.defineProperty(e,"innerHTML",{set(v){modalHTML=v;},get(){return modalHTML;}});} return e;},
  get activeElement(){return null;},
  addEventListener(){},createElement:()=>el(),body:{classList:{toggle(){},add(){},remove(){}}},
  querySelector:()=>null,querySelectorAll:()=>[]};
global.window={addEventListener(){},innerWidth:1200,innerHeight:800,scrollY:0,scrollTo(){},DB:null,
  location:{reload(){}}, open:()=>({})};
global.requestAnimationFrame=(f)=>f(); global.navigator={onLine:true};
global.confirm=()=>true; global.prompt=()=>null;
eval(src);

const FAM="https://drive.google.com/drive/folders/FAMILY-1";
const OLDRAW="https://drive.google.com/file/OLD-RAW";
const v_=(id,o)=>Object.assign({id,code:"C"+id,name:"標題"+id,rawName:"中文原始片名",videoCopy:"中文口播稿",
  nameEn:"",videoCopyEn:"",rawLink:"",lib:"",stage:"待處理",editor:"",claimedBy:"",assignedTo:"",
  scheduledDate:null,finishedAt:"",publishedLink:"",driveFolder:"",reviewStatus:"",locale:"",channel:"",
  origLang:"",account:"",sourceVideoId:"",cover:"",remakes:[],tags:[],products:[],usageHistory:[],metrics:[]},o||{});
let writes=[];
function reset(videos, who, role){
  modalHTML=""; viewEl.innerHTML=""; fields={}; writes=[];
  global.window.DB={ set:async(c,id,o)=>{writes.push(["set",c,id,o]);},
    update:async(c,id,p)=>{writes.push(["update",c,id,p]);},
    del:async()=>{}, scheduleSet:async()=>{}, setSettings:async()=>{}, videosWatched:()=>true };
  const raw={ users:[{name:"小葵",role:"editor"},{name:"管理員",role:"boss"},{name:"Anna",role:"intl"}],
    settings:{dailyTarget:4,videoTags:["新片"],sources:["自製"],postPlatforms:[],
      intlAccounts:[{locale:"en",name:"tiktok-EN"}],shopeeAccounts:["蝦皮店A"],msAccounts:[],
      exchangeRates:{},contacts:[],reviewSince:"2020-01-01"},
    schedule:{}, tasks:{}, shifts:{}, logs:[], deletedVideos:[], videos:videos };
  LAST_RAW=raw; STATE=decorate(raw);
  localStorage.setItem("ecdr_user", who||"小葵"); localStorage.setItem("ecdr_role", role||"editor");
  VIEW_AS=null; BRAND="";
}

// ── 影片最終標題 ──
let pass=0, fail=0;
const ok=(n,c,x)=>{ if(c) pass++; else { fail++; console.log("FAIL:",n,x===undefined?"":x); } };
(async()=>{
  const F="終版大標ABC";
  // 簡轉繁靠外部函式庫，測試裡放一個替身
  __s2t=(x)=>x.replace("这是最终标题","這是最終標題");
  // 編輯畫面：有這一格，而且排在原始片名上面
  reset([v_("A",{finalTitle:F,stage:"剪輯中"})]);
  openVideoModal("A", true);
  ok("編輯畫面有「影片最終標題」欄位", modalHTML.includes('id="e_final"') && modalHTML.includes("影片最終標題"));
  ok("欄位帶出原本的值", new RegExp('id="e_final" value="'+F+'"').test(modalHTML));
  ok("排在原始片名上面", modalHTML.indexOf('id="e_final"')>=0 && modalHTML.indexOf('id="e_final"')<modalHTML.indexOf('id="e_raw"'));
  // 唯讀明細
  modalHTML=""; openVideoModal("A", false);
  ok("明細顯示最終標題，排在原始片名上面", modalHTML.includes(F) && modalHTML.indexOf("影片最終標題")>=0 && modalHTML.indexOf("影片最終標題")<modalHTML.indexOf("原始片名"));
  // 存檔
  const fill=()=>{ fields.e_code="CA"; fields.e_raw="中文原始片名"; fields.e_vcopy="稿"; fields.e_drive=""; fields.e_src="自製";
    fields.e_stage="剪輯中"; fields.e_editor=""; fields.e_date=""; fields.e_ref=""; fields.e_note=""; fields.e_url=""; };
  const saved=()=>(writes.find(w=>w[1]==="videos")||[])[3];
  reset([v_("A",{stage:"剪輯中"})]); openVideoModal("A", true); fill(); fields.e_final="  这是最终标题  ";
  await saveVideo("A");
  ok("存得進去（去頭尾空白、轉繁體）", !!saved() && saved().finalTitle==="這是最終標題", saved()&&saved().finalTitle);
  reset([v_("A",{finalTitle:F,stage:"剪輯中"})]); openVideoModal("A", true); fill(); fields.e_final="";
  await saveVideo("A");
  ok("清空就真的清空", !!saved() && saved().finalTitle==="");
  // 沒有這一格的視窗不要洗掉舊值
  reset([v_("A",{finalTitle:F,stage:"剪輯中"})]); openVideoModal("A", true); fill();
  const keep=document.getElementById; document.getElementById=(id)=>id==="e_final"?null:keep(id);
  await saveVideo("A"); document.getElementById=keep;
  ok("畫面上沒有這一格時保留舊值", !!saved() && saved().finalTitle===F, saved()&&saved().finalTitle);
  ok("新建影片有 finalTitle 欄位", newVideoRecord().finalTitle==="");
  // 拍完、開始剪之前鎖住
  const tag=()=>(modalHTML.match(/<input id="e_final"[^>]*>/)||[""])[0];
  for(const [st,open] of [["待處理",false],["剪輯中",true],["已完成",true],["已上片",true]]){
    reset([v_("A",{stage:st, shotAt:"2026-01-01", driveFolder:"https://x"})]); openVideoModal("A", true);
    ok(st+(open?"：可以輸入":"：鎖住不能輸入"), !!tag() && /readonly/.test(tag())===!open, tag());
  }
  reset([v_("A",{finalTitle:F,stage:"待處理"})]); openVideoModal("A", true); fill(); fields.e_stage="待處理"; fields.e_final="硬改的";
  await saveVideo("A");
  ok("鎖住時存檔不會改到它", !!saved() && saved().finalTitle===F, saved()&&saved().finalTitle);
  // 搜尋：打最終標題找得到
  reset([v_("A",{finalTitle:F,stage:"剪輯中"}), v_("B"), v_("D",{finalTitle:F, lib:"大流"})]);
  VID_Q="終版大標abc";
  ok("影片庫／待認領搜得到（不分大小寫）", vidMatchQ(vid("A")) && !vidMatchQ(vid("B")));
  VID_Q="";
  ok("二創素材搜尋搜得到", rmkSearchPool(F).map(v=>v.id).includes("A"));
  DF_Q=F; ok("大流庫搜得到", dfList().map(v=>v.id).join()==="D", dfList().map(v=>v.id).join()); DF_Q="";
  // 其他清單：凡是搜原始片名的地方，都要一起搜最終標題
  const miss=APP.split("\n").filter(l=>/v\.rawName,\s*v\./.test(l) && !/v\.finalTitle/.test(l));
  ok("沒有任何一個片名搜尋漏掉最終標題", miss.length===0, miss.join(" | ").slice(0,200));
  console.log(pass+" passed, "+fail+" failed");
  process.exit(fail?1:0);
})();
