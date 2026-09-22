from fastapi import FastAPI

from config import settings
from routers import embed, health

app = FastAPI(
    title="Tab Manager AI Service",
    version="1.0.0",
    description="Embedding service: nhận tab title/url, trả vector 384-dim.",
)

app.include_router(health.router)
app.include_router(embed.router)