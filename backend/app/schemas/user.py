from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator
from datetime import datetime
from typing import List, Optional


# Labeller IDs are uppercase alphanumeric with optional dashes/underscores.
_LABELLER_PATTERN = r"^[A-Za-z0-9_-]{2,50}$"
_EMP_ID_PATTERN = r"^[A-Za-z0-9_/.-]{1,50}$"


def _blank_to_none(v):
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


class UserBase(BaseModel):
    email: EmailStr
    name: str = Field(..., min_length=1, max_length=100)
    labeller_id: str = Field(..., pattern=_LABELLER_PATTERN)
    role_id: int = Field(..., ge=1)
    shift_id: int = Field(..., ge=1)
    emp_id: Optional[str] = Field(None, pattern=_EMP_ID_PATTERN)

    _emp_blank = field_validator("emp_id", mode="before")(_blank_to_none)


class UserCreate(UserBase):
    # Optional operator skills / badges to give the new user straight away.
    skill_ids: List[int] = Field(default_factory=list, max_length=50)
    # Admin sets an explicit password OR asks the system to generate one —
    # exactly one of the two, every user needs a password going forward.
    password: Optional[str] = Field(None, min_length=8, max_length=100)
    generate_password: bool = False

    @model_validator(mode="after")
    def _one_password_source(self):
        if bool(self.password) == bool(self.generate_password):
            raise ValueError(
                "provide exactly one of `password` or `generate_password=true`"
            )
        return self


class UserUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    labeller_id: Optional[str] = Field(None, pattern=_LABELLER_PATTERN)
    # "" clears it (sent as null after the validator).
    emp_id: Optional[str] = Field(None, pattern=_EMP_ID_PATTERN)
    role_id: Optional[int] = Field(None, ge=1)

    _emp_blank = field_validator("emp_id", mode="before")(_blank_to_none)
    shift_id: Optional[int] = Field(None, ge=1)
    is_approved: Optional[bool] = None
    is_active: Optional[bool] = None


class UserResponse(BaseModel):
    user_id: int
    email: EmailStr
    name: str
    labeller_id: str
    emp_id: Optional[str] = None
    role: str  # role name, joined in API
    shift_id: int
    shift_name: Optional[str] = None  # shift name, joined in API
    is_approved: bool
    is_active: bool
    must_change_password: bool
    created_at: datetime
    updated_at: datetime
    # Operator skills / badges the user holds (taxonomy items of kind "skill").
    skill_ids: List[int] = []
    avatar_version: Optional[int] = None

    class Config:
        from_attributes = True


class AvatarUpload(BaseModel):
    """A small image already compressed in the browser, as a data URL."""
    data_url: str = Field(..., max_length=200_000)


class UserSkillsUpdate(BaseModel):
    """Replace the user's skills with exactly these (taxonomy skill ids)."""
    skill_ids: List[int] = Field(default_factory=list, max_length=50)


class UserSummary(BaseModel):
    """Low-privilege shape for pickers (e.g. "send for review to a QA
    user") and click-through popups (e.g. clicking a recorder/QA name on
    an assignment row) - name/email/shift/role only, deliberately excludes
    labeller id, join date, active/approved status, and anything else from
    the full user record. Exposed to any authenticated user regardless of
    whether they hold the full users.list permission."""
    user_id: int
    name: str
    email: str
    shift: Optional[str] = None
    avatar_version: Optional[int] = None
    role: str
    # Only filled in for callers who may already see the full user list
    # (users.list - admins): the profile popup shows these to them.
    labeller_id: Optional[str] = None
    emp_id: Optional[str] = None
    skill_ids: Optional[List[int]] = None
    is_active: Optional[bool] = None

    class Config:
        from_attributes = True


class UserCreateResponse(UserResponse):
    # Only ever populated once, on the create-user response, when the admin
    # asked the system to generate a password. Never returned again after
    # this — the plaintext password is not stored anywhere.
    generated_password: Optional[str] = None


class PasswordResetRequest(BaseModel):
    password: Optional[str] = Field(None, min_length=8, max_length=100)
    generate_password: bool = False

    @model_validator(mode="after")
    def _one_password_source(self):
        if bool(self.password) == bool(self.generate_password):
            raise ValueError(
                "provide exactly one of `password` or `generate_password=true`"
            )
        return self


class PasswordResetResponse(BaseModel):
    generated_password: Optional[str] = None


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=8, max_length=100)
