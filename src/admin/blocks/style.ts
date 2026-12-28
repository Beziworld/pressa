/**
 * Hints about spelling and style in Polish, English and German. The rules are few and certain:
 * mistakes people really make, words that say nothing, and sentences too long to follow. A full
 * dictionary belongs to the browser, or to a LanguageTool server when the site has one.
 */
export type Kind =
  'spelling' | 'wordy' | 'long' | 'twice' | 'spaces' | 'space-before' | 'space-after' | 'comma' | 'quotes' | 'dash' | 'server';
export interface Hint {
  from: number;
  to: number;
  kind: Kind;
  /** What to put in its place; none when only the author can tell. */ fixes: string[];
  text?: string;
}

const WRONG: Record<string, Record<string, string>> = {
  pl: {
    wziąść: 'wziąć',
    'na prawdę': 'naprawdę',
    'z przed': 'sprzed',
    poprostu: 'po prostu',
    narazie: 'na razie',
    wogóle: 'w ogóle',
    wogule: 'w ogóle',
    napewno: 'na pewno',
    conajmniej: 'co najmniej',
    conajwyżej: 'co najwyżej',
    'z tamtąd': 'stamtąd',
    'z nad': 'znad',
    'z pod': 'spod',
    'z poza': 'spoza',
    'po za': 'poza',
    'po niżej': 'poniżej',
    'po wyżej': 'powyżej',
    'na przeciwko': 'naprzeciwko',
    spowrotem: 'z powrotem',
    zpowrotem: 'z powrotem',
    'na codzień': 'na co dzień',
    nacodzień: 'na co dzień',
    'nie długo': 'niedługo',
    'nie dawno': 'niedawno',
    'nie stety': 'niestety',
    włanczać: 'włączać',
    włancza: 'włącza',
    wyłancza: 'wyłącza',
    poszłem: 'poszedłem',
    przyszłem: 'przyszedłem',
    umią: 'umieją',
    rozumią: 'rozumieją',
    'w skutek': 'wskutek',
    bynajmiej: 'bynajmniej',
    orginalny: 'oryginalny',
    orginalnie: 'oryginalnie',
    orginał: 'oryginał',
    standart: 'standard',
    standarty: 'standardy',
    wyjontek: 'wyjątek',
    'także samo': 'tak samo',
    pożadku: 'porządku',
    dopuki: 'dopóki',
    wkońcu: 'w końcu',
    naczczo: 'na czczo',
    'z kąd': 'skąd',
    apropo: 'à propos',
    żadko: 'rzadko',
    'chodź by': 'choćby',
    przedewszystkim: 'przede wszystkim',
    przynajmiej: 'przynajmniej',
  },
  en: {
    alot: 'a lot',
    'could of': 'could have',
    'should of': 'should have',
    'would of': 'would have',
    recieve: 'receive',
    recieved: 'received',
    seperate: 'separate',
    seperately: 'separately',
    definately: 'definitely',
    occured: 'occurred',
    occuring: 'occurring',
    untill: 'until',
    wich: 'which',
    teh: 'the',
    accomodate: 'accommodate',
    accomodation: 'accommodation',
    acheive: 'achieve',
    adress: 'address',
    begining: 'beginning',
    beleive: 'believe',
    calender: 'calendar',
    enviroment: 'environment',
    existance: 'existence',
    goverment: 'government',
    independant: 'independent',
    neccessary: 'necessary',
    noticable: 'noticeable',
    publically: 'publicly',
    succesful: 'successful',
    tommorow: 'tomorrow',
    truely: 'truly',
    wierd: 'weird',
    atleast: 'at least',
    infact: 'in fact',
    irregardless: 'regardless',
  },
  de: {
    daß: 'dass',
    muß: 'muss',
    mußte: 'musste',
    wußte: 'wusste',
    bißchen: 'bisschen',
    standart: 'Standard',
    wiederspiegeln: 'widerspiegeln',
    wiederspiegelt: 'widerspiegelt',
    garnicht: 'gar nicht',
    garkein: 'gar kein',
    vorraus: 'voraus',
    vorrausgesetzt: 'vorausgesetzt',
    vorraussetzung: 'Voraussetzung',
    zumindestens: 'zumindest',
    einzigste: 'einzige',
    einzigster: 'einziger',
    nähmlich: 'nämlich',
    ausserdem: 'außerdem',
    agressiv: 'aggressiv',
    interresant: 'interessant',
    interressant: 'interessant',
    rythmus: 'Rhythmus',
    'projekt leiter': 'Projektleiter',
    desweiteren: 'des Weiteren',
    aufjedenfall: 'auf jeden Fall',
    entgültig: 'endgültig',
    seperat: 'separat',
    wiedersprechen: 'widersprechen',
    'heute abend': 'heute Abend',
    packet: 'Paket',
    addresse: 'Adresse',
    maximalste: 'maximale',
    optimalste: 'optimale',
  },
};
const WORDY: Record<string, Record<string, string>> = {
  pl: {
    'w dniu dzisiejszym': 'dzisiaj',
    'w dniu wczorajszym': 'wczoraj',
    'w dniu jutrzejszym': 'jutro',
    'w chwili obecnej': 'teraz',
    'na chwilę obecną': 'teraz',
    'na dzień dzisiejszy': 'dzisiaj',
    'okres czasu': 'okres',
    'kontynuować dalej': 'kontynuować',
    'cofnąć się do tyłu': 'cofnąć się',
    'cofać się do tyłu': 'cofać się',
    'fakt autentyczny': 'fakt',
    'dalsza kontynuacja': 'kontynuacja',
    'pełna kompleksowa': 'kompleksowa',
    'w przypadku gdy': 'gdy',
    'ze względu na fakt, że': 'ponieważ',
    'z uwagi na fakt, że': 'ponieważ',
    'w związku z faktem, że': 'ponieważ',
    'uległ zmianie': 'zmienił się',
    'uległa zmianie': 'zmieniła się',
    'uległy zmianie': 'zmieniły się',
    'w miesiącu styczniu': 'w styczniu',
    'w miesiącu lutym': 'w lutym',
    'w miesiącu marcu': 'w marcu',
    'w miesiącu kwietniu': 'w kwietniu',
    'w miesiącu maju': 'w maju',
    'w miesiącu czerwcu': 'w czerwcu',
    'w miesiącu lipcu': 'w lipcu',
    'w miesiącu sierpniu': 'w sierpniu',
    'w miesiącu wrześniu': 'we wrześniu',
    'w miesiącu październiku': 'w październiku',
    'w miesiącu listopadzie': 'w listopadzie',
    'w miesiącu grudniu': 'w grudniu',
    'najbardziej optymalny': 'optymalny',
    'bardziej lepszy': 'lepszy',
    'tylko i wyłącznie': 'tylko',
    'przede wszystkim najpierw': 'najpierw',
  },
  en: {
    'in order to': 'to',
    'due to the fact that': 'because',
    'at this point in time': 'now',
    'at the present time': 'now',
    'in the event that': 'if',
    utilize: 'use',
    utilizes: 'uses',
    utilization: 'use',
    'has the ability to': 'can',
    'is able to': 'can',
    'a large number of': 'many',
    'the majority of': 'most',
    'with regard to': 'about',
    'in spite of the fact that': 'although',
    'for the purpose of': 'for',
    'prior to': 'before',
    'subsequent to': 'after',
    'each and every': 'every',
    'end result': 'result',
    'free gift': 'gift',
    'past history': 'history',
    'advance planning': 'planning',
    'completely finished': 'finished',
    'make a decision': 'decide',
    commence: 'start',
  },
  de: {
    'zum jetzigen zeitpunkt': 'jetzt',
    'zum gegenwärtigen zeitpunkt': 'jetzt',
    'aufgrund der tatsache, dass': 'weil',
    'in der lage sein': 'können',
    'im bereich der': 'bei',
    'zum einsatz kommen': 'verwendet werden',
    'unter zuhilfenahme von': 'mit',
    'im falle, dass': 'wenn',
    'für den fall, dass': 'falls',
    'eine entscheidung treffen': 'entscheiden',
    'in erwägung ziehen': 'erwägen',
    'zur durchführung bringen': 'durchführen',
    'bereits schon': 'schon',
    'einander gegenseitig': 'einander',
    'neu renoviert': 'renoviert',
    nichtsdestotrotz: 'trotzdem',
  },
};
/** Words after which no comma is needed before the word meaning "that". */
const BEFORE_THAT =
  /(?:^|[\s(„"])(dlatego|mimo|chyba|zwłaszcza|tylko|i|a|oraz|lub|albo|ani|czy|tym bardziej|tak|jako|pomimo|szczególnie|właśnie|że)$/iu;
const LETTER = '[\\p{L}\\p{N}]';
const LONGEST = 30;
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
/** The first letter of what stands there decides about the first letter of the correction. */
const like = (was: string, fix: string): string => (was[0] !== was[0].toLowerCase() ? fix[0].toUpperCase() + fix.slice(1) : fix);
const known = new Map<string, RegExp>();
const wordsOf = (key: string, list: Record<string, string>): RegExp => {
  if (!known.has(key))
    known.set(
      key,
      new RegExp(
        `(?<!${LETTER})(${Object.keys(list)
          .sort((a, b) => b.length - a.length)
          .map(escaped)
          .join('|')})(?!${LETTER})`,
        'giu',
      ),
    );
  return known.get(key)!;
};

/** Everything worth a look in one paragraph. */
export function hintsIn(text: string, language: string): Hint[] {
  const code = language.slice(0, 2);
  const found: Hint[] = [];
  const add = (from: number, length: number, kind: Kind, fixes: string[] = []): void => {
    found.push({ from, to: from + length, kind, fixes });
  };
  for (const [kind, lists] of [
    ['spelling', WRONG],
    ['wordy', WORDY],
  ] as const) {
    const list = lists[code];
    if (list)
      for (const match of text.matchAll(wordsOf(`${kind}.${code}`, list))) {
        const fix = list[match[1].toLowerCase().replace(/\s+/g, ' ')];
        if (fix && fix !== match[1]) add(match.index, match[1].length, kind, [like(match[1], fix)]);
      }
  }
  for (const match of text.matchAll(new RegExp(`(?<!${LETTER})(\\p{L}{2,})\\s+\\1(?!${LETTER})`, 'giu')))
    if (
      !(code === 'de' && /^(die|der|das|sie)$/i.test(match[1])) &&
      !(code === 'en' && /^(had|that)$/i.test(match[1])) &&
      match[1].toLowerCase() === match[1]
    )
      add(match.index, match[0].length, 'twice', [match[1]]);
  for (const match of text.matchAll(/(?<=\S)[ \u00a0]{2,}(?=\S)/g)) add(match.index, match[0].length, 'spaces', [' ']);
  for (const match of text.matchAll(/(?<=[\p{L}\p{N})”“"%])[ \u00a0]+(?=[,;.!?](?:\s|$))/gu))
    add(match.index, match[0].length, 'space-before', ['']);
  for (const match of text.matchAll(/(?<=\p{L}),(?=\p{L})/gu)) add(match.index, 1, 'space-after', [', ']);
  if (code === 'pl')
    for (const match of text.matchAll(/(?<=[\p{L}\p{N})])\s+że(?=\s)/gu))
      if (!BEFORE_THAT.test(text.slice(0, match.index))) add(match.index, match[0].length, 'comma', [', że']);
  if (code === 'pl' || code === 'de')
    for (const match of text.matchAll(/"([^"\n]{1,200})"/g))
      add(match.index, match[0].length, 'quotes', [code === 'pl' ? `„${match[1]}”` : `„${match[1]}“`]);
  for (const match of text.matchAll(/(?<=[\p{L}\p{N})”"]) - (?=\S)/gu)) add(match.index, 3, 'dash', [' – ']);
  let start = 0;
  for (const match of [...text.matchAll(/[.!?…]+(?=\s+[\p{Lu}„"(]|$)/gu), null]) {
    const end = match ? match.index + match[0].length : text.length;
    const sentence = text.slice(start, end);
    const lead = sentence.length - sentence.trimStart().length;
    if ((sentence.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length > LONGEST) add(start + lead, sentence.trim().length, 'long');
    start = end;
  }
  return found.sort((a, b) => a.from - b.from || a.to - b.to);
}
