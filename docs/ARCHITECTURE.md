# Architecture

## Modules

| Path | Responsibility |
| --- | --- |
| `src/main.js` | Electron lifecycle, window controls, IPC, service coordination, and the local `waibao://` protocol. |
| `src/preload.js` | Narrow renderer bridge; Node APIs are not exposed directly to the UI. |
| `src/model.js` | OpenAI-compatible requests, stream parsing, cancellation, context assembly, and model validation. |
| `src/prompts.js` | Four complete default system prompts and prompt normalization/migration. |
| `src/thinking.js` | Provider parameter selection and independent per-region thinking controls. |
| `src/storage.js` | Settings validation, credential persistence, session history, and knowledge lookup. |
| `src/voice.js`, `native/PracticeLoopback.cs` | Speech-service connections and Windows audio capture. |
| `src/capture.js` | Screenshot sources, caching, image fingerprints, and automatic capture coordination. |
| `src/mobile.js` | LAN pairing and synchronized phone controls and answers. |
| `ui/` | Desktop HTML, CSS, navigation, configuration forms, and session UI. |
| `mobile/` | Browser interface for paired phones. |
| `scripts/` | Syntax checks, isolated Node regression tests, and packaging. |

See actual filenames in `src/` when changing a subsystem; capture and identity helpers are split into additional modules.

## Answer flow and shared context

An actual question starts independent brief and detailed requests (when detailed answers are enabled). Text/voice questions may also start an independent prediction request. Each request receives the relevant snapshot of actual conversation history and the user's background, with its own system prompt. They do not share an implicit provider-side conversation: the app assembles the messages sent in each request.

Detailed answers may receive matching local knowledge excerpts. Prediction additionally receives recent actual questions and the brief prompt as an expression-style reference. Its system prompt keeps the prediction task and output format authoritative within that reference. Images use the image-solving prompt and require a model that accepts image inputs.

Results stream to their own regions. Predictions are stored separately from real answers and are excluded from later actual question history. Starting another question, clearing context, or disabling prediction cancels obsolete prediction work. A prediction failure must not replace the status of the main answer.

## Prompt customization and upgrades

`context.briefPrompt`, `detailPrompt`, `visionPrompt`, and `predictionPrompt` are complete replacements for the corresponding built-in prompt. Empty values normalize to defaults. User background is appended separately for all four regions; changing a system prompt does not remove that background.

`promptFormat: 2` distinguishes full replacement prompts from early supplemental style instructions. Older supplements are combined with a base prompt once. `promptDefaultsRevision: 2` upgrades exact, unchanged v1.0.5 defaults to the v1.0.6 structured defaults, while preserving edited text. Saving the revision prevents later intentional reuse of an old prompt from being migrated again.

## Data and runtime boundaries

Thinking is off in all four regions by default. The `auto` format recognizes the exact official `api.deepseek.com` host and sends `thinking.type: disabled` unless the relevant region is enabled. Connection tests always disable thinking when a supported format is selected. Unknown endpoints send no thinking extension automatically; users select a supported format before the four switches become available. An explicit `omit` selection uses provider defaults and disables the switches. `thinkingDefaultsRevision: 1` makes the old `omit`-to-`auto` migration run once; subsequent intentional `omit` choices and existing per-region preferences survive restart.

The default profile is `%APPDATA%\WaibaoAIInterviewAssistant`. `WAIBAO_AI_DATA_DIR` selects an isolated development profile. Credentials use Electron `safeStorage` on Windows; configuration and history are local files. Model, voice, question, relevant context, and image data are sent to the services selected by the user when those features are used.

The mobile service is for the local network and uses pairing. It is not a hosted public web application. Keep pairing and request validation in place when extending its interface.

Window capture protection uses Electron/Windows facilities. Focus compatibility and capture protection are separate settings. Actual sharing results depend on the capture application and need manual Windows testing; source checks do not establish invisibility in a meeting platform.
