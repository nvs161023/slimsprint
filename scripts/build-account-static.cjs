'use strict';
// Build content-addressed, public account CSS and JS for stage. The canonical
// source names still work in local development. No user data or config is cached.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
function buildAccountStatic(dir){
 const htmlPath=path.join(dir,'index.html');
 let html=fs.readFileSync(htmlPath,'utf8');
 const assets=[];
 for(const ext of ['css','js']){
  const source=fs.readFileSync(path.join(dir,'account.'+ext));
  const hash=crypto.createHash('sha256').update(source).digest('hex').slice(0,16);
  const filename='account.'+hash+'.'+ext;
  const attr=ext==='css'?'href':'src';
  const pattern=new RegExp(attr+'="account(?:\\.[a-f0-9]{16})?\\.'+ext+'"','g');
  if((html.match(pattern)||[]).length!==1)throw Error('Missing or duplicate account asset reference: '+ext);
  html=html.replace(pattern,attr+'="'+filename+'"');
  assets.push({filename,source});
 }
 // Publish both assets before updating the entry document. Keep older hashes valid.
 for(const {filename,source} of assets){
  const target=path.join(dir,filename);
  if(fs.existsSync(target)){if(!fs.readFileSync(target).equals(source))throw Error('Content-address collision: '+filename);}
  else fs.writeFileSync(target,source,{flag:'wx'});
 }
 fs.writeFileSync(htmlPath,html);
 return assets.map(x=>x.filename);
}
if(require.main===module)console.log('Versioned account assets:',buildAccountStatic(path.resolve(process.argv[2]||path.join(__dirname,'../docs/account'))).join(', '));
module.exports={buildAccountStatic};
