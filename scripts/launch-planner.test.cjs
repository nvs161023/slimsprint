'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {test}=require('node:test');
const {preview}=require('./preview-recipe-expansion.cjs');
const R=require('../docs/dev/menu/recipe-instructions.js');
const root=path.join(__dirname,'..');
const report=JSON.parse(fs.readFileSync(path.join(root,'nutrition/launch-consolidated-candidate.json'),'utf8'));
const index=JSON.parse(fs.readFileSync(path.join(root,'nutrition/recipe-growth-index-1500-audit-v19.json'),'utf8'));
const recipes=report.rows.map(r=>r.recipe);
const p=preview({baseline:{recipes,foods:index.foods},candidates:[]}),a=p.api;
test('exactly 1500 consistent client and server entries',()=>{
 assert.equal(recipes.length,1500);assert.equal(new Set(recipes.map(r=>r.id)).size,1500);assert.equal(Object.keys(p.server).length,1500);
 for(const r of recipes){const n=a.nutrition(r);assert.ok(Math.abs(n.k-p.server[r.id].kcal)<1e-7,String(r.id));for(const key of ['k','p','f','c'])assert.ok(Number.isFinite(n[key]),r.id+' '+key);for(const [id] of r.ingredients)assert.ok(!a.eligible(r.type,[id]).some(x=>x.id===r.id),'excluded ingredient '+r.id+' '+id);}
});
test('instructions render for all recipes at supported portion scales',()=>{
 const failures=[];
 for(const r of recipes)for(const scale of [.5,1,2,3])try{const g=R.instructions(r,scale);assert.ok(g.steps.length);for(const st of g.steps)assert.ok(st.text.trim()&&!/undefined|NaN/.test(st.text));}catch(e){failures.push({id:r.id,scale,error:e.message});}
 assert.deepEqual(failures,[]);
});
for(const m of [3,4,5,6])test('weekly menu '+m+' meals, egg exclusions and 30 minute cap',()=>{
 const blocked=[171287,323604,323697,172191];
 const days=a.plan(2000,m,blocked,[],0,6,2,[],'mixed','second',30,'normal',{},'1');
 assert.equal(days.length,7);
 for(const day of days){assert.equal(day.length,m);for(const x of day){if(x.free)continue;assert.ok(x.recipe.min<=30,'duration '+x.recipe.id);assert.ok(x.recipe.ingredients.every(([id])=>!blocked.includes(id)),'exclusion '+x.recipe.id);assert.ok(x.scale>=.4&&x.scale<=2,'scale '+x.recipe.id);}}
});
