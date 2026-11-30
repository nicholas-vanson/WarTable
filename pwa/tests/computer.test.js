import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startGlobalPlaytest,globalPowers,restoreGlobalBoard} from '../global-game.js';
import {checkVictoryHandoff,globalCities,victoryStatus} from '../victory.js';
import {applyLanCommand} from '../lan-game.js';
import {advanceComputer,computerDecision} from '../computer.js';
import {places,exercises} from '../rules.js';

const asset=name=>JSON.parse(readFileSync(new URL('../assets/'+name+'.json',import.meta.url)));
const setup=asset('global-setup'),sectors=asset('world-sectors');
const seats=Object.fromEntries(Object.keys(globalPowers).map(p=>[p,'computer']));
const oldPlaces={...places},oldGlobal=exercises.global;
after(()=>{
  for(const id of Object.keys(places))if(!(id in oldPlaces))delete places[id];
  Object.assign(places,oldPlaces);
  if(oldGlobal)exercises.global=oldGlobal;else delete exercises.global;
});
test('both alliances must hold all 19 cities for an uninterrupted round in Total Victory',()=>{
  for(const [power,side] of [['Germans','Axis'],['Russians','Allies']]){
    const m=startGlobalPlaytest(setup,seats,{victoryMode:'total',researchEnabled:false});
    m.power=power;
    for(const [,region] of globalCities)m.board[region].owner=power;
    const last=m.board[globalCities.at(-1)[1]],other=power==='Germans'?'British':'Italians';
    last.owner=other;checkVictoryHandoff(m,'Japanese',1);
    assert.deepEqual(m.victoryHolds,{});assert.equal(victoryStatus(m).find(g=>g.side===side).cities.length,18);
    last.owner=power;checkVictoryHandoff(m,'Japanese',1);assert(!m.victory);
    last.owner=other;checkVictoryHandoff(m,power,2);assert(!m.victory);assert.deepEqual(m.victoryHolds,{});
    m.round=2;last.owner=power;checkVictoryHandoff(m,'Japanese',2);checkVictoryHandoff(m,power,3);
    assert.equal(m.victory.side,side);assert.equal(m.victory.cities.length,19);
  }
});
test('a full computer round uses the legal phases, survives serialization and stops for a person',()=>{
  let m=startGlobalPlaytest(setup,seats,{victoryMode:'standard',researchEnabled:true});
  const phases=new Set();let moves=0,placements=0,steps=0;
  while(m.round===1){
    assert(++steps<800);phases.add(m.phase);
    if(m.phase==='income'){moves+=m.combat.game.orders.length;placements+=m.combat.game.placements.length;}
    m=advanceComputer(JSON.parse(JSON.stringify(m)),setup,sectors);
  }
  assert.equal(m.power,'Germans');assert.equal(m.turnReviews.length,9);
  assert(m.turnReviews.every(t=>t.controller==='computer'&&t.record.at(-1).income));
  assert(moves>0&&placements>0);
  for(const p of ['research','purchase','combatMove','conductCombat','combatReview','noncombatMove','mobilize','income'])assert(phases.has(p),p);
  m.controllers.Germans=2;assert.equal(computerDecision(m),null);assert.throws(()=>advanceComputer(m,setup,sectors),/local player/);
});
test('France controls its liberation decision even in another power’s turn',()=>{
  const m=startGlobalPlaytest(setup,{...seats,French:2});
  const {game}=restoreGlobalBoard(setup,sectors,m);
  m.combat={game};game.frenchAward={status:'pending',draft:{}};
  assert.equal(computerDecision(m),null);
  m.controllers.French='computer';m.controllers.Germans=2;assert.equal(computerDecision(m),'French');
});

test('a computer defender rolls once and leaves casualty choices to the human attacker',()=>{
  let m=startGlobalPlaytest(setup,{...seats,Germans:1});
  m.board['Holland Belgium'].units=[['Germans','infantry',3]];
  m.board.France.units=[['French','infantry',3]];
  const send=(act,args)=>{m=applyLanCommand(m,setup,sectors,'Axis',act,args);};
  send('skip-research');send('pay');send('plan',{from:'hb',to:'fr',units:{inf:3}});
  send('commit');send('battle',{to:'fr'});send('roll');
  assert.equal(computerDecision(m),'French');
  const before=structuredClone(m),next=advanceComputer(m,setup,sectors);
  assert.deepEqual(m,before);
  assert.equal(next.combat.game.battles[0].step,'losses');
  assert.equal(next.combat.game.battles[0].dice.defense.length,3);
  assert.equal(computerDecision(next),null);
});
