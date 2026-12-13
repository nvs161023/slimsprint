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
const crypto=require('node:crypto');
const authDir=path.join(candidate,'backend/account/auth');
const {LEGACY_RELEASE,CURRENT_RELEASE}=require(path.join(authDir,'catalog-releases.js'));
const {createHandler}=require(path.join(authDir,'core.js'));
const {allowedFile}=require(path.join(authDir,'private-content.js'));
const {createCatalogValidator}=require(path.join(candidate,'backend/smart-cooking/core.js'));
const validate=createCatalogValidator(require(path.join(authDir,'catalog.json'))),legacyValidate=createCatalogValidator(require(path.join(authDir,'catalog-legacy.json')));
const cache=new Map();
function source(name,release){
 assert.ok(allowedFile(name,release),'Unexpected asset request');
 const key=release+'/'+name;
 if(!cache.has(key)){
  const bytes=release===LEGACY_RELEASE?execFileSync('git',['show',release+':docs/dev/menu/'+name],{maxBuffer:4*1024*1024}):fs.readFileSync(path.join(name.startsWith('images/')?photoSource:path.join(candidate,'workspace'),name));
  cache.set(key,bytes);
 }
 return cache.get(key);
}
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
function service(workspace,allowed=true){
 const rows=new Map(),key='user:synthetic',workspaceKey='workspace:'+account.id,session=crypto.randomBytes(32).toString('base64url'),sessionKey='session:'+crypto.createHash('sha256').update(session).digest('hex');
 const owner={...account,verified:true,password:'test-only-hash',generation:'synthetic',accessUntil:allowed?Date.now()+86400000:null};
 rows.set(key,{version:1,value:owner});rows.set(sessionKey,{version:1,value:{userKey:key,generation:owner.generation,expiresAt:Date.now()+86400000}});
 if(workspace)rows.set(workspaceKey,{version:1,value:structuredClone(workspace)});
 const repo={async get(k){return structuredClone(rows.get(k)||null);},async cas(k,version,value){if((rows.get(k)?.version||0)!==version)return false;rows.set(k,{version:version+1,value:structuredClone(value)});return true;}};
 const handler=createHandler({repo,mailer:{},validDiary:validate,legacyValidDiary:legacyValidate,secret:'synthetic-catalog-compatibility-test-secret',origin:ORIGIN,readContent:async(name,context,release)=>source(name,release)});
 async function call(method,url,body,headers={},signed=true){
  const u=new URL(url,API),query=Object.fromEntries(u.searchParams),multi=Object.fromEntries([...new Set(u.searchParams.keys())].map(k=>[k,u.searchParams.getAll(k)]));
  return handler({httpMethod:method,path:u.pathname,headers:{Origin:ORIGIN,'X-SS-Request':'1','X-SS-Account':account.id,...(body===undefined?{}:{'Content-Type':'application/json'}),...headers,...(signed?{cookie:'__Host-ss_session='+session}:{})},queryStringParameters:query,multiValueQueryStringParameters:multi,body:body===undefined?undefined:JSON.stringify(body),requestContext:{identity:{sourceIp:'192.0.2.1'}}},{});
 }
 return {call,stored:()=>structuredClone(rows.get(workspaceKey)?.value??null),allow(v){owner.accessUntil=v?Date.now()+86400000:null;rows.set(key,{version:1,value:{...owner}});}};
}
async function fixture(browser,{allowed=true,signed=true,workspace=saved}={}){
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),api=service(workspace,allowed);
 const calls=[],errors=[];
 await context.route(ORIGIN+'/**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname.endsWith('/')?u.pathname+'index.html':u.pathname;
  if(!p.startsWith('/account/'))return route.fulfill({status:404,body:'not found'});
  const file=path.join(ROOT,p);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'not found'});
  return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
 });
 await context.route(API+'/**',async route=>{
  const req=route.request(),u=new URL(req.url()),method=req.method(),headers=req.headers();
  calls.push({path:u.pathname,file:u.searchParams.get('file'),release:u.searchParams.get('release'),method,account:headers['x-ss-account']});
  const body=['GET','OPTIONS'].includes(method)?undefined:req.postDataJSON();
  const r=await api.call(method,req.url(),body,headers,signed);
  return route.fulfill({status:r.statusCode,headers:r.headers,body:r.statusCode===204?undefined:r.isBase64Encoded?Buffer.from(r.body,'base64'):r.body});
 });
 const page=await context.newPage();page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror:',e.message);});page.on('console',m=>{if(m.type()==='error')console.log('browser:',m.text().slice(0,300));});
 return {context,page,calls,errors,allow:api.allow,stored:api.stored};
}
async function ready(page){
 await page.locator('#workspacePanel').waitFor({state:'visible',timeout:45000});
 await page.waitForFunction(()=>{const f=document.querySelector('#frameHost iframe');return f&&f.contentDocument?.documentElement.dataset.workspaceReady==='true'&&document.querySelector('#frameHost').getAttribute('aria-busy')==='false';},{},{timeout:65000});
 return page.frameLocator('#frameHost iframe');
}

(async()=>{
 // Check genuine old menus through the real versioned handler before browser
 // tests. The previous recipe source is identical to the validated baseline.
 const root=path.resolve(process.argv[3]),{catalog}=require(path.join(root,'scripts/audit-recipe-quality.cjs')),{preview}=require(path.join(root,'scripts/preview-recipe-expansion.cjs'));
 const old=preview({baseline:catalog(),candidates:[]});
 for(const m of [3,4,5,6]){
  const days=JSON.parse(JSON.stringify(old.api.plan(2000,m,[],[],0,6,2,[],'mixed','second',999,'normal',{},'1')));
  const workspace={profile:null,startDate:'2026-12-01',diary:{...structuredClone(saved.diary),plans:{0:{k:2000,m,blocked:[],pref:'',freeDay:6,freeSlot:2,days:days.map(row=>row.map(x=>x.free?{free:true,k:x.k}:{id:x.recipe.id,scale:x.scale}))}}}};
  const api=service(workspace),before=await api.call('GET','/workspace'),view=JSON.parse(before.body);
  assert.equal(before.statusCode,200);assert.equal(view.catalogRelease,LEGACY_RELEASE);assert.deepEqual(view.workspace,workspace);
  const payload={account:account.id,revision:1,workspace};
  assert.equal((await api.call('PUT','/workspace',{...payload,catalogRelease:CURRENT_RELEASE})).statusCode,409);
  assert.deepEqual(api.stored(),workspace);
  const savedOld=await api.call('PUT','/workspace',{...payload,catalogRelease:LEGACY_RELEASE});
  assert.equal(savedOld.statusCode,200,'Legacy menu failed to save: '+m);
  assert.deepEqual(api.stored(),{...workspace,catalogRelease:LEGACY_RELEASE});
 }
 const empty=service(saved),emptyView=JSON.parse((await empty.call('GET','/workspace')).body);
 assert.equal(emptyView.catalogRelease,CURRENT_RELEASE);
 assert.equal((await empty.call('PUT','/workspace',{account:account.id,revision:1,workspace:saved})).statusCode,409);
 assert.deepEqual(empty.stored(),saved);
 console.log('Four real legacy menu modes preserve original nutrition; stale-version writes rejected without mutation.');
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
   assert.equal(f.stored().catalogRelease,CURRENT_RELEASE);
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
  const previous=structuredClone(saved);previous.diary.favorites=[1];
  f=await fixture(browser,{workspace:previous});
  try{
   await f.page.goto(ORIGIN+'/account/');let frame=await ready(f.page);
   assert.ok(f.calls.some(c=>c.file==='index.html'&&c.release===LEGACY_RELEASE));
   assert.ok(!f.calls.some(c=>c.file==='index.part-1.html'));
   await frame.locator('[data-tab=library]').click();
   assert.equal((await frame.locator('#libraryTotal').textContent()).trim(),'1098');
   await frame.locator('#librarySearch').fill('Овсянка с яблоком');
   const card=frame.locator('.library-card[data-recipe-id="1"]');await card.waitFor();await card.locator('summary').first().click();
   const response=f.page.waitForResponse(r=>new URL(r.url()).pathname==='/workspace'&&r.request().method()==='PUT'&&r.request().postDataJSON()?.workspace?.diary?.favorites?.length===0,{timeout:20000});
   await card.getByRole('button',{name:'Убрать из избранного',exact:true}).click();
   assert.equal((await response).status(),200);
   assert.equal(f.stored().catalogRelease,LEGACY_RELEASE);
   await f.page.reload();frame=await ready(f.page);await frame.locator('[data-tab=library]').click();
   assert.equal((await frame.locator('#libraryTotal').textContent()).trim(),'1098');assert.equal(f.errors.length,0);
   console.log('Legacy account opens original catalog and stays pinned after last favorite is removed.');
  }finally{await f.context.close();}
  f=await fixture(browser,{allowed:false});
  try{await f.page.goto(ORIGIN+'/account/');await f.page.locator('#signed').waitFor();assert.equal(await f.page.locator('#lockedAccess').isVisible(),true);assert.equal(f.calls.filter(c=>c.path==='/content').length,0);console.log('Unpaid user cannot open private chunks.');}
  finally{await f.context.close();}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
