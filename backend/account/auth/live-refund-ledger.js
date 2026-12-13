'use strict';
// Internal-only ledger. This module never calls Robokassa or creates a refund.
// Only a separately authorized operator process may supply verified evidence.
const fs=require('node:fs');
const {PRICE,DAY,validInvoice}=require(fs.existsSync(__dirname+'/payment-core.js')?'./payment-core':'../payment-core');
const PERIOD=30*DAY, MAX_REFUNDS=64;
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const positive=t=>Number.isSafeInteger(t)&&t>0;
const operatorId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
const terminated=o=>Array.isArray(o.refunds)&&o.refunds.some(r=>r.terminateOrder);
const refunded=o=>(o.refunds||[]).reduce((n,r)=>n+r.amount,0);
const effective=o=>({start:o.effectiveStart??o.accessUntil-PERIOD,end:o.effectiveEnd??o.accessUntil});
const validRecovery=e=>e&&validInvoice(e.invoice)&&uuid(e.decisionId)&&operatorId(e.operatorId)&&e.providerConfirmed===true&&e.cabinetVerified===true;
const validClosure=e=>e&&validInvoice(e.invoice)&&uuid(e.decisionId)&&operatorId(e.operatorId)&&e.providerState===10&&e.permanentlyUnpayable===true&&e.noFundsConfirmed===true;
const validClosureRecord=r=>r&&uuid(r.decisionId)&&operatorId(r.operatorId)&&positive(r.recordedAt)&&r.method==='provider_confirmed_closure';
const sameClosure=(r,e)=>r?.decisionId===e.decisionId&&r.operatorId===e.operatorId;
const validRecoveryRecord=r=>r&&uuid(r.decisionId)&&operatorId(r.operatorId)&&positive(r.recordedAt)&&r.method==='operator_reconciliation';
const validEntry=r=>r&&uuid(r.requestId)&&uuid(r.decisionId)&&operatorId(r.operatorId)&&Number.isSafeInteger(r.amount)&&r.amount>0&&r.amount<=PRICE&&typeof r.terminateOrder==='boolean'&&positive(r.recordedAt);
function validateRefundOrders(list){
 if(!Array.isArray(list))return false;
 const seen=new Set(),periods=[];
 for(const o of list){
  if(o.closure!==undefined&&(!validClosureRecord(o.closure)||o.closure.recordedAt<o.createdAt||o.status==='pending'||o.status==='paid'&&o.closure.recordedAt>o.paidAt))return false;
  if(o.status==='pending'||o.status==='closed'){
   if(o.status==='closed'&&!o.closure||o.recovery!==undefined||o.refunds!==undefined||o.effectiveStart!==undefined||o.effectiveEnd!==undefined||o.paidAt!==undefined||o.accessUntil!==undefined)return false;
   continue;
  }
  if(o.status!=='paid'||o.recovery!==undefined&&(!validRecoveryRecord(o.recovery)||o.recovery.recordedAt!==o.paidAt))return false;
  const r=o.refunds===undefined?[]:o.refunds;
  if(!Array.isArray(r)||r.length>MAX_REFUNDS||r.some(x=>!validEntry(x)||x.recordedAt<o.paidAt))return false;
  let amount=0,ended=false,previous=0;
  for(const x of r){
   if(seen.has(x.requestId)||x.recordedAt<previous||ended&&x.terminateOrder)return false;
   seen.add(x.requestId);previous=x.recordedAt;amount+=x.amount;ended=ended||x.terminateOrder;
   if(amount>o.amount||amount===o.amount&&!ended)return false;
  }
  if((o.effectiveStart===undefined)!==(o.effectiveEnd===undefined))return false;
  const {start,end}=effective(o);
  if(!positive(start)||!positive(end)||end-start!==PERIOD||start<o.paidAt||end>o.accessUntil)return false;
  if(!terminated(o))periods.push({start,end});
 }
 periods.sort((a,b)=>a.start-b.start);
 return periods.every((p,i)=>i===0||periods[i-1].end<=p.start);
}
function validEvidence(e){
 return e&&validInvoice(e.invoice)&&uuid(e.requestId)&&uuid(e.decisionId)&&operatorId(e.operatorId)&&
  Number.isSafeInteger(e.amount)&&e.amount>0&&e.amount<=PRICE&&typeof e.terminateOrder==='boolean'&&
  e.providerStatus==='finished'&&e.originalInvoiceVerified===true;
}
function sameRefund(r,e){return r&&r.requestId===e.requestId&&r.decisionId===e.decisionId&&r.operatorId===e.operatorId&&r.amount===e.amount&&r.terminateOrder===e.terminateOrder;}
function planRefund(account,list,e,now){
 if(!validEvidence(e)||!positive(now)||!validateRefundOrders(list))return {error:'invalid_evidence_or_ledger'};
 const target=list.find(o=>o.invoice===e.invoice&&o.status==='paid');
 if(!target)return {error:'unknown_paid_invoice'};
 const prior=list.flatMap(o=>(o.refunds||[]).map(r=>({o,r}))).find(x=>x.r.requestId===e.requestId);
 if(prior)return prior.o.invoice===e.invoice&&sameRefund(prior.r,e)?{duplicate:true,account}:{error:'refund_id_conflict'};
 if(list.some(o=>o.status==='paid'&&(o.paidAt>now||(o.refunds||[]).some(r=>r.recordedAt>now))))return {error:'clock_conflict'};
 const existing=target.refunds||[],total=refunded(target)+e.amount;
 if(existing.length>=MAX_REFUNDS||total>target.amount||total===target.amount&&!e.terminateOrder&&!terminated(target)||terminated(target)&&e.terminateOrder)return {error:'refund_amount_or_decision_conflict'};
 // Refuse to alter unknown externally granted access. The production design
 // stores all paid access in one account row. Legacy periods are reconstructed
 // only when there is no unexplained baseline or active grant.
 const paid=list.filter(o=>o.status==='paid'),current=paid.filter(o=>!terminated(o));
 const expectedUntil=current.length?Math.max(...current.map(o=>effective(o).end)):null;
 if((account.accessUntil??null)!==expectedUntil)return {error:'unexplained_access'};
 let verifiedUntil=now;
 for(const o of current.slice().sort((a,b)=>effective(a).start-effective(b).start)){
  const {start,end}=effective(o);
  if(end<=now)continue;
  if(start>verifiedUntil)return {error:'unexplained_base_period'};
  verifiedUntil=Math.max(verifiedUntil,end);
 }
 const record={requestId:e.requestId,decisionId:e.decisionId,operatorId:e.operatorId,amount:e.amount,terminateOrder:e.terminateOrder,recordedAt:now};
 let next=list.map(o=>o===target?{...o,refunds:[...existing,record]}:o);
 // Preserve expired and currently active non-refunded orders. Compress only
 // future, still-unused periods after the terminated order, not elapsed time.
 // A partial monetary refund alone does not remove any access; an operator
 // must explicitly document termination of the relevant contract.
 if(e.terminateOrder){
  const kept=next.filter(o=>o.status==='paid'&&!terminated(o)).sort((a,b)=>effective(a).start-effective(b).start);
  let cursor=now;
  for(const o of kept){
   const {start,end}=effective(o);
   if(end<=now)continue;
   if(start<=now){cursor=Math.max(cursor,end);continue;}
   // Existing active/future periods must be continuous from the verified
   // entitlement chain. A refund may close a gap, but never extend any period.
   if(cursor>start)return {error:'schedule_conflict'};
   const movedStart=cursor,movedEnd=movedStart+PERIOD;
   if(movedStart<o.paidAt||!positive(movedEnd)||movedEnd>end)return {error:'schedule_conflict'};
   next=next.map(x=>x===o?{...o,effectiveStart:movedStart,effectiveEnd:movedEnd}:x);
   cursor=movedEnd;
  }
 }
 if(!validateRefundOrders(next))return {error:'schedule_conflict'};
 const kept=next.filter(o=>o.status==='paid'&&!terminated(o));
 return {account:{...account,livePayments:next,accessUntil:kept.length?Math.max(...kept.map(o=>effective(o).end)):null},duplicate:false};
}

// Shared ledger access, independent of Robokassa payment-signing credentials.
function createLiveLedger({repo,merchant,now=Date.now}){
 if(!repo||typeof merchant!=='string'||!/^[A-Za-z0-9_.-]{1,80}$/.test(merchant))throw Error('Invalid ledger configuration');
 const indexKey=id=>'payment:live:'+id;
 const binding=(x,key,id,invoice)=>x?.mode==='live'&&x.userKey===key&&x.userId===id&&x.invoice===invoice&&x.merchant===merchant&&x.amount===PRICE;
 const matches=(o,invoice)=>o?.mode==='live'&&o.invoice===invoice&&o.merchant===merchant&&o.amount===PRICE&&o.warningVersion==='live-payment-v1'&&Number.isSafeInteger(o.createdAt)&&o.createdAt>0;
 function orders(u){
  const list=u.livePayments===undefined?[]:u.livePayments;
  if(!Array.isArray(list)||list.length>120||list.some(o=>!validInvoice(o?.invoice)||!matches(o,o.invoice)||!['pending','paid','closed'].includes(o.status)||(o.status==='paid'&&(!Number.isSafeInteger(o.paidAt)||!Number.isSafeInteger(o.accessUntil)||o.accessUntil<o.paidAt+30*DAY)))||
  new Set(list.map(o=>o.invoice)).size!==list.length||list.filter(o=>o.status==='pending').length>1||!validateRefundOrders(list))return null;
  return list;
 }

 async function readInvoice(invoice){
  if(!validInvoice(invoice))return {error:'invalid_invoice'};
  const b=(await repo.get(indexKey(invoice)))?.value;
  if(!b||typeof b.userKey!=='string'||!/^user:[0-9a-f]{64}$/.test(b.userKey)||!binding(b,b.userKey,b.userId,invoice))return {error:'unknown_invoice'};
  const row=await repo.get(b.userKey),u=row?.value,list=u&&orders(u),o=list?.find(o=>o.invoice===invoice);
  if(!u||u.id!==b.userId||!u.verified||!o)return {error:'account_or_ledger_invalid'};
  return {row,u,list,o,b};
 }
 function summary(r){
  return {invoice:r.o.invoice,status:r.o.status,amount:r.o.amount,refundedAmount:refunded(r.o),terminated:terminated(r.o),accessUntil:r.u.accessUntil??null,version:r.row.version};
 }
 async function inspect(invoice){
  const r=await readInvoice(invoice);return r.error?r:summary(r);
 }
 async function previewConfirmedRefund(e){
  if(!validEvidence(e))return {error:'invalid_evidence'};
  const r=await readInvoice(e.invoice);if(r.error)return r;
  const plan=planRefund(r.u,r.list,e,now());if(plan.error)return plan;
  const idx=await repo.get('refund:live:'+e.requestId);
  if(idx&&(!sameRefund(idx.value,e)||idx.value.mode!=='live-refund'||idx.value.merchant!==merchant||idx.value.userKey!==r.b.userKey||idx.value.userId!==r.b.userId||idx.value.invoice!==e.invoice))return {error:'refund_id_conflict'};
  if(plan.duplicate&&!idx)return {error:'refund_index_missing'};
  return {...summary(r),duplicate:plan.duplicate,afterAccessUntil:plan.account.accessUntil??null,
   afterRefundedAmount:refunded(plan.account.livePayments.find(o=>o.invoice===e.invoice)),
   afterTerminated:terminated(plan.account.livePayments.find(o=>o.invoice===e.invoice))};
 }
 // Shared exactly-once transition: the caller must already validate either
 // the signed ResultURL or the independent provider status and operator review.
 function settlePlan(r,recovery){
  if(r.o.status==='paid')return {duplicate:true,account:r.u};
  const paidAt=now(),previous=r.u.accessUntil;
  if(!positive(paidAt)||paidAt<Math.max(r.o.createdAt,r.o.closure?.recordedAt||0)||previous!=null&&(!Number.isSafeInteger(previous)||previous<0))return {error:'invalid_access_time'};
  const until=Math.max(paidAt,previous||0)+PERIOD;
  if(!positive(until))return {error:'invalid_access_time'};
  const updated={...r.o,status:'paid',paidAt,accessUntil:until,...(recovery?{recovery:{method:'operator_reconciliation',decisionId:recovery.decisionId,operatorId:recovery.operatorId,recordedAt:paidAt}}:{})};
  // Move the settled invoice to the end in settlement order, not creation
  // order: a genuinely paid closed invoice can arrive after a later purchase.
  const next={...r.u,accessUntil:until,livePayments:[...r.list.filter(o=>o!==r.o),updated]};
  if(!orders(next))return {error:'account_or_ledger_invalid'};
  return {duplicate:false,account:next};
 }
 async function settlePayment(invoice,{recovery,expectedVersion}={}){
  if(recovery&&(!validRecovery(recovery)||recovery.invoice!==invoice||!Number.isSafeInteger(expectedVersion)||expectedVersion<1))return {error:'invalid_recovery'};
  for(let n=0;n<4;n++){
   const r=await readInvoice(invoice);if(r.error)return r;
   // A concurrent callback or an earlier recovery may have already settled this
   // order, including a subsequently refunded order: never grant a second period.
   if(r.o.status==='paid')return {recorded:true,duplicate:true,accessUntil:r.u.accessUntil??null};
   if(recovery&&r.row.version!==expectedVersion)return {error:'preview_stale'};
   const plan=settlePlan(r,recovery);if(plan.error)return plan;
   if(await repo.cas(r.b.userKey,r.row.version,plan.account,null))return {recorded:true,duplicate:false,accessUntil:plan.account.accessUntil};
  }
  return {error:'conflict'};
 }
 async function previewRecovery(e){
  if(!validRecovery(e))return {error:'invalid_recovery'};
  const r=await readInvoice(e.invoice);if(r.error)return r;
  const plan=settlePlan(r,e);if(plan.error)return plan;
  return {...summary(r),duplicate:plan.duplicate,afterAccessUntil:plan.account.accessUntil??null};
 }
 async function recoverConfirmedPayment(e,expectedVersion){
  if(!validRecovery(e))return {error:'invalid_recovery'};
  return settlePayment(e.invoice,{recovery:e,expectedVersion});
 }
 // Closing an attempt is not a financial transaction. The operator must have
 // separately documented provider confirmation that the old URL is unusable.
 function closePlan(r,e){
  if(r.o.status==='paid')return {error:'already_paid'};
  if(r.o.status==='closed')return sameClosure(r.o.closure,e)?{duplicate:true,account:r.u}:{error:'closure_decision_conflict'};
  const recordedAt=now();
  if(!positive(recordedAt)||recordedAt<r.o.createdAt)return {error:'clock_conflict'};
  const updated={...r.o,status:'closed',closure:{decisionId:e.decisionId,operatorId:e.operatorId,recordedAt,method:'provider_confirmed_closure'}};
  const account={...r.u,livePayments:[...r.list.filter(o=>o!==r.o),updated]};
  return orders(account)?{duplicate:false,account}:{error:'account_or_ledger_invalid'};
 }
 async function previewClosure(e){
  if(!validClosure(e))return {error:'invalid_closure'};
  const r=await readInvoice(e.invoice);if(r.error)return r;
  const plan=closePlan(r,e);if(plan.error)return plan;
  return {...summary(r),duplicate:plan.duplicate,afterAccessUntil:r.u.accessUntil??null};
 }
 async function recordConfirmedClosure(e,expectedVersion){
  if(!validClosure(e)||!positive(expectedVersion))return {error:'invalid_closure'};
  const r=await readInvoice(e.invoice);if(r.error)return r;
  const plan=closePlan(r,e);if(plan.error)return plan;
  if(plan.duplicate)return {recorded:true,duplicate:true,accessUntil:r.u.accessUntil??null};
  if(r.row.version!==expectedVersion)return {error:'preview_stale'};
  if(!await repo.cas(r.b.userKey,r.row.version,plan.account,null))return {error:'conflict'};
  return {recorded:true,duplicate:false,accessUntil:r.u.accessUntil??null};
 }
 // Privileged internal service function. No public API route; verification of
 // provider evidence and operator identity belongs to a separately authorized runner.
 // Reserve the provider request ID globally; a crash before account CAS is
 // recoverable only with the same bound request. All account changes are atomic.
 async function recordConfirmedRefund(e,expectedVersion){
  if(expectedVersion!==undefined&&(!Number.isSafeInteger(expectedVersion)||expectedVersion<1))return {error:'invalid_preview'};
  if(!validEvidence(e))return {error:'invalid_evidence'};
  const b=(await repo.get(indexKey(e.invoice)))?.value;
  if(!b||typeof b.userKey!=='string'||!/^user:[0-9a-f]{64}$/.test(b.userKey)||!binding(b,b.userKey,b.userId,e.invoice))return {error:'unknown_invoice'};
  const refundKey='refund:live:'+e.requestId;
  const bound={mode:'live-refund',merchant,userKey:b.userKey,userId:b.userId,invoice:e.invoice,requestId:e.requestId,decisionId:e.decisionId,operatorId:e.operatorId,amount:e.amount,terminateOrder:e.terminateOrder};
  const equalBinding=x=>x&&x.mode===bound.mode&&x.merchant===merchant&&x.userKey===b.userKey&&x.userId===b.userId&&x.invoice===e.invoice&&sameRefund(x,e);
  for(let n=0;n<6;n++){
   const row=await repo.get(b.userKey),u=row?.value,list=u&&orders(u);
   if(!u||u.id!==b.userId||!u.verified||!list)return {error:'account_or_ledger_invalid'};
   const plan=planRefund(u,list,e,now());
   if(plan.error)return plan;
   if(!plan.duplicate&&expectedVersion!==undefined&&row.version!==expectedVersion)return {error:'preview_stale'};
   let index=await repo.get(refundKey);
   if(!index){
    if(plan.duplicate)return {error:'refund_index_missing'};
    if(!await repo.cas(refundKey,0,bound,null))continue;
    index=await repo.get(refundKey);
   }
   if(!equalBinding(index?.value))return {error:'refund_id_conflict'};
   if(plan.duplicate)return {recorded:true,duplicate:true,accessUntil:u.accessUntil};
   if(await repo.cas(b.userKey,row.version,plan.account,null))return {recorded:true,duplicate:false,accessUntil:plan.account.accessUntil};
  }
  return {error:'conflict'};
 }

 return {binding,orders,inspect,previewConfirmedRefund,recordConfirmedRefund,settlePayment,previewRecovery,recoverConfirmedPayment,previewClosure,recordConfirmedClosure};
}
module.exports={validClosure,validRecovery,validEvidence,validateRefundOrders,planRefund,sameRefund,refunded,terminated,createLiveLedger};
