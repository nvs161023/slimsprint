'use strict';
// Read-only private catalog preflight. All generated files stay in a temporary
// directory outside both checkouts. Never place the library under public docs.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),source=path.resolve(process.argv[2]||'recipe-source');
const read=f=>fs.readFileSync(f,'utf8'),json=f=>JSON.parse(read(f));
const report=json(path.join(source,'nutrition/launch-consolidated-candidate.json'));
const index=json(path.join(source,'nutrition/recipe-growth-index-1500-audit-v19.json'));
const recipes=report.rows.map(r=>r.recipe),foods=index.foods;
assert.equal(recipes.length,1500);assert.equal(new Set(recipes.map(r=>r.id)).size,1500);
assert.deepEqual(report.issues,[]);assert.ok(report.rows.every(r=>!r.problems.length));
const {preview}=require(path.join(source,'scripts/preview-recipe-expansion.cjs'));
const p=preview({baseline:{recipes,foods},candidates:[]});
const server=Object.fromEntries(recipes.map(r=>[r.id,{kcal:r.ingredients.reduce((s,[id,g])=>s+foods[id].k*g/100,0),ingredients:r.ingredients.map(([id])=>id),type:r.type,...(r.mealTypes?{mealTypes:r.mealTypes}:{})}]));
assert.deepEqual(server,p.server);
const html=read(path.join(source,'docs/dev/menu/index.html')),marker='const DATA=',start=html.indexOf(marker)+marker.length;
assert.ok(start>=marker.length&&html[start]==='{');
let depth=0,q=false,esc=false,end=-1;
for(let i=start;i<html.length;i++){const c=html[i];if(q){if(esc)esc=false;else if(c==='\\')esc=true;else if(c==='"')q=false;}else if(c==='"')q=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break;}}
assert.ok(end>start);
const runtime=html.slice(0,start)+JSON.stringify({foods,recipes})+html.slice(end);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ss-launch-preflight-'));
try{
 fs.cpSync(path.join(root,'backend'),path.join(tmp,'backend'),{recursive:true});
 fs.writeFileSync(path.join(tmp,'backend/account/auth/catalog.json'),JSON.stringify(server)+'\n');
 fs.writeFileSync(path.join(tmp,'index.html'),runtime);
 const {validState,createCatalogValidator}=require(path.join(tmp,'backend/smart-cooking/core.js'));
 const {validWorkspace}=require(path.join(tmp,'backend/account/auth/core.js'));
 const {MAX_BYTES,allowedFile}=require(path.join(tmp,'backend/account/auth/private-content.js'));
 const validate=createCatalogValidator(server);
 const diary={version:2,plans:{},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[],restrictions:[],favorites:recipes.map(r=>r.id)};
 for(const r of recipes){diary.ratings[r.id]=5;assert.ok(allowedFile('images/recipe-'+r.id+'.webp'));}
 assert.ok(validate(diary));assert.equal(validState(diary),false);
 assert.equal(allowedFile('images/recipe-9999.webp'),false);
 const oldIds=new Set(Object.keys(json(path.join(root,'backend/account/auth/catalog.json'))).map(Number));
 const expanded=recipes.filter(r=>!oldIds.has(r.id));
 assert.equal(expanded.length,402);
 for(const r of expanded){
  const one=structuredClone(diary);one.favorites=[r.id];one.ratings={[r.id]:5};one.prepared[JSON.stringify([0,0,1,1,r.id,1,2])]={at:'2026-12-01T12:00:00Z'};
  assert.ok(validate(one),'Expanded ID rejected '+r.id);
 }
 // Verify a complete generated plan against the actual protected-account
 // validation code and new nutrition lookup, not just a synthetic ID test.
 for(const m of [3,4,5,6]){
  const days=p.api.plan(2000,m,[],[],0,6,2,[],'mixed','second',999,'normal',{},'1');
  const workspace={startDate:'2026-12-01',profile:null,diary:{...diary,plans:{0:{k:2000,m,blocked:[],pref:'',freeDay:6,freeSlot:2,days:days.map(row=>row.map(x=>x.free?{free:true,k:x.k}:{id:x.recipe.id,scale:x.scale}))}}}};
  assert.ok(validate(workspace.diary),'Generated diary rejected for '+m);
  assert.ok(validWorkspace(workspace,validate),'Account rejected generated menu '+m);
 }
 const instructionSource=read(path.join(source,'docs/dev/menu/recipe-instructions.js'));
 const cookingSource=read(path.join(source,'docs/dev/menu/smart-cooking.js'));
 const runtimeBytes=Buffer.byteLength(runtime);
 const blockers=[];
 const oldCatalog=json(path.join(root,'backend/account/auth/catalog.json'));
 const oldIdsChanged=Object.entries(oldCatalog).filter(([id,r])=>{const n=server[id];return !n||Math.abs(n.kcal-r.kcal)>1e-4||JSON.stringify([...n.ingredients].sort((a,b)=>a-b))!==JSON.stringify([...r.ingredients].sort((a,b)=>a-b))||n.type!==r.type||JSON.stringify(n.mealTypes||[])!==JSON.stringify(r.mealTypes||[]);}).map(([id])=>Number(id));
 // Existing plans and prepared history reference stable IDs and original nutrition.
 // Do not silently overwrite old user history or weaken energy validation.
 const oldData=JSON.parse(html.slice(start,end)),oldPreview=preview({baseline:oldData,candidates:[]});
 const oldValidate=require(path.join(root,'backend/smart-cooking/core.js')).validState;
 const oldWorkspaceCheck=require(path.join(root,'backend/account/auth/core.js')).validWorkspace;
 const migrationScenarios=[];
 for(const m of [3,4,5,6]){
  const days=oldPreview.api.plan(2000,m,[],[],0,6,2,[],'mixed','second',999,'normal',{},'1');
  const oldDiary={version:2,plans:{0:{k:2000,m,blocked:[],pref:'',freeDay:6,freeSlot:2,days:days.map(row=>row.map(x=>x.free?{free:true,k:x.k}:{id:x.recipe.id,scale:x.scale}))}},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[],restrictions:[]};
  const saved={startDate:'2026-12-01',profile:null,diary:oldDiary};
  migrationScenarios.push({meals:m,validBefore:oldWorkspaceCheck(saved,oldValidate),validAfter:validWorkspace(saved,validate)});
 }
 if(oldIdsChanged.length)blockers.push('existing_workspace_catalog_migration_required');
 console.log(JSON.stringify({existingCatalogCompatibility:{changedIds:oldIdsChanged.length,migrationScenarios}},null,2));
 if(runtimeBytes>MAX_BYTES)blockers.push('private_content_size_limit');
 if(cookingSource.includes('id<=1104'))blockers.push('client_favorites_legacy_id_limit');
 if(!instructionSource.includes("const grams=n=>Math.round(n*10)/10+' г';"))blockers.push('production_loader_instruction_patch_requires_update');
 if(report.summary.photosMissing||report.summary.visualApproved!==1500)blockers.push('photo_release_gate');
 console.log(JSON.stringify({catalog:recipes.length,expandedIds:expanded.length,serverRows:Object.keys(server).length,clientHtmlBytes:runtimeBytes,privateContentMaxBytes:MAX_BYTES,blockers,readyForRelease:false},null,2));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
