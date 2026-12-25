"""Coverage regressions must fail before any release can be staged."""
from copy import deepcopy
import unittest

import run
import rust


class GateTest(unittest.TestCase):
    def setUp(self):
        self.limits = {name: {'lines': 90} for name in ('frontend', 'rust', 'node', 'python')}
        self.limits['frontend']['branches'] = 80
        self.limits['critical'] = {'src/device.js': 95}
        self.files = {file: {'lines': {'covered': 95, 'total': 100}}
                      for file in ('src/device.js', 'src/main.js', 'tools/tested.py',
                                   'tools/server.cjs', 'src-tauri/src/lib.rs')}
        for name in ('src/device.js', 'src/main.js'):
            self.files[name]['branches'] = {'covered': 80, 'total': 100}

    def test_boundary_and_critical_file_gate(self):
        self.assertEqual(run.check(self.files, self.limits)[1], [])
        self.files['src/device.js']['lines']['covered'] = 94
        failures = run.check(self.files, self.limits)[1]
        self.assertEqual(len(failures), 1)
        self.assertIn('src/device.js', failures[0])

    def test_below_threshold_and_missing_data_fail(self):
        for path, field, value in [('src/main.js', 'branches', {'covered': 79, 'total': 100}),
                                   ('tools/server.cjs', 'lines', {'covered': 0, 'total': 0}),
                                   ('src-tauri/src/lib.rs', 'lines', {'covered': 89999, 'total': 100000})]:
            files = deepcopy(self.files)
            files[path][field] = value
            self.assertTrue(run.check(files, self.limits)[1])
        del self.files['src/device.js']
        self.assertTrue(run.check(self.files, self.limits)[1])
        self.assertTrue(run.check({}, self.limits)[1])

    def test_production_counts_exclude_test_items_only(self):
        source = 'fn before() {}\n#[cfg(test)]\nmod tests {\n    fn dummy() {}\n}\nfn after() {}'
        self.assertEqual(rust.excluded_lines(source), {2, 3, 4, 5})


if __name__ == '__main__':
    unittest.main()
