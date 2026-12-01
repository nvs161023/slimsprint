/* Optional authenticated hosting integration. No tokens/credentials in browser persistence. */
(function(root){
 'use strict';
 root.createSmartCookingSync=function createSmartCookingSync(config){
  if(!config||typeof config.getToken!=='function')throw Error('Синхронизация не настроена.');
  const endpoint=new URL(config.endpoint,location.href);if(endpoint.protocol!=='https:'&&endpoint.origin!==location.origin)throw Error('Нужен HTTPS.');
  let revision=null,account=null;
  async function request(method,body){
   const token=await config.getToken();if(typeof token!=='string'||!token)throw Error('Войдите в личный кабинет.');
   const response=await fetch(endpoint.href,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body),cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(15000)});
   if(response.status===401)throw Error('Сессия истекла. Войдите снова.');
   if(response.status===409)throw Error('Данные изменились на другом устройстве. Загрузите актуальную версию; локальные изменения сохранены.');
   if(!response.ok)throw Error('Синхронизация недоступна ('+response.status+').');return response.json();
  }
  return {
   async pull(){const r=await request('GET');if(!Number.isSafeInteger(r.revision)||typeof r.account!=='string')throw Error('Некорректный ответ сервера.');revision=r.revision;account=r.account;return r.state},
   async push(state){if(revision===null)throw Error('Сначала проверьте облачную версию.');const r=await request('PUT',{revision,account,state});if(!Number.isSafeInteger(r.revision))throw Error('Некорректный ответ сервера.');revision=r.revision;return revision}
  };
 };
})(globalThis);
