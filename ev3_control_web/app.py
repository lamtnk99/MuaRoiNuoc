from __future__ import annotations

import logging
import os
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import FastAPI, File, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, ConfigDict, Field

from . import __version__
from .config import PROTOCOL_VERSION, get_default_config
from .pybricks.core import MAX_ACTION_TIMEOUT_MS, MAX_WIRE_ID
from .security import SESSION_COOKIE, SESSION_MAX_AGE, Session, SessionSigner, hash_password, verify_password
from .storage import MAX_AUDIO_BYTES, AppStorage
from .spike import build_program
from .robots import RobotSettings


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
    timeoutMs: int = Field(ge=1000, le=MAX_ACTION_TIMEOUT_MS)


SurveyChoice = Annotated[str, Field(min_length=1, max_length=300)]
SurveyRating = Literal["1", "2", "3", "4", "5"]
SurveyKnowledge = Literal["No knowledge", "Limited knowledge", "Basic knowledge", "Advanced knowledge", "In-depth knowledge"]


class SurveyResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    lang: Literal["vi", "en", "fr", "zh"]
    country: SurveyChoice
    age: SurveyChoice
    aw1: SurveyChoice
    lk1: SurveyRating
    lk2: SurveyRating
    lk3: SurveyRating
    lk4: SurveyRating
    lk5: SurveyRating
    lk6: SurveyRating
    lk7: SurveyRating
    lk8: SurveyRating
    lk9: SurveyRating
    most: SurveyChoice
    improve: str = Field(default="", max_length=2000)


class ExperienceSurveyResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    lang: Literal["vi", "en", "fr", "zh", "es"]
    country: SurveyChoice
    age: SurveyChoice
    pre: SurveyKnowledge
    post: SurveyKnowledge
    ef1: SurveyRating
    ef2: SurveyRating
    ef3: SurveyRating
    ef4: SurveyRating
    next: SurveyChoice


class SpikeFaultEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    at: str = Field(max_length=32)
    event: str = Field(max_length=40)
    message: str = Field(max_length=420)


class SpikeWriteReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: str = Field(max_length=16)
    offset: int = Field(ge=0, le=512)
    size: int = Field(ge=1, le=512)
    expectedCredit: int | None = Field(ge=0, le=65535)
    elapsedMs: int = Field(ge=0)
    outcome: Literal["complete", "timeout", "failed"]
    read: int = Field(ge=0, le=65535)
    visibility: Literal["visible", "hidden", "prerender", "unknown"]
    gattConnected: bool | None


class SpikeRadioReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int = Field(ge=1, le=8)
    rssi: int = Field(ge=-128, le=20)
    age_ms: int | None = Field(ge=0)


class SpikeFaultReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Literal["performance", "robot-admin"]
    phase: str = Field(max_length=32)
    code: str = Field(max_length=40)
    message: str = Field(max_length=500)
    session: int = Field(ge=0, le=MAX_WIRE_ID)
    command: str = Field(max_length=16)
    sequence: int = Field(ge=0, le=MAX_WIRE_ID)
    firmware: str = Field(max_length=48)
    profile: str = Field(max_length=32)
    master_build: str = Field(max_length=80)
    slot: int | None = Field(ge=0, le=255)
    running: bool | None
    heartbeat_age_ms: int | None = Field(ge=0)
    stdout_age_ms: int | None = Field(ge=0)
    watchdog_ms: int | None = Field(default=None, ge=0, le=10000)
    host_lease_ms: int | None = Field(default=None, ge=1800, le=3000)
    ping_age_ms: int | None = Field(default=None, ge=0)
    transport_version: int | None = Field(default=None, ge=1)
    dropped_status: int | None = Field(default=None, ge=0)
    heartbeat_queued: bool | None = None
    compact_ping: bool | None = None
    pong_credit: bool | None = None
    heartbeat_ms: int | None = Field(default=None, ge=1, le=1000)
    pong_rtt_ms: int | None = Field(default=None, ge=0)
    max_pong_rtt_ms: int | None = Field(default=None, ge=0)
    radio: list[SpikeRadioReport] = Field(default_factory=list, max_length=8)
    last_write: SpikeWriteReport | None = None
    expected: list[Annotated[int, Field(ge=1, le=8)]] = Field(max_length=8)
    counters: dict[Literal["sent", "read", "expected"], int] = Field(max_length=3)
    wire: str = Field(max_length=420)
    recent: list[SpikeFaultEvent] = Field(max_length=12)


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


@app.post("/api/admin/robot-faults", status_code=201)
async def record_spike_fault(body: SpikeFaultReport, request: Request, x_csrf_token: str | None = Header(default=None)) -> dict:
    _require_csrf(request, x_csrf_token)
    incident_id = uuid4().hex[:12]
    logging.getLogger("uvicorn.error").warning("SPIKE_FAULT id=%s %s", incident_id, body.model_dump_json(exclude_unset=True))
    return {"id": incident_id}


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


@app.get("/spike", response_class=HTMLResponse)
async def spike_page(request: Request) -> HTMLResponse:
    return RedirectResponse(url="/admin/robots?tab=spike", status_code=303)


@app.get("/admin/robots", response_class=HTMLResponse)
async def robot_admin_page(request: Request) -> HTMLResponse:
    if not _session(request):
        return RedirectResponse(url="/?login=1&next=/admin/robots", status_code=303)
    return templates.TemplateResponse(request=request, name="spike.html", context={"app_version": __version__})


@app.get("/api/admin/robots")
async def robot_settings(request: Request) -> dict:
    _require_session(request)
    return {"robots": storage.robot_settings()}


@app.put("/api/admin/robots")
async def update_robots(body: RobotSettings, request: Request, x_csrf_token: str | None = Header(default=None)) -> dict:
    _require_csrf(request, x_csrf_token)
    return {"robots": storage.save_robot_settings(body.model_dump())}


@app.get("/api/spike/program")
async def spike_program(
    request: Request,
    hub_id: int = Query(default=0, ge=0, le=8),
    team: int = Query(default=2026, ge=1, le=65535),
    channel: int = Query(default=40, ge=0, le=247),
    ports: str = Query(default="", max_length=6),
) -> Response:
    _require_session(request)
    try:
        source = build_program(hub_id, team, channel, ports)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    role = "master" if hub_id == 0 else "satellite"
    return Response(source, media_type="text/x-python; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="spike_{role}_{hub_id}.py"',
        "Cache-Control": "no-store",
    })


@app.get("/api/default-config")
async def default_config() -> dict:
    return get_default_config()


@app.post("/api/survey/responses", status_code=201)
async def submit_survey(body: SurveyResponse | ExperienceSurveyResponse) -> dict:
    storage.save_survey_response(body.model_dump())
    return {"saved": True}


@app.get("/api/survey/results")
async def survey_results(request: Request, version: Annotated[int, Query(ge=1, le=2)] = 1) -> JSONResponse:
    _require_session(request)
    return JSONResponse({"rows": storage.survey_responses(version)}, headers={"Cache-Control": "no-store"})


@app.get("/api/runtime-config")
async def runtime_config() -> dict:
    config = get_default_config()
    config["games"] = storage.runtime_games()
    config["robots"] = storage.robot_settings()
    config["mailboxes"] = config["robots"]["ev3"]["mailboxes"]
    config["timings"] = config["robots"]["ev3"]["timings"]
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
    return {"games": storage.runtime_games(), "maxAudioBytes": MAX_AUDIO_BYTES,
            "maxActionTimeoutMs": MAX_ACTION_TIMEOUT_MS}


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
