'use strict';
const assert=require('node:assert/strict');const http=require('node:http');const fs=require('node:fs');const path=require('node:path');const {chromium}=require('playwright');const {createHandler}=require('../backend/account/auth/core');const {validState}=require('../backend/smart-cooking/core');
(async()=>{
 const rows=new Map(),mail=[];const repo={async get(k){return structuredClone(rows.get(k)||null)},async cas(k,v,value){if((rows.get(k)?.version||0)!==v)return false;rows.set(k,{version:v+1,value:structuredClone(value)});return true;}};let handler,origin,browser;
 const server=http.createServer(async(req,res)=>{const u=new URL(req.url,origin),p=u.pathname;if(p.startsWith('/api/')){let body='';for await(const chunk of req)body+=chunk;const result=await handler({httpMethod:req.method,path:p.slice(4),headers:req.headers,body,requestContext:{identity:{sourceIp:'127.0.0.1'}}});res.writeHead(result.statusCode,result.headers);res.end(result.body);return;}
  if(p==='/account/config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end("window.SLIMSPRINT_ACCOUNT_API='/api';");return;}
  const root=path.resolve(__dirname,'../docs'),file=path.join(root,p.endsWith('/')?p+'index.html':p);if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{const data=fs.readFileSync(file),type={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.avif':'image/avif','.svg':'image/svg+xml','.webp':'image/webp'}[path.extname(file)]||'application/octet-stream';res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data);}catch{res.writeHead(404);res.end();}});
 try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://localhost:${server.address().port}`;handler=createHandler({repo,mailer:{send:async m=>{if(!m.skip)mail.push(m)}},validDiary:validState,secret:'browser-only-test-key-not-deployed-123',origin,demo:true});
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});const context=await browser.newContext({viewport:{width:390,height:844}});const page=await context.newPage();const errors=[];const watch=p=>{p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());};watch(page);
 const pw='unique test pass phrase';const login=async(p,email)=>{await p.locator('#loginForm input[name=email]').fill(email);await p.locator('#loginForm input[name=password]').fill(pw);await p.locator('#loginForm button').click();await p.locator('#signed').waitFor();};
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
 async function createAccount(p,email){await p.goto(origin+'/account/');await p.locator('#registerTab').click();await p.locator('#registerForm input').fill(email);await p.locator('#registerForm button').click();await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('отправили письмо'));const m=mail.findLast(x=>x.email===email&&x.kind==='verify');assert.ok(m);await scanLink(m);await p.goto(m.link);await p.locator('#linkForm').waitFor();assert.equal(new URL(p.url()).hash,'');await p.locator('#linkForm input[name=password]').fill(pw);await p.locator('#linkForm input[name=repeat]').fill(pw);await p.locator('#linkForm button').click();await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Пароль сохранён'));}
 // Link scanners may execute JS; neither registration nor reset may mutate account state before submit.
 const resetContext=await browser.newContext();try{
  const resetPage=await resetContext.newPage();watch(resetPage);const email='reset-scanner@example.test';
  await createAccount(resetPage,email);await resetPage.locator('#forgotTab').click();await resetPage.locator('#forgotForm input').fill(email);await resetPage.locator('#forgotForm button').click();await resetPage.waitForFunction(()=>document.querySelector('#status').textContent.includes('отправили письмо'));
  const message=mail.findLast(x=>x.email===email&&x.kind==='reset');assert.ok(message);await scanLink(message);
  await resetPage.goto(message.link);await resetPage.locator('#linkForm').waitFor();const newPassword='new browser scanner password';await resetPage.locator('#linkForm input[name=password]').fill(newPassword);await resetPage.locator('#linkForm input[name=repeat]').fill(newPassword);await resetPage.locator('#linkForm button').click();await resetPage.waitForFunction(()=>document.querySelector('#status').textContent.includes('Пароль сохранён'));
  await resetPage.locator('#loginForm input[name=email]').fill(email);await resetPage.locator('#loginForm input[name=password]').fill(newPassword);await resetPage.locator('#loginForm button').click();await resetPage.locator('#signed').waitFor();console.log('Email scanner regression passed: repeated HEAD/GET and JS page visits did not consume verification/reset links.');
 }finally{await resetContext.close();}
 // Anonymous demo data exists in the same browser origin but is never imported.
 await page.goto(origin+'/account/');await page.evaluate(()=>{localStorage.setItem('slimsprint-dev-diary-v1','ANONYMOUS-DIARY');localStorage.setItem('slimsprint-profile-v1','ANONYMOUS-PROFILE');localStorage.setItem('slimsprint-start-v1','2000-01-01');});
 await createAccount(page,'a@example.test');await login(page,'a@example.test');const firstCookie=(await context.cookies()).find(c=>c.name==='__Host-ss_session');assert.ok(firstCookie.httpOnly&&firstCookie.secure);console.log('Email registration and HttpOnly session verified.');assert.equal(await page.evaluate(()=>document.cookie.includes('__Host-ss_session')),false);
 await page.locator('#profileForm input[name=name]').fill('Алиса');await page.locator('#profileForm button').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Профиль сохранён'));
 async function open(p){await p.locator('#openWorkspace').click();const f=p.frameLocator('iframe');await f.locator('#profileForm').waitFor({state:'attached'});await p.waitForFunction(()=>!!document.querySelector('iframe')?.contentDocument?.querySelector('#startDate')?.value);return f;}
 const f=await open(page);assert.equal(await f.locator('#pa').inputValue(),'');assert.notEqual(await f.locator('#startDate').inputValue(),'2000-01-01');
 await f.locator('[data-tab=profile]').click();await f.locator('#ps').selectOption('m');await f.locator('#pa').fill('35');await f.locator('#ph').fill('180');await f.locator('#pw').fill('80');await f.locator('#pm').selectOption('4');await f.locator('#profileForm button').click();await f.locator('#generate').click();await f.locator('#days section').first().waitFor();assert.equal(await f.locator('#days section').count(),7);await f.locator('[data-tab=home]').click();await f.locator('#startDate').fill('2026-12-01');await f.locator('[data-tab=shopping]').click();await f.locator('#syncPush').click();await f.locator('#syncStatus').filter({hasText:'Облачные данные сохранены.'}).waitFor();
 const stored=[...rows.values()].find(x=>x.value.diary)?.value;assert.equal(stored.profile.pa,'35');assert.equal(stored.diary.plans[0].m,4);assert.equal(stored.startDate,'2026-12-01');console.log('Workspace saved with profile, generated plan and date.');assert.equal(await page.evaluate(()=>localStorage.getItem('slimsprint-dev-diary-v1')),'ANONYMOUS-DIARY');
 await page.reload();await page.locator('#signed').waitFor();const again=await open(page);assert.equal(await again.locator('#pa').inputValue(),'35');assert.equal(await again.locator('#startDate').inputValue(),'2026-12-01');
 // Deliberately hold an authenticated A pull response across a switch to B in another tab.
 let release,responseReady,releasePromise=new Promise(r=>release=r),readyPromise=new Promise(r=>responseReady=r);
 await page.route('**/api/workspace',async route=>{if(route.request().method()!=='GET'){await route.continue();return;}const response=await route.fetch();responseReady();await releasePromise;try{await route.fulfill({response})}catch{/* frame was removed */}});
 await again.locator('[data-tab=shopping]').click();await again.locator('#syncPull').click();await Promise.race([readyPromise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Workspace pull did not start')),10000))]);
 const second=await context.newPage();watch(second);await second.goto(origin+'/account/');await second.locator('#signed').waitFor();await second.locator('#logout').click();await second.locator('#loginForm').waitFor();await createAccount(second,'b@example.test');await login(second,'b@example.test');const b=await open(second);assert.equal(await b.locator('#pa').inputValue(),'');assert.notEqual(await b.locator('#startDate').inputValue(),'2000-01-01');
 await page.locator('iframe').waitFor({state:'detached'});release();await page.unroute('**/api/workspace');assert.equal(await page.locator('iframe').count(),0);
 const aId=[...rows.keys()].find(k=>k.startsWith('workspace:')).slice('workspace:'.length);const stale=await second.evaluate(async ({aId,stored})=>(await fetch('/api/workspace',{method:'PUT',credentials:'include',headers:{'X-SS-Request':'1','X-SS-Account':aId,'Content-Type':'application/json'},body:JSON.stringify({account:aId,revision:1,workspace:stored})})).status,{aId,stored});assert.equal(stale,409);console.log('Delayed A response and stale write rejected after account switch.');
 assert.equal([...rows.values()].filter(x=>x.value.diary).length,1);assert.equal(await second.evaluate(()=>localStorage.getItem('slimsprint-profile-v1')),'ANONYMOUS-PROFILE');await second.locator('#logout').click();await second.locator('#loginForm').waitFor();assert.equal(await second.locator('iframe').count(),0);await login(second,'a@example.test');const restored=await open(second);assert.equal(await restored.locator('#pa').inputValue(),'35');
 await second.goto(origin+'/dev/menu/?account=1');await second.getByText('Войдите в личный кабинет, чтобы открыть персональное меню.').waitFor();assert.equal(await second.locator('#profileForm').count(),0);
 assert.deepEqual(errors,[]);console.log('Account browser regression passed (mobile Chromium; isolated mock mail and YDB).');
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
