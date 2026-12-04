/* Lazy-loaded Work "More" right-pane views (docs/plans/2026-12-04-interface.md §4.5, §6.2). */
(function () {
  'use strict';

  var esc = window.okbRender.esc;

  function pUrl(project, suffix) {
    return '/projects/' + encodeURIComponent(project.id) + suffix;
  }

  /** One line above the full preview: how much is selected and from which source. */
  function previewSummary(pv, tokenBudget) {
    if (pv.plan) {
      var orders = pv.plan.orders || [];
      return 'Orchestrated plan · ' + orders.length + (orders.length === 1 ? ' work order' : ' work orders') +
        ' · ' + (pv.plan.estimatedTokens || 0).toLocaleString() + ' estimated input tokens';
    }
    if (pv.packages) {
      var excerpts = pv.packages.reduce(function (n, entry) { return n + ((entry.excerpts || []).length); }, 0);
      return excerpts + ' excerpts across ' + pv.packages.length + ' packages';
    }
    if (pv.manifest) {
      var count = (pv.excerpts || []).length;
      return count + (count === 1 ? ' excerpt' : ' excerpts') + ' · ' + (pv.manifest.estimatedTokens || 0).toLocaleString() +
        ' of ' + tokenBudget.toLocaleString() + ' estimated tokens';
    }
    var files = (pv.files || []).length;
    return files + (files === 1 ? ' file' : ' files');
  }

  function feedbackEl(msg, isErr) {
    var p = document.createElement('p');
    p.className = isErr ? 'work-st-interrupted' : 'muted';
    p.setAttribute('role', isErr ? 'alert' : 'status');
    p.textContent = msg;
    return p;
  }

  async function renderManualContext(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first to use Manual context.', false)); return; }
    var state = {
      source: 'repository',
      query: '',
      prompt: '',
      session: (ctx.extra && ctx.extra.session) || 'manual',
      files: '',
      tokenBudget: 4096,
      scopes: (project.scopes || ['.']).join(', '),
      deferred: false,
      preview: null,
      approved: false,
      status: '',
      error: '',
      runs: [],
      presets: [],
    };
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);

    try {
      var [runs, presetsRes] = await Promise.all([
        ctx.api(pUrl(project, '/runs')).catch(function () { return []; }),
        ctx.api(pUrl(project, '/presets')).catch(function () { return { presets: [] }; }),
      ]);
      state.runs = Array.isArray(runs) ? runs.slice(0, 12) : [];
      state.presets = (presetsRes && presetsRes.presets) || [];
    } catch (_) {}

    var unsub = ctx.subscribe(function (evName, data) {
      if (!wrap.isConnected) { unsub(); return; }
      if (evName === 'project_run' && data) {
        state.status = 'Run ' + data.requestId + ': ' + data.status + (data.error ? ' — ' + data.error : '');
        void ctx.api(pUrl(project, '/runs')).then(function (list) {
          state.runs = Array.isArray(list) ? list.slice(0, 12) : [];
          draw();
        }).catch(function () { draw(); });
      }
    });

    function draw() {
      if (!wrap.isConnected) return;
      wrap.innerHTML =
        '<p class="muted" style="margin:0">For team tokens, MCP, the editor extension and quick sessions. You choose the source; nothing is sent before you approve the preview.</p>' +
        '<label class="work-field"><span>Source</span><select data-mc-source>' +
          '<option value="repository">Tracked repository excerpts</option>' +
          '<option value="atlas">Code map</option>' +
          '<option value="files">Explicit files</option>' +
          '<option value="packages">Package review</option>' +
          '<option value="orchestrated">Orchestrated plan</option>' +
        '</select></label>' +
        '<label class="work-field"><span>Task</span><textarea rows="2" data-mc-prompt placeholder="Describe the review or change">' + esc(state.prompt) + '</textarea></label>' +
        '<label class="work-field"><span>Search</span><input type="text" data-mc-query placeholder="Identifier, path or terms" value="' + esc(state.query) + '"></label>' +
        '<details><summary>Scope and budget</summary><div class="work-pane-stack" style="margin-top:8px">' +
          '<label class="work-field"><span>Session name</span><input type="text" data-mc-session value="' + esc(state.session) + '"></label>' +
          '<label class="work-field"><span>Folders (comma-separated)</span><input type="text" data-mc-scopes value="' + esc(state.scopes) + '"></label>' +
          '<label class="work-field"><span>Explicit file paths (for Explicit files)</span><input type="text" data-mc-files value="' + esc(state.files) + '" placeholder="src/index.ts, README.md"></label>' +
          '<label class="work-field"><span>Token budget</span><input type="number" min="256" max="32768" data-mc-budget value="' + state.tokenBudget + '"></label>' +
        '</div></details>' +
        '<details><summary>Map options</summary><label class="work-radio-opt" style="margin-top:8px"><input type="checkbox" data-mc-deferred ' + (state.deferred ? 'checked' : '') + '><span>Approve excerpts for deferred lookup</span></label></details>' +
        '<details><summary>Presets (' + state.presets.length + ')</summary><div class="work-pane-stack" data-mc-presets style="margin-top:8px"></div></details>';

      wrap.querySelector('[data-mc-source]').value = state.source;
      wrap.querySelector('[data-mc-source]').addEventListener('change', function (e) {
        state.source = e.target.value;
        state.preview = null;
        state.previewBody = null;
        state.approved = false;
        draw();
      });
      wrap.querySelector('[data-mc-prompt]').addEventListener('input', function (e) { state.prompt = e.target.value; });
      wrap.querySelector('[data-mc-query]').addEventListener('input', function (e) { state.query = e.target.value; });
      wrap.querySelector('[data-mc-session]').addEventListener('input', function (e) { state.session = e.target.value.trim() || 'manual'; });
      wrap.querySelector('[data-mc-scopes]').addEventListener('input', function (e) { state.scopes = e.target.value; });
      wrap.querySelector('[data-mc-files]').addEventListener('input', function (e) { state.files = e.target.value; });
      wrap.querySelector('[data-mc-budget]').addEventListener('input', function (e) { state.tokenBudget = Number(e.target.value) || 4096; });
      wrap.querySelector('[data-mc-deferred]').addEventListener('change', function (e) { state.deferred = e.target.checked; });

      var pHost = wrap.querySelector('[data-mc-presets]');
      if (!state.presets.length) {
        pHost.innerHTML = '<p class="muted" style="margin:0">No presets saved.</p>';
      } else {
        state.presets.forEach(function (preset) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'work-btn sm';
          b.textContent = 'Load ' + preset.name;
          b.addEventListener('click', function () {
            state.prompt = preset.prompt || '';
            state.query = preset.query || '';
            if (preset.profile && preset.profile.projects) state.scopes = preset.profile.projects.join(', ');
            if (preset.profile && preset.profile.tokenBudget) state.tokenBudget = preset.profile.tokenBudget;
            draw();
          });
          pHost.appendChild(b);
        });
      }

      var prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'work-btn sm';
      prevBtn.textContent = 'Preview context';
      prevBtn.addEventListener('click', async function () {
        prevBtn.disabled = true;
        state.error = '';
        state.approved = false;
        try {
          var scopes = state.scopes.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
          // The server requires the source on every preview and run; the run reuses this body.
          var body = { source: state.source };
          if (state.source === 'files') {
            body.files = state.files.split(/[,\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
          } else if (state.source === 'atlas') {
            body.prompt = state.prompt || state.query || 'Review';
            body.query = state.query || undefined;
            body.projects = scopes.length ? scopes : project.scopes;
            body.tokenBudget = state.tokenBudget;
            if (state.deferred) body.deferred = true;
          } else if (state.source === 'orchestrated') {
            body.prompt = state.prompt || state.query || 'Review';
            body.projects = scopes.length ? scopes : project.scopes;
            body.tokenBudget = state.tokenBudget;
          } else if (state.source === 'packages') {
            body.packages = (scopes.length ? scopes : project.scopes).map(function (p) {
              return { project: p, query: state.query || state.prompt || 'main' };
            });
          } else {
            body.projects = scopes.length ? scopes : project.scopes;
            body.query = state.query || state.prompt || 'main';
            body.tokenBudget = state.tokenBudget;
          }
          state.preview = await ctx.api(pUrl(project, '/preview'), body);
          state.previewBody = body;
        } catch (err) {
          state.error = err.message;
        }
        draw();
      });
      wrap.appendChild(prevBtn);

      if (state.preview) {
        var pv = state.preview;
        var pvBox = document.createElement('section');
        pvBox.className = 'work-inline-card';
        var pvTitle = document.createElement('strong');
        pvTitle.textContent = previewSummary(pv, state.tokenBudget);
        // Everything approval sends: excerpts and their text, map lines, facts,
        // deferred excerpts, and for a plan each work order with its model route.
        var pvContent = document.createElement('div');
        pvContent.className = 'coding-preview stack';
        pvContent.setAttribute('data-mc-preview', '');
        window.okbCodingPreview.previewContents(pvContent, pv);
        pvBox.append(pvTitle, pvContent);

        if (!ctx.readonly) {
          var chkLbl = document.createElement('label');
          chkLbl.className = 'work-radio-opt';
          var chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = state.approved;
          chk.addEventListener('change', function () { state.approved = chk.checked; draw(); });
          chkLbl.append(chk, Object.assign(document.createElement('span'), { textContent: 'I approve this context' }));
          pvBox.appendChild(chkLbl);

          var sendBtn = document.createElement('button');
          sendBtn.type = 'button';
          sendBtn.className = 'work-btn primary sm';
          sendBtn.textContent = 'Send request';
          sendBtn.disabled = !state.approved || !state.prompt.trim();
          sendBtn.addEventListener('click', async function () {
            sendBtn.disabled = true;
            state.error = '';
            try {
              var reqId = 'manual-' + Date.now().toString(36);
              var previewId = pv.id || (pv.manifest && pv.manifest.id);
              await ctx.api(pUrl(project, '/run'), Object.assign({}, state.previewBody, {
                session: state.session,
                requestId: reqId,
                prompt: state.prompt.trim(),
                previewId: previewId,
                approved: true,
              }));
              state.status = 'Request ' + reqId + ' started.';
              state.preview = null;
              state.approved = false;
              state.runs = (await ctx.api(pUrl(project, '/runs')).catch(function () { return state.runs; })).slice(0, 12);
            } catch (err) {
              state.error = err.message;
            }
            draw();
          });
          pvBox.appendChild(sendBtn);
        }
        wrap.appendChild(pvBox);
      }

      if (state.status) wrap.appendChild(feedbackEl(state.status, false));
      if (state.error) wrap.appendChild(feedbackEl(state.error, true));

      if (state.runs.length) {
        var rSec = document.createElement('details');
        rSec.open = Boolean(ctx.extra && ctx.extra.session);
        rSec.innerHTML = '<summary>Manual context runs (' + state.runs.length + ')</summary>';
        var rList = document.createElement('div');
        rList.className = 'work-pane-stack';
        state.runs.forEach(function (run) {
          var row = document.createElement('div');
          row.className = 'work-check-row';
          row.innerHTML = '<div class="work-check-top"><strong>' + esc(run.session + ' / ' + run.id) + '</strong><span class="muted">' + esc(run.review || run.status) + '</span></div>';
          rList.appendChild(row);
        });
        rSec.appendChild(rList);
        wrap.appendChild(rSec);
      }
    }
    draw();
  }

  async function renderPresets(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    async function load() {
      var res = await ctx.api(pUrl(project, '/presets'));
      wrap.innerHTML = '';
      var list = (res && res.presets) || [];
      if (!list.length) wrap.appendChild(feedbackEl('No presets saved for this project.', false));
      list.forEach(function (preset) {
        var row = document.createElement('div');
        row.className = 'work-check-row';
        row.innerHTML = '<div class="work-check-top"><strong>' + esc(preset.name) + '</strong><span class="muted">' + esc(preset.query || '') + '</span></div>' +
          '<p class="muted" style="margin:0">' + esc(preset.prompt) + '</p>';
        if (!ctx.readonly) {
          var del = document.createElement('button');
          del.type = 'button';
          del.className = 'work-btn sm';
          del.textContent = 'Remove';
          del.addEventListener('click', async function () {
            await ctx.api(pUrl(project, '/presets'), { action: 'remove', id: preset.id });
            await load();
          });
          row.appendChild(del);
        }
        wrap.appendChild(row);
      });
      if (!ctx.readonly) {
        var form = document.createElement('form');
        form.className = 'work-pane-stack';
        form.innerHTML = '<strong>Save preset</strong>' +
          '<label class="work-field"><span>Name</span><input name="name" required maxlength="120"></label>' +
          '<label class="work-field"><span>Prompt</span><textarea name="prompt" rows="2" required></textarea></label>' +
          '<label class="work-field"><span>Query</span><input name="query" required></label>' +
          '<button type="submit" class="work-btn sm">Save preset</button>';
        form.addEventListener('submit', async function (ev) {
          ev.preventDefault();
          try {
            await ctx.api(pUrl(project, '/presets'), {
              action: 'save',
              name: form.elements.name.value.trim(),
              prompt: form.elements.prompt.value.trim(),
              query: form.elements.query.value.trim(),
              profile: { projects: project.scopes || ['.'], tokenBudget: 4096 },
            });
            await load();
          } catch (err) { wrap.appendChild(feedbackEl(err.message, true)); }
        });
        wrap.appendChild(form);
      }
    }
    await load();
  }

  async function renderCodeMap(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    var current = await ctx.api(pUrl(project, '/import'));

    var unsub = ctx.subscribe(function (evName, data) {
      if (!wrap.isConnected) { unsub(); return; }
      if (evName === 'project_import') {
        current = Object.assign({}, current, data);
        if (data && data.status === 'completed') {
          void ctx.api(pUrl(project, '/import')).then(function (fresh) { current = fresh; draw(); }).catch(function () { draw(); });
        } else {
          draw();
        }
      }
    });

    function draw() {
      if (!wrap.isConnected) return;
      wrap.innerHTML = '';
      var kv = document.createElement('dl');
      kv.className = 'work-kv';
      kv.innerHTML = '<dt>Status</dt><dd>' + esc(current.status || 'idle') + '</dd>' +
        '<dt>Imported</dt><dd>' + (current.imported ? 'Yes' : 'Not imported yet') + '</dd>' +
        (current.map ? '<dt>Files</dt><dd>' + current.map.files + '</dd><dt>Units</dt><dd>' + current.map.units + '</dd><dt>Packages</dt><dd>' + current.map.packages + '</dd>' : '') +
        (current.progress ? '<dt>Progress</dt><dd>' + esc(current.progress.phase || '') + ' (' + (current.progress.done || 0) + '/' + (current.progress.total || 0) + ')</dd>' : '');
      wrap.appendChild(kv);
      if (current.error) wrap.appendChild(feedbackEl(current.error, true));

      if (!ctx.readonly) {
        var row = document.createElement('div');
        row.className = 'work-actions-row';
        var running = current.status === 'running' || current.status === 'cancelling';
        if (running) {
          var stopBtn = document.createElement('button');
          stopBtn.type = 'button';
          stopBtn.className = 'work-btn sm';
          stopBtn.textContent = 'Stop import';
          stopBtn.addEventListener('click', async function () {
            current = await ctx.api(pUrl(project, '/import'), { cancel: true });
            draw();
          });
          row.appendChild(stopBtn);
        } else {
          var impBtn = document.createElement('button');
          impBtn.type = 'button';
          impBtn.className = 'work-btn primary sm';
          impBtn.textContent = current.imported ? 'Update code map' : 'Import code map';
          impBtn.addEventListener('click', async function () {
            impBtn.disabled = true;
            try { current = await ctx.api(pUrl(project, '/import'), {}); }
            catch (err) { current.error = err.message; }
            draw();
          });
          var fullBtn = document.createElement('button');
          fullBtn.type = 'button';
          fullBtn.className = 'work-btn sm';
          fullBtn.textContent = 'Rebuild full map';
          fullBtn.addEventListener('click', async function () {
            fullBtn.disabled = true;
            try { current = await ctx.api(pUrl(project, '/import'), { full: true }); }
            catch (err) { current.error = err.message; }
            draw();
          });
          row.append(impBtn, fullBtn);
        }
        wrap.appendChild(row);
      }
    }
    draw();
  }

  async function renderLearnedState(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    wrap.innerHTML = '<p class="muted" style="margin:0">Learned state stays separate per project, holds no source text or prompts, and updates only on accepted reviews or explicit lessons.</p>';
    if (!ctx.readonly) {
      var form = document.createElement('form');
      form.className = 'work-pane-stack';
      form.innerHTML = '<label class="work-field"><span>Record a project lesson</span><textarea name="text" rows="2" required placeholder="Short operational note for future tasks"></textarea></label>' +
        '<label class="work-field"><span>Anchor paths (optional, comma-separated)</span><input name="anchors" placeholder="src/date.ts"></label>' +
        '<button type="submit" class="work-btn sm">Save lesson</button>';
      var msg = document.createElement('div');
      form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        msg.replaceChildren();
        try {
          var anchors = form.elements.anchors.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
          await ctx.api(pUrl(project, '/lesson'), { text: form.elements.text.value.trim(), ...(anchors.length ? { anchors: anchors } : {}) });
          form.reset();
          msg.appendChild(feedbackEl('Lesson recorded.', false));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
      });
      wrap.append(form, msg);
    }
    host.replaceChildren(wrap);
  }

  async function renderRouting(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    var res = await ctx.api(pUrl(project, '/routing'));
    var ta = document.createElement('textarea');
    ta.rows = 8;
    ta.style.fontFamily = 'var(--font-mono)';
    ta.style.fontSize = '12px';
    ta.value = res && res.policy ? JSON.stringify(res.policy, null, 2) : '';
    var fld = document.createElement('label');
    fld.className = 'work-field';
    fld.innerHTML = '<span>Routing policy JSON (stays inside ' + esc(project.providerLabel) + ')</span>';
    fld.appendChild(ta);
    wrap.appendChild(fld);
    var msg = document.createElement('div');
    if (!ctx.readonly) {
      var row = document.createElement('div');
      row.className = 'work-actions-row';
      var save = document.createElement('button');
      save.type = 'button';
      save.className = 'work-btn sm';
      save.textContent = 'Save policy';
      save.addEventListener('click', async function () {
        msg.replaceChildren();
        try {
          var parsed = ta.value.trim() ? JSON.parse(ta.value) : null;
          await ctx.api(pUrl(project, '/routing'), { policy: parsed });
          msg.appendChild(feedbackEl('Routing policy saved.', false));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
      });
      var clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'work-btn sm';
      clear.textContent = 'Clear policy';
      clear.addEventListener('click', async function () {
        msg.replaceChildren();
        try {
          await ctx.api(pUrl(project, '/routing'), { policy: null });
          ta.value = '';
          msg.appendChild(feedbackEl('Routing policy cleared.', false));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
      });
      row.append(save, clear);
      wrap.appendChild(row);
    }
    wrap.appendChild(msg);
  }

  async function renderEvaluation(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    if (window.okbCodingEvaluation) {
      window.okbCodingEvaluation.mount(wrap, {
        prefix: pUrl(project, ''),
        coding: ctx.api,
        readonly: ctx.readonly,
        detached: function () { return !wrap.isConnected; },
      });
      window.okbCodingEvaluation.mountRetrievalBenchmark(wrap, {
        prefix: pUrl(project, ''),
        coding: ctx.api,
        readonly: ctx.readonly,
        detached: function () { return !wrap.isConnected; },
      });
    }
    if (!ctx.readonly) {
      var benchDet = document.createElement('details');
      benchDet.innerHTML = '<summary>Prepare pinned Vite benchmark checkout</summary>';
      var bBody = document.createElement('div');
      bBody.className = 'work-pane-stack';
      var bBtn = document.createElement('button');
      bBtn.type = 'button';
      bBtn.className = 'work-btn sm';
      bBtn.textContent = 'Prepare Vite checkout';
      var bMsg = document.createElement('div');
      bBtn.addEventListener('click', async function () {
        bBtn.disabled = true;
        bMsg.replaceChildren();
        try {
          var spec = await ctx.api('/benchmark-checkout');
          var out = await ctx.api('/benchmark-checkout', { approved: true, commit: spec.commit });
          bMsg.appendChild(feedbackEl('Prepared at ' + out.workspace, false));
        } catch (err) { bMsg.appendChild(feedbackEl(err.message, true)); }
        bBtn.disabled = false;
      });
      bBody.append(bBtn, bMsg);
      benchDet.appendChild(bBody);
      wrap.appendChild(benchDet);
    }
  }

  async function renderGitHub(host, ctx) {
    var project = ctx.project;
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    var note = document.createElement('div');
    note.className = 'work-banner';
    note.innerHTML = '<span>Per-user GitHub token lives in Settings -> Connections. Project tokens take precedence.</span>' +
      '<a class="work-btn sm" href="#settings/connections">Connections</a>';
    wrap.appendChild(note);
    if (project && window.okbGitHub) {
      var ghHost = document.createElement('div');
      wrap.appendChild(ghHost);
      window.okbGitHub.mount(ghHost, {
        project: project,
        coding: ctx.api,
        readonly: ctx.readonly,
        detached: function () { return !wrap.isConnected; },
        target: ctx.extra,
      });
    }
    host.replaceChildren(wrap);
  }

  async function renderTeamAccess(host, ctx) {
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    var msg = document.createElement('div');
    async function loadTeam() {
      wrap.innerHTML = '';
      try {
        var teamStatus = await ctx.api('/team');
        var sec = document.createElement('section');
        sec.className = 'work-inline-card';
        sec.innerHTML = '<strong>Team browser access</strong>' +
          '<p class="muted" style="margin:0">' + esc(teamStatus.running ? ('Listening at ' + teamStatus.url) : 'Team listener is stopped.') + '</p>';
        if (!ctx.readonly) {
          var form = document.createElement('form');
          form.className = 'work-pane-stack';
          form.innerHTML = '<label class="work-field"><span>Local port (0 for automatic)</span><input name="port" type="number" min="0" max="65535" value="' + (teamStatus.port || 0) + '"></label>' +
            '<label class="work-field"><span>HTTPS proxy origin (optional)</span><input name="publicOrigin" type="url" value="' + esc(teamStatus.publicOrigin || '') + '"></label>';
          var row = document.createElement('div');
          row.className = 'work-actions-row';
          var btn = document.createElement('button');
          btn.type = 'submit';
          btn.className = 'work-btn sm';
          btn.textContent = teamStatus.running ? 'Stop team listener' : 'Start team listener';
          row.appendChild(btn);
          form.appendChild(row);
          form.addEventListener('submit', async function (ev) {
            ev.preventDefault();
            msg.replaceChildren();
            try {
              if (teamStatus.running) await ctx.api('/team', { action: 'stop' });
              else await ctx.api('/team', {
                action: 'start',
                port: Number(form.elements.port.value) || 0,
                ...(form.elements.publicOrigin.value.trim() ? { publicOrigin: form.elements.publicOrigin.value.trim() } : {}),
              });
              await loadTeam();
            } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
          });
          sec.appendChild(form);
        }
        wrap.appendChild(sec);
      } catch (err) {
        wrap.appendChild(feedbackEl(err.message, true));
      }

      if (ctx.project) {
        var memSec = document.createElement('section');
        memSec.className = 'work-pane-stack';
        memSec.innerHTML = '<strong>Project member tokens</strong>';
        try {
          var members = await ctx.api(pUrl(ctx.project, '/members'));
          (members || []).forEach(function (m) {
            var row = document.createElement('div');
            row.className = 'work-check-row';
            row.innerHTML = '<div class="work-check-top"><span>' + esc(m.actor) + '</span><span class="muted">expires ' + esc(String(m.expires).slice(0, 10)) + '</span></div>';
            if (!ctx.readonly) {
              var rev = document.createElement('button');
              rev.type = 'button';
              rev.className = 'work-btn sm';
              rev.textContent = 'Revoke';
              rev.addEventListener('click', async function () {
                await ctx.api(pUrl(ctx.project, '/members'), { action: 'revoke', id: m.id });
                await loadTeam();
              });
              row.appendChild(rev);
            }
            memSec.appendChild(row);
          });
          if (!ctx.readonly) {
            var addM = document.createElement('form');
            addM.className = 'work-actions-row';
            addM.innerHTML = '<input name="name" type="text" placeholder="Member name" aria-label="Member name" required style="flex:1;min-height:32px;padding:4px 8px;border:1px solid var(--line);border-radius:var(--radius-sm);background:var(--surface);color:var(--ink)"><button type="submit" class="work-btn sm">Create token</button>';
            addM.addEventListener('submit', async function (ev) {
              ev.preventDefault();
              msg.replaceChildren();
              try {
                var created = await ctx.api(pUrl(ctx.project, '/members'), { name: addM.elements.name.value.trim() });
                msg.appendChild(feedbackEl('Token for ' + created.actor + ': ' + created.token, false));
                addM.reset();
                await loadTeam();
              } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
            });
            memSec.appendChild(addM);
          }
        } catch (_) {}
        wrap.appendChild(memSec);
      }

      var ide = document.createElement('details');
      ide.innerHTML = '<summary>Connect VS Code or Cursor</summary><p class="muted">Install <code>okbrain-coding.vsix</code>, then run <strong>okbrain: Connect to Team Workspace</strong> in the Command Palette with your team origin and project token.</p>';
      wrap.append(ide, msg);
    }
    await loadTeam();
  }

  async function renderRetention(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    var res = await ctx.api(pUrl(project, '/retention'));
    var form = document.createElement('form');
    form.className = 'work-pane-stack';
    form.innerHTML = '<label class="work-field"><span>Keep transcripts for days (blank to keep indefinitely)</span>' +
      '<input name="days" type="number" min="1" max="3650" value="' + (res.days != null ? res.days : '') + '"></label>';
    var msg = document.createElement('div');
    if (!ctx.readonly) {
      var btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'work-btn sm';
      btn.textContent = 'Save retention';
      form.appendChild(btn);
      form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        msg.replaceChildren();
        try {
          var raw = form.elements.days.value.trim();
          await ctx.api(pUrl(project, '/retention'), { days: raw ? Number(raw) : null });
          msg.appendChild(feedbackEl('Retention setting saved.', false));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
      });
    }
    wrap.append(form, msg);
  }

  async function renderDeployment(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    var info = await ctx.api(pUrl(project, '/deployment-check'));
    var kv = document.createElement('dl');
    kv.className = 'work-kv';
    kv.innerHTML = '<dt>Worker isolation</dt><dd>' + esc(project.workerIsolation || 'process') + '</dd>' +
      '<dt>Docker worker</dt><dd>' + esc(project.workerIsolation === 'docker' ? 'Configured' : 'Not configured (set OKB_CODING_WORKER_IMAGE)') + '</dd>' +
      (info && info.status ? '<dt>Last check</dt><dd>' + esc(info.status) + '</dd>' : '');
    wrap.appendChild(kv);
    var msg = document.createElement('div');
    if (!ctx.readonly) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'work-btn sm';
      btn.textContent = 'Run offline worker check';
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        msg.replaceChildren();
        try {
          var out = await ctx.api(pUrl(project, '/deployment-check'), {});
          msg.appendChild(feedbackEl('Worker check: ' + (out.ok ? 'passed' : (out.summary || 'finished')), !out.ok));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
        btn.disabled = false;
      });
      wrap.appendChild(btn);
    }
    wrap.appendChild(msg);
  }

  async function renderAudit(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    var rows = await ctx.api(pUrl(project, '/audit'));
    if (!rows || !rows.length) { wrap.appendChild(feedbackEl('No audit events recorded yet.', false)); return; }
    rows.slice(0, 60).forEach(function (ev) {
      var row = document.createElement('div');
      row.className = 'work-check-row';
      row.innerHTML = '<div class="work-check-top"><strong>' + esc(ev.kind) + '</strong><span class="muted">' + esc(new Date(ev.at).toLocaleString()) + '</span></div>' +
        '<div class="muted">' + esc(ev.actor) + (ev.session ? ' · ' + esc(ev.session) : '') + '</div>';
      wrap.appendChild(row);
    });
  }

  async function renderProjectSettings(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    var credLabel = project.credential === 'project' ? 'Project key saved'
      : project.credential === 'environment' ? 'Using your saved okbrain or environment key'
      : 'Missing key';
    var kv = document.createElement('dl');
    kv.className = 'work-kv';
    kv.innerHTML = '<dt>Title</dt><dd>' + esc(project.title) + '</dd>' +
      '<dt>Folder</dt><dd>' + esc(project.workspace || '—') + '</dd>' +
      '<dt>Folders the agent can use</dt><dd>' + esc((project.scopes || ['.']).join(', ')) + '</dd>' +
      '<dt>Provider</dt><dd>' + esc(project.providerLabel + ' (' + project.model + ')') + '</dd>' +
      '<dt>Credential</dt><dd>' + esc(credLabel) + '</dd>';
    wrap.appendChild(kv);

    var msg = document.createElement('div');
    if (!ctx.readonly) {
      var form = document.createElement('form');
      form.className = 'work-pane-stack';
      form.innerHTML = '<label class="work-field"><span>Per-project API key (optional; overrides owner key and enables team tokens)</span><input name="apiKey" type="password" autocomplete="off" placeholder="Leave blank to use owner saved key"></label>';
      var row = document.createElement('div');
      row.className = 'work-actions-row';
      var save = document.createElement('button');
      save.type = 'submit';
      save.className = 'work-btn sm';
      save.textContent = 'Save project key';
      var clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'work-btn sm';
      clear.textContent = 'Remove project key';
      clear.addEventListener('click', async function () {
        msg.replaceChildren();
        try {
          await ctx.api(pUrl(project, '/credential'), { apiKey: null });
          await ctx.onProjectUpdated();
          msg.appendChild(feedbackEl('Project key removed.', false));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
      });
      var checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'work-btn sm';
      checkBtn.textContent = 'Check provider';
      checkBtn.addEventListener('click', async function () {
        checkBtn.disabled = true;
        msg.replaceChildren();
        try {
          var out = await ctx.api(pUrl(project, '/provider-check'), {});
          msg.appendChild(feedbackEl(out.message || (out.ok ? 'Provider ready.' : 'Check failed.'), !out.ok));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
        checkBtn.disabled = false;
      });
      row.append(save, clear, checkBtn);
      form.appendChild(row);
      form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        msg.replaceChildren();
        try {
          var keyVal = form.elements.apiKey.value.trim();
          await ctx.api(pUrl(project, '/credential'), { apiKey: keyVal || null });
          form.reset();
          await ctx.onProjectUpdated();
          msg.appendChild(feedbackEl('Project credential updated.', false));
        } catch (err) { msg.appendChild(feedbackEl(err.message, true)); }
      });
      wrap.appendChild(form);
    }
    wrap.appendChild(msg);
    host.replaceChildren(wrap);
  }

  async function renderAlternativeReviews(host, ctx) {
    var project = ctx.project;
    if (!project) { host.appendChild(feedbackEl('Add a project first.', false)); return; }
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-stack';
    host.replaceChildren(wrap);
    try {
      var branches = await ctx.api(pUrl(project, '/branches'));
      if (!branches || !branches.length) {
        wrap.appendChild(feedbackEl('No alternative reviews recorded for this project yet.', false));
        return;
      }
      branches.forEach(function (br) {
        var row = document.createElement('div');
        row.className = 'work-check-row';
        row.innerHTML = '<div class="work-check-top"><strong>' + esc(br.branchSession) + '</strong><span class="muted">' + esc(br.status) + '</span></div>' +
          '<div class="muted">From ' + esc(br.session + ' / ' + br.requestId) + '</div>';
        wrap.appendChild(row);
      });
    } catch (err) {
      wrap.appendChild(feedbackEl(err.message, true));
    }
  }

  async function mount(host, ctx) {
    try {
      if (ctx.view === 'manual-context') await renderManualContext(host, ctx);
      else if (ctx.view === 'presets' || ctx.view === 'profiles') await renderPresets(host, ctx);
      else if (ctx.view === 'code-map') await renderCodeMap(host, ctx);
      else if (ctx.view === 'learned-state') await renderLearnedState(host, ctx);
      else if (ctx.view === 'routing') await renderRouting(host, ctx);
      else if (ctx.view === 'evaluation') await renderEvaluation(host, ctx);
      else if (ctx.view === 'github') await renderGitHub(host, ctx);
      else if (ctx.view === 'team-access') await renderTeamAccess(host, ctx);
      else if (ctx.view === 'retention') await renderRetention(host, ctx);
      else if (ctx.view === 'deployment') await renderDeployment(host, ctx);
      else if (ctx.view === 'audit-events') await renderAudit(host, ctx);
      else if (ctx.view === 'project-settings') await renderProjectSettings(host, ctx);
      else if (ctx.view === 'alternative-reviews') await renderAlternativeReviews(host, ctx);
      else host.appendChild(feedbackEl('View not found.', true));
    } catch (err) {
      host.replaceChildren(feedbackEl(err.message || 'Could not load view.', true));
    }
  }

  window.okbWorkMore = { mount: mount };
})();
