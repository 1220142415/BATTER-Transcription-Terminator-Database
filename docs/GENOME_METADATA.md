# Genome detail metadata

Genome pages show the registered reference, six taxonomic ranks (phylum through species), available data, browser, studies and downloads. The page title retains the organism name from the study metadata. The taxonomy block uses the name in the named classification source, which can differ from the study name.

## Production metadata comes from D1

The Cloudflare Worker uses D1 for live descriptions. Experimental HTML contains loading containers, not a copy of the release TSV. D1 failure shows an unavailable state with retry; it never restores older card values.

| Display or download | D1-backed entry point |
| --- | --- |
| Experimental title, reference identity, taxonomy, paper, assay, samples, conditions and counts | `/api/assemblies/<accession>/page-metadata` |
| Study ZIP file list | `downloads` in the same response, using registered asset keys |
| Metadata inside the ZIP; existing metadata asset-key requests | `/api/assemblies/<accession>/metadata.tsv`; metadata requests under `/api/assets/<key>` also generate current D1 values |
| Experimental and signal track descriptions | D1-backed `/api/assemblies/<accession>/jbrowse-config`; the legacy `/jbrowse/assemblies/<accession>.config.json` URL uses the same builder when the production D1 revision is configured |
| Public scientific-file registry used by the browser's registered fallback requests | `/assets/data-release.json`, generated from active public D1 asset registrations in production |
| Collection cards and summaries | `/api/collections` |
| Collection directories and metadata | `/api/collections/<collection>/directory`, `/api/collections/<collection>/<genome>` |
| Computational metadata and shared detail links | `/api/batter-catalogue`, `/api/batter/<genome>` |

## Experimental references

Use the exact assembly version and registered contigs. Unified references are the public browsing scope. Retain original coordinate files and mappings for provenance; do not add a separate public page or transfer original-reference signals to a different assembly. Classification of projected endpoints uses the target reference.

Display only the NCBI classification. Preserve supplementary records for provenance. Never fill missing ranks from a different version. See [classification keys](COLLECTIONS.md#classification-records-and-defaults).

## Computational references

GEM links use OTU IDs. The original catalogue stores genome provenance separately from collection membership. Its [taxonomy table](https://portal.nersc.gov/GEM/otus/otu_taxonomy.tsv) matches the R89 framework: all 45,599 OTU paths occurred in the corresponding release tables. This is an inference from table comparison, not a version stated by the paper. GTDB has independent classification and reference registrations.

For shared prediction sets preserve `gtdb_prediction_sets`, contig aliases and coverage. An accession alone does not prove sequence identity. Bind `prediction_reference_sha256` to the actual FASTA asset: BGZF for extension assemblies and plain FASTA for retained references. Update the run, revision, contig counts and BED/GFF3/TBI registrations together.

## Study context

One publication on one unified assembly is one dataset. Study cards, endpoint track details and public TSVs use the [curated conditions](../database/README.md#refresh-experimental-downloads) for that PMID and assembly. List the reported growth phases, media, treatments or experimental groups, separated by semicolons. These conditions describe the dataset, not individual endpoints. Keep sample preparation and data processing in the source documentation. Signal conditions describe only the sample or group represented by the displayed BigWig.

Use current D1 source and publication metadata for study cards. Omit sample strain from study cards and public TSVs. Keep the reference strain in the assembly overview. Report the endpoint assay, not every assay used in the paper.

When merging multiple sources, register the GFF3, compressed GFF3/TBI, BED and source-record mapping under `genomes/experimental-only/<accession>/studies/<paper-key>/merged/`. Set the same `metadata_json.publication_endpoints` on every participating source, including all source IDs, publication identity, raw and unique counts, contig counts and paths. Preserve original files.

- Retained `Gff3Adapter` endpoint tracks need a plain GFF3. Extension tracks use the indexed files.
- For primary classification, use registered `annotations/primary-cds.gff3.gz` and its index if present, otherwise the visible annotation. A classification supplement must not replace that visible track.
- Keep prediction links pinned and send no referrer. Check track rendering and a range request after a file change.
