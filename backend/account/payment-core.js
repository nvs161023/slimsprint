'use strict';
const crypto=require('node:crypto');
const PRICE=79900, DAY=86400000;
function active(account,now=Date.now()){return !!account && Number.isFinite(account.accessUntil) && account.accessUntil>now}
function amount(s){if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(String(s)))throw Error('Invalid amount');const [a,b='']=String(s).split('.');return Number(a)*100+Number(b.padEnd(2,'0'))}
function signature(value,algorithm='md5'){return crypto.createHash(algorithm).update(value,'utf8').digest('hex')}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||!/^[a-f0-9]+$/i.test(a)||a.length!==b.length)return false;return crypto.timingSafeEqual(Buffer.from(a.toLowerCase()),Buffer.from(b.toLowerCase()))}
function verifyResult(params,secret,algorithm='md5'){if(!secret||!/^\d{1,10}$/.test(String(params.InvId)))return false;try{if(amount(params.OutSum)!==PRICE)return false;const extras=Object.keys(params).filter(k=>k.startsWith('Shp_')).sort().map(k=>k+'='+params[k]);return equal(params.SignatureValue,signature([params.OutSum,params.InvId,secret,...extras].join(':'),algorithm))}catch{return false}}
function paymentTransition(order,account,now=Date.now()){if(!order||!account||order.userId!==account.id||order.amount!==PRICE)throw Error('Order mismatch');if(order.status==='paid')return {order,account,changed:false};if(order.status!=='pending')throw Error('Order not pending');return {order:{...order,status:'paid',paidAt:now},account:{...account,accessUntil:Math.max(now,account.accessUntil||0)+30*DAY},changed:true}}
module.exports={PRICE,active,amount,signature,verifyResult,paymentTransition};
