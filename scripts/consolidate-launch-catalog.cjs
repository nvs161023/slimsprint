'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8'),json=p=>JSON.parse(read(p));
const index=json('nutrition/recipe-growth-index-1500-audit-v19.json');
const additional=['recipe-audit-replacements-soups-quick-v1.json','recipe-audit-replacements-warm-plates-v1.json','recipe-audit-replacements-warm-plates-v2.json','recipe-audit-replacements-cross-protein-v1.json','recipe-audit-replacements-cross-protein-v2.json','recipe-audit-replacements-baked-cross-protein-v1.json'];
const html=read('docs/dev/menu/index.html'),start=html.indexOf('const DATA=')+'const DATA='.length;
if(start<11||html[start]!=='{')throw Error('Missing catalog anchor');
let depth=0,q=false,esc=false,end=-1;
for(let i=start;i<html.length;i++){const c=html[i];if(q){if(esc)esc=false;else if(c==='\\')esc=true;else if(c==='"')q=false;}else if(c==='"')q=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break;}}
if(end<0)throw Error('Missing catalog boundary');
const base=JSON.parse(html.slice(start,end)),map=new Map(base.recipes.map(r=>[r.id,r])),desired=new Map(index.recipes.map(r=>[r.id,r])),source=new Map(base.recipes.map(r=>[r.id,'docs/dev/menu/index.html']));
const issues=[],changed=new Set();
for(const f of [...index.sourceFiles,...additional]){
 const x=json('nutrition/'+f);
 const entries=x.corrections??x.candidates;
 if(!Array.isArray(entries))throw Error('Unknown source shape '+f);
 for(const c of entries){
  let r=c.recipe;
  if(!r&&c.proposed){const old=map.get(c.id),p=c.proposed;if(!old||!p.steps)throw Error('Invalid correction '+f+' '+c.id);
   r={id:old.id,type:old.type,...(old.course?{course:old.course}:{}),...(old.mealTypes?{mealTypes:old.mealTypes}:{}),n:p.name,ingredients:p.ingredients,min:p.min,steps:p.steps,guide:{family:'curated',quantityMode:'per-serving-v1',steps:p.steps.split(/(?<=[.!?])\s+/).map((text,i)=>({title:'Шаг '+(i+1),text}))},storage:{maxPortions:1,reviewed:false},defaultServings:1};
  }
  if(!r||!Number.isInteger(r.id))throw Error('Invalid recipe '+f);
  map.set(r.id,r);source.set(r.id,f);changed.add(r.id);
  if(additional.includes(f))desired.set(r.id,r);
 }
}
// Append immutable, reviewed expansion batches in numeric filename order.
const batchDir=path.join(root,'nutrition','recipefactory-batches');
const batchFiles=fs.existsSync(batchDir)?fs.readdirSync(batchDir).filter(f=>/^batch-\d{8}\.json$/.test(f)).sort():[];
for(const f of batchFiles){
 const batch=json('nutrition/recipefactory-batches/'+f);
 if(batch.schemaVersion!==1||!Array.isArray(batch.recipes)||!batch.recipes.length||batch.recipes.length>50)throw Error('Invalid expansion batch '+f);
 for(const [id,food] of Object.entries(batch.foods??{})){
  if(!/^\d+$/.test(id)||!food||typeof food.n!=='string'||!food.n.trim()||!['k','p','f','c'].every(k=>Number.isFinite(food[k])&&food[k]>=0))throw Error('Invalid food '+id+' '+f);
  if(index.foods[id]&&JSON.stringify(index.foods[id])!==JSON.stringify(food))throw Error('Existing food conflict '+id+' '+f);
  index.foods[id]=food;
 }
 for(const r of batch.recipes){
  if(!r||!Number.isSafeInteger(r.id)||r.id<=0||desired.has(r.id)||map.has(r.id)||typeof r.n!=='string'||!r.n.trim()||!Array.isArray(r.ingredients)||!r.ingredients.length||!['breakfast','main','snack'].includes(r.type)||(r.type==='main'&&!['soup','second'].includes(r.course))||typeof r.steps!=='string'||!r.steps.trim()||!Array.isArray(r.guide?.steps)||r.guide.steps.length<3||r.guide.quantityMode!=='per-serving-v1')throw Error('Invalid or conflicting expansion recipe '+r?.id+' '+f);
  if(new Set(r.ingredients.map(i=>i[0])).size!==r.ingredients.length)throw Error('Repeated ingredient '+r.id);
  desired.set(r.id,r);map.set(r.id,r);source.set(r.id,'nutrition/recipefactory-batches/'+f);
 }
}
// Revision records are append-only and use optimistic concurrency on the prior recipe.
const revisionDir=path.join(root,'nutrition','recipefactory-revisions');
const revisionFiles=fs.existsSync(revisionDir)?fs.readdirSync(revisionDir).filter(f=>/^revision-\d{8}\.json$/.test(f)).sort():[];
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const digest=v=>crypto.createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const revisionPhotos=new Map();
for(const f of revisionFiles){
 const batch=json('nutrition/recipefactory-revisions/'+f);
 if(batch.schemaVersion!==1||!Array.isArray(batch.revisions)||!batch.revisions.length||batch.revisions.length>50)throw Error('Invalid revision batch '+f);
 const seen=new Set();
 for(const entry of batch.revisions){
  const r=entry.recipe,prior=map.get(r?.id);
  if(!prior||!desired.has(r.id)||seen.has(r.id)||entry.previousRecipeSha256!==digest(prior)||entry.recipeSha256!==digest(r))throw Error('Stale or conflicting revision '+f+' '+r?.id);
  if(typeof r.n!=='string'||!r.n.trim()||!Array.isArray(r.ingredients)||!r.ingredients.length||new Set(r.ingredients.map(i=>i[0])).size!==r.ingredients.length||!['breakfast','main','snack'].includes(r.type)||(r.type==='main'&&!['soup','second'].includes(r.course))||typeof r.steps!=='string'||!r.steps.trim()||!Array.isArray(r.guide?.steps)||r.guide.steps.length<3||r.guide.quantityMode!=='per-serving-v1')throw Error('Invalid revision recipe '+r.id);
  if(!/^[a-f0-9]{64}$/.test(entry.photoSha256??''))throw Error('Missing revision photo digest '+r.id);
  seen.add(r.id);map.set(r.id,r);desired.set(r.id,r);source.set(r.id,'nutrition/recipefactory-revisions/'+f);
  revisionPhotos.set(r.id,entry.photoSha256);
 }
}
const manifest=json('docs/dev/menu/recipe-images.json').recipes,photos=new Map(manifest.map(r=>[r.id,r]));
const instructions=require('../docs/dev/menu/recipe-instructions.js').instructions;
const rows=[],hashes=new Map(),names=new Set(),durationConflicts=[];
const sig=x=>JSON.stringify(x.map(([i,g])=>[i,g]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
for(const [id,target] of desired){
 const r=map.get(id),problems=[];
 if(!r||r.n!==target.n||sig(r.ingredients)!==sig(target.ingredients)){issues.push({id,issue:'source/index mismatch',source:source.get(id),expected:target.n,actual:r?.n});continue;}
 if(r.min!==target.min)durationConflicts.push({id,indexMinutes:target.min,sourceMinutes:r.min,selectedMinutes:r.min,source:source.get(id)});
 if(names.has(r.n))problems.push('duplicate_name');names.add(r.n);
 const nutrient={k:0,p:0,f:0,c:0,g:0};
 if(!r.ingredients?.length)problems.push('missing_ingredients');
 for(const [i,g] of r.ingredients){const food=index.foods[i];if(!food||!Number.isFinite(g)||g<=0||!['k','p','f','c'].every(k=>Number.isFinite(food[k])&&food[k]>=0)){problems.push('invalid_ingredient_'+i);continue;}for(const k of ['k','p','f','c'])nutrient[k]+=food[k]*g/100;nutrient.g+=g;}
 if(!Number.isFinite(r.min)||r.min<=0)problems.push('invalid_duration');
 let guide=null;try{guide=instructions(r,1);if(!guide?.steps?.length||guide.steps.some(s=>!s.text?.trim()||/undefined|NaN/.test(s.text)))throw Error('empty or invalid steps');}catch(e){problems.push('instruction_error: '+e.message);}
 const m=photos.get(id),file='docs/dev/menu/images/recipe-'+id+'.webp',exists=fs.existsSync(path.join(root,file));
 let photoStatus='missing';
 if(exists){const bytes=fs.readFileSync(path.join(root,file));const hash=crypto.createHash('sha256').update(bytes).digest('hex');
 if(bytes.length<128||bytes.subarray(0,4).toString()!=='RIFF'||bytes.subarray(8,12).toString()!=='WEBP')photoStatus='invalid_webp';
 else if(hashes.has(hash)){photoStatus='duplicate_bytes';const prior=hashes.get(hash);prior.photo.status='duplicate_bytes';}
 else photoStatus='visual_review_required';
 const row={id,source:source.get(id),recipe:r,nutrient,renderedGuide:guide,photo:{path:file,status:photoStatus,sha256:hash},problems};rows.push(row);if(!hashes.has(hash))hashes.set(hash,row);
 }else rows.push({id,source:source.get(id),recipe:r,nutrient,renderedGuide:guide,photo:{path:file,status:photoStatus},problems});
 const row=rows[rows.length-1];row.photo.manifestMatch=!!m&&m.name===r.n&&JSON.stringify(m.ingredients.map(x=>[x.name,x.grams]).sort((a,b)=>a[0].localeCompare(b[0])||a[1]-b[1]))===JSON.stringify(r.ingredients.map(([i,g])=>[index.foods[i]?.n,g]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))||a[1]-b[1]));
 }
 for(const row of rows)if(revisionPhotos.has(row.id)&&(row.photo.sha256!==revisionPhotos.get(row.id)||row.photo.status!=='visual_review_required'||!row.photo.manifestMatch))row.problems.push('revision_photo_mismatch');
 const summary={baselineRecipes:base.recipes.length,targetRecipes:desired.size,consolidatedRecipes:rows.length,sourceMismatches:issues.length,durationConflicts:durationConflicts.length,missingInstructions:rows.filter(r=>!r.renderedGuide).length,ingredientErrors:rows.filter(r=>r.problems.some(p=>p.startsWith('invalid_ingredient')||p==='missing_ingredients')).length,photosMissing:rows.filter(r=>r.photo.status==='missing').length,photosInvalid:rows.filter(r=>r.photo.status==='invalid_webp').length,photosDuplicate:rows.filter(r=>r.photo.status==='duplicate_bytes').length,photoManifestMismatch:rows.filter(r=>!r.photo.manifestMatch).length,visualApproved:0,readyForRelease:false};
 const photoQueue=rows.filter(r=>r.photo.status!=='visual_review_required'||!r.photo.manifestMatch).map(r=>({id:r.id,name:r.recipe.n,path:r.photo.path,reason:r.photo.status==='missing'?'missing_file':r.photo.status!=='visual_review_required'?r.photo.status:'existing_file_manifest_mismatch_review_first',ingredients:r.recipe.ingredients.map(([id,grams])=>({id,name:index.foods[id].n,grams})),steps:r.renderedGuide?.steps??[],review:{status:'pending'}}));
 const photoSummary={missing:photoQueue.filter(r=>r.reason==='missing_file').length,existingMismatch:photoQueue.filter(r=>r.reason==='existing_file_manifest_mismatch_review_first').length,existingManifestMatch:rows.filter(r=>r.photo.manifestMatch&&r.photo.status==='visual_review_required').length,other:photoQueue.filter(r=>!['missing_file','existing_file_manifest_mismatch_review_first'].includes(r.reason)).length};
 const result={summary,issues,durationConflicts,rows,photoSummary,foods:index.foods};
 if(process.argv.includes('--write'))fs.writeFileSync(path.join(root,'nutrition/launch-photo-queue.json'),JSON.stringify({summary:photoSummary,entries:photoQueue},null,2));
 if(process.argv.includes('--write'))fs.writeFileSync(path.join(root,'nutrition/launch-consolidated-candidate.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify({summary,photoSummary,issues,durationConflicts,recipeProblems:rows.filter(r=>r.problems.length).map(r=>({id:r.id,problems:r.problems})),missingPhotoIds:rows.filter(r=>r.photo.status==='missing').map(r=>r.id)},null,2));
 if(issues.length||rows.length!==desired.size||desired.size<index.recipes.length||rows.some(r=>r.problems.length))process.exitCode=1;
