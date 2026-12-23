# Wenn etwas nicht funktioniert

## Die Website läuft nach einem Update nicht

Startet eine neue Version nicht, kehrt die vorige automatisch zurück. Startet sie, läuft aber schlecht, öffnen Sie [Updates](/admin/updates) und wählen Sie die Rückkehr zur vorigen Version. Öffnet sich das Panel nicht, aktivieren Sie den abgesicherten Modus mit der Variable `PRESSA_SAFE=1`: Plugins sind angehalten, Inhalte bleiben erhalten.

## Ich kann mich nicht anmelden

- Passwort vergessen: Nutzen Sie den Link auf der Anmeldeseite.
- Zu viele Versuche: Warten Sie eine Viertelstunde.
- Handy mit den Codes verloren: Nutzen Sie einen Backup-Code oder bitten Sie einen Administrator, 2FA für Ihr Konto zu deaktivieren.
- Gesperrte Adresse: Die Seite mit der Sperre hat eine Schaltfläche, die dem Administrator einen Link zum Entsperren sendet.
- Niemand kann sich anmelden: Führen Sie auf dem Server `npm run pressa user:password <login>` aus.

## Ein Inhalt ist verschwunden

Sehen Sie im Papierkorb der Inhaltsliste nach, dann im Versionsverlauf und zuletzt in den Sicherungen: Sie können einen einzelnen Inhalt wiederherstellen und den Rest unverändert lassen.

## Jemand ist in die Website eingedrungen

1. Ändern Sie die Passwörter aller Administratoren. Dadurch werden sie überall abgemeldet.
2. Löschen Sie unter [Sicherheit](/admin/security) API-Schlüssel, die Sie nicht kennen.
3. Suchen Sie unter [Benutzer](/admin/users) nach fremden Konten und im [Aktivitätsprotokoll](/admin/activity) nach fremden Aktionen.
4. Stellen Sie eine Sicherung von vor dem Einbruch wieder her und installieren Sie Updates.
5. Ändern Sie die Passwörter von Hosting, E-Mail und Zahlungsanbietern.
6. Sind Kundendaten abgeflossen, haben Sie für die Meldung an die Datenschutzbehörde meist 72 Stunden. Sprechen Sie mit einem Anwalt.

## E-Mails kommen nicht an

Öffnen Sie [E-Mail](/admin/mail). Eine Nachricht mit Fehler im Protokoll bedeutet falsche Postfachdaten. Eine gesendete, aber unsichtbare ist meist im Spam: Prüfen Sie dort auch die Domain.

## Der Speicherplatz ist voll

Löschen Sie alte Sicherungen und leeren Sie den Papierkorb der Mediathek. Was Platz belegt, zeigen die [Werkzeuge](/admin/tools).

## Ein Kunde hat bezahlt, und es gibt keine Bestellung

Warten Sie 10 Minuten und öffnen Sie die Bestellung. Wartet sie noch auf die Zahlung, vergleichen Sie die Zahlung im Panel des Anbieters und markieren Sie die Bestellung von Hand als bezahlt.

## Die Website ist langsam

Öffnen Sie [Geschwindigkeit](/admin/speed) und beginnen Sie oben in der Liste.

## Wo melde ich einen Fehler

Notieren Sie die Nummer des Fehlers und was Sie kurz davor getan haben. Einzelheiten kopieren Sie aus dem [Fehlerprotokoll](/admin/faults). Sie enthalten keine Passwörter und keine Kundendaten.
