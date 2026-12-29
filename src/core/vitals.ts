import { siteScript } from './site-scripts.ts';
import { all, insert, now, run } from './db.ts';
import { option } from './options.ts';
import { sign, signedEquals } from './render.ts';

/**
 * Speed as visitors feel it. The browser reports three numbers of a page view, without a cookie,
 * an identifier or an address, and the server adds how long it worked on the page.
 */
export type Metric = 'lcp' | 'inp' | 'cls' | 'server';
/** Upper bounds of a good and of an acceptable value; times in milliseconds, shifts in thousandths. */
export const BOUNDS: Record<Metric, [good: number, poor: number]> = {
  lcp: [2500, 4000],
  inp: [200, 500],
  cls: [100, 250],
  server: [800, 1800],
};
const LARGEST = 120_000;
const PER_MINUTE = 240;
const DAYS = 28;

const store = globalThis as unknown as {
  __pressaVitals?: { rows: [string, Metric, number][]; timer?: NodeJS.Timeout; minute: number; seen: number };
};
const state = () => (store.__pressaVitals ??= { rows: [], minute: 0, seen: 0 });

/** Collects measurements in memory and writes them together, so a visit does not wait for the database. */
export function measure(path: string, metric: Metric, value: number): void {
  if (!option('vitals') || !Number.isFinite(value) || value < 0 || value > LARGEST) return;
  const current = state();
  const minute = Math.floor(Date.now() / 6e4);
  if (current.minute !== minute) {
    current.minute = minute;
    current.seen = 0;
  }
  // A busy site needs a sample, not every visit.
  if (++current.seen > PER_MINUTE) return;
  current.rows.push([path.slice(0, 190), metric, Math.round(value)]);
  current.timer ??= setTimeout(() => void flushVitals(), 15_000).unref();
}
export async function flushVitals(): Promise<void> {
  const current = state();
  clearTimeout(current.timer);
  current.timer = undefined;
  const rows = current.rows.splice(0);
  try {
    for (const [path, metric, value] of rows) await insert('vitals', { path, metric, value, created_at: now() });
  } catch (error) {
    console.error('[vitals]', error);
  }
}
export const pruneVitals = async (): Promise<number> =>
  (await run('DELETE FROM {vitals} WHERE created_at < ?', new Date(Date.now() - DAYS * 864e5).toISOString())).changes;

/**
 * Script of a page. Layout shifts are summed in windows of up to five seconds and the worst window
 * counts; of the reactions to clicks the slowest one does, without one outlier for every fifty.
 * The address is signed, so nobody can fill the report with pages that do not exist.
 */
export function vitalsScript(path: string): string {
  if (!option('vitals')) return '';
  const data = JSON.stringify({ path, check: sign(`vitals:${path}`) }).replace(/</g, '\\u003c');
  return siteScript(
    `(()=>{const d=${data};if(!('PerformanceObserver'in self)||!navigator.sendBeacon)return;let l=0,c=0,s=0,w=0,b=0,e0=0;const q=new Map();const o=(type,run,more)=>{try{new PerformanceObserver((e)=>e.getEntries().forEach(run)).observe({type,buffered:true,...more})}catch{}};o('largest-contentful-paint',(e)=>{l=e.startTime});o('layout-shift',(e)=>{if(e.hadRecentInput)return;if(w&&e.startTime-e0<1000&&e.startTime-b<5000)w+=e.value;else{w=e.value;b=e.startTime}e0=e.startTime;c=Math.max(c,w)});o('event',(e)=>{if(e.interactionId)q.set(e.interactionId,Math.max(q.get(e.interactionId)||0,e.duration))},{durationThreshold:40});const f=()=>{if(s||document.visibilityState!=='hidden'||!l)return;s=1;const n=[...q.values()].sort((x,y)=>y-x),i=n[Math.min(n.length-1,Math.floor((performance.interactionCount||n.length)/50))]||0;navigator.sendBeacon((document.documentElement.dataset.base||'')+'/pressa/vitals',JSON.stringify({...d,lcp:l,cls:c*1000,inp:i}))};addEventListener('visibilitychange',f);addEventListener('pagehide',f)})()`,
  );
}
/** Takes a report of a browser; false when it is not one of ours. */
export function report(data: any): boolean {
  if (!data || typeof data.path !== 'string' || typeof data.check !== 'string' || !signedEquals(`vitals:${data.path}`, data.check))
    return false;
  measure(data.path, 'lcp', Number(data.lcp));
  measure(data.path, 'cls', Number(data.cls));
  // Zero means that nobody clicked anything.
  if (Number(data.inp) > 0) measure(data.path, 'inp', Number(data.inp));
  return true;
}

export type Grade = 'ok' | 'pending' | 'bad';
export interface PageSpeed {
  path: string;
  views: number;
  values: Partial<Record<Metric, number>>;
  grade: Grade;
}
const grade = (metric: Metric, value: number): Grade =>
  value <= BOUNDS[metric][0] ? 'ok' : value <= BOUNDS[metric][1] ? 'pending' : 'bad';
export const gradeOf = grade;
/** Value that three of four views do not exceed, as in the reports of search engines. */
const quarter = (values: number[]): number => values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.75) - 1];
/** Speed of pages in the last four weeks, the slowest first. */
export async function speedReport(): Promise<PageSpeed[]> {
  const rows = await all<{ path: string; metric: Metric; value: number }>(
    'SELECT path, metric, value FROM {vitals} ORDER BY id DESC LIMIT 40000',
  );
  const found = new Map<string, Partial<Record<Metric, number[]>>>();
  for (const { path, metric, value } of rows) {
    const page = found.get(path) ?? {};
    (page[metric] ??= []).push(value);
    found.set(path, page);
  }
  return [...found]
    .map(([path, lists]) => {
      const values = Object.fromEntries(Object.entries(lists).map(([metric, list]) => [metric, quarter(list)])) as PageSpeed['values'];
      const grades = (Object.entries(values) as [Metric, number][]).map(([metric, value]) => grade(metric, value));
      return {
        path,
        views: Math.max(lists.lcp?.length ?? 0, lists.server?.length ?? 0),
        values,
        grade: (grades.includes('bad') ? 'bad' : grades.includes('pending') ? 'pending' : 'ok') as Grade,
      };
    })
    .sort((a, b) => (b.values.lcp ?? b.values.server ?? 0) - (a.values.lcp ?? a.values.server ?? 0));
}
