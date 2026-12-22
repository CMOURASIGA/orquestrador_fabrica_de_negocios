"""Offline protocol fixtures only. No HTTP client, credentials or live activation."""
from dataclasses import dataclass
from remote_policy import require_simulation

@dataclass(frozen=True)
class Adapter:
    provider: str
    path: str
    def request(self, model, messages, transport, *, policy=None):
        require_simulation(self.provider, model, policy)
        # Transport is supplied solely by the offline test harness.
        if not isinstance(transport, SimulatedTransport):
            raise ValueError('Somente transporte simulado permitido.')
        if self.provider == 'cloudflare':
            payload = {'messages': messages}
            path = self.path.format(model=model)
        else:
            payload = {'model': model, 'messages': messages, 'stream': False}
            path = self.path
        response = transport.send(self.provider, path, payload)
        try:
            if self.provider == 'cloudflare':
                if response.get('success') is not True: raise ValueError()
                result = response['result']['response']
            else:
                result = response['choices'][0]['message']['content']
            if not isinstance(result, str) or not result.strip(): raise ValueError()
            return result
        except (KeyError, IndexError, TypeError, ValueError, AttributeError):
            raise RuntimeError('Resposta simulada inválida.') from None

class SimulatedTransport:
    """In-memory fixture. Records only provider, path and call count, no text."""
    def __init__(self, response):
        self.response = response
        self.calls = []
    def send(self, provider, path, payload):
        self.calls.append(provider)
        return self.response

ADAPTERS = {
    'openrouter': Adapter('openrouter', '/api/v1/chat/completions'),
    'groq': Adapter('groq', '/openai/v1/chat/completions'),
    'nvidia': Adapter('nvidia', '/v1/chat/completions'),
    'cloudflare': Adapter('cloudflare', '/ai/run/{model}'),
}
