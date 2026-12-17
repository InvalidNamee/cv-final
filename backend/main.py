from fastapi import FastAPI

from classification import router as classification_router
from detection import router as detection_router
from segmentation import router as segmentation_router
from matching import router as matching_router
from tracking.router import router as tracking_router

app = FastAPI()
app.include_router(classification_router)
app.include_router(matching_router)
app.include_router(detection_router)
app.include_router(segmentation_router)
app.include_router(tracking_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
