# Cloud development

This repository supports source development and automated checks in a headless Linux environment. The desktop application and audio helper target Windows; a Codespace is not a hosted version of the desktop app.

## GitHub Codespaces

Open the repository, choose **Code → Codespaces → Create codespace on main**, and wait for `.devcontainer/devcontainer.json` to finish setup. It uses the official Node.js 24 development image and runs:

```sh
bash scripts/setup-cloud.sh
```

The setup script installs the pinned dependencies without downloading Electron, then runs syntax checks and unit tests. No model credentials are required. Run the same command in another Linux cloud coding environment with Node.js 24, including a cloud checkout used by Codex.

For an already installed environment:

```sh
npm run build
npm test
git switch -c feat/my-change
```

Commit and push the branch, open a pull request, and inspect the Linux and Windows CI results. Download the Windows build artifact from the Actions run for manual desktop validation.

## What needs Windows

| Suitable in headless Linux | Requires Windows validation |
| --- | --- |
| Prompt changes and migration tests | Electron GUI appearance and interactions |
| Model request/stream/cancellation logic with mocks | Native microphone and system-loopback capture |
| Storage, history, mobile service tests | Tray, global hotkeys, window focus and restoration |
| Documentation and source review | Window capture protection with each sharing application |
| Preparing a pull request | Portable EXE icons and the complete launch flow |

Do not infer Windows or meeting-platform behavior from a passing Linux test. See [DEVELOPMENT.md](DEVELOPMENT.md) for isolated Windows profiles and packaging.

## References

- [GitHub Codespaces overview](https://docs.github.com/en/codespaces/overview)
- [Official JavaScript/Node development images](https://github.com/devcontainers/images/tree/main/src/javascript-node)
