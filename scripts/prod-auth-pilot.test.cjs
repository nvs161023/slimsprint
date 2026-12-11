'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../docs/account/auth-pilot-content-v3.js'),'utf8');
const token='A'.repeat(43), email='pilot@example.test';
function fixture(hash,origin='https://slimsprint.ru',responses=[],code=source){
 const calls=[],historyCalls=[],nodes={};
 function node(id){return nodes[id]??=( {hidden:true,textContent:'',disabled:false,events:{},elements:{email:{value:''},password:{value:'',focus(){}},repeat:{value:''}},button:{disabled:false},addEventListener(n,f){this.events[n]=f},querySelector(){return this.button}} );}
 vm.runInNewContext(code,{URLSearchParams,AbortSignal,TextEncoder,crypto:require('node:crypto').webcrypto,location:{origin,hash,pathname:'/account/',search:''},history:{replaceState(...a){historyCalls.push(a)}},document:{getElementById:node},fetch:async(url,options)=>{calls.push({url,options});const r=responses.shift();assert.ok(r,'Unexpected network call');return{ok:r.ok,status:r.status??(r.ok?200:401),headers:{get:k=>k==='content-type'?(r.bytes?'application/octet-stream':'application/json'):k==='cache-control'?'private, no-store':null},json:async()=>r.data,arrayBuffer:async()=>Uint8Array.from(r.bytes).buffer};}});
 const wait=()=>new Promise(resolve=>setImmediate(resolve));
 return{node,calls,historyCalls,wait};
}
test('foreign origin does not open pilot or call API',()=>{const a=fixture('#action=verify&email='+email+'&token='+token,'https://stage.slimsprint.ru');assert.equal(a.calls.length,0);assert.equal(a.node('authPilot').hidden,true);});
test('returning visitor restores cookie session without password or email; expired session shows login',async()=>{const a=fixture('',undefined,[{ok:true,data:{account:{id:'synthetic',email,workspaceAllowed:false}}}]);await a.wait();assert.equal(a.calls.length,1);assert.equal(a.calls[0].url,'https://api.slimsprint.ru/session');assert.equal(a.calls[0].options.credentials,'include');assert.equal(a.node('pilotSigned').hidden,false);const b=fixture('',undefined,[{ok:false,data:{error:'auth'}}]);await b.wait();assert.equal(b.node('pilotLogin').hidden,false);assert.equal(b.node('pilotSigned').hidden,true);});
test('malformed token and duplicate parameters do not expose form or call API',()=>{
 for(const hash of ['#action=verify&email='+email+'&token=bad','#action=verify&action=reset&email='+email+'&token='+token]){
  const a=fixture(hash);assert.equal(a.node('authPilot').hidden,false);assert.equal(a.node('pilotChallenge').hidden,true);assert.equal(a.calls.length,0);
 }
});
for(const action of ['verify','reset'])test(action+' link only posts after explicit submit; then login, session and logout',async()=>{
 const a=fixture('#'+new URLSearchParams({action,email,token}),undefined,[{ok:true,data:{ok:true}},{ok:true,data:{account:{id:'synthetic',email}}},{ok:true,data:{account:{id:'synthetic',email,workspaceAllowed:false}}},{ok:true,data:{ok:true}}]);
 assert.equal(a.historyCalls.length,1);assert.equal(a.node('pilotChallenge').hidden,false);assert.equal(a.calls.length,0);
 const f=a.node('pilotChallenge');f.elements.password.value='v7m2k9';f.elements.repeat.value='different-password';f.events.submit({preventDefault(){}});assert.equal(a.calls.length,0);
 f.elements.password.value=f.elements.repeat.value='v7m2k9';f.events.submit({preventDefault(){}});await a.wait();
 assert.equal(a.calls[0].url,'https://api.slimsprint.ru/'+action);assert.equal(JSON.parse(a.calls[0].options.body).token,token);assert.equal(a.calls[0].options.credentials,'include');assert.equal(a.calls[0].options.headers['X-SS-Request'],'1');assert.equal(a.node('pilotLogin').hidden,false);
 a.node('pilotLogin').elements.password.value='v7m2k9';a.node('pilotLogin').events.submit({preventDefault(){}});await a.wait();
 assert.equal(a.calls[1].url,'https://api.slimsprint.ru/login');assert.equal(a.calls[2].url,'https://api.slimsprint.ru/session');assert.equal(a.node('pilotSigned').hidden,false);
 a.node('pilotLogout').events.click();await a.wait();assert.equal(a.calls[3].options.headers['X-SS-Account'],'synthetic');assert.equal(a.node('pilotSigned').hidden,true);
 assert.equal(a.calls.length,4);
});
test('failed verification never reveals sign-in form',async()=>{
 const a=fixture('#'+new URLSearchParams({action:'verify',email,token}),undefined,[{ok:false,data:{error:'invalid_link'}}]);const f=a.node('pilotChallenge');f.elements.password.value=f.elements.repeat.value='v7m2k9';f.events.submit({preventDefault(){}});await a.wait();assert.equal(a.node('pilotLogin').hidden,true);assert.equal(f.hidden,false);
});

for(const allowed of [true,false])test('workspace check confirms server entitlement '+allowed,async()=>{
 const account={id:'synthetic',email,workspaceAllowed:allowed};
 const a=fixture('',undefined,[{ok:true,data:{account}},{ok:true,data:{account}},allowed?{ok:true,data:{account:'synthetic',revision:0,workspace:null}}:{ok:false,status:403,data:{error:'access'}}]);
 await a.wait();a.node('pilotCheckWorkspace').events.click();assert.match(a.node('pilotWorkspaceStatus').textContent,/Проверяем права доступа/);await a.wait();
 assert.equal(a.calls.length,3);assert.equal(a.calls[2].url,'https://api.slimsprint.ru/workspace');assert.equal(a.calls[2].options.headers['X-SS-Account'],'synthetic');assert.equal(a.calls[2].options.method,'GET');
 assert.match(a.node('pilotWorkspaceStatus').textContent,allowed?/Сервер подтвердил доступ/:/Сервер отклонил доступ/);
});

test('published HTML references new script and keeps check button disabled until handler loads',()=>{const html=fs.readFileSync(path.join(__dirname,'../docs/account/index.html'),'utf8');assert.match(html,/src="auth-pilot-content-v3\.js"/);assert.match(html,/id="pilotCheckWorkspace" type="button" disabled/);});

test('closed content check confirms anonymous and subscription denial for both files',async()=>{
 const account={id:'synthetic',email,workspaceAllowed:false},deny={ok:false,status:403,data:{error:'access'}};
 const a=fixture('',undefined,[{ok:true,data:{account}},{ok:true,data:{account}},{ok:false,status:401,data:{error:'auth'}},deny,deny]);
 await a.wait();a.node('pilotCheckContent').events.click();await a.wait();
 assert.match(a.node('pilotContentStatus').textContent,/HTML и фото не выдаются без подписки/);
 assert.equal(a.calls[2].options.credentials,'omit');assert.equal(a.calls[3].options.credentials,'include');
 assert.equal(a.calls[3].options.headers['X-SS-Account'],'synthetic');
 assert.equal(a.calls[4].url,'https://api.slimsprint.ru/content?file=images%2Frecipe-1.webp');
});
test('binary content validates actual Git blob hashes and rejects corrupted bytes',async()=>{
 const account={id:'synthetic',email,workspaceAllowed:true},crypto=require('node:crypto');
 const aBytes=Buffer.from('fixture html'),bBytes=Buffer.from('fixture photo');
 function gitHash(b){return crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');}
 const code=source.replace("size:2005567,sha:'6c5584a46cca6a30cfbae34700bf0adb414add8e'","size:"+aBytes.length+",sha:'"+gitHash(aBytes)+"'").replace("size:92938,sha:'f0c0341bab3bf3feb7fcedef74720cd2c2e1047c'","size:"+bBytes.length+",sha:'"+gitHash(bBytes)+"'");
 for(const corrupt of [false,true]){
  const a=fixture('',undefined,[{ok:true,data:{account}},{ok:true,data:{account}},{ok:false,status:401,data:{error:'auth'}},{ok:true,bytes:aBytes},{ok:true,bytes:corrupt?Buffer.alloc(bBytes.length):bBytes}],code);
  await a.wait();a.node('pilotCheckContent').events.click();
  for(let i=0;i<100&&a.node('pilotCheckContent').disabled;i++)await new Promise(r=>setTimeout(r,5));
  assert.match(a.node('pilotContentStatus').textContent,corrupt?/Контрольная сумма файла не совпадает/:/HTML и фото получены/);
 }
});
test('unexpected success for anonymous request fails closed',async()=>{
 const account={id:'synthetic',email,workspaceAllowed:true};
 const a=fixture('',undefined,[{ok:true,data:{account}},{ok:true,data:{account}},{ok:true,bytes:[1]}]);
 await a.wait();a.node('pilotCheckContent').events.click();await a.wait();
 assert.match(a.node('pilotContentStatus').textContent,/не пройдена/);assert.equal(a.calls.length,3);
});
