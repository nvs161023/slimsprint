'use strict';
// Private, immutable release. Never accept a bucket, host, or key from the browser.
const RELEASE='e8a7a7dbcb4c445205f0025e31bdbced032ed4fe';
const BASE='https://storage.yandexcloud.net/slimsprint-prod-private-content/releases/'+RELEASE+'/workspace/';
const catalog=require('./catalog.json');
const runtime=new Set(['index.html','recipe-images.json','account-workspace.css','account-workspace.js','recipe-instructions.js','reminders-core.js','reminders-sw.js','smart-cooking-sync.js','smart-cooking.js']);
const MAX_BYTES=2100000;
function allowedFile(name){
 if(typeof name!=='string'||name.length>100)return false;
 if(runtime.has(name))return true;
 const m=/^images\/recipe-([1-9][0-9]{0,6})\.webp$/.exec(name);
 return !!m&&Object.hasOwn(catalog,m[1]);
}
async function readPrivateContent(name,context,{fetcher=fetch}={}){
 if(!allowedFile(name))throw Error('Content unavailable');
 // Yandex Node.js invocation context supplies an object, not a token string.
 const token=context?.token?.access_token;
 if(typeof token!=='string'||!token||context.token.token_type!=='Bearer'||/[\r\n]/.test(token)){
  console.warn('Private content unavailable: invocation_credentials');
  throw Error('Content unavailable');
 }
 let response;
 try{response=await fetcher(BASE+name,{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});}
 catch{console.warn('Private content unavailable: storage_transport');throw Error('Content unavailable');}
 if(!response.ok){
  console.warn('Private content unavailable: storage_http_'+(Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:'unknown'));
  try{await response.body?.cancel();}catch{}
  throw Error('Content unavailable');
 }
 const advertised=response.headers.get('content-length');
 if(advertised!==null&&(!/^\d+$/.test(advertised)||Number(advertised)>MAX_BYTES))throw Error('Content unavailable');
 const reader=response.body?.getReader();
 if(!reader)throw Error('Content unavailable');
 const chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES)throw Error('Content unavailable');chunks.push(Buffer.from(value));}}
 finally{try{await reader.cancel();}catch{}reader.releaseLock();}
 if(total===0)throw Error('Content unavailable');
 return Buffer.concat(chunks,total);
}
module.exports={RELEASE,allowedFile,readPrivateContent,MAX_BYTES};
