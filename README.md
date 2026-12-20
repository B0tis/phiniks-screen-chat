# Phiniks Screen Chat

Eigene Fassung von [Twitch Screen Chat](https://github.com/B0tis/twitch-screen-chat) für [phiniksplays](https://www.twitch.tv/phiniksplays).
Der Chat startet auf diesem Kanal, die Blasen sind im Katzen-Gothic-Look (Obsidian, Samt, Crimson, Violett), und ein Gewinnspiel-Link zeigt die Teilnehmerzahl im Overlay.

Transparentes Chat-Overlay für Windows, das über Spielen im Fenster- oder randlosen Modus liegt.
Es zeigt den Chat von Twitch, YouTube und TikTok, einzeln oder gemischt in einem Overlay.
Gedacht für Streamer mit nur einem Bildschirm, die den Chat beim Spielen sehen wollen.

Die Idee stammt von [Transparent Twitch Chat Overlay](https://github.com/baffler/Transparent-Twitch-Chat-Overlay).
Dieses Projekt ist eine eigenständige Neuentwicklung mit Electron und übernimmt keinen Code von dort.

## Funktionen

- **Multichat.** Twitch, YouTube und TikTok gleichzeitig. Ein kleines Symbol vor dem Namen zeigt, woher eine Nachricht kommt.
- **Sprechblasen oder klassische Liste.** Nachrichten erscheinen als Sprechblasen und verschwinden nach einer einstellbaren Zeit (Standard 5 Sekunden).
- **Frei positionierbar.** Neun Ankerpunkte, Andocken an jede Bildschirmecke auf jedem Monitor, Verschieben und Größe ändern mit der Maus.
- **Farben und Schrift.** Hintergrund, Rahmen, Deckkraft, Eckenradius, Schriftart, Schriftgröße, Textschatten, Emote-Größe und Namensfarben.
- **Rollen-Stile.** Streamer, Moderatoren, VIPs, Abonnenten und Erstschreiber bekommen eigene Farben, ein Label, Leuchteffekt und eine eigene Anzeigedauer. Auf YouTube und TikTok gelten Kanalbesitzer als Streamer und Mitglieder als Abonnenten.
- **Emotes.** Twitch, 7TV, BetterTTV und FrankerFaceZ, jeweils global und kanalbezogen. Zero-Width-Emotes werden überlagert.
- **7TV-Extras.** Namens-Paints, 7TV-Badges und Live-Übernahme neu hinzugefügter Kanal-Emotes.
- **Klick-durchlässig.** Im gesperrten Zustand gehen Mausklicks direkt ans Spiel.
- **Filter.** Befehle, Bots und einzelne Nutzer ausblenden. Subs, Raids, Super Chats, Mitgliedschaften und TikTok-Geschenke optional als Hinweis.
- **Moderation.** Gelöschte Nachrichten und Timeouts verschwinden auch im Overlay, auf allen drei Plattformen.

Der Chat wird anonym gelesen. Ein Login oder API-Schlüssel ist nicht nötig.

### Gewinnspiel

Unter **Gewinnspiel** in den Einstellungen einen Link einfügen. Die Teilnehmerzahl steht in einem eigenen Fenster, standardmäßig als eine Zeile. Unter Gewinnspiel gibt es außerdem die Größen Klein und Groß. Im entsperrten Zustand lässt sich das Fenster verschieben. Die Namen bleiben in den Einstellungen. Die App fragt die Seite alle 20 Sekunden neu ab.

### YouTube und TikTok

- **YouTube:** Trage deinen Kanal (`@name`) oder den Link zu einem Livestream ein. Ist der Kanal nicht live, prüft die App jede Minute, ob der Stream gestartet ist.
- **TikTok:** Trage deinen Nutzernamen ein. TikTok bietet keine offizielle Schnittstelle für den Live-Chat. Die App nutzt deshalb die Bibliothek [TikTok-Live-Connector](https://github.com/zerodytrash/TikTok-Live-Connector), die die Verbindung vom Dienst [Euler Stream](https://www.eulerstream.com) signieren lässt. Dabei wird dein TikTok-Name an Euler Stream übertragen.

Beide Anbindungen lesen dieselben Daten wie ein Zuschauer im Browser. Ändern YouTube oder TikTok ihre Seiten, kann die Verbindung ausfallen, bis die App angepasst ist.

## Starten

Beim ersten Start öffnet sich das Einstellungsfenster. Trage dort deine Kanäle ein und klicke jeweils auf **Verbinden**.

### Als exe

`npm run dist` baut zwei Dateien in den Ordner `dist/`:

| Datei | Nutzung |
| --- | --- |
| `PhiniksScreenChat-<version>-portable.exe` | Ohne Installation per Doppelklick starten |
| `PhiniksScreenChat-<version>-setup.exe` | Installer mit Startmenü- und Desktop-Verknüpfung |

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
| Chat links, mittig oder rechts | Einstellungen, Bereich „Start“ oder „Position“, Schalter „Seite“ |
| An Bildschirmecke andocken | Einstellungen, Bildschirmkarte rechts oder Bereich „Position“ |
| Einstellungen öffnen | Klick auf das Tray-Symbol |

Die Hotkeys lassen sich in den Einstellungen ändern.
Mit den Test-Buttons unter der Vorschau schickst du Testnachrichten für jede Rolle und Plattform ins Overlay.
So kannst du Farben auch ohne laufenden Stream einstellen.

Das Overlay liegt über Spielen im Fenster- oder randlosen Vollbildmodus.
Über exklusivem Vollbild kann Windows kein Fenster anzeigen.

## Projektstruktur

```
src/main/        Electron-Hauptprozess: Fenster, Tray, Hotkeys, Speichern der Einstellungen
  platforms/     YouTube- und TikTok-Chat
src/overlay/     Das transparente Overlay
  lib/           Twitch-IRC, Emote-Anbieter, 7TV-Paints, Rollen, Farben
src/settings/    Einstellungsfenster
src/shared/      Standardeinstellungen, die alle Teile nutzen
scripts/         Icon-Generator und Screenshot-Hilfe für Entwicklung
test/            Unit-Tests
```

Die Einstellungen liegen in `%APPDATA%\phiniks-screen-chat\settings.json`.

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
| Twitch-Chat | Twitch IRC über WebSocket, anonym |
| YouTube-Chat | youtube.com, dieselben Schnittstellen wie das Chatfenster im Browser |
| TikTok-Chat | TikTok LIVE über TikTok-Live-Connector, signiert von Euler Stream |
| Twitch-Badges | api.ivr.fi |
| 7TV-Emotes, Paints, Badges | 7tv.io und events.7tv.io |
| BTTV- und FFZ-Emotes | api.betterttv.net |
