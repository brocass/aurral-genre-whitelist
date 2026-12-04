# Genre Whitelist for Aurral

An [Aurral](https://github.com/lklynet/aurral) plugin that keeps every file in your Library inside an approved genre whitelist.

Aurral stamps every download with the album's top-5 provider genres — raw names like *Leftfield*, *Tech House* or *Boom Bap* — and [Lidarr](https://lidarr.audio) imports its own downloads into the Library folder and tags them with its own MusicBrainz genres, after neither your download client's tagger nor Aurral's pipeline can be corrected. This plugin fixes genre tags from both directions:

- **After every download** (`download.finished`, which fires after Aurral's own stamp): rewrites the file's genre tag (FLAC `GENRE`, MP3 `TCON`, M4A `©gen`) so it holds only approved genres.
- **Every 15 minutes**: sweeps the Library and normalises every file whose genre tag changed since the last run, whichever tool wrote it — Lidarr imports, manual copies, anything. A bookmark in the plugin's data folder keeps track of what has been handled, so a run that runs out of its 10-minute budget leaves the rest for the next one.

Common subgenres map to approved parents: *Leftfield* → Electronic, *Tech House* → House + Techno, *Boom Bap* → Hip Hop, *Synth-Pop* → Synth Pop, and so on (309 mappings). A file whose only genres are unapproved keeps them — unknown genres are never silently deleted.

## Setup

1. In Aurral: **Settings > Plugins**, paste this repo's link and install **Genre Whitelist**.
2. Turn it on, and enable its capabilities (**download.finished** event and the **15-minute schedule**).
3. Press **Test** — it reports how many approved genres are loaded.

## The whitelist

The approved genres come from four places:

1. **Built-in**: the curated list (38 genres: Electronic, House, Techno, Indie, …) and 309 subgenre mappings (*Leftfield* → Electronic, *Tech House* → House + Techno, *Boom Bap* → Hip Hop, …), always active.
2. **"Use Aurral's full genre list"** (setting): adds MusicBrainz's complete genre taxonomy — 2,209 genres, the same list Aurral's own tag suggestions read from — to the whitelist.
3. **"Extra approved genres"** (setting): any comma-separated genres you want to approve, like `Cumbia, Chiptune`.
4. **"If = then mappings"** (setting): maps unapproved genres to approved ones. Pairs are separated by `|`, several targets by `;`:
   ```
   cumbia = Latin | chiptune = Electronic | folk rock = Folk;Rock
   ```

A file whose only genres are unapproved keeps them — unknown genres are never silently deleted.

## Dry run

Turn on **Dry run** in the plugin's settings to log what the plugin would change, under `plugin:genre-whitelist` in Aurral's log, without changing any file. A dry run doesn't advance the sweep's bookmark, so the next real run re-checks the same files.

## Notes

- The full genre list is MusicBrainz's taxonomy, exactly what Aurral's tag suggestions read from, so anything the tag typeahead offers can be whitelisted.
- Plugin settings are plain text fields today; a chips-and-typeahead setting like the flow editor's "Only these tags" box needs support in Aurral itself (feature request filed upstream).
- Tag writing uses the same taglib the Metadata plugin uses (taglib-wasm), so genres are written the way Aurral's own plugins write them.
- Plugins are in beta; expect to update this plugin when Aurral's plugin API changes.
