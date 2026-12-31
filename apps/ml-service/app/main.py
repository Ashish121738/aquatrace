from datetime import UTC, datetime

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI(
    title="AquaTrace ML Service",
    version="0.1.0",
)


class HealthResponse(BaseModel):
    service: str
    status: str
    version: str
    timestamp: str


@app.get("/")
def read_root() -> dict[str, str]:
    return {
        "name": "AquaTrace ML Service",
        "version": "0.1.0",
        "status": "ok",
    }


@app.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    return HealthResponse(
        service="ml-service",
        status="ok",
        version="0.1.0",
        timestamp=datetime.now(UTC).isoformat(),
    )
