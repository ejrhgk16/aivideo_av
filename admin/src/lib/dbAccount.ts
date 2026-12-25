/**
 * The admin app reads and writes only a handful of tables, so it is meant to run as its own MySQL account with just the
 * grants listed in admin/README.md (DB 계정) instead of root. Running as root still works, so this only warns once at
 * startup: refusing to start would take a working operator screen offline over a setting that is being fixed.
 */
export function warnIfRootAccount(user: string | undefined, warn: (message: string) => void = console.warn) {
  if (user?.trim().toLowerCase() !== "root") return;
  warn(
    "DB_USERNAME is root. Give the admin its own account with the grants in admin/README.md (DB 계정) instead of root.",
  );
}
