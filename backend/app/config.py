from functools import lru_cache
from pathlib import Path
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DATABASE_PATH = BASE_DIR / "data" / "textbook.db"


class Settings(BaseSettings):
    database_url: str = Field(
        default=f"sqlite:///{DEFAULT_DATABASE_PATH}",
        validation_alias=AliasChoices("DATABASE_URL", "SQLITE_URL"),
    )
    admin_token: str = Field(default="", validation_alias=AliasChoices("ADMIN_TOKEN", "admin_token"))
    smartedu_auth: str = Field(default="", validation_alias=AliasChoices("SMARTEDU_AUTH", "smartedu_auth"))
    frontend_dist: Path = BASE_DIR / "frontend" / "dist"
    pdf_dir: Path = BASE_DIR / "static" / "pdf"
    thumbnail_dir: Path = BASE_DIR / "static" / "thumbnails"
    material_version_url: str = "https://s-file-2.ykt.cbern.com.cn/zxx/ndrs/resources/tch_material/version/data_version.json"
    detail_base: str = "https://s-file-1.ykt.cbern.com.cn/zxx/ndrv2/resources/tch_material/details"
    audio_base: str = "https://s-file-1.ykt.cbern.com.cn/zxx/ndrs/resources"
    request_timeout: int = 30

    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", env_file_encoding="utf-8", extra="ignore")


@lru_cache
def get_settings():
    return Settings()


settings = get_settings()
