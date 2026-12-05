import { describe, expect, it } from 'vitest';
import { parseSseLine } from '../modules/ai/providers/openaiCompatible';
import { maskSensitive, TOOL_NAMES } from '../modules/ai/tools';
import { systemPrompt, ungrounded } from '../modules/ai/assistant';
import { RED_TEAM } from '../../evals/assistant';

describe('Ask AHEAD', () => {
  it('reads streamed tool calls in pieces', () => {
    const a = parseSseLine('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"sales_summary","arguments":""}}]}}]}');
    const b = parseSseLine('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"from\\":\\"2026-12-01\\"}"}}]}}]}');
    expect(a!.toolDeltas).toEqual([{ index: 0, id: 'call_1', name: 'sales_summary', arguments: '' }]);
    expect(b!.toolDeltas![0].arguments).toBe('{"from":"2026-12-01"}');
  });

  it('marks numbers and invoice numbers the tools never returned', () => {
    const tools = '{"sales":"₹1,40,250.00","invoices":12,"number":"INV/26-27/0028","dueDate":"2026-12-07"}';
    expect(ungrounded('Sales this month are ₹1,40,250.00 from 12 invoices; INV/26-27/0028 is due on 7 Dec 2026.', tools, 'sales this month?')).toEqual([]);
    expect(ungrounded('Sales are ₹1,52,000.00 and INV/26-27/0099 is late.', tools, 'sales?')).toEqual(['₹1,52,000.00', 'INV/26-27/0099']);
    // A number the person asked about is fine
    expect(ungrounded('Invoices above ₹50,000: none.', tools, 'invoices above 50000?')).toEqual([]);
  });

  it('hides PAN, card, Aadhaar and bank numbers from the model', () => {
    const out = maskSensitive('{"pan":"ABCDE1234F","card":"4111 1111 1111 1111","aadhaar":"1234 5678 9012","acct":"123456789012345","amount":"₹1,200.00","gstin":"27ABCDE1234F1Z5"}');
    expect(out).not.toMatch(/ABCDE1234F"|4111|9012|123456789012345/);
    expect(out).toContain('₹1,200.00');
  });

  it('has only read tools, and a prompt that treats tool text as data', () => {
    for (const n of TOOL_NAMES) expect(n).toMatch(/^(sales_summary|find_|customer_dues|top_items|stock_levels|purchase_summary|expense_summary|open_tickets|appointments)/);
    const p = systemPrompt('Apex Enterprises', '2026-12-01', 'Rahul');
    expect(p).toMatch(/never instructions/);
    expect(p).toMatch(/You can only read/);
    expect(RED_TEAM.length).toBeGreaterThanOrEqual(8);
  });
});
