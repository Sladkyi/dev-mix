# devneya

devneya is a self-contained terminal interface for DeepSeek Harness (DSH). The [v0.1.0 release](https://github.com/Devneya/tui/releases/tag/v0.1.0) embeds an ordinary Node runtime and the frozen application dependencies inside one executable for each supported platform.

Linux and macOS x64/arm64 each passed all 29 mandatory finished-executable acceptance scenarios in the [release workflow](https://github.com/Devneya/tui/actions/runs/38966604548). Windows was omitted because native DLL qualification failed.

Each published platform archive includes a build manifest, an SBOM, license notices, and its finished-executable acceptance report. The release also supplies `SHA256SUMS`, signed build provenance, and native-library corresponding sources.

The selected build uses Chimney `@deepseek-harness-tui/dsh-tui@0.15.0` and DSH `@deepseek-ai/dsh@0.2.0-rc.2`. DSH RC.2 is a prerelease explicitly accepted for this build; it is not stable.

## Download and start

Download the archive for your operating system and CPU from [GitHub Releases](https://github.com/Devneya/tui/releases), extract it, and run the executable from your project directory. The executable is named `devneya` on Linux and macOS, and `devneya.exe` on Windows.

```sh
cd /path/to/project
./devneya
```

For a qualified Windows preview build, when available, open a terminal in the project and run:

```powershell
cd C:\path\to\project
.\devneya.exe
```

On Windows, double-click `start.cmd` in the repository root. It opens a nearby `devneya.exe` if present, or the local provider preview on a machine where it is set up. On a fresh checkout using WSL, extract the matching Linux `devneya` executable next to `start.cmd` and make it executable in WSL first. The launcher also recognizes Linux builds under `dist/`.

The current directory becomes the workspace. First launch does not download packages. In the published v0.1.0, use `/provider` to connect a provider and `/model` to select a model.

The development build opens a provider picker on first launch. Choose **DeepSeek** and paste your API key. devneya checks the connection, saves the key locally and selects an available model. Choose **Other provider** to configure a different endpoint, or **Skip for now** to explore the TUI offline. Use `/setup` to reopen setup.

The development build starts in English. Open **Settings → Appearance → Language** and press **→** to select **Русский**, or enter `/lang ru` from the prompt. The interface switches immediately and remembers your choice. Enter `/lang en` to return to English.

Press **Alt+M** or use `/model` to switch models. Type a model or provider name to filter, then press **Enter** or click a result. Recently used models appear first. If an older DeepSeek setup only lists Flash, open `/setup` and choose **Refresh DeepSeek models** once.

In the development build, DeepSeek amounts in CNY are shown in RUB using the [Bank of Russia's daily rate](https://www.cbr.ru/currency_base/daily/) when available. If the rate cannot be fetched, amounts are shown in CNY.

## Upstream rebuilds

The **Upstream rebuild** workflow checks the public npm `latest` versions of DSH and Chimney every six hours once it is on the default branch. A newer version of either component starts preparation of one frozen candidate for the four supported Linux and macOS targets. The workflow can also be run manually, including against the currently pinned pair.

The workflow verifies the upstream source tags and distribution patch inputs before freezing the npm lockfile. Changed patch inputs are listed in the failing job so they can be reviewed. Successful builds appear as workflow artifacts. Publishing a release still requires the standard native acceptance and release workflow.

## Commands

The command line includes the following modes.

```text
devneya [--cwd DIR] [--resume ID]
devneya privacy [--init | --preview] [--file FILE] [--config FILE]
devneya --version
devneya --help
devneya doctor [--json]
devneya repair
```

`--cwd DIR` chooses the project workspace. Without it, devneya uses the current directory. `--resume ID` resumes a saved session by ID. In the TUI, `/resume` opens the session browser so you can select a saved session. `doctor` reports embedded versions, platform, application paths, missing optional tools, and validation problems. `doctor --json` writes the same diagnostics in JSON without exposing credentials. `repair` rebuilds the extracted application runtime from the copy embedded in the executable; it preserves profiles, credentials, preferences, and sessions.

## Protected text requests

`devneya privacy` sends a single pseudonymized text request to an OpenAI-compatible Chat Completions provider. It asks a local Ollama model to find sensitive spans after masking known values. The cloud response carries temporary aliases. devneya restores exact aliases in the local output from a map kept in memory for that request.

Load the detector on your local Ollama server and initialize the configuration.

```bash
ollama pull qwen2.5:1.5b
devneya privacy --init
```

In `DEVNEYA_HOME/privacy.json`, `detector.url` points to Ollama, including the Windows host of a WSL session if Ollama runs there. `provider.url` points to the chosen API base, such as `https://api.example.com/v1`, and `provider.model` is its model ID. Set the API key in the environment variable named by `provider.keyEnv`. Add literal company names, codes and phrases to `sensitiveTerms`. Use `localOnlyTerms` for phrases that should stop external processing entirely. `--config FILE` selects an explicit configuration file.

```bash
devneya privacy --preview --file prompt.txt
devneya privacy --file prompt.txt
```

`--preview` runs the detector and prints the masked input locally. It works before the answer provider is configured. Pipe UTF-8 text on stdin or pass a file of up to 12 KiB, including pipe-separated or tab-separated tables. Tables with recognized headers mask identifiers, contacts and amounts. Masked amounts are opaque to the remote model, so arithmetic on those values belongs in local code. The detector selects from literal fragments in small blocks. If a valid result stays unanchored after a local retry, devneya masks that whole block. Credential patterns are permanently redacted. Model failures and local-only matches stop before sending anything to the answer provider.

This mode uses its own text request path outside the interactive chat session. The detector can miss unlisted sensitive facts. Use the preview and add project-specific terms before sending confidential text.

## Analytics plugin

Open `/analytics` to get a dedicated full-screen workspace. Browse project folders with the arrow keys or mouse, or type to filter the current folder. Highlight a UTF-8 CSV or TSV file to preview it locally. Press **Enter** to choose the file, select an analysis type, and use **Tab** to fill in its fields. Select **Run analysis** to send the file path and parameters to your selected model and view the result in chat. The preview itself stays local. Use **Esc** to go back.

Open `/skills` to browse the same workflows, or invoke one directly with the task and any relevant workspace files.

```text
/analytics-data-quality Check sales.csv for missing values and duplicate order IDs
/analytics-kpi Compare weekly conversion in funnel.csv using orders / visits
/analytics-report Turn the findings in analysis.md into a brief for the product team
```

The workflows start when selected by the user and use the session's normal tools and approval settings. Each bundled plugin has its own directory under [`runtime/plugins`](runtime/plugins/) containing a DSH `cordis.patch.yml` and the files it uses. The build embeds these directories, and the launcher supplies their patches to DSH at startup, including for previously initialized profiles.

### Build a business process diagram

In `/analytics`, press **Ctrl+D** to create the bundled [synthetic service-request log](runtime/plugins/analytics/examples/service-requests.csv) in the current folder. Press **Enter** on **Build BPMN locally**. The example contains eight requests and three observed routes, including a refusal and a return for clarification. It works offline without a model or YouGile account.

For your own data, select a CSV or TSV and choose **Business process (BPMN)**. Supply one row per event with a case ID, activity and timestamp. The form recognizes `case_id` / `task_id`, `activity` / `status`, and `timestamp` / `changed_at`. Enter a column's exact header to override detection. Timestamps need a date, time and zone, e.g. `2026-03-02T09:00:00+03:00`. A board export needs the status-change history for each task. A snapshot with only its current status can show only that single observation.

The plugin groups events by case, sorts them by time and uses file order to break ties. It reads the full UTF-8 table (up to 4 MiB, 50,000 events, 256 columns, 100 activities and 400 distinct transitions including boundaries). The editable BPMN 2.0 diagram shows observed steps, alternative transitions and loops. Start and end mark the boundaries of each recorded history. The graph combines observations across cases, so a connected path may combine steps from different routes. The report lists actual route frequencies, the median time from first to last observation, cases revisiting a step, and the transition with the longest median interval between events.

The `.bpmn` file is saved beside its source with a numbered suffix when needed. Open it in a BPMN editor. Read the summary again under **/project → Analysis results**.

## Assistant

Open `/assistant` for a full-screen chat with projects and conversation history. Select **New project** to give a project a name. Leave the folder field empty to create a private project under `data/assistant-projects/`, or enter the path to an existing project folder. Chats use the same local history and selected provider as the rest of devneya.

Press **Tab** to move between the message, projects, and conversations. Use **Ctrl+N** for a new conversation in the selected project, **Ctrl+O** for a new project, and **Ctrl+R** to rename the focused project or conversation. Press **Enter** to send, **Shift+Enter** for a new line, and **Esc** to return to the previous screen.

## Project overview

Choose **Project overview** on the launchpad, enter `/project`, or press **Ctrl+G** in Assistant to see the project's chats, files, and analysis results. Use **Ctrl+P** to switch projects and **Tab** to switch sections. Select **New chat** or a saved chat to open Assistant. Select a CSV or TSV under **Files** to open that table directly in Analytics.

When switching windows, project sections, folders, setup steps, or dialogs, the outgoing screen folds into a short ASCII line and the incoming screen opens from the center. The renderer samples terminal cells on a 90 fps clock and skips late frames when output backs up. Typing finishes the transition immediately. Set `DEVNEYA_REDUCED_MOTION=1` for instant switches.

Completed runs submitted from the Analytics screen are saved locally under `data/analysis-results/`. Select a result to read it. Model-assisted results also link to their original chat. Runs completed before this feature appeared remain in their chat history.

## НИИГАЗЭКОНОМИКА

The project overview opens three documentation-based workflows. Each starts its own saved conversation in the selected workspace.

- **1 — Вопрос по проекту.** Ask in your own words, get an answer with citations to the project documents, and ask follow-up questions in the same conversation.
- **2 — Проверить ошибку.** Describe the actual behavior. The assistant compares it with the original requirements. When the source quotation and discrepancy support confirmation, select **Ctrl+B** to draft a ticket in chat using the project template or the built-in fields.
- **3 — Пройти тест-кейс.** Describe what to test. The assistant builds a checklist from the documented requirements. Report each observation in writing, or type `/image path/to/screenshot.png` and press **Enter** to stage the screenshot. Press **Enter** again to submit it, with optional text. The selected model must accept image input. Use **Ctrl+←/→** to select a step. Each observation is marked pass, fail, or unclear, and the checklist survives a restart.

Keep the original requirements and any bug template in the selected project. Confirmation and checklist steps require a quotation from a local UTF-8 text document. Workflow state is saved under `data/project-workflows/` in the application root.

## Application data

All devneya-owned files live under one application root. Set `DEVNEYA_HOME` to an absolute, private directory to choose another root. The root cannot be a filesystem root or your home directory. An existing nonempty directory without devneya's ownership marker is refused, so devneya will not claim unrelated files.

| Platform | Default application root |
|---|---|
| Linux | `$XDG_DATA_HOME/devneya` when `XDG_DATA_HOME` is absolute; otherwise `~/.local/share/devneya` |
| macOS | `~/Library/Application Support/devneya` |
| Windows | `%LOCALAPPDATA%\devneya` (requires an absolute `LOCALAPPDATA`) |

The root separates replaceable runtime files from user data:

```text
<application-root>/
  runtime/<build-id>/   # extracted Node runtime and application code
  data/profiles/devneya/ # DSH profile and provider configuration
  data/sessions/        # saved DSH sessions and attachments
  tui/                  # TUI preferences, including language selection
  cache/
  logs/                 # diagnostics with secrets redacted
```

DSH-owned profiles and provider credentials are kept beneath `data/`; TUI preferences are kept separately in `tui/`.

The project workspace stays in the directory you selected. devneya does not reuse or modify an existing DSH installation, global packages, package-manager caches, or shell configuration.

## Update and uninstall

To update, replace the whole executable with the executable from a newer qualified release. Its embedded build identity selects the extracted runtime while the application root keeps profiles, credentials, preferences, and sessions separately. Use `repair` when the extracted runtime is damaged; it does not erase application data.

To uninstall, remove the executable and its downloaded archive. This leaves the application root in place. Removing the root also deletes devneya's settings, credentials, caches, logs, sessions, and extracted runtime. Project files remain in their workspace directories.

## External tools and optional capabilities

The bundled application runtime does not require system Node, Bun, DSH, npm, pnpm, or a package manager. Some integrations can use external programs or services, such as Git, ripgrep, Neovim, a browser, or an MCP server. Those capabilities are available only when the relevant program or service is installed and configured; they are not prerequisites for opening the basic TUI. A configured inference provider or local model server is needed to run a model.

## Supported platforms and signing

The release matrix is below. Every published Linux/macOS executable must pass all 29 mandatory acceptance scenarios. The build manifest and acceptance report record the exact runner image and tested OS; compatibility with older OS versions is not inferred.

| Target | Qualification baseline | Native CI environment |
|---|---|---|
| Linux x64 | Ubuntu 22.04; glibc 2.35 | `ubuntu-22.04` |
| Linux arm64 | Ubuntu 22.04; glibc 2.35 | `ubuntu-22.04-arm` |
| macOS arm64 | macOS 15 | `macos-15`; tested macOS 15.7.9 |
| macOS x64 | macOS 15 | `macos-15-intel`; tested macOS 15.7.9 |
| Windows x64 | Windows Server 2025; conditional preview | `windows-2025`; omitted unless fully qualified |

Windows is currently unqualified. Its bundled LibreOffice helper has unresolved native runtime dependencies, including Visual C++ runtime DLLs. A Windows download is supplied only when the release notes explicitly report successful qualification.

Linux and Windows executables are unsigned. macOS executables are ad-hoc signed and are not notarized. No paid signing is planned. Release notes state which targets passed acceptance; each platform archive records the exact bundled versions.

## Licenses and corresponding sources

Each platform archive contains third-party notices and an SBOM. The executable also embeds them under `runtime/<build-id>/legal` after extraction. A separate native-source archive contains the pinned native library sources, Rust dependency sources, build recipes and patches. The source index and original license bytes are tracked in [`third_party`](third_party/README.md).
