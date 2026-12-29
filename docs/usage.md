# Data and deployment guide

## Scoring format

Start with [the example CSV](../examples/customers.csv). Use comma delimiters, one record per line and UTF-8 encoding. Supply all eight columns, in any order. Simple quoted values are accepted. Use anonymous identifiers. Do not include extra columns, personal information, spreadsheet formulas or thousands separators.

| Column | Definition | Valid range |
| --- | --- | --- |
| `customer_id` | Unique pseudonymous ID | 1–64 ASCII characters, starting with a letter or digit. Spaces, dots, underscores and hyphens also permitted after the first character |
| `monthly_revenue` | Recurring USD, normalized to a month | 0–10,000,000 |
| `tenure_months` | Completed months as a customer | 0–1,200 |
| `inactive_days` | Days since the last activity, 0 means today | 0–3,650 |
| `active_days_30d` | Distinct active days in the last 30 days, including today | 0–30 |
| `tickets_30d` | Support tickets opened in the last 30 days | 0–1,000 |
| `failed_payments_30d` | Failed billing attempts in the last 30 days | 0–100 |
| `annual_plan` | Billing frequency | 0 monthly, 1 annual |

Use whole numbers except for revenue. With 11 days since last activity, at most 19 of the last 30 days can be active. Zero active days requires at least 30 days of inactivity. Browser imports are limited to 5,000 accounts and 2,000,000 bytes. Exported scores include additional columns, so use the original input for re-import.

## Training with your own history

1. Create a local `private/` folder in the repository root. It is ignored by Git. Keep your own access controls and backups.
2. Prepare `private/history.csv` with the eight columns above, plus `snapshot_date` (YYYY-MM-DD) and `churn_30d` (1 if the account cancels in the following 30 days, otherwise 0). Use only inputs known at the snapshot. Exclude snapshots with incomplete follow-up, and use each customer ID once.
3. Include at least eight distinct dates. Dates 31 days apart simplify splitting. The training script partitions unique dates into approximately 60%, 13%, 13% and 13% windows, dropping rows that overlap the next window's label boundary. Each remaining partition must contain 50 or more rows and both classes. These are minimum code checks, not a sample-size recommendation.
4. Run `python -m churniq.train --csv private/history.csv --out private/model.json`. Inspect the metrics for the most recent holdout before relying on the scores.
5. Start a new terminal with the Python environment active. Choose the relevant command below.

**Windows PowerShell**

```powershell
$env:CHURNIQ_MODEL = "private/model.json"
python -m uvicorn churniq.api:app --host 127.0.0.1 --port 8000
```

**macOS / Linux**

```sh
CHURNIQ_MODEL=private/model.json python -m uvicorn churniq.api:app --host 127.0.0.1 --port 8000
```

Check that `/health` returns `"data": "custom"`. Custom mode serves only the API and API docs. This keeps private models out of the static dashboard, which always uses synthetic weights. To restore the demo server, unset the variable in a new shell and restart.

## Serving and checkout

Everything in `web/` is visible to its visitors, including the synthetic model. Serve only this folder for a static deployment. Keep the unauthenticated FastAPI service bound to loopback unless you add authentication, authorization, request limits and appropriate data-handling controls.

`web/config.mjs` has an empty `checkoutUrl`. This keeps Buy Pro in preview mode. An HTTPS hosted checkout URL enables an outbound purchase link. The shown $19 monthly price is illustrative. Before enabling purchases, match the offered price, arrange fulfillment, implement verified payment events and subscription access on a backend, and test with your provider's sandbox. Never commit secrets. The planner in this version is freely accessible to demo users.
