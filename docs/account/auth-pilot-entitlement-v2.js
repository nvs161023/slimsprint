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
    try{await fn();}catch(e){if(button===$('pilotCheckWorkspace'))$('pilotWorkspaceStatus').textContent='Не удалось проверить доступ. Попробуйте ещё раз.';status(Object.values(messages).includes(e.message)?e.message:'Не удалось подтвердить операцию. Проверьте соединение и попробуйте снова.');}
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
  function showAccount(value){account=value;loginForm.elements.email.value=value.email;challengeForm.hidden=true;loginForm.hidden=true;signed.hidden=false;$('pilotCheckWorkspace').disabled=false;$('pilotEmail').textContent=value.email;$('pilotAccess').textContent=value.workspaceAllowed===true?'Персональный доступ активирован.':'Персональный доступ не активирован.';$('pilotWorkspaceStatus').textContent='';}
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
  async function restoreSession(){busy=true;status('Проверяем сохранённый вход…');try{const s=await request('/session');if(!s.account||typeof s.account.id!=='string'||typeof s.account.email!=='string')throw Error('Invalid response');showAccount(s.account);status('Вы уже вошли. Персональное меню пока недоступно.');}catch(e){loginForm.hidden=false;status(e.code==='auth'?'Войдите с почтой и паролем.':'Не удалось проверить сохранённый вход. Попробуйте войти снова.');}finally{busy=false;}}
  $('pilotLogout').addEventListener('click',()=>{
    if(!account||busy)return;
    run($('pilotLogout'),async()=>{
      const r=await request('/logout','POST',{},account.id);
      if(r.ok!==true)throw Error('Invalid response');
      account=null;signed.hidden=true;$('pilotEmail').textContent='';$('pilotAccess').textContent='';$('pilotWorkspaceStatus').textContent='';loginForm.hidden=false;status('Вы вышли из аккаунта.');
    });
  });
  if(!hasChallenge)restoreSession();
})();
