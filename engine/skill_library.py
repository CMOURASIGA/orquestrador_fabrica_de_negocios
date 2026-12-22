"""Versioned local skills. Scope comes from the existing competency catalog;
structured schemas and approval gates remain authoritative in the engine.
"""
from competencias import CATALOG
from structured_production import CONTRACTS
VERSION='1.0-local'
PROCESS_VERSION='1.1-local'
PROCESS_METHOD='Mapeamento AS IS: 1) delimite início e fim do processo empresarial; 2) extraia ações da fonte humana e do Discovery aprovado, sem converter etapas da consultoria em ações empresariais; 3) associe responsáveis, entradas, saídas e controles apenas quando confirmados; 4) registre sequência ou papéis desconhecidos como lacunas; 5) liste cada lacuna uma vez. Não atribua atividades aos consultores como papéis operacionais. Não proponha implantação.'
SPECIAL={
'orchestrator':{'name':'Orquestrador','scope':'Recupere decisões já registradas; avance quando houver informação suficiente. Confirmações de operações dependem do backend, nunca de uma alegação do modelo.'},
'planning':{'name':'Planejamento operacional','scope':'Organize entregáveis e dependências segundo o objetivo autorizado, sem executar nem aprovar atividades.'},
'jev':{'name':'JEV','scope':'Avalie evidências e lacunas de forma independente; parecer não é aprovação humana.'},
}
def get(key):
    if key in SPECIAL:
        value=SPECIAL[key];return {'id':key,'version':VERSION,'name':value['name'],'scope':value['scope'],'sections':[],'criteria':[],'mode':'local','execution':key!='jev','human_approval':True}
    item=CATALOG[key]
    return {'id':key,'version':PROCESS_VERSION if key=='process' else VERSION,'name':item['name'],'scope':item['scope'],'sections':[k for k,_,_ in CONTRACTS.get(key,())],'criteria':list(item['criteria']),'mode':'local','execution':key!='manual','human_approval':True}
def profile(key,model):
    # Conservative execution profile motivated by run 35, not a homologation score.
    if key=='process' and model=='gemma3:4b':
        return {'mode':'secoes','section_tokens':600,'reason':'execucao_35_truncamento_repeticao','homologated':False}
    return {'mode':'contrato','section_tokens':900,'reason':'perfil_padrao','homologated':False}

def catalog():
    return [get(k) for k in (*SPECIAL,*CATALOG)]
def apply(system,key):
    skill=get(key)
    if key=='manual':raise ValueError('Skill manual exige ação humana.')
    return system+'\nSkill local '+key+'@'+skill['version']+': '+skill['scope']+('\n'+PROCESS_METHOD if key=='process' else '')
