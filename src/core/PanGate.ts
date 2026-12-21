/** So weit müssen beide Finger gemeinsam wandern, bis die Kamera mitgeht (CSS-Pixel) */
const START_DISTANCE = 14;
/** Beim Zoomen bewegt sich oft nur ein Finger; die Mitte wandert dann halb so weit wie der Abstand */
const MIN_SHARE_OF_PINCH = 0.75;
/** Nach so viel Zoom wird neu verglichen, damit aus dem Zoomen ohne Absetzen ein Schieben werden kann */
const PINCH_STEP = 40;

interface Finger {
  x: number;
  y: number;
}

/**
 * Erkennt, ob zwei Finger schieben oder nur zoomen. Ohne diese Schwelle würde die Kamera
 * bei jedem Zoomen ein Stück vom Baum wegrutschen.
 */
export class PanGate {
  private readonly fingers = new Map<number, Finger>();
  private startX = 0;
  private startY = 0;
  private startSpread = 0;
  private panning = false;

  public get isPanning(): boolean {
    return this.panning;
  }

  public down(id: number, x: number, y: number): void {
    this.fingers.set(id, { x, y });
    this.restart();
  }

  public move(id: number, x: number, y: number): void {
    const finger = this.fingers.get(id);
    if (!finger) return;
    finger.x = x;
    finger.y = y;
    if (this.panning || this.fingers.size !== 2) return;

    const { centerX, centerY, spread } = this.measure();
    const shift = Math.hypot(centerX - this.startX, centerY - this.startY);
    const pinch = Math.abs(spread - this.startSpread);
    if (shift > START_DISTANCE && shift > pinch * MIN_SHARE_OF_PINCH) this.panning = true;
    else if (pinch > PINCH_STEP) this.restart();
  }

  public up(id: number): void {
    if (this.fingers.delete(id)) this.restart();
  }

  private restart(): void {
    this.panning = false;
    if (this.fingers.size !== 2) return;
    const { centerX, centerY, spread } = this.measure();
    this.startX = centerX;
    this.startY = centerY;
    this.startSpread = spread;
  }

  private measure(): { centerX: number; centerY: number; spread: number } {
    const [a, b] = [...this.fingers.values()];
    return { centerX: (a.x + b.x) / 2, centerY: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  }
}
