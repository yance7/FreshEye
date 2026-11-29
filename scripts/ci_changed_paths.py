"""Classify the entire PR diff for stable required CI checks."""
from pathlib import PurePosixPath
import subprocess
import sys


def changed_paths(base: str, head: str, cwd=None) -> list[str]:
    raw = subprocess.check_output(
        ['git', 'diff', '--name-status', '-z', '--find-renames', f'{base}...{head}', '--'],
        cwd=cwd,
    )
    fields = raw.decode('utf-8', 'surrogateescape').split('\0')
    result = []
    index = 0
    while index < len(fields) and fields[index]:
        status = fields[index]
        index += 1
        count = 2 if status.startswith(('R', 'C')) else 1
        if index + count > len(fields) or any(not x for x in fields[index:index + count]):
            raise ValueError('invalid git diff output')
        result.extend(fields[index:index + count])
        index += count
    return result


def classify(paths: list[str]) -> tuple[bool, bool, bool]:
    frontend = backend = evaluation = False
    for path in paths:
        # Documentation alone does not alter any executable check.
        if path.startswith('docs/') or PurePosixPath(path).suffix.lower() == '.md':
            continue
        if path.startswith('frontend-vue/'):
            frontend = True
        elif path.startswith('hf-space/'):
            backend = True
        elif path.startswith('models/evaluation/'):
            evaluation = True
        else:
            # Unknown and shared files are conservative: run all checks.
            frontend = backend = evaluation = True
    return frontend, backend, evaluation


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit('usage: ci_changed_paths.py BASE HEAD')
    paths = changed_paths(sys.argv[1], sys.argv[2])
    print('Changed paths:', *paths, sep='\n  ', file=sys.stderr)
    for name, selected in zip(('frontend', 'backend', 'evaluation'), classify(paths)):
        print(f'{name}={str(selected).lower()}')


if __name__ == '__main__':
    main()
