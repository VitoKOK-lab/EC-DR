// v265：新增影片先選類型；「Jessica 成品」存下去直接是剪輯完成、已審過，帶 Jessica 標籤。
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



// ── v265 ──
let pass=0, fail=0;
const ok=(n,c,x)=>{ if(c) pass++; else { fail++; console.log("FAIL:",n,x===undefined?"":x); } };
const made=()=>writes.filter(w=>w[0]==="set"&&w[1]==="videos").map(w=>w[3]);
(async()=>{
  global.confirm=()=>true;
  // ① 按「新增一支」先選是哪一種
  reset([v_("A")], "巧芸", "editor");
  ok("影片庫的新增鈕改成先開選單", /onclick="newVideoPick\(\)"/.test(APP) && !/<button class="btn sm" onclick="newSimpleVideo\(\)">/.test(APP));
  newVideoPick();
  ok("選單有『一般新增』", /onclick="newSimpleVideo\(\)"/.test(modalHTML));
  ok("選單有『Jessica 成品』", /onclick="newSimpleVideo\(null,\{done:'Jessica'\}\)"/.test(modalHTML) && modalHTML.includes("Jessica"));
  // ② Jessica 成品：存下去直接是「剪輯完成、已審過」
  newSimpleVideo(null,{done:"Jessica"});
  ok("視窗標明這是 Jessica 成品", modalHTML.includes("Jessica") && modalHTML.includes("直接"));
  ok("文案不是必填", !/影片文案[^<]*必填/.test(modalHTML));
  fields.sv_name="黑鏡鑽戒"; fields.sv_vcopy=""; fields.sv_link="https://drive.google.com/drive/folders/J1"; fields.sv_date=""; fields.sv_time=""; fields.sv_lang="";
  let r=await confirmBtn.onclick();
  let v=made()[0];
  ok("沒填文案也存得進去", !!v, r);
  v=v||{};
  ok("階段直接是已完成", v.stage==="已完成", v.stage);
  ok("有完成時間", /^\d{4}-\d\d-\d\dT/.test(String(v.finishedAt||"")));
  ok("不用再審（審片狀態＝通過）", v.reviewStatus==="通過" && !!v.reviewedAt && v.reviewedBy==="巧芸", [v.reviewStatus,v.reviewedBy]);
  ok("帶 Jessica 標籤", Array.isArray(v.tags) && v.tags.includes("Jessica"), v.tags);
  ok("剪輯人員記 Jessica", v.editor==="Jessica", v.editor);
  ok("沒排日期就是 null（進未排日期）", v.scheduledDate===null);
  ok("片名、資料夾照填的存", v.rawName==="黑鏡鑽戒" && v.driveFolder==="https://drive.google.com/drive/folders/J1");
  ok("跟按『剪輯完成』寫的旗標一致", v.published===true && v.backupDone===true && v.socialScheduled===true && v.locked===true);
  // 放進系統後的樣子
  reset([v], "巧芸", "editor");
  const j=vid(v.id);
  ok("畫面上顯示剪輯完成，不是待審核", dispStage(j)==="已完成", dispStage(j));
  ok("不會進審片清單", !needsReview(j));
  ok("落在影片庫『剪輯完成』那一頁", vidGroupOf(j)==="done", vidGroupOf(j));
  ok("算已拍（不會出現在未拍）", vidShot(j) && !vidNotShot(j));
  ok("最終標題可以填", finalTitleOpen(j));
  ok("記下這是成品直接建檔（readyMade）", j.readyMade==="Jessica", j.readyMade);
  ok("不亮『缺文案』（成品沒有口播稿這一步）", !vidMissing(j).map(x=>x.k).includes("copy"), vidMissing(j).map(x=>x.k));
  ok("沒排日期照樣提醒", vidMissing(j).map(x=>x.k).includes("date"));
  ok("一般的片沒文案照樣亮『缺文案』", vidMissing(v_("N",{videoCopy:"",stage:"已完成"})).map(x=>x.k).includes("copy"));
  ok("用標籤搜得到", qMatch(vidSearchText(j),"jessica"));
  openVideoModal(v.id, true);
  const locked=(modalHTML.match(/<(input|select|textarea)[^>]*(readonly|disabled)[^>]*>/g)||[]).map(x=>(x.match(/id="([^"]*)"/)||[])[1]);
  ok("編輯視窗裡片名、最終標題、日期都沒有鎖", !locked.includes("e_raw") && !locked.includes("e_final") && !locked.includes("e_date"), locked);
  // ③ 有填日期、有商品
  reset([v_("A")], "巧芸", "editor");
  newSimpleVideo([{name:"撥號鍵項鍊", link:"https://www.tzgrotw.tw/products/x", salePrice:1280}],{done:"Jessica"});
  fields.sv_name="撥號鍵項鍊短片"; fields.sv_date="2027-01-05"; fields.sv_time="18:00";
  const realCP=collectProducts; collectProducts=()=>[{name:"撥號鍵項鍊", link:"https://www.tzgrotw.tw/products/x", salePrice:1280}];
  await confirmBtn.onclick(); v=made()[0]||{}; collectProducts=realCP;
  ok("有填日期就直接排上去", v.scheduledDate==="2027-01-05" && v.publishTime==="18:00", [v.scheduledDate,v.publishTime]);
  ok("有商品時 Jessica 與寵粉兩個標籤都在", (v.tags||[]).includes("Jessica") && (v.tags||[]).includes("寵粉"), v.tags);
  // ④ 片名還是必填、重複提醒還在
  reset([v_("A",{rawName:"黑鏡鑽戒"})], "巧芸", "editor");
  newSimpleVideo(null,{done:"Jessica"}); fields.sv_name="";
  r=await confirmBtn.onclick();
  ok("片名空白擋下來", !made().length);
  let asked=0; global.confirm=()=>{ asked++; return false; };
  newSimpleVideo(null,{done:"Jessica"}); fields.sv_name="黑鏡鑽戒";
  await confirmBtn.onclick();
  ok("片名重複一樣會問", asked===1 && !made().length, asked);
  global.confirm=()=>true;
  // ⑤ 一般新增一個字都不能變
  reset([v_("A")], "巧芸", "editor");
  newSimpleVideo();
  ok("一般新增的文案仍然必填", /影片文案[^<]*必填/.test(modalHTML));
  fields.sv_name="一般的毛片"; fields.sv_vcopy="";
  r=await confirmBtn.onclick();
  ok("一般新增沒文案照樣擋", !made().length);
  fields.sv_vcopy="口播稿"; await confirmBtn.onclick(); v=made()[0]||{};
  ok("一般新增還是待處理、沒有 Jessica 標籤、沒有審片狀態", v.stage==="待處理" && !(v.tags||[]).includes("Jessica") && !v.reviewStatus && !v.editor && !v.finishedAt, [v.stage,v.tags,v.reviewStatus,v.editor]);
  console.log(pass+" passed, "+fail+" failed");
  process.exit(fail?1:0);
})().catch(e=>{ console.log("FAIL: 測試本身丟錯", e&&e.stack); process.exit(1); });
