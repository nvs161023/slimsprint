'use strict';
// Run after npm install --no-save playwright && npx playwright install chromium
const { chromium }=require('playwright');const {spawn}=require('node:child_process');const assert=require('node:assert/strict');const {imageRevision}=require('./build-workspace-static.cjs');
(async()=>{
 const server=spawn(process.execPath,['scripts/serve.mjs','8089'],{stdio:['ignore','pipe','inherit']});let browser;
 try {
  await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);server.once('exit',()=>reject(Error('server stopped')))});
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const photoVersion='?v='+imageRevision();
  await page.goto('http://127.0.0.1:8089/dev/menu/');const confirmHealth=async()=>{await page.locator('#demoHealthGate').waitFor();assert.equal(await page.locator('#demoHealthContinue').isEnabled(),false);assert.equal(await page.locator('main').isVisible(),false);assert.equal(await page.locator('.ss-nav').isVisible(),false);await page.locator('#demoHealthAck').check();await page.locator('#demoHealthContinue').click();assert.ok(await page.locator('main').isVisible());assert.equal(await page.locator('#healthNotice').isVisible(),false);};await confirmHealth();const tab=name=>page.getByRole('button',{name,exact:true}).first().click();
  await tab('Библиотека рецептов');assert.equal(await page.locator('#libraryTotal').textContent(),'1038');assert.equal(await page.locator('#libraryList .library-card').count(),18);await page.locator('#libraryNext').click();assert.equal(await page.locator('#libraryPage').textContent(),'2 / 58');
  await page.locator('#librarySearch').fill('Сырники с яблоком и изюмом');const syrniki=page.locator('#libraryList .library-card[data-recipe-id="1016"]');await syrniki.locator('.library-photo').waitFor();await syrniki.locator('summary').click();assert.equal(await syrniki.getByLabel('Порций для готовки').inputValue(),'2');assert.match(await syrniki.locator('.library-portion-macros').textContent(),/На одну порцию: 576 ккал/);assert.match(await syrniki.locator('.library-ingredients').textContent(),/Творог натуральный 5% — 400 г/);await syrniki.getByLabel('Порций для готовки').selectOption('1');assert.match(await syrniki.locator('.library-ingredients').textContent(),/Творог натуральный 5% — 200 г/);assert.match(await syrniki.locator('.library-portion-macros').textContent(),/На одну порцию: 576 ккал/);
  await page.locator('#librarySearch').fill('Фриттата с цветной капустой и фетой');const photoCard=page.locator('#libraryList .library-card[data-recipe-id="989"]');
  await photoCard.locator('.library-photo').waitFor();await page.waitForFunction(()=>{const img=document.querySelector('[data-recipe-id="989"] .library-photo');return img?.complete&&img.naturalWidth>0});
  assert.equal(await photoCard.locator('.library-photo').getAttribute('src'),'images/recipe-989.webp'+photoVersion);
  await photoCard.locator('summary').click();await photoCard.locator('.recipe-step:visible').first().waitFor();assert.equal(await photoCard.locator('.recipe-step:visible').count(),3);
  assert.ok(await photoCard.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth));
  await page.locator('#librarySearch').fill('Говядина с гречкой и перцем');await page.locator('[data-recipe-id="230"] .library-photo').waitFor();
  await page.waitForFunction(()=>{const img=document.querySelector('[data-recipe-id="230"] .library-photo');return img?.complete&&img.naturalWidth>0});
  await page.locator('#librarySearch').fill('Чечевичный болоньезе');const newRecipe=page.locator('#libraryList .library-card');assert.equal(await newRecipe.count(),1);assert.equal(await newRecipe.locator('.library-photo').getAttribute('src'),'images/recipe-608.webp'+photoVersion);await newRecipe.locator('summary').click();await newRecipe.locator('.recipe-step:visible').first().waitFor();assert.equal(await newRecipe.locator('.recipe-step:visible').count(),3);
  const ingredients=newRecipe.locator('.library-ingredients li').first();
  const grams=async()=>Number((await ingredients.textContent()).match(/([0-9]+) г$/)[1]);
  const one=await grams();await newRecipe.getByLabel('Порций для готовки').selectOption('3');
  assert.equal(await grams(),one*3);
  await newRecipe.getByRole('button',{name:'В избранное',exact:true}).click();
  await page.locator('#libraryFavorites').check();
  assert.equal(await page.locator('#libraryList .library-card').count(),1);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('slimsprint-dev-diary-v1')).favorites),[608]);
  await page.locator('#libraryFavorites').uncheck();

await page.locator('#libraryTime').selectOption('15');assert.equal(await page.locator('#libraryList .library-card').count(),0);
  await tab('Моё меню');await page.locator('#cooking').selectOption('3');await page.locator('#generate').click();await page.locator('#days section').first().waitFor();
  assert.equal(await page.locator('#days section').count(),1);assert.equal(await page.locator('#menuSettings').evaluate(x=>x.open),false);assert.equal(await page.locator('#menuDayPicker button').count(),7);assert.equal(await page.locator('#k').getAttribute('min'),'1500');
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('slimsprint-dev-diary-v1')));
  // Positive replacement: only the chosen slot changes, and its displayed calories remain constant.
  const breakfast=page.locator('#days section').first().locator('article').first();await breakfast.locator('details > summary').click();assert.ok(await breakfast.locator('.recipe-step:visible').count()>=3);assert.ok(await breakfast.locator('.recipe-guide-note').isVisible());const previous=(await read()).plans[0].days[0][0];
  const calories=await breakfast.locator('.meal-metric strong').first().textContent();await breakfast.getByRole('button',{name:'Заменить блюдо',exact:true}).click();
  const options=breakfast.locator('[data-candidate]');assert.ok(await options.count()>=1);const originalPlan=(await read()).plans[0];await options.first().click();
  assert.ok(await breakfast.locator('.replacement-preview').isVisible());assert.deepEqual((await read()).plans[0],originalPlan);await breakfast.getByRole('button',{name:'Закрыть без изменений'}).click();assert.deepEqual((await read()).plans[0],originalPlan);
  await breakfast.getByRole('button',{name:'Заменить блюдо',exact:true}).click();await options.first().click();await breakfast.locator('[data-confirm-replacement]').click();
  const replacement=(await read()).plans[0].days[0][0];assert.notEqual(replacement.id,previous.id);assert.equal(await breakfast.locator('.meal-metric strong').first().textContent(),calories);await breakfast.getByRole('button',{name:'Закрепить',exact:true}).click();await breakfast.getByRole('button',{name:'Отменить замену'}).click();assert.match(await breakfast.locator('.meal-replace-status').textContent(),/закрепление/);assert.equal((await read()).plans[0].days[0][0].id,replacement.id);await breakfast.getByRole('button',{name:'Открепить'}).click();await breakfast.getByRole('button',{name:'Отменить замену'}).click();assert.deepEqual((await read()).plans[0].days,originalPlan.days);
  await breakfast.getByRole('button',{name:'Заменить блюдо',exact:true}).click();await breakfast.getByRole('button',{name:'Поиск по библиотеке'}).click();assert.ok(await breakfast.locator('[data-alternatives][data-mode="manual"]').isVisible());await breakfast.getByRole('button',{name:'Подбор',exact:true}).click();assert.ok(await breakfast.locator('[data-alternatives][data-mode="recommended"]').isVisible());await breakfast.getByRole('button',{name:'Выбрать вручную'}).click();
  const searchRecipe=breakfast.getByRole('searchbox');const firstOption=breakfast.locator('[data-candidate]').first();assert.ok(await options.count()<=6);const dish=await firstOption.locator('strong').textContent();await searchRecipe.fill('zzzz-no-recipe');assert.equal(await options.count(),0);assert.match(await breakfast.locator('.replacement-empty').textContent(),/Ничего не найдено/);await searchRecipe.fill(dish);await firstOption.click();
  for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Replacement overflow at '+width);const target=await breakfast.locator('[data-confirm-replacement]').boundingBox();assert.ok(target.height>=44)}await page.setViewportSize({width:390,height:844});
  // Persistence failure must not change the original plan; the preview remains available.
  const beforeFailed=(await read()).plans[0];await page.evaluate(()=>{window.originalStorageSet=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='slimsprint-dev-diary-v1')throw Error('quota');return window.originalStorageSet.call(this,key,value)}});await breakfast.locator('[data-confirm-replacement]').click();assert.deepEqual((await read()).plans[0],beforeFailed);assert.match(await breakfast.locator('.meal-replace-status').textContent(),/Не удалось сохранить/);await page.evaluate(()=>{Storage.prototype.setItem=window.originalStorageSet;delete window.originalStorageSet});await breakfast.locator('[data-confirm-replacement]').click();
  const chosen=(await read()).plans[0].days[0][0];assert.notEqual(chosen.id,previous.id);
  await breakfast.getByRole('button',{name:'Закрепить',exact:true}).click();
  await page.locator('#menuSettings > summary').click();await page.locator('#generate').click();
  assert.equal((await read()).plans[0].days[0][0].id,chosen.id);
  await breakfast.getByRole('button',{name:'Заменить блюдо',exact:true}).click();
  assert.match(await breakfast.locator('.meal-replace-status').textContent(),/закрепление/);
  await breakfast.getByRole('button',{name:'Открепить'}).click();
  // Cycle preview and confirmation change exactly the linked meals; undo restores them together.
  await tab('Покупки');await page.locator('#stockCookingTab').click();await page.locator('#cookingWeekTab').click();const cycleGroups=await page.locator('#cookingPlan details[data-group]').evaluateAll(items=>items.map(x=>JSON.parse(x.dataset.group)));await tab('Моё меню');const cycleGroup=cycleGroups.find(x=>x[6]>1);assert.ok(cycleGroup);await page.locator('#menuDayPicker [data-menu-day="'+cycleGroup[1]+'"]').click();const cycle=page.locator('#days article[data-slot="'+cycleGroup[3]+'"]');await cycle.waitFor();const beforeCycle=(await read()).plans[0].days,slot=+(await cycle.getAttribute('data-slot'));await cycle.getByRole('button',{name:/Заменить цикл/}).click();const cycleCount=+(await cycle.locator('.replacement-scope').textContent()).match(/все (\d+) приёма/)[1];await cycle.locator('[data-candidate]').first().click();assert.deepEqual((await read()).plans[0].days,beforeCycle);await cycle.locator('[data-confirm-replacement]').click();const afterCycle=(await read()).plans[0].days;let changed=0;for(let i=0;i<beforeCycle.length;i++)for(let j=0;j<beforeCycle[i].length;j++){if(JSON.stringify(beforeCycle[i][j])!==JSON.stringify(afterCycle[i][j])){assert.equal(j,slot);changed++}}assert.equal(changed,cycleCount);await cycle.getByRole('button',{name:'Отменить замену'}).click();assert.deepEqual((await read()).plans[0].days,beforeCycle);
  await tab('Покупки');await page.locator('#stockShoppingTab').click();
  const people=page.locator('#shoppingPeople');await people.selectOption('3');
  assert.equal((await read()).plans[0].people,3);
  // Daily view is date-scoped; the full week is one tap away. Prepare and undo on a three-person plan.
  await page.locator('#stockCookingTab').click();await page.locator('#cookingDayTab').click();assert.equal(await page.locator('#cookingPlan [data-cooking-day]').count(),7);assert.equal(await page.locator('#cookingPlan [data-cooking-day="0"]').getAttribute('aria-pressed'),'true');
  await page.locator('#cookingPlan [data-cooking-day="2"]').click();const dailyGroups=await page.locator('#cookingPlan details[data-group]').evaluateAll(xs=>xs.map(x=>JSON.parse(x.dataset.group)));assert.ok(dailyGroups.length>0&&dailyGroups.every(x=>x[1]<=2&&x[2]>=2));await page.locator('#cookingWeekTab').click();assert.equal(await page.locator('#cookingPlan details[data-group]').count(),cycleGroups.length);
  const family=page.locator('#cookingPlan [data-cooking-status="pending"]').first(),familyKey=await family.getAttribute('data-cooking-key'),familyCount=JSON.parse(familyKey)[6];const cardFor=key=>page.locator('#cookingPlan article[data-cooking-key='+JSON.stringify(key)+']');const familyCard=cardFor(familyKey);
  const familyMark=familyCard.locator('[data-cooking-mark]');assert.ok(await familyMark.isVisible());assert.match(await familyCard.locator('.cooking-quick').textContent(),new RegExp('Приготовлено: '+familyCount*3+' порц\\.'));await familyMark.click();const familyAccounted=familyCard;assert.ok((await read()).prepared[familyKey]);assert.match(await familyAccounted.locator('.stock-card-main').textContent(),new RegExp('В учёте: '+familyCount*3+' порц\\.'));await familyAccounted.locator('details[data-group] > summary').click();assert.equal(await familyAccounted.locator('.stock-facts > div').first().locator('strong').textContent(),String(familyCount*3));await familyAccounted.locator('[data-cooking-mark]').click();assert.equal((await read()).prepared[familyKey],undefined);
  await page.locator('#stockShoppingTab').click();await people.selectOption('1');await page.locator('#stockCookingTab').click();await page.locator('#cookingWeekTab').click();
  const firstBatch=page.locator('#cookingPlan article[data-cooking-status="pending"]').filter({hasText:/· [23] порц\. к готовке/}).first(),group=await firstBatch.getAttribute('data-cooking-key'),parts=JSON.parse(group);
  const batch=cardFor(group);if(!await batch.locator('details[data-group]').evaluate(x=>x.open))await batch.locator('details[data-group] > summary').click();assert.ok(await batch.locator('.recipe-step:visible').count()>=3);assert.ok(await batch.locator('.recipe-guide-note').isVisible());
  await batch.locator('[data-cooking-mark]').click();assert.ok((await read()).prepared[group]);const readyBatch=batch;assert.equal(await readyBatch.getAttribute('data-cooking-key'),group);assert.match(await readyBatch.innerText(),/Предел хранения в холодильнике/);
  await readyBatch.getByRole('button',{name:'Списать одну порцию',exact:true}).click();assert.equal((await read()).prepared[group].discarded,1);await readyBatch.getByRole('button',{name:'Отменить списание одной порции',exact:true}).click();assert.equal((await read()).prepared[group].discarded,0);
  // Exhausting a batch moves it to completed, never advertises available portions; undo preserves the ledger.
  for(let n=0;n<parts[6];n++)await batch.getByRole('button',{name:'Списать одну порцию',exact:true}).click();const completed=batch;assert.equal(await completed.getAttribute('data-cooking-status'),'done');
  assert.equal(await completed.getAttribute('data-cooking-key'),group);assert.match(await completed.locator('.stock-card-main').textContent(),/0 порц\. осталось/);for(let n=parts[6];n>0;n--){const card=batch;await card.getByRole('button',{name:'Отменить списание одной порции',exact:true}).click()}assert.equal((await read()).prepared[group].discarded,0);
  for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Cooking overflow at '+width);const target=await page.locator('#cookingPlan .cooking-quick:visible').first().boundingBox();assert.ok(target.height>=44)}await page.setViewportSize({width:390,height:844});
  await page.locator('#stockShoppingTab').click();
  const download=page.waitForEvent('download');
  await page.locator('#shoppingDownload').click();
  const file=await download;
  assert.equal(file.suggestedFilename(),'SlimSprint-week-1.txt');
  const contents=require('node:fs').readFileSync(await file.path(),'utf8');
  const expected=await page.locator('#shopping [data-food]:not(.stock-accounted)').evaluateAll(rows=>rows.map(row=>
    row.querySelector('.stock-name').textContent+' — '+row.querySelector('.stock-buy-amount').textContent.replace('Купить ','')));
  assert.match(contents,/Список покупок · неделя 1/);
  assert.deepEqual(contents.split(String.fromCharCode(10)).slice(2).sort(),expected.sort());
  const printed=await page.evaluate(()=>{
    let entries;
    window.print=()=>{entries=[...document.querySelectorAll('#shoppingPrintSheet li')].map(li=>li.textContent)};
    document.querySelector('#shoppingPrint').click();
    return entries;
  });
  assert.deepEqual(printed.sort(),expected.sort());
  assert.equal(await page.locator('#shoppingPrintSheet').count(),0);
  assert.ok(await page.locator('#shopping [data-stock-heading="vegetables"]').isVisible());assert.ok(await page.locator('#shopping [data-stock-heading="pantry"]').isVisible());
  const categories=page.locator('#shopping details[data-stock-heading]');assert.equal(await page.locator('#shopping details[data-stock-heading][open]').count(),await categories.count());assert.equal(await page.locator('#shopping .stock-accounted').count(),0);assert.ok(await page.locator('#shopping [data-food]:visible').count()>0);
  const category=categories.first(),summary=category.locator(':scope > summary');await summary.click();assert.equal(await category.evaluate(x=>x.open),false);const search=page.locator('#shoppingSearch'),name=await category.locator('.stock-name').first().textContent();await search.fill(name);assert.equal(await category.evaluate(x=>x.open),true);assert.ok(await category.locator('[data-food]').first().isVisible());await search.clear();assert.equal(await category.evaluate(x=>x.open),false);await search.fill('zzzz-not-found');assert.equal(await page.locator('#shopping [data-stock-heading]:visible').count(),0);assert.ok(await page.locator('#shopping [data-search-empty]').isVisible());await search.clear();await summary.click();
  const foodId=await page.locator('#shopping [data-food]').first().getAttribute('data-food');const food=page.locator('#shopping [data-food="'+foodId+'"]');await food.locator('.stock-product > summary').click();const opening=food.locator('input[type=number]').first();await opening.fill('25');await opening.press('Tab');assert.equal((await read()).pantry[JSON.stringify([0,foodId])],25);
  // The chosen product can be fully covered by starting stock; choose a different needy item in that case.
  const quickFood=page.locator('#shopping [data-food]').first(),quickId=await quickFood.getAttribute('data-food');if(!await quickFood.locator('.stock-product').evaluate(x=>x.open))await quickFood.locator('.stock-product > summary').click();const missing=quickFood.getByRole('checkbox',{name:/Куплено недостающее количество/});const exact=+(await quickFood.locator('.stock-meta').filter({hasText:/Не хватает/}).textContent()).match(/\d+/)[0];const suggested=+(await quickFood.getByRole('spinbutton',{name:'Фактический приход, г'}).inputValue());assert.ok(suggested>=exact);await missing.click();const purchased=(await read()).purchases[JSON.stringify([0,quickId])];assert.equal(purchased.length,1);assert.equal(purchased[0].grams,suggested);assert.equal(await page.locator('#shopping [data-food="'+quickId+'"]').count(),0);assert.ok(await page.locator('#shoppingUndo').isVisible());
  await page.locator('#shoppingAllTab').click();assert.equal(await page.locator('#shopping details[data-stock-heading][open]').count(),0);const accounted=page.locator('#shopping [data-food="'+quickId+'"]');assert.ok(await accounted.evaluate(x=>x.classList.contains('stock-accounted')));await page.locator('#shoppingNeedTab').click();await page.locator('#shoppingUndo button').click();assert.equal((await read()).purchases[JSON.stringify([0,quickId])],undefined);assert.ok(await page.locator('#shopping [data-food="'+quickId+'"]').isVisible());
  // Purchase correction is still available in the full ledger after reload.
  await page.locator('#shopping [data-food="'+quickId+'"] input[type=checkbox]').click();await page.locator('#shoppingAllTab').click();await accounted.locator('xpath=ancestor::details[@data-stock-heading]/summary').click();await accounted.locator('.stock-product > summary').click();await accounted.getByRole('button',{name:'Отменить последнюю покупку'}).click();assert.equal((await read()).purchases[JSON.stringify([0,quickId])],undefined);await page.locator('#shoppingNeedTab').click();
  for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Shopping overflow at '+width);const target=await page.locator('#shopping [data-food]:visible .stock-quick').first().boundingBox();assert.ok(target.width>=44&&target.height>=44)}await page.setViewportSize({width:390,height:844});
  await page.reload();await confirmHealth();await tab('Покупки');assert.ok((await read()).prepared[group]);assert.equal((await read()).pantry[JSON.stringify([0,foodId])],25);assert.equal((await read()).plans[0].days[0][0].id,chosen.id);
  await tab('Моё меню');await page.locator('#week').selectOption('1');
  const pref=page.locator('#weekPreferences'),fish=pref.getByRole('checkbox',{name:'Рыба',exact:true}),beef=pref.getByRole('checkbox',{name:'Говядина',exact:true});
  assert.equal(await page.locator('#pref').inputValue(),'');
  assert.equal(await pref.getByRole('checkbox',{name:'Утка',exact:true}).isEnabled(),false);
  assert.match(await pref.getByRole('checkbox',{name:'Утка',exact:true}).getAttribute('aria-description'),/Нет рецептов/);
  assert.match(await fish.getAttribute('aria-description'),/рецептов/);
  await page.locator('#prefManual').fill('кальмар');await page.locator('#prefAdd').click();
  assert.match(await page.locator('#prefManualStatus').textContent(),/Пока нет рецептов/);assert.equal(await page.locator('#pref').inputValue(),'');await page.locator('#prefSkipUnknown').click();
  await fish.check();await beef.check();assert.match(await page.locator('#prefStatus').textContent(),/Говядина.*Рыба|Рыба.*Говядина/);
  assert.ok(await pref.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth));
  await page.locator('#prefIngredientDetails > summary').click();await page.locator('#prefSearch').fill('Гречневая крупа');
  const grain=page.locator('#prefFoods label:visible input');assert.equal(await grain.count(),1);await grain.check();
  assert.ok((await page.locator('#pref').inputValue()).split(',').includes('170685'));
  await page.locator('#prefClear').click();assert.equal(await page.locator('#pref').inputValue(),'');assert.equal(await fish.isChecked(),false);
  await page.locator('#prefExtraDetails > summary').click();assert.ok(await page.locator('#prefExtra input').count()>=50);
  await page.locator('#prefManual').fill('сёмга, гречка, брокколи');await page.locator('#prefAdd').click();
  assert.match(await page.locator('#prefManualStatus').textContent(),/Добавлено/);for(const id of ['175167','170685','170379'])assert.ok((await page.locator('#pref').inputValue()).split(',').includes(id));
  await page.locator('#prefManual').fill('несуществующий продукт xyz');await page.locator('#prefAdd').click();assert.match(await page.locator('#prefManualStatus').textContent(),/Не удалось/);
  await page.locator('#prefSkipUnknown').click();assert.equal(await page.locator('#prefManual').inputValue(),'');
  await page.locator('#prefClear').click();assert.equal(await page.locator('#pref').inputValue(),'');
  await fish.check();await beef.check();const selected=await page.locator('#pref').inputValue();
  await page.locator('#generate').click();assert.equal((await read()).plans[1].pref,selected);assert.equal((await read()).plans[0].pref,'');assert.equal((await read()).pantry[JSON.stringify([1,foodId])],undefined);
  await page.locator('#week').selectOption('0');assert.equal(await page.locator('#pref').inputValue(),'');
  await page.locator('#week').selectOption('1');assert.equal(await page.locator('#pref').inputValue(),selected);
  await page.locator('#week').selectOption('0');const beforeUpdate=await read();await page.locator('#menuSettings > summary').click();await page.locator('#generate').click();const afterUpdate=await read();assert.match(await page.locator('#error').textContent(),/Будущие дни обновлены|защищённые дни|связаны с сохранёнными порциями/);assert.deepEqual(afterUpdate.plans[0].days[0],beforeUpdate.plans[0].days[0]);for(let i=parts[1];i<=parts[2];i++)assert.deepEqual(afterUpdate.plans[0].days[i],beforeUpdate.plans[0].days[i]);assert.deepEqual(afterUpdate.prepared[group],beforeUpdate.prepared[group]);
  await page.locator('#menuDayPicker [data-menu-day="'+parts[1]+'"]').click();const meal=page.locator('#days section').locator('article[data-slot="'+parts[3]+'"]');await meal.getByRole('button',{name:/Заменить/}).click();assert.match(await page.locator('#error').textContent(),/Нельзя заменить/);
  // The shopping state is unchanged after failing to persist.
  await tab('Покупки');await page.locator('#stockCookingTab').click();await page.locator('#cookingWeekTab').click();const loc=cardFor(group);if(!await loc.locator('details[data-group]').evaluate(el=>el.open))await loc.locator('details[data-group] > summary').click();await page.evaluate(()=>{Storage.prototype.setItem=function(){throw Error('quota')}});
  await loc.getByRole('button',{name:'Списать одну порцию',exact:true}).click();assert.equal((await read()).prepared[group].discarded,0);assert.match(await page.locator('#stockStatus').textContent(),/Не удалось/);
  assert.deepEqual(errors,[]);console.log('Smart Cooking: browser regression passed.');
 }finally{if(browser)await browser.close();server.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});


