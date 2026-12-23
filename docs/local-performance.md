# Local performance optimizations

The checkpoint contract, model prompts and outputs, history-query defaults, source authorization and publication binding are unchanged. This update removes deterministic local work:

- Account for passage budgets without repeatedly rebuilding concatenated text.
- Retrieve the newest matching evidence grant from the journal without retaining unrelated rows.
- Stream history-index matching and append metadata rather than retaining full projected text for every event.
- Skip the unused readable-text projection when returning canonical evidence; readable export remains available.
- Retrieve the exact publication-operation row shared with the evidence lookup mechanism.

Large-file lookups retain the existing full-loader fallback for unusually shaped or changing files. Worst-case scans can still be linear. These are local CPU/allocation improvements, not a claim of lower model fees or end-to-end latency.

Validation: the locked dependency test suite passes all 604 tests, including exact row selection, UTF-8 evidence, source integrity, history matching, publication binding and passage accounting.
