from __future__ import annotations

from datetime import date

from fastapi import APIRouter, File, HTTPException, Response, UploadFile

from ..db import create_backup_bytes, restore_backup_bytes

router = APIRouter(prefix="/api/backup", tags=["backup"])


@router.get("/download")
def download_backup() -> Response:
    data = create_backup_bytes()
    filename = f"expenses-backup-{date.today().isoformat()}.json"
    return Response(
        content=data,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/restore")
async def restore_backup(file: UploadFile = File(...)) -> dict:
    data = await file.read()
    try:
        restore_backup_bytes(data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": "restored", "bytes": len(data)}
