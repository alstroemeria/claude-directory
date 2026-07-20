export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureAutoIndex } = await import("./lib/search");
    ensureAutoIndex();
  }
}
