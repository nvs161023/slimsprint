# Automatic production workspace pilot
- Existing production API stays on its pinned tags. No gateway or cloud changes.
- The public Pages tree contains only account shell, loader and presentation scripts, not the paid catalog. Source release is fixed to e8a7a7dbcb4c445205f0025e31bdbced032ed4fe and runtime bytes are verified before execution.
- Session restore, login and entitlement activation automatically open the workspace. An account with no saved profile opens the actual workspace immediately; the original first-time safety acknowledgement is integrated into the profile and blocks automatic nutrition calculation until confirmed. An existing saved profile does not repeat it each visit. Recheck remains available. Do not treat this as medical clearance.
- No persistent cache of paid assets or tokens is created. Photos use lazy authenticated requests, four in flight, frame-scoped blob URLs. Device notification worker contains no catalog; production email reminders and payment remain disabled.
- The previous diagnostic checks remain available only in old cached pages; new HTML has no such controls. Test with synthetic profile data until privacy documentation for full account processing is reviewed.
- Public GitHub history and branches still expose old recipe source. No claim of catalog confidentiality until source repository exposure is resolved. No sales launch.
- Browser tests use exact pinned workspace assets and simulated API responses; live integrated workspace, saving and isolation still require validation.
