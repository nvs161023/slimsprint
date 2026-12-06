'use strict';
const crypto=require('node:crypto');
const catalog=require('./catalog.json');
const restrictionsOf=d=>new Set(Array.isArray(d?.restrictions)?d.restrictions:Object.values(d?.plans||{}).flatMap(p=>p.blocked||[]));
const restricted=(d,x)=>!x.free&&!!catalog[x.id]?.ingredients.some(id=>restrictionsOf(d).has(id));
const REG='notifications:subscriptions:v1', HEART='notifications:heartbeat:v1', OBS='notifications:timer-observation:v1', DAY=86400000;
const TRIGGER_ID='a1smq5stf5472u0fntr5';
const idOk=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const timeOk=x=>typeof x==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(x);
const empty=()=>({revision:0,enabled:false,zone:'Europe/Moscow',meal:false,times:['08:00','13:00','19:00','11:00','16:00','21:00'],weekly:false,weeklyTime:'19:00'});
function zoneOk(zone){if(typeof zone!=='string'||zone.length>80||!(/^(?:[A-Za-z0-9_+-]+\/)+[A-Za-z0-9_+-]+$|^UTC$/).test(zone))return false;try{new Intl.DateTimeFormat('en',{timeZone:zone});return true}catch{return false}}
function validPrefs(p){return p&&typeof p==='object'&&Object.keys(p).length===7&&Number.isSafeInteger(p.revision)&&p.revision>=0&&p.revision<Number.MAX_SAFE_INTEGER&&typeof p.enabled==='boolean'&&typeof p.meal==='boolean'&&typeof p.weekly==='boolean'&&zoneOk(p.zone)&&Array.isArray(p.times)&&p.times.length===6&&p.times.every(timeOk)&&timeOk(p.weeklyTime)&&(!p.enabled||p.meal||p.weekly)}
function publicPrefs(entry){return entry?Object.fromEntries(Object.keys(empty()).map(k=>[k,entry[k]])):empty()}
async function health(repo,now){const [h,o]=await Promise.all([repo.get(HEART),repo.get(OBS)]),at=h?.value?.at;const valid=Number.isSafeInteger(at)&&at>=0&&at<=now,active=valid&&now-at<15*60000;return {active,lastTick:valid?new Date(at).toISOString():null,healthy:active&&h.value.failed===0,storageReadable:true,observation:o?.value||null}}
async function read(repo,id,now){const [registry,heartbeat]=await Promise.all([repo.get(REG),repo.get(HEART)]);return {preferences:publicPrefs(registry?.value[id]),available:Number.isFinite(heartbeat?.value?.at)&&heartbeat.value.at<=now&&now-heartbeat.value.at<15*60000}}
async function save(repo,id,userKey,p,now){if(!idOk(id)||!/^user:[0-9a-f]{64}$/.test(userKey)||!validPrefs(p))return {error:'schema'};
 for(let i=0;i<6;i++){const row=await repo.get(REG),entries=row?.value||{},old=entries[id];if((old?.revision||0)!==p.revision)return {error:'conflict'};
  if(p.enabled){const heartbeat=await repo.get(HEART);if(!Number.isFinite(heartbeat?.value?.at)||heartbeat.value.at>now||now-heartbeat.value.at>=15*60000)return {error:'notifications_unavailable'};if(!old?.enabled&&Object.values(entries).filter(x=>x.enabled).length>=20)return {error:'notifications_capacity'}}
  if(!old&&Object.keys(entries).length>=100)return {error:'notifications_capacity'};
  const next={...p,revision:p.revision+1,userKey};if(await repo.cas(REG,row?.version||0,{...entries,[id]:next},null))return {preferences:publicPrefs(next)};
 }return {error:'conflict'}
}
function local(ms,zone){const a=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return {date:a.year+'-'+a.month+'-'+a.day,minute:Number(a.hour)*60+Number(a.minute)}}
function dateDay(start,date){return Math.floor((Date.parse(date+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/DAY)+1}
function within(t,minute){const [h,m]=t.split(':').map(Number),delta=minute-h*60-m;return delta>=0&&delta<10}
function due(p,workspace,date,minute){const n=dateDay(workspace.startDate,date),d=workspace.diary,slots=[];if(p.meal&&n>=1&&n<=30){const w=Math.floor((n-1)/7),day=(n-1)%7,row=d.plans?.[w]?.days?.[day]||[];row.slice(0,6).forEach((x,i)=>{const key=[w,day,i,x.free?'free':x.id,x.free?x.k:x.scale.toFixed(5)].join(':');if(!restricted(d,x)&&!d.checks?.[key]&&within(p.times[i],minute))slots.push('meal'+i)})}const w=[8,15,22,29,31].indexOf(n);if(p.weekly&&w>=0&&d.plans?.[w]&&within(p.weeklyTime,minute))slots.push('weekly'+w);return slots}
async function claim(repo,id,date,slots,now){const key='notifications:claim:'+id+':'+date;for(let i=0;i<6;i++){const row=await repo.get(key),old=row?.value?.slots||[],fresh=slots.filter(s=>!old.includes(s));if(!fresh.length)return [];if(await repo.cas(key,row?.version||0,{slots:[...old,...fresh]},now+3*DAY))return fresh}return []}
const actionKey=t=>'notifications:action:'+crypto.createHash('sha256').update(t).digest('hex');
const mealKey=(w,d,i,x)=>[w,d,i,x.free?'free':x.id,x.free?x.k:x.scale.toFixed(5)].join(':');
async function issueAction(repo,id,p,user,workspace,date,fresh,now){
 if(fresh.length!==1||!/^meal[0-5]$/.test(fresh[0]))return null;
 const n=dateDay(workspace.startDate,date),w=Math.floor((n-1)/7),d=(n-1)%7,i=Number(fresh[0].slice(4)),x=workspace.diary.plans?.[w]?.days?.[d]?.[i];
 if(!x||restricted(workspace.diary,x)||workspace.diary.checks?.[mealKey(w,d,i,x)])return null;
 const token=crypto.randomBytes(32).toString('base64url'),expiresAt=now+DAY;
 const value={id,userKey:p.userKey,generation:user.generation||null,startDate:workspace.startDate,w,d,i,meal:mealKey(w,d,i,x),expiresAt,state:'ready'};
 return await repo.cas(actionKey(token),0,value,expiresAt)?token:null;
}
async function completeAction(repo,token,now,validate){
 const key=actionKey(token),action=await repo.get(key),a=action?.value;
 if(!a||a.expiresAt<=now)return {error:'invalid_link'};
 if(a.state==='done')return {ok:true,already:true};
 if(a.state!=='ready')return {error:'invalid_link'};
 const [user,reg]=await Promise.all([repo.get(a.userKey),repo.get(REG)]);
 if(!user?.value?.verified||!user.value.password||user.value.id!==a.id||(user.value.generation||null)!==a.generation||!reg?.value[a.id]?.enabled||!reg.value[a.id].meal)return {error:'invalid_link'};
 const workspaceKey='workspace:'+a.id;
 // Reserve the one-time action first. A failed/interrupted write fails closed rather than
 // allowing a replay to re-mark a meal the user subsequently unchecked.
 if(!await repo.cas(key,action.version,{...a,state:'pending'},a.expiresAt))return {error:'conflict'};
 for(let attempt=0;attempt<6;attempt++){
  const row=await repo.get(workspaceKey),v=row?.value,diary=v?.diary,days=diary?.plans?.[a.w]?.days,x=days?.[a.d]?.[a.i];
  if(!v||v.startDate!==a.startDate||!x||mealKey(a.w,a.d,a.i,x)!==a.meal||restricted(diary,x)||!validate(v))return {error:'invalid_link'};
  const already=!!diary.checks[a.meal];
  if(!already){
   // Match the same prepared batch in the diary and preserve discarded portions.
   for(const [k,record] of Object.entries(diary.prepared||{})){
    const [w,start,end,slot,id,scale,count]=JSON.parse(k);
    if(w!==a.w||slot!==a.i||a.d<start||a.d>end||x.free||x.id!==id||x.scale!==scale)continue;
    let consumed=0;
    for(let d=start;d<=end;d++){const m=days[d]?.[slot];if(m&&diary.checks[mealKey(w,d,slot,m)])consumed++;}
    if(consumed+(record.discarded||0)>=count)return {error:'portion_unavailable'};
   }
   const next={...v,diary:{...diary,checks:{...diary.checks,[a.meal]:true}}};
   if(!validate(next))return {error:'invalid_link'};
   if(!await repo.cas(workspaceKey,row.version,next,null))continue;
  }
  await repo.cas(key,action.version+1,{...a,state:'done'},a.expiresAt);
  return {ok:true,already};
 }
 return {error:'conflict'};
}
async function tick({repo,mailer,now=Date.now(),demo=false,emailOf}){if(!demo)throw Error('Stage only');const row=await repo.get(REG),entries=Object.entries(row?.value||{}).filter(([id,p])=>idOk(id)&&p.enabled&&validPrefs(publicPrefs(p))).slice(0,20);let queued=0,failed=0;
 for(const [id,p] of entries){try{const {date,minute}=local(now,p.zone);if(!(p.meal&&p.times.some(t=>within(t,minute))||p.weekly&&within(p.weeklyTime,minute)))continue;
  const [user,workspace,current]=await Promise.all([repo.get(p.userKey),repo.get('workspace:'+id),repo.get(REG)]);
  if(current?.value[id]?.revision!==p.revision||!current.value[id].enabled||!user?.value?.verified||!user.value.password||user.value.id!==id||emailOf(user.value.email)!==user.value.email||!workspace?.value?.profile||!workspace.value.diary)continue;
  const slots=due(p,workspace.value,date,minute);if(!slots.length)continue;
  const fresh=await claim(repo,id,date,slots,now);if(!fresh.length)continue;
  // Claim before enqueue: do not automatically retry an ambiguous enqueue (avoid duplicate mail).
  const actionToken=await issueAction(repo,id,p,user.value,workspace.value,date,fresh,now);
  await mailer.send({kind:'reminder',email:user.value.email,expiresAt:now+10*60000,messageId:id+'-'+date+'-'+fresh.join('-'),...(actionToken?{actionToken}:{})});queued++;
 }catch{failed++}}
 for(let i=0;i<3;i++){const h=await repo.get(HEART);if(h?.value?.at>now||await repo.cas(HEART,h?.version||0,{at:now,queued,failed},null))break}
 return {queued,failed}
}
// Only a direct stage trigger envelope may run the scheduler; HTTP bodies are never unwrapped.
function isHttp(e){return !!e&&typeof e==='object'&&['httpMethod','requestContext','headers','multiValueHeaders','body','path','url','queryStringParameters','multiValueQueryStringParameters','isBase64Encoded','method','rawPath','rawQueryString'].some(k=>Object.hasOwn(e,k))}
function inspectTimer(e){
 const m=Array.isArray(e?.messages)?e.messages[0]:undefined;
 const shape=e===null?'null':Array.isArray(e)?'array':typeof e;
 const eventTypeMatches=m?.event_metadata?.event_type==='yandex.cloud.events.serverless.triggers.TimerMessage';
 const folderMatches=m?.event_metadata?.folder_id==='b1gg0r73rbon92200col';
 const payloadMatches=m?.details?.payload==='slimsprint-stage-reminders-v1';
 const triggerMatches=m?.details?.trigger_id===TRIGGER_ID;
 const single=Array.isArray(e?.messages)&&e.messages.length===1;
 return {shape,single,eventTypeMatches,folderMatches,payloadMatches,triggerMatches,matched:shape==='object'&&!isHttp(e)&&single&&eventTypeMatches&&folderMatches&&payloadMatches&&triggerMatches};
}
function isTimer(e){return inspectTimer(e).matched}
async function observe(repo,summary,outcome,now=Date.now()){
 try{for(let i=0;i<3;i++){const old=await repo.get(OBS);if(old?.value?.at>now||await repo.cas(OBS,old?.version||0,{at:now,...summary,outcome},null))return}}catch{console.error('Stage timer observation storage unavailable')}
}
async function runTimer({repo,event,tick}){
 const summary=inspectTimer(event);
 if(!summary.matched){await observe(repo,summary,'rejected');return false}
 await observe(repo,summary,'received');
 try{const result=await tick();await observe(repo,summary,'completed');return result}
 catch(error){await observe(repo,summary,'failed');console.error('Stage reminder scheduler failed');throw error}
}
module.exports={restrictionsOf,restricted,completeAction,REG,HEART,OBS,TRIGGER_ID,health,empty,validPrefs,read,save,local,due,tick,isTimer,isHttp,inspectTimer,runTimer};

