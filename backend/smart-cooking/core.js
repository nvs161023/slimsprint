'use strict';
const crypto=require('node:crypto');
const MAX=128*1024;
function authIdentity(headers, config, now=Date.now()) {
  const value=headers.authorization||headers.Authorization||'';
  if(!config.secret || Buffer.byteLength(config.secret)<32 || !config.issuer || !config.audience || !/^Bearer [\w.-]+$/.test(value))return null;
  try {
    const [h,p,s,...extra]=value.slice(7).split('.'); if(extra.length||!s)return null;
    const read=v=>JSON.parse(Buffer.from(v,'base64url').toString('utf8'));
    const head=read(h),claim=read(p);if(head.alg!=='HS256'||head.typ!=='JWT')return null;
    const signature=Buffer.from(s,'base64url'),expected=crypto.createHmac('sha256',config.secret).update(h+'.'+p).digest();
    if(signature.length!==expected.length||!crypto.timingSafeEqual(signature,expected))return null;
    const t=Math.floor(now/1000);if(claim.iss!==config.issuer||claim.aud!==config.audience||!Number.isInteger(claim.exp)||claim.exp<=t||!Number.isInteger(claim.iat)||claim.iat>t+30||claim.exp-claim.iat>3600||claim.nbf!=null&&(!Number.isInteger(claim.nbf)||claim.nbf>t)||typeof claim.sub!=='string'||!/^[-A-Za-z0-9_:@.]{1,128}$/.test(claim.sub))return null;
    return claim.sub;
  }catch{return null}
}
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const bounded=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
function validMealSettings(plan){
  if(plan.people!==undefined&&(!Number.isInteger(plan.people)||!bounded(plan.people,1,12)))return false;
  if(plan.pins===undefined)return true;
  if(!Array.isArray(plan.pins)||plan.pins.length>42||new Set(plan.pins).size!==plan.pins.length)return false;
  return plan.pins.every(key=>{
    if(typeof key!=='string'||!/^[0-6]\/[0-5]$/.test(key))return false;
    const [day,slot]=key.split('/').map(Number);
    const meal=plan.days[day]?.[slot];
    return Boolean(meal&&!meal.free);
  });
}
function validState(s,recipeIds=null){
  const known=id=>Number.isSafeInteger(id)&&(recipeIds?recipeIds.has(id):bounded(id,1,1104));
  const recipeCount=recipeIds?recipeIds.size:1098;
  if(!obj(s)||s.version!==2||Object.keys(s).some(k=>!['version','plans','checks','weights','ratings','favorites','prepared','pantry','purchased','purchases','restrictions'].includes(k)))return false;
  if(!['plans','checks','ratings','prepared','pantry','purchases','purchased'].every(k=>obj(s[k]))||!Array.isArray(s.weights)||s.weights.length>366)return false;
  if(Object.keys(s.plans).length>5||!Object.entries(s.plans).every(([w,p])=>/^[0-4]$/.test(w)&&obj(p)&&bounded(p.k,1200,3500)&&Number.isInteger(p.m)&&bounded(p.m,3,6)&&Array.isArray(p.days)&&p.days.length===(w==='4'?2:7)&&p.days.every(row=>Array.isArray(row)&&row.length===p.m&&row.every(x=>obj(x)&&(x.free===true?bounded(x.k,1,3500):known(x.id)&&bounded(x.scale,.4,2))))))return false;
  if(!Object.values(s.plans).every(validMealSettings))return false;
  if(s.restrictions!==undefined&&(!Array.isArray(s.restrictions)||s.restrictions.length>252||new Set(s.restrictions).size!==s.restrictions.length||!s.restrictions.every(id=>Number.isSafeInteger(id)&&id>0&&id<=9999999)))return false;
  if(Object.keys(s.checks).length>1000||!Object.entries(s.checks).every(([k,v])=>/^[0-4]:[0-6]:[0-5]:(?:free|\d{1,4}):\d+(?:\.\d+)?$/.test(k)&&typeof v==='boolean'))return false;
  const foodKey=k=>{try{const a=JSON.parse(k);return Array.isArray(a)&&a.length===2&&Number.isInteger(a[0])&&bounded(a[0],0,4)&&/^\d{1,7}$/.test(a[1])}catch{return false}};
  if(Object.keys(s.pantry).length>252||!Object.entries(s.pantry).every(([k,v])=>foodKey(k)&&bounded(v,0,100000)))return false;
  if(Object.keys(s.purchases).length>252||!Object.entries(s.purchases).every(([k,v])=>foodKey(k)&&Array.isArray(v)&&v.length<=200&&v.every(x=>obj(x)&&bounded(x.grams,0.01,100000)&&(x.at==null||typeof x.at==='string'&&Number.isFinite(Date.parse(x.at))))))return false;
  if(Object.keys(s.prepared).length>250||!Object.entries(s.prepared).every(([k,v])=>{try{const a=JSON.parse(k);return Array.isArray(a)&&a.length===7&&Number.isInteger(a[0])&&bounded(a[0],0,4)&&Number.isInteger(a[1])&&bounded(a[1],0,6)&&Number.isInteger(a[2])&&bounded(a[2],a[1],6)&&Number.isInteger(a[3])&&bounded(a[3],0,5)&&known(a[4])&&bounded(a[5],.4,2)&&Number.isInteger(a[6])&&a[6]===a[2]-a[1]+1&&bounded(a[6],1,3)&&obj(v)&&typeof v.at==='string'&&Number.isFinite(Date.parse(v.at))&&(v.discarded==null||Number.isInteger(v.discarded)&&bounded(v.discarded,0,a[6]))}catch{return false}}))return false;
  if(s.favorites!==undefined&&(!Array.isArray(s.favorites)||s.favorites.length>recipeCount||
    new Set(s.favorites).size!==s.favorites.length||
    !s.favorites.every(id=>known(id))))return false;
  if(Object.keys(s.ratings).length>recipeCount||!Object.entries(s.ratings).every(([k,v])=>/^\d{1,4}$/.test(k)&&known(Number(k))&&Number.isInteger(v)&&bounded(v,1,5)))return false;
  if(Object.keys(s.purchased).length>1000||!Object.entries(s.purchased).every(([k,v])=>typeof v==='boolean'&&k.length<80))return false;
  return s.weights.every(x=>obj(x)&&typeof x.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&bounded(x.kg,35,300));
}
function createHandler({repo,auth,origin='https://slimsprint.ru',now=Date.now}){
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, PUT, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Vary':'Origin'};
 const reply=(statusCode,data)=>({statusCode,headers,body:JSON.stringify(data)});
 return async event=>{
  const method=event.httpMethod||event.requestContext?.http?.method, h=event.headers||{};
  if((h.origin||h.Origin)&& (h.origin||h.Origin)!==origin)return reply(403,{error:'origin'});
  if(method==='OPTIONS')return reply(200,{});
  if(!['GET','PUT'].includes(method))return reply(405,{error:'method'});
  const user=authIdentity(h,auth,now());if(!user)return reply(401,{error:'auth'});
  try{
   if(method==='GET')return reply(200,{...((await repo.get(user))||{revision:0,state:null}),account:user});
   const raw=event.isBase64Encoded?Buffer.from(event.body||'','base64').toString('utf8'):event.body||'';
   if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX)return reply(413,{error:'size'});
   let body;try{body=JSON.parse(raw)}catch{return reply(400,{error:'json'})}
   if(!obj(body)||body.account!==user||!Number.isSafeInteger(body.revision)||body.revision<0||body.revision>=Number.MAX_SAFE_INTEGER||!validState(body.state))return reply(400,{error:'schema'});
   const next={revision:body.revision+1,state:body.state};
   if(!await repo.compareAndSet(user,body.revision,next))return reply(409,{error:'conflict'});
   return reply(200,{revision:next.revision});
  }catch{return reply(503,{error:'storage'})}
 };
}
// Opt-in catalog-bound validator for a versioned account release. The legacy
// standalone handler keeps its existing bounds until its catalog is migrated.
function createCatalogValidator(catalog){
 const ids=Object.keys(catalog).map(k=>{const id=Number(k);if(!Number.isSafeInteger(id)||id<1||id>9999||String(id)!==k)throw Error('Invalid catalog recipe ID');return id;});
 if(!ids.length)throw Error('Empty catalog');
 const allowed=new Set(ids);
 return state=>validState(state,allowed);
}
module.exports={authIdentity,validState,createCatalogValidator,createHandler};
