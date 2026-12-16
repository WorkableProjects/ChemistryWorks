# Config changes and to-do list: Oct 30

This covers everything changed in `js/config.js` during the Oct 30 session, plus the steps you still need to do so the new features (teacher grading, the new home screen and one-link tests) work on the live site.

---

## 1. `js/config.js` changes (already made)

You made these changes yourself and they're committed. Nothing else in `config.js` was changed by the new features.

| Setting | Before | Now | Why |
|---|---|---|---|
| `GOOGLE_CLIENT_ID` | `''` | `'179519385690-u3qo36gnublg8pmfve57uqtv0lm24e9r.apps.googleusercontent.com'` | Turns on real Google sign-in. |
| `GAS_WEB_APP_URL` | `''` | `'https://script.google.com/macros/s/AKfycbzPC-5Xv0b6XfVCKZ2xWQpK-WKgBQOHw2aGfneTcsPm-z3o9DvG42li3IVJ2RLcv0N7/exec'` | Where submissions are sent. This is the **second** URL. The first one (`…AKfycbzJsz0weq8…`) asked students to sign in to Google, so submissions never reached the sheet. Don't use it. |
| `SHEET_URL` | `''` | `'https://docs.google.com/spreadsheets/d/1yYGaYJAW_dDIUwu73nvUbgE78HbEQAdfVqupW6eKSWQ/edit?gid=0#gid=0'` | Powers the **Open Google Sheet** button in the admin panel. The admin Settings table shortens long values on purpose, so a cut-off URL there is normal. |
| `ALLOW_DEMO_SIGNIN` | `true` | `false` | Turns off the name/email "demo" sign-in now that Google sign-in is set up. |

### Optional settings worth considering

| Setting | Suggested value | Why |
|---|---|---|
| `ALLOWED_EMAIL_DOMAINS` | `['beaumontusd.k12.ca.us']` | Only accounts from that domain can sign in. Use the domain your **students'** accounts actually use; if they're on a different one (e.g. a student subdomain), list that instead or both. Leave `[]` to allow any Google account. |
| `ADMIN_ACCESS_CODE` | something other than `'chemadmin'` | `chemadmin` is the default and is written in the public repo and docs. It only hides the admin screens; your data stays protected by the `ADMIN_KEY` (step 3 below). Changing it still keeps casual visitors out of the admin panel. |

---

## 2. Update the Google Apps Script (required for grading)

The grading feature needs the new backend code (version **1.1.0**).

1. Open your Google Sheet, then **Extensions → Apps Script**.
2. Select everything in `Code.gs`, delete it, and paste in the full contents of `apps-script/Code.gs` from this repository. Save.
3. **Deploy → Manage deployments**, click the pencil (**Edit**) on your existing deployment, set **Version: New version**, and click **Deploy**.
   - Don't choose "New deployment": that creates a different URL and you'd have to change `GAS_WEB_APP_URL` again.
   - Keep **Execute as: Me** and **Who has access: Anyone**.
4. Check it: open this link in a private/incognito window:
   `https://script.google.com/macros/s/AKfycbzPC-5Xv0b6XfVCKZ2xWQpK-WKgBQOHw2aGfneTcsPm-z3o9DvG42li3IVJ2RLcv0N7/exec?action=ping`
   It should show `{"result":"success","version":"1.1.0"}`. If it still says `1.0.0`, the new version wasn't deployed (repeat step 3).

Your existing **Submissions** tab gets six new columns automatically on the next submission: Status, Final Score, Final Percentage (%), Grades (JSON), Graded At, Teacher Note. Old rows are kept.

---

## 3. Make sure the admin key is set (required for grading and publishing)

1. In Apps Script: **Project Settings** (gear icon) → **Script properties**. There should be a property named `ADMIN_KEY` with a long passphrase. If it's missing, add it.
2. On the site, open the admin panel (**Teacher / admin**, bottom-right of the home screen), go to **Settings**, paste the same passphrase into **Admin key**, and click **Save key**. Then click **Test connection**; it should say `Connected · v1.1.0`.
   - The key is remembered only until the browser tab is closed, so you'll paste it again in each new session.

Don't put the `ADMIN_KEY` value in `config.js` or anywhere in the repository.

---

## 4. Deploy the new site code (required)

All of the work from this session is on the branch **`claude/gifted-bell-fsbzh4`**. It includes your `config.js` changes from `claude/upbeat-mendel-xzy5y9`.

- Merge `claude/gifted-bell-fsbzh4` into whichever branch Netlify deploys (usually `main`), **or** point Netlify's production branch at `claude/gifted-bell-fsbzh4`.
- Wait for Netlify to finish deploying, then refresh the site.

---

## 5. Check that Google sign-in allows your site

In Google Cloud Console → **APIs & Services → Credentials** → your OAuth client → **Authorized JavaScript origins**, make sure your live site address is listed exactly, e.g. `https://your-site.netlify.app` (no path, no trailing slash). The one-link URLs (`/test?code=…`) need nothing extra.

---

## 6. Test everything once (about 5 minutes)

1. **Home screen:** open the site. You should see only the sign-in panel, with "© ChemistryWorks" bottom-left and "Teacher / admin" bottom-right.
2. **One link:** in the admin panel → **Library**, click **Copy student link** on a test. Open that link in a private window, sign in with Google, and the test should start immediately, with no code to type.
3. **Submission:** submit the test. A new row should appear in the sheet's **Submissions** tab with a **Status** value.
4. **Grading:** make a small test with a **Short answer** question (Builder → Add question → Short answer), publish it, take it as a student, then open **Grading**, enter points, and **Save**. The row in the sheet should change to **Graded** with a Final Score.
5. **Hidden score:** turn off **Show score to students** on a test. After submitting, a student should only see "Submission received".

---

## What's new (for reference)

- **One-link tests:** every published or bundled test has a **Copy student link** button in the Library, and after **Publish to Sheet** the builder shows the link with a Copy button. Students open the link, sign in with Google, and the test starts. Post it in Google Classroom or email it.
- **Teacher grading:** the new **Short answer** question type is graded by you in the **Grading** tab. You can also override auto-graded points, add a private note, and **Export grades** to a CSV for Aeries or Google Classroom.
- **Hide scores:** the per-test **Show score to students** switch. When it's off, students only see "Submission received".
- **Home screen:** a single login panel.
- **AI test guide:** [`docs/guide.md`](../../../guide.md). Give it to an AI to write tests in the right JSON format, then import them via Builder → Import JSON.

---

## Security limitation (for awareness)

The test file, including its answer key, is loaded into the student's browser. A tech-savvy student could find the answers using the browser's developer tools, and hiding the score doesn't change that. For high-stakes tests, rely on `short` (teacher-graded) questions, which have no answer key in the file except the optional `sampleAnswer` (leave that empty for those tests).
