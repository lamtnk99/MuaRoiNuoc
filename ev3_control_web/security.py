from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass


SESSION_COOKIE = "ev3_operator_session"
SESSION_MAX_AGE = 30 * 24 * 60 * 60


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise ValueError("Mật khẩu phải có ít nhất 8 ký tự")
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return "scrypt$16384$8$1$" + base64.urlsafe_b64encode(salt).decode() + "$" + base64.urlsafe_b64encode(derived).decode()


def verify_password(password: str, encoded: str | None) -> bool:
    if not encoded:
        return False
    try:
        _, n, r, p, salt64, digest64 = encoded.split("$", 5)
        salt = base64.urlsafe_b64decode(salt64)
        expected = base64.urlsafe_b64decode(digest64)
        actual = hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=int(n), r=int(r), p=int(p), dklen=len(expected)
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


@dataclass(frozen=True)
class Session:
    csrf: str
    expires_at: int


class SessionSigner:
    def __init__(self, secret: bytes) -> None:
        self.secret = secret

    def create(self) -> tuple[str, Session]:
        session = Session(csrf=secrets.token_urlsafe(24), expires_at=int(time.time()) + SESSION_MAX_AGE)
        payload = json.dumps({"csrf": session.csrf, "exp": session.expires_at}, separators=(",", ":")).encode()
        body = base64.urlsafe_b64encode(payload).decode().rstrip("=")
        signature = hmac.new(self.secret, body.encode(), hashlib.sha256).hexdigest()
        return f"{body}.{signature}", session

    def verify(self, token: str | None) -> Session | None:
        if not token or "." not in token:
            return None
        body, signature = token.rsplit(".", 1)
        expected = hmac.new(self.secret, body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            return None
        try:
            padded = body + "=" * (-len(body) % 4)
            data = json.loads(base64.urlsafe_b64decode(padded))
            expires_at = int(data["exp"])
            csrf = str(data["csrf"])
        except (ValueError, TypeError, KeyError, json.JSONDecodeError):
            return None
        if expires_at < int(time.time()):
            return None
        return Session(csrf=csrf, expires_at=expires_at)
