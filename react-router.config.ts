import type { Config } from "@react-router/dev/config";

export default {
  ssr: true,
  future: {
    // Root middleware scopes site preview mode (drafts + private Flickr) to a request.
    v8_middleware: true,
  },
} satisfies Config;
