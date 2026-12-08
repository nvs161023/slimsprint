/* Smart Cooking: pure state transitions and derived food balance. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmartCooking = api;
})(typeof globalThis === 'object' ? globalThis : this, function() {
  'use strict';
  // Synchronized from the active catalog by scripts/build-account-catalog.cjs.
  const RECIPE_RANGES=[[1,1001],[1008,1008],[1010,1010],[1014,1018]];
  const recipeId=id=>Number.isSafeInteger(id)&&RECIPE_RANGES.some(([a,b])=>id>=a&&id<=b);
  const num = n => Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const foodKey = (week,id) => JSON.stringify([week,String(id)]);
  const mealKey = (week,i,j,m) => [week,i,j,m.free?'free':m.recipe.id,m.free?m.k:m.scale.toFixed(5)].join(':');
  const groupKey = (week,g) => JSON.stringify([week,g.start,g.end,g.slot,g.recipe.id,g.scale,g.count]);
  function readKey(k) { try { const a=JSON.parse(k); return Array.isArray(a)?a:[]; } catch { return []; } }
  // Missing restrictions means a legacy diary: preserve the union of saved exclusions.
  // An explicit empty list means the user intentionally cleared their restrictions.
  function restrictionsOf(state) {
    const ids=Array.isArray(state?.restrictions)?state.restrictions:Object.values(state?.plans||{}).flatMap(p=>Array.isArray(p?.blocked)?p.blocked:[]);
    return [...new Set(ids.filter(id=>Number.isSafeInteger(id)&&id>0))].sort((a,b)=>a-b);
  }
  function isRestricted(state,recipe) {
    const blocked=new Set(restrictionsOf(state));
    return !!recipe?.ingredients?.some(([id])=>blocked.has(id));
  }
  function normalizeState(x) {
    if (!x || typeof x !== 'object') x={};
    const map=k=>x[k] && typeof x[k]==='object' && !Array.isArray(x[k]) ? x[k] : {};
    const state={checks:map('checks'),weights:Array.isArray(x.weights)?x.weights:[],plans:map('plans'),ratings:map('ratings'),prepared:map('prepared'),pantry:map('pantry'),purchased:map('purchased'),purchases:map('purchases'),version:2};
    state.restrictions=restrictionsOf(x);
    if(Array.isArray(x.favorites))state.favorites=[...new Set(x.favorites.filter(recipeId))];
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
  // A prepared record is an accounting fact, not proof that food is safe to eat.
  // Use the existing conservative 48-hour display limit; unknown timestamps also
  // require checking storage. Never count exhausted recipes as available portions.
  function cookingTask(state,week,g,days,currentDay,now=Date.now()) {
    const p=portionState(state,week,g,days),excluded=isRestricted(state,g.recipe),past=week*7+g.end+1<currentDay;
    const at=typeof p.record?.at==='string'?Date.parse(p.record.at):NaN;
    const deadline=Number.isFinite(at)&&at<=now?at+48*3600000:null;
    let status;
    if(p.record)status=p.remaining===0?'done':excluded?'excluded':deadline===null||now>=deadline?'storage':'ready';
    else status=p.consumed>=g.count?'done':past?'past':excluded?'excluded':'pending';
    return {...p,status,excluded,past,deadline,pending:status==='pending'?Math.max(0,g.count-p.consumed):0};
  }
  // Replacement and undo share the same live-state protection. Do not edit history,
  // prepared batches, consumed meals or pinned group members.
  function replacementLock(state,week,g,days,currentDay) {
    if(!g||!state.plans?.[week])return 'missing';
    const pins=new Set(state.plans[week].pins||[]);
    for(let i=g.start;i<=g.end;i++)if(pins.has(i+'/'+g.slot))return 'pinned';
    if(week*7+g.start+1<currentDay)return 'past';
    if(state.prepared[groupKey(week,g)]||groupMeals(week,g,days).some(k=>state.checks[k]))return 'marked';
    return '';
  }
  function setPrepared(state,week,g,days,value,at=new Date().toISOString()) {
    const key=groupKey(week,g), p=portionState(state,week,g,days);
    if (!!p.record===value) return;
    if (!value && (p.consumed||p.discarded)) throw Error('Сначала отмените отметки о съеденных и списанных порциях.');
    if (value&&isRestricted(state,g.recipe)) throw Error('Блюдо содержит исключённый продукт. Сначала замените его.');
    if (value) state.prepared[key]={at,discarded:0}; else delete state.prepared[key];
  }
  function setConsumed(state,week,i,j,m,value,groups,days) {
    const key=mealKey(week,i,j,m);
    if (!!state.checks[key]===value) return;
    if (value&&!m.free) {
      if(isRestricted(state,m.recipe))throw Error('Блюдо содержит исключённый продукт. Сначала замените его.');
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
  function householdSize(plan){
    const count=plan?.people;
    return Number.isInteger(count)&&count>=1&&count<=12?count:1;
  }
  function balance(state,week,days,groups,{fromDay=0}={}) {
    const people=householdSize(state.plans?.[week]);
    const rows={}; const get=id=>rows[id]??={planned:0,used:0,opening:0,purchased:0,remaining:0,shortage:0,toBuy:0};
    const preparedSlots=new Set(),activeBatchSlots=new Set();
    for (const g of groups) {
      const p=portionState(state,week,g,days);
      const used=p.record?g.count:p.consumed;
      if(p.record)for(let i=g.start;i<=g.end;i++)preparedSlots.add(i+'/'+g.slot);
      else if(g.end>=fromDay)for(let i=g.start;i<=g.end;i++)activeBatchSlots.add(i+'/'+g.slot);
      for (const [id,grams] of g.recipe.ingredients) {
        const row=get(id),actual=grams*g.scale*used*people;
        row.used+=actual;row.planned+=actual;
      }
    }
    // Fully elapsed unmarked batches are not shopping obligations. A batch that
    // still spans today/future keeps its full unconsumed ingredient requirement,
    // matching the cooking card; prepared batches and eaten meals are actual usage.
    for(let i=0;i<days.length;i++)for(let j=0;j<days[i].length;j++){
      const m=days[i][j];
      if(m.free||isRestricted(state,m.recipe)||i<fromDay&&!activeBatchSlots.has(i+'/'+j)||preparedSlots.has(i+'/'+j)||state.checks[mealKey(week,i,j,m)])continue;
      for(const [id,g] of m.recipe.ingredients)get(id).planned+=g*m.scale*people;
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
  // Keep the entire row when the day has started, contains a mark/pin, or belongs
  // to a prepared/consumed batch. Preserve the batch's original ledger key.
  function lockedPlanDays(state,week,days,groups,currentDay){
    const locked=new Set();
    for(let i=0;i<days.length;i++)if(week*7+i+1<=currentDay||days[i].some((m,j)=>state.checks[mealKey(week,i,j,m)]))locked.add(i);
    for(const key of state.plans[week]?.pins||[]){const i=Number(key.split('/')[0]);if(i>=0&&i<days.length)locked.add(i);}
    for(const g of groups)if(state.prepared[groupKey(week,g)]||groupMeals(week,g,days).some(k=>state.checks[k]))for(let i=g.start;i<=g.end;i++)locked.add(i);
    return locked;
  }
  function mergeFutureDays(state,week,oldDays,proposed,oldGroups,makeGroups,currentDay){
    if(oldDays.length!==proposed.length)throw Error('Сохранённое расписание не совпадает с новым.');
    const locked=lockedPlanDays(state,week,oldDays,oldGroups,currentDay);
    const protectedGroups=oldGroups.filter(g=>state.prepared[groupKey(week,g)]||groupMeals(week,g,oldDays).some(k=>state.checks[k]));
    let next;
    // A neighbouring newly planned meal must not extend or split an existing
    // recorded batch. Retain the adjacent old day if necessary.
    for(let pass=0;pass<=oldDays.length;pass++){
      next=proposed.map((row,i)=>locked.has(i)?oldDays[i]:row);
      const keys=new Set(makeGroups(next).map(g=>groupKey(week,g)));
      const invalid=protectedGroups.filter(g=>!keys.has(groupKey(week,g)));
      if(!invalid.length)return {days:next,locked};
      const count=locked.size;
      for(const g of invalid){if(g.start>0)locked.add(g.start-1);if(g.end+1<oldDays.length)locked.add(g.end+1);}
      if(locked.size===count)break;
    }
    throw Error('Не удалось сохранить границы приготовленного цикла. Замените отдельное блюдо.');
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
    ['vegetables','Овощи, зелень и грибы',[[168409,'Огурцы'],[168448,'Тыква'],[168462,'Шпинат'],[169228,'Баклажаны'],[169251,'Шампиньоны'],[169291,'Кабачки'],[169975,'Капуста белокочанная'],[170000,'Лук репчатый'],[170026,'Картофель'],[170108,'Перец сладкий'],[170379,'Брокколи'],[170393,'Морковь'],[170457,'Помидоры'],[321360,'Томаты виноградные'],[321611,'Фасоль стручковая консервированная'],[324653,'Огурцы маринованные'],[326196,'Кейл приготовленный'],[746777,'Сальса'],[323505,'Кейл'],[333281,'Томаты консервированные'],[746764,'Морковь замороженная'],[746769,'Салат ромэн'],[747447,'Брокколи'],[790577,'Лук красный'],[790646,'Лук жёлтый'],[1104647,'Чеснок'],[1104962,'Лук белый'],[169145,"Свёкла сырая"],[169986,"Капуста цветная сырая"],[169276,"Редис сырой"],[170400,"Сельдерей корневой сырой"],[170383,"Капуста брюссельская сырая"],[169246,"Лук-порей сырой"],[170465,"Репа сырая"],[170417,"Пастернак сырой"],[169385,"Фенхель сырой"],[168580,"Вёшенки сырые"],[169242,"Шиитаке сырые"],[169977,"Капуста краснокочанная сырая"],[170419,"Горошек зелёный сырой"],[169961,"Фасоль стручковая сырая"],[169998,"Кукуруза сладкая жёлтая сырая"],[168482,"Батат сырой"],[169991,"Мангольд сырой"],[169387,"Руккола сырая"],[169988,"Сельдерей стеблевой сырой"],[169248,"Салат айсберг сырой"],[170416,"Петрушка свежая"],[169997,"Кинза свежая"],[169231,"Имбирь свежий"],[168389,"Спаржа сырая"],[168422,"Лисички сырые"],[172232,"Базилик свежий"],[172233,"Укроп свежий"],[168451,"Дайкон сырой"]]],
    ['fruit','Фрукты и ягоды',[[167746,'Лимоны'],[167755,'Малина'],[167762,'Клубника'],[168153,'Киви'],[169097,'Апельсины'],[169118,'Груши'],[169910,'Манго'],[169928,'Персики'],[169949,'Сливы'],[171688,'Яблоки'],[171697,'Абрикосы'],[171711,'Голубика'],[173944,'Бананы'],[325287,'Сок грейпфрутовый'],[325430,'Персики'],[327046,'Киви'],[327357,'Нектарины'],[746768,'Инжир сушёный'],[746770,'Дыня'],[746771,'Апельсины навел'],[746773,'Груши Бартлетт'],[1105073,'Бананы переспелые'],[1105314,'Бананы спелые'],[167765,"Арбуз сырой"],[168193,"Ананас сырой"],[169134,"Гранат сырой"],[173030,"Крыжовник сырой"],[169105,"Мандарины сырые"],[173033,"Грейпфрут сырой"],[169941,"Хурма сырая"],[169926,"Папайя сырая"],[171705,"Авокадо сырой"],[171719,"Черешня сырая"],[173954,"Вишня кислая сырая"],[171722,"Клюква сырая"],[173946,"Ежевика сырая"],[173963,"Смородина чёрная сырая"],[173964,"Смородина красная и белая сырая"],[174683,"Виноград сырой"],[173021,"Инжир свежий"],[168191,"Финики меджул"],[168165,"Изюм тёмный без косточек"],[168160,"Чернослив сушёный"]]],
    ['meat','Мясо и птица',[[171077,'Куриная грудка'],[171098,'Грудка индейки'],[171767,'Говядина'],[331897,'Голень куриная приготовленная'],[331960,'Грудка куриная приготовленная'],[746785,'Фарш индейки приготовленный'],[746763,'Стейк T-bone приготовленный'],[746783,'Колбаски из индейки сырые'],[746758,'Говяжья вырезка приготовленная'],[746759,'Стриплойн сырой'],[746760,'Говядина глазной мускул'],[746761,'Говядина верхняя часть бедра'],[746762,'Стейк портерхаус'],[171116,"Фарш куриный сырой"],[171505,"Фарш индейки сырой"],[168249,"Свиная вырезка постная сырая"],[168372,"Фарш свиной 16% жирности сырой"],[171796,"Фарш говяжий 15% жирности сырой"],[174030,"Фарш говяжий 10% жирности сырой"],[172410,"Утка без кожи сырая"],[172521,"Крольчатина сырая"]]],
    ['offal','Субпродукты',[[169451,'Печень говяжья'],[167862,'Печень свиная'],[171060,'Печень куриная'],[168625,'Сердце говяжье'],[171456,'Желудочки куриные'],[171458,'Сердечки куриные']]],
    ['fish','Рыба и морепродукты',[[171955,'Треска'],[173717,'Форель'],[173725,'Минтай'],[175167,'Лосось'],[175179,'Креветки'],[333374,'Пикша'],[333476,'Минтай USDA'],[334194,'Тунец консервированный'],[175119,"Скумбрия атлантическая сырая"],[175116,"Сельдь атлантическая сырая"],[175139,"Сардины в масле консервированные без жидкости с костями"],[174200,"Палтус сырой"],[171952,"Карп сырой"],[175176,"Тилапия сырая"],[175142,"Морской окунь сырой"],[175138,"Горбуша сырая"],[174223,"Кальмар сырой"],[174216,"Мидии сырые"],[174220,"Морской гребешок сырой"],[174218,"Осьминог сырой"]]],
    ['dairy','Молочные продукты и яйца',[[170886,'Йогурт натуральный'],[171287,'Яйца куриные'],[172217,'Молоко 3,25%'],[328841,'Творог 2%'],[329370,'Моцарелла'],[323604,'Яйцо пастеризованное замороженное'],[323697,'Белок яичный пастеризованный замороженный'],[330137,'Йогурт греческий'],[330415,'Йогурт греческий клубничный'],[746766,'Рикотта'],[325036,'Пармезан'],[173420,"Сыр фета"],[173414,"Сыр чеддер"],[171241,"Сыр гауда"],[171251,"Сыр швейцарский"],[173418,"Сыр сливочный"],[173435,"Сыр козий мягкий"],[170859,"Сливки жирные для взбивания"],[171257,"Сметана"],[171267,"Молоко 2% с витаминами A и D"],[173432,"Молоко обезжиренное без добавленных витаминов A и D"],[171284,"Йогурт натуральный из цельного молока"],[172191,"Яйца перепелиные сырые"],[173430,"Масло сливочное несолёное"]]],
    ['pantry','Бакалея',[[168927,'Макароны'],[169702,'Пшено'],[169756,'Рис'],[170284,'Перловая крупа'],[170685,'Гречка'],[172420,'Чечевица'],[173756,'Нут'],[173904,'Овсяные хлопья'],[321358,'Хумус'],[326698,'Горчица'],[332282,'Соус маринара'],[332397,'Ветчина нежирная'],[333008,'Овсяное печенье'],[789890,'Мука пшеничная'],[790214,'Мука рисовая белая'],[1104705,'Мука соевая обезжиренная'],[1104812,'Мука рисовая коричневая'],[1104867,'Мука рисовая клейкая'],[169703,"Рис бурый длиннозёрный сухой"],[168874,"Киноа сухая"],[169699,"Кускус сухой"],[169697,"Мука кукурузная цельнозерновая жёлтая"],[169726,"Рис дикий сухой"],[168872,"Отруби овсяные"],[169722,"Отруби пшеничные"],[172684,"Хлеб ржаной"],[172688,"Хлеб цельнозерновой пшеничный"],[173241,"Тортилья кукурузная без соли"],[174081,"Тортилья цельнозерновая"],[172739,"Хлебцы ржаные"],[168893,"Мука пшеничная цельнозерновая"],[169741,"Мука овсяная"],[170688,"Булгур сухой"],[172475,"Тофу плотный сырой с сульфатом кальция"],[168410,"Эдамаме замороженные"],[173734,"Фасоль чёрная сухая"],[173744,"Фасоль красная сухая"],[175202,"Фасоль белая сухая"],[175199,"Фасоль пинто сухая"],[172428,"Горох колотый сухой"],[174256,"Маш сухой"],[174270,"Соевые бобы сухие"],[173800,"Нут консервированный без жидкости"],[174285,"Фасоль красная консервированная без жидкости"],[175204,"Фасоль белая консервированная"],[173469,"Уксус яблочный"],[172241,"Уксус бальзамический"],[174277,"Соус соевый"],[170459,"Томатная паста без добавленной соли"]]],
    ['other','Масла, орехи и прочее',[[169640,'Мёд'],[170567,'Миндаль'],[171413,'Масло оливковое'],[323294,'Миндаль обжаренный'],[325524,'Семечки подсолнечника'],[332791,'Оливки зелёные'],[170150,"Кунжут сушёный"],[169414,"Семена льна"],[170554,"Семена чиа"],[170556,"Тыквенные семечки очищенные сушёные"],[170562,"Семечки подсолнечника очищенные сушёные"],[170187,"Грецкие орехи"],[170162,"Кешью сырые"],[170184,"Фисташки сырые"],[170182,"Орехи пекан"],[170169,"Кокосовая мякоть сырая"],[170581,"Фундук"],[170591,"Кедровые орехи"],[172430,"Арахис сырой"],[171025,"Масло подсолнечное"],[172336,"Масло рапсовое"],[171016,"Масло кунжутное"],[172470,"Арахисовая паста без соли"],[170189,"Тахини из обжаренного кунжута"],[171329,"Паприка молотая"],[170923,"Зира семена"],[172231,"Куркума молотая"],[170931,"Перец чёрный"],[171320,"Корица молотая"],[171328,"Орегано сушёный"],[170938,"Тимьян сушёный"],[170922,"Кориандр семена"]]]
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
  return {cookingTask,replacementLock,lockedPlanDays,mergeFutureDays,restrictionsOf,isRestricted,householdSize,shoppingInfo,purchaseSuggestion,foodKey,mealKey,groupKey,normalizeState,portionState,setPrepared,setConsumed,discard,registerPurchase,undoPurchase,balance,weekHasActivity,transact};
});
