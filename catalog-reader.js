// Initial public catalog reads only. Quotes, orders, account requests and
// after-order stock refreshes always use the normal transport directly.
(()=>{
 'use strict';
 const endpoint='https://jiwu-mac-relay.jiwusales.workers.dev/functions/v1/jiwu-public';
 const sheets=['商品庫存','最新開團','景品開團','尚未上架'];
 const prefix='/*O_o*/\ngoogle.visualization.Query.setResponse(';
 const maxAge=10*60*1000;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const onReady=fn=>document.readyState==='loading'?document.addEventListener('DOMContentLoaded',fn,{once:true}):fn();
 function message(box,text,reload){
  const note=document.createElement('div');
  note.style.cssText='display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px;padding:16px 12px;text-align:center;color:#554738;background:#fff9f0;font:14px/1.6 system-ui;overflow-wrap:anywhere';
  note.setAttribute('role','status');
  note.textContent=text;
  if(reload){
   const button=document.createElement('button');
   button.type='button';button.textContent='重新載入';
   button.style.cssText='border:1px solid #ab9070;border-radius:9px;padding:10px 16px;color:inherit;background:white;cursor:pointer;font:inherit';
   button.onclick=()=>location.reload();note.append(button);
  }
  box.replaceChildren(note);
 }
 window.jiwuCatalogError=(box=document.getElementById('items-wrapper'))=>{
  document.getElementById('jiwu-catalog-sync')?.remove();
  if(box)message(box,'商品資料暫時無法讀取，請再試一次。',true);
 };
 function notice(text,reload=false){
  onReady(()=>{
   const target=document.querySelector('.carousel-shell')||document.getElementById('items-wrapper');
   if(!target)return;
   let box=document.getElementById('jiwu-catalog-sync');
   if(!text){box?.remove();return;}
   if(!box){box=document.createElement('div');box.id='jiwu-catalog-sync';target.before(box);}
   message(box,text,reload);
  });
 }
 function validate(json,sheet){
  const data=JSON.parse(json),table=data?.table;
  const labels=table?.cols?.map(col=>col.label);
  if(data?.ok!==true||data.status!=='ok'||!Array.isArray(table?.rows)||!labels?.includes('名稱')||
     !labels.includes(sheet==='商品庫存'?'IP':'團名')||!table.rows.every(row=>Array.isArray(row.c)))throw Error('Invalid catalog');
  return json;
 }
 function response(json,gviz){
  return new Response(gviz?prefix+json+');':json,{headers:{'Content-Type':gviz?'application/javascript':'application/json'}});
 }
 // One verified table per sheet across the storefront. Never store order data,
 // private headers or customer details. JSON and GViz have the same table.
 async function readCache(key,sheet){
  try{
   const cache=await caches.open('jiwu-menu-v1'),entry=await cache.match(key);
   if(!entry)return null;
   const at=Number(entry.headers.get('x-saved-at')),age=Date.now()-at;
   if(!at||age<0||age>maxAge){await cache.delete(key);return null;}
   return {at,json:validate(await entry.text(),sheet)};
  }catch{return null;}
 }
 async function saveCache(key,json,at){
  try{
   const cache=await caches.open('jiwu-menu-v1'),previous=await cache.match(key);
   if(Number(previous?.headers.get('x-saved-at'))>at)return;
   await cache.put(key,new Response(json,{headers:{'x-saved-at':String(at)}}));
  }catch{/* Storage can be unavailable in embedded browsers. */}
 }
 // A launch page can consume the live result itself after displaying the cache.
 // Keep it with this request, including while a short group link resolves.
 window.jiwuReadCatalog=async function(input,init={},updates){
  if(updates)updates.next=null;
  const url=new URL(input,location.href),sheet=url.searchParams.get('sheet'),format=url.searchParams.get('format')||'json';
  if(typeof input!=='string'||url.origin+url.pathname!==endpoint||url.username||url.password||url.hash||
    !sheets.includes(sheet)||!['json','gviz'].includes(format)||url.searchParams.getAll('sheet').length!==1||
    url.searchParams.getAll('format').length>1||[...url.searchParams.keys()].some(k=>!['sheet','format'].includes(k))||
    Object.keys(init).some(k=>!['signal','cache'].includes(k)))return fetch(input,init);
  const gviz=format==='gviz',key=new URL('./.catalog/'+encodeURIComponent(sheet),location.href).href;
  const signal=init.signal;
  const waiting=text=>{const el=document.querySelector('[data-jiwu-wait]');if(el)el.textContent=text;};
  const slow=setTimeout(()=>waiting('正在讀取商品，連線較慢，請稍候…'),3000);
  const live=(async()=>{
   const started=Date.now();
   for(let attempt=0;attempt<2;attempt++){
    if(signal?.aborted)throw signal.reason;
    try{
     const result=await fetch(input,init);
     if(!result.ok){
      if(result.status!==429&&result.status<500)return {rejected:result};
      throw Error('Catalog HTTP '+result.status);
     }
     const text=await result.text();
     if(gviz&&(!text.startsWith(prefix)||!text.endsWith(');')))throw Error('Incomplete GViz');
     const json=validate(gviz?text.slice(prefix.length,-2):text,sheet);
     if(signal?.aborted)throw signal.reason;
     void saveCache(key,json,started);
     return {json};
    }catch(error){
     if(attempt||signal?.aborted||Date.now()-started>30000)throw error;
     waiting('連線中斷，正在重新讀取商品…');
     await wait(700);
    }
   }
  })().catch(error=>({error})).finally(()=>clearTimeout(slow));
  const cached=Promise.race([readCache(key,sheet),wait(1200).then(()=>null)]);
  const first=await Promise.race([live,wait(1800).then(()=>null)]);
  if(first?.rejected)return first.rejected;
  if(first?.json)return response(first.json,gviz);
  const backup=await cached;
  if(signal?.aborted)throw signal.reason;
  if(backup&&updates){
   updates.next=live.then(result=>!signal?.aborted&&result.json&&result.json!==backup.json?result.json:null);
   return response(backup.json,gviz);
  }
  if(backup){
   const stamp=new Date(backup.at).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
   const label='目前顯示 '+stamp+' 的商品資料。';
   notice(label+'正在更新…');
   void live.then(result=>{
    if(result.json===backup.json)notice('');
    else notice(result.json?'商品資料已更新，請重新載入。':label+'即時更新失敗，請重新載入。',true);
   });
   return response(backup.json,gviz);
  }
  const result=first||await live;
  if(result.error)throw result.error;
  return result.rejected||response(result.json,gviz);
 };
 window.jiwuShowLaunchCatalog=async function(text,updates,render){
  const next=updates.next;
  updates.next=null;
  try{render(JSON.parse(text.slice(prefix.length,-2)),false);}
  catch(error){
   // The linked launch may have been added since the saved snapshot.
   const fresh=next&&await next;
   if(!fresh)throw error;
   return render(JSON.parse(fresh),false);
  }
  const fresh=next&&await next;
  if(!fresh)return;
  // The picker holds references to the current card. Wait for it to close.
  const picking=()=>document.querySelector('.variant-overlay,.jiwu-format-overlay,.card-overlay');
  if(picking())await new Promise(resolve=>{
   const observer=new MutationObserver(()=>{
    if(!picking()){observer.disconnect();resolve();}
   });
   observer.observe(document.body,{childList:true});
  });
  try{render(JSON.parse(fresh),true);}catch(error){console.error(error);}
 };
})();
