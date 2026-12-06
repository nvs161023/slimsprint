'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');
const source=fs.readFileSync(require('node:path').join(__dirname,'../docs/account/account.js'),'utf8');
const member={id:'isolated-test-account',email:'account@example.test',workspaceAllowed:true,demo:true};
const response=(data,ok=true)=>({ok,json:async()=>data});
// Isolated front-end fixture: no real accounts, browser storage, or network.
function fixture(fetchImpl,hash=''){
 const nodes=new Map(),eventHandlers=new Map(),intervals=[];
 const element=()=>({hidden:false,disabled:false,checked:false,textContent:'',value:'',elements:{name:{value:''}},classList:{add(){},remove(){}},addEventListener(){},setAttribute(){},reset(){},remove(){}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
 for(const id of ['entry','loginForm','registerForm','forgotForm','linkForm','signed','workspacePanel'])get(id).hidden=true;
 const document={getElementById:get,querySelector:get,querySelectorAll:()=>[],body:element(),addEventListener(){},hidden:false};
 const location={origin:'https://stage.slimsprint.ru',pathname:'/account/',search:'',hash};
 const window={SLIMSPRINT_ACCOUNT_API:'/api',addEventListener:(name,fn)=>eventHandlers.set(name,fn)};
 const history={replaceState(){location.hash='';}};
 vm.runInNewContext(source,{window,document,URL,URLSearchParams,location,history,fetch:fetchImpl,AbortController,setInterval:fn=>intervals.push(fn),setTimeout,clearTimeout,confirm:()=>true});
 return {get,intervals,eventHandlers,location};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('temporary offline startup shows localized error and restores an existing session online',async()=>{
 let online=false,calls=0;const app=fixture(async(_url,options)=>{calls++;assert.ok(options.signal);if(!online)throw TypeError('Failed to fetch');return response({account:member});});
 await tick();assert.equal(app.get('status').textContent,'Сервис временно недоступен. Попробуйте позже.');assert.equal(app.get('loginForm').hidden,false);assert.equal(app.get('signed').hidden,true);
 online=true;app.eventHandlers.get('online')();await tick();assert.equal(calls,2);assert.equal(app.get('signed').hidden,false);assert.equal(app.get('entry').hidden,true);assert.equal(app.get('signedEmail').textContent,member.email);
});
test('an offline anonymous visit recovers without interrupting an open registration form',async()=>{
 let online=false;const app=fixture(async()=>{if(!online)throw Error('offline');return response({error:'auth'},false);});await tick();app.get('registerTab').onclick();online=true;await app.intervals[0]();assert.equal(app.get('registerForm').hidden,false);assert.match(app.get('status').textContent,/Подключение восстановлено/);
});
test('invalid password links explain recovery and never make an authentication write',async()=>{
 for(const session of [response({error:'auth'},false),response({account:member})])for(const hash of ['#action=reset&email=a%40example.test&token=bad','#action=verify&email=a%40example.test']){
  const requests=[];const app=fixture(async(url,options)=>{requests.push([url,options.method]);return session;},hash);await tick();
  assert.match(app.get('status').textContent,/Ссылка недействительна или повреждена\. Запросите новое письмо/);assert.equal(app.location.hash,'');assert.deepEqual(requests,[['https://stage.slimsprint.ru/api/session','GET']]);
 }
});
test('a valid reset link stays open after session resolution without consuming its token',async()=>{
 const requests=[];const app=fixture(async(url,options)=>{requests.push([url,options.method]);return response({account:member});},'#action=reset&email=a%40example.test&token='+'a'.repeat(43));await tick();assert.equal(app.get('linkForm').hidden,false);assert.equal(app.get('signed').hidden,true);assert.equal(app.location.hash,'');assert.deepEqual(requests,[['https://stage.slimsprint.ru/api/session','GET']]);
});
test('malformed transport responses do not leak parser or type errors',async()=>{
 for(const fetchImpl of [async()=>({ok:true,json:async()=>{throw SyntaxError('unexpected character')}}),async()=>response(null),async()=>response({unexpected:true})]){const app=fixture(fetchImpl);await tick();assert.equal(app.get('status').textContent,'Сервис временно недоступен. Попробуйте позже.');assert.equal(app.get('loginForm').hidden,false);}
});
