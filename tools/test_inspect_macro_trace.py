import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location('inspect_macro_trace', pathlib.Path(__file__).with_name('inspect_macro_trace.py'))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def report(code, count=0):
    data = bytearray(65)
    data[1:3] = bytes([4, code])
    data[9] = count
    return data


def request(handle, data, at='t'):
    return {'event': 'request', 'api': 'DeviceIoControl', 'code': mod.SET_FEATURE,
            'handle': handle, 'data': data.hex(' '), 'at': at}


class TraceAnalysisTests(unittest.TestCase):
    def test_only_opened_mi02_and_declared_data_is_not_misclassified(self):
        events = [
            {'event': 'open', 'interface': 'MI_02', 'handle': 'h'},
            {'event': 'open', 'interface': 'MI_01', 'handle': 'other'},
            request('other', report(0x19)),
            request('h', report(0x19)),
            request('h', report(0x15, 2)),
            # This data block happens to begin with command-shaped bytes.
            request('h', report(0x19)),
            request('h', bytearray(65)),
            request('h', report(0x02)),
            request('h', report(0x11, 1)),
            request('h', bytearray(65)),
            request('h', report(0x27, 1)),
        ]
        output = mod.analyze(events)
        self.assertEqual(output['macro_command_count'], 2)
        self.assertEqual([e['event'] for e in output['timeline']],
                         ['command', 'command', 'data_block', 'data_block', 'command',
                          'command', 'data_block', 'command'])
        self.assertNotIn('data', output['timeline'][2])
        self.assertEqual(output['incomplete_data'][0]['group'], 'fn')
        self.assertEqual(output['incomplete_data'][0]['remaining'], 1)
        self.assertIn('data', mod.analyze(events, include_data=True)['timeline'][2])

    def test_ioctl_reply_deduplicated_and_status_recorded_without_interpretation(self):
        cmd = report(0x19)
        ack = report(0x19)
        ack[4:7] = bytes([1, 0x12, 0x34])
        records = [
            {'event': 'open', 'interface': 'MI_02', 'handle': 'h'},
            request('h', cmd),
            {'event': 'result', 'api': 'DeviceIoControl', 'code': mod.SET_FEATURE, 'handle': 'h', 'ok': 1},
            {'event': 'request', 'api': 'DeviceIoControl', 'code': mod.GET_FEATURE, 'handle': 'h', 'data': cmd.hex(' ')},
            {'event': 'result', 'api': 'DeviceIoControl', 'code': mod.GET_FEATURE, 'handle': 'h', 'ok': 1, 'data': ack.hex(' ')},
            {'event': 'result', 'api': 'GetOverlappedResult', 'code': mod.GET_FEATURE, 'handle': 'h', 'ok': 1, 'data': ack.hex(' ')},
        ]
        out = mod.analyze(records)
        self.assertEqual(len(out['timeline']), 2)
        self.assertEqual(out['timeline'][0]['set_api_ok'], 1)
        self.assertEqual(out['timeline'][1]['status'], 1)
        self.assertEqual(out['timeline'][1]['response_bytes_5_6'], '12 34')

    def test_unlabeled_capture_requires_explicit_handle(self):
        records = [request('h', report(0x19))]
        with self.assertRaises(ValueError):
            mod.analyze(records)
        self.assertEqual(mod.analyze(records, ['h'])['macro_command_count'], 1)

    def test_lighting_data_cannot_be_misread_as_a_macro_selector(self):
        records = [
            {'event': 'open', 'interface': 'MI_02', 'handle': 'h'},
            request('h', report(0x13, 1)),
            request('h', report(0x15, 3)),
            request('h', report(0x02)),
        ]
        out = mod.analyze(records)
        self.assertEqual(out['macro_command_count'], 0)
        self.assertEqual(out['timeline'][1]['event'], 'data_block')
        self.assertEqual(out['timeline'][1]['group'], 'lighting')

    def test_mixed_set_wrapper_and_ioctl_get(self):
        cmd = report(0x19)
        ack = report(0x19)
        ack[4] = 1
        records = [
            {'event': 'open', 'interface': 'MI_02', 'handle': 'h'},
            {'event': 'request', 'api': 'HidD_SetFeature', 'handle': 'h', 'data': cmd.hex(' ')},
            {'event': 'result', 'api': 'HidD_SetFeature', 'handle': 'h', 'ok': 1},
            {'event': 'request', 'api': 'DeviceIoControl', 'code': mod.GET_FEATURE, 'handle': 'h', 'data': cmd.hex(' ')},
            {'event': 'result', 'api': 'DeviceIoControl', 'code': mod.GET_FEATURE, 'handle': 'h', 'ok': 1, 'data': ack.hex(' ')},
        ]
        out = mod.analyze(records)
        self.assertEqual(out['macro_command_count'], 1)
        self.assertEqual([e['event'] for e in out['timeline']], ['command', 'reply'])


if __name__ == '__main__':
    unittest.main()
