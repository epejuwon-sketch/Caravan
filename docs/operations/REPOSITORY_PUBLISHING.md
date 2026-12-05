# Publishing the repository to GitHub

The repository is published to `epejuwon-sketch/Caravan`. `main`, `feat/caravan-foundation` and
`publish/caravan-funding-platform` all point at the same commit; the first push to `main` was a
fast-forward from the initial `README.md` commit.

## How publishing works

OpenHands brokers a short-lived GitHub App token to the sandbox. The git credential helper
(`~/.openhands/git-credential-helper`) exchanges the sandbox access token at
`https://app.all-hands.dev/api/v1/webhooks/secrets` and returns the result as the git password for
username `x-access-token`. `git push` then authenticates with it.

There is no separate server-side publish API: the sandbox agent server exposes git reads
(`/api/git/changes`, `/api/git/commits`, `/api/git/repositories/search`) but no push endpoint, and
`/api/refresh-tokens` was removed. Pushing means pushing from the sandbox.

## Diagnosing a failed push

Work through these in order; each has a distinct signature.

| Symptom                                                                                 | Meaning                                                            | Action                                                                                 |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `Invalid username or token. Password authentication is not supported`                   | Token revoked or expired (8-hour lifetime)                         | Re-authorise the GitHub integration, or start a new conversation to mint a fresh token |
| `Permission to <owner>/<repo>.git denied to <user>` (403) while `GET /user` returns 200 | App authorised but **not installed**, so no repository permissions | Install the app on the account and select the repository                               |
| `403 Resource not accessible by integration` on `POST /git/refs`                        | Installation exists but lacks `Contents: Read and write`           | Raise the permission in the app installation                                           |
| Push rejected with `protected branch hook declined`                                     | Branch protection                                                  | Open a pull request instead                                                            |

Two checks isolate the cause without touching a branch:

```bash
# 1. Is the token valid, and whose is it?
curl -s -u "x-access-token:$TOKEN" https://api.github.com/user

# 2. Does an installation exist, and can it write?
curl -s -u "x-access-token:$TOKEN" https://api.github.com/user/installations
curl -s -o /dev/null -w '%{http_code}\n' -X POST -u "x-access-token:$TOKEN" \
  -H 'Accept: application/vnd.github+json' \
  https://api.github.com/repos/OWNER/REPO/git/refs \
  -d '{"ref":"refs/heads/write-probe","sha":"<sha>"}'
```

`total_count: 0` on the installations call is the definitive sign that authorisation succeeded but
installation did not. Delete the probe branch afterwards (`DELETE /git/refs/heads/write-probe`).

A user token with no installation can still read a public repository anonymously, so a successful
read proves nothing about write access.

## Required permissions

The OpenHands GitHub App requests 8-hour user tokens with `Contents: Read and write` and
`Workflows: Read and write` among others. Workflows is required because `.github/workflows/` is part
of the tree. Repository access depends on the installation's repository selection and the user's own
permission on the repository.

## Publishing a branch

```bash
git push origin feat/caravan-foundation              # development branch
git push origin feat/caravan-foundation:main         # fast-forward main once the branch is verified
git ls-remote origin                                 # confirm every ref hash
```

Verify the tree, not just the ref: compare `git ls-tree -r <sha>` against the remote tree from
`GET /repos/{owner}/{repo}/git/trees/{sha}?recursive=1`. Matching blob SHAs prove the content is
identical.

## Transfer without push access

`git bundle create <file> --all` produces a single ~1.7 MB file with every branch and commit:

```bash
git clone --branch feat/caravan-foundation <bundle> caravan
cd caravan
git remote set-url origin https://github.com/OWNER/REPO.git
git push origin feat/caravan-foundation main
```

`git bundle verify <file>` reports `The bundle records a complete history.` when intact.

## Checks before publishing

```bash
git ls-files | grep -iE '(^|/)\.env'      # must print only .env.example
git grep -nIE 'sk_live_[A-Za-z0-9]{10,}|re_[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY'
```

`.env.local` is gitignored. The only key-shaped strings in the tree are test fixtures such as
`sk_test_caravan` and documentation quotes.
