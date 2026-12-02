/* Smart Cooking: pure state transitions and derived food balance. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmartCooking = api;
})(typeof globalThis === 'object' ? globalThis : this, function() {
  'use strict';
  const num = n => Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const foodKey = (week,id) => JSON.stringify([week,String(id)]);
  const mealKey = (week,i,j,m) => [week,i,j,m.free?'free':m.recipe.id,m.free?m.k:m.scale.toFixed(5)].join(':');
  const groupKey = (week,g) => JSON.stringify([week,g.start,g.end,g.slot,g.recipe.id,g.scale,g.count]);
  function readKey(k) { try { const a=JSON.parse(k); return Array.isArray(a)?a:[]; } catch { return []; } }
  function normalizeState(x) {
    if (!x || typeof x !== 'object') x={};
    const map=k=>x[k] && typeof x[k]==='object' && !Array.isArray(x[k]) ? x[k] : {};
    const state={checks:map('checks'),weights:Array.isArray(x.weights)?x.weights:[],plans:map('plans'),ratings:map('ratings'),prepared:map('prepared'),pantry:map('pantry'),purchased:map('purchased'),purchases:map('purchases'),version:2};
    // Legacy checkbox quantities are not an event log: retain only the largest marked quantity per week/product.
    if (x.version!==2) {
      for (const [k,v] of Object.entries(state.purchased)) {
        const [w,id,grams]=readKey(k); if (!v || !Number.isInteger(w) || w<0 || w>4 || !/^\d+$/.test(id) || !num(grams)) continue;
        const key=foodKey(w,id), old=state.purchases[key]||[];
        if (!old.length || num(old[0].grams)<num(grams)) state.purchases[key]=[{grams:num(grams),legacy:true}];
      }
    }
    return state;
  }
  function groupMeals(week,g,days) {
    return Array.from({length:g.count},(_,z)=>mealKey(week,g.start+z,g.slot,days[g.start+z][g.slot]));
  }
  function portionState(state,week,g,days) {
    const record=state.prepared[groupKey(week,g)];
    const consumed=groupMeals(week,g,days).filter(k=>!!state.checks[k]).length;
    const discarded=Math.min(g.count,Math.floor(num(record?.discarded)));
    return {record, consumed, discarded, remaining:record?Math.max(0,g.count-consumed-discarded):null};
  }
  function setPrepared(state,week,g,days,value,at=new Date().toISOString()) {
    const key=groupKey(week,g), p=portionState(state,week,g,days);
    if (!!p.record===value) return;
    if (!value && (p.consumed||p.discarded)) throw Error('Сначала отмените отметки о съеденных и списанных порциях.');
    if (value) state.prepared[key]={at,discarded:0}; else delete state.prepared[key];
  }
  function setConsumed(state,week,i,j,m,value,groups,days) {
    const key=mealKey(week,i,j,m);
    if (!!state.checks[key]===value) return;
    if (value&&!m.free) {
      const g=groups.find(g=>g.slot===j&&g.start<=i&&i<=g.end);
      if (g) {const p=portionState(state,week,g,days);if(p.record&&p.remaining===0)throw Error('Все приготовленные порции уже отмечены или списаны. Отмените неверную отметку.');}
    }
    if(value) state.checks[key]=true;else delete state.checks[key];
  }
  function discard(state,week,g,days,delta) {
    const p=portionState(state,week,g,days);
    if(!p.record || ![-1,1].includes(delta) || delta===1&&p.remaining===0 || delta===-1&&p.discarded===0) return false;
    state.prepared[groupKey(week,g)]={...p.record,discarded:p.discarded+delta};return true;
  }
  function registerPurchase(state,week,id,grams,at=new Date().toISOString()) {
    if (!Number.isFinite(grams)||grams<=0||grams>100000) throw Error('Проверьте количество покупки.');
    const k=foodKey(week,id);state.purchases[k]=[...(state.purchases[k]||[]),{grams,at}];
  }
  function undoPurchase(state,week,id) { const k=foodKey(week,id); const entries=state.purchases[k]||[];if(entries.length<2)delete state.purchases[k];else state.purchases[k]=entries.slice(0,-1); }
  function balance(state,week,days,groups) {
    const rows={}; const get=id=>rows[id]??={planned:0,used:0,opening:0,purchased:0,remaining:0,shortage:0,toBuy:0};
    for (const row of days) for (const m of row) if(!m.free) for(const [id,g] of m.recipe.ingredients)get(id).planned+=g*m.scale;
    for (const g of groups) {
      const p=portionState(state,week,g,days);
      const used=p.record?g.count:p.consumed;
      for (const [id,grams] of g.recipe.ingredients) get(id).used+=grams*g.scale*used;
    }
    for (const k of [...Object.keys(state.pantry),...Object.keys(state.purchases)]) {
      const [w,id]=readKey(k); if(w===week&&/^\d+$/.test(id))get(id);
    }
    for (const [id,r] of Object.entries(rows)) {
      const key=foodKey(week,id);
      r.opening=num(state.pantry[key]);
      r.purchased=(Array.isArray(state.purchases[key])?state.purchases[key]:[]).reduce((a,p)=>a+num(p.grams),0);
      const physical=r.opening+r.purchased-r.used;
      r.remaining=Math.max(0,physical); r.shortage=Math.max(0,-physical);
      r.toBuy=Math.max(0,Math.ceil(r.planned-r.used-r.remaining-1e-8));
    }
    return rows;
  }
  function weekHasActivity(state,week) {
    return Object.entries(state.checks).some(([k,v])=>v&&k.startsWith(week+':')) || Object.entries(state.prepared).some(([k,v])=>v&&readKey(k)[0]===week);
  }
  function transact(state,change,save) {
    const snapshot=JSON.parse(JSON.stringify(state));
    try {const result=change();if(!save())throw Error('Не удалось сохранить изменение.');return result;} catch(e) {for(const k of Object.keys(state)) delete state[k];Object.assign(state,snapshot);throw e;}
  }
  // Shopping quantities are estimates for convenient retail purchases, not recipe portions.
  // Amounts in the ledger remain grams of edible product; exact actual purchases can be entered.
  const shopCategories=[
    ['vegetables','Овощи, зелень и грибы',[[168409,'Огурцы'],[168448,'Тыква'],[168462,'Шпинат'],[169228,'Баклажаны'],[169251,'Шампиньоны'],[169291,'Кабачки'],[169975,'Капуста белокочанная'],[170000,'Лук репчатый'],[170026,'Картофель'],[170108,'Перец сладкий'],[170379,'Брокколи'],[170393,'Морковь'],[170457,'Помидоры'],[321360,'Томаты черри'],[321611,'Фасоль стручковая консервированная'],[324653,'Огурцы маринованные'],[326196,'Кейл приготовленный'],[746777,'Сальса'],[323505,'Кейл'],[333281,'Томаты консервированные'],[746764,'Морковь замороженная'],[746769,'Салат ромэн'],[747447,'Брокколи'],[790577,'Лук красный'],[790646,'Лук жёлтый'],[1104647,'Чеснок'],[1104962,'Лук белый']]],
    ['fruit','Фрукты и ягоды',[[167746,'Лимоны'],[167755,'Малина'],[167762,'Клубника'],[168153,'Киви'],[169097,'Апельсины'],[169118,'Груши'],[169910,'Манго'],[169928,'Персики'],[169949,'Сливы'],[171688,'Яблоки'],[171697,'Абрикосы'],[171711,'Голубика'],[173944,'Бананы'],[325287,'Сок грейпфрутовый'],[325430,'Персики'],[327046,'Киви'],[327357,'Нектарины'],[746768,'Инжир сушёный'],[746770,'Дыня'],[746771,'Апельсины навел'],[746773,'Груши Бартлетт'],[1105073,'Бананы переспелые'],[1105314,'Бананы спелые']]],
    ['meat','Мясо и птица',[[171077,'Куриная грудка'],[171098,'Грудка индейки'],[171767,'Говядина'],[331897,'Голень куриная приготовленная'],[331960,'Грудка куриная приготовленная'],[746785,'Фарш индейки приготовленный'],[746763,'Стейк T-bone приготовленный'],[746783,'Колбаски из индейки сырые'],[746758,'Говяжья вырезка приготовленная'],[746759,'Стриплойн сырой'],[746760,'Говядина глазной мускул'],[746761,'Говядина верхняя часть бедра'],[746762,'Стейк портерхаус']]],
    ['offal','Субпродукты',[[169451,'Печень говяжья'],[167862,'Печень свиная'],[171060,'Печень куриная'],[168625,'Сердце говяжье'],[171456,'Желудочки куриные'],[171458,'Сердечки куриные']]],
    ['fish','Рыба и морепродукты',[[171955,'Треска'],[173717,'Форель'],[173725,'Минтай'],[175167,'Лосось'],[175179,'Креветки'],[333374,'Пикша'],[333476,'Минтай USDA'],[334194,'Тунец консервированный']]],
    ['dairy','Молочные продукты и яйца',[[170886,'Йогурт натуральный'],[171287,'Яйца куриные'],[172217,'Молоко 3,25%'],[328841,'Творог 2%'],[329370,'Моцарелла'],[323604,'Яйцо пастеризованное'],[323697,'Белок яичный пастеризованный'],[330137,'Йогурт греческий'],[330415,'Йогурт греческий клубничный'],[746766,'Рикотта'],[325036,'Пармезан']]],
    ['pantry','Бакалея',[[168927,'Макароны'],[169702,'Пшено'],[169756,'Рис'],[170284,'Перловая крупа'],[170685,'Гречка'],[172420,'Чечевица'],[173756,'Нут'],[173904,'Овсяные хлопья'],[321358,'Хумус'],[326698,'Горчица'],[332282,'Соус маринара'],[332397,'Ветчина нежирная'],[333008,'Овсяное печенье'],[789890,'Мука пшеничная'],[790214,'Мука рисовая белая'],[1104705,'Мука соевая обезжиренная'],[1104812,'Мука рисовая коричневая'],[1104867,'Мука рисовая клейкая']]],
    ['other','Масла, орехи и прочее',[[169640,'Мёд'],[170567,'Миндаль'],[171413,'Масло оливковое'],[323294,'Миндаль обжаренный'],[325524,'Семечки подсолнечника'],[332791,'Оливки зелёные']]]
  ];
  const shopProducts=new Map(shopCategories.flatMap(([category,title,items],order)=>items.map(([id,name])=>[String(id),{category,title,order,name}])));
  function shoppingInfo(id,fallback='Продукт') {return shopProducts.get(String(id))||{category:'uncategorized',title:'Другие продукты',order:shopCategories.length,name:fallback};}
  function purchaseSuggestion(id,need) {
    const exact=num(need);
    // Round only the missing quantity: 50 g below 500 g, 100 g from 500 g.
    // Eggs keep the approximate 50 g edible weight per piece.
    const step=String(id)==='171287'||exact<500?50:100;
    if(!exact)return {grams:0,label:'0 г'};
    const grams=Math.ceil(exact/step)*step;
    const label=String(id)==='171287'?'≈ '+Math.ceil(grams/50)+' шт.':grams>=1000?(grams/1000).toLocaleString('ru-RU',{maximumFractionDigits:3})+' кг':grams+' г';
    return {grams,label};
  }
  return {shoppingInfo,purchaseSuggestion,foodKey,mealKey,groupKey,normalizeState,portionState,setPrepared,setConsumed,discard,registerPurchase,undoPurchase,balance,weekHasActivity,transact};
});
