export { withoutParentSpan } from "@opencode/util/observability/tracing"

import { UrlParams } from "effect/http"
import { PTY_CONNECT_TICKET_QUERY } from "@opencode/protocol/groups/pty"
import { AUTH_TOKEN_QUERY } from "./middleware/authorization"

/**
 * Query parameters redacted wherever Effect logs or traces a request's URL: its defaults, plus the credentials this
 * server takes in a URL (Basic credentials for links that cannot set a header, and connect tickets).
 */
export const REDACTED_URL_PARAMS = [
  ...UrlParams.CurrentRedactedNames.defaultValue(),
  AUTH_TOKEN_QUERY,
  PTY_CONNECT_TICKET_QUERY,
]
