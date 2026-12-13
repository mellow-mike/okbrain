/* Shared Phase 2 application shell: workspace switch, collapsible sidebar,
   mobile drawer, Settings sidebar mode, More popover, resizable right pane,
   keyboard shortcuts sheet (Cmd/Ctrl+/), and command palette combobox (Cmd/Ctrl+K). */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
var COLLAPSE_KEY='okb-shell-sidebar-collapsed',PANE_WIDTH_KEY='okb-shell-pane-width',MIN_PANE=260,MAX_PANE=640;
var SETTINGS_LIST=[
 ['overview','Overview'],
 ['brains','Brain folders'],
 ['ai','AI providers'],
 ['sync','Git sync'],
 ['search','Search and cache'],
 ['maintenance','Maintenance'],
 ['exports','Exports'],
 ['connections','Connections'],
 ['privacy','Privacy and usage'],
 ['advanced','Advanced operations'],
];
var SHORTCUTS=[
 ['Save note','Cmd/Ctrl+Enter'],
 ['Send question or task','Enter'],
 ['New line','Shift+Enter'],
 ['Queue while working','Alt+Enter'],
 ['Stop','Esc'],
 ['New session','Cmd+N (Mac app) / palette'],
 ['Command palette','Cmd/Ctrl+K'],
 ['Toggle Changes','Cmd/Ctrl+Shift+D'],
 ['Toggle Commands','Ctrl+`'],
 ['Focus file filter','Cmd/Ctrl+P'],
 ['Find notes or sessions','/'],
 ['Shortcuts','Cmd/Ctrl+/'],
 ['Close the right pane','Esc (when it has focus)'],
];
var ROUTE_ENTRIES=[
 {id:'route-home',label:'Home',meta:'Knowledge',href:'#home',keywords:'start overview'},
 {id:'route-ask',label:'Ask',meta:'Knowledge',href:'#ask',keywords:'chat question ai'},
 {id:'route-ask-plan',label:'Ask with ChatGPT',meta:'Knowledge',href:'#ask-plan',keywords:'plan chatgpt'},
 {id:'route-browse',label:'Library',meta:'Knowledge',href:'#browse',keywords:'browse notes list'},
 {id:'route-add',label:'Add',meta:'Knowledge',href:'#add',keywords:'capture upload clip rss'},
 {id:'route-sources',label:'Sources',meta:'Knowledge',href:'#sources',keywords:'import chatgpt claude notion drive slack linear'},
 {id:'route-review',label:'Review',meta:'Knowledge',href:'#review',keywords:'queue spaced repetition'},
 {id:'route-inbox',label:'Inbox',meta:'Knowledge',href:'#inbox',keywords:'clips file reading'},
 {id:'route-search',label:'Search',meta:'Knowledge',href:'#search',keywords:'find query keyword semantic'},
 {id:'route-graph',label:'Graph',meta:'Knowledge',href:'#graph',keywords:'network links visual'},
 {id:'route-map',label:'Focused map',meta:'Knowledge',href:'#map',keywords:'relations links'},
 {id:'route-claims',label:'Claims',meta:'Knowledge',href:'#claims',keywords:'predictions bets'},
 {id:'route-stats',label:'Activity',meta:'Knowledge',href:'#stats',keywords:'stats health paths'},
 {id:'route-accounts',label:'Accounts',meta:'Knowledge',href:'#accounts',keywords:'chatgpt plan sign in'},
 {id:'route-work',label:'Work',meta:'Work',href:'#coding',keywords:'coding projects agent'},
 {id:'route-quick',label:'Quick sessions',meta:'Work',href:'#coding/standalone',keywords:'standalone sessions'},
 {id:'route-setup',label:'Setup',meta:'Setup',href:'#setup',keywords:'onboarding wizard configure'},
].concat(SETTINGS_LIST.map((entry=>{return{id:'route-settings-'+entry[0],label:'Settings -> '+entry[1],meta:'Settings',href:'#settings/'+entry[0],keywords:'settings preferences '+entry[0]+' '+entry[1].toLowerCase(),};})));
var lastWorkspace='knowledge',currentRoute='home',currentPaneId=null,paneReturnFocus=null,paletteReturnFocus=null,moreReturnFocus=null;
var drawerReturnFocus=null,runStopHandler=null,workHooks=null,knowledgeHooks=null,paneOnClose=null,paneRouteBound=false,paneRouteKey='';
var currentRouteKey='',brainMenuReturnFocus=null,offlineRetryHandler=null,knowledgeMoreHtml='';
var SESSION_STATUS_LABELS={working:'Working','needs-approval':'Needs approval','ready-for-review':'Ready for review',interrupted:'Interrupted',done:'Done',};
var paletteState={open:false,options:[],activeIndex:0,notes:[],sessions:[],offline:false,loadedAt:0,brain:'',};
function icon(name,cls){return window.okbIcons?window.okbIcons.svg(name,cls):'';}
function esc(text){return window.okbRender?window.okbRender.esc(text):String(text==null?'':text);}
function isNarrow(){return window.innerWidth<800;}
function isMedium(){return window.innerWidth>=800&&window.innerWidth<1200;}
function routeBindingKey(name,arg){var serialized=arg instanceof URLSearchParams?arg.toString():String(arg==null?'':arg),brain=typeof window.BRAIN==='string'?window.BRAIN:'';return name+'|'+serialized+'|'+brain;}
function focusableIn(container){
 if(!container)return[];
 return Array.from(container.querySelectorAll(
 'a[href]:not([hidden]), button:not(:disabled):not([hidden]), input:not(:disabled):not([hidden]), select:not(:disabled):not([hidden]), textarea:not(:disabled):not([hidden]), [tabindex]:not([tabindex="-1"]):not([hidden])'
 )).filter((el=>{return el.offsetParent!==null&&!el.closest('[hidden]');}));
}
function wireMenuKeys(menu,onClose){
 if(!menu||menu.dataset.keysWired)return;
 menu.dataset.keysWired='1';
 menu.addEventListener('keydown',(event=>{
 var items=Array.from(menu.querySelectorAll('a[href], button:not(:disabled)')).filter((el=>{return!el.hidden&&el.offsetParent!==null;}));
 if(!items.length)return;
 var idx=items.indexOf(document.activeElement);
 if(event.key==='ArrowDown'){event.preventDefault();items[(idx+1)%items.length].focus();}else if(event.key==='ArrowUp'){event.preventDefault();items[(idx-1+items.length)%items.length].focus();}else if(event.key==='Home'){event.preventDefault();items[0].focus();}else if(event.key==='End'){event.preventDefault();items[items.length-1].focus();}else if(event.key==='Tab')onClose(true);
 }));
}
function currentReadonly(){return Boolean(typeof window.STATUS!=='undefined'&&window.STATUS&&window.STATUS.readonly);}
function getEl(id){return document.getElementById(id);}
function updateBackdrop(){
 var backdrop=getEl('shell-backdrop');
 if(!backdrop)return;
 var show=paletteState.open||document.body.classList.contains('drawer-open')||
 (isMedium()&&document.body.classList.contains('pane-open'));
 backdrop.hidden=!show;
}
function setSidebarCollapsed(collapsed){
 document.body.classList.toggle('sidebar-collapsed',collapsed);
 try{localStorage.setItem(COLLAPSE_KEY,collapsed?'1':'0');}catch(_){}
 var expandBtn=getEl('shell-expand-sidebar');
 if(expandBtn)expandBtn.setAttribute('aria-expanded',String(!collapsed));
 syncSettingsNavVisibility();
}
function setDrawerOpen(open){
 if(open&&isNarrow())closePane(true);
 var wasOpen=document.body.classList.contains('drawer-open');
 document.body.classList.toggle('drawer-open',open);
 var toggle=getEl('shell-drawer-toggle');
 if(toggle)toggle.setAttribute('aria-expanded',String(open));
 updateBackdrop();
 if(open&&!wasOpen){
 drawerReturnFocus=document.activeElement instanceof HTMLElement&&document.activeElement!==document.body?document.activeElement:toggle;
 var firstLink=focusableIn(getEl('nav'))[0];
 if(firstLink)firstLink.focus();
 }else if(!open&&wasOpen&&drawerReturnFocus&&drawerReturnFocus.isConnected){drawerReturnFocus.focus();drawerReturnFocus=null;}
}
function syncSettingsNavVisibility(){
 var sidebarNav=getEl('shell-settings-nav');
 if(!sidebarNav)return;
 var showInSidebar=currentRoute==='settings'&&!isNarrow()&&!document.body.classList.contains('sidebar-collapsed');
 if(showInSidebar)sidebarNav.setAttribute('aria-label','Settings sections');
 else sidebarNav.setAttribute('aria-label','Settings navigation');
}
function closeBrainMenu(restoreFocus){
 var menu=getEl('shell-brain-menu'),trigger=getEl('shell-brain-btn');
 if(!menu||menu.hidden)return;
 menu.hidden=true;
 if(trigger)trigger.setAttribute('aria-expanded','false');
 if(restoreFocus&&brainMenuReturnFocus&&brainMenuReturnFocus.isConnected)brainMenuReturnFocus.focus();
 brainMenuReturnFocus=null;
}
function syncBrainMenu(){
 // Read-only brains retain source history via Sources, without capture actions.
 for(const action of document.querySelectorAll('#shell-knowledge-nav [data-nav="edit"],#shell-knowledge-nav [data-nav="add"]'))action.hidden=currentReadonly();
 var menu=getEl('shell-brain-menu'),select=getEl('brain');
 if(!menu||!select)return;
 menu.replaceChildren();
 var currentBrain=typeof window.BRAIN==='string'?window.BRAIN:'';
 var activeName=(window.STATUS&&(window.STATUS.brain||(window.basename?window.basename(window.STATUS.bundle):'')))||'Personal brain';
 var options=Array.from(select.options||[]);
 if(options.length<=1){menu.appendChild(_el('div',{className:'shell-palette-group-title',textContent:activeName+(window.STATUS&&window.STATUS.readonly?' (read-only)':'')}));}else{
 options.forEach((opt=>{
  var btn=_el('button',{type:'button',_a:[['role','menuitemradio']]}),selected=opt.value===currentBrain;
  btn.setAttribute('aria-checked',String(selected));
  if(opt.disabled)btn.disabled=true;
  var label=opt.value?opt.textContent:activeName,span=_el('span',{textContent:label});
  btn.appendChild(span);
  if(selected)btn.appendChild(_el('span',{className:'shell-popover-hint',innerHTML:icon('check')}));
  btn.addEventListener('click',(()=>{closeBrainMenu(true);if(opt.value===currentBrain)return;select.value=opt.value;select.dispatchEvent(new Event('change'));}));
  menu.appendChild(btn);
 }));
 }
 var hr=document.createElement('hr');
 var manage=_el('a',{href:'#settings/brains',textContent:'Manage brain folders',onclick:()=>{closeBrainMenu(false);},_a:[['role','menuitem']]});
 menu.append(hr,manage);
}
function openBrainMenu(){
 var menu=getEl('shell-brain-menu'),trigger=getEl('shell-brain-btn');
 if(!menu||!trigger)return;
 if(!menu.hidden){closeBrainMenu(true);return;}
 closeMore(false);
 syncBrainMenu();
 brainMenuReturnFocus=trigger;
 menu.hidden=false;
 trigger.setAttribute('aria-expanded','true');
 var rect=trigger.getBoundingClientRect(),menuW=Math.min(260,window.innerWidth-16),left=Math.max(8,Math.min(rect.left,window.innerWidth-menuW-8));
 menu.style.left=left+'px';
 menu.style.top=Math.min(window.innerHeight-120,rect.bottom+4)+'px';
 menu.style.maxHeight=Math.max(108,window.innerHeight-rect.bottom-12)+'px';
 menu.style.bottom='auto';
 var first=menu.querySelector('button:not(:disabled), a');
 if(first)first.focus();
}
function setOffline(isOffline,onRetry){var bar=getEl('shell-offline');if(!bar)return;offlineRetryHandler=typeof onRetry==='function'?onRetry:null;bar.hidden=!isOffline;}
function browseFolders(host,opts){
 var o=opts||{},alive=o.alive||(()=>host.isConnected),opened='';
 async function load(dirPath){
 const restore=host.contains(document.activeElement);
 host.innerHTML='<p class="muted">Loading folders…</p>';
 try{
  var q=dirPath?'?path='+encodeURIComponent(dirPath):'';
  var res=await fetch('/api/setup/folders'+q,{headers:{'x-okb-token':window.OKB_TOKEN||''},cache:'no-store'}),payload=await res.json();
  if(!res.ok)throw new Error(payload.error||'Could not open that folder.');
  if(!alive()||!host.isConnected)return;
  var listing=payload.result;
  opened=listing.path;
  if(o.onListing)o.onListing(listing);
  host.replaceChildren();
  var box=_el('div',{className:o.boxClass||'setup-browser'}),bar=_el('div',{className:o.barClass||'setup-browser-bar'});
  bar.appendChild(_el('span',{className:o.pathClass||'setup-browser-path',textContent:listing.displayPath}));
  var controls=_el('div',{className:'row'});
  if(listing.parent){controls.appendChild(_el('button',{type:'button',className:o.btnClass||'small',textContent:'Up',onclick:()=>{void load(listing.parent);}}));}
  controls.appendChild(_el('button',{type:'button',className:o.btnClass||'small',textContent:o.selectLabel||'Select this folder',onclick:()=>{if(o.onSelect)o.onSelect(listing.path,listing.displayPath);}}));
  bar.appendChild(controls);
  box.appendChild(bar);
  var list=_el('div',{className:o.listClass||'setup-folder-list'});
  if(!(listing.folders||[]).length)list.appendChild(_el('p',{className:'muted',textContent:'No subfolders here.'}));else{
  listing.folders.forEach((folder=>{
  var row=_el('button',{type:'button',className:o.rowClass||'setup-folder-row'}),selPath=o.getSelected?o.getSelected():'';
  row.setAttribute('aria-pressed',String(selPath===folder.path));
  var badge=folder.isGit?'Git repository':(o.showBrainTag!==false&&folder.isBrain?'Brain folder':'');
  row.innerHTML='<span class="setup-folder-main">'+icon(o.rowIcon||'chevron-right')+'<span>'+esc(folder.name)+'</span></span>'+
  (badge?'<span class="setup-folder-tag">'+badge+'</span>':'');
  row.addEventListener('click',(()=>{
  if(o.onSelect)o.onSelect(folder.path,folder.displayPath);
  list.querySelectorAll('.'+(o.rowClass||'setup-folder-row')).forEach((item=>{item.setAttribute('aria-pressed',String(item===row));}));
  if(o.drillOnNonGit&&!folder.isGit)void load(folder.path);
  }));
  row.addEventListener('keydown',event=>{
   if(event.key!=='ArrowRight')return;
   event.preventDefault();
   void load(folder.path);
  });
  row.addEventListener('dblclick',(()=>{void load(folder.path);}));
  list.appendChild(row);
  }));
  }
  box.appendChild(list);
  host.appendChild(box);
  if(restore)controls.querySelector('button')?.focus();
 }catch(err){
  if(!alive()||!host.isConnected)return;
  host.innerHTML='<p class="setup-feedback err">'+esc(err.message||'Could not open that folder.')+'</p>';
  // A folder that cannot be listed must leave a way back to the last one that could.
  if(!dirPath)return;
  var back=_el('button',{type:'button',className:o.btnClass||'small',textContent:'Back',onclick:()=>{void load(opened);}});
  host.appendChild(back);
  if(restore)back.focus();
 }
 }
 void load(o.startPath||'');
}
function closeMore(restoreFocus){
 var menu=getEl('more-menu'),trigger=getEl('shell-more-btn');
 if(!menu||menu.hidden)return;
 menu.hidden=true;
 if(trigger)trigger.setAttribute('aria-expanded','false');
 if(restoreFocus&&moreReturnFocus&&moreReturnFocus.isConnected)moreReturnFocus.focus();
 moreReturnFocus=null;
}
function openMore(){
 var menu=getEl('more-menu'),trigger=getEl('shell-more-btn');
 if(!menu||!trigger)return;
 if(!menu.hidden){closeMore(true);return;}
 if(isNarrow())setDrawerOpen(true);
 if(!knowledgeMoreHtml)knowledgeMoreHtml=menu.innerHTML;
 if(document.body.dataset.workspace==='work'&&workHooks&&typeof workHooks.moreSections==='function'){
 menu.innerHTML='';
 var sections=workHooks.moreSections()||[];
 sections.forEach((sec=>{
  menu.appendChild(_el('div',{className:'shell-palette-group-title',textContent:sec.title}));
  (sec.items||[]).forEach((item=>{menu.appendChild(_el('button',{type:'button',disabled:Boolean(item.disabled),textContent:item.label,onclick:()=>{closeMore(true);item.run();},_a:[['role','menuitem']]}));}));
 }));
 var hr=document.createElement('hr'),palBtn=_el('button',{type:'button',_a:[['role','menuitem']]});
 palBtn.dataset.shellAction='palette';
 palBtn.innerHTML='<span>Command palette</span><span class="shell-popover-hint">Cmd/Ctrl+K</span>';
 var scBtn=_el('button',{type:'button',_a:[['role','menuitem']]});
 scBtn.dataset.shellAction='shortcuts';
 scBtn.innerHTML='<span>Keyboard shortcuts</span><span class="shell-popover-hint">Cmd/Ctrl+/</span>';
 menu.append(hr,palBtn,scBtn);
 }else if(knowledgeMoreHtml)menu.innerHTML=knowledgeMoreHtml;
 moreReturnFocus=trigger;
 menu.hidden=false;
 trigger.setAttribute('aria-expanded','true');
 var rect=trigger.getBoundingClientRect(),menuW=Math.min(240,window.innerWidth-16),left=Math.max(8,Math.min(rect.left,window.innerWidth-menuW-8));
 var bottomSpace=window.innerHeight-rect.top+6;
 menu.style.left=left+'px';
 menu.style.bottom=Math.max(8,bottomSpace)+'px';
 menu.style.maxHeight=Math.max(100,rect.top-16)+'px';
 menu.style.top='auto';
 var first=menu.querySelector('a, button:not(:disabled)');
 if(first)first.focus();
}
function applyPaneWidth(width){
 var clamped=Math.max(MIN_PANE,Math.min(MAX_PANE,Math.round(width)));
 document.documentElement.style.setProperty('--pane-width',clamped+'px');
 try{localStorage.setItem(PANE_WIDTH_KEY,String(clamped));}catch(_){}
}
function closePane(restoreFocus){
 var pane=getEl('right-pane');
 if(!pane||pane.hidden)return;
 var hadFocus=pane.contains(document.activeElement);
 pane.hidden=true;
 currentPaneId=null;
 var customHeader=document.getElementById('shell-pane-custom-head');
 if(customHeader)customHeader.remove();
 var titleEl=getEl('shell-pane-title');
 if(titleEl)titleEl.hidden=false;
 var onClose=paneOnClose;
 paneOnClose=null;
 paneRouteBound=false;
 paneRouteKey='';
 document.body.classList.remove('pane-open');
 if(typeof onClose==='function')onClose();
 var barBtn=getEl('shell-pane-toggle');
 if(barBtn)barBtn.setAttribute('aria-expanded','false');
 updateBackdrop();
 if((restoreFocus||hadFocus)&&paneReturnFocus&&paneReturnFocus.isConnected)paneReturnFocus.focus();
 paneReturnFocus=null;
}
function openPane(spec){
 if(currentRoute==='setup')return;
 var pane=getEl('right-pane'),titleEl=getEl('shell-pane-title'),bodyEl=getEl('shell-pane-body');
 if(!pane||!titleEl||!bodyEl)return;
 // On phones the drawer and inspector each own the entire keyboard focus cycle.
 if(pane.hidden||spec.focus!==false){
  closeMore(true);
  closeBrainMenu(true);
  if(isNarrow())setDrawerOpen(false);
 }
 if(pane.hidden)paneReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
 currentPaneId=spec.id||'pane';
 paneOnClose=typeof spec.onClose==='function'?spec.onClose:null;
 paneRouteBound=Boolean(spec.routeBound);
 paneRouteKey=currentRouteKey||routeBindingKey(currentRoute,'');
 var prevCustom=document.getElementById('shell-pane-custom-head');
 if(prevCustom)prevCustom.remove();
 if(spec.headerEl){titleEl.hidden=true;spec.headerEl.id='shell-pane-custom-head';titleEl.parentNode.insertBefore(spec.headerEl,titleEl.nextSibling);}else{titleEl.hidden=false;titleEl.textContent=spec.title||'Details';}
 bodyEl.replaceChildren();
 if(typeof spec.render==='function')spec.render(bodyEl);
 pane.hidden=false;
 document.body.classList.add('pane-open');
 var barBtn=getEl('shell-pane-toggle');
 if(barBtn)barBtn.setAttribute('aria-expanded','true');
 updateBackdrop();
 if(spec.focus!==false){var closeBtn=isNarrow()?getEl('shell-pane-back'):getEl('shell-pane-close');if(closeBtn)closeBtn.focus();}
}
function renderShortcutsBody(container){var list=_el('dl',{className:'shortcuts-list'});SHORTCUTS.forEach((pair=>{var dt=_el('dt',{textContent:pair[0]}),dd=_el('dd',{textContent:pair[1]});list.append(dt,dd);}));container.appendChild(list);}
function toggleShortcuts(){if(currentPaneId==='shortcuts'&&!getEl('right-pane').hidden){closePane(true);return;}openPane({id:'shortcuts',title:'Keyboard shortcuts',render:renderShortcutsBody,});}
function closePalette(restoreFocus){
 var panel=getEl('shell-palette');
 if(!panel||panel.hidden)return;
 panel.hidden=true;
 paletteState.open=false;
 setPaletteModal(false);
 var input=getEl('shell-palette-input');
 if(input)input.setAttribute('aria-expanded','false');
 updateBackdrop();
 if(restoreFocus&&paletteReturnFocus&&paletteReturnFocus.isConnected)paletteReturnFocus.focus();
 paletteReturnFocus=null;
}
function paletteActions(){
 var ro=currentReadonly(),actions=[];
 if(!ro){
 actions.push({
  id:'act-new-session',
  label:'New session',
  meta:'Work · Cmd+N',
  keywords:'new coding session agent task',
  run:()=>{if(document.body.dataset.workspace==='work'&&workHooks&&workHooks.newSession)workHooks.newSession();else location.hash='#coding?new=1';},
 });
 actions.push({id:'act-new-note',label:'New note',meta:'Knowledge',keywords:'new concept create write note',run:()=>{location.hash='#edit';},});
 actions.push({
  id:'act-new-project',
  label:'New project',
  meta:'Work',
  keywords:'add project repository github folder',
  run:()=>{if(document.body.dataset.workspace==='work'&&workHooks&&workHooks.openNewProject)workHooks.openNewProject();else location.hash='#coding?new-project=1';},
 });
 }
 actions.push({
 id:'act-switch-workspace',
 label:document.body.dataset.workspace==='work'?'Switch to Knowledge':'Switch to Work',
 meta:'Workspace',
 keywords:'switch workspace knowledge work coding notes',
 run:()=>{location.hash=document.body.dataset.workspace==='work'?'#home':'#coding';},
 });
 if(currentRoute!=='setup')actions.push({id:'act-shortcuts',label:'Keyboard shortcuts',meta:'Cmd/Ctrl+/',keywords:'shortcuts keys help hotkeys',run:()=>{toggleShortcuts();},});
 actions.push({
 id:'act-theme',
 label:window.Okb&&window.Okb.theme.get()==='dark'?'Switch to light theme':'Switch to dark theme',
 meta:'Appearance',
 keywords:'theme dark light color',
 run:()=>{if(window.Okb)window.Okb.theme.toggle().then(updateThemeButton);},
 });
 actions.push({id:'act-setup',label:'Run setup',meta:'Setup',keywords:'setup onboarding configure brain ai github',run:()=>{location.hash='#setup';},});
 return actions;
}
function loadPaletteData(){
 var now=Date.now(),activeBrain=typeof window.BRAIN==='string'?window.BRAIN:'';
 if(paletteState.brain===activeBrain&&now-paletteState.loadedAt<10000)return;
 if(paletteState.brain!==activeBrain)paletteState.notes=[];
 paletteState.brain=activeBrain;
 paletteState.loadedAt=now;
 paletteState.offline=false;
 var token=window.OKB_TOKEN;
 if(!token)return;
 var hdrs=typeof window.headers==='function'?window.headers():{'x-okb-token':token};
 var notesReq=fetch('/api/op/list_concepts',{method:'POST',headers:Object.assign({'content-type':'application/json'},hdrs),body:JSON.stringify({limit:200,detail:true}),}).then((res=>{if(!res.ok)throw new Error('notes');return res.json();})).then((data=>{
 var list=Array.isArray(data&&data.result)?data.result:[];
 if(paletteState.brain!==activeBrain)return;
 paletteState.notes=list.map((entry=>{
  var note=typeof entry==='string'?{id:entry}:entry;
  if(!note||!note.id)return null;
  var updated=note.updated?String(note.updated).slice(0,10):'';
  return{
  id:'note-'+encodeURIComponent(note.id),
  label:note.title||note.id,
  meta:[note.type||'note',updated].filter(Boolean).join(' · '),
  tags:note.tags||[],
  keywords:[note.id,note.title||'',(note.tags||[]).join(' ')].join(' ').toLowerCase(),
  href:'#concept/'+encodeURIComponent(note.id),
  };
 })).filter(Boolean);
 }));
 var ownerHdrs={'x-okb-token':token};
 var sessionsReq=fetch('/api/coding/projects',{headers:ownerHdrs,cache:'no-store',}).then((res=>{if(!res.ok)return[];return res.json().then((data=>{return Array.isArray(data&&data.result)?data.result:[];}));})).then((projects=>{
 var scoped=projects.filter((project=>{return project&&typeof project.workspace==='string'&&project.workspace;})).slice(0,12);
 var agentCalls=scoped.map((project=>{
  return fetch('/api/coding/agent/sessions?workspace='+encodeURIComponent(project.workspace),{headers:ownerHdrs,cache:'no-store',}).then((res=>{
  if(!res.ok)return[];
  return res.json().then((data=>{
  var rows=data&&data.result&&Array.isArray(data.result.sessions)?data.result.sessions:[];
  return rows.filter((s=>{return s&&!s.archived;})).map((session=>{
  var statusLabel=SESSION_STATUS_LABELS[session.status]||session.status||'';
  return{
  created:session.created||'',
  id:'session-'+encodeURIComponent(project.id+':'+(session.session||'')),
  label:session.title||session.session||'Session',
  meta:[project.title||'Work',statusLabel].filter(Boolean).join(' · '),
  keywords:[session.session,session.title,session.branch,session.request||'',project.title,project.id,statusLabel].join(' ').toLowerCase(),
  href:'#coding/'+encodeURIComponent(project.id)+(session.session?'?agent='+encodeURIComponent(session.session):''),
  };
  }));
  }));
  })).catch((()=>[]));
 }));
 var standaloneCall=fetch('/api/coding/standalone',{headers:ownerHdrs,cache:'no-store',}).then((res=>{
  if(!res.ok)return[];
  return res.json().then((data=>{
  var rows=data&&data.result&&Array.isArray(data.result.sessions)?data.result.sessions:[];
  return rows.slice(0,10).map((session=>{
  return{
  created:session.updated||session.created||'',
  id:'standalone-'+encodeURIComponent(session.session||session.id||''),
  label:session.title||session.session||'Quick session',
  meta:'Quick sessions',
  keywords:[session.session,session.title,session.workspace,'quick standalone'].join(' ').toLowerCase(),
  href:'#coding/standalone',
  };
  }));
  }));
 })).catch((()=>[]));
 return Promise.all(agentCalls.concat([standaloneCall])).then((groups=>{var merged=[];groups.forEach((group=>{merged=merged.concat(group);}));merged.sort(((a,b)=>String(b.created).localeCompare(String(a.created))));paletteState.sessions=merged.slice(0,30);}));
 })).catch((()=>undefined));
 Promise.allSettled([notesReq,sessionsReq]).then((results=>{if(results[0].status==='rejected')paletteState.offline=true;if(paletteState.open)renderPaletteOptions();}));
}
function matchesQuery(item,query){if(!query)return true;var hay=(item.label+' '+(item.meta||'')+' '+(item.keywords||'')).toLowerCase();return query.split(/\s+/).every((part=>{return!part||hay.indexOf(part)!==-1;}));}
function renderPaletteOptions(){
 var listEl=getEl('shell-palette-list'),input=getEl('shell-palette-input'),foot=getEl('shell-palette-status');
 if(!listEl||!input)return;
 var query=input.value.trim().toLowerCase(),workMoreEntries=workHooks&&typeof workHooks.paletteItems==='function'?workHooks.paletteItems():[];
 var allGoTo=ROUTE_ENTRIES.concat(workMoreEntries);
 if(currentReadonly())allGoTo=allGoTo.filter(item=>item.id!=='route-add');
 var tagItems=[];
 if(query.startsWith('#')){
  const tags=new Set(paletteState.notes.flatMap(note=>note.tags));
  for(const tag of tags){
   if(tag.toLowerCase().includes(query.slice(1)))tagItems.push({label:'#'+tag,meta:'Library',href:browseHref('',tag)});
   if(tagItems.length===12)break;
  }
 }
 var groups=[
 {title:'Tags',items:tagItems},
 {title:'Actions',items:paletteActions().filter((item=>matchesQuery(item,query)))},
 {title:'Go to',items:allGoTo.filter((item=>matchesQuery(item,query))).slice(0,query?20:8)},
 {title:'Sessions',items:paletteState.sessions.filter((item=>matchesQuery(item,query))).slice(0,query?12:5)},
 {title:'Notes',items:paletteState.notes.filter((item=>matchesQuery(item,query))).slice(0,query?15:6)},
 ].filter((group=>{return group.items.length>0;}));
 paletteState.options=[];
 listEl.replaceChildren();
 if(!groups.length){
 var empty=_el('div',{className:'shell-palette-empty',textContent:'No matches'});
 listEl.appendChild(empty);
 input.removeAttribute('aria-activedescendant');
 if(foot)foot.textContent=paletteState.offline?'Local items only':'0 matches';
 return;
 }
 groups.forEach((group=>{
 var section=_el('div',{_a:[['role','group']]}),title=_el('div',{className:'shell-palette-group-title',textContent:group.title});
 section.appendChild(title);
 group.items.forEach((item=>{
  var idx=paletteState.options.length;
  paletteState.options.push(item);
  var opt=_el('div',{id:'pal-opt-'+idx,className:'shell-palette-option',_a:[['role','option'],['aria-selected','false']]});
  var main=_el('span',{className:'shell-palette-option-main',textContent:item.label});
  var meta=_el('span',{className:'shell-palette-option-meta',textContent:item.meta||''});
  main.prepend(window.okbIcons.el({Tags:'tag',Actions:'terminal','Go to':'arrow-right',Notes:'note',Sessions:'branch'}[group.title]));
  opt.append(main,meta);
  opt.addEventListener('mousemove',(()=>{if(idx!==paletteState.activeIndex)setPaletteActive(idx);}));
  opt.addEventListener('mousedown',(event=>{event.preventDefault();activatePaletteItem(idx);}));
  section.appendChild(opt);
 }));
 listEl.appendChild(section);
 }));
 paletteState.activeIndex=Math.min(paletteState.activeIndex,paletteState.options.length-1);
 if(paletteState.activeIndex<0)paletteState.activeIndex=0;
 setPaletteActive(paletteState.activeIndex);
 if(foot)foot.textContent=paletteState.offline?'Local items only':paletteState.options.length+' items';
}
function setPaletteActive(index){
 var input=getEl('shell-palette-input'),listEl=getEl('shell-palette-list');
 if(!listEl||!paletteState.options.length)return;
 var count=paletteState.options.length;
 paletteState.activeIndex=((index%count)+count)%count;
 listEl.querySelectorAll('.shell-palette-option').forEach(((el,idx)=>{var active=idx===paletteState.activeIndex;el.setAttribute('aria-selected',String(active));if(active){if(input)input.setAttribute('aria-activedescendant',el.id);el.scrollIntoView({block:'nearest'});}}));
}
function activatePaletteItem(index){var item=paletteState.options[index];if(!item)return;closePalette(true);if(typeof item.run==='function')item.run();else if(item.href)location.hash=item.href;}
function setPaletteModal(open){
 for(const node of document.querySelectorAll('#nav,#main-wrap,#right-pane,.skip-link'))node.inert=open;
 document.body.classList.toggle('palette-open',open);
}
function openPalette(initialQuery){
 var panel=getEl('shell-palette'),input=getEl('shell-palette-input');
 if(!panel||!input)return;
 closeMore(true);
 closeBrainMenu(true);
 if(isNarrow()&&document.body.classList.contains('drawer-open'))setDrawerOpen(false);
 paletteReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
 paletteState.open=true;
 paletteState.activeIndex=0;
 panel.hidden=false;
 setPaletteModal(true);
 input.setAttribute('aria-expanded','true');
 input.value=typeof initialQuery==='string'?initialQuery:'';
 updateBackdrop();
 loadPaletteData();
 renderPaletteOptions();
 input.focus();
}
function updateThemeButton(){
 var btn=getEl('theme');
 if(!btn||!window.Okb)return;
 var isDark=window.Okb.theme.get()==='dark';
 btn.innerHTML=icon(isDark?'sun':'moon')+'<span>'+(isDark?'Light':'Dark')+'</span>';
 btn.setAttribute('aria-label',isDark?'Switch to light theme':'Switch to dark theme');
}
function syncRoute(name,arg,viewTitle){
 currentRoute=name;
 var nextRouteKey=routeBindingKey(name,arg);
 currentRouteKey=nextRouteKey;
 var isSetup=name==='setup',isWork=name==='coding',isSettings=name==='settings';
 if(!isSetup&&!isSettings)lastWorkspace=isWork?'work':'knowledge';
 document.body.dataset.route=name;
 document.body.dataset.workspace=isWork?'work':'knowledge';
 document.body.classList.toggle('setup-active',isSetup);
 closeMore(false);
 closeBrainMenu(false);
 if(isSetup||(paneRouteBound&&paneRouteKey&&paneRouteKey!==nextRouteKey))closePane(false);
 if(isNarrow()&&document.body.classList.contains('drawer-open'))setDrawerOpen(false);
 document.querySelectorAll('.workspace-switch [data-workspace]').forEach((link=>{
 var active=!isSettings&&((isWork&&link.dataset.workspace==='work')||(!isWork&&link.dataset.workspace==='knowledge'));
 if(active)link.setAttribute('aria-current','true');
 else link.removeAttribute('aria-current');
 }));
 var knowledgeNav=getEl('shell-knowledge-nav'),knowledgeRecent=getEl('shell-knowledge-recent'),workNav=getEl('shell-work-nav');
 var settingsNav=getEl('shell-settings-nav'),brainRow=getEl('shell-brain-row'),switchRow=getEl('shell-switch-row');
 var showKnowledge=!isWork&&!isSettings&&!isSetup;
 if(knowledgeNav)knowledgeNav.hidden=!showKnowledge;
 if(knowledgeRecent)knowledgeRecent.hidden=!showKnowledge||knowledgeRecent.dataset.empty==='true';
 if(workNav)workNav.hidden=!isWork;
 if(settingsNav)settingsNav.hidden=!isSettings;
 if(brainRow)brainRow.hidden=isWork||isSettings;
 if(switchRow)switchRow.hidden=isSettings;
 var backLink=getEl('shell-settings-back');
 if(backLink){var backWork=lastWorkspace==='work';backLink.href=backWork?'#coding':'#home';backLink.innerHTML=icon('arrow-left')+'<span>Back to '+(backWork?'Work':'Knowledge')+'</span>';}
 var activeSection=isSettings?(arg==='usability'?'privacy':arg||'overview'):'';
 if(settingsNav){
 settingsNav.querySelectorAll('a[data-section]').forEach((link=>{var active=link.dataset.section===activeSection;link.classList.toggle('active',active);if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}));
 }
 syncSettingsNavVisibility();
 document.querySelectorAll('#shell-knowledge-nav a, #shell-work-nav a, #more-menu a, #shell-settings-link').forEach((a=>{
 var target=a.getAttribute('data-nav')||(a.getAttribute('href')||'').slice(1);
 var active=target===name&&target!=='coding'||
  (name==='editor'&&target==='edit')||
  (name==='ask-plan'&&target==='ask')||
  (name==='sources'&&target==='add')||
  ((name==='concept'||name==='map')&&target==='browse')||
  (name==='inbox-file'&&target==='inbox');
 a.classList.toggle('active',active);
 if(active)a.setAttribute('aria-current','page');
 else a.removeAttribute('aria-current');
 }));
 var barTitle=getEl('shell-bar-title');
 if(barTitle)barTitle.textContent=isSettings?SETTINGS_LIST.find(([id])=>id===activeSection)?.[1]||'Overview':viewTitle||'okbrain';
 const crumb=getEl('shell-crumb');
 crumb.hidden=isWork;
 crumb.textContent=isSettings?'Settings':'Knowledge';
 const paneBtn=getEl('shell-pane-toggle');
 const paneLabel=isWork?'Changes':name==='concept'?'Links and provenance':name==='ask'||name==='ask-plan'?'Citations':'Keyboard shortcuts';
 paneBtn.title=paneLabel;
 paneBtn.setAttribute('aria-label',paneLabel==='Keyboard shortcuts'?paneLabel:'Toggle '+paneLabel);
 paneBtn.innerHTML=icon(paneLabel==='Keyboard shortcuts'?'keyboard':'panel-right');
 var viewEl=getEl('view');
 if(viewEl&&!isSetup){viewEl.classList.remove('route-entering');if(!(window.Okb&&window.Okb.reduced&&window.Okb.reduced())){void viewEl.offsetWidth;viewEl.classList.add('route-entering');}}
}
function initResizer(){
 var handle=getEl('shell-pane-resizer');
 if(!handle)return;
 try{
 var savedWidth=Number(localStorage.getItem(PANE_WIDTH_KEY));
 if(Number.isFinite(savedWidth)&&savedWidth>=MIN_PANE&&savedWidth<=MAX_PANE)document.documentElement.style.setProperty('--pane-width',savedWidth+'px');
 }catch(_){}
 handle.addEventListener('pointerdown',(event=>{
 if(isNarrow()||isMedium())return;
 event.preventDefault();
 handle.setPointerCapture(event.pointerId);
 function onMove(ev){applyPaneWidth(window.innerWidth-ev.clientX);}
 function onUp(ev){handle.releasePointerCapture(ev.pointerId);handle.removeEventListener('pointermove',onMove);handle.removeEventListener('pointerup',onUp);handle.removeEventListener('pointercancel',onUp);}
 handle.addEventListener('pointermove',onMove);
 handle.addEventListener('pointerup',onUp);
 handle.addEventListener('pointercancel',onUp);
 }));
 handle.addEventListener('keydown',(event=>{
 var current=parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pane-width'),10)||360;
 if(event.key==='ArrowLeft'){event.preventDefault();applyPaneWidth(current+24);}
 else if(event.key==='ArrowRight'){event.preventDefault();applyPaneWidth(current-24);}
 }));
}
function hydrateIcons(){
 getEl('shell-logo').innerHTML=window.okbIcons.logo();
 getEl('shell-keys').textContent=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘ K':'Ctrl K';
 const settingsIcons={overview:'list',brains:'folder',ai:'ask',sync:'branch',search:'search',maintenance:'settings',exports:'add',connections:'link',privacy:'lock',advanced:'terminal'};
 document.querySelectorAll('[data-okb-icon]').forEach((node=>{var name=node.getAttribute('data-okb-icon');if(name)node.innerHTML=icon(name);}));
 var settingsListHost=getEl('shell-settings-links');
 if(settingsListHost&&!settingsListHost.children.length){settingsListHost.innerHTML=SETTINGS_LIST.map((entry=>{return'<a href="#settings/'+entry[0]+'" data-section="'+entry[0]+'">'+icon(settingsIcons[entry[0]])+esc(entry[1])+'</a>';})).join('');}
 updateThemeButton();
}
function init(){
 hydrateIcons();
 initResizer();
 try{if(localStorage.getItem(COLLAPSE_KEY)==='1')setSidebarCollapsed(true);}catch(_){}
 var collapseBtn=getEl('shell-collapse-sidebar');
 if(collapseBtn)collapseBtn.addEventListener('click',(()=>{if(isNarrow())setDrawerOpen(false);else{setSidebarCollapsed(true);var exp=getEl('shell-expand-sidebar');if(exp)exp.focus();}}));
 var expandBtn=getEl('shell-expand-sidebar');
 if(expandBtn)expandBtn.addEventListener('click',(()=>{setSidebarCollapsed(false);var col=getEl('shell-collapse-sidebar');if(col)col.focus();}));
 var navEl=getEl('nav');
 if(navEl)navEl.addEventListener('click',(event=>{if(isNarrow()&&document.body.classList.contains('drawer-open')&&event.target.closest('a[href]'))setDrawerOpen(false);}));
  var drawerToggle=getEl('shell-drawer-toggle');
 if(drawerToggle)drawerToggle.addEventListener('click',(()=>{setDrawerOpen(!document.body.classList.contains('drawer-open'));}));
 var brainBtn=getEl('shell-brain-btn');
 if(brainBtn)brainBtn.addEventListener('click',(event=>{event.stopPropagation();openBrainMenu();}));
 var offlineRetry=getEl('shell-offline-retry');
 if(offlineRetry)offlineRetry.addEventListener('click',(()=>{if(typeof offlineRetryHandler==='function')offlineRetryHandler();else if(typeof window.refreshStatus==='function')window.refreshStatus().then((()=>{if(typeof window.route==='function')window.route();}));}));
 window.addEventListener('online',(()=>{var bar=getEl('shell-offline');if(bar&&!bar.hidden&&typeof window.refreshStatus==='function')window.refreshStatus(true);}));
 var moreBtn=getEl('shell-more-btn');
 if(moreBtn)moreBtn.addEventListener('click',(event=>{event.stopPropagation();closeBrainMenu(false);openMore();}));
 var moreMenu=getEl('more-menu');
 if(moreMenu){
 wireMenuKeys(moreMenu,closeMore);
 moreMenu.addEventListener('click',(event=>{
  var btn=event.target.closest('button[data-shell-action]');
  if(btn){var act=btn.dataset.shellAction;closeMore(true);if(act==='palette')openPalette();else if(act==='shortcuts')toggleShortcuts();}else if(event.target.closest('a'))closeMore(false);
 }));
 }
 var brainMenu=getEl('shell-brain-menu');
 if(brainMenu)wireMenuKeys(brainMenu,closeBrainMenu);
 var paletteBtn=getEl('shell-palette-btn');
 if(paletteBtn)paletteBtn.addEventListener('click',(()=>{openPalette();}));
 var paneToggle=getEl('shell-pane-toggle');
 if(paneToggle)paneToggle.addEventListener('click',(()=>{
 if(document.body.dataset.workspace==='work'&&workHooks&&workHooks.togglePane)workHooks.togglePane('changes');
 else if(document.body.dataset.workspace==='knowledge'&&knowledgeHooks&&typeof knowledgeHooks.togglePane==='function'&&knowledgeHooks.togglePane())return;
 else toggleShortcuts();
 }));
 var paneClose=getEl('shell-pane-close');
 if(paneClose)paneClose.addEventListener('click',(()=>{closePane(true);}));
 var paneBack=getEl('shell-pane-back');
 if(paneBack)paneBack.addEventListener('click',(()=>{closePane(true);}));
 var backdrop=getEl('shell-backdrop');
 if(backdrop)backdrop.addEventListener('click',(()=>{if(paletteState.open)closePalette(true);else if(document.body.classList.contains('drawer-open'))setDrawerOpen(false);else if(isMedium()&&document.body.classList.contains('pane-open'))closePane(true);}));
 var paletteInput=getEl('shell-palette-input'),paletteClose=getEl('shell-palette-close');
 paletteClose.addEventListener('click',()=>closePalette(true));
 if(paletteInput){
 paletteInput.addEventListener('input',(()=>{paletteState.activeIndex=0;renderPaletteOptions();}));
 paletteInput.addEventListener('keydown',(event=>{
  if(event.isComposing)return;
  if(event.key==='ArrowDown'){event.preventDefault();setPaletteActive(paletteState.activeIndex+1);}
  else if(event.key==='ArrowUp'){event.preventDefault();setPaletteActive(paletteState.activeIndex-1);}
  else if(event.key==='Home'){event.preventDefault();setPaletteActive(0);}
  else if(event.key==='End'){event.preventDefault();setPaletteActive(paletteState.options.length-1);}
  else if(event.key==='Enter'){event.preventDefault();activatePaletteItem(paletteState.activeIndex);}
  else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closePalette(true);}
 }));
 }
 document.addEventListener('click',(event=>{
 var menu=getEl('more-menu'),trigger=getEl('shell-more-btn');
 if(menu&&!menu.hidden&&!menu.contains(event.target)&&event.target!==trigger&&!trigger.contains(event.target))closeMore(false);
 var brainMenu=getEl('shell-brain-menu'),brainTrigger=getEl('shell-brain-btn');
 if(brainMenu&&!brainMenu.hidden&&!brainMenu.contains(event.target)&&event.target!==brainTrigger&&!brainTrigger.contains(event.target))closeBrainMenu(false);
 }));
 window.addEventListener('resize',(()=>{
 if(!isNarrow()&&document.body.classList.contains('drawer-open')){document.body.classList.remove('drawer-open');var toggle=getEl('shell-drawer-toggle');if(toggle)toggle.setAttribute('aria-expanded','false');}
 syncSettingsNavVisibility();
 updateBackdrop();
 }));
 document.addEventListener('keydown',(event=>{
 var mod=event.metaKey||event.ctrlKey,key=event.key,active=document.activeElement,tag=(active&&active.tagName)||'';
 if(document.querySelector('dialog[open]')||event.isComposing||event.defaultPrevented)return;
 if(paletteState.open&&key==='Tab'){
  event.preventDefault();
  (active===paletteInput?paletteClose:paletteInput).focus();
  return;
 }
 var inField=/INPUT|TEXTAREA|SELECT/.test(tag)||Boolean(active&&active.isContentEditable);
 if(key==='Tab'&&!mod&&!event.altKey){
  var trapRoot=null;
  if(isNarrow()&&document.body.classList.contains('drawer-open'))trapRoot=getEl('nav');
  else if((isNarrow()||isMedium())&&getEl('right-pane')&&!getEl('right-pane').hidden)trapRoot=getEl('right-pane');
  if(trapRoot){
  var focusables=focusableIn(trapRoot);
  if(focusables.length){
  var first=focusables[0],last=focusables[focusables.length-1];
  if(event.shiftKey&&(active===first||!trapRoot.contains(active))){event.preventDefault();last.focus();return;}
  if(!event.shiftKey&&(active===last||!trapRoot.contains(active))){event.preventDefault();first.focus();return;}
  }
  }
 }
 if(mod&&!event.altKey&&!event.shiftKey&&key.toLowerCase()==='k'){event.preventDefault();if(paletteState.open)closePalette(true);else openPalette();return;}
 if(mod&&!event.altKey&&!event.shiftKey&&key==='/'&&currentRoute!=='setup'){event.preventDefault();if(paletteState.open)closePalette(true);toggleShortcuts();return;}
 if(key==='Escape'){
  if(paletteState.open){event.preventDefault();closePalette(true);return;}
  var brainMenu=getEl('shell-brain-menu');
  if(brainMenu&&!brainMenu.hidden){event.preventDefault();closeBrainMenu(true);return;}
  var menu=getEl('more-menu');
  if(menu&&!menu.hidden){event.preventDefault();closeMore(true);return;}
  if(document.body.classList.contains('drawer-open')){event.preventDefault();setDrawerOpen(false);return;}
  var pane=getEl('right-pane');
  if(pane&&!pane.hidden&&(pane.contains(active)||isNarrow()||isMedium())){event.preventDefault();closePane(true);return;}
  if(typeof runStopHandler==='function'&&runStopHandler()){event.preventDefault();return;}
  return;
 }
 if(mod&&event.shiftKey&&!event.altKey&&key.toLowerCase()==='d'&&document.body.dataset.workspace==='work'&&workHooks&&workHooks.togglePane){event.preventDefault();workHooks.togglePane('changes');return;}
 if(event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&key==='`'&&document.body.dataset.workspace==='work'&&workHooks&&workHooks.togglePane){event.preventDefault();workHooks.togglePane('commands');return;}
 if(mod&&!event.altKey&&!event.shiftKey&&key.toLowerCase()==='p'&&document.body.dataset.workspace==='work'&&!document.querySelector('dialog[open]')&&workHooks&&workHooks.openFileFilter){event.preventDefault();workHooks.openFileFilter();return;}
 if(key==='/'&&!mod&&!event.altKey&&!inField&&!paletteState.open&&!document.querySelector('dialog[open]')){
  if(document.body.dataset.workspace==='work'){
  var wf=getEl('work-session-filter');
  if(wf){
  event.preventDefault();
  if(isNarrow()&&!document.body.classList.contains('drawer-open'))setDrawerOpen(true);
  else if(document.body.classList.contains('sidebar-collapsed'))setSidebarCollapsed(false);
  wf.focus();
  wf.select();
  }
  return;
  }
  if(!document.body.classList.contains('setup-active')){
  event.preventDefault();
  if(knowledgeHooks&&typeof knowledgeHooks.focusSearch==='function')knowledgeHooks.focusSearch();else{var sq=getEl('b-q')||getEl('sq');if(sq){sq.focus();sq.select();}else location.hash='#browse';}
  }
 }
 }));
}
window.okbShell={
 init,
 syncRoute,
 updateThemeButton,
 setRunStopHandler:fn=>{runStopHandler=fn;},
 setWorkHooks:hooks=>{workHooks=hooks;},
 setKnowledgeHooks:hooks=>{knowledgeHooks=hooks;},
 syncBrainMenu,
 setOffline,
 browseFolders,
 pane:{open:openPane,close:()=>{closePane(true);},isOpen:id=>{var pane=getEl('right-pane');if(!pane||pane.hidden)return false;return id?currentPaneId===id:true;},toggleShortcuts,},
 palette:{open:openPalette,close:()=>{closePalette(true);},isOpen:()=>paletteState.open,},
 more:{open:openMore,close:()=>{closeMore(true);},isOpen:()=>{var m=getEl('more-menu');return Boolean(m&&!m.hidden);},},
 drawer:{open:()=>{setDrawerOpen(true);},close:()=>{setDrawerOpen(false);},isOpen:()=>document.body.classList.contains('drawer-open'),},
 sidebar:{collapse:()=>{setSidebarCollapsed(true);},expand:()=>{setSidebarCollapsed(false);},isCollapsed:()=>document.body.classList.contains('sidebar-collapsed'),},
};
}))();
