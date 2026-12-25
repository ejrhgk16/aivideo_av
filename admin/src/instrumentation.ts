/** Runs once when the admin server starts, before it handles requests. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertAdminProductionConfig } = await import("@/lib/clientIp");
    try {
      assertAdminProductionConfig();
    } catch (error) {
      // A thrown error only logs "Failed to prepare server" and Next keeps listening, so stop the process instead.
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
  }
}
