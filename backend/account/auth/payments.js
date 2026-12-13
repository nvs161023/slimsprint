'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const {PRICE,DAY,validInvoice,signature,verifyResult}=require(fs.existsSync(__dirname+'/payment-core.js')?'./payment-core':'../payment-core');
const ORIGIN='https://stage.slimsprint.ru';
const HOST='https://auth.robokassa.ru/Merchant/Index.aspx';
const WARNING_VERSION='payment-warning-v1';
const MARKER='slimsprint-stage-v1';
const SUM=(PRICE/100).toFixed(2);
const indexKey=id=>'payment:test:'+id;
function configFromEnv(env){
 if(env.ROBOKASSA_TEST_ENABLED!=='1')return null;
 return {merchant:env.ROBOKASSA_TEST_MERCHANT,password1:env.ROBOKASSA_TEST_PASSWORD1,password2:env.ROBOKASSA_TEST_PASSWORD2,algorithm:env.ROBOKASSA_TEST_HASH};
}
function validConfig(c){
 const pass=s=>typeof s==='string'&&s.length>=16&&s.length<=128&&!/[:\s\u0000-\u001f\u007f]/.test(s);
 return c&&typeof c.merchant==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(c.merchant)&&pass(c.password1)&&pass(c.password2)&&c.password1!==c.password2&&['md5','sha256','sha512'].includes(c.algorithm);
}
function bindingMatches(index,userKey,userId,invoice,merchant){
 return index?.mode==='test'&&index.invoice===invoice&&index.userKey===userKey&&index.userId===userId&&index.merchant===merchant&&index.amount===PRICE;
}
function orderMatches(order,invoice,merchant){
 return order?.mode==='test'&&order.invoice===invoice&&order.amount===PRICE&&order.merchant===merchant&&order.warningVersion===WARNING_VERSION&&Number.isSafeInteger(order.acknowledgedAt)&&order.acknowledgedAt>0;
}
function publicStatus(user,merchant){
 const o=user?.testPayment;
 if(!o)return {available:true,status:'none',amount:PRICE,warningVersion:WARNING_VERSION};
 if(!validInvoice(o.invoice)||!['pending','paid'].includes(o.status)||!orderMatches(o,o.invoice,merchant)||(o.status==='paid'&&(!Number.isSafeInteger(o.paidAt)||o.testAccessUntil!==o.paidAt+30*DAY)))return {available:false,status:'unavailable'};
 return {available:true,status:o.status,amount:PRICE,invoice:o.invoice,warningVersion:WARNING_VERSION,testAccessUntil:o.status==='paid'?o.testAccessUntil:null};
}
function parseCallback(event,headers){
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(String(headers['content-type']||'')))return null;
 // Only signed POST bodies; no query parameters, cookies, client-supplied identity or browser origin.
 if(headers.origin||headers.cookie||event.cookies?.length||Object.keys(event.queryStringParameters||{}).length||Object.keys(event.multiValueQueryStringParameters||{}).length||event.rawQueryString)return null;
 if(typeof event.body!=='string'||event.body.length>25000)return null;
 const body=event.isBase64Encoded?Buffer.from(event.body,'base64').toString('utf8'):event.body;
 if(Buffer.byteLength(body)>16000||/%(?![0-9a-f]{2})/i.test(body))return null;
 const result=Object.create(null),seen=new Set();
 for(const [k,v] of new URLSearchParams(body)){
  if(!/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(k)||seen.has(k.toLowerCase())||v.length>1000)return null;
  seen.add(k.toLowerCase());result[k]=v;
  if(/^shp_/i.test(k)&&k!=='Shp_stage')return null;
  const canonical=['InvId','OutSum','SignatureValue','IsTest'].find(name=>name.toLowerCase()===k.toLowerCase());
  if(canonical&&canonical!==k)return null;
 }
 if(result.Shp_stage!==MARKER||!validInvoice(result.InvId)||typeof result.SignatureValue!=='string'||typeof result.OutSum!=='string'||('IsTest' in result&&result.IsTest!=='1'))return null;
 return result;
}
function createTestPayments({repo,config,origin,demo,now=Date.now,newInvoice=()=>String(crypto.randomInt(100000000000000,281474976710655))}){
 // Intentionally no live mode, even when a live merchant secret is accidentally supplied.
 if(origin!==ORIGIN||demo!==true||!validConfig(config))return null;
 const {merchant,password1,password2,algorithm}=config;
 function url(invoice){
  const u=new URL(HOST);
  const fields={MerchantLogin:merchant,OutSum:SUM,InvId:invoice,Description:'SlimSprint test 30 days',Culture:'ru',Encoding:'UTF-8',IsTest:'1',Shp_stage:MARKER,
   SignatureValue:signature([merchant,SUM,invoice,password1,'Shp_stage='+MARKER].join(':'),algorithm)};
  u.search=new URLSearchParams(fields).toString();return u.href;
 }
 async function checkout(context,body){
  if(!body||Object.keys(body).length!==2||body.warningVersion!==WARNING_VERSION||body.acknowledged!==true)return {error:'payment_ack'};
  const key=context.userKey,id=context.user.value.id,generation=context.user.value.generation;
  for(let n=0;n<3;n++){
   const row=n===0?context.user:await repo.get(key);
   if(row?.value?.id!==id||row.value.generation!==generation||!row.value.verified)return {error:'account_changed'};
   const existing=row.value.testPayment;
   if(existing){
    if(!orderMatches(existing,existing.invoice,merchant)||!validInvoice(existing.invoice))return {error:'payment_unavailable'};
    if(existing.status==='paid')return {error:'payment_already_paid'};
    const idx=await repo.get(indexKey(existing.invoice));
    if(existing.status!=='pending'||!bindingMatches(idx?.value,key,id,existing.invoice,merchant))return {error:'payment_unavailable'};
    return {account:id,invoice:existing.invoice,test:true,url:url(existing.invoice)};
   }
   const invoice=newInvoice();
   if(!validInvoice(invoice))throw Error('Invalid generated invoice');
   const createdAt=now(),binding={mode:'test',invoice,merchant,amount:PRICE,userKey:key,userId:id};
   // Reserve a globally unique invoice before linking it to the account. No URL
   // is issued until the account CAS succeeds. An orphan reservation is inert.
   if(!await repo.cas(indexKey(invoice),0,binding,null))continue;
   const order={mode:'test',invoice,merchant,amount:PRICE,warningVersion:WARNING_VERSION,acknowledgedAt:createdAt,createdAt,status:'pending'};
   if(await repo.cas(key,row.version,{...row.value,testPayment:order},null))return {account:id,invoice,test:true,url:url(invoice)};
  }
  return {error:'conflict'};
 }
 async function result(event,headers){
  const p=parseCallback(event,headers);
  if(!p||!verifyResult(p,password2,algorithm))return {status:400,text:'invalid'};
  const invoice=p.InvId,idx=(await repo.get(indexKey(invoice)))?.value;
  if(!idx||typeof idx.userKey!=='string'||!/^user:[0-9a-f]{64}$/.test(idx.userKey)||!bindingMatches(idx,idx.userKey,idx.userId,invoice,merchant))return {status:400,text:'invalid'};
  for(let n=0;n<4;n++){
   const row=await repo.get(idx.userKey),u=row?.value,o=u?.testPayment;
   if(!u||u.id!==idx.userId||!u.verified||!orderMatches(o,invoice,merchant))return {status:400,text:'invalid'};
   if(o.status==='paid'){
    if(!Number.isSafeInteger(o.paidAt)||o.testAccessUntil!==o.paidAt+30*DAY)return {status:503,text:'unavailable'};
    return {status:200,text:'OK'+invoice};
   }
   if(o.status!=='pending')return {status:400,text:'invalid'};
   const paidAt=now(),next={...o,status:'paid',paidAt,testAccessUntil:paidAt+30*DAY};
   // Paid marker and test entitlement are in ONE atomic account row. No second
   // update can be lost; live accessUntil is intentionally untouched.
   if(await repo.cas(idx.userKey,row.version,{...u,testPayment:next},null))return {status:200,text:'OK'+invoice};
  }
  return {status:503,text:'unavailable'};
 }
 return {checkout,result,publicStatus:user=>publicStatus(user,merchant)};
}
module.exports={createTestPayments,configFromEnv,WARNING_VERSION,MARKER,parseCallback};
