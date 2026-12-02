"""Public demo with cacheable assets and isolated, expiring visitor workspaces."""
import hashlib
import math
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

from starlette.datastructures import MutableHeaders
from starlette.middleware.gzip import GZipMiddleware
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, Response

from defect_system.app import PROJECT, create_app
from defect_system.inference import LocalDetector

SESSION_LIMIT = 48
SESSION_IDLE = 30 * 60
WRITE_LIMIT = 24
WRITE_WINDOW = 60
SAFE_METHODS = {'GET', 'HEAD'}
FIRST_WRITES = {'/api/images', '/api/sample-images', '/api/demo'}
ANONYMOUS_READS = {'/api/health', '/api/overview', '/api/tasks', '/api/images'}


@dataclass
class Session:
    app: object
    last_access: float
    writes: deque = field(default_factory=deque)
    active: int = 0


class PublicDemo:
    def __init__(self):
        self.workspace = tempfile.TemporaryDirectory(prefix='steel-demo-')
        self.root = Path(self.workspace.name)
        self.sessions = {}
        self.lock = threading.Lock()
        self.detector = LocalDetector(PROJECT / 'model_config.json')
        self.public = create_app(self.root / 'anonymous', self.detector, public_demo=True)
        static = PROJECT / 'static'
        self.fingerprints = {
            '/static/' + path.relative_to(static).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()[:16]
            for path in static.rglob('*') if path.is_file()
        }
        index = (static / 'index.html').read_text(encoding='utf-8')
        self.index = re.sub(
            r'(/static/[^"?]+\.(?:css|js))(?:\?[^"]*)?',
            lambda match: match[1] + '?v=' + self.fingerprints[match[1]],
            index,
        )

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return
        request = Request(scope)
        path = request.url.path
        read_only = request.method in SAFE_METHODS
        session = None
        fresh = False
        token = request.cookies.get('steel_demo')
        cache = 'private, no-store'

        if read_only and path == '/':
            target = HTMLResponse(self.index if request.method == 'GET' else '')
            cache = 'no-cache'
        elif read_only and (path.startswith('/static/') or path in {'/assets/inspection-surface.jpg', '/favicon.ico'}):
            target = Response(status_code=204) if path == '/favicon.ico' else self.public
            version = self.fingerprints.get(path)
            cache = ('public, max-age=31536000, immutable'
                     if version and request.query_params.get('v') == version else 'public, max-age=300')
        elif not path.startswith('/api/'):
            target = JSONResponse({'detail': '页面不存在。'}, status_code=404)
        else:
            now = time.monotonic()
            if not read_only:
                origin = request.headers.get('origin')
                if not origin or origin != os.environ.get('DEMO_ORIGIN'):
                    return await JSONResponse({'detail': '请求来源不被允许。'}, status_code=403)(scope, receive, send)
                size = request.headers.get('content-length', '')
                if not size.isdecimal() or int(size) > 16 * 1024 * 1024:
                    return await JSONResponse({'detail': '请求超过 16 MB，请减少单批图片数量。'}, status_code=413)(scope, receive, send)

            expired = []
            retry_after = None
            with self.lock:
                for key, candidate in tuple(self.sessions.items()):
                    if not candidate.active and now - candidate.last_access >= SESSION_IDLE:
                        del self.sessions[key]
                        expired.append(key)
                session = self.sessions.get(token)
                if not session and not read_only and request.method == 'POST' and path in FIRST_WRITES:
                    if len(self.sessions) < SESSION_LIMIT:
                        token = secrets.token_hex(24)
                        session = Session(create_app(self.root / token, self.detector, public_demo=True), now)
                        self.sessions[token] = session
                        fresh = True
                    else:
                        retry_after = min(
                            (max(1, math.ceil(SESSION_IDLE - (now - item.last_access)))
                             for item in self.sessions.values() if not item.active), default=30,
                        )
                if session and not read_only:
                    while session.writes and now - session.writes[0] >= WRITE_WINDOW:
                        session.writes.popleft()
                    if len(session.writes) >= WRITE_LIMIT:
                        retry_after = max(1, math.ceil(WRITE_WINDOW - (now - session.writes[0])))
                        session = None
                    else:
                        session.writes.append(now)
                if session:
                    session.last_access = now
                    session.active += 1
            for key in expired:
                shutil.rmtree(self.root / key, ignore_errors=True)
            if retry_after is not None:
                target = JSONResponse({'detail': '演示服务暂时繁忙，请稍后重试。'}, status_code=429,
                                      headers={'Retry-After': str(retry_after)})
            elif session:
                target = session.app
            elif read_only and path in ANONYMOUS_READS:
                target = self.public
            else:
                target = JSONResponse({'detail': '当前会话没有该记录，请重新导入图片。'},
                                      status_code=404 if read_only else 409)

        async def send_response(message):
            if message['type'] == 'http.response.start':
                headers = MutableHeaders(scope=message)
                headers['Cache-Control'] = cache if message['status'] < 400 else 'private, no-store'
                headers['X-Content-Type-Options'] = 'nosniff'
                headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
                if path == '/':
                    headers['Content-Security-Policy'] = (
                        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                        "img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
                    )
                if fresh:
                    headers.append('Set-Cookie', f'steel_demo={token}; Path=/; Secure; HttpOnly; SameSite=Lax')
            await send(message)

        try:
            await target(scope, receive, send_response)
        finally:
            if session:
                with self.lock:
                    session.active -= 1
                    session.last_access = time.monotonic()


app = GZipMiddleware(PublicDemo(), minimum_size=1024)
