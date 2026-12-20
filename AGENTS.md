# Anleitung für KIs (Claude, ChatGPT, Copilot, Gemini …) – Skynest Party

Lies diese Datei zuerst, bevor du am Projekt etwas änderst. Sie gilt für jede KI, die Max oder seine Freunde benutzen.

## Worum es geht
- Ein Online-Partyspiel im Stil eines Brettspiel-Partyspiels (Würfeln, Felder, Minispiele), für bis zu 8 Spieler im Browser.
- **Eigenständiges Spiel.** Keine Figuren, Namen, Grafiken, Musik oder Level aus Mario Party oder anderen bestehenden Spielen nachbauen. Nur die Art von Spiel ist die Vorlage.
- Arbeitstitel „Skynest Party“, im Intro „Eulenmann-Party“. Beide Namen sind Platzhalter, der endgültige Name kommt später.
- Sprache von Spiel, Code-Kommentaren und Texten: **Deutsch**.

## Stil
- Stilisiert und bunt wie „Peak“ oder „Muffelparty“, **nicht fotorealistisch**.
- Weiche, runde Formen statt Ecken. Leuchteffekte erwünscht. Das Spiel spielt in der Zukunft (Jahr 2099).

## Technik
- Reines HTML + JavaScript (ES-Module), **ohne Build-Schritt** und ohne npm. three.js r187 liegt fertig in `vendor/`, nicht aus einem CDN laden.
- Starten: im Projektordner `python -m http.server 8000` ausführen, dann http://localhost:8000 öffnen. Ein Doppelklick auf index.html geht nicht.
- Live-Version: https://smartfoxy99-sketch.github.io/skynest-party/ (GitHub Pages, Branch `main`, Repo `smartfoxy99-sketch/skynest-party`).
- Änderungen kommen per Pull Request auf `main`. Erst nach dem Merge sind sie live.
- Multiplayer läuft Peer-to-Peer über PeerJS (`js/net.js`). Der Host ist die einzige Quelle der Wahrheit. Alles, was alle sehen sollen (Regeln, Start, Würfelergebnisse …), schickt der Host als Nachricht an alle. Was über das Netz kommt, wird geprüft (siehe `cleanRules` in `js/rules.js`).

## Dateien
| Datei | Inhalt |
|---|---|
| `index.html`, `style.css` | Oberfläche: Titel, Lobby, Menüs, Regel-Fenster, Spielbrett-HUD |
| `js/main.js` | Ablauf: Titel → Lobby → Regeln → Countdown → Spielbrett, Renderer, Einstellungen |
| `js/city.js`, `js/hall.js` | Stadt mit fliegenden Autos und die Lobby-Halle |
| `js/characters.js`, `js/skins.js` | Figuren. 16 Skins als GLB in `skins/` mit den Animationen Stehen, Laufen, Schritt, Winken, Jubeln, Tanzen |
| `js/net.js` | Party-Code, Beitreten, Bots, Start, „Zurück zur Lobby“ |
| `js/rules.js` | Spielregeln (Runden, Würfel, Schwierigkeit, Modus, Startmünzen, Ereignisfelder, Bonussterne, Startvorteil, Intro) |
| `js/board.js` | Spielbrett: Glaskuppel, Insel mit 4 Gebieten, Flüsse, Brücken, Drehscheibe, Felder, Startplätze |
| `js/game.js` | Intro-Kamerafahrt mit Sprecher, Spawn der Spieler, freie Kamera |
| `js/music.js` | Musik, live per Web Audio erzeugt |
| `audio/intro/` | Sprecher-Zeilen (ElevenLabs, Stimme „Charlie“, Modell eleven_multilingual_v2, Deutsch) |

## Das Spielbrett (Stand 20.12.2026)
- Vier Gebiete, je eines pro Ecke: **Goldgräber-Canyon** (Western, +x/+z), **Lullaby Valley** (−x/+z), **Gruselwald** mit Spukhaus (−x/−z), **Feuerberg** mit Vulkan (+x/−z).
- Die Gebiete sind durch Flüsse getrennt (entlang der x- und z-Achse) und über Brücken verbunden. In der Mitte liegt die Drehscheibe.
- Wege: ein Rundweg (Radius 28) durch alle Gebiete, dazu je eine Speiche von jedem Startplatz zur Drehscheibe.
- Startplätze: Spieler 1–4 starten je in einem Gebiet, Spieler 5–8 auf dem zweiten Platz daneben, also 2 pro Gebiet (`startSpot()` in `js/game.js`).
- Die blauen Felder sind noch **neutrale Platzhalter**. Ihre Positionen liefert `buildBoard().spaces`.

## Was noch fehlt (nächste Schritte)
1. Würfeln und Spielzüge: Reihenfolge, Figur läuft die Felder ab, Abzweigungen an den Kreuzungen.
2. Ereignisfelder: Typen festlegen, z. B. Münzen, Pech, Ereignis, Drehscheibe.
3. Minispiele nach jeder Runde.
4. Startvorteile (im Regel-Menü schon da, aber noch leer).
5. Endgültiger Spielname.

## Regeln für die Arbeit
- Kleine, nachvollziehbare Änderungen. Nach jeder Änderung im Browser testen, auch auf dem Handy im Hochformat.
- In Shadern keine `pow()` mit negativen Werten. Das erzeugt NaN, und der Bloom-Effekt macht daraus schwarzes Flackern.
- Bilder und Modelle klein halten, die Seite muss auch auf schwächeren Laptops laufen.
- Keine Passwörter oder API-Schlüssel in den Code schreiben.
- Wenn du etwas Wichtiges änderst, aktualisiere diese Datei und die `README.md`.
