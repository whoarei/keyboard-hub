"""Exercise the command-line entry points without touching real captures or icons."""
import contextlib
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
import generate_app_icon

TOOLS = Path(__file__).resolve().parent


def run_cli(filename, *args):
    out, err = io.StringIO(), io.StringIO()
    program = str(TOOLS / filename)
    code = 0
    with patch.object(sys, 'argv', [program, *map(str, args)]), \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            runpy.run_path(program, run_name='__main__')
        except SystemExit as stop:
            code = stop.code
    return code, out.getvalue(), err.getvalue()


class CliTests(unittest.TestCase):
    def test_trace_cli_handles_bad_files_and_hides_raw_payloads(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / '日志.jsonl'
            self.assertEqual(run_cli('inspect_macro_trace.py', file)[0], 1)
            file.write_text('{"payload":{}}\nnot-json\n', encoding='utf8')
            code, _, err = run_cli('inspect_macro_trace.py', file)
            self.assertEqual(code, 1)
            self.assertIn('第 2 行', err)
            request = bytearray(65)
            request[1:3] = [4, 0x15]
            request[9] = 1
            events = [{'event': 'request', 'handle': 'h', 'api': 'HidD_SetFeature',
                       'data': b.hex()} for b in (request, bytes(65))]
            file.write_text('\n'.join(json.dumps({'payload': e}) for e in events), encoding='utf8')
            self.assertEqual(run_cli('inspect_macro_trace.py', file)[0], 1)
            code, text, _ = run_cli('inspect_macro_trace.py', file, '--handle', 'h')
            self.assertEqual(code, 0)
            self.assertNotIn('data', json.loads(text)['timeline'][1])
            code, text, _ = run_cli('inspect_macro_trace.py', file, '--handle', 'h', '--include-data')
            self.assertEqual(code, 0)
            self.assertEqual(bytes.fromhex(json.loads(text)['timeline'][1]['data']), bytes(64))

    def test_release_cli_success_and_failure(self):
        version = json.loads((TOOLS.parent / 'package.json').read_text(encoding='utf8'))['version']
        code, text, _ = run_cli('check_release.py', '--tag', 'v' + version)
        self.assertEqual(code, 0)
        self.assertIn(version, text)
        code, _, err = run_cli('check_release.py', '--tag', 'invalid')
        self.assertEqual(code, 2)
        self.assertIn('Expected tag', err)

    def test_icon_outputs_are_isolated_and_include_all_sizes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'tools').mkdir()
            (root / 'src-tauri/icons').mkdir(parents=True)
            with contextlib.redirect_stdout(io.StringIO()):
                generate_app_icon.generate(root)
            with Image.open(root / 'src-tauri/icons/icon.ico') as icon:
                self.assertEqual(icon.ico.sizes(), {(n, n) for n in [16, 24, 32, 48, 64, 128, 256]})
            with Image.open(root / 'tools/keystudio-icon-preview.png') as preview:
                self.assertEqual(preview.mode, 'RGBA')
                self.assertEqual(preview.size, (256, 256))
                self.assertEqual(preview.getpixel((0, 0))[3], 0)


if __name__ == '__main__':
    unittest.main()
