import {mapOrders} from './review.js';
import {scrambleRows} from './scramble.js';
import {departures} from './assault.js';
import {nearbyGroups,frontGrid,approachGap,meanPoint,pointGap} from './front-layout.js';
import {orderPassages,entrySpace} from './movement.js';
import {reducedMotion,readMapPreferences,mapPreferencesChanged} from './preferences.js';
import {neutralKey} from './neutral-rules.js';
import {ownerNames,globalUnits,isFacility} from './global-game.js';
import {exercises,places,types,stats,available,mobileTypes,aircraft,ships,samePower,theaterVictoryCities} from './rules.js';
const ns='http://www.w3.org/2000/svg';
function node(tag,attrs,text=''){
  const el=document.createElementNS(ns,tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  el.textContent=text;return el;
}
const project=(lon,lat)=>[(lon+13)*34,(69-lat)*52];
// Hand-spaced seats in the projected territory interiors. Arrival seats fan out from
// the actual approach to the defenders, with a separate pair for each legal origin.
const formations={
  hb:{center:[610,926],home:{inf:[602,952],tank:[616,899]}},
  wg:{center:[716,932],home:{inf:[703,957],tank:[729,900]}},
  nb:{center:[421,1100],home:{inf:[387,1094],tank:[427,1150]},
    hb:{inf:[454,1042],tank:[439,1070]}},
  fr:{center:[571,1087],home:{inf:[536,1103],tank:[594,1133]},
    hb:{inf:[549,1021],tank:[609,1038]},wg:{inf:[652,1068],tank:[656,1105]}}
};
Object.assign(formations,{
  ni:{center:[790,1230],home:{inf:[755,1244],tank:[812,1210]}},
  af:{center:[605,1140],home:{inf:[536,1046],tank:[552,1082]},ni:{inf:[614,1147],tank:[614,1107]}},
  sf:{center:[559,1273],home:{inf:[517,1261],tank:[532,1301]},ni:{inf:[586,1251],tank:[607,1292]}},
  bs:{center:[1260,658],home:{inf:[1240,691],tank:[1293,641]}},
  ep:{center:[1297,935],home:{inf:[1286,888],tank:[1300,978]}},
  be:{center:[1420,1158],home:{inf:[1419,1144],tank:[1435,1180]}},
  pl:{center:[1114,873],home:{inf:[1054,877],tank:[1060,926]},
    bs:{inf:[1115,797],tank:[1134,828]},ep:{inf:[1150,879],tank:[1184,928]}},
  ro:{center:[1295,1190],home:{inf:[1253,1211],tank:[1288,1252]},
    ep:{inf:[1262,1152],tank:[1318,1129]},be:{inf:[1339,1168],tank:[1366,1224]}}
});
const position=id=>formations[id].center;
// Bézier handles are surveyed in map coordinates. The two Normandy approaches share
// a narrow coastal passage, then diverge around the arriving infantry and armor.
const approaches={
  'hb-fr':{inf:[[607,982],[575,990]],tank:[[648,935],[640,996]]},
  'wg-fr':{inf:[[719,987],[719,1025]],tank:[[756,977],[712,1098]]},
  'hb-nb':{
    inf:[[580,926],[553,944],[526,971], [506,991],[482,1000]],
    tank:[[592,924],[545,945],[519,971], [475,1026],[409,1030]]
  }
};
// Control points pass through the shared border before fanning into arrival seats.
Object.assign(approaches,{
  'ni-af':{inf:[[712,1232],[668,1220],[647,1199],[636,1187],[636,1168]],tank:[[754,1234],[669,1218],[642,1203],[626,1193],[628,1168]]},
  'ni-sf':{inf:[[720,1262],[658,1283]],tank:[[760,1266],[682,1302]]},
  'bs-pl':{inf:[[1225,735],[1160,757]],tank:[[1256,699],[1200,742]]},
  'ep-pl':{inf:[[1282,873],[1210,870]],tank:[[1285,945],[1226,923]]},
  'ep-ro':{inf:[[1331,1013],[1322,1113]],tank:[[1320,1010],[1318,1058]]},
  'be-ro':{inf:[[1391,1144],[1371,1155]],tank:[[1412,1200],[1390,1217]]}
});
// Each of the eight home counters gets four saved random bits. Keep the small jitter
// within the tested interior margin. Inbound seats stay open for every approach.
function homeOffsets(seed){
  const offsets={};
  for(const id of Object.keys(formations)){
    offsets[id]={};
    for(const type of types){
      offsets[id][type]=[(seed&3)*8/3-4,((seed>>>2)&3)*8/3-4];
      seed=(seed>>>4)|(seed<<28);
    }
  }
  return offsets;
}
// Use the same spacing at every zoom. Fleets retain their surveyed clearance around sea-zone numbers.
function formationPoint(id,point){
  if(places[id].water)return [...point];
  const center=position(id);
  return point.map((v,i)=>center[i]+(v-center[i])/1.2);
}
function seat(id,group,type,offsets){
  const shift=group==='home'&&!formations[id].slots?offsets[id][type]:[0,0];
  return formationPoint(id,formations[id][group][type].map((v,i)=>v+shift[i]));
}
// Shift by whole sheets to put x on the copy nearest the reference point.
function sheetOffset(x,reference,width){
  return width?Math.round((reference-x)/width)*width:0;
}
function atCounterEdge(point,handle,tokenScale){
  const dx=handle[0]-point[0],dy=handle[1]-point[1];
  const t=Math.min(.9,1/Math.max(Math.abs(dx)/(22*tokenScale),Math.abs(dy)/(14*tokenScale)));
  return [point[0]+dx*t,point[1]+dy*t];
}
function movementArc(start,end,handles,tokenScale){
  const tail=atCounterEdge(start,handles[0],tokenScale),tip=atCounterEdge(end,handles.at(-1),tokenScale);
  return 'M'+tail.join(' ')+' C'+[...handles,tip].map(p=>p.join(' ')).join(' ');
}
// Locate crossings on the longest shared run of printed border. Cache only borders
// actually used by an order. Separate crossings give a returning blitz room to turn.
function borderCrossings(shapes){
  const cache=new Map();
  return (via,neighbor)=>{
    const key=via+'/'+neighbor;
    if(cache.has(key))return cache.get(key);
    const neighborVertices=new Set(shapes[neighbor].match(/[\d.-]+,[\d.-]+/g));
    let longest=[],maxLength=0;
    for(const [,ring] of shapes[via].matchAll(/M([^Z]+)Z/g)){
      const vertices=ring.trim().split(/\s+/);
      const first=Math.max(0,vertices.findIndex(v=>!neighborVertices.has(v)));
      let run=[],length=0;
      for(let i=0;i<vertices.length;i++){
        const vertex=vertices[(first+i)%vertices.length];
        if(!neighborVertices.has(vertex)){run=[];length=0;continue;}
        const p=vertex.split(',').map(Number),prev=run.at(-1);
        if(prev)length+=Math.hypot(p[0]-prev.x,p[1]-prev.y);
        run.push({x:p[0],y:p[1],length});
        if(length>maxLength){longest=run;maxLength=length;}
      }
    }
    const gates=maxLength?[.25,.5,.75].map(fraction=>{
      const at=maxLength*fraction,index=longest.findIndex(p=>p.length>=at);
      const a=longest[index-1],b=longest[index],t=(at-a.length)/(b.length-a.length);
      return [a.x+t*(b.x-a.x),a.y+t*(b.y-a.y)];
    }):[];
    cache.set(key,gates);return gates;
  };
}
function passageArc(points,tokenScale,startAtSeat=false){
  // A rounded corner blends each pair of legs. Consecutive quadratics have
  // matching tangent directions at their shared midpoint, including on a U-turn.
  const tail=startAtSeat?points[0]:atCounterEdge(points[0],points[1],tokenScale);
  const tip=atCounterEdge(points.at(-1),points.at(-2),tokenScale);
  let path='M'+tail;
  for(let i=1;i<points.length-1;i++){
    const point=points[i],next=points[i+1];
    const join=i===points.length-2?tip:[(point[0]+next[0])/2,(point[1]+next[1])/2];
    path+=' Q'+point+' '+join;
  }
  return path;
}

function routeLine(order,type,start,end,surveyed,tokenScale,shifts,gates,period){
  const {from,to}=order,passages=orderPassages(order);
  let path;
  if(passages.length&&aircraft.includes(type)){
    // The stops choose the side of the flight arc. Its single control point keeps
    // the shaft sweeping toward the destination even when the itinerary doubles back.
    const dx=end[0]-start[0],dy=end[1]-start[1],span=Math.hypot(dx,dy)||1;
    const nx=-dy/span,ny=dx/span;
    let offset=0;
    for(const [i,id] of passages.entries()){
      const [x,y]=position(id);
      offset+=(x+shifts[i+1]-start[0])*nx+(y-start[1])*ny;
    }
    const bend=(Math.sign(offset)||1)*bound(2*Math.abs(offset)/passages.length,.18*span,.62*span);
    const control=[(start[0]+end[0])/2+nx*bend,(start[1]+end[1])/2+ny*bend];
    path=passageArc([start,control,end],tokenScale);
  }else if(passages.length){
    const stops=[from,...passages,to],controls=[];
    for(let i=1;i<stops.length-1;i++){
      const via=stops[i],[x,y]=position(via),passage=[x+shifts[i],y],loop=from===to;
      const crossing=(neighbor,fraction)=>{
        if(places[via].water||places[neighbor].water)return null;
        const p=gates(via,neighbor)[fraction];
        return p&&[p[0]+sheetOffset(p[0],passage[0],period),p[1]];
      };
      const first=crossing(stops[i-1],loop?0:1),last=crossing(stops[i+1],loop?2:1);
      if(first)controls.push(first);
      if(loop&&first&&last)controls.push([.5*passage[0]+.25*(first[0]+last[0]),.5*y+.25*(first[1]+last[1])]);
      else if(loop){
        const dx=passage[0]-start[0],dy=y-start[1];
        controls.push([passage[0]-.18*dy,y+.18*dx],passage,[passage[0]+.18*dy,y-.18*dx]);
      }else{
        controls.push(passage);
        // Sea zones lack shared land-border vertices. An inter-zone midpoint
        // carries the curve through the waypoint before it turns toward the next.
        if(!last&&i<stops.length-2){
          const [nx,ny]=position(stops[i+1]);
          controls.push([(passage[0]+nx+shifts[i+1])/2,(y+ny)/2]);
        }
      }
      if(last)controls.push(last);
    }
    path=passageArc([start,...controls,end],tokenScale);
  }else{
    const handles=approaches[from+'-'+to][type].slice();
    const last=handles.at(-1);
    handles[handles.length-1]=[last[0]+end[0]-surveyed[0],last[1]+end[1]-surveyed[1]];
    path=movementArc(start,end,handles,tokenScale);
  }
  return node('path',{d:path});
}
function routePoint(line,length){
  const p=line.getPointAtLength(length);
  return [p.x,p.y];
}
function direction(a,b){
  const span=pointGap(a,b)||1;
  return [(b[0]-a[0])/span,(b[1]-a[1])/span];
}
function advance(p,v,n){return [p[0]+v[0]*n,p[1]+v[1]*n];}

// Trace each ink silhouette in map units. Only a route that reaches the target gets a head.
function ribbon(line,length,tailWidth,endWidth,headWidth=0){
  const shoulder=headWidth/2;
  const neck=length-Math.min(length*.38,headWidth*.60);
  const left=[],right=[],steps=Math.max(5,Math.ceil(neck/4));
  for(let i=0;i<=steps;i++){
    const at=neck*i/steps,p=routePoint(line,at);
    const v=direction(routePoint(line,Math.max(0,at-.65)),routePoint(line,Math.min(length,at+.65)));
    const edge=r=>(p[0]-v[1]*r).toFixed(2)+' '+(p[1]+v[0]*r).toFixed(2);
    const radius=(tailWidth+(endWidth-tailWidth)*i/steps)/2;
    left.push(edge(radius));right.push(edge(-radius));
    if(i===steps&&shoulder){left.push(edge(shoulder));right.push(edge(-shoulder));}
  }
  if(shoulder)left.push(routePoint(line,length).map(n=>n.toFixed(2)).join(' '));
  return 'M'+left.concat(right.reverse()).join(' L')+' Z';
}
// A counter is 38 units wide. Use a narrow band of pen widths at that scale;
// distance only limits a very short arrow that would crowd its own head.
function forceWidth(count,k){
  return (10+Math.min(6,2*Math.log2(count)))*k;
}
function routeWidth(route,line,length,k){
  let width=Math.min(length*.32,forceWidth(route.order.units[route.type],k));
  if(route.loop){
    const clearance=Math.max(4*k,pointGap(routePoint(line,length*.25),routePoint(line,length*.75)));
    width*=clearance/(clearance+.65*width);
  }
  return width;
}
function soloInk(route,k,line){
  const length=line.getTotalLength();
  const width=routeWidth(route,line,length,k);
  const head=1.55*width;
  return [{line,length,width:head,elapsed:route.elapsed,d:ribbon(line,length,width,.72*width,head)}];
}
function arrowPort(group,seats,obstacles,used,k,mixed){
  const category=group[0].category;
  const center=meanPoint(group.map(r=>r.surveyed));
  const v=direction([0,0],meanPoint(group.map(r=>r.direction)));
  const upstream=meanPoint(group.map(r=>routePoint(r.line,r.length-Math.min(r.length*.8,100*k))));
  let best=Infinity,port;
  const members=new Set(group.map(r=>r.end));
  for(const face of seats){
    const inward=direction(upstream,face);
    const heading=direction([0,0],advance(v,inward,.85));
    let vIn=heading,line,tip;
    if(group.length===1){
      const route=group[0];
      const shift=pointGap(face,route.surveyed);
      if(mixed&&!route.passages.length&&shift>k&&pointGap(route.start,route.surveyed)<70*k){
        // A short branch can now approach a different edge of the shared grid.
        // Aim the arc at that edge so its tip clears the neighboring category.
        const v=direction(route.start,face),span=pointGap(route.start,face);
        const control=advance(meanPoint([route.start,face]),[-v[1],v[0]],.16*span);
        line=node('path',{d:passageArc([route.start,control,face],k,route.tail===route.start)});
      }else line=shift<.001?route.line:route.lineAt(face);
      const length=line.getTotalLength();
      tip=routePoint(line,length);
      vIn=direction(routePoint(line,Math.max(0,length-8*k)),tip);
    }else tip=atCounterEdge(face,advance(face,heading,-100*k),k);
    let score=pointGap(tip,center)/k+(members.has(face)?0:65);
    if(group.length>1)for(const r of group){
      // Leave space for a side branch to approach from behind the head.
      const dx=tip[0]-r.tail[0],dy=tip[1]-r.tail[1];
      score+=2*Math.max(0,50-Math.hypot(dx,dy)/k)+Math.max(0,28-(dx*vIn[0]+dy*vIn[1])/k);
    }
    for(const distance of [0,10,23]){
      const [x,y]=advance(tip,vIn,-distance*k);
      if(obstacles.some(p=>p!==face&&Math.abs(p[0]-x)<(distance?26:21)*k&&Math.abs(p[1]-y)<(distance?18:13)*k))
        score+=distance?80:500;
    }
    for(const prior of used){
      const gap=pointGap(tip,prior.tip)/k;
      score+=prior.category===category?4*Math.max(0,32-gap):9*Math.max(0,38-gap);
    }
    if(score<best){best=score;port={tip,v:vIn,line,category};}
  }
  return port;
}
const revealDuration=(length,detailScale)=>410+90*length/(125*detailScale);
// Preserve the earlier legs of a routed move. The final cubic joins the receiving
// curve along its tangent, so the paper edge flows into the shared shaft.
function feedCurve(route,join,heading,k,obstacles,tails){
  const {line,length}=route;
  let cut=route.passages.length?length:0;
  const retreat=Math.min(length*.46,52*k);
  const behind=p=>(join[0]-p[0])*heading[0]+(join[1]-p[1])*heading[1];
  while(cut>0&&behind(routePoint(line,cut))<retreat)cut=Math.max(0,cut-4*k);
  let d='M'+route.tail;
  const steps=Math.ceil(cut/(4*k));
  if(steps){
    d+=' L'+routePoint(line,0);
    for(let i=1;i<=steps;i++)d+=' L'+routePoint(line,cut*i/steps);
  }
  const p=cut?routePoint(line,cut):route.tail,gap=pointGap(p,join);
  const tangent=direction(routePoint(line,Math.max(0,cut-k)),routePoint(line,Math.min(length,cut+k)));
  const aim=direction(p,join),launch=direction([0,0],advance(aim,tangent,1));
  const first=advance(p,launch,gap*.44),last=advance(join,heading,-gap*.36);
  // Keep the shared tangent at the join. Bow only the approach, taking the least
  // bend that exposes the fork around a neighboring tail or an occupied counter.
  const normal=[-aim[1],aim[0]],room=Math.min(gap*.68,88*k);
  const withinReach=([x,y])=>x>Math.min(p[0],join[0])-room-32*k&&x<Math.max(p[0],join[0])+room+32*k&&
    y>Math.min(p[1],join[1])-room-24*k&&y<Math.max(p[1],join[1])+room+24*k;
  const counters=obstacles.filter(withinReach),neighbors=tails.filter(q=>q!==route.tail&&withinReach(q));
  const samples=Math.max(8,Math.min(64,Math.ceil(gap/(5*k))));
  let handle=first,best=Infinity;
  for(const bend of [0,-.25,.25,-.5,.5,-.75,.75,-1,1]){
    const candidate=advance(first,normal,bend*room);
    let score=3*Math.abs(bend);
    for(let i=1;i<samples&&score<best;i++){
      const t=i/samples,u=1-t;
      const a=u*u*u,b=3*t*u*u,c=3*t*t*u,e=t*t*t;
      const x=a*p[0]+b*candidate[0]+c*last[0]+e*join[0];
      const y=a*p[1]+b*candidate[1]+c*last[1]+e*join[1];
      for(const q of counters)score+=2*Math.max(0,Math.min(23-Math.abs(x-q[0])/k,15-Math.abs(y-q[1])/k));
      for(const q of neighbors)score+=Math.max(0,19-Math.hypot(x-q[0],y-q[1])/k);
    }
    if(score<best){best=score;handle=candidate;}
    if(best===0)break;
  }
  return d+' C'+handle+' '+last+' '+join;
}
function joinedInk(group,k,{tip,v},obstacles,tails){
  // Carry the longest approach through to the head. Shorter branches enter it
  // progressively closer to the front, leaving a visible stem beyond the last fork.
  const reach=r=>pointGap(r.tail,tip);
  const ordered=[...group].sort((a,b)=>reach(b)-reach(a));
  const [lead,...feeders]=ordered;
  const stem=advance(tip,v,-Math.min(28*k,reach(lead)*.28));
  const spine=node('path',{d:feedCurve(lead,stem,v,k,obstacles,tails)+' L'+tip}),length=spine.getTotalLength();
  const count=group.reduce((sum,r)=>sum+r.order.units[r.type],0);
  const width=Math.min(forceWidth(count,k),length*.32);
  const head=1.55*width;
  const pieces=[{line:spine,length,width:head,elapsed:lead.elapsed,
    d:ribbon(spine,length,Math.min(lead.width,width),.86*width,head)}];
  for(const [i,route] of feeders.entries()){
    const dx=tip[0]-route.tail[0],dy=tip[1]-route.tail[1];
    const forward=dx*v[0]+dy*v[1],sideways=Math.abs(dx*v[1]-dy*v[0]);
    // A side approach needs room to turn downstream before touching the main shaft.
    const room=Math.max(head*.70,forward*.72-sideways*.55);
    const run=Math.min(length*.67,reach(route)*.58,room,(29+10*Math.min(4,feeders.length-1-i))*k);
    const at=length-run,join=routePoint(spine,at);
    const heading=direction(routePoint(spine,Math.max(0,at-k)),routePoint(spine,Math.min(length,at+k)));
    const d=feedCurve(route,join,heading,k,obstacles,tails);
    const line=node('path',{d}),len=line.getTotalLength();
    const startWidth=Math.min(route.width*.85,len*.32);
    const endWidth=Math.min(startWidth*.64,lead.width*.62,width*.60);
    // Continue this branch's reveal mask along the spine. Adding a new leading
    // route leaves the already drawn branches connected to their common arrowhead.
    let reveal=d;
    const steps=Math.ceil(run/(4*k));
    for(let n=1;n<=steps;n++)reveal+=' L'+routePoint(spine,at+run*n/steps);
    pieces.push({line:node('path',{d:reveal}),length:len+run,width:Math.max(startWidth,head),elapsed:route.elapsed,
      d:ribbon(line,len,startWidth,endWidth)});
  }
  return pieces;
}
const movementInk={
  land:{planned:'#a6352d',committed:'#892d26'},
  air:{planned:'#305f98',committed:'#234979'},
  sea:{planned:'#90600f',committed:'#724a0a'}
};
function drawArrows(group,planned,k,port,obstacles,tails){
  const first=group[0],{from,to}=first.order,merged=group.length>1;
  const arrow=node('g',merged?{'data-to':to,'data-branches':group.length}:
    {'data-from':from,'data-to':to,'data-unit':first.type});
  arrow.dataset.category=first.category;
  if(!merged&&first.passages.length)arrow.dataset.via=first.passages.join(' ');
  const pieces=merged?joinedInk(group,k,port,obstacles,tails):soloInk(first,k,port.line);
  const ink=node('g',{opacity:.87}),halo=2.1*k;
  ink.append(node('path',{d:pieces.map(p=>p.d).join(' '),
    fill:movementInk[first.category][planned?'planned':'committed'],stroke:'#f6e9be','stroke-width':halo,
    'stroke-linejoin':'round','paint-order':'stroke fill'}));
  arrow.append(ink);
  const duration=p=>revealDuration(p.length,k);
  if(!reducedMotion()&&pieces.some(p=>p.elapsed<duration(p))){
    const id='order-reveal-'+first.key,mask=node('mask',{id,maskContentUnits:'userSpaceOnUse'});
    ink.setAttribute('mask','url(#'+id+')');arrow.append(mask);
    const active=[];
    for(const p of pieces){
      const path=p.line;
      path.setAttribute('fill','none');path.setAttribute('stroke','white');
      path.setAttribute('stroke-width',1.6*p.width+4*k+halo);
      path.setAttribute('stroke-linecap','round');mask.append(path);
      if(p.elapsed>=duration(p))continue;
      path.setAttribute('pathLength',1);path.setAttribute('stroke-dasharray','1 1');
      const animation=path.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:duration(p),fill:'both'});
      animation.currentTime=p.elapsed;active.push(animation.finished);
    }
    Promise.all(active).then(()=>{ink.removeAttribute('mask');mask.remove();},()=>{});
  }
  return arrow;
}

// Battles pool casualties by type. Apportion the surviving counters to their committed
// approaches for display, preserving the exact total without assigning a new game rule.
function combineLegs(legs){
  const grouped=new Map();
  for(const {from,to,units} of legs){
    const key=from+'/'+to;
    if(!grouped.has(key))grouped.set(key,{from,to,units:{}});
    const total=grouped.get(key).units;
    for(const [t,n] of Object.entries(units))total[t]=(total[t]||0)+n;
  }
  return [...grouped.values()];
}
function arrivals(game,to){
  if(game.phase==='noncombat'||game.phase==='mobilize'||game.phase==='income')return [];
  const atFront=orders=>combineLegs(orders.filter(o=>o.to===to).map(o=>({...o,from:entrySpace(o)})));
  if(game.phase==='plan')return atFront(mapOrders(game));
  const raid=game.raids?.find(r=>r.to===to&&r.step!=='done');
  const raiders=(raid?.planes||[]).filter(p=>!p.lost).map(p=>({from:entrySpace(game.orders[p.order]),to,units:{[p.type]:1}}));
  const battle=game.battles.find(b=>b.to===to&&!b.resolved);
  if(!battle)return combineLegs(raiders);
  const ordinary=game.raids?{...game,orders:game.orders.filter(o=>!o.raid)}:game;
  const orders=atFront(mapOrders(ordinary));
  const groups=orders.map(o=>({from:o.from,units:{}}));
  for(const type of Object.keys(battle.attack)){
    const total=orders.reduce((n,o)=>n+(o.units[type]||0),0);
    if(!total)continue;
    const shares=orders.map((o,i)=>{
      const share=battle.attack[type]*(o.units[type]||0)/total;
      groups[i].units[type]=Math.floor(share);
      return {i,remainder:share-Math.floor(share)};
    });
    const assigned=groups.reduce((n,g)=>n+g.units[type],0);
    shares.sort((a,b)=>b.remainder-a.remainder);
    for(const {i} of shares.slice(0,battle.attack[type]-assigned))groups[i].units[type]++;
  }
  return raiders.length?combineLegs([...groups.map(g=>({...g,to})),...raiders]):groups;
}
const pencilLine='M-24 -5 C-21 -14 -4 -17 10 -16 C23 -15 30 -8 27 2 C25 12 9 16 -5 15 C-19 15 -29 10 -28 2 C-28 -5 -23 -11 -15 -14';
const selectionOrange='#a4441b';
function pencilMark(){
  const g=node('g',{'aria-hidden':'true','pointer-events':'none',fill:'none',
    stroke:selectionOrange,'stroke-linecap':'round',filter:'url(#pencil-grain)',mask:'url(#pencil-reveal)'});
  g.append(node('path',{d:pencilLine,'stroke-width':1.6,opacity:.84,'stroke-dasharray':'6 .35 2 .3 9 .55'}),
    node('path',{d:pencilLine,transform:'translate(.45 .5) scale(1.025 .96)','stroke-width':.75,opacity:.66,'stroke-dasharray':'2 .55 .6 .5 5 .9'}),
    node('path',{d:pencilLine,transform:'translate(-.5 .2) scale(1.04 1.04)','stroke-width':.65,opacity:.52,'stroke-dasharray':'.2 1.1 .5 1.7'}));
  return g;
}
// Keep the entire pencil curve anchored. A moving clip reveals fresh spine at either
// end, while each hatch gets its own pencil stroke when the front reaches it.
function drawFront(from,to){
  const id='front-reveal-'+from+'-'+to;
  const group=node('g',{'data-from':from,'data-to':to});
  if(!places[to].water)group.setAttribute('clip-path','url(#inside-'+to+')');
  const ink=node('g',{fill:'none',stroke:'#ad302d','stroke-linecap':'round','stroke-linejoin':'round',
    filter:'url(#pencil-grain)'});
  const clip=node('clipPath',{id}),windowRect=node('rect',{x:0,y:-20,width:0,height:40});
  clip.append(windowRect);
  const spine=node('g',{'clip-path':'url(#'+id+')'});
  const curve='M-43 -3 Q-32 -1 -24 .1 T-7 1.8 Q0 2.5 7 1.7 T23 .3 Q34 -.7 43 -3';
  spine.append(node('path',{d:curve,'stroke-width':2.9,'vector-effect':'non-scaling-stroke'}),
    node('path',{d:curve,transform:'translate(.3 1)',opacity:.55,'stroke-width':1,'vector-effect':'non-scaling-stroke'}));
  ink.append(clip,spine);
  const ticks=[];
  const step=to==='nb'?12:9;
  for(let x=-Math.floor(40/step)*step;x<=40;x+=step){
    const y=2-5*(x/43)**2,lean=x/18,height=8.6+Math.cos(x)*1.1;
    const path=node('path',{d:'M'+x+' '+y+' q'+(lean*.25)+' 3.5 '+lean+' '+height,
      'stroke-width':2.1,'vector-effect':'non-scaling-stroke',pathLength:1,'stroke-dasharray':'1 1',display:'none'});
    ink.append(path);ticks.push({x,path});
  }
  group.append(ink);
  return {group,ink,windowRect,ticks,left:null,right:null};
}
function updateFront(mark,units){
  const {windowRect,ticks}=mark;
  const extra=Object.entries(units).reduce((n,[t,v])=>n+(types.includes(t)?0:v),0);
  const left=units.inf?-25-4*(units.inf-1):-7-1.5*((units.tank||0)+extra-1);
  const right=units.tank?25+4*(units.tank-1):7+1.5*((units.inf||0)+extra-1);
  if(left===mark.left&&right===mark.right)return;
  const fresh=mark.left===null;
  const growing=fresh||left<mark.left||right>mark.right;
  const animate=growing&&!reducedMotion();
  // Read the visible extent before interrupting a quick succession of reinforcements.
  const style=getComputedStyle(windowRect);
  const start=fresh?(units.inf?left:right):parseFloat(style.x);
  const end=fresh?start:start+parseFloat(style.width);
  windowRect.getAnimations().forEach(a=>a.cancel());
  windowRect.setAttribute('x',left);windowRect.setAttribute('width',right-left);
  const duration=fresh?480:410;
  if(animate)windowRect.animate([
    {x:start+'px',width:(end-start)+'px'},{x:left+'px',width:(right-left)+'px'}
  ],{duration});
  for(const {x,path} of ticks){
    const visible=x>=left&&x<=right;
    const wasVisible=path.getAttribute('display')==='inline';
    if(wasVisible===visible)continue;
    path.getAnimations().forEach(a=>a.cancel());
    path.setAttribute('display',visible?'inline':'none');
    if(visible&&animate){
      const fraction=x<start?(start-x)/(start-left):x>end?(x-end)/(right-end):0;
      path.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:145,delay:fraction*duration,fill:'backwards'});
    }
  }
  mark.left=left;mark.right=right;
}
// Centerlines follow the open corridors between the hand-spaced formations. Infantry
// and armor occupy successive stretches of each line, as they do in the arrival seats.
const frontLines={
  'hb-nb':[[394,1049],[418,1071]],
  'hb-fr':[[524,1062],[602,1075]],
  'wg-fr':[[629,1058],[618,1111]]
};
Object.assign(frontLines,{
  'ni-af':[[567,1118],[602,1095]],'ni-sf':[[548,1245],[568,1292]],
  'bs-pl':[[1080,836],[1140,817]],'ep-pl':[[1118,867],[1122,931]],
  'ep-ro':[[1260,1166],[1316,1151]],'be-ro':[[1310,1185],[1330,1237]]
});
function frontTransform(to,group,tokenScale){
  const [start,end]=frontLines[group.from+'-'+to].map(p=>formationPoint(to,p));
  const dx=end[0]-start[0],dy=end[1]-start[1],length=Math.hypot(dx,dy);
  const x=(start[0]+end[0])/2;
  const y=(start[1]+end[1])/2;
  const attacker=formationPoint(to,formations[to][group.from].inf);
  const side=Math.sign(dy*(attacker[0]-start[0])-dx*(attacker[1]-start[1]));
  const across=side*tokenScale/length;
  return 'matrix('+[dx/57,dy/57,dy*across,-dx*across,x,y].join(' ')+')';
}
function homeStacks(game,id,exercise,offsets){
  const nation=game.owners[id],friendly=nation===exercise.attacker;
  const units=game.phase==='plan'?available(game,id):game.units[id];
  const stacks=[];
  const homeRows=exercise.world?[]:types.filter(t=>units[t]).map(t=>[null,t,units[t]]);
  if(exercise.world)for(const [power,type,n] of (game.scrambles&&places[id].water?game.pieces[id].concat(scrambleRows(game,id)):game.pieces[id])){
    if(!n)continue;
    const row=homeRows.find(([p,t])=>samePower(p,power)&&t===type);
    if(row)row[2]+=n;else homeRows.push([power,type,n]);
  }
  for(const [power,type,n] of homeRows){
    const country=power?ownerNames[power]||power:nation;
    const own=exercise.world?samePower(power,game.power):friendly;
    const primary=exercise.world?own&&(mobileTypes.includes(type)||game.phase==='noncombat'&&type==='aaGun'):types.includes(type);
    const free=primary&&own&&game.phase==='plan'?units[type]:n;
    if(!free)continue;
    const spot=game.redeploySeats?.[id]?.get?.(power+'/'+type);
    const at=spot?formationPoint(id,spot):primary&&formations[id].home[type]?seat(id,'home',type,offsets):
      formationPoint(id,formations[id].slots.get(power+'/'+type)||formations[id].home[type]||position(id));
    stacks.push({type,country,primary,free,at});
  }
  return stacks;
}
// An attacker can rejoin a garrison after a capture, retreat or landing. The
// opening roster and departures identify its unmoved portion even in older saves.
function movedInGarrison(game,exercise,id,type,number){
  if(game.phase==='noncombat')return Math.max(0,number-(game.unused[id][type]||0));
  if(game.phase==='plan'||game.phase==='income'||game.phase==='mobilize'||!game.orders.length)return 0;
  if(exercise.world&&neutralKey(places[id].startOwner)&&!game.battles.some(b=>b.to===id&&b.resolved))return 0;
  const opening=exercise.world?exercise.shapes[id].garrison.reduce((n,[power,t,count])=>
    n+(samePower(power,game.power)&&t===type?count:0),0):
    places[id].owner===exercise.attacker?exercise.forces[id][types.indexOf(type)]:0;
  const sent=game.orders.flatMap(departures).reduce((n,o)=>n+(o.from===id?(o.units[type]||0):0),game.activationMoves?.[id]?.[type]||0);
  return Math.max(0,number-Math.max(0,opening-sent));
}
function drawStack(game,parent,id,type,number,nation,role,at,tokenScale,caption,selected,origin,moved){
  const [x,y]=at;
  const facility=isFacility(type);
  const style=styleFor(nation),unitInk=facility?'var(--facility-ink)':style.counter;
  const assigned=role==='incoming';
  const ink=selected?'#fff9df':moved?'color-mix(in srgb, '+unitInk+' 50%, #111810)':unitInk;
  const wash='color-mix(in srgb, '+style.paper+' 76%, #656d68)';
  const paper=facility?'var(--facility-paper)':selected?selectionOrange:moved===number?wash:style.paper;
  const name=stats[type]?.name||globalUnits[type]?.[0]||type;
  // After capture the counter represents the surviving attackers at this destination.
  const source=origin||(nation!==places[id].owner&&game.orders.find(o=>o.to===id&&o.units[type])?.from)||id;
  const designation=game.formationNames[nation===places[source].owner?source:source+'/'+nation]?.[type]||name;
  const status=assigned?' · '+(game.phase==='plan'?'Assigned to attack':'Committed to attack')+' from '+places[origin].name:
    moved?' · '+moved+' of '+number+(game.phase==='noncombat'?' unavailable to move':' moved in combat'):'';
  const label=facility?name+' · '+places[id].name:designation+' · '+places[id].name+' · '+nation+' · '+name+' × '+number+status;
  const stack=node('g',{'data-place':id,'data-unit':type,'data-count':number,'data-role':role,
    'aria-label':label,cursor:'pointer',transform:'translate('+x+' '+y+') scale('+tokenScale+')'});
  const added=nation===ownerNames[game.power]?game.placementMarks?.[id]?.[type]:0;
  if(origin)stack.dataset.origin=origin;
  if(moved)stack.dataset.moved=String(moved);
  stack.dataset.nation=nation;
  stack.append(node('title',{},label));
  // On a crowded global board the territory already extends nearby tap targets.
  // Keep a neighboring stack's invisible padding clear of the printed symbols.
  if(game.exercise!=='global')stack.append(node('rect',{x:-22,y:-22,width:44,height:44,fill:'transparent'}));
  stack.append(node('rect',{x:-19,y:-11,width:38,height:22,rx:1,fill:paper,stroke:selected&&!facility?'#753515':unitInk,'stroke-width':1.6}));
  if(moved){
    if(moved<number&&!selected)stack.append(node('rect',{x:-18.2,y:-10.2,width:36.4*moved/number,height:20.4,fill:wash,'pointer-events':'none'}));
    stack.append(node('path',{d:'M12 -10H18V-4Z',fill:unitInk,'pointer-events':'none'}));
  }
  if(facility){
    stack.append(node('use',{href:'#unit-'+type,x:-18,y:-10.5,width:36,height:21,color:unitInk,'pointer-events':'none'}));
  }else{
    stack.append(node('rect',{x:-16.5,y:-6.75,width:18,height:13.5,fill:'none',stroke:ink,'stroke-width':1.3}));
    stack.append(node('use',{href:'#unit-'+type,x:-16.5,y:-6.75,width:18,height:13.5,color:ink,'pointer-events':'none'}));
    stack.append(node('text',{x:10,y:4,'text-anchor':'middle','font-family':'var(--typewriter)','font-size':13,'font-weight':700,fill:ink},number));
  }
  if(added){
    stack.dataset.placement=String(added);
    stack.setAttribute('aria-label',label+' · '+added+' queued for placement');
    const width=added>9?17:13;
    stack.append(node('rect',{x:19-width,y:-15,width,height:9,rx:1,fill:'#e9d59a',stroke:'#51492d','stroke-width':.8}));
    stack.append(node('text',{x:19-width/2,y:-8,'text-anchor':'middle','font-size':8,fill:'#393a2b','font-weight':700},'+'+added));
  }
  if(caption)stack.append(node('text',{x:0,y:24,'text-anchor':'middle','font-family':'sans-serif','font-size':11,'font-weight':650,fill:unitInk,
    stroke:'#f5efd8','paint-order':'stroke','stroke-width':3},facility?name:style.code+' · '+name));
  parent.append(stack);
  return stack;
}
const labels=[
  ['NORTH SEA',1,55.2,'water',70,29],['BALTIC SEA',19.7,57.3,'water',89.0,31.5],['ATLANTIC OCEAN',-8,47.5,'water',39,50],['MEDITERRANEAN SEA',7.3,38,'water',77.0,73.4],['BLACK SEA',33.3,43.4,'water',116,62],['NORWEGIAN SEA',.5,66,'water',73,9],
  ['English Channel',-2.4,50.15,'water',60.30,43.93],['Bay of Biscay',-4.3,45.3,'water',55.9,53.4],['Adriatic Sea',15,43,'water',90.14,60.92,42],
  ['Lille',3.06,50.63,'city',69.7,44.7],['Brussels',4.35,50.85,'city',71.2,42.4],['Lyon',4.84,45.76,'city',71.4,52.6],['Köln',6.96,50.94,'city',76.3,42.4],['Vienna',16.37,48.21,'city',89.1,48.4],['Bordeaux',-.58,44.84,'city',62.084,55.21],['Copenhagen',12.57,55.68,'city',81.536,31.534],['Madrid',-3.7,40.42,'city',56.2,65.7],['Stockholm',18.06,59.33,'city',87.456,24.672],['Amsterdam',4.9,52.36,'city',72.61,38.12],['Brest',-4.49,48.39,'city',57.95,46.81]
];
// Curved baselines in the atlas projection. Each span fits the interior of its region.
const landNames=[
  ['Holland Belgium', 'M558 925 Q603 929 643 910', 78],
  ['Western Germany', 'M662 958 Q718 951 763 918', 97],
  ['Normandy Bordeaux', 'M419 1144 Q443 1111 447 1071', 70],
  ['France', 'M535 1073 Q584 1089 635 1080', 90],
  ['UNITED KINGDOM', 'M356 881 Q394 838 406 783', 99],
  ['SCOTLAND', 'M263 660 Q304 643 331 609', 76],
  ['EIRE', 'M148 837 Q173 833 192 817', 44],
  ['NORWAY', 'M738 399 Q780 362 799 308', 99],
  ['SWEDEN', 'M933 444 Q971 402 985 347', 99],
  ['FINLAND', 'M1303 275 Q1348 254 1376 214', 86],
  ['DENMARK', 'M747 671 Q767 648 773 619', 52],
  ['GERMANY', 'M825 884 Q870 896 916 884', 82],
  ['POLAND', 'M1046 915 Q1098 918 1144 894', 90],
  ['BALTIC STATES', 'M1236 692 Q1279 658 1300 608', 95],
  ['WESTERN UKRAINE', 'M1258 1062 Q1326 1051 1381 1007', 122],
  ['BELARUS', 'M1364 764 Q1411 777 1458 764', 86],
  ['SOVIET UNION', 'M1651 688 Q1739 692 1817 653', 153],
  ['ROMANIA', 'M1237 1207 Q1283 1213 1326 1195', 81],
  ['YUGOSLAVIA', 'M1050 1271 Q1089 1307 1140 1319', 92],
  ['NORTHERN ITALY', 'M728 1223 Q782 1252 843 1252', 106],
  ['SOUTHERN ITALY', 'M941 1438 Q957 1484 994 1517', 86],
  ['GREECE', 'M1188 1500 Q1195 1532 1216 1557', 58],
  ['SPAIN', 'M271 1499 Q325 1506 375 1486', 94],
  ['PORTUGAL', 'M163 1571 Q180 1536 177 1497', 68],
  ['SWITZERLAND', 'M678 1168 Q720 1170 757 1151', 72],
  ['SOUTHERN FRANCE', 'M499 1314 Q558 1314 610 1286', 103],
  ['GREATER SOUTHERN GERMANY', 'M824 1129 Q897 1135 964 1104', 128],
];
function buildLandLabels(map,layer,exercise){
  const defs=map.querySelector('defs');
  const activeLabels=exercise.world?[]:[...landNames];
  if(!exercise.world&&exercise.forces.ep)activeLabels.push(['Eastern Poland','M1253 947 Q1292 940 1340 912',84],['Bessarabia','M1392 1100 Q1414 1135 1440 1160',65]);
  if(exercise.world){
    for(const [id,sector] of Object.entries(exercise.shapes)){
      if(places[id].water)continue;
      const [x,y,span]=sector.label;
      activeLabels.push([places[id].name,`M${x-span/2} ${y} q${span/2} 3 ${span} 0`,span,
        [sector.label,...sector.alternateLabels]]);
    }
  }
  return activeLabels.map(([name,curve,span,positions],index)=>{
    const id='land-name-'+index;
    const path=node('path',{id,d:curve});defs.append(path);
    const size=Math.min(14*(exercise.projection?.detailScale||1),span/(name.length*.68));
    const length=Math.min(span,size*name.length*.77);
    const text=node('text',{'font-family':'Georgia,serif','font-size':size,'text-anchor':'middle',
      'fill':'#494c3e','paint-order':'stroke',stroke:'#e7e2ce','stroke-width':1.6,'stroke-linejoin':'round'});
    text.append(node('textPath',{href:'#'+id,startOffset:'50%',textLength:length,lengthAdjust:'spacing'},name));
    layer.append(text);
    const candidates=positions?.map(([x,y,width])=>{
      const font=Math.min(14*exercise.projection.detailScale,width/(name.length*.68));
      const inkWidth=Math.min(width,font*name.length*.77);
      return {x,y,font,inkWidth,box:[x-inkWidth/2,y-font,x+inkWidth/2,y+5],
        curve:`M${x-width/2} ${y} q${width/2} 3 ${width} 0`};
    });
    return {text,size,path,candidates};
  });
}
const ownerStyle={
  Germany:{code:'DE',counter:'#334334',paper:'#e6dfbd',ink:'#4d5845',hatch:'german-hatch',angle:37},
  Italy:{code:'IT',counter:'#66472d',paper:'#e3c5a3',ink:'#87582e',hatch:'italian-hatch',angle:52},
  'Soviet Union':{code:'SU',counter:'#743d38',paper:'#e3c4af',ink:'#89483d',hatch:'soviet-hatch',angle:-52},
  France:{code:'FR',counter:'#294c60',paper:'#d8e6e5',ink:'#345f8a',hatch:'french-hatch',angle:-37}
};
const nationalInks={
  'United Kingdom':['UK','#76631d','#eddf9c'],Japan:['JP','#a84b1e','#efb080'],'United States':['US','#455939','#d7dfb0'],
  China:['CN','#596a36','#deebbc'],ANZAC:['AZ','#435d63','#c4d8d3'],Netherlands:['NL','#97653d','#e7d5ba'],
  Neutral:['—','#666254','#e6dfcf']
};
for(const [nation,[code,counter,paper]] of Object.entries(nationalInks)){
  ownerStyle[nation]={code,counter,ink:counter,paper,hatch:'hatch-'+code,angle:code==='JP'?42:-32};
}
const neutralPatterns={
  strict:{ink:'var(--neutral-graphite)',paper:'var(--neutral-graphite-paper)',code:'N',width:9,height:10,lines:'M4.5 0V10',weight:1.15},
  allies:{ink:'var(--neutral-slate)',paper:'var(--neutral-slate-paper)',code:'AL',width:13,height:10,lines:'M4 0V10 M7 0V10',weight:1.1},
  axis:{ink:'var(--neutral-warm-gray)',paper:'var(--neutral-warm-gray-paper)',code:'AX',width:9,height:12,lines:'M4.5 1V9',weight:1.55}
};
const neutralStyleKey={Neutral_True:'strict',Mongolians:'strict',Neutral_Allies:'allies',Neutral_Axis:'axis',Joined_Allies:'allies',Joined_Axis:'axis'};
export function styleFor(nation){
  const kind=neutralStyleKey[neutralKey(nation)];
  if(kind){const style=neutralPatterns[kind];return {...style,counter:style.ink,hatch:'neutral-'+kind};}
  return ownerStyle[nation]||ownerStyle.Neutral;
}
function worldSeats(exercise,bands,zones){
  const routes=[];
  for(const [id,sector] of Object.entries(exercise.shapes)){
    const [x,y]=sector.center;
    formations[id]={center:[x,y],home:sector.home?{...sector.home}:{inf:[x-18,y+14],tank:[x+18,y-18]}};
  }
  for(const from of Object.keys(exercise.forces)){
    for(const to of places[from].movementEdges||places[from].targets){
      if(formations[to][from])continue;
      const [x,y]=position(to),[ox,oy]=position(from);
      const shift=sheetOffset(ox,x,exercise.projection.width);
      const length=Math.hypot(ox+shift-x,oy-y)||1,dx=(ox+shift-x)/length,dy=(oy-y)/length;
      const room=exercise.shapes[to].formationScale??exercise.projection.detailScale;
      const side=Math.sign(-dy*(formations[from].home.inf[0]-ox)+dx*(formations[from].home.inf[1]-oy))||1;
      const path=bands[to]?.region;
      let fit=room;
      const offset=(along,across)=>[x+fit*(along*dx-across*dy),y+fit*(along*dy+across*dx)];
      // Keep the two approach lanes in departure order and use the available
      // frontage. On small islands the pair moves inward together.
      const arrivals=()=>({inf:offset(86,side*43),tank:offset(78,-side*43)});
      let seats=arrivals();
      while(path&&fit>.2&&Object.values(seats).some(p=>!path.isPointInFill(new DOMPoint(...p)))){
        fit*=.85;seats=arrivals();
      }
      const extras=Object.keys(places[from].unitTargets).filter(t=>!types.includes(t)&&places[from].unitTargets[t].includes(to));
      const transitTypes=places[to].water&&places[from].water?[...aircraft,...ships]:
        places[from].water&&!places[to].water?[...aircraft,'artillery','mech_infantry']:places[to].water?aircraft:[...aircraft,'mech_infantry'];
      for(const t of transitTypes)if(!extras.includes(t))extras.push(t);
      extras.forEach((t,i)=>{seats[t]=offset(114+Math.floor(i/3)*32,side*((i%3)-1)*46);});
      formations[to][from]=seats;
      const key=from+'-'+to;
      frontLines[key]=[offset(44,32),offset(44,-32)];
      routes.push({from,key,seats,shift,length,dx,dy,side});
    }
  }
  for(const [id,sector] of Object.entries(exercise.shapes)){
    const sea=places[id].water?zones.get(String(parseInt(places[id].name))):null;
    const path=sea?.area||bands[id]?.region;
    const roster=sector.garrison;
    const formation=formations[id];
    formation.slots=new Map();
    if(!roster.length)continue;
    const points=garrisonGrid(id,path,formation,roster.length,exercise.projection.detailScale,sector.city,sea?zones:null);
    if(sea){
      const [cx,cy]=formation.center;
      const distance=([x,y])=>Math.hypot(x-cx,y-cy);
      formation.overview=points.reduce((best,p)=>distance(p)<distance(best)?p:best);
    }
    roster.forEach(([power,type],index)=>{
      formation.slots.set(power+'/'+type,points[index]);
      if(samePower(power,exercise.power)&&mobileTypes.includes(type))formation.home[type]=points[index];
    });
  }
  for(const {from,key,seats,shift,length,dx,dy,side} of routes){
    approaches[key]={};
    for(const type of Object.keys(seats)){
      const [rawX,b]=(formations[from].home[type]||position(from)),[c,d]=seats[type];
      const a=rawX+shift;
      const bend=Math.min(length*.15,40*exercise.projection.detailScale)*(type==='inf'?side:-side);
      approaches[key][type]=[[a+(c-a)*.32-dy*bend,b+(d-b)*.32+dx*bend],
        [a+(c-a)*.72-dy*bend,b+(d-b)*.72+dx*bend]];
    }
  }
}

// Try a compact rectangle first. Extend its rows where the coast or an approach lane
// cuts off a cell. Jitter belongs to the cell, so a pan or a casualty cannot reshuffle it.
function garrisonGrid(id,path,formation,count,scale,city,zones){
  const [cx,cy]=formation.center,cols=Math.ceil(Math.sqrt(count)),rows=Math.ceil(count/cols);
  const reserved=Object.entries(formation).filter(([key])=>!['center','home','slots','overview'].includes(key))
    .flatMap(([,pair])=>Object.values(pair));
  if(city)reserved.push(city);
  let seed=2166136261;
  for(const letter of id)seed=Math.imul(seed^letter.charCodeAt(0),16777619);
  function jitter(){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/4294967296-.5;
  }
  const numbers=zones?Array.from(zones.values()):[];
  const maxToken=1.2*scale;
  let cells=[];
  for(let row=-3;row<rows+3;row++){
    for(let col=-3;col<cols+3;col++){
      const x=col-(cols-1)/2,y=row-(rows-1)/2;
      const outside=Math.max(0,-col,col-cols+1,-row,row-rows+1);
      cells.push({row,col,dx:x*55+jitter()*5,dy:y*34+jitter()*4,rank:outside*100+x*x+y*y});
    }
  }
  const probe=new DOMPoint();
  function inside(x,y){probe.x=x;probe.y=y;return !path||path.isPointInFill(probe);}
  const halfW=23*scale,halfH=14*scale;
  for(const cell of cells){
    const x=cx+cell.dx*scale,y=cy+cell.dy*scale;
    cell.point=[x,y];
    // Numbers and their flanking rules scale independently of the fleet.
    // Keep the largest counter and its pencil ring clear at every zoom.
    if(numbers.some(zone=>Math.abs(x-zone.x)<zone.labelHalfWidth+30*maxToken &&
      y-19*maxToken<zone.y+zone.labelHalfHeight && y+28*maxToken>zone.y-zone.labelHalfHeight)){
      cell.rank=Infinity;
      continue;
    }
    // On narrow coasts prefer an inside center to squeezing counters on top
    // of each other. Use an overhanging seat only once the interior is full.
    if(!inside(x,y)||!inside(cx+.66*(x-cx),cy+.66*(y-cy)))cell.rank+=2000;
    else if(!inside(x-halfW,y-halfH)||!inside(x+halfW,y-halfH)||
            !inside(x-halfW,y+halfH)||!inside(x+halfW,y+halfH))cell.rank+=115;
    if(reserved.some(([u,v])=>Math.abs(x-u)<48*scale&&Math.abs(y-v)<29*scale))cell.rank+=600;
  }
  if(zones&&count>1){
    // Slide the whole group beside the number when the coast leaves room.
    // In straits the individual ranked cells can follow the available water.
    let best=Infinity,block=null;
    for(const start of cells){
      const seats=cells.filter(c=>c.row>=start.row&&c.row<start.row+rows&&
        c.col>=start.col&&c.col<start.col+cols&&Number.isFinite(c.rank))
        .sort((a,b)=>a.rank-b.rank).slice(0,count);
      if(seats.length!==count||seats.some(c=>!inside(...c.point)))continue;
      const cost=seats.reduce((sum,c)=>sum+c.rank,0);
      if(cost<best){best=cost;block=seats;}
    }
    if(block)cells=block;
  }
  return cells.sort((a,b)=>a.rank-b.rank).slice(0,count)
    .sort((a,b)=>a.row-b.row||a.col-b.col).map(cell=>cell.point);
}
function buildControlBands(map,shapes,regions,sectors,washes){
  const defs=map.querySelector('defs'), layer=map.querySelector('#controlBands');
  for(const {ink,hatch,angle} of Object.values(ownerStyle)){
    const pattern=node('pattern',{id:hatch,patternUnits:'userSpaceOnUse',width:4.2,height:4.2,patternTransform:'rotate('+angle+')'});
    pattern.append(node('path',{d:'M2 0V4.2',stroke:ink,'stroke-width':.8}));
    defs.append(pattern);
  }
  if(sectors)for(const [kind,style] of Object.entries(neutralPatterns)){
    const pattern=node('pattern',{id:'neutral-'+kind,patternUnits:'userSpaceOnUse',width:style.width,height:style.height});
    pattern.append(node('path',{d:style.lines,stroke:style.ink,'stroke-width':style.weight}));
    defs.append(pattern);
  }
  if(sectors){
    const dots=node('pattern',{id:'impassable-stipple',patternUnits:'userSpaceOnUse',width:8,height:8});
    for(const [cx,cy] of [[2,2],[6,6]])dots.append(node('circle',{cx,cy,r:.95,fill:'#585852'}));
    defs.append(dots);
  }
  const bands={};
  for(const [id,d] of Object.entries(shapes)){
    const href='#territory-'+id;
    defs.append(node('path',{id:href.slice(1),d}));
    const region=node('path',{d,fill:'transparent','data-place':id});
    region.append(node('title',{}));regions.append(region);
    if(places[id].blocked){
      const band=node('g',{'data-owner':'Impassable'});
      band.append(node('use',{href,fill:'#c2c0b8',opacity:.32}),
        node('use',{href,fill:'url(#impassable-stipple)',opacity:.68,stroke:'#67665f','stroke-width':.8,'vector-effect':'non-scaling-stroke'}));
      layer.append(band);
      region.firstChild.textContent=places[id].name+' · Impassable terrain';
      bands[id]={band,region};
      continue;
    }
    const clip=node('clipPath',{id:'inside-'+id});
    clip.append(node('use',{href}));defs.append(clip);
    const wrapped=sectors?.[id].wrapped;
    const paint=wrapped?'#joined-'+id:href;
    let paintClip=clip;
    if(wrapped){
      defs.append(node('path',{id:paint.slice(1),d:wrapped.d}));
      paintClip=node('clipPath',{id:'inside-joined-'+id});
      paintClip.append(node('use',{href:paint}));defs.append(paintClip);
      region.classList.add('wrapped-territory');
    }
    const band=node('g',{'clip-path':'url(#'+paintClip.id+')',fill:'none','stroke-linejoin':'round'});
    const maskId='wash-'+id;
    const wash=node('mask',{id:maskId,maskUnits:'objectBoundingBox',maskContentUnits:'objectBoundingBox',
      x:0,y:0,width:1,height:1,'mask-type':'alpha'});
    wash.append(node('image',{width:1,height:1,preserveAspectRatio:'none',
      href:'data:image/png;base64,'+washes[sectors?places[id].name:id]}));
    defs.append(wash);
    band.append(node('use',{href:paint,fill:'currentColor',mask:'url(#'+maskId+')'}));
    let neutralFill=null;
    if(sectors&&neutralStyleKey[neutralKey(places[id].owner)]){
      neutralFill=node('use',{href,fill:'none',opacity:.50});
      band.append(neutralFill);
    }
    let border=href;
    if(sectors){
      const d=(wrapped||sectors[id]).frontier;
      border='#frontier-'+id;
      defs.append(node('path',{id:border.slice(1),d}));
      band.append(node('use',{href:paint,
        stroke:'currentColor','stroke-width':'var(--inner)','stroke-opacity':.16}));
    }
    band.append(node('use',{href:border,stroke:'currentColor','stroke-width':'var(--outer)',opacity:.15}),
      node('use',{href:border,stroke:'currentColor','stroke-width':'var(--inner)',opacity:.29}),
      node('use',{href:border,'stroke-width':'var(--outer)',opacity:sectors ? .48 : .60}));
    const destination=wrapped?map.querySelector('#joined-controls'):layer;
    destination.append(band);
    let selectedOutline=null;
    if(wrapped){
      selectedOutline=node('path',{d:wrapped.d,class:'joined-selection',display:'none'});
      destination.append(selectedOutline);
    }
    bands[id]={band,region,neutralFill,selectedOutline};
  }
  return bands;
}
function buildSeaZones(map,chart){
  const layer=map.querySelector('#seaZones'), numbers=node('g',{'pointer-events':'none'});
  const zones=new Map();
  for(const {id,number,label,d,neighbors,room,ruleRoom} of chart.zones){
    const area=node('path',{d,stroke:'none','fill-rule':'evenodd',fill:'transparent','data-sea':number,
      'aria-label':'Sea zone '+number});
    if(id)area.dataset.place=id;
    area.append(node('title',{},'Sea zone '+number));layer.append(area);
    const [x,y]=label;
    const mark=node('g',{transform:'translate('+x+' '+y+')'});
    // Short horizontal rules distinguish a zone number from a depth contour.
    mark.append(node('path',{d:'M-19 0h4m30 0h4',stroke:'#344f59','stroke-width':1.1}),
      node('text',{y:4.3,'text-anchor':'middle','font-family':'Arial, sans-serif','font-size':13.5,
        'font-weight':700,'letter-spacing':.65,fill:'#314e59',stroke:'#c5d5cd','stroke-width':2.2,
        'paint-order':'stroke'},number));
    numbers.append(mark);
    const labelHalfWidth=Math.max((String(number).length*4.5+2)*room,20*ruleRoom);
    zones.set(String(number),{area,mark,x,y,neighbors,room,ruleRoom,labelHalfWidth,labelHalfHeight:9*room});
  }
  layer.prepend(node('path',{d:chart.dividers,fill:'none',stroke:'#365664','stroke-width':1.3,
    'stroke-dasharray':'6 3','vector-effect':'non-scaling-stroke',opacity:.73,'pointer-events':'none'}));
  layer.append(numbers);
  return zones;
}
const bound=(v,min,max)=>Math.min(max,Math.max(min,v));
const modulo=(n,period)=>((n%period)+period)%period;

// The middle sheet owns the DOM, unit IDs and animations. Extra sheets reuse
// that drawing only while the viewport intersects them.
function wrapWorld(map,extent,polar){
  const defs=map.querySelector('defs'),clip=node('clipPath',{id:'world-frame'});
  clip.append(node('rect',{width:extent.width,height:extent.height}));defs.append(clip);
  // Terrain bleeds through the cut. A territory spanning it gets a single
  // continuous wash and outline, below the sheet of selectable map features.
  const overview=node('pattern',{id:'world-overview',patternUnits:'userSpaceOnUse',width:extent.width,height:extent.height});
  overview.append(map.querySelector('#worldPlate'));defs.append(overview);
  const ground=node('rect',{y:0,height:extent.height,fill:'url(#world-overview)','pointer-events':'none'});
  const margins=node('g',{id:'polar-margins','pointer-events':'none','aria-hidden':'true'});
  for(const [name,band] of Object.entries(polar)){
    const y=name==='north'?-band.height:extent.height;
    const strip=node('g',{transform:'translate(0 '+y+')'});
    const image=map.querySelector('#polar-'+name);
    image.setAttribute('href',image.dataset.src);image.setAttribute('width',extent.width);image.setAttribute('height',band.height);
    strip.append(image,node('path',{d:band.shore,fill:'none',stroke:'#646e67','stroke-width':1.5,'stroke-linejoin':'round'}));
    for(const [name,x,y,size] of band.labels){
      strip.append(node('text',{x,y,'data-size':size,'text-anchor':'middle',class:'polar-label'},name));
    }
    margins.append(strip);
  }
  const paper=node('g',{id:'world-paper','pointer-events':'none'});
  paper.append(map.querySelector('#worldTiles'),map.querySelector('#worldEngraving'));
  const joined=node('g',{id:'joined-controls','pointer-events':'none'});
  const sheet=node('g',{id:'world-sheet','clip-path':'url(#world-frame)'});
  sheet.append(...Array.from(map.children).filter(el=>el!==defs));
  map.append(ground);
  const layers=[margins,paper,joined,sheet].map(source=>{
    const group=node('g',{});group.append(source);map.append(group);
    return {source,group,copies:new Map()};
  });
  return (left,right)=>{
    const first=Math.floor(left/extent.width),last=Math.ceil(right/extent.width)-1;
    ground.setAttribute('x',first*extent.width);
    ground.setAttribute('width',(last-first+1)*extent.width);
    for(const {source,group,copies} of layers){
      const margin=source===joined?1:0;
      for(const [lap,copy] of copies){
        if(lap<first-margin||lap>last+margin){copy.remove();copies.delete(lap);}
      }
      for(let lap=first-margin;lap<=last+margin;lap++){
        if(!lap||copies.has(lap))continue;
        const copy=node('use',{href:'#'+source.id,x:lap*extent.width,'aria-hidden':'true','pointer-events':'none'});
        copies.set(lap,copy);group.append(copy);
      }
    }
  };
}
// The downloadable HTML embeds the same sheets that the PWA caches on disk.
const embeddedSheets=null;
function terrainSheets(layout,extent){
  const layer=document.getElementById('worldTiles');
  const width=extent.width/layout.columns,height=extent.height/layout.rows;
  const bleedX=width*layout.bleed/layout.tileWidth,bleedY=height*layout.bleed/layout.tileHeight;
  const mounted=new Map();
  let previous='';
  return (view,vw,vh,scale,enabled)=>{
    const close=enabled&&scale*window.devicePixelRatio>.54;
    const x0=Math.floor((view.x-vw/2)/width),y0=Math.max(0,Math.floor((view.y-vh/2)/height));
    const x1=Math.min(x0+layout.columns-1,Math.floor((view.x+vw/2)/width)),y1=Math.min(layout.rows-1,Math.floor((view.y+vh/2)/height));
    const key=close?[x0,y0,x1,y1].join(','):'overview';
    if(key===previous)return;
    previous=key;
    const visible=new Set();
    if(close){
      for(let row=y0;row<=y1;row++){
        for(let column=x0;column<=x1;column++){
          const col=modulo(column,layout.columns);
          const id=col+'-'+row;
          visible.add(id);
          if(mounted.has(id))continue;
          const href=embeddedSheets?.[row*layout.columns+col]||'./assets/world-tiles/'+id+'.webp';
          const image=node('image',{x:col*width-bleedX,y:row*height-bleedY,
            width:width+2*bleedX,height:height+2*bleedY,preserveAspectRatio:'none',href});
          mounted.set(id,image);
          layer.append(image);
        }
      }
    }
    for(const [id,image] of mounted){
      if(!visible.has(id)){image.remove();mounted.delete(id);}
    }
  };
}
export async function atlas(onPick,onView,initial,exercise,onObjectivePlace) {
  const map=document.querySelector('#map'), forces=document.querySelector('#forces'), regions=document.querySelector('#regions'),routes=document.querySelector('#routes');
  const western=await (await fetch('./assets/territories.json')).json();
  const other=await (await fetch('./assets/fronts.json')).json();
  const shapes=Object.fromEntries(Object.keys(exercise.forces).filter(id=>!places[id].water).map(id=>[id,exercise.world?exercise.shapes[id].d:western[id]||other[id]]));
  const gates=borderCrossings(shapes);
  let chart=await (await fetch('./assets/sea-zones.json')).json();
  if(exercise.world){
    const seas=Object.entries(exercise.shapes).filter(([id])=>places[id].water);
    chart={dividers:seas.map(([,sector])=>sector.dividers).join(''),zones:seas.map(([id,sector])=>({
      id,number:parseInt(places[id].name),d:sector.d,label:sector.numberAt||sector.center,room:sector.room,ruleRoom:sector.ruleRoom,
      neighbors:places[id].links.filter(n=>n.endsWith(' Sea Zone')).map(n=>parseInt(n))
    }))};
    const worldPlate=document.getElementById('worldPlate');worldPlate.removeAttribute('display');
    worldPlate.setAttribute('href',worldPlate.dataset.src);
    const engraving=document.getElementById('worldEngraving');engraving.setAttribute('href',engraving.dataset.src);
    document.getElementById('europeX').setAttribute('display','none');
  }
  const extent=exercise.world?{left:0,top:0,width:exercise.projection.width,height:exercise.projection.height}:{left:0,top:0,width:2006,height:1716};
  const polar=exercise.world?await (await fetch('./assets/polar-chart.json')).json():null;
  const chartTop=polar?-polar.north.height:0,chartBottom=extent.height+(polar?.south.height||0);
  const chartHeight=chartBottom-chartTop;
  map.classList.toggle('world-atlas',!!polar);
  const showWorldCopies=exercise.world?wrapWorld(map,extent,polar):null;
  const polarLabels=map.querySelectorAll('.polar-label');
  const drawSheets=exercise.world?terrainSheets(await (await fetch('./assets/world-terrain.json')).json(),extent):null;
  const detailScale=exercise.projection?.detailScale||1;
  // Counters and route ink share the printed map scale. The SVG camera zooms the whole formation.
  const tokenScale=detailScale;
  const washes=await (await fetch('./assets/control-washes.json')).json();
  let prefs=readMapPreferences();
  map.classList.toggle('hide-polar-labels',prefs.labels==='hidden');
  const controls=document.querySelector('.navbox');
  controls.dataset.side=prefs.side;
  const bands=buildControlBands(map,shapes,regions,exercise.world?exercise.shapes:null,exercise.world?washes.world:washes.exercise);
  const zones=buildSeaZones(map,chart);
  if(exercise.world)worldSeats(exercise,bands,zones);
  else for(const [id,strength] of Object.entries(exercise.forces)){
    const homeTypes=types.filter((_,index)=>strength[index]>0);
    const points=garrisonGrid(id,bands[id]?.region,formations[id],homeTypes.length,detailScale);
    homeTypes.forEach((type,index)=>{formations[id].home[type]=points[index];});
  }
  const intel=document.querySelector('#mapIntel');
  let inspectedPlace, exerciseSea=null, highlightedSea=null, lastBattle=null, lastScale=0;
  function selectedPlace(){
    return game.phase==='combat'?(inspectedPlace===undefined?game.activeRaid||game.active:inspectedPlace):target||focus;
  }
  const labelGroup=document.querySelector('#labels'),towns=[];
  for(const [name,lon,lat,kind,boardX,boardY,boardAngle] of labels){
    const [x,y]=exercise.world?[boardX*extent.width/320,boardY*extent.height/146]:project(lon,lat);
    if(kind==='city')labelGroup.append(node('circle',{cx:x,cy:y,r:2.4*detailScale,fill:'#42463a'}));
    const caption=node('text',{x:kind==='city'?x+5*detailScale:x,y:kind==='city'?y-4*detailScale:y,'text-anchor':kind==='city'?'start':'middle',
      fill:kind==='water'?'#506b6c':'#535747','font-family':kind==='city'?'Arial, sans-serif':'Georgia,serif','font-weight':kind==='city'?600:400,'font-size':(kind==='city'?7.2:kind==='water'?15:13)*detailScale,'letter-spacing':(kind==='city'?0:kind==='water'?2:1.8)*detailScale,'font-style':kind==='water'?'italic':'normal',
      'paint-order':'stroke','stroke-width':1.8*detailScale,stroke:kind==='water'?'#bacbcc':'#dcd9c1'},name);
    if(exercise.world&&boardAngle)caption.setAttribute('transform','rotate('+boardAngle+' '+x+' '+y+')');
    labelGroup.append(caption);
    if(exercise.world&&kind==='city')towns.push({caption,x,y,width:name.length*4.6*detailScale});
  }
  const cityMarks=(exercise.cities||theaterVictoryCities).map(city=>{
    const [x,y]=city.point||project(city.lon,city.lat),capital=Boolean(city.capitalOf);
    const caption=city.name+' · Victory city'+(capital?' · Capital of '+city.capitalOf:'');
    const mark=node('g',{'data-victory-city':city.name,role:'img','aria-label':caption});
    const left=city.name==='Paris'||city.name==='Stalingrad';
    mark.append(node('title',{},caption),node('circle',{r:6.1,fill:'#f6efda',stroke:capital?'#84462e':'#526051','stroke-width':.9}),
      node('path',{d:capital?'M0 -5 1.4 -1.6 5 -1.5 2.1 1 3 4.4 0 2.7 -3 4.4 -2.1 1 -5 -1.5 -1.4 -1.6Z':'M0 -4.4 3.8 0 0 4.4 -3.8 0Z',
        fill:capital?'#85452d':'#465747'}));
    const name=node('text',{x:left?-8:8,y:3,'text-anchor':left?'end':'start',fill:'#443c30',
      'font-family':'Georgia,serif','font-size':9,'font-weight':700,stroke:'#f3ecd7','stroke-width':2,'paint-order':'stroke'},city.name);
    mark.append(name);labelGroup.append(mark);
    return {mark,name,x,y,openingCapital:exercise.attacker==='Germany'?['London','Paris','Berlin','Moscow'].includes(city.name):city.capitalOf===exercise.attacker};
  });
  const detailPlate=map.querySelector('#detailPlate');
  const landLabels=buildLandLabels(map,labelGroup,exercise);
  const selection=map.querySelector('#selection'),reveal=map.querySelector('#pencil-stroke');
  reveal.setAttribute('d',pencilLine);
  const fronts=map.querySelector('#fronts'), frontMarks=new Map();
  let selectionKey='',routeKey='',layoutSeed,offsets;
  let routeStarts=new Map(),frontSeats=new Map();
  function showSelection(key,at,tokenScale){
    if(key!==selectionKey){
      selection.replaceChildren();
      reveal.getAnimations().forEach(animation=>animation.cancel());
      if(key){
        selection.append(pencilMark());
        if(!reducedMotion())
          reveal.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:480,easing:'ease-out'});
      }
      selectionKey=key;
    }
    if(key)selection.setAttribute('transform','translate('+at.join(' ')+') scale('+tokenScale+')');
  }
  let game=null,focus=null,target=null,selectedType=null,selectedNation=null,surveying=false,routeChoices=null;
  let view=initial&&(!exercise.world||initial.projection===exercise.projection.id)&&[initial.x,initial.y,initial.z].every(Number.isFinite)?{...initial}:{...exercise.camera};
  // Store zoom in Western Front survey units even though the printed projection
  // has more map units per comparable view. Older saves used raw board units.
  const migrate=exercise.world&&view.projection===exercise.projection.id&&!view.surveyZoom;
  if(migrate)view.z*=detailScale;
  if(exercise.world)view.surveyZoom=true;
  const maxZoom=2,minZoom=exercise.world ? .025*detailScale : .15;
  view.z=bound(view.z,minZoom,maxZoom);
  if(initial&&(migrate||initial.z!==view.z))onView({...view});
  const pointers=new Map();let gesture=null;
  let pendingTap=null;
  const doubleTapTime=300;
  const objectiveLayer=map.querySelector('#objectiveInk'),objectiveAreas=new Map();
  let boardView=null,located='',reviewPosition=null;
  const reviewLayer=map.querySelector('#reviewInk');
  function labelObjectiveAreas(scale,vw,vh){
    const occupied=[];
    const entries=[...objectiveAreas.entries()].sort(([a],[b])=>Number(b===located)-Number(a===located));
    for(const [name,{x,y,caption}] of entries){
      const dx=(x+sheetOffset(x,view.x,extent.width)-view.x)*scale,dy=(y-view.y)*scale;
      const half=caption.textContent.length*3.7+5;
      const show=Math.abs(dx)<=vw*scale/2&&Math.abs(dy)<=vh*scale/2&&
        !occupied.some(([cx,cy,width])=>Math.abs(dy-cy)<16&&Math.abs(cx-dx)<width+half);
      caption.style.display=show?'':'none';
      if(show){
        occupied.push([dx,dy,half]);
        caption.setAttribute('transform','translate('+x+' '+y+') scale('+1/scale+')');
      }
    }
  }
  function fitObjective(name){
    const areas=name?[objectiveAreas.get(name)].filter(Boolean):[...objectiveAreas.values()];
    if(!areas.length)return;
    located=name||'';onObjectivePlace(located);
    // Cut the atlas in the largest empty gap so Pacific objectives fit across the wrap.
    const period=extent.width,sorted=areas.map(a=>a.x).sort((a,b)=>a-b);
    let start=sorted[0],gap=-1;
    for(let i=0;i<sorted.length;i++){
      const next=sorted[(i+1)%sorted.length],distance=(i===sorted.length-1?period:0)+next-sorted[i];
      if(distance>gap){gap=distance;start=next;}
    }
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const a of areas){
      const shift=a.x<start?period:0;
      left=Math.min(left,a.left+shift);right=Math.max(right,a.right+shift);
      top=Math.min(top,a.top);bottom=Math.max(bottom,a.bottom);
    }
    const m=metrics();
    view={...view,x:(left+right)/2,y:(top+bottom)/2,
      z:bound(.85*Math.min(m.w/Math.max(1,right-left),m.h/Math.max(1,bottom-top))/m.base,minZoom,maxZoom)};
    render();
  }
  function showObjective(sites){
    const first=!boardView;
    if(first)boardView={...view};
    objectiveAreas.clear();objectiveLayer.replaceChildren();
    const byName=new Map(sites.map(site=>[site.name,site]));
    for(const id of Object.keys(exercise.forces)){
      const name=places[id].name,site=byName.get(name);
      if(!site)continue;
      const shape=exercise.shapes?.[id]||{center:position(id),d:shapes[id]};
      const [x,y]=shape.center,group=node('g',{'data-objective-place':name,'data-place':id,'data-met':site.met});
      const path=node('path',{d:shape.d,class:'objective-boundary','fill-rule':'evenodd','vector-effect':'non-scaling-stroke'});
      // A dot keeps an island visible even when its printed boundary is smaller than a pixel.
      const caption=node('text',{class:'objective-caption',y:-7,'text-anchor':'middle'},places[id].water?'SZ '+parseInt(name,10):name);
      group.append(path,node('path',{d:'M'+x+' '+y+'h.01',class:'objective-pin','vector-effect':'non-scaling-stroke'}),caption);
      objectiveLayer.append(group);
      const box=path.getBBox();let left=box.x,right=left+box.width;
      if(box.width>extent.width/2){
        left=right=x;
        for(const pair of shape.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)){
          const px=Number(pair[1]),wrapped=px+sheetOffset(px,x,extent.width);
          left=Math.min(left,wrapped);right=Math.max(right,wrapped);
        }
      }
      objectiveAreas.set(name,{x,y,caption,left,right,top:box.y,bottom:box.y+box.height});
    }
    if(first)fitObjective();else render();
  }
  function showReview(site,frame,legs){
    clearTap();
    reviewPosition=frame?{...exercise.reviewBaseline,...frame.changes}:null;
    const sites=new Set([site,...legs.flatMap(r=>[r.path[0],r.path.at(-1)])]);
    showObjective([...sites].map(id=>({name:places[id].name,met:id===site})));
    if(sites.size>1)fitObjective(places[site].name);
    if(!frame)return;
    const roster=node('g',{}),ink=node('g',{}),counterGame={orders:[],formationNames:{},exercise:game.exercise};
    reviewLayer.replaceChildren(ink,roster);
    const seats=new Map();
    for(const [id,[,rows]] of Object.entries(reviewPosition)){
      if(!rows.length)continue;
      const sea=places[id].water?zones.get(String(parseInt(places[id].name))):null;
      const points=garrisonGrid(id,sea?.area||bands[id]?.region,formations[id],rows.length,tokenScale,exercise.shapes?.[id]?.city,sea?zones:null);
      rows.forEach(([p,t,n],i)=>{
        const at=formationPoint(id,points[i]);
        drawStack(counterGame,roster,id,t,n,ownerNames[p]||p,'historical',at,tokenScale,false,false,null,0);
        if(!seats.has(id))seats.set(id,[]);
        seats.get(id).push(at);
      });
    }
    const approaches=[];
    for(const leg of legs){
      const points=[];
      for(const id of leg.path){
        const [x,y]=position(id),previous=points.at(-1);
        const wrapped=previous&&exercise.world?x+sheetOffset(x,previous[0],extent.width):x;
        if(!previous||previous[0]!==wrapped||previous[1]!==y)points.push([wrapped,y]);
      }
      if(points.length<2)continue;
      const start=points[0],end=points.at(-1),k=tokenScale,vector=direction(start,end);
      // Finish at the near edge of the defending formation so the point stays visible.
      const near=(seats.get(leg.path.at(-1))||[]).map(([x,y])=>[exercise.world?x+sheetOffset(x,end[0],extent.width):x,y]);
      const clearance=Math.min(pointGap(start,end)*.33,Math.max(17*k,...near.map(([x,y])=>(end[0]-x)*vector[0]+(end[1]-y)*vector[1]+21*k)));
      points[points.length-1]=advance(end,vector,-clearance);
      if(points.length===2){
        const [a,b]=points;
        points.splice(1,0,[(a[0]+b[0])/2-(b[1]-a[1])*.13,(a[1]+b[1])/2+(b[0]-a[0])*.13]);
      }
      const categories=new Map();
      for(const [type,n] of Object.entries(leg.rocket?{rocket:1}:leg.units)){
        if(!n)continue;
        const kind=type==='rocket'||aircraft.includes(type)?'air':ships.includes(type)?'sea':'land';
        categories.set(kind,(categories.get(kind)||0)+n);
      }
      for(const [category,n] of categories){
        // Offset the inks when land, air and sea share a path. Each keeps its own head.
        const offset=category==='air'?-11*k:category==='sea'?11*k:0;
        const shifted=points.map(p=>advance(p,[-vector[1],vector[0]],offset));
        const line=node('path',{d:passageArc(shifted,k)}),length=line.getTotalLength();
        if(length<1)continue;
        const tip=routePoint(line,length),upstream=routePoint(line,length-Math.min(36*k,length*.42));
        const route={line,length,tip,upstream,tail:routePoint(line,0),direction:direction(upstream,tip),
          passages:leg.path.slice(1,-1),elapsed:Infinity,category,type:category,loop:leg.path[0]===leg.path.at(-1),
          order:{from:leg.path[0],to:leg.path.at(-1),units:{[category]:n}},path:leg.path,shifts:[]};
        route.width=routeWidth(route,line,length,k);
        if(exercise.world)route.shifts=[...new Set(points.map(([x])=>-Math.floor(x/extent.width)*extent.width))];
        approaches.push(route);
      }
    }
    const obstacles=[...seats.values()].flat(),tails=approaches.map(r=>r.tail);
    for(const group of nearbyGroups(approaches,(a,b)=>a.order.to===b.order.to?approachGap(a,b):Infinity,55*tokenScale)){
      const lead=group[0],port={line:lead.line,tip:lead.tip,v:lead.direction};
      const arrow=drawArrows(group,true,tokenScale,port,obstacles,tails);
      arrow.dataset.reviewRoute=group.map(r=>r.path.join('/')).join(' ');
      ink.append(arrow);
      for(const shift of new Set(group.flatMap(r=>r.shifts)))if(shift){
        const twin=arrow.cloneNode(true);twin.setAttribute('transform','translate('+shift+' 0)');ink.append(twin);
      }
    }
  }

  function closeObjective(){
    if(!boardView)return;
    view=boardView;boardView=null;reviewPosition=null;reviewLayer.replaceChildren();located='';objectiveAreas.clear();objectiveLayer.replaceChildren();
    render();
  }
  function saveCamera(){if(!boardView)onView({...view});}

  function metrics(){
    const w=map.clientWidth||1,h=map.clientHeight||1;
    const base=Math.min(w/650,h/480)/detailScale;
    const scale=Math.max(Math.min(w/extent.width,h/chartHeight),base*view.z);
    return {w,h,scale,vw:w/scale,vh:h/scale,base};
  }
  function render(){
    if(!map.clientWidth||!map.clientHeight)return;
    const {vw,vh,scale}=metrics();
    if(!exercise.world){
      const display=prefs.terrain==='auto'&&scale*window.devicePixelRatio>2?'inline':'none';
      if(detailPlate.getAttribute('display')!==display)detailPlate.setAttribute('display',display);
    }
    if(polar){
      view.x=modulo(view.x,extent.width);
      // Allow every playable territory to be centered, even on a tall phone at overview scale.
      view.y=bound(view.y,Math.min(0,chartTop+vh/2),Math.max(extent.height,chartBottom-vh/2));
    }else if(!view.centered){
      view.x=vw>=extent.width?extent.width/2:bound(view.x,vw/2,extent.width-vw/2);
      view.y=vh>=extent.height?extent.height/2:bound(view.y,vh/2,extent.height-vh/2);
    }
    showWorldCopies?.(view.x-vw/2,view.x+vw/2);
    drawSheets?.(view,vw,vh,scale,prefs.terrain==='auto');
    document.getElementById('zoomIn').disabled=view.z>=maxZoom;
    map.setAttribute('viewBox',[view.x-vw/2,view.y-vh/2,vw,vh].join(' '));
    if(boardView)labelObjectiveAreas(scale,vw,vh);
    document.querySelector('#scale').textContent=Math.round(view.z*100)+'%';
    let lon=view.x/34-13,lat=69-view.y/52;
    if(exercise.world){
      const {grid,columns,rows}=exercise.projection;
      const gx=bound(view.x/extent.width*(columns-1),0,columns-1),gy=bound(view.y/extent.height*(rows-1),0,rows-1);
      const i=Math.min(Math.floor(gx),columns-2),j=Math.min(Math.floor(gy),rows-2);
      const p=grid[j*columns+i],q=grid[j*columns+i+1],r=grid[(j+1)*columns+i],s=grid[(j+1)*columns+i+1];
      const blend=k=>(p[k]+(q[k]-p[k])*(gx-i))*(1-gy+j)+(r[k]+(s[k]-r[k])*(gx-i))*(gy-j);
      lon=((blend(0)+540)%360)-180;lat=blend(1);
      if(view.y<0||view.y>extent.height){
        const north=view.y<0,band=north?polar.north:polar.south;
        const t=bound((north?-view.y:view.y-extent.height)/band.height,0,1);
        const knots=band.registration,j=knots.findIndex(k=>k[0]>view.x);
        const a=knots[j-1],b=knots[j],f=(view.x-a[0])/(b[0]-a[0]);
        const at=k=>a[k]+(b[k]-a[k])*f;
        lon=modulo(at(1)+(at(3)-at(1))*t+180,360)-180;
        lat=at(2)+((north?90:-90)-at(2))*t;
      }
      view.projection=exercise.projection.id;
      view.surveyZoom=true;
    }
    document.querySelector('#coordinates').textContent=Math.abs(lat).toFixed(1)+'° '+(lat<0?'S':'N')+'   '+Math.abs(lon).toFixed(1)+'° '+(lon<0?'W':'E');
    if(!exercise.world)for(const {text,size} of landLabels){
      text.style.display=prefs.labels==='auto'&&view.z>=1.05 && size*scale>=9?'':'none';
    }
    if(scale!==lastScale){
      for(const label of polarLabels){
        const size=Number(label.dataset.size),major=size>=70;
        label.style.display=major||size*scale>=8?'':'none';
        label.setAttribute('font-size',major?bound(size,8/scale,32/scale):Math.min(size,18/scale));
      }
      for(const {mark,name,x,y,openingCapital} of cityMarks){
        const orient=surveying&&openingCapital&&view.z>=.28&&scale<.35;
        const symbolScale=orient?1/scale:bound(1/scale,.52,3.5);
        mark.setAttribute('transform','translate('+x+' '+y+') scale('+symbolScale+')');
        name.style.display=orient||scale>=.35?'':'none';
        if(openingCapital){
          const left=name.textContent==='Paris'||(orient&&name.textContent==='Moscow');
          name.setAttribute('x',left?-8:8);
          name.setAttribute('text-anchor',left?'end':'start');
          name.setAttribute('font-size',orient?11:9);
        }
      }
      const width=bound(10/scale,3.2,16*detailScale);
      for(const {hatch,angle} of Object.values(ownerStyle)){
        document.getElementById(hatch).setAttribute('patternTransform','rotate('+angle+') scale('+bound(1/scale,.25,1.4*detailScale)+')');
      }
      if(exercise.world){
        const screenScale='scale('+bound(1/scale,.3,32)+')';
        for(const kind of Object.keys(neutralPatterns)){
          document.getElementById('neutral-'+kind).setAttribute('patternTransform','rotate(44) '+screenScale);
        }
        document.getElementById('impassable-stipple').setAttribute('patternTransform',screenScale);
      }
      map.style.setProperty('--outer',width+'px');
      map.style.setProperty('--inner',width*.48+'px');
      for(const zone of zones.values()){
        const {mark,x,y,room,ruleRoom}=zone;
        const size=Math.min(1/scale,room);
        mark.setAttribute('transform','translate('+x+' '+y+') scale('+size+')');
        mark.firstChild.style.display=size>ruleRoom?'none':'';
        mark.style.display=size*scale<.65?'none':'';
      }
      lastScale=scale;
    }
    if(!game)return;
    for(const [id,{band,region,neutralFill}] of Object.entries(bands)){
      const owner=reviewPosition?.[id]?.[0]??game.owners[id];
      if(band.dataset.owner===owner)continue;
      band.dataset.owner=owner;
      const key=neutralKey(owner);
      if(neutralFill)neutralFill.setAttribute('fill',key&&!key.startsWith('Joined_')?'url(#neutral-'+neutralStyleKey[key]+')':'none');
      band.style.color=styleFor(owner).ink;
      band.lastChild.setAttribute('stroke','url(#'+styleFor(owner).hatch+')');
      region.firstChild.textContent=places[id].name+' · '+owner+(key?'':' control');
    }
    if(reviewPosition)return;
    const selected=exerciseSea?null:selectedPlace();
    const inspectedSea=exerciseSea||(places[selected]?.water?String(parseInt(places[selected].name)):null);
    if(highlightedSea!==inspectedSea){
      zones.get(highlightedSea)?.area.classList.remove('selected-territory');
      zones.get(inspectedSea)?.area.classList.add('selected-territory');
      highlightedSea=inspectedSea;
    }
    const redeploy=game.phase==='noncombat';
    const placing=game.phase==='mobilize'||game.phase==='income';
    const choosingMove=!surveying&&(game.phase==='plan'||redeploy||placing)&&routeChoices!==null;
    const moveStage=choosingMove&&exercise.world?(target?'passage':'destination'):null;
    const prompt=moveStage==='passage'?(routeChoices.includes(target)?'Tap '+places[target].name+' to finish, or choose another passage':'Tap a passage to '+places[target].name):
      placing?(routeChoices?.length?'Tap a placement site':'No eligible placement sites'):routeChoices?.length?'Tap a destination':redeploy?'No legal noncombat moves':'No legal combat moves';
    const info=moveStage?prompt:inspectedSea?'Sea zone '+inspectedSea+' · Adjacent '+zones.get(inspectedSea).neighbors.join(', '):
      bands[selected]?bands[selected].region.firstChild.textContent:'';
    if(intel.textContent!==info)intel.textContent=info;
    if(moveStage&&routeChoices.length)intel.dataset.moveChoice=moveStage;
    else delete intel.dataset.moveChoice;
    forces.replaceChildren();
    for(const region of regions.children){
      const id=region.dataset.place;
      const legal=choosingMove&&routeChoices.includes(id);
      const moveChoice=legal&&(id===target?'destination':moveStage);
      const outline=bands[id].selectedOutline;
      // At the wrap, paint the continuous outline and keep the split faces as tap targets.
      const paint=outline||region;
      if(moveChoice)paint.dataset.moveChoice=moveChoice;
      else delete paint.dataset.moveChoice;
      region.classList.toggle('selected-territory',id===selected&&!moveChoice);
      if(outline)outline.setAttribute('display',id===selected||moveChoice?'inline':'none');
      region.setAttribute('fill',legal&&!moveChoice?'#d6b65728':'transparent');
      region.setAttribute('stroke',legal&&!moveChoice?'#895a31':'none');
      region.setAttribute('stroke-width','2');
    }
    if(exercise.world)for(const {area} of zones.values()){
      const legal=choosingMove&&routeChoices.includes(area.dataset.place);
      if(legal&&moveStage)area.dataset.moveChoice=area.dataset.place===target?'destination':moveStage;
      else delete area.dataset.moveChoice;
      area.setAttribute('fill',legal?'#d6b65738':'transparent');
      area.setAttribute('stroke',legal?'#895a31':'none');
    }
    const tacticalZoom=view.z;
    const compact=tacticalZoom<.66;
    const nextRouteKey=[layoutSeed,game.phase,game.frenchAward?.status,JSON.stringify(placing?game.placements:redeploy?game.moves:game.orders),JSON.stringify(game.battles),JSON.stringify(game.raids)].join('|');
    if(routeKey!==nextRouteKey){
      const nextStarts=new Map(),now=performance.now(),period=exercise.projection?.width;
      const byTarget=new Map();
      let orders=placing?[]:mapOrders(game);
      if(redeploy||placing||game.scrambles?.length||game.frenchAward?.status==='placed'){
        // Give newly arrived types a garrison seat, including in previously empty spaces.
        game.redeploySeats={};
        for(const [id,rows] of Object.entries(game.pieces)){
          const present=game.scrambles&&places[id].water?rows.concat(scrambleRows(game,id)):rows;
          const keys=[...new Set(present.filter(row=>row[2]>0).map(([p,t])=>p+'/'+t))];
          const formation=formations[id];
          if(keys.every(key=>formation.slots.has(key)))continue;
          const sea=places[id].water?zones.get(String(parseInt(places[id].name))):null;
          const points=garrisonGrid(id,sea?.area||bands[id]?.region,{center:formation.center},keys.length,
            detailScale,exercise.shapes[id].city,sea?zones:null);
          game.redeploySeats[id]=new Map(keys.map((key,i)=>[key,points[i]]));
        }
      }
      if(redeploy){
        const moves=new Map();
        const add=(path,type,n)=>{
          if(path.length<2)return;
          const key=path.join('/'),order=moves.get(key)||{from:path[0],to:path.at(-1),passages:path.slice(1,-1),units:{}};
          order.units[type]=(order.units[type]||0)+n;moves.set(key,order);
        };
        for(const m of game.moves){
          if(m.unloaded){
            for(const [t,n] of Object.entries(m.unloaded))add(m.path,t,n);
          }else add(m.path,m.type,m.quantity);
          if(m.extraInf)add(m.path,'inf',1);
          if(m.transport)add(m.path.slice(1,-1),'transport',1);
        }
        orders=[...moves.values()];
      }
      function baseSeat(id,type){
        return homeStacks(game,id,exercise,offsets).find(row=>row.type===type&&row.country===exercise.attacker)?.at||
          formationPoint(id,formations[id].home[type]||position(id));
      }
      for(const order of orders){
        const passages=orderPassages(order),stops=[order.from,...passages,order.to],entry=entrySpace(order);
        const shifts=Array(stops.length).fill(0);
        for(let i=stops.length-2;i>=0;i--)
          shifts[i]=shifts[i+1]+sheetOffset(position(stops[i])[0],position(stops[i+1])[0],period);
        if(!byTarget.has(order.to))byTarget.set(order.to,[]);
        for(const [type,count] of Object.entries(order.units)){
          if(!count)continue;
          const key=[...stops,type].join('__'),since=routeStarts.get(key)??(routeKey?now:-Infinity);
          nextStarts.set(key,since);
          const start=redeploy?baseSeat(order.from,type):seat(order.from,'home',order.seaCargo?'transport':type,offsets);
          const surveyed=redeploy?baseSeat(order.to,type):seat(order.to,entry,type,offsets);
          start[0]+=shifts[0];
          const lineAt=end=>{
            if(!redeploy||aircraft.includes(type)&&passages.length)
              return routeLine(order,type,start,end,surveyed,tokenScale,shifts,gates,period);
            const via=passages.map((id,i)=>[position(id)[0]+shifts[i+1],position(id)[1]]);
            if(!via.length){
              const dx=end[0]-start[0],dy=end[1]-start[1];
              via.push([(start[0]+end[0])/2-.14*dy,(start[1]+end[1])/2+.14*dx]);
            }
            return node('path',{d:passageArc([start,...via,end],tokenScale)});
          };
          const line=lineAt(surveyed),length=line.getTotalLength(),tip=routePoint(line,length);
          const upstream=routePoint(line,length-Math.min(36*tokenScale,length*.42));
          const category=aircraft.includes(type)?'air':ships.includes(type)?'sea':'land';
          const r={order,type,category,entry,passages,shifts,key,start,surveyed,lineAt,line,length,tip,upstream,
            direction:direction(upstream,tip),loop:order.from===order.to,elapsed:game.phase==='plan'?now-since:Infinity};
          r.width=routeWidth(r,line,length,tokenScale);
          byTarget.get(order.to).push(r);
        }
      }

      routes.replaceChildren();frontSeats=new Map();
      const blocked=[];
      if(byTarget.size)for(const id of Object.keys(game.units))
        for(const stack of homeStacks(game,id,exercise,offsets))blocked.push(stack.at);
      for(const to of [...byTarget.keys()].sort()){
        const legs=byTarget.get(to).sort((a,b)=>a.key.localeCompare(b.key));
        const entrances=new Map();
        for(const r of legs){
          if(!entrances.has(r.entry))entrances.set(r.entry,new Map());
          const key=r.entry+'/'+r.type;
          entrances.get(r.entry).set(key,{key,point:r.surveyed});
        }
        const area=bands[to]?.region||zones.get(String(parseInt(places[to].name)))?.area;
        const near=blocked.map(([x,y])=>[x+sheetOffset(x,position(to)[0],period),y]);
        const {seats,fronts:cellGroups}=redeploy?{
          seats:new Map(legs.map(r=>[r.entry+'/'+r.type,r.surveyed])),
          fronts:new Map(legs.map(r=>[r.entry+'/'+r.type,[r.surveyed]]))
        }:frontGrid([...entrances].map(([from,map])=>{
          const slots=[...map.values()];
          return {from,slots,center:meanPoint(slots.map(s=>s.point))};
        }),near,tokenScale,p=>!area||area.isPointInFill(new DOMPoint(...p)),extent);
        frontSeats.set(to,seats);blocked.push(...seats.values());
        for(const r of legs){
          const key=r.entry+'/'+r.type;
          r.end=seats.get(key);r.cells=cellGroups.get(key);
        }
        const cells=[...seats.values()],obstacles=[...near,...cells],used=[];
        for(const r of legs){
          // A fully departed stack leaves its whole seat free for the fork. Split
          // stacks still launch at the printed edge of the counter left behind.
          const occupied=obstacles.some(([x,y])=>Math.abs(y-r.start[1])<12*tokenScale&&
            Math.abs(x+sheetOffset(x,r.start[0],period)-r.start[0])<20*tokenScale);
          r.tail=occupied?routePoint(r.line,0):r.start;
        }
        const tails=legs.map(r=>r.tail);
        const mixed=legs.some(r=>r.category!==legs[0].category);
        // Reserve room for the large forks before placing smaller arrows of another color.
        const clusters=nearbyGroups(legs,approachGap,55*tokenScale);
        clusters.sort(mixed?(a,b)=>b.length-a.length||b[0].length-a[0].length:(a,b)=>a.length-b.length);
        for(const group of clusters){
          const faces=[...new Set(group.flatMap(r=>r.cells))];
          const port=arrowPort(group,faces,obstacles,used,tokenScale,mixed);
          used.push(port);
          const arrow=drawArrows(group,game.phase==='plan',tokenScale,port,obstacles,tails);
          routes.append(arrow);
          for(const shift of new Set(group.flatMap(r=>r.shifts))){
            if(!shift)continue;
            arrow.id='seam-route-'+group[0].key;
            routes.append(node('use',{href:'#'+arrow.id,x:-shift}));
          }
        }
      }
      routeStarts=nextStarts;routeKey=nextRouteKey;
    }
    const occupied=[];
    function reserveStack([x,y],k,caption){
      if(!exercise.world)return;
      occupied.push([x-21*k,y-13*k,x+21*k,y+13*k]);
      if(caption){
        const half=(caption.length*3.4+2)*k;
        occupied.push([x-half,y+13*k,x+half,y+27*k]);
      }
    }
    const activeFronts=new Set();
    let selectedAt=null;
    for(const id of Object.keys(game.units)){
      const [x,y]=position(id),nation=game.owners[id],friendly=nation===exercise.attacker;
      if(exercise.world&&(Math.abs(x+sheetOffset(x,view.x,extent.width)-view.x)>vw/2+180||Math.abs(y-view.y)>vh/2+180))continue;
      const groups=arrivals(game,id).filter(group=>Object.values(group.units).some(n=>n>0));
      for(const group of groups){
        if(exercise.world&&(exercise.friends[game.power].includes(places[id].startOwner)||places[id].water&&!exercise.movement.spaces[id].enemyFleet))continue;
        const key=group.from+'-'+id;
        activeFronts.add(key);
        if(!frontMarks.has(key)){
          const mark=drawFront(group.from,id);
          fronts.append(mark.group);frontMarks.set(key,mark);
        }
        const mark=frontMarks.get(key),ink=mark.ink;
        updateFront(mark,group.units);
        const transform=frontTransform(id,group,tokenScale);
        if(ink.getAttribute('transform')!==transform)ink.setAttribute('transform',transform);
      }
      if(compact){
        const [dotX,dotY]=formations[id].overview||[x,y];
        if(!exercise.world||game.pieces[id].some(row=>row[2]>0))forces.append(node('circle',{cx:dotX,cy:dotY,r:Math.min(7/scale,exercise.world?22:Infinity),fill:styleFor(nation).counter,stroke:'#f7f2df','stroke-width':exercise.world?Math.min(1.6/scale,4):1.6/scale,'data-place':id}));
        continue;
      }
      const detailed=tacticalZoom>=1.55;
      for(const {type,country,primary,free,at} of homeStacks(game,id,exercise,offsets)){
        const selected=id===focus&&type===selectedType&&(!selectedNation||country===selectedNation);
        const caption=detailed&&selected&&!types.includes(type);
        const moved=primary&&country===exercise.attacker?movedInGarrison(game,exercise,id,type,free):0;
        const stack=drawStack(game,forces,id,type,free,country,'home',at,tokenScale,caption,selected,null,moved);
        reserveStack(at,tokenScale,caption&&stack.lastChild.textContent);
        if((placing||redeploy||game.phase==='plan')&&(exercise.world||friendly&&primary)){
          stack.setAttribute('role','button');stack.setAttribute('tabindex','0');
          stack.setAttribute('aria-pressed',String(selected));
        }
        if(selected)selectedAt=at;
      }
      for(const group of groups){
        for(const type of Object.keys(group.units)){
          if(!group.units[type])continue;
          const at=frontSeats.get(id).get(group.from+'/'+type);
          drawStack(game,forces,id,type,group.units[type],exercise.attacker,'incoming',at,tokenScale,false,false,group.from,group.units[type]);
          reserveStack(at,tokenScale);
        }
      }
    }
    if(exercise.world){
      const visible=(x,y)=>Math.abs(x+sheetOffset(x,view.x,extent.width)-view.x)<vw/2+75&&Math.abs(y-view.y)<vh/2+45;
      const clear=([l,t,r,b])=>!occupied.some(([a,c,d,e])=>{
        const shift=sheetOffset((a+d)/2,(l+r)/2,extent.width);
        return l<d+shift&&r>a+shift&&t<e&&b>c;
      });
      for(const {x,y} of cityMarks){
        const k=bound(1/scale,.52,3.5);
        occupied.push([x-8*k,y-8*k,x+8*k,y+8*k]);
      }
      for(const {caption,x,y,width} of towns){
        if(!visible(x,y))continue;
        let placed=false;
        for(const [side,dy] of [[1,-4],[-1,-4],[1,11],[-1,11]]){
          const edge=x+side*5*detailScale,base=y+dy*detailScale;
          const box=[side>0?edge:edge-width,base-8*detailScale,side>0?edge+width:edge,base+2*detailScale];
          if(!clear(box))continue;
          caption.setAttribute('x',edge);caption.setAttribute('y',base);
          caption.setAttribute('text-anchor',side>0?'start':'end');
          occupied.push(box);placed=true;break;
        }
        caption.style.display=placed&&tacticalZoom>=.8?'':'none';
      }
      for(const label of landLabels){
        const choice=prefs.labels==='auto'&&tacticalZoom>=1.05&&label.candidates.find(c=>c.font*scale>=9&&visible(c.x,c.y)&&clear(c.box));
        label.text.style.display=choice?'':'none';
        if(!choice)continue;
        occupied.push(choice.box);
        if(label.choice===choice)continue;
        label.path.setAttribute('d',choice.curve);
        label.text.setAttribute('font-size',choice.font);
        label.text.firstChild.setAttribute('textLength',choice.inkWidth);
        label.choice=choice;
      }
    }
    for(const [key,mark] of frontMarks){
      if(!activeFronts.has(key)){mark.group.remove();frontMarks.delete(key);}
    }
    // The overlay survives frequent force-layer redraws, so pan or quantity changes
    // reposition the mark without restarting the pencil.
    showSelection(selectedAt?focus+'-'+selectedType+'-'+(selectedNation||''):'',selectedAt,tokenScale);
  }
  function zoom(factor,px=map.clientWidth/2,py=map.clientHeight/2) {
    const old=metrics();const wx=view.x+(px-old.w/2)/old.scale,wy=view.y+(py-old.h/2)/old.scale;
    delete view.centered;
    view.z=bound(view.z*factor,minZoom,maxZoom);const next=metrics();
    view.x=wx-(px-next.w/2)/next.scale;view.y=wy-(py-next.h/2)/next.scale;render();
  }
  const coords=e=>{const b=map.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top};};
  function basis(){
    const pts=[...pointers.values()]; const a=pts[0],b=pts[1]||a;
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y),n:pts.length};
  }
  function singleTap({id,sea,type,origin,nation}){
    if(boardView){
      if(objectiveAreas.has(places[id]?.name)){located=places[id].name;onObjectivePlace(located);}
    }else{
      if(game.phase==='combat')inspectedPlace=id===selectedPlace()?null:id||null;
      if(!exercise.world){
        exerciseSea=sea&&sea!==exerciseSea?sea:null;
        if(sea&&game.phase!=='combat')onPick(null);
      }
      if(id)onPick(id,type,origin,nation);
    }
    render();saveCamera();
  }
  function clearTap(){
    if(pendingTap)clearTimeout(pendingTap.timer);
    pendingTap=null;
  }
  function snapTo(tap){
    const zone=zones.get(tap.sea);
    const center=exercise.shapes?.[tap.id]?.center||formations[tap.id]?.center||(zone&&[zone.x,zone.y]);
    if(!center)return;
    if(boardView&&objectiveAreas.has(places[tap.id]?.name)){located=places[tap.id].name;onObjectivePlace(located);}
    const m=metrics();
    if(!polar)view.centered=true;
    view.x=center[0];view.y=center[1];view.z=bound(m.scale/m.base*1.25,minZoom,maxZoom);
    render();saveCamera();
  }
  map.addEventListener('pointerdown',e=>{
    if(e.button!==0||!game)return;
    pointers.set(e.pointerId,coords(e));map.setPointerCapture(e.pointerId);
    let hit=e.target.closest('[data-place],[data-sea]')?.dataset;
    let screenX=e.clientX,onBoard=true;
    if(exercise.world){
      const screen=map.getScreenCTM();
      const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(screen.inverse());
      onBoard=point.y>=0&&point.y<=extent.height;
      const lap=Math.floor(point.x/extent.width);
      if(lap){
        // SVG use instances retarget events to the copy. Pick the same
        // canonical counters and printed faces at the wrapped board point.
        point.x-=lap*extent.width;
        screenX-=lap*extent.width*screen.a;
        if(!boardView)for(const el of Array.from(forces.children).reverse()){
          const local=new DOMPoint(screenX,e.clientY).matrixTransform(el.getScreenCTM().inverse());
          const box=el.getBBox();
          if(local.x>=box.x&&local.x<=box.x+box.width&&local.y>=box.y&&local.y<=box.y+box.height){hit=el.dataset;break;}
        }
        if(!hit){
          for(const {region} of Object.values(bands)){
            if(region.isPointInFill(point)){hit=region.dataset;break;}
          }
        }
        if(!hit){
          for(const {area} of zones.values()){
            if(area.isPointInFill(point)){hit=area.dataset;break;}
          }
        }
      }
    }
    // At wider zoom the printed faces shrink. Give taps in the surrounding territory
    // a 44 px target, resolving shared space to the nearest counter of that territory.
    if(!boardView&&hit?.place&&!hit.sea&&!hit.unit&&hit.place!==selectedPlace()){
      let nearest=Infinity;
      for(const stack of forces.querySelectorAll('g[data-unit]')){
        if(stack.dataset.place!==hit.place)continue;
        const {e:x,f:y}=stack.getScreenCTM(),dx=screenX-x,dy=e.clientY-y;
        const distance=dx*dx+dy*dy;
        if(Math.abs(dx)<=22&&Math.abs(dy)<=22&&distance<nearest){
          hit=stack.dataset;nearest=distance;
        }
      }
    }
    const v=basis(),id=hit?.place,sea=hit?.sea;
    const pair=pendingTap&&v.n===1&&pendingTap.id===id&&(id||pendingTap.sea===sea)&&pendingTap.pointerType===e.pointerType&&
      e.timeStamp-pendingTap.time<=doubleTapTime&&Math.hypot(v.x-pendingTap.x,v.y-pendingTap.y)<=22;
    if(pendingTap){
      const first=pendingTap;
      clearTap();
      if(!pair&&v.n===1)singleTap(first);
    }
    gesture={...v,firstX:v.x,firstY:v.y,down:e.timeStamp,moved:v.n>1,pair,onBoard,id,type:hit?.unit,nation:hit?.nation,origin:hit?.origin,sea};
  });
  map.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId)||!gesture)return;
    pointers.set(e.pointerId,coords(e));const v=basis();
    if(Math.hypot(v.x-gesture.firstX,v.y-gesture.firstY)>5)gesture.moved=true;
    if(gesture.moved){
      delete view.centered;
      if(v.n>1&&gesture.d>0&&v.d>0)zoom(v.d/gesture.d,gesture.x,gesture.y);
      const m=metrics();view.x-=(v.x-gesture.x)/m.scale;view.y-=(v.y-gesture.y)/m.scale;
      render();
    }
    Object.assign(gesture,v);
  });
  function end(e){
    if(!pointers.has(e.pointerId))return;
    const tap=gesture,tapped=e.type==='pointerup'&&tap&&!tap.moved;
    pointers.delete(e.pointerId);
    gesture=pointers.size?{...basis(),moved:true}:null;
    if(tapped&&tap.onBoard){
      if(!tap.id&&!tap.sea){singleTap(tap);return;}
      if(e.timeStamp-tap.down>doubleTapTime){singleTap(tap);return;}
      if(tap.pair){snapTo(tap);return;}
      // A navigation gesture must never queue an order on its first tap.
      tap.pointerType=e.pointerType;tap.time=e.timeStamp;pendingTap=tap;
      tap.timer=setTimeout(()=>{clearTap();singleTap(tap);},doubleTapTime);
      return;
    }
    saveCamera();
  }
  document.addEventListener('pointerdown',e=>{if(!map.contains(e.target))clearTap();},true);
  document.addEventListener('keydown',clearTap,true);
  function activateStack(event){
    const stack=event.target.closest('[data-unit][role="button"]');
    if(!stack||boardView)return;
    event.preventDefault();
    onPick(stack.dataset.place,stack.dataset.unit,stack.dataset.origin,stack.dataset.nation);
    const panel=document.getElementById('panel');
    const next=document.getElementById('ordersPanel').hidden?document.getElementById('ordersButton'):
      panel.querySelector('button:not(:disabled)')||forces.querySelector('[role="button"]');
    next?.focus();
  }
  forces.addEventListener('keydown',event=>{
    if(!event.repeat&&(event.key==='Enter'||event.key===' '))activateStack(event);
  });
  forces.addEventListener('click',event=>{if(event.detail===0)activateStack(event);});
  map.addEventListener('pointerup',end);map.addEventListener('pointercancel',end);
  map.addEventListener('wheel',e=>{
    clearTap();
    delete view.centered;
    e.preventDefault();
    if(prefs.wheel==='pan'&&!e.ctrlKey){
      const m=metrics(),unit=e.deltaMode===1?16:e.deltaMode===2?m.h:1;
      view.x+=(e.shiftKey?e.deltaX||e.deltaY:e.deltaX)*unit/m.scale;
      if(!e.shiftKey)view.y+=e.deltaY*unit/m.scale;
      render();
    }else if(exercise.world&&!e.ctrlKey&&(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))){
      const m=metrics(),unit=e.deltaMode===1?16:e.deltaMode===2?m.w:1;
      view.x+=(e.deltaX||e.deltaY)*unit/m.scale;
      render();
    }else{
      const p=coords(e);zoom(Math.exp(-bound(e.deltaY,-240,240)*.002),p.x,p.y);
    }
    saveCamera();
  },{passive:false});
  function button(id,fn){document.getElementById(id).onclick=()=>{fn();render();saveCamera();};}
  const zoomSteps={fine:1.15,standard:1.38,large:1.65};
  button('zoomIn',()=>zoom(zoomSteps[prefs.zoom]));button('zoomOut',()=>zoom(1/zoomSteps[prefs.zoom]));
  button('recenter',()=>{if(boardView)fitObjective();else view={...exercise.camera};});
  button('overview',()=>{const m=metrics();view={x:extent.width/2,y:chartTop+chartHeight/2,z:Math.min(m.w/extent.width,m.h/chartHeight)/m.base};});
  window.addEventListener(mapPreferencesChanged,()=>{
    prefs=readMapPreferences();
    controls.dataset.side=prefs.side;
    map.classList.toggle('hide-polar-labels',prefs.labels==='hidden');
    render();
  });
  new ResizeObserver(render).observe(map);
  function draw(s,id,to,type,seed,nation,briefing=false,choices=null){
    if(surveying!==briefing)lastScale=0;
    surveying=briefing;routeChoices=choices;
    if(seed!==layoutSeed){offsets=homeOffsets(seed);layoutSeed=seed;}
    if(s.active!==lastBattle){
      inspectedPlace=undefined;exerciseSea=null;lastBattle=s.active;
    }
    game=s;focus=id;target=to;selectedType=type;selectedNation=nation;render();
  }
  return {draw,showObjective,showReview,fitObjective,closeObjective};
}
