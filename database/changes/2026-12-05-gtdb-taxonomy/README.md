# Complete the recovered GTDB classifications

Complete the seven-rank GTDB R207 lineage for the 1,860 assemblies registered
with pending taxonomy during the November recovery. Every accession, including
its assembly version, matches the official R207 bacterial taxonomy table.
Existing CDS annotations, scientific-file revisions and prediction counts are
unchanged. No organism display names are used for identity or changed.

The correction updates `bted_taxonomy_records`, the directory taxonomy fields
and the affected FTS entries. The summary is rebuilt for the completed phylum
coverage. Logical directory `202612050000000000000001` replaces
`a92a88bcb3fb1180f8c6c3f3`, retaining physical storage
`19d287cdc5dab25026d996be`. The new pointer invalidates directory caches without
a Worker deployment; the site's existing generic pages consume the new version.

`apply.sql` checks the former active pointer and pending classification state.
All 1,860 classifications must be verified before the new summary is activated.
It was checked against a local copy for exact lineage agreement, unchanged
62,291 assemblies / 182,507,486 predictions, targeted search and no changes on
replay. This file is a release record, not a future repair command.

Source: `https://data.gtdb.ecogenomic.org/releases/release207/207.0/bac120_taxonomy_r207.tsv.gz`.
Local source evidence, identifier-only verification and official D1 row costs
are in `_workspace/outputs/BTED-GTDB-taxonomy-completion-20261205/`.
Recovery is a reviewed forward correction to the active storage and summary;
the old summary must not be reactivated against changed directory rows.
