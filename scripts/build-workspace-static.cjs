'use strict';
// Stage-only packaging: leave authoring HTML and application logic intact.
// Externalize the large inline script; only rewrite public image resource addresses.
// Keep authoring data and runtime logic intact.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const dependencies=['account-workspace.css','smart-cooking.js','recipe-instructions.js','smart-cooking-sync.js','reminders-core.js','account-workspace.js'];
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex').slice(0,16);
const unique=(html,pattern,label)=>{const found=[...html.matchAll(pattern)];if(found.length!==1)throw Error('Missing or duplicate '+label);return found[0];};
const manifestSource='recipe-images.json';
const imageMapCall='recipeImages.set(x.id,x.image)';
const versionedImageMapCall="recipeImages.set(x.id,x.image+(/^[a-f0-9]{40}$/.test(d.imageVersion||'')?'?v='+d.imageVersion:''))";
function imageRevision(){
 // CI builds from a checked-out commit. The tree ID changes only when image paths or bytes change.
 return execFileSync('git',['rev-parse','HEAD:docs/dev/menu/images'],{cwd:__dirname,encoding:'utf8'}).trim();
}
function compactImageIndex(raw,revision){
 if(typeof revision!=='string'||!/^[a-f0-9]{40}$/.test(revision))throw Error('Invalid public image revision');
 const data=JSON.parse(raw);
 if(!data||!Array.isArray(data.recipes))throw Error('Invalid public image index');
 const seen=new Set(),recipes=[];
 for(const x of data.recipes){
  if(!x||!Number.isSafeInteger(x.id)||x.id<1||x.image!=='images/recipe-'+x.id+'.webp'||seen.has(x.image))throw Error('Invalid or duplicate public image path');
  seen.add(x.image);recipes.push({id:x.id,image:x.image});
 }
 return Buffer.from(JSON.stringify({imageVersion:revision,recipes}),'utf8');
}
function buildWorkspaceStatic(dir,revision=imageRevision()){
 const htmlPath=path.join(dir,'index.html');
 let html=fs.readFileSync(htmlPath,'utf8');
 const assets=[];
 const add=(base,ext,bytes)=>{const name=base+'.'+digest(bytes)+ext;assets.push({name,bytes});return name;};
 const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter(m=>m[1].includes('const DATA=')&&m[1].includes('workspaceProtocol'));
 const previous=[...html.matchAll(/<script src="\.\/(workspace-bundle\.[a-f0-9]{16}\.js)"><\/script>/g)];
 if(!((inline.length===1&&previous.length===0)||(inline.length===0&&previous.length===1)))throw Error('Expected exactly one workspace bundle');
 const bundle=inline.length===1?Buffer.from(inline[0][1],'utf8'):fs.readFileSync(path.join(dir,previous[0][1]));
 if(previous.length===1&&'workspace-bundle.'+digest(bundle)+'.js'!==previous[0][1])throw Error('Previously built bundle has inconsistent content');
 const manifest=add('recipe-images','.json',compactImageIndex(fs.readFileSync(path.join(dir,manifestSource),'utf8'),revision));
 let body=bundle.toString('utf8');
 // Match exactly one canonical or already-built image URL assignment. No diet/application logic is rewritten.
 const count=needle=>body.split(needle).length-1;
 if(count(imageMapCall)===1&&count(versionedImageMapCall)===0)body=body.replace(imageMapCall,versionedImageMapCall);
 else if(count(imageMapCall)!==0||count(versionedImageMapCall)!==1)throw Error('Missing or duplicate public image assignment');
 const match=unique(body,/fetch\('\.\/recipe-images(?:\.[a-f0-9]{16})?\.json'\)/g,'public image-index fetch');
 const name=add('workspace-bundle','.js',Buffer.from(body.replace(match[0],"fetch('./"+manifest+"')"),'utf8'));
 if(inline.length===1)html=html.replace(inline[0][0],'<script src="./'+name+'"></script>');
 else html=html.replace(previous[0][0],'<script src="./'+name+'"></script>');
 for(const source of dependencies){
  const ext=path.extname(source),base=path.basename(source,ext),attr=ext==='.css'?'href':'src',prefix=ext==='.css'?'':'./';
  const pattern=new RegExp(attr+'="'+(prefix?'\\.\\/':'')+base+'(?:\\.[a-f0-9]{16})?\\'+ext+'"','g');
  const match=unique(html,pattern,source),name=add(base,ext,fs.readFileSync(path.join(dir,source)));
  html=html.replace(match[0],attr+'="'+prefix+name+'"');
 }
 // The small access-gate script and the original order of executable scripts remain.
 // Write new assets first; older content hashes stay valid for already open documents.
 for(const {name,bytes} of assets){
  const target=path.join(dir,name);
  if(fs.existsSync(target)){if(!fs.readFileSync(target).equals(bytes))throw Error('Content-address collision: '+name);}
  else fs.writeFileSync(target,bytes,{flag:'wx'});
 }
 fs.writeFileSync(htmlPath,html);
 return assets.map(a=>a.name);
}
if(require.main===module){
 const dir=path.resolve(process.argv[2]||path.join(__dirname,'../docs/dev/menu'));
 const before=fs.statSync(path.join(dir,'index.html')).size,assets=buildWorkspaceStatic(dir),after=fs.statSync(path.join(dir,'index.html')).size;
 console.log('Versioned workspace assets:',assets.join(', '));console.log('Workspace HTML bytes:',before,'->',after);
}
module.exports={buildWorkspaceStatic,dependencies,compactImageIndex,imageMapCall,versionedImageMapCall,imageRevision};
