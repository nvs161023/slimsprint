'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');const zlib=require('node:zlib');
const {test}=require('node:test');
const {buildWorkspaceStatic,dependencies,compactImageIndex,imageMapCall,versionedImageMapCall}=require('./build-workspace-static.cjs');
const {workspaceLoader,loaderBody}=require('./workspace-loader.cjs');
const revision='a'.repeat(40),nextRevision='b'.repeat(40);
const sourceDir=path.resolve(__dirname,'../docs/dev/menu');
test('workspace build externalizes the large script, changes only public image resource URLs and content-addresses public dependencies',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ss-workspace-assets-'));
 try{
  for(const name of ['index.html','reminders-sw.js','recipe-images.json',...dependencies])fs.copyFileSync(path.join(sourceDir,name),path.join(dir,name));
  const original=fs.readFileSync(path.join(dir,'index.html'),'utf8'),sw=fs.readFileSync(path.join(dir,'reminders-sw.js'));
  const scripts=[...original.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  const large=scripts.find(m=>m[2].includes('const DATA=')&&m[2].includes('workspaceProtocol'));
  assert.ok(large);const assets=buildWorkspaceStatic(dir,revision),html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
  assert.equal(assets.length,8);
  const bundle=assets.find(x=>x.startsWith('workspace-bundle.'));
  const manifest=assets.find(x=>x.startsWith('recipe-images.'));
  const originalIndex=fs.readFileSync(path.join(dir,'recipe-images.json')),compact=fs.readFileSync(path.join(dir,manifest));
  assert.deepEqual(JSON.parse(compact),{imageVersion:revision,recipes:JSON.parse(originalIndex).recipes.map(({id,image})=>({id,image}))});
  assert.ok(compact.length<originalIndex.length*.15);
  assert.ok(zlib.gzipSync(compact).length<zlib.gzipSync(originalIndex).length*.3);
  assert.deepEqual(fs.readFileSync(path.join(dir,bundle)),Buffer.from(large[2].replace("fetch('./recipe-images.json')","fetch('./"+manifest+"')").replace(imageMapCall,versionedImageMapCall)));
  const scriptTags=[],ordered=[];
  let reconstruction=original;
  for(const dependency of dependencies){
   const ext=path.extname(dependency),base=path.basename(dependency,ext),name=assets.find(x=>x.startsWith(base+'.')&&x.endsWith(ext));
   const bytes=fs.readFileSync(path.join(dir,dependency));
   assert.deepEqual(fs.readFileSync(path.join(dir,name)),bytes);
   if(ext==='.css')reconstruction=reconstruction.replace('"'+dependency+'"','"'+name+'"');
   else {scriptTags.push('<script src="./'+dependency+'"></script>');ordered.push(name);}

  }
  ordered.push(bundle);
  reconstruction=reconstruction.replace(scriptTags.join('')+large[0],workspaceLoader(ordered));
  assert.equal(html,reconstruction,'No alteration outside public asset loading');
  assert.equal((html.match(/<script src=/g)||[]).length,0,'No speculative script download on protected direct navigation');
  assert.deepEqual(JSON.parse(html.match(/<script type="application\/json" id="workspace-assets">([^<]+)<\/script>/)[1]),ordered.map(x=>'./'+x));
  for(const name of assets){
   const bytes=fs.readFileSync(path.join(dir,name)),hash=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,16);
   assert.ok(name.includes('.'+hash+'.'));
  }
  assert.ok(Buffer.byteLength(html)<50000);assert.ok(Buffer.byteLength(html)<Buffer.byteLength(original)*.05);
  assert.ok(zlib.gzipSync(html).length<zlib.gzipSync(original).length*.15);
  assert.ok(!html.includes('const DATA='));assert.deepEqual(fs.readFileSync(path.join(dir,'reminders-sw.js')),sw);
  assert.deepEqual(buildWorkspaceStatic(dir,revision),assets);assert.equal(fs.readFileSync(path.join(dir,'index.html'),'utf8'),html);
  fs.appendFileSync(path.join(dir,'account-workspace.css'),'\n/* next version */\n');
  const next=buildWorkspaceStatic(dir,revision);assert.equal(next.filter(x=>!assets.includes(x)).length,1);assert.ok(assets.every(x=>fs.existsSync(path.join(dir,x))));
  // Non-rendering metadata must not invalidate the browser's image-index cache.
  const source=JSON.parse(originalIndex);source.recipes[0].name='non-rendering metadata change';
  fs.writeFileSync(path.join(dir,'recipe-images.json'),JSON.stringify(source));assert.deepEqual(buildWorkspaceStatic(dir,revision),next);
  // A real change in the image mapping creates a new index and referring bundle, never overwriting the old pair.
  source.recipes.pop();fs.writeFileSync(path.join(dir,'recipe-images.json'),JSON.stringify(source));
  const changed=buildWorkspaceStatic(dir,revision);assert.equal(changed.filter(x=>!next.includes(x)).length,2);
  assert.ok(next.every(x=>fs.existsSync(path.join(dir,x))));
  const changedManifest=changed.find(x=>x.startsWith('recipe-images.'));
  assert.ok(fs.readFileSync(path.join(dir,changed.find(x=>x.startsWith('workspace-bundle.'))),'utf8').includes("fetch('./"+changedManifest+"')"));
  assert.deepEqual(buildWorkspaceStatic(dir,revision),changed);
  const updatedImages=buildWorkspaceStatic(dir,nextRevision);
  assert.equal(updatedImages.filter(x=>!changed.includes(x)).length,2);
  assert.ok(changed.every(x=>fs.existsSync(path.join(dir,x))));
  const changedImageIndex=JSON.parse(fs.readFileSync(path.join(dir,updatedImages.find(x=>x.startsWith('recipe-images.')))));
  assert.equal(changedImageIndex.imageVersion,nextRevision);
  assert.deepEqual(changedImageIndex.recipes,source.recipes.map(({id,image})=>({id,image})));
  assert.deepEqual(buildWorkspaceStatic(dir,nextRevision),updatedImages);
  // Evaluate the exact generated assignment against an isolated public path, no app state.
  assert.equal(Function('x','d','recipeImages',versionedImageMapCall+';return recipeImages.get(x.id)')({id:1,image:'images/recipe-1.webp'},changedImageIndex,new Map()),'images/recipe-1.webp?v='+nextRevision);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('workspace build fails without the expected protected bundle instead of publishing a broken document',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ss-workspace-invalid-'));
 try{const invalid='<html><script>window.unrelated=true</script></html>';fs.writeFileSync(path.join(dir,'index.html'),invalid);assert.throws(()=>buildWorkspaceStatic(dir,revision),/exactly one workspace bundle/);assert.equal(fs.readFileSync(path.join(dir,'index.html'),'utf8'),invalid);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('public image index rejects malformed paths and duplicate entries',()=>{
 const row={id:1,image:'images/recipe-1.webp'};
 assert.throws(()=>compactImageIndex('null',revision),/Invalid/);
 for(const recipes of [null,[null],[{id:1,image:'../private.json'}],[row,row],[{id:'1',image:row.image}],[{id:-1,image:'images/recipe--1.webp'}]]){
  assert.throws(()=>compactImageIndex(JSON.stringify({recipes}),revision),/Invalid/);
 }
 assert.deepEqual(JSON.parse(compactImageIndex(JSON.stringify({recipes:[{...row,unneeded:'metadata'}]}),revision)),{imageVersion:revision,recipes:[row]});
 assert.throws(()=>compactImageIndex(JSON.stringify({recipes:[row]}),'bad'),/Invalid public image revision/);
});

test('stage cache policy bounds mutable photo freshness and rejects stale or unsafe cache directives',()=>{
 const {execFileSync,spawnSync}=require('node:child_process');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ss-cache-policy-'));
 const script=path.join(__dirname,'stage-cache-policy.sh');
 const expected='public, max-age=3600, must-revalidate';
 const policy=file=>execFileSync('bash',['-c','source "$1"; stage_cache_for "$2"','bash',script,file],{encoding:'utf8'}).trim();
 try{
  assert.equal(policy('docs/dev/menu/images/recipe-1.webp'),expected);
  assert.equal(policy('docs/dev/menu/images/recipe-1000.webp'),expected);
  assert.equal(policy('docs/dev/menu/recipe-images.0123456789abcdef.json'),'public, max-age=31536000, immutable');
  for(const name of ['docs/account/config.js','docs/dev/menu/index.html','docs/dev/menu/images/private.webp','docs/dev/menu/images/recipe-1.png','docs/dev/menu/images/recipe-1.webp.bak'])assert.equal(policy(name),'no-cache');
  const headers=path.join(dir,'headers');
  for(const [header,ok] of [['must-revalidate, MAX-age=3600, PUBLIC',true],['no-cache',false],['public, max-age=3600, immutable',false],['public, max-age=3600, must-revalidate, private',false],['public, max-age=31536000, must-revalidate',false],['',false]]){
   fs.writeFileSync(headers,header?'HTTP/1.1 200 OK\r\nCache-Control: '+header+'\r\n':'HTTP/1.1 200 OK\r\n');
   assert.equal(spawnSync('bash',['-c','source "$1"; stage_cache_ok "$2" "$3"','bash',script,expected,headers]).status,ok?0:1,header);
  }
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('workspace bootstrap denies direct and unrelated frames, supports old hosts, and stops on failed dependencies',()=>{
 const vm=require('node:vm');
 const names=['smart-cooking','recipe-instructions','smart-cooking-sync','reminders-core','account-workspace','workspace-bundle'].map(n=>'./'+n+'.0123456789abcdef.js');
 function boot({mode='account=1',host,top=false,urls=names,origin='https://test.invalid'}={}){
  const nodes=[],messages=[],body=[],root={dataset:{}};
  const location={search:'?'+mode,origin,href:origin+'/dev/menu/?'+mode};
  const window={};window.parent=top?window:{SlimSprintAccountBridge:host,postMessage:(...args)=>messages.push(args)};
  const document={documentElement:root,createElement:tag=>({tag,setAttribute(){}}),getElementById:()=>({textContent:JSON.stringify(urls)}),head:{append:n=>nodes.push(n)},body:{replaceChildren:(...args)=>body.push(...args)}};
  vm.runInNewContext(loaderBody,{window,document,location,URLSearchParams});
  return {nodes,messages,body,root,window};
 }
 const productionDirect=boot({mode:'',top:true,origin:'https://slimsprint.ru'});assert.equal(productionDirect.nodes.length,0);assert.ok(productionDirect.body.length>0);
 for(const config of [{top:true},{host:{canOpen:()=>false}},{host:{canOpen:()=>{throw Error('denied')}}},{host:{open:()=>{throw Error('denied')}}}]){
  const result=boot(config);assert.equal(result.nodes.length,0);assert.equal(result.window.SlimSprintWorkspace,false);assert.equal(result.root.dataset.workspaceLoading,'false');assert.equal(result.body[1].href,'../../account/');
 }
 let oldCalls=0;const admitted=boot({host:{open:()=>{oldCalls++;return {initial:{revision:1}}}}});assert.equal(oldCalls,1);assert.equal(admitted.nodes.filter(x=>x.tag==='link').length,6);
 const scriptNodes=()=>admitted.nodes.filter(x=>x.tag==='script');
 for(let i=0;i<6;i++){
  assert.equal(scriptNodes().length,i+1);assert.equal(scriptNodes()[i].src,names[i]);
  if(i===4)admitted.window.SlimSprintWorkspace={};
  scriptNodes()[i].onload();
 }
 assert.equal(admitted.root.dataset.workspaceLoading,'false');assert.equal(admitted.messages.length,1);
 const broken=boot({host:{canOpen:()=>true}});broken.nodes.at(-1).onerror();assert.equal(broken.window.SlimSprintWorkspace,false);assert.equal(broken.nodes.filter(x=>x.tag==='script').length,1);assert.equal(broken.body[1].textContent,'Повторить загрузку');
 const invalid=boot({host:{canOpen:()=>true},urls:['https://example.invalid/x.js']});assert.equal(invalid.nodes.length,0);
 const demo=boot({mode:'',top:true});assert.equal(demo.nodes.filter(x=>x.tag==='link').length,6);
});
