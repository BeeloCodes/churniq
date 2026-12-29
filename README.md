# ChurnIQ

[![Test ChurnIQ](https://github.com/BeeloCodes/churniq/actions/workflows/ci.yml/badge.svg)](https://github.com/BeeloCodes/churniq/actions/workflows/ci.yml)

**Which customers should a retention team contact first?** ChurnIQ estimates the probability that an account will cancel in the next 30 days. It ranks accounts by the monthly revenue exposed to that risk and shows which features moved each prediction.

![ChurnIQ synthetic test results and observed versus predicted churn by risk band](docs/results.svg)

The bundled model learns from **15,000 synthetic subscription records**. All figures describe the simulation. A real deployment needs labeled customer history, a fresh time-based evaluation and monitoring.

## Try the monthly membership pilot

A gym owner can start with observed failed payments and 14 days of inactivity, check an individual score, export a follow-up list and compare model estimates with historical cancellations. Run the following from the repository root with Python 3.12. No package installation is needed for this version.

```sh
python scripts/offline.py ChurnIQ-Pilot.html
```

Open the resulting HTML file in a browser. This self-contained demo uses 240 fictional gym members and monthly fees in EGP. Select **36 had a failed payment**, then **M-0021**. Choose **Workspace → Run gym example** for a separate 300-account outcome check. The page can also load pseudonymous CSVs without uploading them. Refreshing discards in-tab changes.

The optional [hosted edition](docs/hosted.md) adds email sign-in, account-scoped monthly summaries, Paddle checkout and signed subscription updates. It requires a separate HTTPS deployment. All payments are off by default.

## Try the static dashboard

With Python 3.12 installed, open a terminal in the repository root.

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory web
```

Open [localhost:8000](http://127.0.0.1:8000). The dashboard uses a pre-trained JSON model and no external services.

1. In **Customers**, search for **Orbit Labs**. Open the row and select **Test a scenario**.
2. Change failed payments from 2 to 0 and select **Predict churn**. The estimated risk moves from 97.1% to 52.6%. This shows model sensitivity. It cannot tell us how much a billing intervention will help.
3. Import [customers.csv](examples/customers.csv) for a 12-account example. Expect one high-risk account and about $338 of monthly revenue at risk. The browser processes the file in memory.
4. Use **Export** to download scores, or open **Buy Pro** to preview a capacity-limited outreach list. The demo takes no payments.

## How it works

| Stage | Implementation |
| --- | --- |
| Data | [Typed schema](churniq/schema.py), seeded simulator, one row per account |
| Training | [Chronological splits](churniq/train.py), standardized logistic regression vs gradient-boosted decision stumps |
| Calibration | Sigmoid calibration on a separate cohort, followed by a final holdout |
| Inference | [Python](churniq/predict.py) and [browser](web/engine.mjs) implementations of the same additive model |
| Explanations | Exact per-feature contributions in log-odds, centered on training averages |
| Delivery | Responsive static dashboard, FastAPI endpoints, Docker and GitHub Actions |

The score and the contact order answer different questions. An account paying $500 at 40% risk has $200 of expected monthly loss. One paying $50 at 90% risk has $45. ChurnIQ prioritizes the first by default. The table also supports sorting by probability.

## Benchmark

On the selection cohort, boosted stumps achieved **0.380 log loss** compared with **0.399** for logistic regression. The calibrated winner had the following results on the newest 2,000 accounts.

| Metric | Result | Interpretation |
| --- | ---: | --- |
| ROC-AUC | 0.864 | Ranking quality across thresholds |
| Average precision | 0.763 | Test churn prevalence was 26.05% |
| Brier score | 0.113 | A constant training-rate prediction scored 0.193 |
| Lift in the top 10% | 3.49× | 182 of the highest-scored 200 accounts churned in the simulation |

See the [model card](docs/model-card.md) for the split dates, assumptions and calibration gaps.

## Run the API and retrain

```sh
python -m venv .venv
# Windows PowerShell
.venv\Scripts\Activate.ps1
# macOS or Linux users should run source .venv/bin/activate instead.
python -m pip install -r requirements.txt
python -m uvicorn churniq.api:app --host 127.0.0.1 --port 8000
```

Stop the static server first if it is already using port 8000. Open [interactive API docs](http://127.0.0.1:8000/docs) to try `POST /api/predict` or `POST /api/batch`. The API accepts JSON, while the dashboard scores CSV files locally.

```json
{
  "customer_id": "C-1042",
  "monthly_revenue": 149,
  "tenure_months": 5,
  "inactive_days": 11,
  "active_days_30d": 4,
  "tickets_30d": 2,
  "failed_payments_30d": 0,
  "annual_plan": 0
}
```

For batch scoring, wrap up to 5,000 unique account objects in `{"customers": [...]}`. Check `GET /health` to see the active model source.

```sh
# Regenerate the synthetic model, dashboard cohort and README chart
python -m churniq.train
python scripts/plot_report.py

# Train a separate model from private labeled history
python -m churniq.train --csv private/history.csv --out private/model.json
```

Follow the [data and deployment guide](docs/usage.md) for field definitions and private API configuration.

## Verify

```sh
python -m unittest discover -s tests -v
node --test tests/*.test.mjs
docker build -t churniq .
docker run --rm -p 127.0.0.1:8000:8000 churniq
```

The test suite retrains the model, checks that labels mature before each split, validates malformed inputs and compares Python and JavaScript scores on every demo row. CI uses Python 3.12 and Node 22.

## Scope

The original scoring API is for loopback use. The dedicated hosted service excludes that API. The offline and static editions preview reports without accepting money. Tests use simulated mail and billing events. Seller onboarding, policy review, real provider tests and evidence from a real pilot are still necessary before launch.

The bundled [DM Sans](web/assets/OFL.txt) font and [Lucide](web/assets/lucide-LICENSE.txt) icons retain their respective licenses.
