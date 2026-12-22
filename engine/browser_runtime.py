"""Adapter for the original FDN engine. No HTTP server, database service or server-side user data."""
import base64, json, os, sqlite3, sys, zlib
from contextlib import closing
from pathlib import Path
import server as s

os.environ['FDN_REC03_OPENAI']='1'
os.environ['OPENAI_API_KEY']=''
for _k in ('FDN_REC03_EXTERNAL_CONSENT','FDN_REC03_BUDGET_USD'):
    os.environ.pop(_k,None)

# The only durable state is the snapshot acknowledged by the owning browser tab.
pending=[]
persist_callback=None
transport_callback=None
progress_callback=None
last_snapshot=None
persist_failed=False
s.DB=Path('/fdn-data/piloto.sqlite3')
LEDGER=s.DB.parent/'openai-usage-rec03.jsonl'

def pack(raw):
    return base64.b64encode(zlib.compress(raw,9)).decode('ascii')
def unpack(raw):
    d=zlib.decompressobj()
    data=d.decompress(base64.b64decode(raw,validate=True),32*1024*1024+1)
    if len(data)>32*1024*1024 or not d.eof or d.unused_data:
        raise ValueError('Backup muito grande ou inválido.')
    return data

def snapshot():
    # Make a consistent copy, rather than copying a potentially active journal.
    with closing(sqlite3.connect(str(s.DB))) as src, closing(sqlite3.connect(':memory:')) as dest:
        src.backup(dest)
        raw=dest.serialize()
    return {'format':'fdn-browser-sqlite-v1','database':pack(raw),'ledger':pack(LEDGER.read_bytes() if LEDGER.exists() else b'')}

def checkpoint():
    global last_snapshot,persist_failed
    if persist_failed:raise RuntimeError('Persistência indisponível. Exporte a cópia e recarregue.')
    new=snapshot()
    if new!=last_snapshot:
        if persist_callback is not None:
            try:persist_callback(json.dumps(new,separators=(',',':')))
            except Exception:
                persist_failed=True
                raise RuntimeError('LocalStorage indisponível; operação não confirmada. Preserve o backup.')
        last_snapshot=new
    return new

def init(raw=''):
    global last_snapshot
    s.DB.parent.mkdir(exist_ok=True)
    if raw:
        obj=json.loads(raw)
        if obj.get('format')!='fdn-browser-sqlite-v1':raise ValueError('Formato de backup incompatível.')
        db=unpack(obj['database'])
        ledger=unpack(obj['ledger'])
        if not db.startswith(b'SQLite format 3\x00'):raise ValueError('Base SQLite inválida.')
        s.DB.write_bytes(db);LEDGER.write_bytes(ledger)
        with closing(sqlite3.connect(str(s.DB))) as c:
            if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Backup inconsistente.')
            tables={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {'projects','docs','approvals'}<=tables:raise ValueError('Backup não pertence à FDN.')
        s.cloud.status(LEDGER)
    # Web Locks replaces the operating-system database lease.
    s._init_under_session()
    return checkpoint()

# The original enqueue/worker body is retained. Browser worker is the execution
# boundary, so schedule each background job as a separate worker event.
class BrowserThread:
    def __init__(self,target,daemon=False):self.target=target
    def start(self):pending.append(self.target)
class ThreadAdapter:
    def __getattr__(self,k):
        return BrowserThread if k=='Thread' else getattr(sys.modules['threading'],k)
s.threading=ThreadAdapter()

def run_pending():
    if not pending:return ''
    s.jm.LOCAL=sys.modules['threading'].local()
    pending.pop(0)()
    checkpoint()
    return json.dumps(s.JOBS,ensure_ascii=False)

_original_append=s.cloud._append
def durable_ledger(path,record):
    _original_append(path,record)
    # Reserve must survive reload/cancellation before the external request.
    checkpoint()
s.cloud._append=durable_ledger

def bounded_send(request,timeout,check):
    check();checkpoint()
    if transport_callback is None:raise s.cloud.ProviderError('transporte_indisponivel')
    raw=transport_callback(json.dumps(request,ensure_ascii=False),os.environ.get('OPENAI_API_KEY',''),float(timeout))
    env=json.loads(raw)
    if env.get('error'):raise s.cloud.ProviderError(env['error'])
    check()
    return env.get('result')
s.cloud.bounded_send=bounded_send

_original_progress=s.update_job_progress
def update_progress(key,info):
    _original_progress(key,info)
    if progress_callback is not None:progress_callback(json.dumps({'job':key,'state':s.JOBS[key]},ensure_ascii=False))
s.update_job_progress=update_progress

def call(path,raw='{}',admin=False):
    if persist_failed:raise RuntimeError('Persistência indisponível; recarregue após exportar backup.')
    if len(raw.encode('utf-8'))>400000:raise ValueError('Tamanho de requisição inválido.')
    b=json.loads(raw)
    if not isinstance(b,dict):raise ValueError('Requisição inválida.')
    path='/api/'+path.removeprefix('/api/')
    if path in s.ADMIN_ROUTES or (path in ('/api/chat_settings','/api/role_models','/api/specialist_models') and ('settings' in b or 'model' in b)):
        if not admin:raise ValueError('Acesso administrativo necessário.')
    if path=='/api/admin_verify':
        if not admin:raise ValueError('Acesso administrativo necessário.')
        return '{"ok":true}'
    try:return json.dumps(s.api(path,b),ensure_ascii=False)
    finally:checkpoint()

def validate_backup(raw):
    if len(raw)>5*1024*1024:raise ValueError('Backup excede o limite seguro do navegador.')
    obj=json.loads(raw)
    if obj.get('format')!='fdn-browser-sqlite-v1':raise ValueError('Formato de backup incompatível.')
    db=unpack(obj['database']); ledger=unpack(obj['ledger'])
    if not db.startswith(b'SQLite format 3\x00'):raise ValueError('Base SQLite inválida.')
    with closing(sqlite3.connect(':memory:')) as c:
        c.deserialize(db)
        if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Base inconsistente.')
        tables={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {'projects','docs','approvals','chats','plan_tasks'}<=tables:raise ValueError('Backup não pertence à FDN.')
        # Reject active schema constructs in imported data; the original engine owns its schema.
        if c.execute("SELECT 1 FROM sqlite_master WHERE type IN ('trigger','view') OR upper(sql) LIKE 'CREATE VIRTUAL TABLE%' LIMIT 1").fetchone():raise ValueError('Backup contém objetos de esquema não permitidos.')
        count=c.execute('SELECT count(*) FROM projects').fetchone()[0]
    tmp=s.DB.parent/'verify-ledger.jsonl'
    try:
        tmp.write_bytes(ledger);s.cloud.status(tmp)
    finally:tmp.unlink(missing_ok=True)
    return json.dumps({'projects':count})
