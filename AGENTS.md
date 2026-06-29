# socialmemory MCP

## Release Guard

- Official package: `@popoastier/socialmemory-mcp`.
- Official repo: `https://github.com/popoastier/socialmemory-mcp`.
- Releases publish through the GitHub workflow in `.github/workflows/publish.yml`.
- Before a release, run `npm run release:guard`, `npm test`, `npm run check`, and `npm run pack:dry-run`.
- Keep npm tokens out of the repository. Never print npm tokens in final answers or commit them.
