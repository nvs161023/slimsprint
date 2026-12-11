'use strict';
// Deliberately read-only: builds a preview in memory. Never publishes a catalog.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const {catalog,measure}=require('./audit-recipe-quality.cjs');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const readJson=p=>JSON.parse(read(p));
const candidateFiles=['nutrition/recipe-expansion-1105-1128.json','nutrition/recipe-expansion-1129-1154.json'];
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const imagePath=id=>'images/recipe-'+id+'.webp';
const photoPath=id=>'docs/dev/menu/'+imagePath(id);
function loadWave(){
 const baseline=catalog(),candidates=candidateFiles.flatMap(p=>readJson(p).candidates),queue=readJson('nutrition/recipe-photo-queue-1105-1154.json');
 if(baseline.recipes.length!==1098||candidates.length!==50||queue.entries.length!==50)throw Error('Unexpected baseline or wave count');
 const entries=new Map(queue.entries.map(e=>[e.id,e]));
 if(entries.size!==50)throw Error('Duplicate photo job');
 const seen=new Set(baseline.recipes.map(r=>r.id));
 for(const {recipe:r} of candidates){
  if(seen.has(r.id))throw Error('Duplicate recipe '+r.id);
  seen.add(r.id);
  const e=entries.get(r.id),ingredients=r.ingredients.map(([id,g])=>({id,name:baseline.foods[id].n,grams:g}));
  if(!e||e.name!==r.n||e.path!==photoPath(r.id)||!e.scene?.trim()||JSON.stringify(e.ingredients)!==JSON.stringify(ingredients))throw Error('Stale visual brief '+r.id);
 }
 return {baseline,candidates,queue,entries};
}
function photoGate(wave){
 const manifest=readJson('docs/dev/menu/recipe-images.json'),hashes=new Set(),pending=[],approved=[];
 for(const m of manifest.recipes)if(m.image){const bytes=fs.readFileSync(path.join(root,'docs/dev/menu',m.image));hashes.add(hash(bytes))}
 for(const {recipe:r} of wave.candidates){
  const job=wave.entries.get(r.id),file=path.join(root,photoPath(r.id)),issues=[];
  if(!fs.existsSync(file))issues.push('missing WebP file');
  else{
   const bytes=fs.readFileSync(file),sha=hash(bytes);
   if(bytes.length<128||bytes.subarray(0,4).toString()!=='RIFF'||bytes.subarray(8,12).toString()!=='WEBP')issues.push('invalid WebP');
   if(hashes.has(sha))issues.push('duplicate image content');
   hashes.add(sha);
   if(job.review.sha256!==sha)issues.push('review hash mismatch');
  }
  if(job.review.status!=='approved'||!job.review.origin||!job.review.reviewer||!job.review.reviewedAt)issues.push('visual review pending');
  if(issues.length)pending.push({id:r.id,issues});else approved.push(r.id);
 }
 // Fail closed: no photo can pass merely because its filename and SHA match.
 if(approved.length){
  const run=require('node:child_process').spawnSync('python',['scripts/audit-recipe-photos.py'],{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
  let report;
  if(run.status===0)try{report=JSON.parse(run.stdout)}catch{}
  const globalIssue=!report?'perceptual audit unavailable':report.errors.length||report.baseline_checked!==wave.baseline.recipes.length?'incomplete full-library visual audit':report.exact_pairs.length?'exact duplicate requires resolution':!Array.isArray(report.unresolved_similar_pairs)?'visual review result missing':report.unresolved_similar_pairs.some(p=>p.a<1105&&p.b<1105)?'existing visual similarity requires review':null;
  const blocked=new Set(report?.blocked_candidate_ids||[]);
  for(let i=approved.length-1;i>=0;i--){
   const id=approved[i],issue=globalIssue||(blocked.has(id)?'possible visual duplicate: replace image':null);
   if(issue){approved.splice(i,1);pending.push({id,issues:[issue]});}
  }
 }
 return {approved,pending,ready:pending.length===0};
}
function preview(wave){
 const data={foods:wave.baseline.foods,recipes:[...wave.baseline.recipes,...wave.candidates.map(c=>c.recipe)]};
 const server=Object.fromEntries(data.recipes.map(r=>[r.id,{kcal:measure(r,data.foods).k,ingredients:r.ingredients.map(([id])=>id),type:r.type,...(r.mealTypes?{mealTypes:r.mealTypes}:{})}]));
 const html=read('docs/dev/menu/index.html'),start=html.indexOf('const DATA='),end=html.indexOf('const $=id',start);
 if(start<0||end<=start)throw Error('Menu generator anchors missing');
 const generator=html.slice(start,end);
 const objectStart='const DATA='.length;let depth=0,quote=false,escaped=false,objectEnd=-1;
 for(let i=objectStart;i<generator.length;i++){const c=generator[i];if(quote){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quote=false;}else if(c==='"')quote=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){objectEnd=i+1;break;}}
 if(objectEnd<0)throw Error('Catalog JSON boundary missing');
 const expanded=generator.slice(0,objectStart)+JSON.stringify(data)+generator.slice(objectEnd);
 const env=vm.createContext({validateEnergy:k=>{if(k<1500||k>3500)throw Error('energy')}});
 vm.runInContext(expanded+';globalThis.api={DATA,plan,nutrition,eligible,courseFor,supportsMeal,batchLimit}',env);
 return {data,server,api:env.api};
}
if(require.main===module){
 const wave=loadWave(),p=preview(wave),gate=photoGate(wave);
 const result={liveCatalogUnchanged:wave.baseline.recipes.length,previewRecipes:p.data.recipes.length,previewServerRows:Object.keys(p.server).length,maxRecipeId:Math.max(...p.data.recipes.map(x=>x.id)),photoApproved:gate.approved.length,photoPending:gate.pending.length,readyForIntegration:gate.ready};
 console.log(JSON.stringify(result,null,2));
 if(process.argv.includes('--require-photos')&&!gate.ready)process.exitCode=1;
}
module.exports={loadWave,photoGate,preview};
