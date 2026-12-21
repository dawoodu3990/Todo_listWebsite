# Daydial

A task manager with deadlines, countdown timers, reminders, a calendar and Google Calendar sync.

## Run it on your laptop

You need Node.js 22.9 or newer.

```
npm install
npm start
```

Open http://localhost:3000 and create an account. The database is created in the `data` folder. Emails are not sent until you add a mail service; each one is printed in the terminal and saved in `data/outbox`, so you can still open the confirmation link.

Browser notifications work on `localhost`. Turn them on in Settings, then press **Send a test**.

`npm test` runs the server tests.

## Put it online

1. Create a Postgres database at any provider and copy its connection string.
2. Put this folder in a Git repository and deploy it to a host that runs Node.js or Docker (a `Dockerfile` is included). Build: `npm ci`. Start: `npm start`.
3. Set `NODE_ENV=production`, `APP_URL`, `DATABASE_URL`, `APP_SECRET`, `SMTP_URL` and `MAIL_FROM`. `.env.example` explains each one. Tables are created on the first start.
4. The site must use HTTPS. Sign-in and notifications do not work without it.

Keep `APP_SECRET` the same between deploys. If it changes, people must reconnect Google Calendar.

If the app sits behind more than one proxy (for example Cloudflare in front of your host), set `TRUST_PROXY` to the number of proxies so that sign-in limits count real visitors.

### Reminders need the server to be awake

The server checks for reminders every 30 seconds. Some free hosting plans stop an app when nobody is visiting, and reminders stop with it. Use a plan that stays on. Or set `CRON_SECRET` and have a timer service call this every few minutes, if your host's rules allow it:

```
curl -X POST -H "Authorization: Bearer YOUR_CRON_SECRET" https://your-site/api/cron/tick
```

## Google Calendar sync

1. In Google Cloud Console, create a project and enable the **Google Calendar API**.
2. Set up the OAuth consent screen and add the scope `https://www.googleapis.com/auth/calendar.events`.
3. Create an OAuth client of type **Web application**. Add this redirect address: `APP_URL` followed by `/api/google/callback`, for example `http://localhost:3000/api/google/callback`.
4. Put the client ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and restart.

While the Google app is in testing mode, only test users you list can connect, and their connection expires after about a week. To open it to everyone, publish the app and complete Google's verification, which asks for a privacy policy page.

What syncs: adding, changing, finishing or deleting a task updates Google Calendar. Google events show in the Daydial calendar. Moving a task's event inside Google Calendar does not move the task in Daydial.

## How reminders work

- Before the deadline: once, at the time chosen in Settings or on the task.
- At the deadline, if the task is not done: straight away, then repeated at the chosen interval between 8 AM and 10 PM in the person's time zone. Five notices at most.
- When a countdown runs out: once.
- Email goes only to confirmed addresses.

On iPhone and iPad, add the site to the Home Screen first. Apple only allows web notifications there.

## Where things are

| Path | What it does |
| --- | --- |
| `server/db.js` | Database tables and connection |
| `server/auth.js` | Sign-up, sign-in, password reset, profile |
| `server/tasks.js` | Tasks and categories |
| `server/scheduler.js` | Decides which reminders are due |
| `server/push.js`, `server/mail.js` | Send notifications and emails |
| `server/google.js` | Google Calendar sync |
| `public/` | The website. Plain JavaScript, no build step |

Passwords are stored as scrypt hashes and Google tokens are encrypted. Fonts are Unbounded and Onest, both under the SIL Open Font License.

Before opening the site to the public, add a privacy policy: sign-up collects names, birth dates and cities.
