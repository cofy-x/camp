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

An ordinary wait can have a follow-up time. A due timer records an event. An existing Auto policy can judge follow-ups under its current delegation. Otherwise, the owner receives a reminder in Inbox. Exhausted cumulative allowances require explicit authorization.

### Reminders

Choose **Keep track** and **Set reminder…**. **Once** sends one Inbox reminder. Choose **Mark done…** to finish or **Snooze…** to set a new time. **More → Schedule follow-up…** remains available for Work with an automatic rule.

Work that has never run a session and has no delegated rule can also repeat **Daily** or **Weekly**. Review the next three eligible dates, the browser’s named time zone, the remaining follow-ups and the expiry before saving. The schedule keeps that zone if you travel. A missing local hour skips that occurrence. A repeated hour produces a single reminder.

Only one timer can be pending. After downtime Camp surfaces one overdue reminder within the authorization period. **Done for now** acknowledges it and schedules the next future date, skipping missed dates. **Pause reminders** cancels the outstanding timer. **Resume reminders** skips elapsed dates. **End reminders** keeps the Work open. Marking the Work done or stopping it ends the series. No model, Agent or Runner is required.

### File finished work

Open a finished item in **Completed** and choose **Archive Work**. It leaves the ordinary lists and Desktop results. Choose **Archived** to search it, review Activity, open its exact saved versions in Files or start related work. **Restore to Completed** returns it to the list without running anything. Resolve any outstanding delivery first. Filing keeps the original files, interrupted captures, approvals and receipts. [Compressing older private sessions](install.md#compress-older-runner-sessions) is a separate local operation.

### Scheduled AI work

For a daily stock report, save a goal with **Keep track**. A useful goal might be “Read inventory.csv, list products below their minimum and append a dated section to shortages.md. Preserve previous sections.” Put the input in the Room’s shared files. Use **Set reminder…** if you just want a nudge.

1. Open the saved Work and choose **Schedule AI…**. Choose one Agent, the first local time, the cadence and how many runs to allow. A writer can edit the shared project and run permitted commands. A reader can return an assessment.
2. Choose **Preview schedule**. Review the goal, dates, time zone, machine, model and request limits. For example, four runs at eight model requests each allow at most 32 requests. A request is one model call, so this limit cannot guarantee a specific bill. **Review allowance…** lets you change the Work limits before committing.
3. Choose **Authorize schedule**. You can close the browser. Leave the Server and assigned Runner running. Each start gets a fresh session with the latest shared version at queue time. Each successful session saves its own result. Review the latest one in Work and earlier sessions in Activity.

The owner can schedule an open item without attached file versions, followed conversations, a pending question, a rule, an existing timer or external delivery. The schedule uses your saved completion criteria for each run, falling back to the goal. The last successful run completes the Work. Choose a new Work for a different project or goal.

| Situation | What happens |
| --- | --- |
| The Server was off | Camp can queue only the latest missed start, up to one hour late. Older dates are skipped. |
| **Waiting for space** | Check the named machine and leave at least 2 GiB free. The timer stays pending. No requests are reserved for the next start. After recovery Camp rechecks the latest due time and the original expiry. |
| Another scheduled writer is using the same Room files | **Waiting for files** keeps the timer pending without reserving calls. Once the files are free, Camp checks the time and permissions again and uses the latest saved version. Readers and unrelated Rooms can continue. |
| The Runner is offline or busy | One admitted session waits on the approved Runner until expiry. It keeps its saved baseline. Later dates are skipped while that session is open, even if it is waiting for an answer. |
| A run needs help | Answer in Inbox or review the interrupted session in Work. Camp holds future starts until the current session succeeds. It never silently reruns an uncertain attempt. |
| Permissions change or the result misses the goal | Open Activity to inspect the reason. End the blocked schedule before deciding on a new one. Previous results stay available. |
| You need a break | **Pause schedule** holds future starts. **Resume schedule** skips elapsed dates. **End schedule** removes future starts. These controls leave an admitted session alone. **Stop** also cancels current work. |

Skipped dates use no allowance. Camp keeps the original cadence until it runs out of authorized starts or time. Expiry ends the schedule. If the first turn of a scheduled session has never been claimed, Camp cancels that session and frees its reserved requests. If an interrupted session still needs review after expiry, choose **Review authorization…** before deciding whether to continue. Increasing an allowance or renewing Work later never restarts an expired series.

### Room rules

Open **Work → More → Rules in [Room]…**. In a fresh Room choose **Use stock template**. The disabled draft selects you and an available writer when the choice is clear. Review the Agent, access and limits. **Observe** spends assessment requests without starting Work. **Auto** can change Room files. Choose a mode and **Save Policy** to activate it.

Send a regular top-level post such as `STOCK: badges, target 36, available 13`. The Server checks the exact prefix before requesting a new assessment. The rule asks for 23 badges in `restock.md`. The writer retains its approved write access to the whole Room. The template allows one task and four assessments per UTC day, with no comment delivery. A top-level message starts its own conversation. Replies supply context only to that thread. A discussion-only post starts no assessment.

Review the last request in the rule editor or open **Activity** for details. A blocked request has a decision in Inbox. **View context** shows the source, **Review rule…** opens its settings and **Mark done…** acknowledges a standalone blocked request without retrying it. Saving **Off** stops new assessments. Stop an active session separately from Work.

The Room's management menu holds source connections, automatic processing rules, shared notes and activity records. **Remember this…** prepares a shared note with the original message as provenance; saving it remains explicit. Notes have version history and are independent of any Agent. Configure [GitHub observations](github.md) here. Feishu connection is deferred and is not offered in the ordinary workflow. New source policies remain off until an administrator explicitly saves an Observe or Auto delegation. External messages, retrieved memory and Agent proposals cannot change permissions or allowances.

## Visibility and access

All Rooms, shared files and execution drafts are visible to the team. Execution drafts remain separate from shared Room files until final publication. Personal editing drafts, Inbox, reads and desktop layouts belong to each member.

Sharing an Agent lets teammates invoke it. Machine administration and source import still require owner/admin authority. Use **Set up AI…** on the desktop when no Runner is connected or **Help → Getting Ready** for model setup, Runner connection and an explicitly requested first task. Registration and self-test success do not establish real-model success.
