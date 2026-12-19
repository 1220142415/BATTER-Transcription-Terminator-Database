# Experimental coverage counts

Add `coverage` to the active experimental directory summary: **26 publications** and **27 species**, covering the existing 30 reference assemblies and 49,837 source records.

Publications are distinct PMIDs across active references' published, nonzero native sources. All 26 PMIDs have a corresponding distinct DOI after case normalization. The retained and extension source registrations share one identical source; deduplicating by assembly accession and source ID gives 40 sources whose record counts sum to 49,837. Coordinate projections do not add publications or sources.

Species are distinct NCBI **species-rank TaxIDs**, obtained from the retained NCBI taxonomy reports and current classification evidence for all 30 active references. Assembly TaxIDs can identify strains and are not used directly as species counts. No organism display names are used for identity or deduplication.

`apply.sql` is guarded by the active logical/physical versions, existing totals and absence of coverage metadata. It merges one JSON field into one existing row. Repeating it does not replace the counts. Recompute coverage when source membership or classification changes; do not replay this historical operation. Correct future count errors by updating the current summary after checking the source evidence.

Identifier-only audit, per-reference species IDs and official D1 receipts remain in the local `_workspace/outputs/BTED-experimental-coverage-20261203/` batch. The Worker exposes the stored `coverage` in `/api/collections`; the experimental directory reads those fields without hardcoded frontend totals.
