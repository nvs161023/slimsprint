'use strict';
// Stage-only packaging: leave authoring HTML and application logic intact.
// Externalize the large inline script verbatim and use content-addressed public assets.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const dependencies=['account-workspace.css','smart-cooking.js','recipe-instructions.js','smart-cooking-sync.js','reminders-core.js','account-workspace.js'];
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex').slice(0,16);
const unique=(html,pattern,label)=>{const found=[...html.matchAll(pattern)];if(found.length!==1)throw Error('Missing or duplicate '+label);return found[0];};
function buildWorkspaceStatic(dir){
 const htmlPath=path.join(dir,'index.html');
 let html=fs.readFileSync(htmlPath,'utf8');
 const assets=[];
 const add=(base,ext,bytes)=>{const name=base+'.'+digest(bytes)+ext;assets.push({name,bytes});return name;};
 const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter(m=>m[1].includes('const DATA=')&&m[1].includes('workspaceProtocol'));
 const previous=[...html.matchAll(/<script src="\.\/(workspace-bundle\.[a-f0-9]{16}\.js)"><\/script>/g)];
 if(inline.length===1&&previous.length===0){
  const name=add('workspace-bundle','.js',Buffer.from(inline[0][1],'utf8'));
  html=html.replace(inline[0][0],'<script src="./'+name+'"></script>');
 }else if(inline.length===0&&previous.length===1){
  const bytes=fs.readFileSync(path.join(dir,previous[0][1]));
  const name=add('workspace-bundle','.js',bytes);
  if(name!==previous[0][1])throw Error('Previously built bundle has inconsistent content');
 }else throw Error('Expected exactly one workspace bundle');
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
module.exports={buildWorkspaceStatic,dependencies};
