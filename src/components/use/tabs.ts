/** Turns a list of folded parts into tabs. Arrow keys move between them, as people who use a screen reader expect. */
export function start(box: HTMLElement): void {
  const parts = [...box.querySelectorAll<HTMLDetailsElement>(':scope > details')];
  if (parts.length < 2) return;
  const key = `tab-${Math.random().toString(36).slice(2, 8)}`;
  const bar = document.createElement('div');
  bar.className = 'tab-bar';
  bar.setAttribute('role', 'tablist');
  const panels = parts.map((part, index) => {
    const panel = part.querySelector<HTMLElement>('.block-details-body')!;
    panel.id ||= `${key}-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `${key}-b${index}`);
    panel.tabIndex = 0;
    return panel;
  });
  const buttons = parts.map((part, index) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', id: `${key}-b${index}` });
    button.append(...part.querySelector('summary')!.cloneNode(true).childNodes);
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panels[index].id);
    button.addEventListener('click', () => show(index));
    return button;
  });
  const show = (chosen: number, focus = false): void => {
    parts.forEach((part, index) => {
      part.open = index === chosen;
      part.hidden = index !== chosen;
      buttons[index].setAttribute('aria-selected', String(index === chosen));
      buttons[index].tabIndex = index === chosen ? 0 : -1;
    });
    if (focus) buttons[chosen].focus();
  };
  bar.append(...buttons);
  bar.addEventListener('keydown', (event) => {
    const now = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowRight: (now + 1) % parts.length, ArrowLeft: (now - 1 + parts.length) % parts.length, Home: 0, End: parts.length - 1 }[
      event.key
    ];
    if (to !== undefined) {
      event.preventDefault();
      show(to, true);
    }
  });
  box.prepend(bar);
  box.classList.add('is-ready');
  // A link to a place inside of a tab opens that tab.
  const wanted = (): number => {
    const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    return target ? parts.findIndex((part) => part.contains(target)) : -1;
  };
  show(Math.max(0, wanted()));
  addEventListener('hashchange', () => {
    const to = wanted();
    if (to >= 0) show(to);
  });
}
