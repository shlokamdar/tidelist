# Notes

## What's left
- [x] Stage 1: save tasks on the laptop, backups, export, import, switching with Notion
- [x] Stage 2: card system and look
- [x] Stage 3: the cards (Today, Deadlines, Moon, Now playing, Countdown, Quick note)
- [x] Stage 4: start screen and "Open Tidelist" window
- [x] Safe to share: check code and history for private details
- [x] Final test on Linux, and package
- [ ] The Windows checks below

## Windows checks still to do
The app was built on a Linux cloud machine, so these need checking on Windows. Seen working on the owner's laptop so far: the `.exe` starts, the cards sit at the top right with real tasks, the moon is right, and Now playing shows a real song with its art. Quit the version you use now, then test with a separate data folder: `Tidelist.exe --user-data-dir=C:\TidelistTest`
1. The `.exe` starts and shows the three-step start screen.
2. The cards stay behind other windows, also after a click, and are not in the taskbar or Alt+Tab.
3. **Win+D works** (confirmed on the owner's Windows 11 laptop with 2.1.3): the cards stay in view, and go behind the apps when they return. How it works is in `src/desktop.js`. Until 2.1.1 the package left out a file of `koffi`, so no Windows call ran at all; `scripts/package.js` now stops if it is missing.
4. At 100% transparency, boxes and buttons still react to clicks.
5. Now playing with music in Brave: play, pause, skip, close the tab, a site with no art. The helper that reads Windows' media session reads the song correctly; the buttons are not confirmed.
6. Export, Import and Restore open normal Windows dialogs.
7. Position and size are right at your display scaling, with one to four columns.
8. Focus timer and pet: the message by the tray icon appears when the time is up (`displayBalloon`, Windows only, so not tested from here).
8. Then without the switch: your version 1 setup opens still connected to Notion.
9. After a restart of the PC it opens by itself, and the list refreshes after sleep.

## Download page and releases
- The page is in `docs/`, served by GitHub Pages (Settings > Pages > branch `main`, folder `/docs`). Its pictures are the real cards with sample content.
- `docs/colour.js` and `docs/icons.js` are copies of the files in `src/`; a test fails if they differ. Copy them again after a change.
- The zip is not in the repo. Attach it to a GitHub release as `Tidelist-<version>-windows.zip`, then update the version in the download links in `README.md` and `docs/index.html`.

## What was blocked
- **Starting the `.exe`:** the Wine version available here crashed three times. Running a different copy was blocked by a safety check. Instead, the packaged code was started with Linux Electron, and the contents of the Windows folder were checked.
- **Notion's docs site and API:** not reachable from here. The API details come from Notion's official JavaScript SDK (5.35.2) and search results from developers.notion.com.

## Decisions
- No Notion IDs are in this repo. The first screen asks for the list link, finds the data source and saves both in the app's local settings.
- Uses Notion API version `2026-03-11`. `2026-12-01` is newer, but returns only titles unless every property is requested, and changes nothing this app needs.
- `Untitled`, no-date and overdue Deadline tasks also show in Today, because Today is every open task that is due, late or undated.
- Days are counted up to 13, then whole weeks (14 days is "2 weeks").
- The last saved list (`tasks.json`) is plain text in the app's data folder. The key is not in it.
- `koffi` is the only runtime dependency. Electron cannot place a window behind others, so it is used to call Windows for that.
- If Notion times out while saving, the app says "Not saved" and keeps your text. In rare cases Notion did save it, so check before pressing Enter again.
- Music: no npm package was a good fit (no controls, or a large closed binary from one author with few users). `helper/` is about 170 lines of Rust on Microsoft's own `windows` library. It talks to the app over a private pipe and has no network or file code.
- After the tab closes or music pauses, the last song stays for the rest of 5 minutes, then the card says "Nothing playing" or hides.
- The moon is worked out for right now, not for a fixed hour tonight. A quarter's name (such as "Last quarter") is used within 12 hours of the exact moment.
- `Area` is not set for tasks added from the widget, but it is kept when tasks are copied, exported or imported.
- People who already used version 1 keep Notion, their old data folder (`Notion Desk Widget`), and music and moon as two cards. The music card hides when nothing plays, like before.
- Subtasks: on the laptop they are part of the task. In Notion they are to-do blocks at the top level of the task's page, which needs no extra column. They are read in the background, one page at a time, only when a page changed.
- Editing sends Notion only what changed. Changing a date that had a time makes it a plain date.
- Backups are the list as it was at the start of each day. Restoring first saves the current list, so it can be undone.
- "Fully transparent" cards keep 1% of their colour, because Windows can let clicks fall through completely clear pixels.
- If the cards are too tall for the screen, the gaps shrink first, then the lists, then a second column is used, then everything gets smaller.
- The cards share one window, so the empty gaps between them may block clicks on desktop icons.
