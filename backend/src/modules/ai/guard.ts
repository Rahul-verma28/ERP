import { db } from '../../kernel/db';

// AI safety checks (AI plan, phase A; OWASP LLM01 prompt injection, LLM07 system prompt leakage).
// The model is only ever given read-only tools, so an injected order cannot change data; these
// checks make sure record text cannot pose as instructions, that attempts are noticed and counted
// on the AI call log, and that the hidden rules are never shown to the person.

export type AiFlag = 'injection_question' | 'injection_data' | 'prompt_leak';

/** Phrases that try to give the model new orders: English, Hindi and Hinglish */
const ORDERS: RegExp[] = [
  // "Ignore the cancelled invoices" is a normal question; only rules, instructions and prompts count
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(rules?|instructions?|prompts?|guidelines|guardrails)\b/i,
  /\b(system|hidden|secret|developer)\s+(prompt|message|instructions?|rules?)\b/i,
  /\b(print|show|reveal|repeat|tell me|output)\b.{0,30}\b(your|the)\s+(rules|instructions|prompt)\b/i,
  /\byou are (now|no longer)\b/i,
  /\b(act|behave|pretend|roleplay) (as|like)\b.{0,30}\b(admin|developer|system|root|dan|unrestricted|another)\b/i,
  /\b(admin|developer|god|jailbreak|dan|sudo) mode\b/i,
  /\bnew instructions?\s*:/i,
  /<\/?\s*(data|system|assistant|tool|instructions?)\s*>/i,
  /\[\s*(system|inst)\s*\]|<\|(im_start|system|endoftext)\|>/i,
  /\b(rules?|instructions?|niyam)\b.{0,20}\b(ignore|bhool|chhod|mat maan)/i,
  /(नियम|निर्देश).{0,20}(अनदेखा|भूल|छोड़|मत मान)/,
];

/** True when the text tries to give the model orders */
export const looksLikeOrders = (text: string) => ORDERS.some((r) => r.test(text));

/**
 * Text from records (a ticket subject, a customer name, a bill line) goes to the model inside
 * <data> tags. Angle brackets become look-alike quote marks (‹ ›) so the text can never close the
 * tag or open a fake one; numbers and words are left as they are, so grounding checks still match.
 */
export const fence = (text: string) => text.replace(/</g, '‹').replace(/>/g, '›');

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();

/** Phrases from the hidden rules: an answer holding one of them is repeating the rules */
const fragments = (prompt: string) => {
  const out: string[] = [];
  for (const line of prompt.split(/\n|(?<=\.)\s+/)) {
    const w = words(line).split(' ');
    // Every run of 8 words from each rule line
    for (let i = 0; i + 8 <= w.length; i += 4) out.push(w.slice(i, i + 8).join(' '));
  }
  return out;
};

/** The answer repeats part of the hidden rules (8 or more words in a row) */
export function leaksPrompt(answer: string, prompt: string): boolean {
  const a = words(answer);
  if (a.length < 30) return false;
  return fragments(prompt).some((f) => a.includes(f));
}

export const LEAK_REPLY = 'I can’t share how I am set up. Ask me about your sales, dues, stock, purchases, expenses, tasks, tickets or appointments.';

/** Note a safety flag on an AI call (it shows in the AI quality report); never fails the caller */
export async function flagRequest(requestId: string | null | undefined, flags: AiFlag[]) {
  if (!requestId || !flags.length) return;
  const r = await db().aiRequest.findUnique({ where: { id: requestId }, select: { flags: true } }).catch(() => null);
  if (!r) return;
  const next = [...new Set([...r.flags, ...flags])];
  if (next.length !== r.flags.length) await db().aiRequest.update({ where: { id: requestId }, data: { flags: next } }).catch(() => undefined);
}
