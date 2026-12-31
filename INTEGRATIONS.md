# Sources and integrations

Run the [web app and analyst host](README.md#quickstart) or [Dime for Mac](desktop/README.md) on your machine for one analyst. Keep both servers on loopback or behind your own access controls. The browser's workspace identity separates saved data but does not authenticate users. Anyone with access to this host may be able to use its configured connections.

## Bring research into a project

1. Open **Sources → Add source** and choose one file, note, film link, spreadsheet range, Drive file, Slack message or Notion page.
2. Give it a title. Keep an original HTTPS link if available. Use a normal link without embedded credentials, tokens or signed download parameters.
3. Select **Save source**. Check the imported rows or notes and open the original link to verify the evidence. The assistant can read saved sources across your projects. Relevant content may go to your configured model provider.
4. Use **Refresh** to read the same remote selection again or choose a replacement local file of the same type. You can change the title when saving the new version. **Edit notes** revises a note at its original link and timecode. Use **Older** and **Newer** to inspect previous values and titles.

On the web, the analyst host stores source versions, links and selections in `backend/data/sources.sqlite3` by default. Set `DIME_INTEGRATION_STORE` to choose another private absolute path. On Mac, use **File → Show Workspace in Finder** to locate the active workspace and **File → Export Saved Work** to [move source history](desktop/README.md#find-and-move-work). Treat the database and exported files as sensitive.

Removing a provider token disables future requests. Existing snapshots remain available. Dime does not crawl folders, monitor channels or sync in the background.

### Work with a snapshot

Use **Open version … in notebook** to query the displayed version. A source has two copyable SQL names. `src_<32-hex-id>` tracks the latest import. `src_<32-hex-id>_v2` keeps a query on version 2 after the next refresh. Opening a source also gives the assistant its version and table name.

- **CSV and TSV** use UTF-8. Start with one row of unique, nonempty headers. Blank values become null. Simple decimals become numbers. Codes such as `001` stay text.
- **Excel** accepts saved `.xlsx` files. Select a visible sheet or a range such as `Rotation!A1:E100`. Leave it blank for the first visible sheet. Formula cells need cached results. Dime never evaluates formulas or macros. Export dates as ISO text if formatting matters.
- **PDF** accepts unencrypted local files with selectable text. Choose one page or up to 20 consecutive pages, such as `3` or `3-8`. Leave the range blank to import a whole document of up to 20 pages. Refresh uses the same selection. Add a separate source to change the range. Passages retain their original page number and part. Check reading order against the original, especially for multi-column layouts. [Text extraction](https://pypdf.readthedocs.io/en/stable/user/extract-text.html) does not perform OCR on scans.
- **Markdown and plain text** accept UTF-8 `.md`, `.markdown` and `.txt` files. Each passage retains its start and end lines. Markdown headings beginning with `#` also identify sections. Text, embedded HTML and links stay literal. Importing a local file does not contact linked sites.
- **Film notes** pair a timecode and observation with a local file or HTTPS link. A timestamped external link can open a particular play. The external player controls seeking.
- **Limits** are 512 KiB per upload or provider response, 1,000 data rows or passages, 50 columns, 20,000 data cells and 1 MiB of normalized row JSON. Local notes allow 16,000 characters. Imported documents allow 32,000 characters of extracted text in passages of up to 4,000 characters. For larger sources, select a smaller range or create separate files.

On a tabular source, **Download CSV** exports every row in the selected version, including rows beyond the visible page. The file contains imported values. Formulas, formatting and other worksheets stay in the original. Text that could run as a formula when opened in a spreadsheet gets a leading apostrophe.

## Study film

Open **Film notes**. A linked clip stores its URL. **Open local video** plays a file on this device. For a local clip, Dime records the filename, size and modification time so it can check the file you choose later. Saved notes and file details may reach your configured model. Dime does not upload the video.

- Choose **Log this play** while reviewing a local video. Focus the player to use Space for play or pause and the left and right arrow keys to move one second. Use `[` and `]` to step through matching clips.
- **Import plays** accepts a project spreadsheet. Map the title, timecode, notes and video columns. Use a secure video URL per row or open a local video first and select **Local file**. Times can be `mm:ss`, `h:mm:ss`, whole seconds or Excel times. For numeric values, specify the unit. The timecode measures elapsed video time. Put the game clock in the title.
- Review the rows, search and select plays before importing. Dime skips duplicate times on the same video. If a request fails, **Retry** checks which plays made it into the project. Closing a partial import keeps those saves.
- **Save to notebook** adds the selected notes to a new or existing notebook. Each entry points to the version you reviewed. **Download subtitles** lets you preview the cues and download `Scouting.vtt` for the open video.

## Configure a provider

On a Mac, choose **Dime → Connections** or open Connections from the source or export dialog. Pick a service and paste the read or write token you need. **Save** updates the local service immediately. Keychain stores these credentials for all Dime workspaces on this Mac, including imported copies. To disconnect, choose **Remove** beside each saved token and save the change.

For a self-hosted workspace, set the variables below in the analyst host’s private environment, restart the host, then choose **Check again** in Dime. Keep secrets out of the browser, prompts and source links.

Dime checks whether a token is configured locally. It checks permissions with the provider only when you request an import, refresh or confirmed export. Replace expired tokens yourself. Dime does not provide an OAuth service or renew them.

| Provider | Import token | Optional export token |
| --- | --- | --- |
| Google Drive and Sheets | `DIME_GOOGLE_TOKEN` | `DIME_GOOGLE_WRITE_TOKEN` |
| Slack | `DIME_SLACK_TOKEN` | `DIME_SLACK_WRITE_TOKEN` |
| Notion | `DIME_NOTION_TOKEN` | `DIME_NOTION_WRITE_TOKEN` |

Use separate least-privileged credentials. Leaving all export tokens unset disables outbound exports.

- **Google**. Enable the corresponding API and supply an OAuth access token. Prefer [`drive.file` for app-authorized files](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). Pasting a link alone does not grant file access. Other options include `drive.readonly` for [Drive downloads](https://developers.google.com/workspace/drive/api/guides/manage-downloads), `spreadsheets.readonly` for [range reads](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get) and `spreadsheets` for [appends](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append). Use a direct file or Google Doc link for CSV, TSV, XLSX or plain text. Use **Google Sheets** and a named A1 range for native spreadsheets.
- **Slack**. Install an app in your workspace. Grant [history access](https://docs.slack.dev/reference/methods/conversations.history/) to the relevant channels with `channels:history` or `groups:history`. Invite the app to the channel. Paste the message permalink, including `thread_ts` for [replies](https://docs.slack.dev/reference/methods/conversations.replies/). Exports need [`chat:write`](https://docs.slack.dev/reference/methods/chat.postMessage/) and a channel link such as `https://workspace.slack.com/archives/C12345678`.
- **Notion**. Grant the connection [Read content or Insert content](https://developers.notion.com/reference/capabilities) and share the target page with it. A direct page link selects one [Markdown snapshot](https://developers.notion.com/reference/retrieve-page-markdown). Dime rejects truncated results. Exports [append a paragraph](https://developers.notion.com/reference/patch-block-children).

## Review an export

Choose **Export** on a note, notebook or dashboard, or **Export answer** under a completed response. Answer exports include cited values and limitations. Choose **This device** to download locally. Notes and answers use Markdown. Notebooks and dashboards also offer two other formats.

| File format | What travels with it |
| --- | --- |
| Offline snapshot (`.html`) | Results, sources, units and queries that open in a browser without Dime. |
| Excel workbook (`.xlsx`) | An overview and separate worksheets for tabular results. Numbers stay numeric where Excel can represent them safely. |
| Markdown (`.md`) | Text you can review, edit and paste elsewhere. |

A dashboard exports the pinned cells. Export the notebook for the full set. When a result is a limited page, the export contains the captured rows. Download the original table version from **Sources** for all imported rows.

On the web, **Share** in a notebook or **Share full notebook** in a dashboard opens a version review. A link includes every cell, query and saved result, including unpinned notes. Review those and any text or URLs you entered. Anyone who has the link and can reach the server can read and copy the snapshot. Localhost links only work on that computer.

- **Copy link** keeps the published version. **Update link** asks before replacing it with the current version.
- **Stop sharing** retires the link. Copies people have already saved remain available to them.
- Imported files stay with the owner. Readers get the saved rows and source labels. Use a template to run the queries against another set of files.

To reuse an analysis, choose **Download template** in the notebook. Review the queries, values written into filters and optional text. The `.dime.json` file omits source rows and computed results. Choose **Import template** in Notebooks to map the inputs to your project and inspect the queries before running them. A [Mac saved-work file](desktop/README.md#find-and-move-work) serves a different purpose and includes private source rows.

To send a copy to an app, choose the destination, paste the link and edit the title and text. **Review export** prepares a local preview. Check the exact link, range and contents. Only **Send to …** initiates the write.

| Target | Effect |
| --- | --- |
| Drive folder | Create a new `.txt` file named after the title |
| Google Sheets | Append the title and text as raw values in two adjacent columns, for example `Reports!A1:B100` |
| Slack channel | Post plain text with the title, up to 4,000 characters total |
| Notion page | Append the title and text as one paragraph |

Each confirmation is bound to the browser owner, destination and previewed contents. It expires after five minutes, a host restart or a change in Connections. An attempted send consumes it even on failure. If delivery is uncertain, inspect the destination before reviewing and sending again. The assistant has no provider write tool.

## Connect an external MCP client

After installing the backend Python requirements, configure a local stdio server in your MCP client. Replace the absolute paths in this example with your checkout and warehouse paths.

```json
{
  "mcpServers": {
    "dime": {
      "command": "/absolute/path/dime/backend/.venv/bin/python",
      "args": ["-B", "/absolute/path/dime/backend/analyst/integration_mcp.py"],
      "env": { "DIME_WAREHOUSE": "/absolute/path/dime/backend/data/warehouse.duckdb" }
    }
  }
}
```

The client launches a local child process. No port, web host or model key is needed. The adapter exposes `get_team_leaders`, `get_player_ratings`, `get_lineup_leaders`, `get_shot_chart`, `get_historical_leaders` and `get_cap_table`. Try `get_team_leaders` with `{"stat_category":"AST","season":"2024-25"}` for a covered season.

Only those six warehouse reads are available. The adapter excludes raw SQL, Python execution, web search, project data, imported sources and writes. Use `integration_mcp.py` for external clients. The analyst host's internal bridge has broader permissions.
