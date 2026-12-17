import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import APIRouter, Depends, FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from app.api.routes import applications, auth, automation, azure, dashboards, discovery, observability
from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine, get_db
from app.services.demo_seeder import ensure_demo_workspace_seeded
from app.workers.scheduler import periodic_discovery_loop

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        ensure_demo_workspace_seeded(db)
    finally:
        db.close()

    stop_event = asyncio.Event()
    scheduler_task = None
    if settings.DISCOVERY_ENABLE_SCHEDULER:
        scheduler_task = asyncio.create_task(periodic_discovery_loop(stop_event))

    try:
        yield
    finally:
        stop_event.set()
        if scheduler_task:
            scheduler_task.cancel()
            try:
                await scheduler_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    description="Enterprise Azure Application Intelligence & Observability Platform (AAIOP)",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root_or_azure_oauth_callback(
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    error_description: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    if code is not None or error is not None or state is not None:
        return auth.handle_azure_oauth_callback(
            db,
            code=code,
            state=state,
            error=error,
            error_description=error_description,
        )
    return {"status": "healthy", "service": settings.APP_SHORT_NAME, "environment": settings.AAIOP_ENV}


@app.get("/health")
def health_check():
    return {"status": "healthy", "service": settings.APP_SHORT_NAME, "environment": settings.AAIOP_ENV}


def _mount_routers(prefix: str) -> APIRouter:
    api = APIRouter(prefix=prefix)
    api.include_router(auth.router)
    api.include_router(azure.router)
    api.include_router(discovery.router)
    api.include_router(applications.router)
    api.include_router(dashboards.router)
    api.include_router(observability.router)
    api.include_router(automation.router)
    return api


app.include_router(_mount_routers("/api"))
app.include_router(_mount_routers("/api/v1"))
