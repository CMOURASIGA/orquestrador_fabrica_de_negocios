"""Section contracts for plan production. Structural assurance, not semantic certification."""
import json,re,unicodedata
CONTRACTS={
'discovery': [('contexto','Contexto e fatos','Fatos e fontes humanas'),('objetivos','Objetivos e escopo','Objetivos, inclusões e exclusões'),('necessidades','Necessidades e hipóteses','Separar necessidades e hipóteses'),('lacunas','Lacunas','Perguntas, prioridade proposta e justificativa'),('riscos','Riscos','Riscos potenciais e tratamento'),('passos','Próximos passos','Ações propostas e decisões humanas')],
'process':[('fluxo','Fluxo','Ações atuais com evidências, em ordem; não inventar'),('responsabilidades','Responsabilidades','Papéis informados e a confirmar'),('entradas_saidas','Entradas e saídas','Por atividade; explicitar desconhecidos'),('decisoes','Decisões e controles','Controles, exceções e decisões conhecidos ou perguntas específicas'),('lacunas','Lacunas','Perguntas de validação; separar propostas futuras')],
'architecture':[('sistemas','Sistemas e interfaces','Sistemas, usos, interfaces e limitações conhecidas ou desconhecidas. Para recomendações de melhoria, consolide também processos, responsabilidades, causas e indicadores pertinentes'),('alternativas','Alternativas','Liste 2 a 4 opções concretas, pelo menos uma sem aquisição; classe sem_aquisicao ou outra. Propostas, benefícios esperados e limitações por opção; não decidir implantação'),('criterios','Critérios','Liste 2 a 4 critérios: aplicação comparativa às opções e dados a validar; não inventar pontuação'),('riscos','Riscos','Liste riscos potenciais específicos e verificações ou mitigação'),('decisao','Decisão humana pendente','Questões para decisão humana e condições para recomendar')],
'diagnosis':[('problemas','Problemas e evidências','Relacionar problemas e fontes'),('causas','Causas hipotéticas','Hipóteses distintas de fatos e testes'),('riscos','Riscos e impactos','Impactos conhecidos ou potenciais, sem quantificar sem fonte'),('verificacoes','Verificações','Perguntas e verificações específicas')],
'governance':[('responsabilidades','Responsabilidades','Papéis atuais e propostos distintos'),('controles','Controles','Controles existentes e propostas'),('validacao','Validação e lacunas','Decisões humanas e perguntas')],
'requirements':[('requisitos','Requisitos','Até 8 requisitos identificados, tipo, fonte, requisito proposto, aceite verificável e lacuna. Não confundir necessidade relatada com solução decidida'),('aceite','Critérios de aceite','Critérios verificáveis vinculados aos requisitos'),('lacunas','Lacunas','Perguntas específicas e validação')],
'metrics':[('indicadores','Indicadores','Liste até 6 indicadores ligados a problemas da fonte; objetivo, fórmula verificável, unidade, fonte proposta, periodicidade, responsável proposto e limitações. Para razão, defina numerador, denominador, período e regra de denominador zero; para percentual multiplique por 100. Sem baselines inventadas')],
'implementation':[('atividades','Atividades','Escopo e ações condicionadas à decisão'),('dependencias','Dependências','Sequência e pré-condições'),('aceite','Critérios de aceite','Critérios verificáveis'),('responsabilidades','Responsabilidades','Papéis propostos e decisões pendentes'),('riscos','Riscos e lacunas','Riscos e dados desconhecidos')],
'story':[('contexto','Contexto','Situação e objetivo'),('evidencias','Evidências','Fatos e referências aprovadas relevantes'),('conclusoes','Conclusões','Síntese fundamentada; hipóteses e lacunas'),('recomendacoes','Recomendações','Opções e decisões pendentes, sem afirmar aceite')],
'proposal':[('escopo','Escopo e exclusões','Escopo comercial autorizado'),('entregaveis','Entregáveis','Resultados e limites'),('premissas','Premissas e dependências','Condições e lacunas'),('condicoes','Condições comerciais','Somente condições humanas confirmadas; desconhecidos explicitados')],
'report':[('avanco','Avanço e entregas','Somente avanços confirmados'),('riscos','Riscos e impedimentos','Riscos e bloqueios informados'),('passos','Próximos passos','Ações e decisões pendentes')]
}
DATE=re.compile(r'\b(?:\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4}|\d{1,2}/\d{1,2}/\d{4}|\d{4}-\d{2}-\d{2})\b',re.I)
# Typed arrays where formatting or row completeness has operational consequences.
ROWS={
 ('architecture','alternativas'):(2,4,('opcao','classe','proposta','beneficios','limitacoes')),
 ('architecture','criterios'):(2,4,('criterio','comparacao','dado_a_validar')),
 ('architecture','riscos'):(1,5,('risco','verificacao_ou_mitigacao')),
 ('metrics','indicadores'):(1,6,('nome','objetivo','formula','unidade','fonte','periodicidade','responsavel','limitacoes')),
 ('requirements','requisitos'):(1,8,('id','tipo','fonte','requisito','aceite','lacuna')),
}
PLACEHOLDER=re.compile(r'[^\w]*(?:não informado|a confirmar|desconhecido|n/a|pendente|não aplicável|sem dados)[^\w]*',re.I)
CLASSES_RC706=('sem_aquisicao','aquisicao','contratacao','licenciamento','pendente')

def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.casefold()) if not unicodedata.combining(c))

def classify_causal_evidence(cause, effect, human_sources=()):
    """Activity 4: classify explicit human causal assertions, not objective causality.

    Sources must be trusted human records supplied by the caller as (id, text).
    Only complete, unqualified statements matching both endpoints are accepted.
    Unsupported wording is deliberately left as a hypothesis for human review.
    """
    def normalized(text):
        return ' '.join(norm(text).split()).rstrip('.!?;')

    left, right = normalized(cause), normalized(effect)
    positive = {f'{left} {verb} {right}' for verb in
                ('causa', 'causou', 'provoca', 'provocou', 'resulta em', 'resultou em')}
    negative = {f'{left} {verb} {right}' for verb in
                ('nao causa', 'nao causou', 'nao provoca', 'nao provocou',
                 'nao resulta em', 'nao resultou em')}
    sources = tuple({'id': sid, 'texto': text} for sid, text in human_sources
                    if isinstance(sid, str) and sid.strip() and isinstance(text, str) and text.strip())
    supported, contradicted = [], []
    if left and right and left != right:
        # Match the entire source, not a substring extracted from a qualified,
        # quoted, conditional or otherwise ambiguous passage.
        for source in sources:
            if '?' in source['texto']:
                continue
            statement = normalized(source['texto'])
            if statement in negative:
                contradicted.append(source)
            elif statement in positive:
                supported.append(source)
    if contradicted:
        status = 'contraditoria'
        missing = 'Resolver a contradição entre fontes humanas.' if supported else 'Investigar a evidência contrária antes de concluir causalidade.'
    elif supported:
        status = 'sustentada'
        missing = 'Confirmar a validade da afirmação causal humana; não constitui prova independente.'
    else:
        status = 'hipotese'
        missing = 'Obter fonte humana identificável com vínculo causal explícito entre a causa e o efeito; correlação ou sequência temporal não basta.'
    return {'causa': cause, 'efeito': effect, 'classificacao': status,
            'fontes': list(sources), 'fontes_sustentacao': supported,
            'fontes_contradicao': contradicted, 'verificacao_pendente': missing}


def classify_alternative(row, human_sources):
    """Conservative proposal classification; a literal citation is not semantic proof."""
    result=dict(row)
    declared=row['classe']
    quote=row.get('fonte','').strip()
    reason=row.get('justificativa','').strip()
    # Only human source text, never a prior model-produced document, can support re-use.
    verified=bool(quote and any(quote in text for text in human_sources))
    q=norm(quote)
    proposal=norm(row['opcao']+' '+row['proposta'])
    # Explicit new commitments take precedence over a claim of free reuse.
    if re.search(r'\b(?:contratar|contratacao de|novo contrato|servico terceirizado)\b',proposal) and not re.search(r'\b(?:sem|nao)\s+(?:contratar|contratacao)',proposal):
        category='contratacao'
    elif re.search(r'\b(?:nova licenca|novas licencas|novo licenciamento|licenca adicional|licencas adicionais|licenca paga|assinar um plano|assinatura paga)\b',proposal):
        category='licenciamento'
    elif re.search(r'\b(?:adquirir|comprar|aquisicao de|compra de)\b',proposal) and not re.search(r'\b(?:sem|nao)\s+(?:adquirir|comprar|aquisicao)',proposal):
        category='aquisicao'
    elif declared in ('aquisicao','contratacao','licenciamento'):
        category=declared
    else:
        rights=bool(re.search(r'\b(?:direito de uso (?:ja )?(?:confirmado|disponivel|incluido)|licenca (?:ja )?(?:vigente|disponivel|inclui))\b',q))
        cost=bool(re.search(r'\b(?:sem custo adicional|custo adicional zero|sem custo incremental)\b',q))
        uncertain=bool(re.search(r'\b(?:nao|incerto|pendente|a confirmar|a verificar|desconhecido|hipotese|se houver)\b',q))
        limits=norm(row['limitacoes'])
        unresolved=bool(re.search(r'\b(?:custos?|licencas?|permissoes|direitos?)\b.{0,60}\b(?:a confirmar|a verificar|a levantar|desconhecid\w*|pendente\w*)\b',limits))
        # Require a literal positive source naming the resource, not merely a generic assertion.
        resource_words=set(re.findall(r'[a-z0-9]{3,}',proposal))-{'para','com','sem','dos','das','uma','uso','atual','atuais','existente','existentes','reutilizar','reuso','usar','manter','avaliar','sistemas','sistema','recursos','recurso','licenca','direito','custo','confirmado','disponivel','adicional'}
        linked=bool(resource_words & set(re.findall(r'[a-z0-9]{3,}',q)))
        category='sem_aquisicao' if declared=='sem_aquisicao' and verified and rights and cost and linked and not uncertain and not unresolved else 'pendente'
    result['classe']=category
    result['fonte']=('Fonte humana literal: '+quote) if verified else ('Fonte não verificada: '+quote if quote else 'Fonte humana não informada')
    result['justificativa']=(reason+' | ' if reason else '')+('Reuso com direito de uso e ausência de custo adicional indicados na fonte; sujeito à conferência humana.' if category=='sem_aquisicao' else 'Proposta de '+category+'; custo e condições de uso a confirmar.' if category!='pendente' else 'Direito de uso e/ou custo adicional não demonstrados para esta opção; avaliação pendente.')
    return result

def schema(stage,keys,classification=False,causal=False,metrics=False):
    props={}
    for k in keys:
        spec=(1,6,('causa','efeito')) if causal and (stage,k)==('diagnosis','causas') else ROWS.get((stage,k))
        if not spec:props[k]={'type':'string'};continue
        lo,hi,fields=spec;items={f:{'type':'string'} for f in fields}
        if 'classe' in items:
            items['classe']['enum']=list(CLASSES_RC706) if classification else ['sem_aquisicao','outra']
            if classification:items.update({'fonte':{'type':'string'},'justificativa':{'type':'string'}})
        if metrics and (stage,k)==('metrics','indicadores'):items['periodo']={'type':'string'}
        props[k]={'type':'array','minItems':lo,'maxItems':hi,'items':{'type':'object','properties':items,'required':list(fields),'additionalProperties':False}}
    return {'type':'object','properties':props,'required':list(keys),'additionalProperties':False}
def validate_value(stage,k,v,sources,classification=False,causal=False,metrics=False):
    spec=(1,6,('causa','efeito')) if causal and (stage,k)==('diagnosis','causas') else ROWS.get((stage,k))
    if spec:
        lo,hi,fields=spec
        if not isinstance(v,list) or not lo<=len(v)<=hi:return 'Quantidade de registros incompatível'
        for row in v:
            if not isinstance(row,dict) or not set(fields)<=set(row) or set(row)-set(fields)-({'fonte','justificativa'} if classification and (stage,k)==('architecture','alternativas') else {'periodo'} if metrics and (stage,k)==('metrics','indicadores') else set()):return 'Campos do registro incompletos ou extras'
            if any(not isinstance(x,str) or not x.strip() or len(x)>2000 for x in row.values()):return 'Registro vazio ou inválido'
            # A missing datum may be explicitly unknown; analytical fields must do more than say "pendente".
            if any(PLACEHOLDER.fullmatch(row[f].strip()) for f in fields if f not in ('fonte','lacuna','periodicidade','responsavel','limitacoes','unidade') and not (classification and (stage,k)==('architecture','alternativas') and f=='classe')):return 'Registro analítico sem conteúdo específico'
        identities=[re.sub(r'\W+','',(' '.join(row[f] for f in fields) if causal and (stage,k)==('diagnosis','causas') else row[fields[0]]).casefold()) for row in v]
        if any(not x for x in identities) or len(identities)!=len(set(identities)):return 'Registros duplicados ou sem identificação'
        if (stage,k)==('architecture','alternativas'):
            if classification:
                if any(row['classe'] not in (*CLASSES_RC706,'outra') for row in v):return 'Classes inválidas'
            elif any(row['classe'] not in ('sem_aquisicao','outra') for row in v) or not any(row['classe']=='sem_aquisicao' for row in v):return 'Inclua opção sem aquisição e classes válidas'
        text='\n'.join(x for row in v for x in row.values())
    else:
        if not isinstance(v,str) or len(v.strip())<24 or len(v)>12000 or PLACEHOLDER.fullmatch(v.strip()):return 'Conteúdo ausente ou insuficiente'
        text=v
        # The engine owns the headings. Values may use lists, bold and tables, not additional section headings.
        if re.search(r'(?m)^\s*#{1,6}\s+',text):return 'Não inclua cabeçalhos nos valores; o motor monta as seções'
    if any(m.group().casefold() not in sources.casefold() for m in DATE.finditer(text)):return 'Data sem correspondência literal nas fontes humanas'
    if re.search(r'(?im)^\s*(?:#{1,6}\s*)?(?:parecer jev|rubrica jev|avaliação jev)\b',text):return 'Parecer não pertence ao documento'
    return None
def parse(raw,stage,keys,sources,classification=False,human_sources=(),causal=False,causal_sources=(),metrics=False,metric_sources=()):
    try: obj=json.loads(raw)
    except (ValueError,TypeError):return {},{k:'JSON inválido' for k in keys}
    if not isinstance(obj,dict) or set(obj)-set(keys):return {},{k:'Campos fora do contrato' for k in keys}
    good={};bad={}
    for k in keys:
        v=obj.get(k);error=validate_value(stage,k,v,sources,classification,causal,metrics)
        if error:bad[k]=error
        elif metrics and (stage,k)==('metrics','indicadores'):
            from metric_validation import validate_indicator
            good[k]=[validate_indicator(row,metric_sources) for row in v]
        elif causal and (stage,k)==('diagnosis','causas'):good[k]=[classify_causal_evidence(row['causa'],row['efeito'],causal_sources) for row in v]
        else:good[k]=[classify_alternative(row,human_sources) for row in v] if classification and (stage,k)==('architecture','alternativas') else v.strip() if isinstance(v,str) else v
    return good,bad
def cell(s):return ' '.join(s.split()).replace('|','/').replace('<','‹').replace('>','›')
def table(headers,fields,rows):
    return '\n'.join(['| '+' | '.join(headers)+' |','|'+'|'.join('---' for _ in headers)+'|']+['| '+' | '.join(cell(row[f]) for f in fields)+' |' for row in rows])
def render_value(stage,k,value):
    if (stage,k)==('diagnosis','causas') and isinstance(value,list):
        return '\n\n'.join('**Proposição '+str(i)+'**\n'+'\n'.join('- '+label+': '+cell(text) for label,text in [('Causa proposta',row['causa']),('Efeito proposto',row['efeito']),('Status causal',row['classificacao']),('Fontes humanas consultadas',', '.join(x['id'] for x in row['fontes']) or 'Nenhuma'),('Referência de sustentação','; '.join(x['id']+': '+x['texto'] for x in row['fontes_sustentacao']) or 'Nenhuma'),('Referência contraditória','; '.join(x['id']+': '+x['texto'] for x in row['fontes_contradicao']) or 'Nenhuma'),('Lacuna / verificação pendente',row['verificacao_pendente'])]) for i,row in enumerate(value,1))
    if (stage,k)==('architecture','alternativas'):
        fields=ROWS[stage,k][2];headers=('Opção','Classe','Proposta','Benefícios esperados','Limitações')
        if all('fonte' in row and 'justificativa' in row for row in value):fields+=('fonte','justificativa');headers+=('Fonte','Justificativa da classificação')
        return table(headers,fields,value)
    if (stage,k)==('architecture','criterios'):
        return table(('Critério','Comparação','Dado a validar'),ROWS[stage,k][2],value)
    if (stage,k)==('architecture','riscos'):
        return table(('Risco potencial','Verificação ou mitigação'),ROWS[stage,k][2],value)
    if (stage,k)==('requirements','requisitos'):
        return table(('ID','Tipo','Fonte','Requisito','Aceite','Lacuna'),ROWS[stage,k][2],value)
    if (stage,k)==('metrics','indicadores'):
        return '\n\n'.join('### Indicador '+str(i)+': '+cell(row['nome'])+'\n'+'\n'.join('- '+label+': '+cell(row[key]) for key,label in [('objetivo','Objetivo'),('formula','Fórmula'),('unidade','Unidade'),('fonte','Fonte'),('periodicidade','Periodicidade'),('responsavel','Responsável'),('limitacoes','Limitações')]) + ('\n- Período: '+cell(row.get('periodo','Não confirmado'))+'\n- Status do cálculo: '+row['status_calculo']+'\n- Resultado calculado: '+(row['valor_calculado'] if row['valor_calculado'] is not None else 'Indisponível')+'\n- Origem verificada: '+cell(row.get('origem_dados','Não confirmada'))+'\n- Lacuna: '+cell(row['lacuna'] or 'Nenhuma no cálculo') if 'status_calculo' in row else '') for i,row in enumerate(value,1))
    return value

def render(title,stage,values):
    return '# '+title.replace('\n',' ')+'\n\n'+'\n\n'.join('## '+label+'\n\n'+render_value(stage,k,values[k]) for k,label,_ in CONTRACTS[stage])+'\n'
