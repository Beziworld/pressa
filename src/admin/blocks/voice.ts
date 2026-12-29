import { fill } from '../trusted.ts';
import type { Editor } from '@tiptap/core';
import { icon } from '@/icons';
import { t } from '../t';

/** The part of the speech API used here; browsers name it in two ways and types do not know it yet. */
interface Listener {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
const TAGS: Record<string, string> = {
  pl: 'pl-PL',
  en: 'en-US',
  de: 'de-DE',
  uk: 'uk-UA',
  cs: 'cs-CZ',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
};
const tagOf = (code: string): string => TAGS[code] ?? code;
/** Longer names go first, because a shorter one may be a part of them. */
const signs = (...[paragraph, comma, stop, question, exclamation, colon]: string[]): [RegExp, string][] =>
  (
    [
      [paragraph, '\n'],
      [question, '?'],
      [exclamation, '!'],
      [colon, ':'],
      [comma, ','],
      [stop, '.'],
    ] as const
  ).map(([name, sign]) => [new RegExp(`\\s*(?<!\\p{L})${name}(?!\\p{L})${sign === '\n' ? '\\s*' : ''}`, 'giu'), sign]);
/** Spoken names of signs, said at the end of a phrase or alone. */
const SIGNS: Record<string, [RegExp, string][]> = {
  pl: [
    [/\s*\bnowy akapit\b\s*/gi, '\n'],
    [/\s*\bprzecinek\b/gi, ','],
    [/\s*\bkropka\b/gi, '.'],
    [/\s*\bznak zapytania\b/gi, '?'],
    [/\s*\bwykrzyknik\b/gi, '!'],
    [/\s*\bdwukropek\b/gi, ':'],
  ],
  en: [
    [/\s*\bnew paragraph\b\s*/gi, '\n'],
    [/\s*\bcomma\b/gi, ','],
    [/\s*\b(?:full stop|period)\b/gi, '.'],
    [/\s*\bquestion mark\b/gi, '?'],
    [/\s*\bexclamation mark\b/gi, '!'],
    [/\s*\bcolon\b/gi, ':'],
  ],
  de: [
    [/\s*\bneuer absatz\b\s*/gi, '\n'],
    [/\s*\bkomma\b/gi, ','],
    [/\s*\bpunkt\b/gi, '.'],
    [/\s*\bfragezeichen\b/gi, '?'],
    [/\s*\bausrufezeichen\b/gi, '!'],
    [/\s*\bdoppelpunkt\b/gi, ':'],
  ],
  // \b knows only Latin letters without accents, so the ends of other words are found by what is not a letter.
  uk: signs('новий абзац', 'кома', 'крапка', 'знак питання', 'знак оклику', 'двокрапка'),
  cs: signs('nový odstavec', 'čárka', 'tečka', 'otazník', 'vykřičník', 'dvojtečka'),
  fr: signs('nouveau paragraphe', 'virgule', 'point', "point d['’]interrogation", "point d['’]exclamation", 'deux[ -]points'),
  es: signs('nuevo párrafo', 'coma', 'punto', 'signo de interrogación', 'signo de exclamación', 'dos puntos'),
  it: signs('nuovo paragrafo', 'virgola', 'punto', 'punto interrogativo', 'punto esclamativo', 'due punti'),
};
export function spokenText(said: string, code: string, before: string): string {
  let text = said.trim();
  for (const [name, sign] of SIGNS[code] ?? []) text = text.replace(name, sign);
  text = text.replace(/([.?!]\s+|\n)(\p{Ll})/gu, (_, end: string, letter: string) => end + letter.toUpperCase());
  if (!before.trim() || /[.?!]\s*$/.test(before)) text = text.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  return (before && !/\s$/.test(before) && !/^[,.?!:\n]/.test(text) ? ' ' : '') + text;
}

/** Writing by voice and listening to the text, both done by the browser. */
export function startVoice(editor: Editor, { language, toast }: { language: () => string; toast: (text: string, ok?: boolean) => void }) {
  const Speech = ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as (new () => Listener) | undefined;
  const bar = Object.assign(document.createElement('div'), { className: 'ed-voice', hidden: true });
  bar.setAttribute('role', 'status');
  const words = document.createElement('span');
  const stop = Object.assign(document.createElement('button'), { type: 'button', textContent: t('Zatrzymaj') });
  bar.append(words, stop);
  document.body.append(bar);
  let listener: Listener | null = null;
  let reading = false;
  const show = (text: string, name = ''): void => {
    bar.hidden = !text;
    fill(words, name ? icon(name, 16) : '');
    words.append(text);
  };
  const end = (): void => {
    const now = listener;
    listener = null;
    now?.stop();
    if (reading) {
      reading = false;
      speechSynthesis.cancel();
    }
    show('');
  };
  stop.onclick = () => {
    end();
    editor.commands.focus();
  };
  addEventListener('pagehide', end);

  function put(said: string): void {
    const { $from } = editor.state.selection;
    const text = spokenText(
      said,
      language(),
      $from.parent.isTextblock ? $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc') : '',
    );
    text.split('\n').forEach((part, index) => {
      if (index) editor.commands.splitBlock();
      if (part) editor.view.dispatch(editor.state.tr.insertText(part));
    });
  }
  function dictate(): void {
    if (listener) return end();
    if (!Speech) return toast(t('Ta przeglądarka nie zamienia mowy na tekst. Potrafią to Chrome, Edge i Safari.'));
    let known = false;
    try {
      known = localStorage.getItem('pressa:voice') === '1';
    } catch {
      /* asked each time */
    }
    // Whoever speaks should know where the recording goes before it goes there.
    if (
      !known &&
      !confirm(
        t('Mowę zamienia na tekst przeglądarka. Chrome i Edge wysyłają nagranie do swojego producenta, a my go nie dostajemy. Zacząć?'),
      )
    )
      return;
    try {
      localStorage.setItem('pressa:voice', '1');
    } catch {
      /* asked each time */
    }
    end();
    const now = new Speech();
    listener = now;
    Object.assign(now, { lang: tagOf(language()), continuous: true, interimResults: true });
    now.onresult = (event) => {
      let passing = '';
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        if (result.isFinal) put(result[0].transcript);
        else passing += result[0].transcript;
      }
      show(passing || t('Słucham. Powiedz „przecinek”, „kropka” albo „nowy akapit”.'), 'mic');
    };
    now.onerror = ({ error }) => {
      if (error === 'no-speech') return;
      toast(
        error === 'not-allowed' ? t('Przeglądarka nie ma zgody na mikrofon.') : t('Dyktowanie przerwane. Sprawdź mikrofon i połączenie.'),
      );
      if (listener === now) end();
    };
    // The browser ends after a while of silence, and the person has not asked for that.
    now.onend = () => {
      if (listener === now)
        try {
          now.start();
        } catch {
          end();
        }
    };
    now.start();
    show(t('Słucham. Powiedz „przecinek”, „kropka” albo „nowy akapit”.'), 'mic');
    editor.commands.focus();
  }
  function read(): void {
    if (reading) return end();
    if (!('speechSynthesis' in window)) return toast(t('Ta przeglądarka nie czyta na głos.'));
    end();
    const { from, to, empty } = editor.state.selection;
    const parts: { from: number; text: string }[] = [];
    if (!empty && from !== to) parts.push({ from, text: editor.state.doc.textBetween(from, to, '\n') });
    else
      editor.state.doc.descendants((node, position) => {
        if (!node.isTextblock) return true;
        if (position + node.nodeSize > from && node.textContent.trim()) parts.push({ from: position + 1, text: node.textContent });
        return false;
      });
    if (!parts.length) return toast(t('Nie ma tu tekstu do przeczytania.'));
    reading = true;
    const lang = tagOf(language());
    const voice = speechSynthesis.getVoices().find((one) => one.lang.replace('_', '-') === lang) ?? null;
    const next = (index: number): void => {
      if (!reading) return;
      const part = parts[index];
      if (!part) return end();
      const speech = Object.assign(new SpeechSynthesisUtterance(part.text), { lang, voice });
      speech.onend = () => next(index + 1);
      speech.onerror = () => {
        if (reading) end();
      };
      show(t('Czytam: {text}', { text: part.text.length > 70 ? `${part.text.slice(0, 70)}…` : part.text }), 'play');
      const place = editor.view.domAtPos(Math.min(part.from, editor.state.doc.content.size)).node;
      (place instanceof Element ? place : place.parentElement)?.scrollIntoView({ block: 'nearest' });
      speechSynthesis.speak(speech);
    };
    next(0);
  }
  return { dictate, read };
}
