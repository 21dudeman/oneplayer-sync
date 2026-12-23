import { parse } from "yaml";

function lrcTime(milliseconds) {
  const centiseconds = Math.floor(milliseconds / 10);
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = Math.floor((centiseconds % 6000) / 100);
  const fraction = centiseconds % 100;

  return (
    String(minutes).padStart(2, "0") + ":" +
    String(seconds).padStart(2, "0") + "." +
    String(fraction).padStart(2, "0")
  );
}

function toEnhancedLrc(document) {
  if (!Array.isArray(document?.lines)) return null;

  const hasWordSync = document.lines.some(
    line => Array.isArray(line?.words) && line.words.length > 0
  );
  if (!hasWordSync) return null;

  const output = [];

  for (const line of document.lines) {
    const words = line?.words;

    if (Array.isArray(words) && words.length > 0) {
      const lineStart = Number.isFinite(line.start_ms)
        ? line.start_ms
        : words[0]?.start_ms;
      if (!Number.isFinite(lineStart) || lineStart < 0) continue;

      const timedWords = words
        .filter(word =>
          typeof word?.text === "string" &&
          Number.isFinite(word.start_ms) &&
          word.start_ms >= 0
        )
        .map(word => `<${lrcTime(word.start_ms)}>${word.text}`)
        .join("");

      if (timedWords) output.push(`[${lrcTime(lineStart)}]${timedWords}`);
    } else if (
      typeof line?.text === "string" &&
      Number.isFinite(line.start_ms) &&
      line.start_ms >= 0
    ) {
      output.push(`[${lrcTime(line.start_ms)}]${line.text}`);
    }
  }

  return output.length ? output.join("\n") : null;
}

// Quality: 3 = word sync, 2 = line sync, 1 = plain text.
function classifyLyricsDb(body) {
  if (typeof body !== "string" || !body.trim()) return null;

  const lines = body.split(/\r?\n/);
  const lineTimestamp = /^\s*\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/;
  const wordTimestamp = /<\d{1,3}:\d{2}(?:\.\d{1,3})?>/;

  const lyricLines = lines.filter(line => lineTimestamp.test(line));
  if (lyricLines.some(line => wordTimestamp.test(line))) {
    return { text: body, quality: 3, source: "LyricsDB" };
  }
  if (lyricLines.length > 0) {
    return { text: body, quality: 2, source: "LyricsDB" };
  }
  return { text: body, quality: 1, source: "LyricsDB" };
}

function textResponse(body, status = 200, source = null) {
  const headers = {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": status === 200 ? "public, max-age=3600" : "no-store"
  };
  if (source) headers["X-Lyrics-Source"] = source;

  return new Response(body, { status, headers });
}

async function fetchLyricsDB(artist, title) {
  const api = new URL("https://lyricsdb.kollod.dev/api/lyrics/fuzzy");
  api.searchParams.set("artist", artist);
  api.searchParams.set("title", title);
  api.searchParams.set("format", "lrca2");

  const response = await fetch(api, {
    headers: { "Accept": "text/plain" },
    signal: AbortSignal.timeout(9000)
  });

  if (!response.ok) return null;

  const body = await response.text();
  if (!body.trim()) return null;

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return null;

  return classifyLyricsDb(body);
}

async function fetchLrclib({ artist, title, album, duration }) {
  const api = new URL("https://lrclib.net/api/get");
  api.searchParams.set("artist_name", artist);
  api.searchParams.set("track_name", title);
  if (album) api.searchParams.set("album_name", album);

  if (duration && Number.isFinite(Number(duration)) && Number(duration) > 0) {
    api.searchParams.set("duration", duration);
  }

  const response = await fetch(api, {
    headers: {
      "Accept": "application/json",
      "Lrclib-Client": "OnePlayer-Lyrics-Proxy/1.2"
    },
    signal: AbortSignal.timeout(9000)
  });

  if (!response.ok) return null;

  const data = await response.json();

  // LRCLIB word-sync is stored as Lyricsfile YAML.
  if (data.hasWordSync && typeof data.lyricsfile === "string") {
    try {
      const lyricsDocument = parse(data.lyricsfile);
      const enhancedLrc = toEnhancedLrc(lyricsDocument);
      if (enhancedLrc) {
        return { text: enhancedLrc, quality: 3, source: "LRCLIB" };
      }
    } catch {
      // Malformed Lyricsfile: continue to line-level or plain lyrics.
    }
  }

  if (typeof data.syncedLyrics === "string" && data.syncedLyrics.trim()) {
    return { text: data.syncedLyrics, quality: 2, source: "LRCLIB" };
  }

  if (typeof data.plainLyrics === "string" && data.plainLyrics.trim()) {
    return { text: data.plainLyrics, quality: 1, source: "LRCLIB" };
  }

  return null;
}

export default {
  async fetch(request) {
    const incoming = new URL(request.url);

    if (request.method !== "GET") {
      return textResponse("Method not allowed", 405);
    }

    const artist = incoming.searchParams.get("artist")?.trim();
    const title = incoming.searchParams.get("title")?.trim();
    const album = incoming.searchParams.get("album")?.trim() || "";
    const duration = incoming.searchParams.get("duration") || "";

    if (!artist || !title) {
      return textResponse("Missing artist or title", 400);
    }

    // Query both providers so synchronization quality can be compared globally.
    // Promise.allSettled ensures one provider failure never suppresses the other.
    const results = await Promise.allSettled([
      fetchLrclib({ artist, title, album, duration }),
      fetchLyricsDB(artist, title)
    ]);

    const candidates = results
      .filter(result => result.status === "fulfilled" && result.value)
      .map(result => result.value);

    if (candidates.length > 0) {
      // Prefer word sync over line sync over plain text. On equal quality,
      // prefer LRCLIB because its lookup can use album and duration.
      const sourcePriority = { LRCLIB: 0, LyricsDB: 1 };
      candidates.sort((a, b) =>
        b.quality - a.quality || sourcePriority[a.source] - sourcePriority[b.source]
      );

      const best = candidates[0];
      return textResponse(best.text, 200, best.source);
    }

    return textResponse("Lyrics not found", 404);
  }
};
