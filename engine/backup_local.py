"""Backup SQLite consistente; recuperação em arquivo separado, nunca sobre o banco ativo."""
from contextlib import closing
import argparse, sqlite3
from pathlib import Path

def copy_checked(source, destination):
    source=Path(source).resolve(); destination=Path(destination).resolve()
    if not source.is_file():raise ValueError('Arquivo de origem inexistente.')
    if destination.exists():raise ValueError('Destino já existe; nenhuma substituição permitida.')
    destination.parent.mkdir(parents=True,exist_ok=True)
    # Exclusive reservation avoids overwriting a concurrently created file.
    with destination.open('xb'):pass
    try:
        with closing(sqlite3.connect(source.as_uri()+'?mode=ro',uri=True)) as src, closing(sqlite3.connect(destination)) as dst:
            if src.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Origem inconsistente.')
            if not {'projects','docs','approvals'} <= {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}:raise ValueError('Origem não é um banco FDN.')
            src.backup(dst)
            if dst.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Cópia inconsistente.')
    except BaseException:
        destination.unlink(missing_ok=True);raise
    return destination

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source');p.add_argument('destination');a=p.parse_args();print(copy_checked(a.source,a.destination))
