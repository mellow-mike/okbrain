/* On-demand asset loader for okbrain route groups (docs/plans/2026-12-04-interface.md §9).
   Injects each group's scripts and stylesheets once, preserving order and letting
   failed loads retry cleanly. Classic script, zero dependencies. */
(function () {
  'use strict';

  var GROUPS = {
    'knowledge-views': {
      scripts: ['/gui/knowledge-views.js'],
      ready: function () { return Boolean(window.okbKnowledgeViews); },
    },
    markdown: {
      scripts: ['/gui/marked.js'],
      ready: function () { return Boolean(window.marked && window.marked.Marked); },
    },
    graph: {
      scripts: ['/gui/marked.js', '/gui/cytoscape.js', '/gui/graph-view.js'],
      ready: function () { return Boolean(window.cytoscape && window.okbGraphView); },
    },
    work: {
      styles: ['/gui/work.css'],
      scripts: ['/gui/work.js'],
      ready: function () { return Boolean(window.okbWork); },
    },
    'work-more': {
      styles: ['/gui/coding.css'],
      scripts: ['/gui/github.js', '/gui/coding-evaluation.js', '/gui/coding-standalone.js', '/gui/coding-preview.js', '/gui/work-more.js'],
      ready: function () { return Boolean(window.okbWorkMore); },
    },
    sources: {
      scripts: ['/gui/notion.js', '/gui/live-sources.js'],
      ready: function () { return Boolean(window.okbNotion && window.okbLiveSources); },
    },
    accounts: {
      scripts: ['/gui/accounts.js'],
      ready: function () { return typeof window.renderAccounts === 'function'; },
    },
    'settings-connections': {
      scripts: ['/gui/mcp-settings.js'],
      ready: function () { return Boolean(window.okbMcpSettings); },
    },
    'settings-advanced': {
      scripts: ['/gui/advanced-settings.js'],
      ready: function () { return Boolean(window.okbAdvancedSettings); },
    },
    'focused-map': {
      scripts: ['/gui/focused-map.js'],
      ready: function () { return typeof window.renderFocusedMap === 'function'; },
    },
    computation: {
      scripts: ['/gui/computation.js'],
      ready: function () { return Boolean(window.okbComputation); },
    },
    setup: {
      styles: ['/gui/setup.css'],
      scripts: ['/gui/setup.js'],
      ready: function () { return Boolean(window.okbSetup); },
    },
  };

  var scriptPromises = Object.create(null);
  var stylePromises = Object.create(null);
  var groupPromises = Object.create(null);

  function loadStyle(href) {
    if (stylePromises[href]) return stylePromises[href];
    var existing = document.querySelector('link[rel="stylesheet"][href="' + href + '"]');
    if (existing) {
      stylePromises[href] = Promise.resolve();
      return stylePromises[href];
    }
    var promise = new Promise(function (resolve, reject) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.addEventListener('load', function () { resolve(); }, { once: true });
      link.addEventListener('error', function () {
        link.remove();
        delete stylePromises[href];
        reject(new Error('Could not load stylesheet ' + href));
      }, { once: true });
      document.head.appendChild(link);
    });
    stylePromises[href] = promise;
    return promise;
  }

  function loadScript(src) {
    if (scriptPromises[src]) return scriptPromises[src];
    var existing = document.querySelector('script[src="' + src + '"]');
    if (existing && existing.dataset.okbLoaded !== 'pending') {
      scriptPromises[src] = Promise.resolve();
      return scriptPromises[src];
    }
    var promise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.dataset.okbLoaded = 'pending';
      script.addEventListener('load', function () {
        script.dataset.okbLoaded = 'done';
        resolve();
      }, { once: true });
      script.addEventListener('error', function () {
        script.remove();
        delete scriptPromises[src];
        reject(new Error('Could not load script ' + src));
      }, { once: true });
      document.body.appendChild(script);
    });
    scriptPromises[src] = promise;
    return promise;
  }

  function loadGroup(name) {
    var spec = GROUPS[name];
    if (!spec) return Promise.reject(new Error('Unknown asset group: ' + name));
    if (spec.ready && spec.ready() && (!spec.styles || spec.styles.every(function (href) { return Boolean(stylePromises[href]); }))) {
      return Promise.resolve();
    }
    if (groupPromises[name]) return groupPromises[name];

    var styleTask = Promise.all((spec.styles || []).map(loadStyle));
    var scriptTask = (spec.scripts || []).reduce(function (chain, src) {
      return chain.then(function () { return loadScript(src); });
    }, Promise.resolve());

    var promise = Promise.all([styleTask, scriptTask]).then(function () {
      return undefined;
    }, function (error) {
      delete groupPromises[name];
      throw error;
    });
    groupPromises[name] = promise;
    return promise;
  }

  function ensure(names) {
    var list = Array.isArray(names) ? names : [names];
    return Promise.all(list.map(loadGroup)).then(function () { return undefined; });
  }

  function isLoaded(name) {
    var spec = GROUPS[name];
    return Boolean(spec && spec.ready && spec.ready());
  }

  function renderError(container, onRetry) {
    if (!container) return;
    container.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'shell-load-error';
    box.setAttribute('role', 'alert');
    var msg = document.createElement('p');
    msg.textContent = "Couldn't load this view.";
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Try again';
    btn.addEventListener('click', function () {
      if (typeof onRetry === 'function') onRetry();
    });
    box.append(msg, btn);
    container.appendChild(box);
  }

  window.okbLoader = {
    groups: Object.keys(GROUPS),
    ensure: ensure,
    isLoaded: isLoaded,
    renderError: renderError,
  };
})();
