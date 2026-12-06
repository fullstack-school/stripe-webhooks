import { checkThenInsert } from './check-then-insert.ts';
import { claimFirst } from './claim-first.ts';
import { effectKey } from './effect-key.ts';
import { none } from './none.ts';
import type { Deps, Handler } from './types.ts';

export const HANDLERS = {
  none,
  'check-then-insert': checkThenInsert,
  'claim-first': claimFirst,
  'effect-key': effectKey,
} satisfies Record<string, (deps: Deps) => Handler>;

export type HandlerName = keyof typeof HANDLERS;
export const HANDLER_NAMES = Object.keys(HANDLERS) as HandlerName[];
