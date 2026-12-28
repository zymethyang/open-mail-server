import { normalizeAddress } from "../text/index.js";
import { senderMailboxAddresses } from "../mime/index.js";
import { deliveryError } from "./queueManager.js";

export function assertSignedInSender(rawBuffer: Buffer, envelopeAddress: string, authenticatedAddress: string): void {
  const signedInAddress = normalizeAddress(authenticatedAddress);
  if (!signedInAddress) {
    return;
  }
  if (envelopeAddress && envelopeAddress !== signedInAddress) {
    throw deliveryError("Sender must match the signed-in mailbox");
  }
  const headers = senderMailboxAddresses(rawBuffer);
  for (const addresses of [headers.from, headers.sender]) {
    if (!addresses) {
      continue;
    }
    if (addresses.length === 0 || addresses.some((address) => address !== signedInAddress)) {
      throw deliveryError("Sender must match the signed-in mailbox");
    }
  }
}