"""Reference-only provenance for backend RC7-14C classifications.

Inputs must come from the backend classifier and its resolved source snapshot,
not from model output. No database access or state changes occur here.
"""


def build_conclusion_provenance(classification, resolved_sources, project_id, chat_id):
    """Return relationships to verified records, without reproducing source text.

    RC7-14C messages have stable IDs and no version field. Versioned records
    require an exact version match; a bare ID is accepted only for a unique
    unversioned record. Ambiguous or mismatched references fail closed.
    """
    records = list(resolved_sources)
    links, gaps = [], []
    seen = set()

    def resolve(ref, relation):
        embedded = isinstance(ref, dict)
        identifier = ref.get('id') if embedded else ref
        version = ref.get('version') if embedded else None
        def gap(reason):
            item = {'relacao': relation, 'motivo': reason}
            if item not in gaps:
                gaps.append(item)
        if not isinstance(identifier, str) or not identifier.strip():
            gap('Referência sem identificador válido.')
            return
        if project_id is None or chat_id is None:
            gap('Escopo de consulta não identificado.')
            return
        matches = [r for r in records if r.get('id') == identifier
                   and r.get('version') == version]
        scoped = [r for r in matches if r.get('project_id') == project_id
                  and r.get('chat_id') == chat_id]
        if len(scoped) != 1:
            gap('Referência inexistente, ambígua ou fora do escopo.')
            return
        record = scoped[0]
        if embedded and (ref.get('project_id') != project_id
                         or ref.get('chat_id') != chat_id
                         or ref.get('texto') != record.get('texto')):
            gap('Referência não corresponde à evidência verificada.')
            return
        if relation != 'consultada' and not embedded:
            gap('Relação de evidência sem registro verificado pelo classificador.')
            return
        # RC7-14C resolves only human messages. Do not accept a different
        # source namespace as human evidence by guessing its type.
        if not identifier.startswith('mensagem:') or not isinstance(record.get('texto'), str):
            gap('Tipo de fonte humana não reconhecido.')
            return
        if version is not None and (type(version) not in (int, str) or version == ''):
            gap('Versão de referência inválida.')
            return
        key = (identifier, version, relation)
        if key not in seen:
            seen.add(key)
            links.append({'tipo': 'informacao_humana', 'id': identifier,
                          'version': version, 'relacao': relation})

    for field, relation in (('fontes_sustentacao', 'sustenta'),
                            ('fontes_contradicao', 'contradiz'),
                            ('referencias_consultadas', 'consultada')):
        for ref in classification.get(field, []):
            resolve(ref, relation)
    used = {(x['id'], x['version']) for x in links if x['relacao'] != 'consultada'}
    links = [x for x in links if x['relacao'] != 'consultada'
             or (x['id'], x['version']) not in used]
    if not any(x['relacao'] == 'sustenta' for x in links):
        gaps.append({'relacao': 'sustenta', 'motivo': 'Nenhuma sustentação verificável vinculada.'})
    return {'fontes': links, 'lacunas': gaps}


def revised_conclusion_provenance(previous, old_content, new_content, source_id, source_version):
    """Conservatively invalidate evidence on any textual change; retain lineage only."""
    from copy import deepcopy
    prior = previous.get('proveniencia_conclusao_rc715')
    if prior is None:
        return None
    result = deepcopy(prior)
    result['origem_documental'] = {'tipo': 'documento', 'id': source_id, 'version': source_version}
    if old_content != new_content:
        result['fontes'] = []
        result['status'] = 'revisao_fonte_pendente'
        result['lacunas'] = [{'relacao': 'sustenta', 'motivo': 'Texto revisado; verificar novamente as fontes da conclusão.'}]
    return result


def activity_provenance(rows, sources, position, dependencies=()):
    """Normalize trusted, task-scoped snapshots; never infer evidence from a citation alone."""
    records = list(sources)
    def link(ref, relation):
        return {'tipo':'informacao_humana','id':ref['id'],'version':ref.get('version'),'relacao':relation}
    def resolved(ref):
        return sum(r['id']==ref['id'] and r['texto']==ref['texto'] for r in records)==1
    output=[]
    for index,row in enumerate(rows,1):
        links=[]; gaps=[]
        if position==3:
            quote=row['fonte'].removeprefix('Fonte humana literal: ')
            matches=[r for r in records if quote and quote in r['texto']] if row['fonte'].startswith('Fonte humana literal: ') else []
            if len(matches)==1:
                links=[link(matches[0],'sustenta' if row['classe']=='sem_aquisicao' else 'consultada')]
            if not links or links[0]['relacao']!='sustenta':gaps.append('Direitos e custos não sustentados por referência inequívoca.')
            status=row['classe'] if not gaps else 'pendente'
        elif position==4:
            used=set()
            for field,relation in [('fontes_sustentacao','sustenta'),('fontes_contradicao','contradiz'),('fontes','consultada')]:
                for ref in row[field]:
                    if not resolved(ref):
                        gaps.append('Referência não resolvida.');continue
                    if relation=='consultada' and ref['id'] in used:continue
                    item=link(ref,relation)
                    if item not in links:links.append(item)
                    if relation!='consultada':used.add(ref['id'])
            if row['classificacao']!='sustentada' or not any(x['relacao']=='sustenta' for x in links):gaps.append(row['verificacao_pendente'])
            status=row['classificacao'] if not any(x=='Referência não resolvida.' for x in gaps) else 'pendente'
        else:
            links=[{'tipo':'documento','id':d['doc_id'],'version':d['version'],'relacao':'consultada'} for d in dependencies if d.get('doc_id') is not None and d.get('version') is not None]
            gaps=['Proposição do modelo sem sustentação individual verificada.']
            status='pendente'
        output.append({'item':index,'tipo_alegacao':'proposicao_modelo','status':status,'fontes':links,'lacunas':gaps})
    return output


def carry_activity_provenance(context, old, content):
    """Carry only unchanged evidence; retain lineage on revisions, not old verdicts."""
    import json
    import re
    from copy import deepcopy
    previous=json.loads(old['input_snapshot'])
    changed=old['content'].strip()!=content.strip()
    pairs=(('proveniencia_alternativas_rc715','avaliacao_alternativas_rc706'),('proveniencia_causal_rc715','avaliacao_causal_rc712'),('proveniencia_metricas_rc715','avaliacao_metricas_rc713'),('proveniencia_recomendacoes_rc715',None))
    for key,evaluation in pairs:
        if key not in previous:continue
        items=deepcopy(previous[key])
        for item in items:
            item['origem_documental']={'tipo':'documento','id':old['id'],'version':old['version']}
            if changed:
                item['fontes']=[];item['status']='revisao_fonte_pendente'
                item['lacunas']=['Texto revisado; verificar novamente as fontes.']
                if 'derivacao' in item:item['derivacao']=None
        context[key]=items
        if evaluation:
            if changed:context.pop(evaluation,None)
            elif evaluation in previous:context[evaluation]=deepcopy(previous[evaluation])
        if changed:
            if key=='proveniencia_alternativas_rc715':
                # Only rewrite structured alternative rows, never unrelated tables.
                def invalidate_alternative(match):
                    cells=match.group(0).split('|')
                    if len(cells)!=9 or cells[2].strip() not in ('sem_aquisicao','aquisicao','contratacao','licenciamento','pendente'):return match.group(0)
                    cells[2]=' pendente ';cells[6]=' Revisão de fonte pendente ';cells[7]=' Classificação requer nova verificação. '
                    return '|'.join(cells)
                content=re.sub(r'(?m)^\|[^\n]+\|$',invalidate_alternative,content)
            if key=='proveniencia_causal_rc715':
                content=re.sub(r'(?m)^- Status causal: .*$', '- Status causal: hipótese (revisão pendente)',content)
                content=re.sub(r'(?m)^- (Fontes humanas consultadas|Referência de sustentação|Referência contraditória|Lacuna / verificação pendente): .*$',r'- \1: Revisão de fonte pendente.',content)
            if key=='proveniencia_metricas_rc715':
                content=re.sub(r'(?m)^- Status do cálculo: .*$', '- Status do cálculo: lacuna',content)
                content=re.sub(r'(?m)^- Resultado calculado: .*$', '- Resultado calculado: Indisponível',content)
                content=re.sub(r'(?m)^- (Fonte|Origem verificada|Lacuna): .*$',r'- \1: Revisão de fonte pendente.',content)
            warning='Revisão de fonte pendente: texto alterado sem nova verificação de evidências.'
            if warning not in content:content+='\n\n'+warning+'\n'
    return content
