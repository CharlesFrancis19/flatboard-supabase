# FlatBoard — flat chores & expenses, powered by Supabase

A shared board for a house-share (a "flat" in NZ English): a chores rota that
hands each job to the next flatmate, and an expense splitter that keeps a
running tab of who owes whom — with a one-glance settle-up list.

Built with **React + TypeScript + Vite** and the official
[`@supabase/supabase-js`](https://www.npmjs.com/package/@supabase/supabase-js)
client. Supabase provides the whole backend:

| Supabase feature | How FlatBoard uses it |
| --- | --- |
| **Postgres** | Six tables (`flats`, `flat_members`, `chores`, `chore_completions`, `expenses`, `expense_shares`) with foreign keys and checks — see `supabase/migrations/001_init.sql` |
| **Auth** | Email + password sign-up / sign-in (`supabase.auth`) |
| **Row Level Security** | Every table has RLS enabled; policies guarantee a user can only read or write rows belonging to flats they are a member of. Membership checks run through a `SECURITY DEFINER` helper so policies don't recurse |
| **Realtime** | The board subscribes to `postgres_changes` on `chores`, `chore_completions` and `expenses` — when a flatmate marks a chore done, everyone else's board updates live |
| **RPC** | Creating a flat and joining by flat code go through `create_flat` / `join_flat` `SECURITY DEFINER` functions, because RLS (correctly) stops a non-member from looking a flat up by code directly |

## Demo mode is the default

**No Supabase project is connected yet, and no credentials are bundled.**
Out of the box the app runs in **demo mode**: a local data layer (in-memory +
`localStorage`) that implements exactly the same interface as the Supabase
adapter, so the full flow — sign up, create a flat, join with the flat code,
run the rota, split expenses — genuinely works end-to-end in your browser.

Demo mode is a stand-in, not a backend: "accounts" are simulated, passwords
sit in plain text in your own browser storage, and data never leaves the
machine. Use it to try the app and run the tests; connect Supabase (below) for
anything real.

## Run it

```bash
npm install
npm run dev        # demo mode unless .env is configured
```

## Connect a live Supabase project

1. Create a free project at [supabase.com](https://supabase.com).
2. Run the schema: open **SQL Editor** in the Supabase dashboard, paste in
   `supabase/migrations/001_init.sql`, and run it. (Or with the Supabase CLI:
   `supabase link --project-ref <your-ref>` then `supabase db push`.)
3. Copy `.env.example` to `.env` and fill in your project's **URL** and
   **anon (public) key** from **Project Settings → API**:

   ```
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```

   The anon key is designed to be public — Row Level Security is what
   protects the data. Never put the `service_role` key in a frontend app.
4. Restart `npm run dev`. The demo banner disappears and the app is live:
   real Auth, Postgres data, RLS enforcement and Realtime updates.

## How it works

```
src/
  types.ts               Domain types (mirror the SQL schema)
  logic/
    rota.ts              Round-robin assignment + due dates (pure, tested)
    expenses.ts          Equal split, balances, greedy settle-up (pure, tested)
  lib/
    db.ts                The FlatBoardDb interface + adapter factory
    supabaseAdapter.ts   Live backend via supabase-js (Auth, PostgREST, Realtime, RPC)
    demoAdapter.ts       Local stand-in implementing the same interface
    format.ts            Money / date helpers
  components/            ChoresBoard, ExpensesPanel
  App.tsx                Auth gate, flat picker, board layout
supabase/migrations/001_init.sql   Schema + RLS policies + RPC + Realtime setup
tests/                   Vitest suite (logic + demo-adapter end-to-end)
```

Two design choices worth noting:

- **The rota is derived, not stored.** Members are ordered by join time and
  every recorded completion advances the turn by one, so `chore_completions`
  is the single source of truth and the board can never disagree with itself.
- **Money is integer cents everywhere.** Equal splits hand the remainder out
  one cent at a time, so shares always sum exactly to the expense total, and
  balances always sum to zero. Settle-up suggestions come from a greedy
  largest-debtor ↔ largest-creditor matching (at most n−1 transfers).

## Tests & build

```bash
npm test           # Vitest: expense split/balances/settle-up, rota, demo-adapter flow
npm run build      # type-check (tsc) + production build (vite)
```

## Limitations (honest list)

- Demo mode data is per-browser and per-machine; there is no sync between
  devices until Supabase is connected.
- The rota advances on completions only — if a flatmate is away, the flat
  handles it socially (any member can mark a chore done; the completion is
  recorded against whoever actually did it, and the turn still advances).
- Expenses can be split equally among selected members; weighted/custom
  shares are not supported yet.
- No password reset or email-change flow in the UI yet (Supabase Auth
  supports both; the screens aren't built).
- Deleting flats/chores/expenses is supported by the schema policies but has
  no UI yet.
