import type { ModelInfo } from '@tokenshield/client';

/**
 * Which provider serves a model, read from its name.
 *
 * The gateway answers `owned_by: "cloudgov"` for every model, so the name is
 * the only clue a client gets. Its catalogue puts the provider in front
 * (`bedrock-`, `azure-`, `vertex-`) except for a provider's own models, which
 * keep their usual names. An organization's alias can be called anything, and
 * lands in the last group.
 */
const PROVIDER_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  ['AWS Bedrock', /^bedrock[-/]/i],
  ['Azure OpenAI', /^azure[-/]/i],
  ['Google Vertex AI', /^(vertex(_ai)?[-/]|gemini-)/i],
  ['Anthropic', /^(anthropic[-/]|claude-)/i],
  ['DeepSeek', /^deepseek[-/]/i],
  ['OpenAI', /^(openai\/|gpt-|chatgpt-|o\d)/i],
];

export const OTHER_PROVIDER = 'Other names';

export function providerOf(modelId: string): string {
  return PROVIDER_RULES.find(([, rule]) => rule.test(modelId))?.[0] ?? OTHER_PROVIDER;
}

/** Models that cannot answer a chat request, by the words their names carry. */
const NOT_CHAT =
  /embed|image|dall-e|sora|veo|tts|whisper|transcribe|audio|realtime|moderation|rerank/i;

export interface ProviderGroup {
  provider: string;
  models: string[];
}

/** The chat models in a key's catalogue, grouped by provider. Order is kept. */
export function chatModelsByProvider(models: readonly ModelInfo[]): ProviderGroup[] {
  const groups = new Map<string, string[]>();
  for (const { id } of models) {
    if (NOT_CHAT.test(id)) continue;
    const provider = providerOf(id);
    groups.set(provider, [...(groups.get(provider) ?? []), id]);
  }
  const order = [...PROVIDER_RULES.map(([name]) => name), OTHER_PROVIDER];
  return order.flatMap((provider) => {
    const ids = groups.get(provider);
    return ids === undefined ? [] : [{ provider, models: ids }];
  });
}
