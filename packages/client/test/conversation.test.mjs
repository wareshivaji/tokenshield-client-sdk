import { createSuite } from './_harness.mjs';

import { supportsConversation, withConversation } from '../dist/index.js';

const { check, truthy, done } = createSuite('conversation');

const turns = [{ user: 'My name is Sam.', assistant: 'Hi Sam.' }];

// Chat Completions: history goes after the system message, before the new prompt.
const chat = withConversation(
  'chat.completions',
  {
    model: 'm',
    max_tokens: 50,
    tools: [{ type: 'function', function: { name: 'f' } }],
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'What is my name?' },
    ],
  },
  turns,
);
check('chat: system first, then history, then the new prompt', chat.messages, [
  { role: 'system', content: 'Be brief.' },
  { role: 'user', content: 'My name is Sam.' },
  { role: 'assistant', content: 'Hi Sam.' },
  { role: 'user', content: 'What is my name?' },
]);
check('chat: max_tokens kept', chat.max_tokens, 50);
check('chat: tools kept', chat.tools, [{ type: 'function', function: { name: 'f' } }]);

// Messages (Anthropic): system is its own field and stays there.
const msgs = withConversation(
  'messages',
  {
    model: 'm',
    max_tokens: 64,
    system: 'Be brief.',
    messages: [{ role: 'user', content: 'Again?' }],
  },
  turns,
);
check('messages: history before the new prompt', msgs.messages, [
  { role: 'user', content: 'My name is Sam.' },
  { role: 'assistant', content: 'Hi Sam.' },
  { role: 'user', content: 'Again?' },
]);
check('messages: max_tokens and system kept', [msgs.max_tokens, msgs.system], [64, 'Be brief.']);

// Responses: explicit items, input_text for the user, output_text for the model.
const resp = withConversation(
  'responses',
  { model: 'm', max_output_tokens: 80, max_tokens: 80, input: 'What is my name?' },
  turns,
);
check('responses: string input becomes items after the history', resp.input, [
  { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'My name is Sam.' }] },
  { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hi Sam.' }] },
  { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'What is my name?' }] },
]);
check('responses: token limits kept', [resp.max_output_tokens, resp.max_tokens], [80, 80]);
truthy('responses: no previous_response_id', !('previous_response_id' in resp));

const listInput = [{ role: 'user', content: 'Q' }];
check(
  'responses: list input kept after the history',
  withConversation('responses', { input: listInput }, turns).input.slice(2),
  listInput,
);

// No turns, or an API without a conversation: the body is untouched.
const body = { model: 'm', messages: [{ role: 'user', content: 'hi' }] };
truthy('no turns: same body', withConversation('chat.completions', body, []) === body);
truthy('other API: same body', withConversation('mcp.servers', body, turns) === body);
check(
  'which APIs have the switch',
  ['chat.completions', 'responses', 'messages', 'mcp.servers'].map(supportsConversation),
  [true, true, true, false],
);

done();
