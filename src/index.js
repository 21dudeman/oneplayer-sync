
import { parse } from "yaml";

function timestamp(ms) {
  const centiseconds = Math.floor(ms / 10);
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = Math.floor(
    (centiseconds % 6000) / 100
  );
  const fraction = centiseconds % 100;

  return (
    String(minutes).padStart(2, "0") + ":" +
    String(seconds).padStart(2, "0") + "." +
    String(fraction).padStart(2, "0")
  );
}

function wordSyncedLyrics(document) {
  const lines = document?.lines;

  if (!Array.isArray(lines)) return null;

  const hasWords = lines.some(
    line => Array.isArray(line.words) &&
            line.words.length > 0
  );

  if (!hasWords) return null;

  return lines.map(line => {
    const words = line.words;

    if (Array.isArray(words) && words.length) {
      const start = line.start_ms ?? words[0].start_ms;

      return (
        `[${timestamp(start)}]` +
        words.map(word =>
          `<${timestamp(word.start_ms)}>${word.text ?? ""}`
        ).join("")
      );
    }

    if (line.text && Number.isFinite(line.start_ms)) {
      return `[${timestamp(line.start_ms)}]${line.text}`;
    }

    return "";
  }).filter(Boolean).join("\n");
}

function respond(text, status = 200) {
  return new Response(text, {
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
      return respond("Method not allowed", 405);
    }

    const artist = incoming.searchParams.get("artist");
    const title = incoming.searchParams.get("title");
    const album = incoming.searchParams.get("album");
    const duration = incoming.searchParams.get("duration");

    if (!artist || !title) {
      return respond("Missing artist or title", 400);
    }

    const api = new URL("https://lrclib.net/api/get");

    api.searchParams.set("artist_name", artist);
    api.searchParams.set("track_name", title);

    if (album) {
      api.searchParams.set("album_name", album);
    }

    if (duration && Number(duration) > 0) {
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
        return respond(
          response.status === 404
            ? "Lyrics not found"
            : "LRCLIB error: " + response.status,
          response.status
        );
      }

      const data = await response.json();

      // 1. Word-level lyrics
      if (data.hasWordSync && data.lyricsfile) {
        try {
          const document = parse(data.lyricsfile);
          const lyrics = wordSyncedLyrics(document);

          if (lyrics) return respond(lyrics);
        } catch {
          // Continue to the next fallback.
        }
      }

      // 2. Line-level lyrics
      if (data.syncedLyrics?.trim()) {
        return respond(data.syncedLyrics);
      }

      // 3. Unsynchronized lyrics
      if (data.plainLyrics?.trim()) {
        return respond(data.plainLyrics);
      }

      return respond("No lyrics available", 404);

    } catch (error) {
      return respond("Request failed: " + error.message, 502);
    }
  }
};

import { parse } from "yaml";

function timestamp(ms) {
  const centiseconds = Math.floor(ms / 10);
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = Math.floor(
    (centiseconds % 6000) / 100
  );
  const fraction = centiseconds % 100;

  return (
    String(minutes).padStart(2, "0") + ":" +
    String(seconds).padStart(2, "0") + "." +
    String(fraction).padStart(2, "0")
  );
}

function wordSyncedLyrics(document) {
  const lines = document?.lines;

  if (!Array.isArray(lines)) return null;

  const hasWords = lines.some(
    line => Array.isArray(line.words) &&
            line.words.length > 0
  );

  if (!hasWords) return null;

  return lines.map(line => {
    const words = line.words;

    if (Array.isArray(words) && words.length) {
      const start = line.start_ms ?? words[0].start_ms;

      return (
        `[${timestamp(start)}]` +
        words.map(word =>
          `<${timestamp(word.start_ms)}>${word.text ?? ""}`
        ).join("")
      );
    }

    if (line.text && Number.isFinite(line.start_ms)) {
      return `[${timestamp(line.start_ms)}]${line.text}`;
    }

    return "";
  }).filter(Boolean).join("\n");
}

function respond(text, status = 200) {
  return new Response(text, {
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
      return respond("Method not allowed", 405);
    }

    const artist = incoming.searchParams.get("artist");
    const title = incoming.searchParams.get("title");
    const album = incoming.searchParams.get("album");
    const duration = incoming.searchParams.get("duration");

    if (!artist || !title) {
      return respond("Missing artist or title", 400);
    }

    const api = new URL("https://lrclib.net/api/get");

    api.searchParams.set("artist_name", artist);
    api.searchParams.set("track_name", title);

    if (album) {
      api.searchParams.set("album_name", album);
    }

    if (duration && Number(duration) > 0) {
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
        return respond(
          response.status === 404
            ? "Lyrics not found"
            : "LRCLIB error: " + response.status,
          response.status
        );
      }

      const data = await response.json();

      // 1. Word-level lyrics
      if (data.hasWordSync && data.lyricsfile) {
        try {
          const document = parse(data.lyricsfile);
          const lyrics = wordSyncedLyrics(document);

          if (lyrics) return respond(lyrics);
        } catch {
          // Continue to the next fallback.
        }
      }

      // 2. Line-level lyrics
      if (data.syncedLyrics?.trim()) {
        return respond(data.syncedLyrics);
      }

      // 3. Unsynchronized lyrics
      if (data.plainLyrics?.trim()) {
        return respond(data.plainLyrics);
      }

      return respond("No lyrics available", 404);

    } catch (error) {
      return respond("Request failed: " + error.message, 502);
    }
  }
};
