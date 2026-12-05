// Automation contract (AI & Automation design, phase 2): what a rule can start from, the fields it
// can test and fill into messages, the steps it can take, and the ready-made templates. Shared by
// the API and the web app; dependency-free. A rule = one trigger → conditions → up to 10 steps.

export const AUTOMATION_ENTITIES = ['invoice', 'lead', 'ticket', 'task', 'appointment'] as const;
export type AutomationEntity = (typeof AUTOMATION_ENTITIES)[number];

export type FieldType = 'text' | 'number' | 'date' | 'choice';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: { value: string; label: string }[];
}

export interface EntityDef {
  key: AutomationEntity;
  label: string;
  /** The permission someone needs to build rules on it */
  permission: string;
  fields: FieldDef[];
  /** Date fields a date trigger can count from */
  dates: { key: string; label: string }[];
  /** Fields a rule may change (never money, tax, stock or ledgers) */
  writable: { key: string; label: string; options: { value: string; label: string }[] }[];
  /** Who "the record's owner" is */
  ownerLabel: string;
}

const PRIORITY = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

export const ENTITIES: Record<AutomationEntity, EntityDef> = {
  invoice: {
    key: 'invoice',
    label: 'Invoice',
    permission: 'billing.invoice.view',
    ownerLabel: 'The person who made the invoice',
    fields: [
      { key: 'number', label: 'Invoice number', type: 'text' },
      { key: 'customer', label: 'Customer name', type: 'text' },
      { key: 'amount', label: 'Invoice total (₹)', type: 'number' },
      { key: 'balance', label: 'Amount due (₹)', type: 'number' },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'days_overdue', label: 'Days overdue', type: 'number' },
      {
        key: 'status',
        label: 'Status',
        type: 'choice',
        options: [
          { value: 'issued', label: 'Unpaid' },
          { value: 'partially_paid', label: 'Part paid' },
          { value: 'paid', label: 'Paid' },
          { value: 'cancelled', label: 'Cancelled' },
        ],
      },
    ],
    dates: [{ key: 'due_date', label: 'Due date' }],
    writable: [],
  },
  lead: {
    key: 'lead',
    label: 'Lead',
    permission: 'crm.lead.view',
    ownerLabel: 'The lead’s owner',
    fields: [
      { key: 'customer', label: 'Name', type: 'text' },
      { key: 'company', label: 'Company', type: 'text' },
      { key: 'source', label: 'Lead source', type: 'text' },
      { key: 'value', label: 'Expected value (₹)', type: 'number' },
      { key: 'follow_up', label: 'Follow-up date', type: 'date' },
      {
        key: 'status',
        label: 'Status',
        type: 'choice',
        options: [
          { value: 'new', label: 'New' },
          { value: 'contacted', label: 'Contacted' },
          { value: 'qualified', label: 'Qualified' },
          { value: 'converted', label: 'Converted' },
          { value: 'lost', label: 'Lost' },
        ],
      },
    ],
    dates: [{ key: 'follow_up', label: 'Follow-up date' }],
    writable: [],
  },
  ticket: {
    key: 'ticket',
    label: 'Support ticket',
    permission: 'support.ticket.view',
    ownerLabel: 'The person the ticket is assigned to',
    fields: [
      { key: 'number', label: 'Ticket number', type: 'text' },
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'customer', label: 'Customer name', type: 'text' },
      { key: 'category', label: 'Category', type: 'text' },
      { key: 'channel', label: 'Came in by', type: 'text' },
      { key: 'priority', label: 'Priority', type: 'choice', options: PRIORITY },
      {
        key: 'status',
        label: 'Status',
        type: 'choice',
        options: [
          { value: 'new', label: 'New' },
          { value: 'open', label: 'Open' },
          { value: 'pending', label: 'Waiting on customer' },
          { value: 'on_hold', label: 'On hold' },
          { value: 'resolved', label: 'Resolved' },
          { value: 'closed', label: 'Closed' },
        ],
      },
    ],
    dates: [{ key: 'resolve_due', label: 'Resolve by' }],
    writable: [{ key: 'priority', label: 'Priority', options: PRIORITY }],
  },
  task: {
    key: 'task',
    label: 'Task',
    permission: 'tasks.task.view',
    ownerLabel: 'The person the task is given to',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'priority', label: 'Priority', type: 'choice', options: PRIORITY },
      {
        key: 'status',
        label: 'Status',
        type: 'choice',
        options: [
          { value: 'todo', label: 'To do' },
          { value: 'in_progress', label: 'In progress' },
          { value: 'done', label: 'Done' },
          { value: 'cancelled', label: 'Cancelled' },
        ],
      },
      { key: 'due_date', label: 'Due date', type: 'date' },
    ],
    dates: [{ key: 'due_date', label: 'Due date' }],
    writable: [{ key: 'priority', label: 'Priority', options: PRIORITY }],
  },
  appointment: {
    key: 'appointment',
    label: 'Appointment',
    permission: 'bookings.appointment.view',
    ownerLabel: 'The person who booked it',
    fields: [
      { key: 'title', label: 'Service', type: 'text' },
      { key: 'customer', label: 'Customer name', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'time', label: 'Time', type: 'text' },
      {
        key: 'status',
        label: 'Status',
        type: 'choice',
        options: [
          { value: 'scheduled', label: 'Booked' },
          { value: 'confirmed', label: 'Confirmed' },
          { value: 'completed', label: 'Completed' },
          { value: 'cancelled', label: 'Cancelled' },
          { value: 'no_show', label: 'No-show' },
        ],
      },
    ],
    dates: [{ key: 'date', label: 'Appointment date' }],
    writable: [],
  },
};

/** Events a rule can start from (each is published by its module through the outbox) */
export const EVENT_TRIGGERS = [
  { event: 'invoice.issued', entity: 'invoice', label: 'An invoice is issued' },
  { event: 'payment.received', entity: 'invoice', label: 'A payment is received' },
  { event: 'lead.created', entity: 'lead', label: 'A lead is added' },
  { event: 'ticket.created', entity: 'ticket', label: 'A support ticket is opened' },
  { event: 'task.created', entity: 'task', label: 'A task is created' },
  { event: 'appointment.booked', entity: 'appointment', label: 'An appointment is booked' },
] as const satisfies readonly { event: string; entity: AutomationEntity; label: string }[];
export type TriggerEvent = (typeof EVENT_TRIGGERS)[number]['event'];

export const REPORTS = [
  { key: 'overdue_invoices', label: 'Overdue invoices', permission: 'billing.invoice.view' },
  { key: 'low_stock', label: 'Items below reorder level', permission: 'inventory.stock.view' },
  { key: 'open_tickets', label: 'Open support tickets', permission: 'support.ticket.view' },
] as const;
export type ReportKey = (typeof REPORTS)[number]['key'];

// ── A rule ──

export type Trigger =
  | { type: 'event'; event: TriggerEvent }
  /** offsetDays < 0: before the date, > 0: after it; runs once per record at `hour` (India time) */
  | { type: 'date'; entity: AutomationEntity; field: string; offsetDays: number; hour: number }
  | { type: 'schedule'; every: 'day' | 'week' | 'month'; weekday?: number; day?: number; hour: number }
  | { type: 'webhook' };

export type Op = 'eq' | 'neq' | 'gt' | 'lt' | 'contains' | 'empty' | 'not_empty' | 'in';
export interface Condition {
  field: string;
  op: Op;
  value?: string | number | string[];
}
export interface Conditions {
  match: 'all' | 'any';
  items: Condition[];
}

/** Who a notification, email or task goes to */
export type Recipient = { kind: 'record_owner' } | { kind: 'rule_owner' } | { kind: 'role'; roleId: string } | { kind: 'user'; userId: string };

export type Step =
  | { type: 'notify'; to: Recipient; title: string; body?: string }
  | { type: 'email'; to: Recipient | { kind: 'customer' } | { kind: 'address'; address: string }; subject: string; body: string }
  | { type: 'sms'; to: { kind: 'customer' }; dltTemplateId: string; purpose: 'transactional' | 'promotional'; body: string }
  | { type: 'create_task'; title: string; assignTo: Recipient; dueInDays: number; priority: 'low' | 'medium' | 'high' | 'urgent' }
  | { type: 'assign'; roleId: string }
  | { type: 'update_field'; field: string; value: string }
  | { type: 'wait'; hours: number }
  | { type: 'webhook'; url: string }
  | { type: 'report'; report: ReportKey; to: Recipient };
export type StepType = Step['type'];

export const STEP_TYPES: { type: StepType; label: string; needsRecord?: boolean }[] = [
  { type: 'notify', label: 'Notify in the app' },
  { type: 'email', label: 'Send an email' },
  { type: 'sms', label: 'Send an SMS', needsRecord: true },
  { type: 'create_task', label: 'Create a task' },
  { type: 'assign', label: 'Assign by turns within a role', needsRecord: true },
  { type: 'update_field', label: 'Change a field', needsRecord: true },
  { type: 'wait', label: 'Wait' },
  { type: 'webhook', label: 'Send to a web address' },
  { type: 'report', label: 'Send a list' },
];

export interface RuleDraft {
  name: string;
  description?: string;
  trigger: Trigger;
  conditions: Conditions;
  steps: Step[];
}

export const MAX_STEPS = 10;
export const MAX_CONDITIONS = 10;
/** A rule's change raises events too; chains stop at this depth */
export const MAX_DEPTH = 3;
/** Retries of a failed step: after 1, 5 and 30 minutes */
export const RETRY_MINUTES = [1, 5, 30];
/** Rules that fail this many runs in a row are made inactive */
export const FAIL_STREAK_LIMIT = 20;

/** Rules and runs a plan allows when the licence does not say (D-AI2 table) */
export const AUTOMATION_LIMITS: Record<string, { activeRules: number; runsPerMonth: number }> = {
  free: { activeRules: 3, runsPerMonth: 300 },
  standard: { activeRules: 25, runsPerMonth: 5000 },
  professional: { activeRules: 100, runsPerMonth: 25_000 },
  enterprise: { activeRules: 1000, runsPerMonth: 250_000 },
};

/** The entity a rule's record comes from (none for schedule and webhook rules) */
export function triggerEntity(t: Trigger): AutomationEntity | null {
  if (t.type === 'event') return EVENT_TRIGGERS.find((e) => e.event === t.event)?.entity ?? null;
  if (t.type === 'date') return t.entity;
  return null;
}

/** The {variables} a rule's messages can use */
export function templateVars(t: Trigger): string[] {
  const entity = triggerEntity(t);
  const base = ['business', 'today'];
  if (!entity) return t.type === 'webhook' ? [...base, 'payload'] : base;
  return [...base, ...ENTITIES[entity].fields.map((f) => f.key), 'owner', 'link'];
}

// ── Ready-made rules (roles named by key; turned into ids when a business uses one) ──

export interface RuleTemplate {
  key: string;
  name: string;
  description: string;
  /** Role keys the template's steps send to */
  roles: string[];
  draft: (role: (key: string) => string) => RuleDraft;
}

export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    key: 'invoice_due_reminder',
    name: 'Remind customers 3 days before an invoice is due',
    description: 'Emails the customer at 10 AM, three days before the due date, if money is still owed.',
    roles: [],
    draft: () => ({
      name: 'Due reminder, 3 days before',
      trigger: { type: 'date', entity: 'invoice', field: 'due_date', offsetDays: -3, hour: 10 },
      conditions: { match: 'all', items: [{ field: 'balance', op: 'gt', value: 0 }, { field: 'status', op: 'in', value: ['issued', 'partially_paid'] }] },
      steps: [{ type: 'email', to: { kind: 'customer' }, subject: 'Invoice {number} is due on {due_date}', body: 'Hi {customer},\n\nA reminder that invoice {number} for ₹{balance} is due on {due_date}. You can view and pay it here: {link}\n\nThank you,\n{business}' }],
    }),
  },
  {
    key: 'overdue_weekly',
    name: 'Weekly overdue list to Accounts Receivable',
    description: 'Every Monday at 9 AM, the Accounts Receivable Manager gets the list of overdue invoices.',
    roles: ['ar_manager'],
    draft: (role) => ({
      name: 'Monday overdue list',
      trigger: { type: 'schedule', every: 'week', weekday: 1, hour: 9 },
      conditions: { match: 'all', items: [] },
      steps: [{ type: 'report', report: 'overdue_invoices', to: { kind: 'role', roleId: role('ar_manager') } }],
    }),
  },
  {
    key: 'low_stock_daily',
    name: 'Low stock list to Procurement every morning',
    description: 'At 9 AM daily, the Procurement Manager gets the items below their reorder level and a task to order them.',
    roles: ['procurement_manager'],
    draft: (role) => ({
      name: 'Morning low stock list',
      trigger: { type: 'schedule', every: 'day', hour: 9 },
      conditions: { match: 'all', items: [] },
      steps: [
        { type: 'report', report: 'low_stock', to: { kind: 'role', roleId: role('procurement_manager') } },
        { type: 'create_task', title: 'Order items below reorder level ({today})', assignTo: { kind: 'role', roleId: role('procurement_manager') }, dueInDays: 1, priority: 'high' },
      ],
    }),
  },
  {
    key: 'lead_round_robin',
    name: 'Share new leads among Sales Persons',
    description: 'Each new lead goes to the next Sales Person in turn, with a follow-up task for tomorrow.',
    roles: ['sales_person'],
    draft: (role) => ({
      name: 'New lead by turns',
      trigger: { type: 'event', event: 'lead.created' },
      conditions: { match: 'all', items: [] },
      steps: [
        { type: 'assign', roleId: role('sales_person') },
        { type: 'create_task', title: 'Call {customer} (new lead)', assignTo: { kind: 'record_owner' }, dueInDays: 1, priority: 'medium' },
      ],
    }),
  },
  {
    key: 'urgent_ticket_alert',
    name: 'Tell the Support Manager about urgent tickets',
    description: 'A new high or urgent ticket notifies the Support Manager at once.',
    roles: ['support_manager'],
    draft: (role) => ({
      name: 'Urgent ticket alert',
      trigger: { type: 'event', event: 'ticket.created' },
      conditions: { match: 'all', items: [{ field: 'priority', op: 'in', value: ['high', 'urgent'] }] },
      steps: [{ type: 'notify', to: { kind: 'role', roleId: role('support_manager') }, title: '{priority} ticket {number}: {subject}', body: 'From {customer}. Open it: {link}' }],
    }),
  },
  {
    key: 'payment_thanks_owner',
    name: 'Tell the invoice maker when a payment comes in',
    description: 'Whoever made the invoice gets an in-app note with the amount still due.',
    roles: [],
    draft: () => ({
      name: 'Payment received note',
      trigger: { type: 'event', event: 'payment.received' },
      conditions: { match: 'all', items: [] },
      steps: [{ type: 'notify', to: { kind: 'record_owner' }, title: 'Payment received on {number}', body: '{customer} paid. ₹{balance} is still due.' }],
    }),
  },
  {
    key: 'appointment_day_before',
    name: 'Remind customers the day before their appointment',
    description: 'Emails the customer at 6 PM the day before a booked appointment.',
    roles: [],
    draft: () => ({
      name: 'Appointment reminder',
      trigger: { type: 'date', entity: 'appointment', field: 'date', offsetDays: -1, hour: 18 },
      conditions: { match: 'all', items: [{ field: 'status', op: 'in', value: ['scheduled', 'confirmed'] }] },
      steps: [{ type: 'email', to: { kind: 'customer' }, subject: 'See you tomorrow at {business}', body: 'Hi {customer},\n\nA reminder of your {title} tomorrow, {date} at {time}.\n\nSee you soon,\n{business}' }],
    }),
  },
];

/** Fill {variables}; unknown ones stay as typed */
export const fill = (text: string, vars: Record<string, string>) => text.replace(/\{([a-z_]+)\}/g, (m, k: string) => vars[k] ?? m);

/** Does one condition hold for these values? */
export function conditionHolds(c: Condition, values: Record<string, string | number | null>): boolean {
  const v = values[c.field];
  const empty = v === null || v === undefined || v === '';
  switch (c.op) {
    case 'empty':
      return empty;
    case 'not_empty':
      return !empty;
    case 'in':
      return !empty && Array.isArray(c.value) && c.value.map(String).includes(String(v));
    case 'contains':
      return !empty && String(v).toLowerCase().includes(String(c.value ?? '').toLowerCase());
    case 'eq':
      return !empty && String(v).toLowerCase() === String(c.value ?? '').toLowerCase();
    case 'neq':
      return empty || String(v).toLowerCase() !== String(c.value ?? '').toLowerCase();
    case 'gt':
    case 'lt': {
      if (empty) return false;
      const a = typeof v === 'number' ? v : /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? Date.parse(String(v)) : Number(v);
      const b = typeof c.value === 'number' ? c.value : /^\d{4}-\d{2}-\d{2}/.test(String(c.value)) ? Date.parse(String(c.value)) : Number(c.value);
      if (Number.isNaN(a) || Number.isNaN(b)) return false;
      return c.op === 'gt' ? a > b : a < b;
    }
  }
}

export const conditionsHold = (c: Conditions, values: Record<string, string | number | null>) =>
  !c.items.length || (c.match === 'all' ? c.items.every((x) => conditionHolds(x, values)) : c.items.some((x) => conditionHolds(x, values)));

/** Is this hour (India) the one a schedule trigger runs at? `at` is the India date-time parts */
export function scheduleDue(t: Extract<Trigger, { type: 'schedule' }>, at: { weekday: number; day: number; hour: number; lastDay: number }) {
  if (at.hour !== t.hour) return false;
  if (t.every === 'day') return true;
  if (t.every === 'week') return at.weekday === (t.weekday ?? 1);
  return at.day === Math.min(t.day ?? 1, at.lastDay);
}

// ── Auto reminders (the simple screen): ready-made rules with an on/off switch and a few
// settings each. One rule per reminder per business (automation_rules.template_key). Messages are
// written with friendly words like {Customer name}; they become the rule's {customer} on save.

export type ReminderGroup = 'Money' | 'Stock' | 'Customers' | 'Support';
export type ReminderField = 'days' | 'hour' | 'weekday' | 'channel' | 'message' | 'to' | 'role';
export type ReminderChannel = 'email' | 'sms' | 'both';

export interface ReminderSettings {
  days?: number;
  hour?: number;
  weekday?: number;
  channel?: ReminderChannel;
  subject?: string;
  message?: string;
  smsText?: string;
  dltTemplateId?: string;
  /** 'me' = whoever switched it on; otherwise a role id */
  to?: string;
  /** For sharing leads: the role whose people take turns */
  roleId?: string;
}

export interface ReminderDef {
  key: string;
  group: ReminderGroup;
  icon: 'money' | 'clock' | 'thanks' | 'list' | 'box' | 'calendar' | 'user' | 'bell';
  title: string;
  description: string;
  fields: ReminderField[];
  /** "before" or "after" the date, for the days box */
  daysWord?: 'before' | 'after';
  daysLabel?: string;
  /** Words the message can use: label shown, rule variable it stands for */
  words: { label: string; key: string }[];
  /** Module and permission someone needs to switch it on */
  module: string;
  permission: string;
  /** Role key the "to"/"role" box starts on, if any */
  defaultRole?: string;
  defaults: ReminderSettings;
}

const INVOICE_WORDS = [
  { label: 'Customer name', key: 'customer' },
  { label: 'Invoice no.', key: 'number' },
  { label: 'Amount due', key: 'balance' },
  { label: 'Due date', key: 'due_date' },
  { label: 'Days late', key: 'days_overdue' },
  { label: 'Pay link', key: 'link' },
  { label: 'Your business', key: 'business' },
];
const APPOINTMENT_WORDS = [
  { label: 'Customer name', key: 'customer' },
  { label: 'Service', key: 'title' },
  { label: 'Date', key: 'date' },
  { label: 'Time', key: 'time' },
  { label: 'Your business', key: 'business' },
];

export const REMINDERS: ReminderDef[] = [
  {
    key: 'invoice_due_reminder', group: 'Money', icon: 'money', module: 'billing', permission: 'billing.invoice.view',
    title: 'Remind customers before payment is due',
    description: 'Sent before the invoice due date, only if money is still owed.',
    fields: ['days', 'hour', 'channel', 'message'], daysWord: 'before', daysLabel: 'How many days before the due date?', words: INVOICE_WORDS,
    defaults: {
      days: 3, hour: 10, channel: 'email',
      subject: 'Invoice {Invoice no.} is due on {Due date}',
      message: 'Hi {Customer name},\n\nA reminder that invoice {Invoice no.} for ₹{Amount due} is due on {Due date}. You can see and pay it here: {Pay link}\n\nThank you,\n{Your business}',
      smsText: 'Dear {Customer name}, invoice {Invoice no.} of Rs {Amount due} is due on {Due date}. {Your business}',
    },
  },
  {
    key: 'invoice_late_reminder', group: 'Money', icon: 'clock', module: 'billing', permission: 'billing.invoice.view',
    title: 'Remind customers when payment is late',
    description: 'A polite reminder after the due date has passed, if money is still owed.',
    fields: ['days', 'hour', 'channel', 'message'], daysWord: 'after', daysLabel: 'How many days after the due date?', words: INVOICE_WORDS,
    defaults: {
      days: 2, hour: 10, channel: 'email',
      subject: 'Payment for invoice {Invoice no.} is pending',
      message: 'Hi {Customer name},\n\nInvoice {Invoice no.} for ₹{Amount due} was due on {Due date}. Please pay it here when you can: {Pay link}\n\nIf you have already paid, please ignore this message.\n\nThank you,\n{Your business}',
      smsText: 'Dear {Customer name}, invoice {Invoice no.} of Rs {Amount due} was due on {Due date}. Please pay at the earliest. {Your business}',
    },
  },
  {
    key: 'payment_thanks_customer', group: 'Money', icon: 'thanks', module: 'billing', permission: 'billing.invoice.view',
    title: 'Thank customers when they pay',
    description: 'A thank-you message as soon as a payment is recorded.',
    fields: ['channel', 'message'], words: INVOICE_WORDS.filter((w) => w.key !== 'days_overdue' && w.key !== 'due_date'),
    defaults: {
      channel: 'email',
      subject: 'Thank you for your payment',
      message: 'Hi {Customer name},\n\nWe have received your payment for invoice {Invoice no.}. Amount still due: ₹{Amount due}.\n\nThank you,\n{Your business}',
      smsText: 'Dear {Customer name}, we received your payment for invoice {Invoice no.}. Thank you. {Your business}',
    },
  },
  {
    key: 'overdue_weekly', group: 'Money', icon: 'list', module: 'billing', permission: 'billing.invoice.view',
    title: 'Weekly list of unpaid invoices',
    description: 'Once a week you get the list of invoices that are past their due date.',
    fields: ['weekday', 'hour', 'to'], words: [], defaultRole: 'ar_manager',
    defaults: { weekday: 1, hour: 9, to: 'me' },
  },
  {
    key: 'low_stock_daily', group: 'Stock', icon: 'box', module: 'inventory', permission: 'inventory.stock.view',
    title: 'Tell me when stock is low',
    description: 'Every morning, the items below their reorder level, with a task to order them.',
    fields: ['hour', 'to'], words: [], defaultRole: 'procurement_manager',
    defaults: { hour: 9, to: 'me' },
  },
  {
    key: 'appointment_day_before', group: 'Customers', icon: 'calendar', module: 'bookings', permission: 'bookings.appointment.view',
    title: 'Remind customers of their appointment',
    description: 'A reminder to the customer before a booked appointment.',
    fields: ['days', 'hour', 'channel', 'message'], daysWord: 'before', daysLabel: 'How many days before?', words: APPOINTMENT_WORDS,
    defaults: {
      days: 1, hour: 18, channel: 'email',
      subject: 'Reminder: your {Service} on {Date}',
      message: 'Hi {Customer name},\n\nA reminder of your {Service} on {Date} at {Time}.\n\nSee you soon,\n{Your business}',
      smsText: 'Dear {Customer name}, reminder of your {Service} on {Date} at {Time}. {Your business}',
    },
  },
  {
    key: 'lead_round_robin', group: 'Customers', icon: 'user', module: 'crm', permission: 'crm.lead.view',
    title: 'Share new leads among the sales team',
    description: 'Each new lead goes to the next person in the team, with a call task for tomorrow.',
    fields: ['role'], words: [], defaultRole: 'sales_person',
    defaults: {},
  },
  {
    key: 'urgent_ticket_alert', group: 'Support', icon: 'bell', module: 'support', permission: 'support.ticket.view',
    title: 'Alert me on urgent tickets',
    description: 'A new high or urgent support ticket sends an alert in the app at once.',
    fields: ['to'], words: [], defaultRole: 'support_manager',
    defaults: { to: 'me' },
  },
  {
    key: 'open_tickets_daily', group: 'Support', icon: 'list', module: 'support', permission: 'support.ticket.view',
    title: 'Daily list of open tickets',
    description: 'Every morning, the support tickets that are still open.',
    fields: ['hour', 'to'], words: [], defaultRole: 'support_manager',
    defaults: { hour: 9, to: 'me' },
  },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const hourText = (h: number) => (h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`);

/** {Customer name} → {customer}, using the reminder's words */
export const toRuleWords = (text: string, words: { label: string; key: string }[]) =>
  text.replace(/\{([^{}]{1,40})\}/g, (m, label: string) => {
    const w = words.find((x) => x.label.toLowerCase() === label.trim().toLowerCase());
    return w ? `{${w.key}}` : m;
  });

/** Friendly words in a message that this reminder does not know */
export const unknownWords = (text: string, words: { label: string; key: string }[]) =>
  [...text.matchAll(/\{([^{}]{1,40})\}/g)].map((m) => m[1].trim()).filter((l) => !words.some((w) => w.label.toLowerCase() === l.toLowerCase()));

/** One line for the card: "3 days before · 10 AM · Email" */
export function reminderSummary(def: ReminderDef, s: ReminderSettings, names: { to?: string; role?: string }) {
  const parts: string[] = [];
  if (def.fields.includes('days')) parts.push(s.days === 0 ? `On the ${def.key.startsWith('appointment') ? 'day' : 'due date'}` : `${s.days} day${s.days === 1 ? '' : 's'} ${def.daysWord}`);
  if (def.fields.includes('weekday')) parts.push(WEEKDAYS[s.weekday ?? 1]);
  if (def.fields.includes('hour')) parts.push(hourText(s.hour ?? 9));
  if (!def.fields.includes('hour') && !def.fields.includes('role')) parts.push('Right away');
  if (def.fields.includes('channel')) parts.push(s.channel === 'both' ? 'Email and SMS' : s.channel === 'sms' ? 'SMS' : 'Email');
  if (def.fields.includes('to')) parts.push(`To ${names.to ?? 'you'}`);
  if (def.fields.includes('role')) parts.push(`To the ${names.role ?? 'team'}`);
  return parts.join(' · ');
}

/** The rule behind a reminder. `to` is the recipient already worked out ('me' → rule owner). */
export function reminderRule(def: ReminderDef, s: ReminderSettings): RuleDraft {
  const to: Recipient = !s.to || s.to === 'me' ? { kind: 'rule_owner' } : { kind: 'role', roleId: s.to };
  const owed: Conditions = { match: 'all', items: [{ field: 'balance', op: 'gt', value: 0 }, { field: 'status', op: 'in', value: ['issued', 'partially_paid'] }] };
  const none: Conditions = { match: 'all', items: [] };
  const w = (t: string | undefined) => toRuleWords(t ?? '', def.words);
  const customerSteps = (): Step[] => {
    const out: Step[] = [];
    if (s.channel !== 'sms') out.push({ type: 'email', to: { kind: 'customer' }, subject: w(s.subject), body: w(s.message) });
    if (s.channel === 'sms' || s.channel === 'both') out.push({ type: 'sms', to: { kind: 'customer' }, dltTemplateId: s.dltTemplateId ?? '', purpose: 'transactional', body: w(s.smsText) });
    return out;
  };
  const name = def.title;
  switch (def.key) {
    case 'invoice_due_reminder':
      return { name, trigger: { type: 'date', entity: 'invoice', field: 'due_date', offsetDays: -(s.days ?? 3), hour: s.hour ?? 10 }, conditions: owed, steps: customerSteps() };
    case 'invoice_late_reminder':
      return { name, trigger: { type: 'date', entity: 'invoice', field: 'due_date', offsetDays: s.days ?? 2, hour: s.hour ?? 10 }, conditions: owed, steps: customerSteps() };
    case 'payment_thanks_customer':
      return { name, trigger: { type: 'event', event: 'payment.received' }, conditions: none, steps: customerSteps() };
    case 'overdue_weekly':
      return { name, trigger: { type: 'schedule', every: 'week', weekday: s.weekday ?? 1, hour: s.hour ?? 9 }, conditions: none, steps: [{ type: 'report', report: 'overdue_invoices', to }] };
    case 'low_stock_daily':
      return {
        name, trigger: { type: 'schedule', every: 'day', hour: s.hour ?? 9 }, conditions: none,
        steps: [{ type: 'report', report: 'low_stock', to }, { type: 'create_task', title: 'Order items below reorder level ({today})', assignTo: to, dueInDays: 1, priority: 'high' }],
      };
    case 'appointment_day_before':
      return { name, trigger: { type: 'date', entity: 'appointment', field: 'date', offsetDays: -(s.days ?? 1), hour: s.hour ?? 18 }, conditions: { match: 'all', items: [{ field: 'status', op: 'in', value: ['scheduled', 'confirmed'] }] }, steps: customerSteps() };
    case 'lead_round_robin':
      return {
        name, trigger: { type: 'event', event: 'lead.created' }, conditions: none,
        steps: [{ type: 'assign', roleId: s.roleId ?? '' }, { type: 'create_task', title: 'Call {customer} (new lead)', assignTo: { kind: 'record_owner' }, dueInDays: 1, priority: 'medium' }],
      };
    case 'urgent_ticket_alert':
      return { name, trigger: { type: 'event', event: 'ticket.created' }, conditions: { match: 'all', items: [{ field: 'priority', op: 'in', value: ['high', 'urgent'] }] }, steps: [{ type: 'notify', to, title: '{priority} ticket {number}: {subject}', body: 'From {customer}. Open it: {link}' }] };
    default:
      return { name, trigger: { type: 'schedule', every: 'day', hour: s.hour ?? 9 }, conditions: none, steps: [{ type: 'report', report: 'open_tickets', to }] };
  }
}
