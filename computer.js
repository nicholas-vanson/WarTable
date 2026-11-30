// Local opponents use the same legal orders, dice, production limits and handoff as the board.
import {restoreGlobalBoard,purchasePlan,changePurchase,spendingEconomies} from './global-game.js';
import {applyBoardCommand,lanDecision} from './lan-game.js';
import {places,exerciseOf,stats,available,plan,ships,aircraft,defendingRows,currentBattle,openingFireKind,automaticLosses,retreatSites,flightRecoveries,frenchReinforcementCost} from './rules.js';
import {aboard,landingRoutes,cargoSources,escortOptions,queueLanding,landingWait} from './assault.js';
import {breakthroughs,hasTech,researchWallets} from './research.js';
import {declarationTargets,usIncomeChoice} from './politics.js';
import {bondsPending} from './income.js';
import {samePassages} from './movement.js';
import {noncombatPosition,noncombatRoutes} from './noncombat.js';
import {mobilizationPlan,placementOptions} from './mobilize.js';
import {currentRaid,pendingRaids,raidLossGroups} from './raids.js';

export const computerPhases={briefing:'Beginning turn',research:'Research and development',purchase:'Purchasing units',
  combatMove:'Planning attacks',conductCombat:'Resolving battles',combatReview:'Reviewing combat',noncombatMove:'Reinforcing positions',
  mobilize:'Placing new units',income:'Collecting income'};

export function computerDecision(match){
  if(!match||match.victory)return null;
  const g=match.combat?.game;
  const assigned=p=>match.controllers[p==='UK_Pacific'?'British':p]==='computer';
  if(g?.frenchAward?.status==='pending')return assigned('French')?'French':null;
  if(assigned(match.power))return match.power;
  if(!g||match.phase!=='conductCombat')return null;
  const b=currentBattle(g),raid=currentRaid(g);
  let powers=[];
  if(g.raidDefensePending)powers=pendingRaids(g).flatMap(r=>r.interceptors.map(f=>f.power));
  else if(raid?.step==='defense')powers=raid.interceptors.filter(f=>f.assigned).map(f=>f.power);
  else if(b&&(b.step==='defense'||b.step==='ready'&&openingFireKind(g,b)==='Antiaircraft fire'))
    powers=defendingRows(g,b.to).map(row=>row[0]);
  if(powers.length&&powers.every(assigned))return powers[0]==='UK_Pacific'?'British':powers[0];
  return null;
}

function forceRating(force,side){
  return Object.entries(force).reduce((sum,[t,n])=>sum+n*((stats[t]?.[side]||0)+1),0);
}
function buyForComputer(match){
  const maritime=['Japanese','Americans','British','ANZAC'].includes(match.power);
  for(const wallet of spendingEconomies(match)){
    const mix=maritime?['destroyer','infantry','artillery','fighter','infantry','transport']:['infantry','artillery','infantry','armour','fighter'];
    for(let i=0;;i++){
      const budget=purchasePlan(match,wallet);
      const cycle=mix.slice(i%mix.length).concat(mix.slice(0,i%mix.length));
      const unit=cycle.find(t=>budget.limits[t]>0);
      if(!unit)break;
      changePurchase(match,unit,1,wallet);
    }
  }
}
function routeToOpponent(search,to){
  const path=[];
  while(!search.legal(to,path)){
    const choices=search.passagesTo(to,path);
    if(!choices.length)return null;
    path.push(choices.find(id=>search.legal(to,[...path,id]))||choices[0]);
  }
  return path;
}
function planComputerAttacks(g,cautious){
  const ex=exerciseOf(g),targets=new Map(),used=new Set();
  for(const from of Object.keys(g.pieces)){
    const free=available(g,from);
    for(const [type,n] of Object.entries(free)){
      if(!n||!stats[type]?.attack||aircraft.includes(type))continue;
      const send=n-Number(type==='inf'&&n>1&&(places[from].city||cautious));
      if(send<=0)continue;
      const search=ex.movement.searchFor(from,type,{canBlitz:type!=='mech_infantry'});
      for(const to of search.destinations()){
        const space=ex.movement.spaces[to];
        if(!(space.enemy||space.enemyFleet))continue;
        const path=routeToOpponent(search,to);
        if(!path)continue;
        if(!targets.has(to))targets.set(to,[]);
        const options=targets.get(to);
        let order=options.find(o=>o.from===from&&o.path.join('/')===path.join('/'));
        if(!order){order={from,path,units:{}};options.push(order);}
        order.units[type]=send;
      }
    }
  }
  const importance=to=>(places[to].ipc||0)+Number(ex.cities.some(c=>c.territory===to))*8;
  const score=([to,orders])=>importance(to)+Math.min(12,orders.reduce((a,o)=>a+forceRating(o.units,'attack'),0)-forceRating(g.units[to],'defense'));
  for(const [to,options] of [...targets].sort((a,b)=>score(b)-score(a))){
    const orders=options.filter(o=>!used.has(o.from));
    const attack=orders.reduce((a,o)=>a+forceRating(o.units,'attack'),0);
    if(!attack||attack<(cautious?1.55:1.1)*forceRating(g.units[to],'defense'))continue;
    for(const o of orders){plan(g,o.from,to,o.units,o.path);used.add(o.from);}
  }
  // Support committed battles by air, reserving legal recovery sites for every sortie.
  const fronts=[...new Set(g.orders.map(o=>o.to))].filter(to=>forceRating(g.units[to],'defense')>0);
  for(const [from,rows] of Object.entries(g.pieces)){
    if(!rows.some(([,t])=>aircraft.includes(t)))continue;
    const free=available(g,from);
    for(const type of aircraft){
      if(!free[type])continue;
      for(const to of fronts){
        const path=routeToOpponent(ex.movement.searchFor(from,type),to);
        if(!path)continue;
        const existing=g.orders.find(o=>o.from===from&&o.to===to&&samePassages(o,path));
        const units={...existing?.units,[type]:free[type]},order={from,to,units,passages:path};
        if(!flightRecoveries(g,[...g.orders.filter(o=>o!==existing),order]))continue;
        plan(g,from,to,units,path);break;
      }
    }
  }
  // Seek a lightly defended coast that a transport can reach with a combat escort.
  for(const from of Object.keys(g.pieces)){
    if(!available(g,from).transport)continue;
    const routes=landingRoutes(g,from);
    const load=aboard(g,from).find(h=>!g.orders.some(o=>o.landing?.load===h.id));
    for(const [to,paths] of [...routes].sort((a,b)=>importance(b[0])-importance(a[0]))){
      if(forceRating(g.units[to],'defense')>3||g.orders.some(o=>o.to===to))continue;
      const path=paths.find(p=>p.every(zone=>!ex.movement.spaces[zone].enemyFleet));
      if(!path)continue;
      const escort=escortOptions(g,path.at(-1))[0];
      const sources=cargoSources(g,path),first=sources.find(x=>x.type!=='inf')||sources[0];
      if(!escort||(!load&&!first))continue;
      const cargo=[];
      if(!load){
        cargo.push({...first,n:1});
        const inf=sources.find(x=>x.type==='inf'&&(x!==first||x.n>=2));
        if(inf===first)cargo[0].n=2;else if(inf)cargo.push({...inf,n:1});
      }
      queueLanding(g,from,to,{path,load:load?.id,cargo,escorts:[{...escort,n:1}]});break;
    }
  }
}
function frontDistances(g){
  const ex=exerciseOf(g),dist=new Map(),queue=[];
  for(const id of Object.keys(g.pieces)){
    const space=ex.movement.spaces[id];
    if(space.enemy||space.enemyFleet){dist.set(id,0);queue.push(id);}
  }
  for(const id of queue)for(const next of ex.neighbors[id]){
    if(dist.has(next)||!ex.movement.spaces[next].allowed)continue;
    dist.set(next,dist.get(id)+1);queue.push(next);
  }
  return dist;
}
function reinforceComputer(g){
  const dist=frontDistances(g),orders=[...(g.noncombatOrders||[])];
  const position=noncombatPosition(g,orders);
  for(const [from,units] of Object.entries(position.unused)){
    if((dist.get(from)??0)<=1)continue;
    for(const type of ['inf','artillery','tank','mech_infantry','destroyer','cruiser','battleship']){
      const quantity=(units[type]||0)-Number(type==='inf'&&!!places[from].city);
      if(quantity<1)continue;
      const order={from,type,quantity};
      const targets=[...noncombatRoutes(position,order).keys()].filter(to=>(dist.get(to)??Infinity)<dist.get(from));
      targets.sort((a,b)=>dist.get(a)-dist.get(b));
      if(targets.length)orders.push({...order,to:targets[0]});
    }
  }
  return orders;
}
function placeComputerUnits(m,g){
  const dist=frontDistances(g),orders=[...g.placements];
  let current=mobilizationPlan(m,g,orders);
  for(const [wallet,pool] of Object.entries(current.remaining)){
    // Use coastal capacity for hulls before filling factories with land units.
    const types=Object.keys(pool).sort((a,b)=>Number(ships.includes(b))-Number(ships.includes(a)));
    for(const unit of types)while(current.remaining[wallet][unit]>0){
      const options=placementOptions(current,wallet,unit).filter(o=>!aircraft.includes(unit)||o.to===o.site);
      options.sort((a,b)=>(dist.get(a.to)??Infinity)-(dist.get(b.to)??Infinity));
      if(!options.length)break;
      const {site,to,limit}=options[0];orders.push({wallet,unit,site,to,quantity:limit});
      current=mobilizationPlan(m,g,orders);
    }
  }
  return orders;
}
function fightComputerBattle(m,g,send){
  if(g.raidDefensePending)return send('confirm-interceptors');
  const r=currentRaid(g);
  if(r){
    const losses=raidLossGroups(r).flatMap(group=>r.planes.map((p,i)=>({p,i})).filter(({p})=>
      !p.lost&&(!group.target||p.target===group.target)&&(r.step!=='aaLoss'||p.type!=='fighter'))
      .sort((a,b)=>stats[a.p.type].cost-stats[b.p.type].cost).slice(0,group.hits).map(x=>x.i));
    return send('raid-step',{step:r.step,losses});
  }
  const raid=pendingRaids(g)[0];
  if(raid)return send('raid-battle',{to:raid.to});
  const rocket=g.rocketOrders?.find(o=>o.face==null);
  if(rocket)return send('fire-rocket',{from:rocket.from});
  const b=currentBattle(g);
  if(!b)return send('battle',{to:g.battles.find(b=>!b.resolved&&!landingWait(g,b).length).to});
  if(b.step==='defense')return send('defend');
  if(b.step==='losses'||b.step==='openingLosses')return send('loss',{losses:automaticLosses(g,b)});
  if(b.step==='decision'&&forceRating(b.attack,'attack')<forceRating(g.units[b.to],'defense')*(m.computerStyle==='cautious'?1:.65)){
    const to=retreatSites(g,b)[0];if(to)return send('retreat',{to});
  }
  return send(b.step!=='regular'&&openingFireKind(g,b)?'opening-fire':'roll');
}

// Each call commits a phase or one battle decision. The caller atomically saves the result.
export function advanceComputer(match,setup,sectors){
  const m=structuredClone(match),board=restoreGlobalBoard(setup,sectors,m),g=m.combat?.game||board.game;
  if(!computerDecision(m))throw Error('This decision belongs to a local player.');
  m.combat={...m.combat,game:g};
  const send=(action,args)=>applyBoardCommand(m,board,lanDecision(m).side,action,args);
  if(g.frenchAward?.status==='pending'){
    while(frenchReinforcementCost(g.frenchAward.draft)+3<=12)send('french-unit',{unit:'inf',delta:1});
    return send('french-place');
  }
  switch(m.phase){
    case 'briefing':return send('begin-turn');
    case 'research':{
      const chart=breakthroughs.findIndex(c=>c.some(([id])=>!hasTech(m,m.power,id)));
      if(m.researchRoll?.step==='chart')return send('discover',{chart});
      if(!m.researchRoll&&m.round>1&&researchWallets(m).includes(m.power)&&m.treasury[m.power]>=45)return send('research-buy',{dice:1});
      return send('research-finish');
    }
    case 'purchase':buyForComputer(m);return send('pay');
    case 'combatMove':{
      const eligible=declarationTargets(m);
      const policy={Germans:m.round>=2?['Russians']:[],Japanese:m.round>=2?['British']:[],Americans:eligible,
        Russians:m.round>=4?['Germans']:[],Italians:m.round>=3?['Russians']:[]};
      const targets=(policy[m.power]||[]).filter(p=>eligible.includes(p));
      if(targets.length)return send('politics',{targets});
      planComputerAttacks(g,m.computerStyle==='cautious');return send('commit');
    }
    case 'conductCombat':return fightComputerBattle(m,g,send);
    case 'combatReview':return send('begin-noncombat');
    case 'noncombatMove':send('redeploy',{orders:reinforceComputer(g)});return send('finish-noncombat');
    case 'mobilize':send('placements',{orders:placeComputerUnits(m,g)});return send('mobilize');
    case 'income':
      if(usIncomeChoice(m))return send('politics',{targets:declarationTargets(m)});
      if(!m.incomeReport.rolled)return send('roll-convoys');
      if(bondsPending(m))return send('roll-bonds');
      return send('collect');
    default:throw Error('Unknown computer turn phase.');
  }
}
