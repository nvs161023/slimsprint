'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {catalog,measure,norm,setSignature}=require('./audit-recipe-quality.cjs');
const {correctedWave,correctedPreview}=require('./preview-recipe-corrections.cjs');
const R=require('../docs/dev/menu/recipe-instructions.js');
const wave=correctedWave(),baseline=catalog(),ids=new Set(wave.corrections.map(c=>c.id)),recipes=wave.baseline.recipes.filter(r=>ids.has(r.id));
const liquid=/(\d+)(?:[–-](\d+))? мл (воды|питьевой воды|горячей воды|холодной воды|тёплой воды|кипятка|отвара|супа) на порцию/g;
test('all 111 corrected recipes render at six scales with current ingredients and explicit liquid quantities',()=>{
 assert.equal(recipes.length,111);let count=0;
 for(const r of recipes){
  assert.equal(r.steps,r.guide.steps.map(x=>x.text).join(' '));
  assert.equal(new Set(r.ingredients.map(x=>x[0])).size,r.ingredients.length);
  for(const [id,g] of r.ingredients){assert.ok(baseline.foods[id],r.id);assert.ok(Number.isFinite(g)&&g>0,r.id);}
  for(const scale of [.4,.5,1,2,3,12]){
   const g=R.instructions(r,scale);assert.equal(g.steps.length,r.guide.steps.length,r.id);
   for(const [id,mass] of r.ingredients)assert.ok(g.steps[0].text.includes(R.ingredientMeasure(id,mass*scale)),r.id+' ingredient '+id);
   for(let j=0;j<g.steps.length;j++){
    const expected=r.guide.steps[j].text.replace(liquid,(_,a,b,unit)=>String(Math.max(1,Math.round(a*scale)))+(b?'–'+Math.max(1,Math.round(b*scale)):'')+' мл '+unit);
    assert.ok(g.steps[j].text.endsWith(expected),r.id+' '+scale);
    assert.doesNotMatch(g.steps[j].text,/undefined|NaN|— 0 г(?:;|\.)|\d+ мл [^.;,]{0,40} на порцию/,r.id+' '+scale);
   }count++;
  }
 }assert.equal(count,666);
 assert.match(R.instructions(recipes.find(r=>r.id===139),.4).steps[0].text,/корица.*щепотка/);
 console.log('Corrected instructions: '+count+' recipe/scale combinations');
});
test('corrected 1148-recipe preview has matching server records and excludes every blocked ingredient',()=>{
 const p=correctedPreview(),a=p.api;assert.equal(p.data.recipes.length,1148);assert.equal(Object.keys(p.server).length,1148);
 for(const r of recipes){const n=a.nutrition(r);assert.ok(Math.abs(n.k-p.server[r.id].kcal)<1e-7,r.id);assert.deepEqual(p.server[r.id].ingredients,r.ingredients.map(x=>x[0]));assert.equal(a.batchLimit(r),1);assert.ok(a.eligible(r.type,[]).some(x=>x.id===r.id));for(const [id] of r.ingredients)assert.ok(!a.eligible(r.type,[id]).some(x=>x.id===r.id),r.id+' excluded '+id);}
 for(const m of [3,4,5,6]){
  const blocked=[171287,323604,323697,172191,9000001,328841,170886,330137,330415,171284,746766,171267,172217,173432,9000002,171241,173420];
  const days=a.plan(2000,m,blocked,[],0,6,2,[],'mixed','second',30,'normal',{},'1');assert.equal(days.length,7);
  for(const day of days){assert.equal(day.length,m);for(const x of day){if(x.free)continue;assert.ok(x.recipe.min<=30);assert.ok(x.recipe.ingredients.every(([id])=>!blocked.includes(id)));assert.ok(x.scale>=.4&&x.scale<=2);}}
 }
 assert.equal(wave.photoStatus,'blocked_pending_111_replacement_photos_and_50_expansion_photos');
});
