import { MAX_TREES, type TreeEntry } from '../core/TreeLibrary';
import { createButton, openModal } from './modal';

export interface TreeGalleryActions {
  getTrees: () => TreeEntry[];
  getActiveId: () => string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onRename: (entry: TreeEntry) => void;
  onDuplicate: (entry: TreeEntry) => void;
  onRemove: (entry: TreeEntry) => void;
}

const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });

/** „Heute, 14:32“, „Gestern, 09:05“ oder „3. Dezember 2026“ */
export function formatChangedAt(timestamp: number, now: number): string {
  const date = new Date(timestamp);
  const daysAgo = (days: number): string => {
    const day = new Date(now);
    day.setDate(day.getDate() - days);
    return day.toDateString();
  };
  if (date.toDateString() === daysAgo(0)) return `Heute, ${TIME.format(date)}`;
  if (date.toDateString() === daysAgo(1)) return `Gestern, ${TIME.format(date)}`;
  return DAY.format(date);
}

/** Die Übersicht „Meine Bäume“: zeigt alle gespeicherten Bäume und reicht Wünsche an die App weiter. */
export class TreeGallery {
  private close: (() => void) | null = null;
  private readonly count = document.createElement('span');
  private readonly grid = document.createElement('div');

  /** @param lasting false, wenn der Browser nichts über das Schließen der Seite hinaus behält */
  constructor(
    private readonly actions: TreeGalleryActions,
    private readonly lasting: boolean
  ) {
    this.count.className = 'gallery-count';
    this.grid.className = 'gallery-grid';
  }

  public show(): void {
    if (this.close) return;
    const card = document.createElement('section');
    card.className = 'modal-card gallery';
    card.setAttribute('aria-label', 'Meine Bäume');

    const title = document.createElement('h2');
    title.className = 'gallery-title';
    title.textContent = '🌳 Meine Bäume';
    const closeBtn = createButton('✕', 'icon-only', () => this.hide());
    closeBtn.setAttribute('aria-label', 'Schließen');
    const header = document.createElement('header');
    header.className = 'gallery-header';
    header.append(title, this.count, closeBtn);

    const note = document.createElement('p');
    note.className = 'gallery-note';
    note.textContent = this.lasting
      ? 'Deine Bäume liegen nur auf diesem Gerät. Mit „Export“ und „Laden“ in der 3D-Ansicht nimmst du einen Baum auf ein anderes mit.'
      : '⚠️ Dein Browser speichert hier nichts dauerhaft: Beim Schließen der Seite gehen die Bäume verloren. Sichere sie in der 3D-Ansicht mit „Export“.';

    card.append(header, this.grid, note);
    this.refresh();
    this.close = openModal(card, () => this.hide());
    this.grid.scrollTop = 0;
  }

  public hide(): void {
    this.close?.();
    this.close = null;
  }

  /** Zeichnet die Übersicht neu, falls sie offen ist oder gerade geöffnet wird */
  public refresh(): void {
    const trees = this.actions.getTrees();
    const activeId = this.actions.getActiveId();
    const now = Date.now();
    const isFull = trees.length >= MAX_TREES;
    this.count.textContent = `${trees.length} von ${MAX_TREES}`;

    const cards = trees.map((entry) => {
      const { card, duplicateBtn, removeBtn } = this.createCard(entry, entry.id === activeId, now);
      duplicateBtn.disabled = isFull;
      // Irgendein Baum muss immer geöffnet sein
      removeBtn.disabled = trees.length === 1;
      return card;
    });
    this.grid.replaceChildren(this.createNewTile(isFull), ...cards);
  }

  private createNewTile(isFull: boolean): HTMLElement {
    const tile = createButton('', 'gallery-new', () => this.actions.onCreate());
    const plus = document.createElement('span');
    plus.className = 'gallery-new-icon';
    plus.textContent = '🌱';
    const label = document.createElement('span');
    label.textContent = isFull ? 'Alle Plätze sind belegt' : 'Neuer Baum';
    tile.append(plus, label);
    tile.disabled = isFull;
    return tile;
  }

  private createCard(entry: TreeEntry, isActive: boolean, now: number) {
    const card = document.createElement('article');
    card.className = `tree-card${isActive ? ' active' : ''}`;

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'tree-card-open';
    openBtn.setAttribute('aria-label', `${entry.name} öffnen`);
    if (entry.image) {
      const img = document.createElement('img');
      img.src = entry.image;
      img.alt = '';
      img.draggable = false;
      openBtn.appendChild(img);
    } else {
      openBtn.textContent = '🌳';
    }
    if (isActive) {
      const badge = document.createElement('span');
      badge.className = 'tree-card-badge';
      badge.textContent = 'Geöffnet';
      openBtn.appendChild(badge);
    }
    openBtn.addEventListener('click', () => {
      // Das Laden dauert am Handy einen Moment: erst die Rückmeldung zeigen, dann rechnen
      card.classList.add('opening');
      requestAnimationFrame(() => requestAnimationFrame(() => this.actions.onOpen(entry.id)));
    });

    const name = document.createElement('div');
    name.className = 'tree-card-name';
    name.textContent = entry.name;
    const changed = document.createElement('div');
    changed.className = 'tree-card-date';
    changed.textContent = formatChangedAt(entry.updatedAt, now);

    const buttons = document.createElement('div');
    buttons.className = 'tree-card-buttons';
    const addAction = (icon: string, label: string, onClick: () => void): HTMLButtonElement => {
      const btn = createButton(icon, '', onClick);
      btn.title = label;
      btn.setAttribute('aria-label', `${entry.name}: ${label}`);
      buttons.appendChild(btn);
      return btn;
    };
    addAction('✏️', 'Umbenennen', () => this.actions.onRename(entry));
    const duplicateBtn = addAction('⧉', 'Verdoppeln', () => this.actions.onDuplicate(entry));
    const removeBtn = addAction('🗑️', 'Löschen', () => this.actions.onRemove(entry));
    removeBtn.classList.add('danger');

    card.append(openBtn, name, changed, buttons);
    return { card, duplicateBtn, removeBtn };
  }
}
