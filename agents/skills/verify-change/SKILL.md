---
name: verify-change
description: After implementation, before declaring work done: pick and run the smallest relevant just target.
---

# Verify a change

Use after implementation and before declaring work complete.

1. Inspect the changed paths and choose the smallest relevant `just` target.
2. Run `just quality-fast` for ordinary frontend/backend changes. Run `just quality` when a Docker image, transform compilation, database integration, or release path changed.
3. Report the exact command and result. Do not claim verification when a required command was skipped or failed.
4. Treat existing unrelated failures as blockers only when they prevent the relevant target from running; report them separately.
