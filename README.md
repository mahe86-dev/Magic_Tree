# ✨ Magic Tree — Interaktive 3D-Märchenbaum-Web-App

Eine rein code-basierte 3D-Web-App (Vite + TypeScript + Three.js) ohne externe Texturen oder 3D-Modelle, optimiert für Desktop (Maus) und Smartphone (Touch).

## Features
- **2D → 3D Baum-Editor:** Groben Kronen-Umriss sowie beliebig viele Stamm- & Hauptast-Linien zeichnen und automatisch ein passendes 3D-Baummodell erzeugen.
- **4 Baumarten & umschaltbares Laub:** Alte Märchen-Eiche, Trauerweide (mit im Wind wehenden Zweigvorhängen), Kiefer/Tanne und Birke (mit prozeduraler Birkenrinde) — jeweils umschaltbar zwischen **Realistisch** (Standard, mit artspezifischen 3D-Einzelblättern & feinen Zweigen) und **Abstrakt** (Low-Poly).
- **Freie Kamera:** Drehen mit einem Finger oder der linken Maustaste, schieben mit zwei Fingern oder der rechten Maustaste, zoomen mit zwei Fingern oder dem Mausrad. Verschoben geht es bis auf 2 m an Türen und Tiere heran; „🎯“ führt zurück zur Baummitte.
- **Modularer Baukasten (gruppiert & leicht erweiterbar):**
  - **Tiere:** Eule (Blinzeln & Kopfdrehen), Spatzen (Ast-zu-Ast-Flug), Eichhörnchen (Schwanzwippen, Knabbern, Äste entlanglaufen & Hüpfen), Hase (Richtungspfeil-Ausrichtung, Kopfbewegen & Männchen-Machen), Dachs (Richtungspfeil-Ausrichtung, Körper- & Kopfdrehen beim Herumschnüffeln), Maulwurf (Erdhügelchen mit herausschauendem & sich umschauendem Maulwurf), Rehkitz (mit weißen Bambi-Punkten), Reh (♀) und Hirsch (♂ mit Geweih)
  - **Am Wasser:** Enten (schwimmen umher, gründeln und führen auf Wunsch bis zu fünf Küken hinter sich her), Biber (schwimmen, klatschen mit der Kelle, tauchen ab und kommen oft mit einem Zweig wieder hoch; am Ufer sitzen sie und nagen), Biberburgen (Biber in der Nähe ziehen ein und aus), Frösche (quaken, hüpfen und sitzen im Wasser auf einem Seerosenblatt), Fische (Schwärme bunter Kois, ab und zu springt einer), Libellen, Seerosen und Schilf. Enten, Fische, Seerosen und Biberburgen brauchen einen See oder Fluss.
  - **Pilze:** Fliegenpilz, Pfifferling, Steinpilz, Baumpilz
  - **Pflanzen:** Lianen (hängend oder als Girlandenbögen zwischen Ästen), Efeu (rankt organisch an Baumstamm, Ästen & Steinen hoch), feines Moos (auf Baum, Boden & Steinen), Glockenblume, Sonnenblume, Märchen-Tulpe, Margerite
  - **Steine:** Granit, Basalt, Sandstein, Kalkstein und Quarz-Fels (Größe & Form frei über die gezeichnete Fläche modellierbar, inkl. Schnee- & Moosbewuchs)
  - **Magie:** Leuchtende Glühwürmchen-Schwärme, dazu die Wichtelwohnung im Stamm: runde Holztüren mit Laterne und runde Fenster mit gerafften Vorhängen und Blumenkasten. Beides sitzt in einer echten Öffnung im Stamm (Fenster auch an dicken Ästen), leuchtet nachts und passt seine Größe dem Stamm an; unten am Stamm steht die Tür von selbst auf dem Boden.
- **Objekte bearbeiten:** Mit „✋ Bewegen“ platzierte Objekte antippen, ziehen, drehen, vergrößern/verkleinern, verdoppeln und löschen — per Leiste oder mit zwei Fingern.
- **Gelände formen:** Im Edit Mode unter *Gelände* den Boden mit Finger oder Maus anheben, absenken und glätten (Pinsel in drei Größen, bis 2,5 m hoch oder tief). Der Platz um den Baum ist gesperrt; Gras, Blumen, Pilze, Steine und Tiere gehen mit dem Boden mit. Höhenlinien zeigen Hügel und Mulden beim Formen an.
- **Seen und Flüsse:** Ebenfalls unter *Gelände*: einen See als Fläche oder nur als Umriss malen, einen Fluss als Linie ziehen. Er fließt zum See, durch mehrere Seen hindurch in eine Richtung und ohne See so, wie er gemalt wurde. Das Bett gräbt sich von selbst ein, Wasser läuft in angrenzende Mulden, und wer den Grund anhebt, bekommt eine Insel. Tiere und Pflanzen rücken ans Ufer, Steine bleiben als Trittsteine liegen. Das Wasser spiegelt Himmel, Sonne und Mond, zeigt Regenringe und friert im Winter zu: Dann sitzen die Enten auf dem Eis, und die Frösche schlafen.
- **Rückgängig & Wiederholen:** Ein gemeinsamer Verlauf (50 Schritte) für Baum, Baukasten, Gelände und Himmel.
- **Vier Jahreszeiten:** Frühling (Blüten & rieselnde Blütenblätter), Sommer, Herbst (buntes, fallendes Laub) und Winter (kahle Zweige & Schnee) — mit eigenen Farben je Baumart und sanftem Übergang. Zu finden unter *Himmel → Jahreszeit*.
- **Himmel, Wetter & Effekte (5 Kategorien):** *Himmelskörper* (Sonne/Mond mit dynamischem 3D-Licht), *Tageszeit* (Mondnacht, Dämmerung, Morgenlicht, Märchen-Tag), *Wetter* (Regen & Schnee inkl. sanft verschneiter Landschaft), *Bewölkung* (Wolken, dunkle Gewitterwolken mit alle 10–20 s gegabelten Hintergrund-Blitzen + fernem Donner & Nebelschwaden) sowie *Effekte* (Regenbögen & tanzende Nordlichter in 4 wählbaren Farbgebungen).
- **Atmosphärische Klangwelt (mit Lautstärke- & Stumm-Regler):** Prozedural generierte, mystisch-beruhigende Harfen-/Celesta- & Pad-Melodie (reagiert auf Tag & Nacht), dezentes Wind- und Regenrauschen sowie vereinzelte, asset-abhängige Waldgeräusche für geladene Tiere (Eule, Spatzen, Eichhörnchen, Rehe, Maulwurf, Dachs, Enten, Frösche, springende Fische, nagende und tauchende Biber) und leises Plätschern, sobald ein Fluss fließt — erzeugt mit Stable Audio SFX.
- **Meine Bäume (Galerie):** Zu finden im Edit Mode unter *Baum*. Bis zu 12 Bäume mit Vorschaubild und Namen; öffnen, umbenennen, verdoppeln und löschen (mit Rückgängig). Gespeichert wird automatisch im Browser (`localStorage`), also nur auf dem jeweiligen Gerät.
- **Export & Laden:** PNG-Screenshot sowie JSON-Export/-Import. Ein geladener Baum bekommt einen eigenen Platz in der Galerie.

## Lokal starten
```bash
npm install
npm run dev
```

Tests und Production-Build ausführen:
```bash
npm test
npm run build
```

## Baukasten erweitern
Alle Baukasten-Elemente nutzen das Plugin-Interface `SceneObjectPlugin` in `src/objects/types.ts`.
Für ein neues Objekt einfach eine neue Datei unter `src/objects/plugins/` anlegen und in `src/objects/plugins/index.ts` registrieren – es erscheint automatisch in der passenden Kategorie im UI.
Was auf dem Boden steht, folgt geformtem Gelände automatisch und weicht dem Wasser aus (`src/objects/groundFollow.ts`). Mit `waterHabit` steht es stattdessen im Wasser (`stands`), treibt darauf (`floats`) oder lebt nur dort (`lives`).
`movement` und `canTurn` legen fest, wohin sich das Objekt ziehen und ob es sich drehen lässt. Größe und Drehung stehen in den gespeicherten Daten (siehe `src/objects/objectPose.ts`).

## Leistung messen
Mit `?fps` am Ende der Adresse zeigt die App unten Bildrate, längstes Einzelbild, Auflösung und Grafikchip an.

## Deployment auf GitHub Pages
Der Workflow `.github/workflows/deploy.yml` testet, baut und veröffentlicht die App automatisch bei jedem Push auf den Branch `main`:
1. Neues GitHub-Repository erstellen und dieses Projekt auf `main` pushen.
2. Im GitHub-Repository unter **Settings → Pages → Build and deployment** als Source **„GitHub Actions“** auswählen.
3. Nach wenigen Sekunden ist die Seite live – jede spätere Erweiterung wird nach `git push` automatisch aktualisiert.

## Drittanbieter-Lizenzen
Dieses Projekt nutzt ausschließlich prozedural generierte Geometrien/Shader sowie folgende Laufzeit-Bibliothek:

- **Three.js** (`three`) — Copyright © 2010–2024 three.js authors, lizenziert unter der [MIT-Lizenz](https://github.com/mrdoob/three.js/blob/dev/LICENSE).
