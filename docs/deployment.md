# Build and deploy

Production is available at [bted.xulab.science](https://bted.xulab.science/), with the existing [Workers origin](https://bted.1052596411.workers.dev/) still active. Run commands from the repository root. The application configuration is `worker/wrangler.jsonc`; generated assets are under `dist/worker-site/`. GitHub CI runs validation. The Pages workflow is an optional manual mirror, not the production deployment.

## Custom domain

The xulab account hosts `bted-domain-proxy`, configured in `worker/wrangler.domain-proxy.jsonc`. It forwards `bted.xulab.science` to the existing Workers origin, preserving paths, queries, methods and binary range responses. HTML/JSON links and redirect headers use the public hostname. The application and `bted-catalog` D1 remain in their original account; account migration is deferred.

For an authorized proxy update, run `node --test tests/test_domain_proxy.mjs`, then `npx wrangler deploy --config worker/wrangler.domain-proxy.jsonc`. This deployment uploads no site assets and binds no database. Verify HTTPS, `/api/health`, `/api/collections`, a runtime browser configuration, redirects and a file range through the custom domain. If domain access fails, the existing Workers origin remains directly usable. Keep the proxy until a separately accepted account migration can take over the hostname.

## Fixed inputs

| Input | Version |
|---|---|
| GTDB shared prediction sets (2026-12-18) | Seven exact accession/version matches use the Experimental BATTER bundles at HF `c3f55fb76528e09abd72799124a88a58b0762f52`. Preserve `gtdb_prediction_sets` in the active summary together with matching directory counts, alias maps and coverage. See [collection scope](COLLECTIONS.md). |
| Experimental withdrawals (2026-12-18) | Exclude PMID 27571753 and 30201986 from D1 registrations and curated exports. Native: 91,450 records, 74,193 unique endpoints and 387,507 predictions. Unified before within-publication deduplication: 91,287 records. Public catalogue: 36 publications, 48 pairs, 90,154 records and 72,187 distinct sites. Keep original archives pinned. |
| Uniform Rend-seq reanalysis and Term-seq exclusions (2026-12-17) | HF `2f09ac21d915711598954d494a9b6abf136f78d5`; 20 files replace PMID 33900014 and 39883015 with 2,793 and 6,619 endpoints using the same Lalanne author-code parameters. PMID 38897989 and 32968018, their projection and unsupported experimental references were withdrawn; historical HF files remain archived. December 17 totals: 93,482 source records / 74,533 unique native endpoints / 387,507 predictions across 32 references. |
| Rend-seq selection (2026-12-15; superseded for PMID 39883015) | HF `756ed8eb94a427b77040970a7dc0506fbcb7dc36`; the December 17 reanalysis supersedes these 10 study-file pins. |
| Phase 1 experimental expansion and uniform BATTER cutoff (2026-12-13) | HF `c3f55fb76528e09abd72799124a88a58b0762f52`; 489 files; 14 publications / 15 native sources / 46,280 endpoints; 2 coordinate projections / 2,997 accepted records; 5 new assemblies; 34 BATTER `FP/kb <= 0.1` prediction bundles totaling 400,681 PASS, with 14 Unknown records isolated; experimental signals deferred |
| Experimental coordinate projections | HF `f9509d7c0ea35d002caa8b8259d6173c9a71b8f4`; 3 projections, 3,429 accepted source records, 44 files; D1 `bted_reference_projections` plus `assets`. Original files remain archived; the public directory lists only unified references |
| Retained experimental files | `data/public/v0.4.0/` at Git commit `8132334474a70cc609261fb0dc05011fbfd9e8ef` |
| Experimental v0.5.0 extension | HF `277f829ad3b408f60925122ff2a498c8a158e7c3`; nine new assemblies and 11 sources; D1 `bted_experimental_v05_*` |
| November 19 Term-seq supplement | HF `ae10751e02a471d4c8573eeb2382e9a77b70393d`: 76 study/reference/annotation files; C05 plain endpoint GFF3 at `023b12319437bf75b80805c7ae71f204e20c2f3e`; resolved C04 endpoints and predictions at `9454f02ba7e472ea8bd0c7715c9b909c2c837728`; bind each file to its registered revision |
| November 20 study metadata correction | Five metadata JSONs and two sample TSVs at `94d12aee16c79bfd519afb9c01a706fb8f214a6c`; original titles/authors and verified sample fields; other scientific bindings unchanged |
| Publication endpoint merges | HF `5f543f8142e575eac7e874f149ff5db0031ed5ad`; two assembly/publication groups, 12 merged data/index/provenance files |
| Primary CDS supplements | HF `37941af604724e60339a2bd115430710f66c2479`; 19 exact-reference NCBI annotation inputs, indexes and provenance; D1 file bindings |
| Experimental stride-1 predictions and SAP1 annotation | HF `1276a8436cebd8e4a646e7d437a04ae6f944e63d`; 29 prediction packages; per-file D1 bindings |
| v0.4 scientific assets | HF `eea5b7225975b224a1c837f60c4fa10497fef022` |
| Earlier references and signals | HF `90651318aedf5a5ca26b8308070927d36fd3d6c9`, bound per file |
| GEM computational references | HF `9f81698a3cee64f4eaf90b90cd36d640f38d9315` |
| Recovered gene annotations | HF `765f663d12e49b06721ca03aecc7d1c64daa78cb` |
| GTDB R207 CDS recovery | Raw CDS `0bb4a018c5c7aa109924bf93247143d9db4d0fbd`; verified GFF3/TBI and provenance `549ec668de5d2a827f4c9569c0d0a16ec9433e5f`; bind annotations independently of reference and prediction revisions |
| GTDB R207 final 1,860 assemblies | Prediction BED/GFF3/TBI and reference pins `925a361e2d23bbcee8d6f5d39ddd878347415780`; 7,136,498 BATTER-supported records including joint RNIE/BATTER calls, excluding RNIE-only. Reference bytes are unchanged; independent CDS annotation pins remain at their registered revisions. Provenance is stored in D1 and local receipts |
| GTDB directory | D1 `202612050000000000000001`, storage `19d287cdc5dab25026d996be`, snapshot metadata HF `897603723ef8b120a546b852dd6c4b3ccccd6914`; scientific files use their registered per-genome revisions; 62,291 assemblies / 182,571,570 predictions, all with recorded phyla after the December 5 taxonomy completion |
| Collection bindings | `data/registry/collections.json` and D1 `bted_collections` |
| JBrowse application | Verified `preview-v0.2.0` release archive, application version 4.3.0 |

Local metadata includes corrections not republished in the frozen HF package. Build scientific-file checksums from the public snapshot above. Current study cards, samples and taxonomy come from D1 at runtime.

For GTDB uploads, keep per-genome validation records locally and in D1 `evidence_json`, rather than adding `verification.json` or per-genome `SHA256SUMS.txt` entries to HF main. Preserve scientific files, indexes, release/experimental checksum lists and existing immutable revisions.

## Build

The Worker reads both experimental TSVs and archive roles from D1 bted_curated_exports (name, payload). Publish the two TSVs as ordered JSON arrays of row objects with string fields in header order, and archive-roles.json as a JSON object. Update all three together, verify bted_curated_datasets and the payloads against the registry, then bump BTED_COLLECTION_REVISION. Staging assets alone does not update live downloads. Keep PMID and assembly pairs unique. Maintain secondary archive roles in site/assets/archive-roles.json and citations in experimental-publications.tsv. Run `python scripts/export_experimental_metadata.py` before staging and compare each unified genome download to its bulk rows after release.

Use Python 3.12+, Node.js 24 and the plugin lockfile. Deployment requires an authorized Cloudflare login. Keep credentials out of source and command logs.

```sh
mkdir -p dist/published-snapshot dist/jbrowse-release
# Skip fetching if this commit is already available locally.
git fetch --depth=1 origin 8132334474a70cc609261fb0dc05011fbfd9e8ef
git archive 8132334474a70cc609261fb0dc05011fbfd9e8ef data/public/v0.4.0 | tar -x -C dist/published-snapshot

gh release download preview-v0.2.0 --repo seu-yolo/BATTER-Transcription-Terminator-Database --pattern 'BTED-v0.2.0-jbrowse-assets.tar.gz*' --dir dist/jbrowse-release
npm ci --prefix jbrowse-plugin
npm --prefix jbrowse-plugin run check
npm --prefix jbrowse-plugin run build

python scripts/stage_site.py --mode worker \
  --release-root dist/published-snapshot/data/public/v0.4.0 \
  --release-archive dist/jbrowse-release/BTED-v0.2.0-jbrowse-assets.tar.gz \
  --release-sha256-file dist/jbrowse-release/BTED-v0.2.0-jbrowse-assets.tar.gz.sha256 \
  --hf-data-base-url https://huggingface.co/datasets/liurulong/terminator/resolve/eea5b7225975b224a1c837f60c4fa10497fef022/v0.4.0 \
  --output-dir dist/worker-site
# Export the same snapshot embedded in the homepage for JSON-only acceptance.
cp data/registry/home_statistics.json dist/worker-site/assets/home_statistics.json
```

These examples use Bash; in PowerShell, place multiline arguments on one line. `--jbrowse-dir <package>` can replace the archive arguments for an already verified, unpacked original application package. Use the original package, not a previously patched site output.

## Test and preview

```sh
python scripts/validate_experimental_release.py
python scripts/validate_repo_layout.py
python scripts/check_markdown_links.py
python -m unittest discover -s tests -p 'test*.py' -q
node --test tests/*.mjs
python scripts/validate-site.py dist/worker-site
npx wrangler deploy --dry-run --config worker/wrangler.jsonc --outdir dist/worker-dry-run
```

Use `npx wrangler dev --config worker/wrangler.jsonc` for a Worker preview with a reviewed local D1 import. `serve_preview.py` checks static assets and layout; it does not substitute for D1 API acceptance.

Data notes examples remain in the source and local editorial preview. Release staging omits the Examples section and navigation link, then renumbers Downloads and Citation as sections 5 and 6 until the examples are ready for publication.

## Apply data changes and deploy

Code-only changes do not require a D1 import. For data changes, follow the [database guide](../database/README.md) and execute only the reviewed operation. Never replay all migrations as a deployment step.

GTDB and GEM each use their existing generic detail shell; all three collection
directories obtain the active version from D1. Production experimental detail
URLs (`/experimental/<accession>`) resolve internally to one data-free
`experimental/genome.html` shell, while `/gem/<OTU-ID>` resolves OTU IDs through
static sharded maps (`assets/gem-otus/0..31.json`). Legacy `.html` page routes
(outside `/jbrowse/`) and `/genomes*` / `/methodology*` routes return 404. The existing study cards, download package,
reference summary and browser controls query the standard D1 APIs using the URL's
assembly accession. Do not add per-assembly HTML, a code allowlist, independent
styles or hardcoded HF commits when registering an experimental assembly.
The directory reads the active version from `/api/collections`; registration,
summary updates and collection activation in D1 do not require a site rebuild.

Production experimental browser configurations, including legacy `.config.json` URLs and combined views, are generated from D1 at request time. With `BTED_D1_ONLY=on`, D1 asset registrations also provide the scientific-file allowlist. Updating consistent metadata or pinned-file registrations does not require rebuilding or redeploying the site. Standalone Pages builds retain generated configurations and a fixed manifest.

Staging also generates `assets/experimental-endpoint-counts.json` while splitting
the pinned experimental GFF3 inputs. It stores source/contig counts and evidence classes, not endpoint
coordinates. The Worker uses a count only when the registered assembly, source
path, file checksum/size and source record total match that input. Newly
registered or replaced inputs remain usable without rebuilding: they use an
assembly-indexed aggregation shared for 60 seconds. Publication merges and
coordinate projections retain their own registered counts. Refresh the snapshot
through the normal pinned-input build; do not substitute a historical D1 export.

`BTED_API_BROWSER_GUARD=off` temporarily allows public API reads without browser headers. Restore `on` and the restricted robots policy together when the open-access window ends. Use `/api/health` for automated health checks.
Verify `/api/collections` from a same-origin browser and test direct file downloads
without a referrer through the custom domain. The legacy stats, catalogue, sources,
assemblies and endpoints routes return `410` for allowed browser requests. Nested
assembly routes for page metadata and TSV downloads remain active.

Remote directory searches run on submission. Experimental searches apply the
existing substring predicates within their small active version. GTDB/GEM
searches start with version-scoped directory rows before probing FTS by row ID;
phylum filters use the existing taxonomy-prefix index. Cached page boundaries support keyset reads for adjacent
GTDB/GEM pages; cold page-number links start from the nearer end of the ordering.
Page numbers, linked filters, null-size placement and original-study grouping
remain supported. GEM uses Genome ID to break equal natural-sort keys.

The GEM directory UI defaults to annotated genomes first, with Genome ID ascending
inside each annotation group. Unspecified API sorting remains accession order.
Collection pages wait for the active version and reuse matching summary/result
pages in session storage for 60 seconds without extending expiry on reads.

Usage reports aggregate Taiwan (`TW`) visits under China (`CN`) before ranking
countries and cities. The map combines the same regions into one reporting shape.
Raw location records are retained; no analytics migration is needed.

Response cache keys keep effective filter/version parameters and discard
unrelated parameters. Direct v0.5 metadata/config routes share the 60-second
response cache. Source/file registrations share 60-second query reads, including
Range requests; a registration change becomes visible after that read cache
expires. JSON response caching does not include file ranges. File proxies validate
the requested registration rather than rebuilding the entire asset allowlist.
Usage page-view writes and their existing counting scope are unchanged.

Reference projections use migration 0016 and `BTED_REFERENCE_PROJECTIONS=on`. Register the pinned files in `assets` and activate the reviewed source/target descriptors before enabling the Worker reader. The directory reads reference-view labels from these descriptors; source accessions remain available as original references. Projected tracks use the target sequence and CDS inputs for Primary classification. Keep original source counts unchanged, and preserve publication-level source-record mappings when deduplicating projected coordinates.

Projected study cards obtain bibliography and shared source context from the original D1 source/publication rows. `sources`, `record_count` and `study_count` retain their native-reference meaning; `projected_studies` and `study_view` describe the displayed publication cards. Include projected files and processing/original-reference fields in the page's study package and metadata TSV. Do not attach original-reference signal tracks to target-reference cards.

```sh
# Only for an approved data change:
npx wrangler d1 execute bted-catalog --remote --config worker/wrangler.jsonc --file database/changes/<operation>/apply.sql --yes
# Only when Worker code or static assets changed:
npx wrangler deploy --config worker/wrangler.jsonc
```

Record the previous Worker version and active D1 collection pointers first.
Production retains only online releases and real online dependencies, not backup
or rollback directory copies. Accept a replacement before switching, then delete
its superseded registrations within budget. D1 collection pointers and summaries
are authoritative; `collections.json` provides build defaults, not a runtime
assembly list. Refresh local registry documentation after a release. Bump
`BTED_COLLECTION_REVISION` for code/cache changes, not for every data registration.
Keep `BTED_D1_ONLY=on`
and `BTED_RUNTIME_FIELDS=on` in production. Scientific-file updates require a
separately verified HF commit, not a moving `main` URL.

After deployment, check `/api/health`, `/api/collections`, affected directories and configurations. Exercise filtering, header sorting, downloads, and rendered tracks or sequence controls affected by the change.

### Keep maintenance within the Free row allowance

D1 Free allows 5,000,000 rows read and 100,000 rows written per UTC day, not that
many queries. Reuse valid saved full-validation evidence and check changed rows
with indexed predicates. Record official `meta.rows_read/rows_written` for remote
maintenance. Do not repeat global foreign-key, integrity or FTS checks after an
unchanged or rejected operation. Stop on a quota error without more readback.

The November 9 GTDB delta and November 19 completion receipts are recorded in `_workspace/outputs/BTED-GTDB-update-2026-11-09/` and `_workspace/outputs/BTED-GTDB-prediction-recovery-2026-11-18/`. The current logical version `202612050000000000000001` serves all 62,291 genomes and 182,571,570 predictions after the December 5 taxonomy completion. Its `storage_version` is `19d287cdc5dab25026d996be`, shared by the directory, taxonomy and per-genome asset lookup. Preserve that physical storage and its header as live dependencies. Historical importers must not be replayed.

The experimental logical directory remains `202610310000000000000005`, with storage `202610220000000000000006` and its reference registry; GEM remains on its accepted CDS-recovery version. The November 9 and November 19 updates change neither collection.

Maintenance normally shares a 500,000-read / 50,000-write UTC-day ceiling and reserves at least 1,000,000 reads / 30,000 writes for the website. For the November 9 GTDB delta only, the user authorized a 100,000-write maintenance ceiling; account-wide admission reduced the effective ceiling to 69,893 to retain the website reserve. Official operation receipts total 308,777 reads / 50,564 writes. This exception does not grant future runs another same-day budget. Recheck account activity and live dependencies before any separately authorized old-version cleanup; do not use historical loading positions or the old daily importer. Rolling usage may lag receipts.

The November 19 completion used the normal maintenance ceiling and one SQL-file import, as requested by the user: 201 SQL statements, 95,778 official rows read and 31,622 rows written. The full admission/import/readback ledger records 303,710 reads. A single submission still accounts for row and index writes; retain official receipts, reconcile a pending submission before any further action, and never use bulk import to bypass quota rejection. The old per-15-assembly command-line writer is disabled for this batch.

Current collections and experimental `reference_registry_version` dependencies
remain protected. The old aggregate alias and API are retired, so its former
storage is no longer protected and is queued for deletion. Do not use an import
or another endpoint to circumvent quota denial. Partial progress is not completion.

## Recovery

For a data correction, historical `rollback.sql` requires every referenced row
and version to remain available. Live-only cleanup deliberately removes those
copies. Fix forward with current collection/cache bindings; do not restore a
Worker serving purged directories or retired sorts. Preserve online scientific
registrations and usage counts.

Keep schema, ordered migrations and small reviewed corrections in Git. Store run
receipts and source evidence in the Git-ignored `_workspace/` directory; do not create production
backup exports. The [current deployment record](releases/current.md) identifies
the active version and applicable recovery conditions.

Experimental prediction refreshes use the per-assembly prediction bindings and registered BED/GFF3/TBI revisions in D1. The generic extension reader includes this capability after migration 0014. Ordinary file/version and count updates do not require rebuilding the site or redeploying the Worker.

Primary endpoint classification uses the registered `annotations/primary-cds.gff3.gz` and `.tbi` when present, otherwise the matching visible reference annotation. Supplements belong to the existing genome-first experimental layout and are registered in `assets` for legacy references or `bted_experimental_v05_files` for extension references. Keep the visible annotation track unchanged when replacing classification inputs. Future registered-file updates do not require assembly-specific code.

Publication-level endpoint merges use files under `genomes/experimental-only/<accession>/studies/<paper-key>/merged/`, registered in the existing asset tables. Each participating source receives the same `metadata_json.publication_endpoints` declaration with the publication identity, complete source ID list, unique count, raw count, contig counts and logical download paths. The generic reader merges only when all declared sources are present; legacy source-filtered requests retain the original source track. Publish and register the GFF3, compressed GFF3/TBI, BED and record mapping before enabling the declaration. Keep original source files and counts available.

The experimental homepage, directory and TSV use the same unified references. The D1 release summary keeps its native inventory for the scientific archive. Its `browse` object supplies the public totals, coverage and phylum counts to `/api/collections`. Rebuild the snapshot with the unified directory rows and verify the totals against the staged TSV before release. Exclude superseded original assemblies from public pages, not from the archive.

For each publication and unified assembly, count distinct contig, position and strand combinations. The sum of the 48 published counts is `feature_totals.endpoints` (90,154). For `feature_totals.unique_endpoints` (72,187), take the union across publications separately on each assembly. Recompute the union from the published tracks whenever membership or coordinates change. Use the same 29 assemblies for prediction totals (358,972).

The experimental directory also reads `coverage.publication_count` and `coverage.species_count` from the active D1 summary through `/api/collections`. Recompute these with membership changes: distinct PMIDs among published nonzero native sources, checked against DOI identities, and distinct NCBI species-rank TaxIDs across active references. Deduplicate identical retained/extension source registrations and do not count coordinate projections as new evidence. Preserve identifier-only coverage evidence locally. The December 13 Phase 1 inventory covers 40 publications, 29 species and 55 native sources across 35 references; projected views do not add native sources. The [December 3 reviewed summary update](../database/changes/2026-12-03-experimental-coverage/README.md) records the earlier coverage method. Phase 1B experimental signal tracks remain deferred to the next batch.

Track-header UI initialization must run only against a real browser document (`document.defaultView === window`). JBrowse rendering workers supply a DOM polyfill with `window` and `document`, but no `window.setInterval`. Acceptance must inspect display/block error state and rendered sequence, annotation, endpoint and prediction output with real Web Worker RPC; successful header labels and an empty `pageerror` list alone do not establish rendering health.

Legacy experimental endpoint tracks use `Gff3Adapter` and must bind a published plain `.gff3` asset. Keep the compressed GFF3/TBI available for downloads and indexed readers, but do not bind it to this plain-text adapter. Extension endpoint tracks retain their existing indexed adapter.

Prediction download anchors must use `referrerpolicy="no-referrer"` (or the DOM `referrerPolicy` property) and `rel="noreferrer"`. Hugging Face returns 404 for these pinned files when a BTED Referer is sent; the same files succeed without it. Keep the immutable URLs and original file types.
