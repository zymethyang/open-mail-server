import type { MailFolder } from "../../interfaces/models.js";

// The folders API and the message summaries both address folders by storage
// name (lowercase for the permanent folders: "inbox", "sent", ...), while the
// server's repository resolves folder display names exactly ("INBOX", "Sent",
// ...). Every client-side folder reference must therefore go through this one
// resolver so a display name ("Sent") and a storage name ("sent") can never
// collide in state and produce a read against a folder name the server does
// not know.
export function resolveFolderName(folders: MailFolder[], value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  const match = folders.find((folder) => folder.storageName === trimmed || folder.label === trimmed);
  return match ? match.storageName : trimmed;
}