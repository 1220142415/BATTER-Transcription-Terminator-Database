# Script entry points

Run commands from the repository root. Start with the output you need below.
The [reproducibility map](../docs/REPRODUCIBILITY.md) also identifies scientific
workflows that still live in local batches and are absent from a public clone.

## Website and browser

| Purpose | Code |
|---|---|
| Stage and validate the Worker site (`--published`) | [stage_site.py](stage_site.py) |
| Prepare browser tracks and shared page templates | [build_site.py](build_site.py) |
| Generate browser registries and collection pages | [build_batter_browser.py](build_batter_browser.py), [build_collections.py](build_collections.py) |
| Refresh static homepage counts and density histograms | [build_home_statistics.py](build_home_statistics.py) |
| Prepare browser inputs and JBrowse package | [prepare_batter_browser.py](prepare_batter_browser.py), [build_jbrowse_release.py](build_jbrowse_release.py) |
| Prepare reference files and asset allowlist | [prepare_reference.py](prepare_reference.py), [build_reference_contig_registry.py](build_reference_contig_registry.py), [build_asset_manifest.py](build_asset_manifest.py) |
| Refresh the packaged file inventory | [refresh_jbrowse_checksums.py](refresh_jbrowse_checksums.py) |
| Preview static assets | [serve_preview.py](serve_preview.py) |

Use the pinned inputs in the [deployment guide](../docs/deployment.md). Generated
assets belong in `dist/`; edit these generators and the source assets rather
than generated HTML.

`build_site.py` also writes `endpoint-counts.json` alongside the filtered browser
tracks. `stage_site.py` packages it as `assets/experimental-endpoint-counts.json`;
matching registered inputs can then build track counts without scanning D1
endpoint records. See the deployment guide for input matching and updates.

## Experimental data and metadata

| Purpose | Code |
|---|---|
| Initialize the empty local schema | [init_database.py](init_database.py) |
| Validate publication, assembly and homepage counts | [export_experimental_metadata.py](export_experimental_metadata.py) |
| Build the frozen v0.4.0 experimental release | [build_experimental_release.py](build_experimental_release.py) |
| Shared release parsing and file definitions | [release_tables.py](release_tables.py), [experimental_release_common.py](experimental_release_common.py), [bted_pipeline](../bted_pipeline/__init__.py) |
| Prepare an experimental bundle and D1 catalogue | [prepare_experimental_bundle.py](prepare_experimental_bundle.py), [experimental_d1.py](experimental_d1.py), [generate_bted_d1.py](generate_bted_d1.py) |
| Prepare scalar metadata and genome directory | [build_runtime_metadata.py](build_runtime_metadata.py), [build_genome_directory.py](build_genome_directory.py) |
| Prepare initial collection/taxonomy migrations | [prepare_collections_d1.py](prepare_collections_d1.py), [prepare_taxonomy_d1.py](prepare_taxonomy_d1.py) |
| Prepare experimental membership and reviewed metadata | [prepare_experimental_membership.py](prepare_experimental_membership.py), [prepare_live_metadata_d1.py](prepare_live_metadata_d1.py) |
| Register signal and prediction metadata | [experimental_signals.py](experimental_signals.py), [experimental_predictions.py](experimental_predictions.py) |
| Align collection classification metadata | [align_experimental_gem_taxonomy.py](align_experimental_gem_taxonomy.py), [cleanup_gem_metadata.py](cleanup_gem_metadata.py) |

The v0.4.0 builder has a frozen scope. Recent source curation, publication merges,
coordinate projection and model inference are distinct workflows documented in
the reproducibility map. Registration code consumes their outputs.

## Coordinate projection and selected manuscript figures

| Output | Code and explicit inputs |
|---|---|
| Conservative endpoint projection | [project_endpoints.py](project_endpoints.py): `--input-root`, `--output-dir`, `--tools-dir` |
| GC versus prediction-record density | [plot_gc_density.py](plot_gc_density.py): `--data`, `--out-dir` |
| Fixed-cohort annotated phylogeny | [plot_phylogeny.py](plot_phylogeny.py): `--tree`, `--annotations`, `--out-dir` |

See [commands and input contracts](../docs/REPRODUCIBILITY.md#run-the-selected-scientific-workflows).
The [figure dependency versions](requirements-figures.txt) come from the accepted
analysis environment. Existing local batch entry points delegate to these scripts;
the scientific implementation is maintained here once.

## Gene annotation recovery

| Purpose | Code |
|---|---|
| Inspect sources and exact reference correspondence | [audit_annotation_recovery.py](audit_annotation_recovery.py), [audit_gem_annotation_inventory.py](audit_gem_annotation_inventory.py), [audit_legacy_cds_bases.py](audit_legacy_cds_bases.py), [verify_annotation_correspondence.py](verify_annotation_correspondence.py) |
| Prepare manifests and index original CDS archives | [prepare_annotation_recovery.py](prepare_annotation_recovery.py), [index_gem_ffn.py](index_gem_ffn.py) |
| Recover existing annotations | [recover_gem_cds.py](recover_gem_cds.py), [recover_legacy_sources.py](recover_legacy_sources.py) |
| Merge accepted results | [merge_annotation_recovery.py](merge_annotation_recovery.py) |
| Prepare database registration | [prepare_gem_recovery_registration.py](prepare_gem_recovery_registration.py), [prepare_legacy_cds_registration.py](prepare_legacy_cds_registration.py) |
| Publish accepted files | [upload_gem_cds.py](upload_gem_cds.py), [upload_legacy_cds.py](upload_legacy_cds.py) |
| Account for transfer limits | [annotation_transfer_budget.py](annotation_transfer_budget.py) |

Recovery uses published annotations and verified sequence correspondence; it is
not a new gene-prediction run. See [annotation recovery](../docs/ANNOTATION_RECOVERY.md)
for accepted source roles. Uploading and activating results are separate actions.

## Validation and submission inventory

| Purpose | Code |
|---|---|
| Validate source schemas and frozen release | [validate_bted_templates.py](validate_bted_templates.py), [validate_experimental_release.py](validate_experimental_release.py) |
| Validate JBrowse and staged site | [validate_jbrowse_release.py](validate_jbrowse_release.py), [validate-site.py](validate-site.py) |
| Check source layout and repository documentation | [validate_repo_layout.py](validate_repo_layout.py), [check_markdown_links.py](check_markdown_links.py) |
| Locate public and local batch code | [inventory_submission_code.py](inventory_submission_code.py) |
| Audit registered remote scientific assets | [audit_remote_assets.py](audit_remote_assets.py) |
| Inspect database storage dependencies | [audit_d1_storage.py](audit_d1_storage.py) |

Remote audits can consume network or database resources; choose the bounded
operation documented by its task. Repository layout/link checks and the code
inventory are local checks.

Use the [database guide](../database/README.md) for current changes. Initial importers and recovery tools require their original inputs; they are not part of the website build.
