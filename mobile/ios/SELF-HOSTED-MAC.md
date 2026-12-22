# Building iOS on your own Mac (self-hosted runner)

The iOS / Apple Watch build needs a Mac. GitHub's Mac pool (`xcode-27`) sometimes has none
free: the job queues and GitHub gives up ("The job was not acquired by Runner of type hosted even
after multiple attempts"). With your own Mac registered as a runner, the TestFlight job runs
there at once whenever it is online, and falls back to GitHub's pool when it is not.

How the choice is made: `.github/workflows/ios-testflight.yml` starts with a small Linux job
(`mobile/scripts/pick-mac-runner.mjs`) that asks GitHub whether a runner labelled `navaid-mac`
is online. The run form also has **Which Mac**: `auto` (default), `self-hosted` (wait for your
Mac) or `github`.

## Safety first: a separate macOS user

The repository is public and has collaborators. Anyone who can push a branch can write a
workflow that targets this runner and run their own code on the Mac. So:

- **Run the runner under its own macOS user** (e.g. `navaid-ci`, a Standard user, not an
  admin): no access to your files, your keychain, iCloud or your browsers.
- Only `ios-testflight.yml` names the runner; no pull-request workflow does
  (`tests/ios-mac-runner.spec.js` keeps it that way).
- The job deletes `~/private_keys` when it ends, so keep nothing of your own there (it is the
  CI user's home, not yours).
- Stop the runner whenever you like (below): builds go back to GitHub's pool.

## 1. Prepare the Mac (once)

As an admin:

1. System Settings -> Users & Groups -> Add User: Standard, `navaid-ci`.
2. Install Xcode 27 (the build needs the iOS 27 SDK; see the comment in the workflow), then in
   Terminal:
   ```bash
   sudo xcodebuild -license accept
   sudo xcodebuild -runFirstLaunch
   xcodebuild -downloadPlatform iOS
   xcodebuild -downloadPlatform watchOS
   ```
3. Keep the Mac awake while it is plugged in (a sleeping Mac takes no jobs):
   System Settings -> Battery / Energy -> prevent automatic sleeping when the display is off,
   or `sudo pmset -c sleep 0`.

Node, npm and everything else the build uses are installed by the workflow itself, per job.

## 2. Register the runner (as `navaid-ci`)

1. Log in as `navaid-ci`.
2. On GitHub: the repository -> Settings -> Actions -> Runners -> **New self-hosted runner** ->
   macOS, ARM64. Run the shown download commands in Terminal.
3. Run the shown `./config.sh --url ... --token ...` command. At the prompts:
   - runner group: Enter (default);
   - name: Enter, or e.g. `navaid-mac`;
   - **additional labels: `navaid-mac`** (this is what the workflow looks for);
   - work folder: Enter (`_work`).
4. Install it as a service, so it starts with this user's login:
   ```bash
   ./svc.sh install
   ./svc.sh start
   ```
5. Leave `navaid-ci` logged in and switch back to your own account (fast user switching: the
   menu bar's user icon or Control Centre). Signing needs `navaid-ci`'s login keychain
   unlocked, which it is while that user is logged in.

The runner shows **Idle** in Settings -> Actions -> Runners.

## 3. Let the workflow see it (the token)

The workflow's own token cannot list runners, so the Mac picker needs one that can:

1. GitHub -> your Settings -> Developer settings -> Personal access tokens -> **Fine-grained
   tokens** -> Generate new token.
2. Repository access: **Only select repositories** -> this repository.
3. Permissions -> Repository permissions -> **Administration: Read-only**. Nothing else.
4. Expiration: up to a year (renew it when GitHub emails you).
5. Copy the token, then: the repository -> Settings -> Secrets and variables -> Actions -> New
   repository secret, name **`RUNNER_STATUS_TOKEN`**.

Without this secret everything keeps working: `auto` simply always picks GitHub's pool (you
can still pick **self-hosted** by hand).

## 4. Try it

Actions -> iOS TestFlight -> Run workflow (or a Release run). The **mac** job's log says
"iOS build on the own Mac (navaid-mac)", and the TestFlight job starts on your Mac within
seconds.

## Stopping and removing

- Pause: as `navaid-ci`, `./svc.sh stop` (or log `navaid-ci` out). Builds use GitHub's pool.
- Remove for good: `./svc.sh uninstall`, then Settings -> Actions -> Runners -> the runner ->
  Remove, and delete the `RUNNER_STATUS_TOKEN` secret.
