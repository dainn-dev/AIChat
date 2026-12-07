# Billing reconciliation runbook

## Daily margin report

Run after the UTC day closes:

```bash
npm run billing:daily-report -- --date=2026-12-05
```

The report groups settled/expired usage by SKU and by opaque user UUID. It contains request counts, VND revenue, provider cost, VND-equivalent cost, margin ratio, and an `alert` flag. It never contains request text, contact labels, email addresses, or provider credentials.

Investigate when:

- an SKU has margin below `1.5×`;
- one user consumes at least `100,000₫` of provider cost in a day;
- provider usage is unexpectedly zero for a SKU that should call a provider.

## Monthly provider reconciliation

1. Export the prior month from the LLM gateway and Soniox billing consoles.
2. Compare invoice totals with `SUM(provider_cost_micro_usd)` by provider/model and audio duration in `usage_events`.
3. Insert a **new** immutable `provider_prices` version. Never update historical rows.
4. Recalculate the VND cost-plus rates and insert a **new** `price_book` version with the chosen USD/VND rate. Never edit a released version.
5. Run the shadow and daily reports against the new rows before making the new version active.
6. Record invoice references, the effective date, exchange rate, and reviewer in the operations ticket. Do not store invoices or credentials in the repository.

Soniox translated-audio pricing must be checked against the actual invoice before changing `speech.translate`. Until confirmed, retain the published rate.
