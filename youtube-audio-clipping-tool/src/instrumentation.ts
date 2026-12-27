/**
 * Next.js instrumentation hook — runs once when the Node server boots.
 * We use it to bootstrap the (possibly embedded) database schema before the
 * server accepts traffic, so route handlers never race table creation.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { dbReady } = await import("./db");
    await dbReady();
  }
}
