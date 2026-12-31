# Notes

## What's left
- [ ] Start the packaged `.exe` on real Windows (not done: see below)
- [ ] Connect it to the real Notion list (only a local mock was used)
- [ ] Do the Windows checks below and fix what they show

## Windows checks still to do
The app was built on a Linux cloud machine, so these have **not** been seen working:
1. The `.exe` starts and shows "Connect Notion" at the top right.
2. It stays behind other windows, also after you click it, and is not in the taskbar or Alt+Tab.
3. **Win+D: not confirmed.** The app makes the Windows desktop the owner of its window, which should keep it visible. If it does disappear, tray > Show brings it back.
4. After a restart of the PC it opens by itself, still connected.
5. Dragging works by the headings, and the position is right at your display scaling.
6. Right-click on the tray icon shows the menu.
7. The deadline date field shows day/month/year.
8. The list refreshes after sleep. The wake signal was only simulated.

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
- `Area` is not set for tasks added from the widget.
