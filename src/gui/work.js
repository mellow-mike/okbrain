/* Phase 3 Work interface: project sidebar, streaming Pi Durable agent thread,
   composer with @ / menus and control popovers, inline approvals and plans,
   Changes/Checks/Commands/Context right pane, and New project / Consent / Delete dialogs. */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
function _id(id){return document.getElementById(id);}
var esc=window.okbRender.esc,EXCLUDED_SUMMARY='.env files, private keys, credential files, lock files, build output and vendored code';
var EXCLUDED_DETAILS=[
 '.env, .env.*, *.pem, *.key, id_rsa, id_ed25519, credentials.*, secrets.*',
 'package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lock, Cargo.lock, poetry.lock',
 'node_modules/, dist/, build/, out/, target/, vendor/, .git/, .okb/',
];
var STATUS_META={
 working:{icon:'working',label:'Working',cls:'work-st-working'},
 'needs-approval':{icon:'alert',label:'Needs approval',cls:'work-st-needs-approval'},
 'ready-for-review':{icon:'diff',label:'Ready for review',cls:'work-st-ready-for-review'},
 interrupted:{icon:'pause',label:'Interrupted',cls:'work-st-interrupted'},
 done:{icon:'check',label:'Done',cls:'work-st-done'},
};
var MODES=[
 {id:'agent',label:'Agent',desc:'Reads, edits and runs commands in the isolated copy.'},
 {id:'plan',label:'Plan',desc:'Reads and proposes a plan. Changes nothing until you approve it.'},
 {id:'ask',label:'Ask',desc:'Reads and answers. Changes nothing.'},
];
var POLICIES=[
 {id:'ask',label:'Ask before commands',desc:'Ask each time, except for commands you always allow.'},
 {id:'approved',label:'Allow approved commands',desc:'Commands you approved run without asking, on this computer.'},
 {id:'automatic',label:'Automatic',desc:'Commands run in a container without asking. Needs the container worker.'},
];
var THINKING=[{id:'low',label:'Low',desc:'Faster and cheaper'},{id:'medium',label:'Medium',desc:'Balanced'},{id:'high',label:'High',desc:'Slower, more careful'},];
var SLASH_COMMANDS=[
 {cmd:'/plan',desc:'Propose before changing'},
 {cmd:'/ask',desc:'Answer without changes'},
 {cmd:'/compact',desc:'Summarise older context'},
 {cmd:'/review',desc:'Review my last change'},
 {cmd:'/manual',desc:'Open Manual context'},
 {cmd:'/reset',desc:'Reset context'},
];
var state={
 mounted:false,
 readonly:false,
 container:null,
 staleFn:()=>true,
 projects:[],
 models:[],
 providerKeys:[],
 quickSessions:[],
 sessionsByWorkspace:Object.create(null),
 consentByWorkspace:Object.create(null),
 filesByProject:Object.create(null),
 activeProjectId:null,
 activeSessionName:null,
 viewMode:'normal',
 paneTab:null,
 moreView:null,
 showArchived:false,
 filterText:'',
 renaming:null,
 composerText:'',
 drafts:new Map(),
 mode:'agent',
 policy:'ask',
 provider:'openai',
 model:'',
 thinking:'medium',
 folders:['.'],
 viewed:new Set(),
 lineComments:[],
 activeCommentSlot:null,
 applyState:null,
 publishState:null,
 denyOpenId:null,
 expandedRows:Object.create(null),
 expandedCmdFull:Object.create(null),
 stream:{
 controller:null,
 reconnectTimer:null,
 offline:false,
 loading:false,
 key:'',
 entries:[],
 tools:[],
 approvals:[],
 plan:null,
 checks:[],
 inbox:[],
 usage:null,
 generation:null,
 compactions:[],
 summary:null,
 changes:null,
 error:null,
 dirty:false,
 flushTimer:null,
 lastAnnouncedApproval:null,
 },
 projectListeners:new Set(),
 popover:null,
 acOpen:null,
 acIndex:0,
 acItems:[],
};
function icon(name,cls){return window.okbIcons?window.okbIcons.svg(name,cls):'';}
function alive(){return state.mounted&&!state.staleFn()&&state.container&&state.container.isConnected;}
function authHeaders(extra){var hdrs={'x-okb-token':window.OKB_TOKEN},brain=_id('brain');if(brain&&brain.value)hdrs['x-okb-brain']=brain.value;return Object.assign(hdrs,extra||{});}
async function rawApi(url,data){
 var opts={cache:'no-store',headers:authHeaders()};
 if(data!==undefined){opts.method='POST';opts.headers['content-type']='application/json';opts.body=JSON.stringify(data);}
 var res=await fetch(url,opts),payload=await res.json().catch((()=>{return{};}));
 if(!res.ok){
 var err=new Error(payload.error||('Request failed ('+res.status+').'));
 err.status=res.status;
 err.code=payload.code;
 err.changes=payload.changes;
 err.requested=payload.requested;
 throw err;
 }
 return payload.result;
}
function api(path,data){return rawApi('/api/coding'+path,data);}
function activeProject(){return state.projects.find((proj=>{return proj.id===state.activeProjectId;}))||null;}
function currentSessions(workspace){return state.sessionsByWorkspace[workspace]||[];}
function activeSessionSummary(){
 if(state.stream.summary&&state.stream.summary.session===state.activeSessionName&&state.stream.summary.workspace===activeProject()?.workspace)return state.stream.summary;
 var proj=activeProject();
 if(!proj||!state.activeSessionName)return null;
 return currentSessions(proj.workspace).find((sess=>{return sess.session===state.activeSessionName;}))||null;
}
function relativeTime(iso){
 if(!iso)return'';
 var diff=Date.now()-new Date(iso).getTime();
 if(!Number.isFinite(diff)||diff<0)return'now';
 var mins=Math.floor(diff/60000);
 if(mins<2)return'now';
 if(mins<60)return mins+' m';
 var hrs=Math.floor(mins/60);
 if(hrs<24)return hrs+' h';
 var days=Math.floor(hrs/24);
 if(days<7)return['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(iso).getDay()];
 return new Date(iso).toLocaleDateString(undefined,{month:'short',day:'numeric'});
}
function formatDuration(ms){if(typeof ms!=='number'||!Number.isFinite(ms))return'';if(ms<1000)return ms+' ms';return Math.round(ms/1000)+' s';}
function providerHasKey(provider){
 var mapped=provider==='google'?'gemini':provider,proj=activeProject();
 if(proj&&proj.provider===provider&&proj.credential&&proj.credential!=='missing')return true;
 return state.providerKeys.some((entry=>{return entry.provider===mapped&&(entry.saved||entry.environment);}));
}
function anyProviderKey(){if(state.models.length&&state.projects.some((proj=>{return proj.credential&&proj.credential!=='missing';})))return true;return state.providerKeys.some((entry=>{return entry.saved||entry.environment;}));}
function providerLabel(provider){var entry=state.models.find((item=>{return item.provider===provider;}));return entry?entry.label:provider;}
function modelRecord(provider,modelId){var entry=state.models.find((item=>{return item.provider===provider;}));if(!entry)return null;return entry.models.find((item=>{return item.id===modelId;}))||null;}
function syncWindowTitle(){
 var summary=activeSessionSummary(),pending=summary&&summary.status==='needs-approval';
 if(!pending){
 for(var index=0;index<state.projects.length;index++){var rows=currentSessions(state.projects[index].workspace),found=rows.find((row=>{return row.status==='needs-approval';}));if(found){document.title='Needs approval · '+found.title+' — okbrain';return;}}
 }
 if(summary){document.title=(pending?'Needs approval · ':'')+summary.title+' — okbrain';return;}
 var proj=activeProject();
 document.title=(proj?proj.title+' · Work':'Work')+' — okbrain';
}
function announce(text){var node=_id('work-live-announce');if(!node)return;node.textContent='';setTimeout((()=>{if(node.isConnected)node.textContent=text;}),20);}
function stopStream(){
 if(state.stream.reconnectTimer){clearTimeout(state.stream.reconnectTimer);state.stream.reconnectTimer=null;}
 if(state.stream.flushTimer){clearTimeout(state.stream.flushTimer);state.stream.flushTimer=null;}
 if(state.stream.controller){state.stream.controller.abort();state.stream.controller=null;}
 state.stream.key='';
}
function notifyProjectListeners(event,data){state.projectListeners.forEach((fn=>{try{fn(event,data);}catch(_){}}));}
function scheduleThreadFlush(){
 state.stream.dirty=true;
 if(state.stream.flushTimer)return;
 state.stream.flushTimer=setTimeout((()=>{
 state.stream.flushTimer=null;
 if(!alive()||!state.stream.dirty)return;
 state.stream.dirty=false;
 renderThreadArea();
 renderComposerBar();
 renderSidebar();
 if(state.paneTab&&window.okbShell&&window.okbShell.pane.isOpen('work-inspector'))renderInspectorBody();
 }),100);
}
function applyAgentEvents(events){
 if(!Array.isArray(events))return;
 var needChanges=false;
 events.forEach((ev=>{
 if(!ev||!ev.type)return;
 if(ev.type==='snapshot'){
  state.stream.entries=Array.isArray(ev.entries)?ev.entries.slice():[];
  state.stream.tools=Array.isArray(ev.tools)?ev.tools.filter((s=>{return s&&s.status!=='done';})).map((s=>{return{toolCallId:s.callId||s.toolCallId,toolName:s.name||s.toolName,args:s.args||{},output:s.output||''};})):[];
  state.stream.inbox=Array.isArray(ev.inbox)?ev.inbox.slice():[];
  state.stream.compactions=Array.isArray(ev.compactions)?ev.compactions.slice():[];
  state.stream.usage=ev.usage||null;
  state.stream.generation=ev.generation||null;
 }else if(ev.type==='entry_appended'&&ev.entry)state.stream.entries.push(ev.entry);else if(ev.type==='message_start')state.stream.generation={attempt:1,message:ev.message};else if(ev.type==='message_update'){
  if(!state.stream.generation)state.stream.generation={attempt:1,message:{role:'assistant',content:[]}};
  var msg=state.stream.generation.message||{role:'assistant',content:[]};
  if(!Array.isArray(msg.content))msg.content=[];
  (ev.changes||[]).forEach((ch=>{
  if(ch.type==='message'&&ch.message)msg=ch.message;else if(ch.type==='text_start'||ch.type==='thinking_start'||ch.type==='toolcall_start'||ch.type==='block'){msg.content[ch.contentIndex]=Object.assign({},ch.block);}else if(ch.type==='text_delta'){var cur=msg.content[ch.contentIndex]||{type:'text',text:''};cur.text=(cur.text||'')+ch.delta;msg.content[ch.contentIndex]=cur;}else if(ch.type==='thinking_delta'){var curT=msg.content[ch.contentIndex]||{type:'thinking',thinking:''};curT.thinking=(curT.thinking||'')+ch.delta;msg.content[ch.contentIndex]=curT;}
  }));
  state.stream.generation.message=msg;
 }else if(ev.type==='message_end'){
  if(ev.entry){var existingIdx=state.stream.entries.findIndex((item=>{return item.id===ev.entry.id;}));if(existingIdx>=0)state.stream.entries[existingIdx]=ev.entry;else state.stream.entries.push(ev.entry);}
  state.stream.generation=null;
 }else if(ev.type==='tool_execution_start'){
  var idx=state.stream.tools.findIndex((tool=>{return tool.toolCallId===ev.toolCallId;}));
  var slot={toolCallId:ev.toolCallId,toolName:ev.toolName,args:ev.args||{},output:'',startedAt:Date.now()};
  if(idx>=0)state.stream.tools[idx]=slot;
  else state.stream.tools.push(slot);
 }else if(ev.type==='tool_execution_update'){
  var target=state.stream.tools.find((tool=>{return tool.toolCallId===ev.toolCallId;}));
  if(target&&ev.output){
  if(typeof ev.output.set==='string')target.output=ev.output.set;
  else{var out=target.output||'';if(ev.output.trimStart)out=out.slice(ev.output.trimStart);if(ev.output.append)out+=ev.output.append;target.output=out;}
  }
 }else if(ev.type==='tool_execution_end'){
  state.stream.tools=state.stream.tools.filter((tool=>{return tool.toolCallId!==ev.toolCallId;}));
  if(ev.entry){var pos=state.stream.entries.findIndex((item=>{return item.id===ev.entry.id;}));if(pos>=0)state.stream.entries[pos]=ev.entry;else state.stream.entries.push(ev.entry);}
  if(ev.toolName==='edit'||ev.toolName==='write'||ev.toolName==='bash')needChanges=true;
 }else if(ev.type==='inbox_update')state.stream.inbox=Array.isArray(ev.items)?ev.items.slice():[];else if(ev.type==='usage_changed'&&ev.usage){state.stream.usage=ev.usage;}else if(ev.type==='compaction_start'){state.stream.compactions=state.stream.compactions.concat([{taskId:ev.taskId,reason:ev.reason}]);}else if(ev.type==='compaction_end'){state.stream.compactions=state.stream.compactions.filter((item=>{return item.taskId!==ev.taskId;}));}else if(ev.type==='task_failed'&&ev.message){state.stream.error=ev.message;}else if(ev.type==='run_start'){state.stream.error=null;}else if(ev.type==='run_end'){needChanges=true;}
 }));
 if(needChanges)void refreshChanges();
 scheduleThreadFlush();
}
function updateSessionSummary(summary){
 if(!summary)return;
 if(summary.session===state.activeSessionName&&summary.workspace===activeProject()?.workspace){
 state.stream.summary=summary;
 state.mode=summary.mode||state.mode;
 if(summary.provider)state.provider=summary.provider;
 if(summary.model)state.model=summary.model;
 if(summary.thinking)state.thinking=summary.thinking;
 if(Array.isArray(summary.checks))state.stream.checks=summary.checks;
 if(summary.error)state.stream.error=summary.error;
 }
 var list=state.sessionsByWorkspace[summary.workspace]||[],idx=list.findIndex((row=>{return row.session===summary.session;}));
 if(idx>=0)list[idx]=summary;
 else list.unshift(summary);
 state.sessionsByWorkspace[summary.workspace]=list;
 syncWindowTitle();
 var pending=(summary.approvals||[]).find((item=>{return item.decision===null;}));
 if(pending&&pending.id!==state.stream.lastAnnouncedApproval){state.stream.lastAnnouncedApproval=pending.id;announce('Needs approval: run '+pending.command);}
 scheduleThreadFlush();
}
function connectStream(attempt){
 var proj=activeProject();
 if(!proj||!alive()){stopStream();return;}
 var sess=state.activeSessionName,params=new URLSearchParams();
 params.set('project',proj.id);
 if(sess){params.set('workspace',proj.workspace);params.set('session',sess);}
 var key=params.toString();
 if(state.stream.key===key&&state.stream.controller&&!state.stream.offline)return;
 stopStream();
 state.stream.key=key;
 var controller=new AbortController();
 state.stream.controller=controller;
 if(sess)state.stream.loading=true;
 var retryCount=attempt||0;
 fetch('/api/coding/agent/events?'+key,{method:'GET',headers:authHeaders({accept:'text/event-stream'}),cache:'no-store',signal:controller.signal,}).then((async res=>{
 if(!res.ok||!res.body)throw new Error('Stream HTTP '+res.status);
 state.stream.offline=false;
 retryCount=0;
 var reader=res.body.getReader(),decoder=new TextDecoder(),buffer='',eventName='message',dataLines=[];
 function emitFrame(){
  if(!dataLines.length)return;
  var raw=dataLines.join('\n'),evName=eventName;
  eventName='message';
  dataLines=[];
  var parsed;
  try{parsed=JSON.parse(raw);}catch(_){return;}
  if(controller.signal.aborted||!alive())return;
  if(evName==='snapshot'){
  state.stream.loading=false;
  state.stream.entries=Array.isArray(parsed.entries)?parsed.entries.slice():[];
  state.stream.tools=Array.isArray(parsed.tools)?parsed.tools.filter((s=>{return s&&s.status!=='done';})).map((s=>{return{toolCallId:s.callId||s.toolCallId,toolName:s.name||s.toolName,args:s.args||{},output:s.output||''};})):[];
  state.stream.approvals=Array.isArray(parsed.approvals)?parsed.approvals.slice():[];
  state.stream.plan=parsed.plan||null;
  state.stream.checks=Array.isArray(parsed.checks)?parsed.checks.slice():((parsed.session&&parsed.session.checks)||[]);
  state.stream.inbox=Array.isArray(parsed.inbox)?parsed.inbox.slice():[];
  state.stream.usage=parsed.usage||null;
  state.stream.generation=parsed.generation||null;
  state.stream.compactions=Array.isArray(parsed.compactions)?parsed.compactions.slice():[];
  state.stream.error=(parsed.session&&parsed.session.error)||null;
  if(parsed.session)updateSessionSummary(parsed.session);
  void refreshChanges();
  scheduleThreadFlush();
  }else if(evName==='events')applyAgentEvents(parsed);else if(evName==='session')updateSessionSummary(parsed);else if(evName==='approvals'){state.stream.approvals=Array.isArray(parsed)?parsed:[];scheduleThreadFlush();}else if(evName==='plan'){state.stream.plan=parsed||null;scheduleThreadFlush();}else if(evName==='checks'){state.stream.checks=Array.isArray(parsed)?parsed:[];scheduleThreadFlush();}else if(evName==='project_import'||evName==='project_evaluation'||evName==='project_run')notifyProjectListeners(evName,parsed);
 }
 for(;;){
  var chunk=await reader.read();
  if(chunk.done)break;
  buffer+=decoder.decode(chunk.value,{stream:true});
  var lines=buffer.split(/\r?\n/);
  buffer=lines.pop()||'';
  for(var idx=0;idx<lines.length;idx++){var line=lines[idx];if(line==='')emitFrame();else if(line.startsWith('event:'))eventName=line.slice(6).trim();else if(line.startsWith('data:'))dataLines.push(line.slice(5).trimStart());}
 }
 if(!controller.signal.aborted&&alive())throw new Error('Stream closed');
 })).catch((()=>{
 if(controller.signal.aborted||!alive())return;
 state.stream.loading=false;
 state.stream.offline=true;
 state.stream.controller=null;
 scheduleThreadFlush();
 var delay=Math.min(8000,1000*Math.pow(2,retryCount));
 state.stream.reconnectTimer=setTimeout((()=>{state.stream.reconnectTimer=null;if(alive())connectStream(retryCount+1);}),delay);
 }));
}
async function refreshChanges(){
 var proj=activeProject();
 if(!proj||!state.activeSessionName){state.stream.changes=null;return;}
 try{
 var session=state.activeSessionName;
 var res=await api('/agent/changes?workspace='+encodeURIComponent(proj.workspace)+'&session='+encodeURIComponent(session));
 if(!alive()||activeProject()!==proj||state.activeSessionName!==session)return;
 if(state.stream.changes?.diff===res.diff&&!res.truncated)return;
 state.viewed.clear();
 state.stream.changes=res;
 scheduleThreadFlush();
 }catch(_){}
}
async function refreshProjectSessions(workspace){
 try{
 var res=await api('/agent/sessions?workspace='+encodeURIComponent(workspace));
 if(!alive())return;
 state.sessionsByWorkspace[workspace]=(res&&Array.isArray(res.sessions))?res.sessions:[];
 syncWindowTitle();
 renderSidebar();
 }catch(_){}
}
async function refreshProjectConsent(workspace){
 try{
 var res=await api('/agent/consent?workspace='+encodeURIComponent(workspace));
 if(!alive())return null;
 state.consentByWorkspace[workspace]=res;
 var active=activeProject();
 if(res&&res.consent&&active&&active.workspace===workspace){state.provider=res.consent.provider;state.model=res.consent.model;state.policy=res.consent.policy;state.folders=res.consent.folders||['.'];}
 return res;
 }catch(_){return null;}
}
async function ensureProjectFiles(project){
 if(!project)return[];
 if(state.filesByProject[project.id])return state.filesByProject[project.id];
 try{var res=await api('/projects/'+encodeURIComponent(project.id)+'/files-preview');state.filesByProject[project.id]=(res&&Array.isArray(res.paths))?res.paths:[];return state.filesByProject[project.id];}catch(_){return[];}
}
function closePopover(restoreFocus){
 if(!state.popover)return;
 var prev=state.popover;
 state.popover=null;
 if(prev.el&&prev.el.parentNode)prev.el.remove();
 if(prev.trigger)prev.trigger.setAttribute('aria-expanded','false');
 if(restoreFocus&&prev.trigger&&prev.trigger.isConnected)prev.trigger.focus();
}
function openPopover(trigger,renderFn,label){
 if(state.popover&&state.popover.trigger===trigger){closePopover(true);return;}
 closePopover(false);
 var box=_el('div',{className:'work-popover',_a:[['role','menu'],['aria-label',label||'Menu']]});
 renderFn(box,(()=>{closePopover(false);}));
 document.body.appendChild(box);
 var rect=trigger.getBoundingClientRect(),boxRect=box.getBoundingClientRect(),left=Math.max(8,Math.min(rect.left,window.innerWidth-boxRect.width-8));
 var above=rect.top-boxRect.height-6,below=rect.bottom+6;
 if(below+boxRect.height<=window.innerHeight-8)box.style.top=below+'px';else if(above>=8)box.style.top=above+'px';else{box.style.top=Math.max(8,window.innerHeight-boxRect.height-8)+'px';}
 box.style.left=left+'px';
 trigger.setAttribute('aria-expanded','true');
 state.popover={el:box,trigger};
 box.addEventListener('keydown',(ev=>{
 var items=Array.from(box.querySelectorAll('button:not(:disabled), a[href]'));
 if(!items.length)return;
 var idx=items.indexOf(document.activeElement);
 if(ev.key==='ArrowDown'){ev.preventDefault();items[(idx+1)%items.length].focus();}
 else if(ev.key==='ArrowUp'){ev.preventDefault();items[(idx-1+items.length)%items.length].focus();}
 else if(ev.key==='Home'){ev.preventDefault();items[0].focus();}
 else if(ev.key==='End'){ev.preventDefault();items[items.length-1].focus();}
 else if(ev.key==='Tab')closePopover(false);
 }));
 var first=box.querySelector('button:not(:disabled), a');
 if(first)first.focus();
}
// Git produces the patch and the unquoted numstat paths in the same order.
// Inside a hunk even lines like "+++ b/path" can be ordinary source.
function parseUnifiedDiff(diffText,files){
 var parts=[],current=null,oldLine=0,newLine=0;
 for(const line of diffText.split('\n')){
 if(line.startsWith('diff --git ')){
  current={...files[parts.length],rows:[]};
  parts.push(current);
  continue;
 }
 if(!current)continue;
 var hunk=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
 if(hunk){
  oldLine=Number(hunk[1]);
  newLine=Number(hunk[2]);
  current.rows.push({kind:'hunk',text:line});
 }else if(current.rows.length){
  if(line.startsWith('+'))current.rows.push({kind:'add',oldNum:'',newNum:newLine++,text:line.slice(1)});
  else if(line.startsWith('-'))current.rows.push({kind:'del',oldNum:oldLine++,newNum:'',text:line.slice(1)});
  else if(line.startsWith(' '))current.rows.push({kind:'ctx',oldNum:oldLine++,newNum:newLine++,text:line.slice(1)});
  else if(line)current.rows.push({kind:'hunk',text:line});
 }else if(line&&!line.startsWith('index ')&&!line.startsWith('--- ')&&!line.startsWith('+++ ')){
  (current.metadata||=[]).push(line);
 }
 }
 return parts;
}
function extractThreadItems(){
 var entries=state.stream.entries||[],toolResults=Object.create(null);
 entries.forEach((entry=>{var message=entry&&entry.model&&entry.model[0];if(message&&message.role==='toolResult'&&message.toolCallId)toolResults[message.toolCallId]={entry,message};}));
 var items=[];
 entries.forEach((entry=>{
 if(!entry||!entry.model||!entry.model.length)return;
 var message=entry.model[0];
 if(message.role==='user'){
  var text=typeof message.content==='string'
  ?message.content
  :(Array.isArray(message.content)?message.content.map((b=>{return b.type==='text'?b.text:'';})).join(''):'');
  if(text.trim())items.push({kind:'user',id:entry.id,text});
 }else if(message.role==='assistant'){
  var blocks=Array.isArray(message.content)?message.content:[];
  blocks.forEach(function(block,blockIdx){
  if(block.type==='thinking'&&block.thinking)items.push({kind:'thinking',id:entry.id+':t'+blockIdx,text:block.thinking});else if(block.type==='text'&&block.text&&block.text.trim())items.push({kind:'assistant',id:entry.id+':x'+blockIdx,text:block.text});else if(block.type==='toolCall'){
  var res=toolResults[block.id],resultMsg=res?res.message:null;
  var resultText=resultMsg&&Array.isArray(resultMsg.content)
  ?resultMsg.content.map((b=>{return b.type==='text'?b.text:'';})).join('\n')
  :'';
  var isError=Boolean(resultMsg&&resultMsg.isError),diagnostics=(res&&res.entry&&res.entry.data&&res.entry.data.diagnostics)||[];
  var waitingApp=!res&&(state.stream.approvals||[]).some((a=>{return a.callId===block.id&&a.decision===null;}));
  items.push({
  kind:'tool',
  id:block.id||(entry.id+':c'+blockIdx),
  name:block.name,
  args:block.arguments||{},
  resultText,
  isError,
  hasResult:Boolean(res),
  waitingApproval:waitingApp,
  diagnostics,
  running:!res&&!waitingApp&&state.stream.tools.some((t=>{return t.toolCallId===block.id;})),
  });
  }
  });
 }
 }));
 if(state.stream.generation&&state.stream.generation.message){
 var partial=state.stream.generation.message,pBlocks=Array.isArray(partial.content)?partial.content:[];
 pBlocks.forEach(((block,idx)=>{if(block.type==='text'&&block.text)items.push({kind:'assistant',id:'live-'+idx,text:block.text,streaming:true});}));
 }
 (state.stream.tools||[]).forEach((slot=>{
 var callId=slot&&(slot.toolCallId||slot.callId),toolName=slot&&(slot.toolName||slot.name);
 if(!callId||!toolName)return;
 var existing=items.find((item=>{return item.kind==='tool'&&item.id===callId;}));
 if(!existing){
  items.push({
  kind:'tool',
  id:callId,
  name:toolName,
  args:slot.args||{},
  resultText:slot.output||'',
  isError:false,
  hasResult:false,
  waitingApproval:false,
  diagnostics:[],
  running:true,
  });
 }else if(slot.output)existing.resultText=slot.output;
 }));
 return items;
}
function toolCategory(name){
 if(name==='read'||name==='read_ranges'||name==='map_search'||name==='map_checks'||name==='map_facts'||name==='last_commit')return'explore';
 if(name==='edit'||name==='write')return'edit';
 if(name==='bash')return'cmd';
 return'other';
}
function isRefusedTool(item){if(!item.isError)return false;return /okbrain refused|okbrain never lets the agent publish|outside the permitted|not available to the agent/i.test(item.resultText);}
function exitCodeOf(item){
 if(!item.isError)return 0;
 for(var i=0;i<(item.diagnostics||[]).length;i++){var m=/Command exited with code (\d+)/.exec(item.diagnostics[i].message||'');if(m)return Number(m[1]);}
 var match=/exit(?:ed with)? code (\d+)/i.exec(item.resultText||'');
 return match?Number(match[1]):1;
}
function singleToolLabel(item){
 var args=item.args||{};
 if(isRefusedTool(item)){
 var firstLine=(item.resultText||'').split('\n').map((l=>l.trim())).find(Boolean)||'Refused';
 if(item.name==='bash')return'Refused '+(args.command||'command')+' · '+firstLine.replace(/^okbrain never lets the agent publish[^:]*:?\s*/i,'the agent never pushes');
 return'Refused to '+item.name+' '+(args.path||'')+' · '+firstLine.replace(/^okbrain refused[^:]*:\s*/i,'');
 }
 if(item.name==='read_ranges')return'Read '+(args.ranges||[]).length+' source ranges';
 if(item.name==='read')return'Read '+(args.path||'file')+(args.offset?' L'+args.offset:'');
 if(item.name==='write')return'Created '+(args.path||'file');
 if(item.name==='edit')return'Edited '+(args.path||'file');
 if(item.name==='bash'){
 if(item.waitingApproval)return'Waiting for approval · '+(args.command||'command');
 if(item.running||!item.hasResult)return'Running '+(args.command||'command');
 return'Ran '+(args.command||'command')+' · exit '+exitCodeOf(item);
 }
 if(item.name==='map_search')return'Searched the code map for "'+(args.query||'')+'"';
 if(item.name==='map_checks')return'Looked up recorded checks';
 if(item.name==='map_facts')return'Checked code map facts';
 if(item.name==='last_commit')return'Read the last commit';
 if(item.name==='submit_plan')return'Proposed a plan';
 return item.name;
}
function groupNormalItems(items){
 if(state.viewMode==='detailed')return items.map((it=>{return it.kind==='tool'?{kind:'tool-group',id:it.id,cat:toolCategory(it.name),items:[it]}:it;}));
 var grouped=[];
 for(var i=0;i<items.length;i++){
 var item=items[i];
 if(item.kind==='thinking')continue;
 if(item.kind!=='tool'||isRefusedTool(item)||item.name==='submit_plan'){grouped.push(item.kind==='tool'?{kind:'tool-group',id:item.id,cat:toolCategory(item.name),items:[item]}:item);continue;}
 var cat=toolCategory(item.name),prev=grouped[grouped.length-1];
 if(prev&&prev.kind==='tool-group'&&prev.cat===cat&&!prev.items.some(isRefusedTool)&&!item.running&&!prev.items.some((x=>x.running)))prev.items.push(item);else{grouped.push({kind:'tool-group',id:item.id,cat,items:[item]});}
 }
 return grouped;
}
function groupLabel(group){
 if(group.items.length===1)return singleToolLabel(group.items[0]);
 if(group.cat==='explore'){var uniquePaths=new Set(group.items.map((it=>{return(it.args&&it.args.path)||it.id;})));return'Explored '+uniquePaths.size+(uniquePaths.size===1?' file':' files');}
 if(group.cat==='cmd'){var failed=group.items.filter((it=>it.isError)).length;return'Ran '+group.items.length+' commands'+(failed?' · '+failed+' failed':'');}
 if(group.cat==='edit'){var edited=new Set(group.items.map((it=>{return(it.args&&it.args.path)||it.id;})));return'Edited '+edited.size+(edited.size===1?' file':' files');}
 return group.items.length+' steps';
}
function buildToolDetailNode(item){
 var box=_el('div',{className:'work-activity-detail'});
 if(item.name==='bash'){
 var approval=(state.stream.approvals||[]).find((a=>{return a.callId===item.id;})),meta=_el('div',{className:'muted'});
 var how=approval
  ?(approval.decision==='allow-once'?'allowed once by you':approval.decision==='allow-always'?'always allowed by you':approval.decision||'waiting')
  :'approved command';
 meta.textContent='Folder  Isolated copy · '+how;
 box.appendChild(meta);
 }
 var raw=item.resultText||'';
 if(item.name==='edit'&&item.args&&Array.isArray(item.args.edits)){
 var lines=[];
 item.args.edits.forEach((ed=>{if(ed.oldText)String(ed.oldText).split('\n').forEach((l=>{lines.push('- '+l);}));if(ed.newText)String(ed.newText).split('\n').forEach((l=>{lines.push('+ '+l);}));}));
 box.appendChild(_el('pre',{textContent:lines.join('\n')||raw||'(edited)'}));
 return box;
 }
 var allLines=raw.split('\n'),showFull=Boolean(state.expandedCmdFull[item.id]),limit=item.name==='bash'?200:12;
 if(!showFull&&allLines.length>limit){
 var omitted=allLines.length-limit,shown=item.name==='bash'?allLines.slice(-limit):allLines.slice(0,limit);
 var moreBtn=_el('button',{type:'button',className:'work-btn sm',textContent:item.name==='bash'
  ?('Show '+omitted.toLocaleString()+' earlier lines')
  :('Show '+omitted.toLocaleString()+' more lines'),onclick:()=>{state.expandedCmdFull[item.id]=true;renderThreadArea();}});
 var prePart=_el('pre',{textContent:shown.join('\n')});
 if(item.name==='bash')box.append(moreBtn,prePart);
 else box.append(prePart,moreBtn);
 }else{box.appendChild(_el('pre',{textContent:raw||(item.running?'Running…':'(no output)')}));}
 return box;
}
function renderSidebar(){
 var listHost=_id('work-sidebar-list'),filterInput=_id('work-session-filter');
 if(!listHost)return;
 if(filterInput){
 filterInput.value=state.filterText;
 filterInput.parentElement.hidden=!state.projects.length&&!state.quickSessions.length;
 }
 var newBtn=_id('work-new-session-btn');
 if(newBtn){
 newBtn.querySelector('span:last-child').textContent=state.projects.length?'New session':'New project';
 newBtn.hidden=!state.projects.length&&state.readonly;
 newBtn.classList.remove('active');
 newBtn.removeAttribute('aria-current');
 }
 listHost.replaceChildren();
 var query=state.filterText.trim().toLowerCase(),hasArchived=false;
 if(state.projects.length){
 var heading=_el('div',{className:'work-proj-head work-section-label',textContent:'Projects'});
 if(!state.readonly)heading.appendChild(_el('button',{type:'button',className:'shell-icon-btn',innerHTML:icon('plus'),title:'New project',onclick:()=>openNewProjectDialog('local'),_a:[['aria-label','New project']]}));
 listHost.appendChild(heading);
 }
 state.projects.forEach((proj=>{
 var group=_el('section',{className:'work-proj-group',_a:[['aria-label',proj.title]]}),head=_el('div',{className:'work-proj-head'});
 var titleBtn=_el('button',{type:'button',className:'work-proj-title',title:proj.title,innerHTML:icon('folder')+'<span>'+esc(proj.title)+'</span>'});
 if(proj.id===state.activeProjectId&&!state.activeSessionName)titleBtn.setAttribute('aria-current','true');
 titleBtn.addEventListener('click',(()=>{selectProject(proj.id,null);}));
 var menuBtn=_el('button',{type:'button',className:'shell-icon-btn',innerHTML:icon('more'),onclick:ev=>{ev.stopPropagation();openProjectMenu(menuBtn,proj);},_a:[['aria-label','Project actions for '+proj.title],['aria-haspopup','menu'],['aria-expanded','false']]});
 head.append(titleBtn,menuBtn);
 group.appendChild(head);
 var sessions=currentSessions(proj.workspace);
 var visible=sessions.filter((sess=>{
  if(sess.archived){hasArchived=true;if(!state.showArchived)return false;}
  if(!query)return true;
  var hay=[sess.title,sess.session,sess.branch,sess.request||'',proj.title].join(' ').toLowerCase();
  return hay.indexOf(query)!==-1;
 }));
 if(!visible.length){var empty=_el('div',{className:'work-proj-empty',textContent:query?'No matching sessions':'No sessions yet'});group.appendChild(empty);}else{
  visible.forEach((sess=>{
  var row=_el('div',{className:'work-sess-row'}),isCurrent=proj.id===state.activeProjectId&&sess.session===state.activeSessionName;
  if(isCurrent)row.setAttribute('aria-current','page');
  var isRenaming=state.renaming&&state.renaming.workspace===proj.workspace&&state.renaming.session===sess.session;
  if(isRenaming){
  var input=_el('input',{type:'text',className:'work-sess-rename-input',value:sess.title,maxLength:80,_a:[['aria-label','Rename session']]});
  var commitRename=async()=>{
  var next=input.value.trim();
  state.renaming=null;
  if(next&&next!==sess.title){try{var updated=await api('/agent/rename',{workspace:proj.workspace,session:sess.session,title:next});updateSessionSummary(updated);}catch(_){}}
  renderSidebar();
  renderHeader();
  };
  input.addEventListener('keydown',(ev=>{if(ev.key==='Enter'){ev.preventDefault();void commitRename();}else if(ev.key==='Escape'){ev.preventDefault();state.renaming=null;renderSidebar();}}));
  input.addEventListener('blur',(()=>{void commitRename();}));
  row.appendChild(input);
  setTimeout((()=>{if(input.isConnected){input.focus();input.select();}}),0);
  }else{
  var top=_el('div',{className:'work-sess-row-top'});
  top.appendChild(_el('button',{type:'button',className:'work-sess-name',title:sess.title,textContent:sess.title}));
  row.appendChild(top);
  row.addEventListener('click',()=>selectProject(proj.id,sess.session));
  }
  var meta=_el('div',{className:'work-sess-meta'}),st=STATUS_META[sess.status]||STATUS_META.done;
  var stSpan=_el('span',{className:'work-sess-status '+st.cls,innerHTML:icon(st.icon)+'<span>'+esc(st.label)+'</span>'});
  var timeSpan=_el('span',{className:'work-sess-time',textContent:relativeTime(sess.created)});
  meta.append(stSpan,timeSpan);
  if(!state.readonly){
  meta.appendChild(_el('button',{type:'button',className:'work-sess-archive',textContent:sess.archived?'Restore':'Archive',onclick:ev=>{ev.stopPropagation();void toggleArchive(proj.workspace,sess.session,!sess.archived);}}));
  }
  row.appendChild(meta);
  group.appendChild(row);
  }));
 }
 listHost.appendChild(group);
 }));
 var quickRows=(state.quickSessions||[]).filter((qs=>{if(!query)return true;return String(qs.session||'').toLowerCase().indexOf(query)!==-1;}));
 var qGroup=_el('section',{className:'work-proj-group',_a:[['aria-label','Quick sessions']]}),qHead=_el('div',{className:'work-proj-head'});
 qHead.appendChild(_el('button',{type:'button',className:'work-proj-title',innerHTML:icon('terminal')+'<span>Quick sessions</span>',onclick:()=>{location.hash='#coding/standalone';}}));
 qGroup.appendChild(qHead);
 quickRows.slice(0,5).forEach((qs=>{
 qGroup.appendChild(_el('a',{className:'work-sess-row',href:'#coding/standalone',innerHTML:'<span class="work-sess-name">'+esc(qs.session)+'</span>'+
  '<div class="work-sess-meta"><span class="work-sess-status work-st-done">'+icon('check')+'<span>Done</span></span>'+
  '<span>'+esc(relativeTime(qs.updatedAt))+'</span></div>'}));
 }));
 listHost.appendChild(qGroup);
 if(hasArchived){
 var toggle=_el('button',{type:'button',className:'work-sidebar-toggle',textContent:state.showArchived?'Hide archived':'Show archived',onclick:()=>{state.showArchived=!state.showArchived;renderSidebar();}});
 listHost.appendChild(toggle);
 }
 if(state.stream.offline){
 var off=_el('div',{className:'work-banner warn',innerHTML:'<span>Offline</span>'});
 off.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Retry now',onclick:()=>{connectStream(0);}}));
 listHost.appendChild(off);
 }
}
function openProjectMenu(trigger,proj){
 openPopover(trigger,((box,close)=>{
 var items=[
  {label:'New session',run:()=>{selectProject(proj.id,null);}},
  {label:'Project settings',run:()=>{selectProject(proj.id,proj.id===state.activeProjectId?state.activeSessionName:null);openMoreItem('project-settings');}},
  {label:'Code map',run:()=>{selectProject(proj.id,proj.id===state.activeProjectId?state.activeSessionName:null);openMoreItem('code-map');}},
  {label:'GitHub',run:()=>{selectProject(proj.id,proj.id===state.activeProjectId?state.activeSessionName:null);openMoreItem('github');}},
  {label:'Team access',run:()=>{selectProject(proj.id,proj.id===state.activeProjectId?state.activeSessionName:null);openMoreItem('team-access');}},
 ];
 if(!state.readonly)items.push({label:'New project…',run:()=>{openNewProjectDialog('github');}});
 items.forEach((item=>{box.appendChild(_el('button',{type:'button',className:'work-popover-item',textContent:item.label,onclick:()=>{close();item.run();},_a:[['role','menuitem']]}));}));
 }),'Project menu');
}
function hasHigherPriorityPrimary(){
 var summary=activeSessionSummary(),hasPendingApproval=Boolean(summary&&(summary.approvals||[]).some((a=>{return a.decision===null;})));
 var hasPendingPlan=Boolean(summary&&state.stream.plan&&state.stream.plan.plan&&!state.stream.plan.approved&&summary.mode==='plan');
 var hasPendingComments=state.paneTab==='changes'&&state.lineComments.length>0&&window.okbShell&&window.okbShell.pane.isOpen('work-inspector');
 var hasApplyOrPublishPrimary=state.paneTab==='changes'&&window.okbShell&&window.okbShell.pane.isOpen('work-inspector')&&(Boolean(state.applyState)||Boolean(state.publishState));
 return hasPendingApproval||hasPendingPlan||hasPendingComments||hasApplyOrPublishPrimary;
}
function renderMain(){
 if(!alive())return;
 var root=state.container;
 root.innerHTML='';
 var wrap=_el('div',{className:'work-root'}),live=_el('div',{id:'work-live-announce',className:'work-sr',_a:[['aria-live','assertive']]});
 wrap.appendChild(live);
 if(!state.projects.length){renderNoProject(wrap);root.appendChild(wrap);return;}
 var proj=activeProject();
 if(!proj){state.activeProjectId=state.projects[0].id;proj=state.projects[0];}
 if(!state.activeSessionName){root.appendChild(wrap);renderNewSessionScreen(wrap,proj);return;}
 var headerHost=_el('div',{id:'work-thread-header'}),scrollHost=_el('div',{id:'work-thread-scroll',className:'work-thread-scroll'});
 var composerHost=_el('div',{id:'work-composer-shell',className:'work-composer-shell'});
 wrap.append(headerHost,scrollHost,composerHost);
 root.appendChild(wrap);
 renderHeader();
 renderThreadArea();
 renderComposerBar();
}
function renderNoProject(wrap){
 var box=_el('div',{className:'work-empty-wrap'});
 box.innerHTML='<div class="work-intro"><div><h1>Start with a project</h1>'+
 '<p>Give the agent a task in an isolated copy. Review the diff before you apply changes or open a pull request.</p></div>'+
 window.okbIcons.plates()+'</div>';
 function choice(tab,symbol,title,description,label){
 var row=_el('section',{className:'work-choice',innerHTML:icon(symbol)+'<div><h2>'+title+'</h2><p>'+description+'</p></div>'});
 row.appendChild(_el('button',{type:'button',className:tab==='local'?'work-btn primary':'work-btn',textContent:label,disabled:state.readonly,onclick:()=>openNewProjectDialog(tab)}));
 box.appendChild(row);
 }
 choice('local','folder','Local folder','Use a Git repository on this computer.','Choose a folder');
 choice('github','branch','From GitHub','Pick a repository or paste a public URL.','Choose a repository');
 box.appendChild(_el('p',{className:'work-choice-foot',innerHTML:state.readonly
 ?'This server is read-only. <a href="#settings">Open settings</a>'
 :'Already started in the CLI? <a href="#coding/standalone">Open quick sessions</a>'}));
 wrap.appendChild(box);
}
function renderNewSessionScreen(wrap,proj){
 var center=_el('div',{className:'work-centered'}),title=_el('h1',{className:'work-centered-title',textContent:proj.title});
 var head=_el('div',{className:'work-title-row'}),composerHost=_el('div',{id:'work-composer-shell'});
 head.appendChild(title);
 head.appendChild(_el('button',{type:'button',className:'work-text-action',innerHTML:icon('library')+'Manual context',onclick:()=>openMoreItem('manual-context')}));
 center.append(head,composerHost);
 if(!state.readonly&&anyProviderKey()){
 var suggs=_el('div',{className:'work-suggestions',_a:[['role','group'],['aria-label','Task templates']]});
 suggs.appendChild(_el('div',{className:'work-section-label',textContent:'Start from a template'}));
 [
  {label:'Explain this codebase',mode:'ask',icon:'ask',prompt:'Explain how this codebase is organised and where the main entry points live.'},
  {label:'Plan a change',mode:'plan',icon:'library',prompt:'Propose a plan and list the files and tests involved in this change: '},
  {label:'Fix a failing test',mode:'agent',icon:'terminal',prompt:'Find any failing test in this project, diagnose the root cause, fix it, and verify.'},
  {label:'Review my last change',mode:'ask',icon:'diff',prompt:'Review my last change using the last commit and point out any bugs, missing tests, or edge cases.'},
 ].forEach((task=>{
  var label=MODES.find(m=>m.id===task.mode).label;
  suggs.appendChild(_el('button',{type:'button',className:'work-template',innerHTML:icon(task.icon)+'<span>'+task.label+'</span><small>'+label+'</small>'+icon('arrow-right'),onclick:()=>draftTask(task.mode,task.prompt)}));
 }));
 center.appendChild(suggs);
 }
 wrap.appendChild(center);
 renderComposerBar();
}
function draftTask(mode,prompt){
 closeAutocomplete();
 state.mode=mode;
 const draft=state.composerText;
 state.composerText=draft.trim()?prompt.trimEnd()+'\n'+draft:prompt;
 renderComposerBar();
 var ta=_id('work-composer-input');
 if(ta){ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length);}
}
function renderHeader(){
 var host=_id('work-thread-header'),summary=activeSessionSummary();
 if(!host||!summary)return;
 var ch=state.stream.changes,paneOpen=Boolean(state.paneTab&&window.okbShell&&window.okbShell.pane.isOpen('work-inspector'));
 var hk=[summary.title,summary.status,summary.branch,ch&&ch.files?ch.files.length:0,ch?ch.insertions:0,ch?ch.deletions:0,state.viewMode,paneOpen].join('|');
 if(host.dataset.hk===hk&&host.firstChild)return;
 host.dataset.hk=hk;
 host.innerHTML='';
 var header=_el('header',{className:'work-header'}),main=_el('div',{className:'work-header-main'}),row1=_el('div',{className:'work-header-title-row'});
 var h1=_el('h1',{className:'work-header-title',title:summary.title,textContent:summary.title}),st=STATUS_META[summary.status]||STATUS_META.done;
 var pill=_el('span',{className:'work-status-pill '+st.cls,innerHTML:icon(st.icon)+'<span>'+esc(st.label)+'</span>'});
 row1.appendChild(h1);
 var row2=_el('div',{className:'work-header-sub'});
 row2.append(pill,_el('span',{className:'work-branch-name',title:'Isolated copy · '+summary.branch,innerHTML:icon('branch')+'<span>'+esc(summary.branch)+'</span>'}));
 if(ch&&ch.files&&ch.files.length){
 row2.appendChild(_el('button',{type:'button',className:'work-chip',innerHTML:'<span class="work-diff-add">+'+ch.insertions+'</span><span class="work-diff-del">−'+ch.deletions+'</span>',onclick:()=>{openInspector('changes');},_a:[['aria-label','Open Changes: +'+ch.insertions+' -'+ch.deletions]]}));
 }
 main.append(row1,row2);
 var actions=_el('div',{className:'work-header-actions'}),seg=_el('div',{className:'work-seg',_a:[['role','group'],['aria-label','Activity detail']]});
 ['normal','detailed'].forEach((mode=>{
 seg.appendChild(_el('button',{type:'button',textContent:mode==='normal'?'Normal':'Detailed',onclick:()=>{state.viewMode=mode;renderHeader();renderThreadArea();},_a:[['aria-pressed',String(state.viewMode===mode)]]}));
 }));
 var paneBtn=_el('button',{type:'button',className:'work-btn sm',innerHTML:icon('panel-right')+'Review',onclick:()=>{toggleInspector(state.paneTab||'changes');},_a:[['aria-expanded',String(paneOpen)]]});
 var moreBtn=_el('button',{type:'button',className:'shell-icon-btn',innerHTML:icon('more'),onclick:ev=>{ev.stopPropagation();openSessionMenu(moreBtn,summary);},_a:[['aria-label','Session actions'],['aria-haspopup','menu'],['aria-expanded','false']]});
 actions.append(seg,paneBtn,moreBtn);
 header.append(main,actions);
 host.appendChild(header);
}
function openSessionMenu(trigger,summary){
 var proj=activeProject();
 if(!proj)return;
 openPopover(trigger,((box,close)=>{
 var sec=_el('div',{className:'work-popover-sec',textContent:'This session'});
 box.appendChild(sec);
 var rows=[
  {label:'Rename',disabled:state.readonly,run:()=>{state.renaming={workspace:proj.workspace,session:summary.session};renderSidebar();}},
  {label:summary.archived?'Restore':'Archive',disabled:state.readonly,run:()=>{void toggleArchive(proj.workspace,summary.session,!summary.archived);}},
  {label:'Alternative reviews',run:()=>{openMoreItem('alternative-reviews');}},
  {label:'Compact context',disabled:state.readonly,run:()=>{void runCompact();}},
  {label:'Reset context',disabled:state.readonly,run:()=>{void runReset();}},
  {label:'Details',run:()=>{openInspector('context');}},
  {label:'Delete…',disabled:state.readonly,run:()=>{openDeleteDialog(proj.workspace,summary);}},
 ];
 rows.forEach((row=>{box.appendChild(_el('button',{type:'button',className:'work-popover-item',disabled:Boolean(row.disabled),textContent:row.label,onclick:()=>{close();row.run();},_a:[['role','menuitem']]}));}));
 }),'Session menu');
}
function threadItemKey(item){
 if(item.kind==='tool-group'){
 var exp=Boolean(state.expandedRows[item.id]);
 return'tg:'+item.id+':'+item.items.length+':'+groupLabel(item)+':'+(exp?'1:'+item.items.map((t=>t.id+':'+(t.resultText||'').length+':'+Boolean(state.expandedCmdFull[t.id]))).join(','):'0');
 }
 var txt=item.text||'';
 return item.kind+':'+item.id+':'+txt.length+':'+txt.slice(-16)+':'+(item.streaming?'1':'0');
}
function renderAgentBody(text){
 // Parse in an inert template. A transcript must never fetch embedded media.
 var body=_el('div',{className:'work-msg-body'}),template=document.createElement('template');
 try{
 template.innerHTML=window.okbMarkdown(text);
 template.content.querySelectorAll('img').forEach(img=>img.replaceWith(img.alt));
 template.content.querySelectorAll('a').forEach(a=>{a.target='_blank';a.rel='noopener noreferrer';});
 body.appendChild(template.content);
 }catch(_){body.textContent=text;}
 return body;
}
function buildThreadItemNode(item){
 if(item.kind==='user'){var uDiv=_el('article',{className:'work-msg work-user',innerHTML:'<div class="work-msg-role">You</div><div class="work-msg-body"></div>'});uDiv.querySelector('.work-msg-body').textContent=item.text;return uDiv;}
 if(item.kind==='assistant'){
 var aDiv=_el('article',{className:'work-msg'});
 aDiv.append(_el('div',{className:'work-msg-role',textContent:'Agent'}),renderAgentBody(item.text));
 return aDiv;
 }
 if(item.kind==='thinking')return _el('div',{className:'work-thought-row',textContent:'Thought · '+Math.max(1,Math.round(item.text.length/400))+' s'});
 var single=item.items.length===1?item.items[0]:null;
 if(single&&isRefusedTool(single))return _el('div',{className:'work-refused-row',innerHTML:icon('alert')+'<span>'+esc(singleToolLabel(single))+'</span>'});
 var rowWrap=_el('div',{className:'work-activity-row'}),expanded=Boolean(state.expandedRows[item.id]);
 var toggle=_el('button',{type:'button',className:'work-activity-toggle',innerHTML:icon(expanded?'chevron-down':'chevron-right')+
 '<span class="work-activity-label">'+esc(groupLabel(item))+'</span>',onclick:()=>{state.expandedRows[item.id]=!state.expandedRows[item.id];renderThreadArea();},_a:[['aria-expanded',String(expanded)]]});
 rowWrap.appendChild(toggle);
 if(expanded){
 item.items.forEach((toolItem=>{
 if(item.items.length>1){rowWrap.appendChild(_el('div',{className:'work-activity-toggle',innerHTML:'<span class="work-activity-label">'+esc(singleToolLabel(toolItem))+'</span>'}));}
 rowWrap.appendChild(buildToolDetailNode(toolItem));
 }));
 }
 return rowWrap;
}
function renderThreadArea(){
 var scrollHost=_id('work-thread-scroll');
 if(!scrollHost)return;
 var atBottom=(scrollHost.scrollHeight-scrollHost.scrollTop-scrollHost.clientHeight)<80;
 if(state.stream.loading&&!state.stream.entries.length){var loadInner=_el('div',{className:'work-thread-inner'});loadInner.appendChild(_el('p',{className:'muted',textContent:'Loading the session…'}));scrollHost.replaceChildren(loadInner);return;}
 var inner=scrollHost.firstElementChild;
 if(!inner||!inner.classList.contains('work-thread-inner')||!inner.querySelector('.work-thread-items')){
 inner=_el('div',{className:'work-thread-inner'});
 inner.append(_el('div',{className:'work-thread-items'}),_el('div',{className:'work-thread-tail'}));
 scrollHost.replaceChildren(inner);
 }
 var itemsBox=inner.firstElementChild,tailBox=itemsBox.nextElementSibling,grouped=groupNormalItems(extractThreadItems());
 for(var idx=0;idx<grouped.length;idx++){
 var item=grouped[idx],k=threadItemKey(item),cur=itemsBox.children[idx];
 if(cur&&cur.dataset.k===k)continue;
 var nextNode=buildThreadItemNode(item);
 nextNode.dataset.k=k;
 if(cur)itemsBox.replaceChild(nextNode,cur);else itemsBox.appendChild(nextNode);
 }
 while(itemsBox.children.length>grouped.length)itemsBox.lastElementChild.remove();
 var summary=activeSessionSummary(),pendingApprovals=(state.stream.approvals||[]).filter((a=>{return a.decision===null;}));
 var planObj=state.stream.plan,ch=state.stream.changes;
 var tk=[
 planObj&&planObj.plan?(planObj.approved?'ap:':'pp:')+planObj.plan.length:'',
 pendingApprovals.length?pendingApprovals[0].id:'',
 state.denyOpenId||'',
 summary?summary.status+':'+summary.mode:'',
 state.stream.error||'',
 ch&&ch.files?ch.files.length+':'+ch.insertions+':'+ch.deletions:'',
 state.readonly?'1':'0',
 ].join('|');
 if(tailBox.dataset.tk!==tk){
 tailBox.dataset.tk=tk;
 var tailFrag=document.createDocumentFragment();
 if(planObj&&planObj.plan&&planObj.approved){
  var checklist=_el('section',{className:'work-plan-list',innerHTML:'<h3>Plan</h3>'});
  checklist.appendChild(renderAgentBody(planObj.plan));
  tailFrag.appendChild(checklist);
 }
 if(pendingApprovals.length&&!state.readonly)tailFrag.appendChild(buildApprovalCard(pendingApprovals[0]));else if(summary&&planObj&&planObj.plan&&!planObj.approved&&summary.mode==='plan'&&!state.readonly)tailFrag.appendChild(buildPlanCard(planObj));else if(summary&&summary.status==='interrupted')tailFrag.appendChild(buildInterruptedCard(summary));else if(state.stream.error){tailFrag.appendChild(buildErrorCard(state.stream.error));}else if(summary&&summary.status==='ready-for-review'&&ch&&ch.files&&ch.files.length){
  var fin=_el('div',{className:'work-actions-row'});
  var chip=_el('button',{type:'button',className:'work-chip work-review-link',innerHTML:'Review changes <span class="work-diff-add">+'+ch.insertions+'</span>'+
  '<span class="work-diff-del">−'+ch.deletions+'</span>'+
  '<span>· '+ch.files.length+(ch.files.length===1?' file':' files')+'</span>',onclick:()=>{openInspector('changes');}});
  fin.appendChild(chip);
  tailFrag.appendChild(fin);
 }
 tailBox.replaceChildren(tailFrag);
 }
 if(pendingApprovals.length&&state.denyOpenId!==pendingApprovals[0].id){var card=scrollHost.querySelector('[data-approval-card]');if(card&&document.activeElement!==card&&!card.contains(document.activeElement))card.focus();}
 if(atBottom)scrollHost.scrollTop=scrollHost.scrollHeight;
 renderHeader();
}
function buildApprovalCard(approval){
 var card=_el('section',{className:'work-inline-card warn',tabIndex:-1});
 card.dataset.approvalCard=approval.id;
 card.setAttribute('aria-label','Command approval required');
 if(state.denyOpenId===approval.id){
 card.innerHTML='<div class="work-inline-head work-st-needs-approval">'+icon('alert')+
  '<span>Deny '+esc(approval.command)+'?</span></div>'+
  '<label class="work-field"><span>Tell the agent why (optional)</span><textarea rows="2" placeholder="Use the existing helper instead"></textarea></label>';
 var ta=card.querySelector('textarea'),row=_el('div',{className:'work-actions-row'});
 var denySubmit=_el('button',{type:'button',className:'work-btn primary',textContent:'Deny and send note'});
 var submitDeny=async()=>{denySubmit.disabled=true;state.denyOpenId=null;await sendApprovalDecision(approval.id,'deny',ta.value.trim());};
 denySubmit.addEventListener('click',(()=>{void submitDeny();}));
 ta.addEventListener('keydown',(ev=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();void submitDeny();}}));
 var backBtn=_el('button',{type:'button',className:'work-btn',textContent:'Back',onclick:()=>{state.denyOpenId=null;renderThreadArea();}});
 row.append(denySubmit,backBtn);
 card.appendChild(row);
 setTimeout((()=>{if(ta.isConnected)ta.focus();}),0);
 return card;
 }
 var head=_el('div',{className:'work-inline-head work-st-needs-approval',innerHTML:icon('alert')+'<span>Needs approval · Run this command?</span>'});
 var cmd=_el('div',{className:'work-cmd-box',textContent:'$ '+approval.command});
 var kv=_el('dl',{className:'work-kv',innerHTML:'<dt>Folder</dt><dd>Isolated copy · '+esc(approval.folder)+'</dd>'+(approval.reason?'<dt>Reason</dt><dd>"'+esc(approval.reason)+'"</dd>':'')});
 var actions=_el('div',{className:'work-actions-row'});
 var onceBtn=_el('button',{type:'button',className:'work-btn primary',textContent:'Allow once',onclick:()=>{onceBtn.disabled=true;void sendApprovalDecision(approval.id,'allow-once');}});
 var alwaysBtn=_el('button',{type:'button',className:'work-btn',textContent:'Always allow for this project',onclick:()=>{alwaysBtn.disabled=true;void sendApprovalDecision(approval.id,'allow-always');}});
 var denyBtn=_el('button',{type:'button',className:'work-btn',textContent:'Deny',onclick:()=>{state.denyOpenId=approval.id;renderThreadArea();}});
 actions.append(onceBtn,alwaysBtn,denyBtn);
 card.append(head,cmd,kv,actions);
 return card;
}
function buildPlanCard(plan){
 var card=_el('section',{className:'work-inline-card',innerHTML:'<div class="work-inline-head">Proposed plan</div>'});
 var body=renderAgentBody(plan.plan);
 var actions=_el('div',{className:'work-actions-row'});
 var approveBtn=_el('button',{type:'button',className:'work-btn primary',textContent:'Approve plan and run',onclick:async()=>{
 var proj=activeProject();
 if(!proj||!state.activeSessionName)return;
 approveBtn.disabled=true;
 try{var res=await api('/agent/plan',{workspace:proj.workspace,session:state.activeSessionName});updateSessionSummary(res);}catch(err){state.stream.error=err.message;scheduleThreadFlush();}
 }});
 var hint=_el('span',{className:'muted',textContent:'Or reply below to change the plan'});
 actions.append(approveBtn,hint);
 card.append(body,actions);
 return card;
}
function buildInterruptedCard(summary){
 var card=_el('section',{className:'work-inline-card danger',innerHTML:'<div class="work-inline-head work-st-interrupted">'+icon('pause')+
 '<span>The last task was interrupted.</span></div>'+
 '<p class="muted">'+esc(summary.error||'It was not run again.')+'</p>'});
 if(!state.readonly){
 var actions=_el('div',{className:'work-actions-row'});
 var contBtn=_el('button',{type:'button',className:'work-btn',textContent:'Continue',onclick:async()=>{
  var proj=activeProject();
  if(!proj||!state.activeSessionName)return;
  contBtn.disabled=true;
  try{var res=await api('/agent/resume',{workspace:proj.workspace,session:state.activeSessionName});updateSessionSummary(res);}catch(err){state.stream.error=err.message;scheduleThreadFlush();}
 }});
 actions.appendChild(contBtn);
 card.appendChild(actions);
 }
 return card;
}
function buildErrorCard(errorText){
 var card=_el('section',{className:'work-inline-card danger',innerHTML:'<div class="work-inline-head work-st-interrupted">'+icon('alert')+'<span>'+esc(errorText)+'</span></div><p class="muted">Nothing was lost.</p>'});
 if(!state.readonly){
 var actions=_el('div',{className:'work-actions-row'});
 var retryBtn=_el('button',{type:'button',className:'work-btn',textContent:'Retry',onclick:async()=>{
  var proj=activeProject();
  if(!proj||!state.activeSessionName)return;
  retryBtn.disabled=true;
  state.stream.error=null;
  try{var res=await api('/agent/resume',{workspace:proj.workspace,session:state.activeSessionName});updateSessionSummary(res);}catch(err){state.stream.error=err.message;scheduleThreadFlush();}
 }});
 actions.appendChild(retryBtn);
 card.appendChild(actions);
 }
 return card;
}
async function sendApprovalDecision(approvalId,decision,note){
 var proj=activeProject();
 if(!proj||!state.activeSessionName)return;
 try{var res=await api('/agent/approve',{workspace:proj.workspace,session:state.activeSessionName,approval:approvalId,decision,...(note?{note}:{}),});updateSessionSummary(res);}catch(err){state.stream.error=err.message;scheduleThreadFlush();}
}
function contextPercent(){
 var summary=activeSessionSummary();
 var win=(summary&&summary.contextWindow)||(modelRecord(state.provider,state.model)&&modelRecord(state.provider,state.model).contextWindow)||200000;
 var u=state.stream.usage,used=u?((u.input||0)+(u.output||0)+(u.cacheRead||0)):0;
 if(!win||!used)return{pct:0,estimated:0,input:0,output:0,cache:0};
 return{pct:Math.min(100,Math.round((used/win)*100)),estimated:used,input:u.input||0,output:u.output||0,cache:(u.cacheRead||0)+(u.cacheWrite||0),};
}
function renderComposerBar(){
 var host=_id('work-composer-shell'),proj=activeProject();
 if(!host||!proj)return;
 var summary0=activeSessionSummary(),working0=Boolean(summary0&&summary0.status==='working');
 var bound0=boundSessionModel(summary0),shownModel0=bound0?bound0.model:(state.model||proj.model),shownThinking0=bound0?bound0.thinking:state.thinking;
 var ctx0=contextPercent(),suppress0=hasHigherPriorityPrimary(),anyKey0=anyProviderKey();
 var ck=[
 state.readonly?'1':'0',anyKey0?'1':'0',state.stream.offline?'1':'0',
 state.stream.error&&!state.activeSessionName?state.stream.error:'',
 (state.stream.compactions||[]).length,
 (state.stream.inbox||[]).map((it=>it.id)).join(','),
 working0?'1':'0',state.activeSessionName||'',proj.id,proj.title,
 summary0?summary0.branch:'',state.mode,state.policy,shownModel0,shownThinking0,
 Boolean(state.consentByWorkspace[proj.workspace]?.uncommittedChanges),
 ctx0.pct,suppress0?'1':'0',
 ].join('|');
 var activeTa=host.querySelector('textarea'),hadFocus=activeTa&&document.activeElement===activeTa,selStart=hadFocus?activeTa.selectionStart:null;
 if(host.dataset.ck===ck&&host.firstChild&&(!anyKey0&&!state.activeSessionName||state.readonly||activeTa)){
 if(activeTa&&activeTa.value!==state.composerText){activeTa.value=state.composerText;syncComposerActions(activeTa);}
 return;
 }
 host.dataset.ck=ck;
 var selEnd=hadFocus?activeTa.selectionEnd:null,inner=_el('div',{className:'work-composer-inner'});
 if(state.readonly){
 inner.appendChild(_el('div',{className:'work-banner',innerHTML:'<span>This server is read-only, so tasks can\'t start here. You can read sessions and diffs.</span>'+'<a class="work-btn sm" href="#settings">Open Settings</a>'}));
 host.replaceChildren(inner);
 return;
 }
 if(!anyProviderKey()&&!state.activeSessionName){inner.appendChild(_el('div',{className:'work-banner',innerHTML:'<span>Add an AI key to start a task.</span><a class="work-btn primary sm" href="#settings/ai">Add key</a>'}));host.replaceChildren(inner);return;}
 if(state.stream.offline){
 var off=_el('div',{className:'work-banner warn',innerHTML:'<span>Lost the connection to okbrain. Reconnecting…</span>'});
 off.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Retry now',onclick:()=>{connectStream(0);}}));
 inner.appendChild(off);
 }
 if(state.stream.error&&!state.activeSessionName)inner.appendChild(_el('div',{className:'work-banner warn',textContent:state.stream.error,_a:[['role','alert']]}));
 if(state.stream.compactions&&state.stream.compactions.length)inner.appendChild(_el('div',{className:'work-banner',textContent:'Compacting older context…'}));
 if(state.stream.inbox&&state.stream.inbox.length){
 var qRow=_el('div',{className:'work-queued-row'});
 qRow.appendChild(_el('span',{textContent:'Queued'}));
 state.stream.inbox.forEach((item=>{
  var chip=_el('span',{className:'work-queued-chip',innerHTML:'<span>'+esc(item.mode==='steer'?'Steer':'Follow-up')+' · '+esc(String(item.id).slice(0,8))+'</span>'});
  chip.appendChild(_el('button',{type:'button',innerHTML:icon('close'),onclick:async()=>{
  if(!state.activeSessionName)return;
  try{var res=await api('/agent/cancel-queued',{workspace:proj.workspace,session:state.activeSessionName,submissionId:item.id});if(res&&res.session)updateSessionSummary(res.session);}catch(_){}
  },_a:[['aria-label','Remove queued message']]}));
  qRow.appendChild(chip);
 }));
 inner.appendChild(qRow);
 }
 var summary=activeSessionSummary(),working=Boolean(summary&&summary.status==='working'),box=_el('div',{className:'work-composer-box'});
 var ta=_el('textarea',{id:'work-composer-input',rows:2,value:state.composerText,placeholder:working
 ?'Steer with Enter, or queue with Alt+Enter'
 :(state.activeSessionName?'Reply to the agent, or type @ for files and / for commands':'Ask for a change, an investigation or a review'),_a:[['aria-label','Message for the coding agent']]});
 ta.addEventListener('input',(()=>{state.composerText=ta.value;syncComposerActions(ta);updateAutocomplete(ta,inner);}));
 ta.addEventListener('keydown',(ev=>{
 if(ev.isComposing)return;
 if(state.acOpen&&handleAutocompleteKey(ev,ta,inner))return;
 if(ev.key==='Enter'&&!ev.shiftKey){if(ev.altKey&&working){ev.preventDefault();void submitComposer('followUp');}else if(ev.metaKey||ev.ctrlKey||!ev.altKey){ev.preventDefault();void submitComposer(working?'steer':'followUp');}}
 }));
 var controls=_el('div',{className:'work-control-row'}),left=_el('div',{className:'work-control-left'}),right=_el('div',{className:'work-control-right'});
 var branchBtn=_el('button',{type:'button',title:proj.title,className:'work-menu-trigger',innerHTML:icon('branch')+'<span>'+esc(summary?'Isolated copy · '+proj.title:'New isolated copy')+'</span>'+icon('chevron-down'),onclick:ev=>{ev.stopPropagation();openBranchPopover(branchBtn,proj,summary);},_a:[['aria-haspopup','menu'],['aria-expanded','false']]});
 var modeObj=MODES.find((m=>{return m.id===state.mode;}))||MODES[0];
 var modeBtn=_el('button',{type:'button',className:'work-menu-trigger work-mode',innerHTML:'<span>'+esc(modeObj.label)+'</span>'+icon('chevron-down'),onclick:ev=>{ev.stopPropagation();openModePopover(modeBtn);},_a:[['aria-haspopup','menu'],['aria-expanded','false']]});
 var polObj=POLICIES.find((p=>{return p.id===state.policy;}))||POLICIES[0];
 var polBtn=_el('button',{type:'button',className:'work-menu-trigger',innerHTML:icon('terminal')+'<span>'+esc(polObj.label)+'</span>'+icon('chevron-down'),onclick:ev=>{ev.stopPropagation();openPolicyPopover(polBtn,proj);},_a:[['aria-haspopup','menu'],['aria-expanded','false']]});
 var bound=boundSessionModel(summary),shownModel=bound?bound.model:(state.model||proj.model),shownThinking=bound?bound.thinking:state.thinking;
 var mRec=modelRecord(bound?bound.provider:(state.provider||proj.provider),shownModel);
 var supportedLevels=(mRec&&Array.isArray(mRec.thinkingLevels))?mRec.thinkingLevels:[];
 var activeThink=supportedLevels.includes(shownThinking)?THINKING.find((t=>{return t.id===shownThinking;})):null;
 var modBtn=_el('button',{type:'button',title:shownModel,className:'work-menu-trigger',innerHTML:'<span>'+esc(shownModel+(activeThink?' · '+activeThink.label:''))+'</span>'+icon('chevron-down'),onclick:ev=>{ev.stopPropagation();openModelPopover(modBtn,proj,bound);},_a:[['aria-haspopup','menu'],['aria-expanded','false']]});
 var fileBtn=_el('button',{type:'button',className:'work-menu-trigger work-mention',textContent:'@',title:'Mention a file (Cmd/Ctrl+P)',onclick:openFileFilter,_a:[['aria-label','Mention a file']]});
 left.append(fileBtn,modeBtn,modBtn);
 var ctx=contextPercent();
 var ringBtn=_el('button',{type:'button',className:'work-menu-trigger',_a:[['aria-haspopup','menu'],['aria-expanded','false'],['aria-label',ctx.pct+'% of context window']]});
 var circ=2*Math.PI*6,dash=(ctx.pct/100)*circ;
 ringBtn.innerHTML='<svg class="work-ring-svg" viewBox="0 0 16 16" aria-hidden="true">'+
 '<circle class="work-ring-bg" cx="8" cy="8" r="6"/>'+
 '<circle class="work-ring-fg" cx="8" cy="8" r="6" stroke-dasharray="'+dash.toFixed(1)+' '+circ.toFixed(1)+'"/>'+
 '</svg><span>'+ctx.pct+'%</span>';
 ringBtn.addEventListener('click',(ev=>{ev.stopPropagation();openContextRingPopover(ringBtn,ctx);}));
 var actionBtn=_el('button',{type:'button',className:hasHigherPriorityPrimary()?'work-btn sm':'work-btn primary sm',
 innerHTML:icon('arrow-up')+'<span>'+(working?'Steer':'Send')+'</span>',onclick:()=>submitComposer(working?'steer':'followUp'),_a:[['data-work-submit','']]});
 if(working){
 right.append(_el('button',{type:'button',className:'work-btn sm',innerHTML:icon('stop')+'Stop',onclick:stopActiveRun}),
 _el('button',{type:'button',className:'work-btn sm',textContent:'Queue',title:'Queue a follow-up (Alt+Enter)',onclick:()=>submitComposer('followUp'),_a:[['data-work-submit','']]}));
 }
 right.appendChild(actionBtn);
 controls.append(left,right);
 box.append(ta,controls);
 var settings=_el('div',{className:'work-control-left work-run-settings'});
 settings.append(branchBtn,polBtn);
 if(state.activeSessionName)settings.appendChild(ringBtn);
 inner.append(box,settings);
 if(!state.activeSessionName&&state.consentByWorkspace[proj.workspace]?.uncommittedChanges)inner.appendChild(_el('p',{className:'work-uncommitted-note',textContent:'Uncommitted changes in your checkout stay out of this copy.'}));
 host.replaceChildren(inner);
 syncComposerActions(ta);
 if(hadFocus){ta.focus();if(selStart!==null)ta.setSelectionRange(selStart,selEnd);}
 if(state.acOpen&&state.acItems.length)renderAutocomplete(ta,inner);
}
function syncComposerActions(ta){
 var filled=Boolean(ta.value.trim());
 ta.closest('.work-composer-box').querySelectorAll('[data-work-submit]').forEach(btn=>{btn.disabled=!filled||state.stream.offline;});
 if(!state.activeSessionName)document.querySelectorAll('.work-template').forEach(btn=>{btn.disabled=filled;});
}
function openBranchPopover(trigger,proj,summary){
 var consentInfo=state.consentByWorkspace[proj.workspace];
 openPopover(trigger,(box=>{
 var info=_el('div',{className:'work-popover-note'});
 info.style.borderTop='0';
 info.innerHTML='<strong>'+esc(proj.title)+'</strong><br>'+
  '<span>'+esc(summary?('Isolated copy · '+summary.branch):'New isolated copy on first message')+'</span><br>'+
  (summary?'<span>Base commit '+esc(summary.base.slice(0,7))+'</span><br><span class="muted">'+esc(summary.worktree)+'</span>':'')+
  (consentInfo&&consentInfo.uncommittedChanges?'<br><span>Your checkout has uncommitted changes that are not in the isolated copy.</span>':'');
 box.appendChild(info);
 }),'Isolated copy details');
}
function openModePopover(trigger){
 openPopover(trigger,((box,close)=>{
 MODES.forEach((m=>{
  box.appendChild(_el('button',{type:'button',className:'work-popover-item',innerHTML:'<div class="work-popover-item-row"><span>'+esc(m.label)+'</span>'+(state.mode===m.id?icon('check'):'')+'</div>'+
  '<span class="work-popover-desc">'+esc(m.desc)+'</span>',onclick:async()=>{
  close();
  state.mode=m.id;
  var proj=activeProject();
  if(proj&&state.activeSessionName&&!state.readonly){try{var res=await api('/agent/mode',{workspace:proj.workspace,session:state.activeSessionName,mode:m.id});updateSessionSummary(res);}catch(_){}}
  renderComposerBar();
  },_a:[['role','menuitemradio'],['aria-checked',String(state.mode===m.id)]]}));
 }));
 }),'Mode');
}
function openPolicyPopover(trigger,proj){
 var consentInfo=state.consentByWorkspace[proj.workspace],dockerAvailable=Boolean(consentInfo&&consentInfo.dockerAvailable);
 openPopover(trigger,((box,close)=>{
 POLICIES.forEach((pol=>{
  box.appendChild(_el('button',{type:'button',className:'work-popover-item',disabled:pol.id==='automatic'&&!dockerAvailable,innerHTML:'<div class="work-popover-item-row"><span>'+esc(pol.label)+'</span>'+(state.policy===pol.id?icon('check'):'')+'</div>'+
  '<span class="work-popover-desc">'+esc(pol.desc)+'</span>',onclick:async()=>{
  close();
  if(state.policy===pol.id)return;
  try{
  var updated=await api('/agent/consent',{workspace:proj.workspace,provider:state.provider,model:state.model||proj.model,folders:state.folders,policy:pol.id,consent:false,});
  state.consentByWorkspace[proj.workspace]=updated;
  state.policy=pol.id;
  renderComposerBar();
  }catch(err){
  if(err.code==='consent_required'){openConsentDialog(proj,err.requested||{provider:state.provider,model:state.model||proj.model,folders:state.folders,policy:pol.id},err.changes||['command policy'],null);}else{state.stream.error=err.message;scheduleThreadFlush();}
  }
  },_a:[['role','menuitemradio'],['aria-checked',String(state.policy===pol.id)]]}));
 }));
 }),'Permissions');
}
function boundSessionModel(summary){if(!state.activeSessionName||!summary||!summary.provider||!summary.model)return null;return{provider:summary.provider,model:summary.model,thinking:summary.thinking||null};}
function openModelPopover(trigger,proj,bound){
 openPopover(trigger,((box,close)=>{
 if(bound){
  var boundThink=THINKING.find((t=>{return t.id===bound.thinking;})),boundNote=_el('div',{className:'work-popover-note'});
  boundNote.style.borderTop='0';
  boundNote.setAttribute('data-work-model-bound','');
  boundNote.textContent='This session stays on '+providerLabel(bound.provider)+' '+bound.model+
  (boundThink?' with '+boundThink.label.toLowerCase()+' reasoning':'')+
  '. Start a new session to use another model or reasoning level.';
  var newBtn=_el('button',{type:'button',className:'work-popover-item',innerHTML:'<div class="work-popover-item-row"><span>New session</span></div>',onclick:()=>{close();selectProject(proj.id,null);},_a:[['role','menuitem']]});
  box.append(boundNote,newBtn);
 }
 var currentProvider=bound?bound.provider:state.provider,currentModel=bound?bound.model:state.model;
 var currentThinking=bound?bound.thinking:state.thinking;
 state.models.forEach((group=>{
  if(!group.models.length)return;
  var sec=_el('div',{className:'work-popover-sec',textContent:group.label+(providerHasKey(group.provider)?'':' (no key)')});
  box.appendChild(sec);
  group.models.slice(0,6).forEach((m=>{
  var selected=currentProvider===group.provider&&currentModel===m.id;
  box.appendChild(_el('button',{type:'button',className:'work-popover-item',disabled:Boolean(bound),innerHTML:'<div class="work-popover-item-row"><span>'+esc(m.id)+'</span>'+(selected?icon('check'):'')+'</div>',onclick:()=>{
  close();
  if(bound)return;
  state.provider=group.provider;
  state.model=m.id;
  renderComposerBar();
  },_a:[['role','menuitemradio'],['aria-checked',String(selected)]]}));
  }));
 }));
 var hr=document.createElement('hr'),rSec=_el('div',{className:'work-popover-sec',textContent:'Reasoning'});
 box.append(hr,rSec);
 THINKING.forEach((t=>{
  box.appendChild(_el('button',{type:'button',className:'work-popover-item',disabled:Boolean(bound),innerHTML:'<div class="work-popover-item-row"><span>'+esc(t.label)+'</span>'+(currentThinking===t.id?icon('check'):'')+'</div>'+
  '<span class="work-popover-desc">'+esc(t.desc)+'</span>',onclick:()=>{close();if(bound)return;state.thinking=t.id;renderComposerBar();},_a:[['role','menuitemradio'],['aria-checked',String(currentThinking===t.id)]]}));
 }));
 if(!bound){var note=_el('div',{className:'work-popover-note',textContent:'Changing the model asks for consent again.'});box.appendChild(note);}
 }),'Model and reasoning');
}
function openContextRingPopover(trigger,ctx){
 openPopover(trigger,((box,close)=>{
 var note=_el('div',{className:'work-popover-note'});
 note.style.borderTop='0';
 note.innerHTML='<strong>'+ctx.pct+'% of the context window</strong><br>'+
  'Estimated '+ctx.estimated.toLocaleString()+' tokens<br>'+
  'Recorded this session<br>'+
  'input '+ctx.input.toLocaleString()+' · output '+ctx.output.toLocaleString()+'<br>'+
  'cache '+ctx.cache.toLocaleString();
 box.appendChild(note);
 if(state.activeSessionName&&!state.readonly){box.appendChild(_el('button',{type:'button',className:'work-popover-item',textContent:'Compact context',onclick:()=>{close();void runCompact();}}));}
 }),'Context window');
}
function closeAutocomplete(inner){state.acOpen=null;state.acItems=[];var host=inner||document.querySelector('.work-composer-inner'),existing=host&&host.querySelector('.work-ac-list');if(existing)existing.remove();}
function updateAutocomplete(ta,inner){
 var pos=ta.selectionStart||0,before=ta.value.slice(0,pos);
 if(before.startsWith('/')&&!/\s/.test(before)){
 var qSlash=before.toLowerCase(),matches=SLASH_COMMANDS.filter((c=>c.cmd.startsWith(qSlash)));
 if(!matches.length){closeAutocomplete(inner);return;}
 state.acOpen='slash';
 state.acItems=matches;
 state.acIndex=0;
 renderAutocomplete(ta,inner);
 return;
 }
 var atMatch=/(^|\s)@([^\s]*)$/.exec(before);
 if(atMatch){
 var proj=activeProject(),qFile=atMatch[2].toLowerCase();
 void ensureProjectFiles(proj).then((paths=>{
  if(!alive()||activeProject()!==proj)return;
  var liveTa=_id('work-composer-input'),liveInner=liveTa&&liveTa.closest('.work-composer-inner');
  if(!liveTa||!liveInner)return;
  var livePos=liveTa.selectionStart,liveMatch=/(^|\s)@([^\s]*)$/.exec(liveTa.value.slice(0,livePos));
  if(!liveMatch)return;
  var liveQuery=liveMatch[2].toLowerCase();
  var filtered=paths.filter((p=>{return!liveQuery||p.toLowerCase().indexOf(liveQuery)!==-1;})).slice(0,12);
  if(!filtered.length){closeAutocomplete(liveInner);return;}
  state.acOpen='file';
  state.acItems=filtered.map((p=>{return{path:p};}));
  state.acIndex=0;
  renderAutocomplete(liveTa,liveInner);
 }));
 return;
 }
 closeAutocomplete(inner);
}
function renderAutocomplete(ta,inner){
 var existing=inner.querySelector('.work-ac-list');
 if(existing)existing.remove();
 if(!state.acOpen||!state.acItems.length)return;
 var list=_el('div',{className:'work-ac-list',_a:[['role','listbox'],['aria-label',state.acOpen==='slash'?'Commands':'Tracked files']]});
 state.acItems.forEach(((item,idx)=>{
 var opt=_el('button',{type:'button',className:'work-popover-item',_a:[['role','option'],['aria-selected',String(idx===state.acIndex)]]});
 if(state.acOpen==='slash'){opt.innerHTML='<div class="work-popover-item-row"><span>'+esc(item.cmd)+'</span><span class="work-popover-desc">'+esc(item.desc)+'</span></div>';}else{opt.textContent=item.path;}
 opt.addEventListener('mousedown',ev=>ev.preventDefault());
 opt.addEventListener('click',()=>applyAutocomplete(idx,ta,inner));
 list.appendChild(opt);
 }));
 inner.appendChild(list);
 list.children[state.acIndex].scrollIntoView({block:'nearest'});
}
function handleAutocompleteKey(ev,ta,inner){
 if(ev.key==='ArrowDown'){ev.preventDefault();state.acIndex=(state.acIndex+1)%state.acItems.length;renderAutocomplete(ta,inner);return true;}
 if(ev.key==='ArrowUp'){ev.preventDefault();state.acIndex=(state.acIndex-1+state.acItems.length)%state.acItems.length;renderAutocomplete(ta,inner);return true;}
 if(ev.key==='Enter'||ev.key==='Tab'){ev.preventDefault();applyAutocomplete(state.acIndex,ta,inner);return true;}
 if(ev.key==='Escape'){ev.preventDefault();closeAutocomplete(inner);return true;}
 return false;
}
function applyAutocomplete(index,ta,inner){
 var item=state.acItems[index],kind=state.acOpen;
 closeAutocomplete(inner);
 if(!item)return;
 if(kind==='slash'){
 state.composerText=ta.value.slice(ta.selectionEnd).trimStart();
 ta.value=state.composerText;
 syncComposerActions(ta);
 if(item.cmd==='/plan'){state.mode='plan';renderComposerBar();}
 else if(item.cmd==='/ask'){state.mode='ask';renderComposerBar();}
 else if(item.cmd==='/compact')void runCompact();
 else if(item.cmd==='/reset')void runReset();
 else if(item.cmd==='/manual')openMoreItem('manual-context');
 else if(item.cmd==='/review')draftTask('ask','Review my last change using the last commit.');
 return;
 }
 var pos=ta.selectionStart,before=ta.value.slice(0,pos).replace(/@[^\s]*$/,'@'+item.path+' '),after=ta.value.slice(pos);
 ta.value=before+after;
 state.composerText=ta.value;
 syncComposerActions(ta);
 ta.focus();
 ta.setSelectionRange(before.length,before.length);
}
function openFileFilter(){
 var ta=_id('work-composer-input');
 if(!ta)return;
 ta.focus();
 var pos=ta.selectionStart,prefix=ta.value.slice(0,pos),needsSpace=prefix.length&&!/\s$/.test(prefix);
 var inserted=(needsSpace?' ':'')+'@';
 ta.value=prefix+inserted+ta.value.slice(pos);
 state.composerText=ta.value;
 syncComposerActions(ta);
 var nextPos=prefix.length+inserted.length;
 ta.setSelectionRange(nextPos,nextPos);
 var inner=ta.closest('.work-composer-inner');
 if(inner)updateAutocomplete(ta,inner);
}
async function submitComposer(whenBusy,agreedConsent){
 var proj=activeProject(),text=state.composerText.trim();
 if(!proj||!text||state.readonly||state.stream.offline)return;
 if(!state.activeSessionName){
 if(state.starting===proj)return;
 state.starting=proj;
 var startProvider=state.provider||proj.provider,startModel=state.model||proj.model,rec=modelRecord(startProvider,startModel);
 var allowedThinking=rec&&Array.isArray(rec.thinkingLevels)&&rec.thinkingLevels.includes(state.thinking)?state.thinking:undefined;
 var payload={
  workspace:proj.workspace,
  message:text,
  provider:startProvider,
  model:startModel,
  ...(allowedThinking?{thinking:allowedThinking}:{}),
  folders:state.folders&&state.folders.length?state.folders:proj.scopes,
  policy:state.policy,
  mode:state.mode,
  consent:agreedConsent===true,
 };
 try{
  var started=await api('/agent/start',payload);
  if(!alive()||activeProject()!==proj||state.activeSessionName){
  var key=draftKey(proj.id,null);
  if(state.drafts.get(key)?.text.trim()===text)state.drafts.delete(key);
  if(alive())updateSessionSummary(started);
  return;
  }
  if(state.composerText.trim()===text)state.composerText='';
  closeAutocomplete();
  state.activeSessionName=started.session;
  state.stream.summary=started;
  state.stream.entries=[];
  state.stream.approvals=started.approvals||[];
  state.stream.plan=started.plan||null;
  state.stream.checks=started.checks||[];
  state.stream.changes=null;
  state.stream.error=null;
  updateSessionSummary(started);
  void refreshProjectConsent(proj.workspace);
  updateHash(proj.id,started.session);
  renderMain();
  renderSidebar();
  connectStream(0);
 }catch(err){
  if(!alive()||activeProject()!==proj||state.activeSessionName)return;
  if(err.code==='consent_required'&&state.composerText.trim()===text){
  openConsentDialog(proj,err.requested||payload,err.changes||['first run'],(confirmed=>{
  state.provider=confirmed.provider;
  state.model=confirmed.model;
  state.folders=confirmed.folders;
  state.policy=confirmed.policy;
  void submitComposer('followUp',true);
  }));
  }else{state.stream.error=err.message;renderComposerBar();announce(err.message);}
 }finally{if(state.starting===proj)state.starting=null;}
 return;
 }
 var session=state.activeSessionName;
 try{
 state.composerText='';
 closeAutocomplete();
 renderComposerBar();
 var res=await api('/agent/message',{workspace:proj.workspace,session:state.activeSessionName,message:text,mode:state.mode,whenBusy:whenBusy==='steer'?'steer':'followUp',});
 updateSessionSummary(res);
 }catch(err){
 if(activeProject()!==proj||state.activeSessionName!==session)return;
 state.composerText=text+(state.composerText?'\n'+state.composerText:'');
 state.stream.error=err.message;
 scheduleThreadFlush();
 }
}
async function stopActiveRun(){
 var proj=activeProject();
 if(!proj||!state.activeSessionName||state.readonly)return false;
 var summary=activeSessionSummary();
 if(!summary||(summary.status!=='working'&&summary.status!=='needs-approval'))return false;
 try{var res=await api('/agent/stop',{workspace:proj.workspace,session:state.activeSessionName});updateSessionSummary(res);return true;}catch(_){return false;}
}
async function runCompact(){
 var proj=activeProject();
 if(!proj||!state.activeSessionName||state.readonly)return;
 try{var res=await api('/agent/compact',{workspace:proj.workspace,session:state.activeSessionName});updateSessionSummary(res);}catch(err){state.stream.error=err.message;scheduleThreadFlush();}
}
async function runReset(){
 var proj=activeProject();
 if(!proj||!state.activeSessionName||state.readonly)return;
 try{var res=await api('/agent/reset',{workspace:proj.workspace,session:state.activeSessionName});updateSessionSummary(res);}catch(err){state.stream.error=err.message;scheduleThreadFlush();}
}
async function toggleArchive(workspace,session,archived){if(state.readonly)return;try{var res=await api('/agent/archive',{workspace,session,archived});updateSessionSummary(res);renderSidebar();}catch(_){}}
function openInspector(tab){
 state.paneTab=tab||'changes';
 state.moreView=null;
 if(!window.okbShell)return;
 var headerEl=buildInspectorHeader();
 window.okbShell.pane.open({
 id:'work-inspector',
 title:state.paneTab[0].toUpperCase()+state.paneTab.slice(1),
 headerEl,
 render:bodyEl=>{renderInspectorBody(bodyEl);},
 onClose:()=>{state.paneTab=null;state.moreView=null;renderHeader();renderComposerBar();},
 });
 renderHeader();
 renderComposerBar();
 if(state.paneTab==='changes')void refreshChanges();
}
function toggleInspector(tab){if(window.okbShell&&window.okbShell.pane.isOpen('work-inspector')&&state.paneTab===tab&&!state.moreView){window.okbShell.pane.close();return;}openInspector(tab);}
function buildInspectorHeader(){
 var wrap=_el('div',{className:'work-pane-tabs',_a:[['role','tablist'],['aria-label','Session inspector']]});
 var tabs=[['changes','Changes'],['checks','Checks'],['commands','Commands'],['context','Context'],];
 tabs.forEach(((pair,idx)=>{
 var btn=_el('button',{type:'button',className:'work-pane-tab',tabIndex:state.paneTab===pair[0]?0:-1,textContent:pair[1],onclick:()=>{openInspector(pair[0]);},_a:[['role','tab'],['aria-selected',String(state.paneTab===pair[0])]]});
 btn.addEventListener('keydown',(ev=>{
  var next=idx;
  if(ev.key==='ArrowRight')next=(idx+1)%tabs.length;
  else if(ev.key==='ArrowLeft')next=(idx-1+tabs.length)%tabs.length;
  else if(ev.key==='Home')next=0;
  else if(ev.key==='End')next=tabs.length-1;
  else return;
  ev.preventDefault();
  openInspector(tabs[next][0]);
  var nextBtn=document.querySelectorAll('.work-pane-tab')[next];
  if(nextBtn)nextBtn.focus();
 }));
 wrap.appendChild(btn);
 }));
 var select=_el('select',{className:'work-pane-mobile-select',_a:[['aria-label','Inspector section']]});
 tabs.forEach((pair=>{var opt=_el('option',{value:pair[0],textContent:pair[1]});opt.selected=state.paneTab===pair[0];select.appendChild(opt);}));
 select.addEventListener('change',(()=>{openInspector(select.value);}));
 var holder=_el('div',{className:'work-tab-holder'});
 holder.append(wrap,select);
 return holder;
}
function renderInspectorBody(targetEl){
 var body=targetEl||_id('shell-pane-body');
 if(!body||!state.paneTab||state.moreView||(!targetEl&&!window.okbShell.pane.isOpen('work-inspector')))return;
 // A redraw replaces every field. Keep the caret in the one being typed in.
 var active=document.activeElement,keep=body.contains(active)&&['.work-line-comment textarea','[data-pr-title]','[data-pr-body]','[data-pr-commit]'].find(sel=>active.matches(sel));
 var caret=keep&&[active.selectionStart,active.selectionEnd];
 body.replaceChildren();
 var stack=_el('div',{className:'work-pane-stack'});
 if(state.paneTab==='changes')renderChangesPane(stack);
 else if(state.paneTab==='checks')renderChecksPane(stack);
 else if(state.paneTab==='commands')renderCommandsPane(stack);
 else if(state.paneTab==='context')renderContextPane(stack);
 body.appendChild(stack);
 var field=keep&&body.querySelector(keep);
 if(field){field.focus({preventScroll:true});field.setSelectionRange(caret[0],caret[1]);}
}
function confirmDiscard(proj,summary,path){
 var dlg=_el('dialog',{className:'work-dialog',_a:[['aria-label','Discard changes']]});
 var inner=_el('div',{className:'work-dialog-inner',innerHTML:'<h2>Discard changes to this file?</h2><code>'+esc(path)+'</code>'+
 '<p>This resets the file in the isolated copy and removes its pending comments. A newly added file will be deleted.</p>'});
 var cancel=_el('button',{type:'button',className:'work-btn',textContent:'Cancel',onclick:()=>dlg.close()});
 var discard=_el('button',{type:'button',className:'work-btn danger',textContent:'Discard changes',onclick:async()=>{
 if(!alive()||activeProject()!==proj||summary.session!==state.activeSessionName){dlg.close();return;}
 discard.disabled=true;
 cancel.disabled=true;
 try{
 var ch=await api('/agent/discard',{workspace:proj.workspace,session:summary.session,path});
 dlg.close();
 if(!alive()||activeProject()!==proj||summary.session!==state.activeSessionName)return;
 state.stream.changes=ch;
 state.applyState=null;
 state.publishState=null;
 state.viewed.clear();
 state.lineComments=state.lineComments.filter(c=>c.path!==path);
 if(state.activeCommentSlot?.path===path)state.activeCommentSlot=null;
 void refreshProjectSessions(proj.workspace);
 scheduleThreadFlush();
 }catch(err){
 cancel.disabled=false;
 discard.disabled=false;
 inner.appendChild(_el('p',{className:'work-st-interrupted',textContent:err.message,_a:[['role','alert']]}));
 }
 }});
 var row=_el('div',{className:'work-dialog-foot'});
 row.append(cancel,discard);
 inner.appendChild(row);
 dlg.appendChild(inner);
 dlg.addEventListener('close',()=>dlg.remove());
 document.body.appendChild(dlg);
 dlg.showModal();
}
function renderChangesPane(stack){
 var proj=activeProject(),summary=activeSessionSummary(),ch=state.stream.changes;
 if(!summary||!proj){stack.innerHTML='<p class="muted">Start or open a session to review its changes.</p>';return;}
 if(!ch){stack.innerHTML='<p class="muted">Loading changes…</p>';return;}
 if(!ch.files||!ch.files.length){stack.innerHTML='<p class="muted">No changes in the isolated copy.</p>';return;}
 var head=_el('div',{className:'work-actions-row',innerHTML:'<strong>'+ch.files.length+(ch.files.length===1?' file':' files')+'</strong>'+
 '<span class="work-diff-add">+'+ch.insertions+'</span><span class="work-diff-del">−'+ch.deletions+'</span>'});
 var progress=_el('span',{className:'muted'});
 function updateViewed(){progress.textContent=state.viewed.size+' of '+ch.files.length+' viewed';}
 updateViewed();
 if(ch.files.length>1)head.appendChild(progress);
 stack.appendChild(head);
 if(ch.truncated)stack.appendChild(_el('div',{className:'work-banner warn',textContent:'The diff is truncated. Inspect the complete changes in the isolated copy before applying or publishing.'}));
 if(summary.applyReceipt){stack.appendChild(_el('div',{className:'work-banner',textContent:'Applied at '+new Date(summary.applyReceipt.appliedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+'. Receipt under Details.'}));}
 if(summary.pullRequest&&summary.pullRequest.pullNumber){
 stack.appendChild(_el('div',{className:'work-banner',innerHTML:'<span>Pull request #'+summary.pullRequest.pullNumber+' opened.</span>'+
  (summary.pullRequest.url?'<a class="work-btn sm" href="'+esc(summary.pullRequest.url)+'" target="_blank" rel="noopener noreferrer">Open</a>':'')}));
 }
 if(!state.readonly){
 var actionRow=_el('div',{className:'work-actions-row'});
 var applyBtn=_el('button',{type:'button',className:'work-btn sm',textContent:'Preview apply',disabled:summary.status==='working'||state.stream.offline,onclick:()=>{void startApplyPreview();}});
 var prBtn=_el('button',{type:'button',className:'work-btn sm',textContent:'Prepare pull request',disabled:summary.status==='working'||state.stream.offline,onclick:()=>{void startPublishInspect();}});
 actionRow.append(applyBtn,prBtn);
 stack.appendChild(actionRow);
 }
 if(state.applyState)stack.appendChild(buildApplyCard(proj,summary,ch));
 if(state.publishState)stack.appendChild(buildPublishCard(proj,summary));
 var parsed=parseUnifiedDiff(ch.diff,ch.files);
 if(ch.files.length>1){
 var fileList=_el('div',{className:'work-file-list'});
 ch.files.forEach(((file,idx)=>{
 var jump=_el('button',{type:'button',className:'work-file-jump',title:file.path,disabled:idx>=parsed.length,innerHTML:'<span>'+esc(file.path)+'</span><span><span class="work-diff-add">+'+(file.insertions||0)+'</span> <span class="work-diff-del">−'+(file.deletions||0)+'</span></span>',onclick:()=>{
 var target=stack.querySelector('[data-diff-file="'+idx+'"]');
 target.focus({preventScroll:true});
 target.scrollIntoView({block:'start'});
 }});
 fileList.appendChild(jump);
 }));
 stack.appendChild(fileList);
 }
 parsed.forEach(((fileDiff,idx)=>{
 var card=_el('section',{className:'work-diff-file',tabIndex:-1,_a:[['aria-label',fileDiff.path]]});
 card.dataset.diffFile=String(idx);
 var fHead=_el('div',{className:'work-diff-head'});
 fHead.appendChild(_el('span',{textContent:fileDiff.path}));
 var fileActions=_el('div',{className:'work-actions-row'});
 if(ch.files.length>1){
 var viewed=_el('label',{className:'work-viewed',innerHTML:'<input type="checkbox">Viewed'});
 var check=viewed.firstChild;
 check.checked=state.viewed.has(fileDiff.path);
 check.setAttribute('aria-label','Viewed '+fileDiff.path);
 check.onchange=()=>{
 if(check.checked)state.viewed.add(fileDiff.path);else state.viewed.delete(fileDiff.path);
 updateViewed();
 };
 fileActions.appendChild(viewed);
 }
 if(!state.readonly&&summary.status!=='working'){
 fileActions.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Discard',onclick:()=>confirmDiscard(proj,summary,fileDiff.path)}));
 }
 if(fileActions.firstChild)fHead.appendChild(fileActions);
 card.appendChild(fHead);
 if(fileDiff.metadata)card.appendChild(_el('pre',{textContent:fileDiff.metadata.join('\n')}));
 var table=_el('table',{className:'work-diff-table'}),tbody=document.createElement('tbody');
 fileDiff.rows.forEach((row=>{
  var tr=document.createElement('tr');
  if(row.kind==='add')tr.className='work-diff-tr-add';
  else if(row.kind==='del')tr.className='work-diff-tr-del';
  else if(row.kind==='hunk')tr.className='work-diff-tr-hunk';
  if(row.kind==='hunk'){
  var tdH=document.createElement('td');
  tdH.colSpan=4;
  tdH.textContent=row.text;
  tr.appendChild(tdH);
  tbody.appendChild(tr);
  return;
  }
  var lineNum=row.newNum||row.oldNum,removed=row.kind==='del',tdAct=_el('td',{className:'work-diff-act'});
  if(!state.readonly&&lineNum){
  tdAct.appendChild(_el('button',{type:'button',className:'work-diff-comment-btn',textContent:'+',onclick:()=>{state.activeCommentSlot={path:fileDiff.path,line:lineNum,removed,text:''};renderInspectorBody();},_a:[['aria-label','Comment on '+fileDiff.path+(removed?' removed line ':' line ')+lineNum]]}));
  }
  var tdOld=_el('td',{className:'work-diff-ln',textContent:row.oldNum}),tdNew=_el('td',{className:'work-diff-ln',textContent:row.newNum});
  var tdCode=_el('td',{className:'work-diff-code',textContent:(row.kind==='add'?'+ ':row.kind==='del'?'− ':'  ')+row.text});
  tr.append(tdAct,tdOld,tdNew,tdCode);
  tbody.appendChild(tr);
  state.lineComments.filter((c=>{return c.path===fileDiff.path&&c.line===lineNum&&c.removed===removed;})).forEach((comment=>{
  var cTr=document.createElement('tr'),cTd=document.createElement('td');
  cTd.colSpan=4;
  var cBox=_el('div',{className:'work-line-comment',innerHTML:'<strong>Line '+comment.line+'</strong><span>'+esc(comment.text)+'</span>'});
  cBox.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Remove',onclick:()=>{state.lineComments=state.lineComments.filter((item=>{return item.id!==comment.id;}));renderInspectorBody();renderComposerBar();}}));
  cTd.appendChild(cBox);
  cTr.appendChild(cTd);
  tbody.appendChild(cTr);
  }));
  if(state.activeCommentSlot&&state.activeCommentSlot.path===fileDiff.path&&state.activeCommentSlot.line===lineNum&&state.activeCommentSlot.removed===removed){
  var eTr=document.createElement('tr'),eTd=document.createElement('td');
  eTd.colSpan=4;
  var eBox=_el('div',{className:'work-line-comment',innerHTML:'<label class="work-field"><span>Comment on line '+lineNum+'</span><textarea rows="2" placeholder="Write a review comment. Enter adds the comment."></textarea></label>'});
  var cTa=eBox.querySelector('textarea'),slot=state.activeCommentSlot;
  cTa.value=slot.text;
  cTa.oninput=()=>{slot.text=cTa.value;};
  var addComment=()=>{
  var val=cTa.value.trim();
  if(!val)return;
  state.lineComments.push({id:String(Date.now())+Math.random(),path:fileDiff.path,line:lineNum,removed,text:val});
  state.activeCommentSlot=null;
  renderInspectorBody();
  renderComposerBar();
  };
  cTa.addEventListener('keydown',(ev=>{if(ev.isComposing)return;if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();addComment();}else if(ev.key==='Escape'){ev.preventDefault();state.activeCommentSlot=null;renderInspectorBody();}}));
  var cRow=_el('div',{className:'work-actions-row'}),saveC=_el('button',{type:'button',className:'work-btn sm',textContent:'Add comment',onclick:addComment});
  var cancelC=_el('button',{type:'button',className:'work-btn sm',textContent:'Cancel',onclick:()=>{state.activeCommentSlot=null;renderInspectorBody();}});
  cRow.append(saveC,cancelC);
  eBox.appendChild(cRow);
  eTd.appendChild(eBox);
  eTr.appendChild(eTd);
  tbody.appendChild(eTr);
  setTimeout((()=>{if(cTa.isConnected&&!slot.focused){cTa.focus();slot.focused=true;}}),0);
  }
 }));
 table.appendChild(tbody);
 card.appendChild(table);
 stack.appendChild(card);
 }));
 if(state.lineComments.length&&!state.readonly){
 var bar=_el('div',{className:'work-comments-bar'});
 var countSpan=_el('span',{textContent:state.lineComments.length+(state.lineComments.length===1?' comment':' comments')});
 var sendBtn=_el('button',{type:'button',className:'work-btn primary sm',textContent:'Send comments',onclick:()=>{void sendLineComments();}});
 bar.append(countSpan,sendBtn);
 stack.appendChild(bar);
 }
}
async function sendLineComments(){
 if(!state.lineComments.length)return;
 var proj=activeProject();
 if(!proj||!state.activeSessionName)return;
 var message='Please address these review comments on your changes:\n\n'+
 state.lineComments.map((c=>{return'- '+c.path+':'+c.line+(c.removed?' (removed)':'')+' — '+c.text;})).join('\n');
 var pending=state.lineComments,session=state.activeSessionName;
 state.lineComments=[];
 renderInspectorBody();
 renderComposerBar();
 try{var res=await api('/agent/message',{workspace:proj.workspace,session,message,whenBusy:'followUp'});updateSessionSummary(res);}catch(err){
 if(alive()&&activeProject()===proj&&state.activeSessionName===session){state.lineComments.unshift(...pending);state.stream.error=err.message;scheduleThreadFlush();}
 }
}
async function startApplyPreview(){
 var proj=activeProject(),summary=activeSessionSummary();
 if(!proj||!summary)return;
 state.publishState=null;
 var request=state.applyState={loading:true};
 renderInspectorBody();
 renderComposerBar();
 try{
 var preview=await api('/agent/apply',{workspace:proj.workspace,session:summary.session,approved:false});
 if(state.applyState!==request)return;
 state.applyState={loading:false,preview,error:null};
 }catch(err){
 if(state.applyState!==request)return;
 state.applyState={loading:false,preview:null,error:err.message};
 }
 renderInspectorBody();
}
function buildApplyCard(proj,summary,ch){
 var card=_el('section',{className:'work-inline-card'});
 if(state.applyState.loading){card.textContent='Checking whether the changes apply cleanly…';return card;}
 if(state.applyState.error){
 card.className='work-inline-card danger';
 card.innerHTML='<div class="work-inline-head">Apply check failed</div><p class="muted">'+esc(state.applyState.error)+'</p>';
 var retryRow=_el('div',{className:'work-actions-row'});
 var again=_el('button',{type:'button',className:'work-btn sm',textContent:'Check again',onclick:()=>{void startApplyPreview();}});
 var closeErr=_el('button',{type:'button',className:'work-btn sm',textContent:'Cancel',onclick:()=>{state.applyState=null;renderInspectorBody();renderComposerBar();}});
 retryRow.append(again,closeErr);
 card.appendChild(retryRow);
 return card;
 }
 var preview=state.applyState.preview;
 card.innerHTML='<div class="work-inline-head">Apply to your checkout?</div>'+
 '<dl class="work-kv"><dt>Folder</dt><dd>'+esc(proj.workspace)+'</dd>'+
 '<dt>Changes</dt><dd>'+ch.files.length+(ch.files.length===1?' file':' files')+', +'+ch.insertions+' −'+ch.deletions+'</dd>'+
 '<dt>Check</dt><dd>Applies cleanly</dd></dl>'+
 '<p class="muted">Apply leaves uncommitted changes in your folder and never commits.</p>';
 var row=_el('div',{className:'work-actions-row'});
 var confirmBtn=_el('button',{type:'button',className:'work-btn primary sm',textContent:'Apply to my checkout',onclick:async()=>{
 confirmBtn.disabled=true;
 try{
  await api('/agent/apply',{workspace:proj.workspace,session:summary.session,approved:true,previewId:preview.previewId});
  var fresh=await api('/agent/session?workspace='+encodeURIComponent(proj.workspace)+'&session='+encodeURIComponent(summary.session));
  updateSessionSummary(fresh);
  if(state.applyState?.preview!==preview)return;
  state.applyState=null;
  renderInspectorBody();
  renderComposerBar();
 }catch(err){if(state.applyState?.preview!==preview)return;state.applyState={loading:false,preview:null,error:err.message};renderInspectorBody();}
 }});
 var cancelBtn=_el('button',{type:'button',className:'work-btn sm',textContent:'Cancel',onclick:()=>{state.applyState=null;renderInspectorBody();renderComposerBar();}});
 row.append(confirmBtn,cancelBtn);
 card.appendChild(row);
 return card;
}
async function startPublishInspect(){
 var proj=activeProject(),summary=activeSessionSummary();
 if(!proj||!summary)return;
 state.applyState=null;
 var request=state.publishState={loading:true};
 renderInspectorBody();
 renderComposerBar();
 try{
 var info=await api('/agent/publish',{workspace:proj.workspace,session:summary.session,action:'inspect'});
 if(state.publishState!==request)return;
 state.publishState={
  loading:false,
  info,
  title:summary.title,
  body:'Created from okbrain session `'+summary.session+'`.',
  commitMessage:summary.title,
  base:info.defaultBase||'main',
  head:info.head||summary.branch,
  preview:null,
  error:null,
 };
 }catch(err){if(state.publishState!==request)return;state.publishState={loading:false,error:err.message};}
 renderInspectorBody();
}
function buildPublishCard(proj,summary){
 var card=_el('section',{className:'work-inline-card'}),pub=state.publishState;
 if(pub.loading){card.textContent='Checking GitHub remote and token…';return card;}
 if(pub.error){
 card.className='work-inline-card danger';
 card.innerHTML='<div class="work-inline-head">Create pull request</div><p class="muted">'+esc(pub.error)+'</p>';
 var errRow=_el('div',{className:'work-actions-row'});
 errRow.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Close',onclick:()=>{state.publishState=null;renderInspectorBody();renderComposerBar();}}));
 card.appendChild(errRow);
 return card;
 }
 var info=pub.info;
 if(!info.repository||!info.hasToken){
 card.innerHTML='<div class="work-inline-head">Create pull request</div>'+
  '<p class="muted">'+esc(!info.repository?'This checkout has no GitHub remote.':'Add a fine-grained GitHub token in Settings -> Connections before creating a pull request.')+'</p>';
 var rowNo=_el('div',{className:'work-actions-row'});
 if(!info.hasToken)rowNo.appendChild(_el('a',{className:'work-btn primary sm',href:'#settings/connections',textContent:'Add a GitHub token'}));
 rowNo.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Cancel',onclick:()=>{state.publishState=null;renderInspectorBody();renderComposerBar();}}));
 card.appendChild(rowNo);
 return card;
 }
 card.innerHTML='<div class="work-inline-head">Create pull request</div>'+
 '<dl class="work-kv"><dt>Repository</dt><dd>'+esc(info.repository)+' · base '+esc(pub.base)+'</dd>'+
 '<dt>Branch</dt><dd>'+esc(pub.head)+'</dd></dl>'+
 '<label class="work-field"><span>Title</span><input type="text" data-pr-title value="'+esc(pub.title)+'"></label>'+
 '<label class="work-field"><span>Description</span><textarea rows="3" data-pr-body>'+esc(pub.body)+'</textarea></label>'+
 '<label class="work-field"><span>Commit message</span><input type="text" data-pr-commit value="'+esc(pub.commitMessage)+'"></label>';
 var titleIn=card.querySelector('[data-pr-title]'),bodyIn=card.querySelector('[data-pr-body]'),commitIn=card.querySelector('[data-pr-commit]');
 var syncFields=()=>{
 pub.title=titleIn.value;pub.body=bodyIn.value;pub.commitMessage=commitIn.value;
 if(pub.preview){
  pub.preview=null;
  card.querySelector('.work-banner')?.remove();
  createBtn.replaceWith(previewButton());
 }
 };
 titleIn.addEventListener('input',syncFields);
 bodyIn.addEventListener('input',syncFields);
 commitIn.addEventListener('input',syncFields);
 if(pub.preview){card.appendChild(_el('div',{className:'work-banner',textContent:'Preview ready: '+pub.preview.files.length+' files on '+pub.preview.head+' from base '+pub.preview.baseSha.slice(0,7)+'.'}));}
 var row=_el('div',{className:'work-actions-row'});
 function previewButton(){
 var prevBtn=_el('button',{type:'button',className:'work-btn primary sm',textContent:'Preview',onclick:async()=>{
  prevBtn.disabled=true;
  try{
  var params={workspace:proj.workspace,session:summary.session,action:'preview',repository:info.repository,base:pub.base,head:pub.head,title:pub.title,body:pub.body,commitMessage:pub.commitMessage};
  var preview=await api('/agent/publish',params);
  if(state.publishState!==pub)return;
  if(params.title===pub.title&&params.body===pub.body&&params.commitMessage===pub.commitMessage)pub.preview=preview;
  renderInspectorBody();
  }catch(err){if(state.publishState!==pub)return;pub.error=err.message;renderInspectorBody();}
 }});
 return prevBtn;
 }
 if(!pub.preview)row.appendChild(previewButton());else{
 var createBtn=_el('button',{type:'button',className:'work-btn primary sm',textContent:'Create pull request',onclick:async()=>{
  createBtn.disabled=true;
  try{
  await api('/agent/publish',{
  workspace:proj.workspace,session:summary.session,action:'publish',
  repository:info.repository,base:pub.base,head:pub.head,
  title:pub.title,body:pub.body,commitMessage:pub.commitMessage,
  approval:pub.preview.approval,approved:true,
  });
  var fresh=await api('/agent/session?workspace='+encodeURIComponent(proj.workspace)+'&session='+encodeURIComponent(summary.session));
  updateSessionSummary(fresh);
  if(state.publishState!==pub)return;
  state.publishState=null;
  renderInspectorBody();
  renderComposerBar();
  }catch(err){if(state.publishState!==pub)return;pub.error=err.message;renderInspectorBody();}
 }});
 row.appendChild(createBtn);
 }
 row.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Cancel',onclick:()=>{state.publishState=null;renderInspectorBody();renderComposerBar();}}));
 card.appendChild(row);
 return card;
}
function renderChecksPane(stack){
 var proj=activeProject(),summary=activeSessionSummary(),checks=state.stream.checks||(summary&&summary.checks)||[];
 if(!checks.length)stack.appendChild(_el('p',{className:'muted',textContent:'No checks yet.'}));else{
 checks.forEach((chk=>{
  var row=_el('div',{className:'work-check-row'}),who=String(chk.actor||'').startsWith('okb-agent/')?'by agent':'by you';
  var ico=chk.status==='passed'?'check':chk.status==='interrupted'?'pause':'alert';
  var cls=chk.status==='passed'?'work-st-ready-for-review':'work-st-interrupted';
  row.innerHTML='<div class="work-check-top"><span class="work-sess-status '+cls+'">'+icon(ico)+
  '<span class="work-check-cmd">'+esc(chk.command)+'</span></span><span class="muted">'+esc(who)+
  (chk.durationMs!=null?' · '+esc(formatDuration(chk.durationMs)):'')+'</span></div>'+
  '<div class="muted">exit '+(chk.exitCode!=null?chk.exitCode:'—')+'</div>';
  if(chk.outputTail){row.appendChild(_el('details',{innerHTML:'<summary>Output</summary><div class="work-cmd-box">'+esc(chk.outputTail)+'</div>'}));}
  stack.appendChild(row);
 }));
 }
 if(proj&&summary&&!state.readonly){
 var runBtn=_el('button',{type:'button',className:'work-btn sm',textContent:'Run recorded checks',disabled:state.stream.offline,onclick:async()=>{
  runBtn.disabled=true;
  runBtn.textContent='Running checks…';
  try{var res=await api('/agent/checks',{workspace:proj.workspace,session:summary.session});state.stream.checks=res.checks||[];renderInspectorBody();}catch(err){stack.appendChild(_el('p',{className:'muted',textContent:err.message}));runBtn.disabled=false;runBtn.textContent='Run recorded checks';}
 }});
 stack.appendChild(runBtn);
 }
}
function renderCommandsPane(stack){
 stack.appendChild(_el('p',{className:'muted',textContent:'Commands (read-only log)'}));
 var cmds=extractThreadItems().filter((it=>{return it.kind==='tool'&&it.name==='bash';}));
 if(!cmds.length)stack.appendChild(_el('p',{className:'muted',textContent:'No commands yet.'}));else{
 cmds.forEach((cmd=>{
  var row=_el('div',{className:'work-cmd-row'}),approval=(state.stream.approvals||[]).find((a=>{return a.callId===cmd.id;}));
  var statusLine=isRefusedTool(cmd)
  ?'refused · the agent never pushes'
  :cmd.running
  ?'running…'
  :('exit '+exitCodeOf(cmd)+' · '+(approval?(approval.decision==='allow-once'?'allowed once by you':approval.decision||'waiting'):'approved command'));
  row.innerHTML='<div class="work-check-cmd">$ '+esc((cmd.args&&cmd.args.command)||'')+'</div>'+
  '<div class="muted">'+esc(statusLine)+'</div>';
  if(cmd.resultText){var lines=cmd.resultText.split('\n'),shown=lines.slice(-200).join('\n');row.appendChild(_el('div',{className:'work-cmd-box',textContent:shown}));}
  stack.appendChild(row);
 }));
 }
 stack.appendChild(_el('p',{className:'muted',textContent:'No terminal here. Use the CLI for interactive work.'}));
}
function renderContextPane(stack){
 var proj=activeProject(),summary=activeSessionSummary(),items=extractThreadItems().filter((it=>{return it.kind==='tool';})),readPaths=[];
 items.filter((it=>{return it.name==='read'&&it.args&&it.args.path;})).forEach((it=>{var label=it.args.path+(it.args.offset?' L'+it.args.offset:'');if(readPaths.indexOf(label)===-1)readPaths.push(label);}));
 items.filter((it=>it.name==='read_ranges'&&Array.isArray(it.args&&it.args.ranges))).forEach((it=>{
  it.args.ranges.forEach((range=>{if(range&&range.path){var label=range.path+' L'+range.startLine+'–'+range.endLine;if(readPaths.indexOf(label)===-1)readPaths.push(label);}}));
 }));
 var mapFacts=items.filter((it=>{return it.name==='map_search'||it.name==='map_checks'||it.name==='map_facts';}));
 var consentInfo=proj&&state.consentByWorkspace[proj.workspace];
 var folders=(consentInfo&&consentInfo.consent&&consentInfo.consent.folders)||(proj&&proj.scopes)||['.'],ctx=contextPercent();
 var dl=_el('dl',{className:'work-kv',innerHTML:'<dt>Read by the agent</dt><dd>'+(readPaths.length?esc(readPaths.join(' · ')):'Nothing read yet.')+'</dd>'+
 '<dt>Code map facts used</dt><dd>'+(mapFacts.length?esc(mapFacts.map(singleToolLabel).join(' · ')):'None yet.')+'</dd>'+
 '<dt>Folders the agent can use</dt><dd>'+esc(folders.includes('.')?'The whole repository':folders.join(', '))+'</dd>'+
 '<dt>Files the agent never sees</dt><dd>'+esc(EXCLUDED_SUMMARY)+'</dd>'});
 stack.appendChild(dl);
 stack.appendChild(_el('details',{innerHTML:'<summary>List of excluded patterns</summary><div class="work-cmd-box">'+esc(EXCLUDED_DETAILS.join('\n'))+'</div>'}));
 if(summary){
 var det=document.createElement('details');
 det.open=true;
 det.innerHTML='<summary>Details</summary><dl class="work-kv">'+
  (summary.request?'<dt>Request</dt><dd>'+esc(summary.request)+'</dd>':'')+
  '<dt>Base commit</dt><dd>'+esc(summary.base.slice(0,12))+'</dd>'+
  '<dt>Isolated copy</dt><dd>'+esc(summary.worktree)+'</dd>'+
  '<dt>Provider</dt><dd>'+esc(providerLabel(summary.provider)+' ('+summary.model+')')+'</dd>'+
  '<dt>Reasoning</dt><dd>'+esc(summary.thinking||'default')+'</dd>'+
  '<dt>Recorded usage</dt><dd>input '+ctx.input.toLocaleString()+' · output '+ctx.output.toLocaleString()+' · cache '+ctx.cache.toLocaleString()+' tokens</dd>'+
  (summary.applyReceipt?'<dt>Apply receipt</dt><dd>Applied '+esc(summary.applyReceipt.appliedAt)+' ('+summary.applyReceipt.files.length+' files)</dd>':'')+
  (summary.pullRequest&&summary.pullRequest.pullNumber?'<dt>Pull request</dt><dd>#'+summary.pullRequest.pullNumber+' ('+esc(summary.pullRequest.repository)+')</dd>':'')+
  '</dl>';
 stack.appendChild(det);
 }
}
function openNewProjectDialog(initialTab,preselectedPath){
 if(state.readonly)return;
 var existing=_id('work-dialog-host');
 if(existing)existing.remove();
 var dlg=_el('dialog',{id:'work-dialog-host',className:'work-dialog',_a:[['aria-label','New project']]}),tab=preselectedPath?'local':(initialTab||'github');
 var draft={
 ghStatus:null,
 repos:null,
 repoQuery:'',
 selectedRepo:'',
 selectedBranch:'main',
 publicMode:false,
 publicUrl:'',
 publicBranch:'main',
 localPath:preselectedPath||'',
 localDisplay:preselectedPath||'',
 error:'',
 busy:false,
 };
 var inner=_el('div',{className:'work-dialog-inner'});
 dlg.appendChild(inner);
 function updateAdd(){
 var add=inner.querySelector('.work-dialog-foot .primary');
 if(!add)return;
 var ready=tab==='local'?draft.localPath:draft.ghStatus&&(draft.ghStatus.saved&&!draft.publicMode?draft.selectedRepo:draft.publicUrl&&draft.publicBranch);
 add.disabled=draft.busy||!ready;
 }
 function renderDlg(){
 inner.innerHTML='';
 var h2=_el('h2',{textContent:'New project'}),tabs=_el('div',{className:'work-tabs',_a:[['role','tablist']]});
 [['local','Local folder'],['github','From GitHub']].forEach((pair=>{tabs.appendChild(_el('button',{type:'button',className:'work-tab-btn',disabled:draft.busy,textContent:pair[1],onclick:()=>{tab=pair[0];draft.error='';renderDlg();inner.querySelector('[aria-selected=true]').focus();},_a:[['role','tab'],['aria-selected',String(tab===pair[0])]]}));}));
 var body=_el('div',{className:'work-pane-stack'});
 if(tab==='github')renderGitHubTab(body);
 else renderLocalTab(body);
 if(draft.error)body.appendChild(_el('p',{className:'work-st-interrupted',textContent:draft.error,_a:[['role','alert']]}));
 var foot=_el('div',{className:'work-dialog-foot'}),cancelBtn=_el('button',{type:'button',className:'work-btn',textContent:'Cancel',onclick:()=>{dlg.close();}});
 var addBtn=_el('button',{type:'button',className:'work-btn primary',textContent:draft.busy?'Adding project…':'Add project',disabled:draft.busy,onclick:()=>{void submitNewProject(dlg,draft,tab,renderDlg);}});
 foot.append(cancelBtn,addBtn);
 inner.append(h2,tabs,body,foot);
 updateAdd();
 }
 function renderGitHubTab(body){
 if(draft.ghStatus===null){
  body.innerHTML='<p class="muted">Loading repositories…</p>';
  void rawApi('/api/github-token').then((st=>{
  draft.ghStatus=st||{saved:false};
  if(draft.ghStatus.saved){
  return rawApi('/api/github-token/repos').then((r=>{draft.repos=(r&&r.repositories)||[];}));
  }
  })).catch((err=>{draft.ghStatus={saved:false};draft.error=err.message;})).finally((()=>{if(dlg.open&&tab==='github')renderDlg();}));
  return;
 }
 if(!draft.ghStatus.saved||draft.publicMode){
  if(!draft.ghStatus.saved){
  var noTok=_el('div',{className:'work-banner',innerHTML:'<span>Connect GitHub to pick from your repositories.</span>'+'<a class="work-btn sm" href="#settings/connections">Add a GitHub token</a>'});
  noTok.querySelector('a').addEventListener('click',(()=>{dlg.close();}));
  body.appendChild(noTok);
  }
  var urlField=_el('label',{className:'work-field',innerHTML:'<span>Public repository URL</span><input type="url" placeholder="https://github.com/owner/repo" value="'+esc(draft.publicUrl)+'">'});
  urlField.querySelector('input').addEventListener('input',(ev=>{draft.publicUrl=ev.target.value.trim();updateAdd();}));
  var brField=_el('label',{className:'work-field',innerHTML:'<span>Branch</span><input type="text" value="'+esc(draft.publicBranch)+'">'});
  brField.querySelector('input').addEventListener('input',(ev=>{draft.publicBranch=ev.target.value.trim();updateAdd();}));
  body.append(urlField,brField);
  if(draft.ghStatus.saved){body.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Pick from your repositories instead',onclick:()=>{draft.publicMode=false;renderDlg();}}));}
  return;
 }
 var search=_el('input',{type:'search',placeholder:'Search your repositories',value:draft.repoQuery,_a:[['aria-label','Search your repositories']]});
 search.addEventListener('input',(()=>{draft.repoQuery=search.value;renderRepoRows();}));
 body.appendChild(search);
 var list=_el('div',{className:'work-browser-list'});
 body.appendChild(list);
 var brField2=_el('label',{className:'work-field',innerHTML:'<span>Branch</span><select></select>'}),brSel=brField2.querySelector('select');
 function setBranchOptions(branches){
  brField2.hidden=!draft.selectedRepo;
  brField2.querySelector('span').textContent='Branch in '+draft.selectedRepo;
  brSel.innerHTML='';
  var opts=new Set([draft.selectedBranch,...(branches||[])]);
  opts.forEach((name=>{var opt=_el('option',{value:name,textContent:name});opt.selected=name===draft.selectedBranch;brSel.appendChild(opt);}));
 }
 setBranchOptions([draft.selectedBranch]);
 brSel.addEventListener('change',(()=>{draft.selectedBranch=brSel.value;}));
 body.appendChild(brField2);
 function renderRepoRows(){
  list.replaceChildren();
  var q=draft.repoQuery.trim().toLowerCase(),rows=(draft.repos||[]).filter((r=>{return!q||r.fullName.toLowerCase().indexOf(q)!==-1;}));
  if(!rows.length){list.innerHTML='<p class="muted">No matching repositories.</p>';return;}
  rows.forEach((repo=>{
  var row=_el('label',{className:'work-browser-row'}),left=document.createElement('span');
  left.style.display='inline-flex';
  left.style.alignItems='center';
  left.style.gap='8px';
  var radio=_el('input',{type:'radio',name:'work-gh-repo',checked:draft.selectedRepo===repo.fullName});
  radio.addEventListener('change',(()=>{
  draft.selectedRepo=repo.fullName;
  draft.selectedBranch=repo.defaultBranch||'main';
  updateAdd();
  setBranchOptions([draft.selectedBranch]);
  void rawApi('/api/github-token/branches?repo='+encodeURIComponent(repo.fullName)).then((res=>{if(draft.selectedRepo===repo.fullName&&Array.isArray(res?.branches))setBranchOptions(res.branches);})).catch((()=>{}));
  }));
  var nameSpan=_el('span',{textContent:repo.fullName});
  left.append(radio,nameSpan);
  var pushed=_el('span',{className:'muted',textContent:repo.pushedAt?('pushed '+relativeTime(repo.pushedAt)):''});
  row.append(left,pushed);
  list.appendChild(row);
  }));
 }
 renderRepoRows();
 body.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Public repository? Paste its URL',onclick:()=>{draft.publicMode=true;renderDlg();}}));
 }
 function renderLocalTab(body){
 var host=_el('div',{className:'work-pane-stack'});
 body.appendChild(host);
 var selectedP=_el('p',{className:'muted',textContent:draft.localDisplay?('Selected '+draft.localDisplay):'Choose a folder on this computer.'});
 body.appendChild(selectedP);
 window.okbShell.browseFolders(host,{
  startPath:draft.localPath||'',
  alive:()=>dlg.open,
  boxClass:'work-pane-stack',
  barClass:'work-actions-row',
  pathClass:'work-header-title',
  btnClass:'work-btn sm',
  listClass:'work-browser-list',
  rowClass:'work-browser-row',
  rowIcon:'folder',
  selectLabel:'Use this folder',
  showBrainTag:false,
  drillOnNonGit:true,
  getSelected:()=>draft.localPath,
  onSelect:(path,display)=>{draft.localPath=path;draft.localDisplay=display;selectedP.textContent='Selected '+display;updateAdd();},
 });
 }
 document.body.appendChild(dlg);
 renderDlg();
 dlg.addEventListener('close',(()=>{dlg.remove();}));
 dlg.showModal();
}
async function submitNewProject(dlg,draft,tab,rerender){
 draft.error='';
 draft.busy=true;
 rerender();
 try{
 var workspace='',title;
 if(tab==='github'){
  var useRepo=draft.ghStatus&&draft.ghStatus.saved&&!draft.publicMode&&draft.selectedRepo;
  var repoUrl=useRepo?('https://github.com/'+draft.selectedRepo):draft.publicUrl,branch=useRepo?draft.selectedBranch:draft.publicBranch;
  if(!repoUrl)throw new Error('Choose a repository or enter a public repository URL.');
  var checkout=await api('/github-checkouts',{url:repoUrl,branch:branch||'main',approved:true,...(useRepo?{useSavedToken:true}:{}),});
  workspace=checkout.workspace;
  title=checkout.repository?checkout.repository.split('/').pop():undefined;
 }else{if(!draft.localPath)throw new Error('Select a local folder first.');workspace=draft.localPath;}
 var created=await api('/projects',{workspace,...(title?{title}:{}),});
 dlg.close();
 state.projects=await api('/projects');
 await refreshProjectConsent(created.workspace);
 await refreshProjectSessions(created.workspace);
 selectProject(created.id,null);
 }catch(err){draft.busy=false;draft.error=err.message;rerender();}
}
function openConsentDialog(proj,requested,changes,onAllow){
 var existing=_id('work-dialog-host');
 if(existing)existing.remove();
 var dlg=_el('dialog',{id:'work-dialog-host',className:'work-dialog',_a:[['aria-label','Before the agent works on '+proj.title]]});
 var consentInfo=state.consentByWorkspace[proj.workspace]||{};
 var form={
 provider:requested.provider||proj.provider,
 model:requested.model||proj.model,
 folders:(requested.folders||proj.scopes||['.']).slice(),
 policy:requested.policy||'ask',
 editProvider:false,
 editFolders:false,
 showExcluded:false,
 error:'',
 };
 var inner=_el('div',{className:'work-dialog-inner'});
 dlg.appendChild(inner);
 function renderConsent(){
 inner.innerHTML='';
 inner.appendChild(_el('h2',{textContent:'Before the agent works on '+proj.title}));
 if(changes&&changes.length&&changes[0]!=='first run')inner.appendChild(_el('div',{className:'work-banner warn',textContent:'Changed: '+changes.join(', ')+'.'}));
 var whereSec=_el('div',{className:'work-pane-stack'});
 var keyText=providerHasKey(form.provider)?'using your configured API key.':'— no API key available for this provider.';
 whereSec.innerHTML='<div class="work-actions-row" style="justify-content:space-between"><strong>Where your code goes</strong>'+
  '<button type="button" class="work-btn sm" data-toggle-provider>Change</button></div>'+
  '<p class="muted" style="margin:0">Files the agent reads, and your messages, go to '+esc(providerLabel(form.provider))+' ('+esc(form.model)+') '+esc(keyText)+'</p>';
 whereSec.querySelector('[data-toggle-provider]').addEventListener('click',(()=>{form.editProvider=!form.editProvider;renderConsent();}));
 if(form.editProvider){
  var pSel=_el('select',{_a:[['aria-label','Provider and model']]});
  state.models.forEach((g=>{
  g.models.slice(0,8).forEach((m=>{var opt=_el('option',{value:g.provider+'::'+m.id,textContent:g.label+' — '+m.id});opt.selected=g.provider===form.provider&&m.id===form.model;pSel.appendChild(opt);}));
  }));
  pSel.addEventListener('change',(()=>{var parts=pSel.value.split('::');form.provider=parts[0];form.model=parts[1];renderConsent();}));
  whereSec.appendChild(pSel);
 }
 inner.appendChild(whereSec);
 var folderSec=_el('div',{className:'work-pane-stack',innerHTML:'<div class="work-actions-row" style="justify-content:space-between"><strong>Folders the agent can use</strong>'+
  '<button type="button" class="work-btn sm" data-toggle-folders>Change</button></div>'+
  '<p class="muted" style="margin:0">'+esc(form.folders.includes('.')?'The whole repository':form.folders.join(', '))+'</p>'});
 folderSec.querySelector('[data-toggle-folders]').addEventListener('click',(()=>{form.editFolders=!form.editFolders;renderConsent();}));
 if(form.editFolders){
  var fInput=_el('label',{className:'work-field',innerHTML:'<span>Repository-relative folders (comma-separated, or . for all)</span><input type="text" value="'+esc(form.folders.join(', '))+'">'});
  fInput.querySelector('input').addEventListener('change',(ev=>{var parsed=ev.target.value.split(',').map((s=>s.trim())).filter(Boolean);form.folders=parsed.length?parsed:['.'];renderConsent();}));
  folderSec.appendChild(fInput);
 }
 inner.appendChild(folderSec);
 var exclSec=_el('div',{className:'work-pane-stack',innerHTML:'<div class="work-actions-row" style="justify-content:space-between"><strong>Files the agent never sees</strong>'+
  '<button type="button" class="work-btn sm" data-toggle-excl>'+(form.showExcluded?'Hide list':'See list')+'</button></div>'+
  '<p class="muted" style="margin:0">'+esc(EXCLUDED_SUMMARY)+'</p>'});
 exclSec.querySelector('[data-toggle-excl]').addEventListener('click',(()=>{form.showExcluded=!form.showExcluded;renderConsent();}));
 if(form.showExcluded)exclSec.appendChild(_el('div',{className:'work-cmd-box',textContent:EXCLUDED_DETAILS.join('\n')}));
 inner.appendChild(exclSec);
 var cmdSec=_el('div',{className:'work-pane-stack',innerHTML:'<strong>Commands</strong>'});
 var checksText=((consentInfo.recordedChecks||[]).map((c=>c.command)).slice(0,3).join(' and '))||'Recorded checks';
 [
  {id:'ask',title:'Ask before commands',desc:'Ask each time, except for commands you always allow.'},
  {id:'approved',title:'Allow approved commands',desc:checksText+' run without asking. They run project code that the agent can change. Other commands wait for you.'},
 ].forEach((opt=>{
  var lbl=_el('label',{className:'work-radio-opt'}),rad=_el('input',{type:'radio',name:'consent-policy',checked:form.policy===opt.id});
  rad.addEventListener('change',(()=>{form.policy=opt.id;}));
  var txt=_el('span',{innerHTML:'<strong>'+esc(opt.title)+'</strong><br><span class="muted">'+esc(opt.desc)+'</span>'});
  lbl.append(rad,txt);
  cmdSec.appendChild(lbl);
 }));
 if(consentInfo.dockerAvailable){
  var autoLbl=_el('label',{className:'work-radio-opt'}),autoRad=_el('input',{type:'radio',name:'consent-policy',checked:form.policy==='automatic'});
  autoRad.addEventListener('change',(()=>{form.policy='automatic';}));
  autoLbl.append(autoRad,Object.assign(document.createElement('span'),{innerHTML:'<strong>Automatic</strong><br><span class="muted">Commands run in the configured container without asking.</span>'}));
  cmdSec.appendChild(autoLbl);
 }else{
  var autoNote=_el('div',{className:'work-actions-row',innerHTML:'<span class="muted">Automatic runs commands in a container without asking. It needs the container worker.</span>'});
  autoNote.appendChild(_el('button',{type:'button',className:'work-btn sm',textContent:'Set it up',onclick:()=>{dlg.close();openMoreItem('deployment');}}));
  cmdSec.appendChild(autoNote);
 }
 inner.appendChild(cmdSec);
 var assurance=_el('p',{className:'muted'});
 assurance.style.margin='0';
 assurance.textContent='The agent works in an isolated copy. Your folder and GitHub change only when you apply or publish.';
 inner.appendChild(assurance);
 if(form.error)inner.appendChild(_el('p',{className:'work-st-interrupted',textContent:form.error}));
 var foot=_el('div',{className:'work-dialog-foot'}),cancelBtn=_el('button',{type:'button',className:'work-btn',textContent:'Cancel',onclick:()=>{dlg.close();}});
 var allowBtn=_el('button',{type:'button',className:'work-btn primary',textContent:onAllow?'Allow and start':'Save settings',onclick:async()=>{
  allowBtn.disabled=true;
  try{
  var updated=await api('/agent/consent',{workspace:proj.workspace,provider:form.provider,model:form.model,folders:form.folders,policy:form.policy,consent:true,});
  state.consentByWorkspace[proj.workspace]=updated;
  if(!alive()||activeProject()!==proj||!dlg.open)return;
  state.provider=form.provider;
  state.model=form.model;
  state.folders=form.folders;
  state.policy=form.policy;
  dlg.close();
  if(typeof onAllow==='function')onAllow(form);
  else renderComposerBar();
  }catch(err){form.error=err.message;renderConsent();}
 }});
 foot.append(cancelBtn,allowBtn);
 inner.appendChild(foot);
 }
 document.body.appendChild(dlg);
 renderConsent();
 dlg.addEventListener('close',(()=>{dlg.remove();}));
 dlg.showModal();
}
function openDeleteDialog(workspace,summary){
 var existing=_id('work-dialog-host');
 if(existing)existing.remove();
 var dlg=_el('dialog',{id:'work-dialog-host',className:'work-dialog',_a:[['aria-label','Delete session']]});
 var inner=_el('div',{className:'work-dialog-inner',innerHTML:'<h2>Delete "'+esc(summary.title)+'"?</h2>'+
 '<p class="muted">This removes the transcript, its isolated copy, and branch <code>'+esc(summary.branch)+'</code>. Any unapplied changes in the isolated copy will be lost.</p>'});
 var foot=_el('div',{className:'work-dialog-foot'}),cancelBtn=_el('button',{type:'button',className:'work-btn',textContent:'Cancel',onclick:()=>{dlg.close();}});
 var delBtn=_el('button',{type:'button',className:'work-btn danger',textContent:'Delete',onclick:async()=>{
 delBtn.disabled=true;
 try{
  await api('/agent/delete',{workspace,session:summary.session});
  dlg.close();
  if(state.activeSessionName===summary.session&&activeProject()?.workspace===workspace){
  state.composerText='';
  resetSession(activeProject(),null);
  updateHash(state.activeProjectId,null);
  connectStream(0);
  }
  await refreshProjectSessions(workspace);
  renderMain();
 }catch(err){delBtn.disabled=false;inner.appendChild(_el('p',{className:'work-st-interrupted',textContent:err.message}));}
 }});
 foot.append(cancelBtn,delBtn);
 inner.appendChild(foot);
 dlg.appendChild(inner);
 document.body.appendChild(dlg);
 dlg.addEventListener('close',(()=>{dlg.remove();}));
 dlg.showModal();
}
function workMoreSections(){
 var hasProj=Boolean(activeProject());
 if(!hasProj){
 return[
  {
  title:'Work',
  items:[
  {id:'quick-sessions',label:'Quick sessions',run:()=>{location.hash='#coding/standalone';}},
  {id:'team-access',label:'Team access',run:()=>{openMoreItem('team-access');}},
  {id:'new-project',label:'New project…',disabled:state.readonly,run:()=>{openNewProjectDialog('github');}},
  {id:'setup',label:'Setup',run:()=>{location.hash='#setup';}},
  ],
  },
 ];
 }
 return[
 {
  title:'Context',
  items:[
  {id:'manual-context',label:'Manual context',run:()=>{openMoreItem('manual-context');}},
  {id:'presets',label:'Presets',run:()=>{openMoreItem('presets');}},
  {id:'profiles',label:'Profiles',run:()=>{openMoreItem('profiles');}},
  {id:'code-map',label:'Code map',run:()=>{openMoreItem('code-map');}},
  {id:'learned-state',label:'Learned state',run:()=>{openMoreItem('learned-state');}},
  ],
 },
 {title:'Models',items:[{id:'routing',label:'Routing',run:()=>{openMoreItem('routing');}},{id:'evaluation',label:'Evaluation',run:()=>{openMoreItem('evaluation');}},],},
 {
  title:'Project',
  items:[
  {id:'github',label:'GitHub',run:()=>{openMoreItem('github');}},
  {id:'team-access',label:'Team access',run:()=>{openMoreItem('team-access');}},
  {id:'retention',label:'Retention',run:()=>{openMoreItem('retention');}},
  {id:'deployment',label:'Deployment',run:()=>{openMoreItem('deployment');}},
  {id:'audit-events',label:'Audit events',run:()=>{openMoreItem('audit-events');}},
  {id:'project-settings',label:'Project settings',run:()=>{openMoreItem('project-settings');}},
  ],
 },
 ];
}
function openMoreItem(itemId,extra){
 state.moreView=itemId;
 if(!window.okbShell)return;
 var titles={
 'manual-context':'Manual context',
 presets:'Presets',
 profiles:'Profiles',
 'code-map':'Code map',
 'learned-state':'Learned state',
 routing:'Routing',
 evaluation:'Evaluation',
 github:'GitHub',
 'team-access':'Team access',
 retention:'Retention',
 deployment:'Deployment',
 'audit-events':'Audit events',
 'project-settings':'Project settings',
 'alternative-reviews':'Alternative reviews',
 };
 var title=titles[itemId]||'More',headerEl=document.createElement('div');
 headerEl.style.display='flex';
 headerEl.style.alignItems='center';
 headerEl.style.gap='8px';
 headerEl.style.flex='1';
 headerEl.style.minWidth='0';
 var backBtn=_el('button',{type:'button',className:'work-more-back',innerHTML:icon('arrow-left')+'<span>More</span>',onclick:()=>{window.okbShell.pane.close();window.okbShell.more.open();}});
 var titleEl=_el('span',{className:'shell-pane-title',textContent:title});
 headerEl.append(backBtn,titleEl);
 window.okbShell.pane.open({
 id:'work-more',
 title,
 headerEl,
 render:bodyEl=>{
  bodyEl.innerHTML='<p class="muted">Loading '+esc(title.toLowerCase())+'…</p>';
  window.okbLoader.ensure('work-more').then((()=>{
  if(!alive()||state.moreView!==itemId)return;
  window.okbWorkMore.mount(bodyEl,{
  view:itemId,
  project:activeProject(),
  projects:state.projects,
  models:state.models,
  readonly:state.readonly,
  api,
  extra,
  subscribe:fn=>{state.projectListeners.add(fn);return()=>{state.projectListeners.delete(fn);};},
  onProjectUpdated:async()=>{
  state.projects=await api('/projects');
  var p=activeProject();
  if(p)await refreshProjectConsent(p.workspace);
  renderSidebar();
  renderComposerBar();
  },
  });
  }),(()=>{if(bodyEl.isConnected)window.okbLoader.renderError(bodyEl,(()=>{openMoreItem(itemId,extra);}));}));
 },
 onClose:()=>{state.moreView=null;},
 });
}
function updateHash(projectId,sessionName){
 var next='#coding';
 if(projectId){next+='/'+encodeURIComponent(projectId);if(sessionName)next+='?agent='+encodeURIComponent(sessionName);}
 if(location.hash!==next)history.replaceState(null,'',next);
}
// Keep unsent text in this tab only. A draft or review from one project
// must never become a message or approval for another.
function draftKey(projectId,session){return JSON.stringify([projectId,session]);}
function resetSession(proj,session){
 var prev=draftKey(state.activeProjectId,state.activeSessionName);
 if(state.composerText)state.drafts.set(prev,{text:state.composerText,mode:state.mode});
 stopStream();
 closeAutocomplete();
 if(window.okbShell.pane.isOpen('work-inspector')||window.okbShell.pane.isOpen('work-more'))window.okbShell.pane.close();
 state.activeProjectId=proj?.id||null;
 state.activeSessionName=session||null;
 var next=draftKey(state.activeProjectId,state.activeSessionName),draft=state.drafts.get(next);
 state.drafts.delete(next);
 state.composerText=draft?.text||'';
 state.mode=draft?.mode||activeSessionSummary()?.mode||'agent';
 state.applyState=null;
 state.publishState=null;
 state.lineComments=[];
 state.activeCommentSlot=null;
 state.viewed.clear();
 state.denyOpenId=null;
 Object.assign(state.stream,{error:null,summary:null,entries:[],tools:[],approvals:[],plan:null,checks:[],
 inbox:[],changes:null,loading:Boolean(session),offline:false,usage:null,generation:null,compactions:[]});
 if(!proj)return;
 var consent=state.consentByWorkspace[proj.workspace]?.consent;
 state.provider=consent?.provider||proj.provider;
 state.model=consent?.model||proj.model;
 state.policy=consent?.policy||'ask';
 state.folders=consent?.folders||proj.scopes||['.'];
}
function selectProject(projectId,sessionName){
 var proj=state.projects.find((p=>{return p.id===projectId;}));
 if(!proj)return;
 if(proj.id===state.activeProjectId&&state.activeSessionName===sessionName&&_id('work-composer-shell')){
 if(window.innerWidth<800)window.okbShell.drawer.close();
 _id('work-composer-input')?.focus();
 return;
 }
 resetSession(proj,sessionName);
 updateHash(proj.id,state.activeSessionName);
 syncWindowTitle();
 renderSidebar();
 renderMain();
 connectStream(0);
 if(window.okbShell&&window.innerWidth<800)window.okbShell.drawer.close();
}
function parseRoute(arg){
 var raw=arg||'',qIdx=raw.indexOf('?'),pathPart=qIdx>=0?raw.slice(0,qIdx):raw,query=new URLSearchParams(qIdx>=0?raw.slice(qIdx+1):'');
 var parts=pathPart?pathPart.split('/'):[];
 return{pathPart,parts,query};
}
function bindSidebarControls(){
 var newBtn=_id('work-new-session-btn');
 if(newBtn&&!newBtn.dataset.workBound){
 newBtn.dataset.workBound='1';
 newBtn.addEventListener('click',(ev=>{ev.preventDefault();if(!state.projects.length)openNewProjectDialog('local');else selectProject(state.activeProjectId||state.projects[0].id,null);}));
 }
 var filterIn=_id('work-session-filter');
 if(filterIn&&!filterIn.dataset.workBound){filterIn.dataset.workBound='1';filterIn.addEventListener('input',(()=>{state.filterText=filterIn.value;renderSidebar();}));}
}
document.addEventListener('click',(ev=>{if(state.popover&&!state.popover.el.contains(ev.target)&&ev.target!==state.popover.trigger&&!state.popover.trigger.contains(ev.target))closePopover(false);}));
document.addEventListener('keydown',(ev=>{
 if(!state.mounted||document.querySelector('dialog[open]'))return;
 if(ev.key==='Escape'&&state.popover){ev.preventDefault();ev.stopPropagation();closePopover(true);}
 if((ev.metaKey||ev.ctrlKey)&&ev.key==='Enter'&&!state.activeCommentSlot&&state.lineComments.length&&state.paneTab==='changes'&&
  window.okbShell&&window.okbShell.pane.isOpen('work-inspector')&&
  (!document.activeElement||document.activeElement.id!=='work-composer-input')){ev.preventDefault();void sendLineComments();}
}),true);
function unmount(){
 state.mounted=false;
 closePopover(false);
 stopStream();
 if(window.okbShell){window.okbShell.setRunStopHandler(null);if(window.okbShell.pane.isOpen('work-inspector')||window.okbShell.pane.isOpen('work-more'))window.okbShell.pane.close();}
}
async function mount(container,arg,staleFn,readonly){
 stopStream();
 closePopover(false);
 state.mounted=true;
 state.container=container;
 state.staleFn=staleFn;
 state.readonly=Boolean(readonly);
 bindSidebarControls();
 if(window.okbShell){
 window.okbShell.setRunStopHandler((()=>{
  var active=document.activeElement,rightPane=_id('right-pane'),inPane=Boolean(rightPane&&!rightPane.hidden&&rightPane.contains(active));
  var summary=activeSessionSummary();
  if(!inPane&&summary&&summary.status==='working'){void stopActiveRun();return true;}
  return false;
 }));
 window.okbShell.setWorkHooks({
  newSession:()=>{if(!state.projects.length)openNewProjectDialog('local');else selectProject(state.activeProjectId||state.projects[0].id,null);},
  openNewProject:()=>{openNewProjectDialog('github');},
  togglePane:tab=>{toggleInspector(tab||'changes');},
  openFileFilter,
  moreSections:workMoreSections,
  paletteItems:()=>{
  return workMoreSections().flatMap((sec=>{return sec.items.map((it=>{return{id:'work-more-'+it.id,label:it.label,meta:'Work · '+sec.title,keywords:'work more '+it.id+' '+sec.title.toLowerCase(),run:it.run};}));}));
  },
 });
 }
 var parsed=parseRoute(arg);
 if(parsed.parts[0]==='standalone'){
 resetSession(null,null);
 container.innerHTML='<div class="shell-loading-view">Loading Quick sessions…</div>';
 try{
  await window.okbLoader.ensure('work-more');
  if(staleFn()||!alive())return;
  var host=_el('div',{className:'stack'});
  host.style.padding='var(--space-5)';
  container.replaceChildren(host);
  await window.okbCodingStandalone.mount(host,{coding:api,readonly:state.readonly,detached:()=>staleFn()||!alive(),});
 }catch(_){if(alive())window.okbLoader.renderError(container,(()=>{void mount(container,arg,staleFn,readonly);}));}
 return;
 }
 container.innerHTML='<div class="shell-loading-view">Loading Work…</div>';
 try{
 var results=await Promise.all([api('/projects'),api('/models').catch((()=>[])),rawApi('/api/provider-keys').catch((()=>[])),]);
 if(staleFn()||!alive())return;
 state.projects=Array.isArray(results[0])?results[0]:[];
 state.models=Array.isArray(results[1])?results[1]:[];
 state.providerKeys=Array.isArray(results[2])?results[2]:[];
 void api('/standalone').then((st=>{if(!alive())return;state.quickSessions=(st&&Array.isArray(st.sessions))?st.sessions:[];renderSidebar();})).catch((()=>{}));
 var macWorkspace=parsed.pathPart&&parsed.pathPart.startsWith('workspace=')
  ?parsed.pathPart.slice('workspace='.length)
  :null;
 var requestedProject=state.projects.find((p=>{return p.id===parsed.parts[0];}))||state.projects[0]||null;
 var requestedAgent=parsed.query.get('agent'),forceNew=parsed.query.get('new')==='1';
 resetSession(requestedProject,requestedProject?requestedAgent:null);
 syncWindowTitle();
 renderSidebar();
 renderMain();
 connectStream(0);
 void Promise.all(state.projects.map((p=>Promise.all([refreshProjectSessions(p.workspace),refreshProjectConsent(p.workspace)])))).then((()=>{
  if(!alive())return;
  if(requestedProject&&activeProject()===requestedProject&&!state.activeSessionName&&!forceNew&&!parsed.query.get('session')&&!parsed.parts[1]&&!state.composerText.trim()){
  var projSessions=currentSessions(requestedProject.workspace).filter((s=>!s.archived));
  if(projSessions.length){resetSession(requestedProject,projSessions[0].session);updateHash(requestedProject.id,state.activeSessionName);renderMain();connectStream(0);}
  }
  renderSidebar();
  renderComposerBar();
 }));
 if(macWorkspace)openNewProjectDialog('local',macWorkspace);else if(parsed.query.get('new-project')==='1')openNewProjectDialog('github');else if(parsed.parts[1]==='github'&&requestedProject)openMoreItem('github',{session:parsed.parts[2],id:parsed.parts[3]});else if(parsed.parts[1]==='patch'&&requestedProject){openMoreItem('manual-context',{session:parsed.parts[2],request:parsed.parts[3]});}else if(parsed.query.get('session')&&requestedProject){openMoreItem('manual-context',{session:parsed.query.get('session'),request:parsed.query.get('request')});}
 return;
 }catch(err){if(alive())window.okbLoader.renderError(container,(()=>{void mount(container,arg,staleFn,readonly);}));}
}
window.okbWork={
 mount,
 unmount,
 newSession:()=>{if(!state.projects.length)openNewProjectDialog('local');else selectProject(state.activeProjectId||state.projects[0].id,null);},
 openNewProject:()=>{openNewProjectDialog('github');},
 openMore:openMoreItem,
 subscribeProject:fn=>{state.projectListeners.add(fn);return()=>{state.projectListeners.delete(fn);};},
};
}))();
