/**
 * Structured console logger.
 *
 * Usage:
 *   log.auth('Login started', { email })
 *   log.api('Request', config)
 *   log.error('Something blew up', err)
 *
 * Every message is prefixed with a stable tag so devs can filter the console.
 */

import { APP_ENV } from '../config/env'
import { ENV_OPTIONS, PRIORITY_OPTIONS, TYPE_OPTIONS, CSV_COLUMNS, validateImportRow } from '../utils/taskFormOptions'

const TAGS = {
  AUTH: '[AUTH]',
  API: '[API]',
  ROUTE: '[ROUTE]',
  FORM: '[FORM]',
  STATE: '[STATE]',
  UI: '[UI]',
  PERM: '[PERMISSION]',
  ERROR: '[ERROR]',
  CONFIG: '[CONFIG]',
}

const isDev = APP_ENV.IS_DEV || APP_ENV.MODE !== 'production'

const fmt = (tag, args) => [tag, ...args]

const baseLog = (level, tag) => (...args) => {
  // Errors and warnings always pass through; debug logs only in dev.
  if (level === 'log' && !isDev) return
  // eslint-disable-next-line no-console
  console[level](...fmt(tag, args))
}

export const log = {
  auth:  baseLog('log',   TAGS.AUTH),
  api:   baseLog('log',   TAGS.API),
  route: baseLog('log',   TAGS.ROUTE),
  form:  baseLog('log',   TAGS.FORM),
  state: baseLog('log',   TAGS.STATE),
  ui:    baseLog('log',   TAGS.UI),
  perm:  baseLog('log',   TAGS.PERM),
  warn:  baseLog('warn',  TAGS.ERROR),
  error: baseLog('error', TAGS.ERROR),
  info:  baseLog('info',  TAGS.CONFIG),
}

export default log
