import type { SelectionInfo, SelectionMark } from '../editor/ObjectEditor';

export interface ObjectToolbarActions {
  /** turn in Radiant, scaleFactor 1 = unverändert */
  onNudge: (turn: number, scaleFactor: number) => void;
  /** Der Knopf wurde losgelassen: Änderung übernehmen */
  onNudgeEnd: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

const HOLD_DELAY_MS = 350;
const HOLD_INTERVAL_MS = 40;
const TAP_TURN = Math.PI / 12;
const TAP_SCALE = 1.12;
const HOLD_TURN = Math.PI / 60;
const HOLD_SCALE = 1.015;
const GAP_PX = 12;

/** Kleine Leiste direkt am ausgewählten Objekt. Drehen und Größe laufen weiter, solange man gedrückt hält. */
export class ObjectToolbar {
  private readonly el = document.createElement('div');
  private placedAt = '';

  constructor(private readonly actions: ObjectToolbarActions) {
    this.el.className = 'object-toolbar glass-panel';
    this.el.setAttribute('role', 'toolbar');
    this.el.hidden = true;
    document.body.appendChild(this.el);
  }

  public show(selection: SelectionInfo | null): void {
    this.placedAt = '';
    this.el.hidden = selection === null;
    if (!selection) return;

    const title = document.createElement('span');
    title.className = 'object-toolbar-title';
    title.textContent = `${selection.icon} ${selection.label}`;

    const buttons = document.createElement('div');
    buttons.className = 'object-toolbar-buttons';
    if (selection.canTurn) {
      buttons.append(
        this.createHoldBtn('↺', 'Nach links drehen', TAP_TURN, HOLD_TURN, 1, 1),
        this.createHoldBtn('↻', 'Nach rechts drehen', -TAP_TURN, -HOLD_TURN, 1, 1)
      );
    }
    if (!selection.isFixed) {
      const shrink = this.createHoldBtn('➖', 'Kleiner', 0, 0, 1 / TAP_SCALE, 1 / HOLD_SCALE);
      const grow = this.createHoldBtn('➕', 'Größer', 0, 0, TAP_SCALE, HOLD_SCALE);
      shrink.disabled = !selection.canShrink;
      grow.disabled = !selection.canGrow;
      const copy = this.createBtn('⧉', 'Verdoppeln');
      copy.addEventListener('click', () => this.actions.onDuplicate());
      buttons.append(shrink, grow, copy);
    }
    const remove = this.createBtn('🗑️', 'Löschen');
    remove.classList.add('danger');
    remove.addEventListener('click', () => this.actions.onRemove());
    buttons.append(remove);

    this.el.setAttribute('aria-label', selection.label);
    this.el.replaceChildren(title, buttons);
  }

  /** Setzt die Leiste über oder unter das Objekt, immer zwischen Kopfzeile und Werkzeug-Dock. */
  public place(mark: SelectionMark | null, isHidden: boolean): void {
    if (this.el.hidden || !mark) return;
    this.el.classList.toggle('is-dragging', isHidden);

    const rect = (selector: string): DOMRect | undefined =>
      document.querySelector(selector)?.getBoundingClientRect();
    const top = (rect('.hint-banner') ?? rect('.edit-top-bar'))?.bottom ?? 0;
    const bottom = rect('.edit-dock')?.top ?? window.innerHeight;
    const key = [mark.x, mark.y, mark.radius, top, bottom, window.innerWidth].map(Math.round).join();
    if (key === this.placedAt) return;
    this.placedAt = key;

    const { offsetWidth: width, offsetHeight: height } = this.el;
    const above = mark.y - mark.radius - GAP_PX - height;
    const below = mark.y + mark.radius + GAP_PX;
    const y = Math.max(top + 6, Math.min(above >= top + 6 ? above : below, bottom - height - 6));
    const x = Math.max(8, Math.min(mark.x - width / 2, window.innerWidth - width - 8));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private createBtn(text: string, label: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = text;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    return btn;
  }

  private createHoldBtn(
    text: string,
    label: string,
    tapTurn: number,
    holdTurn: number,
    tapScale: number,
    holdScale: number
  ): HTMLButtonElement {
    const btn = this.createBtn(text, label);
    let delay = 0;
    let repeat = 0;
    let isHeld = false;
    const release = (): void => {
      if (!isHeld) return;
      isHeld = false;
      window.clearTimeout(delay);
      window.clearInterval(repeat);
      this.actions.onNudgeEnd();
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || isHeld) return;
      isHeld = true;
      this.actions.onNudge(tapTurn, tapScale);
      delay = window.setTimeout(() => {
        repeat = window.setInterval(() => this.actions.onNudge(holdTurn, holdScale), HOLD_INTERVAL_MS);
      }, HOLD_DELAY_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) {
      btn.addEventListener(type, release);
    }
    // Tastatur (Enter/Leertaste) löst nur „click“ aus, ohne vorheriges Drücken
    btn.addEventListener('click', (e) => {
      if (e.detail !== 0) return;
      this.actions.onNudge(tapTurn, tapScale);
      this.actions.onNudgeEnd();
    });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    return btn;
  }
}
