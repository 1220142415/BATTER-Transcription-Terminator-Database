from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import check_markdown_links
from inventory_submission_code import inventory, write_index


class SubmissionInventoryTests(unittest.TestCase):
    def test_local_code_is_indexed_without_running_scripts_or_reading_data(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            names = ["scripts/build.py", "_workspace/outputs/current/analyze.py",
                     "_workspace/outputs/current/job.sbatch", "_workspace/outputs/current/data.tsv",
                     "_workspace/outputs/current/_deps/library.py",
                     "_workspace/outputs/current/before/old.py",
                     "_workspace/outputs/current/worker-dry-run/worker.js"]
            for name in names:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"raise RuntimeError('must not execute')\xff")
            result = inventory(root, [names[0]])
            self.assertEqual({row["path"] for row in result["files"]}, set(names[:3]))
            self.assertEqual(result["counts"], {"repository": 1, "local": 2})
            self.assertEqual(len(result["excluded_subtrees"]), 3)
            output = root / "_workspace/outputs/submission"
            write_index(result, output, root)
            self.assertEqual(json.loads((output / "code-inventory.json").read_text()), result)
            with patch.object(check_markdown_links, "ROOT", root):
                self.assertEqual(check_markdown_links.check_file(output / "CODE_INDEX.md"), [])

    def test_markdown_scope_includes_new_repository_docs(self):
        with patch.object(check_markdown_links, "tracked_files",
                          return_value=["README.md", "docs/new.md", "scripts/build.py"]):
            self.assertCountEqual(check_markdown_links.markdown_files(),
                             [check_markdown_links.ROOT / "README.md",
                              check_markdown_links.ROOT / "docs/new.md"])


if __name__ == "__main__":
    unittest.main()
