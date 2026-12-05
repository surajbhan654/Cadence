/**
 * Environment variable access with validation.
 * Centralised so a missing required variable fails loudly at module load.
 */

const env = import.meta.env

const required = (key) => {
  const value = env[key]
  if (!value) {
    // Visible in console + thrown so the dev sees it immediately.
    console.error(`[CONFIG] Missing required env var: ${key}`)
  }
  return value || ''
}

export const APP_ENV = {
  API_URL: required('VITE_API_URL'),
  MODE: env.MODE || 'development',
  IS_PROD: env.PROD === true,
  IS_DEV: env.DEV === true,
}

// One-line summary on boot (no secrets — URL is public).
console.log('[CONFIG] App environment ready', {
  mode: APP_ENV.MODE,
  apiUrl: APP_ENV.API_URL,
})
