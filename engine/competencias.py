"""Catálogo versionado em código. Roteamento conservador por título, sem inferir execução externa."""
import copy,re,unicodedata

def cap(name,pattern,deliverable,scope,sections=(),criteria=(),guide=None):
    return dict(name=name,pattern=pattern,deliverable=deliverable,scope=scope,sections=list(sections),criteria=list(criteria),guide=guide)

CATALOG={
 'discovery':cap('Discovery / Analista de negócios',r'\b(?:discovery|definir escopo|definicao d[eo] escopo|entender necessidade|diagnostico inicial)\b','Documento de Discovery','Consolidar objetivos, escopo, processos, problemas, responsabilidades, indicadores, alternativas tecnológicas, riscos e lacunas; distinguir fatos e hipóteses.'),
 'process':cap('Analista de Processos',r'\b(?:mapear|mapeamento|desenho|desenhar|modelar|diagramar|diagramacao)\b.*\b(?:processos?|fluxos?|as is|to be)\b|\b(?:as is|to be)\b','Mapa de processo textual','Documentar fluxo, papéis, entradas, saídas, decisões e lacunas; diferenciar processo atual informado de proposta futura.',('fluxo','responsab|pap[eé]is','lacuna|validac'),('Coerência do fluxo','Identificação de papéis e decisões'),'Elabore um mapa de processo textual em Markdown, não BPMN executável. Inclua seções Fluxo, Responsabilidades e Lacunas para validação. Use no máximo 8 ações e 350 palavras, sem introdução longa. Não invente atividades atuais. Liste cada ação confirmada uma única vez; retorno condicional não é sequência repetida. Identifique lacunas como perguntas, não como fatos negativos. Separe AS IS de propostas TO BE. Cite trecho da fonte para cada ação atual.'),
 'diagnosis':cap('Especialista em Diagnóstico',r'\b(?:analisar|analise|diagnosticar|diagnostico)\b.*\b(?:problemas?|causas?|riscos?|gargalos?)\b','Diagnóstico de causas e riscos','Relacionar problemas, evidências, hipóteses de causa, impactos e riscos; propor verificações.',('problema','causa','risco','verifica|lacuna'),('Qualidade da análise causal','Adequação dos riscos'),'Produza diagnóstico com seções Problemas, Causas hipotéticas, Riscos e Verificações. Não atribua causalidade sem evidência.'),
 'governance':cap('Especialista em Governança',r'\b(?:stakeholders?|responsabilidades?|governanca|raci|papeis|controles?)\b','Matriz de responsabilidades e controles','Identificar partes interessadas, responsabilidades atuais e propostas, controles e decisões a validar.',('responsab|raci','controle','validac|lacuna'),('Coerência de responsabilidades','Adequação dos controles'),'Produza matriz proposta de papéis e responsabilidades, controles e validação. Não atribua responsabilidade como fato sem fonte.'),
 'requirements':cap('Analista de Requisitos',r'\brequisitos?\b','Catálogo de requisitos','Especificar necessidades e requisitos de negócio, funcionais e não funcionais quando pertinentes; incluir critérios de aceite e lacunas.',('requisito','aceite','lacuna|validac'),('Rastreabilidade dos requisitos','Critérios de aceite verificáveis'),'Produza catálogo identificável de requisitos, critérios de aceite e lacunas. Diferencie necessidade confirmada de requisito proposto. Use tabela compacta de até 8 requisitos prioritários, com ID, fonte, requisito, aceite verificável e lacuna. Não repita linhas. Não imponha prazo, tecnologia ou automatização como requisito confirmado; marque metas e opções como propostas a validar.'),
 'metrics':cap('Analista de Dados',r'\b(?:indicadores?|kpis?|metricas?)\b','Catálogo de indicadores','Definir objetivo, fórmula, fonte, periodicidade e responsável proposto de cada indicador; não inventar valores de referência.',('indicador|metrica','formula|f[oó]rmula','fonte','responsab'),('Definição e cálculo dos indicadores','Viabilidade de coleta'),'Produza catálogo de indicadores com fórmula, unidade, fonte, frequência, responsável proposto e limitações. Não invente baselines. Priorize até 6 indicadores vinculados a problemas da fonte. Para cada fórmula, defina numerador, denominador, período, regra de denominador zero e marcos temporais quando aplicável. Indique fonte de dados proposta e responsável a confirmar. Para percentual multiplique a razão por 100; denominador zero significa indisponível, não zero.'),
 'architecture':cap('Arquiteto de Soluções',r'\b(?:alternativas?|solucoes?|viabilidade)\b','Estudo comparativo de alternativas','Comparar melhorias de processo, recursos existentes e alternativas tecnológicas com critérios, riscos e decisão humana; sem assumir contratação.',('alternativa','criterio|crit[eé]rio','risco','decis[aã]o'),('Comparabilidade das alternativas','Respeito às restrições e decisão humana'),'Produza estudo comparativo de alternativas, incluindo não adquirir um sistema, critérios, riscos e decisão humana. Não invente preços, funcionalidades de produtos ou compromissos.'),
 'implementation':cap('Gerente de Projetos',r'\b(?:implementacao|implantacao|planejamento das melhorias|plano de acao)\b','Plano de implementação','Organizar ações, dependências, responsabilidades, critérios de aceite e decisões; não assumir prazos ou custos.',('a[cç][oõ]es|atividades','depend[eê]ncias','aceite','responsab'),('Coerência do plano de implementação','Dependências e critérios de aceite'),'Produza plano de implementação em Markdown com atividades, dependências, responsáveis propostos, critérios de aceite e lacunas. Não confirme prazos sem dados.'),
 'story':cap('Storytelling',r'\b(?:storytelling|apresentacao|narrativa)\b','Storytelling','Comunicar entendimento sem afirmar aceite.'),
 'proposal':cap('Proposta comercial',r'\b(?:proposta comercial|orcamento comercial|condicoes comerciais)\b','Proposta comercial','Formalizar escopo comercial e condições confirmadas.'),
 'report':cap('Status Report',r'\b(?:status report|relatorio de acompanhamento|relatorio de progresso|situacao do projeto|progresso do projeto|relatorio de status)\b|^relatorio$','Status Report','Comunicar situação e avanços confirmados.'),
 'manual':cap('Atividade humana / competência não integrada',r'\b(?:validar entendimento|validacao com o cliente|validar com o cliente|entrevistar|agendar|aprovar|aceite do cliente)\b','Registro de validação humana','Registrar evidência e decisão humana; não presumir aceite ou ação externa.')}

def norm(s):return ''.join(c for c in unicodedata.normalize('NFKD',s.casefold()) if not unicodedata.combining(c))

def classify(title):
    t=norm(title)
    if not re.search(CATALOG['manual']['pattern'],t):
        for k,pattern in [('discovery',r'entendimento (?:do|de) cliente|entendimento do negocio|levantamento inicial'),('architecture',r'(?:analise|avaliacao|diagnostico) (?:d[eo]s? )?sistemas?|recomendacoes? de melhorias?'),('diagnosis',r'identificacao de problemas'),('metrics',r'\banalise de dados\b'),('manual',r'\bvalidacao (?:das|de) recomendacoes\b')]:
            if re.search(pattern,t):return k
    # Human decisions and technical future mapping take precedence over broad keywords.
    for k in ('manual','discovery','requirements','metrics','process','diagnosis','governance','architecture','implementation','story','proposal','report'):
        if re.search(CATALOG[k]['pattern'],t):return k
    return None

def routing_issue(title,stage,deliverable='',scope=''):
    expected=classify(title)
    if stage=='manual':return 'Competência integrada disponível' if expected in ('discovery','metrics') else None
    if expected and expected!=stage:return 'Competência incompatível: '+CATALOG[expected]['name']
    if not expected and stage=='proposal':return 'Intenção comercial não demonstrada no título.'
    if not expected and stage not in ('discovery','manual') and not re.search(CATALOG[stage]['pattern'],norm(deliverable)):return 'Competência não demonstrada; revisão necessária.'
    return None

def route_plan(plan,upgrade_manual=False):
    result=copy.deepcopy(plan);steps=result['etapas'];known=[]
    for i,t in enumerate(steps,1):
        old=t['tipo'];expected=classify(t['titulo'])
        new=expected or ('manual' if routing_issue(t['titulo'],old,t['entregavel'],t['escopo']) else old)
        if old=='manual' and not upgrade_manual and expected not in ('discovery','metrics'):new='manual'
        if new!=old or (expected and new not in ('manual','discovery','report','story','proposal')) or (upgrade_manual and expected and new!='manual'):
            cap=CATALOG[new];t['tipo']=new;t['entregavel']=cap['deliverable'];t['escopo']=cap['scope']
            if new=='manual' and not expected:
                original=plan['etapas'][i-1];t['entregavel']=original['entregavel'];t['escopo']=original['escopo']+' Competência não demonstrada: requer execução ou validação humana.'
            if new=='process' and re.search(r'to be|futuro',norm(t['titulo'])):t['entregavel']='Mapa TO BE textual';t['escopo']='Desenhar fluxo futuro condicionado à decisão humana sobre alternativas, com papéis, controles, entradas, saídas e lacunas.'
            elif new=='process':t['entregavel']='Mapa AS IS textual'
        if expected=='manual':
            t['tipo']='manual';t['entregavel']='Registro de validação humana';t['escopo']=CATALOG['manual']['scope']
        # Add known semantic prerequisites only where the predecessor actually exists.
        required={'process':('discovery',),'governance':('discovery',),'diagnosis':('process',),'requirements':('discovery','process','diagnosis','governance'),'architecture':('diagnosis','requirements','manual'),'metrics':('process','governance','diagnosis'),'implementation':('architecture',)}.get(new,())
        if expected=='manual' and 'valid' in norm(t['titulo']):required=('requirements',)
        if expected=='manual' and re.search(r'validacao (?:das|de) recomendacoes',norm(t['titulo'])):required=('architecture','story')
        if new=='process' and 'futuro' in norm(t['titulo']):required=('architecture',)
        deps=set(t['dependencias']);deps.update(j for j,k in known if k in required);t['dependencias']=sorted(deps)
        title=norm(t['titulo'])
        if new=='architecture' and re.search(r'(?:analise|avaliacao|diagnostico).*sistemas?',title):
            t['entregavel']='Diagnóstico dos sistemas existentes e alternativas';t['escopo']='Avaliar sistemas informados, interfaces, limitações e integração; distinguir lacunas e alternativas propostas, sem decidir aquisição ou implantação.'
            t['dependencias']=sorted(set(t['dependencias'])|{j for j,k in known if k in ('discovery','process')})
        if new=='architecture' and re.search(r'recomendacoes? de melhorias?',title):
            t['entregavel']='Recomendações de melhoria fundamentadas';t['escopo']='Consolidar processos, responsabilidades, indicadores, diagnóstico e alternativas tecnológicas; priorizar recomendações com evidências, riscos e critérios de decisão humana, sem compromisso de implantação.'
            t['dependencias']=sorted(set(t['dependencias'])|{j for j,k in known})
        if new=='story' and re.search(r'documentacao|executiv|final|consolida',title):
            t['entregavel']='Apresentação executiva do diagnóstico';t['escopo']='Consolidar evidências, processos, diagnóstico, indicadores e recomendações aprovadas; explicitar lacunas e decisões pendentes, sem afirmar aceite.'
            t['dependencias']=sorted(set(t['dependencias'])|{j for j,k in known})
        if new=='diagnosis' and 'identificacao de problemas' in title:t['dependencias']=sorted(set(t['dependencias'])|{j for j,k in known if k in ('discovery','process','architecture')})
        known.append((i,new))
    return result


# REC03.1: explicit human decision boundaries and preservation of valid structured plans.
def future_process(title):
    return bool(re.search(r'\b(?:to be|processo futuro|fluxo futuro)\b',norm(title)))

def classify_rec31(title):
    t=norm(title)
    if re.search(r'\b(?:decisoes? da diretoria|decisao humana|revisao humana|validacao (?:humana|do processo|das evidencias)|aprovacao|aceite do cliente)\b',t):return 'manual'
    if future_process(title):return 'process'
    if re.search(r'\b(?:acompanhamento das atividades|acompanhamento dos documentos|relatorios? periodicos|status report)\b',t):return 'report'
    return classify(title)

def routing_issue_rec31(title,stage,deliverable='',scope=''):
    expected=classify_rec31(title)
    if expected and stage!=expected:
        # A human gate must remain human; unrelated broad keywords do not override it.
        if stage=='manual' and expected not in ('process','report','discovery','metrics'):return None
        return 'Competência incompatível: '+CATALOG[expected]['name']
    if stage=='manual' or expected==stage:return None
    return routing_issue(title,stage,deliverable,scope)

def route_plan_rec31(plan,upgrade_manual=False):
    result=copy.deepcopy(plan)
    for t in result['etapas']:
        t['titulo']=re.sub(r'^\s*\d+\.\s*','',t['titulo'])
        expected=classify_rec31(t['titulo']);old=t['tipo']
        if old=='manual' and expected not in ('process','report','discovery','metrics'):continue
        if expected and expected!=old:
            t['tipo']=expected
            if old=='manual' and expected!='manual':
                t['escopo']=t['escopo'].replace(' Competência não demonstrada: requer execução ou validação humana.','')
            elif expected=='manual':
                t['escopo']+=' Decisão e registro exclusivamente humanos.'
        elif routing_issue_rec31(t['titulo'],old,t['entregavel'],t['escopo']):
            # Uncertain routes are blocked by routing_issue_rec31, not silently converted.
            continue
    return result
