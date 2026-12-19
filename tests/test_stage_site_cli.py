import contextlib
import io
import os
import re
import sys
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import stage_site


class StageSiteCliTests(unittest.TestCase):
    def test_release_notes_hide_examples_and_keep_local_source(self):
        source = stage_site.REPO_ROOT / "site/data-notes.html"
        original = source.read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "data-notes.html").write_text(original, encoding="utf-8")
            stage_site.hide_unpublished_examples(root)
            result = (root / "data-notes.html").read_text(encoding="utf-8")
        self.assertNotIn('id="examples"', result)
        self.assertNotIn('href="#examples"', result)
        self.assertNotIn('href="assets/examples.json"', result)
        self.assertEqual(re.findall(r'<h2>(\d+)\.', result), list('123456'))
        self.assertIn('<h2>5. Downloads</h2>', result)
        self.assertIn('<h2>6. Citation</h2>', result)
        self.assertEqual(result.count('class="citation-block"'), 2)
        ids = re.findall(r'\bid="([^"]+)"', result)
        for anchor in re.findall(r'href="#([^"]+)"', result):
            self.assertIn(anchor, ids)
        self.assertEqual(source.read_text(encoding="utf-8"), original)
        self.assertIn('id="examples"', original)
        self.assertIn('href="#examples"', original)

    def test_published_build_rejects_mixed_release_inputs(self):
        for flag in ("--release-root", "--hf-data-base-url", "--browser-assets-manifest", "--browser-objects-root"):
            with self.subTest(flag=flag), patch.object(sys, "argv", ["stage_site.py", "--published", flag, "other"]), \
                    patch.object(stage_site, "stage_published") as build, \
                    contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
                stage_site.main()
            self.assertEqual(error.exception.code, 2)
            build.assert_not_called()

    def test_retired_website_version_is_rejected_before_build(self):
        with patch.object(sys, "argv", ["stage_site.py", "--mode", "worker", "--jbrowse-dir", "unused",
                                        "--data-version", "v0.3.0"]), \
                patch.object(stage_site, "assemble") as build, \
                contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
            stage_site.main()
        self.assertEqual(error.exception.code, 2)
        build.assert_not_called()

    def test_sequence_patch_updates_dialog_menu_and_cached_runtime(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            js = root / "static/js"
            js.mkdir(parents=True)
            (root / "index.html").write_text('<script src="static/js/main.12345678.js"></script>', encoding="utf-8")
            (js / "main.12345678.js").write_text('7496:"d655fb24",8948:"1785b730",1578:"93965b43"', encoding="utf-8")
            (js / "8948.1785b730.chunk.js").write_text(
                'hasCDS:d,hasExonOrCDS:u;children:["gene"===n.type?(0,b.jsx)(o.A,{children:"Note: inspect subfeature sequences for protein/CDS computations"}):null,sequence]',
                encoding="utf-8")
            (js / "1578.93965b43.chunk.js").write_text(
                'y=t.view?.assemblyNames?.[0],{sequence:k,error:R}=fetch({feature:new g.A(l),upDownBp:w,forceLoad:S})', encoding="utf-8")
            (js / "7496.d655fb24.chunk.js").write_text(
                '["Show feature sequence",(0,y.jsx)(h.A,{onClick:()=>{(0,p.getSession)(e).queueDialog(e=>[S,{handleClose:e}])},children:(0,y.jsx)(x.A,{})}),elements]', encoding="utf-8")
            stage_site.patch_sequence_details(js)
            self.assertEqual((js / "7496.bted-sequence-v3.chunk.js").read_text(), '["Show feature sequence",elements]')
            self.assertEqual((js / "8948.bted-sequence-v3.chunk.js").read_text(), 'hasCDS:d,hasExon:u;children:[sequence]')
            dialog = (js / "1578.bted-sequence-v3.chunk.js").read_text()
            self.assertIn('useMemo)(()=>new g.A(l),[l])', dialog)
            self.assertIn('feature:btedFeature', dialog)
            runtime = (js / "main.bted-sequence-v3.js").read_text()
            self.assertIn('7496:"bted-sequence-v3",8948:"bted-sequence-v3",1578:"bted-sequence-v3"', runtime)
            self.assertIn('main.bted-sequence-v3.js', (root / "index.html").read_text())
            self.assertFalse((js / "main.12345678.js").exists())
            (js / "7496.d655fb24.chunk.js").write_text('changed upstream code')
            with self.assertRaisesRegex(stage_site.StageError, "sequence patch no longer matches"):
                stage_site.patch_sequence_details(js)

    def test_build_failure_is_actionable_locally_and_in_github(self):
        for github, expected in (("", "FAIL  missing package 100%\ncheck path"),
                                 ("true", "::error::missing package 100%25%0Acheck path")):
            with self.subTest(github=github), \
                    patch.dict(os.environ, {"GITHUB_ACTIONS": github}), \
                    patch.object(sys, "argv", ["stage_site.py", "--mode", "worker", "--jbrowse-dir", "unused"]), \
                    patch.object(stage_site, "assemble", side_effect=stage_site.StageError("missing package 100%\ncheck path")), \
                    contextlib.redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(stage_site.main(), 1)
                self.assertEqual(stderr.getvalue(), expected + "\n")

    def test_config_validation_matches_deployed_endpoint_category(self):
        endpoint = {"trackId": "bted_v04_endpoint", "type": "FeatureTrack",
                    "category": ["Experimental transcript 3′ ends", "PMID 123"]}
        signals = [{"trackId": f"signal-{i}", "type": "MultiQuantitativeTrack",
                    "name": "experimental signal", "metadata": {"btedMirroredSignal": True},
                    "adapter": {"subadapters": [
                        {"source": "plus", "color": stage_site.PLUS_STRAND_COLOR},
                        {"source": "minus", "color": stage_site.MINUS_STRAND_COLOR}]}}
                   for i in range(4)]
        config = {"assemblies": [{"sequence": {"trackId": "reference"}}],
                  "tracks": [endpoint, *signals],
                  "defaultSession": {"views": [{"tracks": [
                      {"configuration": track_id} for track_id in
                      ["reference", endpoint["trackId"], *(t["trackId"] for t in signals)]]}]}}
        catalog = {"assemblies": {"GCF_TEST": {"config": "test.config.json"}}}
        with patch.object(stage_site, "_read_config", return_value=config), \
                patch.object(stage_site, "signal_assets", return_value={f"signal-{i}": {} for i in range(8)}):
            stage_site.validate_v04_jbrowse_configs(Path("unused"), {}, catalog, 1)
            endpoint["category"] = ["Uncategorized"]
            with self.assertRaisesRegex(stage_site.StageError, "not clearly categorized"):
                stage_site.validate_v04_jbrowse_configs(Path("unused"), {}, catalog, 1)
