'use strict';
(() => {
  if (location.origin !== 'https://slimsprint.ru') return;
  const $ = id => document.getElementById(id);
  const fragment = new URLSearchParams(location.hash.slice(1));
  const hasChallenge=fragment.has('token')||['verify','reset'].includes(fragment.get('action'));
  if(hasChallenge)history.replaceState(null, '', location.pathname + location.search);
  const panel=$('authPilot'), challengeForm=$('pilotChallenge'), loginForm=$('pilotLogin'), signed=$('pilotSigned');
  const status = text => { $('pilotStatus').textContent = text; };
  panel.hidden=false;
  const action=fragment.get('action'), email=fragment.get('email'), token=fragment.get('token');
  if (hasChallenge && (!['verify','reset'].includes(action) || !email || email.length>254 ||
      !/^[A-Za-z0-9_-]{43}$/.test(token||'') ||
      [...fragment.keys()].length!==3 ||
      ['action','email','token'].some(k=>fragment.getAll(k).length!==1))) {
    status('Ссылка недействительна. Обратитесь в поддержку за новой ссылкой.');
    return;
  }
  let challenge=hasChallenge?{action,email,token}:null, account=null, busy=false;
  fragment.delete('token');
  $('pilotTitle').textContent=hasChallenge?(action==='verify'?'Подтвердите почту и задайте пароль':'Задайте новый пароль'):'Вход в личный кабинет';
  $('status').textContent='Идёт проверка регистрации. Персональное меню и продажи пока закрыты.';
  challengeForm.hidden=!hasChallenge;
  const messages={invalid_link:'Ссылка недействительна или истекла. Обратитесь в поддержку за новой ссылкой.',weak_password:'Этот пароль слишком легко угадать. Выберите другой.',credentials:'Неверная почта или пароль.',password:'Используйте пароль из 6–128 символов.',rate:'Слишком много попыток. Попробуйте позже.',auth:'Сессия не подтверждена. Войдите снова.',account_changed:'Аккаунт изменился. Войдите снова.'};
  const api='https://api.slimsprint.ru';
  async function request(path,method='GET',body,id) {
    const headers={'X-SS-Request':'1'};
    if(body!==undefined)headers['Content-Type']='application/json';
    if(id)headers['X-SS-Account']=id;
    const r=await fetch(api+path,{method,headers,credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',...(method==='GET'?{signal:AbortSignal.timeout(25000)}:{}),...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await r.json();
    if(!r.ok)throw Object.assign(Error(messages[data.error]||'Сервис временно недоступен. Попробуйте позже.'),{code:data.error,status:r.status});
    return data;
  }
  async function run(button,fn) {
    if(busy)return;
    busy=true;button.disabled=true;status('Проверяем…');
    try{await fn();}catch(e){if(button===$('pilotCheckWorkspace'))$('pilotWorkspaceStatus').textContent='Не удалось проверить доступ. Попробуйте ещё раз.';if(button===$('pilotCheckContent'))$('pilotContentStatus').textContent='Проверка закрытых файлов не пройдена. '+(e.message||'Ошибка запроса.');status(Object.values(messages).includes(e.message)?e.message:'Не удалось подтвердить операцию. Проверьте соединение и попробуйте снова.');}
    finally{busy=false;button.disabled=false;}
  }
  challengeForm.addEventListener('submit',e=>{
    e.preventDefault();if(busy||!challenge)return;
    const password=challengeForm.elements.password.value,repeat=challengeForm.elements.repeat.value;
    challengeForm.elements.password.value='';challengeForm.elements.repeat.value='';
    if(password!==repeat){status('Пароли не совпадают.');return;}
    if(password.length<6||password.length>128){status(messages.password);return;}
    run(challengeForm.querySelector('button'),async()=>{
      const r=await request('/'+challenge.action,'POST',{email:challenge.email,token:challenge.token,password});
      if(r.ok!==true)throw Error('Invalid response');
      challenge=null;challengeForm.hidden=true;loginForm.elements.email.value=email;loginForm.hidden=false;
      status('Пароль сохранён. Теперь войдите в аккаунт.');
      loginForm.elements.password.focus();
    });
  });
  loginForm.addEventListener('submit',e=>{
    e.preventDefault();if(busy)return;
    const loginEmail=loginForm.elements.email.value.trim().toLowerCase(),password=loginForm.elements.password.value;loginForm.elements.password.value='';
    run(loginForm.querySelector('button'),async()=>{
      const r=await request('/login','POST',{email:loginEmail,password});
      if(!r.account||typeof r.account.id!=='string')throw Error('Invalid response');
      const s=await request('/session');
      if(!s.account||s.account.id!==r.account.id||s.account.email!==loginEmail)throw Error(messages.auth);
      showAccount(s.account);
      status('Почта подтверждена. Вход и сессия работают. Персональное меню пока недоступно.');
    });
  });
  function showAccount(value){account=value;loginForm.elements.email.value=value.email;challengeForm.hidden=true;loginForm.hidden=true;signed.hidden=false;$('pilotCheckWorkspace').disabled=false;$('pilotCheckContent').disabled=false;$('pilotContentStatus').textContent='';$('pilotEmail').textContent=value.email;$('pilotAccess').textContent=value.workspaceAllowed===true?'Персональный доступ активирован.':'Персональный доступ не активирован.';$('pilotWorkspaceStatus').textContent='';}
  $('pilotCheckWorkspace').addEventListener('click',()=>{
    if(!account||busy)return;
    $('pilotWorkspaceStatus').textContent='Проверяем права доступа…';
    const id=account.id;
    run($('pilotCheckWorkspace'),async()=>{
      const s=await request('/session');
      if(!s.account||s.account.id!==id)throw Error(messages.account_changed);
      showAccount(s.account);
      $('pilotCheckWorkspace').disabled=true;
      $('pilotWorkspaceStatus').textContent='Проверяем ответ сервера…';
      try{
        const r=await request('/workspace','GET',undefined,id);
        if(r.account!==id||s.account.workspaceAllowed!==true||!Number.isSafeInteger(r.revision)||r.revision<0)throw Error('Unexpected workspace response');
        $('pilotWorkspaceStatus').textContent='Сервер подтвердил доступ к персональному кабинету.';
      }catch(e){
        if(e.status===403&&e.code==='access'&&s.account.workspaceAllowed===false){$('pilotWorkspaceStatus').textContent='Сервер отклонил доступ: подписка не активна. Защита работает.';}
        else{$('pilotWorkspaceStatus').textContent='Проверка доступа не пройдена. Обратитесь в поддержку.';throw e;}
      }
      status('Проверка завершена.');
    });
  });
  const contentSamples=[
    {file:'index.html',size:2005567,sha:'6c5584a46cca6a30cfbae34700bf0adb414add8e'},
    {file:'images/recipe-1.webp',size:92938,sha:'f0c0341bab3bf3feb7fcedef74720cd2c2e1047c'}
  ];
  async function contentResponse(sample,id,credentials){
    return fetch(api+'/content?'+new URLSearchParams({file:sample.file}),{
      method:'GET',headers:{'X-SS-Request':'1','X-SS-Account':id},
      credentials,cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)
    });
  }
  async function expectDenied(response,code,error){
    if(response.status!==code||!(response.headers.get('content-type')||'').includes('application/json')){
      await response.body?.cancel();throw Error('Ожидался HTTP '+code+', получен HTTP '+response.status+'.');
    }
    const result=await response.json();
    if(result.error!==error)throw Error('Неожиданный ответ сервера (HTTP '+code+').');
  }
  async function verifyBytes(response,sample){
    if(response.status!==200||!(response.headers.get('content-type')||'').startsWith('application/octet-stream')||
       !/\bno-store\b/i.test(response.headers.get('cache-control')||'')){
      await response.body?.cancel();throw Error('Неожиданный ответ для '+sample.file+' (HTTP '+response.status+').');
    }
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.byteLength!==sample.size)throw Error('Размер файла не совпадает с исходником.');
    // Git blob digest: integrity check only, not a credential or authorization mechanism.
    const prefix=new TextEncoder().encode('blob '+bytes.byteLength+'\0');
    const blob=new Uint8Array(prefix.length+bytes.length);blob.set(prefix);blob.set(bytes,prefix.length);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',blob)),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==sample.sha)throw Error('Контрольная сумма файла не совпадает.');
  }
  $('pilotCheckContent').addEventListener('click',()=>{
    if(!account||busy)return;
    const id=account.id;
    $('pilotContentStatus').textContent='Проверяем защищённую выдачу файлов…';
    run($('pilotCheckContent'),async()=>{
      const session=await request('/session');
      if(!session.account||session.account.id!==id||typeof session.account.workspaceAllowed!=='boolean')throw Error('Аккаунт изменился.');
      showAccount(session.account);$('pilotCheckContent').disabled=true;
      $('pilotContentStatus').textContent='Проверяем запрос без авторизации…';
      await expectDenied(await contentResponse(contentSamples[0],id,'omit'),401,'auth');
      for(const sample of contentSamples){
        $('pilotContentStatus').textContent='Проверяем '+sample.file+'…';
        const response=await contentResponse(sample,id,'include');
        if(session.account.workspaceAllowed)await verifyBytes(response,sample);
        else await expectDenied(response,403,'access');
      }
      $('pilotContentStatus').textContent=session.account.workspaceAllowed
        ?'Проверка пройдена: HTML и фото получены (HTTP 200), размер и контрольные суммы совпадают. Без сессии — HTTP 401.'
        :'Проверка пройдена: HTML и фото не выдаются без подписки (HTTP 403). Без сессии — HTTP 401.';
      status('Проверка завершена.');
    });
  });
  async function restoreSession(){busy=true;status('Проверяем сохранённый вход…');try{const s=await request('/session');if(!s.account||typeof s.account.id!=='string'||typeof s.account.email!=='string')throw Error('Invalid response');showAccount(s.account);status('Вы уже вошли. Персональное меню пока недоступно.');}catch(e){loginForm.hidden=false;status(e.code==='auth'?'Войдите с почтой и паролем.':'Не удалось проверить сохранённый вход. Попробуйте войти снова.');}finally{busy=false;}}
  $('pilotLogout').addEventListener('click',()=>{
    if(!account||busy)return;
    run($('pilotLogout'),async()=>{
      const r=await request('/logout','POST',{},account.id);
      if(r.ok!==true)throw Error('Invalid response');
      account=null;signed.hidden=true;$('pilotEmail').textContent='';$('pilotAccess').textContent='';$('pilotWorkspaceStatus').textContent='';$('pilotContentStatus').textContent='';loginForm.hidden=false;status('Вы вышли из аккаунта.');
    });
  });
  if(!hasChallenge)restoreSession();
})();
