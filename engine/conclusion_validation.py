"""Conservative textual confirmation, not independent verification of facts."""
import re
import unicodedata


def normalized(text):
    return ' '.join(unicodedata.normalize('NFC', text).casefold().split()).rstrip('.')


def classify_conclusion(claim, sources, project_id, chat_id):
    """Only explicit whole-record human confirmations in this project/chat qualify.

    Sources are read by the backend, never supplied by the model. Ambiguous
    language is deliberately not inferred. No acceptance or approval is written.
    """
    target = normalized(claim)
    applicable = [dict(x) for x in sources if x.get('project_id') == project_id
                  and x.get('chat_id') == chat_id and x.get('id')
                  and isinstance(x.get('texto'), str)]
    support, contradiction = [], []
    for source in applicable:
        text = normalized(source['texto'])
        for prefix in ('confirmo que ', 'confirmo: '):
            if text == prefix + target:
                support.append(source)
                break
        for prefix in ('não confirmo que ', 'contesto que ', 'não é verdade que '):
            if text == prefix + target:
                contradiction.append(source)
                break
    # Only a single declarative statement is eligible; do not certify quoted,
    # conditional, interrogative or multi-statement model output.
    eligible = bool(target and not re.search(r'[?\n\r;:!"“”`<>]|\.(?:\s|$)', claim.strip().rstrip('.'))
                    and not re.search(r'\b(?:hipótese|talvez|possível|poderia|se|a confirmar|não confirmado)\b', target))
    if contradiction:
        status, gap = 'pendente', 'Há registro humano contraditório; reconciliar as fontes.'
    elif support and eligible:
        status, gap = 'sustentada', 'Confirmação textual humana; não constitui prova independente nem aceite.'
    elif not applicable:
        status, gap = 'pendente', 'Não há fonte humana identificável no escopo.'
    else:
        status, gap = 'pendente', 'Nenhuma confirmação humana explícita e integral sustenta a alegação; verificar evidência pertinente.'
    return {'alegacao': claim, 'status': status, 'lacuna': gap,
            'fontes_sustentacao': support if eligible else [],
            'fontes_contradicao': contradiction,
            'referencias_consultadas': [x['id'] for x in applicable]}


def render_conclusion(result):
    # Keep the claim visibly subordinate to the backend status; quote each line
    # and escape Markdown syntax rather than letting model text create headings.
    claim = re.sub(r'([\\`*_{}\[\]<>#+!|~])', r'\\\1', result['alegacao'])
    quoted = '\n'.join('> '+line for line in claim.splitlines())
    refs = ', '.join(x['id'] for x in result['fontes_sustentacao'] + result['fontes_contradicao']) or 'Nenhuma confirmação ou contradição direta'
    return ('**Status da conclusão: '+result['status']+'**\n\n'
            'Alegação do modelo (não é aceite):\n'+quoted+'\n\n'
            '- Referências: '+refs+'\n- Lacuna / verificação: '+result['lacuna'])
