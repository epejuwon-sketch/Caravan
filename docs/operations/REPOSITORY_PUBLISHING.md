# Publishing the repository to GitHub

The GitHub remote `epejuwon-sketch/Caravan` holds one commit (`041943a`, `README.md` only). Every
branch in this workspace — 57 commits, 34 migrations, 88 route handlers — exists locally and has
never been pushed. That is why the repository looks empty.

## Why a push from this sandbox fails

| Attempt                                                                  | Result                                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `git push origin feat/caravan-foundation` (credential helper `github-2`) | `remote: Permission to epejuwon-sketch/Caravan.git denied to epejuwon-sketch.` `403`      |
| `git push origin feat/caravan-foundation` (credential helper `github`)   | Same `403`                                                                                |
| `git push https://x-access-token:$TOKEN@github.com/...`                  | `Invalid username or token. Password authentication is not supported for Git operations.` |

`GET /repos/epejuwon-sketch/Caravan` with the same token returns the repository but omits the
`permissions` block, which GitHub only sends when the credential may push. The token is read-only
for this repository. Nothing in the application blocks publishing; the credential does.

## Required permission

Either:

- install the GitHub App that issued the token on `epejuwon-sketch/Caravan` with **Contents: Read
  and write** (and **Workflows: Read and write** if `.github/workflows/` is pushed, which it is), or
- use a personal access token with the `repo` scope as the password in the push URL.

## Push procedure

```bash
cd /workspace/project/Caravan

# 1. Publish the development branch
git push https://<TOKEN>@github.com/epejuwon-sketch/Caravan.git \
  feat/caravan-foundation:feat/caravan-foundation

# 2. Fast-forward main so the default branch shows the application
#    (main is an ancestor of the branch: verified with git merge-base --is-ancestor)
git push https://<TOKEN>@github.com/epejuwon-sketch/Caravan.git \
  feat/caravan-foundation:main

# 3. Optional: publish the stage branches for the programme record
git push https://<TOKEN>@github.com/epejuwon-sketch/Caravan.git \
  p02-foundation p03-public-platform p04-core-data-model p05-auth-security \
  p06-opportunity-registry p07-discovery-ingestion p08-human-verification
```

Step 2 is a fast-forward, not a rewrite: `main` contains only the initial `README.md` commit and is
an ancestor of `feat/caravan-foundation`. No history is discarded and no force is required.

## Transfer without push access

`git bundle create <file> --all` produces a single 1.7 MB file containing every branch and commit.
The receiving machine needs nothing but git:

```bash
git clone --branch feat/caravan-foundation caravan-repository.bundle caravan
cd caravan
git remote set-url origin https://github.com/epejuwon-sketch/Caravan.git
git push origin feat/caravan-foundation main
```

`git bundle verify <file>` reports `The bundle records a complete history.` when the file is intact.

## Checks before publishing

```bash
git ls-files | grep -iE '(^|/)\.env'      # must print only .env.example
git grep -nIE 'sk_live_[A-Za-z0-9]{10,}|re_[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY'
```

`.env.local` is gitignored. The only key-shaped strings in the tree are test fixtures such as
`sk_test_caravan` and documentation quotes.
