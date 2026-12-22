"""Conservative operational checks. No inference of missing human facts."""
import re, unicodedata
from collections import Counter

def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.casefold()) if not unicodedata.combining(c))

def repetitive(text):
    words=re.findall(r'\w+',norm(text))
    if len(words)<48:return False
    counts=Counter(tuple(words[i:i+12]) for i in range(len(words)-11))
    return max(counts.values(),default=0)>=4

def process_issue(key,text):
    if repetitive(text):return 'Conteúdo repetitivo; liste cada informação uma única vez.'
    if key=='fluxo':
        s=norm(text)
        # A sequence of consultation phases is not an observed business workflow.
        markers=(r'\bdiscovery\b|entendimento do contexto',r'\bmapeamento (?:de|dos) processos\b',r'\banalise (?:de|dos) sistemas\b',r'\b(?:definicao|analise) (?:de|dos) indicadores\b',r'\b(?:apresentacao|elaboracao) (?:das|de) recomendacoes\b')
        if sum(bool(re.search(p,s)) for p in markers)>=3:
            return 'Fluxo da consultoria, não fluxo AS IS do negócio. Descreva ações operacionais informadas e lacunas de sequência; não descreva fases do projeto.'
    return None

RESTRICTION=re.compile(r'\b(?:n[aã]o\s+(?:autoriz\w*|temos\s+or[cç]amento|existe\s+or[cç]amento)|or[cç]amento\s+(?:ainda\s+)?n[aã]o\s+definido)\b',re.I)
NEUTRAL=re.compile(r'\bn[aã]o\s+autoriz\w*\b[^.!?\n]{0,240}\b(?:aquisi[cç][aã]o|substitui[cç][aã]o|desenvolvimento|implanta[cç][aã]o|implementa[cç][aã]o)\b',re.I)

def human_text(context):
    parts=[context.get(k,'') for k in ('fonte_humana','confirmacao_humana','condicoes_comerciais')]
    parts.extend(x.get('solicitacao','') for x in context.get('conversas_anteriores',[]) if isinstance(x,dict))
    return '\n'.join(x for x in parts if isinstance(x,str))

def explicit_limits(context):
    return list(dict.fromkeys(s.strip() for s in re.split(r'(?<=[.!?])\s+|\n+',human_text(context)) if RESTRICTION.search(s) and s.strip()))

def fact_issues(text,context):
    src=norm(human_text(context));out=norm(text)
    # Narrow, evidence-backed contradiction check; not general semantic certification.
    autonomous=bool(re.search(r'(?:unidade|clinica)\s+(?:possui|tem)\s+autonomia administrativa|autonomia administrativa (?:em|de) cada',src))
    central_finance=bool(re.search(r'(?:diretoria|gestao) financeira\s+(?:esta |e )?centralizada',src))
    if autonomous and central_finance and re.search(r'(?:autonomia administrativa|gestao administrativa|administracao administrativa)\s*(?:(?:das|de|nas)\s+(?:clinicas|unidades)\s*)?(?:,\s*)?(?:(?:e|esta|fica|foi|seria)\s+)?centralizad[ao]',out):
        return ['Contradição com fonte humana: autonomia administrativa das unidades; centralização financeira na matriz.']
    return []

def discovery_issues(text,context):
    errors=fact_issues(text,context)
    if explicit_limits(context):
        s=norm(text)
        if not re.search(r'(?m)^#{1,6}\s+(?:\d+\.\s*)?(?:restricoes|limites)',s):errors.append('Seção explícita de restrições humanas ausente.')
        for token in ('aquisicao','substituicao','desenvolvimento','implantacao','orcamento'):
            if any(token in norm(x) for x in explicit_limits(context)) and token not in s:errors.append('Restrição omitida: '+token)
    return errors

def diagnostic_plan(source,objective):
    """A bounded local proposal only for explicitly diagnostic, multi-area engagements."""
    s=norm(source+'\n'+objective)
    if not (re.search(r'diagnostico|diagnosticar',s) and re.search(r'recomendac|oportunidades de melhoria',s) and re.search(r'process|fluxo',s) and re.search(r'sistema|integrac',s) and re.search(r'indicador|medir|metric',s) and re.search(r'responsab|papeis',s)):return None
    steps=[
      ('Entendimento do Contexto','discovery','Documento Discovery','Consolidar fatos, problemas, objetivos, responsabilidades, restrições e lacunas humanas.',[]),
      ('Mapeamento de Processos','process','Mapa AS IS textual','Mapear o fluxo operacional atual do negócio no escopo informado; ações, responsáveis, entradas, saídas, controles e lacunas.',[1]),
      ('Análise de Sistemas','architecture','Diagnóstico dos sistemas existentes e alternativas','Avaliar sistemas, interfaces e alternativas de integração; distinguir lacunas e propostas, sem decidir aquisição ou implantação.',[1,2]),
      ('Identificação de Problemas','diagnosis','Diagnóstico de causas e riscos','Relacionar problemas, evidências, hipóteses de causa e efeito, impactos e verificações.',[1,2,3]),
      ('Análise de Dados e Indicadores','metrics','Catálogo de indicadores','Definir indicadores, fórmulas, fontes, periodicidade, responsáveis e lacunas; não inventar resultados.',[1,2,3,4]),
      ('Recomendações de Melhoria','architecture','Recomendações de melhoria fundamentadas','Consolidar processos, responsabilidades, sistemas, diagnóstico e indicadores; comparar opções sem comprometer implantação.',[1,2,3,4,5]),
      ('Apresentação executiva','story','Apresentação executiva do diagnóstico','Consolidar evidências, lacunas e recomendações para avaliação da diretoria, sem afirmar aceite.',[1,2,3,4,5,6]),
      ('Validação das Recomendações','manual','Registro de validação humana','Registrar decisão humana sobre recomendações; não presumir aceite nem autorização de implantação.',[3,6,7])]
    return {'resposta':'Plano preliminar elaborado por regras locais a partir do escopo informado. Confira as atividades; nenhuma foi executada ou aprovada.','perguntas':[],'etapas':[dict(zip(('titulo','tipo','entregavel','escopo','dependencias'),x)) for x in steps]}
