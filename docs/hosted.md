# Hosted pilot runbook

## Choose the correct edition

| Edition | How to run | Data and access |
| --- | --- | --- |
| Show a business | `python scripts/offline.py ChurnIQ-Pilot.html` then open that file | Offline gym tour. No service credentials, account creation or payments |
| Static demo | Serve `web/` on localhost | No authentication of its own. Browser memory only. No external payment page |
| Private scoring API | `churniq.api:app` on loopback | Development and custom-model testing. Accepts records. Keep off the internet |
| Hosted business pilot | `docker compose up --build -d` with private settings | Email sign-in, isolated summaries and optional Paddle subscriptions. Separate origin from the static demo |

The hosted service does not mount the development prediction API. All CSV inputs, risk scores, identifiers and outcome comparisons are processed by the browser. Saving a report sends only the date, currency, counts, average risk, total revenue and estimated exposure. Aggregates are user-submitted and are not audited financial figures.

## Bring up an isolated instance

1. Use a dedicated machine or container service with persistent local disk. Copy `.env.example` to a private `.env` or supply equivalent settings through your host. Never commit credentials. Use one replica and one database per environment. The SQLite file in `/data` must be writable by UID 10001. Back up that volume, protect the backups and verify that restores work.
2. Set `APP_ORIGIN` to an HTTPS origin without a slash or path. Set `OPERATOR_NAME` and `SUPPORT_EMAIL` to the seller's actual public contact information. Generate `AUTH_SECRET` with `python -c "import secrets; print(secrets.token_urlsafe(48))"` in a private terminal. Keep it in the deployment secret store.
3. Use a verified mail sender for `MAIL_FROM`. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASSWORD` for authenticated STARTTLS mail, normally port 587. Codes last ten minutes with up to five attempts. Cookies expire after seven days. Use a mailbox you control for the first test.
4. Start with `BILLING_MODE=off`. Docker Compose binds only to `127.0.0.1:8000`. Put a TLS reverse proxy on the same host in front of it. Forward the correct Host header, strip untrusted forwarded headers, restrict proxy trust, cap request bodies and set rate limits at the edge. Never expose the raw Docker port. Verify that application logs do not capture codes, cookies, payment links, CSV files or email addresses.
5. Check `/health` through the intended hostname. Verify login, logout, failed login attempts, the anonymous demo, the CSV importer and access isolation. Confirm that a free account cannot read another user's reports. Keep pilot access limited until you are ready for customers.

## Configure Paddle sandbox

Use the [Paddle sandbox](https://sandbox-vendors.paddle.com/). The dashboard and all credentials must belong to the same environment.

- Create one recurring Pro price of USD 19 each month without a trial, price overrides or variable quantities. Use one unit. The service checks the base price, billing cycle, currency and trial before creating a transaction.
- Set the [default payment link](https://developer.paddle.com/build/transactions/default-payment-link/) to your own approved HTTPS origin plus `/checkout`. This path requires the correct signed-in ChurnIQ user and a server-created transaction. Keep this service separate from the owner-only demo. The provider needs a reachable webhook URL.
- Set `BILLING_MODE=sandbox`, `PADDLE_PRICE_ID`, `PADDLE_CLIENT_TOKEN` and `PADDLE_API_KEY`. The server needs to read prices and customer emails and create transactions and customer portal sessions. Only the client-side token appears on the checkout page.
- Subscribe a Paddle notification destination at `/api/paddle/webhook` to subscription creation and every subscription lifecycle update. Save its secret as `PADDLE_WEBHOOK_SECRET`. Keep the server clock synchronized. Pass the exact signed body through your proxy with its content length. See [signature verification](https://developer.paddle.com/webhooks/signature-verification) and [subscription provisioning](https://developer.paddle.com/build/subscriptions/provision-access-webhooks).
- Test with a real sandbox checkout. Authenticate with an email you control, use the same billing email, pay with Paddle test details and wait for a signed subscription event. Return to Workspace and select Refresh plan. A checkout page visit or client success event alone must leave the plan unchanged.
- Confirm a second account cannot read the first account's reports. Test saving, overwriting, clearing and reading reports, ongoing renewals, past-due status, pauses, cancellation, the end of a paid period and opening the billing portal. The portal checks the billing email. A mismatch requires the link in the payer's receipt or support.
- Test duplicate and out-of-order webhooks, declined cards, abandoned checkout and recovery. A repeated checkout request reuses the original transaction. Resolve a permanently invalid pending transaction in the provider dashboard before retiring its local mapping. Verify notifications and replay missed events from Paddle. The app has no scheduled reconciliation job. Use the provider dashboard for refunds or disputes and separately verify whether the subscription should be cancelled.

## Before accepting money

The repository tests use a fake mail delivery function and simulated signed notifications. They do not prove that a particular domain, merchant or email account works. Test your own configuration end to end.

- Review pricing, contact details, terms, refund language, data handling, retention, account deletion and applicable customer obligations. The included text is starter copy. Plan who handles support, refunds, incidents and failed renewals. Check current [Paddle website review requirements](https://www.paddle.com/help/start/account-verification/what-is-domain-verification) and complete seller verification.
- Evaluate on historical records from a consenting business and then on a later untouched month. Do not make claims of retained revenue or real-world accuracy from the synthetic demo. The hosted dashboard still scores with the synthetic model. A custom private API does not change that dashboard.
- If approved to launch, use a separate live database and real live credentials, a reviewed domain, an activated monthly price and the live notification destination. Require the operator to set `BILLING_MODE=live`, `POLICIES_APPROVED=yes` and `APPROVE_LIVE_BILLING=yes`. These switches do not verify external approvals. Keep a rollback plan. Switching off checkout alone does not cancel existing provider subscriptions.
