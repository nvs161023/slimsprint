'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const docs=path.resolve(__dirname,'../docs');
const read=p=>fs.readFileSync(path.join(docs,p),'utf8');
test('Public offer, refund and contacts are reachable from landing and account',()=>{
 const home=read('index.html'),account=read('account/index.html');
 for(const p of ['offer.html','payment-and-refund.html','contacts.html','privacy-policy.html']){
  assert.ok(home.includes('href="'+p+'"'));
  assert.ok(account.includes(p));
  assert.ok(read(p).includes('531603515195'));
  assert.ok(read(p).includes('mailto:nvs16@ya.ru'));
 }
 for(const p of ['offer.html','payment-and-refund.html']){
  assert.match(read(p),/799/); assert.match(read(p),/30 календарных дней/);
  assert.match(read(p),/без автопродления|автоматическ|Автопродления/i);
 }
 assert.match(home,/Продажи ещё не открыты/);
 assert.doesNotMatch(home,/https:\/\/(?:mc\.yandex\.ru\/metrika\/tag|top-fwz1\.mail\.ru\/(?:counter|js\/code))/);
});
test('Analytics is opt-in, persistent, repeat-safe and revocable',()=>{
 const source=read('assets/analytics-consent.js');
 function fixture(choice){
  const nodes=Object.fromEntries(['analytics-preferences','analytics-allow','analytics-deny','analytics-settings'].map(k=>[k,{hidden:true,addEventListener(n,f){this[n]=f},focus(){},scrollIntoView(){}}]));
  const loaded=[];let reloads=0,saved=choice;const w={location:{reload(){reloads++}}};
  vm.runInNewContext(source,{window:w,document:{getElementById:k=>nodes[k],createElement:()=>({}),head:{appendChild:s=>loaded.push(s.src)}},localStorage:{getItem:()=>saved,setItem:(k,v)=>saved=v},Date});
  return {nodes,loaded,w,get saved(){return saved},get reloads(){return reloads}};
 }
 let a=fixture(null);assert.equal(a.loaded.length,0);assert.equal(a.nodes['analytics-preferences'].hidden,false);a.nodes['analytics-deny'].click();assert.equal(a.saved,'deny');assert.equal(a.loaded.length,0);
 a=fixture('deny');assert.equal(a.loaded.length,0);assert.equal(a.nodes['analytics-preferences'].hidden,true);a.nodes['analytics-settings'].click({preventDefault(){}});assert.equal(a.nodes['analytics-preferences'].hidden,false);a.nodes['analytics-allow'].click();assert.equal(a.saved,'allow');assert.equal(a.loaded.length,2);a.nodes['analytics-allow'].click();assert.equal(a.loaded.length,2);a.nodes['analytics-deny'].click();assert.equal(a.saved,'deny');assert.equal(a.reloads,1);
 a=fixture('allow');assert.equal(a.loaded.length,2);a.w.slimMailGoal('lead_success');assert.equal(a.w._tmr.length,2);
});
