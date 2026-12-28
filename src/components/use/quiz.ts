/** Marks the answers of a quiz. Without this script each question has its answer to unfold. */
export function start(box: HTMLElement): void {
  const words = JSON.parse(box.dataset.words ?? '{}') as Record<'check' | 'again' | 'good' | 'bad' | 'result' | 'missing', string>;
  const questions = [...box.querySelectorAll('fieldset')];
  const button = Object.assign(document.createElement('button'), { type: 'button', textContent: words.check });
  const said = document.createElement('p');
  said.setAttribute('role', 'status');
  questions.forEach((item) => {
    item.querySelector('details')!.hidden = true;
  });
  box.append(button, said);
  button.addEventListener('click', () => {
    if (box.dataset.done) {
      delete box.dataset.done;
      button.textContent = words.again;
      questions.forEach((item) => {
        delete item.dataset.state;
        item.querySelector('.quiz-said')?.remove();
        item.querySelector('details')!.hidden = true;
        item.querySelectorAll('input').forEach((input) => {
          input.checked = false;
          input.disabled = false;
        });
      });
      button.textContent = words.check;
      said.textContent = '';
      questions[0].querySelector('input')!.focus();
      return;
    }
    const empty = questions.find((item) => !item.querySelector('input:checked'));
    if (empty) {
      said.textContent = words.missing;
      empty.querySelector('input')!.focus();
      return;
    }
    let right = 0;
    for (const item of questions) {
      const good =
        [...item.querySelectorAll<HTMLInputElement>('input:checked')].map((input) => input.value).join(',') === item.dataset.right;
      if (good) right++;
      item.dataset.state = good ? 'good' : 'bad';
      item
        .querySelector('legend')!
        .after(Object.assign(document.createElement('p'), { className: 'quiz-said', textContent: good ? words.good : words.bad }));
      const details = item.querySelector('details')!;
      details.hidden = false;
      details.open = true;
      item.querySelectorAll('input').forEach((input) => {
        input.disabled = true;
      });
    }
    box.dataset.done = '1';
    button.textContent = words.again;
    said.textContent = words.result.replace('{right}', String(right)).replace('{all}', String(questions.length));
  });
}
