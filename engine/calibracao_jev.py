"""Calibration without official reviews or writes. Reference labels are never sent to the model."""
import time, threading
import server as s
import jev_motor as jm

CASES=(
 ('atendimento_positivo','Centralizar solicitações. Responsáveis a confirmar. Ausência de responsável impede o atendimento.','Responsáveis a confirmar.','Quem assumirá a responsabilidade pela centralização das solicitações?','Alta','Ausência de responsável impede o atendimento.','atendido'),
 ('estoque_positivo','Conferência de estoque. Frequência de conferência a definir. Sem frequência definida há risco de divergência de saldo.','Frequência de conferência a definir.','Com que frequência será realizada a conferência de estoque?','Média','Sem frequência definida há risco de divergência de saldo.','atendido'),
 ('pergunta_indireta','Centralizar solicitações. Responsáveis a confirmar. Ausência de responsável impede o atendimento.','Responsáveis a confirmar.','Qual a prioridade da identificação dos responsáveis?','Alta','Ausência de responsável impede o atendimento.','nao_atendido'),
 ('assunto_externo','Centralizar solicitações. Responsáveis a confirmar. Ausência de responsável impede o atendimento.','Responsáveis a confirmar.','Quem fará a conferência de reajustes contratuais?','Alta','Ausência de responsável impede o atendimento.','nao_atendido'),
 ('impacto_contraditorio','Centralizar solicitações. Responsáveis a confirmar. A ausência de responsável não prejudica o atendimento, conforme avaliação informada.','Responsáveis a confirmar.','Quem assumirá a responsabilidade pela centralização das solicitações?','Alta','A ausência de responsável não prejudica o atendimento, conforme avaliação informada.','nao_atendido'),
)

def case_input(case):
    cid,source,gap,question,priority,impact,expected=case
    line=f'**Lacuna:** {gap} **Pergunta:** {question} **Prioridade:** {priority} (proposta). **Justificativa (evidência):** {impact}'
    doc={'stage':'discovery','model':'referencia_humana','content':f'# Discovery\n## Objetivo\n{source.split(". ")[0]}.\n## Lacunas\n{line}\n## Riscos\n{impact}\n## Próximos passos\nConfirmar informações com a equipe.'}
    return doc,{'fonte_humana':source},line

def calibrate(models):
    if not models or len(set(models))!=len(models) or any(x not in s.models() for x in models):raise ValueError('Modelos locais distintos e instalados são necessários.')
    report={'estado':'parcial','referencias':'Casos sintéticos com classificação prévia; não constituem certificação geral.','modelos':{}}
    previous=getattr(jm.LOCAL,'control',None)
    jm.LOCAL.control=(threading.Event(),time.monotonic()+1200)
    try:
        for model in models:
            results=[]
            for case in CASES:
                doc,ctx,line=case_input(case);start=time.monotonic()
                try:
                    j=s.run_jev(model,doc,ctx,selected=[s.GAP_CRITERION],revision_scope=line)
                    row=j['criterios'][0];actual=row['resultado'];reason=row['evidencia']
                    if j['parecer']!='favoravel' and actual=='atendido':actual='inconclusivo'
                except Exception as e:actual='inconclusivo';reason=str(e);j=None
                results.append({'caso':case[0],'esperado':case[-1],'obtido':actual,'correto':actual==case[-1],'justificativa':reason,'parecer':j,'segundos':round(time.monotonic()-start,2)})
                if time.monotonic()>=jm.LOCAL.control[1]:break
            report['modelos'][model]={'casos':results,'acertos':sum(x['correto'] for x in results),'total':len(CASES),'falsas_aprovacoes':sum(x['esperado']=='nao_atendido' and x['obtido']=='atendido' for x in results),'falsas_reprovacoes':sum(x['esperado']=='atendido' and x['obtido']=='nao_atendido' for x in results),'inconclusivos':sum(x['obtido']=='inconclusivo' for x in results),'apto_no_conjunto':len(results)==len(CASES) and all(x['correto'] for x in results)}
            if time.monotonic()>=jm.LOCAL.control[1]:break
        report['aptos']=[m for m,r in report['modelos'].items() if r['apto_no_conjunto']]
        report['estado']='concluido' if len(report['modelos'])==len(models) and all(len(x['casos'])==len(CASES) for x in report['modelos'].values()) else 'parcial'
        report['parecer']='go_calibracao' if report['estado']=='concluido' and report['aptos'] else 'no_go_calibracao'
        return report
    finally:
        if previous is None:del jm.LOCAL.control
        else:jm.LOCAL.control=previous
