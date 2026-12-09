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

## Next action

Review the release dependency manifest and deployed backend contract; then port only reviewed account changes into this branch and run CI. A successful unauthenticated smoke check is not authorization to release.
