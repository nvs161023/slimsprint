'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createHandler}=require('./core');
const {allowedFile,readPrivateContent,MAX_BYTES,RELEASE}=require('./private-content');
const ORIGIN='https://slimsprint.ru',SECRET='unit-only-not-deployment-secret-123456',NOW=1700000000000;
function fixture(reader){
 const rows=new Map(),reads=[];
 const repo={get:async k=>structuredClone(rows.get(k)||null),cas:async()=>{throw Error('Unexpected mutation')}};
 const raw=Buffer.from('protected test bytes');
 function account(id,accessUntil){
  const key='user:'+id,t=crypto.randomBytes(32).toString('base64url'),sess='session:'+crypto.createHash('sha256').update(t).digest('hex');
  rows.set(key,{version:1,value:{id,email:id+'@example.test',password:'test-hash',verified:true,generation:'g',accessUntil}});
  rows.set(sess,{version:1,value:{userKey:key,generation:'g',expiresAt:NOW+10000}});
  return '__Host-ss_session='+t;
 }
 const a=account('a',NOW+1000),b=account('b',null),expired=account('expired',NOW);
 const handler=createHandler({repo,mailer:{},validDiary:()=>true,secret:SECRET,origin:ORIGIN,now:()=>NOW,readContent:async(name,context)=>{reads.push([name,context]);return reader?reader(name,context):raw;}});
 const call=(cookie,id,file='index.html',extra={},context={token:{access_token:'internal-only',token_type:'Bearer',expires_in:3600}})=>handler({httpMethod:'GET',path:'/content',headers:{Origin:ORIGIN,'X-SS-Request':'1',...(cookie?{Cookie:cookie}:{}),...(id?{'X-SS-Account':id}:{})},queryStringParameters:{file},...extra},context);
 return {a,b,expired,reads,raw,call,rows};
}
test('content is gated by live session, account identity and entitlement before any storage access',async()=>{
 const f=fixture();
 for(const [cookie,id,status] of [[null,null,401],[f.b,'b',403],[f.expired,'expired',403],[f.a,'b',409]])assert.equal((await f.call(cookie,id)).statusCode,status);
 assert.equal(f.reads.length,0);
 const r=await f.call(f.a,'a');assert.equal(r.statusCode,200);assert.equal(r.isBase64Encoded,true);assert.deepEqual(Buffer.from(r.body,'base64'),f.raw);assert.equal(r.headers['Cache-Control'],'private, no-store');assert.equal(r.headers['Content-Type'],'application/octet-stream');assert.equal(f.reads.length,1);assert.equal(f.reads[0][1].token.access_token,'internal-only');assert.ok(!JSON.stringify(r).includes('internal-only'));
});
test('rejects traversal, arbitrary object keys, duplicate parameters, foreign or missing origin and absent CSRF header',async()=>{
 const f=fixture();
 for(const file of ['../manifest.json','manifest.json','https://evil.test/a','images/../index.html','images/recipe-0.webp','images/recipe-9999999.webp','%2e%2e/index.html'])assert.equal((await f.call(f.a,'a',file)).statusCode,400);
 assert.equal((await f.call(f.a,'a','index.html',{multiValueQueryStringParameters:{file:['index.html','index.html']}})).statusCode,400);
 for(const headers of [{Origin:'https://stage.slimsprint.ru','X-SS-Request':'1'},{'X-SS-Request':'1'},{Origin:ORIGIN}])assert.equal((await f.call(f.a,'a','index.html',{headers:{...headers,Cookie:f.a,'X-SS-Account':'a'}})).statusCode,403);
 assert.equal(f.reads.length,0);
});
test('storage reader uses fixed release, invocation token, no redirect, and bounds response bytes',async()=>{
 assert.ok(allowedFile('images/recipe-1.webp'));assert.ok(!allowedFile('manifest.json'));
 let requests=0;
 const data=Buffer.from('hello');
 const fetcher=async(url,options)=>{requests++;assert.equal(url,'https://storage.yandexcloud.net/slimsprint-prod-private-content/releases/'+RELEASE+'/workspace/index.html');assert.equal(options.headers.Authorization,'Bearer internal-only');assert.equal(options.redirect,'error');return new Response(data);};
 assert.deepEqual(await readPrivateContent('index.html',{token:{access_token:'internal-only',token_type:'Bearer',expires_in:3600}},{fetcher}),data);
 await assert.rejects(readPrivateContent('../index.html',{token:{access_token:'internal-only',token_type:'Bearer',expires_in:3600}},{fetcher}));
 await assert.rejects(readPrivateContent('index.html',{}, {fetcher}));
 await assert.rejects(readPrivateContent('index.html',{token:'legacy-string'},{fetcher}));
 await assert.rejects(readPrivateContent('index.html',{token:{access_token:'t',token_type:'wrong'}},{fetcher}));
 assert.equal(requests,1);
 await assert.rejects(readPrivateContent('index.html',{token:{access_token:'t',token_type:'Bearer',expires_in:3600}},{fetcher:async()=>new Response('denied',{status:403})}));
 await assert.rejects(readPrivateContent('index.html',{token:{access_token:'t',token_type:'Bearer',expires_in:3600}},{fetcher:async()=>new Response(Buffer.alloc(MAX_BYTES+1))}));
});

test('real reader is wired through authenticated handler with documented Yandex invocation token object',async()=>{
 const data=Buffer.from('cloud-context integration test');
 let count=0;
 const f=fixture((name,context)=>readPrivateContent(name,context,{fetcher:async(url,options)=>{
  count++;assert.equal(options.headers.Authorization,'Bearer internal-only');return new Response(data);
 }}));
 const r=await f.call(f.a,'a');
 assert.equal(r.statusCode,200);assert.deepEqual(Buffer.from(r.body,'base64'),data);assert.equal(count,1);
 const denied=await f.call(f.b,'b');assert.equal(denied.statusCode,403);assert.equal(count,1);
 const unavailable=await f.call(f.a,'a','index.html',{}, {token:'invalid-old-shape'});
 assert.equal(unavailable.statusCode,503);assert.equal(count,1);assert.ok(!JSON.stringify(unavailable).includes('invalid-old-shape'));
});
