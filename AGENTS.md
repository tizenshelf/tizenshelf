# For agents

TizenShelf is an app store for Samsung TVs. These are the facts an agent needs
to change it. People start at [README.md](README.md) and
[CONTRIBUTING.md](CONTRIBUTING.md); the rules there hold here too.

## Find your way

| Question                              | Read                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| Which package does what               | [docs/architecture.md](docs/architecture.md)                                    |
| What happens in an install or update  | [docs/flows/](docs/flows/install-an-app.md): one function at a time, with files |
| What a screen must look and move like | [docs/design.md](docs/design.md)                                                |
| What a word means                     | [docs/glossary.md](docs/glossary.md)                                            |
| What each check proves                | [docs/ci.md](docs/ci.md)                                                        |

Skills for common jobs are in [`.agents/skills`](.agents/skills):

| Job                                      | Skill                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| Change a screen of the store             | [change-a-store-screen](.agents/skills/change-a-store-screen/SKILL.md) |
| Add or correct text in a language        | [translate-the-store](.agents/skills/translate-the-store/SKILL.md)     |
| Make something work on an older TV       | [support-an-old-tizen](.agents/skills/support-an-old-tizen/SKILL.md)   |
| Find why a check of a pull request fails | [read-a-red-check](.agents/skills/read-a-red-check/SKILL.md)           |

## See the store and drive it

[tv-harness](https://github.com/tizenshelf/tv-harness) runs the built store at
a TV's speed. Clone it next to this folder and install it, as "Test without a
TV" in CONTRIBUTING.md says. It is also an MCP server:

```json
{
  "mcpServers": {
    "tv-harness": { "command": "node", "args": ["/path/to/tv-harness/bin/tv-harness.mjs", "mcp"] }
  }
}
```

Run `npm run build`, then start the app `packages/store/out/widget`. The item
with the focus has the class `f` and the id `f-<its name>`: expect
`#f-home-install.f` before Enter, not only `.f`. A first start opens the first-run screen:
Enter on **Continue** goes to Home. The harness reads the real catalog. An
install stops at the certificate step, because there is no TV.

## Change it

- `packages/store`, `packages/runtime` and `packages/core` run on TVs: ES5,
  Node.js 4.4.3 and Chromium 47. "Code on the TV" in CONTRIBUTING.md lists what
  must not be used.
- Build first, then run the test file of what you changed:
  `npm run build:test && node --test packages/store/test/<name>.test.mjs`.
  Before the pull request: `npm test` and `npm run lint`.
- A change has a test that fails without it. Prove a behaviour once.
- Text from outside (an app's name, release notes, an address) has a bounded
  length and never becomes markup or a selector.
- Do not add a script, a check or a dependency for what exists or for what a
  few lines do.
- A timing budget in `scripts/bench-budgets.json` is a limit. When it fails,
  find where the time goes. Do not raise it.
- Never send keys to a real TV, and never install on one, unless the person
  asked for it in this session.
- Say in the pull request what you ran and what you did not check. The person
  who opens it must understand the change.
