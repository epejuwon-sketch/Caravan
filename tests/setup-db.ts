import "../scripts/load-env";

const url = process.env.TEST_DATABASE_URL;

if (!url) {
  throw new Error(
    "TEST_DATABASE_URL is required for the database test project. " +
      "Start PostgreSQL and set TEST_DATABASE_URL (see .env.example).",
  );
}

let databaseName = "";
try {
  databaseName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
} catch {
  throw new Error("TEST_DATABASE_URL is not a valid PostgreSQL URL.");
}

if (!databaseName.endsWith("_test") && process.env.ALLOW_TEST_DB_ANY !== "1") {
  throw new Error(
    `Refusing to run destructive database tests against "${databaseName}": ` +
      "the database name must end with _test. Set ALLOW_TEST_DB_ANY=1 only for an isolated throwaway server.",
  );
}

// Optional integrations are removed so the suite always exercises the same
// "foundation only" environment, regardless of the developer's .env.local.
for (const key of [
  "AUTH_SECRET",
  "PAYSTACK_SECRET_KEY",
  "PAYSTACK_PUBLIC_KEY",
  "FLUTTERWAVE_SECRET_KEY",
  "FLUTTERWAVE_PUBLIC_KEY",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
]) {
  delete process.env[key];
}
process.env.STORAGE_DRIVER = "none";
process.env.EMAIL_PROVIDER = "none";
process.env.BILLING_LIVE_ENABLED = "false";

process.env.DATABASE_URL = url;
process.env.APP_URL ??= "http://localhost:3000";
process.env.LOG_LEVEL ??= "silent";
Object.assign(process.env, { NODE_ENV: "test" });
