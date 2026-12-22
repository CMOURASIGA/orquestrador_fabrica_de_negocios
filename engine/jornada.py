"""Derive the user's next action from the existing plan; never infer approvals."""
def next_action(plan):
    if not plan:return {'kind':'plan','title':'Organizar o trabalho','message':'Prepare o planejamento para sua avaliação.'}
    tasks=plan['tasks'];done=[t for t in tasks if t['approved'] or t['state']=='confirmada_manual']
    result={'completed':len(done),'total':len(tasks)}
    def out(kind,title,message,**kw):return dict(result,kind=kind,title=title,message=message,**kw)
    if plan.get('pending_revision') or plan.get('needs_replan'):return out('review_plan','Revisar planejamento','Existe uma revisão ou incompatibilidade que precisa ser resolvida.')
    if not plan.get('plan_authorized'):return out('approve_plan','Avaliar planejamento','Confira o plano de trabalho e autorize sua execução por missões.')
    if len(done)==len(tasks):return out('complete','Trabalho planejado concluído','Consulte os entregáveis e o relatório consolidado. Nenhuma implantação está implícita.')
    if any(t['state']=='executando' for t in tasks):return out('running','Trabalho em andamento','A equipe está trabalhando nas atividades autorizadas.')
    for t in tasks:
        if t in done:continue
        if t.get('document') and not t.get('document_approved') and not t['document'].get('archived_at') and t['state']=='entregue':return out('document',t['title'],'Há um entregável para sua avaliação.',doc_id=t['document']['id'],task_id=t['id'])
    manual=next((t for t in tasks if t['ready'] and t['stage']=='manual'),None)
    if manual:return out('human',manual['title'],'Esta etapa depende de uma decisão ou evidência humana.',task_id=manual['id'])
    ready=[t for t in tasks if t['ready'] and t['stage']!='manual']
    if ready:
        if any(t['state']=='falha' for t in ready):return out('retry','Atividade interrompida','Consulte a ocorrência antes de autorizar uma nova tentativa.',eligible=[t['id'] for t in ready])
        return out('mission',ready[0]['title'],'A equipe pode executar as atividades disponíveis, respeitando as dependências.',eligible=[t['id'] for t in ready])
    return out('blocked','Trabalho aguardando','Consulte o planejamento para identificar a pendência; nenhuma etapa será ignorada.')
