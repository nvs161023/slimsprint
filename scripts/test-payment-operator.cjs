'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {argsOf,configOf,runOperation}=require('./payment-operator.cjs');
const {createLiveLedger}=require('../backend/account/auth/live-refund-ledger');
const {DAY}=require('../backend/account/payment-core');
const invoice='100000000000001',requestId='11111111-2222-4333-8444-555555555555',decisionId='22222222-3333-4444-8555-666666666666',actor='operator-unit',now=1700000000000;
const key='user:'+'a'.repeat(64),merchant='slimsprint.ru';
function fixture(mode='--apply-confirmed-refund',options={}){
 const row={id:'synthetic-user',verified:true,accessUntil:now+30*DAY,livePayments:[{mode:'live',invoice,merchant,amount:79900,warningVersion:'live-payment-v1',createdAt:now,paidAt:now,status:'paid',accessUntil:now+30*DAY}]};
 const rows=new Map([[key,{version:1,value:row}],['payment:live:'+invoice,{version:1,value:{mode:'live',merchant,invoice,amount:79900,userKey:key,userId:row.id}}]]);
 let writes=0,clock=now,payReads=0,refundReads=0,consents=0;
 const repo={async get(k){return structuredClone(rows.get(k)||null)},async cas(k,v,value){if((rows.get(k)?.version||0)!==v)return false;writes++;rows.set(k,{version:v+1,value:structuredClone(value)});return true;}};
 const ledger=createLiveLedger({repo,merchant,now:()=>clock});
 const args=argsOf([mode,'refund',invoice,requestId,'79900',decisionId,'terminate'],actor);
 const payment={invoice,local_status:'paid',finding:'payment_status_matches',provider_state:100,result_code:0,provider_out_kopecks:79900,amount_matches:true,currency_matches:true,live_marker_matches:true,changes_made:false};
 const refund={request_id:requestId,expected_kopecks:79900,finding:'provider_refund_finished',changes_made:false};
 const previews=[];
 const run=overrides=>runOperation({args,ledger,canWrite:true,now:()=>clock,verifyPayment:async()=>{payReads++;return payment},verifyRefund:async()=>{refundReads++;return refund},confirm:async()=>{consents++;return true},report:v=>previews.push(v),...options,...overrides});
 return {rows,repo,ledger,args,run,previews,payment,refund,counts:()=>({writes,payReads,refundReads,consents}),advance:t=>clock+=t};
}
test('configuration is explicit and refuses ambient stage, arbitrary endpoint or wrong database',()=>{
 const env={SLIMSPRINT_OPERATOR_ENV:'production',SLIMSPRINT_OPERATOR_ID:actor,SLIMSPRINT_OPERATOR_YDB_ENDPOINT:'https://docapi.serverless.yandexcloud.net/ru-central1/b1synthetic1234/etnsynthetic1234',SLIMSPRINT_OPERATOR_DATABASE_ID:'etnsynthetic1234',SLIMSPRINT_OPERATOR_YDB_TABLE:'accounts_prod',SLIMSPRINT_OPERATOR_ACCESS_KEY_ID:'fixture',SLIMSPRINT_OPERATOR_SECRET_ACCESS_KEY:'fixture',SLIMSPRINT_OPERATOR_ROBOKASSA_PASSWORD2:'synthetic-password2'};
 assert.ok(configOf(env));assert.equal(configOf({}),null);
 for(const changes of [{SLIMSPRINT_OPERATOR_ENV:'stage'},{SLIMSPRINT_OPERATOR_YDB_TABLE:'accounts_stage'},{SLIMSPRINT_OPERATOR_DATABASE_ID:'different'},{SLIMSPRINT_OPERATOR_YDB_ENDPOINT:'https://example.test/ru-central1/b1synthetic1234/etnsynthetic1234'},{SLIMSPRINT_OPERATOR_ACCESS_KEY_ID:''}])assert.equal(configOf({...env,...changes}),null);
 assert.equal(argsOf(['refund',invoice],actor),null);assert.equal(argsOf(['--live-read-only','refund',invoice,requestId,'79901',decisionId,'terminate'],actor),null);
});
test('inspection only reads exact invoice; no PII, secret or writes',async()=>{
 const f=fixture(),args=argsOf(['--live-read-only','inspect',invoice],actor);
 const r=await f.run({args});assert.equal(r.local.status,'paid');assert.equal(r.providerFinding,'payment_status_matches');assert.equal(f.counts().writes,0);assert.ok(!JSON.stringify(r).includes('synthetic-user'));assert.ok(!JSON.stringify(r).includes(key));
});
test('read-only refund preview projects access without any write',async()=>{
 const f=fixture('--live-read-only');const r=await f.run();
 assert.equal(r.previewOnly,true);assert.equal(r.afterAccessUntil,null);assert.equal(r.afterRefundedAmount,79900);assert.equal(f.counts().writes,0);
 assert.equal(f.rows.get(key).value.accessUntil,now+30*DAY);
});
test('only explicit apply with both confirmations and fresh provider reads records once',async()=>{
 const f=fixture(),r=await f.run();assert.equal(r.recorded,true);assert.equal(r.changesMade,true);
 assert.deepEqual(f.counts(),{writes:2,payReads:2,refundReads:2,consents:2});assert.equal(f.rows.get(key).value.accessUntil,null);
 const replay=await f.run();assert.equal(replay.duplicate,true);assert.equal(f.counts().writes,2);
});
test('bad payment/refund evidence and wrong request id cannot write',async()=>{
 for(const kind of ['payment','refund','wrong-id','wrong-amount','missing-marker']){
  const f=fixture();
  const overrides=kind==='payment'?{verifyPayment:async()=>({...f.payment,provider_state:50})}:kind==='refund'?{verifyRefund:async()=>({...f.refund,finding:'refund_processing_do_not_resubmit'})}:kind==='wrong-id'?{verifyRefund:async()=>({...f.refund,request_id:decisionId})}:kind==='wrong-amount'?{verifyRefund:async()=>({...f.refund,expected_kopecks:1})}:{verifyPayment:async()=>({...f.payment,live_marker_matches:false})};
  assert.equal((await f.run(overrides)).error,'provider_not_confirmed');assert.equal(f.counts().writes,0);
 }
});
test('operator must explicitly attest link and separately confirm write; write kill switch',async()=>{
 for(const [overrides,error] of [[{confirm:async()=>false},'binding_not_confirmed'],[{confirm:async(p)=>p.startsWith('Сверьте')},'write_not_confirmed'],[{canWrite:false},'write_disabled']]){
  const f=fixture();assert.equal((await f.run(overrides)).error,error);assert.equal(f.counts().writes,0);
 }
});
test('changed provider response after preview blocks write',async()=>{
 const f=fixture();let calls=0;
 const r=await f.run({verifyRefund:async()=>++calls===1?f.refund:{...f.refund,finding:'refund_canceled_review_required'}});
 assert.equal(r.error,'provider_changed');assert.equal(f.counts().writes,0);
});
test('stale preview rejects competing account change without reservation',async()=>{
 const f=fixture();let n=0;
 const r=await f.run({confirm:async()=>{if(++n===2){const row=await f.repo.get(key);await f.repo.cas(key,row.version,{...row.value,name:'updated'});}return true;}});
 assert.equal(r.error,'preview_stale');assert.equal(f.counts().writes,1);assert.equal(f.rows.has('refund:live:'+requestId),false);
});
test('expired preview cannot record',async()=>{
 const f=fixture();let n=0;
 const r=await f.run({confirm:async()=>{if(++n===2)f.advance(301000);return true;}});
 assert.equal(r.error,'preview_expired');assert.equal(f.counts().writes,0);
});
test('uncertain write is reported unknown, not as false failure; exact retry recovers',async()=>{
 const f=fixture();const real=f.ledger.recordConfirmedRefund;
 const r=await f.run({ledger:{...f.ledger,recordConfirmedRefund:async(...a)=>{await real(...a);throw Error('uncertain response')}}});
 assert.equal(r.changesMade,'unknown');assert.equal(f.rows.get(key).value.accessUntil,null);
 assert.equal((await f.run()).duplicate,true);assert.equal(f.counts().writes,2);
});
test('provider refund request cannot be reused for a different account',async()=>{
 const f=fixture();assert.equal((await f.run()).recorded,true);
 const other='100000000000002',otherKey='user:'+'b'.repeat(64),old=f.rows.get(key).value;
 f.rows.set(otherKey,{version:1,value:{...old,id:'other-user',accessUntil:now+30*DAY,livePayments:[{...old.livePayments[0],invoice:other,refunds:[]}]}});f.rows.set('payment:live:'+other,{version:1,value:{mode:'live',merchant,invoice:other,amount:79900,userKey:otherKey,userId:'other-user'}});
 const args={...f.args,invoice:other,e:{...f.args.e,invoice:other}};
 const r=await f.run({args,verifyPayment:async()=>({...f.payment,invoice:other})});assert.equal(r.error,'refund_id_conflict');assert.equal(f.rows.get(otherKey).value.accessUntil,now+30*DAY);
});
function recoveryFixture(mode='--apply-confirmed-payment'){
 const f=fixture(),row=f.rows.get(key).value,o=row.livePayments[0];
 delete o.paidAt;delete o.accessUntil;o.status='pending';row.accessUntil=null;
 const args=argsOf([mode,'recover',invoice,decisionId],actor);
 const payment={...f.payment,local_status:'pending',finding:'provider_paid_local_pending'};
 const run=(overrides={})=>f.run({args,verifyPayment:async(inv,status)=>status==='paid'?f.payment:payment,...overrides});
 return {...f,args,pendingPayment:payment,run};
}
test('missing callback recovery preview is read only and displays full period from activation',async()=>{
 const f=recoveryFixture('--live-read-only');f.advance(4*DAY);
 const r=await f.run();assert.equal(r.previewOnly,true);assert.equal(r.afterAccessUntil,now+34*DAY);
 assert.equal(f.counts().writes,0);assert.equal(f.rows.get(key).value.accessUntil,null);
});
test('confirmed recovery records one period and private audit reason; retry is idempotent',async()=>{
 const f=recoveryFixture(),r=await f.run();assert.equal(r.recorded,true);assert.equal(r.accessUntil,now+30*DAY);assert.equal(f.counts().writes,1);
 const o=f.rows.get(key).value.livePayments[0];assert.equal(o.status,'paid');assert.equal(o.recovery.decisionId,decisionId);assert.equal(o.recovery.operatorId,actor);assert.equal(o.recovery.method,'operator_reconciliation');
 const again=await f.run();assert.equal(again.duplicate,true);assert.equal(f.counts().writes,1);
});
test('recovery requires explicit cabinet verification, write permission and second confirmation',async()=>{
 for(const [overrides,error] of [[{confirm:async()=>false},'cabinet_not_confirmed'],[{confirm:async(p)=>p.startsWith('В официальном')},'write_not_confirmed'],[{canWrite:false},'write_disabled']]){
  const f=recoveryFixture();assert.equal((await f.run(overrides)).error,error);assert.equal(f.counts().writes,0);
 }
});
test('recovery refuses non-final, foreign, wrong amount or test payment status',async()=>{
 for(const change of [{provider_state:50},{invoice:'100000000000002'},{provider_out_kopecks:79800},{live_marker_matches:false},{currency_matches:false},{result_code:3},null]){
  const f=recoveryFixture(),r=await f.run({verifyPayment:async()=>change?{...f.pendingPayment,...change}:null});
  assert.equal(r.error,'provider_not_confirmed');assert.equal(f.counts().writes,0);
 }
});
test('provider change or expired preview stops recovery without writes',async()=>{
 const f=recoveryFixture();let calls=0;
 assert.equal((await f.run({verifyPayment:async()=>++calls===1?f.pendingPayment:null})).error,'provider_changed');assert.equal(f.counts().writes,0);
 const g=recoveryFixture();let n=0;assert.equal((await g.run({confirm:async()=>{if(++n===2)g.advance(301000);return true;}})).error,'preview_expired');assert.equal(g.counts().writes,0);
});
test('recovery refuses a stale account revision and permits a fresh preview',async()=>{
 const f=recoveryFixture();let n=0;
 assert.equal((await f.run({confirm:async()=>{if(++n===2){const row=await f.repo.get(key);await f.repo.cas(key,row.version,{...row.value,name:'edited'});}return true;}})).error,'preview_stale');
 assert.equal(f.rows.get(key).value.accessUntil,null);assert.equal((await f.run()).recorded,true);
});
test('recovery and real signed callback share one atomic access grant',async()=>{
 const f=recoveryFixture(),{createLivePayments,MARKER}=require('../backend/account/auth/live-payments'),{signature}=require('../backend/account/payment-core');
 const config={merchant,password1:'unit-only-password-one',password2:'unit-only-password-two',algorithm:'sha256',checkoutEnabled:false};
 const service=createLivePayments({repo:f.repo,config,origin:'https://slimsprint.ru',demo:false,now:()=>now});
 const fields={InvId:invoice,OutSum:'799.00',Shp_mode:MARKER,SignatureValue:signature(['799.00',invoice,config.password2,'Shp_mode='+MARKER].join(':'),'sha256')};
 const callback=()=>service.result({body:new URLSearchParams(fields).toString()},{'content-type':'application/x-www-form-urlencoded'});
 let n=0,callbackResult;
 const r=await f.run({confirm:async()=>{if(++n===2){callbackResult=await callback();}return true;}});
 assert.equal(callbackResult.status,200);assert.equal(r.duplicate,true);assert.equal(f.rows.get(key).value.accessUntil,now+30*DAY);assert.equal(f.counts().writes,1);
 assert.equal((await callback()).status,200);assert.equal(f.counts().writes,1);
});
test('unknown outcome recovery can be checked and safely retried, no second grant',async()=>{
 const f=recoveryFixture(),real=f.ledger.recoverConfirmedPayment;
 const r=await f.run({ledger:{...f.ledger,recoverConfirmedPayment:async(...a)=>{await real(...a);throw Error('uncertain')}}});
 assert.equal(r.changesMade,'unknown');assert.equal((await f.run()).duplicate,true);assert.equal(f.counts().writes,1);
});
test('recovery after confirmed refund does not restore terminated access',async()=>{
 const f=recoveryFixture();assert.equal((await f.run()).recorded,true);
 assert.equal((await f.ledger.recordConfirmedRefund({invoice,requestId,decisionId,operatorId:actor,amount:79900,terminateOrder:true,providerStatus:'finished',originalInvoiceVerified:true})).recorded,true);
 assert.equal(f.rows.get(key).value.accessUntil,null);assert.equal((await f.run()).duplicate,true);assert.equal(f.rows.get(key).value.accessUntil,null);
});
test('new recovery cannot be invoked using refund mode or missing decision id',()=>{
 assert.equal(argsOf(['--apply-confirmed-refund','recover',invoice,decisionId],actor),null);
 assert.equal(argsOf(['--apply-confirmed-payment','recover',invoice],actor),null);
 assert.equal(argsOf(['--apply-confirmed-payment','refund',invoice,requestId,'79900',decisionId,'terminate'],actor),null);
});
test('simultaneous CAS recovery and callback settle exactly once, preserving an earlier paid period',async()=>{
 const f=recoveryFixture(),{createLivePayments,MARKER}=require('../backend/account/auth/live-payments'),{signature}=require('../backend/account/payment-core');
 const row=f.rows.get(key).value,oldInvoice='100000000000022';
 row.livePayments.unshift({mode:'live',invoice:oldInvoice,merchant,amount:79900,warningVersion:'live-payment-v1',createdAt:now,paidAt:now,status:'paid',accessUntil:now+30*DAY});
 row.accessUntil=now+30*DAY;
 const config={merchant,password1:'unit-only-password-one',password2:'unit-only-password-two',algorithm:'sha256',checkoutEnabled:false};
 const service=createLivePayments({repo:f.repo,config,origin:'https://slimsprint.ru',demo:false,now:()=>now});
 const fields={InvId:invoice,OutSum:'799.00',Shp_mode:MARKER,SignatureValue:signature(['799.00',invoice,config.password2,'Shp_mode='+MARKER].join(':'),'sha256')};
 const preview=await f.ledger.previewRecovery(f.args.e);assert.equal(preview.afterAccessUntil,now+60*DAY);
 const [recovery,callback]=await Promise.all([f.ledger.recoverConfirmedPayment(f.args.e,preview.version),service.result({body:new URLSearchParams(fields).toString()},{'content-type':'application/x-www-form-urlencoded'})]);
 assert.equal(recovery.recorded,true);assert.equal(callback.status,200);assert.equal(f.counts().writes,1);assert.equal(f.rows.get(key).value.accessUntil,now+60*DAY);
});
function closureFixture(mode='--apply-confirmed-closure'){
 const f=recoveryFixture(),args=argsOf([mode,'close',invoice,decisionId],actor);
 const payment={invoice,result_code:0,provider_state:10,finding:'provider_canceled_review_required',changes_made:false};
 const run=(overrides={})=>f.run({args,verifyPayment:async(inv,status)=>({...payment,local_status:status}),...overrides});
 return {...f,args,payment,run};
}
test('closure preview is read only; apply records once and keeps binding and access',async()=>{
 const a=closureFixture('--live-read-only');assert.equal((await a.run()).previewOnly,true);assert.equal(a.counts().writes,0);
 const f=closureFixture(),r=await f.run();assert.equal(r.recorded,true);assert.equal(r.changesMade,true);
 assert.equal(f.rows.get(key).value.livePayments[0].status,'closed');assert.equal(f.rows.get(key).value.accessUntil,null);
 assert.ok(f.rows.has('payment:live:'+invoice));assert.equal((await f.run()).duplicate,true);assert.equal(f.counts().writes,1);
});
test('closure requires specific permanent unpayability confirmation, write switch, and current provider state 10',async()=>{
 for(const [overrides,error] of [[{confirm:async()=>false},'closure_not_confirmed'],[{confirm:async(p)=>p.startsWith('Требуется')},'write_not_confirmed'],[{canWrite:false},'write_disabled']]){
  const f=closureFixture();assert.equal((await f.run(overrides)).error,error);assert.equal(f.counts().writes,0);
 }
 for(const change of [{provider_state:60},{provider_state:5},{provider_state:50},{provider_state:100},{result_code:3},{invoice:'100000000000002'}]){
  const f=closureFixture();assert.equal((await f.run({verifyPayment:async()=>({...f.payment,local_status:'pending',...change})})).error,'provider_not_confirmed');assert.equal(f.counts().writes,0);
 }
});
test('closure blocks stale provider or preview; unknown outcome can be retried exactly',async()=>{
 let n=0;const f=closureFixture();
 assert.equal((await f.run({verifyPayment:async()=>++n===1?{...f.payment,local_status:'pending'}:null})).error,'provider_changed');
 assert.equal(f.counts().writes,0);
 const g=closureFixture();n=0;assert.equal((await g.run({confirm:async()=>{if(++n===2)g.advance(301000);return true;}})).error,'preview_expired');
 assert.equal(g.counts().writes,0);
 const h=closureFixture(),real=h.ledger.recordConfirmedClosure;
 assert.equal((await h.run({ledger:{...h.ledger,recordConfirmedClosure:async(...a)=>{await real(...a);throw Error('uncertain')}}})).changesMade,'unknown');
 assert.equal((await h.run()).duplicate,true);assert.equal(h.counts().writes,1);
});
test('closed invoice confirmed as paid can be recovered without removing closure audit',async()=>{
 const f=closureFixture();await f.run();
 const args=argsOf(['--apply-confirmed-payment','recover',invoice,decisionId],actor);
 const r=await f.run({args,verifyPayment:async()=>({...f.pendingPayment,local_status:'closed',finding:'provider_paid_local_closed'})});
 assert.equal(r.recorded,true);const o=f.rows.get(key).value.livePayments[0];assert.equal(o.status,'paid');assert.ok(o.closure);assert.ok(o.recovery);assert.equal(f.rows.get(key).value.accessUntil,now+30*DAY);
});
test('closure mode cannot invoke refund or recovery commands',()=>{
 assert.equal(argsOf(['--apply-confirmed-closure','recover',invoice,decisionId],actor),null);
 assert.equal(argsOf(['--apply-confirmed-closure','refund',invoice,requestId,'79900',decisionId,'terminate'],actor),null);
 assert.equal(argsOf(['--apply-confirmed-payment','close',invoice,decisionId],actor),null);
});
