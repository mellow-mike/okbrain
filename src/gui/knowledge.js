/* Phase 4 Knowledge interface: sidebar Recent conversations, shared Ask/Note
   composer, Home (filled & empty), Library (List/Graph/Focused map switch +
   filters), Note reader with Links & provenance right pane, Ask with Citations
   right pane, and unified Add + Sources screen. */
/* global BRAIN, STATUS, R, esc, api, get, headers, basename, view, stale,
   conceptHref, editHref, graphHref, mapHref, conceptLink, browseHref, tagLabel,
   tagLinks, dateOf, badges, typeChip, setTypes, errorBox, chips,
   buildLocalIndex, refreshStatus, mountBrainStarter, mountMarkdownSource,
   loadSuggestions, acceptSuggestion, readAnswerEvents, citationLinks,
   showBookmarklet, mountRssSettings, uploadConversations, sourceFilesPanel,
   setupSourceFiles, showSourceHistory, inboxFileLink */
(function () {
  'use strict';

  var CONV_API = '/api/ask/conversations';
  var ID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

  var recentCache = { brain: null, rows: [], loaded: false };
  var aiCache = { brain: null, state: null, loadedAt: 0 };
  var planModelsCache = { account: null, models: null };
  var pendingAskHandoff = null;
  var pendingLibraryFocus = false;
  var activePaneToggle = null;
  var activeAskAbort = null;

  function icon(name, cls) {
    return window.okbIcons ? window.okbIcons.svg(name, cls) : '';
  }

  function threadId() {
    var m = /^#ask(?:-plan)?\/([a-f0-9-]+)$/u.exec(location.hash);
    return m ? m[1] : null;
  }

  function threadHref(mode, id) {
    return '#' + (mode === 'ask-plan' ? 'ask-plan' : 'ask') + '/' + (id || 'new');
  }

  function relativeTime(iso) {
    if (!iso) return '';
    var ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return String(iso).slice(0, 10);
    var diff = Math.max(0, Date.now() - ts);
    var mins = Math.floor(diff / 60000);
    if (mins < 2) return 'just now';
    if (mins < 60) return mins + ' m ago';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + ' h ago';
    var days = Math.floor(hrs / 24);
    if (days === 1) return 'yesterday';
    if (days < 7) return new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function isNetworkError(err) {
    return err instanceof TypeError || (err && /failed to fetch|networkerror|load failed/i.test(String(err.message || '')));
  }

  function conversationApi(input) {
    if (typeof input === 'string') {
      return get(CONV_API + '?id=' + encodeURIComponent(input)).then(function (r) { return r.result; });
    }
    if (!input) {
      return get(CONV_API).then(function (r) { return r.result; });
    }
    return fetch(CONV_API, {
      method: 'POST',
      headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(input),
    }).then(async function (res) {
      var payload = await res.json();
      if (!res.ok) throw new Error(payload.error || res.statusText);
      return payload.result;
    });
  }

  async function getAiStatus(force) {
    var brain = typeof BRAIN === 'string' ? BRAIN : '';
    var now = Date.now();
    if (!force && aiCache.brain === brain && aiCache.state && now - aiCache.loadedAt < 15000) {
      return aiCache.state;
    }
    try {
      var res = await get('/api/setup', false);
      var ai = (res && res.result && res.result.ai) || { ready: false, source: 'none', provider: null, model: null, planConnected: false, planAccount: null };
      aiCache = { brain: brain, state: ai, loadedAt: Date.now() };
      return ai;
    } catch (_) {
      return aiCache.state || { ready: false, source: 'none', provider: null, model: null, planConnected: false, planAccount: null };
    }
  }

  function invalidateAiStatus() {
    aiCache.loadedAt = 0;
  }

  async function loadPlanModels(account) {
    if (!account) return [];
    if (planModelsCache.account === account && Array.isArray(planModelsCache.models)) return planModelsCache.models;
    try {
      var res = await fetch('/api/plan/models', {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ account: account }),
      });
      var data = await res.json();
      if (!res.ok || !Array.isArray(data.result)) return [];
      planModelsCache = { account: account, models: data.result };
      return data.result;
    } catch (_) {
      return [];
    }
  }

  function modelSummaryLabel(ai, mode, planModel) {
    if (mode === 'ask-plan') {
      if (planModel) return 'ChatGPT · ' + planModel;
      return ai && ai.planConnected ? 'ChatGPT plan' : 'ChatGPT plan';
    }
    if (!ai || !ai.ready) return 'No AI key';
    if (ai.source === 'plan') return 'ChatGPT plan';
    var parts = [];
    if (ai.provider) parts.push(ai.provider);
    if (ai.model) parts.push(ai.model);
    return parts.length ? parts.join(' · ') : 'AI ready';
  }

  function confirmDialog(title, message, confirmLabel) {
    return new Promise(function (resolve) {
      var dlg = document.createElement('dialog');
      dlg.className = 'k-dialog';
      dlg.setAttribute('aria-labelledby', 'k-dlg-title');
      dlg.innerHTML =
        '<div class="k-dialog-body">' +
          '<h3 id="k-dlg-title">' + esc(title) + '</h3>' +
          '<p class="muted">' + esc(message) + '</p>' +
          '<div class="k-dialog-actions">' +
            '<button type="button" data-dlg-cancel>Cancel</button>' +
            '<button type="button" class="danger" data-dlg-confirm>' + esc(confirmLabel || 'Delete') + '</button>' +
          '</div>' +
        '</div>';
      var returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.body.appendChild(dlg);
      var settled = false;
      function finish(val) {
        if (settled) return;
        settled = true;
        if (dlg.open) dlg.close();
        dlg.remove();
        if (returnTo && returnTo.isConnected) returnTo.focus();
        resolve(val);
      }
      dlg.querySelector('[data-dlg-cancel]').addEventListener('click', function () { finish(false); });
      dlg.querySelector('[data-dlg-confirm]').addEventListener('click', function () { finish(true); });
      dlg.addEventListener('cancel', function (e) { e.preventDefault(); finish(false); });
      dlg.addEventListener('click', function (e) { if (e.target === dlg) finish(false); });
      dlg.showModal();
      dlg.querySelector('[data-dlg-cancel]').focus();
    });
  }

  function readonlyNoticeHtml() {
    return '<div class="k-banner" role="status"><span>This brain is read-only.</span>' +
      '<a class="link-button small" href="#settings/brains">Open another brain</a></div>';
  }

  /* ---- Sidebar Recent conversations -------------------------------------- */
  var recentFilterWired = false;

  function drawRecentSidebar() {
    var section = document.getElementById('shell-knowledge-recent');
    var listEl = document.getElementById('shell-recent-list');
    var filterWrap = document.getElementById('shell-recent-filter-wrap');
    var filterInput = document.getElementById('shell-recent-filter');
    if (!section || !listEl) return;

    if (filterInput && !recentFilterWired) {
      recentFilterWired = true;
      filterInput.addEventListener('input', drawRecentSidebar);
    }

    var rows = recentCache.rows || [];
    var hasRows = rows.length > 0;
    section.dataset.empty = hasRows ? 'false' : 'true';
    var route = document.body.dataset.route || 'home';
    var isKnowledge = document.body.dataset.workspace !== 'work' && route !== 'settings' && route !== 'setup';
    section.hidden = !isKnowledge || !hasRows;
    if (filterWrap) filterWrap.hidden = rows.length < 4;

    if (!hasRows) {
      listEl.replaceChildren();
      return;
    }

    var query = filterInput ? filterInput.value.trim().toLowerCase() : '';
    var activeId = threadId();
    var mode = location.hash.startsWith('#ask-plan') ? 'ask-plan' : 'ask';
    var visible = rows.filter(function (row) {
      return !query || String(row.title || '').toLowerCase().includes(query);
    });

    listEl.replaceChildren();
    if (!visible.length) {
      var empty = document.createElement('div');
      empty.className = 'shell-recent-empty';
      empty.textContent = 'No matching conversations.';
      listEl.appendChild(empty);
      return;
    }

    visible.slice(0, 20).forEach(function (row) {
      var a = document.createElement('a');
      a.className = 'shell-recent-item';
      a.href = threadHref(mode, row.id);
      a.textContent = row.title || 'Untitled';
      a.title = (row.title || 'Untitled') + ' · ' + relativeTime(row.updated);
      if (row.id === activeId) a.setAttribute('aria-current', 'page');
      listEl.appendChild(a);
    });
  }

  async function refreshRecentSidebar(force) {
    var brain = typeof BRAIN === 'string' ? BRAIN : '';
    if (!force && recentCache.loaded && recentCache.brain === brain) {
      drawRecentSidebar();
      return;
    }
    var targetBrain = brain;
    try {
      var rows = await conversationApi();
      if (targetBrain !== (typeof BRAIN === 'string' ? BRAIN : '')) return;
      recentCache = { brain: targetBrain, rows: Array.isArray(rows) ? rows : [], loaded: true };
    } catch (_) {
      if (targetBrain !== (typeof BRAIN === 'string' ? BRAIN : '')) return;
      if (!recentCache.loaded || recentCache.brain !== targetBrain) {
        recentCache = { brain: targetBrain, rows: [], loaded: false };
      }
    }
    drawRecentSidebar();
  }

  function focusLibrarySearch() {
    var bq = document.getElementById('b-q');
    if (bq && bq.offsetParent !== null) {
      bq.focus();
      bq.select();
      return;
    }
    var sq = document.getElementById('sq');
    if (sq && sq.offsetParent !== null) {
      sq.focus();
      sq.select();
      return;
    }
    pendingLibraryFocus = true;
    location.hash = '#browse';
  }

  function setPaneToggle(fn) {
    activePaneToggle = typeof fn === 'function' ? fn : null;
  }

  function syncSidebar(routeName) {
    activePaneToggle = null;
    if (routeName === 'settings' || routeName === 'accounts' || routeName === 'setup') {
      invalidateAiStatus();
    }
    if (window.okbShell && window.okbShell.setKnowledgeHooks) {
      window.okbShell.setKnowledgeHooks({
        focusSearch: focusLibrarySearch,
        togglePane: function () {
          if (typeof activePaneToggle === 'function') {
            activePaneToggle();
            return true;
          }
          return false;
        },
      });
    }
    if (routeName !== 'coding' && routeName !== 'setup' && routeName !== 'settings') {
      void refreshRecentSidebar(false);
    } else {
      drawRecentSidebar();
    }
  }

  /* ---- Library view switch (shared by Library, Graph, Focused map) ------- */
  function librarySwitchHtml(active) {
    return '<nav class="k-view-switch" aria-label="Library views">' +
      '<a href="#browse"' + (active === 'browse' ? ' aria-current="page"' : '') + '>List</a>' +
      '<a href="#graph"' + (active === 'graph' ? ' aria-current="page"' : '') + '>Graph</a>' +
      '<a href="#map"' + (active === 'map' ? ' aria-current="page"' : '') + '>Focused map</a>' +
    '</nav>';
  }

  /* ---- Shared Ask and Note Composer -------------------------------------- */
  function mountComposer(host, opts) {
    var options = opts || {};
    var readonly = Boolean(STATUS && STATUS.readonly);
    var mode = options.initialMode || (readonly ? 'ask' : 'ask');
    if (readonly && mode === 'note') mode = 'ask';
    var askMode = options.planMode ? 'ask-plan' : 'ask';
    var selectedPlanModel = options.planModel || '';
    var selectedProfile = options.profile || '';
    var includePrivate = Boolean(options.includePrivate);
    var ai = options.ai || aiCache.state || null;
    var saving = false;
    var streaming = false;
    var popoverCleanup = null;

    var form = document.createElement('form');
    form.className = 'k-composer';
    form.dataset.mode = mode;
    form.innerHTML =
      '<div class="k-composer-banner" hidden></div>' +
      '<div class="k-composer-history" hidden></div>' +
      '<textarea class="k-composer-input" name="text" rows="2" maxlength="8000" required></textarea>' +
      '<div class="k-composer-bar">' +
        '<div class="k-mode-switch" role="group" aria-label="Composer mode">' +
          '<button type="button" data-k-mode="ask">Ask</button>' +
          '<button type="button" data-k-mode="note">Note</button>' +
        '</div>' +
        '<div class="k-composer-meta">' +
          '<div class="k-menu-anchor">' +
            '<button type="button" class="k-meta-btn" data-k-model-btn aria-haspopup="menu" aria-expanded="false"></button>' +
            '<div class="k-popover" role="menu" aria-label="AI model" data-k-model-menu hidden></div>' +
          '</div>' +
          '<div class="k-menu-anchor">' +
            '<button type="button" class="k-meta-btn" data-k-opts-btn aria-haspopup="true" aria-expanded="false">Options</button>' +
            '<div class="k-popover k-opts-popover" data-k-opts-menu hidden>' +
              '<label class="field"><span>Retrieval profile</span>' +
                '<select data-k-profile aria-label="Retrieval profile">' +
                  '<option value="">Configured default</option>' +
                  '<option value="lean">lean</option>' +
                  '<option value="balanced">balanced</option>' +
                  '<option value="max">max</option>' +
                '</select>' +
              '</label>' +
              '<label class="k-check-row"><input type="checkbox" data-k-private> <span>Include private notes</span></label>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="k-composer-actions">' +
          '<button type="button" class="k-stop-btn" data-k-stop hidden>' + icon('stop') + '<span>Stop</span></button>' +
          '<button type="submit" class="primary k-send-btn" data-k-submit></button>' +
        '</div>' +
      '</div>' +
      '<div class="k-composer-status" role="status" aria-live="polite"></div>';

    host.replaceChildren(form);

    var bannerEl = form.querySelector('.k-composer-banner');
    var historySlot = form.querySelector('.k-composer-history');
    var input = form.querySelector('.k-composer-input');
    var askBtn = form.querySelector('[data-k-mode="ask"]');
    var noteBtn = form.querySelector('[data-k-mode="note"]');
    var metaRow = form.querySelector('.k-composer-meta');
    var modelBtn = form.querySelector('[data-k-model-btn]');
    var modelMenu = form.querySelector('[data-k-model-menu]');
    var optsBtn = form.querySelector('[data-k-opts-btn]');
    var optsMenu = form.querySelector('[data-k-opts-menu]');
    var profileSel = form.querySelector('[data-k-profile]');
    var privateChk = form.querySelector('[data-k-private]');
    var stopBtn = form.querySelector('[data-k-stop]');
    var submitBtn = form.querySelector('[data-k-submit]');
    var statusEl = form.querySelector('.k-composer-status');

    profileSel.value = selectedProfile;
    privateChk.checked = includePrivate;

    function closePopovers() {
      modelMenu.hidden = true;
      modelBtn.setAttribute('aria-expanded', 'false');
      optsMenu.hidden = true;
      optsBtn.setAttribute('aria-expanded', 'false');
    }

    function onDocClick(ev) {
      if (!form.isConnected) {
        document.removeEventListener('click', onDocClick);
        return;
      }
      if (!form.contains(ev.target)) closePopovers();
    }
    document.addEventListener('click', onDocClick);

    function paintBanner() {
      bannerEl.hidden = true;
      bannerEl.replaceChildren();
      if (mode === 'note' && readonly) {
        bannerEl.hidden = false;
        bannerEl.innerHTML = '<span>This brain is read-only.</span><a class="link-button small" href="#settings/brains">Open another brain</a>';
        return;
      }
      if (mode === 'ask' && ai && !ai.ready && askMode !== 'ask-plan') {
        bannerEl.hidden = false;
        bannerEl.innerHTML = '<span>Add an AI key, or search your notes.</span>' +
          '<span class="k-banner-links"><a class="link-button small" href="#settings/ai">Add key</a>' +
          '<a class="link-button small" href="#browse">Search notes</a></span>';
      }
    }

    function paintMode() {
      form.dataset.mode = mode;
      askBtn.setAttribute('aria-pressed', String(mode === 'ask'));
      noteBtn.setAttribute('aria-pressed', String(mode === 'note'));
      noteBtn.disabled = readonly;
      if (readonly) noteBtn.title = 'This brain is read-only.';
      else noteBtn.removeAttribute('title');

      metaRow.hidden = mode !== 'ask';
      if (mode === 'note') {
        input.placeholder = options.notePlaceholder || 'Write a note';
        input.setAttribute('aria-label', 'Write a note');
        submitBtn.innerHTML = '<span>Save</span>';
        submitBtn.setAttribute('aria-label', 'Save note');
        submitBtn.classList.remove('k-send-icon');
        submitBtn.disabled = saving || readonly;
      } else {
        input.placeholder = options.askPlaceholder || 'Ask your brain, or write a note';
        input.setAttribute('aria-label', options.askPlaceholder || 'Ask your brain');
        submitBtn.innerHTML = icon('arrow-up');
        submitBtn.setAttribute('aria-label', askMode === 'ask-plan' ? 'Preview sources' : 'Ask');
        submitBtn.classList.add('k-send-icon');
        submitBtn.disabled = streaming || saving;
      }
      var label = modelSummaryLabel(ai, askMode, selectedPlanModel);
      modelBtn.innerHTML = '<span class="k-meta-label">' + esc(label) + '</span>' + icon('chevron-down');
      modelBtn.setAttribute('aria-label', 'Model: ' + label);
      optsBtn.hidden = askMode === 'ask-plan' && options.hideProfileOnPlan;
      paintBanner();
    }

    async function populateModelMenu() {
      modelMenu.innerHTML = '<div class="k-popover-note">Loading models…</div>';
      ai = await getAiStatus(false);
      if (!form.isConnected) return;
      modelMenu.replaceChildren();

      var defaultItem = document.createElement('button');
      defaultItem.type = 'button';
      defaultItem.setAttribute('role', 'menuitemradio');
      var defaultActive = askMode === 'ask';
      defaultItem.setAttribute('aria-checked', String(defaultActive));
      var apiLabel = ai && ai.source !== 'none' && ai.source !== 'plan'
        ? [ai.provider, ai.model].filter(Boolean).join(' · ')
        : 'API or local model';
      defaultItem.innerHTML = '<span>' + esc(apiLabel) + '</span>' + (defaultActive ? icon('check') : '');
      defaultItem.addEventListener('click', function () {
        closePopovers();
        if (askMode === 'ask-plan' && typeof options.onSwitchRoute === 'function') {
          options.onSwitchRoute('#ask', input.value);
          return;
        }
        askMode = 'ask';
        selectedPlanModel = '';
        paintMode();
      });
      modelMenu.appendChild(defaultItem);

      if (ai && ai.planConnected) {
        var planList = Array.isArray(options.planModels) && options.planModels.length
          ? options.planModels
          : await loadPlanModels(ai.planAccount);
        if (!form.isConnected) return;
        var grp = document.createElement('div');
        grp.className = 'k-popover-group';
        grp.textContent = 'ChatGPT plan';
        modelMenu.appendChild(grp);
        var entries = planList.length ? planList : [{ slug: '', name: 'ChatGPT plan' }];
        entries.forEach(function (m) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('role', 'menuitemradio');
          var active = askMode === 'ask-plan' && (!selectedPlanModel || selectedPlanModel === m.slug);
          btn.setAttribute('aria-checked', String(active));
          btn.innerHTML = '<span>' + esc(m.name || m.slug || 'ChatGPT plan') + '</span>' + (active ? icon('check') : '');
          btn.addEventListener('click', function () {
            closePopovers();
            askMode = 'ask-plan';
            selectedPlanModel = m.slug || '';
            if (typeof options.onPlanModelChange === 'function') {
              options.onPlanModelChange(selectedPlanModel);
            } else if (!options.planMode && typeof options.onSwitchRoute === 'function') {
              options.onSwitchRoute('#ask-plan/new', input.value, selectedPlanModel);
              return;
            }
            paintMode();
          });
          modelMenu.appendChild(btn);
        });
      }

      var hr = document.createElement('hr');
      var aiLink = document.createElement('a');
      aiLink.setAttribute('role', 'menuitem');
      aiLink.href = '#settings/ai';
      aiLink.textContent = 'AI provider settings';
      var accLink = document.createElement('a');
      accLink.setAttribute('role', 'menuitem');
      accLink.href = '#accounts';
      accLink.textContent = 'ChatGPT account';
      modelMenu.append(hr, aiLink, accLink);
    }

    askBtn.addEventListener('click', function () {
      if (mode === 'ask') return;
      mode = 'ask';
      statusEl.replaceChildren();
      paintMode();
      input.focus();
    });

    noteBtn.addEventListener('click', function () {
      if (readonly || mode === 'note') return;
      mode = 'note';
      closePopovers();
      statusEl.replaceChildren();
      paintMode();
      input.focus();
    });

    modelBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var opening = modelMenu.hidden;
      closePopovers();
      if (opening) {
        modelMenu.hidden = false;
        modelBtn.setAttribute('aria-expanded', 'true');
        void populateModelMenu();
      }
    });

    optsBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var opening = optsMenu.hidden;
      closePopovers();
      if (opening) {
        optsMenu.hidden = false;
        optsBtn.setAttribute('aria-expanded', 'true');
      }
    });

    profileSel.addEventListener('change', function () { selectedProfile = profileSel.value; });
    privateChk.addEventListener('change', function () { includePrivate = privateChk.checked; });

    stopBtn.addEventListener('click', function () {
      if (typeof options.onStop === 'function') options.onStop();
    });

    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (!modelMenu.hidden || !optsMenu.hidden) {
          ev.preventDefault();
          closePopovers();
        }
        return;
      }
      if (ev.key === 'Enter') {
        if ((ev.metaKey || ev.ctrlKey) || (mode === 'ask' && !ev.shiftKey && !ev.altKey)) {
          ev.preventDefault();
          form.requestSubmit();
        }
      }
    });

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var text = input.value.trim();
      if (!text || saving || streaming) return;
      closePopovers();

      if (mode === 'note') {
        if (readonly) return;
        saving = true;
        submitBtn.disabled = true;
        statusEl.textContent = 'Saving note…';
        try {
          var saved = await api('capture', { text: text });
          if (!form.isConnected) return;
          input.value = '';
          await refreshStatus(true);
          if (!form.isConnected) return;
          statusEl.innerHTML = '<span>Note saved.</span> ' +
            conceptLink(saved.id, 'Open saved note') + ' · <a href="#inbox">Open inbox</a>';
          if (typeof options.onNoteSaved === 'function') options.onNoteSaved(saved);
        } catch (err) {
          if (!form.isConnected) return;
          statusEl.innerHTML = '<span class="error">Couldn\'t save. ' + esc(err.message || 'The brain folder is not writable.') + '</span> ' +
            '<a class="link-button small" href="#settings/brains">Open folder</a>';
        } finally {
          saving = false;
          if (form.isConnected) paintMode();
        }
        return;
      }

      var payload = {
        question: text,
        profile: selectedProfile || undefined,
        includePrivate: includePrivate,
        planMode: askMode === 'ask-plan',
        planModel: selectedPlanModel || undefined,
      };
      if (typeof options.onAskSubmit === 'function') {
        options.onAskSubmit(payload);
      } else {
        pendingAskHandoff = payload;
        location.hash = payload.planMode ? '#ask-plan/new' : '#ask/new';
      }
    });

    paintMode();
    if (!ai) {
      void getAiStatus(false).then(function (resolved) {
        ai = resolved;
        if (form.isConnected) paintMode();
      });
    }

    return {
      form: form,
      input: input,
      historySlot: historySlot,
      statusEl: statusEl,
      setStreaming: function (active) {
        streaming = Boolean(active);
        stopBtn.hidden = !streaming;
        submitBtn.hidden = streaming;
        submitBtn.disabled = streaming || saving;
      },
      setPlanModels: function (models, chosen) {
        options.planModels = models;
        if (chosen) selectedPlanModel = chosen;
        paintMode();
      },
      setPlanModel: function (slug) {
        selectedPlanModel = slug || '';
        paintMode();
      },
      setMode: function (nextMode) {
        if (readonly && nextMode === 'note') return;
        mode = nextMode;
        paintMode();
      },
      getValues: function () {
        return {
          text: input.value,
          profile: selectedProfile || undefined,
          includePrivate: includePrivate,
          planModel: selectedPlanModel || undefined,
        };
      },
      clear: function () { input.value = ''; },
      destroy: function () {
        if (popoverCleanup) popoverCleanup();
        document.removeEventListener('click', onDocClick);
      },
    };
  }

  /* ---- Knowledge Home (#home) -------------------------------------------- */
  async function renderHome(_arg, seq) {
    var brain = BRAIN;
    var name = STATUS ? (STATUS.brain || basename(STATUS.bundle)) : 'Personal brain';
    var readonly = Boolean(STATUS && STATUS.readonly);

    view.innerHTML =
      '<div class="k-page k-home">' +
        '<header class="k-page-head"><h2>' + esc(name) + '</h2></header>' +
        '<div id="h-health"></div>' +
        '<div id="h-body"><p class="muted" role="status">Loading…</p></div>' +
      '</div>';

    var healthEl = document.getElementById('h-health');
    var bodyEl = document.getElementById('h-body');

    function paintHealth() {
      var notices = [];
      if (readonly) notices.push(readonlyNoticeHtml());
      if (STATUS && STATUS.cacheError) {
        notices.push('<div class="k-banner k-banner-warn" role="alert"><span>' + esc(STATUS.cacheError) + '</span>' +
          '<a class="link-button small" href="#settings/search">Open Search and cache</a></div>');
      }
      healthEl.innerHTML = notices.join('');
    }
    paintHealth();

    var rows;
    var ai;
    try {
      var results = await Promise.all([api('list_concepts', { detail: true }), getAiStatus(false)]);
      rows = results[0];
      ai = results[1];
    } catch (err) {
      if (stale(seq) || brain !== BRAIN) return;
      bodyEl.innerHTML = '<div class="k-state-box" role="alert"><p>' + esc(err.message || 'Could not load notes.') + '</p>' +
        '<button type="button" id="h-retry">Try again</button></div>';
      var retry = document.getElementById('h-retry');
      if (retry) retry.addEventListener('click', function () { void renderHome(_arg, seq); });
      return;
    }
    if (stale(seq) || brain !== BRAIN) return;
    setTypes(rows.map(function (r) { return r.type; }));

    if (rows.length === 0) {
      bodyEl.innerHTML =
        '<p class="k-lead">Your brain is empty. Write a first note, or bring in notes you already have.</p>' +
        '<div id="h-composer"></div>' +
        '<div class="k-cards-2">' +
          '<section class="k-card">' +
            '<h3>Import notes</h3>' +
            '<p class="muted">ChatGPT, Claude, Notion, Markdown or bookmarks.</p>' +
            '<a class="link-button" href="#sources">Import</a>' +
          '</section>' +
          '<section class="k-card">' +
            '<h3>Open another brain</h3>' +
            '<p class="muted">Use a folder you already have.</p>' +
            '<a class="link-button" href="#settings/brains">Open folder</a>' +
          '</section>' +
        '</div>' +
        (readonly ? '' : '<details class="k-starter-disclosure"><summary>Start with a template</summary><div id="h-starter"></div></details>');

      mountComposer(document.getElementById('h-composer'), {
        initialMode: readonly ? 'ask' : 'note',
        ai: ai,
        notePlaceholder: 'Write a note',
        onNoteSaved: function () {
          if (!stale(seq) && brain === BRAIN) void renderHome(_arg, seq);
        },
      });

      var starterDetails = bodyEl.querySelector('.k-starter-disclosure');
      if (starterDetails) {
        starterDetails.addEventListener('toggle', function () {
          var host = document.getElementById('h-starter');
          if (starterDetails.open && host && !host.hasChildNodes() && typeof mountBrainStarter === 'function') {
            host.hidden = false;
            void mountBrainStarter(host, seq);
          }
        });
      }
      return;
    }

    bodyEl.innerHTML =
      '<div class="k-cards-2">' +
        '<section class="k-card" id="h-review-card">' +
          '<h3>Review</h3>' +
          '<p class="muted" id="h-review-text">Loading…</p>' +
          '<div class="k-card-actions" id="h-review-act"><a class="link-button" href="#review">Start review</a></div>' +
        '</section>' +
        '<section class="k-card" id="h-inbox-card">' +
          '<h3>Inbox</h3>' +
          '<p class="muted" id="h-inbox-text">Loading…</p>' +
          '<div class="k-card-actions" id="h-inbox-act"><a class="link-button" href="#inbox">Open inbox</a></div>' +
        '</section>' +
      '</div>' +
      '<section class="k-section" aria-labelledby="h-recent-heading">' +
        '<div class="k-section-head"><h3 id="h-recent-heading">Recently changed</h3>' +
          (rows.length > 8 ? '<a class="k-subtle-link" href="#browse">View all</a>' : '') + '</div>' +
        '<div id="h-recent" data-via="browse"></div>' +
      '</section>' +
      '<div id="h-composer" class="k-home-composer"></div>';

    function drawRecent(list) {
      var el = document.getElementById('h-recent');
      if (!el) return;
      var sorted = list.slice().sort(function (a, b) {
        return (b.updated || '') < (a.updated || '') ? -1 : (b.updated || '') > (a.updated || '') ? 1 : a.id.localeCompare(b.id);
      }).slice(0, 8);
      el.innerHTML = '<ul class="k-recent-list">' + sorted.map(function (r, idx) {
        var when = r.updated ? 'edited ' + relativeTime(r.updated) : '';
        return '<li data-rank="' + (idx + 1) + '">' +
          '<a class="k-recent-row" href="' + conceptHref(r.id) + '">' +
            '<span class="k-recent-title">' + esc(r.title || r.id) + '</span>' +
            '<span class="k-recent-meta">' + esc(when) + '</span>' +
          '</a></li>';
      }).join('') + '</ul>';
    }
    drawRecent(rows);

    async function loadReviewCard() {
      var txt = document.getElementById('h-review-text');
      var act = document.getElementById('h-review-act');
      if (!txt || !act) return;
      if (STATUS && !STATUS.hasIndex) {
        txt.textContent = readonly
          ? 'This read-only brain has no local search index.'
          : 'Review updates after your next saved note or index build.';
        act.innerHTML = readonly
          ? '<a class="link-button" href="#browse">Browse notes</a>'
          : '<a class="link-button" href="#settings/search">Search and cache</a>';
        return;
      }
      txt.textContent = 'Loading…';
      try {
        var q = await api('review_queue', {});
        if (stale(seq) || brain !== BRAIN) return;
        txt.textContent = q.length === 0
          ? 'Everything is up to date.'
          : q.length === 1
            ? '1 note is worth another look.'
            : q.length + ' notes are worth another look.';
        act.innerHTML = '<a class="link-button" href="#review">Start review</a>';
      } catch (err) {
        if (stale(seq) || brain !== BRAIN) return;
        txt.textContent = err.message || 'Could not load review queue.';
        act.innerHTML = '<button type="button" data-retry-review>Try again</button>';
        act.querySelector('[data-retry-review]').addEventListener('click', loadReviewCard);
      }
    }

    async function loadInboxCard() {
      var txt = document.getElementById('h-inbox-text');
      var act = document.getElementById('h-inbox-act');
      if (!txt || !act) return;
      if (STATUS && !STATUS.hasIndex) {
        var localInbox = rows.filter(function (r) { return (r.tags || []).indexOf('inbox') >= 0; });
        txt.textContent = localInbox.length === 0
          ? 'Inbox is empty.'
          : localInbox.length === 1
            ? '1 item to file.'
            : localInbox.length + ' clips to file.';
        act.innerHTML = '<a class="link-button" href="#inbox">Open inbox</a>';
        return;
      }
      txt.textContent = 'Loading…';
      try {
        var items = await api('inbox_list', {});
        if (stale(seq) || brain !== BRAIN) return;
        txt.textContent = items.length === 0
          ? 'Inbox is empty.'
          : items.length === 1
            ? '1 item to file.'
            : items.length + ' clips to file.';
        act.innerHTML = '<a class="link-button" href="#inbox">Open inbox</a>';
      } catch (err) {
        if (stale(seq) || brain !== BRAIN) return;
        txt.textContent = err.message || 'Could not load inbox.';
        act.innerHTML = '<button type="button" data-retry-inbox>Try again</button>';
        act.querySelector('[data-retry-inbox]').addEventListener('click', loadInboxCard);
      }
    }

    mountComposer(document.getElementById('h-composer'), {
      initialMode: 'ask',
      ai: ai,
      askPlaceholder: 'Ask your brain, or write a note',
      notePlaceholder: 'Write a note',
      onNoteSaved: function () {
        if (stale(seq) || brain !== BRAIN) return;
        void api('list_concepts', { detail: true }).then(function (updated) {
          if (!stale(seq) && brain === BRAIN) drawRecent(updated);
        }).catch(function () {});
        void loadInboxCard();
        void loadReviewCard();
      },
    });

    void loadReviewCard();
    void loadInboxCard();
  }

  window.okbKnowledge = {
    syncSidebar: syncSidebar,
    refreshRecent: refreshRecentSidebar,
    invalidateAiStatus: invalidateAiStatus,
    librarySwitchHtml: librarySwitchHtml,
    focusLibrarySearch: focusLibrarySearch,
    mountComposer: mountComposer,
    renderHome: renderHome,
    consumePendingAsk: function () { var h = pendingAskHandoff; pendingAskHandoff = null; return h; },
    setPendingAsk: function (h) { pendingAskHandoff = h; },
    consumePendingLibraryFocus: function () { var f = pendingLibraryFocus; pendingLibraryFocus = false; return f; },
    mountSidebar: function () {},
    attachSidebarDrawer: function () {},
    _: {
      ID_RE: ID_RE,
      icon: icon,
      threadHref: threadHref,
      relativeTime: relativeTime,
      isNetworkError: isNetworkError,
      conversationApi: conversationApi,
      confirmDialog: confirmDialog,
      readonlyNoticeHtml: readonlyNoticeHtml,
      setPaneToggle: setPaneToggle,
      getActiveAskAbort: function () { return activeAskAbort; },
      setActiveAskAbort: function (v) { activeAskAbort = v; },
    },
  };
})();
