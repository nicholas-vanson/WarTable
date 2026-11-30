import {lanSide} from './lan-game.js';
import {installLanMenu} from './lan.js';
import {exercises} from './rules.js';
import {globalKey,globalPowers,loadGlobalSetup,startGlobalPlaytest} from './global-game.js';
import {motionKey,ordersPanelKey,readMapPreferences,saveMapPreference} from './preferences.js';

const launcher=document.getElementById('launcher');
const route=location.hash.slice(1);
let registrationPromise;
if('serviceWorker' in navigator){
  registrationPromise=navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{document.getElementById('storage').textContent='Offline install unavailable';});
}
const el=id=>document.getElementById(id);
const dialog=el('menuDialog');
const windows={setupWindow:'New local game',settingsWindow:'Settings',guideWindow:'Field guide',aboutWindow:'About WarTable',licenseWindow:'License & credits'};
function openWindow(id){
  for(const name of Object.keys(windows))el(name).hidden=name!==id;
  el('menuDialogTitle').textContent=windows[id];
  el('menuError').hidden=true;
  dialog.showModal();
}
function showError(message){
  el('menuError').textContent=message;el('menuError').hidden=false;
}
el('menuClose').onclick=()=>dialog.close();
function openSettings(){
  openWindow('settingsWindow');
  try{
    const settings=readMapPreferences();
    for(const select of el('settingsWindow').querySelectorAll('[data-map-setting]')){
      select.value=settings[select.dataset.mapSetting];
    }
    el('menuMotion').value=localStorage.getItem(motionKey)==='reduce'?'reduce':'system';
    el('menuOrders').value=JSON.parse(localStorage.getItem(ordersPanelKey))?.hidden?'hidden':'shown';
  }catch{showError('Device settings could not be read.');}
}
el('boardSettings').onclick=openSettings;
el('menuSettings').onclick=openSettings;
el('exerciseSettings').onclick=openSettings;
el('menuMotion').onchange=event=>{
  try{localStorage.setItem(motionKey,event.target.value);}
  catch{showError('The motion setting could not be saved on this device.');}
};
for(const select of el('settingsWindow').querySelectorAll('[data-map-setting]')){
  select.onchange=()=>{
    try{saveMapPreference(select.dataset.mapSetting,select.value);}
    catch{select.value=readMapPreferences()[select.dataset.mapSetting];showError('The map setting could not be saved.');}
  };
}
el('menuOrders').onchange=event=>{
  try{
    const prefs=JSON.parse(localStorage.getItem(ordersPanelKey))||{};
    prefs.hidden=event.target.value==='hidden';
    localStorage.setItem(ordersPanelKey,JSON.stringify(prefs));
  }catch{showError('The panel setting could not be saved on this device.');}
};

const appViewport=el('appViewport'),boardScreen=el('boardScreen');
const viewport=window.visualViewport;
function fitViewport(){
  const style=appViewport.style;
  style.setProperty('--view-width',(viewport?.width||window.innerWidth)+'px');
  style.setProperty('--view-height',(viewport?.height||window.innerHeight)+'px');
  style.setProperty('--view-left',(viewport?.offsetLeft||0)+'px');
  style.setProperty('--view-top',(viewport?.offsetTop||0)+'px');
  style.setProperty('--available-height',Math.min(window.innerHeight,window.screen.availHeight||window.innerHeight)+'px');
}
fitViewport();
viewport?.addEventListener('resize',fitViewport);
viewport?.addEventListener('scroll',fitViewport);
window.addEventListener('resize',fitViewport);
window.addEventListener('pageshow',fitViewport);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)fitViewport();});

const localNavigation=route===''||route==='global';
const otherBoard=/^room\/[A-F0-9]{10}$/.test(route)||route.startsWith('exercise/')&&Object.hasOwn(exercises,route.slice('exercise/'.length));
let boardLoad,refreshCampaign=()=>{};
async function showBoard(id){
  boardScreen.dataset.route=id;
  launcher.hidden=true;boardScreen.hidden=false;
  fitViewport();
  const reopening=Boolean(boardLoad);
  try{
    if(reopening){
      const board=await boardLoad;
      if(!boardScreen.hidden)board.resumeGlobalBoard();
    }else{
      boardLoad=import('./app.js');
      await boardLoad;
      if(!launcher.hidden)refreshCampaign();
    }
  }catch(error){
    if(reopening){location.reload();return;}
    el('notice').textContent='Could not open this board. '+error.message;
    el('exerciseMenu').onclick=()=>{location.hash=id.startsWith('room/')?'multiplayer':'';};
  }
}
el('exerciseMenu').onclick=()=>{
  const id=boardScreen.dataset.route;
  location.hash=id.startsWith('room/')?'lobby/'+id.slice(5):'';
};
window.addEventListener('hashchange',()=>{
  const next=location.hash.slice(1);
  if(!localNavigation||(next!==''&&next!=='global')){location.reload();return;}
  for(const open of document.querySelectorAll('dialog[open]'))open.close();
  if(next==='global'){showBoard(next);return;}
  boardScreen.hidden=true;launcher.hidden=false;
  refreshCampaign();
  fitViewport();
});

if(!otherBoard){
  const version=document.querySelector('meta[name="application-version"]').content;
  for(const label of document.querySelectorAll('[data-version]'))label.textContent=version;
  el('cancelGame').onclick=()=>dialog.close();
  el('menuGuide').onclick=()=>openWindow('guideWindow');
  el('menuLicense').onclick=()=>openWindow('licenseWindow');
  el('licenseDetails').ontoggle=async()=>{
    if(!el('licenseDetails').open||el('licenseText').textContent)return;
    try{
      const response=await fetch('./LICENSE.txt');
      if(!response.ok)throw Error();
      el('licenseText').textContent=await response.text();
    }catch{showError('The license could not be loaded. Close and reopen the license details to retry.');}
  };
  el('menuAbout').onclick=()=>openWindow('aboutWindow');
  const updateButton=el('checkUpdate'),updateStatus=el('updateStatus');
  if(registrationPromise){
    updateButton.hidden=false;
    updateButton.onclick=async()=>{
      updateButton.disabled=true;
      updateStatus.textContent='Checking for updates…';
      let applying=false;
      const reload=()=>location.reload();
      try{
        const registration=await registrationPromise;
        if(!registration||!navigator.onLine)throw Error();
        if(!registration.waiting&&!registration.installing)await registration.update();
        const worker=registration.installing;
        if(worker){
          updateStatus.textContent='Downloading the playtest…';
          await new Promise((resolve,reject)=>{
            const changed=()=>{
              if(['installed','activating','activated','redundant'].includes(worker.state)){
                worker.removeEventListener('statechange',changed);
                if(worker.state==='redundant')reject(Error());else resolve();
              }
            };
            worker.addEventListener('statechange',changed);changed();
          });
        }
        if(registration.waiting){
          updateStatus.textContent='Opening the updated playtest…';
          navigator.serviceWorker.addEventListener('controllerchange',reload,{once:true});
          applying=true;
          registration.waiting.postMessage('apply-update');
        }else{
          // Another open tab may have activated an update while this menu stayed open.
          const html=await (await fetch('./index.html',{cache:'no-store'})).text();
          const current=new DOMParser().parseFromString(html,'text/html').querySelector('meta[name="application-version"]');
          if(current&&current.content!==version)reload();
          else updateStatus.textContent='Version '+version+' is up to date.';
        }
      }catch{
        applying=false;
        navigator.serviceWorker.removeEventListener('controllerchange',reload);
        updateStatus.textContent='Could not check for updates. Connect to the internet and try again.';
      }finally{if(!applying)updateButton.disabled=false;}
    };
    const url=new URL(location.href);
    if(route!=='global'&&url.searchParams.has('update')){
      url.searchParams.delete('update');
      history.replaceState(history.state,'',url);
      openWindow('aboutWindow');
      updateButton.click();
    }
  }else{
    updateStatus.textContent='For this downloaded edition, open a newly downloaded copy to update.';
  }
  if(route==='exercises'){
    el('modeChoices').hidden=true;el('exerciseChoices').hidden=false;
    for(const [id,front] of Object.entries(exercises)){
      const link=document.createElement('a');link.className='front-link';link.href='#exercise/'+id;
      link.innerHTML='<span><strong>'+front.name+'</strong><small>'+front.attacker+' vs '+front.defender+'</small></span><span class="tool-arrow" aria-hidden="true">→</span>';
      el('frontList').append(link);
    }
  }else{
    const tabs=Array.from(el('modeChoices').querySelectorAll('[role="tab"]'));
    function selectTab(chosen){
      for(const tab of tabs){
        const active=tab===chosen;
        tab.setAttribute('aria-selected',String(active));
        tab.tabIndex=active?0:-1;
        el(tab.getAttribute('aria-controls')).hidden=!active;
      }
    }
    tabs.forEach((tab,index)=>{
      tab.onclick=()=>selectTab(tab);
      tab.onkeydown=event=>{
        const next={ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
        if(next===undefined)return;
        event.preventDefault();selectTab(tabs[next]);tabs[next].focus();
      };
    });
    installLanMenu(selectTab);
    const phases={research:'Research & Development',victory:'Game over',briefing:'Turn briefing',purchase:'Purchase & Repair',combatMove:'Combat Move',conductCombat:'Conduct Combat',combatReview:'Combat Review',noncombatMove:'Noncombat Move',mobilize:'Mobilize New Units',income:'Collect Income'};
    const summary=el('campaignSummary');
    const defaultSummary=summary.textContent;
    let setupSnapshot;
    const seatChoices=['<option value="computer">Computer</option>',...Array.from({length:9},(_,i)=>
      '<option value="'+(i+1)+'">'+('Player '+(i+1))+'</option>')].join('');
    for(const side of ['Axis','Allies']){
      const group=document.createElement('div');
      group.innerHTML='<h3>'+side+'</h3>'+Object.entries(globalPowers).filter(([p])=>lanSide(p)===side).map(([p,name])=>
        '<label class="setup-seat"><span>'+name+'</span><select data-seat="'+p+'">'+seatChoices+'</select></label>').join('');
      el('setupSeats').append(group);
    }
    function showComputerSetting(){
      el('computerStyleRow').hidden=![...el('setupSeats').querySelectorAll('select')].some(field=>field.value==='computer');
    }
    el('setupSeats').onchange=showComputerSetting;
    function assignSeats(side){
      for(const field of el('setupSeats').querySelectorAll('select'))
        field.value=side==='human'||lanSide(field.dataset.seat)===side?'1':'computer';
      showComputerSetting();
    }
    assignSeats('human');
    for(const preset of el('setupWindow').querySelectorAll('[data-seats]'))preset.onclick=()=>assignSeats(preset.dataset.seats);
    function updateMenu(){
      let match;
      try{match=JSON.parse(localStorage.getItem(globalKey));}catch{}
      const saved=match?.version===1&&match.board?.Germany&&Object.hasOwn(globalPowers,match.power);
      el('continueGlobal').hidden=!saved;
      el('continueGlobal').firstChild.nodeValue=saved&&match.victory?'View final board ':'Continue game ';
      el('newGlobal').className=saved?'campaign-secondary':'campaign-primary';
      summary.textContent=saved&&match.victory?(match.victory.side==='Axis'?'Axis victory':'Allied victory')+' · Round '+match.victory.round:saved?'Round '+match.round+' · '+globalPowers[match.power]+' · '+(match.combat?.game.frenchAward?.status==='pending'?'French liberation reinforcements':phases[match.phase]||'Local match'):defaultSummary;
    }
    function confirmReplacement(raw){
      setupSnapshot=raw;
      el('replaceNote').hidden=raw===null;
      el('startGame').textContent=raw===null?'Start local game':'Replace and start';
    }
    el('newGlobal').onclick=()=>{
      openWindow('setupWindow');
      try{confirmReplacement(localStorage.getItem(globalKey));el('startGame').disabled=false;}
      catch{el('startGame').disabled=true;showError('Starting a local game requires access to device storage.');}
    };
    el('startGame').onclick=async()=>{
      const start=el('startGame');start.disabled=true;
      try{
        const setup=await loadGlobalSetup();
        if(!dialog.open||el('setupWindow').hidden)return;
        const current=localStorage.getItem(globalKey);
        if(current!==setupSnapshot){
          confirmReplacement(current);
          showError('The saved game changed in another window. Review your choice before starting.');return;
        }
        const seats=Object.fromEntries([...el('setupSeats').querySelectorAll('select')].map(field=>
          [field.dataset.seat,field.value==='computer'?'computer':Number(field.value)]));
        const match=startGlobalPlaytest(setup,seats,{researchEnabled:el('enableResearch').checked,
          computerStyle:el('computerStyle').value,victoryMode:el('setupWindow').querySelector('[name="victoryMode"]:checked').value});
        localStorage.setItem(globalKey,JSON.stringify(match));
        location.hash='global';
      }catch{showError('The local game could not be started. Check device storage and reopen the playtest.');}
      finally{start.disabled=false;}
    };
    window.addEventListener('storage',event=>{if(event.key===globalKey||event.key===null)updateMenu();});
    refreshCampaign=updateMenu;
    updateMenu();
  }
}
if(route==='global'||otherBoard)await showBoard(route);
