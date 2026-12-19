# Reproduce the website, data and manuscript results

Choose the output you need below. A website build uses registered scientific
files; recreating those files requires their source-processing workflow and exact
inputs. The inventory was reviewed on **November 26, 2026** against local source
code and saved release receipts.

## Available code and remaining workflow gaps

| Output | Repository entry points | Additional material required |
|---|---|---|
| Website and API | [`stage_site.py`](../scripts/stage_site.py), [`worker/`](../worker/src/worker.js), [`site/`](../site/assets/collections.js), [`JBrowse plugin`](../jbrowse-plugin/src/plugin.js) | Fixed scientific snapshot, original JBrowse application and local D1 fixture/configuration; see [build instructions](deployment.md) |
| Frozen v0.4.0 experimental files | [`build_experimental_release.py`](../scripts/build_experimental_release.py), [`prepare_reference.py`](../scripts/prepare_reference.py), [`bted_pipeline/`](../bted_pipeline/__init__.py) | Retained archives and registry; this builder does not regenerate later experimental supplements |
| v0.5.0 experimental extension | [`experimental-api.js`](../worker/src/experimental-api.js) reads the release | Source curation/build scripts and canonical evidence remain in the October 30–31 local batches |
| November 19 experimental supplement | Generic v0.5.0 reader and asset registration schema | Source parsers, coordinate checks, sample mapping and publication preparation remain in `BTED-candidate-review-2026-11-19` |
| Experimental predictions | [`experimental_predictions.py`](../scripts/experimental_predictions.py) handles bindings | Inference code, model inputs and packaging are separate; local November 6 and November 19 batches record those steps |
| Experimental signal tracks | [`experimental_signals.py`](../scripts/experimental_signals.py), [`build_jbrowse_release.py`](../scripts/build_jbrowse_release.py) | Registered BigWig inputs and source-specific provenance; registration code is not a general raw-read processing pipeline |
| Publication-level endpoint merging | Generic Worker reader | `BTED-paper-track-merge-2026-11-10/prepare.py`, record mappings and fixed input files remain local |
| Reference-coordinate projections | [`project_endpoints.py`](../scripts/project_endpoints.py), generic Worker reader and [`migration 0016`](../database/migrations/0016_reference_projections.sql) | Fixed input manifest, references, endpoint records and recorded UCSC tools from the accepted projection batch |
| GTDB prediction tracks | [`build_collections.py`](../scripts/build_collections.py), [`prepare_collections_d1.py`](../scripts/prepare_collections_d1.py) provide presentation/registration | Track construction and corrected caller selection remain in the November 18 and November 23 local batches; frozen BEDs are inputs to downstream analyses |
| GEM CDS recovery | [`recover_gem_cds.py`](../scripts/recover_gem_cds.py), [`index_gem_ffn.py`](../scripts/index_gem_ffn.py), [`verify_annotation_correspondence.py`](../scripts/verify_annotation_correspondence.py) | Accepted recovery manifest, original annotation archive and exact-reference correspondence |
| GTDB and other annotation recovery | [`recover_legacy_sources.py`](../scripts/recover_legacy_sources.py), [`prepare_legacy_cds_registration.py`](../scripts/prepare_legacy_cds_registration.py) | GTDB-specific November 16 batch and source manifests; inactive non-GEM candidates are separate from accepted production data |
| Taxonomy and collection metadata | [`prepare_taxonomy_d1.py`](../scripts/prepare_taxonomy_d1.py), [`build_runtime_metadata.py`](../scripts/build_runtime_metadata.py) | Supplementary R207 classification scripts and receipts remain in the November 23 local batch; existing migration generators have historical preconditions |
| Manuscript tree and GC-density figure | [`plot_phylogeny.py`](../scripts/plot_phylogeny.py), [`plot_gc_density.py`](../scripts/plot_gc_density.py) | [Three fixed input files](../data/analysis/README.md) are included; dependency versions are recorded in [`requirements-figures.txt`](../scripts/requirements-figures.txt) |
| Gene context, density/quality and application analyses | No public analysis entry point yet | Exact cohort, corrected shard manifest, analysis code and numerical outputs remain local or on the research server; inclusion in the manuscript varies by analysis |

Batch names above are relative to the maintainer's `_workspace/outputs/`. Those
files are Git-ignored and are not available from a fresh public clone. The local
submission inventory connects each workflow to its precise files and current
inclusion decision.

## Keep the scientific definitions with the code

- Preserve versioned assembly accessions, contig accessions, strand, coordinate
  convention and PMID/DOI throughout each transformation. Genome display names
  are not identity keys.
- BED uses zero-based half-open intervals; GFF3 uses one-based closed intervals.
  Keep source coordinates and recorded boundary exceptions alongside derived data.
- GTDB TPE-supported records include an independent `batter` caller token,
  including `RNIE,batter`. Exclude RNIE-only records. Prediction records, unique
  experimental endpoints and source records are different counting units.
- The current experimental inventory is 49,837 source records and 45,703 unique
  original-reference endpoints. Accepted projections of 3,429 source records
  provide alternative coordinates; 128 records remain only on their original
  references. Projections do not increase source-record totals.
- Experimental scope excludes community meta-Term-seq and the candidate sources
  identified by DOI `10.1371/journal.pgen.1009634` and
  `10.1128/mSystems.00996-21`. Existing PMID `35491820` remains included.
- Keep the fixed 1,000-genome analysis cohort distinct from the separate
  2,000-genome Figure 3 input collection. Read corrected gene-context shards
  through their saved `source_shards.json`, replacing superseded rows.
- The current tree compares 20 BATTER literature experimental references with
  30 BTED references. These rings measure experimental-reference coverage.
  Model-training coverage requires a separate verified training inventory.

The [current release](releases/current.md) defines accepted website counts;
the [fixed-input table](deployment.md#fixed-inputs) defines scientific file pins.
Original data and historical acceptance receipts remain immutable evidence.

## Organize source without breaking its callers

The repository maintains one website implementation with task-named build
entry points. Superseded site builders and importers have been removed. Keep
reusable parsers in `bted_pipeline/`. Promote reviewed local
scientific workflows into topic directories under `scripts/` when their inputs
and dependency contracts are ready. Update direct callers and checks together
when moving shared implementations.

For each promoted workflow, provide its ordered commands, pinned input manifest,
dependency versions, output definitions and a small check of its scientific
contract. Separate data transformation from HF publication, D1 activation and
deployment. Historical upload/import scripts require their original preconditions;
they are not general reproduction commands.

Raw data, generated tables, figures, job logs, SQL bundles and local database
copies belong in `_workspace/outputs/<batch>/`. Source packages should identify
external data by accession and immutable revision. Archive identifiers and
provenance must survive any later source relocation.

## Run the selected scientific workflows

The figure scripts use the accepted 1,000-genome cohort and require explicit
input and output paths. Their calculations and visual specifications are retained
from the accepted analyses. With Python 3.13, install the recorded figure libraries:

```sh
python -m pip install -r scripts/requirements-figures.txt
python scripts/plot_gc_density.py --data data/analysis/gc_density.tsv --out-dir _workspace/outputs/manuscript/gc
python scripts/plot_phylogeny.py --tree data/analysis/tree.nwk --annotations data/analysis/tree_annotations.tsv --out-dir _workspace/outputs/manuscript/tree
```

The GC table supplies `accession`, `phylum`, `genome_gc_percent`,
`genome_length_bp`, `tpe_prediction_count` and `tpe_density_per_mb`. The script
recomputes density from count/length, checks all 1,000 distinct accessions and
retains the recorded top-ten phylum colors. Outputs are PNG/PDF/SVG and
`density_statistics.json`; the reported P value has no phylogenetic correction.

The tree and annotation table must have matching leaf IDs and order. The table
supplies `assembly_accession`, `tree_tip`, `tree_index`, `phylum`,
`ring1_phylum_color`, `angle_degrees`, `root_to_tip_branch_length`,
`ring2_batter_experimental_phylum_covered`,
`ring3_bted_experimental_phylum_covered`, `tpe_prediction_count` and
`tpe_density_per_mb`. The script validates saved depths and angles and draws
PNG/PDF/SVG without changing the tree or its numerical annotations.

For endpoint projection, use Linux with Python 3.12+ and the recorded UCSC Kent
utilities (`linux.x86_64.v385`, BLAT 36x2). The executable directory must contain
`faToTwoBit`, `faSplit`, `blat`, `liftUp`, `axtChain`, `chainSwap` and `liftOver`;
the workflow also uses `/usr/bin/time` for execution logs.

```sh
python scripts/project_endpoints.py --input-root /path/to/projection-inputs --tools-dir /path/to/kent-tools --output-dir /path/to/projection-output
```

The input root contains `inputs/manifest.json`; its reference FASTA, BED6 and
source-record paths remain relative to that root. Each pair identifies versioned
source/target assemblies, source record counts and the recorded alignment chunk
count. Outputs are confined to `results/`, `intermediate/` and `logs/` below the
output directory. Original source-record copies accompany mapping, exception,
BED and GFF3 outputs. `--source <accession>` preserves the original incremental
contract: other pairs must already have accepted summary files in that output
directory. The original batch entry point remains a thin adapter to this code.

Projection acceptance retains the unique forward and reciprocal mappings and
the identical, uniquely located strand-oriented 101-nt window. This workflow
assumes the complete circular reference inputs documented by the accepted batch.
It does not fetch inputs, publish files or activate database records.

## Check the submission inventory locally

```sh
python scripts/inventory_submission_code.py --output-dir _workspace/outputs/BTED-submission-code-2026-11-26
python scripts/validate_repo_layout.py
python scripts/check_markdown_links.py
python -m unittest discover -s tests -p 'test_submission_inventory.py' -q
python -m unittest discover -s tests -p 'test_release_documentation.py' -q
```

The inventory writes `CODE_INDEX.md` and `code-inventory.json`. It records paths
and sizes without importing scripts or reading biological data. Installed
dependencies, generated bundles and historical source copies are excluded with
their subtree locations recorded. Archived and remote-only scripts require their
own source-location records. This inventory locates code; it does not certify
that a workflow reproduces a published result.

Submission packaging still requires promotion of the remaining source-curation,
prediction and analysis workflows, portable upstream input/environment specifications, a small clean-environment
reproduction, a final manuscript figure/table mapping and a frozen code release.
The repository has no declared software license; authors must settle the reuse
terms before that release. A code citation should identify the actual frozen
version and agreed authorship rather than an invented manuscript identifier.
