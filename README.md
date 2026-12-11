# CSA Attendance

A responsive React app for the Computer Software Application (CSA) student programme. It includes email-confirmed student registration, student-only read access to attendance, and an administrator desk for class registers and centre-wide leave days.

## Run locally

1. Install Node.js 20 or later.
2. Copy `.env.example` to `.env` and enter the Supabase project URL and anon/publishable key.
3. In Supabase SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql).
4. In Supabase Authentication → URL Configuration, set the local site URL to `http://localhost:5173` and add your deployed URL to the redirect allow list.
5. In Authentication → Email, enable email confirmations and configure the confirmation email template.
6. Start the app:

   ```sh
   npm install
   npm run dev
   ```

Without Supabase keys, the app shows a demo dashboard. Auth and database actions require your own configured Supabase project; no service key belongs in this browser app.

## First administrator

Register and confirm an account, then promote that account in the Supabase SQL editor:

```sql
update public.profiles set role = 'admin' where email = 'admin@example.com';
```

Admin features are role-gated in the interface and by Supabase row-level security. Students can read only their own attendance. Only admins can mark attendance, manage centre holidays, or view the session roster. Keep the Supabase service-role key server-side; this project uses only the public anon/publishable key.

## Attendance rules included

- Daily class and afternoon session are available every day.
- English class is available Monday and Wednesday only.
- A centre holiday blocks attendance for every class session on that date.
- Attendance is unique per student, date, and session, so an admin marking a correction updates the same record.
- Student dashboards and attendance history are read-only.

The schedule uses the browser's local calendar date. Set the device/browser timezone to the centre's timezone. For stronger guarantees, move date enforcement and marking rules into a Supabase Edge Function before production use.

## Useful next admin features

- Bulk mark all present, then correct absences and late arrivals.
- Download a date range as CSV for reporting.
- Edit trainee details and deactivate withdrawn students.
- Session summaries, configurable attendance thresholds, and low-attendance alerts.
- Audit history for changes and a reason field for corrections.
- Configurable class times and attendance windows.

These are suggested extensions; the current app provides the trainee roster, daily register, leave calendar, and individual attendance history.
