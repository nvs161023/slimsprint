'use strict';
// Trusted local operator CLI. Never publish as an HTTP endpoint.
// Read-only provider requests; no code path initiates a payment or refund.
const path=require('node:path');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile);
const {createLiveLedger,validEvidence,validRecovery,validClosure}=require('../backend/account/auth/live-refund-ledger');
const {validInvoice,PRICE}=require('../backend/account/payment-core');
const MERCHANT='slimsprint.ru',PREVIEW_TTL=5*60*1000;
const fail=error=>({error,changesMade:false});
const operatorId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
function argsOf(argv,actor){
 const [mode,command,invoice,requestId,amountText,decisionId,decision,...extra]=argv;
 if(!['--live-read-only','--apply-confirmed-refund','--apply-confirmed-payment','--apply-confirmed-closure'].includes(mode)||!validInvoice(invoice)||extra.length)return null;
 if(command==='inspect'&&mode==='--live-read-only'&&argv.length===3)return {mode,command,invoice};
 if(command==='recover'&&['--live-read-only','--apply-confirmed-payment'].includes(mode)&&argv.length===4){
  const e={invoice,decisionId:requestId,operatorId:actor,providerConfirmed:true,cabinetVerified:true};
  return validRecovery(e)?{mode,command,invoice,e}:null;
 }
 if(command==='close'&&['--live-read-only','--apply-confirmed-closure'].includes(mode)&&argv.length===4){
  const e={invoice,decisionId:requestId,operatorId:actor,providerState:10,permanentlyUnpayable:true,noFundsConfirmed:true};
  return validClosure(e)?{mode,command,invoice,e}:null;
 }
 if(command!=='refund'||!['--live-read-only','--apply-confirmed-refund'].includes(mode)||argv.length!==7||!['terminate','keep'].includes(decision)||!operatorId(actor)||!/^\d{1,5}$/.test(amountText))return null;
 const e={invoice,requestId,amount:Number(amountText),decisionId,operatorId:actor,terminateOrder:decision==='terminate',providerStatus:'finished',originalInvoiceVerified:true};
 return validEvidence(e)?{mode,command,invoice,e}:null;
}
function configOf(env){
 // No ambient stage/application configuration. Require a separately named
 // production endpoint and credential set; only the official Yandex DocAPI host.
 if(env.SLIMSPRINT_OPERATOR_ENV!=='production'||!operatorId(env.SLIMSPRINT_OPERATOR_ID))return null;
 const endpoint=env.SLIMSPRINT_OPERATOR_YDB_ENDPOINT,table=env.SLIMSPRINT_OPERATOR_YDB_TABLE,db=env.SLIMSPRINT_OPERATOR_DATABASE_ID;
 let url;try{url=new URL(endpoint);}catch{return null;}
 if(url.origin!=='https://docapi.serverless.yandexcloud.net'||url.username||url.password||url.search||url.hash||
 !/^\/ru-central1\/[a-z0-9]{10,40}\/[a-z0-9]{10,40}\/?$/.test(url.pathname)||url.pathname.replace(/\/$/,'').split('/').at(-1)!==db||
 typeof table!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(table)||/stage|test|demo/i.test(table))return null;
 const accessKeyId=env.SLIMSPRINT_OPERATOR_ACCESS_KEY_ID,secretAccessKey=env.SLIMSPRINT_OPERATOR_SECRET_ACCESS_KEY;
 const password2=env.SLIMSPRINT_OPERATOR_ROBOKASSA_PASSWORD2,algorithm=env.SLIMSPRINT_OPERATOR_HASH||'sha256';
 if(!accessKeyId||!secretAccessKey||typeof password2!=='string'||password2.length<16||password2.length>128||/[:\s\x00-\x1f\x7f]/.test(password2)||!['sha256','sha512','md5'].includes(algorithm))return null;
 return {actor:env.SLIMSPRINT_OPERATOR_ID,endpoint:url.href,table,accessKeyId,secretAccessKey,password2,algorithm};
}
function paymentOK(r,invoice,status='paid'){
 return ['paid','pending','closed'].includes(status)&&r?.invoice===invoice&&r.local_status===status&&r.finding===(status==='paid'?'payment_status_matches':'provider_paid_local_'+status)&&r.provider_state===100&&r.result_code===0&&
 r.provider_out_kopecks===PRICE&&r.amount_matches===true&&r.currency_matches===true&&r.live_marker_matches===true&&r.changes_made===false;
}
function closureOK(r,invoice,status){
 return ['pending','closed'].includes(status)&&r?.invoice===invoice&&r.local_status===status&&r.result_code===0&&r.provider_state===10&&r.finding==='provider_canceled_review_required'&&r.changes_made===false;
}
function refundOK(r,e){return r?.request_id===e.requestId&&r.expected_kopecks===e.amount&&r.finding==='provider_refund_finished'&&r.changes_made===false;}
async function runOperation({args,ledger,verifyPayment,verifyRefund,confirm,report=()=>{},now=Date.now,canWrite=false}){
 let writeAttempted=false;
 try{
  const local=await ledger.inspect(args.invoice);if(local.error)return fail(local.error);
  const payment=await verifyPayment(args.invoice,local.status);
  if(args.command==='inspect')return {invoice:args.invoice,local,providerFinding:payment?.finding||'unverified',changesMade:false};
  const e=args.e;
  if(args.command==='close'){
   if(!closureOK(payment,e.invoice,local.status))return fail('provider_not_confirmed');
   const review='ЗАКРЫТИЕ СВЕРЕНО '+e.invoice+' '+e.decisionId;
   if(!await confirm('Требуется письменное подтверждение Robokassa: именно этот счёт не оплачен, нет незавершённых списаний, старая ссылка окончательно непригодна к оплате. Код 10 сам по себе недостаточен. Сохраните доказательство под GUID решения.\nВведите: '+review,review))return fail('closure_not_confirmed');
   const preview=await ledger.previewClosure(e);if(preview.error)return fail(preview.error);
   const previewAt=now(),view={...preview,kind:'closure',decisionId:e.decisionId,previewAt,changesMade:false};
   report(view);
   if(preview.duplicate)return {recorded:true,duplicate:true,changesMade:false,accessUntil:preview.accessUntil};
   if(args.mode!=='--apply-confirmed-closure')return {previewOnly:true,...view};
   if(!canWrite)return fail('write_disabled');
   const commit='ЗАКРЫТЬ '+e.invoice+' '+e.decisionId;
   if(!await confirm('Закрывается только локальная попытка; деньги и доступ не изменяются. Новый счёт создастся только по запросу клиента.\nВведите: '+commit,commit))return fail('write_not_confirmed');
   if(now()-previewAt>PREVIEW_TTL||now()<previewAt)return fail('preview_expired');
   if(!closureOK(await verifyPayment(e.invoice,local.status),e.invoice,local.status))return fail('provider_changed');
   if(now()-previewAt>PREVIEW_TTL||now()<previewAt)return fail('preview_expired');
   writeAttempted=true;
   const result=await ledger.recordConfirmedClosure(e,preview.version);
   if(result.error)return fail(result.error);
   return {...result,changesMade:!result.duplicate};
  }
  if(args.command==='recover'){
   if(!paymentOK(payment,e.invoice,local.status))return fail('provider_not_confirmed');
   if(local.status==='paid')return {recorded:true,duplicate:true,changesMade:false,accessUntil:local.accessUntil};
   const review='СВЕРЕН '+e.invoice+' '+e.decisionId;
   if(!await confirm('В официальном кабинете Robokassa проверьте исходный оплаченный счёт, отсутствие возврата/спора/отмены и документируйте решение. Не полагайтесь на скриншот покупателя.\nВведите: '+review,review))return fail('cabinet_not_confirmed');
   const preview=await ledger.previewRecovery(e);if(preview.error)return fail(preview.error);
   const previewAt=now(),view={...preview,kind:'recovery',decisionId:e.decisionId,previewAt,changesMade:false};
   report(view);
   if(preview.duplicate)return {recorded:true,duplicate:true,changesMade:false,accessUntil:preview.accessUntil};
   if(args.mode!=='--apply-confirmed-payment')return {previewOnly:true,...view};
   if(!canWrite)return fail('write_disabled');
   const commit='АКТИВИРОВАТЬ '+e.invoice+' '+e.decisionId;
   if(!await confirm('Это выдача уже оплаченного доступа, не новое списание.\nВведите: '+commit,commit))return fail('write_not_confirmed');
   if(now()-previewAt>PREVIEW_TTL||now()<previewAt)return fail('preview_expired');
   if(!paymentOK(await verifyPayment(e.invoice,local.status),e.invoice,local.status))return fail('provider_changed');
   if(now()-previewAt>PREVIEW_TTL||now()<previewAt)return fail('preview_expired');
   writeAttempted=true;
   const result=await ledger.recoverConfirmedPayment(e,preview.version);
   if(result.error)return fail(result.error);
   return {...result,changesMade:!result.duplicate};
  }
  if(!paymentOK(payment,e.invoice)||!refundOK(await verifyRefund(e.requestId,e.amount),e))return fail('provider_not_confirmed');
  // GetState does NOT prove requestId belongs to the invoice. The operator must
  // independently check both in the trusted merchant cabinet, not a customer's screenshot.
  const link='СВЯЗЬ '+e.invoice+' '+e.requestId;
  if(!await confirm('Сверьте в кабинете Robokassa связь исходного счёта и заявки, а также решение.\nВведите: '+link,link))return fail('binding_not_confirmed');
  const preview=await ledger.previewConfirmedRefund(e);if(preview.error)return fail(preview.error);
  const previewAt=now();
  const view={...preview,requestId:e.requestId,decisionId:e.decisionId,refundAmount:e.amount,terminateOrder:e.terminateOrder,previewAt,changesMade:false};
  report(view);
  if(preview.duplicate)return {recorded:true,duplicate:true,changesMade:false,accessUntil:preview.accessUntil};
  if(args.mode!=='--apply-confirmed-refund')return {previewOnly:true,...view};
  if(!canWrite)return fail('write_disabled');
  const commit='ЗАПИСАТЬ '+e.invoice+' '+e.requestId+' '+e.amount+' '+(e.terminateOrder?'terminate':'keep');
  if(!await confirm('Это НЕ возврат денег, а запись фактически выполненного возврата и изменение доступа.\nВведите: '+commit,commit))return fail('write_not_confirmed');
  if(now()-previewAt>PREVIEW_TTL||now()<previewAt)return fail('preview_expired');
  // Recheck the provider after confirmation. A changed/unknown result blocks writing.
  if(!paymentOK(await verifyPayment(e.invoice,'paid'),e.invoice)||!refundOK(await verifyRefund(e.requestId,e.amount),e))return fail('provider_changed');
  if(now()-previewAt>PREVIEW_TTL||now()<previewAt)return fail('preview_expired');
  // The account row revision must still match. Recompute time-dependent period
  // boundaries at commit time, never silently accept changes to orders.
  writeAttempted=true;
  const result=await ledger.recordConfirmedRefund(e,preview.version);
  if(result.error)return fail(result.error);
  return {...result,changesMade:!result.duplicate};
 }catch{
  // Write transport can fail after commit: never claim failure means no change.
  return writeAttempted?{error:'operation_outcome_unknown',changesMade:'unknown',retry:'review_exact_same_request_only'}:fail('check_unavailable');
 }
}
function createProvider(config){
 const script=path.join(__dirname,'robokassa_reconcile.py');
 const interpreter=process.platform==='win32'?'python':'python3';
 async function call(args){
  // Do not pass database credential environment variables to Python.
  const env={PATH:process.env.PATH||'',SystemRoot:process.env.SystemRoot||'',ROBOKASSA_LIVE_MERCHANT:MERCHANT,
    ROBOKASSA_LIVE_HASH:config.algorithm,ROBOKASSA_LIVE_PASSWORD2:config.password2};
  let stdout;
  try{({stdout}=await exec(interpreter,['-I',script,'--live-read-only',...args],{env,timeout:18000,maxBuffer:16384,windowsHide:true}));}
  catch(e){if(e.code!==2||typeof e.stdout!=='string')return null;stdout=e.stdout;}
  try{const parsed=JSON.parse(stdout);return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;}catch{return null;}
 }
 return {verifyPayment:(invoice,status)=>call(['payment','--invoice',invoice,'--local-status',status]),
  verifyRefund:(id,n)=>call(['refund','--request-id',id,'--expected-kopecks',String(n)])};
}
async function main(){
 const config=configOf(process.env),args=config&&argsOf(process.argv.slice(2),config.actor);
 if(!config||!args){console.error('Configuration or arguments invalid. No request made. See operator runbook.');return 2;}
 if(!process.stdin.isTTY||!process.stdout.isTTY){console.error('Private interactive terminal required. No request made.');return 2;}
 const canWrite=process.env.SLIMSPRINT_OPERATOR_WRITE_ENABLED==='1';
 if(args.mode!=='--live-read-only'&&!canWrite){console.error('Write disabled. No request made.');return 2;}
 const {DynamoDBClient,GetItemCommand,PutItemCommand}=require('../backend/account/auth/node_modules/@aws-sdk/client-dynamodb');
 const {createRepository}=require('../backend/account/auth/ydb');
 const client=new DynamoDBClient({region:'ru-central1',endpoint:config.endpoint,maxAttempts:1,credentials:{accessKeyId:config.accessKeyId,secretAccessKey:config.secretAccessKey},
  requestHandler:{connectionTimeout:3000,requestTimeout:5000}});
 const repo=createRepository({client,table:config.table,GetItemCommand,PutItemCommand});
 // Separate deadline per local operation; time spent reading prompts is not DB latency.
 const limited={get:key=>repo.withinBudget(()=>repo.get(key)),cas:(...v)=>repo.withinBudget(()=>repo.cas(...v))};
 const ledger=createLiveLedger({repo:limited,merchant:MERCHANT});
 const readline=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
 try{
  const date=t=>t?new Date(t).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'Нет оплаченного доступа';
  const rub=n=>(n/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
  const result=await runOperation({args,ledger,...createProvider(config),canWrite,
   confirm:async(prompt,expected)=>(await readline.question(prompt+'\n> ')).trim()===expected,
   report:r=>{console.log('\nПРЕДВАРИТЕЛЬНЫЙ РАСЧЁТ · деньги не переводятся');
    console.log('Счёт: '+r.invoice+' · '+(r.kind==='recovery'?'восстановление оплаченного доступа':r.kind==='closure'?'закрытие неоплаченной попытки':'возврат: '+rub(r.refundAmount)));
    console.log('Доступ до: '+date(r.accessUntil)+' → '+date(r.afterAccessUntil)+' (на момент расчёта)');
    if(!r.kind){console.log('Всего возвращено по заказу: '+rub(r.afterRefundedAmount));
    console.log('Доступ по заказу: '+(r.afterTerminated?'прекращён':'сохранён'));}
    console.log('Решение: '+r.decisionId);}});
  console.log(JSON.stringify(result,null,2));return result.error?2:0;
 }finally{readline.close();client.destroy();}
}
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(()=>{console.error('Operator unavailable; verify exact request state before retrying.');process.exitCode=2;});
module.exports={argsOf,configOf,paymentOK,refundOK,runOperation};
