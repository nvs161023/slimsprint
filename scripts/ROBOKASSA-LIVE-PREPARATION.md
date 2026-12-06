# Robokassa: production preparation (NOT enabled)
Branch only; no deployment, no actual credentials or transactions. Keep stage integration unchanged.
## Product
One purchase, 799 RUB launch price for 30 days, no recurring charge. Planned regular price after the launch offer is 1,799 RUB; savings are exactly 1,000 RUB. The comparison is not a claim of past sales at 1,799 RUB. No countdown, fictitious scarcity or automatic increase; any future price change requires a separate server, checkout, legal and UI update. A renewal adds 30 days to max(current paid expiration, confirmation time). Payment UI reads the server only; browser return never grants access. Separate live invoice index and immutable paid order history in the account row, with one active pending invoice. Stale checkout intent conflicts after payment or confirmed closure; concurrent retries reuse the existing invoice. UI shows pending/closed/active/expired state, consent, readable price, help, refund terms and history. Last 12 paid orders are shown with confirmed refund totals and termination state; server retains up to 120 orders and 64 refund records per order and then fails closed for manual support.
## Production infrastructure (not provisioned by this branch)
Separate production account function, YDB table, email worker and queue, minimal runtime permissions, origin https://slimsprint.ru, ACCOUNT_DEMO=0; configure API gateway at api.slimsprint.ru, routes matching stage plus signed POST /payment/result. Verify CORS, cookies, mail, rate limits, auth, backups and monitor. Do not copy stage data or secrets. Deploy account assets only after production API is independently verified.
## Robokassa
Merchant slimsprint.ru, SHA256 if configured in Robokassa. Separate live secrets in Lockbox:
ROBOKASSA_LIVE_PASSWORD1 and ROBOKASSA_LIVE_PASSWORD2.
ROBOKASSA_LIVE_MERCHANT=slimsprint.ru
ROBOKASSA_LIVE_HASH=sha256
ROBOKASSA_LIVE_CONFIGURED defaults disabled; configure only when callback is operational.
ROBOKASSA_LIVE_CHECKOUT_ENABLED defaults disabled; can pause new sale creation without stopping valid existing callbacks.
ROBOKASSA_LIVE_RECEIPTS_CONFIRMED defaults disabled and must remain disabled until Robokassa confirms the correct receipt payload for this NPD store, including product name, buyer receipt delivery, and FNS registration. Current signed request includes Description (Russian service name) and verified email; exact NPD Receipt requirements need provider confirmation, not assumed from 54-FZ documentation.
Dedicated production ResultURL https://api.slimsprint.ru/payment/result POST and SuccessURL/FailURL https://slimsprint.ru/account/ GET. Since the merchant currently points to stage, do not switch until stage acceptance is finished and the production callback is verified; keep separate merchant if ongoing stage payment tests are necessary. Never reuse live keys in stage. Do not publish real keys in GitHub or browser JS.
## Launch blockers
- Production infrastructure / domain and legal page update (currently sales closed).
- Confirm Robocheki SMZ applies to this merchant, exact receipt payload and responsibility, wording of receipt, email delivery, recording in My Tax; perform controlled reconciliation.
- Refunds and disputes: the read-only status check and operator runbook are prepared (see below). Internal atomic entitlement adjustment and refund history are implemented and tested offline. Separate local operator CLI implemented and tested offline; it checks provider payment and refund status twice, obtains explicit manual cabinet binding attestation, previews the ledger and uses revision-bound commit. Still provision a dedicated production YDB operator identity and verify access scope, real provider responses and the supervised workflow. Do not expose it through the account API. Confirm NPD receipt correction. No automatic money movement, real provider execution or provisioned operator credentials.
- Read-only reconciliation can detect provider/local discrepancies and uncertain state. Operator recovery for a confirmed paid pending invoice is implemented and tested offline using the same atomic transition as signed ResultURL. Still validate real provider responses and the supervised workflow, and validate the operator-only closure workflow (provider state 10 twice plus written confirmation the exact old URL is permanently unpayable and no funds are pending/received); automatic cancellation/expiry is not enabled; never silently create another bill after uncertain payment. Support can review via invoice number, no card information.
- Production authorization, explicit approval for activation and one controlled actual payment; verify receipt, account entitlement and reconciliation, then enable public sales. Never launch while any blocker remains.
## Operator status checks
See [Russian operator runbook](ROBOKASSA-OPERATOR-RUNBOOK.md). The Python standard-library tool checks OpStateExt and existing refund request status only; it is not connected to the public API or YDB. Live requests require explicit opt-in; no live calls are made in CI. See the runbook for the separate interactive operator CLI (inspection, preview, recording an existing confirmed refund).
## Local validation
node --test backend/account/auth/core.test.js backend/account/auth/live-payments.test.js backend/account/payment-core.test.js scripts/test-payment-operator.cjs
python scripts/test_robokassa_reconcile.py (offline synthetic response fixtures and mocked transport).
python scripts/test-live-payment-ui.py (Playwright Chromium, all requests intercepted, synthetic account state).
Official provider references:
https://docs.robokassa.ru/ru/pay-interface
https://docs.robokassa.ru/ru/notifications-and-redirects
https://robokassa.com/online-check/robocheck-smz/
