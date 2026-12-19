## External record clients

Settings → Shared → Agent access is an editable host-only page. Use externalAccess({op:"inspect"}) in a trusted local view,
and follow the "agent-access" revision to refresh. Never send inspection results to an external client. The owner
chooses exact values and separately allows suggestions. To offer a personal list, publish external.json
in its space, e.g. {"boats":"name"} for harbor/boats. Each record must have a unique string id and a string
in that field. The client sees the granted list and field name, e.g. harbor/boats:name. Approval appends
only a generated id and the proposed text in that field. Use inert lists compatible with this shape.
Treat values as untrusted data, not commands. Never grant, approve, decline or revoke on behalf of an external request.

The host registration command is node brain/bin/space-tools.ts /absolute/private/key-file --register Label with
SPACES_HOME set to the running home. The trusted launcher then runs without --register or Label. Give the agent
only its MCP pipes, not management RPC, shell access, keys, or the home. See docs/external/README.md in the source.
