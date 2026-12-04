/* The shared shell around #view: the Knowledge | Work switch and the sidebar
   (a drawer below 800 px), the right pane (docked at 1200 px and wider, an
   overlay below that, a full-screen sheet below 800 px), the command palette
   (Ctrl+K, or ⌘K on a Mac), the keyboard shortcuts sheet, and the loader that
   injects a view's scripts the first time its route opens. app.js owns routing
   and rendering, and tells the shell which route is showing. */
(function () {
  'use strict';

  var root = document.documentElement;
  var body = document.body;
  var nav = document.getElementById('nav');
  var main = document.querySelector('.shell-main');
  var view = document.getElementById('view');
  var icon = window.okbIcon;
  var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  var mod = mac ? '⌘' : 'Ctrl';
  var narrow = window.matchMedia('(max-width: 799.98px)');

  function stored(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function store(key, value) {
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (e) { /* not persisted */ }
  }
  function visible(el) { return !!el && el.getClientRects().length > 0; }
  function text(value) { return String(value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  }); }
  /** The Mac app answers `window.webkit.messageHandlers.okbrain`; a browser has no such bridge. */
  var desktop = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.okbrain);

  // ---- on-demand loading ----------------------------------------------------
  // Each module's files load once, in order, the first time a route needs them.
  var MODULES = {
    work: ['/gui/github.js', '/gui/coding.js', '/gui/coding-standalone.js', '/gui/coding-evaluation.js'],
    graph: ['/gui/cytoscape.js', '/gui/graph-view.js'],
    sources: ['/gui/notion.js', '/gui/live-sources.js'],
    accounts: ['/gui/accounts.js'],
    settings: ['/gui/mcp-settings.js', '/gui/advanced-settings.js'],
    map: ['/gui/focused-map.js'],
    computation: ['/gui/computation.js'],
    setup: ['/gui/setup.css', '/gui/setup.js'],
  };
  var files = Object.create(null);
  var loaded = Object.create(null);
  function file(path) {
    if (!files[path]) files[path] = new Promise(function (resolve, reject) {
      var css = /\.css$/.test(path);
      var el = document.createElement(css ? 'link' : 'script');
      if (css) { el.rel = 'stylesheet'; el.href = path; } else { el.src = path; el.async = false; }
      el.onload = function () { resolve(); };
      el.onerror = function () {
        el.remove();
        delete files[path]; // Try again fetches it afresh.
        reject(new Error('okbrain could not load part of this view. Check that okbrain is still running, then try again.'));
      };
      document.head.appendChild(el);
    });
    return files[path];
  }
  /** Load a module's files once. Resolves after its scripts have run. */
  function load(name) {
    if (loaded[name]) return Promise.resolve();
    if (!Object.hasOwn(MODULES, name)) return Promise.reject(new Error('There is no view module named ' + name + '.'));
    return Promise.all(MODULES[name].map(file)).then(function () { loaded[name] = true; });
  }
  load.loaded = function (name) { return loaded[name] === true; };
  load.modules = MODULES;

  // ---- sidebar: switch, collapse, drawer, More -------------------------------
  var toggle = document.getElementById('sidebar-toggle');
  var reopen = document.getElementById('sidebar-open');
  var drawerButton = document.getElementById('drawer-open');
  var more = document.getElementById('more');
  var moreLinks = document.getElementById('more-links');
  var scrim = null;

  function collapsed() { return root.dataset.sidebar === 'collapsed'; }
  function setCollapsed(on, focus) {
    if (on) root.dataset.sidebar = 'collapsed';
    else delete root.dataset.sidebar;
    store('okb-sidebar', on ? 'collapsed' : null);
    if (focus) (on ? reopen : toggle).focus();
  }
  function paintToggle() {
    var label = narrow.matches ? 'Close navigation' : 'Hide sidebar';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.innerHTML = icon(narrow.matches ? 'close' : 'sidebar');
  }

  function drawerOpen() { return body.classList.contains('drawer-open'); }
  function openDrawer() {
    if (!narrow.matches || drawerOpen()) return;
    closePalette(false);
    body.classList.add('drawer-open');
    scrim = document.createElement('div');
    scrim.className = 'drawer-scrim';
    scrim.addEventListener('click', function () { closeDrawer(true); });
    nav.after(scrim);
    drawerButton.setAttribute('aria-expanded', 'true');
    syncInert();
    (nav.querySelector('.workspace-switch [aria-current]') || nav.querySelector('a[href], button')).focus();
  }
  /** `restore` returns focus to ≡; a route change moves it to the view instead. */
  function closeDrawer(restore) {
    if (!drawerOpen()) return;
    body.classList.remove('drawer-open');
    if (scrim) scrim.remove();
    scrim = null;
    drawerButton.setAttribute('aria-expanded', 'false');
    syncInert();
    if (restore) drawerButton.focus();
  }

  function setMore(open) {
    more.setAttribute('aria-expanded', String(open));
    moreLinks.hidden = !open;
  }
  more.addEventListener('click', function () {
    var open = moreLinks.hidden;
    setMore(open);
    if (open) (moreLinks.querySelector('[aria-current]') || Array.from(moreLinks.querySelectorAll('a')).find(visible) || more).focus();
  });
  moreLinks.addEventListener('click', function (event) { if (event.target.closest('a')) setMore(false); });
  moreLinks.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    var links = Array.from(moreLinks.querySelectorAll('a')).filter(visible);
    var at = links.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    links[(at + (event.key === 'ArrowDown' ? 1 : links.length - 1)) % links.length].focus();
  });
  document.addEventListener('pointerdown', function (event) {
    if (!moreLinks.hidden && !moreLinks.contains(event.target) && !more.contains(event.target)) setMore(false);
  });
  more.parentElement.addEventListener('focusout', function (event) {
    if (!moreLinks.hidden && event.relatedTarget && !more.parentElement.contains(event.relatedTarget)) setMore(false);
  });

  toggle.addEventListener('click', function () {
    if (narrow.matches) closeDrawer(true);
    else setCollapsed(true, true);
  });
  reopen.addEventListener('click', function () { setCollapsed(false, true); });
  drawerButton.addEventListener('click', openDrawer);
  // A link to the page already showing changes no route, so it closes the drawer itself.
  nav.addEventListener('click', function (event) {
    var link = event.target.closest('a[href^="#"]');
    if (!link || !drawerOpen() || link.getAttribute('href') !== location.hash) return;
    closeDrawer(false);
    view.focus({ preventScroll: true });
  });
  narrow.addEventListener('change', function () {
    // The sidebar changes between docked and drawer without sliding.
    nav.style.transition = 'none';
    closeDrawer(false);
    paintToggle();
    syncInert();
    requestAnimationFrame(function () { requestAnimationFrame(function () { nav.style.transition = ''; }); });
  });
  paintToggle();

  // ---- route state -------------------------------------------------------------
  var switchLinks = nav.querySelectorAll('.workspace-switch [data-workspace]');
  var homes = { knowledge: '#home', work: '#coding' };
  var last = { knowledge: '#home', work: '#coding' };
  var workspace = 'knowledge';

  /**
   * Show `name` (with its argument) as the current route: the workspace the
   * sidebar lists, the current link, and the switch. Settings and setup keep
   * the workspace the person came from.
   */
  function setRoute(name, arg) {
    closeDrawer(false);
    setMore(false);
    closePaneFor('route');
    body.dataset.route = name;
    if (name === 'coding') workspace = 'work';
    else if (name !== 'settings' && name !== 'setup') workspace = 'knowledge';
    body.dataset.workspace = workspace;
    if (name !== 'settings' && name !== 'setup') last[workspace] = location.hash || homes[workspace];
    var inWorkspace = name !== 'settings' && name !== 'setup';
    switchLinks.forEach(function (link) {
      var space = link.getAttribute('data-workspace');
      link.setAttribute('href', space === workspace ? homes[space] : last[space]);
      if (inWorkspace && space === workspace) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
    var target = name === 'editor' ? 'edit' : name === 'ask-plan' ? 'ask' : name === 'inbox-file' ? 'inbox'
      : name === 'coding' && arg === 'standalone' ? 'coding/standalone' : name;
    var inMore = false;
    nav.querySelectorAll('.links a, .more-links a, .sidebar-actions > a, .sidebar-new').forEach(function (link) {
      var active = (link.getAttribute('data-nav') || link.getAttribute('href').slice(1)) === target;
      link.classList.toggle('active', active);
      if (active) {
        link.setAttribute('aria-current', 'page');
        if (moreLinks.contains(link)) inMore = true;
      } else link.removeAttribute('aria-current');
    });
    if (inMore) more.setAttribute('data-current', '');
    else more.removeAttribute('data-current');
  }

  // A recording usability session shows on every view: the sidebar footer
  // links to its controls, and the top bar repeats the link while the sidebar is hidden.
  var navStatus = document.getElementById('nav-status');
  var recording = document.getElementById('topbar-recording');
  function paintRecording() { recording.hidden = !navStatus.querySelector('a.recording'); }
  new MutationObserver(paintRecording).observe(navStatus, { childList: true, subtree: true });
  paintRecording();

  // The top bar repeats the window title, without the app name.
  var topbarTitle = document.getElementById('topbar-title');
  function paintTitle() { topbarTitle.textContent = document.title.replace(/\s*·\s*okbrain$/, '') || 'okbrain'; }
  new MutationObserver(paintTitle).observe(document.querySelector('title'), { childList: true, characterData: true, subtree: true });
  paintTitle();

  // ---- right pane ----------------------------------------------------------------
  var pane = document.getElementById('pane');
  var paneTitle = document.getElementById('pane-title');
  var paneBody = document.getElementById('pane-body');
  var handle = pane.querySelector('.pane-resize');
  var paneState = null;
  var MIN_PANE = 280;
  var MAX_PANE = 640;

  function syncInert() {
    var sheet = !!paneState && narrow.matches;
    main.inert = drawerOpen() || sheet;
    pane.inert = drawerOpen();
    nav.inert = sheet && !drawerOpen();
  }
  /**
   * Open the right pane. `render(body)` fills it and may return a cleanup
   * function. A pane closes on the next route change unless `persistent`.
   */
  function openPane(options) {
    var opener = paneState ? paneState.opener : document.activeElement;
    if (paneState) closePane(false);
    paneTitle.textContent = options.title;
    paneBody.replaceChildren();
    pane.hidden = false;
    body.classList.add('pane-open');
    var cleanup = options.render ? options.render(paneBody) : null;
    paneState = { key: options.key, opener: opener, persistent: options.persistent === true,
      cleanup: typeof cleanup === 'function' ? cleanup : null };
    syncInert();
    paneTitle.focus();
  }
  function closePane(restore) {
    if (!paneState) return;
    var state = paneState;
    paneState = null;
    pane.hidden = true;
    body.classList.remove('pane-open');
    paneBody.replaceChildren();
    if (state.cleanup) state.cleanup();
    syncInert();
    if (restore !== false) {
      if (state.opener && state.opener.isConnected && visible(state.opener)) state.opener.focus();
      else view.focus({ preventScroll: true });
    }
  }
  function closePaneFor(reason) {
    if (paneState && reason === 'route' && !paneState.persistent) closePane(false);
  }
  function togglePane(options) {
    if (paneState && paneState.key === options.key) closePane();
    else openPane(options);
  }
  pane.querySelector('.pane-close').addEventListener('click', function () { closePane(); });
  pane.querySelector('.pane-back').addEventListener('click', function () { closePane(); });

  function setPaneWidth(px, save) {
    var width = Math.round(Math.min(MAX_PANE, Math.max(MIN_PANE, px)));
    body.style.setProperty('--pane-width', width + 'px');
    handle.setAttribute('aria-valuenow', String(width));
    if (save) store('okb-pane-width', String(width));
  }
  setPaneWidth(Number(stored('okb-pane-width')) || 360, false);
  handle.addEventListener('pointerdown', function (event) {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    function move(e) { setPaneWidth(window.innerWidth - e.clientX, false); }
    function end(e) {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setPaneWidth(e.type === 'pointerup' ? window.innerWidth - e.clientX : Number(handle.getAttribute('aria-valuenow')), true);
    }
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });
  handle.addEventListener('keydown', function (event) {
    var width = Number(handle.getAttribute('aria-valuenow'));
    var step = event.shiftKey ? 64 : 16;
    if (event.key === 'ArrowLeft') width += step;
    else if (event.key === 'ArrowRight') width -= step;
    else if (event.key === 'Home') width = MIN_PANE;
    else if (event.key === 'End') width = MAX_PANE;
    else return;
    event.preventDefault();
    setPaneWidth(width, true);
  });

  // ---- keyboard shortcuts sheet --------------------------------------------------
  function shortcutRows() {
    var rows = [
      ['Search and commands', [mod, 'K']],
      ['Keyboard shortcuts', [mod, '/']],
      ['Search notes', ['/']],
      ['Send a question in Ask', [mod, 'Enter']],
      ['Send a task in Work', [mod, 'Enter']],
      ['Find a file in a Work project', [mod, 'P']],
      ['Close the menu, drawer, or panel', ['Esc']],
    ];
    if (desktop) rows.push(
      ['Knowledge', ['⌘', '1']], ['Work', ['⌘', '2']], ['New session', ['⌘', 'N']],
      ['Open a brain folder', ['⌘', 'O']], ['Open in the browser', ['⌘', 'B']]);
    return rows;
  }
  function showShortcuts() {
    togglePane({ key: 'shortcuts', title: 'Keyboard shortcuts', persistent: true, render: function (el) {
      el.innerHTML = '<dl class="shortcuts">' + shortcutRows().map(function (row) {
        return '<dt>' + text(row[0]) + '</dt><dd>' + row[1].map(function (key) { return '<kbd>' + text(key) + '</kbd>'; }).join(' ') + '</dd>';
      }).join('') + '</dl>';
    } });
  }

  // ---- command palette --------------------------------------------------------------
  // A popover holding a combobox and its listbox, not a dialog: the page stays
  // usable, and Esc, a click outside, or moving focus away closes it. Items
  // come from the sidebar's links, the shell's own actions, and app.js.
  var providers = [];
  var palette = null;

  function shellItems() {
    var items = [
      { group: 'Actions', label: 'Keyboard shortcuts', icon: 'keyboard', hint: mod + ' /', run: showShortcuts },
      { group: 'Actions', label: root.getAttribute('data-theme') === 'light' ? 'Use dark theme' : 'Use light theme',
        icon: root.getAttribute('data-theme') === 'light' ? 'moon' : 'sun', keywords: 'theme appearance', run: function () { window.okbShell.toggleTheme(); } },
      { group: 'Actions', label: workspace === 'work' ? 'Switch to Knowledge' : 'Switch to Work', icon: workspace === 'work' ? 'knowledge' : 'work',
        keywords: 'workspace', href: workspace === 'work' ? last.knowledge : last.work },
    ];
    if (!narrow.matches) items.push({ group: 'Actions', label: collapsed() ? 'Show sidebar' : 'Hide sidebar', icon: 'sidebar',
      run: function () { setCollapsed(!collapsed(), false); } });
    var seen = Object.create(null);
    nav.querySelectorAll('.links a, .more-links a, .sidebar-actions > a, .sidebar-new').forEach(function (link) {
      var href = link.getAttribute('href');
      var label = link.textContent.trim();
      if (!href || seen[href] || !label) return;
      seen[href] = true;
      var only = link.closest('[data-only]');
      var space = only ? only.getAttribute('data-only') : '';
      items.push({ group: 'Go to', label: label, href: href, icon: link.getAttribute('data-icon') || 'arrow',
        hint: space && space !== workspace ? (space === 'work' ? 'Work' : 'Knowledge') : '' });
    });
    return items;
  }

  function score(item, query) {
    if (!query) return 1;
    var label = item.label.toLowerCase();
    var at = label.indexOf(query);
    if (at === 0) return 4;
    if (at > 0 && /[\s:–-]/.test(label.charAt(at - 1))) return 3;
    if (at > 0) return 2;
    return (item.keywords || '').toLowerCase().indexOf(query) >= 0 ? 1 : 0;
  }

  var paletteButton = document.getElementById('palette-open');
  function buildPalette() {
    var el = document.createElement('div');
    el.className = 'palette';
    el.id = 'palette';
    el.hidden = true;
    el.innerHTML =
      '<input type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="palette-list" ' +
      'aria-label="Search notes, pages, and commands" placeholder="Search notes, pages, and commands" autocomplete="off" spellcheck="false">' +
      // tabindex: the field moves through the results (aria-activedescendant), so the
      // scrolling list must not take focus itself.
      '<div id="palette-list" class="palette-list" role="listbox" aria-label="Results" tabindex="-1"></div>' +
      '<p class="palette-status visually-hidden" role="status" aria-live="polite"></p>';
    // Just before the view, so Tab leaves the field for the view and closes the palette.
    main.insertBefore(el, view);
    paletteButton.setAttribute('aria-controls', 'palette');
    var input = el.querySelector('input');
    var list = el.querySelector('.palette-list');
    var status = el.querySelector('.palette-status');
    var state = { items: [], options: [], active: -1, search: null, timer: 0, query: '', remote: [] };

    function activate(index) {
      state.options.forEach(function (option, i) { option.setAttribute('aria-selected', String(i === index)); });
      state.active = index;
      var option = state.options[index];
      if (option) {
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    function draw() {
      var query = state.query.trim().toLowerCase();
      var groups = Object.create(null);
      var order = [];
      state.items.concat(state.remote).forEach(function (item) {
        var s = item.group === 'Notes' ? 5 : score(item, query);
        if (!s) return;
        if (!groups[item.group]) { groups[item.group] = []; order.push(item.group); }
        groups[item.group].push({ item: item, score: s });
      });
      var flat = [];
      var html = '';
      ['Notes', 'Actions', 'Go to'].concat(order).forEach(function (group, gi, all) {
        if (all.indexOf(group) !== gi || !groups[group]) return;
        var rows = groups[group].sort(function (a, b) { return b.score - a.score; }).slice(0, query ? 8 : 40);
        html += '<div role="group" aria-labelledby="palette-group-' + gi + '"><div class="palette-group" id="palette-group-' + gi + '" role="presentation">' +
          text(group) + '</div>';
        rows.forEach(function (row) {
          var id = 'palette-option-' + flat.length;
          flat.push(row.item);
          html += '<div class="palette-option" role="option" id="' + id + '" aria-selected="false">' + icon(row.item.icon || 'arrow') +
            '<span>' + text(row.item.label) + '</span>' + (row.item.hint ? '<small>' + text(row.item.hint) + '</small>' : '') + '</div>';
        });
        html += '</div>';
      });
      list.innerHTML = html || '<p class="palette-empty">Nothing matches. Try another word.</p>';
      state.flat = flat;
      state.options = Array.from(list.querySelectorAll('[role="option"]'));
      activate(state.options.length ? 0 : -1);
      status.textContent = state.options.length ? state.options.length + ' results' : 'No results';
    }
    function remoteSearch() {
      clearTimeout(state.timer);
      if (state.search) state.search.abort();
      state.search = null;
      state.remote = [];
      var query = state.query.trim();
      var searches = providers.filter(function (p) { return typeof p.search === 'function'; });
      if (query.length < 2 || !searches.length) return;
      state.timer = setTimeout(function () {
        var controller = new AbortController();
        state.search = controller;
        Promise.all(searches.map(function (p) {
          return Promise.resolve(p.search(query, controller.signal)).catch(function () { return []; });
        })).then(function (results) {
          if (controller.signal.aborted || el.hidden || state.query.trim() !== query) return;
          state.remote = [].concat.apply([], results);
          draw();
        });
      }, 150);
    }
    function run(index) {
      var item = state.flat && state.flat[index];
      if (!item) return;
      close(!item.href);
      if (item.href) {
        if (location.hash === item.href) window.dispatchEvent(new HashChangeEvent('hashchange'));
        else location.hash = item.href;
        view.focus({ preventScroll: true });
      } else if (item.run) item.run();
    }
    function setOpen(open) {
      el.hidden = !open;
      input.setAttribute('aria-expanded', String(open));
      paletteButton.setAttribute('aria-expanded', String(open));
    }
    function close(restore) {
      if (el.hidden) return;
      clearTimeout(state.timer);
      if (state.search) state.search.abort();
      setOpen(false);
      if (restore && state.opener && state.opener.isConnected && visible(state.opener)) state.opener.focus();
    }

    input.addEventListener('input', function () { state.query = input.value; draw(); remoteSearch(); });
    input.addEventListener('keydown', function (event) {
      var count = state.options.length;
      if (event.key === 'ArrowDown' && count) { event.preventDefault(); activate((state.active + 1) % count); }
      else if (event.key === 'ArrowUp' && count) { event.preventDefault(); activate((state.active - 1 + count) % count); }
      else if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); run(state.active); }
      else if (event.key === 'Escape') { event.preventDefault(); close(true); }
    });
    // Choosing with the pointer keeps focus in the field until the choice runs.
    list.addEventListener('mousedown', function (event) { event.preventDefault(); });
    list.addEventListener('pointermove', function (event) {
      var option = event.target.closest('[role="option"]');
      var index = state.options.indexOf(option);
      if (index >= 0 && index !== state.active) activate(index);
    });
    list.addEventListener('click', function (event) {
      var index = state.options.indexOf(event.target.closest('[role="option"]'));
      if (index >= 0) run(index);
    });
    document.addEventListener('pointerdown', function (event) {
      if (!el.hidden && !el.contains(event.target) && !paletteButton.contains(event.target)) close(false);
    }, true);
    // Focus moving to the palette's own button leaves the closing to its click.
    el.addEventListener('focusout', function (event) {
      var next = event.relatedTarget;
      if (!el.hidden && next && !el.contains(next) && next !== paletteButton) close(false);
    });
    window.addEventListener('hashchange', function () { close(false); });

    return {
      isOpen: function () { return !el.hidden; },
      open: function (query) {
        state.opener = document.activeElement;
        state.items = shellItems();
        providers.forEach(function (p) {
          if (typeof p.items === 'function') state.items = state.items.concat(p.items() || []);
        });
        state.query = query || '';
        state.remote = [];
        input.value = state.query;
        draw();
        setOpen(true);
        input.focus();
        if (state.query) remoteSearch();
      },
      close: close,
    };
  }

  function openPalette(query) {
    closeDrawer(false);
    setMore(false);
    if (!palette) palette = buildPalette();
    if (!palette.isOpen()) palette.open(query);
  }
  function closePalette(restore) { if (palette) palette.close(restore); }
  function paletteOpen() { return !!palette && palette.isOpen(); }
  paletteButton.addEventListener('click', function () {
    if (paletteOpen()) closePalette(true);
    else openPalette();
  });

  // ---- keys -------------------------------------------------------------------------
  function typing(el) {
    return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
  }
  document.addEventListener('keydown', function (event) {
    if (event.defaultPrevented || event.isComposing) return;
    var key = event.key;
    var command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
    var otherDialog = !!document.querySelector('dialog[open]');
    if (command && key.toLowerCase() === 'k' && !otherDialog && body.dataset.route !== 'setup') {
      event.preventDefault();
      if (paletteOpen()) closePalette(true);
      else openPalette();
      return;
    }
    if (command && key === '/' && !otherDialog && !paletteOpen() && body.dataset.route !== 'setup') {
      event.preventDefault();
      showShortcuts();
      return;
    }
    if (paletteOpen() || otherDialog) return;
    if (key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !typing(document.activeElement) && body.dataset.route !== 'setup') {
      event.preventDefault();
      // The sidebar's note search: in the drawer below 800 px, the palette when
      // the sidebar is collapsed or the workspace has no note search.
      var search = document.getElementById('qs-in');
      var offered = search.offsetParent !== null;
      if (offered && narrow.matches) { if (!drawerOpen()) openDrawer(); }
      else if (!offered || getComputedStyle(nav).visibility === 'hidden') { openPalette(); return; }
      search.focus();
      search.select();
      return;
    }
    if (key !== 'Escape') return;
    if (!moreLinks.hidden) { setMore(false); more.focus(); event.preventDefault(); }
    else if (drawerOpen()) { closeDrawer(true); event.preventDefault(); }
    else if (paneState && (pane.contains(document.activeElement) || document.activeElement === body || document.activeElement === view)) {
      closePane();
      event.preventDefault();
    }
  });

  /** Register palette items (`items()`, called on open) and an async `search(query, signal)`. */
  function provide(provider) { providers.push(provider); }

  window.okbLoad = load;
  window.okbShell = {
    load: load,
    setRoute: setRoute,
    pane: { open: openPane, close: closePane, toggle: togglePane, isOpen: function () { return !!paneState; },
      key: function () { return paneState ? paneState.key : null; } },
    palette: { open: openPalette, close: closePalette, isOpen: paletteOpen, provide: provide },
    drawer: { open: openDrawer, close: closeDrawer, isOpen: drawerOpen },
    sidebar: { collapsed: collapsed, setCollapsed: setCollapsed },
    showShortcuts: showShortcuts,
    toggleTheme: function () { window.Okb.theme.set(window.Okb.theme.get() === 'dark' ? 'light' : 'dark'); },
    desktop: desktop,
    workspace: function () { return workspace; },
  };
}());
