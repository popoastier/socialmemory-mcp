// Generated from packages/x-archive-core/src. Do not edit this copy directly.
export const X_API_ENDPOINTS = Object.freeze({
  origin: 'https://x.com',
  bookmarks: 'https://x.com/i/api/graphql/LoLaMO4GuHLEPJOhH9kjAw/Bookmarks',
  bookmarkFolders: 'https://x.com/i/api/graphql/i78YDd0Tza-dV4SYs58kRg/BookmarkFoldersSlice',
  bookmarkFolderTimeline: 'https://x.com/i/api/graphql/nJxjp0AHJCviZ37NzEyqJg/BookmarkFolderTimeline',
  likes: 'https://x.com/i/api/graphql/4X8QeWbeJ0jwGHaXSxExRw/Likes',
  legacyLikes: 'https://x.com/i/api/1.1/favorites/list.json',
  accountSettings: 'https://x.com/i/api/1.1/account/settings.json',
  verifyCredentials: 'https://x.com/i/api/1.1/account/verify_credentials.json',
});

// This is X's public web-client bearer value, not a Socialmemory credential.
export const X_WEB_BEARER_TOKEN = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

const timelineFeatures = Object.freeze({
  rweb_video_screen_enabled: false,
  rweb_cashtags_enabled: true,
  profile_label_improvements_pcf_label_in_post_enabled: true,
  responsive_web_profile_redirect_enabled: false,
  rweb_tipjar_consumption_enabled: false,
  verified_phone_label_enabled: false,
  creator_subscriptions_tweet_preview_api_enabled: true,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  premium_content_api_read_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  responsive_web_grok_analyze_button_fetch_trends_enabled: false,
  responsive_web_grok_analyze_post_followups_enabled: false,
  rweb_cashtags_composer_attachment_enabled: true,
  responsive_web_jetfuel_frame: true,
  responsive_web_grok_share_attachment_enabled: true,
  responsive_web_grok_annotations_enabled: true,
  articles_preview_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  rweb_conversational_replies_downvote_enabled: false,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  content_disclosure_indicator_enabled: true,
  content_disclosure_ai_generated_indicator_enabled: true,
  responsive_web_grok_show_grok_translated_post: true,
  responsive_web_grok_analysis_button_from_backend: true,
  post_ctas_fetch_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: false,
  responsive_web_grok_image_annotation_enabled: true,
  responsive_web_grok_imagine_annotation_enabled: true,
  responsive_web_grok_community_note_auto_translation_is_enabled: true,
  responsive_web_enhance_cards_enabled: false,
});

const timelineFieldToggles = Object.freeze({
  withPayments: false,
  withAuxiliaryUserLabels: false,
  withArticleRichContentState: false,
  withArticlePlainText: false,
  withArticleSummaryText: false,
  withArticleVoiceOver: false,
  withGrokAnalyze: false,
  withDisallowedReplyControls: false,
});

export const X_QUERY_CONFIG = Object.freeze({
  chrome: Object.freeze({
    timelinePageSize: 20,
    bookmarkFeatures: timelineFeatures,
    likeFeatures: timelineFeatures,
    bookmarkFieldToggles: timelineFieldToggles,
    likeFieldToggles: timelineFieldToggles,
  }),
  mcp: Object.freeze({
    timelinePageSize: 20,
    bookmarkFeatures: timelineFeatures,
    likeFeatures: timelineFeatures,
    bookmarkFieldToggles: timelineFieldToggles,
    likeFieldToggles: timelineFieldToggles,
  }),
});
