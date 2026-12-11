'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {test}=require('node:test');
const {correctedWave}=require('./preview-recipe-corrections.cjs');
const root=path.join(__dirname,'..');
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
test('111 replacement photo briefs match current corrected recipes, without overwriting baseline photos',()=>{
 const w=correctedWave(),q=read('nutrition/recipe-photo-queue-replacements.json'),ids=new Set(w.corrections.map(x=>x.id));
 assert.equal(q.entries.length,111);assert.equal(new Set(q.entries.map(e=>e.id)).size,111);
 const seen=new Set();
 for(const e of q.entries){assert.ok(ids.has(e.id));const r=w.baseline.recipes.find(r=>r.id===e.id);assert.equal(e.name,r.n);assert.equal(e.preparation,r.steps);assert.deepEqual(e.ingredients,r.ingredients.map(([id,g])=>({id,name:w.baseline.foods[id].n,grams:g})));assert.equal(e.path,'nutrition/photo-staging/replacements/recipe-'+e.id+'.webp');assert.equal(e.publishPath,'docs/dev/menu/images/recipe-'+e.id+'.webp');assert.notEqual(e.path,e.publishPath);assert.ok(e.scene.includes(r.n));assert.ok(!seen.has(e.path));seen.add(e.path);}
 assert.equal(w.queue.entries.length,50);assert.equal(q.entries.length+w.queue.entries.length,161);
});
