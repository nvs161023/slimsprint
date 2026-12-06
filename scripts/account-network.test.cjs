'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');
const source=fs.readFileSync(require('node:path').join(__dirname,'../docs/account/account.js'),'utf8');
const member={id:'isolated-test-account',email:'account@example.test',workspaceAllowed:true,demo:true};
const response=(data,ok=true)=>({ok,json:async()=>data});
// Isolated front-end fixture: no real accounts, browser storage, or network.
function fixture(fetchImpl,hash='',timers={setTimeout,clearTimeout}){
 const nodes=new Map(),eventHandlers=new Map(),intervals=[];
 const element=()=>({hidden:false,disabled:false,checked:false,textContent:'',value:'',elements:{name:{value:''}},classList:{add(){},remove(){}},addEventListener(){},setAttribute(){},reset(){},remove(){}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
 for(const id of ['entry','loginForm','registerForm','forgotForm','linkForm','signed','workspacePanel'])get(id).hidden=true;
 const document={getElementById:get,querySelector:get,querySelectorAll:()=>[],body:element(),addEventListener(){},hidden:false};
 const location={origin:'https://stage.slimsprint.ru',pathname:'/account/',search:'',hash};
 const window={SLIMSPRINT_ACCOUNT_API:'/api',addEventListener:(name,fn)=>eventHandlers.set(name,fn)};
 const history={replaceState(){location.hash='';}};
 vm.runInNewContext(source,{window,document,URL,URLSearchParams,location,history,fetch:fetchImpl,AbortController,setInterval:fn=>intervals.push(fn),...timers,confirm:()=>true});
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

const A={id:'a',email:'a@example.test',workspaceAllowed:true},B={id:'b',email:'b@example.test',workspaceAllowed:true};
test('parent vault captures, scopes to authenticated account, and ignores stale bridge rejection',async()=>{
 let member=A,channel,activeFrame,releaseOld;let hold=false;
 const nodes=new Map();const el=()=>({hidden:false,disabled:false,checked:false,textContent:'',value:'',elements:{name:{value:''},email:{value:''},password:{value:''}},classList:{add(){},remove(){}},addEventListener(){},setAttribute(){},reset(){},remove(){},focus(){},append(node){activeFrame=node;}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,el());return nodes.get(id)};const document={getElementById:get,querySelector:get,querySelectorAll:()=>[],body:el(),addEventListener(){},createElement(tag){assert.equal(tag,'iframe');const f=el();f.contentWindow={SlimSprintWorkspace:{dirty:()=>false,stop(){}}};f.remove=()=>{if(activeFrame===f)activeFrame=null};return f;}};
 const location={origin:'https://stage.slimsprint.ru',pathname:'/account/',search:'',hash:''};const listeners=new Map();const window={SLIMSPRINT_ACCOUNT_API:'/api',addEventListener:(name,fn)=>listeners.set(name,fn)};
 class BC{constructor(){channel=this;}postMessage(){}}
 const fetch=async(url,options)=>{const path=new URL(url).pathname;if(path.endsWith('/session'))return response({account:member});if(path.endsWith('/login')){member=JSON.parse(options.body).email===A.email?A:B;return response({account:member});}if(path.endsWith('/logout'))return response({ok:true});if(path.endsWith('/workspace')){if(hold){hold=false;return new Promise(r=>releaseOld=()=>r(response({account:A.id,revision:0,workspace:null})));}return response({account:member.id,revision:0,workspace:null});}throw Error(path);};
 vm.runInNewContext(source,{window,document,URL,URLSearchParams,location,history:{replaceState(){}},fetch,AbortController,structuredClone,BroadcastChannel:BC,setInterval(){},setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,confirm:()=>true});await tick();
 async function open(){get('workspaceHealthAck').checked=true;await get('openWorkspace').onclick();assert.ok(activeFrame);return window.SlimSprintAccountBridge.open(activeFrame.contentWindow);}
 async function login(who){const form=get('loginForm');form.elements.email.value=who.email;form.elements.password.value='test-only-password';form.onsubmit({preventDefault(){},currentTarget:form});await tick();assert.equal(get('signedEmail').textContent,who.email);}
 const a=await open();const sample={revision:0,workspace:{diary:{fake:'isolated test'},startDate:'2026-12-06'}};activeFrame.contentWindow.SlimSprintWorkspace.recoverySnapshot=()=>sample;activeFrame.contentWindow.SlimSprintWorkspace.dirty=()=>true;
 hold=true;const pending=a.pull().catch(e=>e);await tick();assert.ok(releaseOld);channel.onmessage();assert.equal(activeFrame,null);assert.match(get('status').textContent,/Несохранённая копия доступна в этой вкладке/);let warned=false;listeners.get('beforeunload')({preventDefault(){warned=true}});assert.equal(warned,true);await login(B);const b=await open();assert.equal(b.listTabDrafts().length,0);releaseOld();assert.equal((await pending).code,'account_changed');assert.equal(get('signedEmail').textContent,B.email);assert.ok(activeFrame);await get('logout').onclick();await login(A);const recovered=await open();const records=recovered.listTabDrafts();assert.equal(records.length,1);assert.deepEqual(records[0].workspace,sample.workspace);recovered.removeTabDraft(records[0].id);assert.equal(recovered.listTabDrafts().length,0);
});

test('account export stops before reading workspace if the current session belongs to someone else',async()=>{
 let user=A;const calls=[];const app=fixture(async(url,options)=>{calls.push([new URL(url).pathname,options.method,options.headers['X-SS-Account']]);return response({account:user});});
 await tick();user=B;await app.get('downloadAccountData').onclick();
 assert.deepEqual(calls,[['/api/session','GET',undefined],['/api/session','GET',A.id]]);
 assert.equal(app.get('signed').hidden,true);assert.match(app.get('status').textContent,/Аккаунт изменился/);assert.equal(app.get('accountDataStatus').textContent,'');
});
test('account export verifies the workspace owner and rechecks the session before creating a file',async()=>{
 for(const mismatchedWorkspace of [true,false]){
  let sessions=0;const calls=[];const app=fixture(async(url,options)=>{const path=new URL(url).pathname;calls.push(path);if(path.endsWith('/session'))return response({account:++sessions<=2?A:B});return response({account:mismatchedWorkspace?B.id:A.id,revision:1,workspace:{fake:'isolated test'}});});
  await tick();await app.get('downloadAccountData').onclick();
  assert.deepEqual(calls,mismatchedWorkspace?['/api/session','/api/session','/api/workspace']:['/api/session','/api/session','/api/workspace','/api/session']);
  assert.equal(app.get('signed').hidden,true);assert.match(app.get('status').textContent,/Аккаунт изменился/);assert.equal(app.get('accountDataStatus').textContent,'');
 }
});
test('account export reports connection errors instead of preparing an incomplete file',async()=>{
 let calls=0;const app=fixture(async()=>{calls++;if(calls===3)throw Error('offline');return response({account:A});});
 await tick();await app.get('downloadAccountData').onclick();assert.equal(calls,3);assert.equal(app.get('signed').hidden,false);assert.equal(app.get('accountDataStatus').textContent,'Сервис временно недоступен. Попробуйте позже.');
});

test('overlapping session checks share one request instead of racing or starving each other',async()=>{
 let calls=0,release;
 const app=fixture(async()=>{calls++;if(calls!==2)return response({account:{...A}});return new Promise(resolve=>release=resolve);});
 await tick();const pending=app.intervals[0]();await tick();await app.intervals[0]();app.eventHandlers.get('online')();await tick();
 assert.equal(calls,2);release(response({account:{...A}}));await pending;await app.intervals[0]();
 assert.equal(calls,3);assert.equal(app.get('signed').hidden,false);assert.equal(app.get('signedEmail').textContent,A.email);
});
test('a pending session response cannot undo a later successful profile action',async()=>{
 let sessions=0,resolveOlder;
 const app=fixture(async(url,options)=>{
  if(url.endsWith('/session')){if(++sessions===1)return response({account:{...A}});return new Promise(resolve=>resolveOlder=resolve);}
  assert.ok(url.endsWith('/profile'));assert.equal(options.method,'PUT');return response({account:{...A,name:'Новое имя'}});
 });
 await tick();const older=app.intervals[0]();await tick();
 const profile=app.get('profileForm');profile.elements.name.value='Новое имя';profile.onsubmit({preventDefault(){},currentTarget:profile});await tick();
 assert.equal(app.get('accountGreeting').textContent,'Здравствуйте, Новое имя!');
 resolveOlder(response({error:'auth'},false));await older;
 assert.equal(app.get('signed').hidden,false);assert.equal(app.get('status').textContent,'Профиль сохранён.');
});
test('workspace access rejection preserves sign-in, resets the existing gate, and allows access restoration',async()=>{
 let allowed=true,workspaceReads=0;
 const app=fixture(async(url,options)=>{if(url.endsWith('/session'))return response({account:{...A,workspaceAllowed:allowed}});assert.ok(url.endsWith('/workspace'));workspaceReads++;assert.equal(options.headers['X-SS-Account'],A.id);return response({error:'access'},false);});
 await tick();app.get('workspaceHealthAck').checked=true;allowed=false;await app.get('openWorkspace').onclick();
 assert.equal(workspaceReads,1);assert.equal(app.get('signed').hidden,false);assert.equal(app.get('entry').hidden,true);assert.equal(app.get('signedEmail').textContent,A.email);assert.equal(app.get('lockedAccess').hidden,false);assert.equal(app.get('openWorkspace').hidden,true);assert.equal(app.get('workspaceHealthAck').checked,false);
 assert.equal(app.get('status').textContent,'Доступ к марафону не активирован.');
 allowed=true;await app.intervals[0]();assert.equal(app.get('signed').hidden,false);assert.equal(app.get('lockedAccess').hidden,true);assert.equal(app.get('openWorkspace').hidden,false);assert.equal(app.get('openWorkspace').disabled,true);assert.equal(app.get('status').textContent,'Доступ к кабинету восстановлен.');
});
test('access change discovered by session refresh resets the gate without discarding the account',async()=>{
 let allowed=true;const app=fixture(async()=>response({account:{...A,workspaceAllowed:allowed}}));await tick();
 app.get('workspaceHealthAck').checked=true;allowed=false;await app.intervals[0]();
 assert.equal(app.get('signed').hidden,false);assert.equal(app.get('lockedAccess').hidden,false);assert.equal(app.get('workspaceHealthAck').checked,false);assert.match(app.get('status').textContent,/Доступ к марафону не активирован/);
});

test('sign-in is shown immediately while session lookup is pending, without resetting a selected form',async()=>{
 let finish;const app=fixture(()=>new Promise(resolve=>finish=resolve));
 assert.equal(app.get('entry').hidden,false);assert.equal(app.get('loginForm').hidden,false);
 app.get('registerTab').onclick();assert.equal(app.get('registerForm').hidden,false);
 finish(response({error:'auth'},false));await tick();
 assert.equal(app.get('registerForm').hidden,false);assert.equal(app.get('loginForm').hidden,true);
});
test('a failed initial connectivity check also keeps the selected form',async()=>{
 let fail;const app=fixture(()=>new Promise((resolve,reject)=>fail=reject));
 assert.equal(app.get('loginForm').hidden,false);app.get('forgotTab').onclick();
 fail(Error('offline'));await tick();assert.equal(app.get('forgotForm').hidden,false);assert.equal(app.get('loginForm').hidden,true);assert.match(app.get('status').textContent,/временно недоступен/);
});

test('canceling an outstanding GET aborts the transport, preserves the session and restores controls',async()=>{
 let readSignal,reads=0;
 const app=fixture(async(url,options)=>{
  if(url.endsWith('/session'))return response({account:A});
  assert.ok(url.endsWith('/workspace'));assert.equal(options.method,'GET');reads++;readSignal=options.signal;
  return new Promise((resolve,reject)=>readSignal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
 });
 await tick();app.get('workspaceHealthAck').checked=true;
 const pending=app.get('openWorkspace').onclick();await tick();
 assert.equal(app.get('cancelWorkspaceLaunch').hidden,false);assert.equal(app.get('cancelWorkspaceLaunch').disabled,false);
 app.get('cancelWorkspaceLaunch').onclick();await pending;
 assert.equal(readSignal.aborted,true);assert.equal(app.get('cancelWorkspaceLaunch').hidden,true);
 assert.match(app.get('workspaceLaunchStatus').textContent,/Открытие отменено/);assert.equal(app.get('signed').hidden,false);
 assert.equal(app.get('openWorkspace').disabled,false);assert.equal(reads,1);
});
test('a late response after canceled launch cannot mount the workspace',async()=>{
 let release;
 const app=fixture(async(url)=>url.endsWith('/session')?response({account:A}):new Promise(resolve=>release=resolve));
 await tick();app.get('workspaceHealthAck').checked=true;
 const pending=app.get('openWorkspace').onclick();await tick();app.get('cancelWorkspaceLaunch').onclick();
 release(response({account:A.id,revision:0,workspace:null}));await pending;
 assert.equal(app.get('workspacePanel').hidden,true);assert.match(app.get('workspaceLaunchStatus').textContent,/Открытие отменено/);
 assert.equal(app.get('openWorkspace').disabled,false);
});
test('a slow read announces waiting and the 20-second transport timeout leaves a recoverable account',async()=>{
 const tasks=new Map(),timers={setTimeout(fn,ms){const id=Symbol();tasks.set(id,{fn,ms});return id;},clearTimeout(id){tasks.delete(id);}};
 const run=ms=>{const task=[...tasks.entries()].find(([,t])=>t.ms===ms);assert.ok(task);tasks.delete(task[0]);task[1].fn();};
 let readSignal;
 const app=fixture(async(url,options)=>{
  if(url.endsWith('/session'))return response({account:A});
  readSignal=options.signal;return new Promise((resolve,reject)=>readSignal.addEventListener('abort',()=>reject(Error('timeout')),{once:true}));
 },'',timers);
 await tick();app.get('workspaceHealthAck').checked=true;const pending=app.get('openWorkspace').onclick();await tick();
 run(2500);assert.match(app.get('workspaceLaunchStatus').textContent,/Подключение медленное/);
 run(20000);await pending;
 assert.equal(readSignal.aborted,true);assert.match(app.get('workspaceLaunchStatus').textContent,/Сервис временно недоступен/);
 assert.equal(app.get('cancelWorkspaceLaunch').hidden,true);assert.equal(app.get('openWorkspace').disabled,false);assert.equal(app.get('signed').hidden,false);
});
test('leaving the page aborts an in-progress read and a late response cannot restore the account',async()=>{
 let release,readSignal;
 const app=fixture(async(url,options)=>{
  if(url.endsWith('/session'))return response({account:A});
  readSignal=options.signal;return new Promise(resolve=>release=resolve);
 });
 await tick();app.get('workspaceHealthAck').checked=true;const pending=app.get('openWorkspace').onclick();await tick();
 app.eventHandlers.get('pagehide')();assert.equal(readSignal.aborted,true);release(response({account:A.id,revision:0,workspace:null}));await pending;
 assert.equal(app.get('signed').hidden,true);assert.equal(app.get('workspacePanel').hidden,true);assert.equal(app.get('workspaceLaunchStatus').textContent,'');
});

test('confirmed anonymous idle does not poll while explicit recovery does, without weakening no-store',async()=>{
 let calls=0;
 const app=fixture(async(url,options)=>{
  assert.ok(url.endsWith('/session'));assert.equal(options.cache,'no-store');calls++;
  return response({error:'auth'},false);
 });
 await tick();assert.equal(calls,1);assert.equal(app.get('signed').hidden,true);
 for(let i=0;i<20;i++)await app.intervals[0]();
 assert.equal(calls,1);
 app.eventHandlers.get('online')();await tick();assert.equal(calls,2);
 for(let i=0;i<20;i++)await app.intervals[0]();
 assert.equal(calls,2);
});
