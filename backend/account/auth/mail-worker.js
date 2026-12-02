'use strict';
const {emailOf}=require('./core');
function createWorker({transport,from,origin,now=Date.now}){
 return async event=>{
  if(!Array.isArray(event.messages)||event.messages.length>10)throw Error('Invalid mail queue event');
  for(const entry of event.messages){
   const raw=entry.details?.message?.body;if(typeof raw!=='string'||raw.length>2000)throw Error('Invalid mail queue message');
   let message;try{message=JSON.parse(raw)}catch{throw Error('Invalid mail queue message')}
   if(message?.skip===true)continue;
   if(!message||emailOf(message.email)!==message.email||!['verify','reset','reminder'].includes(message.kind)||!Number.isFinite(message.expiresAt))throw Error('Invalid mail queue message');
   if(message.expiresAt<=now())continue;
   if(message.kind==='reminder'){
    if(origin!=='https://stage.slimsprint.ru'||typeof message.messageId!=='string'||!/^[0-9a-f-]{36}-\d{4}-\d{2}-\d{2}-(?:meal[0-5]|weekly[0-4])(?:-(?:meal[0-5]|weekly[0-4])){0,6}$/.test(message.messageId)||message.expiresAt-now()>10*60000)throw Error('Invalid reminder');
    try{await transport.sendMail({from,to:message.email,subject:'SlimSprint — напоминание',text:'В личном кабинете доступно запланированное напоминание. Открыть кабинет: '+origin+'/account/\n\nЧтобы отказаться от писем, отключите email-напоминания в настройках кабинета.',messageId:'<'+message.messageId+'@stage.slimsprint.ru>',disableFileAccess:true,disableUrlAccess:true});}catch{throw Error('Mail delivery failed');}
    continue;
   }
   let link;try{link=new URL(message.link)}catch{throw Error('Invalid mail link')}
   const fields=new URLSearchParams(link.hash.slice(1));if(link.origin!==origin||link.pathname!=='/account/'||link.search||fields.get('email')!==message.email||fields.get('action')!==message.kind||!/^[A-Za-z0-9_-]{43}$/.test(fields.get('token')||''))throw Error('Invalid mail link');
   try{await transport.sendMail({from,to:message.email,subject:message.kind==='verify'?'SlimSprint — подтвердите почту':'SlimSprint — восстановление доступа',text:`${message.kind==='verify'?'Подтвердите адрес и задайте пароль':'Задайте новый пароль'}: ${link.href}\n\nЕсли вы не запрашивали это письмо, проигнорируйте его.`,disableFileAccess:true,disableUrlAccess:true});}catch{throw Error('Mail delivery failed');}
  }
  return {statusCode:200};
 };
}
let worker;
exports.createWorker=createWorker;
exports.handler=async event=>{
 if(!worker){const nodemailer=require('nodemailer');const {ACCOUNT_ORIGIN,SMTP_HOST,SMTP_PORT,SMTP_USER,SMTP_PASSWORD,SMTP_FROM}=process.env;if(!ACCOUNT_ORIGIN||new URL(ACCOUNT_ORIGIN).protocol!=='https:'||!SMTP_HOST||!SMTP_USER||!SMTP_PASSWORD||!SMTP_FROM||!['465','587'].includes(SMTP_PORT))throw Error('Mail configuration missing');const transport=nodemailer.createTransport({host:SMTP_HOST,port:Number(SMTP_PORT),secure:SMTP_PORT==='465',requireTLS:true,auth:{user:SMTP_USER,pass:SMTP_PASSWORD},connectionTimeout:5000,greetingTimeout:5000,socketTimeout:8000});worker=createWorker({transport,from:SMTP_FROM,origin:ACCOUNT_ORIGIN});}
 return worker(event);
};
