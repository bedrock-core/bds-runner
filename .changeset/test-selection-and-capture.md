---
"@bedrock-core/bds-runner": patch
---

Give each selected GameTest its own idle window within the shared deadline. A late pass cannot change a timed-out result. Retain profiler output and report capture failures, preserve cancellation during debugger attachment and release the server on interrupted runs.
