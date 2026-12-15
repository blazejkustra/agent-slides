# Podium

Podium makes slide decks you steer by talking to an agent. You ask for a change ("tighten slide 4", "move the numbers into the notes", "add a slide about pricing") and watch it land on the slide. You can also click any text and type, and the speaker notes sit right under the slide, so you can edit what the audience sees and what you say at the same time.

Every deck is a folder with one readable `deck.yaml`. You can open it in any editor, keep it in git, and the app picks up your changes live.

## Start

You need Node 24 and pnpm. For the agent you need [Claude Code](https://claude.com/claude-code) installed and signed in (any sign-in works: subscription, API key or cloud provider). Podium runs your own `claude` with its own settings.

```sh
pnpm install
pnpm start
```

`pnpm start` builds the app and opens it at http://127.0.0.1:4321. Decks live in `~/Podium` (change it with `pnpm start --home <folder>` or `PODIUM_HOME`). The first time, Podium adds a short tour deck that explains itself.

## Make a deck

- **New deck** on the home page starts a blank deck or a copy of the tour.
- **Import HTML deck** turns an HTML slide deck (one `<section>` per slide, notes in `<aside class="notes">`) into a Podium deck. Text, notes, timings and the first image or video of each slide come across. Custom layouts and scripted visuals do not, so check each slide afterwards.

## Edit

- **Talk to the agent** in the panel on the right. It edits `deck.yaml`, renders the slides to check its own work, and tells you what it changed. Each turn has **Undo these changes**, which reverts the agent's edits and keeps anything you changed by hand since.
- **Edit by hand**: click text on the slide and type. Enter adds a bullet, Backspace on an empty bullet removes it. Drop an image or video on the slide to use it.
- **Speaker notes** are under the slide. Write `[click]` where you advance a build; other `[brackets]` are stage directions and show dimmed. Set a planned time per slide and the presenter timer tells you if you are ahead or behind.
- **Builds**: tick Builds to reveal bullets one click at a time. Code slides step through `highlight` ranges.
- **Undo, Redo and History** (Cmd+Z, Shift+Cmd+Z, the clock button) cover every change, from you, the agent, or another editor.

## Present

Press **Present**. In the presentation window:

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

The presenter window and the audience window stay in sync both ways, so you can drive from either. Videos keep playing while the presenter window has focus. Put the audience window on the projector and press F.

## Export a PDF

**Export** gives you `Slides (PDF)`, one page per slide, or `Slides with notes (PDF)`, an A4 handout with the notes under each slide. Files go to the deck's `exports/` folder. PDF export uses Chrome if it is installed and falls back to Playwright's Chromium (`npx playwright install chromium`). Set `PODIUM_CHROME` to use a specific browser.

## Share a read-only link

**Share** publishes the deck as a small static site on your own Cloudflare account, at a random address such as `https://3f9a1c2b7d4e.example.com/`. Anyone with the link can flip through the slides (one at a time or all at once, with or without your notes) and download the PDF. Search engines are asked not to index it. **Publish again** updates the same link.

To set it up once:

1. Add a domain to Cloudflare (any domain whose DNS is on Cloudflare).
2. Sign in to Wrangler: `npx wrangler login`.
3. In Podium, open **Share**, then **Set up publishing**, and enter the domain. Add your Cloudflare account ID if your login has more than one account.

Settings are stored in `~/.podium/settings.json`. You can also set `PODIUM_SHARE_DOMAIN` and `CLOUDFLARE_ACCOUNT_ID` in the environment. Use **Preview locally** to see the shared page before you publish. Hidden slides are never published, and notes are only included when you tick the box.

## The deck file

```yaml
title: Talks you build by talking
author: Podium sample deck
theme: paper # paper, night or signal

slides:
  - id: what # stable id; Podium and the agent address slides by it
    layout: bullets
    title: What Podium does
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

Any slide can also have `notes`, `time`, `build` and `hidden`. Text supports `**bold**`, `*italic*`, `` `code` ``, `==highlight==` and `[links](https://…)`. Media paths are relative to the deck folder, usually `assets/`.

Podium keeps its own data (history, agent chat, share state) in the deck's `.podium/` folder. Add it to `.gitignore` if you keep decks in git.

## Develop

```sh
pnpm dev          # rebuild the web app on change and run the server
pnpm test         # typecheck and unit tests
pnpm lint
pnpm verify       # drive the built app in Chromium and WebKit, export PDFs; output in test-output/
pnpm verify --agent   # also runs one real agent turn with your Claude Code sign-in
```

See [planning/DECISIONS.md](planning/DECISIONS.md) for why Podium is built the way it is.
