# Local three-workspace rehearsal: presenter guide

**For a quick look around on Windows**, double-click `Open SteadRoute Preview.cmd` in the project folder. Use the bar at the top of Chrome to move between Participant, Provider, DOC workstation and Reviewer. The preview opens a separate fictional rehearsal, signs in offscreen as you first open each workspace, and keeps your place as you switch. Close its Overview window to end the preview. The full walkthrough below uses its own rehearsal data and lets you demonstrate sign-in and activation yourself.

Deployment plan step H7. A fictional rehearsal of the hosted demonstration on this computer only: the web entry (participant, provider, reviewer) and the DOC workstation entry share one isolated, fictional database. Nothing is deployed, emailed or sent outside `127.0.0.1`. It does not show real PostgreSQL, Railway, HTTPS, a real DOC device or network, tablet delivery, or real email.

| | Address |
| --- | --- |
| Web entry | <http://127.0.0.1:3100> |
| DOC workstation entry | <http://127.0.0.1:3101> |
| Participant C's Saguaro sign-in | <http://127.0.0.1:3100/participant/sign-in/5eed0002-0000-7000-8000-000000000001> |
| Professional sign-in (editor, reviewer) | <http://127.0.0.1:3100/professional/sign-in> |

## Start and stop

In PowerShell, in the project folder:

```powershell
npm run demo:rehearse
```

The first start takes under a minute. It creates the `.rehearsal\main` folder, the fictional baseline and the accounts, and ends with **Ready.** Later starts reopen the same folder. They never reset it and never repeat the setup. The terminal shows no credentials. Leave the window open.

To stop, press **Ctrl+C**, or type `stop` and press Enter. Wait for **Stopped. The rehearsal data is kept**. Don't close the window instead. Let the first start reach **Ready.** before stopping: interrupting it leaves an incomplete folder, which later starts refuse.

## First-time setup, offscreen (once)

1. **Get the credentials privately.** Off the projector, run `notepad .rehearsal\main\private\credentials.txt`. It lists:
   - the DOC workstation setup secret;
   - each account's email and password;
   - for the editor and reviewer, their authenticator setup key and recovery codes.

   The folder is ignored by Git. Never paste the file into chat, email, the repository or a screenshot.
2. **Authenticator codes.** Add the **editor** and **reviewer** setup keys to an authenticator app as time-based accounts, for example "SteadRoute rehearsal editor". If you don't want a phone, open a second PowerShell window, keep it off the projector, and run `npm run demo:rehearse -- --code editor` (or `--code reviewer`). It prints the current six-digit code.
3. **Browser profiles.** Create four Chrome profiles with these exact names. Chrome was tested; Edge and Firefox were not.
   - **SR DOC workstation**: normal width.
   - **SR Participant**: narrow the window to about 800 px wide (tablet size). Bookmark C's Saguaro sign-in address from the table above.
   - **SR Canyon Path editor**: normal width.
   - **SR SteadRoute reviewer**: normal width.

   Use one profile per person. Cookies on `127.0.0.1` are shared by both ports within a profile.

## Workspace switcher (optional)

The switcher is a small local page with four one-click buttons: **Participant**, **Provider**, **DOC workstation** and **Publication reviewer**. Each button opens that workspace in its own Chrome profile from step 3 above, so the sign-ins stay separate.
- **Active session:** the button reuses it.
- **Ended session:** the application's normal sign-in page appears.
- **DOC workstation:** it still opens only in the browser holding the approved workstation grant. Any other browser gets **DOC workstation required**.

The switcher stores and shows no credentials and reads nothing in the rehearsal's `private` folder. It changes nothing in the application, and works only while a rehearsal is running on this computer.

**One-time setup.** The four Chrome profiles from step 3, with exactly those names: **SR Participant**, **SR Canyon Path editor**, **SR DOC workstation** and **SR SteadRoute reviewer**. Optionally, create a fifth profile named **SR Presenter**; the switcher window opens there, otherwise in Chrome's last-used profile. The switcher never creates or changes a profile. A missing name is shown next to its button.

**Open it** in a second PowerShell window, after the rehearsal says **Ready.**:

```powershell
npm run demo:switcher
```

A small window shows the four buttons. For a rehearsal folder other than `.rehearsal\main`, add `-- --data .rehearsal\<folder>`. If Chrome isn't installed in the standard place, add `-- --chrome "<path to chrome.exe>"`. If you keep the rehearsal profiles in a separate Chrome data folder, add `-- --chrome-data "<that folder>"`. The switcher then reads the profiles there and opens its own window and every workspace in that same folder. To stop, press **Ctrl+C** or type `stop`. The rehearsal keeps running.

| Button | Chrome profile | Opens |
| --- | --- | --- |
| Participant | SR Participant | **My workspace**, or **Participant access** if C is signed out |
| Participant sign-in (Saguaro) | SR Participant | Saguaro's sign-in page (use it when C is signed out) |
| Provider | SR Canyon Path editor | The program workspace, or the professional sign-in |
| DOC workstation | SR DOC workstation | The facility work queue, the DOC sign-in, or **DOC workstation required** without the grant |
| Publication reviewer | SR SteadRoute reviewer | **Publication review**, or the professional sign-in |

Authorize the DOC profile as usual (step 2 below) before using its button. The switcher can't authorize a browser and doesn't try.

## Before each demo, offscreen (within 2 hours of it)

1. Start the rehearsal and wait for **Ready.** Optionally, in a second window, run `npm run demo:smoke` and expect **All 12 checks passed.** It changes nothing.
2. In **SR DOC workstation**, open <http://127.0.0.1:3101/workstation>. Paste the DOC setup secret, then choose **Authorize this browser**. The entry page now says "authorized … until" a time 2 hours away. Authorizing again later gives a fresh 2 hours and cancels the previous authorization.
3. Make sure Canyon Path's visitor wait is back to **7 days**. If an earlier run published 12, follow [Repeat the 7-to-12 change](#repeat-the-7-to-12-change) first.

## Live demo

**1. DOC workstation (SR DOC workstation)**

1. Open <http://127.0.0.1:3101>, choose **Facility staff sign-in**, and enter the Saguaro COIII's email and password.
2. **Sign in** opens **Facility work queue · Saguaro Demonstration Facility (fictional)**. Its rows are marked **Demonstration example** and are read-only.
3. Open a **Guest** window (profile menu, **Guest**) at <http://127.0.0.1:3101>. It shows "This browser is not authorized". Then open <http://127.0.0.1:3101/professional/sign-in>: **DOC workstation required**. Close the guest window.
4. **First activation only**, while C is still pending:
   1. Choose **Participant account activation and password reset**.
   2. Enter DOC number `A0007733` and choose code type **Activate account (valid 24 hours)**.
   3. Tick **I verified this participant's identity using the facility process.**, then choose **Issue code**. Say that the facility verifies identity and no tablet PIN is ever asked for.
   4. The code appears once.
5. In **SR Participant**, open the Saguaro bookmark and choose **Activate with a staff code**:
   1. Enter DOC number `A0007733` and the code.
   2. Enter a new password you choose (8 to 64 characters) twice.
   3. **Activate account**, then **Sign in** with that password. The page shows **My workspace**.

   Note the password privately; the rehearsal doesn't store it. **Repeat runs:** C is already active, so just sign in at the bookmark. If you forget the password, the COIII issues a **Reset password** code, and C uses **Reset with a staff code**.

**2. Participant (SR Participant)**

1. Choose **Find housing**. Enter ZIP `86442`, choose **Within 25 miles**, then **Find housing** under the search fields.
2. Under **Longest wait you would accept after arrival**, enter `14` in **Visitors, in days**, then **Apply filters**. Canyon Path Residence and Riverbend Transition House appear.
3. Choose **Compare** on both, then **Compare selected**. Visitors: Canyon Path is **Allowed after 7 days**, Riverbend **Allowed after 14 days**. Choose **Back to results**.
4. Choose **Save** on Canyon Path: "Saved Canyon Path Residence." On a repeat run it may already show **Remove**; leave it saved.
5. Change Visitors to `7`, then **Apply filters**. Only Canyon Path remains. The shortlist is private, and saving contacts no provider.

**3. Provider (SR Canyon Path editor)**

1. At the professional sign-in, enter the editor's email and password, then **Continue to authenticator**. Enter the code and choose **Verify authenticator code**. **Program workspace** opens.
2. Choose **Listing responsibilities**, then **Start a draft for Bullhead City, AZ**, then **Start a draft from version N**.
3. In **Program overview**, replace the text with the wording below, so the overview agrees with the new visitor wait and keeps outings at the first week:

   > A shared residence for people returning to the Bullhead City area. Work may begin on arrival. Personal outings begin after the first week, and family visits after 12 days.

4. Under **Waiting period for visitors**, choose **A confirmed number of days** and enter `12` in **Days after arrival**. For support, choose **Provider confirmation**, describe it as "Letter from the Canyon Path office about visitor timing (fictional)", and enter today's date as YYYY-MM-DD. Leave the other waiting periods as they are.
5. **Save draft**. The page says "Draft saved. Changed: Program overview, Waiting period for visitors", with **Now: … 7 days** and **If confirmed and published: … 12 days**.
6. Under **Support for: Program overview**, choose **Provider confirmation**, describe it as "Program description confirmed by the Canyon Path office (fictional)", and enter today's date. (The visitor wait's support is already recorded with its proposal.)
7. Tick **I confirm these changes are accurate…**, then **Submit for review**. The page says "Changed: Program overview, Waiting period for visitors". The draft is locked.
8. Back in **SR Participant**, choose **Apply filters** again with Visitors `7`. Canyon Path still appears, because nothing is published yet.

**4. Reviewer and participant (SR SteadRoute reviewer, then SR Participant)**

1. Sign the reviewer in the same way and choose **Publication review**. Open **Canyon Path Residence · Bullhead City, AZ · draft N**: it shows the previous and proposed overview, the previous 7 days, the proposed 12, and the support for each.
2. Tick all six confirmation boxes, then **Approve publication**. The page says "Version N is published for Canyon Path Residence".
3. In **SR Participant**, apply Visitors `7`: "No published programs match all of your criteria". Apply `12`: Canyon Path returns.
4. Open **Saved programs**, then **Canyon Path Residence**. The overview now reads "…Personal outings begin after the first week, and family visits after 12 days", **Visits** shows **Visits are allowed after 12 days**, and **Personal outings** still shows **Off-site personal outings after 7 days**.
5. If C's session ended after 5 idle minutes, sign in again at the bookmark. Professional sessions end after 15 idle minutes. At the end, choose **Sign out** in each profile.

## After the demo

Sign out in every profile. To end the DOC authorization early, open <http://127.0.0.1:3101/workstation>, paste the secret and choose **Revoke every authorization**. Stop the rehearsal with Ctrl+C or `stop`.

## What survives a restart

Everything in `.rehearsal\main` is kept:
- accounts and C's activation and password;
- saved programs;
- published versions, proposals and review history;
- the credentials file and the log.

The DOC authorization and sign-ins survive only until their own limits: 2 hours for the authorization, and 5 minutes (participant) or 15 minutes (professional) of inactivity. Nothing is reset automatically, and there is no reset command.

The fictional listings expire on the real clock. The start-up message prints the date they leave search (day 60 after their last confirmation, about 57 days after the first start). Publishing a change does not renew it. After that date, start a new folder.

## Repeat the 7-to-12 change

After a run, Canyon Path is published at 12 days. To repeat without a reset (about 3 minutes, offscreen):

1. As the **editor**, start a draft from the current version. Put the original overview back:

   > A shared residence for people returning to the Bullhead City area. Work may begin on arrival. Family visits and personal outings begin after the first week.

   Choose a confirmed **7** days for visitors with the same kind of support, and save. Under **Support for: Program overview**, record provider-confirmation support dated today. Tick the confirmation and submit.
2. As the **reviewer**, check that both the overview and the 7 days are proposed, then approve.
3. Check that the participant's 7-day search shows Canyon Path again. Its profile shows the original overview, with visits and outings both after 7 days.

These become two more reviewed versions, and the history keeps them.

**Fresh folder instead.** Run `npm run demo:rehearse -- --data .rehearsal\second`. This repeats the first-time setup with new credentials in `.rehearsal\second\private\credentials.txt`, and C is pending again. Use `--data .rehearsal\second` with `--code` and `npm run demo:smoke` too. The original folder stays as it is. Delete old folders yourself when you no longer need them.

## If something goes wrong

- **"Port … is already in use"**: another rehearsal or app is running. Stop it, or add `-- --web-port 3200 --doc-port 3201` and use those ports in every address.
- **"Another rehearsal process"**: it is already running in another window. Only one window can use a folder.
- **"a rehearsal lock whose owner cannot be read"** or **"replacement of a stale lock … did not finish"**: make sure no rehearsal window is open, then delete the `rehearsal.lock` folder (and `rehearsal.lock-takeover`, if present) inside the rehearsal folder yourself. A lock left by a stopped process is replaced automatically; an unclear one never is.
- **"… is a link or junction"**, **"… hard-linked"** or **"must be inside its .rehearsal folder"**: the folder or something in it points elsewhere, so nothing was written. Use a plain new folder, under `.rehearsal` or outside the project.
- **"first-time preparation did not finish"**: start a fresh folder (above).
- **An authenticator code is refused**: wait for the next code. Each code works once per account.
- **The window was closed abruptly**: one test recovered cleanly on the next start, but always prefer Ctrl+C or `stop`.

Automated checks: `test/rehearsal.test.js` and `test/browser/local-rehearsal.test.js`. Your own rehearsal with this guide has not been performed yet and is still needed.
