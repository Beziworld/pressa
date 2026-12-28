/** All places of a page ask together, so there is one request however many of them there are. */
let waiting: HTMLElement[] = [];
async function ask(): Promise<void> {
  const places = waiting;
  waiting = [];
  const base = document.documentElement.dataset.base ?? '';
  const query = new URLSearchParams({ path: location.pathname });
  for (const place of places) query.append('part', `${place.dataset.part}:${place.dataset.argument ?? ''}`);
  const answer = await fetch(`${base}/pressa/live?${query}`, { headers: { Accept: 'application/json' } }).catch(() => null);
  if (!answer?.ok) return;
  const { parts } = (await answer.json()) as { parts: (string | null)[] };
  places.forEach((place, index) => {
    if (typeof parts[index] === 'string') place.innerHTML = parts[index];
  });
}
export function start(element: HTMLElement): void {
  if (!waiting.length) queueMicrotask(() => void ask());
  waiting.push(element);
}
