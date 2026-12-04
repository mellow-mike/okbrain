// okbrain GUI: a vanilla single-page app over the local API. No build step,
// no framework — served as-is by api.ts and embedded into the compiled
// binary via Bun text imports. Every data access goes through /api/op/* (the
// ops contract) or one of the small server routes (status, brain mounts,
// bookmarklet, personal source uploads); this file is presentation only. Rendering helpers shared
// with the static viewer come from render.js (window.okbRender); theme,
// motion and the graph palette from the design system's okb.js (window.Okb).

'use strict';

var TOKEN = window.OKB_TOKEN;
var R = window.okbRender;
var esc = R.esc;
var view = document.getElementById('view');
var STATUS = null; // /api/status for the selected brain
var BRAIN = '';
try { BRAIN = localStorage.getItem('okb-gui-brain') || ''; } catch (e) {}

// ---- transport ----------------------------------------------------------

function headers(extra) {
  var h = { 'x-okb-token': TOKEN };
  if (BRAIN) h['x-okb-brain'] = BRAIN;
  return Object.assign(h, extra || {});
}

async function api(op, params) {
  var res = await fetch('/api/op/' + op, {
    method: 'POST',
    headers: headers({ 'content-type': 'application/json' }),
    body: JSON.stringify(params || {}),
  });
  var body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body.result;
}

async function get(path, scoped) {
  var res = await fetch(path, { headers: scoped === false ? { 'x-okb-token': TOKEN } : headers(), cache: 'no-store' });
  var body = await res.json();
  if (!res.ok) {
    var error = new Error(body.error || res.statusText);
    error.code = body.code;
    throw error;
  }
  return body;
}

// Hand generated text to the browser's download flow. The Mac app answers the
// same request with a native save panel, so the newest object URL stays alive
// until the next save replaces it.
var savedFileUrl = '';
function saveFile(name, text, type) {
  if (savedFileUrl) URL.revokeObjectURL(savedFileUrl);
  savedFileUrl = URL.createObjectURL(new Blob([text], { type: type }));
  var link = document.createElement('a');
  link.href = savedFileUrl;
  link.download = name;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

// ---- small renderers ------------------------------------------------------

function errorBox(e) {
  return '<div class="error">' + esc(e && e.message ? e.message : e) + '</div>';
}
function tile(label, value, cls) {
  return '<div class="tile' + (cls ? ' ' + cls : '') + '"><div class="num">' + esc(value) +
    '</div><div class="lbl">' + esc(label) + '</div></div>';
}
function conceptHref(id) { return '#concept/' + encodeURIComponent(id); }
function editHref(id) { return '#edit/' + encodeURIComponent(id); }
function graphHref(id) { return '#graph/' + encodeURIComponent(id); }
function conceptLink(id, title) {
  return '<a href="' + conceptHref(id) + '">' + esc(title || id) + '</a>';
}
function chips(tags) {
  return (tags || []).map(function (t) { return '<span class="chip">' + esc(t) + '</span>'; }).join(' ');
}
function browseHref(type, tag) {
  if (tag === null) return type ? '#browse/' + encodeURIComponent(type) : '#browse';
  var filters = new URLSearchParams({ tag: tag });
  if (type) filters.set('type', type);
  return '#browse?' + filters.toString();
}
function tagLabel(tag) { return tag.trim() ? tag : '(blank tag)'; }
function tagLinks(tags, type) {
  return tags.map(function (tag) {
    var label = tagLabel(tag);
    return '<a class="chip tag-link" href="' + esc(browseHref(type, tag)) + '" aria-label="' +
      esc('Browse notes tagged ' + label) + '">' + esc(label) + '</a>';
  }).join(' ');
}
function dateOf(iso) { return iso ? esc(String(iso).slice(0, 10)) : '—'; }
function badges(s) { return '<span class="badges">' + R.badges(s) + '</span>'; }
function basename(p) { return String(p || '').split(/[\\/]/).filter(Boolean).pop() || p; }
function jsonNotice(r) { return '<div class="notice">' + esc(JSON.stringify(r, null, 2)) + '</div>'; }

// Concept types in sorted order: type i owns graph slot i+1 (its nodes,
// legend row and type chips); the ninth type onward shares graph-other.
// Refreshed by every view that lists the whole bundle.
var TYPES = [];
function typeName(t) { return t || '(untyped)'; }
function setTypes(types) {
  var seen = {};
  types.forEach(function (t) { seen[typeName(t)] = true; });
  TYPES = Object.keys(seen).sort();
}
function slotOf(t) {
  var i = TYPES.indexOf(typeName(t));
  return i < 0 ? null : i < 8 ? 'graph-' + (i + 1) : 'graph-other';
}
function typeChip(t, count) {
  var slot = slotOf(t);
  return '<span class="chip">' + (slot ? '<span class="swatch" style="background:var(--' + slot + ')"></span>' : '') +
    esc(typeName(t)) + (count === undefined ? '' : ' ' + esc(count)) + '</span>';
}

/** A live "verb…" line in the element with this id (still on screen). */
function working(id, verb) {
  var el = document.getElementById(id);
  if (el) Okb.working(el, verb);
}
/** App-level work (index, embed, sync, ask…) waves the wordmark until it settles. */
async function appWork(p) {
  Okb.busy(true);
  try { return await p; } finally { Okb.busy(false); }
}

async function buildLocalIndex(brain) {
  await appWork(api('index', {}));
  if (BRAIN === brain) await refreshStatus();
}
/** File a card away once its act is recorded; an emptied list says so. */
async function fileAway(card, kind, empty) {
  var list = card.parentNode;
  await Okb.fileAway(card, kind);
  if (!list.querySelector('.card')) list.innerHTML = '<div class="empty">' + empty + '</div>';
}
/** Stat-tile figures by label, so a redraw can flash the ones that changed. */
function figures(el) {
  var f = {};
  el.querySelectorAll('.tile').forEach(function (t) { f[t.querySelector('.lbl').textContent] = t.querySelector('.num').textContent; });
  return f;
}
function flashChanged(el, before) {
  el.querySelectorAll('.tile').forEach(function (t) {
    var was = before[t.querySelector('.lbl').textContent];
    if (was !== undefined && was !== t.querySelector('.num').textContent) Okb.flash(t);
  });
}

/** Render a markdown body into `el` with internal links routed to the reader. */
function renderBody(el, md, baseId) {
  el.innerHTML = R.renderMarkdown(md);
  R.wireLinks(el, { baseId: baseId, hrefFor: conceptHref });
}

// ---- theme ---------------------------------------------------------------

// Okb.theme restored the saved choice before first paint (index.html). The
// toggle changes the theme at once. The button and canvas colours (a mounted
// graph) follow the attribute, whoever changes it.
var themeBtn = document.getElementById('theme');
var activeGraph = null;
function themeChanged() {
  var dark = Okb.theme.get() === 'dark';
  themeBtn.innerHTML = okbIcon(dark ? 'sun' : 'moon');
  themeBtn.setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme');
  themeBtn.title = dark ? 'Use light theme' : 'Use dark theme';
  activeGraph?.repaint();
}
themeChanged();
new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
themeBtn.addEventListener('click', function () { okbShell.toggleTheme(); });

// ---- shell: status, brains, quick search ------------------------------------

function rememberBrain(name) {
  BRAIN = name;
  try {
    if (name) localStorage.setItem('okb-gui-brain', name);
    else localStorage.removeItem('okb-gui-brain');
  } catch (err) {}
}

/** The status footer. A recording usability session shows on every view and links to its controls. */
/** One derived store in the footer: a filled dot when it is built, a hollow one when it is not. */
function cacheState(built, word, name) {
  var state = built ? 'built' : 'not built';
  return '<span class="state" title="' + name + ' ' + state + '"><span class="dot' + (built ? ' on' : '') +
    '" role="img" aria-label="' + state + '"></span>' + word + '</span>';
}

function paintStatus() {
  document.getElementById('nav-brain').textContent = STATUS.brain || basename(STATUS.bundle);
  document.getElementById('nav-status').innerHTML =
    (STATUS.usabilityRecording ? '<div><a class="recording" href="#settings/usability"><span class="dot rec"></span>Recording usability session</a></div>' : '') +
    '<div>' + cacheState(STATUS.hasIndex, 'index', 'Search index') + cacheState(STATUS.hasVectors, 'vectors', 'Vector index') + '</div>' +
    '<div>okb ' + esc(STATUS.version) + ' · OKF ' + esc(STATUS.okfVersion) +
    (STATUS.readonly ? ' · <span class="chip warn">read-only</span>' : '') + '</div>';
}

var statusCheckedAt = 0;
/** `keep` leaves the last known status in place when the check itself fails. */
async function refreshStatus(keep) {
  var el = document.getElementById('nav-status');
  var selected = BRAIN;
  statusCheckedAt = Date.now();
  try {
    var status = await get('/api/status');
    if (selected !== BRAIN) return;
    STATUS = status;
    paintStatus();
  } catch (e) {
    if (selected !== BRAIN || keep === true) return;
    if (selected && e.code === 'unknown_brain') {
      rememberBrain('');
      await loadBrains().catch(function () {});
      return refreshStatus();
    }
    STATUS = null;
    el.innerHTML = '<span class="error">' + esc(e.message) + '</span>';
  }
}

// A session can start or stop from the CLI, and an index can be built there,
// while the app sits in the background. Catch up when the person comes back.
function refreshStatusOnReturn() {
  if (document.visibilityState === 'visible' && Date.now() - statusCheckedAt > 5000) void refreshStatus(true);
}
window.addEventListener('focus', refreshStatusOnReturn);
document.addEventListener('visibilitychange', refreshStatusOnReturn);

async function loadBrains() {
  var sel = document.getElementById('brain');
  try {
    var r = await get('/api/brains', false);
    if (BRAIN && !r.brains.some(function (mount) { return mount.name === BRAIN && mount.exists; }))
      rememberBrain('');
    sel.innerHTML = '<option value="">served bundle</option>' + r.brains.map(function (b) {
      return '<option value="' + esc(b.name) + '"' + (b.name === BRAIN ? ' selected' : '') + (b.exists ? '' : ' disabled') + '>' +
        esc(b.name) + (b.readonly ? ' (read-only)' : '') + (b.exists ? '' : ' (missing)') + '</option>';
    }).join('');
    sel.hidden = !r.brains.length;
    return r;
  } catch (e) {
    sel.hidden = true;
    throw e;
  }
}
document.getElementById('brain').addEventListener('change', function (e) {
  rememberBrain(e.target.value);
  refreshStatus().then(route);
});

document.getElementById('qs').addEventListener('submit', function (e) {
  e.preventDefault();
  var q = document.getElementById('qs-in').value.trim();
  if (q) location.hash = '#search/' + encodeURIComponent(q);
});

// ---- router -------------------------------------------------------------

// Work, the graph, source connections, accounts, the focused map, and setup
// load their scripts the first time their route opens (okbLoad in shell.js).
var routes = {
  coding: (arg, seq) => needs('work', seq, () => window.okbCoding.mount(view, arg, () => stale(seq), STATUS?.readonly === true)),
  home: renderHome, browse: renderBrowse, concept: renderConcept, edit: renderEdit,
  editor: renderEdit, graph: (arg, seq) => needs('graph', seq, () => renderGraph(arg, seq)), search: renderSearch, ask: renderAsk,
  accounts: (arg, seq) => needs('accounts', seq, () => renderAccounts(arg, seq)),
  'ask-plan': (arg, seq) => needs('accounts', seq, () => renderPlanAsk(arg, seq)),
  map: (arg, seq) => needs('map', seq, () => renderFocusedMap(arg, seq)),
  add: renderAdd, sources: (arg, seq) => needs('sources', seq, () => renderSources(arg, seq)),
  review: renderReview, inbox: renderInbox, 'inbox-file': renderInboxFiling, claims: renderClaims,
  stats: renderStats, settings: renderSettings,
  setup: (arg, seq) => needs('setup', seq, () => window.okbSetup.mount(view, arg, () => stale(seq))),
};

/**
 * Run `render` once `module` has loaded. The first visit shows a short
 * loading line; a failed load shows why, with Try again.
 */
function needs(module, seq, render) {
  if (okbLoad.loaded(module)) return render();
  view.innerHTML = '<p class="view-loading" role="status">Loading…</p>';
  return okbLoad(module).then(function () {
    if (!stale(seq)) return render();
  }, function (error) {
    if (stale(seq)) return;
    view.innerHTML = '<div class="view-load-failed"><h2>Couldn’t load this view</h2>' + errorBox(error) +
      '<button type="button" class="primary">Try again</button></div>';
    view.querySelector('.view-load-failed button').addEventListener('click', function () { route(); });
  });
}

/** Mount part of a view once `module` has loaded, with a retry in place if it fails. */
function mountWhenLoaded(module, el, seq, mount) {
  if (okbLoad.loaded(module)) return mount();
  Okb.working(el, 'loading');
  okbLoad(module).then(function () {
    if (!stale(seq) && el.isConnected) mount();
  }, function (error) {
    if (stale(seq) || !el.isConnected) return;
    el.innerHTML = errorBox(error) + '<button type="button" class="small">Try again</button>';
    el.querySelector('button').addEventListener('click', function () { mountWhenLoaded(module, el, seq, mount); });
  });
}

function mapHref(id) { return '#map/' + encodeURIComponent(id); }

// The tab and window title for each route. The reader replaces it with the note's own title.
var VIEW_TITLES = {
  home: 'Home', browse: 'Library', concept: 'Note', edit: 'Edit concept', editor: 'New concept', graph: 'Graph', search: 'Search',
  ask: 'Ask', 'ask-plan': 'Ask with ChatGPT', accounts: 'Accounts', map: 'Focused map', add: 'Add', sources: 'Sources',
  review: 'Review', inbox: 'Inbox', 'inbox-file': 'File inbox note', claims: 'Claims', coding: 'Work', stats: 'Activity', settings: 'Settings',
  setup: 'Set up okbrain',
};

var DIR_MARK = { out: '→', in: '←', both: '↔' };

// Every render gets a generation number; async work checks `stale(seq)` after
// each await so a render abandoned by navigation never touches the new view.
var gen = 0;
var activeAsk = null;
function stale(seq) { return seq !== gen; }
function setHtml(id, html) {
  var el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

// How the reader was reached, for an opt-in usability session: which kind of
// list a note link was followed from (`data-via` on the list) and the note's
// position there (`data-rank` on its row). Nothing else about the link is sent.
var arrival = null;
view.addEventListener('click', function (e) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  var a = e.target.closest('a[href^="#concept/"], a[href^="#edit/"]');
  if (!a) return;
  var source = a.closest('[data-via]');
  var ranked = source && a.closest('[data-rank]');
  arrival = { href: a.getAttribute('href'), via: source ? source.getAttribute('data-via') : 'link',
    rank: ranked && source.contains(ranked) ? Number(ranked.getAttribute('data-rank')) : 0 };
});
/** `read_concept` params for the note being opened. A reload in place counts as direct. */
function openParams(id) {
  var params = { id: id };
  if (arrival) {
    params.via = arrival.via;
    if (arrival.rank >= 1) params.rank = arrival.rank;
  }
  arrival = null;
  return params;
}

// Each route renders at once. #view fades in over at most 150 ms in CSS
// (none under reduced motion), so input is never held.
function route() {
  activeAsk?.abort();
  activeAsk = null;
  var h = location.hash.slice(1) || 'home';
  var slash = h.indexOf('/');
  var filteredBrowse = h.startsWith('browse?');
  var name = filteredBrowse ? 'browse' : slash < 0 ? h : h.slice(0, slash);
  var arg = null;
  try {
    if (filteredBrowse) arg = new URLSearchParams(h.slice('browse?'.length));
    else if (slash >= 0) arg = decodeURIComponent(h.slice(slash + 1));
  }
  catch (error) { name = 'home'; }
  if (!Object.hasOwn(routes, name)) name = 'home';
  var fn = routes[name];
  var seq = ++gen;
  if (arrival && arrival.href !== location.hash) arrival = null;
  activeGraph?.destroy();
  activeGraph = null;
  okbShell.setRoute(name, arg);
  document.title = VIEW_TITLES[name] ? VIEW_TITLES[name] + ' · okbrain' : 'okbrain';
  view.className = name === 'graph' ? 'bare' : name === 'coding' ? 'workspace-view'
    : ['ask', 'ask-plan', 'browse'].includes(name) ? 'knowledge-view' : name === 'setup' ? 'setup-view' : '';
  view.dataset.turn = view.dataset.turn === 'a' ? 'b' : 'a';
  view.scrollTop = 0;
  window.okbKnowledge.mountSidebar(name, () => !stale(seq));
  return Promise.resolve(fn(arg, seq));
}
window.addEventListener('hashchange', route);
document.querySelector('.skip-link').addEventListener('click', function (event) {
  event.preventDefault();
  view.focus();
});

// ---- shared panels ------------------------------------------------------

// Link suggestions for `id`; `act` decides what a row's button does
// (accept = write via link_accept; insert = editor-local, no write).
async function loadSuggestions(el, id, act, actLabel) {
  Okb.working(el, 'suggesting');
  try {
    var ss = await api('link_suggest', { id: id });
    el.innerHTML = ss.length
      ? ss.map(function (s) {
          return '<div class="row suggestion" data-target="' + esc(s.id) + '">' +
            '<button class="small" data-act="' + act + '">' + actLabel + '</button>' +
            '<span>' + conceptLink(s.id, s.title) +
            ' <span class="muted">(' + s.score.toFixed(2) + '; ' + esc(s.reasons.join('; ')) + ')</span></span></div>';
        }).join('')
      : '<span class="muted">no suggestions</span>';
  } catch (e) { el.innerHTML = errorBox(e); }
}

async function acceptSuggestion(btn, conceptId) {
  var target = btn.closest('.suggestion').getAttribute('data-target');
  btn.disabled = true;
  try {
    var r = await api('link_accept', { id: conceptId, target: target });
    btn.textContent = r.added ? 'linked ✓' : 'already linked';
  } catch (e) {
    btn.textContent = 'failed';
    btn.title = e.message;
  }
}

/** Card action buttons shared by review/inbox/home lists. */
function cardActions(id, extra) {
  return '<div class="row">' + (extra || '') +
    '<a href="' + conceptHref(id) + '" class="link-button small">Open</a>' +
    '<button class="small" data-act="suggest">Suggest links</button>' +
    '<a href="' + graphHref(id) + '" class="link-button small">Graph</a></div>' +
    '<div class="suggest"></div>';
}

/** Delegated click handling for cards: suggest/accept plus custom acts via `handle(act, id, card)`. */
function wireCards(listEl, handle) {
  listEl.addEventListener('click', async function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    var card = btn.closest('[data-id]');
    var id = card.getAttribute('data-id');
    var act = btn.getAttribute('data-act');
    if (act === 'suggest') { loadSuggestions(card.querySelector('.suggest'), id, 'accept', 'Link'); return; }
    if (act === 'accept') { acceptSuggestion(btn, id); return; }
    btn.disabled = true;
    try { await handle(act, id, card); }
    catch (err) { btn.disabled = false; listEl.insertAdjacentHTML('afterbegin', errorBox(err)); }
  });
}

// ---- home ----------------------------------------------------------------

async function mountBrainStarter(panel, seq) {
  try {
    var templates = await api('brain_templates', {});
    if (stale(seq) || panel.hidden || !templates.length) return;
    panel.innerHTML = '<form class="card stack"><h3>Start with a template</h3>' +
      '<label class="field"><span>Starter template</span><select name="template" required>' +
      '<option value="">Choose a starter</option>' + templates.map(function (template) {
        return '<option value="' + esc(template.name) + '">' + esc(template.title) + '</option>';
      }).join('') + '</select></label><div data-template-preview aria-live="polite"></div>' +
      '<div class="row"><button type="submit" disabled>Create starter guide</button><span role="status"></span></div></form>';
    var form = panel.querySelector('form');
    var select = form.elements.template;
    var submit = form.querySelector('button');
    var preview = form.querySelector('[data-template-preview]');
    var message = form.querySelector('[role="status"]');
    select.addEventListener('change', function () {
      var template = templates.find(function (option) { return option.name === select.value; });
      submit.disabled = !template;
      message.textContent = '';
      preview.innerHTML = template
        ? '<p class="muted">' + esc(template.description) + ' This adds one editable Markdown guide.</p>' + chips(template.tags)
        : '';
    });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (!select.value || submit.disabled) return;
      select.disabled = submit.disabled = true;
      Okb.working(message, 'creating guide');
      var brain = BRAIN;
      try {
        var result = await api('init', { template: select.value, 'no-default-bundle': true });
        if (!stale(seq) && BRAIN === brain) location.hash = conceptHref(result.starter.id);
      } catch (error) {
        if (!stale(seq)) message.innerHTML = errorBox(error);
      } finally { select.disabled = submit.disabled = false; }
    });
  } catch (error) {
    if (!stale(seq) && !panel.hidden) panel.innerHTML = errorBox(error);
  }
}

async function renderHome(_arg, seq) {
  var brain = BRAIN;
  var name = STATUS ? (STATUS.brain || basename(STATUS.bundle)) : 'your brain';
  var readonly = STATUS && STATUS.readonly;
  view.innerHTML =
    '<div class="stack wide"><h2 class="display">' + esc(name) + '</h2>' +
    '<div id="h-index"></div><div id="h-tiles"></div><section id="h-starter" hidden></section>' +
    (readonly ? '' : '<form id="h-cap" class="card stack"><label class="field"><span>Quick note</span>' +
    '<textarea rows="2" id="h-cap-text" placeholder="Capture a thought…" required></textarea></label>' +
    '<div class="row"><button class="primary">Capture</button><span id="h-cap-msg" class="muted" role="status"></span></div></form>') +
    '<div class="split"><div><h3>Worth another look</h3><div id="h-review" class="list" data-via="review"></div></div>' +
    '<div><h3>Inbox</h3><div id="h-inbox" class="list" data-via="browse"></div></div>' +
    '<div><h3>Recently changed</h3><div id="h-recent" data-via="browse"></div></div></div>' +
    '<h3>Health</h3><div class="row"><button id="h-doctor">Check conformance</button>' +
    '<a href="#stats" class="link-button">Stats</a><a href="#settings" class="link-button">Settings</a></div>' +
    '<div id="h-doctor-out"></div></div>';

  if (STATUS && !STATUS.hasIndex) {
    if (readonly) document.getElementById('h-index').innerHTML =
      '<div class="notice">This read-only brain has no local search index. <a href="#browse">Browse its notes</a>.</div>';
    else document.getElementById('h-index').innerHTML =
      '<section class="card start-panel" aria-labelledby="h-start"><h3 id="h-start">Get started</h3>' +
      '<p>Capture a quick note or import a source. Build the local index to search, map, and review your notes offline.</p>' +
      '<div class="row"><a href="#sources">Import a source</a>' +
      '<button id="h-build" class="primary small" type="button">Enable search and review</button></div><div id="h-build-out" role="status"></div></section>';
  }
  if (document.getElementById('h-build')) {
    document.getElementById('h-build').addEventListener('click', async function () {
      if (stale(seq) || BRAIN !== brain) return;
      this.disabled = true;
      working('h-build-out', 'building the local index');
      try {
        await buildLocalIndex(brain);
        if (!stale(seq) && BRAIN === brain) {
          var ready = route();
          var nextSeq = gen;
          await ready;
          if (stale(nextSeq) || BRAIN !== brain) return;
          var summary = document.getElementById('h-index');
          if (summary) {
            summary.innerHTML = '<p role="status">Local index ready. <a href="#search">Search notes</a> · <a href="#review">Open review queue</a></p>';
            summary.querySelector('a').focus();
          }
        }
      } catch (e) {
        if (!stale(seq) && BRAIN === brain) setHtml('h-build-out', errorBox(e));
        this.disabled = false;
      }
    });
  }

  var capture = document.getElementById('h-cap');
  if (capture) capture.addEventListener('submit', async function (e) {
    e.preventDefault();
    var text = document.getElementById('h-cap-text').value.trim();
    if (!text) return;
    var msg = document.getElementById('h-cap-msg');
    var submit = capture.querySelector('button');
    submit.disabled = true;
    Okb.working(msg, 'capturing');
    try {
      var r = await api('capture', { text: text });
      if (stale(seq)) return;
      document.getElementById('h-cap-text').value = '';
      msg.innerHTML = 'Note saved. ' + conceptLink(r.id, 'Open saved note') + ' · <a href="#inbox">Open inbox</a>';
      msg.querySelector('a').focus();
      loadInboxPreview();
      loadTiles();
      loadRecent();
    } catch (err) { msg.innerHTML = errorBox(err); }
    finally { submit.disabled = false; }
  });

  async function loadTiles() {
    var el = document.getElementById('h-tiles');
    try {
      var s = await api('stats', {});
      var q = await api('review_queue', {});
      var reviewed = s.byTrust['human-reviewed'];
      var before = figures(el);
      el.innerHTML = '<div class="tiles">' +
        tile('Concepts', s.concepts) + tile('Links', s.edges) +
        tile('Review due', q.length, q.length ? 'alert' : '') +
        tile('Inbox', s.inbox, s.inbox ? 'alert' : '') +
        tile('Orphans', s.orphans) +
        tile('Past stale_after', s.expired, s.expired ? 'alert' : '') +
        tile('Drafts', s.byStatus.draft) +
        tile('Human-reviewed', s.concepts ? Math.round((100 * reviewed) / s.concepts) + '%' : '—', 'good') + '</div>';
      flashChanged(el, before);
    } catch (e) { el.innerHTML = ''; }
  }

  async function loadReviewPreview() {
    var el = document.getElementById('h-review');
    try {
      var q = await api('review_queue', {});
      el.innerHTML = q.length
        ? q.map(function (it, i) {
            return '<div class="card compact" data-id="' + esc(it.id) + '" data-rank="' + (i + 1) + '"><div class="title">' +
              conceptLink(it.id, it.title) + '</div><div class="why">' + esc(it.reasons.join('; ')) + '</div>' +
              '<div class="row">' + reviewClaimLink(it) + '<button class="small" data-act="done" title="records a verified event by you">Reviewed ✓</button>' +
              '<button class="small" data-act="snooze">Snooze</button></div></div>';
          }).join('')
        : '<div class="empty">Nothing needs review.</div>';
      Okb.enter(el);
    } catch (e) { el.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  wireCards(document.getElementById('h-review'), async function (act, id, card) {
    await api(act === 'done' ? 'review_done' : 'review_snooze', { id: id });
    await fileAway(card, act === 'done' ? 'done' : 'snooze', 'Nothing needs review.');
    if (!stale(seq)) loadTiles();
  });

  async function loadInboxPreview(first) {
    var el = document.getElementById('h-inbox');
    try {
      var rows = await api('inbox_list', {});
      el.innerHTML = rows.length
        ? rows.slice(0, 6).map(function (r, i) {
            return '<div class="card compact" data-id="' + esc(r.id) + '" data-rank="' + (i + 1) + '"><div class="title">' +
              conceptLink(r.id, r.title) + '</div><div class="row"><button class="small" data-act="read">Mark read</button></div></div>';
          }).join('') + (rows.length > 6 ? '<p class="muted"><a href="#inbox">' + (rows.length - 6) + ' more…</a></p>' : '')
        : '<div class="empty">Inbox is empty.</div>';
      if (first) Okb.enter(el);
    } catch (e) { el.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  wireCards(document.getElementById('h-inbox'), async function (act, id, card) {
    await api('inbox_read', { id: id });
    await Okb.fileAway(card, 'done');
    if (stale(seq)) return;
    loadInboxPreview();
    loadTiles();
  });

  async function loadRecent() {
    var el = document.getElementById('h-recent');
    try {
      var rows = await api('list_concepts', { detail: true });
      if (stale(seq)) return;
      var starter = document.getElementById('h-starter');
      starter.hidden = !!readonly || rows.length > 0;
      if (!starter.hidden && !starter.hasChildNodes()) mountBrainStarter(starter, seq);
      setTypes(rows.map(function (r) { return r.type; }));
      rows.sort(function (a, b) { return (b.updated || '') < (a.updated || '') ? -1 : 1; });
      el.innerHTML = rows.length
        ? '<table class="tbl">' + rows.slice(0, 8).map(function (r, i) {
            return '<tr data-rank="' + (i + 1) + '"><td>' + conceptLink(r.id, r.title) + '<br>' + badges(r) + '</td>' +
              '<td class="nowrap muted">' + dateOf(r.updated) + '</td></tr>';
          }).join('') + '</table>' + (rows.length > 8 ? '<p class="muted"><a href="#browse">browse all ' + rows.length + '…</a></p>' : '')
        : '<div class="empty">No notes yet.' + (readonly ? '' : ' Capture one above or <a href="#sources">import conversations</a>.') + '</div>';
    } catch (e) { el.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }

  document.getElementById('h-doctor').addEventListener('click', async function () {
    var out = document.getElementById('h-doctor-out');
    Okb.working(out, 'checking');
    try { out.innerHTML = doctorSummary(await api('doctor', {})); }
    catch (e) { out.innerHTML = errorBox(e); }
  });

  if (STATUS && STATUS.hasIndex) {
    loadTiles();
    loadReviewPreview();
  } else {
    setHtml('h-review', '<div class="empty">Review suggestions appear once this brain is indexed.</div>');
  }
  loadInboxPreview(true);
  loadRecent();
}

function doctorSummary(r) {
  var sig = r.signals;
  var head = (r.ok ? '✓ conformant' : 'not conformant') + ' — ' + r.concepts + ' concepts, ' +
    r.errors + ' errors, ' + r.warnings + ' warnings · okf_version ' + (r.okfVersion || 'undeclared') +
    '\ntrust: ' + sig.trust['human-reviewed'] + ' human-reviewed, ' + sig.trust['machine-confirmed'] +
    ' machine-confirmed, ' + sig.trust.unverified + ' unverified · status: ' + sig.status.draft + ' draft, ' +
    sig.status.deprecated + ' deprecated · ' + sig.stale + ' past stale_after · ' + sig.legacy + ' still v0.1';
  var lines = r.findings.slice(0, 60).map(function (f) {
    return (f.severity === 'error' ? 'ERROR ' : 'warn  ') + f.path + '  ' + f.message + ' [' + f.check + ']';
  });
  if (r.findings.length > 60) lines.push('… ' + (r.findings.length - 60) + ' more');
  return '<div class="notice">' + esc(head + (lines.length ? '\n\n' + lines.join('\n') : '')) + '</div>' +
    (sig.legacy ? '<p class="muted">v0.1 leftovers can be migrated in <a href="#settings/maintenance">Settings → Maintenance → Upgrade</a>.</p>' : '');
}

// ---- browse --------------------------------------------------------------

async function renderBrowse(filters, seq) {
  var initialType = filters instanceof URLSearchParams ? filters.get('type') : filters;
  var initialTag = filters instanceof URLSearchParams ? filters.get('tag') : null;
  view.innerHTML =
    '<div class="stack library-workspace"><header class="knowledge-main-header"><div><h2>Library</h2>' +
    '<p class="muted">' + esc(STATUS?.brain || basename(STATUS?.bundle) || 'Current brain') + '</p></div><div class="row">' +
    '<button class="small" type="button" data-knowledge-drawer>Conversations</button><a href="#add">Add notes</a></div></header>' +
    '<div class="toolbar"><input id="b-q" type="search" aria-label="Filter title, ID, or tags" placeholder="Filter title / id / tags…">' +
    '<select id="b-type" aria-label="Type"><option value="">all types</option></select>' +
    '<select id="b-tag" aria-label="Tag"><option value="">Any tag</option></select>' +
    '<select id="b-status" aria-label="Status"><option value="">any status</option><option>draft</option><option>stable</option><option>deprecated</option></select>' +
    '<select id="b-sort" aria-label="Sort by"><option value="updated">newest first</option><option value="title">title</option><option value="type">type</option></select>' +
    '<label class="row">Maximum rows <input id="b-limit" type="number" min="1" step="1" placeholder="All"></label>' +
    '<label class="row"><input id="b-ids" type="checkbox"> IDs only</label>' +
    '<span id="b-count" class="muted right"></span></div><div id="b-out" data-via="browse"></div></div>';
  window.okbKnowledge.attachSidebarDrawer(view.querySelector('[data-knowledge-drawer]'));
  var out = document.getElementById('b-out');
  Okb.working(out, 'loading');
  var rows;
  try { rows = await api('list_concepts', { detail: true }); }
  catch (e) { out.innerHTML = errorBox(e); return; }
  if (stale(seq)) return;
  setTypes(rows.map(function (r) { return r.type; }));
  var types = [];
  rows.forEach(function (r) { if (types.indexOf(r.type) < 0) types.push(r.type); });
  if (initialType && types.indexOf(initialType) < 0) types.push(initialType);
  types.sort();
  var typeSel = document.getElementById('b-type');
  types.forEach(function (t) {
    var o = document.createElement('option');
    o.value = t;
    o.textContent = t || '(untyped)';
    typeSel.appendChild(o);
  });
  if (initialType) typeSel.value = initialType;
  var query = document.getElementById('b-q');
  var tagSel = document.getElementById('b-tag');
  var statusSel = document.getElementById('b-status');
  var sortSel = document.getElementById('b-sort');
  var limit = document.getElementById('b-limit');
  var idsOnly = document.getElementById('b-ids');
  var tags = Array.from(new Set(rows.flatMap(function (r) { return r.tags; })));
  if (initialTag !== null && !tags.includes(initialTag)) tags.push(initialTag);
  tags.sort(function (a, b) { return a.localeCompare(b); });
  tags.forEach(function (tag) { tagSel.add(new Option(tagLabel(tag), tag)); });
  if (initialTag !== null) tagSel.selectedIndex = tags.indexOf(initialTag) + 1;
  function selectedTag() { return tagSel.selectedIndex > 0 ? tagSel.value : null; }
  function draw() {
    var q = query.value.trim().toLowerCase();
    var type = typeSel.value, status = statusSel.value;
    var tag = selectedTag();
    var sort = sortSel.value;
    var list = rows.filter(function (r) {
      if (type && r.type !== type) return false;
      if (tag !== null && !r.tags.includes(tag)) return false;
      if (status && r.status !== status) return false;
      if (q && (r.id + ' ' + r.title + ' ' + r.tags.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    list.sort(function (a, b) {
      if (sort === 'title') return (a.title || a.id).localeCompare(b.title || b.id);
      if (sort === 'type') return a.type.localeCompare(b.type) || a.id.localeCompare(b.id);
      return (b.updated || '') < (a.updated || '') ? -1 : (b.updated || '') > (a.updated || '') ? 1 : a.id.localeCompare(b.id);
    });
    var max = limit.valueAsNumber;
    if (Number.isSafeInteger(max) && max > 0) list = list.slice(0, max);
    document.getElementById('b-count').textContent = list.length + ' of ' + rows.length;
    if (idsOnly.checked && list.length) {
      out.innerHTML = '<ul class="plain">' + list.map(function (r, i) {
        return '<li data-rank="' + (i + 1) + '"><code>' + conceptLink(r.id) + '</code></li>';
      }).join('') + '</ul>';
      return;
    }
    out.innerHTML = list.length
      ? '<table class="tbl"><thead><tr><th>Concept</th><th>Type</th><th>Signals</th><th>Updated</th><th>Tags</th></tr></thead><tbody>' +
        list.map(function (r, i) {
          return '<tr data-rank="' + (i + 1) + '"><td>' + conceptLink(r.id, r.title) + '<br><code>' + esc(r.id) + '</code>' +
            (r.description ? '<div class="muted">' + esc(r.description) + '</div>' : '') + '</td>' +
            '<td>' + typeChip(r.type) + '</td><td>' + badges(r) + '</td>' +
            '<td class="nowrap muted">' + dateOf(r.updated) + '</td><td>' + tagLinks(r.tags, type) + '</td></tr>';
        }).join('') + '</tbody></table>'
      : '<div class="empty">No concepts match.</div>';
  }
  query.addEventListener('input', draw);
  statusSel.addEventListener('change', draw);
  sortSel.addEventListener('change', draw);
  limit.addEventListener('input', draw);
  idsOnly.addEventListener('change', draw);
  function changeFilters() {
    var href = browseHref(typeSel.value, selectedTag());
    if (location.hash !== href) history.replaceState(null, '', href);
    draw();
  }
  typeSel.addEventListener('change', changeFilters);
  tagSel.addEventListener('change', changeFilters);
  draw();
  Okb.enter(out.querySelector('tbody'));
  if (initialTag !== null && (document.activeElement === document.body || document.activeElement === view)) tagSel.focus();
}

// ---- concept (reader) ----------------------------------------------------

function mountMarkdownSource(container, raw) {
  container.innerHTML = '<details class="card note-source"><summary>View Markdown source</summary>' +
    '<textarea aria-label="Markdown source" rows="10" wrap="off" readonly spellcheck="false"></textarea>' +
    '<div class="row"><button class="small" type="button">Copy Markdown</button><span class="muted" role="status"></span></div></details>';
  var source = container.querySelector('textarea');
  var status = container.querySelector('[role="status"]');
  source.value = raw;
  container.querySelector('button').addEventListener('click', async function () {
    try {
      await navigator.clipboard.writeText(raw);
      status.textContent = 'Markdown copied.';
    } catch {
      if (!source.isConnected) return;
      source.focus();
      source.select();
      status.textContent = 'Use your copy shortcut to copy the selected Markdown.';
    }
  });
}

/** The reader; `was` (the trust tier before an act) stamps a tier that just changed. */
async function renderConcept(id, seq, was) {
  if (!id) { location.hash = '#browse'; return; }
  var c;
  try { c = await api('read_concept', openParams(id)); }
  catch (e) { if (!stale(seq)) view.innerHTML = errorBox(e); return; }
  if (stale(seq)) return;
  var fm = c.frontmatter, s = c.signals;
  document.title = (typeof fm.title === 'string' && fm.title.trim() ? fm.title : id) + ' · okbrain';
  if (fm.type === 'forwarding' && typeof fm.filed_to === 'string') {
    view.innerHTML = '<div class="stack"><h2>' + esc(fm.title || id) + '</h2>' +
      '<p>This capture was filed at ' + conceptLink(fm.filed_to) + '.</p><div id="c-source"></div></div>';
    mountMarkdownSource(view.querySelector('#c-source'), c.raw);
    return;
  }
  var tags = Array.isArray(fm.tags) ? fm.tags.filter(function (tag) { return typeof tag === 'string'; }) :
    (typeof fm.tags === 'string' && fm.tags.trim() ? [fm.tags] : []);
  var inInbox = tags.indexOf('inbox') >= 0;
  var verified = Array.isArray(fm.verified) ? fm.verified : (fm.verified ? [fm.verified] : []);
  var sources = Array.isArray(fm.sources) ? fm.sources : (fm.sources ? [fm.sources] : []);
  var isComputation = String(fm.type || '').toLowerCase() === 'attested computation';

  var meta = '<dl class="kv">';
  if (fm.resource) meta += '<dt>Resource</dt><dd>' + R.resourceLink(fm.resource) + '</dd>';
  if (tags.length) meta += '<dt>Tags</dt><dd>' + tagLinks(tags) + '</dd>';
  meta += '<dt>Generated</dt><dd>' + R.actorLine(fm.generated) + (fm.timestamp && !fm.generated ? ' <span class="muted">(v0.1 timestamp ' + esc(fm.timestamp) + ')</span>' : '') + '</dd>';
  meta += '<dt>Verified</dt><dd>' + (verified.length ? verified.map(R.actorLine).join('<br>') : '<span class="muted">never</span>') + '</dd>';
  if (fm.stale_after) meta += '<dt>Stale after</dt><dd>' + esc(fm.stale_after) + '</dd>';
  if (c.localUsage) {
    var uses = c.localUsage.note;
    meta += '<dt>Local usage</dt><dd>' + esc(uses.opens) + ' ' + (uses.opens === 1 ? 'open' : 'opens') + ' · ' +
      esc(uses.citations) + ' Ask ' + (uses.citations === 1 ? 'citation' : 'citations') +
      '<br><span class="muted">' + esc(uses.usage_window.from.slice(0, 10) + ' to ' + uses.usage_window.to.slice(0, 10)) + '</span></dd>';
  }
  meta += '<dt>Sources</dt><dd id="c-sources"></dd>';
  if (isComputation) {
    meta += '<dt>Runtime</dt><dd>' + esc(fm.runtime || '(missing — required)') + '</dd>';
    if (fm.parameters) meta += '<dt>Parameters</dt><dd><code>' + esc(JSON.stringify(fm.parameters)) + '</code></dd>';
    if (fm.computation) meta += '<dt>Computation</dt><dd>' + esc(fm.computation) + '</dd>';
    if (fm.executor) meta += '<dt>Executor</dt><dd>' + esc(fm.executor.resource || JSON.stringify(fm.executor)) + '</dd>';
    if (fm.attester) meta += '<dt>Attester</dt><dd>' + esc(fm.attester.resource || JSON.stringify(fm.attester)) + '</dd>';
  }
  if (fm.type === 'claim') {
    meta += '<dt>Confidence</dt><dd>' + esc(fm.confidence) + '%' + (fm.resolve_by ? ' · resolve by ' + esc(fm.resolve_by) : '') +
      (fm.outcome ? ' · <strong>' + esc(fm.outcome) + '</strong>' : ' · open') + '</dd>';
  }
  meta += '</dl>';

  view.innerHTML =
    '<div class="concept-layout"><div>' +
    '<div class="concept-head"><h2>' + esc(fm.title || id) + '</h2>' +
    (fm.description ? '<p class="lead">' + esc(fm.description) + '</p>' : '') +
    '<div class="meta">' + typeChip(fm.type) + '<code>' + esc(id) + '</code>' + badges({ status: s.status, trust: s.trust, stale: s.stale, staleAfter: fm.stale_after }) + '</div>' +
    '<div class="row" id="c-actions">' +
    '<a href="' + editHref(id) + '" class="link-button primary small">Edit</a>' +
    '<button class="small" data-act="verify" title="records a verified event by you">Verified ✓</button>' +
    (inInbox ? '<button class="small" data-act="read">Mark read</button>' : '') +
    (inInbox ? inboxFileLink(id) : '') +
    '<button class="small" data-act="suggest">Suggest links</button>' +
    '<a href="' + graphHref(id) + '" class="link-button small">Graph</a>' +
    '<a href="' + mapHref(id) + '" class="link-button small">Focused map</a>' +
    (s.status === 'deprecated'
      ? '<button class="small" data-act="restore">Restore (stable)</button>'
      : '<button class="small" data-act="deprecate">Deprecate</button>') +
    '<button class="small danger" data-act="delete">Delete</button>' +
    '<span id="c-msg" class="muted"></span></div></div>' +
    '<div id="c-suggest"></div>' +
    '<div id="c-source"></div>' +
    '<div class="concept-body md" id="c-body"></div>' +
    (isComputation ? '<section id="c-computation"></section>' : '') + '</div>' +
    '<aside class="concept-side"><div class="card">' + meta + '</div>' +
    '<div class="card" id="c-links"></div></aside></div>';

  renderBody(document.getElementById('c-body'), c.body, id);
  mountMarkdownSource(view.querySelector('#c-source'), c.raw);
  var sourceList = view.querySelector('#c-sources');
  function renderSources(ids) {
    sourceList.innerHTML = R.sourcesList(sources, c.localUsage?.sources, {
      baseId: id, hrefFor: conceptHref, known: function (target) { return ids.has(target); },
    });
  }
  renderSources(new Set());
  if (sources.some(function (source) { return R.sourceNoteCandidates(source?.resource ?? source, id); })) {
    api('list_concepts', {}).then(function (ids) {
      if (!stale(seq) && sourceList.isConnected) renderSources(new Set(ids));
    }).catch(function () {
      if (!stale(seq) && sourceList.isConnected) {
        var status = document.createElement('span');
        status.className = 'muted';
        status.setAttribute('role', 'status');
        status.textContent = 'Internal source links are unavailable. Reopen this note to retry.';
        sourceList.appendChild(status);
      }
    });
  }
  if (isComputation) mountWhenLoaded('computation', document.getElementById('c-computation'), seq, function () {
    window.okbComputation.mount(document.getElementById('c-computation'), {
      id: id, frontmatter: fm, readonly: STATUS?.readonly === true, api: api,
      detached: function () { return stale(seq); }, reload: function () { renderConcept(id, seq, s.trust); },
    });
  });
  if (was && was !== s.trust) Okb.stamp(view.querySelector('.concept-head .badge.trust-' + s.trust));

  document.getElementById('c-actions').addEventListener('click', async function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    var msg = document.getElementById('c-msg');
    if (act === 'suggest') { loadSuggestions(document.getElementById('c-suggest'), id, 'accept', 'Link'); return; }
    if (act === 'delete' && !confirm('Delete ' + id + '? The file is removed from the bundle (git history keeps it if you sync).')) return;
    btn.disabled = true;
    try {
      if (act === 'verify') { await api('review_done', { id: id }); if (!stale(seq)) renderConcept(id, seq, s.trust); }
      else if (act === 'read') { await api('inbox_read', { id: id }); if (!stale(seq)) renderConcept(id, seq); }
      else if (act === 'deprecate') { await api('write_concept', { id: id, status: 'deprecated' }); if (!stale(seq)) renderConcept(id, seq); }
      else if (act === 'restore') { await api('write_concept', { id: id, status: 'stable' }); if (!stale(seq)) renderConcept(id, seq); }
      else if (act === 'delete') { await api('delete_concept', { id: id }); location.hash = '#browse'; }
    } catch (err) { btn.disabled = false; msg.innerHTML = errorBox(err); }
  });
  document.getElementById('c-suggest').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act="accept"]');
    if (btn) acceptSuggestion(btn, id);
  });

  var linksEl = document.getElementById('c-links');
  if (STATUS && !STATUS.hasIndex) {
    linksEl.innerHTML = '<span class="muted">Links to / cited by need a search index — build one on <a href="#home">Home</a>.</span>';
    return;
  }
  linksEl.innerHTML = '<form class="stack"><label class="field"><span>Neighborhood depth</span>' +
    '<input name="depth" type="number" min="0" placeholder="1"></label>' +
    '<div class="row"><button class="small">Show links</button></div></form><div aria-live="polite" id="c-link-results"></div>';
  var linksForm = linksEl.querySelector('form');
  var linksButton = linksForm.querySelector('button');
  var linksResult = linksEl.querySelector('#c-link-results');
  function linkList(notes) {
    return notes.length ? '<ul class="plain">' + notes.map(function (note) {
      return '<li>' + conceptLink(note.id, note.title) + '</li>';
    }).join('') + '</ul>' : '<span class="muted">none</span>';
  }
  async function loadLinks() {
    if (linksButton.disabled) return;
    var depth = linksForm.elements.depth.valueAsNumber;
    var params = { id: id };
    if (Number.isFinite(depth)) params.depth = depth;
    linksButton.disabled = true;
    Okb.working(linksResult, 'loading links');
    try {
      var neighbors = await api('graph_neighbors', params);
      if (stale(seq)) return;
      var out = neighbors.filter(function (note) { return note.dir === 'out' || note.dir === 'both'; });
      var back = neighbors.filter(function (note) { return note.dir === 'in' || note.dir === 'both'; });
      var farther = new Map();
      neighbors.forEach(function (note) {
        if (note.depth <= 1) return;
        if (!farther.has(note.depth)) farther.set(note.depth, []);
        farther.get(note.depth).push(note);
      });
      linksResult.innerHTML = '<h3>Links to (' + out.length + ')</h3>' + linkList(out) +
        '<h3>Cited by (' + back.length + ')</h3>' + linkList(back) +
        Array.from(farther, function (group) {
          return '<h3>' + esc(group[0]) + ' hops away</h3>' + linkList(group[1]);
        }).join('');
    } catch (error) {
      if (!stale(seq)) linksResult.innerHTML = errorBox(error);
    } finally { linksButton.disabled = false; }
  }
  linksForm.addEventListener('submit', function (event) { event.preventDefault(); void loadLinks(); });
  await loadLinks();
}

// ---- edit ---------------------------------------------------------------

function field(name, label, value, placeholder, type) {
  return '<label class="field"><span>' + label + '</span><input id="ed-' + name +
    '" type="' + (type || 'text') + '" value="' + esc(value || '') + '" placeholder="' + esc(placeholder || '') + '"></label>';
}

/** ISO instant ⇄ <input type=datetime-local> (browser-local wall time). */
function isoToLocal(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  var pad = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function localToIso(v) {
  if (!v) return '';
  var d = new Date(v);
  return isNaN(d.getTime()) ? v : d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

async function renderEdit(id, seq) {
  var fm = {}, body = '', exists = false;
  if (id) {
    try {
      var c = await api('read_concept', openParams(id));
      fm = c.frontmatter;
      body = c.body;
      exists = true;
    } catch (e) { if (!stale(seq)) view.innerHTML = errorBox(e); return; }
    if (stale(seq)) return;
  }
  var tags = Array.isArray(fm.tags) ? fm.tags.join(', ') : (fm.tags || '');
  var privateNote = fm.db_only === true || String(id || '').toLowerCase().split('/').slice(0, -1).includes('db_only');
  var sources = Array.isArray(fm.sources) ? fm.sources : (fm.sources ? [fm.sources] : []);
  var statusOpts = ['stable', 'draft', 'deprecated'].map(function (s) {
    return '<option' + ((fm.status || 'stable') === s ? ' selected' : '') + '>' + s + '</option>';
  }).join('');

  view.innerHTML =
    '<div class="stack"><h2>' + (exists ? 'Edit concept' : 'New concept') + '</h2>' +
    '<form id="edf" class="stack">' +
    field('id', 'Id' + (exists ? '' : ' (optional — derived from type + title)'), id, 'notes/my-note') +
    '<div class="grid">' + field('type', 'Type', fm.type, 'note') + field('title', 'Title', fm.title, '') + '</div>' +
    field('description', 'Description', fm.description, 'one sentence') +
    '<div class="grid">' + field('tags', 'Tags (comma-separated)', tags, '') + field('resource', 'Resource (URI)', fm.resource, '') + '</div>' +
    '<div class="grid"><label class="field"><span>Status</span><select id="ed-status">' + statusOpts + '</select></label>' +
    field('stale-after', 'Stale after', isoToLocal(fm.stale_after), '', 'datetime-local') + '</div>' +
    '<div class="field"><span>Sources (provenance)</span><div class="sources-editor" id="ed-sources"></div>' +
    '<div class="row"><button type="button" class="small" id="ed-addsrc">Add source</button>' +
    '<span class="muted">attribute claims in the body with [^id]</span></div></div>' +
    '<label class="field"><span>Body (markdown; links normalize on save)</span>' +
    '<textarea id="ed-body" rows="18"></textarea></label>' +
    (!exists && !STATUS?.readonly ? '<label class="row"><input id="ed-private" type="checkbox"> Keep this note private</label>' : '') +
    '<div class="row">' +
    '<button class="primary">Save</button>' +
    '<select id="ed-linkpick" aria-label="Insert a link to a note"><option value="">insert link to…</option></select>' +
    (exists ? '<button type="button" id="ed-suggest">Suggest links</button>' : '') +
    (exists ? '<a href="' + conceptHref(id) + '" class="link-button">Cancel</a>' : '') +
    '<span id="ed-msg" class="muted"></span></div>' +
    (exists ? '<p class="muted">generated: ' + R.actorLine(fm.generated) + ' · verified: ' +
      (Array.isArray(fm.verified) ? fm.verified.length : fm.verified ? 1 : 0) + ' event(s)</p>' : '') +
    '</form>' + (exists && !STATUS?.readonly ? '<section class="card stack"><h3>Note privacy</h3>' +
      (privateNote ? '<p>Private to this brain by default.</p>' : '<p>Keep an unpublished note out of Git sync and shared exports.</p>' +
        '<div><button id="ed-keep-private" type="button">Keep note private</button></div><p id="ed-private-status" role="status"></p>') +
      '</section>' : '') + '<div id="ed-sugg"></div></div>';
  document.getElementById('ed-body').value = body;
  if (exists) document.getElementById('ed-id').readOnly = true;
  var protect = document.getElementById('ed-keep-private');
  if (protect) protect.addEventListener('click', async function () {
    if (!confirm('Keep this note private in this brain? Git history will stay as it is.')) return;
    protect.disabled = true;
    var status = document.getElementById('ed-private-status');
    try {
      await api('keep_private', { id: id });
      if (!stale(seq)) { protect.hidden = true; status.textContent = 'Private to this brain by default.'; }
    } catch (error) {
      if (!stale(seq)) status.innerHTML = errorBox(error);
      protect.disabled = false;
    }
  });

  var srcEl = document.getElementById('ed-sources');
  var originalSources = new Map();
  function addSource(original) {
    var s = typeof original === 'string' ? { resource: original } : original || {};
    srcEl.insertAdjacentHTML('beforeend',
      '<div class="srow"><input aria-label="Source ID" placeholder="id" value="' + esc(s.id || '') + '" data-k="id">' +
      '<input aria-label="Source resource" placeholder="resource (URL, /path.md, or scope)" value="' + esc(s.resource || '') + '" data-k="resource">' +
      '<input aria-label="Source title" placeholder="title" value="' + esc(s.title || '') + '" data-k="title">' +
      '<input aria-label="Source author" placeholder="author (actor)" value="' + esc(s.author || '') + '" data-k="author">' +
      '<button type="button" class="small" data-del title="remove" aria-label="remove source">✕</button></div>');
    if (original !== undefined) {
      var row = srcEl.lastElementChild;
      var values = Array.from(row.querySelectorAll('input'), function (input) { return input.value.trim(); });
      originalSources.set(row, { source: s, values: values });
    }
  }
  sources.forEach(addSource);
  document.getElementById('ed-addsrc').addEventListener('click', function () { addSource(); });
  srcEl.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-del]');
    if (b) b.closest('.srow').remove();
  });
  function collectSources() {
    var retained = 0;
    var changed = false;
    var entries = [];
    srcEl.querySelectorAll('.srow').forEach(function (row) {
      var original = originalSources.get(row);
      if (original) retained++;
      var source = { ...original?.source };
      row.querySelectorAll('input').forEach(function (input, index) {
        var value = input.value.trim();
        if (value === (original?.values[index] ?? '')) return;
        var key = input.dataset.k;
        if (value) source[key] = value;
        else delete source[key];
        if (original) changed = true;
      });
      if (typeof source.resource !== 'string' || !source.resource.trim()) return;
      entries.push(source);
      if (!original) changed = true;
    });
    // Ordinary edits leave even legacy source forms to the portable writer.
    if (changed || retained !== originalSources.size) return JSON.stringify(entries);
  }

  var bodyEl = document.getElementById('ed-body');
  var resourceEl = document.getElementById('ed-resource');
  var initialResource = resourceEl.value;
  var msgEl = document.getElementById('ed-msg');
  function insertAtCursor(text) {
    var st = bodyEl.selectionStart || 0;
    bodyEl.value = bodyEl.value.slice(0, st) + text + bodyEl.value.slice(bodyEl.selectionEnd || st);
    bodyEl.focus();
    bodyEl.selectionStart = bodyEl.selectionEnd = st + text.length;
  }

  // Concept-id link autocomplete: pick a concept, get a normalized link.
  api('list_concepts', {}).then(function (ids) {
    var pick = document.getElementById('ed-linkpick');
    if (!pick || stale(seq)) return;
    ids.forEach(function (cid) {
      var o = document.createElement('option');
      o.value = cid;
      o.textContent = cid;
      pick.appendChild(o);
    });
    pick.addEventListener('change', function () {
      if (!pick.value) return;
      insertAtCursor('[' + pick.value.split('/').pop() + '](/' + pick.value + '.md)');
      pick.value = '';
    });
  }).catch(function () {});

  if (exists) {
    var suggEl = document.getElementById('ed-sugg');
    document.getElementById('ed-suggest').addEventListener('click', function () {
      loadSuggestions(suggEl, id, 'insert', 'Insert');
    });
    // Inserting is editor-local: the link lands in the textarea and becomes
    // real (and normalized) only when the user saves.
    suggEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act="insert"]');
      if (!btn) return;
      var target = btn.closest('.suggestion').getAttribute('data-target');
      insertAtCursor('[' + target.split('/').pop() + '](/' + target + '.md)');
      btn.textContent = 'inserted ✓';
    });
  }

  document.getElementById('edf').addEventListener('submit', async function (e) {
    e.preventDefault();
    var val = function (n) { return document.getElementById('ed-' + n).value.trim(); };
    var params = { body: bodyEl.value, tags: val('tags'), status: val('status') };
    ['type', 'title', 'description'].forEach(function (n) { if (val(n)) params[n] = val(n); });
    if (resourceEl.value !== initialResource) params.resource = resourceEl.value.trim();
    var sa = localToIso(val('stale-after'));
    params['stale-after'] = sa;
    var sourceUpdates = collectSources();
    if (sourceUpdates !== undefined) params.sources = sourceUpdates;
    Okb.working(msgEl, 'saving');
    try {
      var r;
      if (document.getElementById('ed-private')?.checked) {
        if (!val('id')) throw new Error('Enter a concept ID to create a private note.');
        params.private = true;
      }
      if (val('id')) { params.id = val('id'); r = await api('write_concept', params); }
      else {
        // No id: derive it from type + title (the `new` op), which refuses to clobber.
        if (!params.type || !params.title || !params.description) throw new Error('type, title and description are required');
        delete params['stale-after'];
        delete params.sources;
        r = await api('new_concept', params);
        if (sa || sourceUpdates !== undefined) await api('write_concept', { id: r.id, 'stale-after': sa, sources: sourceUpdates });
      }
      msgEl.textContent = (r.noop ? 'unchanged ' : r.created ? 'created ' : 'updated ') + r.id;
      location.hash = conceptHref(r.id).slice(1);
    } catch (err) {
      msgEl.textContent = '';
      view.querySelector('.stack').insertAdjacentHTML('afterbegin', errorBox(err));
    }
  });
}

// ---- graph view ---------------------------------------------------------

async function renderGraph(focusId, seq) {
  view.innerHTML =
    '<div id="gwrap"><div id="gmain">' +
    '<div id="gbar"><input id="gsearch" type="search" aria-label="Filter the graph by title, ID, or tags" placeholder="Filter title / id / tags…">' +
    '<select id="glayout" aria-label="Graph layout"><option value="cose">cose</option><option value="concentric">concentric</option>' +
    '<option value="breadthfirst">breadth-first</option><option value="circle">circle</option><option value="grid">grid</option></select>' +
    '<button id="gfit">Fit</button><span id="gstats" class="muted"></span></div>' +
    '<div id="gcy"></div><div id="glegend"></div></div>' +
    '<div id="gdetail" data-via="map"><p class="empty">Select a node to see its details.</p></div></div>';
  var g;
  // Node labels are canvas text in Literata, and a canvas never loads a face itself.
  try { g = (await Promise.all([api('graph_data', {}), document.fonts.load('9px Literata')]))[0]; }
  catch (e) { if (!stale(seq)) { view.className = ''; view.innerHTML = errorBox(e); } return; }
  if (stale(seq)) return;

  setTypes(g.nodes.map(function (note) { return note.type; }));
  document.getElementById('gstats').textContent = g.nodes.length + ' concepts · ' + g.edges.length + ' links';
  activeGraph = window.okbGraphView.mount(g, {
    canvas: document.getElementById('gcy'),
    detail: document.getElementById('gdetail'),
    filters: document.getElementById('glegend'),
    search: document.getElementById('gsearch'),
    layout: document.getElementById('glayout'),
    fit: document.getElementById('gfit'),
  }, {
    descriptionClass: 'why',
    metadataClass: 'kv',
    actions: function (note) {
      return '<div class="row"><a href="' + conceptHref(note.id) + '" class="link-button small">Open</a>' +
        (STATUS?.readonly ? '' : '<a href="' + editHref(note.id) + '" class="link-button small">Edit</a>') + '</div>';
    },
  });
  if (focusId) activeGraph.focus(focusId);
}

// ---- search view --------------------------------------------------------

function renderSearch(initialQ, seq) {
  var brain = BRAIN;
  var bundle = STATUS?.bundle;
  var hash = location.hash;
  var readonly = STATUS?.readonly === true;
  var needsIndex = STATUS?.hasIndex === false;
  if (readonly && needsIndex) {
    view.innerHTML = '<div class="stack"><h2>Search</h2><p class="notice">This read-only brain has no local search index. ' +
      '<a href="#browse">Browse its notes</a>.</p></div>';
    return;
  }
  view.innerHTML =
    '<div class="stack"><h2>Search</h2>' +
    '<form id="sf" class="stack">' +
    '<label class="field"><span>Search notes</span><input id="sq" type="search" placeholder="Search by keyword…" required></label>' +
    '<div class="row"><button class="primary">' + (needsIndex ? 'Build index and search' : 'Search') + '</button>' +
    '<label><input id="s-semantic" type="checkbox"> Use configured semantic retrieval</label>' +
    '<label class="field"><span>Retrieval profile</span>' +
    '<select id="s-profile"><option value="">Configured default</option><option>lean</option>' +
    '<option>balanced</option><option>max</option></select></label>' +
    '<label class="field"><span>Maximum results</span><input id="s-limit" type="number" value="20" min="1" required></label></div></form>' +
    '<p id="s-index-help" class="muted"' + (needsIndex ? '' : ' hidden') + '>Build a local index to search this brain’s notes.</p>' +
    '<div id="sout" class="list" data-via="search" aria-live="polite" tabindex="-1"></div></div>';
  var form = document.getElementById('sf');
  var submit = form.querySelector('button');
  var indexHelp = document.getElementById('s-index-help');
  var out = document.getElementById('sout');
  var qEl = document.getElementById('sq');
  var semantic = document.getElementById('s-semantic');
  var profile = document.getElementById('s-profile');
  var limit = document.getElementById('s-limit');
  var busy = false;
  function current() { return !stale(seq) && brain === BRAIN && hash === location.hash; }
  function focusStayed() {
    return document.activeElement === document.body || form.contains(document.activeElement);
  }
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var q = qEl.value.trim();
    if (!q || busy || !current()) return;
    var params = { query: q, 'keyword-only': !semantic.checked, limit: limit.valueAsNumber };
    if (profile.value) params.profile = profile.value;
    var building = needsIndex;
    var restoreFocus = building && form.contains(document.activeElement);
    var controls = building ? Array.from(form.elements) : [submit];
    busy = true;
    controls.forEach(function (control) { control.disabled = true; });
    try {
      if (building) {
        Okb.working(out, 'building the local index');
        await buildLocalIndex(brain);
        if (!current()) return;
        if (STATUS && bundle !== STATUS.bundle) throw new Error('The selected brain changed. Open Search again to search it.');
        if (!STATUS?.hasIndex) throw new Error('The local index is unavailable. Check the search cache in Settings and try again.');
        needsIndex = false;
        submit.textContent = 'Search';
        indexHelp.hidden = true;
      }
      Okb.working(out, 'searching');
      var hits = await api('search', params);
      if (!current()) return;
      out.innerHTML = hits.length
        ? hits.map(function (h, i) {
            return '<div class="card" data-rank="' + (i + 1) + '"><div class="title">' + conceptLink(h.id, h.title) +
              ' <span class="muted">(' + h.score.toFixed(3) + ')</span></div>' +
              '<div class="why"><code>' + esc(h.id) + '</code> · ' + chips(h.sources) + '</div>' +
              (h.description ? '<div class="why">' + esc(h.description) + '</div>' : '') +
              (h.keywordExcerpt?.length ? '<div class="muted search-excerpt">' + h.keywordExcerpt.map(function (part) {
                return part.match ? '<mark>' + esc(part.text) + '</mark>' : esc(part.text);
              }).join('') + '</div>' : h.snippet ? '<div class="muted">' + esc(h.snippet.slice(0, 240)) + '…</div>' : '') +
              '<div class="row"><a href="' + conceptHref(h.id) + '" class="link-button small">Open</a>' +
              (readonly ? '' : '<a href="' + editHref(h.id) + '" class="link-button small">Edit</a>') +
              '<a href="' + mapHref(h.id) + '" class="link-button small">Focused map</a></div></div>';
          }).join('')
        : '<div class="empty">No hits.</div>';
      Okb.enter(out);
      if (restoreFocus && focusStayed()) (out.querySelector('.title a') || out).focus();
    } catch (err) {
      if (current()) out.innerHTML = errorBox(err);
    } finally {
      busy = false;
      controls.forEach(function (control) { control.disabled = false; });
      if (current() && restoreFocus && focusStayed()) submit.focus();
    }
  });
  if (initialQ) {
    qEl.value = initialQ;
    if (!needsIndex) form.requestSubmit();
  }
}

// ---- ask view -----------------------------------------------------------

function citationLinks(citations) {
  return citations.map(function (c) {
    return '<span class="chip">' + conceptLink(c.id, c.title) + ' · <a href="' + graphHref(c.id) + '">graph</a></span>';
  }).join(' ');
}

function answerInspector(id) {
  return '<div class="answer-inspector-slot"><aside class="answer-inspector" aria-label="Answer sources"><details open>' +
    '<summary>Sources <small data-source-count></small></summary>' +
    '<div id="' + id + '" class="stack"><p class="muted">Sources appear here when an answer cites a note.</p></div></details></aside></div>';
}

function showAnswerSources(parent, citations, current) {
  var total = parent.closest('.answer-inspector')?.querySelector('[data-source-count]');
  if (total) total.textContent = citations.length ? citations.length + ' cited' : '';
  parent.replaceChildren();
  if (!citations.length) {
    parent.textContent = 'No notes were cited.';
    return;
  }
  for (const [index, citation] of citations.entries()) {
    var item = document.createElement('div');
    item.className = 'answer-source';
    item.dataset.knowledgeSource = citation.id;
    item.innerHTML = '<div class="row"><span class="knowledge-source-number" aria-hidden="true">' + (index + 1) + '</span>' +
      conceptLink(citation.id, citation.title) +
      '<a href="' + graphHref(citation.id) + '">Graph</a></div>';
    var card = document.createElement('details');
    card.innerHTML = '<summary>Preview note</summary><p data-source-text class="muted"></p>';
    card.addEventListener('toggle', async function (sourceCard, id) {
      if (!sourceCard.open || sourceCard.dataset.loaded || !current()) return;
      sourceCard.dataset.loaded = 'true';
      var text = sourceCard.querySelector('[data-source-text]');
      text.textContent = 'Loading note…';
      try {
        var note = await api('read_concept', { id: id });
        if (!sourceCard.isConnected || !current()) return;
        var excerpt = String(note.body || '').trim();
        text.textContent = excerpt ? excerpt.slice(0, 650) + (excerpt.length > 650 ? '…' : '') : 'This note has no body text.';
      } catch (error) {
        delete sourceCard.dataset.loaded;
        if (sourceCard.isConnected && current()) text.textContent = error.message;
      }
    }.bind(null, card, citation.id));
    item.append(card);
    parent.append(item);
  }
}

function answerViewCurrent(seq) {
  var brain = BRAIN, bundle = STATUS?.bundle, hash = location.hash;
  var current = function () { return !stale(seq) && brain === BRAIN && bundle === STATUS?.bundle && hash === location.hash; };
  current.replaceHash = function (next) {
    if (!current()) return;
    history.replaceState(null, '', next);
    hash = next;
  };
  return current;
}

function mountAnswerActions(parent, question, result, current) {
  if (!parent.isConnected || typeof result.answer !== 'string' || !result.answer.trim() || !Array.isArray(result.citations)) return;
  var citations = result.citations.flatMap(function (citation) {
    if (typeof citation?.id !== 'string') return [];
    var parts = citation.id.split('/');
    if (parts.some(function (part) { return !part || part === '.' || part === '..' || /[\\\x00]/u.test(part); })) return [];
    var path = parts.map(function (part) {
      return encodeURIComponent(part).replace(/[()]/g, function (character) { return character === '(' ? '%28' : '%29'; });
    }).join('/');
    var label = typeof citation.title === 'string' && citation.title.trim() ? citation.title : citation.id;
    var title = label.replace(/\s+/g, ' ').replace(/[\\\[\]`*_<>~&]/g, '\\$&');
    return ['- [' + title + '](/' + path + '.md)'];
  });
  var quotedQuestion = question.split('\n').map(function (line) { return '> ' + line; }).join('\n');
  var markdown = '## Question\n\n' + quotedQuestion + '\n\n' +
    (citations.length ? '## Verified citations\n\n' + citations.join('\n') + '\n\n' : '') +
    '## Answer\n\n' + result.answer;
  parent.innerHTML = '<div class="stack"><div class="row"><button type="button">Copy answer with citations</button>' +
    '<span class="muted" role="status"></span></div><label class="field" hidden><span>Answer Markdown</span>' +
    '<textarea rows="8" readonly spellcheck="false"></textarea></label></div>';
  parent.hidden = false;
  var copy = parent.querySelector('button');
  var status = parent.querySelector('[role="status"]');
  var fallback = parent.querySelector('label');
  var source = fallback.querySelector('textarea');
  var attempt = 0;
  copy.addEventListener('click', async function () {
    var copyAttempt = ++attempt;
    try {
      await navigator.clipboard.writeText(markdown);
      if (!copy.isConnected || copyAttempt !== attempt) return;
      fallback.hidden = true;
      source.value = '';
      status.textContent = 'Answer Markdown copied.';
    } catch {
      if (!copy.isConnected || copyAttempt !== attempt) return;
      source.value = markdown;
      fallback.hidden = false;
      source.focus();
      source.select();
      status.textContent = 'Use your copy shortcut to copy the selected answer Markdown.';
    }
  });
  if (typeof result.draftReceipt === 'string' && result.draftReceipt && STATUS?.readonly === false && current()) {
    return mountAnswerDraft(parent, copy.parentElement, question, result, current);
  }
}

function mountAnswerDraft(parent, actions, question, result, current) {
  var name = STATUS.brain || basename(STATUS.bundle);
  var consentId = parent.id + '-consent';
  var descriptionId = consentId + '-description';
  actions.insertAdjacentHTML('beforeend', '<button type="button" data-save-answer aria-controls="' + consentId +
    '" aria-expanded="false">Save as private draft</button>');
  parent.firstElementChild.insertAdjacentHTML('beforeend', '<div id="' + consentId + '" hidden><div class="card stack">' +
    '<p id="' + descriptionId + '">Save the question, answer, and verified citations in <strong>' + esc(name) +
    '</strong> as a private draft.</p><div class="row">' +
    '<button type="button" class="primary" aria-describedby="' + descriptionId + '">Save private draft</button>' +
    '<button type="button">Cancel</button></div></div></div><div data-answer-draft-status role="status"></div>');
  var open = actions.querySelector('[data-save-answer]');
  var consent = parent.querySelector('#' + consentId);
  var [save, cancel] = consent.querySelectorAll('button');
  var feedback = parent.querySelector('[data-answer-draft-status]');
  var saving = false;
  function active() { return open.isConnected && current() && STATUS?.readonly === false; }
  function setConsent(expanded) {
    consent.hidden = !expanded;
    open.setAttribute('aria-expanded', String(expanded));
    feedback.replaceChildren();
    (expanded ? save : open).focus();
  }
  open.addEventListener('click', function () { if (active() && consent.hidden) setConsent(true); });
  cancel.addEventListener('click', function () { if (active() && !saving) setConsent(false); });
  save.addEventListener('click', async function () {
    if (!active() || consent.hidden || saving) return;
    saving = open.disabled = save.disabled = cancel.disabled = true;
    feedback.textContent = 'Saving private draft…';
    try {
      var response = await fetch('/api/ask/private-draft', {
        method: 'POST', headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ receipt: result.draftReceipt, question: question, answer: result.answer,
          citations: result.citations, provider: result.provider, model: result.model }),
      });
      if (!active()) return;
      var payload = await response.json();
      if (!active()) return;
      if (!response.ok) throw new Error(payload.error || 'Could not save the private draft.');
      var draft = payload.result;
      if (typeof draft?.id !== 'string' || !draft.id) throw new Error('The app did not receive the saved draft. Try saving again.');
      var restoreFocus = document.activeElement === document.body || consent.contains(document.activeElement);
      consent.hidden = true;
      open.remove();
      feedback.textContent = draft.created ? 'Private draft saved. ' : 'Private draft already saved. ';
      feedback.insertAdjacentHTML('beforeend', conceptLink(draft.id, 'Open saved draft'));
      if (restoreFocus) feedback.querySelector('a').focus();
    } catch (error) {
      if (active()) feedback.textContent = error.message || 'Could not save the private draft.';
    } finally {
      saving = open.disabled = save.disabled = cancel.disabled = false;
      if (active() && document.activeElement === document.body) save.focus();
    }
  });
  return function () { open.remove(); consent.remove(); feedback.remove(); };
}

async function readAnswerEvents(response, receive) {
  if (!response.ok) throw new Error((await response.json()).error || 'Could not start the answer.');
  if (!response.body) throw new Error('The answer stream is unavailable.');
  var reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  var buffer = '';
  try {
    while (true) {
      var chunk = await reader.read();
      if (chunk.done) break;
      buffer += chunk.value;
      var end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        var frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        var newline = frame.indexOf('\n');
        if (newline < 0 || !frame.startsWith('event: ') || !frame.startsWith('data: ', newline + 1)) continue;
        var event = frame.slice(7, newline);
        var data = JSON.parse(frame.slice(newline + 7));
        if (event === 'error') throw new Error(data.error);
        receive(event, data);
        if (event === 'done') return;
      }
    }
    throw new Error('The answer stream ended early.');
  } finally {
    await reader.cancel().catch(function () {});
  }
}

function renderAsk(arg, seq) {
  var current = answerViewCurrent(seq);
  var K = window.okbKnowledge;
  view.innerHTML =
    '<div class="answer-workspace"><div class="answer-main knowledge-main">' +
    K.conversationHeader('Ask your brain', '<a data-knowledge-provider-link href="#ask-plan">Ask with a ChatGPT plan</a>') +
    '<div class="knowledge-conversation-scroll"><div class="knowledge-conversation">' + K.conversationEmpty() +
    '<div data-knowledge-turns></div><div data-knowledge-live class="knowledge-exchange" hidden><div data-knowledge-question></div>' +
    '<article class="knowledge-answer">' + K.answerHeading() + '<div id="askstatus" role="status"></div><div id="askctx"></div>' +
    '<div id="askout" class="md"></div><div data-knowledge-answer-footer></div><div id="ask-copy" hidden></div></article></div></div></div>' +
    '<form id="askf" class="knowledge-composer">' +
    '<textarea id="askq" name="question" rows="2" aria-label="Question" placeholder="Ask across your notes…" maxlength="8000" required></textarea>' +
    K.historyFields() + '<div class="row knowledge-composer-controls">' +
    '<select id="askp" aria-label="Retrieval profile"><option value="">Configured default</option><option>lean</option><option>balanced</option><option>max</option></select>' +
    '<label class="row"><input id="ask-private" type="checkbox"> Include private notes</label>' +
    '<button id="asksend" class="primary right">Ask</button><button id="askstop" type="button" hidden>Stop</button></div></form></div>' +
    answerInspector('asksrc') + '</div>';
  var ctxEl = document.getElementById('askctx');
  R.workspaceDrawer(view.querySelector('.answer-inspector'), view.querySelector('[data-answer-drawer]'));
  var outEl = document.getElementById('askout');
  var srcEl = document.getElementById('asksrc');
  var copyEl = document.getElementById('ask-copy');
  var statusEl = document.getElementById('askstatus');
  var submit = document.getElementById('asksend');
  var form = document.getElementById('askf');
  var stop = document.getElementById('askstop');
  var conversation = K.mountConversation({ root: view.firstElementChild, mode: 'ask', arg, current, sourcePanel: srcEl, form });
  var inputRevision = 0;
  var invalidateDraft;
  stop.addEventListener('click', function () { activeAsk?.abort(); });
  form.addEventListener('input', function () {
    inputRevision++;
    invalidateDraft?.();
    invalidateDraft = undefined;
  });
  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var q = document.getElementById('askq').value.trim();
    if (!q || activeAsk || !current() || !conversation.ready()) return;
    var version = inputRevision;
    var next = conversation.next();
    var request = new AbortController();
    activeAsk = request;
    submit.disabled = true;
    stop.hidden = false;
    conversation.start(q);
    statusEl.textContent = 'Finding sources…';
    var draft = document.createTextNode('');
    outEl.classList.add('ask-partial');
    outEl.replaceChildren(draft);
    ctxEl.replaceChildren();
    srcEl.replaceChildren();
    copyEl.hidden = true;
    copyEl.replaceChildren();
    copyEl.parentElement.querySelector('[data-knowledge-answer-footer]').replaceChildren();
    invalidateDraft = undefined;
    var profile = document.getElementById('askp').value;
    Okb.busy(true);
    try {
      var response = await fetch('/api/ask/stream', {
        method: 'POST', headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ question: q, profile: profile || undefined,
          'include-private': document.getElementById('ask-private').checked, ...(next ? { conversation: next } : {}) }), signal: request.signal,
      });
      await readAnswerEvents(response, function (event, data) {
        if (!current()) return;
        if (event === 'context') {
          statusEl.textContent = 'Writing the answer…';
          ctxEl.innerHTML = data.length ? '<span class="muted">Reading</span> ' + citationLinks(data) : '';
        } else if (event === 'delta') {
          draft.appendData(data.text);
        } else if (event === 'done') {
          var result = data.result;
          statusEl.textContent = 'Answer ready.';
          outEl.classList.remove('ask-partial');
          K.renderAnswer(outEl, result, srcEl, current, view.querySelector('[data-answer-drawer]'));
          conversation.finish(q, result);
          invalidateDraft = mountAnswerActions(copyEl, q, result, function () { return current() && version === inputRevision; });
          if (version === inputRevision) form.elements.question.value = '';
          Okb.settle(outEl);
        }
      });
    } catch (error) {
      if (current()) { conversation.fail(); statusEl.textContent = request.signal.aborted ? 'Answer stopped.' : error.message; }
    } finally {
      if (activeAsk === request) activeAsk = null;
      submit.disabled = false;
      stop.hidden = true;
      Okb.busy(false);
    }
  });
}

// ---- review view --------------------------------------------------------

function reviewClaimLink(item) {
  return item.overdueClaim && !STATUS?.readonly
    ? '<a href="#claims/' + encodeURIComponent(item.id) + '" class="link-button small">Resolve claim</a>' : '';
}

async function renderReview() {
  view.innerHTML = '<div class="stack"><h2>Review</h2>' +
    '<p class="muted">A small daily queue with stated reasons. “Reviewed ✓” records a <code>verified</code> event by you (OKF trust tier: human-reviewed).</p>' +
    '<form id="rform" class="stack"><div class="row">' +
    '<label class="field"><span>Queue size</span><input id="rlimit" type="number" min="1" step="1" placeholder="Default"></label>' +
    '<label class="field"><span>Retrieval profile</span><select id="rprofile"><option value="">Default</option>' +
    '<option value="lean">Lean</option><option value="balanced">Balanced</option><option value="max">Max</option></select></label></div>' +
    '<label class="row"><input type="checkbox" id="rgarnish"> Ask the configured model to relate public review items to recent public notes</label>' +
    '<div class="row"><button id="rload" type="submit">Update queue</button></div></form>' +
    (STATUS?.readonly ? '' : '<div class="row"><label class="field"><span>Snooze days</span><input id="rdays" type="number" min="1" step="1" value="7" required></label></div>') +
    '<div id="rlist" class="list" data-via="review"></div></div>';
  var listEl = document.getElementById('rlist');
  var limitEl = document.getElementById('rlimit');
  var profileEl = document.getElementById('rprofile');
  var garnishEl = document.getElementById('rgarnish');
  var snoozeEl = document.getElementById('rdays');
  var loadButton = document.getElementById('rload');
  async function load() {
    var params = { garnish: garnishEl.checked };
    if (limitEl.value) params.limit = limitEl.valueAsNumber;
    if (profileEl.value) params.profile = profileEl.value;
    loadButton.disabled = true;
    Okb.working(listEl, 'scoring');
    var q;
    try { q = await (params.garnish ? appWork(api('review_queue', params)) : api('review_queue', params)); }
    catch (e) { listEl.innerHTML = errorBox(e); return; }
    finally { loadButton.disabled = false; }
    if (!q.length) { listEl.innerHTML = '<div class="empty">Nothing needs review.</div>'; return; }
    listEl.innerHTML = q.map(function (it, i) {
      return '<div class="card" data-id="' + esc(it.id) + '" data-rank="' + (i + 1) + '">' +
        '<div class="title">' + conceptLink(it.id, it.title) +
        ' <span class="muted">(' + it.score.toFixed(2) + ')</span></div>' +
        '<div class="why">' + esc(it.reasons.join('; ')) + '</div>' +
        (it.garnish ? '<div class="garnish">↳ ' + esc(it.garnish) + '</div>' : '') +
        cardActions(it.id, reviewClaimLink(it) + (snoozeEl ? '<button class="small" data-act="done">Reviewed ✓</button><button class="small" data-act="snooze">Snooze</button>' : '')) +
        '</div>';
    }).join('');
    Okb.enter(listEl);
  }
  wireCards(listEl, async function (act, id, card) {
    if (act === 'snooze' && !snoozeEl.reportValidity()) {
      card.querySelector('[data-act="snooze"]').disabled = false;
      return;
    }
    if (act === 'snooze') await api('review_snooze', { id: id, days: snoozeEl.valueAsNumber });
    else await api('review_done', { id: id });
    await fileAway(card, act === 'done' ? 'done' : 'snooze', 'Nothing needs review.');
  });
  document.getElementById('rform').addEventListener('submit', function (event) { event.preventDefault(); load(); });
  load();
}

// ---- inbox view ---------------------------------------------------------

function inboxFileLink(id) {
  return !STATUS?.readonly && id.split('/').at(-2) === 'inbox'
    ? '<a href="#inbox-file/' + encodeURIComponent(id) + '" class="link-button small">File note</a>' : '';
}

async function renderInboxFiling(id, seq) {
  if (!id || STATUS?.readonly) {
    view.innerHTML = '<p>Choose a capture from a writable <a href="#inbox">Inbox</a>.</p>';
    return;
  }
  view.innerHTML = '<div class="stack"><h2>File inbox note</h2>' +
    '<p>From ' + conceptLink(id) + '</p><form class="card stack">' +
    '<label class="field"><span>Destination concept ID</span><input name="destination" required maxlength="400" ' +
    'placeholder="projects/my-note" spellcheck="false" autocomplete="off"></label>' +
    '<p class="muted">Use a lowercase path without .md. A forwarding note will remain at the original address.</p>' +
    '<div class="row"><button type="submit">Preview filing</button><button type="button" data-file-confirm class="primary" disabled>Confirm filing</button></div>' +
    '<div role="status"></div></form><a href="#inbox">Back to Inbox</a></div>';
  var form = view.querySelector('form');
  var destination = form.elements.destination;
  var review = form.querySelector('[type="submit"]');
  var apply = form.querySelector('[data-file-confirm]');
  var result = form.querySelector('[role="status"]');
  var approved = null;
  var busy = false;
  destination.addEventListener('input', function () {
    approved = null;
    apply.disabled = true;
    result.textContent = '';
  });
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    var path = destination.value.trim();
    if (!path || busy) return;
    busy = review.disabled = apply.disabled = true;
    approved = null;
    Okb.working(result, 'checking destination');
    try {
      var preview = await api('inbox_file', { id: id, destination: path });
      if (stale(seq) || destination.value.trim() !== path) return;
      approved = preview;
      result.innerHTML = '<strong>' + esc(preview.title) + '</strong> → <code>' + esc(preview.destination) + '</code>' +
        (preview.status === 'resume' ? '<p>The copy is saved. Confirm to finish filing the original.</p>' : '') +
        (preview.status === 'filed' ? '<p>Already filed. ' + conceptLink(preview.destination, 'Open filed note') + '</p>' : '');
    } catch (error) {
      if (!stale(seq) && destination.value.trim() === path) result.innerHTML = errorBox(error);
    } finally {
      busy = review.disabled = false;
      apply.disabled = !approved;
    }
  });
  apply.addEventListener('click', async function () {
    if (!approved || busy) return;
    busy = review.disabled = apply.disabled = destination.disabled = true;
    Okb.working(result, 'filing note');
    try {
      var filing = await api('inbox_file', { id: id, destination: approved.destination, confirm: approved.preview });
      if (!stale(seq)) {
        result.innerHTML = 'Note filed. ' + conceptLink(filing.destination, 'Open filed note');
        result.querySelector('a').focus();
      }
    } catch (error) {
      if (!stale(seq)) result.innerHTML = errorBox(error);
    } finally {
      approved = null;
      busy = review.disabled = destination.disabled = false;
    }
  });
}

async function renderInbox() {
  view.innerHTML = '<div class="stack"><h2>Inbox</h2><div id="ilist" class="list" data-via="browse"></div></div>';
  var listEl = document.getElementById('ilist');
  async function load() {
    Okb.working(listEl, 'loading');
    var rows;
    try { rows = await api('inbox_list', {}); }
    catch (e) { listEl.innerHTML = errorBox(e); return; }
    if (!rows.length) { listEl.innerHTML = '<div class="empty">Inbox is empty.</div>'; return; }
    listEl.innerHTML = rows.map(function (r, i) {
      return '<div class="card" data-id="' + esc(r.id) + '" data-rank="' + (i + 1) + '">' +
        '<div class="title">' + conceptLink(r.id, r.title) + '</div>' +
        '<div class="why"><code>' + esc(r.id) + '</code> · ' + dateOf(r.timestamp) + '</div>' +
        cardActions(r.id, '<button class="small" data-act="read">Mark read</button>' + inboxFileLink(r.id)) + '</div>';
    }).join('');
    Okb.enter(listEl);
  }
  wireCards(listEl, async function (act, id, card) {
    await api('inbox_read', { id: id });
    await fileAway(card, 'done', 'Inbox is empty.');
  });
  load();
}

// ---- add view (capture / clip / rss / import / bookmarklet) ----------------

/** The clip bookmarklet as a chip to drag to the bookmarks bar (Add, Settings). */
function showBookmarklet() {
  var el = document.getElementById('bm-out');
  el.innerHTML = '<div class="stack"><div data-bookmarklet-link></div><form class="row">' +
    '<label class="field"><span>Local server port</span><input name="port" type="number" min="1" max="65535" required></label>' +
    '<button type="submit">Update bookmarklet</button></form><p class="muted" role="status"></p></div>';
  var form = el.querySelector('form');
  var controls = Array.from(form.querySelectorAll('input, button'));
  var output = el.querySelector('[data-bookmarklet-link]');
  var status = el.querySelector('[role="status"]');
  async function load(port) {
    controls.forEach(function (control) { control.disabled = true; });
    status.textContent = 'Loading bookmarklet…';
    try {
      var result = await get('/api/bookmarklet' + (port === undefined ? '' : '?port=' + encodeURIComponent(port)));
      if (!el.isConnected) return;
      var link = document.createElement('a');
      link.href = result.bookmarklet;
      link.textContent = 'Clip to okbrain';
      link.className = 'chip';
      link.title = 'Drag to your bookmarks bar';
      output.replaceChildren(link);
      form.elements.port.value = result.port;
      status.textContent = 'Drag the link to your bookmarks bar. It clips the current page while okbrain is running on port ' + result.port + '.';
    } catch (error) { if (el.isConnected) status.textContent = error.message; }
    finally { controls.forEach(function (control) { control.disabled = false; }); }
  }
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (form.reportValidity()) void load(form.elements.port.valueAsNumber);
  });
  void load();
}

function mountRssSettings(panel) {
  var form = panel.querySelector('form');
  var input = form.elements.feeds;
  var save = form.querySelector('button');
  var feedback = panel.querySelector('[role="status"]');
  function setEnabled(enabled) { input.disabled = save.disabled = !enabled; }
  function populate(result) { input.value = result.feeds.join('\n'); }
  get('/api/rss-settings').then(function (payload) {
    populate(payload.result);
    feedback.textContent = '';
    setEnabled(true);
  }).catch(function (error) { feedback.textContent = error.message; });
  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    setEnabled(false);
    feedback.textContent = 'Saving feed URLs…';
    try {
      var response = await fetch('/api/rss-settings', {
        method: 'POST', headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ feeds: input.value }),
      });
      var payload = await response.json();
      if (!response.ok) throw new Error(payload.error || response.statusText);
      populate(payload.result);
      feedback.textContent = payload.result.feeds.length ? 'Feed URLs saved.' : 'Saved feed list cleared.';
    } catch (error) { feedback.textContent = error.message; }
    finally { setEnabled(true); }
  });
}

function renderAdd(_arg, seq) {
  var brain = BRAIN;
  view.innerHTML =
    '<div class="stack"><h2>Add to your brain</h2>' +
    '<div><p>To bring over chats from ChatGPT or Claude, <a href="#sources">import conversations</a>.</p>' +
    (STATUS?.readonly ? '' : '<p><a href="#sources/markdown">Choose Markdown files</a> to preview and save them as private drafts.</p>') + '</div>' +
    '<h3>Quick capture</h3>' +
    '<form id="capf" class="stack">' +
    '<label class="field"><span>Note</span><textarea id="cap-text" rows="4" required></textarea></label>' +
    '<div class="grid"><label class="field"><span>Title</span><input id="cap-title" placeholder="First line by default"></label>' +
    '<label class="field"><span>Tags</span><input id="cap-tags" placeholder="Comma-separated"></label></div><div class="row">' +
    '<button class="primary">Capture</button></div></form><div id="cap-out"></div>' +
    '<h3>Clip a web page</h3>' +
    '<form id="clipf" class="stack">' +
    '<label class="field"><span>Page URL</span><input id="clip-url" type="url" placeholder="https://…" required></label>' +
    '<details><summary>Highlights and tags</summary><div class="stack">' +
    '<label class="field"><span>Quote</span><textarea id="clip-quote" rows="3"></textarea></label>' +
    '<label class="field"><span>Comment</span><textarea id="clip-note" rows="2"></textarea></label>' +
    '<label class="field"><span>Tags</span><input id="clip-tags" placeholder="Comma-separated"></label></div></details>' +
    '<div class="row">' +
    '<label class="row"><input type="checkbox" id="clip-read"> Already read</label>' +
    '<label class="row"><input type="checkbox" id="clip-auto"> Suggest tags with AI using public tags</label>' +
    '<button>Clip</button></div></form><div id="clip-out"></div>' +
    '<p class="muted">Clipped pages arrive as <code>references/</code> concepts with the page recorded under <code>sources</code>.</p>' +
    '<h3>Bookmarklet</h3><div id="bm-out"></div>' +
    '<h3>Pull RSS feeds</h3><form id="rssf" class="stack"><div class="grid">' +
    '<label class="field"><span>Feed URL</span><input id="rss-url" type="url" placeholder="All configured feeds"></label>' +
    '<label class="field"><span>Max new items per feed</span><input id="rss-limit" type="number" min="0" placeholder="Configured default"></label>' +
    '</div><div class="row"><button>Pull</button></div></form><div id="rss-out"></div>' +
    (STATUS?.readonly ? '' : '<details id="rss-settings"><summary>Manage saved feeds</summary>' +
    '<form class="stack"><label class="field"><span>Feed URLs (one per line)</span>' +
    '<textarea name="feeds" rows="4" spellcheck="false" disabled></textarea></label>' +
    '<p class="muted">The saved list is shared across brain folders on this device. Pull saves entries in the selected brain.</p>' +
    '<div class="row"><button disabled>Save feed URLs</button><span role="status">Loading feed URLs…</span></div></form></details>') +
    '<h3>Import Markdown</h3>' +
    (STATUS?.readonly ? '<p class="notice">Choose a writable brain to import Markdown.</p>' :
    '<details class="card source-panel"><summary>Import directly from a server path</summary>' +
    '<form id="impf" class="stack">' +
    '<label class="field"><span>File or folder path on the okbrain server</span><input id="imp-path" required></label>' +
    '<div class="grid"><label class="field"><span>Destination folder</span><input id="imp-dest" placeholder="Brain root by default"></label>' +
    '<label class="field"><span>Type for files without one</span><input id="imp-type" placeholder="Note by default"></label></div><div class="row">' +
    '<label class="row"><input type="checkbox" id="imp-over"> Overwrite existing notes</label>' +
    '<button>Import</button></div></form><div id="imp-out" aria-live="polite"></div></details>') + '</div>';

  var out = setHtml;
  function done(el, id, label) {
    out(el, '<div class="notice">' + esc(label) + ' — ' + conceptLink(id, 'open') + '</div>');
  }
  showBookmarklet();
  var rssSettings = document.getElementById('rss-settings');
  if (rssSettings) mountRssSettings(rssSettings);

  document.getElementById('capf').addEventListener('submit', async function (e) {
    e.preventDefault();
    var text = document.getElementById('cap-text').value.trim();
    if (!text) return;
    var params = { text: text };
    var title = document.getElementById('cap-title').value.trim();
    var tags = document.getElementById('cap-tags').value.trim();
    if (title) params.title = title;
    if (tags) params.tags = tags;
    working('cap-out', 'capturing');
    try {
      var r = await api('capture', params);
      var form = document.getElementById('capf');
      if (form) form.reset();
      done('cap-out', r.id, (r.created ? 'captured ' : 'updated ') + r.id);
    } catch (err) { out('cap-out', errorBox(err)); }
  });

  document.getElementById('clipf').addEventListener('submit', async function (e) {
    e.preventDefault();
    var url = document.getElementById('clip-url').value.trim();
    if (!url) return;
    var params = { url: url };
    ['quote', 'note', 'tags'].forEach(function (field) {
      var value = document.getElementById('clip-' + field).value.trim();
      if (value) params[field] = value;
    });
    if (document.getElementById('clip-read').checked) params.read = true;
    if (document.getElementById('clip-auto').checked) params['auto-tag'] = true;
    working('clip-out', 'clipping');
    try {
      var r = await api('clip', params);
      var msg = r.deduped
        ? 'already clipped as ' + r.id + (r.appended ? ' — highlight appended' : '')
        : 'clipped ' + r.id + (r.autoTags && r.autoTags.length ? ' — tagged ' + r.autoTags.join(', ') : '');
      done('clip-out', r.id, msg);
    } catch (err) { out('clip-out', errorBox(err)); }
  });

  document.getElementById('rssf').addEventListener('submit', async function (e) {
    e.preventDefault();
    var url = document.getElementById('rss-url').value.trim();
    var limit = document.getElementById('rss-limit').valueAsNumber;
    var params = url ? { url: url } : {};
    if (Number.isFinite(limit)) params.limit = limit;
    working('rss-out', 'pulling');
    try {
      var feeds = await appWork(api('rss', params));
      out('rss-out', '<div class="notice">' + esc(feeds.map(function (f) {
        if (f.error) return (f.feed || f.url) + ' — failed: ' + f.error;
        return (f.feed || f.url) + ': ' + f.added.length + ' added, ' + f.deduped + ' known';
      }).join('\n')) + '</div>');
    } catch (err) { out('rss-out', errorBox(err)); }
  });

  document.getElementById('impf')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (stale(seq) || BRAIN !== brain) return;
    var submit = this.querySelector('button');
    if (submit.disabled) return;
    var path = document.getElementById('imp-path').value.trim();
    if (!path) return;
    var params = { path: path };
    var dest = document.getElementById('imp-dest').value.trim();
    var type = document.getElementById('imp-type').value.trim();
    if (dest) params.dest = dest;
    if (type) params.type = type;
    if (document.getElementById('imp-over').checked) params.overwrite = true;
    var result = document.getElementById('imp-out');
    var form = this;
    var restoreFocus = form.contains(document.activeElement);
    function current() { return !stale(seq) && BRAIN === brain; }
    submit.disabled = true;
    Okb.working(result, 'importing');
    try {
      var r = await appWork(api('import', params));
      if (!current()) return;
      var items = r.imported.map(function (id) { return '<li>Imported ' + conceptLink(id) + '</li>'; })
        .concat(r.skipped.map(function (item) {
          return '<li>Skipped ' + esc(item.path) + ' — ' + esc(item.reason) + '</li>';
        }));
      result.innerHTML = '<div class="notice"><p>' + r.imported.length + ' imported, ' + r.skipped.length + ' skipped</p>' +
        (items.length ? '<ul class="source-rows">' + items.join('') + '</ul>' : '') + '</div>';
      if (restoreFocus && (document.activeElement === document.body || form.contains(document.activeElement)))
        result.querySelector('a')?.focus();
    } catch (err) {
      if (current()) result.innerHTML = errorBox(err);
    } finally { submit.disabled = false; }
  });
}

// ---- sources ------------------------------------------------------------

async function uploadConversations(file, provider, preview) {
  var requestHeaders = headers({ 'content-type': 'application/json' });
  if (preview) requestHeaders['x-okb-preview'] = preview;
  var res = await fetch('/api/conversations/upload?provider=' + encodeURIComponent(provider), {
    method: 'POST', headers: requestHeaders, body: file,
  });
  if (res.status === 413) throw new Error('Choose a conversations JSON file up to 128 MiB.');
  var body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body.result;
}

async function uploadSourceFiles(files, folder, kind, name, confirmation) {
  var requestHeaders = headers();
  var form = new FormData();
  form.set('name', name);
  form.set('paths', JSON.stringify(files.map(function (file) {
    return folder ? file.webkitRelativePath.split('/').slice(1).join('/') || file.name : file.name;
  })));
  for (var file of files) form.append('files', file, file.name);
  if (confirmation) {
    requestHeaders['x-okb-preview'] = confirmation.preview;
    form.set('selected', JSON.stringify(confirmation.selected));
  }
  var res = await fetch('/api/personal/sources/upload?kind=' + encodeURIComponent(kind), {
    method: 'POST', headers: requestHeaders, body: form,
  });
  var body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body.result;
}

var SOURCE_LABELS = { bookmarks: 'Browser bookmarks', markdown: 'Markdown library', notion: 'Notion workspace', email: 'Email archive', calendar: 'Calendar export' };
var SOURCE_EXTENSIONS = { email: '.eml', calendar: '.ics' };

function sourceFilesPanel(name, readonly, format) {
  return '<section class="card source-panel" aria-labelledby="source-files"><h3 id="source-files">Import files</h3>' +
    '<p>Preview bookmarks, Markdown, a Notion export, email, or calendar events. ' +
    'The selected items become private drafts in <strong>' + esc(name) + '</strong>.</p>' +
    (readonly ? '<p class="notice">Choose a writable brain to import files.</p>' :
    '<form id="source-files-form" class="source-panel"><div class="grid">' +
    '<label class="field"><span>File format</span><select id="source-kind">' +
    '<option value="bookmarks">Browser bookmarks (HTML)</option><option value="markdown"' + (format === 'markdown' ? ' selected' : '') +
    '>Markdown</option><option value="notion">Notion export</option>' +
    '<option value="email">Email (.eml)</option><option value="calendar">Calendar (.ics)</option></select></label>' +
    '<label class="field"><span>Source name</span><input id="source-name" maxlength="80" value="' + esc(SOURCE_LABELS[format]) + '" required></label></div>' +
    '<p class="muted" id="source-name-guide">Use the same source name next time to see what changed.</p>' +
    '<p class="muted" id="source-offline-guide" hidden></p>' +
    '<label class="field"><span>Export files</span><input id="source-pick-files" type="file"></label>' +
    '<label class="field" id="source-folder-picker" hidden><span>Or choose the extracted folder</span>' +
    '<input id="source-pick-folder" type="file" webkitdirectory multiple></label>' +
    '<div class="row"><button class="primary" id="source-files-preview">Preview files</button></div>' +
    '<div id="source-files-status" role="status"></div></form><div id="source-files-result" class="source-panel"></div>') +
    '</section>';
}

function setupSourceFiles(seq, brain, onImport) {
  var form = document.getElementById('source-files-form');
  var name = document.getElementById('source-name');
  var kind = document.getElementById('source-kind');
  var filesInput = document.getElementById('source-pick-files');
  var folderInput = document.getElementById('source-pick-folder');
  var folderPicker = document.getElementById('source-folder-picker');
  var offlineGuide = document.getElementById('source-offline-guide');
  var status = document.getElementById('source-files-status');
  var result = document.getElementById('source-files-result');
  var previewButton = document.getElementById('source-files-preview');
  var preview = null;
  var busy = false;

  function clear() {
    preview = null;
    status.textContent = '';
    result.innerHTML = '';
  }

  function updateFormat() {
    var bookmarks = kind.value === 'bookmarks';
    var extension = SOURCE_EXTENSIONS[kind.value];
    filesInput.accept = extension || (bookmarks ? '.html,.htm,text/html' : '.md,.markdown,text/markdown');
    filesInput.multiple = !bookmarks;
    folderPicker.hidden = bookmarks || !('webkitdirectory' in folderInput);
    offlineGuide.hidden = !extension;
    offlineGuide.textContent = kind.value === 'email' ? 'Import readable message text from files up to 2 MiB each. Attachments are skipped.' :
      kind.value === 'calendar' ? 'Import event snapshots from files up to 2 MiB each. Recurring series stay as single drafts.' : '';
    filesInput.value = folderInput.value = '';
    clear();
  }

  function reviewRows(rows) {
    var chosen = rows.filter(function (row) { return row.status === 'new' || row.status === 'changed'; });
    var other = rows.filter(function (row) { return row.status === 'unchanged' || row.status === 'skipped'; });
    var content = '';
    if (chosen.length) {
      content += '<fieldset class="source-choices"><legend>Choose drafts to import</legend>' +
        '<div class="row"><button type="button" id="source-select-all">Select all</button>' +
        '<button type="button" id="source-select-none">Clear selection</button></div>' +
        '<ul class="source-rows source-checklist">' + chosen.map(function (row) {
          return '<li><label class="source-choice"><input type="checkbox" value="' + row.row + '" ' +
            (row.status === 'new' ? 'checked' : '') + '><span><strong>' + esc(row.title) + '</strong>' +
            '<span class="muted source-entry-detail">' + esc(row.status === 'changed' ? 'New version · ' : 'New · ') + esc(row.path) + '</span>' +
            (row.excerpt ? '<span class="source-entry-detail">' + esc(row.excerpt) + '</span>' : '') + '</span></label>' +
            (row.previous ? '<span class="source-previous">' + conceptLink(row.previous, 'Open earlier draft') + '</span>' : '') + '</li>';
        }).join('') + '</ul></fieldset><div class="row"><button type="button" class="primary" id="source-files-confirm">Import selected drafts</button>' +
        '<span role="status" id="source-chosen-count" class="muted"></span></div>';
    }
    if (other.length) {
      content += '<details' + (chosen.length ? '' : ' open') + '><summary>Already imported and skipped (' + other.length + ')</summary>' +
        '<ul class="source-rows">' + other.map(function (row) {
          return '<li>' + (row.id ? conceptLink(row.id, row.title) : esc(row.title || row.path)) +
            '<span class="muted"> · ' + esc(row.reason || 'This version is already saved.') + '</span></li>';
        }).join('') + '</ul></details>';
    }
    result.innerHTML = content;
    if (!chosen.length) return;
    var checkboxes = Array.from(result.querySelectorAll('input[type=checkbox]'));
    var confirmButton = document.getElementById('source-files-confirm');
    function selection() {
      return checkboxes.filter(function (input) { return input.checked; }).map(function (input) { return Number(input.value); });
    }
    function updateCount() {
      var count = selection().length;
      confirmButton.disabled = !count;
      document.getElementById('source-chosen-count').textContent = count + ' selected';
    }
    function chooseAll(checked) {
      checkboxes.forEach(function (input) { input.checked = checked; });
      updateCount();
    }
    result.querySelector('fieldset').addEventListener('change', updateCount);
    document.getElementById('source-select-all').addEventListener('click', function () { chooseAll(true); });
    document.getElementById('source-select-none').addEventListener('click', function () { chooseAll(false); });
    confirmButton.addEventListener('click', function () { run(selection()); });
    updateCount();
    result.querySelector('legend').setAttribute('tabindex', '-1');
    result.querySelector('legend').focus();
  }

  async function run(selected) {
    var folder = folderInput.files.length > 0;
    var files = Array.from(folder ? folderInput.files : filesInput.files);
    var extension = SOURCE_EXTENSIONS[kind.value];
    if (folder && extension) files = files.filter(function (file) { return file.name.toLowerCase().endsWith(extension); });
    if (busy || stale(seq) || brain !== BRAIN || (selected && !preview)) return;
    if (!files.length || files.length > 500) {
      status.innerHTML = errorBox('Choose between 1 and 500 export files.');
      return;
    }
    if (files.reduce(function (size, file) { return size + file.size; }, 0) > 24 * 1024 * 1024) {
      status.innerHTML = errorBox('Choose a selection up to 24 MiB.');
      return;
    }
    if (extension && files.some(function (file) { return file.size > 2 * 1024 * 1024; })) {
      status.innerHTML = errorBox('Choose email and calendar files up to 2 MiB each.');
      return;
    }
    var confirmation = selected ? { preview: preview, selected: selected } : null;
    clear();
    busy = true;
    filesInput.disabled = folderInput.disabled = name.disabled = kind.disabled = previewButton.disabled = true;
    Okb.working(status, selected ? 'saving private drafts' : 'reading local files');
    try {
      var response = await uploadSourceFiles(files, folder, kind.value, name.value, confirmation);
      if (stale(seq) || brain !== BRAIN) return;
      if (selected) {
        var saved = response.rows.filter(function (row) { return row.status === 'imported'; });
        status.textContent = saved.length + (saved.length === 1 ? ' private draft saved.' : ' private drafts saved.');
        result.innerHTML = '<ul class="source-rows">' + saved.map(function (row) {
          return '<li>' + conceptLink(row.id, row.title) + '</li>';
        }).join('') + '</ul>';
        if (saved.length && STATUS && !STATUS.hasIndex) result.insertAdjacentHTML('beforeend',
          '<p><a href="#search">Open Search</a> to index and search this brain’s notes.</p>');
        onImport();
      } else {
        preview = response.preview;
        status.textContent = response.rows.length + (response.rows.length === 1 ? ' item reviewed.' : ' items reviewed.') +
          ' Changed items are saved as separate drafts when selected.';
        reviewRows(response.rows);
      }
    } catch (error) {
      if (!stale(seq) && brain === BRAIN) status.innerHTML = errorBox(error);
    } finally {
      busy = false;
      filesInput.disabled = folderInput.disabled = name.disabled = kind.disabled = previewButton.disabled = false;
    }
  }

  filesInput.addEventListener('change', function () { folderInput.value = ''; clear(); });
  folderInput.addEventListener('change', function () { filesInput.value = ''; clear(); });
  kind.addEventListener('change', function () {
    if (Object.values(SOURCE_LABELS).includes(name.value)) name.value = SOURCE_LABELS[kind.value];
    updateFormat();
  });
  name.addEventListener('input', clear);
  form.addEventListener('submit', function (event) { event.preventDefault(); run(null); });
  updateFormat();
  return function (item) {
    if (busy) return;
    kind.value = item.kind;
    name.value = item.source;
    updateFormat();
    filesInput.focus();
  };
}

async function showSourceHistory(seq, brain, repeat) {
  var area = document.getElementById('source-history');
  try {
    var response = await get('/api/personal/sources/history');
    if (stale(seq) || brain !== BRAIN || !area) return;
    var groups = new Map();
    for (var item of response.result) {
      var key = JSON.stringify([item.kind, item.source]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    var sources = Array.from(groups.values());
    area.innerHTML = sources.length ? sources.map(function (runs, index) {
      var source = runs[0];
      return '<details><summary>' + esc(source.source) + ' <span class="muted">· ' +
        runs.length + (runs.length === 1 ? ' import' : ' imports') + '</span></summary>' +
        (repeat ? '<button class="ghost" type="button" data-source-repeat="' + index + '">Import from this source again</button>' : '') +
        '<ul class="source-rows">' + runs.map(function (run) {
          return '<li><strong>' + (run.at ? esc(new Date(run.at).toLocaleString()) : 'Earlier imports') + '</strong>' +
            ' <span class="muted">· ' + run.count + (run.count === 1 ? ' draft' : ' drafts') + '</span>' +
            '<ul class="source-rows">' + run.notes.map(function (note) {
              return '<li>' + conceptLink(note.id, note.title) + '</li>';
            }).join('') + '</ul>' +
            (run.count > run.notes.length ? '<span class="muted">Showing ' + run.notes.length + ' of ' + run.count + ' drafts.</span>' : '') + '</li>';
        }).join('') + '</ul></details>';
    }).join('') : '<p class="muted">Successful imports will appear here.</p>';
    if (repeat) area.querySelectorAll('[data-source-repeat]').forEach(function (button) {
      button.addEventListener('click', function () { repeat(sources[Number(button.dataset.sourceRepeat)][0]); });
    });
  } catch (error) {
    if (!stale(seq) && brain === BRAIN && area) area.innerHTML = errorBox(error);
  }
}

function renderSources(arg, seq) {
  var brain = BRAIN;
  var name = STATUS ? (STATUS.brain || basename(STATUS.bundle)) : 'the selected brain';
  var readonly = STATUS && STATUS.readonly;
  var markdown = arg === 'markdown';
  var filesPanel = sourceFilesPanel(name, readonly, markdown ? 'markdown' : 'bookmarks');
  var conversationsPanel =
    '<section class="card source-panel" aria-labelledby="source-chats"><h3 id="source-chats">Conversation exports</h3>' +
    '<p>Save ChatGPT or Claude conversations to <strong>' + esc(name) + '</strong> as private drafts. ' +
    'Extract your export and select one conversations JSON file up to 128 MiB. The app reads it locally.</p>' +
    '<div class="source-links"><a href="https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data" target="_blank" rel="noopener noreferrer">How to export from ChatGPT</a>' +
    '<a href="https://support.claude.com/en/articles/9450526-export-your-claude-data" target="_blank" rel="noopener noreferrer">How to export from Claude</a></div>' +
    (readonly ? '<p class="notice">Choose a writable brain to import conversations.</p>' :
    '<form id="source-form" class="source-panel"><div class="grid">' +
    '<label class="field"><span>Export provider</span><select id="source-provider"><option value="chatgpt">ChatGPT</option><option value="claude">Claude</option></select></label>' +
    '<label class="field"><span>Conversations file</span><input id="source-file" type="file" accept=".json,application/json" required></label></div>' +
    '<div class="row"><button id="source-preview" class="primary">Preview import</button>' +
    '<button id="source-confirm" class="primary" type="button" hidden>Import drafts</button></div>' +
    '<div id="source-status" role="status"></div><div id="source-result" class="source-panel"></div></form>') +
    '<a href="#browse/conversation">Browse conversation drafts</a></section>';
  view.innerHTML = '<div class="stack source-page"><h2>Sources</h2>' +
    (markdown ? filesPanel + conversationsPanel : conversationsPanel + filesPanel) +
    '<section class="card source-panel" aria-labelledby="source-connections-title"><h3 id="source-connections-title">Connections</h3>' +
    '<div class="grid" id="source-connections"><section class="card source-panel" id="source-notion"></section></div></section>' +
    '<section class="card source-panel" aria-labelledby="source-history-title"><h3 id="source-history-title">Import history</h3>' +
    '<div class="source-panel" id="source-history" aria-live="polite">Loading import history…</div></section>' +
    '<section class="card source-panel" aria-labelledby="source-web"><h3 id="source-web">Web pages and feeds</h3>' +
    '<p>Save a page to your inbox, install the browser bookmarklet, or pull an RSS feed.</p><a href="#add">Open capture tools</a></section>' +
    '<section class="card source-panel" aria-labelledby="source-ai"><h3 id="source-ai">AI accounts</h3>' +
    '<p>Connect an eligible ChatGPT plan for hosted answers, or configure an API provider or local model.</p>' +
    '<div class="source-links"><a href="#accounts">Manage ChatGPT accounts</a><a href="#settings/ai">Open AI settings</a></div></section></div>';
  var connectionOptions = { readonly: readonly, headers: headers, onImport: refreshHistory };
  var repeatNotion = window.okbNotion.mount(document.getElementById('source-notion'), connectionOptions);
  var repeatConnected = window.okbLiveSources.mount(document.getElementById('source-connections'), connectionOptions);
  if (readonly) {
    showSourceHistory(seq, brain);
    return;
  }

  var form = document.getElementById('source-form');
  var fileInput = document.getElementById('source-file');
  var providerInput = document.getElementById('source-provider');
  var previewButton = document.getElementById('source-preview');
  var confirmButton = document.getElementById('source-confirm');
  var status = document.getElementById('source-status');
  var result = document.getElementById('source-result');
  var receipt = null;
  var busy = false;

  var repeatFiles = setupSourceFiles(seq, brain, refreshHistory);
  function refreshHistory() {
    showSourceHistory(seq, brain, function (item) {
      if (item.kind === 'chatgpt' || item.kind === 'claude') {
        if (busy) return;
        providerInput.value = item.kind;
        fileInput.value = '';
        clearPreview();
        fileInput.focus();
      } else if (item.kind === 'notion-live') repeatNotion(item.source);
      else if (window.okbLiveSources.has(item.kind)) repeatConnected(item.kind, item.source);
      else repeatFiles(item);
    });
  }
  refreshHistory();

  function clearPreview() {
    receipt = null;
    confirmButton.hidden = true;
    previewButton.classList.add('primary');
    status.innerHTML = '';
    result.innerHTML = '';
  }

  function resultList(parent, items, label, format) {
    var pageSize = 50;
    var offset = 0;
    var list = document.createElement('ol');
    list.className = 'source-rows';
    var controls = document.createElement('div');
    controls.className = 'row';
    controls.hidden = items.length <= pageSize;
    var previous = document.createElement('button');
    var next = document.createElement('button');
    previous.type = next.type = 'button';
    previous.textContent = 'Previous ' + label + ' rows';
    next.textContent = 'Next ' + label + ' rows';
    var count = document.createElement('span');
    count.className = 'muted';
    count.setAttribute('aria-live', 'polite');
    controls.append(previous, next, count);
    parent.append(controls, list);

    function show() {
      var end = Math.min(offset + pageSize, items.length);
      list.innerHTML = items.slice(offset, end).map(format).join('');
      previous.disabled = offset === 0;
      next.disabled = end >= items.length;
      count.textContent = 'Showing ' + label + ' rows ' + (offset + 1) + '–' + end + ' of ' + items.length + '.';
    }
    previous.addEventListener('click', function () {
      offset -= pageSize;
      show();
      if (previous.disabled) next.focus();
    });
    next.addEventListener('click', function () {
      offset += pageSize;
      show();
      if (next.disabled) previous.focus();
    });
    show();
  }

  async function run(commit) {
    var file = fileInput.files[0];
    if (busy || !file || stale(seq) || brain !== BRAIN || (commit && !receipt)) return;
    if (file.size > 128 * 1024 * 1024) {
      status.innerHTML = errorBox('Choose a conversations JSON file up to 128 MiB.');
      return;
    }
    var selectedReceipt = commit ? receipt : null;
    clearPreview();
    busy = true;
    fileInput.disabled = providerInput.disabled = previewButton.disabled = true;
    Okb.working(status, commit ? 'importing private drafts' : 'reading export');
    try {
      var r = await uploadConversations(file, providerInput.value, selectedReceipt);
      if (stale(seq) || brain !== BRAIN) return;
      var count = commit ? r.imported.length : r.planned.length;
      status.textContent = count + (count === 1 ? ' draft ' : ' drafts ') +
        (commit ? 'imported' : 'ready to import') + (r.skipped.length ? '. ' + r.skipped.length + ' skipped.' : '.');
      if (count > 0) {
        resultList(result, r.drafts, 'draft', function (draft) {
          return '<li value="' + esc(draft.row) + '">' + (commit ? conceptLink(draft.id, draft.title) : esc(draft.title)) +
            '<span class="muted">' + (draft.createdAt ? ' · ' + dateOf(draft.createdAt) : '') + ' · ' +
            esc(draft.messages) + (draft.messages === 1 ? ' message' : ' messages') + '</span>' +
            '<br><code>' + esc(draft.id) + '</code></li>';
        });
      }
      if (r.skipped.length > 0) {
        var skipped = document.createElement('details');
        skipped.open = count === 0;
        var summary = document.createElement('summary');
        summary.textContent = 'Skipped conversations';
        skipped.append(summary);
        result.append(skipped);
        resultList(skipped, r.skipped, 'skipped', function (row) {
          return '<li value="' + esc(row.row) + '">' + esc(row.reason) +
            (row.id ? '<br><code>' + esc(row.id) + '</code>' : '') + '</li>';
        });
      }
      if (commit) {
        form.reset();
        refreshHistory();
        if (count > 0 && STATUS && !STATUS.hasIndex)
          result.insertAdjacentHTML('beforeend', '<p><a href="#search">Open Search</a> to index and search this brain’s notes.</p>');
      } else if (count > 0) {
        receipt = r.preview;
        confirmButton.hidden = false;
        previewButton.classList.remove('primary');
      }
    } catch (err) {
      if (!stale(seq) && brain === BRAIN) status.innerHTML = errorBox(err);
    } finally {
      busy = false;
      fileInput.disabled = providerInput.disabled = previewButton.disabled = false;
    }
  }

  fileInput.addEventListener('change', clearPreview);
  providerInput.addEventListener('change', clearPreview);
  form.addEventListener('submit', function (e) { e.preventDefault(); run(false); });
  confirmButton.addEventListener('click', function () { run(true); });
}

// ---- claims view (take / resolve / calibrate) ---------------------------

async function renderClaims(focusId, seq) {
  view.innerHTML =
    '<div class="stack"><h2>Claims &amp; calibration</h2>' +
    '<h3>Stake a claim</h3>' +
    '<form id="tf" class="stack"><div class="grid">' +
    '<label class="field"><span>Statement</span>' +
    '<input id="t-statement" placeholder="something you can later judge true or false"></label>' +
    '<label class="field"><span>Confidence %</span>' +
    '<input id="t-confidence" type="number" min="0" max="100" placeholder="0–100"></label>' +
    '</div><div class="grid">' +
    '<label class="field"><span>Resolve by (optional)</span><input id="t-resolve-by" type="date"></label>' +
    '<label class="field"><span>Tags</span><input id="t-tags" placeholder="comma-separated"></label>' +
    '</div><label class="field"><span>Reasoning (optional)</span>' +
    '<textarea id="t-body" rows="3"></textarea></label>' +
    '<div class="row"><button class="primary">Stake claim</button>' +
    '<span id="t-msg" class="muted"></span></div></form>' +
    '<div id="c-out" data-via="browse"></div></div>';

  document.getElementById('tf').addEventListener('submit', async function (e) {
    e.preventDefault();
    var statement = document.getElementById('t-statement').value.trim();
    var confidence = document.getElementById('t-confidence').value.trim();
    if (!statement) return;
    if (confidence === '') { document.getElementById('t-msg').textContent = 'confidence is required (0–100)'; return; }
    var params = { statement: statement, confidence: parseInt(confidence, 10) };
    ['resolve-by', 'tags', 'body'].forEach(function (n) {
      var v = document.getElementById('t-' + n).value.trim();
      if (v) params[n] = v;
    });
    working('t-msg', 'staking');
    try {
      var r = await api('take', params);
      var form = document.getElementById('tf');
      if (form) form.reset();
      setHtml('t-msg', 'staked ' + conceptLink(r.id) + ' at ' + r.confidence + '%');
      loadCalibration();
    } catch (err) { setHtml('t-msg', ''); setHtml('c-out', errorBox(err)); }
  });

  async function loadCalibration(first) {
    var el = document.getElementById('c-out');
    if (!el) return;
    if (first) Okb.working(el, 'scoring');
    var before = figures(el);
    var c;
    try { c = await api('calibrate', {}); }
    catch (e) { el.innerHTML = errorBox(e); return; }
    if (stale(seq)) return;
    var total = c.open.length + c.correct + c.incorrect + c.void;
    if (!total) { el.innerHTML = '<div class="empty">No claims yet — stake one above.</div>'; return; }
    var h = '<h3>Score</h3><div class="tiles">' +
      tile('Correct', c.correct) + tile('Incorrect', c.incorrect) + tile('Void', c.void) +
      tile('Brier', c.brier === null ? '—' : c.brier.toFixed(3)) + '</div>';
    if (c.buckets.length) {
      h += '<table class="tbl"><thead><tr><th>confidence</th><th>n</th><th>said</th><th>got</th></tr></thead><tbody>' +
        c.buckets.map(function (b) {
          return '<tr><td>' + esc(b.range) + '</td><td>' + b.n + '</td><td>' + b.meanConfidence + '%</td><td>' + b.hitRate + '%</td></tr>';
        }).join('') + '</tbody></table>';
    }
    if (c.open.length) {
      h += '<h3>Open claims (' + c.open.length + ')</h3>' + c.open.map(function (o) {
        return '<div class="card" data-id="' + esc(o.id) + '">' +
          '<div class="title">' + (o.overdue ? '<span class="chip warn">overdue</span> ' : '') + conceptLink(o.id, o.title) + '</div>' +
          '<div class="why">' + (o.confidence === null ? '?' : o.confidence + '%') +
          (o.resolveBy ? ' · resolve by ' + esc(o.resolveBy) : '') + '</div>' +
          '<div class="row"><button class="small" data-act="correct">Correct</button>' +
          '<button class="small" data-act="incorrect">Incorrect</button>' +
          '<button class="small" data-act="void">Void</button></div></div>';
      }).join('');
    }
    el.innerHTML = h;
    flashChanged(el, before);
    if (first && focusId) {
      var focused = Array.from(el.querySelectorAll('[data-id]')).find(function (card) { return card.dataset.id === focusId; });
      if (focused) {
        focused.querySelector('.title a')?.focus();
        focused.scrollIntoView({ block: 'center' });
      }
    }
  }

  document.getElementById('c-out').addEventListener('click', async function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    var card = btn.closest('.card');
    btn.closest('.row').querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    try {
      await api('resolve', { id: card.getAttribute('data-id'), outcome: btn.getAttribute('data-act') });
      await Okb.fileAway(card, 'done');
      loadCalibration();
    } catch (err) { setHtml('c-out', errorBox(err)); }
  });

  loadCalibration(true);
}

// ---- stats view (stats / orphans / path) --------------------------------

async function renderStats(_arg, seq) {
  view.innerHTML =
    '<div class="stack wide"><h2>Stats</h2><div id="st-out"></div>' +
    '<h3>Path between two concepts</h3>' +
    '<form id="pf" class="stack"><div class="grid three">' +
    '<label class="field"><span>From concept ID</span><input id="p-from" required></label>' +
    '<label class="field"><span>To concept ID</span><input id="p-to" required></label>' +
    '<label class="field"><span>Max path hops</span><input id="p-depth" type="number" min="0" placeholder="10"></label>' +
    '</div><div class="row"><button class="primary">Find path</button></div></form>' +
    '<div id="p-out"></div>' +
    '<h3>Orphans (no links in or out)</h3><div id="or-out" data-via="browse"></div></div>';
  working('st-out', 'counting');
  working('or-out', 'loading');
  var pathForm = document.getElementById('pf');
  var pathSubmit = pathForm.querySelector('button');
  pathForm.addEventListener('submit', findPath);

  try {
    var s = await api('stats', {});
    if (stale(seq)) return;
    setTypes(s.byType.map(function (t) { return t.type; }));
    var h = '<div class="tiles">' +
      tile('Concepts', s.concepts) + tile('Links', s.edges + (s.typedEdges ? ' · ' + s.typedEdges + ' typed' : '')) +
      tile('Tags', s.tags) + tile('Orphans', s.orphans) + tile('Inbox', s.inbox) +
      tile('Never reviewed', s.neverReviewed) + tile('Untouched >' + s.staleDays + 'd', s.stale) +
      tile('Past stale_after', s.expired, s.expired ? 'alert' : '') + '</div>' +
      '<h3>Lifecycle &amp; trust (OKF v0.2)</h3><div class="tiles">' +
      tile('Draft', s.byStatus.draft) + tile('Stable', s.byStatus.stable) + tile('Deprecated', s.byStatus.deprecated) +
      tile('Unverified', s.byTrust.unverified) + tile('Machine-confirmed', s.byTrust['machine-confirmed']) +
      tile('Human-reviewed', s.byTrust['human-reviewed'], 'good') + '</div>';
    if (s.byType.length) h += '<h3>By type</h3><div class="row">' +
      s.byType.map(function (t) { return typeChip(t.type, t.count); }).join(' ') + '</div>';
    if (s.topTags.length) h += '<h3>Top tags</h3><div class="row">' +
      s.topTags.map(function (t) { return '<span class="chip">' + esc(t.tag) + ' ' + t.count + '</span>'; }).join(' ') + '</div>';
    if (s.newest) h += '<p class="muted">freshest ' + dateOf(s.newest) + ' · oldest ' + dateOf(s.oldest) + '</p>';
    setHtml('st-out', h);
  } catch (e) { if (!stale(seq)) setHtml('st-out', errorBox(e)); }

  if (stale(seq)) return;
  async function findPath(e) {
    e.preventDefault();
    var from = document.getElementById('p-from').value.trim();
    var to = document.getElementById('p-to').value.trim();
    var el = document.getElementById('p-out');
    if (!from || !to || pathSubmit.disabled) return;
    var depth = document.getElementById('p-depth').valueAsNumber;
    var params = { from: from, to: to };
    if (Number.isFinite(depth)) params['max-depth'] = depth;
    pathSubmit.disabled = true;
    Okb.working(el, 'searching');
    try {
      var hops = await api('graph_path', params);
      if (stale(seq)) return;
      if (!hops) { el.innerHTML = '<div class="empty">No path found.</div>'; return; }
      el.innerHTML = '<div class="notice">' + hops.map(function (hp, i) {
        return (i === 0 ? '' : ' ' + DIR_MARK[hp.dir] + ' ') + conceptLink(hp.id, hp.title);
      }).join('') + '</div>';
    } catch (err) { if (!stale(seq)) el.innerHTML = errorBox(err); }
    finally { pathSubmit.disabled = false; }
  }

  try {
    var os = await api('orphans', {});
    if (stale(seq)) return;
    setHtml('or-out', os.length
      ? '<ul class="plain">' + os.map(function (o) {
          return '<li>' + conceptLink(o.id, o.title) + ' <a href="' + graphHref(o.id) + '" class="muted">graph</a></li>';
        }).join('') + '</ul>'
      : '<div class="empty">No orphans.</div>');
  } catch (e) { if (!stale(seq)) setHtml('or-out', errorBox(e)); }
}

// ---- settings view ------------------------------------------------------

async function renderBrainMounts(parent, readonly, seq) {
  parent.innerHTML = '<h3 id="brain-mount-heading" tabindex="-1">Brain folders</h3>' +
    '<p>Use named mounts to switch between local brains. Removing a mount keeps its files.</p>' +
    '<div role="status" id="brain-mount-feedback"></div><div class="stack" data-mounts-list></div>';
  var feedback = parent.querySelector('[role="status"]');
  var list = parent.querySelector('[data-mounts-list]');
  var selected = BRAIN;
  var busy = false;
  try {
    var response = await loadBrains();
    var mounts = response.brains;
    if (stale(seq)) return;
    if (selected !== BRAIN) {
      await refreshStatus();
      if (!stale(seq)) await route();
      return;
    }
  } catch (error) {
    feedback.innerHTML = errorBox(error);
    return;
  }

  function nameField(name) {
    return '<label class="field"><span>Mount name</span><input name="mountName" value="' + esc(name) +
      '" maxlength="64" required autocomplete="off" spellcheck="false"></label>';
  }

  function accessField(checked) {
    return '<label class="row"><input type="checkbox" name="readOnly"' + (checked ? ' checked' : '') + '> Read-only</label>';
  }

  function profileField(current) {
    return '<label class="field"><span>Default retrieval profile</span><select name="retrievalProfile">' +
      [['', 'Use app default'], ['lean', 'Lean'], ['balanced', 'Balanced'], ['max', 'Max']].map(function (option) {
        return '<option value="' + option[0] + '"' + (option[0] === current ? ' selected' : '') + '>' + option[1] + '</option>';
      }).join('') + '</select></label>';
  }

  function aiFields(defaults) {
    var ai = defaults || {};
    function provider(name, label, options) {
      var selected = ai[name] === 'local' ? 'ollama' : ai[name];
      return '<label class="field"><span>' + label + '</span><select name="' + name + '">' +
        '<option value="">Use app default</option>' + options.map(function (option) {
          return '<option' + (option === selected ? ' selected' : '') + '>' + esc(option) + '</option>';
        }).join('') + '</select></label>';
    }
    function model(name, label) {
      return '<label class="field"><span>' + label + '</span><input name="' + name + '" value="' + esc(ai[name] || '') +
        '" placeholder="Use default model" maxlength="256" autocomplete="off" spellcheck="false"></label>';
    }
    return '<details><summary>AI defaults for this brain</summary><div class="grid">' +
      provider('provider', 'Brain chat provider', response.providers.chat) + model('model', 'Brain chat model') +
      provider('embedProvider', 'Brain embedding provider', response.providers.embed) + model('embedModel', 'Brain embedding model') +
      '</div></details>';
  }

  function readAiDefaults(form) {
    return { provider: form.elements.provider.value, model: form.elements.model.value,
      embedProvider: form.elements.embedProvider.value, embedModel: form.elements.embedModel.value };
  }

  async function finish(next, message, showHome) {
    rememberBrain(next);
    await loadBrains();
    await refreshStatus();
    if (stale(seq)) return;
    if (showHome) { location.hash = '#home'; return; }
    await route();
    if (location.hash === '#settings/brains' && BRAIN === next) {
      var notice = document.getElementById('brain-mount-feedback');
      if (notice) {
        if (typeof message === 'string') notice.textContent = message;
        else notice.replaceChildren(message);
      }
      document.getElementById('brain-mount-heading')?.focus();
    }
  }

  function restoredReceipt(result) {
    var receipt = document.createElement('div');
    receipt.className = 'stack notice';
    receipt.innerHTML = '<p data-restored-title></p><dl class="kv">' +
      '<dt>Repository</dt><dd><code data-restored-origin></code></dd>' +
      '<dt>Branch</dt><dd><code data-restored-branch></code></dd>' +
      '<dt>Folder</dt><dd><code data-restored-path></code></dd>' +
      '<dt>Commit</dt><dd><code data-restored-commit></code></dd></dl>' +
      (result.credentialSaved ? '<p>GitHub credential saved for this brain.</p>' : '') +
      (result.warning ? '<p data-restored-warning></p>' : '') +
      '<div class="row"><button type="button">Open restored brain</button></div>';
    receipt.querySelector('[data-restored-title]').textContent = 'Restored ' + result.brain.name + '.';
    receipt.querySelector('[data-restored-origin]').textContent = result.origin;
    receipt.querySelector('[data-restored-branch]').textContent = result.branch;
    receipt.querySelector('[data-restored-path]').textContent = result.path;
    receipt.querySelector('[data-restored-commit]').textContent = result.commit;
    if (result.warning) receipt.querySelector('[data-restored-warning]').textContent = result.warning;
    receipt.querySelector('button').addEventListener('click', function () {
      var picker = document.getElementById('brain');
      if (!Array.from(picker.options).some(function (option) { return option.value === result.brain.name && !option.disabled; })) return;
      picker.value = result.brain.name;
      picker.dispatchEvent(new Event('change'));
    });
    return receipt;
  }

  async function change(button, input, next, message) {
    if (busy) return;
    busy = button.disabled = true;
    feedback.textContent = 'Saving mount settings…';
    try {
      var response = await fetch('/api/brains/mounts', {
        method: 'POST', cache: 'no-store', headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(input),
      });
      var payload = await response.json();
      if (!response.ok) throw new Error(payload.error || response.statusText);
      if (!stale(seq) && BRAIN === selected) await finish(next(payload.result), message, input.action === 'create');
    } catch (error) {
      if (!stale(seq)) feedback.innerHTML = errorBox(error);
    } finally {
      busy = button.disabled = false;
    }
  }

  list.innerHTML = (mounts.length ? mounts.map(function (mount, index) {
    return '<details class="card brain-mount-card" data-mount="' + index + '"><summary><strong>' + esc(mount.name) +
      '</strong>' + (mount.readonly ? ' <span class="muted">· Read-only</span>' : '') +
      (mount.exists ? '' : ' <span class="muted">· Folder missing</span>') + '</summary>' +
      '<div class="stack brain-mount-body">' +
      (mount.exists && mount.name !== BRAIN ? '<div><button type="button" data-mount-open>Open brain</button></div>' : '') +
      (readonly ? '' : '<form class="stack" data-mount-edit><div class="grid">' + nameField(mount.name) + profileField(mount.retrievalProfile) +
        '</div>' + accessField(mount.readonly) + aiFields(mount.ai) +
        '<div class="row"><button type="submit">Save mount</button><button type="button" data-mount-remove>Remove mount</button></div></form>') +
      '</div></details>';
  }).join('') : '<p class="muted">No named brain folders.</p>') +
    (readonly ? '<p class="notice">Switch to a writable brain to change the mount registry.</p>' :
      '<details class="card brain-mount-card"><summary>Add a brain folder</summary><form class="stack brain-mount-body" data-mount-add>' +
      '<div class="grid">' + nameField('') + '<label class="field"><span>Folder action</span><select name="action">' +
      '<option value="register">Register an existing folder</option><option value="create">Create a new brain folder</option>' +
      '</select></label></div><label class="field"><span>Absolute folder path</span>' +
      '<input name="path" maxlength="4096" required autocomplete="off" spellcheck="false"></label>' +
      '<p class="muted">Create accepts a new path or an empty folder.</p>' + profileField() + accessField(false) + aiFields() +
      '<div class="row"><button type="submit" class="primary">Add brain folder</button></div></form></details>' +
      '<details class="card brain-mount-card" data-mount-restore-panel><summary>Restore from GitHub</summary>' +
      '<form class="stack brain-mount-body" data-mount-restore autocomplete="off">' +
      '<label class="field"><span>Restored brain name</span><input name="mountName" maxlength="64" required spellcheck="false"></label>' +
      '<label class="field"><span>Existing parent folder</span><input name="parent" maxlength="4096" required spellcheck="false" placeholder="Absolute folder path"></label>' +
      '<label class="field"><span>GitHub HTTPS URL</span><input type="url" name="url" maxlength="2048" required spellcheck="false" placeholder="https://github.com/owner/repository.git"></label>' +
      '<label class="field"><span>Branch</span><input name="branch" value="main" maxlength="255" required spellcheck="false"></label>' +
      '<p class="muted">Restore creates a new folder inside the selected parent.</p>' +
      '<details data-restore-auth><summary>Private repository</summary><div class="stack brain-mount-body">' +
      '<label class="field"><span>GitHub login</span><input name="login" maxlength="39" spellcheck="false"></label>' +
      '<label class="field"><span>GitHub personal access token</span><input type="password" name="token" maxlength="267" autocomplete="new-password" spellcheck="false"></label>' +
      '<label class="row"><input type="checkbox" name="saveCredential" disabled> Save credential for future sync</label>' +
      '</div></details><div class="row"><button type="submit" class="primary">Restore brain</button></div>' +
      '<div role="status"></div></form></details>');

  list.querySelectorAll('[data-mount]').forEach(function (row) {
    var mount = mounts[Number(row.dataset.mount)];
    var open = row.querySelector('[data-mount-open]');
    var form = row.querySelector('[data-mount-edit]');
    if (open) open.addEventListener('click', function () {
      if (busy) return;
      busy = open.disabled = true;
      finish(mount.name, 'Opened ' + mount.name + '.').catch(function (error) {
        if (!stale(seq)) feedback.innerHTML = errorBox(error);
      }).finally(function () { busy = open.disabled = false; });
    });
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var input = { action: 'update', previous: mount.name, name: form.elements.mountName.value,
        readonly: form.elements.readOnly.checked, retrievalProfile: form.elements.retrievalProfile.value, ai: readAiDefaults(form) };
      change(form.querySelector('button[type=submit]'), input, function (result) {
        return selected === mount.name ? result.name : selected;
      }, 'Mount settings saved.');
    });
    row.querySelector('[data-mount-remove]').addEventListener('click', function (event) {
      change(event.currentTarget, { action: 'remove', previous: mount.name }, function () {
        return selected === mount.name ? '' : selected;
      }, 'Mount removed. Its files are still in the folder.');
    });
  });
  var add = list.querySelector('[data-mount-add]');
  if (add) add.addEventListener('submit', function (event) {
    event.preventDefault();
    var input = {
      action: add.elements.action.value, name: add.elements.mountName.value,
      path: add.elements.path.value, readonly: add.elements.readOnly.checked, retrievalProfile: add.elements.retrievalProfile.value, ai: readAiDefaults(add),
    };
    change(add.querySelector('button[type=submit]'), input, function (result) { return result.name; }, 'Brain folder added.');
  });
  var restore = list.querySelector('[data-mount-restore]');
  if (!restore) return;
  var restorePanel = restore.closest('[data-mount-restore-panel]');
  var restoreAuth = restore.querySelector('[data-restore-auth]');
  var restoreToken = restore.elements.token;
  var rememberCredential = restore.elements.saveCredential;
  var restoreFeedback = restore.querySelector('[role="status"]');
  var restoreControls = restore.querySelectorAll('input, button');
  function clearRestoreCredential() {
    restoreToken.value = '';
    rememberCredential.checked = false;
    rememberCredential.disabled = true;
  }
  restoreToken.addEventListener('input', function () {
    rememberCredential.disabled = !restoreToken.value;
    if (rememberCredential.disabled) rememberCredential.checked = false;
  });
  [restorePanel, restoreAuth].forEach(function (details) {
    details.addEventListener('toggle', function () { if (!details.open) clearRestoreCredential(); });
  });
  restore.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (busy || stale(seq) || selected !== BRAIN) return;
    var login = restoreAuth.open ? restore.elements.login.value.trim() : '';
    var token = restoreAuth.open ? restoreToken.value : '';
    if (Boolean(login) !== Boolean(token)) {
      restoreFeedback.innerHTML = errorBox(new Error('Enter both the GitHub login and token for a private repository.'));
      (login ? restoreToken : restore.elements.login).focus();
      return;
    }
    var input = {
      action: 'restore', name: restore.elements.mountName.value, parent: restore.elements.parent.value,
      url: restore.elements.url.value, branch: restore.elements.branch.value,
      ...(token ? { login: login, token: token, saveCredential: rememberCredential.checked } : {}),
    };
    clearRestoreCredential();
    busy = true;
    restoreControls.forEach(function (control) { control.disabled = true; });
    restoreFeedback.textContent = 'Restoring the GitHub branch…';
    try {
      var response = await fetch('/api/brains', {
        method: 'POST', cache: 'no-store', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(input),
      });
      var payload = await response.json();
      if (!response.ok) throw new Error(payload.error || response.statusText);
      if (!stale(seq) && selected === BRAIN) await finish(selected, restoredReceipt(payload.result));
    } catch (error) {
      if (!stale(seq) && selected === BRAIN) restoreFeedback.innerHTML = errorBox(error);
    } finally {
      busy = false;
      restoreControls.forEach(function (control) { control.disabled = false; });
      clearRestoreCredential();
    }
  });
}

function mountBundleWatch(panel, readonly, seq) {
  var start = panel.querySelector('[data-start-watch]');
  var stop = panel.querySelector('[data-stop-watch]');
  var message = panel.querySelector('[role="status"]');
  var status = null;
  var running;
  var timer;
  var active = function () { return !stale(seq) && panel.isConnected; };

  function paint(error) {
    start.disabled = Boolean(running || readonly || status?.active);
    stop.disabled = Boolean(running || !status?.active);
    var text = error || status?.error;
    if (!text) {
      if (readonly && !status?.active) text = 'Watching requires a writable brain.';
      else if (status?.indexing) text = 'Refreshing search and graph…';
      else if (status?.active && status.lastIndexedAt) text = 'Watching. Last refresh ' + new Date(status.lastIndexedAt).toLocaleTimeString() + '.';
      else text = status?.active ? 'Watching.' : 'Watching is off.';
    }
    if (message.textContent !== text) message.textContent = text;
  }

  async function update(action) {
    if (!active() || running) return;
    clearTimeout(timer);
    running = true;
    if (action) paint(action === 'start' ? 'Starting watch…' : 'Stopping watch…');
    var error;
    try {
      var res = await fetch('/api/brains/watch', action ? {
        method: 'POST', headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ action: action }),
      } : { headers: headers(), cache: 'no-store' });
      var payload = await res.json();
      if (!res.ok) throw new Error(payload.error || res.statusText);
      status = payload.result;
      if (active() && status?.lastIndexedAt && !STATUS?.hasIndex) void refreshStatus();
    } catch (e) {
      error = e.message;
    } finally {
      running = false;
      if (active()) {
        paint(error);
        if (status?.active) timer = setTimeout(update, 1200);
      }
    }
  }

  start.addEventListener('click', function () { void update('start'); });
  stop.addEventListener('click', function () { void update('stop'); });
  void update();
}

function mountNoteUsageSettings(panel) {
  var enable = panel.querySelector('[data-usage-enable]');
  var disable = panel.querySelector('[data-usage-disable]');
  var status = panel.querySelector('[role="status"]');
  async function update(enabled) {
    enable.disabled = disable.disabled = true;
    try {
      var state = await api('note_usage_settings', enabled === undefined ? {} : { mode: enabled ? 'on' : 'off' });
      enable.hidden = state.enabled;
      disable.hidden = !state.enabled;
      status.textContent = state.enabled ? 'Counting local usage.' : 'Local counts are off.';
    } catch (error) { status.textContent = error.message; }
    finally { enable.disabled = disable.disabled = false; }
  }
  enable.addEventListener('click', function () { void update(true); });
  disable.addEventListener('click', function () { void update(false); });
  void update();
}

// The facilitator's controls for an opt-in usability session (docs/USABILITY.md).
// Each control that acts is replaced by the next one, so focus moves with it.
function mountUsabilitySession(panel, seq) {
  var brain = BRAIN;
  var state = panel.querySelector('[data-usability-state]');
  var feedback = panel.querySelector('[data-usability-feedback]');
  var idle = panel.querySelector('[data-usability-idle]');
  var active = panel.querySelector('[data-usability-active]');
  var next = panel.querySelector('[data-usability-next]');
  var openTask = panel.querySelector('[data-usability-open]');
  var stored = panel.querySelector('[data-usability-stored]');
  var start = panel.querySelector('[data-usability-start]');
  var stop = panel.querySelector('[data-usability-stop]');
  var save = panel.querySelector('[data-usability-export]');
  var clear = panel.querySelector('[data-usability-clear]');
  var label = next.elements.label;
  var controls = Array.from(panel.querySelectorAll('button, input'));
  var task = null;
  var busy = false;

  function current() { return panel.isConnected && !stale(seq) && brain === BRAIN; }
  function notice(message, error) {
    feedback.className = error ? 'error' : message ? 'notice' : '';
    feedback.textContent = message;
  }
  function count(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function paint(status) {
    task = status.task;
    idle.hidden = status.recording;
    active.hidden = !status.recording;
    next.hidden = Boolean(task);
    openTask.hidden = !task;
    stored.hidden = !status.sessions;
    panel.querySelector('#usability-open-task').textContent = task ? 'Task ' + task + ' is open.' : '';
    state.textContent = status.recording
      ? 'Recording since ' + new Date(status.startedAt).toLocaleTimeString() + '. ' + count(status.events, 'event', 'events') + ' so far.'
      : 'Not recording.' + (status.sessions ? ' ' + count(status.sessions, 'session is', 'sessions are') + ' stored for this brain.' : '');
    if (STATUS && STATUS.usabilityRecording !== status.recording) {
      STATUS.usabilityRecording = status.recording;
      paintStatus();
    }
  }
  // `done` returns the control to focus next. After an error, focus goes back to the trigger.
  async function act(trigger, working, request, done) {
    if (busy || !current()) return;
    busy = true;
    controls.forEach(function (control) { control.disabled = true; });
    notice(working);
    var focus = trigger;
    try {
      var result = await request();
      if (!current()) return;
      focus = done(result);
    } catch (error) {
      if (current()) notice(error.message, true);
    } finally {
      busy = false;
      if (current()) {
        controls.forEach(function (control) { control.disabled = false; });
        // Leave focus alone when the person has moved on to another part of the page.
        if (document.activeElement === document.body || panel.contains(document.activeElement)) focus.focus();
      }
    }
  }
  function change(trigger, working, op, params, message, focus) {
    return act(trigger, working, function () { return api(op, params); }, function (status) {
      paint(status);
      notice(message);
      return focus;
    });
  }

  start.addEventListener('click', function () {
    void change(start, 'Starting session…', 'usability_session', { action: 'start' }, 'Recording started.', label);
  });
  stop.addEventListener('click', function () {
    void change(stop, 'Stopping session…', 'usability_session', { action: 'stop' },
      'Recording stopped. Export the session before you clear it.', save);
  });
  next.addEventListener('submit', function (event) {
    event.preventDefault();
    var name = label.value.trim();
    if (!name) return;
    void act(label, 'Starting task…', function () { return api('usability_task', { action: 'start', label: name }); }, function (status) {
      label.value = '';
      paint(status);
      notice('Task ' + name + ' started.');
      return state;
    });
  });
  openTask.addEventListener('click', function (event) {
    var button = event.target.closest('button[data-outcome]');
    if (!button || !task) return;
    var name = task;
    void change(button, 'Ending task…', 'usability_task', { action: 'end', label: name, outcome: button.dataset.outcome },
      'Task ' + name + ' ended as ' + button.dataset.outcome.replace('_', ' ') + '.', label);
  });
  save.addEventListener('click', function () {
    void act(save, 'Preparing the export…', function () { return api('usability_export', {}); }, function (exported) {
      var events = exported.sessions.reduce(function (total, session) { return total + session.events.length; }, 0);
      saveFile('okbrain-usability.json', JSON.stringify(exported, null, 2) + '\n', 'application/json');
      notice('Saving okbrain-usability.json with ' + count(exported.sessions.length, 'session', 'sessions') + ' and ' +
        count(events, 'event', 'events') + '.');
      return save;
    });
  });
  clear.addEventListener('click', function () {
    if (!confirm('Delete every stored usability session for this brain from this device? A recording session stops.')) return;
    void change(clear, 'Clearing sessions…', 'usability_session', { action: 'clear' }, 'Stored sessions cleared.', start);
  });

  api('usability_session', {}).then(function (status) {
    if (current()) paint(status);
  }).catch(function (error) {
    if (current()) state.textContent = error.message;
  });
}

function mountCacheSettings(panel) {
  var form = panel.querySelector('form');
  var restore = panel.querySelector('[data-cache-sqlite]');
  var message = panel.querySelector('[role="status"]');
  var active = panel.querySelector('[data-cache-backend]');
  function show(backend) {
    active.textContent = backend === 'postgres' ? 'PostgreSQL with pgvector' : 'SQLite';
    if (restore) restore.hidden = backend !== 'postgres';
  }
  show(STATUS?.cacheBackend);
  if (!form) return;
  var connect = form.querySelector('button');
  var input = form.elements.connection;
  async function save(backend, connection) {
    connect.disabled = restore.disabled = true;
    message.textContent = backend === 'postgres' ? 'Checking the local database…' : 'Switching to SQLite…';
    try {
      var state = await api('cache_settings', { backend: backend, connection: connection });
      input.value = '';
      show(state.backend);
      message.textContent = 'Cache selection saved. Use Re-index to refresh search and graph. Run Embed if you use vector search.';
      await refreshStatus();
    } catch (error) { message.textContent = error.message; }
    finally { connect.disabled = restore.disabled = false; }
  }
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    void save('postgres', input.value);
  });
  restore.addEventListener('click', function () { void save('sqlite'); });
}

function mountGitSync(panel, seq) {
  var brain = BRAIN;
  var setup = panel.querySelector('[data-sync-setup]');
  var identity = panel.querySelector('[data-sync-identity]');
  var origin = panel.querySelector('[data-sync-origin]');
  var destinations = panel.querySelector('[data-sync-destinations]');
  var originManage = destinations.querySelector('[data-sync-origin-manage]');
  var originChange = originManage.querySelector('form');
  var previewChange = originChange.querySelector('[type="submit"]');
  var previewDisconnect = originManage.querySelector('[data-preview-origin-disconnect]');
  var originPreview = originManage.querySelector('[data-sync-origin-preview]');
  var originConfirm = originPreview.querySelector('[data-confirm-origin-change]');
  var originCancel = originPreview.querySelector('[data-cancel-origin-change]');
  var originFeedback = originManage.querySelector('[data-origin-feedback]');
  var github = panel.querySelector('[data-sync-github]');
  var credential = github.querySelector('form');
  var saveCredential = credential.querySelector('[type="submit"]');
  var removeCredential = github.querySelector('[data-remove-sync-credential]');
  var credentialFeedback = github.querySelector('[role="status"]');
  var sync = panel.querySelector('[data-sync-run]');
  var runButton = sync.querySelector('[type="submit"]');
  var refreshButton = sync.querySelector('[data-sync-refresh]');
  var stateLine = panel.querySelector('[data-sync-state]');
  var feedback = panel.querySelector('[data-sync-feedback]');
  var recovery = panel.querySelector('[data-sync-recovery]');
  var settings, rebase, credentialRepository, focusAfter, busy = false;
  var approvedOrigin, originRevision = 0;

  function active() { return panel.isConnected && !stale(seq) && brain === BRAIN; }
  function notice(message, error) {
    feedback.className = error ? 'error' : message ? 'notice' : '';
    feedback.textContent = message;
  }
  function updateButtons() {
    identity.querySelector('button').disabled = busy;
    origin.querySelector('button').disabled = busy;
    previewChange.disabled = previewDisconnect.disabled = busy || !rebase || rebase.inProgress || !settings?.originConfigured;
    originConfirm.disabled = previewChange.disabled || !approvedOrigin;
    originCancel.disabled = busy;
    saveCredential.disabled = removeCredential.disabled = busy;
    refreshButton.disabled = busy;
    runButton.disabled = busy || !settings?.identityReady || settings.repository === 'unavailable' || !rebase || rebase.inProgress;
    recovery.querySelectorAll('button, select, textarea').forEach(function (control) { control.disabled = busy; });
  }
  async function perform(message, action) {
    if (busy || !active()) return;
    busy = true;
    updateButtons();
    if (message !== undefined) notice(message);
    try { await action(); }
    catch (error) { if (active()) notice(error.message, true); }
    finally {
      busy = false;
      if (active()) {
        updateButtons();
        if (focusAfter) focusAfter.focus();
      }
      focusAfter = undefined;
    }
  }

  function showSettings(next) {
    if (!active()) return;
    var first = !settings;
    settings = next;
    var available = next.repository !== 'unavailable';
    stateLine.textContent = next.reason || (next.repository === 'new' ? 'Set a Git identity to start tracking this brain.' :
      next.identityReady ? 'Git is ready for this brain.' : 'Set a Git identity before syncing.');
    if (first) setup.open = available && (next.repository === 'new' || !next.identityReady);
    setup.hidden = !available;
    identity.elements.name.value = next.name || '';
    identity.elements.email.value = next.email || '';
    origin.parentElement.hidden = next.originConfigured;
    destinations.hidden = !next.originConfigured;
    destinations.querySelector('[data-sync-fetch]').textContent = next.fetch || 'Configured in Git';
    destinations.querySelector('[data-sync-push]').textContent = next.push || 'Configured in Git';
    clearOriginPreview();
  }

  function originNotice(message, error) {
    originFeedback.className = error ? 'error' : message ? 'notice' : '';
    originFeedback.textContent = message;
    originFeedback.hidden = !message;
  }
  function clearOriginPreview() {
    ++originRevision;
    approvedOrigin = undefined;
    originPreview.hidden = true;
    originConfirm.disabled = true;
  }
  function showOriginDestination(key, destination) {
    var section = originPreview.querySelector('[data-origin-destination="' + key + '"]');
    section.hidden = !destination;
    ['origin', 'fetch', 'push'].forEach(function (field) {
      section.querySelector('[data-origin-url="' + field + '"]').textContent = destination?.[field] || 'Not configured';
    });
  }
  function reviewOrigin(change) {
    if (previewChange.disabled || !active() || !originManage.open) return;
    var target = change === 'replace' ? originChange.elements.url.value.trim() : undefined;
    clearOriginPreview();
    var revision = originRevision;
    notice('');
    void perform(undefined, async function () {
      originNotice('Reading Git destinations…');
      try {
        var next = await api('sync_settings', { action: 'origin-preview', change: change, url: target });
        if (!active() || !originManage.open || revision !== originRevision) return;
        if (next?.change !== change || typeof next.approval !== 'string' || !next.approval || !next.current ||
            (change === 'replace' ? !next.proposed : next.proposed !== null)) throw new Error('Could not verify the Git origin. Preview the change again.');
        approvedOrigin = { action: 'origin-apply', change: change, url: target, approval: next.approval };
        showOriginDestination('current', next.current);
        showOriginDestination('proposed', next.proposed);
        originPreview.querySelector('[data-origin-effect]').textContent =
          (change === 'replace' ? 'Git will use the new fetch and push destinations. ' : 'Git will remove origin so future syncs can commit locally. ') +
          'This clears upstream tracking and local push bindings to the current origin. Local files, commits, and branches stay available. ' +
          'The change only updates local Git settings.';
        originConfirm.textContent = change === 'replace' ? 'Replace origin' : 'Disconnect origin';
        originConfirm.classList.toggle('danger', change === 'disconnect');
        originPreview.hidden = false;
        originNotice('');
        focusAfter = originPreview.querySelector('h4');
      } catch (error) {
        if (active() && originManage.open && revision === originRevision) {
          originNotice(error.message, true);
          focusAfter = change === 'replace' ? previewChange : previewDisconnect;
        }
      }
    });
  }
  originManage.addEventListener('toggle', function () {
    if (!originManage.open) { clearOriginPreview(); originNotice(''); }
  });
  originChange.elements.url.addEventListener('input', function () { clearOriginPreview(); originNotice(''); });
  originChange.addEventListener('submit', function (event) {
    event.preventDefault();
    reviewOrigin('replace');
  });
  previewDisconnect.addEventListener('click', function () { reviewOrigin('disconnect'); });
  originCancel.addEventListener('click', function () {
    if (!approvedOrigin) return;
    var trigger = approvedOrigin.change === 'replace' ? previewChange : previewDisconnect;
    clearOriginPreview();
    originNotice('');
    trigger.focus();
  });
  originConfirm.addEventListener('click', function () {
    if (originConfirm.disabled || !approvedOrigin || !originManage.open || !active()) return;
    var input = approvedOrigin;
    if (input.change === 'replace' && input.url !== originChange.elements.url.value.trim()) {
      clearOriginPreview();
      originNotice('Preview the current URL before replacing origin.', true);
      return;
    }
    clearOriginPreview();
    void perform(undefined, async function () {
      var replace = input.change === 'replace';
      originNotice(replace ? 'Replacing origin…' : 'Disconnecting origin…');
      var next;
      try {
        next = await api('sync_settings', input);
      } catch (error) {
        if (!active()) return;
        await refresh().catch(function () {});
        if (!active()) return;
        if (!destinations.hidden && originManage.open) {
          originNotice(error.message, true);
          focusAfter = replace ? previewChange : previewDisconnect;
        } else {
          originNotice('');
          notice(error.message, true);
          focusAfter = refreshButton;
        }
        return;
      }
      if (!active()) return;
      originChange.reset();
      showSettings(next);
      credential.reset();
      credential.parentElement.hidden = true;
      credentialFeedback.textContent = '';
      github.querySelector('[data-sync-github-status]').textContent = '';
      var outcome = replace ? 'Origin replaced. Use Sync now when you are ready to connect.' : 'Origin disconnected. Future syncs will commit locally.';
      originNotice('');
      if (replace && originManage.open) originNotice(outcome);
      else notice(outcome);
      var credentialReady = await refreshCredential();
      if (!active()) return;
      if (!credentialReady) {
        github.hidden = false;
        github.open = true;
      }
      focusAfter = replace ? originManage.querySelector('summary') : refreshButton;
    });
  });

  async function githubCredential(input) {
    var response = await fetch('/api/brains/sync-github', {
      method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(input), cache: 'no-store',
    });
    var payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Could not update the GitHub credential.');
    return payload.result;
  }
  function showCredential(next) {
    if (!active()) return;
    if (credentialRepository !== next.repository) credential.reset();
    credentialRepository = next.repository;
    github.hidden = !next.repository && !next.hasToken;
    credential.parentElement.hidden = !next.repository;
    github.querySelector('[data-sync-github-repo]').textContent = next.repository || '';
    github.querySelector('[data-sync-github-status]').textContent = !next.hasToken ? '' :
      next.savedFor === next.repository ? 'Credential saved for this repository.' : 'The saved credential for ' + next.savedFor + ' is inactive.';
    saveCredential.textContent = next.hasToken ? 'Replace GitHub credential' : 'Save GitHub credential';
    removeCredential.parentElement.hidden = !next.hasToken;
  }
  async function refreshCredential() {
    try {
      showCredential(await githubCredential({ action: 'status' }));
      if (active()) credentialFeedback.textContent = '';
      return true;
    } catch (error) {
      if (active()) credentialFeedback.textContent = error.message;
      return false;
    }
  }
  function changeCredential(input) {
    void perform(undefined, async function () {
      credentialFeedback.textContent = input.action === 'save' ? 'Saving GitHub credential…' : 'Removing GitHub credential…';
      try {
        var next = await githubCredential(input);
        if (!active()) return;
        credential.reset();
        showCredential(next);
        credentialFeedback.textContent = input.action === 'save' ? 'GitHub credential saved.' : 'GitHub credential removed.';
        github.hidden = false;
        focusAfter = input.action === 'save' ? saveCredential : next.repository ? credential.elements.login : github.querySelector('summary');
      } catch (error) {
        if (active()) {
          credentialFeedback.textContent = error.message;
          focusAfter = credential.elements.token;
        }
      }
    });
  }
  github.addEventListener('toggle', function () { if (!github.open) credential.elements.token.value = ''; });
  credential.addEventListener('submit', function (event) {
    event.preventDefault();
    var token = credential.elements.token.value;
    credential.elements.token.value = '';
    changeCredential({ action: 'save', login: credential.elements.login.value, token: token });
  });
  removeCredential.addEventListener('click', function () {
    credential.elements.token.value = '';
    changeCredential({ action: 'remove' });
  });

  function version(label, side, open) {
    var details = document.createElement('details');
    details.open = open;
    details.innerHTML = '<summary>' + label + '</summary>' +
      (side.kind === 'text' ? '<pre class="source-markdown"></pre>' : '<p class="muted"></p>');
    details.lastElementChild.textContent = side.kind === 'text' ? side.text :
      side.kind === 'deleted' ? 'File deleted in this version.' : 'Text preview unavailable.';
    return details;
  }
  function showRecovery(next) {
    if (!active()) return;
    rebase = next;
    recovery.hidden = !next.inProgress;
    recovery.replaceChildren();
    if (next.inProgress) {
      var selected = next.preview;
      recovery.innerHTML = '<div class="card stack"><h4>Resolve sync conflicts</h4>' +
        (next.notice ? '<p>' + esc(next.notice) + '</p>' : '') +
        (next.conflicts.length ? '<form class="stack" data-review-conflict><label class="field"><span id="sync-conflict-path">Conflicting file</span>' +
          '<select name="path" aria-labelledby="sync-conflict-path">' + next.conflicts.map(function (path) { return '<option value="' + esc(path) + '">' + esc(path) + '</option>'; }).join('') +
          '</select></label><div class="row"><button type="submit">Preview conflict</button></div></form>' :
          next.canContinue ? '<p>All conflicts are staged. Continue the rebase to finish or review the next conflict.</p>' : '') +
        '<div class="stack" data-conflict-preview></div><div class="row">' +
        (next.canContinue ? '<button type="button" class="primary" data-continue-rebase>Continue rebase</button>' : '') +
        (next.canAbort ? '<button type="button" data-abort-rebase>Abort rebase</button>' : '') + '</div></div>';
      var review = recovery.querySelector('[data-review-conflict]');
      var preview = recovery.querySelector('[data-conflict-preview]');
      if (review && selected) review.elements.path.value = selected.path;
      review?.elements.path.addEventListener('change', function () { preview.replaceChildren(); });
      review?.addEventListener('submit', function (event) {
        event.preventDefault();
        var path = review.elements.path.value;
        void perform('Reading versions…', async function () {
          var result = await api('sync_recovery', { action: 'preview', path: path });
          if (!active()) return;
          showRecovery(result);
          notice('');
          focusAfter = recovery.querySelector('[name="choice"]');
        });
      });
      for (var action of ['continue', 'abort']) wireRebaseAction(action);
      if (selected) mountResolution(preview, selected);
    }
    updateButtons();
  }
  function wireRebaseAction(action) {
    var abort = action === 'abort';
    recovery.querySelector('[data-' + action + '-rebase]')?.addEventListener('click', function () {
      if (busy || !active() || !confirm(abort
        ? 'Abort this rebase and restore the files from before it began? Edits made during conflict resolution will be discarded.'
        : 'Continue the rebase with these staged resolutions? Publish later with Sync now.')) return;
      void perform(abort ? 'Aborting rebase…' : 'Continuing rebase…', async function () {
        var next = await api('sync_recovery', { action: action, confirm: true });
        if (!active()) return;
        showRecovery(next);
        var outcome = next.inProgress ? next.notice || 'Review the remaining conflicts.' :
          abort ? 'Rebase aborted. Local commits are available.' : 'Rebase complete. Use Sync now when you are ready to publish.';
        notice([outcome, next.indexWarning].filter(Boolean).join(' '));
        focusAfter = recovery.querySelector('[data-review-conflict] button, [data-continue-rebase], [data-abort-rebase]') || refreshButton;
      });
    });
  }
  function mountResolution(panel, preview) {
    panel.replaceChildren(version('Local changes', preview.local, true), version('Upstream changes', preview.upstream, true),
      version('Common base', preview.base, false), version('Current working copy', preview.worktree, false));
    if (preview.worktree.kind === 'unavailable' || (!preview.canManual &&
        preview.local.kind === 'unavailable' && preview.upstream.kind === 'unavailable')) {
      panel.insertAdjacentHTML('beforeend', '<p>Git sync can stage resolutions for regular UTF-8 files up to 256 KiB.</p>');
      return;
    }
    panel.insertAdjacentHTML('beforeend',
      '<form class="stack"><label class="field"><span id="sync-conflict-choice">Resolution</span><select name="choice" aria-labelledby="sync-conflict-choice" required>' +
      '<option value="">Choose a resolution</option>' +
      (preview.local.kind === 'unavailable' ? '' : '<option value="local">' +
        (preview.local.kind === 'deleted' ? 'Delete file as in local changes' : 'Keep local version') + '</option>') +
      (preview.upstream.kind === 'unavailable' ? '' : '<option value="upstream">' +
        (preview.upstream.kind === 'deleted' ? 'Delete file as upstream did' : 'Use upstream version') + '</option>') +
      (preview.canManual ? '<option value="manual">Edit merged text</option>' : '') + '</select></label>' +
      (preview.canManual ? '<label class="field" hidden><span>Merged file text</span><textarea name="text" rows="10" maxlength="262144"></textarea></label>' : '') +
      '<div class="row"><button type="submit">Stage resolution</button></div></form>');
    var form = panel.querySelector('form');
    var choice = form.elements.choice;
    var manual = form.elements.text;
    if (manual) {
      manual.value = preview.worktree.text ?? preview.local.text ?? preview.upstream.text ?? '';
      choice.addEventListener('change', function () {
        manual.parentElement.hidden = choice.value !== 'manual';
      });
    }
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var selected = choice.value;
      if (!selected) return;
      void perform('Staging resolution…', async function () {
        var next = await api('sync_recovery', { action: 'resolve', path: preview.path, approval: preview.approval,
          choice: selected, text: selected === 'manual' ? manual.value : undefined });
        if (!active()) return;
        showRecovery(next);
        notice('Staged the resolution for ' + preview.path + '.');
        focusAfter = recovery.querySelector('[data-review-conflict] button, [data-continue-rebase], [data-abort-rebase]') || refreshButton;
      });
    });
  }
  async function refresh() {
    var results = await Promise.allSettled([api('sync_settings', { action: 'status' }), api('sync_recovery', { action: 'status' }), refreshCredential()]);
    if (!active()) return;
    if (results[0].status === 'fulfilled') showSettings(results[0].value);
    if (results[1].status === 'fulfilled') showRecovery(results[1].value);
    else rebase = undefined;
    var failure = results.find(function (result) { return result.status === 'rejected'; });
    if (failure) throw failure.reason;
  }

  identity.addEventListener('submit', function (event) {
    event.preventDefault();
    void perform('Saving Git identity…', async function () {
      var next = await api('sync_settings', { action: 'identity', name: identity.elements.name.value, email: identity.elements.email.value });
      if (!active()) return;
      showSettings(next);
      notice('Git identity saved for this brain.');
    });
  });
  origin.addEventListener('submit', function (event) {
    event.preventDefault();
    void perform('Saving origin…', async function () {
      var next = await api('sync_settings', { action: 'origin', url: origin.elements.url.value });
      if (!active()) return;
      origin.reset();
      showSettings(next);
      await refreshCredential();
      if (!active()) return;
      notice('Origin saved. Sync now connects using this device’s Git credentials.');
      focusAfter = refreshButton;
    });
  });
  refreshButton.addEventListener('click', function () {
    void perform('Checking Git…', async function () {
      await refresh();
      if (!active()) return;
      if (settings.repository !== 'ready') { notice(''); return; }
      var status = await api('sync', { status: true });
      if (!active()) return;
      notice(status.repo ? [status.branch || 'Detached HEAD', status.dirty + ' changed paths',
        status.ahead === null ? '' : status.ahead + ' ahead, ' + status.behind + ' behind'].filter(Boolean).join(' · ') : '');
    });
  });
  sync.addEventListener('submit', function (event) {
    event.preventDefault();
    if (runButton.disabled) return;
    var message = sync.elements.message.value.trim();
    void perform('Syncing this brain…', async function () {
      var result;
      try { result = await appWork(api('sync', message ? { message: message } : {})); }
      finally { if (active()) await refresh().catch(function () {}); }
      if (!active()) return;
      sync.reset();
      notice([result.committed ? 'Local commit saved (' + result.committed + ').' : 'No local changes to commit.',
        result.pulled ? 'Pulled upstream changes.' : '', result.pushed ? 'Pushed changes.' : '', result.indexWarning].filter(Boolean).join(' '));
    });
  });
  void perform('Checking Git…', async function () { await refresh(); if (active()) notice(''); });
}

function mountMaintenanceSchedule(panel, readonly, seq) {
  var headersForBrain = headers();
  var brain = BRAIN;
  var jobLabels = { index: 'Re-index', review: 'Review queue', doctor: 'Doctor', rss: 'Pull saved RSS feeds', embed: 'Build embeddings' };
  var statusLabels = { running: 'Running', completed: 'Completed', failed: 'Failed', skipped: 'Skipped', interrupted: 'Interrupted' };
  panel.innerHTML = '<summary>Schedule maintenance</summary><div class="stack brain-mount-body">' +
    '<p>Maintenance runs while the local app or server is open. Missed runs are combined into one run when it reopens.</p>' +
    (readonly ? '<p class="muted">Open a writable brain to change its schedule.</p>' : '') +
    '<p data-schedule-state role="status">Loading maintenance schedule…</p><dl class="kv">' +
    '<dt>Next run</dt><dd data-schedule-next></dd><dt>Latest run</dt><dd data-schedule-latest></dd>' +
    '<dt>Scheduled jobs</dt><dd data-schedule-jobs></dd></dl>' +
    '<div data-schedule-results hidden></div><form class="stack"><label class="field"><span id="maintenance-cadence-label">Run schedule</span>' +
    '<select name="cadence" aria-labelledby="maintenance-cadence-label"><option value="6h">Every 6 hours</option>' +
    '<option value="daily" selected>Daily</option><option value="weekly">Weekly</option></select></label>' +
    '<div class="row">' + ['index', 'review', 'doctor'].map(function (job) {
      return '<label class="row"><input type="checkbox" name="job" value="' + job + '" checked> ' + jobLabels[job] + '</label>';
    }).join('') + '</div>' +
    '<div data-schedule-network hidden><div class="stack"><div data-schedule-option="rss" hidden>' +
    '<label class="row"><input type="checkbox" name="job" value="rss" aria-describedby="maintenance-rss"> ' + jobLabels.rss + '</label>' +
    '<p class="muted" id="maintenance-rss"></p></div>' +
    '<div data-schedule-option="embed" hidden>' +
    '<label class="row"><input type="checkbox" name="job" value="embed" aria-describedby="maintenance-embed"> ' + jobLabels.embed + '</label>' +
    '<dl class="kv" id="maintenance-embed"><dt>Provider</dt><dd data-embed-provider></dd><dt>Model</dt><dd><code data-embed-model></code></dd>' +
    '<dt>Endpoint</dt><dd><code data-embed-endpoint></code></dd><dt>Public notes per run</dt><dd data-embed-limit></dd></dl></div></div></div>' +
    '<p data-schedule-approval class="muted" role="status" hidden></p><div class="row">' +
    '<span><button type="submit" class="primary" disabled>Save schedule</button></span><span data-schedule-pause hidden>' +
    '<button type="button">Pause schedule</button></span><span data-schedule-remove hidden>' +
    '<button type="button">Remove schedule</button></span></div></form><div data-schedule-feedback role="status"></div></div>';
  var form = panel.querySelector('form');
  var cadence = form.elements.cadence;
  var jobs = Array.from(form.elements.job);
  var pause = panel.querySelector('[data-schedule-pause] button');
  var remove = panel.querySelector('[data-schedule-remove] button');
  var save = form.querySelector('[type="submit"]');
  var stateLine = panel.querySelector('[data-schedule-state]');
  var approvalLine = panel.querySelector('[data-schedule-approval]');
  var feedback = panel.querySelector('[data-schedule-feedback]');
  var specs = [
    { job: 'rss', key: 'rss', box: jobs.find(function (input) { return input.value === 'rss'; }), block: panel.querySelector('[data-schedule-option="rss"]') },
    { job: 'embed', key: 'embedding', box: jobs.find(function (input) { return input.value === 'embed'; }), block: panel.querySelector('[data-schedule-option="embed"]') },
  ];
  var state, timer, revision = 0, busy = false, polling = false, dirty = false;
  var approvals = {};

  function active() { return panel.isConnected && !stale(seq) && BRAIN === brain; }
  function dates(value) { return new Date(value).toLocaleString(); }
  function notice(message, error) {
    feedback.className = error ? 'error' : message ? 'notice' : '';
    feedback.textContent = message;
  }
  function syncControls() {
    var locked = readonly || busy || !state;
    cadence.disabled = locked;
    jobs.forEach(function (input) { input.disabled = locked || input.closest('[data-schedule-option]')?.hidden === true; });
    save.disabled = locked || !jobs.some(function (input) { return input.checked && !input.disabled; });
    pause.disabled = remove.disabled = locked;
    pause.parentElement.hidden = !state?.schedule?.enabled || readonly;
    remove.parentElement.hidden = !state?.schedule || readonly;
    save.parentElement.hidden = readonly;
    save.textContent = state?.schedule && !state.schedule.enabled ? 'Resume schedule' : 'Save schedule';
  }
  function paint(next, reset) {
    var previous = state;
    state = next;
    var schedule = next.schedule;
    var last = schedule?.lastRun;
    var needsApproval = [];
    stateLine.textContent = !schedule ? 'No maintenance schedule.' :
      schedule.bindingAvailable === false ? 'The brain bound to this schedule is unavailable.' :
      schedule.enabled ? 'Maintenance schedule active.' : 'Maintenance schedule paused.';
    panel.querySelector('[data-schedule-next]').textContent = schedule?.nextAt != null && schedule.enabled
      ? dates(schedule.nextAt) : schedule && !schedule.enabled ? 'Paused' : 'Unscheduled';
    panel.querySelector('[data-schedule-latest]').textContent = last
      ? statusLabels[last.status] + ' · ' + dates(last.finishedAt ?? last.startedAt) : 'No scheduled runs yet.';
    panel.querySelector('[data-schedule-jobs]').textContent = schedule?.jobs.map(function (job) {
      return jobLabels[job] || job;
    }).join(', ') || 'None';
    var result = panel.querySelector('[data-schedule-results]');
    result.hidden = !last?.message && !last?.jobs?.length;
    result.replaceChildren();
    if (last?.message) {
      var explanation = document.createElement('p');
      explanation.className = 'muted';
      explanation.textContent = last.message;
      result.append(explanation);
    }
    if (last?.jobs?.length) {
      var details = document.createElement('ul');
      details.className = 'plain';
      last.jobs.forEach(function (job) {
        var item = document.createElement('li');
        item.textContent = (jobLabels[job.name] || job.name) + ' · ' + statusLabels[job.status] + ' · ' + job.ms + ' ms';
        details.append(item);
      });
      result.append(details);
    }
    if (reset) {
      cadence.value = schedule?.cadence || 'daily';
      jobs.forEach(function (input) { input.checked = (schedule?.jobs || ['index', 'review', 'doctor']).includes(input.value); });
    }
    specs.forEach(function (spec) {
      var option = next[spec.key];
      var wasChecked = spec.box.checked;
      spec.block.hidden = !option;
      if (reset) {
        spec.box.checked = spec.box.checked && Boolean(option?.approved);
        if (spec.box.checked) approvals[spec.job] = option.id;
        else delete approvals[spec.job];
      } else if (!option || (approvals[spec.job] && approvals[spec.job] !== option.id) ||
          (previous?.[spec.key]?.approved && !option.approved)) {
        spec.box.checked = false;
        delete approvals[spec.job];
      }
      if (!spec.box.checked && (schedule?.jobs.includes(spec.job) || (!reset && wasChecked)))
        needsApproval.push(jobLabels[spec.job]);
    });
    panel.querySelector('[data-schedule-network]').hidden = !next.rss && !next.embedding;
    if (next.rss) panel.querySelector('#maintenance-rss').textContent =
      next.rss.count + (next.rss.count === 1 ? ' saved feed.' : ' saved feeds.');
    if (next.embedding) {
      panel.querySelector('[data-embed-provider]').textContent = next.embedding.provider;
      panel.querySelector('[data-embed-model]').textContent = next.embedding.model;
      panel.querySelector('[data-embed-endpoint]').textContent = next.embedding.endpoint;
      panel.querySelector('[data-embed-limit]').textContent = next.embedding.limit;
    }
    approvalLine.textContent = needsApproval.length ? 'Review the current settings before selecting ' + needsApproval.join(' and ') + ' again.' : '';
    approvalLine.hidden = readonly || !needsApproval.length;
    syncControls();
  }
  async function call(input) {
    var res = await fetch('/api/maintenance', input ? {
      method: 'POST', cache: 'no-store', headers: { ...headersForBrain, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    } : { cache: 'no-store', headers: headersForBrain });
    var payload = await res.json();
    if (!res.ok) throw new Error(payload.error || 'Could not check the maintenance schedule.');
    return payload.result;
  }
  async function refresh() {
    clearTimeout(timer);
    if (!active() || !panel.open || polling || busy) return;
    polling = true;
    var current = revision;
    try {
      var next = await call();
      if (active() && revision === current) {
        if (!state) notice('');
        paint(next, !dirty);
      }
    } catch (error) {
      if (active() && !state) notice(error.message, true);
    } finally { polling = false; pollAgain(); }
  }
  function pollAgain() {
    clearTimeout(timer);
    if (active() && panel.open) timer = setTimeout(refresh, 15000);
  }
  async function change(input, message) {
    if (readonly || busy || !state || !active()) return;
    revision++;
    busy = true;
    var changed = false;
    syncControls();
    notice('Updating maintenance schedule…');
    try {
      var next = await call(input);
      if (!active()) return;
      dirty = false;
      paint(next, true);
      notice(message);
      changed = true;
    } catch (error) {
      if (!active()) return;
      try {
        var current = await call();
        if (active()) paint(current, false);
      } catch (_) {}
      if (active()) notice(error.message, true);
    } finally {
      busy = false;
      syncControls();
      if (active() && changed && input.action !== 'save') save.focus();
      pollAgain();
    }
  }

  panel.addEventListener('toggle', function () { if (panel.open) void refresh(); else clearTimeout(timer); });
  form.addEventListener('change', function (event) {
    if (!active() || !state || readonly || busy) return;
    dirty = true;
    var spec = specs.find(function (candidate) { return candidate.box === event.target; });
    if (spec) {
      var option = state[spec.key];
      if (spec.box.checked && option) approvals[spec.job] = option.id;
      else delete approvals[spec.job];
    }
    syncControls();
  });
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (save.disabled || !active()) return;
    var chosen = jobs.filter(function (input) { return input.checked && !input.disabled; }).map(function (input) { return input.value; });
    var confirmed = {};
    for (var spec of specs) {
      if (!chosen.includes(spec.job)) continue;
      if (approvals[spec.job] !== state[spec.key]?.id) {
        notice('Review the current settings and select ' + jobLabels[spec.job] + ' again.', true);
        return;
      }
      confirmed[spec.job] = approvals[spec.job];
    }
    void change({ action: 'save', cadence: cadence.value, jobs: chosen,
      ...(Object.keys(confirmed).length ? { approvals: confirmed } : {}) }, 'Maintenance schedule saved.');
  });
  pause.addEventListener('click', function () { void change({ action: 'pause' }, ''); });
  remove.addEventListener('click', function () { void change({ action: 'remove' }, 'Maintenance schedule removed.'); });
  syncControls();
}

// The per-user GitHub token (Settings → Connections and setup step 3). The
// server checks it with GitHub before saving, keeps it in per-user data, and
// never sends it back; the coding agent never receives it.
var GITHUB_TOKEN_PAGE = 'https://github.com/settings/personal-access-tokens/new';
// The permissions to set on that page. Settings and setup show the same list.
var GITHUB_TOKEN_PERMISSIONS = '<dl class="token-permissions">' +
  '<dt>Contents</dt><dd>Read and write</dd><dt>Pull requests</dt><dd>Read and write</dd><dt>Metadata</dt><dd>Read (GitHub adds it)</dd>' +
  '<dt>Issues</dt><dd>Read (optional, for the issue list)</dd><dt>Workflows</dt><dd>Read and write (only for .github/workflows)</dd></dl>';
function mountGitHubAccount(el, options) {
  var readonly = options.readonly === true;
  var detached = options.detached || function () { return false; };
  el.innerHTML = '<p class="muted">One fine-grained personal access token lists your repositories and clones the one you choose for a Work project. ' +
    'okbrain keeps it in your user data on this computer and never shows it again. The coding agent never receives it.</p>' +
    '<div data-github-state role="status">Checking for a saved token…</div>';
  var state = el.querySelector('[data-github-state]');
  async function send(body) {
    var res = await fetch('/api/github/account', { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
    var data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data.result;
  }
  function form(account) {
    state.innerHTML =
      (account?.saved ? '<p>Connected as <strong>' + esc(account.login) + '</strong>.</p>' : '<p>No GitHub token is saved.</p>') +
      (readonly ? '<p class="notice">Open a writable brain to change the GitHub token.</p>' :
      '<details class="github-token-help"' + (account?.saved ? '' : ' open') + '><summary>How to create a token</summary><ol>' +
      '<li>Open <a href="' + GITHUB_TOKEN_PAGE + '" target="_blank" rel="noopener noreferrer">New fine-grained token</a> on GitHub.</li>' +
      '<li>Under <strong>Repository access</strong>, choose <strong>Only select repositories</strong> and pick the ones you want to work on.</li>' +
      '<li>Under <strong>Permissions</strong>, set:' + GITHUB_TOKEN_PERMISSIONS + '</li><li>Generate the token and paste it here.</li></ol></details>' +
      '<form class="row" data-github-form><label class="field" style="flex:1"><span>' + (account?.saved ? 'Replace the token' : 'Fine-grained token') + '</span>' +
      '<input type="password" name="token" autocomplete="off" spellcheck="false" maxlength="512" required placeholder="github_pat_…"></label>' +
      '<button type="submit" class="primary">Check and save</button>' +
      (account?.saved ? '<button type="button" class="danger" data-github-remove>Remove token</button>' : '') + '</form>' +
      '<p data-github-result role="status"></p>');
    var tokenForm = state.querySelector('[data-github-form]');
    var result = state.querySelector('[data-github-result]');
    tokenForm?.addEventListener('submit', async function (event) {
      event.preventDefault();
      var buttons = tokenForm.querySelectorAll('button');
      buttons.forEach(function (button) { button.disabled = true; });
      Okb.working(result, 'checking with GitHub');
      try {
        var saved = await send({ token: tokenForm.elements.token.value });
        if (detached() || !el.isConnected) return;
        form(saved);
        state.querySelector('[data-github-result]').textContent = 'Saved. GitHub lists ' + saved.repositories + ' repositor' + (saved.repositories === 1 ? 'y' : 'ies') + ' for this token.';
        options.onChange?.(saved);
      } catch (error) {
        if (detached() || !el.isConnected) return;
        result.innerHTML = errorBox(error);
        buttons.forEach(function (button) { button.disabled = false; });
      }
    });
    state.querySelector('[data-github-remove]')?.addEventListener('click', async function () {
      if (!confirm('Remove the saved GitHub token from this computer? Projects with their own token keep it.')) return;
      try {
        var removed = await send({ action: 'remove' });
        if (detached() || !el.isConnected) return;
        form(removed);
        state.querySelector('[data-github-result]').textContent = 'The GitHub token was removed.';
        options.onChange?.(removed);
      } catch (error) { if (!detached()) result.innerHTML = errorBox(error); }
    });
  }
  get('/api/github/account').then(function (body) {
    if (!detached() && el.isConnected) form(body.result);
  }, function (error) {
    if (!detached() && el.isConnected) state.innerHTML = errorBox(error);
  });
}

var SETTINGS_SECTIONS = {
  overview: { label: 'Overview', heading: 'This server', description: 'Active brain, local service and cache status.' },
  brains: { label: 'Brain folders', heading: 'Brain setup', description: 'Manage mounted folders, write attribution and portable Markdown conventions.' },
  ai: { label: 'AI providers', heading: 'AI and models', description: 'Set model defaults, endpoints and per-user provider keys.' },
  sync: { label: 'Git sync', heading: 'Sync with Git', description: 'Review the destination, set credentials and manage synchronization.' },
  search: { label: 'Search and cache', heading: 'Search and cache', description: 'Choose where search data lives, update embeddings and watch for external changes.' },
  maintenance: { label: 'Maintenance', heading: 'Maintenance', description: 'Check or rebuild the index, run jobs and schedule recurring maintenance.' },
  exports: { label: 'Exports', heading: 'Exports', description: 'Save a graph viewer, graph data or portable Markdown.' },
  connections: { label: 'Connections', heading: 'Connections', description: 'Configure MCP access, install the web clip bookmarklet, or save a GitHub token.' },
  privacy: { label: 'Privacy and usage', heading: 'Privacy and usage', description: 'Manage local counts and opt-in usability recording.' },
  advanced: { label: 'Advanced operations', heading: 'Advanced tools', description: 'Run command options or a bounded web enrichment pass.' },
};

async function renderSettings(section, seq) {
  var st = STATUS || {};
  var mcpArgs = st.brain ? ['--brain', st.brain, 'mcp'] : ['--bundle', st.bundle || '<bundle>', 'mcp'];
  function mcpJson(trusted) {
    return JSON.stringify({ mcpServers: { okbrain: { command: 'okb', args: trusted ? mcpArgs.concat('--trusted') : mcpArgs } } }, null, 2);
  }
  var selected = section === 'usability' ? 'privacy' : section || 'overview';
  if (!Object.hasOwn(SETTINGS_SECTIONS, selected)) selected = 'overview';
  var category = SETTINGS_SECTIONS[selected];
  var panels = {
    overview:
      '<section class="settings-panel stack" aria-label="This server"><dl class="kv settings-server">' +
      '<dt>okbrain</dt><dd>' + esc(st.version || '?') + ' · writes OKF ' + esc(st.okfVersion || '?') + '</dd>' +
      '<dt>Bundle</dt><dd><code>' + esc(st.bundle || '?') + '</code>' + (st.brain ? ' (brain <strong>' + esc(st.brain) + '</strong>)' : '') +
      (st.readonly ? ' <span class="chip warn">read-only</span>' : '') + '</dd>' +
      '<dt>Caches</dt><dd>' + (st.cacheError ? 'unavailable' :
        (st.hasIndex ? 'index ✓' : 'no index') + ' · ' + (st.hasVectors ? 'vectors ✓' : 'no vectors')) + '</dd>' +
      '<dt>Retrieval profile</dt><dd>' + esc(st.retrievalProfile || 'balanced') + '</dd>' +
      '<dt>Actor</dt><dd>' + esc(st.actor || '?') + '</dd>' +
      '<dt>Port</dt><dd>' + esc(st.port || '?') + ' (127.0.0.1 only)</dd></dl>' +
      '<div class="row">' + (st.readonly ? '' : '<a class="link-button" href="#setup" data-icon="check">Run setup again</a>') +
      '<a class="link-button" href="#stats" data-icon="activity">Activity</a></div></section>',
    brains:
      '<section id="brain-mount-settings" class="stack"></section>' +
      (st.readonly ? '' : '<div class="row"><button id="set-default-brain" type="button"' + (st.isDefaultBundle ? ' disabled' : '') +
        '>Use as default brain</button><span id="default-brain-status" role="status">' +
        (st.isDefaultBundle ? 'This folder is the default.' : 'Used when okb starts without a folder argument.') + '</span></div>') +
      '<h3>Identity</h3><form id="actf" class="row">' +
      '<label class="field" style="flex:1"><span>Actor (generated.by / verified.by on your writes)</span>' +
      '<input id="act-in" value="' + esc(st.actor || '') + '" placeholder="human:alice"></label>' +
      '<button>Save</button></form><div id="act-out"></div>' +
      (st.readonly ? '' : '<form id="folder-log-form" class="stack"><h4>Folder change log</h4>' +
        '<p class="muted">Record future changes to a folder and its subfolders in a separate log.md.</p>' +
        '<label class="field"><span>Folder path in this brain</span><input name="folder" placeholder="notes/projects" required></label>' +
        '<div class="row"><button type="submit">Enable folder log</button></div><div role="status"></div></form>') +
      (st.readonly ? '' : '<form id="manifest-style-form" class="stack"><h4>Markdown indexes</h4>' +
        '<div class="row"><label class="field"><span id="manifest-style-label">Index format</span><select name="style" aria-labelledby="manifest-style-label" required>' +
        '<option value="">Choose a format</option><option value="grouped">Grouped headings</option>' +
        '<option value="reference">OKF reference headings and relative links</option></select></label>' +
        '<button type="submit">Update index files</button></div><div role="status"></div></form>'),
    ai:
      '<h3>AI providers</h3>' +
      '<form id="setf" class="stack"><div class="grid">' +
      field('provider', 'Chat provider', '', 'anthropic | openai | gemini | openrouter | local') +
      field('model', 'Chat model', '', 'provider default') +
      field('base-url', 'Chat endpoint (optional)', '', 'provider default') +
      field('embed-provider', 'Embed provider', '', 'openai | voyage | gemini | local') +
      field('embed-model', 'Embed model', '', 'provider default') +
      field('embed-base-url', 'Embedding endpoint (optional)', '', 'provider default') +
      '</div><div class="row">' +
      '<label><input id="reset-chat-endpoint" type="checkbox" aria-controls="ed-base-url"> Restore default chat endpoint</label>' +
      '<label><input id="reset-embed-endpoint" type="checkbox" aria-controls="ed-embed-base-url"> Restore default embedding endpoint</label></div>' +
      '<div class="row"><label class="field"><span>Retrieval profile</span>' +
      '<select id="ed-retrieval-profile"><option value="">(keep)</option>' +
      '<option>lean</option><option>balanced</option><option>max</option></select></label>' +
      '<button>Save</button></div></form>' +
      '<div id="set-out"></div><p class="muted">A local provider needs no API key.</p><section id="provider-keys" class="stack"></section>' +
      '<div class="settings-related"><a href="#accounts">Manage ChatGPT accounts</a> · <a href="#ask">Open Ask</a></div>',
    sync:
      '<section id="sync-settings" class="stack" aria-labelledby="sync-title"><h3 id="sync-title">Git sync</h3>' +
      (st.readonly ? '<p>Open a writable brain to set up or run Git sync.</p>' :
        '<p data-sync-state></p><details data-sync-setup hidden><summary>Repository setup</summary><div class="stack">' +
        '<form class="stack" data-sync-identity><div class="grid">' +
        '<label class="field"><span>Git name</span><input name="name" autocomplete="name" maxlength="256" required></label>' +
        '<label class="field"><span>Git email</span><input name="email" type="email" autocomplete="email" maxlength="256" required></label></div>' +
        '<p class="muted">Git records this name and email on commits.</p><div class="row"><button>Save Git identity</button></div></form>' +
        '<div hidden><form class="stack" data-sync-origin>' +
        '<label class="field"><span>Origin HTTPS URL</span><input type="url" name="url" maxlength="2048" autocomplete="off" required></label>' +
        '<p class="muted">Choose an empty HTTPS repository. Connecting saves its URL.</p>' +
        '<div class="row"><button>Connect origin</button></div></form></div></div></details>' +
        '<div data-sync-destinations hidden><div class="stack"><dl class="kv"><dt>Fetch from</dt><dd><code data-sync-fetch></code></dd>' +
        '<dt>Push to</dt><dd><code data-sync-push></code></dd></dl>' +
        '<details data-sync-origin-manage><summary>Manage origin</summary><div class="stack brain-mount-body">' +
        '<form class="stack"><label class="field"><span>New origin HTTPS URL</span>' +
        '<input type="url" name="url" maxlength="2048" autocomplete="off" required></label>' +
        '<div class="row"><button type="submit">Preview origin change</button></div></form>' +
        '<div class="row"><button type="button" data-preview-origin-disconnect>Preview disconnection</button></div>' +
        '<div data-sync-origin-preview hidden><div class="card stack"><h4 tabindex="-1">Review origin change</h4>' +
        ['current', 'proposed'].map(function (key) {
          return '<div data-origin-destination="' + key + '"><h5>' +
            (key === 'current' ? 'Current destination' : 'New destination') + '</h5><dl class="kv">' +
            '<dt>Configured origin</dt><dd><code data-origin-url="origin"></code></dd>' +
            '<dt>Fetch from</dt><dd><code data-origin-url="fetch"></code></dd>' +
            '<dt>Push to</dt><dd><code data-origin-url="push"></code></dd></dl></div>';
        }).join('') + '<p data-origin-effect></p><div class="row"><button type="button" data-confirm-origin-change disabled></button></div>' +
        '<div class="row"><button type="button" data-cancel-origin-change>Cancel origin change</button></div></div></div>' +
        '<p data-origin-feedback role="status" hidden></p></div></details></div></div>' +
        '<details data-sync-github hidden><summary>GitHub credentials</summary><div class="stack">' +
        '<p class="muted" data-sync-github-status></p><div hidden>' +
        '<p>For a private repository, use a fine-grained token for <code data-sync-github-repo></code> with Contents read and write access.</p>' +
        '<form class="stack" autocomplete="off">' +
        '<label class="field"><span>GitHub login</span><input name="login" maxlength="39" spellcheck="false" required></label>' +
        '<label class="field"><span>GitHub personal access token</span><input name="token" type="password" maxlength="267" autocomplete="new-password" spellcheck="false" required></label>' +
        '<div class="row"><button type="submit">Save GitHub credential</button></div></form></div>' +
        '<div hidden><button type="button" data-remove-sync-credential>Remove GitHub credential</button></div><p role="status"></p></div></details>' +
        '<form class="stack" data-sync-run><label class="field"><span>Commit message (optional)</span>' +
        '<input name="message" placeholder="Automatic timestamped message"></label><div class="row">' +
        '<button type="button" data-sync-refresh>Refresh Git status</button><button type="submit" disabled>Sync now</button></div></form>' +
        '<div data-sync-feedback role="status"></div><div data-sync-recovery hidden></div>') + '</section>',
    search:
      '<section id="cache-settings" class="stack"><h3>Search and graph cache</h3>' +
      '<p>Active backend <strong data-cache-backend></strong></p>' + (st.readonly ? '' :
        '<details><summary>Change cache backend</summary><p class="muted">Connect to PostgreSQL with pgvector on this computer. The database stores searchable note text, including private drafts, along with graph data and any embeddings you build. Use a database you trust.</p>' +
        '<form class="stack"><label class="field"><span>Local PostgreSQL connection URL</span>' +
        '<input type="password" name="connection" maxlength="4096" autocomplete="off" spellcheck="false" required></label>' +
        '<div class="row"><button type="submit">Connect and use PostgreSQL</button>' +
        '<button data-cache-sqlite type="button" hidden>Use SQLite</button></div></form></details>') +
      '<p role="status">' + esc(st.cacheError || '') + '</p></section>' +
      '<form id="embedf" class="stack"><h4>Embeddings</h4><div class="grid">' +
      field('run-embed-provider', 'Provider override', '', 'Configured provider') +
      field('run-embed-model', 'Model override', '', 'Configured model') +
      '<label class="field"><span>Max notes this run</span><input id="embed-limit" type="number" min="0" placeholder="All pending notes"></label>' +
      '</div><p class="muted">Changing the provider or model rebuilds the vector cache.</p>' +
      '<label class="row"><input type="checkbox" id="embed-private"> Include private notes in embeddings</label>' +
      '<div class="row"><button>Embed</button></div><div id="embed-out" aria-live="polite"></div></form>' +
      '<section id="bundle-watch" class="stack"><h4>Watch brain folder</h4>' +
      '<p class="muted">Keep keyword search and graph links current when you edit Markdown in another app.</p>' +
      '<div class="row"><button data-start-watch disabled>Start watching</button><button data-stop-watch disabled>Stop watching</button></div>' +
      '<p role="status">Checking watch status…</p></section>',
    maintenance:
      '<h3>Index and diagnostics</h3><div class="row">' +
      '<button id="mx-index">Re-index</button>' +
      '<button id="mx-doctor">Doctor</button>' +
      '<button id="mx-rebuild" class="danger">Rebuild (wipe + reindex)</button></div>' +
      '<details id="maintenance-schedule"></details>' +
      '<div class="row"><span class="muted">Jobs:</span>' +
      ['index', 'embed', 'rss', 'review', 'doctor'].map(function (j) {
        return '<label class="row"><input type="checkbox" class="jobcb" value="' + j + '" checked> ' + j + '</label>';
      }).join('') + '<button id="mx-jobs">Run jobs</button></div>' +
      (st.readonly ? '' : '<form id="mx-upgrade-form" class="stack"><h4>OKF v0.2 migration</h4>' +
        field('upgrade-by', 'Actor to credit (optional)', '', 'Current actor') +
        '<div class="row"><button id="mx-upgrade-dry" type="submit">Preview upgrade</button>' +
        '<button id="mx-upgrade" type="submit">Upgrade bundle</button></div></form>') + '<div id="mx-out"></div>',
    exports:
      '<section class="settings-panel stack"><h3>Offline graph viewer</h3><div class="row"><button id="mx-viz">Export viz.html</button>' +
      '<label><input id="mx-viz-fonts" type="checkbox"> Embed app fonts in graph export</label>' +
      (st.readonly ? '' : '<label><input id="mx-viz-private" type="checkbox"> Include private drafts in graph export</label>') + '</div><div id="viz-out" aria-live="polite"></div></section>' +
      '<section class="stack" aria-labelledby="graph-json-export-heading"><h4 id="graph-json-export-heading">Graph JSON export</h4>' +
      '<form id="graph-json-export" class="stack">' +
      '<p class="muted">Save this brain’s notes and links as a JSON file for other tools. Private drafts are left out by default.</p>' +
      (st.readonly ? '' : '<label class="row"><input type="checkbox" name="private"> Include private drafts in graph JSON</label>') +
      '<div class="row"><button type="submit">Export graph JSON</button><span role="status"></span></div></form></section>' +
      '<section class="stack" aria-labelledby="markdown-export-heading"><h4 id="markdown-export-heading">Markdown and Obsidian export</h4>' +
      (st.readonly ? '<p>Open a writable brain to export its notes.</p>' :
        '<form id="markdown-export" class="stack"><label class="field"><span>New export folder (absolute path)</span>' +
        '<input name="destination" autocomplete="off" spellcheck="false" maxlength="4096" required aria-describedby="markdown-export-help"></label>' +
        '<p class="muted" id="markdown-export-help">Choose a new folder outside this brain. Open it as an Obsidian vault or browse the Markdown in any editor.</p>' +
        '<label class="row"><input type="checkbox" name="private"> Include private drafts in Markdown export</label>' +
        '<div class="row"><button type="submit">Export Markdown</button><span role="status"></span></div></form>') + '</section>',
    connections:
      '<section id="mcp-settings" class="stack"></section>' +
      '<details id="mcp-stdio"><summary>MCP stdio client configuration</summary><div class="stack brain-mount-body">' +
      '<p class="muted">Paste this configuration into a local MCP client so it can launch okbrain over stdio.</p>' +
      (st.readonly ? '' : '<label class="row"><input type="checkbox" data-trusted-stdio> Allow this trusted client to write to the selected brain</label>') +
      '<pre>' + esc(mcpJson(false)) + '</pre><div class="row"><button type="button">Copy stdio configuration</button></div><p role="status"></p></div></details>' +
      '<h3>Bookmarklet</h3><div id="bm-out"></div>' +
      '<h3 id="github-account-title">GitHub</h3><section id="github-account" class="stack" aria-labelledby="github-account-title"></section>',
    privacy:
      (st.readonly ? '' : '<section id="note-usage-settings" class="stack"><h3>Local note usage</h3>' +
        '<p class="muted">Count opens and verified Ask citations for this brain on this device. The last 30 days of counts appear on notes.</p>' +
        '<div class="row"><button data-usage-enable type="button" hidden>Turn on local counts</button>' +
        '<button data-usage-disable type="button" hidden>Turn off and clear counts</button></div><div role="status"></div></section>') +
      '<section id="usability-session" class="stack" aria-labelledby="usability-title">' +
      '<h3 id="usability-title" tabindex="-1">Usability session</h3>' +
      (st.readonly ? '<p>Open a writable brain to run a usability session.</p>' :
        '<p class="muted">Measure the time to a first saved note and how well notes are found again in a facilitated session. ' +
        'Recording is off until you start it. It covers this brain only and stays on this device.</p>' +
        '<p><strong>Recorded.</strong> The kind of each action (save, search, open, browse, map, ask, review, or error), ' +
        'when it happened after the session started, how long it took, result counts, the position of an opened result, ' +
        'and the task labels you enter.</p>' +
        '<p><strong>Never recorded.</strong> Note text, titles, IDs, paths, or tags. Search and question text. Answers. Error messages.</p>' +
        '<p data-usability-state role="status" tabindex="-1">Checking for a session…</p>' +
        '<div class="row" data-usability-idle hidden><button type="button" data-usability-start>Start session</button></div>' +
        '<div class="stack" data-usability-active hidden>' +
        '<form class="stack" data-usability-next hidden><div class="row"><label class="field"><span>Task label</span>' +
        '<input name="label" maxlength="16" pattern="[A-Za-z0-9_\\-]{1,16}" required autocomplete="off" spellcheck="false" ' +
        'placeholder="T3" aria-describedby="usability-label-help"></label><button type="submit">Start task</button></div>' +
        '<p class="muted" id="usability-label-help">Use up to 16 letters, digits, hyphens, or underscores.</p></form>' +
        '<div class="stack" data-usability-open role="group" aria-labelledby="usability-open-task" hidden>' +
        '<p id="usability-open-task"></p><div class="row">' +
        '<button type="button" data-outcome="found">End as found</button>' +
        '<button type="button" data-outcome="not_found">End as not found</button>' +
        '<button type="button" data-outcome="abandoned">End as abandoned</button></div></div>' +
        '<div class="row"><button type="button" data-usability-stop>Stop session</button></div></div>' +
        '<div class="row" data-usability-stored hidden><button type="button" data-usability-export>Export JSON</button>' +
        '<button type="button" class="danger" data-usability-clear>Clear sessions</button></div>' +
        '<div data-usability-feedback role="status"></div>') + '</section>',
    advanced:
      '<details id="advanced-operations" open></details>' +
      '<details><summary>Enrichment (guardrailed web pass)</summary><div class="stack brain-mount-body">' +
      '<form id="enrf" class="stack"><div class="grid">' +
      field('web-seed', 'Seed URLs', '', 'comma-separated http(s) URLs') +
      field('task', 'Task', '', 'what to improve (optional)') +
      field('concept', 'Focus concept', '', 'existing concept id (optional)') +
      field('web-max-pages', 'Max pages', '', '5') +
      field('web-max-depth', 'Max depth', '', '1') +
      field('allow-host', 'Allowed hosts', '', 'default: the seeds’ hosts') +
      field('allow-path', 'Allowed path prefixes', '', 'e.g. /guide,/reference') +
      field('deny-path', 'Denied path prefixes', '', 'e.g. /admin,/login') +
      '<label class="field"><span>Web</span><select id="ed-no-web"><option value="">on</option><option value="1">off (--no-web)</option></select></label>' +
      '</div><div class="row"><button>Run enrich</button></div></form>' +
      '<div id="enr-out" aria-live="polite"></div></div></details>',
  };
  var items = Object.entries(SETTINGS_SECTIONS).map(function (entry) {
    var name = entry[0];
    var descriptor = entry[1];
    var href = name === 'overview' ? '#settings' : '#settings/' + name;
    return '<a href="' + href + '"' + (name === selected ? ' aria-current="page"' : '') + '>' + descriptor.label + '</a>';
  }).join('');
  view.innerHTML = '<div class="settings-workspace"><h2>Settings</h2>' +
    '<div class="settings-layout"><nav class="settings-nav" aria-label="Settings sections">' + items + '</nav>' +
    '<section class="settings-content stack" aria-labelledby="settings-heading"><header class="stack">' +
    '<div class="row"><h3 id="settings-heading" tabindex="-1">' + category.heading + '</h3>' +
    (selected === 'overview' ? '' : '<span class="chip" title="Active brain" data-settings-brain>' +
      esc(st.brain || (st.bundle || '').split(/[\\/]/u).filter(Boolean).pop() || 'Default folder') + '</span>') + '</div>' +
    '<p class="muted">' + category.description + '</p></header>' +
    (st.readonly && selected !== 'overview' ? '<p class="notice">This brain is mounted read-only.</p>' : '') +
    panels[selected] + '</section></div></div>';
  var settingsNav = view.querySelector('.settings-nav');
  var currentLink = settingsNav.querySelector('[aria-current="page"]');
  if (settingsNav.scrollWidth > settingsNav.clientWidth) {
    settingsNav.scrollLeft += currentLink.getBoundingClientRect().left - settingsNav.getBoundingClientRect().left -
      (settingsNav.clientWidth - currentLink.offsetWidth) / 2;
  }
  if (section === 'usability') document.getElementById('usability-title').focus();
  else document.getElementById('settings-heading').focus({ preventScroll: true });
  okbIcon.decorate(view);

  var show = setHtml;
  var readonly = Boolean(st.readonly);
  if (readonly) view.querySelectorAll('#actf button, #setf button, #enrf button, #embedf button, #mx-index, #mx-rebuild, #mx-jobs')
    .forEach(function (button) { button.disabled = true; });
  switch (selected) {
    case 'brains':
      renderBrainMounts(document.getElementById('brain-mount-settings'), readonly, seq);
      break;
    case 'ai':
      mountWhenLoaded('accounts', document.getElementById('provider-keys'), seq, function () {
        renderProviderKeys(document.getElementById('provider-keys'), readonly);
      });
      break;
    case 'sync':
      if (!readonly) mountGitSync(document.getElementById('sync-settings'), seq);
      break;
    case 'search':
      mountCacheSettings(document.getElementById('cache-settings'));
      mountBundleWatch(document.getElementById('bundle-watch'), readonly, seq);
      break;
    case 'maintenance':
      mountMaintenanceSchedule(document.getElementById('maintenance-schedule'), readonly, seq);
      break;
    case 'connections':
      showBookmarklet();
      mountWhenLoaded('settings', document.getElementById('mcp-settings'), seq, function () {
        window.okbMcpSettings.mount(document.getElementById('mcp-settings'), { readonly: readonly, requestHeaders: headers });
      });
      mountGitHubAccount(document.getElementById('github-account'), { readonly: readonly, detached: () => stale(seq) });
      break;
    case 'privacy':
      if (!readonly) {
        mountNoteUsageSettings(document.getElementById('note-usage-settings'));
        mountUsabilitySession(document.getElementById('usability-session'), seq);
      }
      break;
    case 'advanced':
      mountWhenLoaded('settings', document.getElementById('advanced-operations'), seq, function () {
        window.okbAdvancedSettings.mount(document.getElementById('advanced-operations'), {
          api, headers, readonly: readonly, saveFile, readAnswerEvents, detached: () => stale(seq),
        });
      });
      break;
  }

  var stdio = document.getElementById('mcp-stdio');
  if (stdio) {
    var trustedStdio = stdio.querySelector('[data-trusted-stdio]');
    var stdioOutput = stdio.querySelector('pre');
    var stdioStatus = stdio.querySelector('[role="status"]');
    trustedStdio?.addEventListener('change', function () {
      stdioOutput.textContent = mcpJson(trustedStdio.checked);
      stdioStatus.textContent = '';
    });
    stdio.querySelector('button').addEventListener('click', async function () {
      try {
        await navigator.clipboard.writeText(stdioOutput.textContent);
        stdioStatus.textContent = 'Stdio configuration copied.';
      } catch (_) { stdioStatus.textContent = 'Select and copy the configuration above.'; }
    });
  }

  var folderLog = document.getElementById('folder-log-form');
  folderLog?.addEventListener('submit', async function (event) {
    event.preventDefault();
    var status = folderLog.querySelector('[role="status"]');
    var button = folderLog.querySelector('button');
    button.disabled = true;
    try {
      var result = await api('create_directory_log', { folder: folderLog.elements.folder.value });
      status.textContent = result.folder + '/log.md ' + (result.created ? 'created.' : 'is already enabled.');
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });

  var manifestStyle = document.getElementById('manifest-style-form');
  manifestStyle?.addEventListener('submit', async function (event) {
    event.preventDefault();
    var status = manifestStyle.querySelector('[role="status"]');
    var button = manifestStyle.querySelector('button');
    button.disabled = true;
    try {
      await appWork(api('set_index_style', { style: manifestStyle.elements.style.value }));
      status.textContent = 'Markdown index files updated.';
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });

  var setDefault = document.getElementById('set-default-brain');
  if (setDefault) setDefault.addEventListener('click', async function () {
    setDefault.disabled = true;
    var status = document.getElementById('default-brain-status');
    try {
      await api('brain_default', {});
      status.textContent = 'This folder is the default.';
      await refreshStatus();
    } catch (error) {
      setDefault.disabled = false;
      status.textContent = error.message;
    }
  });

  document.getElementById('actf')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    var actor = document.getElementById('act-in').value.trim();
    if (!actor) return;
    working('act-out', 'saving');
    try {
      var r = await api('init', { actor: actor, 'no-default-bundle': true });
      show('act-out', '<div class="notice">actor: ' + esc(r.actor) + '</div>');
      refreshStatus();
    } catch (err) { show('act-out', errorBox(err)); }
  });
  var endpointResets = (selected === 'ai' ? [['reset-chat-endpoint', 'base-url'], ['reset-embed-endpoint', 'embed-base-url']] : []).map(function (pair) {
    var checkbox = document.getElementById(pair[0]);
    var input = document.getElementById('ed-' + pair[1]);
    checkbox.addEventListener('change', function () { input.disabled = checkbox.checked; });
    return { checkbox: checkbox, input: input, param: pair[1] };
  });
  document.getElementById('setf')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    var params = { 'no-default-bundle': true };
    ['provider', 'model', 'base-url', 'embed-provider', 'embed-model', 'embed-base-url', 'retrieval-profile'].forEach(function (n) {
      var v = document.getElementById('ed-' + n).value.trim();
      if (v) params[n] = v;
    });
    var restoring = endpointResets.filter(function (reset) { return reset.checkbox.checked; });
    restoring.forEach(function (reset) { params[reset.param] = ''; });
    working('set-out', 'saving');
    try {
      var r = await api('init', params);
      restoring.forEach(function (reset) {
        reset.input.value = '';
        reset.input.disabled = false;
        reset.checkbox.checked = false;
      });
      show('set-out', '<div class="notice">chat: ' + esc(r.chat.provider + ' / ' + r.chat.model +
        ' (' + r.chat.keyStatus + ')') + '\nembed: ' + esc(r.embed.provider + ' / ' + r.embed.model +
        ' (' + r.embed.keyStatus + ')') + '</div>');
    } catch (err) { show('set-out', errorBox(err)); }
  });
  document.getElementById('enrf')?.addEventListener('submit', async function (e) {
    e.preventDefault();
    var params = {};
    ['web-seed', 'task', 'concept', 'allow-host', 'allow-path', 'deny-path'].forEach(function (n) {
      var v = document.getElementById('ed-' + n).value.trim();
      if (v) params[n] = v;
    });
    ['web-max-pages', 'web-max-depth'].forEach(function (n) {
      var v = document.getElementById('ed-' + n).value.trim();
      if (v) params[n] = parseInt(v, 10);
    });
    if (document.getElementById('ed-no-web').value) params['no-web'] = true;
    working('enr-out', 'enriching');
    try {
      var r = await appWork(api('enrich', params));
      show('enr-out', '<div class="notice">' + esc(
        r.fetched.map(function (u) { return 'fetched ' + u; })
          .concat(r.written.map(function (w) { return (w.created ? 'created ' : 'enriched ') + w.id; }))
          .concat([(r.summary || '(no summary)') + ' — ' + r.steps + ' steps']).join('\n')) + '</div>');
    } catch (err) { show('enr-out', errorBox(err)); }
  });
  async function maint(op, verb, params, render, output) {
    var target = output || 'mx-out';
    working(target, verb);
    try {
      var result = await appWork(api(op, params || {}));
      if (!stale(seq)) show(target, (render || jsonNotice)(result));
      await refreshStatus();
    } catch (e) { if (!stale(seq)) show(target, errorBox(e)); }
  }
  document.getElementById('mx-index')?.addEventListener('click', function () { maint('index', 'indexing'); });
  document.getElementById('embedf')?.addEventListener('submit', function (e) {
    e.preventDefault();
    var params = {};
    var provider = document.getElementById('ed-run-embed-provider').value.trim();
    var model = document.getElementById('ed-run-embed-model').value.trim();
    var limit = document.getElementById('embed-limit').valueAsNumber;
    if (provider) params.provider = provider;
    if (model) params.model = model;
    if (Number.isFinite(limit)) params.limit = limit;
    if (document.getElementById('embed-private').checked) params['include-private'] = true;
    maint('embed', 'embedding', params, null, 'embed-out');
  });
  document.getElementById('mx-doctor')?.addEventListener('click', function () { maint('doctor', 'checking', {}, doctorSummary); });
  document.getElementById('mx-viz')?.addEventListener('click', function () {
    var includePrivate = Boolean(document.getElementById('mx-viz-private')?.checked);
    if (includePrivate && !confirm('The exported HTML will contain private draft text. Export it?')) return;
    var fonts = document.getElementById('mx-viz-fonts').checked;
    maint('export_viz', 'exporting', { 'include-private': includePrivate, fonts: fonts }, function (r) {
      return '<div class="notice">wrote ' + esc(r.path) + ' (' + r.nodes + ' concepts, ' + r.edges + ' links)</div>';
    }, 'viz-out');
  });
  var graphJson = document.getElementById('graph-json-export');
  graphJson?.addEventListener('submit', async function (event) {
    event.preventDefault();
    var includePrivate = Boolean(graphJson.elements.private?.checked);
    var button = graphJson.querySelector('button');
    var status = graphJson.querySelector('[role="status"]');
    if (button.disabled) return;
    if (includePrivate && !confirm('The graph JSON will contain private draft text. Export it?')) return;
    button.disabled = true;
    Okb.working(status, 'preparing graph JSON');
    try {
      var graph = await appWork(api('export_graph', { 'include-private': includePrivate }));
      if (stale(seq)) return;
      var name = includePrivate ? 'okbrain-graph-private.json' : 'okbrain-graph.json';
      saveFile(name, JSON.stringify(graph, null, 2) + '\n', 'application/json');
      status.textContent = 'Saving ' + name + ' with ' + graph.nodes.length + (graph.nodes.length === 1 ? ' note and ' : ' notes and ') +
        graph.edges.length + (graph.edges.length === 1 ? ' link' : ' links') +
        (includePrivate ? ', including private drafts.' : '. Private drafts are left out.');
    } catch (error) {
      if (!stale(seq)) status.innerHTML = errorBox(error);
    } finally { button.disabled = false; }
  });
  var markdown = document.getElementById('markdown-export');
  if (markdown) markdown.addEventListener('submit', async function (event) {
    event.preventDefault();
    var destination = markdown.elements.destination.value.trim();
    var includePrivate = markdown.elements.private.checked;
    var button = markdown.querySelector('button');
    var status = markdown.querySelector('[role="status"]');
    if (!destination || button.disabled) return;
    if (includePrivate && !confirm('The Markdown export will contain private drafts. Export them?')) return;
    button.disabled = true;
    Okb.working(status, 'exporting notes');
    try {
      var result = await appWork(api('export_markdown', { destination: destination, 'include-private': includePrivate }));
      if (!stale(seq)) status.textContent = 'Exported ' + result.notes + (result.notes === 1 ? ' note to ' : ' notes to ') + result.path;
    } catch (error) {
      if (!stale(seq)) status.innerHTML = errorBox(error);
    } finally { button.disabled = false; }
  });
  document.getElementById('mx-rebuild')?.addEventListener('click', function () {
    if (!confirm('Rebuild wipes the derived index and rebuilds it from the bundle. Continue?')) return;
    maint('rebuild', 'rebuilding', { 'confirm-destructive': true });
  });
  document.getElementById('mx-jobs')?.addEventListener('click', function () {
    var only = Array.prototype.map.call(document.querySelectorAll('.jobcb:checked'), function (cb) { return cb.value; });
    if (!only.length) return;
    maint('jobs', 'running jobs', { only: only.join(',') }, function (rs) {
      return '<div class="notice">' + esc(rs.map(function (j) {
        return (j.skipped ? '[skip] ' : j.ok ? '[ ok ] ' : '[FAIL] ') + j.name + ' — ' + j.detail;
      }).join('\n')) + '</div>';
    });
  });
  var upgradeRender = function (u) {
    var verb = u.dryRun ? 'would upgrade' : 'upgraded';
    return '<div class="notice">' + esc(u.upgraded.map(function (x) { return verb + ' ' + x.id + ' — ' + x.changes.join(', '); })
      .concat([u.upgraded.length + ' ' + verb + ', ' + u.unchanged + ' already v' + u.okfVersion +
        (u.declared ? '; root index.md declares okf_version ' + u.okfVersion : '')]).join('\n')) + '</div>';
  };
  var upgradeForm = document.getElementById('mx-upgrade-form');
  if (upgradeForm) upgradeForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var preview = event.submitter?.id !== 'mx-upgrade';
    if (!preview && !confirm('Rewrite v0.1 conventions (timestamp, # Citations, last_reviewed) as OKF v0.2 frontmatter across the bundle?')) return;
    var by = document.getElementById('ed-upgrade-by').value.trim();
    var params = preview ? { 'dry-run': true } : {};
    if (by) params.by = by;
    void maint('upgrade', preview ? 'previewing' : 'upgrading', params, upgradeRender);
  });
}

// ---- command palette -------------------------------------------------------

// The palette (shell.js) lists the shell's actions and the sidebar's pages.
// This adds the writes, each Settings section, and a keyword search of notes.
okbShell.palette.provide({
  items: function () {
    var items = Object.keys(SETTINGS_SECTIONS).map(function (id) {
      var section = SETTINGS_SECTIONS[id];
      return { group: 'Go to', label: 'Settings: ' + section.label, href: '#settings/' + id, icon: 'settings', keywords: section.description };
    });
    if (STATUS?.readonly !== true) items.unshift(
      { group: 'Actions', label: 'New note', href: '#edit', icon: 'plus', keywords: 'create concept write' },
      { group: 'Actions', label: 'Run setup again', href: '#setup', icon: 'check', keywords: 'setup brain provider key github project' });
    return items;
  },
  search: async function (query, signal) {
    var all = { group: 'Notes', label: 'Search notes for “' + query + '”', href: '#search/' + encodeURIComponent(query), icon: 'search' };
    if (!STATUS?.hasIndex) return [all];
    var res = await fetch('/api/op/search', { method: 'POST', signal: signal, headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ query: query, 'keyword-only': true, limit: 8 }) });
    var body = await res.json();
    if (!res.ok) return [all];
    return body.result.map(function (hit) {
      return { group: 'Notes', label: hit.title || hit.id, hint: hit.id, href: conceptHref(hit.id), icon: 'note' };
    }).concat(all);
  },
});

// ---- boot ----------------------------------------------------------------

// Setup opens by itself when the app starts on no particular page and the
// brain is missing or setup was left part-way (GET /api/setup decides).
async function boot() {
  if (location.hash.length <= 1 && STATUS && !STATUS.readonly) {
    try {
      var setup = (await get('/api/setup')).result;
      if (setup && setup.opensAtStart && location.hash.length <= 1) {
        location.replace('#setup');
        return;
      }
    } catch (e) { /* open Home as before */ }
  }
  return route();
}
loadBrains().catch(function () {}).then(refreshStatus).then(boot);
