"""Build lightweight CheckM shards from the pinned GTDB and GEM catalogues."""
import argparse
import csv
import json
import math
import sqlite3
import tarfile
from pathlib import Path


def quality(lines, ids, columns):
    header = next(lines).rstrip().split(b"\t")
    indexes = [header.index(c.encode()) for c in columns]
    result = {}
    for line in lines:
        key = line.partition(b"\t")[0].decode().removeprefix("RS_").removeprefix("GB_")
        if key not in ids:
            continue
        row = line.split(b"\t", max(indexes) + 1)
        values = [float(row[i]) for i in indexes]
        if key in result or not all(math.isfinite(n) and n >= 0 for n in values):
            raise ValueError(key)
        result[key] = values
    return result


def publish(collection, ids, values):
    shards = [{} for _ in range(32)]
    for key in sorted(ids & values.keys()):
        shards[sum(key.encode("ascii")) % len(shards)][key] = values[key]
    root = Path("site/assets/checkm")
    root.mkdir(exist_ok=True)
    for i, shard in enumerate(shards):
        (root / f"{collection}-{i}.json").write_text(json.dumps(shard, separators=(",", ":")) + "\n")
    print(collection, len(ids & values.keys()), "/", len(ids))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("gtdb_metadata")
    parser.add_argument("gem_checkm")
    args = parser.parse_args()
    with sqlite3.connect(args.directory.resolve().as_uri() + "?mode=ro", uri=True) as db:
        gtdb = {key for key, in db.execute("SELECT genome_id FROM hf_directory_genomes WHERE version=?", ("19d287cdc5dab25026d996be",))}
    gem = {r[0] for r in json.loads(Path("data/registry/batter-browser.json").read_bytes())["genomes"]}
    with open("data/registry/experimental-metadata.tsv", encoding="utf8") as f:
        exp = {r["assembly"] for r in csv.DictReader(f, delimiter="\t")}
    with tarfile.open(args.gtdb_metadata) as archive:
        q = quality(archive.extractfile(archive.next()), gtdb | exp, ["checkm_completeness", "checkm_contamination"])
    with open(args.gem_checkm, "rb") as f:
        gem_q = quality(f, gem, ["completeness", "contamination"])
    if not gtdb.issubset(q) or len(gtdb) != 62291 or len(gem_q) != len(gem) or len(gem) != 42904:
        raise ValueError("Review catalogue coverage before publishing")
    publish("gtdb", gtdb, q)
    publish("gem", gem, gem_q)
    subset = {key: q[key] for key in exp if key in q}
    # NCBI Datasets v2 genome/accession/{id}/dataset_report, checkm_info,
    # exact report accession, 2026-12-18. Missing contamination is not zero.
    supplemental = {
        "GCF_000203835.1": [98.48, None],  # CheckM v1.2.4
        "GCF_040166795.1": [98.76, 1.86],  # CheckM v1.2.5
        "GCF_051046855.1": [100, 4.89],
        "GCF_051122735.1": [95.8, 3.42],
    }
    subset.update({key: supplemental[key] for key in exp - q.keys()})
    print("experimental", len(subset), "/", len(exp))
    Path("site/assets/experimental-quality.js").write_text(
        "// GTDB and NCBI Datasets: CheckM completeness and contamination (%), exact accession.version.\n"
        "window.BTEDCheckM = " + json.dumps(subset, sort_keys=True, indent=2) + ";\n", encoding="utf8")


if __name__ == "__main__":
    main()
