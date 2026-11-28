# Changelog

All notable changes to Lumen are recorded here. Lumen has no published releases yet; versions start with the first
release.

## Unreleased

### Added

- Opens `.pbix` (with the embedded data model), `.pbit`, PBIP projects (PBIR and TMDL), legacy report layouts and
  Lumen's `.wbi` bundles.
- DAX engine, Power Query (M) engine and Power Query Editor, query folding and incremental refresh.
- Connectors for files, lakehouse folders and DuckDB, SQL Server and Fabric, PostgreSQL, MySQL, SQLite, Firestore,
  S3-compatible storage, network shares and web APIs, with an encrypted credential store.
- Report authoring with the built-in Power BI visual types, the Format pane, themes, conditional formatting, solid
  and gradient fills on every colour, bookmarks, drill-through, tooltip pages and a mobile layout.
- Report templates with sample data on empty visuals.
- Visual animations and page transitions.
- Export to PDF, PowerPoint, PNG and static HTML; CSV and Excel for a visual's data.
- Experimental `.pbix` and `.pbit` writing. A `.pbix` with a data model written by Lumen opened in Power BI Desktop
  2.159.
- Publishing a report as an interactive web dashboard to a folder, a zip, GitHub Pages, Netlify, Cloudflare Pages,
  S3 or a self-hosted Lumen Server with Google sign-in and an admin console.
- Windows builds: an NSIS installer and a portable exe from `npm run dist:win`.

### Security

- The desktop app asks before a report reads or writes files outside the folders you opened or allowed, and before
  a query first contacts a new web origin, database server, Firestore project or S3 bucket.
- Links open in the system browser only for `http`, `https` and `mailto` addresses.
- The renderer runs in Electron's sandbox.
- Lumen Server signs you out only for a request from its own pages, not from a link on another site.
- The Microsoft Entra application used for sign-in can be set with `LUMEN_ENTRA_CLIENT_ID`.

### Removed

- The 1st Edition report template.
