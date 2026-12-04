// Keeps every file in the Library inside an approved genre whitelist. Aurral
// stamps each download with the album's top-5 provider genres (raw names like
// "Leftfield", "Tech House", "Boom Bap"), and Lidarr imports its own downloads
// into the Library folder and tags them with its own MusicBrainz genres, so
// genre tags need constant correction from two directions: the
// download.finished event for Aurral's pipeline, and a sweep for everything
// else. The whitelist and aliases live in lib/genre-data.js.
import { WHITELIST } from "./lib/genre-data.js";
import { normaliseGenreTag } from "./lib/genres.js";
import { sweepGenres } from "./lib/sweep.js";

export default {
  async test() {
    return {
      message:
        "Whitelist loaded: " + WHITELIST.length + " approved genres. New downloads are normalised on arrival, and the Library is swept every 15 minutes.",
    };
  },

  events: {
    // Fires after Aurral stamps a downloaded file with the album's provider
    // genres, so this is the one hook that always runs after the stamp. Never
    // throws: a failed file just logs, since three failures turn the plugin
    // off.
    async "download.finished"({ settings, track }) {
      const filePath = track && track.path;
      if (!filePath) return;
      const dryRun = settings.dryRun === true;
      try {
        const result = await normaliseGenreTag(filePath, { dryRun });
        if (!result) {
          console.log("Skipped genre normalisation for " + filePath + ": a format the plugin can't tag.");
        } else if (result.changed) {
          console.log(
            "Genres for " + filePath + (dryRun ? " (dry run): " : ": ") +
              (result.before || "<none>") + " -> " + result.after,
          );
        }
      } catch (error) {
        console.log("Could not normalise the genres of " + filePath + ": " + (error && error.message ? error.message : error));
      }
    },
  },

  // Every 15 minutes, normalise the genre tags of every library file changed
  // since the last run. The download.finished event already fixes Aurral's
  // own downloads; the sweep catches the rest — Lidarr imports its own
  // downloads into the Library folder and tags them with its own genres
  // after the event could ever fire, and so do any manual copies.
  async scheduled({ settings, libraryFolder, dataFolder }) {
    try {
      const summary = await sweepGenres({
        libraryFolder,
        dataFolder,
        dryRun: settings.dryRun === true,
      });
      if (summary.changed || summary.candidates) {
        console.log(
          "Genre sweep: " + summary.checked + " of " + summary.candidates +
            " changed file(s) checked, " + summary.changed + " normalised.",
        );
      }
    } catch (error) {
      console.log("Genre sweep failed: " + (error && error.message ? error.message : error));
    }
  },
};
