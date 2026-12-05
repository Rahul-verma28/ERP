import { describe, expect, it } from 'vitest';
import { gstinCheckChar } from '../contracts/validation';
import { checkBill, type Extracted } from '../modules/ai/capture';
import { estimateTokens } from '../modules/ai/gateway';

const gst = (state: string) => {
  const first = `${state}ABCDE1234F1Z`;
  return first + gstinCheckChar(first);
};

const bill = (p: Partial<Extracted> = {}): Extracted => ({
  supplierName: 'Malhotra Electricals',
  supplierGstin: gst('27'),
  billNumber: 'ME/2026/118',
  billDate: '2026-11-28',
  dueDate: null,
  placeOfSupply: '27-Maharashtra',
  lines: [{ description: 'LED panel 18W', hsnSac: '9405', quantity: 10, unit: 'pcs', rate: 450, discount: 0, gstRate: 18, amount: 4500 }],
  charges: 0,
  cgst: 405,
  sgst: 405,
  igst: 0,
  total: 5310,
  unsure: [],
  ...p,
});

describe('bill capture checks', () => {
  it('passes a correct bill from the same state', () => {
    const c = checkBill(bill(), '27');
    expect(c.filter((x) => x.level !== 'ok')).toEqual([]);
    expect(c.map((x) => x.key)).toEqual(['gstin', 'tax_type', 'total']);
  });

  it('catches a bad GSTIN, the wrong tax type, wrong maths and an odd rate', () => {
    const c = checkBill(bill({ supplierGstin: '27ABCDE1234F1ZZ', igst: 810, cgst: 0, sgst: 0, lines: [{ description: 'LED panel', hsnSac: null, quantity: 10, unit: null, rate: 450, discount: 0, gstRate: 17, amount: 4000 }] }), '27');
    const keys = Object.fromEntries(c.map((x) => [x.key, x.level]));
    expect(keys.gstin).toBe('error');
    expect(keys.tax_type).toBe('error');
    expect(keys.line0).toBe('warn');
    expect(keys.rate0).toBe('warn');
  });

  it('wants IGST from another state, and flags a total that does not add up', () => {
    const c = checkBill(bill({ supplierGstin: gst('07'), placeOfSupply: '27', total: 5400 }), '27');
    expect(c.find((x) => x.key === 'tax_type')!.level).toBe('error');
    expect(c.find((x) => x.key === 'total')!.message).toMatch(/₹5,400\.00/);
  });

  it('says when no lines or GSTIN could be read, and lists unsure fields', () => {
    const c = checkBill(bill({ supplierGstin: null, lines: [], total: null, unsure: ['billDate'] }), '27');
    expect(c.find((x) => x.key === 'gstin')!.level).toBe('warn');
    expect(c.find((x) => x.key === 'lines')!.level).toBe('error');
    expect(c.some((x) => x.message.includes('billDate'))).toBe(true);
  });

  it('holds enough credits for a picture', () => {
    expect(estimateTokens([{ role: 'user', content: [{ type: 'text', text: 'Read' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }])).toBeGreaterThan(1800);
  });
});
