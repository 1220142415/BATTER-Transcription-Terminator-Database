# BTED — Bacterial Transcript 3′ End Database

BTED provides bacterial RNA 3′-end records from published studies, BATTER model predictions, and available sequencing-signal tracks. Each dataset is linked to its publication, experimental method, conditions, and reference assembly.

**[Browse BTED](https://bted.xulab.science/)** · [Data and sources](docs/SOURCES.md) · [Build the website](docs/deployment.md) · [Report an issue](https://github.com/1220142415/BATTER-Transcription-Terminator-Database/issues)

## Data collections

| Collection | Available data | Classification |
|---|---|---|
| [Experimental 3′ ends](https://bted.xulab.science/experimental) | 29 unified and 3 original references; 91,450 source records, 74,193 unique endpoints and 387,507 predicted regions | NCBI Taxonomy and supplementary GTDB R207.0 classifications where available |
| [GTDB](https://bted.xulab.science/gtdb) | 62,291 / 62,291 assemblies; 182,571,570 predicted regions | GTDB R207.0 (2022) |
| [GEM](https://bted.xulab.science/gem) | 42,904 genomes; 122,039,507 predicted regions, with augmentation/Rfam regions where available | GTDB R89 (GEM) |

Counts follow the saved [December 18, 2026 release record](docs/releases/current.md) and are reported separately for each collection. Genomes may occur in more than one collection. The experimental total counts source records, including records from different studies at the same position. Coordinate projections provide alternative views of existing observations and do not add source records.

RNA 3′ ends can result from transcription termination or RNA processing. Experimental records and model predictions are therefore presented as separate evidence types. See [source-specific interpretation](docs/SOURCES.md) and the [BATTER study](https://doi.org/10.1186/s40168-026-02454-1).

## Browse and download

1. Select a collection and search by genome identifier or organism name.
2. Filter by classification or data availability. Click a table heading to sort; click it again to reverse the order.
3. Open a genome to inspect its reference, tracks, publications, and downloads.

Experimental genome pages have a **Downloads** section grouped by PMID, with endpoint BED/GFF3 files, one source-metadata TSV and file sizes. The study ZIP contains the same essential files, using compressed copies when available. Prediction files are listed separately. BigWig tracks show the registered samples or conditions; each track scales to its visible window. Peak heights across separately scaled tracks are not directly comparable.

Scientific files are hosted in the [Hugging Face dataset](https://huggingface.co/datasets/liurulong/terminator). The website uses fixed file revisions and D1 for current metadata. The [v0.4.0 file guide](docs/experimental-files.md) describes experimental GFF3, metadata and supplementary tables. That frozen package contributes 20 endpoint-bearing references. The v0.5.0 extension and subsequent supplements supply the remaining current experimental data, including endpoints for the formerly metadata-only GCF_000005845.2 reference. Use the [fixed-input table](docs/deployment.md#fixed-inputs) for per-file revisions and the [current release](docs/releases/current.md) for accepted coverage.

## Run and reproduce

Requirements: Python 3.12+, Node.js 24, and the pinned inputs in the [build and deployment guide](docs/deployment.md). Run from the repository root:

```sh
python scripts/validate_repo_layout.py
python scripts/check_markdown_links.py
python -m unittest discover -s tests -p 'test*.py' -q
node --test tests/*.mjs
```

The build guide covers the JBrowse application, scientific-file snapshots, plugin build, Cloudflare configuration, and recovery. A static preview alone does not provide the production D1 APIs.

For data processing and manuscript analyses, start with the [reproducibility map](docs/REPRODUCIBILITY.md). It distinguishes available repository code from workflows whose scripts or inputs still reside in local research batches. Website build validation does not establish end-to-end reproduction of every scientific dataset.

The selected manuscript tree and GC-density figures include [fixed input tables and drawing commands](data/analysis/README.md). Coordinate projection uses `scripts/project_endpoints.py` with explicit input, output and tool directories.

## Repository guide

| Directory | Contents |
|---|---|
| `worker/` | Cloudflare Worker, D1 queries and file routes |
| `site/` | Browser interactions and styles |
| `jbrowse-plugin/` | Track glyphs, signal display and browser controls |
| `scripts/` | Site builders, data preparation and validation |
| `bted_pipeline/` | Experimental-data normalization and checks |
| `database/` | Schema, ordered migrations and reviewed data changes |
| `data/` | Frozen releases, source records and reference mappings |
| `tests/` | Regression tests and small fixtures |
| `docs/` | Data methods, architecture and operations |

[Architecture](docs/ARCHITECTURE.md) · [Database](database/README.md) · [Script index](scripts/README.md) · [Data reproducibility](docs/REPRODUCIBILITY.md) · [Contributing](CONTRIBUTING.md) · [Current deployment](docs/releases/current.md)

Local project progress is in `_workspace/PROGRESS.md` (Git-ignored). Select the relevant current batch there and read its status and runbook. GTDB ingestion and CDS recovery are complete; historical importer checkpoints are not restart instructions.

## Citation and reuse

For BATTER predictions, cite:

Jin, Y., Cui, J., Liu, R. et al. **Conserved 3′ stem-loop structures enable comprehensive analysis of bacterial transcription termination in metagenomes.** *Microbiome* 14, 222 (2026). [doi:10.1186/s40168-026-02454-1](https://doi.org/10.1186/s40168-026-02454-1).

For experimental data, also cite the original studies linked on each genome page and in the [source catalogue](docs/SOURCES.md). Record the collection, genome accession and downloaded file revision in your analysis. Third-party data retain their source-specific reuse terms. This repository does not yet declare a software license.
