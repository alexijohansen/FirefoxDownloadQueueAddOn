# A vibe coded Firefox Download Queue Manager

An addon that sequentially queues and automatically manages multiple file downloads to prevent browser performance degradation or rate limits on host websites.

# How to run

1. Open Firefox.
2. Visit: `about:debugging#/runtime/this-firefox`
3. Click **Load Temporary Add-on...**
4. Select the `manifest.json` file in your add-on folder.

## Features

- **Crash-Resilient Persistent Queue**: The download queue, retry queue, and queued links are automatically persisted to extension storage (`browser.storage.local`). If your machine or browser crashes, your queued downloads are preserved upon restart.
- **Check Download Folder (Remove Completed Files)**: Point to any folder containing downloaded files. The extension scans the directory (and subdirectories), matches completed files against your queue, and automatically removes any already-downloaded files from the queue while safely leaving incomplete (`.part` / `.crdownload`) files in the queue so they can finish.
- **Add Links with Queue Paused**: Easily queue up links while paused (via the "Add Links" button, right-click context menu, or page scraping) without starting downloads until you are ready.
- **Manual "Add Links" Tool**: Paste multiple URLs (one per line) directly in the options dashboard or via the popup to add them to the queue in bulk with a custom destination folder.
- **Queue Links via Context Menu**: Right-click any link on a page and select "Add Link to Download Queue" to add the file it points to into your download queue.
- **Scrape Page Links**: Right-click the page background and select "Queue All Video Links" to automatically queue all video links found on the page.
- **Auto Download Link Capture Mode**: For sites with no link you can right-click, where clicking a button starts the download. Switch on **Auto download link capture mode** in the toolbar popup, then click the site's download buttons as usual. Each download the page starts is cancelled at once, removed from Firefox's download list, and added to the end of the queue (into `download_queue/`, keeping the file name the site gave it). A notification confirms each one. Switch it off again when you're done, or every download you start in Firefox will be queued. The setting is remembered across restarts. See the limitations below.
- **Keyboard Shortcut**: Press `Ctrl+Shift+Y` to queue all file links on your current page.
- **Automatic Retries**: If a download fails or is interrupted, the addon puts it in a retry timer. It automatically attempts to restart the download up to a configurable number of times.
- **Failure Delay Cool-down**: If a download fails (either failing to start or getting interrupted), the queue pauses for 30 seconds before attempting to start the next download in the queue to avoid rapid-fire failures.
- **Clear & Individual Item Management**: Remove individual items directly from the queue or clear the entire queue with a single click.

## Auto download link capture mode: limitations

Capture mode saves the download's link and fetches it again later, when its turn
in the queue comes. That works for ordinary download links, but not always:

- **Expiring links.** Some sites hand out a download link that only works for a
  few minutes, or only once. If the queue doesn't reach it in time, that download
  will fail (and be retried until it gives up).
- **Downloads started by submitting a form (POST).** The queue can only repeat a
  plain link visit, not the form data the site expected, so these may fail or
  download the wrong thing.
- **Links that need the page open.** `blob:` and `data:` downloads are made
  inside the page and can't be fetched again, so capture mode leaves them alone
  and they download normally.
- **Very small files** may finish before the add-on can cancel them. Those are
  left as normal downloads and not queued again.
- Downloads started by the queue itself, or by other add-ons, are never captured.

If a site's downloads keep failing in the queue, switch capture mode off and
download from that site the normal way.

## Crash Recovery Workflow

If your machine or browser crashed during a download session:
1. Open the **Download Queue Manager** (via toolbar popup or Options page).
2. Ensure the queue is in the **Paused** state (it defaults to paused).
3. Add any new or re-scraped links to the queue if desired.
4. Click **Check Download Folder** (or **Filter by Folder** in the toolbar popup).
5. Select your download folder in the file picker.
6. The addon will scan your files, report how many matching files were found, and automatically remove them from the queue.
7. Review your remaining queue and click **Resume Queue** to continue downloading only the missing files!

## Configuration

To access the options dashboard:
1. Open up a new tab in Firefox and navigate to `about:addons`.
2. Click **Extensions** on the left.
3. Find **Download Queue Manager** and click the `...` menu.
4. Select **Options** (or **Preferences**), or click the settings cog icon in the toolbar popup.

This will open the settings dashboard where you can refresh your active queue and manage the following options:

- **Max Active Downloads:** Adjusts the number of files that are permitted to download concurrently. Setting it higher means faster total downloads but can stress bandwidth or trigger host rate limits. (default: 1)
- **Download Delay (ms):** The pause time after a download finishes before the queue automatically starts the next one. This prevents rapid-fire requests that can trigger anti-bot measures. (default: 5000ms)
- **Retry Delay (ms):** The 'cool-off' duration the add-on waits before attempting to resume a failed or interrupted download. (default: 30000ms)
- **Max Retries:** The maximum number of consecutive times the extension will attempt to re-initiate a failed download before ultimately giving up and removing it from the queue. (default: 10)
- **Scrape Extensions:** A comma-separated list of file extensions used by the "Queue All Video Links" context menu to determine which links to scrape off the page. You can add or remove any file types you want here. (default: `.zip, .7z, .mp4, .mkv, .avi, .mov, .webm, .flv`)

## Project layout

```text
manifest.json            Tells Firefox what the add-on is and which files to load
content_script.js        Runs in web pages: collects file links, remembers the last right-clicked link
shared/
  defaults.js            Default settings and constants, used everywhere
  url-utils.js           Small helpers for links and file names
background/              Runs the whole time Firefox is open and owns the queue
  background.html        Loads main.js
  main.js                Start-up: connects the parts below to each other and to Firefox
  settings.js            The user's settings, kept up to date from storage
  queue-store.js         The queue itself; the only file that changes it
  download-runner.js     Starts downloads, waits between them, retries failures
  download-capture.js    Auto download link capture mode: moves page downloads into the queue
  queue-actions.js       Adding pasted links and links found on a page
  folder-tasks.js        Downloading a whole folder listing
  queue-filter.js        Removing files that are already downloaded
  menus.js               Right-click menu entries and the keyboard shortcut
  messages.js            Answers requests from the popup, options page and pages
  badge.js               Toolbar badge and notifications
popup/                   The window that opens from the toolbar button
options/                 The settings and queue page
```

The popup and options page never change the queue directly. They either write a
setting to storage (the background notices) or send the background a message
(see `background/messages.js`).

