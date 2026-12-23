# SportWebApp

Football match prediction web app backed by a custom Sofascore scraping, feature engineering and machine-learning pipeline.

The project is designed as an end-to-end system, not a one-off notebook: data can be refreshed, reports can be regenerated, model quality can be measured on live matches, and the frontend can publish a compact production snapshot.

## What The App Does

- shows daily football predictions grouped by league
- supports favorite teams and leagues in the daily view
- shows draw-watch flags when a draw is close to the top prediction
- explains individual match predictions with key signals, probability maps and model votes
- compares `without odds` and `with odds` prediction variants
- provides a match center with event timeline, lineups, formations, market settlement, statistics and history
- displays live model accuracy, Brier score, confidence buckets and league splits
- exposes a protected `/admin` panel for operational status and deeper diagnostics
- deploys a trimmed `.data` snapshot instead of the full research dataset

## Stack

- Next.js `16.2.6` App Router, React `19.2.5`, TypeScript
- Tailwind CSS 3
- Recharts
- Jest, ESLint, TypeScript type checks
- Python 3.11 data pipeline
- scikit-learn, XGBoost, LightGBM, PyTorch LSTM, Optuna

## Main Routes

| Route | Purpose |
| --- | --- |
| `/` | daily match list, date picker, league sections, favorites, empty state for dates without tracked matches |
| `/match/[id]` | match center with score/status, event timeline, lineups and formations, prediction analysis, market settlement, statistics, H2H and league table context |
| `/league/[slug]` | league standings and competition view |
| `/predictions` | public model dashboard and prediction analytics |
| `/admin` | protected operational panel with automation status and admin-only diagnostics |

## Current Model Snapshot

Main task: `HOME / DRAW / AWAY`.

Random baseline for a balanced 1X2 classifier is about `33%`, but football is noisy and draws are difficult, so live accuracy and calibration are tracked together.

Current `without_odds` summary from `SofascoreData/data/models/comparison_summary.csv`:

| Model | Test Accuracy | Test F1 | Live Accuracy | Live Matches | Brier |
| --- | ---: | ---: | ---: | ---: | ---: |
| LightGBM | 49.4% | 43.7% | 51.3% | 1726 | 0.609 |
| MLP | 49.0% | 44.6% | 50.8% | 1726 | 0.612 |
| Random Forest | 47.8% | 46.3% | 49.4% | 1726 | 0.617 |
| Logistic Regression | 45.5% | 46.3% | 47.9% | 1726 | 0.618 |
| XGBoost | 45.6% | 46.1% | 47.7% | 1726 | 0.622 |
| KNN | 45.4% | 43.5% | 46.2% | 1726 | 0.645 |
| Stacking | 45.4% | 46.1% | 46.1% | 1726 | 0.630 |
| Ensemble | 46.3% | 46.7% | 43.5% | 1726 | 0.634 |
| LSTM | 47.3% | 45.7% | 42.6% | 1726 | 0.646 |

`npm run diagnostics:models` produces the compatibility `without_odds` report. The current local sample contains 63 reports and 1875 finished matches from `2026-03-01` to `2026-05-14`; the `with_odds` variant is available for 788 of them (42% coverage), so variant results must be compared on an explicitly paired sample.

`Live Accuracy` in this table was measured on reports that do not confirm when a forecast was saved, so it is a historical comparison of models, not the accuracy of forecasts saved before kickoff.

### Accuracy Of Saved Forecasts

The accuracy shown in the app, written to `summary.model_accuracy` and exported by `prebuild` counts a match only when:

- `prematch_forecasts` holds a `without_odds` record saved strictly before every known kickoff time (the one in the record and the one in the report),
- the latest such record contains a 1X2 pick,
- the score after 90 minutes is known.

Extra time and shootouts do not count: a 2-1 win with an extra-time goal is a draw after 90 minutes. If extra time was played and its goals are missing or do not add up with the final score, the match is left out.

Other finished matches are left out of both hits and total; `summary.accuracy_skipped` gives the reason (`no_record`, `late_record`, `unverified_record`, `no_pick`, `no_score_90`). These counts describe the consensus. A single model is counted only in matches where that same latest record holds its pick, so models can have fewer matches than the consensus.

## Prediction Outputs

Daily reports can contain two prediction bundles:

- `without_odds` - model variant based on football and statistical pre-match features
- `with_odds` - variant that additionally uses available match-result odds features

The app also predicts secondary markets:

- BTTS
- over 1.5 goals
- over 2.5 goals
- corners 8.5+
- cards 3.5+

Every generated report includes a `prediction_quality` summary for each model variant. It records selected-feature coverage, defaulted or invalid inputs, and runtime feature-drift warnings. Feature drift becomes available after training and promoting an artifact that contains Backend v2.1 feature profiles; older artifacts remain compatible and report drift status as unavailable.

## Match Center And Post-Match Data

The match page separates the match workflow into focused views:

- `Overview` combines the event timeline, league table and prediction summary
- `Match lineups` shows confirmed or provisional starting elevens, formations, benches and available player ratings
- `Analysis` contains the matchup radar, probability triangle, post-match verdict and market settlement
- `Match statistics` compares recorded team statistics after the match
- `History` presents head-to-head results and model-level predictions

The timeline can include goals, cards, substitutions, VAR decisions, period boundaries and added time. Finished predictions are settled against recorded values for 1X2, BTTS, goal totals, corners and cards when the required result data is available.

Lineup data keeps two player distinctions explicit. `Player of the match` is shown only when the source payload marks a player officially. When no official marker is available, the app shows `Top-rated player` as a rating-based fallback and does not present that player as the official award winner.

Daily reports keep the main match payload compact and store larger detail collections in `match_events.json` and `match_lineups.json` sidecars. Finished-match enrichment is resumable: lineups, incidents and statistics have separate completion flags. By default, one missing detail endpoint is requested per finished event in each Python run, allowing later daily runs to continue incomplete matches without repeatedly downloading data already collected.

## Data Pipeline

The Python pipeline lives in `SofascoreData/`:

```text
SofascoreData/
  sofascore/                 # scraper, feature generation and predictor code
  data/                      # historical data, model artifacts and diagnostics
  reports/                   # daily prediction reports consumed by the app
  predict_today.py           # update/scrape/predict entry point
  refresh_backlog.py         # days waiting for results, pause after a Sofascore block
  scrape_all.py              # competition season scraper
  regenerate_all_features.py # feature rebuild step
  train_models.py            # reproducible training and v1/v2 comparison
```

Typical workflow:

1. scraper downloads fixtures, results and statistics
2. feature engineering builds pre-match-safe features such as form, H2H and rolling team statistics
3. models are trained and compared with chronological validation
4. `predict_today.py` writes daily reports
5. the frontend reads reports and model metadata from `.data` or `SofascoreData`

For new forecasts, a match can have two optional `prematch_forecasts` entries:
`before_lineups` and `confirmed_lineups`. Each contains the first recorded
odds-free consensus for 1X2 (`result`), BTTS and total goals at that stage,
its event ID, UTC generation/recording/kickoff times and the model artifact
used for each market. `models` in each market holds the pick of every model
that did not abstain; records saved before this field was added do not have it
and are never completed later. Classification probabilities are percentages;
total goals is a predicted count. A missing market is `null`, not zero. The stage
describes lineup availability; `model_context` says whether a market used it.

Only a fresh run recorded before a known kickoff can create a version.
The write-once files in `reports/.forecast-history/<event_id>/` survive daily
report rebuilds; back them up with the reports. A result update only settles
the existing match. Legacy reports without versions remain unverified. Count
matches by event ID, not by the number of forecasts.

Common Python commands:

```bash
cd SofascoreData
python scrape_all.py
python regenerate_all_features.py --force
python train_models.py --audit-only
python train_models.py --variant without_odds --targets result
python train_models.py --variant lineup_both --targets all --paired-common-sample --save-models
python predict_today.py 2026-05-15 --update
python predict_today.py 2026-05-15 --scrape
python predict_today.py 2026-05-15 --backfill   # results of a past day, without new forecasts
python refresh_backlog.py status
```

`train_models.py` writes Backend v2 experiments under `data/models/experiments/` and never overwrites production artifacts. By default, every candidate is evaluated against the active production artifact on the same temporal holdout. A missing active artifact is a hard failure; `--skip-production-benchmark` exists only for an initial bootstrap. With `--save-models`, candidate files remain inside the experiment directory. Run the dataset audit after feature regeneration; training is blocked when cached feature files contain legacy or mixed builder versions. Regenerated feature metadata also contains source fingerprints covering generator code, raw history, lineups and player statistics, so sidecar backfills invalidate stale caches. `--data-cutoff` applies an inclusive upper bound before any target cohort is selected, while `--test-start-date` fixes the untouched temporal evaluation window instead of deriving it from `--test-size`. `--model-scope thesis_core` restricts a reproducible thesis benchmark to Logistic Regression, Random Forest, MLP, XGBoost and LightGBM without changing the default production scope. Each classification run exports a versioned `hyperparameters.json`; pass it back with `--hyperparameters-from` to refit on newer rows without retuning. `run_walk_forward_backtest.py` coordinates this as a resumable weekly expanding-window evaluation, rejects folds with missing models, prediction rows, test-based model selection or dates crossing the release cutoff, and stores compact out-of-sample predictions without retaining every serialized model. It rejects empty calendar folds and target holdouts below five rows before training unless `--skip-empty-folds` and `--skip-insufficient-targets` are explicit. Every skipped fold or target remains visible in the manifest and summary.

Classification artifacts keep evaluation and deployment training separate. Benchmark estimators use only the rows before the temporal calibration and decision-policy partitions, and all reported selection metrics come from the untouched test holdout. After model selection and policy fitting are fixed, deployable estimators are refitted on every pre-test row; the LSTM uses the epoch count selected on its earlier chronological validation split. Artifacts store both layers, record their date ranges and row or sequence counts, and inference prefers the deployment refit while retaining a fallback for legacy artifacts. Test rows are never included in either refit, and candidate training fails closed if any deployable estimator cannot be produced.

Backend v2.2 adds the optional `without_odds_lineup` and `with_odds_lineup` variants. They use the `lineup_available` and `lineup_with_odds` feature sets and train only on matches with confirmed, complete starting elevens for both teams. `--paired-common-sample` evaluates variants on identical target-specific cohorts: 1X2 uses 1X2 odds, BTTS uses BTTS odds, and Over 2.5 uses the matching totals market. Targets without matching captured odds remain odds-free instead of borrowing unrelated 1X2 prices. Post-match ratings and awards are excluded from these pre-match features to prevent leakage.

Lineup-aware artifacts are promoted per target. A target is copied into the optional artifact only when it passes the production acceptance gate on the same holdout; rejected targets continue using the active baseline model. At inference time, the lineup artifact is used only when the current match has confirmed complete lineups. Otherwise prediction falls back to the regular `without_odds` or `with_odds` artifact.

Promote each prediction variant separately after reviewing its acceptance report:

```bash
python promote_models.py --variant without_odds --baseline data/models/universal_predictor.pkl --candidate data/models/experiments/<run>/without_odds/universal_predictor.pkl --output data/models/universal_predictor.pkl
python promote_models.py --variant with_odds --baseline data/models/universal_predictor_with_odds.pkl --candidate data/models/experiments/<run>/with_odds/universal_predictor_with_odds.pkl --output data/models/universal_predictor_with_odds.pkl
python promote_models.py --variant without_odds_lineup --baseline data/models/universal_predictor.pkl --candidate data/models/experiments/<run>/without_odds_lineup/universal_predictor_lineup.pkl --output data/models/universal_predictor_lineup.pkl
python promote_models.py --variant with_odds_lineup --baseline data/models/universal_predictor_with_odds.pkl --candidate data/models/experiments/<run>/with_odds_lineup/universal_predictor_with_odds_lineup.pkl --output data/models/universal_predictor_with_odds_lineup.pkl
```

Promotion stores an immutable artifact under `data/models/releases/`, atomically switches `active_<variant>.json`, and refreshes the fixed compatibility filename. The lineup variants use `active_without_odds_lineup.json` and `active_with_odds_lineup.json`. Inference resolves the active pointer first. Prediction reports carry the artifact contract used for each variant; prebuild rejects mixed reports and unfinished reports produced by an older active model. Run `npm run quality` before publishing code changes.

## Model Diagnostics

Run:

```bash
npm run diagnostics:models
npm run diagnostics:models:with-odds
npm run diagnostics:models:all
```

This generates:

- `SofascoreData/data/models/model_diagnostics.json` for `without_odds`
- `SofascoreData/data/models/model_diagnostics_with_odds.json` for `with_odds`
- CSV files under `SofascoreData/data/models/diagnostics/`
- `with_odds` CSV files under `SofascoreData/data/models/diagnostics/with_odds/`

Each report records eligible matches, included matches, missing-variant matches, and variant coverage. Compare variants only on a paired common sample when drawing model-quality conclusions.

Diagnostics include:

- live accuracy by model
- Brier score
- draw recall and confusion matrix
- confidence buckets
- league accuracy split
- draw-watch threshold sweep
- balanced draw candidates

The public `/predictions` page shows selected user-safe analytics. The `/admin` page shows operational and deeper diagnostic context.

## Local Development

Install frontend dependencies:

```bash
npm install
```

Run with local working data:

```bash
npm run dev
```

The app reads `.data/` first and falls back to `SofascoreData/data/` during local development. If your data lives outside the repository, point the app to it with `SOFASCORE_DATA_DIR` and `SOFASCORE_REPORTS_DIR`.

### Replay a matchday offline

This replay checks that the app reads saved forecasts, keeps pre-match records unchanged and settles them after the match. It does not test the Sofascore scraper, the Python pipeline or model quality. No network access, Python, API key, training or deployment is needed.

The data is a synthetic Premier League matchday built into `scripts/offline-matchday.mjs`: invented teams, event IDs, model releases and probabilities. Nothing has to be downloaded. To inspect the reports as files, write them to an empty directory:

```bash
npm run offline:stage -- generate ../offline-pack
```

The pack has three complete reports directories, `morning/`, `lineups/` and `settled/`. Each one contains `2026-11-27/predictions_unfinished.json` (an empty matchday) and `2026-11-28/predictions_unfinished.json`, except `settled/`, which has `2026-11-28/predictions_finished.json`. To replay your own copy of such a pack instead of the built-in one, set `SPORTWEBAPP_FIXTURES_DIR` to its directory in every terminal you use for the replay.

**Run.** Run `npm install` first. Only one dev server can run per checkout, because servers share `.next/`. If one is already running, including a plain `npm run dev`, `npm run dev:offline` stops with an error and leaves the current stage unchanged. Then follow these steps:

1. Run `npm run dev:offline -- --port 3100`. The server starts at the `morning` stage. Open <http://127.0.0.1:3100/match/990000001?date=2026-11-28> (North Quay FC vs Millbrook Vale FC). 1/X/2 is 49/28/23% and BTTS is 64%.
2. In a second terminal in this repository, run `npm run offline:stage -- lineups` and refresh. BTTS changes to 55%. The morning 64% stays in the pre-match forecast comparison.
3. Run `npm run offline:stage -- settled` and refresh. The score is 1-1, the 1X2 pick (home win) is incorrect and the BTTS pick (yes) is correct. Both pre-match forecasts are unchanged. On `/predictions?date=2026-11-28` the consensus shows 0/1. Eastmere Town vs Copperbridge FC (0-1, no forecast) is not in the denominator. `/?date=2026-11-27` is an empty matchday; `/?date=2026-11-26` shows a missing report.

Run `npm run offline:stage -- morning` to reset. Stage switches write the reports into one temporary directory under the OS temp folder (`sportwebapp-replay-*`). The server reads reports only from there and uses an empty data directory next to them. `.data/`, `SofascoreData/data/` and `SofascoreData/reports/` are not changed. Team logos come only from `public/team-logos/` or a generated placeholder; set `NEXT_PUBLIC_DISABLE_REMOTE_LOGOS=1` to get the same behaviour in other local runs. Stop the server with Ctrl+C and check that the port is free before you start it again.

Install Python dependencies:

```bash
pip install -r SofascoreData/requirements-lock.txt
python -m nbstripout --install
```

`requirements-lock.txt` pins the versions for daily work, and GitHub Actions tests them. `requirements.txt` lists only the direct dependencies. `thesis/requirements-lock.txt` is the frozen environment of the thesis; do not update it.

On Windows, if notebook output stripping needs a repo-local Python path:

```bash
git config filter.nbstripout.clean ".venv/Scripts/python.exe -m nbstripout"
git config filter.nbstripout.smudge cat
git config filter.nbstripout.required true
git config diff.ipynb.textconv ".venv/Scripts/python.exe -m nbstripout -t"
```

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `ADMIN_PASSWORD` | enables password login for `/admin` |
| `ADMIN_ACCESS_TOKEN` | alternative admin secret |
| `SOFASCORE_DATA_DIR` | overrides frontend data directory |
| `SOFASCORE_REPORTS_DIR` | overrides frontend reports directory |
| `APP_DATA_CUTOFF` | inclusive hard limit for match and report dates visible in the app |
| `APP_REFERENCE_DATE` | freezes the app's implicit current date; defaults to `APP_DATA_CUTOFF` |
| `SOFASCORE_MAX_API_REQUESTS` | caps Sofascore API requests in one Python process |
| `SOFASCORE_FINISHED_DETAIL_REQUESTS_PER_EVENT` | limits missing detail requests per finished event and run; defaults to `1` |
| `PREBUILD_REPORT_DAYS_PAST` | controls past report window copied into `.data` |
| `PREBUILD_REPORT_DAYS_FUTURE` | controls future report window copied into `.data` |
| `PREBUILD_COPY_ALL_REPORTS` | copies all reports when set to `1` |
| `PREBUILD_CLEAN` | cleans `.data` before prebuild when set to `1` |
| `PREBUILD_LOGS_DIR` | copies automation logs into the production snapshot |
| `PREBUILD_SOURCE_DATA_DIR` | overrides the raw source used by prebuild |
| `PREBUILD_SOURCE_REPORTS_DIR` | overrides the report source used by prebuild |
| `PREBUILD_SOURCE_MODELS_DIR` | overrides model metadata used by prebuild |
| `PREBUILD_DATA_CUTOFF` | removes matches and report directories after an inclusive date |
| `PREBUILD_REPORT_START` | excludes report directories before a date |
| `PREBUILD_INCLUDE_OPERATIONAL_STATUS` | includes current automation status unless set to `0` or `false` |
| `MODEL_DIAGNOSTICS_DIR` | custom CSV output directory for model diagnostics |

In local development, `/admin` is available without a password only when no admin secret is configured. In production, set `ADMIN_PASSWORD` or `ADMIN_ACCESS_TOKEN`.

## Prebuild And Data Snapshot

The frontend does not deploy the full raw dataset. `scripts/prebuild.mjs` prepares a compact `.data/` snapshot:

- trimmed competition and match payloads
- recent daily reports
- model comparison artifacts
- model diagnostics
- accuracy history for dashboard charts, counted again from pre-match records rather than copied from report summaries
- automation status/log summaries for `/admin`

The app reads `.data/` first and falls back to `SofascoreData/data/` during local development.

## Frozen Thesis Demo

The thesis demo uses the current frontend and all normal match, league, team,
player, lineup, timeline and analysis views, but freezes both the available
sports data and the app clock on `2026-07-19`. It is separate from the live
daily checkout, so later refreshes cannot change the recorded demo.

Create the checksummed demo data package from the sibling
`SportWebApp-daily-stable` checkout:

```powershell
npm run snapshot:thesis-demo
```

The default output is
`../SportWebApp-thesis-demo-2026-07-19/app-data`. Override source, model or
output paths when needed:

```powershell
npm run snapshot:thesis-demo -- `
  --source-root "..\SportWebApp-daily-stable\SofascoreData" `
  --models-dir "..\SportWebApp-thesis-2026-07-19\model-runs\accepted" `
  --output-dir "..\SportWebApp-thesis-demo-2026-07-19\app-data"
```

Run or build the frozen application:

```powershell
npm run dev:thesis-demo -- --port 3001
npm run build:thesis-demo
```

The export fails if it finds a match, report or accuracy row after the cutoff.
It records source and app Git commits in `.frozen-snapshot.json` and writes
`checksums.sha256`. Regenerate the final package from a clean worktree after
the thesis models are accepted, passing their directory with `--models-dir`.

## Build And Deploy

Production build:

```bash
npm run build:prod
```

Deploy with local data snapshot:

```bash
npm run deploy:vercel
```

Current public deployment:

```text
https://sport-web-app-eight.vercel.app
```

For a different Vercel project, link and configure Vercel locally, set the required environment variables, then run the deploy command. Pushing Git commits alone does not upload the local `.data` snapshot. The local deploy flow builds and deploys the snapshot explicitly.

### Publication check

`npm run deploy:vercel` publishes only the snapshot of the last finished `npm run build:prod`, byte for byte, and only when it has lost nothing compared with the last published one. It stops when a report day, match, result or saved pre-match forecast is gone or went back, when the result after 90 minutes or the kickoff that decides whether a forecast counts is lost or changes without evidence, when a file is broken, or when it is not known what production serves. Matches are compared by event id; names are used only for a published row without an id. A correction confirmed by the raw data, a moved match and days that leave the 30-day window pass.

| Exit code | Meaning |
| --- | --- |
| `0` | published, and production serves the new marker |
| `1` | the deployment failed, the previous version stays online |
| `20` | blocked, the log has `[PUBLICATION_BLOCKED]` and the reasons |
| `21` | not confirmed: production could not be read or still serves the old marker after 5 minutes; the next run settles it |

The last published state, with the last two report sets, is kept outside the checkout and outside `%TEMP%`: in `%ProgramData%\SportWebApp\publication` on Windows, or in `SPORTWEBAPP_PUBLICATION_DIR` when it is set (required on other systems). A folder inside the checkout or `%TEMP%` is refused. Every checkout on one machine shares this state, because they all publish to the same production. The receipt of the last build is `next-build/publication-build.json`. Production serves only `/publication.json` with the publication id and the snapshot time. Every deployment gets its own id, also when the data did not change, so an old marker never confirms a new deployment.

```powershell
npm run publication:check                 # decision for the current build, changes nothing
npm run publication -- status             # state folder, published version, blocked changes with their ids
npm run publication -- accept <id> --reason "match annulled by the league"
npm run publication -- init --root <daily checkout> --from "$env:TEMP\sportwebapp-data-build"
```

- **First run:** nothing is published until `init` saves the snapshot that is online now. Run it in your own PowerShell window right after a successful deployment, before Windows Storage Sense cleans `%TEMP%`. It refuses a snapshot that lacks a report day or a file of one that exists in `SofascoreData/reports`, a copy that differs from the snapshot, and a run while the scheduled refresh holds `logs/local-automation.lock`.
- **Blocked by a real loss:** restore the data, for example from `snapshots/<id>/reports` in the state folder, and build again. The next good run publishes by itself.
- **Blocked by an intended change:** accept the listed ids and deploy again. A consent covers only those changes, works for one publication and expires after 72 hours. Broken files, a forecast saved for another match, a missing build and an unknown production state cannot be accepted.
- **Lost state folder:** run `init` with the published snapshot, or give up the old baseline with `--replaces <id shown in the message>`. An older copy of the folder does not match the production marker and is blocked.
- **Another machine:** stop the scheduled tasks on the old one, check that `status` shows no open attempt, copy the state folder, set `SPORTWEBAPP_PUBLICATION_DIR`, build and run `publication:check` before the first deployment. Only one machine may publish.

## Tests

```bash
npm test
npm run typecheck
npm run typecheck:test
npm run lint
```

GitHub Actions runs the web and Python tests on Linux and Windows for every pull request and every push to `main` (`.github/workflows/tests.yml`). It never deploys. `typecheck:test` is not part of it yet, because it still reports known errors.

## Repository Hygiene

- keep secrets in `.env.local` or Vercel environment variables, never in committed files
- notebook outputs are stripped with `nbstripout`
- generated diagnostics are useful for analysis, but only commit them intentionally
