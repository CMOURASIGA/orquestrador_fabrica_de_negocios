"""Bounded local model transport. Closing the HTTP client is not proof of Ollama cancellation."""
import json, subprocess, sys, time, threading, os
LOCAL=threading.local()
ACTIVE={}
MUTEX=threading.Lock()
class Interrupted(RuntimeError):
    def __init__(self,message,phase=None,code=None):
        super().__init__(message);self.phase=phase;self.code=code

class TransportError(RuntimeError):
    def __init__(self,message,phase,code,diagnostic=None):
        super().__init__(message);self.phase=phase;self.code=code
        self.usage={'transport':dict(diagnostic or {},component=phase,code=code)}

def phase():
    if getattr(LOCAL,'production_mode',False):return getattr(LOCAL,'production_phase','produção de entregável')
    return getattr(LOCAL,'transport_phase','JEV') 

def limits():
    return max(1,min(1800,int(os.getenv('FDN_JEV_GLOBAL_SECONDS','300')))),max(1,min(600,int(os.getenv('FDN_JEV_CALL_SECONDS','180'))))

def check():
    event,deadline=LOCAL.control
    if event.is_set():raise Interrupted(f'{phase()} cancelado; resultados parciais preservados.',phase(),'cancelado')
    if time.monotonic()>=deadline:raise Interrupted('Prazo global do JEV atingido; avaliação incompleta.' if phase()=='JEV' else f'Prazo global de {phase()} atingido; nenhum novo entregável completo recebido.',phase(),'prazo_global')

# Child output has a sanitized transport envelope; do not expose HTTP bodies on failure.
_CHILD = """import sys,json,urllib.request,urllib.error,socket,hashlib,http.client

def classify(value):
 t=str(value).casefold()
 rules=(('memoria',('out of memory','cannot allocate memory','not enough memory','failed to allocate')),('timeout_upstream',('deadline exceeded','timed out','timeout','time limit')),('cancelamento_upstream',('context canceled','context cancelled','request canceled','request cancelled','operation canceled','operation cancelled','task canceled','task cancelled')),('runner',('runner process','runner has stopped','runner has unexpectedly stopped','runner terminated','runner crashed','llama runner','runner exited')),('contexto',('context length','context window','context size','context exceeded','prompt too long')),('modelo',('model not found','model is not loaded')),('parser_upstream',('error unmarshalling','error parsing','invalid json','unexpected end of json input')),('gramatica',('grammar','json schema','unsupported format')),('conexao_upstream',('connection reset','connection refused','broken pipe','unexpected eof','connection closed','wsarecv','wsasend')))
 for category,terms in rules:
  if any(x in t for x in terms):return category
 return 'erro_upstream_nao_classificado'

def detail(code, value=None, status=None, chunks=(), size=0):
 d={'error':code,'received_chunks':len(chunks),'received_chars':sum(map(len,chunks)),'received_bytes':size}
 if status is not None:d['status']=status
 if value is not None:
  raw=str(value)
  d['upstream_kind']=classify(raw)
  d['upstream_hash']=hashlib.sha256(raw.encode('utf-8',errors='replace')).hexdigest()
  # Only an isolated, explicitly invoked fictional-fixture probe may request original upstream error text.
  if a.get('fixture_capture') is True:d['fixture_upstream_error']=raw[:4096]
 print(json.dumps(d))

try:
 a=json.load(sys.stdin)
 req=urllib.request.Request(a['url'],data=None if a['data'] is None else json.dumps(a['data']).encode(),headers={'Content-Type':'application/json'})
 with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req,timeout=a['timeout']) as r:
  if a['url'].endswith(('/api/chat','/api/generate')) and isinstance(a['data'],dict) and a['data'].get('stream') is True:
   generate=a['url'].endswith('/api/generate')
   chunks=[]; size=0; final=None
   while True:
    line=r.readline(8000001)
    if not line:break
    size+=len(line)
    if size>8000000:raise ValueError('stream size')
    obj=json.loads(line)
    if not isinstance(obj,dict):raise ValueError('stream object')
    if 'error' in obj:
     detail('stream_erro',obj['error'],chunks=chunks,size=size);sys.exit(0)
    msg={'content':obj.get('response','')} if generate else obj.get('message',{})
    if not isinstance(msg,dict) or not isinstance(msg.get('content',''),str):raise ValueError('stream message')
    chunks.append(msg.get('content',''))
    if obj.get('done') is True:
     final=obj;break
   if final is None:detail('stream_incompleto',chunks=chunks,size=size)
   else:
    final['message']={'role':'assistant','content':''.join(chunks)}
    print(json.dumps({'result':final}))
  else:
   raw=r.read(8000001)
   if len(raw)>8000000: print(json.dumps({'error':'resposta_extensa'}))
   else:
    obj=json.loads(raw)
    if isinstance(obj,dict) and 'error' in obj:detail('resposta_erro',obj['error'])
    else:print(json.dumps({'result':obj}))
except urllib.error.HTTPError as e:
 try:
  raw=e.read(65537)
  if len(raw)>65536:raw=b''
  parsed=json.loads(raw)
  value=parsed.get('error') if isinstance(parsed,dict) else None
 except Exception:value=None
 detail('http',value,status=e.code)
except http.client.HTTPException as e: detail('protocolo_http',str(e))
except (TimeoutError,socket.timeout): print(json.dumps({'error':'timeout'}))
except urllib.error.URLError as e: print(json.dumps({'error':'timeout' if isinstance(e.reason,(TimeoutError,socket.timeout)) else 'conexao'}))
except (ValueError,UnicodeError): print(json.dumps({'error':'resposta_invalida'}))
except OSError: print(json.dumps({'error':'conexao'}))
"""

def request(url,data,timeout,*,fixture_capture=False):
    check(); event,deadline=LOCAL.control; op=phase()
    started=time.monotonic();end=min(deadline,started+timeout)
    # A child process enforces a wall-clock limit even if the HTTP peer keeps sending bytes.
    p=subprocess.Popen([sys.executable,'-c',_CHILD],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    payload=json.dumps({'url':url,'data':data,'timeout':timeout,'fixture_capture':fixture_capture is True}).encode()
    try:
        while True:
            check();remaining=end-time.monotonic()
            if remaining<=0:raise Interrupted(f'Prazo absoluto da chamada de {op} atingido; conexão encerrada.',op,'prazo_chamada')
            try:
                out,err=p.communicate(payload,timeout=min(.2,remaining));break
            except subprocess.TimeoutExpired:payload=None
        if p.returncode or len(out)>16000000:raise TransportError(f'Falha no transporte local de {op}.',op,'transporte')
        try:envelope=json.loads(out)
        except (ValueError,UnicodeError) as e:raise TransportError(f'Resposta inválida no transporte de {op}.',op,'resposta_invalida') from e
        if not isinstance(envelope,dict):raise TransportError(f'Resposta inválida de {op}.',op,'resposta_invalida')
        code=envelope.get('error')
        if code=='timeout':raise Interrupted(f'Prazo de comunicação de {op} atingido; conexão encerrada.',op,'prazo_comunicacao')
        if code:
            status=envelope.get('status');detail=f'HTTP {status}' if code=='http' and type(status)==int else code
            kind=envelope.get('upstream_kind')
            if kind:detail+=' / '+kind
            diagnostic={k:envelope[k] for k in ('status','upstream_kind','upstream_hash','received_chunks','received_chars','received_bytes','fixture_upstream_error') if k in envelope}
            diagnostic.update(call_timeout_s=timeout,elapsed_s=round(time.monotonic()-started,2))
            raise TransportError(f'Falha na comunicação local de {op}: {detail}.',op,code,diagnostic)
        result=envelope.get('result')
        if not isinstance(result,dict):raise TransportError(f'Resposta inválida de {op}.',op,'resposta_invalida')
        return result
    finally:
        if p.poll() is None:p.kill();p.communicate()

def cancel(rid):
    with MUTEX:
        if rid not in ACTIVE:raise ValueError('Avaliação não está ativa nesta sessão.')
        ACTIVE[rid].set()


def compact(ctx):
    # Keep all source text and stable IDs, remove repetitive metadata from inference only.
    return {"criterios":ctx["criterios"],"tipo":ctx["tipo"],"documento":[[x["id"],x["secao"],x["texto"]] for x in ctx["trechos_documento"]],"fontes_declaradas":[[x["id"],x["texto"]] for x in ctx["trechos_fontes"]],"fatos_prioritarios":ctx.get("fatos_humanos_prioritarios",{}),**({"estado_operacional_projeto":ctx["estado_operacional_projeto"]} if ctx.get("estado_operacional_projeto") else {})}

def coverage_candidates(text,sources):
    # Conservative lexical signal, never assert a semantic omission as a verified fact.
    import re,unicodedata
    def norm(t):return ''.join(c for c in unicodedata.normalize('NFD',t.casefold()) if not unicodedata.combining(c))
    doc=norm(text);out=[]
    for f in sources:
        t=norm(f['texto'])
        # Named business problems and cross-functional handoffs, not instructions.
        if not re.search(r'principais problemas|principais dificuldades|apos a assinatura|encaminha os documentos',t):continue
        words=set(re.findall(r'\b[a-z]{7,}\b',t))-{'principais','problemas','dificuldades','atualmente','informacoes','documentos','empresa','contratos','financeiro','financeira','operacional','comercial','gestao'}
        if len(words)>=3 and sum(w in doc for w in words)/len(words)<.5:out.append(f['id'])
    return out
