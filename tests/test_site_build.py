from __future__ import annotations

import csv
import gzip
import hashlib
import json
import re
import shutil
import sys
import uuid
import unittest
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
TEMP_ROOT = ROOT / "tmp"
TEMP_ROOT.mkdir(exist_ok=True)
sys.path.insert(0, str(ROOT / "scripts"))

import build_site  # noqa: E402
import build_batter_browser  # noqa: E402
import build_collections  # noqa: E402


@contextmanager
def temporary_directory() -> Iterator[Path]:
    path = TEMP_ROOT / f"v04-site-test-{uuid.uuid4().hex}"
    path.mkdir()
    try:
        yield path
    finally:
        shutil.rmtree(path)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def feature(seqid: str, source: str, position: int, end_id: str) -> str:
    return (
        f"{seqid}\t{source}\tterminator_endpoint\t{position}\t{position}\t.\t+\t.\t"
        f"ID={end_id};score=3.5\n"
    )


def create_release(root: Path, *, mismatched_count: bool = False) -> tuple[Path, list[dict[str, str]]]:
    assembly = "GCF_000012525.1"
    genome = root / "genomes" / assembly
    study = genome / "studies" / "PMID_42148773"
    study.mkdir(parents=True)
    gff3_text = (
        "##gff-version 3\n"
        "##sequence-region CP000100.1 1 1000\n"
        + feature("CP000100.1", "BTED_EXT_2026_102", 10, "A1")
        + feature("CP000100.1", "BTED_EXT_2026_102", 20, "A2")
        + feature("CP000100.1", "BTED_EXT_2026_103", 30, "B1")
    )
    gff3_path = study / "endpoints.gff3.gz"
    with gzip.open(gff3_path, "wt", encoding="utf-8", newline="\n") as handle:
        handle.write(gff3_text)
    association_path = study / "gene_associations.tsv.gz"
    with gzip.open(association_path, "wt", encoding="utf-8", newline="\n") as handle:
        handle.write("source_id\tgene\tcoordinate\nBTED_EXT_2026_102\tgeneA\t10\n")

    rows = [
        {
            "source_id": "BTED_EXT_2026_102",
            "pmid": "42148773",
            "species": "Cyanobacterium test strain",
            "assembly": assembly,
            "title": "A study with two source records",
            "assay": "dRNA-seq",
            "record_count": "3" if mismatched_count else "2",
            "evidence_class": "author_called_endpoint",
            "release_status": "published_standardized",
            "article_license": "CC BY 4.0",
            "redistribution_status": "verified_redistributable",
            "raw_data_accessions": "PRJNA123456",
            "known_limitations": "Study-specific source note.",
            "study_gff3": "studies/PMID_42148773/endpoints.gff3.gz",
            "gene_associations": "studies/PMID_42148773/gene_associations.tsv.gz",
            "condition_observations": "",
        },
        {
            "source_id": "BTED_EXT_2026_103",
            "pmid": "42148773",
            "species": "Cyanobacterium test strain",
            "assembly": assembly,
            "title": "A study with two source records",
            "assay": "dRNA-seq",
            "record_count": "1",
            "evidence_class": "author_called_endpoint",
            "release_status": "published_standardized",
            "article_license": "CC BY 4.0",
            "redistribution_status": "verified_redistributable",
            "raw_data_accessions": "PRJNA123456",
            "known_limitations": "",
            "study_gff3": "studies/PMID_42148773/endpoints.gff3.gz",
            "gene_associations": "",
            "condition_observations": "",
        },
    ]
    metadata_path = genome / "metadata.tsv"
    with metadata_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=build_site.REQUIRED_METADATA_COLUMNS, delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)

    release_files = []
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        release_files.append({"path": relative, "byte_size": path.stat().st_size, "sha256": sha256(path)})
    manifest = {
        "schema_version": "1.0",
        "release_version": "v0.4.0",
        "summary": "Synthetic fixture",
        "counts": {"published_source_count": 2, "endpoint_count": 3},
        "legacy_archive": {},
        "genomes": [{
            "assembly": assembly,
            "metadata_path": f"genomes/{assembly}/metadata.tsv",
            "source_count": 2,
            "study_count": 1,
            "endpoint_count": 3,
            "studies": [{"pmid": "42148773", "path": "studies/PMID_42148773", "source_ids": [row["source_id"] for row in rows]}],
        }],
        "files": release_files,
    }
    (root / "release.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return root, rows


class V04SiteBuildTests(unittest.TestCase):
    def test_collection_home_keeps_intro_and_termination_diagram(self) -> None:
        with temporary_directory() as temp:
            site = temp / "site"
            (site / "assets").mkdir(parents=True)
            (site / "assets/genome-browsers.json").write_text('{"experimental": []}', encoding="utf-8")
            for retired in ('home.js', 'genome-directory.json'):
                (site / 'assets' / retired).write_text('old', encoding='utf-8')
            release = temp / "release"
            release.mkdir()
            (release / "release.json").write_text('{"files": []}', encoding="utf-8")
            notes = (ROOT / 'site/data-notes.html').read_text(encoding='utf-8')
            (site / 'data-notes.html').write_text(notes, encoding='utf-8')
            build_collections.build(site, release)
            self.assertEqual(notes, (site / 'data-notes.html').read_text(encoding='utf-8'))
            self.assertFalse((site / 'methodology.html').exists())
            experimental_index = (site / 'experimental.html').read_text(encoding='utf-8')
            # Extensions share the established experimental shell and browser controls.
            extension = (site / 'experimental/genome.html').read_text(encoding='utf-8')
            self.assertFalse(list((site / 'experimental').glob('GCF_*.html')))
            for marker in ('data-live-experimental', 'data-study-cards', 'data-download-genome-package',
                           'data-share-view', 'data-retry-browser', 'data-experimental-overview',
                           '../assets/experimental-assemblies.js',
                           '../assets/study-metadata.js', '../assets/genome-page.js'):
                self.assertIn(marker, extension)
            self.assertNotIn('data-related-assemblies', extension)
            self.assertNotIn('data-reference-status', extension)
            self.assertNotIn('method-badge', extension)
            self.assertNotIn('genome-section-nav', extension)
            self.assertIn('id="genome-overview"', extension)
            self.assertIn('id="genome-browser"', extension)
            self.assertIn('id="genome-studies"', extension)
            self.assertNotIn('Experimental sources', extension)
            self.assertNotIn('<style>', extension)
            self.assertIn('<th>Sequencing methods</th>', experimental_index)
            self.assertNotIn('Sequencing technology', experimental_index)
            self.assertIn('data-genome-assay-filter', experimental_index)
            self.assertNotIn('data-genome-reference-filter', experimental_index)
            self.assertIn('&amp;reference_status=unified', experimental_index)
            self.assertNotIn('data-genome-annotation-filter', experimental_index)
            self.assertNotIn('data-genome-type-filter', experimental_index)
            self.assertIn('<th>Annotation</th>', experimental_index)
            self.assertNotIn('exact versioned reference assembly used in each original study', experimental_index)
            self.assertNotIn('without cross-version liftover', experimental_index)
            self.assertIn('assets/experimental-assemblies.js', experimental_index)
            gem_index = (site / 'gem.html').read_text(encoding='utf-8')
            gtdb_index = (site / 'gtdb.html').read_text(encoding='utf-8')
            for key, content in (("experimental", experimental_index), ("gem", gem_index), ("gtdb", gtdb_index)):
                self.assertIn(f'data-default-sort="{"annotation" if key == "gem" else "accession"}"', content)
                self.assertIn('data-await-collection-version="true"', content)
                self.assertIn('assets/directory-cache.js', content)
                self.assertNotIn('data-browser-state', content)
            self.assertNotIn('value="original">Original study assemblies', experimental_index)
            self.assertNotIn('data-genome-assay-filter', gem_index + gtdb_index)
            self.assertIn('data-genome-annotation-filter', gem_index)
            self.assertNotIn('data-genome-annotation-filter', gtdb_index)
            self.assertIn('data-sort="annotation" title="Annotated genomes first, then Genome ID"', gem_index)
            self.assertIn('<th>Annotation</th>', gtdb_index)
            self.assertNotIn('data-genome-type-filter', gem_index)
            self.assertNotIn('data-genome-type-filter', gtdb_index)
            self.assertIn('genome-section-nav', (site / 'gtdb/genome.html').read_text(encoding='utf-8'))
            for retired_file in ('genomes.html', 'methodology.html', 'about.html', 'browser.html', 'sources.html', 'catalog.html', 'accession-range-demo.html'):
                self.assertFalse((site / retired_file).exists(), retired_file)
            for retired_dir in ('genomes', 'assemblies', 'records'):
                self.assertFalse((site / retired_dir).exists(), retired_dir)
            otu_shards = list((site / 'assets/gem-otus').glob('*.json'))
            self.assertEqual(len(otu_shards), 32)
            self.assertEqual(sum(len(json.loads(p.read_text(encoding='utf-8'))) for p in otu_shards), 42904)
            for html_file in site.rglob('*.html'):
                text = html_file.read_text(encoding='utf-8')
                for href in re.findall(r'href="([^"]+)"', text):
                    if href.startswith(('http://', 'https://', '#')):
                        continue
                    self.assertFalse(href.startswith('/'), f'{html_file.name}: {href}')
                    self.assertFalse(href.endswith('.html'), f'{html_file.name}: {href}')
                    self.assertNotIn('genomes', href, f'{html_file.name}: {href}')
                    self.assertNotIn('methodology', href, f'{html_file.name}: {href}')
            for retired in ('home.js', 'genome-directory.json'):
                self.assertFalse((site / 'assets' / retired).exists())
            home = (site / "index.html").read_text(encoding="utf-8")
            self.assertNotIn('collection-cards', home)
            self.assertNotIn('Browse by phylum', home)
            self.assertEqual(home.count('id="collections"'), 1)
            self.assertIn("Experimental bacterial transcript 3′-end records, genome-scale predictions and putative terminators", home)
            self.assertNotIn("Sources and methods", home)
            self.assertNotIn("Training regions", home)
            self.assertNotIn('termination-motif.svg', home)
            self.assertNotIn('Intrinsic termination (schematic).', home)
            self.assertIn('data-home-search', home)
            self.assertIn('assets/homepage.js', home)
            self.assertIn('<dialog class="home-inspect"', home)
            self.assertEqual(home.count('role="tab"'), 3)
            self.assertEqual(re.findall(r'data-phylum-tab="([^"]+)"', home), ['experimental', 'gtdb', 'gem'])
            self.assertIn('data-phylum-tab="experimental" aria-selected="true"', home)
            self.assertIn('data-phylum-summary', home)
            self.assertIn('data-home-total="augmentation"', home)
            self.assertIn('Experimental transcript 3′-end records', home)
            self.assertIn('Download guide', home)
            self.assertIn('Median · Mb', home)
            self.assertNotIn('Taxonomic coverage across each collection.', home)
            self.assertNotIn('>Genome share<', home)
            self.assertNotIn('About prediction density', home)
            self.assertIn('id="home-statistics" type="application/json"', home)
            self.assertNotIn('id="batter-reference"', home)
            self.assertNotIn('href="https://github.com/xu-research-lab/BATTER"', home)
            self.assertNotIn('class="collection-guide"', home)
            self.assertLess(home.index('data-home-search'), home.index('data-phylum-explorer'))
            self.assertNotIn('data-collection-taxonomy', home)
            self.assertNotIn('Taxonomy ·', home)
            self.assertNotIn('<p class="eyebrow">Taxonomy</p>', home)
            self.assertNotIn("Counts use that collection's taxonomy", home)
            for collection in ("gtdb", "experimental", "gem"):
                self.assertIn(f'data-phylum-tab="{collection}"', home)
                directory = (site / f"{collection}.html").read_text(encoding="utf-8")
                self.assertIn('<th>Predicted terminators</th>' if collection == 'gtdb' else '<th>3′-end data</th>', directory)
                self.assertNotIn('data-live-taxonomy', directory)
                self.assertNotIn('Taxonomy ·', directory)
                self.assertIn('data-clear-search', directory)
                self.assertIn('data-clear-empty', directory)
                skeleton = re.search(r'<tbody data-genome-skeleton.*?</tbody>', directory).group(0)
                self.assertEqual(skeleton.count('<tr>'), 10)
                columns = {'experimental': 8, 'gtdb': 6, 'gem': 6}[collection]
                self.assertEqual(skeleton.count('<td>'), 10 * columns)
                self.assertEqual('data-sort="organism"' in directory, collection == 'experimental')
                header = re.search(r'<thead>.*?</thead>', directory, re.S).group(0)
                self.assertEqual(len(re.findall(r'<th\b', header)), columns)
                self.assertLess(directory.index('genome-table-scroll'), directory.index('class="genome-result-count"'))
                navigation = re.search(r'<nav class="collection-nav".*?</nav>', directory).group(0)
                self.assertEqual(re.findall(r'href="([^"]+)"', navigation), ["experimental", "gtdb", "gem"])

    def test_home_counts_cover_all_datasets_without_counting_audit_only_records(self) -> None:
        records = [["GCF_1", *([""] * 4), 2, 20, 3, 30, "matched", 10, ""],
                   ["GCF_2", *([""] * 4), 1, 10, 0, 0, "matched", 20, ""]]
        content = build_site.home_content([{"assembly": "GCF_1", "metadata_rows": [
            {"pmid": "1", "release_status": "published_standardized", "record_count_number": 3},
            {"pmid": "1", "release_status": "published_standardized", "record_count_number": 4},
            {"pmid": "2", "release_status": "audit_only", "record_count_number": 100},
        ]}, {"assembly": "GCF_3", "metadata_rows": [
            {"pmid": "2", "release_status": "audit_only", "record_count_number": 100},
            {"pmid": "3", "release_status": "published", "record_count_number": 0},
        ]}], records)
        self.assertIn("3</strong><span>Catalog genomes", content)
        self.assertIn("30</strong><span>Predicted terminators", content)
        self.assertIn("6</strong><span>Putative terminators", content)
        self.assertIn("1</strong><span>Genomes with experimental data", content)
        self.assertIn("1</strong><span>Source publications", content)
        self.assertIn("7</strong><span>transcript 3′-end records", content)
        self.assertNotIn("107</strong>", content)

    def test_genome_site_combines_evidence_browser_downloads_and_legacy_redirects(self) -> None:
        with temporary_directory() as temp:
            release_root, rows = create_release(temp / "release")
            _, release_files = build_site.read_release(release_root)
            asset_map = {
                path: {
                    "url": f"downloads/v0.4.0/{path}",
                    "byte_size": int(item["byte_size"]),
                    "sha256": item["sha256"],
                    "revision": "local",
                    "asset_kind": "tsv" if path.endswith(".tsv") else "gff3",
                }
                for path, item in release_files.items()
            }
            site = temp / "site"
            taxonomy = temp / "taxonomy.tsv"
            taxonomy.write_text(
                "assembly\tphylum\tclass\tgenus\n"
                "GCF_000012525.1\tCyanobacteria\tCyanophyceae\tCyanobacterium\n",
                encoding="utf-8",
            )
            build_site.build_site(
                site,
                release_root,
                asset_map,
                {"GCF_000012525.1": "assemblies/GCF_000012525.1.config.json"},
                {row["source_id"]: f"bted_v04_{row['source_id'].lower()}_endpoints" for row in rows},
                taxonomy_path=taxonomy,
                computational_genomes=json.loads((ROOT / "data/registry/batter-browser.json").read_text(encoding="utf-8"))["genomes"],
            )

            landing = (site / "index.html").read_text(encoding="utf-8")
            home = (site / "genomes.html").read_text(encoding="utf-8")
            genome = (site / "genomes/GCF_000012525.1.html").read_text(encoding="utf-8")
            notes = (site / "data-notes.html").read_text(encoding="utf-8")
            self.assertFalse((site / "contact.html").exists())
            contact = build_site.contact_content()
            usage = (site / "usage.html").read_text(encoding="utf-8")
            self.assertIn('<h1>Data notes</h1>', notes)
            self.assertIn('>Collections</a>', build_site.nav('notes'))
            self.assertNotIn('>Genomes</a>', build_site.nav('notes'))
            for anchor in ('data-types', 'curation', 'sequencing-methods', 'browser-guide', 'examples', 'downloads', 'citation'):
                self.assertIn(f'id="{anchor}"', notes)
            for retired in ('organization', 'evidence', 'methods', 'files', 'versions', 'cite'):
                self.assertNotIn(f'id="{retired}"', notes)
            self.assertNotIn('data-guide-frame', notes)
            self.assertNotIn('assets/data-notes.js', notes)
            self.assertIn('1-based', notes.lower())
            self.assertEqual(len(re.findall(r'<section id=', notes)), 7)
            self.assertIn('class="track-anatomy-diagram"', notes)
            self.assertIn('role="img" aria-labelledby="anatomy-title anatomy-description"', notes)
            self.assertIn('data-zone-start="1051" data-zone-end="1178"', notes)
            self.assertIn('118 nt downstream of the pyrR CDS', notes)
            ids = re.findall(r'\bid="([^"]+)"', notes)
            self.assertEqual(len(ids), len(set(ids)))
            for target in re.findall(r'href="#([^"]+)"', notes):
                self.assertIn(target, ids)
            self.assertIn('data-copy-target="cite-bted"', notes)
            self.assertIn('data-copy-target="cite-batter"', notes)
            self.assertEqual(notes.count('class="notes-example"'), 2)
            self.assertNotIn("<!-- curated-examples -->", notes)
            self.assertIn('href="assets/examples.json"', notes)
            self.assertNotIn('href="api-guide.md"', notes)
            self.assertNotIn('href="llms.txt"', notes)
            self.assertIn('https://huggingface.co/datasets/liurulong/terminator', notes)
            self.assertNotIn('assets/download-tools.js', genome)
            self.assertNotIn('assets/copy-text.js', genome)
            self.assertIn('assets/copy-text.js', notes)
            self.assertIn('assets/cytoscape.min.js', notes)
            self.assertIn('assets/curation-flow.js', notes)
            self.assertIn('assets/notes-sections.js', notes)
            self.assertNotIn('assets/notes-sections.js', genome)
            self.assertNotIn('assets/cytoscape.min.js', genome)
            self.assertIn('More Resources from Our Lab', contact)
            self.assertIn('https://rapptor.xulab.science/', contact)
            self.assertNotIn('mailto:', contact)  # No unconfirmed public email.
            for generated in (landing, home, genome, notes, usage):
                self.assertNotIn('contact.html', generated)
            self.assertIn('data-usage-state="loading"', usage)
            self.assertNotIn('id="usage-views">0', usage)
            for days in ('7', '30', '90', '365', '0'):
                self.assertIn(f'name="days" value="{days}"', usage)
            self.assertEqual(usage.count('Share of visits</th>'), 2)
            self.assertIn('class="usage-overview"', usage)
            self.assertIn('<span>Visits</span>', usage)
            self.assertNotIn('Page views', usage)
            self.assertIn('including repeat visits', usage)
            self.assertIn('<h2>1. Data types</h2>', notes)
            self.assertIn('<a href="#data-types">Data types</a>', notes)
            self.assertIn("GCF_000012525.1", home)
            self.assertIn("3</strong><span>transcript 3′-end records", landing)
            self.assertIn("1</strong><span>Source publications", landing)
            self.assertIn("42,904</strong><span>Catalog genomes", landing)
            self.assertIn("122,044,629</strong><span>Predicted terminators", landing)
            self.assertIn("https://doi.org/10.1186/s40168-026-02454-1", landing)
            self.assertNotIn("https://github.com/xu-research-lab/BATTER", landing)
            self.assertNotIn("data-genome-search-form", landing)
            self.assertIn('href="genomes.html"', landing)
            self.assertIn('class="genome-directory-table"', home)
            self.assertIn('class="genome-taxonomy-panel"', home)
            for rank in ("phylum", "class", "order", "family", "genus", "species"):
                self.assertIn(f'data-taxonomy-rank="{rank}"', home)
            self.assertIn('data-taxonomy-genus="Cyanobacterium"', home)
            for field in ('source', 'type', 'annotation'):
                self.assertIn(f'data-genome-{field}-filter', home)
            self.assertIn('data-genome-source="NCBI RefSeq" data-genome-type="unknown" data-genome-annotation="Missing"', home)
            for removed in ("Phylum", "Studies", "Methods", "Signal", "Open"):
                self.assertNotIn(f'data-label="{removed}"', home)
            for column in ("Genome ID", "Genome source", "Organism", "Taxonomy", "Genome size", "3′-end data", "Annotation"):
                self.assertIn(f'data-label="{column}"', home)
            self.assertIn('<td data-label="Genome source">NCBI RefSeq</td>', home)
            self.assertIn('2,742,269 bp', home)
            self.assertIn('2 contigs', home)
            self.assertIn('title="Study-reported transcript 3′-end records"><b>', home)
            self.assertIn('<a class="genome-table-name" href="genomes/GCF_000012525.1.html"><code>GCF_000012525.1</code></a>', home)
            for removed in ("study", "assay", "evidence", "signal"):
                self.assertNotIn(f'data-filter-{removed}', home)
            self.assertLess(home.index('class="genome-directory-panel"'), home.index('data-genome-search-form'))
            self.assertLess(home.index('class="genome-filter-bar"'), home.index('class="genome-taxonomy-panel"'))
            self.assertEqual(home.count('data-genome-search-form'), 1)
            self.assertIn('data-source-filter', home)
            self.assertNotIn('class="genome-card"', home)
            self.assertIn("../css/style.css", genome)
            self.assertIn("../assets/genome-page.js", genome)
            self.assertIn("Study GFF3", genome)
            self.assertIn('<strong>3</strong><span>transcript 3′-end records', genome)
            self.assertIn('href="https://doi.org/10.1128/msystems.01581-25"', genome)
            self.assertIn('PMID 42148773 ↗', genome)
            self.assertIn('class="study-citation"', genome)
            self.assertIn('Jennifer A Cascino et al. · mSystems · 2026', genome)
            self.assertNotIn('Read paper ↗', genome)
            self.assertNotIn('<h4>Dataset ', genome)
            self.assertEqual(genome.count('class="source-evidence"'), 1)
            self.assertNotIn('<h4>BTED_EXT_', genome)
            self.assertNotIn('<summary>Study notes</summary>', genome)
            self.assertNotIn('<dt>Evidence</dt>', genome)
            self.assertNotIn('<dt>Source ID</dt>', genome)
            self.assertNotIn('<dt>Redistribution</dt>', genome)
            self.assertIn('<dt>Sequencing methods</dt><dd>Rend-seq', genome)
            self.assertNotIn('dRNA-seq', genome)
            self.assertEqual(genome.count('Data accessions:'), 0)
            self.assertEqual(genome.count('class="genome-summary genome-counts"'), 1)
            self.assertIn("Gene associations TSV", genome)
            self.assertNotIn("No experimental signal", genome)
            self.assertNotIn("Track menus include", genome)
            self.assertNotIn("data-track-hint", genome)
            self.assertIn("data-share-view", genome)
            self.assertNotIn("data-select-tracks", genome)
            self.assertNotIn("data-add-user-track", genome)
            self.assertNotIn("Article licence", genome)
            self.assertNotIn("data-source-select", genome)
            self.assertIn("data-download-genome-package", genome)
            self.assertNotIn("genome-title-actions", genome)
            self.assertNotIn('class="section-nav"', genome)
            self.assertIn('class="genome-overview"', genome)
            self.assertIn('Genome size</dt><dd>2.74 Mb', genome)
            self.assertIn('<dt>Phylum</dt><dd>Cyanobacteria', genome)
            self.assertIn('<dt>Species</dt><dd>Not recorded', genome)
            self.assertIn('class="source-context"', genome)
            self.assertIn('Replicates 1 and 2, combined (technical)', genome)
            self.assertLess(genome.index('class="browser-panel"'), genome.index('class="genome-overview"'))
            self.assertNotIn('<h2 id="genome-downloads-title">Downloads</h2>', genome)
            self.assertLess(genome.index('class="genome-studies"'), genome.index('data-download-genome-package'))
            self.assertIn('Download study files', genome)
            self.assertIn('Source metadata</a>', genome)
            self.assertIn('<a hidden data-package-file', genome)
            self.assertIn('<div hidden data-study-package-files>', genome)
            self.assertNotIn('class="study-downloads"', genome)
            self.assertNotIn('class="genome-downloads"', genome)
            self.assertIn('NCBI assembly ↗', genome)
            self.assertIn('data-zip-path="GCF_000012525.1/metadata.tsv"', genome)
            self.assertIn('data-zip-path="GCF_000012525.1/studies/PMID_42148773/endpoints.gff3.gz"', genome)
            self.assertIn('data-zip-path="GCF_000012525.1/studies/PMID_42148773/gene_associations.tsv.gz"', genome)
            self.assertNotIn("metadata.json", genome)
            self.assertNotIn('href="downloads/v0.4.0/release.json"', genome)

            release, files = build_site.read_release(release_root)
            metadata_only = build_site.load_genomes(release_root, release, files)[0]
            for row in metadata_only["metadata_rows"]:
                row["release_status"] = "audit_only"
                row["record_count_number"] = 0
            metadata_only_html = build_site.genome_content(metadata_only, asset_map, {}, None)
            self.assertNotIn("data-download-genome-package", metadata_only_html)
            self.assertIn("Source metadata</a>", metadata_only_html)
            self.assertIn("Metadata only", metadata_only_html)

            for retired in ("browser.html", "sources.html", "catalog.html", "about.html", "accession-range-demo.html"):
                self.assertFalse((site / retired).exists(), retired)
            self.assertFalse((site / "assemblies").exists())
            self.assertFalse((site / "records").exists())

            (site / "assets").mkdir(exist_ok=True)
            # This fixture deliberately differs from the deployed D1 directory.
            with patch('build_genome_directory.apply_binding'):
                build_batter_browser.build(site)
            generic = (site / "genomes/genome.html").read_text(encoding="utf-8")
            self.assertNotIn('class="section-nav"', generic)
            self.assertIn('data-batter-taxonomy', generic)
            self.assertIn('data-batter-downloads', generic)
            combined = (site / "genomes.html").read_text(encoding="utf-8")
            self.assertEqual(len(re.findall(r'<th[ >]', combined)), 7)
            self.assertEqual(len(re.findall(r'<td[ >]', combined)), 7)
            self.assertIn('<th>3′-end data</th>', combined)
            self.assertNotIn('data-sort="endpoints"', combined)
            self.assertNotIn('>Predicted</button>', combined)
            self.assertNotIn('>Putative terminators</button>', combined)
            catalogue = json.loads((site / "assets/batter-browser.json").read_text(encoding="utf-8"))
            self.assertIn(f'data-genome-catalogue="api/batter-catalogue?revision={catalogue["revision"]}&amp;annotation=', combined)
            self.assertIn('&amp;v=1"', combined)
            self.assertEqual(catalogue["columns"][12], "source_collection")
            self.assertEqual(next(row[12] for row in catalogue["genomes"] if row[0] == "2228664028"), "IMG")
            self.assertEqual(catalogue["reference_sizes"]["GCF_000012525.1"], [2742269, 2])
            self.assertIn('Genomes by phylum', (site / "index.html").read_text(encoding="utf-8"))
            # A combined page must not reintroduce the computational file buttons.
            with patch('build_batter_browser.read_browser_catalogue', return_value=(
                {"revision": catalogue["revision"], "genomes": [["GCF_000012525.1", *([""] * 10), "p__Test"]]},
                {"genomes": {}},
            )), patch('build_genome_directory.apply_binding'):
                build_batter_browser.build(site)
            mixed = (site / "genomes/GCF_000012525.1.html").read_text(encoding="utf-8")
            self.assertIn('data-batter-genome', mixed)
            self.assertNotIn('data-batter-downloads', mixed)
            self.assertNotIn('Prediction and augmentation / Rfam files', mixed)

    def test_signal_context_links_samples_without_relabeling_endpoint_conditions(self) -> None:
        contexts = {row['source_id']: row for row in build_site.read_tsv(
            ROOT / 'data/registry/source_context.tsv', ('source_id',))}
        signals = build_site.load_signals()[0]
        for assembly, source_id, pmid in (
            ('GCF_000022005.1', 'BATTER_S1_004', '29606352'),
            ('GCF_000008685.2', 'BATTER_S1_021', '37402717'),
        ):
            with self.subTest(assembly=assembly):
                metadata = f'genomes/{assembly}/metadata.tsv'
                assets = {metadata: {'url': 'https://example.org/metadata.tsv'}}
                for sample in signals:
                    if sample['genome_id'] == assembly:
                        assets.update({signal['path'].split('/', 1)[1]: {'url': 'https://example.org/signal.bw'} for signal in sample['signals']})
                genome = {'assembly': assembly, 'metadata_path': metadata, 'metadata_rows': [{
                    'source_id': source_id, 'pmid': pmid, 'assay': 'Endpoint assay',
                    'record_count_number': 1, 'release_status': 'published',
                    'evidence_class': 'author_called_endpoint',
                }]}
                html = build_site.genome_content(genome, assets, {}, None, source_context=contexts)
                expected_assay = contexts[source_id]['endpoint_assay']
                shown_assay = 'Term-seq' if expected_assay.startswith('3′ RNA-seq') else expected_assay
                self.assertIn(f'<dt>Sequencing methods</dt><dd>{shown_assay}', html)
                self.assertNotIn('<dd>Endpoint assay</dd>', html)
                self.assertIn('class="source-signal"', html)
                if source_id == 'BATTER_S1_004':
                    self.assertNotIn('geo/query/acc.cgi?acc=GSM2971251', html)
                    self.assertIn('Signal track ·', html)
                    self.assertNotIn('PYE = peptone–yeast extract; 30°C', html)
                    self.assertIn('<dt>Sample strain</dt><dd>ML76', html)
                    self.assertIn('differs from browser reference NA1000 (CP001340.1)', html)
                else:
                    self.assertIn('Mid-logarithmic phase', html)
                    self.assertIn('Temperature-shifted stationary phase', html)
                    self.assertIn('Three replicates per phase (biological)', html)
                    self.assertNotIn('3′ RNA-seq (modified from Term-seq)', html)
                    self.assertIn('Signal tracks · Term-seq', html)
                    self.assertNotIn('geo/query/acc.cgi?acc=GSM6914696', html)
                    self.assertNotIn('geo/query/acc.cgi?acc=GSM6914701', html)
                    self.assertNotIn('mean (n=3)', html)

    def test_registered_endpoint_assays_exclude_companion_methods(self) -> None:
        contexts = {row['source_id']: row for row in build_site.read_tsv(
            ROOT / 'data/registry/source_context.tsv', ('source_id', 'endpoint_assay', 'endpoint_assay_url'))}
        self.assertEqual(len(contexts), 25)
        for number in range(6, 20):
            source_id = f'BATTER_S1_{number:03d}'
            row = {'source_id': source_id, 'assay': 'Term-seq / dRNA-seq / SMRT-Cappable-seq'}
            self.assertEqual(build_site._endpoint_assay(row, contexts), 'Term-seq')
            self.assertTrue(contexts[source_id]['endpoint_assay_url'].startswith('https://'))
        self.assertEqual(contexts['BATTER_S1_002']['endpoint_assay'], 'Term-seq')
        self.assertEqual(contexts['BATTER_S1_020']['endpoint_assay'], 'Nanopore native RNA-seq')
        self.assertEqual(contexts['BATTER_S1_021']['endpoint_assay'], '3′ RNA-seq (modified from Term-seq)')
        self.assertEqual(contexts['BATTER_S1_022']['endpoint_assay'], 'Term-seq')
        # Direct callers without the display registry retain their original contract.
        self.assertEqual(build_site._endpoint_assay({'source_id': 'OTHER', 'assay': 'Rend-seq'}, {}), 'Rend-seq')

    def test_worker_shell_never_embeds_release_metadata(self) -> None:
        # Worker pages need only an identity and browser entry point, not a TSV.
        html = build_site.genome_content({'assembly': 'GCF_000009765.2'}, {}, {}, 'assemblies/test.config.json', d1_metadata=True)
        self.assertIn('data-live-experimental', html)
        self.assertIn('data-study-cards', html)
        self.assertIn('data-retry-studies', html)
        self.assertNotIn('data-package-file', html)
        self.assertNotIn('Term-seq / dRNA-seq', html)
        self.assertNotIn('huggingface.co', html)

    def test_genome_counts_distinguish_missing_data_from_zero_and_exclude_windows(self) -> None:
        empty = build_site.genome_summary()
        self.assertEqual(empty.count('Not available</strong>'), 3)
        self.assertNotIn('>0</strong>', empty)
        computational = ['test', '', '', '', '', 11, 105, 5, 50, '', 0]
        content = build_site.genome_summary(2848, 2, computational)
        self.assertIn('data-experimental-count class="">2,848</strong>', content)
        self.assertIn('data-prediction-count class="">0</strong>', content)
        self.assertIn('data-training-count class="">16</strong>', content)
        self.assertIn('OTU 11 · Rfam 5', content)
        self.assertNotIn('155', content)
        self.assertNotIn('without deduplicating shared sites', content)

    def test_home_phyla_deduplicate_assemblies_and_keep_unclassified(self) -> None:
        records = [[f"GCF_{i}", *([""] * 10), f"p__Group{i}"] for i in range(10)]
        records += [["GCF_UNKNOWN", *([""] * 10), "d__Bacteria;p__"]]
        chart = build_batter_browser.phylum_content(records, {"GCF_0": "Group1", "GCF_EXPERIMENT": "Group1"})
        self.assertIn('11 genomes with recorded phylum', chart)
        self.assertIn('phylum=Group1', chart)
        self.assertIn('<strong>3</strong>', chart)
        self.assertEqual(chart.count('class="home-phylum-row"'), 9)
        self.assertIn('<span>Other phyla</span>', chart)
        self.assertNotIn('phylum=Other', chart)
        self.assertEqual(sum(int(value.replace(',', '')) for value in re.findall(r'<strong>([\d,]+)</strong>', chart)), 11)
        self.assertNotIn('Unclassified', chart)
        self.assertNotIn('phylum=Unclassified', chart)
        self.assertIn('width:100.00%', chart)
        small_chart = build_batter_browser.phylum_content(records[:3], {})
        self.assertNotIn('<span>Other phyla</span>', small_chart)
        self.assertEqual(sum(int(value) for value in re.findall(r'<strong>(\d+)</strong>', small_chart)), 3)

    def test_taxonomy_requires_an_entry_for_each_genome(self) -> None:
        with temporary_directory() as temp:
            taxonomy = temp / "taxonomy.tsv"
            taxonomy.write_text("assembly\tphylum\tgenus\n", encoding="utf-8")
            with self.assertRaisesRegex(build_site.SiteBuildError, "missing assemblies"):
                build_site.load_genome_taxonomy(
                    taxonomy, [{"assembly": "GCF_000012525.1"}],
                )

    def test_browser_tracks_are_source_filtered_and_reference_ids_are_mapped(self) -> None:
        with temporary_directory() as temp:
            release_root, _rows = create_release(temp / "release")
            original = release_root / "genomes/GCF_000012525.1/studies/PMID_42148773/endpoints.gff3.gz"
            original_hash = sha256(original)
            output_root = temp / "browser-objects"
            rows = build_site.materialize_browser_tracks(release_root, output_root)
            self.assertEqual(len(rows), 2)
            first = output_root / "v0.4.0/tracks/BTED_EXT_2026_102/endpoints.gff3"
            second = output_root / "v0.4.0/tracks/BTED_EXT_2026_103/endpoints.gff3"
            first_lines = first.read_text(encoding="utf-8").splitlines()
            second_lines = second.read_text(encoding="utf-8").splitlines()
            first_features = [line for line in first_lines if line and not line.startswith("#")]
            second_features = [line for line in second_lines if line and not line.startswith("#")]
            self.assertEqual(len(first_features), 2)
            self.assertEqual(len(second_features), 1)
            self.assertTrue(all(line.split("\t")[1] == "BTED_EXT_2026_102" for line in first_features))
            self.assertTrue(all(line.split("\t")[1] == "BTED_EXT_2026_103" for line in second_features))
            self.assertTrue(all(line.split("\t")[0] == "NC_007604.1" for line in first_features + second_features))
            self.assertIn("ID=A1;score=3.5", first_features[0])
            snapshot = json.loads((output_root / "endpoint-counts.json").read_text(encoding="utf-8"))
            self.assertEqual(snapshot["schema_version"], 1)
            self.assertEqual(snapshot["release_version"], "v0.4.0")
            for source_id, count in (("BTED_EXT_2026_102", 2), ("BTED_EXT_2026_103", 1)):
                entry = snapshot["sources"][source_id]
                self.assertEqual(entry["record_count"], count)
                self.assertEqual(entry["contig_counts"], {"NC_007604.1": count})
                self.assertEqual(entry["sha256"], original_hash)
                self.assertEqual(entry["byte_size"], original.stat().st_size)
                self.assertEqual(entry["logical_path"], original.relative_to(release_root).as_posix())
            self.assertEqual(sha256(original), original_hash)

    def test_materializer_rejects_metadata_count_mismatch(self) -> None:
        with temporary_directory() as temp:
            release_root, _rows = create_release(temp / "release", mismatched_count=True)
            with self.assertRaisesRegex(build_site.SiteBuildError, "expected 3"):
                build_site.materialize_browser_tracks(release_root, temp / "browser-objects")


class InformationPageTests(unittest.TestCase):
    def test_site_markers_pair_flags_only_with_experimental_tracks(self):
        for experimental in (True, False):
            legend = build_site.site_marker_legend(experimental)
            for label in ("Primary", "Non-primary", "Unclassified"):
                self.assertIn(f">{label}</span>", legend)
            self.assertEqual(legend.count("data-unclassified-marker hidden"), 1)
            self.assertEqual(legend.count("<svg"), 6 if experimental else 3)
            self.assertEqual(legend.count("<circle"), 2 if experimental else 1)
            self.assertEqual(legend.count('fill="none"'), 4 if experimental else 2)


    def test_contact_navigation_can_be_enabled_with_the_page(self):
        with patch.object(build_site, 'CONTACT_ENABLED', True):
            html = build_site.page('Contact', build_site.contact_content(), current='contact')
        self.assertIn('href="contact.html" aria-current="page"', html)
        self.assertEqual(html.count('href="contact.html"'), 2)

    def test_collection_metrics_keep_three_truthful_slots(self):
        expected = {
            'experimental': ('experimental-count', 'prediction-count', 'publication-count'),
            'gtdb': ('prediction-count', 'genome-bases', 'genome-contigs'),
            'gem': ('prediction-count', 'training-count', 'genome-bases'),
        }
        for collection, fields in expected.items():
            with self.subTest(collection=collection):
                html = build_site.genome_summary(collection=collection, loading=True)
                self.assertEqual(html.count('<strong '), 3)
                for field in fields:
                    self.assertIn(f'data-{field}', html)
                self.assertNotIn('Loading', html)
                self.assertNotIn('>0</strong>', html)
                self.assertIn('aria-busy="true"', html)

    def test_contact_enables_email_only_from_explicit_configuration(self):
        config = json.loads((ROOT / 'site/config/lab-resources.json').read_text(encoding='utf-8'))
        config['lab']['email'] = 'support@example.org'
        with patch.object(Path, 'read_text', return_value=json.dumps(config)):
            html = build_site.contact_content()
        self.assertIn('data-copy-target="contact-email"', html)
        self.assertIn('href="mailto:support@example.org?subject=BTED%20dataset%20submission"', html)
        self.assertIn('href="mailto:support@example.org"', html)


if __name__ == "__main__":
    unittest.main()
