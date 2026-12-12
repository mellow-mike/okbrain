/* Project-scoped team workspace UI (loaded by coding-team.html). */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
const codingPath='/api/coding',esc=window.okbRender.esc,workspaceDrawer=window.okbRender.workspaceDrawer;
const{
 disclosure,listBlock,routeLabel,planContents,previewContents,taskBudgetUsage,
 openCodingSse,stopStreamHandle,entries,field,report,workspaceIcon,
 usageText,sourceLookupSummary,contextSummary,sessionUsage,
 showTaskProgress,taskProgressPanel,mountSourceManifest,mountRunCopies,repositoryTree,
}=window.okbCodingPreview;
let teamToken=null;
async function coding(path,data){
 const requestHeaders=teamToken?{authorization:'Bearer '+teamToken}:{'x-okb-token':window.OKB_TOKEN};
 const options={cache:'no-store',headers:requestHeaders};
 if(data!==undefined){options.method='POST';options.body=JSON.stringify(data);requestHeaders['content-type']='application/json';}
 const res=await fetch(codingPath+path,options),payload=await res.json();
 if(!res.ok)throw Object.assign(new Error(payload.error||'The coding request failed.'),{status:res.status});
 return payload.result;
}
const projectUrl=(id)=>'/projects/'+encodeURIComponent(id),runSessionName=/^[a-z0-9][a-z0-9_-]{0,63}$/u,runRequestId=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;
const statuses={running:'Running',interrupted:'Interrupted',done:'Ready for review',unanswered:'Unanswered',failed:'Could not start',cancelled:'Cancelled',accepted:'Accepted',changes_requested:'Changes requested',};
const labelStatus=(run)=>statuses[run.review||run.status]||run.status,identity=(run)=>({session:run.session,requestId:run.id});
const alternativeSessionName=/^alt-[a-f0-9]{60}$/u,time=(iso)=>new Date(iso).toLocaleString();
function savedSourceContents(panel,source){
 const task=_el('h5',{textContent:'Saved task'}),prompt=_el('pre',{textContent:source.prompt});
 panel.replaceChildren(task,prompt);
 if(source.guidance)panel.append(disclosure('Project guidance',source.guidance));
 if(!source.groups.length){const description=_el('p',{className:'muted',textContent:'No source files were included in this request.'});panel.append(description);}
 for(const group of source.groups){
 if(group.label){const heading=_el('h5',{textContent:group.label});panel.append(heading);}
 for(const file of group.files){const lines=file.startLine===undefined?'':':'+file.startLine+'–'+file.endLine;panel.append(disclosure(file.path+lines,file.text));}
 if(group.map?.length)panel.append(listBlock('Saved repository map',group.map));
 if(group.facts?.length)panel.append(listBlock('Saved repository facts',group.facts));
 if(group.interfaces?.length)panel.append(listBlock('Links to other work orders',group.interfaces));
 for(const file of group.deferred||[])
  panel.append(disclosure('On request · '+file.path+':'+file.startLine+'–'+file.endLine,file.text));
 }
}
function mountSavedSource(panel,prefix,detached){
 panel.innerHTML='<div class="row"><button type="button" aria-expanded="false" aria-controls="coding-saved-source-content">'+
 'View saved request source</button></div><div role="status" class="coding-feedback"></div>'+
 '<div id="coding-saved-source-content" class="coding-preview stack" hidden></div>';
 const button=panel.querySelector('button'),feedback=panel.querySelector('[role="status"]'),content=panel.querySelector('#coding-saved-source-content');
 let run=null,pending=null;
 function clear(){
 pending=null;
 button.textContent='View saved request source';
 button.setAttribute('aria-expanded','false');
 content.hidden=true;
 content.replaceChildren();
 report(feedback);
 }
 button.addEventListener('click',async()=>{
 if(!run||detached())return;
 if(button.getAttribute('aria-expanded')==='true'){clear();return;}
 const request=identity(run);
 pending=request;
 button.textContent='Hide saved request source';
 button.setAttribute('aria-expanded','true');
 feedback.textContent='Reading saved request source…';
 try{
  const source=await coding(prefix+'/source-inspect',request);
  if(pending!==request||detached())return;
  if(!source){clear();feedback.textContent='No saved request source is available.';return;}
  savedSourceContents(content,source);
  content.hidden=false;
  report(feedback);
 }catch(error){if(pending!==request||detached())return;clear();report(feedback,error);}
 });
 return(nextRun)=>{if(run?.id===nextRun?.id&&run?.session===nextRun?.session)return;run=nextRun;clear();panel.hidden=!run;};
}
function mountRunPresets(panel,{prefix,detached,inRepository,loadDraft}){
 panel.innerHTML='<summary>Run presets</summary><div class="stack coding-form">'+
 '<label class="field"><span id="coding-preset-label">Saved preset</span><select form="" aria-labelledby="coding-preset-label"></select></label>'+
 '<div class="row"><button type="button" data-load-preset>Load preset</button></div>'+
 '<div class="coding-feedback" role="status"></div></div>';
 const select=panel.querySelector('select'),load=panel.querySelector('[data-load-preset]'),feedback=panel.querySelector('[role="status"]');
 let rows=[],loading=false;
 const selected=()=>rows.find((entry)=>entry.id===select.value),canUse=()=>!loading&&!detached()&&inRepository();
 function update(){const choice=selected();select.disabled=loading;load.disabled=loading||!choice;}
 function show(result,id){rows=result.presets;select.replaceChildren(new Option('Choose a preset',''),...rows.map((entry)=>new Option(entry.name,entry.id)));select.value=rows.some((entry)=>entry.id===id)?id:'';}
 show({presets:[]});
 update();
 panel.addEventListener('toggle',async()=>{
 if(!panel.open||!canUse())return;
 loading=true;
 update();
 report(feedback);
 feedback.textContent='Loading run presets…';
 try{const result=await coding(prefix+'/presets');if(detached())return;show(result,select.value);feedback.textContent=result.presets.length?'':'No presets for this project yet.';}catch(error){if(!detached())report(feedback,error);}
 finally{loading=false;update();}
 });
 select.addEventListener('change',()=>{report(feedback);update();});
 load.addEventListener('click',()=>{const choice=selected();if(!canUse()||!choice)return;loadDraft(choice);feedback.textContent='Loaded '+choice.name+'. Preview source before sending.';});
}
function composer(parent,project,readonly,detached,selectRun){
 const prefix=projectUrl(project.id);
 const panel=_el('section',{className:'coding-panel coding-composer stack work-composer',innerHTML:'<form class="stack">'+
 '<label class="field work-task-input"><span class="sr-only">Task</span><textarea name="prompt" rows="2" required placeholder="Ask for a change, investigation, or review…"></textarea></label>'+
 '<div class="coding-grid">'+field('Session','main','text','name="session" required pattern="[a-z0-9][a-z0-9_\\-]{0,63}"')+
 field('Request ID',crypto.randomUUID(),'text','name="requestId" required maxlength="128" spellcheck="false"')+'</div>'+
 '<label class="field"><span id="coding-source-label">Source</span><select name="source" aria-labelledby="coding-source-label"><option value="repository">Tracked repository excerpts</option>'+
 '<option value="atlas">Repository map</option><option value="files">Explicit files</option><option value="packages">Independent package review</option>'+
 '<option value="orchestrated">Orchestrated plan</option></select></label>'+
 '<div class="stack" data-repository>'+
 '<details data-run-presets></details>'+
 field('Search source','','search','name="query" maxlength="1024" placeholder="Identifier, path, or terms"')+
 '<details><summary>Scope and budget</summary><div class="stack coding-form">'+
 field('Directories',project.scopes.join(', '),'text','name="projects" spellcheck="false"')+
 field('Estimated excerpt tokens','4096','number','name="tokenBudget" min="1" max="16384"')+
 '<label class="field"><span>Project profile (optional JSON)</span><textarea name="profile" rows="3" spellcheck="false"></textarea></label>'+
 '<p class="muted">A profile can set project directories, permitted shared dependencies, exclusions, budgets, and short guidance.</p>'+
 '</div></details></div><div class="stack" data-files hidden>'+
 field('Files inside the permitted directories','','text','name="files" spellcheck="false" placeholder="src/app.ts, README.md"')+
 '<div class="row" data-attached-files></div>'+
 '<p class="muted">Separate paths with commas, or leave empty to send only the task in this session.</p></div>'+
 '<div class="stack" data-packages hidden><p class="muted">Use two or three separate package directories. Each gets its own conversation and sees only its previewed excerpts and the shared task.</p>'+
 [1,2,3].map((part)=>'<fieldset data-package class="coding-grid"><legend>Package '+part+(part===3?' (optional)':'')+'</legend>'+
  field('Directory',part===3||project.scopes[part-1]==='.'?'':project.scopes[part-1],'text','data-package-project spellcheck="false"')+
  field('Search source','','search','data-package-query maxlength="1024"')+
  field('Estimated excerpt tokens','','number','data-package-budget min="1" max="4096" placeholder="2048"')+'</fieldset>').join('')+'</div>'+
 '<div class="stack" data-atlas hidden><p class="muted" data-atlas-hint>The repository map selects source for the task from an import of this project. Import it under Project settings → Repository map.</p>'+
 '<div data-atlas-query>'+field('Map search text (optional)','','search','name="mapQuery" maxlength="2048" placeholder="Defaults to the task"')+'</div>'+
 '<div class="coding-grid">'+field('Map directories',project.scopes.join(', '),'text','name="mapProjects" spellcheck="false"')+
 field('Map token budget','4096','number','name="mapBudget" min="1" max="16384"')+'</div>'+
 field('Exclude map paths','','text','name="mapExclude" spellcheck="false" placeholder="Comma-separated paths"')+
 '<label class="field" data-atlas-workers><span id="coding-map-workers-label">Workers</span><select name="mapWorkers" aria-labelledby="coding-map-workers-label"><option value="auto">Decide from the task</option><option value="1">1</option>'+
 '<option value="2">2</option><option value="3">3</option><option value="4">4</option></select></label>'+
 '<label class="row" data-atlas-deferred><input type="checkbox" name="mapDeferred"><span>Also approve further excerpts the model may look up by path and line</span></label></div>'+
 '<label class="row" data-source-lookup><input type="checkbox" name="approvedSourceLookup"><span>Let the model look up line numbers within this request’s approved source</span></label>'+
 '<div class="row"><button type="button" data-preview>Preview source</button></div>'+
 '<div class="coding-preview stack" aria-live="polite" data-preview-content></div>'+
 '<div data-evaluation-options></div>'+
 '<label class="row" data-approve hidden><input type="checkbox" name="approved"><span data-approve-text></span></label>'+
 '<div class="row"><button type="submit" class="primary" disabled>Send request</button><span class="muted">'+esc(project.model)+
 '</span></div>'+
 '<p class="muted" data-branch-notice hidden></p>'+
 '<div data-composer-feedback class="coding-feedback" role="status"></div></form>'});
 parent.append(panel);
 const form=panel.querySelector('form'),{source,projects,tokenBudget,profile,files,session,requestId,prompt,approved,approvedSourceLookup}=form.elements;
 const previewButton=form.querySelector('[data-preview]'),send=form.querySelector('button[type="submit"]'),previewEl=form.querySelector('[data-preview-content]');
 const approve=form.querySelector('[data-approve]'),approveText=form.querySelector('[data-approve-text]'),branchNotice=form.querySelector('[data-branch-notice]');
 const packageFields=Array.from(form.querySelectorAll('[data-package]')),feedback=form.querySelector('[data-composer-feedback]');
 const attachments=form.querySelector('[data-attached-files]'),options=_el('div',{className:'stack work-composer-options',id:'work-composer-options',hidden:true});
 const toolbar=_el('div',{className:'work-composer-toolbar row',innerHTML:'<button type="button" data-add-context aria-controls="work-composer-options" aria-expanded="false">'+
 workspaceIcon('plus')+' Add context</button><select name="taskMode" aria-label="Task mode"><option value="agent">Agent</option>'+
 '<option value="plan">Plan</option><option value="ask">Ask</option></select><span data-composer-model></span>'});
 const toggle=toolbar.querySelector('[data-add-context]'),modelLabel=toolbar.querySelector('[data-composer-model]');
 const taskMode=toolbar.querySelector('[name="taskMode"]'),previewRow=previewButton.parentElement,sendRow=send.parentElement,editor=prompt.closest('label');
 const preflight=_el('div',{className:'stack work-preflight',hidden:true});
 preflight.append(previewEl,approve);
 for(const node of[...form.children]){if(![editor,previewRow,sendRow,branchNotice,feedback].includes(node))options.append(node);}
 toolbar.append(previewButton,send);
 previewRow.remove();
 sendRow.remove();
 attachments.classList.add('work-attachments');
 form.prepend(attachments,editor,toolbar,options,preflight);
 function toggleOptions(open){options.hidden=!open;toggle.setAttribute('aria-expanded',String(open));}
 toggle.addEventListener('click',()=>toggleOptions(options.hidden));
 prompt.addEventListener('keydown',(event)=>{
 if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey))return;
 event.preventDefault();
 if(!send.disabled)form.requestSubmit(send);
 else if(!previewButton.disabled&&prompt.value.trim())previewButton.click();
 });
 const trackedFiles=new Set();
 const evaluation=window.okbCodingEvaluation.composerOptions(form.querySelector('[data-evaluation-options]'),{
 readonly,coding,prefix,detached,invalidate:clearPreview,
 loadPinnedCase:(study,task,strategy)=>panel.loadEvaluationCase(
  {prompt:task.prompt,series:study.series,task:task.id,evidence:task.evidence},{study,task,strategy}),
 });
 let preview=null,revision=0,busy=false,evaluationPrompt;
 const modeDirections={
 plan:'Return an implementation plan based on the approved context. Explain verification and open questions. Keep the response at the planning stage.',
 ask:'Answer the question from the approved repository evidence. Cite relevant paths and line ranges.',
 };
 const draftPrompt=()=>{const task=evaluationPrompt?.displayed===prompt.value?evaluationPrompt.saved:prompt.value;return task.trim()&&modeDirections[taskMode.value]?task+'\n\n'+modeDirections[taskMode.value]:task;};
 const onBranch=()=>alternativeSessionName.test(session.value.trim()),enrollment=form.querySelector('[data-enroll]');
 function updateSend(){send.disabled=readonly||busy||project.credential==='missing'||!preview||!approved.checked||onBranch();}
 function clearPreview(){
 revision++;
 preview=null;
 previewEl.replaceChildren();
 preflight.hidden=true;
 approved.checked=false;
 approve.hidden=true;
 previewButton.disabled=onBranch();
 if(feedback.textContent==='Reading selected source…')report(feedback);
 updateSend();
 }
 function sourceInput(){
 if(source.value==='atlas'||source.value==='orchestrated'){
  const{mapQuery,mapProjects,mapBudget,mapWorkers,mapDeferred,mapExclude}=form.elements,data={source:source.value,projects:entries(mapProjects.value)};
  const exclude=entries(mapExclude.value);
  if(source.value==='atlas'&&exclude.length)data.exclude=exclude;
  if(mapBudget.value)data.tokenBudget=Number(mapBudget.value);
  if(source.value==='atlas'){if(mapQuery.value.trim())data.query=mapQuery.value.trim();if(mapDeferred.checked)data.deferred=true;}else data.workers=mapWorkers.value==='auto'?'auto':Number(mapWorkers.value);
  return data;
 }
 if(source.value==='files')return{source:'files',files:[...new Set([...entries(files.value),...trackedFiles])]};
 if(source.value==='packages'){
  const packages=packageFields.map((row)=>{
  const project=row.querySelector('[data-package-project]').value.trim(),query=row.querySelector('[data-package-query]').value.trim();
  const budget=row.querySelector('[data-package-budget]').value;
  return{project,query,...(budget?{tokenBudget:Number(budget)}:{})};
  }).filter((part)=>part.project||part.query||part.tokenBudget);
  return{source:'packages',packages};
 }
 const query=form.elements.query.value.trim()||[...prompt.value.trim()].slice(0,256).join(''),data={source:'repository',query};
 if(profile.value.trim()){try{data.profile=JSON.parse(profile.value);}catch(_){throw new Error('Enter valid JSON for the project profile.');}}else{data.projects=entries(projects.value);if(tokenBudget.value)data.tokenBudget=Number(tokenBudget.value);}
 return data;
 }
 mountRunPresets(form.querySelector('[data-run-presets]'),{
 prefix,detached,inRepository:()=>source.value==='repository',
 loadDraft:(preset)=>{
  evaluationPrompt=undefined;
  prompt.value=preset.prompt;
  form.elements.query.value=preset.query;
  profile.value=JSON.stringify(preset.profile,null,2);
  projects.value=preset.profile.projects.join(', ');
  tokenBudget.value=preset.profile.tokenBudget??'';
  approvedSourceLookup.checked=false;
  clearPreview();
 },
 });
 prompt.addEventListener('input',()=>{evaluationPrompt=undefined;});
 taskMode.addEventListener('change',clearPreview);
 for(const input of[source,projects,tokenBudget,profile,files,requestId,prompt,approvedSourceLookup,
 form.elements.query,...form.querySelectorAll('[data-package] input'),...form.querySelectorAll('[data-atlas] input, [data-atlas] select')])
 input.addEventListener('input',clearPreview);
 function updateSourceFields(){
 const mapped=source.value==='atlas'||source.value==='orchestrated';
 form.querySelector('[data-repository]').hidden=source.value!=='repository';
 form.querySelector('[data-files]').hidden=source.value!=='files';
 attachments.hidden=source.value!=='files';
 form.querySelector('[data-packages]').hidden=source.value!=='packages';
 form.querySelector('[data-atlas]').hidden=!mapped;
 form.querySelector('[data-atlas-query]').hidden=source.value!=='atlas';
 form.elements.mapExclude.closest('label').hidden=source.value!=='atlas';
 form.elements.mapBudget.closest('label').querySelector('span').textContent=source.value==='orchestrated'?'Task input budget':'Map token budget';
 form.querySelector('[data-atlas-deferred]').hidden=source.value!=='atlas';
 form.querySelector('[data-atlas-workers]').hidden=source.value!=='orchestrated';
 form.querySelector('[data-source-lookup]').hidden=source.value==='packages'||mapped;
 if(source.value==='packages'||mapped)approvedSourceLookup.checked=false;
 previewButton.textContent=source.value==='orchestrated'?'Preview plan':'Preview source';
 updateEvaluationAvailability();
 panel.dispatchEvent(new Event('coding-attachments'));
 }
 source.addEventListener('change',()=>{updateSourceFields();if(source.value!=='repository')toggleOptions(true);});
 function renderAttachments(){
 attachments.replaceChildren(...[...trackedFiles].map((path)=>{const button=_el('button',{type:'button',className:'small',textContent:path+' ×',onclick:()=>panel.toggleTrackedFile(path,button),_a:[['aria-label','Remove '+path+' from this request']]});return button;}));
 panel.dispatchEvent(new Event('coding-attachments'));
 }
 panel.attachedPaths=()=>source.value==='files'?[...new Set([...entries(files.value),...trackedFiles])]:[];
 files.addEventListener('input',()=>panel.dispatchEvent(new Event('coding-attachments')));
 panel.attachedTrackedFile=(path)=>trackedFiles.has(path);
 panel.toggleTrackedFile=(path,button)=>{
 if(readonly||busy||detached())return;
 if(trackedFiles.has(path))trackedFiles.delete(path);
 else trackedFiles.add(path);
 source.value='files';
 updateSourceFields();
 clearPreview();
 renderAttachments();
 if(button&&!button.isConnected)prompt.focus();
 };
 function updateEvaluationAvailability(){
 const unavailable=onBranch();
 enrollment.disabled=readonly||unavailable;
 if(unavailable&&enrollment.checked){enrollment.checked=false;enrollment.dispatchEvent(new Event('change'));}
 }
 function updateBranchMode(){
 const branch=onBranch();
 if(branch)evaluationPrompt=undefined;
 branchNotice.hidden=!branch;
 branchNotice.textContent='The project owner continues alternative review sessions from the local app.';
 for(const mode of['packages','atlas','orchestrated'])source.querySelector('option[value="'+mode+'"]').disabled=branch;
 if(branch&&['packages','atlas','orchestrated'].includes(source.value)){source.value='files';files.value='';updateSourceFields();}
 updateEvaluationAvailability();
 clearPreview();
 }
 session.addEventListener('input',updateBranchMode);
 approved.addEventListener('change',updateSend);
 previewButton.addEventListener('click',async()=>{
 if(previewButton.disabled)return;
 clearPreview();
 const current=revision,isCurrent=()=>current===revision&&!detached();
 previewButton.disabled=true;
 report(feedback);
 feedback.textContent='Reading selected source…';
 try{
  const selection=sourceInput();
  if(onBranch())throw new Error('The project owner continues alternative review sessions from the local app.');
  const lookup=approvedSourceLookup.checked;
  if(lookup&&selection.source==='files'&&!selection.files.length)
  throw new Error('Choose at least one file to allow approved source lookup.');
  const evaluationCase=evaluation.value(),pinned=evaluationCase?.series.startsWith('pinned-vite-');
  const mapped=selection.source==='atlas'||selection.source==='orchestrated';
  const result=await coding(prefix+'/preview',{
  ...selection,...(mapped?{prompt:draftPrompt()}:{}),
  ...(evaluationCase?{measurePreview:true}:{}),
  ...(pinned?{evaluation:evaluationCase,prompt:draftPrompt(),...(lookup?{approvedSourceLookup:true}:{})}:{}),
  });
  if(!isCurrent())return;
  preflight.hidden=false;
  previewContents(previewEl,result);
  if(modeDirections[taskMode.value])previewEl.prepend(disclosure('Task mode instructions',modeDirections[taskMode.value]));
  mountSourceManifest(previewEl,result,feedback);
  if((result.source==='repository'||result.source==='atlas')&&!result.excerpts.length)return;
  if(result.source==='packages'&&result.packages.some((part)=>!part.excerpts.length))return;
  preview={selection,lookup,id:result.manifest?.id||result.id};
  const provider=project.providerLabel;
  approveText.textContent=result.source==='packages'
  ?'Approve sending the shared task and each package’s selected text to '+provider+'.'
  :result.source==='orchestrated'
  ?'Approve sending the task and each work order’s excerpts, map, and facts to the models shown, including the listed fallbacks.'+
  (result.plan.synthesis?' Include the worker reports if the plan calls for synthesis.':'')
  :result.source==='atlas'
  ?'Approve sending the task, the selected text, the map and facts shown, and active session history to '+provider+'.'+
  (result.deferred?.length?' The excerpts marked “on request” are sent only if the model looks them up.':'')
  :'Approve sending the task, selected text, and active session history to '+provider+'.';
  if(lookup)approveText.textContent+=' Allow lookups within this request’s selected text.';
  approve.hidden=false;
  approved.focus();
 }catch(error){if(isCurrent())report(feedback,error);}finally{if(isCurrent()){previewButton.disabled=false;if(feedback.textContent==='Reading selected source…')report(feedback);}}
 });
 form.addEventListener('submit',async(event)=>{
 event.preventDefault();
 if(send.disabled)return;
 busy=true;
 send.disabled=true;
 report(feedback);
 try{
  const run=await coding(prefix+'/run',{
  ...preview.selection,approved:true,previewId:preview.id,
  prompt:draftPrompt(),
  session:session.value,requestId:requestId.value,evaluation:evaluation.value(),
  ...(preview.lookup?{approvedSourceLookup:true}:{}),
  });
  if(detached())return;
  await selectRun(run);
  if(run.status!=='failed'){
  requestId.value=crypto.randomUUID();
  approvedSourceLookup.checked=false;
  clearPreview();
  toggleOptions(false);
  feedback.textContent='Request '+run.id+' is tracked in Run history.';
  }
 }catch(error){report(feedback,error);}finally{busy=false;updateSend();}
 });
 panel.updateProject=(current)=>{
 project=current;
 modelLabel.textContent=project.model;
 modelLabel.title=project.providerLabel+' / '+project.model+(project.thinking?' · '+project.thinking:'');
 updateSend();
 if(project.credential==='missing')feedback.textContent='Add a provider API key in Project settings to send a request.';
 else if(feedback.textContent.startsWith('Add a provider API key'))report(feedback);
 };
 panel.useSession=(name)=>{
 if(readonly||busy||detached()||alternativeSessionName.test(name))return;
 if(name&&session.value!==name||!name){session.value=name||'session-'+crypto.randomUUID().slice(0,8);requestId.value=crypto.randomUUID();updateBranchMode();}
 prompt.focus();
 };
 panel.canLoadEvaluationCase=()=>!readonly&&panel.isConnected&&!detached();
 panel.loadEvaluationCase=(saved,recipe)=>{
 if(busy||!panel.canLoadEvaluationCase())return false;
 taskMode.value='agent';
 session.value='eval-'+crypto.randomUUID();
 updateBranchMode();
 if(recipe){
  trackedFiles.clear();
  renderAttachments();
  const{study,task,strategy}=recipe;
  source.value=strategy==='files'||strategy==='atlas'?strategy:'repository';
  files.value=strategy==='files'?task.files.join(', '):'';
  form.elements.query.value=strategy==='files'?'':task.query;
  const roots=strategy==='lexical'||strategy==='atlas'?[...new Set([...task.projects,...task.sharedProjects])]:task.projects;
  if(strategy==='atlas'){
   const{mapQuery,mapProjects,mapBudget,mapDeferred,mapExclude}=form.elements;
   mapQuery.value=task.query;
   mapProjects.value=roots.join(', ');
   mapBudget.value=study.tokenBudget;
   mapDeferred.checked=false;
   mapExclude.value='';
  }
  projects.value=roots.join(', ');
  tokenBudget.value=study.tokenBudget;
  profile.value=strategy==='indexed'?JSON.stringify({version:1,name:'Vite benchmark',projects:task.projects,sharedProjects:task.sharedProjects,tokenBudget:study.tokenBudget,},null,2):'';
  updateSourceFields();
 }
 evaluation.load(saved);
 prompt.value=saved.prompt;
 evaluationPrompt={saved:saved.prompt,displayed:prompt.value};
 requestId.value=crypto.randomUUID();
 approvedSourceLookup.checked=false;
 clearPreview();
 report(feedback,undefined,recipe?'Pinned evaluation case loaded. Preview source before sending.'
  :'Evaluation case loaded. Preview source again before sending.');
 prompt.focus();
 return true;
 };
 panel.loadReviewFollowUp=(name,note)=>{
 if(busy||readonly||detached()||alternativeSessionName.test(name))return false;
 const hasDraft=preview||prompt.value.trim()||enrollment.checked||approvedSourceLookup.checked||
  session.value!==session.defaultValue||requestId.value!==requestId.defaultValue;
 if(hasDraft&&!confirm('Replace the current task and use this review note in session '+name+'?'))return;
 session.value=name;
 requestId.value=crypto.randomUUID();
 evaluationPrompt=undefined;
 prompt.value=note;
 approvedSourceLookup.checked=false;
 if(enrollment.checked){enrollment.checked=false;enrollment.dispatchEvent(new Event('change'));}
 updateBranchMode();
 report(feedback,undefined,'Review note loaded. Preview source before sending.');
 prompt.focus();
 return true;
 };
 panel.loadGitHubIssue=(issue)=>{
 if(busy||readonly||detached()||!panel.isConnected)return false;
 const task=['GitHub issue #'+issue.number+' · '+issue.title,issue.url,issue.body].filter(Boolean).join('\n\n');
 if(new TextEncoder().encode(task).length>16384)throw new Error('The issue text exceeds the task limit. Open the issue on GitHub to copy a shorter excerpt.');
 const hasDraft=preview||[...form.querySelectorAll('input, textarea')].some((input)=>input.type==='checkbox'
  ?input.checked!==input.defaultChecked:input.value!==input.defaultValue)||source.value!=='repository';
 if(hasDraft&&!confirm('Replace the current task and source selection with a new draft for issue #'+issue.number+'?'))return;
 form.reset();
 trackedFiles.clear();
 renderAttachments();
 evaluationPrompt=undefined;
 session.value='issue-'+issue.number+'-'+crypto.randomUUID();
 requestId.value=crypto.randomUUID();
 prompt.value=task;
 form.elements.query.value=issue.title;
 updateSourceFields();
 enrollment.dispatchEvent(new Event('change'));
 updateBranchMode();
 report(feedback,undefined,'Issue #'+issue.number+' loaded. Preview source before sending.');
 prompt.focus();
 return true;
 };
 panel.updateProject(project);
 updateSourceFields();
 return(targetSession)=>{if(session.value!==targetSession)return;approvedSourceLookup.checked=false;clearPreview();};
}
function mountBranchComparison(panel,{project,prefix,detached,selectRun}){
 panel.innerHTML='<button type="button" aria-haspopup="dialog">Compare with original</button>'+
 '<dialog class="coding-panel coding-comparison" aria-labelledby="coding-comparison-title" data-branch-comparison>'+
 '<div class="stack"><div class="row"><h3 id="coding-comparison-title">Compare review results</h3>'+
 '<button type="button" class="small right" data-close-comparison>Close</button></div>'+
 '<p class="coding-feedback" role="status"></p><div class="coding-comparison-grid" data-comparison-results></div></div></dialog>';
 const open=panel.querySelector('button'),dialog=panel.querySelector('dialog'),close=dialog.querySelector('[data-close-comparison]');
 const feedback=dialog.querySelector('[role="status"]'),results=dialog.querySelector('[data-comparison-results]');
 let target=null,revision=0;
 function clear(){++revision;results.replaceChildren();report(feedback);}
 function matches(side,expected){
 return side?.session===expected.session&&side.requestId===expected.requestId&&side.status==='done'&&
  typeof side.answer?.text==='string'&&typeof side.answer.truncated==='boolean'&&
  side.report?.version===1&&side.report.projectId===project&&side.report.session===side.session&&
  side.report.request?.requestId===side.requestId&&side.report.runStatus===side.status;
 }
 function card(kind,side){
 const article=_el('article',{className:'stack coding-comparison-side'});
 article.dataset.comparisonSide=kind.toLowerCase();
 article.innerHTML='<h4></h4><p class="muted" data-comparison-run></p><p data-comparison-review></p>'+
  '<h5>Task</h5><pre data-comparison-task></pre><h5>Response</h5><pre data-comparison-answer></pre>'+
  '<p class="muted" data-comparison-truncated hidden>Response excerpt limit reached. Open this run to read the full response.</p>'+
  '<p class="muted" data-comparison-usage></p><h5>Source references</h5><ul class="plain" data-comparison-sources></ul>'+
  '<p class="muted" data-comparison-empty hidden>No saved source references.</p>'+
  '<div class="row"><button type="button" class="small"></button></div>';
 article.querySelector('h4').textContent=kind;
 article.querySelector('[data-comparison-run]').textContent=side.session+' · '+side.requestId;
 const review=side.review?statuses[side.review]||side.review:'Awaiting review';
 article.querySelector('[data-comparison-review]').textContent='Completed · '+review;
 article.querySelector('[data-comparison-task]').textContent=typeof side.task==='string'&&side.task?side.task:'No saved task.';
 article.querySelector('[data-comparison-answer]').textContent=side.answer.text||'No saved response text.';
 article.querySelector('[data-comparison-truncated]').hidden=!side.answer.truncated;
 article.querySelector('[data-comparison-usage]').textContent='Request usage · '+usageText(side.report.request.usage??side.report.receipt?.usage);
 const references=side.report.request.repositoryContext?.files??side.report.request.files??[],sources=article.querySelector('[data-comparison-sources]');
 for(const ref of references){
  const item=document.createElement('li');
  const code=_el('code',{textContent:ref.path+(ref.startLine===undefined?'':':'+ref.startLine+(ref.endLine===ref.startLine?'':'–'+ref.endLine))});
  item.append(code);
  sources.append(item);
 }
 sources.hidden=!sources.childElementCount;
 article.querySelector('[data-comparison-empty]').hidden=!!sources.childElementCount;
 const openRun=article.querySelector('button');
 openRun.textContent='Open '+kind.toLowerCase()+' run';
 openRun.addEventListener('click',()=>{dialog.close();if(!detached())void selectRun({session:side.session,id:side.requestId});});
 return article;
 }
 close.addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{if(!dialog.open)clear();});
 open.addEventListener('click',async()=>{
 if(!target||detached()||dialog.open)return;
 clear();
 const current=revision,{original,alternative}=target,isCurrent=()=>!detached()&&panel.isConnected&&dialog.open&&current===revision;
 report(feedback,undefined,'Loading saved comparison…');
 dialog.showModal();
 dialog.scrollTop=0;
 close.focus();
 try{
  const comparison=await coding(prefix+'/branch-comparison-inspect',alternative);
  if(!isCurrent())return;
  if(!matches(comparison?.original,original)||!matches(comparison.alternative,alternative))
  throw new Error('Could not verify the saved comparison. Close it and select the alternative run again.');
  results.replaceChildren(card('Original',comparison.original),card('Alternative',comparison.alternative));
  report(feedback);
 }catch(error){if(isCurrent())report(feedback,error);}
 });
 return(row)=>{
 const next=row?.branch&&row.status==='done'&&row.admitted
  ?{original:row.branch,alternative:identity(row)}:null;
 if(next?.original.session===target?.original.session&&next?.original.requestId===target?.original.requestId&&
  next?.alternative.session===target?.alternative.session&&next?.alternative.requestId===target?.alternative.requestId)return;
 target=next;
 clear();
 panel.hidden=!target;
 if(dialog.open)dialog.close();
 };
}
function mountRunReview(panel,{prefix,readonly,detached,refresh,loadFollowUp,afterAccepted}){
 panel.innerHTML='<details data-review-history hidden><summary>Review history</summary><ol class="coding-review-history"></ol>'+
 '<p class="muted" data-review-capped hidden>Showing the most recent review decisions.</p></details>'+
 '<div class="row" data-review-follow-up hidden><button type="button">Use review note in follow-up</button></div>'+
 '<div class="stack" data-review-draft hidden><label class="field"><span>Review note (optional)</span>'+
 '<textarea rows="3" maxlength="4096" aria-describedby="coding-review-limit"></textarea></label>'+
 '<p class="muted" id="coding-review-limit"></p><div class="row">'+
 '<button type="button" data-review-decision="accepted">Accept result</button>'+
 '<button type="button" data-review-decision="changes_requested">Request changes</button></div></div>'+
 '<div class="coding-feedback" role="status"></div>';
 const historyPanel=panel.querySelector('[data-review-history]'),historyList=historyPanel.querySelector('ol'),capped=panel.querySelector('[data-review-capped]');
 const draft=panel.querySelector('[data-review-draft]'),note=panel.querySelector('textarea'),limit=panel.querySelector('#coding-review-limit');
 const decisions=[...panel.querySelectorAll('[data-review-decision]')],followUpRow=panel.querySelector('[data-review-follow-up]');
 const followUp=followUpRow.querySelector('button'),feedback=panel.querySelector('[role="status"]'),encoder=new TextEncoder();
 const brain=document.querySelector('#brain')?.value,currentView=()=>panel.isConnected&&!detached()&&document.querySelector('#brain')?.value===brain;
 let target=null,history=null,snapshot='',revision=0,pending=null,busy=false,needsRefresh=false;
 function latestNote(){const latest=history?.entries[0];return latest?.id===history?.latestId&&latest?.decision==='changes_requested'&&typeof latest.note==='string'&&latest.note.trim()?latest.note:'';}
 function update(){
 const bytes=encoder.encode(note.value).length,invalidText=/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ud800-\udfff]/u.test(note.value);
 limit.textContent=invalidText?'Use plain text with tabs or line breaks.':bytes.toLocaleString()+' of 4,096 UTF-8 bytes';
 const editable=target&&history&&!readonly;
 draft.hidden=!editable;
 note.disabled=busy;
 for(const button of decisions)button.disabled=!editable||busy||needsRefresh||bytes>4096||invalidText;
 followUpRow.hidden=!target?.canFollowUp||!latestNote();
 followUp.disabled=busy||needsRefresh;
 }
 function showHistory(){
 const entries=history?.entries??[],shown=JSON.stringify(entries);
 if(shown!==snapshot){
  snapshot=shown;
  historyList.replaceChildren(...entries.map((entry)=>{
  const item=document.createElement('li'),summary=_el('p',{textContent:[statuses[entry.decision],entry.reviewer,time(entry.reviewed)].join(' · ')});
  item.append(summary);
  if(entry.note){const text=_el('p',{className:'coding-review-note',textContent:entry.note});item.append(text);}
  return item;
  }));
 }
 if(historyPanel.hidden&&entries.length)historyPanel.open=true;
 historyPanel.hidden=!entries.length;
 capped.hidden=history?.hasEarlier!==true;
 }
 note.addEventListener('input',update);
 followUp.addEventListener('click',()=>{
 if(!target||followUpRow.hidden||followUp.disabled||!currentView())return;
 if(loadFollowUp(target.session,latestNote())===false)
  report(feedback,new Error('Wait for the current request to finish sending before using this review note.'));
 });
 for(const button of decisions)button.addEventListener('click',async()=>{
 if(!target||button.disabled||!currentView())return;
 const current=revision,isCurrent=()=>current===revision&&currentView(),decision=button.dataset.reviewDecision,text=note.value||undefined;
 if(!pending||pending.decision!==decision||pending.note!==text){const{session,requestId}=target;pending={session,requestId,decision,reviewId:crypto.randomUUID().replaceAll('-',''),expectedReviewId:history.latestId,...(text===undefined?{}:{note:text})};}
 busy=true;
 update();
 report(feedback,undefined,'Saving review…');
 try{
  await coding(prefix+'/review',pending);
  if(!isCurrent())return;
  pending=null;
  note.value='';
  needsRefresh=true;
  await refresh();
  if(!isCurrent())return;
  report(feedback,undefined,'Review saved.');
  if(decision==='accepted')afterAccepted();
 }catch(error){
  if(!isCurrent())return;
  if(error.status===409){pending=null;needsRefresh=true;await refresh();if(isCurrent())report(feedback,new Error(error.message+' Read the latest decisions and choose again.'));}else{const uncertain=!error.status||error.status>=500;report(feedback,uncertain?new Error(error.message+' Use the same decision to retry this review.'):error);}
 }finally{if(isCurrent()){busy=false;update();}}
 });
 return(row,savedHistory,canFollowUp)=>{
 const next=row?.status==='done'?{...identity(row),canFollowUp}:null;
 if(next?.session!==target?.session||next?.requestId!==target?.requestId){
  revision++;
  pending=null;
  busy=false;
  note.value='';
  historyPanel.hidden=true;
  report(feedback);
 }
 target=next;
 history=next&&Array.isArray(savedHistory?.entries)&&(savedHistory.latestId===null||typeof savedHistory.latestId==='string')
  ?savedHistory:null;
 needsRefresh=!history;
 panel.hidden=!target||!history;
 showHistory();
 update();
 };
}
function diffFiles(proposals){
 return proposals.flatMap(({paths,diff})=>{
 const sections=diff.split(/\n(?=diff --git )/u);
 return(paths.length===sections.length?paths:[paths.join(', ')]).map((path,index)=>{
  const text=paths.length===sections.length?sections[index]:diff,lines=text.trimEnd().split('\n'),addition=/^\+(?!\+\+)/u,deletion=/^-(?!--)/u;
  return{path,lines,added:lines.filter((line)=>addition.test(line)).length,removed:lines.filter((line)=>deletion.test(line)).length,isNew:lines.includes('--- /dev/null')};
 });
 });
}
function workInspector(parent,project,detached,review){
 const panel=_el('aside',{className:'work-inspector stack',_a:[['aria-label','Request inspector']]}),tabs=['Changes','Checks','Context'];
 panel.innerHTML='<div class="work-inspector-tabs" role="tablist" aria-label="Request inspector">'+tabs.map((title,i)=>
 '<button type="button" role="tab" id="work-tab-'+i+'" aria-controls="work-panel-'+i+'" aria-selected="'+(i===0)+
 '" tabindex="'+(i===0?0:-1)+'">'+title+'<span class="work-count" aria-hidden="true" hidden></span></button>').join('')+
 '</div><div class="work-inspector-body">'+tabs.map((_,i)=>
 '<div class="stack" role="tabpanel" id="work-panel-'+i+'" aria-labelledby="work-tab-'+i+'" tabindex="0"'+(i?' hidden':'')+
 '></div>').join('')+'</div><footer class="work-review-footer"><div data-change-total></div>'+
 '<button type="button" class="primary" data-focus-review disabled>Review changes</button></footer>';
 parent.append(panel);
 const buttons=[...panel.querySelectorAll('[role="tab"]')],pages=[...panel.querySelectorAll('[role="tabpanel"]')],[changes,checks,context]=pages;
 const reviewButton=panel.querySelector('[data-focus-review]'),totals=panel.querySelector('[data-change-total]');
 let revision=0,declared=[],currentRun=null,recorded=[],savedFiles=[],draftFiles=[];
 reviewButton.addEventListener('click',review);
 function count(index,value){const label=buttons[index].querySelector('.work-count');label.hidden=!value;label.textContent=String(value);}
 function activate(index,focus=false){buttons.forEach((button,i)=>{button.tabIndex=i===index?0:-1;button.setAttribute('aria-selected',String(i===index));pages[i].hidden=i!==index;});if(focus)buttons[index].focus();}
 buttons.forEach((button,index)=>{
 button.addEventListener('click',()=>activate(index));
 button.addEventListener('keydown',(event)=>{const next={ArrowLeft:(index+2)%3,ArrowRight:(index+1)%3,Home:0,End:2}[event.key];if(next===undefined)return;event.preventDefault();activate(next,true);});
 });
 function renderChecks(){
 checks.replaceChildren();
 count(1,recorded.length);
 if(!recorded.length)checks.append(Object.assign(document.createElement('p'),{className:'muted',textContent:'No check results recorded.'}));
 for(const check of recorded){
  const row=_el('div',{className:'work-check-row',innerHTML:'<span class="work-check-status" data-outcome="'+esc(check.status)+'">'+
  esc({passed:'✓ Passed',failed:'× Failed',skipped:'– Skipped'}[check.status]||check.status)+'</span><div><strong>'+
  esc(check.title)+'</strong><small>'+esc(check.actor)+(check.durationMs===null?'':' · '+esc(check.durationMs/1000)+' s')+
  '</small>'+(check.note?'<p>'+esc(check.note)+'</p>':'')+'</div>'});
  checks.append(row);
 }
 if(declared.length)checks.append(listBlock('Repository-declared commands',declared.map((command)=>
  command.kind+' · '+command.argv.join(' ')+' · '+command.source.path+':'+command.source.line)));
 }
 function showChanges(proposals){
 changes.replaceChildren();
 const files=diffFiles(proposals);
 count(0,files.length);
 totals.innerHTML=files.length?esc(files.length+(files.length===1?' changed file':' changed files'))+
  ' <span class="work-diff-add">+'+files.reduce((sum,file)=>sum+file.added,0)+'</span> <span class="work-diff-delete">−'+
  files.reduce((sum,file)=>sum+file.removed,0)+'</span>':'';
 if(!files.length){changes.textContent='No patch was proposed in this response.';return;}
 const fileList=_el('div',{className:'work-changes-list'}),diff=_el('section',{className:'work-diff'}),groups=new Map();
 files.forEach((file,index)=>{const slash=file.path.lastIndexOf('/'),directory=slash===-1?'Repository root':file.path.slice(0,slash);if(!groups.has(directory))groups.set(directory,[]);groups.get(directory).push({file,index});});
 for(const[directory,items]of groups){
  const group=_el('div',{innerHTML:'<h4>'+esc(directory)+'</h4>'+items.map(({file,index})=>
  '<button type="button" data-diff-index="'+index+'" aria-pressed="false" title="'+esc(file.path)+
  '"><span class="work-file-status '+(file.isNew?'work-diff-add':'')+'" aria-label="'+(file.isNew?'Added':'Modified')+'">'+
  (file.isNew?'A':'M')+'</span><span>'+esc(file.path.split('/').at(-1))+'</span><span class="work-diff-add">+'+file.added+
  '</span><span class="work-diff-delete">−'+file.removed+'</span></button>').join('')});
  fileList.append(group);
 }
 function display(index){
  const file=files[index];
  for(const button of fileList.querySelectorAll('button'))button.setAttribute('aria-pressed',String(Number(button.dataset.diffIndex)===index));
  const title=_el('h4',{textContent:file.path}),code=document.createElement('pre');
  let oldLine=0,newLine=0;
  for(const line of file.lines){
  if(/^(diff --git |--- |\+\+\+ |index |new file mode )/u.test(line))continue;
  const hunk=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(line);
  if(hunk){
  oldLine=Number(hunk[1]);
  newLine=Number(hunk[2]);
  const header=_el('span',{className:'work-diff-hunk',textContent:line});
  code.append(header);
  continue;
  }
  const plus=line.startsWith('+'),minus=line.startsWith('-');
  const row=_el('span',{className:'work-diff-line'+(plus?' work-diff-add':minus?' work-diff-delete':''),innerHTML:'<span aria-hidden="true">'+(plus?'':oldLine++)+'</span><span aria-hidden="true">'+
  (minus?'':newLine++)+'</span><code>'+esc(line||' ')+'</code>'});
  code.append(row);
  }
  diff.replaceChildren(title,code);
 }
 fileList.addEventListener('click',(event)=>{const button=event.target.closest('[data-diff-index]');if(button)display(Number(button.dataset.diffIndex));});
 changes.append(fileList,diff);
 display(0);
 }
 function renderDraft(){
 context.querySelector('[data-context-draft]')?.remove();
 count(2,savedFiles.length+draftFiles.length);
 if(!draftFiles.length)return;
 const draft=listBlock('Files attached to the next request',draftFiles);
 draft.open=true;
 draft.dataset.contextDraft='';
 context.prepend(draft);
 }
 changes.textContent='Select a request to inspect changes.';
 context.textContent='Select a request to inspect its saved source.';
 renderChecks();
 return{
 showCommands(commands){declared=commands||[];renderChecks();},
 showDraft(paths){draftFiles=paths;renderDraft();},
 showRun(row,files,hasSource=false,resultChecks){
  const current=++revision;
  currentRun=row;
  recorded=resultChecks||[];
  savedFiles=files||[];
  renderChecks();
  reviewButton.disabled=row?.status!=='done';
  count(0,0);
  totals.replaceChildren();
  context.textContent=savedFiles.length?'':'No saved source ranges for this request.';
  if(savedFiles.length)context.append(listBlock('Saved source ranges',savedFiles.map((file)=>
  file.path+(file.startLine?':'+file.startLine+'–'+file.endLine:''))));
  renderDraft();
  if(hasSource){
  const button=document.createElement('button'),source=_el('div',{className:'stack',_a:[['aria-live','polite']]});
  button.type='button';
  button.textContent='Read approved context';
  context.append(button,source);
  button.addEventListener('click',async()=>{
  button.disabled=true;
  source.textContent='Reading saved source…';
  try{
  const saved=await coding(projectUrl(project.id)+'/source-inspect',identity(row));
  if(current!==revision||detached())return;
  if(saved)savedSourceContents(source,saved);
  else source.textContent='This request has no saved source.';
  }catch(error){if(current===revision&&!detached())report(source,error);}finally{if(current===revision&&!detached())button.disabled=false;}
  });
  }
  changes.textContent=row?.status==='done'?'Loading proposed changes…':
  row?'Proposed changes appear after the request finishes.':'Select a request to inspect changes.';
  if(row?.status!=='done')return;
  coding(projectUrl(project.id)+'/review-diff',identity(row)).then(({proposals})=>{if(current===revision&&!detached())showChanges(proposals);},(error)=>{if(current===revision&&!detached())report(changes,error);});
 },
 };
}
function activity(parent,history,project,readonly,detached,{initialRun,loadReviewFollowUp,inspector,sessionBar,useSession}){
 const prefix=projectUrl(project.id),panel=_el('section',{className:'coding-panel coding-timeline stack'});
 history.innerHTML='<div class="row work-section-heading"><h3>Recent sessions</h3><button type="button" class="small right" data-refresh>Refresh</button>'+
 (!readonly?'<button type="button" class="small work-icon-button" title="New session" aria-label="New session" data-new-session>'+workspaceIcon('plus')+'</button>':'')+'</div>'+
 '<details data-find-saved-run><summary>Find saved request</summary><form class="stack coding-form">'+
 field('Session name','','text','name="session" maxlength="64" spellcheck="false" required')+
 field('Request ID','','text','name="requestId" maxlength="128" spellcheck="false" required')+
 '<div class="row"><button type="submit">Open saved request</button></div></form></details>'+
 '<div class="stack coding-runs" data-runs></div>';
 panel.innerHTML='<div class="stack work-timeline" data-inspect aria-live="polite"><div class="work-timeline-empty">'+
 workspaceIcon('pi')+'<h3>Start a request</h3><p>Choose files from the repository or let Pi find context for your task.</p></div></div>'+
 '<section class="stack" data-run-review hidden></section>'+
 '<div class="row" data-compare-branch hidden></div>'+
 '<section class="stack" data-saved-request-source hidden></section>'+
 '<div class="coding-feedback" role="status"></div>';
 parent.append(panel);
 const list=history.querySelector('[data-runs]'),inspected=panel.querySelector('[data-inspect]'),feedback=panel.querySelector('[role="status"]');
 const finder=history.querySelector('[data-find-saved-run] form'),title=sessionBar.querySelector('[data-session-title]');
 const state=sessionBar.querySelector('[data-session-state]'),meta=sessionBar.querySelector('[data-session-meta]');
 const controls=sessionBar.querySelector('[data-session-actions]'),followUp=sessionBar.querySelector('[data-follow-up]');
 history.querySelector('[data-new-session]')?.addEventListener('click',()=>useSession(''));
 followUp?.addEventListener('click',()=>useSession(selected?.session||''));
 const setRunReview=mountRunReview(panel.querySelector('[data-run-review]'),{prefix,readonly,detached,refresh,loadFollowUp:loadReviewFollowUp,afterAccepted:()=>inspected.querySelector('[data-review-patch]')?.focus(),});
 const setSavedSourceRun=mountSavedSource(panel.querySelector('[data-saved-request-source]'),prefix,detached);
 const setComparisonRun=mountBranchComparison(panel.querySelector('[data-compare-branch]'),{project:project.id,prefix,detached,selectRun,});
 let selected=initialRun||null,timer,generation=0;
 function showLiveAnswer(preview,answer){
 preview.hidden=!answer;
 const label=preview.querySelector('p'),text=preview.querySelector('pre');
 const caption=answer?.truncated?'Response in progress · Preview limit reached':'Response in progress';
 if(label.textContent!==caption)label.textContent=caption;
 if(text.textContent!==(answer?.text??''))text.textContent=answer?.text??'';
 }
 async function readRun(run,current,idle){
 const result=await coding(prefix+'/inspect',identity(run));
 if(detached()||current!==generation)return;
 const pi=result.pi,row=result.run;
 if(row?.session!==run.session||row?.id!==run.id||row?.project!==project.id)
  throw new Error('The saved run did not match the selected request.');
 const branch=row.branch||alternativeSessionName.test(row.session);
 setRunReview(row,result.reviewHistory,!readonly&&!branch);
 setComparisonRun(row);
 const canViewSource=row.status!=='running'&&
  (row.admitted||pi?.request||(row.status==='interrupted'&&!result.admissionMissing));
 setSavedSourceRun(canViewSource?row:null);
 const receipt=pi?.request?.receipt,error=row.error||receipt?.reason,snippet=receipt?.repositoryContext?.files||pi?.request?.repositoryContext?.files||[];
 const progress=result.taskProgress??pi?.request?.taskProgress,titleText=result.prompt?.trim().split('\n',1)[0]||row.session;
 const heading=titleText.length>82?titleText.slice(0,81)+'…':titleText;
 if(title.textContent!==heading)title.textContent=heading;
 title.title=titleText;
 state.dataset.state=row.status;
 state.textContent=labelStatus(row);
 state.hidden=false;
 meta.textContent='Session '+row.session+' · '+time(row.created);
 if(followUp)followUp.hidden=!idle||Boolean(branch);
 const live=inspected.querySelector('[data-live-answer]');
 if(row.status==='running'&&inspected.dataset.run===row.id&&inspected.dataset.session===row.session&&live){showLiveAnswer(live,result.liveAnswer);showTaskProgress(inspected.querySelector('[data-task-progress]'),progress,true);return row;}
 inspector.showRun(row,snippet.length?snippet:result.report?.request?.files,Boolean(canViewSource),result.checks);
 controls.replaceChildren();
 inspected.dataset.run=row.id;
 inspected.dataset.session=row.session;
 inspected.innerHTML=(result.prompt?'<article class="work-entry"><div class="work-timeline-node">'+workspaceIcon('task')+'</div>'+
  '<div><p class="work-entry-meta">Request · '+esc(row.actor)+'</p><p class="work-task-text">'+esc(result.prompt)+'</p></div></article>':'')+
  '<article class="work-entry"><div class="work-timeline-node">'+workspaceIcon(row.status==='done'?'check':'pi')+'</div>'+
  '<div class="coding-result stack"><p class="work-entry-meta">Pi Durable · '+esc(project.providerLabel)+'</p>'+
  '<h4>'+esc(row.id)+'</h4>'+
  (row.branch?'<p class="muted">Alternative to '+esc(row.branch.session)+' · '+esc(row.branch.requestId)+'</p>':'')+
  (row.reviewer&&!result.reviewHistory?.entries?.length?'<p class="muted">Reviewed by '+esc(row.reviewer)+' · '+esc(time(row.reviewed))+'</p>':'')+
  (error?'<div class="notice">'+esc(error)+'</div>':'')+
  (result.admissionMissing?'<p class="muted">Pi did not save this request. Resume will make this ID available for resubmission.</p>':'')+
  (pi?'<p class="muted">Request usage · '+esc(usageText(pi.request?.usage))+'</p>'+contextSummary(pi.context):'')+
  sourceLookupSummary(pi?.request)+
  (receipt?.stopReason==='length'?'<p class="muted">The model reached its output limit.</p>':'')+
  taskProgressPanel+
  (row.status==='running'?'<div data-live-answer hidden><p class="muted"></p><pre></pre></div>':'')+
  (receipt?.text?'<pre data-answer></pre>':'')+'<div class="row" data-run-copy-actions hidden></div>'+
  (pi?sessionUsage(pi):'')+
  (snippet.length?'<details><summary>Source references</summary><ul>'+snippet.map((file)=>
  '<li><code>'+esc(file.path+':'+file.startLine+'–'+file.endLine)+'</code></li>').join('')+'</ul></details>':'')+
  '<div class="row" data-actions></div></div></article>';
 showTaskProgress(inspected.querySelector('[data-task-progress]'),progress,row.status==='running');
 if(row.status==='running')showLiveAnswer(inspected.querySelector('[data-live-answer]'),result.liveAnswer);
 if(receipt?.text)inspected.querySelector('[data-answer]').textContent=receipt.text;
 mountRunCopies(inspected.querySelector('[data-run-copy-actions]'),{answer:receipt?.text,runReport:result.report,projectId:project.id,session:row.session,requestId:row.id,status:row.status,feedback,});
 const bar=inspected.querySelector('[data-actions]');
 for(const child of receipt?.packageReviews??[]){
  const sources=(child.sources??[]).map((file)=>file.path+':'+file.startLine+'–'+file.endLine);
  bar.before(disclosure(child.project+' · '+child.requestId,child.summary||child.reason||'',[usageText(child.usage),...sources]));
 }
 const plan=receipt?.orchestration;
 if(plan){
  if(plan.budget)bar.before(taskBudgetUsage(plan.budget));
  for(const order of plan.orders){
  const sources=order.sources.map((file)=>file.path+':'+file.startLine+'–'+file.endLine);
  bar.before(disclosure((order.scope==='.'?'Whole selection':order.scope)+' · '+order.requestId,
  order.report||order.reason||'',[order.model,usageText(order.usage),...sources].filter(Boolean)));
  }
  if(plan.synthesis){const combining=_el('p',{className:'muted',textContent:['Combining call',plan.synthesis.model,usageText(plan.synthesis.usage),plan.synthesis.reason].filter(Boolean).join(' · ')});bar.before(combining);}
  if(plan.conflicts.length)bar.before(listBlock('Files changed by multiple work orders',plan.conflicts));
  if(plan.outOfScope.length)bar.before(listBlock('Changes outside a work order’s scope',plan.outOfScope.map(({order,path})=>order+' · '+path)));
 }
 if(readonly)return row;
 if(!branch&&row.status==='running')appendAction(controls,'Cancel run','/cancel',row);
 if(!branch&&row.status==='interrupted'){appendAction(controls,'Resume','/resume',row);appendAction(controls,'Cancel run','/cancel',row);}
 return row;
 }
 function appendAction(container,label,action,row){
 const button=_el('button',{type:'button',textContent:label});
 container.append(button);
 button.addEventListener('click',async()=>{button.disabled=true;report(feedback);try{await coding(prefix+action,identity(row));await refresh();}catch(error){report(feedback,error);}finally{button.disabled=false;}});
 }
 async function refresh(focusResult=false){
 stopStreamHandle(timer);timer=null;
 const current=++generation;
 try{
  const rows=await coding(prefix+'/runs');
  if(detached()||current!==generation)return;
  const active=rows.some((row)=>row.status==='running'),recent=selected&&rows.find((row)=>row.session===selected.session&&row.id===selected.id);
  const target=recent||selected||rows[0];
  if(!selected&&target)selected=target;
  const markup=rows.length?rows.map((row,index)=>
  '<button type="button" class="coding-run" aria-pressed="'+(row===target)+'" data-run="'+index+'">'+
  '<span class="work-run-dot" data-state="'+esc(row.status)+'" aria-hidden="true"></span><span><strong>'+esc(row.id)+
  '</strong><span class="muted">'+esc(row.session)+' · '+esc(labelStatus(row))+'</span></span></button>').join(''):
  '<p class="muted work-empty-sessions">No requests in this project.</p>';
  if(list.dataset.markup!==markup){
  const focused=list.contains(document.activeElement);
  list.innerHTML=markup;
  list.dataset.markup=markup;
  if(focused)list.querySelector('button[aria-pressed=true]')?.focus();
  list.querySelectorAll('[data-run]').forEach((button)=>{button.addEventListener('click',()=>selectRun(rows[Number(button.dataset.run)]));});
  }
  let opened;
  if(target){
  const idle=!rows.some((row)=>row.session===target.session&&(row.status==='running'||row.status==='interrupted'));
  try{opened=await readRun(target,current,idle);}
  catch(error){
  if(detached()||current!==generation)return;
  if(error.status!==404&&error.status!==410)throw error;
  selected=null;
  clearInspection();
  list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
  const message=error.status===410?'This saved request expired under the project’s retention policy.':
  'No saved request has that session and request ID.';
  report(feedback,new Error(message));
  }
  }
  if(focusResult&&opened&&current===generation){const heading=inspected.querySelector('h4');heading?.setAttribute('tabindex','-1');heading?.focus();}
  if((active||opened?.status==='running')&&current===generation&&!detached()){
  stopStreamHandle(timer);timer=null;
  const hdrs=teamToken?{authorization:'Bearer '+teamToken}:{'x-okb-token':window.OKB_TOKEN};
  timer=openCodingSse(codingPath+'/stream?project='+encodeURIComponent(project.id),hdrs,(evName)=>{if(evName==='project_run'&&current===generation&&!detached())void refresh();},()=>detached()||current!==generation);
  }
 }catch(error){if(!detached()&&current===generation)report(feedback,error);}
 }
 function clearInspection(){
 setSavedSourceRun(null);
 setComparisonRun(null);
 setRunReview(null);
 inspector.showRun(null);
 controls.replaceChildren();
 state.hidden=true;
 inspected.replaceChildren();
 }
 function selectRun(row){
 const changed=selected?.id!==row.id||selected.session!==row.session;
 if(changed)clearInspection();
 selected=row;
 report(feedback);
 return refresh(changed);
 }
 finder.addEventListener('submit',(event)=>{
 event.preventDefault();
 if(detached())return;
 const session=finder.elements.session.value.trim(),id=finder.elements.requestId.value.trim();
 if(!runSessionName.test(session)||!runRequestId.test(id)){report(feedback,new Error('Enter a valid session name and request ID.'));return;}
 void selectRun({session,id});
 });
 history.querySelector('[data-refresh]').addEventListener('click',()=>refresh());
 refresh(Boolean(initialRun));
 return{refresh,selectRun,focusReview(){
 const review=panel.querySelector('[data-run-review]:not([hidden])');
 const target=review?.querySelector('button, textarea, summary')||panel.querySelector('[data-answer]');
 if(!target)return;
 if(!target.matches('button, textarea, summary'))target.tabIndex=-1;
 target.focus();
 }};
}
async function mount(view,arg,isDetached,readonly){
 view.innerHTML=
 '<div class="stack wide coding-page"><header><h2 class="display">Coding workspace</h2></header>'+
 '<div class="stack coding-projects"><p class="muted" aria-live="polite">Loading projects…</p></div></div>';
 const page=view.querySelector('.coding-page'),projectsEl=page.querySelector('.coding-projects');
 let projects;
 try{projects=await coding('/projects');}catch(error){if(!isDetached())report(projectsEl,error);return;}
 if(isDetached())return;
 const actionRoute=/^([a-f0-9-]{36})\/(github|patch)\/([a-z0-9][a-z0-9_-]{0,63})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127})$/.exec(arg||'');
 const runRoute=/^([a-f0-9-]{36})\?(.+)$/u.exec(arg||''),params=new URLSearchParams(runRoute?.[2]),requestedSession=params.get('session');
 const requestedRun=params.get('request');
 const initialRun=runSessionName.test(requestedSession||'')&&runRequestId.test(requestedRun||'')
 ?{session:requestedSession,id:requestedRun}:undefined;
 const projectId=actionRoute?.[1]||runRoute?.[1]||arg,project=projects.find((item)=>item.id===projectId)||(!arg?projects[0]:null);
 projectsEl.innerHTML='';
 if(!project){report(projectsEl,new Error('This request link does not match the connected project.'));return;}
 page.classList.add('coding-focused');
 page.querySelector('header').remove();
 const grid=_el('div',{className:'coding-workspace-grid coding-activity work-grid'});
 page.append(grid);
 const sidebarSlot=_el('div',{className:'work-sidebar-slot'}),sidebar=_el('aside',{className:'work-sidebar stack',_a:[['aria-label','Repository and sessions']]});
 const workspaceHeader=_el('header',{className:'work-repo-header',innerHTML:'<span class="work-heading">Workspace</span><div class="work-repo-title"><span>'+workspaceIcon('repo')+
 '</span><strong>'+esc(project.title)+'</strong></div><details><summary>Workspace details</summary>'+
 (project.workspace?'<p><code>'+esc(project.workspace)+'</code></p>':'')+'<p>Scope · '+esc(project.scopes.join(', '))+'</p><p>'+
 (project.workerIsolation==='docker'?'Docker worker · Only this session is mounted':'Local worker · Server OS account')+'</p></details>'});
 sidebar.append(workspaceHeader);
 const history=_el('section',{className:'work-history stack'});
 sidebar.append(history);
 sidebarSlot.append(sidebar);
 const left=_el('div',{className:'work-center'});
 const intro=_el('header',{className:'work-session-bar',innerHTML:'<div class="work-session-info"><div class="row"><h2 data-session-title>New request</h2>'+
 '<span class="work-run-state" data-session-state hidden></span></div><p data-session-meta>'+esc(project.title)+'</p></div>'+
 '<div class="row work-session-controls"><span class="row" data-session-actions></span>'+
 (!readonly?'<button type="button" class="small" data-follow-up hidden>Follow up</button>':'')+
 '<button type="button" class="small" data-project-tools>Project tools</button></div>'+
 '<div class="row work-drawer-controls"><button type="button" class="small" data-show-tree>Repository and sessions</button>'+
 '<button type="button" class="small" data-show-inspector>Inspector</button></div>'});
 const flow=_el('div',{className:'work-flow'});
 left.append(intro,flow);
 const right=_el('div',{className:'stack coding-right'});
 grid.append(sidebarSlot,left,right);
 const inspector=workInspector(right,project,isDetached,()=>{const dialog=right.querySelector('dialog[open]');if(dialog){dialog.addEventListener('close',()=>runs.focusReview(),{once:true});dialog.close();}else runs.focusReview();});
 workspaceDrawer(sidebar,intro.querySelector('[data-show-tree]'));
 workspaceDrawer(right.querySelector('.work-inspector'),intro.querySelector('[data-show-inspector]'));
 projectsEl.remove();
 let composerPanel;
 const runs=activity(flow,history,project,readonly,isDetached,{
 initialRun,inspector,sessionBar:intro,useSession:(name)=>{const dialog=sidebarSlot.querySelector('dialog[open]');if(dialog){dialog.addEventListener('close',()=>composerPanel.useSession(name),{once:true});dialog.close();}else composerPanel.useSession(name);},
 loadReviewFollowUp:(session,note)=>composerPanel.loadReviewFollowUp(session,note),
 });
 composer(left,project,readonly,isDetached,runs.selectRun);
 composerPanel=left.querySelector('.coding-composer');
 repositoryTree(sidebar,{readFiles:()=>coding(projectUrl(project.id)+'/files-preview'),composerPanel,readonly,detached:isDetached,showCommands:inspector.showCommands});
 sidebar.prepend(workspaceHeader);
 composerPanel.addEventListener('coding-attachments',()=>inspector.showDraft(composerPanel.attachedPaths()));
 const tools=_el('section',{className:'work-project-tools stack',innerHTML:'<h3 tabindex="-1">Project tools</h3>'});
 flow.append(tools);
 intro.querySelector('[data-project-tools]').addEventListener('click',()=>tools.querySelector('h3').focus());
 window.okbCodingEvaluation.mount(tools,{prefix:projectUrl(project.id),coding,readonly,detached:isDetached,canLoadCase:composerPanel.canLoadEvaluationCase,loadCase:composerPanel.loadEvaluationCase,});
 const github=document.createElement('div');
 github.dataset.codingGithub='';
 tools.append(github);
 const target=actionRoute?{session:actionRoute[3],id:actionRoute[4]}:undefined;
 window.okbGitHub?.mount(github,{project,coding,readonly,detached:isDetached,loadIssue:composerPanel.loadGitHubIssue,target:actionRoute?.[2]==='github'?target:undefined});
}
window.okbCoding={mount};
document.addEventListener('keydown',(event)=>{
 if(event.key.toLowerCase()!=='p'||!(event.metaKey||event.ctrlKey)||document.querySelector('dialog[open]'))return;
 const workspace=document.querySelector('.coding-focused'),search=workspace?.querySelector('.work-file-filter input');
 if(!search)return;
 event.preventDefault();
 if(!search.getClientRects().length)workspace.querySelector('[data-show-tree]')?.click();
 search.focus();
});
const entrance=document.querySelector('#team-entrance');
if(entrance){
 const editorOrigin=entrance.querySelector('[data-team-editor-origin]');
 if(editorOrigin&&window.location.protocol==='https:'){const address=_el('code',{textContent:window.location.origin});editorOrigin.replaceChildren('Enter ',address,' and your project token in the editor.');}
 const form=entrance.querySelector('form'),feedback=form.querySelector('[role="status"]'),submit=form.querySelector('button[type="submit"]');
 const disconnect=document.querySelector('#team-disconnect'),teamView=document.querySelector('#team-view');
 let generation=0;
 function mountTeam(){
 const sequence=++generation,route=/^#coding\/[a-f0-9-]{36}\?/u.test(window.location.hash)?window.location.hash.slice('#coding/'.length):null;
 return mount(teamView,route,()=>sequence!==generation,false,true);
 }
 form.addEventListener('submit',async(event)=>{
 event.preventDefault();
 teamToken=form.elements.token.value.trim();
 submit.disabled=true;
 report(feedback);
 try{
  await coding('/projects');
  form.reset();
  entrance.hidden=true;
  teamView.hidden=disconnect.hidden=false;
  teamView.focus();
  await mountTeam();
 }catch(error){teamToken=null;report(feedback,error);}finally{submit.disabled=false;}
 });
 window.addEventListener('hashchange',()=>{if(teamToken&&!teamView.hidden)void mountTeam();});
 disconnect.addEventListener('click',()=>{
 ++generation;
 teamToken=null;
 teamView.replaceChildren();
 teamView.hidden=disconnect.hidden=true;
 entrance.hidden=false;
 report(feedback);
 form.elements.token.focus();
 });
}
}))();
