export const ENV_OPTIONS = [
  { value: 'office', label: 'Office' },
  { value: 'outdoor', label: 'Outdoor' },
  { value: 'office/outdoor', label: 'Office / Outdoor' },
]

export const PRIORITY_OPTIONS = ['P0', 'P1', 'P2', 'P3'].map((p) => ({ value: p, label: p }))

export const TYPE_OPTIONS = [
  { value: 'general', label: 'General' },
  { value: 'niche', label: 'Niche' },
]

export const CSV_COLUMNS = [
  'category', 'environment', 'priority', 'task_type', 'title', 'description', 'estimated_time_minutes',
]

export const MIN_TASK_MINUTES = 2
export const MAX_TASK_MINUTES = 15

export const validateImportRow = (row, categories) => {
  const errs = {}
  const cat = categories.find(
    (c) => c.name.toLowerCase() === (row.category || '').trim().toLowerCase(),
  )
  if (!cat) errs.category = 'Unknown category — must match an existing category name exactly.'
  if (!ENV_OPTIONS.some((o) => o.value === row.environment)) {
    errs.environment = 'Must be office, outdoor, or office/outdoor.'
  }
  if (!['P0', 'P1', 'P2', 'P3'].includes(row.priority)) errs.priority = 'Must be P0–P3.'
  if (!row.title || !row.title.trim()) errs.title = 'Title is required.'
  if (!row.description || !row.description.trim()) errs.description = 'Description is required.'
  const mins = Number(row.estimated_time_minutes)
  if (!(mins >= MIN_TASK_MINUTES && mins <= MAX_TASK_MINUTES)) {
    errs.estimated_time_minutes = `Must be ${MIN_TASK_MINUTES}–${MAX_TASK_MINUTES}.`
  }
  return { errors: errs, categoryId: cat?.task_category_id }
}