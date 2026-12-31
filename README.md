# Tidelist

Small cards that sit on your Windows desktop, behind your other windows: tasks, deadlines, the moon, the song that is playing, countdowns, your week, a clock, a focus timer, a quick note and a pet with reminders. Pick the ones you want.

Free, with no account, tracking or ads.

**Website:** https://shlokamdar.github.io/tidelist/

**[Download for Windows](https://github.com/shlokamdar/tidelist/releases/download/v2.3.0/Tidelist-2.3.0-windows.zip)** (Windows 10 or 11, 64-bit)

[![Number of downloads](https://img.shields.io/github/downloads/shlokamdar/tidelist/total?label=downloads&color=9CBDEB)](https://github.com/shlokamdar/tidelist/releases)

## 1. Open it

1. Unzip the folder somewhere you will keep it, for example `C:\Apps`.
2. Open **Tidelist.exe**.
3. Windows may say "Windows protected your PC", because the app is not signed. Choose **More info**, then **Run anyway**.

## 2. Set it up

1. Choose where your tasks are saved. **On this laptop** needs nothing else.
2. Choose your cards.
3. Pick a look, then choose **Put it on my desktop**.

To change anything later, right-click the tray icon (near the clock, maybe behind the **^** arrow) and choose **Open Tidelist**.

## 3. The cards

| Card | What it does |
| --- | --- |
| **Today** | Tasks that are due, late or have no date. Click a box when done; **Undo** shows for 5 seconds. |
| **Deadlines** | What is coming up. Press **+** to add one. |
| **Moon** | Tonight's real phase, worked out offline. |
| **Now playing** | The song playing in Windows, with previous, play/pause and next. |
| **Countdown** | Days left to up to 3 dates. |
| **Quick note** | A small note that saves as you type. |
| **This week** | The next seven days, with what is due on each. Click a task to edit it. |
| **Clock and date** | Your time and date, plus up to three other places. |
| **Focus timer** | 15, 25 or 50 minutes of work, then a break. Windows shows a message when the time is up. |
| **Pet** | A whale, octopus or cat that reminds you of things, such as drinking water every hour. You choose what and how often. |

**To edit a task,** click its name. You can change the name, the date and whether it is a deadline, and add, tick or remove subtasks. Subtasks show under their task, where you can tick them. Click the count, such as 1/3, to fold them away or show them again.

**Icon prompt** writes a prompt in your card colours, to paste into an AI that makes images, so your folder icons match. It is also on the website. For any colour, you can type its hex code.

Under **Cards** you can reorder, rename, recolour or shrink each one, and change its options. Drag the widget by any card's title or empty edge.

## 4. Your tasks

> **Tasks on this laptop do not sync.** Export them before you uninstall Tidelist or change laptops.

Under **Tasks and data** you can:

- **Export** your tasks to a file, and **import** one. Importing only adds tasks; it never changes the ones you have.
- **Restore a backup** from one of the last 7 days you used Tidelist.
- Switch to **Notion**, and copy unfinished tasks across. The originals stay where they are.

### Using a Notion list (optional)

1. In Notion's [connections page](https://www.notion.so/profile/integrations), create an internal connection that can **read, update and insert content**. Copy its key.
2. Open your list in Notion, choose **•••**, then **Connections**, and add your connection.
3. In Tidelist, choose **In a Notion list**, then paste the key and the link to the list.

Subtasks are saved as a to-do checklist inside the task's own Notion page, so you can tick them in Notion too.

The list needs these properties: `Task` (title), `Done` (checkbox), `Due` (date) and `Type` (select with `To-do` and `Deadline`).

## 5. Privacy

- Tidelist goes online only if you choose Notion, and then only to `api.notion.com`.
- Your Notion key is stored encrypted on your laptop.
- Tasks and notes are plain files in your own Windows account, so anyone who can sign in as you can read them.
- Song details are only shown. They are never saved or sent.

## 6. Remove it

1. Export your tasks if you want to keep them.
2. In the tray menu, untick **Start with Windows**, then choose **Quit**.
3. Delete the app folder.
4. Press Win+R, enter `%APPDATA%`, and delete the **Tidelist** folder (**Notion Desk Widget** if you started with version 1).

## For developers

```bash
npm install
npm start          # run
npm test           # unit tests
npm run test:app   # the full app against a local mock (needs Playwright)
npm run package    # build dist/Tidelist-win32-x64 (needs Rust with the x86_64-pc-windows-gnu target, and MinGW)
```

To try it without touching your real data, start it with `--user-data-dir=C:\some\empty\folder`.

**Adding a card:** copy a file in `src/cards/`, change its `id`, `name`, `options` and `create`, and add a script tag for it to `src/index.html` and `src/panel.html`. The settings window builds its options by itself.
