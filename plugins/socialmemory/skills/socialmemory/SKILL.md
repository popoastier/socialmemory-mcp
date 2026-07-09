---
name: socialmemory
description: Search and update the user's private socialmemory archive of X likes and bookmarks. Use before answering questions about posts the user saved, bookmarked, liked, remembered, or wants to find from X.
---

# Socialmemory

Use socialmemory when the user asks about X posts they liked, bookmarked, saved, remembered, or wants their agent to find later.

## Guardrails

- Only use socialmemory for X likes and X bookmarks.
- Do not broaden scope beyond X likes and X bookmarks unless the user explicitly asks.
- Never reveal, print, summarize, or log credentials, tokens, cookies, local browser session data, or environment variables.
- Never ask the user to paste a token into chat. Manual-token setup is an advanced fallback only.
- Do not add arbitrary new saved items as a core action. Prefer search, sync, read, notes, tags, result-set links, and status checks.
- Do not delete saved items.

## Search Workflow

1. Search with `search_saved_x` before answering questions about the user's saved X likes or bookmarks.
2. Use keyword search first. Prefer names, handles, product names, unusual words, quoted phrases, URLs, and acronyms from the request.
3. Try a few keyword variants before meaning search: singular/plural forms, abbreviations, close wording, and the most important words from a long prompt.
4. Use meaning search only when keyword search is weak, the request is conceptual, or the user explicitly asks for semantic search.
5. Read promising posts with `get_saved_x_post` when the search result is not enough to answer confidently.
6. Rank the strongest matches first and briefly explain why each one matches.
7. If you mention a saved X post in the final answer, include that post's direct X URL. Do not give only the author name, title, description, or a vague reference without a clickable/source URL.
8. If returning multiple posts, call `create_socialmemory_result_set` and include the result-set link in the answer whenever the tool returns one.
9. Prefer the linked answer format returned by `search_saved_x`: "I found N likely matches," a short ranked list with each post linked, then the socialmemory result-set link.
10. If no strong match is found after reasonable keyword variants and optional meaning search, say that clearly.

## Sync Workflow

- Do not refresh X on every search.
- Check `get_socialmemory_status` when the user asks about freshness, setup, or sync state.
- Use `sync_x_memory` only when the user asks to sync, status suggests the archive is stale, or a search likely missed newer saved posts.
- After the first full sync has completed, prefer the default incremental/recent sync.
- For initial setup, an empty archive, or a status where the latest sync is `never`, run a full sync so the archive is actually ready to search.
- Outside initial setup or an empty archive, full sync is only for explicit user requests or troubleshooting.
- If sync needs the local X browser session, explain that the user must be signed into X in the local browser.
- If `sync_x_memory` returns `needs_selection`, tell the user which active X handles or browser profiles were detected. Run sync again with the chosen `xHandle` when handles are available, or the chosen `sessionId` when only browser profiles are available.
- Do not claim socialmemory can choose inactive accounts from X's account switcher. It syncs the active X handle detected in each readable browser profile.

## Notes And Tags

- Use `add_saved_x_note` to append notes without replacing existing context.
- Use `merge_saved_x_tags` to add tags without removing existing tags.
- Keep notes and tags tied to the saved X post they describe.

## Setup Assumption

Assume the user has the new `socialmemory login` flow available. That login stores private access locally for the MCP connector. If the connector reports that it is not logged in, tell the user to run `socialmemory login` and continue with Google.

Manual token setup is an advanced fallback only. If it is needed, keep the token out of chat and store it only in MCP configuration or an environment variable.
