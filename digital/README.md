# SweForms Digital — isolated preview

This branch is **not deployed**. This implementation deliberately accepts test-mode Stripe keys only. It cannot be activated by setting a live key, and never sends customer mail or changes physical stock/orders. The existing `main` store and auction development remain untouched.

## Preview setup (no defaults; do not connect production bindings)

1. Deploy `digital/worker.mjs` as a separate Cloudflare Worker on a private HTTPS preview origin, not on sweforms.se. Worker module import is relative to `digital/page.mjs`. Set route `/digital/*`. Set up Cloudflare/WAF rate limiting and restricted preview access before giving anyone the URL.
2. Use a separate D1 database (binding `DIGITAL_DB`), execute `digital/schema.sql`, and a separate **private** R2 bucket (binding `DIGITAL_FILES`). Disable public access and use versioned immutable object keys. Do not put saleable files in this public Git repository.
3. Set `DIGITAL_TEST_ENABLED=true`, `DIGITAL_PREVIEW_ORIGIN=https://<preview-host>`, and a unique password of at least 20 characters in Worker secrets (`DIGITAL_PREVIEW_PASSWORD`); browser Basic auth username is `preview`. Use a least-privilege **sandbox** restricted Stripe key (`DIGITAL_STRIPE_KEY`), not the physical shop credentials. Place no secrets in Git.
4. Create an isolated sandbox Product and one-time Price for a reviewed test fixture, and upload the private immutable test file. Insert a draft D1 row, check the exact price/currency/file, then set the row active only in sandbox. Use Stripe's sandbox pricing, currency and tax-code verification; currently test price is treated as a fixed total without tax calculation.
5. Register the sandbox webhook /digital/webhook and set its signing secret (`DIGITAL_WEBHOOK_SECRET`). Subscribe to checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, charge.refunded and charge.dispute.created. Webhook bypasses Basic Auth but requires a signed, nonexpired, test event. Verify endpoint identity, delivery, replay and refund in the sandbox before release.
6. Open /digital/ using the preview password. Test valid card, 3DS, declined, asynchronous success/failure, closing before redirect, unsigned webhook, duplicate delivery, wrong token, expired/cancelled/incomplete payment, refunds and archived products. Test mobile and desktop. No real email, purchase or domain/account changes. Configure durable receipt delivery in a production proposal before any live sale.

## Weekly operation

- Store candidate as `draft`; maintain exact product content, format, compatibility, licence, release date, immutable private file key and currency/price.
- A release must have a reviewed file, license, proof of usefulness, pricing, actual purchase and private download verification. Activate only if all release requirements pass. A UK/US/EU buyer will still receive only methods actually available for the product/account and location.
- Use `status='archived'` to remove it from listings while retaining order and the exact file sold; never delete existing customer entitlements merely because a product didn't sell. Release dates are UTC calendar dates in this preview.
- Query verified order states in D1 for test counts: `SELECT product_id,state,count(*) AS orders,sum(amount) AS gross_minor_units,currency FROM digital_orders GROUP BY product_id,state,currency;` Pending/failed/expired/revoked are not completed sales. Different currencies must not be added together. Production analytics should reconcile refunds/net proceeds to Stripe and use dated cohorts.
- Preview user obtains a private confirmation URL with the order token in its fragment; the token is hashed in D1 and required for status/download. Test only; no recovery mail exists. Do not place buyer tokens in analytics or logs. A refund or dispute revokes future access; already downloaded files cannot be recalled.

## Launch gates (not completed)

The code intentionally rejects all live keys. Before any production implementation/activation:
- Confirm the exact Stripe seller account, Tax Settings, active registrations, legally appropriate tax code, currency/payments and tax treatment. Test tax calculations only in sandbox; do not incur live Tax calculation fees. Direct Stripe Checkout does not automatically make global sales tax-compliant. Swedish/EU B2C electronic services, OSS and relevant non-EU GST/VAT/sales-tax registration/reporting need review. A customer-selectable country is not a robust tax restriction. [Stripe Tax](https://docs.stripe.com/tax) / [Skatteverket internet sales](https://www.skatteverket.se/foretag/drivaforetag/branscher/ehandeltillprivatpersoner.4.96cca41179bad4b1aa8b90.html).
- Consider Stripe Managed Payments (merchant of record), subject to account, product, territory eligibility and explicit fee approval. [Eligibility](https://docs.stripe.com/payments/managed-payments/eligibility) / [Swedish pricing](https://stripe.com/se/managed-payments/pricing). It handles indirect tax in supported regions, not every jurisdiction and not income tax. Do not enroll or assume eligibility.
- Confirm complete digital purchase terms, legal seller identity, data retention and privacy disclosures, exact express immediate-delivery/withdrawal wording and consent record, durable-medium purchase confirmation with delivery instructions and complaint/refund support. Never describe all digital sales as nonrefundable. [Konsumentverket](https://www.konsumentverket.se/marknadsratt-foretag/telekom-elektronik-och-digital-underhallning-regler-for-foretag/).
- Create an idempotent email/recovery delivery flow for the verified buyer and make charge/refund/dispute reconciliation reliable; test notification failures and retries. The current preview neither sends email nor claims fulfillment beyond sandbox.
- Secure production deployment, rate limiting, backup, webhooks, separate credentials, API review, actual tax and end-to-end testing; then choose production routing such as sweforms.se/digital/ (and Studio navigation). Do not alter the production storefront until approval.

## Verification

Run `node digital/worker.test.mjs` on Node 24+. The automated in-memory SQLite/D1-shaped and Stripe/R2-mocked integration test exercises actual Worker routes and SQL. It is not a test of the account's real Stripe sandbox, Cloudflare deployment or physical shop. The frontend script is syntax checked; visual/browser and real remote purchase tests remain launch gates.
