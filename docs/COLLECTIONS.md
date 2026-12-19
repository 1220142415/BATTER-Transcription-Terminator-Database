# Three independent collections

The default browsing entry is `/experimental`. `/gtdb` and `/gem`
have their own filters, records, details, browser configurations and downloads.
An accession appearing in two collections has two independent URLs; it is not merged.
GEM detail pages and collection APIs are addressed by OTU ID (`/gem/<OTU-ID>`,
e.g. `/gem/OTU-2832`), resolved through static sharded JSON maps in
`assets/gem-otus/`. Legacy `.html` and `/genomes*` routes are retired and return 404.

Each directory displays 10 genomes per page. Use **Previous**, **Next**, or the
page selector to navigate. The table expands vertically; horizontal scrolling
keeps every column accessible on narrow screens. The API also retains its
existing 3-, 25- and experimental-only 100-row page sizes.

Experimental detail pages show NCBI as the default classification and GTDB as
the supplementary classification. Display labels omit the GTDB release and GEM
supplement; recorded taxonomy versions and source metadata remain available.

In **Experimental 3′ ends**, the **Sequencing technology** column shows the
distinct endpoint assays from each genome's published sources. A genome can have
multiple tags. Choose a technology to include every genome carrying that tag;
taxonomy, data-type, annotation and search filters continue to apply. Shared URLs
retain the selection as `assay=Term-seq` (or another registered assay).
Tags combine published endpoint assays and accepted projection groups on the
displayed reference. A repeated assay contributes only one tag. Audit-only sources,
companion assays and prediction methods do not add tags.
The directory API returns `sequencingTechnologies`, `filterData.assay` and
`facets.assay`; `assay` is an exact tag filter. Experimental directory responses
and linked facets refresh after 60 seconds, independently of coordinate releases.

The old aggregate `/genomes*`, `/methodology*`, and `.html` page routes (outside
`/jbrowse/`) are retired and return 404 with no redirects. The legacy aggregate
directory and home-summary APIs are retired; no second aggregate directory
is retained for rollback. Production keeps only active releases and actual online
dependencies, including the audit-only reference registry described below.

| Collection | Scientific input | Classification |
|---|---|---|
| GTDB predictions | 182,571,570 BATTER-supported intervals across 62,291 assemblies; fixed per-file revisions | GTDB R207.0 (2022) |
| Experimental 3′ ends | Study-reported endpoints, registered signals and existing model predictions | NCBI Taxonomy verified by exact assembly version and TaxID; GTDB R207.0 supplementary |
| GEM | BATTER predictions and putative terminators from multiple genome sources | GTDB R89 (GEM) |

The active GTDB directory is `202612050000000000000001`, using physical storage
`19d287cdc5dab25026d996be`. All 62,291 input assemblies are published. Scientific
files use independently registered reference, annotation and prediction revisions.
For seven exact assembly matches, the active GTDB summary's `gtdb_prediction_sets` pins the Experimental BATTER run, revision, sequence-verified contig aliases and uncovered contigs. The GTDB reference and annotation pins remain independent. Downloads use the original prediction contig IDs; the browser maps aliases to GTDB coordinates before CDS classification. GCF_003932715.1 covers NZ_CP020700.1 only.
Other GTDB BATTER-supported records include joint `RNIE,batter` calls; RNIE-only calls are excluded.
The 1,860 recovered assemblies now have complete seven-rank GTDB R207
classifications, matched by exact assembly version. All 62,291 GTDB directory
entries have a recorded phylum; see the [taxonomy correction](../database/changes/2026-12-05-gtdb-taxonomy/README.md).

## Runtime and build

The homepage uses fixed categorical colors across collection tabs. Naming pairs
Actinomycetota/Actinobacteriota, Pseudomonadota/Proteobacteria,
Bacillota/Firmicutes and Cyanobacteriota/Cyanobacteria share a color. These are
visual nomenclature groups; each collection retains its own recorded labels,
membership, counts and filter values. Firmicutes_A keeps a separate color.
Other phyla use the neutral color of the grouped "Other phyla" segment.
The naming correspondences follow LPSN's phylum entries for
[Actinobacteria](https://lpsn.dsmz.de/phylum/actinobacteria),
[Proteobacteria](https://lpsn.dsmz.de/phylum/proteobacteria),
[Firmicutes](https://lpsn.dsmz.de/phylum/firmicutes) and
[Cyanobacteria](https://lpsn.dsmz.de/phylum/cyanobacteria-1).
GTDB's [FAQ](https://gtdb.ecogenomic.org/faq) explains the distinct higher taxa
represented by alphabetic suffixes; these suffixes are not removed for coloring.

- `/api/collections`: D1 release descriptions, per-collection counts and publication coverage.
- `/api/collections/{collection}/directory?v={version}`: existing indexed, linked-facet D1 pagination, 25 rows per page.
- `/api/collections/gtdb/{id}` and `/config`: D1 metadata and JBrowse config.
- `/api/collections/gtdb/{id}/files/{file}?revision={snapshot_commit}`:
  allowlisted, fixed-revision scientific files with Range support. Reference FAI
  contig count and total length must agree with D1 before returning a config.
- `/api/collections/gem/{id}` and `/config`: original D1 metadata and computational
  tracks only, without experimental overlays.
- `/api/collections/experimental/{id}/config`: registered reference, endpoint,
  signal and prediction tracks. Study cards and ZIP continue using the existing
  live D1 APIs; predictions have separate download links.

## Homepage statistics snapshot

`data/registry/home_statistics.json` is embedded in the generated homepage.
Statistics, collection switching, phylum filters and distribution plots make no API
requests. Search obtains active collection versions only after a user enters a
query; catalogue pages and genome details retain their live APIs.

Rebuild the snapshot when collection membership, taxonomy or feature counts
change. `scripts/build_home_statistics.py` reads reviewed local directory
databases, saved collection metadata and complete experimental directory pages:

```sh
python scripts/build_home_statistics.py --collections <collections.json> \
  --gtdb-db <gtdb.sqlite> --gem-db <gem.sqlite> \
  --experimental-pages <pages.json> --captured-at YYYY-MM-DD
```

The output must agree with the saved collection totals and phylum counts before
the site builder accepts it. GTDB/GEM densities are prediction records divided
by each assembly's recorded length in Mb. Each valid genome has equal weight.

Experimental browsing excludes original study assemblies with active coordinate
projections. Directory and homepage searches use `reference_status=unified`;
original detail URLs and file registrations remain accessible. The homepage
snapshot's `browse` view counts only visible assemblies for composition and
length statistics. Source-record, publication and scientific-file totals retain
their full inventory scope. Directory summary counts reuse the existing
experimental directory response without another query. Unscoped API requests
retain the complete inventory. `dataset.sortEndpoints` and `filterData.endpoints`
use the same total as `study_view.record_count` on the detail page. This total
combines `dataset.nativeEndpoints` and `dataset.projectedEndpoints`. Sum only
the former across all references to reproduce the source inventory. The same
projection groups contribute to sequencing filters, PMID search and ordering
before pagination. Study cards describe the reviewed selection of records, not
a mechanism assigned to each endpoint. Projected studies retain the scope of
the original publication and reference.
The median and a 20-bin histogram are computed locally; bins span that phylum's
minimum to maximum, with the maximum included in the final bin. Constant-density
groups use one bin. Zero predictions are included; missing or nonpositive lengths
are excluded from density statistics while their genomes remain in totals.
The compact plot shows genome counts and density units. Experimental tables
retain source-record counts. The snapshot contains aggregates only.

The homepage has one Collections section with Experimental, GTDB and GEM tabs.
Its summary reports assemblies and phyla, plus publication/species coverage and
unique records/predictions for Experimental, or total and median assembly length
for GTDB/GEM. The top strip holds the main record totals.

The composition bar reports assembly proportions. The table reports median
assembly length in Mb instead of repeating those proportions. GTDB/GEM length
values open a 20-bin histogram with assembly counts and a median marker;
experimental lengths remain plain values. Length bins use base pairs in the
snapshot and Mb on the plot. Length summaries
include only positive recorded lengths; total length is the sum across assembly
records, including homologous sequence in different assemblies. The homepage's
Putative terminators metric is the GEM collection's 2,538,172 OTU and Rfam spans;
context windows are excluded. Experimental source-record and deduplicated
coordinate counts remain separate. GEM labels identify collection membership,
not the original database of every genome.

## Experimental membership

The current logical directory `202610310000000000000005`, using storage
`202610220000000000000006`, contains **35** experimental references with
96,117 source records, 78,767 unique original-reference endpoints and 400,681
predicted regions. These are separate counting units.

The frozen source S002 (PMID `38030608`) remains metadata-only. Its assembly,
`GCF_000005845.2`, now has accepted endpoint data from later sources and is a
current experimental member. Source-level audit status must not be used to
exclude an assembly that has other accepted sources. The retained reference
registry is still an online dependency for legacy source/reference URLs.

The directory displays 31 unified references. The four linked original
references retain 6,846 records. Of these, 6,426 have accepted projections onto
three unified references and 420 remain available only in the original coordinate
systems. The unified view contains 89,271 native records plus those 6,426 projections.
Original-reference records and files remain available.
Signals retain their original references; Primary classification of projected
endpoints uses the target reference. See [current release](releases/current.md).

All three directories default to ascending Genome ID order. Experimental and
GTDB use the existing index on their standard NCBI accessions; GEM uses natural
accession keys. This avoids mixing raw and naturalized keys from older imports.
Experimental projection-source assemblies are labelled
**Original study assembly**: their original-coordinate records and signals are
retained alongside coordinate-converted views on linked reference assemblies.
They remain after other results before pagination, including explicit column
sorts; the selected sort applies within each group. This label describes their
role in BTED, not an external archive or assembly retirement status.
Detail-page reference notices and coordinate-converted reference links are
shown only for these three original study assemblies. Other detail pages omit
generic related-assembly notices. Prediction methods remain available in data
descriptions rather than badges beneath the headline counts.

Query caching and D1 costs are described in [D1 metadata](D1_METADATA.md).

`bted_collections` binds each collection to a ready `hf_directory_releases` entry.
The existing directory table and indexes hold independent version-scoped rows.
`gtdb_genome_assets` registers each published genome's group and scientific revision.
No runtime metadata lookup falls back to a TSV or remote HF metadata JSON.

## Classification records and defaults

`bted_taxonomy_records` separates classification from organism identity, gene annotation
and coordinate files. Its key is `(version, genome_id, system, taxonomy_version)`;
`version` refers to the collection's immutable directory release. Collections never
share or merge a genome row. `bted_collections.taxonomy_system` and
`taxonomy_version` select the default classification. The indexed directory's six
rank columns are a projection of that default, not an independently edited lineage.
Changing defaults requires a new directory release and refreshed summaries/search.

Systems are `ncbi`, `gtdb` and `gem_original`. NCBI records have TaxID, retrieval
timestamp, exact matched assembly, official assembly/Taxonomy links and evidence.
Their taxonomy version is empty: a retrieval date is not a release number.
GTDB records name `R207.0`; GEM-supplied OTU classification is based on the GTDB R89 framework, identified by direct taxonomy-table comparison (see [metadata methods](GENOME_METADATA.md#computational-references)). Existing
`gem_original` records retain their empty version key for compatibility; the
collection and classification labels identify R89. `verified` identifies a checked exact match;
`retained` preserves a published mapping without asserting fresh classification;
`unmatched` means no exact accession-version match; `pending` means the assembly
identity could not be resolved. Unmatched/pending records have empty ranks.
Missing ranks are never filled from another system or a newer/paired assembly.

`/api/collections/{collection}/{genome}/taxonomy` returns the selected default,
all classifications and their evidence from D1. Experimental page metadata uses
the explicit experimental collection release, not the latest unrelated directory.
The detail page shows NCBI by default, with GTDB and historical GEM in separate
expandable blocks. Study organism names, strains, coordinate files and signals
remain unchanged. ZIP metadata adds named default-taxonomy and GTDB fields without
overwriting study species. GTDB/GEM detail metadata exposes its classification
records while retaining the existing browser configuration contracts.

All 30 experimental references have verified NCBI taxonomy and supplementary
GTDB R207.0 classification. GTDB coverage comprises 25 exact catalogue matches
and five GTDB-Tk 2.3.2/R207_v2 classifications. `GCF_000005845.1` retains its
recorded TaxID-based NCBI provenance; no assembly-version substitution is implied.
Historical classification and import receipts remain local evidence, not online
rollback directories or restart instructions.

`prepare_collections_d1.py` and `prepare_taxonomy_d1.py` retain fixed historical
migration preconditions. Prepare a bounded current correction under the
[database procedure](../database/README.md); do not replay initial importers or
rebuild the full search index for an ordinary metadata change.

`scripts/build_collections.py` reads `data/registry/collections.json` for page release
bindings and labels. Runtime counts come from D1. `scripts/stage_site.py` invokes
this builder after the existing Worker page generators. Keep `BTED_COLLECTION_REVISION`
in the Worker configuration aligned with the release so edge caches cannot mix releases.

## Acceptance and recovery

Check all three entry points, linked filters, header sorting, pagination, configurations and affected downloads. Browser checks must inspect actual feature or signal rendering. See [Deployment](deployment.md) for checks and [the current release](releases/current.md) for active versions and recovery.
