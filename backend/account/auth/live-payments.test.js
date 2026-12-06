'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createLivePayments,liveConfigFromEnv,WARNING_VERSION,MARKER}=require('./live-payments');
const {signature,DAY}=require('../payment-core');
const ORIGIN='https://slimsprint.ru', key='user:'+'a'.repeat(64),id='test-user',now=1700000000000;
const config={merchant:'synthetic-store',password1:'unit-only-robokassa-live-first',password2:'unit-only-robokassa-live-second',algorithm:'sha256',checkoutEnabled:true};
const ack=previousPaidInvoice=>({warningVersion:WARNING_VERSION,acknowledged:true,previousPaidInvoice});
function fixture(c=config){
 const rows=new Map([[key,{version:1,value:{id,email:'a@example.test',generation:'unit',verified:true,accessUntil:null}}]]);
 let invoice=100000000000000,clock=now;
 const repo={async get(k){const r=rows.get(k);return r&&structuredClone(r)},async cas(k,v,value){if((rows.get(k)?.version||0)!==v)return false;rows.set(k,{version:v+1,value:structuredClone(value)});return true;}};
 const build=(cfg=c,origin=ORIGIN,demo=false)=>createLivePayments({repo,config:cfg,origin,demo,now:()=>clock,newInvoice:()=>String(invoice++)});
 const payments=build(),context=async()=>({userKey:key,user:await repo.get(key)});
 const callback=(inv,options={})=>{const sum=options.sum||'799.000000',marker=options.marker||MARKER;const data={OutSum:sum,InvId:inv,Shp_mode:marker,SignatureValue:options.signature||signature([sum,inv,config.password2,'Shp_mode='+marker].join(':'),'sha256'),...(options.test?{IsTest:'1'}:{})};return {httpMethod:'POST',body:new URLSearchParams(data).toString()+(options.extra||'')};};
 const h={'content-type':'application/x-www-form-urlencoded'};
 return {repo,build,payments,context,callback,h,read:async()=>(await repo.get(key)).value,advance:ms=>clock+=ms};
}
test('live mode requires explicit production origin, separate credentials and launch flags',()=>{
 const f=fixture();assert.equal(f.build(config,'https://stage.slimsprint.ru',true),null);assert.equal(f.build(config,ORIGIN,true),null);
 assert.equal(f.build({...config,password2:config.password1}),null);
 assert.equal(liveConfigFromEnv({ROBOKASSA_TEST_ENABLED:'1'}),null);
 assert.equal(liveConfigFromEnv({ROBOKASSA_LIVE_CONFIGURED:'1',ROBOKASSA_LIVE_CHECKOUT_ENABLED:'1'}).checkoutEnabled,false);
});
test('checkout is server-priced, bound to verified user, explicit consent, and returns same pending invoice',async()=>{
 const f=fixture(),p=f.payments,ctx=await f.context();assert.equal((await p.checkout(ctx,{...ack(null),amount:1})).error,'payment_ack');
 assert.equal((await p.checkout(ctx,{...ack(null),acknowledged:false})).error,'payment_ack');
 const [a,b]=await Promise.all([p.checkout(ctx,ack(null)),p.checkout(ctx,ack(null))]);
 assert.equal(a.invoice,b.invoice);assert.equal(a.test,false);const u=new URL(a.url);
 assert.equal(u.searchParams.get('IsTest'),'0');assert.equal(u.searchParams.get('OutSum'),'799.00');
 assert.equal(u.searchParams.get('SignatureValue'),signature([config.merchant,'799.00',a.invoice,config.password1,'Shp_mode='+MARKER].join(':'),'sha256'));
 assert.equal((await f.read()).accessUntil,null);assert.equal(p.publicStatus(await f.read()).status,'pending');
});
test('reject forged, wrong amount, test, duplicated and unknown invoices; grant atomically once',async()=>{
 const f=fixture(),p=f.payments,a=await p.checkout(await f.context(),ack(null));
 for(const opts of [{signature:'a'.repeat(64)},{sum:'798.00'},{test:true},{marker:'slimsprint-stage-v1'},{extra:'&InvId=1'}]){
  assert.equal((await p.result(f.callback(a.invoice,opts),f.h)).status,400);
 }
 assert.equal((await p.result(f.callback('999999999999999'),f.h)).status,400);
 assert.equal((await p.result(f.callback(a.invoice),{...f.h,origin:ORIGIN})).status,400);
 const outcomes=await Promise.all([p.result(f.callback(a.invoice),f.h),p.result(f.callback(a.invoice),f.h)]);assert.ok(outcomes.every(x=>x.text==='OK'+a.invoice));
 assert.equal((await f.read()).accessUntil,now+30*DAY);
 assert.equal((await p.checkout(await f.context(),ack(null))).error,'conflict');
 const next=await p.checkout(await f.context(),ack(a.invoice));assert.notEqual(next.invoice,a.invoice);
 assert.equal((await p.result(f.callback(next.invoice),f.h)).status,200);
 assert.equal((await f.read()).accessUntil,now+60*DAY);
 assert.equal((await p.result(f.callback(a.invoice),f.h)).status,200);
 assert.equal((await f.read()).accessUntil,now+60*DAY);
 assert.equal(p.publicStatus(await f.read()).history.length,2);
});
test('checkout kill switch blocks new invoices without blocking an in-flight signed confirmation',async()=>{
 const f=fixture(),a=await f.payments.checkout(await f.context(),ack(null)),paused=f.build({...config,checkoutEnabled:false});
 assert.equal((await paused.checkout(await f.context(),ack(null))).error,'payment_unavailable');
 assert.equal(paused.publicStatus(await f.read()).status,'pending');
 assert.equal((await paused.result(f.callback(a.invoice),f.h)).status,200);
 assert.equal((await f.read()).accessUntil,now+30*DAY);
});
