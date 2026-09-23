from fastapi import FastAPI

from config import settings
from routers import cluster, embed, health

app = FastAPI(
    title="Tab Manager AI Service",
    version="1.0.0",
    description="Embedding + clustering service for the tab manager.",
)

app.include_router(health.router)
app.include_router(embed.router)
app.include_router(cluster.router)