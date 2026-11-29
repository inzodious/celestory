# What is Celestory?

> **Applies to:** Creators · Analysts · Developers

This article describes what Celestory is, who it is for and what it does not do. Read it before you install Celestory or
when you need to explain it to someone else.

Celestory is a desktop application for Linux that works with Power BI files. It opens `.pbix` and `.pbit` files and
Power BI projects (PBIP), shows their reports the way Power BI Desktop draws them, and lets you edit the report,
the data model and the queries, refresh data, and export pages. Everything runs on your computer: Celestory has its own
engine for DAX (the formula language of Power BI measures) and its own engine for Power Query M (the language of
Power BI queries).

![The built-in sample report open in Celestory: the ribbon at the top, the report canvas in the middle and the Filters, Visualizations and Data panes on the right](../images/get-started/hub-sample-report.png)

## Who Celestory is for

| You are | You use Celestory to |
|---|---|
| A **report creator** on Linux | Open, edit and build Power BI reports: pages, visuals, formatting, themes, slicers, filters, bookmarks, a mobile layout; export pages to PDF, PowerPoint, PNG or HTML. |
| An **analyst** | Connect to files, databases and web APIs, shape data in a Power Query editor, model tables and relationships, write measures and run DAX queries, and check the numbers a report shows. |
| A **developer** | Read a report's definition, keep a report in Git as a PBIP project, or extend Celestory itself: its engines, visuals and file readers are open source TypeScript. |

## What Celestory does

- **Opens Power BI files**: `.pbix` (with the data stored in the file), `.pbit` templates, PBIP projects (a report
  folder in the PBIR format and a semantic model folder in the TMDL format or as `model.bim`), and Celestory's own `.wbi`
  bundles. See [Supported file formats](../files-and-compatibility/supported-file-formats.md).
- **Draws reports like Power BI Desktop**, using the report's own formatting and theme, with renderers for the
  Power BI visual types. See [Visuals](../visuals/README.md).
- **Edits reports** with a ribbon, a Visualizations pane with a Format pane, a Filters pane, a Data pane and the other
  panes Power BI Desktop has. See [Create reports](../create-reports/README.md).
- **Works with data**: Get data, a Power Query editor, refresh. See
  [Connect and transform data](../connect-and-transform/README.md).
- **Models and calculates**: Table view, Model view, relationships, measures, calculated columns and tables,
  calculation groups, roles, and a DAX query view. See [Model data](../model-data/README.md) and [DAX](../dax/README.md).
- **Fills reports that have no data with sample data**, so you can work on a report whose data source you cannot
  reach. See [Reports without data and sample data](../files-and-compatibility/reports-without-data-and-sample-data.md).
- **Saves as a Power BI project (PBIP)** or as a `.wbi` bundle, and **exports** to PDF, PowerPoint, PNG and HTML.
  See [Save your work and file types](save-and-file-types.md).

## What Celestory is not

- **Not a Microsoft product.** Celestory is an independent open-source project. It is not affiliated with or endorsed by
  Microsoft. It does not need Power BI Desktop, a Power BI licence or a Microsoft account to open, edit or save a
  report. (A connector you choose to use, such as SQL Server with Microsoft Entra ID sign-in, talks to that
  service.)
- **Not the Power BI service.** Celestory cannot publish to the Power BI service or to Microsoft Fabric. Its **Publish**
  button publishes a report as an interactive web dashboard instead: to a folder, a zip file, a static host or a
  self-hosted Celestory Server (see [Publish a dashboard](../create-reports/publish-a-dashboard.md)). There are no
  workspaces, apps, subscriptions or scheduled refresh in the service sense.
- **Not yet a verified `.pbix` writer.** Celestory writes `.pbix` and `.pbit` files, but the feature is experimental:
  only a `.pbix` whose data model Celestory wrote itself has been opened in Power BI Desktop (version 2.159). PBIP and
  `.wbi` remain the safe formats.
- **Not a byte-for-byte clone of Power BI Desktop.** Celestory reimplements Power BI's behaviour from the published file
  formats and from observation. Some visuals and features are approximations, and some are missing. Each article
  says where; [Coming from Power BI Desktop](coming-from-power-bi-desktop.md) collects the differences.
- **Not a published release yet.** Celestory is developed on Linux and also builds and runs on Windows. There is no
  macOS build and no published package: you build it from source or package it yourself.

## How Celestory relates to Power BI Desktop

Celestory reads and writes the same project format that Power BI Desktop uses for source control (PBIP), so the same
report can move between the two. A PBIP project saved by Celestory is **designed to** open in Power BI Desktop. This
project has not tested that on Windows; read
[Round-trip with Power BI Desktop](../files-and-compatibility/round-trip-with-power-bi-desktop.md) before you rely on
it.

> [!NOTE]
> The interface uses Power BI Desktop's layout, labels and icons on purpose, so that what you know from Power BI
> applies. Where a label or a behaviour differs, the article that covers the feature says so.

## Related content

- [Install Celestory on Linux](install-on-linux.md)
- [Quickstart: open a report](quickstart-open-a-report.md)
- [Tour of the interface](tour-of-the-interface.md)
- [Coming from Power BI Desktop](coming-from-power-bi-desktop.md)
- [Power BI Desktop documentation on Microsoft Learn](https://learn.microsoft.com/power-bi/fundamentals/desktop-what-is-desktop)
