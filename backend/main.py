from fastapi import FastAPI

from processing import router

app = FastAPI()
app.include_router(router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
