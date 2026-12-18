# @useagent/sandbox-cube

Cube (E2B-compatible API) behind the `SandboxProvider` contract, as a provider
plugin: `cubePlugin` in `src/plugin.ts` is everything the control plane needs
(config from env, provider factory, preview auth headers, runtime home). Talks
Cube through the `e2b` SDK; the provider (`src/provider.ts`) reads its own
`CUBE_*` connection settings from the process environment.

The control plane hands the provider its identity preflight command
(`SandboxProviderPorts.identityPreflightCommand`); Cube runs it before it
returns a fresh or retained sandbox.

## Traffic tokens

By default every sandbox is created with Cube's token gate on
(`network.allowPublicTraffic: false`): each data-plane request (envd RPC, file
transfer, preview) must carry the sandbox's traffic token in
`e2b-traffic-access-token`. Two things make that work:

- CubeAPI returns the token only when the sandbox is created, so the control
  plane hands the provider a store (`SandboxProviderPorts.trafficTokens`, table
  `sandbox_traffic_tokens` in the backend). The provider writes the token at
  create, restores it onto the SDK handle after every connect, and removes it on
  delete.
- Upstream `e2b` JS SDKs keep the token but don't send it on envd requests. The
  backend's `e2b` is patched to send it (`backend/patches/e2b@<version>.patch`,
  `patchedDependencies` in `backend/package.json`); bumping `e2b` means
  refreshing the patch, and `backend/test/sandbox-traffic-token-patch.test.ts`
  fails if the header stops being sent.

`CUBE_PROXY_TRUSTED_INGRESS=1` turns the gate off instead, for a single-host
deployment that reaches CubeProxy only through an IP-restricted reverse proxy.

Exports: `cubePlugin`, `cubeSandboxProvider`, `CubeProviderOptions`,
`cubePreviewAuthHeaders`, `CUBE_SANDBOX_DOMAIN`.

## Readiness and the private data plane

A fresh sandbox is accepted only after one probe passes every stage in order:
runtime identity, workspace, DNS of the preview host, DNS of a public host. The
failure names the stage that stopped it and the underlying text (for example
`failed readiness after 20 attempts at the command transport (envd over the data
plane): unable to get local issuer certificate`), in the run error and in the
backend log.

The data plane (`*.<CUBE_SANDBOX_DOMAIN>`, the envd RPC and every preview URL)
is served behind Caddy with a private CA. Production reaches it from the Cube
host, which trusts that CA. A backend or gateway that runs anywhere else must
trust the root itself: put the Caddy root certificate in a file and start the
process with `NODE_EXTRA_CA_CERTS=/path/to/caddy-root.crt`, otherwise every
command fails at the transport stage before the identity check can run.
