import { at } from '../base';
import { t } from '../t';

/** Something the editor does on a shortcut. A person may give it another one, and it then follows their account. */
export interface Action {
  id: string;
  label: string;
  keys: string;
  run: () => void;
}
const MODIFIERS = ['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'];
/** Names a combination by the place of the key, so it works the same on every layout. */
export function comboOf(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code'>): string {
  return [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.code]
    .filter(Boolean)
    .join('+');
}
const SHOWN: Record<string, string> = {
  Backslash: '\\',
  Slash: '/',
  BracketLeft: '[',
  BracketRight: ']',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backquote: '`',
};
const MAC = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
export const shownCombo = (combo: string): string =>
  combo
    .split('+')
    .map((part) => SHOWN[part] ?? part.replace(/^(Key|Digit)/, ''))
    .map((part) => (MAC && part === 'Ctrl' ? '⌘' : MAC && part === 'Alt' ? '⌥' : part))
    .join('+');
/** The browser or the system takes these first, or they are needed for writing itself. */
const TAKEN = /^Ctrl\+(Shift\+)?Key(T|N|W)$|^Ctrl\+Key(C|V|X|A|Z|Y|S|R|P)$|^Ctrl\+Shift\+KeyV$|^(Ctrl\+)?Alt\+F4$/;
export const isFree = (combo: string): boolean => /^(Ctrl|Alt)\+/.test(combo) && !/^Alt\+(Key|Digit)/.test(combo) && !TAKEN.test(combo);

export function startKeys(actions: Action[]): { handle(event: KeyboardEvent): boolean; rows(): HTMLElement[]; shown(id: string): string } {
  const desk = document.querySelector<HTMLElement>('.ed')!;
  let own: Record<string, string> = JSON.parse(desk.dataset.keys || '{}');
  const keysOf = (action: Action): string => own[action.id] ?? action.keys;
  const save = async (): Promise<void> => {
    await fetch(at('/admin/api/keys'), { method: 'POST', body: new URLSearchParams({ keys: JSON.stringify(own) }) }).catch(() => undefined);
  };
  function handle(event: KeyboardEvent): boolean {
    if (event.isComposing || event.getModifierState?.('AltGraph')) return false;
    const combo = comboOf(event);
    const action = actions.find((one) => keysOf(one) === combo);
    // A shortcut that was given away does nothing here any more, also when the text field knows it on its own.
    if (!action && !actions.some((one) => own[one.id] && one.keys === combo)) return false;
    event.preventDefault();
    event.stopPropagation();
    action?.run();
    return true;
  }
  function row(action: Action): HTMLElement {
    const key = Object.assign(document.createElement('kbd'), { textContent: shownCombo(keysOf(action)) });
    const change = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: t('Zmień') });
    change.setAttribute('aria-label', t('Zmień skrót: {label}', { label: action.label }));
    const said = Object.assign(document.createElement('small'), { className: 'danger' });
    said.setAttribute('role', 'status');
    const rest = (): void => {
      key.textContent = shownCombo(keysOf(action));
      change.textContent = t('Zmień');
      change.onkeydown = null;
    };
    change.onclick = () => {
      if (change.onkeydown) return rest();
      said.textContent = '';
      key.textContent = '…';
      change.textContent = t('Naciśnij nowy skrót');
      change.onkeydown = (event) => {
        if (MODIFIERS.includes(event.key) || event.key === 'Tab') return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') return rest();
        if (event.key === 'Backspace' || event.key === 'Delete') {
          delete own[action.id];
          void save();
          return rest();
        }
        const combo = comboOf(event);
        const other = actions.find((one) => one !== action && keysOf(one) === combo);
        if (other) {
          said.textContent = t('Tego skrótu używa: {label}.', { label: other.label });
          return;
        }
        if (!isFree(combo) || event.getModifierState('AltGraph')) {
          said.textContent = t('Ten skrót jest zajęty przez przeglądarkę albo pisanie. Użyj Ctrl lub Alt z innym klawiszem.');
          return;
        }
        if (combo === action.keys) delete own[action.id];
        else own = { ...own, [action.id]: combo };
        void save();
        rest();
      };
    };
    change.onblur = rest;
    const line = document.createElement('div');
    const [term, about] = [document.createElement('dt'), document.createElement('dd')];
    term.append(key);
    about.append(action.label, ' ', change, said);
    line.append(term, about);
    return line;
  }
  return {
    handle,
    rows: () => actions.map(row),
    shown: (id) => {
      const action = actions.find((one) => one.id === id);
      return action ? shownCombo(keysOf(action)) : '';
    },
  };
}
