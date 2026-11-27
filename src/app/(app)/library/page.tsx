import { redirect } from "next/navigation";

// The media library now lives under Brand Brain.
export default function LegacyLibraryPage() {
  redirect("/brain/media");
}
