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
    const url=origin+'/account/';
    const quick=message.actionToken;
    if(quick!==undefined&&(!/^[A-Za-z0-9_-]{43}$/.test(quick)||!/^[0-9a-f-]{36}-\d{4}-\d{2}-\d{2}-meal[0-5]$/.test(message.messageId)))throw Error('Invalid reminder action');
    const quickUrl=quick?url+'#action=meal-reminder&token='+quick:null;
    const subject='SlimSprint — небольшое напоминание для вас';
    const text='Здравствуйте!\n\nНебольшая пауза, чтобы позаботиться о себе. Вы выбрали это время для напоминания. Когда будет удобно, загляните в свой личный кабинет: там можно посмотреть меню и добавить отметку.\n\nЕсли планы на сегодня изменились — это нормально. Действуйте в своём темпе.\n\nОткрыть личный кабинет: '+url+ (quickUrl?'\n\nЕсли вы уже поели, подтвердите отметку без входа: '+quickUrl:'')+'\n\nС заботой, команда SlimSprint\n\nЧтобы отказаться от писем, отключите email-напоминания в настройках кабинета.';
    const html=`<!doctype html><html lang="ru"><body style="margin:0;padding:24px 12px;background:#f4f6f0;font-family:Arial,sans-serif;color:#203b30"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#fff;border:1px solid #dce5d8;border-radius:20px"><tr><td style="padding:28px 24px"><p style="font-size:20px;font-weight:bold;color:#246344;margin:0 0 24px">SlimSprint</p><p style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#617d6b;margin:0 0 10px">Личное напоминание</p><h1 style="font-size:26px;line-height:1.2;margin:0 0 18px">Небольшая пауза для себя</h1><p style="font-size:16px;line-height:1.6;margin:0 0 14px">Здравствуйте! Вы выбрали это время для напоминания. Когда будет удобно, загляните в свой личный кабинет: там можно посмотреть меню и добавить отметку.</p><p style="font-size:16px;line-height:1.6;margin:0 0 24px">Если планы на сегодня изменились — это нормально. Действуйте в своём темпе.</p>${quickUrl?`<p style="font-size:15px;line-height:1.5">Уже поели? Отметьте это в дневнике без входа в аккаунт.</p><table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#246344" style="border-radius:11px"><a href="${quickUrl.replace('&','&amp;')}" style="display:inline-block;padding:14px 22px;font-size:15px;font-weight:bold;color:#fff;text-decoration:none">Я поел(а)</a></td></tr></table><p style="font-size:13px;color:#617365">Откроется короткая страница подтверждения. Ссылка действует 24 часа.</p>`:''}<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#246344" style="border-radius:11px"><a href="${url}" style="display:inline-block;padding:14px 22px;font-size:15px;font-weight:bold;color:#fff;text-decoration:none">Открыть личный кабинет</a></td></tr></table><p style="font-size:14px;line-height:1.5;margin:24px 0 0">С заботой,<br>команда SlimSprint</p><hr style="border:0;border-top:1px solid #dce5d8;margin:24px 0 16px"><p style="font-size:12px;color:#617365;line-height:1.5;margin:0">Вы получили это письмо, потому что включили напоминания. Чтобы отказаться от писем, отключите email-напоминания в настройках <a href="${url}" style="color:#246344">личного кабинета</a>.</p></td></tr></table></td></tr></table></body></html>`;
    try{await transport.sendMail({from,to:message.email,subject,text,html,messageId:'<'+message.messageId+'@stage.slimsprint.ru>',disableFileAccess:true,disableUrlAccess:true});}catch{throw Error('Mail delivery failed');}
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

