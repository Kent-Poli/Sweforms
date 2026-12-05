# Testa spårningsmejlet för SweForms

Det här är en testgren. Inget i den här instruktionen kräver ett riktigt köp.

## Kör lokalt
I en separat utcheckning av testgrenen (Node 24):

```sh
npm install --ignore-scripts --no-save --package-lock=false miniflare@4.20260730.0
node --test order-tracking.test.mjs order-tracking.workerd.test.mjs
```

Runtime-testet kör den riktiga Worker-koden med lokal D1. Det använder signerade testtoken, syntetiska order och en simulerad mejltjänst. Ingen data från kunder används och inget mejl skickas.

## Verifiera leverans före publicering
1. Skapa en separat Worker och en separat D1-databas. Återanvänd aldrig produktionsdatabasens bindning. Använd orderpanelens schema och ändringen i `order-tracking.sql`. Skapa en syntetisk testorder i status `shipped`.
2. Skydda test-URL:en med Cloudflare Access, begränsad till butikens ägare. Konfigurera `ACCESS_TEAM_DOMAIN`, den separata testappens `ACCESS_AUD` och `OWNER_EMAIL`. Sätt `STRIPE_MODE=test` och `TRACKING_EMAIL_ENABLED=1`. Spara nyckeln till Resend som en hemlighet, aldrig i Git.
3. Logga in, använd en syntetisk PostNord- eller DHL-länk och tryck **Skicka spårningstest till mig**. Bekräfta i ägarens inkorg att exakt ett mejl kom fram, med ämnet som börjar med `TEST:` och rätt länk. En upprepad begäran ska inte skicka något nytt. Testläget får aldrig skicka till adressen på testordern.
4. Publicera inte ändringen förrän verklig leverans har bekräftats. Använd den aktiva produktionsversionen och dess schema som bas när bara den verifierade ändringen förs över.
