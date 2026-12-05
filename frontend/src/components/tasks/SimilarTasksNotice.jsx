import React, { useEffect, useState } from 'react'
import { taskApi } from '../../api/tasks'
import { levelOf, pct } from '../../utils/similarity'

const HEADLINE = {
  blocked: 'Too close to a task that already exists in this room - this can\'t be created. Change the title.',
  high: 'A very similar task already exists in this room. You can still create this one.',
  medium: 'A similar task already exists in this room. You can still create this one.',
}
const RANK = { blocked: 3, high: 2, medium: 1 }

/** "Similar tasks already exist" list, for one set of matches. */
export const SimilarList = ({ matches, compact }) => {
  if (!matches?.length) return null
  const lv = (m) => m.level || levelOf(m.score, m.exact)
  const top = matches.reduce((a, m) => (RANK[lv(m)] > RANK[a] ? lv(m) : a), 'medium')
  return (
    <div className={`sim-notice ${top === 'medium' ? 'near' : 'exact'}${compact ? ' compact' : ''}`} role="status">
      <strong>{HEADLINE[top]}</strong>
      <ul>
        {matches.map((m) => (
          <li key={m.task_id}>
            <span className="mono">{m.task_key}</span>
            <span className="sim-title">{m.title}</span>
            <span className={`sim-score ${lv(m)}`}>{m.exact ? 'same title' : `${pct(m.score)} alike`}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Looks up existing tasks with the same / a close title in the same room
 * (debounced) and lists them. A heads-up only - it never blocks saving.
 */
const SimilarTasksNotice = ({ title, roomId, excludeTaskId }) => {
  const [matches, setMatches] = useState([])
  useEffect(() => {
    const t = (title || '').trim()
    if (!t || !roomId) { setMatches([]); return undefined }
    let alive = true
    const timer = setTimeout(() => {
      taskApi.similar([{ title: t.slice(0, 500), room_id: Number(roomId), exclude_task_id: excludeTaskId || undefined }])
        .then((res) => { if (alive) setMatches(res[0]?.matches || []) })
        .catch(() => { if (alive) setMatches([]) })
    }, 400)
    return () => { alive = false; clearTimeout(timer) }
  }, [title, roomId, excludeTaskId])
  return <SimilarList matches={matches} />
}

export default SimilarTasksNotice
