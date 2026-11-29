import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from ci_changed_paths import classify, changed_paths


def test_classifies_supported_changes_and_cross_cutting_configuration():
    assert classify(['docs/readme.md']) == (False, False, False)
    assert classify(['frontend-vue/src/App.vue']) == (True, False, False)
    assert classify(['hf-space/app.py']) == (False, True, False)
    assert classify(['models/evaluation/evaluation.py']) == (False, False, True)
    assert classify(['.github/workflows/ci.yml']) == (True, True, True)
    assert classify(['unknown-shared-config']) == (True, True, True)
    assert classify(['hf-space/src/model.py', 'frontend-vue/src/types.ts']) == (True, True, False)


def test_git_diff_includes_deleted_paths_and_both_sides_of_renames(tmp_path):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=tmp_path, text=True).strip()
    git('init', '-q')
    git('config', 'user.email', 'ci@example.test')
    git('config', 'user.name', 'CI test')
    (tmp_path / 'hf-space').mkdir()
    (tmp_path / 'hf-space' / 'deleted.py').write_text('removed')
    (tmp_path / 'hf-space' / 'renamed.py').write_text('unique content')
    git('add', '.')
    git('commit', '-qm', 'base')
    base = git('rev-parse', 'HEAD')
    (tmp_path / 'docs').mkdir()
    (tmp_path / 'hf-space' / 'deleted.py').unlink()
    (tmp_path / 'hf-space' / 'renamed.py').rename(tmp_path / 'docs' / 'moved.py')
    git('add', '-A')
    git('commit', '-qm', 'change')
    head = git('rev-parse', 'HEAD')
    paths = changed_paths(base, head, cwd=tmp_path)
    assert set(paths) == {'hf-space/deleted.py', 'hf-space/renamed.py', 'docs/moved.py'}
    assert classify(paths) == (False, True, False)
