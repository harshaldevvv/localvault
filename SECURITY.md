# Security

## Reporting a vulnerability

Please report security problems privately through GitHub:
**Security → Report a vulnerability** on this repository.
Do not open a public issue for security bugs. You will get a reply within 7 days.

## Threat model (short)

LocalVault is designed so that a stolen vault file alone is useless.

| Attacker has | Can they read your passwords? |
|---|---|
| `vault.json` (or a backup) only | No. They also need the device secret and your master password. |
| `vault.json` + `device.key` copied to another PC | No. `device.key` is locked to your Windows account with DPAPI. |
| Your recovery key + `vault.json` | Only if they also know your master password. |
| Malware running as you while the vault is unlocked | Yes. No password manager can protect against this. Keep Windows patched. |

Details of the crypto are in the [README](README.md#security-design).
