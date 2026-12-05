import { AsyncLocalStorage } from 'node:async_hooks';

// While an automation step runs, the events it causes carry how deep the chain is and which rule
// started it, so a rule never triggers itself and chains stop at MAX_DEPTH.

export interface AutomationScope {
  depth: number;
  ruleId: string;
}

export const automationScope = new AsyncLocalStorage<AutomationScope>();
