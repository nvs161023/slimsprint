'use strict';
// Read-only audit; warnings are screening thresholds, not medical prescriptions.
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
function read(p){return fs.readFileSync(path.join(root,p),'utf8')}
function catalog(){const html=read('docs/dev/menu/index.html'),start=html.indexOf('const DATA=')+11;if(start<11)throw Error('Missing catalog');let depth=0,quote=false,escaped=false;for(let i=start;i<html.length;i++){const c=html[i];if(quote){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quote=false;}else if(c==='"')quote=true;else if(c==='{')depth++;else if(c==='}'&&--depth===0)return JSON.parse(html.slice(start,i+1));}throw Error('Invalid catalog');}
const measure=(r,foods)=>r.ingredients.reduce((a,[id,g])=>{if(!foods[id])throw Error('Unknown product '+id+' in recipe '+r.id);for(const k of ['k','p','f','c'])a[k]+=foods[id][k]*g/100;a.g+=g;return a},{k:0,p:0,f:0,c:0,g:0});
const round=x=>Math.round(x*10)/10;
const norm=s=>s.toLowerCase().replace(/ё/g,'е').trim();
const signature=r=>JSON.stringify([...r.ingredients].sort((a,b)=>a[0]-b[0]));
const setSignature=r=>[...r.ingredients].map(x=>x[0]).sort((a,b)=>a-b).join(',');
function audit(data,images,server,{checkPhotoFiles=true}={}){
 const errors=[],warnings=[],groups={},ids=new Set(),names=new Set(),full=new Set(),sets=new Map(),used=new Set();
 const byImage=new Map(images.map(m=>[m.id,m]));
 if(byImage.size!==images.length)errors.push('Duplicate photo manifest IDs');
 for(const [id,f] of Object.entries(data.foods))if(['k','p','f','c'].some(k=>!Number.isFinite(f[k])||f[k]<0)||f.p+f.f+f.c>105||f.k>900)errors.push('Invalid nutrients '+id);
 for(const r of data.recipes){
  const n=measure(r,data.foods),name=norm(r.n),sig=signature(r),set=setSignature(r),key=r.type+(r.course?'/'+r.course:'');
  if(ids.has(r.id)||names.has(name)||full.has(sig))errors.push('Duplicate recipe '+r.id);
  ids.add(r.id);names.add(name);full.add(sig);
  if(!sets.has(set))sets.set(set,[]);sets.get(set).push(r.id);
  if(!Number.isFinite(r.min)||r.min<=0||!r.steps?.trim()||!r.ingredients.length||new Set(r.ingredients.map(i=>i[0])).size!==r.ingredients.length||r.ingredients.some(([id,g])=>!Number.isFinite(g)||g<=0||!data.foods[id]))errors.push('Invalid recipe '+r.id);
  for(const [id] of r.ingredients)used.add(id);
  const a=groups[key]??={count:0,quick:0,egg:0,high:0,lowProtein:0};a.count++;if(r.min<=30)a.quick++;if(r.ingredients.some(([id])=>[171287,323604,323697,172191].includes(id)))a.egg++;
  const flags=[];const upper=r.type==='snack'?350:r.type==='breakfast'?650:800;
  if(n.k>upper){flags.push('high_base_energy');a.high++;}
  if(r.type!=='snack'&&n.p<15){flags.push('low_base_protein');a.lowProtein++;}
  if(n.g>850)flags.push('large_base_mass');
  if(flags.length)warnings.push({id:r.id,name:r.n,type:r.type,course:r.course||null,flags,k:round(n.k),p:round(n.p),f:round(n.f),c:round(n.c),g:round(n.g)});
  const m=byImage.get(r.id),v=server[r.id];
  if(!m||m.name!==r.n||m.image!=='images/recipe-'+r.id+'.webp'||m.ingredients?.length!==r.ingredients.length||m.ingredients.some((f,j)=>f.name!==data.foods[r.ingredients[j][0]].n||Math.abs(f.grams-r.ingredients[j][1])>1e-6))errors.push('Photo manifest mismatch '+r.id);
  else if(checkPhotoFiles&&!fs.existsSync(path.join(root,'docs/dev/menu',m.image)))errors.push('Missing photo file '+r.id);
  if(!v||Math.abs(v.kcal-n.k)>1e-7||JSON.stringify(v.ingredients)!==JSON.stringify(r.ingredients.map(i=>i[0]))||v.type!==r.type||JSON.stringify(v.mealTypes)!==JSON.stringify(r.mealTypes))errors.push('Server catalog mismatch '+r.id);
 }
 if(images.length!==ids.size||Object.keys(server).length!==ids.size)errors.push('Catalog count mismatch');
 return {recipes:ids.size,foods:Object.keys(data.foods).length,usedFoods:used.size,groups,errors,warnings,sharedIngredientSets:[...sets.values()].filter(x=>x.length>1)};
}
if(require.main===module){const d=catalog(),report=audit(d,JSON.parse(read('docs/dev/menu/recipe-images.json')).recipes,JSON.parse(read('backend/account/auth/catalog.json')));console.log(JSON.stringify(report,null,2));if(report.errors.length)process.exitCode=1;}
module.exports={catalog,audit,measure,norm,signature,setSignature};
