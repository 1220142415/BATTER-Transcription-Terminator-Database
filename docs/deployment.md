# Build and deploy BTED

GitHub Actions runs the [validation workflow](../.github/workflows/ci.yml). Publishing the Cloudflare Worker is a separate, authorized operation. Start at the repository root.

## Build the Worker site

Use Python 3.12+, Node.js 24, Git and an authenticated GitHub CLI (`gh`) with read access to the application release. Complete the [local checks](../README.md#local-checks) to install dependencies and build the plugin, then run:

```sh
python scripts/stage_site.py --published
npx wrangler deploy --dry-run --config worker/wrangler.jsonc --outdir dist/worker-dry-run
```

The first command restores the published Git snapshot in a temporary directory, downloads the original JBrowse bundle and checksum if missing, verifies the asset registry and stages `dist/worker-site/`. It also stages the homepage statistics and validates the resulting site. Edit source files, not `dist/`. Rebuild the plugin after editing `jbrowse-plugin/src/`.

For local API testing, use `npx wrangler dev --config worker/wrangler.jsonc` with a reviewed, populated local D1 fixture. An [empty schema](../database/README.md) tests table contracts only. Check the affected filters, downloads and rendered tracks; a successful HTML response alone cannot verify the browser.

## Release and recovery

Check the target account, last compatible Worker version and recovery path. Preserve active storage, reference and file bindings.

**D1 changes only.** Prepare a [reviewed delta](../database/README.md#update-a-study-or-collection) and obtain approval. Replace the path below with that file. Verify affected keys and counts before publishing dependent code. Never run the local bootstrap or the full migration directory against production.

```sh
npx wrangler d1 execute bted-catalog --remote --config worker/wrangler.jsonc --file path/to/reviewed.sql
```

**Worker changes only.** Deploy after the build and dry run if code, bindings, cache revision or staged assets changed. Keep `BTED_D1_ONLY` and `BTED_RUNTIME_FIELDS` on. Refresh `BTED_COLLECTION_REVISION` for changed release bindings or curated downloads.

```sh
npx wrangler deploy --config worker/wrangler.jsonc
```

Check `/api/health`, `/api/collections`, the affected catalogue, a detail page, TSV totals and a file range on the [origin](https://bted.1052596411.workers.dev/) and [public site](https://bted.xulab.science/). Record the accepted Worker ID and scope in the [release note](releases/current.md).

If a code release fails, restore the last Worker compatible with current D1 and assets. A Worker rollback does not undo D1 changes. Use reviewed recovery SQL only while all required rows and file versions exist; otherwise correct the current registrations.

The public hostname uses a separate forwarding Worker. Only for an authorized proxy change, run `node --test tests/test_domain_proxy.mjs` and deploy with `npx wrangler deploy --config worker/wrangler.domain-proxy.jsonc` in the domain account. This does not publish the application.

## Fixed inputs

The [staging script](../scripts/stage_site.py) pins these build inputs for both CI and maintainers:

| Input | Pin |
|---|---|
| Published experimental files | `data/public/v0.4.0` at Git commit `8132334474a70cc609261fb0dc05011fbfd9e8ef` |
| Scientific file allowlist | [Registry](../data/registry/browser_assets.v0.4.0.tsv), HF `eea5b7225975b224a1c837f60c4fa10497fef022` plus shared files at `90651318aedf5a5ca26b8308070927d36fd3d6c9` |
| JBrowse 4.3.0 | [Original release](https://github.com/seu-yolo/BATTER-Transcription-Terminator-Database/releases/tag/preview-v0.2.0), `BTED-v0.2.0-jbrowse-assets.tar.gz` and its `.sha256` sidecar under `dist/jbrowse-release/` |

The working tree contains metadata corrections that differ from the immutable package. Keep the Git snapshot and HF revision paired. Later studies, projections and predictions use [independent file pins](releases/current.md#registered-files) in D1. Do not replace them with a moving branch or one global revision.
