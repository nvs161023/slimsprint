# Production auth pilot (not full account release)

PROD API now points at candidate tag; operator confirmed public PROD/STAGE own-origin 401 and cross-origin 403, registration 202 and email receipt. Existing email verification uses /account/#action=verify&email=...&token=... .

Pilot keeps the current public landing/account placeholder, demo, legal pages and payment button disabled. Only an email challenge fragment opens an additional form, no automatic POST. The fragment is cleared and token kept only in memory. Server validates token/password; successful confirmation permits login, session confirmation and logout. No public registration, workspace, entitlement grant, payment or reminder code added. URL shape is not access control; this is a narrow public page, not a private tester environment. Backend registration endpoint already exists. No credentials or real test email included in source or tests.

Deploy only after CI passes and review of the production change. Live browser verification, email link expiry and session behavior remain unverified. Full release branch remains separate. No merge or cloud resource changes in this commit.

Follow-up candidate: normal account visits restore existing cookie session with GET /session, or show login if expired; password minimum six. Deploy only after matching backend (30-day cookie and session expiration, short password validation) has passed CI and been deployed. Existing 8-hour cookies are not retroactively extended. No public registration or payments added.
