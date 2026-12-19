# D1 queries and usage

D1 stores studies, samples, taxonomy, directories, counts and scientific-file registrations. Production uses `BTED_D1_ONLY=on` and `BTED_RUNTIME_FIELDS=on`. A failed D1 request shows an error rather than restoring older TSV or HF metadata. See the [database guide](../database/README.md).

## Query and cache behavior

- Read the active version from `/api/collections`, then request `/api/collections/<collection>/directory?v=<version>`. Refresh the version on HTTP 409. The public UI requests 10 rows per page; the API default is 25.
- The experimental UI can reuse a complete response of up to 100 unified references for 60 seconds. GTDB and GEM use indexed pagination, version-scoped search and cached page boundaries. Reuse menu results only within the same filter scope.
- Homepage statistics come from the [release snapshot](COLLECTIONS.md#homepage-statistics-snapshot). Search previews request `page_size=3&facets=0`. Version, filters, page size and facet mode distinguish cached responses.
- D1 registrations drive browser configurations and file lookups. Check changed responses after cache expiry or a reviewed revision change. File ranges are separate from JSON caching.
- Search and sorting do not write to D1. [Usage counting](USAGE_ANALYTICS.md) writes separately. On a D1 quota error, stop maintenance; do not retry via another endpoint.

## Maintenance budget

Check account-wide usage and [current D1 limits](https://developers.cloudflare.com/d1/platform/limits/) before remote work. Count rows, including indexes and verification, rather than SQL statements. The normal project ceiling per UTC day is 500,000 maintenance reads and 50,000 writes, leaving at least 1,000,000 reads and 30,000 writes for the site. Reduce the budget when other activity requires it.

Use indexed keys for corrections. Retain official `meta.rows_read` and `meta.rows_written` receipts, and reconcile pending submissions before retrying. Prefer a targeted readback over a full scan. Never delete storage or reference versions solely because they differ from an active logical version.
