# Releasing Letterwing

Letterwing checks GitHub for its latest **published** release, so publishing one updates everyone who uses it. Every
release goes through the same steps: tests pass on main first, then a version tag, then GitHub builds the installers
into a draft, and a person checks the draft and publishes it.

You need write access to the repository; nothing else. The installers are built on GitHub, not on your computer, and
the sign-in IDs they need are already in the repository's secrets.

## One-time setup

```sh
git clone https://github.com/Wingwright-Labs/Letterwing.git
cd Letterwing
npm install
gh auth login        # GitHub's command line tool (https://cli.github.com), used below; optional
```

To try *Sign in with Google / Microsoft* in a build on your own computer, you need a `.env.local` with the sign-in IDs
(see [SETUP.md](SETUP.md)). Ask the repository admin for the values, privately; never commit that file. Releases
don't need it.

## 1. Make the change on main

```sh
npm run dev          # run Letterwing with your changes
npm test             # unit and end-to-end tests (no network needed)
npm run typecheck
npm run test:ui      # starts Letterwing, clicks through it and checks the screens (Linux: xvfb-run -a npm run test:ui)
```

Commit and push to `main`. Pushing starts **Build** on GitHub (the *Actions* tab): tests on Windows and Linux, then
the installers.

## 2. Wait for the build to pass

Don't tag until the **Test** jobs for your latest commit are green on both Windows and Linux:

```sh
gh run list --branch main --limit 3      # or the repository's Actions tab
```

If one fails, fix it on main and push again. A tag can't be moved once it's pushed, so a broken tag costs a version
number.

## 3. Write the release notes

Add the new version at the top of [CHANGELOG.md](../CHANGELOG.md), under `# Changelog`:

```markdown
## 0.1.39

**New**
- What changed, in words the people using Letterwing understand (Settings → where to find it).

**Fixes**
- What was wrong, and that it's fixed.
```

This file is built into the app: after an update Letterwing shows these notes in its *What's new* window. So write
them before tagging, and keep the heading exactly `## <version>`.

Cover everything since the last **published** release. If a version was tagged but its draft never published, fold
its notes into the next one.

## 4. Set the version and tag it

```sh
npm version 0.1.39 --no-git-tag-version      # updates package.json and package-lock.json only
git add CHANGELOG.md package.json package-lock.json
git commit -m "Letterwing 0.1.39"
git tag v0.1.39
git push
git push origin v0.1.39
```

Always the next unused number: check the
[releases page](https://github.com/Wingwright-Labs/Letterwing/releases) (drafts included) and `git tag`.

## 5. Check the draft and publish

The tag starts a build that runs the tests again, makes the Windows and Linux installers and, when everything
passes, creates a **draft release** with all the files (21 of them). Drafts are visible only to people with access to
the repository.

On the releases page, open the draft and *Edit*:

- **Title**: `Letterwing 0.1.39`
- **Description**: the notes from the changelog, headed `## What's new in 0.1.39`
- Install it yourself first if you can (see below), then click **Publish release**.

Publishing makes it the *Latest* release: every copy of Letterwing offers it within a few hours (or straight away
with Settings → About → *Check for updates*). Delete any drafts it replaces.

## A beta first (optional)

To let people try a version before everyone gets it, release it as a beta: the same steps, with a version
like `0.1.57-beta.1` (then `-beta.2`, and so on).

- **Changelog:** the heading is `## 0.1.57-beta.1`.
- **Tag:** `v0.1.57-beta.1`. The build marks a tag with a dash as a *pre-release* draft.
- **Publish:** publish it as a pre-release; don't tick *Set as the latest release*. Only copies with Settings →
  About → *Get beta versions* on are offered it.
- **The release itself:** when the beta has done its job, release `0.1.57` as usual. Everyone gets it, and copies
  on the beta move to it too (a release is newer than its betas).

## Installing a build to try it

From the draft's files (or a published release):

| System | File | Install or upgrade |
|---|---|---|
| Windows | `Letterwing-0.1.39-setup.exe` (or `-portable-x64.exe`, no install) | run it |
| Fedora, RHEL, openSUSE | `Letterwing-0.1.39-linux-x86_64.rpm` | `sudo dnf install ./Letterwing-0.1.39-linux-x86_64.rpm` (openSUSE: `sudo zypper install …`) |
| Ubuntu, Debian | `Letterwing-0.1.39-linux-amd64.deb` | `sudo apt install ./Letterwing-0.1.39-linux-amd64.deb` |
| Arch | `Letterwing-0.1.39-linux-x64.pacman` | `sudo pacman -U Letterwing-0.1.39-linux-x64.pacman` |
| Any Linux | `Letterwing-0.1.39-linux-x86_64.AppImage` | make it executable and run it |

ARM computers have their own files (`arm64`, `aarch64`).

The same commands upgrade an older version in place; mail, accounts and settings are kept.

## If something goes wrong

- **The tag build failed**: open the run in *Actions* to see why, fix it on main, wait for main to pass, and release
  the next number (0.1.40). Delete the failed tag's draft if one was made.
- **A published release has a bad bug**: don't delete it. Fix it and publish the next version; everyone updates to that.
- **macOS**: not built at the moment. Set the repository variable `BUILD_MACOS` to `true` to build and test it too.
