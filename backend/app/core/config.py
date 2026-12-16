from functools import lru_cache
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "Azure Application Intelligence & Observability Platform"
    APP_SHORT_NAME: str = "AAIOP"
    API_V1_PREFIX: str = "/api/v1"
    AAIOP_ENV: str = "development"
    AAIOP_SECRET_KEY: str = "aaiop-dev-secret-key-change-in-production-32b"
    AAIOP_CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000"

    # Defaults to local SQLite for instant zero-config startup; set DATABASE_URL to PostgreSQL in prod/Docker.
    DATABASE_URL: str = "sqlite:///./aaiop_local.db"

    AZURE_TENANT_ID: str = ""
    AZURE_CLIENT_ID: str = ""
    AZURE_CLIENT_SECRET: str = ""
    AZURE_USE_MANAGED_IDENTITY: bool = False

    DISCOVERY_INTERVAL_MINUTES: int = 30
    DISCOVERY_ENABLE_SCHEDULER: bool = True

    @property
    def cors_origins(self) -> List[str]:
        return [origin.strip() for origin in self.AAIOP_CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def has_default_azure_credentials(self) -> bool:
        return bool(
            (self.AZURE_TENANT_ID and self.AZURE_CLIENT_ID and self.AZURE_CLIENT_SECRET)
            or self.AZURE_USE_MANAGED_IDENTITY
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
