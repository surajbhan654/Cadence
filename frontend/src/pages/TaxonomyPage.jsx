import React, { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../components/layout/PageHeader'
import ErrorState from '../components/common/ErrorState'
import { Skeleton } from '../components/common/Skeleton'
import CollectionMatrix from '../components/taxonomy/CollectionMatrix'
import EnvironmentMap, { ObjectFocusCard } from '../components/taxonomy/EnvironmentMap'
import HistoryPanel from '../components/taxonomy/HistoryPanel'
import ItemManager from '../components/taxonomy/ItemManager'
import ParametersPanel from '../components/taxonomy/ParametersPanel'
import SkillsPanel from '../components/taxonomy/SkillsPanel'
import TimeLimitsCard from '../components/taxonomy/TimeLimitsCard'
import { Collapsible, useOpenSections } from '../components/taxonomy/shared'
import { useTaxonomy } from '../hooks/useTaxonomy'
import { usePermission } from '../hooks/usePermission'
import { PERMS } from '../utils/permissions'
import TaskCategoriesPage from './TaskCategoriesPage'
import '../styles/taxonomy.css'

const TABS = [
  { id: 'collection', label: 'Collection & Agents' },
  { id: 'environment', label: 'Environments' },
  { id: 'parameters', label: 'Parameters' },
  { id: 'skills', label: 'Skills' },
  { id: 'time', label: 'Time Limits' },
  // task categories live here too (was its own page)
  { id: 'categories', label: 'Categories', perm: PERMS.CATS_LIST },
  // who changed what, when (read-only)
  { id: 'history', label: 'History', perm: PERMS.TAXONOMY_MANAGE },
]

const STATS = [
  ['collection_type', 'Collection types'],
  ['agent_type', 'Agents'],
  ['domain', 'Domains'],
  ['room', 'Rooms'],
  ['object', 'Objects'],
  ['skill', 'Skills'],
]

const TAB_KEY = 'orbit.taxonomy.tab'
const readTab = () => {
  try { return localStorage.getItem(TAB_KEY) || 'collection' } catch { return 'collection' }
}

const TaxonomyPage = () => {
  const { tx, loading, error, retry } = useTaxonomy()
  const canManage = usePermission(PERMS.TAXONOMY_MANAGE)
  const canSeeCategories = usePermission(PERMS.CATS_LIST)
  const tabs = TABS.filter((t) => !t.perm || (t.perm === PERMS.CATS_LIST ? canSeeCategories : canManage))
  // ?tab=categories (old Task Category links) wins over the remembered tab
  const [params] = useSearchParams()
  const [tab, setTabState] = useState(() => {
    const want = params.get('tab') || readTab()
    return tabs.some((t) => t.id === want) ? want : 'collection'
  })
  // Every section starts collapsed; open ones are remembered per browser.
  const [isOpen, toggle] = useOpenSections()
  const setTab = (id) => {
    setTabState(id)
    try { localStorage.setItem(TAB_KEY, id) } catch { /* private mode */ }
  }

  return (
    <>
      <PageHeader
        title="Task taxonomy"
        description="The building blocks every task is generated from — and the rules that keep combinations valid."
      />

      {error && <ErrorState error={error} onRetry={retry} />}

      {loading && (
        <div className="tx-stack">
          <div className="tx-stats">{STATS.map(([k]) => <Skeleton key={k} height={76} radius={14} />)}</div>
          <Skeleton height={44} radius={10} />
          <Skeleton height={380} radius={14} />
        </div>
      )}

      {tx && (
        <>
          <div className="tx-stats">
            {STATS.map(([kind, label]) => (
              <div key={kind} className="tx-stat">
                <div className="n">{tx.items(kind).length}</div>
                <div className="l">{label}</div>
              </div>
            ))}
          </div>

          <div className="tx-tabs" role="tablist" aria-label="Taxonomy sections">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" className="tx-tab"
                aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>

          <div role="tabpanel">
            {tab === 'collection' && (
              <div className="tx-stack" style={{ gap: 'var(--space-3)' }}>
                <CollectionMatrix tx={tx} canManage={canManage} />
                <Collapsible id="collection-values" title="Collection types & agents"
                  open={isOpen('collection-values')} onToggle={toggle}>
                  <div className="tx-grid-2">
                    <ItemManager tx={tx} kind="collection_type" canManage={canManage} />
                    <ItemManager tx={tx} kind="agent_type" canManage={canManage} />
                  </div>
                </Collapsible>
              </div>
            )}
            {tab === 'environment' && (
              <div className="tx-stack" style={{ gap: 'var(--space-3)' }}>
                <EnvironmentMap tx={tx} canManage={canManage} open={isOpen('env-map')} onToggle={toggle} />
                <ObjectFocusCard tx={tx} canManage={canManage} open={isOpen('env-hints')} onToggle={toggle} />
                <Collapsible id="env-values" title="Domains, rooms, objects & focus"
                  open={isOpen('env-values')} onToggle={toggle}>
                  <div className="tx-stack">
                    <div className="tx-grid-2">
                      <ItemManager tx={tx} kind="domain" canManage={canManage} />
                      <ItemManager tx={tx} kind="operational_focus" canManage={canManage} />
                    </div>
                    <div className="tx-grid-2">
                      <ItemManager tx={tx} kind="room" canManage={canManage} />
                      <ItemManager tx={tx} kind="object" canManage={canManage} />
                    </div>
                  </div>
                </Collapsible>
              </div>
            )}
            {tab === 'parameters' && <ParametersPanel tx={tx} canManage={canManage} />}
            {tab === 'skills' && <SkillsPanel tx={tx} canManage={canManage} />}
            {tab === 'time' && <TimeLimitsCard tx={tx} canManage={canManage} />}
            {tab === 'categories' && <TaskCategoriesPage embedded />}
            {tab === 'history' && <HistoryPanel tx={tx} />}
          </div>
        </>
      )}
    </>
  )
}

export default TaxonomyPage
