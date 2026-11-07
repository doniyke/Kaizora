# Agent guidelines

Each file here is one agent's standing direction. The agent reads its file every time it runs, so changing how an agent works means editing Markdown here, not its code.

| File | Agent |
| --- | --- |
| `campaigns/brief.md` | KAIZORA Campaigns brief agent |

**Changing a file:** edit it, open a PR as usual, and it applies from the next deploy. Write to the agent as "you". Everything in the file is sent to the model, so keep it short and leave out notes meant for people.

**What doesn't belong here:** the limits that must hold however a file is edited (never inventing prices, offers or product facts) and the reply format stay in the agent's code, so an edit can't remove them.

**Adding an agent:** create `<feature>/<agent>.md` and add `"<feature>/<agent>"` to `GUIDED_AGENTS` in `lib/agents/guidelines.ts`. An agent stops rather than runs without its file, and `npm test` fails if a listed file is missing. Each feature keeps its own folder, so Remix Studio can have its own guidelines next to these.

What agents learn from past work is a separate thing: the `agent_memory` table, in `lib/agents/memory.ts`.
