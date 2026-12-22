"""Narrow operational contradictions; semantic quality remains with the JEV and humans."""
import re
from competencias import norm

def operational_issues(text,context):
    state=context.get('estado_operacional_projeto') or {}
    if not state.get('plano_aprovado'):return []
    body=norm(text)
    patterns=(r'\bnao\s+(?:ha|existe|houve)\s+aprovacao\s+d[eo]\s+planejamento\b',
              r'\bplanejamento\s+(?:ainda\s+)?nao\s+(?:foi\s+|esta\s+)?aprovad[oa]\b',
              r'\bnao\s+ha\s+dependencias\s+entre\s+atividades\s+(?:previamente\s+)?confirmadas\b')
    return ['Estado operacional divergente: planejamento vigente já aprovado. Preserve a distinção entre aprovação do plano e aceite dos entregáveis.'] if any(re.search(p,body) for p in patterns) else []
