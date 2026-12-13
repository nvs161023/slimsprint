'use strict';
// A workspace's recipe IDs must always be interpreted using its original
// catalog. No history is rewritten or recalculated during release selection.
function createCatalogVersions(legacy,current){
 if(!/^[a-f0-9]{40}$/.test(legacy)||!/^[a-f0-9]{40}$/.test(current)||legacy===current)throw Error('Invalid catalog releases');
 const known=r=>r===legacy||r===current;
 function view(value){
  if(value==null)return {catalogRelease:current,workspace:null};
  if(typeof value!=='object'||Array.isArray(value)||!value.diary||typeof value.diary!=='object')throw Error('Invalid stored workspace');
  const {catalogRelease:pin,...workspace}=value;
  if(Object.hasOwn(value,'catalogRelease')){
   if(!known(pin))throw Error('Unknown stored catalog release');
   return {catalogRelease:pin,workspace};
  }
  const d=workspace.diary;
  // Any prior recipe reference keeps the original version, including plans,
  // prepared portions, ratings, consumed marks and favorites.
  const history=['plans','prepared','checks','ratings','favorites'].some(k=>d[k]!=null&&Object.keys(d[k]).length>0);
  return {catalogRelease:history?legacy:current,workspace};
 }
 function encode(workspace,release){
  if(!known(release)||!workspace||typeof workspace!=='object'||Array.isArray(workspace)||Object.hasOwn(workspace,'catalogRelease'))throw Error('Invalid catalog write');
  return {...workspace,catalogRelease:release};
 }
 return Object.freeze({legacy,current,known,view,encode,accepts:(requested,selected)=>(requested===undefined?legacy:requested)===selected});
}
module.exports={createCatalogVersions};
