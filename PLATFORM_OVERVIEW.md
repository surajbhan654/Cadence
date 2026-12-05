# Cadence — Platform Overview

## What is Cadence?

Cadence is a task-management platform for running a recording-and-review
workflow at scale: work items ("tasks") are catalogued, assigned to a
recorder, recorded, and then reviewed by QA before being marked complete.
Every task carries a category, environment, and priority, and the full
lifecycle — assignment, start, submission, and review — is tracked and
auditable end to end.

## How Work Flows Through the Platform

1. **Admin** adds tasks to the catalogue and assigns them to a **Recorder**.
2. **Recorder** starts the task, records the work, and submits it for
   review — choosing which **QA** reviewer should look at it.
3. **QA** reviews the submission, rates it, and approves it, rejects it, or
   sends it back for rework.
4. The task's status updates automatically at every step, visible to
   everyone with permission to see it.

## Roles & What Each One Does

| Role | Primary responsibility |
|---|---|
| **Super Admin** | Full control of the platform — every permission, always. Manages roles and what each role is allowed to do, on top of everything Admin can do. |
| **Admin** | Owns the task catalogue: creates, edits, and assigns tasks; manages user accounts and shifts; oversees all assignments and submissions across every recorder and QA reviewer. |
| **QA** | Reviews recordings sent for review, rates and gives feedback, and decides whether a submission is approved, rejected, or needs rework. Can also be assigned tasks to record, same as a Recorder. |
| **Recorder** | Works their own assigned tasks — starts a task, records it, and submits it to a QA reviewer with the actual time taken and any notes. |

## Platform Sections

- **Dashboard** — at-a-glance summary of open work, pending reviews, and
  recent activity (org-wide for Admin/Super Admin, personal for QA/Recorder).
- **Tasks** — the task catalogue: create, assign, replicate, and track
  every task (Admin/Super Admin).
- **My Assignments** — a Recorder's or QA's own queue of assigned work,
  split into "My Assigned" and "Submitted".
- **QA Feedback** — a QA reviewer's queue of submissions pending review,
  plus their review history.
- **Users** — manage accounts, approvals, and roles (Admin/Super Admin).
- **Roles & Permissions** — control exactly what each role can see and do
  (Super Admin).
- **Task Categories / Shifts** — supporting reference data used across the
  task catalogue and assignments.

## Demo Login Credentials

Every account uses the same password pattern: the part of the email
before `@`, followed by `@123`.

| Role | Email | Password |
|---|---|---|
| Admin | `admin1@gmail.com` | `admin1@123` |
| QA | `qa1@gmail.com` | `qa1@123` |
| Recorder | `recorder1@gmail.com` | `recorder1@123` |

> These are demo credentials seeded automatically for evaluation — change
> them (or disable the demo accounts) before real production use.
