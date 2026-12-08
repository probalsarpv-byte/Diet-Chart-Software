"""Verified local food-data bundle snapshots. No automatic network or destructive git actions."""
from __future__ import annotations
import hashlib,json,os,tempfile,shutil
from pathlib import Path

def digest(b):return hashlib.sha256(b).hexdigest()
def atomic(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    fd,name=tempfile.mkstemp(prefix='.food-db-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.exists(name):os.unlink(name)

def snapshot(root:Path,paths:list[Path],backup:Path):
    if backup.exists():raise RuntimeError(f'Existing rollback bundle: {backup}. Use --rollback or archive it before another apply.')
    backup.mkdir(parents=True)
    records={}
    try:
        for p in paths:
            rel=p.relative_to(root).as_posix()
            if p.is_symlink() or any(x.is_symlink() for x in p.parents if x==root or root in x.parents):raise RuntimeError(f'Unsafe symlink: {p}')
            if p.exists():
                b=p.read_bytes();atomic(backup/'files'/rel,b);records[rel]=digest(b)
            else:records[rel]=None
        atomic(backup/'before.json',json.dumps(records,indent=2).encode())
    except BaseException:
        shutil.rmtree(backup);raise

def seal(root,backup):
    before=json.loads((backup/'before.json').read_text());after={rel:digest((root/rel).read_bytes()) if (root/rel).exists() else None for rel in before}
    atomic(backup/'after.json',json.dumps(after,indent=2).encode())

def restore(root:Path,backup:Path,require_unchanged=True):
    before=json.loads((backup/'before.json').read_text())
    after_path=backup/'after.json'
    if require_unchanged and after_path.exists():
        after=json.loads(after_path.read_text())
        for rel,h in after.items():
            p=root/rel;actual=digest(p.read_bytes()) if p.exists() else None
            if h!=actual:raise RuntimeError(f'Rollback refused: edited since import: {rel}')
    for rel,h in before.items():
        p=(root/rel).resolve();b=(backup/'files'/rel).resolve()
        if root.resolve() not in p.parents or (backup/'files').resolve() not in b.parents:raise RuntimeError('Unsafe backup path')
        if h is not None and digest(b.read_bytes())!=h:raise RuntimeError(f'Backup corrupted: {rel}')
    for rel,h in before.items():
        p=root/rel
        if h is None:p.unlink(missing_ok=True)
        else:atomic(p,(backup/'files'/rel).read_bytes())
    for rel,h in before.items():
        p=root/rel;actual=digest(p.read_bytes()) if p.exists() else None
        if h!=actual:raise RuntimeError(f'Rollback verification failed: {rel}')
    shutil.rmtree(backup)
