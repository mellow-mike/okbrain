/* Phase 3 Work interface: project sidebar, streaming Pi Durable agent thread,
   composer with @ / menus and control popovers, inline approvals and plans,
   Changes/Checks/Commands/Context right pane, and New project / Consent / Delete dialogs. */
(function () {
  'use strict';

  var esc = window.okbRender.esc;
  var EXCLUDED_SUMMARY = '.env files, private keys, credential files, lock files, build output and vendored code';
  var EXCLUDED_DETAILS = [
    '.env, .env.*, *.pem, *.key, id_rsa, id_ed25519, credentials.*, secrets.*',
    'package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lock, Cargo.lock, poetry.lock',
    'node_modules/, dist/, build/, out/, target/, vendor/, .git/, .okb/',
  ];
  var STATUS_META = {
    working: { icon: 'working', label: 'Working', cls: 'work-st-working' },
    'needs-approval': { icon: 'alert', label: 'Needs approval', cls: 'work-st-needs-approval' },
    'ready-for-review': { icon: 'diff', label: 'Ready for review', cls: 'work-st-ready-for-review' },
    interrupted: { icon: 'pause', label: 'Interrupted', cls: 'work-st-interrupted' },
    done: { icon: 'check', label: 'Done', cls: 'work-st-done' },
  };
  var MODES = [
    { id: 'agent', label: 'Agent', desc: 'Reads, edits and runs commands in the isolated copy.' },
    { id: 'plan', label: 'Plan', desc: 'Reads and proposes a plan. Changes nothing until you approve it.' },
    { id: 'ask', label: 'Ask', desc: 'Reads and answers. Changes nothing.' },
  ];
  var POLICIES = [
    { id: 'ask', label: 'Ask before commands', desc: 'Edits stay in the isolated copy. Every command waits.' },
    { id: 'approved', label: 'Allow approved commands', desc: 'Commands you approved run without asking, on this computer.' },
    { id: 'automatic', label: 'Automatic', desc: 'Commands run in a container without asking. Needs the container worker.' },
  ];
  var THINKING = [
    { id: 'low', label: 'Low', desc: 'Faster and cheaper' },
    { id: 'medium', label: 'Medium', desc: 'Balanced' },
    { id: 'high', label: 'High', desc: 'Slower, more careful' },
  ];
  var SLASH_COMMANDS = [
    { cmd: '/plan', desc: 'Propose before changing' },
    { cmd: '/ask', desc: 'Answer without changes' },
    { cmd: '/compact', desc: 'Summarise older context' },
    { cmd: '/review', desc: 'Review my last change' },
    { cmd: '/manual', desc: 'Open Manual context' },
    { cmd: '/reset', desc: 'Reset context' },
  ];

  var state = {
    mounted: false,
    readonly: false,
    container: null,
    staleFn: function () { return true; },
    projects: [],
    models: [],
    providerKeys: [],
    quickSessions: [],
    sessionsByWorkspace: Object.create(null),
    consentByWorkspace: Object.create(null),
    filesByProject: Object.create(null),
    activeProjectId: null,
    activeSessionName: null,
    viewMode: 'normal',
    paneTab: null,
    moreView: null,
    showArchived: false,
    filterText: '',
    renaming: null,
    composerText: '',
    mode: 'agent',
    policy: 'ask',
    provider: 'openai',
    model: '',
    thinking: 'medium',
    folders: ['.'],
    lineComments: [],
    activeCommentSlot: null,
    applyState: null,
    publishState: null,
    denyOpenId: null,
    expandedRows: Object.create(null),
    expandedCmdFull: Object.create(null),
    stream: {
      controller: null,
      reconnectTimer: null,
      offline: false,
      loading: false,
      key: '',
      entries: [],
      tools: [],
      approvals: [],
      plan: null,
      checks: [],
      inbox: [],
      usage: null,
      generation: null,
      compactions: [],
      summary: null,
      changes: null,
      error: null,
      dirty: false,
      flushTimer: null,
      lastAnnouncedApproval: null,
    },
    projectListeners: new Set(),
    popover: null,
    acOpen: null,
    acIndex: 0,
    acItems: [],
  };

  function icon(name, cls) {
    return window.okbIcons ? window.okbIcons.svg(name, cls) : '';
  }

  function alive() {
    return state.mounted && !state.staleFn() && state.container && state.container.isConnected;
  }

  function authHeaders(extra) {
    var hdrs = { 'x-okb-token': window.OKB_TOKEN };
    var brain = document.getElementById('brain');
    if (brain && brain.value) hdrs['x-okb-brain'] = brain.value;
    return Object.assign(hdrs, extra || {});
  }

  async function rawApi(url, data) {
    var opts = { cache: 'no-store', headers: authHeaders() };
    if (data !== undefined) {
      opts.method = 'POST';
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(data);
    }
    var res = await fetch(url, opts);
    var payload = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var err = new Error(payload.error || ('Request failed (' + res.status + ').'));
      err.status = res.status;
      err.code = payload.code;
      err.changes = payload.changes;
      err.requested = payload.requested;
      throw err;
    }
    return payload.result;
  }

  function api(path, data) {
    return rawApi('/api/coding' + path, data);
  }

  function activeProject() {
    return state.projects.find(function (proj) { return proj.id === state.activeProjectId; }) || null;
  }

  function currentSessions(workspace) {
    return state.sessionsByWorkspace[workspace] || [];
  }

  function activeSessionSummary() {
    if (state.stream.summary && state.stream.summary.session === state.activeSessionName) return state.stream.summary;
    var proj = activeProject();
    if (!proj || !state.activeSessionName) return null;
    return currentSessions(proj.workspace).find(function (sess) { return sess.session === state.activeSessionName; }) || null;
  }

  function relativeTime(iso) {
    if (!iso) return '';
    var diff = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diff) || diff < 0) return 'now';
    var mins = Math.floor(diff / 60000);
    if (mins < 2) return 'now';
    if (mins < 60) return mins + ' m';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + ' h';
    var days = Math.floor(hrs / 24);
    if (days < 7) return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(iso).getDay()];
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function formatDuration(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
    if (ms < 1000) return ms + ' ms';
    return Math.round(ms / 1000) + ' s';
  }

  function providerHasKey(provider) {
    var mapped = provider === 'google' ? 'gemini' : provider;
    var proj = activeProject();
    if (proj && proj.provider === provider && proj.credential && proj.credential !== 'missing') return true;
    return state.providerKeys.some(function (entry) {
      return entry.provider === mapped && (entry.saved || entry.environment);
    });
  }

  function anyProviderKey() {
    if (state.models.length && state.projects.some(function (proj) { return proj.credential && proj.credential !== 'missing'; })) return true;
    return state.providerKeys.some(function (entry) { return entry.saved || entry.environment; });
  }

  function providerLabel(provider) {
    var entry = state.models.find(function (item) { return item.provider === provider; });
    return entry ? entry.label : provider;
  }

  function modelRecord(provider, modelId) {
    var entry = state.models.find(function (item) { return item.provider === provider; });
    if (!entry) return null;
    return entry.models.find(function (item) { return item.id === modelId; }) || null;
  }

  function syncWindowTitle() {
    var summary = activeSessionSummary();
    var pending = summary && summary.status === 'needs-approval';
    if (!pending) {
      for (var index = 0; index < state.projects.length; index++) {
        var rows = currentSessions(state.projects[index].workspace);
        var found = rows.find(function (row) { return row.status === 'needs-approval'; });
        if (found) {
          document.title = 'Needs approval · ' + found.title + ' — okbrain';
          return;
        }
      }
    }
    if (summary) {
      document.title = (pending ? 'Needs approval · ' : '') + summary.title + ' — okbrain';
      return;
    }
    var proj = activeProject();
    document.title = (proj ? proj.title + ' · Work' : 'Work') + ' — okbrain';
  }

  function announce(text) {
    var node = document.getElementById('work-live-announce');
    if (!node) return;
    node.textContent = '';
    setTimeout(function () { if (node.isConnected) node.textContent = text; }, 20);
  }

  /* ---- Unified Fetch-SSE Event Stream (zero polling) --------------------- */
  function stopStream() {
    if (state.stream.reconnectTimer) {
      clearTimeout(state.stream.reconnectTimer);
      state.stream.reconnectTimer = null;
    }
    if (state.stream.flushTimer) {
      clearTimeout(state.stream.flushTimer);
      state.stream.flushTimer = null;
    }
    if (state.stream.controller) {
      state.stream.controller.abort();
      state.stream.controller = null;
    }
    state.stream.key = '';
  }

  function notifyProjectListeners(event, data) {
    state.projectListeners.forEach(function (fn) {
      try { fn(event, data); } catch (_) {}
    });
  }

  function scheduleThreadFlush() {
    state.stream.dirty = true;
    if (state.stream.flushTimer) return;
    state.stream.flushTimer = setTimeout(function () {
      state.stream.flushTimer = null;
      if (!alive() || !state.stream.dirty) return;
      state.stream.dirty = false;
      renderThreadArea();
      renderComposerBar();
      renderSidebar();
      if (state.paneTab && window.okbShell && window.okbShell.pane.isOpen('work-inspector')) {
        renderInspectorBody();
      }
    }, 100);
  }

  function applyAgentEvents(events) {
    if (!Array.isArray(events)) return;
    var needChanges = false;
    events.forEach(function (ev) {
      if (!ev || !ev.type) return;
      if (ev.type === 'snapshot') {
        state.stream.entries = Array.isArray(ev.entries) ? ev.entries.slice() : [];
        state.stream.tools = Array.isArray(ev.tools) ? ev.tools.filter(function (s) { return s && s.status !== 'done'; }).map(function (s) {
          return { toolCallId: s.callId || s.toolCallId, toolName: s.name || s.toolName, args: s.args || {}, output: s.output || '' };
        }) : [];
        state.stream.inbox = Array.isArray(ev.inbox) ? ev.inbox.slice() : [];
        state.stream.compactions = Array.isArray(ev.compactions) ? ev.compactions.slice() : [];
        state.stream.usage = ev.usage || null;
        state.stream.generation = ev.generation || null;
      } else if (ev.type === 'entry_appended' && ev.entry) {
        state.stream.entries.push(ev.entry);
      } else if (ev.type === 'message_start') {
        state.stream.generation = { attempt: 1, message: ev.message };
      } else if (ev.type === 'message_update') {
        if (!state.stream.generation) state.stream.generation = { attempt: 1, message: { role: 'assistant', content: [] } };
        var msg = state.stream.generation.message || { role: 'assistant', content: [] };
        if (!Array.isArray(msg.content)) msg.content = [];
        (ev.changes || []).forEach(function (ch) {
          if (ch.type === 'message' && ch.message) {
            msg = ch.message;
          } else if (ch.type === 'text_start' || ch.type === 'thinking_start' || ch.type === 'toolcall_start' || ch.type === 'block') {
            msg.content[ch.contentIndex] = Object.assign({}, ch.block);
          } else if (ch.type === 'text_delta') {
            var cur = msg.content[ch.contentIndex] || { type: 'text', text: '' };
            cur.text = (cur.text || '') + ch.delta;
            msg.content[ch.contentIndex] = cur;
          } else if (ch.type === 'thinking_delta') {
            var curT = msg.content[ch.contentIndex] || { type: 'thinking', thinking: '' };
            curT.thinking = (curT.thinking || '') + ch.delta;
            msg.content[ch.contentIndex] = curT;
          }
        });
        state.stream.generation.message = msg;
      } else if (ev.type === 'message_end') {
        if (ev.entry) {
          var existingIdx = state.stream.entries.findIndex(function (item) { return item.id === ev.entry.id; });
          if (existingIdx >= 0) state.stream.entries[existingIdx] = ev.entry;
          else state.stream.entries.push(ev.entry);
        }
        state.stream.generation = null;
      } else if (ev.type === 'tool_execution_start') {
        var idx = state.stream.tools.findIndex(function (tool) { return tool.toolCallId === ev.toolCallId; });
        var slot = { toolCallId: ev.toolCallId, toolName: ev.toolName, args: ev.args || {}, output: '', startedAt: Date.now() };
        if (idx >= 0) state.stream.tools[idx] = slot;
        else state.stream.tools.push(slot);
      } else if (ev.type === 'tool_execution_update') {
        var target = state.stream.tools.find(function (tool) { return tool.toolCallId === ev.toolCallId; });
        if (target && ev.output) {
          if (typeof ev.output.set === 'string') target.output = ev.output.set;
          else {
            var out = target.output || '';
            if (ev.output.trimStart) out = out.slice(ev.output.trimStart);
            if (ev.output.append) out += ev.output.append;
            target.output = out;
          }
        }
      } else if (ev.type === 'tool_execution_end') {
        state.stream.tools = state.stream.tools.filter(function (tool) { return tool.toolCallId !== ev.toolCallId; });
        if (ev.entry) {
          var pos = state.stream.entries.findIndex(function (item) { return item.id === ev.entry.id; });
          if (pos >= 0) state.stream.entries[pos] = ev.entry;
          else state.stream.entries.push(ev.entry);
        }
        if (ev.toolName === 'edit' || ev.toolName === 'write' || ev.toolName === 'bash') needChanges = true;
      } else if (ev.type === 'inbox_update') {
        state.stream.inbox = Array.isArray(ev.items) ? ev.items.slice() : [];
      } else if (ev.type === 'usage_changed' && ev.usage) {
        state.stream.usage = ev.usage;
      } else if (ev.type === 'compaction_start') {
        state.stream.compactions = state.stream.compactions.concat([{ taskId: ev.taskId, reason: ev.reason }]);
      } else if (ev.type === 'compaction_end') {
        state.stream.compactions = state.stream.compactions.filter(function (item) { return item.taskId !== ev.taskId; });
      } else if (ev.type === 'task_failed' && ev.message) {
        state.stream.error = ev.message;
      } else if (ev.type === 'run_start') {
        state.stream.error = null;
      } else if (ev.type === 'run_end') {
        needChanges = true;
      }
    });
    if (needChanges) void refreshChanges();
    scheduleThreadFlush();
  }

  function updateSessionSummary(summary) {
    if (!summary) return;
    if (summary.session === state.activeSessionName) {
      state.stream.summary = summary;
      state.mode = summary.mode || state.mode;
      if (summary.provider) state.provider = summary.provider;
      if (summary.model) state.model = summary.model;
      if (summary.thinking) state.thinking = summary.thinking;
      if (Array.isArray(summary.checks)) state.stream.checks = summary.checks;
      if (summary.error) state.stream.error = summary.error;
    }
    var list = state.sessionsByWorkspace[summary.workspace] || [];
    var idx = list.findIndex(function (row) { return row.session === summary.session; });
    if (idx >= 0) list[idx] = summary;
    else list.unshift(summary);
    state.sessionsByWorkspace[summary.workspace] = list;
    syncWindowTitle();
    var pending = (summary.approvals || []).find(function (item) { return item.decision === null; });
    if (pending && pending.id !== state.stream.lastAnnouncedApproval) {
      state.stream.lastAnnouncedApproval = pending.id;
      announce('Needs approval: run ' + pending.command);
    }
    scheduleThreadFlush();
  }

  function connectStream(attempt) {
    var proj = activeProject();
    if (!proj || !alive()) {
      stopStream();
      return;
    }
    var sess = state.activeSessionName;
    var params = new URLSearchParams();
    params.set('project', proj.id);
    if (sess) {
      params.set('workspace', proj.workspace);
      params.set('session', sess);
    }
    var key = params.toString();
    if (state.stream.key === key && state.stream.controller && !state.stream.offline) return;
    stopStream();
    state.stream.key = key;
    var controller = new AbortController();
    state.stream.controller = controller;
    if (sess) state.stream.loading = true;
    var retryCount = attempt || 0;

    fetch('/api/coding/agent/events?' + key, {
      method: 'GET',
      headers: authHeaders({ accept: 'text/event-stream' }),
      cache: 'no-store',
      signal: controller.signal,
    }).then(async function (res) {
      if (!res.ok || !res.body) throw new Error('Stream HTTP ' + res.status);
      state.stream.offline = false;
      retryCount = 0;
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buffer = '';
      var eventName = 'message';
      var dataLines = [];
      function emitFrame() {
        if (!dataLines.length) return;
        var raw = dataLines.join('\n');
        var evName = eventName;
        eventName = 'message';
        dataLines = [];
        var parsed;
        try { parsed = JSON.parse(raw); } catch (_) { return; }
        if (controller.signal.aborted || !alive()) return;
        if (evName === 'snapshot') {
          state.stream.loading = false;
          state.stream.entries = Array.isArray(parsed.entries) ? parsed.entries.slice() : [];
          state.stream.tools = Array.isArray(parsed.tools) ? parsed.tools.filter(function (s) { return s && s.status !== 'done'; }).map(function (s) {
            return { toolCallId: s.callId || s.toolCallId, toolName: s.name || s.toolName, args: s.args || {}, output: s.output || '' };
          }) : [];
          state.stream.approvals = Array.isArray(parsed.approvals) ? parsed.approvals.slice() : [];
          state.stream.plan = parsed.plan || null;
          state.stream.checks = Array.isArray(parsed.checks) ? parsed.checks.slice() : ((parsed.session && parsed.session.checks) || []);
          state.stream.inbox = Array.isArray(parsed.inbox) ? parsed.inbox.slice() : [];
          state.stream.usage = parsed.usage || null;
          state.stream.generation = parsed.generation || null;
          state.stream.compactions = Array.isArray(parsed.compactions) ? parsed.compactions.slice() : [];
          state.stream.error = (parsed.session && parsed.session.error) || null;
          if (parsed.session) updateSessionSummary(parsed.session);
          void refreshChanges();
          scheduleThreadFlush();
        } else if (evName === 'events') {
          applyAgentEvents(parsed);
        } else if (evName === 'session') {
          updateSessionSummary(parsed);
        } else if (evName === 'approvals') {
          state.stream.approvals = Array.isArray(parsed) ? parsed : [];
          scheduleThreadFlush();
        } else if (evName === 'plan') {
          state.stream.plan = parsed || null;
          scheduleThreadFlush();
        } else if (evName === 'checks') {
          state.stream.checks = Array.isArray(parsed) ? parsed : [];
          scheduleThreadFlush();
        } else if (evName === 'project_import' || evName === 'project_evaluation' || evName === 'project_run') {
          notifyProjectListeners(evName, parsed);
        }
      }
      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        var lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (var idx = 0; idx < lines.length; idx++) {
          var line = lines[idx];
          if (line === '') emitFrame();
          else if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }
      }
      if (!controller.signal.aborted && alive()) throw new Error('Stream closed');
    }).catch(function () {
      if (controller.signal.aborted || !alive()) return;
      state.stream.loading = false;
      state.stream.offline = true;
      state.stream.controller = null;
      scheduleThreadFlush();
      var delay = Math.min(8000, 1000 * Math.pow(2, retryCount));
      state.stream.reconnectTimer = setTimeout(function () {
        state.stream.reconnectTimer = null;
        if (alive()) connectStream(retryCount + 1);
      }, delay);
    });
  }

  async function refreshChanges() {
    var proj = activeProject();
    if (!proj || !state.activeSessionName) {
      state.stream.changes = null;
      return;
    }
    try {
      var res = await api('/agent/changes?workspace=' + encodeURIComponent(proj.workspace) + '&session=' + encodeURIComponent(state.activeSessionName));
      if (!alive()) return;
      state.stream.changes = res;
      scheduleThreadFlush();
    } catch (_) {}
  }

  async function refreshProjectSessions(workspace) {
    try {
      var res = await api('/agent/sessions?workspace=' + encodeURIComponent(workspace));
      if (!alive()) return;
      state.sessionsByWorkspace[workspace] = (res && Array.isArray(res.sessions)) ? res.sessions : [];
      syncWindowTitle();
      renderSidebar();
    } catch (_) {}
  }

  async function refreshProjectConsent(workspace) {
    try {
      var res = await api('/agent/consent?workspace=' + encodeURIComponent(workspace));
      if (!alive()) return null;
      state.consentByWorkspace[workspace] = res;
      // Every project's consent is cached, but only the active project's
      // settings reach the composer: mount refreshes all projects at once and
      // they can answer in any order.
      var active = activeProject();
      if (res && res.consent && active && active.workspace === workspace) {
        state.provider = res.consent.provider;
        state.model = res.consent.model;
        state.policy = res.consent.policy;
        state.folders = res.consent.folders || ['.'];
      }
      return res;
    } catch (_) {
      return null;
    }
  }

  async function ensureProjectFiles(project) {
    if (!project) return [];
    if (state.filesByProject[project.id]) return state.filesByProject[project.id];
    try {
      var res = await api('/projects/' + encodeURIComponent(project.id) + '/files-preview');
      state.filesByProject[project.id] = (res && Array.isArray(res.paths)) ? res.paths : [];
      return state.filesByProject[project.id];
    } catch (_) {
      return [];
    }
  }

  /* ---- Popover helper (menus with descriptions, Esc/click-outside) ------- */
  function closePopover(restoreFocus) {
    if (!state.popover) return;
    var prev = state.popover;
    state.popover = null;
    if (prev.el && prev.el.parentNode) prev.el.remove();
    if (prev.trigger) prev.trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && prev.trigger && prev.trigger.isConnected) prev.trigger.focus();
  }

  function openPopover(trigger, renderFn, label) {
    if (state.popover && state.popover.trigger === trigger) {
      closePopover(true);
      return;
    }
    closePopover(false);
    var box = document.createElement('div');
    box.className = 'work-popover';
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', label || 'Menu');
    renderFn(box, function () { closePopover(false); });
    document.body.appendChild(box);
    var rect = trigger.getBoundingClientRect();
    var boxRect = box.getBoundingClientRect();
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - boxRect.width - 8));
    var above = rect.top - boxRect.height - 6;
    var below = rect.bottom + 6;
    if (below + boxRect.height <= window.innerHeight - 8) {
      box.style.top = below + 'px';
    } else if (above >= 8) {
      box.style.top = above + 'px';
    } else {
      box.style.top = Math.max(8, window.innerHeight - boxRect.height - 8) + 'px';
    }
    box.style.left = left + 'px';
    trigger.setAttribute('aria-expanded', 'true');
    state.popover = { el: box, trigger: trigger };
    var first = box.querySelector('button:not(:disabled), a');
    if (first) first.focus();
  }

  /* ---- Unified Diff Parser (zero external deps) -------------------------- */
  function parseUnifiedDiff(diffText) {
    if (!diffText) return [];
    var files = [];
    var lines = diffText.split('\n');
    var current = null;
    var oldLine = 0;
    var newLine = 0;
    for (var index = 0; index < lines.length; index++) {
      var line = lines[index];
      if (line.startsWith('diff --git ')) {
        var match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
        current = { path: match ? match[2] : line.slice(11), rows: [], additions: 0, deletions: 0 };
        files.push(current);
      } else if (!current) {
        continue;
      } else if (line.startsWith('+++ b/')) {
        current.path = line.slice(6);
      } else if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file') || line.startsWith('similarity ') || line.startsWith('rename ')) {
        continue;
      } else if (line.startsWith('@@')) {
        var hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
        if (hunk) {
          oldLine = Number(hunk[1]);
          newLine = Number(hunk[2]);
        }
        current.rows.push({ kind: 'hunk', text: line });
      } else if (line.startsWith('+')) {
        current.additions++;
        current.rows.push({ kind: 'add', oldNum: '', newNum: newLine++, text: line.slice(1) });
      } else if (line.startsWith('-')) {
        current.deletions++;
        current.rows.push({ kind: 'del', oldNum: oldLine++, newNum: '', text: line.slice(1) });
      } else if (line.startsWith(' ')) {
        current.rows.push({ kind: 'ctx', oldNum: oldLine++, newNum: newLine++, text: line.slice(1) });
      }
    }
    return files;
  }

  /* ---- Thread Model Extraction (entries -> structured steps) ------------- */
  function extractThreadItems() {
    var entries = state.stream.entries || [];
    var toolResults = Object.create(null);
    entries.forEach(function (entry) {
      var message = entry && entry.model && entry.model[0];
      if (message && message.role === 'toolResult' && message.toolCallId) {
        toolResults[message.toolCallId] = { entry: entry, message: message };
      }
    });

    var items = [];
    entries.forEach(function (entry) {
      if (!entry || !entry.model || !entry.model.length) return;
      var message = entry.model[0];
      if (message.role === 'user') {
        var text = typeof message.content === 'string'
          ? message.content
          : (Array.isArray(message.content) ? message.content.map(function (b) { return b.type === 'text' ? b.text : ''; }).join('') : '');
        if (text.trim()) items.push({ kind: 'user', id: entry.id, text: text });
      } else if (message.role === 'assistant') {
        var blocks = Array.isArray(message.content) ? message.content : [];
        blocks.forEach(function (block, blockIdx) {
          if (block.type === 'thinking' && block.thinking) {
            items.push({ kind: 'thinking', id: entry.id + ':t' + blockIdx, text: block.thinking });
          } else if (block.type === 'text' && block.text && block.text.trim()) {
            items.push({ kind: 'assistant', id: entry.id + ':x' + blockIdx, text: block.text });
          } else if (block.type === 'toolCall') {
            var res = toolResults[block.id];
            var resultMsg = res ? res.message : null;
            var resultText = resultMsg && Array.isArray(resultMsg.content)
              ? resultMsg.content.map(function (b) { return b.type === 'text' ? b.text : ''; }).join('\n')
              : '';
            var isError = Boolean(resultMsg && resultMsg.isError);
            var diagnostics = (res && res.entry && res.entry.data && res.entry.data.diagnostics) || [];
            var waitingApp = !res && (state.stream.approvals || []).some(function (a) { return a.callId === block.id && a.decision === null; });
            items.push({
              kind: 'tool',
              id: block.id || (entry.id + ':c' + blockIdx),
              name: block.name,
              args: block.arguments || {},
              resultText: resultText,
              isError: isError,
              hasResult: Boolean(res),
              waitingApproval: waitingApp,
              diagnostics: diagnostics,
              running: !res && !waitingApp && state.stream.tools.some(function (t) { return t.toolCallId === block.id; }),
            });
          }
        });
      }
    });

    if (state.stream.generation && state.stream.generation.message) {
      var partial = state.stream.generation.message;
      var pBlocks = Array.isArray(partial.content) ? partial.content : [];
      pBlocks.forEach(function (block, idx) {
        if (block.type === 'text' && block.text) {
          items.push({ kind: 'assistant', id: 'live-' + idx, text: block.text, streaming: true });
        }
      });
    }

    (state.stream.tools || []).forEach(function (slot) {
      var callId = slot && (slot.toolCallId || slot.callId);
      var toolName = slot && (slot.toolName || slot.name);
      if (!callId || !toolName) return;
      var existing = items.find(function (item) { return item.kind === 'tool' && item.id === callId; });
      if (!existing) {
        items.push({
          kind: 'tool',
          id: callId,
          name: toolName,
          args: slot.args || {},
          resultText: slot.output || '',
          isError: false,
          hasResult: false,
          waitingApproval: false,
          diagnostics: [],
          running: true,
        });
      } else if (slot.output) {
        existing.resultText = slot.output;
      }
    });

    return items;
  }

  function toolCategory(name) {
    if (name === 'read' || name === 'map_search' || name === 'map_checks' || name === 'map_facts' || name === 'last_commit') return 'explore';
    if (name === 'edit' || name === 'write') return 'edit';
    if (name === 'bash') return 'cmd';
    return 'other';
  }

  function isRefusedTool(item) {
    if (!item.isError) return false;
    return /okbrain refused|okbrain never lets the agent publish|outside the permitted|not available to the agent/i.test(item.resultText);
  }

  function exitCodeOf(item) {
    if (!item.isError) return 0;
    for (var i = 0; i < (item.diagnostics || []).length; i++) {
      var m = /Command exited with code (\d+)/.exec(item.diagnostics[i].message || '');
      if (m) return Number(m[1]);
    }
    var match = /exit(?:ed with)? code (\d+)/i.exec(item.resultText || '');
    return match ? Number(match[1]) : 1;
  }

  function singleToolLabel(item) {
    var args = item.args || {};
    if (isRefusedTool(item)) {
      var firstLine = (item.resultText || '').split('\n').map(function (l) { return l.trim(); }).find(Boolean) || 'Refused';
      if (item.name === 'bash') return 'Refused ' + (args.command || 'command') + ' · ' + firstLine.replace(/^okbrain never lets the agent publish[^:]*:?\s*/i, 'the agent never pushes');
      return 'Refused to ' + item.name + ' ' + (args.path || '') + ' · ' + firstLine.replace(/^okbrain refused[^:]*:\s*/i, '');
    }
    if (item.name === 'read') return 'Read ' + (args.path || 'file') + (args.offset ? ' L' + args.offset : '');
    if (item.name === 'write') return 'Created ' + (args.path || 'file');
    if (item.name === 'edit') return 'Edited ' + (args.path || 'file');
    if (item.name === 'bash') {
      if (item.waitingApproval) return 'Waiting for approval · ' + (args.command || 'command');
      if (item.running || !item.hasResult) return 'Running ' + (args.command || 'command');
      return 'Ran ' + (args.command || 'command') + ' · exit ' + exitCodeOf(item);
    }
    if (item.name === 'map_search') return 'Searched the code map for "' + (args.query || '') + '"';
    if (item.name === 'map_checks') return 'Looked up recorded checks';
    if (item.name === 'map_facts') return 'Checked code map facts';
    if (item.name === 'last_commit') return 'Read the last commit';
    if (item.name === 'submit_plan') return 'Proposed a plan';
    return item.name;
  }

  function groupNormalItems(items) {
    if (state.viewMode === 'detailed') return items.map(function (it) { return it.kind === 'tool' ? { kind: 'tool-group', id: it.id, cat: toolCategory(it.name), items: [it] } : it; });
    var grouped = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.kind === 'thinking') continue;
      if (item.kind !== 'tool' || isRefusedTool(item) || item.name === 'submit_plan') {
        grouped.push(item.kind === 'tool' ? { kind: 'tool-group', id: item.id, cat: toolCategory(item.name), items: [item] } : item);
        continue;
      }
      var cat = toolCategory(item.name);
      var prev = grouped[grouped.length - 1];
      if (prev && prev.kind === 'tool-group' && prev.cat === cat && !prev.items.some(isRefusedTool) && !item.running && !prev.items.some(function (x) { return x.running; })) {
        prev.items.push(item);
      } else {
        grouped.push({ kind: 'tool-group', id: item.id, cat: cat, items: [item] });
      }
    }
    return grouped;
  }

  function groupLabel(group) {
    if (group.items.length === 1) return singleToolLabel(group.items[0]);
    if (group.cat === 'explore') {
      var uniquePaths = new Set(group.items.map(function (it) { return (it.args && it.args.path) || it.id; }));
      return 'Explored ' + uniquePaths.size + (uniquePaths.size === 1 ? ' file' : ' files');
    }
    if (group.cat === 'cmd') {
      var failed = group.items.filter(function (it) { return it.isError; }).length;
      return 'Ran ' + group.items.length + ' commands' + (failed ? ' · ' + failed + ' failed' : '');
    }
    if (group.cat === 'edit') {
      var edited = new Set(group.items.map(function (it) { return (it.args && it.args.path) || it.id; }));
      return 'Edited ' + edited.size + (edited.size === 1 ? ' file' : ' files');
    }
    return group.items.length + ' steps';
  }

  function buildToolDetailNode(item) {
    var box = document.createElement('div');
    box.className = 'work-activity-detail';
    if (item.name === 'bash') {
      var approval = (state.stream.approvals || []).find(function (a) { return a.callId === item.id; });
      var meta = document.createElement('div');
      meta.className = 'muted';
      var how = approval
        ? (approval.decision === 'allow-once' ? 'allowed once by you' : approval.decision === 'allow-always' ? 'always allowed by you' : approval.decision || 'waiting')
        : 'approved command';
      meta.textContent = 'Folder  Isolated copy · ' + how;
      box.appendChild(meta);
    }
    var raw = item.resultText || '';
    if (item.name === 'edit' && item.args && Array.isArray(item.args.edits)) {
      var lines = [];
      item.args.edits.forEach(function (ed) {
        if (ed.oldText) String(ed.oldText).split('\n').forEach(function (l) { lines.push('- ' + l); });
        if (ed.newText) String(ed.newText).split('\n').forEach(function (l) { lines.push('+ ' + l); });
      });
      var preEdit = document.createElement('pre');
      preEdit.textContent = lines.join('\n') || raw || '(edited)';
      box.appendChild(preEdit);
      return box;
    }
    var allLines = raw.split('\n');
    var showFull = Boolean(state.expandedCmdFull[item.id]);
    var limit = item.name === 'bash' ? 200 : 12;
    if (!showFull && allLines.length > limit) {
      var omitted = allLines.length - limit;
      var shown = item.name === 'bash' ? allLines.slice(-limit) : allLines.slice(0, limit);
      var moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'work-btn sm';
      moreBtn.textContent = item.name === 'bash'
        ? ('Show ' + omitted.toLocaleString() + ' earlier lines')
        : ('Show ' + omitted.toLocaleString() + ' more lines');
      moreBtn.addEventListener('click', function () {
        state.expandedCmdFull[item.id] = true;
        renderThreadArea();
      });
      var prePart = document.createElement('pre');
      prePart.textContent = shown.join('\n');
      if (item.name === 'bash') box.append(moreBtn, prePart);
      else box.append(prePart, moreBtn);
    } else {
      var pre = document.createElement('pre');
      pre.textContent = raw || (item.running ? 'Running…' : '(no output)');
      box.appendChild(pre);
    }
    return box;
  }

  /* ---- Sidebar Rendering (inside #shell-work-nav) ------------------------ */
  function renderSidebar() {
    var listHost = document.getElementById('work-sidebar-list');
    var filterInput = document.getElementById('work-session-filter');
    if (!listHost) return;
    if (filterInput && filterInput.value !== state.filterText) filterInput.value = state.filterText;
    listHost.replaceChildren();
    var query = state.filterText.trim().toLowerCase();
    var hasArchived = false;

    state.projects.forEach(function (proj) {
      var group = document.createElement('section');
      group.className = 'work-proj-group';
      group.setAttribute('aria-label', proj.title);

      var head = document.createElement('div');
      head.className = 'work-proj-head';
      var titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'work-proj-title';
      titleBtn.textContent = proj.title;
      if (proj.id === state.activeProjectId && !state.activeSessionName) titleBtn.setAttribute('aria-current', 'true');
      titleBtn.addEventListener('click', function () {
        selectProject(proj.id, null);
      });
      var menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'shell-icon-btn';
      menuBtn.setAttribute('aria-label', 'Project actions for ' + proj.title);
      menuBtn.setAttribute('aria-haspopup', 'menu');
      menuBtn.setAttribute('aria-expanded', 'false');
      menuBtn.innerHTML = icon('more');
      menuBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openProjectMenu(menuBtn, proj);
      });
      head.append(titleBtn, menuBtn);
      group.appendChild(head);

      var sessions = currentSessions(proj.workspace);
      var visible = sessions.filter(function (sess) {
        if (sess.archived) {
          hasArchived = true;
          if (!state.showArchived) return false;
        }
        if (!query) return true;
        var hay = [sess.title, sess.session, sess.branch, sess.request || '', proj.title].join(' ').toLowerCase();
        return hay.indexOf(query) !== -1;
      });

      if (!visible.length) {
        var empty = document.createElement('div');
        empty.className = 'work-proj-empty';
        empty.textContent = query ? 'No matching sessions' : 'No sessions yet';
        group.appendChild(empty);
      } else {
        visible.forEach(function (sess) {
          var row = document.createElement('div');
          row.className = 'work-sess-row';
          var isCurrent = proj.id === state.activeProjectId && sess.session === state.activeSessionName;
          if (isCurrent) row.setAttribute('aria-current', 'page');

          var isRenaming = state.renaming && state.renaming.workspace === proj.workspace && state.renaming.session === sess.session;
          if (isRenaming) {
            var input = document.createElement('input');
            input.type = 'text';
            input.className = 'work-sess-rename-input';
            input.value = sess.title;
            input.maxLength = 80;
            input.setAttribute('aria-label', 'Rename session');
            var commitRename = async function () {
              var next = input.value.trim();
              state.renaming = null;
              if (next && next !== sess.title) {
                try {
                  var updated = await api('/agent/rename', { workspace: proj.workspace, session: sess.session, title: next });
                  updateSessionSummary(updated);
                } catch (_) {}
              }
              renderSidebar();
              renderHeader();
            };
            input.addEventListener('keydown', function (ev) {
              if (ev.key === 'Enter') { ev.preventDefault(); void commitRename(); }
              else if (ev.key === 'Escape') { ev.preventDefault(); state.renaming = null; renderSidebar(); }
            });
            input.addEventListener('blur', function () { void commitRename(); });
            row.appendChild(input);
            setTimeout(function () { if (input.isConnected) { input.focus(); input.select(); } }, 0);
          } else {
            var top = document.createElement('div');
            top.className = 'work-sess-row-top';
            var nameBtn = document.createElement('button');
            nameBtn.type = 'button';
            nameBtn.className = 'work-sess-name';
            nameBtn.textContent = sess.title;
            nameBtn.addEventListener('click', function () {
              selectProject(proj.id, sess.session);
            });
            top.appendChild(nameBtn);
            row.appendChild(top);
          }

          var meta = document.createElement('div');
          meta.className = 'work-sess-meta';
          var st = STATUS_META[sess.status] || STATUS_META.done;
          var stSpan = document.createElement('span');
          stSpan.className = 'work-sess-status ' + st.cls;
          stSpan.innerHTML = icon(st.icon) + '<span>' + esc(st.label) + '</span>';
          var timeSpan = document.createElement('span');
          timeSpan.className = 'work-sess-time';
          timeSpan.textContent = relativeTime(sess.created);
          meta.append(stSpan, timeSpan);
          if (!state.readonly) {
            var archBtn = document.createElement('button');
            archBtn.type = 'button';
            archBtn.className = 'work-sess-archive';
            archBtn.textContent = sess.archived ? 'Restore' : 'Archive';
            archBtn.addEventListener('click', function (ev) {
              ev.stopPropagation();
              void toggleArchive(proj.workspace, sess.session, !sess.archived);
            });
            meta.appendChild(archBtn);
          }
          row.appendChild(meta);
          group.appendChild(row);
        });
      }
      listHost.appendChild(group);
    });

    var quickRows = (state.quickSessions || []).filter(function (qs) {
      if (!query) return true;
      return String(qs.session || '').toLowerCase().indexOf(query) !== -1;
    });
    var qGroup = document.createElement('section');
    qGroup.className = 'work-proj-group';
    qGroup.setAttribute('aria-label', 'Quick sessions');
    var qHead = document.createElement('div');
    qHead.className = 'work-proj-head';
    var qBtn = document.createElement('button');
    qBtn.type = 'button';
    qBtn.className = 'work-proj-title';
    qBtn.textContent = 'Quick sessions';
    qBtn.addEventListener('click', function () { location.hash = '#coding/standalone'; });
    qHead.appendChild(qBtn);
    qGroup.appendChild(qHead);
    quickRows.slice(0, 5).forEach(function (qs) {
      var qRow = document.createElement('a');
      qRow.className = 'work-sess-row';
      qRow.href = '#coding/standalone';
      qRow.innerHTML = '<span class="work-sess-name">' + esc(qs.session) + '</span>' +
        '<div class="work-sess-meta"><span class="work-sess-status work-st-done">' + icon('check') + '<span>Done</span></span>' +
        '<span>' + esc(relativeTime(qs.updatedAt)) + '</span></div>';
      qGroup.appendChild(qRow);
    });
    listHost.appendChild(qGroup);

    if (hasArchived) {
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'work-sidebar-toggle';
      toggle.textContent = state.showArchived ? 'Hide archived' : 'Show archived';
      toggle.addEventListener('click', function () {
        state.showArchived = !state.showArchived;
        renderSidebar();
      });
      listHost.appendChild(toggle);
    }

    if (state.stream.offline) {
      var off = document.createElement('div');
      off.className = 'work-banner warn';
      off.innerHTML = '<span>Offline</span>';
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'work-btn sm';
      retry.textContent = 'Retry now';
      retry.addEventListener('click', function () { connectStream(0); });
      off.appendChild(retry);
      listHost.appendChild(off);
    }
  }

  function openProjectMenu(trigger, proj) {
    openPopover(trigger, function (box, close) {
      var items = [
        { label: 'New session', run: function () { selectProject(proj.id, null); } },
        { label: 'Project settings', run: function () { selectProject(proj.id, state.activeSessionName); openMoreItem('project-settings'); } },
        { label: 'Code map', run: function () { selectProject(proj.id, state.activeSessionName); openMoreItem('code-map'); } },
        { label: 'GitHub', run: function () { selectProject(proj.id, state.activeSessionName); openMoreItem('github'); } },
        { label: 'Team access', run: function () { selectProject(proj.id, state.activeSessionName); openMoreItem('team-access'); } },
      ];
      if (!state.readonly) items.push({ label: 'New project…', run: function () { openNewProjectDialog('github'); } });
      items.forEach(function (item) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-popover-item';
        btn.setAttribute('role', 'menuitem');
        btn.textContent = item.label;
        btn.addEventListener('click', function () { close(); item.run(); });
        box.appendChild(btn);
      });
    }, 'Project menu');
  }

  /* ---- Primary Button Budget: at most 1 primary button on screen --------- */
  function hasHigherPriorityPrimary() {
    var summary = activeSessionSummary();
    var hasPendingApproval = Boolean(summary && (summary.approvals || []).some(function (a) { return a.decision === null; }));
    var hasPendingPlan = Boolean(summary && state.stream.plan && state.stream.plan.plan && !state.stream.plan.approved && summary.mode === 'plan');
    var hasPendingComments = state.paneTab === 'changes' && state.lineComments.length > 0 && window.okbShell && window.okbShell.pane.isOpen('work-inspector');
    var hasApplyOrPublishPrimary = state.paneTab === 'changes' && window.okbShell && window.okbShell.pane.isOpen('work-inspector') && (Boolean(state.applyState) || Boolean(state.publishState));
    return hasPendingApproval || hasPendingPlan || hasPendingComments || hasApplyOrPublishPrimary;
  }

  /* ---- Main Column Rendering --------------------------------------------- */
  function renderMain() {
    if (!alive()) return;
    var root = state.container;
    root.innerHTML = '';
    var wrap = document.createElement('div');
    wrap.className = 'work-root';
    var live = document.createElement('div');
    live.id = 'work-live-announce';
    live.className = 'work-sr';
    live.setAttribute('aria-live', 'assertive');
    wrap.appendChild(live);

    if (!state.projects.length) {
      renderNoProject(wrap);
      root.appendChild(wrap);
      return;
    }

    var proj = activeProject();
    if (!proj) {
      state.activeProjectId = state.projects[0].id;
      proj = state.projects[0];
    }

    if (!state.activeSessionName) {
      root.appendChild(wrap);
      renderNewSessionScreen(wrap, proj);
      return;
    }

    var headerHost = document.createElement('div');
    headerHost.id = 'work-thread-header';
    var scrollHost = document.createElement('div');
    scrollHost.id = 'work-thread-scroll';
    scrollHost.className = 'work-thread-scroll';
    var composerHost = document.createElement('div');
    composerHost.id = 'work-composer-shell';
    composerHost.className = 'work-composer-shell';
    wrap.append(headerHost, scrollHost, composerHost);
    root.appendChild(wrap);

    renderHeader();
    renderThreadArea();
    renderComposerBar();
  }

  function renderNoProject(wrap) {
    var box = document.createElement('div');
    box.className = 'work-empty-wrap';
    var h1 = document.createElement('h1');
    h1.textContent = 'Start with a project';
    var grid = document.createElement('div');
    grid.className = 'work-choice-grid';

    var ghCard = document.createElement('section');
    ghCard.className = 'work-choice-card';
    ghCard.innerHTML = '<h2>From GitHub</h2><p>Pick one of your repositories. okbrain keeps a private copy.</p>';
    var ghBtn = document.createElement('button');
    ghBtn.type = 'button';
    ghBtn.className = 'work-btn primary';
    ghBtn.textContent = 'Choose a repository';
    ghBtn.disabled = state.readonly;
    ghBtn.addEventListener('click', function () { openNewProjectDialog('github'); });
    ghCard.appendChild(ghBtn);

    var localCard = document.createElement('section');
    localCard.className = 'work-choice-card';
    localCard.innerHTML = '<h2>Local folder</h2><p>Use a folder on this computer. Your folder changes only when you apply a reviewed diff.</p>';
    var localBtn = document.createElement('button');
    localBtn.type = 'button';
    localBtn.className = 'work-btn';
    localBtn.textContent = 'Choose a folder';
    localBtn.disabled = state.readonly;
    localBtn.addEventListener('click', function () { openNewProjectDialog('local'); });
    localCard.appendChild(localBtn);

    grid.append(ghCard, localCard);
    var foot = document.createElement('p');
    foot.className = 'work-choice-foot';
    foot.textContent = state.readonly
      ? 'This server is read-only. Open Settings to choose a writable brain.'
      : 'Manual context, quick sessions and team access are under More.';
    box.append(h1, grid, foot);
    wrap.appendChild(box);
  }

  function renderNewSessionScreen(wrap, proj) {
    var center = document.createElement('div');
    center.className = 'work-centered';
    var title = document.createElement('h1');
    title.className = 'work-centered-title';
    title.textContent = proj.title;
    var composerHost = document.createElement('div');
    composerHost.id = 'work-composer-shell';
    center.append(title, composerHost);

    if (!state.readonly && anyProviderKey()) {
      var suggs = document.createElement('div');
      suggs.className = 'work-suggestions';
      [
        { label: 'Explain this codebase', mode: 'ask', prompt: 'Explain how this codebase is organised and where the main entry points live.' },
        { label: 'Fix a failing test', mode: 'agent', prompt: 'Find any failing test in this project, diagnose the root cause, fix it, and verify.' },
        { label: 'Review my last change', mode: 'ask', prompt: 'Review my last change using the last commit and point out any bugs, missing tests, or edge cases.' },
      ].forEach(function (chip) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-btn sm';
        btn.textContent = chip.label;
        btn.addEventListener('click', function () {
          state.mode = chip.mode;
          state.composerText = chip.prompt;
          void submitComposer('followUp');
        });
        suggs.appendChild(btn);
      });
      center.appendChild(suggs);
    }

    var consentInfo = state.consentByWorkspace[proj.workspace];
    if (consentInfo && consentInfo.uncommittedChanges) {
      var note = document.createElement('p');
      note.className = 'work-uncommitted-note';
      note.textContent = 'Your checkout has uncommitted changes. They are not in the isolated copy.';
      center.appendChild(note);
    }

    wrap.appendChild(center);
    renderComposerBar();
  }

  function renderHeader() {
    var host = document.getElementById('work-thread-header');
    var summary = activeSessionSummary();
    if (!host || !summary) return;
    host.innerHTML = '';
    var header = document.createElement('header');
    header.className = 'work-header';

    var main = document.createElement('div');
    main.className = 'work-header-main';
    var row1 = document.createElement('div');
    row1.className = 'work-header-title-row';
    var h1 = document.createElement('h1');
    h1.className = 'work-header-title';
    h1.textContent = summary.title;
    var st = STATUS_META[summary.status] || STATUS_META.done;
    var pill = document.createElement('span');
    pill.className = 'work-status-pill ' + st.cls;
    pill.innerHTML = icon(st.icon) + '<span>' + esc(st.label) + '</span>';
    row1.append(h1, pill);

    var row2 = document.createElement('div');
    row2.className = 'work-header-sub';
    var branchInfo = document.createElement('span');
    branchInfo.textContent = 'Isolated copy · ' + summary.branch;
    row2.appendChild(branchInfo);

    var ch = state.stream.changes;
    if (ch && ch.files && ch.files.length) {
      var diffChip = document.createElement('button');
      diffChip.type = 'button';
      diffChip.className = 'work-chip';
      diffChip.setAttribute('aria-label', 'Open Changes: +' + ch.insertions + ' -' + ch.deletions);
      diffChip.innerHTML = '<span class="work-diff-add">+' + ch.insertions + '</span><span class="work-diff-del">−' + ch.deletions + '</span>';
      diffChip.addEventListener('click', function () { openInspector('changes'); });
      row2.appendChild(diffChip);
    }
    main.append(row1, row2);

    var actions = document.createElement('div');
    actions.className = 'work-header-actions';
    var seg = document.createElement('div');
    seg.className = 'work-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Activity detail');
    ['normal', 'detailed'].forEach(function (mode) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = mode === 'normal' ? 'Normal' : 'Detailed';
      b.setAttribute('aria-pressed', String(state.viewMode === mode));
      b.addEventListener('click', function () {
        state.viewMode = mode;
        renderHeader();
        renderThreadArea();
      });
      seg.appendChild(b);
    });

    var paneBtn = document.createElement('button');
    paneBtn.type = 'button';
    paneBtn.className = 'work-btn sm';
    paneBtn.textContent = 'Pane';
    paneBtn.setAttribute('aria-expanded', String(Boolean(state.paneTab && window.okbShell && window.okbShell.pane.isOpen('work-inspector'))));
    paneBtn.addEventListener('click', function () { toggleInspector(state.paneTab || 'changes'); });

    var moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'shell-icon-btn';
    moreBtn.setAttribute('aria-label', 'Session actions');
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.innerHTML = icon('more');
    moreBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openSessionMenu(moreBtn, summary);
    });

    actions.append(seg, paneBtn, moreBtn);
    header.append(main, actions);
    host.appendChild(header);
  }

  function openSessionMenu(trigger, summary) {
    var proj = activeProject();
    if (!proj) return;
    openPopover(trigger, function (box, close) {
      var sec = document.createElement('div');
      sec.className = 'work-popover-sec';
      sec.textContent = 'This session';
      box.appendChild(sec);
      var rows = [
        { label: 'Rename', disabled: state.readonly, run: function () { state.renaming = { workspace: proj.workspace, session: summary.session }; renderSidebar(); } },
        { label: summary.archived ? 'Restore' : 'Archive', disabled: state.readonly, run: function () { void toggleArchive(proj.workspace, summary.session, !summary.archived); } },
        { label: 'Alternative reviews', run: function () { openMoreItem('alternative-reviews'); } },
        { label: 'Compact context', disabled: state.readonly, run: function () { void runCompact(); } },
        { label: 'Reset context', disabled: state.readonly, run: function () { void runReset(); } },
        { label: 'Details', run: function () { openInspector('context'); } },
        { label: 'Delete…', disabled: state.readonly, run: function () { openDeleteDialog(proj.workspace, summary); } },
      ];
      rows.forEach(function (row) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-popover-item';
        btn.setAttribute('role', 'menuitem');
        btn.disabled = Boolean(row.disabled);
        btn.textContent = row.label;
        btn.addEventListener('click', function () { close(); row.run(); });
        box.appendChild(btn);
      });
    }, 'Session menu');
  }

  function renderThreadArea() {
    var scrollHost = document.getElementById('work-thread-scroll');
    if (!scrollHost) return;
    var atBottom = (scrollHost.scrollHeight - scrollHost.scrollTop - scrollHost.clientHeight) < 80;
    var inner = document.createElement('div');
    inner.className = 'work-thread-inner';

    if (state.stream.loading && !state.stream.entries.length) {
      var loading = document.createElement('p');
      loading.className = 'muted';
      loading.textContent = 'Loading the session…';
      inner.appendChild(loading);
      scrollHost.replaceChildren(inner);
      return;
    }

    var grouped = groupNormalItems(extractThreadItems());
    grouped.forEach(function (item) {
      if (item.kind === 'user') {
        var uDiv = document.createElement('article');
        uDiv.className = 'work-msg';
        uDiv.innerHTML = '<div class="work-msg-role">You</div><div class="work-msg-body"></div>';
        uDiv.querySelector('.work-msg-body').textContent = item.text;
        inner.appendChild(uDiv);
      } else if (item.kind === 'assistant') {
        var aDiv = document.createElement('article');
        aDiv.className = 'work-msg';
        var body = document.createElement('div');
        body.className = 'work-msg-body';
        if (window.okbSafeMarkdown && window.marked) {
          body.innerHTML = window.okbSafeMarkdown.render(item.text);
        } else {
          body.textContent = item.text;
        }
        aDiv.appendChild(body);
        inner.appendChild(aDiv);
      } else if (item.kind === 'thinking') {
        var th = document.createElement('div');
        th.className = 'work-thought-row';
        th.textContent = 'Thought · ' + Math.max(1, Math.round(item.text.length / 400)) + ' s';
        inner.appendChild(th);
      } else if (item.kind === 'tool-group') {
        var single = item.items.length === 1 ? item.items[0] : null;
        if (single && isRefusedTool(single)) {
          var refRow = document.createElement('div');
          refRow.className = 'work-refused-row';
          refRow.innerHTML = icon('alert') + '<span>' + esc(singleToolLabel(single)) + '</span>';
          inner.appendChild(refRow);
          return;
        }
        var rowWrap = document.createElement('div');
        rowWrap.className = 'work-activity-row';
        var expanded = Boolean(state.expandedRows[item.id]);
        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'work-activity-toggle';
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.innerHTML = icon(expanded ? 'chevron-down' : 'chevron-right') +
          '<span class="work-activity-label">' + esc(groupLabel(item)) + '</span>';
        toggle.addEventListener('click', function () {
          state.expandedRows[item.id] = !state.expandedRows[item.id];
          renderThreadArea();
        });
        rowWrap.appendChild(toggle);
        if (expanded) {
          item.items.forEach(function (toolItem) {
            if (item.items.length > 1) {
              var subHead = document.createElement('div');
              subHead.className = 'work-activity-toggle';
              subHead.innerHTML = '<span class="work-activity-label">' + esc(singleToolLabel(toolItem)) + '</span>';
              rowWrap.appendChild(subHead);
            }
            rowWrap.appendChild(buildToolDetailNode(toolItem));
          });
        }
        inner.appendChild(rowWrap);
      }
    });

    if (state.stream.plan && state.stream.plan.plan && state.stream.plan.approved) {
      var checklist = document.createElement('section');
      checklist.className = 'work-plan-list';
      checklist.innerHTML = '<h3>Plan</h3>';
      var prePlan = document.createElement('div');
      prePlan.className = 'work-msg-body';
      prePlan.innerHTML = window.okbSafeMarkdown ? window.okbSafeMarkdown.render(state.stream.plan.plan) : esc(state.stream.plan.plan);
      checklist.appendChild(prePlan);
      inner.appendChild(checklist);
    }

    var summary = activeSessionSummary();
    var pendingApprovals = (state.stream.approvals || []).filter(function (a) { return a.decision === null; });
    if (pendingApprovals.length && !state.readonly) {
      inner.appendChild(buildApprovalCard(pendingApprovals[0]));
    } else if (summary && state.stream.plan && state.stream.plan.plan && !state.stream.plan.approved && summary.mode === 'plan' && !state.readonly) {
      inner.appendChild(buildPlanCard(state.stream.plan));
    } else if (summary && summary.status === 'interrupted') {
      inner.appendChild(buildInterruptedCard(summary));
    } else if (state.stream.error) {
      inner.appendChild(buildErrorCard(state.stream.error));
    } else if (summary && summary.status === 'ready-for-review' && state.stream.changes && state.stream.changes.files && state.stream.changes.files.length) {
      var fin = document.createElement('div');
      fin.className = 'work-actions-row';
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'work-chip';
      chip.innerHTML = '<span class="work-diff-add">+' + state.stream.changes.insertions + '</span>' +
        '<span class="work-diff-del">−' + state.stream.changes.deletions + '</span>' +
        '<span>· ' + state.stream.changes.files.length + (state.stream.changes.files.length === 1 ? ' file' : ' files') + '</span>';
      chip.addEventListener('click', function () { openInspector('changes'); });
      var stSpan = document.createElement('span');
      stSpan.className = 'work-status-pill work-st-ready-for-review';
      stSpan.innerHTML = icon('diff') + '<span>Ready for review</span>';
      fin.append(chip, stSpan);
      inner.appendChild(fin);
    }

    scrollHost.replaceChildren(inner);
    if (pendingApprovals.length && state.denyOpenId !== pendingApprovals[0].id) {
      var card = scrollHost.querySelector('[data-approval-card]');
      if (card && document.activeElement !== card && !card.contains(document.activeElement)) {
        card.focus();
      }
    }
    if (atBottom) scrollHost.scrollTop = scrollHost.scrollHeight;
    renderHeader();
  }

  function buildApprovalCard(approval) {
    var card = document.createElement('section');
    card.className = 'work-inline-card warn';
    card.tabIndex = -1;
    card.dataset.approvalCard = approval.id;
    card.setAttribute('aria-label', 'Command approval required');

    if (state.denyOpenId === approval.id) {
      card.innerHTML = '<div class="work-inline-head work-st-needs-approval">' + icon('alert') +
        '<span>Deny ' + esc(approval.command) + '?</span></div>' +
        '<label class="work-field"><span>Tell the agent why (optional)</span><textarea rows="2" placeholder="Use the existing helper instead"></textarea></label>';
      var ta = card.querySelector('textarea');
      var row = document.createElement('div');
      row.className = 'work-actions-row';
      var denySubmit = document.createElement('button');
      denySubmit.type = 'button';
      denySubmit.className = 'work-btn primary';
      denySubmit.textContent = 'Deny and send note';
      var submitDeny = async function () {
        denySubmit.disabled = true;
        state.denyOpenId = null;
        await sendApprovalDecision(approval.id, 'deny', ta.value.trim());
      };
      denySubmit.addEventListener('click', function () { void submitDeny(); });
      ta.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); void submitDeny(); }
      });
      var backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'work-btn';
      backBtn.textContent = 'Back';
      backBtn.addEventListener('click', function () { state.denyOpenId = null; renderThreadArea(); });
      row.append(denySubmit, backBtn);
      card.appendChild(row);
      setTimeout(function () { if (ta.isConnected) ta.focus(); }, 0);
      return card;
    }

    var head = document.createElement('div');
    head.className = 'work-inline-head work-st-needs-approval';
    head.innerHTML = icon('alert') + '<span>Needs approval · Run this command?</span>';
    var cmd = document.createElement('div');
    cmd.className = 'work-cmd-box';
    cmd.textContent = '$ ' + approval.command;
    var kv = document.createElement('dl');
    kv.className = 'work-kv';
    kv.innerHTML = '<dt>Folder</dt><dd>Isolated copy · ' + esc(approval.folder) + '</dd>' +
      (approval.reason ? '<dt>Reason</dt><dd>"' + esc(approval.reason) + '"</dd>' : '');

    var actions = document.createElement('div');
    actions.className = 'work-actions-row';
    var onceBtn = document.createElement('button');
    onceBtn.type = 'button';
    onceBtn.className = 'work-btn primary';
    onceBtn.textContent = 'Allow once';
    onceBtn.addEventListener('click', function () {
      onceBtn.disabled = true;
      void sendApprovalDecision(approval.id, 'allow-once');
    });
    var alwaysBtn = document.createElement('button');
    alwaysBtn.type = 'button';
    alwaysBtn.className = 'work-btn';
    alwaysBtn.textContent = 'Always allow for this project';
    alwaysBtn.addEventListener('click', function () {
      alwaysBtn.disabled = true;
      void sendApprovalDecision(approval.id, 'allow-always');
    });
    var denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'work-btn';
    denyBtn.textContent = 'Deny';
    denyBtn.addEventListener('click', function () {
      state.denyOpenId = approval.id;
      renderThreadArea();
    });
    actions.append(onceBtn, alwaysBtn, denyBtn);
    card.append(head, cmd, kv, actions);
    return card;
  }

  function buildPlanCard(plan) {
    var card = document.createElement('section');
    card.className = 'work-inline-card';
    card.innerHTML = '<div class="work-inline-head">Proposed plan</div>';
    var body = document.createElement('div');
    body.className = 'work-msg-body';
    body.innerHTML = window.okbSafeMarkdown ? window.okbSafeMarkdown.render(plan.plan) : esc(plan.plan);
    var actions = document.createElement('div');
    actions.className = 'work-actions-row';
    var approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'work-btn primary';
    approveBtn.textContent = 'Approve plan and run';
    approveBtn.addEventListener('click', async function () {
      var proj = activeProject();
      if (!proj || !state.activeSessionName) return;
      approveBtn.disabled = true;
      try {
        var res = await api('/agent/plan', { workspace: proj.workspace, session: state.activeSessionName });
        updateSessionSummary(res);
      } catch (err) {
        state.stream.error = err.message;
        scheduleThreadFlush();
      }
    });
    var hint = document.createElement('span');
    hint.className = 'muted';
    hint.textContent = 'Or reply below to change the plan';
    actions.append(approveBtn, hint);
    card.append(body, actions);
    return card;
  }

  function buildInterruptedCard(summary) {
    var card = document.createElement('section');
    card.className = 'work-inline-card danger';
    card.innerHTML = '<div class="work-inline-head work-st-interrupted">' + icon('pause') +
      '<span>The last task was interrupted.</span></div>' +
      '<p class="muted">' + esc(summary.error || 'It was not run again.') + '</p>';
    if (!state.readonly) {
      var actions = document.createElement('div');
      actions.className = 'work-actions-row';
      var contBtn = document.createElement('button');
      contBtn.type = 'button';
      contBtn.className = 'work-btn';
      contBtn.textContent = 'Continue';
      contBtn.addEventListener('click', async function () {
        var proj = activeProject();
        if (!proj || !state.activeSessionName) return;
        contBtn.disabled = true;
        try {
          var res = await api('/agent/resume', { workspace: proj.workspace, session: state.activeSessionName });
          updateSessionSummary(res);
        } catch (err) {
          state.stream.error = err.message;
          scheduleThreadFlush();
        }
      });
      actions.appendChild(contBtn);
      card.appendChild(actions);
    }
    return card;
  }

  function buildErrorCard(errorText) {
    var card = document.createElement('section');
    card.className = 'work-inline-card danger';
    card.innerHTML = '<div class="work-inline-head work-st-interrupted">' + icon('alert') +
      '<span>' + esc(errorText) + '</span></div><p class="muted">Nothing was lost.</p>';
    if (!state.readonly) {
      var actions = document.createElement('div');
      actions.className = 'work-actions-row';
      var retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'work-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', async function () {
        var proj = activeProject();
        if (!proj || !state.activeSessionName) return;
        retryBtn.disabled = true;
        state.stream.error = null;
        try {
          var res = await api('/agent/resume', { workspace: proj.workspace, session: state.activeSessionName });
          updateSessionSummary(res);
        } catch (err) {
          state.stream.error = err.message;
          scheduleThreadFlush();
        }
      });
      actions.appendChild(retryBtn);
      card.appendChild(actions);
    }
    return card;
  }

  async function sendApprovalDecision(approvalId, decision, note) {
    var proj = activeProject();
    if (!proj || !state.activeSessionName) return;
    try {
      var res = await api('/agent/approve', {
        workspace: proj.workspace,
        session: state.activeSessionName,
        approval: approvalId,
        decision: decision,
        ...(note ? { note: note } : {}),
      });
      updateSessionSummary(res);
    } catch (err) {
      state.stream.error = err.message;
      scheduleThreadFlush();
    }
  }

  /* ---- Composer & Control Row -------------------------------------------- */
  function contextPercent() {
    var summary = activeSessionSummary();
    var win = (summary && summary.contextWindow) || (modelRecord(state.provider, state.model) && modelRecord(state.provider, state.model).contextWindow) || 200000;
    var u = state.stream.usage;
    var used = u ? ((u.input || 0) + (u.output || 0) + (u.cacheRead || 0)) : 0;
    if (!win || !used) return { pct: 0, estimated: 0, input: 0, output: 0, cache: 0 };
    return {
      pct: Math.min(100, Math.round((used / win) * 100)),
      estimated: used,
      input: u.input || 0,
      output: u.output || 0,
      cache: (u.cacheRead || 0) + (u.cacheWrite || 0),
    };
  }

  function renderComposerBar() {
    var host = document.getElementById('work-composer-shell');
    var proj = activeProject();
    if (!host || !proj) return;
    var activeTa = host.querySelector('textarea');
    var hadFocus = activeTa && document.activeElement === activeTa;
    var selStart = hadFocus ? activeTa.selectionStart : null;
    var selEnd = hadFocus ? activeTa.selectionEnd : null;

    var inner = document.createElement('div');
    inner.className = 'work-composer-inner';

    if (state.readonly) {
      var ro = document.createElement('div');
      ro.className = 'work-banner';
      ro.innerHTML = '<span>This server is read-only, so tasks can\'t start here. You can read sessions and diffs.</span>' +
        '<a class="work-btn sm" href="#settings">Open Settings</a>';
      inner.appendChild(ro);
      host.replaceChildren(inner);
      return;
    }

    if (!anyProviderKey() && !state.activeSessionName) {
      var noKey = document.createElement('div');
      noKey.className = 'work-banner';
      noKey.innerHTML = '<span>Add an AI key to start a task.</span><a class="work-btn primary sm" href="#settings/ai">Add key</a>';
      inner.appendChild(noKey);
      host.replaceChildren(inner);
      return;
    }

    if (state.stream.offline) {
      var off = document.createElement('div');
      off.className = 'work-banner warn';
      off.innerHTML = '<span>Lost the connection to okbrain. Reconnecting…</span>';
      var rBtn = document.createElement('button');
      rBtn.type = 'button';
      rBtn.className = 'work-btn sm';
      rBtn.textContent = 'Retry now';
      rBtn.addEventListener('click', function () { connectStream(0); });
      off.appendChild(rBtn);
      inner.appendChild(off);
    }

    if (state.stream.error && !state.activeSessionName) {
      var errBanner = document.createElement('div');
      errBanner.className = 'work-banner warn';
      errBanner.setAttribute('role', 'alert');
      errBanner.textContent = state.stream.error;
      inner.appendChild(errBanner);
    }

    if (state.stream.compactions && state.stream.compactions.length) {
      var compBanner = document.createElement('div');
      compBanner.className = 'work-banner';
      compBanner.textContent = 'Compacting older context…';
      inner.appendChild(compBanner);
    }

    if (state.stream.inbox && state.stream.inbox.length) {
      var qRow = document.createElement('div');
      qRow.className = 'work-queued-row';
      var qLabel = document.createElement('span');
      qLabel.textContent = 'Queued';
      qRow.appendChild(qLabel);
      state.stream.inbox.forEach(function (item) {
        var chip = document.createElement('span');
        chip.className = 'work-queued-chip';
        chip.innerHTML = '<span>' + esc(item.mode === 'steer' ? 'Steer' : 'Follow-up') + ' · ' + esc(String(item.id).slice(0, 8)) + '</span>';
        var rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.setAttribute('aria-label', 'Remove queued message');
        rmBtn.innerHTML = icon('close');
        rmBtn.addEventListener('click', async function () {
          if (!state.activeSessionName) return;
          try {
            var res = await api('/agent/cancel-queued', { workspace: proj.workspace, session: state.activeSessionName, submissionId: item.id });
            if (res && res.session) updateSessionSummary(res.session);
          } catch (_) {}
        });
        chip.appendChild(rmBtn);
        qRow.appendChild(chip);
      });
      inner.appendChild(qRow);
    }

    var summary = activeSessionSummary();
    var working = Boolean(summary && summary.status === 'working');

    var box = document.createElement('div');
    box.className = 'work-composer-box';
    var ta = document.createElement('textarea');
    ta.id = 'work-composer-input';
    ta.rows = 2;
    ta.value = state.composerText;
    ta.setAttribute('aria-label', 'Message for the coding agent');
    ta.placeholder = working
      ? 'Steer with Enter, or queue with Alt+Enter'
      : (state.activeSessionName ? 'Reply to the agent, or type @ for files and / for commands' : 'Ask for a change, an investigation or a review');
    ta.addEventListener('input', function () {
      state.composerText = ta.value;
      updateAutocomplete(ta, inner);
    });
    ta.addEventListener('keydown', function (ev) {
      if (state.acOpen && handleAutocompleteKey(ev, ta, inner)) return;
      if (ev.key === 'Enter' && !ev.shiftKey) {
        if (ev.altKey && working) {
          ev.preventDefault();
          void submitComposer('followUp');
        } else if (ev.metaKey || ev.ctrlKey || !ev.altKey) {
          ev.preventDefault();
          void submitComposer(working ? 'steer' : 'followUp');
        }
      }
    });

    var controls = document.createElement('div');
    controls.className = 'work-control-row';
    var left = document.createElement('div');
    left.className = 'work-control-left';
    var right = document.createElement('div');
    right.className = 'work-control-right';

    var branchBtn = document.createElement('button');
    branchBtn.type = 'button';
    branchBtn.className = 'work-menu-trigger';
    branchBtn.setAttribute('aria-haspopup', 'menu');
    branchBtn.setAttribute('aria-expanded', 'false');
    branchBtn.innerHTML = icon('branch') + '<span>' + esc(proj.title + ' · ' + (summary ? summary.branch : 'new branch')) + '</span>' + icon('chevron-down');
    branchBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openBranchPopover(branchBtn, proj, summary);
    });

    var modeObj = MODES.find(function (m) { return m.id === state.mode; }) || MODES[0];
    var modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = 'work-menu-trigger';
    modeBtn.setAttribute('aria-haspopup', 'menu');
    modeBtn.setAttribute('aria-expanded', 'false');
    modeBtn.innerHTML = '<span>' + esc(modeObj.label) + '</span>' + icon('chevron-down');
    modeBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openModePopover(modeBtn);
    });

    var polObj = POLICIES.find(function (p) { return p.id === state.policy; }) || POLICIES[0];
    var polBtn = document.createElement('button');
    polBtn.type = 'button';
    polBtn.className = 'work-menu-trigger';
    polBtn.setAttribute('aria-haspopup', 'menu');
    polBtn.setAttribute('aria-expanded', 'false');
    polBtn.innerHTML = '<span>' + esc(polObj.label) + '</span>' + icon('chevron-down');
    polBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openPolicyPopover(polBtn, proj);
    });

    // A started session keeps the provider, model, and reasoning it was
    // consented with, so the label shows those rather than the composer draft.
    var bound = boundSessionModel(summary);
    var shownModel = bound ? bound.model : (state.model || proj.model);
    var shownThinking = bound ? bound.thinking : state.thinking;
    var mRec = modelRecord(bound ? bound.provider : (state.provider || proj.provider), shownModel);
    var supportedLevels = (mRec && Array.isArray(mRec.thinkingLevels)) ? mRec.thinkingLevels : [];
    var activeThink = supportedLevels.includes(shownThinking) ? THINKING.find(function (t) { return t.id === shownThinking; }) : null;
    var modBtn = document.createElement('button');
    modBtn.type = 'button';
    modBtn.className = 'work-menu-trigger';
    modBtn.setAttribute('aria-haspopup', 'menu');
    modBtn.setAttribute('aria-expanded', 'false');
    modBtn.innerHTML = '<span>' + esc(shownModel + (activeThink ? ' · ' + activeThink.label : '')) + '</span>' + icon('chevron-down');
    modBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openModelPopover(modBtn, proj, bound);
    });

    left.append(branchBtn, modeBtn, polBtn, modBtn);

    var ctx = contextPercent();
    var ringBtn = document.createElement('button');
    ringBtn.type = 'button';
    ringBtn.className = 'work-menu-trigger';
    ringBtn.setAttribute('aria-haspopup', 'menu');
    ringBtn.setAttribute('aria-expanded', 'false');
    ringBtn.setAttribute('aria-label', ctx.pct + '% of context window');
    var circ = 2 * Math.PI * 6;
    var dash = (ctx.pct / 100) * circ;
    ringBtn.innerHTML = '<svg class="work-ring-svg" viewBox="0 0 16 16" aria-hidden="true">' +
      '<circle class="work-ring-bg" cx="8" cy="8" r="6"/>' +
      '<circle class="work-ring-fg" cx="8" cy="8" r="6" stroke-dasharray="' + dash.toFixed(1) + ' ' + circ.toFixed(1) + '"/>' +
      '</svg><span>' + ctx.pct + '%</span>';
    ringBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openContextRingPopover(ringBtn, ctx);
    });

    var actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    var suppressPrimary = hasHigherPriorityPrimary();
    if (working) {
      actionBtn.className = suppressPrimary ? 'work-btn sm' : 'work-btn sm';
      actionBtn.innerHTML = icon('stop') + '<span>Stop</span>';
      actionBtn.addEventListener('click', function () { void stopActiveRun(); });
    } else {
      actionBtn.className = suppressPrimary ? 'work-btn sm' : 'work-btn primary sm';
      actionBtn.innerHTML = icon('arrow-up') + '<span>Send</span>';
      actionBtn.disabled = state.stream.offline;
      actionBtn.addEventListener('click', function () { void submitComposer('followUp'); });
    }

    right.append(ringBtn, actionBtn);
    controls.append(left, right);
    box.append(ta, controls);
    inner.appendChild(box);
    host.replaceChildren(inner);

    if (hadFocus) {
      ta.focus();
      if (selStart !== null) ta.setSelectionRange(selStart, selEnd);
    }
  }

  function openBranchPopover(trigger, proj, summary) {
    var consentInfo = state.consentByWorkspace[proj.workspace];
    openPopover(trigger, function (box) {
      var info = document.createElement('div');
      info.className = 'work-popover-note';
      info.style.borderTop = '0';
      info.innerHTML = '<strong>' + esc(proj.title) + '</strong><br>' +
        '<span>' + esc(summary ? ('Isolated copy · ' + summary.branch) : 'New isolated copy on first message') + '</span><br>' +
        (summary ? '<span>Base commit ' + esc(summary.base.slice(0, 7)) + '</span><br><span class="muted">' + esc(summary.worktree) + '</span>' : '') +
        (consentInfo && consentInfo.uncommittedChanges ? '<br><span>Your checkout has uncommitted changes that are not in the isolated copy.</span>' : '');
      box.appendChild(info);
    }, 'Isolated copy details');
  }

  function openModePopover(trigger) {
    openPopover(trigger, function (box, close) {
      MODES.forEach(function (m) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-popover-item';
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', String(state.mode === m.id));
        btn.innerHTML = '<div class="work-popover-item-row"><span>' + esc(m.label) + '</span>' + (state.mode === m.id ? icon('check') : '') + '</div>' +
          '<span class="work-popover-desc">' + esc(m.desc) + '</span>';
        btn.addEventListener('click', async function () {
          close();
          state.mode = m.id;
          var proj = activeProject();
          if (proj && state.activeSessionName && !state.readonly) {
            try {
              var res = await api('/agent/mode', { workspace: proj.workspace, session: state.activeSessionName, mode: m.id });
              updateSessionSummary(res);
            } catch (_) {}
          }
          renderComposerBar();
        });
        box.appendChild(btn);
      });
    }, 'Mode');
  }

  function openPolicyPopover(trigger, proj) {
    var consentInfo = state.consentByWorkspace[proj.workspace];
    var dockerAvailable = Boolean(consentInfo && consentInfo.dockerAvailable);
    openPopover(trigger, function (box, close) {
      POLICIES.forEach(function (pol) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-popover-item';
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', String(state.policy === pol.id));
        btn.disabled = pol.id === 'automatic' && !dockerAvailable;
        btn.innerHTML = '<div class="work-popover-item-row"><span>' + esc(pol.label) + '</span>' + (state.policy === pol.id ? icon('check') : '') + '</div>' +
          '<span class="work-popover-desc">' + esc(pol.desc) + '</span>';
        btn.addEventListener('click', async function () {
          close();
          if (state.policy === pol.id) return;
          try {
            var updated = await api('/agent/consent', {
              workspace: proj.workspace,
              provider: state.provider,
              model: state.model || proj.model,
              folders: state.folders,
              policy: pol.id,
              consent: false,
            });
            state.consentByWorkspace[proj.workspace] = updated;
            state.policy = pol.id;
            renderComposerBar();
          } catch (err) {
            if (err.code === 'consent_required') {
              openConsentDialog(proj, err.requested || { provider: state.provider, model: state.model || proj.model, folders: state.folders, policy: pol.id }, err.changes || ['command policy'], null);
            } else {
              state.stream.error = err.message;
              scheduleThreadFlush();
            }
          }
        });
        box.appendChild(btn);
      });
    }, 'Permissions');
  }

  /** The model binding of the open session, or null on the new-session screen. */
  function boundSessionModel(summary) {
    if (!state.activeSessionName || !summary || !summary.provider || !summary.model) return null;
    return { provider: summary.provider, model: summary.model, thinking: summary.thinking || null };
  }

  function openModelPopover(trigger, proj, bound) {
    openPopover(trigger, function (box, close) {
      if (bound) {
        // /agent/message carries no model: the runtime keeps the session on the
        // model it was started with. Another model needs a new, consented session.
        var boundThink = THINKING.find(function (t) { return t.id === bound.thinking; });
        var boundNote = document.createElement('div');
        boundNote.className = 'work-popover-note';
        boundNote.style.borderTop = '0';
        boundNote.setAttribute('data-work-model-bound', '');
        boundNote.textContent = 'This session stays on ' + providerLabel(bound.provider) + ' ' + bound.model +
          (boundThink ? ' with ' + boundThink.label.toLowerCase() + ' reasoning' : '') +
          '. Start a new session to use another model or reasoning level.';
        var newBtn = document.createElement('button');
        newBtn.type = 'button';
        newBtn.className = 'work-popover-item';
        newBtn.setAttribute('role', 'menuitem');
        newBtn.innerHTML = '<div class="work-popover-item-row"><span>New session</span></div>';
        newBtn.addEventListener('click', function () {
          close();
          selectProject(proj.id, null);
        });
        box.append(boundNote, newBtn);
      }
      var currentProvider = bound ? bound.provider : state.provider;
      var currentModel = bound ? bound.model : state.model;
      var currentThinking = bound ? bound.thinking : state.thinking;
      state.models.forEach(function (group) {
        if (!group.models.length) return;
        var sec = document.createElement('div');
        sec.className = 'work-popover-sec';
        sec.textContent = group.label + (providerHasKey(group.provider) ? '' : ' (no key)');
        box.appendChild(sec);
        group.models.slice(0, 6).forEach(function (m) {
          var selected = currentProvider === group.provider && currentModel === m.id;
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'work-popover-item';
          btn.setAttribute('role', 'menuitemradio');
          btn.setAttribute('aria-checked', String(selected));
          btn.disabled = Boolean(bound);
          btn.innerHTML = '<div class="work-popover-item-row"><span>' + esc(m.id) + '</span>' + (selected ? icon('check') : '') + '</div>';
          btn.addEventListener('click', function () {
            close();
            if (bound) return;
            state.provider = group.provider;
            state.model = m.id;
            renderComposerBar();
          });
          box.appendChild(btn);
        });
      });
      var hr = document.createElement('hr');
      var rSec = document.createElement('div');
      rSec.className = 'work-popover-sec';
      rSec.textContent = 'Reasoning';
      box.append(hr, rSec);
      THINKING.forEach(function (t) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-popover-item';
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', String(currentThinking === t.id));
        btn.disabled = Boolean(bound);
        btn.innerHTML = '<div class="work-popover-item-row"><span>' + esc(t.label) + '</span>' + (currentThinking === t.id ? icon('check') : '') + '</div>' +
          '<span class="work-popover-desc">' + esc(t.desc) + '</span>';
        btn.addEventListener('click', function () {
          close();
          if (bound) return;
          state.thinking = t.id;
          renderComposerBar();
        });
        box.appendChild(btn);
      });
      if (!bound) {
        var note = document.createElement('div');
        note.className = 'work-popover-note';
        note.textContent = 'Changing the model asks for consent again.';
        box.appendChild(note);
      }
    }, 'Model and reasoning');
  }

  function openContextRingPopover(trigger, ctx) {
    openPopover(trigger, function (box, close) {
      var note = document.createElement('div');
      note.className = 'work-popover-note';
      note.style.borderTop = '0';
      note.innerHTML = '<strong>' + ctx.pct + '% of the context window</strong><br>' +
        'Estimated ' + ctx.estimated.toLocaleString() + ' tokens<br>' +
        'Recorded this session<br>' +
        'input ' + ctx.input.toLocaleString() + ' · output ' + ctx.output.toLocaleString() + '<br>' +
        'cache ' + ctx.cache.toLocaleString();
      box.appendChild(note);
      if (state.activeSessionName && !state.readonly) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'work-popover-item';
        btn.textContent = 'Compact context';
        btn.addEventListener('click', function () { close(); void runCompact(); });
        box.appendChild(btn);
      }
    }, 'Context window');
  }

  /* ---- @ File Autocomplete & / Slash Commands ---------------------------- */
  function closeAutocomplete(inner) {
    state.acOpen = null;
    state.acItems = [];
    var host = inner || document.querySelector('.work-composer-inner');
    var existing = host && host.querySelector('.work-ac-list');
    if (existing) existing.remove();
  }

  function updateAutocomplete(ta, inner) {
    var pos = ta.selectionStart || 0;
    var before = ta.value.slice(0, pos);
    if (before.startsWith('/') && !/\s/.test(before)) {
      var qSlash = before.toLowerCase();
      var matches = SLASH_COMMANDS.filter(function (c) { return c.cmd.startsWith(qSlash); });
      if (!matches.length) { closeAutocomplete(inner); return; }
      state.acOpen = 'slash';
      state.acItems = matches;
      state.acIndex = 0;
      renderAutocomplete(ta, inner);
      return;
    }
    var atMatch = /(^|\s)@([^\s]*)$/.exec(before);
    if (atMatch) {
      var proj = activeProject();
      var qFile = atMatch[2].toLowerCase();
      void ensureProjectFiles(proj).then(function (paths) {
        if (!alive() || !ta.isConnected) return;
        var filtered = paths.filter(function (p) { return !qFile || p.toLowerCase().indexOf(qFile) !== -1; }).slice(0, 12);
        if (!filtered.length) { closeAutocomplete(inner); return; }
        state.acOpen = 'file';
        state.acItems = filtered.map(function (p) { return { path: p }; });
        state.acIndex = 0;
        renderAutocomplete(ta, inner);
      });
      return;
    }
    closeAutocomplete(inner);
  }

  function renderAutocomplete(ta, inner) {
    var existing = inner.querySelector('.work-ac-list');
    if (existing) existing.remove();
    if (!state.acOpen || !state.acItems.length) return;
    var list = document.createElement('div');
    list.className = 'work-ac-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', state.acOpen === 'slash' ? 'Commands' : 'Tracked files');
    state.acItems.forEach(function (item, idx) {
      var opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'work-popover-item';
      opt.setAttribute('role', 'option');
      opt.setAttribute('aria-selected', String(idx === state.acIndex));
      if (state.acOpen === 'slash') {
        opt.innerHTML = '<div class="work-popover-item-row"><span>' + esc(item.cmd) + '</span><span class="work-popover-desc">' + esc(item.desc) + '</span></div>';
      } else {
        opt.textContent = item.path;
      }
      opt.addEventListener('mousedown', function (ev) {
        ev.preventDefault();
        applyAutocomplete(idx, ta, inner);
      });
      list.appendChild(opt);
    });
    inner.appendChild(list);
  }

  function handleAutocompleteKey(ev, ta, inner) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      state.acIndex = (state.acIndex + 1) % state.acItems.length;
      renderAutocomplete(ta, inner);
      return true;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      state.acIndex = (state.acIndex - 1 + state.acItems.length) % state.acItems.length;
      renderAutocomplete(ta, inner);
      return true;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      applyAutocomplete(state.acIndex, ta, inner);
      return true;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeAutocomplete(inner);
      return true;
    }
    return false;
  }

  function applyAutocomplete(index, ta, inner) {
    var item = state.acItems[index];
    var kind = state.acOpen;
    closeAutocomplete(inner);
    if (!item) return;
    if (kind === 'slash') {
      state.composerText = '';
      ta.value = '';
      if (item.cmd === '/plan') { state.mode = 'plan'; renderComposerBar(); }
      else if (item.cmd === '/ask') { state.mode = 'ask'; renderComposerBar(); }
      else if (item.cmd === '/compact') { void runCompact(); }
      else if (item.cmd === '/reset') { void runReset(); }
      else if (item.cmd === '/manual') { openMoreItem('manual-context'); }
      else if (item.cmd === '/review') {
        state.mode = 'ask';
        state.composerText = 'Review my last change using the last commit.';
        void submitComposer('followUp');
      }
      return;
    }
    var pos = ta.selectionStart || ta.value.length;
    var before = ta.value.slice(0, pos).replace(/@[^\s]*$/, '@' + item.path + ' ');
    var after = ta.value.slice(pos);
    ta.value = before + after;
    state.composerText = ta.value;
    ta.focus();
    ta.setSelectionRange(before.length, before.length);
  }

  function openFileFilter() {
    var ta = document.getElementById('work-composer-input');
    if (!ta) return;
    ta.focus();
    var pos = ta.selectionStart || ta.value.length;
    var prefix = ta.value.slice(0, pos);
    var needsSpace = prefix.length && !/\s$/.test(prefix);
    var inserted = (needsSpace ? ' ' : '') + '@';
    ta.value = prefix + inserted + ta.value.slice(pos);
    state.composerText = ta.value;
    var nextPos = prefix.length + inserted.length;
    ta.setSelectionRange(nextPos, nextPos);
    var inner = ta.closest('.work-composer-inner');
    if (inner) updateAutocomplete(ta, inner);
  }

  /* ---- Sending Messages, Consent, Stop, Compact, Reset, Archive ---------- */
  async function submitComposer(whenBusy, agreedConsent) {
    var proj = activeProject();
    var text = state.composerText.trim();
    if (!proj || !text || state.readonly) return;

    if (!state.activeSessionName) {
      var startProvider = state.provider || proj.provider;
      var startModel = state.model || proj.model;
      var rec = modelRecord(startProvider, startModel);
      var allowedThinking = rec && Array.isArray(rec.thinkingLevels) && rec.thinkingLevels.includes(state.thinking) ? state.thinking : undefined;
      var payload = {
        workspace: proj.workspace,
        message: text,
        provider: startProvider,
        model: startModel,
        ...(allowedThinking ? { thinking: allowedThinking } : {}),
        folders: state.folders && state.folders.length ? state.folders : proj.scopes,
        policy: state.policy,
        mode: state.mode,
        consent: agreedConsent === true,
      };
      try {
        var started = await api('/agent/start', payload);
        state.composerText = '';
        state.activeSessionName = started.session;
        state.stream.summary = started;
        state.stream.entries = [];
        state.stream.approvals = started.approvals || [];
        state.stream.plan = started.plan || null;
        state.stream.checks = started.checks || [];
        state.stream.changes = null;
        state.stream.error = null;
        updateSessionSummary(started);
        void refreshProjectConsent(proj.workspace);
        updateHash(proj.id, started.session);
        renderMain();
        renderSidebar();
        connectStream(0);
      } catch (err) {
        if (err.code === 'consent_required') {
          openConsentDialog(proj, err.requested || payload, err.changes || ['first run'], function (confirmed) {
            state.provider = confirmed.provider;
            state.model = confirmed.model;
            state.folders = confirmed.folders;
            state.policy = confirmed.policy;
            void submitComposer('followUp', true);
          });
        } else {
          state.stream.error = err.message;
          renderComposerBar();
          announce(err.message);
        }
      }
      return;
    }

    try {
      state.composerText = '';
      renderComposerBar();
      var res = await api('/agent/message', {
        workspace: proj.workspace,
        session: state.activeSessionName,
        message: text,
        mode: state.mode,
        whenBusy: whenBusy === 'steer' ? 'steer' : 'followUp',
      });
      updateSessionSummary(res);
    } catch (err) {
      state.composerText = text;
      state.stream.error = err.message;
      scheduleThreadFlush();
    }
  }

  async function stopActiveRun() {
    var proj = activeProject();
    if (!proj || !state.activeSessionName || state.readonly) return false;
    var summary = activeSessionSummary();
    if (!summary || (summary.status !== 'working' && summary.status !== 'needs-approval')) return false;
    try {
      var res = await api('/agent/stop', { workspace: proj.workspace, session: state.activeSessionName });
      updateSessionSummary(res);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function runCompact() {
    var proj = activeProject();
    if (!proj || !state.activeSessionName || state.readonly) return;
    try {
      var res = await api('/agent/compact', { workspace: proj.workspace, session: state.activeSessionName });
      updateSessionSummary(res);
    } catch (err) {
      state.stream.error = err.message;
      scheduleThreadFlush();
    }
  }

  async function runReset() {
    var proj = activeProject();
    if (!proj || !state.activeSessionName || state.readonly) return;
    try {
      var res = await api('/agent/reset', { workspace: proj.workspace, session: state.activeSessionName });
      updateSessionSummary(res);
    } catch (err) {
      state.stream.error = err.message;
      scheduleThreadFlush();
    }
  }

  async function toggleArchive(workspace, session, archived) {
    if (state.readonly) return;
    try {
      var res = await api('/agent/archive', { workspace: workspace, session: session, archived: archived });
      updateSessionSummary(res);
      renderSidebar();
    } catch (_) {}
  }

  /* ---- Right Pane Inspector (Changes, Checks, Commands, Context) --------- */
  function openInspector(tab) {
    state.paneTab = tab || 'changes';
    state.moreView = null;
    if (!window.okbShell) return;
    var headerEl = buildInspectorHeader();
    window.okbShell.pane.open({
      id: 'work-inspector',
      title: state.paneTab[0].toUpperCase() + state.paneTab.slice(1),
      headerEl: headerEl,
      render: function (bodyEl) {
        renderInspectorBody(bodyEl);
      },
      onClose: function () {
        state.paneTab = null;
        state.moreView = null;
        renderHeader();
        renderComposerBar();
      },
    });
    renderHeader();
    renderComposerBar();
    if (state.paneTab === 'changes') void refreshChanges();
  }

  function toggleInspector(tab) {
    if (window.okbShell && window.okbShell.pane.isOpen('work-inspector') && state.paneTab === tab && !state.moreView) {
      window.okbShell.pane.close();
      return;
    }
    openInspector(tab);
  }

  function buildInspectorHeader() {
    var wrap = document.createElement('div');
    wrap.className = 'work-pane-tabs';
    wrap.setAttribute('role', 'tablist');
    wrap.setAttribute('aria-label', 'Session inspector');
    var tabs = [
      ['changes', 'Changes'],
      ['checks', 'Checks'],
      ['commands', 'Commands'],
      ['context', 'Context'],
    ];
    tabs.forEach(function (pair, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'work-pane-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(state.paneTab === pair[0]));
      btn.tabIndex = state.paneTab === pair[0] ? 0 : -1;
      btn.textContent = pair[1];
      btn.addEventListener('click', function () { openInspector(pair[0]); });
      btn.addEventListener('keydown', function (ev) {
        var next = idx;
        if (ev.key === 'ArrowRight') next = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') next = 0;
        else if (ev.key === 'End') next = tabs.length - 1;
        else return;
        ev.preventDefault();
        openInspector(tabs[next][0]);
        var nextBtn = document.querySelectorAll('.work-pane-tab')[next];
        if (nextBtn) nextBtn.focus();
      });
      wrap.appendChild(btn);
    });

    var select = document.createElement('select');
    select.className = 'work-pane-mobile-select';
    select.setAttribute('aria-label', 'Inspector section');
    tabs.forEach(function (pair) {
      var opt = document.createElement('option');
      opt.value = pair[0];
      opt.textContent = pair[1];
      opt.selected = state.paneTab === pair[0];
      select.appendChild(opt);
    });
    select.addEventListener('change', function () { openInspector(select.value); });

    var holder = document.createElement('div');
    holder.style.display = 'flex';
    holder.style.alignItems = 'center';
    holder.style.gap = '6px';
    holder.style.flex = '1';
    holder.style.minWidth = '0';
    holder.append(wrap, select);
    return holder;
  }

  function renderInspectorBody(targetEl) {
    var body = targetEl || document.getElementById('shell-pane-body');
    if (!body || state.moreView) return;
    body.replaceChildren();
    var stack = document.createElement('div');
    stack.className = 'work-pane-stack';
    if (state.paneTab === 'changes') renderChangesPane(stack);
    else if (state.paneTab === 'checks') renderChecksPane(stack);
    else if (state.paneTab === 'commands') renderCommandsPane(stack);
    else if (state.paneTab === 'context') renderContextPane(stack);
    body.appendChild(stack);
  }

  function renderChangesPane(stack) {
    var proj = activeProject();
    var summary = activeSessionSummary();
    var ch = state.stream.changes;
    if (!summary || !proj) {
      stack.innerHTML = '<p class="muted">No changes yet.</p>';
      return;
    }
    if (!ch) {
      stack.innerHTML = '<p class="muted">Loading changes…</p>';
      return;
    }
    if (!ch.files || !ch.files.length) {
      stack.innerHTML = '<p class="muted">No changes yet.</p>';
      return;
    }

    var head = document.createElement('div');
    head.className = 'work-actions-row';
    head.innerHTML = '<strong>' + ch.files.length + (ch.files.length === 1 ? ' file' : ' files') + '</strong>' +
      '<span class="work-diff-add">+' + ch.insertions + '</span><span class="work-diff-del">−' + ch.deletions + '</span>';
    stack.appendChild(head);

    if (summary.applyReceipt) {
      var appliedNote = document.createElement('div');
      appliedNote.className = 'work-banner';
      appliedNote.textContent = 'Applied at ' + new Date(summary.applyReceipt.appliedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '. Receipt under Details.';
      stack.appendChild(appliedNote);
    }
    if (summary.pullRequest && summary.pullRequest.pullNumber) {
      var prNote = document.createElement('div');
      prNote.className = 'work-banner';
      prNote.innerHTML = '<span>Pull request #' + summary.pullRequest.pullNumber + ' opened.</span>' +
        (summary.pullRequest.url ? '<a class="work-btn sm" href="' + esc(summary.pullRequest.url) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '');
      stack.appendChild(prNote);
    }

    if (!state.readonly) {
      var hasComments = state.lineComments.length > 0;
      var actionRow = document.createElement('div');
      actionRow.className = 'work-actions-row';
      var applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = (hasComments || state.applyState || state.publishState) ? 'work-btn sm' : 'work-btn primary sm';
      applyBtn.textContent = 'Apply to my checkout';
      applyBtn.disabled = summary.status === 'working' || state.stream.offline;
      applyBtn.addEventListener('click', function () { void startApplyPreview(); });
      var prBtn = document.createElement('button');
      prBtn.type = 'button';
      prBtn.className = 'work-btn sm';
      prBtn.textContent = 'Create pull request';
      prBtn.disabled = summary.status === 'working' || state.stream.offline;
      prBtn.addEventListener('click', function () { void startPublishInspect(); });
      actionRow.append(applyBtn, prBtn);
      stack.appendChild(actionRow);
    }

    if (state.applyState) stack.appendChild(buildApplyCard(proj, summary, ch));
    if (state.publishState) stack.appendChild(buildPublishCard(proj, summary));

    var fileList = document.createElement('div');
    fileList.className = 'work-file-list';
    ch.files.forEach(function (file, idx) {
      var jump = document.createElement('button');
      jump.type = 'button';
      jump.className = 'work-file-jump';
      jump.innerHTML = '<span>' + esc(file.path) + '</span><span><span class="work-diff-add">+' + (file.insertions || 0) + '</span> <span class="work-diff-del">−' + (file.deletions || 0) + '</span></span>';
      jump.addEventListener('click', function () {
        var target = stack.querySelector('[data-diff-file="' + idx + '"]');
        if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
      fileList.appendChild(jump);
    });
    stack.appendChild(fileList);

    var parsed = parseUnifiedDiff(ch.diff);
    parsed.forEach(function (fileDiff, idx) {
      var card = document.createElement('section');
      card.className = 'work-diff-file';
      card.dataset.diffFile = String(idx);
      var fHead = document.createElement('div');
      fHead.className = 'work-diff-head';
      var fName = document.createElement('span');
      fName.textContent = fileDiff.path;
      fHead.appendChild(fName);
      if (!state.readonly && summary.status !== 'working') {
        var discBtn = document.createElement('button');
        discBtn.type = 'button';
        discBtn.className = 'work-btn sm';
        discBtn.textContent = 'Discard';
        discBtn.addEventListener('click', async function () {
          discBtn.disabled = true;
          try {
            state.stream.changes = await api('/agent/discard', { workspace: proj.workspace, session: summary.session, path: fileDiff.path });
            state.applyState = null;
            state.publishState = null;
            void refreshProjectSessions(proj.workspace);
            renderInspectorBody();
            renderHeader();
          } catch (err) {
            state.stream.error = err.message;
            scheduleThreadFlush();
          }
        });
        fHead.appendChild(discBtn);
      }
      card.appendChild(fHead);

      var table = document.createElement('table');
      table.className = 'work-diff-table';
      var tbody = document.createElement('tbody');
      fileDiff.rows.forEach(function (row) {
        var tr = document.createElement('tr');
        if (row.kind === 'add') tr.className = 'work-diff-tr-add';
        else if (row.kind === 'del') tr.className = 'work-diff-tr-del';
        else if (row.kind === 'hunk') tr.className = 'work-diff-tr-hunk';

        if (row.kind === 'hunk') {
          var tdH = document.createElement('td');
          tdH.colSpan = 4;
          tdH.textContent = row.text;
          tr.appendChild(tdH);
          tbody.appendChild(tr);
          return;
        }
        var lineNum = row.newNum || row.oldNum;
        var tdAct = document.createElement('td');
        tdAct.className = 'work-diff-act';
        if (!state.readonly && lineNum) {
          var cBtn = document.createElement('button');
          cBtn.type = 'button';
          cBtn.className = 'work-diff-comment-btn';
          cBtn.textContent = '+';
          cBtn.setAttribute('aria-label', 'Comment on ' + fileDiff.path + ' line ' + lineNum);
          cBtn.addEventListener('click', function () {
            state.activeCommentSlot = { path: fileDiff.path, line: lineNum };
            renderInspectorBody();
          });
          tdAct.appendChild(cBtn);
        }
        var tdOld = document.createElement('td');
        tdOld.className = 'work-diff-ln';
        tdOld.textContent = row.oldNum;
        var tdNew = document.createElement('td');
        tdNew.className = 'work-diff-ln';
        tdNew.textContent = row.newNum;
        var tdCode = document.createElement('td');
        tdCode.className = 'work-diff-code';
        tdCode.textContent = (row.kind === 'add' ? '+ ' : row.kind === 'del' ? '− ' : '  ') + row.text;
        tr.append(tdAct, tdOld, tdNew, tdCode);
        tbody.appendChild(tr);

        state.lineComments.filter(function (c) { return c.path === fileDiff.path && c.line === lineNum; }).forEach(function (comment) {
          var cTr = document.createElement('tr');
          var cTd = document.createElement('td');
          cTd.colSpan = 4;
          var cBox = document.createElement('div');
          cBox.className = 'work-line-comment';
          cBox.innerHTML = '<strong>Line ' + comment.line + '</strong><span>' + esc(comment.text) + '</span>';
          var delC = document.createElement('button');
          delC.type = 'button';
          delC.className = 'work-btn sm';
          delC.textContent = 'Remove';
          delC.addEventListener('click', function () {
            state.lineComments = state.lineComments.filter(function (item) { return item.id !== comment.id; });
            renderInspectorBody();
            renderComposerBar();
          });
          cBox.appendChild(delC);
          cTd.appendChild(cBox);
          cTr.appendChild(cTd);
          tbody.appendChild(cTr);
        });

        if (state.activeCommentSlot && state.activeCommentSlot.path === fileDiff.path && state.activeCommentSlot.line === lineNum) {
          var eTr = document.createElement('tr');
          var eTd = document.createElement('td');
          eTd.colSpan = 4;
          var eBox = document.createElement('div');
          eBox.className = 'work-line-comment';
          eBox.innerHTML = '<label class="work-field"><span>Comment on line ' + lineNum + '</span><textarea rows="2" placeholder="Write a review comment. Enter adds the comment."></textarea></label>';
          var cTa = eBox.querySelector('textarea');
          var addComment = function () {
            var val = cTa.value.trim();
            if (!val) return;
            state.lineComments.push({ id: String(Date.now()) + Math.random(), path: fileDiff.path, line: lineNum, text: val });
            state.activeCommentSlot = null;
            renderInspectorBody();
            renderComposerBar();
          };
          cTa.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); addComment(); }
            else if (ev.key === 'Escape') { ev.preventDefault(); state.activeCommentSlot = null; renderInspectorBody(); }
          });
          var cRow = document.createElement('div');
          cRow.className = 'work-actions-row';
          var saveC = document.createElement('button');
          saveC.type = 'button';
          saveC.className = 'work-btn sm';
          saveC.textContent = 'Add comment';
          saveC.addEventListener('click', addComment);
          var cancelC = document.createElement('button');
          cancelC.type = 'button';
          cancelC.className = 'work-btn sm';
          cancelC.textContent = 'Cancel';
          cancelC.addEventListener('click', function () { state.activeCommentSlot = null; renderInspectorBody(); });
          cRow.append(saveC, cancelC);
          eBox.appendChild(cRow);
          eTd.appendChild(eBox);
          eTr.appendChild(eTd);
          tbody.appendChild(eTr);
          setTimeout(function () { if (cTa.isConnected) cTa.focus(); }, 0);
        }
      });
      table.appendChild(tbody);
      card.appendChild(table);
      stack.appendChild(card);
    });

    if (state.lineComments.length && !state.readonly) {
      var bar = document.createElement('div');
      bar.className = 'work-comments-bar';
      var countSpan = document.createElement('span');
      countSpan.textContent = state.lineComments.length + (state.lineComments.length === 1 ? ' comment' : ' comments');
      var sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'work-btn primary sm';
      sendBtn.textContent = 'Send comments';
      sendBtn.addEventListener('click', function () { void sendLineComments(); });
      bar.append(countSpan, sendBtn);
      stack.appendChild(bar);
    }
  }

  async function sendLineComments() {
    if (!state.lineComments.length) return;
    var proj = activeProject();
    if (!proj || !state.activeSessionName) return;
    var message = 'Please address these review comments on your changes:\n\n' +
      state.lineComments.map(function (c) { return '- ' + c.path + ':' + c.line + ' — ' + c.text; }).join('\n');
    state.lineComments = [];
    renderInspectorBody();
    renderComposerBar();
    try {
      var res = await api('/agent/message', { workspace: proj.workspace, session: state.activeSessionName, message: message, whenBusy: 'followUp' });
      updateSessionSummary(res);
    } catch (err) {
      state.stream.error = err.message;
      scheduleThreadFlush();
    }
  }

  async function startApplyPreview() {
    var proj = activeProject();
    var summary = activeSessionSummary();
    if (!proj || !summary) return;
    state.publishState = null;
    state.applyState = { loading: true };
    renderInspectorBody();
    renderComposerBar();
    try {
      var preview = await api('/agent/apply', { workspace: proj.workspace, session: summary.session, approved: false });
      state.applyState = { loading: false, preview: preview, error: null };
    } catch (err) {
      state.applyState = { loading: false, preview: null, error: err.message };
    }
    renderInspectorBody();
  }

  function buildApplyCard(proj, summary, ch) {
    var card = document.createElement('section');
    card.className = 'work-inline-card';
    if (state.applyState.loading) {
      card.textContent = 'Checking whether the changes apply cleanly…';
      return card;
    }
    if (state.applyState.error) {
      card.className = 'work-inline-card danger';
      card.innerHTML = '<div class="work-inline-head">Apply check failed</div><p class="muted">' + esc(state.applyState.error) + '</p>';
      var retryRow = document.createElement('div');
      retryRow.className = 'work-actions-row';
      var again = document.createElement('button');
      again.type = 'button';
      again.className = 'work-btn sm';
      again.textContent = 'Check again';
      again.addEventListener('click', function () { void startApplyPreview(); });
      var closeErr = document.createElement('button');
      closeErr.type = 'button';
      closeErr.className = 'work-btn sm';
      closeErr.textContent = 'Cancel';
      closeErr.addEventListener('click', function () { state.applyState = null; renderInspectorBody(); renderComposerBar(); });
      retryRow.append(again, closeErr);
      card.appendChild(retryRow);
      return card;
    }
    var preview = state.applyState.preview;
    card.innerHTML = '<div class="work-inline-head">Apply to your checkout?</div>' +
      '<dl class="work-kv"><dt>Folder</dt><dd>' + esc(proj.workspace) + '</dd>' +
      '<dt>Changes</dt><dd>' + ch.files.length + (ch.files.length === 1 ? ' file' : ' files') + ', +' + ch.insertions + ' −' + ch.deletions + '</dd>' +
      '<dt>Check</dt><dd>Applies cleanly</dd></dl>' +
      '<p class="muted">Apply leaves uncommitted changes in your folder and never commits.</p>';
    var row = document.createElement('div');
    row.className = 'work-actions-row';
    var confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'work-btn primary sm';
    confirmBtn.textContent = 'Apply';
    confirmBtn.addEventListener('click', async function () {
      confirmBtn.disabled = true;
      try {
        await api('/agent/apply', { workspace: proj.workspace, session: summary.session, approved: true, previewId: preview.previewId });
        state.applyState = null;
        var fresh = await api('/agent/session?workspace=' + encodeURIComponent(proj.workspace) + '&session=' + encodeURIComponent(summary.session));
        updateSessionSummary(fresh);
        renderInspectorBody();
        renderComposerBar();
      } catch (err) {
        state.applyState = { loading: false, preview: null, error: err.message };
        renderInspectorBody();
      }
    });
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'work-btn sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', function () { state.applyState = null; renderInspectorBody(); renderComposerBar(); });
    row.append(confirmBtn, cancelBtn);
    card.appendChild(row);
    return card;
  }

  async function startPublishInspect() {
    var proj = activeProject();
    var summary = activeSessionSummary();
    if (!proj || !summary) return;
    state.applyState = null;
    state.publishState = { loading: true };
    renderInspectorBody();
    renderComposerBar();
    try {
      var info = await api('/agent/publish', { workspace: proj.workspace, session: summary.session, action: 'inspect' });
      state.publishState = {
        loading: false,
        info: info,
        title: summary.title,
        body: 'Created from okbrain session `' + summary.session + '`.',
        commitMessage: summary.title,
        base: info.defaultBase || 'main',
        head: info.head || summary.branch,
        preview: null,
        error: null,
      };
    } catch (err) {
      state.publishState = { loading: false, error: err.message };
    }
    renderInspectorBody();
  }

  function buildPublishCard(proj, summary) {
    var card = document.createElement('section');
    card.className = 'work-inline-card';
    var pub = state.publishState;
    if (pub.loading) {
      card.textContent = 'Checking GitHub remote and token…';
      return card;
    }
    if (pub.error) {
      card.className = 'work-inline-card danger';
      card.innerHTML = '<div class="work-inline-head">Create pull request</div><p class="muted">' + esc(pub.error) + '</p>';
      var errRow = document.createElement('div');
      errRow.className = 'work-actions-row';
      var cancelE = document.createElement('button');
      cancelE.type = 'button';
      cancelE.className = 'work-btn sm';
      cancelE.textContent = 'Close';
      cancelE.addEventListener('click', function () { state.publishState = null; renderInspectorBody(); renderComposerBar(); });
      errRow.appendChild(cancelE);
      card.appendChild(errRow);
      return card;
    }
    var info = pub.info;
    if (!info.repository || !info.hasToken) {
      card.innerHTML = '<div class="work-inline-head">Create pull request</div>' +
        '<p class="muted">' + esc(!info.repository ? 'This checkout has no GitHub remote.' : 'Add a fine-grained GitHub token in Settings -> Connections before creating a pull request.') + '</p>';
      var rowNo = document.createElement('div');
      rowNo.className = 'work-actions-row';
      if (!info.hasToken) {
        var tokLink = document.createElement('a');
        tokLink.className = 'work-btn primary sm';
        tokLink.href = '#settings/connections';
        tokLink.textContent = 'Add a GitHub token';
        rowNo.appendChild(tokLink);
      }
      var closeNo = document.createElement('button');
      closeNo.type = 'button';
      closeNo.className = 'work-btn sm';
      closeNo.textContent = 'Cancel';
      closeNo.addEventListener('click', function () { state.publishState = null; renderInspectorBody(); renderComposerBar(); });
      rowNo.appendChild(closeNo);
      card.appendChild(rowNo);
      return card;
    }

    card.innerHTML = '<div class="work-inline-head">Create pull request</div>' +
      '<dl class="work-kv"><dt>Repository</dt><dd>' + esc(info.repository) + ' · base ' + esc(pub.base) + '</dd>' +
      '<dt>Branch</dt><dd>' + esc(pub.head) + '</dd></dl>' +
      '<label class="work-field"><span>Title</span><input type="text" data-pr-title value="' + esc(pub.title) + '"></label>' +
      '<label class="work-field"><span>Description</span><textarea rows="3" data-pr-body>' + esc(pub.body) + '</textarea></label>' +
      '<label class="work-field"><span>Commit message</span><input type="text" data-pr-commit value="' + esc(pub.commitMessage) + '"></label>';

    var titleIn = card.querySelector('[data-pr-title]');
    var bodyIn = card.querySelector('[data-pr-body]');
    var commitIn = card.querySelector('[data-pr-commit]');
    var syncFields = function () {
      pub.title = titleIn.value;
      pub.body = bodyIn.value;
      pub.commitMessage = commitIn.value;
      pub.preview = null;
    };
    titleIn.addEventListener('input', syncFields);
    bodyIn.addEventListener('input', syncFields);
    commitIn.addEventListener('input', syncFields);

    if (pub.preview) {
      var prevNote = document.createElement('div');
      prevNote.className = 'work-banner';
      prevNote.textContent = 'Preview ready: ' + pub.preview.files.length + ' files on ' + pub.preview.head + ' from base ' + pub.preview.baseSha.slice(0, 7) + '.';
      card.appendChild(prevNote);
    }

    var row = document.createElement('div');
    row.className = 'work-actions-row';
    if (!pub.preview) {
      var prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'work-btn primary sm';
      prevBtn.textContent = 'Preview';
      prevBtn.addEventListener('click', async function () {
        prevBtn.disabled = true;
        try {
          pub.preview = await api('/agent/publish', {
            workspace: proj.workspace, session: summary.session, action: 'preview',
            repository: info.repository, base: pub.base, head: pub.head,
            title: pub.title, body: pub.body, commitMessage: pub.commitMessage,
          });
          renderInspectorBody();
        } catch (err) {
          pub.error = err.message;
          renderInspectorBody();
        }
      });
      row.appendChild(prevBtn);
    } else {
      var createBtn = document.createElement('button');
      createBtn.type = 'button';
      createBtn.className = 'work-btn primary sm';
      createBtn.textContent = 'Create pull request';
      createBtn.addEventListener('click', async function () {
        createBtn.disabled = true;
        try {
          await api('/agent/publish', {
            workspace: proj.workspace, session: summary.session, action: 'publish',
            repository: info.repository, base: pub.base, head: pub.head,
            title: pub.title, body: pub.body, commitMessage: pub.commitMessage,
            approval: pub.preview.approval, approved: true,
          });
          state.publishState = null;
          var fresh = await api('/agent/session?workspace=' + encodeURIComponent(proj.workspace) + '&session=' + encodeURIComponent(summary.session));
          updateSessionSummary(fresh);
          renderInspectorBody();
          renderComposerBar();
        } catch (err) {
          pub.error = err.message;
          renderInspectorBody();
        }
      });
      row.appendChild(createBtn);
    }
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'work-btn sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', function () { state.publishState = null; renderInspectorBody(); renderComposerBar(); });
    row.appendChild(cancelBtn);
    card.appendChild(row);
    return card;
  }

  function renderChecksPane(stack) {
    var proj = activeProject();
    var summary = activeSessionSummary();
    var checks = state.stream.checks || (summary && summary.checks) || [];
    if (!checks.length) {
      var empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No checks yet.';
      stack.appendChild(empty);
    } else {
      checks.forEach(function (chk) {
        var row = document.createElement('div');
        row.className = 'work-check-row';
        var who = String(chk.actor || '').startsWith('okb-agent/') ? 'by agent' : 'by you';
        var ico = chk.status === 'passed' ? 'check' : chk.status === 'interrupted' ? 'pause' : 'alert';
        var cls = chk.status === 'passed' ? 'work-st-ready-for-review' : 'work-st-interrupted';
        row.innerHTML = '<div class="work-check-top"><span class="work-sess-status ' + cls + '">' + icon(ico) +
          '<span class="work-check-cmd">' + esc(chk.command) + '</span></span><span class="muted">' + esc(who) +
          (chk.durationMs != null ? ' · ' + esc(formatDuration(chk.durationMs)) : '') + '</span></div>' +
          '<div class="muted">exit ' + (chk.exitCode != null ? chk.exitCode : '—') + '</div>';
        if (chk.outputTail) {
          var det = document.createElement('details');
          det.innerHTML = '<summary>Output</summary><div class="work-cmd-box">' + esc(chk.outputTail) + '</div>';
          row.appendChild(det);
        }
        stack.appendChild(row);
      });
    }
    if (proj && summary && !state.readonly) {
      var runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'work-btn sm';
      runBtn.textContent = 'Run recorded checks';
      runBtn.disabled = state.stream.offline;
      runBtn.addEventListener('click', async function () {
        runBtn.disabled = true;
        runBtn.textContent = 'Running checks…';
        try {
          var res = await api('/agent/checks', { workspace: proj.workspace, session: summary.session });
          state.stream.checks = res.checks || [];
          renderInspectorBody();
        } catch (err) {
          var note = document.createElement('p');
          note.className = 'muted';
          note.textContent = err.message;
          stack.appendChild(note);
          runBtn.disabled = false;
          runBtn.textContent = 'Run recorded checks';
        }
      });
      stack.appendChild(runBtn);
    }
  }

  function renderCommandsPane(stack) {
    var sub = document.createElement('p');
    sub.className = 'muted';
    sub.textContent = 'Commands (read-only log)';
    stack.appendChild(sub);

    var cmds = extractThreadItems().filter(function (it) { return it.kind === 'tool' && it.name === 'bash'; });
    if (!cmds.length) {
      var empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No commands yet.';
      stack.appendChild(empty);
    } else {
      cmds.forEach(function (cmd) {
        var row = document.createElement('div');
        row.className = 'work-cmd-row';
        var approval = (state.stream.approvals || []).find(function (a) { return a.callId === cmd.id; });
        var statusLine = isRefusedTool(cmd)
          ? 'refused · the agent never pushes'
          : cmd.running
            ? 'running…'
            : ('exit ' + exitCodeOf(cmd) + ' · ' + (approval ? (approval.decision === 'allow-once' ? 'allowed once by you' : approval.decision || 'waiting') : 'approved command'));
        row.innerHTML = '<div class="work-check-cmd">$ ' + esc((cmd.args && cmd.args.command) || '') + '</div>' +
          '<div class="muted">' + esc(statusLine) + '</div>';
        if (cmd.resultText) {
          var lines = cmd.resultText.split('\n');
          var shown = lines.slice(-200).join('\n');
          var out = document.createElement('div');
          out.className = 'work-cmd-box';
          out.textContent = shown;
          row.appendChild(out);
        }
        stack.appendChild(row);
      });
    }
    var foot = document.createElement('p');
    foot.className = 'muted';
    foot.textContent = 'No terminal here. Use the CLI for interactive work.';
    stack.appendChild(foot);
  }

  function renderContextPane(stack) {
    var proj = activeProject();
    var summary = activeSessionSummary();
    var items = extractThreadItems().filter(function (it) { return it.kind === 'tool'; });
    var readPaths = [];
    items.filter(function (it) { return it.name === 'read' && it.args && it.args.path; }).forEach(function (it) {
      var label = it.args.path + (it.args.offset ? ' L' + it.args.offset : '');
      if (readPaths.indexOf(label) === -1) readPaths.push(label);
    });
    var mapFacts = items.filter(function (it) { return it.name === 'map_search' || it.name === 'map_checks' || it.name === 'map_facts'; });
    var consentInfo = proj && state.consentByWorkspace[proj.workspace];
    var folders = (consentInfo && consentInfo.consent && consentInfo.consent.folders) || (proj && proj.scopes) || ['.'];
    var ctx = contextPercent();

    var dl = document.createElement('dl');
    dl.className = 'work-kv';
    dl.innerHTML =
      '<dt>Read by the agent</dt><dd>' + (readPaths.length ? esc(readPaths.join(' · ')) : 'Nothing read yet.') + '</dd>' +
      '<dt>Code map facts used</dt><dd>' + (mapFacts.length ? esc(mapFacts.map(singleToolLabel).join(' · ')) : 'None yet.') + '</dd>' +
      '<dt>Folders the agent can use</dt><dd>' + esc(folders.includes('.') ? 'The whole repository' : folders.join(', ')) + '</dd>' +
      '<dt>Files the agent never sees</dt><dd>' + esc(EXCLUDED_SUMMARY) + '</dd>';
    stack.appendChild(dl);

    var exclDet = document.createElement('details');
    exclDet.innerHTML = '<summary>List of excluded patterns</summary><div class="work-cmd-box">' + esc(EXCLUDED_DETAILS.join('\n')) + '</div>';
    stack.appendChild(exclDet);

    if (summary) {
      var det = document.createElement('details');
      det.open = true;
      det.innerHTML = '<summary>Details</summary><dl class="work-kv">' +
        (summary.request ? '<dt>Request</dt><dd>' + esc(summary.request) + '</dd>' : '') +
        '<dt>Base commit</dt><dd>' + esc(summary.base.slice(0, 12)) + '</dd>' +
        '<dt>Isolated copy</dt><dd>' + esc(summary.worktree) + '</dd>' +
        '<dt>Provider</dt><dd>' + esc(providerLabel(summary.provider) + ' (' + summary.model + ')') + '</dd>' +
        '<dt>Reasoning</dt><dd>' + esc(summary.thinking || 'default') + '</dd>' +
        '<dt>Recorded usage</dt><dd>input ' + ctx.input.toLocaleString() + ' · output ' + ctx.output.toLocaleString() + ' · cache ' + ctx.cache.toLocaleString() + ' tokens</dd>' +
        (summary.applyReceipt ? '<dt>Apply receipt</dt><dd>Applied ' + esc(summary.applyReceipt.appliedAt) + ' (' + summary.applyReceipt.files.length + ' files)</dd>' : '') +
        (summary.pullRequest && summary.pullRequest.pullNumber ? '<dt>Pull request</dt><dd>#' + summary.pullRequest.pullNumber + ' (' + esc(summary.pullRequest.repository) + ')</dd>' : '') +
        '</dl>';
      stack.appendChild(det);
    }
  }

  /* ---- Dialog 1: New project (From GitHub / Local folder) ---------------- */
  function openNewProjectDialog(initialTab, preselectedPath) {
    if (state.readonly) return;
    var existing = document.getElementById('work-dialog-host');
    if (existing) existing.remove();
    var dlg = document.createElement('dialog');
    dlg.id = 'work-dialog-host';
    dlg.className = 'work-dialog';
    dlg.setAttribute('aria-label', 'New project');

    var tab = preselectedPath ? 'local' : (initialTab || 'github');
    var draft = {
      ghStatus: null,
      repos: null,
      repoQuery: '',
      selectedRepo: '',
      selectedBranch: 'main',
      publicMode: false,
      publicUrl: '',
      publicBranch: 'main',
      localPath: preselectedPath || '',
      localDisplay: preselectedPath || '',
      error: '',
      busy: false,
    };

    var inner = document.createElement('div');
    inner.className = 'work-dialog-inner';
    dlg.appendChild(inner);

    function renderDlg() {
      inner.innerHTML = '';
      var h2 = document.createElement('h2');
      h2.textContent = 'New project';
      var tabs = document.createElement('div');
      tabs.className = 'work-tabs';
      tabs.setAttribute('role', 'tablist');
      [['github', 'From GitHub'], ['local', 'Local folder']].forEach(function (pair) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'work-tab-btn';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(tab === pair[0]));
        b.textContent = pair[1];
        b.addEventListener('click', function () { tab = pair[0]; draft.error = ''; renderDlg(); });
        tabs.appendChild(b);
      });

      var body = document.createElement('div');
      body.className = 'work-pane-stack';
      if (tab === 'github') renderGitHubTab(body);
      else renderLocalTab(body);

      if (draft.error) {
        var errP = document.createElement('p');
        errP.className = 'work-st-interrupted';
        errP.setAttribute('role', 'alert');
        errP.textContent = draft.error;
        body.appendChild(errP);
      }

      var foot = document.createElement('div');
      foot.className = 'work-dialog-foot';
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'work-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () { dlg.close(); });
      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'work-btn primary';
      addBtn.textContent = draft.busy ? 'Adding project…' : 'Add project';
      addBtn.disabled = draft.busy;
      addBtn.addEventListener('click', function () { void submitNewProject(dlg, draft, tab, renderDlg); });
      foot.append(cancelBtn, addBtn);
      inner.append(h2, tabs, body, foot);
    }

    function renderGitHubTab(body) {
      if (draft.ghStatus === null) {
        body.innerHTML = '<p class="muted">Loading repositories…</p>';
        void rawApi('/api/github-token').then(function (st) {
          draft.ghStatus = st || { saved: false };
          if (draft.ghStatus.saved) {
            return rawApi('/api/github-token/repos').then(function (r) {
              draft.repos = (r && r.repositories) || [];
              if (draft.repos.length && !draft.selectedRepo) {
                draft.selectedRepo = draft.repos[0].fullName;
                draft.selectedBranch = draft.repos[0].defaultBranch || 'main';
              }
            });
          }
        }).catch(function (err) {
          draft.ghStatus = { saved: false };
          draft.error = err.message;
        }).finally(function () { if (dlg.open) renderDlg(); });
        return;
      }

      if (!draft.ghStatus.saved || draft.publicMode) {
        if (!draft.ghStatus.saved) {
          var noTok = document.createElement('div');
          noTok.className = 'work-banner';
          noTok.innerHTML = '<span>Connect GitHub to pick from your repositories.</span>' +
            '<a class="work-btn sm" href="#settings/connections">Add a GitHub token</a>';
          noTok.querySelector('a').addEventListener('click', function () { dlg.close(); });
          body.appendChild(noTok);
        }
        var urlField = document.createElement('label');
        urlField.className = 'work-field';
        urlField.innerHTML = '<span>Public repository URL</span><input type="url" placeholder="https://github.com/owner/repo" value="' + esc(draft.publicUrl) + '">';
        urlField.querySelector('input').addEventListener('input', function (ev) { draft.publicUrl = ev.target.value.trim(); });
        var brField = document.createElement('label');
        brField.className = 'work-field';
        brField.innerHTML = '<span>Branch</span><input type="text" value="' + esc(draft.publicBranch) + '">';
        brField.querySelector('input').addEventListener('input', function (ev) { draft.publicBranch = ev.target.value.trim() || 'main'; });
        body.append(urlField, brField);
        if (draft.ghStatus.saved) {
          var backList = document.createElement('button');
          backList.type = 'button';
          backList.className = 'work-btn sm';
          backList.textContent = 'Pick from your repositories instead';
          backList.addEventListener('click', function () { draft.publicMode = false; renderDlg(); });
          body.appendChild(backList);
        }
        return;
      }

      var search = document.createElement('input');
      search.type = 'search';
      search.setAttribute('aria-label', 'Search your repositories');
      search.placeholder = 'Search your repositories';
      search.value = draft.repoQuery;
      search.style.minHeight = '32px';
      search.style.padding = '4px 8px';
      search.style.border = '1px solid var(--line)';
      search.style.borderRadius = 'var(--radius-sm)';
      search.style.background = 'var(--surface)';
      search.style.color = 'var(--ink)';
      search.addEventListener('input', function () { draft.repoQuery = search.value; renderRepoRows(); });
      body.appendChild(search);

      var list = document.createElement('div');
      list.className = 'work-browser-list';
      body.appendChild(list);

      var brField2 = document.createElement('label');
      brField2.className = 'work-field';
      brField2.innerHTML = '<span>Branch</span><select></select>';
      var brSel = brField2.querySelector('select');
      function setBranchOptions(branches) {
        brSel.innerHTML = '';
        var opts = branches && branches.length ? branches : [draft.selectedBranch || 'main'];
        opts.forEach(function (name) {
          var opt = document.createElement('option');
          opt.value = name;
          opt.textContent = name;
          opt.selected = name === draft.selectedBranch;
          brSel.appendChild(opt);
        });
      }
      setBranchOptions([draft.selectedBranch]);
      brSel.addEventListener('change', function () { draft.selectedBranch = brSel.value; });
      body.appendChild(brField2);

      function renderRepoRows() {
        list.replaceChildren();
        var q = draft.repoQuery.trim().toLowerCase();
        var rows = (draft.repos || []).filter(function (r) { return !q || r.fullName.toLowerCase().indexOf(q) !== -1; });
        if (!rows.length) {
          list.innerHTML = '<p class="muted">No matching repositories.</p>';
          return;
        }
        rows.forEach(function (repo) {
          var row = document.createElement('label');
          row.className = 'work-browser-row';
          var left = document.createElement('span');
          left.style.display = 'inline-flex';
          left.style.alignItems = 'center';
          left.style.gap = '8px';
          var radio = document.createElement('input');
          radio.type = 'radio';
          radio.name = 'work-gh-repo';
          radio.checked = draft.selectedRepo === repo.fullName;
          radio.addEventListener('change', function () {
            draft.selectedRepo = repo.fullName;
            draft.selectedBranch = repo.defaultBranch || 'main';
            setBranchOptions([draft.selectedBranch]);
            void rawApi('/api/github-token/branches?repo=' + encodeURIComponent(repo.fullName)).then(function (res) {
              if (res && Array.isArray(res.branches)) setBranchOptions(res.branches);
            }).catch(function () {});
          });
          var nameSpan = document.createElement('span');
          nameSpan.textContent = repo.fullName;
          left.append(radio, nameSpan);
          var pushed = document.createElement('span');
          pushed.className = 'muted';
          pushed.textContent = repo.pushedAt ? ('pushed ' + relativeTime(repo.pushedAt)) : '';
          row.append(left, pushed);
          list.appendChild(row);
        });
      }
      renderRepoRows();

      var pubToggle = document.createElement('button');
      pubToggle.type = 'button';
      pubToggle.className = 'work-btn sm';
      pubToggle.textContent = 'Public repository? Paste its URL';
      pubToggle.addEventListener('click', function () { draft.publicMode = true; renderDlg(); });
      body.appendChild(pubToggle);
    }

    function renderLocalTab(body) {
      var host = document.createElement('div');
      host.className = 'work-pane-stack';
      body.appendChild(host);
      var selectedP = document.createElement('p');
      selectedP.className = 'muted';
      selectedP.textContent = draft.localDisplay ? ('Selected ' + draft.localDisplay) : 'Choose a folder on this computer.';
      body.appendChild(selectedP);

      function browse(dirPath) {
        host.innerHTML = '<p class="muted">Loading folders…</p>';
        var q = dirPath ? ('?path=' + encodeURIComponent(dirPath)) : '';
        void rawApi('/api/setup/folders' + q).then(function (listing) {
          if (!dlg.open) return;
          host.innerHTML = '';
          var top = document.createElement('div');
          top.className = 'work-actions-row';
          var cur = document.createElement('strong');
          cur.textContent = listing.displayPath;
          cur.style.flex = '1';
          top.appendChild(cur);
          if (listing.parent) {
            var upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.className = 'work-btn sm';
            upBtn.textContent = 'Up';
            upBtn.addEventListener('click', function () { browse(listing.parent); });
            top.appendChild(upBtn);
          }
          var useCur = document.createElement('button');
          useCur.type = 'button';
          useCur.className = 'work-btn sm';
          useCur.textContent = 'Use this folder';
          useCur.addEventListener('click', function () {
            draft.localPath = listing.path;
            draft.localDisplay = listing.displayPath;
            selectedP.textContent = 'Selected ' + listing.displayPath;
          });
          top.appendChild(useCur);
          host.appendChild(top);

          var list = document.createElement('div');
          list.className = 'work-browser-list';
          (listing.folders || []).forEach(function (entry) {
            var row = document.createElement('button');
            row.type = 'button';
            row.className = 'work-browser-row';
            row.innerHTML = '<span>' + icon('folder') + ' ' + esc(entry.name) + '</span>' +
              '<span class="muted">' + (entry.isGit ? 'Git repository' : '') + '</span>';
            row.addEventListener('click', function () {
              draft.localPath = entry.path;
              draft.localDisplay = entry.displayPath;
              selectedP.textContent = 'Selected ' + entry.displayPath;
              if (!entry.isGit) browse(entry.path);
            });
            row.addEventListener('dblclick', function () { browse(entry.path); });
            list.appendChild(row);
          });
          host.appendChild(list);
        }).catch(function (err) {
          host.innerHTML = '<p class="work-st-interrupted">' + esc(err.message) + '</p>';
        });
      }
      browse(draft.localPath || '');
    }

    document.body.appendChild(dlg);
    renderDlg();
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.showModal();
  }

  async function submitNewProject(dlg, draft, tab, rerender) {
    draft.error = '';
    draft.busy = true;
    rerender();
    try {
      var workspace = '';
      var title;
      if (tab === 'github') {
        var useRepo = draft.ghStatus && draft.ghStatus.saved && !draft.publicMode && draft.selectedRepo;
        var repoUrl = useRepo ? ('https://github.com/' + draft.selectedRepo) : draft.publicUrl;
        var branch = useRepo ? draft.selectedBranch : draft.publicBranch;
        if (!repoUrl) throw new Error('Choose a repository or enter a public repository URL.');
        var checkout = await api('/github-checkouts', {
          url: repoUrl,
          branch: branch || 'main',
          approved: true,
          ...(useRepo ? { useSavedToken: true } : {}),
        });
        workspace = checkout.workspace;
        title = checkout.repository ? checkout.repository.split('/').pop() : undefined;
      } else {
        if (!draft.localPath) throw new Error('Select a local folder first.');
        workspace = draft.localPath;
      }
      var created = await api('/projects', {
        workspace: workspace,
        ...(title ? { title: title } : {}),
      });
      dlg.close();
      state.projects = await api('/projects');
      await refreshProjectConsent(created.workspace);
      await refreshProjectSessions(created.workspace);
      selectProject(created.id, null);
    } catch (err) {
      draft.busy = false;
      draft.error = err.message;
      rerender();
    }
  }

  /* ---- Dialog 2: Consent ------------------------------------------------- */
  function openConsentDialog(proj, requested, changes, onAllow) {
    var existing = document.getElementById('work-dialog-host');
    if (existing) existing.remove();
    var dlg = document.createElement('dialog');
    dlg.id = 'work-dialog-host';
    dlg.className = 'work-dialog';
    dlg.setAttribute('aria-label', 'Before the agent works on ' + proj.title);

    var consentInfo = state.consentByWorkspace[proj.workspace] || {};
    var form = {
      provider: requested.provider || proj.provider,
      model: requested.model || proj.model,
      folders: (requested.folders || proj.scopes || ['.']).slice(),
      policy: requested.policy || 'ask',
      editProvider: false,
      editFolders: false,
      showExcluded: false,
      error: '',
    };

    var inner = document.createElement('div');
    inner.className = 'work-dialog-inner';
    dlg.appendChild(inner);

    function renderConsent() {
      inner.innerHTML = '';
      var h2 = document.createElement('h2');
      h2.textContent = 'Before the agent works on ' + proj.title;
      inner.appendChild(h2);

      if (changes && changes.length && changes[0] !== 'first run') {
        var changedNote = document.createElement('div');
        changedNote.className = 'work-banner warn';
        changedNote.textContent = 'Changed: ' + changes.join(', ') + '.';
        inner.appendChild(changedNote);
      }

      var whereSec = document.createElement('div');
      whereSec.className = 'work-pane-stack';
      var keyText = providerHasKey(form.provider) ? 'with the key saved in okbrain.' : '— no key saved for this provider yet.';
      whereSec.innerHTML = '<div class="work-actions-row" style="justify-content:space-between"><strong>Where your code goes</strong>' +
        '<button type="button" class="work-btn sm" data-toggle-provider>Change</button></div>' +
        '<p class="muted" style="margin:0">Files the agent reads, and your messages, go to ' + esc(providerLabel(form.provider)) + ' (' + esc(form.model) + ') ' + esc(keyText) + '</p>';
      whereSec.querySelector('[data-toggle-provider]').addEventListener('click', function () {
        form.editProvider = !form.editProvider;
        renderConsent();
      });
      if (form.editProvider) {
        var pSel = document.createElement('select');
        pSel.setAttribute('aria-label', 'Provider and model');
        state.models.forEach(function (g) {
          g.models.slice(0, 8).forEach(function (m) {
            var opt = document.createElement('option');
            opt.value = g.provider + '::' + m.id;
            opt.textContent = g.label + ' — ' + m.id;
            opt.selected = g.provider === form.provider && m.id === form.model;
            pSel.appendChild(opt);
          });
        });
        pSel.addEventListener('change', function () {
          var parts = pSel.value.split('::');
          form.provider = parts[0];
          form.model = parts[1];
          renderConsent();
        });
        whereSec.appendChild(pSel);
      }
      inner.appendChild(whereSec);

      var folderSec = document.createElement('div');
      folderSec.className = 'work-pane-stack';
      folderSec.innerHTML = '<div class="work-actions-row" style="justify-content:space-between"><strong>Folders the agent can use</strong>' +
        '<button type="button" class="work-btn sm" data-toggle-folders>Change</button></div>' +
        '<p class="muted" style="margin:0">' + esc(form.folders.includes('.') ? 'The whole repository' : form.folders.join(', ')) + '</p>';
      folderSec.querySelector('[data-toggle-folders]').addEventListener('click', function () {
        form.editFolders = !form.editFolders;
        renderConsent();
      });
      if (form.editFolders) {
        var fInput = document.createElement('label');
        fInput.className = 'work-field';
        fInput.innerHTML = '<span>Repository-relative folders (comma-separated, or . for all)</span><input type="text" value="' + esc(form.folders.join(', ')) + '">';
        fInput.querySelector('input').addEventListener('change', function (ev) {
          var parsed = ev.target.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
          form.folders = parsed.length ? parsed : ['.'];
          renderConsent();
        });
        folderSec.appendChild(fInput);
      }
      inner.appendChild(folderSec);

      var exclSec = document.createElement('div');
      exclSec.className = 'work-pane-stack';
      exclSec.innerHTML = '<div class="work-actions-row" style="justify-content:space-between"><strong>Files the agent never sees</strong>' +
        '<button type="button" class="work-btn sm" data-toggle-excl>' + (form.showExcluded ? 'Hide list' : 'See list') + '</button></div>' +
        '<p class="muted" style="margin:0">' + esc(EXCLUDED_SUMMARY) + '</p>';
      exclSec.querySelector('[data-toggle-excl]').addEventListener('click', function () {
        form.showExcluded = !form.showExcluded;
        renderConsent();
      });
      if (form.showExcluded) {
        var listBox = document.createElement('div');
        listBox.className = 'work-cmd-box';
        listBox.textContent = EXCLUDED_DETAILS.join('\n');
        exclSec.appendChild(listBox);
      }
      inner.appendChild(exclSec);

      var cmdSec = document.createElement('div');
      cmdSec.className = 'work-pane-stack';
      cmdSec.innerHTML = '<strong>Commands</strong>';
      var checksText = ((consentInfo.recordedChecks || []).map(function (c) { return c.command; }).slice(0, 3).join(' and ')) || 'Recorded checks';
      [
        { id: 'ask', title: 'Ask before commands', desc: 'Every command waits for your answer.' },
        { id: 'approved', title: 'Allow approved commands', desc: checksText + ' run without asking. They run project code that the agent can change. Other commands wait for you.' },
      ].forEach(function (opt) {
        var lbl = document.createElement('label');
        lbl.className = 'work-radio-opt';
        var rad = document.createElement('input');
        rad.type = 'radio';
        rad.name = 'consent-policy';
        rad.checked = form.policy === opt.id;
        rad.addEventListener('change', function () { form.policy = opt.id; });
        var txt = document.createElement('span');
        txt.innerHTML = '<strong>' + esc(opt.title) + '</strong><br><span class="muted">' + esc(opt.desc) + '</span>';
        lbl.append(rad, txt);
        cmdSec.appendChild(lbl);
      });

      if (consentInfo.dockerAvailable) {
        var autoLbl = document.createElement('label');
        autoLbl.className = 'work-radio-opt';
        var autoRad = document.createElement('input');
        autoRad.type = 'radio';
        autoRad.name = 'consent-policy';
        autoRad.checked = form.policy === 'automatic';
        autoRad.addEventListener('change', function () { form.policy = 'automatic'; });
        autoLbl.append(autoRad, Object.assign(document.createElement('span'), { innerHTML: '<strong>Automatic</strong><br><span class="muted">Commands run in the configured container without asking.</span>' }));
        cmdSec.appendChild(autoLbl);
      } else {
        var autoNote = document.createElement('div');
        autoNote.className = 'work-actions-row';
        autoNote.innerHTML = '<span class="muted">Automatic runs commands in a container without asking. It needs the container worker.</span>';
        var setupBtn = document.createElement('button');
        setupBtn.type = 'button';
        setupBtn.className = 'work-btn sm';
        setupBtn.textContent = 'Set it up';
        setupBtn.addEventListener('click', function () { dlg.close(); openMoreItem('deployment'); });
        autoNote.appendChild(setupBtn);
        cmdSec.appendChild(autoNote);
      }
      inner.appendChild(cmdSec);

      var assurance = document.createElement('p');
      assurance.className = 'muted';
      assurance.style.margin = '0';
      assurance.textContent = 'The agent works in an isolated copy. Your folder and GitHub change only when you apply or publish.';
      inner.appendChild(assurance);

      if (form.error) {
        var errP = document.createElement('p');
        errP.className = 'work-st-interrupted';
        errP.textContent = form.error;
        inner.appendChild(errP);
      }

      var foot = document.createElement('div');
      foot.className = 'work-dialog-foot';
      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'work-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () { dlg.close(); });
      var allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'work-btn primary';
      allowBtn.textContent = onAllow ? 'Allow and start' : 'Save settings';
      allowBtn.addEventListener('click', async function () {
        allowBtn.disabled = true;
        try {
          var updated = await api('/agent/consent', {
            workspace: proj.workspace,
            provider: form.provider,
            model: form.model,
            folders: form.folders,
            policy: form.policy,
            consent: true,
          });
          state.consentByWorkspace[proj.workspace] = updated;
          state.provider = form.provider;
          state.model = form.model;
          state.folders = form.folders;
          state.policy = form.policy;
          dlg.close();
          if (typeof onAllow === 'function') onAllow(form);
          else renderComposerBar();
        } catch (err) {
          form.error = err.message;
          renderConsent();
        }
      });
      foot.append(cancelBtn, allowBtn);
      inner.appendChild(foot);
    }

    document.body.appendChild(dlg);
    renderConsent();
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.showModal();
  }

  /* ---- Dialog 3: Delete session confirmation ----------------------------- */
  function openDeleteDialog(workspace, summary) {
    var existing = document.getElementById('work-dialog-host');
    if (existing) existing.remove();
    var dlg = document.createElement('dialog');
    dlg.id = 'work-dialog-host';
    dlg.className = 'work-dialog';
    dlg.setAttribute('aria-label', 'Delete session');
    var inner = document.createElement('div');
    inner.className = 'work-dialog-inner';
    inner.innerHTML = '<h2>Delete "' + esc(summary.title) + '"?</h2>' +
      '<p class="muted">This removes the transcript, its isolated copy, and branch <code>' + esc(summary.branch) + '</code>. Any unapplied changes in the isolated copy will be lost.</p>';
    var foot = document.createElement('div');
    foot.className = 'work-dialog-foot';
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'work-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', function () { dlg.close(); });
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'work-btn danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async function () {
      delBtn.disabled = true;
      try {
        await api('/agent/delete', { workspace: workspace, session: summary.session });
        dlg.close();
        if (state.activeSessionName === summary.session) {
          stopStream();
          state.activeSessionName = null;
          state.stream.summary = null;
          state.stream.entries = [];
          state.stream.changes = null;
          if (window.okbShell && window.okbShell.pane.isOpen('work-inspector')) window.okbShell.pane.close();
        }
        await refreshProjectSessions(workspace);
        renderMain();
      } catch (err) {
        delBtn.disabled = false;
        var p = document.createElement('p');
        p.className = 'work-st-interrupted';
        p.textContent = err.message;
        inner.appendChild(p);
      }
    });
    foot.append(cancelBtn, delBtn);
    inner.appendChild(foot);
    dlg.appendChild(inner);
    document.body.appendChild(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    dlg.showModal();
  }

  /* ---- More menu & lazy right-pane subviews ------------------------------ */
  function workMoreSections() {
    var hasProj = Boolean(activeProject());
    if (!hasProj) {
      return [
        {
          title: 'Work',
          items: [
            { id: 'quick-sessions', label: 'Quick sessions', run: function () { location.hash = '#coding/standalone'; } },
            { id: 'team-access', label: 'Team access', run: function () { openMoreItem('team-access'); } },
            { id: 'new-project', label: 'New project…', disabled: state.readonly, run: function () { openNewProjectDialog('github'); } },
            { id: 'setup', label: 'Setup', run: function () { location.hash = '#setup'; } },
          ],
        },
      ];
    }
    return [
      {
        title: 'Context',
        items: [
          { id: 'manual-context', label: 'Manual context', run: function () { openMoreItem('manual-context'); } },
          { id: 'presets', label: 'Presets', run: function () { openMoreItem('presets'); } },
          { id: 'profiles', label: 'Profiles', run: function () { openMoreItem('profiles'); } },
          { id: 'code-map', label: 'Code map', run: function () { openMoreItem('code-map'); } },
          { id: 'learned-state', label: 'Learned state', run: function () { openMoreItem('learned-state'); } },
        ],
      },
      {
        title: 'Models',
        items: [
          { id: 'routing', label: 'Routing', run: function () { openMoreItem('routing'); } },
          { id: 'evaluation', label: 'Evaluation', run: function () { openMoreItem('evaluation'); } },
        ],
      },
      {
        title: 'Project',
        items: [
          { id: 'github', label: 'GitHub', run: function () { openMoreItem('github'); } },
          { id: 'team-access', label: 'Team access', run: function () { openMoreItem('team-access'); } },
          { id: 'retention', label: 'Retention', run: function () { openMoreItem('retention'); } },
          { id: 'deployment', label: 'Deployment', run: function () { openMoreItem('deployment'); } },
          { id: 'audit-events', label: 'Audit events', run: function () { openMoreItem('audit-events'); } },
          { id: 'project-settings', label: 'Project settings', run: function () { openMoreItem('project-settings'); } },
        ],
      },
    ];
  }

  function openMoreItem(itemId, extra) {
    state.moreView = itemId;
    if (!window.okbShell) return;
    var titles = {
      'manual-context': 'Manual context',
      presets: 'Presets',
      profiles: 'Profiles',
      'code-map': 'Code map',
      'learned-state': 'Learned state',
      routing: 'Routing',
      evaluation: 'Evaluation',
      github: 'GitHub',
      'team-access': 'Team access',
      retention: 'Retention',
      deployment: 'Deployment',
      'audit-events': 'Audit events',
      'project-settings': 'Project settings',
      'alternative-reviews': 'Alternative reviews',
    };
    var title = titles[itemId] || 'More';
    var headerEl = document.createElement('div');
    headerEl.style.display = 'flex';
    headerEl.style.alignItems = 'center';
    headerEl.style.gap = '8px';
    headerEl.style.flex = '1';
    headerEl.style.minWidth = '0';
    var backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'work-more-back';
    backBtn.innerHTML = icon('arrow-left') + '<span>More</span>';
    backBtn.addEventListener('click', function () {
      window.okbShell.pane.close();
      window.okbShell.more.open();
    });
    var titleEl = document.createElement('span');
    titleEl.className = 'shell-pane-title';
    titleEl.textContent = title;
    headerEl.append(backBtn, titleEl);

    window.okbShell.pane.open({
      id: 'work-more',
      title: title,
      headerEl: headerEl,
      render: function (bodyEl) {
        bodyEl.innerHTML = '<p class="muted">Loading ' + esc(title.toLowerCase()) + '…</p>';
        window.okbLoader.ensure('work-more').then(function () {
          if (!alive() || state.moreView !== itemId) return;
          window.okbWorkMore.mount(bodyEl, {
            view: itemId,
            project: activeProject(),
            projects: state.projects,
            models: state.models,
            readonly: state.readonly,
            api: api,
            extra: extra,
            subscribe: function (fn) {
              state.projectListeners.add(fn);
              return function () { state.projectListeners.delete(fn); };
            },
            onProjectUpdated: async function () {
              state.projects = await api('/projects');
              var p = activeProject();
              if (p) await refreshProjectConsent(p.workspace);
              renderSidebar();
              renderComposerBar();
            },
          });
        }, function () {
          if (bodyEl.isConnected) window.okbLoader.renderError(bodyEl, function () { openMoreItem(itemId, extra); });
        });
      },
      onClose: function () { state.moreView = null; },
    });
  }

  /* ---- Navigation & Project/Session Selection ---------------------------- */
  function updateHash(projectId, sessionName) {
    var next = '#coding';
    if (projectId) {
      next += '/' + encodeURIComponent(projectId);
      if (sessionName) next += '?agent=' + encodeURIComponent(sessionName);
    }
    if (location.hash !== next) history.replaceState(null, '', next);
  }

  function selectProject(projectId, sessionName) {
    var proj = state.projects.find(function (p) { return p.id === projectId; });
    if (!proj) return;
    state.activeProjectId = proj.id;
    state.activeSessionName = sessionName || null;
    state.applyState = null;
    state.publishState = null;
    state.lineComments = [];
    state.activeCommentSlot = null;
    state.denyOpenId = null;
    state.stream.error = null;
    state.stream.summary = null;
    state.stream.entries = [];
    state.stream.tools = [];
    state.stream.approvals = [];
    state.stream.plan = null;
    state.stream.checks = [];
    state.stream.inbox = [];
    state.stream.changes = null;
    var consentInfo = state.consentByWorkspace[proj.workspace];
    state.provider = (consentInfo && consentInfo.consent && consentInfo.consent.provider) || proj.provider;
    state.model = (consentInfo && consentInfo.consent && consentInfo.consent.model) || proj.model;
    state.policy = (consentInfo && consentInfo.consent && consentInfo.consent.policy) || 'ask';
    state.folders = (consentInfo && consentInfo.consent && consentInfo.consent.folders) || proj.scopes || ['.'];
    updateHash(proj.id, state.activeSessionName);
    syncWindowTitle();
    renderSidebar();
    renderMain();
    connectStream(0);
    if (!sessionName && window.okbShell && window.okbShell.pane.isOpen('work-inspector')) {
      window.okbShell.pane.close();
    }
    if (window.okbShell && window.innerWidth < 800) window.okbShell.drawer.close();
  }

  function parseRoute(arg) {
    var raw = arg || '';
    var qIdx = raw.indexOf('?');
    var pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    var query = new URLSearchParams(qIdx >= 0 ? raw.slice(qIdx + 1) : '');
    var parts = pathPart ? pathPart.split('/') : [];
    return { pathPart: pathPart, parts: parts, query: query };
  }

  /* ---- Sidebar Controls Wiring ------------------------------------------- */
  function bindSidebarControls() {
    var newBtn = document.getElementById('work-new-session-btn');
    if (newBtn && !newBtn.dataset.workBound) {
      newBtn.dataset.workBound = '1';
      newBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        if (!state.projects.length) openNewProjectDialog('github');
        else selectProject(state.activeProjectId || state.projects[0].id, null);
      });
    }
    var filterIn = document.getElementById('work-session-filter');
    if (filterIn && !filterIn.dataset.workBound) {
      filterIn.dataset.workBound = '1';
      filterIn.addEventListener('input', function () {
        state.filterText = filterIn.value;
        renderSidebar();
      });
    }
  }

  /* ---- Global Click/Key Handling ----------------------------------------- */
  document.addEventListener('click', function (ev) {
    if (state.popover && !state.popover.el.contains(ev.target) && ev.target !== state.popover.trigger && !state.popover.trigger.contains(ev.target)) {
      closePopover(false);
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (!state.mounted) return;
    if (ev.key === 'Escape' && state.popover) {
      ev.preventDefault();
      ev.stopPropagation();
      closePopover(true);
    }
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && state.lineComments.length && state.paneTab === 'changes') {
      ev.preventDefault();
      void sendLineComments();
    }
  }, true);

  /* ---- Mount / Unmount --------------------------------------------------- */
  function unmount() {
    state.mounted = false;
    closePopover(false);
    stopStream();
    if (window.okbShell) {
      window.okbShell.setRunStopHandler(null);
      if (window.okbShell.pane.isOpen('work-inspector') || window.okbShell.pane.isOpen('work-more')) {
        window.okbShell.pane.close();
      }
    }
  }

  async function mount(container, arg, staleFn, readonly) {
    stopStream();
    closePopover(false);
    state.mounted = true;
    state.container = container;
    state.staleFn = staleFn;
    state.readonly = Boolean(readonly);
    bindSidebarControls();

    if (window.okbShell) {
      window.okbShell.setRunStopHandler(function () {
        var active = document.activeElement;
        var inMain = container && container.contains(active);
        var summary = activeSessionSummary();
        if (inMain && summary && summary.status === 'working') {
          void stopActiveRun();
          return true;
        }
        return false;
      });
      window.okbShell.setWorkHooks({
        newSession: function () {
          if (!state.projects.length) openNewProjectDialog('github');
          else selectProject(state.activeProjectId || state.projects[0].id, null);
        },
        openNewProject: function () { openNewProjectDialog('github'); },
        togglePane: function (tab) { toggleInspector(tab || 'changes'); },
        openFileFilter: openFileFilter,
        moreSections: workMoreSections,
        paletteItems: function () {
          return workMoreSections().flatMap(function (sec) {
            return sec.items.map(function (it) {
              return { id: 'work-more-' + it.id, label: it.label, meta: 'Work · ' + sec.title, keywords: 'work more ' + it.id + ' ' + sec.title.toLowerCase(), run: it.run };
            });
          });
        },
      });
    }

    var parsed = parseRoute(arg);
    if (parsed.parts[0] === 'standalone') {
      container.innerHTML = '<div class="shell-loading-view">Loading Quick sessions…</div>';
      try {
        await window.okbLoader.ensure('work-more');
        if (!alive()) return;
        var host = document.createElement('div');
        host.className = 'stack';
        host.style.padding = 'var(--space-5)';
        container.replaceChildren(host);
        await window.okbCodingStandalone.mount(host, {
          coding: api,
          readonly: state.readonly,
          detached: function () { return !alive(); },
        });
      } catch (_) {
        if (alive()) window.okbLoader.renderError(container, function () { void mount(container, arg, staleFn, readonly); });
      }
      return;
    }

    container.innerHTML = '<div class="shell-loading-view">Loading Work…</div>';
    try {
      var results = await Promise.all([
        api('/projects'),
        api('/models').catch(function () { return []; }),
        rawApi('/api/provider-keys').catch(function () { return []; }),
      ]);
      if (!alive()) return;
      state.projects = Array.isArray(results[0]) ? results[0] : [];
      state.models = Array.isArray(results[1]) ? results[1] : [];
      state.providerKeys = Array.isArray(results[2]) ? results[2] : [];

      void api('/standalone').then(function (st) {
        if (!alive()) return;
        state.quickSessions = (st && Array.isArray(st.sessions)) ? st.sessions : [];
        renderSidebar();
      }).catch(function () {});

      var macWorkspace = parsed.pathPart && parsed.pathPart.startsWith('workspace=')
        ? parsed.pathPart.slice('workspace='.length)
        : null;
      var requestedProject = state.projects.find(function (p) { return p.id === parsed.parts[0]; }) || state.projects[0] || null;
      state.activeProjectId = requestedProject ? requestedProject.id : null;
      var requestedAgent = parsed.query.get('agent');
      var forceNew = parsed.query.get('new') === '1';
      state.activeSessionName = (requestedProject && requestedAgent) ? requestedAgent : null;

      if (requestedProject) {
        var ciInit = state.consentByWorkspace[requestedProject.workspace];
        state.provider = (ciInit && ciInit.consent && ciInit.consent.provider) || requestedProject.provider;
        state.model = (ciInit && ciInit.consent && ciInit.consent.model) || requestedProject.model;
        state.policy = (ciInit && ciInit.consent && ciInit.consent.policy) || 'ask';
        state.folders = (ciInit && ciInit.consent && ciInit.consent.folders) || requestedProject.scopes || ['.'];
      }

      syncWindowTitle();
      renderSidebar();
      renderMain();
      connectStream(0);

      void Promise.all(state.projects.map(function (p) {
        return Promise.all([refreshProjectSessions(p.workspace), refreshProjectConsent(p.workspace)]);
      })).then(function () {
        if (!alive()) return;
        if (requestedProject && !state.activeSessionName && !forceNew && !parsed.query.get('session') && !parsed.parts[1] && !state.composerText.trim()) {
          var projSessions = currentSessions(requestedProject.workspace).filter(function (s) { return !s.archived; });
          if (projSessions.length) {
            state.activeSessionName = projSessions[0].session;
            updateHash(requestedProject.id, state.activeSessionName);
            renderMain();
            connectStream(0);
          }
        }
        renderSidebar();
        renderComposerBar();
      });

      if (macWorkspace) {
        openNewProjectDialog('local', macWorkspace);
      } else if (parsed.query.get('new-project') === '1') {
        openNewProjectDialog('github');
      } else if (parsed.parts[1] === 'github' && requestedProject) {
        openMoreItem('github', { session: parsed.parts[2], id: parsed.parts[3] });
      } else if (parsed.parts[1] === 'patch' && requestedProject) {
        openMoreItem('manual-context', { session: parsed.parts[2], request: parsed.parts[3] });
      } else if (parsed.query.get('session') && requestedProject) {
        openMoreItem('manual-context', { session: parsed.query.get('session'), request: parsed.query.get('request') });
      }
      return;
    } catch (err) {
      if (alive()) window.okbLoader.renderError(container, function () { void mount(container, arg, staleFn, readonly); });
    }
  }

  window.okbWork = {
    mount: mount,
    unmount: unmount,
    newSession: function () {
      if (!state.projects.length) openNewProjectDialog('github');
      else selectProject(state.activeProjectId || state.projects[0].id, null);
    },
    openNewProject: function () { openNewProjectDialog('github'); },
    openMore: openMoreItem,
    subscribeProject: function (fn) {
      state.projectListeners.add(fn);
      return function () { state.projectListeners.delete(fn); };
    },
  };
})();
