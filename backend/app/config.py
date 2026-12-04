from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "postgresql+psycopg://localhost:5432/workpulse"
    slm_base_url: str = "http://localhost:8080/v1"
    slm_model_name: str = "qwen2.5-3b-instruct"
    slm_timeout_seconds: float = 30.0
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8081"

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        return origins or ["*"]


settings = Settings()
