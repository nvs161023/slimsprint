'use strict';
// Compile the server's validation-only nutrition lookup from the existing recipe catalog.
const fs=require('node:fs');const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/dev/menu/index.html'),'utf8');const start=html.indexOf('const DATA=')+'const DATA='.length;
// Catalog is a JSON literal; parse the first balanced object, including embedded recipe text.
let depth=0,quote=false,escaped=false,i=start;for(;i<html.length;i++){const c=html[i];if(quote){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quote=false;}else if(c==='"')quote=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0)break;}
const data=JSON.parse(html.slice(start,i+1));const rows=Object.fromEntries(data.recipes.map(recipe=>[recipe.id,{kcal:recipe.ingredients.reduce((sum,[id,g])=>sum+data.foods[id].k*g/100,0),ingredients:recipe.ingredients.map(([id])=>id),type:recipe.type,...(recipe.mealTypes?{mealTypes:recipe.mealTypes}:{})}]));
const output=JSON.stringify(rows)+'\n';const file=path.join(__dirname,'../backend/account/auth/catalog.json');if(process.argv.includes('--check')){if(fs.readFileSync(file,'utf8')!==output)throw Error('Account catalog outdated');}else fs.writeFileSync(file,output);

// Keep exact active recipe IDs in portable browser and server validators.
// Draft IDs (gaps) must never be accepted just because their value is small.
const ids=data.recipes.map(r=>r.id).sort((a,b)=>a-b);
if(new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id<1||id>9999))throw Error('Invalid recipe IDs');
const ranges=[];for(const id of ids){const last=ranges.at(-1);if(last&&last[1]===id-1)last[1]=id;else ranges.push([id,id]);}
const marker=/const RECIPE_RANGES=\[[^\n;]*\];/;
for(const rel of ['../backend/smart-cooking/core.js','../docs/dev/menu/smart-cooking.js']){
 const target=path.join(__dirname,rel),old=fs.readFileSync(target,'utf8');
 if(!marker.test(old))throw Error('Missing recipe validation marker: '+rel);
 const updated=old.replace(marker,'const RECIPE_RANGES='+JSON.stringify(ranges)+';');
 if(process.argv.includes('--check')){if(old!==updated)throw Error('Recipe validation outdated: '+rel);}else fs.writeFileSync(target,updated);
}
