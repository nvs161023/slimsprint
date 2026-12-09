'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const SC=require('./smart-cooking');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const code=html.slice(html.indexOf('const DATA='),html.indexOf('const $=id'));
const env=vm.createContext({validateEnergy:k=>{if(k<1500||k>3500)throw Error('energy')}});
vm.runInContext(code+';globalThis.api={DATA,plan,cookingGroups,batchLimit,nutrition,sumMeals,courseFor,replacementChoices,replacementProfile,target,supportsMeal,breakfastFamily,eligible,slotMealType,WEEK_PREF_GROUPS,WEEK_PREF_EXTRA,resolveManualPreference,parseManualPreferences,preferenceIds,preferenceKeys,preferenceRecipeCount,diverseRecipePool,culinaryProfile}',env);
const {DATA,plan,cookingGroups,batchLimit,nutrition,sumMeals,courseFor,replacementChoices,replacementProfile,target,supportsMeal,breakfastFamily,eligible,slotMealType,WEEK_PREF_GROUPS,WEEK_PREF_EXTRA,resolveManualPreference,parseManualPreferences,preferenceIds,preferenceKeys,preferenceRecipeCount,diverseRecipePool,culinaryProfile}=env.api;
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const recipe={id:9,ingredients:[[1,100],[2,50]],storage:{reviewed:true,maxPortions:3,maxFridgeHours:48,policy:'cooked-leftovers-48h-v1'}};
const m={recipe,scale:1};const days=[[{free:true,k:1},m],[{free:true,k:1},m],[{free:true,k:1},m]];const groups=cookingGroups(days,'3'),g=groups[0];
test('pantry, purchases, preparation, consumption and reversible discard are accounted exactly once',()=>{
 const s=SC.normalizeState({});s.pantry[SC.foodKey(0,1)]=100;
 SC.registerPurchase(s,0,1,200);assert.equal(SC.balance(s,0,days,groups)[1].toBuy,0);
 SC.setPrepared(s,0,g,days,true);SC.setPrepared(s,0,g,days,true);
 let row=SC.balance(s,0,days,groups)[1];assert.equal(row.used,300);assert.equal(row.remaining,0);
 SC.setConsumed(s,0,0,1,m,true,groups,days);SC.setConsumed(s,0,0,1,m,true,groups,days);
 assert.equal(SC.balance(s,0,days,groups)[1].used,300);assert.equal(SC.portionState(s,0,g,days).remaining,2);
 SC.discard(s,0,g,days,1);SC.discard(s,0,g,days,1);assert.equal(SC.discard(s,0,g,days,1),false);
 assert.throws(()=>SC.setConsumed(s,0,1,1,m,true,groups,days));assert.throws(()=>SC.setPrepared(s,0,g,days,false));
 SC.discard(s,0,g,days,-1);SC.discard(s,0,g,days,-1);SC.setConsumed(s,0,0,1,m,false,groups,days);
 SC.setPrepared(s,0,g,days,false);assert.equal(SC.balance(s,0,days,groups)[1].remaining,300);
 SC.undoPurchase(s,0,1);assert.equal(SC.balance(s,0,days,groups)[1].toBuy,200);
});
test('unprepared consumption debits one portion and is reconciled on later preparation',()=>{
 const s=SC.normalizeState({});SC.setConsumed(s,0,0,1,m,true,groups,days);assert.equal(SC.balance(s,0,days,groups)[1].used,100);
 SC.setPrepared(s,0,g,days,true);assert.equal(SC.balance(s,0,days,groups)[1].used,300);
 assert.equal(SC.balance(s,1,days,groups)[1].used,0);assert.equal(SC.weekHasActivity(s,0),true);assert.equal(SC.weekHasActivity(s,1),false);
});
test('persistence rollback, migration, and reload',()=>{
 const s=SC.normalizeState({purchased:{'[0,"1",100]':true,'[0,"1",200]':true},pantry:{'[0,"1"]':15}});
 assert.equal(SC.balance(s,0,days,groups)[1].purchased,200);
 const snapshot=JSON.stringify(s);assert.throws(()=>SC.transact(s,()=>SC.setPrepared(s,0,g,days,true),()=>false));assert.equal(JSON.stringify(s),snapshot);
 SC.transact(s,()=>SC.setPrepared(s,0,g,days,true),()=>true);assert.equal(SC.balance(SC.normalizeState(JSON.parse(JSON.stringify(s))),0,days,groups)[1].used,300);
});
test('verified storage and generator groups respect span, course and free slots',()=>{
 const reviewed=DATA.recipes.filter(r=>batchLimit(r)>1);assert.equal(reviewed.length,154);
 for(const c of ['1','2','3','mixed']){
  const d=plan(2000,3,[],[],0,6,2,[],'mixed','second',999,'normal',{},c);const gs=cookingGroups(d,c);
  for(const g of gs){assert.ok(g.count<=batchLimit(g.recipe));assert.ok(g.count<=(c==='mixed'?(g.slot===1?2:1):g.slot===1||g.slot===2?+c:1));assert.ok(g.end<7)}
  if(c!=='1')assert.ok(gs.some(g=>g.count>1),`no batching for ${c}`);
  for(let i=0;i<d.length;i++){const day=d[i];near(sumMeals(day).k+day.reduce((a,m)=>a+(m.free?m.k:0),0),2000);for(let j of [1,2])if(!day[j].free)assert.equal(day[j].recipe.course,courseFor(j,'mixed',i,'second',c))}
 }
 assert.equal(cookingGroups(plan(2000,3,[],[],4,6,2,[],'mixed','second',999,'normal',{},'3'),'3').every(g=>g.end<=1),true);
});
test('USDA Foundation Foods import contains source traceability and complete per-100g macros',()=>{
 const imported=Object.values(DATA.foods).filter(f=>f.source==='USDA FoodData Central — Foundation Foods, 2026-10-29');
 assert.equal(imported.length,58);
 for(const f of imported){
  assert.ok(Number.isInteger(f.fdc_id));
  assert.equal(f.basis,'per_100g');
  assert.equal(f.nutrient_ids.energy_kcal,1008);
  assert.equal(f.nutrient_ids.protein_g,1003);
  assert.equal(f.nutrient_ids.fat_g,1004);
  assert.equal(f.nutrient_ids.carbohydrate_g,1005);
  assert.ok(f.sourceUrl.includes(String(f.fdc_id)));
  for(const key of ['k','p','f','c'])assert.ok(Number.isFinite(f[key])&&f[key]>=0, f.n);
 }
});
test('replacement filters dish families and defining ingredients instead of offering flavour variants',()=>{
 const recipe=id=>DATA.recipes.find(r=>r.id===id);
 const omelet=recipe(28),almondSnack=recipe(143),fruitPlate=recipe(162);
 assert.equal(replacementProfile(omelet).family,'egg-based');
 assert.equal(replacementProfile(almondSnack).family,'almond-led');
 assert.equal(replacementProfile(fruitPlate).family,'fruit-only');
 const eggAlternatives=DATA.recipes.filter(r=>r.type===omelet.type&&replacementProfile(r).family!==replacementProfile(omelet).family&&!r.ingredients.some(([id])=>id===171287));
 assert.ok(eggAlternatives.some(r=>/каша|тарелка/.test(r.n.toLowerCase())));
 assert.ok(eggAlternatives.every(r=>!r.ingredients.some(([id])=>id===171287)));
 const nutAlternatives=DATA.recipes.filter(r=>r.type===almondSnack.type&&replacementProfile(r).family!==replacementProfile(almondSnack).family&&!r.ingredients.some(([id])=>id===170567));
 assert.ok(nutAlternatives.some(r=>/йогурт|фруктов/.test(r.n.toLowerCase())));
 assert.ok(nutAlternatives.every(r=>!r.ingredients.some(([id])=>id===170567)));
 const fruitAlternatives=DATA.recipes.filter(r=>r.type===fruitPlate.type&&replacementProfile(r).family!==replacementProfile(fruitPlate).family);
 assert.ok(fruitAlternatives.some(r=>/йогурт|овсян/.test(r.n.toLowerCase())));
 assert.ok(fruitAlternatives.every(r=>replacementProfile(r).family!=='fruit-only'));
});
test('replacement families distinguish different main proteins and expose clear empty state',()=>{
 const chicken=DATA.recipes.find(r=>r.n==='Курица с рисом и брокколи');
 const salmon=DATA.recipes.find(r=>r.n==='Лосось с рисом и брокколи');
 const beef=DATA.recipes.find(r=>/Говядина/.test(r.n));
 assert.ok(chicken&&salmon&&beef);
 assert.notEqual(replacementProfile(chicken).family,replacementProfile(salmon).family);
 assert.notEqual(replacementProfile(beef).family,replacementProfile(chicken).family);
 assert.match(html,/Нет другого блюда с этой порцией, временем готовки, категорией и исключениями/);
 assert.match(html,/БЖУ могут заметно отличаться/);
});
test('blocked ingredients respected',()=>{
 const d=plan(2000,3,[171077],[],0,6,2,[],'mixed','second',999,'normal',{},'3');assert.ok(d.flat().every(m=>m.free||m.recipe.ingredients.every(([id])=>id!==171077)));
});
test('safe energy guard rejects unsafe manual goals and caps estimated deficit',()=>{
 let saved=null;const ctx=vm.createContext({storedProfile:()=>saved});
 const floor=html.slice(html.indexOf('function energyFloor('),html.indexOf('function hydratePlan('));
 const est=html.slice(html.indexOf('function estimate('),html.indexOf("const PROFILE='slimsprint-profile-v1'"));
 vm.runInContext(floor+est+';globalThis.energy={energyFloor,validateEnergy,estimate}',ctx);
 const api=ctx.energy;assert.equal(api.energyFloor(null),1500);assert.throws(()=>api.validateEnergy(1400));
 saved={ps:'m',pa:'35',ph:'180',pw:'120',pac:'1.725'};const r=api.estimate('m',35,180,120,1.725,'loss');assert.ok(r.k>=1500);assert.ok(r.tdee-r.k<=500);assert.throws(()=>api.validateEnergy(r.tdee-700));
 saved={ps:'f',pa:'35',ph:'165',pw:'80',pac:'1.375'};assert.ok(api.energyFloor(saved)>=1200);assert.throws(()=>api.validateEnergy(1100));
});
test('30-minute menu spans all 30 days and all four meal modes without relaxing time or portion constraints',()=>{
 const quick=DATA.recipes.filter(r=>r.min<=30);
 assert.ok(quick.filter(r=>r.course==='soup').length>=48);
 assert.ok(quick.filter(r=>r.course==='second').length>=60);
 const check=(d,k,m,w,lunch,dinner,cooking,blocked=[])=>{
  assert.equal(d.length,w===4?2:7);
  for(const [i,row] of d.entries()){assert.equal(row.length,m);assert.equal(row.filter(x=>x.free).length,w!==4&&i===6?1:0);near(sumMeals(row).k+row.reduce((a,x)=>a+(x.free?x.k:0),0),k);
   for(const [j,x] of row.entries())if(!x.free){assert.ok(x.recipe.min<=30);assert.ok(x.scale>=.4-1e-8&&x.scale<=2+1e-8);assert.ok(x.recipe.ingredients.reduce((a,[,g])=>a+g*x.scale,0)<=850+1e-6);assert.ok(x.recipe.ingredients.every(([id])=>!blocked.includes(id)));assert.ok(supportsMeal(x.recipe,slotMealType(j)));if(j===1||j===2)assert.equal(x.recipe.course,courseFor(j,lunch,w*7+i,dinner,cooking));}
  }
 };
 for(const k of [1800,2200,2600])for(const m of [3,4,5,6]){
  const history=[];for(let w=0;w<5;w++){const d=plan(k,m,[],[],w,6,2,history,'mixed','second',30,'normal',{},'1');check(d,k,m,w,'mixed','second','1');history.push(...d.flat().filter(x=>!x.free).map(x=>x.recipe.id));}
 }
 for(const cooking of ['1','2','3','mixed'])for(const lunch of ['mixed','soup','second'])for(const dinner of ['mixed','soup','second']){
  const d=plan(2200,4,[175167],[],0,6,2,[],lunch,dinner,30,'normal',{},cooking);check(d,2200,4,0,lunch,dinner,cooking,[175167]);
 }
 assert.throws(()=>plan(2200,4,Object.keys(DATA.foods).map(Number),[],0,6,2,[],'mixed','second',30),/Не хватает подходящих блюд/);
});
test('dairy-free 30-minute soup lunches cover a full program across meal and cooking modes',()=>{
 const excluded=[170886,172217];
 for(const k of [1800,2200,2600,3000,3500])for(const m of [3,4,5,6])for(const c of ['1','2','3','mixed'])for(const dinner of ['second','mixed','soup']){
  const history=[];
  for(let w=0;w<5;w++){
   const d=plan(k,m,excluded,[],w,6,2,history,'soup',dinner,30,'normal',{},c);
   assert.equal(d.length,w===4?2:7);
   for(const [i,row] of d.entries()){
    assert.equal(row.length,m);assert.equal(row.filter(x=>x.free).length,w!==4&&i===6?1:0);
    near(sumMeals(row).k+row.reduce((a,x)=>a+(x.free?x.k:0),0),k);
    assert.equal(row[1].recipe.course,'soup');
    for(const [j,x] of row.entries())if(!x.free){assert.ok(x.recipe.min<=30);assert.ok(x.recipe.ingredients.every(([id])=>!excluded.includes(id)));assert.ok(x.scale>=.4-1e-8&&x.scale<=2+1e-8);assert.ok(x.recipe.ingredients.reduce((a,[,g])=>a+g*x.scale,0)<=850+1e-6);if(j===2)assert.equal(x.recipe.course,courseFor(j,'soup',w*7+i,dinner,c));}
    else assert.ok(x.k>=k*.1&&x.k<=k*.45+1e-6);
   }
   history.push(...d.flat().filter(x=>!x.free).map(x=>x.recipe.id));
  }
 }
});

test('shopping categories cover the actual catalog and rounded purchase is separate from exact recipe balance',()=>{
 const groups=new Set();for(const id of Object.keys(DATA.foods)){const info=SC.shoppingInfo(id);assert.notEqual(info.category,'uncategorized',id);groups.add(info.category)}
 assert.equal(groups.size,8);assert.equal(SC.shoppingInfo(170393).category,'vegetables');assert.equal(SC.shoppingInfo(170685).category,'pantry');assert.equal(SC.shoppingInfo(169756).category,'pantry');
 assert.deepEqual(SC.purchaseSuggestion(168448,112),{grams:150,label:'150 г'});assert.equal(SC.purchaseSuggestion(169756,510).grams,600);assert.equal(SC.purchaseSuggestion(171287,112).grams,150);assert.equal(SC.purchaseSuggestion(171287,112).label,'≈ 3 шт.');
 assert.equal(SC.purchaseSuggestion(168448,0).grams,0);
 for(const id of [...Object.keys(DATA.foods),'999999'])for(const [need,grams] of [[0,0],[1,50],[50,50],[51,100],[100,100],[112,150],[243,250],[328,350],[450,450],[451,500],[499,500],[500,500],[501,600],[600,600],[601,700],[950,1000],[1001,1100]]) {
  const expected=String(id)==='171287'?Math.ceil(need/50)*50:grams;
  assert.equal(SC.purchaseSuggestion(id,need).grams,expected,id+' / '+need);
 }
 assert.equal(SC.purchaseSuggestion(171287,510).label,'≈ 11 шт.');
 assert.equal(SC.purchaseSuggestion(168448,1001).label,'1,1 кг');
 const state=SC.normalizeState({}),pumpkin={recipe:{id:123,ingredients:[[168448,112]]},scale:1},week=[[pumpkin]],gs=cookingGroups(week,'1');
 const before=SC.balance(state,0,week,gs)[168448];assert.equal(before.planned,112);assert.equal(before.toBuy,112);
 SC.registerPurchase(state,0,168448,SC.purchaseSuggestion(168448,before.toBuy).grams);
 assert.equal(SC.balance(state,0,week,gs)[168448].purchased,150);SC.setPrepared(state,0,gs[0],week,true);
 const after=SC.balance(state,0,week,gs)[168448];assert.equal(after.used,112);assert.equal(after.remaining,38);assert.equal(after.toBuy,0);assert.equal(after.planned,112);
});
test('replacement regression: all meal modes, exclusions, 30 minutes, batch cooking and safe fallback',()=>{
 const settings={blocked:[170886,172217],pref:'',maxCook:30,budget:'normal'};
 let fallback=0,noAlternative=0,total=0;
 for(const meals of [3,4,5,6])for(const c of ['1','2','3','mixed']){
  const d=plan(1890,meals,settings.blocked,[],0,6,2,[],'soup','second',30,'normal',{},c);
  for(const g of cookingGroups(d,c)){
   total++;const {ranked,poolCount}=replacementChoices(d,g,settings);
   if(!ranked.length){noAlternative++;assert.match(html,/Нет другого блюда с этой порцией, временем готовки, категорией и исключениями/);continue}
   const sourceFamily=replacementProfile(g.recipe).family,shown=ranked.slice(0,3),shownFamilies=shown.map(item=>replacementProfile(item.x.recipe).family);assert.equal(new Set(shownFamilies).size,shownFamilies.length,'Top alternatives must be different dish families');
   assert.ok(shown.every(item=>replacementProfile(item.x.recipe).family!==sourceFamily),'Do not offer a variant of the original dish family');
   if(sourceFamily==='egg-based')assert.ok(shown.every(item=>item.x.recipe.ingredients.every(([id])=>id!==171287)),'Egg-free alternatives required');
   if(sourceFamily==='almond-led')assert.ok(shown.every(item=>item.x.recipe.ingredients.every(([id])=>id!==170567)),'Almond-free alternatives required');
   if(!ranked[0].strict||ranked[0].repeated||ranked[0].macroTier>0)fallback++;
   for(const {x,strict,macroTier,macroTolerance,macroExtra} of ranked.slice(0,3)){
    assert.notEqual(x.recipe.id,g.recipe.id);assert.ok(supportsMeal(x.recipe,slotMealType(g.slot)));if(g.slot===1||g.slot===2)assert.equal(x.recipe.course,g.recipe.course);assert.ok(x.recipe.min<=30);assert.ok(x.recipe.ingredients.every(([id])=>!settings.blocked.includes(id)));assert.ok(batchLimit(x.recipe)>=g.count);assert.ok(macroTier>=0&&macroTier<=4);assert.equal(strict,macroTier===0);
    for(let z=g.start;z<=g.end;z++){const before=sumMeals(d[z]),after=sumMeals(d[z].map((y,j)=>j===g.slot?x:y)),t=target(before.k);near(before.k,after.k);for(const key of ['p','f','c'])assert.ok(Math.abs(after[key]-t[key])<=Math.max(t[key]*macroTolerance,Math.abs(before[key]-t[key])+t[key]*macroExtra)+1e-8)}
   }
  }
 }
 // The expanded catalog may now satisfy all cases at the strict tier.
 // Preserve the fallback regression against the original, smaller catalog.
 if(!fallback){
  const added=DATA.recipes.splice(642);
  try{
   outer:for(const meals of [3,4,5,6])for(const c of ['1','2','3','mixed']){
    const d=plan(1890,meals,settings.blocked,[],0,6,2,[],'soup','second',30,'normal',{},c);
    for(const g of cookingGroups(d,c)){
     const {ranked}=replacementChoices(d,g,settings);
     if(ranked.length&&(!ranked[0].strict||ranked[0].repeated||ranked[0].macroTier>0)){fallback++;break outer}
    }
   }
  }finally{DATA.recipes.push(...added)}
 }
 assert.ok(fallback>0,'Progressive macro fallback was not exercised');
 assert.equal(noAlternative,0,'Expanded catalog must cover this matrix: '+noAlternative+'/'+total);
 const d=plan(1890,3,[],[],0,6,2,[],'soup','second',30,'normal',{},'1'),g=cookingGroups(d,'1')[0];
 assert.equal(replacementChoices(d,g,{...settings,blocked:Object.keys(DATA.foods).map(Number)}).ranked.length,0);
});
test('all recipes have distinct, ingredient-aware numbered instructions and safe temperatures',()=>{
 const R=require('./recipe-instructions'),unique=new Set(),families=new Set();
 for(const r of DATA.recipes){
  for(const scale of [.4,1,2.4]){
   const guide=R.instructions(r,scale),text=guide.steps.map(s=>s.title+' '+s.text).join(' ');
   assert.ok(guide.steps.length>=3&&guide.steps.length<=9,r.n);
   assert.ok(guide.steps.every(s=>s.title.length>3&&s.text.length>15),r.n);
   assert.doesNotMatch(text,/undefined|NaN|\bnull\b|\[object Object\]/);
   assert.match(text,/\d+(?:[–-]\d+)?\s+минут/,r.n);
   assert.ok(guide.note.length>30);
   if(guide.family!=='cold')assert.match(text,/огн|°C|нагрев|кипен/i,r.n);
   else assert.match(guide.note,/Нагрев не требуется/);
   const ids=r.ingredients.map(([id])=>id);
   if(ids.some(id=>[171077,171098].includes(id)))assert.match(text,/74 °C/,r.n);
   if(ids.some(id=>[171955,173717,173725,175167,175179,171767].includes(id)))assert.match(text,r.n.includes('бифштексы')?/71 °C/:/63 °C/,r.n);
   if(ids.includes(171287))assert.match(text,/71 °C/,r.n);
   if(ids.includes(173756)&&r.culinaryForm!=='falafel'){assert.match(text,/8–12 часов/);assert.match(text,/60–90 минут/);}
   if(r.culinaryForm==='falafel'){assert.match(text,/12–18 часов/);assert.match(text,/200 °C/);}
   if(scale===1){unique.add(JSON.stringify(guide));families.add(guide.family)}
  }
 }
 assert.equal(unique.size,DATA.recipes.length);assert.equal(families.size,11);
 const oatmeal=DATA.recipes.find(r=>r.id===1);
 assert.match(R.instructions(oatmeal,1).steps[0].text,/110 мл воды/);
 assert.match(R.instructions(oatmeal,2).steps[0].text,/230 мл воды/);
 const broccoli=DATA.recipes.find(r=>r.id===15);
 assert.match(R.instructions(broccoli).steps.map(s=>s.text).join(' '),/брокколи.*5–7 минут/);
 const puree=DATA.recipes.find(r=>r.id===595);
 assert.match(R.instructions(puree).steps.map(s=>s.text).join(' '),/погружным блендером/);
 assert.match(html,/renderRecipeSteps\(m\.recipe,m\.scale\)/);
 assert.match(html,/const count=p\.status==='pending'\?p\.pending:g\.count,scale=g\.scale\*count\*people/);
 assert.match(html,/renderRecipeSteps\(g\.recipe,scale\)/);
});
test('expanded recipe metadata and server IDs are aligned, and new recipes use known products',()=>{
 const images=require('./recipe-images.json').recipes,server=require('../../../backend/account/auth/catalog.json');
 assert.equal(images.length,DATA.recipes.length);assert.equal(Object.keys(server).length,DATA.recipes.length);
 const ids=new Set(),names=new Set();
 for(const r of DATA.recipes){
  assert.ok(!ids.has(r.id));ids.add(r.id);assert.ok(!names.has(r.n));names.add(r.n);
  assert.ok(images.some(i=>i.id===r.id&&i.name===r.n));assert.ok(server[r.id]);near(server[r.id].kcal,nutrition(r).k);
  if(r.id>596){assert.ok(r.guide&&r.guide.steps.length>=3);assert.ok(r.ingredients.every(([id,g])=>DATA.foods[id]&&g>0));assert.ok(r.min<=(r.id<=1000?70:120));assert.ok(r.storage.reviewed===false||!r.ingredients.some(([id])=>[169756,170886,172217,171955,173717,173725,175167,175179].includes(id)));}
 }
});

test('verified recipe illustrations are uniquely registered, present and matched to the catalog',()=>{
 const {createHash}=require('node:crypto'),path=require('node:path');
 const entries=require('./recipe-images.json').recipes,files=new Set(),digests=new Set();
 for(const entry of entries){
  const r=DATA.recipes.find(r=>r.id===entry.id);
  assert.equal(entry.name,r.n);assert.deepEqual(entry.ingredients,Array.from(r.ingredients,([id,g])=>({name:DATA.foods[id].n,grams:g})),r.n);
  if(entry.image===null)continue;
  assert.equal(entry.image,'images/recipe-'+entry.id+'.webp');assert.ok(!files.has(entry.image));
  files.add(entry.image);const bytes=fs.readFileSync(path.join(__dirname,entry.image));
  assert.equal(bytes.subarray(0,4).toString(),'RIFF');assert.equal(bytes.subarray(8,12).toString(),'WEBP');
  const hash=createHash('sha256').update(bytes).digest('hex');assert.ok(!digests.has(hash),'Duplicated illustration');digests.add(hash);
 }
 assert.ok(files.size>=2);
 assert.deepEqual(fs.readdirSync(path.join(__dirname,'images')).filter(x=>x.endsWith('.webp')).map(x=>'images/'+x).sort(),[...files].sort());
});

test('USDA Foundation Foods ingredient expansion contains 20 source-linked complete nutrient records',()=>{
 const ids=[321611,323604,323697,324653,325287,326196,326698,330415,332282,332397,332791,333008,746763,746777,746783,789890,790214,1104812,1104867,1104705];
 assert.equal(Object.keys(DATA.foods).length,252);
 for(const id of ids){const f=DATA.foods[id];assert.ok(f,'missing '+id);assert.ok(f.sourceUrl&&f.sourceUrl.includes(String(id)),'missing USDA source '+id);for(const key of ['k','p','f','c'])assert.ok(Number.isFinite(f[key])&&f[key]>=0,id+' '+key);assert.notEqual(SC.shoppingInfo(id).category,'uncategorized',id);}
});

test('all 252 active food records have verifiable provenance and shopping category',()=>{
 for(const [id,f] of Object.entries(DATA.foods)){
  assert.equal(f.basis,'per_100g');assert.ok(f.sourceDescription);
  if(f.sourceType){assert.ok(['manufacturer_label','product_label'].includes(f.sourceType));assert.ok(!('fdc_id' in f));assert.match(f.sourceUrl,/^https:\/\//);}
  else{assert.equal(f.fdc_id,Number(id));assert.match(f.source,/USDA FoodData Central/);assert.equal(f.sourceUrl,'https://fdc.nal.usda.gov/food-details/'+id+'/nutrients');}
  for(const key of ['k','p','f','c'])assert.ok(Number.isFinite(f[key])&&f[key]>=0,id+' '+key);
  assert.notEqual(SC.shoppingInfo(id).category,'uncategorized',id);
 }
});

test('358 new recipes have unique ingredient sets, curated guides and category filters',()=>{
 const added=DATA.recipes.filter(r=>r.id>642&&r.id<=1000),signatures=new Set();
 assert.equal(added.length,358);
 for(const r of added){
  const signature=r.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',');
  assert.ok(!signatures.has(signature),r.n);signatures.add(signature);
  assert.ok(html.includes('value="category:'+r.category+'"'),r.category);
  assert.equal(r.storage.reviewed,false);
 }
});

// Similar compositions are acceptable only if they have visibly different preparation.
test('buckwheat bowls with chickpeas use a separate preparation technique and realistic time',()=>{
 const R=require('./recipe-instructions');const bowls=DATA.recipes.filter(r=>r.n.startsWith('Гречневая тарелка'));
 assert.equal(bowls.length,9);
 for(const r of bowls){
  assert.match(r.n,/хрустящим нутом/);assert.equal(r.min,105);
  const steps=R.instructions(r).steps;assert.ok(steps.some(s=>s.title==='Подрумяньте нут'&&/8–12 минут/.test(s.text)));
  assert.match(steps.at(-1).text,/хрустящая корочка/);
 }
 const names=new Set(DATA.recipes.map(r=>r.n.trim().toLowerCase()));assert.equal(names.size,DATA.recipes.length);
 const fullSets=new Set(DATA.recipes.map(r=>JSON.stringify([...r.ingredients].sort((a,b)=>a[0]-b[0]))));assert.equal(fullSets.size,DATA.recipes.length);
});

test('all recipes list each ingredient only once and pearl barley timing accounts for regular groats',()=>{
 const R=require('./recipe-instructions');
 for(const r of DATA.recipes)assert.equal(new Set(r.ingredients.map(([id])=>id)).size,r.ingredients.length,r.n);
 const banana=DATA.recipes.find(r=>r.id===510);assert.equal(banana.n,'Банан с лимонным соком');assert.equal(banana.ingredients[0][1],200);assert.doesNotMatch(R.instructions(banana).steps.map(s=>s.text).join(' '),/ягод/);
 const barley=DATA.recipes.filter(r=>r.ingredients.some(([id])=>id===170284)&&r.id!==592&&r.id!==1045);assert.equal(barley.length,49);
 for(const r of barley){assert.equal(r.min,70);assert.ok(R.instructions(r).steps.some(s=>/40–60 минут/.test(s.text)),r.n);}
 const milkBarley=DATA.recipes.find(r=>r.id===1045);assert.equal(milkBarley.min,65);assert.match(R.instructions(milkBarley).steps[0].text,/40–50 минут/);assert.match(R.instructions(milkBarley).steps[1].text,/ещё 10 минут/);
});

test('all recipes specify quantities for the selected portion and measured cooking water',()=>{
 const R=require('./recipe-instructions');
 for(const recipe of DATA.recipes)for(const scale of [.4,1,2.4]){
  const guide=R.instructions(recipe,scale),first=guide.steps[0].text,text=guide.steps.map(s=>s.text).join(' ');
  assert.match(first,/Перед началом отмерьте продукты на выбранную порцию:/,recipe.n);
  const measured=first.split('. ')[0];
  for(const [,g] of recipe.ingredients)assert.ok(measured.includes(Math.round(g*scale*10)/10+' г'),recipe.n+' at '+scale);
  assert.doesNotMatch(text,/необходимое количество|нужное количество|(?:немного|несколько) (?:горячей )?воды|до желаемой густоты|небольшим количеством воды|undefined|NaN/i,recipe.n);
 }
 const rice=DATA.recipes.find(r=>r.id===15);
 assert.match(R.instructions(rice,1).steps[1].text,/65 г сухого риса.*160 мл воды/);
 assert.match(R.instructions(rice,2).steps[1].text,/130 г сухого риса.*310 мл воды/);
});

test('breakfast catalog expands with 67 photographed egg-free dishes without removing original roles',()=>{
 const breakfasts=eligible('breakfast'),newChoices=breakfasts.filter(r=>r.type!=='breakfast');
 assert.equal(breakfasts.length,260);assert.equal(newChoices.length,67);
 assert.equal(breakfasts.filter(r=>r.ingredients.some(([id])=>id===171287)).length,51);
 for(const r of newChoices){assert.ok(r.mealTypes.includes(r.type));assert.ok(!r.ingredients.some(([id])=>id===171287));assert.ok(r.min<=30);assert.ok(eligible(r.type).includes(r));}
 assert.ok(breakfasts.some(r=>r.id===679));assert.ok(breakfasts.some(r=>r.id===977));
 assert.ok(!eligible('breakfast',[171287]).some(r=>r.ingredients.some(([id])=>id===171287)));
});
test('breakfast rotation limits eggs and repeats, respects exclusions, and stays within the assigned energy',()=>{
 for(const energy of [1800,2200,2600])for(const meals of [3,4,5,6]){
  const days=plan(energy,meals,[],[],0,6,2,[],'mixed','second',30);
  const families=days.map(row=>breakfastFamily(row[0].recipe));
  assert.ok(families.filter(f=>f==='egg').length<=2,families.join(','));
  assert.ok(families.every((f,i)=>f!=='egg'||families[i-1]!=='egg'));
  assert.ok(new Set(families).size>=3,families.join(','));
  for(const row of days)near(sumMeals(row).k+row.reduce((a,m)=>a+(m.free?m.k:0),0),energy);
 }
 const eggFree=plan(2000,3,[171287],[],0,6,2,[],'mixed','second',30);
 assert.ok(eggFree.every(row=>!row[0].recipe.ingredients.some(([id])=>id===171287)));
});
test('account validation accepts newly eligible breakfasts without accepting recipes in unrelated slots',()=>{
 const {validWorkspace}=require('../../../backend/account/auth/core');
 const {validState}=require('../../../backend/smart-cooking/core');
 const days=plan(2200,3,[],[],0,6,2,[],'mixed','second',30);
 assert.ok(days.some(row=>row[0].recipe?.mealTypes?.includes('breakfast')));
 const p={k:2200,m:3,blocked:[],pref:'',freeDay:'6',freeSlot:'2',days:JSON.parse(JSON.stringify(days.map(row=>row.map(m=>m.free?{free:true,k:m.k}:{id:m.recipe.id,scale:m.scale}))))};
 const w={profile:null,startDate:'2026-12-05',diary:{version:2,plans:{0:p},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[]}};
 assert.ok(validWorkspace(w,validState));
 const invalid=structuredClone(w),row=invalid.diary.plans[0].days[0];[row[0],row[1]]=[row[1],row[0]];
 assert.equal(validWorkspace(invalid,validState),false);
});

test('weekly ingredient preferences mix selected groups without enforcing them as exclusions',()=>{
 const groups=new Map(WEEK_PREF_GROUPS),fish=groups.get('Рыба'),beef=groups.get('Говядина'),prefs=[...fish,...beef],selected=new Set(prefs);
 for(const energy of [1800,2200,2600])for(const meals of [3,5])for(const cooking of ['1','3']){
  const days=plan(energy,meals,[],prefs,0,6,2,[],'mixed','second',30,'normal',{},cooking);
  const hits=days.flatMap(row=>row.slice(1,3)).filter(m=>!m.free).map(m=>preferenceKeys(m.recipe,selected));
  assert.ok(hits.filter(keys=>keys.includes('Рыба')).length>=2,JSON.stringify(hits));
  assert.ok(hits.filter(keys=>keys.includes('Говядина')).length>=2,JSON.stringify(hits));
  assert.ok(hits.filter(keys=>keys.length).length>=8,JSON.stringify(hits));
  for(const row of days)near(sumMeals(row).k+row.reduce((a,m)=>a+(m.free?m.k:0),0),energy);
 }
 const excluded=plan(2200,3,fish,prefs,0,6,2,[],'mixed','second',30);
 assert.ok(excluded.flat().filter(m=>!m.free).every(m=>!m.recipe.ingredients.some(([id])=>fish.includes(id))));
 assert.ok(excluded.flat().filter(m=>!m.free).some(m=>m.recipe.ingredients.some(([id])=>beef.includes(id))));
 const fallback=plan(2200,3,fish,fish,0,6,2,[],'mixed','second',30);
 assert.ok(fallback.flat().filter(m=>!m.free).every(m=>!m.recipe.ingredients.some(([id])=>fish.includes(id))));
 assert.deepEqual(Array.from(preferenceIds('175167,171767,175167,unknown,999999')), [171767,175167]);
});

test('two individual ingredients from the same group remain separate preferences',()=>{
 const individual=new Set([175167,171955]),salmon=DATA.recipes.find(r=>r.ingredients.some(([id])=>id===175167)&&!r.ingredients.some(([id])=>id===171955)),cod=DATA.recipes.find(r=>r.ingredients.some(([id])=>id===171955)&&!r.ingredients.some(([id])=>id===175167));
 assert.deepEqual(Array.from(preferenceKeys(salmon,individual)),['175167']);assert.deepEqual(Array.from(preferenceKeys(cod,individual)),['171955']);
 const days=plan(2200,3,[],[...individual],0,6,2,[],'mixed','second',30);
 const used=days.flatMap(row=>row.filter(m=>!m.free)).flatMap(m=>preferenceKeys(m.recipe,individual));
 assert.ok(used.includes('175167')&&used.includes('171955'));
});

test('expanded preference choices and manual Russian input map to real catalog ingredients',()=>{
 assert.ok(WEEK_PREF_GROUPS.length>=25);assert.ok(WEEK_PREF_EXTRA.length>=50);
 for(const [,ids] of [...WEEK_PREF_GROUPS,...WEEK_PREF_EXTRA])assert.ok(ids.length&&ids.every(id=>DATA.foods[id]));
 for(const [text,expected] of [['Сёмга',[175167]],['гречка',[170685]],['брокколи',[170379,747447]],['куриное филе',[171077,331960]],['картошка',[170026]],['йогурт',[170886,330137,330415,171284]]])assert.deepEqual(Array.from(resolveManualPreference(text).ids),expected);
 assert.deepEqual(Array.from(parseManualPreferences('рыбу и говядину, гречку')),['рыбу','говядину','гречку']);
 assert.deepEqual(Array.from(parseManualPreferences('творог и йогурт')),['творог и йогурт']);
 assert.deepEqual(Array.from(resolveManualPreference('рыбу').ids),Array.from(new Map(WEEK_PREF_GROUPS).get('Рыба')));
 const unknown=resolveManualPreference('несуществующий продукт xyz');assert.equal(unknown.ids.length,0);assert.equal(unknown.suggestions.length,0);
 const ambiguous=resolveManualPreference('салат');assert.equal(ambiguous.ids.length,0);assert.ok(ambiguous.suggestions.length>1);
 const manual=['сёмга','гречка','брокколи'].flatMap(text=>resolveManualPreference(text).ids);
 const days=plan(2200,3,[],manual,0,6,2,[],'mixed','second',30);
 const used=days.flatMap(row=>row.filter(m=>!m.free)).flatMap(m=>m.recipe.ingredients.map(([id])=>id));
 assert.ok(used.includes(175167));assert.ok(used.includes(170685));assert.ok(used.some(id=>[170379,747447].includes(id)));
});

test('weekly variety: preferred fish soups never force seven identical fresh lunches',()=>{
 const groups=new Map(WEEK_PREF_GROUPS),prefs=[...groups.get('Рыба'),...groups.get('Говядина')];
 for(const energy of [1800,2200,2600])for(const meals of [3,4,5,6]){
  const days=plan(energy,meals,[],prefs,0,6,2,[],'soup','second',30,'normal',{},'1'),lunches=days.map(row=>row[1].recipe.id);
  assert.ok(lunches.every((id,i)=>i===0||lunches[i-1]!==id));assert.ok(new Set(lunches).size>=4);
  const hits=days.flatMap(row=>row.filter(m=>!m.free)).map(m=>m.recipe.id);
  assert.ok(Math.max(...[...new Set(hits)].map(id=>hits.filter(x=>x===id).length))<=2);
  assert.ok(days.every(row=>row[1].recipe.course==='soup'));
  for(const row of days)near(sumMeals(row).k+row.reduce((a,m)=>a+(m.free?m.k:0),0),energy);
 }
 const fishWeek=plan(2000,3,[],groups.get('Рыба'),0,6,2,[],'soup','second',999,'normal',{},'1');
 assert.equal(new Set(fishWeek.map(row=>row[1].recipe.id)).size,7);
 const alone=[{recipe:{id:99}}];assert.equal(diverseRecipePool(alone,new Map([[99,4]]),99),alone);
 const batch=plan(2200,4,[],prefs,0,6,2,[],'mixed','second',30,'normal',{},'3');
 assert.ok(cookingGroups(batch,'3').some(g=>g.count>1));
});
test('preference availability counts unique real recipes and respects time and exclusions',()=>{
 const groups=new Map(WEEK_PREF_GROUPS),fish=groups.get('Рыба'),unused=groups.get('Утка');
 assert.equal(preferenceRecipeCount(unused),0);assert.equal(preferenceRecipeCount([174223,174216]),0);
 assert.ok(preferenceRecipeCount(fish)>0);assert.ok(preferenceRecipeCount([170685])>0);assert.equal(preferenceRecipeCount(["170685"]),preferenceRecipeCount([170685]));
 assert.equal(preferenceRecipeCount(fish,fish,30),0);
 const expected=DATA.recipes.filter(r=>r.min<=30&&r.ingredients.some(([id])=>fish.includes(id))).length;
 assert.equal(preferenceRecipeCount(fish,[],30),expected);assert.equal(preferenceRecipeCount([...fish,...fish],[],30),expected);
});

test('120 menu scenarios preserve calories, exclusions, preparation time and cooking groups',()=>{
 const exclusions=[[],[171287,323604,323697,172191],[175167,171955,173725,173717]];
 for(const k of [1800,2200]) for(const meals of [3,4,5,6]) {
  for(const [index,blocked] of exclusions.entries()) for(let week=0;week<5;week++){
   const cooking=['1','2','3','mixed'][(week+index)%4];
   const cap=[30,45,999][(week+index)%3];
   const days=plan(k,meals,blocked,[171077],week,6,2,[],'mixed','second',cap,'normal',{},cooking);
   assert.equal(days.length,week===4?2:7);
   for(const [day,entries] of days.entries()){
    assert.equal(entries.length,meals);
    assert.equal(entries.filter(meal=>meal.free).length,Number(week!==4&&day===6));
    near(sumMeals(entries).k+entries.reduce((total,meal)=>total+(meal.free?meal.k:0),0),k);
    for(const [slot,meal] of entries.entries()){
     if(meal.free)continue;
     assert.ok(meal.recipe.min<=cap);
     assert.ok(meal.recipe.ingredients.every(([id])=>!blocked.includes(Number(id))));
     const course=courseFor(slot,'mixed',week*7+day,'second',cooking);
     if(course)assert.equal(meal.recipe.course,course);
    }
   }
   for(const group of cookingGroups(days,cooking)){
    assert.ok(group.count<=batchLimit(group.recipe));
    if(cooking==='1')assert.equal(group.count,1);
   }
  }
 }
});

test('household portions scale demand and use without multiplying pantry or purchases',()=>{
 const state=SC.normalizeState({plans:{0:{people:3}}});
 state.pantry[SC.foodKey(0,1)]=100;
 SC.registerPurchase(state,0,1,200);
 const initial=SC.balance(state,0,days,groups)[1];
 assert.equal(initial.planned,900);
 assert.equal(initial.remaining,300);
 assert.equal(initial.toBuy,600);
 SC.setPrepared(state,0,g,days,true);
 assert.equal(SC.balance(state,0,days,groups)[1].used,900);
 assert.equal(SC.householdSize({}),1);
});

test('global restrictions migrate conservatively, persist explicit clears and protect new records',()=>{
 const s=SC.normalizeState({plans:{0:{blocked:[1,2]},1:{blocked:[2,3]}}});
 assert.deepEqual(s.restrictions,[1,2,3]);
 assert.deepEqual(SC.normalizeState({...s,restrictions:[]}).restrictions,[]);
 const m={recipe:{id:99,ingredients:[[2,100]]},scale:1};
 const days=[[m]],g={start:0,end:0,slot:0,recipe:m.recipe,scale:1,count:1,totalScale:1};
 assert.throws(()=>SC.setConsumed(s,0,0,0,m,true,[g],days),/исключённый/);
 assert.throws(()=>SC.setPrepared(s,0,g,days,true),/исключённый/);
 s.checks[SC.mealKey(0,0,0,m)]=true;
 SC.setConsumed(s,0,0,0,m,false,[g],days);
 assert.equal(s.checks[SC.mealKey(0,0,0,m)],undefined);
 s.restrictions=[];SC.setConsumed(s,0,0,0,m,true,[g],days);
 assert.equal(s.checks[SC.mealKey(0,0,0,m)],true);
});

test('shopping preserves historical use while excluding future demand for restricted meals',()=>{
 const s=SC.normalizeState({restrictions:[1]});
 const a={recipe:{id:99,ingredients:[[1,50],[2,100]]},scale:1};
 const b={recipe:{id:100,ingredients:[[2,50],[3,80]]},scale:1};
 const days=[[a,b],[a,b]];
 const gs=[{start:0,end:1,slot:0,recipe:a.recipe,scale:1,count:2,totalScale:2},{start:0,end:1,slot:1,recipe:b.recipe,scale:1,count:2,totalScale:2}];
 s.checks[SC.mealKey(0,0,0,a)]=true;
 let rows=SC.balance(s,0,days,gs);
 assert.equal(rows[1].planned,50);assert.equal(rows[1].used,50);assert.equal(rows[1].toBuy,0);
 assert.equal(rows[2].planned,200);assert.equal(rows[2].used,100);assert.equal(rows[2].toBuy,100);
 assert.equal(rows[3].toBuy,160);
 s.prepared[SC.groupKey(0,gs[0])]={at:'2026-12-01',discarded:0};
 rows=SC.balance(s,0,days,gs);assert.equal(rows[1].used,100);assert.equal(rows[1].planned,100);assert.equal(rows[1].toBuy,0);assert.equal(rows[2].toBuy,100);
});

test('future regeneration preserves elapsed days, checked rows, pinned days and prepared group boundaries',()=>{
 const s=SC.normalizeState({plans:{0:{pins:['4/0']}}}),mk=(id,scale=1)=>({recipe:{id,ingredients:[[1,100]]},scale});
 const old=Array.from({length:7},(_,i)=>[mk(i===2||i===3?20:i+1)]);
 const proposed=Array.from({length:7},(_,i)=>[mk(100+i)]);
 const groups=rows=>{const out=[];for(let i=0;i<rows.length;i++){const m=rows[i][0],g=out.at(-1);if(g&&g.recipe.id===m.recipe.id&&g.count<3){g.end=i;g.count++;g.totalScale++;}else out.push({start:i,end:i,slot:0,recipe:m.recipe,scale:1,count:1,totalScale:1});}return out;};
 const prepared=groups(old).find(g=>g.recipe.id===20),key=SC.groupKey(0,prepared);s.prepared[key]={at:'2026-12-01',discarded:0};s.checks[SC.mealKey(0,5,0,old[5][0])]=true;
 const result=SC.mergeFutureDays(s,0,old,proposed,groups(old),groups,2);
 assert.deepEqual([...result.locked].sort(),[0,1,2,3,4,5]);assert.deepEqual(result.days.slice(0,6),old.slice(0,6));assert.deepEqual(result.days[6],proposed[6]);assert.ok(groups(result.days).some(g=>SC.groupKey(0,g)===key));
});
test('future regeneration avoids extending a previously prepared group',()=>{
 const s=SC.normalizeState({}),r=id=>({recipe:{id,ingredients:[[1,100]]},scale:1});
 const old=[[r(1)],[r(1)],[r(2)],[r(3)]],proposed=[[r(4)],[r(4)],[r(1)],[r(5)]];
 const groups=rows=>{const out=[];for(let i=0;i<rows.length;i++){const m=rows[i][0],g=out.at(-1);if(g&&g.recipe.id===m.recipe.id&&g.count<3){g.end=i;g.count++;g.totalScale++;}else out.push({start:i,end:i,slot:0,recipe:m.recipe,scale:1,count:1,totalScale:1});}return out;};
 const key=SC.groupKey(0,groups(old)[0]);s.prepared[key]={at:'2026-12-01',discarded:0};
 const merged=SC.mergeFutureDays(s,0,old,proposed,groups(old),groups,0);
 assert.deepEqual([...merged.locked],[0,1,2]);assert.equal(merged.days[3][0].recipe.id,5);assert.ok(groups(merged.days).some(g=>SC.groupKey(0,g)===key));
});

test('shopping ignores expired batches, keeps active batch requirements and preserves historical usage',()=>{
 const s=SC.normalizeState({plans:{0:{people:2}}});
 const a={recipe:{id:99,ingredients:[[1,100]]},scale:1},b={recipe:{id:100,ingredients:[[2,50]]},scale:1};
 const days=[[a,b],[a,b],[a,b]];
 const gs=[{start:0,end:2,slot:0,recipe:a.recipe,scale:1,count:3,totalScale:3},...days.map((_,i)=>({start:i,end:i,slot:1,recipe:b.recipe,scale:1,count:1,totalScale:1}))];
 SC.registerPurchase(s,0,1,300);s.pantry[SC.foodKey(0,2)]=40;
 SC.setConsumed(s,0,0,0,a,true,gs,days);
 let rows=SC.balance(s,0,days,gs,{fromDay:2});
 assert.equal(rows[1].used,200);assert.equal(rows[1].planned,600);assert.equal(rows[1].remaining,100);assert.equal(rows[1].toBuy,300); // Still-active batch, exact unconsumed portions
 assert.equal(rows[2].planned,100);assert.equal(rows[2].toBuy,60); // Past standalone batches excluded
 SC.setPrepared(s,0,gs[0],days,true);rows=SC.balance(s,0,days,gs,{fromDay:2});
 assert.equal(rows[1].used,600);assert.equal(rows[1].planned,600);assert.equal(rows[1].shortage,300);assert.equal(rows[1].toBuy,0);
 rows=SC.balance(s,0,days,gs,{fromDay:7});assert.equal(rows[1].used,600);assert.equal(rows[2].toBuy,0);
 assert.equal(SC.balance(s,0,days,gs,{fromDay:0})[2].toBuy,260);
});

test('replacement and undo protection covers pins, elapsed groups, consumption and preparation',()=>{
 const s=SC.normalizeState({plans:{0:{pins:[]}}});const m={recipe:{id:99,ingredients:[[1,100]]},scale:1},days=[[m],[m]],g={start:0,end:1,slot:0,recipe:m.recipe,scale:1,count:2,totalScale:2};
 assert.equal(SC.replacementLock(s,0,g,days,1),'');
 assert.equal(SC.replacementLock(s,0,g,days,2),'past');
 s.plans[0].pins=['1/0'];assert.equal(SC.replacementLock(s,0,g,days,1),'pinned');s.plans[0].pins=[];
 s.checks[SC.mealKey(0,1,0,m)]=true;assert.equal(SC.replacementLock(s,0,g,days,1),'marked');delete s.checks[SC.mealKey(0,1,0,m)];
 SC.setPrepared(s,0,g,days,true);assert.equal(SC.replacementLock(s,0,g,days,1),'marked');
 assert.equal(SC.replacementLock(s,1,g,days,1),'missing');
});

test('cooking task separates actionable, consumed, exhausted, historical and storage-check states',()=>{
 const s=SC.normalizeState({plans:{0:{people:3}}});const m={recipe:{id:99,ingredients:[[1,100]]},scale:1},days=[[m],[m],[m]],g={start:0,end:2,slot:0,recipe:m.recipe,scale:1,count:3,totalScale:3};const now=Date.parse('2026-12-06T12:00:00Z');
 const task=(day=1,time=now)=>SC.cookingTask(s,0,g,days,day,time);
 assert.equal(task().status,'pending');assert.equal(task().pending,3);assert.equal(task(4).status,'past');
 SC.setConsumed(s,0,0,0,m,true,[g],days);assert.equal(task(2).pending,2);assert.equal(SC.balance(s,0,days,[g],{fromDay:1})[1].planned-SC.balance(s,0,days,[g],{fromDay:1})[1].used,600);
 SC.setPrepared(s,0,g,days,true,new Date(now).toISOString());assert.equal(task(2).status,'ready');assert.equal(task(2).remaining,2);assert.equal(task(2,now+48*3600000).status,'storage');assert.equal(task(2,now-1).status,'storage');
 s.restrictions=[1];assert.equal(task(2).status,'excluded');assert.equal(task(2).remaining,2);s.restrictions=[];
 SC.discard(s,0,g,days,1);SC.discard(s,0,g,days,1);assert.equal(task(2).status,'done');assert.equal(task(2).remaining,0);
 const key=SC.groupKey(0,g);s.prepared[key]={discarded:0};assert.equal(task(2).status,'storage');delete s.prepared[key];s.restrictions=[1];assert.equal(task(2).status,'excluded');s.restrictions=[];
 SC.setConsumed(s,0,1,0,m,true,[g],days);SC.setConsumed(s,0,2,0,m,true,[g],days);assert.equal(task(3).status,'done');assert.equal(task(3).pending,0);
});

// Similar sides and minor additions are alternatives, not distinct cooking experiences.
test('culinary variety groups garnish variants and distinguishes actual preparation',()=>{
 const byId=id=>DATA.recipes.find(r=>r.id===id);
 const profile=id=>culinaryProfile(byId(id));
 assert.equal(profile(37).family,profile(39).family);
 const chicken=DATA.recipes.find(r=>r.n==='Курица с рисом и брокколи');
 assert.equal(profile(37).family,culinaryProfile(chicken).family);
 const cutlets=DATA.recipes.find(r=>/куриные котлеты/i.test(r.n));
 assert.ok(cutlets);assert.notEqual(profile(37).form,culinaryProfile(cutlets).form);
 const days=plan(2000,4,[],[],0,6,2,[],'mixed','second',30,'normal',{},'1');
 const main=cookingGroups(days,'1').filter(g=>g.slot===1||g.slot===2);
 assert.ok(new Set(main.map(g=>culinaryProfile(g.recipe).form)).size>=7);
 for(const g of main){
  const {ranked}=replacementChoices(days,g,{blocked:[],maxCook:30},{});
  const families=ranked.map(item=>culinaryProfile(item.x.recipe).family);
  assert.equal(new Set(families).size,families.length);
  assert.ok(!families.includes(culinaryProfile(g.recipe).family));
 }
});

test('eight independent culinary dishes have complete scaled guides, categories and distinct forms',()=>{
 const R=require('./recipe-instructions'),manifest=require('./recipe-images.json').recipes;const fresh=DATA.recipes.filter(r=>r.id>1000&&r.id<=1014);assert.equal(DATA.recipes.length,1098);assert.deepEqual(Array.from(fresh,r=>r.id),[1001,1008,1010,1014,1002,1004,1005,1009]);
 assert.equal(new Set(fresh.map(r=>culinaryProfile(r).form)).size,8);
 for(const r of fresh){assert.equal(culinaryProfile(r).form,r.culinaryForm);assert.equal(r.storage.reviewed,false);assert.ok(html.includes('value="category:'+r.category+'"'));assert.ok(manifest.some(m=>m.id===r.id&&m.image==='images/recipe-'+r.id+'.webp'));assert.ok(r.ingredients.every(([id,g])=>DATA.foods[id]&&g>0));}
 const byId=id=>fresh.find(r=>r.id===id);
 assert.match(R.instructions(byId(1001),2).steps[2].text,/1600 мл воды/);assert.match(R.instructions(byId(1008),2).steps[0].text,/1000 мл воды/);assert.match(R.instructions(byId(1014),2).steps[2].text,/20 мл воды/);
 assert.ok(!eligible('breakfast',[171287]).some(r=>r.id===1001));
 assert.ok(!eligible('main',[171955]).some(r=>r.id===1008));
});

// Ten independent home-cooking cards, new product provenance, explicit measured water and matching photo.
test('ten accessible-ingredient dishes integrate with filters, scaling, photos and persistence',()=>{
 const R=require('./recipe-instructions'),manifest=require('./recipe-images.json').recipes;const fresh=DATA.recipes.filter(r=>r.id>=1015&&r.id<=1024);
 assert.deepEqual(Array.from(fresh,r=>r.id),[1015,1016,1017,1018,1019,1020,1021,1022,1023,1024]);
 assert.equal(new Set(fresh.map(r=>culinaryProfile(r).form)).size,10);
 for(const r of fresh){assert.equal(r.storage.reviewed,false);assert.ok(html.includes('value="category:'+r.category+'"'));assert.ok(manifest.some(m=>m.id===r.id&&m.image==='images/recipe-'+r.id+'.webp'));assert.equal(SC.normalizeState({favorites:[r.id]}).favorites[0],r.id);assert.equal(DATA.recipes.filter(other=>other.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')===r.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')).length,1);}
 const milk=DATA.foods[9000002],curd=DATA.foods[9000001];assert.equal(milk.k,53);assert.equal(curd.k,121);assert.equal(milk.f,2.5);assert.equal(curd.f,5);
 assert.ok(WEEK_PREF_GROUPS.some(([n,ids])=>n==='Молоко и сливки'&&ids.includes(9000002)));assert.ok(WEEK_PREF_GROUPS.some(([n,ids])=>n==='Творог и йогурт'&&ids.includes(9000001)));
 assert.ok(!eligible('breakfast',[9000001,9000002]).some(r=>r.id===1015||r.id===1016));
 assert.match(R.instructions(fresh[2],2).steps[0].text,/940 мл воды/);assert.match(R.instructions(fresh[5],2).steps[2].text,/1000 мл воды/);
});

// The next batch extends the same reviewed ingredient catalog without adding variants.
test('second ten home dishes have independent forms, measured guides and matching illustrations',()=>{
 const R=require('./recipe-instructions'),manifest=require('./recipe-images.json').recipes;const fresh=DATA.recipes.filter(r=>r.id>=1025&&r.id<=1034);
 assert.deepEqual(Array.from(fresh,r=>r.id),[1025,1026,1027,1028,1029,1030,1031,1032,1033,1034]);assert.equal(new Set(fresh.map(r=>culinaryProfile(r).form)).size,10);
 for(const r of fresh){assert.equal(r.storage.reviewed,false);assert.ok(html.includes('value="category:'+r.category+'"'));assert.ok(manifest.some(m=>m.id===r.id&&m.image==='images/recipe-'+r.id+'.webp'));assert.equal(SC.normalizeState({favorites:[r.id]}).favorites[0],r.id);assert.equal(DATA.recipes.filter(other=>other.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')===r.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')).length,1);}
 assert.match(R.instructions(fresh[2],3).steps[1].text,/1500 мл холодной воды/);assert.match(R.instructions(fresh[3],3).steps[0].text,/750 мл холодной воды/);assert.match(R.instructions(fresh[3]).steps[1].text,/бурного кипения и варите 30 минут/);
 assert.equal(fresh[0].defaultServings,2);assert.equal(fresh[2].defaultServings,3);assert.equal(fresh[8].defaultServings,1);
});

test('third ten everyday dishes have distinct forms, scaled guides, categories and matching photos',()=>{
 const R=require('./recipe-instructions'),manifest=require('./recipe-images.json').recipes;const fresh=DATA.recipes.filter(r=>r.id>=1035&&r.id<=1044);
 assert.deepEqual(Array.from(fresh,r=>r.id),[1035,1036,1037,1038,1039,1040,1041,1042,1043,1044]);assert.equal(new Set(fresh.map(r=>culinaryProfile(r).form)).size,10);
 for(const r of fresh){assert.equal(r.storage.reviewed,false);assert.ok(html.includes('value="category:'+r.category+'"'));assert.ok(manifest.some(m=>m.id===r.id&&m.image==='images/recipe-'+r.id+'.webp'));assert.equal(SC.normalizeState({favorites:[r.id]}).favorites[0],r.id);assert.equal(DATA.recipes.filter(other=>other.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')===r.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')).length,1);}
 assert.equal(fresh.filter(r=>r.type==='breakfast'&&!r.ingredients.some(([id])=>id===171287)).length,3);
 assert.match(R.instructions(fresh[3],3).steps[1].text,/1050 мл воды/);assert.match(R.instructions(fresh[5],2).steps[2].text,/280 мл горячей воды/);assert.match(R.instructions(fresh[6],2).steps[0].text,/60 мл воды/);
 assert.equal(fresh[8].defaultServings,3);assert.equal(fresh[9].guide.family,'cold');
});

test('fourth ten everyday dishes have distinct forms, scaled guides, categories and matching photos',()=>{
 const R=require('./recipe-instructions'),manifest=require('./recipe-images.json').recipes;const fresh=DATA.recipes.filter(r=>r.id>=1045&&r.id<=1054);
 assert.deepEqual(Array.from(fresh,r=>r.id),[1045,1046,1047,1048,1049,1050,1051,1052,1053,1054]);assert.equal(new Set(fresh.map(r=>culinaryProfile(r).form)).size,10);
 for(const r of fresh){assert.equal(r.storage.reviewed,false);assert.ok(html.includes('value="category:'+r.category+'"'));assert.ok(manifest.some(m=>m.id===r.id&&m.image==='images/recipe-'+r.id+'.webp'));assert.equal(SC.normalizeState({favorites:[r.id]}).favorites[0],r.id);assert.equal(DATA.recipes.filter(other=>other.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')===r.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')).length,1);}
 assert.equal(fresh.filter(r=>r.type==='breakfast'&&!r.ingredients.some(([id])=>id===171287)).length,2);
 assert.match(R.instructions(fresh[0],2).steps[0].text,/420 мл воды/);assert.match(R.instructions(fresh[3],3).steps[0].text,/1500 мл холодной воды/);assert.match(R.instructions(fresh[4],3).steps[1].text,/1200 мл воды/);
 assert.equal(fresh[9].defaultServings,3);assert.equal(fresh[7].defaultServings,2);
});

test('50-card library checkpoint: unique dishes, accurate per-portion nutrition, scaled steps and original photos',()=>{
 const R=require('./recipe-instructions'),manifest=require('./recipe-images.json').recipes,crypto=require('node:crypto');
 const fresh=DATA.recipes.filter(r=>r.id>=1055&&r.id<=1104),forms=new Set(),photos=new Set();assert.equal(fresh.length,50);assert.equal(manifest.length,DATA.recipes.length);
 for(const r of fresh){
  assert.ok(!forms.has(culinaryProfile(r).form),r.n);forms.add(culinaryProfile(r).form);
  assert.equal(DATA.recipes.filter(other=>other.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')===r.ingredients.map(([id])=>id).sort((a,b)=>a-b).join(',')).length,1,r.n);
  assert.ok(html.includes('value="category:'+r.category+'"'),r.n);assert.equal(SC.normalizeState({favorites:[r.id]}).favorites[0],r.id);assert.equal(r.storage.reviewed,false);
  assert.ok(Number.isInteger(r.defaultServings)&&r.defaultServings>=1&&r.defaultServings<=3,r.n);
  const m=manifest.find(m=>m.id===r.id);assert.equal(m.name,r.n);assert.equal(m.image,'images/recipe-'+r.id+'.webp');assert.equal(m.ingredients.length,r.ingredients.length);
  r.ingredients.forEach(([id,g],i)=>{assert.ok(DATA.foods[id]&&g>0,r.n);assert.equal(m.ingredients[i].name,DATA.foods[id].n);assert.equal(m.ingredients[i].grams,g)});
  const b=fs.readFileSync(__dirname+'/'+m.image);assert.equal(b.toString('ascii',8,12),'WEBP');const hash=crypto.createHash('sha256').update(b).digest('hex');assert.ok(!photos.has(hash),r.n);photos.add(hash);
  const k=r.ingredients.reduce((s,[id,g])=>s+DATA.foods[id].k*g/100,0);assert.ok(k>150&&k<850,r.n);assert.ok(R.instructions(r,r.defaultServings).steps.length>=3,r.n);
 }
 assert.equal(fresh.filter(r=>r.type==='breakfast').length,14);assert.equal(fresh.filter(r=>r.course==='soup').length,10);assert.equal(fresh.filter(r=>r.type==='snack').length,10);
 assert.match(R.instructions(fresh.find(r=>r.id===1088),3).steps[0].text,/1050 мл воды/);
});
