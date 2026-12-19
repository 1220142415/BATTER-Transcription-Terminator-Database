-- Execute as one atomic batch after checking current dependencies and quotas.
CREATE TABLE bted_withdraw_guard_1218 (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO bted_withdraw_guard_1218 SELECT
 (SELECT count(*) FROM sources WHERE release_version='v0.4.0' AND source_id='BTED_P1_27571753' AND publication_pmid='27571753' AND record_count=1473 AND assembly_accession='GCF_000009045.1')=1
 AND (SELECT count(*) FROM bted_experimental_v05_sources WHERE source_id='BTED_P1_30201986' AND pmid='30201986' AND record_count=559 AND assembly_accession='GCF_000005845.2')=1
 AND (SELECT count(*) FROM hf_directory_genomes WHERE version='202610220000000000000006' AND ((genome_id='GCF_000009045.1' AND endpoints=35280) OR (genome_id='GCF_000005845.2' AND endpoints=12370)))=2
 AND NOT EXISTS (SELECT 1 FROM bted_reference_projections WHERE active=1 AND (instr(descriptor_json,'27571753') OR instr(descriptor_json,'30201986')))
 AND EXISTS (SELECT 1 FROM bted_collections WHERE collection='experimental' AND version='202610310000000000000005')
 AND EXISTS (SELECT 1 FROM hf_directory_releases WHERE version='202610310000000000000005' AND status='ready'
 AND json_extract(summary_json,'$.storage_version')='202610220000000000000006'
 AND json_extract(summary_json,'$.coverage.publication_count')=38
 AND json_extract(summary_json,'$.coverage.source_count')=53
 AND json_extract(summary_json,'$.phase1.endpoint_records')=43645 AND json_extract(summary_json,'$.feature_totals.endpoints')=93482 AND json_extract(summary_json,'$.feature_totals.unique_endpoints')=74533);
DELETE FROM tracks WHERE release_version='v0.4.0' AND source_id='BTED_P1_27571753';
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=1);
DELETE FROM source_accessions WHERE release_version='v0.4.0' AND source_id='BTED_P1_27571753';
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=13);
DELETE FROM assets WHERE release_version='v0.4.0' AND source_id='BTED_P1_27571753';
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=10);
DELETE FROM sources WHERE release_version='v0.4.0' AND source_id='BTED_P1_27571753';
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=1);
DELETE FROM bted_experimental_v05_files WHERE source_id='BTED_P1_30201986';
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=10);
DELETE FROM bted_experimental_v05_sources WHERE source_id='BTED_P1_30201986';
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=1);
DELETE FROM publications WHERE pmid IN ('27571753','30201986')
 AND NOT EXISTS (SELECT 1 FROM sources WHERE publication_pmid=publications.pmid)
 AND NOT EXISTS (SELECT 1 FROM bted_experimental_v05_sources WHERE pmid=publications.pmid);
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=2);
UPDATE bted_experimental_v05_assemblies SET endpoint_count=11811,source_count=5 WHERE accession='GCF_000005845.2' AND endpoint_count=12370 AND source_count=6;
INSERT INTO bted_withdraw_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET endpoints=CASE genome_id WHEN 'GCF_000009045.1' THEN 33807 ELSE 11811 END
 WHERE version='202610220000000000000006' AND genome_id IN ('GCF_000009045.1','GCF_000005845.2');
UPDATE hf_directory_releases SET summary_json=json_set(summary_json,'$.feature_totals.endpoints',91450,'$.feature_totals.unique_endpoints',74193,
 '$.coverage.publication_count',36,'$.coverage.source_count',51,'$.coverage.verified_at','2026-12-18','$.phase1.endpoint_records',41613)
 WHERE version='202610310000000000000005';
UPDATE bted_curated_exports SET payload=(SELECT json_group_array(json(value)) FROM json_each(payload) WHERE CAST(json_extract(value,'$.pmid') AS TEXT) NOT IN ('27571753','30201986'))
 WHERE name IN ('experimental-metadata.tsv','experimental-publications.tsv');
INSERT INTO bted_withdraw_guard_1218 SELECT (SELECT json_array_length(payload) FROM bted_curated_exports WHERE name='experimental-metadata.tsv')=48
 AND (SELECT json_array_length(payload) FROM bted_curated_exports WHERE name='experimental-publications.tsv')=36
 AND (SELECT sum(json_extract(value,'$.record_count')) FROM bted_curated_exports,json_each(payload) WHERE name='experimental-metadata.tsv')=91287;
DROP TABLE bted_withdraw_guard_1218;
