'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const ROOT=path.resolve(__dirname,'../docs'),ORIGIN='https://slimsprint.ru',API='https://api.slimsprint.ru';
const RELEASE='e8a7a7dbcb4c445205f0025e31bdbced032ed4fe';
const account={id:'synthetic-owner',email:'synthetic@example.test',name:'',workspaceAllowed:true,demo:false,accessUntil:Date.now()+86400000};
const saved={profile:{ps:'m',pa:'40',ph:'175',pw:'80',pac:'1.375',pg:'maintain',pm:'3',k:2200},startDate:new Date().toISOString().slice(0,10),diary:{version:2,plans:{},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[],restrictions:[]}};
const cache=new Map();
function source(name){if(!/^(?:index\.html|recipe-images\.json|account-workspace\.css|account-workspace\.js|recipe-instructions\.js|reminders-core\.js|smart-cooking-sync\.js|smart-cooking\.js|images\/recipe-[1-9][0-9]{0,6}\.webp)$/.test(name))throw Error('Unexpected asset');if(!cache.has(name))cache.set(name,execFileSync('git',['show',RELEASE+':docs/dev/menu/'+name],{maxBuffer:4*1024*1024}));return cache.get(name);}
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Headers':'Content-Type, X-SS-Request, X-SS-Account','Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS','Cache-Control':'no-store'};
async function fixture(browser,{allowed=true,signed=true,workspace=saved}={}){
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 let current={...account,workspaceAllowed:allowed},logged=signed,rev=workspace?1:0,stored=workspace;const calls=[],pages=[],errors=[];
 await context.route(ORIGIN+'/**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname;
  if(!p.startsWith('/account/'))return route.fulfill({status:404,body:'not found'});
  const file=path.join(ROOT,p);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'not found'});
  return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
 });
 await context.route(API+'/**',async route=>{
  const req=route.request(),u=new URL(req.url()),method=req.method(),headers=req.headers();
  const respond=(status,data)=>route.fulfill({status,headers:{...cors,'Content-Type':'application/json'},body:JSON.stringify(data)});
  if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
  calls.push({path:u.pathname,file:u.searchParams.get('file'),method,account:headers['x-ss-account']});
  if(headers['x-ss-request']!=='1')return respond(403,{error:'csrf'});
  if(u.pathname==='/login'&&method==='POST'){logged=true;return respond(200,{account:current});}
  if(!logged)return respond(401,{error:'auth'});
  if(u.pathname==='/session')return respond(200,{account:current});
  if(headers['x-ss-account']!==current.id)return respond(409,{error:'account_changed'});
  if(u.pathname==='/logout'){logged=false;return respond(200,{ok:true});}
  if(u.pathname==='/workspace'){
   if(!current.workspaceAllowed)return respond(403,{error:'access'});
   if(method==='PUT'){const b=req.postDataJSON();if(b.account!==current.id||b.revision!==rev)return respond(409,{error:'conflict'});stored=b.workspace;rev++;return respond(200,{account:current.id,revision:rev});}
   return respond(200,{account:current.id,revision:rev,workspace:stored});
  }
  if(u.pathname==='/content'){
   if(!current.workspaceAllowed)return respond(403,{error:'access'});
   return route.fulfill({status:200,headers:{...cors,'Content-Type':'application/octet-stream','Cache-Control':'private, no-store'},body:source(u.searchParams.get('file'))});
  }
  return respond(404,{error:'route'});
 });
 const page=await context.newPage();page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror:',e.message);});page.on('console',m=>{if(m.type()==='error')console.log('browser:',m.text().slice(0,300));});
 return {context,page,calls,errors,allow:v=>{current={...current,workspaceAllowed:v};},stored:()=>stored};
}
async function ready(page){
 await page.locator('#workspacePanel').waitFor({state:'visible',timeout:45000});
 await page.waitForFunction(()=>{const f=document.querySelector('#frameHost iframe');return f&&f.contentDocument?.documentElement.dataset.workspaceReady==='true'&&document.querySelector('#frameHost').getAttribute('aria-busy')==='false';},{},{timeout:65000});
 return page.frameLocator('#frameHost iframe');
}
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  let f=await fixture(browser);
  try{
   await f.page.goto(ORIGIN+'/account/');
   const frame=await ready(f.page);
   assert.equal(await f.page.locator('#openWorkspace').isVisible(),false);
   assert.equal(await frame.locator('.ss-nav').isVisible(),true);
   assert.ok(f.calls.some(c=>c.path==='/workspace'));
   assert.ok(f.calls.some(c=>c.path==='/content'&&c.file==='index.html'));
   assert.ok(f.calls.filter(c=>c.path==='/content').every(c=>c.account===account.id));
   assert.equal(await frame.getByRole('button',{name:'Скачать профиль, меню и дневник',exact:true}).count(),0);
   await frame.locator('[data-tab=menu]').click();
   await frame.locator('#menuSettings').evaluate(el=>el.open=true);
   await frame.locator('#maxCook').selectOption('999');
   const dairy=frame.getByRole('checkbox',{name:'Творог и йогурт',exact:true});
   const duck=frame.getByRole('checkbox',{name:'Утка',exact:true});
   const pork=frame.getByRole('checkbox',{name:'Свинина',exact:true});
   assert.equal(await dairy.isVisible(),true);assert.equal(await duck.count(),0);
   await dairy.check();
   await frame.locator('#excludeGroups label').filter({hasText:'Молочные продукты'}).locator('input').check();
   assert.equal(await dairy.count(),0);
   assert.equal(await frame.locator('#pref').inputValue(),'');
   await frame.locator('#prefManual').fill('творог');
   await frame.locator('#prefAdd').click();
   assert.equal(await frame.locator('#pref').inputValue(),'');
   await frame.locator('#prefIngredientDetails').evaluate(el=>el.open=true);
   await frame.locator('#prefSearch').fill('творог');
   assert.equal(await frame.locator('#prefFoods label:visible').count(),0);
   await frame.locator('#prefSearch').fill('');
   assert.ok(await frame.locator('#prefFoods label:visible').count()>0);
   await frame.locator('#maxCook').selectOption('30');assert.equal(await pork.count(),0);
   await frame.locator('#maxCook').selectOption('999');assert.equal(await pork.isVisible(),true);
   await frame.locator('#excludeGroups label').filter({hasText:'Молочные продукты'}).locator('input').uncheck();
   assert.equal(await dairy.isVisible(),true);assert.equal(await dairy.isChecked(),false);
   console.log('Unavailable preferences hidden and excluded selections cleared.');
   const measures=await frame.locator('html').evaluate(()=>{const f=window.SlimSprintRecipes.ingredientMeasure;return [f(171320,0.3333333333),f(170931,0.5),f(171329,1.15),f(170923,2.1),f(170922,0.9),f(171077,0.4),f(171077,120),f(171320,0.1333333333)]});
   assert.deepEqual(measures,['щепотка (≈ 0,33 г)','≈ ¼ ч. л. (0,5 г)','≈ ½ ч. л. (1,15 г)','≈ 1 ч. л. (2,1 г)','≈ ½ ч. л. (0,9 г)','0,4 г','120 г','щепотка (≈ 0,13 г)']);
   await frame.locator('[data-tab=library]').click();
   await frame.locator('.library-card').first().waitFor();
   const photo=frame.locator('.library-photo').first();await photo.scrollIntoViewIfNeeded();
   await f.page.waitForFunction(()=>{const img=document.querySelector('iframe').contentDocument.querySelector('.library-photo');return img?.src.startsWith('blob:')&&img.complete&&img.naturalWidth>0;},{},{timeout:30000});
   assert.ok(f.calls.some(c=>c.path==='/content'&&c.file?.startsWith('images/')));
   assert.ok(f.calls.filter(c=>c.file?.startsWith('images/')).length<100);
   await frame.locator('#librarySearch').fill('Овсяные батончики с яблоком и арахисовой пастой');
   const spiceCard=frame.locator('.library-card[data-recipe-id="1043"]');await spiceCard.waitFor();await spiceCard.locator('summary').first().click();await spiceCard.locator('select').selectOption('1');
   assert.match(await spiceCard.locator('.library-ingredients').textContent(),/корица.*щепотка/i);
   assert.match(await spiceCard.locator('.recipe-step-text').first().textContent(),/корица.*щепотка/i);
   await spiceCard.locator('select').selectOption('3');
   assert.match(await spiceCard.locator('.library-ingredients').textContent(),/корица.*ч\. л\./i);
   console.log('Spice measures are consistent in library, scaled ingredient lists and cooking instructions.');
   assert.equal(f.errors.length,0);
   await f.page.reload();await ready(f.page);
   f.allow(false);await f.page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await f.page.locator('#workspacePanel').waitFor({state:'hidden',timeout:20000});assert.equal(await f.page.locator('#lockedAccess').isVisible(),true);
   f.allow(true);await f.page.evaluate(()=>window.dispatchEvent(new Event('online')));await ready(f.page);
   console.log('Returning paid user auto-opens, photos are protected and lazy; access loss closes frame and reactivation opens automatically.');
  }finally{await f.context.close();}
  f=await fixture(browser,{allowed:true,workspace:null});
  try{
   await f.page.goto(ORIGIN+'/account/');
   const frame=await ready(f.page);
   assert.equal(await f.page.locator('#openWorkspace').isVisible(),false);
   assert.equal(await f.page.locator('#workspaceHealthWarning').isVisible(),false);
   assert.equal(await frame.locator('#profileForm').isVisible(),true);
   assert.equal(await frame.locator('#ssInitialHealthAck').isVisible(),true);
   await frame.locator('#ps').selectOption('m');await frame.locator('#pa').fill('40');await frame.locator('#ph').fill('175');await frame.locator('#pw').fill('80');
   await frame.locator('#profileForm button').click();
   assert.equal(f.calls.filter(c=>c.method==='PUT'&&c.path==='/workspace').length,0);
   await frame.locator('#ssInitialHealthAck').check();await frame.locator('#profileForm button').click();
   await f.page.waitForFunction(()=>document.querySelector('iframe').contentDocument.querySelector('#profileResult').textContent.includes('Профиль сохранён в облаке'),{},{timeout:20000});
   assert.ok(f.stored()?.profile);
   assert.ok(!JSON.stringify(f.stored()).includes('ssInitialHealthAck'));
   await f.page.reload();const returning=await ready(f.page);assert.equal(await returning.locator('#ssInitialHealthAck').count(),0);
   assert.equal(f.errors.length,0);
   console.log('New paid user auto-opens actual profile; safety review blocks calculation only until acknowledged, saved profile opens without repeat.');
  }finally{await f.context.close();}
  f=await fixture(browser,{allowed:false});
  try{
   await f.page.goto(ORIGIN+'/account/');await f.page.locator('#signed').waitFor();
   assert.equal(await f.page.locator('#lockedAccess').isVisible(),true);
   assert.equal(await f.page.locator('#pay').isEnabled(),false);
   assert.equal(await f.page.locator('iframe').count(),0);
   assert.equal(f.calls.filter(c=>c.path==='/workspace'||c.path==='/content').length,0);
   await f.page.goto(ORIGIN+'/account/workspace/?account=1');await f.page.getByText('Не удалось открыть кабинет.',{exact:false}).waitFor();assert.equal(f.calls.filter(c=>c.path==='/content').length,0);
   console.log('Unpaid account and direct shell navigation do not load protected assets.');
  }finally{await f.context.close();}
  f=await fixture(browser,{signed:false});
  try{
   await f.page.goto(ORIGIN+'/account/');await f.page.locator('#loginForm').waitFor();
   await f.page.locator('#loginForm input[name=email]').fill(account.email);
   await f.page.locator('#loginForm input[name=password]').fill('v7m2k9');
   await f.page.locator('#loginForm button[type=submit]').click();await ready(f.page);
   await f.page.locator('#closeWorkspace').click();assert.equal(await f.page.locator('#downloadAccountData').count(),1);await f.page.locator('#logout').click();
   await f.page.locator('#loginForm').waitFor();assert.equal(await f.page.locator('iframe').count(),0);
   console.log('Manual login auto-opens full workspace, logout removes it.');
  }finally{await f.context.close();}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
