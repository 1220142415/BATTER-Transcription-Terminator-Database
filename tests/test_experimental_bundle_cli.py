from __future__ import annotations

import contextlib
import io
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import prepare_experimental_bundle as cli


class ExperimentalBundleCliTests(unittest.TestCase):
    def test_materialize_routes_current_inputs_and_checks_the_result(self):
        verified = SimpleNamespace(release_version="v0.4.0", table_counts={"endpoints": 2})
        with patch.object(cli, "materialize_v04_d1", return_value={"asset_origin": {"asset_origin_status": "planned"}}) as build, \
                patch.object(cli, "verify_bundle", return_value=verified) as verify, \
                contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(cli.main(["materialize", "--output-dir", "example-output"]), 0)
        self.assertEqual(build.call_args.kwargs["release_root"], "data/public/v0.4.0")
        self.assertFalse(build.call_args.kwargs["origin_verified"])
        verify.assert_called_once_with("example-output")
        self.assertEqual(json.loads(output.getvalue())["table_counts"], {"endpoints": 2})

    def test_failed_bundle_verification_returns_failure(self):
        with patch.object(cli, "verify_bundle", side_effect=cli.BundleVerificationError("incomplete bundle")), \
                contextlib.redirect_stderr(io.StringIO()) as errors:
            self.assertEqual(cli.main(["verify-bundle", "--bundle-dir", "example-output"]), 1)
        self.assertFalse(json.loads(errors.getvalue())["ok"])
