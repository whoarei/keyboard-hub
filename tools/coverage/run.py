"""Run isolated application suites and apply coverage gates before packaging."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import rust

ROOT = rust.ROOT
OUT = ROOT / 'coverage'
PYTHON_TOOLS = ['tools/check_release.py', 'tools/inspect_macro_trace.py',
                'tools/generate_app_icon.py']


def load(path):
    return json.loads(path.read_text(encoding='utf-8'))


def collect_python(work):
    # Only the repository tools, not local, untracked analysis scripts.
    env = dict(os.environ, COVERAGE_FILE=str(work / 'python.data'))
    cov = [sys.executable, '-B', '-m', 'coverage']
    subprocess.run([*cov, 'run', '--branch', '--source=tools', '-m', 'unittest',
                    'discover', '-s', 'tools', '-p', 'test_*.py'],
                   cwd=ROOT, check=True, env=env)
    output = work / 'python.json'
    subprocess.run([*cov, 'json', '--include=' + ','.join(PYTHON_TOOLS), '-o', output],
                   cwd=ROOT, check=True, env=env)
    files = {}
    for path, data in load(output)['files'].items():
        counts = data['summary']
        files[Path(path).as_posix()] = {
            'lines': {'covered': counts['covered_lines'], 'total': counts['num_statements']},
            'branches': {'covered': counts['covered_branches'], 'total': counts['num_branches']},
            'missed': data['missing_lines'],
        }
    if set(files) != set(PYTHON_TOOLS):
        raise RuntimeError('Incomplete Python coverage')
    return files


def check(files, limits):
    rows, failures = [], []

    def score(name, metric, members, minimum):
        if not members or any(metric not in f for f in members):
            failures.append(f'{name}: missing {metric} data')
            return
        total = sum(f[metric]['total'] for f in members)
        covered = sum(f[metric]['covered'] for f in members)
        passed = total > 0 and 0 <= covered <= total and covered * 100 >= minimum * total
        if not passed:
            failures.append(f'{name}: {metric} below {minimum}% or invalid')
        rows.append({'name': name, 'metric': metric, 'covered': covered, 'total': total,
                     'minimum': minimum, 'pass': passed})

    groups = {'frontend': 'src/', 'rust': 'src-tauri/src/', 'python': 'tools/', 'node': 'tools/'}
    for name, prefix in groups.items():
        suffix = {'python': '.py', 'node': '.cjs', 'frontend': '.js', 'rust': '.rs'}[name]
        members = [v for k, v in files.items() if k.startswith(prefix) and k.endswith(suffix)]
        for metric, minimum in limits[name].items():
            score(name, metric, members, minimum)
    for path, minimum in limits['critical'].items():
        score(path, 'lines', [files.get(path, {})], minimum)
    return rows, failures


def report(files, limits):
    rows, failures = check(files, limits)
    summary = ['## Keyboard Hub coverage', '', '| Scope | Metric | Hits | Coverage | Minimum | Result |',
               '| --- | --- | ---: | ---: | ---: | --- |']
    for row in rows:
        percent = 100 * row['covered'] / max(1, row['total'])
        summary.append('| {name} | {metric} | {covered}/{total} | '.format(**row)
                       + f"{percent:.2f}% | {row['minimum']}% | {'PASS' if row['pass'] else 'FAIL'} |")
    summary.extend(['', *('- ' + error for error in failures)])
    text = '\n'.join(summary) + '\n'
    print(text)
    (OUT / 'summary.md').write_text(text, encoding='utf-8')
    (OUT / 'coverage.json').write_text(json.dumps(
        {'gates': rows, 'failures': failures, 'files': files}, indent=2), encoding='utf-8')
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as stream:
            stream.write(text)
    if failures:
        raise SystemExit('Coverage requirements not met')


def main():
    OUT.mkdir(exist_ok=True)
    limits = load(Path(__file__).with_name('limits.json'))
    subprocess.run([sys.executable, '-B', '-m', 'unittest', 'discover',
                    '-s', 'tools/coverage', '-p', 'test_*.py'], cwd=ROOT, check=True)
    for name in ('coverage.json', 'summary.md'):
        (OUT / name).unlink(missing_ok=True)
    with TemporaryDirectory(dir=OUT, prefix='measure-') as folder:
        work = Path(folder)
        if work.resolve().parent != OUT.resolve():
            raise RuntimeError('Unexpected coverage output path')
        files = collect_python(work)
        files.update(rust.collect(work))
        subprocess.run(['node', 'tools/coverage/web.cjs', work], cwd=ROOT, check=True)
        files.update(load(work / 'web.json'))
        report(files, limits)


if __name__ == '__main__':
    main()
