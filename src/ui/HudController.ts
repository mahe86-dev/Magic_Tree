import type {
  AppStateSnapshot,
  AuroraPaletteId,
  BaukastenFilterCategory,
  EditTab,
  SkyBodyType,
  SkyCategory,
  SkyMood,
  SkyTool,
  TerrainBrushSize,
  TreeBrushMode,
  WeatherType
} from '../core/AppState';
import { AURORA_PALETTE_LIST } from '../environment/AuroraSystem';
import type { GroundTool } from '../environment/GroundClearing';
import type { ObjectRegistry } from '../objects/ObjectRegistry';
import { SPECIES_CONFIGS, SPECIES_LIST } from '../tree/species';
import type { FoliageStyle, Season, TreeSpeciesId } from '../tree/types';
import { createButton } from './modal';

export interface HudActions {
  onToggleMode: (mode: 'view' | 'edit') => void;
  onCenterView: () => void;
  onOpenGallery: () => void;
  onSelectEditTab: (tab: EditTab) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSelectSpecies: (species: TreeSpeciesId) => void;
  onSelectFoliageStyle: (style: FoliageStyle) => void;
  onSelectTreeBrush: (brush: TreeBrushMode) => void;
  onClearSketch: () => void;
  onLoadPresetSketch: () => void;
  onGenerateTree: (newSeed: boolean) => void;
  onSelectObjectCategory: (category: BaukastenFilterCategory) => void;
  onSelectObjectTool: (toolId: string) => void;
  onSetEditAngle: (angleDeg: number) => void;
  onClearObjectsInActiveCategory: () => void;
  onSelectTerrainTool: (tool: GroundTool) => void;
  onSelectTerrainBrushSize: (size: TerrainBrushSize) => void;
  onResetTerrain: () => void;
  onSelectSkyCategory: (category: SkyCategory) => void;
  onSelectSkyTool: (tool: SkyTool) => void;
  onSelectSkyBody: (body: SkyBodyType) => void;
  onSelectSkyMood: (mood: SkyMood) => void;
  onSelectWeather: (weather: WeatherType) => void;
  onSelectSeason: (season: Season) => void;
  onSelectAuroraPalette: (palette: AuroraPaletteId) => void;
  onClearClouds: () => void;
  onClearStormClouds: () => void;
  onClearMist: () => void;
  onClearRainbows: () => void;
  onClearAuroras: () => void;
  onSetWindStrength: (value: number) => void;
  onSetSoundVolume: (value: number) => void;
  onToggleMute: () => void;
  onQuickToggleDayNight: () => void;
  onTakeScreenshot: () => void;
  onExportJson: () => void;
  onImportJson: (jsonText: string) => void;
}

const MOOD_OPTIONS: Array<{ id: SkyMood; label: string; icon: string }> = [
  { id: 'moonlit', label: 'Mondnacht', icon: '🌙' },
  { id: 'twilight', label: 'Dämmerung', icon: '🌅' },
  { id: 'dawn', label: 'Morgenlicht', icon: '🌤️' },
  { id: 'day', label: 'Märchen-Tag', icon: '☀️' }
];

const SEASON_OPTIONS: Array<{ id: Season; label: string; icon: string }> = [
  { id: 'spring', label: 'Frühling', icon: '🌸' },
  { id: 'summer', label: 'Sommer', icon: '🌻' },
  { id: 'autumn', label: 'Herbst', icon: '🍂' },
  { id: 'winter', label: 'Winter', icon: '⛄' }
];

const WEATHER_OPTIONS: Array<{ id: WeatherType; label: string; icon: string }> = [
  { id: 'none', label: 'Klar', icon: '✨' },
  { id: 'rain', label: 'Regen', icon: '🌧️' },
  { id: 'snow', label: 'Schnee', icon: '❄️' }
];

const EDIT_TABS: Array<{ id: EditTab; icon: string; label: string }> = [
  { id: 'tree', icon: '🌳', label: 'Baum' },
  { id: 'objects', icon: '✨', label: 'Baukasten' },
  { id: 'terrain', icon: '⛰️', label: 'Gelände' },
  { id: 'sky', icon: '🌙', label: 'Himmel' }
];

const TERRAIN_TOOL_OPTIONS: Array<{ id: GroundTool; label: string; title: string }> = [
  { id: 'raise', label: '⬆️ Anheben', title: 'Hügel wachsen lassen' },
  { id: 'lower', label: '⬇️ Absenken', title: 'Mulden und Gräben formen' },
  { id: 'smooth', label: '〰️ Glätten', title: 'Kanten und Buckel weich auslaufen lassen' },
  { id: 'lake', label: '💧 See', title: 'Einen See oder Teich malen' },
  { id: 'river', label: '🌊 Fluss', title: 'Einen Fluss ziehen; er fließt zum See oder in die Richtung, in die du malst' },
  { id: 'drain', label: '🧽 Wasser weg', title: 'Seen und Flüsse wieder zuschütten' }
];

const TERRAIN_BRUSH_OPTIONS: Array<{ id: TerrainBrushSize; label: string }> = [
  { id: 'small', label: 'Klein' },
  { id: 'medium', label: 'Mittel' },
  { id: 'large', label: 'Groß' }
];

const SKY_CATEGORY_OPTIONS: Array<{ id: SkyCategory; label: string }> = [
  { id: 'celestial', label: '☀️ Himmelskörper' },
  { id: 'season', label: '🍂 Jahreszeit' },
  { id: 'mood', label: '🌅 Tageszeit' },
  { id: 'weather', label: '🌧️ Wetter' },
  { id: 'clouds', label: '☁️ Bewölkung' },
  { id: 'effects', label: '🌈 Effekte' }
];

const CATEGORY_OPTIONS: Array<{
  id: BaukastenFilterCategory;
  label: string;
  clearLabel: string;
}> = [
  { id: 'all', label: '✨ Alle', clearLabel: 'Alles leeren' },
  { id: 'animals', label: '🐾 Tiere', clearLabel: 'Tiere leeren' },
  { id: 'water', label: '🦆 Am Wasser', clearLabel: 'Wasserwelt leeren' },
  { id: 'mushrooms', label: '🍄 Pilze', clearLabel: 'Pilze leeren' },
  { id: 'plants', label: '🌿 Pflanzen', clearLabel: 'Pflanzen leeren' },
  { id: 'stones', label: '🪨 Steine', clearLabel: 'Steine leeren' },
  { id: 'magic', label: '💫 Magie', clearLabel: 'Magie leeren' }
];

/** Werte, die ein Regler laufend ändert. Sie werden in die bestehende Oberfläche eingetragen statt sie neu aufzubauen. */
type LiveKey = 'windStrength' | 'soundVolume' | 'editAngleDeg';

/**
 * Fingerabdruck von allem, was Aufbau und Beschriftung des HUD bestimmt. Bleibt er gleich, muss nichts
 * neu aufgebaut werden. Ein Neuaufbau würde den Regler ersetzen, der gerade gezogen wird.
 */
export function getHudLayoutKey(state: AppStateSnapshot): string {
  const { sky, objectCount, activeCategoryCount, treeSeed, ...rest } = state;
  const live: Record<LiveKey, null> = { windStrength: null, soundVolume: null, editAngleDeg: null };
  return JSON.stringify([
    { ...rest, ...live },
    sky.body,
    sky.mood,
    sky.season,
    sky.weather,
    objectCount > 0,
    activeCategoryCount > 0
  ]);
}

/**
 * Steuert das gesamte Desktop- & Touch-optimierte HUD.
 * Unterstützt kategorisierte Baukasten-Gruppen, kontextbezogenes Leeren sowie
 * ein frei verschieb- und einklappbares Edit-Dock.
 */
export class HudController {
  private readonly toastEl: HTMLDivElement;
  private readonly fileInput: HTMLInputElement;
  private toastTimer: number | null = null;

  // Persistente Dock-Position & Einklapp-Zustände über Re-Renders hinweg
  private dockOffsetX = 0;
  private dockOffsetY = 0;
  private dockCollapsed = false;
  /** Vom Werkzeug „Bewegen“ eingeklappt, nicht von Hand: öffnet sich beim Bereichswechsel wieder */
  private dockCollapsedForMoving = false;
  // 3D-Ansicht: auf schmalen Mobilbildschirmen standardmäßig eingeklappt für maximale Sicht!
  private viewMenuExpanded = typeof window !== 'undefined' ? window.innerWidth >= 820 : true;
  private lastState: AppStateSnapshot | null = null;

  private renderedKey = '';
  private centerBtn: HTMLButtonElement | null = null;
  private viewShifted = false;
  /** Tragen Regler-Werte in die aktuell sichtbaren Elemente ein */
  private liveUpdaters: Array<(state: AppStateSnapshot) => void> = [];
  /** Scroll-Positionen der Werkzeugleisten, damit sie beim Neuaufbau nicht an den Anfang springen */
  private readonly scrollPositions = new Map<string, number>();
  /** Zuletzt gewählter Knopf je Leiste */
  private readonly activeButtons = new Map<string, string>();

  constructor(
    private readonly root: HTMLElement,
    private readonly registry: ObjectRegistry,
    private readonly actions: HudActions
  ) {
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    this.toastEl.setAttribute('role', 'status');
    document.body.appendChild(this.toastEl);

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'application/json,.json';
    this.fileInput.className = 'hidden-input';
    this.fileInput.addEventListener('change', async () => {
      const file = this.fileInput.files?.[0];
      if (!file) return;
      const text = await file.text();
      this.actions.onImportJson(text);
      this.fileInput.value = '';
    });
    document.body.appendChild(this.fileInput);
  }

  /** Zeigt eine kurze Meldung, auf Wunsch mit einem Knopf; dann bleibt sie länger stehen. */
  public showToast(message: string, action?: { label: string; onClick: () => void }): void {
    const text = document.createElement('span');
    text.textContent = message;
    this.toastEl.replaceChildren(text);
    if (action) {
      this.toastEl.appendChild(
        this.createBtn(action.label, 'toast-action', () => {
          this.dismissToast();
          action.onClick();
        })
      );
    }
    this.toastEl.classList.toggle('has-action', action !== undefined);
    this.toastEl.classList.add('visible');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.dismissToast(), action ? 6000 : 2400);
  }

  public dismissToast(): void {
    this.toastEl.classList.remove('visible');
  }

  /** Der Knopf zurück zur Baummitte ist nur da, wenn er gebraucht wird. Wird in jedem Bild aufgerufen. */
  public setViewShifted(isShifted: boolean): void {
    if (isShifted === this.viewShifted) return;
    this.viewShifted = isShifted;
    this.centerBtn?.classList.toggle('visible', isShifted);
  }

  public render(state: AppStateSnapshot): void {
    this.lastState = state;
    const key = [
      getHudLayoutKey(state),
      window.innerWidth < 820,
      this.viewMenuExpanded,
      this.dockCollapsed,
      this.isDockMoved()
    ].join('|');

    if (key !== this.renderedKey) {
      this.renderedKey = key;
      this.liveUpdaters = [];
      this.saveScrollPositions();
      this.root.innerHTML = '';

      if (state.mode === 'view') {
        this.renderViewMode(state);
      } else {
        this.renderEditMode(state);
      }
      this.restoreScrollPositions();
    }

    for (const update of this.liveUpdaters) update(state);
  }

  private saveScrollPositions(): void {
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-scroll-key]')) {
      this.scrollPositions.set(el.dataset.scrollKey!, el.scrollLeft);
    }
  }

  private restoreScrollPositions(): void {
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-scroll-key]')) {
      el.scrollLeft = this.scrollPositions.get(el.dataset.scrollKey!) ?? 0;
      this.revealActiveButton(el);
    }
  }

  /** Holt einen neu gewählten Knopf ins Bild, etwa wenn eine Meldung das Werkzeug gewechselt hat */
  private revealActiveButton(row: HTMLElement): void {
    const active = row.querySelector<HTMLElement>('.active');
    const label = active?.textContent ?? '';
    if (label === this.activeButtons.get(row.dataset.scrollKey!)) return;
    this.activeButtons.set(row.dataset.scrollKey!, label);
    if (!active) return;
    const [inner, outer] = [active.getBoundingClientRect(), row.getBoundingClientRect()];
    if (inner.left < outer.left) row.scrollLeft += inner.left - outer.left;
    else if (inner.right > outer.right) row.scrollLeft += inner.right - outer.right;
  }

  /** Baut eine horizontal scrollbare Leiste, deren Position einen Neuaufbau übersteht. */
  private createScrollRow(className: string, scrollKey: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = className;
    row.dataset.scrollKey = scrollKey;
    return row;
  }

  private createSlider(
    key: LiveKey,
    range: { min: number; max: number; step: number },
    label: string,
    onInput: (value: number) => void
  ): HTMLInputElement {
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(range.min);
    slider.max = String(range.max);
    slider.step = String(range.step);
    slider.setAttribute('aria-label', label);
    slider.addEventListener('input', () => onInput(Number(slider.value)));
    this.liveUpdaters.push((state) => {
      const value = String(state[key]);
      if (slider.value !== value) slider.value = value;
    });
    return slider;
  }

  private createWindSlider(): HTMLInputElement {
    return this.createSlider('windStrength', { min: 0, max: 1.4, step: 0.05 }, 'Windstärke', (v) =>
      this.actions.onSetWindStrength(v)
    );
  }

  private createVolumeSlider(): HTMLInputElement {
    return this.createSlider('soundVolume', { min: 0, max: 1, step: 0.05 }, 'Lautstärke', (v) =>
      this.actions.onSetSoundVolume(v)
    );
  }

  /** Ton-Knopf, dessen Symbol der Lautstärke folgt. `levels` = [stumm, leise, laut] */
  private createMuteBtn(className: string, levels: [string, string, string]): HTMLButtonElement {
    const btn = this.createBtn('', '', () => this.actions.onToggleMute());
    btn.className = className;
    this.liveUpdaters.push(({ soundVolume }) => {
      const muted = soundVolume <= 0.005;
      btn.textContent = muted ? levels[0] : soundVolume < 0.45 ? levels[1] : levels[2];
      btn.title = muted ? 'Ton aktivieren' : 'Ton stummschalten';
      btn.setAttribute('aria-label', btn.title);
    });
    return btn;
  }

  /** Dreht relativ zum aktuellen Winkel, auch wenn der Regler seit dem letzten Aufbau bewegt wurde. */
  private createRotateBtn(text: string, deltaDeg: number): HTMLButtonElement {
    return this.createBtn(text, '', () =>
      this.actions.onSetEditAngle((this.lastState?.editAngleDeg ?? 0) + deltaDeg)
    );
  }

  private isDockMoved(): boolean {
    return Math.abs(this.dockOffsetX) > 4 || Math.abs(this.dockOffsetY) > 4;
  }

  private renderViewMode(state: AppStateSnapshot): void {
    const speciesCfg = SPECIES_CONFIGS[state.species];
    const isNarrow = window.innerWidth < 820;

    const topBar = document.createElement('div');
    topBar.className = 'hud-top-bar';

    const brand = document.createElement('div');
    brand.className = 'glass-panel brand-pill';
    brand.innerHTML = '<span class="brand-title">✨ Magic Tree</span><span class="brand-sub"></span>';
    // Den Namen vergibt der Nutzer (oder eine geladene Datei): nie als HTML einsetzen
    brand.querySelector('.brand-sub')!.textContent = `${speciesCfg.icon} ${state.treeName}`;
    topBar.appendChild(brand);

    const menuWrap = document.createElement('div');
    menuWrap.className = 'view-menu-wrap';

    if (!isNarrow && this.viewMenuExpanded) {
      // Desktop ausgeklappt: kompakte Einzelzeile mit Einklapp-Button
      const actionsPanel = document.createElement('div');
      actionsPanel.className = 'glass-panel quick-actions';

      const windWrap = document.createElement('label');
      windWrap.className = 'wind-inline';
      windWrap.title = 'Windstärke anpassen';
      windWrap.innerHTML = `<span>🍃</span>`;
      windWrap.appendChild(this.createWindSlider());
      actionsPanel.appendChild(windWrap);

      const soundWrap = document.createElement('div');
      soundWrap.className = 'wind-inline sound-inline';
      this.liveUpdaters.push(({ soundVolume }) => {
        soundWrap.title =
          soundVolume <= 0.005
            ? 'Ton ist deaktiviert (Schieberegler oder Symbol zum Aktivieren)'
            : `Lautstärke: ${Math.round(soundVolume * 100)} %`;
      });
      soundWrap.appendChild(this.createMuteBtn('sound-icon-btn', ['🔇', '🔉', '🔊']));
      soundWrap.appendChild(this.createVolumeSlider());
      actionsPanel.appendChild(soundWrap);

      const currentMood = MOOD_OPTIONS.find((m) => m.id === state.sky.mood) ?? MOOD_OPTIONS[0];
      actionsPanel.appendChild(
        this.createBtn(
          currentMood.icon,
          'icon-only',
          () => this.actions.onQuickToggleDayNight(),
          `Tageszeit wechseln (aktuell: ${currentMood.label})`
        )
      );
      actionsPanel.appendChild(
        this.createBtn('📸', 'icon-only', () => this.actions.onTakeScreenshot(), 'PNG-Screenshot speichern')
      );
      actionsPanel.appendChild(
        this.createBtn('💾 Export', '', () => this.actions.onExportJson(), 'Szene als JSON-Datei speichern')
      );
      actionsPanel.appendChild(
        this.createBtn('📂 Laden', '', () => this.fileInput.click(), 'Exportierte JSON-Szene wieder laden')
      );
      actionsPanel.appendChild(
        this.createBtn(
          '✕',
          'icon-only',
          () => {
            this.viewMenuExpanded = false;
            if (this.lastState) this.render(this.lastState);
          },
          'Menü minimieren'
        )
      );
      menuWrap.appendChild(actionsPanel);
    } else {
      // Kompakt (Mobil oder minimiert): bleibt IMMER einzeilig!
      const compactBar = document.createElement('div');
      compactBar.className = 'glass-panel view-menu-compact';

      const currentMood = MOOD_OPTIONS.find((m) => m.id === state.sky.mood) ?? MOOD_OPTIONS[0];
      compactBar.appendChild(
        this.createBtn(
          currentMood.icon,
          'icon-only',
          () => this.actions.onQuickToggleDayNight(),
          `Tageszeit wechseln (aktuell: ${currentMood.label})`
        )
      );
      compactBar.appendChild(this.createMuteBtn('btn icon-only', ['🔇', '🔊', '🔊']));
      compactBar.appendChild(
        this.createBtn(
          this.viewMenuExpanded ? '✕' : '⚙️',
          this.viewMenuExpanded ? 'icon-only active' : 'icon-only',
          () => {
            this.viewMenuExpanded = !this.viewMenuExpanded;
            if (this.lastState) this.render(this.lastState);
          },
          this.viewMenuExpanded ? 'Menü schließen' : 'Menü öffnen (Wind, Ton, Foto, Export/Laden)'
        )
      );
      menuWrap.appendChild(compactBar);

      // Auf dem Handy öffnet sich ein sauberes Dropdown-Panel statt 2 Zeilen oben
      if (isNarrow && this.viewMenuExpanded) {
        const dropdown = document.createElement('div');
        dropdown.className = 'glass-panel view-menu-dropdown';

        const windWrap = document.createElement('label');
        windWrap.className = 'wind-inline';
        windWrap.innerHTML = `<span>🍃 Wind</span>`;
        windWrap.appendChild(this.createWindSlider());
        dropdown.appendChild(windWrap);

        const soundWrap = document.createElement('div');
        soundWrap.className = 'wind-inline sound-inline';
        soundWrap.appendChild(this.createMuteBtn('sound-icon-btn', ['🔇 Ton', '🔉 Ton', '🔊 Ton']));
        soundWrap.appendChild(this.createVolumeSlider());
        dropdown.appendChild(soundWrap);

        const grid = document.createElement('div');
        grid.className = 'view-menu-btn-grid';
        grid.appendChild(
          this.createBtn('📸 Foto', '', () => this.actions.onTakeScreenshot(), 'PNG-Screenshot speichern')
        );
        grid.appendChild(
          this.createBtn(
            `${currentMood.icon} Tageszeit`,
            '',
            () => this.actions.onQuickToggleDayNight(),
            `Nächste Tageszeit (aktuell: ${currentMood.label})`
          )
        );
        grid.appendChild(
          this.createBtn('💾 Export', '', () => this.actions.onExportJson(), 'Szene als JSON speichern')
        );
        grid.appendChild(
          this.createBtn('📂 Laden', '', () => this.fileInput.click(), 'JSON-Szene laden')
        );
        dropdown.appendChild(grid);
        menuWrap.appendChild(dropdown);
      }
    }

    topBar.appendChild(menuWrap);
    this.root.appendChild(topBar);

    const bottomBar = document.createElement('div');
    bottomBar.className = 'view-bottom-bar';
    const editBtn = this.createBtn(
      '✏️ Edit Mode (2D gestalten)',
      'primary cta-edit-btn',
      () => this.actions.onToggleMode('edit')
    );
    const editWrap = document.createElement('div');
    editWrap.className = 'cta-edit-wrap';
    editWrap.appendChild(editBtn);
    this.centerBtn = this.createBtn(
      '🎯',
      'icon-only center-view-btn',
      () => this.actions.onCenterView(),
      'Kamera zurück zur Baummitte'
    );
    this.centerBtn.classList.toggle('visible', this.viewShifted);
    editWrap.appendChild(this.centerBtn);
    bottomBar.appendChild(editWrap);
    this.root.appendChild(bottomBar);
  }

  private renderEditMode(state: AppStateSnapshot): void {
    const topWrap = document.createElement('div');
    topWrap.style.display = 'flex';
    topWrap.style.flexDirection = 'column';
    topWrap.style.width = '100%';

    const topBar = document.createElement('div');
    topBar.className = 'hud-top-bar edit-top-bar';

    const tabs = this.createScrollRow('glass-panel edit-tabs', 'edit-tabs');
    for (const { id, icon, label } of EDIT_TABS) {
      const tab = this.createBtn(icon, state.editTab === id ? 'active' : '', () => {
        if (this.dockCollapsedForMoving && id !== state.editTab) this.setDockCollapsed(false);
        this.actions.onSelectEditTab(id);
      });
      // Auf schmalen Bildschirmen ist nur der aktive Bereich beschriftet, sonst passen nicht alle nebeneinander
      tab.setAttribute('aria-label', label);
      const text = document.createElement('span');
      text.className = 'tab-label';
      text.textContent = ` ${label}`;
      tab.appendChild(text);
      tabs.appendChild(tab);
    }
    topBar.appendChild(tabs);

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn primary edit-done-btn';
    doneBtn.innerHTML = '✓ Fertig<span class="desktop-only-label"> (3D ansehen)</span>';
    doneBtn.addEventListener('click', () => this.actions.onToggleMode('view'));
    topBar.appendChild(doneBtn);
    topWrap.appendChild(topBar);

    const hint = document.createElement('div');
    hint.className = 'hint-banner';
    hint.textContent = this.getActiveHint(state);
    topWrap.appendChild(hint);

    this.root.appendChild(topWrap);

    // Verschiebbares & einklappbares Werkzeug-Dock
    const dock = document.createElement('div');
    dock.className = `glass-panel edit-dock${this.dockCollapsed ? ' collapsed' : ''}`;
    this.applyDockTransform(dock);

    const header = this.createDockDragHeader(dock, state);
    dock.appendChild(header);

    if (!this.dockCollapsed) {
      if (state.editTab === 'tree') {
        this.populateTreeDock(dock, state);
      } else if (state.editTab === 'objects') {
        this.populateObjectsDock(dock, state);
      } else if (state.editTab === 'terrain') {
        this.populateTerrainDock(dock, state);
      } else {
        this.populateSkyDock(dock, state);
      }
    }

    this.root.appendChild(dock);
  }

  private createDockDragHeader(dock: HTMLElement, state: AppStateSnapshot): HTMLElement {
    const header = document.createElement('div');
    header.className = 'dock-drag-header';

    const grip = document.createElement('span');
    grip.className = 'dock-drag-grip';
    const { label } = EDIT_TABS.find(({ id }) => id === state.editTab)!;
    grip.innerHTML = `⋮⋮ ${label}<span class="desktop-only-label"> (verschieben)</span>`;
    header.appendChild(grip);

    const btns = document.createElement('div');
    btns.className = 'dock-header-btns';

    // In der Kopfzeile, damit sie in allen Bereichen und bei eingeklapptem Dock erreichbar sind
    const undoBtn = this.createBtn('↩', 'history-btn', () => this.actions.onUndo(), 'Rückgängig (Strg+Z)');
    undoBtn.setAttribute('aria-label', 'Rückgängig');
    undoBtn.disabled = !state.canUndo;
    btns.appendChild(undoBtn);
    const redoBtn = this.createBtn('↪', 'history-btn', () => this.actions.onRedo(), 'Wiederholen (Strg+Y)');
    redoBtn.setAttribute('aria-label', 'Wiederholen');
    redoBtn.disabled = !state.canRedo;
    btns.appendChild(redoBtn);

    if (this.isDockMoved()) {
      const resetPosBtn = document.createElement('button');
      resetPosBtn.type = 'button';
      resetPosBtn.className = 'dock-mini-btn';
      resetPosBtn.innerHTML = '↺<span class="desktop-only-label"> Mitte</span>';
      resetPosBtn.title = 'Panel zurück in die Mitte setzen';
      resetPosBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      resetPosBtn.addEventListener('click', () => {
        this.dockOffsetX = 0;
        this.dockOffsetY = 0;
        if (this.lastState) this.render(this.lastState);
      });
      btns.appendChild(resetPosBtn);
    }

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'dock-mini-btn';
    collapseBtn.textContent = this.dockCollapsed ? '▴ Öffnen' : '▾ Einklappen';
    collapseBtn.title = this.dockCollapsed ? 'Werkzeuge anzeigen' : 'Werkzeuge aus dem Weg klappen';
    collapseBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    collapseBtn.addEventListener('click', () => {
      this.setDockCollapsed(!this.dockCollapsed);
      if (this.lastState) this.render(this.lastState);
    });
    btns.appendChild(collapseBtn);

    header.appendChild(btns);

    // Drag-Handling für Maus & Touch
    let dragPointerId: number | null = null;
    let startClientX = 0;
    let startClientY = 0;
    let startOffsetX = 0;
    let startOffsetY = 0;

    header.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      dragPointerId = e.pointerId;
      startClientX = e.clientX;
      startClientY = e.clientY;
      startOffsetX = this.dockOffsetX;
      startOffsetY = this.dockOffsetY;
      header.classList.add('dragging');
      try {
        header.setPointerCapture(e.pointerId);
      } catch {
        // Ignorieren bei synthetischen Events
      }
    });

    header.addEventListener('pointermove', (e) => {
      if (dragPointerId !== e.pointerId) return;
      e.preventDefault();
      const dx = e.clientX - startClientX;
      const dy = e.clientY - startClientY;

      const maxX = Math.max(80, window.innerWidth * 0.45);
      const maxUp = Math.max(120, window.innerHeight - 160);
      this.dockOffsetX = Math.max(-maxX, Math.min(maxX, startOffsetX + dx));
      this.dockOffsetY = Math.max(-maxUp, Math.min(20, startOffsetY + dy));
      this.applyDockTransform(dock);
    });

    const endDrag = (e: PointerEvent) => {
      if (dragPointerId !== e.pointerId) return;
      dragPointerId = null;
      header.classList.remove('dragging');
      if (this.lastState) this.render(this.lastState);
    };

    header.addEventListener('pointerup', endDrag);
    header.addEventListener('pointercancel', endDrag);

    return header;
  }

  private setDockCollapsed(collapsed: boolean, forMoving = false): void {
    this.dockCollapsed = collapsed;
    this.dockCollapsedForMoving = collapsed && forMoving;
  }

  private applyDockTransform(dock: HTMLElement): void {
    dock.style.transform = `translate3d(${Math.round(this.dockOffsetX)}px, ${Math.round(this.dockOffsetY)}px, 0)`;
  }

  private populateTreeDock(dock: HTMLElement, state: AppStateSnapshot): void {
    const speciesRow = this.createScrollRow('dock-scroll-row', 'species');
    for (const sp of SPECIES_LIST) {
      speciesRow.appendChild(
        this.createBtn(
          `${sp.icon} ${sp.name}`,
          state.species === sp.id ? 'active' : '',
          () => this.actions.onSelectSpecies(sp.id),
          sp.shortDesc
        )
      );
    }
    dock.appendChild(speciesRow);

    const controlsRow = document.createElement('div');
    controlsRow.className = 'dock-controls-row';

    const brushes = document.createElement('div');
    brushes.className = 'dock-group';
    brushes.appendChild(
      this.createBtn(
        '🌿 Kronen-Umriss',
        state.treeBrush === 'canopy' ? 'active' : '',
        () => this.actions.onSelectTreeBrush('canopy')
      )
    );
    brushes.appendChild(
      this.createBtn(
        '🪵 Stamm & Äste',
        state.treeBrush === 'trunk' ? 'active' : '',
        () => this.actions.onSelectTreeBrush('trunk')
      )
    );
    controlsRow.appendChild(brushes);

    // Umschalter für Laub-Detailgrad (Abstrakt vs. Realistisch)
    const foliageStyleGroup = document.createElement('div');
    foliageStyleGroup.className = 'dock-group';
    foliageStyleGroup.appendChild(
      this.createBtn(
        '💎 Abstrakt',
        state.foliageStyle === 'abstract' ? 'active' : '',
        () => this.actions.onSelectFoliageStyle('abstract'),
        'Klassisches stilisiertes Low-Poly-Laub'
      )
    );
    foliageStyleGroup.appendChild(
      this.createBtn(
        '🍃 Realistisch',
        state.foliageStyle === 'realistic' ? 'active' : '',
        () => this.actions.onSelectFoliageStyle('realistic'),
        'Detailreiche 3D-Einzelblätter & feine Zweige (zum direkten Vergleich)'
      )
    );
    controlsRow.appendChild(foliageStyleGroup);

    const actions = document.createElement('div');
    actions.className = 'dock-group';
    actions.appendChild(this.createBtn('🧹 Leeren', '', () => this.actions.onClearSketch()));
    actions.appendChild(this.createBtn('💡 Beispiel', '', () => this.actions.onLoadPresetSketch()));
    actions.appendChild(
      this.createBtn('🎲 Variieren', '', () => this.actions.onGenerateTree(true), 'Neue Ast-Variation erzeugen')
    );
    actions.appendChild(
      this.createBtn('✨ Baum erzeugen', 'primary', () => this.actions.onGenerateTree(false))
    );
    actions.appendChild(
      this.createBtn(
        '🌳 Meine Bäume',
        'highlight',
        () => this.actions.onOpenGallery(),
        'Alle gespeicherten Bäume ansehen, öffnen oder einen neuen pflanzen'
      )
    );
    controlsRow.appendChild(actions);

    dock.appendChild(controlsRow);
  }

  private populateObjectsDock(dock: HTMLElement, state: AppStateSnapshot): void {
    // Zeile 1: Kategorie-Gruppierung (Alle, Tiere, Pilze, Pflanzen, Magie)
    const catRow = this.createScrollRow('category-tabs', 'object-categories');
    for (const cat of CATEGORY_OPTIONS) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `category-pill${state.objectCategory === cat.id ? ' active' : ''}`;
      pill.textContent = cat.label;
      pill.addEventListener('click', () => this.actions.onSelectObjectCategory(cat.id));
      catRow.appendChild(pill);
    }
    dock.appendChild(catRow);

    // Zeile 2: Gefilterte Baukasten-Elemente + Entfernen-Werkzeug
    const toolsRow = this.createScrollRow('dock-scroll-row', `object-tools-${state.objectCategory}`);
    const plugins =
      state.objectCategory === 'all'
        ? this.registry.getAll()
        : this.registry.getByCategory(state.objectCategory);

    toolsRow.appendChild(
      this.createBtn(
        '✋ Bewegen',
        state.activeObjectTool === 'move' ? 'active' : '',
        () => {
          // Das offene Dock verdeckt genau den Waldboden, auf dem die meisten Objekte stehen
          this.setDockCollapsed(true, true);
          this.actions.onSelectObjectTool('move');
        },
        'Platzierte Objekte verschieben, drehen, vergrößern, verdoppeln oder löschen'
      )
    );
    for (const plugin of plugins) {
      toolsRow.appendChild(
        this.createBtn(
          `${plugin.icon} ${plugin.label}`,
          state.activeObjectTool === plugin.id ? 'active' : '',
          () => this.actions.onSelectObjectTool(plugin.id),
          plugin.hint
        )
      );
    }
    toolsRow.appendChild(
      this.createBtn(
        '🧽 Entfernen',
        state.activeObjectTool === 'erase' ? 'danger active' : 'danger',
        () => this.actions.onSelectObjectTool('erase'),
        'Über platzierte Objekte streichen, um sie zu entfernen'
      )
    );
    dock.appendChild(toolsRow);

    // Zeile 3: Baum-Drehung & kategoriebezogenes Leeren
    const controlsRow = document.createElement('div');
    controlsRow.className = 'dock-controls-row';

    controlsRow.appendChild(this.createRotateGroup());

    const utilGroup = document.createElement('div');
    utilGroup.className = 'dock-group';

    const activeCatMeta =
      CATEGORY_OPTIONS.find((c) => c.id === state.objectCategory) ?? CATEGORY_OPTIONS[0];
    const clearBtn = this.createBtn(`🗑️ ${activeCatMeta.clearLabel}`, 'danger', () =>
      this.actions.onClearObjectsInActiveCategory()
    );
    clearBtn.disabled =
      state.objectCategory === 'all' ? state.objectCount === 0 : state.activeCategoryCount === 0;
    utilGroup.appendChild(clearBtn);

    controlsRow.appendChild(utilGroup);
    dock.appendChild(controlsRow);
  }

  private createRotateGroup(): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'dock-group';
    group.appendChild(this.createRotateBtn('↺ -90°', -90));
    const slider = this.createSlider(
      'editAngleDeg',
      { min: 0, max: 355, step: 5 },
      '2D-Ansicht drehen',
      (v) => this.actions.onSetEditAngle(v)
    );
    slider.className = 'angle-slider';
    group.appendChild(slider);

    const angleLabel = document.createElement('span');
    angleLabel.className = 'angle-badge';
    this.liveUpdaters.push(({ editAngleDeg }) => {
      angleLabel.textContent = `${Math.round(editAngleDeg)}°`;
    });
    group.appendChild(angleLabel);
    group.appendChild(this.createRotateBtn('+90° ↻', 90));
    return group;
  }

  private populateTerrainDock(dock: HTMLElement, state: AppStateSnapshot): void {
    const toolsRow = this.createScrollRow('dock-scroll-row', 'terrain-tools');
    for (const { id, label, title } of TERRAIN_TOOL_OPTIONS) {
      const look = state.terrainTool === id ? 'active' : '';
      toolsRow.appendChild(this.createBtn(label, look, () => this.actions.onSelectTerrainTool(id), title));
    }
    const resetBtn = this.createBtn(
      '🧹 Zurücksetzen',
      'danger',
      () => this.actions.onResetTerrain(),
      'Alle Hügel, Mulden und Gewässer entfernen'
    );
    resetBtn.disabled = !state.hasTerrain;
    toolsRow.appendChild(resetBtn);
    dock.appendChild(toolsRow);

    const controlsRow = document.createElement('div');
    controlsRow.className = 'dock-controls-row';
    const sizes = document.createElement('div');
    sizes.className = 'dock-group';
    const caption = document.createElement('span');
    caption.className = 'dock-caption';
    caption.textContent = 'Pinsel';
    sizes.appendChild(caption);
    for (const { id, label } of TERRAIN_BRUSH_OPTIONS) {
      const look = state.terrainBrushSize === id ? 'active' : '';
      sizes.appendChild(this.createBtn(label, look, () => this.actions.onSelectTerrainBrushSize(id)));
    }
    controlsRow.appendChild(sizes);
    controlsRow.appendChild(this.createRotateGroup());
    dock.appendChild(controlsRow);
  }

  private populateSkyDock(dock: HTMLElement, state: AppStateSnapshot): void {
    // Zeile 1: Klare Himmel-Kategorien (analog zum Baukasten)
    const catRow = this.createScrollRow('category-tabs', 'sky-categories');
    for (const cat of SKY_CATEGORY_OPTIONS) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `category-pill${state.skyCategory === cat.id ? ' active' : ''}`;
      pill.textContent = cat.label;
      pill.addEventListener('click', () => this.actions.onSelectSkyCategory(cat.id));
      catRow.appendChild(pill);
    }
    dock.appendChild(catRow);

    // Zeile 2: Werkzeuge & Optionen der gewählten Kategorie
    const contentRow = document.createElement('div');
    contentRow.className = 'dock-controls-row';

    const mainGroup = this.createScrollRow('dock-scroll-row', `sky-tools-${state.skyCategory}`);

    if (state.skyCategory === 'celestial') {
      mainGroup.appendChild(
        this.createBtn('🌙 Mond', state.sky.body === 'moon' ? 'active' : '', () => {
          this.actions.onSelectSkyBody('moon');
          this.actions.onSelectSkyTool('celestial');
        })
      );
      mainGroup.appendChild(
        this.createBtn('☀️ Sonne', state.sky.body === 'sun' ? 'active' : '', () => {
          this.actions.onSelectSkyBody('sun');
          this.actions.onSelectSkyTool('celestial');
        })
      );
      mainGroup.appendChild(
        this.createBtn(
          '📍 Am Himmel setzen',
          state.skyTool === 'celestial' ? 'active' : '',
          () => this.actions.onSelectSkyTool('celestial')
        )
      );
    } else if (state.skyCategory === 'season') {
      for (const s of SEASON_OPTIONS) {
        mainGroup.appendChild(
          this.createBtn(
            `${s.icon} ${s.label}`,
            state.sky.season === s.id ? 'active' : '',
            () => this.actions.onSelectSeason(s.id)
          )
        );
      }
    } else if (state.skyCategory === 'mood') {
      for (const m of MOOD_OPTIONS) {
        mainGroup.appendChild(
          this.createBtn(
            `${m.icon} ${m.label}`,
            state.sky.mood === m.id ? 'active' : '',
            () => this.actions.onSelectSkyMood(m.id)
          )
        );
      }
    } else if (state.skyCategory === 'weather') {
      for (const w of WEATHER_OPTIONS) {
        mainGroup.appendChild(
          this.createBtn(
            `${w.icon} ${w.label}`,
            state.sky.weather === w.id ? 'active' : '',
            () => this.actions.onSelectWeather(w.id)
          )
        );
      }
    } else if (state.skyCategory === 'clouds') {
      mainGroup.appendChild(
        this.createBtn(
          '☁️ Wolken malen',
          state.skyTool === 'clouds' ? 'active' : '',
          () => this.actions.onSelectSkyTool('clouds')
        )
      );
      mainGroup.appendChild(
        this.createBtn(
          '⛈️ Gewitterwolke',
          state.skyTool === 'storm' ? 'active' : '',
          () => this.actions.onSelectSkyTool('storm'),
          'Dunkle Gewitterwolken malen — alle 10–20 s zuckt ein gegabelter Blitz im Hintergrund'
        )
      );
      mainGroup.appendChild(
        this.createBtn(
          '🌫️ Nebelschwaden',
          state.skyTool === 'mist' ? 'active' : '',
          () => this.actions.onSelectSkyTool('mist'),
          'Transparente, sanft schwebende Nebelschwaden malen'
        )
      );
      mainGroup.appendChild(this.createSkyEraserBtn(state));
      mainGroup.appendChild(
        this.createBtn('🧹 Wolken', 'danger', () => this.actions.onClearClouds(), 'Alle Wolken löschen')
      );
      mainGroup.appendChild(
        this.createBtn(
          '🧹 Gewitter',
          'danger',
          () => this.actions.onClearStormClouds(),
          'Alle Gewitterwolken löschen'
        )
      );
      mainGroup.appendChild(
        this.createBtn('🧹 Nebel', 'danger', () => this.actions.onClearMist(), 'Alle Nebelschwaden löschen')
      );
    } else {
      // Effekte: Regenbogen & Nordlichter
      mainGroup.appendChild(
        this.createBtn(
          '🌈 Regenbogen',
          state.skyTool === 'rainbow' ? 'active' : '',
          () => this.actions.onSelectSkyTool('rainbow'),
          'Einen Bogen über den Himmel ziehen'
        )
      );
      mainGroup.appendChild(
        this.createBtn(
          '🌌 Nordlicht',
          state.skyTool === 'aurora' ? 'active' : '',
          () => this.actions.onSelectSkyTool('aurora'),
          'Geschwungene Lichtvorhänge über den Himmel malen'
        )
      );
      mainGroup.appendChild(this.createSkyEraserBtn(state));
      mainGroup.appendChild(
        this.createBtn(
          '🧹 Regenbogen',
          'danger',
          () => this.actions.onClearRainbows(),
          'Alle Regenbögen löschen'
        )
      );
      mainGroup.appendChild(
        this.createBtn(
          '🧹 Nordlicht',
          'danger',
          () => this.actions.onClearAuroras(),
          'Alle Nordlichter löschen'
        )
      );
    }

    contentRow.appendChild(mainGroup);

    const rot = document.createElement('div');
    rot.className = 'dock-group';
    rot.appendChild(this.createRotateBtn('↺ -90°', -90));
    rot.appendChild(this.createRotateBtn('+90° ↻', 90));
    contentRow.appendChild(rot);
    dock.appendChild(contentRow);

    // Extra Farbpaletten-Zeile bei Effekte -> Nordlicht
    if (state.skyCategory === 'effects' && state.skyTool === 'aurora') {
      const palRow = this.createScrollRow('dock-scroll-row', 'aurora-palettes');
      for (const pal of AURORA_PALETTE_LIST) {
        palRow.appendChild(
          this.createBtn(
            `${pal.icon} ${pal.label}`,
            state.auroraPalette === pal.id ? 'active' : '',
            () => this.actions.onSelectAuroraPalette(pal.id),
            `Nordlicht-Farbgebung: ${pal.label}`
          )
        );
      }
      dock.appendChild(palRow);
    }
  }

  private createSkyEraserBtn(state: AppStateSnapshot): HTMLButtonElement {
    return this.createBtn(
      '🧽 Entfernen',
      state.skyTool === 'erase' ? 'danger active' : 'danger',
      () => this.actions.onSelectSkyTool('erase'),
      'Wolken, Nebel, Regenbögen und Nordlichter einzeln entfernen'
    );
  }

  private getActiveHint(state: AppStateSnapshot): string {
    if (state.editTab === 'tree') {
      return state.treeBrush === 'canopy'
        ? 'Male den groben Umriss deiner Baumkrone und tippe auf „Baum erzeugen“.'
        : 'Zeichne den Stamm und beliebig viele Hauptäste — an ihnen entstehen stabile Sitzplätze für Tiere.';
    }
    if (state.editTab === 'objects') {
      if (state.activeObjectTool === 'erase') {
        return 'Streiche über ein platziertes Objekt auf dem Baum, um es zu entfernen.';
      }
      if (state.activeObjectTool === 'move') {
        return window.matchMedia('(pointer: coarse)').matches
          ? '✋ Tippe ein Objekt an und zieh es an seinen neuen Platz. Mit zwei Fingern drehst du es und änderst die Größe.'
          : '✋ Klicke ein Objekt an und zieh es an seinen neuen Platz. Drehen und Größe findest du in der Leiste daneben.';
      }
      const plugin = this.registry.get(state.activeObjectTool);
      if (plugin?.waterHabit === 'lives' && !state.hasWater) {
        return `${plugin.icon} Hier fehlt noch Wasser: Male zuerst unter „Gelände“ einen See oder Fluss.`;
      }
      return plugin ? `${plugin.icon} ${plugin.hint}` : 'Wähle ein Element aus dem Baukasten.';
    }
    if (state.editTab === 'terrain') {
      const press = window.matchMedia('(pointer: coarse)').matches
        ? 'Finger auf die Wiese halten oder ziehen'
        : 'Maustaste auf der Wiese gedrückt halten oder ziehen';
      const hints: Record<GroundTool, string> = {
        raise: `${press}: Der Boden wächst. Der Platz am Baum ist gesperrt.`,
        lower: `${press}: Der Boden sinkt. Der Platz am Baum ist gesperrt.`,
        smooth: `${press}: Kanten werden weich. Der Platz am Baum ist gesperrt.`,
        lake: '💧 Male die Fläche oder nur den Umriss deines Sees auf die Wiese.',
        river: '🌊 Zieh eine Linie über die Wiese. Trifft sie einen See, fließt das Wasser dorthin.',
        drain: '🧽 Wisch über einen See oder Fluss: Dort wird wieder Wiese daraus.'
      };
      return hints[state.terrainTool];
    }
    if (state.skyCategory === 'season') {
      return 'Wähle die Jahreszeit — Laub, Boden und Schnee verwandeln sich passend zu deiner Baumart.';
    }
    if (state.skyCategory === 'mood') {
      return 'Wähle die Tageszeit und Lichtstimmung für deine Märchen-Szene.';
    }
    if (state.skyCategory === 'weather') {
      return state.sky.season === 'winter'
        ? 'Aktiviere Regen oder Schneefall — im Winter bleibt der Schnee am Boden immer liegen.'
        : 'Aktiviere Regen oder Schnee (bei Schnee überzieht sich die Landschaft sanft mit Weiß).';
    }
    if (state.skyTool === 'erase') {
      return 'Tippe am Himmel auf eine der markierten Linien, um Wolke, Nebel, Regenbogen oder Nordlicht zu entfernen.';
    }
    if (state.skyTool === 'storm') {
      return 'Male dunkle Gewitterwolken in den Himmel — alle 10–20 Sekunden zuckt ein gegabelter Blitz im Hintergrund.';
    }
    if (state.skyTool === 'mist') {
      return 'Male lockere Striche in der Luft oder am Horizont für sanfte, transparente Nebelschwaden.';
    }
    if (state.skyTool === 'rainbow') {
      return 'Ziehe einen Bogen oder eine Linie über den Himmel, um einen leuchtenden Regenbogen zu spannen.';
    }
    if (state.skyTool === 'aurora') {
      return 'Wähle eine Farbgebung und male geschwungene Bahnen für tanzende Nordlicht-Vorhänge am Himmel.';
    }
    return state.skyTool === 'celestial'
      ? 'Tippe oder ziehe an eine Stelle am Himmel, um Sonne/Mond und das 3D-Licht direkt zu verschieben.'
      : 'Male lockere Striche in den Himmel, um schwebende 3D-Wolkenfelder zu erzeugen.';
  }

  private createBtn(
    text: string,
    extraClass: string,
    onClick: () => void,
    title?: string
  ): HTMLButtonElement {
    const btn = createButton(text, extraClass, onClick);
    if (title) btn.title = title;
    return btn;
  }
}
