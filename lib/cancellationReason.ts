// Cancelling a subscription (and asking for the academy to be deleted) needs a reason. This is the shortest one accepted, so a single
// letter or a space can't be sent to get past the box. Shared by the form (browser check) and the server action (the real check).
export const MIN_CANCELLATION_REASON = 10;
