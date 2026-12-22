"""Internal acceptance ledger. No HTTP/model integration or production identity adapter.

The default store is read-only. The injected verifier is a trusted internal
boundary, not a request field. Until an authenticated human identity provider
exists, the application must not construct a writable store.
"""
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
import sqlite3


def install_schema(c):
    c.execute('''CREATE TABLE IF NOT EXISTS client_acceptances(
        id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id),
        scope_id TEXT NOT NULL, scope_version TEXT NOT NULL, author_id TEXT NOT NULL,
        evidence_ref TEXT NOT NULL, created TEXT NOT NULL)''')
    c.execute('''CREATE TABLE IF NOT EXISTS client_acceptance_revocations(
        id INTEGER PRIMARY KEY, acceptance_id INTEGER NOT NULL UNIQUE REFERENCES client_acceptances(id),
        author_id TEXT NOT NULL, evidence_ref TEXT NOT NULL, created TEXT NOT NULL)''')
    c.execute('''CREATE INDEX IF NOT EXISTS client_acceptance_scope
        ON client_acceptances(project_id,scope_id,scope_version)''')


@dataclass(frozen=True)
class VerifiedHuman:
    author_id: str


def _required(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('Identificador ou referência obrigatória.')
    return value.strip()


def _now():
    return datetime.now(timezone.utc).isoformat()


class AcceptanceStore:
    def __init__(self, path, *, verifier=None):
        self.path = path
        self._verifier = verifier

    def _connect(self):
        c = sqlite3.connect(self.path, timeout=15)
        c.row_factory = sqlite3.Row
        c.execute('PRAGMA foreign_keys=ON')
        return c

    def _author(self, credential, operation, project, scope, version):
        if self._verifier is None:
            raise PermissionError('Escrita de aceite desabilitada: identidade humana indisponível.')
        result = self._verifier(credential, operation, project, scope, version)
        if not isinstance(result, VerifiedHuman) or not isinstance(result.author_id, str) or not result.author_id.strip():
            raise PermissionError('Autoria humana não verificada para este escopo.')
        return result.author_id.strip()

    def record(self, *, project_id, scope_id, scope_version, evidence_ref, credential=None):
        scope, version, evidence = map(_required, (scope_id, scope_version, evidence_ref))
        with closing(self._connect()) as c, c:
            c.execute('BEGIN IMMEDIATE')
            author = self._author(credential, 'accept', project_id, scope, version)
            return c.execute('''INSERT INTO client_acceptances
                (project_id,scope_id,scope_version,author_id,evidence_ref,created)
                VALUES(?,?,?,?,?,?)''', (project_id, scope, version, author, evidence, _now())).lastrowid

    def revoke(self, *, acceptance_id, evidence_ref, credential=None):
        evidence = _required(evidence_ref)
        with closing(self._connect()) as c, c:
            c.execute('BEGIN IMMEDIATE')
            row = c.execute('SELECT * FROM client_acceptances WHERE id=?', (acceptance_id,)).fetchone()
            if row is None:
                raise ValueError('Aceite inexistente.')
            author = self._author(credential, 'revoke', row['project_id'], row['scope_id'], row['scope_version'])
            return c.execute('''INSERT INTO client_acceptance_revocations
                (acceptance_id,author_id,evidence_ref,created) VALUES(?,?,?,?)''',
                (acceptance_id, author, evidence, _now())).lastrowid

    def _read(self, project_id, scope_id, scope_version, active):
        scope, version = map(_required, (scope_id, scope_version))
        with closing(self._connect()) as c:
            sql = '''SELECT a.*, r.id AS revocation_id, r.author_id AS revoked_by,
                r.evidence_ref AS revocation_evidence_ref, r.created AS revoked_at
                FROM client_acceptances a LEFT JOIN client_acceptance_revocations r
                ON r.acceptance_id=a.id WHERE a.project_id=? AND a.scope_id=? AND a.scope_version=?'''
            if active:
                sql += ' AND r.id IS NULL'
            return [dict(row) for row in c.execute(sql+' ORDER BY a.id', (project_id, scope, version))]

    def current(self, project_id, scope_id, scope_version):
        return self._read(project_id, scope_id, scope_version, True)

    def history(self, project_id, scope_id, scope_version):
        return self._read(project_id, scope_id, scope_version, False)


def story_acceptance_scope(task, dependencies):
    """Bind acceptance to the exact plan activity, revision and approved inputs."""
    import hashlib
    import json
    material = dict(revision=task['plan_revision'], title=task['title'],
                    scope=task['scope'], deliverable=task['deliverable'],
                    dependencies=dependencies)
    version = hashlib.sha256(json.dumps(material, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()
    return {'scope_id': f"plan-task:{task['id']}", 'scope_version': version}


def read_story_acceptance(path, project_id, scope):
    """Read only the dedicated ledger; never infer acceptance from document approval."""
    from acceptance_validation import HumanAcceptance, classify_client_acceptance
    records = AcceptanceStore(path).current(project_id, scope['scope_id'], scope['scope_version'])
    records = [r for r in records if all(isinstance(r[k], str) and r[k].strip()
               for k in ('author_id', 'evidence_ref', 'created'))]
    result = classify_client_acceptance(project_id=str(project_id), scope_id=scope['scope_id'],
        prior_deliverable_approved=False, model_claims_acceptance=False,
        human_records=tuple(HumanAcceptance(str(r['id']), str(project_id), scope['scope_id'], True, True) for r in records))
    return {**scope, **result, 'referencias': list(result['referencias']),
            'registros': records if result['status']=='aceite_registrado' else []}
