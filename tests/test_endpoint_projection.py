import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import project_endpoints as projection


class EndpointProjectionTests(unittest.TestCase):
    def test_circular_context_strands_and_unique_hits(self):
        self.assertEqual(projection.window("ACGT", 0, "+", 2), "GTACG")
        self.assertEqual(projection.window("ACGT", 0, "-", 2), "CGTAC")
        self.assertEqual(projection.exact_hits("AAA", {"ref": "AAACCC"}), {("ref", 1, "+")})
        self.assertEqual(len(projection.exact_hits("AAA", {"ref": "AAATTT"})), 2)

    def test_explicit_input_root_and_output_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            inputs, output, tools = root / "source", root / "output", root / "tools"
            (inputs / "inputs").mkdir(parents=True)
            pair = {"source": "GCF_TEST.1", "target": "GCF_TEST.2"}
            (inputs / "inputs/manifest.json").write_text(json.dumps({"pairs": [pair]}))

            def convert(selected, manifest):
                self.assertEqual(projection.INPUT_ROOT, inputs.resolve())
                self.assertEqual(projection.TOOLS, tools.resolve())
                destination = projection.ROOT / "results/GCF_TEST.1_to_GCF_TEST.2"
                destination.mkdir()
                projection.save(destination / "summary.json", {
                    "source_records": 2, "status_counts": {"accepted": 1, "multiple_targets": 1}})

            with patch.object(projection, "convert_pair", side_effect=convert), \
                    patch.object(projection, "tool_selfcheck") as selfcheck:
                projection.main(["--input-root", str(inputs), "--output-dir", str(output),
                                 "--tools-dir", str(tools)])
            selfcheck.assert_called_once_with()
            summary = json.loads((output / "results/summary.json").read_text())
            self.assertEqual((summary["total_records"], summary["accepted_records"]), (2, 1))
            self.assertFalse((inputs / "results").exists())
