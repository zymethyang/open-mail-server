export function printSecurityWarning(): void {
  console.warn("");
  console.warn("╔══════════════════════════════════════════════════════════════════════════════╗");
  console.warn("║                            SECURITY WARNING                                    ║");
  console.warn("╠══════════════════════════════════════════════════════════════════════════════╣");
  console.warn("║ This server is binding to all network interfaces (0.0.0.0).                   ║");
  console.warn("║ Before the first setup, the /api/setup endpoint is accessible without         ║");
  console.warn("║ authentication. An attacker on the network could create the initial           ║");
  console.warn("║ administrator account before you do.                                          ║");
  console.warn("║                                                                              ║");
  console.warn("║ RECOMMENDATIONS:                                                             ║");
  console.warn("║ 1. Complete the initial setup immediately after starting the server          ║");
  console.warn("║ 2. Use a firewall to restrict access to trusted networks during setup        ║");
  console.warn("║ 3. Consider setting host to 127.0.0.1 in configuration for initial setup     ║");
  console.warn("║ 4. Protect the storage-key file with OS-level access controls                ║");
  console.warn("║                                                                              ║");
  console.warn("║ For more information, see docs/SECURITY-AUDIT.md                            ║");
  console.warn("╚══════════════════════════════════════════════════════════════════════════════╝");
  console.warn("");
}