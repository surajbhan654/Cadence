from jose import JWTError, jwt
from datetime import datetime, timedelta
from passlib.context import CryptContext
from app.config import settings
import hashlib
import hmac
import secrets

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

def create_access_token(data: dict, expires_delta: timedelta = None):
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return encoded_jwt

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    return pwd_context.verify(password, password_hash)

def generate_temp_password(length: int = 12) -> str:
    """Human-typeable random password: unambiguous alphabet, guaranteed mix."""
    import string
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
    while True:
        pwd = "".join(secrets.choice(alphabet) for _ in range(length))
        if (
            any(c.islower() for c in pwd)
            and any(c.isupper() for c in pwd)
            and any(c.isdigit() for c in pwd)
        ):
            return pwd

def create_refresh_token():
    return secrets.token_urlsafe(64)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    return pwd_context.verify(password, password_hash)


def generate_temp_password(length: int = 12) -> str:
    """Generate a random, easy-to-type temporary password.

    Guarantees at least one lowercase, one uppercase, and one digit so it
    always satisfies typical password rules. Excludes visually ambiguous
    characters (0/O, 1/l/I) to reduce transcription errors when an admin
    reads it aloud or copy/pastes it to share with a new user.
    """
    lower = "abcdefghjkmnpqrstuvwxyz"
    upper = "ABCDEFGHJKMNPQRSTUVWXYZ"
    digits = "23456789"
    all_chars = lower + upper + digits

    required = [secrets.choice(lower), secrets.choice(upper), secrets.choice(digits)]
    rest = [secrets.choice(all_chars) for _ in range(max(length - len(required), 0))]
    pwd_chars = required + rest
    # Shuffle securely so the fixed-position guarantees above aren't visible.
    for i in range(len(pwd_chars) - 1, 0, -1):
        j = secrets.randbelow(i + 1)
        pwd_chars[i], pwd_chars[j] = pwd_chars[j], pwd_chars[i]
    return "".join(pwd_chars)

def verify_refresh_token(token: str):
    # No JWT decode – refresh tokens are opaque and stored in DB
    return token

def hash_token(token: str):
    # Refresh tokens are 64-byte random strings (>512 bits of entropy), which
    # already exceeds bcrypt's 72-byte input limit. SHA-256 is the standard
    # choice for hashing high-entropy opaque tokens at rest.
    return hashlib.sha256(token.encode("utf-8")).hexdigest()

def verify_token(token: str, hashed: str):
    return hmac.compare_digest(hash_token(token), hashed)