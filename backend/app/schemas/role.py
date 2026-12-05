from pydantic import BaseModel
from datetime import datetime
from typing import Optional, List


class RoleBase(BaseModel):
    name: str  # role_name_enum
    description: str


class RoleCreate(RoleBase):
    pass


class RoleUpdate(BaseModel):
    description: Optional[str] = None


class RoleResponse(RoleBase):
    role_id: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class PermissionResponse(BaseModel):
    permission_id: int
    code: str
    description: Optional[str]
    is_active: bool

    class Config:
        from_attributes = True


class RolePermissionAssign(BaseModel):
    permission_codes: List[str]
