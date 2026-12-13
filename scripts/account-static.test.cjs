'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');
const {test}=require('node:test');
const {buildAccountStatic}=require('./build-account-static.cjs');
const sourceDir=path.resolve(__dirname,'../docs/account');
test('static asset build is deterministic, uses content hashes and keeps the public config unversioned',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ss-account-assets-'));
 try{
  for(const name of ['account.css','account.js','config.js','index.html'])fs.copyFileSync(path.join(sourceDir,name),path.join(dir,name));
  const sourceHtml=fs.readFileSync(path.join(dir,'index.html'),'utf8'),config=fs.readFileSync(path.join(dir,'config.js'));
  const assets=buildAccountStatic(dir);
  const html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
  assert.equal(assets.length,2);
  for(const name of assets){
   const ext=path.extname(name),original=fs.readFileSync(path.join(dir,'account'+ext));
   assert.equal(name,'account.'+crypto.createHash('sha256').update(original).digest('hex').slice(0,16)+ext);
   assert.deepEqual(fs.readFileSync(path.join(dir,name)),original);
   assert.ok(html.includes('"'+name+'"'));
  }
  assert.equal(html,sourceHtml.replace('href="account.css"','href="'+assets[0]+'"').replace('src="account.js"','src="'+assets[1]+'"'));
  assert.ok(html.includes('src="config.js"'));assert.deepEqual(fs.readFileSync(path.join(dir,'config.js')),config);
  assert.deepEqual(buildAccountStatic(dir),assets);assert.equal(fs.readFileSync(path.join(dir,'index.html'),'utf8'),html);
  fs.appendFileSync(path.join(dir,'account.js'),'\n// Asset revision.\n');
  const next=buildAccountStatic(dir);assert.equal(next[0],assets[0]);assert.notEqual(next[1],assets[1]);assert.ok(fs.existsSync(path.join(dir,assets[1])));assert.ok(fs.readFileSync(path.join(dir,'index.html'),'utf8').includes(next[1]));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
