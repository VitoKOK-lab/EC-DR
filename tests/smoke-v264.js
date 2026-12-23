// v264：搜尋改成多關鍵詞＋簡繁＋忽略標點；新增影片時先提示相似的既有資料。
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


// ── v264 ──
let pass=0, fail=0;
const ok=(n,c,x)=>{ if(c) pass++; else { fail++; console.log("FAIL:",n,x===undefined?"":x); } };
(async()=>{
  __s2t=(x)=>x.replace(/宝/g,"寶").replace(/鉴/g,"鑑").replace(/钱/g,"錢");
  __SIMP_CHARS.add("宝"); __SIMP_CHARS.add("鉴"); __SIMP_CHARS.add("钱");
  const T1="年收入千萬的家庭 夫妻怎麼分工";
  // ① 搜尋規則
  ok("兩個關鍵詞都要符合", qMatch(T1,"千萬 夫妻"));
  ok("順序不拘", qMatch(T1,"夫妻 千萬"));
  ok("其中一個詞不符合就不算", !qMatch(T1,"千萬 離婚"));
  ok("省略原文的空白", qMatch(T1,"家庭夫妻"));
  ok("省略原文的標點", qMatch("別買!別買!這些水晶千萬不要買!","別買別買這些水晶"));
  ok("打了原文沒有的標點也行", qMatch(T1,"家庭，夫妻"));
  ok("簡體輸入找得到繁體", qMatch("寶石鑑定入門","宝石鉴定"));
  ok("繁體輸入找得到簡體片名", qMatch("宝石鉴定入门","寶石鑑定"));
  ok("異體字：手鍊＝手鏈", qMatch("網球手鏈的故事","手鍊") && qMatch("網球手鍊的故事","手鏈"));
  ok("異體字：台＝臺", qMatch("一個臺灣女人","台灣"));
  ok("全形英數", qMatch("Tiffany 鑽戒","ｔｉｆｆａｎｙ"));
  ok("不分大小寫", qMatch("Tiffany 鑽戒","TIFFANY"));
  ok("沒打字＝全部符合", qMatch(T1,"") && qMatch(T1,"   "));
  ok("只打標點不會變成全部符合以外的怪結果", qMatch(T1,"，"));
  ok("網址照樣反查得到", qMatch("https://drive.google.com/drive/folders/ABC-1?usp=x","drive.google.com/drive/folders/ABC-1"));
  // ② 每一個搜尋框都走同一套
  reset([v_("A",{rawName:T1,name:T1,stage:"待處理",driveFolder:"https://d/f1"}), v_("B",{rawName:"紅寶石怎麼挑",name:"紅寶石怎麼挑"}),
         v_("D",{rawName:T1,name:T1,lib:"大流"})]);
  VID_Q="千萬 夫妻"; ok("影片庫", vidMatchQ(vid("A")) && !vidMatchQ(vid("B"))); VID_Q="";
  POOL_Q="夫妻 千萬"; ok("待認領池", poolMatch(vid("A")) && !poolMatch(vid("B"))); POOL_Q="";
  WORK_Q="家庭夫妻"; ok("我的工作", workMatch(vid("A")) && !workMatch(vid("B"))); WORK_Q="";
  ok("二創素材", rmkSearchPool("千萬 夫妻").map(v=>v.id).includes("A") && !rmkSearchPool("千萬 夫妻").map(v=>v.id).includes("B"));
  DF_Q="千萬 夫妻"; ok("大流庫", dfList().map(v=>v.id).join()==="D", dfList().map(v=>v.id).join()); DF_Q="";
  const raw=APP.split("\n").filter(l=>/v\.rawName/.test(l) && /\.includes\(/.test(l));
  ok("沒有任何片名搜尋還在用舊的「整串包含」", raw.length===0, raw.map(l=>l.trim().slice(0,70)).join(" | "));
  const old=APP.split("\n").filter(l=>/vidSearchText\(v\)\.includes\(/.test(l));
  ok("共用欄位清單的三個搜尋框也改了", old.length===0, old.length);
  // ③ 建檔前找相似
  reset([v_("A",{rawName:"身上要有錢喜歡的磁場",code:"2607122",driveFolder:"https://drive.google.com/drive/folders/F1?usp=share"}),
         v_("B",{rawName:"客人15年前買的20萬珠寶 鑑定後估值竟然？"}), v_("C",{rawName:"完全無關的另一支片"}),
         v_("X",{rawName:"身上要有錢喜歡的磁場",deleted:true})]);
  const ids=(a)=>a.map(x=>x.v.id).join();
  ok("片名一模一樣", ids(vidSimilar("身上要有錢喜歡的磁場",""))==="A", ids(vidSimilar("身上要有錢喜歡的磁場","")));
  ok("標成『片名相同』而且算強烈相似", (vidSimilar("身上要有錢喜歡的磁場","")[0]||{}).strong===true);
  ok("只差空白標點也算相同", ids(vidSimilar("身上要有錢，喜歡的磁場！",""))==="A");
  ok("簡體打的也對得到", ids(vidSimilar("身上要有钱喜欢的磁场".replace("喜欢","喜歡").replace("场","場"),""))==="A");
  ok("前面多了流水號（15.）也對得到", ids(vidSimilar("15.客人15年前買的20萬珠寶 鑑定後估值竟然？",""))==="B");
  ok("前面多了流水號 → 視為片名相同（存檔前會問）", (vidSimilar("15.客人15年前買的20萬珠寶 鑑定後估值竟然？","")[0]||{}).strong===true);
  ok("少幾個字的相近片名", ids(vidSimilar("客人15年前買的20萬珠寶鑑定後估值",""))==="B");
  ok("不相干的不會亂報", vidSimilar("今天天氣很好我們去拍片","").length===0, ids(vidSimilar("今天天氣很好我們去拍片","")));
  LAST_RAW.videos.push(v_("S",{rawName:"珠寶"}));
  ok("字太少不比（避免每打一個字就跳一堆）", vidSimilar("珠寶","").length===0, ids(vidSimilar("珠寶","")));
  LAST_RAW.videos.pop();
  ok("同一個資料夾（網址參數不同也算）", ids(vidSimilar("全新的名字完全不一樣", "https://drive.google.com/drive/folders/F1?usp=drive_link"))==="A");
  ok("同資料夾算強烈相似", (vidSimilar("全新的名字完全不一樣","https://drive.google.com/drive/folders/F1")[0]||{}).strong===true);
  ok("已刪除的不算", !ids(vidSimilar("身上要有錢喜歡的磁場","")).includes("X"));
  // ④ 新增影片視窗
  let asked=[]; global.confirm=(m)=>{ asked.push(String(m)); return false; };
  newSimpleVideo();
  ok("視窗裡有相似提示區", modalHTML.includes('id="sv_dup"'));
  ok("片名與資料夾兩格打字時都會比對", /id="sv_name"[^>]*oninput="svDupRefresh\(\)"/.test(modalHTML) && /id="sv_link"[^>]*oninput="svDupRefresh\(\)"/.test(modalHTML));
  ok("提示內容列出編號與片名", /2607122/.test(svDupHTML("身上要有錢喜歡的磁場","")) && /身上要有錢喜歡的磁場/.test(svDupHTML("身上要有錢喜歡的磁場","")));
  ok("沒有相似的就不顯示", svDupHTML("今天天氣很好我們去拍片","")==="");
  fields.sv_name="身上要有錢喜歡的磁場"; fields.sv_vcopy="口播稿"; fields.sv_link=""; fields.sv_date=""; fields.sv_time=""; fields.sv_lang="";
  let r=await confirmBtn.onclick();
  ok("片名相同 → 先問一次", asked.length===1 && /2607122/.test(asked[0]), asked);
  ok("按取消就不建檔", !writes.some(w=>w[1]==="videos"));
  writes.length=0; asked=[]; global.confirm=(m)=>{ asked.push(m); return true; };
  newSimpleVideo(); fields.sv_name="身上要有錢喜歡的磁場"; fields.sv_vcopy="口播稿";
  await confirmBtn.onclick();
  ok("確定是新的 → 照樣建得起來", writes.some(w=>w[1]==="videos"), writes.length);
  writes.length=0; asked=[];
  newSimpleVideo(); fields.sv_name="今天天氣很好我們去拍片"; fields.sv_vcopy="口播稿";
  await confirmBtn.onclick();
  ok("沒有相似的 → 不打擾，直接建", asked.length===0 && writes.some(w=>w[1]==="videos"), asked);
  writes.length=0; asked=[];
  newSimpleVideo(); fields.sv_name="客人15年前買的20萬珠寶鑑定後估值"; fields.sv_vcopy="口播稿";
  await confirmBtn.onclick();
  ok("只是『很像』不擋存檔（畫面上已經提示過）", asked.length===0 && writes.some(w=>w[1]==="videos"), asked);
  console.log(pass+" passed, "+fail+" failed");
  process.exit(fail?1:0);
})().catch(e=>{ console.log("FAIL: 測試本身丟錯", e&&e.message); process.exit(1); });
