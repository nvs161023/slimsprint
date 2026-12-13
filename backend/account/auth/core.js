'use strict';
const crypto = require('node:crypto');
const notifications=require('./notifications');
const {storageFailureInfo}=require('./ydb');
const {createTestPayments}=require('./payments');
const {createLivePayments}=require('./live-payments');
const catalog=require('./catalog.json');
const {allowedFile,MAX_BYTES}=require('./private-content');
const {promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt);
const HOUR=3600000, DAY=24*HOUR, SESSION_TTL=30*DAY;
const COOKIE='__Host-ss_session';
const token=()=>crypto.randomBytes(32).toString('base64url');
const tokenOk=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function emailOf(x){if(typeof x!=='string')return null;const e=x.trim().toLowerCase();return e.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(e)&&e.split('@')[0].length<=64&&!e.includes('..')?e:null}
function passwordOk(x){return typeof x==='string'&&x.length>=6&&x.length<=128&&Buffer.byteLength(x)<=256;}
// Reject obvious choices only when setting a password; do not lock out existing accounts.
const commonPasswords=new Set(['123456','1234567','12345678','123456789','1234567890','654321','012345','111111','000000','121212','112233','123123','qwerty','qwerty123','asdfgh','password','password1','пароль','йцукен','abc123','abcdef','letmein','iloveyou','slimsprint']);
function newPasswordOk(x){return passwordOk(x)&&x.trim().length>=6&&!commonPasswords.has(x.toLowerCase().trim())&&!/^(.)(\1)+$/u.test(x)&&!/^(.{1,3})\1+$/u.test(x);}
const opts={N:32768,r:8,p:1,maxmem:64*1024*1024};
async function hashPassword(password){const salt=crypto.randomBytes(16).toString('hex');return `scrypt-v1:${salt}:${(await scrypt(password,salt,64,opts)).toString('hex')}`;}
async function verifyPassword(password,encoded){const parts=typeof encoded==='string'?encoded.split(':'):[];const valid=parts.length===3&&parts[0]==='scrypt-v1'&&/^[0-9a-f]{32}$/.test(parts[1])&&/^[0-9a-f]{128}$/.test(parts[2]);const hash=(await scrypt(password,valid?parts[1]:'00000000000000000000000000000000',64,opts)).toString('hex');return valid&&safeEqual(hash,parts[2]);}
function profileFloor(profile){
 if(profile===null)return 1500;
 if(!obj(profile)||Object.keys(profile).some(k=>!['ps','pa','ph','pw','pac','pg','pm','k'].includes(k)))return null;
 const {ps,pg}=profile; const age=Number(profile.pa),height=Number(profile.ph),weight=Number(profile.pw),activity=Number(profile.pac),meals=Number(profile.pm);
 if(!['m','f'].includes(ps)||!['maintain','loss'].includes(pg)||![age,height,weight].every(Number.isFinite)||age<18||age>100||height<120||height>230||weight<35||weight>300||![1.2,1.375,1.55,1.725].includes(activity)||![3,4,5,6].includes(meals))return null;
 const bmi=weight/(height/100)**2;if(bmi<18.5||pg==='loss'&&bmi<25)return null;
 const bmr=10*weight+6.25*height-5*age+(ps==='m'?5:-161),tdee=bmr*activity,floor=ps==='m'?1500:1200;
 const minimum=Math.ceil(Math.max(floor,tdee-500)/10)*10;
 if(!Number.isFinite(profile.k)||profile.k<minimum||profile.k>3500)return null;
 return minimum;
}
function validDate(x){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;}
function validReminders(value){
 const time=x=>typeof x==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(x);
 return obj(value)&&Object.keys(value).length===5&&Object.keys(value).every(k=>['enabled','times','weekly','weeklyTime','system'].includes(k))
 &&typeof value.enabled==='boolean'&&typeof value.weekly==='boolean'&&typeof value.system==='boolean'
 &&Array.isArray(value.times)&&value.times.length===6&&value.times.every(time)&&time(value.weeklyTime);
}
function validWorkspace(value,validDiary){
 if(!obj(value)||Object.keys(value).some(k=>!['diary','profile','startDate','reminders'].includes(k))||!validDiary(value.diary)||!validDate(value.startDate))return false;
 if('reminders' in value&&!validReminders(value.reminders))return false;
 const floor=profileFloor(value.profile);if(floor===null)return false;
 return Object.entries(value.diary.plans).every(([week,p])=>{
  if(p.k<floor||!Array.isArray(p.blocked)||p.blocked.length>252||!p.blocked.every(Number.isSafeInteger)||typeof p.pref!=='string'||p.pref.length>2020)return false;
  const freeDay=Number(p.freeDay),freeSlot=Number(p.freeSlot);if(!Number.isInteger(freeDay)||freeDay<0||freeDay>6||![0,1,2].includes(freeSlot))return false;
  return p.days.every((row,i)=>{let energy=0;for(let j=0;j<row.length;j++){const meal=row[j],free=week!=='4'&&i===freeDay&&j===freeSlot;if(free!==!!meal.free)return false;if(free){energy+=meal.k;continue;}const recipe=catalog[meal.id];if(!recipe||(recipe.type!==(j===0?'breakfast':j<=2?'main':'snack')&&!recipe.mealTypes?.includes(j===0?'breakfast':j<=2?'main':'snack'))||recipe.ingredients.some(id=>p.blocked.includes(id)))return false;energy+=recipe.kcal*meal.scale;}
   return energy>=floor-1e-6&&Math.abs(energy-p.k)<=1e-4;});
 });
}
// Restrictions may invalidate an existing meal without erasing history.
 // Only unchanged restricted slots are retained; new plans, checks and batches must comply.
function validRestrictionTransition(previous,next){
 const d=next.diary,old=previous?.diary;
 for(const [w,p] of Object.entries(d.plans))for(const [i,row] of p.days.entries())for(const [j,x] of row.entries()){
  if(!notifications.restricted(d,x))continue;
  const before=old?.plans?.[w]?.days?.[i]?.[j];
  if(!before||before.id!==x.id||before.scale!==x.scale)return false;
  const key=[w,i,j,x.id,x.scale.toFixed(5)].join(':');
  if(d.checks[key]&&!old?.checks?.[key])return false;
 }
 for(const key of Object.keys(d.prepared)){
  if(old?.prepared?.[key])continue;
  const [,,,,id]=JSON.parse(key);
  if(notifications.restricted(d,{id}))return false;
 }
 return true;
}
// A client may edit a mistaken diary mark, but may not replace its underlying meal
// in the same write. Independently protect dates already past in every time zone.
function validHistoryTransition(previous,next,now){
 if(!previous)return true;
 const old=previous.diary,d=next.diary,earliest=Math.floor((now-12*3600000-Date.parse(previous.startDate+'T00:00:00Z'))/DAY)+1;
 const same=(a,b)=>!!a&&!!b&&(a.free===true?b.free===true&&a.k===b.k:!b.free&&a.id===b.id&&a.scale===b.scale);
 const get=(diary,w,i,j)=>diary.plans[w]?.days?.[i]?.[j];
 for(const [w,p] of Object.entries(old.plans))for(const [i,row] of p.days.entries()){
  if(+w*7+i+1<earliest&&(!d.plans[w]?.days?.[i]||row.length!==d.plans[w].days[i].length||row.some((x,j)=>!same(x,get(d,w,i,j)))))return false;
  for(const [j,x] of row.entries()){
   const key=[w,i,j,x.free?'free':x.id,x.free?x.k:x.scale.toFixed(5)].join(':');
   if(old.checks[key]&&!same(x,get(d,w,i,j)))return false;
  }
 }
 for(const key of Object.keys(old.prepared)){
  const [w,start,end,j,id,scale]=JSON.parse(key),slots=Array.from({length:end-start+1},(_,i)=>start+i);
  if(!slots.every(i=>same({id,scale},get(old,w,i,j))))continue; // tolerate old orphaned ledger records
  if(slots.some(i=>!same(get(old,w,i,j),get(d,w,i,j))))return false;
  if((old.plans[w]?.people||1)!==(d.plans[w]?.people||1)||(old.plans[w]?.cooking||'1')!==(d.plans[w]?.cooking||'1'))return false;
 }
 return true;
}
function createHandler({repo,mailer,validDiary,secret,origin='https://slimsprint.ru',demo=false,now=Date.now,onMailError=()=>{},notificationsEnabled=demo&&origin==='https://stage.slimsprint.ru',testPaymentConfig=null,readContent=null,livePaymentConfig=null}){
 if(!repo||!mailer||!validDiary||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Missing configuration');
 if(new URL(origin).origin!==origin||demo&&origin==='https://slimsprint.ru')throw Error('Invalid origin or demo configuration');
 const mac=x=>crypto.createHmac('sha256',secret).update(x).digest('hex');
 const userKey=email=>'user:'+mac(email),sessKey=t=>'session:'+sha(t);
 const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-SS-Request, X-SS-Account','Vary':'Origin','X-Content-Type-Options':'nosniff'};
 const reply=(statusCode,body,extra={})=>({statusCode,headers:{...headers,...extra},body:JSON.stringify(body)});
 const cookie=(t,age)=>`${COOKIE}=${t}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;
 const testPayments=createTestPayments({repo,config:testPaymentConfig,origin,demo,now});
 const livePayments=createLivePayments({repo,config:livePaymentConfig,origin,demo,now});
 const payments=testPayments||livePayments;
 const resultReply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body});
 const publicAccount=u=>({id:u.id,email:u.email,name:u.name||'',workspaceAllowed:demo||Number.isFinite(u.accessUntil)&&u.accessUntil>now(),demo,accessUntil:u.accessUntil||null,...(testPayments?{testPayment:testPayments.publicStatus(u)}:{}),...(livePayments?{livePayment:livePayments.publicStatus(u)}:{})});
 const sessionToken=h=>{const values=String(h.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'=')).map(x=>x.slice(COOKIE.length+1));return values.length===1&&tokenOk(values[0])?values[0]:null};
 async function rate(key,limit,window){const pk='rate:'+mac(key);for(let n=0;n<6;n++){const r=await repo.get(pk),t=now(),v=r&&r.value.expiresAt>t?r.value:{count:0,expiresAt:t+window};if(v.count>=limit)return false;if(await repo.cas(pk,r?.version||0,{...v,count:v.count+1},v.expiresAt))return true;}throw Error('rate contention');}
 async function authenticate(h){const t=sessionToken(h);if(!t)return null;const r=await repo.get(sessKey(t));if(!r||r.value.expiresAt<=now())return null;const u=await repo.get(r.value.userKey);if(!u?.value.password||!u.value.verified||u.value.generation!==r.value.generation)return null;return {session:r,user:u,userKey:r.value.userKey,token:t};}
 async function revoke(h){const t=sessionToken(h);if(!t)return;const r=await repo.get(sessKey(t));if(r)await repo.cas(sessKey(t),r.version,{...r.value,expiresAt:0},now());}
 async function queueMail(message){try{await mailer.send(message)}catch{onMailError()}}
 async function requestEmail(email,kind){const key=userKey(email);for(let n=0;n<6;n++){const r=await repo.get(key);if(kind==='verify'&&r?.value.verified||kind==='reset'&&!r?.value.verified){await queueMail({skip:true});return;}const t=token(),u=r?.value||{id:crypto.randomUUID(),email,name:'',verified:false,generation:token(),accessUntil:null};const expiresAt=now()+(kind==='verify'?24*HOUR:HOUR);const next={...u,[kind+'Token']:{hash:sha(t),expiresAt}};if(!await repo.cas(key,r?.version||0,next,null))continue;const link=origin+'/account/#'+new URLSearchParams({action:kind,email,token:t}).toString();await queueMail({email,kind,link,expiresAt});return;}throw Error('email contention');}
 async function useToken(email,kind,t,password){const key=userKey(email),r=await repo.get(key),u=r?.value,challenge=u?.[kind+'Token'];if(!challenge||challenge.expiresAt<=now()||!safeEqual(challenge.hash,sha(t))||(kind==='verify'?u.verified:!u.verified))return false;const passwordHash=await hashPassword(password);const next={...u,password:passwordHash,verified:true,generation:token()};delete next.verifyToken;delete next.resetToken;return repo.cas(key,r.version,next,null);}
 return async (event,invocation)=>{
  const h=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));if(event.cookies&&Array.isArray(event.cookies)&&!h.cookie)h.cookie=event.cookies.join('; ');
  const method=event.httpMethod||event.requestContext?.http?.method, path=(event.path||event.rawPath||'').replace(/\/$/,'');
  // Only the exact Robokassa server callback bypasses browser CSRF headers;
  // it has an independent, strict signed form protocol. Disabled outside stage.
  if(path==='/payment/result'){
   if(!payments)return resultReply(404,'disabled');
   if(method!=='POST')return resultReply(405,'method');
   try{const r=await payments.result(event,h);return resultReply(r.status,r.text);}catch{return resultReply(503,'unavailable');}
  }
  if(h.origin&&h.origin!==origin)return reply(403,{error:'origin'});
  // Cache only the browser's successful CORS permission check, never API data.
  if(method==='OPTIONS')return h.origin===origin?reply(204,{},{
   'Access-Control-Max-Age':'300','Vary':'Origin, Access-Control-Request-Method, Access-Control-Request-Headers'
  }):reply(403,{error:'origin'});
  // The custom header triggers preflight for cross-origin JS; forms and images cannot forge it.
  if(h['x-ss-request']!=='1'||(method!=='GET'&&h.origin!==origin))return reply(403,{error:'csrf'});
  const ip=event.requestContext?.identity?.sourceIp||event.requestContext?.http?.sourceIp||'unknown';
  try{
   let b={};if(method!=='GET'){if(!/^application\/json(?:;|$)/i.test(String(h['content-type']||'')))return reply(415,{error:'content_type'});const raw=event.isBase64Encoded?Buffer.from(event.body||'','base64').toString('utf8'):event.body||'';if(typeof raw!=='string'||Buffer.byteLength(raw)>160*1024)return reply(413,{error:'size'});try{b=JSON.parse(raw)}catch{return reply(400,{error:'json'})}if(!obj(b))return reply(400,{error:'schema'});}
   if(method==='POST'&&path==='/verify'&&b.action==='meal-reminder'){
    if(!demo||!notificationsEnabled||origin!=='https://stage.slimsprint.ru'||Object.keys(b).length!==2||!tokenOk(b.token))return reply(400,{error:'invalid_link'});
    if(!await rate('ip:meal-reminder:'+ip,30,15*60000))return reply(429,{error:'rate'});
    const result=await notifications.completeAction(repo,b.token,now(),v=>validWorkspace(v,validDiary));
    return reply(result.error?(result.error==='conflict'||result.error==='portion_unavailable'?409:400):200,result);
   }
   if(method==='POST'&&['/register','/forgot','/login','/verify','/reset'].includes(path)){
    const email=emailOf(b.email);if(!email)return reply(400,{error:'email'});
    if(!await rate('ip:'+path+':'+ip, path==='/login'?30:20,15*60*1000))return reply(429,{error:'rate'});
    if(!await rate('email:'+path+':'+email,path==='/login'?8:4,HOUR))return reply(429,{error:'rate'});
    if(path==='/register'||path==='/forgot'){await requestEmail(email,path==='/register'?'verify':'reset');return reply(202,{ok:true});}
    if(!passwordOk(b.password))return reply(400,{error:'password'});
    if(path==='/verify'||path==='/reset'){if(!newPasswordOk(b.password))return reply(400,{error:'weak_password'});if(!tokenOk(b.token)||!await useToken(email,path.slice(1),b.token,b.password))return reply(400,{error:'invalid_link'});return reply(200,{ok:true});}
    const key=userKey(email),r=await repo.get(key),u=r?.value;
    if(!await verifyPassword(b.password,u?.password)||!u?.verified)return reply(401,{error:'credentials'});
    await revoke(h);const t=token(),expiresAt=now()+SESSION_TTL;
    if(!await repo.cas(sessKey(t),0,{userKey:key,generation:u.generation,expiresAt},expiresAt))throw Error('session collision');
    return reply(200,{account:publicAccount(u)},{'Set-Cookie':cookie(t,SESSION_TTL/1000)});
   }
   const context=await authenticate(h);if(!context){
    // Stage-only operational heartbeat. No identifiers, settings, counts or diary data.
    if(demo&&notificationsEnabled&&origin==='https://stage.slimsprint.ru'&&method==='GET'&&path==='/session'&&h.origin===origin&&h['x-ss-diagnostics']==='reminder-heartbeat'){
     let scheduler={active:false,lastTick:null,healthy:false,storageReadable:false,observation:null};try{scheduler=await notifications.health(repo,now());}catch(e){scheduler.storageFailure=storageFailureInfo(e);}
     return reply(401,{error:'auth',scheduler});
    }
    return reply(401,{error:'auth'});
   }
   const u=context.user.value;
   if(path==='/session'&&method==='GET')return reply(200,{account:publicAccount(u)});
   // Every account-specific operation binds to the account that opened the page, including GET.
   if(h['x-ss-account']!==u.id)return reply(409,{error:'account_changed'});
   if(path==='/content'&&method==='GET'){
    if(origin!=='https://slimsprint.ru'||demo||typeof readContent!=='function')return reply(404,{error:'route'});
    if(h.origin!==origin)return reply(403,{error:'origin'});
    if(!publicAccount(u).workspaceAllowed)return reply(403,{error:'access'});
    const q=event.queryStringParameters||{},multi=event.multiValueQueryStringParameters;
    if(!obj(q)||Object.keys(q).length!==1||!allowedFile(q.file)||multi&&(Object.keys(multi).length!==1||!Array.isArray(multi.file)||multi.file.length!==1||multi.file[0]!==q.file))return reply(400,{error:'file'});
    const data=await readContent(q.file,invocation);
    if(!Buffer.isBuffer(data)||data.length===0||data.length>MAX_BYTES)return reply(503,{error:'unavailable'});
    return {statusCode:200,headers:{...headers,'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','Content-Disposition':'attachment','Content-Security-Policy':"default-src 'none'; sandbox"},isBase64Encoded:true,body:data.toString('base64')};
   }
   if(path==='/payment/checkout'&&method==='POST'){
    if(!payments)return reply(404,{error:'route'});
    const r=await payments.checkout(context,b);
    return reply(r.error?(r.error==='payment_ack'?400:r.error==='payment_unavailable'?503:409):200,r);
   }
   if(path==='/logout'&&method==='POST'){await revoke(h);return reply(200,{ok:true},{'Set-Cookie':cookie('',0)});}
   if(path==='/profile'&&method==='PUT'){if(typeof b.name!=='string'||b.name.trim().length>80||/[\u0000-\u001f\u007f]/.test(b.name))return reply(400,{error:'name'});const next={...u,name:b.name.trim()};if(!await repo.cas(context.userKey,context.user.version,next,null))return reply(409,{error:'conflict'});return reply(200,{account:publicAccount(next)});}
   if(path==='/workspace'&&['GET','PUT'].includes(method)){
    const notifyStage=demo&&notificationsEnabled;
    if(method==='PUT'&&'notifications' in b){if(!notifyStage||b.account!==u.id||Object.keys(b).length!==2)return reply(400,{error:'schema'});if(b.notifications?.enabled&&!publicAccount(u).workspaceAllowed)return reply(403,{error:'access'});const result=await notifications.save(repo,u.id,context.userKey,b.notifications,now());return reply(result.error?(result.error==='conflict'?409:result.error==='schema'?400:503):200,{account:u.id,...result});}
    if(!publicAccount(u).workspaceAllowed)return reply(403,{error:'access'});
    const key='workspace:'+u.id;
    if(method==='GET'){const row=await repo.get(key);return reply(200,{account:u.id,revision:row?.version||0,workspace:row?.value||null,...(notifyStage?{notifications:await notifications.read(repo,u.id,now())}:{})});}
    if(b.account!==u.id||!Number.isSafeInteger(b.revision)||b.revision<0||b.revision>=Number.MAX_SAFE_INTEGER||!validWorkspace(b.workspace,validDiary))return reply(400,{error:'schema'});
    let next=b.workspace;
    const previous=await repo.get(key);
    if((previous?.version||0)!==b.revision)return reply(409,{error:'conflict'});
    // Older clients must not erase saved restrictions or reminder preferences.
    if(!('reminders' in next)&&previous?.value.reminders)next={...next,reminders:previous.value.reminders};
    if(!('restrictions' in next.diary))next={...next,diary:{...next.diary,restrictions:[...new Set([...notifications.restrictionsOf(previous?.value.diary),...notifications.restrictionsOf(next.diary)])].sort((a,b)=>a-b)}};
    if(!validWorkspace(next,validDiary)||!validRestrictionTransition(previous?.value,next))return reply(400,{error:'schema'});
    if(!validHistoryTransition(previous?.value,next,now()))return reply(409,{error:'history_protected'});
    if(!await repo.cas(key,b.revision,next,null))return reply(409,{error:'conflict'});return reply(200,{account:u.id,revision:b.revision+1});
   }
   return reply(404,{error:'route'});
  }catch{return reply(503,{error:'unavailable'});}
 };
}
module.exports={validHistoryTransition,validRestrictionTransition,createHandler,hashPassword,verifyPassword,profileFloor,validWorkspace,emailOf};

