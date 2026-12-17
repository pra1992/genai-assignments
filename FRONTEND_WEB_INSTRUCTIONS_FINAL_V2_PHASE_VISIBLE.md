# RecruitBot — Frontend Web Application Instructions (ingestion + Retrieval)

This document merges frontend ingestion flow with existing retrieval frontend phases.

> **Implementation intent:** Build the frontend phase by phase so that the learner can **see and verify a working result at the end of every ingestion phase**, instead of waiting until the later retrieval phases before the application becomes visible.
>
> **Do not change backend/business logic.** The backend is treated as already implemented. The ingestion endpoint, retrieval endpoints, payloads, storage flow, search logic, and all existing retrieval requirements remain unchanged.

## FINAL FLOW

```text
Resume ingestion
        ↓
MongoDB Storage
        ↓
Vector Search Ready
        ↓
Resume Retrieval/Search
```

---

## NON-NEGOTIABLE IMPLEMENTATION RULES

These rules apply to **PHASE 1 through PHASE 9** and to the handover into the existing retrieval phases.

1. **Do not redesign or replace working backend logic.** Frontend code only consumes the existing APIs.
2. **Use the same frontend codebase throughout.** Do not create a second frontend project for retrieval.
3. **Never delete or recreate an existing `src/` folder.** Create only missing folders/files and merge changes non-destructively.
4. **Never remove `src/features/ingestion/` when retrieval implementation starts.** The ingestion feature must remain available in the final codebase.
5. **Do not rename or change existing backend endpoints.** Ingestion continues to use `POST /v1/resume/inject`.
6. **Do not fake a successful ingestion response when the real backend is available.** UI state must reflect the actual API response/error.
7. **At the end of every phase, run the application and perform the phase checkpoint before continuing.**
8. **If a file already exists, update/merge only what is required for the current phase. Do not replace unrelated working code.**
9. **Do not remove a completed earlier-phase UI just because a later phase adds new components.** Extend the existing screen incrementally.
10. **Commit/checkpoint after every completed phase** so the learner has a known working state to return to.

---

# PHASE 1 — ingestion Frontend Setup

## Goal

Prepare the frontend project and ingestion folder structure so all later ingestion phases are implemented in the **same application** that will later contain retrieval.

This phase is about **project bootstrap + folder verification**. Do not wait until Phase 10 to create the React/Vite application.

## Step 1 — Reuse Existing Project or Bootstrap Once

First inspect the repository root.

### If `package.json`, `src/`, and Vite files already exist

- Reuse the existing project.
- **Do not run `npm create vite` again.**
- Continue by creating only the missing ingestion folders shown below.

### If no frontend project exists yet

Run once:

```bash
npm create vite@latest recruitbot-web -- --template react-ts
cd recruitbot-web
npm install
```

The `recruitbot-web/` folder created here is the **single frontend project** used by ingestion and retrieval.

## Step 2 — Install Shared Dependencies Early

The UI must be runnable from the early phases, so install the shared dependencies before building Phase 2.

```bash
npm install react-router-dom zustand axios
npm install react-hook-form zod @hookform/resolvers
npm install lucide-react framer-motion
npm install react-hot-toast

npm install -D tailwindcss postcss autoprefixer
npm install -D @types/node
npm install -D eslint prettier eslint-config-prettier
```

> If any dependency is already present, keep the installed version unless there is a genuine compatibility issue. Do not reset the project just to reproduce these commands.

## Step 3 — Create ingestion Folder Structure

Create the following folders **inside the existing `src/`**:

```text
src/
├── features/
│   ├── ingestion/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── hooks/
│   │   ├── stores/
│   │   └── types/
```

Recommended placeholder files for clean source control and incremental implementation:

```text
src/features/ingestion/
├── components/
├── pages/
│   └── IngestionPage.tsx
├── services/
├── hooks/
├── stores/
├── types/
└── index.ts
```

`IngestionPage.tsx` can initially contain only a minimal placeholder such as the application title and "Resume ingestion setup ready". It must not contain fake API logic.

## Phase 1 — Learner Verification Checkpoint

Before moving to Phase 2, verify:

- [ ] There is only **one** frontend project directory.
- [ ] `package.json` exists.
- [ ] `src/` exists.
- [ ] `src/features/ingestion/` exists.
- [ ] All six ingestion subfolders exist: components, pages, services, hooks, stores, types.
- [ ] No retrieval folder/file was deleted to create ingestion.
- [ ] No backend code was changed.

### Expected visible/physical result

At the end of Phase 1, the learner must be able to open the IDE explorer and clearly see the ingestion folder structure. The purpose of this checkpoint is **structure verification**, not final UI behaviour.

### Stop condition

Do not continue to Phase 2 until the above folders are present in the same codebase that will later be used for retrieval.

---

# PHASE 2 — Resume Upload UI

## Goal

Build the first visible ingestion screen and make sure the learner can launch it with `npm run dev` immediately in this phase.

From this phase onward, **every phase must end with a browser-visible verification**.

## Components

```text
ResumeUploadCard.tsx
UploadDropzone.tsx
UploadButton.tsx
UploadProgress.tsx
```

Place them under:

```text
src/features/ingestion/components/
```

The page component remains under:

```text
src/features/ingestion/pages/IngestionPage.tsx
```

## Features

- Drag and drop upload
- PDF validation entry point
- Upload progress area
- Upload success state area
- Upload error state area

At this phase, focus on the **UI shell and interaction surface**. Actual API submission is added in Phase 3.

## UI Assembly Requirement

`IngestionPage.tsx` should visibly compose:

```text
RecruitBot
Resume ingestion

[ Drag & Drop PDF Area ]
[ Browse / Select PDF ]
[ Upload Resume Button ]

Progress / status area
```

The Upload button may remain disabled until a PDF file is selected. Do not return a fake success message in Phase 2.

## Make the UI Launchable Now

Ensure the current `App.tsx` renders the ingestion page during the ingestion build stages. If routing already exists, preserve it and add the ingestion page without deleting existing routes.

Use the existing Vite script:

```bash
npm run dev
```

Expected development URL is normally:

```text
http://localhost:5173
```

Use the actual Vite URL printed in the terminal if the port differs.

## Phase 2 — Learner Verification Checkpoint

Run:

```bash
npm run dev
```

Then open the application in the browser and verify:

- [ ] Application loads with no blank screen.
- [ ] Resume ingestion heading is visible.
- [ ] Drag-and-drop/upload area is visible.
- [ ] PDF browse/select control is visible.
- [ ] Upload button is visible.
- [ ] Selecting a PDF updates the UI with the selected filename or ready state.
- [ ] No backend success is simulated yet.
- [ ] Browser console has no blocking error.

### Expected visible result

The learner can now **see the actual application from Phase 2**, rather than waiting until Phase 10+.

### Stop condition

Do not continue until `npm run dev` launches a visible working Resume Upload screen.

---

# PHASE 3 — ingestion API Integration

## Goal

Connect the already-visible Resume Upload UI to the existing ingestion backend without changing backend behaviour.

## Backend Endpoint

```http
POST /v1/resume/inject
```

## Responsibilities

- Upload PDF
- Send `multipart/form-data`
- Handle loading state
- Handle success response
- Handle error response

## Implementation Location

Use the ingestion service layer:

```text
src/features/ingestion/services/
```

For example:

```text
src/features/ingestion/services/ingestion.api.ts
```

The component must call the service. Do not duplicate Axios/API request logic across UI components.

## API Integration Rules

- Use the existing backend endpoint exactly as defined.
- Send the selected PDF as `multipart/form-data` using the field name expected by the existing backend.
- Do not alter the backend request contract from the frontend just to make the UI easier.
- Use the existing project API base URL/configuration if already available.
- If the project already contains a shared Axios client, reuse it rather than creating a conflicting second client.
- The UI must show real loading/success/error behaviour from the API call.

## Browser-Visible Behaviour in This Phase

When the user selects a PDF and clicks **Upload Resume**:

```text
Ready to upload
      ↓
Uploading...
      ↓
API response received
```

At this phase, a simple success/error message is sufficient. Detailed progress stages are added in Phase 5 and the result screen is refined in Phase 6.

## Phase 3 — Learner Verification Checkpoint

Run both existing backend and frontend, then:

1. Open the ingestion UI.
2. Select a valid PDF.
3. Click **Upload Resume**.
4. Open Browser DevTools → Network.
5. Verify the request is sent to `POST /v1/resume/inject`.

Verify:

- [ ] Request method is `POST`.
- [ ] Request is sent as multipart/form-data.
- [ ] UI enters a loading/uploading state while request is pending.
- [ ] Successful backend response produces a visible success state/message.
- [ ] Failed backend response produces a visible error state/message.
- [ ] No backend source code was changed.
- [ ] No retrieval source code was removed.

### Expected visible result

The learner can now see the UI submit a real resume to the existing backend and visibly observe success or failure.

### Stop condition

Do not continue until the Network tab proves the real ingestion endpoint is being called from the UI.

---

# PHASE 4 — ingestion State Management

## Goal

Move ingestion UI state into a predictable store without changing the working upload/API logic from Phase 3.

## Store Responsibilities

- Upload loading state
- Upload progress
- ingestion success
- ingestion error
- Uploaded file state

## Implementation Location

```text
src/features/ingestion/stores/
```

Example:

```text
src/features/ingestion/stores/ingestion.store.ts
```

Use the project's selected state-management approach. Since Zustand is already part of the frontend stack, use a dedicated ingestion store and keep it separate from retrieval/search state.

## State Ownership Rule

The ingestion store owns ingestion-specific state only. It must **not** overwrite or reset retrieval/search stores.

Recommended state shape:

```text
selectedFile
isUploading
uploadProgress
successResult
error
```

Do not move backend business logic into the store. The store coordinates frontend state; the existing API service remains responsible for the request.

## Browser-Visible State Verification

The learner must be able to trigger and observe each state in the existing upload screen:

```text
No file selected
      ↓
File selected / Ready
      ↓
Uploading
      ↓
Success
```

or

```text
No file selected
      ↓
File selected / Ready
      ↓
Uploading
      ↓
Error
```

## Phase 4 — Learner Verification Checkpoint

Verify in the browser:

- [ ] Before selection, the UI shows no selected file.
- [ ] After selecting a PDF, the filename/ready state appears.
- [ ] During upload, loading state becomes active and double-submit is prevented.
- [ ] On success, success state is stored and rendered.
- [ ] On failure, error state is stored and rendered.
- [ ] Selecting a new file clears only stale ingestion status required for the new attempt.
- [ ] Retrieval/search state is not modified.
- [ ] Refreshing/navigating does not physically remove `src/features/ingestion/` files.

### Expected visible result

The UI should clearly prove that file selection, loading, success, and error states are controlled consistently instead of being scattered across components.

---

# PHASE 5 — ingestion Progress UI

## Goal

Make the ingestion pipeline visibly understandable to the learner/user while the existing backend process runs.

## Progress Flow

```text
Resume Upload
      ↓
PDF Processing
      ↓
Resume Parsing
      ↓
Embedding Generation
      ↓
MongoDB ingestion
      ↓
Completed
```

## UI Requirement

Extend the existing `UploadProgress.tsx`; do not replace the upload screen.

Display the stages in order with clear visual states such as:

```text
✓ Resume Upload
● PDF Processing
○ Resume Parsing
○ Embedding Generation
○ MongoDB ingestion
○ Completed
```

Use only progress information that can be legitimately derived from the existing backend/API behaviour. If the current endpoint returns only a final response and does not stream individual backend stage events, do **not** invent fake backend completion events. In that case:

- show a real `Uploading / Processing` state while the request is pending;
- show the backend-confirmed completed stages only when the success response is received;
- keep the stage labels as a user-facing representation of the known ingestion flow.

## Phase 5 — Learner Verification Checkpoint

Run a valid upload and verify:

- [ ] Progress UI is visible before/during submission.
- [ ] Current processing state is visually identifiable.
- [ ] UI does not report `Completed` before the real backend success response.
- [ ] On success, progress reaches Completed.
- [ ] On failure, progress stops and the relevant error state remains visible.
- [ ] Existing Phase 2 upload controls still work.
- [ ] Existing Phase 3 API call still uses `POST /v1/resume/inject`.

### Expected visible result

The learner can explain what stage the ingestion UI represents and can immediately verify the working behaviour in the browser.

---

# PHASE 6 — ingestion Result Screen

## Goal

Show a clear completion/result state after the existing ingestion endpoint reports success.

## Success Information

- Resume uploaded successfully
- Embedding generated successfully
- MongoDB ingestion completed
- Vector search ready

## UI Requirement

After successful ingestion, keep the result within the same ingestion experience. Do not navigate to a different temporary application or delete the upload page.

Recommended visible structure:

```text
Resume ingestion completed

✓ Resume uploaded successfully
✓ Embedding generated successfully
✓ MongoDB ingestion completed
✓ Vector search ready

[ Upload Another Resume ]
```

Only display statements supported by the real successful backend contract. If the current API response does not confirm one of the detailed success items separately, display it as part of the documented completed ingestion flow rather than fabricating a separate backend response field.

## Phase 6 — Learner Verification Checkpoint

Perform a successful PDF upload and verify:

- [ ] Success/result section appears without manual page refresh.
- [ ] No stale error message remains after success.
- [ ] Result screen clearly shows the ingestion completed state.
- [ ] `Upload Another Resume` or equivalent reset action returns to a clean upload state.
- [ ] Resetting the ingestion screen clears frontend ingestion state only.
- [ ] Retrieval/search data and folders are untouched.

### Expected visible result

The learner can complete one real upload and immediately identify that the resume is ready for later retrieval/search.

---

# PHASE 7 — ingestion Validation Handling

## Goal

Add frontend validation while preserving the API integration and all previously working UI behaviour.

| Validation | Message |
|---|---|
| Invalid file | Only PDF allowed |
| Large file | Maximum 5MB allowed |
| Empty upload | Please select a file |

## Validation Behaviour

Validation must happen before unnecessary API submission where possible.

### Invalid file

Select a non-PDF file.

Expected:

```text
Only PDF allowed
```

The API must not be called for this invalid selection.

### Large file

Select a PDF larger than 5MB.

Expected:

```text
Maximum 5MB allowed
```

The API must not be called.

### Empty upload

Click Upload without selecting a file.

Expected:

```text
Please select a file
```

The API must not be called.

## Phase 7 — Learner Verification Checkpoint

Using Browser DevTools → Network, verify all three cases:

- [ ] Non-PDF shows `Only PDF allowed` and makes no ingestion request.
- [ ] PDF > 5MB shows `Maximum 5MB allowed` and makes no ingestion request.
- [ ] Empty submission shows `Please select a file` and makes no ingestion request.
- [ ] A valid PDF still passes validation and continues to the existing Phase 3 API flow.
- [ ] Validation messages clear appropriately when the user corrects the input.

### Expected visible result

The learner can deliberately trigger each validation rule and see exactly why the upload is blocked.

---

# PHASE 8 — ingestion Error Handling

## Goal

Make backend/processing failures visible and recoverable without changing the backend error logic.

## Error States

- PDF extraction failed
- Resume parsing failed
- Embedding generation failed
- MongoDB ingestion failed
- Network error

## Error Handling Rules

- Prefer the real backend error message/code when the current API provides one.
- Map known backend failures to the documented user-facing states above.
- Do not convert every error into a false success.
- Do not clear the selected file unexpectedly unless the user chooses to reset/retry.
- Keep retry behaviour frontend-only; do not duplicate records by silently auto-retrying a completed ingestion.
- A network error must not be shown as a MongoDB or parsing error.

## Browser-Visible Error Behaviour

The existing upload card/result area must show:

```text
Upload failed
<specific error message>

[ Retry ]   [ Choose Another File ]
```

where appropriate.

## Phase 8 — Learner Verification Checkpoint

Use safe test conditions available in the existing environment, for example an invalid backend response or temporarily unavailable backend, and verify:

- [ ] Network/backend failure produces a visible error message.
- [ ] UI exits the loading state after failure.
- [ ] Upload button becomes usable again when retry is allowed.
- [ ] Error does not erase the entire ingestion feature/folder or reset the application project.
- [ ] A subsequent valid upload can still succeed.
- [ ] No retrieval code is touched while handling ingestion errors.

### Expected visible result

The learner can see both successful and unsuccessful ingestion journeys and understands that errors are UI states, not reasons to rebuild the project.

---

# PHASE 9 — ingestion Final Validation

## Goal

Validate that Phases 1–8 work together as one stable frontend feature before beginning retrieval implementation.

## Original Validation Targets

- PDF upload works
- API integration works
- ingestion progress works
- Resume searchable after ingestion

## Full Phase 9 Verification Flow

Run the existing backend and frontend, then execute this sequence:

| Step | Action | Expected Result |
|---|---|---|
| 1 | Run `npm run dev` | Existing RecruitBot frontend starts successfully |
| 2 | Open ingestion UI | Resume upload screen is visible |
| 3 | Try empty upload | `Please select a file` |
| 4 | Try non-PDF | `Only PDF allowed` |
| 5 | Try PDF > 5MB | `Maximum 5MB allowed` |
| 6 | Select valid PDF | File/ready state visible |
| 7 | Click Upload | Real `POST /v1/resume/inject` request sent |
| 8 | Observe processing | Loading/progress UI visible |
| 9 | Backend succeeds | Completed/result UI visible |
| 10 | Verify persistence | Resume is stored by the existing backend/MongoDB flow |
| 11 | Verify search readiness | The ingested resume is available to the existing retrieval/search backend flow |

> At this point retrieval **frontend** phases have not yet been changed or rebuilt. "Resume searchable after ingestion" means the existing backend retrieval/search flow can find the newly ingested resume when tested through the already available backend/API mechanism. Do not prematurely rewrite retrieval frontend logic inside Phase 9.

## Phase 9 — Final Learner Checkpoint

Before continuing to the existing retrieval section, confirm:

- [ ] `npm run dev` still starts the same frontend project.
- [ ] ingestion UI remains visible and functional.
- [ ] Valid upload reaches the real backend.
- [ ] Frontend validation blocks invalid requests correctly.
- [ ] Success and error states are both visible.
- [ ] Browser console has no blocking error.
- [ ] `src/features/ingestion/` still exists with all completed code.
- [ ] No ingestion file is scheduled for deletion by retrieval setup.
- [ ] The project is committed/checkpointed before Phase 10 work begins.

---

# MANDATORY INGESTION → RETRIEVAL PRESERVATION GUARD

This guard fixes the integration risk where the completed ingestion feature can disappear when the later retrieval setup starts.

## Why this guard is required

The existing retrieval instructions begin with a project bootstrap step (`npm create vite ...`) in Phase 10. By the time Phase 10 is reached, however, the frontend project has already been created and used by ingestion Phases 1–9.

Therefore **Phase 10 must be applied to the existing project non-destructively**.

## Required behaviour when starting Phase 10

Before executing any Phase 10 command:

1. Confirm the current working directory contains the existing frontend `package.json`.
2. Confirm `src/features/ingestion/` exists.
3. Create a commit/checkpoint of the working ingestion frontend.
4. **Do not run `npm create vite@latest recruitbot-web -- --template react-ts` if `recruitbot-web` already exists.**
5. Treat Phase 10's project creation command as "already satisfied" and continue with missing dependency/configuration tasks only.
6. Never delete, replace, or regenerate the whole `src/` directory.
7. When Phase 10 says "set up folder structure", **merge the retrieval folders into the existing structure**. Do not use the retrieval tree as a delete-and-recreate template.
8. If a shared file such as `App.tsx`, `main.tsx`, `package.json`, `vite.config.ts`, or global CSS already exists, **merge the retrieval requirement into that file** and preserve the working ingestion wiring.
9. Keep ingestion-specific state separate from retrieval/search state.
10. Keep the ingestion API endpoint and retrieval API endpoints independent; adding retrieval must not rewrite `POST /v1/resume/inject`.

## Required route/integration interpretation

The later retrieval instructions can continue to use `/` for `ChatPage` as written. If the ingestion page has its own route or navigation entry by that stage, preserve it. **Do not make the ingestion source disappear just to satisfy the retrieval statement that ChatPage is at `/`.**

A safe integrated target can be:

```text
/            → Retrieval / ChatPage
/ingestion   → Resume ingestion page
```

If the project uses another already-working navigation pattern, preserve that pattern instead of forcing a route rewrite.

## Mandatory file-preservation check after every retrieval phase

After each later retrieval phase, verify:

```bash
# Conceptual verification — use the equivalent command for the environment
ls src/features/ingestion
```

Expected: the completed ingestion folders/files are still present.

Also run:

```bash
npm run dev
```

and confirm the application still starts without losing the ingestion feature.

> **Important:** The retrieval content below is preserved exactly from the supplied document. The guard above controls **how it is applied to the already-existing ingestion codebase**; it does not change the retrieval requirements themselves.

---

# RecruitBot — Frontend Web Application Instructions

## Project Overview

Build a **modern, recruiter-focused web application** that enables users to:
- Search and discover candidates using three search modes (Vector, BM25, Hybrid)
- Interact with a conversational chat-style UI to query the resume database
- View ranked candidate cards with relevance scores
- Explore detailed candidate profiles via an interactive modal
- Configure hybrid search weights in real-time for fine-tuned results

**Target Users**: Recruiters, Hiring Managers, Talent Acquisition Teams, HR Business Partners

**Design Philosophy**: Dark-themed, modern chat UI, responsive, accessible (WCAG 2.1 AA), fast and interactive

---

## Current State (Vanilla Frontend)

The existing frontend lives in `public/` as three plain files:

| File | Purpose |
|------|---------|
| `public/index.html` | Static HTML shell |
| `public/styles.css` | ~1000 lines of hand-written CSS |
| `public/script.js` | ~640 lines of vanilla JavaScript |

**Backend API Endpoints consumed by the frontend**:

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/search/resumes` | POST | Execute search (vector / bm25 / hybrid) |
| `/candidate/:id` | GET | Fetch full candidate profile for modal |

---

## Technology Stack

### Core Framework
- **Build Tool**: Vite 5.x (fast HMR, optimized builds)
- **Framework**: React 18 + TypeScript
- **Routing**: React Router v6
- **State Management**: Zustand (lightweight, TypeScript-first)

### UI/UX Libraries
- **Component Library**: Shadcn/ui (TailwindCSS-based, accessible)
- **Styling**: TailwindCSS 3.x (utility-first, mobile-first)
- **Icons**: Lucide React (clean, consistent icon set)
- **Animations**: Framer Motion (smooth transitions and chat animations)

### Data & API
- **HTTP Client**: Axios with interceptors
- **Form Handling**: React Hook Form + Zod validation
- **Markdown / Code Display**: react-syntax-highlighter (for candidate content)

### Developer Tools
- **Linting**: ESLint + Prettier
- **Type Safety**: TypeScript strict mode
- **Testing**: Vitest + React Testing Library
- **Deployment**: Vercel (CI/CD, preview URLs)

---

## Project Structure

```
recruitbot-web/
├── public/
│   ├── favicon.ico
│   └── logo.svg
├── src/
│   ├── main.tsx                          # Entry point
│   ├── App.tsx                           # Root component with router
│   ├── config/
│   │   └── api.config.ts                 # API base URL, timeout, env vars
│   │
│   ├── lib/
│   │   ├── api/
│   │   │   ├── client.ts                 # Axios instance with interceptors
│   │   │   ├── search.api.ts             # /search/resumes API calls
│   │   │   └── candidate.api.ts          # /candidate/:id API calls
│   │   ├── stores/
│   │   │   ├── chat.store.ts             # Chat messages state
│   │   │   ├── search.store.ts           # Search mode, weights, results
│   │   │   └── ui.store.ts               # Loading, modal, toast state
│   │   └── utils/
│   │       ├── formatters.ts             # Score formatters, date, duration
│   │       ├── sanitize.ts               # escapeHtml / XSS prevention
│   │       └── constants.ts              # Search modes, score colours, etc.
│   │
│   ├── hooks/
│   │   ├── use-search.ts                 # Search submission + result state
│   │   ├── use-chat.ts                   # Chat message management
│   │   ├── use-candidate-modal.ts        # Modal open/close + fetch
│   │   ├── use-hybrid-weights.ts         # Slider sync logic
│   │   └── use-mobile.ts                 # Mobile breakpoint detection
│   │
│   ├── components/
│   │   ├── ui/                           # Shadcn/ui primitives
│   │   │   ├── button.tsx
│   │   │   ├── input.tsx
│   │   │   ├── card.tsx
│   │   │   ├── badge.tsx
│   │   │   ├── dialog.tsx
│   │   │   ├── select.tsx
│   │   │   ├── slider.tsx
│   │   │   ├── textarea.tsx
│   │   │   └── tooltip.tsx
│   │   ├── layout/
│   │   │   ├── AppShell.tsx              # Outer flex container (sidebar + main)
│   │   │   ├── Sidebar.tsx               # Left sidebar with all controls
│   │   │   └── MobileDrawer.tsx          # Slide-out sidebar for mobile
│   │   ├── common/
│   │   │   ├── BrandAvatar.tsx           # RecruitBot SVG logo
│   │   │   ├── StatusDot.tsx             # Pulsing online indicator
│   │   │   ├── LoadingDots.tsx           # Three-dot typing animation
│   │   │   ├── Toast.tsx                 # Error/info toast notification
│   │   │   └── EmptyState.tsx            # No results illustration
│   │   └── features/
│   │       ├── sidebar/
│   │       │   ├── SearchModeNav.tsx     # Vector / BM25 / Hybrid buttons
│   │       │   ├── HybridWeightPanel.tsx # Sliders + preset pills
│   │       │   ├── ResultsLimitSelect.tsx# Top N results selector
│   │       │   └── ClearChatButton.tsx   # Clear thread button
│   │       ├── chat/
│   │       │   ├── ChatTopbar.tsx        # Name, mode badge, status
│   │       │   ├── ChatMessages.tsx      # Scrollable message thread
│   │       │   ├── UserBubble.tsx        # User query bubble
│   │       │   ├── BotBubble.tsx         # Bot response bubble wrapper
│   │       │   ├── WelcomeMessage.tsx    # Intro message on first load
│   │       │   ├── SuggestionChips.tsx   # Pre-canned query chips
│   │       │   └── ChatInputBar.tsx      # Textarea + send button
│   │       ├── results/
│   │       │   ├── ResultsList.tsx       # Grid/list of result cards
│   │       │   ├── ResultCard.tsx        # Single candidate result card
│   │       │   ├── ResultSummary.tsx     # Count + mode + duration header
│   │       │   ├── RankBadge.tsx         # #1, #2, #3 rank indicator
│   │       │   └── ScorePill.tsx         # Coloured score chip
│   │       └── candidate/
│   │           ├── CandidateModal.tsx    # Full-screen profile modal
│   │           ├── ModalHeader.tsx       # Name, title, close button
│   │           ├── ContactSection.tsx    # Email, phone, location
│   │           ├── SkillsSection.tsx     # Skill chips cloud
│   │           ├── ExperienceSection.tsx # Job timeline
│   │           ├── EducationSection.tsx  # Degree, institution
│   │           ├── ProjectsSection.tsx   # Projects list
│   │           └── CertificationsSection.tsx
│   │
│   ├── pages/
│   │   └── ChatPage.tsx                  # Single-page chat interface
│   │
│   └── types/
│       ├── search.types.ts               # SearchRequest, SearchResult, SearchMode
│       ├── candidate.types.ts            # CandidateProfile, Experience, Education
│       ├── chat.types.ts                 # Message, MessageType
│       └── api.types.ts                  # ApiResponse, ApiError
│
├── .env.development
├── .env.production
├── package.json
├── tsconfig.json
├── vite.config.ts
├── tailwind.config.js
├── postcss.config.js
└── README.md
```

---

## Development Phases

---

### Phase 10: Retrieval Frontend Integration & Core Infrastructure

**Objective**: Bootstrap the React + TypeScript project with all dependencies, config files, and the base layout shell.

#### Tasks

1. Initialise Vite + React + TypeScript project
2. Install all dependencies (see commands below)
3. Configure TailwindCSS with the RecruitBot dark design tokens
4. Initialise Shadcn/ui components (button, badge, slider, dialog, select, textarea)
5. Set up folder structure as defined above
6. Configure Axios API client with interceptors
7. Create skeleton Zustand stores
8. Build `AppShell` layout (sidebar + main columns)
9. Configure React Router v6 (single route: `/`)
10. Set up environment variable handling
11. Configure ESLint + Prettier

#### Commands

```bash
# Create project
npm create vite@latest recruitbot-web -- --template react-ts
cd recruitbot-web

# Core dependencies
npm install
npm install react-router-dom zustand axios
npm install react-hook-form zod @hookform/resolvers
npm install lucide-react framer-motion
npm install react-hot-toast

# Dev dependencies
npm install -D tailwindcss postcss autoprefixer
npm install -D @types/node
npm install -D eslint prettier eslint-config-prettier

# Initialise Tailwind
npx tailwindcss init -p

# Add Shadcn/ui
npx shadcn-ui@latest init

# Add required Shadcn components
npx shadcn-ui@latest add button badge dialog select slider textarea card tooltip
```

#### Configuration Files

**vite.config.ts**:
```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/search': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/candidate': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
```

**tailwind.config.js** (RecruitBot dark theme tokens):
```javascript
/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['class'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // RecruitBot brand
        primary: '#6366f1',
        accent: '#ec4899',
        // Backgrounds
        'bg-base': '#0f0f13',
        'bg-surface': '#18181f',
        'bg-card': '#1e1e28',
        // Text
        'text-primary': '#f1f1f5',
        'text-muted': '#8b8ba0',
        // Search mode scores
        'score-vector': '#818cf8',
        'score-bm25': '#f472b6',
        'score-hybrid': '#34d399',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      keyframes: {
        pulse: { '0%, 100%': { opacity: 1 }, '50%': { opacity: 0.4 } },
        bounce: { '0%, 100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-6px)' } },
        shimmer: { '0%': { backgroundPosition: '-200%' }, '100%': { backgroundPosition: '200%' } },
      },
      animation: {
        'status-pulse': 'pulse 2s ease-in-out infinite',
        'dot-bounce': 'bounce 0.6s ease-in-out infinite',
        shimmer: 'shimmer 1.5s infinite linear',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
```

**.env.development**:
```
VITE_API_BASE_URL=http://localhost:3000
VITE_APP_NAME=RecruitBot
VITE_ENABLE_MOCK=false
```

**.env.production**:
```
VITE_API_BASE_URL=https://your-backend-domain.com
VITE_APP_NAME=RecruitBot
VITE_ENABLE_MOCK=false
```

#### API Client (src/lib/api/client.ts)
```typescript
import axios, { AxiosInstance, AxiosError } from 'axios';
import toast from 'react-hot-toast';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// Request interceptor
apiClient.interceptors.request.use(
  (config) => {
    config.headers['X-Request-ID'] = crypto.randomUUID();
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    if (error.response) {
      const status = error.response.status;
      const message = (error.response.data as any)?.error || 'An error occurred';
      if (status === 404) toast.error(`Not found: ${message}`);
      else if (status === 500) toast.error('Server error. Please try again later.');
      else toast.error(message);
    } else if (error.request) {
      toast.error('Network error. Check your connection.');
    }
    return Promise.reject(error);
  }
);

export default apiClient;
```

#### Zustand Store Skeletons

**src/lib/stores/search.store.ts**:
```typescript
import { create } from 'zustand';
import { SearchMode, SearchResult } from '@/types/search.types';

interface SearchState {
  searchType: SearchMode;
  bm25Weight: number;
  vectorWeight: number;
  topK: number;
  results: SearchResult[];
  isSearching: boolean;
  lastQuery: string;
  setSearchType: (mode: SearchMode) => void;
  setWeights: (bm25: number, vector: number) => void;
  setTopK: (k: number) => void;
  setResults: (results: SearchResult[], query: string) => void;
  setSearching: (v: boolean) => void;
}

export const useSearchStore = create<SearchState>((set) => ({
  searchType: 'vector',
  bm25Weight: 50,
  vectorWeight: 50,
  topK: 5,
  results: [],
  isSearching: false,
  lastQuery: '',
  setSearchType: (mode) => set({ searchType: mode }),
  setWeights: (bm25, vector) => set({ bm25Weight: bm25, vectorWeight: vector }),
  setTopK: (k) => set({ topK: k }),
  setResults: (results, query) => set({ results, lastQuery: query }),
  setSearching: (v) => set({ isSearching: v }),
}));
```

#### Deliverables
- ✅ Running Vite dev server on port 5173
- ✅ AppShell layout (sidebar 260 px + full-height chat main)
- ✅ React Router configured (ChatPage at `/`)
- ✅ Axios client with interceptors
- ✅ Zustand store skeletons (chat, search, ui)
- ✅ TailwindCSS with RecruitBot dark tokens
- ✅ Shadcn/ui primitives installed

---

### Phase 11: Sidebar Module

**Objective**: Build the full left sidebar with brand, search mode switching, hybrid weight controls, results limit, and clear button.

#### Components to Build

1. **BrandAvatar.tsx**
   - Inline SVG circle avatar with indigo → pink gradient
   - Brand name "RecruitBot" + "Online" status
   - `StatusDot.tsx` — 6 px green dot with `animate-status-pulse`

2. **SearchModeNav.tsx**
   - Three `<button>` cards: Vector Search | BM25 Keyword | Hybrid
   - Each button: SVG icon + mode name + mode description + checkmark (shown when active)
   - Click handler calls `setSearchType()` from search store
   - Active button: indigo tinted background + border
   - Props: `activeMode`, `onChange`

3. **HybridWeightPanel.tsx** (hidden unless mode === `'hybrid'`)
   - Section title "Search Weights"
   - Two rows: BM25 slider + Vector slider (Shadcn `<Slider>`)
   - Sliders linked: `vectorWeight = 100 - bm25Weight` (complementary)
   - Live percentage displays: "50%"
   - Three preset pills: 50/50 | 70/30 | 30/70
   - Uses `use-hybrid-weights.ts` hook for sync logic
   - Animated: `AnimatePresence` + `motion.div` slide-down when hybrid selected

4. **ResultsLimitSelect.tsx**
   - Label "Show top" + Shadcn `<Select>` with options 3, 5 (default), 10, 20 + "results"
   - Updates `topK` in search store

5. **ClearChatButton.tsx**
   - Full-width button with ✕ icon
   - Calls `clearMessages()` from chat store + re-renders welcome message

6. **Sidebar.tsx** (composes all above)
   - Fixed 260 px width, `overflow-y: auto`
   - Order from top: Brand → Section label → SearchModeNav → HybridWeightPanel → Section label → ResultsLimitSelect → ClearChatButton → Footer

**Sidebar.tsx skeleton**:
```tsx
export function Sidebar() {
  const { searchType, setSearchType } = useSearchStore();
  
  return (
    <aside className="w-[260px] shrink-0 bg-bg-surface border-r border-white/[0.07] flex flex-col p-5 gap-4 overflow-y-auto">
      <BrandAvatar />
      <SectionLabel>Search Mode</SectionLabel>
      <SearchModeNav activeMode={searchType} onChange={setSearchType} />
      <AnimatePresence>
        {searchType === 'hybrid' && <HybridWeightPanel />}
      </AnimatePresence>
      <SectionLabel className="mt-auto">Results limit</SectionLabel>
      <ResultsLimitSelect />
      <ClearChatButton />
      <footer className="text-xs text-text-muted pt-2">RecruitBot v2.0</footer>
    </aside>
  );
}
```

#### Custom Hook (src/hooks/use-hybrid-weights.ts)
```typescript
export function useHybridWeights() {
  const { bm25Weight, vectorWeight, setWeights } = useSearchStore();
  
  function handleBm25Change(value: number) {
    setWeights(value, 100 - value);
  }
  
  function handleVectorChange(value: number) {
    setWeights(100 - value, value);
  }
  
  function applyPreset(bm25: number, vector: number) {
    setWeights(bm25, vector);
  }
  
  return { bm25Weight, vectorWeight, handleBm25Change, handleVectorChange, applyPreset };
}
```

#### Deliverables
- ✅ Brand avatar with pulsing status dot
- ✅ Search mode buttons with active state
- ✅ Hybrid weight panel animates in/out
- ✅ Sliders are complementary (sum to 100)
- ✅ Preset pills set both sliders atomically
- ✅ Results limit select wired to store
- ✅ Clear chat button wired to chat store

---

### Phase 12: Chat Interface Module

**Objective**: Build the chat topbar, scrollable message thread, suggestion chips, welcome message, and the input bar.

#### Components to Build

1. **ChatTopbar.tsx**
   - Left: Mini avatar + "RecruitBot" name + mode sub-label (e.g. "Vector Search · Semantic similarity")
   - Right: Mode badge pill — colour changes with active mode:
     - Vector → indigo (`bg-score-vector/20 text-score-vector`)
     - BM25 → pink (`bg-score-bm25/20 text-score-bm25`)
     - Hybrid → green (`bg-score-hybrid/20 text-score-hybrid`)
   - Mode label updates reactively from search store

2. **WelcomeMessage.tsx**
   - Bot bubble shown on first load (or after clear)
   - Content: greeting + explanation of three modes with icons
   - Rendered as a `BotBubble` with no timestamp

3. **SuggestionChips.tsx**
   - Visible only when message thread is empty (before first search)
   - Four preset chips:
     - 🔍 Selenium QA 3 yrs → `"Selenium automation engineer 3 years"`
     - 🐍 Python ML dev → `"Python developer with machine learning"`
     - ☁️ Java AWS backend → `"Java backend developer AWS cloud"`
     - ⚡ Lead QA Cypress → `"Lead QA engineer with Cypress and CI/CD"`
   - Click: ingest query into input, auto-submit

4. **UserBubble.tsx**
   - Right-aligned message bubble
   - Gradient background (indigo → pink from CSS vars)
   - Timestamp (formatted as `HH:mm`)
   - Framer Motion: slide in from right

5. **BotBubble.tsx**
   - Left-aligned message bubble
   - `bg-bg-card` background
   - Accepts `children` (plain text OR ResultsList component)
   - Framer Motion: slide in from left

6. **ChatMessages.tsx**
   - `flex-1 overflow-y-auto` scroll container
   - List of `UserBubble` and `BotBubble` messages from chat store
   - Auto-scrolls to bottom on new message using `useEffect` + `scrollIntoView`
   - Renders `LoadingDots` (typing indicator) while `isSearching === true`

7. **ChatInputBar.tsx**
   - `<textarea>` that auto-resizes (1 → max 6 lines) using `onInput` height reset
   - Send button: disabled when empty or `isSearching`
   - Keyboard: `Enter` → submit, `Shift+Enter` → newline
   - Input hint: "Press Enter to search · Shift+Enter for new line"

8. **LoadingDots.tsx**
   - Three `<span>` dots with staggered `animate-dot-bounce`
   - Shown inside a `BotBubble` while search is in progress

**Chat store (src/lib/stores/chat.store.ts)**:
```typescript
import { create } from 'zustand';
import { Message } from '@/types/chat.types';

interface ChatState {
  messages: Message[];
  addUserMessage: (text: string) => void;
  addBotMessage: (content: React.ReactNode) => void;
  clearMessages: () => void;
}

export const useChatStore = create<ChatState>((set) => ({
  messages: [],
  addUserMessage: (text) =>
    set((s) => ({
      messages: [...s.messages, { id: crypto.randomUUID(), type: 'user', text, timestamp: new Date() }],
    })),
  addBotMessage: (content) =>
    set((s) => ({
      messages: [...s.messages, { id: crypto.randomUUID(), type: 'bot', content, timestamp: new Date() }],
    })),
  clearMessages: () => set({ messages: [] }),
}));
```

#### Deliverables
- ✅ Topbar mode badge updates reactively
- ✅ Welcome message renders on first load / after clear
- ✅ Suggestion chips auto-submit query
- ✅ User/bot bubbles animate in with Framer Motion
- ✅ Textarea auto-resizes to content
- ✅ Enter to submit, Shift+Enter for newline
- ✅ Loading typing dots display during search
- ✅ Auto-scroll to latest message

---

### Phase 13: Search & Results Module

**Objective**: Wire up the search API call, build result cards, and render ranked results inside bot bubbles.

#### Components to Build

1. **ResultSummary.tsx**
   - Displays: "Found **5** candidates · Vector Search · 243 ms"
   - Mode badge (coloured per search type)
   - Duration in ms formatted neatly

2. **RankBadge.tsx**
   - Circle chip: `#1`, `#2`, `#3`, etc.
   - Gradient fill for top 3, muted for rest

3. **ScorePill.tsx**
   - Shows score value + label (Similarity / BM25 Score / Hybrid)
   - Colour: `text-score-vector` | `text-score-bm25` | `text-score-hybrid`
   - Props: `score: number`, `searchType: SearchMode`

4. **ResultCard.tsx**
   - Clickable card — triggers `openCandidateModal(candidateId)` from `use-candidate-modal`
   - Layout:
     - Top row: `RankBadge` + candidate name + `ScorePill`
     - Second row: experience years chip + email + phone (if available)
     - Bottom: content snippet (first 200 chars, truncated, HTML-escaped)
   - Hover: subtle box-shadow lift + border colour tint
   - Framer Motion: staggered `initial={{ opacity: 0, y: 10 }}` → `animate={{ opacity: 1, y: 0 }}`
   - Stagger delay: `index * 0.06s`

5. **ResultsList.tsx**
   - Renders `ResultSummary` + a vertical list of `ResultCard` components
   - "No candidates found" `EmptyState` if results array is empty
   - Props: `results: SearchResult[]`, `searchType: SearchMode`, `duration: number`, `query: string`

6. **EmptyState.tsx**
   - Icon + heading + sub-text
   - Used when no results returned

#### API Integration (src/lib/api/search.api.ts)
```typescript
import apiClient from './client';
import { SearchRequest, SearchResponse } from '@/types/search.types';

export const searchApi = {
  async searchResumes(params: SearchRequest): Promise<SearchResponse> {
    const response = await apiClient.post('/search/resumes', params);
    return response.data;
  },
};
```

#### Custom Hook (src/hooks/use-search.ts)
```typescript
export function useSearch() {
  const { searchType, bm25Weight, vectorWeight, topK, setSearching } = useSearchStore();
  const { addUserMessage, addBotMessage } = useChatStore();
  
  async function submitQuery(query: string) {
    if (!query.trim()) return;
    
    addUserMessage(query);
    setSearching(true);
    
    try {
      const data = await searchApi.searchResumes({
        query: query.trim(),
        searchType: searchType === 'bm25' ? 'keyword' : searchType,  // API expects 'keyword'
        topK,
        bm25Weight: bm25Weight / 100,
        vectorWeight: vectorWeight / 100,
      });
      
      addBotMessage(
        <ResultsList
          results={data.results}
          searchType={searchType}
          duration={data.duration}
          query={data.query}
        />
      );
    } catch (err) {
      addBotMessage(<p className="text-red-400">Search failed. Please try again.</p>);
    } finally {
      setSearching(false);
    }
  }
  
  return { submitQuery };
}
```

#### Type Definitions (src/types/search.types.ts)
```typescript
export type SearchMode = 'vector' | 'bm25' | 'hybrid';

export interface SearchRequest {
  query: string;
  searchType: 'vector' | 'keyword' | 'hybrid';
  topK: number;
  bm25Weight?: number;
  vectorWeight?: number;
}

export interface SearchResult {
  candidateId: string;
  name: string;
  email?: string;
  phoneNumber?: string;
  score: number;
  experienceYears?: number;
  content: string;
}

export interface SearchResponse {
  query: string;
  searchType: string;
  topK: number;
  resultCount: number;
  duration: number;
  results: SearchResult[];
  metadata?: Record<string, any>;
}
```

#### Deliverables
- ✅ Search API call wired to search store
- ✅ Result cards render inside bot bubbles
- ✅ Score pills colour by search type
- ✅ Rank badges for all results
- ✅ Card click opens candidate modal
- ✅ Empty state when no results
- ✅ Staggered card entrance animation
- ✅ Search type mapped correctly (bm25 → keyword for API)

---

### Phase 14: Candidate Profile Modal

**Objective**: Build the full candidate profile modal that fetches and displays a complete candidate record.

#### Components to Build

1. **ModalHeader.tsx**
   - Candidate name (`<h2>`)
   - Meta span: job title + company
   - Close button (✕) — top-right
   - Sticky position inside modal

2. **ContactSection.tsx**
   - Email with mail icon
   - Phone with phone icon
   - Location with map-pin icon
   - Only render rows where data exists

3. **SkillsSection.tsx**
   - Section label "Skills"
   - Flex-wrap cloud of `<span>` skill chips
   - Each chip: `bg-indigo-500/10 text-indigo-300 px-2 py-1 rounded text-xs`

4. **ExperienceSection.tsx**
   - Section label "Experience"
   - Ordered list: company name + title + duration + description paragraph
   - Left border timeline decoration

5. **EducationSection.tsx**
   - Section label "Education"
   - Degree name + institution + year (if available)

6. **ProjectsSection.tsx**
   - Section label "Projects" (hidden if empty array)
   - Each project: bold title + description

7. **CertificationsSection.tsx**
   - Section label "Certifications" (hidden if empty array)
   - Each cert: cert name as a badge or list item

8. **CandidateModal.tsx** (composes all above)
   - Fixed fullscreen overlay — `backdrop-blur-md bg-black/50`
   - Centred `<div>` modal card — max 640 px wide, max 88 vh tall, `overflow-y: auto`
   - Loading skeleton while `GET /candidate/:id` is in flight
   - All text ingested from API must be rendered safely (use `textContent` or DOMPurify)
   - Close on: close button click, overlay click, `Escape` key
   - Focus trap inside modal (accessibility)

#### API Integration (src/lib/api/candidate.api.ts)
```typescript
import apiClient from './client';
import { CandidateProfile } from '@/types/candidate.types';

export const candidateApi = {
  async getCandidate(id: string): Promise<CandidateProfile> {
    const response = await apiClient.get(`/candidate/${id}`);
    return response.data;
  },
};
```

#### Custom Hook (src/hooks/use-candidate-modal.ts)
```typescript
import { useState } from 'react';
import { candidateApi } from '@/lib/api/candidate.api';
import { CandidateProfile } from '@/types/candidate.types';
import toast from 'react-hot-toast';

export function useCandidateModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [candidate, setCandidate] = useState<CandidateProfile | null>(null);
  const [loading, setLoading] = useState(false);
  
  async function openCandidateModal(id: string) {
    setIsOpen(true);
    setLoading(true);
    try {
      const data = await candidateApi.getCandidate(id);
      setCandidate(data);
    } catch {
      toast.error('Failed to load candidate profile.');
      setIsOpen(false);
    } finally {
      setLoading(false);
    }
  }
  
  function closeModal() {
    setIsOpen(false);
    setCandidate(null);
  }
  
  return { isOpen, candidate, loading, openCandidateModal, closeModal };
}
```

#### Type Definitions (src/types/candidate.types.ts)
```typescript
export interface Experience {
  company: string;
  title: string;
  duration?: string;
  description?: string;
}

export interface Education {
  degree: string;
  institution: string;
  year?: string;
}

export interface CandidateProfile {
  _id: string;
  name: string;
  email?: string;
  phoneNumber?: string;
  location?: string;
  title?: string;
  company?: string;
  education?: Education[];
  experience?: Experience[];
  skills?: string[];
  projects?: { title: string; description: string }[];
  certifications?: string[];
  text?: string;
  processedAt?: string;
}
```

#### Deliverables
- ✅ Modal opens with loading skeleton
- ✅ All candidate sections rendered (contact, skills, experience, education, projects, certs)
- ✅ Empty sections hidden gracefully
- ✅ Close on button, overlay click, and Escape key
- ✅ Focus trap for accessibility
- ✅ Framer Motion enter/exit animation (`scale` + `opacity`)

---

### Phase 15: Layout Integration & Full Page Assembly

**Objective**: Compose all modules into the single `ChatPage`, wire all state, and verify end-to-end flow.

#### Tasks

1. **ChatPage.tsx** — compose `AppShell` → `Sidebar` + `ChatMain`
   ```tsx
   export function ChatPage() {
     return (
       <AppShell>
         <Sidebar />
         <ChatMain />
       </AppShell>
     );
   }
   ```

2. **ChatMain.tsx** — compose `ChatTopbar` + `ChatMessages` + `SuggestionChips` + `ChatInputBar`
   - Show `SuggestionChips` only when `messages.length === 0 || allMessagesAreWelcome`
   - Pass `submitQuery` from `use-search` hook to both `SuggestionChips` and `ChatInputBar`

3. **App.tsx** — set up router and toast provider
   ```tsx
   import { Toaster } from 'react-hot-toast';
   import { BrowserRouter, Routes, Route } from 'react-router-dom';
   import { ChatPage } from './pages/ChatPage';
   
   export default function App() {
     return (
       <BrowserRouter>
         <Toaster position="bottom-right" toastOptions={{ style: { background: '#1e1e28', color: '#f1f1f5' } }} />
         <Routes>
           <Route path="/" element={<ChatPage />} />
         </Routes>
       </BrowserRouter>
     );
   }
   ```

4. **Global CSS** (`src/index.css`) — import Inter font + Tailwind directives:
   ```css
   @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
   @tailwind base;
   @tailwind components;
   @tailwind utilities;
   
   html, body, #root {
     height: 100%;
     overflow: hidden;
     background-color: #0f0f13;
     color: #f1f1f5;
   }
   ```

#### End-to-End Flow Verification

| Step | Action | Expected Result |
|------|--------|----------------|
| 1 | Open app | Welcome message + suggestion chips visible |
| 2 | Click suggestion chip | Query auto-fills, search fires |
| 3 | Results render | Bot bubble with summary header + ranked cards |
| 4 | Switch to BM25 mode | Badge updates to pink "BM25" |
| 5 | Search again | Cards show pink score pills |
| 6 | Switch to Hybrid | Weight panel animates in |
| 7 | Adjust sliders | Percentages update, sliders stay complementary |
| 8 | Click a result card | Modal opens with full profile |
| 9 | Press Escape | Modal closes |
| 10 | Click "Clear chat" | Thread resets, welcome message reappears |

#### Deliverables
- ✅ All modules composed into single ChatPage
- ✅ Full search → results → modal flow working
- ✅ Search mode switching reactive across sidebar + topbar
- ✅ Hybrid weight panel in sync with sliders
- ✅ Toast provider configured
- ✅ No console errors

---
## Design System

### Colour Palette

| Token | Hex | Usage |
|-------|-----|-------|
| `--primary` | `#6366f1` | Active states, brand, send button |
| `--accent` | `#ec4899` | Brand secondary, gradient end |
| `--bg-base` | `#0f0f13` | Page background |
| `--bg-surface` | `#18181f` | Sidebar, modal backdrop card |
| `--bg-card` | `#1e1e28` | Message bubbles, result cards |
| `--text-primary` | `#f1f1f5` | Main text |
| `--text-muted` | `#8b8ba0` | Labels, hints, secondary text |
| `--score-vector` | `#818cf8` | Vector search score pill |
| `--score-bm25` | `#f472b6` | BM25 search score pill |
| `--score-hybrid` | `#34d399` | Hybrid search score pill |
| `--border` | `rgba(255,255,255,0.07)` | Card and panel borders |

### Typography

| Role | Class | Size |
|------|-------|------|
| Candidate name | `text-base font-semibold` | 16 px |
| Section label | `text-xs font-medium uppercase tracking-widest` | 12 px |
| Mode name | `text-sm font-medium` | 14 px |
| Mode description | `text-xs text-text-muted` | 12 px |
| Score value | `text-sm font-semibold` | 14 px |
| Snippet text | `text-xs text-text-muted` | 12 px |
| Input placeholder | `text-sm text-text-muted` | 14 px |

### Component Spacing
- Sidebar padding: `p-5` (20 px)
- Card padding: `p-4` (16 px)
- Gap between cards: `gap-3` (12 px)
- Section gap: `gap-4` (16 px)
- Modal padding: `p-6` (24 px)

### State Colours

| State | Class |
|-------|-------|
| Mode button active | `bg-indigo-500/12 border-indigo-400/30` |
| Send button enabled | `bg-gradient-to-r from-primary to-accent` |
| Send button disabled | `opacity-40 cursor-not-allowed` |
| Card hover | `hover:shadow-lg hover:border-white/[0.12]` |
| Score — Vector | `text-score-vector bg-score-vector/10` |
| Score — BM25 | `text-score-bm25 bg-score-bm25/10` |
| Score — Hybrid | `text-score-hybrid bg-score-hybrid/10` |

---

## API Reference (Backend Endpoints)

### POST /search/resumes

**Request**:
```json
{
  "query": "Python developer with machine learning",
  "searchType": "vector",
  "topK": 5,
  "bm25Weight": 0.5,
  "vectorWeight": 0.5
}
```
> Note: `searchType` accepts `"vector"`, `"keyword"` (not `"bm25"`), `"hybrid"`

**Response**:
```json
{
  "query": "Python developer with machine learning",
  "searchType": "vector",
  "topK": 5,
  "resultCount": 5,
  "duration": 243,
  "results": [
    {
      "candidateId": "abc123",
      "name": "Jane Doe",
      "email": "jane@example.com",
      "phoneNumber": "+1-555-123-4567",
      "score": 0.92,
      "experienceYears": 5,
      "content": "Experienced Python developer with expertise in..."
    }
  ]
}
```

### GET /candidate/:id

**Response**:
```json
{
  "_id": "abc123",
  "name": "Jane Doe",
  "email": "jane@example.com",
  "phoneNumber": "+1-555-123-4567",
  "location": "San Francisco, CA",
  "title": "Senior Software Engineer",
  "company": "TechCorp",
  "skills": ["Python", "TensorFlow", "AWS", "Docker"],
  "experience": [
    { "company": "TechCorp", "title": "Senior SWE", "duration": "2021-Present", "description": "..." }
  ],
  "education": [
    { "degree": "B.S. Computer Science", "institution": "UC Berkeley", "year": "2018" }
  ],
  "projects": [],
  "certifications": ["AWS Certified Solutions Architect"],
  "processedAt": "2025-01-15T10:30:00Z"
}
```

---

## Testing Strategy

### Unit Tests

**Search store**:
```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { useSearchStore } from '@/lib/stores/search.store';

describe('searchStore', () => {
  beforeEach(() => useSearchStore.getState().setSearchType('vector'));
  
  it('sets search type', () => {
    useSearchStore.getState().setSearchType('hybrid');
    expect(useSearchStore.getState().searchType).toBe('hybrid');
  });
  
  it('updates weights', () => {
    useSearchStore.getState().setWeights(70, 30);
    expect(useSearchStore.getState().bm25Weight).toBe(70);
    expect(useSearchStore.getState().vectorWeight).toBe(30);
  });
});
```

**ResultCard component**:
```typescript
import { render, screen, fireEvent } from '@testing-library/react';
import { ResultCard } from '@/components/features/results/ResultCard';

const mockResult = {
  candidateId: 'c1',
  name: 'Jane Doe',
  email: 'jane@example.com',
  score: 0.92,
  experienceYears: 5,
  content: 'Experienced Python developer…',
};

describe('ResultCard', () => {
  it('renders candidate name and score', () => {
    render(<ResultCard result={mockResult} rank={1} searchType="vector" onSelect={vi.fn()} />);
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('0.92')).toBeInTheDocument();
  });
  
  it('calls onSelect with candidateId on click', () => {
    const onSelect = vi.fn();
    render(<ResultCard result={mockResult} rank={1} searchType="vector" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith('c1');
  });
});
```

### E2E Critical Flow 
```
1. Open http://localhost:5173/
2. Assert welcome message visible
3. Click "Selenium QA 3 yrs" chip
4. Assert result cards appear with rank badges
5. Click first result card
6. Assert candidate modal opens with correct name
7. Press Escape
8. Assert modal closed
9. Click "Clear chat"
10. Assert welcome message reappears
```

---

## Deployment

### Vercel Deployment

1. Push `recruitbot-web/` to GitHub
2. Connect repository to Vercel
3. Set environment variables in Vercel dashboard:
   - `VITE_API_BASE_URL` → your backend URL
4. Deploy on push to `main`

**vercel.json**:
```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "devCommand": "npm run dev",
  "installCommand": "npm install",
  "framework": "vite",
  "env": {
    "VITE_API_BASE_URL": "@recruitbot_api_base_url"
  }
}
```

---

## Final Pre-Launch Checklist

- [ ] All pages render on 375 px width without overflow
- [ ] Vector / BM25 / Hybrid modes all return results
- [ ] Score pills correctly coloured per mode
- [ ] Hybrid sliders stay complementary (sum = 100)
- [ ] Preset pills (50/50, 70/30, 30/70) set both sliders
- [ ] Result card click opens candidate modal
- [ ] Modal loads all sections (contact, skills, experience, education)
- [ ] Empty sections hidden gracefully in modal
- [ ] Escape key and overlay click close modal
- [ ] "Clear chat" resets to welcome + shows chips again
- [ ] Suggestion chips auto-submit query
- [ ] Loading dots appear during search
- [ ] Toast shown on network error
- [ ] No `dangerouslySetInnerHTML` without sanitisation
- [ ] All buttons have `aria-label`
- [ ] Focus trap active in modal
- [ ] `aria-live` announces new results
- [ ] Keyboard navigation works through all controls
- [ ] Vite build completes with no errors (`npm run build`)
- [ ] No console errors in production build
- [ ] Lighthouse score ≥ 85 (Performance + Accessibility)

---

## Resources

### Documentation
- [React 18 Docs](https://react.dev)
- [Vite Guide](https://vitejs.dev/guide/)
- [TailwindCSS Docs](https://tailwindcss.com/docs)
- [Shadcn/ui Components](https://ui.shadcn.com)
- [Zustand Guide](https://docs.pmnd.rs/zustand/getting-started/introduction)
- [Framer Motion](https://www.framer.com/motion/)
- [Lucide Icons](https://lucide.dev/icons)

### Design Inspiration
- Current `public/` vanilla implementation (reference for UI layout and behaviour)
- [Linear](https://linear.app) — clean sidebar + main split
- [Claude.ai](https://claude.ai) — dark chat UI patterns

---

## Development Workflow

1. **Branch**: create `feature/<phase-name>` from `main`
2. **Implement**: build components, add types, wire stores
3. **Test**: run `npm run dev`, test all interactions in browser (mobile + desktop)
4. **Lint**: `npm run lint` must pass
5. **Commit**: `feat: <concise description>` (e.g., `feat: add hybrid weight panel`)
6. **Push**: create PR → merge to `main` → auto-deploy to Vercel

---

*End of RecruitBot Frontend Web Instructions*

---

# Frontend Architecture Extension — Phases 16–22

## Purpose and Scope

Extend the **same existing frontend**, after Phase 15, with a recruiter-facing candidate search pipeline. This is an implementation plan, not implementation code. Preserve ingestion, the existing search modes, candidate profile modal, routes, and previous phase tests.

The original non-negotiable rules remain in force: consume the existing backend; do not silently change its endpoints or business logic. The backend already implements candidate pooling, re-ranking, per-candidate summaries, and an end-to-end search. Frontend phases below integrate and clearly expose those capabilities rather than reimplementing AI or search in the browser. Proposed backend improvements are explicitly identified as future work and require separate approval.

### Actual integration baseline

Before implementing, verify the current contracts in the running deployment and inspect the existing frontend files. In the current repository:

| Capability | Existing behavior |
|---|---|
| API base | The frontend defaults to `http://localhost:3000/v1`; the relative paths below are appended to that base. Do not add a second `/v1`. |
| Current search | `search.api.ts` calls `/search/bm25`, `/search/vector`, or `/search/hybrid`. Hybrid returns separate BM25 and vector lists; it is not the final fused ranking. |
| Candidate pool | `POST /search/candidates` returns `candidates`, including `resumeId`, `sources`, scores, matched skills and snippet. It already merges repeated `resumeId` values across retrieval branches. |
| Re-ranking | `POST /search/rerank` takes a query and candidate array; it returns ordered IDs, ranks, reasons and a rank-derived `relevanceScore`. |
| Summarization | `POST /search/summarize` creates a summary for **one** candidate with a non-empty snippet. |
| Complete pipeline | `POST /search` retrieves, merges by `resumeId`, fuses, re-ranks, loads profiles and optionally summarizes. It returns `requestId`, `query`, `results`, `degraded`, fallback flags, `warnings` and `timings`. |
| Candidate profile | `GET /candidate/:id` uses the resume ID. The existing modal should remain the way to inspect the available profile. |

The older `/search/resumes` examples and associated field names earlier in this document do **not** describe these current routes. For Phases 16–22, use the implemented contracts above, not those historical examples. Validate the actual response at the API boundary and report contract errors; do not invent missing fields.

### Intended end-to-end flow

```text
Recruiter enters skills and role in a query
  -> BM25 keyword search + embedding-based vector search
  -> merge matching resume IDs and retain source provenance
  -> reciprocal-rank fusion selects a bounded candidate pool
  -> AI re-ranks the selected candidates
  -> return the requested top candidates
  -> optionally generate a fit summary for each final candidate
  -> display ordered results, sources, summaries and any warnings
  -> recruiter opens a candidate profile and makes the decision
```

The requested logical stages are all visible in the plan: re-ranking, de-duplication, summarization, integration and presentation. The existing backend **merges by resume ID before fusion and re-ranking**, not after it; that prevents duplicate branch hits consuming the ranking budget. After ranking, the frontend checks for repeated IDs defensively without changing the backend's order. No phase should claim that different resume records belonging to the same person are automatically merged.

### Shared implementation and approval rules

1. Implement only the current phase; keep prior working features available. At each checkpoint show a working UI and record the changed components, behavior, API calls, tests and known limitations.
2. Add focused unit tests for the phase's new behavior and edge cases, run those tests and the applicable regression tests, then perform the visible checkpoint. A phase is not complete if a test fails or its required backend capability is unavailable.
3. Give the user a concise phase completion report: changes, verification results, failures or limitations, and the next proposed phase. **Stop and wait for explicit approval before starting the next phase.** Checkpoint or commit only if authorized by the user.
4. Mock API responses only in automated tests or an explicitly marked local test fixture; never present mocked AI output as a real search result.
5. Backend and frontend requests may contain sensitive resume data. Use approved access controls and an approved model provider; keep credentials on the server. Do not log raw queries, snippets, summaries, names, email, phone or resume content.
6. Results are decision support, not an automated hiring decision. Do not infer protected characteristics, use them as ranking criteria, or portray a rank as a hiring recommendation. Human review and applicable privacy, retention and employment policies remain required.

---

### Phase 16: Contract Baseline & Pipeline Entry Point

**Objective**: Establish a safe, clearly labeled frontend entry point and verify the backend interfaces before changing search behavior.

#### Tasks

1. Preserve the existing Vector, BM25 and Hybrid views. Add a separate, clearly labeled **Candidate pipeline** choice instead of silently redefining Hybrid. Explain that existing Hybrid shows two separate lists and the new mode uses the complete backend pipeline. Existing hybrid weight controls must not be presented as affecting the pipeline: `POST /search` accepts no weights.
2. Extend the existing search API service and TypeScript types with separate response models for candidate pool, re-ranking, summary and final pipeline. Reuse the current API client, chat/search stores and profile modal; do not create a second app or a parallel store without a demonstrated need.
3. At the boundary, check required IDs, arrays, ranks, warnings and field types. Keep absent or unavailable data distinct from actual values. Reject an invalid contract with a visible, recoverable error rather than showing a successful empty search.
4. Document limits in the interface: pool `topK` is 1–100; standalone rerank accepts at most 50 candidates and `topK` 1–20; pipeline BM25/vector limits are 1–100, and `rerankTopN` and `finalTopK` are 1–20. Select `finalTopK` no larger than `rerankTopN`; a larger value cannot yield additional ranked candidates. Use the existing default pipeline limits of 20, 20, 10 and 5 unless the recruiter selects a supported final limit.
5. Check backend readiness and configuration in a controlled environment. Show an actionable unavailable state if a required service or authorization is missing. Do not make a health/readiness response imply that a specific search succeeded.

#### Unit tests and visible checkpoint

- [ ] Valid API responses map to the appropriate separate models; missing required fields fail visibly.
- [ ] Limit validation covers minimum, maximum, invalid values and the final-limit/rerank-limit relationship.
- [ ] Existing search modes and ingestion navigation still work; pipeline entry is labeled and does not claim weight support.

#### Deliverables

- ✅ Contract-aware pipeline entry and reusable typed integration boundary.
- ✅ Phase completion report and explicit approval before Phase 17.

---

### Phase 17: Candidate Matching & Re-ranking

**Objective**: Show how a recruiter query is matched to a candidate pool and how the existing re-ranker changes the order.

#### Tasks

1. Accept a non-empty natural-language query, such as “Find Automation Engineers with Selenium and API Testing experience.” Keep the entered query visible. Reuse the existing query input and submission/loading behavior.
2. For this intermediate phase, call `POST /search/candidates` with the query and a bounded `topK`; its candidate array combines keyword and vector matches. BM25 finds lexical skill and role matches, while vector retrieval helps find semantically related experience. Query correction already exists on the backend; do not silently rewrite the text in the UI or promise synonym coverage.
3. If the pool is non-empty, pass up to 50 returned candidates, including their `resumeId`, `name`, `role`, `matchedSkills` and `snippet`, to `POST /search/rerank` with `topK` at most 20. The current model ranks only the first `topK` submitted candidates, so make the initial candidate ordering and bound explicit; it does not rank an unlimited pool. If the pool is empty, skip re-ranking and show the empty state.
4. Join returned ranks to the pool strictly by `resumeId`; reject unknown or repeated response IDs and surface malformed results. Display final order, supplied reasons when available, and matched skills **only if actually returned**. Do not create a “missing skill” claim from absence in a partial snippet or an empty matched-skills array.
5. The standalone `relevanceScore` is calculated from rank, not a calibrated probability or independent match percentage. Prefer the rank label and do not compare this score with BM25 or vector scores. Final pipeline results do not contain this score or the standalone reason.
6. Show distinct loading, empty, API error and re-ranking failure states. For an intermediate standalone re-ranking failure, retain the pool only if explicitly labeled **unranked candidate pool** and allow retry; never label it AI-ranked. Keep the existing search modes usable.

#### Unit tests and visible checkpoint

- [ ] The example query sends the correct pool and rerank requests; order follows returned ranks, not input order.
- [ ] Empty pool skips rerank; candidate limit, duplicate/unknown IDs, malformed rank and failure states are handled.
- [ ] The recruiter can see ranked candidates, actual matched skills/reasons where provided and the unranked warning on failure.

#### Deliverables

- ✅ A bounded retrieval-to-re-ranking view with accurate labels.
- ✅ Phase completion report and explicit approval before Phase 18.

---

### Phase 18: De-duplication & Result Identity

**Objective**: Display each returned resume ID once without accidentally hiding a different person or losing retrieval provenance.

#### Tasks

1. Reuse the backend candidate pool's existing `resumeId` merge. When a resume appears in both retrieval branches, preserve its `bm25` and `vector` sources and any provided scores. Show the sources as retrieval provenance, not as evidence of extra qualifications.
2. After re-ranking, perform a defensive display-level uniqueness check keyed by exact `resumeId`; keep the first occurrence in ranked order, retain available provenance, and report a contract warning if the server unexpectedly returns duplicates. Never deduplicate by name, role, email similarity or an AI guess. Do not merge unrelated profile fields or erase source records.
3. Distinguish the raw number of returned entries from the number of unique **resume records** only when both values are known. Do not claim a person-level duplicate count or a backend-wide candidate total.
4. If the same person uploaded separate resumes with different IDs, leave both visible. A future person-identity resolution feature would require a separately approved backend identity policy, confidence thresholds, audit trail and human review; it is outside this frontend-only plan.

#### Unit tests and visible checkpoint

- [ ] A repeated ID renders once in stable rank order, with available provenance preserved and a warning.
- [ ] Different IDs with the same name remain separate; empty results and missing optional sources render safely.
- [ ] The recruiter can distinguish a unique resume count from a person count.

#### Deliverables

- ✅ Stable, conservative duplicate handling with no destructive record merge.
- ✅ Phase completion report and explicit approval before Phase 19.

---

### Phase 19: Grounded Candidate Summaries

**Objective**: Present a concise, clearly labeled AI-generated fit summary for each final resume without inventing evidence.

#### Tasks

1. In the intermediate staged flow, request `POST /search/summarize` only for the final ranked, unique candidates that have a non-empty snippet. Send the original query, candidate data and `short` style; associate each response by `resumeId`. Skip an unavailable snippet with a visible **Summary unavailable** state, not a fabricated summary.
2. Bound the number of candidates summarized to the selected final limit and avoid unbounded parallel requests. Show per-candidate loading and failure states; provide a deliberate retry for an individual failed summary. Do not regenerate automatically on every render.
3. Present summary text as untrusted plain text labeled **AI-generated fit summary — verify against the resume**. Preserve the ranking if a summary fails. A summary is neither a complete resume nor proof of a skill, and should not be shown as a recruiter-authored assessment.
4. The present endpoint returns no evidence citations and does not guarantee factual correctness. Allow the recruiter to open the existing profile to verify available details; do not claim sentence-level citations or source highlighting. An aggregate comparison or evidence-linked summary needs a separately approved backend contract and is not part of this phase.
5. Once the end-to-end endpoint is adopted in Phase 20, use its returned summaries instead of calling the standalone summary endpoint again. The backend can return an empty summary for individual failures and a `SUMMARIZATION_FAILED` warning; preserve successful summaries and clearly label affected entries.

#### Unit tests and visible checkpoint

- [ ] Correct candidate and query are sent; summary is associated with its own ID and safely rendered as text.
- [ ] Empty snippet, failed or empty summary, partial success and retry do not remove or reorder candidates.
- [ ] The recruiter can read an AI label, see unavailable summaries and open the correct profile.

#### Deliverables

- ✅ Per-candidate summaries with honest evidence and failure limitations.
- ✅ Phase completion report and explicit approval before Phase 20.

---

### Phase 20: Complete End-to-End Pipeline Integration

**Objective**: Replace the intermediate staged calls for normal pipeline searches with one authoritative backend request.

#### Tasks

1. For **Candidate pipeline** mode, call `POST /search` once with the query and supported `options`: `bm25TopK`, `vectorTopK`, `rerankTopN`, `finalTopK`, `summarize` and `summaryStyle`. Use `summarize: true` and `summaryStyle: short` for the default summary experience. Do not send unsupported filters or hybrid weights. Although the API accepts a non-negative `minYearsExperience`, the current vector retrieval branch does not apply it; omit this filter from the pipeline UI until backend-wide enforcement is separately fixed and verified. Do not describe it as a guaranteed filter.
2. Treat the response as authoritative: `results` contains `rank`, `resumeId`, `name`, `role`, `company`, `totalExperience`, `skills`, `sources` and `summary`. For queries with multiple recognized skills, it may also contain `skillMentions`, based on exact terms found in the stored full resume text. It does **not** provide per-candidate reranking reasons, verified skills, snippets or scores. Do not carry such fields from a previous staged request, infer them from skills, or show an invented match percentage.
3. Map `warnings`, `degraded`, `bm25Fallback` and `vectorFallback` into an accessible status panel. Explicitly identify partial retrieval, fallback ranking or failed summaries when indicated; do not call a degraded response a complete AI-ranked result. Unknown warning codes receive a generic degraded warning and are retained for support. If both retrieval branches fail or the request fails, show an error, not “no candidates found.”
4. Respect the backend's real fallback: when AI re-ranking fails, it orders selected BM25-sourced candidates first by BM25 score, followed by vector-only candidates by vector score. Label it fallback ranking, not AI ranking. Empty results with no error are a valid distinct state.
5. Handle timeout, network failure and a new search or cleared chat while a request is pending. Reuse the existing chat revision protection and add request cancellation or a request identity where needed so stale responses and old loading-state cleanup cannot overwrite a newer search. The existing client timeout is 30 seconds; verify it against measured pipeline latency and adjust the pipeline request timeout if needed without removing the timeout. Offer a manual retry; do not retry an expensive AI request invisibly.
6. Keep the current Vector, BM25 and Hybrid modes on their existing endpoints. Do not make the staged re-rank/summary calls in addition to the complete pipeline request. Do not persist sensitive response data in browser storage by default.
7. Honor backend limits and show **returned N results**, not “N of all matches”: this endpoint returns no corpus-wide total or paging cursor. `finalTopK` is a limit, not a promise that enough relevant candidates exist.

#### Unit tests and visible checkpoint

- [ ] One pipeline submission issues one `POST /search` with the supported options and preserves the backend's ordering.
- [ ] Cover empty success, partial retrieval warnings, rank fallback, partial summary failure, unknown warnings, failed request, timeout and stale responses after clear/new search.
- [ ] Existing search modes, ingestion and candidate modal continue to work. A live, authorized test shows actual results or a truthful no-results/error state.

#### Deliverables

- ✅ One authoritative end-to-end search integration and explicit degraded-state reporting.
- ✅ Phase completion report and explicit approval before Phase 21.

---

### Phase 21: Recruiter Results Experience

**Objective**: Make every returned result easy to review, verify and navigate on desktop and mobile.

#### Tasks

1. Extend the existing results list and candidate modal instead of replacing them. Show the submitted query, pipeline mode, returned result count, request duration and any warning. Render every result returned by the endpoint in backend rank order.
2. For each card show rank, name, role, company, skills, retrieval sources and AI summary when present. Label `skills` as **listed skills**, not query-matched skills. If the backend returns `skillMentions`, show the requested and found terms as resume mentions, not verified proficiency, and indicate when text is unavailable. Render absent values as unavailable and avoid exposing contact details except in the existing authorized profile view.
3. The current backend supplies `0` for missing experience and placeholder strings for missing fields in the pipeline response. Because the frontend cannot distinguish unknown experience from a true zero, do not claim that `0` means “0 years”; display **Experience not specified or zero** for this value. Present placeholder name, role and company as unavailable rather than verified facts.
4. Make the entire returned list accessible without hiding results behind an arbitrary display cap. If client-side “show more” is used, make the remaining returned entries reachable, retain the order and do not imply backend pagination or more available matches.
5. Support keyboard navigation, visible focus, screen-reader announcements for loading/results/warnings, readable mobile layout, and existing modal close/focus behavior. Avoid displaying technical warning codes as the only explanation; show the request ID for support where available.
6. Provide helpful empty-state guidance to broaden or clarify the role/skills. Preserve the recruiter's original query and avoid automatically relaxing requirements or asserting unsupported filters.

#### Unit tests and visible checkpoint

- [ ] Multiple results render once and in order, including all entries reachable through any “show more” control.
- [ ] Missing fields, zero/unknown experience, absent summary and degraded response have truthful labels.
- [ ] Keyboard and screen-reader status behavior, mobile layout, modal selection and empty state are verified.

#### Deliverables

- ✅ Clear, accessible candidate cards with honest limitations and profile navigation.
- ✅ Phase completion report and explicit approval before Phase 22.

---

### Phase 22: Quality Evaluation, Observability & Full Verification

**Objective**: Verify the complete experience and create a practical, privacy-conscious improvement loop.

#### Tasks

1. Assemble a small, authorized and de-identified evaluation set with recruiter-labeled queries and relevant resume IDs, including the Selenium/API Testing example, synonyms, ambiguous skills, duplicates by ID, no-match queries and limited evidence. Split evaluation cases from tuning cases. Do not use real personal data in fixtures or send it to an unapproved service.
2. Compare the existing individual retrieval modes and the candidate pipeline on the same set. Record recall at the retrieval pool limit and precision/NDCG at the displayed limit where relevance labels exist; separately track duplicate IDs and unsupported summary claims. Set acceptance thresholds with the recruiter **before** comparing changes, record the baseline, and do not claim improvement without measured results.
3. Review false positives, missed skill synonyms and ordering with a recruiter. Query expansion, a cross-encoder re-ranker, stronger identity resolution, evidence citations and learned weights are possible future backend improvements, not features of the current UI. Introduce any such change only after a separate approved backend design, privacy review and re-evaluation.
4. Use the existing backend request ID and timing fields to correlate a frontend failure or degraded search with server diagnostics. Track privacy-safe aggregates such as success/error/degraded counts, warning category, result count and latency distribution. Do not use request IDs as metric labels, and do not log queries, candidate IDs, resume text, summaries or contact details. If a telemetry sink is unavailable, state that monitoring is not yet configured; do not claim metrics were collected.
5. Define operational checks for rising failure/degraded rates and latency against team-approved baselines; route alerts to an owner and investigate using the request ID in access-controlled logs. Measure quality and fairness with authorized, appropriate review; do not infer protected characteristics or introduce automated hiring decisions.
6. Run the existing frontend `npm test`, `npm run lint` and `npm run build` in the frontend project, plus the backend `npm test` from the backend project where dependencies and test environment are available. Add and run automated browser end-to-end coverage for the new pipeline using deterministic API fixtures, including failure and degraded paths. Also run an authorized live smoke test against configured services; mocks alone do not prove provider, database or production connectivity.
7. If browser automation or live services are not configured, report the exact missing prerequisite and do not mark full end-to-end verification complete. Run all existing applicable automated suites; document skipped tests and their reasons. Report test commands, results, remaining risks and the final approval request.

#### Full automated and live verification checklist

- [ ] Recruiter query reaches retrieval and returns ranked, unique resume IDs, or a truthful empty state.
- [ ] Ranked cards, per-candidate summaries, profile navigation and all warnings correspond to the same request.
- [ ] AI failure, partial retrieval, summary failure, invalid responses, timeout and stale requests remain understandable and recoverable.
- [ ] Existing ingestion, Vector, BM25, Hybrid and profile flows pass regression tests.
- [ ] Frontend unit, lint, build and automated browser tests pass; backend suite and authorized live smoke test pass or are explicitly reported as blocked.
- [ ] Evaluation baseline, thresholds, privacy controls, operational ownership and known limitations are recorded.

#### Deliverables

- ✅ Full test report and an evidence-based search quality baseline.
- ✅ Final phase completion report and explicit approval before any additional work.

---

*End of Frontend Architecture Extension*

---

# UI Enrichment Extension — Phases 23–29

## Purpose and visual direction

Enrich the existing RecruitBot frontend with the **Expleo** organization name and approved logo, using the supplied images as visual references. The theme reference suggests a light, spacious interface with white surfaces, green accents, pale mint backgrounds and dark, readable text. The subsequently supplied logo shows a purple Expleo wordmark on white. These are visual observations, not verified brand specifications; confirm the final palette and logo treatment with the user.

Use the theme screenshot for general visual inspiration only. Do not copy the third-party template, illustrations, source code or other assets. The user has authorized use of the supplied Expleo image as the logo source; use it directly or as a proportionate crop for legibility, preserving the original wordmark. The implementation uses the subsequently supplied purple-on-white image, with its surrounding whitespace cropped visually. Do not recreate or distort the logo, or commit credentials, resume data or unrelated assets. Exact color values remain subject to user approval; official brand guidance has not been supplied.

Implement this extension one phase at a time, explain its changes and test results, and **wait for explicit user approval before starting the next phase**. Existing Phase 22 quality evaluation, live ingestion verification and monitoring items remain open as documented in the README; this extension does not mark them complete.

## Existing application and preservation rules

- The existing React/Vite frontend is `recruitbot-web`. Candidate search is at `/`, and resume ingestion is at `/ingestion`; preserve both routes and navigation.
- Search already has Vector, BM25, Hybrid and Candidate pipeline modes. Hybrid shows separate retrieval lists; the pipeline uses the backend's complete search. Preserve their behavior, limits, labels, warnings, result order and existing API contracts.
- The frontend originally used a `.dark` wrapper and a combination of theme variables and component-specific dark colors in `src/styles.css`. Phase 23 replaces this with a coherent light theme across shared controls and both routes.
- Reuse the current API client, stores, candidate profile modal, upload validation, loading and retry behavior. This is a visual and interaction enrichment, not a backend, ranking, identity-resolution or AI-behavior change.
- Preserve request cancellation, stale-response protection, profile focus restoration and the existing indication that AI summaries need verification. Do not add mock results, fabricated upload progress, unsupported filters, claimed match percentages or unverified candidate facts.
- At each phase, run focused unit tests for changed behavior and the applicable existing regression tests. Perform the stated browser checkpoint, report failures and limitations, and obtain approval before proceeding. Use synthetic fixtures for automated UI tests; never expose credentials or resume content in screenshots, logs or test reports.

---

### Phase 23: Brand Identity and Theme Foundation

**Objective**: Establish an approved Expleo/RecruitBot identity and a reusable, accessible visual foundation.

#### Tasks

1. Use **Expleo** as the organization and **RecruitBot** as the product. The user has authorized the supplied Expleo image as the logo source; confirm any additional official color guidance when available. If the image cannot be used legibly, report the limitation instead of claiming the logo is complete.
2. Add the supplied logo through the existing frontend asset mechanism, using the image or a proportionate crop as appropriate. Preserve its aspect ratio and clear space, use an appropriate background for the supplied variant, and provide an accessible organization name without duplicating announcements.
3. Define a small set of reusable semantic tokens for page and card surfaces, text, green primary actions, borders, focus, success, warning and error. Start with the light/green direction in the theme reference; use a white logo area for the subsequently supplied variant. Treat exact shades as subject to user approval rather than asserting they are official brand colors.
4. Update the existing shared branding, app-level theme and toast styling to use the foundation. Resolve the current `.dark` wrapper and shared component variables consistently; do not force light styling over dark-only controls or leave either route unreadable. Keep RecruitBot identifiable and avoid presenting a decorative status as proof that the backend is online.
5. Reuse existing fonts and dependencies where practical. Respect logo licensing and do not fetch brand assets from third-party websites at runtime.

#### Unit tests and visible checkpoint

- [ ] Branding exposes the organization and product names accessibly; the approved logo displays without distortion on search and ingestion screens.
- [ ] Both routes and shared controls remain readable in their actual states; normal text meets 4.5:1 contrast, large text 3:1, and essential control/focus indicators 3:1 against adjacent colors.
- [ ] Existing navigation and frontend tests still pass. Show the user the initial palette and branding on desktop and a narrow viewport.

#### Deliverables

- Brand asset and semantic theme foundation, with asset permission and any missing brand guidance recorded.
- Phase completion report and explicit approval before Phase 24.

**Implementation checkpoint:** The supplied purple-on-white logo and light/green theme are implemented on both routes. The frontend unit suite, lint, build and synthetic browser suite passed; selected text and control-border contrasts were checked at desktop and 320px widths, and focus contrast at desktop width. The palette and logo treatment await user approval. This is not a comprehensive accessibility audit, and the Phase 22 items remain open.

---

### Phase 24: Professional Application Layout and Navigation

**Objective**: Apply the new visual direction to the shared application shell without changing search behavior.

#### Tasks

1. Refine the existing search shell, sidebar, top bar and navigation with a clear hierarchy, consistent spacing, restrained borders and green action emphasis. Keep the search input, search modes, result limits and ingestion navigation easy to find.
2. Preserve distinct labels and explanatory text for Vector, BM25, Hybrid and Candidate pipeline. Keep unsupported Hybrid weights disabled and do not imply they affect pipeline searches.
3. Make navigation usable on narrow screens without horizontal page scrolling. If controls are collapsed into a menu or drawer, use the existing accessible primitives, give it an accessible name, support keyboard open/close, return focus to the trigger and preserve the selected mode and limit.
4. Adapt the ingestion page's existing return navigation and shell to the same brand without combining stores or changing the upload workflow.

#### Unit tests and visible checkpoint

- [ ] Both routes, all four search modes, result limits and existing readiness behavior work as before.
- [ ] Any mobile menu opens and closes by keyboard and preserves navigation state; no control is hidden without an accessible alternative.
- [ ] Review desktop and mobile layouts with the user; no page-level horizontal overflow at 320 CSS pixels.

#### Deliverables

- Coherent responsive shell and navigation.
- Phase completion report and explicit approval before Phase 25.

---

### Phase 25: Search and Candidate Results Presentation

**Objective**: Make search, ranked results and profile review clear and visually consistent.

#### Tasks

1. Restyle the existing welcome content, query input, mode indicators and search controls with clear hierarchy, visible focus, comfortable spacing and readable mobile sizing. Preserve the entered query, submission and cancellation behavior.
2. Refine Vector, BM25 and Hybrid result lists and pipeline candidate cards using the shared theme. Preserve backend order, all returned entries, unique-resume handling, source labels, timings and request IDs where already available.
3. Display listed skills and any backend-provided skill mentions with their existing truthful labels. A mention is not proof of proficiency; absence from an incomplete field is not proof a skill is missing. Keep AI summaries visibly labeled for verification and do not add inferred scores or reasons.
4. Restyle the existing candidate modal without exposing contact information outside the authorized profile view. Preserve keyboard access, close behavior and focus return; ensure long names, skills and summaries wrap without obscuring controls.

#### Unit tests and visible checkpoint

- [ ] Results remain in backend order; duplicate-ID handling, sources, truthful missing values and all returned entries are preserved.
- [ ] Profile selection, modal focus behavior, skill-mention labels and AI-summary warnings remain correct.
- [ ] Review a synthetic multi-result view, long text and modal at desktop and mobile widths.

#### Deliverables

- Improved search, result-card and profile presentation without changes to retrieval semantics.
- Phase completion report and explicit approval before Phase 26.

---

### Phase 26: Resume Ingestion Experience

**Objective**: Align upload and ingestion screens with the new brand while preserving their existing validation and API behavior.

#### Tasks

1. Restyle the existing upload card, file selection, upload action, progress list and result panel to match the shared tokens. Keep PDF-only and 5 MB limits visible and preserve the current selected-file and duplicate handling.
2. Maintain the existing single-file `/resume/inject` request and explicit user-driven retry. Do not add bulk upload, automatic re-submission or changes to backend data.
3. Keep the progress display truthful: the backend returns a final response, not real-time per-stage updates. Do not animate unconfirmed stages as complete or suggest a stage has succeeded before the response confirms the overall operation.
4. Make the upload controls and messages usable with a keyboard and assistive technology; preserve existing file-input behavior and focus.

#### Unit tests and visible checkpoint

- [ ] Empty, invalid type, oversized file and duplicate validations continue to prevent inappropriate submissions.
- [ ] Upload success, failure, retry and reset behavior remain unchanged; displayed progress does not invent stage events.
- [ ] Review the upload screen and synthetic success/error states on desktop and mobile without creating database records.

#### Deliverables

- Branded, responsive ingestion experience with unchanged data handling.
- Phase completion report and explicit approval before Phase 27.

**Implementation checkpoint:** The ingestion screen keeps file limits visible and labels stage states in text; stages are not marked complete before a successful response. Frontend unit tests, lint, build and synthetic desktop/320px ingestion browser tests passed. No live upload or database write was performed; the Phase 22 live checks remain open. User review and approval are pending.

---

### Phase 27: Loading, Success, Validation and Error Feedback

**Objective**: Make feedback consistent, understandable and accessible across the existing workflows.

#### Tasks

1. Inventory the actual search, pipeline, profile and ingestion states. Apply consistent visual treatments for loading, success, validation, warning, empty and error states using the shared tokens; retain specific existing messages and recovery actions.
2. Distinguish an empty successful result from a failed search, and distinguish an AI/retrieval fallback or unavailable summary from a fully successful pipeline. Keep support request IDs when supplied and show understandable warning text rather than only technical codes.
3. Keep validation messages adjacent to the relevant controls; associate them programmatically where applicable. Explain how to correct invalid input without silently changing the recruiter's query or file.
4. Use appropriate, non-duplicative live-region announcements for dynamic status and errors. Do not rely on color or animation alone; respect reduced-motion preferences. Avoid exposing raw error payloads, credentials or sensitive resume data.
5. Preserve explicit retry actions, prevent accidental duplicate upload submissions and do not automatically retry expensive AI or ingestion requests.

#### Unit tests and visible checkpoint

- [ ] Loading, success, validation, empty, error, degraded and partial-summary states remain distinct and show the correct available actions.
- [ ] Keyboard and screen-reader status announcements are tested without duplicate alerts or lost focus.
- [ ] Review synthetic examples of each feedback state with the user; no simulated response is presented as a live result.

#### Deliverables

- Consistent and truthful feedback across search and ingestion.
- Phase completion report and explicit approval before Phase 28.

**Implementation checkpoint:** Search errors now offer manual retry with the original query and mode and retain valid request IDs. Feedback uses one purposeful status/alert rather than broad nested live regions; upload validation is adjacent to and programmatically associated with the dropzone, and unknown pipeline warning codes are not exposed. Unit tests (84), lint, build and all 14 synthetic Playwright tests passed. No live service or upload was used. User review and approval are pending.

---

### Phase 28: Responsive and Accessibility Review

**Objective**: Verify the enriched experience across common viewport sizes and input methods.

#### Tasks

1. Review both routes at 320, 375, 768, 1024 and 1440 CSS pixels and at 200% zoom. Fix clipping, obscured actions, unreadable wrapping and unintended horizontal page scrolling; keep every returned candidate reachable in order.
2. Verify keyboard-only operation for navigation, mode selection, search, result cards, modal, upload, retry and any mobile menu. Check logical focus order, visible focus, modal escape and focus restoration.
3. Check semantic headings, control labels, image alternatives and status announcements with a screen reader. Test normal text at 4.5:1 contrast, large text at 3:1 and essential non-text control/focus indicators at 3:1. Use comfortably sized touch targets; target at least 44 by 44 CSS pixels where practical.
4. Check reduced-motion behavior, long content and browser zoom. Record manual checks and any accessibility limitations; do not claim certification without an appropriate audit.

#### Unit tests and visible checkpoint

- [ ] Focus, navigation and responsive interaction tests cover any behavior added by the enrichment.
- [ ] The user can reach search controls, all results, profile details and ingestion actions at narrow widths without lost focus or clipped content.
- [ ] Contrast and accessibility findings are recorded with their verification method.

#### Deliverables

- Responsive and accessibility review with fixed issues and documented limitations.
- Phase completion report and explicit approval before Phase 29.

**Implementation checkpoint:** Both routes and long candidate profiles passed responsive browser checks at 320, 375, 768, 1024 and 1440 CSS pixels with no page-level horizontal overflow. Keyboard checks cover mobile menu open/Escape/focus return, mode selection, search, result/profile open/close/focus return, file selection, upload and retry. The review also covers 200% CSS-zoom emulation, reduced-motion behavior, touch target dimensions, and automated contrast checks on key text and controls. Unit tests (85), lint, build and all 23 synthetic Playwright tests passed. Limitations: no physical screen-reader review or formal accessibility audit was performed; 200% zoom was emulated with CSS zoom rather than browser chrome zoom. User review and approval are pending.

---

### Phase 29: Regression, Live Verification and Final Approval

**Objective**: Verify that the enriched interface preserves the existing RecruitBot workflows.

#### Tasks

1. Run frontend `npm test`, `npm run lint`, `npm run build` and `npm run test:e2e` using the existing tooling. Run the backend suite when applicable to changed contracts; report skipped tests and their reasons. Automated browser tests must use deterministic synthetic responses and block unintended external requests.
2. In an authorized environment, manually check real search readiness, each search mode, pipeline results and warnings, candidate profile, and ingestion validation. A live upload test may write data and call a provider: run it only with explicit authorization and a documented cleanup procedure. Do not confuse fixture-based browser tests with live-service verification.
3. Verify the approved logo, colors, layout, responsive behavior and all feedback states against the user's reference and approvals. Check that results and summaries belong to the same request and no changes expose credentials, candidate data or unapproved assets.
4. Report commands, results, visual checks, known issues and any blocked or deferred live tests. Keep the separately deferred Phase 22 evaluation baseline and monitoring setup visible; do not claim they are complete or claim measured search-quality improvement without evidence.
5. Present a final phase completion report and wait for explicit user approval before any further work. Do not commit or deploy without authorization.

#### Full verification checklist

- [ ] Approved Expleo logo and RecruitBot identity are visible and accessible on both routes.
- [ ] Search modes, ordered results, candidate modal and ingestion controls retain their existing behavior.
- [ ] Loading, validation, success, empty, error, degraded and retry states remain truthful and accessible.
- [ ] Responsive, keyboard, screen-reader and contrast checks are completed and documented.
- [ ] Applicable automated suites and authorized live checks pass, or exact blockers and skipped tests are reported.
- [ ] Phase 22 open items and any remaining UI-enrichment risks are recorded separately.

#### Deliverables

- Regression and visual verification report.
- Final approval request, with unresolved items clearly identified.

**Implementation checkpoint:** Regression verification passed: frontend unit tests (85), lint, build and all 23 synthetic Playwright tests; the backend build and root Node suite also passed (213 discovered, 211 passed, 2 optional live tests skipped). The local API health check returned 200 and readiness reported 103/103 resumes embedded at dimension 1536. Read-only live smoke checks returned five results for BM25 and vector; hybrid returned five from each; pipeline returned five results with `degraded: false`, zero warnings and five summaries; candidate profile retrieval succeeded. A no-file ingestion request returned the expected 400 `FILE_REQUIRED` response. No file was uploaded and no live ingestion/write test was run.

The browser suite uses synthetic responses; live endpoint checks were summarized as statuses and counts without exposing candidate details. Remaining limitations: no physical screen-reader review or formal accessibility audit was performed; 200% zoom was CSS-emulated; no separate manual comparison against the reference images was performed in this phase, and visual review is not a substitute for recruiter relevance evaluation. Existing Phase 22 evaluation baseline, monitoring/operations and timeout/reliability review remain open; no search-quality improvement is claimed. The build still reports existing dependency-comment and bundle-size warnings. Phase 29 regression verification is complete and approved by the user. No commit or deployment was made.

---

## Future plan — deferred work (not yet implemented)

Phases 23–29 are complete and approved. This plan tracks work deliberately left out of that implementation; it is not an approval to change backend behavior, run live writes, or deploy. For each implementation phase, first present the bounded scope and wait for explicit user approval before editing. Report evidence and obtain approval before moving to the next phase.

### Future Phase A — Manual accessibility and reference review

**Goal:** Close the manual verification gaps without treating automated checks as a certification.

1. Agree on the supported browser, screen reader, and test environment. Manually operate both search and ingestion flows using keyboard and the selected screen reader.
2. Verify semantic headings and controls, accessible names, loading/result/error announcements, focus order and restoration, dialog behavior, and error association. Record any defects with reproducible steps.
3. Test actual browser zoom at 200% and responsive reflow at the supported narrow viewport sizes. Do not substitute CSS zoom for browser zoom.
4. Compare the approved logo, palette, key layouts, and feedback states against the supplied reference images and prior approvals. Record mismatches before making changes.
5. Implement only the agreed fixes; add focused regression coverage, then rerun the frontend unit, lint, build, and relevant Playwright checks.

**Exit evidence:** Test environment and methods, findings, changes (if approved), automated results, and remaining limitations are documented. Do not claim a formal accessibility audit or conformance certification unless one was actually conducted.

### Future Phase B — Recruiter relevance baseline and UX implications

**Goal:** Establish evidence before proposing frontend changes to skill relevance, ordering, or result explanations.

1. Obtain authorization for a small, de-identified recruiter-labeled dataset; separate evaluation queries from any tuning cases.
2. Agree on relevance labels, retrieval/display cutoffs, and acceptance thresholds before calculating results. Follow Phase 22's proposed Recall@20, Precision@5, NDCG@5, duplicate-ID, and unsupported-summary measures, confirming exact applicability for each mode.
3. Compare BM25, vector, hybrid, and candidate-pipeline outputs on the same cases. Record false positives, missed matches, ambiguity, and unsupported summary claims; do not make unsupported quality-improvement claims.
4. Use reviewed evidence to propose any UI changes to result ordering, skill mentions, proficiency caveats, summaries, or empty states. Skill mentions are evidence of text matching only, not proficiency.
5. Make approved frontend changes separately from any proposed ranking or backend behavior change; backend changes require their own design, privacy review, and reevaluation approval.

**Exit evidence:** A documented baseline, reviewer-approved findings, and an explicitly approved frontend scope—or a clear record that no UI change is warranted.

### Future Phase C — Privacy-safe operations and timeout UX

**Goal:** Make failure, degraded, and timeout experiences supportable using measured behavior and an approved privacy boundary.

1. Select the metrics destination, accountable owner, retention policy, access controls, and alert response process before adding instrumentation.
2. Define privacy-safe aggregate measures such as success/error/degraded counts, warning category, result count, and latency distributions. Exclude queries, resume/profile data, candidate IDs, summaries, and request IDs as metric labels.
3. Review frontend and backend logs for sensitive fields and access controls before using request IDs for support correlation. Do not assume existing logs already meet the future metrics policy.
4. Measure end-to-end search latency and failure rates across configured environments. Compare measured latency with the frontend's 30-second request timeout and the backend's provider-specific deadlines; those provider deadlines do not bound total pipeline time.
5. Only then propose focused frontend changes for timeout copy, retry guidance, or status visibility. Do not add hidden automatic retries for expensive AI work or change timeout values without an approved, evidence-based decision.
6. Validate telemetry payloads contain only approved aggregate fields, and test frontend behavior for timeout, partial retrieval, summary failure, retry, and stale responses.

**Exit evidence:** Approved operational ownership and privacy specification, measured baseline where available, verified instrumentation (if authorized), and tested user-facing failure/recovery behavior. If no telemetry destination is approved, document that monitoring remains unconfigured.

### Future Phase D — Authorized live ingestion verification

**Goal:** Verify the optional write path only when the user explicitly authorizes a live test.

1. Before running, confirm the target environment and credentials, use a synthetic PDF, identify the record unambiguously, and document deletion plus post-test cleanup verification.
2. Run only the opt-in live ingestion test or a separately approved equivalent. It calls OpenAI and writes to MongoDB; never infer permission from prior read-only smoke tests.
3. Verify that created test data is removed, including after any interrupted or failed run. Report cleanup status without disclosing candidate or resume content.

**Exit evidence:** Explicit authorization, test result, and verified cleanup. If authorization or cleanup guarantees are absent, leave this phase deferred; no ordinary frontend upload is a substitute.

### Future Phase E — Final future-work regression and approval

After any of the above phases is approved and completed, rerun the applicable frontend tests, lint, build, and deterministic Playwright suite; run backend tests when contracts or backend components changed. Report what was synthetic, live, skipped, or not performed. Reconfirm unresolved Phase 22 items and accessibility limitations, then request approval before any deployment or additional data-writing test.

---

*End of UI Enrichment Extension*
