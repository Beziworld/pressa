import { t } from './i18n.ts';
import type { Measured, Profile } from './profile.ts';
import { escapeHtml } from './util.ts';

const ms = (value: number): string => `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
interface Line extends Measured {
  times: number;
}
/** The same query or listener many times becomes one line, slowest first. */
export function grouped(list: Measured[]): Line[] {
  const lines = new Map<string, Line>();
  for (const item of list) {
    const key = `${item.name}\n${item.owner}`;
    const line = lines.get(key);
    if (line) {
      line.times++;
      line.ms += item.ms;
      line.rows = (line.rows ?? 0) + (item.rows ?? 0);
    } else lines.set(key, { ...item, times: 1 });
  }
  return [...lines.values()].sort((a, b) => b.ms - a.ms);
}
const STYLE =
  'pressa-dev{all:initial;position:fixed;inset:auto 0 0;z-index:2147483000;display:block;background:#14181d;color:#e8ebee;font:13px/1.45 ui-monospace,Consolas,monospace;color-scheme:dark;box-shadow:0 -1px 0 #39424c}pressa-dev *{box-sizing:border-box;font:inherit;color:inherit}pressa-dev>div{display:flex;overflow-x:auto;align-items:stretch}pressa-dev details{flex:none}pressa-dev summary{padding:9px 14px;cursor:pointer;list-style:none;white-space:nowrap;border-right:1px solid #2b333b}pressa-dev summary::-webkit-details-marker{display:none}pressa-dev summary:focus-visible{outline:2px solid #7cc4ff;outline-offset:-2px}pressa-dev details[open] summary{background:#29313a}pressa-dev .pd-list{position:absolute;left:0;right:0;bottom:100%;max-height:60vh;overflow:auto;background:#1b2026;border-top:1px solid #39424c}pressa-dev table{width:100%;border-collapse:collapse}pressa-dev th,pressa-dev td{padding:6px 14px;text-align:left;vertical-align:top;border-bottom:1px solid #2b333b;overflow-wrap:anywhere}pressa-dev th{position:sticky;top:0;background:#1b2026;font-weight:700}pressa-dev td:first-child,pressa-dev th:first-child{white-space:nowrap;overflow-wrap:normal;text-align:right;width:1%}pressa-dev td:nth-child(3){white-space:nowrap;overflow-wrap:normal}pressa-dev .pd-many{color:#ffc56b}pressa-dev small{color:#aab4be}@media print{pressa-dev{display:none!important}}';
function table(id: string, label: string, list: Measured[], name: string): string {
  const lines = grouped(list);
  const rows = lines
    .slice(0, 200)
    .map(
      (line) =>
        `<tr><td>${ms(line.ms)}</td><td>${line.times > 1 ? `<b${line.times > 5 && id === 'query' ? ' class="pd-many"' : ''}>${line.times}×</b> ` : ''}${escapeHtml(line.name)}${line.rows !== undefined ? ` <small>${escapeHtml(t('wierszy: {count}', { count: line.rows }))}</small>` : ''}</td><td><small>${escapeHtml(line.owner)}</small></td></tr>`,
    )
    .join('');
  return `<details name="pressa-dev"><summary>${escapeHtml(label)}: ${list.length}, ${ms(list.reduce((sum, item) => sum + item.ms, 0))}</summary><div class="pd-list" tabindex="0" role="region" aria-label="${escapeHtml(label)}"><table><thead><tr><th scope="col">${escapeHtml(t('Czas'))}</th><th scope="col">${escapeHtml(name)}</th><th scope="col">${escapeHtml(t('Kto'))}</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}
export function developerBar(profile: Profile): string {
  const total = performance.now() - profile.start;
  const of = (kind: Measured['kind']): Measured[] => profile.list.filter((item) => item.kind === kind);
  const facts = Object.entries({
    ...profile.facts,
    [t('Pamięć procesu')]: `${Math.round(process.memoryUsage().rss / 1048576)} MB`,
    Node: process.version,
  })
    .map(([name, value]) => `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(value)}</td></tr>`)
    .join('');
  return `<style>${STYLE}</style><pressa-dev role="region" aria-label="${escapeHtml(t('Pasek programisty'))}"><div><details name="pressa-dev"><summary><b>${ms(total)}</b></summary><div class="pd-list" tabindex="0" role="region" aria-label="${escapeHtml(t('Strona'))}"><table><tbody>${facts}</tbody></table></div></details>${table('query', t('Zapytania'), of('query'), 'SQL')}${table('hook', t('Akcje i filtry'), of('hook'), t('Nazwa'))}${table('part', t('Elementy strony'), of('part'), t('Element'))}</div></pressa-dev>`;
}
