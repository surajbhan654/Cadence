import React from 'react'
import Modal from '../common/Modal'
import Spinner from '../common/Spinner'
import Button from '../common/Button'
import ErrorState from '../common/ErrorState'
import TaskOverview from './TaskOverview'
import { useTaxonomy } from '../../hooks/useTaxonomy'
import { useApi } from '../../hooks/useApi'
import { taskApi } from '../../api/tasks'

/**
 * Read-only task detail popup for pages that aren't the Tasks catalogue
 * itself (assignments, recordings, QA feedback). Same layout as the admin's
 * task popup (see TaskOverview) - it's the same task.
 */
const TaskQuickView = ({ taskId, onClose }) => {
  const { data: task, loading, error } = useApi(
    () => (taskId ? taskApi.get(taskId) : Promise.resolve(null)),
    [taskId], { enabled: !!taskId },
  )
  const { tx } = useTaxonomy()

  return (
    <Modal
      open={!!taskId}
      onClose={onClose}
      title={task ? task.task_key : 'Task'}
      size="lg"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {loading ? (
        <div className="row" style={{ justifyContent: 'center', padding: 24 }}><Spinner /></div>
      ) : error ? (
        <ErrorState error={error} />
      ) : !task ? (
        <ErrorState title="Not found" description="This task couldn't be found." />
      ) : (
        <TaskOverview task={task} tx={tx} />
      )}
    </Modal>
  )
}

export default TaskQuickView
