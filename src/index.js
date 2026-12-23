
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
        : words[0].start_ms;

      if (!Number.isFinite(lineStart)) continue;

      const timedWords = words
        .filter(word =>
          typeof word?.text === "string" &&
          Number.isFinite(word.start_ms) &&
          word.start_ms >= 0
        )
        .map(word =>
          `<${lrcTime(word.start_ms)}>${word.text}`
        )
        .join("");

      if (timedWords) {
        output.push(`[${lrcTime(lineStart)}]${timedWords}`);
      }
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

function textResponse(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600"
    }
  });
}

export default {
  async fetch(request) {
    const incoming = new URL(request.url);

    if (request.method !== "GET") {
      return textResponse("Method not allowed", 405);
    }

    const artist = incoming.searchParams.get("artist");
    const title = incoming.searchParams.get("title");
    const album = incoming.searchParams.get("album");
    const duration = incoming.searchParams.get("duration");

    if (!artist || !title) {
      return textResponse("Missing artist or title", 400);
    }

    const api = new URL("https://lrclib.net/api/get");

    api.searchParams.set("artist_name", artist);
    api.searchParams.set("track_name", title);

    if (album) {
      api.searchParams.set("album_name", album);
    }

    if (
      duration &&
      Number.isFinite(Number(duration)) &&
      Number(duration) > 0
    ) {
      api.searchParams.set("duration", duration);
    }

    try {
      const response = await fetch(api, {
        headers: {
          "Accept": "application/json",
          "Lrclib-Client": "OnePlayer-Lyrics-Proxy/1.0"
        }
      });

      if (!response.ok) {
        return textResponse(
          response.status === 404
            ? "Lyrics not found"
            : `LRCLIB error: ${response.status}`,
          response.status
        );
      }

      const data = await response.json();

      // Priority 1: Word-level lyrics
      if (data.hasWordSync && typeof data.lyricsfile === "string") {
        try {
          const document = parse(data.lyricsfile);
          const lyrics = toEnhancedLrc(document);

          if (lyrics) return textResponse(lyrics);
        } catch {
          // Continue to line-level fallback.
        }
      }

      // Priority 2: Line-level lyrics
      if (typeof data.syncedLyrics === "string" &&
          data.syncedLyrics.trim()) {
        return textResponse(data.syncedLyrics);
      }

      // Priority 3: Plain lyrics
      if (typeof data.plainLyrics === "string" &&
          data.plainLyrics.trim()) {
        return textResponse(data.plainLyrics);
      }

      return textResponse("No lyrics available", 404);

    } catch {
      return textResponse(
        "Unable to retrieve lyrics from LRCLIB",
        502
      );
    }
  }
};
