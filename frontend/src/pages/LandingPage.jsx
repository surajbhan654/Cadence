import React from 'react'
import { Link } from 'react-router-dom'
import { OrbitMark } from '../components/common/Icons'
import AgentIcon from '../components/tasks/spec/AgentIcon'
import { useAuth } from '../hooks/useAuth'
import { useTheme } from '../hooks/useTheme'
import '../styles/landing.css'

/**
 * Public landing page (/welcome): a dark aurora hero with a live-looking
 * voice-agent preview, then what each role can say, how a request flows,
 * the platform features, the safety rules and one call to action.
 * A signed-in visitor gets "Open Cadence" instead of "Log in".
 */

const Icon = ({ children, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

const MicIcon = (p) => <Icon {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></Icon>
const ArrowIcon = () => <Icon size={16}><path d="M5 12h14M13 6l6 6-6 6" /></Icon>

const STATS = [
  { value: '~0.5 s', label: 'to the first spoken reply' },
  { value: '3', label: 'languages: English, Hinglish, Hindi' },
  { value: '3 roles', label: 'each with only its own voice actions' },
  { value: '100%', label: 'of changes confirmed before they run' },
]

const ROLES = [
  {
    key: 'admin', name: 'Admin', tone: 'indigo',
    says: ['Kitchen ke 5 task bana do, 2 se 15 minute', 'How many residential tasks do we have?', 'Assign the new tasks to Rahul and Priya'],
    does: 'Creates tasks with AI, assigns them fairly, finds, copies or deletes tasks and answers dashboard questions.',
  },
  {
    key: 'recorder', name: 'Recorder', tone: 'emerald',
    says: ['Kitchen wala task start kar do', 'Review pe bhej do, video 6 minute ka hai', 'What is on my list today?'],
    does: 'Starts tasks, logs finished recordings and sends videos to QA without leaving the camera.',
  },
  {
    key: 'qa', name: 'QA', tone: 'amber',
    says: ['Mera review queue dikhao', 'Approve this one, framing is great', 'Rework pe bhejo, focus clear nahi hai'],
    does: 'Goes through the review queue, approves, rejects or sends work back with a spoken reason.',
  },
]

const STEPS = [
  { title: 'Speak', text: 'Press the mic and talk naturally in English, Hinglish or Hindi. Interrupt any time.' },
  { title: 'Understand', text: 'Gemini Live picks the right Cadence action and fills in the details from what you said.' },
  { title: 'Confirm', text: 'Cadence reads the change back. Nothing happens until you say "haan" or click Confirm.' },
  { title: 'Done', text: 'The action runs with your own login and permissions, and the page refreshes. Undo is one sentence away.' },
]

const FEATURES = [
  {
    title: 'One source of truth',
    text: 'A single taxonomy of agents, places and conditions, so every task is valid by design.',
    icon: <Icon><path d="M4 6h16M4 12h10M4 18h6" /><circle cx="18" cy="16" r="3" /></Icon>,
  },
  {
    title: 'AI that you review',
    text: 'Draft a batch with Gemini, catch repeats automatically, and edit everything before it is saved.',
    icon: <Icon><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z" /></Icon>,
  },
  {
    title: 'Blind QA review',
    text: 'Recordings are judged on their own merit, with every rework attempt kept on the task.',
    icon: <Icon><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></Icon>,
  },
  {
    title: 'Balanced assignment',
    text: 'Spread work across recorders by shift and load, then follow each task from start to approval.',
    icon: <Icon><circle cx="8" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path d="M3 20c0-3 2.2-5 5-5s5 2 5 5M14 19.5c.3-2.4 1.6-4 3.5-4 2 0 3.5 1.6 3.5 4" /></Icon>,
  },
  {
    title: 'Live dashboards',
    text: 'Counts by domain, agent and status, recorder workload and QA results, always up to date.',
    icon: <Icon><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></Icon>,
  },
  {
    title: 'Voice, everywhere',
    text: 'A Gemini Live assistant on every page that understands your role and only offers what you may do.',
    icon: <MicIcon />,
  },
]

const SAFETY = [
  ['Role-locked tools', 'QA and recorders never get admin actions, whatever they say.'],
  ['Same rules as the app', 'Every voice action goes through Cadence\'s own API with your login.'],
  ['Read back, then run', 'Changes need a clear "haan" or a click after the read-back.'],
  ['Undo', 'Created tasks, copies and assignments can be undone by voice.'],
  ['Cadence only', 'Off-topic questions get one polite line, never an answer.'],
  ['Key stays on the server', 'The Gemini key never reaches the browser.'],
]

const AGENTS = [
  { code: 'human', name: 'Human Operator' },
  { code: 'robo_dog', name: 'Robo Dog' },
  { code: 'drone', name: 'Drone / UAV' },
  { code: 'industrial_arm', name: 'Industrial Arm' },
]

const Brand = () => (
  <Link to="/welcome" className="lp-brand" aria-label="Cadence home">
    <span className="lp-logo"><OrbitMark width={18} height={18} /></span>
    Cadence
  </Link>
)

const ThemeButton = () => {
  const { theme, toggle } = useTheme()
  const dark = theme === 'dark'
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button type="button" className="lp-theme" onClick={toggle} aria-label={label} title={label}>
      {dark ? (
        <Icon size={17}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></Icon>
      ) : (
        <Icon size={17}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></Icon>
      )}
    </button>
  )
}

const Wave = ({ bars = 22 }) => (
  <span className="lp-wave" aria-hidden="true">
    {Array.from({ length: bars }, (_, i) => <i key={i} style={{ animationDelay: `${(i % 7) * -0.13}s` }} />)}
  </span>
)

/** A still of the real voice panel, built in CSS (nothing to download). */
const VoicePreview = () => (
  <div className="lp-stage" aria-hidden="true">
    <div className="lp-orbit lp-orbit-1"><span /></div>
    <div className="lp-orbit lp-orbit-2"><span /></div>

    <div className="lp-vp">
      <div className="lp-vp-head">
        <span className="lp-vp-orb"><MicIcon size={16} /></span>
        <div>
          <b>Cadence Voice</b>
          <small><span className="lp-live" /> Listening · Admin</small>
        </div>
        <span className="lp-vp-lat">⚡ 0.6 s</span>
      </div>

      <div className="lp-vp-body">
        <div className="lp-msg lp-msg-user">Kitchen ke 5 task bana do, 2 se 15 minute</div>
        <div className="lp-step-row"><span className="lp-tick">✓</span> Drafting tasks with Gemini <em>1.2 s</em></div>
        <div className="lp-msg lp-msg-bot">5 kitchen tasks ready, 2 to 15 minutes each. Confirm karein?</div>
        <div className="lp-confirm">
          <span className="lp-confirm-k">Confirm this action</span>
          <p>Create 5 tasks in Residential › Kitchen</p>
          <div className="lp-confirm-btns"><span className="lp-c-yes">Confirm</span><span className="lp-c-no">Cancel</span></div>
        </div>
      </div>

      <div className="lp-vp-foot">
        <Wave />
        <span className="lp-vp-hint">Say “haan” to confirm</span>
      </div>
    </div>

    <div className="lp-chip lp-chip-a"><span className="lp-chip-ic ok">✓</span> 5 tasks created</div>
    <div className="lp-chip lp-chip-b"><span className="lp-chip-ic">G</span> Gemini Live</div>
  </div>
)

const LandingPage = () => {
  const { isAuthenticated } = useAuth()
  const to = isAuthenticated ? '/' : '/login'
  const label = isAuthenticated ? 'Open Cadence' : 'Log in'

  return (
    <div className="lp">
      <div className="lp-top">
        <div className="lp-aurora" aria-hidden="true"><i /><i /><i /></div>
        <div className="lp-grid-bg" aria-hidden="true" />

        <header className="lp-nav">
          <div className="lp-wrap lp-nav-inner">
            <Brand />
            <nav className="lp-links" aria-label="Sections">
              <a href="#voice">Voice agent</a>
              <a href="#how">How it works</a>
              <a href="#platform">Platform</a>
              <a href="#safety">Safety</a>
            </nav>
            <div className="lp-nav-right">
              <ThemeButton />
              <Link to={to} className="lp-btn lp-btn-glass">{label}</Link>
            </div>
          </div>
        </header>

        <section className="lp-hero">
          <div className="lp-wrap lp-hero-inner">
            <div className="lp-hero-copy">
              <span className="lp-eyebrow">
                <span className="lp-eyebrow-new">New</span> Voice agent powered by Gemini Live
              </span>
              <h1>
                Run robot-data operations
                <span className="lp-grad"> just by talking.</span>
              </h1>
              <p className="lp-lead">
                Cadence plans, captures and reviews every recording task for people, robots and drones.
                Now admins, recorders and QA simply say what they need, and Cadence does it, safely.
              </p>
              <div className="lp-hero-ctas">
                <Link to={to} className="lp-btn lp-btn-primary lp-btn-lg">
                  {isAuthenticated ? 'Open Cadence' : 'Log in to Cadence'} <ArrowIcon />
                </Link>
                <a href="#how" className="lp-btn lp-btn-glass lp-btn-lg"><MicIcon size={16} /> See how it works</a>
              </div>
              <ul className="lp-hero-points">
                <li>English · Hinglish · Hindi</li>
                <li>Confirms before every change</li>
                <li>Role-safe by design</li>
              </ul>
            </div>
            <VoicePreview />
          </div>
        </section>

        <section className="lp-stats" aria-label="Highlights">
          <div className="lp-wrap"><div className="lp-stats-inner">
            {STATS.map((s) => (
              <div key={s.label} className="lp-stat">
                <b>{s.value}</b>
                <span>{s.label}</span>
              </div>
            ))}
          </div></div>
        </section>
      </div>

      <main>
        <section className="lp-agents" aria-label="Supported agents">
          <div className="lp-wrap lp-agents-inner">
            <span className="lp-agents-label">Built for every capture setup</span>
            <div className="lp-agent-list">
              {AGENTS.map((a) => (
                <span key={a.code} className="lp-agent"><AgentIcon code={a.code} width={20} height={20} />{a.name}</span>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-section" id="voice">
          <div className="lp-wrap">
            <div className="lp-head">
              <span className="lp-kicker">Voice agent</span>
              <h2>Say it. Cadence does it.</h2>
              <p>Each role gets its own assistant that knows its job, and nothing more.</p>
            </div>
            <div className="lp-roles3">
              {ROLES.map((r) => (
                <article key={r.key} className={`lp-rolecard tone-${r.tone}`}>
                  <div className="lp-rolecard-head">
                    <span className="lp-rolecard-ic"><MicIcon size={18} /></span>
                    <h3>{r.name}</h3>
                  </div>
                  <ul className="lp-quotes">
                    {r.says.map((q) => <li key={q}>“{q}”</li>)}
                  </ul>
                  <p>{r.does}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-section lp-section-tint" id="how">
          <div className="lp-wrap">
            <div className="lp-head">
              <span className="lp-kicker">How it works</span>
              <h2>From a sentence to a finished action</h2>
              <p>Gemini chooses the action. Cadence runs it with your own permissions. No text-to-SQL, no shortcuts.</p>
            </div>
            <ol className="lp-steps">
              {STEPS.map((s, i) => (
                <li key={s.title} className="lp-step">
                  <span className="lp-step-n">{String(i + 1).padStart(2, '0')}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="lp-section" id="platform">
          <div className="lp-wrap">
            <div className="lp-head">
              <span className="lp-kicker">Platform</span>
              <h2>Less coordination. Better data.</h2>
              <p>Everything a capture team needs, from the first task to the approved recording.</p>
            </div>
            <div className="lp-features">
              {FEATURES.map((f) => (
                <article key={f.title} className="lp-feature">
                  <span className="lp-feature-icon">{f.icon}</span>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-section lp-section-dark" id="safety">
          <div className="lp-wrap lp-security">
            <div className="lp-head lp-head-left">
              <span className="lp-kicker">Safety</span>
              <h2>Powerful by voice. Safe by design.</h2>
              <p>The assistant can only do what your role can already do in Cadence, and it always asks first.</p>
            </div>
            <ul className="lp-checks">
              {SAFETY.map(([t, d]) => <li key={t}><b>{t}</b>{d}</li>)}
            </ul>
          </div>
        </section>

        <section className="lp-cta">
          <div className="lp-wrap"><div className="lp-cta-inner">
            <div className="lp-cta-orbit" aria-hidden="true"><span /><span /></div>
            <div>
              <h2>Ready when you are.</h2>
              <p>Sign in, press the mic, and say what you need.</p>
            </div>
            <Link to={to} className="lp-btn lp-btn-light lp-btn-lg">{label} <ArrowIcon /></Link>
          </div></div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-inner">
          <Brand />
          <span className="lp-built">Built with Google Gemini</span>
          <span>© {new Date().getFullYear()} Cadence</span>
        </div>
      </footer>
    </div>
  )
}

export default LandingPage
