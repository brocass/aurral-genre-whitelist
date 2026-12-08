// Sweeps the Library for files whose genre tag changed since the last run and
// normalises them. This catches files that never see Aurral's
// download.finished event: Lidarr imports its own downloads into the Library
// folder and tags them itself, Tidarr writes its own downloads straight into
// the Library folder, so only this sweep can keep those consistent. With
// useArtistGenres, a file whose artist already has albums in the Library gets
// the artist's existing genres instead of the album's provider ones.
import fs from "node:fs/promises";
import path from "node:path";
import { normaliseGenreTag, writeApprovedGenres, storedGenres, splitGenres, canonicalise } from "./genres.js";
import { backfillArtistMap, loadMap, saveMap, recordVote, dominantFor, artistKey } from "./artist-map.js";

const AUDIO_EXTENSIONS = new Set([".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".aiff"]);
const SKIP_FOLDERS = new Set([".opencode-scratch", "node_modules"]);
// A scheduled run has 10 minutes; leave room for the bookmark write.
const BUDGET_MS = 8 * 60 * 1000;
// Files modified while a run was walking get picked up next time thanks to
// this overlap.
const OVERLAP_MS = 60 * 1000;

async function statePath(dataFolder) {
  await fs.mkdir(dataFolder, { recursive: true });
  return path.join(dataFolder, "sweep-state.json");
}

async function readSince(dataFolder) {
  try {
    const state = JSON.parse(await fs.readFile(await statePath(dataFolder), "utf8"));
    if (typeof state.since === "number") return state.since;
  } catch {}
  return null;
}

async function writeSince(dataFolder, since) {
  await fs.writeFile(await statePath(dataFolder), JSON.stringify({ since }), "utf8");
}

async function* audioFiles(root) {
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_FOLDERS.has(entry.name)) continue;
      yield* audioFiles(full);
    } else if (entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      yield full;
    }
  }
}

// Normalises every audio file under the library folder modified since the
// last run, oldest first. Returns a summary. The bookmark only advances past
// what was actually handled, so a run that runs out of time leaves the rest
// for the next one.
export async function sweepGenres({ libraryFolder, dataFolder, budgetMs = BUDGET_MS, dryRun = false, firstRunLookbackMs = 2 * 60 * 60 * 1000, lookup, useArtistGenres = false }) {
  const started = Date.now();
  const previous = await readSince(dataFolder);
  // The very first run looks back a little, so files another tool retagged
  // while the plugin was off get caught instead of skipped forever.
  const since = previous === null ? started - firstRunLookbackMs : previous - OVERLAP_MS;

  const candidates = [];
  for await (const filePath of audioFiles(libraryFolder)) {
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      continue;
    }
    if (stat.mtimeMs > since) candidates.push({ filePath, mtimeMs: stat.mtimeMs });
  }
  candidates.sort((a, b) => a.mtimeMs - b.mtimeMs);

  const map = useArtistGenres ? await loadMap(dataFolder) : null;

  let checked = 0;
  let changed = 0;
  let artistKept = 0;
  let bookmark = previous === null ? started : since + OVERLAP_MS;
  for (const { filePath, mtimeMs } of candidates) {
    if (Date.now() - started > budgetMs) break;
    checked++;
    try {
      let result = null;
      let source = "whitelist";
      if (map) {
        const artistGenres = dominantFor(map, artistKey(path.basename(path.dirname(path.dirname(filePath)))));
        if (artistGenres && artistGenres.length) {
          result = await writeApprovedGenres(filePath, artistGenres, { dryRun });
          source = "artist";
          artistKept++;
        }
      }
      if (!result) {
        result = await normaliseGenreTag(filePath, { dryRun, lookup });
      }
      if (result && result.changed) {
        changed++;
        console.log(
          "Genres for " + filePath + (dryRun ? " (dry run): " : ": ") +
            (result.before || "<none>") + " -> " + result.after + " (" + source + ")",
        );
      }
      // every handled file votes its final genres into the artist map
      if (map && !dryRun) {
        const finalTokens = splitGenres(storedGenres(filePath));
        const approved = canonicalise(finalTokens, lookup);
        if (approved.length) {
          recordVote(map, path.basename(path.dirname(path.dirname(filePath))), approved);
        }
      }
    } catch (error) {
      console.log(
        "Could not normalise the genres of " + filePath + ": " +
          (error && error.message ? error.message : error),
      );
    }
    bookmark = Math.max(bookmark, mtimeMs + 1);
  }
  // A dry run writes nothing, so it leaves the bookmark alone: the next real
  // run re-checks the same window.
  if (dryRun) bookmark = previous ?? started;
  if (candidates.length === 0 || checked === candidates.length) bookmark = started;

  await writeSince(dataFolder, bookmark);
  if (map) await saveMap(dataFolder, map);
  return { since, candidates: candidates.length, checked, changed, artistKept };
}
