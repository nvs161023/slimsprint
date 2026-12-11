'use strict';
// A read-only corrected catalog. Never serve old photos or legacy cooking metadata as approved replacements.
const fs=require('node:fs'),path=require('node:path');
const {catalog,measure}=require('./audit-recipe-quality.cjs');
const {loadWave,preview}=require('./preview-recipe-expansion.cjs');
const root=path.join(__dirname,'..','nutrition');
const read=f=>JSON.parse(fs.readFileSync(path.join(root,f),'utf8'));
const files=["recipe-quality-baseline-1098.json","recipe-corrections-breakfasts-139-171.json","recipe-corrections-breakfasts-476-558.json","recipe-corrections-breakfasts-621-716.json","recipe-corrections-699-708.json","recipe-corrections-803-1044.json","recipe-corrections-soups-959-976.json","recipe-corrections-salads-734-743.json"];
function loadCorrections(){
 const baseline=read(files[0]),entries=files.flatMap(f=>{const x=read(f);return x.corrections??x.proposedCorrections});
 if(entries.length!==111||new Set(entries.map(c=>c.id)).size!==111)throw Error('Incorrect correction count');
 if(baseline.flags.some(f=>!entries.some(c=>c.id===f.id)))throw Error('Uncovered flagged recipe');
 return entries;
}
function correctedWave(){
 const wave=loadWave(),entries=loadCorrections(),map=new Map(entries.map(c=>[c.id,c]));
 const recipes=wave.baseline.recipes.map(old=>{
  const c=map.get(old.id);if(!c)return old;
  const p=c.proposed;
  if(old.n!==c.previous.name||JSON.stringify(old.ingredients)!==JSON.stringify(c.previous.ingredients))throw Error('Stale correction '+old.id);
  if(!p.steps?.trim()||!Number.isInteger(p.min)||p.min<=0)throw Error('Incomplete instructions '+old.id);
  // Sentence groups are a preview scaffold, not manually reviewed culinary steps.
  const sentences=p.steps.trim().split(/(?<=[.!?])\s+/);
  const groups=[];const chunk=Math.max(1,Math.ceil(sentences.length/4));
  for(let i=0;i<sentences.length;i+=chunk)groups.push({title:'Шаг '+(groups.length+1),text:sentences.slice(i,i+chunk).join(' ')});
  // Reset old derived attributes and storage claims; preserve only identity and meal slots.
  const recipe={id:old.id,type:old.type,...(old.course?{course:old.course}:{}),...(old.mealTypes?{mealTypes:old.mealTypes}:{}),n:p.name,ingredients:p.ingredients,min:p.min,steps:p.steps,guide:{family:'curated',quantityMode:'per-serving-v1',steps:groups},storage:{maxPortions:1,reviewed:false},defaultServings:1,category:old.type==='breakfast'?'Завтраки':old.type==='snack'?'Перекусы':old.course==='soup'?'Супы':'Вторые блюда'};
  const n=measure(recipe,wave.baseline.foods);for(const k of ['k','p','f','c','g'])if(!Number.isFinite(n[k])||!Number.isFinite(p.computed[k])||Math.abs(n[k]-p.computed[k])>.11)throw Error('Nutrition mismatch '+old.id+' '+k);
  return recipe;
 });
 return {...wave,baseline:{...wave.baseline,recipes},corrections:entries,photoStatus:'blocked_pending_111_replacement_photos_and_50_expansion_photos'};
}
function correctedPreview(){return preview(correctedWave())}
module.exports={loadCorrections,correctedWave,correctedPreview};
