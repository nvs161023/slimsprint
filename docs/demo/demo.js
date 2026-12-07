'use strict';
const days=[...document.querySelectorAll('.day')], buttons=[...document.querySelectorAll('[data-day]')];
function selectDay(n){days.forEach((day,i)=>day.hidden=i!==n-1);buttons.forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.day)===n)));}
buttons.forEach(b=>b.addEventListener('click',()=>selectDay(Number(b.dataset.day))));selectDay(1);
const checks=[...document.querySelectorAll('.shopping input[type=checkbox]')], status=document.getElementById('shopping-status');
function update(){status.textContent='Отмечено: '+checks.filter(c=>c.checked).length+' из '+checks.length;}
checks.forEach(c=>c.addEventListener('change',update));document.getElementById('clear').addEventListener('click',()=>{checks.forEach(c=>c.checked=false);update()});update();