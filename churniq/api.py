"""FastAPI batch scoring and optional hosting of the public demo."""

import json
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .predict import predict
from .schema import Account, Batch

WEB = Path(__file__).resolve().parents[1] / "web"
MODEL = json.loads(Path(os.environ.get("CHURNIQ_MODEL", WEB / "model.json")).read_text())
app = FastAPI(title="ChurnIQ", version="1.0.0", description="30-day subscription churn prediction")


@app.middleware("http")
async def headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    # Avoid returning account contents in an error body.
    return JSONResponse(status_code=422, content={"detail": [
        {"loc": e["loc"], "msg": e["msg"]} for e in exc.errors()[:10]
    ]})


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL["name"], "data": MODEL["source"]}


@app.post("/api/predict")
def score(account: Account):
    return {"model_source": MODEL["source"], **predict(MODEL, account.model_dump())}


@app.post("/api/batch")
def batch(payload: Batch):
    rows = [predict(MODEL, a.model_dump()) for a in payload.customers]
    loss = sum(a.monthly_revenue * r["probability"] for a, r in zip(payload.customers, rows))
    return dict(model_source=MODEL["source"], customers=rows, expected_loss=round(loss, 2),
                mean_risk=sum(r["probability"] for r in rows) / len(rows))


if "CHURNIQ_MODEL" not in os.environ:
    app.mount("/", StaticFiles(directory=WEB, html=True), name="demo")
