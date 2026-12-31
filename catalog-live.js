// jiwu-push-invalidation:start
/* Jiwu's public, content-free invalidation channel. No periodic database reads.
 * Official protocol: https://supabase.com/docs/guides/realtime/protocol
 * Uses the documented JSON object protocol (vsn=1.0.0), not a reverse-engineered API.
 */
(function (root) {
  'use strict';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const TABLE = 'jiwu_backend_signal';
  function publicConfig(config, decodeBase64) {
    const value = new URL(config.runtimeSupabaseURL || config.supabaseURL);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(value.hostname);
    if (value.username || value.password || value.search || value.hash ||
        (value.protocol !== 'https:' && !(local && value.protocol === 'http:'))) {
      throw new Error('Push requires an HTTPS public Supabase URL (or local HTTP).');
    }
    const anonKey = String(config.runtimeSupabaseAnonKey || config.anonKey || '');
    if (!/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(anonKey)) {
      let claims;
      try {
        const part = anonKey.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        claims = JSON.parse(decodeBase64(part.padEnd(Math.ceil(part.length / 4) * 4, '=')));
      } catch (_) { throw new Error('Push requires a public anon/publishable key.'); }
      if (claims.role !== 'anon') throw new Error('Server and user credentials must not enter push config.');
    }
    const path = config.realtimePath || '/realtime/v1/websocket';
    if (!/^\/[A-Za-z0-9/_-]+$/.test(path)) throw new Error('Invalid Realtime gateway path.');
    value.protocol = value.protocol === 'https:' ? 'wss:' : 'ws:';
    value.pathname = value.pathname.replace(/\/$/, '') + path;
    value.searchParams.set('apikey', anonKey);
    value.searchParams.set('vsn', '1.0.0');
    return { url: value.href, anonKey };
  }
  function createJiwuBackendPush(config, onInvalidate, suppliedEnv) {
    const env = suppliedEnv || root;
    const validated = publicConfig(config, env.atob.bind(env));
    const topic = 'realtime:jiwu-backend-signal';
    let socket = null, enabled = false, connected = false, generation = 0, sequence = 0;
    let reconnectTimer = null, heartbeatTimer = null, joinTimer = null, reconnectAttempt = 0;
    let joinRef = '', heartbeatRef = '', subscriptionIds = [], lastRevision = '';
    function clearTimers() {
      for (const timer of [reconnectTimer, heartbeatTimer, joinTimer]) if (timer !== null) env.clearTimeout(timer);
      reconnectTimer = heartbeatTimer = joinTimer = null;
    }
    function emit(reason, revision) {
      // No row contents leave this client; the caller fetches through its normal authenticated API.
      try { onInvalidate({ reason, ...(revision ? { revision } : {}) }); } catch (_) {}
    }
    function send(event, payload, messageTopic = topic, explicitRef) {
      if (!socket || socket.readyState !== 1) return '';
      const ref = explicitRef || String(++sequence);
      socket.send(JSON.stringify({ topic: messageTopic, event, payload, ref,
        ...(messageTopic === topic ? { join_ref: joinRef } : {}) }));
      return ref;
    }
    function closeSocket() {
      const previous = socket;
      socket = null; connected = false; generation++;
      clearTimers();
      if (previous) { previous.onopen = previous.onmessage = previous.onerror = previous.onclose = null; try { previous.close(); } catch (_) {} }
    }
    function reconnect() {
      closeSocket();
      if (!enabled) return;
      const delay = Math.min(30000, 1000 * (2 ** Math.min(reconnectAttempt++, 5)));
      reconnectTimer = env.setTimeout(() => { reconnectTimer = null; connect(); }, delay);
    }
    function heartbeat() {
      heartbeatTimer = env.setTimeout(() => {
        heartbeatTimer = null;
        if (!enabled || !connected) return;
        if (heartbeatRef) { reconnect(); return; }
        heartbeatRef = send('heartbeat', {}, 'phoenix');
        heartbeat();
      }, 20000);
    }
    function connect() {
      if (!enabled || socket) return;
      const epoch = ++generation;
      try { socket = new env.WebSocket(validated.url); } catch (_) { reconnect(); return; }
      const current = () => enabled && epoch === generation && socket;
      joinTimer = env.setTimeout(reconnect, 10000);
      socket.onopen = () => {
        if (!current()) return;
        if (joinTimer !== null) env.clearTimeout(joinTimer);
        joinRef = String(++sequence); heartbeatRef = ''; subscriptionIds = [];
        send('phx_join', {
          config: { broadcast: { ack: false, self: false }, presence: { enabled: false },
            postgres_changes: [{ event: 'UPDATE', schema: 'public', table: TABLE, filter: 'id=eq.1' }], private: false },
          access_token: validated.anonKey
        }, topic, joinRef);
        joinTimer = env.setTimeout(reconnect, 10000);
      };
      socket.onmessage = message => {
        if (!current()) return;
        let event;
        try { event = JSON.parse(message.data); } catch (_) { return; }
        if (!event || typeof event !== 'object' || Array.isArray(event)) return;
        if (event.event === 'phx_reply' && event.topic === 'phoenix' && event.ref === heartbeatRef) {
          if (event.payload?.status === 'ok') heartbeatRef = '';
          else reconnect();
          return;
        }
        if (event.topic !== topic || (event.join_ref != null && event.join_ref !== joinRef)) return;
        if (event.event === 'phx_reply' && event.ref === joinRef) {
          if (connected) return;
          const subscriptions = event.payload?.response?.postgres_changes;
          if (event.payload?.status !== 'ok' || !Array.isArray(subscriptions)) { reconnect(); return; }
          subscriptionIds = subscriptions.filter(s => s.schema === 'public' && s.table === TABLE &&
            s.event === 'UPDATE' && s.filter === 'id=eq.1' && Number.isInteger(s.id)).map(s => s.id);
          if (!subscriptionIds.length) { reconnect(); return; }
          if (joinTimer !== null) env.clearTimeout(joinTimer);
          joinTimer = null; connected = true; reconnectAttempt = 0;
          heartbeat();
          // Exactly one catch-up after a successful join, including the first connection.
          emit('connected');
          return;
        }
        if (event.event === 'phx_error' || event.event === 'phx_close' ||
            (event.event === 'system' && event.payload?.status === 'error')) { reconnect(); return; }
        if (event.event !== 'postgres_changes' || !connected) return;
        const payload = event.payload, data = payload?.data;
        if (!Array.isArray(payload?.ids) || !payload.ids.some(id => subscriptionIds.includes(id)) ||
            data?.schema !== 'public' || data.table !== TABLE || data.type !== 'UPDATE' || data.errors ||
            data.record?.id !== 1 || !UUID.test(data.record.revision || '')) return;
        const revision = data.record.revision;
        if (revision === lastRevision) return;
        lastRevision = revision;
        emit('changed', revision);
      };
      socket.onerror = () => { if (current()) reconnect(); };
      socket.onclose = () => { if (current()) reconnect(); };
    }
    return Object.freeze({
      start() { enabled = true; if (reconnectTimer === null) connect(); },
      stop() { enabled = false; closeSocket(); },
      reconnect() { enabled = true; closeSocket(); reconnectAttempt = 0; connect(); },
      status() { return { enabled, connected }; }
    });
  }
  root.createJiwuBackendPush = createJiwuBackendPush;
  if (typeof module !== 'undefined' && module.exports) module.exports = { createJiwuBackendPush, publicConfig };
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* Keep an open storefront page equal to the database.
 * signal (websocket) or a timer -> tiny revision check -> read this page's
 * products only when its sheet changed -> redraw only when they differ.
 * Read only: no cart, order or account request is made here.
 */
(()=>{
 'use strict';
 const manualOnly=document.currentScript?.hasAttribute('data-manual-only')||false;
 const direct='https://jiwu-api.eu1.netbird.services',path='/functions/v1/jiwu-public';
 const primary='https://jiwu-mac-relay.jiwusales.workers.dev';
 const anonKey='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzkyNzExMjc2LCJleHAiOjE4MjQyNDcyNzZ9.M3rL4u8tO_PQN-qW4kP8mkmIxI6Vdd4FgkhsuNPoxqk';
 const gvizPrefix='/*O_o*/\ngoogle.visualization.Query.setResponse(';
 const checkEvery=30000,relayEvery=60000,signalGap=2500,maxRetry=30000;
 const now=()=>performance.now();
 let target=null,push=null,timer=null,dueAt=Infinity,running=false,again=false,failures=0,relayAt=-Infinity,checkedAt=-Infinity,drawing=null;
 const visible=()=>!document.hidden&&navigator.onLine!==false;
 // Ignore revision and scope: another catalog's edit must not redraw this one.
 const content=data=>JSON.stringify([data.table,data.groups,data.groupMenu,data.prizeGroups,data.stockIps]);
 function parse(text){return JSON.parse(text.startsWith(gvizPrefix)?text.slice(gvizPrefix.length,-2):text);}
 function schedule(ms){
  const at=now()+ms;
  if(timer!==null&&dueAt<=at)return;
  clearTimeout(timer);dueAt=at;
  timer=setTimeout(()=>{timer=null;dueAt=Infinity;void check();},ms);
 }
 async function get(query,route){
  async function once(origin,ms){
   const controller=new AbortController(),limit=setTimeout(()=>controller.abort(),ms);
   try{
    const response=await fetch(origin+path+'?'+query,{cache:'no-store',signal:controller.signal});
    if(!response.ok)throw Error('Catalog HTTP '+response.status);
    // An offline snapshot is older than what the customer already sees.
    if(response.headers.get('x-jiwu-offline-snapshot')==='1')throw Error('Offline snapshot');
    const data=await response.json();if(data?.ok!==true)throw Error('Invalid catalog');
    return data;
   }finally{clearTimeout(limit);}
  }
  if(!route.relay)try{return await once(direct,12000);}
  catch(error){
   // The Worker shares its daily allowance with LINE: one check a minute, and
   // that check may also read the products it found changed.
   if(now()-relayAt<relayEvery)throw error;
   relayAt=now();route.relay=true;
  }
  return once(primary,15000);
 }
 const picking=()=>document.querySelector('.variant-overlay,.jiwu-format-overlay,.card-overlay');
 let touching=false,touchedAt=-Infinity;
 for(const type of ['pointerdown','touchstart'])addEventListener(type,()=>{touching=true;touchedAt=now();},{passive:true,capture:true});
 for(const type of ['pointerup','pointercancel','touchend','touchcancel'])addEventListener(type,()=>{touching=false;touchedAt=now();},{passive:true,capture:true});
 // Never replace a card under a finger or behind an open picker.
 const busy=()=>picking()||(touching&&now()-touchedAt<10000)||now()-touchedAt<350;
 const cardKey=card=>[card.dataset.catalogIds,card.dataset.catalogSkus,card.querySelector('.name')?.textContent].join('\n');
 function photoPositions(box){
  const seen=new Map();
  for(const card of box.querySelectorAll('.card')){
   const gallery=card.querySelector('.product-gallery');
   if(Number(gallery?.dataset.index)>0)seen.set(cardKey(card),gallery.dataset);
  }
  return seen;
 }
 function restorePhotos(box,seen){
  if(!seen.size)return;
  for(const card of box.querySelectorAll('.card')){
   const old=seen.get(cardKey(card)),gallery=card.querySelector('.product-gallery');
   if(!old||gallery?.dataset.photos!==old.photos)continue;
   const next=gallery.querySelector('.photo-arrow.next');
   for(let i=Number(gallery.dataset.index);next&&i<Number(old.index);i++)next.click();
  }
 }
 function sideScroll(){
  const saved=[];
  for(const id of ['dynamic-nav','filter-bar'])for(let node=document.getElementById(id);node&&node!==document.body;node=node.parentElement)if(node.scrollLeft)saved.push([node,node.scrollLeft]);
  return saved;
 }
 // A filter whose last product just changed would leave an empty page with no box to untick.
 function pruneFilters(){
  let changed=false;
  if(typeof selectedTypes!=='undefined'&&typeof allTypes!=='undefined'){
   const kept=selectedTypes.filter(type=>allTypes.includes(type));
   if(kept.length!==selectedTypes.length){selectedTypes=kept;changed=true;}
  }
  if(typeof selectedStockFilters!=='undefined'&&typeof getStockInfo==='function'&&selectedStockFilters.length){
   const keys=new Set(allItems.map(item=>getStockInfo(item).tagKey));
   const kept=selectedStockFilters.filter(key=>keys.has(key));
   if(kept.length!==selectedStockFilters.length){selectedStockFilters=kept;changed=true;}
  }
  if(typeof selectedRole!=='undefined'&&selectedRole&&typeof allCategories!=='undefined'&&!allCategories.includes(selectedRole)){selectedRole=null;changed=true;}
  if(changed){renderRoleNav();renderFilters();renderItems();}
 }
 async function ready(){
  if(document.readyState==='loading')await new Promise(done=>document.addEventListener('DOMContentLoaded',done,{once:true}));
  await new Promise(done=>setTimeout(done));
 }
 function draw(){
  if(!drawing)drawing=drawPending().finally(()=>{drawing=null;});
  return drawing;
 }
 async function drawPending(){
  try{
   await ready();
   while(target?.next){
    if(busy()){await new Promise(done=>setTimeout(done,150));continue;}
    const page=target,data=page.next;page.next=null;
    if(!page.active()||content(data)===page.content)continue;
    const box=document.getElementById('items-wrapper');if(!box)return;
    const x=scrollX,y=scrollY,photos=photoPositions(box),bars=sideScroll();
    // Inventory pages redraw in a microtask: wait, still before the next paint.
    await page.render(data);pruneFilters();restorePhotos(box,photos);
    for(const [node,left] of bars)node.scrollLeft=left;
    if(scrollY!==y||scrollX!==x)scrollTo({left:x,top:y,behavior:'instant'});
    page.content=content(data);
    dispatchEvent(new CustomEvent('jiwu-catalog-live',{detail:{revision:data.revision}}));
   }
  }catch(error){console.error(error);}
 }
 // The back office signals every change of any kind, often in bursts. The first
 // one is checked at once, the rest at most every 2.5 seconds.
 const signalled=()=>schedule(Math.max(Math.random()*250,checkedAt+signalGap-now()));
 async function check(){
  if(!target||!visible()||manualOnly)return;
  if(target.refreshing){schedule(signalGap);return;}
  if(running){again=true;return;}
  running=true;again=false;checkedAt=now();
  const page=target,epoch=page.epoch,route={relay:false};
  try{
   const sheet='sheet='+encodeURIComponent(page.sheet);
   const {revision,table}=await get(sheet+'&check=1',route);
   // A server without the small check answers with every product: do not keep asking.
   if(table){failures=0;schedule(600000);return;}
   if(typeof revision!=='string')throw Error('Revision unavailable');
   let settled=true;
   if(revision!==page.revision){
    const data=await get(sheet+'&format=json&'+page.scope,route);
    if(!Array.isArray(data.table?.rows)||!Array.isArray(data.table.cols))throw Error('Invalid catalog');
    if(page===target&&page.active()&&page.epoch===epoch&&!page.refreshing){
     page.revision=data.revision;page.next=data;void draw();
    }
    // A shared read can have started before the change. Its own revision says so.
    settled=data.revision===revision;
   }
   failures=0;schedule(settled?checkEvery+Math.random()*3000:1200);
  }catch(error){
   schedule(Math.min(maxRetry,2000*2**Math.min(failures++,4)));
  }finally{running=false;if(again){again=false;signalled();}}
 }
 function wake(){
  if(!target||manualOnly)return;
  if(document.hidden){push?.stop();clearTimeout(timer);timer=null;dueAt=Infinity;return;}
  // Realtime goes only over the direct route: the Worker holds few sockets and
  // the back office needs them. Without a socket the timer still checks.
  try{push??=createJiwuBackendPush({supabaseURL:direct,anonKey},signalled);push.start();}catch(error){console.warn(error);}
  schedule(0);
 }
 document.addEventListener('visibilitychange',wake);
 addEventListener('pageshow',event=>{if(event.persisted){push?.stop();wake();}});
 addEventListener('online',()=>{push?.stop();wake();});
 // A pull requests only the current catalog, IP or group. Supersede older checks
 // without changing a newly selected group or an after-order stock update.
 window.jiwuRefreshPageData=async()=>{
  const page=target;
  if(!page||!page.active())return window.jiwuRefreshInitial?.();
  const epoch=++page.epoch;
  page.refreshing=true;
  try{
   const data=await window.jiwuReadFresh(page.sheet,page.scope);
   if(page!==target||!page.active()||page.epoch!==epoch)return;
   page.onPull?.();
   page.revision=data.revision;
   page.next=data;
   await draw();
  }finally{page.refreshing=false;}
 };
 window.jiwuCatalogLive={
  // Called by catalog-reader.js with exactly what the page is showing.
  manualOnly,
  show({sheet,scope,data,render,active=()=>true,onPull}){
   target={sheet,scope,render,active,onPull,epoch:0,content:content(data),revision:data.revision,next:null};
   if(!document.hidden)wake();
  },
  // The page redrew itself from its own read (for example after an order).
  displayed(text){if(target){const data=parse(text);target.epoch++;target.next=null;target.content=content(data);target.revision=data.revision;schedule(500);}},
  status:()=>({socket:push?.status()||null,revision:target?.revision})
 };
})();
