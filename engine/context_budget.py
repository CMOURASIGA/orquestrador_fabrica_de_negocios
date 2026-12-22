"""Prepare bounded model input without modifying authoritative sources."""
import copy, hashlib, json, re

def serialize(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':'))

def estimate(system,ctx):
    return (len((system+serialize(ctx)).encode('utf8'))+2)//3+256

def prepare(system,context,window):
    work=copy.deepcopy({k:v for k,v in context.items() if k not in ('auditoria_contexto_producao','politica_producao')})
    audit={'janela':window,'estimativa_original':estimate(system,work),'recortes':[],'duplicatas':0}
    source=work.get('fonte_humana','')
    if isinstance(source,str):
        kept=[]
        for m in work.get('conversas_anteriores',[]):
            if isinstance(m,dict) and all(not v or (isinstance(v,str) and v in source) for v in m.values()):audit['duplicatas']+=1
            else:kept.append(m)
        if 'conversas_anteriores' in work:work['conversas_anteriores']=kept
    # Keep the entire original source, human memory, facts, scope and notes.
    reserve=min(2048,window//3)
    target=window-reserve-128
    if estimate(system,work)>target:
        deps=work.get('dependencias_confirmadas',[])
        docs=[]
        for i,d in enumerate(deps):
            body=d.get('entregavel_aprovado')
            if not isinstance(body,str) or not body:continue
            d['entregavel_aprovado']=''
            d['referencia_parcial']=True
            d['hash_integral']=hashlib.sha256(body.encode()).hexdigest()
            # Literal lines, retain position; never present a selected line as a new fact.
            lines=[(n,x) for n,x in enumerate(body.splitlines(),1) if x.strip()]
            docs.append((i,d,body,lines,[]))
        if docs:
            work['aviso_recortes']='Referências aprovadas parciais: trechos literais, não fontes originais. Não suponha conteúdo omitido; registre lacunas e solicite consulta ao documento integral quando necessário.'
            # Prefer task-specific lines, with a minimum representation for every dependency.
            words=set(re.findall(r'\w{4,}',(work.get('solicitacao_humana','')+' '+work.get('tarefa','')).lower()))
            ranked=[]
            for i,d,body,lines,chosen in docs:
                ranked.append(sorted(lines,key=lambda item:(-len(words & set(re.findall(r'\w{4,}',item[1].lower()))),item[0])))
            for j in range(max(map(len,ranked),default=0)):
                for k,(i,d,body,lines,chosen) in enumerate(docs):
                    if j>=len(ranked[k]):continue
                    item=ranked[k][j];chosen.append(item)
                    d['entregavel_aprovado']='\n'.join(f'[linha {n}] {v}' for n,v in sorted(chosen))
                    if estimate(system,work)>target:
                        chosen.pop();d['entregavel_aprovado']='\n'.join(f'[linha {n}] {v}' for n,v in sorted(chosen))
            for i,d,body,lines,chosen in docs:
                if not chosen:raise RuntimeError('Contexto insuficiente para representar todas as dependências; fontes integrais preservadas.')
                audit['recortes'].append({'etapa':d.get('etapa',str(i+1)),'hash':d['hash_integral'],'linhas':sorted(n for n,v in chosen),'total_linhas':len(body.splitlines())})
    audit['estimativa_enviada']=estimate(system,work)
    if audit['estimativa_enviada']>window-128-512:raise RuntimeError('Contexto de produção excede orçamento estimado: fontes humanas e referências obrigatórias não cabem; nenhuma fonte humana truncada.')
    return work,audit
