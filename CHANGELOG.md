# Changelog

All notable changes to Celestory are recorded here. Celestory has no published releases yet; versions start with the first
release.

## Unreleased

### Changed

- Write-back tables: ticking a box no longer moves the row among rows that tie on the sort. Ties are broken by the row key.
- Write-back tables: ticking a box on a selected row no longer blanks the slicers and cards of the page. A write-back table names its rows by the row key alone, and a published dashboard drops a selection whose row left the sheet.
- The project is now Celestory; it was called Lumen. Files and settings from Lumen keep working:
  - Reports, models and `.wbi` bundles saved by Lumen open as before. Their `Lumen_*` annotations, `lumen*` visual
    objects and `*.lumen.json` sidecars are read and saved under the new names.
  - Settings, recent files and saved connections move from the `Lumen` settings folder on first start.
  - `LUMEN_*` environment variables are still read when the `CELESTORY_*` one is not set.
  - Celestory Server accepts dashboards, sign-ins and password cookies from Lumen. Update a Lumen Server before
    publishing to it from Celestory.
  - On Linux, saved connection passwords may need entering again, since the system keyring stores them under the
    app's name.

### Added

- Published dashboards and the reading view show a page's phone layout on screens up to 600 px wide: the visuals placed in View ▸ Mobile layout, fitted to the width and scrolled vertically, with thumb-sized page tabs. Pages without a phone layout keep the web layout. Design scripts can set a visual's `mobile` to write its `mobile.json`.
- Opens `.pbix` (with the embedded data model), `.pbit`, PBIP projects (PBIR and TMDL), legacy report layouts and
  Celestory's `.wbi` bundles.
- DAX engine, Power Query (M) engine and Power Query Editor, query folding and incremental refresh.
- Connectors for files, lakehouse folders and DuckDB, SQL Server and Fabric, PostgreSQL, MySQL, SQLite, Firestore,
  S3-compatible storage, network shares and web APIs, with an encrypted credential store.
- Report authoring with the built-in Power BI visual types, the Format pane, themes, conditional formatting, solid
  and gradient fills on every colour, bookmarks, drill-through, tooltip pages and a mobile layout.
- Report templates with sample data on empty visuals.
- Visual animations and page transitions.
- Google Sheets as a data source. A published dashboard keeps its Google Sheets tables live, and a table visual can
  write True / False columns back to the sheet as tick boxes, hearts or stars, each with its own colour.
- Export to PDF, PowerPoint, PNG and static HTML; CSV and Excel for a visual's data.
- Experimental `.pbix` and `.pbit` writing. A `.pbix` with a data model written by Celestory opened in Power BI Desktop
  2.159.
- Publishing a report as an interactive web dashboard to a folder, a zip, GitHub Pages, Netlify, Cloudflare Pages,
  S3 or a self-hosted Celestory Server with Google sign-in and an admin console.
- Windows builds: an NSIS installer and a portable exe from `npm run dist:win`.

### Security

- The desktop app asks before a report reads or writes files outside the folders you opened or allowed, and before
  a query first contacts a new web origin, database server, Firestore project or S3 bucket.
- Links open in the system browser only for `http`, `https` and `mailto` addresses.
- The renderer runs in Electron's sandbox.
- Celestory Server signs you out only for a request from its own pages, not from a link on another site.
- The Microsoft Entra application used for sign-in can be set with `CELESTORY_ENTRA_CLIENT_ID`.

### Removed

- The 1st Edition report template.
