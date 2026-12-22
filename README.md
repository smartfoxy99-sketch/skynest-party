# Skynest Party (Prototyp)

Futuristische 3D-Lobby für das Partyspiel. Reines HTML/JavaScript mit three.js (r187, liegt in `vendor/`).

## Starten
Die Seite muss über einen kleinen Webserver laufen (ES-Module gehen nicht per Doppelklick):

    python -m http.server 8000
    # dann im Browser: http://localhost:8000

## Dateien
- `index.html` – Titelbildschirm, Lobby-Oberfläche, Menüs
- `style.css` – Aussehen der Oberfläche
- `js/main.js` – Renderer, Kamera-Zoom je nach Spielerzahl, Ablauf, Einstellungen
- `js/hall.js` – Planetariums-Halle, Glasfront, 8 Plattformen, Licht
- `js/city.js` – Stadt draußen: Himmel, Hochhäuser, fliegende Autos, Wolken
- `js/characters.js` – Figuren auf den Plattformen (Bohnen-Bot als Platzhalter, bis der Skin geladen ist)
- `js/skins.js` – Skin-Liste und GLB-Laden mit Animationen (Stehen, Winken, Jubeln, Tanzen …)
- `js/music.js` – Lobby-Soundtrack, wird live per Web Audio erzeugt (keine Audiodatei)
- `js/net.js` – Multiplayer per Party-Code (inkl. Spielstart mit Regeln und „Zurück zur Lobby“)
- `js/rules.js` – Spielregeln vor dem Start (Runden, Würfel, Schwierigkeit, Modus, Startmünzen …)
- `js/board.js` – das Spielbrett: Glaskuppel in der Stadt, Insel mit 4 Gebieten, Flüsse, Brücken, Drehscheibe, Felder, Startplätze
- `js/game.js` – Intro-Kamerafahrt mit Sprecher, Spieler erscheinen an den Startplätzen, Kamera zum Umsehen
- `js/minigames/index.js` – Liste aller Minispiele (`MINISPIELE`) und der Starter, der sie lädt und wieder aufräumt
- `js/minigames/*.js` – die elf Minispiele, dazu `common.js` (Intro, Podest), `musik.js` (Begleitmusik), `tafel.js` (Punktestand), `neu.js`, `menu.js`, `kamera.js`
- `bilder/minispiele/` – Vorschaubilder für die Auswahl
- `audio/intro/` – Sprecher-Zeilen fürs Intro (ElevenLabs, Stimme „Charlie“, Modell multilingual v2)
- `skins/` – die 16 Neustadt-Figuren als GLB, `skins/thumbs/` die Vorschaubilder für den Skins-Tab

## Multiplayer
- Wer die Seite öffnet, bekommt automatisch eine eigene Party mit 5-stelligem Code (unten links).
- „Link kopieren“ und an Freunde schicken: Der Link enthält `?party=CODE`, damit landen sie direkt in deiner Party.
- Alternativ: „Beitreten / Name“ → Code eintippen. Dort kann man auch seinen Namen ändern.
- Technik: Peer-to-Peer über WebRTC mit PeerJS (`vendor/peerjs.min.js`). Der kostenlose PeerJS-Vermittlungsserver bringt die Browser nur zusammen, die Daten laufen direkt zwischen den Spielern. Der Host (wer die Party erstellt hat) verteilt die Plätze. Verlässt der Host die Seite, endet die Party.
- Zum lokalen Testen mit eigenem Vermittlungsserver: `npx peer --port 9000` und die Seite mit `?peerhost=localhost:9000` öffnen.
- In der Claude-Vorschau (Artifact) läuft nur der Offline-Modus mit Bots, weil dort keine Verbindungen nach außen erlaubt sind.

## Skins
Tab „Skins“ oben in der Mitte: Figur anklicken, fertig. Die Wahl wird gespeichert und an alle in der Party geschickt. Bots bekommen zufällige Skins.

## Musik
Startet beim Betreten der Lobby. In den Einstellungen ein-/ausschaltbar, mit Lautstärkeregler.

## Steuerung
Beliebige Taste/Klick: vom Titel in die Lobby · Esc: Menü · Enter/Leertaste: Spiel starten
„+ Bot / − Bot“ unten links füllt die Party mit Bots auf (nur der Host).

## Spielstart
1. Host drückt „Spiel starten“ → Fenster „Neues Spiel“ mit Runden, Würfel, Schwierigkeit, Spielmodus, Startmünzen, Ereignisfeldern, Bonussternen, Startvorteil (noch leer) und Intro an/aus.
2. „Los geht's!“ → Countdown bei allen in der Party → Kamerafahrt durch die Stadt in die Glaskuppel, Rundflug über die vier Gebiete mit Sprecher.
3. Gebiete: Goldgräber-Canyon (Western), Lullaby Valley, Gruselwald (Spukhaus), Feuerberg (Vulkan). In der Mitte die Drehscheibe.
4. Spieler 1–4 starten je in einem Gebiet, Spieler 5–8 auf dem zweiten Platz daneben (also 2 pro Gebiet).
5. Danach geht es vorerst nicht weiter: Kamera mit Maus/Finger drehen, Mausrad zoomt, „Ganzes Brett“ / „Meine Figur“. Esc überspringt das Intro bzw. öffnet das Spielmenü.

Die blauen Felder sind noch neutrale Platzhalter; Ereignisfelder und Würfeln folgen. Die Minispiele sind schon drin, aber noch keinem Feld zugewiesen.

## Minispiele
Alle elf laufen im Hauptspiel: Hot Potato (`kartoffel`), Reise nach Jerusalem (`jerusalem`), Glass Bridge (`glasbruecke`), Red Light, Green Light (`rotlicht`), Bike Cut (`bikeline`), Guess the Ball (`huetchen`), Buzzer Shot (`buzzershot`), Ice Punch (`eisscholle`), Lava Run (`lavarun`), Treppenlauf (`treppenlauf`), Sniper Run (`sniperrun`).

- Zum Ausprobieren: Tab „Minispiele“ in der Lobby oder Knopf „Minispiele“ auf dem Spielbrett. Pause oben links oder Esc.
- Im Hauptspiel gibt es vor einem Minispiel keine Auswahl mehr: Skin, Spieler und Schwierigkeit kommen aus Lobby und Spielregeln. Die Auswahl (Skin, Spieleranzahl …) steht nur auf den Testseiten.
- Allein in der Party spielen drei Bots mit.
- **Online mit Freunden:** Sind Freunde in der Party, startet der Host das Minispiel, und es öffnet sich bei allen. Jeder drückt auf seinem Gerät „Bereit“ und steuert seine eigene Figur. „Nochmal“ und „Minispiel beenden“ vom Host gelten für alle. Geht jemand (oder reißt die Verbindung ab), übernimmt ein Bot die Figur.
- Nach einer neuen Fassung müssen alle die Seite neu laden, sonst passen die Geräte nicht zusammen.

### Einem Feld zuweisen
In `js/main.js` gibt es dafür eine Funktion:

    const ranking = await spieleMinispiel('eisscholle', { nochmal:false });
    // ranking: [{ id, name, place, … }], Platz 1 zuerst. null = abgebrochen.

`nochmal:false` nimmt den Knopf „Nochmal“ weg. Danach geht es automatisch aufs Brett zurück. In der Browser-Konsole geht dasselbe mit `__minispiel('eisscholle')`.
Die Kennungen: `kartoffel`, `jerusalem`, `glasbruecke`, `rotlicht`, `bikeline`, `huetchen`, `buzzershot`, `eisscholle`, `lavarun`, `treppenlauf`, `sniperrun`.
Die Münzen auf dem Podest sind nur Anzeige. Gutschreiben muss sie später der Aufrufer anhand der Rangliste.

### Neues Minispiel hinzufügen
1. Datei nach `js/minigames/` legen. Klasse mit `scene`, `start({ players, difficulty, onFinish, onAgain, onExit })`, `update(dt, camera)`, `stop()`.
2. Beim Podest `again:this.onAgain ? 'Nochmal' : ''` übergeben, sonst steht „Nochmal“ auch auf dem Brett.
3. In `MINISPIELE` (`js/minigames/index.js`) eintragen und ein Bild `bilder/minispiele/<id>.webp` (480×270) dazulegen.
4. Sind die Figuren schwarz: Kulisse unter `ausblenden` eintragen (siehe Bike Cut).

Wird ein Minispiel überarbeitet, reicht es, seine Datei zu ersetzen (Punkt 2 beachten). Die Testseiten (`minispiel.html`, `reise.html`, `bruecke.html`, `rotlicht.html`, `bikeline.html`, `huetchen.html`, `buzzer.html`, `eisscholle.html`, `lavarun.html`, `treppenlauf.html`, `sniperrun.html`) starten ein Spiel einzeln.

### Minispiele online: so funktioniert es

Alle Geräte rechnen dasselbe Spiel im Gleichschritt (60 Takte pro Sekunde). Der Host verschickt zu jedem Takt nur die Eingaben aller Spieler. Dafür zuständig sind `netz.js` (Ablauf), `netz-spiele.js` (was in welchem Spiel Anzeige, Eingabe und Aktion ist), `netzlage.js` (`hier(p)`, `anzeige(…)`) und `mathe.js` (sin, exp … in jedem Browser gleich).

Wer ein Minispiel ändert oder neu einträgt, muss auf Folgendes achten:

- In der Spiellogik nie die eigene Kamera, Fenstergröße, echte Uhr oder gespeicherte Einstellungen benutzen, und nie `Math.random` in `sort((a,b)=>…)` (dafür gibt es `gemischt` und `nachWert` in `neu.js`).
- Was nur der eigene Spieler sehen oder hören soll, mit `hier(p)` prüfen, nicht mit `p.m.human`. Nur gezeichnete Extras in `anzeige(()=>…)` packen.
- Danach `NETZ_FASSUNG` in `netz.js` um eins erhöhen und `tests/gleichschritt.html` über einen lokalen Server öffnen. Jede Zeile muss `"ok":true` zeigen.
