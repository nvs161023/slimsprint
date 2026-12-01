/* Authenticated account workspace uses volatile storage, never the demo's localStorage. */
(function(root){
 'use strict';
 const accountMode=new URLSearchParams(location.search).get('account')==='1';
 if(!accountMode){root.SlimSprintWorkspace=null;return;}
 try{
  if(root.parent===root)throw Error('Missing account host');
  const bridge=root.parent.SlimSprintAccountBridge.open(root),initial=bridge.initial;
  if(!initial||!Number.isSafeInteger(initial.revision))throw Error('Missing account workspace');
  const memory=new Map(),keys={diary:'slimsprint-dev-diary-v1',profile:'slimsprint-profile-v1',startDate:'slimsprint-start-v1'};
  if(initial.workspace){memory.set(keys.diary,JSON.stringify(initial.workspace.diary));if(initial.workspace.profile)memory.set(keys.profile,JSON.stringify(initial.workspace.profile));memory.set(keys.startDate,initial.workspace.startDate);}
  let revision=initial.revision,mutations=0,writes=Promise.resolve();
  const storage=Object.freeze({getItem:key=>memory.get(key)??null,setItem(key,value){memory.set(key,String(value));mutations++;}});
  function snapshot(){return {diary:JSON.parse(storage.getItem(keys.diary)||'{}'),profile:JSON.parse(storage.getItem(keys.profile)||'null'),startDate:storage.getItem(keys.startDate)};}
  root.SlimSprintWorkspace=Object.freeze({storage,async push(state){const version=mutations,workspace=snapshot();workspace.diary=structuredClone(state);const save=writes.then(async()=>{const result=await bridge.save(workspace,revision);revision=result.revision;return mutations===version;});writes=save.catch(()=>{});return save;},async pull(){const version=mutations;await writes;const result=await bridge.pull();if(mutations!==version)throw Error('После начала загрузки данные изменились. Повторите операцию.');if(result.workspace===null)return false;bridge.replace(result);return true;}});
 }catch{
  // The account URL cannot be used directly, and never falls back to anonymous data.
  root.SlimSprintWorkspace=false;
  document.body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'Войдите в личный кабинет, чтобы открыть персональное меню.'}));
 }
})(window);
