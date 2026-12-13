'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createCatalogVersions}=require('./catalog-version');
const legacy='a'.repeat(40),current='b'.repeat(40),v=createCatalogVersions(legacy,current);
const base={profile:null,startDate:'2026-12-01',diary:{version:2,plans:{},prepared:{},checks:{},ratings:{},favorites:[],weights:[{date:'2026-12-01',kg:80}]}};
test('new and recipe-free workspaces select current release without touching profile or weights',()=>{
 assert.deepEqual(v.view(null),{catalogRelease:current,workspace:null});
 assert.deepEqual(v.view(base),{catalogRelease:current,workspace:base});
});
test('all legacy recipe references keep original catalog and exact saved data',()=>{
 for(const [key,value] of [['plans',{0:{days:[[{id:16,scale:1}]]}}],['prepared',{'batch':{at:'2026-12-01'}}],['checks',{'0:0:0:16:1.00000':true}],['ratings',{16:5}],['favorites',[16]]]){
  const old=structuredClone(base);old.diary[key]=value;
  const before=JSON.stringify(old);
  assert.deepEqual(v.view(old),{catalogRelease:legacy,workspace:old});
  assert.equal(JSON.stringify(old),before);
  assert.equal(v.view(v.encode(old,legacy)).catalogRelease,legacy);
 }
});
test('catalog pin persists even when history is empty; stale or forged version cannot write',()=>{
 for(const release of [legacy,current]){
  const pinned=v.encode(base,release);
  assert.deepEqual(v.view(pinned),{catalogRelease:release,workspace:base});
  assert.equal(v.accepts(release,release),true);
  assert.equal(v.accepts(release===legacy?current:legacy,release),false);
 }
 assert.equal(v.accepts(undefined,legacy),true);
 assert.equal(v.accepts(undefined,current),false);
 assert.throws(()=>v.view({...base,catalogRelease:'unrecognized'}));
 assert.throws(()=>v.encode({...base,catalogRelease:legacy},current));
 assert.throws(()=>createCatalogVersions(legacy,legacy));
});
