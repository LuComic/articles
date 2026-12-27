"""Offline checks for the pipeline runners."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import run_loop
import run_pipeline


class RunnerTests(unittest.TestCase):
    def test_export_includes_current_errors(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shared = root / "shared"
            files = {
                "SOURCES_FILE": root / "public_sector_sources.json",
                "URLS_FILE": root / "news_urls.json",
                "ERRORS_FILE": root / "errors.json",
            }
            for path in files.values():
                path.write_text('[{"status": 503}]')
            with patch.multiple(run_loop, SHARED_DIR=shared, **files):
                run_loop._export_outputs()
                for path in files.values():
                    self.assertEqual((shared / path.name).read_bytes(), path.read_bytes())
                files["ERRORS_FILE"].write_text("[]")
                run_loop._export_outputs()
                self.assertEqual((shared / "errors.json").read_text(), "[]")

    def test_route_timeout_forwarded_to_extraction_only(self):
        with (
            patch.object(sys, "argv", ["pipeline", "--route-timeout", "12"]),
            patch.object(Path, "exists", return_value=True),
            patch.object(run_pipeline, "run") as run,
        ):
            self.assertEqual(run_pipeline.main(), 0)
        source, extraction = [call.args[0] for call in run.call_args_list]
        self.assertNotIn("--route-timeout", source)
        self.assertEqual(extraction[extraction.index("--route-timeout") + 1], "12")
