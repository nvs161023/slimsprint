'use strict';
const assert=require('node:assert/strict');const http=require('node:http');const fs=require('node:fs');const path=require('node:path');const {gzipSync}=require('node:zlib');const {chromium}=require('playwright');const {createHandler}=require('../backend/account/auth/core');const {validState}=require('../backend/smart-cooking/core');
// Independent expectation from the static catalog, including all dairy ingredients.
function readServedRecipeCatalog(){
 const dir=path.join(__dirname,'../docs/dev/menu');
 let source=fs.readFileSync(path.join(dir,'index.html'),'utf8');
 // Stage CI builds the content-addressed workspace before running this test.
 // Read exactly the bundle selected by the page, not an arbitrary stale file.
 const manifests=[...source.matchAll(/<script type="application\/json" id="workspace-assets">([^<]+)<\/script>/g)];
 assert.ok(manifests.length<=1,'Duplicate workspace asset manifests');
 if(manifests.length){
  const assets=JSON.parse(manifests[0][1]);
  assert.ok(Array.isArray(assets),'Invalid workspace asset list');
  const bundles=assets.filter(n=>typeof n==='string'&&/^\.\/workspace-bundle\.[a-f0-9]{16}\.js$/.test(n));
  assert.equal(bundles.length,1,'Expected one active workspace bundle');
  const name=bundles[0].slice(2),bytes=fs.readFileSync(path.join(dir,name));
  const digest=require('node:crypto').createHash('sha256').update(bytes).digest('hex').slice(0,16);
  assert.equal(name,'workspace-bundle.'+digest+'.js','Workspace bundle integrity mismatch');
  source=bytes.toString('utf8');
 }
 const marker='const DATA=',start=source.indexOf(marker)+marker.length;
 assert.ok(start>=marker.length&&source[start]==='{','Recipe catalog not found in served workspace');
 let depth=0,quote=false,escaped=false,end=-1;
 for(let i=start;i<source.length;i++){
  const c=source[i];
  if(quote){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quote=false;}
  else if(c==='"')quote=true;
  else if(c==='{')depth++;
  else if(c==='}'&&--depth===0){end=i+1;break;}
 }
 assert.ok(end>start,'Unterminated recipe catalog');
 const data=JSON.parse(source.slice(start,end));
 assert.ok(Array.isArray(data.recipes)&&data.recipes.length>0&&data.foods,'Invalid recipe catalog');
 return data;
}
const recipeCatalog=readServedRecipeCatalog();
const dairyIds=new Set([9000001,9000002,9000003,170886,172217,328841,329370,330137,330415,746766,325036,173420,173414,171241,171251,173418,173435,170859,171257,171267,173432,171284,173430]);
const expectedDairyFreeSoups=recipeCatalog.recipes.filter(r=>r.type==='main'&&r.course==='soup'&&r.min<=30&&!r.ingredients.some(([id])=>dairyIds.has(id))).length;
assert.ok(expectedDairyFreeSoups>0);
(async()=>{
 const rows=new Map(),mail=[],cacheRequests=new Map(),photoRequests=new Map();const repo={async get(k){return structuredClone(rows.get(k)||null)},async cas(k,v,value){if((rows.get(k)?.version||0)!==v)return false;rows.set(k,{version:v+1,value:structuredClone(value)});return true;}};let handler,origin,browser;
 const server=http.createServer(async(req,res)=>{const u=new URL(req.url,origin),p=u.pathname;if(p.startsWith('/api/')){let body='';for await(const chunk of req)body+=chunk;const result=await handler({httpMethod:req.method,path:p.slice(4),headers:req.headers,body,requestContext:{identity:{sourceIp:'127.0.0.1'}}});res.writeHead(result.statusCode,result.headers);res.end(result.body);return;}
  if(p==='/cors-test-driver'){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end('<!doctype html><title>CORS fixture</title>');return;}
  if(p==='/account/config.js'){res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});res.end("window.SLIMSPRINT_ACCOUNT_API='/api';");return;}
  const root=path.resolve(__dirname,'../docs'),file=path.join(root,p.endsWith('/')?p+'index.html':p);if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{const data=fs.readFileSync(file),type={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.avif':'image/avif','.svg':'image/svg+xml','.webp':'image/webp','.json':'application/json; charset=utf-8'}[path.extname(file)]||'application/octet-stream';const versioned=/^\/account\/account\.[a-f0-9]{16}\.(?:css|js)$/.test(p)||/^\/dev\/menu\/(?:account-workspace|smart-cooking|recipe-instructions|smart-cooking-sync|reminders-core|workspace-bundle)\.[a-f0-9]{16}\.(?:css|js)$/.test(p)||/^\/dev\/menu\/recipe-images\.[a-f0-9]{16}\.json$/.test(p);const photo=/^\/dev\/menu\/images\/recipe-[1-9][0-9]*\.webp$/.test(p);if(versioned)cacheRequests.set(p,(cacheRequests.get(p)||0)+1);if(photo)photoRequests.set(p+u.search,(photoRequests.get(p+u.search)||0)+1);const compressed=/^(text\/|application\/json)/.test(type)&&/\bgzip\b/.test(req.headers['accept-encoding']||'');const wire=compressed?gzipSync(data):data;res.writeHead(200,{'Content-Type':type,'Content-Length':wire.length,'Vary':'Accept-Encoding',...(compressed?{'Content-Encoding':'gzip'}:{}),'Cache-Control':versioned?'public, max-age=31536000, immutable':photo?'public, max-age=3600, must-revalidate':'no-store'});res.end(wire);}catch{res.writeHead(404);res.end();}});
 try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://localhost:${server.address().port}`;handler=createHandler({repo,mailer:{send:async m=>{if(!m.skip)mail.push(m)}},validDiary:validState,secret:'browser-only-test-key-not-deployed-123',origin,demo:true,notificationsEnabled:true});await repo.cas('notifications:heartbeat:v1',0,{at:Date.now()},null);
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});const context=await browser.newContext({viewport:{width:390,height:844}});const page=await context.newPage();const errors=[];const watch=p=>{p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());};watch(page);
 // Browser preflight cache: real distinct local origins and credentialed fetches, no interception.
 const corsCounts={OPTIONS:0,GET:0};
 const corsServer=http.createServer(async(req,res)=>{
  assert.ok(Object.hasOwn(corsCounts,req.method));corsCounts[req.method]++;
  const result=await handler({httpMethod:req.method,path:'/session',headers:req.headers,requestContext:{identity:{sourceIp:'127.0.0.1'}}});
  res.writeHead(result.statusCode,result.headers);res.end(result.statusCode===204?undefined:result.body);
 });
 await new Promise(resolve=>corsServer.listen(0,'127.0.0.1',resolve));
 const corsContext=await browser.newContext();
 try{
  const corsPage=await corsContext.newPage();await corsPage.goto(origin+'/cors-test-driver');
  const url='http://localhost:'+corsServer.address().port+'/session';
  const check=(cache='default')=>corsPage.evaluate(async ({endpoint,cache})=>{
   const r=await fetch(endpoint,{credentials:'include',headers:{'X-SS-Request':'1'},cache});
   return {status:r.status,data:await r.json()};
  },{endpoint:url,cache});
  assert.deepEqual(await check(),{status:401,data:{error:'auth'}});
  assert.deepEqual(corsCounts,{OPTIONS:1,GET:1});
  await new Promise(resolve=>setTimeout(resolve,6200)); // Beyond the browser default of 5 seconds.
  assert.deepEqual(await check(),{status:401,data:{error:'auth'}});
  assert.deepEqual(corsCounts,{OPTIONS:1,GET:2},'Only permission may be cached; every API read must still reach the server');
  // Chromium deliberately bypasses its preflight cache with the app's stronger no-store mode.
  // Keep that defense for personal account data; do not pretend the app saves this request.
  for(let i=0;i<2;i++)assert.deepEqual(await check('no-store'),{status:401,data:{error:'auth'}});
  assert.deepEqual(corsCounts,{OPTIONS:3,GET:4});
  console.log('CORS permission cache verified for default fetch; no-store bypass and uncached API reads preserved.');
 }finally{await corsContext.close();corsServer.closeAllConnections();await new Promise(resolve=>corsServer.close(resolve));}
 // Browser-level cache check, using the exact built assets and no request interception.
 const cacheContext=await browser.newContext();try{
  const cachePage=await cacheContext.newPage();await cachePage.goto(origin+'/account/');await cachePage.locator('#status').filter({hasText:'Войдите или создайте аккаунт.'}).waitFor();
  const versioned=[...cacheRequests.keys()];assert.equal(versioned.length,2,'Run build-account-static.cjs before the browser regression');
  assert.ok(versioned.every(p=>cacheRequests.get(p)===1));await cachePage.goto('about:blank');await cachePage.goto(origin+'/account/');await cachePage.locator('#status').filter({hasText:'Войдите или создайте аккаунт.'}).waitFor();
  assert.ok(versioned.every(p=>cacheRequests.get(p)===1),'Repeated navigation must reuse both immutable static resources');console.log('Account immutable cache regression passed.');
  // The trace is an intentionally synthetic interaction measurement, not field INP.
  const cdp=await cacheContext.newCDPSession(cachePage),samples=[];
  try{
   await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
   for(let i=0;i<3;i++){const start=performance.now();await cachePage.locator('#openHelp').click();await cachePage.locator('#helpDialog').waitFor();samples.push(Math.round(performance.now()-start));await cachePage.locator('#closeHelp').click();await cachePage.locator('#helpDialog').waitFor({state:'hidden'});}
  }finally{await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});await cdp.detach();}
  console.log('Account help interaction synthetic 4x CPU ms:',JSON.stringify(samples.sort((a,b)=>a-b)));
  // The protected direct URL and an unrelated iframe must not request application scripts.
  const directRequests=[];
  const onDirect=req=>{const p=new URL(req.url()).pathname;if(p.startsWith('/dev/menu/'))directRequests.push(p);};
  cachePage.on('request',onDirect);
  for(let i=0;i<2;i++){
   await cachePage.goto('about:blank');await cachePage.goto(origin+'/dev/menu/?account=1');
   await cachePage.getByText('Войдите в личный кабинет, чтобы открыть персональное меню.').waitFor();
   assert.equal(await cachePage.locator('#profileForm').count(),0);
   assert.equal(await cachePage.getByRole('link',{name:'Перейти в личный кабинет'}).getAttribute('href'),'../../account/');
  }
  assert.equal(directRequests.filter(p=>/\.js$|\.json$|\.webp$/.test(p)).length,0);
  const workspaceAssets=[...cacheRequests.keys()].filter(p=>p.startsWith('/dev/menu/'));
  assert.equal(workspaceAssets.length,1,'Only the cached stylesheet is allowed on direct protected navigation');
  assert.match(workspaceAssets[0],/account-workspace\.[a-f0-9]{16}\.css$/);
  assert.equal(cacheRequests.get(workspaceAssets[0]),1);
  await cachePage.goto(origin+'/account/');await cachePage.locator('#loginForm').waitFor();
  await cachePage.evaluate(()=>{const frame=document.createElement('iframe');frame.id='unrelatedFrame';frame.src='../dev/menu/?account=1';document.body.append(frame);});
  await cachePage.frameLocator('#unrelatedFrame').getByText('Войдите в личный кабинет, чтобы открыть персональное меню.').waitFor();
  assert.equal(directRequests.filter(p=>/\.js$|\.json$|\.webp$/.test(p)).length,0,'Unregistered iframe must not load app resources');
  await cachePage.locator('#unrelatedFrame').evaluate(el=>el.remove());
  cachePage.off('request',onDirect);
  console.log('Protected workspace admission regression passed: 6 script requests avoided on top-level and unrelated iframe visits.');
  // Exercise the new, public, presentation-only index independently of account data.
  const manifestName=fs.readdirSync(path.resolve(__dirname,'../docs/dev/menu')).find(x=>/^recipe-images\.[a-f0-9]{16}\.json$/.test(x));
  assert.ok(manifestName);const manifestPath='/dev/menu/'+manifestName;
  assert.equal(cacheRequests.has(manifestPath),false,'Protected direct URL must not load the image index');
  let photoPath,revision;
  const loadPhoto=async url=>cachePage.evaluate(async src=>{const img=new Image();img.src=src;await img.decode();return img.naturalWidth>0&&img.naturalHeight>0;},url);
  for(let i=0;i<2;i++){
   const index=await cachePage.evaluate(async url=>{const r=await fetch(url);if(!r.ok)throw Error('Image index unavailable');return r.json();},manifestPath);
   assert.match(index.imageVersion,/^[a-f0-9]{40}$/);
   assert.ok(index.recipes.length>0&&index.recipes.every(x=>Object.keys(x).sort().join(',')==='id,image'&&x.image==='images/recipe-'+x.id+'.webp'));
   assert.equal(cacheRequests.get(manifestPath),1,'A second document must reuse the immutable image index');
   revision=index.imageVersion;photoPath='/dev/menu/'+index.recipes[0].image+'?v='+revision;
   assert.ok(await loadPhoto(photoPath));
   assert.equal(photoRequests.get(photoPath),1,'A second document must reuse the same public WebP');
   if(i===0){await cachePage.goto('about:blank');await cachePage.goto(origin+'/dev/menu/?account=1');}
  }
  console.log('Public image-index cache regression passed: one initial request, zero repeat requests.');
  const newPath=photoPath.replace(revision,revision==='0'.repeat(40)?'1'.repeat(40):'0'.repeat(40));
  assert.ok(await loadPhoto(newPath));assert.equal(photoRequests.get(newPath),1,'A changed catalogue URL must request the new image version');
  assert.equal(photoRequests.get(photoPath),1);
  console.log('WebP cache regression passed: one initial request, zero repeat requests, one request after version change.');

 }finally{await cacheContext.close();}
 // A confirmed anonymous visitor must not poll the API while idling on the sign-in page.
 const idleContext=await browser.newContext();
 try{
  const idle=await idleContext.newPage();let reads=0;
  idle.on('request',r=>{if(new URL(r.url()).pathname==='/api/session')reads++;});
  await idle.clock.install();await idle.goto(origin+'/account/');
  await idle.locator('#status').filter({hasText:'Войдите или создайте аккаунт.'}).waitFor();assert.equal(reads,1);
  await idle.clock.runFor(31000);assert.equal(reads,1,'Confirmed anonymous idle must not send periodic API requests');
  const next=idle.waitForResponse(r=>new URL(r.url()).pathname==='/api/session');
  await idle.evaluate(()=>window.dispatchEvent(new Event('online')));await next;assert.equal(reads,2,'Explicit connectivity recovery still checks the session');
  console.log('Anonymous idle session regression passed (0 periodic API reads; recovery remains active).');
 }finally{await idleContext.close();}
 // A slow session lookup must not block form interaction or reset a selected form.
 const slowContext=await browser.newContext();try{
  const slow=await slowContext.newPage();let finish,entered;const pending=new Promise(resolve=>entered=resolve);
  await slow.route('**/api/session',async route=>{entered();await new Promise(resolve=>finish=resolve);await route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'auth'})});});
  await slow.goto(origin+'/account/');await pending;await slow.locator('#loginForm').waitFor();
  assert.equal(await slow.locator('#status').textContent(),'Проверяем подключение…');
  await slow.locator('#registerTab').click();await slow.locator('#registerForm input').fill('pending@example.test');finish();
  await slow.locator('#status').filter({hasText:'Войдите или создайте аккаунт.'}).waitFor();assert.ok(await slow.locator('#registerForm').isVisible());assert.equal(await slow.locator('#registerForm input').inputValue(),'pending@example.test');
  console.log('Account startup regression passed: form available before session response.');
 }finally{await slowContext.close();}
 const quick=await browser.newContext();const qp=await quick.newPage();let writes=0;await qp.route('**/api/**',async route=>{writes++;assert.equal(route.request().method(),'POST');assert.equal(route.request().postDataJSON().action,'meal-reminder');await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,already:false})});});await qp.goto(origin+'/account/#action=meal-reminder&token='+'A'.repeat(43));await qp.locator('#quickConfirm').waitFor();assert.equal(writes,0);assert.equal(await qp.locator('#entry').isVisible(),false);await qp.locator('#quickConfirm').click();await qp.getByText('✓ Отметка сохранена').waitFor();assert.equal(writes,1);await quick.close();
 const pw='unique test pass phrase';const login=async(p,email)=>{await p.locator('#loginForm input[name=email]').fill(email);await p.locator('#loginForm input[name=password]').fill(pw);await p.locator('#loginForm button[type=submit]').click();await p.locator('#signed').waitFor();};
 async function scanLink(message){
  const scanner=await browser.newContext();
  try{
   const before=structuredClone([...rows]);const robot=await scanner.newPage();const writes=[];
   robot.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method()))writes.push(req.method()+' '+new URL(req.url()).pathname);});
   await scanner.request.head(message.link);await scanner.request.get(message.link);
   for(let i=0;i<2;i++){
    await robot.goto('about:blank');
    const session=robot.waitForResponse(r=>new URL(r.url()).pathname==='/api/session');
    await robot.goto(message.link);await robot.locator('#linkForm').waitFor();await session;
    assert.equal(new URL(robot.url()).hash,'');
   }
   assert.deepEqual(writes,[]);assert.deepEqual([...rows],before);
  }finally{await scanner.close();}
 }
 async function createAccount(p,email){await p.goto(origin+'/account/');await p.locator('#registerTab').click();await p.locator('#registerForm input').fill(email);await p.locator('#registerForm button').click();await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('отправили письмо'));const m=mail.findLast(x=>x.email===email&&x.kind==='verify');assert.ok(m);await scanLink(m);await p.goto(m.link);await p.locator('#linkForm').waitFor();assert.equal(new URL(p.url()).hash,'');await p.locator('#linkForm input[name=password]').fill(pw);await p.locator('#linkForm input[name=repeat]').fill(pw);await p.locator('#linkForm button[type=submit]').click();await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Пароль сохранён'));}
 // Link scanners may execute JS; neither registration nor reset may mutate account state before submit.
 const resetContext=await browser.newContext();try{
  const resetPage=await resetContext.newPage();watch(resetPage);const email='reset-scanner@example.test';
  await createAccount(resetPage,email);await resetPage.locator('#forgotTab').click();await resetPage.locator('#forgotForm input').fill(email);await resetPage.locator('#forgotForm button').click();await resetPage.waitForFunction(()=>document.querySelector('#status').textContent.includes('отправили письмо'));
  const message=mail.findLast(x=>x.email===email&&x.kind==='reset');assert.ok(message);await scanLink(message);
  await resetPage.goto(message.link);await resetPage.locator('#linkForm').waitFor();const newPassword='new browser scanner password';await resetPage.locator('#linkForm input[name=password]').fill(newPassword);await resetPage.locator('#linkForm input[name=repeat]').fill(newPassword);await resetPage.locator('#linkForm button[type=submit]').click();await resetPage.waitForFunction(()=>document.querySelector('#status').textContent.includes('Пароль сохранён'));
  await resetPage.locator('#loginForm input[name=email]').fill(email);await resetPage.locator('#loginForm input[name=password]').fill(newPassword);await resetPage.locator('#loginForm button[type=submit]').click();await resetPage.locator('#signed').waitFor();console.log('Email scanner regression passed: repeated HEAD/GET and JS page visits did not consume verification/reset links.');
 }finally{await resetContext.close();}
 // Anonymous demo data exists in the same browser origin but is never imported.
 await page.goto(origin+'/account/');await page.locator('#loginForm').waitFor();
 // Help works before authentication and on short/narrow screens, with keyboard focus restored.
 const help=page.locator('#helpDialog'),searchHelp=page.locator('#helpSearch');
 for(const [width,height] of [[320,480],[390,844],[844,390],[1280,844]]){
  await page.setViewportSize({width,height});await page.locator('#openHelp').click();await help.waitFor();
  assert.ok(await help.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1;}),'Help overflow at '+width+'x'+height);
  assert.equal(await page.locator('#helpResults').textContent(),'Всего вопросов: 11');
  await searchHelp.fill('ПАРОЛЬ');assert.ok(await help.locator('[data-help-item]:visible').count()>0);assert.ok(await help.locator('[data-help-item][open]:visible').count()>0);
  await searchHelp.fill('несуществующийзапрос');assert.equal(await page.locator('#helpResults').textContent(),'Найдено: 0');assert.ok(await page.locator('#helpEmpty').isVisible());assert.ok(await page.locator('#helpContact').isVisible());
  assert.equal(await page.locator('#helpContact').getAttribute('href'),'mailto:nvs16@ya.ru?subject=SlimSprint%20-%20support');
  await page.locator('#clearHelpSearch').click();assert.equal(await help.locator('[data-help-item]:visible').count(),11);assert.ok(await searchHelp.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');await help.waitFor({state:'hidden'});assert.ok(await page.locator('#openHelp').evaluate(el=>el===document.activeElement));
 }

 for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Login horizontal overflow at '+width);const submit=await page.locator('#loginForm button[type=submit]').boundingBox();assert.ok(submit.width>240&&submit.height>=44,'Login target too small at '+width);}
 await page.setViewportSize({width:390,height:844});const loginPassword=page.locator('#loginForm input[name=password]');await page.locator('#loginForm .password-toggle').click();assert.equal(await loginPassword.getAttribute('type'),'text');await page.locator('#loginForm .password-toggle').click();assert.equal(await loginPassword.getAttribute('type'),'password');
 await page.evaluate(()=>{localStorage.setItem('slimsprint-dev-diary-v1','ANONYMOUS-DIARY');localStorage.setItem('slimsprint-profile-v1','ANONYMOUS-PROFILE');localStorage.setItem('slimsprint-start-v1','2000-01-01');});
 await createAccount(page,'a@example.test');await login(page,'a@example.test');const firstCookie=(await context.cookies()).find(c=>c.name==='__Host-ss_session');assert.ok(firstCookie.httpOnly&&firstCookie.secure);console.log('Email registration and HttpOnly session verified.');assert.equal(await page.evaluate(()=>document.cookie.includes('__Host-ss_session')),false);
 // A transient session-check failure must recover without logging in a second time.
 await page.route('**/api/session',route=>route.abort('failed'));await page.reload();await page.locator('#loginForm').waitFor();await page.locator('#status').filter({hasText:'Сервис временно недоступен'}).waitFor();await page.unroute('**/api/session');await page.evaluate(()=>window.dispatchEvent(new Event('online')));await page.locator('#signed').waitFor();assert.equal(await page.locator('#signedEmail').textContent(),'a@example.test');
 await page.locator('#profileForm input[name=name]').fill('Алиса');await page.locator('#profileForm button').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Профиль сохранён'));
 async function exportAccount(p,expected){
  const before=structuredClone([...rows]);const mails=mail.length,requests=[];
  const onRequest=req=>{if(new URL(req.url()).pathname.startsWith('/api/'))requests.push(req.method()+' '+new URL(req.url()).pathname);};p.on('request',onRequest);
  try{
   if(!await p.locator('#accountData').evaluate(el=>el.open))await p.locator('#accountData > summary').click();
   assert.ok(await p.locator('#accountData .policy-link').getAttribute('href')==='https://slimsprint.ru/privacy-policy.html');
   assert.equal(await p.locator('#accountData .data-links a').count(),3);
   const download=p.waitForEvent('download');await p.locator('#downloadAccountData').click();const file=await download;
   assert.match(file.suggestedFilename(),/^SlimSprint-account-\d{4}-\d{2}-\d{2}\.json$/);
   const result=JSON.parse(fs.readFileSync(await file.path(),'utf8'));
   assert.equal(result.account.email,'a@example.test');assert.equal(result.account.name,'Алиса');assert.equal(result.workspaceStatus,expected);
   assert.deepEqual(Object.keys(result.account).sort(),['accessUntil','demo','email','name','workspaceAllowed']);
   assert.ok(!JSON.stringify(result).includes(pw));assert.equal(result.scope,'account-and-accessible-saved-workspace');
   assert.equal(requests.filter(x=>x==='GET /api/workspace').length,expected==='not_available'?0:1);
   assert.ok(requests.every(x=>x.startsWith('GET ')));assert.deepEqual([...rows],before);assert.equal(mail.length,mails);
   return result;
  }finally{p.off('request',onRequest);}
 }
 const emptyExport=await exportAccount(page,'empty');assert.equal(emptyExport.workspace,null);
 async function open(p){assert.equal(await p.locator('iframe').count(),0);if(!await p.locator('#workspaceHealthAck').isChecked()){assert.equal(await p.locator('#openWorkspace').isEnabled(),false);await p.locator('#workspaceHealthAck').check();}assert.equal(await p.locator('#openWorkspace').isEnabled(),true);await p.locator('#openWorkspace').click();const f=p.frameLocator('iframe');await f.locator('#profileForm').waitFor({state:'attached'});await p.waitForFunction(()=>!!document.querySelector('iframe')?.contentDocument?.querySelector('#startDate')?.value&&document.querySelector('#frameHost').getAttribute('aria-busy')==='false');return f;}
 // Verify actual authorized loading and repeat reuse, without request interception.
 const builtHtml=fs.readFileSync(path.resolve(__dirname,'../docs/dev/menu/index.html'),'utf8');
 const orderedAssets=JSON.parse(builtHtml.match(/<script type="application\/json" id="workspace-assets">([^<]+)<\/script>/)[1]).map(n=>'/dev/menu/'+n.replace(/^\.\//,''));
 // Repeatable synthetic slow-network sample with stage-like text compression and real HTTP cache.
 // This is a lab observation, not production CWV or a promise for every device/network.
 const networkContext=await browser.newContext({viewport:{width:390,height:844}});
 try{
  const slow=await networkContext.newPage();watch(slow);const cdp=await networkContext.newCDPSession(slow);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:75000,connectionType:'cellular3g'});
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  const elapsed=async fn=>{const t=performance.now();await fn();return Math.round(performance.now()-t);};
  const formMs=await elapsed(async()=>{await slow.goto(origin+'/account/',{waitUntil:'domcontentloaded'});await slow.locator('#loginForm').waitFor();await slow.locator('#loginForm button[type=submit]').waitFor();assert.ok(await slow.locator('#loginForm button[type=submit]').isEnabled());});
  await networkContext.addCookies(await context.cookies());
  await slow.goto(origin+'/account/',{waitUntil:'domcontentloaded'});await slow.locator('#signed').waitFor();
  await slow.locator('#workspaceHealthAck').check();
  const before=new Map(cacheRequests),coldMs=await elapsed(()=>open(slow));
  for(const path of orderedAssets)assert.equal(cacheRequests.get(path),(before.get(path)||0)+1);
  const loaded=new Map(cacheRequests);
  await slow.locator('#closeWorkspace').click();await slow.locator('iframe').waitFor({state:'detached'});
  const warmMs=await elapsed(()=>open(slow));
  for(const path of orderedAssets)assert.equal(cacheRequests.get(path),loaded.get(path));
  console.log('Synthetic network sample (150ms RTT, 1.6 Mbps down, 0.6 Mbps up, CPU 4x, gzip): '+JSON.stringify({formMs,coldMs,warmMs}));
  // Generous regression ceilings; timings are not field measurements.
  assert.ok(formMs<=4000,'Slow-network login form budget: '+formMs+'ms');
  assert.ok(coldMs<=12000,'Slow-network first authorized shell budget: '+coldMs+'ms');
  assert.ok(warmMs<=6500,'Slow-network repeat shell budget: '+warmMs+'ms');
  await slow.locator('#closeWorkspace').click();
 }finally{await networkContext.close();}
 const preceding=new Map(cacheRequests);await open(page);
 for(const p of orderedAssets)assert.equal(cacheRequests.get(p),(preceding.get(p)||0)+1,'One request per admitted script: '+p);
 const loadedCounts=new Map(cacheRequests);await page.locator('#closeWorkspace').click();await page.locator('iframe').waitFor({state:'detached'});
 await open(page);for(const p of orderedAssets)assert.equal(cacheRequests.get(p),loadedCounts.get(p),'Cached script must not be fetched again: '+p);
 await page.locator('#closeWorkspace').click();await page.locator('iframe').waitFor({state:'detached'});
 console.log('Authorized workspace cache regression passed: 6 first-visit script requests, 0 repeat script requests.');
 const go=async(frame,tab)=>{const target=frame.locator('[data-tab='+tab+']');if(!await target.isVisible()){await frame.locator('#moreSections').click();assert.ok(await target.isVisible(),'Secondary navigation not visible: '+tab)}await target.click();assert.equal(await target.getAttribute('aria-current'),'true');};
 // A failed or delayed embedded page must never maroon the user in a blank frame.
 const frameRoute='**/dev/menu/?account=1',launchNote=page.locator('#workspaceLaunchStatus'),loader=page.locator('#workspaceLoading');
 await page.locator('#workspaceHealthAck').check();
 // Cancel a slow read before the iframe exists, then reopen successfully.
 const workspaceRoute='**/api/workspace';let releaseRead,readEntered;
 const readStarted=new Promise(resolve=>readEntered=resolve);
 const delayedRead=async route=>{readEntered();await new Promise(resolve=>releaseRead=resolve);await route.continue().catch(()=>{});};
 await page.route(workspaceRoute,delayedRead);await page.locator('#openWorkspace').click();await readStarted;
 const cancelLaunch=page.locator('#cancelWorkspaceLaunch');
 assert.ok(await cancelLaunch.isEnabled());assert.equal(await page.locator('iframe').count(),0);
 await launchNote.filter({hasText:'Подключение медленное'}).waitFor();
 await cancelLaunch.click();await launchNote.filter({hasText:'Открытие отменено'}).waitFor();await cancelLaunch.waitFor({state:'hidden'});
 await page.waitForFunction(()=>document.activeElement?.id==='openWorkspace');assert.ok(await page.locator('#openWorkspace').isEnabled());
 releaseRead();await page.unroute(workspaceRoute,delayedRead);assert.equal(await page.locator('iframe').count(),0);
 await open(page);await page.locator('#closeWorkspace').click();await page.locator('iframe').waitFor({state:'detached'});
 console.log('Slow workspace read cancellation and explicit retry passed.');
 const brokenFrame=route=>route.fulfill({status:503,contentType:'text/html',body:'<p>Unavailable</p>'});
 await page.route(frameRoute,brokenFrame);await page.locator('#openWorkspace').click();
 await launchNote.filter({hasText:'Не удалось загрузить интерфейс кабинета'}).waitFor();assert.equal(await page.locator('iframe').count(),0);assert.ok(await page.locator('#signed').isVisible());assert.ok(await page.locator('#openWorkspace').isEnabled());await page.unroute(frameRoute,brokenFrame);
 let releaseFrame,intercepted;const entered=new Promise(resolve=>intercepted=resolve);
 const delayedFrame=async route=>{intercepted();await new Promise(resolve=>releaseFrame=resolve);await route.continue().catch(()=>{});};
 await page.route(frameRoute,delayedFrame);await page.locator('#openWorkspace').click();await entered;await loader.waitFor();
 assert.equal(await page.locator('#frameHost').getAttribute('aria-busy'),'true');assert.equal(await page.locator('iframe').isVisible(),false);assert.ok(await page.locator('#closeWorkspace').isEnabled());
 await page.evaluate(()=>window.postMessage('slimsprint-workspace-ready-v2',location.origin));assert.ok(await loader.isVisible());
 await page.locator('#closeWorkspace').click();await page.locator('iframe').waitFor({state:'detached'});releaseFrame();await page.unroute(frameRoute,delayedFrame);
 assert.ok(await page.locator('#signed').isVisible());assert.equal(await page.locator('#status').textContent(),'Кабинет закрыт.');assert.equal(await page.locator('#frameHost').getAttribute('aria-busy'),'false');await page.waitForFunction(()=>document.activeElement?.id==='openWorkspace');
 // If the account bridge script is blocked, the protected URL must not fall back to anonymous storage.
 const bridgeRoute=/\/dev\/menu\/account-workspace(?:\.[a-f0-9]{16})?\.js(?:\?.*)?$/,blockBridge=route=>route.abort('failed');
 const direct=await context.newPage();await direct.route(bridgeRoute,blockBridge);await direct.goto(origin+'/dev/menu/?account=1');await direct.getByText('Войдите в личный кабинет, чтобы открыть персональное меню.').waitFor();
 assert.equal(await direct.locator('#profileForm').count(),0);assert.equal(await direct.evaluate(()=>localStorage.getItem('slimsprint-dev-diary-v1')),'ANONYMOUS-DIARY');await direct.close();
 await page.route(bridgeRoute,blockBridge);await page.locator('#openWorkspace').click();await launchNote.filter({hasText:'Не удалось загрузить интерфейс кабинета'}).waitFor();assert.equal(await page.locator('iframe').count(),0);await page.unroute(bridgeRoute,blockBridge);
 // A missing large external bundle must fail closed; the parent remains usable.
 const bundleRoute=/\/dev\/menu\/workspace-bundle\.[a-f0-9]{16}\.js(?:\?.*)?$/,blockBundle=route=>route.abort('failed');
 await page.route(bundleRoute,blockBundle);await page.locator('#openWorkspace').click();
 await launchNote.filter({hasText:'Не удалось загрузить интерфейс кабинета'}).waitFor();assert.equal(await page.locator('iframe').count(),0);assert.ok(await page.locator('#signed').isVisible());assert.ok(await page.locator('#openWorkspace').isEnabled());await page.unroute(bundleRoute,blockBundle);

 const f=await open(page);await page.locator('#workspaceHelp').click();await help.waitFor();assert.equal(await page.locator('iframe').count(),1);await page.locator('#closeHelp').click();await help.waitFor({state:'hidden'});assert.ok(await page.locator('#workspaceHelp').evaluate(el=>el===document.activeElement));const setStart=async date=>{if(!await f.locator('.day-settings').evaluate(x=>x.open))await f.locator('.day-settings > summary').click();await f.locator('#startDate').fill(date)};
 // The compact bar keeps only four destinations and More; desktop exposes every destination.
 for(const [width,height] of [[320,480],[320,844],[390,844],[430,932],[768,844],[844,390],[1280,844]]){await page.setViewportSize({width,height});const compact=width<=760||height<=520&&width<=1024;assert.ok(await page.evaluate(()=>{const frame=document.querySelector('iframe'),d=frame.contentDocument,w=frame.contentWindow;const nav=d.querySelector('.ss-nav');return document.body.classList.contains('workspace-open')&&frame.getBoundingClientRect().bottom<=innerHeight+1&&d.documentElement.scrollWidth<=w.innerWidth+1&&nav.scrollWidth<=nav.clientWidth+1&&[...nav.querySelectorAll('button')].filter(b=>b.getClientRects().length).every(b=>{const r=b.getBoundingClientRect();return r.width>=40&&r.height>=44&&r.left>=0&&r.right<=w.innerWidth+1&&r.top>=0&&r.bottom<=w.innerHeight+1;});}),'Workspace responsive navigation failed at '+width+'x'+height);assert.equal(await f.locator('.ss-nav button:visible').count(),compact?5:9);assert.ok(await f.locator('#syncStatus').isVisible());assert.equal(await f.locator('#syncPush').isVisible(),false);assert.equal(await f.locator('#homeLinks').count(),0);}
 await page.setViewportSize({width:390,height:844});assert.equal(await f.locator('#freeSlot').getAttribute('aria-label'),'Выберите свободный приём пищи');const more=f.locator('#moreSections'),secondary=f.locator('#additionalSections');assert.equal(await more.getAttribute('aria-expanded'),'false');await more.click();assert.equal(await more.getAttribute('aria-expanded'),'true');assert.equal(await secondary.locator('button:visible').count(),5);await page.keyboard.press('Escape');assert.equal(await more.getAttribute('aria-expanded'),'false');assert.equal(await secondary.isVisible(),false);assert.ok(await more.evaluate(x=>x===x.ownerDocument.activeElement));await more.click();await f.locator('#syncStatus').click();assert.equal(await more.getAttribute('aria-expanded'),'false');if(await f.locator('#syncControls').evaluate(x=>x.open))await f.locator('#syncControls > summary').click();
 // All panels remain reachable; mobile search stays above its advanced filters.
 await go(f,'library');assert.ok(await f.locator('#librarySearch').isVisible());const filters=f.locator('#libraryAdvancedFilters');assert.equal(await filters.evaluate(x=>x.open),false);await filters.locator('summary').click();await f.locator('#libraryCategory').selectOption('soup');assert.match(await filters.locator('summary').textContent(),/Фильтры · 1/);await f.locator('#libraryTime').selectOption('30');assert.match(await filters.locator('summary').textContent(),/Фильтры · 2/);await filters.getByRole('button',{name:'Сбросить фильтры'}).click();assert.equal(await f.locator('#libraryCategory').inputValue(),'');assert.equal(await f.locator('#libraryTime').inputValue(),'999');assert.equal(await filters.locator('summary').textContent(),'Фильтры');await filters.locator('summary').click();
 await go(f,'profile');assert.match(await more.getAttribute('aria-label'),/Профиль/);assert.equal(await secondary.isVisible(),false);assert.equal(await f.locator('#profileForm fieldset.profile-group').count(),2);assert.equal(await f.locator('#pw').getAttribute('inputmode'),'decimal');for(const selector of ['#ps','#pa','#ph','#pw','#pac','#pg','#pm']){const r=await f.locator(selector).boundingBox();assert.ok(r.height>=44&&r.width>0,'Profile touch target too small: '+selector)}
 // On the narrowest viewport the last form control is not covered by the fixed bar.
 await page.setViewportSize({width:320,height:480});assert.ok(await page.evaluate(()=>{const d=document.querySelector('iframe').contentDocument,w=d.defaultView;w.scrollTo(0,d.documentElement.scrollHeight);return d.querySelector('#profileForm button').getBoundingClientRect().bottom<=d.querySelector('.ss-nav').getBoundingClientRect().top+1&&d.documentElement.scrollWidth<=w.innerWidth+1}),'Profile submit hidden under navigation');
 await page.setViewportSize({width:390,height:844});assert.equal(await f.locator('#pa').inputValue(),'');assert.notEqual(await f.locator('#startDate').inputValue(),'2000-01-01');
 await go(f,'profile');await f.locator('#ps').selectOption('f');assert.equal(await f.locator('#pregnancyRow').isVisible(),false);await f.locator('#healthUpdate > summary').click();assert.ok(await f.locator('#pregnancyRow').isVisible());await f.locator('#pregnancy').check();assert.ok(await f.locator('#healthNotice').isVisible());await f.locator('#ps').selectOption('m');assert.equal(await f.locator('#pregnancyRow').isVisible(),false);assert.equal(await f.locator('#pregnancy').isChecked(),false);await f.locator('#pa').fill('35');await f.locator('#ph').fill('180');await f.locator('#pw').fill('80');assert.equal(await f.locator('#pm').isVisible(),true);await f.locator('#pm').selectOption('4');for(const selector of ['#pspecial','#medicalDiet']){await f.locator(selector).check();await f.locator('#profileForm button').click();await f.locator('#profileError').filter({hasText:'специалистом'}).waitFor();await go(f,'menu');await f.locator('#generate').click();await f.locator('#error').filter({hasText:'специалисту'}).waitFor();await go(f,'profile');await f.locator(selector).uncheck();}await f.locator('#profileForm button').click();await f.locator('#profileResult').filter({hasText:'Профиль сохранён в облаке.'}).waitFor({state:'attached'});assert.equal([...rows.values()].find(x=>x.value.diary)?.value.profile.pa,'35');await page.reload();await page.locator('#signed').waitFor();await open(page);await f.locator('#pa').waitFor({state:'attached'});assert.equal(await f.locator('#pa').inputValue(),'35');assert.equal(await f.locator('#pm').inputValue(),'4');await go(f,'menu');await f.locator('#week').selectOption('4');assert.equal(await f.locator('#menuDayPicker button').count(),2);assert.equal(await f.locator('#days section').count(),0);assert.equal(await f.locator('#menuSettings').evaluate(x=>x.open),true);await f.locator('#week').selectOption('0');await f.locator('#m').selectOption('4');await f.locator('#maxCook').selectOption('30');await f.locator('#lunchStyle').selectOption('soup');await f.getByLabel('Молочные продукты',{exact:true}).check();await f.locator('#menuAvailability').filter({hasText:new RegExp('супы — '+expectedDairyFreeSoups+'(?:,|$)')}).waitFor();await f.locator('#generate').click();await f.locator('#days section').first().waitFor();assert.equal(await f.locator('#days section').count(),1);assert.equal(await f.locator('#menuDayPicker button').count(),7);assert.equal(await f.locator('#menuSettings').evaluate(x=>x.open),false);const dayButton=i=>f.locator('#menuDayPicker [data-menu-day="'+i+'"]');for(let i=0;i<7;i++){await dayButton(i).click();assert.equal(await f.locator('#days section').count(),1);assert.equal(await f.locator('#days section').getAttribute('data-day'),String(i));assert.ok((await f.locator('#days .meal-time').allTextContents()).every(t=>parseInt(t,10)<=30));}await dayButton(0).click();await f.locator('#menuSettings > summary').click();const milk=f.getByLabel('Молочные продукты',{exact:true});const individual=f.locator('#excludeFoods input[value="170886"]');assert.equal(await individual.isChecked(),true);await milk.uncheck();assert.equal(await individual.isChecked(),false);assert.equal(await f.locator('#menuDraft').isVisible(),false);assert.equal(await f.locator('#days section').count(),1);await f.locator('#week').selectOption('1');assert.equal(await milk.isChecked(),false);await milk.check();await f.locator('#week').selectOption('0');assert.equal(await milk.isChecked(),true);assert.equal(await f.locator('#menuDraft').isVisible(),false);await f.locator('#menuSettings > summary').click();await f.locator('#exclude details summary').click();await individual.uncheck();assert.equal(await milk.evaluate(x=>x.indeterminate),true);await f.locator('#excludeSearch').fill('zzzz-no-match');assert.equal(await f.locator('#excludeFoods label:visible').count(),0);await f.locator('#excludeSearch').clear();await milk.check();assert.equal(await individual.isChecked(),true);assert.equal(await f.locator('#menuDraft').isVisible(),false);await f.locator('#maxCook').selectOption('45');assert.equal(await f.locator('#menuDraft').isVisible(),true);await f.locator('#restoreMenuSettings').click();assert.equal(await f.locator('#maxCook').inputValue(),'30');assert.equal(await individual.isChecked(),true);assert.equal(await f.locator('#menuDraft').isVisible(),false);
 await go(f,'diary');assert.equal(await f.locator('#days').isVisible(),false);assert.ok(await f.locator('#programCalendar').isVisible());await go(f,'menu');const first=f.locator('#days .meal-card').first();await first.locator('[data-replace]').click();
 await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();const beforeSaved=[...rows.values()].find(x=>x.value.diary)?.value.diary.plans[0].days[0][0].id;const alt=first.locator('[data-candidate]');assert.ok(await alt.count()>0,'Expected a valid replacement under the 30-minute and dairy-free settings');const before=await first.locator('h3').textContent();await alt.first().click();assert.equal(await first.locator('h3').textContent(),before);await first.locator('[data-confirm-replacement]').click();assert.notEqual(await first.locator('h3').textContent(),before);assert.match(await first.locator('.meal-replace-status').textContent(),/Блюдо заменено/);assert.equal(await f.locator('#days input[type=checkbox]').count(),0);assert.deepEqual(await f.locator('#days section').first().locator('[data-slot]').evaluateAll(xs=>xs.map(x=>+x.dataset.slot)),[0,3,1,2]);await dayButton(4).click();await go(f,'home');await f.locator('#homeMeals .agenda-card').first().waitFor();assert.deepEqual(await f.locator('#homeMeals [data-slot]').evaluateAll(xs=>xs.map(x=>+x.dataset.slot)),[0,3,1,2]);await f.locator('#homeMeals [data-slot="3"] .agenda-recipe').click();assert.equal(await f.locator('#days section').getAttribute('data-day'),'0');assert.ok(await f.locator('#days section').first().locator('[data-slot="3"] details').evaluate(x=>x.open));await go(f,'home');const snack=f.locator('#homeMeals [data-slot="3"] input[type=checkbox]');await snack.check();assert.equal(await snack.isChecked(),true);await snack.uncheck();assert.equal(await snack.isChecked(),false);
 await go(f,'shopping');assert.ok(await f.locator('#stockShopPane').isVisible());assert.equal(await f.locator('#stockCookingPane').isVisible(),false);
 const category=f.locator('#shopping details[data-stock-heading]').first(),firstFood=category.locator('[data-food]').first();assert.ok(await firstFood.isVisible());await category.locator(':scope > summary').click();assert.equal(await firstFood.isVisible(),false);await category.locator(':scope > summary').click();assert.ok(await firstFood.isVisible());assert.equal(await firstFood.locator('.stock-details').isVisible(),false);await firstFood.locator('summary').click();assert.ok(await firstFood.locator('.stock-details').isVisible());await f.locator('#stockCookingTab').click();assert.ok(await f.locator('#stockCookingPane').isVisible());assert.equal(await f.locator('#stockShopPane').isVisible(),false);assert.ok(await f.locator('#cookingPlan .stock-card').first().isVisible());assert.ok(await f.locator('#cookingDayTab').getAttribute('aria-pressed')==='true');assert.equal(await f.locator('#cookingPlan [data-cooking-day]').count(),7);await f.locator('#cookingWeekTab').click();assert.equal(await f.locator('#cookingWeekTab').getAttribute('aria-pressed'),'true');await f.locator('#cookingDayTab').click();
 await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();const accountKey=[...rows.keys()].find(k=>k.startsWith('workspace:'));assert.ok(rows.get(accountKey).value.diary.plans[0]);assert.notEqual(rows.get(accountKey).value.diary.plans[0].days[0][0].id,beforeSaved);await go(f,'reminders');await f.locator('#remEnabled').check();await f.locator('#remTime0').fill('09:15');await f.locator('#remTime3').fill('14:15');await f.locator('#remWeekly').check();await f.locator('#remWeeklyTime').fill('18:30');assert.equal(await f.locator('#remEmail').isChecked(),false);await f.locator('#remEmail').check();await f.locator('#remEmailZone').fill('Europe/Moscow');await f.locator('#remSave').click();await f.locator('#remStatus').filter({hasText:'Настройки сохранены в облаке.'}).waitFor();assert.equal(rows.get(accountKey).value.reminders.times[0],'09:15');assert.equal(rows.get(accountKey).value.reminders.weekly,true);const emailPrefs=rows.get('notifications:subscriptions:v1').value[accountKey.slice('workspace:'.length)];assert.equal(emailPrefs.enabled,true);assert.equal(emailPrefs.zone,'Europe/Moscow');assert.equal(emailPrefs.times[0],'09:15');assert.equal(emailPrefs.times[3],'14:15');assert.equal(await page.evaluate(()=>localStorage.getItem('slimsprint-reminders-v1')),null);await go(f,'home');assert.deepEqual(await f.locator('#homeMeals [data-slot]').evaluateAll(xs=>xs.map(x=>+x.dataset.slot)),[0,1,3,2]);
 // Full mobile panel matrix with saved data, filters and meal cards rather than an empty account.
 for(const [width,height] of [[320,480],[390,844],[844,390],[1280,844]]){await page.setViewportSize({width,height});for(const tab of ['home','menu','shopping','library','profile','diary','progress','reminders','tools']){await go(f,tab);const fits=()=>page.evaluate(()=>{const d=document.querySelector('iframe').contentDocument,w=d.defaultView;const nav=d.querySelector('.ss-nav'),compact=w.matchMedia('(max-width: 760px), (max-height: 520px) and (max-width: 1024px)').matches;w.scrollTo({top:d.documentElement.scrollHeight,behavior:'instant'});const panels=[...d.querySelectorAll('main>[data-panel]')].filter(x=>!x.hidden),last=panels.at(-1)?.getBoundingClientRect();return d.documentElement.scrollWidth<=w.innerWidth+1&&panels.every(x=>{const r=x.getBoundingClientRect();return r.left>=-1&&r.right<=w.innerWidth+1})&&(!compact||!last||last.bottom<=nav.getBoundingClientRect().top+1)});assert.ok(await fits(),'Panel overflow or hidden footer: '+tab+' at '+width+'x'+height);if(tab==='shopping'){await f.locator('#stockShoppingTab').click();assert.ok(await fits(),'Shopping list overflow at '+width);await f.locator('#stockCookingTab').click();assert.ok(await fits(),'Cooking list overflow at '+width)}}}
 await page.setViewportSize({width:390,height:844});await go(f,'home');
 // Temporary network failure: retry without the manual save button.
 let attempts=0;await page.route('**/api/workspace',async route=>{if(route.request().method()==='PUT'&&++attempts===1){await route.abort('failed');return;}await route.continue();});
 await setStart('2026-12-01');await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();assert.ok(attempts>=2);assert.equal(rows.get(accountKey).value.startDate,'2026-12-01');await page.unroute('**/api/workspace');
 // The server commits a write, but the client never receives the response. A retry must reconcile, not overwrite.
 const beforeLost=rows.get(accountKey).version;let dropped=false;await page.route('**/api/workspace',async route=>{if(route.request().method()==='PUT'&&!dropped){const response=await route.fetch();assert.ok(response.ok());dropped=true;await route.abort('failed');return;}await route.continue();});
 await setStart('2026-12-05');await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();assert.ok(dropped);assert.equal(rows.get(accountKey).version,beforeLost+1);assert.equal(rows.get(accountKey).value.startDate,'2026-12-05');await page.unroute('**/api/workspace');console.log('Lost save acknowledgement reconciled with exact cloud state.');
 // A second mutation while saving must be sent afterwards, not lost.
 let releaseWrite,writeReady;const writeGate=new Promise(r=>releaseWrite=r),firstWrite=new Promise(r=>writeReady=r);let held=false;await page.route('**/api/workspace',async route=>{if(route.request().method()==='PUT'&&!held){held=true;writeReady();await writeGate;}await route.continue();});
 await setStart('2026-12-02');await Promise.race([firstWrite,new Promise((_,reject)=>setTimeout(()=>reject(Error('Autosave did not start')),10000))]);await setStart('2026-12-03');releaseWrite();await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();assert.equal(rows.get(accountKey).value.startDate,'2026-12-03');await page.unroute('**/api/workspace');
 // Concurrent edit: a newer server revision must never be overwritten by the older tab.
 const external=structuredClone(rows.get(accountKey));external.value.startDate='2026-12-01';assert.equal(await repo.cas(accountKey,external.version,external.value),true);
 await setStart('2026-12-04');await f.locator('#syncStatus').filter({hasText:'Данные изменились на другом устройстве.'}).waitFor();assert.equal(rows.get(accountKey).value.startDate,'2026-12-01');assert.equal(await f.locator('#startDate').inputValue(),'2026-12-04');const recovery=page.waitForEvent('download');await f.getByRole('button',{name:'Скачать текущие данные (резервная копия)'}).click();const recovered=JSON.parse(require('node:fs').readFileSync(await (await recovery).path(),'utf8'));assert.equal(recovered.workspace.startDate,'2026-12-04');await f.locator('#syncPull').click();await f.locator('#startDate').waitFor({state:'attached'});await page.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.querySelector('#startDate')?.value==='2026-12-01');
 const temp=f.locator('#tabRecoveryList .crash-draft');await temp.waitFor();assert.equal(await temp.getByRole('button',{name:'Восстановить временную копию'}).isEnabled(),false);const tempDownload=page.waitForEvent('download');await temp.getByRole('button',{name:'Скачать временную копию'}).click();assert.equal(JSON.parse(fs.readFileSync(await (await tempDownload).path(),'utf8')).workspace.startDate,'2026-12-04');await temp.getByRole('button',{name:'Удалить временную копию'}).click();await temp.waitFor({state:'detached'});console.log('Conflict pull preserves the local snapshot without overwriting the cloud.');
 // Closing the cabinet flushes pending edits before the frame disappears.
 await go(f,'home');await setStart('2026-12-05');await page.locator('#closeWorkspace').click();await page.locator('iframe').waitFor({state:'detached'});assert.equal(rows.get(accountKey).value.startDate,'2026-12-05');assert.equal(await page.locator('#workspaceHealthAck').isChecked(),true);await open(page);await go(f,'home');await setStart('2026-12-01');await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();assert.ok(!JSON.stringify(rows.get(accountKey).value).includes('workspaceHealthAck'));assert.equal(await page.evaluate(()=>localStorage.getItem('workspaceHealthAck')),null);console.log('Autosave and recurring eligibility confirmation passed.');

 await go(f,'profile');
 const download=page.waitForEvent('download');
 await f.getByRole('button',{name:'Скачать профиль, меню и дневник'}).click();
 const exported=JSON.parse(require('node:fs').readFileSync(await (await download).path(),'utf8'));
 assert.equal(exported.workspace.profile.pa,'35');
 assert.equal(exported.workspace.diary.plans[0].m,4);
 assert.equal(exported.workspace.startDate,'2026-12-01');
 await page.locator('#closeWorkspace').click();await page.locator('iframe').waitFor({state:'detached'});
 const accountExport=await exportAccount(page,'saved');assert.equal(accountExport.workspace.startDate,'2026-12-01');assert.ok(accountExport.notificationPreferences);assert.equal(accountExport.workspace.profile.pa,'35');
 await open(page);

 await go(f,'home');
 const stored=[...rows.values()].find(x=>x.value.diary)?.value;assert.equal(stored.profile.pa,'35');assert.equal(stored.profile.pm,'4');assert.ok(stored.diary.restrictions.includes(170886));assert.equal(stored.diary.plans[0].m,4);assert.equal(stored.diary.plans[0].lunchStyle,'soup');assert.ok([170886,172217,328841,330137,173420,173430].every(id=>stored.diary.plans[0].blocked.includes(id)));assert.equal(stored.startDate,'2026-12-01');console.log('Workspace saved with profile, generated plan and date.');assert.equal(await page.evaluate(()=>localStorage.getItem('slimsprint-dev-diary-v1')),'ANONYMOUS-DIARY');
 // Opt-in crash recovery: simulate abrupt tab termination while the cloud is unavailable.
 const crash=await context.newPage();watch(crash);await crash.goto(origin+'/account/');await crash.locator('#signed').waitFor();const cf=await open(crash);
 await cf.locator('#syncControls > summary').click();await cf.locator('#crashRecovery').waitFor();assert.equal(await cf.locator('#crashRecovery').isChecked(),false);await cf.locator('#crashRecovery').check();
 await cf.locator('#crashRecoveryStatus').filter({hasText:'Защита включена'}).waitFor();
 await crash.route('**/api/workspace',route=>route.request().method()==='PUT'?route.abort('failed'):route.continue());
 await go(cf,'home');await cf.locator('.day-settings > summary').click();await cf.locator('#startDate').fill('2026-12-03');
 await cf.locator('#crashRecoveryStatus').filter({hasText:'Локальная копия сохранена.'}).waitFor();assert.equal(rows.get(accountKey).value.startDate,'2026-12-01');
 const encrypted=await crash.evaluate(()=>new Promise((resolve,reject)=>{const a=indexedDB.open('slimsprint-account-recovery-v1',1);a.onerror=()=>reject(a.error);a.onsuccess=()=>{const r=a.result.transaction('drafts').objectStore('drafts').getAll();r.onsuccess=()=>resolve(r.result.map(x=>({encrypted:x.data instanceof ArrayBuffer,extractable:x.key.extractable,plaintext:'workspace' in x})));r.onerror=()=>reject(r.error);};}));assert.deepEqual(encrypted,[{encrypted:true,extractable:false,plaintext:false}]);
 await crash.close({runBeforeUnload:false});
 const reopened=await context.newPage();watch(reopened);await reopened.goto(origin+'/account/');await reopened.locator('#signed').waitFor();const rf=await open(reopened);
 await rf.getByRole('button',{name:'Восстановить и сохранить'}).waitFor();assert.equal(await rf.locator('#startDate').inputValue(),'2026-12-01');await rf.getByRole('button',{name:'Восстановить и сохранить'}).click();await reopened.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.querySelector('#startDate')?.value==='2026-12-03');assert.equal(rows.get(accountKey).value.startDate,'2026-12-03');
 await go(rf,'home');if(!await rf.locator('.day-settings').evaluate(x=>x.open))await rf.locator('.day-settings > summary').click();await rf.locator('#startDate').fill('2026-12-01');await rf.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();
 // A second interrupted draft must not overwrite a newer revision.
 await reopened.route('**/api/workspace',route=>route.request().method()==='PUT'?route.abort('failed'):route.continue());await rf.locator('#startDate').fill('2026-12-04');await rf.locator('#crashRecoveryStatus').filter({hasText:'Локальная копия сохранена.'}).waitFor();await reopened.close({runBeforeUnload:false});
 const newer=structuredClone(rows.get(accountKey));assert.ok(await repo.cas(accountKey,newer.version,newer.value));
 const conflictTab=await context.newPage();watch(conflictTab);await conflictTab.goto(origin+'/account/');await conflictTab.locator('#signed').waitFor();const conflictFrame=await open(conflictTab);
 await conflictFrame.getByRole('button',{name:'Восстановить и сохранить'}).waitFor();assert.equal(await conflictFrame.getByRole('button',{name:'Восстановить и сохранить'}).isEnabled(),false);assert.equal(rows.get(accountKey).value.startDate,'2026-12-01');const savedDraft=conflictTab.waitForEvent('download');await conflictFrame.getByRole('button',{name:'Скачать копию',exact:true}).click();assert.equal(JSON.parse(fs.readFileSync(await (await savedDraft).path(),'utf8')).workspace.startDate,'2026-12-04');await conflictTab.close({runBeforeUnload:false});console.log('Encrypted crash draft restored; newer cloud revision was not overwritten.');
 await page.reload();await page.locator('#signed').waitFor();const again=await open(page);assert.equal(await again.locator('#pa').inputValue(),'35');assert.equal(await again.locator('#startDate').inputValue(),'2026-12-01');await go(again,'reminders');assert.equal(await again.locator('#remTime0').inputValue(),'09:15');assert.equal(await again.locator('#remWeekly').isChecked(),true);assert.equal(await again.locator('#remWeeklyTime').inputValue(),'18:30');assert.equal(await again.locator('#remEmail').isChecked(),true);assert.equal(await again.locator('#remEmailZone').inputValue(),'Europe/Moscow');
 // Turn off device persistence: forced invalidation must still preserve a volatile, account-scoped copy.
 if(!await again.locator('#syncControls').evaluate(x=>x.open))await again.locator('#syncControls > summary').click();await again.locator('#crashRecoveryStatus').filter({hasText:'Защита включена'}).waitFor();await again.locator('#crashRecovery').uncheck();await again.locator('#crashRecoveryStatus').filter({hasText:'Локальные копии удалены'}).waitFor();
 // Deliberately hold an authenticated A pull response across a switch to B in another tab.
 let release,responseReady,releasePromise=new Promise(r=>release=r),readyPromise=new Promise(r=>responseReady=r);
 await page.route('**/api/workspace',async route=>{if(route.request().method()==='PUT'){await route.abort('failed');return;}if(route.request().method()!=='GET'){await route.continue();return;}const response=await route.fetch();responseReady();await releasePromise;try{await route.fulfill({response})}catch{/* frame was removed */}});
 await go(again,'home');if(!await again.locator('.day-settings').evaluate(x=>x.open))await again.locator('.day-settings > summary').click();await again.locator('#startDate').fill('2026-12-04');await go(again,'shopping');if(!await again.locator('#syncControls').evaluate(x=>x.open))await again.locator('#syncControls > summary').click();await again.locator('#syncPull').click();await Promise.race([readyPromise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Workspace pull did not start')),10000))]);
 const second=await context.newPage();watch(second);await second.goto(origin+'/account/');await second.locator('#signed').waitFor();await second.locator('#logout').click();await second.locator('#loginForm').waitFor();await createAccount(second,'b@example.test');await login(second,'b@example.test');const b=await open(second);await b.locator('#syncControls > summary').click();await b.locator('#crashRecoveryStatus').filter({hasText:'Локальная защита выключена.'}).waitFor();assert.equal(await b.locator('#crashRecoveryList .crash-draft').count(),0);assert.equal(await b.locator('#pa').inputValue(),'');assert.notEqual(await b.locator('#startDate').inputValue(),'2000-01-01');await go(b,'reminders');assert.equal(await b.locator('#remEnabled').isChecked(),false);assert.equal(await b.locator('#remTime0').inputValue(),'08:00');assert.equal(await b.locator('#remEmail').isChecked(),false);
 await page.locator('iframe').waitFor({state:'detached'});await page.locator('#status').filter({hasText:'Несохранённая копия доступна в этой вкладке'}).waitFor();release();await page.unroute('**/api/workspace');assert.equal(await page.locator('iframe').count(),0);
 const aId=[...rows.keys()].find(k=>k.startsWith('workspace:')).slice('workspace:'.length);const stale=await second.evaluate(async ({aId,stored})=>(await fetch('/api/workspace',{method:'PUT',credentials:'include',headers:{'X-SS-Request':'1','X-SS-Account':aId,'Content-Type':'application/json'},body:JSON.stringify({account:aId,revision:1,workspace:stored})})).status,{aId,stored});assert.equal(stale,409);console.log('Delayed A response and stale write rejected after account switch.');
 assert.equal([...rows.values()].filter(x=>x.value.diary).length,1);assert.equal(await second.evaluate(()=>localStorage.getItem('slimsprint-profile-v1')),'ANONYMOUS-PROFILE');await second.locator('#closeWorkspace').click();await second.locator('#logout').click();await second.locator('#loginForm').waitFor();assert.equal(await second.locator('iframe').count(),0);await login(second,'a@example.test');const restored=await open(second);assert.equal(await restored.locator('#pa').inputValue(),'35');await go(restored,'reminders');await restored.locator('#remEmail').uncheck();await restored.locator('#remSave').click();await restored.locator('#remStatus').filter({hasText:'Настройки сохранены в облаке.'}).waitFor();assert.equal(rows.get('notifications:subscriptions:v1').value[aId].enabled,false);
 await second.goto(origin+'/dev/menu/?account=1');await second.getByText('Войдите в личный кабинет, чтобы открыть персональное меню.').waitFor();assert.equal(await second.locator('#profileForm').count(),0);
 // Same browser tab, different authenticated identity: do not expose A's temporary snapshot to B.
 await login(page,'b@example.test');const switched=await open(page);assert.equal(await switched.locator('#tabRecoveryList .crash-draft').count(),0);assert.equal(await switched.locator('#pa').inputValue(),'');await page.locator('#closeWorkspace').click();await page.locator('#logout').click();await page.locator('#loginForm').waitFor();await login(page,'a@example.test');const recoveredTab=await open(page);const draft=recoveredTab.locator('#tabRecoveryList .crash-draft');await draft.waitFor();assert.equal(await recoveredTab.locator('#startDate').inputValue(),'2026-12-01');assert.equal(await draft.getByRole('button',{name:'Восстановить временную копию'}).isEnabled(),true);await draft.getByRole('button',{name:'Восстановить временную копию'}).click();await page.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.querySelector('#startDate')?.value==='2026-12-04');assert.equal(rows.get(accountKey).value.startDate,'2026-12-04');assert.equal(await recoveredTab.locator('#tabRecoveryList .crash-draft').count(),0);console.log('Forced account invalidation preserves volatile data only for its authenticated owner.');
 // Session-expiry response to an in-flight save also keeps the unsaved copy, without enabling disk recovery.
 await page.route('**/api/workspace',route=>route.request().method()==='PUT'?route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'auth'})}):route.continue());await go(recoveredTab,'home');if(!await recoveredTab.locator('.day-settings').evaluate(x=>x.open))await recoveredTab.locator('.day-settings > summary').click();await recoveredTab.locator('#startDate').fill('2026-12-06');await page.locator('iframe').waitFor({state:'detached'});await page.locator('#status').filter({hasText:'Несохранённая копия доступна в этой вкладке'}).waitFor();assert.equal(rows.get(accountKey).value.startDate,'2026-12-04');await page.unroute('**/api/workspace');await login(page,'a@example.test');const expired=await open(page);await expired.locator('#tabRecoveryList .crash-draft').waitFor();await expired.getByRole('button',{name:'Восстановить временную копию'}).click();await page.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.querySelector('#startDate')?.value==='2026-12-06');assert.equal(rows.get(accountKey).value.startDate,'2026-12-06');console.log('401 during save preserves a recoverable snapshot.');
 handler=createHandler({repo,mailer:{send:async m=>{if(!m.skip)mail.push(m)}},validDiary:validState,secret:'browser-only-test-key-not-deployed-123',origin,demo:false});const locked=await browser.newContext();try{const p=await locked.newPage();watch(p);await p.goto(origin+'/account/');await p.locator('#loginForm').waitFor();await login(p,'a@example.test');await p.locator('#paymentHealthWarning').waitFor();assert.equal(await p.locator('#paymentHealthAck').isChecked(),false);assert.equal(await p.locator('#pay').isEnabled(),false);await p.locator('#paymentHealthAck').check();assert.equal(await p.locator('#pay').isEnabled(),false);assert.equal(await p.locator('#openWorkspace').isVisible(),false);const limited=await exportAccount(p,'not_available');assert.equal(limited.workspace,null);assert.equal('notificationPreferences' in limited,false);}finally{await locked.close();}
 // Test-only payment UI; all API and hosted-payment requests are intercepted.
 const paymentContext=await browser.newContext();try{
  const p=await paymentContext.newPage();watch(p);
  const a={id:'synthetic-payment-account',email:'synthetic-payment@example.test',name:'',workspaceAllowed:true,demo:true,accessUntil:null,
   testPayment:{available:true,status:'none',amount:79900,warningVersion:'payment-warning-v1'}};
  let checkouts=0,hosted=0,validUrl=false;
  await p.route('**/api/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({account:a})}));
  await p.route('**/api/payment/checkout',route=>{
   checkouts++;assert.equal(route.request().method(),'POST');assert.equal(route.request().headers()['x-ss-account'],a.id);
   assert.deepEqual(route.request().postDataJSON(),{warningVersion:'payment-warning-v1',acknowledged:true});
   const url=validUrl?'https://auth.robokassa.ru/Merchant/Index.aspx?InvId=123456&OutSum=799.00&IsTest=1':'https://auth.robokassa.ru/Merchant/Index.aspx?InvId=123456&OutSum=799.00&IsTest=0';
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({account:a.id,invoice:'123456',test:true,url})});
  });
  await p.route('https://auth.robokassa.ru/**',route=>{hosted++;assert.equal(new URL(route.request().url()).searchParams.get('IsTest'),'1');return route.fulfill({status:200,contentType:'text/html',body:'<title>Isolated hosted test</title><p>Mock only</p>'});});
  await p.goto(origin+'/account/?InvId=123456&OutSum=799.00&SignatureValue=pretend-success');
  await p.locator('#testPaymentPanel').waitFor();
  assert.equal(new URL(p.url()).search,'');assert.equal(await p.locator('#testPaymentStart').isEnabled(),false);
  assert.match(await p.locator('#testPaymentStatus').textContent(),/Можно проверить/);
  await p.locator('#testPaymentAck').check();await p.locator('#testPaymentStart').click();
  await p.locator('#status').filter({hasText:'Тестовая оплата временно недоступна'}).waitFor();
  assert.equal(checkouts,1);assert.equal(hosted,0);assert.equal(new URL(p.url()).origin,origin);
  validUrl=true;
  await p.locator('#testPaymentStart').click();await p.waitForURL('https://auth.robokassa.ru/**');
  assert.equal(checkouts,2);assert.equal(hosted,1);
  a.testPayment={...a.testPayment,status:'pending',invoice:'123456'};
  await p.goto(origin+'/account/?InvId=123456&OutSum=799.00&SignatureValue=forged');
  await p.locator('#testPaymentPanel').waitFor();
  assert.match(await p.locator('#testPaymentStatus').textContent(),/Ожидается подтверждение/);
  a.testPayment={...a.testPayment,status:'paid',testAccessUntil:Date.now()+86400000};
  await p.locator('#testPaymentRefresh').click();await p.locator('#testPaymentStatus').filter({hasText:'Тестовый платёж подтверждён сервером'}).waitFor();
  assert.equal(await p.locator('#testPaymentStart').isEnabled(),false);
  console.log('Robokassa isolated checkout UI passed: test-only URL, acknowledgement, server-confirmed status; no real charge.');
 }finally{await paymentContext.close();}
 assert.deepEqual(errors,[]);console.log('Account browser regression passed (mobile Chromium; isolated mock mail and YDB).');
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

