'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createLivePayments,liveConfigFromEnv,WARNING_VERSION,MARKER}=require('./live-payments');
const {signature,DAY}=require('../payment-core');
const ORIGIN='https://slimsprint.ru', key='user:'+'a'.repeat(64),id='test-user',now=1700000000000;
const config={merchant:'synthetic-store',password1:'unit-only-robokassa-live-first',password2:'unit-only-robokassa-live-second',algorithm:'sha256',checkoutEnabled:true};
const ack=(previousPaidInvoice,previousInvoice=previousPaidInvoice)=>({warningVersion:WARNING_VERSION,acknowledged:true,previousPaidInvoice,previousInvoice});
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
const refundEvidence=(invoice,n=1,overrides={})=>({invoice,requestId:'11111111-2222-4333-8444-'+String(n).padStart(12,'0'),decisionId:'22222222-3333-4444-8555-'+String(n).padStart(12,'0'),operatorId:'operator-unit',amount:79900,terminateOrder:true,providerStatus:'finished',originalInvoiceVerified:true,...overrides});
async function pay(f,previous=null){const a=await f.payments.checkout(await f.context(),ack(previous));assert.ok(a.invoice);assert.equal((await f.payments.result(f.callback(a.invoice),f.h)).status,200);return a.invoice;}
test('full confirmed refund closes only its order and signed duplicate cannot restore access',async()=>{
 const f=fixture(),i=await pay(f),e=refundEvidence(i);
 f.advance(10*DAY);assert.equal((await f.payments.recordConfirmedRefund(e)).recorded,true);
 assert.equal((await f.read()).accessUntil,null);
 const h=f.payments.publicStatus(await f.read()).history[0];assert.equal(h.refundedAmount,79900);assert.equal(h.terminated,true);
 assert.equal((await f.payments.recordConfirmedRefund(e)).duplicate,true);
 assert.equal((await f.payments.result(f.callback(i),f.h)).status,200);assert.equal((await f.read()).accessUntil,null);
 const next=await pay(f,i);assert.notEqual(next,i);assert.equal((await f.read()).accessUntil,now+40*DAY);
});
test('refunding current first order preserves all unused days of later paid renewals',async()=>{
 const f=fixture(),a=await pay(f),b=await pay(f,a),c=await pay(f,b);f.advance(10*DAY);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(a))).accessUntil,now+70*DAY);
 let u=await f.read();assert.equal(u.livePayments[1].effectiveStart,now+10*DAY);assert.equal(u.livePayments[1].effectiveEnd,now+40*DAY);
 assert.equal(u.livePayments[2].effectiveStart,now+40*DAY);assert.equal(u.livePayments[2].effectiveEnd,now+70*DAY);
 assert.equal(u.livePayments[2].accessUntil,now+90*DAY);
 f.advance(5*DAY);assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(b,2))).accessUntil,now+45*DAY);
 u=await f.read();assert.equal(u.livePayments[2].effectiveStart,now+15*DAY);assert.equal(u.livePayments[2].effectiveEnd,now+45*DAY);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(c,3))).accessUntil,null);
});
test('refunding queued renewal does not cut current access or another queued order',async()=>{
 const f=fixture(),a=await pay(f),b=await pay(f,a);await pay(f,b);f.advance(7*DAY);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(b))).accessUntil,now+60*DAY);
 const u=await f.read();assert.equal(u.livePayments[0].accessUntil,now+30*DAY);assert.equal(u.livePayments[0].effectiveStart,undefined);
 assert.equal(u.livePayments[2].effectiveStart,now+30*DAY);assert.equal(u.livePayments[2].effectiveEnd,now+60*DAY);
});
test('refunding expired period does not reduce a currently paid later period',async()=>{
 const f=fixture(),a=await pay(f);await pay(f,a);f.advance(40*DAY);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(a))).accessUntil,now+60*DAY);
});
test('partial returns require explicit termination; total never exceeds original amount',async()=>{
 const f=fixture(),a=await pay(f);
 const first=refundEvidence(a,1,{amount:20000,terminateOrder:false});
 assert.equal((await f.payments.recordConfirmedRefund(first)).accessUntil,now+30*DAY);
 let h=f.payments.publicStatus(await f.read()).history[0];assert.equal(h.refundedAmount,20000);assert.equal(h.terminated,false);
 for(const e of [refundEvidence(a,2,{amount:60000}),refundEvidence(a,2,{amount:59900,terminateOrder:false}),{...first,amount:10000},refundEvidence(a,3,{providerStatus:'processing'}),refundEvidence(a,3,{originalInvoiceVerified:false})])assert.ok((await f.payments.recordConfirmedRefund(e)).error);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(a,2,{amount:59900}))).accessUntil,null);
 h=f.payments.publicStatus(await f.read()).history[0];assert.equal(h.refundedAmount,79900);assert.equal(h.terminated,true);
 assert.ok((await f.payments.recordConfirmedRefund(refundEvidence(a,3,{amount:1,terminateOrder:false}))).error);
});
test('partial refund may terminate only its contract; later financial balance refund cannot reopen it',async()=>{
 const f=fixture(),a=await pay(f);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(a,1,{amount:39900}))).accessUntil,null);
 assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(a,2,{amount:40000,terminateOrder:false}))).accessUntil,null);
 assert.equal(f.payments.publicStatus(await f.read()).history[0].refundedAmount,79900);
});
test('concurrent retries record exactly once and cannot bind same provider request to another invoice',async()=>{
 const f=fixture(),a=await pay(f),b=await pay(f,a),e=refundEvidence(a);
 const outcomes=await Promise.all([f.payments.recordConfirmedRefund(e),f.payments.recordConfirmedRefund(e)]);
 assert.equal(outcomes.filter(x=>x.recorded&&!x.duplicate).length,1);assert.equal(outcomes.filter(x=>x.duplicate).length,1);
 assert.ok((await f.payments.recordConfirmedRefund({...e,invoice:b})).error);
 assert.equal((await f.read()).accessUntil,now+30*DAY);
});
test('refund racing with a legitimate payment confirmation preserves second purchase',async()=>{
 const f=fixture(),a=await pay(f),b=await f.payments.checkout(await f.context(),ack(a));f.advance(5*DAY);
 const [r,p]=await Promise.all([f.payments.recordConfirmedRefund(refundEvidence(a)),f.payments.result(f.callback(b.invoice),f.h)]);
 assert.equal(r.recorded,true);assert.equal(p.status,200);assert.equal((await f.read()).accessUntil,now+35*DAY);
 assert.equal((await f.payments.result(f.callback(a),f.h)).status,200);assert.equal((await f.read()).accessUntil,now+35*DAY);
});
test('unexplained baseline access is never silently revoked',async()=>{
 const f=fixture();let row=await f.repo.get(key);await f.repo.cas(key,row.version,{...row.value,accessUntil:now+5*DAY});
 const a=await pay(f),before=await f.read();assert.equal((await f.payments.recordConfirmedRefund(refundEvidence(a))).error,'unexplained_base_period');
 assert.deepEqual(await f.read(),before);
});
test('refund index reservation recovers on exact retry after account CAS contention',async()=>{
 const f=fixture(),a=await pay(f),e=refundEvidence(a),cas=f.repo.cas;
 f.repo.cas=async(k,...rest)=>k===key?false:cas(k,...rest);
 assert.equal((await f.payments.recordConfirmedRefund(e)).error,'conflict');assert.equal((await f.read()).accessUntil,now+30*DAY);
 f.repo.cas=cas;assert.equal((await f.payments.recordConfirmedRefund(e)).recorded,true);assert.equal((await f.read()).accessUntil,null);
});
const closureEvidence=invoice=>({invoice,decisionId:'33333333-4444-4555-8666-777777777777',operatorId:'operator-unit',providerState:10,permanentlyUnpayable:true,noFundsConfirmed:true});
function ledgerFor(f){return require('./live-refund-ledger').createLiveLedger({repo:f.repo,merchant:config.merchant,now:()=>now});}
async function close(f,invoice){const l=ledgerFor(f),e=closureEvidence(invoice),p=await l.previewClosure(e);assert.equal(p.status,'pending');return l.recordConfirmedClosure(e,p.version);}
test('confirmed closure permits a new purchase only with refreshed invoice consent; no access change',async()=>{
 const f=fixture(),p=f.payments,paid=await pay(f),a=await p.checkout(await f.context(),ack(paid));
 const before=await f.read();assert.equal((await close(f,a.invoice)).recorded,true);
 const status=p.publicStatus(await f.read());assert.equal(status.status,'closed');assert.equal(status.invoice,a.invoice);assert.equal(status.previousPaidInvoice,paid);assert.equal(status.accessUntil,before.accessUntil);
 assert.equal((await p.checkout(await f.context(),ack(paid))).error,'conflict');
 const next=await p.checkout(await f.context(),ack(paid,a.invoice));assert.notEqual(next.invoice,a.invoice);assert.ok(next.invoice);
 assert.equal((await p.checkout(await f.context(),ack(paid,next.invoice))).invoice,next.invoice);
 assert.equal((await f.read()).accessUntil,before.accessUntil);
 assert.ok(await f.repo.get('payment:live:'+a.invoice));
 assert.equal((await ledgerFor(f).recordConfirmedClosure(closureEvidence(a.invoice),1)).duplicate,true);
});
test('late signed payment for closed invoice is honored once even after replacement settles; newest settlement guards stale checkout',async()=>{
 const f=fixture(),p=f.payments,a=await p.checkout(await f.context(),ack(null));
 await close(f,a.invoice);
 const b=await p.checkout(await f.context(),ack(null,a.invoice));
 assert.equal((await p.result(f.callback(b.invoice),f.h)).status,200);
 assert.equal((await p.result(f.callback(a.invoice),f.h)).status,200);
 const u=await f.read(),s=p.publicStatus(u);
 assert.equal(u.accessUntil,now+60*DAY);assert.equal(s.previousPaidInvoice,a.invoice);
 assert.deepEqual(s.history.map(o=>o.invoice),[a.invoice,b.invoice]);assert.equal(u.livePayments.at(-1).closure.method,'provider_confirmed_closure');
 assert.equal((await p.checkout(await f.context(),ack(b.invoice))).error,'conflict');
 assert.equal((await p.result(f.callback(a.invoice),f.h)).status,200);assert.equal((await f.read()).accessUntil,now+60*DAY);
});
test('closure rejects incomplete evidence, stale revision, paid order and racing callback',async()=>{
 const f=fixture(),l=ledgerFor(f),a=await f.payments.checkout(await f.context(),ack(null)),e=closureEvidence(a.invoice);
 for(const change of [{providerState:60},{permanentlyUnpayable:false},{noFundsConfirmed:false},{operatorId:''}])assert.equal((await l.previewClosure({...e,...change})).error,'invalid_closure');
 const preview=await l.previewClosure(e);assert.equal((await l.recordConfirmedClosure(e,preview.version-1)).error,'preview_stale');
 const [closed,paid]=await Promise.all([l.recordConfirmedClosure(e,preview.version),f.payments.result(f.callback(a.invoice),f.h)]);
 assert.equal(paid.status,200);assert.ok(closed.recorded||closed.error==='conflict'||closed.error==='already_paid');
 assert.equal((await f.read()).accessUntil,now+30*DAY);assert.equal((await l.previewClosure(e)).error,'already_paid');
});
test('late payment while replacement pending does not replace or lose that pending invoice',async()=>{
 const f=fixture(),p=f.payments,a=await p.checkout(await f.context(),ack(null));await close(f,a.invoice);
 const b=await p.checkout(await f.context(),ack(null,a.invoice));await p.result(f.callback(a.invoice),f.h);
 const s=p.publicStatus(await f.read());assert.equal(s.status,'pending');assert.equal(s.invoice,b.invoice);assert.equal(s.previousPaidInvoice,a.invoice);
 assert.equal((await p.checkout(await f.context(),ack(null,b.invoice))).error,'conflict');
 assert.equal((await p.checkout(await f.context(),ack(a.invoice,b.invoice))).invoice,b.invoice);
 await p.result(f.callback(b.invoice),f.h);assert.equal((await f.read()).accessUntil,now+60*DAY);
});
