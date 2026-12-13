/* On-demand Phase 4 Knowledge route views: Library (#browse), Note (#concept),
   Ask (#ask / #ask-plan), and unified Add + Sources (#add / #sources). */
/* global BRAIN, STATUS, R, esc, api, get, headers, basename, view, stale,
   conceptHref, editHref, graphHref, mapHref, conceptLink, browseHref, tagLabel,
   tagLinks, dateOf, badges, typeChip, setTypes, errorBox, chips,
   buildLocalIndex, refreshStatus, mountMarkdownSource, loadSuggestions,
   acceptSuggestion, readAnswerEvents, citationLinks, showBookmarklet,
   mountRssSettings, uploadConversations, sourceFilesPanel, setupSourceFiles,
   showSourceHistory */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
function _id(id){return document.getElementById(id);}
var K=window.okbKnowledge,U=K._,ID_RE=U.ID_RE,icon=U.icon,threadHref=U.threadHref,relativeTime=U.relativeTime,isNetworkError=U.isNetworkError;
var conversationApi=U.conversationApi,confirmDialog=U.confirmDialog,readonlyNoticeHtml=U.readonlyNoticeHtml,setPaneToggle=U.setPaneToggle;
var librarySwitchHtml=K.librarySwitchHtml,mountComposer=K.mountComposer,refreshRecentSidebar=K.refreshRecent;
// Back restores the last result in this tab. Keep search text out of URLs and history state.
var libraryReturn=null;
_id('brain').addEventListener('change',()=>{libraryReturn=null;});
async function renderLibrary(filters,seq){
 var brain=BRAIN,readonly=Boolean(STATUS&&STATUS.readonly);
 var resume=libraryReturn&&libraryReturn.key===history.state?.okbBrowseKey&&libraryReturn.brain===brain&&libraryReturn.bundle===STATUS?.bundle?libraryReturn:null;
 libraryReturn=null;
 var initialType=filters instanceof URLSearchParams?(filters.get('type')||''):(typeof filters==='string'?filters:(filters&&filters.type?filters.type:''));
 var initialTag=filters instanceof URLSearchParams?filters.get('tag'):(filters&&filters.tag!==undefined&&filters.tag!==null?filters.tag:null);
 view.innerHTML=
 '<div class="k-page k-library">'+
  '<header class="k-lib-head">'+
  '<h2>Library</h2><span id="b-count" class="muted k-lib-count" role="status"></span>'+
  '</header>'+
  librarySwitchHtml('browse')+
  '<div class="k-lib-tools">'+
  '<form id="b-search-form" class="k-lib-search" role="search">'+
  '<span class="k-lib-search-icon">'+icon('search')+'</span>'+
  '<input id="b-q" type="search" aria-label="Search notes" placeholder="Filter notes" aria-keyshortcuts="/" autocomplete="off">'+
  '<kbd aria-hidden="true">/</kbd>'+
  '</form>'+
  '<label class="k-lib-sort">'+icon('sort')+
  '<select id="b-sort" aria-label="Sort notes"><option value="">Newest first</option>'+
  '<option value="oldest">Oldest first</option><option value="title">Title A–Z</option><option value="type">Type A–Z</option></select></label>'+
  '</div>'+
  '<div class="k-lib-filters" role="region" aria-label="Filter notes">'+
  '<select id="b-type" aria-label="Filter by type"><option value="">Type</option></select>'+
  '<select id="b-source" aria-label="Filter by source"><option value="">Source</option></select>'+
  '<select id="b-privacy" aria-label="Filter by privacy">'+
  '<option value="">Privacy</option><option value="shared">Shared</option><option value="private">Private</option>'+
  '</select>'+
  '<select id="b-changed" aria-label="Filter by changed date">'+
  '<option value="">Changed</option>'+
  '<option value="1">Past 24 hours</option>'+
  '<option value="7">Past 7 days</option>'+
  '<option value="30">Past 30 days</option>'+
  '</select>'+
  '<select id="b-tag" aria-label="Filter by tag"><option value="">Tag</option></select>'+
  '<button type="button" id="b-clear" class="k-clear-btn" hidden>'+icon('close')+'Clear</button>'+
  '</div>'+
  '<div id="b-fulltext" class="k-fulltext-hint" hidden></div>'+
  '<div id="b-out" data-via="browse"><p class="muted" role="status">Loading notes…</p></div>'+
 '</div>';
 var queryEl=_id('b-q'),searchForm=_id('b-search-form'),typeSel=_id('b-type'),sourceSel=_id('b-source'),privacySel=_id('b-privacy');
 var changedSel=_id('b-changed'),tagSel=_id('b-tag'),clearBtn=_id('b-clear'),countEl=_id('b-count'),fulltextEl=_id('b-fulltext'),out=_id('b-out');
 var sortSel=_id('b-sort');
 if(K.consumePendingLibraryFocus()){queryEl.focus();resume=null;}
 if(resume){queryEl.value=resume.q;sortSel.value=resume.sort;privacySel.value=resume.privacy;changedSel.value=resume.changed;}
 searchForm.addEventListener('submit',(ev=>{ev.preventDefault();var q=queryEl.value.trim();if(q)location.hash='#search/'+encodeURIComponent(q);}));
 var rows;
 try{rows=await api('list_concepts',{detail:true});}catch(err){
 if(stale(seq)||brain!==BRAIN)return;
 out.innerHTML='<div class="k-state-box" role="alert"><p>'+esc(err.message||'Could not load notes.')+'</p>'+
  (readonly
  ?'<button type="button" id="b-retry">Try again</button>'
  :'<button type="button" id="b-rebuild">Rebuild index</button>')+'</div>';
 var retryBtn=_id('b-retry');
 if(retryBtn)retryBtn.addEventListener('click',(()=>{void renderLibrary(filters,seq);}));
 var rebuildBtn=_id('b-rebuild');
 if(rebuildBtn)rebuildBtn.addEventListener('click',(async()=>{rebuildBtn.disabled=true;try{await buildLocalIndex(brain);}catch(_){}if(!stale(seq)&&brain===BRAIN)void renderLibrary(filters,seq);}));
 return;
 }
 if(stale(seq)||brain!==BRAIN)return;
 setTypes(rows.map((r=>r.type)));
 var types=[],sources=[];
 rows.forEach((r=>{if(types.indexOf(r.type)<0)types.push(r.type);if(r.source&&sources.indexOf(r.source)<0)sources.push(r.source);}));
 if(initialType&&types.indexOf(initialType)<0)types.push(initialType);
 types.sort();
 sources.sort();
 types.forEach((t=>{typeSel.add(new Option(t||'(untyped)',t));}));
 if(initialType)typeSel.value=initialType;
 if(resume?.untyped)typeSel.selectedIndex=types.indexOf('')+1;
 sources.forEach(s=>sourceSel.add(new Option(s,s)));
 sourceSel.add(new Option('Written notes','__manual__'));
 if(resume)sourceSel.value=resume.source;
 var tags=Array.from(new Set(rows.flatMap((r=>{return r.tags||[];}))));
 if(initialTag!==null&&!tags.includes(initialTag))tags.push(initialTag);
 tags.sort(((a,b)=>a.localeCompare(b)));
 tags.forEach((t=>{tagSel.add(new Option(tagLabel(t),t));}));
 if(initialTag!==null)tagSel.selectedIndex=tags.indexOf(initialTag)+1;
 function selectedTag(){return tagSel.selectedIndex>0?tagSel.value:null;}
 function draw(){
 var q=queryEl.value.trim().toLowerCase(),type=typeSel.value,source=sourceSel.value,privacy=privacySel.value,changed=changedSel.value,tag=selectedTag();
 var now=Date.now(),sort=sortSel.value,hasType=typeSel.selectedIndex>0;
 clearBtn.hidden=!(q||hasType||source||privacy||changed||tag!==null);
 fulltextEl.hidden=!q;
 if(q)fulltextEl.innerHTML='<a href="#search/'+encodeURIComponent(queryEl.value.trim())+'">Search full text across all notes</a> <kbd>Enter</kbd> <span>Navigate results <kbd>↑</kbd> <kbd>↓</kbd></span>';
 if(rows.length===0){countEl.textContent='';out.innerHTML='<div class="k-state-box"><p>No notes yet.</p>'+(readonly?'':'<div class="row"><a class="link-button primary" href="#edit">Write a note</a><a class="link-button" href="#sources">Import notes</a></div>')+'</div>';return;}
 var list=rows.filter((r=>{
  if(hasType&&r.type!==type)return false;
  if(tag!==null&&!(r.tags||[]).includes(tag))return false;
  if(source==='__manual__'&&r.source)return false;
  if(source&&source!=='__manual__'&&r.source!==source)return false;
  if(privacy==='private'&&!r.private)return false;
  if(privacy==='shared'&&r.private)return false;
  if(changed){var days=Number(changed),ts=r.updated?Date.parse(r.updated):NaN;if(!Number.isFinite(ts)||now-ts>days*86400000)return false;}
  if(q){var hay=(r.id+' '+r.title+' '+(r.description||'')+' '+(r.tags||[]).join(' ')+' '+(r.source||'')).toLowerCase();if(hay.indexOf(q)<0)return false;}
  return true;
 }));
 list.sort(((a,b)=>{
  if(sort==='title')return(a.title||a.id).localeCompare(b.title||b.id);
  if(sort==='type')return(a.type||'').localeCompare(b.type||'')||a.id.localeCompare(b.id);
  // Notes with a missing or unreadable date sort last in either direction.
  var at=Date.parse(a.updated),bt=Date.parse(b.updated);
  if(isNaN(at)||isNaN(bt))return isNaN(at)-isNaN(bt)||a.id.localeCompare(b.id);
  return(at-bt)*(sort==='oldest'?1:-1)||a.id.localeCompare(b.id);
 }));
 countEl.textContent=(list.length===rows.length?'':list.length+' of ')+rows.length+(rows.length===1?' note':' notes');
 if(!list.length){
  out.innerHTML='<div class="k-state-box"><p>No notes match.</p>'+
  '<button type="button" data-b-reset>Clear filters</button></div>';
  var resetBtn=out.querySelector('[data-b-reset]');
  if(resetBtn)resetBtn.addEventListener('click',resetAll);
  return;
 }
 out.innerHTML='<ul class="k-note-list">'+list.map(((r,idx)=>{
  var flag=r.status==='draft'||r.status==='deprecated'||r.stale?badges(r):'';
  var desc=r.description||r.id+'.md';
  return'<li data-rank="'+(idx+1)+'">'+
  '<a class="k-note-row" href="'+conceptHref(r.id)+'" title="'+esc(r.id)+'.md">'+
  icon(r.private?'lock':r.source?'link':'note')+
  '<span class="k-note-row-main">'+
  '<span class="k-note-row-title">'+esc(r.title||r.id)+'</span>'+
  '<span class="k-note-row-desc">'+esc(desc)+'</span>'+
  (flag||r.private?'<span class="k-note-row-meta">'+(r.private?'Private':'')+flag+'</span>':'')+
  '</span>'+
  '<span class="k-note-row-kind">'+esc([r.type,r.source].filter(Boolean).join(' · '))+'</span>'+
  '<time title="'+esc(r.updated)+'">'+esc(relativeTime(r.updated))+'</time>'+
  '</a></li>';
 })).join('')+'</ul>';
 }
 function resetAll(){
 queryEl.value='';
 typeSel.selectedIndex=0;
 sourceSel.value='';
 privacySel.value='';
 changedSel.value='';
 tagSel.selectedIndex=0;
 changeUrlFilters();
 queryEl.focus();
 }
 function changeUrlFilters(){var href=browseHref(typeSel.value,selectedTag());if(location.hash!==href)history.replaceState(null,'',href);draw();}
 queryEl.addEventListener('input',draw);
 typeSel.addEventListener('change',changeUrlFilters);
 tagSel.addEventListener('change',changeUrlFilters);
 sourceSel.addEventListener('change',draw);
 privacySel.addEventListener('change',draw);
 changedSel.addEventListener('change',draw);
 sortSel.addEventListener('change',draw);
 clearBtn.addEventListener('click',resetAll);
 out.addEventListener('click',ev=>{
  var link=ev.target.closest('.k-note-row');
  if(!link||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey)return;
  libraryReturn={key:seq,brain,bundle:STATUS?.bundle,q:queryEl.value,sort:sortSel.value,source:sourceSel.value,
   changed:changedSel.value,privacy:privacySel.value,untyped:typeSel.selectedIndex>0&&!typeSel.value,href:link.getAttribute('href'),scroll:view.scrollTop};
  history.replaceState({...history.state,okbBrowseKey:seq},'');
 });
 function moveFocus(ev){
  if(ev.isComposing||ev.altKey||ev.ctrlKey||ev.metaKey||ev.shiftKey)return;
  var row=ev.target.closest('li'),target;
  if(ev.key==='ArrowDown')target=row?row.nextElementSibling?.firstElementChild:out.querySelector('.k-note-row');
  if(row&&ev.key==='ArrowUp')target=row.previousElementSibling?.firstElementChild||queryEl;
  if(target){ev.preventDefault();target.focus();}
 }
 queryEl.addEventListener('keydown',moveFocus);
 out.addEventListener('keydown',moveFocus);
 draw();
 if(document.activeElement===document.body||document.activeElement===view){
  if(resume){
   var selected=Array.from(out.querySelectorAll('.k-note-row')).find(a=>a.getAttribute('href')===resume.href);
   view.scrollTop=resume.scroll;
   (selected||queryEl).focus();
  }else if(initialTag!==null)tagSel.focus();
 }
}
function actionMenu(button,menu){
 function close(restore){
  menu.hidden=true;
  button.setAttribute('aria-expanded','false');
  document.removeEventListener('click',outside);
  if(restore&&button.isConnected)button.focus();
 }
 function outside(ev){if(!menu.contains(ev.target)&&!button.contains(ev.target))close(false);}
 function items(){return Array.from(menu.querySelectorAll('[role="menuitem"]:not([hidden])'));}
 button.addEventListener('click',()=>{
  if(!menu.hidden){close(false);return;}
  menu.hidden=false;
  button.setAttribute('aria-expanded','true');
  document.addEventListener('click',outside);
  items()[0]?.focus();
 });
 menu.addEventListener('keydown',ev=>{
  if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();close(true);return;}
  if(ev.key==='Tab'){close(true);return;}
  var links=items(),i=links.indexOf(ev.target);
  if(ev.key==='ArrowDown')i++;
  else if(ev.key==='ArrowUp')i--;
  else if(ev.key==='Home')i=0;
  else if(ev.key==='End')i=links.length-1;
  else return;
  ev.preventDefault();
  links[(i+links.length)%links.length].focus();
 });
 return close;
}
async function renderNote(id,seq,was,openParams){
 if(!id){location.hash='#browse';return;}
 var brain=BRAIN,readonly=Boolean(STATUS&&STATUS.readonly);
 view.innerHTML='<div class="k-page k-note"><p class="muted" role="status">Loading the note…</p></div>';
 var c;
 try{c=await api('read_concept',openParams(id));}catch(err){
 if(stale(seq))return;
 view.innerHTML='<div class="k-page k-note"><div class="k-state-box" role="alert">'+
  '<h2>Note not found</h2><p class="muted">'+esc(err.message||'This note could not be opened.')+'</p>'+
  '<a class="link-button" href="#browse">Back to Library</a></div></div>';
 return;
 }
 if(stale(seq))return;
 var fm=c.frontmatter,s=c.signals,title=typeof fm.title==='string'&&fm.title.trim()?fm.title:id;
 document.title=title+' · okbrain';
 if(fm.type==='forwarding'&&typeof fm.filed_to==='string'){
 view.innerHTML='<div class="k-page k-note"><h2>'+esc(title)+'</h2>'+
  '<p>This capture was filed at '+conceptLink(fm.filed_to)+'.</p><div id="c-source"></div></div>';
 mountMarkdownSource(view.querySelector('#c-source'),c.raw);
 return;
 }
 var tags=Array.isArray(fm.tags)?fm.tags.filter((tag=>{return typeof tag==='string';}))
 :(typeof fm.tags==='string'&&fm.tags.trim()?[fm.tags]:[]);
 var inInbox=tags.indexOf('inbox')>=0,verified=Array.isArray(fm.verified)?fm.verified:(fm.verified?[fm.verified]:[]);
 var sources=Array.isArray(fm.sources)?fm.sources:(fm.sources?[fm.sources]:[]);
 var isPrivate=c.private,isComputation=String(fm.type||'').toLowerCase()==='attested computation';
 view.innerHTML=
 '<div class="k-page k-note">'+
  (readonly?readonlyNoticeHtml():'')+
  '<header class="k-note-head">'+
  '<div class="k-note-head-row">'+
  '<code>'+esc(id)+'.md</code>'+
  '<div class="k-note-actions">'+
  (readonly?'':'<a href="'+editHref(id)+'" class="link-button primary">'+icon('edit')+'Edit</a>')+
  '<button type="button" id="c-pane-btn" aria-controls="right-pane" aria-expanded="false">'+icon('link')+'<span>Links</span></button>'+
  '<div class="k-menu-anchor">'+
  '<button type="button" id="c-menu-btn" aria-label="Note actions" aria-haspopup="menu" aria-expanded="false" aria-controls="c-menu">'+icon('more')+'</button>'+
  '<div id="c-menu" class="k-popover" role="menu" aria-label="Note actions" hidden>'+
  '<a role="menuitem" href="'+graphHref(id)+'">Open in graph</a>'+
  '<a role="menuitem" href="'+mapHref(id)+'">Focused map</a>'+
  (readonly?'':'<button role="menuitem" type="button" data-act="verify">Review now</button>')+
  (readonly?'':'<button role="menuitem" type="button" data-act="suggest">Suggest links</button>')+
  '<button role="menuitem" type="button" data-act="copy-link">Copy link</button>'+
  (inInbox&&!readonly?'<button role="menuitem" type="button" data-act="read">Mark read</button>':'')+
  (inInbox&&!readonly?'<a role="menuitem" href="#inbox-file/'+encodeURIComponent(id)+'">File inbox note</a>':'')+
  (!inInbox&&!readonly?'<button role="menuitem" type="button" data-act="move-inbox">Move to Inbox</button>':'')+
  '<button role="menuitem" type="button" data-act="toggle-source">View Markdown source</button>'+
  (readonly?'':'<hr>'+
  (s.status==='deprecated'
  ?'<button role="menuitem" type="button" data-act="restore">Restore (stable)</button>'
  :'<button role="menuitem" type="button" data-act="deprecate">Deprecate</button>')+
  '<button role="menuitem" type="button" class="danger-item" data-act="delete">Delete…</button>')+
  '</div>'+
  '</div>'+
  '</div>'+
  '</div>'+
  '<h2>'+esc(title)+'</h2>'+
  (fm.description?'<p class="k-note-lead">'+esc(fm.description)+'</p>':'')+
  '<div class="k-note-sub">'+
  (fm.type?'<span>'+esc(fm.type)+'</span>':'')+
  (isPrivate?icon('lock')+'Private':'')+
  badges({status:s.status,trust:s.trust,stale:s.stale,staleAfter:fm.stale_after})+
  (tags.length?icon('tag')+tagLinks(tags):'')+
  '</div>'+
  '<div id="c-msg" class="k-note-status" role="status" aria-live="polite"></div>'+
  '</header>'+
  '<div id="c-suggest"></div>'+
  '<div id="c-source" hidden></div>'+
  '<article class="k-note-body concept-body md" id="c-body"></article>'+
  (isComputation?'<section id="c-computation"></section>':'')+
 '</div>';
 if(typeof window.renderBody==='function'){
  var article=_id('c-body');
  window.renderBody(article,c.body,id);
  // A plain repeated title adds no content. Keep formatted headings and links intact.
  var heading=article.firstElementChild;
  if(heading?.tagName==='H1'&&!heading.childElementCount&&heading.textContent.trim()===title.trim())heading.remove();
 }
 if(was&&was!==s.trust&&window.Okb)window.Okb.stamp(view.querySelector('.k-note-sub .badge.trust-'+s.trust));
 var sourceHost=_id('c-source'),sourceMounted=false,msgEl=_id('c-msg'),menuBtn=_id('c-menu-btn'),menu=_id('c-menu'),paneBtn=_id('c-pane-btn');
 var closeMenu=actionMenu(menuBtn,menu);
 menu.addEventListener('click',(async ev=>{
 var link=ev.target.closest('a');
 if(link){closeMenu(false);return;}
 var btn=ev.target.closest('button[data-act]');
 if(!btn)return;
 var act=btn.getAttribute('data-act');
 closeMenu(true);
 if(act==='suggest'){loadSuggestions(_id('c-suggest'),id,'accept','Link');return;}
 if(act==='toggle-source'){
  if(!sourceMounted){mountMarkdownSource(sourceHost,c.raw);sourceMounted=true;}
  sourceHost.hidden=!sourceHost.hidden;
  var det=sourceHost.querySelector('details');
  if(det&&!sourceHost.hidden){det.open=true;det.querySelector('summary').focus();}
  return;
 }
 if(act==='copy-link'){var mdLink='['+title+'](/'+id+'.md)';try{await navigator.clipboard.writeText(mdLink);msgEl.textContent='Copied link '+mdLink;}catch(_){msgEl.textContent=mdLink;}return;}
 if(act==='delete'){
  var ok=await confirmDialog('Delete note?','This removes '+id+'.md from the brain. Git history keeps it if you sync.','Delete note');
  if(!ok||stale(seq))return;
  try{await api('delete_concept',{id});location.hash='#browse';}catch(err){msgEl.innerHTML=errorBox(err);}
  return;
 }
 try{
  if(act==='verify'){await api('review_done',{id});if(!stale(seq))void renderNote(id,seq,s.trust,openParams);}else if(act==='read'){await api('inbox_read',{id});if(!stale(seq))void renderNote(id,seq,undefined,openParams);}else if(act==='move-inbox'){var nextTags=tags.concat(['inbox']).join(', ');await api('write_concept',{id,tags:nextTags});if(!stale(seq)){msgEl.textContent='Moved to Inbox.';void renderNote(id,seq,undefined,openParams);}}else if(act==='deprecate'){await api('write_concept',{id,status:'deprecated'});if(!stale(seq))void renderNote(id,seq,undefined,openParams);}else if(act==='restore'){await api('write_concept',{id,status:'stable'});if(!stale(seq))void renderNote(id,seq,undefined,openParams);}
 }catch(err){if(!stale(seq))msgEl.innerHTML=errorBox(err);}
 }));
 _id('c-suggest').addEventListener('click',(ev=>{var btn=ev.target.closest('button[data-act="accept"]');if(btn)acceptSuggestion(btn,id);}));
 if(isComputation){
 var compHost=_id('c-computation');
 window.okbLoader.ensure('computation').then((()=>{
  if(stale(seq)||!compHost||!compHost.isConnected)return;
  window.okbComputation.mount(compHost,{id,frontmatter:fm,readonly,api,detached:()=>stale(seq),reload:()=>{void renderNote(id,seq,s.trust,openParams);},});
 }),(()=>{if(!stale(seq)&&compHost&&compHost.isConnected)window.okbLoader.renderError(compHost,(()=>{void renderNote(id,seq,s.trust,openParams);}));}));
 }
 var neighborDepth=1,neighborsCache=null;
 function renderLinkList(items,container){
 container.replaceChildren();
 if(!items.length){container.innerHTML='<span class="muted">None</span>';return;}
 var ul=_el('ul',{className:'k-pane-links',_a:[['data-via','link']]}),limit=3;
 function drawItems(expanded){
  ul.replaceChildren();
  var shown=expanded?items:items.slice(0,limit);
  shown.forEach(((note,idx)=>{ul.appendChild(_el('li',{innerHTML:conceptLink(note.id,note.title||note.id),_a:[['data-rank',String(idx+1)]]}));}));
  if(!expanded&&items.length>limit){
  var moreLi=document.createElement('li');
  moreLi.appendChild(_el('button',{type:'button',className:'k-link-more',textContent:(items.length-limit)+' more',onclick:()=>{drawItems(true);}}));
  ul.appendChild(moreLi);
  }
 }
 drawItems(false);
 container.appendChild(ul);
 }
 function openNotePane(){
 if(!window.okbShell)return;
 if(window.okbShell.pane.isOpen('note-meta')){window.okbShell.pane.close();return;}
 paneBtn.setAttribute('aria-expanded','true');
 window.okbShell.pane.open({
  id:'note-meta',
  title:'Links and provenance',
  routeBound:true,
  onClose:()=>{if(paneBtn.isConnected)paneBtn.setAttribute('aria-expanded','false');},
  render:body=>{
  body.innerHTML=
  '<div class="k-pane-stack">'+
  '<section class="k-pane-group">'+
  '<div class="k-pane-row"><strong>Links to</strong><span class="muted" data-out-count></span></div>'+
  '<div data-out-list><span class="muted">Loading…</span></div>'+
  '</section>'+
  '<section class="k-pane-group">'+
  '<div class="k-pane-row"><strong>Linked from</strong><span class="muted" data-in-count></span></div>'+
  '<div data-in-list><span class="muted">Loading…</span></div>'+
  '</section>'+
  '<div data-farther-list></div>'+
  '<dl class="k-pane-dl">'+
  '<dt>Source</dt><dd data-pane-sources></dd>'+
  '<dt>Created</dt><dd>'+R.actorLine(fm.generated)+(fm.timestamp&&!fm.generated?' <span class="muted">('+esc(fm.timestamp)+')</span>':'')+'</dd>'+
  '<dt>Reviewed</dt><dd>'+(verified.length?verified.map(R.actorLine).join('<br>'):'<span class="muted">never</span>')+'</dd>'+
  '<dt>Privacy</dt><dd>'+(isPrivate?'private (db_only)':'shared')+'</dd>'+
  (tags.length?'<dt>Tags</dt><dd>'+tagLinks(tags)+'</dd>':'')+
  (fm.type==='claim'?'<dt>Confidence</dt><dd>'+esc(fm.confidence)+'%'+(fm.resolve_by?' · resolve by '+esc(fm.resolve_by):'')+(fm.outcome?' · <strong>'+esc(fm.outcome)+'</strong>':' · open')+'</dd>':'')+
 (c.localUsage?'<dt>Local usage</dt><dd>'+esc(c.localUsage.note.opens+(c.localUsage.note.opens===1?' open · ':' opens · ')+c.localUsage.note.citations+(c.localUsage.note.citations===1?' Ask citation':' Ask citations'))+'</dd>':'')+
  '</dl>'+
  '<details class="k-pane-details"><summary>Details</summary>'+
  '<dl class="k-pane-dl">'+
  '<dt>Path</dt><dd><code>'+esc(id)+'.md</code></dd>'+
  '<dt>Status</dt><dd>'+esc(s.status)+' · '+esc(s.trust)+'</dd>'+
  (fm.resource?'<dt>Resource</dt><dd>'+R.resourceLink(fm.resource)+'</dd>':'')+
  (fm.stale_after?'<dt>Stale after</dt><dd>'+esc(fm.stale_after)+'</dd>':'')+
  (isComputation?'<dt>Runtime</dt><dd>'+esc(fm.runtime||'(missing)')+'</dd>':'')+
  '</dl>'+
  '<form class="k-depth-form"><label class="field"><span>Neighborhood depth</span>'+
  '<input name="depth" type="number" min="1" max="6" value="'+esc(neighborDepth)+'"></label>'+
  '<button type="submit">Show links</button></form>'+
  '</details>'+
  '</div>';
  var srcEl=body.querySelector('[data-pane-sources]');
  if(!sources.length)srcEl.innerHTML=fm.resource?R.resourceLink(fm.resource):'<span class="muted">Written in brain</span>';else{
  var drawSources=ids=>{srcEl.innerHTML=R.sourcesList(sources,c.localUsage?.sources,{baseId:id,hrefFor:conceptHref,known:target=>ids.has(target)});};
  drawSources(new Set());
  if(sources.some(source=>R.sourceNoteCandidates(source?.resource??source,id))){
   api('list_concepts',{}).then(ids=>{if(!stale(seq)&&srcEl.isConnected)drawSources(new Set(ids));}).catch(()=>{});
  }
  }
  var outCount=body.querySelector('[data-out-count]'),inCount=body.querySelector('[data-in-count]'),outList=body.querySelector('[data-out-list]');
  var inList=body.querySelector('[data-in-list]'),fartherEl=body.querySelector('[data-farther-list]');
  async function loadNeighbors(depth){
  if(STATUS&&!STATUS.hasIndex){
  outCount.textContent='';
  inCount.textContent='';
  outList.innerHTML=readonly
  ?'<span class="muted">No local search index on this read-only brain.</span>'
  :'<span class="muted">No search index yet.</span> <button type="button" data-pane-index>Rebuild index</button>';
  inList.innerHTML='<span class="muted">—</span>';
  var idxBtn=outList.querySelector('[data-pane-index]');
  if(idxBtn)idxBtn.addEventListener('click',(async()=>{idxBtn.disabled=true;try{await buildLocalIndex(brain);if(body.isConnected&&!stale(seq))void loadNeighbors(depth);}catch(err){if(body.isConnected)outList.innerHTML=errorBox(err);}}));
  return;
  }
  try{
  var neighbors=(depth===1&&neighborsCache)?neighborsCache:await api('graph_neighbors',{id,depth});
  if(depth===1)neighborsCache=neighbors;
  if(!body.isConnected||stale(seq))return;
  var out=neighbors.filter((n=>{return n.dir==='out'||n.dir==='both';})),back=neighbors.filter((n=>{return n.dir==='in'||n.dir==='both';}));
  outCount.textContent=String(out.length);
  inCount.textContent=String(back.length);
  renderLinkList(out,outList);
  renderLinkList(back,inList);
  var farther=new Map();
  neighbors.forEach((n=>{if(n.depth<=1)return;if(!farther.has(n.depth))farther.set(n.depth,[]);farther.get(n.depth).push(n);}));
  fartherEl.replaceChildren();
  farther.forEach(((group,hops)=>{
  var sec=_el('section',{className:'k-pane-group',innerHTML:'<div class="k-pane-row"><strong>'+esc(hops)+' hops away</strong><span class="muted">'+group.length+'</span></div><div data-hop-list></div>'});
  renderLinkList(group,sec.querySelector('[data-hop-list]'));
  fartherEl.appendChild(sec);
  }));
  }catch(err){if(!body.isConnected||stale(seq))return;outList.innerHTML=errorBox(err);inList.replaceChildren();}
  }
  var depthForm=body.querySelector('.k-depth-form');
  if(depthForm){
  depthForm.addEventListener('submit',(ev=>{
  ev.preventDefault();
  var val=Number(depthForm.elements.depth.value);
  neighborDepth=Number.isFinite(val)&&val>=1?Math.min(6,Math.round(val)):1;
  neighborsCache=null;
  void loadNeighbors(neighborDepth);
  }));
  }
  void loadNeighbors(neighborDepth);
  },
 });
 }
 paneBtn.addEventListener('click',openNotePane);
 setPaneToggle(openNotePane);
}
function renderAnswerMarkdown(outEl,result,onCiteClick){
 var citations=Array.isArray(result.citations)?result.citations:[];
 var referenced=new Map(citations.map(((item,idx)=>[item.id,{citation:item,num:idx+1,idx}])));
 var tpl=_el('template',{innerHTML:R.renderMarkdown(result.answer||'')});
 tpl.content.querySelectorAll('img').forEach((img=>{img.replaceWith(img.alt||'');}));
 outEl.replaceChildren(tpl.content);
 R.wireLinks(outEl,{baseId:'',hrefFor:conceptHref,known:id=>referenced.has(id)});
 if(!referenced.size)return;
 var walker=document.createTreeWalker(outEl,NodeFilter.SHOW_TEXT),nodes=[];
 while(walker.nextNode()){var parent=walker.currentNode.parentElement;if(parent&&!parent.closest('a,code,pre'))nodes.push(walker.currentNode);}
 nodes.forEach((node=>{
 var text=node.textContent||'',matches=Array.from(text.matchAll(/\[([^\][\n]+)\]/gu)).filter((m=>referenced.has(m[1].trim())));
 if(!matches.length)return;
 var frag=document.createDocumentFragment(),offset=0;
 matches.forEach((m=>{
  var entry=referenced.get(m[1].trim());
  if(m.index>offset)frag.append(text.slice(offset,m.index));
  var btn=_el('button',{type:'button',className:'k-cite-chip',textContent:'['+entry.num+']',onclick:()=>{onCiteClick(entry.idx);},_a:[['aria-label','Inspect citation '+entry.num+': '+(entry.citation.title||entry.citation.id)]]});
  frag.append(btn);
  offset=m.index+m[0].length;
 }));
 if(offset<text.length)frag.append(text.slice(offset));
 node.replaceWith(frag);
 }));
}
function buildAnswerActions(question,result,current,onCitations){
 var wrap=_el('div',{className:'k-answer-actions'}),citeBtn=_el('button',{type:'button'}),count=Array.isArray(result.citations)?result.citations.length:0;
 citeBtn.textContent=count?'Citations ('+count+')':'Citations';
 citeBtn.addEventListener('click',(()=>{onCitations(0);}));
 wrap.appendChild(citeBtn);
 if(typeof result.answer==='string'&&result.answer.trim()){
 var copyBtn=_el('button',{type:'button',textContent:'Copy'});
 wrap.appendChild(copyBtn);
 var status=_el('span',{className:'muted k-action-status',_a:[['role','status']]});
 var citationsMd=(result.citations||[]).flatMap((citation=>{
  if(typeof citation?.id!=='string')return[];
  var parts=citation.id.split('/');
  if(parts.some((part=>{return!part||part==='.'||part==='..'||/[\\\x00]/u.test(part);})))return[];
  var path=parts.map((part=>encodeURIComponent(part).replace(/[()]/g,(ch=>{return ch==='('?'%28':'%29';})))).join('/');
  var label=typeof citation.title==='string'&&citation.title.trim()?citation.title:citation.id;
  var safeTitle=label.replace(/\s+/g,' ').replace(/[\\\[\]`*_<>~&]/g,'\\$&');
  return['- ['+safeTitle+'](/'+path+'.md)'];
 }));
 var quoted=question.split('\n').map((line=>{return'> '+line;})).join('\n');
 var md='## Question\n\n'+quoted+'\n\n'+
  (citationsMd.length?'## Verified citations\n\n'+citationsMd.join('\n')+'\n\n':'')+
  '## Answer\n\n'+result.answer;
 copyBtn.addEventListener('click',(async()=>{
  try{
  if(!navigator.clipboard||!navigator.clipboard.writeText)throw new Error('no clipboard');
  await navigator.clipboard.writeText(md);
  if(!wrap.isConnected||!current())return;
  var oldFb=wrap.querySelector('[data-copy-fallback]');
  if(oldFb)oldFb.hidden=true;
  status.textContent='Answer Markdown copied.';
  }catch(_){
  if(!wrap.isConnected||!current())return;
  var fb=wrap.querySelector('[data-copy-fallback]');
  if(!fb){
  fb=document.createElement('label');
  fb.className='field';
  fb.style.width='100%';
  fb.dataset.copyFallback='1';
  fb.innerHTML='<span>Answer Markdown</span><textarea rows="8" readonly spellcheck="false"></textarea>';
  wrap.appendChild(fb);
  }
  var ta=fb.querySelector('textarea');
  ta.value=md;
  fb.hidden=false;
  ta.focus();
  ta.select();
  status.textContent='Use your copy shortcut to copy the selected answer Markdown.';
  }
 }));
 var canSave=typeof result.draftReceipt==='string'&&result.draftReceipt&&STATUS&&STATUS.readonly===false;
 var saveBtn=_el('button',{type:'button',textContent:'Save as note'});
 if(!canSave){saveBtn.disabled=true;saveBtn.title=STATUS&&STATUS.readonly?'This brain is read-only.':'Only completed answers can be saved.';}
 wrap.appendChild(saveBtn);
 wrap.appendChild(status);
 if(canSave){
  var confirmBox=_el('div',{className:'k-save-confirm',hidden:true}),brainName=(STATUS&&(STATUS.brain||basename(STATUS.bundle)))||'this brain';
  confirmBox.innerHTML='<p>Save the question, answer, and verified citations in <strong>'+esc(brainName)+'</strong> as a private draft?</p>'+
  '<div class="k-save-confirm-row"><button type="button" data-confirm-save>Save private draft</button>'+
  '<button type="button" data-cancel-save>Cancel</button></div>';
  wrap.appendChild(confirmBox);
  saveBtn.addEventListener('click',(()=>{confirmBox.hidden=!confirmBox.hidden;if(!confirmBox.hidden)confirmBox.querySelector('[data-confirm-save]').focus();}));
  confirmBox.querySelector('[data-cancel-save]').addEventListener('click',(()=>{confirmBox.hidden=true;saveBtn.focus();}));
  var doSave=confirmBox.querySelector('[data-confirm-save]');
  doSave.addEventListener('click',(async()=>{
  doSave.disabled=true;
  saveBtn.disabled=true;
  status.textContent='Saving…';
  try{
  var res=await fetch('/api/ask/private-draft',{
  method:'POST',
  headers:headers({'content-type':'application/json'}),
  body:JSON.stringify({receipt:result.draftReceipt,question,answer:result.answer,citations:result.citations,provider:result.provider,model:result.model,}),
  });
  var payload=await res.json();
  if(!res.ok)throw new Error(payload.error||'Could not save private draft.');
  if(!wrap.isConnected||!current())return;
  await refreshStatus(true);
  confirmBox.hidden=true;
  saveBtn.remove();
  status.innerHTML=(payload.result.created?'Saved as note. ':'Already saved. ')+
  conceptLink(payload.result.id,'Open note');
  }catch(err){if(wrap.isConnected&&current()){status.textContent=err.message||'Could not save.';doSave.disabled=false;saveBtn.disabled=false;}}
  }));
 }
 }
 return wrap;
}
function createAskWorkspace(opts){
 var mode=opts.mode,arg=opts.arg,current=opts.current,brain=BRAIN,readonly=Boolean(STATUS&&STATUS.readonly),convId=arg&&ID_RE.test(arg)?arg:null;
 var convTitle=mode==='ask-plan'?'Ask with ChatGPT':'Ask',turns=[],ready=!convId,previous=null,includePrev=false,activeCitations=[];
 var inProgress=false,pendingTurnId=null;
 view.innerHTML=
 '<div class="k-page k-ask">'+
  '<header class="k-ask-head"'+(convId?'':' hidden')+'>'+
  '<h2 data-k-ask-title>'+esc(convTitle)+'</h2>'+
  '<div class="k-ask-head-actions">'+
  '<button type="button" data-k-open-cites aria-controls="right-pane" aria-expanded="false">'+icon('panel-right')+'<span>Citations</span></button>'+
  '<div class="k-menu-anchor">'+
  '<button type="button" data-k-conv-menu-btn aria-label="Conversation actions" aria-haspopup="menu" aria-expanded="false">'+icon('more')+'</button>'+
  '<div class="k-popover" role="menu" aria-label="Conversation actions" data-k-conv-menu hidden>'+
  '<a role="menuitem" href="'+threadHref(mode)+'">New conversation</a>'+
  '<button role="menuitem" type="button" data-conv-rename hidden>Rename conversation</button>'+
  '<button role="menuitem" type="button" class="danger-item" data-conv-delete hidden>Delete conversation…</button>'+
  '</div>'+
  '</div>'+
  '</div>'+
  '</header>'+
  '<div class="k-ask-banner" data-k-ask-banner></div>'+
  '<div class="k-ask-scroll">'+
  '<div class="k-ask-thread">'+
  '<div data-k-ask-empty></div>'+
  '<div data-k-ask-turns></div>'+
  '<div data-k-ask-live class="k-exchange" hidden></div>'+
  '</div>'+
  '</div>'+
  '<div class="k-ask-composer-wrap" data-k-ask-composer></div>'+
 '</div>';
 var titleEl=view.querySelector('[data-k-ask-title]'),citesBtn=view.querySelector('[data-k-open-cites]'),menuBtn=view.querySelector('[data-k-conv-menu-btn]');
 var menuEl=view.querySelector('[data-k-conv-menu]'),renameBtn=menuEl.querySelector('[data-conv-rename]'),deleteBtn=menuEl.querySelector('[data-conv-delete]');
 var bannerEl=view.querySelector('[data-k-ask-banner]'),emptyEl=view.querySelector('[data-k-ask-empty]'),turnsEl=view.querySelector('[data-k-ask-turns]');
 var liveEl=view.querySelector('[data-k-ask-live]'),composerHost=view.querySelector('[data-k-ask-composer]');
 var closeConvMenu=actionMenu(menuBtn,menuEl);
 function syncMenuItems(){var canManage=Boolean(convId&&!readonly&&!inProgress);renameBtn.hidden=!canManage;deleteBtn.hidden=!canManage;}
 renameBtn.addEventListener('click',(async()=>{
 closeConvMenu(true);
 if(!convId||!current()||inProgress)return;
 var dlg=_el('dialog',{className:'k-dialog',innerHTML:'<form class="k-dialog-body" method="dialog"><h3>Rename conversation</h3>'+
  '<label class="field"><span>Title</span><input name="title" maxlength="100" value="'+esc(convTitle)+'" required></label>'+
  '<div class="k-dialog-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Rename</button></div></form>'});
 document.body.appendChild(dlg);
 dlg.querySelector('[data-cancel]').addEventListener('click',(()=>{dlg.close();dlg.remove();}));
 dlg.querySelector('form').addEventListener('submit',(async ev=>{
  ev.preventDefault();
  var nextTitle=dlg.querySelector('input').value.trim();
  if(!nextTitle)return;
  try{
  var renamed=await conversationApi({action:'rename',id:convId,title:nextTitle});
  dlg.close();
  dlg.remove();
  if(!current())return;
  convTitle=renamed.title;
  titleEl.textContent=convTitle;
  void refreshRecentSidebar(true);
  }catch(err){dlg.close();dlg.remove();if(current())bannerEl.innerHTML=errorBox(err);}
 }));
 dlg.showModal();
 dlg.querySelector('input').select();
 }));
 deleteBtn.addEventListener('click',(async()=>{
 closeConvMenu(true);
 if(!convId||!current()||inProgress)return;
 var ok=await confirmDialog('Delete conversation?','This removes the saved conversation from this brain.','Delete');
 if(!ok||!current())return;
 try{await conversationApi({action:'delete',id:convId,confirm:true});void refreshRecentSidebar(true);if(current())location.hash=threadHref(mode);}catch(err){if(current())bannerEl.innerHTML=errorBox(err);}
 }));
 var composer=mountComposer(composerHost,{
 initialMode:'ask',
 planMode:mode==='ask-plan',
 planModel:opts.initialPlanModel||'',
 askPlaceholder:convId?'Ask a follow-up':'Ask your brain, or write a note',
 notePlaceholder:'Write a note',
 onSwitchRoute:(targetHash,draftText,planModel)=>{if(draftText&&draftText.trim())K.setPendingAsk({question:draftText.trim(),planMode:targetHash.startsWith('#ask-plan'),planModel,draftOnly:true});location.hash=targetHash;},
 onPlanModelChange:opts.onPlanModelChange,
 onAskSubmit:opts.onSubmit,
 onStop:opts.onStop,
 });
 function syncPreviousControls(){
 var slot=composer.historySlot;
 if(!previous){slot.hidden=true;slot.replaceChildren();return;}
 slot.hidden=false;
 slot.innerHTML=
  '<label class="k-history-check"><input type="checkbox" data-k-inc-prev'+(includePrev?' checked':'')+'>'+
  '<span>Include previous exchange</span></label>'+
  '<details class="k-history-preview"'+(includePrev?' open':'')+'><summary>Preview included exchange</summary>'+
  '<pre>'+esc('You\n'+previous.question+'\n\nAnswer\n'+previous.answer)+'</pre>'+
  '</details>';
 slot.querySelector('[data-k-inc-prev]').addEventListener('change',(ev=>{
  includePrev=ev.target.checked;
  var det=slot.querySelector('details');
  if(det)det.open=includePrev;
  if(window.okbShell&&window.okbShell.pane.isOpen('citations'))openCitationsPane(activeCitations,{focus:false,forceRender:true});
 }));
 }
 function openCitationsPane(citations,paneOpts){
 if(!window.okbShell)return;
 var o=paneOpts||{};
 activeCitations=Array.isArray(citations)?citations:activeCitations;
 if(o.toggle&&window.okbShell.pane.isOpen('citations')){window.okbShell.pane.close();return;}
 citesBtn.setAttribute('aria-expanded','true');
 window.okbShell.pane.open({
  id:'citations',
  title:'Citations',
  routeBound:true,
  focus:o.focus!==false,
  onClose:()=>{if(citesBtn.isConnected)citesBtn.setAttribute('aria-expanded','false');},
  render:body=>{
  body.replaceChildren();
  var wrap=_el('div',{className:'k-pane-stack'});
  if(!activeCitations.length)wrap.appendChild(_el('p',{className:'muted',textContent:'Sources appear here when an answer cites a note.'}));else{
  var list=_el('ol',{className:'k-cite-list',_a:[['data-via','link']]});
  activeCitations.forEach(((cit,idx)=>{
  var li=_el('li',{className:'k-cite-card',_a:[['data-rank',String(idx+1)]]});
  if(o.highlight===idx)li.classList.add('is-highlighted');
  li.innerHTML=
  '<div class="k-cite-head">'+
  '<span class="k-cite-num">['+(idx+1)+']</span>'+
  '<strong class="k-cite-title">'+esc(cit.title||cit.id)+'</strong>'+
  '</div>'+
  '<div class="k-cite-path"><code>'+esc(cit.id)+'.md</code></div>'+
  '<p class="k-cite-excerpt muted" data-cite-excerpt>Loading excerpt…</p>'+
  '<div class="k-cite-links">'+
  '<a class="link-button small" href="'+conceptHref(cit.id)+'">Open note</a>'+
  '<a class="k-subtle-link" href="'+graphHref(cit.id)+'">Graph</a>'+
  '</div>';
  list.appendChild(li);
  var excerptEl=li.querySelector('[data-cite-excerpt]');
  api('read_concept',{id:cit.id}).then((note=>{
  if(!excerptEl.isConnected||!current())return;
  var txt=String(note.body||'').replace(/\s+/g,' ').trim();
  excerptEl.textContent=txt?'"'+txt.slice(0,180)+(txt.length>180?'…':'')+'"':'No body text.';
  })).catch((()=>{if(excerptEl.isConnected)excerptEl.textContent='';}));
  }));
  wrap.appendChild(list);
  }
  if(previous){
  var prevBox=_el('section',{className:'k-pane-prev',innerHTML:'<div>Previous exchange included: <strong>'+(includePrev?'yes':'no')+'</strong></div>'+
  '<button type="button" data-pane-toggle-prev>'+(includePrev?'Exclude':'Include')+'</button>'});
  prevBox.querySelector('[data-pane-toggle-prev]').addEventListener('click',(()=>{includePrev=!includePrev;syncPreviousControls();openCitationsPane(activeCitations,{focus:false});}));
  wrap.appendChild(prevBox);
  }
  body.appendChild(wrap);
  if(typeof o.highlight==='number'){var target=wrap.querySelectorAll('.k-cite-card')[o.highlight];if(target)target.scrollIntoView({block:'nearest'});}
  },
 });
 }
 citesBtn.addEventListener('click',(()=>{openCitationsPane(activeCitations,{toggle:true});}));
 setPaneToggle((()=>{openCitationsPane(activeCitations,{toggle:true});}));
 function drawTurns(){
 turnsEl.replaceChildren();
 turns.forEach((t=>{
  var box=_el('div',{className:'k-exchange'}),qEl=_el('div',{className:'k-question',textContent:t.question}),aEl=_el('article',{className:'k-answer'});
  var body=_el('div',{className:'md k-answer-body'});
  renderAnswerMarkdown(body,t.result,(idx=>{openCitationsPane(t.result.citations||[],{highlight:idx});}));
  var actions=buildAnswerActions(t.question,t.result,current,(idx=>{openCitationsPane(t.result.citations||[],{highlight:idx});}));
  var model=[t.result.provider,t.result.model].filter(Boolean).join(' · ');
  if(model)aEl.appendChild(_el('div',{className:'k-ask-ctx',textContent:model}));
  aEl.append(body,actions);
  box.append(qEl,aEl);
  turnsEl.appendChild(box);
 }));
 emptyEl.hidden=turns.length>0||!liveEl.hidden;
 }
 function showEmptySuggestions(noteCount){
 if(turns.length>0||convId||inProgress||!liveEl.hidden){emptyEl.hidden=true;return;}
 emptyEl.hidden=false;
 if(noteCount===0){emptyEl.innerHTML='<div class="k-state-box"><p>Add notes to give your questions a source.</p>'+'<a class="link-button" href="#add">Add notes</a></div>';return;}
 var prompts=[['clock','What have I saved recently?'],['tag','Which topics appear in my notes?'],['list','Summarize my sources'],['graph','Find related notes and explain the links']];
 emptyEl.innerHTML='<div class="k-ask-empty"><h3>Ask across your notes</h3>'+
  '<p class="muted">Follow citations back to the original notes. Pick a question to edit before sending.</p>'+
  '<div class="k-suggestions">'+prompts.map(([glyph,p])=>'<button type="button" data-k-suggest="'+esc(p)+'">'+icon(glyph)+'<span>'+esc(p)+'</span>'+icon('arrow-right')+'</button>').join('')+'</div></div>';
 emptyEl.querySelectorAll('[data-k-suggest]').forEach(btn=>btn.addEventListener('click',()=>{
  if(composer.form.inert||composer.form.dataset.mode!=='ask')return;
  var input=composer.input;
  var next=(input.value.trim()?'\n':'')+btn.dataset.kSuggest;
  if(input.value.length+next.length>input.maxLength){input.focus();return;}
  input.value+=next;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.focus();
 }));
 }
 if(convId){
 emptyEl.hidden=false;
 emptyEl.innerHTML='<p class="muted" role="status">Loading the conversation…</p>';
 void conversationApi(convId).then((stored=>{
  if(!current())return;
  turns=stored.turns||[];
  ready=true;
  convTitle=stored.title||convTitle;
  titleEl.textContent=convTitle;
  previous=stored.previous||null;
  includePrev=false;
  syncPreviousControls();
  syncMenuItems();
  drawTurns();
  if(turns.length){
   activeCitations=turns[turns.length-1].result.citations||[];
   turnsEl.lastElementChild.scrollIntoView({block:'start'});
  }
 }),(err=>{
  if(!current())return;
  ready=true;
  emptyEl.innerHTML='<div class="k-state-box" role="alert"><p>'+esc(err.message||'Could not load conversation.')+'</p>'+
  '<a class="link-button" href="'+threadHref(mode)+'">Start new conversation</a></div>';
 }));
 }else{syncMenuItems();void api('list_concepts',{}).then((ids=>{if(!current())return;showEmptySuggestions(Array.isArray(ids)?ids.length:1);})).catch((()=>{if(current())showEmptySuggestions(1);}));}
 return{
 composer,
 bannerEl,
 liveEl,
 isReady:()=>ready,
 nextConversationPayload:()=>{
  if(readonly)return null;
  var nextId=convId||(crypto.randomUUID?crypto.randomUUID():null),turn=crypto.randomUUID?crypto.randomUUID():null;
  if(!nextId||!turn)return null;
  pendingTurnId={id:nextId,turn};
  return{id:nextId,turn,previous:previous?previous.id:null,includePrevious:Boolean(previous&&includePrev),};
 },
 startLive:question=>{
  inProgress=true;
  titleEl.parentElement.hidden=false;
  syncMenuItems();
  emptyEl.hidden=true;
  liveEl.hidden=false;
  liveEl.innerHTML=
  '<div class="k-question">'+esc(question)+'</div>'+
  '<article class="k-answer">'+
  '<div class="k-ask-status muted" role="status" data-live-status>Finding sources…</div>'+
  '<div class="k-ask-ctx" data-live-ctx></div>'+
  '<div class="md k-answer-body" data-live-body></div>'+
  '<div data-live-footer></div>'+
  '</article>';
  composer.setStreaming(true);
  liveEl.scrollIntoView({block:'start'});
  return{statusEl:liveEl.querySelector('[data-live-status]'),ctxEl:liveEl.querySelector('[data-live-ctx]'),bodyEl:liveEl.querySelector('[data-live-body]'),footerEl:liveEl.querySelector('[data-live-footer]'),};
 },
 finishTurn:(question,result)=>{
  inProgress=false;
  composer.setStreaming(false);
  var saved=pendingTurnId&&!result.conversationError;
  if(saved){
  var isNew=!convId;
  convId=pendingTurnId.id;
  if(isNew){convTitle=question.replace(/\s+/g,' ').trim().slice(0,100);titleEl.textContent=convTitle;current.replaceHash(threadHref(mode,convId));}
  turns.push({id:pendingTurnId.turn,at:new Date().toISOString(),question,result});
  previous={id:pendingTurnId.turn,question,answer:result.answer};
  includePrev=false;
  syncPreviousControls();
  liveEl.hidden=true;
  liveEl.replaceChildren();
  drawTurns();
  void refreshRecentSidebar(true);
  }else{
  var body=liveEl.querySelector('[data-live-body]'),statusEl=liveEl.querySelector('[data-live-status]'),footer=liveEl.querySelector('[data-live-footer]');
  if(statusEl)statusEl.textContent=result.conversationError||'';
  if(body){renderAnswerMarkdown(body,result,(idx=>{openCitationsPane(result.citations||[],{highlight:idx});}));}
  if(footer){footer.replaceChildren(buildAnswerActions(question,result,current,(idx=>{openCitationsPane(result.citations||[],{highlight:idx});})));}
  }
  pendingTurnId=null;
  syncMenuItems();
  activeCitations=Array.isArray(result.citations)?result.citations:[];
  if(activeCitations.length&&window.innerWidth>=1200)openCitationsPane(activeCitations,{focus:false});else if(window.okbShell&&window.okbShell.pane.isOpen('citations'))openCitationsPane(activeCitations,{focus:false});
 },
 failLive:(message,options)=>{
  inProgress=false;
  pendingTurnId=null;
  composer.setStreaming(false);
  syncMenuItems();
  var o=options||{},statusEl=liveEl.querySelector('[data-live-status]'),footer=liveEl.querySelector('[data-live-footer]');
  if(statusEl)statusEl.textContent=message;
  if(footer){footer.replaceChildren();if(typeof o.onRetry==='function')footer.appendChild(_el('button',{type:'button',textContent:o.aborted?'Ask again':'Retry',onclick:o.onRetry}));}
 },
 openCitations:openCitationsPane,
 getBrain:()=>brain,
 };
}
function renderAsk(arg,seq,answerViewCurrent){
 var current=answerViewCurrent(seq),handoff=K.consumePendingAsk();
 var ws=createAskWorkspace({mode:'ask',arg,current,onStop:()=>{if(U.getActiveAskAbort())U.getActiveAskAbort().abort();},onSubmit:payload=>{void runAsk(payload);},});
 if(window.okbShell&&window.okbShell.setRunStopHandler){window.okbShell.setRunStopHandler((()=>{if(U.getActiveAskAbort()){U.getActiveAskAbort().abort();return true;}return false;}));}
 async function runAsk(payload){
 if(!payload.question||U.getActiveAskAbort()||!current()||!ws.isReady())return;
 var submitRev=ws.composer.getRevision(),ctrl=new AbortController();
 U.setActiveAskAbort(ctrl);
 var next=ws.nextConversationPayload(),live=ws.startLive(payload.question),draft=document.createTextNode('');
 live.bodyEl.classList.add('ask-partial');
 live.bodyEl.replaceChildren(draft);
 if(window.Okb)window.Okb.busy(true);
 try{
  var res=await fetch('/api/ask/stream',{
  method:'POST',
  headers:headers({'content-type':'application/json'}),
  body:JSON.stringify({question:payload.question,profile:payload.profile,'include-private':Boolean(payload.includePrivate),...(next?{conversation:next}:{}),}),
  signal:ctrl.signal,
  });
  await readAnswerEvents(res,((event,data)=>{
  if(!current())return;
  if(event==='context'){live.statusEl.textContent='Writing the answer…';live.ctxEl.innerHTML=data.length?'<span class="muted">Reading</span> '+citationLinks(data):'';}else if(event==='delta')draft.appendData(data.text);else if(event==='done'){live.bodyEl.classList.remove('ask-partial');ws.composer.clearIfUnchanged(submitRev);ws.finishTurn(payload.question,data.result);}
  }));
 }catch(err){
  if(!current())return;
  var aborted=ctrl.signal.aborted;
  if(isNetworkError(err)&&window.okbShell)window.okbShell.setOffline(true);
  ws.failLive(aborted?'Answer stopped.':(err.message||'Could not get an answer.'),{aborted,onRetry:()=>{void runAsk(payload);},});
 }finally{if(U.getActiveAskAbort()===ctrl)U.setActiveAskAbort(null);if(window.Okb)window.Okb.busy(false);}
 }
 if(handoff&&handoff.question){ws.composer.input.value=handoff.question;if(!handoff.draftOnly)void runAsk(handoff);}
}
function renderAdd(arg,seq,fromSources){
 var brain=BRAIN,name=STATUS?(STATUS.brain||basename(STATUS.bundle)):'this brain',readonly=Boolean(STATUS&&STATUS.readonly);
 var urlPattern=/^https?:\/\/\S+$/i;
 view.innerHTML=
 '<div class="k-page k-add">'+
  '<header class="k-page-head"><h2>Add to your brain</h2></header>'+
  (readonly?readonlyNoticeHtml():'')+
  '<section class="k-add-capture" aria-label="Quick add">'+
  '<form id="k-add-form" class="k-add-box">'+
  '<textarea id="k-add-input" rows="2" placeholder="Paste text or a link" aria-label="Paste text or a link" required'+(readonly?' disabled':'')+'></textarea>'+
  '<div id="k-add-note-opts" class="k-add-extra" hidden>'+
  '<div class="grid"><label class="field"><span>Title</span><input id="k-add-title" placeholder="First line by default"></label>'+
  '<label class="field"><span>Tags</span><input id="k-add-tags" placeholder="Comma-separated"></label></div>'+
  '</div>'+
  '<div id="k-add-url-opts" class="k-add-extra" hidden>'+
  '<div class="grid"><label class="field"><span>Quote</span><input id="k-add-quote" placeholder="Optional highlight"></label>'+
  '<label class="field"><span>Tags</span><input id="k-add-clip-tags" placeholder="Comma-separated"></label></div>'+
  '<div class="row"><label class="k-check-row"><input type="checkbox" id="k-add-read"> <span>Already read</span></label>'+
  '<label class="k-check-row"><input type="checkbox" id="k-add-autotag"> <span>Suggest tags with AI</span></label></div>'+
  '</div>'+
  '<div class="k-add-bar">'+
  '<button type="button" id="k-add-toggle-opts" class="k-meta-btn" aria-expanded="false"'+(readonly?' disabled':'')+'>'+icon('settings')+'Options</button>'+
  '<button type="submit" id="k-add-submit" class="primary" disabled>Save to inbox</button>'+
  '</div>'+
  '</form>'+
  '<div id="k-add-status" class="k-add-status" role="status" aria-live="polite"></div>'+
  '<div class="k-add-quick-uploads">'+
  '<button type="button" id="k-upload-files"'+(readonly?' disabled':'')+'>'+icon('add')+'Upload Markdown</button>'+
  '<button type="button" id="k-upload-folder"'+(readonly?' disabled':'')+'>'+icon('folder')+'Upload a folder</button>'+
  '</div>'+
  '</section>'+
  '<section id="add-sources" class="k-sources-section" aria-labelledby="k-sources-heading">'+
  '<h3 id="k-sources-heading">Sources</h3>'+
  '<p class="muted">Preview selected items before saving private drafts in <strong>'+esc(name)+'</strong>.</p>'+
  '<div class="k-source-rows">'+[
   ['conversations','ask','Conversation exports','ChatGPT or Claude JSON'],
   ['files','bookmarks','Bookmarks and Markdown','HTML, Markdown files or folders'],
   ['notion','note','Notion export','Export files or live pages'],
   ['live','link','Live sources','Google Drive, Slack or Linear'],
   ['offline','mail','Email and calendar','EML or ICS files'],
  ].map(([key,glyph,label,hint])=>
   '<div class="k-source-item" data-src-row="'+key+'">'+
    '<button type="button" class="k-source-row-bar" data-open-src="'+key+'" aria-controls="k-src-'+key+'" aria-expanded="false">'+
    icon(glyph)+'<span><strong>'+label+'</strong><span class="muted">'+hint+'</span></span>'+
    '<span class="k-source-open">'+(key==='live'?'Connect':'Import')+icon('chevron-down')+'</span></button>'+
    '<div class="k-source-drawer" id="k-src-'+key+'" data-src-panel="'+key+'" hidden></div>'+
   '</div>').join('')+'</div>'+
  '<section class="k-connected-section" aria-labelledby="k-connected-heading">'+
  '<h4 id="k-connected-heading">Connected and recent imports</h4>'+
  '<div id="source-history" class="k-source-history" aria-live="polite"><p class="muted">Loading sources…</p></div>'+
  '</section>'+
  '</section>'+
  '<div class="k-add-tools">'+
  '<details id="k-tool-bm"><summary>'+icon('bookmarks')+'Bookmarklet'+icon('chevron-down')+'</summary><div id="bm-out" class="k-tool-body"></div></details>'+
  '<details id="k-tool-rss"><summary>'+icon('rss')+'Pull RSS feeds'+icon('chevron-down')+'</summary><div class="k-tool-body">'+
  '<form id="rssf" class="stack"><div class="grid">'+
  '<label class="field"><span>Feed URL</span><input id="rss-url" type="url" placeholder="All configured feeds"></label>'+
  '<label class="field"><span>Max new items per feed</span><input id="rss-limit" type="number" min="0" placeholder="Configured default"></label>'+
  '</div><div class="row"><button type="submit"'+(readonly?' disabled':'')+'>Pull</button></div></form><div id="rss-out"></div>'+
  (readonly?'':'<details id="rss-settings"><summary>Manage saved feeds</summary>'+
  '<form class="stack"><label class="field"><span>Feed URLs (one per line)</span>'+
  '<textarea name="feeds" rows="4" spellcheck="false" disabled></textarea></label>'+
  '<div class="row"><button disabled>Save feed URLs</button><span role="status">Loading feed URLs…</span></div></form></details>')+
  '</div></details>'+
  (readonly?'':'<details id="k-tool-path"><summary>'+icon('folder')+'Import from server path'+icon('chevron-down')+'</summary><div class="k-tool-body">'+
  '<form id="impf" class="stack">'+
  '<label class="field"><span>File or folder path on the okbrain server</span><input id="imp-path" required></label>'+
  '<div class="grid"><label class="field"><span>Destination folder</span><input id="imp-dest" placeholder="Brain root by default"></label>'+
  '<label class="field"><span>Type for files without one</span><input id="imp-type" placeholder="Note by default"></label></div>'+
  '<div class="row"><label class="k-check-row"><input type="checkbox" id="imp-over"> <span>Overwrite existing notes</span></label>'+
  '<button type="submit">Import</button></div></form><div id="imp-out" aria-live="polite"></div></div></details>')+
  '</div>'+
 '</div>';
 var addInput=_id('k-add-input'),addSubmit=_id('k-add-submit'),addToggle=_id('k-add-toggle-opts'),noteOpts=_id('k-add-note-opts');
 var urlOpts=_id('k-add-url-opts'),addStatus=_id('k-add-status'),optsOpen=false,saving=false,revision=0;
 function isUrlInput(){return urlPattern.test(addInput.value.trim());}
 function syncAddForm(){
  var isUrl=isUrlInput();
  addSubmit.disabled=readonly||saving||!addInput.value.trim();
  addSubmit.textContent=isUrl?'Clip page':'Save to inbox';
  addToggle.setAttribute('aria-controls',isUrl?urlOpts.id:noteOpts.id);
  noteOpts.hidden=!optsOpen||isUrl;
  urlOpts.hidden=!optsOpen||!isUrl;
 }
 syncAddForm();
 addInput.form.addEventListener('input',()=>{revision++;syncAddForm();});
 addInput.addEventListener('keydown',ev=>{
  if((ev.metaKey||ev.ctrlKey)&&ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();addInput.form.requestSubmit();}
 });
 addToggle.addEventListener('click',(()=>{optsOpen=!optsOpen;addToggle.setAttribute('aria-expanded',String(optsOpen));syncAddForm();}));
 _id('k-add-form').addEventListener('submit',(async ev=>{
 ev.preventDefault();
 var val=addInput.value.trim();
 if(!val||readonly||saving)return;
 saving=true;
 var savedRevision=revision;
 addSubmit.disabled=true;
 var isUrl=isUrlInput();
 addStatus.textContent=isUrl?'Clipping page…':'Saving note…';
 try{
  var r;
  if(isUrl){
  var clipParams={url:val,read:_id('k-add-read').checked,'auto-tag':_id('k-add-autotag').checked},q=_id('k-add-quote').value.trim();
  var ct=_id('k-add-clip-tags').value.trim();
  if(q)clipParams.quote=q;
  if(ct)clipParams.tags=ct;
  r=await api('clip',clipParams);
  }else{var capParams={text:val},t=_id('k-add-title').value.trim(),tg=_id('k-add-tags').value.trim();if(t)capParams.title=t;if(tg)capParams.tags=tg;r=await api('capture',capParams);}
  if(stale(seq)||brain!==BRAIN)return;
  await refreshStatus(true);
  if(stale(seq)||brain!==BRAIN)return;
  if(revision===savedRevision)addInput.form.reset();
  var message=isUrl?'Clipped. ':'Note saved. ';
  if(isUrl&&r.deduped)message=r.appended?'Highlight added. ':'Already clipped. ';
  addStatus.innerHTML=message+conceptLink(r.id,'Open note');
 }catch(err){if(!stale(seq))addStatus.innerHTML=errorBox(err);}finally{saving=false;syncAddForm();}
 }));
 var bmDetails=_id('k-tool-bm');
 bmDetails.addEventListener('toggle',(()=>{if(bmDetails.open&&!_id('bm-out').hasChildNodes())showBookmarklet();}));
 var rssSettings=_id('rss-settings');
 if(rssSettings)mountRssSettings(rssSettings);
 var rssForm=_id('rssf');
 if(rssForm)rssForm.addEventListener('submit',(async ev=>{
 ev.preventDefault();
 var out=_id('rss-out'),params={},u=_id('rss-url').value.trim(),lim=_id('rss-limit').value;
 if(u)params.url=u;
 if(lim!=='')params.limit=Number(lim);
 out.textContent='Pulling feeds…';
 try{
  var res=await api('rss',params);
  await refreshStatus(true);
  var feeds=Array.isArray(res)?res:[];
  var rows=feeds.map((feed=>{
  if(feed.error!==undefined)return'<div class="error" role="alert">'+esc((feed.url||'Feed')+': '+feed.error)+'</div>';
  var added=Array.isArray(feed.added)?feed.added:[],label=feed.feed||feed.url||'Feed';
  var summary=label+': '+added.length+' added, '+(feed.deduped||0)+' known'+
  (feed.skipped>0?', '+feed.skipped+' skipped':'')+'.';
  var links=added.length
  ?'<div class="row">'+added.map((a=>conceptLink(a.id,a.title||a.id))).join(' · ')+'</div>'
  :'';
  return'<div class="notice">'+esc(summary)+links+'</div>';
  }));
  out.innerHTML=rows.join('')||'<div class="notice">No feeds pulled.</div>';
 }catch(err){out.innerHTML=errorBox(err);}
 }));
 var impForm=_id('impf');
 if(impForm)impForm.addEventListener('submit',(async ev=>{
 ev.preventDefault();
 var out=_id('imp-out'),params={path:_id('imp-path').value.trim(),overwrite:_id('imp-over').checked},dest=_id('imp-dest').value.trim();
 var typ=_id('imp-type').value.trim();
 if(dest)params.dest=dest;
 if(typ)params.type=typ;
 out.textContent='Importing…';
 try{var res=await api('import',params);await refreshStatus(true);out.innerHTML='<div class="notice">'+esc(res.imported.length+' imported, '+res.skipped.length+' skipped.')+'</div>';}catch(err){out.innerHTML=errorBox(err);}
 }));
 var mounted={conversations:false,files:false,notion:false,live:false},repeatFiles=null,repeatNotion=null,repeatConnected=null;
 function afterImport(){void refreshStatus(true);refreshHistory();}
 function mountConversationsDrawer(panel){
 if(mounted.conversations)return;
 mounted.conversations=true;
 panel.innerHTML=
  '<p class="muted">Save ChatGPT or Claude conversations to <strong>'+esc(name)+'</strong> as private drafts. '+
  '<a href="https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data" target="_blank" rel="noopener noreferrer">ChatGPT guide</a> · '+
  '<a href="https://support.claude.com/en/articles/9450526-export-your-claude-data" target="_blank" rel="noopener noreferrer">Claude guide</a></p>'+
  (readonly?'<p class="muted">Choose a writable brain to import conversations.</p>':
  '<form id="source-form" class="source-panel"><div class="grid">'+
  '<label class="field"><span>Export provider</span><select id="source-provider"><option value="chatgpt">ChatGPT</option><option value="claude">Claude</option></select></label>'+
  '<label class="field"><span>Conversations file (.json)</span><input id="source-file" type="file" accept=".json,application/json" required></label></div>'+
  '<div class="row"><button id="source-preview" type="submit">Preview import</button>'+
  '<button id="source-confirm" type="button" hidden>Import drafts</button></div>'+
  '<div id="source-status" role="status"></div><div id="source-result" class="source-panel"></div></form>');
 if(readonly)return;
 var form=_id('source-form'),fileInput=_id('source-file'),providerInput=_id('source-provider'),previewBtn=_id('source-preview');
 var confirmBtn=_id('source-confirm'),statusEl=_id('source-status'),resultEl=_id('source-result'),receipt=null,busy=false;
 function clear(){receipt=null;confirmBtn.hidden=true;statusEl.textContent='';resultEl.replaceChildren();}
 async function run(commit){
  var file=fileInput.files[0];
  if(busy||!file||stale(seq)||brain!==BRAIN||(commit&&!receipt))return;
  var chosen=commit?receipt:null;
  clear();
  busy=true;
  fileInput.disabled=providerInput.disabled=previewBtn.disabled=true;
  statusEl.textContent=commit?'Importing private drafts…':'Reading export…';
  try{
  var r=await uploadConversations(file,providerInput.value,chosen);
  if(stale(seq)||brain!==BRAIN)return;
  var count=commit?r.imported.length:r.planned.length;
  statusEl.textContent=count+(count===1?' draft ':' drafts ')+
  (commit?'imported':'ready to import')+(r.skipped.length?'. '+r.skipped.length+' skipped.':'.');
  if(count>0){
  var dPage=0,dSize=50,dInfo=_el('p',{className:'muted'}),dList=_el('ol',{className:'source-rows'}),dNav=_el('div',{className:'row'});
  var drawDrafts=()=>{
   var start=dPage*dSize,end=Math.min(r.drafts.length,start+dSize),slice=r.drafts.slice(start,end);
   dInfo.hidden=r.drafts.length<=dSize;
   dInfo.textContent='Showing draft rows '+(start+1)+'–'+end+' of '+r.drafts.length+'.';
   dList.start=start+1;
   dList.innerHTML=slice.map(d=>'<li>'+(commit?conceptLink(d.id,d.title):esc(d.title))+'<span class="muted"> · '+esc(d.messages)+' messages</span></li>').join('');
   dNav.hidden=r.drafts.length<=dSize;
   dNav.innerHTML='<button type="button" class="small" data-d-prev'+(dPage===0?' disabled':'')+'>Previous draft rows</button><button type="button" class="small" data-d-next'+(end>=r.drafts.length?' disabled':'')+'>Next draft rows</button>';
   var pv=dNav.querySelector('[data-d-prev]'),nx=dNav.querySelector('[data-d-next]');
   if(pv)pv.addEventListener('click',()=>{dPage--;drawDrafts();});
   if(nx)nx.addEventListener('click',()=>{dPage++;drawDrafts();});
  };
  drawDrafts();
  resultEl.replaceChildren(dInfo,dList,dNav);
  }
  if(r.skipped.length>0){
  var sPage=0,sSize=50,sDet=_el('details',{open:count===0}),sSum=_el('summary',{textContent:'Skipped conversations'}),sBody=_el('div',{className:'source-panel'});
  var drawSkipped=()=>{
   var start=sPage*sSize,end=Math.min(r.skipped.length,start+sSize),slice=r.skipped.slice(start,end);
   sBody.innerHTML=(r.skipped.length>sSize?'<p class="muted">Showing skipped rows '+(start+1)+'–'+end+' of '+r.skipped.length+'.</p>':'')+
    '<ol class="source-rows" start="'+(start+1)+'">'+slice.map(row=>'<li'+(row.row?' value="'+esc(row.row)+'"':'')+'>'+esc(row.reason)+'</li>').join('')+'</ol>'+
    (r.skipped.length>sSize?'<div class="row"><button type="button" class="small" data-s-prev'+(sPage===0?' disabled':'')+'>Previous skipped rows</button><button type="button" class="small" data-s-next'+(end>=r.skipped.length?' disabled':'')+'>Next skipped rows</button></div>':'');
   var pv=sBody.querySelector('[data-s-prev]'),nx=sBody.querySelector('[data-s-next]');
   if(pv)pv.addEventListener('click',()=>{sPage--;drawSkipped();});
   if(nx)nx.addEventListener('click',()=>{sPage++;drawSkipped();});
  };
  drawSkipped();
  sDet.append(sSum,sBody);
  resultEl.appendChild(sDet);
  }
  if(commit){form.reset();afterImport();}
  else if(count>0){receipt=r.preview;confirmBtn.hidden=false;}
  }catch(err){if(!stale(seq)&&brain===BRAIN)statusEl.innerHTML=errorBox(err);}finally{busy=false;fileInput.disabled=providerInput.disabled=previewBtn.disabled=false;}
 }
 fileInput.addEventListener('change',clear);
 providerInput.addEventListener('change',clear);
 form.addEventListener('submit',(ev=>{ev.preventDefault();void run(false);}));
 confirmBtn.addEventListener('click',(()=>{void run(true);}));
 }
 function ensureFilesFormIn(drawerKey,format){
 var drawer=view.querySelector('[data-src-panel="'+drawerKey+'"]'),existing=_id('source-files')?.closest('section');
 if(existing&&drawer.contains(existing)&&!format)return;
 var next=format||({files:'bookmarks',notion:'notion',offline:'email'})[drawerKey];
 if(!existing){
  drawer.innerHTML=sourceFilesPanel(name,readonly,next);
  if(!readonly)repeatFiles=setupSourceFiles(seq,brain,afterImport);
 }else if(!drawer.contains(existing))drawer.prepend(existing);
 var kindSel=_id('source-kind');
 if(kindSel&&kindSel.value!==next){kindSel.value=next;kindSel.dispatchEvent(new Event('change'));}
 }
 async function mountLiveDrawer(key){
 var drawer=view.querySelector('[data-src-panel="'+key+'"]');
 if(key==='notion'){
  ensureFilesFormIn('notion');
  if(!mounted.notion){
  mounted.notion=true;
  var notionHost=_el('div',{id:'source-notion',innerHTML:'<p class="muted">Loading live Notion connector…</p>'});
  drawer.appendChild(notionHost);
  try{
  await window.okbLoader.ensure('sources');
  if(!stale(seq)&&brain===BRAIN&&notionHost.isConnected&&window.okbNotion)repeatNotion=window.okbNotion.mount(notionHost,{readonly,headers,onImport:afterImport});
  }catch(_){if(notionHost.isConnected)notionHost.innerHTML='<p class="muted">Could not load Notion connector.</p>';}
  }
  return;
 }
 if(key==='live'&&!mounted.live){
  mounted.live=true;
  drawer.innerHTML='<div id="source-connections" class="grid"><p class="muted">Loading live sources…</p></div>';
  try{
  await window.okbLoader.ensure('sources');
  var conn=_id('source-connections');
  if(!stale(seq)&&brain===BRAIN&&conn&&window.okbLiveSources){conn.replaceChildren();repeatConnected=window.okbLiveSources.mount(conn,{readonly,headers,onImport:afterImport});}
  }catch(_){drawer.innerHTML='<p class="muted">Could not load live sources.</p>';}
 }
 }
 function openSourceDrawer(key,format){
 view.querySelectorAll('[data-src-panel]').forEach((panel=>{
  var isTarget=panel.dataset.srcPanel===key,willOpen=isTarget?(format?true:panel.hidden):false;
  panel.hidden=!willOpen;
  var btn=view.querySelector('[data-open-src="'+panel.dataset.srcPanel+'"]');
  if(btn)btn.setAttribute('aria-expanded',String(willOpen));
 }));
 var panel=view.querySelector('[data-src-panel="'+key+'"]');
 if(!panel||panel.hidden)return;
 if(key==='conversations')mountConversationsDrawer(panel);
 else if(key==='files'||key==='offline')ensureFilesFormIn(key,format);
 else if(key==='notion')void mountLiveDrawer('notion');
 else if(key==='live')void mountLiveDrawer('live');
 panel.parentElement.scrollIntoView({block:'nearest'});
 }
 view.querySelectorAll('[data-open-src]').forEach((btn=>{btn.addEventListener('click',(()=>{openSourceDrawer(btn.dataset.openSrc);}));}));
 function pickMarkdown(id){openSourceDrawer('files','markdown');var pick=_id(id);if(pick){pick.focus();pick.click();}}
 _id('k-upload-files').addEventListener('click',()=>pickMarkdown('source-pick-files'));
 _id('k-upload-folder').addEventListener('click',()=>pickMarkdown('source-pick-folder'));
 function refreshHistory(){
 void showSourceHistory(seq,brain,readonly?null:(item=>{
  if(item.kind==='chatgpt'||item.kind==='claude'){openSourceDrawer('conversations',item.kind);var prov=_id('source-provider');if(prov)prov.value=item.kind;}else if(item.kind==='notion-live'){openSourceDrawer('notion','notion');if(repeatNotion)repeatNotion(item.source);}else if(item.kind==='drive'||item.kind==='slack'||item.kind==='linear'){openSourceDrawer('live');if(repeatConnected)repeatConnected(item.kind,item.source);}else{var targetDrawer=item.kind==='email'||item.kind==='calendar'?'offline':item.kind==='notion'?'notion':'files';openSourceDrawer(targetDrawer,item.kind);if(repeatFiles)repeatFiles(item);}
 }));
 }
 refreshHistory();
 if(fromSources){if(arg==='markdown')openSourceDrawer('files','markdown');var sec=_id('add-sources');if(sec)sec.scrollIntoView({behavior:'auto',block:'start'});}
}
Object.assign(window.okbKnowledge,{renderLibrary,renderNote,createAskWorkspace,renderAsk,renderAdd,});
window.okbKnowledgeViews=true;
}))();
