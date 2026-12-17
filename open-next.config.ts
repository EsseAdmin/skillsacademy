import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental cache: every page in this app is rendered per request (it reads the visitor's session
// or the database), so there is nothing for an ISR cache to hold.
export default defineCloudflareConfig({});
