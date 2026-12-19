# Inputs for the selected manuscript figures

These three files reproduce the current GC-density and annotated-tree figures
with the scripts and [recorded dependencies](../../scripts/requirements-figures.txt)
in this repository:

```sh
python scripts/plot_gc_density.py --data data/analysis/gc_density.tsv --out-dir _workspace/outputs/manuscript/gc
python scripts/plot_phylogeny.py --tree data/analysis/tree.nwk --annotations data/analysis/tree_annotations.tsv --out-dir _workspace/outputs/manuscript/tree
```

| File | Contents |
|---|---|
| `gc_density.tsv` | 1,000 assembly accessions, phyla, whole-genome GC percentages, assembly lengths, TPE-supported record counts and records/Mb |
| `tree_annotations.tsv` | The same 1,000 accessions; tree order, saved depths and angles, colors, experimental-reference coverage and prediction counts/density |
| `tree.nwk` | The GTDB R207 bac120 tree pruned to this cohort, retaining the root and branch-length distances; tips use assembly identifiers |

The cohort was sampled by phylum from assemblies with the required exact-version
NCBI annotations and files. It is separate from the earlier 2,000-genome input
collection. The 1,000 assemblies contain 3,075,943 TPE-supported prediction
records, including `RNIE,batter`; RNIE-only records are excluded. These are
prediction records, not experimentally validated or coordinate-deduplicated ends.

The GC plot uses whole-assembly GC and prediction records per megabase. Its
Spearman correlation is 0.7434557994557994; the ordinary P value has no
phylogenetic correction. The tree's BATTER and BTED rings show phylum-level
coverage of 20 and 30 literature experimental references respectively; they do
not encode model-training membership.

These are the accepted local figure inputs, selected without changing field
values from `BTED-GTDB-gene-context-1000/analysis/genome-gc-effect-20261124/figure-ready/plot_density_data.tsv`
and `BTED-GTDB-terminator-AD-2026-11-23/tables/tree_tip_annotations.tsv` under
the maintainer's `_workspace/outputs/`. The Newick is the latter batch's
`tree/fixed_1000_r207.nwk`. Only fields consumed by the drawing scripts are
included. Cohort, pruning and source-file provenance remain with those accepted
batches; the [workflow map](../../docs/REPRODUCIBILITY.md) identifies the remaining
upstream analysis dependencies.
