"""Separate twelve-hour admin sessions. No credentials are returned or logged."""
from collections import defaultdict, deque
import hashlib
import hmac
import os
import secrets
import threading
import time

from fastapi import HTTPException

COOKIE = "sl_admin_session"
TTL = 12 * 3600


def test_mode():
    production = os.getenv("REPLIT_DEPLOYMENT", "").lower() in ("1", "true") or \
        os.getenv("NODE_ENV") == "production"
    return os.getenv("ADMIN_TEST_MODE") == "true" and not production


class Sessions:
    def __init__(self):
        self.sessions = {}
        self.attempts = defaultdict(deque)
        self.global_attempts = deque()
        self.mutex = threading.Lock()

    def login(self, password, address):
        now = time.time()
        key = hashlib.sha256(str(address).encode()).hexdigest()
        with self.mutex:
            for q, duration in ((self.attempts[key], 300), (self.global_attempts, 60)):
                while q and q[0] < now-duration:
                    q.popleft()
            if len(self.attempts[key]) >= 5 or len(self.global_attempts) >= 60:
                raise HTTPException(429, "Too many login attempts. Please wait.")
            self.attempts[key].append(now)
            self.global_attempts.append(now)
            if len(self.attempts) > 10000:
                self.attempts = defaultdict(deque, {k: q for k, q in self.attempts.items() if q and q[-1] > now-300})
        expected = os.getenv("ADMIN_TEST_PASSWORD" if test_mode() else "APP_PASSWORD")
        if not expected:
            raise HTTPException(503, "Admin password is not configured.")
        if not isinstance(password, str) or not hmac.compare_digest(
                hashlib.sha256(password.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
            raise HTTPException(401, "Incorrect password.")
        sid, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        data = dict(authenticated=True, csrf=csrf, expires_at=now+TTL)
        with self.mutex:
            self.sessions = {k: v for k, v in self.sessions.items() if v["expires_at"] > now}
            if len(self.sessions) >= 10000:
                raise HTTPException(503, "Session capacity reached.")
            self.sessions[hashlib.sha256(sid.encode()).hexdigest()] = data
        return sid, data

    def get(self, sid):
        with self.mutex:
            key = hashlib.sha256((sid or "").encode()).hexdigest()
            data = self.sessions.get(key)
            if data and data["expires_at"] > time.time():
                return dict(data)
            self.sessions.pop(key, None)
        return None

    def require(self, request):
        data = self.get(request.cookies.get(COOKIE))
        if not data:
            raise HTTPException(401, "Sign in to continue.")
        if request.method not in ("GET", "HEAD"):
            supplied = request.headers.get("x-csrf-token", "")
            if not hmac.compare_digest(supplied, data["csrf"]):
                raise HTTPException(403, "CSRF verification failed. Reload and try again.")
        return data

    def logout(self, sid):
        with self.mutex:
            self.sessions.pop(hashlib.sha256((sid or "").encode()).hexdigest(), None)
