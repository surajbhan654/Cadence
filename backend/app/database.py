from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base
from sqlalchemy.pool import NullPool

from app.config import settings

# Tests run each test in its own event loop; a pooled asyncpg connection
# opened in one loop can't be reused from another, so the test suite gets
# a fresh connection per checkout instead.
_engine_kwargs = {"poolclass": NullPool} if settings.ENVIRONMENT == "test" else {}

engine = create_async_engine(settings.DATABASE_URL, echo=False, **_engine_kwargs)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)
Base = declarative_base()

async def get_db():
    async with AsyncSessionLocal() as session:
        yield session
