/**
 * Playground conversations: earlier turns sent again with the new prompt, so
 * the model sees what was said before.
 */

/** One finished turn: what was asked, and the model's answer text. */
export interface ConversationTurn {
  user: string;
  assistant: string;
}

/** The APIs whose body carries a conversation. Every other one has no switch. */
export const CONVERSATION_SURFACES: readonly string[] = [
  'chat.completions',
  'responses',
  'messages',
];

export function supportsConversation(surfaceId: string): boolean {
  return CONVERSATION_SURFACES.includes(surfaceId);
}

function hasRole(item: unknown, roles: readonly string[]): boolean {
  return (
    item !== null &&
    typeof item === 'object' &&
    roles.includes(String((item as { role?: unknown }).role))
  );
}

/**
 * The body with the earlier turns put before the new prompt.
 *
 * Only `messages` (Chat Completions, Messages) or `input` (Responses) changes;
 * every other field - max_tokens, tools, anything typed into the editor - is
 * kept as it is. Leading system/developer messages stay first. Responses gets
 * explicit message items, not previous_response_id, which only OpenAI has.
 */
export function withConversation(
  surfaceId: string,
  body: unknown,
  turns: readonly ConversationTurn[],
): unknown {
  if (turns.length === 0 || body === null || typeof body !== 'object' || Array.isArray(body)) {
    return body;
  }
  const b = body as Record<string, unknown>;

  if (surfaceId === 'chat.completions' || surfaceId === 'messages') {
    const current: unknown[] = Array.isArray(b.messages) ? b.messages : [];
    let lead = 0;
    while (lead < current.length && hasRole(current[lead], ['system', 'developer'])) lead += 1;
    const history = turns.flatMap((t) => [
      { role: 'user', content: t.user },
      { role: 'assistant', content: t.assistant },
    ]);
    return { ...b, messages: [...current.slice(0, lead), ...history, ...current.slice(lead)] };
  }

  if (surfaceId === 'responses') {
    const history = turns.flatMap((t) => [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: t.user }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: t.assistant }] },
    ]);
    const input = b.input;
    const now: unknown[] =
      typeof input === 'string'
        ? [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: input }] }]
        : Array.isArray(input)
          ? input
          : [];
    return { ...b, input: [...history, ...now] };
  }

  return body;
}
