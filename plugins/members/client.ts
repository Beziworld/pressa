/**
 * Keeps progress of lessons. What could not be sent waits in the browser and goes later, so a lost
 * connection or a closed page takes nothing away. Without this script plain forms do the same.
 */
const base = document.documentElement.dataset.base ?? '';
export {};
const KEY = 'pressa-lessons';
interface Note {
  lesson: number;
  done?: boolean;
  place?: number;
}
const read = (): Note[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
};
const write = (notes: Note[]): void => {
  try {
    if (notes.length) localStorage.setItem(KEY, JSON.stringify(notes));
    else localStorage.removeItem(KEY);
  } catch {
    /* A private window keeps nothing. */
  }
};
const box = document.querySelector<HTMLElement>('[data-lesson]');
const state = box?.querySelector<HTMLElement>('[data-members-state]');
let sending = false;
async function flush(): Promise<void> {
  if (sending || !read().length) return;
  sending = true;
  try {
    for (let [first] = read(); first; [first] = read()) {
      const response = await fetch(`${base}/pressa/members/progress`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(first),
        keepalive: true,
      });
      // A server in trouble is asked again later; one that says no will say it again.
      if (response.status >= 500 || response.status === 429) throw new Error('later');
      const sent = JSON.stringify(first);
      write(read().filter((note, index) => !(index === 0 && JSON.stringify(note) === sent)));
      if (first.done && Number(box?.dataset.lesson) === first.lesson) {
        location.reload();
        return;
      }
    }
    if (state) state.textContent = '';
  } catch {
    if (state) state.textContent = state.dataset.offline ?? '';
  } finally {
    sending = false;
  }
}
function add(note: Note): void {
  const notes = read();
  const same = notes.find((one) => one.lesson === note.lesson);
  if (same) {
    same.done ||= note.done;
    same.place = Math.max(same.place ?? 0, note.place ?? 0);
  } else notes.push(note);
  write(notes);
  void flush();
}
addEventListener('online', () => void flush());
setInterval(() => void flush(), 20_000);
void flush();

if (box) {
  const lesson = Number(box.dataset.lesson);
  if (state)
    state.dataset.offline = document.documentElement.lang.startsWith('pl')
      ? 'Brak połączenia. Postęp zapiszemy, gdy wróci.'
      : 'No connection. Progress will be saved when it is back.';
  box.querySelector<HTMLFormElement>('[data-members-done]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    add({ lesson, done: true });
  });
  const film = document.querySelector<HTMLVideoElement>('[data-members-film]');
  if (film) {
    let last = Number(box.dataset.place) || 0;
    // Goes back a few seconds, because nobody remembers the exact moment.
    if (last > 15)
      film.addEventListener(
        'loadedmetadata',
        () => {
          if (last < film.duration - 15) film.currentTime = last - 5;
        },
        { once: true },
      );
    film.addEventListener('timeupdate', () => {
      if (Math.abs(film.currentTime - last) >= 15) {
        last = film.currentTime;
        add({ lesson, place: Math.floor(last) });
      }
    });
    film.addEventListener('pause', () => add({ lesson, place: Math.floor(film.currentTime) }));
  }
  const quiz = box.querySelector<HTMLFormElement>('[data-members-quiz]');
  if (quiz) {
    // Answers given so far survive a reload.
    const name = `pressa-quiz-${lesson}`;
    try {
      const saved = JSON.parse(localStorage.getItem(name) ?? '[]') as string[];
      for (const input of quiz.querySelectorAll<HTMLInputElement>('input[name^=q]'))
        input.checked = saved.includes(`${input.name}:${input.value}`);
    } catch {
      /* Nothing was saved. */
    }
    quiz.addEventListener('change', () => {
      try {
        localStorage.setItem(
          name,
          JSON.stringify(
            [...quiz.querySelectorAll<HTMLInputElement>('input[name^=q]:checked')].map((input) => `${input.name}:${input.value}`),
          ),
        );
      } catch {
        /* A private window keeps nothing. */
      }
    });
    quiz.addEventListener('submit', () => {
      try {
        localStorage.removeItem(name);
      } catch {
        /* A private window keeps nothing. */
      }
    });
  }
}
