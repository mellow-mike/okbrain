/* On-demand asset loader for okbrain route groups.
   Injects each group's scripts and stylesheets once, preserving order and letting
   failed loads retry cleanly. Classic script, zero dependencies. */
((()=>{
'use strict';
var GROUPS={
 'knowledge-views':{scripts:['/gui/knowledge-views.js'],ready:()=>Boolean(window.okbKnowledgeViews),},
 markdown:{scripts:['/gui/marked.js'],ready:()=>Boolean(window.marked&&window.marked.Marked),},
 graph:{scripts:['/gui/marked.js','/gui/cytoscape.js','/gui/graph-view.js'],ready:()=>Boolean(window.cytoscape&&window.okbGraphView),},
 work:{styles:['/gui/work.css'],scripts:['/gui/work.js'],ready:()=>Boolean(window.okbWork),},
 'work-more':{styles:['/gui/coding.css'],scripts:['/gui/coding-preview.js','/gui/github.js','/gui/coding-evaluation.js','/gui/coding-standalone.js','/gui/work-more.js'],ready:()=>Boolean(window.okbWorkMore),},
 sources:{scripts:['/gui/notion.js','/gui/live-sources.js'],ready:()=>Boolean(window.okbNotion&&window.okbLiveSources),},
 accounts:{scripts:['/gui/accounts.js'],ready:()=>{return typeof window.renderAccounts==='function';},},
 settings:{scripts:['/gui/settings.js'],ready:()=>typeof window.renderSettings==='function'},
 'settings-connections':{scripts:['/gui/mcp-settings.js'],ready:()=>Boolean(window.okbMcpSettings),},
 'settings-advanced':{scripts:['/gui/advanced-settings.js'],ready:()=>Boolean(window.okbAdvancedSettings),},
 'focused-map':{scripts:['/gui/focused-map.js'],ready:()=>{return typeof window.renderFocusedMap==='function';},},
 computation:{scripts:['/gui/computation.js'],ready:()=>Boolean(window.okbComputation),},
 setup:{styles:['/gui/setup.css'],scripts:['/gui/setup.js'],ready:()=>Boolean(window.okbSetup),},
};
var scriptPromises=Object.create(null),stylePromises=Object.create(null),groupPromises=Object.create(null);
function loadStyle(href){
 if(stylePromises[href])return stylePromises[href];
 var existing=document.querySelector('link[rel="stylesheet"][href="'+href+'"]');
 if(existing){stylePromises[href]=Promise.resolve();return stylePromises[href];}
 var promise=new Promise(((resolve,reject)=>{
 var link=document.createElement('link');
 link.rel='stylesheet';
 link.href=href;
 link.addEventListener('load',(()=>{resolve();}),{once:true});
 link.addEventListener('error',(()=>{link.remove();delete stylePromises[href];reject(new Error('Could not load stylesheet '+href));}),{once:true});
 document.head.appendChild(link);
 }));
 stylePromises[href]=promise;
 return promise;
}
function loadScript(src){
 if(scriptPromises[src])return scriptPromises[src];
 var existing=document.querySelector('script[src="'+src+'"]');
 if(existing&&existing.dataset.okbLoaded!=='pending'){scriptPromises[src]=Promise.resolve();return scriptPromises[src];}
 var promise=new Promise(((resolve,reject)=>{
 var script=document.createElement('script');
 script.src=src;
 script.async=false;
 script.dataset.okbLoaded='pending';
 script.addEventListener('load',(()=>{script.dataset.okbLoaded='done';resolve();}),{once:true});
 script.addEventListener('error',(()=>{script.remove();delete scriptPromises[src];reject(new Error('Could not load script '+src));}),{once:true});
 document.body.appendChild(script);
 }));
 scriptPromises[src]=promise;
 return promise;
}
function loadGroup(name){
 var spec=GROUPS[name];
 if(!spec)return Promise.reject(new Error('Unknown asset group: '+name));
 if(spec.ready&&spec.ready()&&(!spec.styles||spec.styles.every((href=>Boolean(stylePromises[href])))))return Promise.resolve();
 if(groupPromises[name])return groupPromises[name];
 var styleTask=Promise.all((spec.styles||[]).map(loadStyle));
 var scriptTask=(spec.scripts||[]).reduce(((chain,src)=>chain.then((()=>loadScript(src)))),Promise.resolve());
 var promise=Promise.all([styleTask,scriptTask]).then((()=>undefined),(error=>{delete groupPromises[name];throw error;}));
 groupPromises[name]=promise;
 return promise;
}
function ensure(names){var list=Array.isArray(names)?names:[names];return Promise.all(list.map(loadGroup)).then((()=>undefined));}
function isLoaded(name){var spec=GROUPS[name];return Boolean(spec&&spec.ready&&spec.ready());}
function renderError(container,onRetry){
 if(!container)return;
 container.innerHTML='';
 var box=_el('div',{className:'shell-load-error',_a:[['role','alert']]}),msg=_el('p',{textContent:"Couldn't load this view."});
 var btn=_el('button',{type:'button',textContent:'Try again',onclick:()=>{if(typeof onRetry==='function')onRetry();}});
 box.append(msg,btn);
 container.appendChild(box);
}
window.okbLoader={groups:Object.keys(GROUPS),ensure,isLoaded,renderError,};
}))();
