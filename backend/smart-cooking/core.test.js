'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const crypto=require('node:crypto');
const {createHandler}=require('./core');const {createYdbRepository}=require('./ydb');
const auth={secret:'0123456789abcdef0123456789abcdef',issuer:'issuer',audience:'smart-cooking'};
const now=()=>1700000000000;const epoch=now()/1000;
function token(sub,extra={}){const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');const p=enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub,iss:auth.issuer,aud:auth.audience,iat:epoch,exp:epoch+300,...extra});return 'Bearer '+p+'.'+crypto.createHmac('sha256',auth.secret).update(p).digest('base64url')}
const s={version:2,plans:{},checks:{},ratings:{},prepared:{},pantry:{},purchased:{},purchases:{},weights:[]};
test('auth, user isolation, optimistic concurrency, validation and CORS',async()=>{
 const storage=new Map();const repo={get:async u=>storage.get(u),compareAndSet:async(u,r,n)=>{if((storage.get(u)?.revision||0)!==r)return false;storage.set(u,n);return true}};const h=createHandler({repo,auth,now});
 const call=(method,sub,body,headers={})=>h({httpMethod:method,headers:{authorization:sub&&token(sub),...headers},body:body&&JSON.stringify({account:sub,...body})});
 assert.equal((await call('GET')).statusCode,401);assert.equal((await call('GET','a',null,{authorization:token('a',{exp:epoch})})).statusCode,401);assert.equal((await call('GET','a',null,{authorization:token('a',{aud:'other'})})).statusCode,401);assert.equal((await call('GET','a',null,{origin:'https://evil.invalid'})).statusCode,403);
 assert.equal((await call('PUT','a',{revision:0,state:s})).statusCode,200);assert.equal((await call('PUT','a',{revision:0,state:s})).statusCode,409);assert.equal(JSON.parse((await call('GET','b')).body).revision,0);assert.equal(JSON.parse((await call('GET','a')).body).revision,1);assert.equal((await call('PUT','a',{revision:1,state:{...s,pantry:{bad:8}}})).statusCode,400);assert.equal((await call('PUT','a',{revision:1,account:'b',state:s})).statusCode,400);assert.equal((await call('PUT','a',{revision:1,state:s})).statusCode,200);
});
test('YDB adapter passes per-user key, consistent read and version CAS condition',async()=>{
 const sent=[];class Get{constructor(input){this.input=input}}class Put{constructor(input){this.input=input}}
 const client={send:async cmd=>{sent.push(cmd.input);return cmd instanceof Get?{Item:{revision:{N:'2'},state:{S:'{}'}}}:{} }};
 const repo=createYdbRepository({client,table:'Ledger',GetItemCommand:Get,PutItemCommand:Put});assert.equal((await repo.get('a')).revision,2);assert.equal(sent[0].Key.user_id.S,'a');assert.equal(sent[0].ConsistentRead,true);assert.equal(await repo.compareAndSet('a',0,{revision:1,state:s}),true);assert.equal(sent[1].ConditionExpression,'attribute_not_exists(user_id)');await repo.compareAndSet('a',1,{revision:2,state:s});assert.equal(sent[2].ExpressionAttributeValues[':expected'].N,'1');
 client.send=async()=>{const e=new Error();e.name='ConditionalCheckFailedException';throw e};assert.equal(await repo.compareAndSet('a',1,{revision:2,state:s}),false);
});
test('expanded recipes persist in menu, batch records and ratings without accepting out-of-range IDs',()=>{
 const {validState}=require('./core'),state=structuredClone(s);
 state.plans[4]={k:1900,m:3,days:Array.from({length:2},()=>[{id:1000,scale:1},{id:597,scale:1},{id:598,scale:1}])};
 const key=JSON.stringify([4,0,1,1,597,1,2]);state.prepared[key]={at:'2026-12-01T10:00:00Z'};state.ratings[1000]=5;state.pantry[JSON.stringify([4,"1105314"])]=100;
 assert.equal(validState(state),true);state.plans[4].days[0][0].id=1001;assert.equal(validState(state),true);state.plans[4].days[0][0].id=1002;assert.equal(validState(state),false);
});

test('optional meal planning settings validate favorites, occupied slots and household size',()=>{
 const {validState}=require('./core'),state=structuredClone(s);
 state.plans[4]={k:1900,m:3,days:Array.from({length:2},()=>[{id:1,scale:1},{id:2,scale:1},{id:3,scale:1}]),pins:['0/0'],people:3};
 state.favorites=[1,1000];assert.equal(validState(state),true);
 state.favorites=[1,1];assert.equal(validState(state),false);
 delete state.favorites;state.plans[4].pins=['3/0'];assert.equal(validState(state),false);
 state.plans[4].pins=[];state.plans[4].people=0;assert.equal(validState(state),false);
});

test('all catalog recipe IDs persist in meals, batches, ratings and favorites; draft IDs are rejected',()=>{
 const {validState}=require('./core'),catalog=require('../account/auth/catalog.json'),ids=Object.keys(catalog).map(Number);
 for(const id of ids){
  const state=structuredClone(s);
  state.plans[4]={k:1900,m:3,days:Array.from({length:2},()=>[{id,scale:1},{id:597,scale:1},{id:598,scale:1}])};
  state.prepared[JSON.stringify([4,0,1,0,id,1,2])]={at:'2026-12-01T10:00:00Z'};
  state.favorites=[id];state.ratings[id]=5;
  assert.ok(validState(state),'Rejected catalog ID '+id);
 }
 const state=structuredClone(s);state.favorites=ids;state.ratings=Object.fromEntries(ids.map(id=>[id,5]));assert.ok(validState(state));
 for(const id of [0,1002,1003,1019,9999,1.5]){
  if(catalog[id])continue;
  const candidate=structuredClone(s);candidate.favorites=[id];assert.equal(validState(candidate),false);
  delete candidate.favorites;candidate.ratings[id]=3;assert.equal(validState(candidate),false);
  candidate.ratings={};candidate.prepared[JSON.stringify([4,0,1,0,id,1,2])]={at:'2026-12-01T10:00:00Z'};assert.equal(validState(candidate),false);
 }
});
