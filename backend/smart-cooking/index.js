'use strict';
const {createHandler}=require('./core');
const {createYdbRepository}=require('./ydb');
let handler;
exports.handler=async event=>{
 try{
  if(!handler){
   const {DynamoDBClient,GetItemCommand,PutItemCommand}=require('@aws-sdk/client-dynamodb');
   const {YDB_DOCUMENT_ENDPOINT,YDB_SMART_COOKING_TABLE,SESSION_JWT_SECRET,SESSION_JWT_ISSUER,SESSION_JWT_AUDIENCE}=process.env;
   if(!YDB_DOCUMENT_ENDPOINT||!YDB_SMART_COOKING_TABLE||!SESSION_JWT_SECRET||Buffer.byteLength(SESSION_JWT_SECRET)<32||!SESSION_JWT_ISSUER||!SESSION_JWT_AUDIENCE)throw Error('configuration');
   const endpoint=new URL(YDB_DOCUMENT_ENDPOINT);if(endpoint.protocol!=='https:')throw Error('configuration');
   const client=new DynamoDBClient({region:'ru-central1',endpoint:endpoint.href});
   handler=createHandler({repo:createYdbRepository({client,table:YDB_SMART_COOKING_TABLE,GetItemCommand,PutItemCommand}),auth:{secret:SESSION_JWT_SECRET,issuer:SESSION_JWT_ISSUER,audience:SESSION_JWT_AUDIENCE}});
  }
  return handler(event);
 }catch{return {statusCode:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({error:'not_configured'})}}
};
