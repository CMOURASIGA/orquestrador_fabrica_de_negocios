"""Guard against treating approved reference excerpts as a new specialist deliverable.
Objective checks only: not a semantic certification or substitute for human approval.
"""
import re, unicodedata
from collections import Counter

def norm(value):
    return ''.join(c for c in unicodedata.normalize('NFKD',value.casefold()) if not unicodedata.combining(c))

def words(value):
    return re.findall(r'[a-z0-9]+',norm(value))

def shingles(value,n=5):
    w=words(value)
    return Counter(tuple(w[i:i+n]) for i in range(len(w)-n+1))

def first_title(value):
    for line in value.splitlines():
        if line.strip():return norm(re.sub(r'^[#*\s]+|[*\s]+$','',line.strip()))
    return ''

def issues(content,stage,context):
    refs=[d.get('entregavel_aprovado') for d in context.get('dependencias_confirmadas',[]) if isinstance(d,dict)]
    refs=[r for r in refs if isinstance(r,str) and r.strip()]
    if not refs:return []
    title=first_title(content)
    problems=[]
    # A Discovery document heading is not appropriate for a different competence.
    # Compare against the full sources (not the selected excerpts).
    if stage!='discovery' and re.search(r'\b(?:documento de discovery|entendimento do cliente\s*/\s*documento de discovery)\b',title):
        problems.append('Título de Discovery em entregável de outra competência.')
    out=shingles(content)
    # Containment, rather than symmetric similarity: catches shortened copies.
    # Thresholds deliberately exclude tiny phrases and routine factual citations.
    if sum(out.values())>=45:
        corpus=Counter()
        for ref in refs:corpus |= shingles(ref)
        overlap=sum((out & corpus).values())/sum(out.values())
        if overlap>=0.72:
            problems.append(f'Reprodução predominante de referências aprovadas ({overlap:.0%} de sequências textuais coincidentes).')
    return problems

def contract(system,context,stage):
    assignment=context.get('contrato_entregavel') or {}
    if not assignment:return system
    return (system+'\nREGRA OBRIGATÓRIA DA PRODUÇÃO: Você atua exclusivamente como '+assignment['especialista']+
            '. Gere um NOVO documento de '+assignment['entregavel']+'. O campo dependencias_confirmadas contém somente referências, nunca um modelo de saída. '
            'Não reproduza título, versão, status, estrutura ou listas extensas de documentos antecedentes. Use fatos das fontes humanas e extraia somente evidências úteis. '
            'Não confunda recortes com um documento a completar. Responda exclusivamente ao escopo autorizado e às seções da tarefa, em linguagem própria; cite fatos e evidências sem inventar. '
            'A primeira linha deve identificar o entregável solicitado, não uma referência.')
