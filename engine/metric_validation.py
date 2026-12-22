"""Conservative activity 5 evaluator. Only explicit human measurement records supply numbers."""
import json
import re
from decimal import Decimal, InvalidOperation, localcontext


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Campo duplicado')
        result[key] = value
    return result


def validate_indicator(row, sources):
    result = dict(row)
    result.update(status_calculo='lacuna', valor_calculado=None, referencia=None, lacuna='')
    def missing(reason):
        result['lacuna'] = reason
        return result
    # A record must be supplied explicitly by a human, not reconstructed by the model.
    matches = [(sid, text) for sid, text in sources if sid == row.get('fonte')]
    if len(matches) != 1:
        return missing('Identificar registro humano de medição por ID de fonte.')
    sid, text = matches[0]
    result['referencia'] = {'id': sid, 'texto': text}
    try:
        record = json.loads(text, parse_float=Decimal, parse_int=Decimal, object_pairs_hook=_unique)
    except (ValueError, TypeError):
        return missing('Fornecer registro humano estruturado com origem, período e dados medidos.')
    if not isinstance(record, dict) or not isinstance(record.get('origem'), str) or not record['origem'].strip():
        return missing('Confirmar origem dos dados medidos.')
    period = row.get('periodo', '').strip()
    if not period or record.get('periodo') != period or record.get('periodicidade') != row.get('periodicidade'):
        return missing('Confirmar período de referência e periodicidade compatíveis com a fonte.')
    if not isinstance(record.get('dados'), dict):
        return missing('Fornecer os campos de dados medidos.')
    # No eval, arbitrary expressions, constants or model-provided measurements.
    match = re.fullmatch(r'\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?:([+/-])\s*([A-Za-z_][A-Za-z_0-9]*)\s*(\*\s*100)?)?\s*', row.get('formula', ''))
    if not match:
        return missing('Validar fórmula: campo, soma, diferença, razão ou razão percentual; demais fórmulas exigem revisão humana.')
    left, op, right, pct = match.groups()
    if pct and op != '/':
        return missing('Multiplicador percentual permitido somente para razão.')
    operands = []
    for name in (left, right) if right else (left,):
        datum = record['dados'].get(name)
        if not isinstance(datum, dict) or not isinstance(datum.get('valor'), Decimal) or not datum['valor'].is_finite() or not isinstance(datum.get('unidade'), str) or not datum['unidade'].strip():
            return missing('Campo medido ausente ou inválido: '+name+'.')
        if datum.get('periodo', period) != period:
            return missing('Período incompatível no campo '+name+'.')
        operands.append((datum['valor'], datum['unidade']))
    a, ua = operands[0]; unit = row.get('unidade', '').strip()
    if right:
        b, ub = operands[1]
        if ua != ub:
            return missing('Unidades dos operandos incompatíveis; conversão não autorizada.')
        if op == '/' and b == 0:
            return missing('Denominador zero: indicador indefinido.')
    expected = '%' if pct else 'razão' if op == '/' else ua
    if unit != expected:
        return missing('Unidade do resultado incompatível: esperada '+expected+'.')
    try:
        with localcontext() as ctx:
            ctx.prec = 28
            value = a if not op else a+b if op=='+' else a-b if op=='-' else a/b*(100 if pct else 1)
            if not value.is_finite():
                return missing('Resultado não finito.')
            result['valor_calculado'] = str(value)
    except ArithmeticError:
        return missing('Cálculo fora dos limites numéricos.')
    result.update(status_calculo='calculado', origem_dados=record['origem'], lacuna='')
    return result
