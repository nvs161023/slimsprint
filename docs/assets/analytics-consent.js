'use strict';
// Non-essential counters are loaded only after an affirmative choice on this page.
(() => {
  const key='slimsprint-analytics-v1';
  const panel=document.getElementById('analytics-preferences');
  const allow=document.getElementById('analytics-allow');
  const deny=document.getElementById('analytics-deny');
  const settings=document.getElementById('analytics-settings');
  if(!panel||!allow||!deny||!settings)return;
  let active=false, choice=null;
  try { choice=localStorage.getItem(key); } catch (_) {}
  function save(value){try{localStorage.setItem(key,value);}catch(_){}choice=value;}
  function load(src,id){const s=document.createElement('script');s.async=true;s.src=src;s.id=id;document.head.appendChild(s);}
  function start(){
    if(active)return;
    active=true;
    window.ym=window.ym||function(){(window.ym.a=window.ym.a||[]).push(arguments);};
    window.ym.l=Date.now();
    window.ym(114763779,'init',{webvisor:false,clickmap:true,accurateTrackBounce:true,trackLinks:true});
    window.slimGoal=function(name){if(active){try{window.ym(114763779,'reachGoal',name);}catch(_){}}};
    window._tmr=window._tmr||[];
    window._tmr.push({id:'3824928',type:'pageView',start:Date.now()});
    window.slimMailGoal=function(name){if(active){try{window._tmr.push({type:'reachGoal',id:3824928,goal:name});}catch(_){}}};
    load('https://mc.yandex.ru/metrika/tag.js?id=114763779','ss-metrika');
    load('https://top-fwz1.mail.ru/js/code.js','tmr-code');
    window.slimGoal('landing_view');
  }
  allow.addEventListener('click',()=>{save('allow');panel.hidden=true;start();});
  deny.addEventListener('click',()=>{
    save('deny');panel.hidden=true;
    if(active){active=false;window.location.reload();}
  });
  settings.addEventListener('click',e=>{e.preventDefault();panel.hidden=false;panel.scrollIntoView({block:'start'});allow.focus();});
  if(choice==='allow')start();
  else if(choice!=='deny')panel.hidden=false;
})();
