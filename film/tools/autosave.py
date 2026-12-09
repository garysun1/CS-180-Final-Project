"""Autosave work in progress to the film-kit branch.

Every few minutes, copies the small text files (scripts, notes, configs) from a work folder into
film/work/NAME/ of this film-kit checkout, and commits and pushes when anything changed. Media, models,
anything over 2 MB, anything named like a secret and any file that contains a key are never copied; files deleted from the work
folder stay in the copy. It refuses to commit on any branch but film-kit.

Run it in the background during long work, so that a machine reset loses at most a few minutes of scripts:
    python3 -I film/tools/autosave.py WORK_DIR --name cut23 --every 10
    python3 -I film/tools/autosave.py WORK_DIR --name cut23 --once      (one pass, then stop)
Lines to end each commit message with (e.g. attribution) can be given with --trailer-file.
"""
import argparse, fnmatch, os, re, shutil, subprocess, sys, time

KEEP = ('*.py', '*.sh', '*.md', '*.json', '*.cjs', '*.mjs', '*.js', '*.html', '*.css', '*.txt', '*.toml', '*.yaml', '*.yml')
SKIP_DIRS = {'.git', 'node_modules', '__pycache__', '.cache', 'venv', '.venv', 'film-kit-wt'}
SKIP_FILES = ('.env*', '*secret*', '*token*', '*credential*', '*password*', '*.key', '*.pem')
MAX_BYTES = 2 * 1024 * 1024
SECRET_TEXT = re.compile(rb'ghp_[A-Za-z0-9]{20}|github_pat_|gho_[A-Za-z0-9]{20}|sk-[A-Za-z0-9_-]{20}|AKIA[0-9A-Z]{16}|xox[abp]-|-----BEGIN [A-Z ]*PRIVATE KEY')
ROOT = subprocess.run(['git', '-C', os.path.dirname(os.path.abspath(__file__)), 'rev-parse', '--show-toplevel'],
                      check=True, capture_output=True, text=True).stdout.strip()


def git(*a, check=True):
    return subprocess.run(['git', '-C', ROOT, *a], check=check, capture_output=True, text=True)


def copy_pass(src, dst):
    n = 0
    for d, dirs, files in os.walk(src):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS and not x.startswith('.')]
        for f in files:
            p = os.path.join(d, f)
            if not any(fnmatch.fnmatch(f, k) for k in KEEP) or any(fnmatch.fnmatch(f.lower(), k) for k in SKIP_FILES):
                continue
            if os.path.islink(p) or os.path.getsize(p) > MAX_BYTES:
                continue
            data = open(p, 'rb').read()
            if SECRET_TEXT.search(data):
                print('autosave: skipped (looks like it holds a key):', p, flush=True); continue
            q = os.path.join(dst, os.path.relpath(p, src))
            if os.path.exists(q) and open(q, 'rb').read() == data:
                continue
            os.makedirs(os.path.dirname(q), exist_ok=True); shutil.copy2(p, q); n += 1
    return n


def save(src, name, trailer):
    if git('rev-parse', '--abbrev-ref', 'HEAD').stdout.strip() != 'film-kit':
        sys.exit('autosave: this checkout is not on film-kit; refusing to commit')
    dst = os.path.join(ROOT, 'film', 'work', name)
    os.makedirs(dst, exist_ok=True)
    n = copy_pass(src, dst)
    git('add', '--', dst)
    if git('diff', '--cached', '--quiet', check=False).returncode == 0:
        return f'nothing new ({n} copied)'
    git('commit', '-q', '-m', f'Autosave {name}: work-in-progress scripts' + trailer)
    for i in range(4):
        if git('push', '-q', 'origin', 'film-kit', check=False).returncode == 0:
            return f'saved and pushed ({n} files)'
        git('pull', '-q', '--rebase', 'origin', 'film-kit', check=False)   # someone else pushed first
        time.sleep(2 ** (i + 1))
    return 'committed, but the push failed (will retry next pass)'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('work'); ap.add_argument('--name', required=True)
    ap.add_argument('--every', type=float, default=10.0); ap.add_argument('--once', action='store_true')
    ap.add_argument('--trailer-file')
    a = ap.parse_args()
    trailer = ('\n\n' + open(a.trailer_file).read().strip()) if a.trailer_file else ''
    while True:
        print(time.strftime('%H:%M'), save(os.path.abspath(a.work), a.name, trailer), flush=True)
        if a.once:
            break
        time.sleep(a.every * 60)


if __name__ == '__main__':
    main()
