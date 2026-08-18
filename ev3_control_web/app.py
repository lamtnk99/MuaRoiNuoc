from __future__ import annotations

import os
import time
from collections import defaultdict, deque
from pathlib import Path

from fastapi import FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, ConfigDict, Field

from . import __version__
from .config import PROTOCOL_VERSION, get_default_config
from .security import SESSION_COOKIE, SESSION_MAX_AGE, Session, SessionSigner, hash_password, verify_password
from .storage import MAX_AUDIO_BYTES, AppStorage


PACKAGE_DIR = Path(__file__).resolve().parent
storage = AppStorage()
signer = SessionSigner(storage.session_secret())

seed_password = os.getenv("EV3_ADMIN_PASSWORD")
if seed_password and not storage.get_password_hash():
    storage.set_password_hash(hash_password(seed_password))

app = FastAPI(title="Hồn Rối Nhân Hòa · EV3", version=__version__, docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=PACKAGE_DIR / "static"), name="static")
templates = Jinja2Templates(directory=PACKAGE_DIR / "templates")
_login_attempts: dict[str, deque[float]] = defaultdict(deque)


class LoginBody(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class GameUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    opcode: int = Field(ge=1, le=89)
    runLabel: str = Field(min_length=1, max_length=40)
    enabled: bool
    timeoutMs: int = Field(ge=1000, le=120000)


def _session(request: Request) -> Session | None:
    return signer.verify(request.cookies.get(SESSION_COOKIE))


def _require_session(request: Request) -> Session:
    session = _session(request)
    if not session:
        raise HTTPException(status_code=401, detail="Cần đăng nhập operator")
    return session


def _require_csrf(request: Request, csrf_token: str | None) -> Session:
    session = _require_session(request)
    if not csrf_token or csrf_token != session.csrf:
        raise HTTPException(status_code=403, detail="CSRF token không hợp lệ")
    return session


def _is_local_request(request: Request) -> bool:
    host = request.client.host if request.client else ""
    return host in {"127.0.0.1", "::1", "localhost", "testclient"}


def _secure_cookie(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip()
    return (forwarded or request.url.scheme) == "https"


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_MAX_AGE,
        httponly=True,
        secure=_secure_cookie(request),
        samesite="strict",
        path="/",
    )


@app.get("/", response_class=HTMLResponse)
async def index(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request=request, name="index.html", context={"app_version": __version__})


@app.get("/admin", response_class=HTMLResponse)
async def admin_page(request: Request) -> HTMLResponse:
    if not _session(request):
        return RedirectResponse(url="/?login=1&next=/admin", status_code=303)
    return templates.TemplateResponse(request=request, name="admin.html", context={"app_version": __version__})


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "appVersion": __version__, "protocolVersion": PROTOCOL_VERSION}


@app.get("/api/default-config")
async def default_config() -> dict:
    return get_default_config()


@app.get("/api/runtime-config")
async def runtime_config() -> dict:
    config = get_default_config()
    config["games"] = storage.runtime_games()
    config.pop("buttons", None)
    return config


@app.get("/api/auth/session")
async def auth_session(request: Request) -> dict:
    session = _session(request)
    return {
        "authenticated": bool(session),
        "csrfToken": session.csrf if session else None,
        "expiresAt": session.expires_at if session else None,
        "needsSetup": storage.get_password_hash() is None,
        "localSetupAllowed": _is_local_request(request),
    }


@app.post("/api/auth/setup")
async def auth_setup(body: LoginBody, request: Request) -> JSONResponse:
    if storage.get_password_hash() is not None:
        raise HTTPException(status_code=409, detail="Mật khẩu đã được thiết lập")
    if not _is_local_request(request):
        raise HTTPException(status_code=403, detail="Thiết lập đầu tiên chỉ được phép trên localhost")
    try:
        storage.set_password_hash(hash_password(body.password))
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    token, session = signer.create()
    response = JSONResponse({"authenticated": True, "csrfToken": session.csrf})
    _set_session_cookie(response, request, token)
    return response


@app.post("/api/auth/login")
async def auth_login(body: LoginBody, request: Request) -> JSONResponse:
    client = request.client.host if request.client else "unknown"
    now = time.monotonic()
    attempts = _login_attempts[client]
    while attempts and now - attempts[0] > 60:
        attempts.popleft()
    if len(attempts) >= 8:
        raise HTTPException(status_code=429, detail="Thử lại sau một phút")
    password_hash = storage.get_password_hash()
    if not password_hash:
        raise HTTPException(status_code=503, detail="Chưa thiết lập mật khẩu admin")
    if not verify_password(body.password, password_hash):
        attempts.append(now)
        raise HTTPException(status_code=401, detail="Mật khẩu không đúng")
    attempts.clear()
    token, session = signer.create()
    response = JSONResponse({"authenticated": True, "csrfToken": session.csrf})
    _set_session_cookie(response, request, token)
    return response


@app.post("/api/auth/logout")
async def auth_logout(request: Request, x_csrf_token: str | None = Header(default=None)) -> JSONResponse:
    _require_csrf(request, x_csrf_token)
    response = JSONResponse({"authenticated": False})
    response.delete_cookie(SESSION_COOKIE, path="/", samesite="strict")
    return response


@app.get("/api/admin/games")
async def admin_games(request: Request) -> dict:
    _require_session(request)
    return {"games": storage.runtime_games(), "maxAudioBytes": MAX_AUDIO_BYTES}


@app.put("/api/admin/games/{game_id}")
async def update_game(
    game_id: int,
    body: GameUpdate,
    request: Request,
    x_csrf_token: str | None = Header(default=None),
) -> dict:
    _require_csrf(request, x_csrf_token)
    if game_id not in range(1, 9):
        raise HTTPException(status_code=404, detail="Không tìm thấy tích trò")
    try:
        game = storage.update_game(
            game_id,
            opcode=body.opcode,
            run_label=body.runLabel,
            enabled=body.enabled,
            timeout_ms=body.timeoutMs,
        )
        return {"game": game}
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/admin/games/{game_id}/audio")
async def upload_audio(
    game_id: int,
    request: Request,
    audio: UploadFile = File(...),
    x_csrf_token: str | None = Header(default=None),
) -> dict:
    _require_csrf(request, x_csrf_token)
    if game_id not in range(1, 9):
        raise HTTPException(status_code=404, detail="Không tìm thấy tích trò")
    try:
        game = storage.save_audio(game_id, audio.file, audio.filename or "audio", audio.content_type or "")
        return {"game": game}
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        await audio.close()


@app.delete("/api/admin/games/{game_id}/audio")
async def delete_audio(
    game_id: int,
    request: Request,
    x_csrf_token: str | None = Header(default=None),
) -> dict:
    _require_csrf(request, x_csrf_token)
    if game_id not in range(1, 9):
        raise HTTPException(status_code=404, detail="Không tìm thấy tích trò")
    return {"game": storage.delete_audio(game_id)}


@app.get("/media/audio/{asset_id}")
async def media_audio(asset_id: str) -> FileResponse:
    found = storage.find_audio(asset_id)
    if not found:
        raise HTTPException(status_code=404, detail="Không tìm thấy audio")
    path, mime_type = found
    return FileResponse(path, media_type=mime_type, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/manifest.webmanifest")
async def manifest() -> FileResponse:
    return FileResponse(PACKAGE_DIR / "static" / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/sw.js")
async def service_worker() -> FileResponse:
    return FileResponse(
        PACKAGE_DIR / "static" / "sw.js",
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache"},
    )
