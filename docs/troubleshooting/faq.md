# Frequently asked questions

> **Applies to:** Creators · Analysts · Developers

Short answers to common questions about Celestory, with links to the articles that explain more.

## About Celestory

**Is Celestory made by Microsoft?**
No. Celestory is an independent open-source project, not affiliated with or endorsed by Microsoft. See
[What is Celestory?](../get-started/what-is-celestory.md)

**Does Celestory need Power BI Desktop, a Power BI licence or a Microsoft account?**
No. Celestory reads and writes the files itself and evaluates DAX and Power Query M with its own engines. You only need
an account for a data source that requires one.

**Does it run on Windows or macOS?**
Celestory is developed on Linux and also builds and runs on Windows (`npm run dist:win` makes an installer). There is no
macOS build.

**Is there an installer?**
Not a published one yet. Build Celestory from source, or package it yourself; see
[Install Celestory on Linux](../get-started/install-on-linux.md).

## Files

**Can I open a .pbix file?**
Yes, including the data stored in it. See [How Celestory reads PBIX files](../files-and-compatibility/how-celestory-reads-pbix.md).

**Can I save a .pbix file?**
No. Celestory saves as a Power BI project (PBIP) or as a Celestory bundle (`.wbi`). See
[Save your work and file types](../get-started/save-and-file-types.md).

**Will Power BI Desktop open what Celestory saves?**
A PBIP project saved by Celestory is designed to open in Power BI Desktop, but this project has not tested it. See
[Round-trip with Power BI Desktop](../files-and-compatibility/round-trip-with-power-bi-desktop.md).

**Can I keep reports in Git?**
Yes: save as PBIP. Celestory rewrites only the files that changed. See
[Working with PBIP projects](../files-and-compatibility/working-with-pbip-projects.md).

**What is a .wbi file?**
Celestory's single-file bundle: a PBIP project plus its data. Only Celestory opens it. See
[The .wbi bundle](../files-and-compatibility/the-wbi-bundle.md).

## Data

**Why does my PBIP project open without data?**
A project holds definitions, not data. Refresh from the sources or use sample data. See
[Reports without data and sample data](../files-and-compatibility/reports-without-data-and-sample-data.md).

**Is the sample data real?**
No. Every value is invented. By default, names and identifiers from your formulas and filters are not copied into
it. Never read business numbers from sample data.

**Can Celestory refresh from my databases?**
From the sources Celestory has connectors for, if your computer can reach them and you can sign in. See
[Connector support](../reference/connector-support.md) and
[Refresh and connection problems](refresh-and-connection-problems.md).

**Can I connect live to a model in the Power BI service or Fabric?**
No. A live-connected report opens without data.

## Reports and visuals

**Can I publish to the Power BI service?**
No. **Publish** makes an interactive web dashboard instead (see
[Publish a dashboard](../create-reports/publish-a-dashboard.md)). To reach the Power BI service, save as PBIP and use
Fabric Git integration, or open the project in Power BI Desktop and publish from there.

**Are all visuals supported?**
Most built-in Power BI visual types have renderers in Celestory (smart narrative cannot be inserted); some are approximations (AI visuals, map basemaps), and
packaged custom visuals are not executed, apart from Celestory's own HTML Content and Deneb implementations. See
[Visual support](../reference/visual-support.md).

**Why does text look slightly different from Power BI?**
Power BI uses Segoe UI, which is usually not installed on Linux; Celestory uses the metric-compatible Selawik font. See
[A visual looks different from Power BI](a-visual-looks-different-from-power-bi.md#fonts-the-segoe-ui-stand-in).

**Are the numbers the same as in Power BI?**
That is the goal: Celestory's DAX engine is tested against the published values of Microsoft's sample reports. Wrong
numbers are treated as defects. 289 of the 460 functions in Microsoft's DAX list are implemented and 8 more partly;
a formula that uses a missing one fails with an error rather than returning a wrong value. See
[DAX function support](../reference/dax-function-support.md).

## Using Celestory

**Where are my settings stored?**
In `~/.config/Celestory` (options, pane layout, recent files). Saved data source credentials are encrypted with your
desktop's keyring.

**Does Celestory save automatically?**
No. Save with Ctrl+S. There is no auto-recovery in this version.

**An edit showed "Couldn't complete …". What happened?**
When a change to the report or the model fails, Celestory shows an error message titled *Couldn't complete "<action>"*
(for example *Couldn't complete "Duplicate page"*) with "Nothing was changed." and the reason. The edit is not applied
and the undo history is not touched, so the report stays as it was. Try again; if it keeps failing, the reason in the
message and the developer tools console (Ctrl+Shift+I) help when you report it.

**Can I change keyboard shortcuts?**
No. See [Keyboard shortcuts](../reference/keyboard-shortcuts.md) for the ones that exist.

**Why do two windows open when I double-click two files?**
Each launch starts its own Celestory window; Celestory does not pass files to a window that is already open.

## Related content

- [What is Celestory?](../get-started/what-is-celestory.md)
- [Coming from Power BI Desktop](../get-started/coming-from-power-bi-desktop.md)
- [Troubleshooting](README.md)
- [Glossary](../reference/glossary.md)
