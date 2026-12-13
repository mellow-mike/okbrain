/* Phase 4 Knowledge interface: sidebar Recent conversations, shared Ask/Note
   composer, Home (filled & empty), Library (List/Graph/Focused map switch +
   filters), Note reader with Links & provenance right pane, Ask with Citations
   right pane, and unified Add + Sources screen. */
/* global BRAIN, STATUS, R, esc, api, get, headers, basename, view, stale,
   conceptHref, editHref, graphHref, mapHref, conceptLink, browseHref, tagLabel,
   tagLinks, dateOf, badges, typeChip, setTypes, errorBox, chips,
   buildLocalIndex, refreshStatus, mountBrainStarter, mountMarkdownSource,
   loadSuggestions, acceptSuggestion, readAnswerEvents, citationLinks,
   showBookmarklet, mountRssSettings, uploadConversations, sourceFilesPanel,
   setupSourceFiles, showSourceHistory, inboxFileLink */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
function _id(id){return document.getElementById(id);}
var CONV_API='/api/ask/conversations',ID_RE=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u,recentCache={brain:null,rows:[],loaded:false};
var aiCache={brain:null,state:null,loadedAt:0},planModelsCache={account:null,models:null},pendingAskHandoff=null,pendingLibraryFocus=false;
var activePaneToggle=null,activeAskAbort=null;
function abortActiveAsk(){if(!activeAskAbort)return;var ctrl=activeAskAbort;activeAskAbort=null;ctrl.abort();}
function icon(name,cls){return window.okbIcons?window.okbIcons.svg(name,cls):'';}
function threadId(){var m=/^#ask(?:-plan)?\/([a-f0-9-]+)$/u.exec(location.hash);return m?m[1]:null;}
function threadHref(mode,id){return'#'+(mode==='ask-plan'?'ask-plan':'ask')+'/'+(id||'new');}
function relativeTime(iso){
 if(!iso)return'';
 var ts=Date.parse(iso);
 if(!Number.isFinite(ts))return String(iso).slice(0,10);
 var diff=Math.max(0,Date.now()-ts),mins=Math.floor(diff/60000);
 if(mins<2)return'just now';
 if(mins<60)return mins+' m ago';
 var hrs=Math.floor(mins/60);
 if(hrs<24)return hrs+' h ago';
 var days=Math.floor(hrs/24);
 if(days===1)return'yesterday';
 if(days<7)return new Date(ts).toLocaleDateString(undefined,{weekday:'short'});
 return new Date(ts).toLocaleDateString(undefined,{month:'short',day:'numeric'});
}
function isNetworkError(err){return err instanceof TypeError||(err&&/failed to fetch|networkerror|load failed/i.test(String(err.message||'')));}
function conversationApi(input){
 if(typeof input==='string')return get(CONV_API+'?id='+encodeURIComponent(input)).then((r=>r.result));
 if(!input)return get(CONV_API).then((r=>r.result));
 return fetch(CONV_API,{method:'POST',headers:headers({'content-type':'application/json'}),body:JSON.stringify(input),}).then((async res=>{var payload=await res.json();if(!res.ok)throw new Error(payload.error||res.statusText);return payload.result;}));
}
async function getAiStatus(force){
 var brain=typeof BRAIN==='string'?BRAIN:'',now=Date.now();
 if(!force&&aiCache.brain===brain&&aiCache.state&&now-aiCache.loadedAt<15000)return aiCache.state;
 try{
 var res=await get('/api/setup',false);
 var ai=(res&&res.result&&res.result.ai)||{ready:false,source:'none',provider:null,model:null,planConnected:false,planAccount:null};
 aiCache={brain,state:ai,loadedAt:Date.now()};
 return ai;
 }catch(_){return aiCache.state||{ready:false,source:'none',provider:null,model:null,planConnected:false,planAccount:null};}
}
function invalidateAiStatus(){aiCache.loadedAt=0;}
async function loadPlanModels(account){
 if(!account)return[];
 if(planModelsCache.account===account&&Array.isArray(planModelsCache.models))return planModelsCache.models;
 try{
 var res=await fetch('/api/plan/models',{method:'POST',headers:headers({'content-type':'application/json'}),body:JSON.stringify({account}),});
 var data=await res.json();
 if(!res.ok||!Array.isArray(data.result))return[];
 planModelsCache={account,models:data.result};
 return data.result;
 }catch(_){return[];}
}
function modelSummaryLabel(ai,mode,planModel){
 if(mode==='ask-plan'){if(planModel)return'ChatGPT · '+planModel;return ai&&ai.planConnected?'ChatGPT plan':'ChatGPT plan';}
 if(!ai||!ai.ready)return'No AI key';
 if(ai.source==='plan')return'ChatGPT plan';
 var parts=[];
 if(ai.provider)parts.push(ai.provider);
 if(ai.model)parts.push(ai.model);
 return parts.length?parts.join(' · '):'AI ready';
}
function confirmDialog(title,message,confirmLabel){
 return new Promise((resolve=>{
 var dlg=_el('dialog',{className:'k-dialog',innerHTML:'<div class="k-dialog-body">'+
  '<h3 id="k-dlg-title">'+esc(title)+'</h3>'+
  '<p class="muted">'+esc(message)+'</p>'+
  '<div class="k-dialog-actions">'+
  '<button type="button" data-dlg-cancel>Cancel</button>'+
  '<button type="button" class="danger" data-dlg-confirm>'+esc(confirmLabel||'Delete')+'</button>'+
  '</div>'+
  '</div>',_a:[['aria-labelledby','k-dlg-title']]});
 var returnTo=document.activeElement instanceof HTMLElement?document.activeElement:null;
 document.body.appendChild(dlg);
 var settled=false;
 function finish(val){
  if(settled)return;
  settled=true;
  if(dlg.open)dlg.close();
  dlg.remove();
  if(returnTo&&returnTo.isConnected)returnTo.focus();
  resolve(val);
 }
 dlg.querySelector('[data-dlg-cancel]').addEventListener('click',(()=>{finish(false);}));
 dlg.querySelector('[data-dlg-confirm]').addEventListener('click',(()=>{finish(true);}));
 dlg.addEventListener('cancel',(e=>{e.preventDefault();finish(false);}));
 dlg.addEventListener('click',(e=>{if(e.target===dlg)finish(false);}));
 dlg.showModal();
 dlg.querySelector('[data-dlg-cancel]').focus();
 }));
}
function readonlyNoticeHtml(){return'<div class="k-banner" role="status"><span>This brain is read-only.</span>'+'<a class="link-button small" href="#settings/brains">Open another brain</a></div>';}
var recentFilterWired=false;
function drawRecentSidebar(){
 var section=_id('shell-knowledge-recent'),listEl=_id('shell-recent-list'),filterWrap=_id('shell-recent-filter-wrap'),filterInput=_id('shell-recent-filter');
 if(!section||!listEl)return;
 if(filterInput&&!recentFilterWired){recentFilterWired=true;filterInput.addEventListener('input',drawRecentSidebar);}
 var rows=recentCache.rows||[],hasRows=rows.length>0;
 section.dataset.empty=hasRows?'false':'true';
 var route=document.body.dataset.route||'home',isKnowledge=document.body.dataset.workspace!=='work'&&route!=='settings'&&route!=='setup';
 section.hidden=!isKnowledge||!hasRows;
 if(filterWrap)filterWrap.hidden=rows.length<4;
 if(!hasRows){listEl.replaceChildren();return;}
 var query=filterInput?filterInput.value.trim().toLowerCase():'',activeId=threadId(),mode=location.hash.startsWith('#ask-plan')?'ask-plan':'ask';
 var visible=rows.filter((row=>{return!query||String(row.title||'').toLowerCase().includes(query);}));
 listEl.replaceChildren();
 if(!visible.length){var empty=_el('div',{className:'shell-recent-empty',textContent:'No matching conversations.'});listEl.appendChild(empty);return;}
 visible.slice(0,20).forEach((row=>{
 var a=_el('a',{className:'shell-recent-item',href:threadHref(mode,row.id),textContent:row.title||'Untitled',title:(row.title||'Untitled')+' · '+relativeTime(row.updated)});
 if(row.id===activeId)a.setAttribute('aria-current','page');
 listEl.appendChild(a);
 }));
}
async function refreshRecentSidebar(force){
 var brain=typeof BRAIN==='string'?BRAIN:'';
 if(!force&&recentCache.loaded&&recentCache.brain===brain){drawRecentSidebar();return;}
 var targetBrain=brain;
 try{var rows=await conversationApi();if(targetBrain!==(typeof BRAIN==='string'?BRAIN:''))return;recentCache={brain:targetBrain,rows:Array.isArray(rows)?rows:[],loaded:true};}catch(_){if(targetBrain!==(typeof BRAIN==='string'?BRAIN:''))return;if(!recentCache.loaded||recentCache.brain!==targetBrain)recentCache={brain:targetBrain,rows:[],loaded:false};}
 drawRecentSidebar();
}
function focusLibrarySearch(){
 var bq=_id('b-q');
 if(bq&&bq.offsetParent!==null){bq.focus();bq.select();return;}
 var sq=_id('sq');
 if(sq&&sq.offsetParent!==null){sq.focus();sq.select();return;}
 pendingLibraryFocus=true;
 location.hash='#browse';
}
function setPaneToggle(fn){activePaneToggle=typeof fn==='function'?fn:null;}
function syncSidebar(routeName){
 activePaneToggle=null;
 if(routeName==='settings'||routeName==='accounts'||routeName==='setup')invalidateAiStatus();
 if(window.okbShell&&window.okbShell.setKnowledgeHooks){window.okbShell.setKnowledgeHooks({focusSearch:focusLibrarySearch,togglePane:()=>{if(typeof activePaneToggle==='function'){activePaneToggle();return true;}return false;},});}
 if(routeName!=='coding'&&routeName!=='setup'&&routeName!=='settings')void refreshRecentSidebar(false);else{drawRecentSidebar();}
}
function librarySwitchHtml(active){
 return'<nav class="k-view-switch" aria-label="Library views">'+
 '<a href="#browse"'+(active==='browse'?' aria-current="page"':'')+'>'+icon('list')+'List</a>'+
 '<a href="#graph"'+(active==='graph'?' aria-current="page"':'')+'>'+icon('graph')+'Graph</a>'+
 '<a href="#map"'+(active==='map'?' aria-current="page"':'')+'>'+icon('filter')+'Focused map</a>'+
 '</nav>';
}
function mountComposer(host,opts){
 var options=opts||{},readonly=Boolean(STATUS&&STATUS.readonly),mode=options.initialMode||'ask';
 if(readonly&&mode==='note')mode='ask';
 var askMode=options.planMode?'ask-plan':'ask',selectedPlanModel=options.planModel||'',selectedProfile=options.profile||'';
 var includePrivate=Boolean(options.includePrivate),ai=options.ai||(aiCache.brain===BRAIN?aiCache.state:null),saving=false,streaming=false,inputRev=0,popoverCleanup=null;
 var form=_el('form',{className:'k-composer'});
 form.dataset.mode=mode;
 form.innerHTML=
 '<div class="k-composer-banner" hidden></div>'+
 '<div class="k-composer-history" hidden></div>'+
 '<textarea class="k-composer-input" name="text" rows="2" maxlength="8000" required></textarea>'+
 '<div class="k-composer-bar">'+
  '<div class="k-mode-switch" role="group" aria-label="Composer mode">'+
  '<button type="button" data-k-mode="note">'+icon('edit')+'Note</button>'+
  '<button type="button" data-k-mode="ask">'+icon('ask')+'Ask</button>'+
  '</div>'+
  '<span class="k-note-hint">'+icon('inbox')+'Saves to Inbox</span>'+
  '<div class="k-composer-meta">'+
  '<div class="k-menu-anchor">'+
  '<button type="button" class="k-meta-btn" data-k-model-btn aria-haspopup="menu" aria-expanded="false"></button>'+
  '<div class="k-popover" role="menu" aria-label="AI model" data-k-model-menu hidden></div>'+
  '</div>'+
  '<div class="k-menu-anchor">'+
  '<button type="button" class="k-meta-btn" data-k-opts-btn aria-haspopup="true" aria-expanded="false">Options</button>'+
  '<div class="k-popover k-opts-popover" data-k-opts-menu hidden>'+
  '<label class="field"><span>Retrieval profile</span>'+
  '<select data-k-profile aria-label="Retrieval profile">'+
  '<option value="">Configured default</option>'+
  '<option value="lean">lean</option>'+
  '<option value="balanced">balanced</option>'+
  '<option value="max">max</option>'+
  '</select>'+
  '</label>'+
  '<label class="k-check-row"><input type="checkbox" data-k-private> <span>Include private notes</span></label>'+
  '</div>'+
  '</div>'+
  '</div>'+
  '<div class="k-composer-actions">'+
  '<button type="button" class="k-stop-btn" data-k-stop hidden>'+icon('stop')+'<span>Stop</span></button>'+
  '<button type="submit" class="primary k-send-btn" data-k-submit></button>'+
  '</div>'+
 '</div>'+
 '<div class="k-composer-status" role="status" aria-live="polite"></div>';
 host.replaceChildren(form);
 var bannerEl=form.querySelector('.k-composer-banner'),historySlot=form.querySelector('.k-composer-history'),input=form.querySelector('.k-composer-input');
 input.addEventListener('input',()=>{inputRev++;});
 var askBtn=form.querySelector('[data-k-mode="ask"]'),noteBtn=form.querySelector('[data-k-mode="note"]'),metaRow=form.querySelector('.k-composer-meta');
 var modelBtn=form.querySelector('[data-k-model-btn]'),modelMenu=form.querySelector('[data-k-model-menu]'),optsBtn=form.querySelector('[data-k-opts-btn]');
 var optsMenu=form.querySelector('[data-k-opts-menu]'),profileSel=form.querySelector('[data-k-profile]'),privateChk=form.querySelector('[data-k-private]');
 var stopBtn=form.querySelector('[data-k-stop]'),submitBtn=form.querySelector('[data-k-submit]'),statusEl=form.querySelector('.k-composer-status');
 profileSel.value=selectedProfile;
 privateChk.checked=includePrivate;
 function closePopovers(){modelMenu.hidden=true;modelBtn.setAttribute('aria-expanded','false');optsMenu.hidden=true;optsBtn.setAttribute('aria-expanded','false');}
 function place(menu,button){
  if(menu.hidden)return;
  const rect=button.getBoundingClientRect();
  const roomBelow=innerHeight-rect.bottom;
  const above=rect.top>roomBelow;
  menu.style.maxHeight=Math.max(80,(above?rect.top:roomBelow)-18)+'px';
  menu.style.top=above?'auto':'calc(100% + 4px)';
  menu.style.bottom=above?'calc(100% + 4px)':'auto';
  menu.style.left=Math.max(8-rect.left,Math.min(0,innerWidth-rect.left-menu.offsetWidth-8))+'px';
 }
 form.addEventListener('keydown',ev=>{
  if(ev.key!=='Escape'||(modelMenu.hidden&&optsMenu.hidden))return;
  ev.preventDefault();
  (modelMenu.hidden?optsBtn:modelBtn).focus();
  closePopovers();
 });
 function onDocClick(ev){if(!form.isConnected){document.removeEventListener('click',onDocClick);return;}if(!modelMenu.contains(ev.target)&&!optsMenu.contains(ev.target))closePopovers();}
 document.addEventListener('click',onDocClick);
 function paintBanner(){
 bannerEl.hidden=true;
 bannerEl.replaceChildren();
 if(mode==='note'&&readonly){bannerEl.hidden=false;bannerEl.innerHTML='<span>This brain is read-only.</span><a class="link-button small" href="#settings/brains">Open another brain</a>';return;}
 if(mode==='ask'&&ai&&!ai.ready&&askMode!=='ask-plan'){
  bannerEl.hidden=false;
  bannerEl.innerHTML='<span>Add an AI key, or search your notes.</span>'+
  '<span class="k-banner-links"><a class="link-button small" href="#settings/ai">Add key</a>'+
  '<a class="link-button small" href="#browse">Search notes</a></span>';
 }
 }
 function paintMode(){
 form.dataset.mode=mode;
 askBtn.setAttribute('aria-pressed',String(mode==='ask'));
 noteBtn.setAttribute('aria-pressed',String(mode==='note'));
 noteBtn.disabled=readonly;
 if(readonly)noteBtn.title='This brain is read-only.';
 else noteBtn.removeAttribute('title');
 metaRow.hidden=mode!=='ask';
 if(mode==='note'){
  input.placeholder=options.notePlaceholder||'Write a note';
  input.setAttribute('aria-label','Write a note');
  submitBtn.innerHTML='<span>Save note</span><kbd>'+(/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl')+' ↵</kbd>';
  submitBtn.setAttribute('aria-label','Save note');
  submitBtn.classList.remove('k-send-icon');
  submitBtn.disabled=saving||readonly;
 }else{
  input.placeholder=options.askPlaceholder||'Ask your brain, or write a note';
  input.setAttribute('aria-label',options.askPlaceholder||'Ask your brain');
  submitBtn.innerHTML=icon('arrow-up');
  submitBtn.setAttribute('aria-label',askMode==='ask-plan'?'Preview sources':'Ask');
  submitBtn.classList.add('k-send-icon');
  submitBtn.disabled=streaming||saving;
 }
 var label=modelSummaryLabel(ai,askMode,selectedPlanModel);
 modelBtn.innerHTML='<span class="k-meta-label">'+esc(label)+'</span>'+icon('chevron-down');
 modelBtn.setAttribute('aria-label','Model: '+label);
 optsBtn.hidden=askMode==='ask-plan'&&options.hideProfileOnPlan;
 paintBanner();
 }
 async function populateModelMenu(){
 modelMenu.innerHTML='<div class="k-popover-note">Loading models…</div>';
 ai=await getAiStatus(false);
 if(!form.isConnected)return;
 modelMenu.replaceChildren();
 var defaultItem=_el('button',{type:'button',_a:[['role','menuitemradio']]}),defaultActive=askMode==='ask';
 defaultItem.setAttribute('aria-checked',String(defaultActive));
 var apiLabel=ai&&ai.source!=='none'&&ai.source!=='plan'
  ?[ai.provider,ai.model].filter(Boolean).join(' · ')
  :'API or local model';
 defaultItem.innerHTML='<span>'+esc(apiLabel)+'</span>'+(defaultActive?icon('check'):'');
 defaultItem.addEventListener('click',(()=>{
  closePopovers();
  if(askMode==='ask-plan'&&typeof options.onSwitchRoute==='function'){options.onSwitchRoute('#ask',input.value);return;}
  askMode='ask';
  selectedPlanModel='';
  paintMode();
 }));
 modelMenu.appendChild(defaultItem);
 if(ai&&ai.planConnected){
  var planList=Array.isArray(options.planModels)&&options.planModels.length
  ?options.planModels
  :await loadPlanModels(ai.planAccount);
  if(!form.isConnected)return;
  modelMenu.appendChild(_el('div',{className:'k-popover-group',textContent:'ChatGPT plan'}));
  var entries=planList.length?planList:[{slug:'',name:'ChatGPT plan'}];
  entries.forEach((m=>{
  var btn=_el('button',{type:'button',_a:[['role','menuitemradio']]}),active=askMode==='ask-plan'&&(!selectedPlanModel||selectedPlanModel===m.slug);
  btn.setAttribute('aria-checked',String(active));
  btn.innerHTML='<span>'+esc(m.name||m.slug||'ChatGPT plan')+'</span>'+(active?icon('check'):'');
  btn.addEventListener('click',(()=>{
  closePopovers();
  askMode='ask-plan';
  selectedPlanModel=m.slug||'';
  if(typeof options.onPlanModelChange==='function')options.onPlanModelChange(selectedPlanModel);else if(!options.planMode&&typeof options.onSwitchRoute==='function'){options.onSwitchRoute('#ask-plan/new',input.value,selectedPlanModel);return;}
  paintMode();
  }));
  modelMenu.appendChild(btn);
  }));
 }
 var hr=document.createElement('hr'),aiLink=_el('a',{href:'#settings/ai',textContent:'AI provider settings',_a:[['role','menuitem']]});
 var accLink=_el('a',{href:'#accounts',textContent:'ChatGPT account',_a:[['role','menuitem']]});
 modelMenu.append(hr,aiLink,accLink);
 }
 askBtn.addEventListener('click',(()=>{
 if(mode==='ask')return;
 mode='ask';
 statusEl.replaceChildren();
 paintMode();
 input.focus();
 }));
 noteBtn.addEventListener('click',(()=>{
 if(readonly||mode==='note')return;
 mode='note';
 closePopovers();
 statusEl.replaceChildren();
 paintMode();
 input.focus();
 }));
 modelBtn.addEventListener('click',(ev=>{ev.stopPropagation();var opening=modelMenu.hidden;closePopovers();if(opening){modelMenu.hidden=false;modelBtn.setAttribute('aria-expanded','true');place(modelMenu,modelBtn);void populateModelMenu().then(()=>place(modelMenu,modelBtn));}}));
 optsBtn.addEventListener('click',(ev=>{ev.stopPropagation();var opening=optsMenu.hidden;closePopovers();if(opening){optsMenu.hidden=false;optsBtn.setAttribute('aria-expanded','true');place(optsMenu,optsBtn);}}));
 profileSel.addEventListener('change',(()=>{selectedProfile=profileSel.value;}));
 privateChk.addEventListener('change',(()=>{includePrivate=privateChk.checked;}));
 stopBtn.addEventListener('click',(()=>{if(typeof options.onStop==='function')options.onStop();}));
 input.addEventListener('keydown',(ev=>{
 if(ev.isComposing)return;
 if(ev.key==='Enter'){if((ev.metaKey||ev.ctrlKey)||(mode==='ask'&&!ev.shiftKey&&!ev.altKey)){ev.preventDefault();form.requestSubmit();}}
 }));
 form.addEventListener('submit',(async ev=>{
 ev.preventDefault();
 var text=input.value.trim();
 if(!text||saving||streaming)return;
 closePopovers();
 if(mode==='note'){
  if(readonly)return;
  saving=true;
  submitBtn.disabled=true;
  statusEl.textContent='Saving note…';
  try{
  const savedRevision=inputRev;
  var saved=await api('capture',{text});
  if(!form.isConnected)return;
  if(savedRevision===inputRev)input.value='';
  await refreshStatus(true);
  if(!form.isConnected)return;
  statusEl.innerHTML='<span>Note saved.</span> '+
  conceptLink(saved.id,'Open saved note')+' · <a href="#inbox">Open inbox</a>';
  if(typeof options.onNoteSaved==='function')options.onNoteSaved(saved);else{var openLink=statusEl.querySelector('a');if(openLink&&openLink.isConnected)openLink.focus();}
  }catch(err){
  if(!form.isConnected)return;
  statusEl.innerHTML='<span class="error">Couldn\'t save. '+esc(err.message||'The brain folder is not writable.')+'</span> '+
  '<a class="link-button small" href="#settings/brains">Open folder</a>';
  }finally{saving=false;if(form.isConnected)paintMode();}
  return;
 }
 var payload={question:text,profile:selectedProfile||undefined,includePrivate,planMode:askMode==='ask-plan',planModel:selectedPlanModel||undefined,};
 if(typeof options.onAskSubmit==='function')options.onAskSubmit(payload);else{pendingAskHandoff=payload;location.hash=payload.planMode?'#ask-plan/new':'#ask/new';}
 }));
 paintMode();
 if(!ai){void getAiStatus(false).then((resolved=>{ai=resolved;if(form.isConnected)paintMode();}));}
 return{
 form,
 input,
 historySlot,
 statusEl,
 setStreaming:active=>{streaming=Boolean(active);stopBtn.hidden=!streaming;submitBtn.hidden=streaming;submitBtn.disabled=streaming||saving;},
 setPlanModels:(models,chosen)=>{options.planModels=models;if(chosen)selectedPlanModel=chosen;paintMode();},
 setPlanModel:slug=>{selectedPlanModel=slug||'';paintMode();},
 setMode:nextMode=>{if(readonly&&nextMode==='note')return;mode=nextMode;paintMode();},
 getValues:()=>{return{text:input.value,profile:selectedProfile||undefined,includePrivate,planModel:selectedPlanModel||undefined,};},
 getRevision:()=>inputRev,
 clearIfUnchanged:rev=>{if(inputRev===rev)input.value='';},
 clear:()=>{input.value='';},
 destroy:()=>{if(popoverCleanup)popoverCleanup();document.removeEventListener('click',onDocClick);},
 };
}
// A folded contour drawing for the notebook header. Decorative, never data.
function contours(){
 const curves=Array.from({length:19},(_,i)=>{
  const a=i*2,b=18-i;
  return '<path d="M'+a+' '+(61+i)+' C63 '+(62+i)+' 65 '+(20+a)+' 116 '+(39+i)+
   ' S178 '+(11+3*i)+' 217 '+(11+3*i)+' S262 '+(53+i)+' '+(328-b*2)+' '+(55+i)+'"/>';
 });
 return '<svg class="k-contours" viewBox="0 0 330 90" aria-hidden="true" fill="none">'+
  '<circle cx="145" cy="27" r="11" fill="var(--accent)"/>'+
  '<g stroke="currentColor" stroke-width=".8">'+curves.join('')+'</g>'+
  '<path stroke="var(--accent)" d="M22 31h9m-4.5-4.5v9M272 12h9m-4.5-4.5v9"/></svg>';
}
async function renderHome(_arg,seq){
 const brain=BRAIN,readonly=Boolean(STATUS?.readonly);
 const current=()=>!stale(seq)&&brain===BRAIN;
 const name=STATUS?.brain||basename(STATUS?.bundle)||'Personal brain';
 const date=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
 view.innerHTML='<div class="k-page k-home">'+
  '<header class="k-page-head"><div><div class="k-date">'+esc(date)+'</div><h2>'+esc(name)+'</h2></div>'+contours()+'</header>'+
  (readonly?readonlyNoticeHtml():'')+
  (STATUS?.cacheError?'<div class="k-banner" role="alert"><span>'+esc(STATUS.cacheError)+'</span><a class="link-button small" href="#settings/search">Search and cache</a></div>':'')+
  '<div id="h-composer"></div><div id="h-body"><p class="muted" role="status">Loading notes…</p></div></div>';
 const body=_id('h-body');
 let revision=0;
 const composer=mountComposer(_id('h-composer'),{
  initialMode:readonly?'ask':'note',notePlaceholder:'Write a quick note…',
  askPlaceholder:'Ask a question about your notes…',
  onNoteSaved(){
   if(!current())return;
   if(!composer.input.value)composer.statusEl.querySelector('a')?.focus();
   void refresh();
  }
 });
 function empty(){
  body.innerHTML='<section class="k-start"><h3>'+(readonly?'No notes in this folder':'Start your library')+'</h3>'+
   (!readonly?'<a href="#sources">'+icon('add')+'<span>Import notes<small>Markdown, bookmarks, ChatGPT, Claude or Notion</small></span>'+icon('arrow-right')+'</a>':'')+
   '<a href="#settings/brains">'+icon('folder')+'<span>Open another brain<small>Use an existing folder of notes</small></span>'+icon('arrow-right')+'</a>'+
   (!readonly?'<details class="k-starter-disclosure"><summary>'+icon('library')+'Start with a template'+icon('chevron-down')+'</summary><div id="h-starter"></div></details>':'')+
   '</section>';
  const details=body.querySelector('details');
  details?.addEventListener('toggle',()=>{
   const host=details.querySelector('#h-starter');
   if(details.open&&!host.hasChildNodes())void mountBrainStarter(host,seq);
  });
 }
 function recentRow(row,index){
  const title=row.title||row.id;
  const glyph=row.private?'lock':row.source?'link':row.type==='project'?'folder':'note';
  return '<li data-rank="'+(index+1)+'"><a class="k-recent-row" href="'+conceptHref(row.id)+'">'+icon(glyph)+
   '<span class="k-recent-title">'+esc(title)+
   (row.private?'<span class="sr-only"> (private)</span>':'')+
   (row.description&&row.description!==title?'<small>'+esc(row.description)+'</small>':'')+'</span>'+
   '<span class="k-recent-meta" title="'+esc(row.updated)+'">'+esc(relativeTime(row.updated))+'</span></a></li>';
 }
 function topTags(rows){
  const totals=new Map();
  for(const row of rows){
   for(const tag of new Set(row.tags))totals.set(tag,(totals.get(tag)||0)+1);
  }
  if(!totals.size)return '';
  const tags=[...totals].sort(([a,x],[b,y])=>y-x||a.localeCompare(b)).slice(0,6);
  return '<section class="k-top-tags"><h3>Frequent tags</h3>'+tags.map(([tag,n])=>
   '<a href="'+esc(browseHref('',tag))+'"><span>'+esc(tagLabel(tag))+'</span><small>'+n+'</small></a>'
  ).join('')+'</section>';
 }
 async function queue(el,kind,title,rows){
  function show(href,description){
   el.innerHTML='<a href="'+esc(href)+'">'+icon(kind)+'<span>'+title+'<small>'+esc(description)+'</small></span>'+icon('arrow-right')+'</a>';
  }
  if(!STATUS?.hasIndex){
   if(kind==='inbox'){
    const n=rows.filter(row=>row.tags.includes('inbox')).length;
    show(n?browseHref('','inbox'):readonly?'#browse':'#inbox',n?'Browse '+n+(n===1?' tagged note':' tagged notes'):'No items to file');
   }else show(readonly?'#browse':'#review',readonly?'Browse notes without an index':'Build an index to start');
   return;
  }
  try{
   const items=await api(kind==='review'?'review_queue':'inbox_list',{});
   if(!el.isConnected||!current())return;
   const n=items.length;
   show('#'+kind,kind==='review'?(n?n+(n===1?' note':' notes')+' to revisit':'Up to date'):
    (n?n+(n===1?' item':' items')+' to file':'No items to file'));
  }catch(error){
   if(!el.isConnected||!current())return;
   el.innerHTML='<p class="error">'+esc(error.message)+'</p><button type="button">Retry '+title+'</button>';
   el.querySelector('button').onclick=()=>void queue(el,kind,title,rows);
  }
 }
 async function refresh(){
  const pending=++revision;
  let rows;
  try{rows=await api('list_concepts',{detail:true});}
  catch(error){
   if(!current()||revision!==pending)return;
   body.innerHTML=errorBox(error)+'<button type="button">Try again</button>';
   body.querySelector('button').onclick=refresh;
   return;
  }
  if(!current()||revision!==pending)return;
  if(!rows.length){empty();return;}
  rows.sort((a,b)=>String(b.updated||'').localeCompare(a.updated||'')||a.id.localeCompare(b.id));
  body.innerHTML='<div class="k-overview">'+
   '<section aria-labelledby="h-recent-heading">'+
   '<div class="k-section-head"><h3 id="h-recent-heading">Recently changed</h3>'+
   '<a class="k-subtle-link" href="#browse">View all '+rows.length+icon('arrow-right')+'</a></div>'+
   '<div id="h-recent" data-via="browse"><ul class="k-recent-list">'+rows.slice(0,8).map(recentRow).join('')+'</ul></div>'+
   '</section><div><section class="k-queues"><h3>Up next</h3><div id="h-review"></div><div id="h-inbox"></div></section>'+
   topTags(rows)+'</div></div>';
  void queue(_id('h-review'),'review','Review',rows);
  void queue(_id('h-inbox'),'inbox','Inbox',rows);
 }
 await refresh();
}
window.okbKnowledge={
 syncSidebar,
 refreshRecent:refreshRecentSidebar,
 invalidateAiStatus,
 librarySwitchHtml,
 focusLibrarySearch,
 mountComposer,
 renderHome,
 abortActiveAsk,
 consumePendingAsk:()=>{var h=pendingAskHandoff;pendingAskHandoff=null;return h;},
 setPendingAsk:h=>{pendingAskHandoff=h;},
 consumePendingLibraryFocus:()=>{var f=pendingLibraryFocus;pendingLibraryFocus=false;return f;},
 _:{
 ID_RE,
 icon,
 threadHref,
 relativeTime,
 isNetworkError,
 conversationApi,
 confirmDialog,
 readonlyNoticeHtml,
 setPaneToggle,
 getActiveAskAbort:()=>activeAskAbort,
 setActiveAskAbort:v=>{activeAskAbort=v;},
 },
};
}))();
