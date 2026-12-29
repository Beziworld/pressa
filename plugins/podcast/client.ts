/**
 * Plays an episode while somebody walks around the site. A page cannot keep its sound after it is
 * left, so the next one picks it up where it was, and a window of its own never stops at all.
 */
export {};
interface Playing {
  id: number;
  title: string;
  url: string;
  image: string;
  at: number;
  speed: number;
  on: boolean;
  saved: number;
}
const KEY = 'pressa-podcast';
/** Folder the site stands in. Addresses kept in data are written without it. */
const base = document.documentElement.dataset.base ?? '';
const whole = (address: string): string => (address.startsWith('/') && !address.startsWith('//') ? base + address : address);
const read = (): Playing | null => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Playing | null;
  } catch {
    return null;
  }
};
const write = (state: Playing | null): void => {
  try {
    if (state) sessionStorage.setItem(KEY, JSON.stringify(state));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* a browser that keeps nothing still plays */
  }
};
const words = document.querySelector<HTMLElement>('[data-pc-bar]')?.dataset ?? {};
const alone = new URLSearchParams(location.search).get('window') === 'podcast';
const time = (seconds: number): string =>
  `${seconds >= 3600 ? `${Math.floor(seconds / 3600)}:` : ''}${String(Math.floor((seconds % 3600) / 60)).padStart(seconds >= 3600 ? 2 : 1, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
let current: { sound: HTMLAudioElement; data: Omit<Playing, 'at' | 'speed' | 'on' | 'saved'> } | null = null;
const keep = (): void => {
  if (current && !alone)
    write({
      ...current.data,
      at: current.sound.currentTime,
      speed: current.sound.playbackRate,
      on: !current.sound.paused,
      saved: Date.now(),
    });
};
function watch(sound: HTMLAudioElement, data: Omit<Playing, 'at' | 'speed' | 'on' | 'saved'>): void {
  sound.addEventListener('play', () => {
    if (current && current.sound !== sound) current.sound.pause();
    current = { sound, data };
    keep();
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: data.title,
        artist: document.title,
        ...(data.image ? { artwork: [{ src: whole(data.image) }] } : {}),
      });
      navigator.mediaSession.setActionHandler('seekbackward', () => {
        sound.currentTime -= 15;
      });
      navigator.mediaSession.setActionHandler('seekforward', () => {
        sound.currentTime += 30;
      });
    }
  });
  sound.addEventListener('pause', keep);
  sound.addEventListener('timeupdate', () => {
    if (current?.sound === sound && Date.now() - (read()?.saved ?? 0) > 3000) keep();
  });
  sound.addEventListener('ended', () => {
    if (!alone) write(null);
  });
}
addEventListener('pagehide', keep);
const move = (sound: HTMLAudioElement, at: number, play: boolean): void => {
  const go = (): void => {
    sound.currentTime = at;
  };
  // Nothing of the file is known before it is asked for, so the place is set as soon as its length is.
  if (sound.readyState) go();
  else {
    sound.addEventListener('loadedmetadata', go, { once: true });
    sound.preload = 'metadata';
    if (!play) sound.load();
  }
  if (play) void sound.play().catch(() => undefined);
};
const saved = alone ? null : read();
let taken = false;
for (const box of document.querySelectorAll<HTMLElement>('[data-pc]')) {
  const sound = box.querySelector('audio')!;
  const { chapters = [], ...data } = JSON.parse(box.dataset.pc!) as Playing & { chapters: { at: number; title: string }[] };
  void chapters;
  watch(sound, data);
  box.querySelector<HTMLElement>('.pc-more')!.hidden = false;
  box.querySelector<HTMLSelectElement>('[data-pc-speed]')?.addEventListener('change', (event) => {
    sound.playbackRate = Number((event.target as HTMLSelectElement).value);
    keep();
  });
  for (const button of box.querySelectorAll<HTMLButtonElement>('[data-pc-jump]'))
    button.addEventListener('click', () => {
      sound.currentTime = Math.max(0, sound.currentTime + Number(button.dataset.pcJump));
    });
  box.querySelector('[data-pc-window]')?.addEventListener('click', () => {
    sound.pause();
    write(null);
    window.open(`${whole(data.url)}?window=podcast&at=${Math.floor(sound.currentTime)}#listen`, 'pressa-podcast', 'width=460,height=560');
  });
  for (const button of box.closest('.pc')?.querySelectorAll<HTMLButtonElement>('[data-pc-at]') ?? []) {
    button.disabled = false;
    button.addEventListener('click', () => move(sound, Number(button.dataset.pcAt), true));
  }
  if (saved?.id === data.id && !taken) {
    taken = true;
    sound.playbackRate = saved.speed;
    const speed = box.querySelector<HTMLSelectElement>('[data-pc-speed]');
    if (speed) speed.value = String(saved.speed);
    move(sound, saved.at, saved.on && Date.now() - saved.saved < 60_000);
  }
  if (alone) move(sound, Number(new URLSearchParams(location.search).get('at')) || 0, true);
}
if (alone) document.documentElement.classList.add('pc-alone');
for (const field of document.querySelectorAll<HTMLInputElement>('.pc-address')) field.addEventListener('focus', () => field.select());
if (saved && !taken && Date.now() - saved.saved < 12 * 36e5) {
  const bar = document.createElement('aside');
  bar.className = 'pc-bar';
  bar.setAttribute('aria-label', words.name ?? 'Podcast');
  const sound = Object.assign(new Audio(`${base}/pressa/podcast/play/${saved.id}.mp3`), { preload: 'none' });
  const button = Object.assign(document.createElement('button'), { type: 'button' });
  const link = Object.assign(document.createElement('a'), { href: whole(saved.url), textContent: saved.title });
  const clock = document.createElement('small');
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'ghost', textContent: words.close ?? '×' });
  const show = (): void => {
    button.textContent = (sound.paused ? words.play : words.pause) ?? '▶';
    clock.textContent = time(sound.currentTime || saved.at);
  };
  watch(sound, { id: saved.id, title: saved.title, url: saved.url, image: saved.image });
  sound.playbackRate = saved.speed;
  sound.defaultPlaybackRate = saved.speed;
  for (const name of ['play', 'pause', 'timeupdate', 'seeked']) sound.addEventListener(name, show);
  button.addEventListener('click', () => {
    if (sound.paused) {
      if (sound.readyState) void sound.play();
      else move(sound, saved.at, true);
    } else sound.pause();
  });
  close.addEventListener('click', () => {
    sound.pause();
    current = null;
    write(null);
    bar.remove();
  });
  sound.addEventListener('ended', () => bar.remove());
  bar.append(button, link, clock, close);
  document.body.append(bar);
  if (saved.on && Date.now() - saved.saved < 60_000) move(sound, saved.at, true);
  show();
}
/** Films in several qualities: the choice stays for the next film. */
for (const film of document.querySelectorAll<HTMLVideoElement>('video[data-pc-films]')) {
  const files = (JSON.parse(film.dataset.pcFilms!) as { height: number; src: string }[]).map((file) => ({
    ...file,
    src: whole(file.src),
  }));
  const box = document.createElement('p');
  box.className = 'pc-quality';
  const label = Object.assign(document.createElement('label'), { textContent: `${film.dataset.label} ` });
  const select = document.createElement('select');
  for (const file of files) select.append(new Option(`${file.height}p`, String(file.height)));
  const choose = (height: number): void => {
    const file = files.find((one) => one.height === height);
    if (!file || film.src.endsWith(file.src)) return;
    const [at, on] = [film.currentTime, !film.paused];
    film.src = file.src;
    if (at)
      film.addEventListener(
        'loadedmetadata',
        () => {
          film.currentTime = at;
        },
        { once: true },
      );
    if (on) void film.play();
  };
  let wanted = 0;
  try {
    wanted = Number(localStorage.getItem('pressa-film'));
  } catch {
    /* nothing is kept */
  }
  // A phone on a weak line should not fetch what its screen cannot show.
  const weak = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const fits = files.filter((file) => file.height <= Math.max(480, film.clientWidth * devicePixelRatio * 0.75))[0] ?? files.at(-1)!;
  const start =
    files.find((file) => file.height === wanted) ?? (weak?.saveData || /2g|3g/.test(weak?.effectiveType ?? '') ? files.at(-1)! : fits);
  select.value = String(start.height);
  choose(start.height);
  select.addEventListener('change', () => {
    choose(Number(select.value));
    try {
      localStorage.setItem('pressa-film', select.value);
    } catch {
      /* nothing is kept */
    }
  });
  label.append(select);
  box.append(label);
  film.after(box);
}
