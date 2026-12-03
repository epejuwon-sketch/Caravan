# Contributing to CARAVAN

1. Read [`docs/ENGINEERING_GOVERNANCE.md`](docs/ENGINEERING_GOVERNANCE.md). The status
   vocabulary and the honesty rules are not optional.
2. Set up the project with [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).
3. Open a branch, make one focused change, and run the full gate before pushing:

   ```bash
   npm run verify
   npm run test:db      # needs TEST_DATABASE_URL
   npm run build && npm run test:e2e
   ```

4. Open a pull request that states what changed, what you verified and how, and what remains
   unverified. Do not claim production readiness from unit tests.
5. Update `CARAVAN_VERIFICATION_LEDGER.md` and `CARAVAN_CAPABILITY_REGISTER.md` with evidence for
   any capability change.

Do not commit secrets, real user data or real funding-opportunity data. Fixtures must be
synthetic.

Report security issues privately, per [`docs/SECURITY.md`](docs/SECURITY.md).
