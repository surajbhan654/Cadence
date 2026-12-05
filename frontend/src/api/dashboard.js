import api from '../utils/axios'

export const dashboardApi = {
  summary: () => api.get('/dashboard/summary').then((r) => r.data),
  // The signed-in QA reviewer's own queue and review stats.
  qaSummary: () => api.get('/dashboard/qa-summary').then((r) => r.data),
}
