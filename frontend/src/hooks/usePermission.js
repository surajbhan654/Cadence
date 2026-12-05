import { useAuth } from './useAuth'

/**
 * Returns a boolean for the given permission code.
 * `usePermission('tasks.create')`
 *
 * Accepts an array for OR logic:
 * `usePermission(['tasks.update', 'tasks.delete_own'])`
 */
export const usePermission = (codeOrCodes) => {
  const { hasPermission, hasAnyPermission } = useAuth()
  if (Array.isArray(codeOrCodes)) return hasAnyPermission(codeOrCodes)
  return hasPermission(codeOrCodes)
}
