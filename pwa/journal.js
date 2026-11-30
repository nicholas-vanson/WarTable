import {esc} from './field-guide.js';
import {globalPowers,nationalArmies,seasonForRound,controllerLabel} from './global-game.js';
import {count,stats,strengthOf} from './rules.js';
import {reviewEvents,reviewPhases,battleLosses} from './review.js';

// Materialize a branch only when it opens. Long campaigns start with one row per year.
export function createJournal(turns,places,timeline){
  const branches=[],maps=[],names=new Map(Object.entries(places).map(([id,p])=>[p.name,id]));
  function fold(kind,label,note,contents){
    const id=branches.push(contents)-1;
    return '<details class="journal-'+kind+'" data-branch="'+id+'"><summary>'+esc(label)+
      (note?' <small>'+esc(note)+'</small>':'')+'</summary><div></div></details>';
  }
  function grouped(rows,key){
    const groups=new Map();
    for(const row of rows){const k=key(row);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(row);}
    return groups;
  }
  function mapTools(turn,event,label,filter){
    if(!places[event.site])return '';
    const key=event.stage==='noncombat'?'noncombat':['combat','combatMove'].includes(event.stage)?'combat':null;
    const frame=turn.frames?.[key];
    const legs=frame?.routes.filter(filter||((leg,index)=>event.entry?.move!=null?index===event.entry.move:
      leg.path.at(-1)===event.site&&(!event.from||leg.path[0]===event.from)&&(!leg.kind||leg.kind===(event.entry.raid?'raid':'combat'))))||[];
    const id=maps.push({site:event.site,frame,legs,label,nation:turn.nation,round:turn.round,phase:reviewPhases[event.stage]})-1;
    return '<div class="journal-tools"><button class="secondary" data-journal-map="'+id+'">Locate on current map</button>'+
      (frame?'<button class="secondary" data-journal-map="'+id+'" data-rewind>Preview before move</button>':'')+'</div>';
  }
  function eventsList(turn,events){
    return events.map(e=>fold('event',e.entry.title,'',()=>timeline([e.entry],turn.nation)+mapTools(turn,e,e.entry.title))).join('');
  }
  function roster(army){
    return Object.entries(army).filter(([,n])=>n>0).map(([type,n])=>n+' × '+(stats[type]?.name||type)).join(', ')||'No units';
  }
  function battle(turn,events,orders){
    const e=events[0],site=e.site,raid=e.entry.raid&&!e.entry.rocket;
    const label=(raid?'Air raid · ':'')+(places[site]?.name||'Combat events');
    const result=events.findLast(r=>r.entry.outcome)?.entry;
    const opening=result?.opening||(!raid&&turn.battles?.find(b=>b.to===site)?.opening);
    return fold('battle',label,result?.outcome?'Resolved':'',()=>{
      const loss=battleLosses(events);
      const defenders=strengthOf(opening?.defenders||[]),allies=nationalArmies(opening?.defenders||[]);
      const hasLosses=opening||events.some(r=>r.entry.losses||r.entry.cargoLoss);
      function side(name,nation,army,lost){
        return '<section><strong>'+name+'</strong><p>'+esc(nation)+'</p>'+
          (opening?'<p>'+count(army)+' fielded</p>':'')+(hasLosses?'<p>Lost · '+count(lost)+'</p>':'')+'</section>';
      }
      const forces='<div class="journal-forces">'+side('Attacking',turn.nation,opening?.attack,loss.attack)+
        side('Defending',Object.keys(allies).join(', ')||opening?.owner||'',defenders,loss.defense)+'</div>';
      const breakdown=opening||hasLosses?fold('roster','Forces and losses by unit','',()=>{
        const armies=[opening?.attack,loss.attack,opening?defenders:null,loss.defense];
        const rows=Object.keys(stats).filter(t=>armies.some(a=>a?.[t]>0)).map(t=>'<tr><th scope="row">'+esc(stats[t].name)+'</th>'+
          armies.map(a=>'<td>'+(a?a[t]||0:'—')+'</td>').join('')+'</tr>').join('');
        return '<table class="journal-units"><thead><tr><th rowspan="2" scope="col">Unit</th><th colspan="2" scope="colgroup">Attack</th>'+
          '<th colspan="2" scope="colgroup">Defense</th></tr><tr><th>Start</th><th>Lost</th><th>Start</th><th>Lost</th></tr></thead><tbody>'+rows+'</tbody></table>'+
          (Object.keys(allies).length>1?Object.entries(allies).map(([p,army])=>'<p>'+esc(p)+' · '+esc(roster(army))+'</p>').join(''):'');
      }):'';
      return (result?'<p>'+esc(result.detail)+'</p>':'')+forces+breakdown+
        (!opening&&site?'<p class="hint">Opening force counts are unavailable in this record.</p>'+
          (orders.length?fold('events','Recorded attack orders','',()=>timeline(orders.map(o=>o.entry),turn.nation)):''):'')+
        mapTools(turn,e,label,leg=>leg.path.at(-1)===site&&(!leg.kind||leg.kind===(raid?'raid':e.entry.rocket?'rocket':'combat')))+
        fold('events','Combat log',events.length+' entries',()=>timeline(events.map(r=>r.entry),turn.nation));
    });
  }
  function turnContents(turn){
    const phases=grouped(reviewEvents(turn.record,names),e=>e.stage);
    if(!phases.size)return '<p>No actions recorded yet.</p>';
    return Object.entries(reviewPhases).filter(([id])=>phases.has(id)).map(([id,name])=>{
      const events=phases.get(id);
      if(id==='combat'){
        const battles=grouped(events,e=>(e.entry.rocket?'rocket/':e.entry.raid?'raid/':'')+(e.site||''));
        return fold('phase',name,'',()=>[...battles.values()].map(rows=>battle(turn,rows,(phases.get('combatMove')||[]).filter(o=>o.site===rows[0].site))).join(''));
      }
      return fold('phase',name,'',()=>eventsList(turn,events));
    }).join('');
  }
  function nation(turn){
    const who=turn.controller?controllerLabel(turn.controller):'';
    return fold('turn',turn.nation||globalPowers[turn.power],[who,turn.current?'Current turn':''].filter(Boolean).join(' · '),()=>turnContents(turn));
  }
  const years=grouped(turns,t=>1940+Math.floor((t.round-1)/4));
  const html='<div id="journalTree">'+[...years].map(([year,entries])=>{
    const rounds=grouped(entries,t=>t.round);
    return fold('year',String(year),rounds.size+(rounds.size===1?' round':' rounds'),()=>
      [...rounds].map(([round,rows])=>fold('round','Round '+round,seasonForRound(round),()=>rows.map(nation).join(''))).join(''));
  }).join('')+'</div>';
  return {html,maps,expand(details){
    const id=details.dataset.branch;
    if(!details.open||id===undefined||!branches[id])return;
    details.lastElementChild.innerHTML=branches[id]();branches[id]=null;
  }};
}
