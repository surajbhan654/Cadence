import React, { useEffect, useState } from 'react'
import Button from './Button'
import VideoLink, { isVideoUrl } from './VideoLink'
import { recordingApi } from '../../api/recordings'
import { useAuth } from '../../hooks/useAuth'
import { useToast } from '../../hooks/useToast'
import { apiErrorToast } from '../../utils/errorMessages'

/**
 * A submitted recording's video link: shown in a disabled box by default.
 * The recorder sets it when sending for review; after that only an admin /
 * super_admin can change it (Edit), and once the recording is approved
 * nobody can. The backend enforces the same rules (api/recording_logs.py).
 */
const VideoLinkField = ({ recordingId, url, status, onSaved, ownerCanAdd = false }) => {
  const { user } = useAuth()
  const toast = useToast()
  const [value, setValue] = useState(url || '')
  const [current, setCurrent] = useState(url || '')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { setCurrent(url || ''); if (!editing) setValue(url || '') }, [url]) // eslint-disable-line react-hooks/exhaustive-deps

  const isAdmin = ['admin', 'super_admin'].includes(user?.role)
  const locked = status === 'approved'
  // the recorder may add a link they didn't have when submitting - never change one
  const canAdd = ownerCanAdd && !current && !locked && !!recordingId
  const canEdit = (isAdmin && !locked && !!recordingId) || canAdd

  const cancel = () => { setEditing(false); setValue(current); setError('') }
  const save = async () => {
    const v = value.trim()
    if (v && !isVideoUrl(v)) { setError('Enter a full link starting with https://'); return }
    if (!v && !isAdmin) { setError('Paste the video link.'); return }
    if (v === current) { cancel(); return }
    setBusy(true)
    try {
      const row = await recordingApi.update(recordingId, { video_url: v || null })
      setCurrent(row?.video_url || '')
      setEditing(false); setError('')
      toast.success('Video link updated.')
      onSaved?.(row)
    } catch (e) {
      apiErrorToast(toast, e, 'Could not update the video link')
    } finally { setBusy(false) }
  }

  const hint = locked
    ? 'Approved - the video link is final.'
    : canAdd && !isAdmin ? 'No link yet - you can add it once. After that only an admin can change it.'
      : canEdit ? 'Locked after submission. As an admin you can edit it.' : 'Locked after submission.'

  return (
    <div className="field video-link-field" onClick={(e) => e.stopPropagation()}>
      <label className="field-label">Video link</label>
      <div className="row-tight" style={{ alignItems: 'center', gap: 8 }}>
        <input
          className="input"
          type="url"
          value={value}
          placeholder="No video link"
          disabled={!editing}
          aria-invalid={!!error || undefined}
          onChange={(e) => { setValue(e.target.value); if (error) setError('') }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } if (e.key === 'Escape') cancel() }}
          style={{ flex: 1, minWidth: 0 }}
        />
        {editing ? (
          <>
            <Button size="sm" onClick={save} loading={busy}>Save</Button>
            <Button size="sm" variant="ghost" onClick={cancel} disabled={busy}>Cancel</Button>
          </>
        ) : (
          <>
            {current && <VideoLink url={current} compact />}
            {canEdit && (
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                {current ? 'Edit' : 'Add link'}
              </Button>
            )}
          </>
        )}
      </div>
      {error
        ? <span className="field-error" role="alert">{error}</span>
        : <span className="field-hint">{hint}</span>}
    </div>
  )
}

export default VideoLinkField
