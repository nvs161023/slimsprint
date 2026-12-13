'use strict';
const crypto=require('node:crypto');
const PRICE=79900, DAY=86400000;
function active(account,now=Date.now()){return !!account && Number.isFinite(account.accessUntil) && account.accessUntil>now}
// Robokassa ResultURL uses 2 decimals in test and may use 6 in live. Never round a different amount.
function amount(s){
 if(typeof s!=='string'||!/^\d{1,9}(?:\.\d{1,6})?$/.test(s))throw Error('Invalid amount');
 const [a,b='']=s.split('.');if(/[^0]/.test(b.slice(2)))throw Error('Invalid sub-kopeck amount');
 return Number(a)*100+Number(b.slice(0,2).padEnd(2,'0'));
}
function validInvoice(s){return typeof s==='string'&&/^[1-9]\d{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n;}
function signature(value,algorithm='md5'){if(!['md5','sha256','sha512'].includes(algorithm))throw Error('Invalid hash');return crypto.createHash(algorithm).update(value,'utf8').digest('hex')}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||!/^[a-f0-9]+$/i.test(a)||a.length!==b.length)return false;return crypto.timingSafeEqual(Buffer.from(a.toLowerCase()),Buffer.from(b.toLowerCase()))}
function verifyResult(params,secret,algorithm='md5'){
 if(!secret||!params||!validInvoice(params.InvId))return false;
 try{if(amount(params.OutSum)!==PRICE)return false;const extras=Object.keys(params).filter(k=>k.startsWith('Shp_')).sort().map(k=>k+'='+params[k]);return equal(params.SignatureValue,signature([params.OutSum,params.InvId,secret,...extras].join(':'),algorithm))}catch{return false}
}
// Pure transition only; never persist its two return values separately as a payment transaction.
function paymentTransition(order,account,now=Date.now()){if(!order||!account||order.userId!==account.id||order.amount!==PRICE)throw Error('Order mismatch');if(order.status==='paid')return {order,account,changed:false};if(order.status!=='pending')throw Error('Order not pending');return {order:{...order,status:'paid',paidAt:now},account:{...account,accessUntil:Math.max(now,account.accessUntil||0)+30*DAY},changed:true}}
module.exports={PRICE,DAY,active,amount,validInvoice,signature,verifyResult,paymentTransition};
