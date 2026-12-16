import asyncio
import logging
from datetime import datetime, timedelta, timezone

from app.core.config import get_settings
from app.core.database import SessionLocal
from app.discovery.engine import run_discovery_job
from app.models.entities import Application, ApplicationEnvironment, AzureConnection

logger = logging.getLogger("aaiop.scheduler")
settings = get_settings()


async def periodic_discovery_loop(stop_event: asyncio.Event) -> None:
    """
    Background continuous discovery worker:
    Periodically refreshes inventory and detects configuration drift for onboarded
    applications whose discovery interval has elapsed.
    """
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=60.0)
        except asyncio.TimeoutError:
            pass

        if stop_event.is_set():
            break

        db = SessionLocal()
        try:
            now = datetime.now(timezone.utc)
            apps = (
                db.query(Application)
                .filter(
                    Application.is_deleted.is_(False),
                    Application.periodic_discovery_enabled.is_(True),
                )
                .all()
            )
            for app in apps:
                interval = max(app.discovery_interval_minutes or settings.DISCOVERY_INTERVAL_MINUTES, 5)
                last_run = app.last_discovery_at
                if last_run is not None:
                    if last_run.tzinfo is None:
                        last_run = last_run.replace(tzinfo=timezone.utc)
                    if now - last_run < timedelta(minutes=interval):
                        continue

                env = (
                    db.query(ApplicationEnvironment)
                    .filter(ApplicationEnvironment.application_id == app.id)
                    .first()
                )
                if not env or not env.subscription_ids:
                    continue

                conn = (
                    db.query(AzureConnection)
                    .filter(
                        AzureConnection.tenant_id == app.tenant_id,
                        AzureConnection.is_deleted.is_(False),
                        AzureConnection.is_demo == app.is_demo,
                    )
                    .first()
                )
                run_discovery_job(
                    db,
                    tenant_id=app.tenant_id,
                    subscription_ids=env.subscription_ids,
                    resource_groups=env.resource_group_names,
                    connection=conn,
                    application_id=app.id,
                )
                db.commit()
        except Exception as exc:
            logger.warning("Periodic discovery tick error: %s", exc)
            db.rollback()
        finally:
            db.close()
