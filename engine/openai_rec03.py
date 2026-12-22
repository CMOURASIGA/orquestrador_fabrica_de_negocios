"""REC03 official OpenAI Responses adapter. No network before explicit local consent.
The application keeps the authoritative context, schema validation and approval gates.
Only accounting metadata is persisted here. The provider may bill an interrupted request.
"""
import contextlib, hashlib, json, os, sys, subprocess, threading, time, uuid
from pathlib import Path
from decimal import Decimal, InvalidOperation
import urllib.request, urllib.error, socket

MODEL='gpt-6.1-terra'
URL='https://api.openai.com/v1/responses'
MUTEX=threading.Lock()
class ProviderError(RuntimeError):
    def __init__(self, code, detail=''):
        self.code=code
        self.detail=detail
        super().__init__('OpenAI / Terra: '+code+((' ('+detail+')') if detail else ''))

def enabled():return os.environ.get('FDN_REC03_OPENAI')=='1'
def select(model=''):
    if model and model!=MODEL:raise ValueError('REC03 usa exclusivamente OpenAI Terra. Nenhuma troca automática de provedor.')
    return MODEL

def budget():
    try:b=Decimal(os.environ.get('FDN_REC03_BUDGET_USD','0'))
    except InvalidOperation:return Decimal(0)
    return b if b.is_finite() and Decimal(0)<b<=Decimal(1000) else Decimal(0)

def authorized():return enabled() and os.environ.get('FDN_REC03_EXTERNAL_CONSENT')=='YES' and bool(os.environ.get('OPENAI_API_KEY','').strip()) and budget()>0

def require_authorized():
    if not authorized():raise ProviderError('provedor_nao_autorizado','configure a sessão em Configurações e confirme envio externo e orçamento')

def payload(system,context,fmt,max_tokens):
    text=system
    if fmt:
        text+='\nRetorne um objeto JSON completo, sem Markdown externo, obedecendo exatamente este contrato JSON Schema: '+json.dumps(fmt,ensure_ascii=False,separators=(',',':'))+'\nNão acrescente campos nem invente fontes.'
    result={'model':MODEL,'store':False,'reasoning':{'effort':'none'},'input':[{'role':'system','content':text},{'role':'user','content':json.dumps(context,ensure_ascii=False,separators=(',',':'))}],'max_output_tokens':max(128,min(4096,int(max_tokens))), 'stream':False}
    if fmt:result['text']={'format':{'type':'json_object'}}
    if len(json.dumps(result,ensure_ascii=False).encode('utf-8'))>180000:raise ProviderError('contexto_excede_limite_local','fontes preservadas')
    return result

def usage_cost(i,o):return (Decimal(i)+Decimal(o)*5)/Decimal(1000000)
def estimate(request):
    # Conservative byte-count proxy, not an official tokenizer or billing guarantee.
    return usage_cost(len(json.dumps(request,ensure_ascii=False).encode('utf-8'))+1024,request['max_output_tokens'])

def _ledger(path):
    state={}
    if path.exists():
        for line in path.read_text(encoding='utf-8').splitlines():
            r=json.loads(line); ident=r['id']; amount=Decimal(r['usd'])
            if not amount.is_finite() or amount<0:raise ProviderError('contabilidade_invalida')
            if r['event']=='reserve':
                if ident in state:raise ProviderError('contabilidade_invalida')
                state[ident]=r
            elif r['event']=='settle':
                if ident not in state or state[ident]['event']!='reserve':raise ProviderError('contabilidade_invalida')
                state[ident]=r
            else:raise ProviderError('contabilidade_invalida')
    return state

def _append(path,record):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('a',encoding='utf-8') as f:
        f.write(json.dumps(record,ensure_ascii=False,separators=(',',':'))+'\n');f.flush();os.fsync(f.fileno())

def require_available_budget(path):
    # Preflight for ordinary conversations. The actual reservation still checks
    # the estimated cost of each individual request before external transport.
    require_authorized()
    with MUTEX:
        used=sum((Decimal(r['usd']) for r in _ledger(path).values()),Decimal(0))
        if used>=budget():raise ProviderError('orcamento_local_insuficiente','revise o limite local em Configurações')

def reserve(path,request):
    amount=estimate(request)
    with MUTEX:
        records=_ledger(path);used=sum((Decimal(r['usd']) for r in records.values()),Decimal(0))
        if used+amount>budget():raise ProviderError('orcamento_local_insuficiente','nenhuma nova chamada enviada')
        rid=uuid.uuid4().hex
        _append(path,{'event':'reserve','id':rid,'usd':str(amount),'model':MODEL,'output_limit':request['max_output_tokens'],'created':time.time()})
    return rid

def settle(path,rid,usage):
    with MUTEX:
        i,o=usage['input_tokens'],usage['output_tokens']
        _append(path,{'event':'settle','id':rid,'usd':str(usage_cost(i,o)),'model':MODEL,'input_tokens':i,'output_tokens':o,'created':time.time()})

def status(path):
    with MUTEX:r=list(_ledger(path).values())
    settled=[x for x in r if x['event']=='settle']; pending=[x for x in r if x['event']=='reserve']
    return {'provider':'openai','model':MODEL,'configured':bool(os.environ.get('OPENAI_API_KEY','').strip()),'authorized':authorized(),'budget_usd':float(budget()),'budget_exhausted':sum((Decimal(x['usd']) for x in r),Decimal(0))>=budget(),'estimated_used_usd':float(sum((Decimal(x['usd']) for x in settled),Decimal(0))),'reserved_unknown_usd':float(sum((Decimal(x['usd']) for x in pending),Decimal(0))),'input_tokens':sum(x['input_tokens'] for x in settled),'output_tokens':sum(x['output_tokens'] for x in settled),'completed_calls':len(settled),'uncertain_calls':len(pending),'fallback':False,'store':False}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

def send_https(request,timeout):
    # Only the fixed OpenAI endpoint; no user-defined URL, tools, or secret-bearing logs.
    key=os.environ.get('OPENAI_API_KEY','').strip()
    if not key:raise ProviderError('credencial_ausente')
    req=urllib.request.Request(URL,data=json.dumps(request,ensure_ascii=False).encode('utf-8'),headers={'Authorization':'Bearer '+key,'Content-Type':'application/json','Accept':'application/json'},method='POST')
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=timeout) as res:
            return json.loads(res.read(8_000_000))
    except urllib.error.HTTPError as e:
        # Do not return raw upstream errors; they may include confidential prompt fragments.
        raise ProviderError('http_'+str(e.code)) from None
    except (TimeoutError,socket.timeout):raise ProviderError('timeout') from None
    except (OSError,ValueError,urllib.error.URLError):raise ProviderError('conexao_ou_resposta_invalida') from None

def _child():
    try:
        require_authorized(); envelope=json.loads(sys.stdin.buffer.read()); result=send_https(envelope['request'],envelope['timeout']); out={'result':result}
    except ProviderError as e:out={'error':e.code}
    except Exception:out={'error':'falha_transporte'}
    sys.stdout.write(json.dumps(out,ensure_ascii=True,separators=(',',':')))

def bounded_send(request,timeout,check):
    # Kill our local transport at the absolute deadline. This does not guarantee remote cancellation.
    child=subprocess.Popen([sys.executable,'-B',str(Path(__file__).resolve()),'--child'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    end=time.monotonic()+timeout; data=json.dumps({'request':request,'timeout':timeout},ensure_ascii=True).encode()
    try:
        while True:
            check();remaining=end-time.monotonic()
            if remaining<=0:raise ProviderError('prazo_chamada')
            try:out,_=child.communicate(data,timeout=min(.2,remaining));break
            except subprocess.TimeoutExpired:data=None
        if child.returncode or len(out)>8_000_000:raise ProviderError('falha_transporte')
        try:env=json.loads(out)
        except ValueError:raise ProviderError('resposta_invalida') from None
        if not isinstance(env,dict):raise ProviderError('resposta_invalida')
        if env.get('error'):raise ProviderError(str(env['error']))
        return env.get('result')
    finally:
        if child.poll() is None:child.kill();child.communicate()

def read_result(result):
    if not isinstance(result,dict):raise ProviderError('resposta_invalida')
    u=result.get('usage')
    if not isinstance(u,dict) or any(type(u.get(k)) is not int or u[k]<0 for k in ('input_tokens','output_tokens')):raise ProviderError('uso_nao_informado')
    return u

def text_result(result):
    if result.get('status')!='completed':
        reason=(result.get('incomplete_details') or {}).get('reason','desconhecido')
        raise ProviderError('resposta_incompleta',reason if reason in ('max_output_tokens','content_filter') else 'desconhecido')
    if result.get('model')!=MODEL and not str(result.get('model','')).startswith(MODEL+'-'):raise ProviderError('modelo_divergente')
    out=[]
    for item in result.get('output',[]):
        if item.get('type')!='message':continue
        for part in item.get('content',[]):
            if part.get('type')=='refusal':raise ProviderError('recusa_modelo')
            if part.get('type')=='output_text' and isinstance(part.get('text'),str):out.append(part['text'])
    text=''.join(out).strip()
    if not text:raise ProviderError('conteudo_vazio')
    return text

def infer(path,request,timeout,check):
    require_authorized();check(); rid=reserve(path,request);started=time.monotonic()
    result=bounded_send(request,timeout,check)
    # Charge accounting is recorded even if generation is refused or incomplete.
    usage=read_result(result);settle(path,rid,usage);check()
    elapsed=time.monotonic()-started
    text=text_result(result)
    return text,{'provider':'openai','model':result['model'],'response_id':result.get('id'),'prompt_eval_count':usage['input_tokens'],'eval_count':usage['output_tokens'],'done_reason':'stop','total_duration':int(elapsed*1e9),'estimated_usd':str(usage_cost(usage['input_tokens'],usage['output_tokens'])),'num_predict_solicitado':request['max_output_tokens']}

if __name__=='__main__' and sys.argv[1:]==['--child']:_child()
