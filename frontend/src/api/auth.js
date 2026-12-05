import api from '../utils/axios'

/**
 * Auth endpoints. The refresh_token lives in an httpOnly cookie set by the
 * backend; the frontend never reads it directly.
 *
 * Returned shapes (see backend/app/schemas/auth.py):
 *   passwordLogin  -> { access_token, token_type, expires_in }
 *   refreshToken   -> { access_token, expires_in }
 *   getSession     -> { access_token, expires_in, user: UserSessionInfo }
 *   changePassword -> { message: string }
 *   logout         -> { message: string }
 */
export const authApi = {
  passwordLogin: async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password })
    return data
  },
  changePassword: async (currentPassword, newPassword) => {
    const { data } = await api.post('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    })
    return data
  },
  refreshToken: async () => {
    const { data } = await api.post('/auth/refresh')
    return data
  },
  getSession: async () => {
    const { data } = await api.get('/auth/session')
    return data
  },
  logout: async () => {
    await api.post('/auth/logout')
  },
}
