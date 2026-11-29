# Engineering guide

This repository contains 外包AI面试助手 (Outsourcing AI Interview Assistant), a Windows x64 Electron application. Read `README.md`, `docs/ARCHITECTURE.md`, and `docs/DEVELOPMENT.md` before changing behavior.

## Working commands

- Use Node.js 24 and `npm ci`.
- Run `npm run build` for JavaScript syntax checks and `npm test` for regression tests.
- Windows: `npm run package:win` builds the icon, native audio helper, and portable application.
- Headless Linux: `bash scripts/setup-cloud.sh` installs dependencies without downloading Electron and runs source checks and tests. It does not launch the Windows GUI.

## Boundaries and compatibility

- Keep `productName`, `local.waibao.ai.interview`, and the `WaibaoAIInterviewAssistant` profile directory compatible with existing installations. The English repository/package name is `outsourcing-ai-interview-assistant`.
- `src/prompts.js` owns the four default prompts. Full user prompts replace defaults; background is appended to all four, matching knowledge only to detailed answers. Preserve custom prompts when migrating unchanged built-in defaults.
- Prediction is an independent request. Never insert predictions into actual conversation history or let prediction errors overwrite main-answer status. Cancel superseded requests.
- Keep Electron context isolation, sandboxing, the restricted preload bridge, and mobile pairing intact.
- Windows audio capture, focus, tray, global shortcuts, and screen-sharing behavior require Windows validation. Headless unit tests do not establish those results.
- Tests must use isolated temporary data directories and local mock services. Never modify a developer's real `%APPDATA%` profile or call a paid API during automated tests.

## Delivery and history

- Check the diff, run relevant checks, and describe observed results and remaining platform-specific validation.
- Never commit API keys, personal background, histories, pairing files, `.cache`, `dist`, `node_modules`, native binaries, or local screenshots containing private data.
- Update `CHANGELOG.md` for behavior changes. Release versions must match `package.json`, `package-lock.json`, and visible UI version labels.
- Use a feature branch and pull request for subsequent changes; do not rewrite published history. The initial import represents local v1.0.5; earlier iterations are documented in the changelog, not reconstructed as Git commits.
