/**
 * What the analysis knows about languages: inflection, words that join sentences and the passive
 * voice. It has no imports, so the same rules work in the editor and on the server.
 */
interface Language { tails: string[]; small: string; joins: string; passive: RegExp }

const list = (text: string): string[] => text.split('|');
const LANGUAGES: Record<string, Language> = {
  pl: {
    tails: list('|a|e|i|o|u|y|om|ami|ach|ow|owi|em|ie|ego|emu|ej|ych|ymi|ich|imi|iej|im|ym|ia|iu|iom|iami|iach|io|ka|ki|ke|ko|kom|kami|kach|ek|ce|cie|dze|sze|cy|rzy|ze|zie|ni|nie|nia|niu|niem|niami|niach|nio|c|ec|cem|ca|cu|cow|cami|cach|na|ne|nego|nemu|nej|nych|nymi|nym|ny|n|en|ac|al|ala|alo|ali|aly|am|asz|amy|acie|aja|ajac|il|ila|ilo|ili|ily|ic|isz|imy|icie|ia|yc|yl|yla|ylo|yli|yly|uje|ujesz|ujemy|ujecie|uja|ujac|owac|owal|owala|owali|owany|owana|owane|any|ana|ane|anych|anym|ony|ona|one|onych|enie|enia|eniu|anie|ania|aniu|osc|osci|oscia|sci|scia|mi|li|le|la|lo|l'),
    small: 'a|aby|albo|ale|ani|az|bez|bo|by|byc|byl|byla|bylo|byly|ci|co|czy|dla|do|gdy|gdzie|go|i|ich|ile|im|ja|jak|jako|jest|jesli|juz|kiedy|kto|ku|lub|ma|mi|moze|na|nad|nam|nas|nasz|nie|nim|niz|no|o|od|on|ona|one|oni|ono|oraz|pod|po|przed|przez|przy|sa|sie|swoj|ta|tak|tam|te|tego|tej|ten|to|tu|tych|tylko|tym|u|w|we|wiec|z|za|ze|zeby',
    joins: 'ale|jednak|jednakże|natomiast|zatem|więc|dlatego|dlatego że|ponieważ|bo|gdyż|bowiem|dzięki temu|w rezultacie|w efekcie|na przykład|przykładowo|między innymi|po pierwsze|po drugie|po trzecie|przede wszystkim|ponadto|poza tym|oprócz tego|co więcej|również|także|też|następnie|potem|później|na koniec|wreszcie|w końcu|na początku|najpierw|jeśli|jeżeli|gdy|kiedy|choć|chociaż|mimo to|mimo że|pomimo|z drugiej strony|z jednej strony|podobnie|tak samo|w przeciwieństwie|innymi słowy|czyli|to znaczy|krótko mówiąc|podsumowując|w skrócie|jak widać|oczywiście|zwłaszcza|szczególnie|tymczasem|zanim|dopóki|wtedy|aby|żeby|dlatego też|tak więc|a zatem|z tego powodu|warto dodać|zamiast tego|zamiast',
    passive: /(?:^|\s)(?:zosta(?:ł|ła|ło|ły|li|nie|ną|je|ją|ć)|jest|są|był|była|było|były|byli|będzie|będą|być)\s+(?:\S+\s+){0,2}?\S*(?:ny|na|ne|ni|ty|ta|te|ci|nych|tych|nym|tym)(?=[\s,.;:!?]|$)/iu,
  },
  en: {
    tails: list("|s|es|ed|d|ing|er|ers|or|ors|ly|e|y|ies|ied|ier|iest|est|ion|ions|ation|ations|ment|ments|ness|al|able|r|rs|ting|ted|ning|ned|ping|ped|ging|ged|'s"),
    small: 'a|about|an|and|any|are|as|at|be|but|by|can|did|do|does|for|from|had|has|have|he|her|his|how|i|if|in|into|is|it|its|me|my|no|not|of|on|or|our|out|she|so|than|that|the|their|them|then|there|these|they|this|those|to|up|us|was|we|were|what|when|where|which|who|why|will|with|you|your',
    joins: 'accordingly|additionally|after all|afterwards|also|although|and yet|another|as a result|as soon as|as well|because|before|besides|briefly|but|certainly|consequently|due to|earlier|equally|especially|even though|eventually|finally|first|firstly|for example|for instance|for this reason|furthermore|hence|however|if|in addition|in conclusion|in contrast|in fact|in other words|in short|in the end|indeed|instead|last|later|likewise|meanwhile|moreover|nevertheless|next|now|of course|on the contrary|on the other hand|otherwise|overall|rather|second|secondly|similarly|since|so|specifically|still|such as|that is|then|therefore|third|though|thus|to sum up|too|unless|until|when|whereas|while|yet',
    passive: /\b(?:am|is|are|was|were|be|been|being|get|gets|got)\s+(?:\w+ly\s+)?(?:\w+ed|built|made|done|given|taken|known|shown|seen|found|written|sent|kept|held|told|sold|paid|left|put|set|cut|read|brought|bought|thought|caught|taught|chosen|broken|spoken|driven|drawn|grown|thrown|hidden|won|lost|met|led|fed|spent)\b/i,
  },
  de: {
    tails: list('|e|en|er|es|em|s|n|r|st|t|te|ten|tet|test|ern|ers|erin|innen|in|ung|ungen|lich|liche|lichen|licher|liches|ig|ige|igen|iger|iges|isch|ische|ischen|bar|bare|baren|heit|heiten|keit|keiten|nd|nde|nden|ste|sten|ster'),
    small: 'aber|als|am|an|auch|auf|aus|bei|bin|bis|da|das|dass|dein|dem|den|der|des|die|dir|du|durch|ein|eine|einem|einen|einer|eines|er|es|fuer|hat|ich|ihr|im|in|ist|ja|kann|man|mein|mit|nach|nicht|noch|nur|oder|sein|sich|sie|sind|so|ueber|um|und|uns|vom|von|vor|war|was|wenn|wer|wie|wir|wird|zu|zum|zur',
    joins: 'aber|abschließend|allerdings|also|andererseits|anschließend|auch|außerdem|bevor|beispielsweise|da|dabei|dadurch|dagegen|daher|damit|danach|dann|darum|dazu|dennoch|deshalb|deswegen|doch|ebenfalls|ebenso|einerseits|endlich|erstens|falls|folglich|ferner|gleichzeitig|im gegensatz|insbesondere|inzwischen|jedoch|kurz gesagt|mit anderen worten|nachdem|nämlich|obwohl|ohne|schließlich|sobald|somit|sondern|sowie|später|statt|stattdessen|trotzdem|und zwar|unter anderem|vor allem|vorher|während|weil|weiterhin|wenn|zudem|zuerst|zum beispiel|zunächst|zusammenfassend|zusätzlich|zweitens|zwar',
    passive: /(?:^|\s)(?:wird|werden|wurde|wurden|worden|werde)\s+(?:\S+\s+){0,8}?(?:\S*ge\S+(?:t|en)|(?:be|ver|er|ent|zer)\S+(?:t|en))(?=[\s,.;:!?]|$)/iu,
  },
};
const OTHER: Language = { tails: list('|a|e|i|o|u|y|s|n|es|en|er|as|os|is|am|em|om|at|et'), small: '', joins: '', passive: /$^/ };
const of = (code: string): Language => LANGUAGES[code] ?? OTHER;
export const knows = (code: string): boolean => code in LANGUAGES;

/** Letters without accents, so that a missing accent in a phrase does not matter. */
export const fold = (text: string): string => text.toLowerCase().replace(/ł/g, 'l').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const words = (text: string): string[] => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];

/** Whether two folded words are forms of the same word: they share a stem, and both endings belong to the language. */
export function sameWord(a: string, b: string, code: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 3 || /\d/.test(a + b)) return false;
  let stem = 0;
  while (stem < shorter && a[stem] === b[stem]) stem++;
  const { tails } = of(code);
  for (let length = stem; length >= Math.max(3, Math.ceil(shorter * 0.6)); length--) {
    const [one, two] = [a.slice(length), b.slice(length)];
    // Three letters are few, so long endings on both sides are more likely two different words.
    if (length === 3 && Math.min(one.length, two.length) > 1) continue;
    if (tails.includes(one) && tails.includes(two)) return true;
  }
  return false;
}
/** What may be left of a word without its ending, the word itself first. */
export const ending = (word: string, code: string): string[] => of(code).tails.filter((tail) => tail.length <= 3 && word.endsWith(tail)).map((tail) => word.slice(0, word.length - tail.length));
/** Words that carry the meaning of a phrase; when there are none, all of them count. */
export function meaning(phrase: string, code: string): string[] {
  const all = words(fold(phrase));
  const small = new Set(of(code).small.split('|'));
  const content = all.filter((word) => !small.has(word));
  return [...new Set(content.length ? content : all)];
}
export function hasJoin(sentence: string, code: string): boolean {
  const plain = ` ${words(sentence.toLowerCase()).join(' ')} `;
  return of(code).joins.split('|').some((join) => join && plain.includes(` ${join} `));
}
export const isPassive = (sentence: string, code: string): boolean => of(code).passive.test(sentence);
/** Groups of vowels, which is precise enough for averages of a whole text. */
export const syllables = (word: string, code: string): number => {
  const text = fold(word);
  const plain = code === 'en' ? text.replace(/(?<=[^aeiouyl])e$/, '') : code === 'pl' ? text.replace(/i(?=[aeou])/g, '') : text;
  return Math.max(1, plain.match(/[aeiouy]+/g)?.length ?? 1);
};
