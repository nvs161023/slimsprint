'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');const zlib=require('node:zlib');
const {test}=require('node:test');
const {buildWorkspaceStatic,dependencies}=require('./build-workspace-static.cjs');
const sourceDir=path.resolve(__dirname,'../docs/dev/menu');
test('workspace build externalizes the large script byte-for-byte, preserves ordering and content-addresses public dependencies',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ss-workspace-assets-'));
 try{
  for(const name of ['index.html','reminders-sw.js',...dependencies])fs.copyFileSync(path.join(sourceDir,name),path.join(dir,name));
  const original=fs.readFileSync(path.join(dir,'index.html'),'utf8'),sw=fs.readFileSync(path.join(dir,'reminders-sw.js'));
  const scripts=[...original.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  const large=scripts.find(m=>m[2].includes('const DATA=')&&m[2].includes('workspaceProtocol'));
  assert.ok(large);const assets=buildWorkspaceStatic(dir),html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
  assert.equal(assets.length,7);
  const bundle=assets.find(x=>x.startsWith('workspace-bundle.'));
  assert.deepEqual(fs.readFileSync(path.join(dir,bundle)),Buffer.from(large[2]));
  const expected=original.replace(large[0],'<script src="./'+bundle+'"></script>');
  let reconstruction=expected;
  for(const dependency of dependencies){
   const ext=path.extname(dependency),base=path.basename(dependency,ext),name=assets.find(x=>x.startsWith(base+'.')&&x.endsWith(ext));
   const bytes=fs.readFileSync(path.join(dir,dependency));
   assert.deepEqual(fs.readFileSync(path.join(dir,name)),bytes);
   reconstruction=reconstruction.replace('"'+(ext==='.css'?'':'./')+dependency+'"','"'+(ext==='.css'?'':'./')+name+'"');
  }
  assert.equal(html,reconstruction,'No alteration of the HTML outside resource references');
  for(const name of assets){
   const bytes=fs.readFileSync(path.join(dir,name)),hash=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,16);
   assert.ok(name.includes('.'+hash+'.'));
  }
  assert.ok(Buffer.byteLength(html)<50000);assert.ok(Buffer.byteLength(html)<Buffer.byteLength(original)*.05);
  assert.ok(zlib.gzipSync(html).length<zlib.gzipSync(original).length*.15);
  assert.ok(!html.includes('const DATA='));assert.deepEqual(fs.readFileSync(path.join(dir,'reminders-sw.js')),sw);
  assert.deepEqual(buildWorkspaceStatic(dir),assets);assert.equal(fs.readFileSync(path.join(dir,'index.html'),'utf8'),html);
  fs.appendFileSync(path.join(dir,'account-workspace.css'),'\n/* next version */\n');
  const next=buildWorkspaceStatic(dir);assert.equal(next.filter(x=>!assets.includes(x)).length,1);assert.ok(assets.every(x=>fs.existsSync(path.join(dir,x))));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('workspace build fails without the expected protected bundle instead of publishing a broken document',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ss-workspace-invalid-'));
 try{const invalid='<html><script>window.unrelated=true</script></html>';fs.writeFileSync(path.join(dir,'index.html'),invalid);assert.throws(()=>buildWorkspaceStatic(dir),/exactly one workspace bundle/);assert.equal(fs.readFileSync(path.join(dir,'index.html'),'utf8'),invalid);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
