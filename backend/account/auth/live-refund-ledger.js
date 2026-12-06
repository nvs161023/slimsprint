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
const validEntry=r=>r&&uuid(r.requestId)&&uuid(r.decisionId)&&operatorId(r.operatorId)&&Number.isSafeInteger(r.amount)&&r.amount>0&&r.amount<=PRICE&&typeof r.terminateOrder==='boolean'&&positive(r.recordedAt);
function validateRefundOrders(list){
 if(!Array.isArray(list))return false;
 const seen=new Set(),periods=[];
 for(const o of list){
  if(o.status==='pending'){if(o.refunds!==undefined||o.effectiveStart!==undefined||o.effectiveEnd!==undefined)return false;continue;}
  if(o.status!=='paid')return false;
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
module.exports={validEvidence,validateRefundOrders,planRefund,sameRefund,refunded,terminated};
