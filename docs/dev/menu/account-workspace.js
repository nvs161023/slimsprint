/* Authenticated account workspace uses volatile storage, never the demo's localStorage. */
(function(root){
 'use strict';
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
  const storage=Object.freeze({getItem:key=>memory.get(key)??null,setItem(key,value){const next=String(value);if(memory.get(key)===next)return;memory.set(key,next);if(started&&Object.values(keys).includes(key)){mutations++;if(blockedError?.code==='schema'){blockedError=null;retries=0;}if(!blockedError){note('Изменения ожидают сохранения…');schedule();}}}});
  function snapshot(){return {diary:JSON.parse(storage.getItem(keys.diary)),profile:JSON.parse(storage.getItem(keys.profile)||'null'),startDate:storage.getItem(keys.startDate),...(storage.getItem(keys.reminders)?{reminders:JSON.parse(storage.getItem(keys.reminders))}:{})};}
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
  function saveOnce(){
    if(inFlight)return inFlight;
    if(pulling)return Promise.reject(Error('Дождитесь загрузки облачных данных.'));
    if(blockedError)return Promise.reject(blockedError);
    if(!dirty())return Promise.resolve(true);
    clearTimer();const version=mutations,workspace=snapshot();let failed=false;
    note('Сохраняем в облаке…');
    inFlight=(async()=>{
      try{const result=await bridge.save(workspace,revision);revision=result.revision;savedMutations=version;retries=0;note(dirty()?'Есть новые изменения, сохраняем…':'Облачные данные сохранены.');return !dirty();}
      catch(e){failed=true;if(retryable(e)){retries++;note('Не удалось сохранить. Изменения пока в этом окне. '+(retries<=3?'Повторяем автоматически…':'Нажмите «Сохранить сейчас».'));}else{blockedError=e;note(e.code==='conflict'?'Данные изменились на другом устройстве. Ваши изменения не перезаписаны. Загрузите облачную версию, если готовы отказаться от изменений в этом окне.':e.message+' Изменения пока не сохранены.');}throw e;}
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
    start(state){if(started)return;memory.set(keys.diary,JSON.stringify(state));started=true;},
    push:flush,
    async pull(){clearTimer();pulling=true;const version=mutations;try{
      // Do not discard writes already in flight; even an error may mean a server commit.
      if(inFlight)await inFlight.catch(()=>{});
      const result=await bridge.pull();
      if(mutations!==version)throw Error('После начала загрузки данные изменились. Повторите операцию.');
      if(result.workspace===null)return false;
      bridge.replace(result);started=false;return true;
    }finally{pulling=false;if(dirty()&&!blockedError)schedule();}},
    stop(){clearTimer();started=false;}
  });
  root.addEventListener('online',()=>{if(dirty()&&!blockedError){retries=0;schedule(0);}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty()&&!blockedError&&!pulling)void saveOnce().catch(()=>{});});

 }catch{
  // The account URL cannot be used directly, and never falls back to anonymous data.
  root.SlimSprintWorkspace=false;
  document.body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'Войдите в личный кабинет, чтобы открыть персональное меню.'}));
 }
})(window);

