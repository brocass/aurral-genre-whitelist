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

Nothing is built in — your taste lives entirely in the plugin's settings:

- **Approved genres**: your whitelist, comma-separated, like `electronic, indie, rock`. Those are the only genres the plugin keeps; everything else is mapped through the if-then rules below or dropped. With no whitelist the plugin leaves every tag alone.
- **If = then mappings**: maps unapproved genres to approved ones. Pairs are separated by `|`, several targets by `;`:

  ```
  cumbia = Latin | chiptune = Electronic | folk rock = Folk;Rock
  ```

A file whose only genres are unapproved keeps them — unknown genres are never silently deleted.

## Dry run

Turn on **Dry run** in the plugin's settings to log what the plugin would change, under `plugin:genre-whitelist` in Aurral's log, without changing any file. A dry run doesn't advance the sweep's bookmark, so the next real run re-checks the same files.

## Notes

- The **Approved genres** box is a plain text field today. The chips-and-typeahead input from the flow editor's "Only these tags" box needs support in Aurral itself — feature request filed upstream ([#2531](https://github.com/lklynet/aurral/issues/2531)); once that ships, the plugin's setting becomes that exact input.
- Tag writing uses the same taglib the Metadata plugin uses (taglib-wasm), so genres are written the way Aurral's own plugins write them.
- Plugins are in beta; expect to update this plugin when Aurral's plugin API changes.

## Keeping new downloads consistent with the artist

With **Keep new downloads on the artist's genres** turned on, a download by an artist the Library already knows keeps that artist's existing genres — the most common genre set across their albums — instead of the album's provider genres. Unknown artists fall back to the whitelist normalisation. The plugin builds the artist map from the Library's own files (a chunked walk over several runs), so it follows the Library as it evolves. This covers all three ways music arrives: Aurral's own downloads (fixed on arrival via the download.finished event), and Tidarr's and Lidarr's own imports (fixed by the 15-minute sweep, since those never fire Aurral's event).
