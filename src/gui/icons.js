/* Single SVG icon helper for okbrain. Avoids Unicode
   fallback font downloads for chrome glyphs. Classic script, zero deps. */
((()=>{
'use strict';
var PATHS={
 note:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4"/>',
 graph:'<circle cx="5" cy="15" r="3"/><circle cx="13" cy="5" r="3"/><circle cx="19" cy="18" r="3"/><path d="m7 13 4-6m4 1 3 7M8 16l8 2"/>',
 review:'<path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m0 2 2 2 5-6"/>',
 inbox:'<path d="m3 13 3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5"/>',
 list:'<path d="M4 6h.1M4 12h.1M4 18h.1M9 6h11M9 12h11M9 18h11"/>',
 link:'<path d="M10 13a4 4 0 0 0 6 0l4-4a4.3 4.3 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4.3 4.3 0 0 0 6 6l2-2"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 edit:'<path d="m4 16 13-13 4 4-13 13-5 1zM14 6l4 4"/>',
 filter:'<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
 tag:'<path d="M3 3h9l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1"/>',
 lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
 sort:'<path d="M7 20V4l-4 4m14-4v16l4-4"/>',
 bookmarks:'<path d="M5 4h14v17l-7-5-7 5z"/>',
 mail:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
 rss:'<path d="M4 4a16 16 0 0 1 16 16M4 10a10 10 0 0 1 10 10"/><circle cx="5" cy="19" r="1"/>',
 home:'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>',
 ask:'<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
 library:'<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>',
 add:'<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
 settings:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
 more:'<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
 moon:'<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
 'sidebar-collapse':'<path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/>',
 'sidebar-expand':'<path d="m6 17 5-5-5-5"/><path d="m13 17 5-5-5-5"/>',
 menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
 close:'<path d="M18 6 6 18M6 6l12 12"/>',
 'chevron-down':'<path d="m6 9 6 6 6-6"/>',
 'chevron-right':'<path d="m9 6 6 6-6 6"/>',
 'arrow-left':'<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
 'arrow-right':'<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
 check:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',
 working:'<path d="M4 12c2-3 4-3 6 0s4 3 6 0 2-3 4 0"/>',
 alert:'<path d="M12 8v5"/><circle cx="12" cy="16.5" r="0.8" fill="currentColor"/><circle cx="12" cy="12" r="9"/>',
 diff:'<path d="M12 4v8M8 8h8M8 18h8"/>',
 pause:'<path d="M9 5v14M15 5v14"/>',
 folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
 branch:'<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="8" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-4 5-12 5"/>',
 terminal:'<path d="m4 7 5 5-5 5"/><path d="M12 17h8"/>',
 'panel-right':'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
 keyboard:'<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
 'arrow-up':'<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
 stop:'<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>',
 archive:'<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>',
 trash:'<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/>',
};
function svg(name,extraClass){
 var body=Object.prototype.hasOwnProperty.call(PATHS,name)?PATHS[name]:'',cls=extraClass?'okb-icon '+extraClass:'okb-icon';
 return'<svg class="'+cls+'" viewBox="0 0 24 24" aria-hidden="true">'+body+'</svg>';
}
function el(name,extraClass){var host=_el('span',{innerHTML:svg(name,extraClass)});return host.firstElementChild;}
// The same three folded pages appear in the wordmark and setup drawing.
function logo(){
 return '<svg class="okb-logo" viewBox="0 0 32 32" aria-hidden="true" fill="currentColor">'+
  '<path d="M1 9 16 1l15 8-15 8zM1 16l4.5-2.4L16 19.2l10.5-5.6L31 16l-15 8zM1 23l4.5-2.4L16 26.2l10.5-5.6L31 23l-15 8z"/>'+
  '<path fill="var(--plane)" d="m11 9 5-2.7L21 9l-5 2.7z"/></svg>';
}
function plates(){
 const sheet='M42 42 119 8l78 34-78 34Z';
 const lines=Array.from({length:17},(_,i)=>{
  const x=i*4,y=i*1.74;
  return '<path d="M'+(50+x)+' '+(42+y)+'l69-30"/>';
 }).join('');
 return '<svg class="okb-plates" viewBox="0 0 240 144" aria-hidden="true" stroke="var(--ink-2)" fill="none" stroke-linejoin="round">'+
  '<path stroke="var(--line-strong)" stroke-dasharray="2 4" d="M42 42v72m155-72v72M119 8v132M20 88l99 44 99-44M20 65l99-44 99 44"/>'+
  '<path fill="var(--plane)" transform="translate(0 52)" d="'+sheet+'"/>'+
  '<path stroke="var(--accent)" fill="var(--sel)" transform="translate(0 26)" d="'+sheet+'"/>'+
  '<path stroke="var(--accent)" transform="translate(0 26)" d="m78 45 43 19m-33-23 43 19m-28-21 38 17"/>'+
  '<path fill="var(--surface)" d="'+sheet+'"/><g stroke-width=".9">'+lines+'</g>'+
  '<path fill="var(--accent)" stroke="var(--surface)" stroke-width="2" d="m90 42 29-13 29 13-29 13Z"/>'+
  '<path stroke="var(--accent)" d="M14 41h10m-5-5v10M210 109h10m-5-5v10M119 130v10m-5-5h10"/></svg>';
}
window.okbIcons={svg,el,logo,plates,names:Object.keys(PATHS),};
}))();
