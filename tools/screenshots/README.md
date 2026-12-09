# Screenshot harness

These three files produce the images under `images/` and `images/zh/`. They run inside an
`orbi-build/orbi-cloud` checkout, against its local e2e worker and fixture tenants, so no real
customer data appears in any image. Page content is driven only by mock GitHub responses and
local D1 rows; the scripts never rewrite DOM text or styles.

| File | What it is |
|---|---|
| `docs-shots.mjs` | The capture script: scenes, viewport, card-level clips |
| `e2e-docs-mock-local.mjs` | A mock GitHub on top of the repository's own `e2e/mock-github.mjs`: the status-page GraphQL batch, the engine label table and the demo tickets of each scenario |
| `e2e-docs-comments-local.py` | Renders progress, blocked and needs-detail comments with the engine's own functions, so their hidden markers match production |

## Run

1. Check out `orbi-build/orbi-cloud` at the version you are documenting and `orbi-build/orbi`
   next to it (the label table and comment renderer come from the engine; set
   `ORBI_ENGINE_CHECKOUT` if it lives elsewhere).
2. Copy the three files into the root of the `orbi-cloud` checkout. Do not commit them there.
3. In that checkout: `npm ci`, then `npm run dev:e2e` in one terminal.
4. In another terminal, capture both languages:

   ```bash
   DOC=doc-needs-attention,doc-project-card,doc-setup-checklist,doc-usage,doc-versions,doc-suggestions,doc-install-app,doc-connect,doc-draft-entry,doc-draft-question
   node docs-shots.mjs --out /tmp/shots/en --locale en --only "$DOC"
   node docs-shots.mjs --out /tmp/shots/zh --locale zh --only "$DOC"
   ```

5. Copy each `doc-<name>.png` to `images/<name>.png` (English) and `images/zh/<name>.png`
   (Chinese); `doc-needs-attention` becomes `status-needs-attention`, and likewise for
   `project-card`, `setup-checklist`, `usage`, `versions` and `suggestions`.

Without `--only` the script also writes whole-page scenes and a `.txt` of each page's text,
which is what the documentation wording is checked against.

The script blocks the page's analytics relay (`/api/ph/`), so a capture run sends nothing to
the real analytics service.
