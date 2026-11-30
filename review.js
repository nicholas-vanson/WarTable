import {places,exerciseOf,exercises} from './rules.js';
import {orderPassages} from './movement.js';

const mappedOrders=new WeakMap();
export function mapOrders(game){
  if(mappedOrders.has(game.orders))return mappedOrders.get(game.orders);
  if(!game.orders.some(o=>o.landing||o.raid)){mappedOrders.set(game.orders,game.orders);return game.orders;}
  const lines=new Map(),ex=exercises[game.exercise];
  function add(from,to,passages,units,seaCargo=false){
    const key=[from,...passages,to,seaCargo].join('/');
    const line=lines.get(key)||{from,to,passages,units:{},seaCargo};
    for(const [t,n] of Object.entries(units))line.units[t]=(line.units[t]||0)+n;
    lines.set(key,line);
  }
  for(const order of game.orders){
    if(!order.landing){add(order.from,order.to,orderPassages(order),order.units);continue;}
    const {path,cargo,escorts}=order.landing,zone=path.at(-1),loaded={...order.units};
    for(const {from,type,n} of cargo){
      loaded[type]-=n;
      const first=path.findIndex(id=>ex.neighbors[id].includes(from)&&!ex.movement.spaces[id].blockingFleet);
      add(from,order.to,path.slice(first),{[type]:n});
    }
    if(Object.values(loaded).some(n=>n>0))add(order.from,order.to,path.slice(1),loaded,true);
    for(const leg of [{from:order.from,type:'transport',n:1,path},...escorts]){
      if(leg.from!==zone)add(leg.from,zone,leg.path.slice(1,-1),{[leg.type]:leg.n});
    }
  }
  const orders=[...lines.values()];mappedOrders.set(game.orders,orders);return orders;
}
// Only changed territory rosters and ownership need saving. The reference is the
// printed setup, so a later turn, capture or restored save cannot change a replay.
function reviewFrame(game,routes){
  if(!routes.length)return null;
  const baseline=exerciseOf(game).reviewBaseline||{},changes={};
  for(const [id,owner] of Object.entries(game.owners)){
    const rows=game.pieces?game.pieces[id].filter(row=>row[2]>0):
      Object.entries(game.units[id]).filter(([,n])=>n>0).map(([t,n])=>[owner,t,n]);
    const start=baseline[id];
    if(!start||owner!==start[0]||JSON.stringify(rows)!==JSON.stringify(start[1]))changes[id]=[owner,rows.map(row=>[...row])];
  }
  return {changes,routes};
}
export function combatReviewFrame(game){
  const routes=[];
  for(const kind of ['combat','raid']){
    const orders=game.orders.filter(o=>Boolean(o.raid)===(kind==='raid'));
    for(const o of mapOrders({...game,orders}))routes.push({kind,path:[o.from,...orderPassages(o),o.to],units:{...o.units}});
  }
  for(const o of game.rocketOrders||[])routes.push({kind:'rocket',path:[o.from,o.to],rocket:true,units:{}});
  return reviewFrame(game,routes);
}
export function noncombatReviewFrame(game,position){
  const routes=position.moves.map(m=>({path:m.path,units:{[m.type]:m.quantity,...(m.extraInf?{inf:1}:{}),...m.unloaded}}));
  for(const f of position.flights)if(f.available&&f.base)routes.push({path:[f.from,f.base],units:{[f.type]:f.available}});
  return reviewFrame(game,routes);
}
export const reviewPhases={research:'Research',purchase:'Purchase and repair',politics:'Politics',combatMove:'Combat moves',
  combat:'Combat',noncombat:'Noncombat moves',mobilize:'Mobilization',income:'Income',other:'Other events'};

// Older journals contain prose. Recognize their recorded labels and leave
// unknown entries intact. Never generate a historical position from today's board.
export function reviewEvents(record,names){
  return record.map((entry,index)=>{
    const title=entry.title||'',detail=entry.detail||'',path=title.split(' → ');
    const site=entry.site||entry.raidSite||names.get(path.at(-1))||names.get(title.split(' · ')[0])||names.get(title.split(' · ').at(-1));
    const from=entry.from||(path.length>1?names.get(path[0]):null);
    let stage=entry.stage;
    if(!stage){
      if(entry.research)stage='research';
      else if(title==='Purchase & Repair')stage='purchase';
      else if(entry.declaration)stage='politics';
      else if(entry.income||entry.chinaConvoyRefund)stage='income';
      else if(/^(Mobilized |Upgraded to |Complex upgrade refunded|No reserves to place)|unplaced · /.test(detail))stage='mobilize';
      else if(title==='Noncombat move'||/^(Landing · |Noncombat move · |Sea crossing · |Unloaded transport cargo)/.test(detail))stage='noncombat';
      else if(path.length>1&&!entry.dice)stage='combatMove';
      else if(site||entry.dice||entry.raid||entry.capital||entry.frenchUnits||entry.scramblePower)stage='combat';
      else stage='other';
    }
    return {entry,index,stage,site,from};
  });
}
export function battleLosses(events){
  const totals={attack:{},defense:{}};
  for(const {entry} of events)for(const side of ['attack','defense']){
    for(const loss of [entry.losses,entry.cargoLoss])for(const [type,n] of Object.entries(loss?.[side]||{}))
      totals[side][type]=(totals[side][type]||0)+n;
  }
  return totals;
}

// Follow archived frames in play order. A null patch restores a site's printed setup.
function archivedChanges(history,stop){
  let changes={};
  for(const turn of history)for(const frame of [turn.frames?.combat,turn.frames?.noncombat]){
    if(!frame)continue;
    if(frame.changes)changes={...frame.changes};
    else for(const [site,value] of Object.entries(frame.patch)){
      if(value)changes[site]=value;else delete changes[site];
    }
    if(frame===stop)return changes;
  }
  return changes;
}
export function restoreReviewFrame(history,frame){
  if(!frame||frame.changes)return frame;
  return {...frame,changes:archivedChanges(history,frame)};
}
export function archiveReviewFrames(history,frames){
  if(!frames)return;
  let prior=archivedChanges(history);
  const archive={};
  for(const stage of ['combat','noncombat']){
    const frame=frames[stage];
    if(!frame)continue;
    const patch={};
    for(const site of new Set([...Object.keys(prior),...Object.keys(frame.changes)])){
      if(JSON.stringify(prior[site])!==JSON.stringify(frame.changes[site]))patch[site]=frame.changes[site]||null;
    }
    archive[stage]=JSON.stringify(patch).length<JSON.stringify(frame.changes).length?{routes:frame.routes,patch}:frame;
    prior=frame.changes;
  }
  return archive;
}
