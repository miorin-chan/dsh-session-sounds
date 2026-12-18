# Session sounds

[简体中文](README.zh.md)

Hear when a reply is ready or the assistant needs your input, even while you’re in another app.
Requires DeepSeek Harness Desktop for macOS in the 0.3.0 release line (`>=0.3.0-alpha.1 <0.3.1-0`).

## Set up alerts

To install from source, run `pnpm install --frozen-lockfile` in this directory to build the plugin.
Choose this directory under **Plugins → Add plugin** and enable **Session sounds**.

Open **Plugins → Session sounds**. If you installed this version through **Session Modular Improvement Plan**,
click the **Session sounds** title in that bundle to expand its settings.

| Alert | When it plays | Default |
| --- | --- | --- |
| Main session complete | The main session finishes a reply successfully. | Glass |
| Assistant question | The assistant is waiting for your answer. | Ping |
| Plan review | A plan is ready for you to review. | Ping |
| Approval request | An action needs your approval. | Ping |

Only requests still pending after 250 ms trigger the last three alerts.
Subagent completions, cancellations, and errors stay silent.

In each row, choose a macOS system sound or **Mute**.
Click **Preview** to hear the selected sound and click again to stop.
**Restore default sound** resets just that row.
Adjust the volume in macOS or disable the plugin to mute all alerts.

If the assistant has access to `session_sounds`, you can ask it to list, preview, or change sounds for this profile.
To import a new clip, choose the file yourself in the panel.

## Use your own sound

Select **Import audio** in a row and choose an MP3, M4A, WAV, or AIFF (`.aiff` or `.aif`) file.
Each file can be up to **5 MiB** and **5 seconds** long, as measured by the macOS audio decoder.
The plugin checks the file locally, saves a copy, and assigns it to that alert.
If the import or save fails, your previous setting stays in place.

While any row uses the sound, you can select it under **Custom sounds** in every row.
When the last row stops using it, the plugin removes its copy and leaves your original file untouched.
If the copy goes missing, affected alerts stay silent.
The panel flags the missing sound so you can import it again.

See [project documentation](docs/README.md) for verification commands.
