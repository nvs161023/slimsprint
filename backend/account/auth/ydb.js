'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const {performance}=require('node:perf_hooks');

const OPERATION_TIMEOUT_MS=6000, READ_RETRY_TIMEOUT_MS=3000, REQUEST_BUDGET_MS=15000;
const kinds=new Set(['timeout','connect_timeout','credentials','permission','throttled','network','not_found','service','invalid_response','unknown']);
const phases=new Set(['before_transport','transport_pipeline','response','budget','unknown']);
class StorageFailure extends Error {
 constructor(kind,phase,operation){
  super('Storage operation unavailable');this.name='StorageFailure';
  this.kind=kinds.has(kind)?kind:'unknown';this.phase=phases.has(phase)?phase:'unknown';
  // A timed-out conditional write may have committed; never report success or a CAS conflict.
  if(operation==='write')this.writeOutcome='unknown';
 }
}
function failureKind(error){
 if(error instanceof StorageFailure)return error.kind;
 const name=error?.name,code=error?.code,status=error?.$metadata?.httpStatusCode;
 if(['CredentialsProviderError','UnrecognizedClientException','InvalidSignatureException','SignatureDoesNotMatch','InvalidClientTokenId','ExpiredTokenException','InvalidAccessKeyId'].includes(name))return 'credentials';
 if(['AccessDeniedException','AccessDenied','ForbiddenException','UnauthorizedException'].includes(name)||status===401||status===403)return 'permission';
 if(['ProvisionedThroughputExceededException','ThrottlingException','Throttling','RequestLimitExceeded','TooManyRequestsException'].includes(name)||status===429)return 'throttled';
 if(name==='ResourceNotFoundException')return 'not_found';
 if(['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','EHOSTUNREACH','ENETUNREACH','EPIPE','ETIMEDOUT'].includes(code))return 'network';
 if(name==='TimeoutError'&&typeof error.message==='string'&&error.message.startsWith('Socket timed out without establishing a connection'))return 'connect_timeout';
 if(['AbortError','TimeoutError','RequestTimeout','RequestTimeoutException'].includes(name))return 'timeout';
 if(Number.isInteger(status)&&status>=500&&status<=599)return 'service';
 return 'unknown';
}
function storageFailureInfo(error){
 return {kind:failureKind(error),phase:error instanceof StorageFailure?error.phase:'unknown'};
}
// All conditional operations are atomic within a Document API row.
// One application deadline limits both SDK/credential resolution and transport wait.
function createRepository({client,table,GetItemCommand,PutItemCommand,operationTimeoutMs=OPERATION_TIMEOUT_MS,requestBudgetMs=REQUEST_BUDGET_MS,readRetryTimeoutMs=READ_RETRY_TIMEOUT_MS,clock=()=>performance.now()}){
 if(!table||!client||!Number.isFinite(operationTimeoutMs)||operationTimeoutMs<=0||!Number.isFinite(requestBudgetMs)||requestBudgetMs<=0||!Number.isFinite(readRetryTimeoutMs)||readRetryTimeoutMs<0)throw Error('Missing storage configuration');
 const requests=new AsyncLocalStorage(),operations=new AsyncLocalStorage();
 // A marker only; no request content, keys, credentials, or raw responses are logged.
 // Entering deserialize middleware means the signed request reached the transport pipeline,
 // not necessarily that a connection was established or the remote service received it.
 client.middlewareStack?.add?.(next=>async args=>{
  const trace=operations.getStore();if(trace)trace.phase='transport_pipeline';
  const result=await next(args);if(trace)trace.phase='response';return result;
 },{name:'slimsprintStoragePhase',step:'deserialize',priority:'high'});
 async function send(command,operation,limit=operationTimeoutMs){
  const deadline=requests.getStore();
  const remaining=deadline===undefined?limit:Math.min(limit,deadline-clock());
  if(remaining<=0)throw new StorageFailure('timeout','budget',operation);
  const controller=new AbortController(),trace={phase:'before_transport'};let timer;
  try{
   return await Promise.race([
    new Promise((_,reject)=>{timer=setTimeout(()=>{reject(new StorageFailure('timeout',trace.phase,operation));controller.abort();},Math.max(1,Math.ceil(remaining)));}),
    operations.run(trace,()=>Promise.resolve().then(()=>client.send(command,{abortSignal:controller.signal})))
   ]);
  }catch(error){
   if(operation==='write'&&error?.name==='ConditionalCheckFailedException')throw error;
   if(error instanceof StorageFailure)throw error;
   throw new StorageFailure(failureKind(error),trace.phase,operation);
  }finally{clearTimeout(timer);}
 }
 async function read(input){
  try{return await send(new GetItemCommand(input),'read');}
  catch(error){
   // A strongly consistent read has no write side effects. One short rescue attempt
   // is allowed only for a transient failure after entering the transport pipeline.
   // Writes, credentials, permissions, malformed responses and exhausted budgets never retry.
   const deadline=requests.getStore(),remaining=deadline===undefined?readRetryTimeoutMs:Math.min(readRetryTimeoutMs,deadline-clock());
   if(!(error instanceof StorageFailure)||error.phase!=='transport_pipeline'||
      !['timeout','connect_timeout','network','service'].includes(error.kind)||remaining<Math.min(1000,readRetryTimeoutMs)||remaining<=0)throw error;
   return send(new GetItemCommand(input),'read',remaining);
  }
 }
 return {
  withinBudget(fn){return requests.run(clock()+requestBudgetMs,fn);},
  async get(pk){
   const response=await read({TableName:table,Key:{pk:{S:pk}},ConsistentRead:true});
   if(!response||typeof response!=='object')throw new StorageFailure('invalid_response','response','read');
   const item=response.Item;if(item===undefined)return null;
   const version=Number(item?.revision?.N),payload=item?.payload?.S;
   if(!Number.isSafeInteger(version)||version<1||typeof payload!=='string')throw new StorageFailure('invalid_response','response','read');
   try{return {version,value:JSON.parse(payload)};}catch{throw new StorageFailure('invalid_response','response','read');}
  },
  async cas(pk,version,value,expiresAt){
   const Item={pk:{S:pk},revision:{N:String(version+1)},payload:{S:JSON.stringify(value)}};if(Number.isFinite(expiresAt))Item.expires_at={N:String(Math.floor(expiresAt/1000))};
   const input={TableName:table,Item,ConditionExpression:version===0?'attribute_not_exists(pk)':'#v = :expected'};if(version!==0){input.ExpressionAttributeNames={'#v':'revision'};input.ExpressionAttributeValues={':expected':{N:String(version)}};}
   try{
    const response=await send(new PutItemCommand(input),'write');
    if(!response||typeof response!=='object')throw new StorageFailure('invalid_response','response','write');
    return true;
   }catch(error){if(error?.name==='ConditionalCheckFailedException')return false;throw error;}
  }
 };
}
module.exports={createRepository,StorageFailure,storageFailureInfo};
