export interface Choice<T> {
  value: T;
  label: string;
  look?: 'primary' | 'danger';
}

/** Offene Fenster, das oberste zuletzt (eine Rückfrage kann über der Galerie liegen) */
const openBackdrops: HTMLElement[] = [];

export function isModalOpen(): boolean {
  return openBackdrops.length > 0;
}

export function createButton(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn ${className}`.trim();
  btn.textContent = text;
  btn.addEventListener('click', onClick);
  return btn;
}

/**
 * Zeigt ein Fenster über der App und hält den Tastaturfokus darin. `onDismiss` läuft bei Escape und
 * beim Tippen daneben. Liefert die Funktion, die das Fenster schließt.
 */
export function openModal(card: HTMLElement, onDismiss: () => void): () => void {
  const opener = document.activeElement as HTMLElement | null;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.tabIndex = -1;
  backdrop.appendChild(card);

  const onKeyDown = (e: KeyboardEvent) => {
    if (openBackdrops[openBackdrops.length - 1] !== backdrop) return;
    if (e.key === 'Escape') {
      // Das Fenster darunter soll dieselbe Taste nicht auch noch auswerten
      e.stopImmediatePropagation();
      onDismiss();
    } else if (e.key === 'Tab') {
      const items = [...card.querySelectorAll<HTMLElement>('button:not(:disabled), input')];
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (index <= 0 ? items.length : index) - 1 : (index + 1) % items.length;
      e.preventDefault();
      items[next].focus();
    }
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onDismiss();
  });

  window.addEventListener('keydown', onKeyDown);
  document.body.appendChild(backdrop);
  openBackdrops.push(backdrop);
  card.focus();

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    openBackdrops.splice(openBackdrops.indexOf(backdrop), 1);
    backdrop.remove();
    opener?.focus();
  };
}

/** Stellt eine Frage mit mehreren Antworten; null = abgebrochen */
export function askChoice<T>(message: string, choices: Choice<T>[]): Promise<T | null> {
  return new Promise((resolve) => {
    const finish = (value: T | null) => {
      close();
      resolve(value);
    };
    const { card, actions } = createDialogCard(message);
    // Ab drei Knöpfen passen sie auf dem Handy nicht mehr nebeneinander
    actions.classList.toggle('stacked', choices.length > 1);

    const cancelBtn = createButton('Abbrechen', '', () => finish(null));
    const choiceBtns = choices.map(({ value, label, look = '' }) =>
      createButton(label, look, () => finish(value))
    );
    if (choices.length > 1) actions.append(...choiceBtns, cancelBtn);
    else actions.append(cancelBtn, ...choiceBtns);

    const close = openModal(card, () => finish(null));
    // Enter löst den fokussierten Knopf aus; etwas Endgültiges soll so nicht versehentlich passieren
    (choices[0].look === 'danger' ? cancelBtn : choiceBtns[0]).focus();
  });
}

/** Fragt nach einem kurzen Text; null = abgebrochen */
export function askText(message: string, initial: string, maxLength: number): Promise<string | null> {
  return new Promise((resolve) => {
    const finish = (value: string | null) => {
      close();
      resolve(value);
    };
    const { card, actions } = createDialogCard(message);
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'modal-input';
    input.value = initial;
    input.maxLength = maxLength;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', message);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) finish(input.value);
    });
    card.insertBefore(input, actions);

    actions.append(
      createButton('Abbrechen', '', () => finish(null)),
      createButton('Speichern', 'primary', () => finish(input.value))
    );
    const close = openModal(card, () => finish(null));
    input.focus();
    input.select();
  });
}

function createDialogCard(message: string): { card: HTMLElement; actions: HTMLElement } {
  const card = document.createElement('div');
  card.className = 'modal-card';
  const text = document.createElement('p');
  text.className = 'modal-message';
  text.textContent = message;
  card.setAttribute('aria-label', message);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  card.append(text, actions);
  return { card, actions };
}
