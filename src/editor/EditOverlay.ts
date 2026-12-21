import * as THREE from 'three';
import type { AppStateSnapshot } from '../core/AppState';
import { AURORA_PALETTES } from '../environment/AuroraSystem';
import type { Point2D, TreeSkeleton, TreeSketchData } from '../tree/types';
import {
  projectWorldToScreen,
  screenToTree2D,
  type ScreenPoint
} from './ProjectionMapper';
import type { SelectionMark } from './ObjectEditor';
import type { TerrainGuide, TerrainPointerPhase } from './TerrainEditor';
import { pickSkyElements, projectSkyPath, type SkyElementPath } from './skyEraser';

export interface EditOverlayCallbacks {
  onTreeStrokeComplete: (brush: 'canopy' | 'trunk', stroke: Point2D[]) => void;
  onObjectStrokeComplete: (toolId: string, stroke: ScreenPoint[]) => void;
  onSkyCelestialDrag: (pt: ScreenPoint, isFinal: boolean) => void;
  onSkyCloudStrokeComplete: (stroke: ScreenPoint[]) => void;
  onSkyStormCloudStrokeComplete: (stroke: ScreenPoint[]) => void;
  onSkyMistStrokeComplete: (stroke: ScreenPoint[]) => void;
  onSkyRainbowStrokeComplete: (stroke: ScreenPoint[]) => void;
  onSkyAuroraStrokeComplete: (stroke: ScreenPoint[]) => void;
  onSkyEraseStrokeComplete: (stroke: ScreenPoint[]) => void;
  /** Himmels-Elemente, die der Radiergummi gerade treffen kann */
  getSkyElementPaths: () => SkyElementPath[];
  /** Werkzeug „Bewegen“: Es verarbeitet auch mehrere Finger und bekommt sie deshalb direkt */
  onMoveToolPointer: (phase: 'down' | 'move' | 'up' | 'cancel', pointerId: number, pt: ScreenPoint) => void;
  getSelectionMark: () => SelectionMark | null;
  /** Das Gelände ändert sich schon unter dem Finger, nicht erst am Ende des Strichs */
  onTerrainPointer: (phase: TerrainPointerPhase, pt: ScreenPoint) => void;
  getTerrainGuide: () => TerrainGuide;
  getTerrainGuideKey: () => string;
}

/** Jahreszeit, Tageszeit und Wetter werden nur ausgewählt, nicht gezeichnet */
const canDrawInSky = (state: AppStateSnapshot): boolean =>
  !['season', 'mood', 'weather'].includes(state.skyCategory);

/**
 * 2D-HTML5-Zeichen-Overlay für Maus & Touchscreen im Edit Mode.
 * Zeigt je nach Tab die Baum-Skizze, das projizierte 2D-Astskelett oder Himmels-Führungen an.
 */
export class EditOverlay {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;

  private activePointerId: number | null = null;
  private liveScreenStroke: ScreenPoint[] = [];
  private liveTreeStroke: Point2D[] = [];

  private currentState: AppStateSnapshot | null = null;
  private currentSketch: TreeSketchData = { canopyStrokes: [], trunkStrokes: [] };
  private currentSkeleton: TreeSkeleton | null = null;

  /** Ohne Änderung bleibt das letzte Bild stehen; ständiges Neuzeichnen bremst vor allem Handys. */
  private needsRedraw = true;
  private drawnView = '';

  constructor(
    public readonly canvas: HTMLCanvasElement,
    private readonly getCamera: () => THREE.Camera,
    private readonly callbacks: EditOverlayCallbacks
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D Canvas Context für EditOverlay konnte nicht initialisiert werden.');
    }
    this.ctx = ctx;
    this.bindPointerEvents();
    this.resize();
  }

  public setState(state: AppStateSnapshot): void {
    this.currentState = state;
    this.needsRedraw = true;
    const active = state.mode === 'edit';
    this.canvas.style.visibility = active ? 'visible' : 'hidden';
    this.canvas.style.pointerEvents = active ? 'auto' : 'none';
    this.canvas.style.cursor = this.isMoveTool() ? 'grab' : active ? 'crosshair' : 'default';
    if (!active) {
      this.activePointerId = null;
      this.liveScreenStroke = [];
      this.liveTreeStroke = [];
    }
  }

  public setSketch(sketch: TreeSketchData): void {
    this.currentSketch = sketch;
    this.needsRedraw = true;
  }

  public setSkeleton(skeleton: TreeSkeleton | null): void {
    this.currentSkeleton = skeleton;
    this.needsRedraw = true;
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    this.width = parent ? parent.clientWidth : window.innerWidth;
    this.height = parent ? parent.clientHeight : window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.needsRedraw = true;
  }

  private isMoveTool(): boolean {
    const state = this.currentState;
    return state?.mode === 'edit' && state.editTab === 'objects' && state.activeObjectTool === 'move';
  }

  /** Wird gerade ein Strich gezeichnet? */
  public isDrawing(): boolean {
    return this.activePointerId !== null;
  }

  public getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  public render(): void {
    const state = this.currentState;
    if (!state || state.mode !== 'edit') return;

    const camera = this.getCamera();
    const view = this.describeView(camera, state);
    if (!this.needsRedraw && view === this.drawnView) return;
    this.needsRedraw = false;
    this.drawnView = view;

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    if (state.editTab === 'tree') {
      this.renderTreeSketchMode(ctx, camera, state);
    } else if (state.editTab === 'objects') {
      this.renderObjectBlueprintMode(ctx, camera, state);
    } else if (state.editTab === 'terrain') {
      this.renderTerrainMode(ctx, camera);
    } else {
      this.renderSkyEditMode(ctx, state);
    }
  }

  /** Alles, was sich ohne eigenen Aufruf ändern kann: Kameraposition, schwebende Wolken, besetzte Äste */
  private describeView(camera: THREE.Camera, state: AppStateSnapshot): string {
    let moving = '';
    if (state.editTab === 'sky' && state.skyTool === 'erase') {
      moving = String(performance.now());
    } else if (state.editTab === 'objects') {
      moving = (this.currentSkeleton?.perchPoints ?? []).map((p) => (p.occupiedBy ? 1 : 0)).join('');
      moving += JSON.stringify(this.callbacks.getSelectionMark());
    } else if (state.editTab === 'terrain') {
      moving = this.callbacks.getTerrainGuideKey();
    }
    return [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements, moving].join();
  }

  private renderTreeSketchMode(
    ctx: CanvasRenderingContext2D,
    camera: THREE.Camera,
    state: AppStateSnapshot
  ): void {
    // Subtile Bodenlinie bei y = 0 zeichnen
    const leftGround = projectWorldToScreen(new THREE.Vector3(-6, 0, 0), camera, this.width, this.height);
    const rightGround = projectWorldToScreen(new THREE.Vector3(6, 0, 0), camera, this.width, this.height);

    ctx.save();
    ctx.strokeStyle = 'rgba(130, 224, 185, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(leftGround.x, leftGround.y);
    ctx.lineTo(rightGround.x, rightGround.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Vorhandene Kronen-Skizzen zeichnen
    for (const stroke of this.currentSketch.canopyStrokes) {
      this.drawTreePolyline(ctx, stroke, camera, '#68f0b8', 'rgba(72, 214, 156, 0.16)', 3.2, true);
    }

    // Vorhandene Stamm-Skizzen zeichnen
    for (const stroke of this.currentSketch.trunkStrokes) {
      this.drawTreePolyline(ctx, stroke, camera, '#f6be72', null, 5.5, false);
    }

    // Aktiver Strich live
    if (this.liveTreeStroke.length > 1) {
      const isCanopy = state.treeBrush === 'canopy';
      this.drawTreePolyline(
        ctx,
        this.liveTreeStroke,
        camera,
        isCanopy ? '#98ffda' : '#ffd891',
        isCanopy ? 'rgba(120, 255, 200, 0.22)' : null,
        isCanopy ? 4 : 6.5,
        isCanopy
      );
    }
    ctx.restore();
  }

  private renderObjectBlueprintMode(
    ctx: CanvasRenderingContext2D,
    camera: THREE.Camera,
    state: AppStateSnapshot
  ): void {
    if (!this.currentSkeleton) return;

    ctx.save();
    // 2D-Projektion des echten 3D-Astskeletts als leuchtende Orientierung zeichnen.
    // Am Wasser spielen die Äste keine Rolle, und am Stamm verdeckten sie Türen und Fenster
    const segments = state.objectView === 'tree' ? this.currentSkeleton.segments : [];
    for (const seg of segments) {
      const a = projectWorldToScreen(seg.start, camera, this.width, this.height);
      const b = projectWorldToScreen(seg.end, camera, this.width, this.height);

      ctx.strokeStyle = seg.isTrunk
        ? 'rgba(248, 202, 134, 0.62)'
        : 'rgba(148, 238, 212, 0.48)';
      ctx.lineWidth = Math.max(1.2, (seg.radiusStart + seg.radiusEnd) * 7.5);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Bei Eule, Spatzen & Eichhörnchen die verfügbaren Ast-Sitzpunkte sanft hervorheben
    const mark = this.callbacks.getSelectionMark();
    if (
      mark?.showPerches ||
      state.activeObjectTool === 'owl' ||
      state.activeObjectTool === 'sparrow' ||
      state.activeObjectTool === 'squirrel'
    ) {
      for (const perch of this.currentSkeleton.perchPoints) {
        const p = projectWorldToScreen(perch.position, camera, this.width, this.height);
        ctx.beginPath();
        ctx.arc(p.x, p.y, perch.occupiedBy ? 4.5 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = perch.occupiedBy
          ? 'rgba(255, 168, 120, 0.55)'
          : 'rgba(255, 232, 138, 0.72)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    if (mark) {
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, mark.radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 205, 110, 0.12)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(255, 214, 130, 0.95)';
      ctx.setLineDash([9, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Aktiver Zeichenstrich des Nutzers
    if (this.liveScreenStroke.length > 0) {
      const strokeColor = this.getToolStrokeColor(state.activeObjectTool);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = state.activeObjectTool === 'firefly' ? 16 : state.activeObjectTool === 'erase' ? 12 : 5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = strokeColor;
      ctx.shadowBlur = 12;

      if (this.liveScreenStroke.length === 1) {
        const p = this.liveScreenStroke[0];
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(this.liveScreenStroke[0].x, this.liveScreenStroke[0].y);
        for (let i = 1; i < this.liveScreenStroke.length; i++) {
          ctx.lineTo(this.liveScreenStroke[i].x, this.liveScreenStroke[i].y);
        }
        // Bei Steinen gezeichnete Fläche leicht halbtransparent füllen wie beim Baum-Umriss
        if (
          state.activeObjectTool === 'granite' ||
          state.activeObjectTool === 'basalt' ||
          state.activeObjectTool === 'sandstone' ||
          state.activeObjectTool === 'limestone' ||
          state.activeObjectTool === 'quartz'
        ) {
          ctx.fillStyle = strokeColor.replace(/[\d.]+\)$/, '0.24)');
          ctx.fill();
        }
        ctx.stroke();

        // Bei Rehen, Hasen, Dachs & Maulwurf Pfeilspitze am Linienende (Kopf-Richtung) anzeigen
        if (
          state.activeObjectTool === 'rabbit' ||
          state.activeObjectTool === 'badger' ||
          state.activeObjectTool === 'mole' ||
          state.activeObjectTool === 'fawn' ||
          state.activeObjectTool === 'doe' ||
          state.activeObjectTool === 'stag'
        ) {
          const start = this.liveScreenStroke[0];
          const end = this.liveScreenStroke[this.liveScreenStroke.length - 1];
          const dist = Math.hypot(end.x - start.x, end.y - start.y);
          if (dist > 14) {
            const angle = Math.atan2(end.y - start.y, end.x - start.x);
            const headLen = 14;
            ctx.beginPath();
            ctx.moveTo(end.x, end.y);
            ctx.lineTo(
              end.x - headLen * Math.cos(angle - 0.5),
              end.y - headLen * Math.sin(angle - 0.5)
            );
            ctx.moveTo(end.x, end.y);
            ctx.lineTo(
              end.x - headLen * Math.cos(angle + 0.5),
              end.y - headLen * Math.sin(angle + 0.5)
            );
            ctx.stroke();
          }
        }
      }
    }

    ctx.restore();
  }

  /** Zeigt Höhenlinien, den gesperrten Platz um den Baum und den Bereich, den der Pinsel gerade erfasst */
  private renderTerrainMode(ctx: CanvasRenderingContext2D, camera: THREE.Camera): void {
    const { contours, protectedArea, brush } = this.callbacks.getTerrainGuide();
    const project = (p: THREE.Vector3): ScreenPoint =>
      projectWorldToScreen(p, camera, this.width, this.height);
    const traceOutline = (points: THREE.Vector3[]): void => {
      this.traceLine(ctx, points.map(project));
      ctx.closePath();
    };

    ctx.save();
    ctx.lineWidth = 1.4;
    for (const [raised, color] of [
      [true, 'rgba(255, 232, 170, 0.55)'],
      [false, 'rgba(130, 205, 255, 0.65)']
    ] as const) {
      ctx.beginPath();
      for (const { from, to, isRaised } of contours) {
        if (isRaised !== raised) continue;
        const start = project(from);
        const end = project(to);
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
      }
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    if (protectedArea.length > 0) {
      traceOutline(protectedArea);
      ctx.fillStyle = 'rgba(255, 196, 110, 0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 206, 128, 0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (brush) {
      traceOutline(brush.outline);
      ctx.fillStyle = brush.isLocked ? 'rgba(255, 102, 102, 0.14)' : 'rgba(160, 255, 214, 0.14)';
      ctx.fill();
      ctx.strokeStyle = brush.isLocked ? 'rgba(255, 122, 112, 0.95)' : 'rgba(190, 255, 226, 0.95)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderSkyEditMode(ctx: CanvasRenderingContext2D, state: AppStateSnapshot): void {
    if (!canDrawInSky(state)) return;
    ctx.save();
    if (state.skyTool === 'erase') {
      if (state.skyCategory === 'clouds' || state.skyCategory === 'effects') {
        this.renderSkyEraser(ctx);
      }
      ctx.restore();
      return;
    }
    // Sanfter Hinweis-Rahmen im Himmelsbereich
    if (
      (state.skyTool === 'clouds' || state.skyTool === 'storm' || state.skyTool === 'mist') &&
      this.liveScreenStroke.length > 1
    ) {
      const isMist = state.skyTool === 'mist';
      const isStorm = state.skyTool === 'storm';
      ctx.strokeStyle = isMist
        ? 'rgba(195, 232, 255, 0.42)'
        : isStorm
          ? 'rgba(66, 78, 102, 0.86)'
          : 'rgba(240, 248, 255, 0.75)';
      ctx.lineWidth = isMist ? 32 : isStorm ? 26 : 22;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = isMist
        ? 'rgba(160, 224, 255, 0.75)'
        : isStorm
          ? 'rgba(130, 185, 255, 0.85)'
          : 'rgba(180, 220, 255, 0.8)';
      ctx.shadowBlur = isMist ? 26 : 18;
      ctx.beginPath();
      ctx.moveTo(this.liveScreenStroke[0].x, this.liveScreenStroke[0].y);
      for (let i = 1; i < this.liveScreenStroke.length; i++) {
        ctx.lineTo(this.liveScreenStroke[i].x, this.liveScreenStroke[i].y);
      }
      ctx.stroke();
    } else if (state.skyTool === 'rainbow' && this.liveScreenStroke.length > 1) {
      const start = this.liveScreenStroke[0];
      const end = this.liveScreenStroke[this.liveScreenStroke.length - 1];
      let minY = Math.min(start.y, end.y);
      for (const p of this.liveScreenStroke) {
        if (p.y < minY) minY = p.y;
      }
      const spanX = Math.abs(end.x - start.x);
      const peakY = Math.min(minY, (start.y + end.y) * 0.5 - Math.max(60, spanX * 0.35));
      const midX = (start.x + end.x) * 0.5;
      const grad = ctx.createLinearGradient(midX, peakY - 12, midX, peakY + 18);
      grad.addColorStop(0, 'rgba(255, 86, 86, 0.78)');
      grad.addColorStop(0.25, 'rgba(255, 224, 72, 0.78)');
      grad.addColorStop(0.55, 'rgba(72, 232, 134, 0.78)');
      grad.addColorStop(0.8, 'rgba(72, 158, 255, 0.78)');
      grad.addColorStop(1, 'rgba(164, 92, 255, 0.78)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.quadraticCurveTo(midX, peakY * 2 - (start.y + end.y) * 0.5, end.x, end.y);
      ctx.stroke();
    } else if (state.skyTool === 'aurora' && this.liveScreenStroke.length > 1) {
      const pal = AURORA_PALETTES[state.auroraPalette] ?? AURORA_PALETTES.emerald;
      ctx.strokeStyle = pal.previewCss;
      ctx.lineWidth = 20;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = pal.previewCss;
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.moveTo(this.liveScreenStroke[0].x, this.liveScreenStroke[0].y);
      for (let i = 1; i < this.liveScreenStroke.length; i++) {
        ctx.lineTo(this.liveScreenStroke[i].x, this.liveScreenStroke[i].y);
      }
      ctx.stroke();
    } else if (state.skyTool === 'celestial' && this.liveScreenStroke.length > 0) {
      const last = this.liveScreenStroke[this.liveScreenStroke.length - 1];
      ctx.strokeStyle = state.sky.body === 'sun' ? 'rgba(255, 228, 130, 0.9)' : 'rgba(198, 226, 255, 0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(last.x, last.y, 24, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Zeigt beim Radieren, was sich am Himmel entfernen lässt: Nebel und Nordlichter sind tagsüber
   * kaum zu erkennen. Was der aktuelle Strich trifft, leuchtet kräftig rot.
   */
  private renderSkyEraser(ctx: CanvasRenderingContext2D): void {
    const camera = this.getCamera();
    const paths = this.callbacks.getSkyElementPaths();
    const hits = pickSkyElements(this.liveScreenStroke, paths, camera, this.width, this.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const path of paths) {
      const isHit = hits.has(path);
      ctx.strokeStyle = isHit ? 'rgba(255, 84, 84, 0.95)' : 'rgba(255, 138, 128, 0.8)';
      ctx.lineWidth = isHit ? 7 : 3;
      ctx.setLineDash(isHit ? [] : [2, 9]);
      for (const run of projectSkyPath(path, camera, this.width, this.height)) {
        this.traceLine(ctx, run);
        ctx.stroke();
      }
    }

    ctx.setLineDash([]);
    ctx.strokeStyle = this.getToolStrokeColor('erase');
    ctx.lineWidth = 12;
    if (this.liveScreenStroke.length > 0) {
      this.traceLine(ctx, this.liveScreenStroke);
      ctx.stroke();
    }
  }

  private traceLine(ctx: CanvasRenderingContext2D, pts: ScreenPoint[]): void {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    // Ein einzelner Punkt bekommt eine Linie der Länge null und wird dadurch als runder Tupfer sichtbar
    for (const p of pts.length > 1 ? pts.slice(1) : pts) ctx.lineTo(p.x, p.y);
  }

  private drawTreePolyline(
    ctx: CanvasRenderingContext2D,
    pts: Point2D[],
    camera: THREE.Camera,
    strokeColor: string,
    fillColor: string | null,
    lineWidth: number,
    closeGlow: boolean
  ): void {
    if (pts.length < 2) return;
    const projected = pts.map((p) =>
      projectWorldToScreen(new THREE.Vector3(p.x, p.y, 0), camera, this.width, this.height)
    );

    ctx.beginPath();
    ctx.moveTo(projected[0].x, projected[0].y);
    for (let i = 1; i < projected.length; i++) {
      ctx.lineTo(projected[i].x, projected[i].y);
    }

    if (fillColor && projected.length >= 4) {
      ctx.fillStyle = fillColor;
      ctx.fill();
    }

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (closeGlow) {
      ctx.shadowColor = strokeColor;
      ctx.shadowBlur = 10;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  private getToolStrokeColor(toolId: string): string {
    switch (toolId) {
      case 'liana':
        return 'rgba(92, 232, 136, 0.85)';
      case 'ivy':
        return 'rgba(62, 194, 96, 0.92)';
      case 'moss':
        return 'rgba(128, 240, 112, 0.82)';
      case 'mushroom':
        return 'rgba(255, 118, 128, 0.88)';
      case 'chanterelle':
        return 'rgba(255, 204, 72, 0.88)';
      case 'porcini':
        return 'rgba(196, 134, 88, 0.88)';
      case 'tree-mushroom':
        return 'rgba(242, 178, 108, 0.88)';
      case 'bluebell':
        return 'rgba(136, 154, 255, 0.88)';
      case 'sunflower':
        return 'rgba(255, 214, 64, 0.9)';
      case 'tulip':
        return 'rgba(255, 128, 186, 0.88)';
      case 'daisy':
        return 'rgba(248, 252, 255, 0.9)';
      case 'granite':
        return 'rgba(165, 178, 186, 0.9)';
      case 'basalt':
        return 'rgba(110, 124, 140, 0.92)';
      case 'sandstone':
        return 'rgba(226, 168, 108, 0.9)';
      case 'limestone':
        return 'rgba(232, 226, 212, 0.92)';
      case 'quartz':
        return 'rgba(210, 236, 255, 0.92)';
      case 'owl':
        return 'rgba(255, 214, 112, 0.9)';
      case 'sparrow':
        return 'rgba(164, 220, 255, 0.9)';
      case 'squirrel':
        return 'rgba(240, 136, 72, 0.92)';
      case 'rabbit':
        return 'rgba(235, 206, 174, 0.94)';
      case 'badger':
        return 'rgba(220, 226, 234, 0.94)';
      case 'mole':
        return 'rgba(182, 134, 96, 0.94)';
      case 'fawn':
      case 'doe':
      case 'stag':
        return 'rgba(224, 154, 96, 0.92)';
      case 'firefly':
        return 'rgba(250, 240, 118, 0.45)';
      case 'gnome-door':
      case 'gnome-window':
        return 'rgba(255, 196, 112, 0.9)';
      case 'erase':
        return 'rgba(255, 102, 102, 0.65)';
      default:
        return 'rgba(140, 230, 255, 0.85)';
    }
  }

  private capturePointer(pointerId: number): void {
    try {
      this.canvas.setPointerCapture(pointerId);
    } catch {
      // Ignorieren, falls synthetisches Event im Test ohne PointerCapture
    }
  }

  private bindPointerEvents(): void {
    const getLocalPos = (e: PointerEvent): ScreenPoint => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      const state = this.currentState;
      if (!state || state.mode !== 'edit') return;
      if (this.isMoveTool()) {
        e.preventDefault();
        this.capturePointer(e.pointerId);
        this.callbacks.onMoveToolPointer('down', e.pointerId, getLocalPos(e));
        return;
      }
      if (this.activePointerId !== null) return;

      e.preventDefault();
      this.activePointerId = e.pointerId;
      this.capturePointer(e.pointerId);

      const pt = getLocalPos(e);
      this.needsRedraw = true;
      this.liveScreenStroke = [pt];

      if (state.editTab === 'tree') {
        const treePt = screenToTree2D(pt, this.getCamera(), this.width, this.height);
        this.liveTreeStroke = treePt ? [treePt] : [];
      } else if (state.editTab === 'terrain') {
        this.callbacks.onTerrainPointer('down', pt);
      } else if (
        state.editTab === 'sky' &&
        state.skyCategory === 'celestial' &&
        state.skyTool === 'celestial'
      ) {
        this.callbacks.onSkyCelestialDrag(pt, false);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const state = this.currentState;
      if (this.isMoveTool()) {
        e.preventDefault();
        this.callbacks.onMoveToolPointer('move', e.pointerId, getLocalPos(e));
        return;
      }
      if (state?.mode === 'edit' && state.editTab === 'terrain') {
        // Mit der Maus ist der Pinsel auch ohne gedrückte Taste zu sehen
        if ((this.activePointerId ?? e.pointerId) !== e.pointerId) return;
        e.preventDefault();
        this.callbacks.onTerrainPointer('move', getLocalPos(e));
        return;
      }
      if (!state || state.mode !== 'edit' || this.activePointerId !== e.pointerId) return;

      e.preventDefault();
      const pt = getLocalPos(e);
      const prev = this.liveScreenStroke[this.liveScreenStroke.length - 1];
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 4) {
        this.needsRedraw = true;
        this.liveScreenStroke.push(pt);

        if (state.editTab === 'tree') {
          const treePt = screenToTree2D(pt, this.getCamera(), this.width, this.height);
          if (treePt) this.liveTreeStroke.push(treePt);
        } else if (
          state.editTab === 'sky' &&
          state.skyCategory === 'celestial' &&
          state.skyTool === 'celestial'
        ) {
          this.callbacks.onSkyCelestialDrag(pt, false);
        }
      }
    });

    const finishStroke = (e: PointerEvent) => {
      const state = this.currentState;
      if (this.isMoveTool()) {
        const phase = e.type === 'pointercancel' ? 'cancel' : 'up';
        this.callbacks.onMoveToolPointer(phase, e.pointerId, getLocalPos(e));
        return;
      }
      if (!state || this.activePointerId !== e.pointerId) return;

      this.activePointerId = null;
      this.needsRedraw = true;
      const screenStroke = [...this.liveScreenStroke];
      const treeStroke = [...this.liveTreeStroke];
      this.liveScreenStroke = [];
      this.liveTreeStroke = [];

      if (screenStroke.length === 0) return;

      if (state.editTab === 'terrain') {
        this.callbacks.onTerrainPointer('up', getLocalPos(e));
        if (e.pointerType !== 'mouse') this.callbacks.onTerrainPointer('leave', getLocalPos(e));
      } else if (state.editTab === 'tree') {
        if (treeStroke.length >= 2) {
          this.callbacks.onTreeStrokeComplete(state.treeBrush, treeStroke);
        }
      } else if (state.editTab === 'objects') {
        this.callbacks.onObjectStrokeComplete(state.activeObjectTool, screenStroke);
      } else if (state.editTab === 'sky') {
        if (!canDrawInSky(state)) return;
        if (state.skyTool === 'celestial') {
          this.callbacks.onSkyCelestialDrag(screenStroke[screenStroke.length - 1], true);
        } else if (state.skyTool === 'clouds') {
          this.callbacks.onSkyCloudStrokeComplete(screenStroke);
        } else if (state.skyTool === 'storm') {
          this.callbacks.onSkyStormCloudStrokeComplete(screenStroke);
        } else if (state.skyTool === 'mist') {
          this.callbacks.onSkyMistStrokeComplete(screenStroke);
        } else if (state.skyTool === 'rainbow') {
          this.callbacks.onSkyRainbowStrokeComplete(screenStroke);
        } else if (state.skyTool === 'aurora') {
          this.callbacks.onSkyAuroraStrokeComplete(screenStroke);
        } else if (state.skyTool === 'erase') {
          this.callbacks.onSkyEraseStrokeComplete(screenStroke);
        }
      }
    };

    this.canvas.addEventListener('pointerup', finishStroke);
    this.canvas.addEventListener('pointercancel', finishStroke);
    this.canvas.addEventListener('pointerleave', (e) => {
      if (this.currentState?.editTab !== 'terrain' || this.activePointerId !== null) return;
      this.callbacks.onTerrainPointer('leave', getLocalPos(e));
    });
  }
}
