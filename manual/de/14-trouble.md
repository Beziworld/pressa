# Wenn etwas nicht funktioniert

## Die Website läuft nach einem Update nicht

Startet eine neue Version nicht, kommt die vorige von selbst zurück. Startet sie, läuft aber schlecht, öffnen Sie [Aktualisierungen](/admin/updates) und wählen die Rückkehr zur vorigen Version. Öffnet sich das Panel nicht, schalten Sie den Notbetrieb mit der Variablen `PRESSA_SAFE=1` ein: Plugins stehen still, Inhalte bleiben.

## Ich kann mich nicht anmelden

- Passwort vergessen: Nutzen Sie den Link auf dem Anmeldebildschirm.
- Zu viele Versuche: Warten Sie eine Viertelstunde.
- Handy mit den Codes verloren: Nutzen Sie einen Ersatzcode oder bitten Sie einen Administrator, 2FA für Ihr Konto auszuschalten.
- Gesperrte Adresse: Die Seite mit der Sperre hat eine Schaltfläche, die dem Administrator einen Link zum Entsperren sendet.
- Niemand kommt hinein: Führen Sie auf dem Server `npm run pressa user:password <login>` aus.

## Ein Inhalt ist verschwunden

Sehen Sie in den Papierkorb der Inhaltsliste, dann in den Verlauf der Versionen und zuletzt in die Sicherungen: Sie können einen einzelnen Inhalt zurückholen und den Rest unberührt lassen.

## Jemand ist eingebrochen

1. Ändern Sie die Passwörter aller Administratoren. Das meldet sie überall ab.
2. Löschen Sie unter [Sicherheit](/admin/security) API-Schlüssel, die Sie nicht kennen.
3. Suchen Sie unter [Benutzer](/admin/users) nach fremden Konten und im [Aktivitätsprotokoll](/admin/activity) nach fremden Aktionen.
4. Spielen Sie eine Sicherung von vor dem Einbruch zurück und installieren Sie Updates.
5. Ändern Sie die Passwörter von Hosting, E-Mail und Zahlungsanbietern.
6. Sind Kundendaten abgeflossen, haben Sie für die Meldung an die Behörde meist 72 Stunden. Sprechen Sie mit einem Anwalt.

## E-Mails kommen nicht an

Öffnen Sie [E-Mail](/admin/mail). Eine Nachricht mit Fehler im Protokoll bedeutet falsche Postfachdaten. Eine gesendete, aber unsichtbare ist meist im Spam: Prüfen Sie die Domain auf demselben Bildschirm.

## Der Speicherplatz ist voll

Löschen Sie alte Sicherungen und leeren Sie den Papierkorb der Bibliothek. Was Platz belegt, zeigen die [Werkzeuge](/admin/tools).

## Ein Kunde hat bezahlt, und es gibt keine Bestellung

Warten Sie 10 Minuten und öffnen Sie die Bestellung. Wartet sie noch, vergleichen Sie die Zahlung im Panel des Anbieters und markieren Sie die Bestellung von Hand als bezahlt.

## Die Website ist langsam

Öffnen Sie [Geschwindigkeit](/admin/speed) und beginnen Sie oben in der Liste.

## Wem melde ich einen Fehler

Notieren Sie die Nummer des Fehlers und was Sie kurz davor getan haben. Einzelheiten kopieren Sie aus dem [Fehlerprotokoll](/admin/faults). Sie enthalten keine Passwörter und keine Kundendaten.
