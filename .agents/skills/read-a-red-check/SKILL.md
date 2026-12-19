---
name: read-a-red-check
description: Use when a GitHub check of a TizenShelf pull request is red, or a test passes here and fails in CI.
---

# Read a red check

1. `required` only adds the others up. Open the job that its summary names.
2. The job's last step prints the command that reproduces it. [docs/ci.md](../../../docs/ci.md) has a row
   for each workflow: what it checks and what to do.
3. Run that command. Read the first error, not the last one.
4. It passes here: CI has fewer and slower cores. Try `taskset -c 0 <command>`. A test that waits for a
   time, and not for the thing itself, fails there. Fix the wait.
5. Compare with `main`: is the same job green on its last commit? If so, your change did it.
6. Say the cause in one sentence before you change code. "Flaky" is not a cause.

| Check        | Often                                                                              |
| ------------ | ---------------------------------------------------------------------------------- |
| `commitlint` | The subject is longer than 60 characters or has a capital letter                   |
| `bench`      | Work was added to the start. Find it and remove it; the budget stays               |
| `screens`    | Cut text in a long language or at 130 %. The artifact `screens-N` has the pictures |
| `floors`     | A function that Node.js 4.4.3 does not have                                        |
| `codeql`     | Text from outside reaches markup, a pattern or a path                              |

Do not run a job again and again until it is green, and do not raise a limit or skip a test.
