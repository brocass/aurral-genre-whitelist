// An artist -> genres map built from the Library's own files, so new
// downloads by a known artist keep the genres that artist already has
// instead of the album's provider genres. The map lives in the plugin's
// data folder and is maintained two ways: a chunked backfill walk that
// reads the whole Library over several scheduled runs, and a vote from
// every file the plugin touches.
import fs from "node:fs/promises";
import path from "node:path";
import { storedGenres, splitGenres, canonicalise } from "./genres.js";

const MAP_FILE = "artist-map.json";
const WALK_BUDGET_MS = 4 * 60 * 1000; // leave the rest of the run to the sweep

// "Adrian Quesada (ft Money Mark & Marc Ribot)" -> "adrian quesada"
export function artistKey(name) {
  let text = String(name ?? "");
  text = text.replace(/\s+(?:ft\.?|feat\.?|featuring|with|vs\.?|&|and)\b[\s\S]*$/i, "");
  return text
    .normalize("NFKD")
    .replace(/[^\x00-\x7F]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mapPath(dataFolder) {
  return path.join(dataFolder, MAP_FILE);
}

async function loadMap(dataFolder) {
  try {
    const state = JSON.parse(await fs.readFile(mapPath(dataFolder), "utf8"));
    return {
      cursor: typeof state.cursor === "string" ? state.cursor : null,
      artists: state.artists && typeof state.artists === "object" ? state.artists : {},
    };
  } catch {
    return { cursor: null, artists: {} };
  }
}

async function saveMap(dataFolder, state) {
  await fs.writeFile(mapPath(dataFolder), JSON.stringify(state), "utf8");
}

// Record one file's approved genres as a vote for its artist folder.
export function recordVote(state, artistFolder, tokens) {
  const key = artistKey(artistFolder);
  if (!key || !tokens.length) return;
  const artist = (state.artists[key] ??= { sets: {} });
  const set = tokens.join(";");
  artist.sets[set] = (artist.sets[set] ?? 0) + 1;
}

// The dominant approved genre set for an artist key, newest votes weighted
// equally — the set most of the artist's files carry.
export function dominantFor(state, artistKeyOrName) {
  const key = artistKey(artistKeyOrName);
  const artist = state.artists[key];
  if (!artist) return null;
  let best = null;
  let bestCount = 0;
  for (const [set, count] of Object.entries(artist.sets)) {
    if (count > bestCount) {
      best = set;
      bestCount = count;
    }
  }
  return best ? best.split(";") : null;
}

// Walk the Library from the last cursor, voting every audio file's genres
// into the map. Returns true when the whole Library has been walked.
export async function backfillArtistMap({ libraryFolder, dataFolder, lookup, budgetMs = WALK_BUDGET_MS, now = Date.now() }) {
  const state = await loadMap(dataFolder);
  const started = now;
  const AUDIO = new Set([".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".aiff"]);

  async function* walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* walk(full);
      else if (entry.isFile() && AUDIO.has(path.extname(entry.name).toLowerCase())) yield full;
    }
  }

  let cursor = state.cursor;
  let complete = true;
  for await (const filePath of walk(libraryFolder)) {
    if (cursor && filePath <= cursor) continue;
    complete = false;
    if (now - started > budgetMs) {
      state.cursor = cursor;
      await saveMap(dataFolder, state);
      return false;
    }
    cursor = filePath;
    try {
      const tokens = splitGenres(storedGenres(filePath));
      const approved = canonicalise(tokens, lookup);
      if (approved.length) recordVote(state, path.basename(path.dirname(path.dirname(filePath))), approved);
    } catch {}
  }
  state.cursor = null;
  await saveMap(dataFolder, state);
  return complete;
}

export async function withMap(dataFolder, fn) {
  const state = await loadMap(dataFolder);
  return fn(state);
}

export { loadMap, saveMap, mapPath };
