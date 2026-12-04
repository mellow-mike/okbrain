/* Setup (#setup): five screens with one decision each, Back and Skip on every
   step, and the progress saved on this computer after each one, so setup
   resumes after a restart, also in the Mac app, whose page storage does not
   last. Step 1 chooses the brain folder, step 2 an AI model, step 3 the
   per-user GitHub token, step 4 a first Work project, and step 5 says what is
   ready. It reuses POST /api/setup, the provider key store, the ChatGPT plan
   sign-in, the GitHub token routes, and the Coding API. shell.js loads this
   file the first time #setup opens. */
/* global get, api, headers, esc, errorBox, rememberBrain, loadBrains, refreshStatus, basename, okbIcon, Okb, GITHUB_TOKEN_PAGE, GITHUB_TOKEN_PERMISSIONS */
(function () {
  'use strict';

  var LABELS = ['Brain', 'AI model', 'GitHub', 'Project', 'Ready'];
  var PROVIDERS = [['openai', 'OpenAI'], ['anthropic', 'Anthropic'], ['gemini', 'Gemini'], ['openrouter', 'OpenRouter']];
  var LOCAL = ['ollama', 'lmstudio', 'llamacpp', 'local'];
  var CHECKS = {
    ready: 'The key works.',
    denied: 'The provider refused this key. Check that you copied all of it.',
    'model-unavailable': 'okbrain found no model it can use with this provider.',
    'rate-limited': 'The key works, but the provider is limiting requests right now.',
    unreachable: 'okbrain could not reach the provider. Check your connection.',
    'timed-out': 'The provider took too long to answer.',
    redirected: 'The provider answered in an unexpected way.',
    'invalid-response': 'The provider answered in an unexpected way.',
    'provider-error': 'The provider reported an error. Try again in a moment.',
  };

  async function send(path, body) {
    var res = await fetch(path, { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data.result;
  }
  function progress(step, finished) {
    return send('/api/setup', finished ? { action: 'progress', step: step, finished: true } : { action: 'progress', step: step });
  }
  /** The Mac app's bridge: it shows its folder panel, or reopens the app on a folder. */
  function bridge(message) {
    var handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.okbrain;
    if (!handler) return false;
    handler.postMessage(message);
    return true;
  }
  function checked(form, name) {
    var input = form.querySelector('input[name="' + name + '"]:checked');
    return input ? input.value : '';
  }
  function same(a, b) { return String(a).replace(/[\\/]+$/, '') === String(b).replace(/[\\/]+$/, ''); }
  function tilde(path, home) {
    if (!home || !path) return path || '';
    if (path === home) return '~';
    return path.indexOf(home) === 0 && /[\\/]/.test(path.charAt(home.length)) ? '~' + path.slice(home.length) : path;
  }
  function ago(iso) {
    var at = Date.parse(iso || '');
    if (!at) return '';
    var minutes = Math.max(1, Math.round((Date.now() - at) / 60000));
    if (minutes < 60) return 'pushed ' + minutes + ' min ago';
    var hours = Math.round(minutes / 60);
    return hours < 48 ? 'pushed ' + hours + ' h ago' : 'pushed ' + Math.round(hours / 24) + ' d ago';
  }
  function providerLabel(id) {
    var known = PROVIDERS.find(function (p) { return p[0] === id; });
    return known ? known[1] : { ollama: 'Ollama', lmstudio: 'LM Studio', llamacpp: 'llama.cpp', local: 'Ollama' }[id] || id;
  }
  function choice(group, value, title, detail, selected, extra) {
    var id = 'setup-' + group + '-' + value;
    return '<div class="setup-choice"><input type="radio" name="' + group + '" id="' + id + '" value="' + value + '"' +
      (value === selected ? ' checked' : '') + '><label for="' + id + '"><strong>' + esc(title) + '</strong>' +
      (detail ? '<small>' + esc(detail) + '</small>' : '') + '</label>' + (extra || '') + '</div>';
  }

  /**
   * A browser has no folder panel for a local path, so setup lists folders
   * through the server, inline at the end of `options.into`. Resolves with the
   * chosen path, or null on Cancel or Esc. Opening another picker, or another
   * step, cancels this one.
   */
  var openPicker = null;
  function closePicker(value) {
    if (!openPicker) return;
    var picker = openPicker;
    openPicker = null;
    var hadFocus = picker.section.contains(document.activeElement);
    picker.section.remove();
    if (hadFocus) {
      var back = picker.opener && picker.opener.isConnected && !picker.opener.disabled ? picker.opener : picker.heading;
      if (back && back.isConnected) back.focus();
    }
    picker.resolve(value);
  }
  function pickFolder(options) {
    closePicker(null);
    return new Promise(function (resolve) {
      var section = document.createElement('section');
      section.className = 'setup-picker stack';
      section.setAttribute('aria-labelledby', 'setup-picker-title');
      section.innerHTML = '<h2 id="setup-picker-title">' + esc(options.title) + '</h2>' +
        '<div class="row"><label class="field" style="flex:1"><span>Folder</span>' +
        '<input name="picker-path" autocomplete="off" spellcheck="false" maxlength="4096"></label><button type="button" data-show>Show</button></div>' +
        '<div class="row"><button type="button" class="small" data-up>' + okbIcon('back') + 'Up</button>' +
        '<button type="button" class="small" data-home>' + okbIcon('home') + 'Home</button></div>' +
        '<ul class="setup-folders" aria-label="Folders"></ul><p class="muted" role="status"></p>' +
        '<div class="row setup-picker-actions"><button type="button" data-cancel>Cancel</button>' +
        '<button type="button" data-choose>Choose this folder</button></div>';
      var form = options.into.closest('form');
      openPicker = { section: section, resolve: resolve, opener: document.activeElement, heading: form && form.querySelector('h1') };
      options.into.appendChild(section);
      var input = section.querySelector('input');
      var list = section.querySelector('.setup-folders');
      var status = section.querySelector('[role="status"]');
      var parent = null;
      var home = '';
      async function show(path, focusList) {
        status.textContent = 'Loading folders…';
        try {
          var result = (await get('/api/setup/folders' + (path ? '?path=' + encodeURIComponent(path) : ''))).result;
          if (!section.isConnected) return;
          input.value = result.path;
          parent = result.parent;
          home = result.home;
          list.innerHTML = result.folders.map(function (folder) {
            return '<li><button type="button" data-path="' + esc(folder.path) + '">' + okbIcon('folder') + '<span>' + esc(folder.name) + '</span>' +
              (folder.brain ? '<small>brain</small>' : '') + '</button></li>';
          }).join('');
          status.textContent = (result.brain ? 'This folder is a brain. ' : '') + (result.folders.length
            ? result.folders.length + (result.folders.length === 1 ? ' folder' : ' folders') + (result.truncated ? ', the first 500 shown.' : '.')
            : 'No folders inside.');
          if (focusList) (list.querySelector('button') || input).focus();
        } catch (error) {
          if (!section.isConnected) return;
          list.innerHTML = '';
          input.value = path;
          status.textContent = options.allowNew && /not found/i.test(error.message)
            ? 'This folder does not exist yet. okbrain creates it when you choose it.' : error.message;
        }
      }
      list.addEventListener('click', function (event) {
        var button = event.target.closest('[data-path]');
        if (button) void show(button.getAttribute('data-path'), true);
      });
      section.querySelector('[data-up]').addEventListener('click', function () { if (parent) void show(parent, false); });
      section.querySelector('[data-home]').addEventListener('click', function () { void show(home, false); });
      section.querySelector('[data-show]').addEventListener('click', function () { void show(input.value.trim(), false); });
      section.querySelector('[data-cancel]').addEventListener('click', function () { closePicker(null); });
      section.querySelector('[data-choose]').addEventListener('click', function () { closePicker(input.value.trim() || null); });
      input.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        void show(input.value.trim(), false);
      });
      section.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closePicker(null);
      });
      input.focus();
      void show(options.start || '', false);
    });
  }

  function mount(view, arg, isStale) {
    var root = document.createElement('div');
    root.className = 'setup';
    view.replaceChildren(root);
    var s = { status: null, step: 1, picks: {}, project: null, checked: null, repos: null };
    function gone() { return isStale() || !root.isConnected; }
    async function refresh() { s.status = (await get('/api/setup')).result; }

    async function start() {
      root.innerHTML = '<p class="view-loading" role="status">Checking…</p>';
      try { await refresh(); } catch (error) {
        if (gone()) return;
        root.innerHTML = '<div class="stack setup-step"><h1 tabindex="-1">Setup could not start</h1>' + errorBox(error) +
          '<div class="row"><button type="button" class="primary" data-retry>Retry now</button><a class="link-button" href="#home">Close setup</a></div></div>';
        root.querySelector('[data-retry]').addEventListener('click', start);
        root.querySelector('h1').focus();
        return;
      }
      if (gone()) return;
      if (s.status.brain.readonly) {
        root.innerHTML = '<div class="stack setup-step"><h1 tabindex="-1">This brain is read-only</h1>' +
          '<p>Setup cannot save its choices from a read-only brain. Open a writable brain, then run setup again.</p>' +
          '<div class="row"><a class="link-button primary" href="#home">Close setup</a></div></div>';
        root.querySelector('h1').focus();
        return;
      }
      // `#setup/<step>` opens that step; plain `#setup` resumes, or starts over once setup has finished.
      var asked = /^[1-5]$/.test(arg || '') ? Number(arg) : 0;
      show(asked || (s.status.progress.finished ? 1 : s.status.progress.step));
    }

    async function move(step) {
      if (step < 1 || step > 5) return;
      try { await progress(step, step === 5); } catch (error) { /* Resuming is a convenience; the step still opens. */ }
      try { await refresh(); } catch (error) { /* Keep the last report. */ }
      if (!gone()) show(step);
    }

    /** Render `step`, then focus the heading, or the control `focus` selects. */
    function show(step, focus) {
      closePicker(null);
      s.step = step;
      if (location.hash !== '#setup/' + step) history.replaceState(null, '', '#setup/' + step);
      root.innerHTML =
        '<header class="setup-head"><strong>okbrain setup</strong><span class="setup-count">' + step + ' of 5</span>' +
        '<ol class="setup-dots" aria-label="Setup progress">' + LABELS.map(function (label, i) {
          var at = i + 1;
          return '<li' + (at < step ? ' class="done"' : '') + (at === step ? ' aria-current="step"' : '') + '><span class="visually-hidden">' +
            label + (at < step ? ', done' : at === step ? ', current step' : '') + '</span></li>';
        }).join('') + '</ol>' +
        '<a class="icon-button setup-close" href="#home" aria-label="Close setup" title="Close setup">' + okbIcon('close') + '</a></header>' +
        '<form class="setup-step" novalidate><h1 tabindex="-1"></h1><p class="setup-lede"></p><div class="setup-body"></div>' +
        '<p class="setup-message" role="status"></p><footer class="setup-foot">' +
        '<button type="button" data-back' + (step === 1 ? ' disabled' : '') + '>Back</button><button type="button" data-skip>' + (step < 5 ? 'Skip' : 'Done') + '</button>' +
        (step < 5 ? '<button type="submit" class="primary" data-continue>Continue</button>' : '') + '</footer></form>';
      var form = root.querySelector('form');
      var ui = {
        form: form, heading: form.querySelector('h1'), lede: form.querySelector('.setup-lede'), body: form.querySelector('.setup-body'),
        message: form.querySelector('.setup-message'), next: form.querySelector('[data-continue]'),
        say: function (text) { ui.message.textContent = text; },
        working: function (verb) { Okb.working(ui.message, verb); },
      };
      var current = [brainStep, aiStep, githubStep, projectStep, readyStep][step - 1](ui);
      if (!ui.lede.textContent) ui.lede.hidden = true;
      var buttons = form.querySelectorAll('.setup-foot button');
      var busy = false;
      function hold(on) {
        busy = on;
        buttons.forEach(function (button) { button.disabled = on || (button.hasAttribute('data-back') && step === 1) || button.dataset.off === 'true'; });
      }
      form.querySelector('[data-back]').addEventListener('click', function () { if (!busy) void move(step - 1); });
      form.querySelector('[data-skip]').addEventListener('click', function () {
        if (busy) return;
        if (step === 5) location.hash = '#home';
        else void move(step + 1);
      });
      form.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy || !ui.next || ui.next.disabled) return;
        hold(true);
        try {
          if (await current.next()) { await move(step + 1); return; }
        } catch (error) {
          if (!gone()) ui.message.innerHTML = errorBox(error);
        }
        if (!gone()) hold(false);
      });
      ((focus && root.querySelector(focus)) || ui.heading).focus();
    }

    // ---- 1: brain --------------------------------------------------------------------
    function brainStep(ui) {
      var b = s.status.brain;
      var desktop = s.status.desktop;
      var home = b.suggested.path.replace(/[\\/]okbrain$/, '');
      ui.heading.textContent = 'Where should your notes live?';
      ui.lede.textContent = 'A brain is a folder of Markdown files you can open in any editor.';
      var choices = [];
      if (b.brain || b.empty || desktop)
        choices.push({ value: 'keep', title: b.brain ? 'Keep using this brain' : b.empty ? 'Create a new brain in this folder' : 'Use this folder as a brain', path: b.path });
      var blocked = !b.suggested.served && !b.suggested.brain && b.suggested.exists && !b.suggested.empty && !s.picks.create;
      if (!b.suggested.served) {
        if (b.suggested.brain) choices.push({ value: 'suggested', title: 'Open the brain in ' + tilde(b.suggested.path, home), path: b.suggested.path });
        else choices.push({ value: 'create', change: true, path: blocked ? '' : s.picks.create || b.suggested.path,
          title: blocked ? 'Create a new brain in a folder you choose' : 'Create a new brain in ' + tilde(s.picks.create || b.suggested.path, home) });
      }
      choices.push({ value: 'open', title: 'Open a brain folder I already have…', path: s.picks.open || '', change: !!s.picks.open && !desktop });
      var values = choices.map(function (c) { return c.value; });
      var selected = values.indexOf(s.picks.brain) >= 0 ? s.picks.brain : b.brain ? 'keep' : values.indexOf('create') >= 0 ? 'create' : values[0];
      ui.body.innerHTML = '<fieldset class="setup-choices"><legend class="visually-hidden">Brain folder</legend>' + choices.map(function (c) {
        return choice('brain', c.value, c.title, c.path, selected,
          c.change ? '<button type="button" class="small" data-change="' + c.value + '">Change…</button>' : '');
      }).join('') + '</fieldset>' + (b.brain && b.isDefault ? '' : '<p class="muted">The folder you choose also becomes the brain the okb command opens.</p>');

      async function pick(which) {
        s.picks.brain = which;
        if (desktop) {
          if (!bridge({ action: 'choose-brain' })) ui.say('Use File → Open Brain Folder… in the okbrain menu.');
          return null;
        }
        var picked = await pickFolder({ title: which === 'create' ? 'Choose where to create the brain' : 'Choose a brain folder',
          start: which === 'create' ? home : s.picks.open || home, allowNew: which === 'create', into: ui.body });
        if (!picked || gone()) return null;
        s.picks[which] = picked;
        return picked;
      }
      ui.body.addEventListener('click', async function (event) {
        var button = event.target.closest('[data-change]');
        var which = button && button.getAttribute('data-change');
        if (which && await pick(which) && !gone()) show(1, '[data-change="' + which + '"]');
      });

      return { next: async function () {
        var value = checked(ui.form, 'brain');
        s.picks.brain = value;
        if ((value === 'open' && (desktop || !s.picks.open)) || (value === 'create' && blocked)) {
          if (!await pick(value) || gone()) return false;
          if (desktop) return false;
        }
        var body = { action: 'brain', choice: value === 'suggested' ? 'open' : value };
        if (value === 'create') body.path = s.picks.create || b.suggested.path;
        if (value === 'open') body.path = s.picks.open;
        if (value === 'suggested') body.path = b.suggested.path;
        ui.working(value === 'create' || (value === 'keep' && b.empty) ? 'creating the brain' : 'opening the brain');
        var result = await send('/api/setup', body);
        if (gone()) return false;
        if (desktop) {
          if (!same(result.bundle, b.path)) {
            await progress(2);
            if (bridge({ action: 'open-brain', path: result.bundle, page: 'setup/2' })) ui.say('Opening ' + result.bundle + '…');
            else ui.say('Saved. Restart okbrain to open ' + result.bundle + '.');
            return false;
          }
        } else if (value !== 'keep') {
          rememberBrain(result.brain || '');
          await loadBrains().catch(function () {});
          await refreshStatus();
        }
        return true;
      } };
    }

    // ---- 2: AI model ---------------------------------------------------------------
    function aiStep(ui) {
      var ai = s.status.ai;
      var keys = ai.keys || [];
      function hasKey(provider) { return keys.some(function (k) { return k.provider === provider && (k.saved || k.environment); }); }
      var plan = ai.plan;
      var planConnected = !!(plan && plan.connected);
      ui.heading.textContent = 'How should okbrain reach an AI model?';
      ui.lede.textContent = 'Notes and search work without one. Ask and Work need one.';
      var selected = s.picks.ai || (planConnected ? 'plan' : LOCAL.indexOf(ai.chat.provider) >= 0 ? 'local' : 'key');
      var keyed = PROVIDERS.find(function (p) { return p[0] === ai.chat.provider; }) || PROVIDERS.find(function (p) { return hasKey(p[0]); }) || PROVIDERS[0];
      ui.body.innerHTML = '<fieldset class="setup-choices"><legend class="visually-hidden">AI model</legend>' +
        choice('ai', 'key', 'Paste an API key', '', selected,
          '<div class="setup-detail"><div class="row"><label class="field"><span>Provider</span><select name="provider">' + PROVIDERS.map(function (p) {
            return '<option value="' + p[0] + '"' + (p[0] === keyed[0] ? ' selected' : '') + '>' + p[1] + '</option>';
          }).join('') + '</select></label><label class="field" style="flex:1"><span>API key</span>' +
          '<input name="key" type="password" autocomplete="off" spellcheck="false" maxlength="4096"></label>' +
          '<button type="button" data-check>Check key</button></div><p data-key-result role="status"></p></div>') +
        (plan ? choice('ai', 'plan', 'Use my ChatGPT plan', planConnected ? 'Connected as ' + (plan.account || 'your account') : 'Sign in with your ChatGPT account', selected,
          '<div class="setup-detail"><div class="row"><button type="button" data-plan>' + (planConnected ? 'Sign in with another account' : 'Sign in with ChatGPT') +
          '</button></div><div data-plan-result role="status"></div></div>') : '') +
        choice('ai', 'local', 'Use a local model', 'Ollama, LM Studio, or llama.cpp on this computer', selected,
          '<div class="setup-detail"><div class="row"><button type="button" data-find>Look for a local server</button></div><div data-local role="status"></div></div>') +
        choice('ai', 'skip', 'Skip for now', '', selected) + '</fieldset>';
      var form = ui.form;
      var keyResult = ui.body.querySelector('[data-key-result]');
      var checkButton = ui.body.querySelector('[data-check]');
      function keyHint() {
        keyResult.textContent = hasKey(form.elements.provider.value) ? 'A key for ' + providerLabel(form.elements.provider.value) +
          ' is already saved. Leave the field empty to keep it.' : '';
      }
      keyHint();
      form.elements.provider.addEventListener('change', function () { s.checked = null; checkButton.textContent = 'Check key'; keyHint(); });
      form.elements.key.addEventListener('input', function () { s.checked = null; checkButton.textContent = 'Check key'; });

      async function check() {
        var provider = form.elements.provider.value;
        var key = form.elements.key.value.trim();
        if (!key) { keyResult.textContent = 'Paste a key first.'; return null; }
        Okb.working(keyResult, 'checking');
        var outcome = await send('/api/setup', { action: 'check-key', provider: provider, key: key });
        if (gone()) return null;
        var works = outcome.code === 'ready' || outcome.code === 'rate-limited';
        keyResult.innerHTML = (works ? okbIcon('check') + ' ' : '') + esc(CHECKS[outcome.code] || CHECKS['invalid-response']) +
          (outcome.code === 'ready' && outcome.model ? ' okbrain will use ' + esc(outcome.model) + '.' : '');
        checkButton.textContent = works ? 'Check key' : 'Check again';
        s.checked = { provider: provider, key: key, code: outcome.code };
        return s.checked;
      }
      checkButton.addEventListener('click', function () {
        checkButton.disabled = true;
        check().catch(function (error) { if (!gone()) keyResult.innerHTML = errorBox(error); })
          .finally(function () { checkButton.disabled = false; });
      });

      var planButton = ui.body.querySelector('[data-plan]');
      if (planButton) planButton.addEventListener('click', async function () {
        var out = ui.body.querySelector('[data-plan-result]');
        planButton.disabled = true;
        out.textContent = 'Preparing sign-in…';
        var pending = null;
        try {
          pending = await send('/api/plan/connect', {});
          out.innerHTML = '<div class="row"><a class="link-button primary" href="' + esc(pending.url) + '" target="_blank" rel="noopener noreferrer">Continue with ChatGPT</a>' +
            '<button type="button" class="small" data-cancel>Cancel sign-in</button></div><p class="muted">Waiting for ChatGPT…</p>';
          var cancelled = false;
          out.querySelector('[data-cancel]').addEventListener('click', function () { cancelled = true; });
          while (!gone() && !cancelled) {
            await new Promise(function (resolve) { setTimeout(resolve, 1000); });
            var result = await send('/api/plan/sign-in', { id: pending.id });
            if (result.state === 'pending') continue;
            if (result.state === 'failed') throw new Error(result.error);
            pending = null;
            if (result.state === 'done') {
              planConnected = true;
              out.innerHTML = okbIcon('check') + ' ChatGPT plan connected.';
              form.querySelector('#setup-ai-plan').checked = true;
            } else out.textContent = 'Sign-in cancelled.';
            return;
          }
          if (pending) await send('/api/plan/sign-in', { id: pending.id, cancel: true });
          if (!gone()) out.textContent = 'Sign-in cancelled.';
        } catch (error) {
          if (!gone()) out.innerHTML = errorBox(error);
        } finally { planButton.disabled = false; }
      });

      var findButton = ui.body.querySelector('[data-find]');
      findButton.addEventListener('click', async function () {
        var out = ui.body.querySelector('[data-local]');
        findButton.disabled = true;
        Okb.working(out, 'looking');
        try {
          var servers = await send('/api/setup', { action: 'find-local' });
          if (gone()) return;
          out.innerHTML = servers.length ? '<label class="field"><span>Model</span><select name="local">' + servers.map(function (server) {
            return (server.models.length ? server.models : ['']).map(function (model) {
              return '<option value="' + esc(server.provider + '|' + model) + '">' + esc(server.label + (model ? ' · ' + model : '')) + '</option>';
            }).join('');
          }).join('') + '</select></label>' : '<p>No local server answered on its usual port. Start Ollama, LM Studio, or llama.cpp, then look again.</p>';
          findButton.textContent = 'Look again';
        } catch (error) {
          if (!gone()) out.innerHTML = errorBox(error);
        } finally { findButton.disabled = false; }
      });

      return { next: async function () {
        var value = checked(form, 'ai');
        s.picks.ai = value;
        if (value === 'skip') return true;
        if (value === 'plan') {
          if (planConnected) return true;
          ui.say('Sign in with ChatGPT first, or choose another option.');
          return false;
        }
        if (value === 'local') {
          var local = form.elements.local ? form.elements.local.value : '';
          if (!local) { ui.say('Look for a local server first, or choose another option.'); return false; }
          var split = local.indexOf('|');
          var params = { provider: local.slice(0, split), 'no-default-bundle': true };
          if (local.slice(split + 1)) params.model = local.slice(split + 1);
          ui.working('saving');
          await api('init', params);
          return true;
        }
        var provider = form.elements.provider.value;
        var key = form.elements.key.value.trim();
        if (!key) {
          if (!hasKey(provider)) { ui.say('Paste an API key, or choose Skip.'); return false; }
          ui.working('saving');
          await api('init', { provider: provider, 'no-default-bundle': true });
          return true;
        }
        var outcome = s.checked && s.checked.provider === provider && s.checked.key === key ? s.checked : await check();
        if (!outcome || (outcome.code !== 'ready' && outcome.code !== 'rate-limited')) {
          if (outcome) ui.say('Check the key again, or choose Skip.');
          return false;
        }
        ui.working('saving the key');
        await send('/api/provider-keys', { provider: provider, key: key });
        await api('init', { provider: provider, 'no-default-bundle': true });
        form.elements.key.value = '';
        s.checked = null;
        return true;
      } };
    }

    // ---- 3: GitHub -------------------------------------------------------------------
    function githubStep(ui) {
      var account = s.status.github;
      ui.heading.textContent = 'Connect GitHub (optional)';
      ui.lede.textContent = 'okbrain lists your repositories and opens pull requests for you. The agent never receives the token.';
      ui.body.innerHTML = (account && account.saved ? '<p class="setup-done">' + okbIcon('check') + ' Signed in as <strong>@' + esc(account.login) + '</strong>.</p>' : '') +
        '<ol class="setup-instructions"><li><a class="link-button" href="' + GITHUB_TOKEN_PAGE + '" target="_blank" rel="noopener noreferrer">Open the GitHub token page</a></li>' +
        '<li>Choose <strong>Only select repositories</strong>, then set:' + GITHUB_TOKEN_PERMISSIONS + '</li>' +
        '<li><div class="row"><label class="field" style="flex:1"><span>' + (account && account.saved ? 'Paste a new token to replace it' : 'Paste the token') + '</span>' +
        '<input name="token" type="password" autocomplete="off" spellcheck="false" maxlength="512" placeholder="github_pat_…"></label>' +
        '<button type="button" data-check>Check token</button></div><p data-token-result role="status"></p></li></ol>';
      var input = ui.form.elements.token;
      var result = ui.body.querySelector('[data-token-result]');
      var button = ui.body.querySelector('[data-check]');
      async function save() {
        if (!input.value.trim()) { result.textContent = 'Paste a token first.'; return false; }
        Okb.working(result, 'checking with GitHub');
        try {
          var saved = await send('/api/github/account', { token: input.value });
          if (gone()) return false;
          input.value = '';
          s.status.github = { saved: true, login: saved.login };
          s.repos = null;
          result.innerHTML = okbIcon('check') + ' Signed in as <strong>@' + esc(saved.login) + '</strong>. ' + saved.repositories +
            (saved.repositories === 1 ? ' repository.' : ' repositories.');
          return true;
        } catch (error) {
          if (!gone()) { result.innerHTML = errorBox(error); button.textContent = 'Check again'; }
          return false;
        }
      }
      button.addEventListener('click', function () {
        button.disabled = true;
        save().finally(function () { button.disabled = false; });
      });
      return { next: function () { return input.value.trim() ? save() : true; } };
    }

    // ---- 4: first project ------------------------------------------------------------
    function projectStep(ui) {
      var projects = s.status.projects;
      var defaults = projects.defaults;
      ui.heading.textContent = 'Pick a first project (optional)';
      ui.lede.textContent = 'Work runs the coding agent in an isolated copy of a project and holds every change for your review.';
      if (projects.count === null || !defaults) {
        ui.body.innerHTML = projects.count === null ? '<p>Work is not available on this server. Choose Skip.</p>'
          : '<p>Work needs a model from OpenAI, Anthropic, Gemini, or OpenRouter. Go back to add a key, or choose Skip.</p>';
        ui.next.disabled = true;
        ui.next.dataset.off = 'true';
        return { next: function () { return false; } };
      }
      var source = s.picks.source || (s.status.github && s.status.github.saved ? 'github' : 'local');
      ui.body.innerHTML = (projects.count ? '<p class="muted">You have ' + projects.count + (projects.count === 1 ? ' project' : ' projects') +
          '. Add another, or choose Skip.</p>' : '') +
        '<fieldset class="setup-tabs"><legend class="visually-hidden">Project source</legend>' +
        '<label><input type="radio" name="source" value="github"' + (source === 'github' ? ' checked' : '') + '>From GitHub</label>' +
        '<label><input type="radio" name="source" value="local"' + (source === 'local' ? ' checked' : '') + '>Local folder</label></fieldset>' +
        '<div class="stack" data-source></div><p class="muted">The agent asks for consent before its first task in this project. It starts with ' +
        esc(providerLabel(defaults.provider)) + ' · ' + esc(defaults.model) + '.</p>';
      var panel = ui.body.querySelector('[data-source]');

      function drawRepos(list, filter) {
        var query = filter.trim().toLowerCase();
        var rows = s.repos.filter(function (repo) { return !query || repo.repository.toLowerCase().indexOf(query) >= 0; });
        list.innerHTML = rows.length ? rows.slice(0, 50).map(function (repo) {
          var id = 'setup-repo-' + repo.repository.replace(/[^a-zA-Z0-9_-]/g, '-');
          return '<div class="setup-repo"><input type="radio" name="repository" id="' + id + '" value="' + esc(repo.repository) + '"' +
            (repo.repository === s.picks.repository ? ' checked' : '') + '><label for="' + id + '">' + esc(repo.repository) + '<small>' +
            esc([ago(repo.pushedAt), repo.private ? 'private' : ''].filter(Boolean).join(' · ')) + '</small></label></div>';
        }).join('') : '<p class="muted">No repository matches.</p>';
      }
      async function branches(repository) {
        var select = ui.form.elements.branch;
        select.disabled = true;
        select.innerHTML = '<option value="">Loading branches…</option>';
        try {
          var names = (await get('/api/github/branches?repository=' + encodeURIComponent(repository))).result;
          if (gone() || s.picks.repository !== repository) return;
          var preferred = (s.repos.find(function (repo) { return repo.repository === repository; }) || {}).defaultBranch;
          select.innerHTML = names.map(function (name) {
            return '<option value="' + esc(name) + '"' + (name === preferred ? ' selected' : '') + '>' + esc(name) + '</option>';
          }).join('');
          select.disabled = !names.length;
        } catch (error) {
          if (!gone()) { select.innerHTML = '<option value="">No branches</option>'; ui.message.innerHTML = errorBox(error); }
        }
      }
      async function github() {
        if (!s.status.github || !s.status.github.saved) {
          panel.innerHTML = '<p>Add a GitHub token to pick one of your repositories.</p><div class="row"><button type="button" data-token>Add a GitHub token</button></div>';
          panel.querySelector('[data-token]').addEventListener('click', function () { void move(3); });
          return;
        }
        panel.innerHTML = '<label class="field"><span>Search your repositories</span><input type="search" name="filter" autocomplete="off"></label>' +
          '<div class="setup-repos" role="radiogroup" aria-label="Repositories"><p class="view-loading" role="status">Loading repositories…</p></div>' +
          '<label class="field"><span>Branch</span><select name="branch" disabled><option value="">Choose a repository first</option></select></label>';
        var list = panel.querySelector('.setup-repos');
        try {
          if (!s.repos) s.repos = (await get('/api/github/repositories')).result;
        } catch (error) {
          if (!gone()) list.innerHTML = errorBox(error);
          return;
        }
        if (gone() || !list.isConnected) return;
        drawRepos(list, '');
        ui.form.elements.filter.addEventListener('input', function (event) { drawRepos(list, event.target.value); });
        list.addEventListener('change', function (event) {
          if (event.target.name !== 'repository') return;
          s.picks.repository = event.target.value;
          void branches(event.target.value);
        });
        if (s.picks.repository && list.querySelector('input:checked')) void branches(s.picks.repository);
      }
      function local() {
        panel.innerHTML = '<div class="row"><code class="setup-path">' + esc(s.picks.local || 'No folder chosen yet.') + '</code>' +
          '<button type="button" data-pick>Choose a folder…</button></div>';
        panel.querySelector('[data-pick]').addEventListener('click', async function () {
          var picked = await pickFolder({ title: 'Choose the project folder', start: s.picks.local || '', allowNew: false, into: panel });
          if (picked && !gone()) { s.picks.local = picked; local(); panel.querySelector('[data-pick]').focus(); }
        });
      }
      function paint() {
        s.picks.source = checked(ui.form, 'source');
        ui.message.textContent = '';
        if (s.picks.source === 'github') void github(); else local();
      }
      ui.body.querySelector('.setup-tabs').addEventListener('change', paint);
      paint();

      return { next: async function () {
        var title;
        var workspace;
        if (s.picks.source === 'github') {
          var repository = checked(ui.form, 'repository');
          var branch = ui.form.elements.branch ? ui.form.elements.branch.value : '';
          if (!repository || !branch) { ui.say('Choose a repository and a branch, or choose Skip.'); return false; }
          ui.working('cloning ' + repository);
          var checkout = await send('/api/coding/github-checkouts', { url: 'https://github.com/' + repository, branch: branch, approved: true, account: 'saved' });
          workspace = checkout.workspace;
          title = repository.split('/')[1];
        } else {
          if (!s.picks.local) { ui.say('Choose a folder, or choose Skip.'); return false; }
          workspace = s.picks.local;
          title = basename(workspace) || 'Project';
        }
        ui.working('adding the project');
        var project = await send('/api/coding/projects', { title: title.slice(0, 128), workspace: workspace, scopes: ['.'],
          provider: defaults.provider, model: defaults.model });
        s.project = { id: project.id, title: project.title || title };
        return true;
      } };
    }

    // ---- 5: ready --------------------------------------------------------------------
    function readyStep(ui) {
      var st = s.status;
      var home = st.brain.suggested.path.replace(/[\\/]okbrain$/, '');
      var brainName = st.brain.name || basename(st.brain.path) || 'your brain';
      var aiText = st.ai.chat.provider ? providerLabel(st.ai.chat.provider) : st.ai.plan && st.ai.plan.connected ? 'ChatGPT plan' : 'not set';
      var project = s.project;
      ui.heading.textContent = 'You’re ready';
      ui.body.innerHTML = '<div class="setup-cards">' +
        '<section class="setup-card"><h2>Save a note</h2><p>Write a first note in ' + esc(brainName) + '.</p>' +
        '<a class="link-button primary" href="#edit">Save a note</a></section>' +
        '<section class="setup-card"><h2>Start a coding task</h2><p>' + (project ? 'Ask the agent to change ' + esc(project.title) + '.'
          : 'Open Work, add a project, and ask the agent for a change.') + '</p>' +
        '<a class="link-button" href="' + (project ? '#coding/' + encodeURIComponent(project.id) : '#coding') + '">Start a coding task</a></section></div>' +
        '<p class="setup-summary">Brain ' + esc(tilde(st.brain.path, home)) + ' · AI ' + esc(aiText) + ' · GitHub ' +
        (st.github && st.github.saved ? '@' + esc(st.github.login) : 'not connected') +
        (project ? ' · Project ' + esc(project.title) : st.projects.count ? ' · ' + st.projects.count + (st.projects.count === 1 ? ' project' : ' projects') : '') + '</p>' +
        '<p class="muted">Change any of these in Settings. Run setup again from Settings → Overview.</p>';
      return { next: function () { return true; } };
    }

    void start();
  }

  window.okbSetup = { mount: mount };
}());
