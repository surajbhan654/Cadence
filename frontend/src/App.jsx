import React, { lazy } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import { ToastProvider } from './context/ToastContext'
import { ConfirmProvider } from './context/ConfirmContext'
import ErrorBoundary from './components/ErrorBoundary'
import ToastRegion from './components/Toast'
import ProtectedRoute from './components/auth/ProtectedRoute'
import LandingPage from './pages/LandingPage'
import AppLayout from './components/layout/AppLayout'
import VoiceAgent from './components/voice/VoiceAgent'

import { PERMS } from './utils/permissions'

// Eager: critical paths
import LoginPage from './pages/LoginPage'
import DashboardPage from './pages/DashboardPage'
import NotFoundPage from './pages/NotFoundPage'
import ForbiddenPage from './pages/ForbiddenPage'
import ProfilePage from './pages/ProfilePage'

// Lazy: secondary screens (smaller initial bundle)
const TasksPage           = lazy(() => import('./pages/TasksPage'))
const QaRoutingPage       = lazy(() => import('./pages/QaRoutingPage'))
const MyAssignmentsPage   = lazy(() => import('./pages/MyAssignmentsPage'))
const UsersPage           = lazy(() => import('./pages/UsersPage'))
const ShiftsPage          = lazy(() => import('./pages/ShiftsPage'))
const RolesPage           = lazy(() => import('./pages/RolesPage'))
const QAFeedbackPage      = lazy(() => import('./pages/QAFeedbackPage'))
const TaxonomyPage        = lazy(() => import('./pages/TaxonomyPage'))
const ReportsPage         = lazy(() => import('./pages/ReportsPage'))

const App = () => (
  <ErrorBoundary>
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
        <AuthProvider>
          <Routes>
            {/* Public */}
            <Route path="/welcome" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/403"   element={<ForbiddenPage />} />

            {/* Authenticated shell - AppLayout has its OWN Suspense boundary
                around just the <Outlet/>, so Sidebar/Topbar stay mounted
                and only the page content area shows a loading state when
                switching between lazily-loaded pages. */}
            <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
              <Route index element={
                <ProtectedRoute permission={PERMS.DASHBOARD_VIEW}><DashboardPage /></ProtectedRoute>
              } />
              <Route path="profile" element={<ProfilePage />} />

              <Route path="tasks" element={
                <ProtectedRoute permission={PERMS.TASKS_LIST}><TasksPage /></ProtectedRoute>
              } />
              <Route path="my-assignments" element={
                <ProtectedRoute permission={PERMS.MY_ASSIGNMENTS_VIEW}><MyAssignmentsPage /></ProtectedRoute>
              } />
              {/* categories moved into Task Taxonomy */}
              <Route path="task-categories" element={
                <Navigate to="/taxonomy?tab=categories" replace />
              } />
              <Route path="taxonomy" element={
                <ProtectedRoute permission={PERMS.TAXONOMY_MANAGE}><TaxonomyPage /></ProtectedRoute>
              } />
              <Route path="qa-feedback" element={
                <ProtectedRoute permission={PERMS.QA_LIST}><QAFeedbackPage /></ProtectedRoute>
              } />
              <Route path="users" element={
                <ProtectedRoute permission={PERMS.USERS_LIST}><UsersPage /></ProtectedRoute>
              } />
              <Route path="shifts" element={
                <ProtectedRoute permission={PERMS.SHIFTS_LIST}><ShiftsPage /></ProtectedRoute>
              } />
              <Route path="roles" element={
                <ProtectedRoute permission={PERMS.ROLES_LIST}><RolesPage /></ProtectedRoute>
              } />
              <Route path="qa-routing" element={
                <ProtectedRoute permission={PERMS.QA_ROUTING}><QaRoutingPage /></ProtectedRoute>
              } />
              <Route path="reports" element={
                <ProtectedRoute permission={PERMS.REPORTS_MANAGE}><ReportsPage /></ProtectedRoute>
              } />
            </Route>

            {/* Fallbacks */}
            <Route path="/404" element={<NotFoundPage />} />
            <Route path="*"    element={<Navigate to="/404" replace />} />
          </Routes>
          {/* Outside the page layout on purpose: page reloads and session
              re-checks don't close the panel or drop the call. */}
          <VoiceAgent />
          <ToastRegion />
        </AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  </ErrorBoundary>
)

export default App
