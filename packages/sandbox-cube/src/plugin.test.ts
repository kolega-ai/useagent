import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Sandbox as E2BSandbox, type SandboxInfo } from "e2b";
import { memorySandboxSecretStore } from "@useagent/sandbox-contract";
import { cubePlugin } from "./plugin";

const originalEnv = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnv };
});

describe("Cube plugin", () => {
  test("template requires CUBE_TEMPLATE_ID and ignores the Daytona fallback", () => {
    expect(cubePlugin.template({ CUBE_TEMPLATE_ID: " tpl-1 " }, "DAYTONA_SNAPSHOT")).toBe("tpl-1");
    expect(() => cubePlugin.template({ DAYTONA_SNAPSHOT: "snap" }, "DAYTONA_SNAPSHOT")).toThrow(
      "CUBE_TEMPLATE_ID is required when SANDBOX_PROVIDER=cube",
    );
  });

  test("configFromEnv carries only the key", () => {
    expect(cubePlugin.configFromEnv("key", { CUBE_API_URL: "http://127.0.0.1:3000" })).toEqual({ apiKey: "key" });
  });

  test("uses the pinned Bun path baked into Cube root images", () => {
    expect(cubePlugin.runtime.bunExecutable).toBe("/usr/local/bin/bun");
  });

  test("previewAuthHeaders carries the traffic token in both Cube and E2B headers", () => {
    expect(cubePlugin.previewAuthHeaders("tok")).toEqual({
      "cube-traffic-access-token": "tok",
      "e2b-traffic-access-token": "tok",
    });
    expect(cubePlugin.previewAuthHeaders("")).toEqual({});
  });

  test("createProvider needs the control plane's identity preflight command", () => {
    expect(() => cubePlugin.createProvider({ apiKey: "" })).toThrow("Cube provider needs identityPreflightCommand");
    expect(cubePlugin.createProvider({ apiKey: "" }, { identityPreflightCommand: "true" })).toHaveProperty("create");
  });

  test("previewHostProblem accepts the sandbox domain and its subdomains only", () => {
    expect(cubePlugin.previewHostProblem(new URL("https://3000-cube-1.cube.app/"), {})).toBeNull();
    expect(cubePlugin.previewHostProblem(new URL("http://cube.app/"), {})).toBeNull();
    expect(cubePlugin.previewHostProblem(new URL("https://3000-cube-1.sandbox.example.com/"), {
      CUBE_SANDBOX_DOMAIN: " Sandbox.Example.com ",
    })).toBeNull();
    for (const url of ["https://notcube.app/", "https://cube.app.evil.example/", "https://3000-cube-1.cube.app.evil.example/"]) {
      expect(cubePlugin.previewHostProblem(new URL(url), {})).toBe(
        "Codex exec-server preview is outside the Cube sandbox domain",
      );
    }
    expect(cubePlugin.previewHostProblem(new URL("https://3000-cube-1.cube.app/"), { CUBE_SANDBOX_DOMAIN: "sandbox.example.com" })).toBe(
      "Codex exec-server preview is outside the Cube sandbox domain",
    );
  });

  test("createProvider hands the control plane's traffic-token store to the provider", async () => {
    process.env.CUBE_API_URL = "https://cube-api.example.test";
    process.env.CUBE_PROXY_SCHEME = "https";
    process.env.CUBE_SANDBOX_DOMAIN = "sandbox.example.test";
    const tokens = memorySandboxSecretStore();
    const sandbox = {
      sandboxId: "cube-1",
      trafficAccessToken: "created-token",
      commands: { run: async () => ({ exitCode: 0, stdout: "READY", stderr: "" }), list: async () => [] },
      getHost: (port: number) => `${port}-cube-1.sandbox.example.test`,
    } as unknown as E2BSandbox;
    const info = {
      cpuCount: 2, memoryMB: 4096, metadata: {}, sandboxId: "cube-1", state: "running",
      templateId: "t", startedAt: new Date(), endAt: new Date(Date.now() + 60_000), envdVersion: "0.6.0",
    } as unknown as SandboxInfo;
    const create = spyOn(E2BSandbox, "create").mockResolvedValue(sandbox);
    const getInfo = spyOn(E2BSandbox, "getInfo").mockResolvedValue(info);
    try {
      const provider = cubePlugin.createProvider({ apiKey: "cube-key" }, { identityPreflightCommand: "true", trafficTokens: tokens });
      await provider.create({ snapshot: "agent-template" });
      expect(await tokens.read("cube-1")).toBe("created-token");
    } finally {
      create.mockRestore();
      getInfo.mockRestore();
    }
  });
});
