import React, { useMemo, useState } from 'react'
import Button from '../common/Button'
import Select from '../common/Select'
import Modal from '../common/Modal'
import { IconEye, IconPencil } from '../common/Icons'
import { taxonomyApi } from '../../api/taxonomy'
import { ChipPicker, Collapsible, useOpenSections, useTaxonomySave } from './shared'
import { headingCase } from '../../utils/format'

/** A collapsible block inside the environment map (rooms, focus). Its
 *  actions (e.g. "Choose rooms") only show while it's open. */
const SubSection = ({ id, title, count, actions, open, onToggle, children }) => (
  <section className={`tx-sub${open ? ' open' : ''}`}>
    <div className="tx-sub-head">
      <button type="button" className="tx-sub-toggle" onClick={() => onToggle(id)}
        aria-expanded={open} aria-controls={`tx-sub-${id}`}>
        <svg className="tx-sub-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        <span className="tx-sub-title">{headingCase(title)}</span>
        {count != null && <span className="tx-sub-count">{count}</span>}
      </button>
      {open && actions}
    </div>
    {open && <div id={`tx-sub-${id}`} className="tx-sub-body">{children}</div>}
  </section>
)

/**
 * A domain's rooms as one row of tabs - one room's objects at a time (the
 * active tab is underlined), instead of a long stack of room cards.
 */
const RoomTabs = ({ tx, rooms, canManage, save, activeId, onPick, editing, onEdit }) => {
  if (!rooms.length) return <span className="subtle text-sm">No rooms linked yet.</span>
  const room = rooms.find((r) => r.item_id === activeId) || rooms[0]
  const onKey = (e) => {
    const i = rooms.indexOf(room)
    const next = e.key === 'ArrowRight' ? rooms[(i + 1) % rooms.length]
      : e.key === 'ArrowLeft' ? rooms[(i - 1 + rooms.length) % rooms.length] : null
    if (!next) return
    e.preventDefault(); onPick(next.item_id)
    e.currentTarget.querySelector(`[data-room="${next.item_id}"]`)?.focus()
  }
  return (
    <div className="tx-rooms">
      <div className="tx-room-tabs" role="tablist" aria-label="Rooms" onKeyDown={onKey}>
        {rooms.map((r) => {
          const on = r.item_id === room.item_id
          return (
            <button key={r.item_id} type="button" role="tab" data-room={r.item_id} aria-selected={on}
              tabIndex={on ? 0 : -1} className={`tx-room-tab${on ? ' on' : ''}`} onClick={() => onPick(r.item_id)}>
              {r.name}
            </button>
          )
        })}
      </div>
      <div className="tx-room-panel" role="tabpanel" aria-label={room.name}>
        <div className="tx-room-panel-head">
          <span className="subtle text-xs">Objects in {room.name}</span>
          {canManage && (
            <Button size="sm" variant={editing ? 'primary' : 'ghost'} onClick={() => onEdit(!editing)}>
              {editing ? 'Done' : 'Edit objects'}
            </Button>
          )}
        </div>
        {editing ? (
          <ChipPicker
            items={tx.items('object')}
            selected={tx.childIds('room_object', room.item_id)}
            onChange={(ids) => save(() => setChildren('room_object', room.item_id, ids))}
          />
        ) : (
          <ChipPicker items={tx.children('room_object', room.item_id)} selected={new Set()} emptyText="No objects yet." />
        )}
      </div>
    </div>
  )
}

const setChildren = (relation, parentId, ids) =>
  taxonomyApi.setLinks({ relation, parent_id: parentId, children: [...ids].map((child_id) => ({ child_id })) })

/**
 * Domain -> rooms -> objects, plus the operational focus that goes with a
 * domain and the focus an object hints at. Everything is many-to-many: an
 * object (e.g. Cleaning Equipment) can sit in rooms across all domains.
 */
const EnvironmentMap = ({ tx, canManage, open, onToggle }) => {
  const domains = tx.items('domain')
  const [domainId, setDomainId] = useState(domains[0]?.item_id)
  const domain = tx.item(domainId) || domains[0]
  const [editingRooms, setEditingRooms] = useState(false)
  const [editingRoomId, setEditingRoomId] = useState(null) // true while editing the active room's objects
  const [roomId, setRoomId] = useState(null) // the room tab showing (first one by default)
  const [save, saving] = useTaxonomySave()
  const [isOpen, toggle] = useOpenSections() // both blocks start collapsed

  const section = (body) => (
    <Collapsible id="env-map" plain open={open} onToggle={onToggle} title="Environment map">
      {body}
    </Collapsible>
  )
  if (!domain) return section(<span className="subtle text-sm">No domains yet — add one under “Domains, rooms, objects & focus”.</span>)

  const rooms = tx.children('domain_room', domain.item_id)

  return section(
        <div className={`tx-explorer${saving ? ' tx-saving' : ''}`}>
          <nav className="tx-nav" aria-label="Domains">
            {domains.map((d) => (
              <button key={d.item_id} type="button" aria-current={d.item_id === domain.item_id}
                onClick={() => { setDomainId(d.item_id); setEditingRooms(false); setEditingRoomId(null); setRoomId(null) }}>
                <span>{d.name}</span>
                <span className="prefix">{d.meta?.key_prefix}</span>
              </button>
            ))}
          </nav>

          <div className="col" style={{ gap: 'var(--space-3)' }}>
            <SubSection id="env-rooms" title={`Rooms in ${domain.name}`} count={rooms.length}
              open={isOpen('env-rooms')} onToggle={toggle}
              actions={canManage && (
                <Button size="sm" variant={editingRooms ? 'primary' : 'secondary'} onClick={() => setEditingRooms((v) => !v)}>
                  {editingRooms ? 'Done' : 'Choose rooms'}
                </Button>
              )}>

              {editingRooms ? (
                <ChipPicker
                  items={tx.items('room')}
                  selected={tx.childIds('domain_room', domain.item_id)}
                  onChange={(ids) => save(() => setChildren('domain_room', domain.item_id, ids))}
                />
              ) : (
                <RoomTabs tx={tx} rooms={rooms} canManage={canManage} save={save}
                  activeId={roomId} onPick={(id) => { setRoomId(id); setEditingRoomId(null) }}
                  editing={editingRoomId != null} onEdit={(on) => setEditingRoomId(on ? true : null)} />
              )}
            </SubSection>

            <SubSection id="env-focus" title={`Operational focus in ${domain.name}`}
              count={tx.childIds('domain_focus', domain.item_id).size}
              open={isOpen('env-focus')} onToggle={toggle}>
              <ChipPicker
                items={tx.items('operational_focus')}
                selected={tx.childIds('domain_focus', domain.item_id)}
                onChange={canManage ? (ids) => save(() => setChildren('domain_focus', domain.item_id, ids)) : undefined}
              />
            </SubSection>
          </div>
        </div>
  )
}

/** Object -> suggested operational focus (drives AI suggestions and the
 *  focus pre-selection on the task form). */
export const ObjectFocusCard = ({ tx, canManage, open, onToggle }) => {
  const objects = tx.items('object')
  const [objectId, setObjectId] = useState(objects[0]?.item_id)
  const [previewing, setPreviewing] = useState(false)
  const [save, saving] = useTaxonomySave()
  if (!objects.length) return null
  const current = tx.item(Number(objectId)) || objects[0]
  return (
    <>
    <Collapsible id="env-hints" plain open={open} onToggle={onToggle} title="Object → focus hints"
      actions={(
        <Button size="sm" variant="secondary" className="tx-mini-btn" leftIcon={<IconEye width={14} height={14} />}
          onClick={() => setPreviewing(true)}>
          Preview
        </Button>
      )}>
        <div className={`col${saving ? ' tx-saving' : ''}`} style={{ maxWidth: 640 }}>
          <Select label="Object" placeholder={null} value={current.item_id} onChange={(e) => setObjectId(Number(e.target.value))}
            options={objects.map((o) => ({ value: o.item_id, label: o.name }))} />
          <ChipPicker
            items={tx.items('operational_focus')}
            selected={tx.childIds('object_focus', current.item_id)}
            onChange={canManage ? (ids) => save(() => setChildren('object_focus', current.item_id, ids)) : undefined}
          />
        </div>
    </Collapsible>
    {/* outside the section, so it opens whether the section is collapsed or not */}
    {previewing && (
      <FocusMapPreview tx={tx} canManage={canManage} onClose={() => setPreviewing(false)}
        onEdit={(id) => { setObjectId(id); setPreviewing(false); if (!open) onToggle('env-hints') }} />
    )}
    </>
  )
}

/**
 * Read-only overview of every object -> operational focus hint, in either
 * direction (by object, or by focus), with a quick search. "Edit" on an
 * object row closes the preview and opens that object in the editor above.
 */
const FocusMapPreview = ({ tx, canManage, onClose, onEdit }) => {
  const [view, setView] = useState('object') // object | focus
  const [query, setQuery] = useState('')
  const objects = tx.items('object')
  const focuses = tx.items('operational_focus')

  const rows = useMemo(() => {
    const focusOf = (o) => focuses.filter((f) => tx.childIds('object_focus', o.item_id).has(f.item_id))
    const list = view === 'object'
      ? objects.map((o) => ({ item: o, linked: focusOf(o) }))
      : focuses.map((f) => ({ item: f, linked: objects.filter((o) => tx.childIds('object_focus', o.item_id).has(f.item_id)) }))
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter((r) => r.item.name.toLowerCase().includes(q) || r.linked.some((l) => l.name.toLowerCase().includes(q)))
  }, [view, query, objects, focuses, tx])

  const mapped = objects.filter((o) => tx.childIds('object_focus', o.item_id).size > 0).length
  const emptyText = view === 'object' ? 'No focus hint yet' : 'No objects point here yet'

  return (
    <Modal open onClose={onClose} size="lg" fullscreenOnMobile title="Object → focus map"
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="tx-map-toolbar">
        <div className="tx-seg" role="radiogroup" aria-label="View">
          {[['object', 'By object'], ['focus', 'By focus']].map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''}
              onClick={() => setView(v)}>{label}</button>
          ))}
        </div>
        <input className="input tx-map-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={view === 'object' ? 'Search objects or focus…' : 'Search focus or objects…'} aria-label="Search the map" />
        <span className="tx-map-stat">{mapped} of {objects.length} objects mapped</span>
      </div>

      <div className="tx-map-head" aria-hidden="true">
        <span>{view === 'object' ? 'Object' : 'Operational focus'}</span>
        <span>{view === 'object' ? 'Operational focus' : 'Objects'}</span>
      </div>
      <ul className="tx-map-list">
        {rows.length === 0 && <li className="tx-map-empty">Nothing matches “{query}”.</li>}
        {rows.map(({ item, linked }) => (
          <li key={item.item_id} className="tx-map-row">
            <div className="tx-map-name">
              <span>{item.name}</span>
              <span className="tx-map-count">{linked.length}</span>
            </div>
            <div className="tx-map-links">
              {linked.length
                ? linked.map((l) => <span key={l.item_id} className={`tx-map-chip${view === 'object' ? ' focus' : ''}`}>{l.name}</span>)
                : <span className="tx-map-none">{emptyText}</span>}
            </div>
            {canManage && view === 'object' && (
              <button type="button" className="tx-icon-btn" title={`Edit ${item.name}`} aria-label={`Edit ${item.name}`}
                onClick={() => onEdit(item.item_id)}>
                <IconPencil width={15} height={15} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  )
}

export default EnvironmentMap
