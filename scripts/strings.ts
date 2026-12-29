import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from '@astrojs/compiler-rs';
import ts from 'typescript';

type Area = 'site' | 'panel' | 'client';
/** Property names whose values are shown to people in declarations of fields, screens, plugins and themes. */
const SHOWN = new Set(['label', 'title', 'help', 'text', 'placeholder', 'singular', 'description', 'button', 'hint', 'notice', 'keywords']);
/** Properties that hold a map of values and their names. */
const MAPS = new Set(['options', 'pageTemplates', 'menus', 'areas', 'palette']);
const DECLARING =
  /^(themes|plugins)\/|^src\/core\/(seo\/settings|seo\/local|options|roles|error-page|fields|field-builder|widgets|blocks|types|themes|look|parts|part-blocks|more-blocks|site-lists|look-states|field-lines|listing|site-start)\.ts$|^src\/admin\/|^src\/pages\/(admin|uploads|sitemap)|^schedule\.ts$|^src\/(middleware\.ts$|steps\/)/;
const PUBLIC =
  /^themes\/|^src\/components\/|^src\/pages\/(\[\.\.\.path\]|500|feed|pressa)|^src\/(middleware\.ts$|steps\/)|^src\/core\/(antispam|blocks|comments|error-page|posts|query|render|widgets|parts|part-blocks|plain-site)\.ts$/;
const isText = (value: string): boolean =>
  /\p{L}{2}/u.test(value) && !/^[a-z0-9_./:#-]+$/.test(value) && !/^(https?:)?\/\/|[<>]/.test(value) && !/^[%\w\s]*%[%\w\s]*$/.test(value);
/** Names some helpers called `say` take in place of a text. */
const CODES = new Set(['error', 'many', 'sent', 'slow', 'wrong']);
/** A single plain word looks like an identifier, so it counts only where it is passed straight to be translated. */
const isWord = (value: string): boolean => /^[a-z]{2,}\.?$/.test(value) && !CODES.has(value);

/** TypeScript source of a file; Astro components are converted by their own compiler. */
async function sourceOf(file: string): Promise<string> {
  const code = readFileSync(file, 'utf8');
  if (!file.endsWith('.astro')) return code;
  const { ast } = (await parse(code)) as unknown as { ast: { frontmatter?: { program: Range }; body: Node[] } };
  const parts = ast.frontmatter ? [code.slice(ast.frontmatter.program.start, ast.frontmatter.program.end)] : [];
  collectExpressions(ast.body, code, parts);
  return parts.join('\n;');
}
interface Range {
  start: number;
  end: number;
}
type Node = Range & { type: string } & Record<string, unknown>;
/** Outermost expressions of the markup; nested markup stays inside them and is read as TSX. */
function collectExpressions(value: unknown, code: string, parts: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectExpressions(item, code, parts));
    return;
  }
  if (!value || typeof value !== 'object') return;
  const node = value as Node;
  if (node.type === 'JSXExpressionContainer') {
    const { expression } = node as unknown as { expression: Range };
    parts.push(`(${code.slice(expression.start, expression.end)})`);
    return;
  }
  Object.values(node).forEach((child) => collectExpressions(child, code, parts));
}

/** Whole sentences that an expression may give, also when a condition chooses between them. */
const sentences = (node: ts.Node): ts.StringLiteralLike[] =>
  ts.isStringLiteralLike(node)
    ? /^\p{Lu}.*\.$/u.test(node.text)
      ? [node]
      : []
    : ts.isConditionalExpression(node)
      ? [...sentences(node.whenTrue), ...sentences(node.whenFalse)]
      : ts.isParenthesizedExpression(node)
        ? sentences(node.expression)
        : [];

const found: Record<Area, Set<string>> = { site: new Set(), panel: new Set(), client: new Set() };
for (const path of globSync('{src,themes,plugins}/**/*.{ts,astro}').concat('schedule.ts').sort()) {
  const file = path.replaceAll('\\', '/');
  if (file.endsWith('.test.ts')) continue;
  const code = await sourceOf(file);
  const tree = ts.createSourceFile(
    `${file}.tsx`,
    code,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.astro') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const area: Area =
    file === 'src/admin/access-texts.ts' || (/^src\/admin\/.*\.ts$/.test(file) && /from '\.\.?\/t'/.test(code))
      ? 'client'
      : PUBLIC.test(file)
        ? 'site'
        : 'panel';
  const add = (node: ts.Node, target: Area, spoken = false): void => {
    if (ts.isStringLiteralLike(node)) {
      if (isText(node.text) || (spoken && isWord(node.text))) found[target].add(node.text);
    } else if (ts.isConditionalExpression(node)) {
      add(node.whenTrue, target, spoken);
      add(node.whenFalse, target, spoken);
    } else if (ts.isBinaryExpression(node)) {
      add(node.left, target, spoken);
      add(node.right, target, spoken);
    } else if (ts.isParenthesizedExpression(node)) add(node.expression, target, spoken);
    else if (ts.isObjectLiteralExpression(node))
      node.properties.forEach((property) => ts.isPropertyAssignment(property) && add(property.initializer, target));
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(tree).replace(/\s+/g, '');
      // `say`, `tell` and `hint` are local helpers that pass the text on to `t` in the language of a visitor or of the site.
      if (['t', 'say', 'tell', 'hint'].includes(name) && node.arguments[0]) add(node.arguments[0], area, true);
      // `tell` may also get somebody to write to first, and then the subject and the text.
      if (name === 'tell') for (const extra of node.arguments.slice(1)) if (ts.isStringLiteralLike(extra)) add(extra, area);
      if (name === 'refuse') node.arguments.forEach((argument) => add(argument, 'panel'));
      if (name === 'labels' && node.arguments[0]) add(node.arguments[0], 'panel');
      if (name.endsWith('.schedule') || name === 'schedule.call' || name === 'addJob' || name.endsWith('.addJob')) {
        if (node.arguments[1]) add(node.arguments[1], 'panel');
      }
    }
    if (ts.isNewExpression(node) && ['Error', 'JobStop', 'Refused'].includes(node.expression.getText(tree)) && node.arguments?.[0])
      add(node.arguments[0], area === 'client' ? 'client' : file.endsWith('comments.ts') ? 'site' : 'panel');
    if (ts.isNewExpression(node) && node.expression.getText(tree) === 'Refusal' && node.arguments?.[1]) add(node.arguments[1], 'panel');
    // Messages that actions of screens return, and those kept under a name.
    if (
      file.startsWith('plugins/') &&
      (ts.isReturnStatement(node) || ts.isVariableDeclaration(node)) &&
      sentences((ts.isReturnStatement(node) ? node.expression : node.initializer) ?? node).length
    )
      for (const sentence of sentences((ts.isReturnStatement(node) ? node.expression : node.initializer)!)) add(sentence, 'panel');
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      /^[A-Z_]+$/.test(node.name.text) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      node.initializer.text.endsWith('.')
    )
      add(node.initializer, 'panel');
    if (ts.isPropertyAssignment(node) && DECLARING.test(file)) {
      const name = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
      if (
        SHOWN.has(name) ||
        (name === 'name' &&
          /\/(plugin|theme)\.ts$/.test(file) &&
          ts.isStringLiteral(node.initializer) &&
          !/^[a-z_]+$/.test(node.initializer.text)) ||
        (MAPS.has(name) && ts.isObjectLiteralExpression(node.initializer))
      )
        add(node.initializer, area === 'client' ? 'client' : /(error-page|middleware)\.ts$|^src\/steps\//.test(file) ? 'site' : 'panel');
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
}

const sort = (list: Iterable<string>): string[] => [...list].sort((a, b) => a.localeCompare(b, 'pl'));
const panel = [...found.panel].filter((text) => !found.site.has(text));
mkdirSync('src/lang', { recursive: true });
writeFileSync(
  'src/lang/strings.json',
  `${JSON.stringify({ site: sort(found.site), panel: sort(panel), client: sort(found.client) }, null, 1)}\n`,
);
console.log(`Texts: site ${found.site.size}, panel ${panel.length}, scripts ${found.client.size}.`);
for (const file of globSync('src/lang/??.json')) {
  const texts = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
  const known = new Set([...found.site, ...found.panel, ...found.client]);
  const missing = [...known].filter((text) => !(text in texts));
  const stale = Object.keys(texts).filter((text) => !known.has(text));
  console.log(`${file.replaceAll('\\', '/')}: ${known.size - missing.length} of ${known.size} translated, ${stale.length} no longer used.`);
}
