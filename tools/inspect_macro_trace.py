"""Inspect an existing MI_02 Feature-only JSONL capture without opening a device.

By default payload bytes are omitted from the JSON output. Use --include-data
only when sharing macro and keymap content is intended. This is a trace reader,
not proof that absent or incomplete capture records imply no device writes.
"""
import argparse
import hashlib
import json
import pathlib
import sys

SET_FEATURE = 721297
GET_FEATURE = 721298
INTERESTING = {0x02, 0x11, 0x13, 0x15, 0x18, 0x19, 0x23, 0x27, 0xF0}
SELECTORS = {0x11: 'top', 0x13: 'lighting', 0x15: 'macro', 0x23: 'lighting', 0x27: 'fn'}


def packet(value):
    try:
        result = bytes.fromhex(value)
    except (TypeError, ValueError):
        return None
    return result if len(result) == 65 and result[0] == 0 else None


def command(data):
    if data is None or data[1] != 4:
        return None
    # Commands may have a block count in report byte 9. Data with other
    # nonzero bytes must not be mistaken for commands.
    if any(value for index, value in enumerate(data[3:], start=3) if index != 9):
        return None
    return data[2]


def scoped_records(records, explicit_handles):
    """Associate events with one open lifetime, even for recycled handle values."""
    # An explicit handle identifies a stream already open at capture start.
    active = {h: (h, 0) for h in explicit_handles if h is not None}
    handles = set(active)
    scoped = []
    for sequence, event in enumerate(records, 1):
        h = event.get('handle')
        if h is None:
            continue
        kind = event.get('event')
        if kind == 'open':
            active.pop(h, None)
            if str(event.get('interface', '')).upper() == 'MI_02':
                active[h] = (h, sequence)
                handles.add(h)
        elif ((kind == 'close' and event.get('ok', True)) or
              (kind == 'result' and event.get('api') == 'CloseHandle' and event.get('ok'))):
            active.pop(h, None)
        elif h in active:
            scoped.append((active[h], event))
    return handles, scoped


def analyze(records, explicit_handles=(), include_data=False):
    explicit_handles = set(explicit_handles)
    handles, scoped = scoped_records(records, explicit_handles)
    if not handles:
        raise ValueError('未找到 MI_02 打开事件；可用 --handle 显式指定已确认的 MI_02 句柄')
    # Wrapper and IOCTL events can coexist. Select the source independently
    # for each operation and each open lifetime to avoid double counting.
    ioctl = {(session, event.get('code')) for session, event in scoped
             if event.get('api') == 'DeviceIoControl'}
    states, last_set, pending_get = {}, {}, {}
    timeline = []
    macro_commands = 0
    for session, event in scoped:
        h = session[0]
        api, kind = event.get('api'), event.get('event')
        code = event.get('code')
        data = packet(event.get('data'))
        use_set_ioctl = (session, SET_FEATURE) in ioctl
        use_get_ioctl = (session, GET_FEATURE) in ioctl
        is_set = kind == 'request' and ((use_set_ioctl and api == 'DeviceIoControl' and code == SET_FEATURE)
                                       or (not use_set_ioctl and api == 'HidD_SetFeature'))
        if is_set and data is not None:
            state = states.get(session)
            entry = None
            if state and state['remaining'] > 0:
                state['remaining'] -= 1
                state['captured'] += 1
                block = data[1:]
                entry = {'event': 'data_block', 'group': state['group'], 'at': event.get('at'),
                         'handle': h, 'index': state['captured'] - 1,
                         'sha256': hashlib.sha256(block).hexdigest()}
                if include_data:
                    entry['data'] = block.hex(' ')
                if state['remaining'] == 0:
                    entry['final_marker'] = block[-2:].hex(' ')
            else:
                op = command(data)
                if op in INTERESTING:
                    entry = {'event': 'command', 'at': event.get('at'), 'handle': h,
                             'command': f'04 {op:02X}'}
                    if op in (0x19, 0x15):
                        macro_commands += 1
                    if op in SELECTORS:
                        state = {'group': SELECTORS[op], 'declared': data[9],
                                 'remaining': data[9], 'captured': 0}
                        states[session] = state
                        entry['declared_blocks'] = data[9]
            if entry is not None:
                timeline.append(entry)
            last_set[session] = entry
            continue
        is_set_result = kind == 'result' and ((use_set_ioctl and api == 'DeviceIoControl' and code == SET_FEATURE)
                                              or (not use_set_ioctl and api == 'HidD_SetFeature'))
        if is_set_result:
            entry = last_set.pop(session, None)
            if entry is not None:
                entry['set_api_ok'] = event.get('ok')
            continue
        if use_get_ioctl and api == 'DeviceIoControl' and kind == 'request' and code == GET_FEATURE:
            pending_get[session] = command(data)
            continue
        is_get_result = kind == 'result' and ((use_get_ioctl and api in ('DeviceIoControl', 'GetOverlappedResult')
                                               and code == GET_FEATURE)
                                              or (not use_get_ioctl and api == 'HidD_GetFeature'))
        if is_get_result and event.get('ok') and data is not None and data[1] == 4:
            op = data[2]
            expected = pending_get.get(session)
            if op in INTERESTING and (not use_get_ioctl or expected == op):
                entry = {'event': 'reply', 'at': event.get('at'), 'handle': h,
                         'command': f'04 {op:02X}', 'status': data[4],
                         'response_bytes_5_6': data[5:7].hex(' '), 'get_api_ok': event.get('ok')}
                if include_data:
                    entry['data'] = data.hex(' ')
                timeline.append(entry)
                pending_get.pop(session, None)  # Do not duplicate a synchronous completion.
    incomplete = [{'handle': h, **state} for (h, _), state in states.items() if state['remaining']]
    return {'mi02_handles': sorted(handles, key=str), 'caller_supplied_handles': sorted(explicit_handles, key=str),
            'macro_command_count': macro_commands,
            'incomplete_data': incomplete, 'timeline': timeline,
            'warning': '仅表示所给捕获中可见的记录；调用者指定的句柄不能由本工具独立确认，空结果或截断不能证明设备未写入。'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trace', type=pathlib.Path, help='MI_02 Feature-only JSONL')
    parser.add_argument('--handle', action='append', default=[], help='采集开始时已确认打开的 MI_02 句柄，可重复。关闭或重新打开后失效')
    parser.add_argument('--include-data', action='store_true', help='输出数据块和应答原始字节，可能包含宏和键位数据')
    args = parser.parse_args()
    records = []
    try:
        with args.trace.open(encoding='utf-8') as stream:
            for number, line in enumerate(stream, 1):
                try:
                    event = json.loads(line).get('payload', {})
                except (json.JSONDecodeError, AttributeError) as error:
                    raise ValueError(f'第 {number} 行 JSON 无效：{error}') from error
                if isinstance(event, dict):
                    records.append(event)
        result = analyze(records, args.handle, args.include_data)
    except (OSError, ValueError) as error:
        print(f'无法分析：{error}', file=sys.stderr)
        return 1
    try:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except BrokenPipeError:
        return 0
    return 0


if __name__ == '__main__':
    sys.exit(main())
