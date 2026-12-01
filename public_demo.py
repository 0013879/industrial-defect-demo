"""Single-worker public demo with isolated, temporary visitor workspaces."""
import os
import secrets
import tempfile
import threading
from pathlib import Path

from starlette.responses import PlainTextResponse

from defect_system.app import PROJECT, create_app
from defect_system.inference import LocalDetector


class PublicDemo:
    def __init__(self):
        self.workspace = tempfile.TemporaryDirectory(prefix='steel-demo-')
        self.sessions = {}
        self.lock = threading.Lock()
        self.detector = LocalDetector(PROJECT / 'model_config.json')

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return
        from starlette.requests import Request

        request = Request(scope)
        if request.method not in ('GET', 'HEAD'):
            origin = request.headers.get('origin')
            if not origin or origin != os.environ.get('DEMO_ORIGIN'):
                return await PlainTextResponse('Origin not allowed', 403)(scope, receive, send)
            size = request.headers.get('content-length', '')
            if not size.isdecimal() or int(size) > 16 * 1024 * 1024:
                return await PlainTextResponse('Request exceeds upload limit', 413)(scope, receive, send)

        token = request.cookies.get('steel_demo')
        with self.lock:
            session = self.sessions.get(token)
            fresh = session is None
            if fresh and request.url.path == '/' and len(self.sessions) < 48:
                token = secrets.token_hex(24)
                session = [create_app(Path(self.workspace.name) / token, self.detector, public_demo=True), 0]
                self.sessions[token] = session
            if session and request.method not in ('GET', 'HEAD'):
                session[1] += 1
                if session[1] > 24:
                    session = None

        if session is None:
            return await PlainTextResponse('Demo capacity reached or session unavailable', 429)(scope, receive, send)

        async def send_response(message):
            if fresh and message['type'] == 'http.response.start':
                message['headers'].append((b'set-cookie',
                    f'steel_demo={token}; Path=/; Secure; HttpOnly; SameSite=Lax'.encode('ascii')))
            if message['type'] == 'http.response.start':
                message['headers'].append((b'cache-control', b'private, no-store'))
            await send(message)

        await session[0](scope, receive, send_response)


app = PublicDemo()
