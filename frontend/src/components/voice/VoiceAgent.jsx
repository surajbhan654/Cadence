import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import api, { ACCESS_TOKEN_STORAGE_KEY, AUTH_TOKEN_REFRESHED_EVENT } from '../../utils/axios'
import { APP_ENV } from '../../config/env'
import { useAuth } from '../../hooks/useAuth'
import './voice.css'

/**
 * Cadence voice agent - talk to Cadence in Hindi, Hinglish or English.
 *
 * Mic audio (PCM16 16 kHz) goes up a WebSocket to our backend, which relays
 * it to Gemini Live; the agent's voice (PCM16 24 kHz) comes back down and is
 * played here. The backend decides which actions this person may use (by
 * role / current view) and runs them with this person's own token - nothing
 * here grants anything.
 */

export const VOICE_ACTION_EVENT = 'orbit:voice-action'

const OPEN_KEY = 'orbit.voice.open'
const PUBLIC_PATHS = ['/welcome', '/login', '/403', '/404']
const IDLE_HANG_UP_MS = 3 * 60 * 1000 // nobody spoke for 3 min -> hang up (mic + quota)

const MODE_LABEL = { admin: 'Admin', recorder: 'Recorder', qa: 'QA' }
const TOOL_LABEL = {
  find_tasks: 'Finding tasks', create_tasks: 'Creating tasks with AI', assign_tasks: 'Planning assignment',
  replicate_task: 'Copying task', my_tasks: 'Loading my tasks', start_task: 'Starting task',
  submit_for_review: 'Sending for review', log_completed_task: 'Logging my task',
  review_queue: 'Loading review queue', review_recording: 'Preparing review',
  confirm_action: 'Carrying out', cancel_action: 'Cancelled', undo_last: 'Undoing',
  add_video_link: 'Adding video link', my_summary: 'Counting my tasks', task_stats: 'Counting tasks',
  task_details: 'Reading task', person_tasks: 'Checking workload', delete_tasks: 'Preparing delete',
  qa_summary: 'Counting my reviews', review_history: 'Loading review history',
  create_my_task: 'Creating task',
}
const HINTS = {
  admin: ['"Kitchen ke 5 task bana do, 2 se 15 minute"', '"Saare unassigned task balanced assign karo"', '"TSK-KIT-003 ki 2 copy bana do"'],
  recorder: ['"Mere assigned task dikhao"', '"Kitchen wala task start karo"', '"Ye task review pe bhej do"'],
  qa: ['"Mera review queue dikhao"', '"Is task ko rework pe bhejo, focus clear nahi hai"', '"Approve kar do, sab sahi hai"'],
}

// Mic -> PCM16 at 16 kHz, in 50 ms frames (runs on the audio thread).
const WORKLET = `
class OrbitPcm16 extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.t = 0; this.out = new Int16Array(800); this.n = 0; this.sq = 0 }
  process(inputs) {
    const x = inputs[0] && inputs[0][0]
    if (!x) return true
    while (this.t < x.length) {
      const i = Math.floor(this.t), f = this.t - i
      const a = x[i], b = i + 1 < x.length ? x[i + 1] : a
      let s = a + (b - a) * f
      s = s < -1 ? -1 : s > 1 ? 1 : s
      this.sq += s * s
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff
      if (this.n === this.out.length) {
        this.port.postMessage({ pcm: this.out.buffer, level: Math.sqrt(this.sq / this.n) }, [this.out.buffer])
        this.out = new Int16Array(800); this.n = 0; this.sq = 0
      }
      this.t += this.step
    }
    this.t -= x.length
    return true
  }
}
registerProcessor('orbit-pcm16', OrbitPcm16)`

// Agent voice out: a small jitter buffer on the audio thread. Playback starts
// once ~100 ms is queued (or the reply is shorter than that), so network
// bumps don't turn into gaps; after a stall it fades back in instead of clicking.
const PLAYER = `
class OrbitPlayer extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(24000 * 60); this.r = 0; this.w = 0
    this.started = false; this.idle = true; this.quiet = 0; this.fade = 0
    this.port.onmessage = ({ data }) => {
      if (data === 'clear') { this.r = this.w = 0; this.started = false; this.report(true); return }
      const pcm = new Int16Array(data), n = this.buf.length
      for (let i = 0; i < pcm.length; i++) { this.buf[this.w] = pcm[i] / 32768; this.w = (this.w + 1) % n }
      this.quiet = 0
    }
  }
  report(idle) { if (idle !== this.idle) { this.idle = idle; this.port.postMessage(idle ? 'idle' : 'playing') } }
  process(_, outputs) {
    const out = outputs[0][0], n = this.buf.length
    let have = (this.w - this.r + n) % n
    this.quiet++
    if (!this.started) {
      // ~100 ms queued, or nothing more arriving (a short reply) -> go
      if (have >= 2400 || (have > 0 && this.quiet > 20)) { this.started = true; this.fade = 0; this.report(false) }
      else { out.fill(0); if (!have) this.report(true); return true }
    }
    for (let i = 0; i < out.length; i++) {
      if (have > 0) {
        let v = this.buf[this.r]; this.r = (this.r + 1) % n; have--
        if (this.fade < 96) { v *= this.fade / 96; this.fade++ }      // fade in
        if (have < 96 && this.quiet > 2) v *= have / 96                // fade out at the very end
        out[i] = v
      } else out[i] = 0
    }
    if (!have) { this.started = false; if (this.quiet > 2) this.report(true) }
    return true
  }
}
registerProcessor('orbit-player', OrbitPlayer)`

// Short "tick" cues, made on the fly (no sound files): a rising pair when the
// agent is ready to listen, a softer falling pair when the call ends. One
// small context is kept for them, unlocked by the Start click.
let fxCtx = null
const unlockChime = () => {
  try {
    if (!fxCtx) fxCtx = new (window.AudioContext || window.webkitAudioContext)()
    if (fxCtx.state === 'suspended') fxCtx.resume().catch(() => {})
  } catch { fxCtx = null }
}
// Soft bell chimes: each note is a warm sine plus quiet bell overtones, sent
// through a gentle low-pass and a short airy echo. Start rises (E5 -> B5,
// "listening"), end falls and is quieter (B5 -> E5, "call ended").
const CHIMES = {
  start: { notes: [659.25, 987.77], gap: 0.11, vol: 0.11, ring: 0.55 },
  end: { notes: [987.77, 659.25], gap: 0.13, vol: 0.085, ring: 0.7 },
}
const PARTIALS = [[1, 1], [2.0, 0.18], [3.01, 0.06], [4.2, 0.025]] // [ratio, level]
const chime = (kind) => {
  const ctx = fxCtx
  const c = CHIMES[kind]
  if (!ctx || !c) return
  try {
    const now = ctx.currentTime
    // shared chain: soft low-pass -> out, plus a light feedback echo for air
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'; tone.frequency.value = 4200; tone.Q.value = 0.4
    const master = ctx.createGain(); master.gain.value = 1
    const delay = ctx.createDelay(1); delay.delayTime.value = 0.14
    const fb = ctx.createGain(); fb.gain.value = 0.22
    const wet = ctx.createGain(); wet.gain.value = 0.18
    const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 2600
    tone.connect(master).connect(ctx.destination)
    tone.connect(delay); delay.connect(damp).connect(fb).connect(delay); damp.connect(wet).connect(ctx.destination)

    const t0 = now + 0.03
    let last = t0
    c.notes.forEach((f, i) => {
      const t = t0 + i * c.gap
      PARTIALS.forEach(([ratio, level]) => {
        const osc = ctx.createOscillator()
        const g = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(f * ratio, t)
        const peak = c.vol * level
        const ring = c.ring / Math.sqrt(ratio)      // higher overtones fade sooner, like a bell
        g.gain.setValueAtTime(0.00001, t)
        g.gain.exponentialRampToValueAtTime(peak, t + 0.008)
        g.gain.exponentialRampToValueAtTime(0.00001, t + ring)
        osc.connect(g).connect(tone)
        osc.start(t)
        osc.stop(t + ring + 0.05)
        last = Math.max(last, t + ring)
      })
    })
    // let the echo die out, then free the nodes
    setTimeout(() => { try { tone.disconnect(); delay.disconnect(); fb.disconnect(); damp.disconnect(); wet.disconnect(); master.disconnect() } catch { /* already gone */ } },
      (last - now + 1.2) * 1000)
  } catch { /* sound is a nicety; never break the call over it */ }
}

const wsUrl = () => {
  const base = new URL(APP_ENV.API_URL || '/api', window.location.href)
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${base.toString().replace(/\/$/, '')}/voice/ws`
}

const VoiceAgent = () => {
  const { user, viewAs, isAuthenticated, isChecking } = useAuth()
  const location = useLocation()
  // Remembered for this browser tab, so a reload or session re-check keeps it open.
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem(OPEN_KEY) === '1' } catch { return false } })
  useEffect(() => { try { sessionStorage.setItem(OPEN_KEY, open ? '1' : '0') } catch { /* private mode */ } }, [open])
  const [status, setStatus] = useState('idle') // idle | connecting | live
  const [mode, setMode] = useState(null)
  const [lines, setLines] = useState([])       // {who: 'you'|'agent'|'system', text}
  const [steps, setSteps] = useState([])       // tool timeline
  const [pending, setPending] = useState(null) // {id, summary}
  const [latency, setLatency] = useState(null)
  const [level, setLevel] = useState(0)
  const [speaking, setSpeaking] = useState(false)
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState('')

  const ws = useRef(null)
  const mic = useRef(null)        // { ctx, stream, node }
  const player = useRef(null)     // { ctx, node }
  const endingRef = useRef(false) // the agent said bye: hang up once it finishes speaking
  const mutedRef = useRef(false)
  const readyRef = useRef(false)  // mic audio only flows once the agent is ready
  const liveRef = useRef(false)   // the call really started (for the end tick)
  const lastWho = useRef(null)
  const logRef = useRef(null)
  const lastActivity = useRef(0)  // last time anyone spoke / something happened

  useEffect(() => { mutedRef.current = muted }, [muted])
  useEffect(() => { logRef.current?.scrollTo(0, logRef.current.scrollHeight) }, [lines, steps, pending])

  const say = useCallback((who, chunk) => {
    setLines((prev) => {
      const copy = prev.slice()
      if (lastWho.current === who && copy.length && copy[copy.length - 1].who === who) {
        copy[copy.length - 1] = { who, text: copy[copy.length - 1].text + chunk }
      } else {
        copy.push({ who, text: chunk.trimStart() })
      }
      lastWho.current = who
      return copy.slice(-60)
    })
  }, [])

  /* ---------------- audio out ---------------- */
  const stopPlayback = useCallback(() => {
    player.current?.node.port.postMessage('clear')
    setSpeaking(false)
  }, [])

  const play = useCallback((buf) => {
    const p = player.current
    if (!p || buf.byteLength < 2) return
    const even = buf.byteLength & 1 ? buf.slice(0, buf.byteLength - 1) : buf
    p.node.port.postMessage(even, [even])
  }, [])

  /* ---------------- teardown ---------------- */
  const stop = useCallback(() => {
    const sock = ws.current
    ws.current = null
    readyRef.current = false
    endingRef.current = false
    if (liveRef.current) { liveRef.current = false; chime('end') }
    if (sock && sock.readyState <= 1) sock.close()
    if (mic.current) {
      mic.current.stream.getTracks().forEach((t) => t.stop())
      mic.current.ctx.close().catch(() => {})
      mic.current = null
    }
    stopPlayback()
    if (player.current) { player.current.ctx.close().catch(() => {}); player.current = null }
    setStatus('idle'); setPending(null); setLevel(0); setSpeaking(false)
  }, [stopPlayback])

  // Bye: stop listening now, close the line once the goodbye has played out.
  const hangUp = useCallback(() => {
    if (endingRef.current) return
    endingRef.current = true
    readyRef.current = false
    if (mic.current) {
      mic.current.stream.getTracks().forEach((t) => t.stop())
      mic.current.ctx.close().catch(() => {})
      mic.current = null
    }
    setLevel(0)
    const started = Date.now()
    const wait = setInterval(() => {
      if (!player.current || player.current.idle || Date.now() - started > 15000) {
        clearInterval(wait)
        stop()
        say('system', 'Conversation ended')
      }
    }, 150)
  }, [stop, say])

  useEffect(() => stop, [stop])
  // The view decides which actions the agent has - a new view (or another
  // person, or signing out) needs a new session. A brief session re-check
  // (isChecking) is not a sign-out, so the call carries on through it.
  const who = useRef({ id: user?.user_id, view: viewAs })
  useEffect(() => {
    if (isChecking) return
    const id = isAuthenticated ? user?.user_id : null
    if (id !== who.current.id || viewAs !== who.current.view) stop()
    who.current = { id, view: viewAs }
  }, [isAuthenticated, isChecking, user?.user_id, viewAs, stop])

  // Keeps working in another tab (e.g. copying a video link from Drive); the
  // tab title shows the mic is live, and a silent session hangs itself up.
  useEffect(() => {
    if (status !== 'live') return undefined
    const base = document.title.replace(/^🎙 [^·]+ · /, '')
    const label = speaking ? 'Speaking' : muted ? 'Muted' : 'Listening'
    document.title = `🎙 ${label} · ${base}`
    return () => { document.title = document.title.replace(/^🎙 [^·]+ · /, '') }
  }, [status, speaking, muted])

  useEffect(() => {
    if (status !== 'live') return undefined
    lastActivity.current = Date.now()
    const t = setInterval(() => {
      if (Date.now() - lastActivity.current > IDLE_HANG_UP_MS && !endingRef.current) {
        stop()
        say('system', 'Ended after 3 minutes of silence')
      }
    }, 10000)
    return () => clearInterval(t)
  }, [status, stop, say])

  // A silently refreshed token is passed on, so actions keep working past 15 min.
  useEffect(() => {
    const onRefresh = () => {
      const token = sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
      if (token && ws.current?.readyState === 1) ws.current.send(JSON.stringify({ type: 'token', token }))
    }
    window.addEventListener(AUTH_TOKEN_REFRESHED_EVENT, onRefresh)
    return () => window.removeEventListener(AUTH_TOKEN_REFRESHED_EVENT, onRefresh)
  }, [])

  /* ---------------- messages from the server ---------------- */
  const onMessage = useCallback(async (ev) => {
    if (typeof ev.data !== 'string') { play(ev.data); return }
    let m
    try { m = JSON.parse(ev.data) } catch { return }
    if (['user_text', 'agent_text', 'tool', 'pending', 'ready'].includes(m.type)) lastActivity.current = Date.now()
    switch (m.type) {
      case 'ready':
        readyRef.current = true
        if (!liveRef.current) { liveRef.current = true; chime('start') }
        setMode(m.mode); setStatus('live')
        say('system', `${MODE_LABEL[m.mode]} mode · ${m.model}`)
        break
      case 'user_text': say('you', m.text); break
      case 'agent_text': say('agent', m.text); break
      case 'interrupted': stopPlayback(); break
      case 'turn_complete': lastWho.current = null; break
      case 'latency': setLatency(m.ms); break
      case 'tool':
        setSteps((prev) => {
          const copy = prev.filter((s) => !(s.name === m.name && s.state === 'running'))
          return [...copy, { name: m.name, state: m.state, ms: m.ms, error: m.error, at: Date.now() }].slice(-8)
        })
        break
      case 'pending': setPending({ id: m.id, summary: m.summary }); break
      case 'pending_clear': setPending(null); break
      case 'action_done':
        window.dispatchEvent(new CustomEvent(VOICE_ACTION_EVENT, { detail: m.result }))
        break
      case 'need_token':
        try { await api.get('/users/me') } catch { /* the refresh handler deals with it */ }
        {
          const token = sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
          if (token) ws.current?.send(JSON.stringify({ type: 'token', token }))
        }
        break
      case 'notice': say('system', m.text); break
      case 'error': setError(m.message); break
      case 'end': hangUp(); break
      case 'closed': if (!endingRef.current) stop(); break
      default: break
    }
  }, [play, say, stop, stopPlayback, hangUp])

  /* ---------------- start ---------------- */
  const start = useCallback(async () => {
    setError(''); setStatus('connecting'); setSteps([]); setPending(null); setLatency(null)
    const token = sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
    if (!token) { setError('Please sign in again.'); setStatus('idle'); return }
    unlockChime() // inside the click, so the browser lets the ticks play
    try {
      // Both audio contexts are made inside the click, so the browser allows sound.
      const pctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 })
      const purl = URL.createObjectURL(new Blob([PLAYER], { type: 'application/javascript' }))
      await pctx.audioWorklet.addModule(purl)
      URL.revokeObjectURL(purl)
      const pnode = new AudioWorkletNode(pctx, 'orbit-player', { outputChannelCount: [1] })
      pnode.connect(pctx.destination)
      const p = { ctx: pctx, node: pnode, idle: true }
      pnode.port.onmessage = ({ data }) => { p.idle = data === 'idle'; setSpeaking(data === 'playing') }
      player.current = p

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
      await ctx.audioWorklet.addModule(url)
      URL.revokeObjectURL(url)
      const node = new AudioWorkletNode(ctx, 'orbit-pcm16')
      ctx.createMediaStreamSource(stream).connect(node)
      mic.current = { ctx, stream, node }

      const sock = new WebSocket(wsUrl())
      sock.binaryType = 'arraybuffer'
      ws.current = sock
      sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', token, view: viewAs || null }))
      sock.onmessage = onMessage
      sock.onclose = () => { if (ws.current === sock && !endingRef.current) stop() }
      sock.onerror = () => setError('Could not reach the voice service.')

      node.port.onmessage = ({ data }) => {
        setLevel(data.level)
        if (readyRef.current && !mutedRef.current && sock.readyState === 1) sock.send(data.pcm)
      }
    } catch (e) {
      setError(e?.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow it in the browser and try again.'
        : 'Could not start the microphone.')
      stop()
    }
  }, [onMessage, stop, viewAs])

  const sendText = (e) => {
    e.preventDefault()
    const t = text.trim()
    if (!t || ws.current?.readyState !== 1) return
    ws.current.send(JSON.stringify({ type: 'text', text: t }))
    say('you', t); lastWho.current = null
    lastActivity.current = Date.now()
    setText('')
  }

  const decide = (type) => {
    if (!pending || ws.current?.readyState !== 1) return
    ws.current.send(JSON.stringify({ type, id: pending.id }))
    setPending(null)
  }

  if (!user || !isAuthenticated || PUBLIC_PATHS.includes(location.pathname)) return null
  const live = status === 'live'
  const firstName = (user.name || '').split(' ')[0]
  const hints = HINTS[mode || viewAs || (['admin', 'super_admin'].includes(user.role) ? 'admin' : user.role)] || HINTS.recorder
  const state = status === 'connecting' ? 'Connecting'
    : !live ? 'Offline'
      : speaking ? 'Speaking'
        : muted ? 'Muted'
          : 'Listening'
  // the orb breathes with whoever is talking
  const orbScale = 1 + (speaking ? 0.08 : live && !muted ? Math.min(level * 4, 0.18) : 0)

  const pickHint = (h) => {
    const t = h.replace(/^"|"$/g, '')
    if (live && ws.current?.readyState === 1) {
      ws.current.send(JSON.stringify({ type: 'text', text: t }))
      say('you', t); lastWho.current = null
    } else {
      setText(t)
    }
  }

  return (
    <>
      <button type="button" className={`va-fab${live ? ' is-live' : ''}${speaking ? ' is-speaking' : ''}${open ? ' is-open' : ''}`}
        onClick={() => setOpen((o) => !o)} aria-expanded={open}
        aria-label={open ? 'Close voice assistant' : 'Open voice assistant'} title="Cadence voice assistant">
        <span className="va-fab-ring" />
        {open ? <CloseIcon /> : <MicIcon />}
      </button>

      {open && (
        <section className="va-panel" aria-label="Cadence voice assistant">
          <header className="va-head">
            <span className={`va-orb is-${state.toLowerCase()}`} style={{ transform: `scale(${orbScale})` }} aria-hidden="true" />
            <div className="va-head-text">
              <strong>Cadence Voice</strong>
              <span className="va-status">
                <i className={`va-dot is-${state.toLowerCase()}`} />
                {state}{mode && <> · {MODE_LABEL[mode]}</>}
              </span>
            </div>
            {latency != null && (
              <span className="va-latency" title="From the end of what you said to the first word back">
                <BoltIcon /> {latency < 1000 ? `${latency} ms` : `${(latency / 1000).toFixed(1)} s`}
              </span>
            )}
            <button type="button" className="va-icon-btn va-x" onClick={() => setOpen(false)} aria-label="Close"><CloseIcon /></button>
          </header>

          <div className="va-log" ref={logRef}>
            {!lines.length && (
              <div className="va-empty">
                <span className="va-orb is-hero" aria-hidden="true" />
                <h3>Hi {firstName}, what should I do?</h3>
                <p>Talk in Hindi, Hinglish or English. I read every change back before doing it.</p>
                <div className="va-chips">
                  {hints.map((h) => (
                    <button type="button" key={h} className="va-chip" onClick={() => pickHint(h)}>{h.replace(/"/g, '')}</button>
                  ))}
                </div>
              </div>
            )}

            {lines.map((l, i) => (
              l.who === 'system'
                ? <div key={i} className="va-system">{l.text}</div>
                : <div key={i} className={`va-line va-${l.who}`}>{l.text}</div>
            ))}

            {!!steps.length && (
              <ol className="va-steps" aria-label="What the assistant did">
                {steps.map((st, i) => (
                  <li key={i} className={`va-step is-${st.state}`}>
                    <span className="va-step-icon">{st.state === 'done' ? <CheckIcon /> : st.state === 'error' ? '!' : ''}</span>
                    <span className="va-step-name">
                      {TOOL_LABEL[st.name] || st.name}
                      {st.state === 'pending' && <span className="va-step-tag">needs your OK</span>}
                    </span>
                    {st.ms != null && <em>{st.ms} ms</em>}
                    {st.error && <span className="va-step-err">{st.error}</span>}
                  </li>
                ))}
              </ol>
            )}

          </div>

          {/* pinned above the input (not inside the scrolling chat), so it is always fully visible */}
          {pending && (
            <div className="va-confirm" role="alertdialog" aria-label="Confirm action">
              <div className="va-confirm-title"><ShieldIcon /> Confirm this action</div>
              <p>{pending.summary}</p>
              <div className="va-confirm-btns">
                <button type="button" className="va-btn va-btn-primary" onClick={() => decide('confirm')}>
                  <CheckIcon /> Confirm
                </button>
                <button type="button" className="va-btn va-btn-ghost" onClick={() => decide('cancel')}>Cancel</button>
              </div>
              <small>…or just say “haan” / “yes” or “cancel”.</small>
            </div>
          )}

          {error && <div className="va-error" role="alert">{error}</div>}

          <footer className="va-foot">
            <form className="va-text" onSubmit={sendText}>
              <input value={text} onChange={(e) => setText(e.target.value)} disabled={!live}
                placeholder={live ? 'Type, or paste a video link…' : 'Start talking to type here'} maxLength={2000} />
              <button type="submit" className="va-send" disabled={!live || !text.trim()} aria-label="Send"><SendIcon /></button>
            </form>
            {status === 'idle' ? (
              <button type="button" className="va-start" onClick={start}><MicIcon /> Start talking</button>
            ) : (
              <div className="va-live">
                <div className={`va-wave${speaking ? ' is-agent' : ''}`} aria-hidden="true">
                  {[0.55, 0.85, 1, 0.75, 0.5, 0.9, 0.65].map((f, i) => (
                    <span key={i} style={{ height: `${Math.round(4 + Math.min((speaking ? 0.12 + (i % 3) * 0.05 : muted ? 0 : level) * 90 * f, 22))}px` }} />
                  ))}
                </div>
                <span className="va-live-label">{status === 'connecting' ? 'Connecting…' : speaking ? 'Cadence is speaking' : muted ? 'Mic muted' : 'Listening…'}</span>
                <button type="button" className={`va-icon-btn va-mute${muted ? ' is-muted' : ''}`} onClick={() => setMuted((m) => !m)}
                  disabled={status === 'connecting'} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'}>
                  {muted ? <MicOffIcon /> : <MicIcon />}
                </button>
                <button type="button" className="va-icon-btn va-end" onClick={stop} aria-label="End" title="End conversation"><PhoneDownIcon /></button>
              </div>
            )}
          </footer>
        </section>
      )}
    </>
  )
}

const Svg = ({ children, size = 18, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>{children}</svg>
)
const MicIcon = () => <Svg><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" /></Svg>
const MicOffIcon = () => <Svg><path d="M2 2l20 20M9 9v1a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.7-1.3M19 10a7 7 0 0 1-1.1 3.8M5 10a7 7 0 0 0 10.6 6M12 17v5M8 22h8" /></Svg>
const CloseIcon = () => <Svg><path d="M18 6L6 18M6 6l12 12" /></Svg>
const SendIcon = () => <Svg size={16}><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" /></Svg>
const BoltIcon = () => <Svg size={12} strokeWidth="2.4"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" /></Svg>
const CheckIcon = () => <Svg size={11} strokeWidth="3"><path d="M5 12l5 5 9-10" /></Svg>
const ShieldIcon = () => <Svg size={14}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></Svg>
// the phone shape spans y 12-18 of the 24 box, so it is moved up 3 to sit in the true centre
const PhoneDownIcon = () => <Svg><path transform="translate(0 -3)" d="M3 15.5c5-4.7 13-4.7 18 0l-2.3 2.4a1 1 0 0 1-1.3.1l-2.3-1.6a1 1 0 0 1-.4-.9l.2-1.9a11 11 0 0 0-5.8 0l.2 1.9a1 1 0 0 1-.4.9L6.6 18a1 1 0 0 1-1.3-.1z" /></Svg>

export default VoiceAgent
