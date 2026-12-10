# NemesIIS (CVE-2026-142748) detection pack

Splunk searches, Microsoft Defender XDR (KQL) hunting queries and a YARA scan wrapper for the IIS / ASP.NET
code-injection vulnerability described by Huntress.

**Status: experimental.** None of these have been validated against a successful exploitation run.
Huntress itself notes that its compile-correlation logic and YARA rules are candidates that still need
validation against artifacts from a real PoC run. Test everything in your own environment before alerting on it.

## Contents

| Path | What it is |
|---|---|
| `splunk/nemesiis_searches.txt` | Splunk searches using macros for index and sourcetype (Sysmon, Security 4688/4663, IIS logs, network, IDS/web) |
| `splunk/inputs_security_iis_servers.conf` | Extra Security event collection (4663, 4688) for IIS servers only |
| `kql/nemesiis_mde_hunting.kql` | Defender XDR Advanced Hunting queries (process, file, network, exposure) |
| `scripts/Invoke-NemesIISYaraScan.ps1` | PowerShell wrapper that runs YARA over IIS-relevant folders and writes key=value log lines |

The YARA rules themselves are **not** included. Get them from Huntress (linked below).

## Detection approach

- **Most useful, least specific:** any `w3wp.exe` child process other than the ASP.NET compiler, and
  children of those children. This is not tied to NemesIIS, so it also catches webshells and other IIS RCEs.
- **Highest fidelity (per Huntress):** a Security 4663 ReadData event where `w3wp.exe` reads the
  `WinSxS\...aspnet_webadmin...\default.aspx` carrier file. This needs a SACL, an Audit File System policy
  and event collection, which Sysmon and EDR telemetry cannot replace because neither logs file reads.
- **Strong signal:** a carrier read followed by `vbc.exe` compilation within about 10 seconds.
- **Weak on its own:** ASP.NET compilation. Normal behaviour; use it only in combination.
- **YARA on disk is confirmation, not detection.** The generated source is normally deleted after compile,
  so a scan will usually find nothing even on an attacked server unless the source was retained.

## Setup notes

- Splunk: define the macros at the top of `splunk/nemesiis_searches.txt` for your indexes and sourcetypes.
- Field names for Security events depend on your add-on; check against one sample event first.
- IIS logs must be UTF-8 for the curly-quote character in the exploit path to survive.
- The IOC IP list is incomplete by design: Huntress omitted its full, changing list.
- Payload markers vary. The public PoC uses an `X-NemesIIS` header; other payloads use their own marker headers,
  so prefer the structural indicators (carrier path, injected VB structure, `w3wp.exe` children).

## Credit and sources

- Indicators and detection guidance: Huntress, "NemesIIS" write-up
  (https://www.huntress.com/blog/nemesiis-exploitation-iis-aspnet), including its published Sigma and YARA packs.
- The queries here are independent work and are not endorsed by Huntress.

## Licence

Add a licence before publishing (for example MIT) and confirm with your employer that sharing is permitted.
