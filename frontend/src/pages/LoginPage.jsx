import React, { useEffect, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import Spinner from '../components/common/Spinner'
import Input from '../components/common/Input'
import PasswordInput from '../components/common/PasswordInput'
import Button from '../components/common/Button'
import Modal from '../components/common/Modal'
import { OrbitMark } from '../components/common/Icons'
import { useAuth } from '../hooks/useAuth'
import { useToast } from '../hooks/useToast'
import { parseApiError } from '../utils/errorMessages'
import log from '../utils/logger'

const EMAIL_DOMAIN = 'gmail.com'
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// How many single-letter edits turn a into b (small strings only).
const editDistance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return d[a.length][b.length]
}

/** Short, plain messages shown right under the box they're about. */
const checkEmail = (value) => {
  const v = value.trim().toLowerCase()
  if (!v) return 'Enter your email.'
  if (!v.includes('@')) return `Incorrect email, e.g. name@${EMAIL_DOMAIN}`
  const [name, domain] = [v.slice(0, v.lastIndexOf('@')), v.slice(v.lastIndexOf('@') + 1)]
  // a typo in the domain (gmail.con, gmial.com, ...)
  if (name && domain !== EMAIL_DOMAIN && editDistance(domain, EMAIL_DOMAIN) <= 2) {
    return `Incorrect email. Did you mean @${EMAIL_DOMAIN}?`
  }
  if (!EMAIL_SHAPE.test(v)) return `Incorrect email, e.g. name@${EMAIL_DOMAIN}`
  if (domain !== EMAIL_DOMAIN) return `Use your @${EMAIL_DOMAIN} email.`
  return null
}

// Server answers that are about one box go under that box, not in a banner.
const FIELD_ERRORS = {
  invalid_email_domain: ['email', `Use your @${EMAIL_DOMAIN} email.`],
  email_domain_not_allowed: ['email', `Use your @${EMAIL_DOMAIN} email.`],
  user_not_registered: ['email', 'No account found for this email.'],
  invalid_credentials: ['password', 'Incorrect password.'],
}

const returnPath = (from) => {
  if (!from) return '/'
  return `${from.pathname || '/'}${from.search || ''}${from.hash || ''}`
}

const LoginPage = () => {
  const { isAuthenticated, isChecking, error, clearError, loginWithPassword } = useAuth()
  const toast = useToast()
  const location = useLocation()
  const from = returnPath(location.state?.from)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldError, setFieldError] = useState({})
  const [busy, setBusy] = useState(false)
  const [forgotOpen, setForgotOpen] = useState(false)

  useEffect(() => {
    log.route('LoginPage mounted', { from })
  }, [from])

  // Network-level failures (no response from the server at all) aren't
  // really about the credentials just submitted - they don't belong stuck
  // in the form as a banner, so surface those as a toast instead and never
  // render the inline alert for them. Real auth errors from the backend
  // (wrong password, unregistered email, wrong domain, etc.) still show
  // inline below since they're directly about this login attempt.
  useEffect(() => {
    if (error && (error.code === 'network_error' || error.code === 'timeout')) {
      toast.error(error.message, 'Connection problem')
      clearError()
    }
  }, [error, clearError, toast])

  if (isChecking) {
    return (
      <div className="app-loading">
        <div className="col" style={{ alignItems: 'center' }}>
          <Spinner size="lg" />
          <span className="muted text-sm">Checking your session…</span>
        </div>
      </div>
    )
  }

  if (isAuthenticated) {
    log.route('Already authenticated — redirecting', { to: from })
    return <Navigate to={from} replace />
  }

  const submit = async (e) => {
    e.preventDefault()
    log.form('Password login submit')
    clearError()
    const errs = { email: checkEmail(email), password: password ? null : 'Enter your password.' }
    setFieldError(errs)
    if (errs.email || errs.password) return
    setBusy(true)
    try {
      const user = await loginWithPassword(email.trim(), password)
      toast.success(`Welcome back, ${user?.name || 'there'}!`, 'Logged in')
    } catch (err) {
      const parsed = parseApiError(err)
      const [field, message] = FIELD_ERRORS[parsed.code] || (parsed.field ? [parsed.field, parsed.message] : [])
      if (field) {
        // About one box: show it under that box instead of the banner.
        setFieldError({ [field]: message })
        clearError()
      }
      // Anything else (e.g. an inactive account) stays in the banner below.
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-popup-shell">
      {/* brand top-left: back to the home (landing) page */}
      <Link to="/welcome" className="login-corner-brand" aria-label="Cadence home">
        <span className="logo-mark"><OrbitMark width={15} height={15} /></span>
        <span>Cadence</span>
      </Link>
      <div className="login-popup-card">
        <h1>Sign in</h1>

        {error && (
          <div className="alert danger" role="alert" style={{ marginBottom: 16 }}>
            <div className="grow">{error.message}</div>
            <button
              className="btn btn-ghost btn-sm"
              onClick={clearError}
              aria-label="Dismiss error"
              style={{ color: 'inherit' }}
            >×</button>
          </div>
        )}

        <form onSubmit={submit} className="col login-form" noValidate>
          <Input
            label="Email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => { setEmail(e.target.value); if (fieldError.email) setFieldError((f) => ({ ...f, email: null })) }}
            error={fieldError.email}
            placeholder={`name@${EMAIL_DOMAIN}`}
            autoFocus
          />
          <div className="login-pw">
            <PasswordInput
              label="Password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); if (fieldError.password) setFieldError((f) => ({ ...f, password: null })) }}
              error={fieldError.password}
              placeholder="••••••••"
            />
            {/* just under the Password box, on the right */}
            <button type="button" className="link-btn login-forgot" onClick={() => setForgotOpen(true)}>
              Forgot password?
            </button>
          </div>
          <Button type="submit" loading={busy} block style={{ marginTop: 6 }}>
            Sign in
          </Button>
        </form>
        <Link to="/welcome" className="login-home">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6" /></svg>
          Back to home
        </Link>
      </div>

      {forgotOpen && (
        <Modal open onClose={() => setForgotOpen(false)} title="Forgot your password?" size="sm"
          footer={<Button onClick={() => setForgotOpen(false)}>Got it</Button>}>
          <div className="login-forgot-body">
            <p>
              Passwords are reset by your <strong>Cadence admin</strong>. Reach out to them and ask for a password reset.
            </p>
            <ul>
              <li>They'll give you a temporary password.</li>
              <li>Sign in with it - you'll be asked to set your own straight away.</li>
            </ul>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default LoginPage
