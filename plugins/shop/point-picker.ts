import type { CircleMarker, Map as LeafletMap } from 'leaflet';

interface Point {
  code: string;
  name: string;
  address: string;
  about: string;
  lat: number;
  lon: number;
  distance?: number;
}
const base = document.documentElement.dataset.base ?? '';
/** Turns the field for the code of a point into a search with a list and, when asked for, a map. The field itself stays and works alone as well. */
export function pick(box: HTMLElement, postcode: () => string): void {
  const input = box.querySelector<HTMLInputElement>('input')!;
  const words = JSON.parse(box.dataset.shopPoint!) as Record<
    'carrier' | 'search' | 'find' | 'map' | 'none' | 'failed' | 'chosen' | 'note',
    string
  >;
  const make = <K extends keyof HTMLElementTagNameMap>(name: K, look = '', text = ''): HTMLElementTagNameMap[K] => {
    const node = document.createElement(name);
    node.className = look;
    node.textContent = text;
    return node;
  };
  const [row, query, find, show] = [
    make('div', 'shop-find'),
    make('input'),
    make('button', 'ghost', words.find),
    make('button', 'ghost', words.map),
  ];
  const [list, map, said] = [make('ul', 'shop-points'), make('div', 'shop-map'), make('p', 'shop-note')];
  query.setAttribute('aria-label', words.search);
  query.placeholder = words.search;
  find.type = show.type = 'button';
  map.hidden = list.hidden = show.hidden = true;
  said.setAttribute('role', 'status');
  said.textContent = box.dataset.chosen ?? '';
  row.append(query, find, show);
  box.append(row, said, list, map);
  let points: Point[] = [];
  let drawn: { map: LeafletMap; draw: () => void } | undefined;
  const choose = (point: Point): void => {
    input.value = point.code;
    said.textContent = `${words.chosen} ${point.name}, ${point.address}`;
    list.querySelectorAll('button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.value === point.code));
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const search = async (): Promise<void> => {
    const text = query.value.trim();
    if (!text) return;
    find.disabled = true;
    try {
      const answer = await fetch(`${base}/pressa/shop/points?by=${words.carrier}&q=${encodeURIComponent(text)}`);
      if (!answer.ok) throw new Error(String(answer.status));
      points = (await answer.json()) as Point[];
      list.replaceChildren(
        ...points.map((point) => {
          const [item, button] = [make('li'), make('button')];
          button.type = 'button';
          button.value = point.code;
          button.setAttribute('aria-pressed', String(point.code === input.value));
          button.append(
            make('strong', '', point.name),
            make(
              'span',
              '',
              `${point.address}${point.distance === undefined ? '' : `, ${point.distance < 1000 ? `${point.distance} m` : `${(point.distance / 1000).toFixed(1)} km`}`}`,
            ),
            make('small', '', point.about),
          );
          button.addEventListener('click', () => choose(point));
          item.append(button);
          return item;
        }),
      );
      list.hidden = !points.length;
      show.hidden = !points.length;
      said.textContent = points.length ? '' : words.none;
      drawn?.draw();
    } catch {
      said.textContent = words.failed;
    }
    find.disabled = false;
  };
  find.addEventListener('click', () => void search());
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void search();
    }
  });
  // The pictures of the map come from another server, so they are only asked for when somebody wants them.
  show.addEventListener('click', async () => {
    map.hidden = !map.hidden;
    if (map.hidden || drawn) {
      drawn?.map.invalidateSize();
      return;
    }
    const [{ default: leaflet }] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
    const view = leaflet.map(map, { scrollWheelZoom: false });
    leaflet
      .tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      })
      .addTo(view);
    const marks = leaflet.featureGroup().addTo(view);
    const draw = (): void => {
      marks.clearLayers();
      for (const point of points) {
        const text = make('div');
        text.append(make('strong', '', point.name), make('br'), point.address);
        const mark = leaflet
          .circleMarker([point.lat, point.lon], { radius: 9, weight: 2, color: '#fff', fillColor: '#1f43d8', fillOpacity: 1 })
          .bindTooltip(text)
          .on('click', () => {
            choose(point);
            marks.eachLayer((one) => (one as CircleMarker).setStyle({ fillColor: one === mark ? '#0b6644' : '#1f43d8' }));
          });
        marks.addLayer(mark);
      }
      if (points.length) view.fitBounds(marks.getBounds().pad(0.1), { maxZoom: 16 });
    };
    drawn = { map: view, draw };
    draw();
  });
  box.addEventListener('shop:open', () => {
    if (!input.value && !query.value && postcode()) query.value = postcode();
    if (query.value && !points.length && !input.value) void search();
  });
}
