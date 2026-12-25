// 一次備份／匯入 4 個工具。它們和首頁在同一個網站，資料在同一個瀏覽器裡。
// 新工具要納入備份：在 SOURCES 加一行。
(() => {
const SOURCES = [
  {name:"二手交易", key:"二手平台", local:["olive_resale_items_v1"], count:d=>list(d.local.olive_resale_items_v1)},
  {name:"保養櫃", db:"skincare-cabinet", version:2, stores:{items:"id", logs:"id", meta:null}, count:d=>d.db?.items.length||0},
  {name:"衣櫃", db:"wardrobe-closet", version:1, stores:{items:"id"}, count:d=>d.db?.items.length||0,
   local:["wardrobe-bed-seeded","wardrobe-change-days","wardrobe-city","wardrobe-closet","wardrobe-ratings","wardrobe-skirt-moved","wardrobe-towel-days","wardrobe-last-backup"]},
  {name:"桌遊轉盤", local:["boardgame-games","boardgame-off"], count:d=>list(d.local["boardgame-games"])},
];
const id = s => s.key || s.name; // 備份檔裡的欄位名稱
function list(text){ try{ const a = JSON.parse(text||"[]"); return Array.isArray(a) ? a.length : 0; }catch{ return 0; } }
const done = req => new Promise((ok, fail)=>{ req.onsuccess = ()=>ok(req.result); req.onerror = ()=>fail(req.error); });
const finish = t => new Promise((ok, fail)=>{ t.oncomplete = ok; t.onerror = t.onabort = ()=>fail(t.error); });

function open(s){
  const req = indexedDB.open(s.db, s.version);
  // 這台裝置還沒開過那個工具時，照工具自己的格式建立
  req.onupgradeneeded = ()=>{
    for(const [store, key] of Object.entries(s.stores))
      if(!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, key ? {keyPath:key} : undefined);
  };
  return done(req);
}

async function readSource(s){
  const out = {local:{}, db:null};
  for(const k of s.local||[]){ const v = localStorage.getItem(k); if(v !== null) out.local[k] = v; }
  if(s.db && (await indexedDB.databases()).some(d=>d.name === s.db)){
    const db = await open(s);
    try{
      out.db = {};
      for(const [store, key] of Object.entries(s.stores)){
        const os = db.transaction(store).objectStore(store);
        const [keys, values] = await Promise.all([done(os.getAllKeys()), done(os.getAll())]);
        out.db[store] = key ? values : keys.map((k,i)=>[k, values[i]]);
      }
    } finally { db.close(); }
  }
  return out;
}

async function collect(){
  const tools = {};
  for(const s of SOURCES) tools[id(s)] = await readSource(s);
  return {app:"xiaotiandi", version:1, savedAt:new Date().toISOString(), tools};
}

// 檔案裡沒有資料的工具不動，避免用空白蓋掉現有資料
const included = data => SOURCES.filter(s=>data.tools[id(s)] && s.count(data.tools[id(s)]) > 0);

function check(data){
  if(data?.app !== "xiaotiandi" || data.version !== 1 || !data.tools) throw new Error("bad file");
  for(const s of SOURCES){
    const d = data.tools[id(s)]; if(!d) continue;
    if(!Object.values(d.local||{}).every(v=>typeof v === "string")) throw new Error("bad file");
    if(d.db && !Object.keys(s.stores).every(k=>Array.isArray(d.db[k]))) throw new Error("bad file");
  }
  if(!included(data).length) throw new Error("empty");
}

async function writeSource(s, d){
  if(s.local){
    const before = s.local.map(k=>[k, localStorage.getItem(k)]);
    const put = (k, v) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    try{ s.local.forEach(k=>put(k, d.local?.[k])); }
    catch(e){ s.local.forEach(k=>localStorage.removeItem(k)); before.forEach(([k,v])=>put(k, v)); throw e; }
  }
  if(s.db && d.db){
    const db = await open(s);
    try{
      const t = db.transaction(Object.keys(s.stores), "readwrite"), end = finish(t);
      for(const [store, key] of Object.entries(s.stores)){
        const os = t.objectStore(store); os.clear();
        for(const row of d.db[store]) key ? os.put(row) : os.put(row[1], row[0]);
      }
      await end;
    } finally { db.close(); }
  }
}

async function restore(data){
  check(data);
  const ok = [], failed = [];
  for(const s of included(data)){
    try{ await writeSource(s, data.tools[id(s)]); ok.push(s.name); }catch(e){ failed.push(s.name); }
  }
  return {ok, failed};
}

async function download(){
  const data = await collect();
  if(!included(data).length) return null;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], {type:"application/json"}));
  a.download = `小天地備份_${new Date().toLocaleDateString("sv")}.json`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 60000);
  // 讓衣櫃、保養櫃知道剛備份過，不再跳提醒
  if(data.tools["衣櫃"].db) localStorage.setItem("wardrobe-last-backup", String(Date.now()));
  const skin = SOURCES.find(s=>s.db === "skincare-cabinet");
  if(data.tools[id(skin)].db){
    const db = await open(skin);
    try{ const t = db.transaction("meta","readwrite"), end = finish(t); t.objectStore("meta").put(Date.now(),"lastBackup"); await end; }
    finally{ db.close(); }
  }
  return data;
}

const summary = data => SOURCES.map(s=>`${s.name} ${data.tools[id(s)] ? s.count(data.tools[id(s)]) : 0}`).join("、");
window.XT = {collect, restore, download, check, summary, included};

const $ = id => document.getElementById(id);
const say = text => { $("status").textContent = text; };
let pending = null;
$("backup").onclick = async ()=>{
  try{ const data = await download(); say(data ? `已下載備份（筆數：${summary(data)}）` : "這台裝置還沒有資料可以備份。"); }
  catch(e){ say("備份沒有成功，請關掉其他開著的工具再試一次。"); }
};
$("restore").onclick = ()=>$("file").click();
$("file").onchange = async e=>{
  const file = e.target.files[0]; e.target.value = "";
  if(!file) return;
  try{
    const data = JSON.parse(await file.text()); check(data);
    pending = data;
    $("fileInfo").textContent = summary(data);
    $("nowInfo").textContent = summary(await collect());
    $("when").textContent = new Date(data.savedAt).toLocaleString("zh-TW");
    $("ask").showModal();
  }catch(err){ say("這不是可用的小天地備份檔，沒有匯入任何資料。"); }
};
$("saveNow").onclick = async ()=>{ $("saveNow").textContent = await download() ? "✓ 已下載目前資料" : "目前沒有資料"; };
$("cancel").onclick = ()=>$("ask").close();
$("go").onclick = async ()=>{
  $("ask").close();
  const {ok, failed} = await restore(pending);
  say(failed.length ? `已匯入：${ok.join("、")||"無"}。沒有成功：${failed.join("、")}。` : `匯入完成：${ok.join("、")}。`);
};
})();
