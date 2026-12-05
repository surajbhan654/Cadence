from pydantic import BaseModel, EmailStr
from typing import Optional, List


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: "UserSessionInfo"


class TokenRefresh(BaseModel):
    access_token: str
    expires_in: int


class UserSessionInfo(BaseModel):
    user_id: int
    email: str
    name: str
    role: str
    shift_id: Optional[int]
    shift_name: Optional[str] = None
    is_approved: bool
    is_active: bool
    must_change_password: bool
    avatar_version: Optional[int] = None
    emp_id: Optional[str] = None
    labeller_id: Optional[str] = None
    permissions: List[str] = []


Token.model_rebuild()
