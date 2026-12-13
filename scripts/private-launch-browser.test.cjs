'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const candidate=path.resolve(process.argv[2]),ROOT=path.join(candidate,'docs'),ORIGIN='https://slimsprint.ru',API='https://api.slimsprint.ru';
const photoSource=path.resolve(process.argv[3],'docs/dev/menu');
const account={id:'synthetic-owner',email:'synthetic@example.test',name:'',workspaceAllowed:true,demo:false,accessUntil:Date.now()+86400000};
const saved={profile:{ps:'m',pa:'40',ph:'175',pw:'80',pac:'1.375',pg:'maintain',pm:'3',k:2200},startDate:new Date().toISOString().slice(0,10),diary:{version:2,plans:{},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[],restrictions:[]}};
const cache=new Map();
function source(name){if(!/^(?:index\.part-[12]\.html|recipe-images\.json|account-workspace\.css|account-workspace\.js|recipe-instructions\.js|reminders-core\.js|smart-cooking-sync\.js|smart-cooking\.js|images\/recipe-[1-9][0-9]{0,6}\.webp)$/.test(name))throw Error('Unexpected asset');if(!cache.has(name)){const dir=name.startsWith('images/')?photoSource:path.join(candidate,'workspace');cache.set(name,fs.readFileSync(path.join(dir,name)));}return cache.get(name);}
const {validWorkspace}=require(path.join(candidate,'backend/account/auth/core.js'));
const validate=require(path.join(candidate,'backend/smart-cooking/core.js')).createCatalogValidator(require(path.join(candidate,'backend/account/auth/catalog.json')));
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
   if(method==='PUT'){const b=req.postDataJSON();if(b.account!==current.id||b.revision!==rev)return respond(409,{error:'conflict'});assert.ok(validWorkspace(b.workspace,validate),'Candidate server rejects saved workspace');stored=b.workspace;rev++;return respond(200,{account:current.id,revision:rev});}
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
   await f.page.goto(ORIGIN+'/account/');let frame=await ready(f.page);
   assert.ok(f.calls.some(c=>c.file==='index.part-1.html'));
   assert.ok(f.calls.some(c=>c.file==='index.part-2.html'));
   assert.ok(!f.calls.some(c=>c.file==='index.html'));
   await frame.locator('[data-tab=library]').click();
   assert.equal((await frame.locator('#libraryTotal').textContent()).trim(),'1500');
   assert.match(await frame.locator('#libraryResults').textContent(),/^Найдено: 1500$/);
   const card=frame.locator('.library-card[data-recipe-id="1506"]');await card.waitFor();await card.locator('summary').first().click();
   const savedResponse=f.page.waitForResponse(r=>{const req=r.request();return new URL(r.url()).pathname==='/workspace'&&req.method()==='PUT'&&req.postDataJSON()?.workspace?.diary?.favorites?.includes(1506);},{timeout:20000});
   await card.getByRole('button',{name:'В избранное',exact:true}).click();
   await card.getByRole('button',{name:'Убрать из избранного',exact:true}).waitFor();
   assert.equal((await savedResponse).status(),200,'Server did not confirm favorite save');
   assert.ok(f.stored()?.diary?.favorites?.includes(1506),'New ID not saved by candidate server');
   await f.page.reload();frame=await ready(f.page);
   await frame.locator('[data-tab=library]').click();
   const filters=frame.locator('#libraryAdvancedFilters');
   if(!(await filters.evaluate(el=>el.open)))await filters.locator('summary').click();
   assert.ok(await frame.locator('#libraryFavorites').isVisible(),'Mobile library filters did not open');
   await frame.locator('#libraryFavorites').check();
   const favorite=frame.locator('.library-card[data-recipe-id="1506"]');await favorite.waitFor();
   assert.equal(f.errors.length,0);
   console.log('Protected 1500-recipe workspace opens; new favorite saves and survives reload.');
  }finally{await f.context.close();}
  f=await fixture(browser,{allowed:false});
  try{await f.page.goto(ORIGIN+'/account/');await f.page.locator('#signed').waitFor();assert.equal(await f.page.locator('#lockedAccess').isVisible(),true);assert.equal(f.calls.filter(c=>c.path==='/content').length,0);console.log('Unpaid user cannot open private chunks.');}
  finally{await f.context.close();}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
