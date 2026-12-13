'use strict';
const {createHandler,emailOf}=require('./core');
const notifications=require('./notifications');
const {configFromEnv}=require('./payments');
const {liveConfigFromEnv}=require('./live-payments');
const {createRepository}=require('./ydb');
const {readPrivateContent}=require('./private-content');
// The deployment bundle copies the existing validator; development uses its source unchanged.
function diaryValidator(){try{return require('./smart-cooking-core').validState;}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;return require('../../smart-cooking/core').validState;}}
let handler, scheduler, repository;
exports.handler=async (event,context)=>{
 try{
  if(!handler){
   const {DynamoDBClient,GetItemCommand,PutItemCommand}=require('@aws-sdk/client-dynamodb');
   const {SQSClient,SendMessageCommand}=require('@aws-sdk/client-sqs');
   const {YDB_DOCUMENT_ENDPOINT,YDB_ACCOUNT_TABLE,ACCOUNT_KEY_SECRET,ACCOUNT_ORIGIN,ACCOUNT_DEMO,YMQ_ENDPOINT,YMQ_MAIL_QUEUE_URL}=process.env;
   if(!YDB_DOCUMENT_ENDPOINT||!YDB_ACCOUNT_TABLE||!ACCOUNT_KEY_SECRET||!ACCOUNT_ORIGIN||!YMQ_ENDPOINT||!YMQ_MAIL_QUEUE_URL)throw Error('configuration');
   const endpoint=new URL(YDB_DOCUMENT_ENDPOINT),queueEndpoint=new URL(YMQ_ENDPOINT),queueUrl=new URL(YMQ_MAIL_QUEUE_URL);if([endpoint,queueEndpoint,queueUrl,new URL(ACCOUNT_ORIGIN)].some(u=>u.protocol!=='https:')||queueEndpoint.origin!==queueUrl.origin)throw Error('configuration');
   const queue=new SQSClient({region:'ru-central1',endpoint:queueEndpoint.href});
   const mailer={send:message=>queue.send(new SendMessageCommand({QueueUrl:queueUrl.href,MessageBody:JSON.stringify(message)}))};
   // Keep one SDK attempt per conditional operation; an uncertain write must not become a false conflict.
   const client=new DynamoDBClient({region:'ru-central1',endpoint:endpoint.href,maxAttempts:1,
    requestHandler:{connectionTimeout:3000,requestTimeout:5000}});
   const repo=createRepository({client,table:YDB_ACCOUNT_TABLE,GetItemCommand,PutItemCommand});repository=repo;
   scheduler=ACCOUNT_DEMO==='1'&&ACCOUNT_ORIGIN==='https://stage.slimsprint.ru'?()=>notifications.tick({repo,mailer,demo:true,emailOf}):null;
   handler=createHandler({repo,mailer,validDiary:diaryValidator(),secret:ACCOUNT_KEY_SECRET,origin:ACCOUNT_ORIGIN,demo:ACCOUNT_DEMO==='1',testPaymentConfig:configFromEnv(process.env),livePaymentConfig:liveConfigFromEnv(process.env),readContent:ACCOUNT_ORIGIN==='https://slimsprint.ru'&&ACCOUNT_DEMO!=='1'?readPrivateContent:null,onMailError:()=>console.error('Account mail enqueue failed')});
  }
  if(scheduler&&!notifications.isHttp(event))return notifications.runTimer({repo:repository,event,tick:scheduler});
  return repository.withinBudget(()=>handler(event,context));
 }catch{return {statusCode:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({error:'not_configured'})};}
};
