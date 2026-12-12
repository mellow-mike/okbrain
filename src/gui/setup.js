/* Five-step full-window Setup stepper (#setup), loaded on demand.
   Reuses /api/brains, /api/provider-keys, /api/plan/*, /api/coding/projects,
   and owner-only /api/setup and /api/github-token routes. */
((()=>{
'use strict';
function _el(t,o){var n=document.createElement(t);if(o)for(var k in o){if(k==='_a')o[k].forEach(p=>n.setAttribute(p[0],p[1]));else n[k]=o[k];}return n;}
var GITHUB_TOKEN_URL='https://github.com/settings/personal-access-tokens/new';
var PROVIDER_LABELS={openai:'OpenAI',anthropic:'Anthropic',gemini:'Google Gemini',openrouter:'OpenRouter',ollama:'Ollama',lmstudio:'LM Studio',llamacpp:'llama.cpp','chatgpt-plan':'ChatGPT plan',};
function esc(text){return window.okbRender?window.okbRender.esc(text):String(text==null?'':text);}
function icon(name){return window.okbIcons?window.okbIcons.svg(name):'';}
function ownerHeaders(extra){if(typeof window.headers==='function')return window.headers(extra);return Object.assign({'x-okb-token':window.OKB_TOKEN},extra||{});}
async function reqJson(path,body){
 var init=body===undefined
 ?{headers:ownerHeaders(),cache:'no-store'}
 :{method:'POST',headers:ownerHeaders({'content-type':'application/json'}),body:JSON.stringify(body),cache:'no-store'};
 var response=await fetch(path,init),payload=await response.json().catch((()=>{return{};}));
 if(!response.ok){var err=new Error(payload.error||response.statusText||'Request failed');err.status=response.status;throw err;}
 return payload;
}
function relativePushed(iso){
 if(!iso)return'';
 var ms=Date.now()-new Date(iso).getTime();
 if(!Number.isFinite(ms)||ms<0)return'';
 var hours=Math.floor(ms/3600000);
 if(hours<1)return'pushed just now';
 if(hours<24)return'pushed '+hours+' h ago';
 var days=Math.floor(hours/24);
 if(days<30)return'pushed '+days+' d ago';
 return'pushed '+new Date(iso).toLocaleDateString(undefined,{month:'short',year:'numeric'});
}
function mount(container,isCurrent){
 var state=null,step=1;
 var draft={
 brainMode:'create',
 brainPaths:{create:'',open:''},
 showBrainPicker:false,
 aiMode:'key',
 aiProvider:'openai',
 aiKey:'',
 aiCheckMessage:'',
 aiCheckOk:false,
 localServers:null,
 localProvider:'',
 project:null,
 githubToken:'',
 githubMessage:'',
 githubOk:false,
 projectTab:'github',
 repos:null,
 repoQuery:'',
 selectedRepo:'',
 selectedBranch:'main',
 publicUrl:'',
 publicBranch:'main',
 localProjectPath:'',
 };
 function alive(){return typeof isCurrent==='function'?isCurrent():container.isConnected;}
 function showFeedback(el,message,kind,retryFn){
 if(!el)return;
 el.className='setup-feedback'+(kind?' '+kind:'');
 el.replaceChildren();
 if(!message)return;
 if(kind==='ok')el.appendChild(_el('span',{innerHTML:icon('check')}));
 el.appendChild(_el('span',{textContent:message}));
 if(typeof retryFn==='function')el.appendChild(_el('button',{type:'button',className:'small',textContent:'Check again',onclick:retryFn}));
 }
 async function saveStep(nextStep,status){if(state&&state.readonly)return;try{await reqJson('/api/setup',{action:'progress',status:status||'in_progress',step:nextStep});}catch(_){}}
 async function loadState(){
 container.innerHTML='<div class="setup-page"><div class="setup-frame"><p class="setup-lead">Checking setup…</p></div></div>';
 try{
  var payload=await reqJson('/api/setup');
  if(!alive())return;
  state=payload.result;
  step=state.status==='in_progress'&&state.step>=1&&state.step<=5?state.step:1;
  draft.brainPaths.create=state.defaultBrainPath||'~/okbrain';
  draft.brainPaths.open=state.brain.exists?state.brain.path:'';
  if(state.ai&&state.ai.provider&&PROVIDER_LABELS[state.ai.provider]&&
  ['openai','anthropic','gemini','openrouter'].indexOf(state.ai.provider)!==-1)draft.aiProvider=state.ai.provider;
  if(state.ai&&state.ai.source==='plan')draft.aiMode='plan';
  else if(state.ai&&state.ai.source==='local'){draft.aiMode='local';draft.localProvider=state.ai.provider||'ollama';}
  if(state.github&&state.github.connected){draft.githubOk=true;draft.githubMessage=state.github.login?'Signed in as @'+state.github.login+'.':'GitHub token saved.';}
  if(!state.github||!state.github.connected)draft.projectTab='local';
  render();
 }catch(error){
  if(!alive())return;
  container.innerHTML='<div class="setup-page"><div class="setup-frame">'+
  '<div class="setup-header"><span class="setup-brand">okbrain setup</span></div>'+
  '<p class="setup-feedback err" role="alert">'+esc(error.message||'Could not load setup status.')+'</p>'+
  '<div class="setup-footer"><button type="button" id="setup-retry-load">Retry now</button>'+
  '<a class="link-button" href="#home">Open Knowledge</a></div></div></div>';
  var retry=container.querySelector('#setup-retry-load');
  if(retry)retry.addEventListener('click',loadState);
 }
 }
 async function refreshStateQuietly(){try{var payload=await reqJson('/api/setup');if(alive()&&payload&&payload.result)state=payload.result;}catch(_){}}
 function loadFolderBrowser(host,startPath,onSelect,kind){
  window.okbShell.browseFolders(host,{
   startPath,alive,onSelect,drillOnNonGit:kind==='project',showBrainTag:kind==='brain',
   getSelected:()=>kind==='brain'?draft.brainPaths[draft.brainMode]:draft.localProjectPath,
  });
 }
 function headerHtml(){
 var labels=['Brain folder','AI model','GitHub','Coding project','Summary'];
 return'<header class="setup-header">'+
  '<div class="setup-brand">'+window.okbIcons.logo()+'okbrain<span>Setup</span></div>'+
  '<ol class="setup-progress" aria-label="Setup steps">'+labels.map((label,i)=>
  '<li'+(step===i+1?' aria-current="step"':'')+'><span>0'+(i+1)+'</span>'+label+'</li>'
  ).join('')+'</ol>'+window.okbIcons.plates()+'</header>';
 }
 function footerHtml(){
 return'<footer class="setup-footer">'+
  (step>1?'<button type="button" id="setup-back">'+icon('arrow-left')+'Back</button>':'')+
  (step<5?'<button type="button" id="setup-skip">Skip</button>'+
  '<button type="button" id="setup-continue" class="primary">Continue'+icon('arrow-right')+'</button>':'')+
  '</footer>';
 }
 async function goTo(next){
  if(!alive())return;
  container.querySelector('.setup-form').disabled=true;
  await saveStep(next);
  if(!alive())return;
  step=next;
  render();
 }
 async function finish(hash){
  container.querySelector('.setup-form').disabled=true;
  await saveStep(5,'completed');
  if(alive())location.hash=hash;
 }
 function render(){
 if(!alive()||!state)return;
 container.innerHTML='<div class="setup-page"><section class="setup-frame" aria-label="okbrain setup">'+
  headerHtml()+'<fieldset class="setup-form" aria-labelledby="setup-heading"><p class="setup-kicker">Step 0'+step+' / 05'+(step>1&&step<5?' · Optional':'')+'</p>'+
  '<div class="setup-body" id="setup-step-body"></div>'+footerHtml()+'</fieldset></section></div>';
 var body=container.querySelector('#setup-step-body'),backBtn=container.querySelector('#setup-back'),skipBtn=container.querySelector('#setup-skip');
 var continueBtn=container.querySelector('#setup-continue');
 if(backBtn)backBtn.addEventListener('click',()=>goTo(step-1));
 if(skipBtn)skipBtn.addEventListener('click',()=>goTo(step+1));
 if(step===1)renderStep1(body,continueBtn);
 else if(step===2)renderStep2(body,continueBtn);
 else if(step===3)renderStep3(body,continueBtn);
 else if(step===4)renderStep4(body,continueBtn);
 else renderStep5(body);
 container.scrollTop=0;
 var heading=body.querySelector('h2');
 heading.id='setup-heading';
 heading.tabIndex=-1;
 heading.focus({preventScroll:true});
 }
 function renderStep1(body,continueBtn){
 var readonly=state.readonly,defaultDisplay=state.defaultBrainDisplay||'~/okbrain';
 body.innerHTML=
  '<h2>Where should your notes live?</h2>'+
  '<p class="setup-lead">A brain is a folder of Markdown files you can open in any editor.</p>'+
  (readonly?'<p class="notice">This brain is read-only. Switch to a writable folder in <a href="#settings/brains">Brain folders</a> to change setup.</p>':'')+
  '<div class="setup-choices">'+
  '<div class="setup-choice">'+
  '<div class="setup-choice-head">'+
  '<label class="setup-radio"><input type="radio" name="brain-mode" value="create"'+
  (draft.brainMode==='create'?' checked':'')+(readonly?' disabled':'')+'>'+
  '<span>Create a new brain<code id="setup-create-path"></code></span></label>'+
  '<button type="button" class="small" id="setup-brain-change" aria-controls="setup-brain-picker"'+(readonly?' disabled':'')+'>Change…</button>'+
  '</div></div>'+
  '<div class="setup-choice">'+
  '<label class="setup-radio"><input type="radio" name="brain-mode" value="open"'+
  (draft.brainMode==='open'?' checked':'')+(readonly?' disabled':'')+'>'+
  '<span>Open an existing brain<small>Choose a folder on this computer.</small></span></label>'+
  '</div></div>'+
  '<div id="setup-brain-picker" hidden>'+
  '<label class="field"><span>Brain folder path</span>'+
  '<input id="setup-brain-path-input" type="text" placeholder="~/okbrain"></label>'+
  '<p class="setup-summary">Double-click a folder or press Right Arrow to see its contents.</p>'+
  '<div id="setup-brain-folders"></div></div>'+
  '<div id="setup-step1-status" class="setup-feedback" role="status"></div>';
 var picker=body.querySelector('#setup-brain-picker'),pathInput=body.querySelector('#setup-brain-path-input');
 var foldersHost=body.querySelector('#setup-brain-folders'),statusEl=body.querySelector('#setup-step1-status');
 var changeBtn=body.querySelector('#setup-brain-change'),createLabel=body.querySelector('#setup-create-path');
 function setPath(path,displayPath){
  draft.brainPaths[draft.brainMode]=path;
  if(draft.brainMode==='create')createLabel.textContent=displayPath||path;
  showFeedback(statusEl,'');
 }
 function updatePicker(){
  picker.hidden=!draft.showBrainPicker&&draft.brainMode!=='open';
  changeBtn.setAttribute('aria-expanded',String(!picker.hidden));
  pathInput.value=draft.brainPaths[draft.brainMode];
  createLabel.textContent=draft.brainPaths.create===state.defaultBrainPath?defaultDisplay:draft.brainPaths.create;
  showFeedback(statusEl,'');
  if(!picker.hidden&&!foldersHost.children.length){
   loadFolderBrowser(foldersHost,'',(path,displayPath)=>{
    pathInput.value=path;
    setPath(path,displayPath);
   },'brain');
  }
 }
 body.querySelectorAll('input[name="brain-mode"]').forEach(radio=>radio.addEventListener('change',()=>{
  draft.brainMode=radio.value;
  draft.showBrainPicker=false;
  updatePicker();
 }));
 changeBtn.addEventListener('click',()=>{
  draft.brainMode='create';
  draft.showBrainPicker=!draft.showBrainPicker;
  body.querySelector('input[value="create"]').checked=true;
  updatePicker();
  if(!picker.hidden)pathInput.select();
 });
 pathInput.addEventListener('input',()=>setPath(pathInput.value.trim()));
 updatePicker();
 continueBtn.addEventListener('click',(async()=>{
  if(readonly){await goTo(2);return;}
  var path=draft.brainPaths[draft.brainMode];
  if(!path){
   draft.showBrainPicker=draft.brainMode==='create';
   updatePicker();
   showFeedback(statusEl,'Enter a brain folder path.','err');
   pathInput.focus();
   return;
  }
  continueBtn.closest('fieldset').disabled=true;
  showFeedback(statusEl,'Checking…');
  try{
  var configured=await reqJson('/api/setup',{action:'brain',mode:draft.brainMode,path,});
  if(!alive())return;
  var mountName=configured&&configured.result&&configured.result.name;
  if(mountName&&typeof window.rememberBrain==='function')window.rememberBrain(mountName);
  if(typeof window.loadBrains==='function')await window.loadBrains().catch((()=>{}));
  if(typeof window.refreshStatus==='function')await window.refreshStatus().catch((()=>{}));
  await refreshStateQuietly();
  await goTo(2);
  }catch(error){if(!alive())return;showFeedback(statusEl,error.message||'Could not configure this brain folder.','err');}finally{continueBtn.closest('fieldset').disabled=false;}
 }));
 }
 function renderStep2(body,continueBtn){
 var readonly=state.readonly;
 body.innerHTML=
  '<h2>How should okbrain reach an AI model?</h2>'+
  '<p class="setup-lead">Notes and search work offline. Ask supports all three options. Coding tasks require a provider API key.</p>'+
  (state.brain.exists?'<div><button type="button" id="setup-finish">Finish setup and open Knowledge'+icon('arrow-right')+'</button></div>':'')+
  '<div class="setup-choices">'+
  '<div class="setup-choice">'+
  '<label class="setup-radio"><input type="radio" name="ai-mode" value="key"'+(draft.aiMode==='key'?' checked':'')+'><span>Use a provider API key<small>'+
  (readonly?'You can check keys in read-only mode.':'Continue saves the key on this computer.')+'</small></span></label>'+
  '<div class="setup-inline" id="setup-ai-key-fields">'+
  '<label class="field"><span>Provider</span><select id="setup-ai-provider">'+
  ['openai','anthropic','gemini','openrouter'].map((p=>{return'<option value="'+p+'"'+(draft.aiProvider===p?' selected':'')+'>'+esc(PROVIDER_LABELS[p])+'</option>';})).join('')+'</select></label>'+
  '<label class="field"><span>Key</span><input id="setup-ai-key" type="password" autocomplete="off" placeholder="Paste API key" value="'+esc(draft.aiKey)+'"></label>'+
  '<button type="button" id="setup-check-key">Check key</button>'+
  '</div><div id="setup-key-status" class="setup-feedback" role="status"></div></div>'+
  '<div class="setup-choice">'+
  '<div class="setup-choice-head">'+
  '<label class="setup-radio"><input type="radio" name="ai-mode" value="plan"'+(draft.aiMode==='plan'?' checked':'')+'><span>Use my ChatGPT plan</span></label>'+
  '<button type="button" id="setup-plan-connect"'+(readonly?' disabled':'')+'>'+
  (state.ai.planConnected?'Sign in again':'Sign in with ChatGPT')+'</button>'+
  '</div><div id="setup-plan-status" class="setup-feedback" role="status"></div></div>'+
  '<div class="setup-choice">'+
  '<div class="setup-choice-head">'+
  '<label class="setup-radio"><input type="radio" name="ai-mode" value="local"'+(draft.aiMode==='local'?' checked':'')+'><span>Use a local model</span></label>'+
  '<button type="button" id="setup-probe-local">Find local servers</button></div>'+
  '<div id="setup-local-list" class="setup-inline"></div>'+
  '<div id="setup-local-status" class="setup-feedback" role="status"></div></div>'+
  '</div>';
 var finishBtn=body.querySelector('#setup-finish');
 if(finishBtn)finishBtn.addEventListener('click',()=>finish('#home'));
 var providerSelect=body.querySelector('#setup-ai-provider'),keyInput=body.querySelector('#setup-ai-key'),checkBtn=body.querySelector('#setup-check-key');
 var keyStatus=body.querySelector('#setup-key-status'),planBtn=body.querySelector('#setup-plan-connect'),planStatus=body.querySelector('#setup-plan-status');
 var probeBtn=body.querySelector('#setup-probe-local'),localList=body.querySelector('#setup-local-list'),localStatus=body.querySelector('#setup-local-status');
 if(draft.aiCheckMessage)showFeedback(keyStatus,draft.aiCheckMessage,draft.aiCheckOk?'ok':'err');
 if(state.ai.planConnected)showFeedback(planStatus,'Connected as '+(state.ai.planAccount||'ChatGPT')+'.','ok');
 function syncAiChoice(){
  body.querySelector('#setup-ai-key-fields').hidden=keyStatus.hidden=draft.aiMode!=='key';
  localList.hidden=localStatus.hidden=draft.aiMode!=='local';
 }
 syncAiChoice();
 body.querySelectorAll('input[name="ai-mode"]').forEach((radio=>{radio.addEventListener('change',(()=>{draft.aiMode=radio.value;syncAiChoice();}));}));
 providerSelect.addEventListener('change',()=>{
  draft.aiProvider=providerSelect.value;
  showFeedback(keyStatus,draft.aiKey?'Key cleared for the new provider.':'');
  keyInput.value=draft.aiKey=draft.aiCheckMessage='';
 });
 keyInput.addEventListener('input',()=>{draft.aiKey=keyInput.value;draft.aiCheckMessage='';showFeedback(keyStatus,'');});
 async function runKeyCheck(){
  checkBtn.disabled=providerSelect.disabled=keyInput.disabled=true;
  showFeedback(keyStatus,'Checking…');
  try{
  var res=await reqJson('/api/setup',{action:'check-key',provider:providerSelect.value,key:keyInput.value.trim(),});
  if(!alive())return;
  var outcome=res.result;
  draft.aiCheckOk=Boolean(outcome.ok);
  draft.aiCheckMessage=outcome.message;
  showFeedback(keyStatus,outcome.message,outcome.ok?'ok':'err',outcome.ok?null:runKeyCheck);
  }catch(error){if(!alive())return;draft.aiCheckOk=false;draft.aiCheckMessage=error.message||'Could not check this key.';showFeedback(keyStatus,draft.aiCheckMessage,'err',runKeyCheck);}finally{checkBtn.disabled=providerSelect.disabled=keyInput.disabled=false;}
 }
 checkBtn.addEventListener('click',runKeyCheck);
 planBtn.addEventListener('click',(async()=>{
  draft.aiMode='plan';
  var planRadio=body.querySelector('input[value="plan"]');
  if(planRadio)planRadio.checked=true;
  syncAiChoice();
  planBtn.disabled=true;
  showFeedback(planStatus,'Opening ChatGPT sign-in…');
  try{
  var started=await reqJson('/api/plan/connect',{}),info=started&&started.result;
  if(!alive()||step!==2){if(info&&info.id)void reqJson('/api/plan/sign-in',{id:info.id,cancel:true}).catch((()=>{}));return;}
  if(info&&info.url)window.open(info.url,'_blank','noopener,noreferrer');
  planStatus.className='setup-feedback';
  planStatus.replaceChildren();
  var link=document.createElement('a');
  if(info&&info.url){
  link.href=info.url;
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.textContent='Continue with ChatGPT';
  planStatus.appendChild(link);
  }else{planStatus.appendChild(_el('span',{textContent:'Finish sign-in in the browser tab, then continue.'}));}
  if(info&&info.id){
  var cancelBtn=_el('button',{type:'button',className:'small',textContent:'Cancel sign-in',onclick:()=>{cancelBtn.disabled=true;void reqJson('/api/plan/sign-in',{id:info.id,cancel:true}).catch((()=>{}));}});
  planStatus.appendChild(cancelBtn);
  while(alive()&&step===2&&planStatus.isConnected){
  await new Promise((resolve=>{setTimeout(resolve,1000);}));
  if(!alive()||step!==2||!planStatus.isConnected){void reqJson('/api/plan/sign-in',{id:info.id,cancel:true}).catch((()=>{}));return;}
  var check=await reqJson('/api/plan/sign-in',{id:info.id}),outcome=check&&check.result;
  if(!outcome||outcome.state==='pending')continue;
  if(outcome.state==='done'){
  await refreshStateQuietly();
  if(!alive()||step!==2||!planBtn.isConnected)return;
  planBtn.textContent='Sign in again';
  showFeedback(planStatus,'Connected to your ChatGPT plan.','ok');
  return;
  }
  if(outcome.state==='failed'){showFeedback(planStatus,outcome.error||'ChatGPT sign-in failed.','err');return;}
  showFeedback(planStatus,'Sign-in cancelled.');
  return;
  }
  void reqJson('/api/plan/sign-in',{id:info.id,cancel:true}).catch((()=>{}));
  }
  }catch(error){if(alive()&&planStatus.isConnected)showFeedback(planStatus,error.message||'Could not start ChatGPT sign-in.','err');}finally{if(planBtn.isConnected)planBtn.disabled=readonly;}
 }));
 function renderLocalServers(){
  localList.replaceChildren();
  if(!draft.localServers)return;
  if(!draft.localServers.some(srv=>srv.provider===draft.localProvider))draft.localProvider='';
  if(!draft.localServers.length){showFeedback(localStatus,'No local server responded on Ollama, LM Studio, or llama.cpp ports.');return;}
  showFeedback(localStatus,'Found '+draft.localServers.length+(draft.localServers.length===1?' local server.':' local servers.'),'ok');
  draft.localServers.forEach((srv=>{
  var label=_el('label',{className:'setup-radio'});
  var radio=_el('input',{type:'radio',name:'local-provider',value:srv.provider,checked:draft.localProvider===srv.provider||(!draft.localProvider&&srv===draft.localServers[0])});
  if(radio.checked)draft.localProvider=srv.provider;
  radio.addEventListener('change',(()=>{draft.localProvider=srv.provider;}));
  var text=_el('span',{textContent:srv.label+(srv.models.length?' ('+srv.models.length+' models)':'')});
  label.append(radio,text);
  localList.appendChild(label);
  }));
 }
 if(draft.localServers)renderLocalServers();
 probeBtn.addEventListener('click',(async()=>{
  draft.aiMode='local';
  var localRadio=body.querySelector('input[value="local"]');
  if(localRadio)localRadio.checked=true;
  syncAiChoice();
  probeBtn.disabled=true;
  showFeedback(localStatus,'Checking…');
  try{var res=await reqJson('/api/setup',{action:'probe-local'});if(!alive())return;draft.localServers=res.result.servers||[];renderLocalServers();}catch(error){if(!alive())return;showFeedback(localStatus,error.message||'Could not check local servers.','err');}finally{probeBtn.disabled=false;}
 }));
 continueBtn.addEventListener('click',(async()=>{
  continueBtn.closest('fieldset').disabled=true;
  try{
  if(!readonly&&draft.aiMode==='key'&&keyInput.value.trim()){
  await reqJson('/api/provider-keys',{provider:providerSelect.value,key:keyInput.value.trim()});
  await reqJson('/api/op/init',{provider:providerSelect.value,'no-default-bundle':true});
  draft.aiKey='';
  }else if(!readonly&&draft.aiMode==='local'&&draft.localProvider)await reqJson('/api/op/init',{provider:draft.localProvider,'no-default-bundle':true});
  if(!alive())return;
  await refreshStateQuietly();
  await goTo(3);
  }catch(error){if(!alive())return;showFeedback(draft.aiMode==='local'?localStatus:keyStatus,error.message||'Could not save AI settings.','err');}finally{continueBtn.closest('fieldset').disabled=false;}
 }));
 }
 function renderStep3(body,continueBtn){
 var readonly=state.readonly;
 body.innerHTML=
  '<h2>Connect GitHub</h2>'+
  '<p class="setup-lead">Use a fine-grained token to browse private repositories. You can skip this step for local folders or public URLs.</p>'+
  '<ol class="setup-steps-list">'+
  '<li><a class="link-button" href="'+GITHUB_TOKEN_URL+'" target="_blank" rel="noopener noreferrer">Open the GitHub token page</a></li>'+
  '<li>Choose &ldquo;Only select repositories&rdquo; and set permissions for the actions you need.'+
  '<dl class="setup-perms">'+
  '<dt>Contents</dt><dd>Read for checkout, write to push</dd>'+
  '<dt>Pull requests</dt><dd>Read to browse, write to publish</dd>'+
  '<dt>Metadata</dt><dd>Read (GitHub adds it)</dd>'+
  '<dt>Issues</dt><dd>Read to list issues</dd>'+
  '<dt>Workflows</dt><dd>Write to change workflow files</dd>'+
  '</dl></li>'+
  '<li><div class="row">'+
  '<label class="field"><span>Paste the token</span>'+
  '<input id="setup-github-token" type="password" autocomplete="off" placeholder="github_pat_…" value="'+esc(draft.githubToken)+'"'+(readonly?' disabled':'')+'></label>'+
  '<button type="button" id="setup-check-github"'+(readonly?' disabled':'')+'>Check and save</button>'+
  '</div><div id="setup-github-status" class="setup-feedback" role="status"></div></li>'+
  '</ol><p class="setup-summary">Both <strong>Check and save</strong> and <strong>Continue</strong> save the token on this computer. The agent never receives it.</p>';
 var tokenInput=body.querySelector('#setup-github-token'),checkBtn=body.querySelector('#setup-check-github'),statusEl=body.querySelector('#setup-github-status');
 if(draft.githubMessage)showFeedback(statusEl,draft.githubMessage,draft.githubOk?'ok':'err');
 tokenInput.addEventListener('input',(()=>{draft.githubToken=tokenInput.value;}));
 async function checkAndSaveToken(){
  var raw=tokenInput.value.trim();
  if(!raw){showFeedback(statusEl,'Paste a fine-grained GitHub personal access token.','err');return false;}
  checkBtn.closest('fieldset').disabled=true;
  showFeedback(statusEl,'Checking…');
  try{
  var res=await reqJson('/api/github-token',{action:'save',token:raw});
  if(!alive())return false;
  var info=res.result;
  draft.githubToken='';
  tokenInput.value='';
  draft.githubOk=true;
  draft.repos=info.repositories||null;
  draft.selectedRepo=draft.repoQuery='';
  draft.selectedBranch='main';
  draft.projectTab='github';
  draft.githubMessage='Signed in as @'+info.login+'. '+info.repositoryCount+
  (info.repositoryCount===1?' repository.':' repositories.');
  showFeedback(statusEl,draft.githubMessage,'ok');
  await refreshStateQuietly();
  return true;
  }catch(error){
  if(!alive())return false;
  draft.githubOk=false;
  draft.githubMessage=error.message||'Could not verify this GitHub token.';
  showFeedback(statusEl,draft.githubMessage,'err',checkAndSaveToken);
  return false;
  }finally{checkBtn.closest('fieldset').disabled=false;}
 }
 checkBtn.addEventListener('click',(()=>{void checkAndSaveToken();}));
 continueBtn.addEventListener('click',(async()=>{
  if(!readonly&&tokenInput.value.trim()&&!(await checkAndSaveToken()))return;
  await goTo(4);
 }));
 }
 function renderStep4(body,continueBtn){
 if(state.readonly){
  body.innerHTML='<h2>Coding projects</h2>'+
   '<p class="setup-lead">This brain is read-only. You can open existing projects in Work. To add a project, switch to a writable folder in <a href="#settings/brains">Brain folders</a>.</p>';
  continueBtn.addEventListener('click',()=>goTo(5));
  return;
 }
 body.innerHTML=
  '<h2>Choose a coding project</h2>'+
  '<p class="setup-lead">Work uses a Git repository separate from your notes.</p>'+
  '<div class="setup-tabs" role="tablist" aria-label="Project source">'+
  '<button type="button" role="tab" data-tab="github" id="setup-tab-github" aria-controls="setup-project-panel">From GitHub</button>'+
  '<button type="button" role="tab" data-tab="local" id="setup-tab-local" aria-controls="setup-project-panel">Local folder</button>'+
  '</div>'+
  '<div id="setup-project-panel" role="tabpanel"></div>'+
  '<p class="setup-summary"><span id="setup-checkout-hint">Continue makes a shallow checkout of the selected branch in private app data and adds it to Work. </span>'+
  'The agent asks for consent before its first task in this project.</p>'+
  '<div id="setup-step4-status" class="setup-feedback" role="status"></div>';
 var panel=body.querySelector('#setup-project-panel'),statusEl=body.querySelector('#setup-step4-status');
 panel.addEventListener('input',()=>showFeedback(statusEl,''));
 var tabs=Array.from(body.querySelectorAll('[role="tab"]'));
 tabs.forEach(tab=>{
  tab.addEventListener('click',()=>{if(tab.dataset.tab!==draft.projectTab){draft.projectTab=tab.dataset.tab;renderProjectTab();}});
  tab.addEventListener('keydown',ev=>{
   if(ev.key!=='ArrowLeft'&&ev.key!=='ArrowRight')return;
   ev.preventDefault();
   var other=tabs.find(btn=>btn!==tab);
   other.focus();
   other.click();
  });
 });
 async function loadBranches(repoFullName,selectEl){
  try{
  var res=await reqJson('/api/github-token/branches?repo='+encodeURIComponent(repoFullName));
  if (!alive() || !selectEl.isConnected || draft.selectedRepo !== repoFullName) return;
  var list = res.result.branches;
  if (!list.includes(draft.selectedBranch)) list = [draft.selectedBranch].concat(list);
  selectEl.innerHTML=list.map((branch=>{return'<option value="'+esc(branch)+'"'+(branch===draft.selectedBranch?' selected':'')+'>'+esc(branch)+'</option>';})).join('');
  }catch(_){}
 }
 function renderGitHubTab(){
  if(!state.github.connected){
  panel.innerHTML=
  '<div class="setup-browser">'+
  '<p class="muted">Add a GitHub token to list your repositories, or paste a public repository URL.</p>'+
  '<div class="row"><button type="button" id="setup-goto-github">Add a GitHub token</button></div>'+
  '<label class="field"><span>Public repository URL</span>'+
  '<input id="setup-public-url" type="url" placeholder="https://github.com/owner/repo" value="'+esc(draft.publicUrl)+'"></label>'+
  '<label class="field"><span>Branch</span>'+
  '<input id="setup-public-branch" type="text" value="'+esc(draft.publicBranch)+'" placeholder="main"></label>'+
  '</div>';
  panel.querySelector('#setup-goto-github').addEventListener('click',()=>goTo(3));
  panel.querySelector('#setup-public-url').addEventListener('input',(ev=>{draft.publicUrl=ev.target.value.trim();}));
  panel.querySelector('#setup-public-branch').addEventListener('input',(ev=>{draft.publicBranch=ev.target.value.trim()||'main';}));
  return;
  }
  panel.innerHTML=
  '<div class="setup-browser">'+
  '<input id="setup-repo-search" type="search" aria-label="Search your repositories" placeholder="Search your repositories" value="'+esc(draft.repoQuery)+'">'+
  '<div id="setup-repo-list" class="setup-repo-list"><p class="muted">Loading repositories…</p></div>'+
  '<label class="field"><span>Branch</span><select id="setup-repo-branch"><option value="'+esc(draft.selectedBranch)+'">'+esc(draft.selectedBranch)+'</option></select></label>'+
  '</div>';
  var searchInput=panel.querySelector('#setup-repo-search'),listEl=panel.querySelector('#setup-repo-list'),branchSelect=panel.querySelector('#setup-repo-branch');
  if (draft.selectedRepo) void loadBranches(draft.selectedRepo, branchSelect);
  function drawRepos(){
  listEl.replaceChildren();
  var query=draft.repoQuery.toLowerCase();
  var rows=(draft.repos||[]).filter((repo=>{return!query||repo.fullName.toLowerCase().indexOf(query)!==-1;}));
  if(!rows.length){listEl.appendChild(_el('p',{className:'muted',textContent:'No matching repositories.'}));return;}
  rows.forEach((repo=>{
  var row=_el('label',{className:'setup-folder-row'}),main=_el('span',{className:'setup-folder-main'});
  var radio=_el('input',{type:'radio',name:'setup-repo',value:repo.fullName,checked:draft.selectedRepo===repo.fullName});
  radio.addEventListener('change',(()=>{
  draft.selectedRepo=repo.fullName;
  draft.selectedBranch=repo.defaultBranch||'main';
  branchSelect.innerHTML='<option value="'+esc(draft.selectedBranch)+'">'+esc(draft.selectedBranch)+'</option>';
  void loadBranches(repo.fullName,branchSelect);
  }));
  var nameSpan=_el('span',{textContent:repo.fullName});
  main.append(radio,nameSpan);
  var meta=_el('span',{className:'setup-folder-tag',textContent:relativePushed(repo.pushedAt)});
  row.append(main,meta);
  listEl.appendChild(row);
  }));
  }
  searchInput.addEventListener('input',(()=>{draft.repoQuery=searchInput.value.trim();drawRepos();}));
  branchSelect.addEventListener('change',(()=>{draft.selectedBranch=branchSelect.value;}));
  if(draft.repos)drawRepos();else{
  void reqJson('/api/github-token/repos').then((res=>{if(!alive()||!listEl.isConnected)return;draft.repos=(res.result&&res.result.repositories)||[];drawRepos();}),(error=>{if(!alive()||!listEl.isConnected)return;listEl.innerHTML='<p class="setup-feedback err">'+esc(error.message||'Could not list repositories.')+'</p>';}));
  }
 }
 function renderLocalTab(){
  panel.innerHTML=
  '<div id="setup-project-folders"></div>'+
  '<p class="setup-summary" id="setup-project-selected" role="status">'+
  (draft.localProjectPath?'Selected '+esc(draft.localProjectPath):'Choose a local repository folder.')+'</p>';
  var host=panel.querySelector('#setup-project-folders'),selectedText=panel.querySelector('#setup-project-selected');
  void loadFolderBrowser(host,draft.localProjectPath||'',((selectedPath,displayPath)=>{draft.localProjectPath=selectedPath;selectedText.textContent='Selected '+displayPath;showFeedback(statusEl,'');}),'project');
 }
 function renderProjectTab(){
  tabs.forEach(tab=>{
   var active=tab.dataset.tab===draft.projectTab;
   tab.tabIndex=active?0:-1;
   tab.setAttribute('aria-selected',String(active));
   if(active)panel.setAttribute('aria-labelledby',tab.id);
  });
  showFeedback(statusEl,'');
  body.querySelector('#setup-checkout-hint').hidden=draft.projectTab!=='github';
  if (draft.projectTab === 'github') renderGitHubTab();
  else renderLocalTab();
 }
 renderProjectTab();
 continueBtn.addEventListener('click',(async()=>{
  var repo = panel.querySelector('input[name="setup-repo"]:checked');
  var urlInput = panel.querySelector('#setup-public-url');
  var hasSelection=draft.projectTab==='github'
  ? Boolean(repo || (urlInput && urlInput.value.trim()))
  :Boolean(draft.localProjectPath);
  if(!hasSelection){
   showFeedback(statusEl,'Choose a repository or select Skip to finish without adding one.','err');
   return;
  }
  continueBtn.closest('fieldset').disabled=true;
  showFeedback(statusEl,draft.projectTab==='github'?'Cloning repository and adding project…':'Adding project…');
  try{
  var payload=draft.projectTab==='github'
  ?{
  action:'project',
  source:'github',
  repository: repo ? repo.value : undefined,
  url: urlInput ? urlInput.value.trim() : undefined,
  branch: panel.querySelector(repo ? '#setup-repo-branch' : '#setup-public-branch').value.trim() || 'main',
  approved: true,
  }
  :{action:'project',source:'local',workspace:draft.localProjectPath,};
  var added=await reqJson('/api/setup',payload);
  if(!alive())return;
  if(added.result&&added.result.id)draft.project=added.result;
  await refreshStateQuietly();
  await goTo(5);
  }catch(error){if(!alive())return;showFeedback(statusEl,error.message||'Could not add this project.','err');}finally{continueBtn.closest('fieldset').disabled=false;}
 }));
 }
 function renderStep5(body){
 var project=draft.project||state.project.first;
 var rows=[
  ['Brain folder',state.brain.displayPath],
  ['AI model',state.ai.ready?(PROVIDER_LABELS[state.ai.provider]||state.ai.provider||'Configured'):'Not configured'],
  ['GitHub',state.github.connected?'@'+(state.github.login||'connected'):'Not connected'],
  ['Coding project',project?project.title:'None selected'],
 ];
 body.innerHTML=
  '<h2>You&rsquo;re ready</h2>'+
  '<p class="setup-lead">You can revisit these choices in <a href="#settings/overview">Settings</a>.</p>'+
  '<dl class="setup-summary-list">'+rows.map(([label,value])=>'<dt>'+label+'</dt><dd>'+esc(value)+'</dd>').join('')+'</dl>'+
  '<div class="row">'+
  '<button type="button" id="setup-done-note" class="primary">'+(state.readonly?'Open Knowledge':icon('plus')+'Save a note')+'</button>'+
  '<button type="button" id="setup-done-work">'+icon('terminal')+(state.readonly?'Open Work':'Start a coding task')+'</button>'+
  '</div>';
 body.querySelector('#setup-done-note').addEventListener('click',()=>finish('#home'));
 body.querySelector('#setup-done-work').addEventListener('click',()=>finish(project?'#coding/'+encodeURIComponent(project.id):'#coding'));
 }
 void loadState();
}
window.okbSetup={mount};
}))();
