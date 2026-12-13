'use strict';
// Candidate-only patch. Preserve immutable old workspace + data semantics.
// New and recipe-free accounts get the new release. Existing recipe history
// stays pinned until a separately reviewed migration is available.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const read=f=>fs.readFileSync(f,'utf8'),write=(f,s)=>fs.writeFileSync(f,s);
const exact=(s,a,b)=>{assert.equal(s.split(a).length,2,'Unexpected versioning anchor: '+a.slice(0,100));return s.replace(a,()=>b);};
module.exports=function preserveLegacy(root,out,current){
 const oldAuth=path.join(root,'backend/account/auth'),auth=path.join(out,'backend/account/auth');
 const oldReader=read(path.join(oldAuth,'private-content.js')),legacy=oldReader.match(/const RELEASE='([a-f0-9]{40})';/)[1];
 assert.notEqual(legacy,current);
 write(path.join(auth,'catalog-legacy.json'),read(path.join(oldAuth,'catalog.json')));
 write(path.join(auth,'catalog-releases.js'),"'use strict';\nmodule.exports="+JSON.stringify({LEGACY_RELEASE:legacy,CURRENT_RELEASE:current})+";\n");
 let core=read(path.join(auth,'core.js'));
 core=exact(core,"const catalog=require('./catalog.json');","const catalog=require('./catalog.json'),legacyCatalog=require('./catalog-legacy.json');\nconst {LEGACY_RELEASE,CURRENT_RELEASE}=require('./catalog-releases');\nconst versions=require('./catalog-version').createCatalogVersions(LEGACY_RELEASE,CURRENT_RELEASE);");
 core=exact(core,"function validWorkspace(value,validDiary){","function validWorkspace(value,validDiary,lookup=catalog){");
 core=exact(core,"const recipe=catalog[meal.id];","const recipe=lookup[meal.id];");
 core=exact(core,"function validRestrictionTransition(previous,next){","function validRestrictionTransition(previous,next,lookup=catalog){\n const restricted=(d,x)=>!x.free&&!!lookup[x.id]?.ingredients.some(id=>notifications.restrictionsOf(d).has(id));");
 core=exact(core,"notifications.restricted(d,x)","restricted(d,x)");
 core=exact(core,"notifications.restricted(d,{id})","restricted(d,{id})");
 core=exact(core,"readContent=null,livePaymentConfig=null","readContent=null,livePaymentConfig=null,legacyValidDiary=null");
 core=exact(core,"if(!repo||!mailer||!validDiary||typeof secret","if(!repo||!mailer||!validDiary||!legacyValidDiary||typeof secret");
 const contentOld="    if(!obj(q)||Object.keys(q).length!==1||!allowedFile(q.file)||multi&&(Object.keys(multi).length!==1||!Array.isArray(multi.file)||multi.file.length!==1||multi.file[0]!==q.file))return reply(400,{error:'file'});\n    const data=await readContent(q.file,invocation);";
 const contentNew="    const release=q.release===undefined?LEGACY_RELEASE:q.release;\n    if(!obj(q)||Object.keys(q).some(k=>!['file','release'].includes(k))||!versions.known(release)||!allowedFile(q.file,release)||multi&&(Object.keys(multi).length!==Object.keys(q).length||Object.keys(q).some(k=>!Array.isArray(multi[k])||multi[k].length!==1||multi[k][0]!==q[k])))return reply(400,{error:'file'});\n    const data=await readContent(q.file,invocation,release);";
 core=exact(core,contentOld,contentNew);
 const a=core.indexOf("    if(method==='GET'){const row=await repo.get(key);return reply(200,{account:u.id,revision:row?.version||0,workspace:");
 const b=core.indexOf("\n   }\n   return reply(404",a);assert.ok(a>=0&&b>a);
 core=core.slice(0,a)+
 "    const previous=await repo.get(key),view=versions.view(previous?.value??null),release=view.catalogRelease;\n"+
 "    if(method==='GET')return reply(200,{account:u.id,revision:previous?.version||0,...view,...(notifyStage?{notifications:await notifications.read(repo,u.id,now())}:{})});\n"+
 "    if(b.account!==u.id||!Number.isSafeInteger(b.revision)||b.revision<0||b.revision>=Number.MAX_SAFE_INTEGER)return reply(400,{error:'schema'});\n"+
 "    if((previous?.version||0)!==b.revision)return reply(409,{error:'conflict'});\n"+
 "    if(!versions.accepts(b.catalogRelease,release))return reply(409,{error:'account_changed'});\n"+
 "    const lookup=release===LEGACY_RELEASE?legacyCatalog:catalog,validator=release===LEGACY_RELEASE?legacyValidDiary:validDiary;\n"+
 "    if(!validWorkspace(b.workspace,validator,lookup))return reply(400,{error:'schema'});\n"+
 "    let next=b.workspace;const old=view.workspace;\n"+
 "    if(!('reminders' in next)&&old?.reminders)next={...next,reminders:old.reminders};\n"+
 "    if(!('restrictions' in next.diary))next={...next,diary:{...next.diary,restrictions:[...new Set([...notifications.restrictionsOf(old?.diary),...notifications.restrictionsOf(next.diary)])].sort((a,b)=>a-b)}};\n"+
 "    if(!validWorkspace(next,validator,lookup)||!validRestrictionTransition(old,next,lookup))return reply(400,{error:'schema'});\n"+
 "    if(!validHistoryTransition(old,next,now()))return reply(409,{error:'history_protected'});\n"+
 "    if(!await repo.cas(key,b.revision,versions.encode(next,release),null))return reply(409,{error:'conflict'});return reply(200,{account:u.id,revision:b.revision+1,catalogRelease:release});"+core.slice(b);
 write(path.join(auth,'core.js'),core);
 let privateReader=oldReader;
 privateReader=exact(privateReader,"const RELEASE='"+legacy+"';","const {LEGACY_RELEASE,CURRENT_RELEASE}=require('./catalog-releases');\nconst RELEASE=CURRENT_RELEASE;");
 privateReader=exact(privateReader,"const BASE='https://storage.yandexcloud.net/slimsprint-prod-private-content/releases/'+RELEASE+'/workspace/';","const BASE='https://storage.yandexcloud.net/slimsprint-prod-private-content/releases/';");
 privateReader=exact(privateReader,"const catalog=require('./catalog.json');","const catalog=require('./catalog.json'),legacyCatalog=require('./catalog-legacy.json');");
 privateReader=exact(privateReader,"function allowedFile(name){","function allowedFile(name,release=RELEASE){\n if(release!==LEGACY_RELEASE&&release!==CURRENT_RELEASE)return false;");
 privateReader=exact(privateReader,"if(runtime.has(name))return true;","if(name==='index.html')return release===LEGACY_RELEASE;\n if(/^index\\.part-[12]\\.html$/.test(name))return release===CURRENT_RELEASE;\n if(runtime.has(name))return true;");
 privateReader=exact(privateReader,"Object.hasOwn(catalog,m[1])","Object.hasOwn(release===LEGACY_RELEASE?legacyCatalog:catalog,m[1])");
 privateReader=exact(privateReader,"{fetcher=fetch}={})","{fetcher=fetch,release=RELEASE}={})");
 privateReader=exact(privateReader,"if(!allowedFile(name))","if(!allowedFile(name,release))");
 privateReader=exact(privateReader,"fetcher(BASE+name,","fetcher(BASE+release+'/workspace/'+name,");
 write(path.join(auth,'private-content.js'),privateReader);
 let server=read(path.join(auth,'index.js'));
 server=exact(server,"function diaryValidator(){","function diaryValidator(file='./catalog.json'){");
 server=exact(server,"m.createCatalogValidator(require('./catalog.json'))","m.createCatalogValidator(require(file))");
 server=exact(server,"validDiary:diaryValidator(),","validDiary:diaryValidator(),legacyValidDiary:diaryValidator('./catalog-legacy.json'),");
 server=exact(server,"?readPrivateContent:null","?((name,context,release)=>readPrivateContent(name,context,{release})):null");
 // This candidate is not the Stage service; do not activate versioned storage
 // through the existing Stage deployment workflow.
 server=exact(server,"   const endpoint=new URL(YDB_DOCUMENT_ENDPOINT)","   if(ACCOUNT_ORIGIN!=='https://slimsprint.ru'||ACCOUNT_DEMO==='1')throw Error('production candidate configuration');\n   const endpoint=new URL(YDB_DOCUMENT_ENDPOINT)");
 write(path.join(auth,'index.js'),server);
 const docs=path.join(out,'docs/account'),oldShell=path.join(docs,'workspace'),nextShell=path.join(docs,'workspace-next');
 fs.mkdirSync(nextShell);
 write(path.join(nextShell,'private-loader-v3.js'),read(path.join(oldShell,'private-loader-v2.js')));
 write(path.join(nextShell,'index.html'),exact(read(path.join(oldShell,'index.html')),'private-loader-v2.js','private-loader-v3.js'));
 write(path.join(oldShell,'private-loader-v2.js'),read(path.join(root,'docs/account/workspace/private-loader-v2.js')));
 const bridgePath=path.join(docs,'account-production-v2.js');let bridge=read(bridgePath);
 bridge=exact(bridge,"function checkWorkspace(r,id){","const LEGACY_RELEASE='"+legacy+"',CURRENT_RELEASE='"+current+"';\n function checkWorkspace(r,id){if(![LEGACY_RELEASE,CURRENT_RELEASE].includes(r.catalogRelease))throw error(messages.account_changed,'account_changed');");
 bridge=exact(bridge,"(?:index\\.part-[12]\\.html|recipe-images","(?:index\\.html|index\\.part-[12]\\.html|recipe-images");
 bridge=exact(bridge,"new URLSearchParams({file:name})","new URLSearchParams({file:name,release:initial.catalogRelease})");
 bridge=exact(bridge,"const r=checkWorkspace(await request('/workspace','GET',undefined,id),id);bound(id,generation,f);return r;","const r=checkWorkspace(await request('/workspace','GET',undefined,id),id);bound(id,generation,f);if(r.catalogRelease!==initial.catalogRelease)throw error(messages.account_changed,'account_changed');return r;");
 bridge=exact(bridge,"{account:id,workspace,revision},id);bound(id,generation,f);if(r.account!==id||r.revision!==revision+1)","{account:id,workspace,revision,catalogRelease:initial.catalogRelease},id);bound(id,generation,f);if(r.account!==id||r.revision!==revision+1||r.catalogRelease!==initial.catalogRelease)");
 bridge=exact(bridge,"current.src='./workspace/?account=1&v=2';","current.src=r.catalogRelease===LEGACY_RELEASE?'./workspace/?account=1&v=2':'./workspace-next/?account=1&v=3';");
 write(bridgePath,bridge);
 return {legacy,current};
};
