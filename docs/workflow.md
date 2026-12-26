# Daily workflow

[Install Camp](install.md) on your machine. Create the first account and keep the default team name if you use it alone. Work, discussion and text editing are available immediately. Keep the Server and your paired Runner online for unattended execution. See [Background services](install.md#background-services) for restart and service options.

## Check your desktop

Camp opens a single window on the desktop. It restores your layout in the same browser. Move or resize the window, double-click its title bar to fold it, or zoom to fill the screen. Use the campfire in the application toolbar, **Desktop** in the Control Strip or **Window → Show Desktop** to get back, even after closing the Camp window.

- **Needs me** lists questions, reviews and problems you can act on. Select a row to respond in context. The unread count at the bottom opens Inbox activity.
- **In progress** shows work that is queued, running or publishing results. Select a row to inspect progress or stop the work.
- **Recent results** opens a file at its saved version or takes you to the Work containing a written report. Use **Sources** in Files to switch folders.
- The status bar shows the connected Runner or a count of available machines. Select it to inspect the Runner or open the list. If updates pause, check the connection before relying on the last known activity.

The lists start with up to two entries each. **Show more** expands the preview. Select a section heading to open Inbox, Work or Files. The counts include items beyond the preview.

The Control Strip switches between the desktop and other open windows. **Show All Windows** offers a keyboard-accessible overview. Switching between Work, Inbox and Files keeps drafts in one shared window. Closing that window closes all three views.

## Start with Work

1. Write a goal in **What needs to happen?** on the desktop. Shift+Enter adds a line. Press Enter or choose **New work…** to review the private draft in Work. You can switch back to the desktop and continue typing there. Choose **Keep track** to save it for later. The first Room is ready to use. If you have several Rooms, the form names the destination. Select another Room in the toolbar or use **More → New work…** to choose one.
2. To run a job, use **Settings → Getting Ready**. Configure a model on the Server, connect a Runner and assign an Agent to the Room. You can keep a personal Agent on your private Runner. Open **Agents…** or **Runners…** in Settings to change the configuration later.
3. Select **Delegate to AI** on a new goal or **Delegate to AI…** on a tracked item. Check the Agent, file access, allowance and completion setting. Choose **I'll confirm** if you want to accept the result yourself. **Start work** authorizes execution.
4. Return to **My work** to check other jobs. Use **View progress** to inspect a running job. **Stop work…** stops the entire work item and prevents new follow-ups. Use **More → Linked conversations…** to unlink a conversation separately.
5. To find older work, select **Completed** or **All work**, enter part of the goal and choose **Find**. Search applies to the selected view and Room across pages. **Clear** restores the list.

## Take over from Inbox

**Needs me** shows current questions, assigned reviews and recoverable failures. The number beside Inbox counts those responsibilities. The dot indicates unread **Activity**. Reading a notification leaves decisions open. After answering, use **Next decision** or **Back to Inbox**. A reply to a paused execution continues within its remaining authorization. Starting a new execution requires a separate grant.

Select **Open next** for the first pending item on the current Inbox page. Discussion and Settings open in their own windows.

## Keep an exact file

Open a work item and choose **New Document…**. Give it a path, write the content and select **Publish Changes** when it is ready to share. Choose **Attach to Work…** and confirm **Attach** on the work item. Use **Attach File…** for an existing shared file in that Room. The attachment records the published version and path. The original stays available after a later edit or completion.

Publishing, attaching, marking the work done, approving a document and recording delivery are separate actions. Private drafts and unpublished checkpoints cannot be attached as published files.

## From discussion to results

1. **Discuss in a Room.** Choose an Agent by name to address your draft. Open **To** to add more. Camp also includes Agents you mention with `@` and counts each Agent once. Check the recipients, then choose **Send to Agent**. The message and replies are visible to the Room. **Reply in thread** keeps follow-ups with the original message.

   With Automation off, an ordinary message starts no Agent work. Choose **Post only** to suppress Agent work, automated assessment and context tracking even if the text mentions an Agent.

2. **Collect sources.** Attach files or select Files sources. Uploads retain the original. **Add to Message** prepares an unsent reference to an exact version. Use Markdown for readable documents. UTF-8 files can be viewed as source; other attachments remain downloadable as originals.
3. **Send work explicitly.** Read the result and exact saved files in the conversation. Check status describes configured commands, not business acceptance. **Ask agent…** prepares a cited follow-up that still needs a recipient and Send.
4. **Read or edit the result.** Work keeps the current outcome and exact saved files together. Files opens directly for reading. Edits autosave privately; **Publish Changes** creates a shared version. History and restore preserve earlier versions.

When a published file needs human approval, start a review from the file in Work or from **More → Human approval → Request Review…** in Files. Choose a reviewer for that exact saved version. Work shows the file's review status and opens the same review for the next action. The assigned reviewer can approve or request changes. After approval, the requester or an administrator can record delivery of the approved version. Find current review responsibilities in **Needs me** and previous decisions and deliveries through **Review history…** or the review discussion. Recorded document delivery fixes the approved version for the team.

Use **More → Add to Message…** and choose a Room to prepare a reference without sending. Original sources also offer **Create Working Copy…** with a Room choice. These commands retain the selected exact version while the menu is open.

File uploads and limits are described in the [upload contract](api.md#file-uploads); human decisions follow the [review and delivery contract](api.md#reviews-and-delivery).

## Work with Agents

Open **Work** or choose **Follow up…** on a message. Record the goal for later or explicitly delegate it to start work. The source message is retained as evidence; following later messages is an explicit choice. Before execution, confirm the participants, scope and finite allowance. Agents can hand off, ask a person and finish. Work continues after the browser closes.

Each work session uses a separate team-visible draft. Final publication checks the starting shared version. A conflict retains the draft for you to review and continue. Completing Agent work, publishing files, human approval and delivery remain distinct actions.

## Follow a matter

**My work** groups the current page by what needs you, what is in progress and what remains open. Recently finished items stay within reach on short lists. **Completed** includes cancelled work. **All work** includes team-visible work. **Open Room** opens the discussion containing the source. Earlier sessions remain available in execution history.

**View progress** opens the current Agent turn. If a question arrives, open it from **Inbox**. **Answer and continue** uses the remaining session allowance. If new context arrives while you type, review the saved answer against the updated Work before sending.

**Activity** on an item opens its progress timeline. **More → Work settings** holds allowance, completion and automatic follow-up. Reading records starts no Agent work.

**Result ready** means the latest execution produced a result you can open. A file review can continue after the matter has completed. An earlier file result opens its exact saved version. A new review request uses the current shared version, and a delivered review continues to point to the version it approved.

Describe the goal. New Work defaults to **When the goal is met**. Its authorized execution evaluates the saved goal or any more specific completion criteria you supplied. Camp applies the judgment after accepting the result and confirming any required effects. Choose **I'll confirm** to decide when the matter is complete yourself. If you accept completion before a configured GitHub delivery has a result, Work shows **Awaiting work result**. Use **Start work** to authorize the execution. **Awaiting delivery** means Camp is waiting for the required external receipts. Open **View delivery records** to inspect pending comments. GitHub code deliveries show their current step directly. The last confirmed receipt completes the matter automatically if the acceptance is still current. Personal Room defaults can propose a different choice, and saved work keeps its chosen mode until you change it. A business due date and the finite authorization expiry are separate settings. Detailed ceilings and policy settings are available when needed.

Answer the current question directly, read the result or stop the work. An answer continues the current session within its remaining allowance. Use **Work** in the navigation bar to return from Files while preparing a continuation. Closing the main window closes all its views. Starting another execution requires an explicit finite authorization. Stopping a matter prevents further follow-ups and cancels its current execution; the stopping state remains visible until cancellation settles. A lost response preserves the submitted request for recovery before another action.

Waiting can have a follow-up time. A due timer records an event. An existing Auto policy can judge follow-ups under its current delegation. Otherwise, the owner receives a reminder in Inbox. Exhausted cumulative allowances require explicit authorization.

Use **More → Set reminder…** to schedule a future Inbox notification. A matter with a linked rule offers **Schedule follow-up…** in the same menu. The optional waiting condition provides context for the reminder or follow-up.

The Room's management menu holds source connections, automatic processing rules, shared notes and activity records. **Remember this…** prepares a shared note with the original message as provenance; saving it remains explicit. Notes have version history and are independent of any Agent. Configure [GitHub observations](github.md) here. Feishu connection is deferred and is not offered in the ordinary workflow. New source policies remain off until an administrator explicitly saves an Observe or Auto delegation. External messages, retrieved memory and Agent proposals cannot change permissions or allowances.

## Visibility and access

All Rooms, shared files and execution drafts are visible to the team. Execution drafts remain separate from shared Room files until final publication. Personal editing drafts, Inbox, reads and desktop layouts belong to each member.

Sharing an Agent lets teammates invoke it. Machine administration and source import still require owner/admin authority. Use **Set up AI…** on the desktop when no Runner is connected or **Help → Getting Ready** for model setup, Runner connection and an explicitly requested first task. Registration and self-test success do not establish real-model success.
