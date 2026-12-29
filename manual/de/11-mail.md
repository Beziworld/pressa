# E-Mail und Benachrichtigungen

## Damit Nachrichten ankommen

1. Aktivieren Sie das Plugin „SMTP-E-Mail“ und tragen Sie die Zugangsdaten eines Postfachs bei Ihrem Anbieter ein.
2. Senden Sie unter [E-Mail](/admin/mail) eine Testnachricht.
3. Prüfen Sie dort auch die Domain: Die Einträge SPF, DKIM und DMARC bestätigen anderen Servern, dass die Nachrichten wirklich von Ihnen stammen.

Jede gesendete Nachricht steht im E-Mail-Protokoll. Ist der Mailserver gestört, versuchen wir es erneut. Sie können auch einen Ersatzdienst angeben, der dann den Versand übernimmt.

Den Wortlaut jeder Nachricht ändern Sie auf der Seite [Übersetzungen](/admin/translations). Geben Sie in die Suche einige Wörter der Nachricht ein, suchen Sie den Text und tragen Sie Ihren eigenen ein. Teile in geschweiften Klammern, zum Beispiel {number}, lassen Sie stehen: Sie werden durch Daten ersetzt.

## Was Sie erhalten

Unter [Benachrichtigungen](/admin/news) steht alles, was die Website Ihnen zu sagen hat. Wählen Sie für jede Art: sofort per E-Mail, einmal am Tag in einer Nachricht oder nur im Panel. Benachrichtigungen auf dem Handy aktivieren Sie in Ihrem Profil.

## Versand an andere Systeme

Der [Postausgang](/admin/outbox) zeigt, was an andere Programme gesendet wurde und was noch wartet. „Aufgegeben“ bedeutet meist einen falschen Schlüssel.

Messenger, Webhooks und CRM haben eine Schaltfläche zum Testen. Sie wählen, worüber sie informiert werden, zum Beispiel nur über Bestellungen ab 500 zł. Das Ereignis „Alarm“ meldet Störungen von Diensten, Probleme mit Sicherungen und sinkende Besuche.
