import { describe, expect, test } from "bun:test";
import { resolveConfig } from "../src/config";

describe("resolveConfig", () => {
  test("requires a base url; there is no hosted default", () => {
    expect(() => resolveConfig({ USEAGENT_API_KEY: "uak_1" })).toThrow("USEAGENT_BASE_URL is not set");
    expect(() => resolveConfig({ USEAGENT_API_KEY: "uak_1", USEAGENT_BASE_URL: "  " })).toThrow("USEAGENT_BASE_URL is not set");
  });

  test("honors an explicit base url and trims whitespace", () => {
    expect(resolveConfig({ USEAGENT_API_KEY: "  uak_2 ", USEAGENT_BASE_URL: " https://x.dev " })).toEqual({
      apiKey: "uak_2",
      baseUrl: "https://x.dev",
    });
  });

  test("throws a terse error naming the missing key", () => {
    expect(() => resolveConfig({})).toThrow("USEAGENT_API_KEY is not set");
    expect(() => resolveConfig({ USEAGENT_API_KEY: "   " })).toThrow("USEAGENT_API_KEY is not set");
  });
});
