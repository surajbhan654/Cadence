import api from '../utils/axios'

export const taxonomyApi = {
  // The whole taxonomy bundle (items, links, applicability, skill rules,
  // task time limits). Read through hooks/useTaxonomy, which caches it.
  get:        () => api.get('/taxonomy').then((r) => r.data),

  createItem: (body) => api.post('/taxonomy/items', body).then((r) => r.data),
  updateItem: (id, body) => api.patch(`/taxonomy/items/${id}`, body).then((r) => r.data),
  // Permanently delete an unused value (409 if any task / user uses it).
  deleteItem: (id) => api.delete(`/taxonomy/items/${id}`),

  // Replace every active child of one parent for one relation.
  // body: { relation, parent_id, children: [{ child_id, meta }] }
  setLinks:   (body) => api.put('/taxonomy/links', body),
  setApplicability: (kind, targetIds) =>
    api.put(`/taxonomy/applicability/${kind}`, { target_ids: targetIds }),
  setSkillRequirements: (body) => api.put('/taxonomy/skill-requirements', body),

  // super_admin only
  setTaskTime: (body) => api.put('/taxonomy/task-time', body).then((r) => r.data),

  // Change history (read-only, taxonomy.manage). params: { action, target_type,
  // changed_by, since, until, skip, limit } -> { items, total }
  history: (params) => api.get('/taxonomy/history', { params }).then((r) => ({
    items: r.data,
    total: Number(r.headers['x-total-count'] ?? r.data.length),
  })),
  historyPeople: () => api.get('/taxonomy/history/people').then((r) => r.data),
}
