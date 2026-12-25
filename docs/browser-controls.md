# Genome browser

BTED embeds JBrowse 4.3.0. The **JBrowse** button opens its standalone interface.

## Navigation and tracks

Use the coordinate box to select a contig or interval. In the standalone browser, **Tracks** opens the track list and **Import tracks** adds local or remote files against a matching reference. Indexed formats require their matching index. Local files stay in the browser and may need reselection after reload; remote files require accessible URLs and CORS support.

Gene-track labels follow JBrowse's default: show the annotation `name`, or its `id` when no name is available. Hover over a gene to see its locus tag and annotated product alongside the label.

Full track titles are always shown, including reference sequence, gene annotation, publication, signal and prediction tracks. Long titles wrap on narrow screens. There is no title expand/collapse control. Track counts, drag handles, close buttons and menus remain available. Imported tracks keep their native titles.

Study endpoint tracks are titled **PMID · sequencing method**, without a repeated endpoint-type suffix. The combined track retains its **Combined transcript 3′ ends** title.

Embedded feature tracks fit the features in the visible genomic window. Empty tracks keep a 40 px minimum; stacks can expand to 1,000 px, with scrolling above that limit. Loading, zoom and error messages receive enough room to remain readable, including on narrow screens. Drag a track's lower edge to choose a height; shared views preserve that height. Reference-sequence rows and signal tracks use compact defaults.

Click a feature for its attributes and sequence in the **Feature details** panel. Gene annotations show the gene name, annotated gene product, locus tag and protein accession when available. Experimental 3′ ends show their position, strand, study and associated gene. Predicted terminator regions show their prediction score and estimated false positives per kb; putative terminators show their derivation, Rfam accession and exact reference-sequence match when available. Endpoint, predicted and putative terminator titles, labels, tooltips and details omit internal record IDs; processing fields and file paths are omitted from all scientific-feature displays. Downloads retain the original fields. **Share view** preserves the location, scale, orientation and registered public tracks. It warns when user-added tracks are omitted.

Open **About track** for the data source, assay or prediction method, and whole-track count. Reference tracks show their assembly and available sequence totals; annotation tracks identify their source and feature type. Publication details are collapsed behind the citation links. Sample accessions appear once, and signal units are shown when recorded. Technical adapter settings and internal file URLs are omitted; user-added tracks retain their native information panel.

## Symbols and counts

| Display | Meaning |
|---|---|
| Flag | Experimental one-base 3′-end record |
| Bar with outward arrowhead | Predicted or putative terminator interval; arrowhead marks its strand-oriented 3′ boundary |
| Green / red | Positive / negative strand |
| Pale context band | Optional model-input sequence window |

Interval boundaries are displayed from the published GFF3, not resolved to a new single-base endpoint. Feature details retain the original coordinates. Prediction scores remain visible; experimental scores use paper-specific definitions and are retained in the source downloads. GFF3 coordinates are 1-based and inclusive.

Joint RNIE/BATTER predictions use the same interval and arrowhead symbols as other TPE-supported predictions. Their original caller labels and scores remain in the downloaded files.

Track-header counts cover the current contig and both strands, independent of zoom or display filters. **Track total** in About track covers all reference sequences on that track. **Putative terminators** groups OTU-derived and Rfam-derived regions, separately from experimental 3′-end records. Counts exclude **Sequence context windows**. The track information retains the method citation. Missing counts are shown as unavailable, not zero. Multi-contig views do not show a single-contig total.

## Publication-level endpoint tracks

The experimental directory lists unified references. Superseded experimental assembly pages are not published. Projected records appear in study cards without a conversion line. Their tracks use the target reference for classification; original coordinates and archive identifiers remain available in the underlying records.

Within one reference assembly, sources from the same publication can share one merged experimental endpoint track. Identical coordinates on the same strand are displayed once; distinct publications and continuous signal tracks retain their separate tracks. The merged track keeps the existing style and primary filter.

Projected track headers show the full configured title, including the PMID and sequencing assay. Prediction tracks appear last in each default view; the other tracks retain their relative order.

**Download track data** offers the merged unique-endpoint GFF3 and BED, the original records with their merged-endpoint mapping, and the original source GFF3 files. Choose **Visible region** to export GFF3 records in the current view. BED and provenance are available only as full files. Merged track counts describe unique endpoints in that publication. The directory and metadata TSV sum these counts across publications. Original source files can contain more records.

Reference sequence and gene annotation tracks offer **Visible region** (FASTA or GFF3) and **Full file** (the original file across all contigs). Prediction and putative terminator tracks offer their registered files through **Download track data**. **Full file** preserves the published compressed file. For experimental endpoints, **Visible region** saves an uncompressed GFF3 from plain or gzip/BGZF sources.

## Primary classification for experimental ends and predictions

Experimental and prediction headers show **Total** only, including hidden sites on both strands of the current contig. The Unclassified legend appears only when CDS annotation is unavailable. Filled flags and arrowheads mark primary sites; outlines mark non-primary sites and outlines with a center dot mark unclassified sites. All sites are visible by default. Under **Feature filters**, clear **Show non-primary sites** or **Show non-primary predictions** to hide non-primary markers.

Following the [BATTER supplementary methods](https://doi.org/10.1186/s40168-026-02454-1), a primary endpoint lies **1–128 nt downstream of a CDS on the same strand**. The distance starts after the CDS 3′ boundary: increasing coordinates on the positive strand, decreasing coordinates on the negative strand. The 128th nucleotide is included. Multiple endpoints may qualify for one CDS. The browser uses the registered annotation for the matching assembly and contig; it does not use organism names or assembly-specific rules. An explicitly circular reference annotation permits classification across the origin.

For BATTER predictions, BTED applies the distance rule to the strand-oriented 3′ boundary of the interval, not its midpoint. This positional label does not change the predicted interval or its score.

Where the visible reference track contains only gene records, the classifier uses a separately registered complete CDS annotation for the same reference. The visible track keeps its existing appearance.

Feature details retain the distance from the nearest upstream CDS boundary when available, without repeating the classification or its definition. Missing CDS annotations (including gene-only reference files), unknown strands and non-single-base experimental records remain unclassified and visible. Annotation fetch errors appear as track errors so an unavailable file cannot silently turn endpoints into non-primary records.

Filtering experimental endpoints or predictions changes only the visible markers. BigWig signals and downloads are unchanged.

## BigWig signal

Positive and negative strands share a zero line and the same visible-window maximum within each track. The default scale is linear; **Signal scale** also offers `Log (1 + value)`. Panning and zooming recalculate the visible-window scale. Different conditions and windows scale independently, so their displayed peak heights are not directly comparable. Hover values and downloads retain the original BigWig values.

## Embedded controls

The embedded view retains navigation, track order, strand filters, reference direction and sequence controls. Application-level session/plugin management remains in the full browser. Menus omit unsupported displays, disabled actions and duplicate exports. User-added tracks retain their native controls. Mirrored signal tracks do not support SVG export.

The embedded frame follows the rendered track height when tracks are added, hidden, minimized or resized. It includes its border thickness so the whole browser needs no inner vertical scrollbar; scroll the page to browse the track stack. Dense individual tracks remain scrollable. ZIP archives contain ready-to-use files without nested gzip compression. On GTDB and GEM pages, **Download ZIP** includes the reference FASTA and all available annotation, prediction and putative terminator files. On experimental pages, **Download ZIP** saves `BTED-Experimental-<assembly>.zip`. Each assembly directory contains `metadata.tsv` and a `studies/PMID_<number>/` folder per publication. Mapped files are grouped under `mapped-from-<original assembly>/`. **Metadata (TSV)** downloads the table alone. Use **Download track data** in the track menu for individual files and predictions.

The details and track-list panels use a same-origin React portal with isolated styles. Without an external host, JBrowse uses its native panel. **Reload** creates a fresh browser view while reusing valid cached data.

## Reuse and bulk downloads

Genome pages and track menus retain per-genome file, signal, provenance, and prediction downloads. Full scientific packages for batch retrieval are hosted on the BTED Hugging Face dataset without querying the web catalog. Public pages and active read APIs temporarily allow automated requests, while retired AI guide assets (`/llms.txt`, `/api-guide.md`) and unused legacy list/search API endpoints return `410`.

The local Data notes preview contains two draft experimental views generated from `site/assets/examples.json`, with source references and checked coordinates. Examples are omitted from release pages while selection is in progress. Share view v1 does not encode feature-filter switches; the draft views use default filters. Static documentation and case data require no catalogue query.

## Pinned JBrowse fixes

`install_bted_plugin` in `scripts/stage_site.py` patches the fixed 4.3.0 application during assembly. Patch matching fails if the expected code changes.

- The existing sequence-letter patch changes the zoom threshold and caps font size.
- The sequence panel omits the help button and generic subfeature note. A single CDS matching its parent gene in position, strand and displayed annotations stays available for sequence extraction without a second details panel. Distinct subfeatures remain accessible.
- Sequence type selection uses `hasExon`, rather than `hasExonOrCDS`, for exon/intron-specific modes. CDS-only annotations retain **CDS**, **Protein**, **Genomic** and flanking genomic-sequence modes.
- The sequence dialog memoizes its `SimpleFeature` input to avoid repeatedly restarting sequence requests on render. The 4.3.0 sidebar already contains this fix.

The sequence-selection and memoization changes follow RAPPTOR's `@jbrowse/core` 3.7.0 patch, adapted to the 4.3.0 application. Patched chunks and the runtime use versioned filenames to avoid old immutable browser caches. Coordinates and sequence extraction remain native JBrowse operations.

## Data caching

Fixed HF URLs use HTTP caching. Cache Storage additionally retains up to 128 successful Range slices of at most 512 KiB each (about 64 MiB), keyed by the full revisioned URL and Range. Errors, unversioned URLs, conditional requests and explicit `no-store` requests bypass this cache. Storage failure falls back to normal fetching.

Small registered computational files up to 512 KiB are checked against their registered size and checksum before the proxy serves them. Larger files stream upstream. Registered, version-matched backup URLs can handle upstream failures; arbitrary remote URLs are not accepted.
