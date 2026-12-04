/* Renders a Manual context preview: every excerpt, map line, fact, deferred
   excerpt, work order, model route, and provider preference that approval
   sends. The team page (coding.js) and Work -> More -> Manual context
   (work-more.js) share it, so both show the same payload before approval. */
(function () {
  'use strict';

  function disclosure(label, value, reason) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    const pre = document.createElement('pre');
    summary.textContent = label;
    pre.textContent = value;
    details.append(summary);
    if (reason) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = Array.isArray(reason) ? reason.join(' · ') : reason;
      details.append(p);
    }
    details.append(pre);
    return details;
  }

  function listBlock(title, lines) {
    const block = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = title;
    const list = document.createElement('ul');
    list.className = 'coding-map';
    for (const line of lines) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    block.append(summary, list);
    return block;
  }

  function routeLabel(route) {
    const name = (model) => model.provider + '/' + model.model + (model.thinkingLevel ? ' (' + model.thinkingLevel + ' reasoning)' : '');
    const chosen = name(route.choice);
    return chosen + (chosen === name(route.baseline) ? '' : ' (baseline ' + name(route.baseline) + ')') +
      (route.fallbacks.length ? ', then ' + route.fallbacks.map(name).join(', ') + ' if its provider fails' : '');
  }

  function planContents(el, plan) {
    const summary = document.createElement('p');
    summary.textContent = (plan.mode === 'fan-out' ? plan.orders.length + ' workers. ' : 'One worker. ') + plan.reason + ' About ' +
      plan.estimatedTokens.toLocaleString() + ' estimated input tokens across all planned calls.';
    const pieces = [summary];
    if (plan.openRouter) {
      const preferences = plan.openRouter;
      const note = document.createElement('p');
      note.className = 'muted';
      note.dataset.openRouter = '';
      note.textContent = 'OpenRouter provider preferences: ' + [
        preferences.dataCollection ? 'data collection ' + preferences.dataCollection : '',
        preferences.zdr === undefined ? '' : preferences.zdr ? 'zero data retention endpoints only' : 'zero data retention not required',
        preferences.order?.length ? 'providers in order ' + preferences.order.join(', ') : '',
        preferences.allowFallbacks === undefined ? '' : preferences.allowFallbacks ? 'other providers allowed' : 'no other providers',
        preferences.sort ? 'sorted by ' + preferences.sort : '',
      ].filter(Boolean).join('; ') + '.';
      pieces.push(note);
    }
    for (const warning of plan.warnings || []) {
      const note = document.createElement('p');
      note.className = 'muted';
      note.setAttribute('role', 'note');
      note.textContent = warning;
      pieces.push(note);
    }
    for (const order of plan.orders) {
      const section = document.createElement('section');
      section.className = 'stack';
      section.dataset.workOrder = order.id;
      const title = document.createElement('h4');
      title.textContent = order.scope === '.' ? 'Whole selection' : order.scope;
      const model = document.createElement('p');
      model.className = 'muted';
      model.textContent = 'Model: ' + routeLabel(order.route) + '. ' + order.route.reason;
      const items = document.createElement('div');
      items.className = 'stack';
      previewContents(items, order);
      const goal = document.createElement('p');
      goal.textContent = order.goal;
      section.append(title, model, goal);
      if (order.allowedDirectories?.length) section.append(listBlock('Allowed directories', order.allowedDirectories));
      section.append(items);
      if (order.interfaces.length) section.append(listBlock('Links to other work orders', order.interfaces));
      pieces.push(section);
    }
    if (plan.synthesis) {
      const combine = document.createElement('p');
      combine.className = 'muted';
      combine.textContent = 'The reports are combined by ' + routeLabel(plan.synthesis.route) + '.';
      pieces.push(combine);
    }
    el.replaceChildren(...pieces);
  }

  function previewContents(el, preview) {
    if (preview.plan) return planContents(el, preview.plan);
    if (preview.packages) {
      const sections = preview.packages.map((entry) => {
        const section = document.createElement('section');
        section.className = 'stack';
        const title = document.createElement('h4');
        title.textContent = entry.project;
        const items = document.createElement('div');
        items.className = 'stack';
        previewContents(items, entry);
        section.append(title, items);
        return section;
      });
      el.replaceChildren(...sections);
      return;
    }
    const content = preview.excerpts || preview.files;
    const manifest = preview.manifest;
    if (!content.length) {
      el.textContent = manifest ? 'No source matches. Try a narrower scope or a different query.' : 'This request includes your task and active conversation history.';
      return;
    }
    const title = document.createElement('p');
    title.textContent = manifest
      ? content.length + ' excerpts · ' + manifest.estimatedTokens.toLocaleString() + ' estimated tokens'
      : content.length + ' files';
    const pieces = [title];
    if (manifest && Object.values(manifest.limitsReached).some(Boolean)) {
      const limited = document.createElement('p');
      limited.className = 'muted';
      limited.textContent = 'The selection reached a scan or context limit. Narrow the directories or refine your query for more precise excerpts.';
      pieces.push(limited);
    }
    if (preview.guidance) pieces.push(disclosure('Project guidance', preview.guidance));
    content.forEach((part, index) => {
      const lines = part.startLine === undefined ? '' : ':' + part.startLine + '–' + part.endLine;
      const reason = manifest?.files[index]?.reason;
      pieces.push(disclosure(part.path + lines, part.content, reason));
    });
    // What a repository map selection adds beside the excerpts. All of it is sent with the request.
    if (preview.map?.length) pieces.push(listBlock('Map sent with the excerpts', preview.map));
    const facts = preview.facts || preview.skills?.map((skill) => skill.text + (skill.trial ? ' (on trial)' : ''));
    if (facts?.length) pieces.push(listBlock('Facts from the repository map', facts));
    for (const part of preview.deferred || [])
      pieces.push(disclosure('On request · ' + part.path + ':' + part.startLine + '–' + part.endLine, part.content, 'Sent only if the model looks it up'));
    const untracked = manifest?.atlas?.untrackedFiles;
    if (untracked) {
      const note = document.createElement('p');
      note.className = 'muted';
      note.textContent = untracked + ' files with evidence for this task are no longer tracked by Git and were left out. Import again to refresh the map.';
      pieces.push(note);
    }
    const stale = manifest?.atlas?.staleFiles;
    if (stale) {
      const note = document.createElement('p');
      note.className = 'muted';
      note.textContent = stale + ' selected files changed since the repository was imported. These excerpts are their current text. Import again to refresh the map.';
      pieces.push(note);
    }
    el.replaceChildren(...pieces);
  }

  window.okbCodingPreview = { disclosure, listBlock, routeLabel, planContents, previewContents };
})();
