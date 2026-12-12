'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {measure,norm}=require('./audit-recipe-quality.cjs');
const {correctedWave}=require('./preview-recipe-corrections.cjs');
const {preview}=require('./preview-recipe-expansion.cjs');
const R=require('../docs/dev/menu/recipe-instructions.js');
const dir=path.join(__dirname,'..','nutrition');
const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
const wave=correctedWave();
const files=read('recipe-growth-index-1500-audit-v19.json').sourceFiles.filter(f=>/^recipe-expansion-\d+-\d+\.json$/.test(f));
const candidates=files.flatMap(f=>read(f).candidates);
const queueFiles=fs.readdirSync(dir).filter(f=>/^recipe-photo-queue-\d+-\d+\.json$/.test(f)&&f!=='recipe-photo-queue-1183-1202.json');
const queues=queueFiles.flatMap(f=>read(f).entries);
const queue=new Map(queues.map(e=>[e.id,e]));
const round=n=>Math.round(n*10)/10;
const overlap=(a,b)=>{const x=new Set(a.ingredients.map(i=>i[0])),y=new Set(b.ingredients.map(i=>i[0]));const same=[...x].filter(k=>y.has(k)).length;return same/(x.size+y.size-same)};
test('all expansion waves: unique recipes, photo briefs, nutritional targets and scaled instructions',()=>{
 assert.ok(candidates.length>=50&&candidates.length<=402);
 assert.equal(queue.size,queues.length); // Historical photo queues cover only early waves; release queue is tested separately.
 const prior=[...wave.baseline.recipes],ids=new Set(prior.map(r=>r.id)),forms=new Set(prior.map(r=>r.replacementFamily).filter(Boolean));
 for(let i=0;i<candidates.length;i++){
  const {recipe:r,computed:n}=candidates[i];assert.equal(r.id,1105+i);assert.ok(!ids.has(r.id));
  assert.ok(!forms.has(r.replacementFamily));assert.equal(r.replacementFamily,r.culinaryForm);
  for(const other of prior){assert.notEqual(norm(r.n),norm(other.n),r.id);assert.ok(overlap(r,other)<.75,'Near-duplicate '+r.id+' / '+other.id);}
  assert.ok(['breakfast','main','snack'].includes(r.type));if(r.type==='main')assert.ok(['soup','second'].includes(r.course));
  assert.equal(new Set(r.ingredients.map(([id])=>id)).size,r.ingredients.length);
  for(const [id,g] of r.ingredients){assert.ok(wave.baseline.foods[id]);assert.ok(Number.isFinite(g)&&g>0);assert.notEqual(id,175204);}
  const v=measure(r,wave.baseline.foods);for(const k of ['k','p','f','c','g'])assert.equal(n[k],round(v[k]),r.id+' '+k);
  assert.ok(v.k>=(r.type==='snack'?100:r.type==='breakfast'?250:300)&&v.k<=(r.type==='snack'?350:r.type==='breakfast'?650:800),r.id);
  if(r.type!=='snack')assert.ok(v.p>=15,r.id);assert.ok(v.g<=850);
  assert.ok(Number.isInteger(r.min)&&r.min>=10&&r.min<=120);
  assert.equal(r.steps,r.guide.steps.map(x=>x.text).join(' '));assert.ok(r.guide.steps.length>=3);assert.equal(r.guide.quantityMode,'per-serving-v1');
  for(const scale of [.4,.5,1,2,3,12]){
   const g=R.instructions(r,scale);assert.equal(g.steps.length,r.guide.steps.length);
   for(const [id,mass] of r.ingredients)assert.ok(g.steps[0].text.includes(R.ingredientMeasure(id,mass*scale)),r.id);
   for(const st of g.steps)assert.doesNotMatch(st.text,/undefined|NaN|— 0 г(?:;|\.)|\d+ мл [^.;,]{0,40} на порцию/,r.id+' '+scale);
  }
  const e=queue.get(r.id);if(e){assert.equal(e.name,r.n);assert.equal(e.path,'docs/dev/menu/images/recipe-'+r.id+'.webp');assert.ok(e.scene.trim());assert.deepEqual(e.ingredients,r.ingredients.map(([id,g])=>({id,name:wave.baseline.foods[id].n,grams:g})));if(e.preparation)assert.equal(e.preparation,r.steps);}
  prior.push(r);ids.add(r.id);forms.add(r.replacementFamily);
 }
 assert.equal(prior.length,1098+candidates.length);console.log('Preview count: '+prior.length+' / 1500; expansion '+candidates.length+' / 402');
});
test('all expansion waves work in the real planner and server catalog',()=>{
 const p=preview({...wave,candidates}),a=p.api;
 assert.equal(p.data.recipes.length,1098+candidates.length);assert.equal(Object.keys(p.server).length,p.data.recipes.length);
 for(const {recipe:r} of candidates){assert.ok(Math.abs(a.nutrition(r).k-p.server[r.id].kcal)<1e-7);assert.equal(a.batchLimit(r),1);assert.ok(a.eligible(r.type,[]).some(x=>x.id===r.id));for(const [id] of r.ingredients)assert.ok(!a.eligible(r.type,[id]).some(x=>x.id===r.id));}
 for(const m of [3,4,5,6]){
  const blocked=[171287,323604,323697,172191],days=a.plan(2000,m,blocked,[],0,6,2,[],'mixed','second',30,'normal',{},'1');
  assert.equal(days.length,7);for(const day of days){assert.equal(day.length,m);for(const x of day){if(x.free)continue;assert.ok(x.recipe.min<=30);assert.ok(x.recipe.ingredients.every(([id])=>!blocked.includes(id)));assert.ok(x.scale>=.4&&x.scale<=2);}}
 }
});
