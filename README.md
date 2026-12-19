<img src="desktop/icon.png" alt="The Agent Slides app icon: a slide on a blue tile with its title selected" width="96">

# Agent Slides

A slide deck editor that runs your own Claude Code: point at anything on a slide, say what you want, and watch the change land.

![The editor on the slide "What Agent Slides does": the title is selected with an outline, handles and a toolbar, and shows as a chip on the agent prompt; above it, the agent's turn shortened the selected bullet 4 to "Export or share" and moved the detail into the speaker notes under the slide](docs/hero.png)

Every deck is a folder with one readable `deck.yaml`. Open it in any editor, keep it in git, and the app picks up your changes live. Agent Slides is MIT licensed and runs on your machine; nothing is hosted for you.

If Agent Slides is useful to you, [star it on GitHub](https://github.com/blazejkustra/agent-slides): it helps other people find it.

## What it does

- **An agent that edits with you.** Select a title, a bullet, an image or a range of your notes, say "make this shorter", and your own Claude Code changes exactly that. Every turn can be undone in one click. See [Talk to the agent](#talk-to-the-agent).
- **Comments for the agent.** Pin notes like "check this claim" to anything on a slide, then ask the agent to work through them.
- **Editing by hand.** Type on the slide, drop in images and videos, crop and resize them, write speaker notes with `[click]` cues and planned times. See [Edit by hand](#edit-by-hand).
- **A presenter window.** Fullscreen slides on the projector, with your notes, the next build, a timer and a clock on your laptop. See [Present](#present).
- **PDF export.** Slides alone, or an A4 handout with the notes. See [Export a PDF](#export-a-pdf).
- **Read-only links.** Publish a deck to your own Cloudflare account at a random address. See [Share a read-only link](#share-a-read-only-link).
- **A plain file format.** One YAML file per deck that people and agents read and diff easily. See [The deck format](#the-deck-format).

## Quick start

### Download the app

1. Download the `.dmg` from the [releases page](https://github.com/blazejkustra/agent-slides/releases). The app runs on Macs with Apple Silicon and macOS 12 or later.
2. Open it and drag Agent Slides into Applications.
3. Open Agent Slides from Applications.

Decks live in `~/Agent Slides`. The first time, Agent Slides adds a short tour deck that explains itself. For the agent, install [Claude Code](https://claude.com/claude-code) and run `claude` once to sign in.

### Run from source

```sh
git clone https://github.com/blazejkustra/agent-slides
cd agent-slides
pnpm install && pnpm start
```

The editor opens in your browser at http://127.0.0.1:4321. Decks live in `~/Agent Slides` (change it with `pnpm start --home <folder>` or `AGENT_SLIDES_HOME`). `pnpm desktop` runs the macOS app from source instead.

## Requirements

- **[Claude Code](https://claude.com/claude-code)**, installed and signed in, for the agent. Agent Slides runs your own `claude` with whatever sign-in it already has (a Claude subscription, an API key, Bedrock or Vertex AI), and usage is billed the way your Claude Code usage normally is. Everything else works without it.
- **From source:** Node 24 and pnpm, plus Chrome or Chromium for PDF export and the agent's slide previews. Agent Slides uses Google Chrome when it is installed and falls back to Playwright's Chromium (`pnpm exec playwright install chromium`). Set `AGENT_SLIDES_CHROME` to use a specific browser. The app renders with its own built-in Chromium.

## Talk to the agent

The agent panel on the right edits the deck for you. Ask for anything from "tighten slide 4" to "add a slide about pricing after this one". The agent edits `deck.yaml`, renders the slides to check its own layout, and says what it changed. Each turn has **Undo these changes**, which reverts the agent's edits and keeps anything you changed by hand since.

**Select what you mean.** Every element on the slide is selectable: the title, each bullet, a quote, a number, a caption, a code block, an image or a video.

- Click to select (an outline with handles appears), Shift-click to add more, or drag across the slide to select an area.
- Select a range in the speaker notes to point at part of what you say.
- Whatever you select shows as a chip on the prompt, so "make this shorter", "move this to the notes" or "why is this here?" apply to exactly that. Remove a chip with its ×.
- The agent gets each element's id, slide and current text, and changes only what you selected unless you ask for more. Questions get answers without edits.

**Leave comments.** Press C (or **Comment** in the selection toolbar, or under the notes) to pin a note to a selection, such as "say this as a number" or "check this claim". Comments show as numbered markers on the slide and in the agent panel. **Ask the agent to handle them** works through the open ones and marks each done with a short reply; you can also mark one done yourself.

## Edit by hand

- Double-click an element or press Enter to edit it in place. Escape stops editing and keeps the element selected. Delete removes the selection.
- In a bullet, Enter adds a new bullet after it and Backspace on an empty one removes it.
- Drop an image or video on the slide to use it. Select it to **Replace** it, switch between fitting and filling its space, drag a filled one to move the crop, or drag a corner to resize it.
- **Speaker notes** sit under the slide. Write `[click]` where you advance a build; other `[brackets]` are stage directions and show dimmed. Set a planned time per slide and the presenter timer tells you if you are ahead or behind.
- **Builds**: tick Builds to reveal bullets one click at a time. Code slides step through `highlight` ranges.
- **Undo, Redo and History** (Cmd+Z, Shift+Cmd+Z, the clock button) cover every change, from you, the agent, or another editor.
- **Import HTML deck** on the home page turns an HTML slide deck (one `<section>` per slide, notes in `<aside class="notes">`) into an Agent Slides deck. Text, notes, timings and the first image or video of each slide come across. Custom layouts and scripted visuals stay behind.

## Present

Press **Present**, then F for fullscreen and S for the presenter window: current and next build, your notes, a timer and a clock. The two windows stay in sync both ways, so a clicker works on either, and videos keep playing while the presenter window has focus. Put the audience window on the projector and press F. Press ? at any time to see every key.

## Export a PDF

**Export** gives you **Slides (PDF)**, one page per slide, or **Slides with notes (PDF)**, an A4 handout with the notes under each slide. Files go to the deck's `exports/` folder, and the text stays selectable.

## Share a read-only link

**Share** publishes the deck as a small static site on your own Cloudflare account, at a random address such as `https://3f9a1c2b7d4e.example.com/`. Anyone with the link can flip through the slides (one at a time or all at once, with or without your notes), play its videos, and download the PDF. Search engines are asked to keep out. **Publish again** updates the same link.

To set it up once:

1. Add a domain to Cloudflare (any domain whose DNS is on Cloudflare).
2. Sign in to Wrangler: `npx wrangler login`.
3. In Agent Slides, open **Share**, then **Set up publishing**, and enter the domain. Add your Cloudflare account ID if your login has more than one account.

Settings are stored in `~/.agent-slides/settings.json`, outside your decks. You can also set `AGENT_SLIDES_SHARE_DOMAIN` and `CLOUDFLARE_ACCOUNT_ID` in the environment. **Preview locally** shows the shared page before you publish. Hidden slides are never published, and notes go out only when you tick the box.

## Keyboard shortcuts

In the editor:

| Key                      | Does                                                    |
| ------------------------ | ------------------------------------------------------- |
| Click, Shift-click, drag | Select an element, add to the selection, select an area |
| Enter or double-click    | Edit the selected element                               |
| Escape                   | Stop editing, then clear the selection                  |
| Delete or Backspace      | Remove the selected elements                            |
| C                        | Comment on the selection                                |
| /                        | Write to the agent                                      |
| Tab                      | Move between elements on the slide                      |
| Up, Down                 | Previous or next slide                                  |
| Cmd+Z, Shift+Cmd+Z       | Undo, Redo (Ctrl on Windows and Linux)                  |

While presenting:

| Key                 | Does                                                          |
| ------------------- | ------------------------------------------------------------- |
| Right, Space, click | Next build or slide                                           |
| Left                | Back                                                          |
| Home / End          | First / last slide                                            |
| Number, then Enter  | Jump to that slide                                            |
| F                   | Fullscreen                                                    |
| S                   | Presenter window: current and next build, notes, timer, clock |
| B                   | Black screen                                                  |
| ?                   | Show every key                                                |

## The deck format

```yaml
title: Talks you build by talking
author: Agent Slides sample deck
theme: paper # paper, night or signal

slides:
  - id: what # stable id; Agent Slides and the agent address slides by it
    layout: bullets
    title: What Agent Slides does
    build: true # one bullet per click
    bullets:
      - You describe the change, the agent edits the deck
      - Slides and speaker notes live side by side
    time: 60 # planned seconds, for the presenter timer
    notes: |
      - Four things, one per click
      - [click] The agent does the typing, you do the deciding
```

| Layout      | Fields                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `title`     | `title`, `subtitle`, `media` (full-bleed backdrop)                                               |
| `section`   | `title`, `subtitle`                                                                              |
| `bullets`   | `title`, `bullets`                                                                               |
| `statement` | `text`, `author`                                                                                 |
| `number`    | `number`, `label`, `text`                                                                        |
| `media`     | `title`, `media`, `caption`, `fit` (`cover` or `contain`), `sound`                               |
| `split`     | `title`, `bullets`, `media`, `caption`                                                           |
| `code`      | `title`, `code`, `language`, `highlight` (line ranges such as `"1-3"`, one per click), `caption` |

Any slide can also have `notes`, `time`, `build` and `hidden`. Slides with media can set `focus` (the crop point, such as `"30% 50%"`) and `size` (10 to 99, a percentage of the space). Text supports `**bold**`, `*italic*`, `` `code` ``, `==highlight==` and `[links](https://…)`. Media paths are relative to the deck folder, usually `assets/`.

Agent Slides keeps its own data (history, agent chat, comments, share state) in the deck's `.agent-slides/` folder. Add it to `.gitignore` if you keep decks in git.

## What leaves your machine

Agent Slides sends data off your machine only through these two features, and only when you use them:

- **The agent** runs your own Claude Code, which sends Anthropic (or the cloud provider you use with it) your prompts, the deck's text and notes, and the slide previews it renders, under that account and its terms.
- **Share** uploads the published copy of the deck to your Cloudflare account.

## Contributing

Bug reports and fixes are welcome.

```sh
pnpm dev               # rebuild the web app on change and run the server
pnpm test              # typecheck and unit tests
pnpm lint
pnpm format:check
pnpm verify            # drive the built app in Chromium, WebKit, Firefox and Chrome; output in test-output/
pnpm verify --ios      # also play a shared video in Safari on a fresh simulator for every installed iOS runtime (macOS)
pnpm verify --agent    # also run real agent turns with your Claude Code sign-in
pnpm verify --smoke    # the short Chromium run CI uses
```

If Firefox cannot start on your machine, run it in Docker and pass `--firefox-server`:

```sh
docker run --rm -d --init --ipc=host -p 127.0.0.1:3999:3000 mcr.microsoft.com/playwright:v1.66.0-noble \
  /bin/sh -c "cd /tmp && npx -y playwright@1.66.0 run-server --port 3000 --host 0.0.0.0"
pnpm verify --firefox-server=ws://127.0.0.1:3999/
```

`pnpm verify` serves the share copy through `npx wrangler@4 dev` and reads PDFs back with poppler (`pdftoppm`, `pdftotext`) when it is installed. See [planning/DECISIONS.md](planning/DECISIONS.md) for why Agent Slides is built the way it is.

The name lives in `src/brand.ts`. To rename the project, run `node scripts/rename.ts "New Name"` and commit the result.

## Releasing

The macOS app is Electron around the same server (`src/desktop/`, `electron-builder.yml`).

```sh
pnpm desktop           # run the app from source
pnpm dist              # an ad-hoc signed app and DMG in dist/desktop/, for this Mac only
```

Releases are built, signed and published by GitHub Actions (`.github/workflows/release.yml`) when a `v*` tag is pushed. Add these repository secrets once (Settings > Secrets and variables > Actions):

- `MACOS_CERT_P12`: the Developer ID Application certificate with its private key, exported as .p12 and base64 encoded (`base64 -i cert.p12 | pbcopy`)
- `MACOS_CERT_PASSWORD`: the .p12 password
- `APPLE_ID`: the Apple ID that notarizes
- `APPLE_TEAM_ID`: the Apple Developer team ID
- `APPLE_APP_PASSWORD`: an app-specific password for that Apple ID, from account.apple.com

Then, for each release:

1. Set the version in `package.json` and `src/brand.ts`, write the notes in `docs/releases/v<version>.md` and commit.
2. Tag and push:

   ```sh
   git tag -a v0.0.1 -m "Agent Slides 0.0.1"
   git push origin main v0.0.1
   ```

   The workflow checks that the tag matches both versions and that the notes exist, imports the certificate into a temporary keychain, runs `pnpm dist:signed`, checks the DMG with `stapler validate` and Gatekeeper, and creates the GitHub Release with the DMG and the notes. Versions starting with 0.0 are marked as pre-releases. A tag pushed without `MACOS_CERT_P12` fails without publishing anything; running the workflow by hand without it makes an ad-hoc DMG as a workflow artifact.

3. Install the DMG from the release and try it. `node scripts/desktop/check-app.ts --port 9412 --home <decks folder> --agent` drives a copy opened with `--remote-debugging-port=9412` through the main flows and saves screenshots to `test-output/release/`.

To sign and notarize on your own Mac instead, with a Developer ID Application certificate in the keychain, run `pnpm dist:signed` with either a notarytool keychain profile (`AGENT_SLIDES_NOTARY_PROFILE=<profile>`, made with `xcrun notarytool store-credentials`) or an App Store Connect API key (`AGENT_SLIDES_NOTARY_KEY_ID=<key id> AGENT_SLIDES_NOTARY_ISSUER=<issuer id>`, key read from `~/.appstoreconnect/private_keys/AuthKey_<key id>.p8` or `AGENT_SLIDES_NOTARY_KEY_FILE`). It signs, notarizes and staples the app and its DMG and copies the DMG to `release/`. Publishing always goes through the tag.

## License

MIT, see [LICENSE](LICENSE). The bundled fonts (Inter and JetBrains Mono) are under the SIL Open Font License, and code highlighting uses highlight.js (BSD 3-Clause). The macOS app is built on Electron (MIT) and Chromium, whose licenses ship inside it. Not affiliated with Anthropic.
