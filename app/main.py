"""Game Library server: accounts and cloud saves, the room-code relay, and the built frontend.

Run locally:  .venv/bin/uvicorn app.main:app --reload --port 8000
"""
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import config
from app.routers import accounts, friends, rooms, saves

unsafeMethods = {"POST", "PUT", "PATCH", "DELETE"}


def sameOrigin(request: Request) -> bool:
    """Browsers send Origin on every cross-site write. Refusing a foreign one (on top of
    SameSite=Lax cookies and JSON-only bodies) shuts out cross-site request forgery."""
    origin = request.headers.get("origin")
    if origin is None:
        return True  # not a browser, or a same-origin request from an old browser
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
    return urlsplit(origin).netloc.lower() == host.split(",")[0].strip().lower()


def createApp() -> FastAPI:
    app = FastAPI(title="Game Library", docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def apiGuard(request: Request, callNext):
        isApi = request.url.path.startswith("/api/")
        if isApi and request.method in unsafeMethods and not sameOrigin(request):
            return JSONResponse(status_code=403, content={"detail": "Cross-site request refused."})
        response = await callNext(request)
        if isApi:
            # Account data must never sit in a shared or browser cache.
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(accounts.router)
    app.include_router(saves.router)
    app.include_router(friends.router)
    app.include_router(rooms.router)

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True, "rooms": len(rooms.registry.rooms)}

    # The built Vite site. Mounted last so the routes above win.
    if config.staticDir.is_dir():
        app.mount("/", StaticFiles(directory=config.staticDir, html=True), name="site")
    return app


app = createApp()
