'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),N=require('./notifications'),{emailOf}=require('./core'),{createWorker}=require('./mail-worker');
const id='11111111-2222-4333-8444-555555555555',userKey='user:'+'a'.repeat(64),now=Date.parse('2026-12-01T05:00:00Z'),start='2026-12-01',x={id:1,scale:1},prefs={...N.empty(),enabled:true,meal:true,weekly:true,zone:'Europe/Moscow'};
function fixture(marked=false){const rows=new Map(),mail=[],repo={async get(k){return structuredClone(rows.get(k)||null)},async cas(k,v,value){if((rows.get(k)?.version||0)!==v)return false;rows.set(k,{version:v+1,value:structuredClone(value)});return true;}};
 rows.set(N.REG,{version:1,value:{[id]:{...prefs,userKey,revision:1}}});rows.set(userKey,{version:1,value:{id,email:'a@example.test',verified:true,password:'hash'}});rows.set('workspace:'+id,{version:1,value:{startDate:start,profile:{},diary:{plans:{0:{days:[[x],[],[],[],[],[],[]]}},checks:marked?{'0:0:0:1:1.00000':true}:{}}}});
 const run=(time=now)=>N.tick({repo,mailer:{send:async m=>mail.push(m)},now:time,demo:true,emailOf});return {rows,repo,mail,run}}
test('timezone is local and DST aware; invalid or arbitrary addresses rejected',()=>{assert.deepEqual(N.local(now,'Europe/Moscow'),{date:start,minute:480});assert.equal(N.local(Date.parse('2026-07-01T07:00:00Z'),'Europe/Berlin').minute,540);assert.equal(N.validPrefs({...prefs,zone:'bad'}),false);assert.equal(N.validPrefs({...prefs,email:'attacker@example.test'}),false);assert.equal(N.validPrefs({...prefs,times:['25:00']}),false)});
test('concurrent timer invocations claim a slot at most once and expose no diary data in queue',async()=>{const f=fixture();await Promise.all([f.run(),f.run()]);await f.run(now+5*60000);assert.equal(f.mail.length,1);assert.equal(f.mail[0].kind,'reminder');assert.equal(f.mail[0].email,'a@example.test');assert.deepEqual(Object.keys(f.mail[0]).sort(),['actionToken','email','expiresAt','kind','messageId']);assert.equal(f.rows.get(N.HEART).value.at,now+5*60000)});
test('marked, opted-out, unverified, missing profile, and out-of-window never enqueue',async()=>{const f=fixture(true);await f.run();assert.equal(f.mail.length,0);const g=fixture();g.rows.get(N.REG).value[id].enabled=false;await g.run();assert.equal(g.mail.length,0);const h=fixture();h.rows.get(userKey).value.verified=false;await h.run();assert.equal(h.mail.length,0);const j=fixture();j.rows.get('workspace:'+id).value.profile=null;await j.run();assert.equal(j.mail.length,0);const k=fixture();await k.run(now+20*60000);assert.equal(k.mail.length,0)});
test('weekly report notice only on following day with plan, not future or arbitrary dates',()=>{const f=fixture(),w=f.rows.get('workspace:'+id).value;assert.deepEqual(N.due(prefs,w,'2026-12-08',1140),['weekly0']);assert.deepEqual(N.due(prefs,w,'2026-12-09',1140),[]);assert.deepEqual(N.due(prefs,w,'2026-11-30',480),[])});
test('timer envelope strict with no HTTP metadata, stage-only',async()=>{const e={messages:[{event_metadata:{event_type:'yandex.cloud.events.serverless.triggers.TimerMessage',folder_id:'b1gg0r73rbon92200col'},details:{payload:'slimsprint-stage-reminders-v1',trigger_id:N.TRIGGER_ID}}]};assert.equal(N.isTimer(e),true);assert.equal(N.isTimer({...e,httpMethod:'POST'}),false);assert.equal(N.isTimer({messages:[{...e.messages[0],details:{payload:'wrong'}}]}),false);await assert.rejects(N.tick({demo:false}),/Stage only/)});
test('mail worker accepts only stage reminder with verified format, neutral content and expiry',async()=>{const f=fixture();await f.run();const sent=[],message=f.mail[0],event=m=>({messages:[{details:{message:{body:JSON.stringify(m)}}}]}),worker=createWorker({transport:{sendMail:async m=>sent.push(m)},from:'noreply@slimsprint.ru',origin:'https://stage.slimsprint.ru',now:()=>now});await worker(event(message));assert.equal(sent.length,1);assert.equal(sent[0].to,'a@example.test');assert.match(sent[0].text,/отключите email-напоминания/);assert.match(sent[0].html,/Открыть личный кабинет/);assert.match(sent[0].html,/https:\/\/stage\.slimsprint\.ru\/account\//);assert.doesNotMatch(sent[0].html,/<img|<script/i);assert.doesNotMatch(sent[0].text,/вес|калори|токен/);await worker(event({...message,expiresAt:now-1}));assert.equal(sent.length,1);await assert.rejects(worker(event({...message,messageId:'bad'})));const production=createWorker({transport:{sendMail:async m=>sent.push(m)},from:'noreply@slimsprint.ru',origin:'https://slimsprint.ru',now:()=>now});await assert.rejects(production(event(message)));assert.equal(sent.length,1)});

test('direct timer accepts platform metadata, rejects HTTP and mismatched trigger; observation contains only booleans and status',async()=>{
 const e={messages:[{event_metadata:{event_type:'yandex.cloud.events.serverless.triggers.TimerMessage',folder_id:'b1gg0r73rbon92200col'},details:{payload:'slimsprint-stage-reminders-v1',trigger_id:N.TRIGGER_ID}}],platformMetadata:{x:'not stored'}};
 assert.equal(N.isTimer(e),true);assert.equal(N.isTimer({...e,headers:{}}),false);assert.equal(N.isTimer({...e,body:'{}'}),false);
 const f=fixture();let calls=0;
 const rejected={messages:[{...e.messages[0],details:{...e.messages[0].details,trigger_id:'wrong'}}]};
 assert.equal(await N.runTimer({repo:f.repo,event:rejected,tick:async()=>{calls++}}),false);assert.equal(calls,0);assert.equal(f.rows.get(N.OBS).value.outcome,'rejected');
 await N.runTimer({repo:f.repo,event:e,tick:async()=>{calls++;return {queued:0,failed:0}}});assert.equal(calls,1);
 const d=f.rows.get(N.OBS).value;assert.equal(d.outcome,'completed');assert.equal(d.matched,true);assert.doesNotMatch(JSON.stringify(d),/not stored|slimsprint-stage-reminders-v1/);
 await assert.rejects(N.runTimer({repo:f.repo,event:e,tick:async()=>{throw Error('test')}}));assert.equal(f.rows.get(N.OBS).value.outcome,'failed');
});


test('quick action is scoped, hashed, expires, and cannot replay after an undo',async()=>{
 const f=fixture();await f.run();const t=f.mail[0].actionToken;assert.match(t,/^[A-Za-z0-9_-]{43}$/);assert.ok(!JSON.stringify([...f.rows]).includes(t));
 const key='workspace:'+id,check='0:0:0:1:1.00000';
 assert.equal(f.rows.get(key).value.diary.checks[check],undefined);
 const result=await N.completeAction(f.repo,t,now,()=>true);assert.deepEqual(result,{ok:true,already:false});
 assert.equal(f.rows.get(key).value.diary.checks[check],true);assert.equal(f.rows.get(key).version,2);
 delete f.rows.get(key).value.diary.checks[check];
 assert.deepEqual(await N.completeAction(f.repo,t,now,()=>true),{ok:true,already:true});assert.equal(f.rows.get(key).value.diary.checks[check],undefined);
 const expired=fixture();await expired.run();assert.deepEqual(await N.completeAction(expired.repo,expired.mail[0].actionToken,now+86400000,()=>true),{error:'invalid_link'});
 const changed=fixture();await changed.run();changed.rows.get(key).value.diary.plans[0].days[0][0]={id:2,scale:1};assert.equal((await N.completeAction(changed.repo,changed.mail[0].actionToken,now,()=>true)).error,'invalid_link');
 const off=fixture();await off.run();off.rows.get(N.REG).value[id].enabled=false;assert.equal((await N.completeAction(off.repo,off.mail[0].actionToken,now,()=>true)).error,'invalid_link');
 const discarded=fixture();await discarded.run();discarded.rows.get(key).value.diary.prepared={'[0,0,0,0,1,1,1]':{discarded:1}};assert.equal((await N.completeAction(discarded.repo,discarded.mail[0].actionToken,now,()=>true)).error,'portion_unavailable');
 const concurrent=fixture();await concurrent.run();await Promise.all([N.completeAction(concurrent.repo,concurrent.mail[0].actionToken,now,()=>true),N.completeAction(concurrent.repo,concurrent.mail[0].actionToken,now,()=>true)]);assert.equal(concurrent.rows.get(key).version,2);
});
test('quick action HTTP requires explicit POST, correct origin, no session and cannot be forged',async()=>{
 const f=fixture(),{createHandler}=require('./core');await f.run();const token=f.mail[0].actionToken;
 const w=f.rows.get('workspace:'+id).value;w.profile=null;w.diary={version:2,checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[],plans:{0:{k:1556.6,m:3,blocked:[],pref:'',freeDay:'6',freeSlot:'2',days:Array.from({length:7},(_,i)=>[{id:1,scale:1},{id:18,scale:1},i===6?{free:true,k:530.8}:{id:18,scale:1}])}}};
 const handler=createHandler({repo:f.repo,mailer:{},validDiary:require('../../smart-cooking/core').validState,secret:'test-only-not-deployed-secret-123456',origin:'https://stage.slimsprint.ru',demo:true,now:()=>now});
 const request=(method,origin='https://stage.slimsprint.ru',t=token)=>handler({httpMethod:method,path:'/verify',headers:{Origin:origin,'X-SS-Request':'1','Content-Type':'application/json'},body:JSON.stringify({action:'meal-reminder',token:t})});
 const before=structuredClone([...f.rows]);
 for(const m of ['GET','HEAD','OPTIONS'])await request(m);
 assert.deepEqual([...f.rows],before);
 assert.equal((await request('POST','https://evil.example')).statusCode,403);
 assert.equal((await request('POST','https://stage.slimsprint.ru','A'.repeat(43))).statusCode,400);
 // Real workspace validator accepts the scoped update; no session is issued.
 const r=await request('POST');assert.equal(r.statusCode,200);assert.equal(r.headers['Set-Cookie'],undefined);
 assert.equal(f.rows.get('workspace:'+id).version,2);assert.equal(f.rows.get('workspace:'+id).value.diary.checks['0:0:0:1:1.00000'],true);
});

test('new restrictions suppress meal notifications and invalidate previously issued meal links',async()=>{
 const ingredient=require('./catalog.json')[1].ingredients[0],f=fixture(),key='workspace:'+id;
 await f.run();const token=f.mail[0].actionToken;
 f.rows.get(key).value.diary.restrictions=[ingredient];
 assert.equal((await N.completeAction(f.repo,token,now,()=>true)).error,'invalid_link');
 const g=fixture();g.rows.get(key).value.diary.restrictions=[ingredient];await g.run();assert.equal(g.mail.length,0);
});
