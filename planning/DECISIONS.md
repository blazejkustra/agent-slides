# Decisions

Short notes on the choices behind Agent Slides v1, so the next person can disagree with them on purpose.

## Shell: a local server and the browser you already have

Agent Slides is a Node process (`pnpm start`) that serves the editor at `127.0.0.1` and opens it in your default browser. Since 0.0.1 a macOS app wraps the same server (see the next section), and browser mode keeps working.

- **Presenting needs two windows on two screens.** Browsers already do fullscreen, multi-monitor windows and `BroadcastChannel` sync between them, and presenters already trust their browser on a projector. The presenter window is a second tab opened with S.
- **The agent needs a real machine.** Claude Code runs as a local process with the user's own sign-in, reads and writes files, and renders slides through headless Chrome. A local Node server gives it all of that with no packaging work.
- **PDF and share builds reuse the same renderer.** Export prints the same page the audience sees (through Playwright in browser mode, through Electron's Chromium in the app), so a slide looks identical in the editor, in present mode, in the PDF and on the shared link.
- **Cost of the choice:** no app icon or menu bar, and the user needs Node and pnpm. The desktop app below adds both around the same server without changing the format or the UI.

The server listens only on `127.0.0.1` and rejects requests whose `Host` or `Origin` points anywhere else, so other sites cannot drive it.

## Desktop app: Electron around the same server

The macOS app (0.0.1) is Electron 44 packaged with electron-builder, following Uncut. It sits next to browser mode: `pnpm start` works as before, and `pnpm desktop` runs the app from source.

- **The server runs inside the app.** The main process (`src/desktop/main.ts`) starts the same `AppServer` on `127.0.0.1` (port 4321, or a free one when that is taken) and opens the editor in a window. Present opens a fullscreen window and S opens the presenter as a second window; they stay in sync through `BroadcastChannel` as in the browser. Links to other sites open in the default browser, and the menu bar has the usual Edit, View, Window and Help menus.
- **Rendering uses Electron's Chromium.** PDF export, the agent's slide pictures and the share build load the print page in a hidden offscreen window and call `printToPDF` or `capturePage`, so the app needs no Chrome and no Playwright download. Both renderers sit behind one small interface in `src/server/browser.ts`.
- **The agent still runs the user's own `claude`.** Apps opened from Finder get a bare PATH, so at launch the app asks the login shell for PATH and Claude Code's sign-in variables, as Uncut does, and adds the usual install folders (`~/.local/bin`, Homebrew). Without `claude` the agent panel says how to install it. The Agent SDK's own Claude Code binary stays out of the app.
- **Packaging:** esbuild bundles the main process into `dist/app` next to the web build and the tour deck, so no `node_modules` ship. Apple Silicon only for now. `pnpm dist:signed` signs with a Developer ID identity, the hardened runtime and a secure timestamp, then notarizes and staples the app and its DMG with a notarytool keychain profile (`AGENT_SLIDES_NOTARY_PROFILE`) or an App Store Connect API key read from environment variables, the same steps as Uncut's script.
- **Releases come from CI, as in Uncut.** Pushing a `v*` tag runs `.github/workflows/release.yml` on a macOS arm64 runner: it builds a temporary keychain from the secrets `MACOS_CERT_P12`, `MACOS_CERT_PASSWORD`, `APPLE_ID`, `APPLE_TEAM_ID` and `APPLE_APP_PASSWORD`, stores a notarytool profile in it, runs `pnpm dist:signed`, checks the DMG with `stapler validate` and Gatekeeper, and creates the GitHub Release with the DMG and `docs/releases/<tag>.md` (a pre-release while the version starts with 0.0). The keychain is deleted at the end of every run. CI uses an Apple ID with an app-specific password, so no .p8 key file lives in GitHub. A tag without the certificate fails before building, so an unsigned DMG is never published. The tag must match the version in `package.json` and `src/brand.ts`. `pnpm release` (tag, push and publish a locally signed DMG) is gone: its pushed tag would start the workflow too, and two sources for one release would race.
- **Not yet:** auto-update and an Intel build. Publishing a share link still runs `npx wrangler`, so it needs Node; Preview locally works without it.

## Deck format: one YAML file per deck

A deck is a folder: `deck.yaml`, `assets/`, and the app's own `.agent-slides/` (history, agent chat, share state) and `exports/`.

- **One file the agent can read whole.** A ten-minute talk fits in a few hundred lines, so the agent sees the full deck in one Read and edits it with plain text edits. It needs no special tools and no JSON escaping.
- **People can read and diff it.** YAML block literals keep notes as normal paragraphs. Comments and formatting survive manual edits because Agent Slides edits the YAML document tree (the `yaml` library's Document API) and leaves untouched lines alone.
- **Stable slide ids** (`id: what`) let the editor, the agent, history and undo address slides by name, so reordering never confuses them. Missing ids are filled in automatically.
- **Layouts over free positioning.** Eight layouts (title, section, bullets, statement, number, media, split, code) and three themes. The agent cannot misplace a text box because there are none; it picks a layout and fills fields. Text shrinks to fit when it runs long.
- **Builds are part of the slide**: `build: true` reveals bullets one per click, `highlight` steps through code. Present mode, the presenter window and the timer all count the same steps.

Markdown files were the alternative. They are lovely to write, but notes, layout fields, builds and timings would all need conventions bolted on, and the agent edits structured fields more reliably than it rearranges prose.

## Manual edits and agent edits use the same path

Every edit, from the canvas, the notes box, the agent or another editor, ends up as a new version of `deck.yaml`. The server watches the file, parses it, records a history snapshot and pushes the new deck to every open window over server-sent events.

- Inline edits go through small operations (`set`, `insertSlide`, `moveSlide` and so on) addressed by slide id, applied to the YAML tree.
- Typing is grouped into one history entry per field (and per bullet split) so Undo steps feel natural.
- **Undo these changes** on an agent turn reverts that turn semantically. Agent Slides keeps the deck from before and after the turn and puts back only the fields the agent changed that nobody touched since, so later hand edits survive.

## Agent: the user's own Claude Code through the Agent SDK

The agent panel runs the Claude Agent SDK `query()` with `pathToClaudeCodeExecutable` pointing at the user's installed `claude`. It uses whatever sign-in that install already has (subscription, API key, Bedrock, Vertex) and the env from the user's `~/.claude/settings.json`. Agent Slides does not touch or strip auth.

- **Tools:** Read, Edit, Write, Glob, Grep, WebSearch, WebFetch, plus three Agent Slides tools over an in-process MCP server: `look_at_slides` (renders slides to PNG so the agent checks its own layout), `check_deck` (parses the file and reports problems) and `resolve_comment` (closes a comment with a reply).
- **Guardrails** sit in `canUseTool`: writes only inside the deck folder (outside `.agent-slides/`, with symlinks resolved), no reads of keys or `.env` files, no shell. A hook validates `deck.yaml` after each edit and tells the agent about YAML errors right away.
- **Context per turn:** the slide you are looking at, what you selected, your open comments, and a summary of what you changed by hand since the last turn, so "make this shorter" and "keep my wording" mean what you expect.
- **User settings are not loaded** (`settingSources: []`), so a user's project hooks or CLAUDE.md files do not leak into deck editing. The system prompt describes the deck format.
- Replies stream into the panel. Each turn shows the files it touched, how many slides changed, and Undo.

## Selecting things and leaving comments

Every element on the slide (title, subtitle, each bullet, quote, author, number, label, caption, code, image or video) can be selected, edited in place and handed to the agent.

- A click selects with an outline and handles, Shift-click adds to the selection, a drag draws an area, and a range in the notes box counts too. Enter or a double-click edits, Escape leaves, Delete removes, and every change goes through the same operations and undo as typing.
- The selection shows as chips above the prompt. Each turn sends a `<selection>` block with a stable id per element (`what.bullets[2]`, `quote.text`, `what.notes` with a character range), the slide, the layout and the current text, so "make this shorter" or "why is this here" points at exactly one thing. Bullets are found again by their text if they moved.
- Comments are notes for the agent pinned to a selection. They live in `.agent-slides/comments.json`, show as numbered markers on the slide, and go to the agent in a `<comments>` block. The agent closes one with the `resolve_comment` tool and a short reply, and you can mark one done yourself.
- This follows Uncut's "add to chat" mentions: the same idea of picking things on screen and naming them in the prompt, with ids the agent can act on.

## Images and videos: crop and size on the slide

Media has two optional fields, `focus` (an `object-position` such as `30% 50%`) and `size` (10 to 99, a percentage of its box). Dragging a filled image pans the crop, the corner handles resize, and Reset removes both. They are plain fields in `deck.yaml`, so the agent can set them too, and the PDF and shared page render them the same way.

## Present mode and presenter window

- Present mode reads the slide and build from the URL hash (`#/4/2`), so reloads and links keep your place.
- The presenter window and audience window share a `BroadcastChannel` per deck. Both can drive, so a clicker on either window works.
- Videos keep playing when the presenter window takes focus. Agent Slides resumes any video the browser paused while its window was hidden.
- The timer starts when you leave slide 1, and with planned times set it shows whether you are ahead or behind.

## Share: static site on the user's Cloudflare account

Share builds a static copy (viewer, `deck.json`, referenced assets, fonts, `slides.pdf`) into `.agent-slides/share/site` and deploys it with `npx wrangler@4 deploy` as a Workers static-assets project on a random 12-character subdomain of the user's domain.

- The random subdomain is created once and stored, so **Publish again** keeps the same link.
- `X-Robots-Tag: noindex, nofollow`, a `robots.txt` that disallows everything, and a robots meta tag keep it out of search engines. `workers_dev` and preview URLs are off, so the only address is the custom domain.
- Hidden slides are never published. Notes are left out unless you tick the box.
- The domain and account id come from `~/.agent-slides/settings.json` or the environment, so nothing account-specific is committed or baked in.
- Workers static assets answer every request with the whole file and ignore `Range`, and iOS Safari will not play a video served that way. The share Worker (`src/server/share-worker.js`) runs first, serves `Range` requests itself with `206` and the right `Content-Length`, answers `416` for ranges past the end, and passes everything else through to the assets. It was checked on an iOS simulator against `wrangler dev`.

Hosting on someone else's service (an Agent Slides cloud) would make sharing one click, but it needs accounts, storage and abuse handling. Publishing to the presenter's own Cloudflare keeps v1 free of servers we would have to run.

## Room for coworking later

Nothing in v1 is multi-user, but the pieces it would need are already in place: every change is an operation addressed by stable ids, history records who made each change (you, the agent, or another editor), and every window already renders from server-pushed deck snapshots. Comments would hang off slide ids. Live co-editing would mean relaying operations between machines instead of between windows.

## One place for the name

The product name, package name, default deck folder, data folder, environment variable prefix, Worker name prefix and MCP server name all come from `src/brand.ts`. `node scripts/rename.ts "New Name"` rewrites that file and the remaining mentions in docs, samples and package metadata, and a unit test fails if the name shows up anywhere else in `src/`.

## Known limits

- The agent cannot ask for approval mid-turn. Writes inside the deck are allowed and everything else is denied, and the user reviews afterwards with Undo.
- Agent Slides loads no Claude settings files, so it skips an `apiKeyHelper` set there. Env-based and keychain sign-ins work.
- Turn revert works per field. If you and the agent both changed the same field, your version wins and the agent's change stays partly applied.
- HTML import keeps text, notes, timings and the first media per slide. Custom visuals and scripted animations do not come across.
- No themes editor yet: three built-in themes, chosen per deck.
