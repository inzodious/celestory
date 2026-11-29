# Supported file formats

> **Applies to:** Creators · Analysts · Developers

This article lists the files and folders Celestory can open and save, and what Celestory reads from each. It is checked
against the open and save code in `src/core/io/`.

## Open and save matrix

| Format | What it is | Open | Save | Data |
|---|---|---|---|---|
| `.pbix` | Power BI Desktop file: report, model and data in one zip container | Yes | Experimental, see [Writing .pbix and .pbit](#writing-pbix-and-pbit) | Read from the file |
| `.pbit` | Power BI template: report and model, no data | Yes | Experimental | None (refresh or sample data) |
| `.pbip` | Power BI project file that points at a `*.Report` folder | Yes | Yes | Usually none; a `.pbi/cache.abf` copy when present |
| `*.Report` folder | A report in the PBIR format (or the older PBIR-legacy layout) | Yes | Yes, as PBIP | None |
| `*.SemanticModel` folder | A semantic model as TMDL files (`definition/*.tmdl`) or as `model.bim` | Yes | Yes | None |
| Project folder | A folder that contains a `.pbip` file, or exactly one `*.Report` or `*.SemanticModel` folder | Yes | Yes, as PBIP | None |
| `model.bim` | A tabular model in the TMSL JSON format (also called BIM) | Yes, model only | Yes, back to the same file | None |
| `.wbi` | Celestory bundle: a PBIP project plus the data that was loaded | Yes | Yes | Read from the bundle |

"Save as PBIP" means Celestory writes `<Name>.pbip`, `<Name>.Report` and `<Name>.SemanticModel` (the last only when there
is a local model). See [Save your work and file types](../get-started/save-and-file-types.md).

## What Celestory reads from each format

### .pbix and .pbit

A `.pbix` file is a zip container. Celestory reads these parts:

| Part | Content | Celestory |
|---|---|---|
| `Report/Layout` | The report in the legacy layout JSON | Converted to PBIR in memory |
| `Report/definition/**` | The report in PBIR, in files saved with the PBIR preview format enabled | Read as PBIR |
| `Report/StaticResources/**` | Themes and images | Kept |
| `Report/CustomVisuals/**` | Packaged custom visuals | Kept as files; only the custom visuals Celestory implements are drawn |
| `DataModel` | The compressed model and data | Decoded: model metadata and column data |
| `DataModelSchema` | The model as TMSL JSON (`.pbit` files) | Read as the model |
| `DataMashup` | The Power Query package | Queries read; old-style query partitions upgraded to M partitions |
| `DiagramLayout` | Model view layout | Kept for Model view and PBIP output |
| `DAXQueries/**` | Saved DAX queries | Kept for PBIP output |
| `Connections` | Live connection settings | Read to tell a live-connected report apart |
| `Report/LinguisticSchema` | Q&A linguistic schema | Not read |

See [How Celestory reads PBIX files](how-celestory-reads-pbix.md) for the details.

### Writing .pbix and .pbit

Celestory writes Power BI packages in the shape of the files Power BI Desktop saves. It writes UTF-16LE text parts,
`[Content_Types].xml` in Desktop's form, and the parts in Desktop's order, with `DataModel` stored uncompressed in
the zip. **These writers are experimental: no file written by Celestory has been opened in Power BI Desktop yet.**

| Part | `.pbit` | `.pbix` |
|---|---|---|
| `Version`, `[Content_Types].xml` | Written | Copied from the original file; `[Content_Types].xml` is adjusted when the part list changed |
| `DataModelSchema` | The model as TMSL JSON | Not written |
| `DataModel` | Not written | The original's bytes, or the original with measure edits written into it |
| `Report/Layout` | The report in the classic layout form | Rewritten from the edited report; unchanged objects keep their original form |
| `Report/StaticResources/**`, `Report/CustomVisuals/**` | Written | Written (unchanged files keep their original bytes) |
| `DiagramLayout` | From the model's diagram layout | Copied, or rewritten when the diagram changed |
| `Settings`, `Metadata` | Copied from the `.pbix` the report came from, or Desktop's default shape | Copied |
| `DataMashup`, `Connections`, `Report/LinguisticSchema`, `DAXQueries/**`, others | Not written | Copied |
| `SecurityBindings` | Not written | Not written (Power BI Desktop asks to confirm data source permissions) |

### PBIP projects

From a `.pbip` file Celestory follows the first artifact that names a report, opens that `*.Report` folder, and follows
the report's dataset reference (`definition.pbir` `byPath`) to the `*.SemanticModel` folder. A report whose dataset
reference is a connection to a service model (`byConnection`) opens without a model and with a warning.

In the `*.SemanticModel` folder Celestory reads the TMDL files under `definition/`, or `model.bim` when there are no TMDL
files, and keeps every other file (for example `diagramLayout.json`, `.platform`, `definition.pbism`,
`.pbi/editorSettings.json`) to write it back unchanged. Other per-user files in `.pbi/` (such as
`localSettings.json`) are not carried along.

**Data in a PBIP project.** A PBIP project normally has no data. Power BI Desktop can keep a local copy of the data in
`<Name>.SemanticModel/.pbi/cache.abf`; its default `.gitignore` for projects excludes that file, so a project you
get from Git or from a colleague usually does not have it. When the file is present, Celestory decodes it on open (the
same way it decodes the data inside a `.pbix`, see [How Celestory reads PBIX files](how-celestory-reads-pbix.md)) and the
report opens with that data. Started with the environment variable `WBI_BLOCK_CACHE=1`, Celestory never reads the file
and says so in the open diagnostics ("Data cache (.pbi/cache.abf) not read: blocked"). Celestory never writes or
updates `cache.abf`. See [Reports without data and sample data](reports-without-data-and-sample-data.md).

### .wbi bundles

Celestory reads the bundled PBIP project and the stored data. See [The .wbi bundle](the-wbi-bundle.md).

### model.bim

Celestory reads the TMSL model and opens it in Table, Model and DAX query view. There is no report.

## Ways to open

| How | What it accepts |
|---|---|
| **File > Open > Browse this device**, Ctrl+O, **Open a file** on the welcome screen | `.pbix`, `.pbit`, `.pbip`, `.wbi` (the dialog's file-type list also offers all files, so a `model.bim` can be chosen) |
| **File > Open > Open a folder**, **Open a folder** on the welcome screen | A project folder, a `*.Report` folder or a `*.SemanticModel` folder |
| Command line, desktop file associations | `.pbix`, `.pbit`, `.pbip`, `.wbi`, a `*.Report` or `*.SemanticModel` folder |
| **Recent** list | Anything opened or saved before |

A folder that contains several `*.Report` folders and no `.pbip` file is refused with "The folder contains several
reports; open one of the *.Report folders".

## Considerations and limitations

- Writing `.pbix` and `.pbit` is experimental and not verified in Power BI Desktop. Celestory writes a `.pbix` only for a
  report opened from a `.pbix` whose data and model, apart from measures, are unchanged; see
  [Save your work and file types](../get-started/save-and-file-types.md#what-a-pbix-save-keeps).
- Reports connected live to a model in the Power BI service, Analysis Services or Microsoft Fabric open without data.
  Celestory does not connect to those models.
- Custom visuals packaged in a report (`.pbiviz` content) are not executed. Celestory draws its own implementations of
  a few custom visuals (HTML Content and Deneb); others show a placeholder. See [Visuals](../visuals/README.md).
- The [file format support reference](../reference/file-format-support.md) lists, feature by feature, what is read,
  written, and kept untouched.

## Related content

- [How Celestory reads PBIX files](how-celestory-reads-pbix.md)
- [Working with PBIP projects](working-with-pbip-projects.md)
- [The .wbi bundle](the-wbi-bundle.md)
- [Save your work and file types](../get-started/save-and-file-types.md)
- [File format support reference](../reference/file-format-support.md)
