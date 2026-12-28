/**
 * Changes the appearance on the page that is being looked at. The settings stand in a drawer, and
 * the page around it takes over each change without being loaded again.
 */
const base = document.querySelector<HTMLAnchorElement>('[data-look-here]')!;
let drawer: HTMLElement | undefined;
let frame: HTMLIFrameElement;
let turn = 0;
const page = document.documentElement;

function open(): void {
  drawer = document.createElement('aside');
  drawer.className = 'pressa-look';
  drawer.setAttribute('aria-label', base.textContent!);
  const close = Object.assign(document.createElement('button'), {
    type: 'button',
    textContent: '×',
    ariaLabel: base.dataset.close ?? 'Esc',
  });
  close.addEventListener('click', shut);
  const address = new URL(base.href);
  address.searchParams.set('embed', '1');
  frame = Object.assign(document.createElement('iframe'), { src: address.href, title: base.textContent! });
  drawer.append(close, frame);
  document.body.append(drawer);
  page.classList.add('pressa-looking');
  close.focus();
}
function shut(): void {
  location.reload();
}
/** Puts the page made with the new settings in place of the shown one; the drawer and the place on the page stay. */
async function redraw(theme: string): Promise<void> {
  const mine = ++turn;
  const address = new URL(location.href);
  address.searchParams.set('customize', theme);
  const text = await (await fetch(address)).text();
  if (mine !== turn) return;
  const next = new DOMParser().parseFromString(text, 'text/html');
  for (const { name, value } of [...next.documentElement.attributes]) if (name !== 'class') page.setAttribute(name, value);
  const look = next.querySelector('#look');
  if (look) document.querySelector('#look')?.replaceWith(look);
  const known = new Set([...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map((link) => link.getAttribute('href')));
  next.querySelectorAll<HTMLLinkElement>('head link[rel=stylesheet]').forEach((link) => {
    if (!known.has(link.getAttribute('href'))) document.head.prepend(link);
  });
  for (const part of ['body > header', 'body > main', 'body > footer']) {
    const [now, fresh] = [document.querySelector(part), next.querySelector(part)];
    if (now && fresh) now.replaceWith(fresh);
  }
}
base.addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || innerWidth < 760) return;
  event.preventDefault();
  if (!drawer) open();
});
addEventListener('message', (event) => {
  if (event.origin === location.origin && event.source === frame?.contentWindow && event.data?.pressa === 'look')
    void redraw(String(event.data.theme));
});
addEventListener('keydown', (event) => {
  if (drawer && event.key === 'Escape') shut();
});
document.addEventListener(
  'click',
  (event) => {
    const part = drawer && (event.target as Element).closest<HTMLElement>('[data-look]');
    if (!part) return;
    event.preventDefault();
    frame.contentWindow?.postMessage({ pressa: 'pick', field: part.dataset.look }, location.origin);
  },
  true,
);
document.head.append(
  Object.assign(document.createElement('style'), {
    textContent:
      '.pressa-look{position:fixed;inset:0 0 0 auto;z-index:9999;display:grid;grid-template-rows:auto 1fr;width:380px;background:#fff;box-shadow:0 0 0 1px rgb(0 0 0/.15),0 0 40px rgb(0 0 0/.2)}.pressa-look iframe{width:100%;height:100%;border:0}.pressa-look>button{justify-self:end;min-height:40px;width:44px;padding:0;border:0;background:none;color:#14171f;font:400 26px/1 system-ui;cursor:pointer}.pressa-looking body{margin-right:380px}.pressa-looking .pressa-bar{display:none}.pressa-looking [data-look]{cursor:pointer}.pressa-looking [data-look]:hover{outline:2px dashed var(--accent);outline-offset:4px}',
  }),
);
export {};
