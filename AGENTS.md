# socialmemory MCP

## Release Guard

- Official package: `@popoastier/socialmemory-mcp`.
- Official repo: `https://github.com/popoastier/socialmemory-mcp`.
- Any release must publish `@popoastier/socialmemory-mcp` from the `popoastier` npm identity.
- Before publishing, verify `npm whoami` returns `popoastier`, `package.json` has `"name": "@popoastier/socialmemory-mcp"`, and `npm view @popoastier/socialmemory-mcp version` reads the current public version.
- Verify package contents with `npm run pack:dry-run` before publishing.
- Keep npm tokens out of the repository. Never print npm tokens in final answers or commit them.

