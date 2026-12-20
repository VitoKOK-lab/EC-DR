// v262 時區防護：重排工具的日期計算在「台灣時區的瀏覽器」裡不能差一天。
// 原本 addDaysStr 用本地時間建日期、用 UTC 轉回字串，在 UTC+8 會往前掉一天；
// CI 跟開發機都是 UTC，所以整套 smoke-v262 全綠也抓不到。
// 這支做兩件事：(1) 在幾個時區直接驗 addDaysStr／reschWd；(2) 把整支 smoke-v262.js 換成台灣時區再跑一次。
const fs=require("fs"), path=require("path"), {spawnSync}=require("child_process");
const src=fs.readFileSync(path.join(__dirname,"..","app.js"),"utf8");
const grab=(name)=>{ const m=src.match(new RegExp("^function "+name+"\\(.*$","m")); if(!m) throw new Error("找不到 "+name); return m[0]; };
let pass=0, fail=0;
const ok=(n,c)=>{ if(c) pass++; else { fail++; console.log("FAIL:",n); } };
for(const tz of ["Asia/Taipei","UTC","America/Los_Angeles","Pacific/Auckland"]){
  process.env.TZ=tz;
  const {addDaysStr,reschWd}=new Function(grab("addDaysStr")+"\n"+grab("reschWd")+"\nreturn {addDaysStr,reschWd};")();
  ok(tz+"：+0 天還是同一天", addDaysStr("2026-12-20",0)==="2026-12-20");
  ok(tz+"：+1 天是隔天", addDaysStr("2026-12-20",1)==="2026-12-21");
  ok(tz+"：-1 天是前一天", addDaysStr("2026-12-20",-1)==="2026-12-19");
  ok(tz+"：+7 天是下週同一天", addDaysStr("2026-12-20",7)==="2026-12-27" && reschWd(addDaysStr("2026-12-20",7))===reschWd("2026-12-20"));
  ok(tz+"：跨月、跨年", addDaysStr("2026-12-31",1)==="2027-01-01" && addDaysStr("2027-03-01",-1)==="2027-02-28");
  ok(tz+"：2026-12-20 是週日、12-21 是週一", reschWd("2026-12-20")===0 && reschWd("2026-12-21")===1);
}
const r=spawnSync(process.execPath,[path.join(__dirname,"smoke-v262.js")],{env:Object.assign({},process.env,{TZ:"Asia/Taipei"}),encoding:"utf8"});
const tail=(r.stdout||"").trim().split("\n").slice(-1)[0]||"";
ok("整支 smoke-v262.js 在台灣時區也全過（"+tail+"）", r.status===0 && /, 0 failed/.test(tail));
if(!(r.status===0 && /, 0 failed/.test(tail))) console.log((r.stdout||"").split("\n").filter(l=>l.startsWith("FAIL")).slice(0,12).join("\n"));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
