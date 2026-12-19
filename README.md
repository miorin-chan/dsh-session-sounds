# Session sounds

[简体中文](README.zh.md)

Hear when a reply is ready or the assistant needs your input, even while you’re in another app.
Requires DeepSeek Harness Desktop 0.3.0 (`>=0.3.0-alpha.1 <0.3.1-0`) on macOS, Windows, or Linux.

## Set up alerts

To install from source, run `pnpm install --frozen-lockfile` in this directory to build the plugin.
Choose this directory under **Plugins → Add plugin** and enable **Session sounds**.

Open **Plugins → Session sounds**. If you installed this version through **Session Modular Improvement Plan**,
click the **Session sounds** title in that bundle to expand its settings.

| Alert | When it plays | macOS | Windows | Linux |
| --- | --- | --- | --- | --- |
| Main session complete | The main session finishes a reply successfully. | Blow | Windows Notify | complete |
| Subagent complete | A subagent finishes a reply successfully. | Mute | Mute | Mute |
| Assistant question | The assistant is waiting for your answer. | Submarine | Windows Ding | message |
| Plan review | A plan is ready for you to review. | Submarine | Windows Ding | message |
| Approval request | An action needs your approval. | Bottle | Windows User Account Control | dialog-question |

Only requests still pending after 250 ms trigger the last three alerts.
Subagent completions are muted by default; choose a sound for **Subagent complete** to hear them.
Turns that start only to handle subagent messages stay silent instead of playing the main session alert.
Cancellations and errors stay silent.

Each row offers **Mute** and the system sounds available on the computer running Desktop.
The table lists preferred defaults. If a preferred sound is missing, the plugin picks another local sound.
If no compatible system sounds are available, the default is **Mute** and you can still import a clip.
Moving a profile to another system keeps saved choices and uses local defaults for unavailable system sounds.

Click the play button to the left of the sound name to preview it.
Click again to stop.
**Restore default sound** is available only when the selected sound differs from the local default for that row.
Click it to clear the row’s saved choice.
Adjust the system volume or disable the plugin to mute all alerts.

Windows uses Windows PowerShell to play WAV files from the system Media folder.
Linux uses `pw-play` or `paplay` for Ogg and WAV files from installed sound themes, or `aplay` for WAV only.
After installing a player, restart Desktop.
Web-only sessions stay silent.

If the assistant has access to `session_sounds`, you can ask it to list, preview, or change sounds for this profile.
To import a new clip, choose the file yourself in the panel.

## Use your own sound

Expand **Import audio** below the five alerts.
Click the alert you want to change, then choose a file.
Each file can be up to **5 MiB** and **5 seconds** long.
On macOS, choose MP3, M4A, WAV, or AIFF (`.aiff` or `.aif`).
On Windows and Linux, choose an 8- or 16-bit PCM WAV file (mono or stereo, 8–192 kHz).
The plugin checks the file locally, saves a copy, and assigns it to that alert.
If the import or save fails, your previous setting stays in place.

While any row uses the sound, you can select it under **Custom sounds** in every row.
When the last row stops using it, the plugin removes its copy and leaves your original file untouched.
If the copy goes missing, affected alerts stay silent.
The panel flags the missing sound so you can import it again.

See [project documentation](docs/README.md) for verification commands.
