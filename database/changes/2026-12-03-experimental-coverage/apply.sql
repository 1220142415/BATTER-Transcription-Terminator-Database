-- Add verified coverage to the active experimental summary only.
-- The scientific records, collection pointers and existing summary fields stay intact.
UPDATE hf_directory_releases
SET summary_json=json_set(summary_json,'$.coverage',json('{"publication_count":26,"species_count":27,"species_taxonomy":"NCBI","species_rank":"species","publication_key":"PMID","reference_count":30,"source_count":40,"verified_at":"2026-12-03"}'))
WHERE version='202610310000000000000005' AND status='ready'
 AND version=(SELECT version FROM bted_collections WHERE collection='experimental')
 AND json_extract(summary_json,'$.storage_version')='202610220000000000000006'
 AND json_extract(summary_json,'$.total')=30
 AND json_extract(summary_json,'$.feature_totals.endpoints')=49837
 AND json_extract(summary_json,'$.feature_totals.unique_endpoints')=45703
 AND json_extract(summary_json,'$.feature_totals.predictions')=409488
 AND json_type(summary_json,'$.coverage') IS NULL;
