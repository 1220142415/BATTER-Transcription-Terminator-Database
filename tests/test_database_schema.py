"""Exercise the local schema and the data contracts used by the Worker."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from init_database import initialize
from export_experimental_metadata import METADATA


class DatabaseSchemaTests(unittest.TestCase):
    def test_empty_schema_supports_current_readers(self):
        with closing(sqlite3.connect(":memory:")) as db:
            initialize(db)
            db.execute("SELECT * FROM hf_directory_search WHERE hf_directory_search MATCH 'GCF'")
            db.execute("SELECT prediction_count FROM bted_experimental_v05_assemblies")
            db.execute("SELECT * FROM bted_reference_projections")
            db.execute("SELECT * FROM gtdb_genome_annotations")
            with METADATA.open(encoding="utf-8-sig") as registry:
                header = registry.readline().rstrip("\n").split("\t")
            view = db.execute("SELECT * FROM bted_curated_datasets")
            self.assertEqual([column[0] for column in view.description], header)
            self.assertIsNone(view.fetchone())
            payload = json.dumps([{"pmid": "123", "assembly": "GCF_000000001.1", "record_count": "3"}])
            db.execute("INSERT INTO bted_curated_exports VALUES ('experimental-metadata.tsv', ?)", (payload,))
            self.assertEqual(db.execute("SELECT pmid, record_count FROM bted_curated_datasets").fetchall(),
                             [("123", "3")])
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("INSERT INTO bted_curated_exports VALUES ('invalid', 'not JSON')")

    def test_cli_never_replaces_existing_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "local.sqlite"
            cmd = [sys.executable, str(ROOT / "scripts/init_database.py"), str(path)]
            subprocess.run(cmd, capture_output=True, check=True)
            db = sqlite3.connect(path)
            try:
                db.execute("INSERT INTO bted_curated_exports VALUES ('sentinel', '{}')")
                db.commit()
                result = subprocess.run(cmd, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Refusing to replace", result.stderr)
                self.assertEqual(db.execute("SELECT name FROM bted_curated_exports").fetchone(), ("sentinel",))
            finally:
                db.close()
