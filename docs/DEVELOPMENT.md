# Development

## Windows setup

Use Git, Node.js 24, Windows x64, and the Windows .NET Framework C# compiler. `native/build.ps1` locates `csc.exe` in the installed Framework directories.

```powershell
git clone https://github.com/elbmoz/outsourcing-ai-interview-assistant.git
cd outsourcing-ai-interview-assistant
npm ci
npm run build:native
$env:WAIBAO_AI_DATA_DIR = Join-Path $PWD '.cache\dev-profile'
npm start
```

The explicit profile keeps development separate from the installed app. Do not copy real keys or personal history into test fixtures.

## Checks and packaging

```powershell
npm run build
npm test
npm run package:win
```

`build` performs JavaScript syntax checks. Tests exercise storage and migration, prompt assembly, model requests against local mock servers, prediction cancellation/history, mobile service behavior, capture state, voice handling, and window state helpers. They do not require real API keys or live model requests.

`package:win` generates icon sizes from `ui/logo.png`, compiles the native audio helper, and creates `dist/外包AI面试助手-<version>/`. Distribute the entire directory as a ZIP; the EXE alone is insufficient. Output is a portable build without an installer or code signature.

The GitHub CI workflow runs the source checks and tests on Linux and Windows, and uploads the Windows portable directory as a workflow artifact. Artifacts are build results, not tracked source files. For cloud setup, see [CLOUD_DEVELOPMENT.md](CLOUD_DEVELOPMENT.md).

## Change flow

```sh
git switch -c feat/describe-the-change
# Edit the source, then run the checks above.
git add src ui mobile scripts docs CHANGELOG.md
git diff --cached
git commit -m "feat: describe the resulting behavior"
git push -u origin HEAD
```

Open a pull request and include the problem, resulting behavior, and observed validation. Keep each commit reviewable. Use the repository's Issues to track work; the architecture notes and changelog preserve context for a later cloud session.

## Release checklist

1. Update `package.json`, the lockfile (`npm install --package-lock-only`), visible UI version labels, and `CHANGELOG.md` together.
2. Run syntax checks, regression tests, and Windows packaging with an isolated profile.
3. Verify prompt editing, actual request contents against a mock endpoint, history, prediction, and relevant GUI changes. Manually check audio devices and meeting-platform behavior when those areas change.
4. Commit and push the reviewed source. Create an annotated `v<version>` tag at that commit.
5. Open **Actions → Release Windows portable → Run workflow**, choose the existing version tag, and run it from `main`. The Windows runner checks out that exact tag, runs the checks and packaging, uploads the complete ZIP and SHA-256 file to a draft, verifies both remote digests, then publishes it. Existing public releases are never replaced. This avoids uploading a large binary through the developer's local network.

For a manual local release, ZIP the complete portable directory, compute its SHA-256, and attach both files to a GitHub Release. Describe what was verified and any remaining platform-specific checks.

Never publish `%APPDATA%` contents, `.cache`, keys, pairing data, personal background, or real session histories. The `.gitignore` excludes these and generated binaries, but the staged diff still needs review.
