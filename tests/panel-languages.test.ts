import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PANEL } from '@/core/i18n';
import { hoursText, readHours } from '../plugins/booking/time';
import { readPlans } from '../plugins/school/sheet';
import { columnsOf } from '../plugins/shop/sheets';
import './setup';

const texts = Object.fromEntries(
  PANEL.filter((code) => code !== 'pl').map((code) => [code, JSON.parse(readFileSync(`src/lang/${code}.json`, 'utf8'))]),
) as Record<string, Record<string, string>>;
const say = (code: string, text: string): string => (code === 'pl' ? text : (texts[code][text] ?? `? ${text}`));

it.each(PANEL)('sheets taken from the panel in %s can be loaded back', (code) => {
  const names = ['ID', 'Kod', 'EAN', 'Stan magazynu', 'Nowy stan magazynu', 'Grupa', 'Od ilu sztuk', 'Cena brutto'];
  expect(Object.keys(columnsOf(names.map((name) => (name === 'ID' ? name : say(code, name)))))).toHaveLength(names.length);
  const head = ['klasa', 'dzień', 'od', 'do', 'przedmiot', 'nauczyciel', 'sala'].map((name) => say(code, name));
  const days = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'].map((_, index) =>
    new Date(Date.UTC(2023, 0, 2 + index)).toLocaleDateString(code, { weekday: 'long', timeZone: 'UTC' }),
  );
  const { classes, wrong } = readPlans(
    [
      head,
      ['1a', say(code, 'poniedziałek'), '7:10', '7:55', 'X', 'Y', 'Z'],
      ...days.map((day) => ['1a', day, '8:00', '8:45', 'X', 'Y', 'Z']),
    ]
      .map((row) => row.join(';'))
      .join('\n'),
  );
  expect(wrong).toEqual([]);
  expect(classes[0].lessons.map(({ day, to, who, where }) => day + to + who + where)).toEqual([
    '107:55YZ',
    ...[1, 2, 3, 4, 5, 6].map((day) => `${day}08:45YZ`),
  ]);
});
it.each(PANEL)('the help for timetables names columns that are read in %s', (code) => {
  const help = say(
    code,
    'Jeden plik CSV może mieć plany wszystkich klas. Pierwszy wiersz to nazwy kolumn: klasa, dzień, od, do, przedmiot, nauczyciel, sala. Zanim coś zmienimy, zobaczysz podsumowanie.',
  );
  const names = /:\s*([^:.]+)\./.exec(help.slice(help.indexOf('.') + 1))![1].split(',');
  expect(names).toHaveLength(7);
  expect(readPlans(`${names.join(';')}\n1a;1;8:00;8:45;X;Y;Z`).classes[0]?.lessons[0]).toEqual({
    day: '1',
    from: '08:00',
    to: '08:45',
    what: 'X',
    who: 'Y',
    where: 'Z',
  });
});
it.each(PANEL)('opening hours written in %s are read back', (code) => {
  const hours = readHours('pn-pt 9:00-17:00\nso 10:00-14:00', 'pl');
  expect(readHours(hoursText(hours, code), code)).toEqual(hours);
});
it.each(PANEL.filter((code) => code !== 'pl'))('every text of the panel has its words in %s', (code) => {
  const all = Object.keys(texts.en);
  expect(all.filter((text) => !texts[code][text]?.trim())).toEqual([]);
  const marks = (text: string): string => [...text.matchAll(/\{\w+\}/g)].map(String).sort().join();
  // The marks of the footer have a name of their own in every language.
  const own = /\{(rok|nazwa|opis)\}/;
  expect(all.filter((text) => !own.test(text) && marks(text) !== marks(texts[code][text]))).toEqual([]);
});
