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
