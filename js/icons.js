const base = 'class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';

function svg(body, extra = '') {
  return `<svg ${base} ${extra}>${body}</svg>`;
}

export const icons = {
  dumbbell: svg('<path d="M7 7v10M4 9v6M17 7v10M20 9v6M7 12h10"/>'),
  week: svg(
    '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 10v10.5M16 10v10.5"/>'
  ),
  calendar: svg(
    '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3.5v3M16 3.5v3M3.5 10h17"/>'
  ),
  layers: svg(
    '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>'
  ),
  settings: svg(
    '<path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h5M13 12h7"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/><circle cx="11" cy="12" r="2"/>'
  ),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  trash: svg(
    '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12h9l1-12M10 11v5M14 11v5"/>'
  ),
  edit: svg(
    '<path d="M4 20h4l10.5-10.5a2.83 2.83 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>'
  ),
  play: svg('<path d="M8 5.4v13.2L18.2 12 8 5.4Z" fill="currentColor" stroke="none"/>'),
  pause: svg(
    '<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="2.4"/>'
  ),
  x: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
  chevronLeft: svg('<path d="m14.5 6-6 6 6 6"/>'),
  chevronRight: svg('<path d="m9.5 6 6 6-6 6"/>'),
  chevronDown: svg('<path d="m6 9.5 6 6 6-6"/>'),
  bookmark: svg(
    '<path d="M6 4.5h12a1 1 0 0 1 1 1V20l-7-4-7 4V5.5a1 1 0 0 1 1-1Z"/>'
  ),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7"/>'),
  history: svg(
    '<path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4v4.7h4.7M12 8v4.5l3 1.8"/>'
  ),
  clock: svg(
    '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>'
  ),
  download: svg(
    '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'
  ),
  upload: svg(
    '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>'
  ),
  lock: svg(
    '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'
  ),
  spark: svg(
    '<path d="m12 3 1.8 5.4L19 10.2l-5.2 1.8L12 17.4l-1.8-5.4L5 10.2l5.2-1.8L12 3Z"/>'
  ),
  timer: svg(
    '<circle cx="12" cy="13.2" r="7.3"/><path d="M12 9.6v3.6l2.4 1.5M9 3.5h6M12 3.5v2.4"/>'
  ),
  share: svg(
    '<path d="M12 15V3.5M8 7.5l4-4 4 4M5 12v6.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V12"/>'
  ),
  refresh: svg(
    '<path d="M4 10a8 8 0 1 1 2 7"/><path d="M4 4v6h6"/>'
  ),
};
