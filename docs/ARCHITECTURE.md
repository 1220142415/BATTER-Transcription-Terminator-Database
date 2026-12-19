# Architecture

## Request flow

```text
scripts/stage_site.py → dist/worker-site/ (HTML, JS, CSS, JBrowse)
                              ↓
Browser → worker/src/worker.js → D1 (collections, taxonomy, studies, samples, assets)
             ↓
         Fixed Hugging Face files (FASTA, GFF3, BigWig, indexes)
```

D1 is the production metadata source. JSON is the API response format. Homepage statistics are embedded from a reviewed release-time snapshot and refreshed offline when their inputs change. Registry TSVs provide curation and build inputs, not a fallback when D1 is unavailable. Scientific-file routes resolve registered revisions and support HTTP Range requests.

## Code locations

| Path | Responsibility |
|---|---|
| `worker/src/worker.js` | Routing, D1 queries, caches, browser configuration, file proxy and usage counts |
| `worker/wrangler.jsonc` | Deployment and D1 binding |
| `site/assets/`, `site/css/` | Directory controls, study cards, downloads and layout |
| `scripts/stage_site.py` | Build orchestration and pinned JBrowse patches |
| `scripts/build_site.py` | Shared templates and source-specific browser tracks |
| `scripts/build_batter_browser.py`, `scripts/build_collections.py` | Browser registries, homepage, directories and shared genome shells |
| `jbrowse-plugin/src/plugin.js` | Track glyphs, signal scaling and embedded-browser controls |
| `bted_pipeline/` | Experimental-data normalization and validation |
| `database/` | Local schema, historical migrations and reviewed corrections |
| `data/` | Source evidence, fixed-file manifests and experimental releases |
| `tests/` | Regression tests; fixtures are not production seed data |
| `dist/` | Generated files and local build inputs; ignored by Git |

Data-processing entry points and manuscript workflow availability are documented in the [reproducibility map](REPRODUCIBILITY.md). Local research batches retain their original inputs, scripts, results and receipts under `_workspace/outputs/`; they are not included in a public clone.

## Queries and interaction

Each collection uses one directory and a shared genome template. Experimental and GTDB URLs use assembly accessions. GEM URLs use OTU IDs, resolved by generated shards. Never create a new HTML page for a genome.

The UI shows ten rows per page. Experimental results can be filtered locally when a complete response fits in 100 rows. GTDB and GEM use server-side pagination. Search previews request three matches per collection.

See [D1 query costs](D1_METADATA.md), [metadata contracts](GENOME_METADATA.md) and [browser behavior](browser-controls.md).
