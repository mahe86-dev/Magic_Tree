import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FrameGovernor } from './FrameGovernor';
import { PanGate } from './PanGate';
import { PostProcessing } from './PostProcessing';
import { getCenteredPosition, getMinDistance, isViewShifted, limitView, TREE_CENTER } from './viewLimits';

export interface CameraTargetState {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

/** Blick im Edit-Modus: auf den Baum, hoch in den Himmel, auf Baum und Boden oder von oben aufs Gelände */
export type EditView = 'tree' | 'trunk' | 'sky' | 'landscape' | 'terrain';

/** Fester Blick für die Vorschaubilder, damit alle Bäume in der Galerie gleich groß wirken */
const PORTRAIT_POSITION = new THREE.Vector3(2.6, 5, 17);
const PORTRAIT_TARGET = new THREE.Vector3(0, 4.1, 0);
const PORTRAIT_FOV = 38;

const VIEW_FOV = 45;
const START_POSITION = new THREE.Vector3(3.5, 5.4, 16.5);
/** Aus dieser Entfernung ist der ganze Baum zu sehen */
const START_DISTANCE = START_POSITION.distanceTo(TREE_CENTER);

/**
 * Verwaltet WebGL-Renderer, Szene, Kamera, OrbitControls sowie die weiche
 * Überblendung zwischen freier 3D-Ansicht und der 2D-Projektions-Kamera im Edit Mode.
 */
export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;
  public readonly postProcessing: PostProcessing;
  public readonly canvas: HTMLCanvasElement;

  private isEditCamera = false;
  private editAngleRad = 0;
  private editView: EditView = 'tree';
  private transitionActive = false;
  private desiredPos = new THREE.Vector3(0, 5.2, 16.5);
  private desiredTarget = new THREE.Vector3(0, 4.3, 0);
  private desiredFov = VIEW_FOV;

  private savedViewPos = START_POSITION.clone();
  private savedViewTarget = TREE_CENTER.clone();
  private getGroundHeight: (x: number, z: number) => number = () => -0.4;
  private readonly panGate = new PanGate();

  private readonly maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  private readonly frameGovernor = new FrameGovernor(() => this.resize());
  /** Auf Handys genügt es, die Schatten in jedem zweiten Bild neu zu zeichnen: Nur Tiere & Blumen bewegen sich. */
  private readonly shadowInterval = window.matchMedia('(pointer: coarse)').matches ? 2 : 1;
  private frameCount = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x111a2e, 0.014);

    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(VIEW_FOV, width / Math.max(1, height), 0.1, 320);
    this.camera.position.copy(this.savedViewPos);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // Geglättet wird im Szenenbild (siehe PostProcessing); hier landet nur noch das fertige Bild
      antialias: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(this.maxPixelRatio);
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.copy(this.savedViewTarget);
    this.controls.minDistance = getMinDistance(this.savedViewPos, this.savedViewTarget);
    this.controls.maxDistance = 38;
    // Tiefe Froschperspektive zulassen (Blick hoch in Baumkrone & Wolken); Bodengrenze wird dynamisch geklemmt
    this.controls.maxPolarAngle = Math.PI * 0.68;
    this.controls.minPolarAngle = 0.15;
    this.controls.update();
    this.bindPanning();

    this.postProcessing = new PostProcessing(this.renderer, width, height);
  }

  /** Verschieben mit zwei Fingern oder der rechten Maustaste */
  private bindPanning(): void {
    // Solange die Finger nur zoomen, ist die Geschwindigkeit 0. Abschalten ginge nicht: Beim
    // Einschalten mitten in der Geste würde die Kamera springen.
    const applyGate = (e: PointerEvent): void => {
      this.controls.panSpeed = e.pointerType !== 'touch' || this.panGate.isPanning ? 1 : 0;
    };
    const { canvas, panGate } = this;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') panGate.down(e.pointerId, e.clientX, e.clientY);
      applyGate(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      panGate.move(e.pointerId, e.clientX, e.clientY);
      applyGate(e);
    });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      canvas.addEventListener(type, (e) => panGate.up(e.pointerId));
    }

    // Endet das Schieben über einem Knopf, öffnete sich dort sonst das Menü des Browsers
    let startedOnCanvas = false;
    window.addEventListener('pointerdown', (e) => (startedOnCanvas = e.target === canvas), true);
    window.addEventListener('contextmenu', (e) => {
      if (startedOnCanvas) e.preventDefault();
    });
  }

  /** Hat man die Kamera von der Baummitte weggeschoben? */
  public isViewShifted(): boolean {
    return !this.isEditCamera && isViewShifted(this.transitionActive ? this.desiredTarget : this.controls.target);
  }

  /** Gleitet zurück zur Baummitte; die Blickrichtung bleibt */
  public centerView(): void {
    if (this.isEditCamera) return;
    this.stopMotion();
    this.controls.enabled = false;
    this.desiredPos.copy(getCenteredPosition(this.camera.position, this.controls.target, START_DISTANCE));
    this.desiredTarget.copy(TREE_CENTER);
    limitView(this.desiredPos, this.desiredTarget, this.getGroundHeight);
    this.desiredFov = VIEW_FOV;
    this.transitionActive = true;
  }

  /** Beendet das Nachgleiten der Steuerung, sonst liefe es nach einer Überblendung weiter */
  private stopMotion(): void {
    const position = this.camera.position.clone();
    const target = this.controls.target.clone();
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.camera.position.copy(position);
    this.controls.target.copy(target);
  }

  public setGroundHeightProvider(fn: (x: number, z: number) => number): void {
    this.getGroundHeight = fn;
  }

  public enterEditMode(angleDeg: number, view: EditView): void {
    if (!this.isEditCamera) {
      this.stopMotion();
      // Mitten in einer Überblendung zählt deren Ziel, nicht der Zwischenstand
      this.savedViewPos.copy(this.transitionActive ? this.desiredPos : this.camera.position);
      this.savedViewTarget.copy(this.transitionActive ? this.desiredTarget : this.controls.target);
    }
    this.isEditCamera = true;
    this.controls.enabled = false;
    this.updateEditCamera(angleDeg, view);
  }

  public updateEditCamera(angleDeg: number, view: EditView): void {
    this.editAngleRad = THREE.MathUtils.degToRad(angleDeg);
    this.editView = view;
    if (!this.isEditCamera) return;

    // Im 2D-Edit-Mode nutzen wir ein schmaleres FOV (weniger Perspektiv-Verzerrung = saubere 2D-Projektion).
    // Für den Himmels-Tab zoomen wir etwas heraus und blicken leicht höher, damit viel Himmel sichtbar ist.
    const aspect = this.camera.aspect || 1;
    const portraitBoost = aspect < 0.85 ? 1.32 : aspect < 1.1 ? 1.12 : 1.0;

    if (view === 'sky') {
      // Weiter Blick nach oben in den Himmel, damit Wolken & Sonne/Mond bis hoch über den Baum malbar sind
      const dist = 24 * portraitBoost;
      this.desiredFov = 64;
      this.desiredTarget.set(0, 11.2, 0);
      this.desiredPos.set(
        Math.sin(this.editAngleRad) * dist,
        3.6,
        Math.cos(this.editAngleRad) * dist
      );
    } else if (view === 'landscape') {
      // Baum und Waldboden sollen oberhalb des Werkzeug-Docks zu sehen sein. Hier wird nichts
      // gezeichnet, deshalb darf die Kamera nah heran: Von weiter weg nimmt der Dunst die Farben.
      const dist = aspect < 0.85 ? 26.5 : 24;
      this.desiredFov = 40;
      this.desiredTarget.set(0, 2.3, 0);
      this.desiredPos.set(
        Math.sin(this.editAngleRad) * dist,
        5,
        Math.cos(this.editAngleRad) * dist
      );
    } else if (view === 'terrain') {
      // Schräg von oben, damit auch Mulden und der Boden hinter dem Baum zu erreichen sind
      const dist = 27 * portraitBoost;
      const elevation = THREE.MathUtils.degToRad(47);
      const front = new THREE.Vector3(Math.sin(this.editAngleRad), 0, Math.cos(this.editAngleRad));
      this.desiredFov = 40;
      // Unten verdeckt das Werkzeug-Dock den Boden: Der Baum rückt dafür etwas nach oben
      this.desiredTarget.copy(front).multiplyScalar(aspect < 0.85 ? 3.2 : 1.6);
      this.desiredPos
        .copy(this.desiredTarget)
        .addScaledVector(front, Math.cos(elevation) * dist)
        .setY(Math.sin(elevation) * dist);
    } else if (view === 'trunk') {
      // Nah am Stamm und so, dass sein Fuß über dem Werkzeug-Dock zu sehen ist: Dort steht die Tür
      const dist = aspect < 0.85 ? 20.5 : 17.4;
      this.desiredFov = 24;
      this.desiredTarget.set(0, 1.2, 0);
      this.desiredPos.set(
        Math.sin(this.editAngleRad) * dist,
        4.2,
        Math.cos(this.editAngleRad) * dist
      );
    } else {
      const dist = 29 * portraitBoost;
      this.desiredFov = 24;
      this.desiredTarget.set(0, 4.35, 0);
      this.desiredPos.set(
        Math.sin(this.editAngleRad) * dist,
        4.35,
        Math.cos(this.editAngleRad) * dist
      );
    }
    this.transitionActive = true;
  }

  public exitEditMode(): void {
    if (!this.isEditCamera) return;
    this.isEditCamera = false;
    this.desiredPos.copy(this.savedViewPos);
    this.desiredTarget.copy(this.savedViewTarget);
    this.desiredFov = VIEW_FOV;
    this.transitionActive = true;
  }

  public getEditAngleRad(): number {
    return this.editAngleRad;
  }

  public isSkyEditView(): boolean {
    return this.isEditCamera && this.editView === 'sky';
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    const width = parent ? parent.clientWidth : window.innerWidth;
    const height = parent ? parent.clientHeight : window.innerHeight;
    if (width <= 0 || height <= 0) return;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const pixelRatio = Math.min(
      this.maxPixelRatio,
      Math.max(0.75, this.maxPixelRatio * this.frameGovernor.resolutionScale)
    );
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.postProcessing.resize(width, height, pixelRatio);

    if (this.isEditCamera) {
      this.updateEditCamera(THREE.MathUtils.radToDeg(this.editAngleRad), this.editView);
    }
  }

  public update(dt: number): void {
    if (this.transitionActive) {
      const lerpFactor = 1 - Math.exp(-8.5 * Math.min(dt, 0.05));
      this.camera.position.lerp(this.desiredPos, lerpFactor);
      this.controls.target.lerp(this.desiredTarget, lerpFactor);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.desiredFov, lerpFactor);
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(this.controls.target);

      const posDist = this.camera.position.distanceTo(this.desiredPos);
      const tgtDist = this.controls.target.distanceTo(this.desiredTarget);
      const fovDiff = Math.abs(this.camera.fov - this.desiredFov);

      if (posDist < 0.03 && tgtDist < 0.03 && fovDiff < 0.08) {
        this.camera.position.copy(this.desiredPos);
        this.controls.target.copy(this.desiredTarget);
        this.camera.fov = this.desiredFov;
        this.camera.updateProjectionMatrix();
        this.camera.lookAt(this.controls.target);
        this.transitionActive = false;
        if (!this.isEditCamera) {
          this.controls.enabled = true;
          this.controls.update();
        }
      }
    } else if (!this.isEditCamera) {
      this.controls.minDistance = getMinDistance(this.camera.position, this.controls.target);
      this.controls.update();
      if (limitView(this.camera.position, this.controls.target, this.getGroundHeight)) {
        this.camera.lookAt(this.controls.target);
      }
    } else {
      this.camera.lookAt(this.controls.target);
    }
  }

  /** Meldet die Dauer des letzten Bildes; auf langsamen Geräten sinkt daraufhin die Auflösung. */
  public reportFrameTime(frameMs: number): void {
    this.frameGovernor.frame(frameMs);
  }

  public render(): void {
    this.renderer.shadowMap.needsUpdate = this.frameCount++ % this.shadowInterval === 0;
    this.postProcessing.render(this.renderer, this.scene, this.camera);
  }

  public captureScreenshotDataUrl(): string {
    this.render();
    return this.canvas.toDataURL('image/png');
  }

  /** Quadratisches Vorschaubild des Baums, egal wohin die Kamera gerade blickt */
  public capturePortrait(size: number): string {
    const { width, height } = this.canvas;
    const { aspect } = this.camera;
    const camera = new THREE.PerspectiveCamera(PORTRAIT_FOV, aspect, 0.1, 320);
    if (aspect < 1) {
      // Im Hochformat begrenzt die Breite das Quadrat, der Blickwinkel gilt aber für die Höhe
      const halfFov = THREE.MathUtils.degToRad(PORTRAIT_FOV / 2);
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfFov) / aspect));
      camera.updateProjectionMatrix();
    }
    camera.position.copy(PORTRAIT_POSITION);
    camera.lookAt(PORTRAIT_TARGET);
    camera.updateMatrixWorld();

    this.renderer.shadowMap.needsUpdate = true;
    this.postProcessing.render(this.renderer, this.scene, camera);

    const image = document.createElement('canvas');
    image.width = size;
    image.height = size;
    const ctx = image.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const side = Math.min(width, height);
    ctx.drawImage(this.canvas, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);

    // Noch vor dem nächsten Bildaufbau wieder die normale Ansicht zeichnen, sonst blitzt das Porträt auf
    this.render();
    return image.toDataURL('image/jpeg', 0.82);
  }
}
