import NextLink from "next/link";
import type { ComponentProps } from "react";

// The app's links. Next.js preloads every link that comes into view, and on
// this app each preload is a call to the server that draws part of a page:
// a list of 50 posts meant 50 calls before anything was clicked, which used
// much of Vercel's small free computing allowance. Links here load their
// page when clicked (the loading screen shows at once); pass prefetch to
// preload one on purpose.
export default function Link({ prefetch = false, ...props }: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={prefetch} {...props} />;
}
