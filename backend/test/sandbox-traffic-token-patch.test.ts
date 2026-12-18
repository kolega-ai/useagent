// The backend's e2b dependency is patched (patches/e2b@2.38.3.patch) so that a
// sandbox's traffic token reaches a token-gated data plane on every envd request:
// upstream SDKs store the token but never send it. These tests run the real SDK
// against a local server and read the headers it receives.
import { afterEach, expect, test } from "bun:test";
import { Sandbox } from "e2b";

const TOKEN_HEADER = "e2b-traffic-access-token";

let server: ReturnType<typeof Bun.serve> | null = null;

afterEach(() => {
  server?.stop(true);
  server = null;
});

function recordingServer(): { seen: Array<{ path: string; token: string | null }>; url: string } {
  const seen: Array<{ path: string; token: string | null }> = [];
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      seen.push({ path: new URL(request.url).pathname, token: request.headers.get(TOKEN_HEADER) });
      return new Response("unavailable", { status: 503 });
    },
  });
  return { seen, url: `http://127.0.0.1:${server.port}` };
}

/** The SDK's constructor is what create() and connect() call with the API's answer. */
function sandboxAt(url: string, trafficAccessToken?: string): Sandbox {
  const SandboxClass = Sandbox as unknown as new (opts: Record<string, unknown>) => Sandbox;
  return new SandboxClass({
    sandboxId: "sandbox-1",
    envdVersion: "0.6.0",
    sandboxUrl: url,
    apiKey: "test-key",
    requestTimeoutMs: 2_000,
    ...(trafficAccessToken ? { trafficAccessToken } : {}),
  });
}

async function exercise(sandbox: Sandbox): Promise<void> {
  // One process RPC (Connect over HTTP) and one envd HTTP route.
  await sandbox.commands.list().catch(() => undefined);
  await sandbox.files.read("/etc/hostname").catch(() => undefined);
}

test("process RPCs and file requests carry the sandbox's traffic token", async () => {
  const { seen, url } = recordingServer();
  await exercise(sandboxAt(url, "token-from-create"));
  const paths = seen.map((request) => request.path);
  expect(paths).toContain("/process.Process/List");
  expect(paths).toContain("/files");
  expect(seen.every((request) => request.token === "token-from-create")).toBe(true);
});

test("a token restored after construction is the one sent", async () => {
  const { seen, url } = recordingServer();
  const sandbox = sandboxAt(url);
  // What the Cube provider does after connect(): CubeAPI's connect answer has no token.
  (sandbox as unknown as { trafficAccessToken?: string }).trafficAccessToken = "token-from-store";
  await exercise(sandbox);
  expect(seen.length).toBeGreaterThanOrEqual(2);
  expect(seen.every((request) => request.token === "token-from-store")).toBe(true);
});

test("a sandbox without a token sends no token header", async () => {
  const { seen, url } = recordingServer();
  await exercise(sandboxAt(url));
  expect(seen.length).toBeGreaterThanOrEqual(2);
  expect(seen.every((request) => request.token === null)).toBe(true);
});
