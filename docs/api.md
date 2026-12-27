[← Back to the readme](../readme.md)

# API

The complete, always current reference is at [voidbox.lyaxsh.com/docs](https://voidbox.lyaxsh.com/docs), and a running server gives its OpenAPI description at `/api/openapi.json`. This page is a map of the main routes.

All routes are under `/api`. "Auth" means a `Authorization: Bearer <JWT>` header.

## Authentication (`/api/auth`)
| Method & path | Purpose |
| --- | --- |
| `POST /login` | Email + password → JWT |
| `POST /magic-link/request` | Email a 6-digit code to any address, with the same answer for a known and a new one (name kept for older clients) |
| `POST /email-code/verify` | Exchange an emailed code for a JWT. A new address gets its account here (`new_account: true`) |
| `POST /finish-signup` | Name and optional first password, right after a new account's code |
| `POST /confirm/code`, `POST /confirm` | "Confirm it's you" with an emailed code or the password. Making an access token needs it, once per 15 minutes and login |
| `POST /check-email`, `POST /signup`, `POST /resend-verification` | Kept for pages opened before the update. They say nothing about whether an address has an account |
| `GET /verify-email?token=…`, `GET /magic-link/verify?token=…` | Legacy link-based verification and sign-in |
| `GET /me` | Current user profile and settings |
| `PATCH /change-name` | Update display name |
| `PATCH /secure-upload` | Toggle default storage mode |
| `POST /link-telegram/sendCode` | Start Telegram linking (phone number) |
| `POST /link-telegram/verify` | Confirm OTP and optional 2FA, save session |
| `DELETE /link-telegram` | Unlink Telegram |
| `POST /request-password-change` | Email a 15-minute reset link |
| `POST /reset-password` | Set a new password with the emailed token |
| `GET /queue-status` | Standard upload queue status (admins) |

## Uploads
| Method & path | Purpose |
| --- | --- |
| `GET /limits` | Max upload size and Telegram part size |
| `POST /upload/resumable` | Start a session `{name,size,mimetype,lastModified}` → `{id,offset,chunkBytes}` |
| `GET /upload/resumable/:id` | Session state and server offset |
| `PUT /upload/resumable/:id?offset=N` | Append a chunk (raw bytes); `409` with the real offset if out of sync |
| `POST /upload/resumable/:id/complete` | Finish with the same form fields as `POST /upload` |
| `DELETE /upload/resumable/:id` | Cancel and delete the session |
| `POST /upload` | Single-request multipart upload (files or text notes) |
| `GET /upload-progress/:uploadId` | Background transfer progress |

## Files, Previews & Media
| Method & path | Purpose |
| --- | --- |
| `GET /file/:slug` | Drop metadata |
| `GET /download/:slug` | Download or stream (Range supported) |
| `GET /thumb/:slug` | Thumbnail |
| `GET /note-content/:slug` | Text note contents |
| `GET /zip-list/:slug` | ZIP archive listing |
| `GET /video-preview/:slug/status`, `GET /video-preview/:slug` | Start / fetch the converted H.264 copy |
| `GET /media/:slug/tracks` | Audio and subtitle tracks |
| `GET /media/:slug/subtitles/:n` | Embedded subtitle as WebVTT |
| `GET /media/:slug/stream` | Converted stream (e.g. another audio track) |
| `POST /flag` | Report a drop for abuse |

## My Drops, Sharing & Trash (Auth)
| Method & path | Purpose |
| --- | --- |
| `GET /mydrops` | List your drops |
| `PATCH /mydrops/:slug` | Rename, move to folder, star, tag |
| `PATCH /mydrops/:slug/expiry` | Change expiry |
| `GET /mydrops/:slug/share`, `PATCH /mydrops/:slug/share` | Read / change access and invited people |
| `GET /shared-with-me` | Drops shared with your email |
| `GET /mydrops/trash`, `POST /mydrops/trash` | List trash / move drops to trash |
| `POST /mydrops/trash/restore` | Restore from trash (undo) |
| `POST /mydrops/trash/purge` | Delete picked items, or everything in trash, for good |
| `DELETE /mydrops/trash/:slug` | Delete a trashed drop for good |
| `DELETE /mydrops/:slug`, `POST /mydrops/bulk-delete` | Delete one / many drops |
| `POST /folders`, `PATCH /folders/:name`, `DELETE /folders/:name` | Create, rename, delete folders |
| `GET /notifications/active` | Active announcements |
| `GET /notifications/stream` | Server-Sent Events stream of announcements |

## Admin (`/api/admin`, admin only)
| Method & path | Purpose |
| --- | --- |
| `POST /verify` | Check admin access |
| `GET /stats` | Global counts and storage metrics |
| `GET /users`, `PATCH /users/:id`, `DELETE /users/:id` | List users; `verify_email` / `toggle_admin` / `unlink_telegram`; delete a user and their files |
| `GET /files`, `DELETE /files/:id` | List / delete standard drops |
| `GET /notifications`, `POST /notifications` | List / create announcements |
| `PATCH /notifications/:id`, `DELETE /notifications/:id` | Edit / remove an announcement |
| `GET /api/queue-stats` | Upload queue and memory diagnostics |
