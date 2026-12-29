<p align="center">
  <a href="https://voidbox.lyaxsh.com"><img alt="VoidBox. Everything you keep. One place." src="docs/readme/hero.webp" width="100%"></a>
</p>

<h1 align="center">VoidBox</h1>

<p align="center">
  Free, open source cloud storage and file sharing, powered by Telegram.<br>
  A Google Drive alternative you can use online or host yourself.<br>
  Up to 8 GB per file, with no storage quota and no paid plans.
</p>

<p align="center">
  <a href="https://voidbox.lyaxsh.com"><b>Open the app</b></a> &nbsp;·&nbsp;
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#command-line">Command line</a> &nbsp;·&nbsp;
  <a href="#run-your-own">Run your own</a> &nbsp;·&nbsp;
  <a href="https://voidbox.lyaxsh.com/docs">API docs</a>
</p>

<p align="center">
  <picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/demo-still.webp"><img alt="Demo: upload two pictures, open one, make a link with a password, and open that link as the person who got it" src="docs/readme/demo.webp" width="100%"></picture>
</p>

## Why VoidBox

- **Big files, no quota.** Send files up to 8 GB each. Uploads continue after a lost connection or a page reload.
- **Sharing you control.** Every link can have its own password, end date and download limit. The person you send it to needs no account.
- **Preview almost anything.** Play video, read PDFs and code, and look inside ZIP files without downloading them.
- **Your storage, if you want.** Connect Telegram and files go to a private channel that belongs to you.

## A closer look

<picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/my-drops-light.webp"><img alt="My Drops: folders and files in a grid" src="docs/readme/my-drops-dark.webp" width="100%"></picture>

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/dashboard-light.webp"><img alt="Dashboard with storage, uploads and folders" src="docs/readme/dashboard-dark.webp" width="100%"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: light)" srcset="docs/readme/links-light.webp"><img alt="Links page listing every share link" src="docs/readme/links-dark.webp" width="100%"></picture></td>
  </tr>
  <tr>
    <td align="center">Dashboard</td>
    <td align="center">Every link you've shared</td>
  </tr>
</table>

## Where your files live

| | Standard | Secure |
| --- | --- | --- |
| **Stored in** | VoidBox's Telegram channel | Your own private "VoidBox Drive" channel |
| **Telegram account** | Not needed | Linked with a login code, plus your 2FA password if you use one |
| **Largest file** | 8 GB | 8 GB |

Files over about 2 GB are split into parts and streamed back as one file.

> [!NOTE]
> VoidBox is not end-to-end encrypted by default. The server relays your files and can read what it relays, in both modes. **Encrypted folders** are the exception: they are locked in your browser with a passphrase only you know.

## Features

Open a section to see everything in it.

<details>
<summary><b>Uploading</b></summary>
<br>

- Up to 8 GB per file, with no storage quota
- Pause and resume; uploads survive a reload, a lost connection or a server restart
- Many files at once, with progress and speed for each, while you keep using the app
- Drag and drop anywhere, upload whole folders, or paste files and screenshots with <kbd>Ctrl</kbd> <kbd>V</kbd>
- Fetch a file straight from a link, or import files from your own Telegram chats
- Spots files you already have, so you don't upload them twice
- Retries by itself when something fails, and warns before you close the tab mid-upload
- For each batch: choose storage, who can open it, a note, an end date, a folder and tags

</details>

<details>
<summary><b>Sharing and access</b></summary>
<br>

- **Restricted:** only you and the people you add by email
- **Only links you made:** each link has its own name, password, end date and download limit
- **Anyone with the link:** no account needed to view or download
- Share a single file, a whole folder, or a selection of files
- Several links to the same file, each edited or revoked on its own
- One page that lists every link, with bulk revoke
- The person opening a link sees who shared it and when it ends
- QR code to open a file on a phone
- Files can delete themselves: after 15 minutes, up to 30 days, or on a date you pick

</details>

<details>
<summary><b>Organising and search</b></summary>
<br>

- Folders inside folders, with colours and icons
- Tags, stars and saved searches
- Search by name, folder, tag or the text inside your notes
- Filter by images, videos, documents, archives, notes, starred, shared or expiring
- Grid and list views, remembered for each page
- Select many with <kbd>Shift</kbd>-click or <kbd>Ctrl</kbd> <kbd>A</kbd>, then share, move, download or delete them together
- Trash with undo; items stay for 30 days
- Export and import your folders, tags and stars as JSON

</details>

<details>
<summary><b>Previews and playback</b></summary>
<br>

- **Video:** instant seeking, audio track choice, embedded subtitles, and Continue Watching
- **Formats browsers can't play,** such as HEVC, are converted to H.264
- **Images and audio:** full-screen viewer with zoom, and a music player
- **PDF** in the page
- **Archives:** look inside a ZIP, extract archives into a folder, or download a folder as a ZIP
- **Code and data:** highlighted code, rendered Markdown, JSON as a tree, CSV as a table you can sort and filter
- Media page with all your photos and videos in one gallery

</details>

<details>
<summary><b>Notes</b></summary>
<br>

- Markdown with a live preview
- Drafts are kept if you leave the page or a save fails
- Version history for the last 30 days
- Search inside notes, and share them just like files

</details>

<details>
<summary><b>Encrypted folders</b></summary>
<br>

- Locked in your browser with a passphrase, before anything is uploaded
- 12 recovery words and a recovery file, in case you forget it
- Lock by themselves when you step away
- Locked contents stay out of search and statistics

</details>

<details>
<summary><b>Account and app</b></summary>
<br>

- Sign in with a password or a 6-digit email code
- Sensitive actions ask you to confirm it's you
- Dark and light themes, and a layout made for phones
- Keyboard shortcuts: press <kbd>?</kbd> for the list, or <kbd>Ctrl</kbd> <kbd>K</kbd> to search
- Notifications, including a warning before your files expire

</details>

<details>
<summary><b>For developers</b></summary>
<br>

- REST API with an [interactive reference](https://voidbox.lyaxsh.com/docs) and an OpenAPI description
- Access tokens limited to reading, writing or sharing
- Command line tool, [`voidbox-cli`](cli/README.md), with JSON output for scripts
- React and TypeScript in front; Express, MongoDB and ffmpeg behind

</details>

## Command line

You need Node 20 or newer, and a token from **Settings → Developer** in the app.

```sh
npm install -g voidbox-cli
voidbox login
voidbox put "holiday video.mp4" --link
```

All commands are in the [CLI guide](cli/README.md).

## Run your own

Use Node 24 LTS for the backend. You also need a MongoDB database, a Telegram bot with a channel, and an `api_id` and `api_hash` from [my.telegram.org](https://my.telegram.org).

```sh
git clone https://github.com/lyaxsho/VoidBox.git
cd VoidBox
cp .env.example backend/.env    # then fill it in

# Server, on http://localhost:4000
cd backend && npm install && npm run build && npm start
```

Then the website, in a second terminal in the same `VoidBox` folder. It opens on http://localhost:5173.

```sh
cd frontend && npm install && npm run dev
```

The example file is set up for your own computer. On a server, remove `VOIDBOX_LOCAL_DEV` and `REQUIRE_EMAIL_VERIFICATION` from `backend/.env` and set `NODE_ENV=production`. The [self-hosting guide](docs/self-hosting.md) covers every setting, Docker and HTTPS.

## How it works

```mermaid
flowchart LR
    A["Your browser<br/>or the CLI"] -->|upload in chunks| B["VoidBox server"]
    B -->|Standard| C[("VoidBox channel")]
    B -->|Secure| D[("Your own channel")]
    B --- E[("MongoDB<br/>names, folders, links")]
    C -->|stream| B
    D -->|stream| B
    B -->|preview or download| F["You, or anyone<br/>you shared with"]
```

The server keeps the temporary file only until Telegram has it. For fast downloads, an encrypted copy of a Standard file can stay up to 24 hours after it was last opened (`CACHE_GB=0` turns this off).

| Guide | What's in it |
| --- | --- |
| [Architecture](docs/architecture.md) | Storage, sharing rules, upload and download flows, project structure |
| [Self-hosting](docs/self-hosting.md) | Settings, running locally, deployment |
| [API](docs/api.md) | The main routes at a glance |

## Contributing

Found a bug or have an idea? [Open an issue](https://github.com/lyaxsho/VoidBox/issues). For code, fork the repository, make your change on a branch, run `npm test` in `backend`, and open a pull request.

## License
VoidBox is open source under the [GNU Affero General Public License v3.0](LICENSE). You can use, copy, change and share it, but if you share a changed version or run one as a service, you must publish its source code under the same license.

Two parts have their own terms:
- `cli/` is under the [MIT License](cli/LICENSE).
- `frontend/src/components/approved/` holds third-party components from React Bits, under [their license](frontend/src/components/approved/LICENSE.md). As an extra permission under section 7 of the AGPL, you may combine VoidBox with them and share the result.

## Credits

- Developed by [lyaxsho](https://www.github.com/lyaxsho) · [contact@lyaxsh.com](mailto:contact@lyaxsh.com)
- Assisted by [Tanmay Singh](https://www.github.com/tanmaysingh3856) · [tanmaysingh3856@gmail.com](mailto:tanmaysingh3856@gmail.com)
