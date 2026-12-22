"""Local interactive inference policy. No source truncation or model substitution."""
import os,time,json,logging
log=logging.getLogger('fdn.op36')
def bounded(name,default,low,high):
    return max(low,min(high,int(os.getenv(name,str(default)))))
def global_seconds(operation):
    return bounded('FDN_OP36_CHAT_SECONDS',300,30,1800) if operation=='chat' else bounded('FDN_OP36_JOB_SECONDS',1200,60,3600)
def check_job(jm):
    control=getattr(jm.LOCAL,'job_control',None)
    if control:
        event,deadline=control
        if event.is_set():raise jm.Interrupted('Cancelamento solicitado; confira o histórico.','OP36','cancelado')
        if time.monotonic()>=deadline:raise jm.Interrupted('Prazo global da execução atingido.','OP36','prazo_global')
def configure(data,system,serialized,fmt,*,chat=False,planning=False,structured=False):
    opts=data['options']; model=data['model']; window=opts.get('num_ctx',8192)
    # Conservative byte-based estimate, preserve full authorized sources.
    estimate=(len((system+serialized+json.dumps(fmt or {},ensure_ascii=False)).encode())+2)//3+256
    if chat:
        cap=bounded('FDN_OP36_CHAT_TOKENS',400,128,1200)
        data['messages'][0]['content']+=' Responda em até 130 palavras, com no máximo cinco itens curtos. Finalize o JSON; evite repetir a demanda.'
        estimate+=64
    elif planning:cap=1200
    elif structured:cap=opts['num_predict'] # preserve specialist contract and OP35 recovery
    else:cap=opts['num_predict']
    if chat:
        # smallest supported window with enough space; reject rather than truncate
        window=next((n for n in (2048,4096,8192,16384) if n>=estimate+cap+128 and n<=max(8192,window)),window)
    available=window-estimate-128
    if available<128:raise RuntimeError('Contexto excede orçamento OP36; nenhuma fonte foi truncada.')
    opts.update(num_ctx=window,num_predict=min(opts['num_predict'],cap,available))
    data.setdefault('keep_alive','2m')
def recovery_route(url,data,kind):
    # /api/generate is a documented alternate Ollama interface, not a new model.
    # Translate ONLY the exact two-text-message shape produced by server.ask.
    # Other requests (tools, images, history roles, etc.) are never translated.
    messages=data.get('messages')
    if kind in ('erro_upstream_nao_classificado','parser_upstream') and isinstance(messages,list) and len(messages)==2 and set(data)<= {'model','stream','messages','options','format','keep_alive'}:
        if all(isinstance(m,dict) and set(m)=={'role','content'} and isinstance(m['content'],str) for m in messages) and [m['role'] for m in messages]==['system','user']:
            alt={k:v for k,v in data.items() if k!='messages'}
            alt.update(system=messages[0]['content'],prompt=messages[1]['content'])
            return url.removesuffix('/api/chat')+'/api/generate',alt
    return url,data

def transport(jm,url,data,timeout):
    check_job(jm); outer=jm.LOCAL.job_control; inner=getattr(jm.LOCAL,'control',None)
    # Keep existing stricter deadlines and cancellation gates.
    class Either:
        def is_set(self):return outer[0].is_set() or bool(inner and inner[0].is_set())
    jm.LOCAL.control=(Either(),min(outer[1],inner[1]) if inner else outer[1])
    cap=min(timeout,getattr(jm.LOCAL,'call_limit',jm.limits()[1] if inner and not getattr(jm.LOCAL,'production_mode',False) else timeout),bounded('FDN_OP36_CALL_SECONDS',240,15,900))
    if not data:cap=min(cap,15)
    if data and url.endswith('/api/chat') and getattr(jm.LOCAL,'job_operation','')=='chat':cap=min(cap,180)
    previous_phase=getattr(jm.LOCAL,'transport_phase',None)
    operation=getattr(jm.LOCAL,'job_operation','')
    label='JEV' if inner and not getattr(jm.LOCAL,'production_mode',False) else 'Orquestrador' if operation=='chat' else 'Inferência local'
    jm.LOCAL.transport_phase=label
    if data and url.endswith('/api/chat'):
        data=dict(data,stream=True)
    info={'component':label,'call_limit_s':cap,'phase':'Inferência local' if data else 'Verificando modelo','model':(data or {}).get('model',''),'max_tokens':(data or {}).get('options',{}).get('num_predict')}
    feedback=getattr(jm.LOCAL,'job_feedback',lambda x:None);feedback(info);start=time.monotonic()
    try:
        # Replay only a pure, explicitly failed inference, never an operation or a
        # user message. Do not retry client timeout, cancellation, malformed protocol,
        # incomplete EOF or deterministic capacity/contract errors.
        history=[]; call_end=start+cap
        try:
            result=jm.request(url,data,cap)
        except jm.TransportError as first:
            diag=first.usage.get('transport',{})
            retryable=(bool(data) and url.endswith('/api/chat') and first.code=='stream_erro'
                       and diag.get('upstream_kind') in ('erro_upstream_nao_classificado','conexao_upstream','runner','parser_upstream'))
            remaining=min(call_end,jm.LOCAL.control[1])-time.monotonic()
            if not retryable or remaining<30:raise
            history.append(dict(diag,attempt=1,endpoint='/api/chat'))
            retry_url,retry_data=recovery_route(url,data,diag.get('upstream_kind'))
            endpoint='/api/generate' if retry_url.endswith('/api/generate') else '/api/chat'
            check_job(jm);jm.check()
            feedback(dict(info,phase='Recuperação de inferência (2/2)',transport=history[0],retry_endpoint=endpoint))
            log.warning('REC02 replay de inferência: %s',json.dumps(history[0],ensure_ascii=False))
            try:
                result=jm.request(retry_url,retry_data,min(cap,remaining))
            except (jm.TransportError,jm.Interrupted) as second:
                usage=getattr(second,'usage',{})
                usage['transport_attempts']=history+[dict(usage.get('transport',{}),attempt=2,endpoint=endpoint,code=getattr(second,'code',None))]
                second.usage=usage
                raise
            result=dict(result,transport_attempts=history+[{'attempt':2,'state':'received','endpoint':endpoint}])
        check_job(jm)
        info=dict(info,phase='Resposta recebida',seconds=round(time.monotonic()-start,2),tokens=result.get('eval_count'),reason=result.get('done_reason'),transport_attempts=result.get('transport_attempts',[]))
        log.warning('OP36 %s',json.dumps(info,ensure_ascii=False));feedback(info);return result
    except Exception as e:
        diag=getattr(e,'usage',{}).get('transport',{})
        safe={k:diag[k] for k in ('status','upstream_kind','upstream_hash','received_chunks','received_chars','received_bytes','call_timeout_s') if k in diag}
        info=dict(info,phase='Chamada interrompida ou inválida',seconds=round(time.monotonic()-start,2),code=getattr(e,'code',None),transport=safe);feedback(info);log.warning('OP36 %s',json.dumps(info,ensure_ascii=False));raise
    finally:
        if previous_phase is None:del jm.LOCAL.transport_phase
        else:jm.LOCAL.transport_phase=previous_phase
        if inner is None:del jm.LOCAL.control
        else:jm.LOCAL.control=inner
