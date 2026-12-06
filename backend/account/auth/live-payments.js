'use strict';
const crypto=require('node:crypto'),fs=require('node:fs');
const {PRICE,DAY,validInvoice,signature,verifyResult}=require(fs.existsSync(__dirname+'/payment-core.js')?'./payment-core':'../payment-core');
const {validEvidence,validateRefundOrders,planRefund,sameRefund,refunded,terminated}=require('./live-refund-ledger');
const ORIGIN='https://slimsprint.ru', HOST='https://auth.robokassa.ru/Merchant/Index.aspx';
const WARNING_VERSION='live-payment-v1', MARKER='slimsprint-live-v1', SUM=(PRICE/100).toFixed(2);
const indexKey=id=>'payment:live:'+id;
function liveConfigFromEnv(env){
 if(env.ROBOKASSA_LIVE_CONFIGURED!=='1')return null;
 return {merchant:env.ROBOKASSA_LIVE_MERCHANT,password1:env.ROBOKASSA_LIVE_PASSWORD1,password2:env.ROBOKASSA_LIVE_PASSWORD2,
 algorithm:env.ROBOKASSA_LIVE_HASH,checkoutEnabled:env.ROBOKASSA_LIVE_CHECKOUT_ENABLED==='1'&&env.ROBOKASSA_LIVE_RECEIPTS_CONFIRMED==='1'};
}
function validConfig(c){
 const pass=s=>typeof s==='string'&&s.length>=16&&s.length<=128&&!/[:\s\u0000-\u001f\u007f]/.test(s);
 return c&&typeof c.merchant==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(c.merchant)&&pass(c.password1)&&pass(c.password2)&&c.password1!==c.password2&&['sha256','sha512','md5'].includes(c.algorithm);
}
function parseLiveCallback(event,h){
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(String(h['content-type']||''))||h.origin||h.cookie||event.cookies?.length||
 Object.keys(event.queryStringParameters||{}).length||Object.keys(event.multiValueQueryStringParameters||{}).length||event.rawQueryString||typeof event.body!=='string'||event.body.length>25000)return null;
 const body=event.isBase64Encoded?Buffer.from(event.body,'base64').toString('utf8'):event.body;
 if(Buffer.byteLength(body)>16000||/%(?![0-9a-f]{2})/i.test(body))return null;
 const result=Object.create(null),seen=new Set();
 for(const [k,v] of new URLSearchParams(body)){
  if(!/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(k)||seen.has(k.toLowerCase())||v.length>1000)return null;
  seen.add(k.toLowerCase());result[k]=v;
  if(/^shp_/i.test(k)&&k!=='Shp_mode')return null;
  const canonical=['InvId','OutSum','SignatureValue','IsTest'].find(name=>name.toLowerCase()===k.toLowerCase());
  if(canonical&&canonical!==k)return null;
 }
 return result.Shp_mode===MARKER&&validInvoice(result.InvId)&&typeof result.SignatureValue==='string'&&typeof result.OutSum==='string'&&(!('IsTest' in result)||result.IsTest==='0')?result:null;
}
function createLivePayments({repo,config,origin,demo,now=Date.now,newInvoice=()=>String(crypto.randomInt(100000000000000,281474976710655))}){
 if(origin!==ORIGIN||demo!==false||!validConfig(config))return null;
 const {merchant,password1,password2,algorithm}=config,checkoutEnabled=config.checkoutEnabled===true;
 const binding=(x,key,id,invoice)=>x?.mode==='live'&&x.userKey===key&&x.userId===id&&x.invoice===invoice&&x.merchant===merchant&&x.amount===PRICE;
 const matches=(o,invoice)=>o?.mode==='live'&&o.invoice===invoice&&o.merchant===merchant&&o.amount===PRICE&&o.warningVersion===WARNING_VERSION&&Number.isSafeInteger(o.createdAt)&&o.createdAt>0;
 function orders(u){
  const list=u.livePayments===undefined?[]:u.livePayments;
  if(!Array.isArray(list)||list.length>120||list.some(o=>!validInvoice(o?.invoice)||!matches(o,o.invoice)||!['pending','paid'].includes(o.status)||(o.status==='paid'&&(!Number.isSafeInteger(o.paidAt)||!Number.isSafeInteger(o.accessUntil)||o.accessUntil<o.paidAt+30*DAY)))||
  new Set(list.map(o=>o.invoice)).size!==list.length||list.filter(o=>o.status==='pending').length>1||!validateRefundOrders(list))return null;
  return list;
 }
 function status(u){
  const list=orders(u);if(!list)return {available:false,status:'unavailable'};
  const pending=list.find(o=>o.status==='pending'),last=list.filter(o=>o.status==='paid').at(-1);
  return {available:checkoutEnabled&&(!!pending||(!pending&&list.length<120)),status:pending?'pending':last?'paid':'none',amount:PRICE,warningVersion:WARNING_VERSION,
   invoice:pending?.invoice||last?.invoice||null,previousPaidInvoice:last?.invoice||null,accessUntil:u.accessUntil||null,
   history:list.filter(o=>o.status==='paid').slice(-12).reverse().map(o=>({invoice:o.invoice,paidAt:o.paidAt,accessUntil:o.accessUntil,amount:o.amount,refundedAmount:refunded(o),terminated:terminated(o),lastRefundAt:o.refunds?.at(-1)?.recordedAt||null}))};
 }
 function url(invoice,email){
  const u=new URL(HOST);
  const fields={MerchantLogin:merchant,OutSum:SUM,InvId:invoice,Description:'Доступ к SlimSprint на 30 дней',Culture:'ru',Encoding:'UTF-8',IsTest:'0',Shp_mode:MARKER,
   SignatureValue:signature([merchant,SUM,invoice,password1,'Shp_mode='+MARKER].join(':'),algorithm)};
  if(email)fields.Email=email;
  u.search=new URLSearchParams(fields).toString();return u.href;
 }
 async function checkout(context,body){
  if(!checkoutEnabled)return {error:'payment_unavailable'};
  if(!body||Object.keys(body).length!==3||body.warningVersion!==WARNING_VERSION||body.acknowledged!==true||!(body.previousPaidInvoice===null||validInvoice(body.previousPaidInvoice)))return {error:'payment_ack'};
  const key=context.userKey,id=context.user.value.id,generation=context.user.value.generation;
  for(let n=0;n<4;n++){
   const row=n===0?context.user:await repo.get(key),u=row?.value;
   if(!u||u.id!==id||u.generation!==generation||!u.verified)return {error:'account_changed'};
   const list=orders(u);if(!list)return {error:'payment_unavailable'};
   if((list.filter(o=>o.status==='paid').at(-1)?.invoice||null)!==body.previousPaidInvoice)return {error:'conflict'};
   const pending=list.find(o=>o.status==='pending');
   if(pending){
    if(!binding((await repo.get(indexKey(pending.invoice)))?.value,key,id,pending.invoice))return {error:'payment_unavailable'};
    return {account:id,invoice:pending.invoice,test:false,url:url(pending.invoice,u.email)};
   }
   if(list.length>=120)return {error:'payment_unavailable'};
   const invoice=newInvoice();if(!validInvoice(invoice))throw Error('Invalid invoice');
   const b={mode:'live',invoice,merchant,amount:PRICE,userKey:key,userId:id};
   if(!await repo.cas(indexKey(invoice),0,b,null))continue;
   const o={mode:'live',invoice,merchant,amount:PRICE,warningVersion:WARNING_VERSION,createdAt:now(),status:'pending'};
   if(await repo.cas(key,row.version,{...u,livePayments:[...list,o]},null))return {account:id,invoice,test:false,url:url(invoice,u.email)};
  }
  return {error:'conflict'};
 }
 async function result(event,h){
  const p=parseLiveCallback(event,h);if(!p||!verifyResult(p,password2,algorithm))return {status:400,text:'invalid'};
  const invoice=p.InvId,b=(await repo.get(indexKey(invoice)))?.value;
  if(!b||typeof b.userKey!=='string'||!/^user:[0-9a-f]{64}$/.test(b.userKey)||!binding(b,b.userKey,b.userId,invoice))return {status:400,text:'invalid'};
  for(let n=0;n<4;n++){
   const row=await repo.get(b.userKey),u=row?.value,list=u&&orders(u),o=list?.find(o=>o.invoice===invoice);
   if(!u||u.id!==b.userId||!u.verified||!o)return {status:400,text:'invalid'};
   if(o.status==='paid')return {status:200,text:'OK'+invoice};
   const paidAt=now(),until=Math.max(paidAt,Number.isSafeInteger(u.accessUntil)?u.accessUntil:0)+30*DAY;
   if(!Number.isSafeInteger(until))return {status:503,text:'unavailable'};
   const next={...u,accessUntil:until,livePayments:list.map(x=>x.invoice===invoice?{...x,status:'paid',paidAt,accessUntil:until}:x)};
   if(await repo.cas(b.userKey,row.version,next,null))return {status:200,text:'OK'+invoice};
  }
  return {status:503,text:'unavailable'};
 }
 // Privileged internal service function. No public API route; verification of
 // provider evidence and operator identity belongs to a separately authorized runner.
 // Reserve the provider request ID globally; a crash before account CAS is
 // recoverable only with the same bound request. All account changes are atomic.
 async function recordConfirmedRefund(e){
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
 return {checkout,result,publicStatus:status,recordConfirmedRefund};
}
module.exports={createLivePayments,liveConfigFromEnv,parseLiveCallback,WARNING_VERSION,MARKER};
