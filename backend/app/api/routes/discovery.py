from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.mock_state import is_mock_data_enabled
from app.core.security import (
    WRITE_ROLES,
    CurrentUser,
    get_current_user,
    parse_uuid,
    record_audit_log,
    require_roles,
)
from app.discovery.engine import run_discovery_job
from app.models.entities import AzureConnection, AzureResource, DiscoveryJob, DiscoveryJobResult
from app.schemas.common import DiscoveryStartRequest

router = APIRouter(prefix="/discovery", tags=["Resource Discovery"])


def _serialize_job(job: DiscoveryJob) -> dict:
    return {
        "id": str(job.id),
        "application_id": str(job.application_id) if job.application_id else None,
        "connection_id": str(job.connection_id) if job.connection_id else None,
        "subscription_ids": job.subscription_ids,
        "resource_groups": job.resource_groups,
        "status": job.status,
        "total_resources": job.total_resources,
        "discovered_resources": job.discovered_resources,
        "analysed_resources": job.analysed_resources,
        "failed_resources": job.failed_resources,
        "category_breakdown": job.category_breakdown,
        "duration_seconds": job.duration_seconds,
        "error_message": job.error_message,
        "started_at": job.started_at.isoformat(),
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
        "is_demo": job.is_demo,
    }


@router.post("/start")
def start_discovery(
    payload: DiscoveryStartRequest,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles(WRITE_ROLES)),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    conn = None
    if payload.connection_id:
        conn = (
            db.query(AzureConnection)
            .filter(AzureConnection.id == payload.connection_id, AzureConnection.tenant_id == tid, AzureConnection.is_deleted.is_(False))
            .first()
        )
    else:
        # Prefer connected live connection; otherwise fall back to Demo connection
        conn = (
            db.query(AzureConnection)
            .filter(
                AzureConnection.tenant_id == tid,
                AzureConnection.is_deleted.is_(False),
                AzureConnection.is_demo.is_(False),
                AzureConnection.status == "connected",
            )
            .first()
        ) or (
            db.query(AzureConnection)
            .filter(AzureConnection.tenant_id == tid, AzureConnection.is_deleted.is_(False))
            .first()
        )

    job = run_discovery_job(
        db,
        tenant_id=tid,
        subscription_ids=payload.subscription_ids,
        resource_groups=payload.resource_groups,
        connection=conn,
        application_id=payload.application_id,
    )
    record_audit_log(
        db,
        tenant_id=tid,
        actor_email=user.email,
        actor_role=user.role.value,
        action="discovery.executed",
        entity_type="DiscoveryJob",
        entity_id=str(job.id),
        details={"total_resources": job.total_resources, "status": job.status, "is_demo": job.is_demo},
    )
    db.commit()
    db.refresh(job)
    return _serialize_job(job)


@router.get("/jobs")
def list_discovery_jobs(
    limit: int = Query(default=25, ge=1, le=200),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    q = db.query(DiscoveryJob).filter(DiscoveryJob.tenant_id == tid)
    if not is_mock_data_enabled(db, tid):
        q = q.filter(DiscoveryJob.is_demo.is_(False))
    jobs = q.order_by(DiscoveryJob.started_at.desc()).limit(limit).all()
    return {"items": [_serialize_job(j) for j in jobs]}


@router.get("/{job_id}")
def get_discovery_job(
    job_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    job = db.query(DiscoveryJob).filter(DiscoveryJob.id == job_id, DiscoveryJob.tenant_id == tid).first()
    if not job:
        raise HTTPException(status_code=404, detail="Discovery job not found")
    return _serialize_job(job)


@router.get("/{job_id}/resources")
def get_discovery_job_resources(
    job_id: UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    tid = parse_uuid(user.tenant_id, "tenant_id")
    job = db.query(DiscoveryJob).filter(DiscoveryJob.id == job_id, DiscoveryJob.tenant_id == tid).first()
    if not job:
        raise HTTPException(status_code=404, detail="Discovery job not found")

    rows = (
        db.query(DiscoveryJobResult, AzureResource)
        .join(AzureResource, DiscoveryJobResult.resource_id == AzureResource.id)
        .filter(DiscoveryJobResult.discovery_job_id == job_id, DiscoveryJobResult.tenant_id == tid)
        .all()
    )
    return {
        "job": _serialize_job(job),
        "items": [
            {
                "id": str(res.id),
                "azure_resource_id": res.azure_resource_id,
                "name": res.name,
                "resource_type": res.resource_type,
                "category": res.category,
                "subscription_id": res.subscription_id,
                "resource_group": res.resource_group,
                "location": res.location,
                "sku": res.sku,
                "provisioning_state": res.provisioning_state,
                "health_status": res.health_status,
                "monitoring_configured": res.monitoring_configured,
                "tags": res.tags,
                "properties": res.properties,
                "available_metrics": res.available_metrics,
                "analysis_status": jr.status,
                "change_type": jr.change_type,
                "analysis_notes": jr.analysis_notes,
                "is_demo": res.is_demo,
            }
            for jr, res in rows
        ],
    }
