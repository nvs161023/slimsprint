'use strict';
// Static, inline stage bootstrap. The JSON list contains only builder-generated same-origin public asset names.
const loaderBody=`(function(){
 const root=document.documentElement,accountMode=new URLSearchParams(location.search).get('account')==='1';
 const notify=()=>{if(accountMode&&window.parent!==window)window.parent.postMessage('slimsprint-workspace-ready-v2',location.origin);};
 function fail(message,denied){
  window.SlimSprintWorkspace=false;root.dataset.workspaceLoading='false';delete root.dataset.workspaceReady;
  const p=document.createElement('p');p.setAttribute('role','status');p.textContent=message;
  const link=document.createElement('a');link.textContent=denied?'Перейти в личный кабинет':'Повторить загрузку';link.href=denied?'../../account/':location.href;if(denied)link.target='_top';
  document.body.replaceChildren(p,link);notify();
 }
 if(location.origin==='https://slimsprint.ru'&&!accountMode){fail('Войдите в личный кабинет, чтобы открыть персональное меню.',true);return;}
 if(accountMode){
  root.dataset.workspaceProtocol='2';root.dataset.workspaceLoading='true';
  let admitted=false;
  try{
   if(window.parent!==window){
    const bridge=window.parent.SlimSprintAccountBridge;
    // Older, already-open account shells use the existing checked open() method.
    admitted=typeof bridge?.canOpen==='function'?bridge.canOpen(window)===true:!!bridge?.open(window)?.initial;
   }
  }catch{}
  if(!admitted){fail('Войдите в личный кабинет, чтобы открыть персональное меню.',true);return;}
 }
 let names;
 try{names=JSON.parse(document.getElementById('workspace-assets').textContent);if(!Array.isArray(names)||names.length!==6||names.some(n=>typeof n!=='string'||!/^\\.\\/[a-z-]+\\.[a-f0-9]{16}\\.js$/.test(n)))throw Error('Bad asset list');}
 catch{fail('Не удалось загрузить интерфейс. Проверьте подключение.',false);return;}
 // Fetch public assets in parallel only after admission. Execute them in the original order.
 for(const name of names){const preload=document.createElement('link');preload.rel='preload';preload.as='script';preload.href=name;document.head.append(preload);}
 function load(i){
  if(i===names.length){root.dataset.workspaceLoading='false';notify();return;}
  const script=document.createElement('script');script.async=false;script.src=names[i];
  script.onload=()=>{
   if(accountMode&&i===names.length-2&&!window.SlimSprintWorkspace){fail('Не удалось загрузить интерфейс. Откройте кабинет снова.',false);return;}
   load(i+1);
  };
  script.onerror=()=>fail('Не удалось загрузить интерфейс. Проверьте подключение.',false);
  document.head.append(script);
 }
 load(0);
})();`;
function workspaceLoader(names){return '<script type="application/json" id="workspace-assets">'+JSON.stringify(names.map(n=>'./'+n))+'</script><script id="workspace-loader">'+loaderBody+'</script>';}
module.exports={workspaceLoader,loaderBody};
