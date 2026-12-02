# Reconcile: wiki fallback proposals and season-file sync

Status: in-progress

## Why

- Season 51 Episode 10: survivoR lagged and nothing happened until Bryan ran `probst episode import 10 --source wiki` by hand.
- PR #15 turned on `weekly.discussion_thread` in `seasons/51.yaml`, which did nothing until someone ran `probst season sync`, because the job runs the synced copy in the database.

## Done

- `automation.wiki_fallback_after` (default `48h`, `off` disables). Until then the job only polls survivoR. After it,
  a complete wiki episode without holds goes to the admins as an `episode_import` proposal (`sNN-epN-wiki-import`);
  "yes" records it. The server's revision is the results' fingerprint, so a wiki edit that doesn't change results
  doesn't re-DM, and one that does voids the old yes. Approved wiki imports are replaced by survivoR as before.
- Season-file drift: the probst image already bakes `seasons/` from main and is rebuilt when `seasons/**` changes, so the
  job compares `/app/seasons/*.yaml` (the file whose `instance` matches) plus its templates with the synced config and
  DMs the admins (`sNN-season-file-<hash>`, `messages/season-file-changed.md`, rendered from the new templates)
  with the changes, any episode conflicts that make sync refuse, and the sync command. No deploy change needed.
- Unit tests: fallback only after the delay and only while survivoR is incomplete; one proposal per episode; drift
  DM only on a real difference, once per version, respects `automation.enabled`.

## Left for Bryan

- "Reply yes applies the sync" needs a new admin-alert action kind. `admin_alerts.action_kind` has
  `CHECK (action_kind IN ('episode_import'))` (migration 033), so it needs a migration, e.g.

  ```sql
  ALTER TABLE admin_alerts DROP CONSTRAINT admin_alerts_action_kind_check,
      ADD CONSTRAINT admin_alerts_action_kind_check CHECK (action_kind IN ('episode_import', 'season_sync'));
  ```

  then a `season_sync` action in castaway-web's `approveAdminAction` (payload: `season_yaml`, `scores_template`,
  `base_revision`; apply like `putSeasonConfig`, 409 if the base moved) and `checkSeasonFile` sending that action
  when there are no episode conflicts. Until then the DM gives the command instead.
