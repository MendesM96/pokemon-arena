/** Coin economy: where money comes from. Spending happens in the between-battle gauntlet shop.
 *
 *  Earn table (also stated in the shop's UI copy):
 *  - +$500  per gauntlet battle won
 *  - +$1000 for completing a gauntlet (victory)
 *  - +$250  per online match win against another player
 *  - $0 for losses, draws, and wins against the bot / AI challenge — bot matches are an
 *    infinite grind, so they never pay; gauntlets are the intended (self-limiting) loop.
 *
 *  Every user starts with $2000 (enough for the first Medium shop) — see STARTING_BALANCE.
 */
export const EARN_GAUNTLET_BATTLE = 500;
export const EARN_GAUNTLET_RUN = 1000;
export const EARN_ONLINE_MATCH = 250;
