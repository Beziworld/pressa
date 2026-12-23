# Gdy coś nie działa

## Strona nie działa po aktualizacji

Gdy nowa wersja się nie uruchomi, poprzednia wraca sama. Gdy działa, ale źle, otwórz [Aktualizacje](/admin/updates) i wybierz powrót do poprzedniej wersji. Gdy panel się nie otwiera, włącz tryb awaryjny zmienną `PRESSA_SAFE=1`: wtyczki przestają działać, a treści zostają.

## Nie mogę się zalogować

- Zapomniane hasło: użyj odnośnika na ekranie logowania.
- Za dużo prób: odczekaj kwadrans.
- Zgubiony telefon z kodami: użyj kodu zapasowego albo poproś administratora o wyłączenie 2FA na Twoim koncie.
- Zablokowany adres: strona z blokadą ma przycisk, który wysyła link odblokowujący do administratora.
- Nikt nie może wejść: na serwerze wpisz `npm run pressa user:password <login>`.

## Zniknęła treść

Sprawdź kosz na liście treści, potem historię wersji, a na końcu Kopie zapasowe: przywrócisz z nich jedną treść bez ruszania reszty.

## Ktoś się włamał

1. Zmień hasła wszystkich administratorów. To wyloguje ich wszędzie.
2. W [Bezpieczeństwie](/admin/security) usuń klucze API, których nie znasz.
3. W [Użytkownikach](/admin/users) poszukaj obcych kont, a w [Dzienniku zdarzeń](/admin/activity) obcych działań.
4. Przywróć kopię sprzed włamania i zainstaluj aktualizacje.
5. Zmień hasła do hostingu, poczty i bramek płatności.
6. Jeśli wyciekły dane klientów, masz na zgłoszenie do urzędu zwykle 72 godziny. Skontaktuj się z prawnikiem.

## Poczta nie dochodzi

Otwórz [Pocztę](/admin/mail). Wiadomość w dzienniku z błędem oznacza złe dane skrzynki. Wysłana, ale niewidoczna, zwykle trafiła do spamu: sprawdź domenę na tym samym ekranie.

## Skończyło się miejsce na dysku

Usuń stare kopie zapasowe i opróżnij kosz biblioteki. Co zajmuje miejsce, widać w [Narzędziach](/admin/tools).

## Klient zapłacił, a zamówienia nie ma

Odczekaj 10 minut i otwórz zamówienie. Jeśli dalej czeka, porównaj wpłatę w panelu operatora i oznacz zamówienie jako opłacone ręcznie.

## Strona jest wolna

Otwórz [Szybkość](/admin/speed) i zacznij od góry listy.

## Komu zgłosić błąd

Spisz numer błędu i to, co robisz tuż przed nim. Szczegóły skopiujesz z [Dziennika błędów](/admin/faults). Nie ma w nich haseł ani danych klientów.
