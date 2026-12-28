/**
 * What the analysis knows about languages: inflection, words that join sentences and the passive
 * voice. It has no imports, so the same rules work in the editor and on the server.
 */
interface Language {
  tails: string[];
  small: string;
  joins: string;
  passive: RegExp;
}

/** Letters without accents, so that a missing accent in a phrase does not matter. */
export const fold = (text: string): string =>
  text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
const list = (text: string): string[] => fold(text).split('|');
const LANGUAGES: Record<string, Language> = {
  pl: {
    tails: list(
      '|a|e|i|o|u|y|om|ami|ach|ow|owi|em|ie|ego|emu|ej|ych|ymi|ich|imi|iej|im|ym|ia|iu|iom|iami|iach|io|ka|ki|ke|ko|kom|kami|kach|ek|ce|cie|dze|sze|cy|rzy|ze|zie|ni|nie|nia|niu|niem|niami|niach|nio|c|ec|cem|ca|cu|cow|cami|cach|na|ne|nego|nemu|nej|nych|nymi|nym|ny|n|en|ac|al|ala|alo|ali|aly|am|asz|amy|acie|aja|ajac|il|ila|ilo|ili|ily|ic|isz|imy|icie|ia|yc|yl|yla|ylo|yli|yly|uje|ujesz|ujemy|ujecie|uja|ujac|owac|owal|owala|owali|owany|owana|owane|any|ana|ane|anych|anym|ony|ona|one|onych|enie|enia|eniu|anie|ania|aniu|osc|osci|oscia|sci|scia|mi|li|le|la|lo|l',
    ),
    small:
      'a|aby|albo|ale|ani|az|bez|bo|by|byc|byl|byla|bylo|byly|ci|co|czy|dla|do|gdy|gdzie|go|i|ich|ile|im|ja|jak|jako|jest|jesli|juz|kiedy|kto|ku|lub|ma|mi|moze|na|nad|nam|nas|nasz|nie|nim|niz|no|o|od|on|ona|one|oni|ono|oraz|pod|po|przed|przez|przy|sa|sie|swoj|ta|tak|tam|te|tego|tej|ten|to|tu|tych|tylko|tym|u|w|we|wiec|z|za|ze|zeby',
    joins:
      'ale|jednak|jednakże|natomiast|zatem|więc|dlatego|dlatego że|ponieważ|bo|gdyż|bowiem|dzięki temu|w rezultacie|w efekcie|na przykład|przykładowo|między innymi|po pierwsze|po drugie|po trzecie|przede wszystkim|ponadto|poza tym|oprócz tego|co więcej|również|także|też|następnie|potem|później|na koniec|wreszcie|w końcu|na początku|najpierw|jeśli|jeżeli|gdy|kiedy|choć|chociaż|mimo to|mimo że|pomimo|z drugiej strony|z jednej strony|podobnie|tak samo|w przeciwieństwie|innymi słowy|czyli|to znaczy|krótko mówiąc|podsumowując|w skrócie|jak widać|oczywiście|zwłaszcza|szczególnie|tymczasem|zanim|dopóki|wtedy|aby|żeby|dlatego też|tak więc|a zatem|z tego powodu|warto dodać|zamiast tego|zamiast',
    passive:
      /(?:^|\s)(?:zosta(?:ł|ła|ło|ły|li|nie|ną|je|ją|ć)|jest|są|był|była|było|były|byli|będzie|będą|być)\s+(?:\S+\s+){0,2}?\S*(?:ny|na|ne|ni|ty|ta|te|ci|nych|tych|nym|tym)(?=[\s,.;:!?]|$)/iu,
  },
  en: {
    tails: list(
      "|s|es|ed|d|ing|er|ers|or|ors|ly|e|y|ies|ied|ier|iest|est|ion|ions|ation|ations|ment|ments|ness|al|able|r|rs|ting|ted|ning|ned|ping|ped|ging|ged|'s",
    ),
    small:
      'a|about|an|and|any|are|as|at|be|but|by|can|did|do|does|for|from|had|has|have|he|her|his|how|i|if|in|into|is|it|its|me|my|no|not|of|on|or|our|out|she|so|than|that|the|their|them|then|there|these|they|this|those|to|up|us|was|we|were|what|when|where|which|who|why|will|with|you|your',
    joins:
      'accordingly|additionally|after all|afterwards|also|although|and yet|another|as a result|as soon as|as well|because|before|besides|briefly|but|certainly|consequently|due to|earlier|equally|especially|even though|eventually|finally|first|firstly|for example|for instance|for this reason|furthermore|hence|however|if|in addition|in conclusion|in contrast|in fact|in other words|in short|in the end|indeed|instead|last|later|likewise|meanwhile|moreover|nevertheless|next|now|of course|on the contrary|on the other hand|otherwise|overall|rather|second|secondly|similarly|since|so|specifically|still|such as|that is|then|therefore|third|though|thus|to sum up|too|unless|until|when|whereas|while|yet',
    passive:
      /\b(?:am|is|are|was|were|be|been|being|get|gets|got)\s+(?:\w+ly\s+)?(?:\w+ed|built|made|done|given|taken|known|shown|seen|found|written|sent|kept|held|told|sold|paid|left|put|set|cut|read|brought|bought|thought|caught|taught|chosen|broken|spoken|driven|drawn|grown|thrown|hidden|won|lost|met|led|fed|spent)\b/i,
  },
  de: {
    tails: list(
      '|e|en|er|es|em|s|n|r|st|t|te|ten|tet|test|ern|ers|erin|innen|in|ung|ungen|lich|liche|lichen|licher|liches|ig|ige|igen|iger|iges|isch|ische|ischen|bar|bare|baren|heit|heiten|keit|keiten|nd|nde|nden|ste|sten|ster',
    ),
    small:
      'aber|als|am|an|auch|auf|aus|bei|bin|bis|da|das|dass|dein|dem|den|der|des|die|dir|du|durch|ein|eine|einem|einen|einer|eines|er|es|fuer|hat|ich|ihr|im|in|ist|ja|kann|man|mein|mit|nach|nicht|noch|nur|oder|sein|sich|sie|sind|so|ueber|um|und|uns|vom|von|vor|war|was|wenn|wer|wie|wir|wird|zu|zum|zur',
    joins:
      'aber|abschließend|allerdings|also|andererseits|anschließend|auch|außerdem|bevor|beispielsweise|da|dabei|dadurch|dagegen|daher|damit|danach|dann|darum|dazu|dennoch|deshalb|deswegen|doch|ebenfalls|ebenso|einerseits|endlich|erstens|falls|folglich|ferner|gleichzeitig|im gegensatz|insbesondere|inzwischen|jedoch|kurz gesagt|mit anderen worten|nachdem|nämlich|obwohl|ohne|schließlich|sobald|somit|sondern|sowie|später|statt|stattdessen|trotzdem|und zwar|unter anderem|vor allem|vorher|während|weil|weiterhin|wenn|zudem|zuerst|zum beispiel|zunächst|zusammenfassend|zusätzlich|zweitens|zwar',
    passive:
      /(?:^|\s)(?:wird|werden|wurde|wurden|worden|werde)\s+(?:\S+\s+){0,8}?(?:\S*ge\S+(?:t|en)|(?:be|ver|er|ent|zer)\S+(?:t|en))(?=[\s,.;:!?]|$)/iu,
  },
  uk: {
    tails: list(
      '|а|я|о|е|у|ю|и|і|ї|й|ь|ою|ею|єю|ом|ем|єм|ам|ям|ами|ями|ах|ях|ів|їв|ей|ові|еві|єві|ий|ій|ого|ього|ому|ьому|им|їм|ім|их|іх|ими|іми|ої|ьої|ка|ки|ку|ко|кою|ці|ок|ек|ти|в|ла|ло|ли|ть|ться|тися|ться|ємо|емо|имо|ете|ите|ить|ять|уть|ють|еш|єш|иш|ний|на|не|ні|ного|ному|ною|них|ним|ними|ання|ання|анню|анням|ення|енню|енням|ість|ості|істю|н',
    ),
    small:
      'а|або|але|би|бо|був|була|були|було|в|вам|вас|ви|від|він|вона|вони|все|де|для|до|є|з|за|зі|і|із|й|його|її|їх|коли|ми|мені|мій|на|над|не|нам|нас|ні|о|об|ось|по|під|при|про|та|так|там|те|ти|той|тут|у|це|цей|ця|ці|чи|що|щоб|я|як|який|яка|які',
    joins:
      'але|однак|проте|зате|тому|отже|тобто|оскільки|бо|адже|через те|завдяки цьому|внаслідок|наприклад|зокрема|по-перше|по-друге|по-третє|насамперед|крім того|окрім того|більш того|також|теж|потім|далі|згодом|нарешті|спочатку|спершу|якщо|коли|хоча|попри|незважаючи|з іншого боку|з одного боку|так само|навпаки|іншими словами|коротко|отож|звичайно|звісно|особливо|тим часом|поки|щоб|замість|відтак',
    passive:
      /(?:^|\s)(?:(?:був|була|було|були|буде|будуть|бути)\s+(?:\S+\s+){0,2}?\S*(?:ний|на|не|ні|тий|та|те|ті)|\S+(?:ано|ено|єно|уто|ито))(?=[\s,.;:!?]|$)/iu,
  },
  cs: {
    tails: list(
      '|a|e|i|o|u|y|em|ou|um|ech|ich|ach|am|ami|emi|imi|ovi|ove|u|im|ich|ho|mu|eho|emu|ej|ym|ych|ymi|ka|ky|ku|ce|kou|kach|kami|ek|ku|t|ti|l|la|lo|li|ly|at|it|et|al|ala|alo|ali|aly|il|ila|ilo|ili|ily|am|as|ame|ate|aji|is|ime|ite|uje|ujes|ujeme|ujete|uji|ovat|oval|ny|na|ne|ni|neho|nemu|nou|nych|nym|nymi|ani|eni|enim|anim|ost|osti|n|en|c|ec|cem|ci|cu|cich',
    ),
    small:
      'a|aby|ale|ani|az|bez|bude|by|byl|byla|byli|bylo|co|do|ho|i|ja|jak|jako|je|jeho|jeji|jejich|jen|jeste|ji|jsem|jsi|jsme|jsou|k|kdy|kde|kdo|ke|ktera|ktere|ktery|ma|mezi|mi|muj|my|na|nad|nam|nas|ne|nebo|o|od|on|ona|oni|pak|po|pod|pro|proto|pred|pri|s|se|si|sve|svuj|ta|tak|take|ten|to|tu|ty|u|uz|v|vam|vas|ve|vy|z|za|ze',
    joins:
      'ale|však|avšak|nicméně|proto|tedy|takže|protože|neboť|jelikož|díky tomu|v důsledku|například|třeba|zaprvé|zadruhé|za prvé|za druhé|především|navíc|kromě toho|také|rovněž|taktéž|potom|poté|pak|následně|později|nakonec|konečně|nejprve|nejdříve|na začátku|pokud|jestliže|když|ačkoli|přestože|i když|navzdory|na druhou stranu|na jedné straně|podobně|stejně tak|naopak|jinými slovy|to znamená|stručně|shrnuto|samozřejmě|zejména|zvláště|mezitím|dokud|aby|místo toho|namísto',
    passive:
      /(?:^|\s)(?:je|jsou|byl|byla|bylo|byli|byly|bude|budou|být)\s+(?:\S+\s+){0,2}?\S*(?:án|ána|áno|áni|ány|en|ena|eno|eni|eny|ut|uta|uto|uti|uty|it|ita|ito)(?=[\s,.;:!?]|$)/iu,
  },
  fr: {
    tails: list(
      '|e|s|es|x|r|er|ers|ere|eres|ir|re|t|te|tes|ts|ee|ees|ent|ons|ez|ait|aient|ais|ions|iez|ant|ante|antes|ants|i|ie|is|ies|it|u|ue|us|ues|al|ale|ales|aux|el|elle|elles|els|eux|euse|euses|eur|eurs|rice|rices|if|ive|ifs|ives|ion|ions|ation|ations|ement|ements|ment|ments|age|ages|ne|nes|n',
    ),
    small:
      'a|ai|au|aux|avec|ce|ces|cet|cette|comme|d|dans|de|des|du|elle|elles|en|est|et|eu|il|ils|j|je|l|la|le|les|leur|leurs|lui|m|ma|mais|me|mes|mon|n|ne|nos|notre|nous|on|ont|ou|par|pas|pour|qu|que|quel|quelle|qui|s|sa|se|ses|son|sont|sur|t|ta|te|tes|ton|tu|un|une|vos|votre|vous|y',
    joins:
      "mais|cependant|toutefois|pourtant|néanmoins|donc|ainsi|alors|par conséquent|en conséquence|c'est pourquoi|parce que|car|puisque|grâce à|en raison de|par exemple|notamment|premièrement|deuxièmement|troisièmement|d'abord|tout d'abord|ensuite|puis|enfin|finalement|en outre|de plus|par ailleurs|aussi|également|si|lorsque|quand|bien que|malgré|même si|d'une part|d'autre part|en revanche|au contraire|de même|autrement dit|c'est-à-dire|en bref|en résumé|en effet|bien sûr|surtout|en particulier|pendant que|tandis que|afin de|afin que|plutôt|au lieu de|après|avant",
    passive:
      /(?:^|\s)(?:est|sont|était|étaient|fut|furent|sera|seront|serait|seraient|été|être)\s+(?:\S+ment\s+|bien\s+|très\s+|déjà\s+)?\S*(?:(?:é|(?<![aeo])u|mis|pris|quis|[dfr]it|duit|truit|fait|int|ert|ini|oisi|abli)(?:e?s?))(?=[\s,.;:!?]|$)(?!\s+(?:qui|que)\b)/iu,
  },
  es: {
    tails: list(
      '|a|e|o|s|as|es|os|r|ar|er|ir|n|an|en|on|aron|ieron|io|ia|ias|ian|aba|aban|abas|amos|emos|imos|ado|ada|ados|adas|ido|ida|idos|idas|ando|iendo|ndo|ara|era|ira|aran|eran|iran|al|ales|or|ora|ores|oras|ion|iones|cion|ciones|mente|idad|idades|ito|ita|itos|itas|z|ces|ces|oso|osa|osos|osas|l|les',
    ),
    small:
      'a|al|como|con|cual|cuando|de|del|desde|donde|e|el|ella|ellas|ellos|en|entre|era|es|esa|ese|eso|esta|estan|este|esto|fue|ha|han|hay|la|las|le|les|lo|los|me|mi|mis|muy|ni|no|nos|o|os|para|pero|por|que|quien|se|ser|si|sin|sobre|son|su|sus|te|tu|tus|un|una|unas|uno|unos|y|ya|yo',
    joins:
      'pero|sin embargo|no obstante|aunque|por lo tanto|por tanto|así que|por eso|por consiguiente|en consecuencia|porque|ya que|puesto que|debido a|gracias a|por ejemplo|en primer lugar|en segundo lugar|en tercer lugar|primero|segundo|después|luego|más tarde|finalmente|por último|al final|al principio|además|asimismo|también|tampoco|incluso|si|cuando|a pesar de|por un lado|por otro lado|en cambio|al contrario|del mismo modo|igualmente|es decir|en otras palabras|en resumen|en conclusión|en realidad|de hecho|por supuesto|sobre todo|especialmente|mientras|mientras tanto|para que|en lugar de|en vez de|antes de|entonces',
    passive:
      /(?:^|\s)(?:es|son|fue|fueron|era|eran|será|serán|sería|serían|sido|ser|siendo)\s+(?:\S+mente\s+)?\S*(?:ado|ada|ados|adas|ido|ida|idos|idas|ito|ita|itos|itas|cho|cha|chos|chas|sto|sta|stos|stas|rto|rta|rtos|rtas)(?=[\s,.;:!?]|$)/iu,
  },
  it: {
    tails: list(
      '|a|e|i|o|re|are|ere|ire|no|ano|ono|ato|ata|ati|ate|uto|uta|uti|ute|ito|ita|iti|ite|ando|endo|ndo|ava|avano|eva|evano|iva|ivano|iamo|ete|ero|era|erai|eranno|ai|asti|ammo|arono|erono|irono|ale|ali|ore|ori|rice|rici|ione|ioni|zione|zioni|mente|ita|ile|ili|oso|osa|osi|ose|ico|ica|ici|iche|co|chi|ca|che|go|ghi|ga|ghe|io|ia|ie|ii|ino|ina|ini|ine',
    ),
    small:
      'a|ad|ai|al|alla|alle|allo|anche|c|che|chi|ci|come|con|cui|da|dai|dal|dalla|dei|del|della|delle|dello|di|dove|e|ed|era|gli|ha|hanno|i|il|in|io|l|la|le|lei|li|lo|loro|lui|ma|mi|mio|ne|nei|nel|nella|no|noi|non|o|per|piu|quale|quando|quella|quello|questa|questo|se|si|sia|sono|su|sua|sue|sul|sulla|suo|suoi|ti|tra|fra|tu|un|una|uno|vi|voi|è',
    joins:
      "ma|però|tuttavia|eppure|quindi|perciò|dunque|pertanto|di conseguenza|per questo|perché|poiché|siccome|dato che|grazie a|a causa di|per esempio|ad esempio|in primo luogo|in secondo luogo|innanzitutto|anzitutto|prima|poi|dopo|in seguito|successivamente|infine|alla fine|all'inizio|inoltre|in più|anche|altresì|se|quando|anche se|sebbene|nonostante|da un lato|dall'altro|d'altra parte|invece|al contrario|allo stesso modo|analogamente|cioè|in altre parole|in breve|in sintesi|in conclusione|infatti|in effetti|ovviamente|naturalmente|soprattutto|in particolare|mentre|nel frattempo|affinché|al posto di|anziché|piuttosto",
    passive:
      /(?:^|\s)(?:è|sono|era|erano|fu|furono|sarà|saranno|sarebbe|sarebbero|stato|stata|stati|state|essere|viene|vengono|veniva|venivano|venne|vennero)\s+(?:\S+mente\s+)?(?!stat)\S*(?:ato|ata|ati|ate|uto|uta|uti|ute|ito|ita|iti|ite|tto|tta|tti|tte|sto|sta|sti|ste|rso|rsa|rsi|rse|so|sa|si|se)(?=[\s,.;:!?]|$)/iu,
  },
};
const OTHER: Language = { tails: list('|a|e|i|o|u|y|s|n|es|en|er|as|os|is|am|em|om|at|et'), small: '', joins: '', passive: /$^/ };
const of = (code: string): Language => LANGUAGES[code] ?? OTHER;
export const knows = (code: string): boolean => code in LANGUAGES;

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
export const ending = (word: string, code: string): string[] =>
  of(code)
    .tails.filter((tail) => tail.length <= 3 && word.endsWith(tail))
    .map((tail) => word.slice(0, word.length - tail.length));
/** Words that carry the meaning of a phrase; when there are none, all of them count. */
export function meaning(phrase: string, code: string): string[] {
  const all = words(fold(phrase));
  const small = new Set(fold(of(code).small).split('|'));
  const content = all.filter((word) => !small.has(word));
  return [...new Set(content.length ? content : all)];
}
export function hasJoin(sentence: string, code: string): boolean {
  const plain = ` ${words(sentence.toLowerCase().replace(/’/g, "'")).join(' ')} `;
  return of(code)
    .joins.split('|')
    .some((join) => join && plain.includes(` ${join} `));
}
export const isPassive = (sentence: string, code: string): boolean => of(code).passive.test(sentence);
/** Groups of vowels, which is precise enough for averages of a whole text. */
export const syllables = (word: string, code: string): number => {
  const text = fold(word);
  // Ukrainian writes its vowels in its own script, and each of them is one syllable.
  if (code === 'uk') return Math.max(1, word.toLowerCase().match(/[аеєиіїоуюя]/g)?.length ?? 1);
  const plain = code === 'en' ? text.replace(/(?<=[^aeiouyl])e$/, '') : code === 'pl' ? text.replace(/i(?=[aeou])/g, '') : text;
  return Math.max(1, plain.match(/[aeiouy]+/g)?.length ?? 1);
};
