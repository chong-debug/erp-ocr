# Agent skill symlinks on Windows and WSL

| Environment                                                            | Skill symlink behavior                                                                                                                                                                      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux/macOS                                                            | Relative symlinks work normally on native filesystems.                                                                                                                                      |
| WSL with checkout under `~/Projects/` or another Linux filesystem path | Recommended on Windows. Clone with Linux Git and run the agent inside WSL; Linux symlinks work without Windows Developer Mode.                                                              |
| WSL with checkout under `/mnt/c/` or another Windows-mounted drive     | Uses Windows filesystem interoperability. Do not assume native Linux symlink behavior or performance; verify links from the environment running the agent. Prefer the WSL Linux filesystem. |
| Native Windows                                                         | Enable Windows Developer Mode or obtain symlink creation privileges, then clone with `git clone -c core.symlinks=true <repository-url>`.                                                    |

WSL is a Linux environment, but opening a Windows checkout from a WSL terminal does not turn it into a Linux
filesystem checkout. Keep Git, Node/pnpm and the agent in WSL when using a WSL checkout. Microsoft recommends storing
projects in the same filesystem as the tools that operate on them; see [WSL filesystem guidance](https://learn.microsoft.com/en-us/windows/wsl/filesystems).

With `core.symlinks=false`, Git checks out links as plain text files containing target paths, so Claude Code cannot
discover the skills through them. Starting WSL later or changing the setting alone does not repair existing plain
files. Preserve local changes and create a fresh checkout with the appropriate Git and symlink support rather than
overwriting the existing checkout. For native Windows requirements, see [Git for Windows symlink setup](https://gitforwindows.org/symbolic-links).

From the repository root in Linux or WSL, verify the skill links with:

```sh
test -L .claude/skills/discover-project && test -f .claude/skills/discover-project/SKILL.md
test -L .claude/skills/draft-project-spec && test -f .claude/skills/draft-project-spec/SKILL.md
test -L .claude/skills/template-alignment && test -f .claude/skills/template-alignment/SKILL.md
test -L .claude/skills/document-quality-review && test -f .claude/skills/document-quality-review/SKILL.md
```

These commands must succeed in the environment running Claude Code. They check the links and target files;
confirm skill discovery separately with `/discover-project`, `/draft-project-spec`, `/template-alignment` and
`/document-quality-review` in Claude Code.
