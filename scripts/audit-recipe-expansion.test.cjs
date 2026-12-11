'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {test}=require('node:test');
const {catalog,measure,norm,setSignature}=require('./audit-recipe-quality.cjs');
const root=path.join(__dirname,'..'),data=catalog();
const files=['recipe-expansion-1105-1128.json','recipe-expansion-1129-1154.json'];
const batch=files.flatMap(f=>{const x=JSON.parse(fs.readFileSync(path.join(root,'nutrition',f),'utf8'));assert.equal(x.baseline.recipeCount,data.recipes.length);assert.equal(x.rejected.length,0);return x.candidates});
const allowedTypes=new Set(['breakfast','main','snack']);
const round=x=>Math.round(x*10)/10;
const overlap=(a,b)=>{const x=new Set(a.ingredients.map(i=>i[0])),y=new Set(b.ingredients.map(i=>i[0]));const same=[...x].filter(k=>y.has(k)).length;return same/(x.size+y.size-same)};
test('first 50 candidates have contiguous unused IDs, novel ingredient sets and culinary forms',()=>{
 assert.equal(batch.length,50);
 const ids=new Set(data.recipes.map(r=>r.id)),names=new Set(data.recipes.map(r=>norm(r.n))),sets=new Set(data.recipes.map(setSignature)),forms=new Set(data.recipes.map(r=>r.replacementFamily).filter(Boolean));
 const prior=[...data.recipes];
 for(let i=0;i<batch.length;i++){
  const r=batch[i].recipe;assert.equal(r.id,1105+i);assert.ok(!ids.has(r.id),r.n);assert.ok(!names.has(norm(r.n)),r.n);assert.ok(!sets.has(setSignature(r)),r.n);assert.ok(!forms.has(r.replacementFamily),r.n);assert.equal(r.replacementFamily,r.culinaryForm);
  for(const p of prior)assert.ok(overlap(r,p)<.75,'Near-identical ingredient sets require editorial replacement: '+r.id+' / '+p.id);
  ids.add(r.id);names.add(norm(r.n));sets.add(setSignature(r));forms.add(r.replacementFamily);prior.push(r);
 }
});
test('all candidate ingredients, energy, protein, weights and recipe steps are structurally valid',()=>{
 const groups={breakfast:0,second:0,soup:0,snack:0};let quick=0,eggBreakfasts=0;
 for(const {recipe:r,computed:n,review} of batch){
  assert.ok(allowedTypes.has(r.type),r.n);
  if(r.type==='main')assert.ok(['soup','second'].includes(r.course),r.n);
  groups[r.type==='main'?r.course:r.type]++;
  if(r.min<=30)quick++;if(r.type==='breakfast'&&r.ingredients.some(([id])=>[171287,323604,323697,172191].includes(id)))eggBreakfasts++;
  assert.ok(Number.isInteger(r.min)&&r.min>=10&&r.min<=60,r.n);
  assert.equal(new Set(r.ingredients.map(i=>i[0])).size,r.ingredients.length,r.n);
  for(const [id,g] of r.ingredients){assert.ok(data.foods[id],r.n);assert.ok(Number.isFinite(g)&&g>0,r.n);assert.notEqual(id,175204,'Use a clearly defined drained product instead of ambiguous canned white beans');}
  const actual=measure(r,data.foods);
  for(const k of ['k','p','f','c','g'])assert.equal(n[k],round(actual[k]),r.n+' '+k);
  assert.ok(actual.k>=(r.type==='snack'?100:r.type==='breakfast'?250:300)&&actual.k<=(r.type==='snack'?350:r.type==='breakfast'?650:800),r.n);
  if(r.type!=='snack')assert.ok(actual.p>=15,r.n);
  assert.ok(actual.g<=850,r.n);
  assert.ok(r.category&&r.defaultServings===1&&r.guide.steps.length>=3,r.n);
  for(const s of r.guide.steps)assert.ok(s.title.trim()&&s.text.trim().length>=35,r.n);
  assert.equal(r.steps,r.guide.steps.map(x=>x.text).join(' '),r.n);
  assert.equal(r.storage.reviewed,false);assert.equal(r.storage.maxPortions,1);
  assert.equal(review.photo,'pending');assert.equal(review.status,'candidate_not_published');
 }
 assert.deepEqual(groups,{breakfast:20,second:16,soup:7,snack:7});assert.equal(quick,23);assert.equal(eggBreakfasts,1);
});

test('reviewed instructions render all 50 recipes at six portion scales without stale water amounts or zero weights',()=>{
 const R=require('../docs/dev/menu/recipe-instructions.js');
 const rx=/(\d+)(?:[–-](\d+))? мл (воды|питьевой воды|горячей воды|холодной воды|тёплой воды|кипятка|отвара|супа) на порцию/g;
 let liquids=0;
 for(const {recipe:r,review} of batch){
  assert.equal(review.cooking,'editorial_review_complete_kitchen_trial_pending');
  assert.equal(r.guide.quantityMode,'per-serving-v1');
  for(const scale of [.4,.5,1,2,3,12]){
   const g=R.instructions(r,scale);assert.equal(g.steps.length,r.guide.steps.length,r.n);
   assert.doesNotMatch(g.steps[0].text,/undefined|NaN|— 0 г(?:;|\.)/,r.n);
   for(let j=0;j<g.steps.length;j++){
    const expected=r.guide.steps[j].text.replace(rx,(_,a,b,unit)=>String(Math.max(1,Math.round(a*scale)))+(b?'–'+Math.max(1,Math.round(b*scale)):'')+' мл '+unit);
    assert.ok(g.steps[j].text.endsWith(expected),r.n+' '+scale);
    assert.doesNotMatch(g.steps[j].text,/мл [^.;,]{0,30} на порцию/,r.n);
   }
  }
  liquids+=r.guide.steps.flatMap(x=>[...x.text.matchAll(rx)]).length;
 }
 assert.ok(liquids>=30);
 assert.equal(R.scaleServingLiquids('220 мл воды на порцию; 15–30 мл питьевой воды на порцию; по 5 мл воды; 20 минут при 190 °C',3),'660 мл воды; 45–90 мл питьевой воды; по 5 мл воды; 20 минут при 190 °C');
 assert.match(R.instructions(batch.find(x=>x.recipe.id===1126).recipe,.4).steps[0].text,/корица.*щепотка/);
 console.log('Validated '+batch.length*6+' recipe and portion combinations, '+liquids+' liquid declarations');
});

test('expanded menu preview and backend lookup agree; new recipes respect cooking and exclusion filters',()=>{
 const {loadWave,preview,photoGate}=require('./preview-recipe-expansion.cjs');
 const wave=loadWave(),p=preview(wave),a=p.api;
 assert.equal(p.data.recipes.length,1148);assert.equal(Object.keys(p.server).length,1148);
 for(const {recipe:r} of wave.candidates){
  const n=a.nutrition(r);assert.ok(Math.abs(n.k-p.server[r.id].kcal)<1e-7,r.n);
  assert.equal(a.batchLimit(r),1,r.n);
  assert.ok(a.eligible(r.type,[]).some(x=>x.id===r.id),r.n);
  for(const [id] of r.ingredients)assert.ok(!a.eligible(r.type,[id]).some(x=>x.id===r.id),r.n);
 }
 // Test all eating modes with real menu planner, not a mock replacement.
 for(const m of [3,4,5,6]){
  const days=a.plan(2000,m,[171287,323604,323697,172191],[],0,6,2,[],'mixed','second',30,'normal',{},'1');
  assert.equal(days.length,7);
  for(const row of days){assert.equal(row.length,m);for(const x of row){if(x.free)continue;assert.ok(x.recipe.min<=30);assert.ok(x.recipe.ingredients.every(([id])=>![171287,323604,323697,172191].includes(id)));assert.ok(x.scale>=.4&&x.scale<=2);}}
 }
 const gate=photoGate(wave);
 assert.equal(gate.approved.length+gate.pending.length,50);
 assert.equal(gate.ready,gate.approved.length===50);
 console.log('Expanded preview: '+p.data.recipes.length+' recipes and '+Object.keys(p.server).length+' validation records; photos approved '+gate.approved.length+'/50.');
});
