// Local settings and maintenance controls, loaded on the first Settings visit.
'use strict';
async function renderBrainMounts(parent,readonly,seq){
parent.innerHTML='<h3 id="brain-mount-heading" tabindex="-1">Brain folders</h3>'+
 '<p>Use named mounts to switch between local brains. Removing a mount keeps its files.</p>'+
 '<div role="status" id="brain-mount-feedback"></div><div class="stack" data-mounts-list></div>';
var feedback=parent.querySelector('[role="status"]'),list=parent.querySelector('[data-mounts-list]'),selected=BRAIN,busy=false;
try{var response=await loadBrains(),mounts=response.brains;if(stale(seq))return;if(selected!==BRAIN){await refreshStatus();if(!stale(seq))await route();return;}}catch(error){feedback.innerHTML=errorBox(error);return;}
function nameField(name){return'<label class="field"><span>Mount name</span><input name="mountName" value="'+esc(name)+'" maxlength="64" required autocomplete="off" spellcheck="false"></label>';}
function accessField(checked){return'<label class="row"><input type="checkbox" name="readOnly"'+(checked?' checked':'')+'> Read-only</label>';}
function profileField(current){
 return'<label class="field"><span>Default retrieval profile</span><select name="retrievalProfile">'+
 [['','Use app default'],['lean','Lean'],['balanced','Balanced'],['max','Max']].map((option=>{return'<option value="'+option[0]+'"'+(option[0]===current?' selected':'')+'>'+option[1]+'</option>';})).join('')+'</select></label>';
}
function aiFields(defaults){
 var ai=defaults||{};
 function provider(name,label,options){
 var selected=ai[name]==='local'?'ollama':ai[name];
 return'<label class="field"><span>'+label+'</span><select name="'+name+'">'+
  '<option value="">Use app default</option>'+options.map((option=>{return'<option'+(option===selected?' selected':'')+'>'+esc(option)+'</option>';})).join('')+'</select></label>';
 }
 function model(name,label){return'<label class="field"><span>'+label+'</span><input name="'+name+'" value="'+esc(ai[name]||'')+'" placeholder="Use default model" maxlength="256" autocomplete="off" spellcheck="false"></label>';}
 return'<details><summary>AI defaults for this brain</summary><div class="grid">'+
 provider('provider','Brain chat provider',response.providers.chat)+model('model','Brain chat model')+
 provider('embedProvider','Brain embedding provider',response.providers.embed)+model('embedModel','Brain embedding model')+
 '</div></details>';
}
function readAiDefaults(form){return{provider:form.elements.provider.value,model:form.elements.model.value,embedProvider:form.elements.embedProvider.value,embedModel:form.elements.embedModel.value};}
async function finish(next,message,showHome){
 rememberBrain(next);
 await loadBrains();
 await refreshStatus();
 if(stale(seq))return;
 if(showHome){location.hash='#home';return;}
 await route();
 if(location.hash==='#settings/brains'&&BRAIN===next){var notice=_id('brain-mount-feedback');if(notice){if(typeof message==='string')notice.textContent=message;else notice.replaceChildren(message);}_id('brain-mount-heading')?.focus();}
}
function restoredReceipt(result){
 var receipt=_el('div',{className:'stack notice',innerHTML:'<p data-restored-title></p><dl class="kv">'+
 '<dt>Repository</dt><dd><code data-restored-origin></code></dd>'+
 '<dt>Branch</dt><dd><code data-restored-branch></code></dd>'+
 '<dt>Folder</dt><dd><code data-restored-path></code></dd>'+
 '<dt>Commit</dt><dd><code data-restored-commit></code></dd></dl>'+
 (result.credentialSaved?'<p>GitHub credential saved for this brain.</p>':'')+
 (result.warning?'<p data-restored-warning></p>':'')+
 '<div class="row"><button type="button">Open restored brain</button></div>'});
 receipt.querySelector('[data-restored-title]').textContent='Restored '+result.brain.name+'.';
 receipt.querySelector('[data-restored-origin]').textContent=result.origin;
 receipt.querySelector('[data-restored-branch]').textContent=result.branch;
 receipt.querySelector('[data-restored-path]').textContent=result.path;
 receipt.querySelector('[data-restored-commit]').textContent=result.commit;
 if(result.warning)receipt.querySelector('[data-restored-warning]').textContent=result.warning;
 receipt.querySelector('button').addEventListener('click',(()=>{
 var picker=_id('brain');
 if(!Array.from(picker.options).some((option=>{return option.value===result.brain.name&&!option.disabled;})))return;
 picker.value=result.brain.name;
 picker.dispatchEvent(new Event('change'));
 }));
 return receipt;
}
async function change(button,input,next,message){
 if(busy)return;
 busy=button.disabled=true;
 feedback.textContent='Saving mount settings…';
 try{
 var response=await fetch('/api/brains/mounts',{method:'POST',cache:'no-store',headers:headers({'content-type':'application/json'}),body:JSON.stringify(input),});
 var payload=await response.json();
 if(!response.ok)throw new Error(payload.error||response.statusText);
 if(!stale(seq)&&BRAIN===selected)await finish(next(payload.result),message,input.action==='create');
 }catch(error){if(!stale(seq))feedback.innerHTML=errorBox(error);}finally{busy=button.disabled=false;}
}
list.innerHTML=(mounts.length?mounts.map(((mount,index)=>{
 return'<details class="card brain-mount-card" data-mount="'+index+'"><summary><strong>'+esc(mount.name)+
 '</strong>'+(mount.readonly?' <span class="muted">· Read-only</span>':'')+
 (mount.exists?'':' <span class="muted">· Folder missing</span>')+'</summary>'+
 '<div class="stack brain-mount-body">'+
 (mount.exists&&mount.name!==BRAIN?'<div><button type="button" data-mount-open>Open brain</button></div>':'')+
 (readonly?'':'<form class="stack" data-mount-edit><div class="grid">'+nameField(mount.name)+profileField(mount.retrievalProfile)+
  '</div>'+accessField(mount.readonly)+aiFields(mount.ai)+
  '<div class="row"><button type="submit">Save mount</button><button type="button" data-mount-remove>Remove mount</button></div></form>')+
 '</div></details>';
})).join(''):'<p class="muted">No named brain folders.</p>')+
 (readonly?'<p class="notice">Switch to a writable brain to change the mount registry.</p>':
 '<details class="card brain-mount-card"><summary>Add a brain folder</summary><form class="stack brain-mount-body" data-mount-add>'+
 '<div class="grid">'+nameField('')+'<label class="field"><span>Folder action</span><select name="action">'+
 '<option value="register">Register an existing folder</option><option value="create">Create a new brain folder</option>'+
 '</select></label></div><label class="field"><span>Absolute folder path</span>'+
 '<input name="path" maxlength="4096" required autocomplete="off" spellcheck="false"></label>'+
 '<p class="muted">Create accepts a new path or an empty folder.</p>'+profileField()+accessField(false)+aiFields()+
 '<div class="row"><button type="submit" class="primary">Add brain folder</button></div></form></details>'+
 '<details class="card brain-mount-card" data-mount-restore-panel><summary>Restore from GitHub</summary>'+
 '<form class="stack brain-mount-body" data-mount-restore autocomplete="off">'+
 '<label class="field"><span>Restored brain name</span><input name="mountName" maxlength="64" required spellcheck="false"></label>'+
 '<label class="field"><span>Existing parent folder</span><input name="parent" maxlength="4096" required spellcheck="false" placeholder="Absolute folder path"></label>'+
 '<label class="field"><span>GitHub HTTPS URL</span><input type="url" name="url" maxlength="2048" required spellcheck="false" placeholder="https://github.com/owner/repository.git"></label>'+
 '<label class="field"><span>Branch</span><input name="branch" value="main" maxlength="255" required spellcheck="false"></label>'+
 '<p class="muted">Restore creates a new folder inside the selected parent.</p>'+
 '<details data-restore-auth><summary>Private repository</summary><div class="stack brain-mount-body">'+
 '<label class="field"><span>GitHub login</span><input name="login" maxlength="39" spellcheck="false"></label>'+
 '<label class="field"><span>GitHub personal access token</span><input type="password" name="token" maxlength="267" autocomplete="new-password" spellcheck="false"></label>'+
 '<label class="row"><input type="checkbox" name="saveCredential" disabled> Save credential for future sync</label>'+
 '</div></details><div class="row"><button type="submit">Restore brain</button></div>'+
 '<div role="status"></div></form></details>');
list.querySelectorAll('[data-mount]').forEach((row=>{
 var mount=mounts[Number(row.dataset.mount)],open=row.querySelector('[data-mount-open]'),form=row.querySelector('[data-mount-edit]');
 if(open)open.addEventListener('click',(()=>{if(busy)return;busy=open.disabled=true;finish(mount.name,'Opened '+mount.name+'.').catch((error=>{if(!stale(seq))feedback.innerHTML=errorBox(error);})).finally((()=>{busy=open.disabled=false;}));}));
 if(!form)return;
 form.addEventListener('submit',(event=>{
 event.preventDefault();
 var input={action:'update',previous:mount.name,name:form.elements.mountName.value,readonly:form.elements.readOnly.checked,retrievalProfile:form.elements.retrievalProfile.value,ai:readAiDefaults(form)};
 change(form.querySelector('button[type=submit]'),input,(result=>{return selected===mount.name?result.name:selected;}),'Mount settings saved.');
 }));
 row.querySelector('[data-mount-remove]').addEventListener('click',(event=>{change(event.currentTarget,{action:'remove',previous:mount.name},(()=>{return selected===mount.name?'':selected;}),'Mount removed. Its files are still in the folder.');}));
}));
var add=list.querySelector('[data-mount-add]');
if(add)add.addEventListener('submit',(event=>{
 event.preventDefault();
 var input={
 action:add.elements.action.value,name:add.elements.mountName.value,
 path:add.elements.path.value,readonly:add.elements.readOnly.checked,retrievalProfile:add.elements.retrievalProfile.value,ai:readAiDefaults(add),
 };
 change(add.querySelector('button[type=submit]'),input,(result=>result.name),'Brain folder added.');
}));
var restore=list.querySelector('[data-mount-restore]');
if(!restore)return;
var restorePanel=restore.closest('[data-mount-restore-panel]'),restoreAuth=restore.querySelector('[data-restore-auth]'),restoreToken=restore.elements.token;
var rememberCredential=restore.elements.saveCredential,restoreFeedback=restore.querySelector('[role="status"]');
var restoreControls=restore.querySelectorAll('input, button');
function clearRestoreCredential(){restoreToken.value='';rememberCredential.checked=false;rememberCredential.disabled=true;}
restoreToken.addEventListener('input',(()=>{rememberCredential.disabled=!restoreToken.value;if(rememberCredential.disabled)rememberCredential.checked=false;}));
[restorePanel,restoreAuth].forEach((details=>{details.addEventListener('toggle',(()=>{if(!details.open)clearRestoreCredential();}));}));
restore.addEventListener('submit',(async event=>{
 event.preventDefault();
 if(busy||stale(seq)||selected!==BRAIN)return;
 var login=restoreAuth.open?restore.elements.login.value.trim():'',token=restoreAuth.open?restoreToken.value:'';
 if(Boolean(login)!==Boolean(token)){restoreFeedback.innerHTML=errorBox(new Error('Enter both the GitHub login and token for a private repository.'));(login?restoreToken:restore.elements.login).focus();return;}
 var input={
 action:'restore',name:restore.elements.mountName.value,parent:restore.elements.parent.value,
 url:restore.elements.url.value,branch:restore.elements.branch.value,
 ...(token?{login,token,saveCredential:rememberCredential.checked}:{}),
 };
 clearRestoreCredential();
 busy=true;
 restoreControls.forEach((control=>{control.disabled=true;}));
 restoreFeedback.textContent='Restoring the GitHub branch…';
 try{
 var response=await fetch('/api/brains',{method:'POST',cache:'no-store',headers:headers({'content-type':'application/json'}),body:JSON.stringify(input),});
 var payload=await response.json();
 if(!response.ok)throw new Error(payload.error||response.statusText);
 if(!stale(seq)&&selected===BRAIN)await finish(selected,restoredReceipt(payload.result));
 }catch(error){if(!stale(seq)&&selected===BRAIN)restoreFeedback.innerHTML=errorBox(error);}finally{busy=false;restoreControls.forEach((control=>{control.disabled=false;}));clearRestoreCredential();}
}));
}
function mountBundleWatch(panel,readonly,seq){
var start=panel.querySelector('[data-start-watch]'),stop=panel.querySelector('[data-stop-watch]'),message=panel.querySelector('[role="status"]'),status=null;
var running,timer,active=()=>{return!stale(seq)&&panel.isConnected;};
function paint(error){
 start.disabled=Boolean(running||readonly||status?.active);
 stop.disabled=Boolean(running||!status?.active);
 var text=error||status?.error;
 if(!text){
 if(readonly&&!status?.active)text='Watching requires a writable brain.';
 else if(status?.indexing)text='Refreshing search and graph…';
 else if(status?.active&&status.lastIndexedAt)text='Watching. Last refresh '+new Date(status.lastIndexedAt).toLocaleTimeString()+'.';
 else text=status?.active?'Watching.':'Watching is off.';
 }
 if(message.textContent!==text)message.textContent=text;
}
async function update(action){
 if(!active()||running)return;
 clearTimeout(timer);
 running=true;
 if(action)paint(action==='start'?'Starting watch…':'Stopping watch…');
 var error;
 try{
 var res=await fetch('/api/brains/watch',action?{method:'POST',headers:headers({'content-type':'application/json'}),body:JSON.stringify({action}),}:{headers:headers(),cache:'no-store'});
 var payload=await res.json();
 if(!res.ok)throw new Error(payload.error||res.statusText);
 status=payload.result;
 if(active()&&status?.lastIndexedAt&&!STATUS?.hasIndex)void refreshStatus();
 }catch(e){error=e.message;}finally{running=false;if(active()){paint(error);if(status?.active&&!document.hidden)timer=setTimeout(update,1200);}}
}
function onVis(){if(!active()){document.removeEventListener('visibilitychange',onVis);clearTimeout(timer);return;}if(document.hidden)clearTimeout(timer);else if(status?.active)void update();}
document.addEventListener('visibilitychange',onVis);
start.addEventListener('click',(()=>{void update('start');}));
stop.addEventListener('click',(()=>{void update('stop');}));
void update();
}
function mountNoteUsageSettings(panel){
var enable=panel.querySelector('[data-usage-enable]'),disable=panel.querySelector('[data-usage-disable]'),status=panel.querySelector('[role="status"]');
async function update(enabled){
 enable.disabled=disable.disabled=true;
 try{
 var state=await api('note_usage_settings',enabled===undefined?{}:{mode:enabled?'on':'off'});
 enable.hidden=state.enabled;
 disable.hidden=!state.enabled;
 status.textContent=state.enabled?'Counting local usage.':'Local counts are off.';
 }catch(error){status.textContent=error.message;}
 finally{enable.disabled=disable.disabled=false;}
}
enable.addEventListener('click',(()=>{void update(true);}));
disable.addEventListener('click',(()=>{void update(false);}));
void update();
}
function mountUsabilitySession(panel,seq){
var brain=BRAIN,state=panel.querySelector('[data-usability-state]'),feedback=panel.querySelector('[data-usability-feedback]');
var idle=panel.querySelector('[data-usability-idle]'),active=panel.querySelector('[data-usability-active]'),next=panel.querySelector('[data-usability-next]');
var openTask=panel.querySelector('[data-usability-open]'),stored=panel.querySelector('[data-usability-stored]');
var start=panel.querySelector('[data-usability-start]'),stop=panel.querySelector('[data-usability-stop]'),save=panel.querySelector('[data-usability-export]');
var clear=panel.querySelector('[data-usability-clear]'),label=next.elements.label,controls=Array.from(panel.querySelectorAll('button, input')),task=null;
var busy=false;
function current(){return panel.isConnected&&!stale(seq)&&brain===BRAIN;}
function notice(message,error){feedback.className=error?'error':message?'notice':'';feedback.textContent=message;}
function count(n,one,many){return n+' '+(n===1?one:many);}
function paint(status){
 task=status.task;
 idle.hidden=status.recording;
 active.hidden=!status.recording;
 next.hidden=Boolean(task);
 openTask.hidden=!task;
 stored.hidden=!status.sessions;
 panel.querySelector('#usability-open-task').textContent=task?'Task '+task+' is open.':'';
 state.textContent=status.recording
 ?'Recording since '+new Date(status.startedAt).toLocaleTimeString()+'. '+count(status.events,'event','events')+' so far.'
 :'Not recording.'+(status.sessions?' '+count(status.sessions,'session is','sessions are')+' stored for this brain.':'');
 if(STATUS&&STATUS.usabilityRecording!==status.recording){STATUS.usabilityRecording=status.recording;paintStatus();}
}
async function act(trigger,working,request,done){
 if(busy||!current())return;
 busy=true;
 controls.forEach((control=>{control.disabled=true;}));
 notice(working);
 var focus=trigger;
 try{var result=await request();if(!current())return;focus=done(result);}catch(error){if(current())notice(error.message,true);}finally{busy=false;if(current()){controls.forEach((control=>{control.disabled=false;}));if(document.activeElement===document.body||panel.contains(document.activeElement))focus.focus();}}
}
function change(trigger,working,op,params,message,focus){return act(trigger,working,(()=>api(op,params)),(status=>{paint(status);notice(message);return focus;}));}
start.addEventListener('click',(()=>{void change(start,'Starting session…','usability_session',{action:'start'},'Recording started.',label);}));
stop.addEventListener('click',(()=>{void change(stop,'Stopping session…','usability_session',{action:'stop'},'Recording stopped. Export the session before you clear it.',save);}));
next.addEventListener('submit',(event=>{
 event.preventDefault();
 var name=label.value.trim();
 if(!name)return;
 void act(label,'Starting task…',(()=>api('usability_task',{action:'start',label:name})),(status=>{label.value='';paint(status);notice('Task '+name+' started.');return state;}));
}));
openTask.addEventListener('click',(event=>{
 var button=event.target.closest('button[data-outcome]');
 if(!button||!task)return;
 var name=task;
 void change(button,'Ending task…','usability_task',{action:'end',label:name,outcome:button.dataset.outcome},
 'Task '+name+' ended as '+button.dataset.outcome.replace('_',' ')+'.',label);
}));
save.addEventListener('click',(()=>{
 void act(save,'Preparing the export…',(()=>api('usability_export',{})),(exported=>{
 var events=exported.sessions.reduce(((total,session)=>{return total+session.events.length;}),0);
 saveFile('okbrain-usability.json',JSON.stringify(exported,null,2)+'\n','application/json');
 notice('Saving okbrain-usability.json with '+count(exported.sessions.length,'session','sessions')+' and '+
  count(events,'event','events')+'.');
 return save;
 }));
}));
clear.addEventListener('click',(()=>{
 if(!confirm('Delete every stored usability session for this brain from this device? A recording session stops.'))return;
 void change(clear,'Clearing sessions…','usability_session',{action:'clear'},'Stored sessions cleared.',start);
}));
api('usability_session',{}).then((status=>{if(current())paint(status);})).catch((error=>{if(current())state.textContent=error.message;}));
}
function mountCacheSettings(panel){
var form=panel.querySelector('form'),restore=panel.querySelector('[data-cache-sqlite]'),message=panel.querySelector('[role="status"]');
var active=panel.querySelector('[data-cache-backend]');
function show(backend){active.textContent=backend==='postgres'?'PostgreSQL with pgvector':'SQLite';if(restore)restore.hidden=backend!=='postgres';}
show(STATUS?.cacheBackend);
if(!form)return;
var connect=form.querySelector('button'),input=form.elements.connection;
async function save(backend,connection){
 connect.disabled=restore.disabled=true;
 message.textContent=backend==='postgres'?'Checking the local database…':'Switching to SQLite…';
 try{
 var state=await api('cache_settings',{backend,connection});
 input.value='';
 show(state.backend);
 message.textContent='Cache selection saved. Use Re-index to refresh search and graph. Run Embed if you use vector search.';
 await refreshStatus();
 }catch(error){message.textContent=error.message;}
 finally{connect.disabled=restore.disabled=false;}
}
form.addEventListener('submit',(event=>{event.preventDefault();void save('postgres',input.value);}));
restore.addEventListener('click',(()=>{void save('sqlite');}));
}
function mountGitSync(panel,seq){
var brain=BRAIN,setup=panel.querySelector('[data-sync-setup]'),identity=panel.querySelector('[data-sync-identity]');
var origin=panel.querySelector('[data-sync-origin]'),destinations=panel.querySelector('[data-sync-destinations]');
var originManage=destinations.querySelector('[data-sync-origin-manage]'),originChange=originManage.querySelector('form');
var previewChange=originChange.querySelector('[type="submit"]'),previewDisconnect=originManage.querySelector('[data-preview-origin-disconnect]');
var originPreview=originManage.querySelector('[data-sync-origin-preview]'),originConfirm=originPreview.querySelector('[data-confirm-origin-change]');
var originCancel=originPreview.querySelector('[data-cancel-origin-change]'),originFeedback=originManage.querySelector('[data-origin-feedback]');
var github=panel.querySelector('[data-sync-github]'),credential=github.querySelector('form'),saveCredential=credential.querySelector('[type="submit"]');
var removeCredential=github.querySelector('[data-remove-sync-credential]'),credentialFeedback=github.querySelector('[role="status"]');
var sync=panel.querySelector('[data-sync-run]'),runButton=sync.querySelector('[type="submit"]'),refreshButton=sync.querySelector('[data-sync-refresh]');
var stateLine=panel.querySelector('[data-sync-state]'),feedback=panel.querySelector('[data-sync-feedback]');
var recovery=panel.querySelector('[data-sync-recovery]'),settings,rebase,credentialRepository,focusAfter,busy=false,approvedOrigin,originRevision=0;
function active(){return panel.isConnected&&!stale(seq)&&brain===BRAIN;}
function notice(message,error){feedback.className=error?'error':message?'notice':'';feedback.textContent=message;}
function updateButtons(){
 identity.querySelector('button').disabled=busy;
 origin.querySelector('button').disabled=busy;
 previewChange.disabled=previewDisconnect.disabled=busy||!rebase||rebase.inProgress||!settings?.originConfigured;
 originConfirm.disabled=previewChange.disabled||!approvedOrigin;
 originCancel.disabled=busy;
 saveCredential.disabled=removeCredential.disabled=busy;
 refreshButton.disabled=busy;
 runButton.disabled=busy||!settings?.identityReady||settings.repository==='unavailable'||!rebase||rebase.inProgress;
 recovery.querySelectorAll('button, select, textarea').forEach((control=>{control.disabled=busy;}));
}
async function perform(message,action){
 if(busy||!active())return;
 busy=true;
 updateButtons();
 if(message!==undefined)notice(message);
 try{await action();}
 catch(error){if(active())notice(error.message,true);}
 finally{busy=false;if(active()){updateButtons();if(focusAfter)focusAfter.focus();}focusAfter=undefined;}
}
function showSettings(next){
 if(!active())return;
 var first=!settings;
 settings=next;
 var available=next.repository!=='unavailable';
 stateLine.textContent=next.reason||(next.repository==='new'?'Set a Git identity to start tracking this brain.':
 next.identityReady?'Git is ready for this brain.':'Set a Git identity before syncing.');
 if(first)setup.open=available&&(next.repository==='new'||!next.identityReady);
 setup.hidden=!available;
 identity.elements.name.value=next.name||'';
 identity.elements.email.value=next.email||'';
 origin.parentElement.hidden=next.originConfigured;
 destinations.hidden=!next.originConfigured;
 destinations.querySelector('[data-sync-fetch]').textContent=next.fetch||'Configured in Git';
 destinations.querySelector('[data-sync-push]').textContent=next.push||'Configured in Git';
 clearOriginPreview();
}
function originNotice(message,error){originFeedback.className=error?'error':message?'notice':'';originFeedback.textContent=message;originFeedback.hidden=!message;}
function clearOriginPreview(){++originRevision;approvedOrigin=undefined;originPreview.hidden=true;originConfirm.disabled=true;}
function showOriginDestination(key,destination){
 var section=originPreview.querySelector('[data-origin-destination="'+key+'"]');
 section.hidden=!destination;
 ['origin','fetch','push'].forEach((field=>{section.querySelector('[data-origin-url="'+field+'"]').textContent=destination?.[field]||'Not configured';}));
}
function reviewOrigin(change){
 if(previewChange.disabled||!active()||!originManage.open)return;
 var target=change==='replace'?originChange.elements.url.value.trim():undefined;
 clearOriginPreview();
 var revision=originRevision;
 notice('');
 void perform(undefined,(async()=>{
 originNotice('Reading Git destinations…');
 try{
  var next=await api('sync_settings',{action:'origin-preview',change,url:target});
  if(!active()||!originManage.open||revision!==originRevision)return;
  if(next?.change!==change||typeof next.approval!=='string'||!next.approval||!next.current||
  (change==='replace'?!next.proposed:next.proposed!==null))throw new Error('Could not verify the Git origin. Preview the change again.');
  approvedOrigin={action:'origin-apply',change,url:target,approval:next.approval};
  showOriginDestination('current',next.current);
  showOriginDestination('proposed',next.proposed);
  originPreview.querySelector('[data-origin-effect]').textContent=
  (change==='replace'?'Git will use the new fetch and push destinations. ':'Git will remove origin so future syncs can commit locally. ')+
  'This clears upstream tracking and local push bindings to the current origin. Local files, commits, and branches stay available. '+
  'The change only updates local Git settings.';
  originConfirm.textContent=change==='replace'?'Replace origin':'Disconnect origin';
  originConfirm.classList.toggle('danger',change==='disconnect');
  originPreview.hidden=false;
  originNotice('');
  focusAfter=originPreview.querySelector('h4');
 }catch(error){if(active()&&originManage.open&&revision===originRevision){originNotice(error.message,true);focusAfter=change==='replace'?previewChange:previewDisconnect;}}
 }));
}
originManage.addEventListener('toggle',(()=>{if(!originManage.open){clearOriginPreview();originNotice('');}}));
originChange.elements.url.addEventListener('input',(()=>{clearOriginPreview();originNotice('');}));
originChange.addEventListener('submit',(event=>{event.preventDefault();reviewOrigin('replace');}));
previewDisconnect.addEventListener('click',(()=>{reviewOrigin('disconnect');}));
originCancel.addEventListener('click',(()=>{
 if(!approvedOrigin)return;
 var trigger=approvedOrigin.change==='replace'?previewChange:previewDisconnect;
 clearOriginPreview();
 originNotice('');
 trigger.focus();
}));
originConfirm.addEventListener('click',(()=>{
 if(originConfirm.disabled||!approvedOrigin||!originManage.open||!active())return;
 var input=approvedOrigin;
 if(input.change==='replace'&&input.url!==originChange.elements.url.value.trim()){clearOriginPreview();originNotice('Preview the current URL before replacing origin.',true);return;}
 clearOriginPreview();
 void perform(undefined,(async()=>{
 var replace=input.change==='replace';
 originNotice(replace?'Replacing origin…':'Disconnecting origin…');
 var next;
 try{next=await api('sync_settings',input);}catch(error){
  if(!active())return;
  await refresh().catch((()=>{}));
  if(!active())return;
  if(!destinations.hidden&&originManage.open){originNotice(error.message,true);focusAfter=replace?previewChange:previewDisconnect;}else{originNotice('');notice(error.message,true);focusAfter=refreshButton;}
  return;
 }
 if(!active())return;
 originChange.reset();
 showSettings(next);
 credential.reset();
 credential.parentElement.hidden=true;
 credentialFeedback.textContent='';
 github.querySelector('[data-sync-github-status]').textContent='';
 var outcome=replace?'Origin replaced. Use Sync now when you are ready to connect.':'Origin disconnected. Future syncs will commit locally.';
 originNotice('');
 if(replace&&originManage.open)originNotice(outcome);
 else notice(outcome);
 var credentialReady=await refreshCredential();
 if(!active())return;
 if(!credentialReady){github.hidden=false;github.open=true;}
 focusAfter=replace?originManage.querySelector('summary'):refreshButton;
 }));
}));
async function githubCredential(input){
 var response=await fetch('/api/brains/sync-github',{method:'POST',headers:headers({'content-type':'application/json'}),body:JSON.stringify(input),cache:'no-store',});
 var payload=await response.json();
 if(!response.ok)throw new Error(payload.error||'Could not update the GitHub credential.');
 return payload.result;
}
function showCredential(next){
 if(!active())return;
 if(credentialRepository!==next.repository)credential.reset();
 credentialRepository=next.repository;
 github.hidden=!next.repository&&!next.hasToken;
 credential.parentElement.hidden=!next.repository;
 github.querySelector('[data-sync-github-repo]').textContent=next.repository||'';
 github.querySelector('[data-sync-github-status]').textContent=!next.hasToken?'':
 next.savedFor===next.repository?'Credential saved for this repository.':'The saved credential for '+next.savedFor+' is inactive.';
 saveCredential.textContent=next.hasToken?'Replace GitHub credential':'Save GitHub credential';
 removeCredential.parentElement.hidden=!next.hasToken;
}
async function refreshCredential(){
 try{showCredential(await githubCredential({action:'status'}));if(active())credentialFeedback.textContent='';return true;}catch(error){if(active())credentialFeedback.textContent=error.message;return false;}
}
function changeCredential(input){
 void perform(undefined,(async()=>{
 credentialFeedback.textContent=input.action==='save'?'Saving GitHub credential…':'Removing GitHub credential…';
 try{
  var next=await githubCredential(input);
  if(!active())return;
  credential.reset();
  showCredential(next);
  credentialFeedback.textContent=input.action==='save'?'GitHub credential saved.':'GitHub credential removed.';
  github.hidden=false;
  focusAfter=input.action==='save'?saveCredential:next.repository?credential.elements.login:github.querySelector('summary');
 }catch(error){if(active()){credentialFeedback.textContent=error.message;focusAfter=credential.elements.token;}}
 }));
}
github.addEventListener('toggle',(()=>{if(!github.open)credential.elements.token.value='';}));
credential.addEventListener('submit',(event=>{event.preventDefault();var token=credential.elements.token.value;credential.elements.token.value='';changeCredential({action:'save',login:credential.elements.login.value,token});}));
removeCredential.addEventListener('click',(()=>{credential.elements.token.value='';changeCredential({action:'remove'});}));
function version(label,side,open){
 var details=document.createElement('details');
 details.open=open;
 details.innerHTML='<summary>'+label+'</summary>'+
 (side.kind==='text'?'<pre class="source-markdown"></pre>':'<p class="muted"></p>');
 details.lastElementChild.textContent=side.kind==='text'?side.text:
 side.kind==='deleted'?'File deleted in this version.':'Text preview unavailable.';
 return details;
}
function showRecovery(next){
 if(!active())return;
 rebase=next;
 recovery.hidden=!next.inProgress;
 recovery.replaceChildren();
 if(next.inProgress){
 var selected=next.preview;
 recovery.innerHTML='<div class="card stack"><h4>Resolve sync conflicts</h4>'+
  (next.notice?'<p>'+esc(next.notice)+'</p>':'')+
  (next.conflicts.length?'<form class="stack" data-review-conflict><label class="field"><span id="sync-conflict-path">Conflicting file</span>'+
  '<select name="path" aria-labelledby="sync-conflict-path">'+next.conflicts.map((path=>{return'<option value="'+esc(path)+'">'+esc(path)+'</option>';})).join('')+
  '</select></label><div class="row"><button type="submit">Preview conflict</button></div></form>':
  next.canContinue?'<p>All conflicts are staged. Continue the rebase to finish or review the next conflict.</p>':'')+
  '<div class="stack" data-conflict-preview></div><div class="row">'+
  (next.canContinue?'<button type="button" class="primary" data-continue-rebase>Continue rebase</button>':'')+
  (next.canAbort?'<button type="button" data-abort-rebase>Abort rebase</button>':'')+'</div></div>';
 var review=recovery.querySelector('[data-review-conflict]'),preview=recovery.querySelector('[data-conflict-preview]');
 if(review&&selected)review.elements.path.value=selected.path;
 review?.elements.path.addEventListener('change',(()=>{preview.replaceChildren();}));
 review?.addEventListener('submit',(event=>{
  event.preventDefault();
  var path=review.elements.path.value;
  void perform('Reading versions…',(async()=>{
  var result=await api('sync_recovery',{action:'preview',path});
  if(!active())return;
  showRecovery(result);
  notice('');
  focusAfter=recovery.querySelector('[name="choice"]');
  }));
 }));
 for(var action of['continue','abort'])wireRebaseAction(action);
 if(selected)mountResolution(preview,selected);
 }
 updateButtons();
}
function wireRebaseAction(action){
 var abort=action==='abort';
 recovery.querySelector('[data-'+action+'-rebase]')?.addEventListener('click',(()=>{
 if(busy||!active()||!confirm(abort
  ?'Abort this rebase and restore the files from before it began? Edits made during conflict resolution will be discarded.'
  :'Continue the rebase with these staged resolutions? Publish later with Sync now.'))return;
 void perform(abort?'Aborting rebase…':'Continuing rebase…',(async()=>{
  var next=await api('sync_recovery',{action,confirm:true});
  if(!active())return;
  showRecovery(next);
  var outcome=next.inProgress?next.notice||'Review the remaining conflicts.':
  abort?'Rebase aborted. Local commits are available.':'Rebase complete. Use Sync now when you are ready to publish.';
  notice([outcome,next.indexWarning].filter(Boolean).join(' '));
  focusAfter=recovery.querySelector('[data-review-conflict] button, [data-continue-rebase], [data-abort-rebase]')||refreshButton;
 }));
 }));
}
function mountResolution(panel,preview){
 panel.replaceChildren(version('Local changes',preview.local,true),version('Upstream changes',preview.upstream,true),
 version('Common base',preview.base,false),version('Current working copy',preview.worktree,false));
 if(preview.worktree.kind==='unavailable'||(!preview.canManual&&
  preview.local.kind==='unavailable'&&preview.upstream.kind==='unavailable')){panel.insertAdjacentHTML('beforeend','<p>Git sync can stage resolutions for regular UTF-8 files up to 256 KiB.</p>');return;}
 panel.insertAdjacentHTML('beforeend',
 '<form class="stack"><label class="field"><span id="sync-conflict-choice">Resolution</span><select name="choice" aria-labelledby="sync-conflict-choice" required>'+
 '<option value="">Choose a resolution</option>'+
 (preview.local.kind==='unavailable'?'':'<option value="local">'+
  (preview.local.kind==='deleted'?'Delete file as in local changes':'Keep local version')+'</option>')+
 (preview.upstream.kind==='unavailable'?'':'<option value="upstream">'+
  (preview.upstream.kind==='deleted'?'Delete file as upstream did':'Use upstream version')+'</option>')+
 (preview.canManual?'<option value="manual">Edit merged text</option>':'')+'</select></label>'+
 (preview.canManual?'<label class="field" hidden><span>Merged file text</span><textarea name="text" rows="10" maxlength="262144"></textarea></label>':'')+
 '<div class="row"><button type="submit">Stage resolution</button></div></form>');
 var form=panel.querySelector('form'),choice=form.elements.choice,manual=form.elements.text;
 if(manual){manual.value=preview.worktree.text??preview.local.text??preview.upstream.text??'';choice.addEventListener('change',(()=>{manual.parentElement.hidden=choice.value!=='manual';}));}
 form.addEventListener('submit',(event=>{
 event.preventDefault();
 var selected=choice.value;
 if(!selected)return;
 void perform('Staging resolution…',(async()=>{
  var next=await api('sync_recovery',{action:'resolve',path:preview.path,approval:preview.approval,choice:selected,text:selected==='manual'?manual.value:undefined});
  if(!active())return;
  showRecovery(next);
  notice('Staged the resolution for '+preview.path+'.');
  focusAfter=recovery.querySelector('[data-review-conflict] button, [data-continue-rebase], [data-abort-rebase]')||refreshButton;
 }));
 }));
}
async function refresh(){
 var results=await Promise.allSettled([api('sync_settings',{action:'status'}),api('sync_recovery',{action:'status'}),refreshCredential()]);
 if(!active())return;
 if(results[0].status==='fulfilled')showSettings(results[0].value);
 if(results[1].status==='fulfilled')showRecovery(results[1].value);
 else rebase=undefined;
 var failure=results.find((result=>{return result.status==='rejected';}));
 if(failure)throw failure.reason;
}
identity.addEventListener('submit',(event=>{
 event.preventDefault();
 void perform('Saving Git identity…',(async()=>{
 var next=await api('sync_settings',{action:'identity',name:identity.elements.name.value,email:identity.elements.email.value});
 if(!active())return;
 showSettings(next);
 notice('Git identity saved for this brain.');
 }));
}));
origin.addEventListener('submit',(event=>{
 event.preventDefault();
 void perform('Saving origin…',(async()=>{
 var next=await api('sync_settings',{action:'origin',url:origin.elements.url.value});
 if(!active())return;
 origin.reset();
 showSettings(next);
 await refreshCredential();
 if(!active())return;
 notice('Origin saved. Sync now connects using this device’s Git credentials.');
 focusAfter=refreshButton;
 }));
}));
refreshButton.addEventListener('click',(()=>{
 void perform('Checking Git…',(async()=>{
 await refresh();
 if(!active())return;
 if(settings.repository!=='ready'){notice('');return;}
 var status=await api('sync',{status:true});
 if(!active())return;
 notice(status.repo?[status.branch||'Detached HEAD',status.dirty+' changed paths',status.ahead===null?'':status.ahead+' ahead, '+status.behind+' behind'].filter(Boolean).join(' · '):'');
 }));
}));
sync.addEventListener('submit',(event=>{
 event.preventDefault();
 if(runButton.disabled)return;
 var message=sync.elements.message.value.trim();
 void perform('Syncing this brain…',(async()=>{
 var result;
 try{result=await appWork(api('sync',message?{message}:{}));}
 finally{if(active())await refresh().catch((()=>{}));}
 if(!active())return;
 sync.reset();
 notice([result.committed?'Local commit saved ('+result.committed+').':'No local changes to commit.',result.pulled?'Pulled upstream changes.':'',result.pushed?'Pushed changes.':'',result.indexWarning].filter(Boolean).join(' '));
 }));
}));
void perform('Checking Git…',(async()=>{await refresh();if(active())notice('');}));
}
function mountMaintenanceSchedule(panel,readonly,seq){
var headersForBrain=headers(),brain=BRAIN;
var jobLabels={index:'Re-index',review:'Review queue',doctor:'Doctor',rss:'Pull saved RSS feeds',embed:'Build embeddings'};
var statusLabels={running:'Running',completed:'Completed',failed:'Failed',skipped:'Skipped',interrupted:'Interrupted'};
panel.innerHTML='<summary>Schedule maintenance</summary><div class="stack brain-mount-body">'+
 '<p>Maintenance runs while the local app or server is open. Missed runs are combined into one run when it reopens.</p>'+
 (readonly?'<p class="muted">Open a writable brain to change its schedule.</p>':'')+
 '<p data-schedule-state role="status">Loading maintenance schedule…</p><dl class="kv">'+
 '<dt>Next run</dt><dd data-schedule-next></dd><dt>Latest run</dt><dd data-schedule-latest></dd>'+
 '<dt>Scheduled jobs</dt><dd data-schedule-jobs></dd></dl>'+
 '<div data-schedule-results hidden></div><form class="stack"><label class="field"><span id="maintenance-cadence-label">Run schedule</span>'+
 '<select name="cadence" aria-labelledby="maintenance-cadence-label"><option value="6h">Every 6 hours</option>'+
 '<option value="daily" selected>Daily</option><option value="weekly">Weekly</option></select></label>'+
 '<div class="row">'+['index','review','doctor'].map((job=>{return'<label class="row"><input type="checkbox" name="job" value="'+job+'" checked> '+jobLabels[job]+'</label>';})).join('')+'</div>'+
 '<div data-schedule-network hidden><div class="stack"><div data-schedule-option="rss" hidden>'+
 '<label class="row"><input type="checkbox" name="job" value="rss" aria-describedby="maintenance-rss"> '+jobLabels.rss+'</label>'+
 '<p class="muted" id="maintenance-rss"></p></div>'+
 '<div data-schedule-option="embed" hidden>'+
 '<label class="row"><input type="checkbox" name="job" value="embed" aria-describedby="maintenance-embed"> '+jobLabels.embed+'</label>'+
 '<dl class="kv" id="maintenance-embed"><dt>Provider</dt><dd data-embed-provider></dd><dt>Model</dt><dd><code data-embed-model></code></dd>'+
 '<dt>Endpoint</dt><dd><code data-embed-endpoint></code></dd><dt>Public notes per run</dt><dd data-embed-limit></dd></dl></div></div></div>'+
 '<p data-schedule-approval class="muted" role="status" hidden></p><div class="row">'+
 '<span><button type="submit" class="primary" disabled>Save schedule</button></span><span data-schedule-pause hidden>'+
 '<button type="button">Pause schedule</button></span><span data-schedule-remove hidden>'+
 '<button type="button">Remove schedule</button></span></div></form><div data-schedule-feedback role="status"></div></div>';
var form=panel.querySelector('form'),cadence=form.elements.cadence,jobs=Array.from(form.elements.job);
var pause=panel.querySelector('[data-schedule-pause] button'),remove=panel.querySelector('[data-schedule-remove] button');
var save=form.querySelector('[type="submit"]'),stateLine=panel.querySelector('[data-schedule-state]');
var approvalLine=panel.querySelector('[data-schedule-approval]'),feedback=panel.querySelector('[data-schedule-feedback]');
var specs=[
 {job:'rss',key:'rss',box:jobs.find((input=>{return input.value==='rss';})),block:panel.querySelector('[data-schedule-option="rss"]')},
 {job:'embed',key:'embedding',box:jobs.find((input=>{return input.value==='embed';})),block:panel.querySelector('[data-schedule-option="embed"]')},
];
var state,timer,revision=0,busy=false,polling=false,dirty=false,approvals={};
function active(){return panel.isConnected&&!stale(seq)&&BRAIN===brain;}
function dates(value){return new Date(value).toLocaleString();}
function notice(message,error){feedback.className=error?'error':message?'notice':'';feedback.textContent=message;}
function syncControls(){
 var locked=readonly||busy||!state;
 cadence.disabled=locked;
 jobs.forEach((input=>{input.disabled=locked||input.closest('[data-schedule-option]')?.hidden===true;}));
 save.disabled=locked||!jobs.some((input=>{return input.checked&&!input.disabled;}));
 pause.disabled=remove.disabled=locked;
 pause.parentElement.hidden=!state?.schedule?.enabled||readonly;
 remove.parentElement.hidden=!state?.schedule||readonly;
 save.parentElement.hidden=readonly;
 save.textContent=state?.schedule&&!state.schedule.enabled?'Resume schedule':'Save schedule';
}
function paint(next,reset){
 var previous=state;
 state=next;
 var schedule=next.schedule,last=schedule?.lastRun,needsApproval=[];
 stateLine.textContent=!schedule?'No maintenance schedule.':
 schedule.bindingAvailable===false?'The brain bound to this schedule is unavailable.':
 schedule.enabled?'Maintenance schedule active.':'Maintenance schedule paused.';
 panel.querySelector('[data-schedule-next]').textContent=schedule?.nextAt!=null&&schedule.enabled
 ?dates(schedule.nextAt):schedule&&!schedule.enabled?'Paused':'Unscheduled';
 panel.querySelector('[data-schedule-latest]').textContent=last
 ?statusLabels[last.status]+' · '+dates(last.finishedAt??last.startedAt):'No scheduled runs yet.';
 panel.querySelector('[data-schedule-jobs]').textContent=schedule?.jobs.map((job=>{return jobLabels[job]||job;})).join(', ')||'None';
 var result=panel.querySelector('[data-schedule-results]');
 result.hidden=!last?.message&&!last?.jobs?.length;
 result.replaceChildren();
 if(last?.message){var explanation=_el('p',{className:'muted',textContent:last.message});result.append(explanation);}
 if(last?.jobs?.length){
 var details=_el('ul',{className:'plain'});
 last.jobs.forEach((job=>{var item=_el('li',{textContent:(jobLabels[job.name]||job.name)+' · '+statusLabels[job.status]+' · '+job.ms+' ms'});details.append(item);}));
 result.append(details);
 }
 if(reset){cadence.value=schedule?.cadence||'daily';jobs.forEach((input=>{input.checked=(schedule?.jobs||['index','review','doctor']).includes(input.value);}));}
 specs.forEach((spec=>{
 var option=next[spec.key],wasChecked=spec.box.checked;
 spec.block.hidden=!option;
 if(reset){spec.box.checked=spec.box.checked&&Boolean(option?.approved);if(spec.box.checked)approvals[spec.job]=option.id;else delete approvals[spec.job];}else if(!option||(approvals[spec.job]&&approvals[spec.job]!==option.id)||
  (previous?.[spec.key]?.approved&&!option.approved)){spec.box.checked=false;delete approvals[spec.job];}
 if(!spec.box.checked&&(schedule?.jobs.includes(spec.job)||(!reset&&wasChecked)))
  needsApproval.push(jobLabels[spec.job]);
 }));
 panel.querySelector('[data-schedule-network]').hidden=!next.rss&&!next.embedding;
 if(next.rss)panel.querySelector('#maintenance-rss').textContent=
 next.rss.count+(next.rss.count===1?' saved feed.':' saved feeds.');
 if(next.embedding){
 panel.querySelector('[data-embed-provider]').textContent=next.embedding.provider;
 panel.querySelector('[data-embed-model]').textContent=next.embedding.model;
 panel.querySelector('[data-embed-endpoint]').textContent=next.embedding.endpoint;
 panel.querySelector('[data-embed-limit]').textContent=next.embedding.limit;
 }
 approvalLine.textContent=needsApproval.length?'Review the current settings before selecting '+needsApproval.join(' and ')+' again.':'';
 approvalLine.hidden=readonly||!needsApproval.length;
 syncControls();
}
async function call(input){
 var res=await fetch('/api/maintenance',input?{method:'POST',cache:'no-store',headers:{...headersForBrain,'content-type':'application/json'},body:JSON.stringify(input),}:{cache:'no-store',headers:headersForBrain});
 var payload=await res.json();
 if(!res.ok)throw new Error(payload.error||'Could not check the maintenance schedule.');
 return payload.result;
}
async function refresh(){
 clearTimeout(timer);
 if(!active()||!panel.open||polling||busy)return;
 polling=true;
 var current=revision;
 try{var next=await call();if(active()&&revision===current){if(!state)notice('');paint(next,!dirty);}}catch(error){if(active()&&!state)notice(error.message,true);}finally{polling=false;pollAgain();}
}
function pollAgain(){clearTimeout(timer);if(active()&&panel.open&&!document.hidden)timer=setTimeout(refresh,15000);}
function onVis(){if(!active()){document.removeEventListener('visibilitychange',onVis);clearTimeout(timer);return;}if(document.hidden)clearTimeout(timer);else if(panel.open)void refresh();}
document.addEventListener('visibilitychange',onVis);
async function change(input,message){
 if(readonly||busy||!state||!active())return;
 revision++;
 busy=true;
 var changed=false;
 syncControls();
 notice('Updating maintenance schedule…');
 try{
 var next=await call(input);
 if(!active())return;
 dirty=false;
 paint(next,true);
 notice(message);
 changed=true;
 }catch(error){if(!active())return;try{var current=await call();if(active())paint(current,false);}catch(_){}if(active())notice(error.message,true);}finally{busy=false;syncControls();if(active()&&changed&&input.action!=='save')save.focus();pollAgain();}
}
panel.addEventListener('toggle',(()=>{if(panel.open)void refresh();else clearTimeout(timer);}));
form.addEventListener('change',(event=>{
 if(!active()||!state||readonly||busy)return;
 dirty=true;
 var spec=specs.find((candidate=>{return candidate.box===event.target;}));
 if(spec){var option=state[spec.key];if(spec.box.checked&&option)approvals[spec.job]=option.id;else delete approvals[spec.job];}
 syncControls();
}));
form.addEventListener('submit',(event=>{
 event.preventDefault();
 if(save.disabled||!active())return;
 var chosen=jobs.filter((input=>{return input.checked&&!input.disabled;})).map((input=>input.value)),confirmed={};
 for(var spec of specs){
 if(!chosen.includes(spec.job))continue;
 if(approvals[spec.job]!==state[spec.key]?.id){notice('Review the current settings and select '+jobLabels[spec.job]+' again.',true);return;}
 confirmed[spec.job]=approvals[spec.job];
 }
 void change({action:'save',cadence:cadence.value,jobs:chosen,...(Object.keys(confirmed).length?{approvals:confirmed}:{})},'Maintenance schedule saved.');
}));
pause.addEventListener('click',(()=>{void change({action:'pause'},'');}));
remove.addEventListener('click',(()=>{void change({action:'remove'},'Maintenance schedule removed.');}));
syncControls();
}
var SETTINGS_SECTIONS={
overview:{label:'Overview',heading:'This server',description:'Active brain, local service and cache status.'},
brains:{label:'Brain folders',heading:'Brain setup',description:'Manage mounted folders, write attribution and portable Markdown conventions.'},
ai:{label:'AI providers',heading:'AI and models',description:'Set model defaults, endpoints and per-user provider keys.'},
sync:{label:'Git sync',heading:'Sync with Git',description:'Review the destination, set credentials and manage synchronization.'},
search:{label:'Search and cache',heading:'Search and cache',description:'Choose where search data lives, update embeddings and watch for external changes.'},
maintenance:{label:'Maintenance',heading:'Maintenance',description:'Check or rebuild the index, run jobs and schedule recurring maintenance.'},
exports:{label:'Exports',heading:'Exports',description:'Save a graph viewer, graph data or portable Markdown.'},
connections:{label:'Connections',heading:'Connections',description:'Manage your GitHub token, MCP access, or the web clip bookmarklet.'},
privacy:{label:'Privacy and usage',heading:'Privacy and usage',description:'Manage local counts and opt-in usability recording.'},
advanced:{label:'Advanced operations',heading:'Advanced tools',description:'Run command options or a bounded web enrichment pass.'},
};
async function renderSettings(section,seq){
var st=STATUS||{},mcpArgs=st.brain?['--brain',st.brain,'mcp']:['--bundle',st.bundle||'<bundle>','mcp'];
function mcpJson(trusted){return JSON.stringify({mcpServers:{okbrain:{command:'okb',args:trusted?mcpArgs.concat('--trusted'):mcpArgs}}},null,2);}
var selected=section==='usability'?'privacy':section||'overview';
if(!Object.hasOwn(SETTINGS_SECTIONS,selected))selected='overview';
var category=SETTINGS_SECTIONS[selected];
var panels={
 overview:
 '<section class="settings-panel stack" aria-label="This server"><dl class="kv settings-server">'+
 '<dt>okbrain</dt><dd>'+esc(st.version||'?')+' · writes OKF '+esc(st.okfVersion||'?')+'</dd>'+
 '<dt>Bundle</dt><dd><code>'+esc(st.bundle||'?')+'</code>'+(st.brain?' (brain <strong>'+esc(st.brain)+'</strong>)':'')+
 (st.readonly?' <span class="chip warn">read-only</span>':'')+'</dd>'+
 '<dt>Caches</dt><dd>'+(st.cacheError?'unavailable':
  (st.hasIndex?'index ✓':'no index')+' · '+(st.hasVectors?'vectors ✓':'no vectors'))+'</dd>'+
 '<dt>Retrieval profile</dt><dd>'+esc(st.retrievalProfile||'balanced')+'</dd>'+
 '<dt>Actor</dt><dd>'+esc(st.actor||'?')+'</dd>'+
 '<dt>Port</dt><dd>'+esc(st.port||'?')+' (127.0.0.1 only)</dd></dl>'+
 '<div class="row"><a href="#setup" class="link-button">Run setup again</a></div></section>',
 brains:
 '<section id="brain-mount-settings" class="stack"></section>'+
 (st.readonly?'':'<div class="row"><button id="set-default-brain" type="button"'+(st.isDefaultBundle?' disabled':'')+
  '>Use as default brain</button><span id="default-brain-status" role="status">'+
  (st.isDefaultBundle?'This folder is the default.':'Used when okb starts without a folder argument.')+'</span></div>')+
 '<h3>Identity</h3><form id="actf" class="row">'+
 '<label class="field" style="flex:1"><span>Actor (generated.by / verified.by on your writes)</span>'+
 '<input id="act-in" value="'+esc(st.actor||'')+'" placeholder="human:alice"></label>'+
 '<button>Save</button></form><div id="act-out"></div>'+
 (st.readonly?'':'<form id="folder-log-form" class="stack"><h4>Folder change log</h4>'+
  '<p class="muted">Record future changes to a folder and its subfolders in a separate log.md.</p>'+
  '<label class="field"><span>Folder path in this brain</span><input name="folder" placeholder="notes/projects" required></label>'+
  '<div class="row"><button type="submit">Enable folder log</button></div><div role="status"></div></form>')+
 (st.readonly?'':'<form id="manifest-style-form" class="stack"><h4>Markdown indexes</h4>'+
  '<div class="row"><label class="field"><span id="manifest-style-label">Index format</span><select name="style" aria-labelledby="manifest-style-label" required>'+
  '<option value="">Choose a format</option><option value="grouped">Grouped headings</option>'+
  '<option value="reference">OKF reference headings and relative links</option></select></label>'+
  '<button type="submit">Update index files</button></div><div role="status"></div></form>'),
 ai:
 '<h3>AI providers</h3>'+
 '<form id="setf" class="stack"><div class="grid">'+
 field('provider','Chat provider','','anthropic | openai | gemini | openrouter | local')+
 field('model','Chat model','','provider default')+
 field('base-url','Chat endpoint (optional)','','provider default')+
 field('embed-provider','Embed provider','','openai | voyage | gemini | local')+
 field('embed-model','Embed model','','provider default')+
 field('embed-base-url','Embedding endpoint (optional)','','provider default')+
 '</div><div class="row">'+
 '<label><input id="reset-chat-endpoint" type="checkbox" aria-controls="ed-base-url"> Restore default chat endpoint</label>'+
 '<label><input id="reset-embed-endpoint" type="checkbox" aria-controls="ed-embed-base-url"> Restore default embedding endpoint</label></div>'+
 '<div class="row"><label class="field"><span>Retrieval profile</span>'+
 '<select id="ed-retrieval-profile"><option value="">(keep)</option>'+
 '<option>lean</option><option>balanced</option><option>max</option></select></label>'+
 '<button>Save</button></div></form>'+
 '<div id="set-out"></div><p class="muted">A local provider needs no API key.</p><section id="provider-keys" class="stack"></section>'+
 '<div class="settings-related"><a href="#accounts">Manage ChatGPT accounts</a> · <a href="#ask">Open Ask</a></div>',
 sync:
 '<section id="sync-settings" class="stack" aria-labelledby="sync-title"><h3 id="sync-title">Git sync</h3>'+
 (st.readonly?'<p>Open a writable brain to set up or run Git sync.</p>':
  '<p data-sync-state></p><details data-sync-setup hidden><summary>Repository setup</summary><div class="stack">'+
  '<form class="stack" data-sync-identity><div class="grid">'+
  '<label class="field"><span>Git name</span><input name="name" autocomplete="name" maxlength="256" required></label>'+
  '<label class="field"><span>Git email</span><input name="email" type="email" autocomplete="email" maxlength="256" required></label></div>'+
  '<p class="muted">Git records this name and email on commits.</p><div class="row"><button>Save Git identity</button></div></form>'+
  '<div hidden><form class="stack" data-sync-origin>'+
  '<label class="field"><span>Origin HTTPS URL</span><input type="url" name="url" maxlength="2048" autocomplete="off" required></label>'+
  '<p class="muted">Choose an empty HTTPS repository. Connecting saves its URL.</p>'+
  '<div class="row"><button>Connect origin</button></div></form></div></div></details>'+
  '<div data-sync-destinations hidden><div class="stack"><dl class="kv"><dt>Fetch from</dt><dd><code data-sync-fetch></code></dd>'+
  '<dt>Push to</dt><dd><code data-sync-push></code></dd></dl>'+
  '<details data-sync-origin-manage><summary>Manage origin</summary><div class="stack brain-mount-body">'+
  '<form class="stack"><label class="field"><span>New origin HTTPS URL</span>'+
  '<input type="url" name="url" maxlength="2048" autocomplete="off" required></label>'+
  '<div class="row"><button type="submit">Preview origin change</button></div></form>'+
  '<div class="row"><button type="button" data-preview-origin-disconnect>Preview disconnection</button></div>'+
  '<div data-sync-origin-preview hidden><div class="card stack"><h4 tabindex="-1">Review origin change</h4>'+
  ['current','proposed'].map((key=>{
  return'<div data-origin-destination="'+key+'"><h5>'+
  (key==='current'?'Current destination':'New destination')+'</h5><dl class="kv">'+
  '<dt>Configured origin</dt><dd><code data-origin-url="origin"></code></dd>'+
  '<dt>Fetch from</dt><dd><code data-origin-url="fetch"></code></dd>'+
  '<dt>Push to</dt><dd><code data-origin-url="push"></code></dd></dl></div>';
  })).join('')+'<p data-origin-effect></p><div class="row"><button type="button" data-confirm-origin-change disabled></button></div>'+
  '<div class="row"><button type="button" data-cancel-origin-change>Cancel origin change</button></div></div></div>'+
  '<p data-origin-feedback role="status" hidden></p></div></details></div></div>'+
  '<details data-sync-github hidden><summary>GitHub credentials</summary><div class="stack">'+
  '<p class="muted" data-sync-github-status></p><div hidden>'+
  '<p>For a private repository, use a fine-grained token for <code data-sync-github-repo></code> with Contents read and write access.</p>'+
  '<form class="stack" autocomplete="off">'+
  '<label class="field"><span>GitHub login</span><input name="login" maxlength="39" spellcheck="false" required></label>'+
  '<label class="field"><span>GitHub personal access token</span><input name="token" type="password" maxlength="267" autocomplete="new-password" spellcheck="false" required></label>'+
  '<div class="row"><button type="submit">Save GitHub credential</button></div></form></div>'+
  '<div hidden><button type="button" data-remove-sync-credential>Remove GitHub credential</button></div><p role="status"></p></div></details>'+
  '<form class="stack" data-sync-run><label class="field"><span>Commit message (optional)</span>'+
  '<input name="message" placeholder="Automatic timestamped message"></label><div class="row">'+
  '<button type="button" data-sync-refresh>Refresh Git status</button><button type="submit" disabled>Sync now</button></div></form>'+
  '<div data-sync-feedback role="status"></div><div data-sync-recovery hidden></div>')+'</section>',
 search:
 '<section id="cache-settings" class="stack"><h3>Search and graph cache</h3>'+
 '<p>Active backend <strong data-cache-backend></strong></p>'+(st.readonly?'':
  '<details><summary>Change cache backend</summary><p class="muted">Connect to PostgreSQL with pgvector on this computer. The database stores searchable note text, including private drafts, along with graph data and any embeddings you build. Use a database you trust.</p>'+
  '<form class="stack"><label class="field"><span>Local PostgreSQL connection URL</span>'+
  '<input type="password" name="connection" maxlength="4096" autocomplete="off" spellcheck="false" required></label>'+
  '<div class="row"><button type="submit">Connect and use PostgreSQL</button>'+
  '<button data-cache-sqlite type="button" hidden>Use SQLite</button></div></form></details>')+
 '<p role="status">'+esc(st.cacheError||'')+'</p></section>'+
 '<form id="embedf" class="stack"><h4>Embeddings</h4><div class="grid">'+
 field('run-embed-provider','Provider override','','Configured provider')+
 field('run-embed-model','Model override','','Configured model')+
 '<label class="field"><span>Max notes this run</span><input id="embed-limit" type="number" min="0" placeholder="All pending notes"></label>'+
 '</div><p class="muted">Changing the provider or model rebuilds the vector cache.</p>'+
 '<label class="row"><input type="checkbox" id="embed-private"> Include private notes in embeddings</label>'+
 '<div class="row"><button>Embed</button></div><div id="embed-out" aria-live="polite"></div></form>'+
 '<section id="bundle-watch" class="stack"><h4>Watch brain folder</h4>'+
 '<p class="muted">Keep keyword search and graph links current when you edit Markdown in another app.</p>'+
 '<div class="row"><button data-start-watch disabled>Start watching</button><button data-stop-watch disabled>Stop watching</button></div>'+
 '<p role="status">Checking watch status…</p></section>',
 maintenance:
 '<h3>Index and diagnostics</h3><div class="row">'+
 '<button id="mx-index">Re-index</button>'+
 '<button id="mx-doctor">Doctor</button>'+
 '<button id="mx-rebuild" class="danger">Rebuild (wipe + reindex)</button></div>'+
 '<details id="maintenance-schedule"></details>'+
 '<div class="row"><span class="muted">Jobs:</span>'+
 ['index','embed','rss','review','doctor'].map((j=>{return'<label class="row"><input type="checkbox" class="jobcb" value="'+j+'" checked> '+j+'</label>';})).join('')+'<button id="mx-jobs">Run jobs</button></div>'+
 (st.readonly?'':'<form id="mx-upgrade-form" class="stack"><h4>OKF v0.2 migration</h4>'+
  field('upgrade-by','Actor to credit (optional)','','Current actor')+
  '<div class="row"><button id="mx-upgrade-dry" type="submit">Preview upgrade</button>'+
  '<button id="mx-upgrade" type="submit">Upgrade bundle</button></div></form>')+'<div id="mx-out"></div>',
 exports:
 '<section class="settings-panel stack"><h3>Offline graph viewer</h3><div class="row"><button id="mx-viz">Export viz.html</button>'+
 '<label><input id="mx-viz-fonts" type="checkbox"> Embed app fonts in graph export</label>'+
 (st.readonly?'':'<label><input id="mx-viz-private" type="checkbox"> Include private drafts in graph export</label>')+'</div><div id="viz-out" aria-live="polite"></div></section>'+
 '<section class="stack" aria-labelledby="graph-json-export-heading"><h4 id="graph-json-export-heading">Graph JSON export</h4>'+
 '<form id="graph-json-export" class="stack">'+
 '<p class="muted">Save this brain’s notes and links as a JSON file for other tools. Private drafts are left out by default.</p>'+
 (st.readonly?'':'<label class="row"><input type="checkbox" name="private"> Include private drafts in graph JSON</label>')+
 '<div class="row"><button type="submit">Export graph JSON</button><span role="status"></span></div></form></section>'+
 '<section class="stack" aria-labelledby="markdown-export-heading"><h4 id="markdown-export-heading">Markdown and Obsidian export</h4>'+
 (st.readonly?'<p>Open a writable brain to export its notes.</p>':
  '<form id="markdown-export" class="stack"><label class="field"><span>New export folder (absolute path)</span>'+
  '<input name="destination" autocomplete="off" spellcheck="false" maxlength="4096" required aria-describedby="markdown-export-help"></label>'+
  '<p class="muted" id="markdown-export-help">Choose a new folder outside this brain. Open it as an Obsidian vault or browse the Markdown in any editor.</p>'+
  '<label class="row"><input type="checkbox" name="private"> Include private drafts in Markdown export</label>'+
  '<div class="row"><button type="submit">Export Markdown</button><span role="status"></span></div></form>')+'</section>',
 connections:
 '<section id="user-github-token" class="card settings-panel stack"></section>'+
 '<section id="mcp-settings" class="stack"></section>'+
 '<details id="mcp-stdio"><summary>MCP stdio client configuration</summary><div class="stack brain-mount-body">'+
 '<p class="muted">Paste this configuration into a local MCP client so it can launch okbrain over stdio.</p>'+
 (st.readonly?'':'<label class="row"><input type="checkbox" data-trusted-stdio> Allow this trusted client to write to the selected brain</label>')+
 '<pre>'+esc(mcpJson(false))+'</pre><div class="row"><button type="button">Copy stdio configuration</button></div><p role="status"></p></div></details>'+
 '<h3>Bookmarklet</h3><div id="bm-out"></div>',
 privacy:
 (st.readonly?'':'<section id="note-usage-settings" class="stack"><h3>Local note usage</h3>'+
  '<p class="muted">Count opens and verified Ask citations for this brain on this device. The last 30 days of counts appear on notes.</p>'+
  '<div class="row"><button data-usage-enable type="button" hidden>Turn on local counts</button>'+
  '<button data-usage-disable type="button" hidden>Turn off and clear counts</button></div><div role="status"></div></section>')+
 '<section id="usability-session" class="stack" aria-labelledby="usability-title">'+
 '<h3 id="usability-title" tabindex="-1">Usability session</h3>'+
 (st.readonly?'<p>Open a writable brain to run a usability session.</p>':
  '<p class="muted">Measure the time to a first saved note and how well notes are found again in a facilitated session. '+
  'Recording is off until you start it. It covers this brain only and stays on this device.</p>'+
  '<p><strong>Recorded.</strong> The kind of each action (save, search, open, browse, map, ask, review, or error), '+
  'when it happened after the session started, how long it took, result counts, the position of an opened result, '+
  'and the task labels you enter.</p>'+
  '<p><strong>Never recorded.</strong> Note text, titles, IDs, paths, or tags. Search and question text. Answers. Error messages.</p>'+
  '<p data-usability-state role="status" tabindex="-1">Checking for a session…</p>'+
  '<div class="row" data-usability-idle hidden><button type="button" data-usability-start>Start session</button></div>'+
  '<div class="stack" data-usability-active hidden>'+
  '<form class="stack" data-usability-next hidden><div class="row"><label class="field"><span>Task label</span>'+
  '<input name="label" maxlength="16" pattern="[A-Za-z0-9_\\-]{1,16}" required autocomplete="off" spellcheck="false" '+
  'placeholder="T3" aria-describedby="usability-label-help"></label><button type="submit">Start task</button></div>'+
  '<p class="muted" id="usability-label-help">Use up to 16 letters, digits, hyphens, or underscores.</p></form>'+
  '<div class="stack" data-usability-open role="group" aria-labelledby="usability-open-task" hidden>'+
  '<p id="usability-open-task"></p><div class="row">'+
  '<button type="button" data-outcome="found">End as found</button>'+
  '<button type="button" data-outcome="not_found">End as not found</button>'+
  '<button type="button" data-outcome="abandoned">End as abandoned</button></div></div>'+
  '<div class="row"><button type="button" data-usability-stop>Stop session</button></div></div>'+
  '<div class="row" data-usability-stored hidden><button type="button" data-usability-export>Export JSON</button>'+
  '<button type="button" class="danger" data-usability-clear>Clear sessions</button></div>'+
  '<div data-usability-feedback role="status"></div>')+'</section>',
 advanced:
 '<details id="advanced-operations" open></details>'+
 '<details><summary>Enrichment (guardrailed web pass)</summary><div class="stack brain-mount-body">'+
 '<form id="enrf" class="stack"><div class="grid">'+
 field('web-seed','Seed URLs','','comma-separated http(s) URLs')+
 field('task','Task','','what to improve (optional)')+
 field('concept','Focus concept','','existing concept id (optional)')+
 field('web-max-pages','Max pages','','5')+
 field('web-max-depth','Max depth','','1')+
 field('allow-host','Allowed hosts','','default: the seeds’ hosts')+
 field('allow-path','Allowed path prefixes','','e.g. /guide,/reference')+
 field('deny-path','Denied path prefixes','','e.g. /admin,/login')+
 '<label class="field"><span>Web</span><select id="ed-no-web"><option value="">on</option><option value="1">off (--no-web)</option></select></label>'+
 '</div><div class="row"><button>Run enrich</button></div></form>'+
 '<div id="enr-out" aria-live="polite"></div></div></details>',
};
var items=Object.entries(SETTINGS_SECTIONS).map((entry=>{
 var name=entry[0],descriptor=entry[1],href=name==='overview'?'#settings':'#settings/'+name;
 return'<a href="'+href+'"'+(name===selected?' aria-current="page"':'')+'>'+descriptor.label+'</a>';
})).join('');
view.innerHTML='<div class="settings-workspace"><h2>Settings</h2>'+
 '<div class="settings-layout"><nav class="settings-nav" aria-label="Settings sections">'+items+'</nav>'+
 '<section class="settings-content stack" aria-labelledby="settings-heading"><header class="stack">'+
 '<div class="row"><h3 id="settings-heading" tabindex="-1">'+category.heading+'</h3>'+
 (selected==='overview'?'':'<span class="chip" title="Active brain" data-settings-brain>'+
 esc(st.brain||(st.bundle||'').split(/[\\/]/u).filter(Boolean).pop()||'Default folder')+'</span>')+'</div>'+
 '<p class="muted">'+category.description+'</p></header>'+
 (st.readonly&&selected!=='overview'?'<p class="notice">This brain is mounted read-only.</p>':'')+
 panels[selected]+'</section></div></div>';
var settingsNav=view.querySelector('.settings-nav'),currentLink=settingsNav.querySelector('[aria-current="page"]');
if(settingsNav.scrollWidth>settingsNav.clientWidth){settingsNav.scrollLeft+=currentLink.getBoundingClientRect().left-settingsNav.getBoundingClientRect().left-(settingsNav.clientWidth-currentLink.offsetWidth)/2;}
if(section==='usability')_id('usability-title').focus();
else _id('settings-heading').focus({preventScroll:true});
var show=setHtml,readonly=Boolean(st.readonly);
if(readonly)view.querySelectorAll('#actf button, #setf button, #enrf button, #embedf button, #mx-index, #mx-rebuild, #mx-jobs')
 .forEach((button=>{button.disabled=true;}));
switch(selected){
 case'brains':
 renderBrainMounts(_id('brain-mount-settings'),readonly,seq);
 break;
 case'ai':{
 var keysHost=_id('provider-keys');
 window.okbLoader.ensure('accounts').then((()=>{if(!stale(seq)&&keysHost&&keysHost.isConnected)window.renderProviderKeys(keysHost,readonly);}),(()=>{if(!stale(seq)&&keysHost&&keysHost.isConnected)window.okbLoader.renderError(keysHost,(()=>{void renderSettings(section,seq);}));}));
 break;
 }
 case'sync':
 if(!readonly)mountGitSync(_id('sync-settings'),seq);
 break;
 case'search':
 mountCacheSettings(_id('cache-settings'));
 mountBundleWatch(_id('bundle-watch'),readonly,seq);
 break;
 case'maintenance':
 mountMaintenanceSchedule(_id('maintenance-schedule'),readonly,seq);
 break;
 case'connections':{
 showBookmarklet();
 mountUserGitHubToken(_id('user-github-token'),readonly,seq);
 var mcpHost=_id('mcp-settings');
 window.okbLoader.ensure('settings-connections').then((()=>{if(!stale(seq)&&mcpHost&&mcpHost.isConnected)window.okbMcpSettings.mount(mcpHost,{readonly,requestHeaders:headers});}),(()=>{if(!stale(seq)&&mcpHost&&mcpHost.isConnected)window.okbLoader.renderError(mcpHost,(()=>{void renderSettings(section,seq);}));}));
 break;
 }
 case'privacy':
 if(!readonly){mountNoteUsageSettings(_id('note-usage-settings'));mountUsabilitySession(_id('usability-session'),seq);}
 break;
 case'advanced':{
 var advHost=_id('advanced-operations');
 window.okbLoader.ensure('settings-advanced').then((()=>{if(!stale(seq)&&advHost&&advHost.isConnected){window.okbAdvancedSettings.mount(advHost,{api,headers,readonly,saveFile,readAnswerEvents,detached:()=>stale(seq),});}}),(()=>{if(!stale(seq)&&advHost&&advHost.isConnected)window.okbLoader.renderError(advHost,(()=>{void renderSettings(section,seq);}));}));
 break;
 }
}
var stdio=_id('mcp-stdio');
if(stdio){
 var trustedStdio=stdio.querySelector('[data-trusted-stdio]'),stdioOutput=stdio.querySelector('pre'),stdioStatus=stdio.querySelector('[role="status"]');
 trustedStdio?.addEventListener('change',(()=>{stdioOutput.textContent=mcpJson(trustedStdio.checked);stdioStatus.textContent='';}));
 stdio.querySelector('button').addEventListener('click',(async()=>{try{await navigator.clipboard.writeText(stdioOutput.textContent);stdioStatus.textContent='Stdio configuration copied.';}catch(_){stdioStatus.textContent='Select and copy the configuration above.';}}));
}
var folderLog=_id('folder-log-form');
folderLog?.addEventListener('submit',(async event=>{
 event.preventDefault();
 var status=folderLog.querySelector('[role="status"]'),button=folderLog.querySelector('button');
 button.disabled=true;
 try{var result=await api('create_directory_log',{folder:folderLog.elements.folder.value});status.textContent=result.folder+'/log.md '+(result.created?'created.':'is already enabled.');}catch(error){status.textContent=error.message;}
 finally{button.disabled=false;}
}));
var manifestStyle=_id('manifest-style-form');
manifestStyle?.addEventListener('submit',(async event=>{
 event.preventDefault();
 var status=manifestStyle.querySelector('[role="status"]'),button=manifestStyle.querySelector('button');
 button.disabled=true;
 try{await appWork(api('set_index_style',{style:manifestStyle.elements.style.value}));status.textContent='Markdown index files updated.';}catch(error){status.textContent=error.message;}
 finally{button.disabled=false;}
}));
var setDefault=_id('set-default-brain');
if(setDefault)setDefault.addEventListener('click',(async()=>{
 setDefault.disabled=true;
 var status=_id('default-brain-status');
 try{await api('brain_default',{});status.textContent='This folder is the default.';await refreshStatus();}catch(error){setDefault.disabled=false;status.textContent=error.message;}
}));
_id('actf')?.addEventListener('submit',(async e=>{
 e.preventDefault();
 var actor=_id('act-in').value.trim();
 if(!actor)return;
 working('act-out','saving');
 try{var r=await api('init',{actor,'no-default-bundle':true});show('act-out','<div class="notice">actor: '+esc(r.actor)+'</div>');refreshStatus();}catch(err){show('act-out',errorBox(err));}
}));
var endpointResets=(selected==='ai'?[['reset-chat-endpoint','base-url'],['reset-embed-endpoint','embed-base-url']]:[]).map((pair=>{var checkbox=_id(pair[0]),input=_id('ed-'+pair[1]);checkbox.addEventListener('change',(()=>{input.disabled=checkbox.checked;}));return{checkbox,input,param:pair[1]};}));
_id('setf')?.addEventListener('submit',(async e=>{
 e.preventDefault();
 var params={'no-default-bundle':true};
 ['provider','model','base-url','embed-provider','embed-model','embed-base-url','retrieval-profile'].forEach((n=>{var v=_id('ed-'+n).value.trim();if(v)params[n]=v;}));
 var restoring=endpointResets.filter((reset=>reset.checkbox.checked));
 restoring.forEach((reset=>{params[reset.param]='';}));
 working('set-out','saving');
 try{
 var r=await api('init',params);
 restoring.forEach((reset=>{reset.input.value='';reset.input.disabled=false;reset.checkbox.checked=false;}));
 show('set-out','<div class="notice">chat: '+esc(r.chat.provider+' / '+r.chat.model+
  ' ('+r.chat.keyStatus+')')+'\nembed: '+esc(r.embed.provider+' / '+r.embed.model+
  ' ('+r.embed.keyStatus+')')+'</div>');
 }catch(err){show('set-out',errorBox(err));}
}));
_id('enrf')?.addEventListener('submit',(async e=>{
 e.preventDefault();
 var params={};
 ['web-seed','task','concept','allow-host','allow-path','deny-path'].forEach((n=>{var v=_id('ed-'+n).value.trim();if(v)params[n]=v;}));
 ['web-max-pages','web-max-depth'].forEach((n=>{var v=_id('ed-'+n).value.trim();if(v)params[n]=parseInt(v,10);}));
 if(_id('ed-no-web').value)params['no-web']=true;
 working('enr-out','enriching');
 try{
 var r=await appWork(api('enrich',params));
 show('enr-out','<div class="notice">'+esc(
  r.fetched.map((u=>{return'fetched '+u;}))
  .concat(r.written.map((w=>{return(w.created?'created ':'enriched ')+w.id;})))
  .concat([(r.summary||'(no summary)')+' — '+r.steps+' steps']).join('\n'))+'</div>');
 }catch(err){show('enr-out',errorBox(err));}
}));
async function maint(op,verb,params,render,output){
 var target=output||'mx-out';
 working(target,verb);
 try{var result=await appWork(api(op,params||{}));if(!stale(seq))show(target,(render||jsonNotice)(result));await refreshStatus();}catch(e){if(!stale(seq))show(target,errorBox(e));}
}
_id('mx-index')?.addEventListener('click',(()=>{maint('index','indexing');}));
_id('embedf')?.addEventListener('submit',(e=>{
 e.preventDefault();
 var params={},provider=_id('ed-run-embed-provider').value.trim(),model=_id('ed-run-embed-model').value.trim(),limit=_id('embed-limit').valueAsNumber;
 if(provider)params.provider=provider;
 if(model)params.model=model;
 if(Number.isFinite(limit))params.limit=limit;
 if(_id('embed-private').checked)params['include-private']=true;
 maint('embed','embedding',params,null,'embed-out');
}));
_id('mx-doctor')?.addEventListener('click',(()=>{maint('doctor','checking',{},doctorSummary);}));
_id('mx-viz')?.addEventListener('click',(()=>{
 var includePrivate=Boolean(_id('mx-viz-private')?.checked);
 if(includePrivate&&!confirm('The exported HTML will contain private draft text. Export it?'))return;
 var fonts=_id('mx-viz-fonts').checked;
 maint('export_viz','exporting',{'include-private':includePrivate,fonts},(r=>{return'<div class="notice">wrote '+esc(r.path)+' ('+r.nodes+' concepts, '+r.edges+' links)</div>';}),'viz-out');
}));
var graphJson=_id('graph-json-export');
graphJson?.addEventListener('submit',(async event=>{
 event.preventDefault();
 var includePrivate=Boolean(graphJson.elements.private?.checked),button=graphJson.querySelector('button'),status=graphJson.querySelector('[role="status"]');
 if(button.disabled)return;
 if(includePrivate&&!confirm('The graph JSON will contain private draft text. Export it?'))return;
 button.disabled=true;
 Okb.working(status,'preparing graph JSON');
 try{
 var graph=await appWork(api('export_graph',{'include-private':includePrivate}));
 if(stale(seq))return;
 var name=includePrivate?'okbrain-graph-private.json':'okbrain-graph.json';
 saveFile(name,JSON.stringify(graph,null,2)+'\n','application/json');
 status.textContent='Saving '+name+' with '+graph.nodes.length+(graph.nodes.length===1?' note and ':' notes and ')+
  graph.edges.length+(graph.edges.length===1?' link':' links')+
  (includePrivate?', including private drafts.':'. Private drafts are left out.');
 }catch(error){if(!stale(seq))status.innerHTML=errorBox(error);}finally{button.disabled=false;}
}));
var markdown=_id('markdown-export');
if(markdown)markdown.addEventListener('submit',(async event=>{
 event.preventDefault();
 var destination=markdown.elements.destination.value.trim(),includePrivate=markdown.elements.private.checked,button=markdown.querySelector('button');
 var status=markdown.querySelector('[role="status"]');
 if(!destination||button.disabled)return;
 if(includePrivate&&!confirm('The Markdown export will contain private drafts. Export them?'))return;
 button.disabled=true;
 Okb.working(status,'exporting notes');
 try{
 var result=await appWork(api('export_markdown',{destination,'include-private':includePrivate}));
 if(!stale(seq))status.textContent='Exported '+result.notes+(result.notes===1?' note to ':' notes to ')+result.path;
 }catch(error){if(!stale(seq))status.innerHTML=errorBox(error);}finally{button.disabled=false;}
}));
_id('mx-rebuild')?.addEventListener('click',(()=>{if(!confirm('Rebuild wipes the derived index and rebuilds it from the bundle. Continue?'))return;maint('rebuild','rebuilding',{'confirm-destructive':true});}));
_id('mx-jobs')?.addEventListener('click',(()=>{
 var only=Array.prototype.map.call(document.querySelectorAll('.jobcb:checked'),(cb=>cb.value));
 if(!only.length)return;
 maint('jobs','running jobs',{only:only.join(',')},(rs=>{return'<div class="notice">'+esc(rs.map((j=>{return(j.skipped?'[skip] ':j.ok?'[ ok ] ':'[FAIL] ')+j.name+' — '+j.detail;})).join('\n'))+'</div>';}));
}));
var upgradeRender=u=>{
 var verb=u.dryRun?'would upgrade':'upgraded';
 return'<div class="notice">'+esc(u.upgraded.map((x=>{return verb+' '+x.id+' — '+x.changes.join(', ');}))
 .concat([u.upgraded.length+' '+verb+', '+u.unchanged+' already v'+u.okfVersion+(u.declared?'; root index.md declares okf_version '+u.okfVersion:'')]).join('\n'))+'</div>';
};
var upgradeForm=_id('mx-upgrade-form');
if(upgradeForm)upgradeForm.addEventListener('submit',(event=>{
 event.preventDefault();
 var preview=event.submitter?.id!=='mx-upgrade';
 if(!preview&&!confirm('Rewrite v0.1 conventions (timestamp, # Citations, last_reviewed) as OKF v0.2 frontmatter across the bundle?'))return;
 var by=_id('ed-upgrade-by').value.trim(),params=preview?{'dry-run':true}:{};
 if(by)params.by=by;
 void maint('upgrade',preview?'previewing':'upgrading',params,upgradeRender);
}));
}
function mountUserGitHubToken(host,readonly,seq){
if(!host)return;
host.innerHTML='<h3>GitHub token</h3>'+
 '<p class="muted">One fine-grained token per user for listing repositories and creating pull requests. Project tokens take precedence. The coding agent never receives this token. '+
 '<a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Create a fine-grained token</a></p>'+
 '<p data-gh-status role="status">Checking GitHub token...</p>'+
 (readonly?'':'<form class="row" data-gh-form><label class="field" style="flex:1"><span>Fine-grained token</span>'+
 '<input name="token" type="password" autocomplete="off" placeholder="github_pat_..." required></label>'+
 '<button type="submit">Save token</button><button type="button" data-gh-remove disabled>Remove token</button></form>');
var statusEl=host.querySelector('[data-gh-status]'),form=host.querySelector('[data-gh-form]'),removeBtn=host.querySelector('[data-gh-remove]');
function paint(info){
 if(!info||!info.saved){statusEl.textContent='No per-user GitHub token saved.';if(removeBtn)removeBtn.disabled=true;}else{statusEl.textContent=info.login?'Signed in as @'+info.login+'.':'GitHub token saved.';if(removeBtn)removeBtn.disabled=false;}
}
void get('/api/github-token',false).then((res=>{if(!stale(seq)&&host.isConnected)paint(res.result);}),(err=>{if(!stale(seq)&&host.isConnected)statusEl.innerHTML=errorBox(err);}));
if(form)form.addEventListener('submit',(async event=>{
 event.preventDefault();
 var token=form.elements.token.value.trim();
 if(!token)return;
 form.inert=true;
 statusEl.textContent='Checking token...';
 try{
 var res=await fetch('/api/github-token',{method:'POST',headers:{'x-okb-token':TOKEN,'content-type':'application/json'},body:JSON.stringify({action:'save',token}),});
 var data=await res.json();
 if(!res.ok)throw new Error(data.error||res.statusText);
 if(stale(seq)||!host.isConnected)return;
 form.elements.token.value='';
 paint(data.result);
 }catch(error){if(!stale(seq)&&host.isConnected)statusEl.innerHTML=errorBox(error);}finally{form.inert=false;}
}));
if(removeBtn)removeBtn.addEventListener('click',(async()=>{
 if(!confirm('Remove the saved per-user GitHub token?'))return;
 removeBtn.disabled=true;
 try{
 var res=await fetch('/api/github-token',{method:'POST',headers:{'x-okb-token':TOKEN,'content-type':'application/json'},body:JSON.stringify({action:'remove'}),});
 var data=await res.json();
 if(!res.ok)throw new Error(data.error||res.statusText);
 if(!stale(seq)&&host.isConnected)paint(data.result);
 }catch(error){if(!stale(seq)&&host.isConnected)statusEl.innerHTML=errorBox(error);}
}));
}
