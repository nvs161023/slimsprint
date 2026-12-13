'use strict';
// Build an offline candidate only; never deploy, upload, or write to public docs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),source=path.resolve(process.argv[2]||'recipe-source'),out=path.resolve(process.argv[3]||'');
assert.ok(process.argv[3]&&!out.startsWith(root+path.sep)&&out!==root&&!out.startsWith(source+path.sep)&&out!==source,'Output must be outside both source trees');
assert.ok(!fs.existsSync(out),'Output already exists');
const read=f=>fs.readFileSync(f,'utf8'),json=f=>JSON.parse(read(f));
const exact=(s,a,b)=>{assert.equal(s.split(a).length,2,'Unexpected source anchor: '+a.slice(0,100));return s.replace(a,()=>b);};
const report=json(path.join(source,'nutrition/launch-consolidated-candidate.json')),idx=json(path.join(source,'nutrition/recipe-growth-index-1500-audit-v19.json'));
const recipes=report.rows.map(r=>r.recipe),foods=idx.foods,ids=recipes.map(r=>r.id);
assert.equal(ids.length,1500);assert.equal(new Set(ids).size,1500);assert.deepEqual(report.issues,[]);assert.ok(report.rows.every(r=>!r.problems.length));
const dir=path.join(source,'docs/dev/menu'),workspace=path.join(out,'workspace'),docs=path.join(out,'docs'),backend=path.join(out,'backend');
fs.mkdirSync(workspace,{recursive:true});fs.cpSync(path.join(root,'docs'),docs,{recursive:true});fs.cpSync(path.join(root,'backend'),backend,{recursive:true});
const html=read(path.join(dir,'index.html')),start=html.indexOf('const DATA=')+'const DATA='.length;
assert.ok(start>=11&&html[start]==='{');let depth=0,q=false,esc=false,end=-1;
for(let i=start;i<html.length;i++){const c=html[i];if(q){if(esc)esc=false;else if(c==='\\')esc=true;else if(c==='"')q=false;}else if(c==='"')q=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break;}}
assert.ok(end>start);
const runtime=Buffer.from(html.slice(0,start)+JSON.stringify({foods,recipes})+html.slice(end));
const pieces=['index.part-1.html','index.part-2.html'],mid=Math.ceil(runtime.length/2),parts=[runtime.subarray(0,mid),runtime.subarray(mid)];
const manifest={};const maxBytes=2100000;
function add(name,bytes){assert.ok(bytes.length>0&&bytes.length<=maxBytes,name+' exceeds protected transport');fs.writeFileSync(path.join(workspace,name),bytes);manifest[name]={size:bytes.length,sha:crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')};}
pieces.forEach((name,i)=>add(name,parts[i]));assert.ok(Buffer.concat(parts).equals(runtime));
for(const name of ['account-workspace.css','smart-cooking.js','recipe-instructions.js','smart-cooking-sync.js','reminders-core.js','account-workspace.js']){
 let s=read(path.join(dir,name));
 if(name==='smart-cooking.js'){
  s=exact(s,'  function normalizeState(x) {','  const knownRecipeIds=new Set('+JSON.stringify(ids)+');\n  function normalizeState(x) {');
  s=exact(s,'id=>Number.isInteger(id)&&id>=1&&id<=1104','id=>knownRecipeIds.has(id)');
 }
 if(name==='recipe-instructions.js'){
  assert.ok(s.includes('function ingredientMeasure(')&&s.includes('return {instructions,ingredientMeasure,scaleServingLiquids};'));
  s=exact(s,"const grams=n=>Math.round(n*10)/10+' г';","const grams=ingredientGrams;");
  s=exact(s,"kitchenLabels[k]+' — '+grams(n)","kitchenLabels[k]+' — '+ingredientMeasure(k,n)");
 }
 add(name,Buffer.from(s));
}
// Only existing valid files appear in draft manifest. Missing photos stay missing.
const imageManifest={version:1,recipes:report.rows.filter(r=>r.photo.status==='visual_review_required').map(r=>({id:r.id,image:'images/recipe-'+r.id+'.webp'}))};
add('recipe-images.json',Buffer.from(JSON.stringify(imageManifest)));
const releaseId=crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex').slice(0,40);
const loaderPath=path.join(docs,'account/workspace/private-loader-v2.js');let loader=read(loaderPath);
const oldManifest=loader.match(/ const release=\{[^\n]+\};/);assert.ok(oldManifest);
loader=exact(loader,oldManifest[0],' const release='+JSON.stringify(manifest)+';');
loader=exact(loader,"let html=decode(loaded['index.html']);","const a=loaded['index.part-1.html'],b=loaded['index.part-2.html'],whole=new Uint8Array(a.length+b.length);whole.set(a);whole.set(b,a.length);let html=decode(whole);");
const from=loader.indexOf('  // Approximate level teaspoon weights'),to=loader.indexOf('  const replace=(a,b,count=1)',from);
assert.ok(from>=0&&to>from);loader=loader.slice(0,from)+'  // Ingredient measures already normalized in the candidate source.\n'+loader.slice(to);
fs.writeFileSync(loaderPath,loader);
const bridgePath=path.join(docs,'account/account-production-v2.js');let bridge=read(bridgePath);
bridge=exact(bridge,'(?:index\\.html|recipe-images','(?:index\\.part-[12]\\.html|recipe-images');fs.writeFileSync(bridgePath,bridge);
const catalog=Object.fromEntries(recipes.map(r=>[r.id,{kcal:r.ingredients.reduce((s,[id,g])=>s+foods[id].k*g/100,0),ingredients:r.ingredients.map(([id])=>id),type:r.type,...(r.mealTypes?{mealTypes:r.mealTypes}:{})}]));
fs.writeFileSync(path.join(backend,'account/auth/catalog.json'),JSON.stringify(catalog)+'\n');
const privatePath=path.join(backend,'account/auth/private-content.js');let privateReader=read(privatePath);
const pin=privateReader.match(/const RELEASE='[a-f0-9]{40}';/);assert.ok(pin);
privateReader=exact(privateReader,pin[0],"const RELEASE='"+releaseId+"';");
privateReader=exact(privateReader,"['index.html','recipe-images.json'","['index.part-1.html','index.part-2.html','recipe-images.json'");
fs.writeFileSync(privatePath,privateReader);
const indexPath=path.join(backend,'account/auth/index.js');let server=read(indexPath);
server=exact(server,"function diaryValidator(){try{return require('./smart-cooking-core').validState;}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;return require('../../smart-cooking/core').validState;}}","function diaryValidator(){let m;try{m=require('./smart-cooking-core');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;m=require('../../smart-cooking/core');}return m.createCatalogValidator(require('./catalog.json'));}");
fs.writeFileSync(indexPath,server);
const {allowedFile,MAX_BYTES}=require(privatePath);assert.equal(MAX_BYTES,maxBytes);
for(const name of Object.keys(manifest))assert.ok(allowedFile(name));assert.equal(allowedFile('index.part-3.html'),false);assert.equal(allowedFile('index.html'),false);
const SC=require(path.join(workspace,'smart-cooking.js'));assert.deepEqual(SC.normalizeState({favorites:[1506,9999,1506]}).favorites,[1506]);
const check=require(path.join(backend,'smart-cooking/core.js')).createCatalogValidator(catalog);
assert.ok(check({version:2,plans:{},checks:{},ratings:{1506:5},prepared:{},pantry:{},purchased:{},purchases:{},weights:[],favorites:[1506]}));
assert.equal(fs.readdirSync(path.join(docs,'dev/menu')).length,1);
const catalogVersions=require('./preserve-legacy-catalog.cjs')(root,out,releaseId);
const result={releaseId,catalogVersions,recipes:ids.length,clientHtmlBytes:runtime.length,protectedPartBytes:parts.map(x=>x.length),maxBytes,missingPhotos:report.summary.photosMissing,visualApproved:report.summary.visualApproved,readyForRelease:false,manifest};
fs.writeFileSync(path.join(out,'candidate-report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
