/** Anteile der vollen Auflösung, zwischen denen bei zu wenig Leistung gewechselt wird */
export const RESOLUTION_STEPS = [1, 0.8, 0.65];

/** Längere Abstände stammen vom Laden, Baumwachsen oder Wechseln der App, nicht vom Zeichnen. */
const MAX_FRAME_MS = 250;
const WARM_UP_MS = 3000;
const SETTLE_MS = 500;
const WINDOW_MS = 2000;
/** Unter etwa 45 Bildern pro Sekunde wirkt das Bedienen träge. */
const SLOW_FRAME_MS = 22;
/** So viel schneller muss es werden, damit sich die geringere Auflösung lohnt. */
const MIN_GAIN = 0.92;

/**
 * Beobachtet die Bildrate und senkt auf überforderten Geräten schrittweise die Auflösung.
 * Bringt das nichts (z. B. Energiesparmodus mit festen 30 Bildern pro Sekunde), wird die volle
 * Schärfe wiederhergestellt und nicht weiter probiert.
 */
export class FrameGovernor {
  private step = 0;
  private skipMs = WARM_UP_MS;
  private elapsed = 0;
  private frames = 0;
  private slowWindows = 0;
  private averageBeforeStep: number | null = null;
  private settled = false;

  /** @param onResolutionScale Wird mit dem neuen Anteil der vollen Auflösung aufgerufen */
  constructor(private readonly onResolutionScale: (scale: number) => void) {}

  public get resolutionScale(): number {
    return RESOLUTION_STEPS[this.step];
  }

  public frame(frameMs: number): void {
    if (this.settled || frameMs <= 0 || frameMs > MAX_FRAME_MS) return;
    if (this.skipMs > 0) {
      this.skipMs -= frameMs;
      return;
    }
    this.elapsed += frameMs;
    this.frames++;
    if (this.elapsed < WINDOW_MS) return;

    const average = this.elapsed / this.frames;
    this.elapsed = 0;
    this.frames = 0;
    this.judge(average);
  }

  private judge(average: number): void {
    if (this.averageBeforeStep !== null) {
      const helped = average < this.averageBeforeStep * MIN_GAIN;
      this.averageBeforeStep = null;
      if (!helped) {
        this.settled = true;
        this.changeStep(this.step - 1);
        return;
      }
    }

    // Erst bei zwei langsamen Messungen in Folge reagieren: Kurze Ruckler sind normal
    this.slowWindows = average > SLOW_FRAME_MS ? this.slowWindows + 1 : 0;
    if (this.slowWindows >= 2 && this.step < RESOLUTION_STEPS.length - 1) {
      this.averageBeforeStep = average;
      this.slowWindows = 0;
      this.changeStep(this.step + 1);
    }
  }

  private changeStep(step: number): void {
    this.step = step;
    this.skipMs = SETTLE_MS;
    this.onResolutionScale(this.resolutionScale);
  }
}
