import { ZAKAT_GUIDE_SECTIONS } from "@munib-tracker/shared/content/zakat-guide";

import { mcqsFromPairsBothWays } from "./from-pairs";
import { mcqsFromTopics } from "./from-topics";
import type { StudyMcq, TopicLike } from "./types";

type Translate = (key: string) => string;

/** The eight categories of Qur'an 9:60 (`zakat.recipients.<n>` in the catalog). */
const RECIPIENT_COUNT = 8;

function text(t: Translate, key: string): string | null {
  const value = t(key);
  return typeof value === "string" && value.trim() && value !== key ? value : null;
}

/**
 * Zakat guide (Tools → Zakat) from its i18n catalog: section title ↔ summary,
 * and the eight recipients of Qur'an 9:60.
 */
export function mcqsFromZakatGuide(t: Translate): StudyMcq[] {
  const sections: TopicLike[] = [];
  for (const key of ZAKAT_GUIDE_SECTIONS) {
    const title = text(t, `zakat.guide.${key}.title`);
    const summary = text(t, `zakat.guide.${key}.summary`);
    if (title && summary) sections.push({ id: key, title, summary });
  }

  const recipients = Array.from({ length: RECIPIENT_COUNT }, (_, index) => {
    const name = text(t, `zakat.recipients.${index}.title`);
    const body = text(t, `zakat.recipients.${index}.body`);
    return name && body
      ? {
          id: String(index),
          cue: name,
          answer: body,
          explanation: `${name}: ${body} (Qur'an 9:60)`,
        }
      : null;
  }).filter((item) => item != null);

  return [
    ...mcqsFromTopics("zakat", sections, "flashCards.category.zakat"),
    ...mcqsFromPairsBothWays({
      sourceId: "zakat",
      kind: "recipient",
      reverseKind: "recipient-name",
      pairs: recipients,
      prompt: (name) => `Who are “${name}” among the recipients of zakat?`,
      reversePrompt: (body) => `Which zakat recipient (Qur'an 9:60) is this: “${body}”?`,
      categoryLabelKey: "flashCards.category.zakat",
    }),
  ];
}
