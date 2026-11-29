# Changelog

## 1.0.7 — 2026-11-29

- Default to explicit non-thinking requests for all four answer regions on the official DeepSeek endpoint; each region can still enable thinking independently.
- Add automatic DeepSeek parameter detection and a one-time migration from the old provider-default setting. Preserve explicit compatibility formats, saved per-region preferences, prompts, and credentials.
- Disable reasoning during connection tests. Clarify when provider defaults apply and disable ineffective switches until a supported format is selected.
- Verify outgoing requests and independent toggles for brief, detailed, image, and prediction answers, including migration and persistence.
- Add a manual cloud release workflow that builds an existing tag on Windows, verifies uploaded asset hashes, and publishes the portable ZIP without relying on a local large-file upload.

## 1.0.6 — 2026-11-29

- Replace the four default system prompts with structured brief, detailed, image-solving, and next-question prediction formats. They remain fully editable in AI 上下文.
- Upgrade unchanged v1.0.5 built-in prompts once; preserve user-edited prompts and existing background, credentials, and preferences.
- Publish the source as `outsourcing-ai-interview-assistant`, with architecture and development notes, a Codespaces development container, and Linux/Windows CI.
- Add a regression test covering default migration and preservation of explicit user choices.

## Local iterations before the public repository

The public Git history begins with an import of local v1.0.5. The entries below describe local development milestones; they are not reconstructed historical commits.

### 1.0.5

- Add a prediction panel to the right of detailed answers, with its own editable prompt, request cancellation, token limit, history field, and mobile display.
- Keep predicted questions separate from actual conversation context; allow predictions to be disabled.

### 1.0.4

- Expose complete brief, detailed, and image system prompts in the context editor, with individual reset controls and persistence.

### 1.0.3

- Preserve local visibility when switching window styles and provide a focus compatibility option for sessions.

### 1.0.2

- Improve model configuration validation and the DeepSeek preset and connection test flow.

### 1.0.1

- Apply the supplied W robot logo to the UI, tray, and Windows executable; add the glowing white window border and versioned portable directories.

### 1.0.0

- Establish the own-brand desktop application, text/image answering, speech service integration, local knowledge, session history, and paired mobile interface.
