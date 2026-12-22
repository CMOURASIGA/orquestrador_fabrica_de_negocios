"""Fail-closed offline test policy. Not authorization for live provider use."""
from dataclasses import dataclass

@dataclass(frozen=True)
class SimulationPolicy:
    configured: bool = False
    verified_zero_cost: bool = False
    authorized_external: bool = False


def require_simulation(provider, model, policy):
    if type(policy) is not SimulationPolicy or policy.configured is not True or not isinstance(model, str) or not model.strip():
        raise ValueError('Configuração ausente.')
    if policy.verified_zero_cost is not True:
        raise ValueError('Custo desconhecido ou não gratuito.')
    if policy.authorized_external is not True:
        raise ValueError('Envio externo não autorizado.')
