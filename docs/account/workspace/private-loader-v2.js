'use strict';
(async()=>{
 const root=document.documentElement;
 const notify=()=>{if(window.parent!==window)window.parent.postMessage('slimsprint-workspace-ready-v2',location.origin);};
 function fail(){document.documentElement.dataset.workspaceLoading='false';document.body.textContent='Не удалось открыть кабинет. Вернитесь в аккаунт и попробуйте снова.';notify();}
 if(location.origin!=='https://slimsprint.ru'||window.parent===window||new URLSearchParams(location.search).get('account')!=='1'){fail();return;}
 let bridge;try{bridge=window.parent.SlimSprintAccountBridge;if(bridge?.canOpen(window)!==true)throw Error();}catch{fail();return;}
 const release={"index.html":{"size":2005567,"sha":"6c5584a46cca6a30cfbae34700bf0adb414add8e"},"account-workspace.css":{"size":39422,"sha":"16f71a5d4fe8243c87c0e76bd8b04628d1f2786b"},"smart-cooking.js":{"size":23803,"sha":"1ea0f5e11db5f5e5049e74baca65e7d35208544c"},"recipe-instructions.js":{"size":94258,"sha":"cc3d735372340aa5ecb833609dd996a952dbf63b"},"smart-cooking-sync.js":{"size":1976,"sha":"dba86e3f93e873d7eee2dff980b0339629631dda"},"reminders-core.js":{"size":2489,"sha":"b5c83695d12183cb7b43c3308c9f556e22f8638b"},"account-workspace.js":{"size":32791,"sha":"1f70e1875a1a3231c0ab642753d438cf3ea2caed"},"recipe-images.json":{"size":466228,"sha":"dc3dc55727f2d425e4eeb38cb26b7ff05ae515e8"}};
 const get=async name=>{
  const data=await bridge.readAsset(window,name),bytes=new Uint8Array(data),expected=release[name];
  if(expected){
   if(bytes.length!==expected.size)throw Error('Release size mismatch');
   const prefix=new TextEncoder().encode('blob '+bytes.length+'\0'),all=new Uint8Array(prefix.length+bytes.length);all.set(prefix);all.set(bytes,prefix.length);
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',all)),b=>b.toString(16).padStart(2,'0')).join('');
   if(hash!==expected.sha)throw Error('Release integrity mismatch');
  }
  return bytes;
 };
 const urls=new Set(),memo=new Map(),queue=[];let active=0,stopped=false,observer;
 const makeURL=(bytes,type)=>{const u=URL.createObjectURL(new Blob([bytes],{type}));urls.add(u);return u;};
 function stop(){stopped=true;observer?.disconnect();queue.splice(0);for(const u of urls)URL.revokeObjectURL(u);urls.clear();memo.clear();}
 function pump(){while(!stopped&&active<4&&queue.length){const job=queue.shift();active++;get(job.name).then(bytes=>{if(stopped)throw Error('Closed');job.resolve(makeURL(bytes,'image/webp'));}).catch(job.reject).finally(()=>{active--;pump();});}}
 function imageURL(name){if(!memo.has(name)){const p=new Promise((resolve,reject)=>queue.push({name,resolve,reject}));memo.set(name,p);p.catch(()=>memo.delete(name));pump();}return memo.get(name);}
 function attach(img){const name=img.dataset.ssPrivatePhoto;if(!name||!img.isConnected||stopped)return;imageURL(name).then(u=>{if(!stopped&&img.isConnected&&img.dataset.ssPrivatePhoto===name)img.src=u;}).catch(()=>{if(img.isConnected)img.remove();});}
 try{
  const loaded={};const names=Object.keys(release);
  // Limit cloud concurrency; fetch only the small runtime files and the one HTML bundle.
  await Promise.all(Array.from({length:3},async()=>{while(names.length){const name=names.shift();loaded[name]=await get(name);}}));
  if(bridge.canOpen(window)!==true)throw Error('Account changed');
  const needsReview=bridge.requiresHealthReview(window)===true;
  const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  let html=decode(loaded['index.html']);
  const exact=(text,from,to)=>{if(text.split(from).length!==2)throw Error('Unexpected release structure');return text.replace(from,to);};
  const privateWorkspaceScript=exact(decode(loaded['account-workspace.js']),"document.querySelector('[data-panel=profile]').append(exportButton);","/* Regular export is available in Account > My data and privacy. */");
  loaded['account-workspace.js']=new TextEncoder().encode(privateWorkspaceScript);
  // Approximate level teaspoon weights (USDA SR Legacy household portions).
  const measureSource = `const spiceTeaspoonGrams={170922:1.8,170923:2.1,170931:2.3,171320:2.6,171329:2.3};
  function ingredientGrams(n){if(!Number.isFinite(n)||n<0)throw Error('Invalid ingredient mass');if(n===0)return '0 г';if(n<0.01)return 'менее 0,01 г';const digits=n<1?2:n<10?1:0;return Number(n.toFixed(digits)).toLocaleString('ru-RU',{useGrouping:false})+' г'}
  function ingredientMeasure(id,n){const weight=ingredientGrams(n),density=spiceTeaspoonGrams[id];if(!density||!n)return weight;const tsp=n/density;if(tsp<0.1875)return 'щепотка (≈ '+weight+')';const quarters=Math.max(1,Math.round(tsp*4)),whole=Math.floor(quarters/4),fraction=['','¼','½','¾'][quarters%4];const amount=(whole?String(whole)+(fraction?' ':''):'')+fraction;return '≈ '+amount+' ч. л. ('+weight+')'}`;
  let instructions=decode(loaded['recipe-instructions.js']);
  instructions=exact(instructions,"const grams=n=>Math.round(n*10)/10+' г';",measureSource+"\n  const grams=ingredientGrams;");
  instructions=exact(instructions,"kitchenLabels[k]+' — '+grams(n)","kitchenLabels[k]+' — '+ingredientMeasure(k,n)");
  instructions=exact(instructions,"return {instructions};","return {instructions,ingredientMeasure};");
  loaded['recipe-instructions.js']=new TextEncoder().encode(instructions);
  const replace=(a,b,count=1)=>{if(html.split(a).length-1!==count)throw Error('Unexpected release structure');html=html.split(a).join(b);};
  replace('<html lang="ru">','<html lang="ru" data-workspace-loading="true">');
  replace('href="account-workspace.css"','href="'+makeURL(loaded['account-workspace.css'],'text/css')+'"');
  for(const name of Object.keys(release).filter(n=>n.endsWith('.js')))replace('src="./'+name+'"','src="'+makeURL(loaded[name],'text/javascript')+'"');
  replace("fetch('./recipe-images.json')","fetch("+JSON.stringify(makeURL(loaded['recipe-images.json'],'application/json'))+")");
  replace('img.src=photo','window.SlimSprintPrivatePhoto(img,photo)',5);
  replace("round(grams*scale)+' г'","window.SlimSprintRecipes.ingredientMeasure(id,grams*scale)");
  replace("round(g*m.scale)+' г'","window.SlimSprintRecipes.ingredientMeasure(id,g*m.scale)");
  replace("round(grams*best.scale)+' г'","window.SlimSprintRecipes.ingredientMeasure(id,grams*best.scale)");
  replace("(Math.round(g*servings*10)/10)+' г'","window.SlimSprintRecipes.ingredientMeasure(id,g*servings)");
  // Filter choices by actual recipe availability, preserving only eligible IDs in mixed groups.
  replace("function syncPreferences(){","function availablePreferenceIds(ids){const exclusions=blocked(),cap=+$('maxCook').value||999;return ids.filter(id=>!selectedExclusions.has(id)&&preferenceRecipeCount([id],exclusions,cap)>0)}\nfunction syncPreferences(){for(const id of chosenPreferences)if(!availablePreferenceIds([id]).length)chosenPreferences.delete(id);");
  replace("const ids=input.value.split(',').map(Number),n=ids.filter(id=>chosenPreferences.has(id)).length,total=+input.dataset.total,available=preferenceRecipeCount(ids,exclusions,cap);input.checked=n===ids.length;input.indeterminate=n>0&&n<ids.length;input.disabled=total===0&&n===0;const description=total===0?'Нет рецептов в каталоге':available===0?'Нет рецептов по текущим фильтрам':available+' рецептов по текущим фильтрам';input.setAttribute('aria-description',description);input.parentElement.querySelector('.pref-count').textContent=total===0?'нет рецептов':String(available)","const ids=availablePreferenceIds(input.value.split(',').map(Number)),n=ids.filter(id=>chosenPreferences.has(id)).length,available=preferenceRecipeCount(ids,exclusions,cap);input.checked=ids.length>0&&n===ids.length;input.indeterminate=n>0&&n<ids.length;input.disabled=!available;const label=input.parentElement;label.hidden=!available||(label.parentElement.id==='prefFoods'&&!label.textContent.toLocaleLowerCase('ru').includes($('prefSearch').value.trim().toLocaleLowerCase('ru')));input.removeAttribute('aria-description');label.querySelector('.pref-count').textContent=''");
  replace("const ids=e.target.value.split(',').map(Number),next=new Set(chosenPreferences);","const ids=availablePreferenceIds(e.target.value.split(',').map(Number)),next=new Set(chosenPreferences);");
  replace("for(const l of $('prefFoods').children)l.hidden=!l.textContent.toLocaleLowerCase('ru').includes(q)","syncPreferences()");
  replace("const found=resolveManualPreference(term);if(found.ids.length&&!preferenceRecipeCount(found.ids)){unavailable.push(found.label||term);unresolved.push({term,suggestions:[]});continue}","const original=resolveManualPreference(term),found={...original,ids:availablePreferenceIds(original.ids)};if(original.ids.length&&!found.ids.length)continue;");
  replace("suggestions.filter(opt=>preferenceRecipeCount(opt.ids)>0)","suggestions.map(opt=>({...opt,ids:availablePreferenceIds(opt.ids)})).filter(opt=>opt.ids.length)");
  replace("Число рядом с продуктом показывает количество рецептов по выбранному времени и исключениям, без учёта размера порций и типа приёма пищи.","Показываем только доступные продукты с учётом ваших настроек.");
  // Restore a week's own cooking limit before normalizing its saved preferences.
  replace("applyPreferences(p?.pref||'');applyBlocked(state.restrictions);","applyBlocked(state.restrictions);");
  replace("}catch{days=[]}}showAvailability();","}catch{days=[]}}applyPreferences(p?.pref||'');showAvailability();");
  // Suggestions may remain visible while filters change; revalidate on click.
  replace("const proposed=new Set([...chosenPreferences,...opt.ids]);","const allowed=availablePreferenceIds(opt.ids);if(!allowed.length){$('prefSuggestions').replaceChildren();$('prefManualStatus').textContent='';return}const proposed=new Set([...chosenPreferences,...allowed]);");
  replace("opt.ids.forEach(id=>chosenPreferences.add(id));","allowed.forEach(id=>chosenPreferences.add(id));");
  // First-time review is part of the actual profile, never a separate access screen.
  if(needsReview){
   replace('<form id="profileForm">','<form id="profileForm"><fieldset class="health-checks" id="ssInitialHealthReview"><legend>Условия участия</legend><p>Автоматический план подходит совершеннолетним без состояний, требующих индивидуального питания. При беременности, грудном вскармливании, расстройствах пищевого поведения (в том числе в прошлом) или заболеваниях, требующих лечебной диеты, обратитесь к специалисту. Это не медицинская услуга.</p><label><input id="ssInitialHealthAck" type="checkbox" required autocomplete="off"> Мне исполнилось 18 лет, перечисленные ограничения ко мне не относятся.</label><small>Ответ не сохраняется и не отправляется на сервер.</small></fieldset>');
   replace("!window.SlimSprintWorkspace&&!document.getElementById('demoHealthAck')?.checked||","!window.SlimSprintWorkspace&&!document.getElementById('demoHealthAck')?.checked||!document.getElementById('ssInitialHealthAck')?.checked||");
   replace("$('healthNotice').hidden=!healthRestriction();","$('healthNotice').hidden=!['pregnancy','pspecial','medicalDiet'].some(id=>$(id).checked);");
  }
  replace("revealWorkspace();document.documentElement.dataset.workspaceReady='true';","revealWorkspace();document.documentElement.dataset.workspaceLoading='false';document.documentElement.dataset.workspaceReady='true';");
  replace("'./reminders-sw.js'","'/account/workspace/reminders-sw-v1.js'",2);
  // Static trusted release; forbid arbitrary network and nested frames. No public catalog files.
  replace('<meta charset="utf-8">','<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' blob: \'unsafe-inline\'; style-src blob: \'unsafe-inline\'; img-src blob: data:; connect-src blob:; worker-src \'self\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">');
  document.open();
  // document.open removes event listeners. Register helpers afterwards, before parser scripts run.
  window.addEventListener('pagehide',stop,{once:true});
  if('IntersectionObserver' in window)observer=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);attach(e.target);}}, {rootMargin:'250px'});
  Object.defineProperty(window,'SlimSprintPrivatePhoto',{configurable:true,value:(img,name)=>{
   if(!/^images\/recipe-[1-9][0-9]{0,6}\.webp$/.test(name))return;
   img.dataset.ssPrivatePhoto=name;img.src='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
   if(observer)observer.observe(img);else setTimeout(()=>attach(img),0);
  }});
  document.write(html);document.close();
 }catch{stop();fail();}
})();
