"""Validate and stage the linked public dataset and publication tables."""
import json
import re
import shutil
from pathlib import Path

REGISTRY = Path(__file__).resolve().parents[1] / "data/registry"
METADATA = REGISTRY / "experimental-metadata.tsv"
PAPERS = REGISTRY / "experimental-publications.tsv"


def rows(path, schema):
    header, *lines = path.read_text(encoding="utf-8-sig").splitlines()
    fields = schema.split()
    if header.split("\t") != fields:
        raise ValueError(f"Unexpected columns: {path.name}")
    for n, line in enumerate(lines, 2):
        row = dict(zip(fields, line.split("\t"), strict=True))
        if not row["pmid"].isdigit():
            raise ValueError(f"Invalid PMID in {path.name}:{n}")
        yield row


def validate():
    papers = set()
    for row in rows(PAPERS, "pmid doi article_title authors journal publication_year"):
        if row["pmid"] in papers:
            raise ValueError(f"Duplicate PMID {row['pmid']}")
        papers.add(row["pmid"])
    pairs = set()
    total = 0
    related_pattern = re.compile(r"^(?:Reanalyzed|Partial sample reuse) from PMID (\d+)$")
    for row in rows(METADATA, "pmid doi title authors journal publication_year assembly species assay record_count "
                    "sample_strain conditions raw_data_accessions NCBI_taxonomy_taxid taxonomy related_dataset"):
        key = row["pmid"], row["assembly"]
        if key in pairs or not re.fullmatch(r"GCF_\d+\.\d+", key[1]) or not row["record_count"].isdigit():
            raise ValueError(f"Duplicate or invalid dataset: {key}")
        related = row["related_dataset"]
        if related:
            match = related_pattern.fullmatch(related)
            if not match or match.group(1) not in papers or match.group(1) == row["pmid"]:
                raise ValueError(f"Invalid related_dataset in {key}: {related!r}")
        entry = STUDY_COUNTS.get(f"{key[1]}:{key[0]}")
        if entry and int(row["record_count"]) != entry["unique"]:
            raise ValueError(f"Dataset count differs from the merged track: {key}")
        total += int(row["record_count"])
        pairs.add(key)
    if papers != {p for p, _ in pairs}:
        raise ValueError("Unmatched PMID between datasets and publications")
    home = json.loads((REGISTRY / "home_statistics.json").read_bytes())
    c = next(x for x in home["collections"] if x["collection"] == "experimental")
    if total != c["feature_totals"]["endpoints"] or len(pairs) != c["coverage"]["source_count"]:
        raise ValueError("Dataset counts differ from the homepage")
    if len(papers) != c["coverage"]["publication_count"] or len({a for _, a in pairs}) != c["browse_total"]:
        raise ValueError("Metadata coverage differs from the homepage")


# The same release configuration drives directory sorting, tracks and downloads.
STUDY_COUNTS = json.loads((REGISTRY.parents[1] / "worker/wrangler.jsonc").read_bytes())["vars"]["BTED_STUDY_COUNTS"]


def study_count(assembly, pmid, raw):
    entry = STUDY_COUNTS.get(f"{assembly}:{pmid}")
    return entry["unique"] if entry and entry["raw"] == raw else raw


def stage_metadata(assets):
    validate()
    shutil.copyfile(PAPERS, assets / PAPERS.name)
    lines = METADATA.read_text(encoding="utf-8-sig").splitlines()
    columns = lines[0].split("\t")
    public = [i for i, key in enumerate(columns) if key not in {"sample_strain", "raw_data_accessions"}]
    with (assets / METADATA.name).open("w", encoding="utf-8", newline="") as out:
        for line in lines:
            fields = line.split("\t")
            out.write("\t".join(fields[i] for i in public) + "\n")


if __name__ == "__main__":
    validate()
