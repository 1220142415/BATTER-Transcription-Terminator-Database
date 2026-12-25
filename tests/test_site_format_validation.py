from __future__ import annotations

import importlib.util
import contextlib
import io
import json
import shutil
import sys
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location(
    "bted_validate_site", ROOT / "scripts/validate-site.py"
)
assert SPEC is not None and SPEC.loader is not None
validate_site = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = validate_site
SPEC.loader.exec_module(validate_site)


class SiteFormatValidationTests(unittest.TestCase):
    def test_collection_deep_links_require_the_shared_shell(self) -> None:
        site = ROOT / "tmp" / f"validate-collection-links-{uuid.uuid4().hex}"
        (site / "experimental").mkdir(parents=True)
        try:
            page = site / "index.html"
            page.write_text('<a href="experimental/GCF_000009045.1?view=1">Example</a>', encoding="utf-8")
            problems = []
            validate_site.check_links(page, site, "index.html", problems)
            self.assertEqual(len(problems), 1)
            (site / "experimental/genome.html").write_text("shell", encoding="utf-8")
            problems = []
            validate_site.check_links(page, site, "index.html", problems)
            self.assertEqual(problems, [])
            page.write_text('<a href="experimental/no/such/file">Broken</a>', encoding="utf-8")
            problems = []
            validate_site.check_links(page, site, "index.html", problems)
            self.assertEqual(len(problems), 1)
            (site / "data-notes.html").write_text("notes", encoding="utf-8")
            (site / "experimental.html").write_text("dir", encoding="utf-8")
            page.write_text('<a href="./">Home</a><a href="data-notes#downloads">Notes</a><a href="experimental">Exp</a><a href="experimental/GCF_000009045.1?view=1">Detail</a>', encoding="utf-8")
            problems = []
            validate_site.check_links(page, site, "index.html", problems)
            self.assertEqual(problems, [])
            page.write_text('<a href="missing-page">Broken</a>', encoding="utf-8")
            problems = []
            validate_site.check_links(page, site, "index.html", problems)
            self.assertEqual(len(problems), 1)
        finally:
            shutil.rmtree(site)

    def test_large_recovery_registry_uses_metadata_limit_only(self) -> None:
        test_root = ROOT / 'tmp'
        test_root.mkdir(exist_ok=True)
        site = test_root / f'validate-recovery-size-{uuid.uuid4().hex}'
        (site / 'assets').mkdir(parents=True)
        try:
            for name in ('batter-browser.json', 'genome-browsers.json', 'other.json'):
                (site / 'assets' / name).write_text(json.dumps({'padding': 'x' * 1500}), encoding='utf8')
            with patch.object(sys, 'argv', ['validate-site.py', str(site)]), \
                    patch.object(validate_site, 'MAX_FILE_BYTES', 1024), \
                    patch.object(validate_site, 'MAX_DOWNLOAD_FILE_BYTES', 2048), \
                    contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(validate_site.main(), 1)
            text = output.getvalue()
            self.assertIn('assets/other.json file too large', text)
            self.assertNotIn('assets/batter-browser.json file too large', text)
            self.assertNotIn('assets/genome-browsers.json file too large', text)
        finally:
            shutil.rmtree(site)

    def test_pinned_hf_base_url_in_release_manifest_is_accepted(self) -> None:
        commit = "0123456789abcdef0123456789abcdef01234567"
        base = f"https://huggingface.co/datasets/liurulong/terminator/resolve/{commit}/v0.3.0"
        test_root = ROOT / "tmp"
        test_root.mkdir(exist_ok=True)
        site = test_root / f"validate-hf-release-{uuid.uuid4().hex}"
        site.mkdir()
        try:
            assets = site / "assets"
            assets.mkdir()
            (assets / "data-release.json").write_text(json.dumps({
                "releaseVersion": "v0.3.0",
                "baseUrl": base,
                "revision": commit,
            }), encoding="utf-8")
            problems: list[str] = []

            validate_site.validate_fixed_hf_release(site, problems)
        finally:
            shutil.rmtree(site)

        self.assertEqual(problems, [])

    def test_relocated_hf_v03_base_url_in_release_manifest_is_accepted(self) -> None:
        commit = "abcdef0123456789abcdef0123456789abcdef01"
        base = f"https://huggingface.co/datasets/other-org/BTED/resolve/{commit}/v0.3.0"
        test_root = ROOT / "tmp"
        test_root.mkdir(exist_ok=True)
        site = test_root / f"validate-hf-relocated-{uuid.uuid4().hex}"
        (site / "assets").mkdir(parents=True)
        try:
            (site / "assets/data-release.json").write_text(json.dumps({
                "releaseVersion": "v0.3.0",
                "baseUrl": base,
                "revision": commit,
            }), encoding="utf-8")
            problems: list[str] = []
            validate_site.validate_fixed_hf_release(site, problems)
        finally:
            shutil.rmtree(site)
        self.assertEqual(problems, [])

    def test_validate_experimental_storage_checks_revision_and_overrides(self) -> None:
        commit = "a" * 40
        other = "b" * 40
        test_root = ROOT / "tmp"
        test_root.mkdir(exist_ok=True)
        site = test_root / f"validate-exp-storage-{uuid.uuid4().hex}"
        (site / "assets").mkdir(parents=True)
        storage_path = site / "assets/experimental-storage.json"
        valid_entry = {
            "path": "experimental/GCF_000005845.2/reference/reference.fa.gz",
            "sha256": "c" * 64,
            "byte_size": 123,
        }
        try:
            storage_path.write_text(json.dumps({
                "revision": commit,
                "files": {"genomes/experimental-only/GCF_000005845.2/reference/reference.fa.gz": valid_entry},
            }), encoding="utf-8")
            problems: list[str] = []
            validate_site.validate_experimental_storage(site, problems, expected_revision=commit)
            self.assertEqual(problems, [])

            problems = []
            validate_site.validate_experimental_storage(site, problems, expected_revision=other)
            self.assertTrue(any("does not match expected" in p for p in problems))

            storage_path.write_text(json.dumps({
                "revision": commit,
                "files": {"experimental/GCF_000005845.2/reference/reference.fa.gz": {**valid_entry, "revision": other}},
            }), encoding="utf-8")
            problems = []
            validate_site.validate_experimental_storage(site, problems, expected_revision=commit)
            self.assertTrue(any("per-file revision override" in p for p in problems))
        finally:
            shutil.rmtree(site)

    def test_only_canonical_versioned_v03_download_tables_are_allowed(self) -> None:
        canonical = {
            "studies/PMID_31594819/endpoints.gff3.gz": ".gff3.gz",
            "studies/PMID_31594819/gene_associations.tsv.gz": ".tsv.gz",
            "studies/PMID_37402717/condition_observations.tsv.gz": ".tsv.gz",
        }
        for name, compound_suffix in canonical.items():
            with self.subTest(name=name):
                self.assertTrue(validate_site.is_allowed_download_file(
                    f"downloads/v0.3.0/{name}", ".gz", compound_suffix
                ))

        self.assertTrue(validate_site.is_allowed_download_file(
            "downloads/v0.3.0/studies/PMID_31594819/metadata.tsv", ".tsv", ".tsv"
        ))
        for rel, compound_suffix in (
            ("downloads/v0.3.0/endpoints.gff3.gz", ".gff3.gz"),
            ("downloads/v0.3.0/sources.tsv", ".tsv"),
            ("downloads/gene_associations.tsv.gz", ".tsv.gz"),
            ("downloads/v0.2.0/gene_associations.tsv.gz", ".tsv.gz"),
            ("downloads/v0.3.0/other.tsv.gz", ".tsv.gz"),
            ("downloads/v0.3.0/endpoints.tsv", ".tsv"),
            ("downloads/v0.3.0/annotations.jsonl.gz", ".jsonl.gz"),
        ):
            with self.subTest(rel=rel):
                self.assertFalse(validate_site.is_allowed_download_file(
                    rel, ".gz" if rel.endswith(".gz") else ".tsv", compound_suffix
                ))

    def test_assembly_zip_allows_only_gff3_and_metadata(self) -> None:
        self.assertEqual(
            validate_site.check_assembly_zip_members(
                ["GCF_000012525.1/studies/PMID_42148773/endpoints.gff3.gz", "GCF_000012525.1/metadata.tsv"], "assembly.zip"
            ),
            [],
        )

    def test_metadata_only_assembly_zip_is_allowed(self) -> None:
        self.assertEqual(
            validate_site.check_assembly_zip_members(["GCF_000005845.2/metadata.tsv"]), []
        )

    def test_assembly_zip_rejects_bed_and_other_exports(self) -> None:
        issues = validate_site.check_assembly_zip_members(
            ["endpoints.bed", "endpoints.tsv", "metadata.tsv", "metadata.json"], "assembly.zip"
        )
        self.assertEqual(len(issues), 1)
        self.assertIn("endpoints.bed", issues[0])
        self.assertIn("metadata.json", issues[0])


if __name__ == "__main__":
    unittest.main()
