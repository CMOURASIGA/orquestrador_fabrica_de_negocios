"""Verificações objetivas: não substituem avaliação semântica."""
import re, unicodedata

def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFD',s.casefold()) if not unicodedata.combining(c))

def check_metrics(text):
    fields={'formula':r'formula','unidade':r'unidade','fonte':r'fonte(?: de dados)?(?: propost[ao])?','frequencia':r'frequencia|periodicidade','responsavel':r'responsav(?:el|eis)(?: propost[oa]s?)?','limitacoes':r'limitac(?:ao|oes)'}
    t=norm(text).replace('*','').replace('`','');missing=[];found=0
    # Explicit indicator records: accept list labels and complete Markdown tables.
    t=re.sub(r'(?m)^[ \t]*(indicador[ \t]+\d+[ \t]*:[^\n]+)$',r'### \1',t)
    blocks=re.split(r'(?m)^\s*#{3,6}\s+',t)[1:]
    for block in blocks:
        heading=block.split('\n',1)[0].strip();body=re.split(r'(?m)^\s*#{1,2}\s+',block)[0]
        if re.match(r'^(?:observacoes|conclusao|notas|premissas|limitacoes|lacunas|referencias|fontes)$',heading):continue
        if '|' in body and not re.search(r'(?m)^\s*(?:[-+]\s*)?formula\s*:',body):continue
        found+=1
        for field,pattern in fields.items():
            if not re.search(r'(?m)^\s*(?:[-+]\s*)?(?:'+pattern+r')\s*:[ \t]*\S[^\n]*',body):missing.append(f'{found}: {field}')
    tables=re.findall(r'(?m)(?:^\s*\|[^\n]*\n?)+',t)
    for table in tables:
        rows=[x.strip().strip('|').split('|') for x in table.splitlines() if x.strip().startswith('|')]
        if len(rows)<3:continue
        columns={k:next((j for j,v in enumerate(rows[0]) if re.fullmatch(p,v.strip())),None) for k,p in fields.items()}
        if sum(v is not None for v in columns.values())<3:continue
        for row in rows[2:]:
            found+=1
            for k,j in columns.items():
                if j is None or j>=len(row) or not row[j].strip():missing.append(f'{found}: {k}')
    if not found:return ['nenhum indicador com campos verificáveis']
    return missing

def repeated_process(text):
    # Compare action bodies, excluding numbering. Legitimate loops must be expressed once with a condition.
    actions=[norm(x).strip() for x in re.findall(r'(?im)^\s*[-*]\s*\*{0,2}Ação\*{0,2}\s*:\s*\*{0,2}([^\n]+)',text)]
    repeats=[]
    for size in range(2,min(5,len(actions)//2)+1):
        for i in range(len(actions)-2*size+1):
            if actions[i:i+size]==actions[i+size:i+2*size] and len(set(actions[i:i+size]))>1:
                repeats.append((i+1,size))
    return repeats

def check_requirements(text):
    """Recognize real row-level acceptance and gaps, not just a heading."""
    t=norm(text).replace('*','').replace('`','')
    for table in re.findall(r'(?m)(?:^\s*\|[^\n]*\n?)+',t):
        rows=[x.strip().strip('|').split('|') for x in table.splitlines() if x.strip().startswith('|')]
        if len(rows)<3:continue
        fields={'requisito':r'requisito(?: proposto)?','aceite':r'(?:criterios? de )?aceite(?: verificavel)?','lacuna':r'lacunas?|validacao'}
        cols={k:next((i for i,v in enumerate(rows[0]) if re.fullmatch(p,v.strip())),None) for k,p in fields.items()}
        if cols['requisito'] is None:continue
        return [f'{i}: {k}' for i,row in enumerate(rows[2:],1) for k,j in cols.items() if j is None or j>=len(row) or not row[j].strip()]
    return None


def process_table_fields(text):
    """Only count populated rows with the flow and responsibility columns."""
    t=norm(text).replace('*','').replace('`','')
    for table in re.findall(r'(?m)(?:^\s*\|[^\n]*\n?)+',t):
        rows=[x.strip().strip('|').split('|') for x in table.splitlines() if x.strip().startswith('|')]
        if len(rows)<3:continue
        cols=[next((i for i,v in enumerate(rows[0]) if re.fullmatch(p,v.strip())),None) for p in (r'fluxo|etapa|atividade',r'responsab(?:ilidade|ilidades|el|eis)|papel|papeis')]
        if all(j is not None for j in cols) and all(all(j<len(row) and row[j].strip() for j in cols) for row in rows[2:]):return True
    return False
