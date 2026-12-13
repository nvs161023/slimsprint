(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SlimSprintReminders=factory()})(typeof window==='undefined'?globalThis:window,function(){
'use strict';
const defaults=['08:00','13:00','19:00','11:00','16:00','17:30'],validTime=t=>typeof t==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t);
function normalize(x){return {enabled:x?.enabled===true,times:defaults.map((t,i)=>validTime(x?.times?.[i])?x.times[i]:t),weekly:x?.weekly===true,weeklyTime:validTime(x?.weeklyTime)?x.weeklyTime:'19:00',system:x?.system===true}}
// Display order only. Stable slot IDs remain the same for saved plans, checks and email tokens.
function orderedSlots(count,times){const schedule=normalize({times}).times;return Array.from({length:Math.max(0,Math.min(6,Number(count)||0))},(_,i)=>i).sort((a,b)=>schedule[a].localeCompare(schedule[b])||a-b)}
function day(start,date){return Math.floor((Date.parse(date+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000)+1}
function mealKey(w,d,i,x){return [w,d,i,x.free?'free':x.id,x.free?x.k:x.scale.toFixed(5)].join(':')}
function due(prefs,state,start,date,minute,sent,allowed=()=>true){const n=day(start,date),out=[];if(!Number.isFinite(n))return out;const inWindow=t=>{const [h,m]=t.split(':').map(Number),delta=minute-h*60-m;return delta>=0&&delta<5};const add=(id,kind,index)=>{const key=date+':'+id;if(!sent.has(key))out.push({key,kind,index})};if(prefs.enabled&&n>=1&&n<=30){const w=Math.floor((n-1)/7),d=(n-1)%7,row=state.plans[w]?.days?.[d]||[];row.slice(0,6).forEach((x,i)=>{if(allowed(x)&&!state.checks[mealKey(w,d,i,x)]&&inWindow(prefs.times[i]))add('meal'+i,'meal',i)})}const w=[8,15,22,29,31].indexOf(n);if(prefs.weekly&&w>=0&&state.plans[w]&&inWindow(prefs.weeklyTime))add('week'+w,'weekly',w);return out}
function summary(p,w,checks,ratings,weights,start,date){const elapsed=day(start,date),firstDay=w*7+1,lastDay=Math.min(w*7+7,30),liked=new Set();let done=0,days=0;for(const [d,row] of (p?.days||[]).entries()){if(firstDay+d>Math.min(elapsed,lastDay))break;let recorded=false;for(const [i,x] of row.entries())if(checks[mealKey(w,d,i,x)]){done++;recorded=true;if(!x.free&&ratings[x.id]>=4)liked.add(x.id)}if(recorded)days++}const records=weights.filter(x=>{const n=day(start,x.date);return n>=firstDay&&n<=Math.min(lastDay,elapsed)}).sort((a,b)=>a.date.localeCompare(b.date));return {done,days,liked:[...liked],records}}
return {normalize,validTime,due,summary,mealKey,orderedSlots};
});

