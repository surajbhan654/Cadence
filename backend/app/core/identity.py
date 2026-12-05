"""
Blind review: who recorded a task and who reviewed it are only visible to
people allowed to see them (identities.view - admins by default; super_admin
always). Everyone else sees their own name and nobody else's: a QA reviewer
doesn't learn which recorder made a recording, and a recorder doesn't learn
which QA reviewed it.

The signed-in viewer is noted once per request (core/deps.py); the response
schemas (task, assignment, recording, feedback) blank the other person's
name/email/id when they're built - so every endpoint, list or nested object
is covered without each one having to remember.
"""

from contextvars import ContextVar
from typing import Optional

IDENTITIES_PERMISSION = "identities.view"

# (viewer user_id, may see everyone) - None outside a signed-in request
# (startup, scripts): nothing is hidden there.
_viewer: ContextVar[Optional[tuple[int, bool]]] = ContextVar("orbit_viewer", default=None)


def set_viewer(user_id: int, sees_identities: bool) -> None:
    _viewer.set((user_id, sees_identities))


def hidden(person_id: Optional[int]) -> bool:
    """True when the current viewer mustn't see who `person_id` is."""
    v = _viewer.get()
    if v is None or v[1]:
        return False
    return person_id != v[0]
