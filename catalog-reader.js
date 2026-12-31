// Initial public catalog reads only. Quotes, orders, account requests and
// after-order stock refreshes always use the normal transport directly.
(()=>{
 'use strict';
 const endpoint='https://jiwu-mac-relay.jiwusales.workers.dev/functions/v1/jiwu-public';
 const sheets=['商品庫存','最新開團','景品開團','尚未上架'];
 // Pages with catalog-live.js keep updating; every other page keeps its old behaviour.
const isStockCatalog = value => value === 'STOCK' || value === 'STOCK_MENU' ||
  (value.startsWith('STOCK:') && value.length <= 206 && !!value.slice(6).trim() && !/[\x00-\x1f\x7f]/.test(value));
 const inventoryPages=['CHWBM','CParkBM','CKRUD','NGNBM','UGBM'];
 const scopeKeys=['group','catalog','first','view'];
 const prefix='/*O_o*/\ngoogle.visualization.Query.setResponse(';
 const maxAge=10*60*1000;
 const waitCopy='酷東西準備出現！稍等一下(੭ ᐕ)੭*⁾⁾';
 const variantPhotoStorage='jiwu-launch-variant-photos-v1';
 let variantPhotos;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 function storedVariantPhotos(){
  try{return new Map(JSON.parse(localStorage.getItem(variantPhotoStorage)||'[]'));}
  catch{return new Map();}
 }
 window.addEventListener('storage',event=>{
  if(event.key===null||event.key===variantPhotoStorage)variantPhotos=null;
 });
 window.jiwuCartVariantPhotos={
  get(key){
   const url=(variantPhotos??=storedVariantPhotos()).get(key);
   return typeof url==='string'&&/^https?:\/\//i.test(url)?url:'';
  },
  remember(key,url){
   const known=variantPhotos??=storedVariantPhotos();
   if(known.get(key)===url)return;
   const latest=new Map([...known,...storedVariantPhotos()]);
   latest.delete(key);latest.set(key,url);
   const bounded=[...latest].slice(-200);
   variantPhotos=new Map(bounded);
   try{localStorage.setItem(variantPhotoStorage,JSON.stringify(bounded));}catch{}
  }
 };
 function message(box,text,reload){
  const note=document.createElement('div');
  note.style.cssText='display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px;padding:16px 12px;text-align:center;color:#554738;font:14px/1.6 system-ui;overflow-wrap:anywhere';
  note.setAttribute('role','status');
  note.textContent=text;
  if(reload){
   const button=document.createElement('button');
   button.type='button';button.textContent='重試';
   button.style.cssText='border:1px solid #ab9070;border-radius:9px;padding:10px 16px;color:inherit;background:white;cursor:pointer;font:inherit';
   button.onclick=async()=>{
    button.disabled=true;
    try{await window.jiwuRefreshPageData();}
    catch(error){console.warn('重試失敗',error);}
    finally{button.disabled=false;}
   };
   note.append(button);
  }
  box.replaceChildren(note);
 }
 window.jiwuCatalogError=(box=document.getElementById('items-wrapper'))=>{
  if(box)message(box,'商品資料暫時無法讀取，請再試一次。',true);
 };
 function validate(json,sheet,scope){
  const data=JSON.parse(json),table=data?.table;
  const labels=table?.cols?.map(col=>col.label);
  if(data?.ok!==true||data.status!=='ok'||!Array.isArray(table?.rows)||!labels?.includes('名稱')||
     !labels.includes(sheet==='商品庫存'?'IP':'團名')||!table.rows.every(row=>Array.isArray(row.c)))throw Error('Invalid catalog');
  if(scope){
   const [key,value]=scope;
   if(!data.scope||Object.keys(data.scope).length!==1||data.scope[key]!==value)throw Error('Invalid catalog scope');
   if(key==='catalog'&&isStockCatalog(value)&&(!Array.isArray(data.stockIps)||
      !data.stockIps.every(ip=>typeof ip==='string'&&ip.trim())||(value==='STOCK_MENU'&&table.rows.length)))
    throw Error('Invalid stock index');
   if((key==='group'||key==='first')&&(!Array.isArray(data.groups)||!data.groups.every(group=>typeof group==='string'&&group)))
    throw Error('Invalid catalog groups');
  }else if(data.scope!==undefined)throw Error('Unexpected catalog scope');
  return data;
 }
 function response(json,gviz){
  return new Response(gviz?prefix+json+');':json,{headers:{'Content-Type':gviz?'application/javascript':'application/json'}});
 }
 // JSON and GViz share a verified table for the same sheet and scope.
 async function readCache(key,sheet,scope){
  try{
   const cache=await caches.open('jiwu-menu-v1'),entry=await cache.match(key);
   if(!entry)return null;
   const at=Number(entry.headers.get('x-saved-at')),age=Date.now()-at;
   if(!at||age<0||age>maxAge){await cache.delete(key);return null;}
   const json=await entry.text();
   validate(json,sheet,scope);
   return {at,json};
  }catch{return null;}
 }
 function previewWireRequest(url,signal){
  const wire=new URL(url.href);
  // Request ordinary HTTP gzip for large previews, then fall back to the
  // canonical snapshot-capable path. Do not change what is shown or cached.
  wire.searchParams.set('wire','preview-gzip-v1');
  const controller=new AbortController();
  const cancel=()=>controller.abort(signal.reason);
  if(signal?.aborted)cancel();
  else signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>controller.abort(Error('Rich preview timed out')),5500);
  return {url:wire.href,signal:controller.signal,finish(){
   clearTimeout(timer);signal?.removeEventListener('abort',cancel);
  }};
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
  const selectors=scopeKeys.filter(key=>url.searchParams.has(key));
  const [selector]=selectors,selection=selector&&url.searchParams.get(selector);
  if(typeof input!=='string'||url.origin+url.pathname!==endpoint||url.username||url.password||url.hash||
    !sheets.includes(sheet)||!['json','gviz'].includes(format)||url.searchParams.getAll('sheet').length!==1||
    url.searchParams.getAll('format').length>1||selectors.length>1||
    (selector&&url.searchParams.getAll(selector).length!==1)||
    [...url.searchParams.keys()].some(key=>key!=='sheet'&&key!=='format'&&!scopeKeys.includes(key))||
    Object.keys(init).some(k=>!['signal','cache'].includes(k)))return fetch(input,init);
  if((selector==='group'&&(sheet==='商品庫存'||!selection))||
     (selector==='first'&&(sheet==='商品庫存'||selection!=='1'))||
     (selector==='view'&&(sheet!=='最新開團'||selection!=='banners'))||
     (selector==='catalog'&&(sheet!=='商品庫存'||(!inventoryPages.includes(selection)&&!isStockCatalog(selection)))))return fetch(input,init);
  const scope=selector?[selector,selector==='first'?true:selection]:null;
  const gviz=format==='gviz',cacheURL=new URL('./.catalog/'+encodeURIComponent(sheet),location.href);
  if(selector)cacheURL.searchParams.set(selector,selection);
  const key=cacheURL.href;
  const signal=init.signal;
  const waiting=()=>{
   if(signal?.aborted||(updates?.isCurrent&&!updates.isCurrent()))return;
   const el=document.querySelector('[data-jiwu-wait]');if(el)el.textContent=waitCopy;
  };
  waiting();
  const live=(async()=>{
   const started=Date.now();
   for(let attempt=0;attempt<2;attempt++){
    if(signal?.aborted)throw signal.reason;
    const accelerated=!attempt&&updates?.previewFastRead===true&&gviz&&sheet==='尚未上架'&&
     (selector==='first'||selector==='group')&&typeof AbortController==='function';
    const wire=accelerated?previewWireRequest(url,signal):null;
    try{
     const result=await fetch(wire?.url||input,wire?{...init,signal:wire.signal}:init);
     if(!result.ok){
      if(!wire&&result.status!==429&&result.status<500)return {rejected:result};
      throw Error('Catalog HTTP '+result.status);
     }
     const text=await result.text();
     if(gviz&&(!text.startsWith(prefix)||!text.endsWith(');')))throw Error('Incomplete GViz');
     const json=gviz?text.slice(prefix.length,-2):text;
     const data=validate(json,sheet,scope);
     if(signal?.aborted)throw signal.reason;
     const offline=result.headers.get('x-jiwu-offline-snapshot')==='1';
     const at=offline?Date.parse(result.headers.get('x-jiwu-snapshot-saved-at')):started;
     if(!offline&&(selector!=='group'||data.groups.includes(selection)))void saveCache(key,json,at);
     return {json,offline,at};
    }catch(error){
     if(attempt||signal?.aborted||Date.now()-started>30000)throw error;
     waiting();
     if(!wire)await wait(700);
    }finally{wire?.finish();}
   }
  })().catch(error=>({error}));
  if(updates?.freshOnly){
   const result=await live;
   if(!result.json||result.offline)throw result.error||Error('Fresh catalog unavailable');
   return response(result.json,gviz);
  }
  const cached=Promise.race([readCache(key,sheet,scope),wait(1200).then(()=>null)]);
  const fallback=scope&&updates?cached.then(entry=>entry&&{cached:entry}):wait(1800).then(()=>null);
  const showLive=json=>{
   if(window.jiwuCatalogLive&&!updates&&selector==='catalog')window.jiwuCatalogLive.show({sheet,scope:'catalog='+encodeURIComponent(selection),data:JSON.parse(json),
    render:data=>window.jiwuShowCatalog(data)});
  };
  if(!updates&&selector==='catalog'){
   // A pull during initial loading joins the existing request. Retry a failed first read in place.
   window.jiwuRefreshInitial=async()=>{
    if(document.querySelector('[data-jiwu-wait]')){await live;return;}
    const data=await window.jiwuReadFresh(sheet,'catalog='+encodeURIComponent(selection));
    await window.jiwuShowCatalog(data);
    showLive(JSON.stringify(data));
   };
  }
  const first=await Promise.race([live,fallback]);
  if(first?.rejected)return first.rejected;
  if(first?.json&&!first.offline){showLive(first.json);return response(first.json,gviz);}
  const backup=first?.cached||await cached;
  if(signal?.aborted)throw signal.reason;
  if(first?.offline&&(!backup||first.at>backup.at)){showLive(first.json);return response(first.json,gviz);}
  if(backup&&updates){
   updates.next=live.then(result=>!signal?.aborted&&result.json&&result.json!==backup.json&&
    (!result.offline||result.at>backup.at)?result.json:null);
   return response(backup.json,gviz);
  }
  // The cached cards stay usable while the live reader checks for changes.
  if(backup){showLive(backup.json);return response(backup.json,gviz);}
  const result=first||await live;
  if(result.error)throw result.error;
  if(result.json)showLive(result.json);
  return result.rejected||response(result.json,gviz);
 };
 // Manual pulls use the same validation and cache keys, but never resolve from a snapshot.
 window.jiwuReadFresh=async function(sheet,scope){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),25000);
  try{
   const url=endpoint+'?sheet='+encodeURIComponent(sheet)+'&format=json&'+scope;
   const res=await window.jiwuReadCatalog(url,{cache:'no-store',signal:controller.signal},{freshOnly:true});
   if(!res.ok)throw Error('Catalog HTTP '+res.status);
   return await res.json();
  }finally{clearTimeout(timer);}
 };
 function waitForPicker(signal){
  const picking=()=>document.querySelector('.variant-overlay,.jiwu-format-overlay,.card-overlay');
  if(signal?.aborted||!picking())return;
  return new Promise(resolve=>{
   function finish(){observer.disconnect();signal?.removeEventListener('abort',finish);resolve();}
   const observer=new MutationObserver(()=>{if(!picking())finish();});
   observer.observe(document.body,{childList:true});
   signal?.addEventListener('abort',finish,{once:true});
  });
 }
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
  await waitForPicker();
  try{render(JSON.parse(fresh),true);}catch(error){console.error(error);}
 };
 window.jiwuCreateLaunchReader=function({endpoint,sheet,resolveShort,fallbackToFirst=false,previewFastRead=false}){
  let current;
  function navigate(page,group){
   page.searchParams.delete('short');
   page.searchParams.set('group',group);
   history.replaceState(history.state,'',page);
  }
  async function read(request,group){
   const url=new URL(endpoint);
   url.searchParams.set('sheet',sheet);
   url.searchParams.set('format','gviz');
   url.searchParams.set(group?'group':'first',group||'1');
   const updates={previewFastRead,isCurrent:()=>current===request&&!request.expired};
   const response=await window.jiwuReadCatalog(url.href,request.signal?{signal:request.signal}:{},updates);
   if(!response.ok)throw Error('商品資料暫時無法讀取');
   const text=await response.text();
   return {group,data:JSON.parse(text.slice(prefix.length,-2)),next:updates.next};
  }
  function start(){
   current?.controller?.abort();
   const controller=typeof AbortController==='function'?new AbortController():null;
   const page=new URL(location.href);
   const request={controller,signal:controller?.signal,originalHref:page.href};
   current=request;
   request.pending=(async()=>{
    let group=page.searchParams.get('group')||'';
    const code=page.searchParams.get('short');
    if(code&&resolveShort){
     group=await resolveShort(code,request.signal);
     if(current!==request||request.expired)return;
     navigate(page,group);
     request.resolvedHref=page.href;
    }
    return read(request,group);
   })();
   request.pending.catch(()=>{});
   return request;
  }
  let initial=start();
  const showLive=(request,data,render,selected)=>window.jiwuCatalogLive?.show({sheet,scope:'group='+encodeURIComponent(selected),data,
   render:fresh=>render(fresh,true,selected),active:()=>current===request,onPull:()=>{request.pulled=true;}});
  return async function load(render,showError){
   const box=document.getElementById('items-wrapper');
   if(box)box.innerHTML='<p role="status" data-jiwu-wait style="text-align:center;padding:24px 12px">'+waitCopy+'</p>';
   const request=initial&&(initial.originalHref===location.href||initial.resolvedHref===location.href)?initial:start();
   initial=null;
   window.jiwuRefreshInitial=async()=>{
    if(document.querySelector('[data-jiwu-wait]')){await request.pending;return;}
    if(current===request)return load(render,showError);
   };
   let timer;
   const expired=new Promise((resolve,reject)=>{
    timer=setTimeout(()=>{
     request.expired=true;
     reject(Error('商品資料讀取逾時'));
     request.controller?.abort();
    },105000);
   });
   try{
    const display=(async()=>{
     let result=await request.pending;
     if(current!==request||request.expired)return;
     if(result.group&&!result.data.groups.includes(result.group)){
      if(result.next){
       const latest=await result.next;
       if(current!==request||request.expired)return;
       if(latest)result={...result,data:JSON.parse(latest),next:null};
      }
      if(!result.data.groups.includes(result.group)){
       if(!fallbackToFirst)throw Error('此團目前沒有可訂購的商品，請稍後再試或聯絡官方 LINE。');
       if(result.data.groups.length)result=await read(request,'');
      }
     }
     if(current!==request||request.expired||request.signal?.aborted)return;
     const selected=result.data.groups.includes(result.group)?result.group:result.data.groups[0];
     const page=new URL(location.href);
     if(!page.searchParams.get('group')&&selected){navigate(page,selected);}
     render(result.data,false,selected);
     if(selected)showLive(request,result.data,render,selected);
     return {next:result.next,selected,usesFirst:!result.group};
    })();
    const visible=await Promise.race([display,expired]);
    clearTimeout(timer);
    if(!visible?.next||(window.jiwuCatalogLive&&!window.jiwuCatalogLive.manualOnly))return;
    const update=await visible.next;
    if(!update||current!==request||request.pulled)return;
    const data=JSON.parse(update);
    if(visible.usesFirst&&data.groups[0]!==visible.selected)return;
    await waitForPicker(request.signal);
    if(current===request&&!request.signal?.aborted&&!request.pulled){
     try{render(data,true,visible.selected);showLive(request,data,render,visible.selected);}catch(error){console.error(error);}
    }
   }catch(error){if(current===request)showError(error);}
   finally{clearTimeout(timer);}
  };
 };
 window.jiwuRenderLaunchLinks=function(nav,groups,selected,select){
  nav.replaceChildren(...groups.map(group=>{
   const link=document.createElement('a'),page=new URL(location.href);
   page.searchParams.delete('short');page.searchParams.set('group',group);
   link.href=page.href;link.textContent=group;
   link.classList.toggle('active-role',selected===group);
   link.onclick=event=>{
    if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();select(group);
   };
   return link;
  }));
 };
})();
