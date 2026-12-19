#!/usr/bin/env python3
"""Render the BTED v0.4.0 genome-first static website from release files."""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import html
import json
import re
import sys
from pathlib import Path, PurePosixPath
from typing import Iterable
from urllib.parse import quote
from experimental_signals import load_signals
from export_experimental_metadata import study_count
from experimental_predictions import load_predictions


RELEASE_VERSION = "v0.4.0"
CONTACT_ENABLED = False
TAXONOMY_REGISTRY = Path(__file__).resolve().parents[1] / "data/registry/genome_taxonomy.tsv"
TAXONOMY_RANKS = ("phylum", "class", "order", "family", "genus", "species")
REQUIRED_METADATA_COLUMNS = (
    "source_id", "pmid", "species", "assembly", "title", "assay", "record_count",
    "evidence_class", "release_status", "article_license", "redistribution_status",
    "raw_data_accessions", "known_limitations", "study_gff3", "gene_associations",
    "condition_observations",
)
SOURCE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")
ASSEMBLY_RE = re.compile(r"^GCF_[0-9]+\.[0-9]+$")
PMID_RE = re.compile(r"^[0-9]+$")
# The verified main chromosome in the NCBI v0.4 browser reference is byte-for-
# byte sequence-identical to Cascino's author reference CP000100.1. This mapping
# is used only for derived browser tracks; canonical GFF3 keeps its raw seqid.
BROWSER_SEQID_MAPS = {
    "GCF_000012525.1": {"CP000100.1": "NC_007604.1"},
}


class SiteBuildError(RuntimeError):
    """Raised when release data cannot safely produce a v0.4.0 site."""


def esc(value: object) -> str:
    return html.escape(str(value or ""), quote=True)


def safe_relative_path(raw: str, *, label: str) -> PurePosixPath:
    value = raw.strip().replace("\\", "/")
    path = PurePosixPath(value)
    if not value or path.is_absolute() or ":" in value or ".." in path.parts or any(part in {"", "."} for part in path.parts):
        raise SiteBuildError(f"Unsafe {label} path: {raw!r}")
    return path


def release_file_path(release_root: Path, raw: str, *, label: str) -> Path:
    relative = safe_relative_path(raw, label=label)
    target = (release_root / Path(*relative.parts)).resolve()
    try:
        target.relative_to(release_root.resolve())
    except ValueError as exc:
        raise SiteBuildError(f"{label} path escapes release root: {raw!r}") from exc
    return target


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def read_release(release_root: Path) -> tuple[dict[str, object], dict[str, dict[str, object]]]:
    manifest_path = release_root / "release.json"
    try:
        release = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SiteBuildError(f"Could not read v0.4.0 release manifest: {manifest_path}") from exc
    if not isinstance(release, dict) or release.get("release_version") != RELEASE_VERSION:
        raise SiteBuildError("Release manifest is not BTED v0.4.0")
    files = release.get("files")
    if not isinstance(files, list):
        raise SiteBuildError("release.json must contain a files array")
    indexed: dict[str, dict[str, object]] = {}
    for row in files:
        if not isinstance(row, dict):
            raise SiteBuildError("release.json files must contain objects")
        raw_path = str(row.get("path", ""))
        relative = safe_relative_path(raw_path, label="release file").as_posix()
        if relative in indexed:
            raise SiteBuildError(f"Duplicate release file path: {relative}")
        path = release_file_path(release_root, relative, label="release file")
        if not path.is_file():
            raise SiteBuildError(f"Release file is missing: {relative}")
        try:
            expected_size = int(row["byte_size"])
        except (KeyError, TypeError, ValueError) as exc:
            raise SiteBuildError(f"Release file has an invalid byte_size: {relative}") from exc
        expected_hash = str(row.get("sha256", "")).lower()
        if expected_size != path.stat().st_size:
            raise SiteBuildError(f"Release file size mismatch: {relative}")
        if not re.fullmatch(r"[0-9a-f]{64}", expected_hash) or sha256_file(path) != expected_hash:
            raise SiteBuildError(f"Release file SHA-256 mismatch: {relative}")
        indexed[relative] = row
    return release, indexed


def read_tsv(path: Path, required: Iterable[str] = ()) -> list[dict[str, str]]:
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle, delimiter="\t")
            fields = reader.fieldnames or []
            missing = sorted(set(required) - set(fields))
            if missing:
                raise SiteBuildError(f"{path}: missing TSV columns {missing}")
            return [{str(k): (v or "") for k, v in row.items() if k is not None} for row in reader]
    except OSError as exc:
        raise SiteBuildError(f"Could not read TSV: {path}") from exc


def load_genome_taxonomy(path: Path, genomes: list[dict[str, object]]) -> dict[str, dict[str, str]]:
    taxonomy: dict[str, dict[str, str]] = {}
    for row in read_tsv(path, ("assembly", "phylum", "genus")):
        assembly = row["assembly"].strip()
        if not ASSEMBLY_RE.fullmatch(assembly) or assembly in taxonomy:
            raise SiteBuildError(f"Invalid or duplicate taxonomy assembly: {assembly!r}")
        taxonomy[assembly] = {
            field: row.get(field, "").strip()
            for field in (*TAXONOMY_RANKS, "reference_strain", "taxid", "taxonomy_source", "taxonomy_url", "retrieved_on", "gem_otu_id", "taxonomy_status", "taxonomy_note")
        }
    missing = sorted(str(genome["assembly"]) for genome in genomes if str(genome["assembly"]) not in taxonomy)
    if missing:
        raise SiteBuildError(f"Genome taxonomy is missing assemblies: {', '.join(missing)}")
    return taxonomy


def load_genomes(release_root: Path, release: dict[str, object], files: dict[str, dict[str, object]]) -> list[dict[str, object]]:
    manifest_genomes = release.get("genomes")
    if not isinstance(manifest_genomes, list):
        raise SiteBuildError("release.json must contain a genomes array")
    genomes: list[dict[str, object]] = []
    seen: set[str] = set()
    for manifest_genome in manifest_genomes:
        if not isinstance(manifest_genome, dict):
            raise SiteBuildError("release.json genomes must contain objects")
        assembly = str(manifest_genome.get("assembly", ""))
        if not ASSEMBLY_RE.fullmatch(assembly) or assembly in seen:
            raise SiteBuildError(f"Invalid or duplicate assembly accession: {assembly!r}")
        seen.add(assembly)
        metadata_path = str(manifest_genome.get("metadata_path", ""))
        relative_metadata = safe_relative_path(metadata_path, label="genome metadata").as_posix()
        if relative_metadata not in files:
            raise SiteBuildError(f"Genome metadata is absent from release.json files: {relative_metadata}")
        metadata_rows = read_tsv(
            release_file_path(release_root, relative_metadata, label="genome metadata"),
            REQUIRED_METADATA_COLUMNS,
        )
        if not metadata_rows:
            raise SiteBuildError(f"Genome metadata has no source rows: {relative_metadata}")
        for row in metadata_rows:
            if row["assembly"] != assembly:
                raise SiteBuildError(f"{relative_metadata}: row assembly does not match {assembly}")
            if not SOURCE_ID_RE.fullmatch(row["source_id"]):
                raise SiteBuildError(f"{relative_metadata}: invalid source_id {row['source_id']!r}")
            if not PMID_RE.fullmatch(row["pmid"]):
                raise SiteBuildError(f"{relative_metadata}: invalid PMID {row['pmid']!r}")
            try:
                row["record_count_number"] = int(row["record_count"])
            except ValueError as exc:
                raise SiteBuildError(f"{relative_metadata}: invalid record_count for {row['source_id']}") from exc
            for column in ("study_gff3", "gene_associations", "condition_observations"):
                value = row[column].strip()
                if not value:
                    continue
                genome_dir = PurePosixPath(relative_metadata).parent
                file_path = (genome_dir / safe_relative_path(value, label=column)).as_posix()
                if file_path not in files:
                    raise SiteBuildError(f"{relative_metadata}: {column} path is absent from release.json: {file_path}")
                if PurePosixPath(file_path).parts[:3] != ("genomes", assembly, "studies"):
                    raise SiteBuildError(f"{relative_metadata}: {column} must stay under this genome's studies directory")
            if is_published_status(row["release_status"]) and row["record_count_number"] > 0 and not row["study_gff3"].strip():
                raise SiteBuildError(f"{relative_metadata}: published source {row['source_id']} has no study GFF3")
        genomes.append({
            "assembly": assembly,
            "metadata_path": relative_metadata,
            "metadata_rows": metadata_rows,
            "manifest": manifest_genome,
        })
    return sorted(genomes, key=lambda item: str(item["assembly"]))


def is_published_status(value: object) -> bool:
    status = str(value or "").strip().casefold()
    return status == "published" or status.startswith("published_")


SOURCE_PAGE_CAVEATS = {
    "BATTER_S1_004": "Sample strain ML76 differs from browser reference NA1000 (CP001340.1).",
    "BATTER_S1_006": "Multiple gene records may share a coordinate.",
    "BATTER_S1_007": "Some 3′ ends may result from RNA processing.",
    "BATTER_S1_008": "Gene associations are counted separately.",
    "BATTER_S1_009": "Experimental files contain study-reported records only.",
    "BATTER_S1_012": "Sample strain M145 differs from browser reference A3(2).",
    "BATTER_S1_014": "Sample strain NBRC 108819 differs from browser reference NRRL 18488.",
    "BATTER_S1_015": "Study records counted separately.",
    "BATTER_S1_016": "Species name differs from NCBI; reference sequence matches.",
    "BATTER_S1_017": "Study records counted separately.",
    "BATTER_S1_020": "Predicted and mixed-evidence sites excluded.",
    "BATTER_S1_021": "Each record keeps its reviewed condition annotation.",
    "BATTER_S1_022": "Experimental files contain study-reported records only.",
}


def site_href(asset_url: str, page_depth: int) -> str:
    if asset_url.startswith(("https://", "http://", "/")):
        return esc(asset_url)
    prefix = "../" * page_depth
    return esc(prefix + asset_url.removeprefix("./"))


def get_asset_url(asset_map: dict[str, dict[str, object]], logical_path: str, *, optional: bool = False) -> str | None:
    item = asset_map.get(logical_path)
    if item is None:
        if optional:
            return None
        raise SiteBuildError(f"Asset URL is not allowlisted: {logical_path}")
    return str(item["url"])


def nav(current: str = "home", depth: int = 0) -> str:
    active_home = ' aria-current="page"' if current == "home" else ""
    active_genomes = ' aria-current="page"' if current == "genomes" else ""
    active_notes = ' aria-current="page"' if current == "notes" else ""
    active_usage = ' aria-current="page"' if current == "usage" else ""
    active_contact = ' aria-current="page"' if current == "contact" else ""
    prefix = "../" * depth
    home_href = prefix or "./"
    contact_link = f'<a href="{prefix}contact.html"{active_contact}>Contact</a>' if CONTACT_ENABLED else ''
    icon = (Path(__file__).resolve().parents[1] / "site/assets/favicon.svg").read_text(encoding="utf-8").replace('<svg ', '<svg class="brand-icon" aria-hidden="true" focusable="false" ', 1)
    # The fixed 32px header keeps its label; favicon-only size rules stay in the SVG asset.
    icon = re.sub(r'<style>.*?</style>', '', icon, flags=re.S)
    return f'''<header class="site-header"><div class="header-inner">
  <a class="brand" href="{home_href}" aria-label="BTED home">{icon}<span class="brand-mark">BTED</span><span class="brand-divider" aria-hidden="true"></span><span class="brand-name">Bacterial Transcript 3′ End Database</span></a>
  <nav class="site-nav" aria-label="Primary navigation"><a href="{home_href}"{active_home}>Home</a><a href="{prefix}genomes.html"{active_genomes}>Collections</a><a href="{prefix}data-notes"{active_notes}>Data notes</a><a href="{prefix}usage"{active_usage}>Usage</a>{contact_link}</nav>
</div></header>'''


def script_tag(src: str) -> str:
    version = hashlib.sha256((Path(__file__).resolve().parents[1] / "site/assets" / Path(src).name).read_bytes()).hexdigest()[:10]
    return f'<script src="{esc(src)}?v={version}" defer></script>'


def page(title: str, content: str, *, current: str = "", scripts: tuple[str, ...] = (), depth: int = 0) -> str:
    footer_label = "BTED · Bacterial transcript 3′ ends"
    prefix = "../" * depth
    contact_link = f'<a href="{prefix}contact.html">Contact</a>' if CONTACT_ENABLED else ''
    stylesheet_version = hashlib.sha256((Path(__file__).resolve().parents[1] / "site/css/style.css").read_bytes()).hexdigest()[:10]
    favicon_version = "signal-blue"
    content = content.replace("<main", '<main id="main-content" tabindex="-1"', 1)
    if re.search(r'\bdata-genome-page(?=[\s>])', content):
        content = content.replace('data-genome-page', 'data-browser-state="loading" data-genome-page', 1)
        content = content.replace('<iframe data-browser-frame', '<div class="browser-skeleton" aria-hidden="true"><span></span><span></span><span></span><span></span></div><iframe data-browser-frame', 1)
    script_tags = "".join(script_tag(src) for src in (prefix + "assets/taxon-text.js", *scripts))
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Experimental bacterial transcript 3′ ends, BATTER-predicted terminators and putative terminators from the BATTER training dataset."><title>{esc(title)} · BTED</title>
<link rel="preload" href="{prefix}assets/fonts/plus-jakarta-sans-normal-400-700-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="{prefix}assets/fonts/newsreader-normal-400-700-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="icon" href="{prefix}assets/favicon.svg?v={favicon_version}" type="image/svg+xml"><link rel="stylesheet" href="{prefix}css/style.css?v={stylesheet_version}"></head>
<body><a class="skip-link" href="#main-content">Skip to content</a>{nav(current, depth)}{content}<footer class="site-footer"><div class="footer-inner"><span>{esc(footer_label)}</span><nav class="footer-links" aria-label="Footer navigation"><a href="{prefix}genomes.html">Collections</a><a href="{prefix}data-notes">Data notes</a><a href="{prefix}usage">Usage</a>{contact_link}<a href="https://github.com/1220142415/BATTER-Transcription-Terminator-Database">GitHub ↗</a></nav></div></footer>{script_tags}</body></html>
'''


def _publication_link(pmid: str) -> str:
    return f"https://pubmed.ncbi.nlm.nih.gov/{quote(pmid)}/"


def _publication_citation(publication: dict[str, str], pmid: str) -> str:
    authors = publication.get("authors", "").split("; ")
    author_label = authors[0] + (" et al." if len(authors) > 1 else "")
    citation = " · ".join(esc(value) for value in (author_label, publication.get("journal"), publication.get("year")) if value)
    pubmed = f'<a href="{esc(_publication_link(pmid))}" target="_blank" rel="noopener">PMID {esc(pmid)} ↗</a>'
    return citation + " · " + pubmed if citation else pubmed


def _endpoint_assay(row: dict[str, str], source_context: dict[str, dict[str, str]]) -> str:
    value = source_context.get(row["source_id"], {}).get("endpoint_assay") or row.get("assay", "")
    normalized = value.strip().casefold().replace("′", "'")
    if normalized in {"rna-oligo 3'-end-seq", "rna oligo 3'-end-seq", "3' end-mapping"}:
        return "3′ end-mapping"
    if normalized == "3' rna-seq (modified from term-seq)":
        return "Term-seq"
    return value


def _asset_exists(asset_map: dict[str, dict[str, object]], predicate) -> bool:
    return any(predicate(path, item) for path, item in asset_map.items())


def _search_blob(assembly: str, rows: list[dict[str, str]]) -> str:
    values = [assembly]
    for row in rows:
        values.extend(row.get(key, "") for key in ("species", "title", "pmid", "source_id", "assay", "raw_data_accessions"))
    return " ".join(values).casefold()


def home_content(genomes: list[dict[str, object]], computational_genomes=(), *, d1_metadata=False) -> str:
    rows = [row for genome in genomes for row in genome["metadata_rows"]]
    published = [row for row in rows if is_published_status(row.get("release_status")) and int(row["record_count_number"]) > 0]
    # Full assembly accessions match the genome directory; datasets can overlap.
    assemblies = {str(genome["assembly"]).upper() for genome in genomes} | {row[0].upper() for row in computational_genomes}
    experimental_count = sum(any(is_published_status(row.get("release_status")) and int(row["record_count_number"]) > 0 for row in genome["metadata_rows"]) for genome in genomes)
    metrics = ((len(assemblies), "Catalog genomes"),
               (sum(row[10] for row in computational_genomes) + sum(r["prediction_count"] for g, r in load_predictions()["genomes"].items() if g in assemblies), "Predicted terminators"),
               (sum(row[5] + row[7] for row in computational_genomes), "Putative terminators"),
               (experimental_count, "Genomes with experimental data"),
               (sum(int(row["record_count_number"]) for row in published), "transcript 3′-end records"),
               (len({row["pmid"] for row in published}), "Source publications"))
    summary = "".join(f'<div><strong>{"Loading…" if d1_metadata else f"{count:,}"}</strong><span>{label}</span></div>' for count, label in metrics)
    return f'''<main class="home-page"{' data-live-summary' if d1_metadata else ''}>
<section class="hero hero-compact"><div class="page-shell hero-inner"><div class="hero-copy"><h1>Bacterial transcript<br>3′-end database</h1><p>Experimental transcript 3′ ends, predicted terminators and putative terminators.</p><div class="hero-actions"><a class="button primary" href="genomes.html">Browse genomes <span aria-hidden="true">→</span></a><a class="button" href="data-notes">Data notes</a></div></div>
<figure class="hero-diagram"><div class="diagram-heading"><span class="eyebrow">Transcription termination</span></div><img src="assets/termination-motif.svg" width="520" height="310" alt="RNA stem-loop, U-rich tail and transcript 3′ end aligned with a schematic signal peak."><figcaption>Intrinsic termination (schematic).</figcaption></figure></div></section>
<section class="page-shell home-summary" aria-label="Release statistics">{summary}</section>
<div class="page-shell home-content">
<section class="home-explore" aria-label="BTED pages"><a href="genomes.html?dataset=experimental"><h2>Experimental transcript 3′ ends <span aria-hidden="true">↗</span></h2></a><a href="genomes.html"><h2>Genome catalog <span aria-hidden="true">↗</span></h2></a><a href="data-notes"><h2>Data notes <span aria-hidden="true">↗</span></h2></a></section>
<section class="home-reference" id="batter-reference"><div><p class="eyebrow">Reference</p><h2>Sources and methods</h2></div>
<div class="home-reference-content"><p class="home-citation">Jin, Y., Cui, J., Liu, R. et al. <a href="https://doi.org/10.1186/s40168-026-02454-1">Conserved 3′ stem-loop structures enable comprehensive analysis of bacterial transcription termination in metagenomes.</a> <em>Microbiome</em> <strong>14</strong>, 222 (2026).</p><p class="home-doi">DOI: <a href="https://doi.org/10.1186/s40168-026-02454-1">10.1186/s40168-026-02454-1</a></p>
<div class="home-reference-links"><a class="button" href="https://doi.org/10.1186/s40168-026-02454-1">Read paper ↗</a><a class="button" href="https://github.com/1220142415/BATTER-Transcription-Terminator-Database">BTED repository ↗</a></div></div></section></div>
</main>'''


def load_reference_sizes() -> dict[str, list[int]]:
    registry = Path(__file__).resolve().parents[1] / "data/registry"
    contigs = json.loads((registry / "reference_contigs.v0.2.0.json").read_text(encoding="utf-8"))["rows"]
    with (registry / "browser_refs/contigs.tsv").open(encoding="utf-8") as handle:
        contigs.extend(csv.DictReader(handle, delimiter="\t"))
    lengths: dict[tuple[str, str], int] = {}
    for contig in contigs:
        key = (contig["assembly_accession"], contig["contig_accession"])
        length = int(contig["length_bp"])
        if length <= 0 or key in lengths and lengths[key] != length:
            raise SiteBuildError(f"Invalid or conflicting reference length: {key}")
        lengths[key] = length
    reference_sizes: dict[str, list[int]] = {}
    for (assembly, _contig), length in lengths.items():
        size = reference_sizes.setdefault(assembly, [0, 0])
        size[0] += length
        size[1] += 1
    return reference_sizes


def data_sort_header(fields):
    return '<th>3′-end data</th>'


def index_content(genomes: list[dict[str, object]], asset_map: dict[str, dict[str, object]], taxonomy: dict[str, dict[str, str]], *, data_sorts=("endpoints",), source_filter=True, sequencing_filter=False, show_organism=True, compact=False) -> str:
    reference_sizes = load_reference_sizes()
    predictions = load_predictions()['genomes']
    count = len(genomes)
    table_rows: list[str] = []
    for genome in genomes:
        assembly = str(genome["assembly"])
        genome_taxonomy = taxonomy[assembly]
        rows = genome["metadata_rows"]
        published = [row for row in rows if is_published_status(row.get("release_status"))]
        species = next((row.get("species", "") for row in rows if row.get("species")), "")
        endpoint_count = sum(int(row["record_count_number"]) for row in published)
        prediction_count = predictions.get(assembly, {}).get('prediction_count', 0)
        size = reference_sizes.get(assembly)
        if assembly in predictions:
            reference = predictions[assembly]['reference']
            size = (reference['genome_length'], len(reference['contigs']))
        size_text = f'<span>{size[0]:,} bp</span><small>{size[1]:,} {"contig" if size[1] == 1 else "contigs"}</small>' if size else '<span class="muted">Not recorded</span>'
        has_annotation = _asset_exists(asset_map, lambda logical, asset: asset.get("asset_kind") == "gff3" and
            logical in (f"assemblies/{assembly}/reference/genes.gff3.gz", f"assemblies/{assembly}/reference/genes.gff3", f"browser/{assembly}/annotation.gff3"))
        source_tags = []
        for row in rows:
            source_search = " ".join(row.get(key, "") for key in
                                     ("title", "pmid", "source_id", "assay", "raw_data_accessions")).casefold()
            source_tags.append(
                f'<span hidden data-source-filter data-search="{esc(source_search)}"></span>'
            )
        genome_search = " ".join((assembly, species, *genome_taxonomy.values())).casefold()
        taxonomy_attributes = " ".join(
            f'data-taxonomy-{rank}="{esc(genome_taxonomy.get(rank))}"' for rank in TAXONOMY_RANKS
        )
        href = f"genomes/{quote(assembly)}.html"
        organism_cell = f"""<td data-label="Organism"><span class="genome-organism">{esc(species or assembly)}</span>{''.join(source_tags)}</td>""" if show_organism else ""
        table_rows.append(f'''<tr data-genome-row data-genome-search="{esc(genome_search)}"
  {taxonomy_attributes}
  data-genome-source="NCBI RefSeq" data-genome-type="unknown" data-genome-annotation="{'Available' if has_annotation else 'Missing'}"
  data-sort-accession="{esc(assembly.casefold())}" data-sort-organism="{esc(species.casefold())}"
  data-sort-endpoints="{endpoint_count}" data-sort-size="{size[0] if size else ''}">
  <td data-label="Genome ID"><a class="genome-table-name" href="{href}"><code>{esc(assembly)}</code></a></td>
  <td data-label="Genome source">NCBI RefSeq</td>
  {organism_cell}
  <td data-label="Taxonomy"><span>{esc(genome_taxonomy['phylum'] or 'Not recorded')}</span><small>{esc(genome_taxonomy['genus'] or 'Genus not recorded')}</small></td>
  <td data-label="Genome size" data-reference-size title="Genome size">{size_text}</td>
  <td data-label="3′-end data"><div class="genome-data-counts"><span{' hidden' if not endpoint_count else ''} class="genome-evidence experimental{' unavailable' if not endpoint_count else ''}" title="Study-reported transcript 3′-end records"><b>{endpoint_count:,}</b> transcript 3′-end records</span><span{' hidden' if not prediction_count else ''} class="genome-evidence prediction{' unavailable' if not prediction_count else ''}" title="Terminator regions predicted by BATTER"><b data-prediction-count>{prediction_count:,}</b> Predicted terminators</span><span hidden class="genome-evidence training unavailable" title="BATTER training candidates (OTU-derived and Rfam-derived spans); excludes sequence context windows"><b data-augmentation-count>0</b> Putative terminators</span></div></td>
  <td data-label="Annotation"><span class="genome-annotation{' unavailable' if not has_annotation else ''}">{'Available' if has_annotation else 'Not available'}</span></td>
</tr>''')
    reset_button = '<button class="genome-filter-reset" type="button" data-clear-filters aria-label="Clear filters" title="Clear filters"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7a9 9 0 1 1-1 9M4 3v5h5"/></svg>' + ('<span>Reset filters</span>' if compact else '') + '</button>'
    search_clear = '<button type="button" class="genome-search-clear" data-clear-search aria-label="Clear search" hidden>×</button>' if compact else ''
    skeleton = '<tbody data-genome-skeleton aria-hidden="true">' + ''.join('<tr>' + '<td><span class="directory-skeleton"></span></td>' * (6 + int(show_organism) + int(sequencing_filter)) + '</tr>' for _ in range(10)) + '</tbody>' if compact else ''
    empty_content = '<h2>No matching genomes.</h2><p>Try another query or clear your filters.</p><button class="button" type="button" data-clear-empty>Clear filters</button>' if compact else 'No matching genomes.'
    content = f'''<main>
<section class="page-shell genome-results" id="genome-directory"><div class="page-heading"><div><h1>Genome catalog</h1></div><a class="text-link" href="data-notes">Data notes <span aria-hidden="true">↗</span></a></div>
  <div class="genome-directory-panel"{' data-load-state="loading"' if compact else ''}><form class="genome-filters-form" role="search" aria-label="Search and filter genomes" data-genome-search-form>{'<div class="genome-filter-controls">' if compact else ''}<div class="genome-filter-bar">
    <label class="genome-filter-search"><span>Search genomes</span><span class="genome-search-controls"><span class="genome-filter-search-field"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg><input type="search" placeholder="Genome ID or species" title="Also searches study titles and PMID" autocomplete="off" data-genome-search>{search_clear}</span><button class="button primary" type="submit">Search</button></span></label>
    {'' if compact else reset_button}
  </div><div class="genome-refine-filters">
    {'<label>Genome source<select data-genome-source-filter><option value="">All sources</option></select></label>' if source_filter else ''}
    <label>Genome type<select data-genome-type-filter><option value="">All types</option><option value="isolate">Isolate</option><option value="MAG">MAG · Metagenome-assembled</option><option value="SAG">SAG · Single-cell amplified</option><option value="unknown">Type not recorded</option></select></label>
    <label>Gene annotation<select data-genome-annotation-filter><option value="">All statuses</option><option value="Available">Available</option><option value="Missing">Not available</option></select></label>
    {'<label>Sequencing methods<select data-genome-assay-filter><option value="">All methods</option></select></label>' if sequencing_filter else ''}
  </div>{reset_button + '</div>' if compact else ''}<fieldset class="genome-taxonomy-panel"><legend{' class="visually-hidden"' if compact else ''}>Taxonomy</legend><div class="genome-taxonomy-fields">
    {''.join(f'<label>{rank.capitalize()}<select data-taxonomy-rank="{rank}"{" disabled" if rank != "phylum" else ""}><option value="">All</option></select></label>' for rank in TAXONOMY_RANKS)}
  </div></fieldset></form>
  <div class="genome-result-count" role="status"><span><span data-visible-count>{count:,}</span> genomes</span><span data-result-range></span></div>
  <div class="genome-table-scroll" tabindex="0" role="region" aria-label="Genome results"{' aria-busy="true"' if compact else ''}><table class="genome-directory-table"><thead><tr>
    <th aria-sort="ascending"><button type="button" data-sort="accession">Genome ID</button></th>
    <th>Genome source</th>
    {'<th aria-sort="none"><button type="button" data-sort="organism">Organism</button></th>' if show_organism else ''}
    <th>Taxonomy</th>
    <th aria-sort="none"><button type="button" data-sort="size">Genome size</button></th>
    {data_sort_header(data_sorts)}
    {'<th>Sequencing methods</th>' if sequencing_filter else ''}
    <th>Annotation</th>
  </tr></thead>{skeleton}<tbody data-genome-results>{''.join(table_rows)}</tbody></table></div>
  <{'div' if compact else 'p'} class="search-empty" data-empty hidden>{empty_content}</{'div' if compact else 'p'}></div>
</section>
</main>'''
    return content


def _group_studies(rows: list[dict[str, str]]) -> list[tuple[str, list[dict[str, str]]]]:
    grouped: dict[str, list[dict[str, str]]] = {}
    for row in rows:
        grouped.setdefault(row["pmid"], []).append(row)
    return sorted(grouped.items(), key=lambda item: item[0])


def genome_summary(experimental_count=None, study_count=0, computational=None, *, loading=False, prediction_count=None, collection=None) -> str:
    prediction = prediction_count if prediction_count is not None else computational[10] if computational is not None else None
    augmentation = int(computational[5]) + int(computational[7]) if computational is not None else None
    def number(value, marker=""):
        text = "" if loading else "Not available" if value is None else f"{int(value):,}"
        return f'<strong {marker} class="{"count-missing" if value is None else ""}">{text}</strong>'
    breakdown = f'OTU {int(computational[5]):,} · Rfam {int(computational[7]):,}' if computational is not None else ''
    if collection:
        metrics = {
            "experimental": [(experimental_count, "experimental-count", "transcript 3′-end records", ""), (prediction, "prediction-count", "Predicted terminators", ""), (study_count, "publication-count", "Publications", "")],
            "gtdb": [(prediction, "prediction-count", "Predicted terminators", ""), (None, "genome-bases", "Genome size · Mb", ""), (None, "genome-contigs", "Contigs", "")],
            "gem": [(prediction, "prediction-count", "Predicted terminators", ""), (augmentation, "training-count", "Putative terminators", breakdown), (None, "genome-bases", "Genome size · Mb", "")],
        }[collection]
        cards = ''.join(f'<div>{number(value, "data-" + key)}<span>{label}</span>'
                        + (f'<small data-training-breakdown>{note}</small>' if key == 'training-count' else '')
                        + '</div>' for value, key, label, note in metrics)
        return f'<section class="genome-summary genome-counts" aria-label="Genome data summary" aria-busy="{str(loading).lower()}">{cards}</section>'
    return f'''<section class="genome-summary genome-counts" aria-label="Genome data summary" aria-busy="{str(loading).lower()}">
<div>{number(experimental_count, 'data-experimental-count')}<span>transcript 3′-end records</span></div>
<div>{number(prediction, 'data-prediction-count')}<span>Predicted terminators</span></div>
<div title="BATTER data-augmentation training candidates; sequence context windows excluded.">{number(augmentation, 'data-training-count')}<span>Putative terminators</span><small data-training-breakdown>{breakdown}</small></div>
</section>'''


def site_marker_legend(experimental: bool) -> str:
    markers = []
    for label in ("Primary", "Non-primary", "Unclassified"):
        fill = "currentColor" if label == "Primary" else "none"
        dotted = label == "Unclassified"
        flag = ""
        if experimental:
            flag = f'<svg aria-hidden="true" width="12" height="16" viewBox="0 0 12 16"><path d="M2 15V2" stroke="currentColor"/><path d="M2 2h9L8 6l3 4H2Z" fill="{fill}" stroke="currentColor"/>'
            flag += ('<circle cx="5" cy="6" r="1.2" fill="currentColor"/>' if dotted else '') + '</svg>'
        arrow = f'<svg aria-hidden="true" width="20" height="16" viewBox="0 0 20 16"><path d="M1 8h9" stroke="currentColor" stroke-width="2"/><path d="M10 3l9 5-9 5Z" fill="{fill}" stroke="currentColor"/>'
        arrow += ('<circle cx="13" cy="8" r="1.2" fill="currentColor"/>' if dotted else '') + '</svg>'
        visibility = ' data-unclassified-marker hidden' if dotted else ''
        markers.append(f'<span{visibility}>{flag}{arrow}{label}</span>')
    return '<div class="browser-markers" role="group" aria-label="Site classification">' + ''.join(markers) + '</div>'


def browser_actions(full_browser_href: str | None = None, *, experimental: bool = False) -> str:
    full_attributes = f'href="{esc(full_browser_href)}"' if full_browser_href else 'data-batter-full hidden'
    return f'''<div class="browser-toolbar"><div class="browser-legend"><div class="browser-strands" aria-label="Strand direction"><span><i class="track-swatch track-swatch-plus" aria-hidden="true"></i> + strand</span><span><i class="track-swatch track-swatch-minus" aria-hidden="true"></i> − strand</span></div>{site_marker_legend(experimental)}</div><div class="browser-actions" role="group" aria-label="Genome browser actions">
<button class="browser-open" type="button" data-share-view disabled><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4"/></svg><span>Share view</span></button>
<button class="browser-open" type="button" data-retry-browser><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 7a9 9 0 1 0 1 9M20 3v5h-5"/></svg><span>Reload</span></button>
<a class="browser-open browser-open--full" {full_attributes}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 3h6v6M10 14 21 3M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/></svg><span>JBrowse</span></a>
</div></div>'''


def genome_content(
    genome: dict[str, object],
    asset_map: dict[str, dict[str, object]],
    track_ids: dict[str, str],
    jbrowse_config: str | None,
    taxonomy: dict[str, str] | None = None,
    source_context: dict[str, dict[str, str]] | None = None,
    publications: dict[str, dict[str, str]] | None = None,
    computational: list | None = None,
    *, d1_metadata: bool = False,
) -> str:
    assembly = str(genome["assembly"])
    if d1_metadata:
        config = jbrowse_config or f"../api/assemblies/{quote(assembly)}/jbrowse-config"
        return f'''<main class="page-shell genome-page" data-genome-page data-assembly="{esc(assembly)}" data-live-experimental>
<p class="breadcrumbs"><a href="../#home-collections-heading">Collections</a><span>/</span><a href="../experimental">Experimental transcript 3′ ends</a><span>/</span><span>{esc(assembly)}</span></p>
<section class="genome-title"><div><p class="eyebrow">Reference genome</p><h1><span class="genome-accession" data-assembly-accession>{esc(assembly)}</span><em class="genome-organism" data-experimental-title></em></h1></div><a class="button" href="#genome-downloads">Downloads ↓</a></section>
{genome_summary(loading=True, collection='experimental')}
<section class="browser-panel" id="genome-browser" data-genome-browser style="--browser-frame-height:1050px">
<div class="browser-panel-heading"><div class="browser-panel-title"><h2>Genome browser</h2>{browser_actions(f"../jbrowse/index.html?config={quote(config, safe='')}&bted_default=1", experimental=True)}</div></div>
<p class="browser-share-status" data-browser-status role="status">Loading browser…</p><p class="browser-share-status" data-share-status role="status"></p><input class="browser-share-manual" data-share-manual readonly hidden aria-label="Share link">
<iframe data-browser-frame data-config="{esc(config)}" title="{esc(assembly)} genome browser" loading="lazy" referrerpolicy="no-referrer"></iframe></section>
<section class="genome-overview" data-experimental-overview aria-label="Genome overview"></section>
<section class="genome-downloads" data-reference-projections hidden></section>
<section class="genome-studies" id="genome-studies"><div class="section-heading"><h2>Studies</h2><a class="text-link" href="#genome-downloads">Downloads ↓</a></div>
<p data-study-load-status role="status" aria-live="polite"></p><button class="button" type="button" data-retry-studies hidden>Retry</button><div data-study-cards aria-busy="true"></div></section>
<section class="study-download-panel" id="genome-downloads" aria-labelledby="study-downloads-heading"><div class="section-heading"><div><h2 id="study-downloads-heading">Downloads</h2><p class="muted" data-download-summary></p></div><button class="button primary" type="button" data-download-genome-package aria-label="Download study data as ZIP" disabled>Download ZIP ↓</button></div>
<p class="package-status" data-package-status role="status" aria-live="polite"></p><div data-study-download-list></div><div hidden data-study-package-files></div></section></main>'''
    rows: list[dict[str, str]] = genome["metadata_rows"]
    published = [row for row in rows if is_published_status(row.get("release_status"))]
    species = next((row.get("species", "") for row in rows if row.get("species")), "")
    taxonomy = taxonomy or {}
    source_context = source_context or {}
    publications = publications or {}
    prediction = load_predictions()['genomes'].get(assembly)
    reference_size = load_reference_sizes().get(assembly)
    if prediction:
        reference_size = (prediction['reference']['genome_length'], len(prediction['reference']['contigs']))
    overview_facts = [("Genome source", "NCBI RefSeq"), ("Reference strain", taxonomy.get("reference_strain") or "Not recorded")]
    if reference_size:
        overview_facts.extend([("Genome size", f"{reference_size[0] / 1e6:.2f}".rstrip("0").rstrip(".") + " Mb"), ("Contigs", f"{reference_size[1]:,}")])
    overview_fields = ''.join(f'<div><dt>{esc(label)}</dt><dd>{esc(value)}</dd></div>' for label, value in overview_facts)
    taxonomy_fields = ''.join(f'<div><dt>{rank.capitalize()}</dt><dd>{esc(taxonomy.get(rank) or "Not recorded")}</dd></div>' for rank in TAXONOMY_RANKS)
    taxonomy_source = esc(taxonomy.get("taxonomy_source") or "Taxonomy source not recorded")
    if taxonomy.get("taxonomy_url", "").startswith("https://www.ncbi.nlm.nih.gov/Taxonomy/"):
        taxonomy_source = f'<a href="{esc(taxonomy["taxonomy_url"])}" target="_blank" rel="noopener">{taxonomy_source} · TaxID {esc(taxonomy.get("taxid"))}</a>'
    elif taxonomy.get("taxonomy_url") == "https://portal.nersc.gov/GEM/otus/otu_taxonomy.tsv":
        taxonomy_source = f'<a href="{esc(taxonomy["taxonomy_url"])}" target="_blank" rel="noopener">{taxonomy_source}</a>'
    taxonomy_note = f'<p class="muted">{esc(taxonomy["taxonomy_note"])}</p>' if taxonomy.get("taxonomy_note") else ""
    overview = f'''<section class="genome-overview" aria-labelledby="genome-overview-heading"><h2 id="genome-overview-heading">Genome overview</h2>
<dl class="genome-facts">{overview_fields}</dl><a class="text-link" href="https://www.ncbi.nlm.nih.gov/datasets/genome/{quote(assembly)}/" target="_blank" rel="noopener">NCBI assembly ↗</a><div class="genome-taxonomy"><div class="taxonomy-heading"><h3>Taxonomy</h3><span>{taxonomy_source}</span></div>{taxonomy_note}<dl class="taxonomy-lineage">{taxonomy_fields}</dl></div></section>'''
    studies = _group_studies(published)
    total_records = sum(study_count(assembly, pmid, sum(int(r["record_count_number"]) for r in group)) for pmid, group in studies)
    metadata_url = get_asset_url(asset_map, str(genome["metadata_path"]))
    samples = {s['source_id']: s for s in load_signals()[0]
               if s['genome_id'] == assembly and all(signal['path'].split('/', 1)[1] in asset_map for signal in s['signals'])}
    derived_signals = json.loads((TAXONOMY_REGISTRY.parent / "s021-derived-signals.json").read_text(encoding="utf-8"))
    signal_sources = set(samples) | {
        row["source_id"] for row in published
        if _asset_exists(
            asset_map,
            lambda logical, _item, sid=row["source_id"]: logical.startswith(f"tracks/{sid}/")
            and logical.lower().endswith((".bw", ".bigwig")),
        )
    }

    source_cards: list[str] = []
    for pmid, study_rows in studies:
        publication = publications.get(pmid, {})
        title = publication.get("title") or next((row.get("title", "") for row in study_rows if row.get("title")), f"Study PMID {pmid}")
        paper_url = f'https://doi.org/{quote(publication["doi"], safe="/")}' if publication.get("doi", "").startswith("10.") else _publication_link(pmid)
        study_total = study_count(assembly, pmid, sum(int(row["record_count_number"]) for row in study_rows))
        fields = {}
        study_path = next((row.get("study_gff3", "").strip() for row in study_rows if row.get("study_gff3", "").strip()), "")
        genome_dir = PurePosixPath(str(genome["metadata_path"])).parent
        gff3_path = (genome_dir / study_path).as_posix() if study_path else ""
        gff3_url = get_asset_url(asset_map, gff3_path, optional=True) if gff3_path else None
        source_lines: list[str] = []
        for row in study_rows:
            source_id = row["source_id"]
            source_has_signal = source_id in signal_sources
            context = source_context.get(source_id, {})
            context_fields = [("Sequencing methods", _endpoint_assay(row, source_context)), ("Sample strain", context.get("sample_strain")), ("Conditions", context.get("conditions"))]
            replicate = context.get("replicate_label", "")
            if replicate:
                context_fields.append(("Replicates", replicate + (f' ({context["replicate_type"]})' if context.get("replicate_type") else '')))
            for label, value in context_fields:
                if value:
                    fields.setdefault(label, {})[value] = None
            caveat = SOURCE_PAGE_CAVEATS.get(source_id, "")
            caveat_html = f'<p class="source-caveat">{esc(caveat)}</p>' if caveat else ""
            signal_html = '<p class="signal-present">Signal track available.</p>' if source_has_signal else ""
            if source_id in samples:
                sample = samples[source_id]
                signal_html = f'<div class="source-signal"><p>Signal track · {esc(sample["assay"])}</p></div>'
                if sample['sample_id'] == 'GSM2971249':
                    signal_html += f'<p class="source-caveat">Signal coverage: {esc(sample["coverage"])}</p>'
            if derived_signals["genome_id"] == assembly and derived_signals["source_id"] == source_id:
                signal_conditions = []
                for condition in derived_signals["conditions"]:
                    replicate_note = f'<p class="muted">Mean of {int(condition["biological_replicates"])} biological replicates.</p>' if condition.get("aggregation") == "arithmetic_mean" and condition.get("biological_replicates") else ''
                    signal_conditions.append(f'<div><p><strong>{esc(condition["label"])}</strong></p>{replicate_note}</div>')
                signal_html = f'<div class="source-signal"><p>Signal tracks · {esc(_endpoint_assay(row, source_context))}</p>' + ''.join(signal_conditions) + '</div>'
            source_lines.append(caveat_html + signal_html)
        ids = [row["source_id"] for row in study_rows]
        anchors = ''.join(f'<span id="source-{esc(key)}"></span>' for key in ids)
        items = ''.join(f'<div><dt>{esc(label)}</dt><dd>{esc("; ".join(values))}</dd></div>' for label, values in fields.items())
        context_html = f'<dl class="source-context">{items}</dl>' if items else ''
        supplementary: list[str] = []
        seen_paths: set[str] = set()
        if gff3_path and gff3_url:
            seen_paths.add(gff3_path)
            zip_member = "/".join(PurePosixPath(gff3_path).parts[1:])
            supplementary.append(f'<a class="download-card featured" data-package-file data-zip-path="{esc(zip_member)}" href="{site_href(gff3_url, 1)}">Study GFF3</a>')
        for field, label in (
            ("gene_associations", "Gene associations"),
            ("condition_observations", "Condition observations"),
        ):
            raw_value = next((row.get(field, "").strip() for row in study_rows if row.get(field, "").strip()), "")
            if not raw_value:
                continue
            logical_path = (genome_dir / raw_value).as_posix()
            if logical_path in seen_paths:
                continue
            link_url = get_asset_url(asset_map, logical_path, optional=True)
            if link_url:
                seen_paths.add(logical_path)
                zip_member = "/".join(PurePosixPath(logical_path).parts[1:])
                supplementary.append(f'<a class="download-card" data-package-file data-zip-path="{esc(zip_member)}" href="{site_href(link_url, 1)}">{esc(label)} TSV</a>')
        if not supplementary:
            downloads_html = ''
        else:
            downloads_html = f'<div hidden data-study-package-files>{"".join(supplementary)}</div>'
        source_cards.append(f'''<article class="study-card" id="study-{esc(pmid)}">
  <header><div><h3><a href="{esc(paper_url)}" target="_blank" rel="noopener">{esc(title)} ↗</a></h3><p class="study-citation">{_publication_citation(publication, pmid)}</p></div><div class="study-count"><strong>{study_total:,}</strong><span>transcript 3′-end records</span></div></header>
  <div class="study-source-list"><div class="source-evidence" data-source-card="{esc(" ".join(ids))}">{anchors}{context_html}{''.join(dict.fromkeys(source_lines))}</div></div>{downloads_html}
</article>''')

    all_source_rows = rows
    unpublished_cards = []
    for pmid, audit_rows in _group_studies([row for row in all_source_rows if not is_published_status(row.get("release_status"))]):
        publication = publications.get(pmid, {})
        title = publication.get("title") or next((row.get("title", "") for row in audit_rows if row.get("title")), f"Study PMID {pmid}")
        paper_url = f'https://doi.org/{quote(publication["doi"], safe="/")}' if publication.get("doi", "").startswith("10.") else _publication_link(pmid)
        unpublished_cards.append(f'''<article class="study-card audit-card"><header><div><h3><a href="{esc(paper_url)}" target="_blank" rel="noopener">{esc(title)} ↗</a></h3><p class="study-citation">{_publication_citation(publication, pmid)}</p></div><span class="badge badge-review">Metadata only</span></header></article>''')

    if jbrowse_config:
        frame_height = min(1050, 600 + 170 * len(published) + 190 * len(signal_sources))
        browser_html = f'''<section class="browser-panel" id="genome-browser" data-genome-browser data-assembly="{esc(assembly)}" style="--browser-frame-height:{frame_height}px">
  <div class="browser-panel-heading"><div class="browser-panel-title"><h2>Genome browser</h2>{browser_actions(f"../jbrowse/index.html?config={quote(jbrowse_config, safe='')}&bted_default=1", experimental=True)}</div></div>
  <p class="browser-share-status" data-browser-status role="status" aria-live="polite">Loading browser…</p>
  <p class="browser-share-status" data-share-status role="status" aria-live="polite"></p><input class="browser-share-manual" data-share-manual aria-label="Share link" readonly hidden>
  <iframe data-browser-frame data-config="{esc(jbrowse_config)}" title="{esc(assembly)} genome browser" loading="lazy" referrerpolicy="no-referrer"></iframe>
</section>'''
    else:
        browser_html = '<section class="browser-panel browser-unavailable"><h2>Genome browser unavailable</h2></section>'

    metadata_link = f'<a hidden data-package-file data-zip-path="{esc(assembly)}/metadata.tsv" href="{site_href(str(metadata_url), 1)}">Source metadata</a>'
    zip_button = '<button class="button" type="button" data-download-genome-package title="Available experimental study files and source metadata for this genome">Download study files</button>' if total_records else ''
    study_actions = f'<div class="genome-download-actions" id="genome-downloads">{zip_button}{metadata_link}<p class="package-status" data-package-status role="status" aria-live="polite"></p></div>'
    content = f'''<main class="page-shell genome-page" data-genome-page data-assembly="{esc(assembly)}">
<p class="breadcrumbs"><a href="../genomes.html">Genomes</a><span aria-hidden="true">/</span><span>{esc(assembly)}</span></p>
<section class="genome-title"><div><p class="eyebrow">Reference genome</p><h1><span class="genome-accession">{esc(assembly)}</span><em class="genome-organism">{esc(species)}</em></h1></div><a class="button" href="#genome-downloads">Downloads ↓</a></section>
{genome_summary(total_records if published else None, len(studies), computational, prediction_count=prediction["prediction_count"] if prediction else None)}
{browser_html}
{overview}
<section class="genome-studies" id="genome-studies"><div class="section-heading"><div><h2>Studies</h2></div>{study_actions}</div>{''.join(source_cards)}{''.join(unpublished_cards)}</section>
</main>'''
    return content


def redirect_html(title: str, *, destination: str, query_script: str) -> str:
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>{esc(title)} · BTED</title></head><body><p>Page moved. <a href="{esc(destination)}">Continue</a>.</p><script>{query_script}</script></body></html>'''


def _write(path: Path, value: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(value, encoding="utf-8", newline="\n")


def contact_content() -> str:
    config = json.loads((Path(__file__).resolve().parents[1] / 'site/config/lab-resources.json').read_text(encoding='utf-8'))
    lab = config['lab']
    email = lab.get('email', '').strip()
    keywords = ''.join(f'<span class="resource-badge">{esc(word)}</span>' for word in lab['keywords'])
    cards = ''.join(f'''<a class="lab-resource" href="{esc(item['url'])}" target="_blank" rel="noopener">
<div class="resource-top"><span class="resource-badge">{esc(item['type'])}</span><span aria-hidden="true">↗</span></div>
<h3>{esc(item['name'])}</h3><p>{esc(item['description'])}</p><span class="resource-publication">{esc(item.get('publication', ''))}</span></a>''' for item in config['resources'])
    contact = f'''<p>For questions about BTED, collaborations or data contributions.</p><p><a id="contact-email" class="contact-email" href="mailto:{esc(email)}">{esc(email)}</a></p><div class="copy-actions"><button class="button" data-copy-target="contact-email">Copy email</button><span data-copy-status role="status"></span></div>''' if email else f'<p>Find the team and collaboration information on our laboratory website.</p><a class="text-link" href="{esc(lab["url"])}" target="_blank" rel="noopener">Contact {esc(lab["name"])} ↗</a>'
    submission = f'<a class="button" href="mailto:{esc(email)}?subject=BTED%20dataset%20submission">Submit a dataset ↗</a>' if email else ''
    return f'''<main class="page-shell contact-page"><p class="breadcrumbs"><a href="index.html">Home</a><span>/</span><span>Contact</span></p>
<div class="page-heading"><div><h1>Contact</h1><p>Connect with the team behind BTED.</p></div></div>
<section class="lab-banner" aria-labelledby="lab-heading"><div><p class="eyebrow">Our laboratory</p><h2 id="lab-heading">{esc(lab['name'])}</h2><p>{esc(lab['description'])}</p><div class="lab-keywords">{keywords}</div></div><a class="button primary" href="{esc(lab['url'])}" target="_blank" rel="noopener">Visit Lab Website ↗</a></section>
<div class="contact-columns"><section class="contact-card"><h2>Get in touch</h2>{contact}</section><section class="contact-card"><h2>Feedback &amp; data contributions</h2><p>Report a problem or suggest an improvement. For new datasets, include the publication DOI or PMID, reference accession and available data files.</p><div class="contact-actions"><a class="button" href="{esc(lab['issues_url'])}" target="_blank" rel="noopener">GitHub Issues ↗</a>{submission}</div></section></div>
<section class="lab-resources" aria-labelledby="resources-heading"><div class="section-heading"><h2 id="resources-heading">More Resources from Our Lab</h2></div><div class="lab-resource-grid">{cards}</div></section></main>'''


def build_site(
    site_root: Path,
    release_root: Path,
    asset_map: dict[str, dict[str, object]],
    browser_configs: dict[str, str],
    track_ids: dict[str, str],
    taxonomy_path: Path = TAXONOMY_REGISTRY,
    computational_genomes=(),
    *, d1_metadata: bool = False,
) -> dict[str, object]:
    release, files = read_release(release_root)
    genomes = load_genomes(release_root, release, files)
    taxonomy = load_genome_taxonomy(taxonomy_path, genomes)
    source_context = {row["source_id"]: row for row in read_tsv(TAXONOMY_REGISTRY.parent / "source_context.tsv", ("source_id",))}
    publications = {row["pmid"]: row for row in read_tsv(TAXONOMY_REGISTRY.parent / "study_citations.v0.4.0.tsv", ("pmid", "authors", "journal", "year"))}
    for row in read_tsv(TAXONOMY_REGISTRY.parent / "publications.tsv", ("pmid", "title", "doi")):
        publications.setdefault(row["pmid"], {}).update(row)
    computational_index = {row[0]: row for row in computational_genomes}
    for relative in files:
        if relative not in asset_map:
            raise SiteBuildError(f"Published release file is missing from the browser allowlist: {relative}")

    site_root.mkdir(parents=True, exist_ok=True)
    _write(site_root / "index.html", page("Home", home_content(genomes, computational_genomes, d1_metadata=d1_metadata), current="home", scripts=("assets/home.js",)))
    _write(site_root / "genomes.html", page("Genomes", index_content(genomes, asset_map, taxonomy), current="genomes", scripts=("assets/genome-index.js",)))
    genome_files = 0
    for genome in genomes:
        assembly = str(genome["assembly"])
        config = browser_configs.get(assembly)
        _write(
            site_root / "genomes" / f"{assembly}.html",
            page(
                f"{next((row.get('species', '') for row in genome['metadata_rows'] if row.get('species')), assembly)} · {assembly}",
                genome_content(genome, asset_map, track_ids, config, taxonomy[assembly], source_context, publications, computational_index.get(assembly), d1_metadata=d1_metadata),
                current="genomes",
                scripts=(("../assets/experimental-quality.js", "../assets/study-metadata.js", "../assets/study-download.js", "../assets/genome-page.js") if d1_metadata else ("../assets/study-download.js", "../assets/genome-page.js")),
                depth=1,
            ),
        )
        genome_files += 1

    data_notes = (Path(__file__).resolve().parents[1] / "site/data-notes.html").read_text(encoding="utf-8")
    examples = json.loads((Path(__file__).resolve().parents[1] / "site/assets/examples.json").read_text(encoding="utf-8"))
    example_cards = []
    for example in examples["examples"]:
        url = example["view_url"].removeprefix("https://bted.xulab.science/")
        citation = ' · '.join(f'<a href="{_publication_link(pmid)}">PMID {esc(pmid)} ↗</a>' for pmid in example["pmids"])
        if example.get("doi"):
            citation = f'<a href="https://doi.org/{esc(example["doi"])}">BATTER methods ↗</a>'
        example_cards.append(f'<article class="notes-example"><h4>{esc(example["title"])}</h4><p>{esc(example["description"])}</p><p class="example-reference"><code>{esc(example["genome_id"])}</code> · {citation}</p><a class="button" href="{esc(url)}">Open example →</a></article>')
    data_notes = data_notes.replace("<!-- curated-examples -->", ''.join(example_cards))
    _write(site_root / "data-notes.html", page("Data notes", data_notes, current="notes", scripts=("assets/copy-text.js", "assets/cytoscape.min.js", "assets/curation-flow.js", "assets/notes-sections.js")))
    if CONTACT_ENABLED:
        _write(site_root / "contact.html", page("Contact", contact_content(), current="contact", scripts=("assets/copy-text.js",)))
    else:
        (site_root / "contact.html").unlink(missing_ok=True)
    usage = '''<main class="page-shell usage-page" data-usage-state="loading">
<p class="breadcrumbs"><a href="./">Home</a><span aria-hidden="true">/</span><span>Usage</span></p>
<div class="page-heading"><div><p class="eyebrow">BTED</p><h1>Site usage</h1></div><form class="usage-range" aria-label="Usage period"><fieldset><legend class="visually-hidden">Period</legend><label><input type="radio" name="days" value="7"><span>7d</span></label><label><input type="radio" name="days" value="30" checked><span>30d</span></label><label><input type="radio" name="days" value="90"><span>90d</span></label><label><input type="radio" name="days" value="365"><span>12m</span></label><label><input type="radio" name="days" value="0"><span>All</span></label></fieldset></form></div>
<div class="usage-feedback"><p id="usage-status" role="status"></p><button class="button" id="usage-retry" hidden>Retry</button></div><noscript><p>Enable JavaScript to view usage statistics.</p></noscript>
<section class="usage-metrics" aria-label="Summary" aria-busy="true"><div><span>Visits</span><strong id="usage-views"></strong></div><div><span>Countries / regions</span><strong id="usage-countries"></strong></div><div><span>Active days</span><strong id="usage-active"></strong></div></section>
<div id="usage-report" hidden>
<div class="usage-overview"><section class="usage-panel"><h2>Visits by location</h2><figure class="usage-map"><div id="usage-map"></div><figcaption><span class="usage-map-empty">No visits</span><span>1</span><span class="usage-map-scale" aria-hidden="true"></span><span id="usage-map-max"></span></figcaption></figure></section>
<section class="usage-panel"><h2>Daily visits</h2><figure class="usage-trend"><div id="usage-trend"></div><figcaption><span id="usage-start"></span><span>Visits · UTC</span><span id="usage-end"></span></figcaption></figure></section></div>
<div class="usage-columns"><section class="usage-panel"><h2>Countries / regions</h2><div class="usage-table-wrap"><table><thead><tr><th scope="col">Country / region</th><th scope="col">Visits</th><th scope="col">Share of visits</th></tr></thead><tbody id="usage-country-rows"></tbody></table></div></section>
<section class="usage-panel"><h2>Cities</h2><p id="usage-no-cities" hidden>No city data.</p><div class="usage-table-wrap"><table><thead><tr><th scope="col">City</th><th scope="col">Visits</th><th scope="col">Share of visits</th></tr></thead><tbody id="usage-city-rows"></tbody></table></div></section></div>
<p id="usage-period" class="usage-footnote"></p></div>
<p class="usage-footnote">Counts page loads, including repeat visits; excludes API, downloads, JBrowse and crawlers. Locations are approximate. Data retained 400 days.</p>
</main>'''
    _write(site_root / "usage.html", page("Site usage", usage, current="usage", scripts=("assets/usage.js",)))

    return {
        "release_version": RELEASE_VERSION,
        "genome_count": len(genomes),
        "genome_pages": genome_files,
        "source_count": sum(len(genome["metadata_rows"]) for genome in genomes),
        "endpoint_count": sum(
            int(row["record_count_number"])
            for genome in genomes for row in genome["metadata_rows"]
            if is_published_status(row.get("release_status"))
        ),
        "release_files": len(files),
    }


def materialize_browser_tracks(release_root: Path, output_root: Path) -> list[dict[str, object]]:
    """Split study GFF3 records by source_id into deterministic plain browser files."""
    release, files = read_release(release_root)
    genomes = load_genomes(release_root, release, files)
    output_root.mkdir(parents=True, exist_ok=True)
    object_root = output_root / RELEASE_VERSION
    object_root.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, object]] = []
    endpoint_counts = {}
    for genome in genomes:
        assembly = str(genome["assembly"])
        metadata_dir = PurePosixPath(str(genome["metadata_path"])).parent
        for source in genome["metadata_rows"]:
            if not is_published_status(source.get("release_status")) or int(source["record_count_number"]) <= 0:
                continue
            source_id = source["source_id"]
            relative_gff3 = (metadata_dir / safe_relative_path(source["study_gff3"], label="study GFF3")).as_posix()
            source_path = release_file_path(release_root, relative_gff3, label="study GFF3")
            record_count = 0
            contig_counts = {}
            target_rel = PurePosixPath("tracks") / source_id / "endpoints.gff3"
            target = object_root.joinpath(*target_rel.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with gzip.open(source_path, "rt", encoding="utf-8", newline="") as handle, target.open("w", encoding="utf-8", newline="\n") as output:
                for line in handle:
                    if not line.strip():
                        continue
                    if line.startswith("#"):
                        if line.startswith("##FASTA"):
                            break
                        if line.startswith("##sequence-region "):
                            parts = line.rstrip("\r\n").split(" ")
                            mapping = BROWSER_SEQID_MAPS.get(assembly, {})
                            if len(parts) > 1 and parts[1] in mapping:
                                parts[1] = mapping[parts[1]]
                                line = " ".join(parts) + "\n"
                        output.write(line if line.endswith("\n") else line + "\n")
                        continue
                    columns = line.rstrip("\r\n").split("\t")
                    if len(columns) != 9:
                        raise SiteBuildError(f"Malformed GFF3 feature in {relative_gff3}: expected 9 columns")
                    if columns[1] != source_id:
                        continue
                    columns[0] = BROWSER_SEQID_MAPS.get(assembly, {}).get(columns[0], columns[0])
                    contig_counts[columns[0]] = contig_counts.get(columns[0], 0) + 1
                    line = "\t".join(columns) + "\n"
                    output.write(line if line.endswith("\n") else line + "\n")
                    record_count += 1
            expected = int(source["record_count_number"])
            if record_count != expected:
                target.unlink(missing_ok=True)
                raise SiteBuildError(f"{assembly}/{source_id}: filtered GFF3 has {record_count} records, expected {expected}")
            logical_path = (PurePosixPath("tracks") / source_id / "endpoints.gff3").as_posix()
            endpoint_counts[source_id] = {
                "assembly": assembly,
                "logical_path": relative_gff3,
                "sha256": files[relative_gff3]["sha256"],
                "byte_size": int(files[relative_gff3]["byte_size"]),
                "record_count": record_count,
                "evidence_class": source["evidence_class"],
                "contig_counts": contig_counts,
            }
            rows.append({
                "logical_path": logical_path,
                "local_path": (PurePosixPath(RELEASE_VERSION) / target_rel).as_posix(),
                "byte_size": target.stat().st_size,
                "sha256": sha256_file(target),
                "asset_kind": "gff3",
                "source_id": source_id,
                "assembly": assembly,
                "record_count": record_count,
            })
    rows.sort(key=lambda row: str(row["logical_path"]))
    manifest = output_root / "browser_tracks.tsv"
    with manifest.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=("logical_path", "local_path", "byte_size", "sha256", "asset_kind", "source_id", "assembly", "record_count"),
            delimiter="\t",
            lineterminator="\n",
        )
        writer.writeheader()
        writer.writerows(rows)
    (output_root / "endpoint-counts.json").write_text(json.dumps({
        "schema_version": 1, "release_version": RELEASE_VERSION,
        "sources": endpoint_counts,
    }, sort_keys=True, separators=(",", ":")) + "\n", encoding="utf-8")
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-root", type=Path, default=Path("data/public/v0.4.0"))
    parser.add_argument("--output-root", type=Path, default=Path("dist/browser-objects"))
    args = parser.parse_args()
    try:
        rows = materialize_browser_tracks(args.release_root.resolve(), args.output_root.resolve())
    except (SiteBuildError, OSError, EOFError, gzip.BadGzipFile, ValueError) as exc:
        print(f"FAIL  {exc}", file=sys.stderr)
        return 1
    print(f"PASS  Materialized {len(rows)} source-specific browser GFF3 assets under {args.output_root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
