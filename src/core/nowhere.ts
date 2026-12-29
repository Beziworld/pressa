/** The end of addresses given to people without an account. The domain is reserved, so no letter can ever get there. */
export const NOWHERE = '@no-account.invalid';
/** Whether an address belongs to somebody without an account. */
export const isNowhere = (address: string): boolean => address.trim().toLowerCase().endsWith(NOWHERE);
