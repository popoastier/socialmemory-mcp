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
- Do not add arbitrary new saved items. `save_x_to_socialmemory` is the only supported save action and accepts one X URL through Socialmemory's authoritative Manual Add engine.
- Do not delete saved items.
- X does not provide the exact time when someone pressed Like or Bookmark. Never invent, infer, or imply that timestamp.
- `savedAt`, import time, sync time, and database insert/update time are not Like or Bookmark action time.

## Retrieval Routing

- Use `list_saved_x` for exact or exhaustive requests: all posts, a publication-date range, liked/bookmarked source filters, folders, authors, tags, content types, favorites, or notes.
- Use `search_saved_x` for conceptual recall, fuzzy memory, topics, recommendations, and wording that may differ from the saved post.
- Never use relevance-search candidates as proof of an archive-wide total or as a substitute for an exact listing.
- If the user asks for posts liked or bookmarked during a time window, explain that socialmemory cannot know the action time. Offer the exact set of saved posts that were **published** during that window instead.

## Exact Listing Workflow

1. State the date basis before retrieval: the window uses each X post's publication time, not when the user pressed Like or Bookmark.
2. Call `list_saved_x` with deterministic filters. For both likes and bookmarks, use `savedAs: "either"`.
3. Keep every filter unchanged and follow `nextCursor` until `queryExhausted` is `true`.
4. Track `totalMatches` and the number of unique ids enumerated. `queryExhausted` proves only that this result set ended; separately report `archiveCoverage.complete` and `publicationTimeCoverage.complete`.
5. Use `read_saved_x_posts` in batches to read every post you intend to claim you analyzed. Track `enumeratedCount` and `readCount` separately.
6. Say “I enumerated N and read N” only when both are true. If you stop early, say exactly how many posts you enumerated and read; never claim full coverage.
7. For requests such as “analyze all posts from the past three days,” enumerate every exact match first, read every match, and only then judge relevance or actionability.
8. Do not switch to browser automation or live X to hide an archive limitation unless the user explicitly changes the requested data source.
9. A result-set link may contain the final curated subset, but it is not evidence that the complete source set was enumerated or read.

## Search Workflow

1. Call `search_saved_x` with the user's original request as `intent` before answering questions about saved X likes or bookmarks.
2. Treat every returned post as an unverified candidate. Socialmemory retrieves candidates; you decide which are direct matches, related material, or irrelevant after reading them.
3. Add a few concise `probes` when useful: product names, handles, unusual words, short phrases, URLs, acronyms, and the most important words from a longer request. Do not invent specific technologies or products the user did not mention unless a retrieved post gives you that vocabulary.
4. Add one `meaningQuery` when the request is conceptual or different wording is likely. Meaning search is optional and metered, so use it deliberately.
5. Inspect the candidate excerpts and retrieval evidence. Use `read_saved_x_posts` to batch-read the complete safe stored context for promising or ambiguous candidates.
6. If retrieval says more candidates are available, repeat the same retrieval with its `nextOffset` before changing the query. Keep the same intent, probes, meaning query, and limit. Run a follow-up search when reading candidates reveals a genuinely useful name or phrase, or when retrieval metadata says coverage was partial. Do not reformulate merely to work around opaque search behavior.
7. Make the relevance judgment yourself. Clearly separate direct answers from related alternatives instead of silently reducing the candidate list or presenting every candidate as relevant.
8. If you mention a saved X post in the final answer, include its direct X URL. Do not give only an author name, title, description, or vague reference.
9. Call `create_socialmemory_result_set` only after you have curated the relevant post ids. Include the result-set link when the tool returns one and it is useful.
10. If no relevant post remains after inspection and reasonable follow-up retrieval, say that clearly and distinguish it from "no candidates were retrieved."

## Sync Workflow

- Do not refresh X on every search.
- Check `get_socialmemory_status` when the user asks about freshness, setup, or sync state.
- Use `sync_x_memory` only when the user asks to sync, status suggests the archive is stale, or a search likely missed newer saved posts.
- After the first full sync has completed, prefer the default incremental/recent sync.
- For initial setup, an empty archive, or a status where the latest sync is `never`, run a full sync so the archive is actually ready to search.
- Outside initial setup or an empty archive, full sync is only for explicit user requests or troubleshooting.
- If sync needs the local X browser session, explain that the user must be signed into X in the local browser.
- If `sync_x_memory` returns `needs_selection`, tell the user which active X handles or browser profiles were detected. Run sync again with the chosen `xHandle` when handles are available, or the chosen `sessionId` when only browser profiles are available.
- A sync tool call intentionally processes only a bounded slice. If it returns `in_progress`, keep calling `sync_x_memory` with the same selection until it reaches a terminal state when the user asked you to complete the sync.
- Never describe `in_progress`, `paused_*`, `needs_x_sign_in`, or `partial` as complete. Report the real counters and the exact next action from the tool response.
- If X rate-limits the run, stop until `retryAfter`; do not hammer X or start a new run.
- Do not claim socialmemory can choose inactive accounts from X's account switcher. It syncs the active X handle detected in each readable browser profile.

## Notes And Tags

- Use `add_saved_x_note` to append notes without replacing existing context.
- Use `merge_saved_x_tags` to add tags without removing existing tags.
- Keep notes and tags tied to the saved X post they describe.

## Agent Manual Add

- Call `save_x_to_socialmemory` only when the user explicitly asks to save one specific supported X post or X Article link.
- Send only the URL plus an optional note or tags authored or requested by the user. Never supply post text, author, media, publication data, or other authoritative X content.
- Do not automatically save search results, every link in a conversation, or a link merely because it looks useful.
- Report the tool's immediate outcome exactly: accepted/enriching, already saved, metadata updated, restored, blocked, unsupported, or failed.
- A tool error is a real failure. Never describe it as saved.
- Do not continuously poll or promise a completion notification. Check status later only if the user asks.

## Setup Assumption

Assume the user has the new `socialmemory login` flow available. That login stores private access locally for the MCP connector shared by Codex, Claude Code, and Cursor. If the connector reports that it is not logged in, tell the user to run `socialmemory login` and continue with Google.

Manual token setup is an advanced fallback only. If it is needed, keep the token out of chat and store it only in MCP configuration or an environment variable.
