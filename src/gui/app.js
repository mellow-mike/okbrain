// okbrain GUI: a vanilla single-page app over the local API. No build step,
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
function _id(id){return document.getElementById(id);}
var TOKEN=window.OKB_TOKEN;
var R=window.okbRender;
var esc=R.esc;
var view=_id('view');
var STATUS=null;
var BRAIN='';
try{BRAIN=localStorage.getItem('okb-gui-brain')||'';}catch(e){}
function headers(extra){var h={'x-okb-token':TOKEN};if(BRAIN)h['x-okb-brain']=BRAIN;return Object.assign(h,extra||{});}
var WRITE_INDEX_OPS={capture:1,write_concept:1,new_concept:1,clip:1,import:1,rss:1,inbox_file:1,claim_new:1,claim_resolve:1,review_done:1,init:1};
async function api(op,params){
var res;
try{res=await fetch('/api/op/'+op,{method:'POST',headers:headers({'content-type':'application/json'}),body:JSON.stringify(params||{}),});}catch(err){if(window.okbShell)window.okbShell.setOffline(true);throw err;}
if(window.okbShell)window.okbShell.setOffline(false);
var body=await res.json();
if(!res.ok)throw new Error(body.error||res.statusText);
if(WRITE_INDEX_OPS[op]&&STATUS&&!STATUS.hasIndex&&!STATUS.readonly)void refreshStatus(true);
return body.result;
}
async function get(path,scoped){
var res;
try{res=await fetch(path,{headers:scoped===false?{'x-okb-token':TOKEN}:headers(),cache:'no-store'});}catch(err){if(window.okbShell)window.okbShell.setOffline(true);throw err;}
if(window.okbShell)window.okbShell.setOffline(false);
var body=await res.json();
if(!res.ok){var error=new Error(body.error||res.statusText);error.code=body.code;throw error;}
return body;
}
var savedFileUrl='';
function saveFile(name,text,type){
if(savedFileUrl)URL.revokeObjectURL(savedFileUrl);
savedFileUrl=URL.createObjectURL(new Blob([text],{type}));
var link=_el('a',{href:savedFileUrl});
link.download=name;
link.hidden=true;
document.body.appendChild(link);
link.click();
link.remove();
}
function errorBox(e){return'<div class="error">'+esc(e&&e.message?e.message:e)+'</div>';}
function tile(label,value,cls){return'<div class="tile'+(cls?' '+cls:'')+'"><div class="num">'+esc(value)+'</div><div class="lbl">'+esc(label)+'</div></div>';}
function conceptHref(id){return'#concept/'+encodeURIComponent(id);}
function editHref(id){return'#edit/'+encodeURIComponent(id);}
function graphHref(id){return'#graph/'+encodeURIComponent(id);}
function mapHref(id){return'#map/'+encodeURIComponent(id);}
function conceptLink(id,title){return'<a href="'+conceptHref(id)+'">'+esc(title||id)+'</a>';}
function chips(tags){return(tags||[]).map((t=>{return'<span class="chip">'+esc(t)+'</span>';})).join(' ');}
function browseHref(type,tag){if(tag===null)return type?'#browse/'+encodeURIComponent(type):'#browse';var filters=new URLSearchParams({tag});if(type)filters.set('type',type);return'#browse?'+filters.toString();}
function tagLabel(tag){return tag.trim()?tag:'(blank tag)';}
function tagLinks(tags,type){
return tags.map((tag=>{var label=tagLabel(tag);return'<a class="chip tag-link" href="'+esc(browseHref(type,tag))+'" aria-label="'+esc('Browse notes tagged '+label)+'">'+esc(label)+'</a>';})).join(' ');
}
function dateOf(iso){return iso?esc(String(iso).slice(0,10)):'—';}
function badges(s){return'<span class="badges">'+R.badges(s)+'</span>';}
function basename(p){return String(p||'').split(/[\\/]/).filter(Boolean).pop()||p;}
function jsonNotice(r){return'<div class="notice">'+esc(JSON.stringify(r,null,2))+'</div>';}
var TYPES=[];
function typeName(t){return t||'(untyped)';}
function setTypes(types){var seen={};types.forEach((t=>{seen[typeName(t)]=true;}));TYPES=Object.keys(seen).sort();}
function slotOf(t){var i=TYPES.indexOf(typeName(t));return i<0?null:i<8?'graph-'+(i+1):'graph-other';}
function typeChip(t,count){var slot=slotOf(t);return'<span class="chip">'+(slot?'<span class="swatch" style="background:var(--'+slot+')"></span>':'')+esc(typeName(t))+(count===undefined?'':' '+esc(count))+'</span>';}
function working(id,verb){var el=_id(id);if(el)Okb.working(el,verb);}
async function appWork(p){Okb.busy(true);try{return await p;}finally{Okb.busy(false);}}
async function buildLocalIndex(brain){await appWork(api('index',{}));if(BRAIN===brain)await refreshStatus();}
async function fileAway(card,kind,empty){
 const list=card.parentNode,next=card.nextElementSibling||card.previousElementSibling;
 await Okb.fileAway(card,kind);
 if(!list.isConnected)return;
 if(!list.querySelector('.card'))list.innerHTML='<div class="empty" tabindex="-1">'+empty+'</div>';
 if(document.activeElement===document.body)(next?.querySelector('.title a')||list.querySelector('.empty'))?.focus();
}
function figures(el){var f={};el.querySelectorAll('.tile').forEach((t=>{f[t.querySelector('.lbl').textContent]=t.querySelector('.num').textContent;}));return f;}
function flashChanged(el,before){el.querySelectorAll('.tile').forEach((t=>{var was=before[t.querySelector('.lbl').textContent];if(was!==undefined&&was!==t.querySelector('.num').textContent)Okb.flash(t);}));}
window.renderBody=renderBody;
function renderBody(el,md,baseId){el.innerHTML=R.renderMarkdown(md);R.wireLinks(el,{baseId,hrefFor:conceptHref});}
var themeBtn=_id('theme');
var activeGraph=null;
function themeChanged(){if(window.okbShell)window.okbShell.updateThemeButton();else themeBtn.textContent=Okb.theme.get()==='dark'?'Light':'Dark';activeGraph?.repaint();}
themeChanged();
new MutationObserver(themeChanged).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
themeBtn.addEventListener('click',(()=>{Okb.theme.toggle(themeBtn);}));
function rememberBrain(name){BRAIN=name;try{if(name)localStorage.setItem('okb-gui-brain',name);else localStorage.removeItem('okb-gui-brain');}catch(err){}}
function cacheState(built,word,name){
var state=built?'built':'not built';
return'<span class="state" title="'+name+' '+state+'"><span class="dot'+(built?' on':'')+
 '" role="img" aria-label="'+state+'"></span>'+word+'</span>';
}
function paintStatus(){
var labelEl=_id('nav-brain');
if(labelEl)labelEl.textContent=STATUS.brain||basename(STATUS.bundle);
if(window.okbShell&&window.okbShell.syncBrainMenu)window.okbShell.syncBrainMenu();
_id('nav-status').innerHTML=
 (STATUS.usabilityRecording?'<div><a class="recording" href="#settings/usability"><span class="dot rec"></span>Recording usability session</a></div>':'')+
 '<div>'+cacheState(STATUS.hasIndex,'index','Search index')+cacheState(STATUS.hasVectors,'vectors','Vector index')+'</div>'+
 '<div>okb '+esc(STATUS.version)+' · OKF '+esc(STATUS.okfVersion)+
 (STATUS.readonly?' · <span class="chip warn">read-only</span>':'')+'</div>';
}
var statusCheckedAt=0;
async function refreshStatus(keep){
var el=_id('nav-status'),selected=BRAIN;
statusCheckedAt=Date.now();
try{var status=await get('/api/status');if(selected!==BRAIN)return;STATUS=status;paintStatus();}catch(e){
 if(selected!==BRAIN||keep===true)return;
 if(selected&&e.code==='unknown_brain'){rememberBrain('');await loadBrains().catch((()=>{}));return refreshStatus();}
 STATUS=null;
 el.innerHTML='<span class="error">'+esc(e.message)+'</span>';
}
}
function refreshStatusOnReturn(){if(document.visibilityState==='visible'&&Date.now()-statusCheckedAt>5000)void refreshStatus(true);}
window.addEventListener('focus',refreshStatusOnReturn);
document.addEventListener('visibilitychange',refreshStatusOnReturn);
async function loadBrains(){
var sel=_id('brain');
try{
 var r=await get('/api/brains',false);
 if(BRAIN&&!r.brains.some((mount=>{return mount.name===BRAIN&&mount.exists;})))
 rememberBrain('');
 sel.innerHTML='<option value="">served bundle</option>'+r.brains.map((b=>{
 return'<option value="'+esc(b.name)+'"'+(b.name===BRAIN?' selected':'')+(b.exists?'':' disabled')+'>'+
  esc(b.name)+(b.readonly?' (read-only)':'')+(b.exists?'':' (missing)')+'</option>';
 })).join('');
 sel.hidden=true;
 if(window.okbShell&&window.okbShell.syncBrainMenu)window.okbShell.syncBrainMenu();
 return r;
}catch(e){sel.hidden=true;throw e;}
}
_id('brain').addEventListener('change',(e=>{if(window.okbKnowledge&&window.okbKnowledge.abortActiveAsk)window.okbKnowledge.abortActiveAsk();rememberBrain(e.target.value);refreshStatus().then(route);}));
function lazyRoute(groups,label,run){
return async(arg,seq)=>{
 var list=Array.isArray(groups)?groups:[groups],loaded=list.every((group=>{return window.okbLoader&&window.okbLoader.isLoaded(group);}));
 if(!loaded)view.innerHTML='<div class="shell-loading-view" role="status">Loading '+esc(label)+'...</div>';
 try{await window.okbLoader.ensure(list);}catch(error){if(!stale(seq))window.okbLoader.renderError(view,(()=>{void route();}));return;}
 if(stale(seq))return;
 return run(arg,seq);
};
}
var routes={
coding:lazyRoute('work','Work',((arg,seq)=>window.okbWork.mount(view,arg,(()=>stale(seq)),STATUS?.readonly===true))),
home:renderHome,
browse:lazyRoute('knowledge-views','Library',renderBrowse),
concept:lazyRoute('knowledge-views','note',renderConcept),
edit:renderEdit,editor:renderEdit,
graph:lazyRoute('graph','graph',renderGraph),
search:renderSearch,
ask:lazyRoute('knowledge-views','Ask',renderAsk),
accounts:lazyRoute('accounts','accounts',((arg,seq)=>window.renderAccounts(arg,seq))),
'ask-plan':lazyRoute(['knowledge-views','accounts'],'Ask with ChatGPT',((arg,seq)=>window.renderPlanAsk(arg,seq))),
map:lazyRoute('focused-map','focused map',((arg,seq)=>window.renderFocusedMap(arg,seq))),
add:lazyRoute('knowledge-views','Add',renderAdd),
sources:lazyRoute(['knowledge-views','sources'],'Sources',renderSources),
review:renderReview,inbox:renderInbox,'inbox-file':renderInboxFiling,claims:renderClaims,
stats:renderStats,settings:lazyRoute('settings','Settings',((arg,seq)=>window.renderSettings(arg,seq))),
setup:lazyRoute('setup','setup',((_arg,seq)=>window.okbSetup.mount(view,(()=>!stale(seq))))),
};
var VIEW_TITLES={
home:'Home',browse:'Library',concept:'Note',edit:'Edit note',editor:'New note',graph:'Graph',search:'Search',
ask:'Ask','ask-plan':'Ask with ChatGPT',accounts:'Accounts',map:'Focused map',add:'Add',sources:'Sources',
review:'Review',inbox:'Inbox','inbox-file':'File inbox note',claims:'Claims',coding:'Work',stats:'Activity',settings:'Settings',setup:'Setup',
};
var DIR_MARK={out:'→',in:'←',both:'↔'};
var gen=0;
function stale(seq){return seq!==gen;}
function setHtml(id,html){var el=_id(id);if(el)el.innerHTML=html;}
var carry=null;
view.addEventListener('click',(e=>{var a=e.target.closest('a[href^="#concept/"]'),row=a&&a.closest('.card, tr');carry=row&&row.querySelector('.title a, td > a:first-child');}));
var arrival=null;
function trackArrival(e){
if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
var a=e.target.closest('a[href^="#concept/"], a[href^="#edit/"]');
if(!a)return;
var source=a.closest('[data-via]'),ranked=source&&a.closest('[data-rank]');
arrival={href:a.getAttribute('href'),via:source?source.getAttribute('data-via'):'link',rank:ranked&&source.contains(ranked)?Number(ranked.getAttribute('data-rank')):0};
}
view.addEventListener('click',trackArrival);
var rightPaneEl=_id('right-pane');
if(rightPaneEl)rightPaneEl.addEventListener('click',trackArrival);
function openParams(id){var params={id};if(arrival){params.via=arrival.via;if(arrival.rank>=1)params.rank=arrival.rank;}arrival=null;return params;}
function route(){
if(window.okbKnowledge&&window.okbKnowledge.abortActiveAsk)window.okbKnowledge.abortActiveAsk();
var h=location.hash.slice(1)||'home',slash=h.indexOf('/'),filteredBrowse=h.startsWith('browse?'),codingQuery=h.startsWith('coding?');
var name=filteredBrowse?'browse':codingQuery?'coding':slash<0?h:h.slice(0,slash),arg=null;
try{if(filteredBrowse)arg=new URLSearchParams(h.slice('browse?'.length));else if(codingQuery)arg=h.slice('coding'.length);else if(slash>=0)arg=decodeURIComponent(h.slice(slash+1));}
catch(error){name='home';}
if(!Object.hasOwn(routes,name))name='home';
var fn=routes[name],seq=++gen,shared=name==='concept'&&carry&&carry.getAttribute('href')===location.hash?carry:null;
carry=null;
if(arrival&&arrival.href!==location.hash)arrival=null;
activeGraph?.destroy();
activeGraph=null;
if(name!=='coding'&&window.okbWork)window.okbWork.unmount();
const title=name==='edit'&&!arg?'New note':VIEW_TITLES[name]||'okbrain';
document.title=title+' · okbrain';
view.className=name==='graph'?'bare':name==='coding'?'workspace-view'
 :(name==='ask'||name==='ask-plan')?'k-ask-view':'';
view.scrollTop=0;
if(window.okbShell)window.okbShell.syncRoute(name,arg,title);
if(window.okbKnowledge&&window.okbKnowledge.syncSidebar)window.okbKnowledge.syncSidebar(name,arg);
return Promise.resolve(fn(arg,seq));
}
window.addEventListener('hashchange',route);
document.querySelector('.skip-link').addEventListener('click',(event=>{event.preventDefault();view.focus();}));
async function loadSuggestions(el,id,act,actLabel){
Okb.working(el,'suggesting');
try{
 var ss=await api('link_suggest',{id});
 el.innerHTML=ss.length
 ?ss.map((s=>{
  return'<div class="row suggestion" data-target="'+esc(s.id)+'">'+
  '<button type="button" class="small" data-act="'+act+'">'+actLabel+'</button>'+
  '<span>'+conceptLink(s.id,s.title)+
  ' <span class="muted">('+s.score.toFixed(2)+'; '+esc(s.reasons.join('; '))+')</span></span></div>';
  })).join('')
 :'<span class="muted">no suggestions</span>';
}catch(e){el.innerHTML=errorBox(e);}
}
async function acceptSuggestion(btn,conceptId){
var target=btn.closest('.suggestion').getAttribute('data-target');
btn.disabled=true;
try{var r=await api('link_accept',{id:conceptId,target});btn.textContent=r.added?'linked ✓':'already linked';}catch(e){btn.textContent='failed';btn.title=e.message;}
}
function cardActions(id,extra){
return'<details class="queue-preview"><summary>Read Markdown</summary><pre></pre></details>'+
 '<div class="row">'+(extra||'')+
 '<a href="'+conceptHref(id)+'" class="link-button small">Open</a>'+
 (STATUS?.readonly?'':'<button class="small" data-act="suggest">Suggest links</button>')+
 '<a href="'+graphHref(id)+'" class="link-button small">Graph</a></div>'+
 '<div class="suggest"></div>';
}
function wireCards(listEl,handle){
 const brain=BRAIN;
 listEl.addEventListener('toggle',async event=>{
  const details=event.target;
  if(!details.matches('details.queue-preview')||!details.open||brain!==BRAIN)return;
  const excerpt=details.querySelector('pre');
  if(excerpt.dataset.read)return;
  excerpt.dataset.read='1';
  const card=details.closest('[data-id]');
  excerpt.textContent='Loading…';
  try{
   const note=await api('read_concept',{id:card.dataset.id,via:listEl.dataset.via,rank:Number(card.dataset.rank)});
   if(!card.isConnected||brain!==BRAIN)return;
   excerpt.textContent=note.body.trim()||note.frontmatter.description||'No body text.';
  }catch(error){
   // Reopening the preview tries again.
   excerpt.textContent=error.message;
   delete excerpt.dataset.read;
  }
 },true);
listEl.addEventListener('click',(async e=>{
 var btn=e.target.closest('button[data-act]');
 if(!btn)return;
 var card=btn.closest('[data-id]'),id=card.getAttribute('data-id'),act=btn.getAttribute('data-act');
 if(act==='suggest'){loadSuggestions(card.querySelector('.suggest'),id,'accept','Link');return;}
 if(act==='accept'){acceptSuggestion(btn,id);return;}
 btn.disabled=true;
 try{await handle(act,id,card);}
 catch(err){btn.disabled=false;listEl.insertAdjacentHTML('afterbegin',errorBox(err));}
}));
}
async function mountBrainStarter(panel,seq){
try{
 var templates=await api('brain_templates',{});
 if(stale(seq)||panel.hidden||!templates.length)return;
 panel.innerHTML='<form class="card stack"><h3>Start with a template</h3>'+
 '<label class="field"><span>Starter template</span><select name="template" required>'+
 '<option value="">Choose a starter</option>'+templates.map((template=>{return'<option value="'+esc(template.name)+'">'+esc(template.title)+'</option>';})).join('')+'</select></label><div data-template-preview aria-live="polite"></div>'+
 '<div class="row"><button type="submit" disabled>Create starter guide</button><span role="status"></span></div></form>';
 var form=panel.querySelector('form'),select=form.elements.template,submit=form.querySelector('button'),preview=form.querySelector('[data-template-preview]');
 var message=form.querySelector('[role="status"]');
 select.addEventListener('change',(()=>{
 var template=templates.find((option=>{return option.name===select.value;}));
 submit.disabled=!template;
 message.textContent='';
 preview.innerHTML=template
  ?'<p class="muted">'+esc(template.description)+' This adds one editable Markdown guide.</p>'+chips(template.tags)
  :'';
 }));
 form.addEventListener('submit',(async event=>{
 event.preventDefault();
 if(!select.value||submit.disabled)return;
 select.disabled=submit.disabled=true;
 Okb.working(message,'creating guide');
 var brain=BRAIN;
 try{var result=await api('init',{template:select.value,'no-default-bundle':true});if(!stale(seq)&&BRAIN===brain)location.hash=conceptHref(result.starter.id);}catch(error){if(!stale(seq))message.innerHTML=errorBox(error);}finally{select.disabled=submit.disabled=false;}
 }));
}catch(error){if(!stale(seq)&&!panel.hidden)panel.innerHTML=errorBox(error);}
}
async function renderHome(arg,seq){return window.okbKnowledge.renderHome(arg,seq);}
async function renderBrowse(filters,seq){return window.okbKnowledge.renderLibrary(filters,seq);}
function mountMarkdownSource(container,raw){
container.innerHTML='<details class="card note-source"><summary>View Markdown source</summary>'+
 '<textarea aria-label="Markdown source" rows="10" wrap="off" readonly spellcheck="false"></textarea>'+
 '<div class="row"><button class="small" type="button">Copy Markdown</button><span class="muted" role="status"></span></div></details>';
var source=container.querySelector('textarea'),status=container.querySelector('[role="status"]');
source.value=raw;
container.querySelector('button').addEventListener('click',(async()=>{
 try{await navigator.clipboard.writeText(raw);status.textContent='Markdown copied.';}catch{if(!source.isConnected)return;source.focus();source.select();status.textContent='Use your copy shortcut to copy the selected Markdown.';}
}));
}
async function renderConcept(id,seq,was){return window.okbKnowledge.renderNote(id,seq,was,openParams);}
function field(name,label,value,placeholder,type){return'<label class="field"><span>'+label+'</span><input id="ed-'+name+'" type="'+(type||'text')+'" value="'+esc(value||'')+'" placeholder="'+esc(placeholder||'')+'"></label>';}
function isoToLocal(iso){
if(!iso)return'';
var d=new Date(iso);
if(isNaN(d.getTime()))return'';
var pad=n=>String(n).padStart(2,'0');
return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
}
function localToIso(v){if(!v)return'';var d=new Date(v);return isNaN(d.getTime())?v:d.toISOString().replace(/\.\d{3}Z$/,'Z');}
async function renderEdit(id,seq){
var fm={},body='',exists=false;
if(id){try{var c=await api('read_concept',openParams(id));fm=c.frontmatter;body=c.body;exists=true;}catch(e){if(!stale(seq))view.innerHTML=errorBox(e);return;}if(stale(seq))return;}
var tags=Array.isArray(fm.tags)?fm.tags.join(', '):(fm.tags||'');
var privateNote=c?.private;
var sources=Array.isArray(fm.sources)?fm.sources:(fm.sources?[fm.sources]:[]);
var statusOpts=['stable','draft','deprecated'].map((s=>{return'<option'+((fm.status||'stable')===s?' selected':'')+'>'+s+'</option>';})).join('');
const brain=BRAIN,readonly=Boolean(STATUS?.readonly);
if(readonly){
 view.innerHTML='<div class="stack"><h2>Read-only brain</h2><p>Choose a writable folder to edit notes.</p><div><a class="link-button" href="#settings/brains">Brain folders</a></div></div>';
 return;
}
view.innerHTML=
 '<div class="stack note-editor"><h2>'+(exists?'Edit note':'New note')+'</h2>'+
 '<form id="edf" class="stack">'+
 '<div class="grid editor-title">'+field('title','Title',fm.title,'Note title')+field('type','Type',exists?fm.type:'note','note')+'</div>'+
 field('description','Description',fm.description,'One sentence for the library')+
 '<div class="editor-body"><div class="row">'+
 '<label for="ed-body">Markdown</label>'+
 '<select id="ed-linkpick" aria-label="Insert a link to a note"><option value="">Insert link…</option></select>'+
 (exists?'<button type="button" id="ed-suggest">Suggest links</button>':'')+
 '<button class="right" type="button" aria-pressed="false" aria-controls="ed-preview" id="ed-toggle">Preview</button></div>'+
 '<textarea id="ed-body" aria-label="Body (markdown; links normalize on save)" rows="10" placeholder="Write your note…"></textarea>'+
 '<div id="ed-preview" class="md" hidden></div></div>'+
 '<div id="ed-sugg"></div>'+
 '<div class="grid">'+field('tags','Tags (comma-separated)',tags,'')+field('id',exists?'ID':'ID (optional unless private)',id,'notes/my-note')+'</div>'+
 (!exists?'<label class="row"><input id="ed-private" type="checkbox"> Keep this note private</label>':'')+
 '<details class="editor-details"'+(exists?' open':'')+'><summary>Sources and properties</summary>'+
 '<div class="stack">'+field('resource','Resource (URI)',fm.resource,'')+
 '<div class="field"><span>Sources</span><div class="sources-editor" id="ed-sources"></div>'+
 '<div class="row"><button type="button" class="small" id="ed-addsrc">Add source</button>'+
 '<span class="muted">Cite a source in Markdown with <code>[^id]</code></span></div></div>'+
 '<div class="grid"><label class="field"><span>Status</span><select id="ed-status">'+statusOpts+'</select></label>'+
 field('stale-after','Stale after',isoToLocal(fm.stale_after),'','datetime-local')+'</div>'+
 (exists?'<p class="muted">Generated by '+R.actorLine(fm.generated)+' · Verified '+
 (Array.isArray(fm.verified)?fm.verified.length:fm.verified?1:0)+' time(s)</p>':'')+
 '</div></details>'+
 '<div class="row editor-actions"><span id="ed-msg" role="status"></span>'+
 '<a href="'+(exists?conceptHref(id):'#home')+'" class="link-button">Cancel</a>'+
 '<button id="ed-save" class="primary" aria-label="Save">Save <kbd>'+(/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl')+' ↵</kbd></button></div>'+
 '</form>'+(exists?'<section class="card stack"><h3>Note privacy</h3>'+
 (privateNote?'<p>Private to this brain by default.</p>':'<p>Keep an unpublished note out of Git sync and shared exports.</p>'+
  '<div><button id="ed-keep-private" type="button">Keep note private</button></div><p id="ed-private-status" role="status"></p>')+
 '</section>':'')+'</div>';
const editor=_id('edf'),save=_id('ed-save'),preview=_id('ed-preview'),toggle=_id('ed-toggle'),pick=_id('ed-linkpick');
if(!exists){
 for(const key of ['title','type','description'])_id('ed-'+key).required=true;
 _id('ed-private').onchange=event=>{_id('ed-id').required=event.target.checked;};
}
function showPreview(visible){
 if(visible){
  // Keep draft links inert and images offline, even for imported Markdown.
  const template=document.createElement('template');
  template.innerHTML=R.renderMarkdown(bodyEl.value);
  for(const image of template.content.querySelectorAll('img'))image.replaceWith(image.alt||'[Image]');
  for(const link of template.content.querySelectorAll('a'))link.removeAttribute('href');
  preview.replaceChildren(template.content);
  if(!preview.textContent.trim())preview.textContent='Write some Markdown to preview it here.';
 }
 toggle.textContent=visible?'Write':'Preview';
 toggle.setAttribute('aria-pressed',String(visible));
 pick.disabled=visible;
 bodyEl.hidden=visible;
 preview.hidden=!visible;
 if(!visible)bodyEl.focus();
}
toggle.onclick=()=>showPreview(preview.hidden);
editor.addEventListener('keydown',event=>{
 if(!event.isComposing&&event.key==='Enter'&&(event.ctrlKey||event.metaKey)){
  event.preventDefault();
  editor.requestSubmit();
 }
});
_id('ed-body').value=body;
if(exists)_id('ed-id').readOnly=true;
var protect=_id('ed-keep-private');
if(protect)protect.addEventListener('click',(async()=>{
 if(!confirm('Keep this note private in this brain? Git history will stay as it is.'))return;
 protect.disabled=true;
 var status=_id('ed-private-status');
 try{await api('keep_private',{id});if(!stale(seq)){protect.hidden=true;status.textContent='Private to this brain by default.';}}catch(error){if(!stale(seq))status.innerHTML=errorBox(error);protect.disabled=false;}
}));
var srcEl=_id('ed-sources'),originalSources=new Map();
function addSource(original){
 var s=typeof original==='string'?{resource:original}:original||{};
 srcEl.insertAdjacentHTML('beforeend',
 '<div class="srow"><input aria-label="Source ID" placeholder="id" value="'+esc(s.id||'')+'" data-k="id">'+
 '<input aria-label="Source resource" placeholder="resource (URL, /path.md, or scope)" value="'+esc(s.resource||'')+'" data-k="resource">'+
 '<input aria-label="Source title" placeholder="title" value="'+esc(s.title||'')+'" data-k="title">'+
 '<input aria-label="Source author" placeholder="author (actor)" value="'+esc(s.author||'')+'" data-k="author">'+
 '<button type="button" class="small" data-del title="remove" aria-label="remove source">✕</button></div>');
 if(original!==undefined){var row=srcEl.lastElementChild,values=Array.from(row.querySelectorAll('input'),(input=>input.value.trim()));originalSources.set(row,{source:s,values});}
}
sources.forEach(addSource);
_id('ed-addsrc').addEventListener('click',(()=>{addSource();}));
srcEl.addEventListener('click',(e=>{var b=e.target.closest('button[data-del]');if(b)b.closest('.srow').remove();}));
function collectSources(){
 var retained=0,changed=false,entries=[];
 srcEl.querySelectorAll('.srow').forEach((row=>{
 var original=originalSources.get(row);
 if(original)retained++;
 var source={...original?.source};
 row.querySelectorAll('input').forEach(((input,index)=>{
  var value=input.value.trim();
  if(value===(original?.values[index]??''))return;
  var key=input.dataset.k;
  if(value)source[key]=value;
  else delete source[key];
  if(original)changed=true;
 }));
 if(typeof source.resource!=='string'||!source.resource.trim())return;
 entries.push(source);
 if(!original)changed=true;
 }));
 if(changed||retained!==originalSources.size)return JSON.stringify(entries);
}
var bodyEl=_id('ed-body'),resourceEl=_id('ed-resource'),initialResource=resourceEl.value,msgEl=_id('ed-msg');
function insertAtCursor(text){if(!preview.hidden)showPreview(false);var st=bodyEl.selectionStart||0;bodyEl.value=bodyEl.value.slice(0,st)+text+bodyEl.value.slice(bodyEl.selectionEnd||st);bodyEl.focus();bodyEl.selectionStart=bodyEl.selectionEnd=st+text.length;}
api('list_concepts',{}).then((ids=>{
 if(stale(seq))return;
 ids.forEach((cid=>{pick.appendChild(_el('option',{value:cid,textContent:cid}));}));
 pick.addEventListener('change',(()=>{if(!pick.value)return;insertAtCursor('['+pick.value.split('/').pop()+'](/'+pick.value+'.md)');pick.value='';}));
})).catch((()=>{}));
if(exists){
 var suggEl=_id('ed-sugg');
 _id('ed-suggest').addEventListener('click',(()=>{loadSuggestions(suggEl,id,'insert','Insert');}));
 suggEl.addEventListener('click',(e=>{
 var btn=e.target.closest('button[data-act="insert"]');
 if(!btn)return;
 var target=btn.closest('.suggestion').getAttribute('data-target');
 insertAtCursor('['+target.split('/').pop()+'](/'+target+'.md)');
 btn.textContent='inserted ✓';
 }));
}
editor.addEventListener('submit',(async e=>{
 e.preventDefault();
 if(stale(seq)||brain!==BRAIN||save.disabled)return;
 save.disabled=true;
 msgEl.className='';
 const controls=Array.from(editor.querySelectorAll('input:enabled,textarea:enabled,select:enabled,button:enabled'));
 // Disabling a control drops its focus. Return it if the save fails.
 const focused=document.activeElement;
 controls.forEach(control=>{control.disabled=true;});
 var val=n=>_id('ed-'+n).value.trim(),params={body:bodyEl.value,tags:val('tags'),status:val('status')};
 ['type','title','description'].forEach((n=>{if(val(n))params[n]=val(n);}));
 if(resourceEl.value!==initialResource)params.resource=resourceEl.value.trim();
 params['stale-after']=localToIso(val('stale-after'));
 var sourceUpdates=collectSources();
 if(sourceUpdates!==undefined)params.sources=sourceUpdates;
 Okb.working(msgEl,'saving');
 try{
 var r;
 if(_id('ed-private')?.checked){if(!val('id'))throw new Error('Enter a concept ID to create a private note.');params.private=true;}
 if(exists||params.private){params.id=val('id');r=await api('write_concept',params);}
 else{
  if(!params.type||!params.title||!params.description)throw new Error('type, title and description are required');
  if(val('id'))params.id=val('id');
  r=await api('new_concept',params);
 }
 await refreshStatus(true);
 if(stale(seq)||brain!==BRAIN)return;
 msgEl.textContent=(r.noop?'unchanged ':r.created?'created ':'updated ')+r.id;
 location.hash=conceptHref(r.id).slice(1);
 }catch(err){
  msgEl.className='error';
  const duplicate=!exists&&err.message.startsWith('concept exists:');
  msgEl.textContent=duplicate?'That ID is in use. Choose another ID or change the title.':err.message;
  if(duplicate&&!stale(seq))requestAnimationFrame(()=>editor.querySelector('#ed-id')?.focus());
 }finally{
  controls.forEach(control=>{control.disabled=false;});
  save.disabled=false;
  if(document.activeElement===document.body&&editor.contains(focused))focused.focus();
 }
}));
}
async function renderGraph(focusId,seq){
var sw=window.okbKnowledge&&window.okbKnowledge.librarySwitchHtml?window.okbKnowledge.librarySwitchHtml('graph'):'';
view.innerHTML=
 '<div class="k-graph-shell">'+sw+'<div id="gwrap"><div id="gmain">'+
 '<div id="gbar"><input id="gsearch" type="search" aria-label="Filter the graph by title, ID, or tags" placeholder="Find by title, ID or tag…">'+
 '<select id="glayout" aria-label="Graph layout"><option value="cose">Force-directed</option><option value="concentric">Concentric</option>'+
 '<option value="breadthfirst">Hierarchy</option><option value="circle">Circle</option><option value="grid">Grid</option></select>'+
 '<button id="gfit">Fit</button><span id="gstats" class="muted"></span></div>'+
 '<div id="gcy"></div><div id="glegend"></div></div>'+
 '<div id="gdetail" data-via="map"></div></div></div>';
var g;
try{g=(await Promise.all([api('graph_data',{}),document.fonts.load('9px Literata')]))[0];}
catch(e){if(!stale(seq)){view.className='';view.innerHTML=errorBox(e);}return;}
if(stale(seq))return;
setTypes(g.nodes.map((note=>note.type)));
_id('gstats').textContent=g.nodes.length+' concepts · '+g.edges.length+' links';
activeGraph=window.okbGraphView.mount(g,{canvas:_id('gcy'),detail:_id('gdetail'),filters:_id('glegend'),search:_id('gsearch'),layout:_id('glayout'),fit:_id('gfit'),},{
 descriptionClass:'why',
 metadataClass:'kv',
 actions:note=>{return'<div class="row"><button class="small" data-results>Results</button><a href="'+conceptHref(note.id)+'" class="link-button small">Open</a>'+(STATUS?.readonly?'':'<a href="'+editHref(note.id)+'" class="link-button small">Edit</a>')+'</div>';},
});
const search=_id('gsearch'),detail=_id('gdetail');
function graphMatches(){
 const term=search.value.trim().toLowerCase();
 const excluded=new Set(Array.from(_id('glegend').querySelectorAll('input:not(:checked)'),box=>box.dataset.type));
 const matches=g.nodes.filter(node=>!excluded.has(typeName(node.type))&&
  (!term||[node.id,node.title,...node.tags].join(' ').toLowerCase().includes(term)));
 detail.innerHTML='<h2>Notes on the graph</h2><p class="muted" role="status">'+
  (matches.length?'Select a node to see its details.':g.nodes.length?'No notes match these filters.':'Save a note to start your graph.')+'</p>'+
  '<div class="graph-results">'+matches.slice(0,40).map(node=>'<button data-node="'+esc(node.id)+'">'+
  okbIcons.svg('note')+'<span>'+esc(node.title||node.id)+'</span></button>').join('')+'</div>'+
  (matches.length>40?'<p class="muted">Showing 40 of '+matches.length+'. Narrow the search to find more.</p>':'');
 detail.scrollTop=0;
}
function inspect(button){
 if(!button)return;
 activeGraph.focus(button.dataset.node);
 detail.scrollTop=0;
 detail.querySelector('a.link-button')?.focus();
}
detail.addEventListener('click',event=>{
 if(event.target.closest('[data-results]')){graphMatches();search.focus();return;}
 inspect(event.target.closest('[data-node]'));
});
search.addEventListener('input',graphMatches);
search.addEventListener('keydown',event=>{
 if(event.isComposing)return;
 if(event.key==='Enter'||event.key==='ArrowDown'){
  event.preventDefault();
  if(!detail.querySelector('.graph-results'))graphMatches();
  const first=detail.querySelector('[data-node]');
  if(event.key==='Enter')inspect(first);else first?.focus();
 }
});
_id('glegend').addEventListener('change',graphMatches);
graphMatches();
if(focusId)activeGraph.focus(focusId);
}
function renderSearch(initialQ,seq){
var brain=BRAIN,bundle=STATUS?.bundle,hash=location.hash,readonly=STATUS?.readonly===true,needsIndex=STATUS?.hasIndex===false;
if(readonly&&needsIndex){view.innerHTML='<div class="stack"><h2>Search</h2><p class="notice">This read-only brain has no local search index. '+'<a href="#browse">Browse its notes</a>.</p></div>';return;}
view.innerHTML=
 '<div class="stack"><h2>Search</h2>'+
 '<form id="sf" class="stack">'+
 '<label class="field"><span>Search notes</span><input id="sq" type="search" placeholder="Search by keyword…" required></label>'+
 '<div class="row"><button class="primary">'+(needsIndex?'Build index and search':'Search')+'</button>'+
 '<label><input id="s-semantic" type="checkbox"> Use configured semantic retrieval</label>'+
 '<label class="field"><span>Retrieval profile</span>'+
 '<select id="s-profile"><option value="">Configured default</option><option>lean</option>'+
 '<option>balanced</option><option>max</option></select></label>'+
 '<label class="field"><span>Maximum results</span><input id="s-limit" type="number" value="20" min="1" required></label></div></form>'+
 '<p id="s-index-help" class="muted"'+(needsIndex?'':' hidden')+'>Build a local index to search this brain’s notes.</p>'+
 '<div id="sout" class="list" data-via="search" aria-live="polite" tabindex="-1"></div></div>';
var form=_id('sf'),submit=form.querySelector('button'),indexHelp=_id('s-index-help'),out=_id('sout'),qEl=_id('sq'),semantic=_id('s-semantic');
var profile=_id('s-profile'),limit=_id('s-limit'),busy=false;
function current(){return!stale(seq)&&brain===BRAIN&&hash===location.hash;}
function focusStayed(){return document.activeElement===document.body||form.contains(document.activeElement);}
form.addEventListener('submit',(async e=>{
 e.preventDefault();
 var q=qEl.value.trim();
 if(!q||busy||!current())return;
 var params={query:q,'keyword-only':!semantic.checked,limit:limit.valueAsNumber};
 if(profile.value)params.profile=profile.value;
 var building=needsIndex,restoreFocus=building&&form.contains(document.activeElement),controls=building?Array.from(form.elements):[submit];
 busy=true;
 controls.forEach((control=>{control.disabled=true;}));
 try{
 if(building){
  Okb.working(out,'building the local index');
  await buildLocalIndex(brain);
  if(!current())return;
  if(STATUS&&bundle!==STATUS.bundle)throw new Error('The selected brain changed. Open Search again to search it.');
  if(!STATUS?.hasIndex)throw new Error('The local index is unavailable. Check the search cache in Settings and try again.');
  needsIndex=false;
  submit.textContent='Search';
  indexHelp.hidden=true;
 }
 Okb.working(out,'searching');
 var hits=await api('search',params);
 if(!current())return;
 out.innerHTML=hits.length
  ?hits.map(((h,i)=>{
  return'<div class="card" data-rank="'+(i+1)+'"><div class="title">'+conceptLink(h.id,h.title)+
  ' <span class="muted">('+h.score.toFixed(3)+')</span></div>'+
  '<div class="why"><code>'+esc(h.id)+'</code> · '+chips(h.sources)+'</div>'+
  (h.description?'<div class="why">'+esc(h.description)+'</div>':'')+
  (h.keywordExcerpt?.length?'<div class="muted search-excerpt">'+h.keywordExcerpt.map((part=>{return part.match?'<mark>'+esc(part.text)+'</mark>':esc(part.text);})).join('')+'</div>':h.snippet?'<div class="muted">'+esc(h.snippet.slice(0,240))+'…</div>':'')+
  '<div class="row"><a href="'+conceptHref(h.id)+'" class="link-button small">Open</a>'+
  (readonly?'':'<a href="'+editHref(h.id)+'" class="link-button small">Edit</a>')+
  '<a href="'+mapHref(h.id)+'" class="link-button small">Focused map</a></div></div>';
  })).join('')
  :'<div class="empty">No hits.</div>';
 Okb.enter(out);
 if(restoreFocus&&focusStayed())(out.querySelector('.title a')||out).focus();
 }catch(err){if(current())out.innerHTML=errorBox(err);}finally{busy=false;controls.forEach((control=>{control.disabled=false;}));if(current()&&restoreFocus&&focusStayed())submit.focus();}
}));
if(initialQ){qEl.value=initialQ;if(!needsIndex)form.requestSubmit();}
}
function citationLinks(citations){return citations.map((c=>{return'<span class="chip">'+conceptLink(c.id,c.title)+' · <a href="'+graphHref(c.id)+'">graph</a></span>';})).join(' ');}
function answerViewCurrent(seq){
var brain=BRAIN,bundle=STATUS?.bundle,hash=location.hash;
var current=()=>{return!stale(seq)&&brain===BRAIN&&bundle===STATUS?.bundle&&hash===location.hash;};
current.replaceHash=(next=>{if(!current())return;history.replaceState(null,'',next);hash=next;});
return current;
}
async function readAnswerEvents(response,receive){
if(!response.ok)throw new Error((await response.json()).error||'Could not start the answer.');
if(!response.body)throw new Error('The answer stream is unavailable.');
var reader=response.body.pipeThrough(new TextDecoderStream()).getReader(),buffer='';
try{
 while(true){
 var chunk=await reader.read();
 if(chunk.done)break;
 buffer+=chunk.value;
 var end;
 while((end=buffer.indexOf('\n\n'))>=0){
  var frame=buffer.slice(0,end);
  buffer=buffer.slice(end+2);
  var newline=frame.indexOf('\n');
  if(newline<0||!frame.startsWith('event: ')||!frame.startsWith('data: ',newline+1))continue;
  var event=frame.slice(7,newline),data=JSON.parse(frame.slice(newline+7));
  if(event==='error')throw new Error(data.error);
  receive(event,data);
  if(event==='done')return;
 }
 }
 throw new Error('The answer stream ended early.');
}finally{await reader.cancel().catch((()=>{}));}
}
function renderAsk(arg,seq){return window.okbKnowledge.renderAsk(arg,seq,answerViewCurrent);}
function reviewClaimLink(item){return item.overdueClaim&&!STATUS?.readonly?'<a href="#claims/'+encodeURIComponent(item.id)+'" class="link-button small">Resolve claim</a>':'';}
function needsQueueIndex(title,seq){
 if(STATUS?.hasIndex!==false)return false;
 const fallback=title==='Inbox'?'<a class="link-button" href="#browse?tag=inbox">Browse notes tagged inbox</a>':'<a class="link-button" href="#browse">Browse notes</a>';
 view.innerHTML='<div class="stack"><h2>'+title+'</h2><p>'+(STATUS.readonly?
  'This read-only brain has no local search index.':'Build a local index of your notes to use this queue.')+'</p>'+
  '<div class="row">'+(STATUS.readonly?'':'<button class="primary">Build index</button>')+fallback+'</div><div role="status"></div></div>';
 const build=view.querySelector('button'),status=view.querySelector('[role="status"]');
 if(build)build.onclick=async()=>{
  build.disabled=true;
  Okb.working(status,'building the local index');
  try{await buildLocalIndex(BRAIN);if(!stale(seq))route();}
  catch(error){status.innerHTML=errorBox(error);build.disabled=false;}
 };
 return true;
}
async function renderReview(_,seq){
if(needsQueueIndex('Review',seq))return;
view.innerHTML='<div class="stack"><h2>Review</h2>'+
 '<p class="muted">Read each note here or open it in full. Marking it reviewed records your verification in the note.</p>'+
 '<details class="queue-options"><summary>Queue settings</summary>'+
 '<form id="rform" class="stack"><div class="row">'+
 '<label class="field"><span>Queue size</span><input id="rlimit" type="number" min="1" step="1" placeholder="Default"></label>'+
 '<label class="field"><span>Retrieval profile</span><select id="rprofile"><option value="">Default</option>'+
 '<option value="lean">Lean</option><option value="balanced">Balanced</option><option value="max">Max</option></select></label></div>'+
 '<label class="row"><input type="checkbox" id="rgarnish"> Ask the configured model to relate public review items to recent public notes</label>'+
 '<div class="row"><button id="rload" type="submit">Update queue</button></div></form></details>'+
 (STATUS?.readonly?'':'<div class="row"><label class="row"><span>Snooze days</span><input id="rdays" type="number" min="1" step="1" value="7" required></label></div>')+
 '<div id="rlist" class="list" data-via="review"></div></div>';
var listEl=_id('rlist'),limitEl=_id('rlimit'),profileEl=_id('rprofile'),garnishEl=_id('rgarnish'),snoozeEl=_id('rdays'),loadButton=_id('rload');
async function load(){
 var params={garnish:garnishEl.checked};
 if(limitEl.value)params.limit=limitEl.valueAsNumber;
 if(profileEl.value)params.profile=profileEl.value;
 loadButton.disabled=true;
 Okb.working(listEl,'scoring');
 var q;
 try{q=await(params.garnish?appWork(api('review_queue',params)):api('review_queue',params));}
 catch(e){listEl.innerHTML=errorBox(e);return;}
 finally{loadButton.disabled=false;}
 if(!q.length){listEl.innerHTML='<div class="empty">Nothing needs review.</div>';return;}
 listEl.innerHTML=q.map(((it,i)=>{
 return'<div class="card" data-id="'+esc(it.id)+'" data-rank="'+(i+1)+'">'+
  '<div class="title">'+conceptLink(it.id,it.title)+
  ' <span class="muted">('+it.score.toFixed(2)+')</span></div>'+
  '<div class="why">'+esc(it.reasons.join('; '))+'</div>'+
  (it.garnish?'<div class="garnish">↳ '+esc(it.garnish)+'</div>':'')+
  cardActions(it.id,reviewClaimLink(it)+(snoozeEl?'<button class="small" data-act="done">Reviewed ✓</button><button class="small" data-act="snooze">Snooze</button>':''))+
  '</div>';
 })).join('');
 Okb.enter(listEl);
}
wireCards(listEl,(async(act,id,card)=>{
 if(act==='snooze'&&!snoozeEl.reportValidity()){card.querySelector('[data-act="snooze"]').disabled=false;return;}
 if(act==='snooze')await api('review_snooze',{id,days:snoozeEl.valueAsNumber});
 else await api('review_done',{id});
 await fileAway(card,act==='done'?'done':'snooze','Nothing needs review.');
}));
_id('rform').addEventListener('submit',(event=>{event.preventDefault();load();}));
load();
}
function inboxFileLink(id){return!STATUS?.readonly&&id.split('/').at(-2)==='inbox'?'<a href="#inbox-file/'+encodeURIComponent(id)+'" class="link-button small">File note</a>':'';}
async function renderInboxFiling(id,seq){
if(!id||STATUS?.readonly){view.innerHTML='<p>Choose a capture from a writable <a href="#inbox">Inbox</a>.</p>';return;}
view.innerHTML='<div class="stack"><h2>File inbox note</h2>'+
 '<p>From '+conceptLink(id)+'</p><form class="card stack">'+
 '<label class="field"><span>Destination concept ID</span><input name="destination" required maxlength="400" '+
 'placeholder="projects/my-note" spellcheck="false" autocomplete="off"></label>'+
 '<p class="muted">Use a lowercase path without .md. A forwarding note will remain at the original address.</p>'+
 '<div class="row"><button type="submit">Preview filing</button><button type="button" data-file-confirm class="primary" disabled>Confirm filing</button></div>'+
 '<div role="status"></div></form><a href="#inbox">Back to Inbox</a></div>';
var form=view.querySelector('form'),destination=form.elements.destination,review=form.querySelector('[type="submit"]');
var apply=form.querySelector('[data-file-confirm]'),result=form.querySelector('[role="status"]'),approved=null,busy=false;
destination.addEventListener('input',(()=>{approved=null;apply.disabled=true;result.textContent='';}));
form.addEventListener('submit',(async event=>{
 event.preventDefault();
 var path=destination.value.trim();
 if(!path||busy)return;
 busy=review.disabled=apply.disabled=true;
 approved=null;
 Okb.working(result,'checking destination');
 try{
 var preview=await api('inbox_file',{id,destination:path});
 if(stale(seq)||destination.value.trim()!==path)return;
 approved=preview;
 result.innerHTML='<strong>'+esc(preview.title)+'</strong> → <code>'+esc(preview.destination)+'</code>'+
  (preview.status==='resume'?'<p>The copy is saved. Confirm to finish filing the original.</p>':'')+
  (preview.status==='filed'?'<p>Already filed. '+conceptLink(preview.destination,'Open filed note')+'</p>':'');
 }catch(error){if(!stale(seq)&&destination.value.trim()===path)result.innerHTML=errorBox(error);}finally{busy=review.disabled=false;apply.disabled=!approved;}
}));
apply.addEventListener('click',(async()=>{
 if(!approved||busy)return;
 busy=review.disabled=apply.disabled=destination.disabled=true;
 Okb.working(result,'filing note');
 try{
 var filing=await api('inbox_file',{id,destination:approved.destination,confirm:approved.preview});
 if(!stale(seq)){result.innerHTML='Note filed. '+conceptLink(filing.destination,'Open filed note');result.querySelector('a').focus();}
 }catch(error){if(!stale(seq))result.innerHTML=errorBox(error);}finally{approved=null;busy=review.disabled=destination.disabled=false;}
}));
}
async function renderInbox(_,seq){
if(needsQueueIndex('Inbox',seq))return;
view.innerHTML='<div class="stack"><h2>Inbox</h2><div id="ilist" class="list" data-via="browse"></div></div>';
var listEl=_id('ilist');
async function load(){
 Okb.working(listEl,'loading');
 var rows;
 try{rows=await api('inbox_list',{});}
 catch(e){listEl.innerHTML=errorBox(e);return;}
 if(!rows.length){listEl.innerHTML='<div class="empty">Inbox is empty.</div>';return;}
 listEl.innerHTML=rows.map(((r,i)=>{
 return'<div class="card" data-id="'+esc(r.id)+'" data-rank="'+(i+1)+'">'+
  '<div class="title">'+conceptLink(r.id,r.title)+'</div>'+
  '<div class="why"><code>'+esc(r.id)+'</code> · '+dateOf(r.timestamp)+'</div>'+
  cardActions(r.id,STATUS?.readonly?'':'<button class="small" data-act="read">Mark read</button>'+inboxFileLink(r.id))+'</div>';
 })).join('');
 Okb.enter(listEl);
}
wireCards(listEl,(async(act,id,card)=>{await api('inbox_read',{id});await fileAway(card,'done','Inbox is empty.');}));
load();
}
function showBookmarklet(){
var el=_id('bm-out');
el.innerHTML='<div class="stack"><div data-bookmarklet-link></div><form class="row">'+
 '<label class="field"><span>Local server port</span><input name="port" type="number" min="1" max="65535" required></label>'+
 '<button type="submit">Update bookmarklet</button></form><p class="muted" role="status"></p></div>';
var form=el.querySelector('form'),controls=Array.from(form.querySelectorAll('input, button')),output=el.querySelector('[data-bookmarklet-link]');
var status=el.querySelector('[role="status"]');
async function load(port){
 controls.forEach((control=>{control.disabled=true;}));
 status.textContent='Loading bookmarklet…';
 try{
 var result=await get('/api/bookmarklet'+(port===undefined?'':'?port='+encodeURIComponent(port)));
 if(!el.isConnected)return;
 var link=_el('a',{href:result.bookmarklet,textContent:'Clip to okbrain',className:'chip',title:'Drag to your bookmarks bar'});
 output.replaceChildren(link);
 form.elements.port.value=result.port;
 status.textContent='Drag the link to your bookmarks bar. It clips the current page while okbrain is running on port '+result.port+'.';
 }catch(error){if(el.isConnected)status.textContent=error.message;}
 finally{controls.forEach((control=>{control.disabled=false;}));}
}
form.addEventListener('submit',(event=>{event.preventDefault();if(form.reportValidity())void load(form.elements.port.valueAsNumber);}));
void load();
}
function mountRssSettings(panel){
var form=panel.querySelector('form'),input=form.elements.feeds,save=form.querySelector('button'),feedback=panel.querySelector('[role="status"]');
function setEnabled(enabled){input.disabled=save.disabled=!enabled;}
function populate(result){input.value=result.feeds.join('\n');}
get('/api/rss-settings').then((payload=>{populate(payload.result);feedback.textContent='';setEnabled(true);})).catch((error=>{feedback.textContent=error.message;}));
form.addEventListener('submit',(async event=>{
 event.preventDefault();
 setEnabled(false);
 feedback.textContent='Saving feed URLs…';
 try{
 var response=await fetch('/api/rss-settings',{method:'POST',headers:headers({'content-type':'application/json'}),body:JSON.stringify({feeds:input.value}),});
 var payload=await response.json();
 if(!response.ok)throw new Error(payload.error||response.statusText);
 populate(payload.result);
 feedback.textContent=payload.result.feeds.length?'Feed URLs saved.':'Saved feed list cleared.';
 }catch(error){feedback.textContent=error.message;}
 finally{setEnabled(true);}
}));
}
function renderAdd(arg,seq){return window.okbKnowledge.renderAdd(arg,seq,false);}
async function uploadConversations(file,provider,preview){
var requestHeaders=headers({'content-type':'application/json'});
if(preview)requestHeaders['x-okb-preview']=preview;
var res=await fetch('/api/conversations/upload?provider='+encodeURIComponent(provider),{method:'POST',headers:requestHeaders,body:file,});
if(res.status===413)throw new Error('Choose a conversations JSON file up to 128 MiB.');
var body=await res.json();
if(!res.ok)throw new Error(body.error||res.statusText);
return body.result;
}
async function uploadSourceFiles(files,folder,kind,name,confirmation){
var requestHeaders=headers(),form=new FormData();
form.set('name',name);
form.set('paths',JSON.stringify(files.map((file=>{return folder?file.webkitRelativePath.split('/').slice(1).join('/')||file.name:file.name;}))));
for(var file of files)form.append('files',file,file.name);
if(confirmation){requestHeaders['x-okb-preview']=confirmation.preview;form.set('selected',JSON.stringify(confirmation.selected));}
var res=await fetch('/api/personal/sources/upload?kind='+encodeURIComponent(kind),{method:'POST',headers:requestHeaders,body:form,});
var body=await res.json();
if(!res.ok)throw new Error(body.error||res.statusText);
return body.result;
}
var SOURCE_LABELS={bookmarks:'Browser bookmarks',markdown:'Markdown library',notion:'Notion workspace',email:'Email archive',calendar:'Calendar export'};
var SOURCE_EXTENSIONS={email:'.eml',calendar:'.ics'};
function sourceFilesPanel(name,readonly,format){
return'<section class="card source-panel" aria-labelledby="source-files"><h3 id="source-files">Import files</h3>'+
 '<p>Preview bookmarks, Markdown, a Notion export, email, or calendar events. '+
 'The selected items become private drafts in <strong>'+esc(name)+'</strong>.</p>'+
 (readonly?'<p class="notice">Choose a writable brain to import files.</p>':
 '<form id="source-files-form" class="source-panel"><div class="grid">'+
 '<label class="field"><span>File format</span><select id="source-kind">'+
 '<option value="bookmarks">Browser bookmarks (HTML)</option><option value="markdown"'+(format==='markdown'?' selected':'')+
 '>Markdown</option><option value="notion">Notion export</option>'+
 '<option value="email">Email (.eml)</option><option value="calendar">Calendar (.ics)</option></select></label>'+
 '<label class="field"><span>Source name</span><input id="source-name" maxlength="80" value="'+esc(SOURCE_LABELS[format])+'" required></label></div>'+
 '<p class="muted" id="source-name-guide">Use the same source name next time to see what changed.</p>'+
 '<p class="muted" id="source-offline-guide" hidden></p>'+
 '<label class="field"><span>Export files</span><input id="source-pick-files" type="file"></label>'+
 '<label class="field" id="source-folder-picker" hidden><span>Or choose the extracted folder</span>'+
 '<input id="source-pick-folder" type="file" webkitdirectory multiple></label>'+
 '<div class="row"><button class="primary" id="source-files-preview">Preview files</button></div>'+
 '<div id="source-files-status" role="status"></div></form><div id="source-files-result" class="source-panel"></div>')+
 '</section>';
}
function setupSourceFiles(seq,brain,onImport){
var form=_id('source-files-form'),name=_id('source-name'),kind=_id('source-kind'),filesInput=_id('source-pick-files'),folderInput=_id('source-pick-folder');
var folderPicker=_id('source-folder-picker'),offlineGuide=_id('source-offline-guide'),status=_id('source-files-status'),result=_id('source-files-result');
var previewButton=_id('source-files-preview'),preview=null,busy=false;
function clear(){preview=null;status.textContent='';result.innerHTML='';}
function updateFormat(){
 var bookmarks=kind.value==='bookmarks',extension=SOURCE_EXTENSIONS[kind.value];
 filesInput.accept=extension||(bookmarks?'.html,.htm,text/html':'.md,.markdown,text/markdown');
 filesInput.multiple=!bookmarks;
 folderPicker.hidden=bookmarks||!('webkitdirectory'in folderInput);
 offlineGuide.hidden=!extension;
 offlineGuide.textContent=kind.value==='email'?'Import readable message text from files up to 2 MiB each. Attachments are skipped.':
 kind.value==='calendar'?'Import event snapshots from files up to 2 MiB each. Recurring series stay as single drafts.':'';
 filesInput.value=folderInput.value='';
 clear();
}
function reviewRows(rows){
 var chosen=rows.filter((row=>{return row.status==='new'||row.status==='changed';}));
 var other=rows.filter((row=>{return row.status==='unchanged'||row.status==='skipped';})),content='';
 if(chosen.length){
 content+='<fieldset class="source-choices"><legend>Choose drafts to import</legend>'+
  '<div class="row"><button type="button" id="source-select-all">Select all</button>'+
  '<button type="button" id="source-select-none">Clear selection</button></div>'+
  '<ul class="source-rows source-checklist">'+chosen.map((row=>{
  return'<li><label class="source-choice"><input type="checkbox" value="'+row.row+'" '+
  (row.status==='new'?'checked':'')+'><span><strong>'+esc(row.title)+'</strong>'+
  '<span class="muted source-entry-detail">'+esc(row.status==='changed'?'New version · ':'New · ')+esc(row.path)+'</span>'+
  (row.excerpt?'<span class="source-entry-detail">'+esc(row.excerpt)+'</span>':'')+'</span></label>'+
  (row.previous?'<span class="source-previous">'+conceptLink(row.previous,'Open earlier draft')+'</span>':'')+'</li>';
  })).join('')+'</ul></fieldset><div class="row"><button type="button" class="primary" id="source-files-confirm">Import selected drafts</button>'+
  '<span role="status" id="source-chosen-count" class="muted"></span></div>';
 }
 if(other.length){
 content+='<details'+(chosen.length?'':' open')+'><summary>Already imported and skipped ('+other.length+')</summary>'+
  '<ul class="source-rows">'+other.map((row=>{return'<li>'+(row.id?conceptLink(row.id,row.title):esc(row.title||row.path))+'<span class="muted"> · '+esc(row.reason||'This version is already saved.')+'</span></li>';})).join('')+'</ul></details>';
 }
 result.innerHTML=content;
 if(!chosen.length)return;
 var checkboxes=Array.from(result.querySelectorAll('input[type=checkbox]')),confirmButton=_id('source-files-confirm');
 function selection(){return checkboxes.filter((input=>input.checked)).map((input=>Number(input.value)));}
 function updateCount(){var count=selection().length;confirmButton.disabled=!count;_id('source-chosen-count').textContent=count+' selected';}
 function chooseAll(checked){checkboxes.forEach((input=>{input.checked=checked;}));updateCount();}
 result.querySelector('fieldset').addEventListener('change',updateCount);
 _id('source-select-all').addEventListener('click',(()=>{chooseAll(true);}));
 _id('source-select-none').addEventListener('click',(()=>{chooseAll(false);}));
 confirmButton.addEventListener('click',(()=>{run(selection());}));
 updateCount();
 result.querySelector('legend').setAttribute('tabindex','-1');
 result.querySelector('legend').focus();
}
async function run(selected){
 var folder=folderInput.files.length>0,files=Array.from(folder?folderInput.files:filesInput.files),extension=SOURCE_EXTENSIONS[kind.value];
 if(folder&&extension)files=files.filter((file=>file.name.toLowerCase().endsWith(extension)));
 if(busy||stale(seq)||brain!==BRAIN||(selected&&!preview))return;
 if(!files.length||files.length>500){status.innerHTML=errorBox('Choose between 1 and 500 export files.');return;}
 if(files.reduce(((size,file)=>{return size+file.size;}),0)>24*1024*1024){status.innerHTML=errorBox('Choose a selection up to 24 MiB.');return;}
 if(extension&&files.some((file=>{return file.size>2*1024*1024;}))){status.innerHTML=errorBox('Choose email and calendar files up to 2 MiB each.');return;}
 var confirmation=selected?{preview,selected}:null;
 clear();
 busy=true;
 filesInput.disabled=folderInput.disabled=name.disabled=kind.disabled=previewButton.disabled=true;
 Okb.working(status,selected?'saving private drafts':'reading local files');
 try{
 var response=await uploadSourceFiles(files,folder,kind.value,name.value,confirmation);
 if(stale(seq)||brain!==BRAIN)return;
 if(selected){
  var saved=response.rows.filter((row=>{return row.status==='imported';}));
  status.textContent=saved.length+(saved.length===1?' private draft saved.':' private drafts saved.');
  result.innerHTML='<ul class="source-rows">'+saved.map((row=>{return'<li>'+conceptLink(row.id,row.title)+'</li>';})).join('')+'</ul>';
  if(saved.length&&STATUS&&!STATUS.hasIndex)result.insertAdjacentHTML('beforeend',
  '<p><a href="#search">Open Search</a> to index and search this brain’s notes.</p>');
  onImport();
 }else{
  preview=response.preview;
  status.textContent=response.rows.length+(response.rows.length===1?' item reviewed.':' items reviewed.')+
  ' Changed items are saved as separate drafts when selected.';
  reviewRows(response.rows);
 }
 }catch(error){if(!stale(seq)&&brain===BRAIN)status.innerHTML=errorBox(error);}finally{busy=false;filesInput.disabled=folderInput.disabled=name.disabled=kind.disabled=previewButton.disabled=false;}
}
filesInput.addEventListener('change',(()=>{folderInput.value='';clear();}));
folderInput.addEventListener('change',(()=>{filesInput.value='';clear();}));
kind.addEventListener('change',(()=>{if(Object.values(SOURCE_LABELS).includes(name.value))name.value=SOURCE_LABELS[kind.value];updateFormat();}));
name.addEventListener('input',clear);
form.addEventListener('submit',(event=>{event.preventDefault();run(null);}));
updateFormat();
return item=>{
 if(busy)return;
 kind.value=item.kind;
 name.value=item.source;
 updateFormat();
 filesInput.focus();
};
}
async function showSourceHistory(seq,brain,repeat){
var area=_id('source-history');
try{
 var response=await get('/api/personal/sources/history');
 if(stale(seq)||brain!==BRAIN||!area)return;
 var groups=new Map();
 for(var item of response.result){var key=JSON.stringify([item.kind,item.source]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);}
 var sources=Array.from(groups.values());
 area.innerHTML=sources.length?sources.map(((runs,index)=>{
 var source=runs[0];
 return'<details><summary>'+esc(source.source)+' <span class="muted">· '+
  runs.length+(runs.length===1?' import':' imports')+'</span></summary>'+
  (repeat?'<button class="ghost" type="button" data-source-repeat="'+index+'">Import from this source again</button>':'')+
  '<ul class="source-rows">'+runs.map((run=>{
  return'<li><strong>'+(run.at?esc(new Date(run.at).toLocaleString()):'Earlier imports')+'</strong>'+
  ' <span class="muted">· '+run.count+(run.count===1?' draft':' drafts')+'</span>'+
  '<ul class="source-rows">'+run.notes.map((note=>{return'<li>'+conceptLink(note.id,note.title)+'</li>';})).join('')+'</ul>'+
  (run.count>run.notes.length?'<span class="muted">Showing '+run.notes.length+' of '+run.count+' drafts.</span>':'')+'</li>';
  })).join('')+'</ul></details>';
 })).join(''):'<p class="muted">Successful imports will appear here.</p>';
 if(repeat)area.querySelectorAll('[data-source-repeat]').forEach((button=>{button.addEventListener('click',(()=>{repeat(sources[Number(button.dataset.sourceRepeat)][0]);}));}));
}catch(error){if(!stale(seq)&&brain===BRAIN&&area)area.innerHTML=errorBox(error);}
}
function renderSources(arg,seq){return window.okbKnowledge.renderAdd(arg,seq,true);}
async function renderClaims(focusId,seq){
view.innerHTML=
 '<div class="stack"><h2>Claims &amp; calibration</h2>'+
 '<h3>Stake a claim</h3>'+
 '<form id="tf" class="stack"><div class="grid">'+
 '<label class="field"><span>Statement</span>'+
 '<input id="t-statement" placeholder="something you can later judge true or false"></label>'+
 '<label class="field"><span>Confidence %</span>'+
 '<input id="t-confidence" type="number" min="0" max="100" placeholder="0–100"></label>'+
 '</div><div class="grid">'+
 '<label class="field"><span>Resolve by (optional)</span><input id="t-resolve-by" type="date"></label>'+
 '<label class="field"><span>Tags</span><input id="t-tags" placeholder="comma-separated"></label>'+
 '</div><label class="field"><span>Reasoning (optional)</span>'+
 '<textarea id="t-body" rows="3"></textarea></label>'+
 '<div class="row"><button class="primary">Stake claim</button>'+
 '<span id="t-msg" class="muted"></span></div></form>'+
 '<div id="c-out" data-via="browse"></div></div>';
_id('tf').addEventListener('submit',(async e=>{
 e.preventDefault();
 var statement=_id('t-statement').value.trim(),confidence=_id('t-confidence').value.trim();
 if(!statement)return;
 if(confidence===''){_id('t-msg').textContent='confidence is required (0–100)';return;}
 var params={statement,confidence:parseInt(confidence,10)};
 ['resolve-by','tags','body'].forEach((n=>{var v=_id('t-'+n).value.trim();if(v)params[n]=v;}));
 working('t-msg','staking');
 try{var r=await api('take',params),form=_id('tf');if(form)form.reset();setHtml('t-msg','staked '+conceptLink(r.id)+' at '+r.confidence+'%');loadCalibration();}catch(err){setHtml('t-msg','');setHtml('c-out',errorBox(err));}
}));
async function loadCalibration(first){
 var el=_id('c-out');
 if(!el)return;
 if(first)Okb.working(el,'scoring');
 var before=figures(el),c;
 try{c=await api('calibrate',{});}
 catch(e){el.innerHTML=errorBox(e);return;}
 if(stale(seq))return;
 var total=c.open.length+c.correct+c.incorrect+c.void;
 if(!total){el.innerHTML='<div class="empty">No claims yet — stake one above.</div>';return;}
 var h='<h3>Score</h3><div class="tiles">'+
 tile('Correct',c.correct)+tile('Incorrect',c.incorrect)+tile('Void',c.void)+
 tile('Brier',c.brier===null?'—':c.brier.toFixed(3))+'</div>';
 if(c.buckets.length){
 h+='<table class="tbl"><thead><tr><th>confidence</th><th>n</th><th>said</th><th>got</th></tr></thead><tbody>'+
  c.buckets.map((b=>{return'<tr><td>'+esc(b.range)+'</td><td>'+b.n+'</td><td>'+b.meanConfidence+'%</td><td>'+b.hitRate+'%</td></tr>';})).join('')+'</tbody></table>';
 }
 if(c.open.length){
 h+='<h3>Open claims ('+c.open.length+')</h3>'+c.open.map((o=>{
  return'<div class="card" data-id="'+esc(o.id)+'">'+
  '<div class="title">'+(o.overdue?'<span class="chip warn">overdue</span> ':'')+conceptLink(o.id,o.title)+'</div>'+
  '<div class="why">'+(o.confidence===null?'?':o.confidence+'%')+
  (o.resolveBy?' · resolve by '+esc(o.resolveBy):'')+'</div>'+
  '<div class="row"><button class="small" data-act="correct">Correct</button>'+
  '<button class="small" data-act="incorrect">Incorrect</button>'+
  '<button class="small" data-act="void">Void</button></div></div>';
 })).join('');
 }
 el.innerHTML=h;
 flashChanged(el,before);
 if(first&&focusId){var focused=Array.from(el.querySelectorAll('[data-id]')).find((card=>{return card.dataset.id===focusId;}));if(focused){focused.querySelector('.title a')?.focus();focused.scrollIntoView({block:'center'});}}
}
_id('c-out').addEventListener('click',(async e=>{
 var btn=e.target.closest('button[data-act]');
 if(!btn)return;
 var card=btn.closest('.card');
 btn.closest('.row').querySelectorAll('button').forEach((b=>{b.disabled=true;}));
 try{await api('resolve',{id:card.getAttribute('data-id'),outcome:btn.getAttribute('data-act')});await Okb.fileAway(card,'done');loadCalibration();}catch(err){setHtml('c-out',errorBox(err));}
}));
loadCalibration(true);
}
async function renderStats(_arg,seq){
view.innerHTML=
 '<div class="stack wide"><h2>Stats</h2><div id="st-out"></div>'+
 '<h3>Path between two concepts</h3>'+
 '<form id="pf" class="stack"><div class="grid three">'+
 '<label class="field"><span>From concept ID</span><input id="p-from" required></label>'+
 '<label class="field"><span>To concept ID</span><input id="p-to" required></label>'+
 '<label class="field"><span>Max path hops</span><input id="p-depth" type="number" min="0" placeholder="10"></label>'+
 '</div><div class="row"><button class="primary">Find path</button></div></form>'+
 '<div id="p-out"></div>'+
 '<h3>Orphans (no links in or out)</h3><div id="or-out" data-via="browse"></div></div>';
working('st-out','counting');
working('or-out','loading');
var pathForm=_id('pf'),pathSubmit=pathForm.querySelector('button');
pathForm.addEventListener('submit',findPath);
try{
 var s=await api('stats',{});
 if(stale(seq))return;
 setTypes(s.byType.map((t=>t.type)));
 var h='<div class="tiles">'+
 tile('Concepts',s.concepts)+tile('Links',s.edges+(s.typedEdges?' · '+s.typedEdges+' typed':''))+
 tile('Tags',s.tags)+tile('Orphans',s.orphans)+tile('Inbox',s.inbox)+
 tile('Never reviewed',s.neverReviewed)+tile('Untouched >'+s.staleDays+'d',s.stale)+
 tile('Past stale_after',s.expired,s.expired?'alert':'')+'</div>'+
 '<h3>Lifecycle &amp; trust (OKF v0.2)</h3><div class="tiles">'+
 tile('Draft',s.byStatus.draft)+tile('Stable',s.byStatus.stable)+tile('Deprecated',s.byStatus.deprecated)+
 tile('Unverified',s.byTrust.unverified)+tile('Machine-confirmed',s.byTrust['machine-confirmed'])+
 tile('Human-reviewed',s.byTrust['human-reviewed'],'good')+'</div>';
 if(s.byType.length)h+='<h3>By type</h3><div class="row">'+
 s.byType.map((t=>typeChip(t.type,t.count))).join(' ')+'</div>';
 if(s.topTags.length)h+='<h3>Top tags</h3><div class="row">'+
 s.topTags.map((t=>{return'<span class="chip">'+esc(t.tag)+' '+t.count+'</span>';})).join(' ')+'</div>';
 if(s.newest)h+='<p class="muted">freshest '+dateOf(s.newest)+' · oldest '+dateOf(s.oldest)+'</p>';
 setHtml('st-out',h);
}catch(e){if(!stale(seq))setHtml('st-out',errorBox(e));}
if(stale(seq))return;
async function findPath(e){
 e.preventDefault();
 var from=_id('p-from').value.trim(),to=_id('p-to').value.trim(),el=_id('p-out');
 if(!from||!to||pathSubmit.disabled)return;
 var depth=_id('p-depth').valueAsNumber,params={from,to};
 if(Number.isFinite(depth))params['max-depth']=depth;
 pathSubmit.disabled=true;
 Okb.working(el,'searching');
 try{
 var hops=await api('graph_path',params);
 if(stale(seq))return;
 if(!hops){el.innerHTML='<div class="empty">No path found.</div>';return;}
 el.innerHTML='<div class="notice">'+hops.map(((hp,i)=>{return(i===0?'':' '+DIR_MARK[hp.dir]+' ')+conceptLink(hp.id,hp.title);})).join('')+'</div>';
 }catch(err){if(!stale(seq))el.innerHTML=errorBox(err);}
 finally{pathSubmit.disabled=false;}
}
try{
 var os=await api('orphans',{});
 if(stale(seq))return;
 setHtml('or-out',os.length
 ?'<ul class="plain">'+os.map((o=>{return'<li>'+conceptLink(o.id,o.title)+' <a href="'+graphHref(o.id)+'" class="muted">graph</a></li>';})).join('')+'</ul>'
 :'<div class="empty">No orphans.</div>');
}catch(e){if(!stale(seq))setHtml('or-out',errorBox(e));}
}
if(window.okbShell)window.okbShell.init();
loadBrains().catch((()=>{})).then(refreshStatus).then((async()=>{if(!location.hash||location.hash==='#'){try{var setup=await get('/api/setup');if(setup&&setup.result&&setup.result.shouldOpen){location.hash='#setup';return;}}catch(_){}}route();}));
