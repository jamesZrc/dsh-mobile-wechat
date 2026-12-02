# tools

- `build.mjs` — inline `src/style.css` into `src/app.js` and write `client/client.js`.
- `shots.mjs` — capture the mobile screens from a running `dsh web` (Playwright + chromium).

```bash
node tools/build.mjs            # rebuild the browser bundle
node tools/build.mjs --check    # fail when client/client.js is stale
node tools/shots.mjs "<cookie>" docs
```
