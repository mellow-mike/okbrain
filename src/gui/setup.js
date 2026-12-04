/* Five-step full-window Setup stepper (#setup), loaded on demand.
   Reuses /api/brains, /api/provider-keys, /api/plan/*, /api/coding/projects,
   and owner-only /api/setup and /api/github-token routes. */
(function () {
  'use strict';

  var GITHUB_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
  var PROVIDER_LABELS = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    gemini: 'Google Gemini',
    openrouter: 'OpenRouter',
    ollama: 'Ollama',
    lmstudio: 'LM Studio',
    llamacpp: 'llama.cpp',
    'chatgpt-plan': 'ChatGPT plan',
  };

  function esc(text) {
    return window.okbRender ? window.okbRender.esc(text) : String(text == null ? '' : text);
  }

  function icon(name) {
    return window.okbIcons ? window.okbIcons.svg(name) : '';
  }

  function ownerHeaders(extra) {
    if (typeof window.headers === 'function') return window.headers(extra);
    return Object.assign({ 'x-okb-token': window.OKB_TOKEN }, extra || {});
  }

  async function reqJson(path, body) {
    var init = body === undefined
      ? { headers: ownerHeaders(), cache: 'no-store' }
      : { method: 'POST', headers: ownerHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body), cache: 'no-store' };
    var response = await fetch(path, init);
    var payload = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      var err = new Error(payload.error || response.statusText || 'Request failed');
      err.status = response.status;
      throw err;
    }
    return payload;
  }

  function relativePushed(iso) {
    if (!iso) return '';
    var ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return '';
    var hours = Math.floor(ms / 3600000);
    if (hours < 1) return 'pushed just now';
    if (hours < 24) return 'pushed ' + hours + ' h ago';
    var days = Math.floor(hours / 24);
    if (days < 30) return 'pushed ' + days + ' d ago';
    return 'pushed ' + new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  }

  function mount(container, isCurrent) {
    var state = null;
    var step = 1;
    var draft = {
      brainMode: 'create',
      brainPath: '',
      showBrainPicker: false,
      aiMode: 'key',
      aiProvider: 'openai',
      aiKey: '',
      aiCheckMessage: '',
      aiCheckOk: false,
      localServers: null,
      localProvider: '',
      planPollId: null,
      githubToken: '',
      githubMessage: '',
      githubOk: false,
      projectTab: 'github',
      repos: null,
      repoQuery: '',
      selectedRepo: '',
      selectedBranch: 'main',
      branches: ['main'],
      publicUrl: '',
      publicBranch: 'main',
      localProjectPath: '',
      folderListing: null,
    };

    function alive() {
      return typeof isCurrent === 'function' ? isCurrent() : container.isConnected;
    }

    function showFeedback(el, message, kind, retryFn) {
      if (!el) return;
      el.className = 'setup-feedback' + (kind ? ' ' + kind : '');
      el.replaceChildren();
      if (!message) return;
      if (kind === 'ok') {
        var span = document.createElement('span');
        span.innerHTML = icon('check');
        el.appendChild(span);
      }
      var txt = document.createElement('span');
      txt.textContent = message;
      el.appendChild(txt);
      if (typeof retryFn === 'function') {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'small';
        btn.textContent = 'Check again';
        btn.addEventListener('click', retryFn);
        el.appendChild(btn);
      }
    }

    async function saveStep(nextStep, status) {
      if (state && state.readonly) return;
      try {
        await reqJson('/api/setup', { action: 'progress', status: status || 'in_progress', step: nextStep });
      } catch (_) { /* Progress is best-effort when offline or read-only. */ }
    }

    async function loadState() {
      container.innerHTML = '<div class="setup-page"><div class="setup-frame"><p class="setup-lead">Checking setup…</p></div></div>';
      try {
        var payload = await reqJson('/api/setup');
        if (!alive()) return;
        state = payload.result;
        step = state.status === 'in_progress' && state.step >= 1 && state.step <= 5 ? state.step : 1;
        draft.brainPath = state.defaultBrainPath || '~/okbrain';
        draft.brainMode = state.readonly ? 'open' : 'create';
        if (state.ai && state.ai.provider && PROVIDER_LABELS[state.ai.provider] &&
            ['openai', 'anthropic', 'gemini', 'openrouter'].indexOf(state.ai.provider) !== -1) {
          draft.aiProvider = state.ai.provider;
        }
        if (state.ai && state.ai.source === 'plan') draft.aiMode = 'plan';
        else if (state.ai && state.ai.source === 'local') {
          draft.aiMode = 'local';
          draft.localProvider = state.ai.provider || 'ollama';
        }
        if (state.github && state.github.connected) {
          draft.githubOk = true;
          draft.githubMessage = state.github.login ? 'Signed in as @' + state.github.login + '.' : 'GitHub token saved.';
        }
        if (!state.github || !state.github.connected) {
          draft.projectTab = 'local';
        }
        render();
      } catch (error) {
        if (!alive()) return;
        container.innerHTML = '<div class="setup-page"><div class="setup-frame">' +
          '<div class="setup-header"><span class="setup-brand">okbrain setup</span></div>' +
          '<p class="setup-feedback err" role="alert">' + esc(error.message || 'Could not load setup status.') + '</p>' +
          '<div class="setup-footer"><button type="button" id="setup-retry-load">Retry now</button>' +
          '<a class="link-button" href="#home">Open Knowledge</a></div></div></div>';
        var retry = container.querySelector('#setup-retry-load');
        if (retry) retry.addEventListener('click', loadState);
      }
    }

    async function refreshStateQuietly() {
      try {
        var payload = await reqJson('/api/setup');
        if (alive() && payload && payload.result) state = payload.result;
      } catch (_) {}
    }

    async function loadFolderBrowser(host, startPath, onSelect, kind) {
      host.innerHTML = '<p class="muted">Loading folders…</p>';
      try {
        var query = startPath ? '?path=' + encodeURIComponent(startPath) : '';
        var payload = await reqJson('/api/setup/folders' + query);
        if (!alive() || !host.isConnected) return;
        var listing = payload.result;
        draft.folderListing = listing;
        renderFolderBrowser(host, listing, onSelect, kind);
      } catch (error) {
        if (!alive() || !host.isConnected) return;
        host.innerHTML = '<p class="setup-feedback err">' + esc(error.message || 'Could not open that folder.') + '</p>';
      }
    }

    function renderFolderBrowser(host, listing, onSelect, kind) {
      host.replaceChildren();
      var box = document.createElement('div');
      box.className = 'setup-browser';

      var bar = document.createElement('div');
      bar.className = 'setup-browser-bar';
      var pathEl = document.createElement('span');
      pathEl.className = 'setup-browser-path';
      pathEl.textContent = listing.displayPath;
      bar.appendChild(pathEl);
      var controls = document.createElement('div');
      controls.className = 'row';
      if (listing.parent) {
        var upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'small';
        upBtn.textContent = 'Up';
        upBtn.addEventListener('click', function () {
          loadFolderBrowser(host, listing.parent, onSelect, kind);
        });
        controls.appendChild(upBtn);
      }
      var chooseHere = document.createElement('button');
      chooseHere.type = 'button';
      chooseHere.className = 'small';
      chooseHere.textContent = 'Select this folder';
      chooseHere.addEventListener('click', function () {
        onSelect(listing.path, listing.displayPath);
      });
      controls.appendChild(chooseHere);
      bar.appendChild(controls);
      box.appendChild(bar);

      var list = document.createElement('div');
      list.className = 'setup-folder-list';
      if (!listing.folders.length) {
        var none = document.createElement('p');
        none.className = 'muted';
        none.textContent = 'No subfolders here.';
        list.appendChild(none);
      } else {
        listing.folders.forEach(function (folder) {
          var row = document.createElement('button');
          row.type = 'button';
          row.className = 'setup-folder-row';
          var selectedPath = kind === 'brain' ? draft.brainPath : draft.localProjectPath;
          row.setAttribute('aria-pressed', String(selectedPath === folder.path));
          var main = document.createElement('span');
          main.className = 'setup-folder-main';
          main.innerHTML = icon('chevron-right') + '<span>' + esc(folder.name) + '</span>';
          row.appendChild(main);
          var badge = folder.isGit ? 'Git repository' : folder.isBrain ? 'Brain folder' : '';
          if (badge) {
            var tag = document.createElement('span');
            tag.className = 'setup-folder-tag';
            tag.textContent = badge;
            row.appendChild(tag);
          }
          row.addEventListener('click', function () {
            onSelect(folder.path, folder.displayPath);
            list.querySelectorAll('.setup-folder-row').forEach(function (item) {
              item.setAttribute('aria-pressed', String(item === row));
            });
          });
          row.addEventListener('dblclick', function () {
            loadFolderBrowser(host, folder.path, onSelect, kind);
          });
          list.appendChild(row);
        });
      }
      box.appendChild(list);
      host.appendChild(box);
    }

    function headerHtml() {
      var dots = '';
      for (var i = 1; i <= 5; i++) {
        dots += '<span class="setup-dot' + (i <= step ? ' done' : '') + '"></span>';
      }
      return '<header class="setup-header">' +
        '<span class="setup-brand">okbrain setup</span>' +
        '<span class="setup-progress" aria-label="Step ' + step + ' of 5">' +
        '<span>' + step + ' of 5</span><span class="setup-dots" aria-hidden="true">' + dots + '</span></span>' +
        '</header>';
    }

    function footerHtml(showContinue) {
      return '<footer class="setup-footer">' +
        '<div class="setup-footer-left">' +
        '<button type="button" id="setup-back"' + (step === 1 ? ' disabled' : '') + '>Back</button>' +
        '<button type="button" id="setup-skip">Skip</button>' +
        '</div>' +
        (showContinue ? '<button type="button" id="setup-continue" class="primary">Continue</button>' : '') +
        '</footer>';
    }

    function render() {
      if (!alive() || !state) return;
      container.innerHTML = '<div class="setup-page"><section class="setup-frame" aria-label="okbrain setup">' +
        headerHtml() + '<div class="setup-body" id="setup-step-body"></div>' + footerHtml(step < 5) +
        '</section></div>';
      var body = container.querySelector('#setup-step-body');
      var backBtn = container.querySelector('#setup-back');
      var skipBtn = container.querySelector('#setup-skip');
      var continueBtn = container.querySelector('#setup-continue');

      backBtn.addEventListener('click', async function () {
        if (step > 1) {
          step -= 1;
          await saveStep(step, 'in_progress');
          render();
        }
      });

      skipBtn.addEventListener('click', async function () {
        if (step < 5) {
          step += 1;
          await saveStep(step, 'in_progress');
          render();
        } else {
          await saveStep(5, 'skipped');
          location.hash = '#home';
        }
      });

      if (step === 1) renderStep1(body, continueBtn);
      else if (step === 2) renderStep2(body, continueBtn);
      else if (step === 3) renderStep3(body, continueBtn);
      else if (step === 4) renderStep4(body, continueBtn);
      else renderStep5(body);
    }

    /* ---- Step 1: Brain folder -------------------------------------------- */
    function renderStep1(body, continueBtn) {
      var readonly = state.readonly;
      var defaultDisplay = state.defaultBrainDisplay || '~/okbrain';
      body.innerHTML =
        '<h2>Where should your notes live?</h2>' +
        '<p class="setup-lead">A brain is a folder of Markdown files you can open in any editor.</p>' +
        (readonly ? '<p class="notice">This server is read-only. Open a brain folder you already have to switch.</p>' : '') +
        '<div class="setup-choices">' +
        '<div class="setup-choice' + (draft.brainMode === 'create' ? ' selected' : '') + '">' +
        '<div class="setup-choice-head">' +
        '<label class="setup-radio"><input type="radio" name="brain-mode" value="create"' +
        (draft.brainMode === 'create' ? ' checked' : '') + (readonly ? ' disabled' : '') + '>' +
        '<span>Create a new brain in <code id="setup-create-path">' + esc(draft.brainPath === state.defaultBrainPath ? defaultDisplay : draft.brainPath) + '</code></span></label>' +
        '<button type="button" class="small" id="setup-brain-change"' + (readonly ? ' disabled' : '') + '>Change…</button>' +
        '</div></div>' +
        '<div class="setup-choice' + (draft.brainMode === 'open' ? ' selected' : '') + '">' +
        '<div class="setup-choice-head">' +
        '<label class="setup-radio"><input type="radio" name="brain-mode" value="open"' +
        (draft.brainMode === 'open' ? ' checked' : '') + '>' +
        '<span>Open a brain folder I already have…</span></label>' +
        '</div></div></div>' +
        '<div id="setup-brain-picker" hidden>' +
        '<label class="field"><span>Brain folder path</span>' +
        '<input id="setup-brain-path-input" type="text" value="' + esc(draft.brainPath) + '" placeholder="~/okbrain"></label>' +
        '<div id="setup-brain-folders"></div></div>' +
        '<div id="setup-step1-status" class="setup-feedback" role="status"></div>';

      var picker = body.querySelector('#setup-brain-picker');
      var pathInput = body.querySelector('#setup-brain-path-input');
      var foldersHost = body.querySelector('#setup-brain-folders');
      var statusEl = body.querySelector('#setup-step1-status');

      function updatePicker() {
        var visible = draft.showBrainPicker || draft.brainMode === 'open';
        picker.hidden = !visible;
        body.querySelectorAll('.setup-choice').forEach(function (card, idx) {
          card.classList.toggle('selected', (idx === 0 && draft.brainMode === 'create') || (idx === 1 && draft.brainMode === 'open'));
        });
        if (visible && !foldersHost.children.length) {
          loadFolderBrowser(foldersHost, '', function (selectedPath, displayPath) {
            draft.brainPath = selectedPath;
            pathInput.value = selectedPath;
            var createLabel = body.querySelector('#setup-create-path');
            if (createLabel && draft.brainMode === 'create') createLabel.textContent = displayPath;
          }, 'brain');
        }
      }

      body.querySelectorAll('input[name="brain-mode"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
          draft.brainMode = radio.value;
          if (draft.brainMode === 'open') draft.showBrainPicker = true;
          updatePicker();
        });
      });

      var changeBtn = body.querySelector('#setup-brain-change');
      if (changeBtn) changeBtn.addEventListener('click', function () {
        draft.brainMode = 'create';
        draft.showBrainPicker = !draft.showBrainPicker;
        var createRadio = body.querySelector('input[value="create"]');
        if (createRadio) createRadio.checked = true;
        updatePicker();
      });

      pathInput.addEventListener('input', function () {
        draft.brainPath = pathInput.value.trim();
        var createLabel = body.querySelector('#setup-create-path');
        if (createLabel && draft.brainMode === 'create') createLabel.textContent = draft.brainPath || defaultDisplay;
      });

      updatePicker();

      continueBtn.addEventListener('click', async function () {
        if (readonly) {
          step = 2;
          render();
          return;
        }
        continueBtn.disabled = true;
        showFeedback(statusEl, 'Checking…');
        try {
          var configured = await reqJson('/api/setup', {
            action: 'brain',
            mode: draft.brainMode,
            path: draft.brainPath || state.defaultBrainPath,
          });
          if (!alive()) return;
          var mountName = configured && configured.result && configured.result.name;
          if (mountName && typeof window.rememberBrain === 'function') window.rememberBrain(mountName);
          if (typeof window.loadBrains === 'function') await window.loadBrains().catch(function () {});
          if (typeof window.refreshStatus === 'function') await window.refreshStatus().catch(function () {});
          await refreshStateQuietly();
          step = 2;
          await saveStep(step, 'in_progress');
          render();
        } catch (error) {
          if (!alive()) return;
          showFeedback(statusEl, error.message || 'Could not configure this brain folder.', 'err');
        } finally {
          continueBtn.disabled = false;
        }
      });
    }

    /* ---- Step 2: AI model ------------------------------------------------ */
    function renderStep2(body, continueBtn) {
      var readonly = state.readonly;
      body.innerHTML =
        '<h2>How should okbrain reach an AI model?</h2>' +
        '<p class="setup-lead">Notes and search work without one. Ask and Work need one.</p>' +
        '<div class="setup-choices">' +
        '<div class="setup-choice' + (draft.aiMode === 'key' ? ' selected' : '') + '">' +
        '<label class="setup-radio"><input type="radio" name="ai-mode" value="key"' + (draft.aiMode === 'key' ? ' checked' : '') + '><span>Paste an API key</span></label>' +
        '<div class="setup-inline" id="setup-ai-key-fields">' +
        '<label class="field"><span>Provider</span><select id="setup-ai-provider">' +
        ['openai', 'anthropic', 'gemini', 'openrouter'].map(function (p) {
          return '<option value="' + p + '"' + (draft.aiProvider === p ? ' selected' : '') + '>' + esc(PROVIDER_LABELS[p]) + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>Key</span><input id="setup-ai-key" type="password" autocomplete="off" placeholder="Paste API key" value="' + esc(draft.aiKey) + '"></label>' +
        '<button type="button" id="setup-check-key">Check key</button>' +
        '</div><div id="setup-key-status" class="setup-feedback" role="status"></div></div>' +

        '<div class="setup-choice' + (draft.aiMode === 'plan' ? ' selected' : '') + '">' +
        '<div class="setup-choice-head">' +
        '<label class="setup-radio"><input type="radio" name="ai-mode" value="plan"' + (draft.aiMode === 'plan' ? ' checked' : '') + '><span>Use my ChatGPT plan</span></label>' +
        '<span class="muted">Sign in with your ChatGPT account</span></div>' +
        '<div class="setup-inline" id="setup-ai-plan-fields">' +
        '<button type="button" id="setup-plan-connect"' + (readonly ? ' disabled' : '') + '>' +
        (state.ai.planConnected ? 'Connected as ' + esc(state.ai.planAccount || 'ChatGPT') : 'Sign in with ChatGPT') + '</button>' +
        '</div><div id="setup-plan-status" class="setup-feedback" role="status"></div></div>' +

        '<div class="setup-choice' + (draft.aiMode === 'local' ? ' selected' : '') + '">' +
        '<div class="setup-choice-head">' +
        '<label class="setup-radio"><input type="radio" name="ai-mode" value="local"' + (draft.aiMode === 'local' ? ' checked' : '') + '><span>Use a local model</span></label>' +
        '<button type="button" class="small" id="setup-probe-local">Look for a local server</button></div>' +
        '<div id="setup-local-list" class="setup-inline"></div>' +
        '<div id="setup-local-status" class="setup-feedback" role="status"></div></div>' +

        '<div class="setup-choice' + (draft.aiMode === 'skip' ? ' selected' : '') + '">' +
        '<label class="setup-radio"><input type="radio" name="ai-mode" value="skip"' + (draft.aiMode === 'skip' ? ' checked' : '') + '><span>Skip for now</span></label>' +
        '</div></div>';

      var providerSelect = body.querySelector('#setup-ai-provider');
      var keyInput = body.querySelector('#setup-ai-key');
      var checkBtn = body.querySelector('#setup-check-key');
      var keyStatus = body.querySelector('#setup-key-status');
      var planBtn = body.querySelector('#setup-plan-connect');
      var planStatus = body.querySelector('#setup-plan-status');
      var probeBtn = body.querySelector('#setup-probe-local');
      var localList = body.querySelector('#setup-local-list');
      var localStatus = body.querySelector('#setup-local-status');

      if (draft.aiCheckMessage) showFeedback(keyStatus, draft.aiCheckMessage, draft.aiCheckOk ? 'ok' : 'err');
      if (state.ai.planConnected) showFeedback(planStatus, 'Connected as ' + (state.ai.planAccount || 'ChatGPT') + '.', 'ok');

      function syncAiChoice() {
        body.querySelectorAll('.setup-choice').forEach(function (card, idx) {
          var modes = ['key', 'plan', 'local', 'skip'];
          card.classList.toggle('selected', modes[idx] === draft.aiMode);
        });
      }

      body.querySelectorAll('input[name="ai-mode"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
          draft.aiMode = radio.value;
          syncAiChoice();
        });
      });

      providerSelect.addEventListener('change', function () {
        draft.aiProvider = providerSelect.value;
        draft.aiCheckMessage = '';
        showFeedback(keyStatus, '');
      });
      keyInput.addEventListener('input', function () {
        draft.aiKey = keyInput.value;
      });

      async function runKeyCheck() {
        checkBtn.disabled = true;
        showFeedback(keyStatus, 'Checking…');
        try {
          var res = await reqJson('/api/setup', {
            action: 'check-key',
            provider: providerSelect.value,
            key: keyInput.value.trim(),
          });
          if (!alive()) return;
          var outcome = res.result;
          draft.aiCheckOk = Boolean(outcome.ok);
          draft.aiCheckMessage = outcome.message;
          showFeedback(keyStatus, outcome.message, outcome.ok ? 'ok' : 'err', outcome.ok ? null : runKeyCheck);
        } catch (error) {
          if (!alive()) return;
          draft.aiCheckOk = false;
          draft.aiCheckMessage = error.message || 'Could not check this key.';
          showFeedback(keyStatus, draft.aiCheckMessage, 'err', runKeyCheck);
        } finally {
          checkBtn.disabled = false;
        }
      }
      checkBtn.addEventListener('click', runKeyCheck);

      planBtn.addEventListener('click', async function () {
        draft.aiMode = 'plan';
        var planRadio = body.querySelector('input[value="plan"]');
        if (planRadio) planRadio.checked = true;
        syncAiChoice();
        planBtn.disabled = true;
        showFeedback(planStatus, 'Opening ChatGPT sign-in…');
        try {
          var started = await reqJson('/api/plan/connect', {});
          var info = started && started.result;
          if (!alive() || step !== 2) {
            if (info && info.id) void reqJson('/api/plan/sign-in', { id: info.id, cancel: true }).catch(function () {});
            return;
          }
          if (info && info.url) window.open(info.url, '_blank', 'noopener,noreferrer');
          planStatus.className = 'setup-feedback';
          planStatus.replaceChildren();
          var link = document.createElement('a');
          if (info && info.url) {
            link.href = info.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = 'Continue with ChatGPT';
            planStatus.appendChild(link);
          } else {
            var hint = document.createElement('span');
            hint.textContent = 'Finish sign-in in the browser tab, then continue.';
            planStatus.appendChild(hint);
          }
          if (info && info.id) {
            var cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'small';
            cancelBtn.textContent = 'Cancel sign-in';
            cancelBtn.addEventListener('click', function () {
              cancelBtn.disabled = true;
              void reqJson('/api/plan/sign-in', { id: info.id, cancel: true }).catch(function () {});
            });
            planStatus.appendChild(cancelBtn);
            while (alive() && step === 2 && planStatus.isConnected) {
              await new Promise(function (resolve) { setTimeout(resolve, 1000); });
              if (!alive() || step !== 2 || !planStatus.isConnected) {
                void reqJson('/api/plan/sign-in', { id: info.id, cancel: true }).catch(function () {});
                return;
              }
              var check = await reqJson('/api/plan/sign-in', { id: info.id });
              var outcome = check && check.result;
              if (!outcome || outcome.state === 'pending') continue;
              if (outcome.state === 'done') {
                await refreshStateQuietly();
                if (!alive() || step !== 2 || !planBtn.isConnected) return;
                planBtn.textContent = 'Connected as ' + (state.ai.planAccount || 'ChatGPT');
                showFeedback(planStatus, 'Connected to your ChatGPT plan.', 'ok');
                return;
              }
              if (outcome.state === 'failed') {
                showFeedback(planStatus, outcome.error || 'ChatGPT sign-in failed.', 'err');
                return;
              }
              showFeedback(planStatus, 'Sign-in cancelled.');
              return;
            }
            void reqJson('/api/plan/sign-in', { id: info.id, cancel: true }).catch(function () {});
          }
        } catch (error) {
          if (alive() && planStatus.isConnected) {
            showFeedback(planStatus, error.message || 'Could not start ChatGPT sign-in.', 'err');
          }
        } finally {
          if (planBtn.isConnected) planBtn.disabled = readonly;
        }
      });

      function renderLocalServers() {
        localList.replaceChildren();
        if (!draft.localServers) return;
        if (!draft.localServers.length) {
          showFeedback(localStatus, 'No local server responded on Ollama, LM Studio, or llama.cpp ports.');
          return;
        }
        showFeedback(localStatus, 'Found ' + draft.localServers.length + (draft.localServers.length === 1 ? ' local server.' : ' local servers.'), 'ok');
        draft.localServers.forEach(function (srv) {
          var label = document.createElement('label');
          label.className = 'setup-radio';
          var radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'local-provider';
          radio.value = srv.provider;
          radio.checked = draft.localProvider === srv.provider || (!draft.localProvider && srv === draft.localServers[0]);
          if (radio.checked) draft.localProvider = srv.provider;
          radio.addEventListener('change', function () { draft.localProvider = srv.provider; });
          var text = document.createElement('span');
          text.textContent = srv.label + (srv.models.length ? ' (' + srv.models.length + ' models)' : '');
          label.append(radio, text);
          localList.appendChild(label);
        });
      }

      if (draft.localServers) renderLocalServers();
      probeBtn.addEventListener('click', async function () {
        draft.aiMode = 'local';
        var localRadio = body.querySelector('input[value="local"]');
        if (localRadio) localRadio.checked = true;
        syncAiChoice();
        probeBtn.disabled = true;
        showFeedback(localStatus, 'Checking…');
        try {
          var res = await reqJson('/api/setup', { action: 'probe-local' });
          if (!alive()) return;
          draft.localServers = res.result.servers || [];
          renderLocalServers();
        } catch (error) {
          if (!alive()) return;
          showFeedback(localStatus, error.message || 'Could not check local servers.', 'err');
        } finally {
          probeBtn.disabled = false;
        }
      });

      continueBtn.addEventListener('click', async function () {
        continueBtn.disabled = true;
        try {
          if (!readonly && draft.aiMode === 'key' && keyInput.value.trim()) {
            await reqJson('/api/provider-keys', { provider: providerSelect.value, key: keyInput.value.trim() });
            await reqJson('/api/op/init', { provider: providerSelect.value, 'no-default-bundle': true });
            draft.aiKey = '';
          } else if (!readonly && draft.aiMode === 'local' && draft.localProvider) {
            await reqJson('/api/op/init', { provider: draft.localProvider, 'no-default-bundle': true });
          }
          if (!alive()) return;
          await refreshStateQuietly();
          step = 3;
          await saveStep(step, 'in_progress');
          render();
        } catch (error) {
          if (!alive()) return;
          showFeedback(keyStatus, error.message || 'Could not save AI settings.', 'err');
        } finally {
          continueBtn.disabled = false;
        }
      });
    }

    /* ---- Step 3: GitHub (optional) --------------------------------------- */
    function renderStep3(body, continueBtn) {
      var readonly = state.readonly;
      body.innerHTML =
        '<h2>Connect GitHub (optional)</h2>' +
        '<p class="setup-lead">okbrain lists your repositories and opens pull requests for you. The agent never receives the token.</p>' +
        '<ol class="setup-steps-list">' +
        '<li><a class="link-button" href="' + GITHUB_TOKEN_URL + '" target="_blank" rel="noopener noreferrer">Open the GitHub token page</a></li>' +
        '<li>Choose &ldquo;Only select repositories&rdquo;, then set:' +
        '<dl class="setup-perms">' +
        '<dt>Contents</dt><dd>Read and write</dd>' +
        '<dt>Pull requests</dt><dd>Read and write</dd>' +
        '<dt>Metadata</dt><dd>Read (GitHub adds it)</dd>' +
        '<dt>Issues</dt><dd>Read (optional, for the issue list)</dd>' +
        '<dt>Workflows</dt><dd>Read and write (only for .github/workflows)</dd>' +
        '</dl></li>' +
        '<li><div class="row">' +
        '<label class="field" style="flex:1"><span>Paste the token</span>' +
        '<input id="setup-github-token" type="password" autocomplete="off" placeholder="github_pat_…" value="' + esc(draft.githubToken) + '"' + (readonly ? ' disabled' : '') + '></label>' +
        '<button type="button" id="setup-check-github"' + (readonly ? ' disabled' : '') + '>Check token</button>' +
        '</div><div id="setup-github-status" class="setup-feedback" role="status"></div></li>' +
        '</ol>';

      var tokenInput = body.querySelector('#setup-github-token');
      var checkBtn = body.querySelector('#setup-check-github');
      var statusEl = body.querySelector('#setup-github-status');

      if (draft.githubMessage) showFeedback(statusEl, draft.githubMessage, draft.githubOk ? 'ok' : 'err');
      tokenInput.addEventListener('input', function () { draft.githubToken = tokenInput.value; });

      async function checkAndSaveToken() {
        var raw = tokenInput.value.trim();
        if (!raw) {
          showFeedback(statusEl, 'Paste a fine-grained GitHub personal access token.', 'err');
          return false;
        }
        checkBtn.disabled = true;
        showFeedback(statusEl, 'Checking…');
        try {
          var res = await reqJson('/api/github-token', { action: 'save', token: raw });
          if (!alive()) return false;
          var info = res.result;
          draft.githubToken = '';
          tokenInput.value = '';
          draft.githubOk = true;
          draft.repos = info.repositories || null;
          draft.projectTab = 'github';
          draft.githubMessage = 'Signed in as @' + info.login + '. ' + info.repositoryCount +
            (info.repositoryCount === 1 ? ' repository.' : ' repositories.');
          showFeedback(statusEl, draft.githubMessage, 'ok');
          await refreshStateQuietly();
          return true;
        } catch (error) {
          if (!alive()) return false;
          draft.githubOk = false;
          draft.githubMessage = error.message || 'Could not verify this GitHub token.';
          showFeedback(statusEl, draft.githubMessage, 'err', checkAndSaveToken);
          return false;
        } finally {
          checkBtn.disabled = readonly;
        }
      }

      checkBtn.addEventListener('click', function () { void checkAndSaveToken(); });

      continueBtn.addEventListener('click', async function () {
        if (!readonly && tokenInput.value.trim()) {
          continueBtn.disabled = true;
          var ok = await checkAndSaveToken();
          continueBtn.disabled = false;
          if (!ok || !alive()) return;
        }
        step = 4;
        await saveStep(step, 'in_progress');
        render();
      });
    }

    /* ---- Step 4: Pick a first project (optional) ------------------------- */
    function renderStep4(body, continueBtn) {
      var readonly = state.readonly;
      body.innerHTML =
        '<h2>Pick a first project (optional)</h2>' +
        '<div class="setup-tabs" role="tablist" aria-label="Project source">' +
        '<button type="button" role="tab" data-tab="github" aria-selected="' + String(draft.projectTab === 'github') + '">From GitHub</button>' +
        '<button type="button" role="tab" data-tab="local" aria-selected="' + String(draft.projectTab === 'local') + '">Local folder</button>' +
        '</div>' +
        '<div id="setup-project-panel"></div>' +
        '<p class="muted">The agent asks for consent before its first task in this project.</p>' +
        '<div id="setup-step4-status" class="setup-feedback" role="status"></div>';

      var panel = body.querySelector('#setup-project-panel');
      var statusEl = body.querySelector('#setup-step4-status');

      body.querySelectorAll('[role="tab"]').forEach(function (tab) {
        tab.addEventListener('click', function () {
          draft.projectTab = tab.dataset.tab;
          body.querySelectorAll('[role="tab"]').forEach(function (btn) {
            btn.setAttribute('aria-selected', String(btn === tab));
          });
          renderProjectTab();
        });
      });

      async function loadBranches(repoFullName, selectEl) {
        try {
          var res = await reqJson('/api/github-token/branches?repo=' + encodeURIComponent(repoFullName));
          if (!alive() || !selectEl.isConnected) return;
          var list = (res.result && res.result.branches && res.result.branches.length) ? res.result.branches : [draft.selectedBranch || 'main'];
          draft.branches = list;
          selectEl.innerHTML = list.map(function (branch) {
            return '<option value="' + esc(branch) + '"' + (branch === draft.selectedBranch ? ' selected' : '') + '>' + esc(branch) + '</option>';
          }).join('');
        } catch (_) {}
      }

      function renderGitHubTab() {
        if (!state.github.connected) {
          panel.innerHTML =
            '<div class="setup-browser">' +
            '<p class="muted">Add a GitHub token to list your repositories, or paste a public repository URL.</p>' +
            '<div class="row"><button type="button" id="setup-goto-github">Add a GitHub token</button></div>' +
            '<label class="field"><span>Public repository URL</span>' +
            '<input id="setup-public-url" type="url" placeholder="https://github.com/owner/repo" value="' + esc(draft.publicUrl) + '"></label>' +
            '<label class="field"><span>Branch</span>' +
            '<input id="setup-public-branch" type="text" value="' + esc(draft.publicBranch) + '" placeholder="main"></label>' +
            '</div>';
          panel.querySelector('#setup-goto-github').addEventListener('click', function () {
            step = 3;
            render();
          });
          panel.querySelector('#setup-public-url').addEventListener('input', function (ev) { draft.publicUrl = ev.target.value.trim(); });
          panel.querySelector('#setup-public-branch').addEventListener('input', function (ev) { draft.publicBranch = ev.target.value.trim() || 'main'; });
          return;
        }

        panel.innerHTML =
          '<div class="setup-browser">' +
          '<input id="setup-repo-search" type="search" aria-label="Search your repositories" placeholder="Search your repositories" value="' + esc(draft.repoQuery) + '">' +
          '<div id="setup-repo-list" class="setup-repo-list"><p class="muted">Loading repositories…</p></div>' +
          '<label class="field"><span>Branch</span><select id="setup-repo-branch"><option value="' + esc(draft.selectedBranch) + '">' + esc(draft.selectedBranch) + '</option></select></label>' +
          '</div>';

        var searchInput = panel.querySelector('#setup-repo-search');
        var listEl = panel.querySelector('#setup-repo-list');
        var branchSelect = panel.querySelector('#setup-repo-branch');

        function drawRepos() {
          listEl.replaceChildren();
          var query = draft.repoQuery.toLowerCase();
          var rows = (draft.repos || []).filter(function (repo) {
            return !query || repo.fullName.toLowerCase().indexOf(query) !== -1;
          });
          if (!rows.length) {
            var empty = document.createElement('p');
            empty.className = 'muted';
            empty.textContent = 'No matching repositories.';
            listEl.appendChild(empty);
            return;
          }
          rows.forEach(function (repo) {
            var row = document.createElement('label');
            row.className = 'setup-folder-row';
            var main = document.createElement('span');
            main.className = 'setup-folder-main';
            var radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'setup-repo';
            radio.value = repo.fullName;
            radio.checked = draft.selectedRepo === repo.fullName;
            radio.addEventListener('change', function () {
              draft.selectedRepo = repo.fullName;
              draft.selectedBranch = repo.defaultBranch || 'main';
              branchSelect.innerHTML = '<option value="' + esc(draft.selectedBranch) + '">' + esc(draft.selectedBranch) + '</option>';
              void loadBranches(repo.fullName, branchSelect);
            });
            var nameSpan = document.createElement('span');
            nameSpan.textContent = repo.fullName;
            main.append(radio, nameSpan);
            var meta = document.createElement('span');
            meta.className = 'setup-folder-tag';
            meta.textContent = relativePushed(repo.pushedAt);
            row.append(main, meta);
            listEl.appendChild(row);
          });
        }

        searchInput.addEventListener('input', function () {
          draft.repoQuery = searchInput.value.trim();
          drawRepos();
        });
        branchSelect.addEventListener('change', function () {
          draft.selectedBranch = branchSelect.value;
        });

        if (draft.repos) {
          drawRepos();
        } else {
          void reqJson('/api/github-token/repos').then(function (res) {
            if (!alive() || !listEl.isConnected) return;
            draft.repos = (res.result && res.result.repositories) || [];
            drawRepos();
          }, function (error) {
            if (!alive() || !listEl.isConnected) return;
            listEl.innerHTML = '<p class="setup-feedback err">' + esc(error.message || 'Could not list repositories.') + '</p>';
          });
        }
      }

      function renderLocalTab() {
        panel.innerHTML =
          '<div id="setup-project-folders"></div>' +
          '<p class="setup-summary" id="setup-project-selected">' +
          (draft.localProjectPath ? 'Selected ' + esc(draft.localProjectPath) : 'Choose a local repository folder.') + '</p>';
        var host = panel.querySelector('#setup-project-folders');
        var selectedText = panel.querySelector('#setup-project-selected');
        void loadFolderBrowser(host, draft.localProjectPath || '', function (selectedPath, displayPath) {
          draft.localProjectPath = selectedPath;
          selectedText.textContent = 'Selected ' + displayPath;
        }, 'project');
      }

      function renderProjectTab() {
        if (draft.projectTab === 'github') renderGitHubTab();
        else renderLocalTab();
      }

      renderProjectTab();

      continueBtn.addEventListener('click', async function () {
        var hasSelection = draft.projectTab === 'github'
          ? Boolean(draft.selectedRepo || draft.publicUrl)
          : Boolean(draft.localProjectPath);
        if (readonly || !hasSelection) {
          step = 5;
          await saveStep(step, 'in_progress');
          render();
          return;
        }
        continueBtn.disabled = true;
        showFeedback(statusEl, draft.projectTab === 'github' ? 'Cloning repository and adding project…' : 'Adding project…');
        try {
          var payload = draft.projectTab === 'github'
            ? {
                action: 'project',
                source: 'github',
                repository: draft.selectedRepo || undefined,
                url: draft.publicUrl || undefined,
                branch: draft.selectedRepo ? draft.selectedBranch : draft.publicBranch,
              }
            : {
                action: 'project',
                source: 'local',
                workspace: draft.localProjectPath,
              };
          await reqJson('/api/setup', payload);
          if (!alive()) return;
          await refreshStateQuietly();
          step = 5;
          await saveStep(step, 'in_progress');
          render();
        } catch (error) {
          if (!alive()) return;
          showFeedback(statusEl, error.message || 'Could not add this project.', 'err');
        } finally {
          continueBtn.disabled = false;
        }
      });
    }

    /* ---- Step 5: You're ready -------------------------------------------- */
    function renderStep5(body) {
      var brainName = state.brain.name || 'your brain';
      var projectTitle = state.project.first ? state.project.first.title : '';
      var summaryParts = [
        'Brain ' + (state.brain.displayPath || '~/okbrain'),
        'AI ' + (state.ai.ready ? (PROVIDER_LABELS[state.ai.provider] || state.ai.provider || 'configured') : 'not set'),
        'GitHub ' + (state.github.connected ? '@' + (state.github.login || 'connected') : 'not connected'),
        'Project ' + (projectTitle || 'none yet'),
      ];

      body.innerHTML =
        '<h2>You&rsquo;re ready</h2>' +
        '<div class="setup-ready-cards">' +
        '<section class="setup-ready-card"><h3>Save a note</h3>' +
        '<p>Write a first note in ' + esc(brainName) + '.</p>' +
        '<div><button type="button" id="setup-done-note" class="primary">Save a note</button></div></section>' +
        '<section class="setup-ready-card"><h3>Start a coding task</h3>' +
        '<p>' + (projectTitle ? 'Ask the agent to change ' + esc(projectTitle) + '.' : 'Open Work to add a project and start a coding task.') + '</p>' +
        '<div><button type="button" id="setup-done-work">Start a coding task</button></div></section>' +
        '</div>' +
        '<p class="setup-summary">' + esc(summaryParts.join(' · ')) + '</p>' +
        '<p class="setup-summary">Change any of these in <a href="#settings/overview">Settings</a>. Run setup again from Settings → Overview.</p>';

      body.querySelector('#setup-done-note').addEventListener('click', async function () {
        await saveStep(5, 'completed');
        location.hash = '#home';
      });
      body.querySelector('#setup-done-work').addEventListener('click', async function () {
        await saveStep(5, 'completed');
        location.hash = state.project.first ? '#coding/' + encodeURIComponent(state.project.first.id) : '#coding';
      });
    }

    void loadState();
  }

  window.okbSetup = { mount: mount };
})();
