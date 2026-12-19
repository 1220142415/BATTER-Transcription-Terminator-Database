-- Current D1 download registry. The view exposes the full internal field order.
CREATE TABLE bted_curated_exports (
  name TEXT PRIMARY KEY,
  payload TEXT NOT NULL CHECK (json_valid(payload))
);

CREATE VIEW bted_curated_datasets AS
SELECT
  json_extract(j.value,'$.pmid') AS pmid,
  json_extract(j.value,'$.doi') AS doi,
  json_extract(j.value,'$.title') AS title,
  json_extract(j.value,'$.authors') AS authors,
  json_extract(j.value,'$.journal') AS journal,
  json_extract(j.value,'$.publication_year') AS publication_year,
  json_extract(j.value,'$.assembly') AS assembly,
  json_extract(j.value,'$.species') AS species,
  json_extract(j.value,'$.assay') AS assay,
  json_extract(j.value,'$.record_count') AS record_count,
  json_extract(j.value,'$.sample_strain') AS sample_strain,
  json_extract(j.value,'$.conditions') AS conditions,
  json_extract(j.value,'$.raw_data_accessions') AS raw_data_accessions,
  json_extract(j.value,'$.NCBI_taxonomy_taxid') AS NCBI_taxonomy_taxid,
  json_extract(j.value,'$.taxonomy') AS taxonomy,
  json_extract(j.value,'$.related_dataset') AS related_dataset
FROM bted_curated_exports e, json_each(e.payload) j
WHERE e.name='experimental-metadata.tsv';
