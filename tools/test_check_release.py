import unittest
import check_release


class ReleaseTest(unittest.TestCase):
    def test_manifest_and_lockfile_versions_agree(self):
        values = check_release.versions()
        self.assertEqual(len(values), 6)
        version = check_release.verify(values)
        self.assertEqual(check_release.verify(values, 'v' + version), version)
        for field in values:
            with self.subTest(field=field), self.assertRaises(ValueError):
                check_release.verify({**values, field: version + '-wrong'})

    def test_release_tags(self):
        values = {'package.json': '1.2.3-rc.1'}
        self.assertEqual(check_release.verify(values, 'v1.2.3-rc.1'), values['package.json'])
        for tag in ['1.2.3-rc.1', 'v1.2.3', 'v1.2.3-RC.1', 'v0.1.2', '']:
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                check_release.verify(values, tag)


if __name__ == '__main__':
    unittest.main()
