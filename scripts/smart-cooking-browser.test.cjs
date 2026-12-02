'use strict';
// Run after npm install --no-save playwright && npx playwright install chromium
const { chromium }=require('playwright');const {spawn}=require('node:child_process');const assert=require('node:assert/strict');
(async()=>{
 const server=spawn(process.execPath,['scripts/serve.mjs','8089'],{stdio:['ignore','pipe','inherit']});let browser;
 try {
  await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);server.once('exit',()=>reject(Error('server stopped')))});
  browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8089/dev/menu/');const confirmHealth=async()=>{await page.locator('#demoHealthGate').waitFor();assert.equal(await page.locator('#demoHealthContinue').isEnabled(),false);assert.equal(await page.locator('main').isVisible(),false);assert.equal(await page.locator('.ss-nav').isVisible(),false);await page.locator('#demoHealthAck').check();await page.locator('#demoHealthContinue').click();assert.ok(await page.locator('main').isVisible());assert.equal(await page.locator('#healthNotice').isVisible(),false);};await confirmHealth();const tab=name=>page.getByRole('button',{name,exact:true}).first().click();
  await tab('Моё меню');await page.locator('#cooking').selectOption('3');await page.locator('#generate').click();await page.locator('#days section').first().waitFor();
  assert.equal(await page.locator('#days section').count(),1);assert.equal(await page.locator('#menuSettings').evaluate(x=>x.open),false);assert.equal(await page.locator('#menuDayPicker button').count(),7);assert.equal(await page.locator('#k').getAttribute('min'),'1500');
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('slimsprint-dev-diary-v1')));
  // Positive replacement: only the chosen slot changes, and its displayed calories remain constant.
  const breakfast=page.locator('#days section').first().locator('article').first();const previous=(await read()).plans[0].days[0][0];
  const calories=await breakfast.locator('.meal-metric strong').first().textContent();await breakfast.getByRole('button',{name:'Заменить блюдо',exact:true}).click();
  const options=breakfast.locator('[data-alternatives] button');assert.ok(await options.count()>=2);await options.first().click();
  const replacement=(await read()).plans[0].days[0][0];assert.notEqual(replacement.id,previous.id);assert.equal(await breakfast.locator('.meal-metric strong').first().textContent(),calories);
  await tab('Покупки');await page.locator('#stockCookingTab').click();const batch=page.locator('#cookingPlan details').filter({hasText:/· [23] порц\./}).first();await batch.locator(':scope > summary').click();const group=await batch.getAttribute('data-group');const parts=JSON.parse(group);
  await batch.getByRole('checkbox',{name:/Приготовлено/}).check();assert.ok((await read()).prepared[group]);
  assert.match(await batch.innerText(),/Предел хранения в холодильнике/);
  await batch.getByRole('button',{name:'Списать одну порцию',exact:true}).click();assert.equal((await read()).prepared[group].discarded,1);
  await batch.getByRole('button',{name:'Отменить списание одной порции',exact:true}).click();assert.equal((await read()).prepared[group].discarded,0);
  await page.locator('#stockShoppingTab').click();assert.ok(await page.locator('#shopping [data-stock-heading="vegetables"]').isVisible());assert.ok(await page.locator('#shopping [data-stock-heading="pantry"]').isVisible());const search=page.locator('#shoppingSearch');await search.fill('zzzz-not-found');assert.equal(await page.locator('#shopping [data-stock-heading]:visible').count(),0);assert.ok(await page.locator('#shopping [data-search-empty]').isVisible());await search.clear();assert.ok(await page.locator('#shopping [data-stock-heading="vegetables"]').isVisible());const foodId=await page.locator('#shopping [data-food]').first().getAttribute('data-food');const food=page.locator('#shopping [data-food="'+foodId+'"]');await food.locator('.stock-product > summary').click();const opening=food.locator('input[type=number]').first();await opening.fill('25');await opening.press('Tab');assert.equal((await read()).pantry[JSON.stringify([0,foodId])],25);
  const missing=food.getByRole('checkbox',{name:/Куплено недостающее количество/});if(await missing.isEnabled()){const exact=+(await food.locator('.stock-meta').filter({hasText:/Не хватает/}).textContent()).match(/\d+/)[0];const suggested=+(await food.getByRole('spinbutton',{name:'Фактический приход, г'}).inputValue());assert.ok(suggested>=exact);await missing.check();const purchased=(await read()).purchases[JSON.stringify([0,foodId])];assert.equal(purchased.length,1);assert.equal(purchased[0].grams,suggested);await page.locator('#shopping [data-food="'+foodId+'"]').getByRole('button',{name:'Отменить последнюю покупку'}).click();assert.equal((await read()).purchases[JSON.stringify([0,foodId])],undefined)}
  await page.reload();await confirmHealth();await tab('Покупки');assert.ok((await read()).prepared[group]);assert.equal((await read()).pantry[JSON.stringify([0,foodId])],25);assert.equal((await read()).plans[0].days[0][0].id,replacement.id);
  await tab('Моё меню');await page.locator('#week').selectOption('1');await page.locator('#generate').click();assert.equal((await read()).pantry[JSON.stringify([1,foodId])],undefined);
  await page.locator('#week').selectOption('0');await page.locator('#menuSettings > summary').click();await page.locator('#generate').click();assert.match(await page.locator('#error').textContent(),/уже содержит/);
  await page.locator('#menuDayPicker [data-menu-day="'+parts[1]+'"]').click();const meal=page.locator('#days section').locator('article[data-slot="'+parts[3]+'"]');await meal.getByRole('button',{name:/Заменить/}).click();assert.match(await page.locator('#error').textContent(),/Нельзя заменить/);
  // The shopping state is unchanged after failing to persist.
  await tab('Покупки');await page.locator('#stockCookingTab').click();const loc=page.locator('#cookingPlan details').filter({hasText:/· [23] порц\./}).first();if(!await loc.evaluate(el=>el.open))await loc.locator(':scope > summary').click();await page.evaluate(()=>{Storage.prototype.setItem=function(){throw Error('quota')}});
  await loc.getByRole('button',{name:'Списать одну порцию',exact:true}).click();assert.equal((await read()).prepared[group].discarded,0);assert.match(await page.locator('#stockStatus').textContent(),/Не удалось/);
  assert.deepEqual(errors,[]);console.log('Smart Cooking: browser regression passed.');
 }finally{if(browser)await browser.close();server.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});

