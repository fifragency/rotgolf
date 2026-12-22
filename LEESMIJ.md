# Rotgolf online

Het spel staat in `public`, de server met de kamers in `src/index.js`. Er hoeft niets ingesteld te worden.

## Online zetten zonder GitHub

Je hebt eenmalig Node.js nodig (nodejs.org, de LTS-versie).

1. Pak de zip uit.
2. Open Terminal, typ `cd ` met een spatie erachter, sleep de map `rotgolf` in het venster en druk op Enter.
3. Typ `npx wrangler deploy` en druk op Enter.
4. De eerste keer opent je browser: log in bij Cloudflare en geef toestemming.
5. Aan het eind staat het adres in beeld, iets als `https://rotgolf.jouwnaam.workers.dev`.

Een nieuwe versie zet je online door de bestanden te vervangen en stap 2 en 3 te herhalen.

## Online zetten via GitHub

1. Zet de inhoud van deze map in een lege repo.
2. Kies in Cloudflare bij Workers & Pages voor een nieuwe toepassing en koppel de repo.
3. Laat het deploy-commando op `npx wrangler deploy` staan.

Daarna staat elke wijziging in de repo vanzelf online.

## Eigen adres

In Cloudflare: open `rotgolf`, ga naar de instellingen en voeg bij de domeinen je eigen (sub)domein toe.

## Goed om te weten

- Een kamer heeft hooguit 4 spelers en wordt een dag na het laatste gebruik gewist.
- Er worden alleen de ingevulde namen en de stand van de match bewaard.
- Valt iemand weg, dan gaat de beurt na zo'n 10 seconden door. Met dezelfde link komt die speler terug.
- Reageert iemand niet, dan krijgen de anderen een knop om de beurt over te slaan.
