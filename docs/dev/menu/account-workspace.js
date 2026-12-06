/* Authenticated account workspace uses volatile storage, never the demo's localStorage. */
(function(root){
 'use strict';
 // Opt-in, account-bound crash drafts. Never use the demo's localStorage or persist session secrets.
 const DRAFT_DB='slimsprint-account-recovery-v1',DRAFT_TTL=24*60*60*1000;
 function recoveryStore(account){
  const open=new Promise((resolve,reject)=>{
   const request=indexedDB.open(DRAFT_DB,1);
   request.onupgradeneeded=()=>{const db=request.result;db.createObjectStore('prefs',{keyPath:'account'});db.createObjectStore('drafts',{keyPath:'id'}).createIndex('account','account');};
   request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();resolve(request.result);};request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('Хранилище занято'));
  });
  async function tx(names,mode,run){
   const db=await open;
   return new Promise((resolve,reject)=>{
    const t=db.transaction(names,mode);let value;
    t.oncomplete=()=>resolve(value);t.onabort=()=>reject(t.error||Error('Хранилище недоступно'));t.onerror=()=>reject(t.error);
    try{run(t,v=>{value=v;});}catch(e){try{t.abort()}catch{}reject(e);}
   });
  }
  const pref=()=>tx(['prefs'],'readonly',(t,done)=>{const a=t.objectStore('prefs').get(account);a.onsuccess=()=>done(a.result?.enabled===true);});
  const enable=value=>tx(['prefs','drafts'],'readwrite',(t,done)=>{
   const p=t.objectStore('prefs');if(value)p.put({account,enabled:true});else{p.delete(account);const c=t.objectStore('drafts').index('account').openCursor(account);c.onsuccess=()=>{const cursor=c.result;if(cursor){cursor.delete();cursor.continue();}}}
   done(value);
  });
  const put=record=>tx(['prefs','drafts'],'readwrite',(t,done)=>{const r=t.objectStore('prefs').get(account);r.onsuccess=()=>{if(r.result?.enabled===true){t.objectStore('drafts').put(record);done(true);}else done(false);};});
  const remove=id=>tx(['drafts'],'readwrite',(t,done)=>{const store=t.objectStore('drafts'),r=store.get(id);r.onsuccess=()=>{if(r.result?.account===account)store.delete(id);done(true);};});
  const list=()=>tx(['drafts'],'readwrite',(t,done)=>{const found=[],r=t.objectStore('drafts').index('account').openCursor(account);r.onsuccess=()=>{const c=r.result;if(!c){done(found.sort((a,b)=>b.at-a.at));return;}if(!Number.isFinite(c.value.at)||Date.now()-c.value.at>DRAFT_TTL)c.delete();else found.push(c.value);c.continue();};});
  const stillPresent=id=>tx(['prefs','drafts'],'readonly',(t,done)=>{const a=t.objectStore('prefs').get(account);a.onsuccess=()=>{if(a.result?.enabled!==true){done(false);return;}const r=t.objectStore('drafts').get(id);r.onsuccess=()=>done(r.result?.account===account&&Date.now()-r.result.at<=DRAFT_TTL);};});
  return {pref,enable,put,remove,list,stillPresent};
 }
 const draftAAD=(account,id,revision,at)=>new TextEncoder().encode(JSON.stringify([account,id,revision,at]));
 async function sealDraft(account,id,revision,workspace,key){
  const at=Date.now(),iv=crypto.getRandomValues(new Uint8Array(12));
  key=key||await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:draftAAD(account,id,revision,at)},key,new TextEncoder().encode(JSON.stringify(workspace)));
  return {account,id,revision,at,key,iv,data};
 }
 async function unsealDraft(record,account){
  if(record.account!==account||Date.now()-record.at>DRAFT_TTL||!Number.isSafeInteger(record.revision)||record.revision<0)throw Error('Копия устарела');
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:draftAAD(account,record.id,record.revision,record.at)},record.key,record.data);
  const workspace=JSON.parse(new TextDecoder().decode(bytes));if(!workspace||typeof workspace!=='object'||!workspace.diary||!workspace.startDate)throw Error('Копия повреждена');
  return workspace;
 }
 const accountMode=new URLSearchParams(location.search).get('account')==='1';
 if(!accountMode){root.SlimSprintWorkspace=null;return;}
 try{
  if(root.parent===root)throw Error('Missing account host');
  const bridge=root.parent.SlimSprintAccountBridge.open(root),initial=bridge.initial;
  if(!initial||!Number.isSafeInteger(initial.revision))throw Error('Missing account workspace');
  document.documentElement.classList.add('account-mode');
  const nav=document.querySelector('.ss-nav'),brand=nav.querySelector('.ss-brand');brand.textContent='Разделы кабинета';
  nav.querySelector('small').textContent='Личный кабинет';
  const paths={library:'M4 5h7v15H4zM13 5h7v15h-7zM7 8h1m8 0h1',home:'M3 11l9-8 9 8v9h-6v-6H9v6H3z',menu:'M5 4v7m4-7v7M5 8h4M7 11v9M17 4c-3 3-3 7 0 8h2V4zM19 12v8',shopping:'M3 8h18l-2 12H5zM8 8l2-5m6 5-2-5',progress:'M4 20V4m0 16h16M8 15l4-5 4 2 4-6',profile:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2',diary:'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',reminders:'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20h4',tools:'M5 3h14v18H5zM8 7h8M8 12h1m3 0h1m3 0h1M8 16h1m3 0h1m3 0h1'};
  const labels={home:'Сегодня',menu:'Меню',library:'Рецепты',shopping:'Покупки',progress:'Прогресс',profile:'Профиль',diary:'Дневник',reminders:'Напоминания',tools:'Инструменты'};
  for(const key of Object.keys(labels)){const b=nav.querySelector('[data-tab='+key+']'),icon=document.createElement('span');icon.className='nav-icon';icon.setAttribute('aria-hidden','true');const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS('http://www.w3.org/2000/svg','path');svg.setAttribute('viewBox','0 0 24 24');path.setAttribute('d',paths[key]);svg.append(path);icon.append(svg);b.replaceChildren(icon,document.createTextNode(labels[key]));nav.insertBefore(b,nav.querySelector('small'));}
  // Keep the four everyday destinations directly accessible; all other existing
  // destinations remain available in the secondary panel on compact screens.
  const primary=document.createElement('div'),secondary=document.createElement('div'),more=document.createElement('button');
  primary.className='nav-primary';secondary.className='nav-secondary';secondary.id='additionalSections';secondary.dataset.open='false';secondary.setAttribute('role','group');secondary.setAttribute('aria-label','Дополнительные разделы');
  for(const key of ['home','menu','shopping','library'])primary.append(nav.querySelector('[data-tab='+key+']'));
  for(const key of ['profile','diary','progress','reminders','tools'])secondary.append(nav.querySelector('[data-tab='+key+']'));
  const dots=document.createElement('span');dots.className='nav-icon';dots.setAttribute('aria-hidden','true');dots.textContent='•••';more.type='button';more.id='moreSections';more.className='nav-more';more.append(dots,document.createTextNode('Ещё'));more.setAttribute('aria-controls',secondary.id);more.setAttribute('aria-expanded','false');
  primary.append(more);nav.insertBefore(primary,nav.querySelector('small'));nav.insertBefore(secondary,nav.querySelector('small'));
  const compact=matchMedia('(max-width: 760px), (max-height: 520px) and (max-width: 1024px)');
  const setMore=(open,focus=false)=>{const value=!!open&&compact.matches;secondary.dataset.open=String(value);more.setAttribute('aria-expanded',String(value));if(focus){if(value)secondary.querySelector('[data-tab][aria-current=true], [data-tab]')?.focus({preventScroll:true});else more.focus({preventScroll:true})}};
  const syncNavigation=()=>{const current=secondary.querySelector('[aria-current=true]');more.classList.toggle('is-active',!!current);more.setAttribute('aria-label',current?'Ещё разделы, текущий: '+labels[current.dataset.tab]:'Ещё разделы')};
  more.onclick=()=>setMore(secondary.dataset.open!=='true',true);
  nav.addEventListener('click',event=>{const target=event.target.closest('[data-tab]');if(!target)return;const wasOpen=secondary.dataset.open==='true';setMore(false);syncNavigation();if(wasOpen&&compact.matches){const visible=[...document.querySelectorAll('main>[data-panel]')].find(x=>!x.hidden);const heading=visible?.querySelector('h2');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}else more.focus({preventScroll:true})}});
  document.addEventListener('click',event=>{if(secondary.dataset.open==='true'&&!nav.contains(event.target))setMore(false)});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&secondary.dataset.open==='true'){event.preventDefault();setMore(false,true)}});
  compact.addEventListener('change',()=>setMore(false));
  new MutationObserver(syncNavigation).observe(nav,{subtree:true,attributes:true,attributeFilter:['aria-current']});syncNavigation();
  // Preserve all existing field IDs and handlers while giving the profile a clear hierarchy.
  const profileGrid=document.querySelector('#profileForm .profile-grid'),profileLabels=[...profileGrid.children];
  function profileGroup(title,items,kind){const fieldset=document.createElement('fieldset'),legend=document.createElement('legend'),grid=document.createElement('div');fieldset.className='profile-group '+kind;legend.textContent=title;grid.className='profile-fields';grid.append(...items);fieldset.append(legend,grid);return fieldset}
  profileGrid.replaceChildren(profileGroup('Основные данные',profileLabels.slice(0,4),'profile-basics'),profileGroup('Настройки питания',profileLabels.slice(4),'profile-preferences'));
  for(const id of ['pa','ph'])document.getElementById(id).setAttribute('inputmode','numeric');document.getElementById('pw').setAttribute('inputmode','decimal');document.getElementById('weight').setAttribute('inputmode','decimal');
  document.getElementById('freeSlot').setAttribute('aria-label','Выберите свободный приём пищи');
  const daySettings=document.querySelector('.day-settings');document.querySelector('[data-panel=home]').append(daySettings);
  // Search stays available; advanced filters show an active-count and one reset action.
  const filterRoot=document.querySelector('.library-filters'),filterLabels=[...filterRoot.querySelectorAll('label')],filterBox=document.createElement('details'),filterSummary=document.createElement('summary'),filterTitle=document.createElement('span'),filterGrid=document.createElement('div'),resetFilters=document.createElement('button');
  filterBox.id='libraryAdvancedFilters';filterBox.className='library-advanced';filterTitle.textContent='Фильтры';filterSummary.append(filterTitle);filterGrid.className='library-advanced-grid';filterGrid.append(...filterLabels.slice(1));filterBox.append(filterSummary,filterGrid);filterBox.open=!compact.matches;
  resetFilters.type='button';resetFilters.className='agenda-secondary';resetFilters.textContent='Сбросить фильтры';filterGrid.append(resetFilters);filterRoot.append(filterBox);
  const category=document.getElementById('libraryCategory'),time=document.getElementById('libraryTime'),favorites=document.getElementById('libraryFavorites');
  function updateFilterCount(){const count=Number(!!category.value)+Number(time.value!=='999')+Number(favorites.checked);filterTitle.textContent='Фильтры'+(count?' · '+count:'');resetFilters.disabled=!count}
  for(const field of [category,time,favorites])field.addEventListener('change',updateFilterCount);
  resetFilters.onclick=()=>{category.value='';time.value='999';favorites.checked=false;category.dispatchEvent(new Event('change',{bubbles:true}));updateFilterCount()};updateFilterCount();
  const oldSync=document.getElementById('syncControls'),sync=document.createElement('details'),summary=document.createElement('summary'),status=document.getElementById('syncStatus'),actions=document.createElement('div');sync.id='syncControls';sync.hidden=true;summary.className='sync-summary';actions.className='sync-actions';summary.append(status);actions.append(document.getElementById('syncPush'),document.getElementById('syncPull'));sync.append(summary,actions);oldSync.remove();document.querySelector('main').insertBefore(sync,document.querySelector('[data-panel=home]'));
  document.getElementById('homeLinks')?.remove();
  document.getElementById('syncPull').textContent='Загрузить из облака';
  document.getElementById('syncStatus').textContent='Данные сохраняются автоматически.';
  document.getElementById('syncPush').textContent='Сохранить сейчас';
  document.querySelector('.day-settings small').textContent='Дата начала сохраняется вместе с облачными записями.';
  document.querySelector('[data-panel=diary]>small').textContent='Отметки автоматически сохраняются в облаке. Они не оценивают качество питания.';

  const memory=new Map(),keys={diary:'slimsprint-dev-diary-v1',profile:'slimsprint-profile-v1',startDate:'slimsprint-start-v1',reminders:'slimsprint-reminders-v1'};
  if(initial.workspace){memory.set(keys.diary,JSON.stringify(initial.workspace.diary));if(initial.workspace.profile)memory.set(keys.profile,JSON.stringify(initial.workspace.profile));memory.set(keys.startDate,initial.workspace.startDate);if(initial.workspace.reminders)memory.set(keys.reminders,JSON.stringify(initial.workspace.reminders));}
  let revision=initial.revision,mutations=0,savedMutations=0,started=false,timer=null,inFlight=null,pulling=false,blockedError=null,retries=0;
  const syncStatus=document.getElementById('syncStatus'),dirty=()=>mutations!==savedMutations;
  syncStatus.setAttribute('role','status');syncStatus.setAttribute('aria-live','polite');
  const note=text=>{syncStatus.textContent=text;sync.classList.toggle('sync-warning',/Не удалось|не сохранены|другом устройстве/.test(text));sync.classList.toggle('sync-pending',/ожидают|Сохраняем|сохраняем|Повторяем/.test(text));if(sync.classList.contains('sync-warning'))sync.open=true;};
  const clearTimer=()=>{if(timer!==null){clearTimeout(timer);timer=null;}};
  const retryable=e=>!e.code||e.code==='unavailable'||e.code==='rate';
  function schedule(delay=1000){clearTimer();if(!started||!dirty()||pulling||inFlight||blockedError)return;timer=setTimeout(()=>{timer=null;void saveOnce().catch(()=>{});},delay);}
  const storage=Object.freeze({getItem:key=>memory.get(key)??null,setItem(key,value){const next=String(value);if(memory.get(key)===next)return;memory.set(key,next);if(started&&Object.values(keys).includes(key)){mutations++;queueDraft();if(blockedError?.code==='schema'){blockedError=null;retries=0;}if(!blockedError){note('Изменения ожидают сохранения…');schedule();}}}});
  function snapshot(){return {diary:JSON.parse(storage.getItem(keys.diary)),profile:JSON.parse(storage.getItem(keys.profile)||'null'),startDate:storage.getItem(keys.startDate),...(storage.getItem(keys.reminders)?{reminders:JSON.parse(storage.getItem(keys.reminders))}:{})};}
  // Compare JSON values without treating a different object key order as a conflict.
  function sameSnapshot(a,b){if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sameSnapshot(a[k],b[k]));}
  const recoverySnapshot=()=>started&&dirty()?{revision,workspace:snapshot()}:null;
  const recoveryButton=document.createElement('button');
  recoveryButton.type='button';recoveryButton.textContent='Скачать текущие данные (резервная копия)';
  recoveryButton.onclick=()=>downloadSnapshot();
  actions.append(recoveryButton);
  function downloadSnapshot(){
    if(!started)return;
    bridge.downloadWorkspace({version:1,exportedAt:new Date().toISOString(),workspace:snapshot()});
  }
  const exportButton=document.createElement('button');
  exportButton.type='button';
  exportButton.textContent='Скачать профиль, меню и дневник';
  exportButton.onclick=downloadSnapshot;
  document.querySelector('[data-panel=profile]').append(exportButton);
  // The key stays non-exportable but any script on this origin can use it. Enable only on a trusted device.
  const recoveryBox=document.createElement('div'),recoveryLabel=document.createElement('label'),recoverySwitch=document.createElement('input'),draftStatus=document.createElement('p'),draftList=document.createElement('div');
  recoveryBox.className='crash-recovery';recoverySwitch.type='checkbox';recoverySwitch.id='crashRecovery';recoverySwitch.disabled=true;
  recoveryLabel.append(recoverySwitch,document.createTextNode('Защита от сбоя на этом устройстве'));
  const detail=document.createElement('small');detail.textContent='Только для личного устройства: несохранённые данные шифруются и остаются в браузере до сохранения или удаления. Копии старше 24 часов удаляются при следующем открытии кабинета. Не включайте на общем компьютере.';
  draftStatus.id='crashRecoveryStatus';draftStatus.setAttribute('role','status');draftStatus.setAttribute('aria-live','polite');draftList.id='crashRecoveryList';
  const tabList=document.createElement('div'),tabNote=document.createElement('p');tabList.id='tabRecoveryList';tabNote.id='tabRecoveryStatus';tabNote.setAttribute('role','status');tabNote.setAttribute('aria-live','polite');
  recoveryBox.append(tabNote,tabList,recoveryLabel,detail,draftStatus,draftList);sync.append(recoveryBox);
  let draftStore,draftEnabled=false,draftId,draftKey,draftQueue=Promise.resolve(),draftGeneration=0,draftReady=false,restoring=false,tabExpiryTimer=null;
  function draftNote(message){draftStatus.textContent=message;}
  function queueDraft(){
   if(!draftReady||!draftEnabled||!started)return;
   const generation=++draftGeneration,version=mutations,base=revision,workspace=dirty()?snapshot():null;
   if(workspace)draftNote('Сохраняем локальную копию…');
   draftQueue=draftQueue.catch(()=>{}).then(async()=>{
    if(generation!==draftGeneration||!draftEnabled)return;
    if(!workspace){await draftStore.remove(draftId);if(generation===draftGeneration)draftNote('Защита включена. Несохранённых данных нет.');return;}
    const record=await sealDraft(initial.account,draftId,base,workspace,draftKey);draftKey=record.key;
    if(generation!==draftGeneration||!draftEnabled||version<=savedMutations)return;
    const stored=await draftStore.put(record);
    if(generation===draftGeneration)draftNote(stored?'Локальная копия сохранена.':'Локальное сохранение отключено в другой вкладке.');
   }).catch(()=>{draftNote('Не удалось сохранить локальную копию. Скачайте данные вручную.');sync.open=true;});
  }
  function showTabDrafts(){
   if(tabExpiryTimer!==null){clearTimeout(tabExpiryTimer);tabExpiryTimer=null;}tabList.replaceChildren();let records;try{records=bridge.listTabDrafts?.()||[];}catch{return;}
   for(const record of records){
    // If a committed write was only missing its acknowledgement, no recovery is needed.
    if(initial.workspace&&revision===initial.revision&&sameSnapshot(initial.workspace,record.workspace)){bridge.removeTabDraft(record.id);continue;}
    const box=document.createElement('div'),description=document.createElement('p'),restore=document.createElement('button'),download=document.createElement('button'),discard=document.createElement('button');
    box.className='crash-draft';description.textContent='Временная копия в этой вкладке · '+new Date(record.at).toLocaleTimeString('ru-RU')+(record.revision===revision?'':' · облачная версия уже изменилась');
    restore.type=download.type=discard.type='button';restore.textContent='Восстановить временную копию';download.textContent='Скачать временную копию';discard.textContent='Удалить временную копию';restore.disabled=record.revision!==revision;
    restore.onclick=async()=>{
     if(restoring||dirty()||inFlight||pulling||record.revision!==revision){tabNote.textContent='Сначала завершите текущие изменения. Более свежие облачные данные не перезаписываются.';return;}
     if(!confirm('Сохранить временную копию в облаке? Облачная версия будет заменена только если она не изменилась.'))return;
     restoring=true;const main=document.querySelector('main'),nav=document.querySelector('.ss-nav');main.inert=nav.inert=true;tabNote.textContent='Восстанавливаем временную копию…';
     try{if(!bridge.hasTabDraft(record.id))throw Error('Копия устарела');const result=await bridge.save(record.workspace,record.revision);bridge.removeTabDraft(record.id);bridge.replace({...initial,revision:result.revision,workspace:record.workspace});}
     catch(e){tabNote.textContent=e.code==='conflict'?'Облачные данные изменились. Копию можно скачать, но не перезаписать новые данные.':'Не удалось восстановить временную копию. Проверьте подключение и срок хранения.';if(e.code==='conflict')restore.disabled=true;}
     finally{restoring=false;main.inert=nav.inert=false;}
    };
    download.onclick=()=>{try{if(!bridge.hasTabDraft(record.id)){box.remove();tabNote.textContent='Временная копия устарела.';return;}bridge.downloadWorkspace({version:1,exportedAt:new Date(record.at).toISOString(),workspace:record.workspace});}catch{tabNote.textContent='Не удалось скачать временную копию.';}};
    discard.onclick=()=>{if(!confirm('Удалить временную копию? Облачные данные не изменятся.'))return;try{bridge.removeTabDraft(record.id);showTabDrafts();}catch{tabNote.textContent='Не удалось удалить копию.';}};
    box.append(description,restore,download,discard);tabList.append(box);sync.open=true;
   }
   tabNote.textContent=tabList.children.length?'Найдены временные копии. Они хранятся до 30 минут только в этой вкладке. Если нужно, скачайте их до закрытия страницы.':'';
   if(tabList.children.length)tabExpiryTimer=setTimeout(showTabDrafts,Math.max(1,Math.min(...records.map(r=>r.at+30*60*1000))-Date.now()+1));
  }
  async function showDrafts(){
   draftList.replaceChildren();
   const records=await draftStore.list();
   for(const record of records){
    if(record.id===draftId)continue;
    let workspace;try{workspace=await unsealDraft(record,initial.account);}catch{draftNote('Одна из локальных копий не читается. Её можно удалить отключением защиты.');continue;}
    if(initial.workspace&&revision===initial.revision&&sameSnapshot(initial.workspace,workspace)){await draftStore.remove(record.id);continue;}
    // Prefer the existing opt-in encrypted copy when both sources hold identical data.
    for(const temp of bridge.listTabDrafts?.()||[])if(temp.revision===record.revision&&sameSnapshot(temp.workspace,workspace))bridge.removeTabDraft(temp.id);
    showTabDrafts();
    const box=document.createElement('div'),description=document.createElement('p'),restore=document.createElement('button'),download=document.createElement('button'),discard=document.createElement('button');
    box.className='crash-draft';description.textContent='Несохранённая копия от '+new Date(record.at).toLocaleString('ru-RU')+(record.revision===revision?'':' · облачная версия уже изменилась');
    restore.type=download.type=discard.type='button';restore.textContent='Восстановить и сохранить';download.textContent='Скачать копию';discard.textContent='Удалить копию';
    restore.disabled=record.revision!==revision;
    restore.onclick=async()=>{
     if(restoring||dirty()||inFlight||pulling||record.revision!==revision){draftNote('Сначала завершите текущие изменения. Более свежие облачные данные не перезаписываются.');return;}
     if(!confirm('Сохранить найденную копию в облаке? Текущая облачная версия будет заменена только если она не изменилась.'))return;
     restoring=true;const main=document.querySelector('main'),nav=document.querySelector('.ss-nav');main.inert=nav.inert=true;draftNote('Восстанавливаем копию…');
     try{if(!await draftStore.stillPresent(record.id))throw Error('Копия удалена');const result=await bridge.save(workspace,record.revision);await draftStore.remove(record.id).catch(()=>{});bridge.replace({...initial,revision:result.revision,workspace});}
     catch(e){draftNote(e.code==='conflict'?'Облачные данные изменились. Копия сохранена на устройстве; её можно скачать.':'Не удалось восстановить копию. Она сохранена на устройстве.');if(e.code==='conflict')restore.disabled=true;}
     finally{restoring=false;main.inert=nav.inert=false;}
    };
    download.onclick=async()=>{try{if(!await draftStore.stillPresent(record.id)){box.remove();draftNote('Копия удалена или устарела.');return;}bridge.downloadWorkspace({version:1,exportedAt:new Date(record.at).toISOString(),workspace});}catch{draftNote('Не удалось скачать копию.');}};
    discard.onclick=async()=>{if(!confirm('Удалить эту локальную копию? Облачные данные останутся без изменений.'))return;try{await draftStore.remove(record.id);box.remove();}catch{draftNote('Не удалось удалить копию. Попробуйте снова.');}};
    box.append(description,restore,download,discard);draftList.append(box);sync.open=true;
   }
  }
  async function initRecovery(){
   try{
    if(!root.indexedDB||!crypto.subtle||typeof initial.account!=='string')throw Error('Unavailable');
    draftId=crypto.randomUUID();draftStore=recoveryStore(initial.account);draftEnabled=await draftStore.pref();draftReady=true;
    recoverySwitch.checked=draftEnabled;recoverySwitch.disabled=false;draftNote(draftEnabled?'Защита включена.':'Локальная защита выключена.');
    await showDrafts();if(dirty())queueDraft();
   }catch{draftNote('Локальное хранилище недоступно. Используйте скачивание резервной копии.');recoverySwitch.disabled=true;}
  }
  recoverySwitch.onchange=async()=>{
   const value=recoverySwitch.checked;
   if(!value&&!confirm('Отключить защиту и удалить локальные копии этого аккаунта?')){recoverySwitch.checked=true;return;}
   recoverySwitch.disabled=true;
   try{++draftGeneration;await draftQueue;draftEnabled=await draftStore.enable(value);if(value){draftNote('Защита включена.');queueDraft();await showDrafts();}else{draftList.replaceChildren();draftNote('Локальные копии удалены, защита выключена.');}}
   catch{recoverySwitch.checked=draftEnabled;draftNote('Не удалось изменить настройку.');}
   finally{recoverySwitch.disabled=false;}
  };
  function saveOnce(){
    if(inFlight)return inFlight;
    if(pulling)return Promise.reject(Error('Дождитесь загрузки облачных данных.'));
    if(blockedError)return Promise.reject(blockedError);
    if(!dirty())return Promise.resolve(true);
    clearTimer();const version=mutations,workspace=snapshot();let failed=false;
    note('Сохраняем в облаке…');
    inFlight=(async()=>{
      try{let result;const base=revision;
       try{result=await bridge.save(workspace,base);}catch(e){if(e.code!=='conflict')throw e;
        // A dropped PUT response can leave the exact snapshot in the cloud. Never overwrite on conflict.
        let remote;try{remote=await bridge.pull();}catch{throw e;}if(remote.revision!==base+1||!sameSnapshot(remote.workspace,workspace))throw e;result=remote;
       }
       revision=result.revision;savedMutations=version;retries=0;queueDraft();note(dirty()?'Есть новые изменения, сохраняем…':'Облачные данные сохранены.');return !dirty();}
      catch(e){failed=true;if(retryable(e)){retries++;note('Не удалось сохранить. Изменения пока в этом окне. '+(retries<=3?'Повторяем автоматически…':'Нажмите «Сохранить сейчас».'));}else{blockedError=e;note(e.code==='conflict'?'Данные изменились на другом устройстве. Ваши изменения не перезаписаны. Можно загрузить облачную версию, сохранив временную копию текущих изменений.':e.message+' Изменения пока не сохранены.');}throw e;}
      finally{inFlight=null;if(failed){if(!blockedError&&retries<=3)schedule(2000*2**(retries-1));}else if(dirty())schedule();}
    })();return inFlight;
  }
  async function flush(state){
    if(state!==undefined)storage.setItem(keys.diary,JSON.stringify(state));
    if(blockedError?.code==='conflict')throw blockedError;
    if(blockedError?.code==='schema')blockedError=null;
    retries=0;clearTimer();
    while(dirty()||inFlight){await saveOnce();clearTimer();}
    return true;
  }
  root.SlimSprintWorkspace=Object.freeze({
    storage,dirty,
    notificationInfo:initial.notifications?structuredClone(initial.notifications):null,
    saveNotifications:preferences=>bridge.saveNotifications(preferences),
    healthChanged:changed=>bridge.healthChanged?.(changed),
    start(state){if(started)return;memory.set(keys.diary,JSON.stringify(state));started=true;showTabDrafts();void initRecovery();},
    recoverySnapshot,
    push:flush,
    async pull(){clearTimer();pulling=true;const version=mutations;try{
      // Do not discard writes already in flight; even an error may mean a server commit.
      if(inFlight)await inFlight.catch(()=>{});
      const result=await bridge.pull();
      if(mutations!==version)throw Error('После начала загрузки данные изменились. Повторите операцию.');
      if(result.workspace===null)return false;
      if(dirty()){
       // Retain a temporary account-bound copy even on shared devices with disk recovery off.
       if(!bridge.keepTabDraft?.(recoverySnapshot()))throw Error('Не удалось сохранить временную копию. Скачайте данные перед загрузкой.');
       if(draftReady&&draftEnabled){queueDraft();await draftQueue;if(mutations!==version){queueDraft();throw Error('После начала загрузки данные изменились. Повторите операцию.');}}
      }bridge.replace(result);started=false;return true;
    }finally{pulling=false;if(dirty()&&!blockedError)schedule();}},
    stop(){clearTimer();if(tabExpiryTimer!==null)clearTimeout(tabExpiryTimer);started=false;}
  });
  root.addEventListener('online',()=>{if(dirty()&&!blockedError){retries=0;schedule(0);}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty()&&!blockedError&&!pulling)void saveOnce().catch(()=>{});});

 }catch{
  // The account URL cannot be used directly, and never falls back to anonymous data.
  root.SlimSprintWorkspace=false;
  document.body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'Войдите в личный кабинет, чтобы открыть персональное меню.'}));
 }
})(window);

