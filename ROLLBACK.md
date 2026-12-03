# Orbely production rollback plan

How to undo a bad production deploy, in order. Nothing here runs
automatically; every step is a human action in the Vercel dashboard or
on GitHub. No secrets are in this document.

## 0. Reference points

- Live site: https://orbely.vercel.app (Vercel project `orbely`,
  team `kartikeysingh009`)
- Repo: https://github.com/KARTIKEYSINGH009/orbely, branch `main`
- Last known-good main before the Dec 3 light release: `aac62f91`
  (hero card centering, Nov 22)
- Dec 3 light release on main: `2d87f7db` (full light restyle +
  supplied login design)
- Supabase project: `hivlet` (`goszebwgaujervtqwsub`), ap-south-1.
  Migrations 010 and 011 are live; migration 012 is NOT run live.

## 1. Fast rollback: promote the previous deployment (no code change)

This is the first move for a broken deploy. It takes effect in under
a minute and does not touch the repo.

1. Open Vercel → project `orbely` → Deployments.
2. Find the most recent deployment whose status is READY and which
   predates the bad one (check the commit message and timestamp).
3. Open its `...` menu → **Promote to Production**.
4. Confirm. Vercel serves that deployment at orbely.vercel.app.
5. Verify: load https://orbely.vercel.app/ and
   https://orbely.vercel.app/login — both must return 200 and render.

Caveat: promoting does not change `main`. The next push to `main`
auto-deploys the bad code again. So a promoted rollback must always
be followed by step 2 (revert the code), or no further push may go
to `main` until the fix is ready.

## 2. Revert the code on main (so the next deploy is good)

1. On GitHub, open the repo → Commits → the bad commit → **Revert**.
   GitHub creates a revert commit on `main` (it does not delete
   history). Alternatively, push a fix-forward commit that removes
   the bad change.
2. Wait for Vercel to auto-deploy the revert (about 1 minute; the
   project is connected to GitHub, so pushes deploy automatically).
3. Verify the new Production deployment is READY and the live site
   loads (same two URLs as step 1.5).
4. If auto-deploy does not start, go to Vercel → Deployments and
   redeploy the latest `main` commit manually.

Note: the snapshot-push route used for local development cannot
delete files or revert commits; a revert goes through the GitHub web
UI or a normal git client, never through snapshot push.

## 3. Database: nothing to roll back for the current release

Migrations 010 and 011 are additive and guarded (new tables/columns
only, no data deleted, no constraint changed). The Dec 3 release
changed application code only; it added no migration. There is no
database rollback step for it.

If a future release does run migration 012 (billing) and it must be
undone, that is a manual SQL step in the Supabase SQL editor
(drop the `workspace_billing` and `billing_webhook_events` tables
and the `consume_verified_run` function). That step is NOT covered
here because 012 is not live; do not run it speculatively.

## 4. After a rollback

- Tell the team (Hive Huddle) which deployment is now live and which
  commit was reverted, so nobody re-pushes the same change.
- Keep the bad commit's branch/preview deployment around until the
  fix is understood; delete the preview branch only after the fix
  lands on `main`.
- If the breakage was in Supabase (not code), check the Supabase
  dashboard first: project status, then the SQL editor for a bad
  migration, then Vercel env vars.
