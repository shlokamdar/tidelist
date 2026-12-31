# Notion Desk Widget

Two small cards on your Windows desktop, **Today** and **Deadlines**, kept in step with a Notion list.

## 1. Open it

1. Unzip the folder somewhere you will keep it, for example `C:\Apps`.
2. Open **Notion Desk Widget.exe**.
3. Windows may say "Windows protected your PC", because the app is not signed. Choose **More info**, then **Run anyway**.

## 2. Connect Notion

1. In Notion's [connections page](https://www.notion.so/profile/integrations), create an internal connection that can **read, update and insert content**. Copy its key.
2. Open your list in Notion, choose **•••**, then **Connections**, and add your connection.
3. Copy the link to the list.
4. Paste the key and the link into the widget and choose **Connect**.

Your list needs these properties: `Task` (title), `Done` (checkbox), `Due` (date) and `Type` (select with `To-do` and `Deadline`).

The key is stored encrypted on your PC. Connecting also turns on **Start with Windows**, which you can untick in the tray menu.

## 3. Use it

- Click a box to mark a task done. **Undo** shows for 5 seconds.
- Type in **Add a task** and press Enter. It is due today.
- Press **+** on Deadlines to add one with a date.

- The third card shows the song playing in Windows, with previous, play/pause and next. After 5 quiet minutes it shows tonight's moon. To hide it, untick **Show music and moon** in the tray menu.

## 4. Move it

Drag it by the **Today** or **Deadlines** heading. It remembers where you leave it. To put it back, right-click the tray icon and choose **Reset position**.

## 5. Quit it

Right-click the tray icon (near the clock, maybe behind the **^** arrow) and choose **Quit**.

## 6. Remove it

1. In the tray menu, untick **Start with Windows**, then choose **Quit**.
2. Delete the app folder.
3. Press Win+R, enter `%APPDATA%`, and delete the **Notion Desk Widget** folder. It holds your encrypted key, settings and last saved list.
4. In Notion, delete the connection if nothing else uses it.

## For developers

```bash
npm install
npm start          # run
npm test           # date, list and Notion client tests
npm run test:app   # full app against a local mock (needs Playwright)
npm run package    # build dist/Notion Desk Widget-win32-x64 (needs Rust with the x86_64-pc-windows-gnu target, and MinGW)
```
