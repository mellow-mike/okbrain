/* On-demand Phase 4 Knowledge route views: Library (#browse), Note (#concept),
   Ask (#ask / #ask-plan), and unified Add + Sources (#add / #sources). */
/* global BRAIN, STATUS, R, esc, api, get, headers, basename, view, stale,
   conceptHref, editHref, graphHref, mapHref, conceptLink, browseHref, tagLabel,
   tagLinks, dateOf, badges, typeChip, setTypes, errorBox, chips,
   buildLocalIndex, refreshStatus, mountMarkdownSource, loadSuggestions,
   acceptSuggestion, readAnswerEvents, citationLinks, showBookmarklet,
   mountRssSettings, uploadConversations, sourceFilesPanel, setupSourceFiles,
   showSourceHistory */
(function () {
  'use strict';

  var K = window.okbKnowledge;
  var U = K._;
  var ID_RE = U.ID_RE;
  var icon = U.icon;
  var threadHref = U.threadHref;
  var relativeTime = U.relativeTime;
  var isNetworkError = U.isNetworkError;
  var conversationApi = U.conversationApi;
  var confirmDialog = U.confirmDialog;
  var readonlyNoticeHtml = U.readonlyNoticeHtml;
  var setPaneToggle = U.setPaneToggle;
  var librarySwitchHtml = K.librarySwitchHtml;
  var mountComposer = K.mountComposer;
  var refreshRecentSidebar = K.refreshRecent;

  /* ---- Knowledge Library (#browse) --------------------------------------- */
  async function renderLibrary(filters, seq) {
    var brain = BRAIN;
    var readonly = Boolean(STATUS && STATUS.readonly);
    var initialType = filters instanceof URLSearchParams ? (filters.get('type') || '') : (typeof filters === 'string' ? filters : (filters && filters.type ? filters.type : ''));
    var initialTag = filters instanceof URLSearchParams ? filters.get('tag') : (filters && filters.tag !== undefined && filters.tag !== null ? filters.tag : null);

    view.innerHTML =
      '<div class="k-page k-library">' +
        '<header class="k-lib-head">' +
          '<h2>Library</h2>' +
          '<form id="b-search-form" class="k-lib-search" role="search">' +
            '<span class="k-lib-search-icon">' + icon('search') + '</span>' +
            '<input id="b-q" type="search" aria-label="Search notes" placeholder="Search notes ( / )">' +
          '</form>' +
        '</header>' +
        librarySwitchHtml('browse') +
        '<div class="k-lib-filters" role="region" aria-label="Filter notes">' +
          '<select id="b-type" aria-label="Filter by type"><option value="">Type</option></select>' +
          '<select id="b-source" aria-label="Filter by source"><option value="">Source</option></select>' +
          '<select id="b-privacy" aria-label="Filter by privacy">' +
            '<option value="">Privacy</option><option value="shared">Shared</option><option value="private">Private</option>' +
          '</select>' +
          '<select id="b-changed" aria-label="Filter or sort by changed date">' +
            '<option value="">Changed</option>' +
            '<option value="1">Today</option>' +
            '<option value="7">Past 7 days</option>' +
            '<option value="30">Past 30 days</option>' +
            '<option value="sort:title">Sort: title</option>' +
            '<option value="sort:type">Sort: type</option>' +
          '</select>' +
          '<select id="b-tag" aria-label="Filter by tag"><option value="">Tag</option></select>' +
          '<button type="button" id="b-clear" class="k-clear-btn" hidden>Clear</button>' +
          '<span id="b-count" class="muted k-lib-count"></span>' +
        '</div>' +
        '<div id="b-fulltext" class="k-fulltext-hint" hidden></div>' +
        '<div id="b-out" data-via="browse"><p class="muted" role="status">Loading notes…</p></div>' +
      '</div>';

    var queryEl = document.getElementById('b-q');
    var searchForm = document.getElementById('b-search-form');
    var typeSel = document.getElementById('b-type');
    var sourceSel = document.getElementById('b-source');
    var privacySel = document.getElementById('b-privacy');
    var changedSel = document.getElementById('b-changed');
    var tagSel = document.getElementById('b-tag');
    var clearBtn = document.getElementById('b-clear');
    var countEl = document.getElementById('b-count');
    var fulltextEl = document.getElementById('b-fulltext');
    var out = document.getElementById('b-out');

    if (K.consumePendingLibraryFocus()) {
      queryEl.focus();
    }

    searchForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var q = queryEl.value.trim();
      if (q) location.hash = '#search/' + encodeURIComponent(q);
    });

    var rows;
    try {
      rows = await api('list_concepts', { detail: true });
    } catch (err) {
      if (stale(seq) || brain !== BRAIN) return;
      out.innerHTML = '<div class="k-state-box" role="alert"><p>' + esc(err.message || 'Could not load notes.') + '</p>' +
        (readonly
          ? '<button type="button" id="b-retry">Try again</button>'
          : '<button type="button" id="b-rebuild">Rebuild index</button>') + '</div>';
      var retryBtn = document.getElementById('b-retry');
      if (retryBtn) retryBtn.addEventListener('click', function () { void renderLibrary(filters, seq); });
      var rebuildBtn = document.getElementById('b-rebuild');
      if (rebuildBtn) rebuildBtn.addEventListener('click', async function () {
        rebuildBtn.disabled = true;
        try { await buildLocalIndex(brain); } catch (_) {}
        if (!stale(seq) && brain === BRAIN) void renderLibrary(filters, seq);
      });
      return;
    }
    if (stale(seq) || brain !== BRAIN) return;

    setTypes(rows.map(function (r) { return r.type; }));

    var types = [];
    var sources = [];
    rows.forEach(function (r) {
      if (types.indexOf(r.type) < 0) types.push(r.type);
      if (r.source && sources.indexOf(r.source) < 0) sources.push(r.source);
    });
    if (initialType && types.indexOf(initialType) < 0) types.push(initialType);
    types.sort();
    sources.sort();
    types.forEach(function (t) { typeSel.add(new Option(t || '(untyped)', t)); });
    if (initialType) typeSel.value = initialType;
    if (sources.length) {
      sources.forEach(function (s) { sourceSel.add(new Option(s, s)); });
      sourceSel.add(new Option('Written notes', '__manual__'));
    } else {
      sourceSel.add(new Option('Written notes', '__manual__'));
    }

    var tags = Array.from(new Set(rows.flatMap(function (r) { return r.tags || []; })));
    if (initialTag !== null && !tags.includes(initialTag)) tags.push(initialTag);
    tags.sort(function (a, b) { return a.localeCompare(b); });
    tags.forEach(function (t) { tagSel.add(new Option(tagLabel(t), t)); });
    if (initialTag !== null) tagSel.selectedIndex = tags.indexOf(initialTag) + 1;

    function selectedTag() { return tagSel.selectedIndex > 0 ? tagSel.value : null; }

    function draw() {
      var q = queryEl.value.trim().toLowerCase();
      var type = typeSel.value;
      var source = sourceSel.value;
      var privacy = privacySel.value;
      var changed = changedSel.value;
      var tag = selectedTag();
      var now = Date.now();

      var hasFilters = Boolean(q || type || source || privacy || changed || tag !== null);
      clearBtn.hidden = !hasFilters;

      if (q) {
        fulltextEl.hidden = false;
        fulltextEl.innerHTML = 'Press Enter or <a href="#search/' + encodeURIComponent(queryEl.value.trim()) + '">search full text for "' + esc(queryEl.value.trim()) + '"</a>.';
      } else {
        fulltextEl.hidden = true;
        fulltextEl.replaceChildren();
      }

      if (rows.length === 0) {
        countEl.textContent = '';
        out.innerHTML = '<div class="k-state-box"><p>No notes yet.</p>' +
          (readonly ? '' : '<a class="link-button primary" href="#edit">Write a note</a>') + '</div>';
        return;
      }

      var list = rows.filter(function (r) {
        if (type && r.type !== type) return false;
        if (tag !== null && !(r.tags || []).includes(tag)) return false;
        if (source === '__manual__' && r.source) return false;
        if (source && source !== '__manual__' && r.source !== source) return false;
        if (privacy === 'private' && !r.private) return false;
        if (privacy === 'shared' && r.private) return false;
        if (changed && !changed.startsWith('sort:')) {
          var days = Number(changed);
          var ts = r.updated ? Date.parse(r.updated) : NaN;
          if (!Number.isFinite(ts) || now - ts > days * 86400000) return false;
        }
        if (q) {
          var hay = (r.id + ' ' + r.title + ' ' + (r.description || '') + ' ' + (r.tags || []).join(' ') + ' ' + (r.source || '')).toLowerCase();
          if (hay.indexOf(q) < 0) return false;
        }
        return true;
      });

      list.sort(function (a, b) {
        if (changed === 'sort:title') return (a.title || a.id).localeCompare(b.title || b.id);
        if (changed === 'sort:type') return (a.type || '').localeCompare(b.type || '') || a.id.localeCompare(b.id);
        return (b.updated || '') < (a.updated || '') ? -1 : (b.updated || '') > (a.updated || '') ? 1 : a.id.localeCompare(b.id);
      });

      countEl.textContent = list.length + ' of ' + rows.length;
      if (!list.length) {
        out.innerHTML = '<div class="k-state-box"><p>No notes match.</p>' +
          '<button type="button" data-b-reset>Clear filters</button></div>';
        var resetBtn = out.querySelector('[data-b-reset]');
        if (resetBtn) resetBtn.addEventListener('click', resetAll);
        return;
      }

      out.innerHTML = '<ul class="k-note-list">' + list.map(function (r, idx) {
        var metaParts = [];
        if (r.type) metaParts.push(r.type);
        if (r.source) metaParts.push(r.source);
        if (r.private) metaParts.push('private');
        if (r.updated) metaParts.push(relativeTime(r.updated));
        var flag = r.status === 'draft' || r.status === 'deprecated' || r.stale ? badges(r) : '';
        return '<li data-rank="' + (idx + 1) + '">' +
          '<a class="k-note-row" href="' + conceptHref(r.id) + '">' +
            '<span class="k-note-row-main">' +
              '<span class="k-note-row-title">' + esc(r.title || r.id) + '</span>' +
              (r.description ? '<span class="k-note-row-desc">' + esc(r.description) + '</span>' : '') +
            '</span>' +
            '<span class="k-note-row-meta">' + flag + '<span>' + esc(metaParts.join(' · ')) + '</span></span>' +
          '</a></li>';
      }).join('') + '</ul>';
    }

    function resetAll() {
      queryEl.value = '';
      typeSel.value = '';
      sourceSel.value = '';
      privacySel.value = '';
      changedSel.value = '';
      tagSel.selectedIndex = 0;
      changeUrlFilters();
    }

    function changeUrlFilters() {
      var href = browseHref(typeSel.value, selectedTag());
      if (location.hash !== href) history.replaceState(null, '', href);
      draw();
    }

    queryEl.addEventListener('input', draw);
    typeSel.addEventListener('change', changeUrlFilters);
    tagSel.addEventListener('change', changeUrlFilters);
    sourceSel.addEventListener('change', draw);
    privacySel.addEventListener('change', draw);
    changedSel.addEventListener('change', draw);
    clearBtn.addEventListener('click', resetAll);

    draw();
    if (initialTag !== null && (document.activeElement === document.body || document.activeElement === view)) tagSel.focus();
  }

  /* ---- Knowledge Note reader (#concept/<id>) + Right Pane ---------------- */
  async function renderNote(id, seq, was, openParams) {
    if (!id) { location.hash = '#browse'; return; }
    var brain = BRAIN;
    var readonly = Boolean(STATUS && STATUS.readonly);

    view.innerHTML = '<div class="k-page k-note"><p class="muted" role="status">Loading the note…</p></div>';

    var c;
    try {
      c = await api('read_concept', openParams(id));
    } catch (err) {
      if (stale(seq)) return;
      view.innerHTML = '<div class="k-page k-note"><div class="k-state-box" role="alert">' +
        '<h2>Note not found</h2><p class="muted">' + esc(err.message || 'This note could not be opened.') + '</p>' +
        '<a class="link-button" href="#browse">Back to Library</a></div></div>';
      return;
    }
    if (stale(seq)) return;

    var fm = c.frontmatter;
    var s = c.signals;
    var title = typeof fm.title === 'string' && fm.title.trim() ? fm.title : id;
    document.title = title + ' · okbrain';

    if (fm.type === 'forwarding' && typeof fm.filed_to === 'string') {
      view.innerHTML = '<div class="k-page k-note"><h2>' + esc(title) + '</h2>' +
        '<p>This capture was filed at ' + conceptLink(fm.filed_to) + '.</p><div id="c-source"></div></div>';
      mountMarkdownSource(view.querySelector('#c-source'), c.raw);
      return;
    }

    var tags = Array.isArray(fm.tags) ? fm.tags.filter(function (tag) { return typeof tag === 'string'; })
      : (typeof fm.tags === 'string' && fm.tags.trim() ? [fm.tags] : []);
    var inInbox = tags.indexOf('inbox') >= 0;
    var verified = Array.isArray(fm.verified) ? fm.verified : (fm.verified ? [fm.verified] : []);
    var sources = Array.isArray(fm.sources) ? fm.sources : (fm.sources ? [fm.sources] : []);
    var isPrivate = Boolean(fm.db_only) || String(id).toLowerCase().startsWith('db_only/');
    var isComputation = String(fm.type || '').toLowerCase() === 'attested computation';

    view.innerHTML =
      '<div class="k-page k-note">' +
        (readonly ? readonlyNoticeHtml() : '') +
        '<header class="k-note-head">' +
          '<div class="k-note-head-row">' +
            '<div class="k-note-titles">' +
              '<h2>' + esc(title) + '</h2>' +
              '<div class="k-note-sub">' +
                '<code>' + esc(id) + '.md</code>' +
                (fm.type ? ' · <span>' + esc(fm.type) + '</span>' : '') +
                (isPrivate ? ' · <span>private</span>' : '') +
                ' ' + badges({ status: s.status, trust: s.trust, stale: s.stale, staleAfter: fm.stale_after }) +
              '</div>' +
            '</div>' +
            '<div class="k-note-actions">' +
              (readonly ? '' : '<a href="' + editHref(id) + '" class="link-button primary">Edit</a>') +
              '<button type="button" id="c-pane-btn" aria-controls="right-pane" aria-expanded="false">' + icon('panel-right') + '<span>Links</span></button>' +
              '<div class="k-menu-anchor">' +
                '<button type="button" id="c-menu-btn" aria-label="Note actions" aria-haspopup="menu" aria-expanded="false" aria-controls="c-menu">' + icon('more') + '</button>' +
                '<div id="c-menu" class="k-popover" role="menu" aria-label="Note actions" hidden>' +
                  '<a role="menuitem" href="' + graphHref(id) + '">Open in graph</a>' +
                  '<a role="menuitem" href="' + mapHref(id) + '">Focused map</a>' +
                  (readonly ? '' : '<button role="menuitem" type="button" data-act="verify">Review now</button>') +
                  (readonly ? '' : '<button role="menuitem" type="button" data-act="suggest">Suggest links</button>') +
                  '<button role="menuitem" type="button" data-act="copy-link">Copy link</button>' +
                  (inInbox && !readonly ? '<button role="menuitem" type="button" data-act="read">Mark read</button>' : '') +
                  (inInbox && !readonly ? '<a role="menuitem" href="#inbox-file/' + encodeURIComponent(id) + '">File inbox note</a>' : '') +
                  (!inInbox && !readonly ? '<button role="menuitem" type="button" data-act="move-inbox">Move to Inbox</button>' : '') +
                  '<button role="menuitem" type="button" data-act="toggle-source">View Markdown source</button>' +
                  (readonly ? '' : '<hr>' +
                    (s.status === 'deprecated'
                      ? '<button role="menuitem" type="button" data-act="restore">Restore (stable)</button>'
                      : '<button role="menuitem" type="button" data-act="deprecate">Deprecate</button>') +
                    '<button role="menuitem" type="button" class="danger-item" data-act="delete">Delete…</button>') +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          (fm.description ? '<p class="k-note-lead">' + esc(fm.description) + '</p>' : '') +
          '<div id="c-msg" class="k-note-status" role="status" aria-live="polite"></div>' +
        '</header>' +
        '<div id="c-suggest"></div>' +
        '<div id="c-source" hidden></div>' +
        '<article class="k-note-body concept-body md" id="c-body"></article>' +
        (isComputation ? '<section id="c-computation"></section>' : '') +
      '</div>';

    if (typeof window.renderBody === 'function') window.renderBody(document.getElementById('c-body'), c.body, id);
    if (was && was !== s.trust && window.Okb) window.Okb.stamp(view.querySelector('.k-note-sub .badge.trust-' + s.trust));

    var sourceHost = document.getElementById('c-source');
    var sourceMounted = false;
    var msgEl = document.getElementById('c-msg');
    var menuBtn = document.getElementById('c-menu-btn');
    var menu = document.getElementById('c-menu');
    var paneBtn = document.getElementById('c-pane-btn');

    function closeMenu(restoreFocus) {
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      menuBtn.setAttribute('aria-expanded', 'false');
      if (restoreFocus && menuBtn.isConnected) menuBtn.focus();
    }

    menuBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var opening = menu.hidden;
      menu.hidden = !opening;
      menuBtn.setAttribute('aria-expanded', String(opening));
      if (opening) {
        var first = menu.querySelector('a, button');
        if (first) first.focus();
      }
    });

    function onDocClick(ev) {
      if (!menu.isConnected) {
        document.removeEventListener('click', onDocClick);
        return;
      }
      if (!menu.hidden && !menu.contains(ev.target) && ev.target !== menuBtn && !menuBtn.contains(ev.target)) {
        closeMenu(false);
      }
    }
    document.addEventListener('click', onDocClick);

    menu.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMenu(true); }
    });

    menu.addEventListener('click', async function (ev) {
      var link = ev.target.closest('a');
      if (link) { closeMenu(false); return; }
      var btn = ev.target.closest('button[data-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      closeMenu(false);

      if (act === 'suggest') {
        loadSuggestions(document.getElementById('c-suggest'), id, 'accept', 'Link');
        return;
      }
      if (act === 'toggle-source') {
        if (!sourceMounted) {
          mountMarkdownSource(sourceHost, c.raw);
          sourceMounted = true;
        }
        sourceHost.hidden = !sourceHost.hidden;
        var det = sourceHost.querySelector('details');
        if (det && !sourceHost.hidden) det.open = true;
        return;
      }
      if (act === 'copy-link') {
        var mdLink = '[' + title + '](/' + id + '.md)';
        try {
          await navigator.clipboard.writeText(mdLink);
          msgEl.textContent = 'Copied link ' + mdLink;
        } catch (_) {
          msgEl.textContent = mdLink;
        }
        return;
      }
      if (act === 'delete') {
        var ok = await confirmDialog('Delete note?', 'This removes ' + id + '.md from the brain. Git history keeps it if you sync.', 'Delete note');
        if (!ok || stale(seq)) return;
        try {
          await api('delete_concept', { id: id });
          location.hash = '#browse';
        } catch (err) {
          msgEl.innerHTML = errorBox(err);
        }
        return;
      }

      try {
        if (act === 'verify') {
          await api('review_done', { id: id });
          if (!stale(seq)) void renderNote(id, seq, s.trust, openParams);
        } else if (act === 'read') {
          await api('inbox_read', { id: id });
          if (!stale(seq)) void renderNote(id, seq, undefined, openParams);
        } else if (act === 'move-inbox') {
          var nextTags = tags.concat(['inbox']).join(', ');
          await api('write_concept', { id: id, tags: nextTags });
          if (!stale(seq)) {
            msgEl.textContent = 'Moved to Inbox.';
            void renderNote(id, seq, undefined, openParams);
          }
        } else if (act === 'deprecate') {
          await api('write_concept', { id: id, status: 'deprecated' });
          if (!stale(seq)) void renderNote(id, seq, undefined, openParams);
        } else if (act === 'restore') {
          await api('write_concept', { id: id, status: 'stable' });
          if (!stale(seq)) void renderNote(id, seq, undefined, openParams);
        }
      } catch (err) {
        if (!stale(seq)) msgEl.innerHTML = errorBox(err);
      }
    });

    document.getElementById('c-suggest').addEventListener('click', function (ev) {
      var btn = ev.target.closest('button[data-act="accept"]');
      if (btn) acceptSuggestion(btn, id);
    });

    if (isComputation) {
      var compHost = document.getElementById('c-computation');
      window.okbLoader.ensure('computation').then(function () {
        if (stale(seq) || !compHost || !compHost.isConnected) return;
        window.okbComputation.mount(compHost, {
          id: id, frontmatter: fm, readonly: readonly, api: api,
          detached: function () { return stale(seq); },
          reload: function () { void renderNote(id, seq, s.trust, openParams); },
        });
      }, function () {
        if (!stale(seq) && compHost && compHost.isConnected) {
          window.okbLoader.renderError(compHost, function () { void renderNote(id, seq, s.trust, openParams); });
        }
      });
    }

    /* ---- Links and provenance right pane ---- */
    var neighborDepth = 1;
    var neighborsCache = null;

    function renderLinkList(items, container) {
      container.replaceChildren();
      if (!items.length) {
        container.innerHTML = '<span class="muted">None</span>';
        return;
      }
      var ul = document.createElement('ul');
      ul.className = 'k-pane-links';
      ul.setAttribute('data-via', 'link');
      var limit = 3;
      function drawItems(expanded) {
        ul.replaceChildren();
        var shown = expanded ? items : items.slice(0, limit);
        shown.forEach(function (note, idx) {
          var li = document.createElement('li');
          li.setAttribute('data-rank', String(idx + 1));
          li.innerHTML = conceptLink(note.id, note.title || note.id);
          ul.appendChild(li);
        });
        if (!expanded && items.length > limit) {
          var moreLi = document.createElement('li');
          var moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'k-link-more';
          moreBtn.textContent = (items.length - limit) + ' more';
          moreBtn.addEventListener('click', function () { drawItems(true); });
          moreLi.appendChild(moreBtn);
          ul.appendChild(moreLi);
        }
      }
      drawItems(false);
      container.appendChild(ul);
    }

    function openNotePane() {
      if (!window.okbShell) return;
      if (window.okbShell.pane.isOpen('note-meta')) {
        window.okbShell.pane.close();
        return;
      }
      paneBtn.setAttribute('aria-expanded', 'true');
      window.okbShell.pane.open({
        id: 'note-meta',
        title: 'Links and provenance',
        routeBound: true,
        onClose: function () {
          if (paneBtn.isConnected) paneBtn.setAttribute('aria-expanded', 'false');
        },
        render: function (body) {
          body.innerHTML =
            '<div class="k-pane-stack">' +
              '<section class="k-pane-group">' +
                '<div class="k-pane-row"><strong>Links to</strong><span class="muted" data-out-count></span></div>' +
                '<div data-out-list><span class="muted">Loading…</span></div>' +
              '</section>' +
              '<section class="k-pane-group">' +
                '<div class="k-pane-row"><strong>Linked from</strong><span class="muted" data-in-count></span></div>' +
                '<div data-in-list><span class="muted">Loading…</span></div>' +
              '</section>' +
              '<div data-farther-list></div>' +
              '<dl class="k-pane-dl">' +
                '<dt>Source</dt><dd data-pane-sources></dd>' +
                '<dt>Created</dt><dd>' + R.actorLine(fm.generated) + (fm.timestamp && !fm.generated ? ' <span class="muted">(' + esc(fm.timestamp) + ')</span>' : '') + '</dd>' +
                '<dt>Reviewed</dt><dd>' + (verified.length ? verified.map(R.actorLine).join('<br>') : '<span class="muted">never</span>') + '</dd>' +
                '<dt>Privacy</dt><dd>' + (isPrivate ? 'private (db_only)' : 'shared') + '</dd>' +
                (tags.length ? '<dt>Tags</dt><dd>' + tagLinks(tags) + '</dd>' : '') +
                (fm.type === 'claim' ? '<dt>Confidence</dt><dd>' + esc(fm.confidence) + '%' + (fm.resolve_by ? ' · resolve by ' + esc(fm.resolve_by) : '') + (fm.outcome ? ' · <strong>' + esc(fm.outcome) + '</strong>' : ' · open') + '</dd>' : '') +
                (c.localUsage ? '<dt>Local usage</dt><dd>' + esc(c.localUsage.note.opens) + ' opens · ' + esc(c.localUsage.note.citations) + ' citations</dd>' : '') +
              '</dl>' +
              '<details class="k-pane-details"><summary>Details</summary>' +
                '<dl class="k-pane-dl">' +
                  '<dt>Path</dt><dd><code>' + esc(id) + '.md</code></dd>' +
                  '<dt>Status</dt><dd>' + esc(s.status) + ' · ' + esc(s.trust) + '</dd>' +
                  (fm.resource ? '<dt>Resource</dt><dd>' + R.resourceLink(fm.resource) + '</dd>' : '') +
                  (fm.stale_after ? '<dt>Stale after</dt><dd>' + esc(fm.stale_after) + '</dd>' : '') +
                  (isComputation ? '<dt>Runtime</dt><dd>' + esc(fm.runtime || '(missing)') + '</dd>' : '') +
                '</dl>' +
                '<form class="k-depth-form"><label class="field"><span>Neighborhood depth</span>' +
                  '<input name="depth" type="number" min="1" max="6" value="' + esc(neighborDepth) + '"></label>' +
                  '<button type="submit">Show links</button></form>' +
              '</details>' +
            '</div>';

          // Populate sources (including internal concept titles)
          var srcEl = body.querySelector('[data-pane-sources]');
          if (!sources.length) {
            srcEl.innerHTML = fm.resource ? R.resourceLink(fm.resource) : '<span class="muted">Written in brain</span>';
          } else {
            var internalIds = [];
            sources.forEach(function (src) {
              var cid = R.internalSourceId(src);
              if (cid && internalIds.indexOf(cid) < 0) internalIds.push(cid);
            });
            var drawSources = function (titles) {
              srcEl.innerHTML = R.sourceList(sources, function (cid) { return conceptLink(cid, titles.get(cid)); });
            };
            drawSources(new Map());
            if (internalIds.length) {
              Promise.all(internalIds.map(function (cid) {
                return api('read_concept', { id: cid }).then(function (note) {
                  return [cid, typeof note.frontmatter.title === 'string' && note.frontmatter.title.trim() ? note.frontmatter.title : cid];
                });
              })).then(function (pairs) {
                if (srcEl.isConnected && !stale(seq)) drawSources(new Map(pairs));
              }).catch(function () {});
            }
          }

          var outCount = body.querySelector('[data-out-count]');
          var inCount = body.querySelector('[data-in-count]');
          var outList = body.querySelector('[data-out-list]');
          var inList = body.querySelector('[data-in-list]');
          var fartherEl = body.querySelector('[data-farther-list]');

          async function loadNeighbors(depth) {
            if (STATUS && !STATUS.hasIndex) {
              outCount.textContent = '';
              inCount.textContent = '';
              outList.innerHTML = readonly
                ? '<span class="muted">No local search index on this read-only brain.</span>'
                : '<span class="muted">No search index yet.</span> <button type="button" data-pane-index>Rebuild index</button>';
              inList.innerHTML = '<span class="muted">—</span>';
              var idxBtn = outList.querySelector('[data-pane-index]');
              if (idxBtn) idxBtn.addEventListener('click', async function () {
                idxBtn.disabled = true;
                try {
                  await buildLocalIndex(brain);
                  if (body.isConnected && !stale(seq)) void loadNeighbors(depth);
                } catch (err) {
                  if (body.isConnected) outList.innerHTML = errorBox(err);
                }
              });
              return;
            }
            try {
              var neighbors = (depth === 1 && neighborsCache) ? neighborsCache : await api('graph_neighbors', { id: id, depth: depth });
              if (depth === 1) neighborsCache = neighbors;
              if (!body.isConnected || stale(seq)) return;
              var out = neighbors.filter(function (n) { return n.dir === 'out' || n.dir === 'both'; });
              var back = neighbors.filter(function (n) { return n.dir === 'in' || n.dir === 'both'; });
              outCount.textContent = String(out.length);
              inCount.textContent = String(back.length);
              renderLinkList(out, outList);
              renderLinkList(back, inList);
              var farther = new Map();
              neighbors.forEach(function (n) {
                if (n.depth <= 1) return;
                if (!farther.has(n.depth)) farther.set(n.depth, []);
                farther.get(n.depth).push(n);
              });
              fartherEl.replaceChildren();
              farther.forEach(function (group, hops) {
                var sec = document.createElement('section');
                sec.className = 'k-pane-group';
                sec.innerHTML = '<div class="k-pane-row"><strong>' + esc(hops) + ' hops away</strong><span class="muted">' + group.length + '</span></div><div data-hop-list></div>';
                renderLinkList(group, sec.querySelector('[data-hop-list]'));
                fartherEl.appendChild(sec);
              });
            } catch (err) {
              if (!body.isConnected || stale(seq)) return;
              outList.innerHTML = errorBox(err);
              inList.replaceChildren();
            }
          }

          var depthForm = body.querySelector('.k-depth-form');
          if (depthForm) {
            depthForm.addEventListener('submit', function (ev) {
              ev.preventDefault();
              var val = Number(depthForm.elements.depth.value);
              neighborDepth = Number.isFinite(val) && val >= 1 ? Math.min(6, Math.round(val)) : 1;
              neighborsCache = null;
              void loadNeighbors(neighborDepth);
            });
          }

          void loadNeighbors(neighborDepth);
        },
      });
    }

    paneBtn.addEventListener('click', openNotePane);
    setPaneToggle(openNotePane);
  }

  /* ---- Ask Citations Right Pane & Shared Conversation Engine -------------- */
  function renderAnswerMarkdown(outEl, result, onCiteClick) {
    var citations = Array.isArray(result.citations) ? result.citations : [];
    var referenced = new Map(citations.map(function (item, idx) { return [item.id, { citation: item, num: idx + 1, idx: idx }]; }));
    var tpl = document.createElement('template');
    tpl.innerHTML = R.renderMarkdown(result.answer || '');
    tpl.content.querySelectorAll('img').forEach(function (img) { img.replaceWith(img.alt || ''); });
    outEl.replaceChildren(tpl.content);
    R.wireLinks(outEl, { baseId: '', hrefFor: conceptHref, known: function (id) { return referenced.has(id); } });
    if (!referenced.size) return;
    var walker = document.createTreeWalker(outEl, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) {
      var parent = walker.currentNode.parentElement;
      if (parent && !parent.closest('a,code,pre')) nodes.push(walker.currentNode);
    }
    nodes.forEach(function (node) {
      var text = node.textContent || '';
      var matches = Array.from(text.matchAll(/\[([^\][\n]+)\]/gu)).filter(function (m) { return referenced.has(m[1].trim()); });
      if (!matches.length) return;
      var frag = document.createDocumentFragment();
      var offset = 0;
      matches.forEach(function (m) {
        var entry = referenced.get(m[1].trim());
        if (m.index > offset) frag.append(text.slice(offset, m.index));
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'k-cite-chip';
        btn.textContent = '[' + entry.num + ']';
        btn.setAttribute('aria-label', 'Inspect citation ' + entry.num + ': ' + (entry.citation.title || entry.citation.id));
        btn.addEventListener('click', function () { onCiteClick(entry.idx); });
        frag.append(btn);
        offset = m.index + m[0].length;
      });
      if (offset < text.length) frag.append(text.slice(offset));
      node.replaceWith(frag);
    });
  }

  function buildAnswerActions(question, result, current, onCitations) {
    var wrap = document.createElement('div');
    wrap.className = 'k-answer-actions';

    var citeBtn = document.createElement('button');
    citeBtn.type = 'button';
    var count = Array.isArray(result.citations) ? result.citations.length : 0;
    citeBtn.textContent = count ? 'Citations (' + count + ')' : 'Citations';
    citeBtn.addEventListener('click', function () { onCitations(0); });
    wrap.appendChild(citeBtn);

    if (typeof result.answer === 'string' && result.answer.trim()) {
      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.textContent = 'Copy';
      wrap.appendChild(copyBtn);

      var status = document.createElement('span');
      status.className = 'muted k-action-status';
      status.setAttribute('role', 'status');

      var citationsMd = (result.citations || []).flatMap(function (citation) {
        if (typeof citation?.id !== 'string') return [];
        var parts = citation.id.split('/');
        if (parts.some(function (part) { return !part || part === '.' || part === '..' || /[\\\x00]/u.test(part); })) return [];
        var path = parts.map(function (part) {
          return encodeURIComponent(part).replace(/[()]/g, function (ch) { return ch === '(' ? '%28' : '%29'; });
        }).join('/');
        var label = typeof citation.title === 'string' && citation.title.trim() ? citation.title : citation.id;
        var safeTitle = label.replace(/\s+/g, ' ').replace(/[\\\[\]`*_<>~&]/g, '\\$&');
        return ['- [' + safeTitle + '](/' + path + '.md)'];
      });
      var quoted = question.split('\n').map(function (line) { return '> ' + line; }).join('\n');
      var md = '## Question\n\n' + quoted + '\n\n' +
        (citationsMd.length ? '## Verified citations\n\n' + citationsMd.join('\n') + '\n\n' : '') +
        '## Answer\n\n' + result.answer;

      copyBtn.addEventListener('click', async function () {
        try {
          await navigator.clipboard.writeText(md);
          if (wrap.isConnected && current()) status.textContent = 'Copied.';
        } catch (_) {
          if (wrap.isConnected && current()) status.textContent = 'Copy unavailable.';
        }
      });

      var canSave = typeof result.draftReceipt === 'string' && result.draftReceipt && STATUS && STATUS.readonly === false;
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = 'Save as note';
      if (!canSave) {
        saveBtn.disabled = true;
        saveBtn.title = STATUS && STATUS.readonly ? 'This brain is read-only.' : 'Only completed answers can be saved.';
      }
      wrap.appendChild(saveBtn);
      wrap.appendChild(status);

      if (canSave) {
        var confirmBox = document.createElement('div');
        confirmBox.className = 'k-save-confirm';
        confirmBox.hidden = true;
        var brainName = (STATUS && (STATUS.brain || basename(STATUS.bundle))) || 'this brain';
        confirmBox.innerHTML = '<p>Save the question, answer, and verified citations in <strong>' + esc(brainName) + '</strong> as a private draft?</p>' +
          '<div class="k-save-confirm-row"><button type="button" data-confirm-save>Save private draft</button>' +
          '<button type="button" data-cancel-save>Cancel</button></div>';
        wrap.appendChild(confirmBox);

        saveBtn.addEventListener('click', function () {
          confirmBox.hidden = !confirmBox.hidden;
          if (!confirmBox.hidden) confirmBox.querySelector('[data-confirm-save]').focus();
        });
        confirmBox.querySelector('[data-cancel-save]').addEventListener('click', function () {
          confirmBox.hidden = true;
          saveBtn.focus();
        });
        var doSave = confirmBox.querySelector('[data-confirm-save]');
        doSave.addEventListener('click', async function () {
          doSave.disabled = true;
          saveBtn.disabled = true;
          status.textContent = 'Saving…';
          try {
            var res = await fetch('/api/ask/private-draft', {
              method: 'POST',
              headers: headers({ 'content-type': 'application/json' }),
              body: JSON.stringify({
                receipt: result.draftReceipt, question: question, answer: result.answer,
                citations: result.citations, provider: result.provider, model: result.model,
              }),
            });
            var payload = await res.json();
            if (!res.ok) throw new Error(payload.error || 'Could not save private draft.');
            if (!wrap.isConnected || !current()) return;
            await refreshStatus(true);
            confirmBox.hidden = true;
            saveBtn.remove();
            status.innerHTML = (payload.result.created ? 'Saved as note. ' : 'Already saved. ') +
              conceptLink(payload.result.id, 'Open note');
          } catch (err) {
            if (wrap.isConnected && current()) {
              status.textContent = err.message || 'Could not save.';
              doSave.disabled = false;
              saveBtn.disabled = false;
            }
          }
        });
      }
    }
    return wrap;
  }

  function createAskWorkspace(opts) {
    var mode = opts.mode; // 'ask' or 'ask-plan'
    var arg = opts.arg;
    var current = opts.current;
    var brain = BRAIN;
    var readonly = Boolean(STATUS && STATUS.readonly);

    var convId = arg && ID_RE.test(arg) ? arg : null;
    var convTitle = mode === 'ask-plan' ? 'Ask with ChatGPT' : 'Ask';
    var turns = [];
    var ready = !convId;
    var previous = null;
    var includePrev = false;
    var activeCitations = [];
    var inProgress = false;
    var pendingTurnId = null;

    view.innerHTML =
      '<div class="k-page k-ask">' +
        '<header class="k-ask-head">' +
          '<h2 data-k-ask-title>' + esc(convTitle) + '</h2>' +
          '<div class="k-ask-head-actions">' +
            '<button type="button" data-k-open-cites aria-controls="right-pane" aria-expanded="false">' + icon('panel-right') + '<span>Citations</span></button>' +
            '<div class="k-menu-anchor">' +
              '<button type="button" data-k-conv-menu-btn aria-label="Conversation actions" aria-haspopup="menu" aria-expanded="false">' + icon('more') + '</button>' +
              '<div class="k-popover" role="menu" aria-label="Conversation actions" data-k-conv-menu hidden>' +
                '<a role="menuitem" href="' + threadHref(mode) + '">New conversation</a>' +
                '<button role="menuitem" type="button" data-conv-rename hidden>Rename conversation</button>' +
                '<button role="menuitem" type="button" class="danger-item" data-conv-delete hidden>Delete conversation…</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</header>' +
        '<div class="k-ask-banner" data-k-ask-banner></div>' +
        '<div class="k-ask-scroll">' +
          '<div class="k-ask-thread">' +
            '<div data-k-ask-empty></div>' +
            '<div data-k-ask-turns></div>' +
            '<div data-k-ask-live class="k-exchange" hidden></div>' +
          '</div>' +
        '</div>' +
        '<div class="k-ask-composer-wrap" data-k-ask-composer></div>' +
      '</div>';

    var titleEl = view.querySelector('[data-k-ask-title]');
    var citesBtn = view.querySelector('[data-k-open-cites]');
    var menuBtn = view.querySelector('[data-k-conv-menu-btn]');
    var menuEl = view.querySelector('[data-k-conv-menu]');
    var renameBtn = menuEl.querySelector('[data-conv-rename]');
    var deleteBtn = menuEl.querySelector('[data-conv-delete]');
    var bannerEl = view.querySelector('[data-k-ask-banner]');
    var emptyEl = view.querySelector('[data-k-ask-empty]');
    var turnsEl = view.querySelector('[data-k-ask-turns]');
    var liveEl = view.querySelector('[data-k-ask-live]');
    var composerHost = view.querySelector('[data-k-ask-composer]');

    function closeConvMenu(restore) {
      if (menuEl.hidden) return;
      menuEl.hidden = true;
      menuBtn.setAttribute('aria-expanded', 'false');
      if (restore && menuBtn.isConnected) menuBtn.focus();
    }

    menuBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var opening = menuEl.hidden;
      menuEl.hidden = !opening;
      menuBtn.setAttribute('aria-expanded', String(opening));
      if (opening) {
        var first = menuEl.querySelector('a, button:not([hidden])');
        if (first) first.focus();
      }
    });

    function onDocClick(ev) {
      if (!menuEl.isConnected) { document.removeEventListener('click', onDocClick); return; }
      if (!menuEl.hidden && !menuEl.contains(ev.target) && ev.target !== menuBtn && !menuBtn.contains(ev.target)) {
        closeConvMenu(false);
      }
    }
    document.addEventListener('click', onDocClick);

    function syncMenuItems() {
      var canManage = Boolean(convId && !readonly && !inProgress);
      renameBtn.hidden = !canManage;
      deleteBtn.hidden = !canManage;
    }

    renameBtn.addEventListener('click', async function () {
      closeConvMenu(false);
      if (!convId || !current() || inProgress) return;
      var dlg = document.createElement('dialog');
      dlg.className = 'k-dialog';
      dlg.innerHTML = '<form class="k-dialog-body" method="dialog"><h3>Rename conversation</h3>' +
        '<label class="field"><span>Title</span><input name="title" maxlength="100" value="' + esc(convTitle) + '" required></label>' +
        '<div class="k-dialog-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Rename</button></div></form>';
      document.body.appendChild(dlg);
      dlg.querySelector('[data-cancel]').addEventListener('click', function () { dlg.close(); dlg.remove(); });
      dlg.querySelector('form').addEventListener('submit', async function (ev) {
        ev.preventDefault();
        var nextTitle = dlg.querySelector('input').value.trim();
        if (!nextTitle) return;
        try {
          var renamed = await conversationApi({ action: 'rename', id: convId, title: nextTitle });
          dlg.close();
          dlg.remove();
          if (!current()) return;
          convTitle = renamed.title;
          titleEl.textContent = convTitle;
          void refreshRecentSidebar(true);
        } catch (err) {
          dlg.close();
          dlg.remove();
          if (current()) bannerEl.innerHTML = errorBox(err);
        }
      });
      dlg.showModal();
      dlg.querySelector('input').select();
    });

    deleteBtn.addEventListener('click', async function () {
      closeConvMenu(false);
      if (!convId || !current() || inProgress) return;
      var ok = await confirmDialog('Delete conversation?', 'This removes the saved conversation from this brain.', 'Delete');
      if (!ok || !current()) return;
      try {
        await conversationApi({ action: 'delete', id: convId, confirm: true });
        void refreshRecentSidebar(true);
        if (current()) location.hash = threadHref(mode);
      } catch (err) {
        if (current()) bannerEl.innerHTML = errorBox(err);
      }
    });

    var composer = mountComposer(composerHost, {
      initialMode: 'ask',
      planMode: mode === 'ask-plan',
      planModel: opts.initialPlanModel || '',
      askPlaceholder: convId ? 'Ask a follow-up' : 'Ask your brain, or write a note',
      notePlaceholder: 'Write a note',
      onSwitchRoute: function (targetHash, draftText, planModel) {
        if (draftText && draftText.trim()) {
          K.setPendingAsk({ question: draftText.trim(), planMode: targetHash.startsWith('#ask-plan'), planModel: planModel, draftOnly: true });
        }
        location.hash = targetHash;
      },
      onPlanModelChange: opts.onPlanModelChange,
      onAskSubmit: opts.onSubmit,
      onStop: opts.onStop,
    });

    function syncPreviousControls() {
      var slot = composer.historySlot;
      if (!previous) {
        slot.hidden = true;
        slot.replaceChildren();
        return;
      }
      slot.hidden = false;
      slot.innerHTML =
        '<label class="k-history-check"><input type="checkbox" data-k-inc-prev' + (includePrev ? ' checked' : '') + '>' +
        '<span>Include previous exchange</span></label>' +
        '<details class="k-history-preview"' + (includePrev ? ' open' : '') + '><summary>Preview included exchange</summary>' +
          '<pre>' + esc('You\n' + previous.question + '\n\nAnswer\n' + previous.answer) + '</pre>' +
        '</details>';
      slot.querySelector('[data-k-inc-prev]').addEventListener('change', function (ev) {
        includePrev = ev.target.checked;
        var det = slot.querySelector('details');
        if (det) det.open = includePrev;
        if (window.okbShell && window.okbShell.pane.isOpen('citations')) {
          openCitationsPane(activeCitations, { focus: false, forceRender: true });
        }
      });
    }

    function openCitationsPane(citations, paneOpts) {
      if (!window.okbShell) return;
      var o = paneOpts || {};
      activeCitations = Array.isArray(citations) ? citations : activeCitations;
      if (o.toggle && window.okbShell.pane.isOpen('citations')) {
        window.okbShell.pane.close();
        return;
      }
      citesBtn.setAttribute('aria-expanded', 'true');
      window.okbShell.pane.open({
        id: 'citations',
        title: 'Citations',
        routeBound: true,
        focus: o.focus !== false,
        onClose: function () {
          if (citesBtn.isConnected) citesBtn.setAttribute('aria-expanded', 'false');
        },
        render: function (body) {
          body.replaceChildren();
          var wrap = document.createElement('div');
          wrap.className = 'k-pane-stack';
          if (!activeCitations.length) {
            var none = document.createElement('p');
            none.className = 'muted';
            none.textContent = 'Sources appear here when an answer cites a note.';
            wrap.appendChild(none);
          } else {
            var list = document.createElement('ol');
            list.className = 'k-cite-list';
            list.setAttribute('data-via', 'link');
            activeCitations.forEach(function (cit, idx) {
              var li = document.createElement('li');
              li.className = 'k-cite-card';
              li.setAttribute('data-rank', String(idx + 1));
              if (o.highlight === idx) li.classList.add('is-highlighted');
              li.innerHTML =
                '<div class="k-cite-head">' +
                  '<span class="k-cite-num">[' + (idx + 1) + ']</span>' +
                  '<strong class="k-cite-title">' + esc(cit.title || cit.id) + '</strong>' +
                '</div>' +
                '<div class="k-cite-path"><code>' + esc(cit.id) + '.md</code></div>' +
                '<p class="k-cite-excerpt muted" data-cite-excerpt>Loading excerpt…</p>' +
                '<div class="k-cite-links">' +
                  '<a class="link-button small" href="' + conceptHref(cit.id) + '">Open note</a>' +
                  '<a class="k-subtle-link" href="' + graphHref(cit.id) + '">Graph</a>' +
                '</div>';
              list.appendChild(li);

              var excerptEl = li.querySelector('[data-cite-excerpt]');
              api('read_concept', { id: cit.id }).then(function (note) {
                if (!excerptEl.isConnected || !current()) return;
                var txt = String(note.body || '').replace(/\s+/g, ' ').trim();
                excerptEl.textContent = txt ? '"' + txt.slice(0, 180) + (txt.length > 180 ? '…' : '') + '"' : 'No body text.';
              }).catch(function () {
                if (excerptEl.isConnected) excerptEl.textContent = '';
              });
            });
            wrap.appendChild(list);
          }

          if (previous) {
            var prevBox = document.createElement('section');
            prevBox.className = 'k-pane-prev';
            prevBox.innerHTML =
              '<div>Previous exchange included: <strong>' + (includePrev ? 'yes' : 'no') + '</strong></div>' +
              '<button type="button" data-pane-toggle-prev>' + (includePrev ? 'Exclude' : 'Include') + '</button>';
            prevBox.querySelector('[data-pane-toggle-prev]').addEventListener('click', function () {
              includePrev = !includePrev;
              syncPreviousControls();
              openCitationsPane(activeCitations, { focus: false });
            });
            wrap.appendChild(prevBox);
          }

          body.appendChild(wrap);
          if (typeof o.highlight === 'number') {
            var target = wrap.querySelectorAll('.k-cite-card')[o.highlight];
            if (target) target.scrollIntoView({ block: 'nearest' });
          }
        },
      });
    }

    citesBtn.addEventListener('click', function () { openCitationsPane(activeCitations, { toggle: true }); });
    setPaneToggle(function () { openCitationsPane(activeCitations, { toggle: true }); });

    function drawTurns() {
      turnsEl.replaceChildren();
      turns.forEach(function (t) {
        var box = document.createElement('div');
        box.className = 'k-exchange';
        var qEl = document.createElement('div');
        qEl.className = 'k-question';
        qEl.textContent = t.question;
        var aEl = document.createElement('article');
        aEl.className = 'k-answer';
        var body = document.createElement('div');
        body.className = 'md k-answer-body';
        renderAnswerMarkdown(body, t.result, function (idx) {
          openCitationsPane(t.result.citations || [], { highlight: idx });
        });
        var actions = buildAnswerActions(t.question, t.result, current, function (idx) {
          openCitationsPane(t.result.citations || [], { highlight: idx });
        });
        aEl.append(body, actions);
        box.append(qEl, aEl);
        turnsEl.appendChild(box);
      });
      emptyEl.hidden = turns.length > 0 || !liveEl.hidden;
    }

    function showEmptySuggestions(noteCount) {
      if (turns.length > 0 || convId || inProgress || !liveEl.hidden) {
        emptyEl.hidden = true;
        return;
      }
      emptyEl.hidden = false;
      if (noteCount === 0) {
        emptyEl.innerHTML = '<div class="k-state-box"><p>Ask about your notes once you have some.</p>' +
          '<a class="link-button" href="#add">Add notes</a></div>';
        return;
      }
      var prompts = [
        'What have I saved recently?',
        'Which topics are covered in my notes?',
        'Summarize the main points in my sources',
        'Find related notes and explain the links',
      ];
      emptyEl.innerHTML = '<div class="k-ask-empty"><h3>Ask across your notes</h3>' +
        '<p class="muted">Answers cite notes in this brain. Select any citation to inspect it.</p>' +
        '<div class="k-suggestions">' + prompts.map(function (p) {
          return '<button type="button" data-k-suggest="' + esc(p) + '">' + esc(p) + '</button>';
        }).join('') + '</div></div>';
      emptyEl.querySelectorAll('[data-k-suggest]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          composer.input.value = btn.getAttribute('data-k-suggest');
          composer.input.focus();
        });
      });
    }

    if (convId) {
      emptyEl.hidden = false;
      emptyEl.innerHTML = '<p class="muted" role="status">Loading the conversation…</p>';
      void conversationApi(convId).then(function (stored) {
        if (!current()) return;
        turns = stored.turns || [];
        ready = true;
        convTitle = stored.title || convTitle;
        titleEl.textContent = convTitle;
        previous = stored.previous || null;
        includePrev = false;
        syncPreviousControls();
        syncMenuItems();
        drawTurns();
        if (turns.length) {
          activeCitations = turns[turns.length - 1].result.citations || [];
        }
      }, function (err) {
        if (!current()) return;
        ready = true;
        emptyEl.innerHTML = '<div class="k-state-box" role="alert"><p>' + esc(err.message || 'Could not load conversation.') + '</p>' +
          '<a class="link-button" href="' + threadHref(mode) + '">Start new conversation</a></div>';
      });
    } else {
      syncMenuItems();
      void api('list_concepts', {}).then(function (ids) {
        if (!current()) return;
        showEmptySuggestions(Array.isArray(ids) ? ids.length : 1);
      }).catch(function () {
        if (current()) showEmptySuggestions(1);
      });
    }

    return {
      composer: composer,
      bannerEl: bannerEl,
      liveEl: liveEl,
      isReady: function () { return ready; },
      nextConversationPayload: function () {
        if (readonly) return null;
        var nextId = convId || (crypto.randomUUID ? crypto.randomUUID() : null);
        var turn = crypto.randomUUID ? crypto.randomUUID() : null;
        if (!nextId || !turn) return null;
        pendingTurnId = { id: nextId, turn: turn };
        return {
          id: nextId,
          turn: turn,
          previous: previous ? previous.id : null,
          includePrevious: Boolean(previous && includePrev),
        };
      },
      startLive: function (question) {
        inProgress = true;
        syncMenuItems();
        emptyEl.hidden = true;
        liveEl.hidden = false;
        liveEl.innerHTML =
          '<div class="k-question">' + esc(question) + '</div>' +
          '<article class="k-answer">' +
            '<div class="k-ask-status muted" role="status" data-live-status>Finding sources…</div>' +
            '<div class="k-ask-ctx" data-live-ctx></div>' +
            '<div class="md k-answer-body" data-live-body></div>' +
            '<div data-live-footer></div>' +
          '</article>';
        composer.setStreaming(true);
        return {
          statusEl: liveEl.querySelector('[data-live-status]'),
          ctxEl: liveEl.querySelector('[data-live-ctx]'),
          bodyEl: liveEl.querySelector('[data-live-body]'),
          footerEl: liveEl.querySelector('[data-live-footer]'),
        };
      },
      finishTurn: function (question, result) {
        inProgress = false;
        composer.setStreaming(false);
        var saved = pendingTurnId && !result.conversationError;
        if (saved) {
          var isNew = !convId;
          convId = pendingTurnId.id;
          if (isNew) {
            convTitle = question.replace(/\s+/g, ' ').trim().slice(0, 100);
            titleEl.textContent = convTitle;
            current.replaceHash(threadHref(mode, convId));
          }
          turns.push({ id: pendingTurnId.turn, at: new Date().toISOString(), question: question, result: result });
          previous = { id: pendingTurnId.turn, question: question, answer: result.answer };
          includePrev = false;
          syncPreviousControls();
          liveEl.hidden = true;
          liveEl.replaceChildren();
          drawTurns();
          void refreshRecentSidebar(true);
        } else {
          // Read-only or unsaved turn: show inline in liveEl
          var body = liveEl.querySelector('[data-live-body]');
          var statusEl = liveEl.querySelector('[data-live-status]');
          var footer = liveEl.querySelector('[data-live-footer]');
          if (statusEl) statusEl.textContent = result.conversationError || '';
          if (body) {
            renderAnswerMarkdown(body, result, function (idx) {
              openCitationsPane(result.citations || [], { highlight: idx });
            });
          }
          if (footer) {
            footer.replaceChildren(buildAnswerActions(question, result, current, function (idx) {
              openCitationsPane(result.citations || [], { highlight: idx });
            }));
          }
        }
        pendingTurnId = null;
        syncMenuItems();
        activeCitations = Array.isArray(result.citations) ? result.citations : [];
        if (activeCitations.length && window.innerWidth >= 1200) {
          openCitationsPane(activeCitations, { focus: false });
        } else if (window.okbShell && window.okbShell.pane.isOpen('citations')) {
          openCitationsPane(activeCitations, { focus: false });
        }
      },
      failLive: function (message, options) {
        inProgress = false;
        pendingTurnId = null;
        composer.setStreaming(false);
        syncMenuItems();
        var o = options || {};
        var statusEl = liveEl.querySelector('[data-live-status]');
        var footer = liveEl.querySelector('[data-live-footer]');
        if (statusEl) statusEl.textContent = message;
        if (footer) {
          footer.replaceChildren();
          if (typeof o.onRetry === 'function') {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = o.aborted ? 'Ask again' : 'Retry';
            btn.addEventListener('click', o.onRetry);
            footer.appendChild(btn);
          }
        }
      },
      openCitations: openCitationsPane,
      getBrain: function () { return brain; },
    };
  }

  function renderAsk(arg, seq, answerViewCurrent) {
    var current = answerViewCurrent(seq);
    var handoff = K.consumePendingAsk();

    var ws = createAskWorkspace({
      mode: 'ask',
      arg: arg,
      current: current,
      onStop: function () { if (U.getActiveAskAbort()) U.getActiveAskAbort().abort(); },
      onSubmit: function (payload) { void runAsk(payload); },
    });

    if (window.okbShell && window.okbShell.setRunStopHandler) {
      window.okbShell.setRunStopHandler(function () {
        if (U.getActiveAskAbort()) { U.getActiveAskAbort().abort(); return true; }
        return false;
      });
    }

    async function runAsk(payload) {
      if (!payload.question || U.getActiveAskAbort() || !current() || !ws.isReady()) return;
      var ctrl = new AbortController();
      U.setActiveAskAbort(ctrl);
      var next = ws.nextConversationPayload();
      var live = ws.startLive(payload.question);
      var draft = document.createTextNode('');
      live.bodyEl.classList.add('ask-partial');
      live.bodyEl.replaceChildren(draft);
      if (window.Okb) window.Okb.busy(true);
      try {
        var res = await fetch('/api/ask/stream', {
          method: 'POST',
          headers: headers({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            question: payload.question,
            profile: payload.profile,
            'include-private': Boolean(payload.includePrivate),
            ...(next ? { conversation: next } : {}),
          }),
          signal: ctrl.signal,
        });
        await readAnswerEvents(res, function (event, data) {
          if (!current()) return;
          if (event === 'context') {
            live.statusEl.textContent = 'Writing the answer…';
            live.ctxEl.innerHTML = data.length ? '<span class="muted">Reading</span> ' + citationLinks(data) : '';
          } else if (event === 'delta') {
            draft.appendData(data.text);
          } else if (event === 'done') {
            live.bodyEl.classList.remove('ask-partial');
            ws.composer.clear();
            ws.finishTurn(payload.question, data.result);
          }
        });
      } catch (err) {
        if (!current()) return;
        var aborted = ctrl.signal.aborted;
        if (isNetworkError(err) && window.okbShell) window.okbShell.setOffline(true);
        ws.failLive(aborted ? 'Answer stopped.' : (err.message || 'Could not get an answer.'), {
          aborted: aborted,
          onRetry: function () { void runAsk(payload); },
        });
      } finally {
        if (U.getActiveAskAbort() === ctrl) U.setActiveAskAbort(null);
        if (window.Okb) window.Okb.busy(false);
      }
    }

    if (handoff && handoff.question) {
      ws.composer.input.value = handoff.question;
      if (!handoff.draftOnly) void runAsk(handoff);
    }
  }

  /* ---- Unified Add + Sources (#add, #sources, #sources/markdown) --------- */
  function renderAdd(arg, seq, fromSources) {
    var brain = BRAIN;
    var name = STATUS ? (STATUS.brain || basename(STATUS.bundle)) : 'this brain';
    var readonly = Boolean(STATUS && STATUS.readonly);
    var urlPattern = /^https?:\/\/\S+$/i;

    view.innerHTML =
      '<div class="k-page k-add">' +
        '<header class="k-page-head"><h2>Add</h2></header>' +
        (readonly ? readonlyNoticeHtml() : '') +
        '<section class="k-add-capture" aria-label="Quick add">' +
          '<form id="k-add-form" class="k-add-box">' +
            '<textarea id="k-add-input" rows="2" placeholder="Paste text or a link" aria-label="Paste text or a link" required' + (readonly ? ' disabled' : '') + '></textarea>' +
            '<div id="k-add-note-opts" class="k-add-extra" hidden>' +
              '<div class="grid"><label class="field"><span>Title</span><input id="k-add-title" placeholder="First line by default"></label>' +
              '<label class="field"><span>Tags</span><input id="k-add-tags" placeholder="Comma-separated"></label></div>' +
            '</div>' +
            '<div id="k-add-url-opts" class="k-add-extra" hidden>' +
              '<div class="grid"><label class="field"><span>Quote</span><input id="k-add-quote" placeholder="Optional highlight"></label>' +
              '<label class="field"><span>Tags</span><input id="k-add-clip-tags" placeholder="Comma-separated"></label></div>' +
              '<div class="row"><label class="k-check-row"><input type="checkbox" id="k-add-read"> <span>Already read</span></label>' +
              '<label class="k-check-row"><input type="checkbox" id="k-add-autotag"> <span>Suggest tags with AI</span></label></div>' +
            '</div>' +
            '<div class="k-add-bar">' +
              '<button type="button" id="k-add-toggle-opts" class="k-meta-btn" aria-expanded="false"' + (readonly ? ' disabled' : '') + '>Options</button>' +
              '<button type="submit" id="k-add-submit" class="primary"' + (readonly ? ' disabled' : '') + '>Save</button>' +
            '</div>' +
          '</form>' +
          '<div id="k-add-status" class="k-add-status" role="status" aria-live="polite"></div>' +
          '<div class="k-add-quick-uploads">' +
            '<button type="button" id="k-upload-files"' + (readonly ? ' disabled' : '') + '>Upload files</button>' +
            '<button type="button" id="k-upload-folder"' + (readonly ? ' disabled' : '') + '>Upload a folder</button>' +
          '</div>' +
          '<div class="k-add-tools">' +
            '<details id="k-tool-bm"><summary>Bookmarklet</summary><div id="bm-out" class="k-tool-body"></div></details>' +
            '<details id="k-tool-rss"><summary>Pull RSS feeds</summary><div class="k-tool-body">' +
              '<form id="rssf" class="stack"><div class="grid">' +
              '<label class="field"><span>Feed URL</span><input id="rss-url" type="url" placeholder="All configured feeds"></label>' +
              '<label class="field"><span>Max new items per feed</span><input id="rss-limit" type="number" min="0" placeholder="Configured default"></label>' +
              '</div><div class="row"><button type="submit"' + (readonly ? ' disabled' : '') + '>Pull</button></div></form><div id="rss-out"></div>' +
              (readonly ? '' : '<details id="rss-settings"><summary>Manage saved feeds</summary>' +
              '<form class="stack"><label class="field"><span>Feed URLs (one per line)</span>' +
              '<textarea name="feeds" rows="4" spellcheck="false" disabled></textarea></label>' +
              '<div class="row"><button disabled>Save feed URLs</button><span role="status">Loading feed URLs…</span></div></form></details>') +
            '</div></details>' +
            (readonly ? '' : '<details id="k-tool-path"><summary>Import from server path</summary><div class="k-tool-body">' +
              '<form id="impf" class="stack">' +
              '<label class="field"><span>File or folder path on the okbrain server</span><input id="imp-path" required></label>' +
              '<div class="grid"><label class="field"><span>Destination folder</span><input id="imp-dest" placeholder="Brain root by default"></label>' +
              '<label class="field"><span>Type for files without one</span><input id="imp-type" placeholder="Note by default"></label></div>' +
              '<div class="row"><label class="k-check-row"><input type="checkbox" id="imp-over"> <span>Overwrite existing notes</span></label>' +
              '<button type="submit">Import</button></div></form><div id="imp-out" aria-live="polite"></div></div></details>') +
          '</div>' +
        '</section>' +
        '<section id="add-sources" class="k-sources-section" aria-labelledby="k-sources-heading">' +
          '<h3 id="k-sources-heading">Sources</h3>' +
          '<div class="k-source-rows">' +
            '<div class="k-source-item" data-src-row="conversations">' +
              '<div class="k-source-row-bar"><div><strong>Conversation exports</strong> <span class="muted">ChatGPT, Claude</span></div>' +
              '<button type="button" data-open-src="conversations" aria-expanded="false">Import</button></div>' +
              '<div class="k-source-drawer" data-src-panel="conversations" hidden></div>' +
            '</div>' +
            '<div class="k-source-item" data-src-row="files">' +
              '<div class="k-source-row-bar"><div><strong>Bookmarks and Markdown</strong></div>' +
              '<button type="button" data-open-src="files" aria-expanded="false">Import</button></div>' +
              '<div class="k-source-drawer" data-src-panel="files" hidden></div>' +
            '</div>' +
            '<div class="k-source-item" data-src-row="notion">' +
              '<div class="k-source-row-bar"><div><strong>Notion export</strong> <span class="muted">Export files or live pages</span></div>' +
              '<button type="button" data-open-src="notion" aria-expanded="false">Import</button></div>' +
              '<div class="k-source-drawer" data-src-panel="notion" hidden></div>' +
            '</div>' +
            '<div class="k-source-item" data-src-row="live">' +
              '<div class="k-source-row-bar"><div><strong>Live sources</strong> <span class="muted">Google Drive, Slack, Linear</span></div>' +
              '<button type="button" data-open-src="live" aria-expanded="false">Connect</button></div>' +
              '<div class="k-source-drawer" data-src-panel="live" hidden></div>' +
            '</div>' +
            '<div class="k-source-item" data-src-row="offline">' +
              '<div class="k-source-row-bar"><div><strong>Email and calendar</strong> <span class="muted">.eml and .ics files</span></div>' +
              '<button type="button" data-open-src="offline" aria-expanded="false">Import</button></div>' +
              '<div class="k-source-drawer" data-src-panel="offline" hidden></div>' +
            '</div>' +
          '</div>' +
          '<section class="k-connected-section" aria-labelledby="k-connected-heading">' +
            '<h4 id="k-connected-heading">Connected and recent imports</h4>' +
            '<div id="source-history" class="k-source-history" aria-live="polite"><p class="muted">Loading sources…</p></div>' +
          '</section>' +
        '</section>' +
      '</div>';

    // Quick add form (text capture OR web clip)
    var addInput = document.getElementById('k-add-input');
    var addSubmit = document.getElementById('k-add-submit');
    var addToggle = document.getElementById('k-add-toggle-opts');
    var noteOpts = document.getElementById('k-add-note-opts');
    var urlOpts = document.getElementById('k-add-url-opts');
    var addStatus = document.getElementById('k-add-status');
    var optsOpen = false;

    function isUrlInput() { return urlPattern.test(addInput.value.trim()); }
    function syncAddForm() {
      var isUrl = isUrlInput();
      addSubmit.textContent = isUrl ? 'Clip' : 'Save';
      noteOpts.hidden = !optsOpen || isUrl;
      urlOpts.hidden = !optsOpen || !isUrl;
    }
    addInput.addEventListener('input', syncAddForm);
    addToggle.addEventListener('click', function () {
      optsOpen = !optsOpen;
      addToggle.setAttribute('aria-expanded', String(optsOpen));
      syncAddForm();
    });
    document.getElementById('k-add-form').addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var val = addInput.value.trim();
      if (!val || readonly) return;
      addSubmit.disabled = true;
      var isUrl = isUrlInput();
      addStatus.textContent = isUrl ? 'Clipping page…' : 'Saving note…';
      try {
        var r;
        if (isUrl) {
          var clipParams = { url: val, read: document.getElementById('k-add-read').checked, 'auto-tag': document.getElementById('k-add-autotag').checked };
          var q = document.getElementById('k-add-quote').value.trim();
          var ct = document.getElementById('k-add-clip-tags').value.trim();
          if (q) clipParams.quote = q;
          if (ct) clipParams.tags = ct;
          r = await api('clip', clipParams);
        } else {
          var capParams = { text: val };
          var t = document.getElementById('k-add-title').value.trim();
          var tg = document.getElementById('k-add-tags').value.trim();
          if (t) capParams.title = t;
          if (tg) capParams.tags = tg;
          r = await api('capture', capParams);
        }
        if (stale(seq) || brain !== BRAIN) return;
        await refreshStatus(true);
        addInput.value = '';
        syncAddForm();
        addStatus.innerHTML = (isUrl ? 'Clipped. ' : 'Note saved. ') + conceptLink(r.id, 'Open note');
      } catch (err) {
        if (!stale(seq)) addStatus.innerHTML = errorBox(err);
      } finally {
        addSubmit.disabled = readonly;
      }
    });

    // Power tools (Bookmarklet, RSS, Server path import)
    var bmDetails = document.getElementById('k-tool-bm');
    bmDetails.addEventListener('toggle', function () {
      if (bmDetails.open && !document.getElementById('bm-out').hasChildNodes()) showBookmarklet();
    });
    var rssSettings = document.getElementById('rss-settings');
    if (rssSettings) mountRssSettings(rssSettings);
    var rssForm = document.getElementById('rssf');
    if (rssForm) rssForm.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var out = document.getElementById('rss-out');
      var params = {};
      var u = document.getElementById('rss-url').value.trim();
      var lim = document.getElementById('rss-limit').value;
      if (u) params.url = u;
      if (lim !== '') params.limit = Number(lim);
      out.textContent = 'Pulling feeds…';
      try {
        var res = await api('rss', params);
        await refreshStatus(true);
        out.innerHTML = '<div class="notice">' + esc(res.added.length + ' added, ' + res.skipped.length + ' skipped.') + '</div>';
      } catch (err) { out.innerHTML = errorBox(err); }
    });
    var impForm = document.getElementById('impf');
    if (impForm) impForm.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var out = document.getElementById('imp-out');
      var params = { path: document.getElementById('imp-path').value.trim(), overwrite: document.getElementById('imp-over').checked };
      var dest = document.getElementById('imp-dest').value.trim();
      var typ = document.getElementById('imp-type').value.trim();
      if (dest) params.dest = dest;
      if (typ) params.type = typ;
      out.textContent = 'Importing…';
      try {
        var res = await api('import', params);
        await refreshStatus(true);
        out.innerHTML = '<div class="notice">' + esc(res.imported.length + ' imported, ' + res.skipped.length + ' skipped.') + '</div>';
      } catch (err) { out.innerHTML = errorBox(err); }
    });

    // Sources expandable drawers (only 1 files panel mounted cleanly, live sources lazy-loaded)
    var mounted = { conversations: false, files: false, notion: false, live: false };
    var repeatFiles = null;
    var repeatNotion = null;
    var repeatConnected = null;

    function afterImport() {
      void refreshStatus(true);
      refreshHistory();
    }

    function mountConversationsDrawer(panel) {
      if (mounted.conversations) return;
      mounted.conversations = true;
      panel.innerHTML =
        '<p class="muted">Save ChatGPT or Claude conversations to <strong>' + esc(name) + '</strong> as private drafts. ' +
        '<a href="https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data" target="_blank" rel="noopener noreferrer">ChatGPT guide</a> · ' +
        '<a href="https://support.claude.com/en/articles/9450526-export-your-claude-data" target="_blank" rel="noopener noreferrer">Claude guide</a></p>' +
        (readonly ? '<p class="muted">Choose a writable brain to import conversations.</p>' :
        '<form id="source-form" class="source-panel"><div class="grid">' +
        '<label class="field"><span>Export provider</span><select id="source-provider"><option value="chatgpt">ChatGPT</option><option value="claude">Claude</option></select></label>' +
        '<label class="field"><span>Conversations file (.json)</span><input id="source-file" type="file" accept=".json,application/json" required></label></div>' +
        '<div class="row"><button id="source-preview" type="submit">Preview import</button>' +
        '<button id="source-confirm" type="button" hidden>Import drafts</button></div>' +
        '<div id="source-status" role="status"></div><div id="source-result" class="source-panel"></div></form>');

      if (readonly) return;
      var form = document.getElementById('source-form');
      var fileInput = document.getElementById('source-file');
      var providerInput = document.getElementById('source-provider');
      var previewBtn = document.getElementById('source-preview');
      var confirmBtn = document.getElementById('source-confirm');
      var statusEl = document.getElementById('source-status');
      var resultEl = document.getElementById('source-result');
      var receipt = null;
      var busy = false;

      function clear() {
        receipt = null;
        confirmBtn.hidden = true;
        statusEl.textContent = '';
        resultEl.replaceChildren();
      }
      async function run(commit) {
        var file = fileInput.files[0];
        if (busy || !file || stale(seq) || brain !== BRAIN || (commit && !receipt)) return;
        var chosen = commit ? receipt : null;
        clear();
        busy = true;
        fileInput.disabled = providerInput.disabled = previewBtn.disabled = true;
        statusEl.textContent = commit ? 'Importing private drafts…' : 'Reading export…';
        try {
          var r = await uploadConversations(file, providerInput.value, chosen);
          if (stale(seq) || brain !== BRAIN) return;
          var count = commit ? r.imported.length : r.planned.length;
          statusEl.textContent = count + (count === 1 ? ' draft ' : ' drafts ') +
            (commit ? 'imported' : 'ready to import') + (r.skipped.length ? '. ' + r.skipped.length + ' skipped.' : '.');
          if (count > 0) {
            resultEl.innerHTML = '<ol class="source-rows">' + r.drafts.slice(0, 50).map(function (d) {
              return '<li>' + (commit ? conceptLink(d.id, d.title) : esc(d.title)) +
                '<span class="muted"> · ' + esc(d.messages) + ' messages</span></li>';
            }).join('') + '</ol>';
          }
          if (r.skipped.length > 0) {
            resultEl.insertAdjacentHTML('beforeend', '<details' + (count === 0 ? ' open' : '') + '><summary>Show skipped items (' + r.skipped.length + ')</summary>' +
              '<ul class="source-rows">' + r.skipped.slice(0, 50).map(function (row) {
                return '<li>' + esc(row.reason) + '</li>';
              }).join('') + '</ul></details>');
          }
          if (commit) { form.reset(); afterImport(); }
          else if (count > 0) { receipt = r.preview; confirmBtn.hidden = false; }
        } catch (err) {
          if (!stale(seq) && brain === BRAIN) statusEl.innerHTML = errorBox(err);
        } finally {
          busy = false;
          fileInput.disabled = providerInput.disabled = previewBtn.disabled = false;
        }
      }
      fileInput.addEventListener('change', clear);
      providerInput.addEventListener('change', clear);
      form.addEventListener('submit', function (ev) { ev.preventDefault(); void run(false); });
      confirmBtn.addEventListener('click', function () { void run(true); });
    }

    function ensureFilesFormIn(drawerKey, format) {
      var drawer = view.querySelector('[data-src-panel="' + drawerKey + '"]');
      var existing = document.getElementById('source-files-form')?.closest('section');
      if (!existing) {
        drawer.innerHTML = sourceFilesPanel(name, readonly, format || 'bookmarks');
        var previewBtn = drawer.querySelector('#source-files-preview');
        if (previewBtn) previewBtn.classList.remove('primary');
        if (!readonly) repeatFiles = setupSourceFiles(seq, brain, afterImport);
      } else {
        if (!drawer.contains(existing)) drawer.prepend(existing);
        var kindSel = document.getElementById('source-kind');
        if (format && kindSel && kindSel.value !== format) {
          kindSel.value = format;
          kindSel.dispatchEvent(new Event('change'));
        }
      }
    }

    async function mountLiveDrawer(key) {
      var drawer = view.querySelector('[data-src-panel="' + key + '"]');
      if (key === 'notion') {
        ensureFilesFormIn('notion', 'notion');
        if (!mounted.notion) {
          mounted.notion = true;
          var notionHost = document.createElement('div');
          notionHost.id = 'source-notion';
          notionHost.innerHTML = '<p class="muted">Loading live Notion connector…</p>';
          drawer.appendChild(notionHost);
          try {
            await window.okbLoader.ensure('sources');
            if (!stale(seq) && brain === BRAIN && notionHost.isConnected && window.okbNotion) {
              repeatNotion = window.okbNotion.mount(notionHost, { readonly: readonly, headers: headers, onImport: afterImport });
            }
          } catch (_) {
            if (notionHost.isConnected) notionHost.innerHTML = '<p class="muted">Could not load Notion connector.</p>';
          }
        }
        return;
      }
      if (key === 'live' && !mounted.live) {
        mounted.live = true;
        drawer.innerHTML = '<div id="source-connections" class="grid"><p class="muted">Loading live sources…</p></div>';
        try {
          await window.okbLoader.ensure('sources');
          var conn = document.getElementById('source-connections');
          if (!stale(seq) && brain === BRAIN && conn && window.okbLiveSources) {
            conn.replaceChildren();
            repeatConnected = window.okbLiveSources.mount(conn, { readonly: readonly, headers: headers, onImport: afterImport });
          }
        } catch (_) {
          drawer.innerHTML = '<p class="muted">Could not load live sources.</p>';
        }
      }
    }

    function openSourceDrawer(key, format) {
      view.querySelectorAll('[data-src-panel]').forEach(function (panel) {
        var isTarget = panel.dataset.srcPanel === key;
        var willOpen = isTarget ? (format ? true : panel.hidden) : false;
        panel.hidden = !willOpen;
        var btn = view.querySelector('[data-open-src="' + panel.dataset.srcPanel + '"]');
        if (btn) btn.setAttribute('aria-expanded', String(willOpen));
      });
      var panel = view.querySelector('[data-src-panel="' + key + '"]');
      if (!panel || panel.hidden) return;
      if (key === 'conversations') mountConversationsDrawer(panel);
      else if (key === 'files') ensureFilesFormIn('files', format || 'bookmarks');
      else if (key === 'offline') ensureFilesFormIn('offline', format || 'email');
      else if (key === 'notion') void mountLiveDrawer('notion');
      else if (key === 'live') void mountLiveDrawer('live');
    }

    view.querySelectorAll('[data-open-src]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openSourceDrawer(btn.dataset.openSrc);
      });
    });

    document.getElementById('k-upload-files').addEventListener('click', function () {
      openSourceDrawer('files', 'markdown');
      var pick = document.getElementById('source-pick-files');
      if (pick) pick.click();
    });
    document.getElementById('k-upload-folder').addEventListener('click', function () {
      openSourceDrawer('files', 'markdown');
      var pick = document.getElementById('source-pick-folder');
      if (pick) pick.click();
    });

    function refreshHistory() {
      void showSourceHistory(seq, brain, readonly ? null : function (item) {
        if (item.kind === 'chatgpt' || item.kind === 'claude') {
          openSourceDrawer('conversations', item.kind);
          var prov = document.getElementById('source-provider');
          if (prov) prov.value = item.kind;
        } else if (item.kind === 'notion-live') {
          openSourceDrawer('notion', 'notion');
          if (repeatNotion) repeatNotion(item.source);
        } else if (item.kind === 'drive' || item.kind === 'slack' || item.kind === 'linear') {
          openSourceDrawer('live');
          if (repeatConnected) repeatConnected(item.kind, item.source);
        } else {
          var targetDrawer = item.kind === 'email' || item.kind === 'calendar' ? 'offline' : item.kind === 'notion' ? 'notion' : 'files';
          openSourceDrawer(targetDrawer, item.kind);
          if (repeatFiles) repeatFiles(item);
        }
      });
    }
    refreshHistory();

    if (fromSources) {
      if (arg === 'markdown') openSourceDrawer('files', 'markdown');
      var sec = document.getElementById('add-sources');
      if (sec) sec.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }

  Object.assign(window.okbKnowledge, {
    renderLibrary: renderLibrary,
    renderNote: renderNote,
    createAskWorkspace: createAskWorkspace,
    renderAsk: renderAsk,
    renderAdd: renderAdd,
  });
  window.okbKnowledgeViews = true;
})();
