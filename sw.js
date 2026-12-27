// Club D23. Только файлы этой установки. Базу данных worker не открывает.
const RELEASE = '340';
const ROOT = self.registration.scope;
const INDEX = ROOT + 'index.html';
const MAIN = 'd23-app-v' + RELEASE;
const COPY = 'd23-reserve-v' + RELEASE;
const hashes = {"index.html":"57d3b84eaa2843e132ed7cc75501b6163464f25fcf5ed81634baa51203500938","manifest.webmanifest":"a0ee1a276ee9e8e4e858f5cf862707a6c6116f61ee55d445f2b018682a7d8519","icon-192.png":"7d37a3ff37c0fe8b965e4cc214f2a2c8d60659eff01c369e63cf339673529bff","icon-512.png":"86a868340e4c2d0fad7a5451babc426f75a945e9e7f18a375fe17145cd059a25"};
const assets = Object.keys(hashes).filter(k=>k!=='index.html');
const sources = new Map();
function remember(id,source) {
  if (!id) return;
  if (sources.size >= 50) sources.delete(sources.keys().next().value);
  sources.set(id,source);
}
async function checked(response, name, expected=hashes[name]) {
  if (!response || response.status!==200 || response.redirected) throw Error('missing');
  const html=name==='index.html';
  if (html && !/^text\/html(?:;|$)/i.test(response.headers.get('Content-Type')||'')) throw Error('type');
  const body=await response.arrayBuffer();
  const bytes=html ? new TextEncoder().encode(new TextDecoder().decode(body).replace(/\r\n/g,'\n')) : body;
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  if (Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')!==expected) throw Error('version');
  return new Response(body,{headers:{'Content-Type':html?'text/html; charset=utf-8':name.endsWith('.png')?'image/png':'application/manifest+json'}});
}
async function local(cache,name='index.html',expected) {
  try {return await checked(await caches.match(ROOT+name,{cacheName:cache,ignoreVary:true}),name,expected);}
  catch {return null;}
}
async function put(cache,name,r) {
  try {await (await caches.open(cache)).put(ROOT+name,r.clone());return true;}
  catch {return false;}
}
async function network(name,signal) {
  const r=await fetch(ROOT+name,{cache:'no-store',redirect:'error',signal});
  return checked(r,name||'index.html');
}
async function pair(ms) {
  const signal=AbortSignal.timeout(ms);
  const [,page]=await Promise.all(['','index.html'].map(n=>network(n,signal)));
  return page;
}
async function save(name,r) {
  return Promise.all([MAIN,COPY].map(c=>put(c,name,r)));
}
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const page=await pair(30000);
  const saved=await save('index.html',page);
  if (!saved.some(Boolean) && self.registration.active) throw Error('storage');
  await Promise.allSettled(assets.map(async n=>save(n,await network(n,AbortSignal.timeout(8000)))));
  await self.skipWaiting();
})()));
// Сохраняем v338. Это единственная проверенная совместимая предыдущая схема базы.
self.addEventListener('activate',e=>e.waitUntil(clients.claim()));
const previous=()=>local('d23-app-v338','index.html','34770d27cfcd6e866b3cd817403654fe2585177e18f528088b52645308f49c1f');
async function inspect(name,repair) {
  const [a,b]=await Promise.all([MAIN,COPY].map(c=>local(c,name)));
  let main=!!a, backup=!!b;
  if (repair) {
    if (a&&!b) backup=await put(COPY,name,a);
    if (!a&&b) main=await put(MAIN,name,b);
    if (!a&&!b) try {
      [main,backup]=await save(name,name==='index.html'?await pair(8000):await network(name,AbortSignal.timeout(8000)));
    } catch {}
  }
  return {main,backup,repaired:(!a&&main)||(!b&&backup)};
}
self.addEventListener('message',e=>{
  const port=e.ports[0], full=e.data==='d23-files';
  if (!port || !(full||e.data==='d23-release')) return;
  e.waitUntil((async()=>{
    const source=sources.get(e.source?.id)||'direct';
    // Совместимость с протоколом старой страницы только для явно выбранной копии.
    if (source==='previous' && !full && await previous()) {
      port.postMessage({release:'338',workerRelease:RELEASE,cached:true,source});return;
    }
    const [p,...icons]=await Promise.all(['index.html',...(full?assets:[])].map(n=>inspect(n,full)));
    port.postMessage({release:RELEASE,source,...p,cached:p.main||p.backup,
      assets:full?icons.every(x=>x.main&&x.backup):null});
    if (!full && p.main!==p.backup) await inspect('index.html',true);
  })());
});
function recovery(reason,old) {
  return new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Club D23</title>'+
    '<style>body{font:17px/1.45 system-ui;margin:8vh auto;padding:20px;max-width:460px;color:#17372d}button,a{display:block;box-sizing:border-box;width:100%;background:#197554;color:white;text-align:center;font:inherit;padding:14px;border:0;border-radius:12px;margin:12px 0}</style>'+
    '<h1>Club D23</h1><p id="msg">Проверяем, можно ли восстановить программу…</p><p>База не открывалась. Не очищайте данные браузера.</p>'+
    '<button onclick="location.replace(location.pathname)">Повторить</button><button onclick="repair(true)">Восстановить файлы программы</button>'+
    (old?'<a href="?d23-previous=338">Открыть сохранённую v338</a>':'')+
    '<details><summary>Технические сведения</summary>v340 · '+reason+' · обе копии v340 недоступны</details>'+
    '<script>('+recover.toString()+')('+JSON.stringify(ROOT)+','+JSON.stringify(reason)+')</script></html>',
    {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
}
function recover(root,reason) {
  const service=navigator.serviceWorker, initial=service.controller, key='d23-start-retry:'+root;
  const msg=document.getElementById('msg');
  try {sessionStorage.setItem('d23-failure:'+root,reason);} catch {}
  let manual=false,loading=false;
  function open() {
    if(loading)return;
    if(!manual)try {
      if(sessionStorage.getItem(key))return;
      sessionStorage.setItem(key,'1');
    } catch {return;}
    loading=true; location.replace(location.pathname);
  }
  service.addEventListener('controllerchange',()=>{if(service.controller&&service.controller!==initial)open();});
  window.repair=async user=>{
    manual=user;
    msg.textContent='Проверяем обновление…';
    try {const r=await service.getRegistration(root);await r.update();} catch {}
    if(user)open();
    msg.textContent='Не удалось открыть файлы программы. Проверьте связь и повторите попытку.';
  };
  window.repair(false);
}
async function page(e,url) {
  const use=(r,source)=>{remember(e.resultingClientId,source);return r;};
  if (url.searchParams.get('d23-previous')==='338') {
    const old=!(await local(MAIN)||await local(COPY))&&await previous();
    if(old)return use(old,'previous');
  }
  const a=await local(MAIN);
  if(a)return use(a,'main');
  const b=await local(COPY);
  if(b)return use(b,await put(MAIN,'index.html',b)?'restored':'backup');
  try {
    const r=await pair(8000);
    const saved=await save('index.html',r);
    return use(r,saved.some(Boolean)?'network':'volatile');
  } catch(err) {
    return recovery(err.message==='version'?'Версии не совпадают':'Нет проверенного ответа сервера',!!await previous());
  }
}
self.addEventListener('fetch',e=>{
  const req=e.request;if(req.method!=='GET')return;
  const url=new URL(req.url),path=url.origin+url.pathname;
  if(req.mode==='navigate' && (path===ROOT||path===INDEX)) e.respondWith(page(e,url));
  else if(assets.some(n=>ROOT+n===req.url))e.respondWith((async()=>{
    const name=req.url.slice(ROOT.length);
    const r=await local(MAIN,name)||await local(COPY,name);
    if(r)return r;
    const fresh=await network(name,AbortSignal.timeout(8000));await save(name,fresh);return fresh;
  })());
});
