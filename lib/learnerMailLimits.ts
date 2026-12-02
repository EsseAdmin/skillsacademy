// Limits on emails to learners. Kept apart from lib/learnerMail.ts (which needs the database) so the browser can import them too.
export const MAX_SUBJECT = 150;
export const MAX_BODY = 5000;
export const MAX_RECIPIENTS = 300; // one send; larger audiences are asked to narrow to a course
export const SENDS_PER_HOUR = 10;
