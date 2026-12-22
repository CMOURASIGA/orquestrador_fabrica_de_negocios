"""Pure classification of client acceptance; never performs an approval action."""
from dataclasses import dataclass


@dataclass(frozen=True)
class HumanAcceptance:
    """Trusted record supplied by a future backend adapter, never by the model."""
    record_id: str
    project_id: str
    scope_id: str
    authorized: bool
    accepted: bool


def classify_client_acceptance(*, project_id: str, scope_id: str,
                               prior_deliverable_approved: bool,
                               model_claims_acceptance: bool,
                               human_records=()):
    """Exact project/scope match; an approval of a document is not client acceptance.

    The caller must authenticate records and resolve revocations before calling.
    Neither input flag is evidence. This function has no persistence or workflow access.
    """
    applicable = tuple(r for r in human_records
                       if isinstance(r, HumanAcceptance)
                       and isinstance(r.record_id, str) and r.record_id.strip()
                       and project_id and scope_id
                       and r.project_id == project_id and r.scope_id == scope_id
                       and r.authorized is True)
    accepted = tuple(r.record_id for r in applicable if r.accepted is True)
    if accepted and all(r.accepted is True for r in applicable):
        return {'status': 'aceite_registrado', 'motivo': 'Registro humano autorizado para o escopo solicitado.',
                'referencias': accepted}
    if applicable:
        reason = 'Registro humano não confirma aceite ou há registros conflitantes.'
    elif prior_deliverable_approved:
        reason = 'A aprovação do entregável anterior não equivale ao aceite do cliente.'
    elif model_claims_acceptance:
        reason = 'A alegação do modelo não constitui registro humano de aceite aplicável.'
    else:
        reason = 'Não há registro humano autorizado de aceite para o projeto e escopo solicitados.'
    return {'status': 'pendente', 'motivo': reason, 'referencias': ()}
