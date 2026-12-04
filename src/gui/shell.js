/* Shared Phase 2 application shell: workspace switch, collapsible sidebar,
   mobile drawer, Settings sidebar mode, More popover, resizable right pane,
   keyboard shortcuts sheet (Cmd/Ctrl+/), and command palette combobox (Cmd/Ctrl+K). */
(function () {
  'use strict';

  var COLLAPSE_KEY = 'okb-shell-sidebar-collapsed';
  var PANE_WIDTH_KEY = 'okb-shell-pane-width';
  var MIN_PANE = 260;
  var MAX_PANE = 640;

  var SETTINGS_LIST = [
    ['overview', 'Overview'],
    ['brains', 'Brain folders'],
    ['ai', 'AI providers'],
    ['sync', 'Git sync'],
    ['search', 'Search and cache'],
    ['maintenance', 'Maintenance'],
    ['exports', 'Exports'],
    ['connections', 'Connections'],
    ['privacy', 'Privacy and usage'],
    ['advanced', 'Advanced operations'],
  ];

  var SHORTCUTS = [
    ['Send', 'Enter / Cmd+Enter'],
    ['New line', 'Shift+Enter'],
    ['Queue while working', 'Alt+Enter'],
    ['Stop', 'Esc'],
    ['New session', 'Cmd+N (Mac app) / palette'],
    ['Command palette', 'Cmd/Ctrl+K'],
    ['Toggle Changes', 'Cmd/Ctrl+Shift+D'],
    ['Toggle Commands', 'Ctrl+`'],
    ['Focus file filter', 'Cmd/Ctrl+P'],
    ['Search notes', '/'],
    ['Shortcuts', 'Cmd/Ctrl+/'],
    ['Close the right pane', 'Esc (when it has focus)'],
  ];

  var ROUTE_ENTRIES = [
    { id: 'route-home', label: 'Home', meta: 'Knowledge', href: '#home', keywords: 'start overview' },
    { id: 'route-ask', label: 'Ask', meta: 'Knowledge', href: '#ask', keywords: 'chat question ai' },
    { id: 'route-ask-plan', label: 'Ask with ChatGPT', meta: 'Knowledge', href: '#ask-plan', keywords: 'plan chatgpt' },
    { id: 'route-browse', label: 'Library', meta: 'Knowledge', href: '#browse', keywords: 'browse notes list' },
    { id: 'route-add', label: 'Add', meta: 'Knowledge', href: '#add', keywords: 'capture upload clip rss' },
    { id: 'route-sources', label: 'Sources', meta: 'Knowledge', href: '#sources', keywords: 'import chatgpt claude notion drive slack linear' },
    { id: 'route-review', label: 'Review', meta: 'Knowledge', href: '#review', keywords: 'queue spaced repetition' },
    { id: 'route-inbox', label: 'Inbox', meta: 'Knowledge', href: '#inbox', keywords: 'clips file reading' },
    { id: 'route-search', label: 'Search', meta: 'Knowledge', href: '#search', keywords: 'find query keyword semantic' },
    { id: 'route-graph', label: 'Graph', meta: 'Knowledge', href: '#graph', keywords: 'network links visual' },
    { id: 'route-map', label: 'Focused map', meta: 'Knowledge', href: '#map', keywords: 'relations links' },
    { id: 'route-claims', label: 'Claims', meta: 'Knowledge', href: '#claims', keywords: 'predictions bets' },
    { id: 'route-stats', label: 'Activity', meta: 'Knowledge', href: '#stats', keywords: 'stats health paths' },
    { id: 'route-accounts', label: 'Accounts', meta: 'Knowledge', href: '#accounts', keywords: 'chatgpt plan sign in' },
    { id: 'route-work', label: 'Work', meta: 'Work', href: '#coding', keywords: 'coding projects agent' },
    { id: 'route-quick', label: 'Quick sessions', meta: 'Work', href: '#coding/standalone', keywords: 'standalone sessions' },
    { id: 'route-setup', label: 'Setup', meta: 'Setup', href: '#setup', keywords: 'onboarding wizard configure' },
  ].concat(SETTINGS_LIST.map(function (entry) {
    return {
      id: 'route-settings-' + entry[0],
      label: 'Settings -> ' + entry[1],
      meta: 'Settings',
      href: '#settings/' + entry[0],
      keywords: 'settings preferences ' + entry[0] + ' ' + entry[1].toLowerCase(),
    };
  }));

  var lastWorkspace = 'knowledge';
  var currentRoute = 'home';
  var currentPaneId = null;
  var paneReturnFocus = null;
  var paletteReturnFocus = null;
  var moreReturnFocus = null;
  var drawerReturnFocus = null;
  var runStopHandler = null;
  var workHooks = null;
  var knowledgeHooks = null;
  var paneOnClose = null;
  var paneRouteBound = false;
  var paneRouteKey = '';
  var brainMenuReturnFocus = null;
  var offlineRetryHandler = null;
  var knowledgeMoreHtml = '';
  var SESSION_STATUS_LABELS = {
    working: 'Working',
    'needs-approval': 'Needs approval',
    'ready-for-review': 'Ready for review',
    interrupted: 'Interrupted',
    done: 'Done',
  };
  var paletteState = {
    open: false,
    options: [],
    activeIndex: 0,
    notes: [],
    sessions: [],
    offline: false,
    loadedAt: 0,
    brain: '',
  };

  function icon(name, cls) {
    return window.okbIcons ? window.okbIcons.svg(name, cls) : '';
  }

  function esc(text) {
    return window.okbRender ? window.okbRender.esc(text) : String(text == null ? '' : text);
  }

  function isNarrow() {
    return window.innerWidth < 800;
  }

  function isMedium() {
    return window.innerWidth >= 800 && window.innerWidth < 1200;
  }

  function currentReadonly() {
    return Boolean(typeof window.STATUS !== 'undefined' && window.STATUS && window.STATUS.readonly);
  }

  function getEl(id) {
    return document.getElementById(id);
  }

  function updateBackdrop() {
    var backdrop = getEl('shell-backdrop');
    if (!backdrop) return;
    var show = paletteState.open || document.body.classList.contains('drawer-open') ||
      (isMedium() && document.body.classList.contains('pane-open'));
    backdrop.hidden = !show;
  }

  /* ---- Sidebar collapse (desktop) & drawer (mobile < 800px) --------------- */
  function setSidebarCollapsed(collapsed) {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0'); } catch (_) {}
    var expandBtn = getEl('shell-expand-sidebar');
    if (expandBtn) expandBtn.setAttribute('aria-expanded', String(!collapsed));
    syncSettingsNavVisibility();
  }

  function setDrawerOpen(open) {
    var wasOpen = document.body.classList.contains('drawer-open');
    document.body.classList.toggle('drawer-open', open);
    var toggle = getEl('shell-drawer-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    updateBackdrop();
    if (open && !wasOpen) {
      drawerReturnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : toggle;
      var firstLink = document.querySelector('#nav a:not([hidden]), #nav button:not([hidden])');
      if (firstLink) firstLink.focus();
    } else if (!open && wasOpen && drawerReturnFocus && drawerReturnFocus.isConnected) {
      drawerReturnFocus.focus();
      drawerReturnFocus = null;
    }
  }

  function syncSettingsNavVisibility() {
    var sidebarNav = getEl('shell-settings-nav');
    if (!sidebarNav) return;
    var showInSidebar = currentRoute === 'settings' && !isNarrow() && !document.body.classList.contains('sidebar-collapsed');
    if (showInSidebar) sidebarNav.setAttribute('aria-label', 'Settings sections');
    else sidebarNav.setAttribute('aria-label', 'Settings navigation');
  }

  /* ---- Brain switcher menu ------------------------------------------------ */
  function closeBrainMenu(restoreFocus) {
    var menu = getEl('shell-brain-menu');
    var trigger = getEl('shell-brain-btn');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && brainMenuReturnFocus && brainMenuReturnFocus.isConnected) {
      brainMenuReturnFocus.focus();
    }
    brainMenuReturnFocus = null;
  }

  function syncBrainMenu() {
    var menu = getEl('shell-brain-menu');
    var select = getEl('brain');
    if (!menu || !select) return;
    menu.replaceChildren();
    var currentBrain = typeof window.BRAIN === 'string' ? window.BRAIN : '';
    var activeName = (window.STATUS && (window.STATUS.brain || (window.basename ? window.basename(window.STATUS.bundle) : ''))) || 'Personal brain';
    var options = Array.from(select.options || []);
    if (options.length <= 1) {
      var single = document.createElement('div');
      single.className = 'shell-palette-group-title';
      single.textContent = activeName + (window.STATUS && window.STATUS.readonly ? ' (read-only)' : '');
      menu.appendChild(single);
    } else {
      options.forEach(function (opt) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitemradio');
        var selected = opt.value === currentBrain;
        btn.setAttribute('aria-checked', String(selected));
        if (opt.disabled) btn.disabled = true;
        var label = opt.value ? opt.textContent : activeName;
        var span = document.createElement('span');
        span.textContent = label;
        btn.appendChild(span);
        if (selected) {
          var mark = document.createElement('span');
          mark.className = 'shell-popover-hint';
          mark.innerHTML = icon('check');
          btn.appendChild(mark);
        }
        btn.addEventListener('click', function () {
          closeBrainMenu(false);
          if (opt.value === currentBrain) return;
          select.value = opt.value;
          select.dispatchEvent(new Event('change'));
        });
        menu.appendChild(btn);
      });
    }
    var hr = document.createElement('hr');
    var manage = document.createElement('a');
    manage.setAttribute('role', 'menuitem');
    manage.href = '#settings/brains';
    manage.textContent = 'Manage brain folders';
    manage.addEventListener('click', function () { closeBrainMenu(false); });
    menu.append(hr, manage);
  }

  function openBrainMenu() {
    var menu = getEl('shell-brain-menu');
    var trigger = getEl('shell-brain-btn');
    if (!menu || !trigger) return;
    if (!menu.hidden) {
      closeBrainMenu(true);
      return;
    }
    closeMore(false);
    syncBrainMenu();
    brainMenuReturnFocus = trigger;
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    var rect = trigger.getBoundingClientRect();
    var menuW = Math.min(260, window.innerWidth - 16);
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
    menu.style.left = left + 'px';
    menu.style.top = Math.min(window.innerHeight - 120, rect.bottom + 4) + 'px';
    menu.style.bottom = 'auto';
    var first = menu.querySelector('button:not(:disabled), a');
    if (first) first.focus();
  }

  function setOffline(isOffline, onRetry) {
    var bar = getEl('shell-offline');
    if (!bar) return;
    offlineRetryHandler = typeof onRetry === 'function' ? onRetry : null;
    bar.hidden = !isOffline;
  }

  /* ---- More popover menu -------------------------------------------------- */
  function closeMore(restoreFocus) {
    var menu = getEl('more-menu');
    var trigger = getEl('shell-more-btn');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && moreReturnFocus && moreReturnFocus.isConnected) {
      moreReturnFocus.focus();
    }
    moreReturnFocus = null;
  }

  function openMore() {
    var menu = getEl('more-menu');
    var trigger = getEl('shell-more-btn');
    if (!menu || !trigger) return;
    if (!menu.hidden) {
      closeMore(true);
      return;
    }
    if (!knowledgeMoreHtml) knowledgeMoreHtml = menu.innerHTML;
    if (document.body.dataset.workspace === 'work' && workHooks && typeof workHooks.moreSections === 'function') {
      menu.innerHTML = '';
      var sections = workHooks.moreSections() || [];
      sections.forEach(function (sec) {
        var hdr = document.createElement('div');
        hdr.className = 'shell-palette-group-title';
        hdr.textContent = sec.title;
        menu.appendChild(hdr);
        (sec.items || []).forEach(function (item) {
          var b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('role', 'menuitem');
          b.disabled = Boolean(item.disabled);
          b.textContent = item.label;
          b.addEventListener('click', function () { closeMore(false); item.run(); });
          menu.appendChild(b);
        });
      });
      var hr = document.createElement('hr');
      var palBtn = document.createElement('button');
      palBtn.type = 'button';
      palBtn.setAttribute('role', 'menuitem');
      palBtn.dataset.shellAction = 'palette';
      palBtn.innerHTML = '<span>Command palette</span><span class="shell-popover-hint">Cmd/Ctrl+K</span>';
      var scBtn = document.createElement('button');
      scBtn.type = 'button';
      scBtn.setAttribute('role', 'menuitem');
      scBtn.dataset.shellAction = 'shortcuts';
      scBtn.innerHTML = '<span>Keyboard shortcuts</span><span class="shell-popover-hint">Cmd/Ctrl+/</span>';
      menu.append(hr, palBtn, scBtn);
    } else if (knowledgeMoreHtml) {
      menu.innerHTML = knowledgeMoreHtml;
    }
    moreReturnFocus = trigger;
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    var rect = trigger.getBoundingClientRect();
    var menuW = Math.min(240, window.innerWidth - 16);
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
    var bottomSpace = window.innerHeight - rect.top + 6;
    menu.style.left = left + 'px';
    menu.style.bottom = Math.max(8, bottomSpace) + 'px';
    menu.style.top = 'auto';
    var first = menu.querySelector('a, button');
    if (first) first.focus();
  }

  /* ---- Right pane & Keyboard shortcuts sheet ------------------------------ */
  function applyPaneWidth(width) {
    var clamped = Math.max(MIN_PANE, Math.min(MAX_PANE, Math.round(width)));
    document.documentElement.style.setProperty('--pane-width', clamped + 'px');
    try { localStorage.setItem(PANE_WIDTH_KEY, String(clamped)); } catch (_) {}
  }

  function closePane(restoreFocus) {
    var pane = getEl('right-pane');
    if (!pane || pane.hidden) return;
    var hadFocus = pane.contains(document.activeElement);
    pane.hidden = true;
    currentPaneId = null;
    var customHeader = document.getElementById('shell-pane-custom-head');
    if (customHeader) customHeader.remove();
    var titleEl = getEl('shell-pane-title');
    if (titleEl) titleEl.hidden = false;
    var onClose = paneOnClose;
    paneOnClose = null;
    paneRouteBound = false;
    paneRouteKey = '';
    document.body.classList.remove('pane-open');
    if (typeof onClose === 'function') onClose();
    var barBtn = getEl('shell-pane-toggle');
    if (barBtn) barBtn.setAttribute('aria-expanded', 'false');
    updateBackdrop();
    if ((restoreFocus || hadFocus) && paneReturnFocus && paneReturnFocus.isConnected) {
      paneReturnFocus.focus();
    }
    paneReturnFocus = null;
  }

  function openPane(spec) {
    var pane = getEl('right-pane');
    var titleEl = getEl('shell-pane-title');
    var bodyEl = getEl('shell-pane-body');
    if (!pane || !titleEl || !bodyEl) return;
    if (pane.hidden) {
      paneReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    currentPaneId = spec.id || 'pane';
    paneOnClose = typeof spec.onClose === 'function' ? spec.onClose : null;
    paneRouteBound = Boolean(spec.routeBound);
    paneRouteKey = currentRoute;
    var prevCustom = document.getElementById('shell-pane-custom-head');
    if (prevCustom) prevCustom.remove();
    if (spec.headerEl) {
      titleEl.hidden = true;
      spec.headerEl.id = 'shell-pane-custom-head';
      titleEl.parentNode.insertBefore(spec.headerEl, titleEl.nextSibling);
    } else {
      titleEl.hidden = false;
      titleEl.textContent = spec.title || 'Details';
    }
    bodyEl.replaceChildren();
    if (typeof spec.render === 'function') spec.render(bodyEl);
    pane.hidden = false;
    document.body.classList.add('pane-open');
    var barBtn = getEl('shell-pane-toggle');
    if (barBtn) barBtn.setAttribute('aria-expanded', 'true');
    updateBackdrop();
    if (spec.focus !== false) {
      var closeBtn = isNarrow() ? getEl('shell-pane-back') : getEl('shell-pane-close');
      if (closeBtn) closeBtn.focus();
    }
  }

  function renderShortcutsBody(container) {
    var list = document.createElement('dl');
    list.className = 'shortcuts-list';
    SHORTCUTS.forEach(function (pair) {
      var dt = document.createElement('dt');
      dt.textContent = pair[0];
      var dd = document.createElement('dd');
      dd.textContent = pair[1];
      list.append(dt, dd);
    });
    container.appendChild(list);
  }

  function toggleShortcuts() {
    if (currentPaneId === 'shortcuts' && !getEl('right-pane').hidden) {
      closePane(true);
      return;
    }
    openPane({
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      render: renderShortcutsBody,
    });
  }

  /* ---- Command palette popover combobox (Cmd/Ctrl+K) ---------------------- */
  function closePalette(restoreFocus) {
    var panel = getEl('shell-palette');
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    paletteState.open = false;
    var input = getEl('shell-palette-input');
    if (input) input.setAttribute('aria-expanded', 'false');
    updateBackdrop();
    if (restoreFocus && paletteReturnFocus && paletteReturnFocus.isConnected) {
      paletteReturnFocus.focus();
    }
    paletteReturnFocus = null;
  }

  function paletteActions() {
    var ro = currentReadonly();
    var actions = [];
    if (!ro) {
      actions.push({
        id: 'act-new-session',
        label: 'New session',
        meta: 'Work · Cmd+N',
        keywords: 'new coding session agent task',
        run: function () {
          if (document.body.dataset.workspace === 'work' && workHooks && workHooks.newSession) workHooks.newSession();
          else location.hash = '#coding?new=1';
        },
      });
      actions.push({
        id: 'act-new-note',
        label: 'New note',
        meta: 'Knowledge',
        keywords: 'new concept create write note',
        run: function () { location.hash = '#edit'; },
      });
      actions.push({
        id: 'act-new-project',
        label: 'New project',
        meta: 'Work',
        keywords: 'add project repository github folder',
        run: function () {
          if (document.body.dataset.workspace === 'work' && workHooks && workHooks.openNewProject) workHooks.openNewProject();
          else location.hash = '#coding?new-project=1';
        },
      });
    }
    actions.push({
      id: 'act-switch-workspace',
      label: document.body.dataset.workspace === 'work' ? 'Switch to Knowledge' : 'Switch to Work',
      meta: 'Workspace',
      keywords: 'switch workspace knowledge work coding notes',
      run: function () {
        location.hash = document.body.dataset.workspace === 'work' ? '#home' : '#coding';
      },
    });
    actions.push({
      id: 'act-shortcuts',
      label: 'Keyboard shortcuts',
      meta: 'Cmd/Ctrl+/',
      keywords: 'shortcuts keys help hotkeys',
      run: function () { toggleShortcuts(); },
    });
    actions.push({
      id: 'act-theme',
      label: window.Okb && window.Okb.theme.get() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
      meta: 'Appearance',
      keywords: 'theme dark light color',
      run: function () {
        if (window.Okb) window.Okb.theme.toggle().then(updateThemeButton);
      },
    });
    actions.push({
      id: 'act-setup',
      label: 'Run setup',
      meta: 'Setup',
      keywords: 'setup onboarding configure brain ai github',
      run: function () { location.hash = '#setup'; },
    });
    return actions;
  }

  function loadPaletteData() {
    var now = Date.now();
    var activeBrain = typeof window.BRAIN === 'string' ? window.BRAIN : '';
    if (paletteState.brain === activeBrain && now - paletteState.loadedAt < 10000) return;
    paletteState.brain = activeBrain;
    paletteState.loadedAt = now;
    paletteState.offline = false;
    var token = window.OKB_TOKEN;
    if (!token) return;
    var hdrs = typeof window.headers === 'function' ? window.headers() : { 'x-okb-token': token };

    var notesReq = fetch('/api/op/list_concepts', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, hdrs),
      body: JSON.stringify({ limit: 200, detail: true }),
    }).then(function (res) {
      if (!res.ok) throw new Error('notes');
      return res.json();
    }).then(function (data) {
      var list = Array.isArray(data && data.result) ? data.result : [];
      paletteState.notes = list.map(function (entry) {
        var note = typeof entry === 'string' ? { id: entry } : entry;
        if (!note || !note.id) return null;
        var updated = note.generated && note.generated.at ? String(note.generated.at).slice(0, 10) : '';
        return {
          id: 'note-' + encodeURIComponent(note.id),
          label: note.title || note.id,
          meta: [note.type || 'note', updated].filter(Boolean).join(' · '),
          keywords: [note.id, note.title || '', (note.tags || []).join(' ')].join(' ').toLowerCase(),
          href: '#concept/' + encodeURIComponent(note.id),
        };
      }).filter(Boolean);
    });

    var ownerHdrs = { 'x-okb-token': token };
    var sessionsReq = fetch('/api/coding/projects', {
      headers: ownerHdrs,
      cache: 'no-store',
    }).then(function (res) {
      if (!res.ok) return [];
      return res.json().then(function (data) { return Array.isArray(data && data.result) ? data.result : []; });
    }).then(function (projects) {
      var scoped = projects.filter(function (project) { return project && typeof project.workspace === 'string' && project.workspace; }).slice(0, 12);
      var agentCalls = scoped.map(function (project) {
        return fetch('/api/coding/agent/sessions?workspace=' + encodeURIComponent(project.workspace), {
          headers: ownerHdrs,
          cache: 'no-store',
        }).then(function (res) {
          if (!res.ok) return [];
          return res.json().then(function (data) {
            var rows = data && data.result && Array.isArray(data.result.sessions) ? data.result.sessions : [];
            return rows.filter(function (s) { return s && !s.archived; }).map(function (session) {
              var statusLabel = SESSION_STATUS_LABELS[session.status] || session.status || '';
              return {
                created: session.created || '',
                id: 'session-' + encodeURIComponent(project.id + ':' + (session.session || '')),
                label: session.title || session.session || 'Session',
                meta: [project.title || 'Work', statusLabel].filter(Boolean).join(' · '),
                keywords: [session.session, session.title, session.branch, session.request || '', project.title, project.id, statusLabel].join(' ').toLowerCase(),
                href: '#coding/' + encodeURIComponent(project.id) + (session.session ? '?agent=' + encodeURIComponent(session.session) : ''),
              };
            });
          });
        }).catch(function () { return []; });
      });

      var standaloneCall = fetch('/api/coding/standalone', {
        headers: ownerHdrs,
        cache: 'no-store',
      }).then(function (res) {
        if (!res.ok) return [];
        return res.json().then(function (data) {
          var rows = data && data.result && Array.isArray(data.result.sessions) ? data.result.sessions : [];
          return rows.slice(0, 10).map(function (session) {
            return {
              created: session.updated || session.created || '',
              id: 'standalone-' + encodeURIComponent(session.session || session.id || ''),
              label: session.title || session.session || 'Quick session',
              meta: 'Quick sessions',
              keywords: [session.session, session.title, session.workspace, 'quick standalone'].join(' ').toLowerCase(),
              href: '#coding/standalone',
            };
          });
        });
      }).catch(function () { return []; });

      return Promise.all(agentCalls.concat([standaloneCall])).then(function (groups) {
        var merged = [];
        groups.forEach(function (group) { merged = merged.concat(group); });
        merged.sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
        paletteState.sessions = merged.slice(0, 30);
      });
    }).catch(function () {
      return undefined;
    });

    Promise.allSettled([notesReq, sessionsReq]).then(function (results) {
      if (results[0].status === 'rejected') paletteState.offline = true;
      if (paletteState.open) renderPaletteOptions();
    });
  }

  function matchesQuery(item, query) {
    if (!query) return true;
    var hay = (item.label + ' ' + (item.meta || '') + ' ' + (item.keywords || '')).toLowerCase();
    return query.split(/\s+/).every(function (part) { return !part || hay.indexOf(part) !== -1; });
  }

  function renderPaletteOptions() {
    var listEl = getEl('shell-palette-list');
    var input = getEl('shell-palette-input');
    var foot = getEl('shell-palette-status');
    if (!listEl || !input) return;
    var query = input.value.trim().toLowerCase();

    var workMoreEntries = workHooks && typeof workHooks.paletteItems === 'function' ? workHooks.paletteItems() : [];
    var allGoTo = ROUTE_ENTRIES.concat(workMoreEntries);
    var groups = [
      { title: 'Actions', items: paletteActions().filter(function (item) { return matchesQuery(item, query); }) },
      { title: 'Go to', items: allGoTo.filter(function (item) { return matchesQuery(item, query); }).slice(0, query ? 20 : 8) },
      { title: 'Sessions', items: paletteState.sessions.filter(function (item) { return matchesQuery(item, query); }).slice(0, query ? 12 : 5) },
      { title: 'Notes', items: paletteState.notes.filter(function (item) { return matchesQuery(item, query); }).slice(0, query ? 15 : 6) },
    ].filter(function (group) { return group.items.length > 0; });

    paletteState.options = [];
    listEl.replaceChildren();

    if (!groups.length) {
      var empty = document.createElement('div');
      empty.className = 'shell-palette-empty';
      empty.textContent = 'No matches';
      listEl.appendChild(empty);
      input.removeAttribute('aria-activedescendant');
      if (foot) foot.textContent = paletteState.offline ? 'Local items only' : '0 matches';
      return;
    }

    groups.forEach(function (group) {
      var section = document.createElement('div');
      section.setAttribute('role', 'group');
      var title = document.createElement('div');
      title.className = 'shell-palette-group-title';
      title.textContent = group.title;
      section.appendChild(title);
      group.items.forEach(function (item) {
        var idx = paletteState.options.length;
        paletteState.options.push(item);
        var opt = document.createElement('div');
        opt.id = 'pal-opt-' + idx;
        opt.className = 'shell-palette-option';
        opt.setAttribute('role', 'option');
        opt.setAttribute('aria-selected', 'false');
        var main = document.createElement('span');
        main.className = 'shell-palette-option-main';
        main.textContent = item.label;
        var meta = document.createElement('span');
        meta.className = 'shell-palette-option-meta';
        meta.textContent = item.meta || '';
        opt.append(main, meta);
        opt.addEventListener('mouseenter', function () { setPaletteActive(idx); });
        opt.addEventListener('mousedown', function (event) {
          event.preventDefault();
          activatePaletteItem(idx);
        });
        section.appendChild(opt);
      });
      listEl.appendChild(section);
    });

    paletteState.activeIndex = Math.min(paletteState.activeIndex, paletteState.options.length - 1);
    if (paletteState.activeIndex < 0) paletteState.activeIndex = 0;
    setPaletteActive(paletteState.activeIndex);
    if (foot) foot.textContent = paletteState.offline ? 'Local items only' : paletteState.options.length + ' items';
  }

  function setPaletteActive(index) {
    var input = getEl('shell-palette-input');
    var listEl = getEl('shell-palette-list');
    if (!listEl || !paletteState.options.length) return;
    var count = paletteState.options.length;
    paletteState.activeIndex = ((index % count) + count) % count;
    listEl.querySelectorAll('.shell-palette-option').forEach(function (el, idx) {
      var active = idx === paletteState.activeIndex;
      el.setAttribute('aria-selected', String(active));
      if (active) {
        if (input) input.setAttribute('aria-activedescendant', el.id);
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function activatePaletteItem(index) {
    var item = paletteState.options[index];
    if (!item) return;
    closePalette(false);
    if (typeof item.run === 'function') item.run();
    else if (item.href) location.hash = item.href;
  }

  function openPalette(initialQuery) {
    var panel = getEl('shell-palette');
    var input = getEl('shell-palette-input');
    if (!panel || !input) return;
    closeMore(false);
    if (isNarrow() && document.body.classList.contains('drawer-open')) setDrawerOpen(false);
    paletteReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    paletteState.open = true;
    paletteState.activeIndex = 0;
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.value = typeof initialQuery === 'string' ? initialQuery : '';
    updateBackdrop();
    renderPaletteOptions();
    loadPaletteData();
    input.focus();
  }

  /* ---- Theme button (SVG icon, zero Unicode fallback glyphs) -------------- */
  function updateThemeButton() {
    var btn = getEl('theme');
    if (!btn || !window.Okb) return;
    var isDark = window.Okb.theme.get() === 'dark';
    btn.innerHTML = icon(isDark ? 'sun' : 'moon') + '<span>' + (isDark ? 'Light' : 'Dark') + '</span>';
    btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  }

  /* ---- Route synchronization ---------------------------------------------- */
  function syncRoute(name, arg, viewTitle) {
    currentRoute = name;
    var isSetup = name === 'setup';
    var isWork = name === 'coding';
    var isSettings = name === 'settings';
    if (!isSetup && !isSettings) lastWorkspace = isWork ? 'work' : 'knowledge';

    document.body.dataset.route = name;
    document.body.dataset.workspace = isWork ? 'work' : 'knowledge';
    document.body.classList.toggle('setup-active', isSetup);

    closeMore(false);
    closeBrainMenu(false);
    if (paneRouteBound && paneRouteKey && paneRouteKey !== name) {
      closePane(false);
    }
    if (isNarrow() && document.body.classList.contains('drawer-open')) setDrawerOpen(false);

    document.querySelectorAll('.workspace-switch [data-workspace]').forEach(function (link) {
      var active = !isSettings && ((isWork && link.dataset.workspace === 'work') || (!isWork && link.dataset.workspace === 'knowledge'));
      if (active) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });

    var knowledgeNav = getEl('shell-knowledge-nav');
    var knowledgeRecent = getEl('shell-knowledge-recent');
    var workNav = getEl('shell-work-nav');
    var settingsNav = getEl('shell-settings-nav');
    var brainRow = getEl('shell-brain-row');
    var switchRow = getEl('shell-switch-row');
    var showKnowledge = !isWork && !isSettings && !isSetup;
    if (knowledgeNav) knowledgeNav.hidden = !showKnowledge;
    if (knowledgeRecent) knowledgeRecent.hidden = !showKnowledge || knowledgeRecent.dataset.empty === 'true';
    if (workNav) workNav.hidden = !isWork;
    if (settingsNav) settingsNav.hidden = !isSettings;
    if (brainRow) brainRow.hidden = isWork || isSettings;
    if (switchRow) switchRow.hidden = isSettings;

    var backLink = getEl('shell-settings-back');
    if (backLink) {
      var backWork = lastWorkspace === 'work';
      backLink.href = backWork ? '#coding' : '#home';
      backLink.innerHTML = icon('arrow-left') + '<span>Back to ' + (backWork ? 'Work' : 'Knowledge') + '</span>';
    }

    var activeSection = isSettings ? (arg === 'usability' ? 'privacy' : arg || 'overview') : '';
    if (settingsNav) {
      settingsNav.querySelectorAll('a[data-section]').forEach(function (link) {
        var active = link.dataset.section === activeSection;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
    }
    syncSettingsNavVisibility();

    document.querySelectorAll('#shell-knowledge-nav a, #shell-work-nav a, #more-menu a, #shell-settings-link').forEach(function (a) {
      var target = a.getAttribute('data-nav') || (a.getAttribute('href') || '').slice(1);
      var active = target === name ||
        (name === 'editor' && target === 'edit') ||
        (name === 'ask-plan' && target === 'ask') ||
        (name === 'sources' && target === 'add') ||
        ((name === 'graph' || name === 'map') && target === 'browse') ||
        (name === 'inbox-file' && target === 'inbox');
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });

    var barTitle = getEl('shell-bar-title');
    if (barTitle) barTitle.textContent = viewTitle || 'okbrain';

    var viewEl = getEl('view');
    if (viewEl && !isSetup) {
      viewEl.classList.remove('route-entering');
      void viewEl.offsetWidth;
      viewEl.classList.add('route-entering');
    }
  }

  /* ---- Pane resizer (mouse + keyboard) ------------------------------------ */
  function initResizer() {
    var handle = getEl('shell-pane-resizer');
    if (!handle) return;
    try {
      var savedWidth = Number(localStorage.getItem(PANE_WIDTH_KEY));
      if (Number.isFinite(savedWidth) && savedWidth >= MIN_PANE && savedWidth <= MAX_PANE) {
        document.documentElement.style.setProperty('--pane-width', savedWidth + 'px');
      }
    } catch (_) {}

    handle.addEventListener('pointerdown', function (event) {
      if (isNarrow() || isMedium()) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      function onMove(ev) {
        applyPaneWidth(window.innerWidth - ev.clientX);
      }
      function onUp(ev) {
        handle.releasePointerCapture(ev.pointerId);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
      }
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });

    handle.addEventListener('keydown', function (event) {
      var current = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--pane-width'), 10) || 360;
      if (event.key === 'ArrowLeft') { event.preventDefault(); applyPaneWidth(current + 24); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); applyPaneWidth(current - 24); }
    });
  }

  /* ---- Populate static icons and Settings list ---------------------------- */
  function hydrateIcons() {
    document.querySelectorAll('[data-okb-icon]').forEach(function (node) {
      var name = node.getAttribute('data-okb-icon');
      if (name) node.innerHTML = icon(name);
    });
    var settingsListHost = getEl('shell-settings-links');
    if (settingsListHost && !settingsListHost.children.length) {
      settingsListHost.innerHTML = SETTINGS_LIST.map(function (entry) {
        return '<a href="#settings/' + entry[0] + '" data-section="' + entry[0] + '">' + esc(entry[1]) + '</a>';
      }).join('');
    }
    updateThemeButton();
  }

  /* ---- Init & Global keyboard shortcuts ----------------------------------- */
  function init() {
    hydrateIcons();
    initResizer();

    try {
      if (localStorage.getItem(COLLAPSE_KEY) === '1') setSidebarCollapsed(true);
    } catch (_) {}

    var collapseBtn = getEl('shell-collapse-sidebar');
    if (collapseBtn) collapseBtn.addEventListener('click', function () {
      if (isNarrow()) setDrawerOpen(false);
      else {
        setSidebarCollapsed(true);
        var exp = getEl('shell-expand-sidebar');
        if (exp) exp.focus();
      }
    });

    var expandBtn = getEl('shell-expand-sidebar');
    if (expandBtn) expandBtn.addEventListener('click', function () {
      setSidebarCollapsed(false);
      var col = getEl('shell-collapse-sidebar');
      if (col) col.focus();
    });

    var navEl = getEl('nav');
    if (navEl) navEl.addEventListener('click', function (event) {
      if (isNarrow() && document.body.classList.contains('drawer-open') && event.target.closest('a[href]')) {
        setDrawerOpen(false);
      }
    });

        var drawerToggle = getEl('shell-drawer-toggle');
    if (drawerToggle) drawerToggle.addEventListener('click', function () {
      setDrawerOpen(!document.body.classList.contains('drawer-open'));
    });

    var brainBtn = getEl('shell-brain-btn');
    if (brainBtn) brainBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      openBrainMenu();
    });

    var offlineRetry = getEl('shell-offline-retry');
    if (offlineRetry) offlineRetry.addEventListener('click', function () {
      if (typeof offlineRetryHandler === 'function') offlineRetryHandler();
      else if (typeof window.refreshStatus === 'function') window.refreshStatus().then(function () { if (typeof window.route === 'function') window.route(); });
    });
    window.addEventListener('online', function () {
      var bar = getEl('shell-offline');
      if (bar && !bar.hidden && typeof window.refreshStatus === 'function') {
        window.refreshStatus(true);
      }
    });

    var moreBtn = getEl('shell-more-btn');
    if (moreBtn) moreBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      closeBrainMenu(false);
      openMore();
    });

    var moreMenu = getEl('more-menu');
    if (moreMenu) {
      moreMenu.addEventListener('click', function (event) {
        var btn = event.target.closest('button[data-shell-action]');
        if (btn) {
          var act = btn.dataset.shellAction;
          closeMore(false);
          if (act === 'palette') openPalette();
          else if (act === 'shortcuts') toggleShortcuts();
        } else if (event.target.closest('a')) {
          closeMore(false);
        }
      });
    }

    var paletteBtn = getEl('shell-palette-btn');
    if (paletteBtn) paletteBtn.addEventListener('click', function () { openPalette(); });

    var paneToggle = getEl('shell-pane-toggle');
    if (paneToggle) paneToggle.addEventListener('click', function () {
      if (document.body.dataset.workspace === 'work' && workHooks && workHooks.togglePane) workHooks.togglePane('changes');
      else if (document.body.dataset.workspace === 'knowledge' && knowledgeHooks && typeof knowledgeHooks.togglePane === 'function' && knowledgeHooks.togglePane()) return;
      else toggleShortcuts();
    });

    var paneClose = getEl('shell-pane-close');
    if (paneClose) paneClose.addEventListener('click', function () { closePane(true); });

    var paneBack = getEl('shell-pane-back');
    if (paneBack) paneBack.addEventListener('click', function () { closePane(true); });

    var backdrop = getEl('shell-backdrop');
    if (backdrop) backdrop.addEventListener('click', function () {
      if (paletteState.open) closePalette(true);
      else if (document.body.classList.contains('drawer-open')) setDrawerOpen(false);
      else if (isMedium() && document.body.classList.contains('pane-open')) closePane(true);
    });

    var paletteInput = getEl('shell-palette-input');
    if (paletteInput) {
      paletteInput.addEventListener('input', function () {
        paletteState.activeIndex = 0;
        renderPaletteOptions();
      });
      paletteInput.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown') { event.preventDefault(); setPaletteActive(paletteState.activeIndex + 1); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setPaletteActive(paletteState.activeIndex - 1); }
        else if (event.key === 'Home') { event.preventDefault(); setPaletteActive(0); }
        else if (event.key === 'End') { event.preventDefault(); setPaletteActive(paletteState.options.length - 1); }
        else if (event.key === 'Enter') { event.preventDefault(); activatePaletteItem(paletteState.activeIndex); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePalette(true); }
      });
    }

    document.addEventListener('click', function (event) {
      var menu = getEl('more-menu');
      var trigger = getEl('shell-more-btn');
      if (menu && !menu.hidden && !menu.contains(event.target) && event.target !== trigger && !trigger.contains(event.target)) {
        closeMore(false);
      }
      var brainMenu = getEl('shell-brain-menu');
      var brainTrigger = getEl('shell-brain-btn');
      if (brainMenu && !brainMenu.hidden && !brainMenu.contains(event.target) && event.target !== brainTrigger && !brainTrigger.contains(event.target)) {
        closeBrainMenu(false);
      }
    });

    window.addEventListener('resize', function () {
      if (!isNarrow() && document.body.classList.contains('drawer-open')) {
        document.body.classList.remove('drawer-open');
        var toggle = getEl('shell-drawer-toggle');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
      }
      syncSettingsNavVisibility();
      updateBackdrop();
    });

    document.addEventListener('keydown', function (event) {
      var mod = event.metaKey || event.ctrlKey;
      var key = event.key;
      var active = document.activeElement;
      var tag = (active && active.tagName) || '';
      var inField = /INPUT|TEXTAREA|SELECT/.test(tag) || Boolean(active && active.isContentEditable);

      if (mod && !event.altKey && !event.shiftKey && key.toLowerCase() === 'k') {
        event.preventDefault();
        if (paletteState.open) closePalette(true);
        else openPalette();
        return;
      }

      if (mod && !event.altKey && !event.shiftKey && key === '/') {
        event.preventDefault();
        if (paletteState.open) closePalette(false);
        toggleShortcuts();
        return;
      }

      if (key === 'Escape') {
        if (paletteState.open) { event.preventDefault(); closePalette(true); return; }
        var brainMenu = getEl('shell-brain-menu');
        if (brainMenu && !brainMenu.hidden) { event.preventDefault(); closeBrainMenu(true); return; }
        var menu = getEl('more-menu');
        if (menu && !menu.hidden) { event.preventDefault(); closeMore(true); return; }
        if (document.body.classList.contains('drawer-open')) { event.preventDefault(); setDrawerOpen(false); return; }
        if (document.querySelector('dialog[open]')) return;
        if (typeof runStopHandler === 'function' && runStopHandler()) { event.preventDefault(); return; }
        var pane = getEl('right-pane');
        if (pane && !pane.hidden && (pane.contains(active) || isNarrow() || isMedium())) {
          event.preventDefault();
          closePane(true);
          return;
        }
        return;
      }

      if (mod && event.shiftKey && !event.altKey && key.toLowerCase() === 'd' && document.body.dataset.workspace === 'work' && workHooks && workHooks.togglePane) {
        event.preventDefault();
        workHooks.togglePane('changes');
        return;
      }

      if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === '`' && document.body.dataset.workspace === 'work' && workHooks && workHooks.togglePane) {
        event.preventDefault();
        workHooks.togglePane('commands');
        return;
      }

      if (mod && !event.altKey && !event.shiftKey && key.toLowerCase() === 'p' && document.body.dataset.workspace === 'work' && !document.querySelector('dialog[open]') && workHooks && workHooks.openFileFilter) {
        event.preventDefault();
        workHooks.openFileFilter();
        return;
      }

      if (key === '/' && !mod && !event.altKey && !inField && !paletteState.open && !document.querySelector('dialog[open]')) {
        if (document.body.dataset.workspace === 'work') {
          var wf = getEl('work-session-filter');
          if (wf) {
            event.preventDefault();
            if (isNarrow() && !document.body.classList.contains('drawer-open')) setDrawerOpen(true);
            else if (document.body.classList.contains('sidebar-collapsed')) setSidebarCollapsed(false);
            wf.focus();
            wf.select();
          }
          return;
        }
        if (!document.body.classList.contains('setup-active')) {
          event.preventDefault();
          if (knowledgeHooks && typeof knowledgeHooks.focusSearch === 'function') {
            knowledgeHooks.focusSearch();
          } else {
            var sq = getEl('b-q') || getEl('sq');
            if (sq) { sq.focus(); sq.select(); }
            else location.hash = '#browse';
          }
        }
      }
    });
  }

  window.okbShell = {
    init: init,
    syncRoute: syncRoute,
    updateThemeButton: updateThemeButton,
    setRunStopHandler: function (fn) { runStopHandler = fn; },
    setWorkHooks: function (hooks) { workHooks = hooks; },
    setKnowledgeHooks: function (hooks) { knowledgeHooks = hooks; },
    syncBrainMenu: syncBrainMenu,
    setOffline: setOffline,
    pane: {
      open: openPane,
      close: function () { closePane(true); },
      isOpen: function (id) {
        var pane = getEl('right-pane');
        if (!pane || pane.hidden) return false;
        return id ? currentPaneId === id : true;
      },
      toggleShortcuts: toggleShortcuts,
    },
    palette: {
      open: openPalette,
      close: function () { closePalette(true); },
      isOpen: function () { return paletteState.open; },
    },
    more: {
      open: openMore,
      close: function () { closeMore(true); },
      isOpen: function () { var m = getEl('more-menu'); return Boolean(m && !m.hidden); },
    },
    drawer: {
      open: function () { setDrawerOpen(true); },
      close: function () { setDrawerOpen(false); },
      isOpen: function () { return document.body.classList.contains('drawer-open'); },
    },
    sidebar: {
      collapse: function () { setSidebarCollapsed(true); },
      expand: function () { setSidebarCollapsed(false); },
      isCollapsed: function () { return document.body.classList.contains('sidebar-collapsed'); },
    },
  };
})();
