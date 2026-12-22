"""Local-only model catalog and selection. No remote adapters or credentials."""
import openai_rec03 as cloud

PROVIDERS = ('ollama', 'openrouter', 'groq', 'nvidia', 'cloudflare')

def catalog(transport):
    if cloud.enabled():return [cloud.MODEL]
    response=transport('/api/tags',timeout=5)
    if not isinstance(response,dict) or not isinstance(response.get('models'),list):
        raise RuntimeError('Catálogo do Ollama local inválido.')
    return list(dict.fromkeys(m['name'] for m in response['models'] if isinstance(m,dict) and isinstance(m.get('name'),str) and m['name'].strip()))

def validate(model, available):
    if not isinstance(model,str) or not model or model not in available:
        raise ValueError('Modelo não instalado no Ollama local; selecione explicitamente outro modelo. Nenhuma troca automática.')
    return model

def resolve(c, explicit='', project_id=None):
    if cloud.enabled():return cloud.select(explicit)
    if explicit:return explicit
    if project_id:
        setting=c.execute("SELECT model FROM role_models WHERE project_id=? AND role='orchestrator'",(project_id,)).fetchone()
        if setting:return setting['model']
    default=c.execute("SELECT value FROM local_settings WHERE key='orchestrator'").fetchone()
    return default['value'] if default else ''

def save(c, model, available):
    validate(model,available)
    c.execute("INSERT OR REPLACE INTO local_settings VALUES('orchestrator',?)",(model,))

def configuration(c, project_id=None):
    if cloud.enabled():return {'model':cloud.MODEL,'provider':'openai','providers':[{'id':'openai','enabled':True}]+[{'id':p,'enabled':False} for p in PROVIDERS],'remote_fallback':False}
    return {'model':resolve(c,project_id=project_id),'provider':'ollama','providers':[{'id':p,'enabled':p=='ollama'} for p in PROVIDERS],'remote_fallback':False}

def default_provider():return 'openai' if cloud.enabled() else 'ollama'

def require_local(provider):
    if cloud.enabled():
        if provider!='openai':raise ValueError('Somente OpenAI Terra autorizado nesta homologação.')
        return
    if provider!='ollama':raise ValueError('Provedor remoto desabilitado; somente Ollama local está autorizado.')
