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
  const paths={home:'M3 11l9-8 9 8v9h-6v-6H9v6H3z',menu:'M5 4v7m4-7v7M5 8h4M7 11v9M17 4c-3 3-3 7 0 8h2V4zM19 12v8',shopping:'M3 8h18l-2 12H5zM8 8l2-5m6 5-2-5',progress:'M4 20V4m0 16h16M8 15l4-5 4 2 4-6',profile:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2',diary:'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',reminders:'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20h4',tools:'M5 3h14v18H5zM8 7h8M8 12h1m3 0h1m3 0h1M8 16h1m3 0h1m3 0h1'};
  const labels={home:'Сегодня',menu:'Меню',shopping:'Покупки',progress:'Прогресс',profile:'Профиль',diary:'Дневник',reminders:'Напоминания',tools:'Инструменты'};
  for(const key of Object.keys(labels)){const b=nav.querySelector('[data-tab='+key+']'),icon=document.createElement('span');icon.className='nav-icon';icon.setAttribute('aria-hidden','true');const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS('http://www.w3.org/2000/svg','path');svg.setAttribute('viewBox','0 0 24 24');path.setAttribute('d',paths[key]);svg.append(path);icon.append(svg);b.replaceChildren(icon,document.createTextNode(labels[key]));nav.insertBefore(b,nav.querySelector('small'));}
  const sync=document.getElementById('syncControls');document.querySelector('main').insertBefore(sync,document.querySelector('[data-panel=home]'));
  document.getElementById('syncPull').textContent='Загрузить из облака';
  document.getElementById('syncStatus').textContent='Нет несохранённых облачных изменений.';
  document.querySelector('[data-panel=home]>p small').textContent='Дата начала сохраняется вместе с облачными записями.';
  document.querySelector('[data-panel=diary]>small').textContent='Отметки сохраняются в облаке по кнопке сохранения. Они не оценивают качество питания.';

  const memory=new Map(),keys={diary:'slimsprint-dev-diary-v1',profile:'slimsprint-profile-v1',startDate:'slimsprint-start-v1'};
  if(initial.workspace){memory.set(keys.diary,JSON.stringify(initial.workspace.diary));if(initial.workspace.profile)memory.set(keys.profile,JSON.stringify(initial.workspace.profile));memory.set(keys.startDate,initial.workspace.startDate);}
  let revision=initial.revision,mutations=0,savedMutations=0,writes=Promise.resolve();
  const syncStatus=document.getElementById('syncStatus');
  const dirty=()=>mutations!==savedMutations;
  const noteDirty=()=>{syncStatus.textContent='Есть несохранённые изменения. Нажмите «Сохранить в облаке».';};
  const storage=Object.freeze({getItem:key=>memory.get(key)??null,setItem(key,value){const next=String(value);if(memory.get(key)===next)return;memory.set(key,next);if(Object.values(keys).includes(key)){mutations++;noteDirty();}}});
  function snapshot(){return {diary:JSON.parse(storage.getItem(keys.diary)||'{}'),profile:JSON.parse(storage.getItem(keys.profile)||'null'),startDate:storage.getItem(keys.startDate)};}
  root.SlimSprintWorkspace=Object.freeze({storage,dirty,async push(state){const version=mutations,workspace=snapshot();workspace.diary=structuredClone(state);const save=writes.then(async()=>{const result=await bridge.save(workspace,revision);revision=result.revision;savedMutations=version;return mutations===version;});writes=save.catch(()=>{});return save;},async pull(){const version=mutations;await writes;const result=await bridge.pull();if(mutations!==version)throw Error('После начала загрузки данные изменились. Повторите операцию.');if(result.workspace===null)return false;bridge.replace(result);return true;}});
 }catch{
  // The account URL cannot be used directly, and never falls back to anonymous data.
  root.SlimSprintWorkspace=false;
  document.body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'Войдите в личный кабинет, чтобы открыть персональное меню.'}));
 }
})(window);
