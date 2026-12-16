# Twitch Screen Chat

Transparentes Twitch-Chat-Overlay für Windows, das über Spielen im Fenster- oder randlosen Modus liegt.
Gedacht für Streamer mit nur einem Bildschirm, die den Chat beim Spielen sehen wollen.

Die Idee stammt von [Transparent Twitch Chat Overlay](https://github.com/baffler/Transparent-Twitch-Chat-Overlay).
Dieses Projekt ist eine eigenständige Neuentwicklung mit Electron und übernimmt keinen Code von dort.

## Funktionen

- **Sprechblasen oder klassische Liste.** Nachrichten erscheinen als Sprechblasen und verschwinden nach einer einstellbaren Zeit (Standard 5 Sekunden).
- **Frei positionierbar.** Neun Ankerpunkte, Andocken an jede Bildschirmecke auf jedem Monitor, Verschieben und Größe ändern mit der Maus.
- **Farben und Schrift.** Hintergrund, Rahmen, Deckkraft, Eckenradius, Schriftart, Schriftgröße, Textschatten, Emote-Größe und Namensfarben.
- **Rollen-Stile.** Streamer, Moderatoren, VIPs, Abonnenten und Erstschreiber bekommen eigene Farben, ein Label, Leuchteffekt und eine eigene Anzeigedauer.
- **Emotes.** Twitch, 7TV, BetterTTV und FrankerFaceZ, jeweils global und kanalbezogen. Zero-Width-Emotes werden überlagert.
- **7TV-Extras.** Namens-Paints, 7TV-Badges und Live-Übernahme neu hinzugefügter Kanal-Emotes.
- **Klick-durchlässig.** Im gesperrten Zustand gehen Mausklicks direkt ans Spiel.
- **Filter.** Befehle, Bots und einzelne Nutzer ausblenden. Subs und Raids optional als Hinweis.
- **Moderation.** Gelöschte Nachrichten und Timeouts verschwinden auch im Overlay.

Der Chat wird anonym gelesen. Ein Twitch-Login oder API-Schlüssel ist nicht nötig.

## Starten

Beim ersten Start öffnet sich das Einstellungsfenster. Trage dort deinen Kanal ein und klicke auf **Verbinden**.

### Als exe

`npm run dist` baut zwei Dateien in den Ordner `dist/`:

| Datei | Nutzung |
| --- | --- |
| `TwitchScreenChat-<version>-portable.exe` | Ohne Installation per Doppelklick starten |
| `TwitchScreenChat-<version>-setup.exe` | Installer mit Startmenü- und Desktop-Verknüpfung |

Die Dateien sind nicht signiert. Windows SmartScreen warnt deshalb beim ersten Start.
Über „Weitere Informationen“ und „Trotzdem ausführen“ lässt sich die App starten.

### Aus dem Quellcode

Voraussetzung ist Node.js 20 oder neuer.

```bash
npm install
npm start
```

## Bedienung

| Aktion | Wie |
| --- | --- |
| Overlay entsperren oder sperren | `Strg+Shift+L`, Tray-Menü oder Button in den Einstellungen |
| Overlay ein- oder ausblenden | `Strg+Shift+H` oder Tray-Menü |
| Verschieben | Entsperren, dann an der oberen Leiste ziehen |
| Größe ändern | Entsperren, dann am Griff unten rechts ziehen |
| Chat links, mittig oder rechts | Einstellungen, Bereich „Allgemein“, Schalter „Seite des Chats“ |
| An Bildschirmecke andocken | Einstellungen, Bereich „Position & Layout“ |
| Einstellungen öffnen | Klick auf das Tray-Symbol |

Die Hotkeys lassen sich in den Einstellungen ändern.
Mit den Vorschau-Buttons im Bereich „Allgemein“ schickst du Testnachrichten für jede Rolle ins Overlay.
So kannst du Farben auch ohne laufenden Stream einstellen.

Das Overlay liegt über Spielen im Fenster- oder randlosen Vollbildmodus.
Über exklusivem Vollbild kann Windows kein Fenster anzeigen.

## Projektstruktur

```
src/main/        Electron-Hauptprozess: Fenster, Tray, Hotkeys, Speichern der Einstellungen
src/overlay/     Das transparente Overlay
  lib/           Twitch-IRC, Emote-Anbieter, 7TV-Paints, Rollen, Farben
src/settings/    Einstellungsfenster
src/shared/      Standardeinstellungen, die alle Teile nutzen
scripts/         Icon-Generator und Screenshot-Hilfe für Entwicklung
test/            Unit-Tests
```

Die Einstellungen liegen in `%APPDATA%\twitch-screen-chat\settings.json`.

## Entwicklung

```bash
npm test
```

Für Screenshots ohne manuelles Klicken gibt es `scripts/capture.js`.
Das Skript startet die App mit vorgegebenen Einstellungen, schickt Testnachrichten und speichert Bilder beider Fenster.
Die verfügbaren Umgebungsvariablen stehen am Anfang der Datei.

## Genutzte Dienste

| Zweck | Dienst |
| --- | --- |
| Chat | Twitch IRC über WebSocket, anonym |
| Twitch-Badges | api.ivr.fi |
| 7TV-Emotes, Paints, Badges | 7tv.io und events.7tv.io |
| BTTV- und FFZ-Emotes | api.betterttv.net |
