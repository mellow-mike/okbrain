/* The interface's icons: one helper and one set of 24 px outline paths, so
   every screen draws the same marks and no text glyph pulls in a fallback
   font. An icon is decoration: the control beside or around it carries the
   name. The app, the Work view and the team page load this file first. */
(function () {
  'use strict';

  var paths = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
    arrow: '<path d="m10 6 6 6-6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    more: '<circle cx="5" cy="12" r="1.25"/><circle cx="12" cy="12" r="1.25"/><circle cx="19" cy="12" r="1.25"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    pane: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
    command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
    home: '<path d="m4 11 8-7 8 7v9h-5v-6H9v6H4z"/>',
    ask: '<path d="M5 5h14v10H9l-4 4z"/>',
    library: '<path d="M5 4h4v16H5zM11 4h4v16h-4zM17 5l3 .8-3.8 14.2-3-.8"/>',
    add: '<path d="M4 13h4l2 3h4l2-3h4M6 4h12l2 9v6H4v-6z"/>',
    note: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
    graph: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="9" cy="18" r="2"/><path d="m8 7 8 1M7 8l1.6 8M16.5 9.5 10.5 16.5"/>',
    folder: '<path d="M3 7h7l2 2h9v10H3z"/>',
    repo: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 17h14M9 8h6"/>',
    branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10m12-8a7 7 0 0 1-7 7H6"/>',
    task: '<circle cx="12" cy="7" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2"/>',
    pi: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16"/>',
    work: '<path d="m4 7 5 5-5 5m8 0h8"/>',
    knowledge: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    activity: '<path d="M3 13h4l3-7 4 12 3-5h4"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-4 4 3 3"/>',
    github: '<path d="M9 19c-4 1.3-4-2-6-2.5m12 5v-3.5a3 3 0 0 0-.9-2.4c3-.3 6-1.5 6-6.6a5 5 0 0 0-1.4-3.6 4.7 4.7 0 0 0-.1-3.5s-1.1-.3-3.6 1.4a12.5 12.5 0 0 0-6.6 0C5.9 2.6 4.8 2.9 4.8 2.9a4.7 4.7 0 0 0-.1 3.5A5 5 0 0 0 3.3 10c0 5.1 3 6.3 6 6.6a3 3 0 0 0-.9 2.4V22"/>',
    warning: '<path d="M12 4 2 20h20zM12 10v4m0 3h.01"/>',
  };

  /**
   * The SVG markup for one icon. `label` gives a standalone icon an accessible
   * name; without one the icon is hidden from assistive technology.
   */
  function icon(name, label, className) {
    var body = Object.hasOwn(paths, name) ? paths[name] : paths.more;
    var naming = label ? ' role="img" aria-label="' + String(label).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    }) + '"' : ' aria-hidden="true"';
    return '<svg class="icon' + (className ? ' ' + className : '') + '" viewBox="0 0 24 24" focusable="false"' + naming + '>' + body + '</svg>';
  }

  /** Put an icon at the start of every element marked `data-icon` under `root`, once. */
  function decorate(root) {
    (root || document).querySelectorAll('[data-icon]:not([data-icon-done])').forEach(function (el) {
      el.insertAdjacentHTML('afterbegin', icon(el.getAttribute('data-icon')));
      el.setAttribute('data-icon-done', '');
    });
  }

  window.okbIcon = icon;
  window.okbIcon.names = Object.keys(paths);
  window.okbIcon.decorate = decorate;
}());
