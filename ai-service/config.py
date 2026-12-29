from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    redis_url: str = "redis://localhost:6379"
    backend_url: str = "http://localhost:3000"
    internal_api_key: str = ""
    queue_name: str = "embed-jobs"
    model_name: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_dim: int = 384
    worker_retry_max: int = 3
    worker_retry_backoff_sec: float = 1.0


settings = Settings()