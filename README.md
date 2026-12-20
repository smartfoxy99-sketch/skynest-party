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

Die blauen Felder sind noch neutrale Platzhalter; Ereignisfelder, Würfeln und Minispiele folgen.
