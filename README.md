# Reverses Tourney

A small web app for running reverse coed 6s volleyball tournaments: player sign-ups (as a pair or on your own), an automatic waitlist, a fair round-by-round schedule, playing-time tracking, scores, standings, brackets and a final.

## Run it locally

Needs Node 18 or newer. Run `npm install` once (the only packages are for Netlify Database, which local mode doesn't use).

```bash
npm start
```

Then open http://localhost:8899. Use `npm run dev` instead to restart automatically when files change, and `PORT=3000 npm start` to use another port.

Data is kept in `data/db.json` (not committed). Delete that file to start fresh.

To fill it with sample data, sign up in the app, then stop the server and run `npm run seed` (or `npm run seed -- you@example.com` for a specific account). It adds five sample tournaments (two finished, with round robin, bracket and final scores, one tonight mid round robin, one upcoming, one draft) with players repeating across events, so the leaderboard has numbers. Running it again replaces the samples; nothing else is touched.

## Deploy to Netlify

The repo is set up for Netlify with **Netlify Database** (managed Postgres):

- `netlify/functions/app.mjs` runs the whole app as one function, using the same handler as `server.js`. The CSS and scripts in `public/` are published as static files (`netlify.toml`).
- `@netlify/database` in `package.json` makes Netlify create the database on the first deploy, and the migration in `netlify/database/migrations/` creates its one table, `records`: one row per user, login session, tournament, registration and solo sign-up, with the record as JSON.
- Each request loads the data, runs as usual and saves only what changed, in one transaction (`lib/pgstore.js`). Requests that change things take a lock and run one at a time, so simultaneous sign-ups can't overwrite each other or get past the player cap. The whole data set is loaded per request, which is fine for a few hundred tournaments; past that, move to proper tables.
- **Time zone:** dates (when sign-ups close, sign-up times) follow `America/Edmonton`. Set a `TIME_ZONE` environment variable on the site (e.g. `America/Toronto`) to change it.
- Netlify Database needs a credit-based plan (new Free plans are); an active database uses credits.
- Deploy previews get their own copy of the database, made from the live data, so they include players' names and emails; preview links are public.
- Local data (`data/db.json`) isn't copied to Netlify: the live site starts empty.

## What's in it

- **Organizer accounts** (`/signup`, `/signin`): email and password. Passwords are stored as salted scrypt hashes, and 5 wrong passwords for one email from one address block it for 15 minutes. Players don't need an account.
- **Create / edit a tournament** (`/new`): date and start time, then the format: courts, **Split into brackets** (No split, Halfway, or After round N), **Final at the end** (Yes / No), **Courts per bracket** (Upper first, e.g. 1 + 1 + 1, 2 + 1, 1 + 2), **Bracket sizes** (with a split: *Upper never sits out*, the default, or *Even games for everyone*), a **Hide the format from players** switch (on for new tournaments, until you've settled on a format: the tournament page and lists then show the date, how many players you're aiming for and how to sign up, but not the courts, partners mode, rounds, play time, brackets or final, which still run as set; the organizer sees a note) and an **Ensure equal playing time** switch (on by default). With it on, you pick from a list of formats that come out even for those courts and that round plan: one row per length (2–6 hours), each with the player counts where everyone gets the same number of round robin games, showing games each and how many sit out. Changing courts, the split or the final, or switching it on, selects the closest equal format to what you had and says so. With it off, how long and players (any even number) are set freely, and the form says who'd get an extra game. The number of rounds follows from the length, using fixed timing assumptions shown on the form with the working step by step: a round is one game to 21, about 21 minutes including rotating people; the first round starts within 10 minutes of the start time; the last round may run up to 5 minutes past the end; rounds run back to back: round robin, brackets, then the final. So 3 hours = 8 rounds and 4 hours = 11 (with a halfway split and a final: 5 round robin + 5 in brackets + the final). Equal playing time is worked out on the round robin rounds. Players is the exact count: sign-ups fill up there and the waitlist starts. Under the format, **Your night at a glance** (`public/night.js`, drawn by the server and redrawn live as you change settings) shows a timeline of every round by phase with rough times, who plays where in each phase (courts with a dot per player, grouped by bracket, and who sits out), and games each per bracket. The entry fee can be left blank and shows as "TBD". Raising the player count moves people up from the waitlist automatically, in sign-up order; it can't be lowered below the number already confirmed. Two options:
  - **Partners**: *stay together all event* (teams of 3 pairs) or *sign up together, split up to play* (every round makes new teams of 3 guys + 3 girls, keeping partners on different teams where possible).
  - **Solo sign-ups**: people can sign up on their own. Each one is paired automatically with the longest-waiting person of the opposite gender who did the same.
- **Tournaments** (`/tournaments`, public, also the home page): every published tournament: past ones folded away at the top (click to open), then upcoming ones soonest first, with spots left, waitlist, fee and prize. Drafts aren't listed. Organizers reach their own list from "My tournaments".
- **Accounts** (`/signup`, `/account`): full name, gender, email and password. When you're logged in, a tournament's sign-up form is filled in with your details, and it tells you if you're already signed up. Tournaments you organize are marked "You're organizing"; others show who organizes them.
- **Tournament page** (`/t/<slug>`): one page for everyone. Players and the organizer see the same four tabs; the organizer also gets the buttons. Old `/dashboard/<id>` links forward here.
  - **Sign up / Info**: sign-up form (guy + girl names, optional emails, needed to track stats across tournaments), an "On my own" option when solo sign-ups are on, waitlist when full, how it works and payment. Sign-ups close by themselves once the first round starts. Organizer: share link, edit, publish (drafts), delete.
  - **People**: who's in (guys and girls, plus the waitlist and anyone waiting for a partner). Organizer: a table of people with payments, remove, email all and CSV export.
  - **Courts**: the current round per court with teams and who's sitting out, then every earlier round with its scores (your own name highlighted, with your result, when you're logged in). Organizer: score entry, start/reshuffle/undo round, the brackets (who's in each, on which courts), and fixing earlier scores.
  - **Stats**: sub-tabs for Brackets (once split), Round robin standings and Playing time.
  - While a tournament is on, the players' view refreshes every 20 seconds. The organizer's buttons update the page in place, so they don't pile up browser history.
- **Payments per player**: the guy and girl in each pair are marked paid separately, since partners don't always pay together.
- **Removing a person** keeps their partner signed up: someone of the same gender waiting for a partner takes the spot, or the partner goes back to waiting for one. If a whole spot frees up, the first waitlisted pair moves up.
- **Rounds**: on the day, press "Start round N" whenever the courts are ready. Whoever has the fewest games goes on first (then whoever sat out most recently), and teams are reshuffled to avoid repeat teammates and opponents. You can reshuffle or undo the latest round. People added or removed mid-event are picked up from the next round. The header counts round robin rounds ("round 3 of 10"). If the confirmed head count won't come out even, the organizer sees who gets an extra game and which counts would be even; after the last round robin round the button becomes "Split into brackets & start round N", and before the last round "Start the final".
- **Scores**: under each court in the Rounds table, type both teams' points and save. You can fix or clear any past score.
- **Standings** (Stats tab): ranked by average point differential per game, then win %, then average points scored. Only scored games count. Per pair when partners stay together; per person, guys and girls apart, when partners split up.
- **Leaderboard** (`/leaderboard`, public): every player's point differential across every published tournament on the site, round robin, brackets and finals, matched by email. Ranked by average per game, then win %; 5 scored games are needed for a rank. Players who leave their email out aren't on it. Emails are never shown.
- **The night in three parts**, set on the tournament form:
  - **Round robin**: everyone mixed, fewest games first.
  - **Brackets** (optional; halfway by default, or after round N): when the round robin is over, the next round splits everyone by the standings into brackets, each with its own courts from the court pattern, Upper first. A bracket gets 6 guys + 6 girls (or 6 pairs) per court, so nobody in it sits out; the last bracket takes everyone left, and they take turns sitting out (by games played since the split). Small events split in two: the top half (an even number, at most 6) and the rest. With one court the two brackets take turns. Teams are reshuffled within each bracket. With **Bracket sizes: Even games for everyone**, the sitting is shared out instead: every bracket fills its courts and the people who'll sit are handed out one at a time to whichever bracket sits out least so far (with one court, two halves), so everyone takes turns sitting out and plays about as many bracket games, the Upper bracket included. E.g. 36 players on 2 courts: 9 + 9 per side (3–4 bracket games each) instead of 6 + 12 (Upper 5, Lower 2–3); 40 players on 3 courts with 1 + 2: 7 + 13 (one pair sits per bracket) instead of 6 + 14. In the final, any bracket bigger than its courts plays it with its best 6 per court and its lowest-ranked sit out (ranked by bracket games since the split, ties by round robin rank).
  - **Final** (optional, on by default): the last round. Each bracket's best 6 per group play on its first court, the next 6 on the next, each on teams balanced by rank (1st, 4th, 5th vs 2nd, 3rd, 6th). If a bracket has more people than its courts hold, its lowest-ranked sit out (and with an odd number on a court, the lowest there). With no split, the final makes the brackets first. The winning team on court 1 takes the prize.
  - Prize without a final: the Upper bracket's top 3 guys and top 3 girls (or top 3 pairs) by point differential in bracket games, ties broken by round robin rank. With neither brackets nor a final: the round robin's top 3.
  - Undoing the first bracket round also undoes the split; reshuffling the final keeps it a final. Bracket standings count only bracket games and the final; round robin standings only round robin games.
- **Playing time**: one dot per round per person (played or sat out), with games played so far.

Times use this computer's time zone.

## Not built yet

- Emails (confirmations, reminders, password reset). Until there's email, a forgotten password can't be reset from the app. "Email all" opens your mail app with everyone in BCC.
- Online payments. Players see your payment instructions and you mark people paid by hand.

## Designs

`designs/` has the original design mockups from the Claude Design canvas. They need the canvas runtime and won't render on their own.
