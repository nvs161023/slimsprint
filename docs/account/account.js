'use strict';
(() => {
 const $=id=>document.getElementById(id), status=text=>{$('status').textContent=text;};
 let account=null,epoch=0,frame=null,initial=null,link=null,busy=false,sessionPending=true,linkNotice=null,sessionRequest=0,sessionInFlight=null,frameTimer=null,pendingLaunch=null;
 let sessionChannel;try{sessionChannel=new BroadcastChannel('slimsprint-account-session-v1')}catch{}
 const announceSessionChange=()=>sessionChannel?.postMessage('changed');
 const messages={email:'Проверьте адрес электронной почты.',password:'Используйте пароль из 12–128 символов.',invalid_link:'Ссылка недействительна или истекла. Запросите новую.',credentials:'Неверная почта или пароль. Подтвердите адрес, если ещё не сделали этого.',rate:'Слишком много попыток. Попробуйте позже.',auth:'Сессия истекла. Войдите снова.',account_changed:'Аккаунт изменился в другой вкладке. Войдите в нужный аккаунт.',conflict:'Данные изменились на другом устройстве. Загрузите актуальную версию перед сохранением.',history_protected:'Изменение затрагивает сохранённую историю. Загрузите актуальное меню и измените только будущие блюда.',access:'Доступ к марафону не активирован.',schema:'Не удалось проверить данные. Обновите профиль и меню.',name:'Проверьте имя.',payment_ack:'Сначала ознакомьтесь с предупреждением.',payment_already_paid:'Тестовая оплата уже подтверждена.',payment_unavailable:'Оплата временно недоступна.',unavailable:'Сервис временно недоступен. Попробуйте позже.'};
 // A payment return URL is navigation only, never evidence of receipt.
 // Remove callback-like query values from the address bar; session is authoritative.
 const returnQuery=new URLSearchParams(location.search);
 if(returnQuery.has('InvId')&&returnQuery.has('OutSum'))history.replaceState(null,'',location.pathname+location.hash);
 const value=window.SLIMSPRINT_ACCOUNT_API;
 let endpoint;
 try{if(!value)throw Error();const u=new URL(value,location.origin);if(u.origin!==location.origin&&(u.protocol!=='https:'||!u.hostname.endsWith('.slimsprint.ru'))||u.username||u.password||u.search||u.hash)throw Error();endpoint=u.href.replace(/\/$/,'');}catch{status('Личный кабинет пока не подключён к серверу.');}
 function error(text,code){return Object.assign(Error(text),{code});}
 async function request(path,method='GET',body,expected,signal){
  const headers={'X-SS-Request':'1',...(body?{'Content-Type':'application/json'}:{}),...(expected?{'X-SS-Account':expected}:{})};
  // Normalize transport errors and support browsers without AbortSignal.timeout.
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
  const abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  try{
   let response;try{response=await fetch(endpoint+path,{method,headers,body:body&&JSON.stringify(body),credentials:'include',cache:'no-store',signal:controller.signal});}catch{throw error(messages.unavailable,'unavailable');}
   let data;try{data=await response.json();}catch{throw error(messages.unavailable,'unavailable');}
   if(!data||typeof data!=='object')throw error(messages.unavailable,'unavailable');
   if(!response.ok){const code=typeof data.error==='string'?data.error:'unavailable';throw error(Object.hasOwn(messages,code)?messages[code]:messages.unavailable,code);}
   return data;
  }finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
 }
 const helpDialog=$('helpDialog'),helpSearch=$('helpSearch');let helpTrigger=null;
 function filterHelp(){
  const normalize=text=>String(text).toLocaleLowerCase('ru').replace(/ё/g,'е');
  const words=normalize(helpSearch.value).trim().split(/\s+/).filter(Boolean);let count=0;
  for(const group of document.querySelectorAll('#helpFaq .help-group')){
   let visible=0;for(const item of group.querySelectorAll('[data-help-item]')){const show=words.every(word=>normalize(item.textContent).includes(word));item.hidden=!show;item.open=!!words.length&&show;if(show)visible++;}
   group.hidden=!visible;count+=visible;
  }
  $('helpResults').textContent=words.length?'Найдено: '+count:'Всего вопросов: '+count;$('helpEmpty').hidden=!!count;$('clearHelpSearch').disabled=!words.length;
 }
 function showHelp(trigger){if(helpDialog.open)return;helpTrigger=trigger;helpSearch.value='';filterHelp();helpDialog.showModal();$('closeHelp').focus();}
 if(helpDialog&&helpSearch){
 $('openHelp').onclick=()=>showHelp($('openHelp'));$('workspaceHelp').onclick=()=>showHelp($('workspaceHelp'));$('closeHelp').onclick=()=>helpDialog.close();
 helpSearch.addEventListener('input',filterHelp);$('clearHelpSearch').onclick=()=>{helpSearch.value='';filterHelp();helpSearch.focus();};
 helpDialog.addEventListener('close',()=>{if(helpTrigger?.isConnected&&helpTrigger.getClientRects().length)helpTrigger.focus();helpTrigger=null;});
 }
 function downloadJSON(data,filename){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=filename;link.hidden=true;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30_000);
 }
 // A reminder link opens a minimal, session-independent view. No request on load.
 const quickFragment=new URLSearchParams(location.hash.slice(1));
 if(quickFragment.get('action')==='meal-reminder'){
  const token=quickFragment.get('token')||'';
  history.replaceState(null,'',location.pathname+location.search);
  for(const id of ['entry','signed','lockedAccess','features','workspacePanel','status'])$(id).hidden=true;
  document.querySelector('.intro').hidden=true;
  $('quickMeal').hidden=false;
  const button=$('quickConfirm'),title=$('quickTitle'),message=$('quickText');
  if(!endpoint||!/^[A-Za-z0-9_-]{43}$/.test(token)){title.textContent='Ссылка недействительна';message.textContent='Откройте личный кабинет, чтобы добавить отметку.';button.hidden=true;return;}
  button.onclick=async()=>{
   if(button.disabled)return;button.disabled=true;message.textContent='Сохраняем отметку…';
   try{const r=await request('/verify','POST',{action:'meal-reminder',token});if(r.ok!==true)throw error(messages.unavailable,'unavailable');
    title.textContent=r.already?'Ссылка уже использована':'✓ Отметка сохранена';message.textContent=r.already?'Этот приём уже был отмечен. Повторно данные не изменены.':'Отметка добавлена в дневник. Можно закрыть страницу.';button.hidden=true;
   }catch(e){title.textContent='Не удалось сохранить отметку';message.textContent=e.code==='portion_unavailable'?'Порции уже отмечены или списаны. Проверьте дневник.':e.code==='invalid_link'?'Ссылка истекла, уже использована или меню изменилось. Откройте личный кабинет.':'Проверьте отметку в личном кабинете или попробуйте ещё раз.';if(['invalid_link','portion_unavailable'].includes(e.code))button.hidden=true;
   }finally{button.disabled=false;}
  };
  return;
 }
 // Temporary recovery lives only in this page's memory, scoped to a verified account.
 // It is neither localStorage nor a way to reopen a protected workspace without signing in.
 const tabDrafts=new Map(),TAB_DRAFT_TTL=30*60*1000;let draftSequence=0;
 function listTabDrafts(id){const now=Date.now();for(const [key,item] of tabDrafts)if(now-item.at>=TAB_DRAFT_TTL)tabDrafts.delete(key);return [...tabDrafts.values()].filter(item=>item.account===id);}
 function rememberTabDraft(id,snapshot){
  if(!id||!snapshot||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<0||!snapshot.workspace?.diary||!snapshot.workspace.startDate)return false;
  const existing=listTabDrafts(id).find(item=>item.revision===snapshot.revision&&JSON.stringify(item.workspace)===JSON.stringify(snapshot.workspace));if(existing)return true;
  const key='tab-'+(++draftSequence),record={id:key,account:id,at:Date.now(),revision:snapshot.revision,workspace:structuredClone(snapshot.workspace)};tabDrafts.set(key,record);setTimeout(()=>tabDrafts.delete(key),TAB_DRAFT_TTL);return true;
 }
 function captureFrame(){try{return !!account&&rememberTabDraft(account.id,frame?.contentWindow?.SlimSprintWorkspace?.recoverySnapshot?.());}catch{return false;}}
 function forgetTabDrafts(id){for(const [key,item] of tabDrafts)if(item.account===id)tabDrafts.delete(key);}
 const recoveryMessage=kept=>kept?' Несохранённая копия доступна в этой вкладке до 30 минут с момента создания. Войдите в тот же аккаунт. Не закрывайте и не обновляйте страницу.':'';
 function workspaceDirty(){try{return !!frame?.contentWindow?.SlimSprintWorkspace?.dirty?.()}catch{return false}}
 async function allowClose(){if(!workspaceDirty())return true;const current=frame;try{await current.contentWindow.SlimSprintWorkspace.push();return current===frame&&!workspaceDirty();}catch(e){return current===frame&&confirm('Не удалось сохранить изменения в облаке. Закрыть кабинет? При закрытии кабинета останется временная копия в этой вкладке. При выходе из аккаунта или закрытии страницы она может быть потеряна.');}}
 window.addEventListener('beforeunload',e=>{listTabDrafts(null);if(workspaceDirty()||tabDrafts.size){e.preventDefault();e.returnValue='';}});
 let healthChanged=false;
 function updateHealthGate(){const ok=$('workspaceHealthAck').checked;$('openWorkspace').disabled=!account?.workspaceAllowed||!ok;$('workspaceHealthWarning').hidden=ok;$('healthConfirmed').hidden=!ok;}
 function resetHealthGate(){healthChanged=false;$('workspaceHealthAck').checked=false;$('paymentHealthAck').checked=false;updateHealthGate();}
 $('workspaceHealthAck').addEventListener('change',updateHealthGate);$('recheckHealth').onclick=resetHealthGate;resetHealthGate();
 function launchStatus(text){const note=$('workspaceLaunchStatus');if(note)note.textContent=text;}
 function finishLaunch(launch){if(pendingLaunch!==launch)return;clearTimeout(launch.timer);pendingLaunch=null;const cancel=$('cancelWorkspaceLaunch');cancel.hidden=true;cancel.disabled=true;}
 function cancelLaunch(){const launch=pendingLaunch;if(!launch)return;finishLaunch(launch);launch.controller.abort();}
 $('cancelWorkspaceLaunch').onclick=()=>{if(!pendingLaunch)return;pendingLaunch.userCancelled=true;cancelLaunch();launchStatus('Открытие отменено. Вы можете попробовать снова.');};
 function clearFrameTimer(){if(frameTimer!==null){clearTimeout(frameTimer);frameTimer=null;}}
 function frameLoading(current,loading){
  if(current!==frame)return;
  $('frameHost').setAttribute('aria-busy',String(loading));if($('workspaceLoading'))$('workspaceLoading').hidden=!loading;current.inert=loading;
 }
 function focusAccount(){setTimeout(()=>{if(!account||frame||helpDialog?.open)return;const target=account.workspaceAllowed&&$('workspaceHealthAck').checked?$('openWorkspace'):$('profileForm').elements.name;target?.focus?.({preventScroll:false});},0);}
 function frameFailed(current){
  if(current!==frame)return;const kept=closeFrame(false,true),message='Не удалось загрузить интерфейс кабинета. Проверьте подключение и откройте кабинет снова.'+recoveryMessage(kept);
  launchStatus(message);status(message);focusAccount();
 }
 function watchFrame(current){
  clearFrameTimer();frameLoading(current,true);frameTimer=setTimeout(()=>frameFailed(current),25000);
 }
 function checkFrameReady(current){
  if(current!==frame)return;
  try{
   const child=current.contentWindow;if(child.location.href==='about:blank')return;
   const doc=child.document,root=doc.documentElement;
   // The stage bootstrap may still be loading ordered public dependencies. The existing timer remains active.
   if(root.dataset.workspaceLoading==='true')return;
   const ready=!!child.SlimSprintWorkspace&&root.classList.contains('account-mode')&&doc.querySelector('main')&&!doc.querySelector('main').hidden&&doc.querySelector('.ss-nav')&&!doc.querySelector('.ss-nav').hidden&&(root.dataset.workspaceProtocol!=='2'||root.dataset.workspaceReady==='true');
   if(!ready){frameFailed(current);return;}
   clearFrameTimer();frameLoading(current,false);status('Личный кабинет открыт.');launchStatus('');
  }catch{frameFailed(current);}
 }
 window.addEventListener('message',e=>{if(frame&&e.origin===location.origin&&e.source===frame.contentWindow&&e.data==='slimsprint-workspace-ready-v2')checkFrameReady(frame);});
 function closeFrame(reset=true,preserve=false){cancelLaunch();clearFrameTimer();$('frameHost').setAttribute('aria-busy','false');if($('workspaceLoading'))$('workspaceLoading').hidden=true;const kept=preserve&&captureFrame();try{frame?.contentWindow?.SlimSprintWorkspace?.stop?.()}catch{}frame?.remove();frame=null;initial=null;$('workspacePanel').hidden=true;document.body.classList.remove('workspace-open');if(reset||healthChanged)resetHealthGate();return kept;}
 function invalidate(preserve=true){epoch++;sessionRequest++;sessionPending=false;const kept=closeFrame(true,preserve);account=null;renderTestPayment();renderLivePayment();document.body.classList.remove('authenticated');$('signed').hidden=true;$('openWorkspace').hidden=true;$('features').hidden=false;$('accessStatus').textContent='Войдите, чтобы проверить доступ.'; $('signedEmail').textContent='';$('profileForm').reset();if($('accountData')){$('accountData').open=false;$('accountDataStatus').textContent='';}launchStatus('');return kept;}
 if(sessionChannel)sessionChannel.onmessage=()=>{if(account){const kept=invalidate();showForm('login');status(messages.account_changed+recoveryMessage(kept));}};
 function showForm(name){$('entry').hidden=false;$('forgotTab').hidden=name!=='login';document.querySelector('.tabs').hidden=name==='link';for(const f of ['login','register','forgot','link']){$(f+'Form').hidden=f!==name;if(f!=='link')$(f+'Tab').setAttribute('aria-current',String(f===name));}if(name!=='link')link=null;}
 function renderTestPayment(){
  const p=account?.testPayment,panel=$('testPaymentPanel'),button=$('testPaymentStart'),ack=$('testPaymentAck');
  const available=account?.demo===true&&p?.available===true&&p?.warningVersion==='payment-warning-v1'&&p?.amount===79900&&['none','pending','paid'].includes(p.status);
  panel.hidden=!available;
  if(!available){ack.checked=false;button.disabled=true;$('testPaymentStatus').textContent='';return;}
  ack.disabled=p.status==='paid';button.disabled=busy||p.status==='paid'||!ack.checked;
  button.textContent=p.status==='pending'?'Продолжить тестовую оплату':'Перейти к тестовой оплате';
  $('testPaymentStatus').textContent=p.status==='paid'?'✓ Тестовый платёж подтверждён сервером. Реальный доступ не изменён.':p.status==='pending'?'Счёт создан. Ожидается подтверждение от Robokassa. Никаких списаний.':'Можно проверить оформление и подтверждение тестового платежа.';
 }
 $('testPaymentAck').addEventListener('change',renderTestPayment);
 $('testPaymentRefresh').onclick=()=>refreshSession();
 $('testPaymentStart').onclick=()=>action(async()=>{
  const id=account?.id,generation=epoch;
  if(!id||!account.demo||account.testPayment?.available!==true||!$('testPaymentAck').checked)return;
  const r=await request('/payment/checkout','POST',{warningVersion:'payment-warning-v1',acknowledged:true},id);
  if(account?.id!==id||epoch!==generation||r.account!==id)throw error(messages.account_changed,'account_changed');
  let u;try{u=new URL(r.url);}catch{throw error(messages.payment_unavailable,'payment_unavailable');}
  if(r.test!==true||!/^\d{1,19}$/.test(String(r.invoice))||u.origin!=='https://auth.robokassa.ru'||u.pathname!=='/Merchant/Index.aspx'||u.username||u.password||u.hash||u.searchParams.getAll('IsTest').join(',')!=='1'||u.searchParams.getAll('OutSum').join(',')!=='799.00'||u.searchParams.getAll('InvId').join(',')!==r.invoice)
   throw error(messages.payment_unavailable,'payment_unavailable');
  account.testPayment={...account.testPayment,status:'pending',invoice:r.invoice};$('testPaymentAck').checked=false;renderTestPayment();
  location.assign(u.href);
 });
 const liveDate=value=>Number.isSafeInteger(value)&&value>0?new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Moscow'}).format(new Date(value)):'';
 let liveIntent=null;
 function renderLivePayment(){
  const p=account?.livePayment,panel=$('livePaymentPanel'),button=$('livePaymentStart'),ack=$('livePaymentAck');
  const present=location.origin==='https://slimsprint.ru'&&account?.demo===false&&p?.amount===79900&&p?.warningVersion==='live-payment-v1'&&['none','pending','paid','closed'].includes(p.status);
  panel.hidden=!present;
  if(!present){ack.checked=false;button.disabled=true;liveIntent=null;$('livePaymentActionStatus').textContent='';return;}
  $('lockedAccess').hidden=true;
  const history=Array.isArray(p.history)?p.history.filter(o=>/^\d{1,19}$/.test(o.invoice)&&o.amount===79900&&liveDate(o.paidAt)):[],list=$('liveHistoryList');
  const validRefund=o=>Number.isSafeInteger(o.refundedAmount)&&o.refundedAmount>0&&o.refundedAmount<=o.amount;
  const lastTerminated=history[0]?.terminated===true&&validRefund(history[0]);
  const identity=account.id+':'+String(p.previousPaidInvoice)+':'+String(p.invoice)+':'+p.status+':'+history.map(o=>o.invoice+':'+(validRefund(o)?o.refundedAmount:0)+':'+String(o.terminated===true)).join(',');
  if(liveIntent!==identity){ack.checked=false;liveIntent=identity;$('livePaymentActionStatus').textContent='';}
  const active=account.workspaceAllowed===true,until=liveDate(account.accessUntil),state=$('livePaymentState'),title=$('livePaymentStateTitle'),copy=$('livePaymentStateCopy');
  state.dataset.state=p.status;
  $('livePaymentBadge').textContent=active?'Доступ активен':'30 дней';
  title.textContent=p.status==='pending'?'Ожидаем подтверждение оплаты':p.status==='closed'?'Предыдущий счёт закрыт':active?'Доступ активен':lastTerminated?'Доступ по заказу прекращён':p.status==='paid'?'Срок доступа закончился':'Доступ ещё не оформлен';
  copy.textContent=p.status==='pending'?'Если вы уже оплатили, не повторяйте оплату. Проверьте статус. Если платёж отменён или не проходит, напишите в поддержку и укажите номер счёта. '+(/^\d{1,19}$/.test(p.invoice)?'Счёт № '+p.invoice+'. ':'')+(active&&until?'Текущий доступ до '+until+'.':''):p.status==='closed'?('Предыдущая попытка закрыта после сверки. '+(/^\d{1,19}$/.test(p.invoice)?'Счёт № '+p.invoice+'. ':'')+(p.available?'Можно начать новую оплату. ':'')+(active&&until?'Текущий доступ до '+until+'.':'')):active?'Ваш доступ до '+until+'. При продлении добавятся 30 дней.':lastTerminated?'Возврат по последнему заказу подтверждён. Подробнее — в истории платежей.':p.status==='paid'?'Можно оформить следующие 30 дней.':'Оплата подтверждается сервером, после чего доступ откроется автоматически.';
  if(!p.available&&p.status!=='pending')copy.textContent+=' Новые платежи пока недоступны.';
  const showOffer=p.available===true&&p.status!=='pending';
  $('liveOfferKicker').textContent=showOffer?'Стартовое предложение':'Стоимость доступа';
  $('liveSavings').hidden=!showOffer;
  $('liveRegular').hidden=!showOffer;
  $('livePaymentControls').hidden=p.available!==true;
  button.textContent=busy?'Подождите…':p.status==='pending'?'Продолжить текущий платёж':p.status==='closed'?'Начать новую оплату · 799 ₽':active?'Продлить на 30 дней · 799 ₽':'Получить доступ за 799 ₽ →';
  button.disabled=busy||p.available!==true||!ack.checked;
  $('livePaymentRefresh').disabled=busy;
  const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:n%100?2:0,maximumFractionDigits:2}).format(n/100);
  list.replaceChildren();
  for(const o of history){
   const li=document.createElement('li'),head=document.createElement('div'),date=document.createElement('span'),badge=document.createElement('span'),detail=document.createElement('p');
   const hasRefund=validRefund(o),closed=hasRefund&&o.terminated===true;
   head.className='live-history-head';date.textContent=liveDate(o.paidAt)+' · '+money(o.amount);
   badge.className='live-history-badge'+(hasRefund?' live-history-refund':'');
   badge.textContent=hasRefund?(o.refundedAmount===o.amount?'Возврат':'Частичный возврат'):'Оплачено';
   head.append(date,badge);detail.className='live-history-detail';detail.textContent='Заказ № '+o.invoice;li.append(head,detail);
   if(hasRefund){
    const info=document.createElement('p');info.className='live-history-detail';
    info.textContent='Возвращено '+money(o.refundedAmount)+(liveDate(o.lastRefundAt)?' · '+liveDate(o.lastRefundAt):'')+'. '+(closed?'Доступ по этому заказу прекращён.':'Возврат не изменил срок доступа по этому заказу.');
    li.append(info);
   }
   list.append(li);
  }
  $('liveHistory').hidden=!history.length;
 }
 $('livePaymentAck').addEventListener('change',renderLivePayment);
 $('livePaymentRefresh').onclick=()=>refreshSession();
 $('livePaymentStart').onclick=()=>action(async()=>{
  const id=account?.id,generation=epoch,p=account?.livePayment;
  if(location.origin!=='https://slimsprint.ru'||!id||account.demo||p?.available!==true||!$('livePaymentAck').checked)return;
  $('livePaymentStart').textContent='Готовим безопасный переход…';$('livePaymentActionStatus').textContent='Готовим счёт. Не закрывайте страницу.';
  try{const r=await request('/payment/checkout','POST',{warningVersion:'live-payment-v1',acknowledged:true,previousPaidInvoice:p.previousPaidInvoice,previousInvoice:p.invoice},id);
  if(account?.id!==id||epoch!==generation||r.account!==id)throw error(messages.account_changed,'account_changed');
  let u;try{u=new URL(r.url);}catch{throw error(messages.payment_unavailable,'payment_unavailable');}
  if(r.test!==false||!/^\d{1,19}$/.test(r.invoice)||u.origin!=='https://auth.robokassa.ru'||u.pathname!=='/Merchant/Index.aspx'||u.username||u.password||u.hash||
   u.searchParams.getAll('IsTest').join(',')!=='0'||u.searchParams.getAll('OutSum').join(',')!=='799.00'||u.searchParams.getAll('InvId').join(',')!==r.invoice)
   throw error(messages.payment_unavailable,'payment_unavailable');
  account.livePayment={...p,status:'pending',invoice:r.invoice};$('livePaymentAck').checked=false;renderLivePayment();location.assign(u.href);
  }catch(e){if(account?.id===id&&epoch===generation){$('livePaymentActionStatus').textContent=e.code==='conflict'?'Статус изменился. Нажмите «Проверить статус», прежде чем повторить оплату.':'Не удалось открыть оплату. Проверьте статус перед повторной попыткой.';$('livePaymentAck').checked=false;}throw e;}
 });
 function applyAccess(allowed,demo=account?.demo){
  if(!account)return false;const wasAllowed=account.workspaceAllowed;let kept=false;
  if(!allowed&&(wasAllowed||frame))kept=closeFrame(true,true);
  account.workspaceAllowed=!!allowed;account.demo=!!demo;
  $('workspaceLaunch').hidden=!allowed;$('lockedAccess').hidden=!!allowed;$('openWorkspace').hidden=!allowed;$('features').hidden=!!allowed;$('demo').hidden=!demo;$('accessStatus').textContent=allowed?(demo?'Доступ на тестовом стенде':'Доступ активен'):'Доступ к марафону не активен.';
  if(!allowed)launchStatus('');updateHealthGate();return kept;
 }
 function setAccount(next){if(!next||typeof next.id!=='string'||typeof next.email!=='string')throw error(messages.unavailable,'unavailable');if(account&&account.id!==next.id)invalidate();account=next;sessionPending=false;const passwordField=$('loginForm').elements.password;if(passwordField)passwordField.value='';document.body.classList.add('authenticated');$('accountGreeting').textContent=next.name?'Здравствуйте, '+next.name+'!':'Добро пожаловать!';$('entry').hidden=true;$('signed').hidden=false;$('signedEmail').textContent=next.email;$('profileForm').elements.name.value=next.name||'';applyAccess(next.workspaceAllowed,next.demo);renderTestPayment();renderLivePayment();}
 function lost(e){let kept=false;if(e.code==='access'&&account){kept=applyAccess(false);focusAccount();}else if(['auth','account_changed'].includes(e.code)){kept=invalidate();showForm('login');}status(e.message+recoveryMessage(kept));}
 function snapshotError(e,id,generation,f){if(account?.id===id&&epoch===generation&&frame?.contentWindow===f&&['auth','account_changed','access'].includes(e.code))lost(e);throw e;}
 function bound(id,generation,f){if(!account||account.id!==id||epoch!==generation||!frame||frame.contentWindow!==f)throw error('Аккаунт изменился. Откройте личное меню снова.','account_changed');}
 function checkWorkspace(r,id){if(r.account!==id||!Number.isSafeInteger(r.revision)||r.revision<0||!('workspace'in r))throw error(messages.account_changed,'account_changed');return r;}
 function canOpenWorkspace(f){return !!(frame&&frame.contentWindow===f&&account?.workspaceAllowed&&initial&&$('workspaceHealthAck').checked);}
 Object.defineProperty(window,'SlimSprintAccountBridge',{configurable:false,writable:false,value:Object.freeze({
  canOpen(f){return canOpenWorkspace(f);},
  open(f){if(!canOpenWorkspace(f))throw error(messages.auth,'auth');const id=account.id,generation=epoch;bound(id,generation,f);
   return Object.freeze({initial:structuredClone(initial),
    async pull(){bound(id,generation,f);try{const r=checkWorkspace(await request('/workspace','GET',undefined,id),id);bound(id,generation,f);return r;}catch(e){return snapshotError(e,id,generation,f)}},
    async save(workspace,revision){bound(id,generation,f);try{const r=await request('/workspace','PUT',{account:id,workspace,revision},id);bound(id,generation,f);if(r.account!==id||r.revision!==revision+1)throw error(messages.account_changed,'account_changed');return r;}catch(e){return snapshotError(e,id,generation,f)}},
    async saveNotifications(notifications){bound(id,generation,f);try{const r=await request('/workspace','PUT',{account:id,notifications},id);bound(id,generation,f);if(r.account!==id||r.preferences?.revision!==notifications.revision+1)throw error(messages.account_changed,'account_changed');return r.preferences;}catch(e){return snapshotError(e,id,generation,f)}},
    listTabDrafts(){bound(id,generation,f);return structuredClone(listTabDrafts(id));},
    keepTabDraft(snapshot){bound(id,generation,f);return rememberTabDraft(id,snapshot);},
    hasTabDraft(key){bound(id,generation,f);return listTabDrafts(id).some(item=>item.id===key);},
    removeTabDraft(key){bound(id,generation,f);if(listTabDrafts(id).some(item=>item.id===key))tabDrafts.delete(key);},
    downloadWorkspace(data){
     bound(id,generation,f);
     downloadJSON(data,'SlimSprint-'+data.exportedAt.slice(0,10)+'.json');
    },
    healthChanged(changed){bound(id,generation,f);healthChanged=changed===true;},
    replace(result){bound(id,generation,f);if(healthChanged)throw Error('Для указанных условий автоматическая программа не предусмотрена. Закройте кабинет и обратитесь к специалисту.');initial=structuredClone(checkWorkspace(result,id));watchFrame(frame);frame.contentWindow.location.reload();}
   });
  }
 })});
 async function refreshSession(initialCheck=false){
  if(!endpoint||busy||sessionInFlight===sessionRequest)return;const generation=epoch,sequence=++sessionRequest,expected=account?.id,resolving=initialCheck||sessionPending;sessionInFlight=sequence;
  try{const r=await request('/session');if(generation!==epoch||sequence!==sessionRequest||busy)return;
   if(!r.account||typeof r.account.id!=='string'||typeof r.account.email!=='string')throw error(messages.unavailable,'unavailable');
   sessionPending=false;
   if(expected&&expected!==r.account.id){const kept=invalidate();showForm('login');status(messages.account_changed+recoveryMessage(kept));return;}
   if(resolving){if(!link){setAccount(r.account);status(linkNotice||'Вы вошли в личный кабинет.');linkNotice=null;}}
   else if(account){const before=account.workspaceAllowed,kept=applyAccess(r.account.workspaceAllowed,r.account.demo);account.accessUntil=r.account.accessUntil;account.testPayment=r.account.testPayment;account.livePayment=r.account.livePayment;renderTestPayment();renderLivePayment();if(before&&!r.account.workspaceAllowed){status(messages.access+recoveryMessage(kept));focusAccount();}else if(!before&&r.account.workspaceAllowed)status('Доступ к кабинету восстановлен.');}
  }catch(e){if(generation!==epoch||sequence!==sessionRequest||busy)return;if(e.code==='auth'){sessionPending=false;if(account){const kept=invalidate();showForm('login');status(messages.auth+recoveryMessage(kept));}else if(initialCheck){if($('entry').hidden)showForm(link?'link':'login');status(linkNotice||'Войдите или создайте аккаунт.');linkNotice=null;}else if(resolving&&!link){status(linkNotice||'Подключение восстановлено. Войдите или создайте аккаунт.');linkNotice=null;}}else if(resolving){sessionPending=true;if(initialCheck&&$('entry').hidden)showForm(link?'link':'login');status(linkNotice?linkNotice+' '+messages.unavailable:messages.unavailable);}else if(account){status('Не удалось проверить сессию. Проверьте подключение к интернету.');}}finally{if(sessionInFlight===sequence)sessionInFlight=null;}
 }
 async function action(fn){if(busy)return;busy=true;sessionRequest++;linkNotice=null;const controls=Array.from(document.querySelectorAll('button:not(:disabled):not(#openHelp):not(#workspaceHelp):not(#closeHelp):not(#clearHelpSearch)'));controls.forEach(b=>b.disabled=true);try{await fn();}catch(e){lost(e);}finally{busy=false;controls.forEach(b=>b.disabled=false);updateHealthGate();renderTestPayment();renderLivePayment();}}
 for(const name of ['login','register','forgot'])$(name+'Tab').onclick=()=>showForm(name);
 for(const toggle of document.querySelectorAll('.password-toggle'))toggle.onclick=()=>{const input=toggle.previousElementSibling,show=input.type==='password';input.type=show?'text':'password';toggle.textContent=show?'Скрыть':'Показать';toggle.setAttribute('aria-pressed',String(show));toggle.setAttribute('aria-label',show?'Скрыть пароль':'Показать пароль');};
 $('loginForm').onsubmit=e=>{e.preventDefault();const fields=e.currentTarget.elements,email=fields.email.value,password=fields.password.value;fields.password.value='';action(async()=>{const r=await request('/login','POST',{email,password});invalidate();setAccount(r.account);announceSessionChange();status('Вы вошли в личный кабинет.');});};
 for(const name of ['register','forgot'])$(name+'Form').onsubmit=e=>{e.preventDefault();const email=e.currentTarget.elements.email.value;action(async()=>{await request('/'+name,'POST',{email});status('Если адрес подходит для этой операции, мы отправили письмо. Проверьте также папку «Спам».');showForm('login');});};
 $('linkForm').onsubmit=e=>{e.preventDefault();const fields=e.currentTarget.elements,password=fields.password.value,repeat=fields.repeat.value,challenge=link;fields.password.value='';fields.repeat.value='';if(password!==repeat){status('Пароли не совпадают.');return;}if(!challenge){status(messages.invalid_link);return;}action(async()=>{await request('/'+challenge.action,'POST',{email:challenge.email,token:challenge.token,password});invalidate();announceSessionChange();showForm('login');status('Пароль сохранён. Теперь войдите в аккаунт.');});};
 $('logout').onclick=()=>action(async()=>{if(!account||!await allowClose())return;const id=account.id;if(listTabDrafts(id).length&&!confirm('В этой вкладке есть временные несохранённые копии. При выходе они будут удалены. Выйти?'))return;closeFrame();await request('/logout','POST',{},id);forgetTabDrafts(id);invalidate(false);announceSessionChange();showForm('login');status('Вы вышли из аккаунта.');});
 $('profileForm').onsubmit=e=>{e.preventDefault();const name=e.currentTarget.elements.name.value;action(async()=>{const id=account.id,g=epoch,r=await request('/profile','PUT',{name},id);if(g!==epoch||r.account.id!==id)throw error(messages.account_changed,'account_changed');setAccount(r.account);status('Профиль сохранён.');});};
 if($('downloadAccountData'))$('downloadAccountData').onclick=()=>action(async()=>{
  if(!account)return;const id=account.id,generation=epoch,same=()=>account?.id===id&&epoch===generation,note=$('accountDataStatus');
  note.textContent='Готовим файл…';
  try{
   const fresh=(await request('/session','GET',undefined,id)).account;if(!same())return;
   if(fresh?.id!==id||typeof fresh.email!=='string')throw error(messages.account_changed,'account_changed');
   let workspace=null,workspaceStatus='not_available',notificationPreferences;
   if(fresh.workspaceAllowed){
    try{const remote=checkWorkspace(await request('/workspace','GET',undefined,id),id);if(!same())return;workspace=remote.workspace;workspaceStatus=workspace===null?'empty':'saved';notificationPreferences=remote.notifications?.preferences;}
    catch(e){if(!same())return;if(e.code!=='access')throw e;}
   }
   const verified=(await request('/session','GET',undefined,id)).account;if(!same())return;
   if(verified?.id!==id||typeof verified.email!=='string')throw error(messages.account_changed,'account_changed');
   if(!verified.workspaceAllowed){workspace=null;workspaceStatus='not_available';notificationPreferences=undefined;}
   const exportedAt=new Date().toISOString();
   downloadJSON({version:1,exportedAt,scope:'account-and-accessible-saved-workspace',account:{email:verified.email,name:verified.name||'',workspaceAllowed:!!verified.workspaceAllowed,demo:!!verified.demo,accessUntil:verified.accessUntil??null},workspaceStatus,workspace,...(notificationPreferences?{notificationPreferences}:{})},'SlimSprint-account-'+exportedAt.slice(0,10)+'.json');
   note.textContent=workspaceStatus==='not_available'?'Файл аккаунта подготовлен. Данные закрытого кабинета можно запросить у оператора.':'Файл подготовлен. Проверьте загрузки браузера.';
  }catch(e){if(!same())return;note.textContent=e.message;if(['auth','account_changed'].includes(e.code))lost(e);}
 });
 $('openWorkspace').onclick=()=>action(async()=>{
  if(!account?.workspaceAllowed||!$('workspaceHealthAck').checked||!await allowClose())return;const id=account.id,g=epoch;closeFrame(false);launchStatus('Загружаем данные кабинета…');
  const launch={controller:new AbortController(),timer:null,userCancelled:false};pendingLaunch=launch;
  const cancel=$('cancelWorkspaceLaunch');cancel.hidden=false;cancel.disabled=false;
  launch.timer=setTimeout(()=>{if(pendingLaunch===launch)launchStatus('Подключение медленное. Можно подождать или отменить открытие.');},2500);
  try{
   const r=checkWorkspace(await request('/workspace','GET',undefined,id,launch.controller.signal),id);
   if(pendingLaunch!==launch||launch.controller.signal.aborted||g!==epoch||account?.id!==id)return;
   finishLaunch(launch);if(!$('workspaceHealthAck').checked){launchStatus('');return;}
   initial=r;const current=document.createElement('iframe');frame=current;current.title='Персональное меню и дневник';current.src='../dev/menu/?account=1';current.addEventListener('load',()=>checkFrameReady(current));
   watchFrame(current);$('frameHost').append(current);$('workspacePanel').hidden=false;document.body.classList.add('workspace-open');status('Загружаем интерфейс кабинета…');setTimeout(()=>{if(frame===current&&!helpDialog?.open)$('closeWorkspace').focus?.();},0);
  }catch(e){if(launch.controller.signal.aborted||g!==epoch||account?.id!==id)return;launchStatus(e.message);lost(e);}
  finally{finishLaunch(launch);if(launch.userCancelled&&g===epoch&&account?.id===id)focusAccount();}
 });
 $('closeWorkspace').onclick=()=>action(async()=>{if(await allowClose()){const kept=closeFrame(false,true);launchStatus('');status('Кабинет закрыт.'+recoveryMessage(kept));focusAccount();}});

 function openChallenge(){const fragment=new URLSearchParams(location.hash.slice(1));if(!fragment.has('token')&&!['verify','reset'].includes(fragment.get('action')))return;history.replaceState(null,'',location.pathname+location.search);if(!endpoint||!['verify','reset'].includes(fragment.get('action'))||!fragment.get('email')||!/^[A-Za-z0-9_-]{43}$/.test(fragment.get('token')||'')){linkNotice='Ссылка недействительна или повреждена. Запросите новое письмо.';if(!account)showForm('login');status(linkNotice);return;}linkNotice=null;invalidate();link={action:fragment.get('action'),email:fragment.get('email'),token:fragment.get('token')};$('linkTitle').textContent=link.action==='verify'?'Подтвердите почту и задайте пароль':'Задайте новый пароль';showForm('link');status('Проверьте ссылку и задайте новый пароль.');}
 openChallenge();window.addEventListener('hashchange',openChallenge);
 if(endpoint){if(!account&&!link&&$('entry').hidden)showForm('login');refreshSession(true);setInterval(()=>{if(account||sessionPending)return refreshSession();},15000);window.addEventListener('online',()=>refreshSession());document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshSession();});window.addEventListener('pagehide',()=>{tabDrafts.clear();invalidate(false);});window.addEventListener('pageshow',e=>{if(e.persisted){if(!account&&!link&&$('entry').hidden)showForm('login');status('Проверяем подключение…');refreshSession(true);}});}
})();

