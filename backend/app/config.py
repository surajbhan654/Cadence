import os
from pydantic_settings import BaseSettings
from typing import List, Optional, Literal

ENV = os.getenv("ENVIRONMENT", "development")

ENV_FILE = ".env.prod" if ENV == "production" else ".env.dev"


class Settings(BaseSettings):
    DATABASE_URL: str
    SECRET_KEY: str
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    BACKEND_CORS_ORIGINS: List[str]
    ENVIRONMENT: str = ENV

    # Refresh-token cookie (critical for production auth behind HTTPS / proxies)
    COOKIE_SECURE: bool = ENV == "production"
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    COOKIE_PATH: str = "/"
    COOKIE_DOMAIN: Optional[str] = None

    # sql/seed.sql only contains real bootstrap data (roles, shifts, the
    # initial super_admin user, default task categories) - no demo/mock
    # data - so it's safe and wanted in every environment, production
    # included. Kept as a setting (not hardcoded) in case that ever needs
    # to change for a specific deployment.
    RUN_SEED_DATA: bool = True

    # sql/dev_seed.sql adds demo login accounts (admin/recorder/QA, on top
    # of seed.sql's single super_admin bootstrap account) + sample tasks -
    # wanted in every environment, production included, so a fresh
    # deployment has real accounts and a task catalogue to click through
    # immediately instead of just the one systemuser login. Kept as a
    # setting (not hardcoded True) so a specific deployment can still turn
    # it off if it ever wants a totally empty catalogue.
    RUN_DEV_SEED_DATA: bool = True

    # Both login (/auth/login) and creating a new user (POST /users) are
    # restricted to this email domain - kept as a setting rather than
    # hardcoded so a different deployment can change it without a code
    # change. Empty string disables the restriction.
    ALLOWED_EMAIL_DOMAIN: str = "gmail.com"

    # AI task generation (Gemini). Set in the backend .env; the model can be
    # switched (e.g. gemini-3.8-flash) without a code change.
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"
    # Voice agent (Gemini Live API). Google's recommended model for this use;
    # set it empty to auto-pick the newest live model the key can use.
    GEMINI_LIVE_MODEL: str = "gemini-3.8-live"
    GEMINI_LIVE_VOICE: str = "Despina"

    class Config:
        env_file = ENV_FILE
        case_sensitive = True


settings = Settings()