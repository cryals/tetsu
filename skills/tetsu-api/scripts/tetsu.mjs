import { stdin } from "node:process";

async function request() {
  const [method = "GET", path = "me", option, ...extra] = process.argv.slice(2);
  const { TETSU_URL, TETSU_TOKEN } = process.env;
  if (!TETSU_URL || !TETSU_TOKEN)
    throw Error("Set TETSU_URL and TETSU_TOKEN in the environment");
  const base = new URL(TETSU_URL);
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== "/" ||
    !(
      base.protocol === "https:" ||
      (base.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
    )
  )
    throw Error("Use an HTTPS origin without a path, or a local test server");
  if (
    !["GET", "POST", "PATCH", "DELETE"].includes(method) ||
    extra.length ||
    option !== (method === "GET" ? undefined : "--apply")
  )
    throw Error(
      "Usage: tetsu.mjs GET resource | tetsu.mjs POST|PATCH|DELETE resource --apply < body.json",
    );
  const url = new URL("/api/" + path, base);
  if (
    url.origin !== base.origin ||
    url.hash ||
    !/^\/api\/(me|board|spaces|columns|tags|tasks|comments|users|keys|audit)(\/[a-zA-Z0-9:-]+){0,2}$/.test(
      url.pathname,
    )
  )
    throw Error("Unsupported resource path");
  if (method !== "GET" && url.pathname.startsWith("/api/keys"))
    throw Error("Key management requires a browser session");
  let body;
  if (method !== "GET") {
    let raw = "";
    if (!stdin.isTTY) {
      stdin.setEncoding("utf8");
      for await (const chunk of stdin) raw += chunk;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw.trim() || "{}");
    } catch {
      throw Error("Expected JSON on stdin");
    }
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object")
      throw Error("Expected JSON object");
    body = JSON.stringify(parsed);
  }
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + TETSU_TOKEN,
      "Content-Type": "application/json",
    },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw Error(
      "HTTP " + response.status + " " + (result?.error || response.statusText),
    );
  if (!result) throw Error("Unexpected non-JSON response. Check TETSU_URL");
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
request().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
