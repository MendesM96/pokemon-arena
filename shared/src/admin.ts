// Admin account gate. Usernames are the account identity (users.ts / session.ts), unique and
// case-insensitive (registered lowercase). The damage trace reveals normally hidden
// information (exact stats, rolls, item/ability numbers), so EVERY surface that can emit it
// gates on this set — there is deliberately no other admin concept in the game.
export const ADMIN_USERS: ReadonlySet<string> = new Set(['mendesm96']);

export function isAdmin(username: string | null | undefined): boolean {
  return !!username && ADMIN_USERS.has(username.toLowerCase());
}
