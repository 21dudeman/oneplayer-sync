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

// Detect broad writing systems so fuzzy-provider translations in a different
// script (for example, Chinese lines appended to English lyrics) can be removed.
// This deliberately does not attempt to distinguish languages sharing a script.
const SCRIPT_PATTERNS = {
  Latin: /\p{Script=Latin}/u,
  Cyrillic: /\p{Script=Cyrillic}/u,
  Greek: /\p{Script=Greek}/u,
  Hebrew: /\p{Script=Hebrew}/u,
  Arabic: /\p{Script=Arabic}/u,
  Devanagari: /\p{Script=Devanagari}/u,
  Thai: /\p{Script=Thai}/u,
  Hangul: /\p{Script=Hangul}/u,
  CJK: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
};
const LETTER = /\p{L}/u;
const LRC_PREFIX = /^\s*\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/;
const WORD_TIMESTAMP = /<\d{1,3}:\d{2}(?:\.\d{1,3})?>/g;

function scriptCounts(text) {
  const counts = Object.create(null);
  for (const char of text) {
    if (!LETTER.test(char)) continue;
    for (const [script, pattern] of Object.entries(SCRIPT_PATTERNS)) {
      if (pattern.test(char)) {
        counts[script] = (counts[script] || 0) + 1;
        break;
      }
    }
  }
  return counts;
}

function dominantScript(counts, conservative = false) {
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  const total = ranked.reduce((sum, entry) => sum + entry[1], 0);
  // Without a trusted comparison result, require very strong dominance.
  // This avoids deleting legitimate verses in multilingual songs.
  const minimumShare = conservative ? 0.80 : 0.65;
  const minimumRatio = conservative ? 4 : 2;
  if (ranked[0][1] / total < minimumShare) return null;
  if (ranked[1] && ranked[0][1] / ranked[1][1] < minimumRatio) return null;
  return ranked[0][0];
}

function lineScript(text) {
  const counts = scriptCounts(text);
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  const total = ranked.reduce((sum, entry) => sum + entry[1], 0);
  // Mixed-script lines are retained. This avoids breaking legitimate code-
  // switching or lyrics that include foreign names/phrases.
  return ranked[0][1] / total >= 0.75 ? ranked[0][0] : null;
}

function dominantScriptForText(body) {
  const text = body.split(/\r?\n/)
    .map(line => line.replace(LRC_PREFIX, "").replace(WORD_TIMESTAMP, ""))
    .join(" ");
  return dominantScript(scriptCounts(text));
}

function removeForeignScriptTranslation(body, referenceScript = null) {
  if (typeof body !== "string" || !body.trim()) return body;

  const lines = body.split(/\r?\n/);
  const totals = Object.create(null);
  const lineInfo = lines.map(line => {
    const lyricText = line.replace(LRC_PREFIX, "").replace(WORD_TIMESTAMP, "");
    const counts = scriptCounts(lyricText);
    for (const [script, count] of Object.entries(counts)) {
      totals[script] = (totals[script] || 0) + count;
    }
    return { line, script: lineScript(lyricText) };
  });

  const dominant = referenceScript || dominantScript(totals, true);
  if (!dominant) return body;

  const filtered = lineInfo
    .filter(item => item.script === null || item.script === dominant)
    .map(item => item.line)
    .join("\n")
    .trim();

  return filtered || body;
}

function classifyCandidateText(text, source) {
  if (typeof text !== "string" || !text.trim()) return null;
  const body = text.trim();
  const lines = body.split(/\r?\n/);
  const timestamped = lines.filter(line => LRC_PREFIX.test(line));
  const hasWordSync = timestamped.some(line => /<\d{1,3}:\d{2}(?:\.\d{1,3})?>/.test(line));
  const quality = hasWordSync ? 3 : timestamped.length ? 2 : 1;
  return { text: body, quality, source };
}

// Quality: 3 = word sync, 2 = line sync, 1 = plain text.
function classifyLyricsDb(body) {
  return classifyCandidateText(body, "LyricsDB");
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
        return classifyCandidateText(enhancedLrc, "LRCLIB");
      }
    } catch {
      // Malformed Lyricsfile: continue to line-level or plain lyrics.
    }
  }

  if (typeof data.syncedLyrics === "string" && data.syncedLyrics.trim()) {
    return classifyCandidateText(data.syncedLyrics, "LRCLIB");
  }

  if (typeof data.plainLyrics === "string" && data.plainLyrics.trim()) {
    return classifyCandidateText(data.plainLyrics, "LRCLIB");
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
      // If LRCLIB has a clear dominant writing system, use it as a reference
      // to strip translated-script lines from LyricsDB's fuzzy-match result.
      // Without that reference, filtering uses a much stricter threshold.
      const lrclibCandidate = candidates.find(candidate => candidate.source === "LRCLIB");
      const referenceScript = lrclibCandidate
        ? dominantScriptForText(lrclibCandidate.text)
        : null;
      for (const candidate of candidates) {
        candidate.text = removeForeignScriptTranslation(candidate.text, referenceScript);
        const reclassified = classifyCandidateText(candidate.text, candidate.source);
        if (reclassified) candidate.quality = reclassified.quality;
      }

      // Prefer word sync over line sync over plain text. On equal quality,
      // prefer LRCLIB because its lookup can use album and duration.
      const sourcePriority = { LRCLIB: 1, LyricsDB: 0 };
      candidates.sort((a, b) =>
        b.quality - a.quality || sourcePriority[a.source] - sourcePriority[b.source]
      );

      const best = candidates[0];
      return textResponse(best.text, 200, best.source);
    }

    return textResponse("Lyrics not found", 404);
  }
};
