# Stage boundary health checks

The monitor is limited to the public stage account page, its versioned assets,
its pinned API config and the stage /session endpoint. It never uses real
accounts, sends email, invokes the timer, writes to YDB, or touches production.
One newly generated synthetic token per run exercises the read path without
creating a session. Only status, timings, fixed diagnostic categories and the
operational heartbeat timestamp are reported. Raw response bodies, headers,
credentials, and untrusted strings are never included in the report.

Run locally or in a trusted runner:
```sh
python3 -B .github/scripts/test-stage-health.py
python3 -B .github/scripts/stage-health.py --samples 3
```

A successful HTTP 401 alone is not proof of storage health. The diagnostic
response must indicate readable storage, an active healthy heartbeat less
than 15 minutes old, and the correct auth/CORS/cache contract. Static HTML must
reference exactly one versioned account JS and CSS; both downloaded assets must
match their SHA-256 filename prefixes and immutable cache policy. The config
must point only at the stage API and HTML/config must be revalidated or not stored. Checks never follow redirects.

Exit codes: 0 = all checks passed; 1 = at least one hard failure; 2 = at least
one otherwise successful storage check took 10 seconds or longer. The threshold
is a provisional investigation trigger, not a measured SLA. Any single failure
is retained, never silently averaged or retried away. The median includes all
storage samples, not only successes. The small sample is not an uptime estimate.

The monitor runs on changes to its workflow/script/tests, and after stage
frontend/backend publication. Logs and the standalone workflow artifact contain
sanitized results. GitHub scheduled workflows require the default branch;
do not change main solely to schedule this stage monitor. Use an authorized
external hourly runner if periodic checks are required. No cloud IAM
permissions are necessary. If storage remains unreadable, inspect existing
YDB/Function metrics and Monium logs with a read-only cloud account; do not
infer a root cause from the probe alone or automatically redeploy.

Review periodic coverage and failed checks over at least 24 hours before
raising the reliability audit score. Successful reads do not verify writes,
email delivery or a complete authenticated user journey.
