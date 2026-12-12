/* Renders a Manual context preview: every excerpt, map line, fact, deferred
   excerpt, work order, model route, and provider preference that approval
   sends. The team page (coding.js) and Work -> More -> Manual context
   (work-more.js) share it, so both show the same payload before approval. */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
const esc=(value)=>window.okbRender.esc(value),defaultModels={openai:'gpt-5-mini',anthropic:'claude-sonnet-4-6',google:'gemini-3.5-flash-lite'};
const entries=(text)=>text.split(/[\n,]/).map((item)=>item.trim()).filter(Boolean);
const workspaceIcons={
 plus:'<path d="M12 5v14M5 12h14"/>',folder:'<path d="M3 7h7l2 2h9v10H3z"/>',
 repo:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 17h14M9 8h6"/>',
 branch:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10m12-8a7 7 0 0 1-7 7H6"/>',
 search:'<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
 task:'<circle cx="12" cy="7" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/>',
 pi:'<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16"/>',
 check:'<path d="m5 12 4 4L19 6"/>',arrow:'<path d="m10 6 6 6-6 6"/>',
};
const workspaceIcon=(name)=>'<svg class="work-icon" viewBox="0 0 24 24" aria-hidden="true">'+workspaceIcons[name]+'</svg>';
const taskLabels={
 model:'Model response','source-lookup':'Approved source lookup','package-review':'Package review',
 'package-work':'Package work',orchestration:'Orchestration','work-order':'Work orders',context:'Context maintenance',work:'Run work',
};
const taskStates=[['pending','pending'],['running','running'],['waiting','waiting'],['completing','finishing']];
const taskProgressPanel='<section data-task-progress hidden><h5></h5><ul class="plain"></ul></section>';
function stopStreamHandle(stop){if(typeof stop==='function')stop();}
function openCodingSse(url,headers,onEvent,isStopped){
 const controller=new AbortController(),stop=()=>controller.abort();
 fetch(url,{method:'GET',headers:Object.assign({accept:'text/event-stream'},headers),cache:'no-store',signal:controller.signal})
 .then(async(res)=>{
  if(!res.ok||!res.body)return;
  const reader=res.body.getReader(),decoder=new TextDecoder();
  let buf='',ev='message',lines=[];
  const flush=()=>{
  if(!lines.length)return;
  const raw=lines.join('\n'),name=ev;
  ev='message';
  lines=[];
  if(isStopped()||controller.signal.aborted){stop();return;}
  try{onEvent(name,JSON.parse(raw));}catch(_){}
  };
  for(;;){
  const chunk=await reader.read();
  if(chunk.done||isStopped())break;
  buf+=decoder.decode(chunk.value,{stream:true});
  const parts=buf.split(/\r?\n/);
  buf=parts.pop()||'';
  for(const line of parts){if(line==='')flush();else if(line.startsWith('event:'))ev=line.slice(6).trim();else if(line.startsWith('data:'))lines.push(line.slice(5).trimStart());}
  }
 })
 .catch(()=>{});
 return stop;
}
function report(node,error,message=''){node.className=error?'error coding-feedback':'coding-feedback';node.textContent=error?error.message||String(error):message;}
function field(label,value,shape='text',attributes=''){return'<label class="field"><span>'+esc(label)+'</span><input type="'+shape+'" value="'+esc(value||'')+'" '+attributes+'></label>';}
function usageText(usage){
 if(!usage)return'No provider usage recorded';
 return[usage.input.toLocaleString()+' input',usage.output.toLocaleString()+' output',usage.cacheRead.toLocaleString()+' cache read',usage.cacheWrite.toLocaleString()+' cache write',].join(' · ');
}
function sourceLookupSummary(request){
 if(!request?.approvedSourceLookup)return'';
 const lookup=request.sourceLookup;
 if(!Array.isArray(lookup?.served))return'<p class="muted">Approved source lookup enabled.</p>';
 const ranges=lookup.served.map(({path,startLine,endLine})=>'<li><code>'+
 esc(path+':'+startLine+(endLine===startLine?'':'–'+endLine))+'</code></li>').join('');
 const counts=[lookup.served.length+' served',lookup.refused+' refused',lookup.incomplete+' incomplete'];
 if(lookup.truncated)counts.push('Receipt limit reached');
 return'<details data-source-lookup-receipt><summary>Approved source lookups</summary><p>'+esc(counts.join(' · '))+'</p>'+
 (ranges?'<ul class="plain">'+ranges+'</ul>':'')+'</details>';
}
function contextSummary(context){
 const tokens=(value)=>value.toLocaleString()+' tokens',positiveLimit=(value)=>Number.isSafeInteger(value)&&value>0,estimate=context?.estimatedTokens;
 const estimated=Number.isSafeInteger(estimate)&&estimate>=0?tokens(estimate):'unavailable';
 const limits=[['Input limit',context?.limitTokens],['Output reserve',context?.maxOutputTokens],['Model window',context?.modelWindowTokens],];
 const budget=limits.some(([,value])=>positiveLimit(value))
 ?limits.map(([label,value])=>label+' '+(positiveLimit(value)?tokens(value):'unavailable')).join(' · ')
 :'Model context budget unavailable';
 return'<div class="muted" data-context-budget><p>Estimated active context · '+esc(estimated)+
 (context?.historyCompacted===true?' · Older turns compacted':'')+'</p><p>'+esc(budget)+'</p></div>';
}
function showTaskProgress(panel,progress,active){
 const stages=Array.isArray(progress?.stages)?progress.stages:[];
 const lines=stages.flatMap((stage)=>{
 if(typeof stage?.kind!=='string'||!Object.hasOwn(taskLabels,stage.kind))return[];
 const counts=taskStates.filter(([key])=>Number.isSafeInteger(stage[key])&&stage[key]>0)
  .map(([key,label])=>stage[key]+' '+label);
 return counts.length?[taskLabels[stage.kind]+' · '+counts.join(', ')]:[];
 });
 const title=active?'Current Pi tasks':'Saved Pi task state',snapshot=[title,...lines].join('\n');
 if(panel.dataset.snapshot===snapshot)return;
 panel.dataset.snapshot=snapshot;
 panel.hidden=!lines.length;
 panel.querySelector('h5').textContent=title;
 panel.querySelector('ul').replaceChildren(...lines.map((line)=>{const item=_el('li',{textContent:line});return item;}));
}
function sessionCounters(usage){
 const counters=[usage.totalTokens.toLocaleString()+' total tokens',usageText(usage)];
 if(usage.reasoning!==undefined)counters.push(usage.reasoning.toLocaleString()+' reasoning within output');
 if(usage.cacheWrite1h!==undefined)counters.push(usage.cacheWrite1h.toLocaleString()+' one-hour cache write');
 if(usage.cost?.total>0)counters.push('$'+usage.cost.total.toLocaleString(undefined,{maximumFractionDigits:8})+' estimated USD');
 return counters.join(' · ');
}
function childCounters(total,main){
 if(!main)return total;
 const subtract=(name)=>Math.max(0,total[name]-(main[name]??0));
 const child=Object.fromEntries(['input','output','cacheRead','cacheWrite','totalTokens'].map((name)=>[name,subtract(name)]));
 for(const name of['reasoning','cacheWrite1h'])if(total[name]!==undefined)child[name]=subtract(name);
 child.cost={total:Math.max(0,(total.cost?.total??0)-(main.cost?.total??0))};
 return child;
}
function sessionUsage(pi){
 const scopes=[['models','Models'],['tools','Tools']].map(([key,label])=>{
 const rows=Object.entries(pi.usage?.[key]??{}).sort(([a],[b])=>a.localeCompare(b));
 if(!rows.length)return'';
 return'<h5>'+label+'</h5><ul class="plain">'+rows.map(([name,total])=>{
  const main=pi.rootUsage?.[key]?.[name],child=pi.rootUsage&&childCounters(total,main),fromChildren=child&&(child.totalTokens>0||child.cost?.total>1e-9);
  return'<li><strong>'+esc(name)+'</strong><p>'+esc(sessionCounters(total))+'</p>'+
  (fromChildren&&main?'<p class="muted">Main conversation · '+esc(sessionCounters(main))+'</p>':'')+
  (fromChildren?'<p class="muted">Child conversations · '+esc(sessionCounters(child))+'</p>':'')+'</li>';
 }).join('')+'</ul>';
 }).join('');
 return'<details><summary>Session usage</summary>'+(scopes
 ?'<p class="muted">Recorded across this session, including failed or cancelled attempts when usage was saved.</p>'+scopes
 :'<p class="muted">No provider or tool usage recorded for this session.</p>')+'</details>';
}
function mountRunCopies(actions,{answer,runReport,projectId,session,requestId,status,feedback}){
 function addButton(label){const button=_el('button',{type:'button',textContent:label});actions.append(button);actions.hidden=false;return button;}
 if(answer){
 const copyResponse=addButton('Copy response');
 copyResponse.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(answer);if(copyResponse.isConnected)report(feedback,undefined,'Response copied.');}catch(error){if(copyResponse.isConnected)report(feedback,error);}});
 }
 if(typeof status!=='string'||status==='running'||runReport?.version!==1||
  runReport.runStatus!==status||runReport.projectId!==projectId||
  runReport.session!==session||runReport.request?.requestId!==requestId)return;
 const copyReport=addButton('Copy run report');
 actions.insertAdjacentHTML('afterend','<label class="field" data-run-report-fallback hidden><span>Run report JSON</span>'+
 '<textarea rows="8" readonly spellcheck="false"></textarea></label>');
 const fallback=actions.nextElementSibling,jsonField=fallback.querySelector('textarea'),json=JSON.stringify(runReport,null,2);
 let attempt=0;
 copyReport.addEventListener('click',async()=>{
 const current=++attempt;
 try{
  await navigator.clipboard.writeText(json);
  if(!copyReport.isConnected||current!==attempt)return;
  fallback.hidden=true;
  jsonField.value='';
  report(feedback,undefined,'Run report copied.');
 }catch{
  if(!copyReport.isConnected||current!==attempt)return;
  jsonField.value=json;
  fallback.hidden=false;
  jsonField.focus();
  jsonField.select();
  report(feedback,undefined,'Copy the selected JSON using your browser or system Copy command.');
 }
 });
}
function mountSourceManifest(el,preview,feedback){
 const manifest=preview?.sourceManifest,id=preview?.manifest?.id||preview?.id,groups=preview?.plan?.orders??preview?.packages;
 const selected=Array.isArray(groups)
 ?groups.length>0&&groups.every((part)=>part.excerpts?.length)
 :(preview?.excerpts||preview?.files||[]).length>0;
 if(!selected||manifest?.version!==1||manifest.source!==preview.source||typeof id!=='string'||manifest.id!==id)return;
 const row=_el('div',{className:'row'}),button=_el('button',{type:'button',textContent:'Copy source manifest'});
 row.append(button);
 const fallback=_el('label',{className:'field',hidden:true});
 fallback.dataset.sourceManifestFallback='';
 fallback.innerHTML='<span>Source manifest JSON</span><textarea rows="8" readonly spellcheck="false"></textarea>';
 const jsonField=fallback.querySelector('textarea'),json=JSON.stringify(manifest,null,2);
 let attempt=0;
 button.addEventListener('click',async()=>{
 const current=++attempt;
 try{
  await navigator.clipboard.writeText(json);
  if(!button.isConnected||current!==attempt)return;
  fallback.hidden=true;
  jsonField.value='';
  report(feedback,undefined,'Source manifest copied.');
 }catch{
  if(!button.isConnected||current!==attempt)return;
  jsonField.value=json;
  fallback.hidden=false;
  jsonField.focus();
  jsonField.select();
  report(feedback,undefined,'Copy the selected JSON using your browser or system Copy command.');
 }
 });
 el.append(row,fallback);
}
function repositoryTree(parent,{readFiles,composerPanel,readonly,detached,showCommands=()=>{}}){
 const panel=_el('section',{className:'work-tree stack',innerHTML:'<p data-branch class="work-branch" hidden></p><label class="field work-file-filter"><span class="sr-only">Filter tracked paths</span>'+
 workspaceIcon('search')+'<input type="search" placeholder="Filter files"><kbd title="Control or Command + P">⌘P</kbd></label>'+
 '<div class="row work-section-heading"><h3>Repository</h3><button type="button" data-refresh-tree class="small right" title="Refresh tracked files" aria-label="Refresh tracked files">↻</button></div>'+
 '<div data-file-tree></div><div role="status"></div>'});
 parent.prepend(panel);
 const search=panel.querySelector('input'),status=panel.querySelector('[role="status"]'),result=panel.querySelector('[data-file-tree]');
 const head=panel.querySelector('[data-branch]');
 let paths=[],capped=false,generation=0;
 function draw(){
 const query=search.value.trim().toLowerCase(),matching=paths.filter((path)=>path.toLowerCase().includes(query)),displayed=matching.slice(0,180);
 const root={files:[],dirs:new Map()};
 for(const path of displayed){
  const parts=path.split('/'),filename=parts.pop();
  let node=root;
  for(const part of parts){if(!node.dirs.has(part))node.dirs.set(part,{files:[],dirs:new Map()});node=node.dirs.get(part);}
  node.files.push({path,filename});
 }
 function branch(node,level=0){
  const dirs=[...node.dirs].map(([name,child])=>'<details'+(query||level===0?' open':'')+
  '><summary>'+workspaceIcon('folder')+' '+esc(name)+'</summary>'+branch(child,level+1)+'</details>');
  const files=node.files.map(({path,filename})=>{
  if(readonly)return'<div class="work-file" title="'+esc(path)+'">'+esc(filename)+'</div>';
  const attached=composerPanel.attachedTrackedFile(path);
  return'<button class="work-file" type="button" data-path="'+esc(path)+'" aria-pressed="'+attached+
  '" aria-label="'+(attached?'Remove ':'Attach ')+esc(path)+'" title="'+esc(path)+'">'+esc(filename)+'</button>';
  });
  return dirs.concat(files).join('');
 }
 result.innerHTML=branch(root);
 status.textContent=matching.length?displayed.length+' of '+matching.length+' tracked paths'+(capped?' · Listing capped':'')
  :'No tracked paths match.';
 }
 result.addEventListener('click',(event)=>{const button=event.target.closest('button[data-path]');if(button)composerPanel.toggleTrackedFile(button.dataset.path);});
 composerPanel.addEventListener('coding-attachments',()=>{
 for(const button of result.querySelectorAll('button[data-path]')){
  const attached=composerPanel.attachedTrackedFile(button.dataset.path);
  button.setAttribute('aria-pressed',String(attached));
  button.setAttribute('aria-label',(attached?'Remove ':'Attach ')+button.dataset.path);
 }
 });
 search.addEventListener('input',draw);
 function refresh(){
 const current=++generation;
 paths=[];
 result.replaceChildren();
 head.hidden=true;
 showCommands([]);
 status.textContent='Listing tracked paths…';
 return Promise.resolve().then(readFiles).then((data)=>{
  if(detached()||current!==generation)return;
  paths=data.paths;
  capped=data.limited;
  head.innerHTML=workspaceIcon('branch')+'<span title="'+esc(data.revision||'')+'">'+esc(data.branch||data.revision||'')+'</span>';
  head.hidden=!data.branch&&!data.revision;
  draw();
  showCommands(data.commands);
 },(error)=>{if(!detached()&&current===generation)report(status,error);});
 }
 panel.querySelector('[data-refresh-tree]').addEventListener('click',refresh);
 void refresh();
 return refresh;
}
function disclosure(label,value,reason){
 const details=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');
 summary.textContent=label;
 pre.textContent=value;
 details.append(summary);
 if(reason){const p=_el('p',{className:'muted',textContent:Array.isArray(reason)?reason.join(' · '):reason});details.append(p);}
 details.append(pre);
 return details;
}
function listBlock(title,lines){
 const block=document.createElement('details'),summary=_el('summary',{textContent:title}),list=_el('ul',{className:'coding-map'});
 for(const line of lines){const item=_el('li',{textContent:line});list.append(item);}
 block.append(summary,list);
 return block;
}
function routeLabel(route){
 const name=(model)=>model.provider+'/'+model.model+(model.thinkingLevel?' ('+model.thinkingLevel+' reasoning)':''),chosen=name(route.choice);
 return chosen+(chosen===name(route.baseline)?'':' (baseline '+name(route.baseline)+')')+
 (route.fallbacks.length?', then '+route.fallbacks.map(name).join(', ')+' if its provider fails':'');
}
function taskBudgetUsage(budget){
 return _el('p',{className:budget.blocked?'notice':'muted',textContent:
 'Shared task budget — used '+budget.spentTokens.toLocaleString()+' of '+budget.limitTokens.toLocaleString()+' estimated input tokens.'+
 (budget.blocked?' '+budget.blocked+(budget.blocked===1?' call was':' calls were')+' blocked. Preview and approve a new request to continue.':'')});
}
function planContents(el,plan){
 const budget=plan.budget;
 const summary=_el('p',{textContent:(plan.mode==='fan-out'?plan.orders.length+' workers. ':'One worker. ')+plan.reason});
 const pieces=[summary];
 if(budget){
 pieces.push(_el('p',{textContent:'Shared task budget — '+budget.limitTokens.toLocaleString()+' estimated input tokens. '+
  'Initial worker input uses about '+(plan.estimatedTokens-budget.synthesisTokens).toLocaleString()+' tokens. '+
  'Reserved '+budget.retryTokens.toLocaleString()+' tokens for retries and '+budget.synthesisTokens.toLocaleString()+' for conditional synthesis.'}),
  _el('p',{className:'muted',textContent:'Calls that exceed the remaining budget are blocked. Preview and approve a new request to continue.'}));
 }
 if(plan.openRouter){
 const preferences=plan.openRouter,note=_el('p',{className:'muted'});
 note.dataset.openRouter='';
 note.textContent='OpenRouter provider preferences: '+[
  preferences.dataCollection?'data collection '+preferences.dataCollection:'',
  preferences.zdr===undefined?'':preferences.zdr?'zero data retention endpoints only':'zero data retention not required',
  preferences.order?.length?'providers in order '+preferences.order.join(', '):'',
  preferences.allowFallbacks===undefined?'':preferences.allowFallbacks?'other providers allowed':'no other providers',
  preferences.sort?'sorted by '+preferences.sort:'',
 ].filter(Boolean).join('; ')+'.';
 pieces.push(note);
 }
 for(const warning of plan.warnings||[]){const note=_el('p',{className:'muted',textContent:warning,_a:[['role','note']]});pieces.push(note);}
 for(const [index,order] of plan.orders.entries()){
 const section=_el('section',{className:'stack'});
 section.dataset.workOrder=order.id;
 const title=_el('h4',{textContent:order.scope==='.'?'Whole selection':order.scope});
 const model=_el('p',{className:'muted',textContent:'Model: '+routeLabel(order.route)+'. '+order.route.reason}),items=_el('div',{className:'stack'});
 previewContents(items,order);
 const goal=_el('p',{textContent:order.goal});
 section.append(title);
 if(budget)section.append(_el('p',{textContent:'Worker share — '+budget.workerTokens[index].toLocaleString()+' input tokens.'}));
 section.append(model,goal);
 if(order.allowedDirectories?.length)section.append(listBlock('Allowed directories',order.allowedDirectories));
 section.append(items);
 if(order.interfaces.length)section.append(listBlock('Links to other work orders',order.interfaces));
 pieces.push(section);
 }
 if(plan.synthesis){
 const route=routeLabel(plan.synthesis.route);
 pieces.push(_el('p',{className:'muted',textContent:budget
  ?'Independent reports are joined locally. Only dependencies, conflicts or out-of-scope changes trigger a review of worker reports by '+route+'.'
  :'The reports are combined by '+route+'.'}));
 }
 el.replaceChildren(...pieces);
}
function previewContents(el,preview){
 if(preview.plan)return planContents(el,preview.plan);
 if(preview.packages){
 const sections=preview.packages.map((entry)=>{const section=_el('section',{className:'stack'}),title=_el('h4',{textContent:entry.project}),items=_el('div',{className:'stack'});previewContents(items,entry);section.append(title,items);return section;});
 el.replaceChildren(...sections);
 return;
 }
 const content=preview.excerpts||preview.files,manifest=preview.manifest;
 if(!content.length){el.textContent=manifest?'No source matches. Try a narrower scope or a different query.':'This request includes your task and active conversation history.';return;}
 const title=_el('p',{textContent:manifest?content.length+' excerpts · '+manifest.estimatedTokens.toLocaleString()+' estimated tokens':content.length+' files'});
 const pieces=[title];
 if(manifest&&Object.values(manifest.limitsReached).some(Boolean)){const limited=_el('p',{className:'muted',textContent:'The selection reached a scan or context limit. Narrow the directories or refine your query for more precise excerpts.'});pieces.push(limited);}
 if(preview.guidance)pieces.push(disclosure('Project guidance',preview.guidance));
 content.forEach((part,index)=>{const lines=part.startLine===undefined?'':':'+part.startLine+'–'+part.endLine,reason=manifest?.files[index]?.reason;pieces.push(disclosure(part.path+lines,part.content,reason));});
 if(preview.map?.length)pieces.push(listBlock('Map sent with the excerpts',preview.map));
 const facts=preview.facts||preview.skills?.map((skill)=>skill.text+(skill.trial?' (on trial)':''));
 if(facts?.length)pieces.push(listBlock('Facts from the repository map',facts));
 for(const part of preview.deferred||[])
 pieces.push(disclosure('On request · '+part.path+':'+part.startLine+'–'+part.endLine,part.content,'Sent only if the model looks it up'));
 const untracked=manifest?.atlas?.untrackedFiles;
 if(untracked){const note=_el('p',{className:'muted',textContent:untracked+' files with evidence for this task are no longer tracked by Git and were left out. Import again to refresh the map.'});pieces.push(note);}
 const stale=manifest?.atlas?.staleFiles;
 if(stale){const note=_el('p',{className:'muted',textContent:stale+' selected files changed since the repository was imported. These excerpts are their current text. Import again to refresh the map.'});pieces.push(note);}
 el.replaceChildren(...pieces);
}
window.okbCodingPreview={
 disclosure,listBlock,routeLabel,planContents,previewContents,taskBudgetUsage,
 openCodingSse,stopStreamHandle,defaultModels,entries,field,report,workspaceIcon,
 usageText,sourceLookupSummary,contextSummary,sessionUsage,
 showTaskProgress,taskProgressPanel,mountSourceManifest,mountRunCopies,repositoryTree,
};
}))();
