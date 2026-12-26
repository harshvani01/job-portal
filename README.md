# Job fetcher

Finds job openings that suit your resume, picks a short list for you every day, and keeps track of your applications. It runs on your own computer. An AI key and your mailbox are optional extras.

## Start

You need [Node.js](https://nodejs.org) 22.13 or newer.

```
npm install
npm start
```

Your browser opens at http://localhost:4321.

1. **Profile:** choose your resume (PDF, Word or text), then correct what it found.
2. **Companies:** add the suggested ones, or paste a whole list of names.
3. **Jobs:** press **Check for new jobs**. Jobs appear as each site answers. The first check takes a few minutes, and later ones are quicker.

After that, leave it running. It checks every day at 8:00, puts up to 10 jobs in **Today**, and shows a Windows notification. If the computer was off or asleep, it catches up later. Under **Settings** you can choose other times, up to six a day, and have it start when you sign in to Windows.

`npm run check` does one check from a terminal instead.

## Run it in a container

Every change to `main` is tested and published as a container image for Intel and ARM computers. Once a month it's built again, to take in security fixes.

```
docker run -d --name job-fetcher -p 127.0.0.1:4321:4321 -v job-fetcher:/data -e TZ=Asia/Kolkata ghcr.io/harshvani01/job-portal:latest
```

Then open http://localhost:4321. To update, run `docker pull ghcr.io/harshvani01/job-portal:latest` and `docker rm -f job-fetcher`, then the command above again. Your data is kept in the `job-fetcher` volume, so it survives updates. It starts empty, separate from the `data` folder that `npm start` uses. Set `TZ` to your own time zone, so the daily check runs at the right time. A container can't show Windows notifications.

Keep the `127.0.0.1` part. The app has no login, so without it anyone on your network could open it, including your resume.

## What the pages do

- **Jobs:** every job found, on the left. The one you pick is on the right, with the skills you have, the ones you're missing, and the full description.
  - **Today** holds the day's picks: new arrivals first, at most three from one company, and each job only once. Later checks on the same day can add up to 5 more. **Good matches** are those scoring 65 or more out of 100.
  - Filter by date, place, company or years asked for, and hide companies you don't want.
  - **Copy all links** copies the links of the jobs in the list, one per line. **Copy for AI** copies up to 40 of them with their full ads and your profile, ready to paste into any AI, because an AI often can't open careers pages itself.
  - **Applying**, on each job, has messages for asking someone there to refer you, questions for an AI, a resume for that job, and links to look up pay, reviews and interview questions.
  - An ad that a company posts several times is shown once, with links to the others.
  - Keys: J and K move, O opens, S saves, A marks as applied, H hides, / searches.
- **Applications:** the jobs you saved or applied to, from "To apply" to "Offer". When you mark a job as applied, the app plans a follow-up nine days later and writes the message for you. What's due shows at the top of the page and in the morning notification. You can add jobs you found elsewhere, and download everything as a spreadsheet. The link fills in the rest of the form, except for sites that don't allow it, such as LinkedIn.
- **Companies:** type or paste any number of names or careers links. The app matches them to a list of about 22,000 careers pages, and looks for the rest on the companies' own websites. A company it can't read is followed by name, and its jobs come in from job boards and alert emails. You can also run a wide search across about 13,000 more companies. It takes around 30 minutes and can be stopped and continued. When a site suddenly lists far fewer jobs than before, the app warns you that the site may have changed.
- **Skills:** how many more good matches each missing skill would give you.
- **Alerts:** connect a mailbox, and the app reads your job alert emails with every check. See below.
- **Profile:** your titles, places and skills, your resume, and your usual answers for application forms, ready to copy from any job.
- **Settings:** when to check, your AI key, how to connect an AI assistant, and where your data is copied to.

## Job alert emails

Some careers sites refuse the app, and LinkedIn, Naukri and Indeed don't allow it. All of them will email you new jobs, so the app reads those emails instead.

It works with Gmail, Yahoo, iCloud, Zoho, Fastmail and other IMAP mailboxes, using an app password that you can cancel at any time. Outlook.com doesn't allow this, but you can forward its alerts to Gmail. The app looks at who sent your recent emails and their subjects, and opens only those from job sites or with words like "job alert" in the subject. Nothing is changed, sent or marked as read.

These emails give only the title of a job. Paste the text of the ad at the bottom of that job, and the app can score it properly and an AI can help you apply. Links in emails can hold your address or a key to your account, so the app never gives those to an AI.

## AI help with a job

**Ask an AI about this job** answers four things: whether the job suits you, a cover letter, interview preparation, and any question from the application form. Without a key, the button copies the question with the ad and your resume, to paste into the AI you already use.

With a key from OpenAI, Anthropic, Google Gemini or any service that accepts the OpenAI format, the answers appear in the app. A key also lets you make a resume for each job, as a Word file.

- The AI may only use what your resume and profile say. In a resume, the app checks every line for numbers, skills and names that aren't there. It puts your own words back, or removes the line, and tells you. For letters and form answers it lists what to check.
- That can't catch every exaggeration, so read the result before you send it.
- Your name, email, phone number and links aren't sent. The rest of your resume and the ad are, and only when you press a button.
- On Gemini's free plan, Google's reviewers may read what is sent. Use a key with billing turned on.

## Use it from your AI assistant

GitHub Copilot, Claude Code, VS Code and other assistants on your computer can use the app directly, through the Model Context Protocol (MCP). Connect one while the app is running:

```
copilot mcp add --transport http job-fetcher http://localhost:4321/mcp
claude mcp add --transport http job-fetcher http://localhost:4321/mcp
```

Then ask it things like "Which of today's jobs should I apply to first?" or "I applied to the Stripe one, remind me on Friday". It can read your profile, jobs and notes, update applications, add jobs and companies, and start a check. It can't apply for you.

What an assistant reads goes to its own AI service. Your name and contact details are taken out of your resume first. Until you have confirmed your name under a job, the app can't do that, so your resume is left out.

## How the score works

Skills count most, then the title and how new the job is. The result is lowered when a role is too senior or too junior for your years of experience. A job can't be a good match when its title asks for something you don't have, such as Delphi or 5G, names another country, or when it's paid by the hour to train AI. The job says why. When an ad accepts "Python, Java or Go", knowing one is enough. The skills it knows are listed in `src/skills.js`, and the title rules in `src/fit.js`. If you change them, raise `RULES` in `src/engine.js` so stored jobs are read again.

## Your data

Everything is in the `data` folder. Delete it to start over. Closed jobs that you never saved, applied to or hid are deleted after 90 days.

Your resume's text, form answers, AI key and mail password are in `data/private.json`. On Windows it is encrypted, so only your Windows account on this computer can open it. On other systems, and in a container, it isn't encrypted, but only its owner can read it.

Once a day the app copies everything to `data/backups` and keeps the last seven days. To go back to a day:

1. Stop the app.
2. Move `jobs.db`, `jobs.db-wal`, `jobs.db-shm` and `private.json` from `data` to another folder, as far as they are there. That way you can still undo this.
3. Copy `backups/<day>.db` to `data/jobs.db`. If there is a `backups/<day>.private.json`, copy it to `data/private.json`.
4. Start the app.

To move to another computer, copy the project without `node_modules`, then run `npm install` there. You'll have to enter the encrypted details again. The app keeps a file it can't open beside the new one, as `data/private.json.old-...`.

## Where jobs come from

| Source | Notes |
|---|---|
| Greenhouse, Lever, Ashby, SmartRecruiters, Oracle | Public job feeds used by thousands of companies. SmartRecruiters publishes its feed for this use, but its robots.txt asks crawlers to stay out. |
| Workday | Often shows a bot check. The app doesn't try to get past it. It tells you which companies were blocked. |
| Amazon, Apple, Atlassian, Google, Microsoft, Netflix, Qualcomm | Their own careers sites. Google allows only the first 20 results per search. |
| Himalayas | Remote jobs open to your country. |
| Adzuna | Optional. Needs your own [free key](https://developer.adzuna.com/signup). |
| LinkedIn, Naukri, Indeed and others | From your alert emails only. The app never visits these sites. |

Requests are spaced out, name themselves as `job-fetcher`, and stop when a site refuses. If you turn this into a product, check each source's terms first.

## Tests

`npm test`

## Credit

`src/company-directory.json` is reduced from the employer registry by the [career-ops](https://github.com/career-ops-hq/career-ops) contributors, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
