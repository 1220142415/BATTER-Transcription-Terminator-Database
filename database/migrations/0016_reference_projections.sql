-- Coordinate views retain original assemblies and original experimental counts.
CREATE TABLE IF NOT EXISTS bted_reference_projections (
  source_accession TEXT PRIMARY KEY,
  target_accession TEXT NOT NULL,
  descriptor_json TEXT NOT NULL CHECK(json_valid(descriptor_json)),
  active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1))
);
CREATE INDEX IF NOT EXISTS bted_reference_projection_target ON bted_reference_projections(target_accession,active);
