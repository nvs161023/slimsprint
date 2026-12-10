# Production account release gate

Status: NOT READY FOR PUBLIC RELEASE. Payments remain disabled.

## Verified 2026-12-09 (operator Cloud Shell output)

- PROD https://api.slimsprint.ru/session: HTTP 401 without a session, expected origin https://slimsprint.ru, gateway d5dphennbiadnmfok91r, served OK.
- STAGE https://api-stage.slimsprint.ru/session: HTTP 401 without a session, expected origin https://stage.slimsprint.ru, gateway d5dcjci0mdcoksp61r5i, served OK.
- PROD preflight /login returned 204; absent X-SS-Request returned 403 csrf; SSL and public DNS were verified.
- PROD gateway uses existing private production account function; function-specific invoker access was granted to the new gateway service account. No key creation required.
- These checks do not prove authenticated account isolation, database separation, or mail/payment behavior.

## Release constraints

- Branch based on main to retain public demo, legal pages and landing changes. Do not merge account-authentication or recipe-library-1500 wholesale: their compared heads were identical at inspection and main was three commits ahead of their common ancestor.
- Reconcile account UI, workspace assets, catalog, images and server contract as a complete dependency set. Preserve main's public demo and legal changes.
- Keep production payments disabled, no real invoices, no ad traffic. Do not enable staging-only demo entitlements or payment UI in production.
- Verify deployed production function version and allowed routes against candidate UI. Production gateway currently has 11 paths and 22 integrations per operator export.
- Verify production and staging backend origin, database/table, mail queue, secrets and session scope without exposing secret values. Never point production UI to staging.
- Test both positive and negative CORS, CSRF, account A/B isolation, login/logout, verification/reset email links, expiry, locked access, persistence and mobile UX using controlled test accounts before launch.
- Old gateway remains in place until rollback/cleanup is reviewed; no automatic deletion.
- Do not publish this candidate or enable payments until release checks pass.

## Candidate CI evidence (2026-12-09)

- Candidate commit `89f5c569354b23cc177067126d0bc81245337525`; [run 48317651435](https://github.com/nvs161023/slimsprint/actions/runs/48317651435) completed successfully.
- 99/99 functional tests, catalog consistency, account/workspace builds and both Chromium browser regressions passed. Browser tests use local mock storage and mail, not production.
- Source snapshot contains 1098 recipes, 252 ingredients, and 1098 matching image paths. Actual deployed catalog and function code version remain unverified.
- Production UI config remains disabled, live payment and reminders not enabled, main unchanged by this release work.

## Next action: read-only cloud audit

- Inspect the `$latest` versions of PROD account function `d4e9oludrca089etnfcq` and STAGE account function `d4evifqbkvc5cv77qm98` using the operator's Cloud Shell. Print only allowlisted metadata, origin and boolean checks; do not print environment variables, secret references or credentials in full.
- Compare configured YDB document endpoint/table pairs, mail queue URLs, runtime service accounts and Lockbox bindings. Configuration separation is not yet a proof of data isolation or secret-value uniqueness.
- Confirm deployed build provenance or prepare a separately tested version with known catalog and rollback strategy before publishing. No cloud writes, test payments or live registration until the next controlled test plan.


## Cloud rollback evidence (operator screenshots, 2026-12-09)

- Both environments report expected origins and demo flags, different YDB endpoint/table pairs, different queue URLs, different runtime service accounts and disjoint Lockbox secret IDs. This is configuration evidence, not proof of data isolation or secret-value uniqueness.
- PROD runtime nodejs22, entrypoint index.handler; build SHA not recorded. Original version `d4eev7kver22f8ce0ja4` tagged `prod-before-release-20261209`.
- Both production gateways reported pinned successfully to the rollback tag (22 integrations each); gateway specs backed up in operator Cloud Shell. Post-pin public smoke checks pending. A function tag is not a database backup.
- Candidate packaging is source-only after successful CI; it produces a ZIP, generated npm lockfile, commit provenance and checksums. No cloud credentials, deployment, live invoices, or DB operations are involved. Packaging itself must pass before any upload to Yandex Cloud. Review the dependency lock and preserve existing runtime configuration before creating a new version. Do not update the mail worker as a side effect.

## Controlled full account pilot — 2026-12-10

Operator confirmed production registration, verification email, login, restored browser session, logout, repeat login and recovery on the test account. Build e13be144a5b2f13644fadd6539f213988b1b2c16 passed 100 functional tests and Chromium checks; operator switched all 22 PROD gateway integrations to prod-auth-e13be144. Pilot UI follows main auth-pilot history. Do not change the production backend, grant entitlements through the browser, enable demo, or activate payments.

Owner pilot requires one verified production account with a bounded accessUntil set by an authorized operator via Document API conditional update. No email or credentials committed. The UI checks /session and /workspace server authorization. The production workspace loader also rejects ordinary direct navigation without an account host. This is a UI guard, not private file delivery: GitHub Pages and the public source repository expose static JS and recipe resources. Do not merge/publish if confidentiality of the full recipe corpus is required; move protected assets to authenticated delivery and review repository visibility first. No genuine health data during pilot until privacy documents and handling are reviewed. Keep public three-day demo and disabled payment. Real two-account persistence/isolation, logout and denied workspace still need verification. Main deployment requires successful checks and a decision on static catalog visibility.
