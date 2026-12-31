export const TARGETED_SLUG = "targeted";
/** Address of each keyword page, and the list name its keywords carry in the reference data. */
export const KEYWORD_LISTS = {
  [TARGETED_SLUG]: "Targeted Keywords",
  "cloud-telephony": "Cloud Telephony",
  "ai-voice-agent": "AI Voice Agent",
  dialer: "Dialer",
  "contact-center": "Contact Center",
} as const;
export type KeywordSlug = keyof typeof KEYWORD_LISTS;
