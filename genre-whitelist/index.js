// Keeps every file in the Library inside the user's approved genre whitelist.
// Aurral stamps each download with the album's top-5 provider genres (raw
// names like "Leftfield", "Tech House", "Boom Bap"), and Lidarr imports its
// own downloads into the Library folder and tags them with its own
// MusicBrainz genres, so genre tags need constant correction from two
// directions: the download.finished event for Aurral's pipeline, and a sweep
// for everything else. The whitelist, the subgenre mappings, everything —
// lives in the plugin's settings, so every user keeps their own taste.
import { WHITELIST } from "./lib/genre-data.js";
import { normaliseGenreTag, writeApprovedGenres, lookupFor, normaliseKey } from "./lib/genres.js";
import { sweepGenres } from "./lib/sweep.js";
import { artistKey, dominantFor, loadMap, saveMap, recordVote, backfillArtistMap } from "./lib/artist-map.js";
import path from "node:path";

// "Electronic, Indie Pop" or one genre per line -> extra whitelist entries.
function parseGenres(value) {
  const seen = new Set();
  const genres = [];
  for (const part of String(value ?? "").split(/[,;|\n\r]+/)) {
    const genre = part.trim();
    const key = normaliseKey(genre);
    if (genre && !seen.has(key)) {
      seen.add(key);
      genres.push(genre);
    }
  }
  return genres;
}

// The if-then box: "raw genre = Approved genre(s)" pairs, separated by | or
// newlines, with multiple targets joined by ; or ,. Like
// "cumbia = Latin | chiptune = Electronic | folk rock = Folk;Rock".
// Text settings hold 2,000 characters each, so long lists continue in the
// aliases2, aliases3, ... boxes, which this reads in order.
function parseAliases(settings) {
  const values = [];
  for (const [key, value] of Object.entries(settings)) {
    if (key === "aliases" || /^aliases[2-9]$/.test(key)) values.push([key, String(value ?? "")]);
  }
  values.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const aliases = {};
  for (const [, value] of values) {
    for (const pair of String(value).split(/\||\n\r?/)) {
      const at = pair.indexOf("=");
      if (at <= 0) continue;
      const raw = pair.slice(0, at).trim();
      const targets = pair
        .slice(at + 1)
        .split(/[;,]/)
        .map((target) => target.trim())
        .filter(Boolean);
      const key = normaliseKey(raw);
      if (key && targets.length) aliases[key] = targets;
    }
  }
  return aliases;
}

function lookupFromSettings(settings) {
  return lookupFor({
    approvedGenres: parseGenres(settings.genres),
    extraAliases: parseAliases(settings),
  });
}

export default {
  async test({ settings }) {
    const lookup = lookupFromSettings(settings);
    const extra = parseGenres(settings.genres).length;
    const aliases = Object.keys(parseAliases(settings)).length;
    const parts = [WHITELIST.length + " built-in genres"];
    if (extra) parts.push(extra + " extra genre" + (extra === 1 ? "" : "s") + " from the settings");
    if (aliases) parts.push(aliases + " extra if-then mapping" + (aliases === 1 ? "" : "s"));
    return {
      message:
        "Whitelist loaded: " + lookup.whitelist.length + " approved genres (" + parts.join(", ") +
        "). New downloads are normalised on arrival, and the Library is swept every 15 minutes.",
    };
  },

  events: {
    // Fires after Aurral stamps a downloaded file with the album's provider
    // genres, so this is the one hook that always runs after the stamp. Never
    // throws: a failed file just logs, since three failures turn the plugin
    // off.
    async "download.finished"({ settings, libraryFolder, dataFolder, track }) {
      const filePath = track && track.path;
      if (!filePath) return;
      const dryRun = settings.dryRun === true;
      try {
        let result = null;
        let source = "whitelist";
        // With the artist rule on, a download by an artist the Library
        // already knows keeps that artist's genres, whatever the album's
        // provider genres said.
        if (settings.useArtistGenres === true && libraryFolder && filePath.startsWith(libraryFolder)) {
          const map = await loadMap(dataFolder);
          const artistGenres = dominantFor(map, artistKey(track.artist));
          if (artistGenres && artistGenres.length) {
            result = await writeApprovedGenres(filePath, artistGenres, { dryRun });
            source = "artist";
          }
        }
        if (!result) {
          result = await normaliseGenreTag(filePath, { dryRun, lookup: lookupFromSettings(settings) });
        }
        // the download votes its final genres into the artist map
        if (!dryRun && libraryFolder && filePath.startsWith(libraryFolder)) {
          const map = await loadMap(dataFolder);
          const mod = await import("./lib/genres.js");
          const finalTokens = mod.splitGenres(mod.storedGenres(filePath));
          const approved = mod.canonicalise(finalTokens, lookupFromSettings(settings));
          if (approved.length) {
            recordVote(map, path.basename(path.dirname(path.dirname(filePath))), approved);
            await saveMap(dataFolder, map);
          }
        }
        if (!result) {
          console.log("Skipped genre normalisation for " + filePath + ": a format the plugin can't tag.");
        } else if (result.changed) {
          console.log(
            "Genres for " + filePath + (dryRun ? " (dry run): " : ": ") +
              (result.before || "<none>") + " -> " + result.after + " (" + source + ")",
          );
        }
      } catch (error) {
        console.log("Could not normalise the genres of " + filePath + ": " + (error && error.message ? error.message : error));
      }
    },
  },

  // Every 15 minutes: normalise the genre tags of every library file changed
  // since the last run, then spend what's left of the run walking the Library
  // to keep the artist->genres map current. The download.finished event
  // already fixes Aurral's own downloads; the sweep catches the rest —
  // Lidarr imports its own downloads into the Library folder and tags them
  // with its own genres after the event could ever fire, Tidarr writes its
  // own downloads straight into the Library folder, and so do manual copies.
  async scheduled({ settings, libraryFolder, dataFolder }) {
    const dryRun = settings.dryRun === true;
    try {
      const summary = await sweepGenres({
        libraryFolder,
        dataFolder,
        dryRun,
        lookup: lookupFromSettings(settings),
        useArtistGenres: settings.useArtistGenres === true,
        budgetMs: 5 * 60 * 1000,
      });
      if (summary.changed || summary.candidates) {
        console.log(
          "Genre sweep: " + summary.checked + " of " + summary.candidates +
            " changed file(s) checked, " + summary.changed + " normalised" +
            (summary.artistKept ? ", " + summary.artistKept + " kept on the artist's genres" : "") + ".",
        );
      }
      if (!dryRun && settings.useArtistGenres === true) {
        const complete = await backfillArtistMap({ libraryFolder, dataFolder, lookup: lookupFromSettings(settings), budgetMs: 3 * 60 * 1000 });
        if (complete) console.log("Artist genre map is up to date with the Library.");
      }
    } catch (error) {
      console.log("Genre sweep failed: " + (error && error.message ? error.message : error));
    }
  },
};
