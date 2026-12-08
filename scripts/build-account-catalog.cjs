'use strict';
// Compile the server's validation-only nutrition lookup from the existing recipe catalog.
const fs=require('node:fs');const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/dev/menu/index.html'),'utf8');const start=html.indexOf('const DATA=')+'const DATA='.length;
// Catalog is a JSON literal; parse the first balanced object, including embedded recipe text.
let depth=0,quote=false,escaped=false,i=start;for(;i<html.length;i++){const c=html[i];if(quote){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quote=false;}else if(c==='"')quote=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0)break;}
const data=JSON.parse(html.slice(start,i+1));const rows=Object.fromEntries(data.recipes.map(recipe=>[recipe.id,{kcal:recipe.ingredients.reduce((sum,[id,g])=>sum+data.foods[id].k*g/100,0),ingredients:recipe.ingredients.map(([id])=>id),type:recipe.type,...(recipe.mealTypes?{mealTypes:recipe.mealTypes}:{})}]));
const output=JSON.stringify(rows)+'\n';const file=path.join(__dirname,'../backend/account/auth/catalog.json');if(process.argv.includes('--check')){if(fs.readFileSync(file,'utf8')!==output)throw Error('Account catalog outdated');}else fs.writeFileSync(file,output);
