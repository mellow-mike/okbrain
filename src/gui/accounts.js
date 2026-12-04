/* global headers, errorBox, esc, view, STATUS, R, conceptLink, citationLinks, answerViewCurrent, mountAnswerActions */
'use strict';

async function planApi(action, data) {
  var options = data === undefined ? { headers: headers() } : {
    method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(data),
  };
  var reply = await fetch('/api/plan/' + action, options);
  var payload = await reply.json();
  if (!reply.ok) throw new Error(payload.error || reply.statusText);
  return payload.result;
}

function accountOptions(status) {
  return status.accounts.map(function (label) {
    return '<option value="' + esc(label) + '"' + (label === status.account ? ' selected' : '') + '>' + esc(label) + '</option>';
  }).join('');
}

function renderProviderKeys(parent, readonly) {
  if (!parent) return;
  parent.innerHTML = '<h3>Provider API keys</h3><p>Saved keys stay in local app data. Environment keys take precedence when present.</p>' +
    '<form class="row"><label class="field"><span>API provider</span><select name="provider" required></select></label>' +
    '<label class="field"><span>API key</span><input name="key" type="password" autocomplete="off" maxlength="4096" required></label>' +
    '<button>Save key</button><button type="button" data-remove>Remove saved key</button></form><p role="status"></p>';
  var form = parent.querySelector('form');
  var status = parent.querySelector('[role="status"]');
  var select = form.elements.provider;
  var remove = form.querySelector('[data-remove]');
  var list = [];

  function setStatus() {
    var item = list.find(function (row) { return row.provider === select.value; });
    if (!item) return;
    status.textContent = (item.saved ? 'Key saved locally.' : 'No saved key.') + (item.environment ? ' An environment key is active.' : '');
    remove.disabled = readonly || !item.saved;
  }

  async function request(data) {
    var options = data === undefined ? { headers: headers() } : {
      method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(data),
    };
    var res = await fetch('/api/provider-keys', options);
    var decoded = await res.json();
    if (!res.ok) throw new Error(decoded.error || res.statusText);
    list = decoded.result;
  }

  async function update(key) {
    form.inert = true;
    try {
      await request({ provider: select.value, key: key });
      form.elements.key.value = '';
      setStatus();
    } catch (error) { status.innerHTML = errorBox(error); }
    finally { form.inert = readonly; }
  }

  form.inert = true;
  void request().then(function () {
    select.replaceChildren(...list.map(function (row) { return new Option(row.provider, row.provider); }));
    setStatus();
    form.inert = readonly;
  }).catch(function (error) { status.innerHTML = errorBox(error); });
  select.addEventListener('change', function () { form.elements.key.value = ''; setStatus(); });
  form.addEventListener('submit', function (event) { event.preventDefault(); void update(form.elements.key.value); });
  remove.addEventListener('click', function () { void update(null); });
}

function renderAccounts() {
  view.innerHTML = '<div class="stack"><h2>Accounts</h2>' +
    '<section class="card stack" id="plan-account"><h3>ChatGPT plan</h3>' +
    '<p>Connect an eligible ChatGPT account to answer questions using your plan. ' +
    '<a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer">Manage plan usage</a></p>' +
    '<div id="plan-account-state"></div><div id="plan-account-actions"></div><div id="plan-account-message" role="status"></div>' +
    '<p><a href="#ask-plan">Ask with ChatGPT</a> · <a href="#settings/ai">API and local model settings</a></p></section></div>';
  var section = document.getElementById('plan-account');
  var state = document.getElementById('plan-account-state');
  var actions = document.getElementById('plan-account-actions');
  var message = document.getElementById('plan-account-message');
  var readonly = STATUS && STATUS.readonly;

  async function refresh() {
    try {
      var status = await planApi('status');
      if (!section.isConnected) return;
      state.innerHTML = status.connected
        ? '<p>Connected as <strong>' + esc(status.email || status.account) + '</strong> (' + esc(status.account) + ').' +
          (status.sharing ? '' : ' Plan usage permission is unavailable.') + '</p>'
        : '<p>No connected account is selected.</p>';
      if (readonly) return;
      actions.innerHTML = (status.accounts.length ?
        '<form id="plan-select" class="row"><label class="field"><span>Saved account</span><select name="account">' +
        accountOptions(status) + '</select></label><button>Use account</button>' +
        (status.connected ? '<button type="button" id="plan-disconnect">Sign out</button>' : '') + '</form>' : '') +
        '<form id="plan-connect" class="row"><label class="field"><span>Account label</span>' +
        '<input name="account" pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,39}" maxlength="40" placeholder="' + esc(status.account || 'default') + '"></label>' +
        '<button class="primary">Start ChatGPT sign-in</button></form>';
      var choose = actions.querySelector('#plan-select');
      choose && choose.addEventListener('submit', async function (event) {
        event.preventDefault();
        await operate('use', { account: new FormData(choose).get('account') }, 'Account selected.');
      });
      var disconnect = actions.querySelector('#plan-disconnect');
      disconnect && disconnect.addEventListener('click', function () { void operate('disconnect', { account: status.account }); });
      actions.querySelector('#plan-connect').addEventListener('submit', start);
    } catch (error) { message.innerHTML = errorBox(error); }
  }

  async function operate(action, data, done) {
    actions.inert = true;
    message.textContent = action === 'disconnect' ? 'Signing out…' : 'Selecting account…';
    try {
      var result = await planApi(action, data);
      message.textContent = done || (result.revoked ? 'Signed out.' : 'Signed out here. Remove remaining access in ChatGPT usage settings.');
      await refresh();
    } catch (error) { message.innerHTML = errorBox(error); }
    finally { actions.inert = false; }
  }

  async function start(event) {
    event.preventDefault();
    var account = new FormData(event.currentTarget).get('account');
    actions.inert = true;
    message.textContent = 'Preparing sign-in…';
    try {
      var pending = await planApi('connect', { account: account });
      if (!section.isConnected) { await planApi('sign-in', { id: pending.id, cancel: true }); return; }
      message.innerHTML = '<div class="row"><a href="' + esc(pending.url) + '" target="_blank" rel="noopener noreferrer">Continue with ChatGPT</a>' +
        '<button type="button" id="plan-cancel">Cancel sign-in</button></div>';
      var cancel = message.querySelector('#plan-cancel');
      cancel.addEventListener('click', async function () {
        cancel.disabled = true;
        try { await planApi('sign-in', { id: pending.id, cancel: true }); }
        catch (error) { message.innerHTML = errorBox(error); }
      });
      while (section.isConnected) {
        await new Promise(function (resolve) { setTimeout(resolve, 1000); });
        var result = await planApi('sign-in', { id: pending.id });
        if (result.state === 'pending') continue;
        if (result.state === 'failed') throw new Error(result.error);
        message.textContent = result.state === 'done' ? 'ChatGPT plan connected.' : 'Sign-in cancelled.';
        await refresh();
        return;
      }
      await planApi('sign-in', { id: pending.id, cancel: true });
    } catch (error) { message.innerHTML = errorBox(error); }
    finally { actions.inert = false; }
  }

  void refresh();
}

async function renderPlanAsk(arg, seq) {
  var sameView = answerViewCurrent(seq);
  var K = window.okbKnowledge;
  var handoff = K.consumePendingAsk ? K.consumePendingAsk() : null;
  var account = null;
  var selectedModel = handoff && handoff.planModel ? handoff.planModel : '';
  var generation = 0;

  var previewEl = document.createElement('div');
  previewEl.id = 'plan-preview';
  previewEl.className = 'stack';
  previewEl.setAttribute('aria-live', 'polite');

  var ws = K.createAskWorkspace({
    mode: 'ask-plan',
    arg: arg,
    current: sameView,
    initialPlanModel: selectedModel,
    onPlanModelChange: function (slug) { selectedModel = slug || ''; },
    onSubmit: function (payload) { void runPreview(payload); },
  });

  ws.liveEl.before(previewEl);
  ws.bannerEl.innerHTML = '<div class="k-banner" role="status"><span>Checking ChatGPT account…</span></div>';
  ws.composer.form.inert = true;

  ws.composer.form.addEventListener('input', function () {
    generation++;
    previewEl.replaceChildren();
  });

  try {
    var status = await planApi('status');
    if (!sameView()) return;
    if (!status.connected || !status.sharing || !status.account) {
      ws.bannerEl.innerHTML = '<div class="k-banner" role="status"><span>Connect an eligible ChatGPT account to use your plan.</span>' +
        '<span class="k-banner-links"><a class="link-button small" href="#accounts">Manage accounts</a>' +
        '<a class="link-button small" href="#ask">Use API or local model</a></span></div>';
      return;
    }
    account = status.account;
    var models = await planApi('models', { account: account });
    if (!sameView()) return;
    if (!models.length) {
      ws.bannerEl.innerHTML = '<div class="k-banner" role="status"><span>No text models are available for this plan.</span>' +
        '<a class="link-button small" href="#accounts">Manage accounts</a></div>';
      return;
    }
    if (!selectedModel || !models.some(function (m) { return m.slug === selectedModel; })) {
      selectedModel = models[0].slug;
    }
    ws.composer.setPlanModels(models, selectedModel);
    ws.bannerEl.innerHTML = '<div class="k-banner"><span>ChatGPT plan · <strong>' + esc(status.email || account) + '</strong></span>' +
      '<a class="link-button small" href="#accounts">Manage account</a></div>';
    ws.composer.form.inert = false;
  } catch (error) {
    if (sameView()) ws.bannerEl.innerHTML = errorBox(error);
    return;
  }

  async function runPreview(payload) {
    if (!sameView() || !ws.isReady() || !account) return;
    var attempt = ++generation;
    var question = String(payload.question || '').trim();
    if (!question) return;
    previewEl.textContent = 'Searching the local index…';
    var next = ws.nextConversationPayload();
    var model = payload.planModel || selectedModel;
    try {
      var result = await planApi('preview', {
        account: account,
        model: model,
        question: question,
        includePrivate: Boolean(payload.includePrivate),
        ...(next ? { conversation: next } : {}),
      });
      if (!sameView() || attempt !== generation) return;
      if (!result.sources.length) {
        previewEl.innerHTML = '<div class="k-state-box"><p>No matching sources. Try another question or add notes.</p>' +
          '<a class="link-button" href="#add">Add notes</a></div>';
        return;
      }
      previewEl.innerHTML =
        '<section class="k-card stack"><h3>Sources to send</h3>' +
        '<p>OpenAI will receive your question and the excerpts below through <strong>' + esc(result.account) + '</strong> using <code>' + esc(result.model) + '</code>.</p>' +
        (result.history ? '<details class="card"><summary>Previous exchange included</summary><pre>' +
          esc('You\n' + result.history.question + '\n\nAnswer\n' + result.history.answer) + '</pre></details>' : '') +
        result.sources.map(function (source) {
          return '<details class="card"><summary>' + esc(source.title) + (source.private ? ' (private)' : '') +
            '</summary><pre>' + esc(source.text) + '</pre><p>' + conceptLink(source.id, 'Open note') + '</p></details>';
        }).join('') +
        '<div class="row"><button type="button" data-plan-send>Send question and excerpts</button></div></section>';

      var sendBtn = previewEl.querySelector('[data-plan-send]');
      sendBtn.addEventListener('click', async function () {
        if (!sameView() || attempt !== generation) return;
        sendBtn.disabled = true;
        ws.composer.form.inert = true;
        var live = ws.startLive(question);
        live.statusEl.textContent = 'Waiting for ChatGPT…';
        try {
          var response = await planApi('answer', { id: result.id });
          if (!sameView() || attempt !== generation) return;
          previewEl.replaceChildren();
          ws.composer.clear();
          ws.finishTurn(question, response);
        } catch (error) {
          if (sameView() && attempt === generation) {
            ws.failLive(error.message || 'Could not complete the ChatGPT plan request.', {
              onRetry: function () { void runPreview(payload); },
            });
            sendBtn.disabled = false;
          }
        } finally {
          ws.composer.form.inert = false;
        }
      });
    } catch (error) {
      if (sameView() && attempt === generation) previewEl.innerHTML = errorBox(error);
    }
  }

  if (handoff && handoff.question) {
    ws.composer.input.value = handoff.question;
    if (!handoff.draftOnly) void runPreview(handoff);
  }
}
