'use strict';
// Build paired client/server artifacts from the validated consolidated catalog.
// Never modifies the checked-out site. Run consolidation successfully first.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {preview}=require('./preview-recipe-expansion.cjs');
const root=path.join(__dirname,'..');
const report=JSON.parse(fs.readFileSync(path.join(root,'nutrition/launch-consolidated-candidate.json'),'utf8'));
if(!report.foods||report.issues.length||report.rows.length!==report.summary.targetRecipes||report.rows.some(r=>r.problems.length))throw Error('Consolidated catalog invalid');
const recipes=report.rows.map(r=>r.recipe);
if(new Set(recipes.map(r=>r.id)).size!==recipes.length)throw Error('Duplicate recipe ID');
const p=preview({baseline:{recipes,foods:report.foods},candidates:[]});
if(Object.keys(p.server).length!==recipes.length)throw Error('Server catalog count mismatch');
const html=fs.readFileSync(path.join(root,'docs/dev/menu/index.html'),'utf8');
const anchor='const DATA=',start=html.indexOf(anchor)+anchor.length;
if(start<anchor.length||html[start]!=='{')throw Error('Missing catalog anchor');
let depth=0,q=false,esc=false,end=-1;
for(let i=start;i<html.length;i++){const c=html[i];if(q){if(esc)esc=false;else if(c==='\\')esc=true;else if(c==='"')q=false;}else if(c==='"')q=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0){end=i+1;break;}}
if(end<0)throw Error('Missing catalog boundary');
const output=path.join(root,'nutrition','recipefactory-build');
fs.mkdirSync(output,{recursive:true});
const client=html.slice(0,start)+JSON.stringify(p.data).replace(/</g,'\\u003c')+html.slice(end);
const server=JSON.stringify(p.server)+'\n';
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
fs.writeFileSync(path.join(output,'index.html'),client);
fs.writeFileSync(path.join(output,'catalog.json'),server);
fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify({recipes:recipes.length,clientSha256:sha(client),serverSha256:sha(server),releaseApproved:false},null,2));
console.log('Built paired preview artifacts for '+recipes.length+' recipes; publication disabled');
