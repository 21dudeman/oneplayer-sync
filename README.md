# OnePlayer Lyrics Worker

A Cloudflare Worker endpoint for OnePlayer. It queries LRCLIB and LyricsDB, then selects the best available result by synchronization quality.

## Provider and quality priority

Both providers are queried for each request. The Worker ranks all usable results globally:

1. **Word-synchronized lyrics** (Enhanced LRC / LRC A2).
2. **Line-synchronized lyrics** (standard LRC).
3. **Plain lyrics** (no timestamps).

When both providers return the same synchronization quality, **LRCLIB wins** because its exact `/api/get` lookup can use artist, title, album and duration. LyricsDB is the coverage fallback and uses fuzzy artist/title matching.

LRCLIB's word-synchronized Lyricsfile YAML is converted to Enhanced LRC. LyricsDB is requested in its native `lrca2` format; the Worker detects whether the returned text actually contains word-level, line-level, or no timestamps.

## Deploy / update

1. Replace the contents of your existing GitHub repository with these files, keeping the same paths:
   - `package.json`
   - `wrangler.jsonc`
   - `src/index.js`
2. Commit and push the changes. If your Cloudflare Worker is connected to that GitHub repository, the configured deployment workflow should deploy the update. Otherwise, in the project directory run:

   ```sh
   npm install
   npx wrangler deploy
   ```

3. No new Cloudflare secrets, API keys, databases, or environment variables are required.

## OnePlayer configuration

No change is required if the existing custom lyric endpoint already points to this Worker and sends these query parameters:

```text
https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/?artist={artist}&title={title}&album={album}&duration={duration}
```

Set the response/lyric format to plain text / LRC, not JSON. Do not configure a JSONPath expression. The Worker returns the lyric body directly.

If your current OnePlayer URL differs, keep your existing Worker hostname and preserve the four query parameters above.

## Diagnostics

Successful responses include an `X-Lyrics-Source` response header with either `LRCLIB` or `LyricsDB`. OnePlayer may not display this header, but it can be inspected with a browser or HTTP client.
