# Maintain the BTED database

The [Worker](../worker/src/worker.js) reads `bted-catalog` through its `BTED_DB` binding. D1 stores metadata, indexed directory rows and file registrations. Sequence and track files stay at immutable Hugging Face revisions.

## Start with an empty local database

Run either command from the repository root with Python 3.12+ and SQLite JSON and FTS5 (trigram) support:

```sh
python scripts/init_database.py                    # check in memory
python scripts/init_database.py dist/bted.sqlite   # create a new file
```

The [initializer](../scripts/init_database.py) refuses to overwrite a file. It builds the schema only: there are no production rows, credentials or active collections. A standalone SQLite file is not a Wrangler binding.

The initializer combines the [baseline](schema.sql), selected [schema changes](migrations/) and [curated exports](curated.sql). Do not run the migration directory in numeric order: the baseline already includes analytics and prediction columns, and some files modify existing records. When changing the schema, update the initializer and [reader tests](../tests/test_database_schema.py) together. Review the delta for existing D1 databases separately.

## Find the right tables

| Data | Tables and relationships |
|---|---|
| Active collection | `bted_collections` selects a ready `hf_directory_releases` version. Check its `summary_json` for the physical storage version and reference dependencies. |
| Catalogue and search | `hf_directory_genomes`, `hf_directory_search` and `bted_taxonomy_records`. Keep row IDs, search entries and classification keys aligned. |
| Retained experimental references | `release_versions`, `assemblies`, `contigs`, `publications`, `sources`, `source_accessions`, `tracks`, `assets` and `endpoints`. |
| Experimental extensions | `bted_experimental_v05_assemblies`, `bted_experimental_v05_sources` and `bted_experimental_v05_files`. `bted_reference_projections` links original and displayed coordinates. |
| Curated downloads | `bted_curated_exports` stores three JSON payloads. `bted_curated_datasets` exposes the internal metadata rows for review. |
| Computational data | `hf_runtime_*` stores GEM lookups. `gtdb_genome_assets` and `gtdb_genome_annotations` pin GTDB data and independently verified CDS annotations. |
| Usage | [Daily aggregates](../docs/USAGE_ANALYTICS.md) are independent of release data. |

## Update a study or collection

1. **Identify the change.** Record the PMID/DOI, exact assembly version, contig, strand, coordinate convention and evidence. Read the affected keys and active logical and storage versions. Check [collection rules](../docs/COLLECTIONS.md) before changing membership.
2. **Prepare files and registrations.** For new bytes, verify the reference and indexes, publish to an approved immutable revision, then register paths, sizes and checksums. Keep original and projected coordinates separate. Follow the [metadata contracts](../docs/GENOME_METADATA.md) for predictions, signals and study merges.
3. **Reconcile counts.** Count distinct (contig, position, strand) per PMID and unified assembly. Sum those counts for `feature_totals.endpoints`. For `unique_endpoints`, take the union across publications on each assembly, then sum. Recalculate from coordinates, not per-study totals. Update the public `summary_json.browse`, affected directory rows, [study counts](../worker/wrangler.jsonc) and [homepage snapshot](../docs/COLLECTIONS.md#homepage-statistics-snapshot) together. Preserve the native inventory.
4. **Refresh downloads** as described below. Review the change on a local fixture with the affected keys. Check counts, joins, file bindings and `PRAGMA foreign_key_check`. Keep version guards, apply SQL, verification and recovery together. [Past changes](changes/) are examples, not install scripts.
5. **Release only the reviewed delta.** Check the [D1 budget](../docs/D1_METADATA.md), obtain authorization, then use the [release procedure](../docs/deployment.md#release-and-recovery). Retain the original evidence and operation receipts outside Git.

## Refresh experimental downloads

Run `python scripts/export_experimental_metadata.py` to validate the registry against the homepage and per-study counts. It does not publish changes. Prepare these three `bted_curated_exports` rows together:

| `name` | `payload` input |
|---|---|
| `experimental-metadata.tsv` | [One row per PMID and unified assembly](../data/registry/experimental-metadata.tsv) |
| `experimental-publications.tsv` | [One citation per PMID](../data/registry/experimental-publications.tsv) |
| `archive-roles.json` | [Archive roles](../site/assets/archive-roles.json) as a JSON object |

Encode each TSV as an array of objects with string values in header order. Preserve empty fields and both internal fields, `sample_strain` and `raw_data_accessions`. The Worker and static build omit both columns from public TSVs. Verify the view against the registry and compare each assembly's TSV with its subset of the bulk export. Updating staged files alone does not update D1.
