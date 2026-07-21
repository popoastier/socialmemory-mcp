# Socialmemory MCP

## Release Guard

- Official package: `@socialmemory/mcp`.
- Official repo: `https://github.com/kennyberg/socialmemory-mcp`.
- Releases publish through the GitHub workflow in `.github/workflows/publish.yml`.
- Before a release, run `npm run release:guard`, `npm test`, `npm run check`, and `npm run pack:dry-run`.
- Keep npm tokens out of the repository. Never print npm tokens in final answers or commit them.
- Do not add the former maintainer identity or package scope back to active package files, plugin manifests, configuration, documentation, or release metadata.
