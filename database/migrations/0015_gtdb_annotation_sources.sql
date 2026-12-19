-- Independent GTDB annotation pins; never replace per-genome reference/prediction pins.
CREATE TABLE IF NOT EXISTS gtdb_genome_annotations (
  version TEXT NOT NULL,
  genome_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source='GTDB R207 published gene prediction'),
  annotation_revision TEXT NOT NULL CHECK(length(annotation_revision)=40 AND annotation_revision NOT GLOB '*[^0-9a-f]*'),
  gff3_path TEXT NOT NULL CHECK(gff3_path='annotations/gtdb-r207/genes.gff3.gz'),
  tbi_path TEXT NOT NULL CHECK(tbi_path='annotations/gtdb-r207/genes.gff3.gz.tbi'),
  cds_count INTEGER NOT NULL CHECK(cds_count>0),
  gff3_bytes INTEGER NOT NULL CHECK(gff3_bytes>0),
  tbi_bytes INTEGER NOT NULL CHECK(tbi_bytes>0),
  reference_validation TEXT NOT NULL CHECK(reference_validation IN ('exact_sequence','prodigal_ambiguity_masked')),
  evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
  status TEXT NOT NULL CHECK(status='verified'),
  PRIMARY KEY(version,genome_id),
  FOREIGN KEY(version,genome_id) REFERENCES gtdb_genome_assets(version,genome_id)
) WITHOUT ROWID;
