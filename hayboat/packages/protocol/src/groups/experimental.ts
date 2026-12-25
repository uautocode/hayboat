import { ArtifactEndpoints } from "./artifact.js"
import { BlobEndpoints } from "./blob.js"
import { AutomationEndpoints } from "./automation.js"
import { EnvSecretEndpoints } from "./env-secret.js"
import { JobEndpoints } from "./job.js"
import { ScratchEndpoint } from "./location.js"
import { SpaceEndpoints } from "./space.js"
import { MediaGetEndpoint } from "./media.js"
import { PersistentPtyGroup } from "./persistent-pty.js"

/** `server.experimental`: routes under /api/experimental, without compatibility guarantees. */
export const ExperimentalGroup = PersistentPtyGroup.add(
  MediaGetEndpoint,
  ...BlobEndpoints,
  ...AutomationEndpoints,
  ...ArtifactEndpoints,
  ...EnvSecretEndpoints,
  ...JobEndpoints,
  ...SpaceEndpoints,
  ScratchEndpoint,
)
