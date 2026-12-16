/** What a form's server action returns: a message to show, or nothing when it redirects. */
export type ActionState = { error?: string; ok?: string };

export const EMPTY: ActionState = {};
