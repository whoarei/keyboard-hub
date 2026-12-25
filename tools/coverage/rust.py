"""Collect native test coverage using rustc's own LLVM version."""
from pathlib import Path
import json
import os
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'src-tauri/src'
MANIFEST = 'src-tauri/Cargo.toml'
EXT = '.exe' if os.name == 'nt' else ''


def llvm_dir():
    if os.environ.get('LLVM_TOOLS_DIR'):
        return Path(os.environ['LLVM_TOOLS_DIR']).resolve()
    sysroot = subprocess.check_output(['rustc', '--print', 'sysroot'], text=True).strip()
    details = subprocess.check_output(['rustc', '-vV'], text=True)
    host = re.search('^host: (.+)$', details, re.M).group(1)
    return Path(sysroot) / 'lib/rustlib' / host / 'bin'


def excluded_lines(source):
    """Skip test modules and test-only helpers in rustfmt-formatted sources."""
    lines = source.splitlines()
    skip = set()
    for i, line in enumerate(lines):
        if not line.strip().startswith('#[cfg(test)]'):
            continue
        indent = line[:len(line) - len(line.lstrip())]
        end = i + 1
        if lines[end].rstrip().endswith('{'):
            end = lines.index(indent + '}', end + 1)
        skip.update(range(i + 1, end + 2))
    return skip


def rust_metrics(lcov):
    # Rust reports several regions and monomorphisations for some lines.
    # Use a single (source file, executable line) hit for the gate.
    test_files = set(re.findall(
        r'#\[cfg\((?:test|all\(test, windows\))\)\]\s+mod (\w+);',
        (SRC / 'lib.rs').read_text(encoding='utf-8')))
    result = {}
    values = None
    for row in lcov.splitlines():
        if row.startswith('SF:'):
            path = Path(row[3:]).resolve()
            values = None
            if not path.is_relative_to(SRC) or path.stem in test_files:
                continue
            skip = excluded_lines(path.read_text(encoding='utf-8'))
            values = result.setdefault(path.relative_to(ROOT).as_posix(), {})
        elif row.startswith('DA:') and values is not None:
            n, hits = map(int, row[3:].split(',')[:2])
            if n not in skip:
                values[n] = values.get(n, False) or hits > 0
    return {path: {'lines': {'total': len(lines), 'covered': sum(lines.values())},
                   'missed': sorted(n for n, hit in lines.items() if not hit)}
            for path, lines in result.items() if lines}


def collect(work):
    llvm = llvm_dir()
    cov, prof = [llvm / (name + EXT) for name in ('llvm-cov', 'llvm-profdata')]
    if not cov.is_file() or not prof.is_file():
        raise SystemExit('Install Rust coverage tools with rustup component add llvm-tools-preview')
    work = work.resolve()
    raw = work / 'raw'
    raw.mkdir()
    wrapper = work / ('workspace-wrapper' + EXT)
    subprocess.run(['rustc', '--edition=2021', 'tools/coverage/rust-wrapper.rs', '-o', wrapper],
                   cwd=ROOT, check=True)
    env = dict(os.environ, RUSTC_WORKSPACE_WRAPPER=str(wrapper),
               LLVM_PROFILE_FILE=str(raw / '%m-%p.profraw'))
    test = ['cargo', 'test', '--locked', '--manifest-path', MANIFEST]
    build = subprocess.run(test + ['--no-run', '--message-format=json'], cwd=ROOT,
                           stdout=subprocess.PIPE, env=env)
    artifacts = []
    for line in build.stdout.splitlines():
        item = json.loads(line)
        if item['reason'] == 'compiler-message':
            print(item['message']['rendered'], file=sys.stderr)
        if item.get('executable') and item.get('profile', {}).get('test'):
            artifacts.append(item['executable'])
    build.check_returncode()
    if not artifacts:
        raise SystemExit('Cargo did not report any instrumented test binaries')
    subprocess.run(test, cwd=ROOT, env=env, check=True)
    profiles = list(raw.glob('*.profraw'))
    if not profiles:
        raise SystemExit('No LLVM profiles produced')
    merged = work / 'app.profdata'
    subprocess.run([prof, 'merge', '-sparse', *profiles, '-o', merged], check=True)
    objects = [opt for exe in artifacts[1:] for opt in ('-object', exe)]
    export = [cov, 'export', artifacts[0], *objects, '-instr-profile=' + str(merged), '-format=lcov']
    lcov = subprocess.check_output(export, cwd=ROOT, encoding='utf-8')
    return rust_metrics(lcov)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    (folder / 'rust.json').write_text(json.dumps(collect(folder)), encoding='utf-8')
