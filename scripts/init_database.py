"""Build the empty BTED schema in memory or in a new local SQLite file."""
import argparse
from contextlib import closing
from pathlib import Path
import sqlite3


DATABASE = Path(__file__).resolve().parents[1] / "database"
# 0002 updates existing data. The baseline includes 0003 and 0008.
# 0011 only drops indexes that are absent from a fresh database.
MIGRATIONS = (
    "0004_hf_metadata.sql",
    "0005_genome_directory.sql",
    "0006_runtime_metadata.sql",
    "0007_retire_metadata_archives.sql",
    "0009_collections.sql",
    "0010_taxonomy_records.sql",
    "0013_experimental_v05.sql",
    "0014_experimental_prediction_bindings.sql",
    "0015_gtdb_annotation_sources.sql",
    "0016_reference_projections.sql",
)


def initialize(db):
    files = [DATABASE / "schema.sql"]
    files.extend(DATABASE / "migrations" / name for name in MIGRATIONS)
    files.append(DATABASE / "curated.sql")
    for path in files:
        db.executescript(path.read_text(encoding="utf-8"))
    db.execute("SELECT * FROM bted_curated_datasets LIMIT 0")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Foreign key check failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, help="new SQLite file (default: check in memory)")
    args = parser.parse_args()
    with closing(sqlite3.connect(":memory:")) as db:
        initialize(db)
        if args.output:
            # Reserve the path exclusively: never migrate or replace an existing database.
            args.output.parent.mkdir(parents=True, exist_ok=True)
            try:
                args.output.touch(exist_ok=False)
            except FileExistsError:
                parser.error(f"Refusing to replace {args.output}")
            with closing(sqlite3.connect(args.output)) as dest:
                db.backup(dest)
    print("BTED schema ready:", args.output or "in memory")


if __name__ == "__main__":
    main()
