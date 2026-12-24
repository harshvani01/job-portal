# Job fetcher

Finds job openings that suit your resume and ranks them. It runs on your own computer, with no AI key and no account.

## Start

You need [Node.js](https://nodejs.org) 22.13 or newer.

```
npm install
npm start
```

Your browser opens at http://localhost:4321.

1. **Profile:** choose your resume (PDF, Word or text), then correct what it found.
2. **Companies:** add the suggested ones, or any company by name or careers link.
3. **Jobs:** press **Check for new jobs**. Jobs appear as each site answers. The first check takes a few minutes, and later ones are quicker.

After that, open it once a day. It checks by itself if the last check was more than 12 hours ago. `npm run check` does the same from a terminal, so you can also run it from Windows Task Scheduler.

## Run it in a container

Every change to `main` is tested and published as a container image for Intel and ARM computers.

```
docker run -d --name job-fetcher -p 127.0.0.1:4321:4321 -v job-fetcher:/data ghcr.io/harshvani01/job-portal:latest
```

Then open http://localhost:4321. Your data is kept in the `job-fetcher` volume, so it survives updates. It starts empty, separate from the `data` folder that `npm start` uses.

Keep the `127.0.0.1` part. The app has no login, so without it anyone on your network could open it.

## What the pages do

- **Jobs:** every job found, with its link and job ID, on the left. The one you pick is on the right, with the skills you have, the ones you're missing, and the full description. 65 or more out of 100 counts as a good match. Filter by date, place, company or years asked for, and hide companies you don't want. **Copy all links** copies the links of the jobs in the list, one per line, so filters apply. Jobs you open are marked. Keys: J and K move, O opens, S saves, A marks as applied, H hides, / searches. Some companies' own links are dead, so many jobs also have a backup link.
- **Companies:** watch companies, or run a wide search across about 13,000 more. The wide search takes around 30 minutes and can be stopped and continued.
- **Skills to learn:** how many more good matches each missing skill would give you.
- **LinkedIn:** the app doesn't read LinkedIn itself. Turn on LinkedIn's daily job alerts, then paste the alert email here.

## How the score works

Skills count most, then the title and how new the job is. The result is lowered when a role is too senior or too junior for your years of experience. When an ad accepts "Python, Java or Go", knowing one is enough. The skills it knows are listed in `src/skills.js`. If you change them, raise `RULES` in `src/engine.js` so stored jobs are read again.

## Your data

Everything is in the `data` folder. Your resume file isn't kept, only the skills, titles, years and places found in it. Delete the folder to start over. To move to another computer, copy the project without `node_modules`, then run `npm install` there.

## Where jobs come from

| Source | Notes |
|---|---|
| Greenhouse, Lever, Ashby, SmartRecruiters, Oracle | Public job feeds used by thousands of companies. SmartRecruiters publishes its feed for this use, but its robots.txt asks crawlers to stay out. |
| Workday | Often shows a bot check. The app doesn't try to get past it. It tells you which companies were blocked. |
| Amazon, Apple, Atlassian, Google, Microsoft, Netflix, Qualcomm | Their own careers sites. Google allows only the first 20 results per search. |
| Himalayas | Remote jobs open to your country. |
| Adzuna | Optional. Needs your own [free key](https://developer.adzuna.com/signup). |

Requests are spaced out, name themselves as `job-fetcher`, and stop when a site refuses. If you turn this into a product, check each source's terms first.

## Tests

`npm test`

## Credit

`src/company-directory.json` is reduced from the employer registry by the [career-ops](https://github.com/career-ops-hq/career-ops) contributors, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
