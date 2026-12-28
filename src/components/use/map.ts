import type { LatLngBoundsExpression } from 'leaflet';

interface Data {
  points: { at: [number, number]; title: string; url?: string; text?: string }[];
  center?: [number, number];
  zoom?: number;
  words: Record<'show' | 'note' | 'map', string>;
}
/** Puts a button in the place of the map. Pictures of the map come from another server, so nothing is asked for before a click. */
export function start(box: HTMLElement): void {
  const { points, center, zoom, words } = JSON.parse(box.dataset.map!) as Data;
  const list = box.querySelector('ul');
  const cover = document.createElement('div');
  const button = Object.assign(document.createElement('button'), { type: 'button', textContent: words.show });
  cover.className = 'map-cover';
  cover.append(button, Object.assign(document.createElement('small'), { textContent: words.note }));
  box.prepend(cover);
  const open = async (): Promise<void> => {
    button.disabled = true;
    const [{ default: leaflet }] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
    const frame = document.createElement('div');
    frame.className = 'map-frame';
    frame.setAttribute('role', 'region');
    frame.setAttribute('aria-label', words.map);
    cover.replaceWith(frame);
    const view = leaflet.map(frame, { scrollWheelZoom: false });
    leaflet
      .tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      })
      .addTo(view);
    const color = getComputedStyle(box).getPropertyValue('--accent').trim() || '#2145d6';
    for (const point of points) {
      const content = document.createElement(point.url ? 'a' : 'strong');
      content.textContent = point.title;
      if (point.url) (content as HTMLAnchorElement).href = point.url;
      const card = document.createElement('div');
      card.append(content, ...(point.text ? [document.createElement('br'), point.text] : []));
      // Drawn as shapes and reachable with the Tab key, unlike pictures of pins from the package.
      const pin = leaflet.marker(point.at, {
        title: point.title,
        alt: point.title,
        keyboard: true,
        icon: leaflet.divIcon({
          className: 'map-pin',
          html: `<span style="background:${CSS.supports('color', color) ? color : '#2145d6'}"></span>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
      });
      pin.bindPopup(card).addTo(view);
    }
    if (points.length > 1 && !zoom)
      view.fitBounds(points.map((point) => point.at) as LatLngBoundsExpression, { padding: [36, 36], maxZoom: 15 });
    else view.setView(center ?? points[0]?.at ?? [52, 19], zoom ?? 14);
    if (list && points.length > 1) list.hidden = true;
    try {
      sessionStorage.setItem('pressa:map', '1');
    } catch {
      /* storage is disabled */
    }
  };
  button.addEventListener('click', () => void open());
  // Who agreed once does not have to for every map and every change of filters.
  let agreed = false;
  try {
    agreed = sessionStorage.getItem('pressa:map') === '1';
  } catch {
    /* storage is disabled */
  }
  if (agreed) void open();
}
