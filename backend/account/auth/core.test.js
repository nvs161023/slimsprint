'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {createHandler,hashPassword,verifyPassword,validWorkspace}=require('./core');const {createRepository}=require('./ydb');const {validState}=require('../../smart-cooking/core');
const SECRET='unit-only-not-deployment-secret-123456';const ORIGIN='https://stage.slimsprint.ru';const PW='unique pass phrase!';
function memoryRepo(){const rows=new Map();return {rows,async get(key){return structuredClone(rows.get(key)||null)},async cas(key,version,value){if((rows.get(key)?.version||0)!==version)return false;rows.set(key,{version:version+1,value:structuredClone(value)});return true;}};}
function fixture(demo=true,testPaymentConfig=null,livePaymentConfig=null,origin=ORIGIN){const repo=memoryRepo(),mail=[];let clock=1700000000000;const handler=createHandler({repo,mailer:{send:async m=>{if(!m.skip)mail.push(m)}},validDiary:validState,secret:SECRET,origin,demo,testPaymentConfig,livePaymentConfig,now:()=>clock});
 const call=async(method,path,body,cookie,account,headers={})=>{const r=await handler({httpMethod:method,path,headers:{Origin:origin,'X-SS-Request':'1',...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(account?{'X-SS-Account':account}:{}),...headers},requestContext:{identity:{sourceIp:'192.0.2.1'}},body:body&&JSON.stringify(body)});return {...r,data:JSON.parse(r.body),cookie:r.headers['Set-Cookie']?.split(';')[0]};};
 const challenge=()=>new URLSearchParams(new URL(mail.at(-1).link).hash.slice(1));
 async function register(email){assert.equal((await call('POST','/register',{email})).statusCode,202);const t=challenge().get('token');assert.equal((await call('POST','/verify',{email,token:t,password:PW})).statusCode,200);return await call('POST','/login',{email,password:PW});}
 return {repo,mail,call,challenge,register,handler,advance:n=>clock+=n};}
const diary=()=>({version:2,plans:{},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[]});const workspace=()=>({diary:diary(),profile:null,startDate:'2026-12-01'});
test('email verification chooses password only after proof; one-time token and neutral registration',async()=>{const f=fixture(),email='alice@example.test';let r=await f.call('POST','/register',{email,password:'attacker knows this'});assert.equal(r.statusCode,202);const verify=f.challenge().get('token');assert.equal((await f.call('POST','/login',{email,password:PW})).statusCode,401);assert.equal((await f.call('POST','/verify',{email,token:'a'.repeat(43),password:PW})).statusCode,400);const outcomes=await Promise.all([f.call('POST','/verify',{email,token:verify,password:PW}),f.call('POST','/verify',{email,token:verify,password:PW})]);assert.deepEqual(outcomes.map(x=>x.statusCode).sort(),[200,400]);assert.equal((await f.call('POST','/login',{email,password:'attacker knows this'})).statusCode,401);r=await f.call('POST','/login',{email,password:PW});assert.equal(r.statusCode,200);assert.match(r.headers['Set-Cookie'],/^__Host-ss_session=[\w-]{43}; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/);assert.equal(r.data.account.email,email);assert.equal((await f.call('GET','/session',null,r.cookie)).statusCode,200);const n=f.mail.length,duplicate=await f.call('POST','/register',{email:'ALICE@example.test'});assert.equal(duplicate.statusCode,202);assert.deepEqual(duplicate.data,{ok:true});assert.equal(f.mail.length,n);const stored=JSON.stringify([...f.repo.rows]);assert.ok(!stored.includes(PW)&&!stored.includes(verify)&&!stored.includes(r.cookie.split('=')[1]));});
test('password hash salts and constant-time verification path',async()=>{const a=await hashPassword(PW),b=await hashPassword(PW);assert.notEqual(a,b);assert.ok(await verifyPassword(PW,a));assert.equal(await verifyPassword('different password',a),false);assert.equal(await verifyPassword(PW,null),false);});
test('reset invalidates all sessions, token is expiring and consumed with CAS; logout revokes',async()=>{const f=fixture(),email='a@example.test';const a=await f.register(email),b=await f.call('POST','/login',{email,password:PW});assert.equal((await f.call('POST','/forgot',{email:'unknown@example.test'})).statusCode,202);const count=f.mail.length;await f.call('POST','/forgot',{email});let t=f.challenge().get('token');assert.equal(f.mail.length,count+1);f.advance(3600001);assert.equal((await f.call('POST','/reset',{email,token:t,password:'new pass phrase!!'})).statusCode,400);await f.call('POST','/forgot',{email});t=f.challenge().get('token');assert.equal((await f.call('POST','/reset',{email,token:t,password:'new pass phrase!!'})).statusCode,200);assert.equal((await f.call('POST','/reset',{email,token:t,password:PW})).statusCode,400);for(const r of [a,b])assert.equal((await f.call('GET','/session',null,r.cookie)).statusCode,401);assert.equal((await f.call('POST','/login',{email,password:PW})).statusCode,401);const fresh=await f.call('POST','/login',{email,password:'new pass phrase!!'});assert.equal(fresh.statusCode,200);assert.equal((await f.call('POST','/logout',{},fresh.cookie,fresh.data.account.id)).statusCode,200);assert.equal((await f.call('GET','/session',null,fresh.cookie)).statusCode,401);});
test('CSRF, rate limits, session expiration, account binding, payment gate and revision CAS',async()=>{const f=fixture(),a=await f.register('a@example.test'),b=await f.register('b@example.test'),id=a.data.account.id,idB=b.data.account.id;assert.equal((await f.call('GET','/workspace',null,a.cookie,idB)).statusCode,409);assert.equal((await f.call('PUT','/workspace',{account:id,revision:0,workspace:workspace()},b.cookie,id)).statusCode,409);assert.equal((await f.call('PUT','/workspace',{account:id,revision:0,workspace:workspace()},a.cookie,id,{'X-SS-Request':''})).statusCode,403);assert.equal((await f.call('PUT','/workspace',{account:id,revision:0,workspace:workspace()},a.cookie,id,{Origin:'https://evil.invalid'})).statusCode,403);assert.equal((await f.call('PUT','/workspace',{account:idB,revision:0,workspace:workspace()},a.cookie,id)).statusCode,400);const results=await Promise.all([f.call('PUT','/workspace',{account:id,revision:0,workspace:workspace()},a.cookie,id),f.call('PUT','/workspace',{account:id,revision:0,workspace:workspace()},a.cookie,id)]);assert.deepEqual(results.map(x=>x.statusCode).sort(),[200,409]);assert.equal((await f.call('GET','/workspace',null,b.cookie,idB)).data.workspace,null);assert.equal((await f.call('GET','/workspace',null,a.cookie,id)).data.revision,1);assert.equal((await f.call('PUT','/profile',{name:'Alice'},a.cookie,id)).data.account.name,'Alice');for(let i=0;i<8;i++)assert.equal((await f.call('POST','/login',{email:'none@example.test',password:PW})).statusCode,401);assert.equal((await f.call('POST','/login',{email:'none@example.test',password:PW})).statusCode,429);f.advance(8*3600000);assert.equal((await f.call('GET','/session',null,a.cookie)).statusCode,200);f.advance(30*24*3600000-8*3600000-1);assert.equal((await f.call('GET','/session',null,a.cookie)).statusCode,200);f.advance(1);assert.equal((await f.call('GET','/session',null,a.cookie)).statusCode,401);
 const locked=fixture(false),x=await locked.register('x@example.test');assert.equal(x.data.account.workspaceAllowed,false);assert.equal((await locked.call('GET','/workspace',null,x.cookie,x.data.account.id)).statusCode,403);assert.throws(()=>createHandler({repo:locked.repo,mailer:{},validDiary:validState,secret:SECRET,demo:true,origin:'https://slimsprint.ru'}));});
test('workspace validates profile and calendar and rejects unsafe goals or manipulated plans',()=>{let w=workspace();assert.ok(validWorkspace(w,validState));assert.equal(validWorkspace({...w,startDate:'2026-02-31'},validState),false);assert.equal(validWorkspace({...w,profile:{ps:'m',pa:'35',ph:'180',pw:'120',pac:'1.725',pg:'loss',pm:'3',k:1200}},validState),false);assert.equal(validWorkspace({...w,profile:{ps:'f',pa:'35',ph:'165',pw:'80',pac:'1.375',pg:'loss',pm:'3',k:1100}},validState),false);w.diary.plans[0]={k:1500,m:3,blocked:[],pref:'',freeDay:'6',freeSlot:'2',days:Array.from({length:7},()=>Array.from({length:3},()=>({id:1,scale:.4})))};assert.equal(validWorkspace(w,validState),false);});
test('Document API mock asserts stable keys and atomic CAS conditions',async()=>{const calls=[];class Get{constructor(input){this.input=input}}class Put{constructor(input){this.input=input}}let fail=false;const client={send:async cmd=>{calls.push(cmd.input);if(fail)throw Object.assign(Error(),{name:'ConditionalCheckFailedException'});return cmd instanceof Get?{Item:{revision:{N:'2'},payload:{S:'{"name":"a"}'}}}:{};}};const repo=createRepository({client,table:'Account',GetItemCommand:Get,PutItemCommand:Put});assert.deepEqual(await repo.get('user:a'),{version:2,value:{name:'a'}});assert.deepEqual(calls[0].Key,{pk:{S:'user:a'}});assert.equal(calls[0].ConsistentRead,true);await repo.cas('user:a',0,{name:'a'},null);assert.equal(calls[1].ConditionExpression,'attribute_not_exists(pk)');await repo.cas('session:b',2,{a:1},1700000000000);assert.equal(calls[2].ExpressionAttributeValues[':expected'].N,'2');assert.equal(calls[2].Item.expires_at.N,'1700000000');fail=true;assert.equal(await repo.cas('session:b',2,{a:1},null),false);});
test('mail queue consumer validates target and expiry without mailing no-ops; failures retry safely',async()=>{const {createWorker}=require('./mail-worker');const sent=[];const from='sender@example.test',now=1700000000000;let fail=false;const worker=createWorker({transport:{sendMail:async m=>{if(fail)throw Error('sensitive smtp error');sent.push(m);}},from,origin:ORIGIN,now:()=>now});const entry=m=>({details:{message:{body:JSON.stringify(m)}}});const email='a@example.test',kind='reset',link=ORIGIN+'/account/#'+new URLSearchParams({email,action:kind,token:'a'.repeat(43)});const msg={email,kind,link,expiresAt:now+1000};await worker({messages:[entry({skip:true}),entry({...msg,expiresAt:now}),entry(msg)]});assert.equal(sent.length,1);assert.equal(sent[0].to,email);assert.match(sent[0].text,/новый пароль/);await assert.rejects(worker({messages:[entry({...msg,link:'https://evil.invalid/account/#token=x'})]}),/Invalid mail link/);fail=true;await assert.rejects(worker({messages:[entry(msg)]}),/^Error: Mail delivery failed$/);});

test('email scanners cannot consume verification or reset links via safe methods or passwordless POST',async()=>{
 const f=fixture(),email='scanner@example.test',nextPassword='new scanner test password';
 for(const [requestPath,action,password] of [['/register','verify',PW],['/forgot','reset',nextPassword]]){
  assert.equal((await f.call('POST',requestPath,{email})).statusCode,202);
  const t=f.challenge().get('token'),before=structuredClone([...f.repo.rows]);
  const link=new URL(f.mail.at(-1).link);assert.equal(link.pathname,'/account/');assert.equal(link.search,'');assert.equal(new URLSearchParams(link.hash.slice(1)).get('token'),t);
  for(const method of ['GET','HEAD','OPTIONS']){
   const response=await f.call(method,'/'+action,{email,token:t,password});
   assert.equal(response.statusCode,method==='OPTIONS'?204:401);
  }
  assert.equal((await f.call('POST','/'+action,{email,token:t})).statusCode,400);
  assert.deepEqual([...f.repo.rows].filter(([key])=>!key.startsWith('rate:')),before.filter(([key])=>!key.startsWith('rate:')));
  assert.equal((await f.call('POST','/'+action,{email,token:t,password})).statusCode,200);
  assert.equal((await f.call('POST','/'+action,{email,token:t,password})).statusCode,400);
  assert.equal((await f.call('POST','/login',{email,password})).statusCode,200);
 }
});

test('optional reminder preferences validate strictly, persist per account and survive older clients',async()=>{
 const schedule={enabled:true,times:['08:00','13:00','19:00','11:00','16:00','21:00'],weekly:true,weeklyTime:'09:00',system:false};
 assert.ok(validWorkspace({...workspace(),reminders:schedule},validState));
 for(const reminders of [null,{...schedule,enabled:'true'},{...schedule,times:['08:00']},{...schedule,weeklyTime:'24:00'},{...schedule,system:1},{...schedule,sent:{}}]){
  assert.equal(validWorkspace({...workspace(),reminders},validState),false);
 }
 const f=fixture(),a=await f.register('reminders@example.test'),b=await f.register('other@example.test'),id=a.data.account.id,idB=b.data.account.id;
 assert.equal((await f.call('PUT','/workspace',{account:id,revision:0,workspace:{...workspace(),reminders:schedule}},a.cookie,id)).statusCode,200);
 assert.deepEqual((await f.call('GET','/workspace',null,a.cookie,id)).data.workspace.reminders,schedule);
 assert.equal((await f.call('GET','/workspace',null,b.cookie,idB)).data.workspace,null);
 assert.equal((await f.call('PUT','/workspace',{account:id,revision:1,workspace:workspace()},a.cookie,id)).statusCode,200);
 assert.deepEqual((await f.call('GET','/workspace',null,a.cookie,id)).data.workspace.reminders,schedule);
 const off={...schedule,enabled:false,weekly:false,system:false};
 assert.equal((await f.call('PUT','/workspace',{account:id,revision:2,workspace:{...workspace(),reminders:off}},a.cookie,id)).statusCode,200);
 assert.deepEqual((await f.call('GET','/workspace',null,a.cookie,id)).data.workspace.reminders,off);
});

test('email preferences are separate and only enabled after active timer; account binding and revision enforced',async()=>{
 const N=require('./notifications'),f=fixture(),a=await f.register('notify@example.test'),b=await f.register('notify-other@example.test'),id=a.data.account.id,idB=b.data.account.id,prefs={...N.empty(),enabled:true,meal:true};
 const save=(value,account=id,cookie=a.cookie,header=id)=>f.call('PUT','/workspace',{account,notifications:value},cookie,header);
 assert.equal((await save(prefs)).statusCode,503);
 await f.repo.cas(N.HEART,0,{at:1700000000000},null);
 assert.equal((await save({...prefs,zone:'bad-zone'})).statusCode,400);
 assert.equal((await save(prefs,idB)).statusCode,400);
 const saved=await save(prefs);assert.equal(saved.statusCode,200);assert.equal(saved.data.preferences.revision,1);assert.equal(saved.data.preferences.enabled,true);
 assert.equal((await save(prefs)).statusCode,409);
 const aStatus=(await f.call('GET','/workspace',null,a.cookie,id)).data.notifications,bStatus=(await f.call('GET','/workspace',null,b.cookie,idB)).data.notifications;
 assert.equal(aStatus.available,true);assert.equal(aStatus.preferences.enabled,true);assert.equal(bStatus.preferences.enabled,false);assert.equal('userKey' in aStatus.preferences,false);
 f.advance(16*60000);assert.equal((await save({...prefs,revision:1,enabled:false})).statusCode,200);
});

test('stage diagnostics report only timer liveness without weakening authentication',async()=>{
 const f=fixture(),N=require('./notifications'),hdr={'X-SS-Diagnostics':'reminder-heartbeat'};
 const result=await f.call('GET','/session',null,null,null,hdr);
 assert.equal(result.statusCode,401);assert.deepEqual(result.data,{error:'auth',scheduler:{active:false,lastTick:null,healthy:false,storageReadable:true,observation:null}});
 await f.repo.cas(N.HEART,0,{at:1700000000000,failed:0,queued:3},null);
 const active=await f.call('GET','/session',null,null,null,hdr);assert.equal(active.statusCode,401);assert.deepEqual(active.data.scheduler,{active:true,lastTick:new Date(1700000000000).toISOString(),healthy:true,storageReadable:true,observation:null});
 assert.deepEqual((await f.call('GET','/session')).data,{error:'auth'});
 assert.equal((await f.call('GET','/workspace',null,null,null,hdr)).data.scheduler,undefined);
 assert.equal((await fixture(false).call('GET','/session',null,null,null,hdr)).data.scheduler,undefined);
 f.advance(16*60000);assert.equal((await f.call('GET','/session',null,null,null,hdr)).data.scheduler.active,false);
});

test('permanent restrictions preserve old meals, reject new incompatible meals and marks, survive older clients',async()=>{
 const {validRestrictionTransition}=require('./core'),catalog=require('./catalog.json');
 const id=catalog[1].ingredients[0],old=workspace();
 old.diary.plans[0]={blocked:[],days:[[{id:1,scale:1}]]};
 const next=structuredClone(old);next.diary.restrictions=[id];
 assert.ok(validRestrictionTransition(old,next));
 assert.equal(validRestrictionTransition(null,next),false);
 next.diary.checks['0:0:0:1:1.00000']=true;assert.equal(validRestrictionTransition(old,next),false);
 old.diary.checks['0:0:0:1:1.00000']=true;assert.ok(validRestrictionTransition(old,next));
 next.diary.prepared['[0,0,0,0,1,1,1]']={at:'2026-12-01'};assert.equal(validRestrictionTransition(old,next),false);
 const f=fixture(),login=await f.register('restriction@example.test'),account=login.data.account.id,c=login.cookie;
 const w=workspace();w.diary.restrictions=[id];
 assert.equal((await f.call('PUT','/workspace',{account,revision:0,workspace:w},c,account)).statusCode,200);
 const legacy=workspace();
 assert.equal((await f.call('PUT','/workspace',{account,revision:1,workspace:legacy},c,account)).statusCode,200);
 assert.deepEqual((await f.call('GET','/workspace',null,c,account)).data.workspace.diary.restrictions,[id]);
 const cleared=workspace();cleared.diary.restrictions=[];
 assert.equal((await f.call('PUT','/workspace',{account,revision:2,workspace:cleared},c,account)).statusCode,200);
 assert.deepEqual((await f.call('GET','/workspace',null,c,account)).data.workspace.diary.restrictions,[]);
 for(const restrictions of [[id,id],['bad'],[0],Array.from({length:253},(_,i)=>i+1)])assert.equal(validState({...diary(),restrictions}),false);
});

test('history transition protects elapsed days and recorded meals even if dates or marks are edited',()=>{
 const {validHistoryTransition}=require('./core'),old=workspace(),now=Date.parse('2026-12-04T15:00:00Z');
 old.diary.plans[0]={people:1,cooking:'2',days:Array.from({length:7},()=>[{id:1,scale:1}])};
 old.diary.checks['0:4:0:1:1.00000']=true;old.diary.prepared['[0,5,6,0,1,1,2]']={at:'2026-12-01',discarded:0};
 const next=structuredClone(old);next.diary.plans[0].days[3][0]={id:2,scale:1};assert.equal(validHistoryTransition(old,next,now),true);
 const past=structuredClone(old);past.diary.plans[0].days[0][0]={id:2,scale:1};past.startDate='2026-12-15';assert.equal(validHistoryTransition(old,past,now),false);
 const checked=structuredClone(old);delete checked.diary.checks['0:4:0:1:1.00000'];checked.diary.plans[0].days[4][0]={id:2,scale:1};assert.equal(validHistoryTransition(old,checked,now),false);
 const batch=structuredClone(old);delete batch.diary.prepared['[0,5,6,0,1,1,2]'];batch.diary.plans[0].days[6][0]={id:2,scale:1};assert.equal(validHistoryTransition(old,batch,now),false);
 const undo=structuredClone(old);delete undo.diary.prepared['[0,5,6,0,1,1,2]'];assert.equal(validHistoryTransition(old,undo,now),true);
});

test('CORS caches only successful allowed-origin preflights for five minutes without caching data or relaxing CSRF',async()=>{
 const f=fixture(),preflight=await f.call('OPTIONS','/session',null,null,null,{'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'x-ss-request'});
 assert.equal(preflight.statusCode,204);
 assert.equal(preflight.headers['Access-Control-Max-Age'],'300');
 assert.equal(preflight.headers['Vary'],'Origin, Access-Control-Request-Method, Access-Control-Request-Headers');
 assert.equal(preflight.headers['Access-Control-Allow-Origin'],ORIGIN);
 assert.equal(preflight.headers['Access-Control-Allow-Credentials'],'true');
 assert.equal(preflight.headers['Cache-Control'],'no-store');
 for(const Origin of ['https://untrusted.example','']){
  const denied=await f.call('OPTIONS','/session',null,null,null,{Origin});
  assert.equal(denied.statusCode,403);assert.equal(denied.headers['Access-Control-Max-Age'],undefined);
 }
 const denied=await f.call('POST','/logout',{},null,null,{Origin:'https://untrusted.example'});
 assert.equal(denied.statusCode,403);
 const missing=await f.call('POST','/logout',{},null,null,{'X-SS-Request':''});
 assert.equal(missing.statusCode,403);
 const session=await f.call('GET','/session');
 assert.equal(session.statusCode,401);assert.equal(session.headers['Cache-Control'],'no-store');
 assert.equal(session.headers['Access-Control-Max-Age'],undefined);
 assert.equal(f.repo.rows.size,0,'Anonymous checks must not modify storage');
});

function storageFixture(client,limits={}){
 class Get{constructor(input){this.input=input}}
 class Put{constructor(input){this.input=input}}
 return createRepository({client,table:'Account',GetItemCommand:Get,PutItemCommand:Put,...limits});
}
test('storage deadline covers even a hung credential provider or SDK and aborts once',async()=>{
 let calls=0,signal;
 const repo=storageFixture({send:(_,{abortSignal})=>{calls++;signal=abortSignal;return new Promise(()=>{});}},{operationTimeoutMs:25});
 await assert.rejects(repo.get('synthetic'),{name:'StorageFailure',kind:'timeout',phase:'before_transport'});
 assert.equal(calls,1);assert.equal(signal.aborted,true);
});
test('a late conditional write cannot report false success or false revision conflict',async()=>{
 let release,signal,calls=0,committed=false;
 const repo=storageFixture({send:(cmd,{abortSignal})=>{
  calls++;if(cmd.input.Item){signal=abortSignal;return new Promise(resolve=>{release=()=>{committed=true;resolve({});};});}
  return Promise.resolve(committed?{Item:{revision:{N:'1'},payload:{S:'{"saved":true}'}}}:{});
 }},{operationTimeoutMs:25});
 await assert.rejects(repo.cas('synthetic',0,{saved:true},null),{name:'StorageFailure',kind:'timeout',writeOutcome:'unknown'});
 assert.equal(calls,1);assert.equal(signal.aborted,true);release();
 assert.deepEqual(await repo.get('synthetic'),{version:1,value:{saved:true}});
});
test('storage phase and kind expose only fixed categories, never raw SDK data',async()=>{
 let middleware;const {storageFailureInfo}=require('./ydb');
 let error=Object.assign(new Error('private credential data'),{name:'CredentialsProviderError'}),enter=false;
 const repo=storageFixture({middlewareStack:{add(fn){middleware=fn;}},async send(){if(!enter)throw error;return middleware(async()=>{throw error;})({});}},{readRetryTimeoutMs:0});
 await assert.rejects(repo.get('synthetic'),e=>{assert.deepEqual(storageFailureInfo(e),{kind:'credentials',phase:'before_transport'});assert.equal(e.message,'Storage operation unavailable');return true;});
 enter=true;error=Object.assign(new Error('private network data'),{name:'TimeoutError',message:'Socket timed out without establishing a connection private-address'});
 await assert.rejects(repo.get('synthetic'),{kind:'connect_timeout',phase:'transport_pipeline'});
 error=Object.assign(new Error('private response'),{$metadata:{httpStatusCode:403}});
 await assert.rejects(repo.get('synthetic'),{kind:'permission',phase:'transport_pipeline'});
 assert.deepEqual(storageFailureInfo(new Error('private')),{kind:'unknown',phase:'unknown'});
});
test('one request storage budget is not shared across unrelated invocations',async()=>{
 let time=0,calls=0;
 const repo=storageFixture({async send(){calls++;return {};}},{clock:()=>time,requestBudgetMs:100});
 await repo.withinBudget(async()=>{assert.equal(await repo.get('a'),null);time=101;await assert.rejects(repo.get('b'),{kind:'timeout',phase:'budget'});});
 assert.equal(await repo.get('c'),null);assert.equal(calls,2);
});
test('malformed storage results cannot masquerade as absent rows',async()=>{
 let response;const repo=storageFixture({async send(){return response;}});
 for(response of [null,{Item:null},{Item:{revision:{N:'0'},payload:{S:'{}'}}},{Item:{revision:{N:'1'},payload:{S:'invalid'}}}]){
  await assert.rejects(repo.get('synthetic'),{kind:'invalid_response',phase:'response'});
 }
 response=null;await assert.rejects(repo.cas('synthetic',0,{},null),{kind:'invalid_response',writeOutcome:'unknown'});
 response={};assert.equal(await repo.get('synthetic'),null);
});
test('database unavailable: stage diagnostics are sanitized and session is not invalidated',async()=>{
 const {StorageFailure}=require('./ydb'),f=fixture(),hdr={'X-SS-Diagnostics':'reminder-heartbeat'};
 f.repo.get=async()=>{throw new StorageFailure('timeout','transport_pipeline','read');};
 const r=await f.call('GET','/session',null,null,null,hdr);
 assert.equal(r.statusCode,401);assert.equal(r.data.scheduler.storageReadable,false);
 assert.deepEqual(r.data.scheduler.storageFailure,{kind:'timeout',phase:'transport_pipeline'});
 assert.deepEqual((await f.call('GET','/session')).data,{error:'auth'});
 const authenticated=await f.call('GET','/session',null,'__Host-ss_session='+'a'.repeat(43));
 assert.equal(authenticated.statusCode,503);assert.equal(authenticated.headers['Cache-Control'],'no-store');assert.equal(authenticated.cookie,undefined);
});
test('one bounded rescue read recovers from transport timeout without retrying writes',async()=>{
 let middleware,calls=0,first;
 const repo=storageFixture({middlewareStack:{add(fn){middleware=fn;}},send(cmd,{abortSignal}){
  calls++;return middleware(async()=>{
   if(calls===1){first=abortSignal;return new Promise(()=>{});}
   return {Item:{revision:{N:'1'},payload:{S:'{"ok":true}'}}};
  })({});
 }},{operationTimeoutMs:25,readRetryTimeoutMs:25});
 assert.deepEqual(await repo.get('synthetic'),{version:1,value:{ok:true}});
 assert.equal(calls,2);assert.equal(first.aborted,true);
});
test('read rescue never retries permission, credentials, write or inadequate budget',async()=>{
 let middleware,error,calls=0,time=0;
 const repo=storageFixture({middlewareStack:{add(fn){middleware=fn;}},send(){
  calls++;return middleware(async()=>{time=99;throw error;})({});
 }},{requestBudgetMs:100,readRetryTimeoutMs:30,clock:()=>time});
 for(const name of ['AccessDeniedException','CredentialsProviderError','ThrottlingException']){
  error=Object.assign(new Error('private data'),{name});const before=calls;
  await assert.rejects(repo.get('synthetic'),{name:'StorageFailure'});assert.equal(calls,before+1);
 }
 error=Object.assign(new Error('private data'),{name:'TimeoutError'});
 let before=calls;await assert.rejects(repo.cas('synthetic',0,{},null),{writeOutcome:'unknown'});assert.equal(calls,before+1);
 time=0;before=calls;await assert.rejects(repo.withinBudget(()=>repo.get('synthetic')),{kind:'timeout'});assert.equal(calls,before+1);
 before=calls;await assert.rejects(repo.get('synthetic'),{kind:'timeout'});assert.equal(calls,before+2);
});

const payConfig={merchant:'synthetic-store',password1:'unit-only-robokassa-test-first',password2:'unit-only-robokassa-test-second',algorithm:'sha256'};
const {MARKER,WARNING_VERSION}=require('./payments');
const {signature,PRICE,DAY}=require('../payment-core');
const payAck={warningVersion:WARNING_VERSION,acknowledged:true};
function callback(f,invoice,opts={}){
 const sum=opts.sum||'799.00',marker=opts.marker||MARKER;
 const values={OutSum:sum,InvId:invoice,Shp_stage:marker,SignatureValue:opts.signature||signature([sum,invoice,payConfig.password2,'Shp_stage='+marker].join(':'),'sha256')};
 const raw=new URLSearchParams(values).toString()+(opts.extra||'');
 return f.handler({httpMethod:opts.method||'POST',path:'/payment/result',headers:{'Content-Type':'application/x-www-form-urlencoded',...opts.headers},body:opts.base64?Buffer.from(raw).toString('base64'):raw,isBase64Encoded:!!opts.base64});
}
test('Robokassa test checkout requires actual stage flag, authenticated identity and current acknowledgement',async()=>{
 const off=fixture(),disabled=await off.register('off@example.test');
 assert.equal(disabled.data.account.testPayment,undefined);
 assert.equal((await off.call('POST','/payment/checkout',payAck,disabled.cookie,disabled.data.account.id)).statusCode,404);
 assert.equal((await callback(off,'123')).statusCode,404);
 const live=fixture(false,payConfig),locked=await live.register('off2@example.test');
 assert.equal(locked.data.account.testPayment,undefined);assert.equal((await callback(live,'123')).statusCode,404);
 const f=fixture(true,payConfig),a=await f.register('payment@example.test'),id=a.data.account.id;
 assert.equal(a.data.account.testPayment.status,'none');
 assert.equal((await f.call('POST','/payment/checkout',payAck,null,id)).statusCode,401);
 assert.equal((await f.call('POST','/payment/checkout',payAck,a.cookie,'wrong')).statusCode,409);
 assert.equal((await f.call('POST','/payment/checkout',payAck,a.cookie,id,{Origin:'https://other.invalid'})).statusCode,403);
 for(const body of [{...payAck,acknowledged:false},{...payAck,warningVersion:'old'},{...payAck,amount:1}]){
  assert.equal((await f.call('POST','/payment/checkout',body,a.cookie,id)).statusCode,400);
 }
 assert.equal([...f.repo.rows.keys()].filter(k=>k.startsWith('payment:')).length,0);
 const results=await Promise.all([f.call('POST','/payment/checkout',payAck,a.cookie,id),f.call('POST','/payment/checkout',payAck,a.cookie,id)]);
 assert.ok(results.every(x=>x.statusCode===200));
 assert.equal(results[0].data.invoice,results[1].data.invoice);
 const pay=results[0].data,u=new URL(pay.url),q=u.searchParams;
 assert.equal(u.origin,'https://auth.robokassa.ru');assert.equal(u.pathname,'/Merchant/Index.aspx');
 assert.equal(q.get('OutSum'),'799.00');assert.equal(q.get('IsTest'),'1');assert.equal(q.get('Shp_stage'),MARKER);
 assert.equal(q.get('SignatureValue'),signature([payConfig.merchant,'799.00',pay.invoice,payConfig.password1,'Shp_stage='+MARKER].join(':'),'sha256'));
 assert.ok(!pay.url.includes(payConfig.password1)&&!pay.url.includes(payConfig.password2)&&!pay.url.includes('payment@example'));
 const account=(await f.call('GET','/session',null,a.cookie)).data.account;
 assert.equal(account.testPayment.status,'pending');assert.equal(account.accessUntil,null);
 assert.equal((await f.call('POST','/payment/checkout',payAck,a.cookie,id)).data.invoice,pay.invoice);
});
test('Robokassa callback rejects forgery, invalid amount, duplicate fields and unrelated invoice; confirms one atomic test grant',async()=>{
 const f=fixture(true,payConfig),a=await f.register('callback@example.test'),b=await f.register('other-payment@example.test'),id=a.data.account.id;
 const pay=(await f.call('POST','/payment/checkout',payAck,a.cookie,id)).data,invoice=pay.invoice;
 const before=structuredClone([...f.repo.rows]);
 for(const args of [{sum:'1.00'},{sum:'799.000001'},{signature:'0'.repeat(64)},{marker:'live'},{extra:'&InvId=5'},{extra:'&invid=5'},{extra:'&Shp_other=1'},{extra:'&IsTest=0'},{headers:{Origin:ORIGIN}},{method:'GET'}]){
  const r=await callback(f,invoice,args);assert.ok([400,405].includes(r.statusCode));assert.notEqual(r.body,'OK'+invoice);
 }
 assert.equal((await callback(f,'999')).statusCode,400);
 assert.deepEqual([...f.repo.rows],before);
 const both=await Promise.all([callback(f,invoice,{base64:true}),callback(f,invoice,{sum:'799.000000'})]);
 assert.ok(both.every(x=>x.statusCode===200&&x.body==='OK'+invoice&&x.headers['Cache-Control']==='no-store'));
 const paid=(await f.call('GET','/session',null,a.cookie)).data.account,other=(await f.call('GET','/session',null,b.cookie)).data.account;
 assert.equal(paid.testPayment.status,'paid');assert.equal(paid.testPayment.testAccessUntil,1700000000000+30*DAY);
 assert.equal(paid.accessUntil,null);assert.equal(other.testPayment.status,'none');
 const saved=structuredClone([...f.repo.rows]);f.advance(60000);
 assert.equal((await callback(f,invoice)).body,'OK'+invoice);
 assert.deepEqual([...f.repo.rows],saved);assert.equal((await f.call('POST','/payment/checkout',payAck,a.cookie,id)).statusCode,409);
});
test('Robokassa callback never acknowledges an uncertain write; retry observes committed result without duplicate entitlement',async()=>{
 const f=fixture(true,payConfig),a=await f.register('uncertain@example.test');
 const invoice=(await f.call('POST','/payment/checkout',payAck,a.cookie,a.data.account.id)).data.invoice;
 const oldCas=f.repo.cas;let once=true;
 f.repo.cas=async(key,revision,value,expires)=>{
  const result=await oldCas(key,revision,value,expires);
  if(once&&key.startsWith('user:')&&value.testPayment?.status==='paid'){once=false;throw Error('uncertain result');}
  return result;
 };
 const uncertain=await callback(f,invoice);assert.equal(uncertain.statusCode,503);assert.notEqual(uncertain.body,'OK'+invoice);
 f.advance(1000);assert.equal((await callback(f,invoice)).body,'OK'+invoice);
 const result=(await f.call('GET','/session',null,a.cookie)).data.account;
 assert.equal(result.testPayment.testAccessUntil,1700000000000+30*DAY);assert.equal(result.accessUntil,null);
});

test('six-character password works, five characters and obvious guesses are rejected; reset revokes persistent sessions',async()=>{
 const f=fixture(),email='short@example.test',pw='v7m2k9';
 await f.call('POST','/register',{email});const t=f.challenge().get('token');
 assert.equal((await f.call('POST','/verify',{email,token:t,password:'v7m2k'})).data.error,'password');
 for(const password of ['123456','qwerty','aaaaaa'])assert.equal((await f.call('POST','/verify',{email,token:t,password})).data.error,'weak_password');
 f.advance(3600001);
 assert.equal((await f.call('POST','/verify',{email,token:t,password:'ababab'})).data.error,'weak_password');
 assert.equal((await f.call('POST','/verify',{email,token:t,password:pw})).statusCode,200);
 const a=await f.call('POST','/login',{email,password:pw});assert.equal(a.statusCode,200);
 assert.match(a.headers['Set-Cookie'],/Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/);
 f.advance(7*24*3600000);assert.equal((await f.call('GET','/session',null,a.cookie)).statusCode,200);
 await f.call('POST','/forgot',{email});const reset=f.challenge().get('token');
 assert.equal((await f.call('POST','/reset',{email,token:reset,password:'654321'})).data.error,'weak_password');
 assert.equal((await f.call('POST','/reset',{email,token:reset,password:'r8t4n2'})).statusCode,200);
 assert.equal((await f.call('GET','/session',null,a.cookie)).statusCode,401);
 const b=await f.call('POST','/login',{email,password:'r8t4n2'});assert.equal(b.statusCode,200);
 assert.equal((await f.call('POST','/logout',{},b.cookie,b.data.account.id)).statusCode,200);
 assert.equal((await f.call('GET','/session',null,b.cookie)).statusCode,401);
});

test('production account routes real payment only on production origin with explicit consent',async()=>{
 const cfg={...payConfig,checkoutEnabled:true};
 const f=fixture(false,null,cfg,'https://slimsprint.ru'),a=await f.register('live@example.test'),id=a.data.account.id;
 assert.equal(a.data.account.workspaceAllowed,false);assert.equal(a.data.account.testPayment,undefined);
 assert.equal(a.data.account.livePayment.status,'none');
 const ack={warningVersion:'live-payment-v1',acknowledged:true,previousPaidInvoice:null,previousInvoice:null};
 const start=await f.call('POST','/payment/checkout',ack,a.cookie,id);assert.equal(start.statusCode,200);assert.equal(start.data.test,false);
 const invoice=start.data.invoice,marker='slimsprint-live-v1',sum='799.000000';
 const result=await f.handler({httpMethod:'POST',path:'/payment/result',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({InvId:invoice,OutSum:sum,Shp_mode:marker,SignatureValue:signature([sum,invoice,cfg.password2,'Shp_mode='+marker].join(':'),'sha256')}).toString()});
 assert.equal(result.statusCode,200);assert.equal(result.body,'OK'+invoice);
 const session=await f.call('GET','/session',null,a.cookie,id);assert.equal(session.data.account.workspaceAllowed,true);assert.equal(session.data.account.livePayment.status,'paid');
});
test('confirmed internal refund updates session and workspace gate; client cannot submit refund evidence',async()=>{
 const {createLivePayments}=require('./live-payments');
 const cfg={...payConfig,checkoutEnabled:true},origin='https://slimsprint.ru',clock=1700000000000;
 const f=fixture(false,null,cfg,origin),a=await f.register('refund@example.test'),id=a.data.account.id;
 const ack={warningVersion:'live-payment-v1',acknowledged:true,previousPaidInvoice:null,previousInvoice:null};
 const start=await f.call('POST','/payment/checkout',ack,a.cookie,id),invoice=start.data.invoice,marker='slimsprint-live-v1',sum='799.000000';
 const result=await f.handler({httpMethod:'POST',path:'/payment/result',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({InvId:invoice,OutSum:sum,Shp_mode:marker,SignatureValue:signature([sum,invoice,cfg.password2,'Shp_mode='+marker].join(':'),'sha256')}).toString()});
 assert.equal(result.statusCode,200);assert.equal((await f.call('GET','/workspace',null,a.cookie,id)).statusCode,200);
 const evidence={invoice,requestId:'11111111-2222-4333-8444-555555555555',decisionId:'22222222-3333-4444-8555-666666666666',operatorId:'operator-unit',amount:79900,terminateOrder:true,providerStatus:'finished',originalInvoiceVerified:true};
 assert.equal((await f.call('POST','/payment/refund',evidence,a.cookie,id)).statusCode,404);
 assert.equal((await f.call('GET','/workspace',null,a.cookie,id)).statusCode,200);
 const internal=createLivePayments({repo:f.repo,config:cfg,origin,demo:false,now:()=>clock});
 assert.equal((await internal.recordConfirmedRefund(evidence)).recorded,true);
 const session=await f.call('GET','/session',null,a.cookie,id);
 assert.equal(session.data.account.workspaceAllowed,false);assert.equal(session.data.account.livePayment.history[0].refundedAmount,79900);
 assert.equal(session.data.account.livePayment.history[0].terminated,true);
 assert.ok(!JSON.stringify(session.data).includes(evidence.requestId)&&!JSON.stringify(session.data).includes(evidence.operatorId));
 assert.equal((await f.call('GET','/workspace',null,a.cookie,id)).statusCode,403);
 assert.equal((await f.call('PUT','/workspace',{account:id,revision:0,workspace:workspace()},a.cookie,id)).statusCode,403);
});
test('missing payment recovery is internal only; confirmed recovery grants access without exposing audit metadata',async()=>{
 const {createLiveLedger}=require('./live-refund-ledger'),cfg={...payConfig,checkoutEnabled:true},origin='https://slimsprint.ru',clock=1700000000000;
 const f=fixture(false,null,cfg,origin),a=await f.register('recovery@example.test'),id=a.data.account.id;
 const ack={warningVersion:'live-payment-v1',acknowledged:true,previousPaidInvoice:null,previousInvoice:null};
 const start=await f.call('POST','/payment/checkout',ack,a.cookie,id),invoice=start.data.invoice;
 const e={invoice,decisionId:'22222222-3333-4444-8555-666666666666',operatorId:'operator-unit',providerConfirmed:true,cabinetVerified:true};
 assert.equal((await f.call('POST','/payment/recover',e,a.cookie,id)).statusCode,404);
 assert.equal((await f.call('GET','/workspace',null,a.cookie,id)).statusCode,403);
 const ledger=createLiveLedger({repo:f.repo,merchant:cfg.merchant,now:()=>clock});
 const preview=await ledger.previewRecovery(e);assert.ok(preview.version);
 assert.equal((await ledger.recoverConfirmedPayment(e,preview.version)).recorded,true);
 const session=await f.call('GET','/session',null,a.cookie,id);assert.equal(session.data.account.workspaceAllowed,true);
 assert.equal(session.data.account.livePayment.status,'paid');assert.equal(session.data.account.livePayment.history.length,1);
 assert.ok(!JSON.stringify(session.data).includes(e.decisionId)&&!JSON.stringify(session.data).includes(e.operatorId));
 assert.equal((await f.call('GET','/workspace',null,a.cookie,id)).statusCode,200);
});
