"""
voice_agent.py - the Cadence voice agent (Gemini Live API).

Browser  <-- WebSocket /api/voice/ws -->  this relay  <-- WebSocket -->  Gemini Live

* The browser streams mic audio (PCM16, 16 kHz) up and plays the agent's
  audio (PCM16, 24 kHz) down; transcripts, tool steps, the read-back card and
  the latency figure come down as small JSON messages.
* The Gemini key never leaves the server; the browser only ever talks to us.
* The first message must carry the person's Cadence access token. Everything
  the agent does runs through services/voice_tools.py with that token, so it
  can only do what this person may do (see the three locks described there).

The raw Live WebSocket protocol is used (no SDK), the same way
ai_generate.py calls the REST API directly.
"""

from __future__ import annotations

import asyncio
import base64
import json
import re
import time
from typing import Optional

import httpx
import websockets
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from jose import JWTError, jwt

from app.config import settings
from app.core.logger import logger
from app.core.permissions import _user_permission_codes
from app.crud.user import get_user_by_id
from app.database import AsyncSessionLocal
from app.services.voice_tools import VoiceSession, resolve_mode, system_prompt

router = APIRouter()

# The key goes in a header, never in a URL (URLs end up in logs).
LIVE_URL = ("wss://generativelanguage.googleapis.com/ws/"
            "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent")
MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models"
FALLBACK_MODEL = "gemini-2.5-flash-native-audio-latest"
MAX_SESSION_SEC = 15 * 60       # one conversation; the panel reconnects on demand
MAX_SESSIONS_PER_USER = 2       # e.g. two tabs
MAX_AUDIO_FRAME = 64 * 1024
MAX_TEXT = 2000

_active: dict[int, int] = {}
_model_cache: tuple[float, str] = (0.0, "")


def _scrub(text: str) -> str:
    key = settings.GEMINI_API_KEY
    return text.replace(key, "***") if key else text


async def _live_model() -> str:
    """GEMINI_LIVE_MODEL if set, else the newest general live model this key
    can use (checked once an hour)."""
    global _model_cache
    if settings.GEMINI_LIVE_MODEL:
        return settings.GEMINI_LIVE_MODEL
    if _model_cache[1] and time.monotonic() - _model_cache[0] < 3600:
        return _model_cache[1]
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(MODELS_URL, params={"pageSize": 1000},
                            headers={"x-goog-api-key": settings.GEMINI_API_KEY})
        names = [m["name"].split("/", 1)[-1] for m in r.json().get("models", [])
                 if "bidiGenerateContent" in m.get("supportedGenerationMethods", [])]
    except Exception as e:  # keep going with the fallback
        logger.warning(f"voice: model list failed: {_scrub(str(e))[:200]}")
        names = []
    skip = ("translate", "transcribe", "robotics", "thinking", "tts")
    usable = [n for n in names if "live" in n or "native-audio" in n]
    usable = [n for n in usable if not any(w in n for w in skip)]

    def rank(n: str):
        v = re.search(r"gemini-(\d+(?:\.\d+)?)", n)
        return (float(v.group(1)) if v else 0, "preview" not in n, "latest" in n)

    best = max(usable, key=rank) if usable else FALLBACK_MODEL
    _model_cache = (time.monotonic(), best)
    return best


def _user_id_from(token: str) -> Optional[int]:
    try:
        sub = jwt.decode(token or "", settings.SECRET_KEY, algorithms=[settings.ALGORITHM]).get("sub")
        return int(sub)
    except (JWTError, TypeError, ValueError):
        return None


class _Out:
    """Serialised sends to the browser (several tasks write to it)."""

    def __init__(self, ws: WebSocket):
        self.ws, self.lock = ws, asyncio.Lock()

    async def json(self, data: dict):
        async with self.lock:
            await self.ws.send_text(json.dumps(data, default=str))

    async def audio(self, data: bytes):
        async with self.lock:
            await self.ws.send_bytes(data)


@router.websocket("/voice/ws")
async def voice_ws(ws: WebSocket):
    await ws.accept()
    out = _Out(ws)

    async def fail(msg: str, code: int = 4400):
        try:
            await out.json({"type": "error", "message": msg})
            await ws.close(code)
        except Exception:
            pass

    # ---- 1. who is this? (token in the first message, not the URL)
    try:
        hello = json.loads(await asyncio.wait_for(ws.receive_text(), 10))
    except Exception:
        return await fail("Sign in again to use the voice agent.", 4401)
    uid = _user_id_from(hello.get("token")) if hello.get("type") == "auth" else None
    if uid is None:
        return await fail("Your session has expired. Refresh the page and try again.", 4401)
    async with AsyncSessionLocal() as db:
        user = await get_user_by_id(db, uid)
        if user is None or not user.is_active:
            return await fail("Your account can't use the voice agent.", 4403)
        codes = await _user_permission_codes(db, user)
    role = user.role.name if user.role else ""
    view = hello.get("view") if hello.get("view") in ("recorder", "qa") else None
    mode = resolve_mode(role, codes, view)
    if mode is None:
        return await fail("The voice agent isn't available for your role.", 4403)
    if not settings.GEMINI_API_KEY:
        return await fail("The voice agent isn't set up on this server (no Gemini key).", 4503)
    if _active.get(uid, 0) >= MAX_SESSIONS_PER_USER:
        return await fail("The voice agent is already open in another tab.", 4429)

    async def ask_token():
        await out.json({"type": "need_token"})

    session = VoiceSession(app=ws.app, user=user, role=role, codes=codes, view=view, mode=mode,
                           token=hello["token"], ask_token=ask_token)
    _active[uid] = _active.get(uid, 0) + 1
    model = await _live_model()
    logger.info(f"voice: session start user={uid} role={role} mode={mode} tools={len(session.tools)} model={model}")

    setup = {"setup": {
        "model": f"models/{model}",
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": settings.GEMINI_LIVE_VOICE}}},
        },
        "systemInstruction": {"parts": [{"text": system_prompt(session)}]},
        "tools": [{"functionDeclarations": session.declarations()}],
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
    }}

    try:
        async with websockets.connect(LIVE_URL, extra_headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                                      max_size=None, open_timeout=15, ping_interval=20) as g:
            g_lock = asyncio.Lock()

            async def to_gemini(data: dict):
                async with g_lock:
                    await g.send(json.dumps(data))

            await to_gemini(setup)
            first = json.loads(await asyncio.wait_for(g.recv(), 15))
            if "setupComplete" not in first:
                return await fail("The voice service didn't start. Try again.", 4502)
            await out.json({"type": "ready", "mode": mode, "model": model, "name": user.name,
                            "tools": sorted(session.tools)})
            # the agent says hello first (not shown as something the user said)
            await to_gemini({"realtimeInput": {"text": "[session started]"}})
            await _relay(ws, out, session, to_gemini, g)
    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.warning(f"voice: session error user={uid}: {type(e).__name__}: {_scrub(str(e))[:300]}")
        await fail("The voice connection dropped. Press the mic to start again.", 4500)
    finally:
        _active[uid] = max(0, _active.get(uid, 1) - 1)
        await session.close()
        logger.info(f"voice: session end user={uid}")


async def _relay(ws: WebSocket, out: _Out, s: VoiceSession, to_gemini, g):
    # Latency = end of the user's words -> first sound back. Only timed while
    # the agent is quiet (a transcript that lands mid-reply isn't a new turn).
    state = {"last_user": 0.0, "waiting_first_audio": False, "agent_talking": False}

    def user_activity(text: str = ""):
        s.note_user_input(text)
        if not state["agent_talking"]:
            state["last_user"] = time.monotonic()
            state["waiting_first_audio"] = True

    ended = asyncio.Event()

    async def end_soon():
        # the model normally says bye and the turn ends the session; this is
        # the safety net if it doesn't
        await asyncio.sleep(10)
        if not ended.is_set():
            await out.json({"type": "end"})
            ended.set()

    async def run_tools(calls: list[dict]):
        responses = []
        for fc in calls:
            name, args = fc.get("name", ""), fc.get("args") or {}
            t0 = time.monotonic()
            await out.json({"type": "tool", "name": name, "state": "running", "args": args})
            result = await s.call_tool(name, args)
            ms = round((time.monotonic() - t0) * 1000)
            if result.get("needs_confirmation"):
                await out.json({"type": "pending", "id": result["pending_id"], "summary": result["read_back"]})
                st = "pending"
            else:
                st = "done" if result.get("ok", True) else "error"
            await out.json({"type": "tool", "name": name, "state": st, "ms": ms,
                            "error": result.get("error") if st == "error" else None})
            if name in ("confirm_action", "undo_last") and result.get("ok"):
                await out.json({"type": "action_done", "result": result})
            if name in ("confirm_action", "cancel_action"):
                await out.json({"type": "pending_clear"})
            if name == "end_conversation" and result.get("ok"):
                asyncio.create_task(end_soon())
            responses.append({"id": fc.get("id"), "name": name, "response": {"result": result}})
        await to_gemini({"toolResponse": {"functionResponses": responses}})

    async def browser_to_gemini():
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                return
            if msg.get("bytes") is not None:
                chunk = msg["bytes"]
                if 0 < len(chunk) <= MAX_AUDIO_FRAME:
                    await to_gemini({"realtimeInput": {"audio": {
                        "data": base64.b64encode(chunk).decode(), "mimeType": "audio/pcm;rate=16000"}}})
                continue
            try:
                data = json.loads(msg.get("text") or "{}")
            except ValueError:
                continue
            kind = data.get("type")
            if kind == "text":
                text = str(data.get("text") or "").strip()[:MAX_TEXT]
                if text:
                    user_activity(text)
                    await to_gemini({"realtimeInput": {"text": text}})
            elif kind == "token":
                # only a fresh token for the SAME person is accepted
                if _user_id_from(data.get("token")) == s.user.user_id:
                    s.set_token(data["token"])
            elif kind == "audio_end":
                await to_gemini({"realtimeInput": {"audioStreamEnd": True}})
            elif kind == "confirm" and s.pending and data.get("id") == s.pending.id:
                # the person pressed Confirm on the card - that is the yes
                result = await s.run_pending()
                await out.json({"type": "pending_clear"})
                if result.get("ok"):
                    await out.json({"type": "action_done", "result": result})
                user_activity()
                await to_gemini({"realtimeInput": {"text":
                    f"[I pressed Confirm on screen. Result: {json.dumps(result, default=str)[:1500]}] "
                    "Tell me in one short sentence what happened."}})
            elif kind == "cancel" and s.pending:
                s.pending = None
                await out.json({"type": "pending_clear"})
                user_activity()
                await to_gemini({"realtimeInput": {"text": "[I pressed Cancel on screen.] Just say okay."}})

    async def gemini_to_browser():
        async for raw in g:
            m = json.loads(raw)
            if "toolCall" in m:
                asyncio.create_task(run_tools(m["toolCall"].get("functionCalls") or []))
                continue
            sc = m.get("serverContent")
            if sc:
                said = (sc.get("inputTranscription") or {}).get("text")
                if said:
                    user_activity(said)
                    await out.json({"type": "user_text", "text": said})
                for p in (sc.get("modelTurn") or {}).get("parts", []):
                    blob = p.get("inlineData")
                    if blob and blob.get("mimeType", "").startswith("audio/"):
                        state["agent_talking"] = True
                        if s.end_requested:
                            state["said_bye"] = True
                        if state["waiting_first_audio"]:
                            state["waiting_first_audio"] = False
                            await out.json({"type": "latency",
                                            "ms": round((time.monotonic() - state["last_user"]) * 1000)})
                        await out.audio(base64.b64decode(blob["data"]))
                spoke = (sc.get("outputTranscription") or {}).get("text")
                if spoke:
                    await out.json({"type": "agent_text", "text": spoke})
                if sc.get("interrupted"):
                    state["agent_talking"] = False
                    s.note_turn_end()
                    await out.json({"type": "interrupted"})
                if sc.get("turnComplete"):
                    state["agent_talking"] = False
                    s.note_turn_end()
                    await out.json({"type": "turn_complete"})
                    if s.end_requested and state.get("said_bye"):
                        # the goodbye has been spoken - the browser hangs up once it finishes playing
                        await out.json({"type": "end"})
                        ended.set()
                        return
            if "goAway" in m:
                await out.json({"type": "notice", "text": "The voice session is about to end; press the mic to continue."})

    async def until_ended():
        await ended.wait()

    tasks = [asyncio.create_task(browser_to_gemini()), asyncio.create_task(gemini_to_browser()),
             asyncio.create_task(until_ended())]
    try:
        await asyncio.wait(tasks, timeout=MAX_SESSION_SEC, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks:
            t.cancel()
        try:
            await out.json({"type": "closed"})
            await ws.close()
        except Exception:
            pass
