type Span = [string, string];
interface Hours {
  days: Span[][];
  special: Record<string, Span[]>;
  zone: string;
  words: { open: string; closed: string };
}
/** Says whether the place is open now. The page may come from a cache, so the browser decides, by the clock of the place. */
export function start(box: HTMLElement): void {
  const { days, special, zone, words }: Hours = JSON.parse(box.dataset.hours!);
  const line = box.querySelector<HTMLElement>('.hours-now')!;
  const spansFor = (at: Date): Span[] => {
    const day = at.toLocaleDateString('sv-SE', { timeZone: zone });
    return special[day] ?? days[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7];
  };
  const show = (): void => {
    const now = new Date();
    const time = now.toLocaleTimeString('sv-SE', { timeZone: zone, hour: '2-digit', minute: '2-digit' });
    // A place open past midnight belongs to the day it has opened.
    const until =
      spansFor(now).find(([from, to]) => time >= from && (time < to || to <= from))?.[1] ??
      spansFor(new Date(now.getTime() - 864e5)).find(([from, to]) => to <= from && time < to)?.[1];
    line.textContent = until ? words.open.replace('{hour}', until.replace(/^0/, '')) : words.closed;
    line.classList.toggle('is-open', !!until);
    line.hidden = false;
  };
  show();
  setInterval(show, 60_000);
}
