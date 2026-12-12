# Feedback, diagnostics and Google Home removal — design

Date: 2026-12-12. Status: approved in conversation, awaiting spec review.

## Goals

1. Remove the Google Home integration, because Google no longer lets third-party apps take free-text voice input on Home/Nest speakers.
2. Give testers a floating feedback button that can attach a screenshot of the current screen.
3. Log crashes and interactions that don't register, and send them where Claude can triage them.
4. Use the same logging to find app-flow changes worth making.

Out of scope: a replacement Google voice path. Android AppFunctions is a separate follow-up, after Google's current requirements are verified (see "Voice follow-up").

## Decisions already made

| Question | Decision |
|---|---|
| Where reports go | Relay on the owner's Pi creates issues in GitHub |
| Which repo | New **private** repo, `arshad1416/pantryrun-reports` (the `pantryrun` repo is public) |
| Who is logged | Everyone, opt-in. Tester builds are opted in by default, with a one-time notice. |
| Feedback button | Always shown in tester builds; in store builds only when the user opts in |
| Triage cadence | Once a day by a scheduled Claude task; flow report weekly |

## Part 1 — Remove Google Home

Keep: the Alexa skill, the Home Assistant component, and the phone shortcut (`plugins/withAssistantShortcuts.js`, `pantryrun://add`).

**Alexa shares the linking machinery, so it stays.** The Alexa skill calls the relay's `/api/assistant/list-data`, and the relay's account-linking page sends users back to the app through `pantryrun://link-voice`, which `voiceLinkHandler.ts` handles. So the shared pieces stay, relabelled as voice-assistant/Alexa linking: the `/api/assistant/*`, `/oauth/*` and `/api/oauth/*` routes, the link page, `voiceLinkHandler.ts`, and the `link-voice` deep link. Only the Google-specific parts go:
- Google Home branding and the `googlehome://` launch on the Family tab;
- `GOOGLE_HOME_PROJECT_ID` and the Google OAuth redirect URIs on the relay, with `google-home-redirect.test.js`;
- (the `google-assistant-webhook/` folder stays: `alexa-skill/lambda/core.js` imports its shared language-parsing and encryption code, and the Alexa packaging script copies it);
- Google Home wording in Settings, Help, the relay link page, Privacy and `privacy/`.

## Part 2 — Report pipeline (relay → private GitHub repo)

### Relay endpoints (`relay-server/server.js`)

- `POST /api/feedback`: message (max 4,000 chars), category (`bug` | `confusing` | `idea`), optional screenshot (JPEG, max 1.5 MB after compression), app version, build number, runtime version, platform, tester-build flag, current screen, the last 50 breadcrumbs.
- `POST /api/diagnostics`: a batch of up to 100 events. Each event is one of `crash`, `interaction` or `flow`.
- Both are off unless `REPORTS_ENABLED=true`, rate-limited per IP, size-capped, and validated and sanitized in the same way as the existing `/api/beta/error`. Secrets and tokens are redacted from messages and stacks.
- The existing `/api/beta/error` route and the QA-only `betaErrorLogger.ts` are replaced by `/api/diagnostics`. The old route stays for one release so older builds don't fail loudly, then it is removed.

### GitHub issue creation

The relay uses a fine-grained token (`REPORTS_GITHUB_TOKEN`) scoped to `pantryrun-reports` only, with Issues and Contents read/write.

- **Feedback:** one issue per report, labels `feedback`, `needs-triage` and the category. A screenshot is committed to `screenshots/<yyyy-mm>/<random id>.jpg` in the private repo and embedded in the issue body.
- **Crash:** grouped by fingerprint (error name + top stack frames with line numbers stripped). The first occurrence opens an issue with labels `crash` and `needs-triage`. Later occurrences add a comment with the new device and app version, and update an occurrence count in the title, so a crash loop doesn't flood the repo (at most one comment per fingerprint per hour).
- **Interaction problems:** grouped by screen + control + kind, using the same issue-or-comment rule. Labels `interaction`, `needs-triage`.
- **Flow events:** not issues. The relay keeps rolling 7-day aggregates on disk and opens one "Flow report — week of …" issue each Monday, labelled `flow`.
- If GitHub is unreachable, the relay queues the report on disk and retries with backoff. Reports are never dropped silently: after 24 hours of failure they are logged to stderr.

### Triage (scheduled Claude task)

Runs **once a day**. It reads open `needs-triage` issues in `pantryrun-reports`, crashes first. For each one it:
- sets a severity label (`sev:critical` | `sev:high` | `sev:low`) and an area label;
- closes duplicates and links them to the original;
- comments with the likely cause and the files in `pantryrun` involved;
- removes `needs-triage`.

It changes no code, and writes a short summary of what it triaged. On a new weekly flow report, it adds a comment proposing up to three flow changes, with the evidence for each.

## Part 3 — In-app diagnostics

### Consent

- A new setting, Settings → Privacy → "Share feedback & diagnostics".
- Store builds: off by default.
- Tester builds (`EXPO_PUBLIC_TESTER_BUILD === '1'`, set in CI's Android build step and read with the static `process.env.EXPO_PUBLIC_…` form): on by default, with a one-time notice the user can dismiss, and still switchable off.
- When it's off, nothing is collected or sent, except a feedback report the user deliberately sends from the button.

### Module

A new `src/diagnostics/` module replaces `betaErrorLogger.ts`. It has:
- **Breadcrumbs:** a ring buffer of the last 50 events (screen views, tracked presses, errors), kept in memory.
- **Crash capture:** the global JS error handler (`src/error-handler.ts`), unhandled promise rejections, and `ErrorBoundary`, each sending a `crash` event with the stack and breadcrumbs.
- **Native-crash heuristic:** a "session open" marker is written at launch and cleared when the app goes to the background. If the marker is still there at the next launch, the app sends a `crash` event of kind `unclean-exit` with the last saved breadcrumbs. Breadcrumbs are saved to disk every 10 seconds and on screen changes. This is an approximation: real native stack traces would need Sentry.
- **Interactions that don't register:**
  - *Rage taps:* a root touch observer that doesn't take over touches. Three or more taps within 1.5 seconds within 40 px of one another, on the same screen, become one `interaction` event with the screen and position.
  - *Slow or failed presses:* a `useTrackedPress(id, handler)` hook wraps important buttons (add item, check off, save, the Smart Swap actions, purchase, sync). It sends an event if the handler throws, or if its promise takes more than 3 seconds.
  - *JS freezes:* event-loop lag over 1 second, sent with the current screen.
- **Flow events:** screen views from React Navigation's state changes, plus tracked presses.
- **Privacy:** events carry screen names, control ids, timings, app/build/runtime versions and platform. They never carry item names, list contents, prices, free text or user ids. A random install id, regenerated if the user resets the app, lets events be grouped by device.
- **Delivery:** events are batched every 30 seconds or every 50 events, and crashes are sent immediately. They queue on disk when offline (max 500 events, oldest dropped first) and are sent with exponential backoff.

## Part 4 — Floating feedback button

- A small round button at the bottom left, clear of the add button and the tab bar, above other content. It can be dragged and remembers its position, and it's hidden while a screenshot is being taken.
- Shown in tester builds always; in store builds only when "Share feedback & diagnostics" is on.
- Tapping it captures the current screen first, with `react-native-view-shot` `captureScreen` (new dependency, which needs a new native build and runtime bump), then opens a sheet. The sheet has:
  - a message box (required);
  - a category: Bug / Confusing / Idea;
  - the screenshot thumbnail with an "Include screenshot" toggle, on by default;
  - Send and Cancel.
- On Send, the report is queued and sent (offline-safe), and a "Thanks — sent" toast shows. Failures retry in the background.

## Owner's one-time steps

1. Create the private repo `arshad1416/pantryrun-reports`, or let Claude create it.
2. Create a fine-grained GitHub token scoped to that repo only (Issues and Contents read/write) and put it in the Pi relay's environment as `REPORTS_GITHUB_TOKEN`, with `REPORTS_ENABLED=true`.
3. Redeploy the relay on the Pi.
4. Update the Play data-safety form before the next store release: crash logs, diagnostics and optional user-submitted feedback/screenshots, collected only with opt-in.

## Testing

- Relay: unit tests for validation, size caps, rate limits, redaction, fingerprinting, the issue-or-comment rule, the retry queue and the weekly aggregate. GitHub calls are mocked.
- App: unit tests for consent gating, the tester-build default, the breadcrumb buffer, rage-tap detection, `useTrackedPress` timing, the offline queue and the unclean-exit marker.
- Manual: a tester build on a phone sends one feedback report with a screenshot and one forced crash, and both appear as issues in the private repo.

## Build order

1. Part 1 (Google Home removal).
2. Part 2 (relay endpoints, GitHub issues, triage task).
3. Parts 3 and 4 (in-app diagnostics and feedback button), then a runtime bump and a Play internal-track build.

## Voice follow-up (separate project)

Gemini 4 Neon (via T3 Code) ranked: Android AppFunctions first (Android 16+ phones, local, keeps end-to-end encryption, gated by a Google preview program); a Google Tasks import second (the only path that reaches speakers, clunky phrasing); a hosted Connected Apps server last (needs server-side decryption). These claims about Google's late-2026 platforms are unverified and must be checked against Google's documentation before that project is planned.
