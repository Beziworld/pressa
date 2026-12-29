import { directionOf, language } from './i18n.ts';
import { hashOf } from './site-scripts.ts';
import { escapeHtml } from './util.ts';

/** A small page of the site itself, apart from its theme: for one question or one answer. */
export function plainPage(
  title: string,
  body: string,
  { status = 200, wide = false, script = '' }: { status?: number; wide?: boolean; script?: string } = {},
): Response {
  return new Response(
    `<!doctype html><html lang="${language()}" dir="${directionOf(language())}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title><style>
:root{color-scheme:light dark;--bg:light-dark(#f7f8fb,#0f131d);--card:light-dark(#fff,#171c28);--text:light-dark(#141a2b,#eaedf5);--muted:light-dark(#566079,#a1abc1);--line:light-dark(#8a93a6,#6b7590);--soft:light-dark(#dfe2ea,#2b3345);--accent:light-dark(#2145d6,#93a9ff);--on:light-dark(#fff,#0f131d);--bad:light-dark(#b3261e,#ff9b92)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:400 16px/1.55 'Schibsted Grotesk Variable',system-ui,sans-serif}${wide ? '' : 'body{display:grid;place-items:center;padding:24px 16px}main{width:100%;max-width:560px;padding:28px;background:var(--card);border:1px solid var(--soft);border-radius:10px}'}
h1{margin:0 0 12px;font-size:26px;line-height:1.2}p{margin:0 0 12px}small,.muted{color:var(--muted)}label{display:block;margin:0 0 6px;font-weight:600}input,textarea{display:block;width:100%;margin:0 0 14px;padding:10px 12px;border:1px solid var(--line);border-radius:7px;background:var(--card);color:inherit;font:inherit}
button{min-height:44px;padding:10px 18px;border:1px solid var(--accent);border-radius:7px;background:var(--accent);color:var(--on);font:600 16px/1.3 inherit;font-family:inherit;cursor:pointer}:is(input,textarea,button,a,iframe):focus-visible{outline:3px solid var(--accent);outline-offset:2px}a{color:var(--accent)}
blockquote{margin:0 0 12px;padding:2px 0 2px 12px;border-left:3px solid var(--soft);overflow-wrap:anywhere}.note{margin:0 0 14px;padding:0 0 14px;border-bottom:1px solid var(--soft);overflow-wrap:anywhere}.note p{margin:4px 0 0;white-space:pre-line}.answer{margin:10px 0 0 16px}.bad{color:var(--bad)}
.desk{display:grid;grid-template-columns:minmax(0,1fr) 360px;height:100vh}.desk iframe{width:100%;height:100%;border:0;background:#fff}.desk aside{overflow:auto;padding:20px;background:var(--card);border-inline-start:1px solid var(--soft)}
@media(max-width:800px){.desk{grid-template-columns:1fr;height:auto}.desk iframe{height:70vh}.desk aside{border:0;border-top:1px solid var(--soft)}}
</style></head><body>${wide ? body : `<main><h1>${escapeHtml(title)}</h1>${body}</main>`}${script ? `<script>${script}</script>` : ''}</body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy': `default-src 'none'; img-src 'self'; font-src 'self'; frame-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'${script ? `; script-src ${hashOf(script)}` : ''}`,
        'X-Robots-Tag': 'noindex, nofollow',
      },
    },
  );
}
