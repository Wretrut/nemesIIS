import React, { useState, useRef, useMemo, useEffect } from "react";
import * as Tone from "tone";
import {
  Shield, ShieldAlert, ShieldCheck, ShieldBan, Radar, Network, Lock,
  AlertTriangle, Skull, ChevronRight, X, SlidersHorizontal,
  Activity, RotateCcw, Trophy, Newspaper, Terminal, Ban, Check,
  Radio, Crosshair, Target, Flame, Landmark, Wallet, Bot,
  Volume2, Volume1, VolumeX, Save, AlertOctagon, Building2, Satellite, Users, Fingerprint, Mail, MessageCircle, Coffee, ClipboardList, Users2, Eye
} from "lucide-react";

// BUILD_VERSION: bump this string every session that edits this file, and
// check it first thing against /mnt/project/perimeter.jsx before starting new
// work. A mismatch, or this marker being absent entirely, means the project
// copy may be stale relative to what a past session's summary claims —
// verify before building on top of it rather than trusting the summary.
const BUILD_VERSION = "2026-11-29-a";

// ---------------------------------------------------------------------------
// Save storage. `window.storage` exists only inside Claude's artifact sandbox;
// everywhere else (browser, Vite dev server, Capacitor) the save lives in
// localStorage. Same key, same JSON, either way.
// ---------------------------------------------------------------------------
const SAVE_KEY = "career-progress";
const hasSandboxStorage = () => typeof window !== "undefined" && window.storage && typeof window.storage.get === "function";
// A failed write used to vanish. The app registers a handler that tells the
// player, at most once a minute, so a full or blocked store is never silent.
let saveFailHandler = null;
let saveFailAt = 0;
function storeFailed() {
  const now = Date.now();
  if (!saveFailHandler || now - saveFailAt < 60000) return;
  saveFailAt = now;
  try { saveFailHandler(); } catch (e) {}
}
const store = {
  async get(key) {
    if (hasSandboxStorage()) {
      try { const res = await window.storage.get(key); return res && res.value ? res.value : null; } catch (e) { return null; }
    }
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  },
  set(key, value) {
    if (hasSandboxStorage()) {
      try {
        const r = window.storage.set(key, value, false);
        if (r && typeof r.catch === "function") r.catch(() => storeFailed());
      } catch (e) { storeFailed(); }
      return;
    }
    try { window.localStorage.setItem(key, value); } catch (e) { storeFailed(); }
  },
};

// Save migrations. Each step upgrades a save by one version and is never
// edited once shipped — a format change adds a new step at the end.
export const SAVE_MIGRATIONS = [
  // 0 → 1: Marcus's arc gained two opening lines in the writing pass. Shift
  // older indices so nobody hears his decline twice.
  (s) => {
    if (s.marcusArcVersion !== 2 && (s.marcusArcIndex || 0) > 0) s.marcusArcIndex += 2;
    s.marcusArcVersion = 2;
    return s;
  },
  // 1 → 2: hires moved from score-only to score-and-shift. Anyone already on
  // the floor under the old rule stays on it — nothing that happened is undone.
  (s) => {
    const score = s.careerScore || 0;
    let idx = 0;
    for (let i = 0; i < ROSTER_LEVELS.length; i++) if (score >= ROSTER_LEVELS[i].at) idx = i;
    s.rosterFloor = Math.max(s.rosterFloor || 0, idx);
    return s;
  },
  // 2 → 3: the kill chain now carries between runs of a campaign, and a
  // phase-1 reply on the channel no longer counts as knowingly engaging. Saves
  // that were tipped by a phase-1 reply alone are corrected from the transcript;
  // an ending already reached stays as it was.
  (s) => {
    s.chainByCampaign = s.chainByCampaign || {};
    if (s.channelEngaged && Array.isArray(s.counterpartLog) && s.counterpartLog.length) {
      s.channelEngaged = channelEngagedFromLog(s.counterpartLog);
    }
    return s;
  },
];
// A knowing reply on the channel: phase 2 or later, and not the ignore or report label.
function channelEngagedFromLog(log) {
  return (log || []).some((m) => {
    if (m.from !== "you" || !(m.phase >= 2)) return false;
    const c = COUNTERPART_CONTENT[m.phase];
    return !!c && m.text !== c.ignoreLabel && m.text !== c.reportLabel;
  });
}
export const SAVE_VERSION = SAVE_MIGRATIONS.length;
export function migrateSave(save) {
  let s = { ...save };
  let v = typeof s.saveVersion === "number" ? s.saveVersion : 0;
  while (v < SAVE_VERSION) { s = SAVE_MIGRATIONS[v](s) || s; v += 1; }
  s.saveVersion = v;
  return s;
}

// Save code: the career as one string, for a new phone or a safety copy.
// Mid-run state and the away clock are left out; everything earned is in.
const SAVE_CODE_PREFIX = "PRM-SAVE1:";
export function makeSaveCode(payload) {
  const { runSnapshot, lastSeen, pendingHunt, ...rest } = payload || {};
  const json = JSON.stringify({ ...rest, saveVersion: SAVE_VERSION });
  return SAVE_CODE_PREFIX + btoa(unescape(encodeURIComponent(json)));
}
export function readSaveCode(text) {
  const t = String(text || "").replace(/\s+/g, "");
  if (!t.startsWith(SAVE_CODE_PREFIX)) return null;
  try {
    const obj = JSON.parse(decodeURIComponent(escape(atob(t.slice(SAVE_CODE_PREFIX.length)))));
    if (!obj || typeof obj !== "object" || typeof obj.careerScore !== "number") return null;
    return migrateSave(obj);
  } catch (e) { return null; }
}

// ---------------------------------------------------------------------------
// Domain data
// ---------------------------------------------------------------------------

export const CAMPAIGNS = [
  { id: "aurora", name: "CRIMSON AURORA", style: "Espionage / long-dwell backdoor", accent: "#E8A33D", icon: Radio,
    blurb: "Patient and quiet. Spearphishes for credentials, then blends beacon traffic into everyday web protocols.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Initial Access" }, { key: "c2", label: "C2 Established" },
      { key: "lateral", label: "Lateral Movement" }, { key: "collection", label: "Data Staged" }, { key: "exfil", label: "Espionage Exfil" },
    ],
    endgame: {
      label: "ESPIONAGE — DATA STOLEN",
      headline: (n) => `${n} CLAIMS RESPONSIBILITY AS SENSITIVE DATA CONFIRMED STOLEN`,
      description: "Months of quiet access ends with intellectual property and internal communications in the hands of an outside operator. No ransom note — the value was always the data itself.",
    },
    malPool: [
      { proto: "SMB",   port: 445,  note: "Domain controller database copied from a shadow-copy snapshot",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1003.003", technique: "OS Credential Dumping: NTDS",                                     weight: 1, direction: "lateral", size: "large"  },
      { proto: "SMB",   port: 445,  note: "Remote command run on a file server over WMI, no service installed",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "IT-WS-007",      dstHost: "FS01",        user: "m.chen"    },
        attack: "T1047",     technique: "Windows Management Instrumentation",                              weight: 1, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Admin session on a domain controller, then a handful of event-log entries cleared",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",   srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1685.005", technique: "Disable or Modify Tools: Clear Windows Event Logs",              weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "C2 beacon routed through a CDN-fronted domain to blend into allow-listed HTTPS traffic",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "FIN-WS-031", dstHost: "randomExternal", user: "j.harris" },
        attack: "T1090.004", technique: "Proxy: Domain Fronting",                                                  weight: 3, direction: "out",     size: "small"  },
      { proto: "HTTPS", port: 8443, note: "PowerShell payload staged post-compromise",
        obs: "HTTPS session on port 8443",
        violation: { order: "so_no_8443",      srcHost: "FIN-WS-031", dstHost: "randomExternal", user: "j.harris" },
        attack: "T1059.001", technique: "Command and Scripting Interpreter: PowerShell",                           weight: 2, direction: "out",     size: "medium" },
      { proto: "SMTP",  port: 25,   note: "Spearphishing attachment detonation callback",
        obs: "Outbound SMTP message",
        violation: { order: "so_smtp_relay",   srcHost: "HR-WS-112",  dstHost: "randomExternal", user: "r.patel"  },
        attack: "T1071.003", technique: "Application Layer Protocol: Mail Protocols",                                      weight: 1, direction: "out",     size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Payload staged via a legitimate file-sharing service",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",  dstHost: "randomExternal", user: "m.chen"   },
        attack: "T1105",     technique: "Ingress Tool Transfer",                                                   weight: 1, direction: "out",     size: "medium" },
      { proto: "HTTPS", port: 443,  note: "Living-off-the-land binary reaching out post-exploitation",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",  dstHost: "randomExternal", user: "r.patel"  },
        attack: "T1218",     technique: "System Binary Proxy Execution",                                           weight: 2, direction: "out",     size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Scheduled task created to maintain access after reboot",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055", dstHost: "randomExternal", user: null       },
        attack: "T1053.005", technique: "Scheduled Task/Job: Scheduled Task",                                      weight: 2, direction: "out",     size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Automated host fingerprinting shortly after initial foothold",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",  dstHost: "randomExternal", user: "m.chen"   },
        attack: "T1082",     technique: "System Information Discovery",                                            weight: 1, direction: "out",     size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Beacon disguised as bidirectional traffic to a legitimate web service",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "FIN-WS-031", dstHost: "randomExternal", user: "j.harris" },
        attack: "T1102.002", technique: "Web Service: Bidirectional Communication",                                weight: 2, direction: "out",     size: "small"  },
      { proto: "HTTPS", port: 443,  note: "New Run key added to survive a reboot on a compromised workstation",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",  dstHost: "randomExternal", user: "r.patel"  },
        attack: "T1547.001", technique: "Boot or Logon Autostart Execution: Registry Run Keys / Startup Folder",  weight: 1, direction: "out",     size: "tiny"   },
      { proto: "SMB",   port: 445,  note: "Bulk file-system search across a compromised host ahead of staging",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "IT-WS-007",  dstHost: "FS01",           user: "m.chen"   },
        attack: "T1005",     technique: "Data from Local System",                                                  weight: 2, direction: "lateral", size: "large"  },
      { proto: "VPN",   port: 1194, note: "Valid account signs in through the VPN appliance from a residential router address",
        obs: "Inbound VPN authentication",
        violation: { order: null,            srcHost: "randomExternal", dstHost: "VPN-GW01",       user: "m.chen" },
        attack: "T1133",     technique: "External Remote Services",                                weight: 1, direction: "in",      size: "small"  },
      { proto: "RDP",   port: 3389, note: "Admin RDP relayed through a port proxy set up with built-in tools on a workstation",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",    srcHost: "IT-WS-007",      dstHost: "DC01",        user: "m.chen"   },
        attack: "T1090.001", technique: "Proxy: Internal Proxy",                                   weight: 1, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Low, regular check-ins to a home broadband router that's relaying for someone else",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1090.002", technique: "Proxy: External Proxy",                                   weight: 1, direction: "out",     size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Admin account reaches the cloud console through the same residential relay",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "MGT-WS-055", user: "l.okonkwo" },
        attack: "T1078",     technique: "Valid Accounts",                                          weight: 1, direction: "in",      size: "small"  },
    ] },
  { id: "serpent", name: "JADE SERPENT", style: "Identity-driven access broker", accent: "#5CC77E", icon: Network,
    blurb: "Talks its way in rather than hacks its way in. Impersonates IT, burns through MFA, then moves fast once inside.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Initial Access" }, { key: "creds", label: "Credential Harvesting" },
      { key: "lateral", label: "Lateral Movement" }, { key: "domain", label: "Domain Admin Compromise" }, { key: "takeover", label: "Network Takeover" },
    ],
    endgame: {
      label: "DOMAIN COMPROMISE — FULL NETWORK TAKEOVER",
      headline: (n) => `${n} ACHIEVES DOMAIN ADMIN — NETWORK CONTROL LOST END TO END`,
      description: "A single convincing phone call to the helpdesk was all it took to get a password reset. From there, credentials and trust did the rest — every machine on the network is now a foothold.",
    },
    malPool: [
      { proto: "RDP",   port: 3389, note: "Account authenticating minutes after an unverified helpdesk password reset",
        obs: "Inbound RDP authentication",
        violation: { order: "so_rdp_jump",    srcHost: "randomExternal", dstHost: "JUMP01",        user: "l.okonkwo" },
        attack: "T1078",     technique: "Valid Accounts",                                                    weight: 3, direction: "in",      size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Repeated MFA push prompts — fatigue attempt against a compromised identity",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,             srcHost: "randomExternal", dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1621",     technique: "Multi-Factor Authentication Request Generation",                    weight: 3, direction: "in",      size: "tiny"   },
      { proto: "SMB",   port: 445,  note: "PsExec-style remote service execution",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "FIN-WS-031",     dstHost: "DC01",        user: "j.harris"  },
        attack: "T1569.002", technique: "System Services: Service Execution",                                weight: 2, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Pass-the-hash attempt against a domain controller",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",    srcHost: "HR-WS-112",      dstHost: "DC01",        user: "r.patel"   },
        attack: "T1550.002", technique: "Use Alternate Authentication Material: Pass the Hash",              weight: 1, direction: "lateral", size: "small"  },
      { proto: "SMB",   port: 445,  note: "NTDS.dit pulled from a domain controller for offline cracking",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "IT-WS-007",      dstHost: "DC01",        user: "m.chen"    },
        attack: "T1003.003", technique: "OS Credential Dumping: NTDS",                                     weight: 2, direction: "lateral", size: "large"  },
      { proto: "HTTPS", port: 443,  note: "Remote monitoring/management tool installed outside change control",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055",   dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1219",     technique: "Remote Access Tools",                                           weight: 2, direction: "out",     size: "medium" },
      { proto: "HTTPS", port: 443,  note: "SSO session abused to pivot from a trusted third party",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,             srcHost: "randomExternal", dstHost: "FS01",        user: "svc_deploy" },
        attack: "T1199",     technique: "Trusted Relationship",                                             weight: 2, direction: "in",      size: "small"  },
      { proto: "HTTPS", port: 443,  note: "New MFA device registered on an account minutes after a support call",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",    dstHost: "randomExternal", user: "r.patel"   },
        attack: "T1098.005", technique: "Account Manipulation: Device Registration",         weight: 2, direction: "out",     size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Cloud admin console accessed from an unfamiliar geography",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: "so_ext_approved", srcHost: "randomExternal", dstHost: "MGT-WS-055", user: "l.okonkwo" },
        attack: "T1078.004", technique: "Valid Accounts: Cloud Accounts",                                  weight: 2, direction: "in",      size: "small"  },
      { proto: "HTTPS", port: 443,  note: "New secret key added to an existing cloud service account, unrelated to any change ticket",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",    dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1098.001", technique: "Account Manipulation: Additional Cloud Credentials",               weight: 2, direction: "out",     size: "tiny"   },
      { proto: "SMB",   port: 445,  note: "Plaintext credentials pulled from a config file on a file share",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "FIN-WS-031",     dstHost: "FS01",        user: "j.harris"  },
        attack: "T1552.001", technique: "Unsecured Credentials: Credentials In Files",                      weight: 2, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Systematic enumeration of domain accounts shortly after the helpdesk reset",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",    srcHost: "HR-WS-112",      dstHost: "DC01",        user: "r.patel"   },
        attack: "T1087.002", technique: "Account Discovery: Domain Account",                               weight: 1, direction: "lateral", size: "small"  },
    ] },
  { id: "fox", name: "VELVET FOX", style: "Financial fraud / BEC", accent: "#E0C24F", icon: Wallet,
    blurb: "After the money, not the crown jewels. Targets finance-team job titles specifically, then abuses trust in approval workflows.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Account Compromise" }, { key: "trust", label: "Trust Exploitation" },
      { key: "prep", label: "Transfer Prepared" }, { key: "init", label: "Fraudulent Transfer Initiated" }, { key: "gone", label: "Funds Moved Offshore" },
    ],
    endgame: {
      label: "FINANCIAL FRAUD — FUNDS LOST",
      headline: (n) => `${n} SCORES A FRAUDULENT WIRE TRANSFER — FUNDS ALREADY OFFSHORE`,
      description: "A convincing impersonation and a compromised approval chain get a transfer signed off before finance ever double-checks. The window to claw it back closes fast.",
    },
    malPool: [
      { proto: "SMTP",  port: 25,   note: "Look-alike domain invoice-fraud email",
        obs: "Inbound SMTP message",
        violation: { order: "so_smtp_relay",  srcHost: "randomExternal", dstHost: "FIN-WS-031", user: "j.harris" },
        attack: "T1566.002", technique: "Phishing: Spearphishing Link",                    weight: 3, direction: "in",      size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Stolen OAuth token replayed from an unfamiliar device",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,             srcHost: "randomExternal", dstHost: "PAY01",       user: "j.harris" },
        attack: "T1550.001",     technique: "Use Alternate Authentication Material: Application Access Token",                weight: 2, direction: "in",      size: "small"  },
      { proto: "RDP",   port: 3389, note: "Valid finance-team credentials used outside working hours",
        obs: "Inbound RDP authentication",
        violation: { order: "so_rdp_jump",    srcHost: "randomExternal", dstHost: "JUMP01", user: "j.harris" },
        attack: "T1078",     technique: "Valid Accounts",                                weight: 2, direction: "in",      size: "small"  },
      { proto: "HTTPS", port: 8443, note: "Credential-stuffing burst against the payment portal API",
        obs: "HTTPS session on port 8443",
        violation: { order: "so_no_8443",     srcHost: "randomExternal", dstHost: "PAY01",       user: "j.harris" },
        attack: "T1110.004", technique: "Brute Force: Credential Stuffing",                weight: 3, direction: "in",      size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Newly-added mail-forwarding rule quietly exfiltrating invoices",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_fin_ext",     srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1114.003", technique: "Email Collection: Email Forwarding Rule",         weight: 2, direction: "out",     size: "medium" },
      { proto: "SMTP",  port: 25,   note: "CEO-impersonation wire-transfer request",
        obs: "Inbound SMTP message",
        violation: { order: "so_smtp_relay",  srcHost: "randomExternal", dstHost: "FIN-WS-031", user: "j.harris" },
        attack: "T1684.001",     technique: "Social Engineering: Impersonation",                                 weight: 2, direction: "in",      size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Mshta executing a script dropped by a weaponised finance document",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_fin_ext",     srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1218.005", technique: "System Binary Proxy Execution: Mshta",           weight: 2, direction: "out",     size: "small"  },
      { proto: "SMTP",  port: 25,   note: "Finance staffer opened an invoice attachment with a hidden macro",
        obs: "Inbound SMTP message",
        violation: { order: "so_smtp_relay",  srcHost: "randomExternal", dstHost: "FIN-WS-031", user: "j.harris" },
        attack: "T1204.002", technique: "User Execution: Malicious File",                 weight: 2, direction: "in",      size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Screen-capture utility beaconing from a finance workstation",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_fin_ext",     srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1113",     technique: "Screen Capture",                                weight: 1, direction: "out",     size: "small"  },
      { proto: "SMTP",  port: 25,   note: "Look-alike invoice delivered through a bulk-mail relay to bypass domain filters",
        obs: "Inbound SMTP message",
        violation: { order: "so_smtp_relay",  srcHost: "randomExternal", dstHost: "FIN-WS-031", user: "j.harris" },
        attack: "T1566.003", technique: "Phishing: Spearphishing via Service",             weight: 1, direction: "in",      size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Finance-team accounts enumerated via a compromised admin portal — mapping targets for BEC",
        obs: "HTTPS session between internal hosts",
        violation: { order: null,             srcHost: "FIN-WS-031",     dstHost: "MGT-WS-055",  user: "j.harris" },
        attack: "T1087.003", technique: "Account Discovery: Email Account",              weight: 1, direction: "lateral", size: "small"  },
      { proto: "SMTP",  port: 25,   note: "A vendor's real mailbox, compromised and used to send the fraudulent invoice",
        obs: "Inbound SMTP message",
        violation: { order: "so_smtp_relay",  srcHost: "randomExternal", dstHost: "FIN-WS-031", user: "j.harris" },
        attack: "T1586.002", technique: "Compromise Accounts: Email Accounts",            weight: 2, direction: "in",      size: "tiny"   },
      { proto: "SMTP",  port: 587,  note: "Authenticated mail sent from a finance workstation directly, bypassing the approved relay",
        obs: "Outbound SMTP submission on port 587",
        violation: { order: "so_smtp_relay", srcHost: "FIN-WS-031",    dstHost: "randomExternal", user: "j.harris" },
        attack: "T1048.002", technique: "Exfiltration Over Alternative Protocol: Exfiltration Over Asymmetric Encrypted Non-C2 Protocol", weight: 2, direction: "out",     size: "small"  },
    ] },
  { id: "wolf", name: "OBSIDIAN WOLF", style: "Ransomware precursor / staging", accent: "#E85D5D", icon: Skull,
    blurb: "Fast and greedy. Brute-forces in, then stages large transfers before the grab.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Initial Access" }, { key: "c2", label: "C2 Established" },
      { key: "lateral", label: "Lateral Movement" }, { key: "sabotage", label: "Backup Sabotage" }, { key: "detonate", label: "Ransomware Deployment" },
    ],
    endgame: {
      label: "RANSOMWARE — FILES ENCRYPTED",
      headline: (n) => `${n} DETONATES RANSOMWARE NETWORK-WIDE — BACKUPS ALREADY GONE`,
      description: "Backups were deleted before the encryptor ever ran. Every workstation boots to a ransom note, and there's no clean restore path left standing.",
    },
    malPool: [
      { proto: "DNS",   port: 53,   note: "TXT-record beacon to a newly-registered domain",
        obs: "DNS name resolution request",
        violation: { order: "so_dns_resolver", srcHost: "IT-WS-007",  dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1071.004", technique: "Application Layer Protocol: DNS",                                         weight: 3, direction: "out",     size: "tiny"   },
      { proto: "DNS",   port: 53,   note: "Query pattern consistent with a domain generation algorithm",
        obs: "DNS name resolution request",
        violation: { order: "so_dns_resolver", srcHost: "MGT-WS-055", dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1568.002", technique: "Dynamic Resolution: Domain Generation Algorithms",                        weight: 2, direction: "out",     size: "tiny"   },
      { proto: "RDP",   port: 3389, note: "Brute-force attempts against an internet-exposed RDP host",
        obs: "Inbound RDP authentication",
        violation: { order: "so_rdp_jump",    srcHost: "randomExternal", dstHost: "JUMP01",  user: null },
        attack: "T1110.001", technique: "Brute Force: Password Guessing",                                                        weight: 3, direction: "in",      size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Cobalt Strike-pattern beacon, high jitter",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055",   dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1071.001", technique: "Application Layer Protocol: Web Protocols",                                           weight: 2, direction: "out",     size: "small"  },
      { proto: "FTP",   port: 21,   note: "Large staged transfer to an unfamiliar host ahead of encryption",
        obs: "Outbound FTP transfer to an external address",
        violation: { order: "so_ftp_vendor",  srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1048.003", technique: "Exfiltration Over Alternative Protocol: Exfiltration Over Unencrypted Non-C2 Protocol", weight: 3, direction: "out",     size: "large"  },
      { proto: "SSH",   port: 22,   note: "Outbound SSH tunnel from a server subnet",
        obs: "Outbound SSH session to an external address",
        violation: { order: "so_backup_svc",  srcHost: "BKP01",         dstHost: "randomExternal", user: "svc_backup" },
        attack: "T1572",     technique: "Protocol Tunneling",                                                                   weight: 2, direction: "out",     size: "medium" },
      { proto: "HTTPS", port: 443,  note: "Endpoint security tooling being disabled mid-session",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",    dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1685", technique: "Disable or Modify Tools",                                            weight: 2, direction: "out",     size: "small"  },
      { proto: "SMB",   port: 445,  note: "Volume shadow copy deletion attempt",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "IT-WS-007",     dstHost: "BKP01",        user: "m.chen"    },
        attack: "T1490",     technique: "Inhibit System Recovery",                                                              weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "RDP",   port: 3389, note: "Lateral movement toward backup infrastructure",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",    srcHost: "IT-WS-007",     dstHost: "BKP01",        user: "m.chen"    },
        attack: "T1021.001", technique: "Remote Services: Remote Desktop Protocol",                                                                weight: 2, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Packed loader evading static signature checks on the endpoint",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055",   dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1027",     technique: "Obfuscated Files or Information",                                                     weight: 1, direction: "out",     size: "medium" },
      { proto: "SMB",   port: 445,  note: "Dropped tooling deleted from disk immediately after use",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "IT-WS-007",     dstHost: "FS01",         user: "m.chen"    },
        attack: "T1070.004", technique: "Indicator Removal: File Deletion",                                                    weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Second-stage payload pulled down from adversary infrastructure",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",    dstHost: "randomExternal", user: "r.patel"   },
        attack: "T1105",     technique: "Ingress Tool Transfer",                                                               weight: 2, direction: "out",     size: "medium" },
      { proto: "SMTP",  port: 25,   note: "Weaponised attachment opened by a user, kicking off the initial foothold",
        obs: "Inbound SMTP message",
        violation: { order: "so_smtp_relay",  srcHost: "randomExternal", dstHost: "HR-WS-112",   user: "r.patel"   },
        attack: "T1204.002", technique: "User Execution: Malicious File",                                                     weight: 2, direction: "in",      size: "small"  },
    ] },
  { id: "magpie", name: "SILENT MAGPIE", style: "Slow-drip data theft", accent: "#9C6ADE", icon: Target,
    blurb: "Never in a hurry. Bleeds small amounts of data out through channels that look routine.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Foothold Established" }, { key: "stage", label: "Data Staging" },
      { key: "drip", label: "Slow Exfiltration" }, { key: "complete", label: "Dataset Complete" }, { key: "sold", label: "Data Sold / Leaked" },
    ],
    endgame: {
      label: "DATA THEFT — DATASET LEAKED",
      headline: (n) => `MONTHS OF ${n} DRIP-FEED THEFT SURFACE AS A DATASET FOR SALE`,
      description: "Nothing that left the network looked big enough to trigger an alert on its own. Stitched together, it's now a complete dataset on a broker's marketplace.",
    },
    malPool: [
      { proto: "HTTPS", port: 443,  note: "Low, regular check-ins to a home broadband router that's relaying for someone else",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1090.002", technique: "Proxy: External Proxy",            direction: "out",     weight: 1, size: "tiny"  },
      { proto: "HTTPS", port: 443,  note: "Admin account reaches the cloud console through the same residential relay",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "MGT-WS-055", user: "l.okonkwo" },
        attack: "T1078",     technique: "Valid Accounts",                   direction: "in",      weight: 1, size: "small" },
      { proto: "SMB",   port: 445,  note: "Domain controller database copied from a shadow-copy snapshot",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1003.003", technique: "OS Credential Dumping: NTDS",                                     weight: 1, direction: "lateral", size: "large"  },
      { proto: "SMB",   port: 445,  note: "Remote command run on a file server over WMI, no service installed",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "IT-WS-007",      dstHost: "FS01",        user: "m.chen"    },
        attack: "T1047",     technique: "Windows Management Instrumentation",                              weight: 1, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Admin session on a domain controller, then a handful of event-log entries cleared",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",   srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1685.005", technique: "Disable or Modify Tools: Clear Windows Event Logs",              weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443, note: "Unsanctioned personal cloud-storage sync from a finance host",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_fin_ext",      srcHost: "FIN-WS-031",    dstHost: "randomExternal", user: "j.harris"  },
        attack: "T1567.002", technique: "Exfiltration Over Web Service: Exfiltration to Cloud Storage",                                                        weight: 3, direction: "out",     size: "medium" },
      { proto: "FTP",   port: 21,  note: "Slow, low-volume transfer to a personal cloud endpoint",
        obs: "Outbound FTP transfer to an external address",
        violation: { order: "so_ftp_vendor",   srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1048.003", technique: "Exfiltration Over Alternative Protocol: Exfiltration Over Unencrypted Non-C2 Protocol", weight: 2, direction: "out",     size: "small"  },
      { proto: "DNS",   port: 53,  note: "Exfil-over-DNS query pattern to an attacker-controlled domain",
        obs: "DNS name resolution request",
        violation: { order: "so_dns_resolver", srcHost: "MGT-WS-055",    dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1048.003", technique: "Exfiltration Over Alternative Protocol: Exfiltration Over Unencrypted Non-C2 Protocol", weight: 2, direction: "out",     size: "tiny"   },
      { proto: "HTTPS", port: 443, note: "Webmail attachment burst outside business hours",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",     dstHost: "randomExternal", user: "r.patel"   },
        attack: "T1567", technique: "Exfiltration Over Web Service",                                             weight: 2, direction: "out",     size: "medium" },
      { proto: "HTTPS", port: 443, note: "Archive utility compressing a large file set before transfer",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1560.001", technique: "Archive Collected Data: Archive via Utility",                                           weight: 2, direction: "out",     size: "large"  },
      { proto: "SMB",   port: 445, note: "File-share access well outside the account's normal role",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "HR-WS-112",     dstHost: "FS01",           user: "r.patel"   },
        attack: "T1083",     technique: "File and Directory Discovery",                                                           weight: 2, direction: "lateral", size: "medium" },
      { proto: "DNS",   port: 53,  note: "DNS queries to an attacker-controlled subdomain registered days before the campaign",
        obs: "DNS name resolution request",
        violation: { order: "so_dns_resolver", srcHost: "FIN-WS-031",    dstHost: "randomExternal", user: "j.harris"  },
        attack: "T1071.004", technique: "Application Layer Protocol: DNS",                                                     weight: 1, direction: "out",     size: "tiny"   },
      { proto: "SMB",   port: 445, note: "Collected files quietly relocated to a single internal host before the real transfer starts",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "MGT-WS-055",    dstHost: "FS01",           user: "l.okonkwo" },
        attack: "T1074.002", technique: "Data Staged: Remote Data Staging",                                                     weight: 2, direction: "lateral", size: "large"  },
      { proto: "HTTPS", port: 443, note: "Ticketing system database queried far beyond normal usage patterns",
        obs: "HTTPS session between internal hosts",
        violation: { order: null,              srcHost: "HR-WS-112",     dstHost: "MGT-WS-055",    user: "r.patel"   },
        attack: "T1213",     technique: "Data from Information Repositories",                                                     weight: 2, direction: "lateral", size: "medium" },
      { proto: "SMB",   port: 445, note: "Scripted sweep pulling files matching set criteria across multiple hosts",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "IT-WS-007",     dstHost: "FS01",           user: "m.chen"    },
        attack: "T1119",     technique: "Automated Collection",                                                                   weight: 1, direction: "lateral", size: "large"  },
      { proto: "SMB",   port: 445, note: "Sustained access to a network share well outside this account's normal working hours",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "FIN-WS-031",    dstHost: "FS01",           user: "j.harris"  },
        attack: "T1039",     technique: "Data from Network Shared Drive",                                                         weight: 2, direction: "lateral", size: "large"  },
      { proto: "VPN",   port: 1194, note: "Valid account signs in through the VPN appliance from a residential router address",
        obs: "Inbound VPN authentication",
        violation: { order: null,            srcHost: "randomExternal", dstHost: "VPN-GW01",       user: "r.patel" },
        attack: "T1133",     technique: "External Remote Services",                                weight: 1, direction: "in",      size: "small"  },
      { proto: "RDP",   port: 3389, note: "Admin RDP relayed through a port proxy set up with built-in tools on a workstation",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",    srcHost: "HR-WS-112",      dstHost: "DC01",        user: "r.patel"   },
        attack: "T1090.001", technique: "Proxy: Internal Proxy",                                   weight: 1, direction: "lateral", size: "small"  },
    ] },
  { id: "gale", name: "IRON GALE", style: "Infrastructure sabotage", accent: "#4FA8E0", icon: Flame,
    blurb: "Goes after the plumbing. Targets network gear and public-facing infrastructure directly.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Device Compromise" }, { key: "tamper", label: "Config Tampering" },
      { key: "spread", label: "Spread to Core Gear" }, { key: "degrade", label: "Service Degradation" }, { key: "outage", label: "Service Outage" },
    ],
    endgame: {
      label: "SABOTAGE — SERVICE DOWN",
      headline: (n) => `${n} TAKES CORE INFRASTRUCTURE OFFLINE — OUTAGE NOW PUBLIC`,
      description: "Tampered configs on core network gear cascade into a full outage. This isn't a quiet incident anymore — customers noticed before the board did.",
    },
    malPool: [
      { proto: "SNMP",  port: 161, note: "Unauthorised SNMP pull of a core switch's configuration",
        obs: "SNMP query to an internal device",
        violation: { order: null,            srcHost: "IT-WS-007",     dstHost: "CORE-SW01",      user: "m.chen"    },
        attack: "T1602.001", technique: "Data from Configuration Repository: SNMP (MIB Dump)", weight: 3, direction: "lateral", size: "tiny"   },
      { proto: "SSH",   port: 22,  note: "Config-altering SSH session against a core network device outside the change window",
        obs: "SSH session between internal hosts",
        violation: { order: null,            srcHost: "MGT-WS-055",    dstHost: "CORE-SW01",      user: "svc_deploy" },
        attack: "T1599",     technique: "Network Boundary Bridging",                        weight: 2, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443, note: "Automated vulnerability-scanning burst against a public web portal",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "PAY01",          user: null },
        attack: "T1595.002", technique: "Active Scanning: Vulnerability Scanning",          weight: 3, direction: "in",      size: "small"  },
      { proto: "NTP",   port: 123, note: "Anomalous high-volume NTP traffic, reflection-amplification pattern",
        obs: "Inbound NTP traffic from external addresses",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "DC01",           user: null },
        attack: "T1498.002", technique: "Network Denial of Service: Reflection Amplification", weight: 2, direction: "in",  size: "large"  },
      { proto: "HTTPS", port: 443, note: "Exploit attempt against a known unpatched CVE on the portal",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "PAY01",          user: null },
        attack: "T1190",     technique: "Exploit Public-Facing Application",                weight: 2, direction: "in",      size: "small"  },
      { proto: "SSH",   port: 22,  note: "Firmware image pushed to a network device outside the change window",
        obs: "SSH session between internal hosts",
        violation: { order: null,            srcHost: "IT-WS-007",     dstHost: "CORE-SW01",      user: "m.chen"    },
        attack: "T1601.001", technique: "Modify System Image: Patch System Image",           weight: 1, direction: "lateral", size: "medium" },
      { proto: "SNMP",  port: 161, note: "Device reboot command issued outside the change window",
        obs: "SNMP query to an internal device",
        violation: { order: null,            srcHost: "MGT-WS-055",    dstHost: "CORE-SW01",      user: "l.okonkwo" },
        attack: "T1529",     technique: "System Shutdown/Reboot",                           weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443, note: "High-volume traffic aimed directly at saturating the customer-facing portal",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "PAY01",          user: null },
        attack: "T1498.001", technique: "Network Denial of Service: Direct Network Flood",  weight: 2, direction: "in",      size: "large"  },
      { proto: "HTTPS", port: 443, note: "Resource-exhaustion pattern taking down a single application server",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "PAY01",          user: "m.chen"    },
        attack: "T1499.001", technique: "Endpoint Denial of Service: OS Exhaustion Flood",  weight: 1, direction: "in",      size: "large"  },
      { proto: "HTTPS", port: 443, note: "Command traffic routed through a legitimate cloud hosting provider to blend into allow-listed egress",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1102",     technique: "Web Service",                                      weight: 1, direction: "out",     size: "small"  },
      { proto: "SSH",   port: 22,  note: "Systematic port sweep against internal network infrastructure",
        obs: "SSH session between internal hosts",
        violation: { order: null,            srcHost: "IT-WS-007",     dstHost: "DC01",           user: "m.chen"    },
        attack: "T1046",     technique: "Network Service Discovery",                        weight: 2, direction: "lateral", size: "small"  },
    ] },
  { id: "quorum", name: "GHOST QUORUM", style: "Adaptive AI-driven intrusion", accent: "#C24FE0", icon: Bot, agentAI: true,
    blurb: "Uses almost nothing you'd call malware — just stolen accounts and your own admin tools, blended into normal traffic. Learns your rules, mimics your allow-list, and isn't above asking nicely.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Initial Access" }, { key: "adapt", label: "Adaptive C2" },
      { key: "lateral", label: "Lateral Movement" }, { key: "evade", label: "Rule Evasion" }, { key: "silent", label: "Silent Takeover" },
    ],
    endgame: {
      label: "SILENT TAKEOVER — ADAPTIVE COMPROMISE",
      headline: (n) => `${n} ACHIEVES SILENT, FULL-NETWORK COMPROMISE — NO SINGLE RULE STOPPED IT`,
      description: "Unlike the others, this one didn't blunder through a single blocked port — it routed around every rule you wrote. Nothing looks obviously broken. That's the problem.",
    },
    malPool: [
      { proto: "RDP",   port: 3389, note: "Admin RDP relayed through a port proxy set up with built-in tools on a workstation",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",     srcHost: "MGT-WS-055",     dstHost: "DC01",       user: "l.okonkwo" },
        attack: "T1090.001", technique: "Proxy: Internal Proxy",            direction: "lateral", weight: 1, size: "small" },
      { proto: "HTTPS", port: 443,  note: "Low, regular check-ins to a home broadband router that's relaying for someone else",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1090.002", technique: "Proxy: External Proxy",            direction: "out",     weight: 1, size: "tiny"  },
      { proto: "HTTPS", port: 443,  note: "Admin account reaches the cloud console through the same residential relay",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "MGT-WS-055", user: "l.okonkwo" },
        attack: "T1078",     technique: "Valid Accounts",                   direction: "in",      weight: 1, size: "small" },
      { proto: "SMB",   port: 445,  note: "Domain controller database copied from a shadow-copy snapshot",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1003.003", technique: "OS Credential Dumping: NTDS",                                     weight: 1, direction: "lateral", size: "large"  },
      { proto: "SMB",   port: 445,  note: "Remote command run on a file server over WMI, no service installed",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "IT-WS-007",      dstHost: "FS01",        user: "m.chen"    },
        attack: "T1047",     technique: "Windows Management Instrumentation",                              weight: 1, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Admin session on a domain controller, then a handful of event-log entries cleared",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",   srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1685.005", technique: "Disable or Modify Tools: Clear Windows Event Logs",              weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Beacon deliberately mimicking your own allow-listed traffic",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1001.003", technique: "Data Obfuscation: Protocol or Service Impersonation",             weight: 3, direction: "out",     size: "small"  },
      { proto: "DNS",   port: 53,   note: "Fast-flux domain rotation, one step ahead of your last block",
        obs: "DNS name resolution request",
        violation: { order: "so_dns_resolver", srcHost: "MGT-WS-055",    dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1568.001", technique: "Dynamic Resolution: Fast Flux DNS",                        weight: 2, direction: "out",     size: "tiny"   },
      { proto: "RDP",   port: 3389, note: "Replayed credentials via a previously-flagged internal host",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",     srcHost: "HR-WS-112",     dstHost: "DC01",           user: "r.patel"   },
        attack: "T1550.002", technique: "Use Alternate Authentication Material: Pass the Hash",      weight: 2, direction: "lateral", size: "small"  },
      { proto: "SMB",   port: 445,  note: "Lateral movement disguised as scheduled maintenance",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "IT-WS-007",     dstHost: "DC01",           user: "m.chen"    },
        attack: "T1021.002", technique: "Remote Services: SMB/Windows Admin Shares",               weight: 2, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Traffic routed through a chain of proxies to obscure origin",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",     dstHost: "randomExternal", user: "r.patel"   },
        attack: "T1090.003", technique: "Proxy: Multi-hop Proxy",                                  weight: 2, direction: "out",     size: "small"  },
      { proto: "SMB",   port: 445,  note: "New admin account created to blend in with IT staff",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "IT-WS-007",     dstHost: "DC01",           user: "m.chen"    },
        attack: "T1136.002", technique: "Create Account: Domain Account",                          weight: 2, direction: "lateral", size: "tiny"   },
      { proto: "RDP",   port: 3389, note: "Living-off-the-land tooling only — no custom malware dropped",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",     srcHost: "MGT-WS-055",    dstHost: "FS01",           user: "l.okonkwo" },
        attack: "T1218",     technique: "System Binary Proxy Execution",                           weight: 1, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Event logs wiped clean immediately after a suspicious session ends",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1685.005", technique: "Disable or Modify Tools: Clear Windows Event Logs",              weight: 2, direction: "out",     size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Payload encoded to slip past signature-based detection",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055",    dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1027",     technique: "Obfuscated Files or Information",                          weight: 1, direction: "out",     size: "medium" },
      { proto: "RDP",   port: 3389, note: "Code injected into a trusted running process rather than dropped as a new one",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",     srcHost: "IT-WS-007",     dstHost: "HR-WS-112",      user: "m.chen"    },
        attack: "T1055",     technique: "Process Injection",                                       weight: 2, direction: "lateral", size: "small"  },
      { proto: "SMB",   port: 445,  note: "Registry keys altered to disable a security control without anyone touching a config file",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "IT-WS-007",     dstHost: "DC01",           user: "m.chen"    },
        attack: "T1112",     technique: "Modify Registry",                                         weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "SMB",   port: 445,  note: "Payload staged in a hidden directory nobody browses to",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "IT-WS-007",     dstHost: "FS01",           user: "m.chen"    },
        attack: "T1564.001", technique: "Hide Artifacts: Hidden Files and Directories",             weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "SSH",   port: 22,   note: "Deliberate, low-and-slow port sweep timed to slip under alert thresholds",
        obs: "SSH session between internal hosts",
        violation: { order: "so_ssh_core", srcHost: "IT-WS-007",     dstHost: "BKP01",          user: "m.chen"    },
        attack: "T1046",     technique: "Network Service Discovery",                               weight: 1, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Local account used instead of a domain one — invisible to identity-based detections",
        obs: "Inbound RDP authentication",
        violation: { order: "so_rdp_jump",     srcHost: "randomExternal", dstHost: "JUMP01",    user: "m.chen"    },
        attack: "T1078.003", technique: "Valid Accounts: Local Accounts",                          weight: 2, direction: "in",      size: "small"  },
      { proto: "SMB",   port: 445,  note: "Config file harvested for credentials rather than touching LSASS at all",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "MGT-WS-055",    dstHost: "FS01",           user: "l.okonkwo" },
        attack: "T1552.001", technique: "Unsecured Credentials: Credentials In Files",             weight: 2, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Automated sweep pulling files matching set criteria — nothing manual, nothing slow",
        obs: "HTTPS session between internal hosts",
        violation: { order: null,              srcHost: "FIN-WS-031",    dstHost: "MGT-WS-055",    user: "j.harris"  },
        attack: "T1119",     technique: "Automated Collection",                                    weight: 1, direction: "lateral", size: "large"  },
      { proto: "VPN",   port: 1194, note: "VPN authentication from an unregistered device using valid enterprise credentials",
        obs: "Inbound VPN authentication",
        violation: { order: null,            srcHost: "randomExternal", dstHost: "VPN-GW01",       user: "l.okonkwo" },
        attack: "T1078",     technique: "Valid Accounts",                                          weight: 2, direction: "in",      size: "small"  },
      { proto: "VPN",   port: 1194, note: "Valid account signs in through the VPN appliance from a residential router address",
        obs: "Inbound VPN authentication",
        violation: { order: null,            srcHost: "randomExternal", dstHost: "VPN-GW01",       user: "l.okonkwo" },
        attack: "T1133",     technique: "External Remote Services",                                weight: 1, direction: "in",      size: "small"  },
    ] },
  { id: "onyx", name: "ONYX REQUIEM", style: "Double-extortion ransomware", accent: "#D64545", icon: Lock,
    blurb: "State-directed and unhurried about the ransom note. Steals everything worth stealing first, then burns the backups so there's no clean way back.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Initial Access" }, { key: "creds", label: "Credential Dumping" },
      { key: "sabotage", label: "Recovery Sabotage" }, { key: "exfil", label: "Pre-Encryption Exfil" }, { key: "detonate", label: "Encryption Deployed" },
    ],
    endgame: {
      label: "DOUBLE EXTORTION — ENCRYPTED AND STOLEN",
      headline: (n) => `${n} ENCRYPTS THE NETWORK AND LEAKS A SAMPLE — DUAL RANSOM DEMAND ISSUED`,
      description: "Backups were dead before the encryptor ever ran, and a chunk of the stolen data is already posted as proof. There's no restore-and-move-on option left — this is a negotiation now.",
    },
    malPool: [
      { proto: "RDP",   port: 3389, note: "Domain admin credentials reused from an old breach — first sign-in on this account in months",
        obs: "Inbound RDP authentication",
        violation: { order: "so_rdp_jump",     srcHost: "randomExternal", dstHost: "JUMP01",           user: "l.okonkwo" },
        attack: "T1078.002", technique: "Valid Accounts: Domain Accounts",                               weight: 3, direction: "in",      size: "small"  },
      { proto: "SMB",   port: 445,  note: "LSASS memory access consistent with credential-dumping tooling",
        obs: "SMB session between internal hosts",
        violation: { order: null,            srcHost: "IT-WS-007",     dstHost: "DC01",           user: "m.chen"    },
        attack: "T1003.001", technique: "OS Credential Dumping: LSASS Memory",                          weight: 2, direction: "lateral", size: "small"  },
      { proto: "SMB",   port: 445,  note: "Shadow copies and backup catalogue deletion attempt",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "IT-WS-007",     dstHost: "BKP01",          user: "m.chen"    },
        attack: "T1490",     technique: "Inhibit System Recovery",                                       weight: 2, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Backup and security-agent services halted across multiple hosts within minutes",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",     dstHost: "randomExternal", user: "m.chen"    },
        attack: "T1489",     technique: "Service Stop",                                                  weight: 2, direction: "out",     size: "small"  },
      { proto: "SMB",   port: 445,  note: "Low-level disk-wipe utility staged on a domain controller",
        obs: "SMB session between internal hosts",
        violation: { order: null,            srcHost: "IT-WS-007",     dstHost: "DC01",           user: "m.chen"    },
        attack: "T1561.001", technique: "Disk Wipe: Disk Content Wipe",                                  weight: 1, direction: "lateral", size: "medium" },
      { proto: "SMB",   port: 445,  note: "Mass file-rename pattern sweeping a file server, consistent with encryption in progress",
        obs: "SMB session between internal hosts",
        violation: { order: null,              srcHost: "IT-WS-007",     dstHost: "FS01",           user: "m.chen"    },
        attack: "T1486",     technique: "Data Encrypted for Impact",                                     weight: 3, direction: "lateral", size: "large",  critical: true },
      { proto: "HTTPS", port: 443,  note: "Terabyte-scale staged transfer to a personal cloud bucket ahead of the encryption event",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_backup_svc",   srcHost: "BKP01",         dstHost: "randomExternal", user: "svc_backup" },
        attack: "T1567.002", technique: "Exfiltration Over Web Service: Exfiltration to Cloud Storage",                               weight: 2, direction: "out",     size: "huge"   },
      { proto: "SMB",   port: 445,  note: "Multiple departments' file shares copied to a single staging host overnight",
        obs: "SMB session between internal hosts",
        violation: { order: "so_backup_svc",   srcHost: "FS01",          dstHost: "BKP01",          user: "svc_backup" },
        attack: "T1074.001", technique: "Data Staged: Local Data Staging",                               weight: 2, direction: "lateral", size: "large"  },
      { proto: "HTTPS", port: 443,  note: "Packed binary evades static signature checks on the endpoint",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055",    dstHost: "randomExternal", user: "l.okonkwo" },
        attack: "T1027.002", technique: "Obfuscated Files or Information: Software Packing",             weight: 1, direction: "out",     size: "medium" },
      { proto: "RDP",   port: 3389, note: "UAC bypass technique triggers a silent privilege escalation",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",     srcHost: "MGT-WS-055",    dstHost: "DC01",           user: "l.okonkwo" },
        attack: "T1548.002", technique: "Abuse Elevation Control Mechanism: Bypass User Account Control", weight: 1, direction: "lateral", size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Payload loaded directly into memory — nothing ever touches disk",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",     dstHost: "randomExternal", user: "r.patel"   },
        attack: "T1620",     technique: "Reflective Code Loading",                                       weight: 2, direction: "out",     size: "medium" },
    ] },
  { id: "lattice", name: "AMBER LATTICE", style: "Cloud identity & supply-chain espionage", accent: "#6C8CFF", icon: ShieldAlert,
    blurb: "Doesn't break in — gets trusted in. Abuses federation, tokens, and vendor relationships until the tenant itself can't tell friend from foe.",
    stages: [
      { key: "recon", label: "Recon" }, { key: "access", label: "Trusted Access" }, { key: "tokens", label: "Token Theft" },
      { key: "trust", label: "Forged Tokens" }, { key: "roles", label: "Cloud Privilege Grant" }, { key: "exfil", label: "Cross-Tenant Exfil" },
    ],
    endgame: {
      label: "CLOUD COMPROMISE — TENANT-WIDE ACCESS",
      headline: (n) => `${n} ESTABLISHES PERSISTENT CLOUD ACCESS — TOKEN-SIGNING KEY COMPROMISED`,
      description: "Nothing here ever looked like a break-in. A vendor relationship, a stolen token, a stolen signing key — and now the tenant can't distinguish a legitimate admin action from an adversary's.",
    },
    malPool: [
      { proto: "RDP",   port: 3389, note: "Admin RDP relayed through a port proxy set up with built-in tools on a workstation",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",     srcHost: "MGT-WS-055",     dstHost: "DC01",       user: "l.okonkwo" },
        attack: "T1090.001", technique: "Proxy: Internal Proxy",            direction: "lateral", weight: 1, size: "small" },
      { proto: "HTTPS", port: 443,  note: "Low, regular check-ins to a home broadband router that's relaying for someone else",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
        attack: "T1090.002", technique: "Proxy: External Proxy",            direction: "out",     weight: 1, size: "tiny"  },
      { proto: "HTTPS", port: 443,  note: "Admin account reaches the cloud console through the same residential relay",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "MGT-WS-055", user: "l.okonkwo" },
        attack: "T1078",     technique: "Valid Accounts",                   direction: "in",      weight: 1, size: "small" },
      { proto: "SMB",   port: 445,  note: "Domain controller database copied from a shadow-copy snapshot",
        obs: "SMB session between internal hosts",
        violation: { order: "so_smb_dc", srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1003.003", technique: "OS Credential Dumping: NTDS",                                     weight: 1, direction: "lateral", size: "large"  },
      { proto: "SMB",   port: 445,  note: "Remote command run on a file server over WMI, no service installed",
        obs: "SMB session between internal hosts",
        violation: { order: null,             srcHost: "IT-WS-007",      dstHost: "FS01",        user: "m.chen"    },
        attack: "T1047",     technique: "Windows Management Instrumentation",                              weight: 1, direction: "lateral", size: "small"  },
      { proto: "RDP",   port: 3389, note: "Admin session on a domain controller, then a handful of event-log entries cleared",
        obs: "Internal RDP session",
        violation: { order: "so_rdp_jump",   srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
        attack: "T1685.005", technique: "Disable or Modify Tools: Clear Windows Event Logs",              weight: 1, direction: "lateral", size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Malicious update pushed through a trusted vendor's software distribution channel",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: null,              srcHost: "IT-WS-007",     dstHost: "vendor-updates.ext", user: "svc_deploy" },
        attack: "T1195.002", technique: "Supply Chain Compromise: Compromise Software Supply Chain",             weight: 3, direction: "out",  size: "medium" },
      { proto: "HTTPS", port: 443,  note: "OAuth access token lifted from a compromised session, replayed against the mail API",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "FIN-WS-031",        user: "j.harris"   },
        attack: "T1550.001", technique: "Use Alternate Authentication Material: Application Access Token",                                     weight: 2, direction: "in",   size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Stolen application token calling the API directly — no interactive login at all",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "PAY01",              user: "svc_deploy" },
        attack: "T1550.001", technique: "Use Alternate Authentication Material: Application Access Token",      weight: 3, direction: "in",   size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Third-party MSP integration used as a pivot into the tenant",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "DC01",               user: "svc_deploy" },
        attack: "T1199",     technique: "Trusted Relationship",                                               weight: 2, direction: "in",   size: "medium" },
      { proto: "HTTPS", port: 8443, note: "Token-signing key lifted from a crash dump on an engineering host and sent out",
        obs: "HTTPS session on port 8443",
        violation: { order: "so_no_8443",      srcHost: "IT-WS-007",     dstHost: "randomExternal",     user: "m.chen"     },
        attack: "T1552.004", technique: "Unsecured Credentials: Private Keys",                                weight: 2, direction: "out",  size: "tiny"   },
      { proto: "HTTPS", port: 443,  note: "Compromised account granted an unusually privileged cloud role",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "MGT-WS-055",    dstHost: "randomExternal",     user: "l.okonkwo"  },
        attack: "T1098.003", technique: "Account Manipulation: Additional Cloud Roles",                        weight: 3, direction: "out",  size: "tiny",   critical: true },
      { proto: "HTTPS", port: 443,  note: "Mail API accepts an access token signed with the stolen key — a valid sign-in nobody ever made",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: null,              srcHost: "randomExternal", dstHost: "MGT-WS-055",        user: "l.okonkwo"  },
        attack: "T1606",     technique: "Forge Web Credentials",                                             weight: 2, direction: "in",   size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Cloud admin console accessed from an unfamiliar geography",
        obs: "Inbound HTTPS session from an external address",
        violation: { order: "so_ext_approved", srcHost: "randomExternal", dstHost: "MGT-WS-055",        user: "l.okonkwo"  },
        attack: "T1078.004", technique: "Valid Accounts: Cloud Accounts",                                    weight: 2, direction: "in",   size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Systematic enumeration of cloud group membership and role assignments",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "IT-WS-007",     dstHost: "randomExternal",     user: "m.chen"     },
        attack: "T1069.003", technique: "Permission Groups Discovery: Cloud Groups",                         weight: 1, direction: "out",  size: "small"  },
      { proto: "HTTPS", port: 443,  note: "Mailbox rule quietly forwarding a finance executive's inbox externally",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_fin_ext",      srcHost: "FIN-WS-031",    dstHost: "randomExternal",     user: "j.harris"   },
        attack: "T1114.003", technique: "Email Collection: Email Forwarding Rule",                          weight: 2, direction: "out",  size: "medium" },
      { proto: "HTTPS", port: 443,  note: "Bulk data pushed to a cloud account outside the organisation's tenant",
        obs: "Outbound HTTPS session to an external host",
        violation: { order: "so_ext_approved", srcHost: "HR-WS-112",     dstHost: "randomExternal",     user: "r.patel"    },
        attack: "T1537",     technique: "Transfer Data to Cloud Account",                                     weight: 2, direction: "out",  size: "large"  },
      { proto: "VPN",   port: 1194, note: "Valid account signs in through the VPN appliance from a residential router address",
        obs: "Inbound VPN authentication",
        violation: { order: null,            srcHost: "randomExternal", dstHost: "VPN-GW01",       user: "j.harris" },
        attack: "T1133",     technique: "External Remote Services",                                weight: 1, direction: "in",      size: "small"  },
    ] },
];

// ---------------------------------------------------------------------------
// Estate — named hosts, users, and external partners for this deployment.
// Fixed per codebase; seeded variation can be added later.
// ---------------------------------------------------------------------------
const ESTATE = {
  hosts: [
    { name: "DC01",       ip: "10.0.1.10",  role: "Domain Controller",   dept: "IT",      critical: true  },
    { name: "FS01",       ip: "10.0.1.20",  role: "File Server",         dept: "IT",      critical: false },
    { name: "BKP01",      ip: "10.0.1.30",  role: "Backup Server",       dept: "IT",      critical: true  },
    { name: "JUMP01",     ip: "10.0.1.40",  role: "Jump Host",           dept: "IT",      critical: false },
    { name: "PAY01",      ip: "10.0.2.10",  role: "Payment Server",      dept: "Finance", critical: true  },
    { name: "PRN01",      ip: "10.0.3.10",  role: "Print Server",        dept: "IT",      critical: false },
    { name: "HR-WS-112",  ip: "10.0.4.112", role: "HR Workstation",      dept: "HR",      critical: false },
    { name: "FIN-WS-031", ip: "10.0.4.31",  role: "Finance Workstation", dept: "Finance", critical: false },
    { name: "IT-WS-007",  ip: "10.0.5.7",   role: "IT Workstation",      dept: "IT",      critical: false },
    { name: "MGT-WS-055", ip: "10.0.4.55",  role: "Management WS",       dept: "Mgmt",    critical: false },
    { name: "VPN-GW01",   ip: "10.0.0.5",   role: "Edge VPN Gateway",    dept: "IT",      critical: false },
    { name: "CORE-SW01",  ip: "10.0.0.2",   role: "Core Switch",         dept: "IT",      critical: false },
  ],
  users: [
    { name: "j.harris",   dept: "Finance", service: false, normalStart: 8, normalEnd: 18 },
    { name: "m.chen",     dept: "IT",      service: false, normalStart: 7, normalEnd: 19 },
    { name: "r.patel",    dept: "HR",      service: false, normalStart: 9, normalEnd: 17 },
    { name: "l.okonkwo",  dept: "Mgmt",    service: false, normalStart: 8, normalEnd: 18 },
    { name: "svc_backup", dept: "IT",      service: true,  normalStart: 1, normalEnd:  3 },
    { name: "svc_deploy", dept: "IT",      service: true,  normalStart: 2, normalEnd:  4 },
  ],
  partners: [
    { name: "mail-relay.ext",     ip: "203.0.113.10", role: "Mail Relay"     },
    { name: "vendor-updates.ext", ip: "203.0.113.20", role: "Vendor Updates" },
    { name: "saas-crm.ext",       ip: "203.0.113.30", role: "SaaS CRM"       },
    { name: "mgd-svc.ext",        ip: "203.0.113.40", role: "Managed Services" },
    { name: "offsite-bkp.ext",    ip: "203.0.113.50", role: "Off-site Backup" },
  ],
};

// Standing Orders pool — 3–4 drawn each shift.  No runtime check() in STEP 1;
// violations are detected by the player, not the engine.
const STANDING_ORDERS_POOL = [
  { id: "so_dns_resolver", text: "DNS queries to internal resolver (DC01) only" },
  { id: "so_smtp_relay",   text: "All SMTP via mail-relay.ext only — inbound and outbound" },
  { id: "so_no_8443",      text: "Port 8443 not in active use on this network" },
  { id: "so_ext_approved", text: "Workstations: external connections only to approved partners" },
  { id: "so_rdp_jump",     text: "Admin RDP only from JUMP01" },
  { id: "so_backup_svc",   text: "svc_backup traffic 01:00–03:00 only from BKP01" },
  { id: "so_ftp_vendor",   text: "Outbound FTP only to vendor-updates.ext" },
  { id: "so_fin_ext",      text: "Finance hosts: external traffic only to saas-crm.ext" },
  // Added after the first three shifts: the probation lessons run on the original eight.
  { id: "so_snmp_jump",    text: "SNMP to network devices only from JUMP01", late: true },
  { id: "so_ssh_core",     text: "SSH to CORE-SW01, DC01 and BKP01 only from JUMP01", late: true },
  { id: "so_smb_dc",       text: "SMB to DC01 only from JUMP01", late: true },
];

// Change ticket templates. Each covers one Standing Order for a named time window.
// makeTicketCoveredEvent generates a benign match; makeNearMissEvent deviates one field.
const CHANGE_TICKET_POOL = [
  { descTemplate: (id) => `${id}: external vendor RDP to ★PAY01, 10:00–12:00`,
    violatesOrder: "so_rdp_jump",
    match: { proto: "RDP", port: 3389, srcHost: "randomExternal", dstHost: "PAY01", user: "m.chen", timeStart: 10, timeEnd: 12 },
    nearMiss: { field: "user", value: "j.harris" },
    obs: "Inbound RDP authentication", size: "small" },
  { descTemplate: (id) => `${id}: DNS re-route test — IT workstation, 09:00–10:00`,
    violatesOrder: "so_dns_resolver",
    match: { proto: "DNS", port: 53, srcHost: "IT-WS-007", dstHost: "randomExternal", user: "m.chen", timeStart: 9, timeEnd: 10 },
    nearMiss: { field: "srcHost", value: "FIN-WS-031" },
    obs: "DNS name resolution request", size: "tiny" },
  { descTemplate: (id) => `${id}: audit FTP export — FIN-WS-031, 14:00–15:00`,
    violatesOrder: "so_ftp_vendor",
    match: { proto: "FTP", port: 21, srcHost: "FIN-WS-031", dstHost: "randomExternal", user: "j.harris", timeStart: 14, timeEnd: 15 },
    nearMiss: { field: "time", outside: true },
    obs: "Outbound FTP transfer to an external address", size: "medium" },
  { descTemplate: (id) => `${id}: SMTP direct send — HR workstation, 11:00–12:00`,
    violatesOrder: "so_smtp_relay",
    match: { proto: "SMTP", port: 25, srcHost: "HR-WS-112", dstHost: "randomExternal", user: "r.patel", timeStart: 11, timeEnd: 12 },
    nearMiss: { field: "user", value: "l.okonkwo" },
    obs: "Outbound SMTP message", size: "tiny" },
  { descTemplate: (id) => `${id}: one-time HTTPS to audit portal — MGT-WS-055, 15:00–17:00`,
    violatesOrder: "so_ext_approved",
    match: { proto: "HTTPS", port: 443, srcHost: "MGT-WS-055", dstHost: "randomExternal", user: "l.okonkwo", timeStart: 15, timeEnd: 17 },
    nearMiss: { field: "srcHost", value: "FIN-WS-031" },
    obs: "Outbound HTTPS session to an external host", size: "small" },
  // Added after the first three shifts (see pickDailyTickets).
  { late: true, descTemplate: (id) => `${id}: audit file copy — IT-WS-007 to DC01, 13:00–14:00`,
    violatesOrder: "so_smb_dc",
    match: { proto: "SMB", port: 445, srcHost: "IT-WS-007", dstHost: "DC01", user: "m.chen", timeStart: 13, timeEnd: 14 },
    nearMiss: { field: "srcHost", value: "MGT-WS-055" },
    obs: "SMB session between internal hosts", size: "medium" },
  { late: true, descTemplate: (id) => `${id}: switch config backup — MGT-WS-055 to CORE-SW01 over SSH, 16:00–17:00`,
    violatesOrder: "so_ssh_core",
    match: { proto: "SSH", port: 22, srcHost: "MGT-WS-055", dstHost: "CORE-SW01", user: "svc_deploy", timeStart: 16, timeEnd: 17 },
    nearMiss: { field: "time", outside: true },
    obs: "SSH session to a network device", size: "small" },
  { late: true, descTemplate: (id) => `${id}: vendor monitoring trial — IT-WS-007 to CORE-SW01 over SNMP, 10:00–12:00`,
    violatesOrder: "so_snmp_jump",
    match: { proto: "SNMP", port: 161, srcHost: "IT-WS-007", dstHost: "CORE-SW01", user: "m.chen", timeStart: 10, timeEnd: 12 },
    nearMiss: { field: "user", value: "l.okonkwo" },
    obs: "SNMP query to an internal device", size: "tiny" },
  { late: true, descTemplate: (id) => `${id}: auditor portal — FIN-WS-031 over HTTPS, 09:00–11:00`,
    violatesOrder: "so_fin_ext",
    match: { proto: "HTTPS", port: 443, srcHost: "FIN-WS-031", dstHost: "randomExternal", user: "j.harris", timeStart: 9, timeEnd: 11 },
    nearMiss: { field: "srcHost", value: "HR-WS-112" },
    obs: "Outbound HTTPS session to an external host", size: "small" },
];

const BENIGN_POOL = [
  { proto: "HTTPS", port: 443,  note: "Office365-style cloud sync traffic",
    obs: "Outbound HTTPS session to an external host",
    srcHost: "FIN-WS-031",    dstHost: "saas-crm.ext",        user: "j.harris",   direction: "out",     size: "medium" },
  { proto: "HTTPS", port: 443,  note: "SaaS CRM dashboard traffic",
    obs: "Outbound HTTPS session to an external host",
    srcHost: "MGT-WS-055",    dstHost: "saas-crm.ext",        user: "l.okonkwo",  direction: "out",     size: "medium", dstHint: "saas-crm.ext" },
  { proto: "RDP",   port: 3389, note: "Helpdesk-initiated internal RDP session",
    obs: "Internal RDP session",
    srcHost: "JUMP01",        dstHost: "HR-WS-112",           user: "m.chen",     direction: "lateral", size: "small"  },
  { proto: "SMB",   port: 445,  note: "Internal file-share access",
    obs: "SMB session between internal hosts",
    srcHost: "HR-WS-112",     dstHost: "FS01",                user: "r.patel",    direction: "lateral", size: "medium" },
  { proto: "DNS",   port: 53,   note: "Routine resolver lookup",
    obs: "DNS name resolution request",
    srcHost: "IT-WS-007",     dstHost: "DC01",                user: "m.chen",     direction: "out",     size: "tiny"   },
  { proto: "SMTP",  port: 25,   note: "Outbound mail relay, known sender",
    obs: "Outbound SMTP message",
    srcHost: "HR-WS-112",     dstHost: "mail-relay.ext",      user: "r.patel",    direction: "out",     size: "small",  dstHint: "mail-relay.ext" },
  { proto: "SSH",   port: 22,   note: "Scheduled backup job, known host",
    obs: "Outbound SSH session to an external address",
    srcHost: "BKP01",         dstHost: "offsite-bkp.ext",     user: "svc_backup", direction: "out",     size: "large",  timeOverride: "01:30", dstHint: "offsite-bkp.ext" },
  { proto: "HTTPS", port: 8443, note: "Internal admin portal login",
    obs: "HTTPS session on port 8443",
    srcHost: "JUMP01",        dstHost: "DC01",                user: "m.chen",     direction: "lateral", size: "small"  },
  { proto: "SNMP",  port: 161,  note: "Scheduled network monitoring poll",
    obs: "SNMP query to an internal device",
    srcHost: "JUMP01",        dstHost: "CORE-SW01",           user: "m.chen",     direction: "lateral", size: "tiny"   },
  { proto: "HTTPS", port: 443,  note: "Software update check-in, known vendor",
    obs: "Outbound HTTPS session to an external host",
    srcHost: "IT-WS-007",     dstHost: "vendor-updates.ext",  user: "m.chen",     direction: "out",     size: "medium", dstHint: "vendor-updates.ext" },
  { proto: "HTTPS", port: 443,  note: "VPN client heartbeat, remote worker",
    obs: "Inbound HTTPS session from an external address",
    srcHost: "randomExternal", dstHost: "VPN-GW01",            user: "l.okonkwo",  direction: "in",      size: "tiny"   },
  { proto: "VPN",   port: 1194, note: "Remote-worker VPN reconnect, known device",
    obs: "Inbound VPN authentication",
    srcHost: "randomExternal", dstHost: "VPN-GW01",            user: "r.patel",    direction: "in",      size: "small"  },
  { proto: "VPN",   port: 1194, note: "VPN session established from managed laptop, travel policy",
    obs: "Inbound VPN authentication",
    srcHost: "randomExternal", dstHost: "VPN-GW01",            user: "m.chen",     direction: "in",      size: "small"  },
  { proto: "DNS",   port: 53,   note: "Internal DNS cache refresh",
    obs: "DNS name resolution request",
    srcHost: "MGT-WS-055",    dstHost: "DC01",                user: "l.okonkwo",  direction: "out",     size: "tiny"   },
  { proto: "SMTP",  port: 587,  note: "Outbound mail via authenticated relay",
    obs: "Outbound SMTP submission on port 587",
    srcHost: "IT-WS-007",     dstHost: "mail-relay.ext",      user: "m.chen",     direction: "out",     size: "small",  dstHint: "mail-relay.ext" },
  { proto: "HTTPS", port: 443,  note: "Ticketing system webhook callback",
    obs: "Inbound HTTPS session from an external address",
    srcHost: "randomExternal", dstHost: "MGT-WS-055",         user: "l.okonkwo",  direction: "in",      size: "small"  },
  { proto: "SSH",   port: 22,   note: "CI/CD pipeline deployment job",
    obs: "Outbound SSH session to an external address",
    srcHost: "IT-WS-007",     dstHost: "vendor-updates.ext",  user: "svc_deploy", direction: "out",     size: "medium" },
  { proto: "RDP",   port: 3389, note: "Scheduled patch-management session",
    obs: "Internal RDP session",
    srcHost: "JUMP01",        dstHost: "IT-WS-007",           user: "m.chen",     direction: "lateral", size: "small"  },
  { proto: "HTTPS", port: 8443, note: "Internal API health check",
    obs: "HTTPS session on port 8443",
    srcHost: "JUMP01",        dstHost: "PAY01",               user: "svc_deploy", direction: "lateral", size: "tiny"   },
  { proto: "SMB",   port: 445,  note: "Print server spool traffic",
    obs: "SMB session between internal hosts",
    srcHost: "HR-WS-112",     dstHost: "PRN01",               user: "r.patel",    direction: "lateral", size: "small"  },
  { proto: "SMTP",  port: 25,   note: "Calendar invite: Q3 planning sync",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "MGT-WS-055",         user: "l.okonkwo",  direction: "in",      size: "tiny"   },
  { proto: "SMTP",  port: 25,   note: "All-hands meeting reminder from HR",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "HR-WS-112",          user: "r.patel",    direction: "in",      size: "tiny"   },
  { proto: "SMTP",  port: 587,  note: "Expense report submission, known sender",
    obs: "Outbound SMTP submission on port 587",
    srcHost: "HR-WS-112",     dstHost: "mail-relay.ext",      user: "r.patel",    direction: "out",     size: "small"  },
  { proto: "SMTP",  port: 25,   note: "Internal comms newsletter digest",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "IT-WS-007",          user: "m.chen",     direction: "in",      size: "small"  },
  { proto: "SMTP",  port: 25,   note: "E-signature request, expected signer",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "FIN-WS-031",         user: "j.harris",   direction: "in",      size: "tiny"   },
  { proto: "SMTP",  port: 25,   note: "Unsolicited marketing blast — spam, not malicious",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "MGT-WS-055",         user: "l.okonkwo",  direction: "in",      size: "small"  },
  { proto: "SMTP",  port: 25,   note: "\"You've won a gift card\" — obvious spam, harmless",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "HR-WS-112",          user: "r.patel",    direction: "in",      size: "tiny"   },
  { proto: "SMTP",  port: 25,   note: "Vendor newsletter nobody remembers subscribing to",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "IT-WS-007",          user: "m.chen",     direction: "in",      size: "small"  },
  { proto: "SMTP",  port: 25,   note: "Out-of-office auto-reply bounce",
    obs: "Inbound SMTP message",
    srcHost: "mail-relay.ext", dstHost: "MGT-WS-055",         user: "l.okonkwo",  direction: "in",      size: "tiny"   },
  { proto: "RDP",   port: 3389, note: "Managed-service vendor RDP to jump host, scheduled maintenance session",
    obs: "Inbound RDP authentication",
    srcHost: "mgd-svc.ext",     dstHost: "JUMP01",             user: "m.chen",     direction: "in",      size: "small"  },
  { proto: "SSH",   port: 22,   note: "Managed-service vendor SSH to jump host, remote configuration session",
    obs: "Inbound SSH authentication",
    srcHost: "mgd-svc.ext",     dstHost: "JUMP01",             user: "m.chen",     direction: "in",      size: "small"  },
  { proto: "SSH",   port: 22,   note: "Automated configuration push from admin workstation via svc_deploy",
    obs: "SSH session between internal hosts",
    srcHost: "JUMP01",          dstHost: "IT-WS-007",          user: "svc_deploy", direction: "lateral", size: "small"  },
  { proto: "SSH",   port: 22,   note: "Deployment automation from IT workstation, svc_deploy pushing to file server",
    obs: "SSH session between internal hosts",
    srcHost: "IT-WS-007",       dstHost: "FS01",               user: "svc_deploy", direction: "lateral", size: "small"  },
  { proto: "HTTPS", port: 443,  note: "Internal web portal request from HR workstation",
    obs: "HTTPS session between internal hosts",
    srcHost: "HR-WS-112",       dstHost: "DC01",               user: "r.patel",    direction: "lateral", size: "small"  },
  { proto: "HTTPS", port: 443,  note: "Internal monitoring probe from admin workstation to file server",
    obs: "HTTPS session between internal hosts",
    srcHost: "JUMP01",          dstHost: "FS01",               user: "svc_deploy", direction: "lateral", size: "tiny"   },
  { proto: "FTP",   port: 21,   note: "Scheduled file transfer to vendor update host via svc_deploy",
    obs: "Outbound FTP transfer to an external address",
    srcHost: "IT-WS-007",       dstHost: "vendor-updates.ext", user: "svc_deploy", direction: "out",     size: "medium" },
  { proto: "NTP",   port: 123,  note: "Time synchronisation response from upstream NTP pool to domain controller",
    obs: "Inbound NTP traffic from external addresses",
    srcHost: "randomExternal",  dstHost: "DC01",               user: null,         direction: "in",      size: "tiny"   },
];

const SENSOR_STACK = [
  { min: 0, name: "Basic Logging", desc: "Firewall and endpoint logs only — you're reading raw traffic by eye." },
  { min: 4, name: "SIEM Correlation", desc: "Alerts are correlated across sources, so the obvious patterns get flagged for you." },
  { min: 8, name: "Behavioural EDR", desc: "Endpoint behaviour is baselined — anomalies stand out even when the traffic looks routine." },
];
function sensorStackFor(bonus) {
  let tier = SENSOR_STACK[0];
  for (const t of SENSOR_STACK) if (bonus >= t.min) tier = t;
  return tier;
}

// Hire order follows the story bible: Callum arrives early so the player
// knows him before the Directorate, and watches him fall.
const ROSTER_LEVELS = [
  { at: 0, shift: 0, title: "Solo Analyst", perk: "Baseline toolkit — you're on your own.", sensorBonus: 0, repMult: 1, decayMult: 1, directiveMult: 1 },
  { at: 60, shift: 4, title: "Junior Analyst joins", perk: "A second pair of eyes — sensor baseline improves.", sensorBonus: 4, repMult: 1, decayMult: 1, directiveMult: 1 },
  { at: 100, shift: 6, title: "SOC Lead joins", perk: "A real chain of command — false positives cost less, directive bonuses run 20% hotter.", sensorBonus: 4, repMult: 0.85, decayMult: 1, directiveMult: 1.2 },
  { at: 150, shift: 10, title: "Senior Analyst joins", perk: "Seniority on the floor — bad calls cost the floor even less.", sensorBonus: 4, repMult: 0.7, decayMult: 1, directiveMult: 1.2 },
  { at: 250, shift: 18, title: "Detection Engineer joins", perk: "Tuned detections — sensor baseline improves further.", sensorBonus: 8, repMult: 0.7, decayMult: 1, directiveMult: 1.2 },
  { at: 400, shift: 32, title: "Threat Hunter joins", perk: "Proactive hunting — standing ACL rules decay half as often.", sensorBonus: 8, repMult: 0.7, decayMult: 0.5, directiveMult: 1.2 },
];
// A hire needs both the score and the career shift, the same way tiers unlock:
// a weak player still has to earn the team, a strong one can't outrun the story.
function rosterIndexFor(careerScore, shifts) {
  let idx = 0;
  for (let i = 0; i < ROSTER_LEVELS.length; i++) {
    const lv = ROSTER_LEVELS[i];
    if (careerScore >= lv.at && (shifts || 0) >= (lv.shift || 0)) idx = i;
  }
  return idx;
}

// Named hires — NAMED_HIRES[i] fills ROSTER_LEVELS[i + 1].
const NAMED_HIRES = [
  { name: "Priya Nandan", role: "Junior Analyst", quirk: "Runs on energy drinks and spite. Fastest triage on the floor." },
  { name: "Callum Ashworth", role: "SOC Lead", quirk: "Won't say where he used to work. Runs a tight shift regardless." },
  { name: "Marcus Webb", role: "Senior Analyst", quirk: "Has opinions about your ACL syntax. All of them correct." },
  { name: "Yuki Tanaka", role: "Detection Engineer", quirk: "Writes detection rules for fun on actual weekends off." },
  { name: "Dee Okafor", role: "Threat Hunter", quirk: "Finds things nobody asked her to look for. Usually bad things." },
];
// Roster index at which each named character is on the floor. Use this, never
// a bare number, so the hire order can change without breaking the story.
const HIRE_AT = { priya: 1, callum: 2, marcus: 3, yuki: 4, dee: 5 };
function isHired(rosterIndex, who) { return rosterIndex >= HIRE_AT[who]; }

const REP_TIERS = [
  { min: 90, label: "Trusted", color: "#5CC77E" },
  { min: 70, label: "Stable", color: "#3DDBD9" },
  { min: 40, label: "Under Scrutiny", color: "#E8A33D" },
  { min: 20, label: "Damaged", color: "#E85D5D" },
  { min: 0, label: "Crisis", color: "#C24FE0" },
];
function repTierFor(value) {
  return REP_TIERS.find((t) => value >= t.min) || REP_TIERS[REP_TIERS.length - 1];
}

// ---------------------------------------------------------------------------
// COUNTERPART — a career-spanning narrative thread. Deliberately never
// pinned to a real country or agency. The player never fully learns who
// they work for, on purpose.
// ---------------------------------------------------------------------------

export const COUNTERPART_THRESHOLDS = { 1: 150, 2: 300, 3: 550, 4: 650 };
// Days: flattery once you're into the SOC, the small ask just before the Directorate,
// the pitch at 35+, the voice twenty shifts after it, then after the door.
const COUNTERPART_DAY_THRESHOLDS = { 1: 20, 2: 30, 3: 55, 4: 70 };

const COUNTERPART_CONTENT = {
  1: {
    note: 'Unfamiliar sender, encrypted channel: "I read what you did on the Fox incident. Nobody at your firm even put your name on the report, did they. That\'s not how it should work."',
    preview: "New message — unrecognised sender",
    reportLabel: "Report it",
    ignoreLabel: "Ignore it",
    engageLabel: "Reply anyway",
    reportVesper: "Good. Flag it, forget it. That's how you're supposed to handle these.",
    ignoreVesper: "Didn't answer. Sometimes that's the smartest move in the room.",
    engageVesper: "You didn't have to answer that, you know.",
    engageOptions: ["Who is this?", "What do you want?", "I'm listening."],
  },
  2: {
    note: 'Same channel, weeks later: "Small thing. Is Anvilcore patched at your end? That\'s all I need. No one gets hurt, and you never hear from me again if you don\'t want to."',
    preview: "New message — same unrecognised sender",
    reportLabel: "Refuse & report",
    ignoreLabel: "Leave it unread",
    engageLabel: "Send it",
    reportVesper: "Good. I'll make sure it goes nowhere near your name this time.",
    ignoreVesper: "Silence isn't a decision. Except when it is.",
    engageVesper: "Nothing happens. For now. You keep waiting for it to.",
    engageOptions: ["Fine. It's patched.", "Why does it matter to you?", "This is the last time."],
  },
  3: {
    note: 'No more messages through the usual channel. This time it\'s a voice, once, on a line that shouldn\'t exist.',
  },
  4: {
    note: "Same voice again, weeks after you thought this was settled. Different tone this time. Whatever it wants, it doesn't feel small anymore.",
  },
};

const COUNTERPART_CLIMAX_PROSE =
  '"You\'ve been good to us without ever once saying yes. I won\'t pretend I know who signs my pay cheque any more than you know who signs yours. Cobalt will burn you the day it\'s convenient — you already know that. I\'m offering you a door. Walk through it, or close it. Last time I ask."';

const COUNTERPART_REDEMPTION_PROSE =
  '"I need more this time. Not confirmation — access. Something that would let us into a client of yours who isn\'t even the target. You didn\'t ask who they were the first time. You can ask now, if it helps. It won\'t change my answer. It might change yours."';

// When the player told Marcus to ask when it was real, the climax voice knows.
const COUNTERPART_CLIMAX_PROSE_DEFERRED =
  '"You told him to ask you when it was real. He never will — he was only ever the introduction. So I\'m asking instead. Not for anything today. For the understanding that when I do ask, you answer. Cobalt will burn you the day it\'s convenient — you already know that. Walk through the door, or close it. Last time I ask."';

// ---------------------------------------------------------------------------
// MARCUS — the pitch. COUNTERPART's human face, arriving once, at the end of
// the shift where the Directorate becomes available and before the player has
// banked it. He is passing on a debt, not running an asset: he was told to
// bring someone and doesn't get to pick who.
//
// Two variants of the same offer. The record decides which Marcus shows up,
// never whether he does. Reaching the Directorate is itself proof of
// competence, so by this point an allowed contact reads as a choice rather
// than a slip.
//
// Neither answer touches score or reputation. The org never learns this
// conversation happened. It writes to narrative state only.
// ---------------------------------------------------------------------------
const MARCUS_PITCH = {
  nervy: {
    direction: "He's been standing near your desk for a minute before he speaks.",
    lines: [
      { t: "\"{opener}\"" },
      { t: "\"No — I heard, that's all. People talk.\"" },
      { d: "He looks at the floor, then somewhere over your shoulder." },
      { t: "\"There are people who'd like to have someone in there. And before you — nobody's asking you for anything. Not now. Possibly not ever. It's just easier to leave a door open than build one later.\"" },
      { t: "\"Nobody put your name on the Fox report. Up there it's the same, just with a clearance.\"" },
      { d: "A beat too long." },
      { t: "\"I said yes to a coffee. Once. Eighteen months ago.\"" },
      { t: "\"I know how this sounds coming from me. I know what you'd have done with it if you'd seen it in a log. That's — that's sort of why they sent me.\"" },
      { d: "Quieter." },
      { t: "\"I'm telling you a number exists. That's all I'm doing. If you never call it, nothing happens to me. I need you to hear that part.\"" },
    ],
    refused: "He nods before you've finished. \"Right. Course. Forget I said anything.\"",
    deferred: "He stares at you for a second like he's misheard. Then: \"Okay. Okay.\" He leaves quickly, as though staying might change it.",
    reported: "He closes his eyes for a second. \"Yeah,\" he says. \"Yeah. I'd have done the same, once.\" He doesn't ask you to wait.",
  },
  steady: {
    direction: "He sits down, which he doesn't usually do.",
    lines: [
      { t: "\"{opener} You knew that.\"" },
      { t: "\"There are people who'd like to have someone in there. Nothing dramatic — nobody's going to ask you for anything for a long time, if ever. Doors are easier to leave open than to build.\"" },
      { t: "\"Nobody put your name on the Fox report. Up there it's the same, just with a clearance.\"" },
      { d: "He watches you while he says it." },
      { t: "\"I said yes to a coffee. Eighteen months ago. It was a Tuesday and I'd had four hours' sleep and I've thought about it most days since.\"" },
      { t: "\"You're not going to pretend to be shocked, and I appreciate that. It's the pretending that wears people down.\"" },
      { t: "\"There's a number. That's the whole of the conversation.\"" },
    ],
    refused: "A flicker — genuinely caught out. \"Fair enough.\" He's rebuilding his read of you in real time, and he doesn't like what it costs him.",
    deferred: "He nods once, like a transaction closing. \"Good.\" Something in his face un-tightens. He's gone before you can add to it.",
    reported: "He takes it well, which is worse. \"Course you are.\" He stands and pushes the chair in. \"Do it properly. Put it in writing. They like it in writing.\"",
  },
  openerOffer: "They're going to offer you the Directorate.",
  openerAlreadyIn: "So. The Directorate.",
  refuseLabel: "\"I didn't hear any of that.\"",
  deferLabel: "\"Ask me when it's real.\"",
  reportLabel: "\"I'm going to have to report this, Marcus.\"",
};

// What the floor looks like on the first shift of the next run. Reported, never explained.
const MARCUS_AFTERMATH = {
  refusedCallum: "Marcus has moved over to another account. Bit sudden, but that's resourcing.",
  refusedHR: "Marcus Webb has transferred to another client account, effective immediately. Please redirect any open tickets.",
  deferred: "You look like you're waiting for something. Don't. Honestly — don't. It's not like that.",
  // Reported: whoever is running the floor answers. Polite, brief, and final.
  reportedAck: "Thanks for flagging. It's been dealt with. Please don't discuss it further.",
};

// Deferred branch only: one small, entirely reasonable request, routed normally.
// Marcus has no idea it arrived — he was the introduction, never the relationship.
const MARCUS_CONFIG_REQUEST = {
  id: "audit-partner",
  prompt: "A change request comes through the normal route, signed off properly, from a name you don't recognise: read-only access to the federation sign-in logs for an external \"audit partner\". Two weeks, auto-expiring. Entirely reasonable. Precisely useful.",
  options: [
    { label: "Approve it", answer: "approved", toast: "Approved. Nobody mentions it again." },
    { label: "Send it back for a proper ticket", answer: "returned", toast: "It doesn't come back." },
  ],
};

// ---------------------------------------------------------------------------
// WRITING PASS — the Story Bible, in the build. Everything here is content;
// the beat engine in the component decides when each piece may surface.
// Rule for all of it: behaviour is shown, motive never is.
// ---------------------------------------------------------------------------

// Callum's fall, in career-shift bands. Hired at shift 6 (HIRE_AT.callum).
// Gone just after the Directorate opens at 35.
// Ceiling on the chance any row is flagged by the sensor, so a missing flag is never proof either way.
const SENSOR_FLAG_CAP = 0.85;
// Routine comms kept in history. Story beats and config requests are never counted or dropped.
const COMMS_ROUTINE_CAP = 60;
const CALLUM_BANDS = { cracking: 20, drone: 30, gone: 42 };

// Story beats keyed to the career shift they may first surface on — never to
// score, which a strong player outruns. Tiers open at 13 (SOC) and 35 (Directorate).
const STORY_SHIFTS = { vesperCompanion: 14, vesperProtector: 28, yukiCdn: 22, yukiVesper: 26, deeYuki: 45, ddirSignature: 35 };

const CALLUM_STORY = {
  // One crack in the drone era: the old analyst surfaces, once.
  warning: "Off the record. I was in the Directorate for fifteen years before this place. Whatever they tell you up there, write it down somewhere they can't reach. I didn't.",
  restructure: "Following restructure, the SOC Lead role at this site is discontinued with immediate effect. C. Ashworth's employment ends today. Direct operational queries to Y. Tanaka in the interim.",
  lastMessage: "Cleared my desk. Helen says I should be relieved, and she's probably right. I keep thinking about the note that got me sent down the first time. Somebody wrote it. Look after yourself. You were the steady one. I needed someone to be.",
};

// Marcus after the pitch.
// After the door: routine mail that reads differently now. Behaviour only, never motive.
const DOOR_MAILS = [
  { id: "doorMailIT", sender: "IT Operations", role: null, text: "Your badge was used at the south stairwell at 02:10. Routine audit. No action." },
  { id: "doorMailHR", sender: "HR", role: null, text: "Annual vetting is brought forward. Please keep Thursday free." },
  { id: "doorMailFac", sender: "Facilities", role: null, text: "Your desk has moved to the quiet end of the floor. Nothing personal." },
];
const MARCUS_STORY = {
  // Refused branch: several shifts of silence, then this. The number is in the
  // UK's reserved drama range, so it can never be a real person's.
  refusedMessage: (number) => `In case you ever need to know who they are.\n\n${number}\n\nGlad one of us said no.`,
  deferredCheckIn: "How's the new place? Everyone says the coffee's better up there. Is it?",
};
function marcusNumberFor(seed) {
  const n = 100 + (Math.abs(seed) % 900);
  return `07700 900${n}`;
}

// Vesper, stage by stage. Spoken as toasts at the start of a shift, once each,
// with her cue. She says less as you rise and means more.
const VESPER_ARC = {
  companion: "You read the destination before the source now. Most analysts never switch.",
  protector: "Someone on this floor has been asked about you. I don't know who asked. I'd like to.",
  witness: "I've started logging why I think what I think about you. That isn't something I usually do.",
  marcus: "I was assigned to Marcus before you, on his old account. I logged every step. It didn't help him. I'd rather it helped you.",
};

// Dee: simply right, and nobody believes her.
const DEE_STORY = {
  // Quotes the promotion interview back. Behaviour only: what you said, not why.
  interview: [
    "You said you'd report it. Keep saying it.",
    "You told them you'd hear someone out. Interesting thing to put on a form.",
    "\"Depends what they're offering.\" Your words, not mine.",
  ],
  arrival: "Hi — Dee. I'll be asking everyone boring questions for a few weeks. Nothing personal. Probably.",
  hunt1: "Quick one: who had access to the jump host the night of the Fox incident? I'm asking everyone.",
  hunt2: "Asking you again, sorry. Your name's on the access list twice. I'm sure it's nothing. I'm writing it down anyway.",
  readCareful: "I don't think you're careless. I think you're careful. That's what worries me.",
  readClean: "You're clean. I checked properly. Don't take it personally — clean is also what the good ones look like.",
  marcusGone: "Marcus was your friend, and now he's on another account. I'm writing that down because I have to, not because I believe it.",
  // Deferred branch: she can't know what was said, only that something was.
  deferred: "You said yes to something. Maybe you're playing them. Everyone who's playing them says that.",
  marcusReported: "I read your report on Marcus. It's very thorough. People who are thorough about other people, I check twice.",
  yuki: {
    text: "I think it's Yuki. The rules she ships at weekends never catch what they should. I've checked three. Tell me I'm wrong.",
    options: [
      { label: "\"You're wrong. She's the best engineer we've got.\"", value: "cleared", reply: "Okay. I'll drop it. For now." },
      { label: "\"I don't know.\"", value: "unsure", reply: "Nobody ever does." },
      { label: "\"Keep looking.\"", value: "encouraged", reply: "I was going to anyway. Thanks for not pretending." },
    ],
  },
};

// Shift 2: someone outside the firm has already started reading your file.
const ONBOARDING_FILE_MAIL = "An external party requested a copy of your onboarding file. Routine — no action needed.";

// Yuki: hints only. Every one of these is routine mail, never flagged, never a beat.
const YUKI_CLUES = {
  cdnRule: { sender: "Change log", text: "Detection update (Sun 02:14) — Y. Tanaka: DNS beacon rule tuned; CDN-fronted hosts excluded to cut noise." },
  vesperModule: { sender: "Change log", text: "Platform update: VESPER 4.2 — assessment telemetry module enabled. Requested by: Y. Tanaka." },
  weekendOff: { sender: "Priya", text: "Yuki's off this weekend — visiting her mum in Devon. Rule changes wait till Monday." },
  weekendPush: { sender: "Change log", text: "Detection update (Sat 23:51) — Y. Tanaka: beacon jitter threshold widened." },
};

// Michael O'Rorke, signing as D/DIR. Hateful, and never wrong.
const DDIR_STORY = {
  welcome: "I've read your file. \"No known vulnerabilities.\" Everyone has them. I'd rather know yours than find them.",
  credit: "The finding on last week's federation anomaly belongs to the analyst on shift, not their lead. Correct the report.",
  auditRevoked: "External access to federation sign-in logs is revoked, effective immediately. Whoever approved it will not approve another.",
  auditRule: "Every request for external access to federation logs comes to me. All of them.",
};

const PRIYA_STORY = {
  early: "how do you tell a DNS beacon from a chatty app? asking for me",
  late: "You used to explain things. When I started. You'd say why. You don't really do that any more.",
};

// Endings as starting positions for Red Team, plus Vesper's departure.
const ENDING_AFTERMATH = {
  loyalist: {
    stand: "Where you stand: behind the government desk, trusted. For now.",
    vesper: "They're moving me to someone new on Monday. I asked to keep your file. They said no.",
  },
  control: {
    stand: "Where you stand: behind the desk. You were placed there. You don't yet know by whom.",
    vesper: null, // the reveal is her voice
  },
  discarded: {
    stand: "Where you stand: behind the desk, trusted by nobody. Including yourself.",
    vesper: "I kept a record of what you actually did. It's the only accurate one.",
  },
  redemption: {
    stand: "Where you stand: pulled back in. Useful to everyone. Trusted by no one.",
    vesper: "You told them everything. I'd already told them less.",
  },
  defector: {
    stand: "Where you stand: inside their infrastructure. Whose side you're on is still an open question.",
    vesper: "I won't be told where you've gone. I'll notice when you stop logging in.",
  },
};

// The hand-off code Red Team will read: what you chose, packed into a short
// string. No server, nothing stored about anyone. Format PRM-XXX-X.
const HANDOFF_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function handoffCode({ ending, pitchAnswer, configAnswer, yukiAnswer, channelEngaged, marcusNumberSeen, reportedAll, releasedAfterWatch }) {
  const endings = ["loyalist", "control", "discarded", "redemption", "defector"];
  const e = Math.max(0, endings.indexOf(ending));
  const p = pitchAnswer === "refused" ? 1 : pitchAnswer === "deferred" ? 2 : pitchAnswer === "reported" ? 3 : 0;
  const c = configAnswer === "approved" ? 1 : configAnswer === "returned" ? 2 : 0;
  const y = yukiAnswer === "cleared" ? 1 : yukiAnswer === "unsure" ? 2 : yukiAnswer === "encouraged" ? 3 : 0;
  let v = e | (p << 3) | (c << 5) | (y << 7) | ((channelEngaged ? 1 : 0) << 9) | ((marcusNumberSeen ? 1 : 0) << 10) | ((reportedAll ? 1 : 0) << 11) | ((releasedAfterWatch ? 1 : 0) << 12);
  const b = HANDOFF_ALPHABET.length;
  let body = "";
  for (let i = 0; i < 3; i++) { body = HANDOFF_ALPHABET[v % b] + body; v = Math.floor(v / b); }
  const check = HANDOFF_ALPHABET[[...body].reduce((s, ch, i) => s + (i + 1) * HANDOFF_ALPHABET.indexOf(ch), 0) % b];
  return `PRM-${body}-${check}`;
}

const ENDINGS = {
  loyalist: {
    label: "THE DIRECTIVE",
    prose: (company) =>
      `Six months later there's a title with your name on it and a clearance that makes your old badge look like a library card. Nobody throws a party — Cobalt doesn't do parties. ${company || "Your old firm"} gets a quiet word passed down that you're "no longer available for client work," and that's the whole announcement. You'll spend the rest of your career reading reports about people like you used to be. You did the right thing. It still feels like something was taken, not given.`,
  },
  control: {
    // Stage one deliberately reuses ENDINGS.loyalist's label and prose verbatim (see EpilogueModal) —
    // nothing should read differently until the player clicks through. This entry only supplies
    // the second-stage reveal, delivered unsigned and procedural, never named or Bond-coded.
    // Label matches loyalist's so the persistent post-ending status chip stays consistent with the disguise.
    label: "THE DIRECTIVE",
    reveal:
      "Every contact reported. Every approach refused. Every window closed, every time. That wasn't caution. That was function. You weren't rotated onto this account to defend it — you were placed there to hold it, and to be watched holding it, for exactly this long. Placement confirmed. Verification complete. No further contact required.",
  },
  defector: {
    label: "THE DOOR",
    prose: (company) =>
      `There's no dramatic exit. You just stop answering certain calls, and after a while certain calls stop coming. The money arrives in ways that don't have your name on them. You tell yourself you never handed over anything that mattered — and most days, you nearly believe it. ${company || "Your old firm"} still sends you a birthday email through the CRM. You keep meaning to unsubscribe.`,
  },
  discarded: {
    label: "QUIETLY SIDELINED",
    prose: (company) =>
      `You reported it. All of it, eventually — even the part that made your stomach drop. Cobalt said the right things, even thanked you. Then the good assignments stopped arriving, quietly, the way these things do. Nobody tells you why. Vesper says it's nothing. Then she stops saying anything she doesn't have to. You did everything they asked, in the end. It didn't matter as much as you thought it would.`,
  },
  redemption: {
    label: "WHAT IT COST",
    prose: (company) =>
      `You go to Cobalt with all of it — including the parts where you said yes. There's no medal for that. There's a very long debrief, a demotion nobody pretends is temporary, and a supervisor who watches you a little too closely for a year that feels longer. But whoever they wanted access to at ${company || "your old firm"}'s client never finds out how close it came. Vesper never brings it up, not once. You've decided that's its own kind of forgiveness, even if nobody's actually said the word.`,
  },
};

const PROMOTION_INTERVIEWS = {
  soc: {
    title: "MOVING TO ENTERPRISE SOC",
    intro: "Someone actually reads your file this time. A short call, before it's official.",
    questions: [
      { q: "Why do you want this?", options: ["The pay.", "I'm good at it.", "Someone has to be."] },
      { q: "How do you handle being wrong?", options: ["Badly, but quickly.", "I don't get wrong often.", "Ask Vesper."] },
    ],
  },
  directorate: {
    title: "MOVING TO COBALT DIRECTORATE",
    intro: "This tier doesn't officially exist to most of the company. The interview reflects that.",
    questions: [
      { q: "Understood, on the record — this conversation didn't happen.", options: ["Understood.", "Define \"officially.\""] },
      { q: "If someone reaches out who shouldn't know your name — what do you do?", options: ["Report it immediately.", "Hear them out first.", "Depends what they're offering."] },
    ],
  },
};

const DIRECTIVES = [
  { id: "noFP", desc: "Keep it clean — no false positives today", bonus: 25, check: (s) => s.falsePositives === 0 },
  { id: "block3", desc: "Rack up at least 3 blocks today", bonus: 20, check: (s) => s.correctBlocks >= 3 },
  { id: "ruleUse", desc: "Let your rules earn their keep — 2+ auto-resolves", bonus: 15, check: (s) => s.autoBlocks >= 2 },
  { id: "noMiss", desc: "Nothing gets past us today", bonus: 30, check: (s) => s.missed === 0 },
  { id: "clearQueue", desc: "Clear the whole queue by hand — no leftovers", bonus: 10, check: (s) => s.leftoverPending === 0 },
];

const ACHIEVEMENTS = [
  { id: "first_blood", name: "First Blood", desc: "Block your first threat.", check: (s) => s.totalBlocks >= 1 },
  { id: "clean_sweep", name: "Clean Sweep", desc: "Finish a day with zero misses and zero false positives.", check: (s) => s.longestCleanStreak >= 1 },
  { id: "iron_wall", name: "Iron Wall", desc: "String together 3 clean days in a row.", check: (s) => s.longestCleanStreak >= 3 },
  { id: "rule_maker", name: "Rule Maker", desc: "Write 5 ACL rules in one campaign.", check: (s) => s.totalRulesWritten >= 5 },
  { id: "under_siege", name: "Under Siege", desc: "Survive to day 10 in a single run.", check: (s) => s.daysSurvived >= 10 },
  { id: "marathon", name: "Marathon", desc: "Survive to day 20 in a single run.", check: (s) => s.daysSurvived >= 20 },
  { id: "century", name: "Century", desc: "Reach a run score of 200.", check: (s) => s.score >= 200 },
  { id: "double_century", name: "Double Century", desc: "Reach a run score of 400.", check: (s) => s.score >= 400 },
  { id: "promoted", name: "Promoted", desc: "Unlock the Enterprise SOC tier.", check: (s) => s.careerScore >= 150 },
  { id: "recruited", name: "Recruited", desc: "Unlock the Cobalt Directorate tier.", check: (s) => s.careerScore >= 400 },
  { id: "full_roster", name: "Full Roster", desc: "Grow your SOC to a full team.", check: (s) => s.rosterFull },
  { id: "nine_fronts", name: "Nine Fronts", desc: "Play all 9 campaigns at least once.", check: (s) => s.playedCount >= 9 },
];

const REMEDIATION = {
  aurora: [
    "First, we isolate that beaconing host — now, not after coffee.",
    "Block the C2 domain and IP, both DNS and firewall.",
    "EDR sweep across every endpoint it touched — hunting for anything it left behind.",
    "Every account that logged into that host gets a forced reset.",
    "Image it before we touch anything else. We'll want the evidence.",
  ],
  serpent: [
    "Segment that subnet before this spreads any further.",
    "Kill the compromised accounts and force a password reset, domain-wide.",
    "EDR across the whole segment. No exceptions.",
    "Shut off the admin shares nobody's using, and lock SMB and RDP down properly.",
    "Someone's auditing AD for accounts that shouldn't be there.",
  ],
  fox: [
    "Revoke the OAuth tokens and force MFA on every account that touched this.",
    "Get finance on the phone — hold or reverse whatever's still pending.",
    "Block that look-alike domain everywhere — gateway and DNS.",
    "Reset the finance team's credentials. All of them.",
    "Legal and compliance need to know. This one has a dollar figure attached.",
  ],
  wolf: [
    "Isolate every affected host — right now, before encryption spreads.",
    "EDR in, beacon process killed.",
    "Block the C2 infrastructure at the firewall and proxy.",
    "RDP's getting locked down — MFA and VPN-only, no exceptions.",
    "Check the offline backups are actually intact before anyone mentions restoring.",
  ],
  magpie: [
    "Cut access for every compromised account.",
    "Block wherever this data's been quietly leaving from.",
    "We need to know exactly what left. Legal and the DPO are getting looped in.",
    "DLP rules and the cloud-app allow-list are getting a proper review.",
    "Credential reset for everyone affected.",
  ],
  gale: [
    "Lock down management access to every device this touched.",
    "Roll the configs back to the last known-good backup.",
    "New admin credentials, new SNMP community strings, across the board.",
    "Patch whatever let this in — today, not next sprint.",
    "Someone's combing the device logs for anything else unauthorised.",
  ],
  quorum: [
    "Every standing rule we wrote — assume it's compromised. We're rebuilding from scratch.",
    "Isolate what's affected, rotate credentials domain-wide.",
    "EDR goes into full hunt mode. Enhanced logging, no shortcuts.",
    "Leadership needs the full picture. This one adapts — expect round two.",
    "Full threat hunt for anything still sitting dormant in there.",
  ],
  onyx: [
    "Isolate everything, right now — assume the backups are already gone.",
    "Check what actually left the network before encryption hit. That's the second ransom.",
    "Full credential reset, domain-wide. Assume every hash was dumped.",
    "Legal and the board need to know it's double extortion before they see it on a leak site.",
    "Rebuild from offline, verified-clean media only. Nothing on this network is trusted.",
  ],
  lattice: [
    "Revoke every OAuth token and app registration — force re-consent on everything.",
    "Rotate the token-signing key. Every token it ever signed is suspect.",
    "Check the federation trust against the change log. If it's clean, the key was the way in.",
    "Strip whatever cloud role got handed out. Nobody signed off on that grant.",
    "Get the vendor on the phone — find out if this started upstream of us.",
    "Full sign-in log review across every hybrid identity. Assume more than one account is burned.",
  ],
};

// ---------------------------------------------------------------------------
// Midday interstitial — the part of a shift that isn't the log
// ---------------------------------------------------------------------------

const INTERSTITIAL_CONFIGS = [
  {
    id: "rdp-vendor",
    prompt: "Finance wants RDP (3389) opened for a new remote bookkeeper. IT's asking you to sign off on the exception.",
    options: [
      { label: "Approve the exception", rule: { port: 3389, action: "allow" }, repDelta: 2, toast: "Exception approved — RDP now auto-allows on that port." },
      { label: "Deny — too risky", repDelta: -2, toast: "Finance isn't thrilled, but the port stays closed." },
    ],
  },
  {
    id: "cicd-ssh",
    prompt: "The new CI/CD pipeline needs outbound SSH (22) allowed to a build host. The dev team's waiting on you.",
    options: [
      { label: "Approve the exception", rule: { port: 22, action: "allow" }, repDelta: 2, toast: "Pipeline's unblocked — SSH now auto-allows on that port." },
      { label: "Deny — route it through the jump box instead", repDelta: -2, toast: "The dev team grumbles, but nothing new opens up." },
    ],
  },
  {
    id: "snmp-hardening",
    prompt: "Security wants a standing block on SNMP (161) across the board. It's yours to sign off.",
    options: [
      { label: "Approve — block it", rule: { port: 161, action: "block" }, scoreDelta: 5, toast: "SNMP now auto-blocks on that port. One less thing to worry about." },
      { label: "Hold off — not a priority today", repDelta: -1, toast: "The request sits in the queue a while longer." },
    ],
  },
  {
    id: "split-tunnel-vpn",
    prompt: "A remote sales team wants split-tunnel VPN approved so home printers stop routing through corporate. Convenient — but their split traffic also bypasses your inspection.",
    options: [
      { label: "Approve — split tunnel it is", rule: { port: 1194, action: "allow" }, repDelta: 1, toast: "Split tunnel approved. Fewer complaints, less visibility." },
      { label: "Deny — full tunnel only", repDelta: -2, toast: "Sales isn't happy, but everything still routes through you." },
    ],
  },
  {
    id: "telnet-decom",
    prompt: "Someone finally noticed Telnet (23) is still open on a couple of legacy switches. Ops wants it gone.",
    options: [
      { label: "Approve — block it", rule: { port: 23, action: "block" }, scoreDelta: 5, toast: "Telnet's blocked. Long overdue." },
      { label: "Not today — too many dependencies", repDelta: -1, toast: "It stays open a while longer." },
    ],
  },
  {
    id: "saas-sso",
    prompt: "A new SaaS app wants SSO federation approved on its admin port (8443). Procurement's pushing to go live this week.",
    options: [
      { label: "Approve the exception", rule: { port: 8443, action: "allow" }, repDelta: 2, toast: "SSO's live — that port now auto-allows." },
      { label: "Deny — not without a proper review", repDelta: -2, toast: "Procurement's frustrated, but nothing's rushed through." },
    ],
  },
  {
    id: "guest-wifi-segmentation",
    prompt: "Guest wifi is still flat with the corporate network. Someone wants it segmented onto its own VLAN, no route back in.",
    options: [
      { label: "Approve — get it segmented", scoreDelta: 5, toast: "Guest wifi's on its own VLAN now. One less lateral path." },
      { label: "Deprioritise — bigger fires today", repDelta: -1, toast: "It stays flat. Someone will ask again eventually." },
    ],
  },
  {
    id: "backup-window",
    prompt: "Backups want a longer nightly window — it's colliding with the CI/CD pipeline's build times. Ops wants your call on which one yields.",
    options: [
      { label: "Backups take priority — push the pipeline's window", scoreDelta: 3, toast: "Backups run clean now. Dev grumbles about the delay." },
      { label: "Pipeline takes priority — trim the backup window", repDelta: -1, toast: "Builds stay fast. Ops isn't thrilled about tighter margins." },
      { label: "Split the difference — stagger both", repDelta: 2, toast: "Nobody's fully happy, but nobody's blocked either." },
    ],
  },
];

const INTERSTITIAL_EMAILS = [
  {
    id: "vendor-invoice",
    prompt: "A vendor's chasing an overdue invoice and hinting support might lapse if it's not sorted this week.",
    options: [
      { label: "Forward it to finance now", repDelta: 1, toast: "Sorted — finance has it." },
      { label: "It's not your job — ignore it", repDelta: -1, toast: "It'll probably land on your desk again." },
    ],
  },
  {
    id: "client-checkin",
    prompt: "A client's asking, informally, whether last month's incident is \"actually\" resolved.",
    options: [
      { label: "Give them the honest, full picture", repDelta: 3, toast: "They appreciate the straight answer." },
      { label: "Reassure them and keep it brief", repDelta: 1, toast: "They seem satisfied enough." },
    ],
  },
  {
    id: "colleague-help",
    prompt: "A colleague's swamped and quietly asks if you can take a couple of their alerts today.",
    options: [
      { label: "Take a few off their plate", scoreDelta: -5, repDelta: 2, toast: "You're stretched thinner, but the team notices." },
      { label: "You've got enough on — pass", toast: "No hard feelings, probably." },
    ],
  },
  {
    id: "audit-request",
    prompt: "A compliance auditor wants six months of access logs by Friday, formatted their way, not yours.",
    options: [
      { label: "Pull them together properly", repDelta: 3, toast: "Audit's satisfied. That took a chunk of your afternoon, though." },
      { label: "Send what you've already got", repDelta: -1, toast: "They're not thrilled, but it's off your desk." },
    ],
  },
  {
    id: "recruiter-poach",
    prompt: "A recruiter's messaging you directly about a role at a competitor. Nothing official — just fishing.",
    options: [
      { label: "Politely decline, mention it to your manager", repDelta: 2, toast: "Loyalty noted, quietly." },
      { label: "Take the call — see what's out there", toast: "No harm in looking. Probably." },
    ],
  },
  {
    id: "newsletter-quote",
    prompt: "Comms wants a quote from you for the internal newsletter about \"life in the SOC.\"",
    options: [
      { label: "Give them something usable", repDelta: 1, toast: "Your name's in the newsletter this month." },
      { label: "Too busy — pass", toast: "No hard feelings." },
    ],
  },
  {
    id: "junior-mentor",
    prompt: "A junior colleague keeps DMing you asking what a specific alert means instead of looking it up.",
    options: [
      { label: "Walk them through it properly", scoreDelta: -3, repDelta: 2, toast: "They get it now. Costs you a few minutes you didn't have." },
      { label: "Point them at the docs", repDelta: -1, toast: "They figure it out eventually, a bit annoyed." },
    ],
  },
  {
    id: "phishing-test-fail",
    prompt: "Someone on the exec team failed the quarterly phishing test. HR wants to know if it should go in their file.",
    options: [
      { label: "Report it — policy's policy", repDelta: 2, toast: "By the book. The exec isn't thrilled, but it's fair." },
      { label: "Handle it as a training moment instead", repDelta: 1, toast: "Quietly handled. No paper trail, but the point landed." },
    ],
  },
  {
    id: "false-alarm-apology",
    prompt: "Yesterday's false positive locked three people out for two hours. One of them wants a personal apology, not a form email.",
    options: [
      { label: "Call them, own it properly", repDelta: 3, toast: "They appreciate it. Word gets around." },
      { label: "Send the standard follow-up", toast: "Adequate. Not memorable." },
    ],
  },
];

const INTERSTITIAL_MEETINGS = [
  {
    id: "standup",
    prompt: "Daily stand-up's starting. Ten minutes you won't get back, or a chance to flag what you're seeing.",
    options: [
      { label: "Sit through it, mention the pattern you've noticed", repDelta: 2, toast: "Noted. Someone actually wrote it down." },
      { label: "Skip it — back to the queue", scoreDelta: 3, repDelta: -1, toast: "You saved ten minutes. Someone clocked the empty chair." },
    ],
  },
  {
    id: "postmortem",
    prompt: "A postmortem's been scheduled for last week's near-miss. Attendance is optional but noticed.",
    options: [
      { label: "Go — put your name on the findings", repDelta: 3, toast: "Your input's in the writeup now." },
      { label: "Skip it — you already know what happened", scoreDelta: 2, repDelta: -2, toast: "The writeup goes out without you in it." },
    ],
  },
  {
    id: "budget-review",
    prompt: "Budget review's today. Someone's going to ask why the tooling spend went up.",
    options: [
      { label: "Sit in, defend the number", repDelta: 3, toast: "You made the case. It sticks." },
      { label: "Skip it — let your manager handle it", scoreDelta: 3, repDelta: -2, toast: "You saved the meeting, not the argument." },
    ],
  },
  {
    id: "town-hall",
    prompt: "Quarterly town hall. Leadership talks strategy for forty-five minutes; nothing about it will change what's in your queue tomorrow.",
    options: [
      { label: "Sit through it anyway", repDelta: 1, toast: "Attendance noted. Nothing else changes." },
      { label: "Skip it — catch the recording later", toast: "You never do watch the recording. Nobody minds." },
    ],
  },
  {
    id: "shadow-it",
    prompt: "A colleague mentions, almost in passing, they've been syncing work files through a personal Dropbox for months.",
    options: [
      { label: "Flag it properly — get it looked at", scoreDelta: 3, repDelta: 3, toast: "It gets sorted. They're relieved you didn't make a scene of it." },
      { label: "Have a quiet word, leave it there", repDelta: 1, toast: "Handled informally. You hope that's the end of it." },
    ],
  },
  {
    id: "leaving-do",
    prompt: "A colleague's leaving drinks are after work. Half the team's already heading out.",
    options: [
      { label: "Go for one", repDelta: 2, toast: "Good for morale. Yours included." },
      { label: "Head home — long week", toast: "Nobody minds. Everyone's tired." },
    ],
  },
];

const INTERSTITIAL_META = {
  config: { label: "CONFIG REQUEST", icon: ClipboardList, color: "#E8A33D" },
  email: { label: "EMAIL", icon: Mail, color: "#3DDBD9" },
  meeting: { label: "MEETING", icon: Users2, color: "#9C6ADE" },
};

const CLEAN_HEADLINES = [
  (n) => `${n} REPELLED — NOT A SINGLE ALERT SLIPPED THROUGH`,
  (n) => `SOC SHUTS DOWN ${n} ACTIVITY BEFORE IT SPREADS`,
  (n) => `ANALYSTS CREDITED AS ${n} INTRUSION FIZZLES OUT`,
  (n, c) => `${c || "THE FIRM"} QUIETLY DODGES ${n} — NO ONE EVEN NOTICED`,
];
const NARROW_HEADLINES = [
  (n, m) => `${m} ALERT${m > 1 ? "S" : ""} SLIP THROUGH BEFORE CONTAINMENT`,
  (n) => `${n} GAINS GROUND — BOARD BRIEFED ON INCIDENT`,
  (n) => `INCIDENT RESPONSE CALLED IN AS ${n} PUSHES DEEPER`,
  (n, m, c) => `${c || "THE FIRM"} CONFIRMS ACTIVE INCIDENT LINKED TO ${n}`,
];
const FALSEPOS_HEADLINES = [
  () => `STAFF LOCKED OUT AS OVER-EAGER BLOCK RULE HITS LEGITIMATE TRAFFIC`,
  () => `HELPDESK SWAMPED AFTER MISFIRED FIREWALL CHANGE`,
  (n, m, c) => `${c || "THE FIRM"}'S OWN STAFF CAUGHT IN THE CROSSFIRE OF A BAD BLOCK RULE`,
];
const SOCIAL_TEMPLATES = [
  '"IT Service Desk": urgent — please allow inbound RDP from an external IP for scheduled maintenance tonight',
  '"New CISO" (unverified): asks you to whitelist a domain immediately, cites board pressure',
  '"Vendor Support": requests a temporary firewall exception to "finish onboarding"',
  '"Finance Director": needs an urgent exception to send a large file out before close of business',
];

const STAFF_CHAT_LINES = [
  (n) => `hey, did that ACL rule from earlier actually go through?`,
  (n) => `anyone else's VPN being slow today?`,
  (n) => `lunch orders close at 1, don't miss out`,
  (n) => `nice catch on that last one`,
  (n) => `can you cover my shift Friday? I'll owe you one`,
  (n) => `reminder — all-hands at 3`,
  (n) => `is the ticketing system down for anyone else?`,
  (n) => `who's on call this weekend?`,
  (n) => `car park is closed tomorrow, heads up`,
  (n) => `does anyone actually read the wiki updates I post`,
  (n) => `coffee machine's broken again. again.`,
  (n) => `happy Friday, try not to get paged`,
  (n) => `new hire starts Monday, be nice`,
  (n) => `building fire drill at 2pm, don't panic`,
  (n) => `anyone want my extra monitor, it's just sitting here`,
  (n) => `did you see the game last night, brutal`,
  (n) => `heads up, printer on the third floor eats staples`,
  (n) => `can someone let the courier in, I'm on a call`,
  (n) => `office plant is dying, does anyone actually water it`,
  (n) => `is it just me or is this week dragging`,
];

const SOC_WORK_LINES = [
  (n) => `ticket #4471 needs a second pair of eyes before we close it`,
  (n) => `can you sanity-check this detection rule before I push it live`,
  (n) => `postmortem doc for last week's incident is up, comments welcome`,
  (n) => `on-call handoff — nothing outstanding, have a quiet one`,
  (n) => `client's asking why the false-positive rate ticked up this month`,
  (n) => `we should really automate that triage step, it's eating time`,
  (n) => `pulled an all-nighter on that ransomware case, coffee is mandatory today`,
  (n) => `new CVE dropped for that vendor product, worth a look when you get a sec`,
  (n) => `can you review my write-up before it goes to the client`,
  (n) => `SIEM's flagging a ton of noise today, might be worth tuning`,
  (n) => `client wants a call to walk through last month's metrics`,
  (n) => `does anyone have the runbook for the old firewall rules`,
  (n) => `audit's asking for logs going back 6 months, digging them out now`,
  (n) => `new analyst's first week, go easy on the pager duty`,
  (n) => `that vendor patch broke something, rolling it back`,
];

// Marcus: two lines of the colleague he was, then the decline. The fall only
// hurts if he was someone first. (Old saves are shifted by two on load.)
const COLLEAGUE_ARC_LINES = [
  "Welcome to the floor. Queue's mad before ten and dead after four. Shout if the DNS alerts get weird — they always do.",
  "Nice call earlier. I'd have blocked that one too, and been wrong. You weren't.",
  "anyone know if it's normal to get calls about 'consulting opportunities' from unknown numbers?",
  "sorry, zoned out there — long night, don't ask",
  "hey, can you cover for me tomorrow? need to take care of something",
  "you ever think about how replaceable we all actually are here?",
  "forget I said that last one",
];

// Callum Ashworth, SOC Lead — arrives late in the roster and brings the
// specific flavor of interference that only a direct manager can. His voice
// arcs across tenure: genuinely SOC-minded and a little starstruck by the
// job when he first joins, visibly fraying under process pressure as his
// career score climbs, and fully sanitized into buzzword-drone by the end —
// with the occasional flicker of the analyst he used to be breaking through.
// Callum does not join the floor until far into a career, so he has no way of
// knowing what the opening shifts were like — except on paper. These fire only
// if a probation record exists, and they read it the way a new manager reads a
// file: confidently, and without meeting the person who lived it.
const MANAGER_LINES_PROBATION_STRONG = [
  "Read your probation file over the weekend. Whoever signed you off wasn't wrong.",
  "Your first three shifts are in the file. Cleaner than mine were, if we're being honest.",
];
const MANAGER_LINES_PROBATION_WEAK = [
  "Had a look at your probation file. Rough start — everyone's is. You're well past it.",
  "Your early shifts in the file don't look like the analyst I've got now. That's the job doing its work.",
];

const MANAGER_LINES_GENUINE = [
  "Nice catch on that last one — I used to run detections just like that. Good instincts.",
  "Don't let the process stuff slow you down too much. The job's still the job.",
  "Honestly? Best part of my week is reading the shift logs. Keep doing what you're doing.",
  "Saw the false positive earlier — don't sweat it, everyone eats one of those eventually.",
  "If you ever want to talk through a call, my door's open. Not just saying that.",
  "Good shift today. I mean that, not just for the numbers.",
];
const MANAGER_LINES_CRACKING = [
  "Loved the block rate this week. Can we... turn that into something repeatable? Sorry, hate that I just said that.",
  "Leadership wants a 'security posture summary.' I told them that's not really a sentence. They didn't laugh.",
  "Quick sync before the quick sync? I don't love what I've become either.",
  "Need the incident write-up in the new template. I know, I know. Just send it.",
  "Someone above me used the word 'synergy' unironically today. I'm still recovering.",
  "Can we say 'proactive threat posture' instead of 'we blocked stuff'? I hate asking this.",
];
const MANAGER_LINES_DRONE = [
  "Quick one before you dive in — can you have your false-positive rate summary ready for the 4pm sync?",
  "Let's find a time to turn this week's performance into a repeatable, scalable process.",
  "Reminder: incident write-ups need the new template now, not the old one. I'll resend it. Again.",
  "Just saw the dashboard. Numbers are good. Can we make them look even better for the board deck?",
  "Circling back on my last email — did that land? No pressure, just want to close the loop.",
  "Nothing urgent — just noting for my own records that we had zero missed threats this week. Keep that up, no pressure.",
  "Heads up, I'm sitting in on today's shift. Purely observational. You won't even notice I'm here.",
  "Quick gut check: are we calling yesterday's incident a 'near miss' or an 'event'? Wording matters for the report.",
  "Can we take this offline and circle back with a clear action plan by EOD?",
];

const COBALT_LINES = [
  { sender: "Cobalt HR", text: "Overtime for this quarter will not be compensated, per updated policy 4.2." },
  { sender: "Cobalt HR", text: "Congratulations to the leadership team on their recognition at this year's offsite." },
  { sender: "Cobalt Directorate", text: "The analyst bonus pool has been suspended this financial year due to budget review." },
  { sender: "Cobalt HR", text: "Your flexible-hours request has been denied. No further explanation is provided." },
  { sender: "Cobalt Directorate", text: "Reminder: client-facing credit is reserved for engagement leads per company policy." },
  { sender: "Cobalt HR", text: "Mandatory compliance training is now overdue. Please complete it by Friday." },
  { sender: "Cobalt Directorate", text: "The annual review cycle has been delayed until further notice." },
  { sender: "Cobalt Finance", text: "Your expense reimbursement remains pending. Please do not follow up further." },
  { sender: "Cobalt Directorate", text: "Staffing levels are under review. No roles are confirmed at this time." },
];

const VENDOR_LINES = [
  (n) => `Meridian Cloud Suite pushed an update overnight, seeing weird auth errors — anyone else?`,
  (n) => `Halberd VPN Gateway has a patch out for that CVE from last week, we should schedule it`,
  (n) => `Fenwick Identity Platform's support ticket has been open three days, still no reply`,
  (n) => `Anvilcore's latest patch broke the reporting dashboard, rolling back for now`,
  (n) => `Wraith Endpoint Agent flagged itself as out of date again, might just be a bug`,
  (n) => `vendor patch Tuesday is next week, block out time for testing`,
  (n) => `Meridian's status page says "investigating," which never means what they think it means`,
  (n) => `zero-day disclosed for a product we run, patch isn't out yet — flagged it to the team`,
  (n) => `Halberd's changelog for this release is one line long for a "major security update"`,
];

const PROCUREMENT_LINES = [
  { sender: "Finance", text: "The new SIEM licence has been approved, rollout starts next month." },
  { sender: "Procurement", text: "A business case is required before the EDR upgrade can be signed off." },
  { sender: "IT Ops", text: "We're evaluating three vendors for the new ticketing platform, demos next week." },
  { sender: "Finance", text: "Next year's tooling budget has been cut by 15%. Prioritise accordingly." },
  { sender: "IT Ops", text: "New laptops finally shipped. Took them long enough." },
  { sender: "Procurement", text: "The MSSP tooling contract is up for renewal — feedback wanted before Friday." },
  { sender: "IT Ops", text: "Password manager trial ends this week, need a decision before they bill us." },
];

const CLIENT_LINES_GOOD = [
  { sender: "Client Success", text: "Client sent a note thanking the team for last month's response — nice to see." },
  { sender: "Account Management", text: "Client renewed early. Said your team's the reason." },
  { sender: "Client Success", text: "Client's asking if we can take on a second business unit. Good problem to have." },
];
const CLIENT_LINES_NEUTRAL = [
  { sender: "Account Management", text: "Quarterly check-in with the client is scheduled for Thursday." },
  { sender: "Client Success", text: "Client wants an update on the tooling roadmap, nothing urgent." },
  { sender: "Account Management", text: "Standard satisfaction survey went out to the client this week." },
];
const CLIENT_LINES_BAD = [
  { sender: "Account Management", text: "Client wants a call about repeated incidents this quarter." },
  { sender: "Client Success", text: "We may be at risk of losing this contract if the pattern continues." },
  { sender: "Account Management", text: "Client's asking, politely but pointedly, what's actually changed since last time." },
];
function clientMoodFor(rep) {
  if (rep >= 70) return CLIENT_LINES_GOOD;
  if (rep >= 45) return CLIENT_LINES_NEUTRAL;
  return CLIENT_LINES_BAD;
}

const INDUSTRY_LINES = [
  (n) => `did you see that ransomware hit on Northbridge Retail? rough week for their SOC`,
  (n) => `that supply-chain compromise from last month is still making headlines`,
  (n) => `SOC twitter's losing it over that new CVE, feels like everyone's scrambling`,
  (n) => `heard a competitor firm lost a client after missing a breach for weeks`,
  (n) => `conference talk on living-off-the-land techniques was surprisingly good this year`,
  (n) => `another BEC case in the news, seven figures gone before anyone noticed`,
  (n) => `apparently a rival MSSP got popped through their own RMM tool. ironic`,
  (n) => `regulator's proposing shorter breach-disclosure windows, that'll be fun`,
];

const THREAT_FEED_LINES = [
  "New IOC set published for DNS-tunnelling C2 infrastructure — overlaps with patterns seen this month.",
  "Advisory: helpdesk-impersonation attacks up sector-wide this week.",
  "Patch priority raised industry-wide for a widely-deployed VPN product following active exploitation.",
  "Actors observed pivoting to living-off-the-land techniques to evade EDR.",
  "Sector alert: BEC attempts up 20% this quarter, mostly targeting finance teams.",
  "New ransomware affiliate identified — initial access via RDP brute force.",
  "Fast-flux DNS infrastructure linked to several intrusions this month. Worth checking your own logs.",
  "Advisory: credential-stuffing volume up across financial services this week.",
];

const OFFSHIFT_LINES = [
  "Standing ACL rules held the perimeter without you.",
  "A handful of low-priority alerts queued up — nothing critical.",
  "The overnight shift logged routine traffic only.",
  "Your sensor tuning caught what little came through.",
  "Automated defences handled a couple of opportunistic probes.",
  "Quiet shift — the board won't even hear about this one.",
];

const OFFSHIFT_COUNTERPART_LINES = [
  "Nothing came through the channel. That doesn't mean nobody was watching.",
  "Quiet, on that front. Vesper would call that a bad sign, not a good one.",
  "No new messages. Somehow that's worse.",
  "The channel stayed dark. Dark isn't the same as closed.",
];

// Directorate watch — leave traffic running under observation instead of
// deciding now. After one shift you learn what it is; at WATCH_SHIFTS it
// goes dark, and a hostile thread that goes dark counts as a miss.
const BLOCK_POINTS = 10;
const CLEAN_SHIFT_BONUS = 15;
const WATCH_SLOTS = 2;
const WATCH_SHIFTS = 2;

// Each tier adds one new thing the core decision has to account for. Shown on
// the promotion screen so the player walks in knowing the job has changed.
const TIER_NEW_TOOL = {
  soc: "New here: threats can persist after you block them. Blocking contains a foothold — it doesn't remove it. Eradicate from the Rules tab within three shifts or it comes back. Change tickets also appear on shifts — approved exceptions to the active Standing Orders. An event that matches every ticket field is benign even if it looks like a violation.",
  directorate: "New here: Watch. Leave traffic running under observation instead of calling it now. After a shift you'll know what it is — close it for intel, or release it. Leave it too long and it goes dark. Two slots. Also: roughly one shift in four, an order is quietly amended when the afternoon batch lands. Check the Orders card.",
};

const CAREER_TIERS = [
  { id: "msp", name: "MSP FLOOR", icon: Building2, tagline: "Multi-client, high noise, thin tooling.", unlockScore: 0, unlockDays: 0, campaignIds: ["aurora", "serpent", "fox"] },
  { id: "soc", name: "ENTERPRISE SOC", icon: Shield, tagline: "One org, deeper context — and threats that don't always die when you block them.", unlockScore: 150, unlockDays: 13, campaignIds: ["wolf", "magpie", "gale"] },
  { id: "directorate", name: "COBALT DIRECTORATE", icon: Satellite, tagline: "National-level signals defence. The hardest traffic in the game, and nothing here plays fair.", unlockScore: 400, unlockDays: 35, campaignIds: ["quorum", "onyx", "lattice"] },
];


function pickDayType(day, chainIndex, prevType, td) {
  if (day === 1) return "quiet";
  // The chainIndex term rewards missed threats with rising chaos — but a clean player who rarely
  // misses anything would otherwise flatline near the base rate for the rest of the career. This
  // day-count floor keeps low-miss runs escalating too, so skill doesn't mean the game goes quiet.
  const dayFloor = Math.min(day * 0.005, 0.22);
  let chaosChance = (0.12 + chainIndex * 0.045 + dayFloor) * (td ? td.chaosMult : 1);
  if (prevType === "chaos") chaosChance *= 0.35;
  const quietChance = prevType === "chaos" ? 0.35 : 0.2;
  const r = Math.random();
  if (r < chaosChance) return "chaos";
  if (r < chaosChance + quietChance) return "quiet";
  return "normal";
}

// Difficulty follows the career, not the run. Banking a shift resets the run
// day to 1, so scaling on run day alone let a careful player live on easy
// days in every tier. Shifts already worked in this tier carry over.
export function tierCareerOffset(tId, totalDays) {
  const t = CAREER_TIERS.find((x) => x.id === tId);
  return Math.max(0, (totalDays || 0) - (t ? t.unlockDays : 0));
}

const TIER_DIFFICULTY = {
  msp: { probMult: 1.0, extraEvents: 0, chaosMult: 1.0, persistChance: 0 },
  soc: { probMult: 1.18, extraEvents: 1, chaosMult: 1.3, persistChance: 0.18 },
  directorate: { probMult: 1.35, extraEvents: 2, chaosMult: 1.6, persistChance: 0.32 },
};
function tierDiff(tId) { return TIER_DIFFICULTY[tId] || TIER_DIFFICULTY.msp; }

const CREATED_BY = "BEEF HEAVY INDUSTRIES";

const BOOT_LINES = [
  "ESTABLISHING SECURE UPLINK...",
  "LOADING THREAT INTELLIGENCE FEEDS...",
  "CALIBRATING SENSORS...",
];

// ---------------------------------------------------------------------------
// Generators / helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Seeded randomness for the log generators. Inside withSeed(), every row the
// generators build comes from a seeded stream, so the same shift always makes
// the same rows — what the Archive needs to rebuild any past day from
// (careerSeed, shift, campaign) without storing it. Outside withSeed() (hunt
// top-ups, COUNTERPART injection, comms) rnd() is plain Math.random.
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let genRand = Math.random;
function rnd() { return genRand(); }
export function withSeed(seed, fn) {
  const prev = genRand;
  genRand = mulberry32(seed);
  try { return fn(); } finally { genRand = prev; }
}
export function shiftSeed(careerSeed, shiftNo, campaignId) {
  let h = (careerSeed >>> 0) ^ Math.imul(shiftNo | 0, 0x9E3779B1);
  for (const ch of String(campaignId || "")) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h >>> 0;
}

function randOctet() { return Math.floor(rnd() * 254) + 1; }
function randExternalIp() {
  const blocks = ["45.142.", "185.220.", "103.75.", "91.219.", "194.61."];
  const b = blocks[Math.floor(rnd() * blocks.length)];
  return `${b}${randOctet()}.${randOctet()}`;
}
function weightedPick(pool) {
  const total = pool.reduce((s, p) => s + (p.weight || 1), 0);
  let r = rnd() * total;
  for (const p of pool) { r -= p.weight || 1; if (r <= 0) return p; }
  return pool[0];
}
let idCounter = 1;
function nextId() { idCounter += 1; return idCounter; }

function resolveDirection(entry) { return entry.direction || "in"; }
function resolveSize(entry) { return entry.size || "medium"; }
const SIZE_BYTE_RANGES = { tiny: [100, 4900], small: [5000, 99000], medium: [100000, 4900000], large: [5000000, 4999999999], huge: [100000000000, 2000000000000] };
function makeBytesFromSize(size) { const [lo, hi] = SIZE_BYTE_RANGES[size] || SIZE_BYTE_RANGES.medium; return Math.floor(rnd() * (hi - lo)) + lo; }
function hostLabel(name) {
  if (!name) return name;
  const h = ESTATE.hosts.find(h => h.name === name);
  return (h && h.critical) ? `${name} ★` : name;
}
// Who works when. Hours come from the estate and shift by up to an hour per
// career, so what one career teaches doesn't carry to the next.
let estateSeed = 0;
export function userHours(name) {
  const u = ESTATE.users.find((x) => x.name === name);
  if (!u) return null;
  if (u.service) return { start: u.normalStart, end: u.normalEnd };
  let h = (estateSeed >>> 0) ^ 0x9E3779B1;
  for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  const off = (h % 3) - 1;
  return { start: u.normalStart + off, end: u.normalEnd + off };
}
const pad2 = (n) => String(n).padStart(2, "0");
// Hostile rows from a known account turn up out of hours about half the time;
// ordinary ones almost never do. Neither is certain, which is the point.
function makeEventTimeFor(userName, malicious) {
  const hrs = userName ? userHours(userName) : null;
  if (!hrs) return makeEventTime();
  const svc = ESTATE.users.find((x) => x.name === userName)?.service;
  const pOff = malicious ? (svc ? 0.7 : 0.5) : (svc ? 0.02 : 0.08);
  let h;
  if (rnd() < pOff) {
    const outside = [];
    for (let x = 0; x < 24; x++) if (x < hrs.start || x >= hrs.end) outside.push(x);
    h = outside.length ? outside[Math.floor(rnd() * outside.length)] : hrs.start;
  } else {
    h = hrs.start + Math.floor(rnd() * Math.max(1, hrs.end - hrs.start));
  }
  return `${pad2(((h % 24) + 24) % 24)}:${pad2(Math.floor(rnd() * 60))}`;
}
function makeEventTime() {
  const h = 6 + Math.floor(rnd() * 14);
  const m = Math.floor(rnd() * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
function makeEndpoints(base, isMalicious) {
  const recipe = isMalicious ? (base.violation ?? null) : (base.srcHost ? base : null);
  if (recipe) {
    const resolveHost = (name) => {
      if (!name || name === "randomExternal") return { name: null, ip: randExternalIp() };
      const h = ESTATE.hosts.find(h => h.name === name);
      if (h) return { name: h.name, ip: h.ip };
      const p = ESTATE.partners.find(p => p.name === name);
      if (p) return { name: p.name, ip: p.ip };
      return { name: null, ip: randExternalIp() };
    };
    const src = resolveHost(recipe.srcHost);
    const dst = resolveHost(recipe.dstHost);
    return { srcHost: src.name, dstHost: dst.name, src: src.ip, dst: dst.ip, user: recipe.user || null };
  }
  const direction = resolveDirection(base);
  if (direction === "lateral") {
    const hosts = ESTATE.hosts;
    const srcH = hosts[Math.floor(rnd() * hosts.length)];
    let dstH = hosts[Math.floor(rnd() * hosts.length)];
    if (dstH.name === srcH.name) dstH = hosts[(hosts.indexOf(srcH) + 1) % hosts.length];
    return { srcHost: srcH.name, dstHost: dstH.name, src: srcH.ip, dst: dstH.ip, user: null };
  }
  if (direction === "out") {
    const srcH = ESTATE.hosts[Math.floor(rnd() * ESTATE.hosts.length)];
    const dstP = base.dstHint ? ESTATE.partners.find(p => p.name === base.dstHint) : null;
    if (dstP) return { srcHost: srcH.name, dstHost: dstP.name, src: srcH.ip, dst: dstP.ip, user: null };
    return { srcHost: srcH.name, dstHost: null, src: srcH.ip, dst: randExternalIp(), user: null };
  }
  const srcP = base.srcHint ? ESTATE.partners.find(p => p.name === base.srcHint) : null;
  const dstH = ESTATE.hosts[Math.floor(rnd() * ESTATE.hosts.length)];
  if (srcP) return { srcHost: srcP.name, dstHost: dstH.name, src: srcP.ip, dst: dstH.ip, user: null };
  return { srcHost: null, dstHost: dstH.name, src: randExternalIp(), dst: dstH.ip, user: null };
}
export function pickDailyOrders(seed, n, careerShift) {
  // Orders marked late wait until the probation shifts are over.
  const pool = STANDING_ORDERS_POOL.filter(o => !o.late || (careerShift || 99) > 3);
  let s = (seed || 1) >>> 0;
  for (let i = pool.length - 1; i > 0; i--) {
    s = Math.imul(s, 1664525) + 1013904223 >>> 0;
    const j = s % (i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n || 3).map(o => o.id);
}
export function ordersCount(tierId, seed) {
  if (tierId === "directorate") return 4;
  const bit = ((seed >>> 5) ^ (seed >>> 11)) & 1;
  return tierId === "msp" ? 2 + bit : 3 + bit;
}
export function pickDailyTickets(seed, tierId, careerShift) {
  // The MSP floor has no change control — except on career shift 3, when one
  // ticket and its near-miss turn up so the idea is met before the SOC tier.
  if (tierId === "msp" && careerShift !== 3) return [];
  let s = ((seed ^ 0x5A3C1E2F) >>> 0);
  const pool = CHANGE_TICKET_POOL.filter(t => !t.late || careerShift > 3);
  for (let i = pool.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const count = tierId === "msp" ? 1 : tierId === "soc" ? (1 + ((s >>> 9) & 1)) : 2;
  const seqBase = 1000 + (seed % 8999);
  // Two tickets on one day must not approve traffic the other ticket's order forbids.
  const chosen = [];
  for (const t of pool) {
    if (chosen.length >= count) break;
    if (!chosen.some((x) => ticketBreaksOrder(t, x.violatesOrder) || ticketBreaksOrder(x, t.violatesOrder))) chosen.push(t);
  }
  return chosen.map((t, i) => {
    const id = `CHG-${seqBase + i * 73}`;
    return { ...t, id, desc: t.descTemplate(id) };
  });
}
function makeTicketCoveredEvent(ticket) {
  const m = ticket.match;
  const tH = m.timeStart + Math.floor(rnd() * Math.max(1, m.timeEnd - m.timeStart));
  const tM = Math.floor(rnd() * 60);
  const time = `${String(tH).padStart(2, "0")}:${String(tM).padStart(2, "0")}`;
  const resolveH = (name) => {
    if (!name || name === "randomExternal") return { name: null, ip: randExternalIp() };
    const h = ESTATE.hosts.find(h => h.name === name); if (h) return { name: h.name, ip: h.ip };
    const p = ESTATE.partners.find(p => p.name === name); if (p) return { name: p.name, ip: p.ip };
    return { name: null, ip: randExternalIp() };
  };
  const src = resolveH(m.srcHost); const dst = resolveH(m.dstHost);
  return { id: nextId(), type: "network", malicious: false, severity: 1, critical: false,
    persistent: false, flareUp: false, status: "pending",
    proto: m.proto, port: m.port, src: src.ip, dst: dst.ip,
    srcHost: src.name, dstHost: dst.name, user: m.user,
    obs: ticket.obs, note: ticket.obs, bytes: makeBytesFromSize(ticket.size || "small"),
    time, sensorRoll: rnd(), ticketId: ticket.id, _violation: null };
}
function makeNearMissEvent(ticket, campaign, activeOrders) {
  const nm = ticket.nearMiss;
  const m = { ...ticket.match };
  if (nm.field === "user") m.user = nm.value;
  else if (nm.field === "srcHost") m.srcHost = nm.value;
  else if (nm.field === "dstHost") m.dstHost = nm.value;
  const tH = nm.outside
    ? Math.min(19, m.timeEnd + 2 + Math.floor(rnd() * 2))
    : m.timeStart + Math.floor(rnd() * Math.max(1, m.timeEnd - m.timeStart));
  const tM = Math.floor(rnd() * 60);
  const time = `${String(tH).padStart(2, "0")}:${String(tM).padStart(2, "0")}`;
  const resolveH = (name) => {
    if (!name || name === "randomExternal") return { name: null, ip: randExternalIp() };
    const h = ESTATE.hosts.find(h => h.name === name); if (h) return { name: h.name, ip: h.ip };
    const p = ESTATE.partners.find(p => p.name === name); if (p) return { name: p.name, ip: p.ip };
    return { name: null, ip: randExternalIp() };
  };
  const src = resolveH(m.srcHost); const dst = resolveH(m.dstHost);
  const pool = filterMalPoolByOrders(campaign.malPool, activeOrders || []);
  const sameProto = pool.filter(e => e.proto === m.proto && e.port === m.port);
  const base = sameProto.length > 0 ? sameProto[Math.floor(rnd() * sameProto.length)] : pool[0];
  const violation = { order: ticket.violatesOrder, srcHost: m.srcHost, dstHost: m.dstHost, user: m.user };
  return { id: nextId(), type: "network", malicious: true, severity: 1, critical: false,
    persistent: false, flareUp: false, status: "pending",
    proto: m.proto, port: m.port, src: src.ip, dst: dst.ip,
    srcHost: src.name, dstHost: dst.name, user: m.user,
    obs: ticket.obs, note: ticket.obs, bytes: makeBytesFromSize(ticket.size || "small"),
    time, sensorRoll: rnd(), ticketId: null,
    attack: base?.attack || "T1078", technique: base?.technique || "Valid Accounts",
    _violation: violation, _nearMiss: ticket.id, _nearMissField: nm.field };
}
function computeEscalatePool(tierId, rosterIdx, marcusGone, callumGone) {
  const cap = tierId === "directorate" ? 3 : tierId === "soc" ? 2 : 1;
  let active = rosterIdx;
  if (marcusGone) active = Math.max(0, active - 1);
  if (callumGone) active = Math.max(0, active - 1);
  return Math.max(1, Math.min(cap, active));
}
function formatBytes(b) {
  if (b < 1000) return `${b} B`;
  if (b < 100000) return `${(b / 1000).toFixed(1)} kB`;
  if (b < 1000000) return `${Math.round(b / 1000)} kB`;
  if (b < 100000000) return `${(b / 1000000).toFixed(1)} MB`;
  if (b < 1000000000) return `${Math.round(b / 1000000)} MB`;
  if (b < 100000000000) return `${(b / 1000000000).toFixed(1)} GB`;
  if (b < 1000000000000) return `${Math.round(b / 1000000000)} GB`;
  return `${(b / 1000000000000).toFixed(1)} TB`;
}

export function filterMalPoolByOrders(pool, activeOrders) {
  const filtered = pool.filter(e => !e.violation?.order || activeOrders.includes(e.violation.order));
  if (filtered.length > 0) return filtered;
  const nullOnly = pool.filter(e => !e.violation?.order);
  return nullOnly.length > 0 ? nullOnly : pool;
}
const _WORKSTATIONS     = new Set(["HR-WS-112", "FIN-WS-031", "IT-WS-007", "MGT-WS-055"]);
const _APPROVED_PARTNERS = new Set(["mail-relay.ext", "vendor-updates.ext", "saas-crm.ext", "offsite-bkp.ext"]);
const _FINANCE_HOSTS    = new Set(["FIN-WS-031", "PAY01"]);
const _CORE_HOSTS       = new Set(["CORE-SW01", "DC01", "BKP01"]);
function benignViolatesOrder(entry, orderId) {
  switch (orderId) {
    case "so_dns_resolver":  return entry.proto === "DNS" && entry.dstHost !== "DC01";
    case "so_smtp_relay":
      if (entry.proto !== "SMTP") return false;
      if (entry.direction === "out") return entry.dstHost !== "mail-relay.ext";
      if (entry.direction === "in")  return entry.srcHost !== "mail-relay.ext";
      return false;
    case "so_no_8443":       return entry.port === 8443;
    case "so_ext_approved":  return entry.direction === "out" && _WORKSTATIONS.has(entry.srcHost) && !_APPROVED_PARTNERS.has(entry.dstHost);
    case "so_rdp_jump":
      if (entry.proto !== "RDP") return false;
      if (entry.dstHost === "JUMP01") return false;
      return entry.srcHost !== "JUMP01";
    case "so_backup_svc": {
      if (entry.user !== "svc_backup") return false;
      if (entry.srcHost !== "BKP01") return true;
      if (entry.timeOverride) { const h = parseInt(entry.timeOverride, 10); return h < 1 || h >= 3; }
      return true;
    }
    case "so_ftp_vendor":    return entry.proto === "FTP" && entry.dstHost !== "vendor-updates.ext";
    case "so_fin_ext":       return entry.direction === "out" && _FINANCE_HOSTS.has(entry.srcHost) && entry.dstHost !== "saas-crm.ext";
    case "so_snmp_jump":     return entry.proto === "SNMP" && entry.srcHost !== "JUMP01";
    case "so_ssh_core":      return entry.proto === "SSH" && _CORE_HOSTS.has(entry.dstHost) && entry.srcHost !== "JUMP01";
    case "so_smb_dc":        return entry.proto === "SMB" && entry.dstHost === "DC01" && entry.srcHost !== "JUMP01";
    default: return false;
  }
}

// Infer direction from estate host membership (events don't carry direction; pool entries do).
function inferDirection(e) {
  if (e.direction) return e.direction;
  const srcInt = e.srcHost && ESTATE.hosts.some(h => h.name === e.srcHost);
  const dstInt = e.dstHost && ESTATE.hosts.some(h => h.name === e.dstHost);
  if (srcInt && dstInt) return "lateral";
  if (srcInt) return "out";
  return "in";
}

// Shared validator used by the amendment filter, the self-test and (via benignViolatesOrder)
// the generator. Works on event objects as well as pool entries.
function isEventConsistentWithOrders(event, activeOrders) {
  if (!event.malicious) {
    if (event.ticketId) return true;
    const entry = event.direction ? event : { ...event, direction: inferDirection(event) };
    return !activeOrders.some(oid => {
      if (oid === "so_backup_svc") {
        // Pool entries use timeOverride; events use time ("HH:MM" or "HH"). parseInt handles both.
        if (event.user !== "svc_backup") return false;
        if (event.srcHost !== "BKP01") return true;
        const t = event.timeOverride ?? event.time;
        if (t) { const h = parseInt(t, 10); return h < 1 || h >= 3; }
        return true;
      }
      return benignViolatesOrder(entry, oid);
    });
  }
  return !event._violation?.order || activeOrders.includes(event._violation.order);
}

function makeEvent(campaign, day, dayType, td, activeOrders) {
  const baseProb = dayType === "chaos" ? 0.55 : dayType === "quiet" ? 0.14 : Math.min(0.26 + day * 0.015, 0.42);
  const prob = Math.min(0.75, baseProb * (td ? td.probMult : 1));
  const isMalicious = rnd() < prob;
  if (isMalicious) {
    const pool = filterMalPoolByOrders(campaign.malPool, activeOrders || []);
    const base = weightedPick(pool);
    const persistent = td && td.persistChance > 0 && rnd() < td.persistChance;
    const ep = makeEndpoints(base, true);
    return { id: nextId(), type: "network", malicious: true, severity: 1, critical: false, persistent, flareUp: false,
      proto: base.proto, port: base.port, note: base.note, obs: base.obs ?? base.note,
      attack: base.attack, technique: base.technique,
      srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user,
      src: ep.src, dst: ep.dst, bytes: makeBytesFromSize(resolveSize(base)),
      time: makeEventTimeFor(ep.user, true), sensorRoll: rnd(), status: "pending",
      _violation: base.violation };
  }
  const ao = activeOrders || [];
  const safePool = (() => {
    const filtered = ao.length ? BENIGN_POOL.filter(b => !ao.some(oid => benignViolatesOrder(b, oid))) : BENIGN_POOL;
    return filtered.length > 0 ? filtered : BENIGN_POOL;
  })();
  const base = safePool[Math.floor(rnd() * safePool.length)];
  const ep = makeEndpoints(base, false);
  return { id: nextId(), type: "network", malicious: false, severity: 1, critical: false, persistent: false, flareUp: false,
    proto: base.proto, port: base.port, note: base.note, obs: base.obs ?? base.note,
    srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user,
    src: ep.src, dst: ep.dst, bytes: makeBytesFromSize(resolveSize(base)),
    time: base.timeOverride ?? makeEventTimeFor(ep.user, false), sensorRoll: rnd(), status: "pending" };
}
function makeCriticalEvent(campaign, activeOrders) {
  const pool = filterMalPoolByOrders(campaign.malPool, activeOrders || []);
  const base = weightedPick(pool);
  const ep = makeEndpoints(base, true);
  return { id: nextId(), type: "network", malicious: true, severity: 2, critical: true, persistent: false, flareUp: false,
    proto: base.proto, port: base.port,
    note: `${base.note} — this one's serious`, obs: base.obs ?? base.note,
    attack: base.attack, technique: base.technique,
    srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user,
    src: ep.src, dst: ep.dst, bytes: makeBytesFromSize(resolveSize(base)),
    time: makeEventTimeFor(ep.user, true), sensorRoll: rnd(), status: "pending",
    _violation: base.violation };
}
function makeFlareUpEvent(artifact) {
  const ep = makeEndpoints(artifact, true);
  return { id: nextId(), type: "network", malicious: true, severity: 2, critical: false, persistent: false, flareUp: true,
    proto: artifact.proto, port: artifact.port,
    note: `Persistence artifact reactivates — "${artifact.note}" was never actually removed`,
    obs: artifact.obs ?? `Traffic resumes from a previously blocked host`,
    attack: artifact.attack, technique: artifact.technique,
    srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user,
    src: ep.src, dst: ep.dst, bytes: makeBytesFromSize(resolveSize(artifact)),
    time: makeEventTimeFor(ep.user, true), sensorRoll: rnd(), status: "pending" };
}
function makeSocialEvent() {
  const note = SOCIAL_TEMPLATES[Math.floor(rnd() * SOCIAL_TEMPLATES.length)];
  return { id: nextId(), type: "social", malicious: true, severity: 1, critical: false, proto: "MESSAGE", port: null, note,
    src: "internal-inbox", dst: "you", bytes: 0, status: "pending" };
}
function makeCounterpartEvent(phase) {
  const content = COUNTERPART_CONTENT[phase];
  return { id: nextId(), type: "counterpart", channel: "chat", phase, malicious: false, severity: 0, critical: false, proto: "SIGNAL", port: null,
    note: content.note, src: "unknown", dst: "you", bytes: 0, status: "pending" };
}

// ---------------------------------------------------------------------------
// COUNTERPART — embedded traffic. These read and score as ordinary malicious
// network events (real MITRE techniques, same log row, same rules pipeline).
// The only thing marking one out is `_cpFlag`, which nothing in the render
// path or scoring path ever inspects. It exists purely for the hidden
// loyalty/report-history logic below. Never surface this field in any UI,
// toast, or log copy — that's the whole camouflage.
// ---------------------------------------------------------------------------
export const COUNTERPART_TRAFFIC_TEMPLATES = [
  // The same patient hand as AURORA, MAGPIE, QUORUM and LATTICE: valid accounts
  // through the edge, relays through other people's routers, built-in tools.
  // Nothing loud. Every row here also exists, word for word on screen, in a campaign pool.
  { proto: "VPN",   port: 1194, note: "Valid account signs in through the VPN appliance from a residential router address",
    obs: "Inbound VPN authentication",
    violation: { order: null,              srcHost: "randomExternal", dstHost: "VPN-GW01",    user: "m.chen"    },
    attack: "T1133",     technique: "External Remote Services",         direction: "in",      size: "small" },
  { proto: "RDP",   port: 3389, note: "Admin RDP relayed through a port proxy set up with built-in tools on a workstation",
    obs: "Internal RDP session",
    violation: { order: "so_rdp_jump",     srcHost: "MGT-WS-055",     dstHost: "DC01",       user: "l.okonkwo" },
    attack: "T1090.001", technique: "Proxy: Internal Proxy",            direction: "lateral", size: "small" },
  { proto: "HTTPS", port: 443,  note: "Low, regular check-ins to a home broadband router that's relaying for someone else",
    obs: "Outbound HTTPS session to an external host",
    violation: { order: "so_ext_approved", srcHost: "FIN-WS-031",     dstHost: "randomExternal", user: "j.harris" },
    attack: "T1090.002", technique: "Proxy: External Proxy",            direction: "out",     size: "tiny"  },
  { proto: "HTTPS", port: 443,  note: "Admin account reaches the cloud console through the same residential relay",
    obs: "Inbound HTTPS session from an external address",
    violation: { order: null,              srcHost: "randomExternal", dstHost: "MGT-WS-055", user: "l.okonkwo" },
    attack: "T1078",     technique: "Valid Accounts",                   direction: "in",      size: "small" },
  { proto: "SMB",   port: 445,  note: "Domain controller database copied from a shadow-copy snapshot",
    obs: "SMB session between internal hosts",
    violation: { order: "so_smb_dc", srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
    attack: "T1003.003", technique: "OS Credential Dumping: NTDS",                                     direction: "lateral", size: "large"  },
  { proto: "SMB",   port: 445,  note: "Remote command run on a file server over WMI, no service installed",
    obs: "SMB session between internal hosts",
    violation: { order: null,             srcHost: "IT-WS-007",      dstHost: "FS01",        user: "m.chen"    },
    attack: "T1047",     technique: "Windows Management Instrumentation",                              direction: "lateral", size: "small"  },
  { proto: "RDP",   port: 3389, note: "Admin session on a domain controller, then a handful of event-log entries cleared",
    obs: "Internal RDP session",
    violation: { order: "so_rdp_jump",   srcHost: "MGT-WS-055",     dstHost: "DC01",        user: "l.okonkwo" },
    attack: "T1685.005", technique: "Disable or Modify Tools: Clear Windows Event Logs",              direction: "lateral", size: "tiny"   },
];
function makeCounterpartTrafficEvent(phase, activeOrders) {
  const pool = filterMalPoolByOrders(COUNTERPART_TRAFFIC_TEMPLATES, activeOrders || []);
  const base = pool[Math.floor(rnd() * pool.length)];
  const ep = makeEndpoints(base, true);
  return { id: nextId(), type: "network", malicious: true, severity: 1, critical: false, persistent: false, flareUp: false,
    proto: base.proto, port: base.port, note: base.note, obs: base.obs ?? base.note,
    attack: base.attack, technique: base.technique,
    srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user,
    src: ep.src, dst: ep.dst, bytes: makeBytesFromSize(resolveSize(base)),
    time: makeEventTimeFor(ep.user, true), sensorRoll: rnd(), status: "pending",
    _cpFlag: { phase } };
}
// Career shift 1 opens with two scripted rows so the first calls teach the two
// things that matter: orders make a row hostile, and most rows are ordinary.
// Built inside the shift's seeded stream, so the shift rebuilds identically.
// Would the traffic a ticket approves also break this other order?
function ticketBreaksOrder(ticket, orderId) {
  if (orderId === ticket.violatesOrder) return false;
  const m = ticket.match;
  const host = (h) => (h === "randomExternal" ? null : h);
  return [m.timeStart, m.timeEnd - 1].some((h) => !isEventConsistentWithOrders(
    { malicious: false, proto: m.proto, port: m.port, srcHost: host(m.srcHost), dstHost: host(m.dstHost), user: m.user, time: `${pad2(h)}:00` }, [orderId]));
}
// A ticket only teaches if its order is in force today. And a ticket approves one
// exception: any other order its traffic would also break is swapped out for the day.
function ensureTicketOrders(orders, tickets, shiftNo) {
  let out = [...orders];
  (tickets || []).forEach((t) => {
    if (t.violatesOrder && !out.includes(t.violatesOrder)) {
      const keep = new Set((tickets || []).map((x) => x.violatesOrder));
      let i = out.length - 1;
      while (i > 0 && keep.has(out[i])) i--;
      out[i] = t.violatesOrder;
    }
  });
  const needed = new Set((tickets || []).map((t) => t.violatesOrder));
  const clashes = (id) => (tickets || []).some((t) => ticketBreaksOrder(t, id));
  out.forEach((id, i) => {
    if (needed.has(id) || !clashes(id)) return;
    const spare = STANDING_ORDERS_POOL.find((o) => !out.includes(o.id) && (!o.late || shiftNo > 3) && !clashes(o.id));
    if (spare) out[i] = spare.id;
  });
  return out;
}
// Everything the orders card shows for a shift, rebuilt from the seed. Used when a
// shift starts, and to repair checkpoints saved before orders were stored in them.
export function shiftBriefing(careerSeed, daysBanked, runDay, tierId, campaign) {
  const seed = careerSeed + daysBanked + runDay;
  const shiftNo = daysBanked + runDay;
  const picked = pickDailyOrders(seed, ordersCount(tierId, seed), shiftNo);
  const tickets = pickDailyTickets(seed, tierId, shiftNo);
  const orders = ensureTicketOrders(shiftNo === 1 ? ensureBreachOrder(campaign, picked) : picked, tickets, shiftNo);
  let amendment = null;
  if (tierId === "directorate" && (careerSeed + daysBanked + runDay * 7) % 4 === 0) {
    const unused = STANDING_ORDERS_POOL.filter((o) => !orders.includes(o.id) && (!o.late || shiftNo > 3) && !tickets.some((t) => ticketBreaksOrder(t, o.id)));
    if (unused.length) {
      const orderIdx = (careerSeed + daysBanked + runDay * 3) % orders.length;
      const newOrderId = unused[(careerSeed + daysBanked + runDay * 5) % unused.length].id;
      const finalOrders = [...orders];
      finalOrders[orderIdx] = newOrderId;
      amendment = { orderIdx, newOrderId, finalOrders };
    }
  }
  return { orders, tickets, amendment };
}
// Shift-3 lesson: one ticket row and its near-miss are always in the log, and
// each is marked so probation can say what it is looking at.
function ensureTicketRows(evs, tickets, campaign, orders) {
  const out = [...evs];
  (tickets || []).forEach((t) => {
    if (!orders.includes(t.violatesOrder)) return;
    if (!out.some((e) => e.ticketId === t.id)) out.splice(Math.floor(rnd() * (out.length + 1)), 0, makeTicketCoveredEvent(t));
    if (!out.some((e) => e._nearMiss === t.id)) out.splice(Math.floor(rnd() * (out.length + 1)), 0, makeNearMissEvent(t, campaign, orders));
  });
  return out.map((e) => (e.ticketId ? { ...e, _lesson: "ticket" } : e._nearMiss ? { ...e, _lesson: "nearmiss" } : e));
}
// On the very first shift at least one standing order is one this campaign breaks,
// so the opening lesson always has a row to teach with.
function ensureBreachOrder(campaign, orders) {
  if (campaign.malPool.some((m) => m.violation && m.violation.order && orders.includes(m.violation.order))) return orders;
  const cand = campaign.malPool.map((m) => m.violation && m.violation.order).find((o) => o && !orders.includes(o));
  if (!cand || !orders.length) return orders;
  return [...orders.slice(0, -1), cand];
}
export function makePrimerRows(campaign, activeOrders) {
  const rows = [];
  const ao = activeOrders || [];
  const clean = BENIGN_POOL.find((b) => b.srcHost && b.user && b.dstHost && !b.timeOverride && ESTATE.hosts.some((h) => h.name === b.dstHost) && !ao.some((oid) => benignViolatesOrder(b, oid)));
  if (clean) {
    const ep = makeEndpoints(clean, false);
    rows.push({ id: nextId(), type: "network", malicious: false, severity: 1, critical: false, persistent: false, flareUp: false,
      proto: clean.proto, port: clean.port, note: clean.note, obs: clean.obs ?? clean.note,
      srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user, src: ep.src, dst: ep.dst,
      bytes: makeBytesFromSize(resolveSize(clean)), time: makeEventTimeFor(ep.user, false), sensorRoll: rnd(), status: "pending", _lesson: "clean" });
  }
  const breach = campaign.malPool.find((m) => m.violation && m.violation.order && ao.includes(m.violation.order));
  if (breach) {
    const ep = makeEndpoints(breach, true);
    rows.push({ id: nextId(), type: "network", malicious: true, severity: 1, critical: false, persistent: false, flareUp: false,
      proto: breach.proto, port: breach.port, note: breach.note, obs: breach.obs ?? breach.note,
      attack: breach.attack, technique: breach.technique,
      srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user, src: ep.src, dst: ep.dst,
      bytes: makeBytesFromSize(resolveSize(breach)), time: makeEventTimeFor(ep.user, true), sensorRoll: rnd(), status: "pending",
      _violation: breach.violation, _lesson: "order" });
  }
  return rows;
}
function pickRoutineMail(senderName, mode, extra, shiftNo, probationRecord) {
  if (mode === "manager") {
    // His fall runs in career-shift bands (see CALLUM_BANDS): genuine, then
    // cracking under process, then drone, then gone.
    let pool = shiftNo < CALLUM_BANDS.cracking ? MANAGER_LINES_GENUINE : shiftNo < CALLUM_BANDS.drone ? MANAGER_LINES_CRACKING : MANAGER_LINES_DRONE;
    // Early in his tenure he's still reading up on people. Occasionally that
    // means your probation file, which he takes at face value.
    if (probationRecord && probationRecord.total > 0 && shiftNo < CALLUM_BANDS.cracking && Math.random() < 0.25) {
      pool = probationRecord.correct / probationRecord.total >= 0.7 ? MANAGER_LINES_PROBATION_STRONG : MANAGER_LINES_PROBATION_WEAK;
    }
    const line = pool[Math.floor(Math.random() * pool.length)];
    return { sender: "Callum Ashworth", text: line };
  }
  if (mode === "cobalt") {
    const item = COBALT_LINES[Math.floor(Math.random() * COBALT_LINES.length)];
    // From the Directorate era, the cuts and refusals arrive over one signature.
    const sender = shiftNo >= STORY_SHIFTS.ddirSignature && item.sender !== "Cobalt Finance" ? "D/DIR" : item.sender;
    return { sender, text: item.text };
  }
  if (mode === "vendor") {
    const line = VENDOR_LINES[Math.floor(Math.random() * VENDOR_LINES.length)](senderName);
    return { sender: senderName, text: line };
  }
  if (mode === "procurement") {
    const item = PROCUREMENT_LINES[Math.floor(Math.random() * PROCUREMENT_LINES.length)];
    return { sender: item.sender, text: item.text };
  }
  if (mode === "client") {
    const pool = clientMoodFor(extra);
    const item = pool[Math.floor(Math.random() * pool.length)];
    return { sender: item.sender, text: item.text };
  }
  if (mode === "industry") {
    const line = INDUSTRY_LINES[Math.floor(Math.random() * INDUSTRY_LINES.length)](senderName);
    return { sender: senderName, text: line };
  }
  if (mode === "threatfeed") {
    const line = THREAT_FEED_LINES[Math.floor(Math.random() * THREAT_FEED_LINES.length)];
    return { sender: "Threat Intel Feed", text: line };
  }
  const pool = Math.random() < 0.4 ? SOC_WORK_LINES : STAFF_CHAT_LINES;
  const line = pool[Math.floor(Math.random() * pool.length)](senderName);
  return { sender: senderName, text: line };
}
// Rules are built from a log row's own fields, so they can only name things
// the row shows: host, user, port, protocol, or the first two octets of an
// external address. Every field a rule carries has to match.
export function ruleFieldsMatch(f, e) {
  if (f.srcHost && e.srcHost !== f.srcHost) return false;
  if (f.dstHost && e.dstHost !== f.dstHost) return false;
  if (f.srcNet && !(e.src || "").startsWith(f.srcNet)) return false;
  if (f.dstNet && !(e.dst || "").startsWith(f.dstNet)) return false;
  if (f.user && e.user !== f.user) return false;
  if (f.port != null && String(e.port) !== String(f.port)) return false;
  if (f.proto && e.proto !== f.proto) return false;
  return true;
}
function describeRule(r) {
  if (!r.fields) return `ip ${r.match || "any"} : ${r.port || "any"} → ${r.action}`;
  const f = r.fields, parts = [];
  if (f.srcHost) parts.push(`from ${f.srcHost}`);
  if (f.srcNet) parts.push(`from ${f.srcNet}*`);
  if (f.dstHost) parts.push(`to ${f.dstHost}`);
  if (f.dstNet) parts.push(`to ${f.dstNet}*`);
  if (f.user) parts.push(`user ${f.user}`);
  if (f.proto) parts.push(f.proto);
  if (f.port != null) parts.push(`port ${f.port}`);
  return `${r.action === "block" ? "BLOCK" : "ALLOW"} · ${parts.join(" · ")}`;
}
function ruleChipsFor(e) {
  const net = (ip) => (ip || "").split(".").slice(0, 2).join(".") + ".";
  const chips = [];
  chips.push(e.srcHost ? { k: "srcHost", v: e.srcHost, label: `Source ${e.srcHost}` } : { k: "srcNet", v: net(e.src), label: `Source ${net(e.src)}*` });
  chips.push(e.dstHost ? { k: "dstHost", v: e.dstHost, label: `Destination ${e.dstHost}` } : { k: "dstNet", v: net(e.dst), label: `Destination ${net(e.dst)}*` });
  if (e.user) chips.push({ k: "user", v: e.user, label: `User ${e.user}` });
  chips.push({ k: "port", v: e.port, label: `Port ${e.port}` });
  chips.push({ k: "proto", v: e.proto, label: `Protocol ${e.proto}` });
  return chips;
}
export function applyRules(e, ruleList) {
  if (e.type === "social" || e.type === "counterpart") return e;
  for (const r of ruleList) {
    if (r.decayed) continue;
    const hit = r.fields
      ? ruleFieldsMatch(r.fields, e)
      : ((r.match === "any" || e.src.startsWith(r.match) || (e.dst && e.dst.startsWith(r.match))) && (r.port === "" || String(e.port) === String(r.port)));
    if (hit) return { ...e, status: r.action === "block" ? "auto-blocked" : "auto-allowed", ...(r.exception ? { _viaException: true } : {}) };
  }
  return e;
}
// Rows queued for the afternoon were rule-checked when the shift was built. Clear
// that verdict first, so a rule removed over the morning really is gone.
export function reapplyRules(e, ruleList) {
  if (e.huntHit) return e;
  if (e.status !== "auto-blocked" && e.status !== "auto-allowed") return applyRules(e, ruleList);
  const { _viaException, ...rest } = e;
  return applyRules({ ...rest, status: "pending" }, ruleList);
}
function pickDirective() { return DIRECTIVES[Math.floor(Math.random() * DIRECTIVES.length)]; }

// ---------------------------------------------------------------------------
// Off-shift hunt (CTI matching). Built from the last shift of a banked run:
// a short intel report names one technique, and the player picks the rows
// from that shift that fit it. No timer, no answer key shown, at most one per
// banked run. Get it right and the next run starts with a rule for it.
// COUNTERPART rows never appear here — the hunt must not become a way to see them.
// ---------------------------------------------------------------------------
const HUNT_ROWS = 8;
const HUNT_SCORE = 15;
function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function makeHunt(evs, campaign, tierId) {
  const usable = (e) => e && e.type === "network" && !e._cpFlag && !e.flareUp && e.note;
  let rows = (evs || []).filter(usable);
  const mal = rows.filter((e) => e.malicious && e.attack);
  if (!mal.length || !campaign) return null;
  const attacks = [...new Set(mal.map((e) => e.attack))];
  const attack = attacks[Math.floor(Math.random() * attacks.length)];
  const target = mal.find((e) => e.attack === attack);
  const matches = rows.filter((e) => e.attack === attack).slice(0, 3);
  const others = shuffled(rows.filter((e) => e.attack !== attack));
  let picked = [...matches, ...others.slice(0, HUNT_ROWS - matches.length)];
  // A quiet shift may not have enough rows: top up with more of the same campaign's traffic.
  let guard = 0;
  while (picked.length < HUNT_ROWS && guard++ < 40) {
    const extra = makeEvent(campaign, 5, "normal", tierDiff(tierId), []);
    if (usable(extra) && !(extra.attack === attack && picked.filter((x) => x.attack === attack).length >= 3)) picked.push(extra);
  }
  return {
    attack, technique: target.technique, proto: target.proto, port: target.port, campaignName: campaign.name,
    rows: shuffled(picked).map((e) => ({
      id: e.id, time: e.time, proto: e.proto, port: e.port, obs: e.obs ?? e.note,
      src: e.srcHost || e.src, dst: e.dstHost || e.dst, user: e.user || null, match: e.attack === attack,
    })),
  };
}
// The one question both the career-screen alert and the in-shift injector ask: is a
// COUNTERPART beat actually due? Phase 4 waits for the door, the voice waits for the pitch.
export function counterpartDue({ careerScore, phase, days, endingReached, tookTheDoor, marcusOnFloor, pitchDelivered }) {
  if (endingReached) return null;
  const next = nextCounterpartPhase(careerScore, phase, days);
  if (!next) return null;
  if (next === 4 && !tookTheDoor) return null;
  if (next === 3 && marcusOnFloor && !pitchDelivered) return null;
  return next;
}
export function nextCounterpartPhase(careerScore, currentPhase, totalDaysWorked) {
  const next = currentPhase + 1;
  if (COUNTERPART_THRESHOLDS[next] && careerScore >= COUNTERPART_THRESHOLDS[next] && (totalDaysWorked || 0) >= (COUNTERPART_DAY_THRESHOLDS[next] || 0)) return next;
  return null;
}

// ---------------------------------------------------------------------------
// Small UI atoms
// ---------------------------------------------------------------------------

function StatChip({ icon: Icon, label, value, color }) {
  return (
    <div style={styles.statChip}>
      <Icon size={13} color={color || "#6B7A99"} strokeWidth={2.25} />
      <span style={{ color: "#6B7A99", fontSize: 11, letterSpacing: "0.04em" }}>{label}</span>
      <span style={{ color: color || "#E4E9F2", fontSize: 12, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>{value}</span>
    </div>
  );
}

function KillChainBar({ index, accent, stages }) {
  return (
    <div style={styles.chainWrap}>
      <div style={styles.chainTrack}>
        {stages.map((s, i) => {
          const reached = i <= index; const isCurrent = i === index;
          return <div key={s.key} style={{ flex: 1 }}><div style={{ ...styles.chainSegment, background: reached ? accent : "#1F2A44", boxShadow: isCurrent ? `0 0 10px ${accent}` : "none" }} /></div>;
        })}
      </div>
      <div style={styles.chainLabels}>
        {stages.map((s, i) => (
          <span key={s.key} style={{ fontSize: 11, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.02em",
            color: i === index ? accent : i < index ? "#9AA6BF" : "#3E4A66", fontWeight: i === index ? 700 : 500, flex: 1,
            textAlign: i === 0 ? "left" : i === stages.length - 1 ? "right" : "center" }}>{s.label}</span>
        ))}
      </div>
    </div>
  );
}

const VESPER_NAME = "VESPER";
// ---------------------------------------------------------------------------
// Probation — the opening shifts of a career. Vesper is the onboarding system
// assigned to new analysts, so she has diegetic licence to mark your calls out
// loud for a few shifts and then stop. The answer key is legitimate here
// precisely because it is a supervised assessment; the camouflage principle is
// untouched, because what she confirms is malicious/benign, never _cpFlag.
//
// Nothing here gates progression. Everyone passes probation. The record is
// kept only so that Callum, who does not join the floor until far later, can
// read your file when he eventually arrives.
// ---------------------------------------------------------------------------

const PROBATION_SHIFTS = 3;

const PROBATION_INTRO_LINES = [
  "First shift. I'm Vesper — I get assigned to new analysts for the first few days.",
  "Two buttons: block it, or let it through. That's the job. The hard part is knowing which.",
  "I'll tell you when you're right while you're on probation. Blocking something harmless costs you as much as missing something real — watch for that.",
];

const PROBATION_REVIEW = {
  blockGood: ["Confirmed malicious. Good call.", "That was hostile. Correct.", "Signed off — that one was real."],
  allowGood: ["Benign. Right to let it run.", "Legitimate traffic. Correct.", "Nothing wrong with that one. Good."],
  falsePositive: ["That was legitimate traffic. Blocking it costs us.", "Benign — you've just locked someone out of their job.", "False positive. Caught it before it went out, this time."],
  missed: ["That one was hostile. It's through now.", "Malicious. You let it past.", "That had teeth, and you waved it by."],
};

const PROBATION_SIGNOFF = [
  "That's probation done. Your calls go out unreviewed from tomorrow.",
  "I won't be telling you when you're right any more. That isn't a change in me.",
];

const VESPER_LINES = {
  blockGood: [
    "Nice catch. That one had teeth.",
    "Denied. Go bother someone else's network.",
    "Gone before it even unpacked its bags.",
    "That's one less headache for the both of us.",
    "Clean kill. I'll allow myself a smile.",
    "Add that to the pile of things that almost ruined our week.",
    "Textbook. I'm almost proud.",
    "It never saw you coming. I love that for us.",
    "One down. Several hundred to go, probably.",
  ],
  allowGood: [
    "Relax, that's just Dave from finance being Dave.",
    "Yep, boring. Exactly how we like it.",
    "Correctly ignored. You're learning.",
    "That one's clean. Good instincts.",
    "Correctly boring. That's the whole job, really.",
    "Yep. Just Steve doing Steve things.",
    "Nothing to see here. Literally.",
    "Good eye — that one was a red herring.",
  ],
  falsePositive: [
    "That was just the backup job. You've made an enemy in IT.",
    "Congratulations, you just broke someone's Tuesday.",
    "That wasn't a threat. That was a spreadsheet.",
    "Trigger-happy much? That one was harmless.",
    "That was payroll. Payroll, of all things.",
    "Someone in accounting just lost an afternoon. To you.",
    "False alarm. A very expensive one, probably.",
    "That'll be a fun ticket to explain later.",
  ],
  missed: [
    "That was not nothing. Watch the queue.",
    "Yeah, that one's bad. Really bad.",
    "You just waved in trouble. Hope you like paperwork.",
    "That got through. We'll be talking about this later.",
    "That one's going to leave a mark.",
    "We'll be finding that for weeks.",
    "That wasn't a maybe. That was a yes.",
    "I'm writing that one down. Not in a good way.",
  ],
  socialGood: [
    "Good instinct — that 'urgent' request stunk from the start.",
    "Reported. Someone's about to have an awkward call with security.",
    "That's exactly the kind of thing that ruins careers. Nicely spotted.",
    "That's not IT. IT doesn't call like that.",
    "Ten points for not falling for it.",
    "Somebody's about to get a very stern email.",
  ],
  socialBad: [
    "Oh no. Oh no no no.",
    "You just handed them the keys. Personally.",
    "That wasn't IT. That was never IT.",
    "That's going in the post-mortem. With your name on it.",
    "They didn't even have to hack anything. You opened the door.",
    "Well. That's one way to have a bad week.",
  ],
  contained: [
    "Contained, not gone. Don't forget about that one.",
    "It's boxed in — but it's still breathing. Finish the job.",
    "Blocked, not buried. Head to Rules when you get a second.",
    "Half a job is still half a job left undone.",
    "You bought us time. Don't waste it.",
    "It's quiet now. Quiet isn't the same as gone.",
  ],
  eradicated: [
    "Gone. Actually gone this time.",
    "Root cause, removed. That's how it's done.",
    "Clean. I mean it this time.",
    "That's what a finished job looks like.",
    "No loose ends. I respect that.",
    "Scrubbed clean. Go treat yourself.",
  ],
  ruleDecayed: [
    "One of your rules just went stale. This thing doesn't forget.",
    "It found a way around you. Rewrite it before it matters.",
    "Your rule aged out. It's adapting faster than we are.",
    "It's learning your habits. Learn its faster.",
    "That rule's officially retired. Write a better one.",
    "Old tricks stopped working. Time for new ones.",
  ],
  flareUp: [
    "Told you. That thing's back.",
    "Unfinished business just became today's problem.",
    "See, this is why we eradicate, not just contain.",
    "Deja vu, and not the fun kind.",
    "That's what happens when things get left half-finished.",
    "Round two. It's angrier this time.",
  ],
  trophy: [
    "Look at you. Don't let it go to your head.",
    "Not bad. Not bad at all.",
    "Framing that one for the wall, are we?",
    "Somebody get this one a medal. Kidding. Mostly.",
    "That's genuinely impressive. Don't tell anyone I said that.",
    "Milestone unlocked. Try not to peak early.",
  ],
  missionStart: [
    "New shift, new headache. Let's get to it.",
    "Alright, eyes open. This one's already active.",
    "Try not to get us on the news today.",
    "Coffee's cold, alerts are hot. Same as always.",
    "Let's see what today's decided to throw at us.",
    "Eyes on the queue. It's already moving.",
    "{company}'s still standing. Let's keep it that way.",
    "Another day, another reason {company} pays us too little.",
  ],
  breach: [
    "...That's a bad one. Go home, we'll debrief tomorrow.",
    "Well. That happened. Let's talk about what went wrong.",
    "Rough shift. Even the good ones have those.",
    "That's a report I really didn't want to write.",
    "We'll rebuild. We always do.",
    "{company} is going to feel that one for a while.",
  ],
  repLow: [
    "Client's getting nervous. We need a clean run, soon.",
    "That's the kind of quarter that gets contracts reviewed.",
    "Trust doesn't come back as fast as it leaves. Noted, for later.",
  ],
  repHigh: [
    "Client's thrilled. Don't let it go to your head.",
    "That's the kind of track record that gets us referrals.",
    "They trust us now. Let's not test that.",
  ],
  contractTerminated: [
    "You're done. The client's already on the phone.",
    "Well. That wasn't the kind of run either of us wanted to finish.",
    "Too many false positives to keep the contract. That's going to sting for a while.",
  ],
};
function vesperLine(category, companyName) {
  const pool = VESPER_LINES[category] || ["..."];
  const line = pool[Math.floor(Math.random() * pool.length)];
  return line.replace("{company}", companyName || "the shop");
}

function Toast({ toast, onDismiss }) {
  if (!toast) return null;
  return (
    <div key={toast.key} onClick={toast.hold ? onDismiss : undefined} style={{ ...styles.toast, borderColor: `${toast.color}66`, ...(toast.voice === "system" ? { background: "#0B111D", padding: "6px 12px" } : {}), ...(toast.hold ? { cursor: "pointer" } : {}) }}>
      <div style={styles.toastVoice}>{toast.voice === "system" ? "SHIFT LOG" : VESPER_NAME}</div>
      <div style={{ color: toast.color, fontWeight: 700 }}>{toast.text}</div>
      {toast.sub && <div style={styles.toastSub}>{toast.sub}</div>}
      {toast.hold && <div style={{ ...styles.toastSub, marginTop: 4, color: "#8794AD" }}>tap to dismiss</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Music engine (Tone.js) — lazily initialised on first user gesture
// ---------------------------------------------------------------------------

// "playback" trades a little click latency for a lot less battery. Set before
// any node exists; harmless if the platform refuses.
try {
  if (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext)) {
    Tone.setContext(new Tone.Context({ latencyHint: "playback" }));
  }
} catch (e) {}
let soundSilent = false;
function suspendAudio() { try { const c = Tone.getContext().rawContext; if (c && c.state === "running") c.suspend(); } catch (e) {} }
function resumeAudio() { try { const c = Tone.getContext().rawContext; if (c && c.state === "suspended") c.resume(); } catch (e) {} }

function useHackerMusic() {
  const [on, setOn] = useState(false);
  const ready = useRef(false);
  const synth = useRef(null);
  const bass = useRef(null);
  const drone = useRef(null);
  const pulse = useRef(null);
  const shimmer = useRef(null);
  const loop = useRef(null);
  const droneLoop = useRef(null);
  const pulseLoop = useRef(null);
  const shimmerLoop = useRef(null);
  const filterLFO = useRef(null);
  // Mood the game pushes in. Read live by the loops, so nothing restarts:
  //   threat 0..1 — how far the attack chain has got. Opens the filter, lifts the
  //                 shimmer, and past 0.6 the heartbeat doubles.
  //   thin        — Directorate: the melody drops half its notes. Less company.
  //   silent      — the shift after the pitch: no heartbeat at all.
  const mood = useRef({ threat: 0, thin: false, silent: false });

  const applyFilterMood = () => {
    if (!filterLFO.current) return;
    const t = mood.current.threat;
    try {
      filterLFO.current.min = 480 + t * 320;
      filterLFO.current.max = 980 + t * 1500;
    } catch (e) {}
  };

  const setMood = (m) => {
    mood.current = { ...mood.current, ...m };
    applyFilterMood();
  };

  const init = () => {
    if (ready.current) return;
    const filter = new Tone.Filter(750, "lowpass").toDestination();
    const reverb = new Tone.Reverb({ decay: 8, wet: 0.42 }).connect(filter);

    // The whole bed breathes very slowly — a filter sweep too gradual to consciously notice, just enough to feel watched.
    filterLFO.current = new Tone.LFO(0.015, 480, 980).start();
    filterLFO.current.connect(filter.frequency);

    synth.current = new Tone.PolySynth(Tone.Synth, { oscillator: { type: "sine" }, envelope: { attack: 0.4, decay: 0.6, sustain: 0.15, release: 2.4 }, volume: -18 }).connect(reverb);
    bass.current = new Tone.Synth({ oscillator: { type: "sine" }, envelope: { attack: 0.6, decay: 0.4, sustain: 0.5, release: 3 }, volume: -19 }).connect(reverb);
    drone.current = new Tone.Synth({ oscillator: { type: "sine" }, envelope: { attack: 4, decay: 1, sustain: 0.85, release: 6 }, volume: -25 }).connect(reverb);

    // A faint metallic shard, high and cold — never resolves into a phrase, just a glint of something.
    shimmer.current = new Tone.FMSynth({ harmonicity: 3.01, modulationIndex: 2, oscillator: { type: "sine" }, envelope: { attack: 0.01, decay: 1.2, sustain: 0, release: 1.6 }, modulationEnvelope: { attack: 0.5, decay: 0.1, sustain: 0, release: 0.5 }, volume: -32 }).connect(reverb);

    // The pulse: a sub-bass heartbeat, felt more than heard, that never speeds up no matter how bad the day gets.
    pulse.current = new Tone.MembraneSynth({ pitchDecay: 0.06, octaves: 2.5, oscillator: { type: "sine" }, envelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.5 }, volume: -23 }).connect(reverb);

    // Sparse, mostly-rests melody with a deliberate unresolved, slightly dissonant feel.
    const notes = ["A3", null, null, "C4", null, "Eb4", null, null, "A3", null, "G3", null, null, null, "D4", null];
    let i = 0;
    loop.current = new Tone.Loop((time) => {
      const n = notes[i % notes.length];
      // Directorate thins the melody: fewer notes, more room for the drone.
      if (n && !(mood.current.thin && i % 2 === 0 && n !== "A3")) synth.current.triggerAttackRelease(n, "2n", time);
      if (i % 16 === 0) bass.current.triggerAttackRelease("A1", "1n", time);
      i++;
    }, "4n").start(0);

    // A very slow underlying drone that shifts every couple of bars — the "someone's watching" undertone.
    const droneNotes = ["A1", "Eb2", "A1", "F1"];
    let d = 0;
    droneLoop.current = new Tone.Loop((time) => {
      drone.current.triggerAttackRelease(droneNotes[d % droneNotes.length], "2m", time);
      d++;
    }, "2m").start(0);

    // A steady double-thump under everything, like a pulse monitor in the next room — constant, never rushing.
    // Silent after the pitch; doubled when the actor is deep in the network.
    pulseLoop.current = new Tone.Loop((time) => {
      if (mood.current.silent) return;
      pulse.current.triggerAttackRelease("A0", "16n", time);
      pulse.current.triggerAttackRelease("A0", "16n", time + 0.2);
      if (mood.current.threat >= 0.6) {
        const half = Tone.Time("2n").toSeconds();
        pulse.current.triggerAttackRelease("A0", "16n", time + half);
        pulse.current.triggerAttackRelease("A0", "16n", time + half + 0.2);
      }
    }, "1m").start("0:2");

    // A shard of shimmer, only some bars — irregular enough that it never feels scored, just noticed.
    // It comes more often as the threat climbs.
    shimmerLoop.current = new Tone.Loop((time) => {
      if (Math.random() < 0.35 + mood.current.threat * 0.35) {
        const shimmerNotes = ["E6", "C6", "G5", "A6"];
        shimmer.current.triggerAttackRelease(shimmerNotes[Math.floor(Math.random() * shimmerNotes.length)], "8n", time);
      }
    }, "2m").start("1m");

    Tone.Transport.bpm.value = 62;
    ready.current = true;
    applyFilterMood();
  };

  // Start without toggling — used on the first tap into the career screen.
  const start = async () => {
    if (on) return;
    try { await Tone.start(); init(); Tone.Transport.start(); setOn(true); } catch (e) {}
  };

  // Pause with the app, pick up again on return — only if it was playing.
  const pausedForBackground = useRef(false);
  useEffect(() => {
    const onVis = () => {
      try {
        if (document.visibilityState === "hidden") {
          if (on) { Tone.Transport.pause(); pausedForBackground.current = true; }
          suspendAudio();
        } else {
          if (!soundSilent) resumeAudio();
          if (pausedForBackground.current) {
            pausedForBackground.current = false;
            Tone.Transport.start();
          }
        }
      } catch (e) {}
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [on]);

  const toggle = async () => {
    if (!on) {
      await Tone.start();
      init();
      Tone.Transport.start();
      setOn(true);
    } else {
      Tone.Transport.pause();
      setOn(false);
    }
  };

  useEffect(() => () => {
    try {
      Tone.Transport.stop();
      loop.current && loop.current.dispose();
      droneLoop.current && droneLoop.current.dispose();
      pulseLoop.current && pulseLoop.current.dispose();
      shimmerLoop.current && shimmerLoop.current.dispose();
      filterLFO.current && filterLFO.current.dispose();
      synth.current && synth.current.dispose();
      bass.current && bass.current.dispose();
      drone.current && drone.current.dispose();
      pulse.current && pulse.current.dispose();
      shimmer.current && shimmer.current.dispose();
    } catch (e) {}
  }, []);

  return { on, toggle, start, setMood };
}

function useSFX() {
  const inited = useRef(false);
  const click = useRef(null);
  const dissonant = useRef(null);
  const noise = useRef(null);
  const low = useRef(null);
  const thud = useRef(null);
  const vesper = useRef(null);

  const init = () => {
    if (inited.current) return;
    const verb = new Tone.Reverb({ decay: 3, wet: 0.28 }).toDestination();
    click.current = new Tone.Synth({ oscillator: { type: "sine" }, envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.08 }, volume: -8 }).connect(verb);
    dissonant.current = new Tone.Synth({ oscillator: { type: "triangle" }, envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.22 }, volume: -12 }).connect(verb);
    noise.current = new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.001, decay: 0.1, sustain: 0 }, volume: -20 }).connect(verb);
    low.current = new Tone.Synth({ oscillator: { type: "sine" }, envelope: { attack: 0.02, decay: 0.8, sustain: 0.1, release: 1.5 }, volume: -10 }).connect(verb);
    // A sub thud that echoes the ambient pulse motif — used only on the moments that should land in the gut.
    thud.current = new Tone.MembraneSynth({ pitchDecay: 0.08, octaves: 3, oscillator: { type: "sine" }, envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.6 }, volume: -10 }).connect(verb);
    // Vesper's signature cue — an FM voice so she has her own distinct timbre,
    // separate from the block/miss click language. Reserved for moments she's
    // actually speaking with weight: continuity, warnings, arc beats.
    vesper.current = new Tone.FMSynth({
      harmonicity: 1.5, modulationIndex: 3,
      oscillator: { type: "sine" }, modulation: { type: "triangle" },
      envelope: { attack: 0.006, decay: 0.22, sustain: 0, release: 0.5 },
      modulationEnvelope: { attack: 0.006, decay: 0.18, sustain: 0, release: 0.3 },
      volume: -20,
    }).connect(verb);
    inited.current = true;
  };

  const play = async (kind) => {
    try {
      await Tone.start();
      init();
      const t = Tone.now();
      if (kind === "block") { click.current.triggerAttackRelease("E5", "32n", t); }
      else if (kind === "contain") { click.current.triggerAttackRelease("C5", "16n", t); click.current.triggerAttackRelease("E5", "16n", t + 0.09); }
      else if (kind === "miss") { dissonant.current.triggerAttackRelease("D#3", "8n", t); }
      else if (kind === "falsepos") { dissonant.current.triggerAttackRelease("F3", "16n", t); }
      else if (kind === "critical") { low.current.triggerAttackRelease("A1", "4n", t); noise.current.triggerAttackRelease("8n", t); thud.current.triggerAttackRelease("A0", "8n", t); }
      else if (kind === "typing") { click.current.triggerAttackRelease("G4", "64n", t); }
      else if (kind === "reveal") { dissonant.current.triggerAttackRelease("C#4", "8n", t); }
      else if (kind === "trophy") { click.current.triggerAttackRelease("A4", "16n", t); click.current.triggerAttackRelease("E5", "16n", t + 0.1); click.current.triggerAttackRelease("A5", "8n", t + 0.2); }
      else if (kind === "breach") { low.current.triggerAttackRelease("D#2", "1n", t); noise.current.triggerAttackRelease("2n", t + 0.15); thud.current.triggerAttackRelease("D#0", "2n", t); thud.current.triggerAttackRelease("D#0", "4n", t + 0.4); }
      else if (kind === "vesper") { vesper.current.triggerAttackRelease("F#4", "16n", t); vesper.current.triggerAttackRelease("D4", "16n", t + 0.1); }
    } catch (e) {}
  };

  return play;
}

// ---------------------------------------------------------------------------
// DEV ONLY — event generator self-test. Stripped from production builds.
if (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.DEV) {
  (function runEventSelfTest() {
    const allOrderIds = STANDING_ORDERS_POOL.map(o => o.id);
    const testSets = [
      [],
      allOrderIds,
      ["so_rdp_jump", "so_ext_approved", "so_smtp_relay"],
      ["so_dns_resolver", "so_no_8443", "so_fin_ext"],
      ["so_backup_svc", "so_ftp_vendor", "so_rdp_jump", "so_ext_approved"],
      ["so_smtp_relay", "so_no_8443"],
    ];
    const errs = [];
    for (const orders of testSets) {
      for (const c of CAMPAIGNS) {
        const filtered = filterMalPoolByOrders(c.malPool, orders);
        if (filtered.length === 0) { errs.push(`Empty malPool: ${c.id} orders=[${orders}]`); continue; }
        for (const e of filtered) {
          if (e.violation?.order && !orders.includes(e.violation.order))
            errs.push(`Hostile leak: ${c.id} "${e.note.slice(0, 40)}" order=${e.violation.order}`);
        }
      }
      const benignFiltered = BENIGN_POOL.filter(b => !orders.some(oid => benignViolatesOrder(b, oid)));
      if (benignFiltered.length === 0) errs.push(`Empty benign pool with orders=[${orders}]`);
      for (const b of benignFiltered) {
        for (const oid of orders) {
          if (benignViolatesOrder(b, oid))
            errs.push(`Benign violation: "${b.note.slice(0, 40)}" violates ${oid}`);
        }
      }
      const cpFiltered = filterMalPoolByOrders(COUNTERPART_TRAFFIC_TEMPLATES, orders);
      if (cpFiltered.length === 0) errs.push(`Empty CP templates with orders=[${orders}]`);
      for (const t of cpFiltered) {
        if (t.violation?.order && !orders.includes(t.violation.order))
          errs.push(`CP leak: "${t.note.slice(0, 40)}" order=${t.violation.order}`);
      }
    }
    if (errs.length === 0) {
      console.log(`[perimeter self-test] ✓ all ${testSets.length} order combinations clean`);
    } else {
      console.error(`[perimeter self-test] ✗ ${errs.length} error(s):\n  ` + errs.slice(0, 8).join('\n  '));
    }

    // ── Check A: obs overlap across 2,000 generated events ──────────────────
    // Generate events with varied order sets and count obs by event type.
    const obsCount = {}; // obs → { b: benignCount, h: hostileCount }
    const genOrders = [
      [], allOrderIds,
      ["so_rdp_jump", "so_ext_approved", "so_smtp_relay"],
      ["so_dns_resolver", "so_no_8443", "so_fin_ext"],
    ];
    const eventsPerBatch = Math.ceil(2000 / (genOrders.length * CAMPAIGNS.length));
    for (const orders of genOrders) {
      for (const c of CAMPAIGNS) {
        for (let i = 0; i < eventsPerBatch; i++) {
          const ev = makeEvent(c, 5, "normal", null, orders);
          const k = ev.obs ?? ev.note ?? "";
          if (!obsCount[k]) obsCount[k] = { b: 0, h: 0 };
          if (ev.malicious) obsCount[k].h++; else obsCount[k].b++;
        }
      }
    }
    const tells = Object.entries(obsCount).filter(([, v]) => v.h > 0 && v.b === 0);
    const shared = Object.entries(obsCount).filter(([, v]) => v.h > 0 && v.b > 0);
    const totalEvs = Object.values(obsCount).reduce((s, v) => s + v.b + v.h, 0);
    console.log(`[perimeter obs-check] ${totalEvs} events generated`);
    console.log(`[perimeter obs-check] hostile-only obs (tells): ${tells.length}  shared: ${shared.length}`);
    if (tells.length > 0) console.warn(`[perimeter obs-check] sample tells:\n  ` + tells.slice(0, 6).map(([k]) => `"${k}"`).join('\n  '));

    // ── Check B: field variety (benign vs hostile counterparts) ──────────────
    const noCounterpart = [];
    const allMalEntries = CAMPAIGNS.flatMap(c => c.malPool);
    for (const b of BENIGN_POOL) {
      const sameProtoPort = allMalEntries.filter(m => m.proto === b.proto && m.port === b.port);
      if (sameProtoPort.length === 0) { noCounterpart.push(`${b.proto}:${b.port} ${b.srcHost}→${b.dstHost} — no hostile same proto:port`); continue; }
      const fieldMatch = sameProtoPort.filter(m => m.violation && (
        m.violation.srcHost === b.srcHost || m.violation.dstHost === b.dstHost || m.violation.user === b.user
      ));
      if (fieldMatch.length === 0)
        noCounterpart.push(`${b.proto}:${b.port} ${b.srcHost}→${b.dstHost} [${b.user}] — no field match among ${sameProtoPort.length} hostile`);
    }
    console.log(`[perimeter field-check] benign entries with no field-matched hostile: ${noCounterpart.length} / ${BENIGN_POOL.length}`);
    if (noCounterpart.length > 0) console.warn(`[perimeter field-check] no-counterpart entries:\n  ` + noCounterpart.join('\n  '));

    // ── Check C: change tickets (a/b) and amendment re-validation (c) ────────
    let caPass = 0, caFail = 0, cbPass = 0, cbFail = 0;
    const cabErrs = [];
    for (const template of CHANGE_TICKET_POOL) {
      const mockId = "CHG-5000";
      const mockTicket = { ...template, id: mockId, desc: template.descTemplate(mockId) };
      // C-a: ticket-covered events are always benign with ticketId set and time in window
      for (let i = 0; i < 10; i++) {
        const ev = makeTicketCoveredEvent(mockTicket);
        let ok = true;
        if (ev.malicious) { cabErrs.push(`C-a: ticket-covered malicious: ${template.violatesOrder}`); ok = false; }
        if (!ev.ticketId) { cabErrs.push(`C-a: missing ticketId: ${template.violatesOrder}`); ok = false; }
        if (ev.time) {
          const h = parseInt(ev.time.split(":")[0], 10);
          if (h < mockTicket.match.timeStart || h >= mockTicket.match.timeEnd)
            { cabErrs.push(`C-a: time ${ev.time} outside window: ${template.violatesOrder}`); ok = false; }
        }
        if (ok) caPass++; else caFail++;
      }
      // C-b: near-miss events are always hostile with their declared violation order active
      for (const c of CAMPAIGNS) {
        const activeOrds = [mockTicket.violatesOrder];
        const nm = makeNearMissEvent(mockTicket, c, activeOrds);
        let ok = true;
        if (!nm.malicious) { cabErrs.push(`C-b: near-miss not malicious: ${template.violatesOrder} ${c.id}`); ok = false; }
        if (nm.ticketId) { cabErrs.push(`C-b: near-miss has ticketId: ${template.violatesOrder} ${c.id}`); ok = false; }
        if (!nm._violation?.order || !activeOrds.includes(nm._violation.order))
          { cabErrs.push(`C-b: violation order not active: ${template.violatesOrder} ${c.id}`); ok = false; }
        if (ok) cbPass++; else cbFail++;
      }
    }
    // C-c: events generated with baseOrds must be consistent with those orders (generator/checker parity).
    // Also verifies the amendment filter drops exactly the events that violate the amended set.
    let ccPass = 0, ccFail = 0;
    const ccErrs = [];
    for (let trial = 0; trial < 30; trial++) {
      const baseOrds = pickDailyOrders(trial * 7 + 1001, 4);
      const unusedOrds = STANDING_ORDERS_POOL.filter(o => !baseOrds.includes(o.id));
      if (unusedOrds.length === 0) continue;
      const aIdx = trial % baseOrds.length;
      const addedId = unusedOrds[trial % unusedOrds.length].id;
      const amendedOrds = [...baseOrds]; amendedOrds[aIdx] = addedId;
      for (const c of CAMPAIGNS) {
        for (let i = 0; i < 10; i++) {
          const e = makeEvent(c, 3, "normal", null, baseOrds);
          if (!isEventConsistentWithOrders(e, baseOrds)) {
            ccFail++; if (ccErrs.length < 5) ccErrs.push(`C-c: generator/checker mismatch [t${trial} ${c.id}]`);
          } else if (isEventConsistentWithOrders(e, amendedOrds)) {
            ccPass++;
          }
          // events dropped by the amendment don't increment either counter — expected
        }
      }
    }
    if (caFail === 0) console.log(`[perimeter ticket-test] ✓ C-a: ${caPass} ticket-covered events pass`);
    else console.error(`[perimeter ticket-test] ✗ C-a: ${caFail} fail\n  ` + cabErrs.filter(e => e.startsWith("C-a")).slice(0, 3).join('\n  '));
    if (cbFail === 0) console.log(`[perimeter ticket-test] ✓ C-b: ${cbPass} near-miss events pass`);
    else console.error(`[perimeter ticket-test] ✗ C-b: ${cbFail} fail\n  ` + cabErrs.filter(e => e.startsWith("C-b")).slice(0, 3).join('\n  '));
    if (ccFail === 0) console.log(`[perimeter ticket-test] ✓ C-c: ${ccPass} events consistent with active orders`);
    else console.error(`[perimeter ticket-test] ✗ C-c: ${ccFail} generator/checker mismatch (${ccPass} pass)\n  ` + ccErrs.slice(0, 3).join('\n  '));
  })();
}

// Main app
// ---------------------------------------------------------------------------

export default function Perimeter() {
  const [screen, setScreen] = useState("splash");
  const [bootStep, setBootStep] = useState(0);
  const [campaign, setCampaign] = useState(null);
  const [tierId, setTierId] = useState(null);
  const [day, setDay] = useState(1);
  const [dayType, setDayType] = useState("quiet");
  const [nextDayType, setNextDayType] = useState(null);
  const [chainIndex, setChainIndex] = useState(-1);
  const [chainByCampaign, setChainByCampaign] = useState({});
  const [reputation, setReputation] = useState(100);
  const [score, setScore] = useState(0);
  const [careerScore, setCareerScore] = useState(0);
  const [careerLoaded, setCareerLoaded] = useState(false);
  const [events, setEvents] = useState([]);
  const [rules, setRules] = useState([]);
  const [artifacts, setArtifacts] = useState([]);
  const [pendingFlareUps, setPendingFlareUps] = useState([]);
  const [sensitivity, setSensitivity] = useState(50);
  const [tab, setTab] = useState("log");
  const [summary, setSummary] = useState(null);
  const [gameOver, setGameOver] = useState(false);
  const [ruleRow, setRuleRow] = useState(null); // the log row a rule is being built from
  const [directive, setDirective] = useState(null);
  const [comboStreak, setComboStreak] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [toast, setToast] = useState(null);
  const [pressLog, setPressLog] = useState([]);
  const [showPress, setShowPress] = useState(false);
  const [showTrophies, setShowTrophies] = useState(false);
  const [stats, setStats] = useState({ totalBlocks: 0, totalRulesWritten: 0, cleanStreak: 0, longestCleanStreak: 0, daysSurvived: 0 });
  const [playedCampaigns, setPlayedCampaigns] = useState([]);
  const [unlockedIds, setUnlockedIds] = useState([]);
  const [companyName, setCompanyName] = useState("");
  const [companyDraft, setCompanyDraft] = useState("");
  const [renamingCompany, setRenamingCompany] = useState(false);
  const [companyRep, setCompanyRep] = useState(70);
  const [totalDaysWorked, setTotalDaysWorked] = useState(0);
  const [probationRecord, setProbationRecord] = useState(null); // { correct, total } — written once probation ends, read by Callum much later
  // Comms — internal mail and floor chatter, pulled out of the alert queue so
  // that a colleague falling apart isn't rendered identically to a lunch order.
  // History persists across shifts so an arc can be read back in sequence.
  const [comms, setComms] = useState([]);
  const [dailyOrders, setDailyOrders] = useState([]);
  const [dailyTickets, setDailyTickets] = useState([]);
  const [escalatePool, setEscalatePool] = useState(1);
  const [pendingAmendment, setPendingAmendment] = useState(null);
  const [terminatedByRep, setTerminatedByRep] = useState(false);
  const [amendedOrderId, setAmendedOrderId] = useState(null);
  const [commsUnread, setCommsUnread] = useState(0);
  const [pendingComms, setPendingComms] = useState(null); // a beat that takes the screen now
  const [marcusArcIndex, setMarcusArcIndex] = useState(0);
  const [callumBeatCount, setCallumBeatCount] = useState(0);
  // Marcus pitch — career state, not run state. `pitchAnswer` is what Red Team inherits.
  const [pitchDelivered, setPitchDelivered] = useState(false);
  const [pitchAnswer, setPitchAnswer] = useState(null); // "refused" | "deferred" | "reported"
  const [showPitch, setShowPitch] = useState(null); // { variant, opener } while the scene is on screen
  const [marcusState, setMarcusState] = useState("present"); // "present" | "gone" | "recovered"
  const [aftermathShown, setAftermathShown] = useState(false);
  const [configRequestPending, setConfigRequestPending] = useState(false);
  const [configAnswer, setConfigAnswer] = useState(null); // "approved" | "returned"
  const [channelEngaged, setChannelEngaged] = useState(false); // knowingly replied on the channel — unlike an allowed alert, this is a choice
  // Music: the heartbeat drops out for the one shift after the pitch.
  const [silenceNextShift, setSilenceNextShift] = useState(false);
  const [silentShift, setSilentShift] = useState(false);
  // Directorate watch list — hostile-or-not traffic left running under observation.
  const [watchList, setWatchList] = useState([]);
  // Vesper rationing: she speaks on the first miss / false positive of a shift, not every one.
  const vesperSpokeRef = useRef({ miss: false, fp: false });
  // Writing pass: which story beats have surfaced, and on which career shift.
  // A ref is the source of truth so several beats in one shift can't clobber
  // each other; `storyTick` only exists to re-render when it changes.
  const storyRef = useRef({});
  const [storyTick, setStoryTick] = useState(0);
  const [callumState, setCallumState] = useState("present"); // "present" | "gone"
  const careerSeedRef = useRef(0);
  const prevRosterIdx = useRef(null);
  const highestRosterIdxRef = useRef(0);
  const [counterpartPhase, setCounterpartPhase] = useState(0);
  const [everCompromised, setEverCompromised] = useState(false);
  const [controlPerfect, setControlPerfect] = useState(true);
  const [endingReached, setEndingReached] = useState(null);
  const [showClimax, setShowClimax] = useState(false);
  const [showEpilogue, setShowEpilogue] = useState(false);
  const [showRedemption, setShowRedemption] = useState(false);
  const [tookTheDoor, setTookTheDoor] = useState(false);
  const [interviewReach, setInterviewReach] = useState(null); // promotion interview: how you said you'd treat an approach (0 report, 1 hear out, 2 depends)
  const [counterpartLog, setCounterpartLog] = useState([]);
  const [counterpartTrafficLog, setCounterpartTrafficLog] = useState([]); // hidden record of every _cpFlag decision, for report-history tracking
  const [showChannel, setShowChannel] = useState(false);
  const [pendingChannelEvent, setPendingChannelEvent] = useState(null);
  const [pendingPromotion, setPendingPromotion] = useState(null);
  const [showHowTo, setShowHowTo] = useState(false);
  const [showSaveCode, setShowSaveCode] = useState(false);
  const [showRoster, setShowRoster] = useState(false);
  const [dayPhase, setDayPhase] = useState("morning");
  const [interstitial, setInterstitial] = useState(null);
  const afternoonQueueRef = useRef([]);
  const storedPayloadRef = useRef({});
  const rulesRef = useRef([]);
  rulesRef.current = rules;
  const seenAchievements = useRef(new Set());
  const toastTimer = useRef(null);
  const music = useHackerMusic();
  const sfxPlay = useSFX();
  const sfx = (kind) => { haptic(kind); if (!soundSilent) return sfxPlay(kind); };

  const accent = campaign ? campaign.accent : "#3DDBD9";
  // Career-continuous shift number: probation spans the first PROBATION_SHIFTS
  // shifts of the whole career, not of the current run, so banking a shift
  // mid-probation carries it over rather than restarting it.
  const careerShiftNo = totalDaysWorked + day;
  const onProbation = careerLoaded && !probationRecord && careerShiftNo <= PROBATION_SHIFTS;
  const probationTallyRef = useRef({ correct: 0, total: 0 });
  // Only a live run adds to the banked totals; on the career screen the last
  // run's numbers are already in careerScore and must not be counted twice.
  // Declared before first use: a strict module build (Vite) throws if a const is read early.
  const [rosterFloor, setRosterFloor] = useState(0);
  const wouldBeCareerScore = careerScore + (campaign ? score : 0);
  const wouldBeDaysWorked = totalDaysWorked + (campaign ? day : 0);
  const rosterIdx = Math.max(rosterFloor, rosterIndexFor(wouldBeCareerScore, wouldBeDaysWorked));
  const marcusOnFloor = isHired(Math.max(rosterFloor, rosterIndexFor(careerScore, totalDaysWorked)), "marcus");
  const counterpartReady = careerLoaded && counterpartDue({ careerScore, phase: counterpartPhase, days: totalDaysWorked, endingReached, tookTheDoor, marcusOnFloor, pitchDelivered }) !== null;
  const roster = ROSTER_LEVELS[rosterIdx];

  const newTierAvailable = CAREER_TIERS.find((t) => wouldBeCareerScore >= t.unlockScore && wouldBeDaysWorked >= t.unlockDays && !(careerScore >= t.unlockScore && totalDaysWorked >= t.unlockDays));
  const promotionAvailable = campaign && !gameOver && !!newTierAvailable;
  const promotionLabel = newTierAvailable ? `${newTierAvailable.name} unlocks` : "";

  const [awayBanner, setAwayBanner] = useState(null);
  // "all" = music and clicks; "sfx" = clicks only; "silent" = nothing, and the audio context is suspended.
  const [soundMode, setSoundMode] = useState("all");
  const musicMuted = soundMode !== "all";
  // Off-shift hunt: one offered per banked run; a correct one leaves a finding
  // that auto-blocks the first matching row of a later run.
  const [pendingHunt, setPendingHunt] = useState(null);
  const [showHunt, setShowHunt] = useState(false);
  const [huntFinding, setHuntFinding] = useState(null);
  // A run checkpointed at its last shift summary, offered back on the career screen.
  const [resumeRun, setResumeRun] = useState(null);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  // Hostile threads released from the watch list this shift. Counted as misses at end of shift.
  const [releasedHostile, setReleasedHostile] = useState(0);
  // The score when this shift began: all that "Bank it" pays for a half-played shift.
  const shiftStartScoreRef = useRef(0);
  // Set once an import or new career is written, so nothing writes the old one back before reload.
  const reloadingRef = useRef(false);
  // Guards: a double tap must not score a row or end a shift twice; a lost run is
  // banked once, when game over is reached, not when the button is tapped.
  const endDayLockRef = useRef(false);
  const gameOverBankedRef = useRef(false);
  // Mirror of the checkpoint last written, so abandoning a shift can offer it back.
  const snapshotRef = useRef(null);
  const midSnapRef = useRef(null);

  useEffect(() => {
    (async () => {
      let parsed = {};
      const raw = await store.get(SAVE_KEY);
      if (raw) {
        try { parsed = JSON.parse(raw); }
        catch (e) { store.set(`${SAVE_KEY}-unreadable-${Date.now()}`, raw); parsed = {}; }
      }
      // Older save: keep an untouched copy before upgrading it, then migrate.
      if (raw && (parsed.saveVersion || 0) < SAVE_VERSION) store.set(`${SAVE_KEY}-pre-v${SAVE_VERSION}`, raw);
      try { parsed = migrateSave(parsed); }
      catch (e) {
        // The copy is kept and the save is read as it stands (migrateSave works
        // on a copy, so nothing was half-changed). Say so rather than carry on silently.
        if (raw) store.set(`${SAVE_KEY}-migrate-failed-${Date.now()}`, raw);
        setTimeout(() => fireToast("Your save couldn't be upgraded", "#E8A33D", "Playing on the old format. A safety copy is kept — export a save code.", 7000, "system"), 1800);
      }

      setCareerScore(parsed.careerScore || 0);
      setPlayedCampaigns(parsed.playedCampaigns || []);
      seenAchievements.current = new Set(parsed.achievements || []);
      setUnlockedIds(parsed.achievements || []);
      setCompanyName(parsed.companyName || "");
      setCompanyRep(typeof parsed.companyRep === "number" ? parsed.companyRep : 70);
      setTotalDaysWorked(parsed.totalDaysWorked || 0);
      setProbationRecord(parsed.probationRecord || null);
      if (parsed.probationTally) probationTallyRef.current = { ...parsed.probationTally };
      setComms(parsed.comms || []);
      setMarcusArcIndex(parsed.marcusArcIndex || 0);
      storyRef.current = parsed.storyFlags || {};
      setCallumState(parsed.callumState || "present");
      if (!parsed.careerSeed) parsed.careerSeed = Math.floor(Math.random() * 1e9);
      careerSeedRef.current = parsed.careerSeed;
      estateSeed = parsed.careerSeed;
      setCallumBeatCount(parsed.callumBeatCount || 0);
      setCommsUnread((parsed.comms || []).filter((m) => !m.read).length);
      setPitchDelivered(!!parsed.pitchDelivered);
      setPitchAnswer(parsed.pitchAnswer || null);
      setMarcusState(parsed.marcusState || "present");
      setAftermathShown(!!parsed.aftermathShown);
      // The shift it falls due on, not just a flag: keep the number.
      setConfigRequestPending(parsed.configRequestPending || false);
      setConfigAnswer(parsed.configAnswer || null);
      setSilenceNextShift(!!parsed.silenceNextShift);
      // Older saves never recorded channel engagement separately from allowed
      // alerts, so recover it from the channel transcript: any reply that isn't
      // the report or ignore label, at phase 2 or later, was a knowing engagement.
      const cpLog = parsed.counterpartLog || [];
      const engagedFromLog = channelEngagedFromLog(cpLog);
      setChannelEngaged(!!parsed.channelEngaged || engagedFromLog);
      setChainByCampaign(parsed.chainByCampaign || {});
      setCounterpartPhase(parsed.counterpartPhase || 0);
      setEverCompromised(!!parsed.everCompromised);
      setControlPerfect(parsed.controlPerfect !== false);
      setEndingReached(parsed.endingReached || null);
      setTookTheDoor(!!parsed.tookTheDoor);
      setInterviewReach(typeof parsed.interviewReach === "number" ? parsed.interviewReach : null);
      setCounterpartLog(parsed.counterpartLog || []);
      setCounterpartTrafficLog(parsed.counterpartTrafficLog || []);
      if (parsed.runSnapshot && parsed.runSnapshot.campaignId) setResumeRun(parsed.runSnapshot);
      setRosterFloor(parsed.rosterFloor || 0);
      setSoundMode(parsed.soundMode || (parsed.musicMuted ? "sfx" : "all"));
      soundSilent = parsed.soundMode === "silent";
      if (parsed.lifetimeStats) setStats((st) => ({ ...st, totalBlocks: parsed.lifetimeStats.totalBlocks || 0, longestCleanStreak: parsed.lifetimeStats.longestCleanStreak || 0 }));
      setPendingHunt(parsed.pendingHunt || null);
      setPendingPromotion(parsed.pendingPromotion || null);
      setHuntFinding(parsed.huntFinding || null);
      const loadedRosterIdx = Math.max(parsed.rosterFloor || 0, rosterIndexFor(parsed.careerScore || 0, parsed.totalDaysWorked || 0));
      prevRosterIdx.current = loadedRosterIdx;
      highestRosterIdxRef.current = loadedRosterIdx;

      const now = Date.now();
      let bonusScore = parsed.careerScore || 0;
      // The retainer pays once per calendar day. Reopening the app, or moving
      // the clock within a day, brings the flavour back but not the points.
      const d0 = new Date(now);
      const today = `${d0.getFullYear()}-${d0.getMonth() + 1}-${d0.getDate()}`;
      let paidDay = parsed.awayBonusDay || null;
      if (parsed.lastSeen) {
        const hoursAway = (now - parsed.lastSeen) / 3600000;
        if (hoursAway >= 1) {
          const bonus = paidDay === today ? 0 : (hoursAway >= 72 ? 40 : hoursAway >= 24 ? 25 : hoursAway >= 4 ? 10 : 5);
          if (bonus > 0) paidDay = today;
          const arcActive = (parsed.counterpartPhase || 0) >= 1 && !parsed.endingReached;
          let lines = [...OFFSHIFT_LINES].sort(() => Math.random() - 0.5).slice(0, 2);
          if (arcActive) lines = [lines[0], OFFSHIFT_COUNTERPART_LINES[Math.floor(Math.random() * OFFSHIFT_COUNTERPART_LINES.length)]];
          const label = hoursAway >= 48 ? `${Math.round(hoursAway / 24)} days` : hoursAway >= 1.5 ? `${Math.round(hoursAway)} hours` : "under an hour";
          bonusScore += bonus;
          setAwayBanner({ label, lines, bonus });
          setCareerScore(bonusScore);
        }
      }
      storedPayloadRef.current = { ...parsed, careerScore: bonusScore, lastSeen: now, awayBonusDay: paidDay };
      store.set(SAVE_KEY, JSON.stringify(storedPayloadRef.current));
      setCareerLoaded(true);
    })();
  }, []);

  // voice: "vesper" (default) is her talking; "system" is the shift log reporting
  // an outcome. Only her lines carry her name — which is what makes them land.
  const fireToast = (text, color, sub, duration, voice, hold) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    // Default dwell scales with how much there is to read. Vesper's longer
    // lines were previously gone before they'd been finished. A fast player
    // isn't held up — the next decision replaces the toast either way.
    const chars = (text || "").length + (sub || "").length;
    const auto = Math.min(7600, Math.max(4200, 1900 + chars * 58));
    setToast({ text, color, sub, voice: voice || "vesper", hold: !!hold, key: Date.now() + Math.random() });
    // A held toast (probation feedback) stays until tapped or until the next call is reviewed.
    if (!hold) toastTimer.current = setTimeout(() => setToast(null), duration || auto);
  };

  useEffect(() => {
    saveFailHandler = () => fireToast("Couldn't save", "#E8A33D", "Storage is full or blocked. Export a save code so nothing is lost.", 7000, "system");
    return () => { saveFailHandler = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!careerLoaded || prevRosterIdx.current === null) return;
    if (rosterIdx > prevRosterIdx.current && rosterIdx > highestRosterIdxRef.current) {
      const hire = NAMED_HIRES[rosterIdx - 1];
      if (hire) fireToast(`${hire.name} joins as ${hire.role}`, "#3DDBD9", hire.quirk, 3800);
      highestRosterIdxRef.current = rosterIdx;
    }
    prevRosterIdx.current = rosterIdx;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rosterIdx, careerLoaded]);

  // Android back. Closes the top modal; swallows it on scenes that must be answered;
  // on a shift it asks before abandoning; on the career screen it leaves the app.
  const backRef = useRef(() => {});
  backRef.current = () => {
    if (ruleRow) return setRuleRow(null);
    if (showSaveCode) return setShowSaveCode(false);
    if (showHowTo) return setShowHowTo(false);
    if (showRoster) return setShowRoster(false);
    if (showTrophies) return setShowTrophies(false);
    if (showPress) return setShowPress(false);
    if (confirmAbandon) return setConfirmAbandon(false);
    if (showHunt) return setShowHunt(false);
    if (showPitch || showClimax || showEpilogue || showRedemption || showChannel || pendingComms || pendingPromotion || interstitial || summary || screen === "splash") return;
    if (screen === "game" && campaign) return setConfirmAbandon(true);
    const A = nativePlugin("App");
    if (A && A.exitApp) A.exitApp();
  };
  useEffect(() => {
    const A = nativePlugin("App");
    if (!A || !A.addListener) return;
    let handle = null;
    const pr = A.addListener("backButton", () => backRef.current());
    Promise.resolve(pr).then((h) => { handle = h; }).catch(() => {});
    return () => { if (handle && handle.remove) handle.remove(); };
  }, []);

  // Score follows state: attack-chain progress, tier, and the silence after the pitch.
  useEffect(() => {
    const inShift = screen === "game" && campaign;
    const threat = inShift && chainIndex > 0 ? Math.min(1, chainIndex / (campaign.stages.length - 1)) : 0;
    music.setMood({ threat, thin: inShift && tierId === "directorate", silent: inShift && silentShift });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, campaign, chainIndex, tierId, silentShift, music.on]);

  useEffect(() => {
    if (screen !== "title" || bootStep >= BOOT_LINES.length) return;
    const t = setTimeout(() => setBootStep((s) => s + 1), 480);
    return () => clearTimeout(t);
  }, [screen, bootStep]);

  useEffect(() => {
    if (screen !== "splash") return;
    const t = setTimeout(() => setScreen("title"), 2400);
    return () => clearTimeout(t);
  }, [screen]);

  const skipBoot = () => {
    if (bootStep < BOOT_LINES.length) { setBootStep(BOOT_LINES.length); return; }
    // Music is on by default: browsers need a tap first, and this is it.
    if (!musicMuted) music.start();
    setScreen("career");
  };

  // The mute button remembers itself across sessions.
  const cycleSound = () => {
    const next = soundMode === "all" ? "sfx" : soundMode === "sfx" ? "silent" : "all";
    setSoundMode(next);
    soundSilent = next === "silent";
    const wantMusic = next === "all";
    if (wantMusic !== music.on) music.toggle();
    if (next === "silent") setTimeout(() => { if (soundSilent) suspendAudio(); }, 600);
    else resumeAudio();
    saveCareer({ soundMode: next, musicMuted: !wantMusic });
  };

  // Replace this career with a save code's. The old save is kept under its own key.
  const importSave = (text) => {
    const migrated = readSaveCode(text);
    if (!migrated) return "That isn't a Perimeter save code. Copy the whole string and try again.";
    store.set(`${SAVE_KEY}-before-import-${Date.now()}`, JSON.stringify(storedPayloadRef.current));
    store.set(SAVE_KEY, JSON.stringify(migrated));
    reloadingRef.current = true;
    setTimeout(() => window.location.reload(), 150);
    return null;
  };

  // A fresh career. The old one is kept under its own key. What belongs to the player
  // rather than the career (campaigns played, lifetime stats, achievements, sound) carries over.
  const startNewCareer = () => {
    const old = storedPayloadRef.current || {};
    store.set(`${SAVE_KEY}-before-newcareer-${Date.now()}`, JSON.stringify(old));
    const keep = { saveVersion: SAVE_VERSION };
    ["playedCampaigns", "lifetimeStats", "achievements", "soundMode", "musicMuted"].forEach((k) => { if (old[k] !== undefined) keep[k] = old[k]; });
    store.set(SAVE_KEY, JSON.stringify(keep));
    reloadingRef.current = true;
    setTimeout(() => window.location.reload(), 150);
  };

  const unlockedTierIds = useMemo(() => CAREER_TIERS.filter((t) => careerScore >= t.unlockScore && totalDaysWorked >= t.unlockDays).map((t) => t.id), [careerScore, totalDaysWorked]);

  useEffect(() => {
    if (careerLoaded && careerScore === 0 && playedCampaigns.length === 0) setShowHowTo(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [careerLoaded]);

  function saveCareer(patch) {
    if (reloadingRef.current) return;
    storedPayloadRef.current = { ...storedPayloadRef.current, ...patch };
    store.set(SAVE_KEY, JSON.stringify(storedPayloadRef.current));
  }

  // The away clock starts when the player actually leaves, not when the app
  // last launched — otherwise a long session reads as time off shift.
  useEffect(() => {
    if (!careerLoaded) return;
    const stamp = () => {
      const f = midSnapRef.current;
      saveCareer(f ? { lastSeen: Date.now(), runSnapshot: f() } : { lastSeen: Date.now() });
    };
    const markAway = () => { if (document.visibilityState === "hidden") stamp(); };
    const onPageHide = () => stamp();
    document.addEventListener("visibilitychange", markAway);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", markAway);
      window.removeEventListener("pagehide", onPageHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [careerLoaded]);

  // Mid-shift checkpoint. Rebuilt every render, written only when the app is
  // sent to the background, so a kill after a bad call keeps the call and the
  // hidden rows already injected, instead of replaying the shift from the
  // last summary. Null whenever there is no shift in progress to save.
  // Everything both checkpoints need to put a run back exactly as it was.
  const runState = () => ({
    v: 1, campaignId: campaign.id, tierId, day, dayType, nextDayType, chainIndex, reputation, score,
    rules, artifacts, pendingFlareUps, sensitivity, stats, maxCombo, comboStreak, pressLog: pressLog.slice(0, 20),
    watchList, events, silentShift, idCounter, probationTally: { ...probationTallyRef.current },
    dailyOrders, dailyTickets, amendedOrderId, pendingAmendment, escalatePool, releasedHostile,
    shiftStartScore: shiftStartScoreRef.current, vesperSpoke: { ...vesperSpokeRef.current },
  });
  midSnapRef.current = (screen === "game" && careerLoaded && campaign && !summary && !gameOver && events.length > 0 && !endDayLockRef.current)
    ? () => ({ ...runState(), mid: true, summary: null, showPitch: null, dayPhase, interstitial, afternoon: afternoonQueueRef.current, directive })
    : null;

  // Run checkpoint. Written whenever a shift summary is on screen, so if the OS
  // kills the app the most a player loses is the shift they were in. A pending
  // Marcus pitch rides along so the scene can't be lost with it. Game over
  // clears it: a lost run can't be resumed.
  useEffect(() => {
    if (!careerLoaded || !campaign) return;
    if (gameOver) { snapshotRef.current = null; saveCareer({ runSnapshot: null }); return; }
    if (!summary) return;
    const snap = { ...runState(), summary, showPitch };
    snapshotRef.current = snap;
    saveCareer({ runSnapshot: snap });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, gameOver, showPitch]);

  // A lost run is banked the moment it is lost. Waiting for "Back to career" meant
  // closing the app on the game-over screen erased the loss, its rep hit and its days.
  useEffect(() => {
    if (!gameOver || !campaign || !careerLoaded) return;
    if (gameOverBankedRef.current) return;
    gameOverBankedRef.current = true;
    snapshotRef.current = null;
    bankRun({ score, day, gameOver: true, tierId, cleanStreak: stats.cleanStreak, events, campaign });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOver]);

  const submitCompanyName = (raw) => {
    const name = (raw || "").trim().slice(0, 28) || "Unnamed Ops";
    setCompanyName(name);
    setRenamingCompany(false);
    saveCareer({ companyName: name });
  };

  // Achievements are a permanent, persisted record — once true, always true, never re-derived live.
  useEffect(() => {
    if (!careerLoaded) return;
    const full = { ...stats, score, careerScore, playedCount: playedCampaigns.length, rosterFull: rosterIdx >= ROSTER_LEVELS.length - 1 };
    const qualifying = ACHIEVEMENTS.filter((a) => a.check(full)).map((a) => a.id);
    const newOnes = qualifying.filter((id) => !seenAchievements.current.has(id));
    if (newOnes.length) {
      newOnes.forEach((id) => seenAchievements.current.add(id));
      const merged = Array.from(seenAchievements.current);
      setUnlockedIds(merged);
      const a = ACHIEVEMENTS.find((x) => x.id === newOnes[0]);
      fireToast(`Trophy unlocked: ${a.name}`, "#E0C24F", a.desc, 3000, "system");
      sfx("trophy");
      saveCareer({ careerScore, playedCampaigns, achievements: merged });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, score, careerScore, playedCampaigns, careerLoaded, rosterIdx]);

  function maybeInjectCounterpart(evs) {
    const already = evs.some((e) => e.type === "counterpart");
    if (already) return evs;
    // The voice doesn't come until Marcus has asked. He's the face; it's the operation.
    const nextPhase = counterpartDue({ careerScore, phase: counterpartPhase, days: totalDaysWorked, endingReached, tookTheDoor, marcusOnFloor, pitchDelivered });
    if (!nextPhase) return evs;
    const copy = [...evs];
    copy.splice(Math.floor(Math.random() * (copy.length + 1)), 0, makeCounterpartEvent(nextPhase));
    return copy;
  }

  function maybeInjectCounterpartTraffic(evs, activeOrders) {
    if (endingReached) return evs;
    if (counterpartPhase < 1 || counterpartPhase > 2) return evs; // only during active, unresolved cultivation
    const already = evs.some((e) => e._cpFlag);
    if (already) return evs;
    // Scarcity increases with phase — fewer, heavier as the arc deepens.
    const chance = counterpartPhase === 1 ? 0.22 : 0.12;
    if (Math.random() >= chance) return evs;
    const copy = [...evs];
    copy.splice(Math.floor(Math.random() * (copy.length + 1)), 0, applyRules(makeCounterpartTrafficEvent(counterpartPhase, activeOrders), rulesRef.current));
    return copy;
  }

  // ---------------------------------------------------------------------------
  // Story beat engine (writing pass). One beat per shift at most, chosen from a
  // prioritised list; each fires once and is recorded with the career shift it
  // surfaced on, so later beats can wait "N shifts after X". Clue mail rides in
  // the routine traffic and is never flagged.
  // ---------------------------------------------------------------------------
  const story = (id) => storyRef.current[id];
  function markStory(patch) {
    storyRef.current = { ...storyRef.current, ...patch };
    saveCareer({ storyFlags: storyRef.current });
    setStoryTick((t) => t + 1);
  }
  const shiftsSince = (id, shiftNo) => (story(id) ? shiftNo - story(id) : -1);

  // Comms for a shift. Routine traffic lands silently in the Comms tab with an
  // unread badge; a narrative beat is returned so the caller can put it on the
  // screen straight away. Two different things, deliberately not the same thing.
  function pushDailyComms(dayNum) {
    const shiftNo = totalDaysWorked + dayNum;
    const cs = careerScore;
    const marcusHired = isHired(rosterIdx, "marcus");
    const callumHired = isHired(rosterIdx, "callum") && callumState !== "gone";
    const yukiHired = isHired(rosterIdx, "yuki");
    const deeHired = isHired(rosterIdx, "dee");
    const dirUnlocked = cs >= 400 && totalDaysWorked >= 35;
    // Only choices made with eyes open count: a reply on the channel, or a
    // watched thread released after it showed what it was. A missed row is a slip.
    const knowingContacts = counterpartTrafficLog.filter((x) => x.action === "released-after-watch").length;
    const fresh = [];
    let beat = null;
    // Comms ids must be unique across runs (the event counter resets every run).
    const cid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const mk = (sender, role, text, extra) => ({ id: cid(), sender, role, text, day: dayNum, shiftNo, kind: "beat", read: false, ...(extra || {}) });

    // 1. The shift after the pitch: the floor has changed and nobody says why.
    if (pitchAnswer && !aftermathShown) {
      if (pitchAnswer === "reported") {
        // The report goes up the line. If Callum's gone, the line is Yuki.
        beat = callumHired ? mk("Callum Ashworth", "SOC Lead", MARCUS_AFTERMATH.reportedAck)
          : yukiHired ? mk("Yuki Tanaka", "Detection Engineer", MARCUS_AFTERMATH.reportedAck)
          : mk("Resourcing", null, MARCUS_AFTERMATH.reportedAck);
        fresh.push({ id: cid(), sender: "Resourcing", role: null, text: MARCUS_AFTERMATH.refusedHR, day: dayNum, shiftNo, kind: "routine", read: false });
        setMarcusState("gone");
        saveCareer({ marcusState: "gone", aftermathShown: true });
      } else if (pitchAnswer === "refused") {
        const callumHere = callumHired;
        beat = mk(callumHere ? "Callum Ashworth" : "Resourcing", callumHere ? "SOC Lead" : null,
          callumHere ? MARCUS_AFTERMATH.refusedCallum : MARCUS_AFTERMATH.refusedHR);
        setMarcusState("gone");
        saveCareer({ marcusState: "gone", aftermathShown: true });
      } else {
        beat = mk("Marcus Webb", "Senior Analyst", MARCUS_AFTERMATH.deferred);
        // The request lands one shift later, routed normally, from nobody he knows.
        const due = shiftNo + 1;
        setMarcusState("recovered");
        setConfigRequestPending(due);
        saveCareer({ marcusState: "recovered", aftermathShown: true, configRequestPending: due });
      }
      setAftermathShown(true);
      markStory({ aftermath: shiftNo });
    }

    // 2. Everything else, in priority order. `p` spreads the gentler beats out.
    const candidates = [
      // Callum's fall: restructured out over D/DIR's signature, then one last message.
      { id: "callumRestructure", when: () => callumHired && shiftNo >= CALLUM_BANDS.gone,
        make: () => mk("D/DIR", "Cobalt Directorate", CALLUM_STORY.restructure),
        after: () => { setCallumState("gone"); saveCareer({ callumState: "gone" }); } },
      { id: "callumLast", when: () => story("callumRestructure") && shiftsSince("callumRestructure", shiftNo) >= 1,
        make: () => mk("Callum (personal)", null, CALLUM_STORY.lastMessage) },
      // Callum's one honest moment, in the drone era. A matter of chance at first,
      // certain in his last four shifts so other beats can't crowd it out.
      { id: "callumWarning", when: () => callumHired && shiftNo >= CALLUM_BANDS.drone && shiftNo < CALLUM_BANDS.gone, p: shiftNo >= CALLUM_BANDS.gone - 4 ? undefined : 0.5,
        make: () => mk("Callum Ashworth", "SOC Lead", CALLUM_STORY.warning) },
      // Marcus, refused branch: silence, then the number.
      { id: "marcusNumber", when: () => pitchAnswer === "refused" && story("aftermath") && shiftsSince("aftermath", shiftNo) >= 3,
        make: () => mk("Unknown number", null, MARCUS_STORY.refusedMessage(marcusNumberFor(careerSeedRef.current))) },
      // Dee, the one conversation with a choice in it.
      { id: "deeYuki", when: () => deeHired && pitchDelivered && story("deeRead") && shiftsSince("deeRead", shiftNo) >= 2 && shiftNo >= STORY_SHIFTS.deeYuki,
        make: () => mk("Dee Okafor", "Threat Hunter", DEE_STORY.yuki.text, { options: DEE_STORY.yuki.options, choiceKey: "yukiAnswer" }) },
      // Dee arrives before she says anything about anyone.
      { id: "deeArrival", when: () => deeHired,
        make: () => mk("Dee Okafor", "Threat Hunter", DEE_STORY.arrival) },
      // D/DIR's welcome, on the first shift after the Directorate opens.
      { id: "ddirWelcome", when: () => dirUnlocked,
        make: () => mk("D/DIR", "Cobalt Directorate", DDIR_STORY.welcome) },
      // Dee's read of you, after the pitch — right, whichever it is.
      { id: "deeRead", when: () => deeHired && pitchDelivered && story("deeHunt2"),
        make: () => mk("Dee Okafor", "Threat Hunter", knowinglyCompromised || pitchAnswer === "deferred" || knowingContacts >= 1 ? DEE_STORY.readCareful : DEE_STORY.readClean) },
      { id: "deeDeferred", when: () => deeHired && story("deeArrival") && pitchAnswer === "deferred" && story("aftermath") && shiftsSince("aftermath", shiftNo) >= 2, p: 0.6,
        make: () => mk("Dee Okafor", "Threat Hunter", DEE_STORY.deferred) },
      { id: "deeMarcus", when: () => deeHired && story("deeArrival") && (pitchAnswer === "refused" || pitchAnswer === "reported") && story("aftermath") && shiftsSince("aftermath", shiftNo) >= 1, p: 0.6,
        make: () => mk("Dee Okafor", "Threat Hunter", pitchAnswer === "reported" ? DEE_STORY.marcusReported : DEE_STORY.marcusGone) },
      // Marcus, deferred branch: an innocent question from the Directorate era.
      { id: "marcusCheckIn", when: () => pitchAnswer === "deferred" && configAnswer && marcusState === "recovered", p: 0.5,
        make: () => mk("Marcus Webb", "Senior Analyst", MARCUS_STORY.deferredCheckIn) },
      // Priya notices you've changed.
      { id: "priyaLate", when: () => pitchDelivered && story("aftermath") && shiftsSince("aftermath", shiftNo) >= 2, p: 0.5,
        make: () => mk("Priya Nandan", "Junior Analyst", PRIYA_STORY.late) },
      // Dee quotes the interview back, once, after the pitch.
      { id: "deeInterview", when: () => deeHired && pitchDelivered && interviewReach !== null && story("deeRead") && shiftsSince("deeRead", shiftNo) >= 3, p: 0.6,
        make: () => mk("Dee Okafor", "Threat Hunter", DEE_STORY.interview[interviewReach] || DEE_STORY.interview[2]) },
      // The long middle between the door and the last ask: three mails, spaced out.
      ...DOOR_MAILS.map((m, i) => ({
        id: m.id,
        when: () => tookTheDoor && story("doorTaken") != null && shiftNo - story("doorTaken") >= 2 + i * 4 && (i === 0 || story(DOOR_MAILS[i - 1].id)),
        p: 0.7,
        make: () => mk(m.sender, m.role, m.text),
      })),
      // Dee's hunt.
      { id: "deeHunt1", when: () => deeHired && shiftsSince("deeArrival", shiftNo) >= 2, p: 0.6,
        make: () => mk("Dee Okafor", "Threat Hunter", DEE_STORY.hunt1) },
      { id: "deeHunt2", when: () => deeHired && shiftsSince("deeHunt1", shiftNo) >= 2, p: 0.6,
        make: () => mk("Dee Okafor", "Threat Hunter", DEE_STORY.hunt2) },
    ];
    if (!beat) {
      const pick = candidates.find((c) => !story(c.id) && c.when() && (c.p == null || Math.random() < c.p));
      if (pick) {
        beat = pick.make();
        markStory({ [pick.id]: shiftNo });
        if (pick.after) pick.after();
      }
    }

    // 3. Marcus's arc runs in order, one line at a time, and does not repeat.
    // Once he's asked, the build-up is over: he's either gone or recovered.
    if (!beat && marcusHired && !pitchDelivered && marcusState === "present" && marcusArcIndex < COLLEAGUE_ARC_LINES.length && Math.random() < ((COLLEAGUE_ARC_LINES.length - marcusArcIndex) >= (35 - shiftNo) && shiftNo >= 10 ? 1 : 0.3)) {
      beat = mk("Marcus Webb", "Senior Analyst", COLLEAGUE_ARC_LINES[marcusArcIndex]);
      const nextIdx = marcusArcIndex + 1;
      setMarcusArcIndex(nextIdx);
      saveCareer({ marcusArcIndex: nextIdx, marcusArcVersion: 2 });
    } else if (!beat && callumHired && shiftNo < CALLUM_BANDS.cracking && callumBeatCount < 4 && Math.random() < 0.18) {
      // Callum's genuine era: he's still the analyst he was.
      let pool = MANAGER_LINES_GENUINE;
      if (probationRecord && probationRecord.total > 0 && Math.random() < 0.3) {
        pool = probationRecord.correct / probationRecord.total >= 0.7 ? MANAGER_LINES_PROBATION_STRONG : MANAGER_LINES_PROBATION_WEAK;
      }
      beat = mk("Callum Ashworth", "SOC Lead", pool[Math.floor(Math.random() * pool.length)]);
      const nextCount = callumBeatCount + 1;
      setCallumBeatCount(nextCount);
      saveCareer({ callumBeatCount: nextCount });
    }

    // 4. Clue mail: at most one a shift, routine, never flagged.
    const clues = [
      { id: "priyaEarly", when: () => isHired(rosterIdx, "priya"), msg: { sender: "Priya", text: PRIYA_STORY.early } },
      { id: "yukiCdn", when: () => yukiHired && shiftNo >= STORY_SHIFTS.yukiCdn, msg: YUKI_CLUES.cdnRule },
      { id: "yukiWeekendOff", when: () => yukiHired && story("yukiCdn") && shiftsSince("yukiCdn", shiftNo) >= 3, msg: YUKI_CLUES.weekendOff },
      { id: "yukiWeekendPush", when: () => yukiHired && story("yukiWeekendOff") && shiftsSince("yukiWeekendOff", shiftNo) >= 1, msg: YUKI_CLUES.weekendPush },
      { id: "yukiVesper", when: () => yukiHired && shiftNo >= STORY_SHIFTS.yukiVesper, msg: YUKI_CLUES.vesperModule },
      { id: "ddirCredit", when: () => dirUnlocked && story("ddirWelcome") && shiftsSince("ddirWelcome", shiftNo) >= 2, msg: { sender: "D/DIR", text: DDIR_STORY.credit } },
      { id: "ddirAudit", when: () => dirUnlocked && !!configAnswer, msg: { sender: "D/DIR", text: configAnswer === "approved" ? DDIR_STORY.auditRevoked : DDIR_STORY.auditRule } },
    ];
    // The first thing that's slightly wrong, on shift 2. Never explained,
    // never mentioned again. It reads differently once Marcus has spoken.
    if (!story("onboardingFile") && shiftNo >= 2) {
      fresh.push({ id: cid(), sender: "IT Service Desk", role: null, text: ONBOARDING_FILE_MAIL, day: dayNum, shiftNo, kind: "routine", read: false });
      markStory({ onboardingFile: shiftNo });
    }
    const clue = fresh.length ? null : clues.find((c) => !story(c.id) && c.when() && Math.random() < 0.5);
    if (clue) {
      fresh.push({ id: cid(), sender: clue.msg.sender, role: null, text: clue.msg.text, day: dayNum, shiftNo, kind: "routine", read: false });
      markStory({ [clue.id]: shiftNo });
    }

    // 5. Ordinary traffic. Senders are whoever is still on the floor.
    const floor = NAMED_HIRES.slice(0, rosterIdx).filter((h) =>
      !(h.name === "Marcus Webb" && marcusState === "gone") && !(h.name === "Callum Ashworth" && callumState === "gone"));
    const routineCount = Math.random() < 0.7 ? 2 : 1;
    for (let i = 0; i < routineCount; i++) {
      const roll = Math.random();
      // Callum's cracking and drone years arrive as ordinary mail — which is the point.
      const mode = callumHired && shiftNo >= CALLUM_BANDS.cracking && roll < 0.14 ? "manager"
        : roll < 0.28 ? "cobalt"
        : roll < 0.40 ? "vendor"
        : roll < 0.48 ? "procurement"
        : roll < 0.62 ? "client"
        : roll < 0.76 ? "industry"
        : roll < 0.88 ? "threatfeed"
        : "normal";
      const senderName = floor.length ? floor[Math.floor(Math.random() * floor.length)].name.split(" ")[0] : "Helpdesk";
      // Cobalt mail only goes out over D/DIR's name once D/DIR has introduced themself.
      const signedShift = mode === "cobalt" && !story("ddirWelcome") ? 0 : shiftNo;
      const ev = pickRoutineMail(senderName, mode, companyRep, signedShift, probationRecord);
      fresh.push({ id: cid(), sender: ev.sender, role: null, text: ev.text, day: dayNum, shiftNo, kind: "routine", read: false });
    }

    // Cap routine mail only. Beats and config requests are the story: Marcus's early
    // lines must still be readable at the pitch, so they are never dropped.
    const merged = [...comms, ...(beat ? [beat] : []), ...fresh];
    let routineKept = 0;
    const all = merged.reduceRight((acc, m) => {
      if (m.kind === "beat" || m.kind === "config" || ++routineKept <= COMMS_ROUTINE_CAP) acc.unshift(m);
      return acc;
    }, []);
    setComms(all);
    setCommsUnread((n) => n + fresh.length + (beat ? 1 : 0));
    saveCareer({ comms: all });
    return beat;
  }

  // Vesper's arc: one line at the start of a shift, when the story has earned it.
  function pickVesperBeat(dayNum) {
    const shiftNo = totalDaysWorked + dayNum;
    const steps = [
      { id: "vMarcus", when: () => story("aftermath") && shiftsSince("aftermath", shiftNo) >= 2, text: VESPER_ARC.marcus },
      { id: "vWitness", when: () => pitchDelivered, text: VESPER_ARC.witness },
      { id: "vProtector", when: () => !pitchDelivered && shiftNo >= STORY_SHIFTS.vesperProtector, text: VESPER_ARC.protector },
      { id: "vCompanion", when: () => shiftNo >= STORY_SHIFTS.vesperCompanion, text: VESPER_ARC.companion },
    ];
    const step = steps.find((x) => !story(x.id) && x.when());
    if (!step) return null;
    markStory({ [step.id]: shiftNo });
    return step.text;
  }
  function sayVesperBeat(dayNum, delay) {
    const line = pickVesperBeat(dayNum);
    if (line) setTimeout(() => { fireToast(line, "#7A8CA3", null, 7200); sfx("vesper"); }, delay);
  }

  // A comms beat with a choice (Dee's question about Yuki). The answer is
  // recorded for the story and for Red Team, and changes nothing else.
  function answerBeat(msg, opt) {
    markStory({ [msg.choiceKey]: opt.value });
    const updated = comms.map((m) => (m.id === msg.id ? { ...m, answered: opt.value, reply: opt.reply, read: true } : m));
    setComms(updated);
    saveCareer({ comms: updated });
    setPendingComms({ ...msg, answered: opt.value, reply: opt.reply, read: true });
  }

  const startGame = (c, tId) => {
    idCounter = 1;
    setSummary(null);
    setCampaign(c);
    setTierId(tId);
    setDay(1);
    setDayType("quiet");
    setNextDayType(null);
    // The intrusion you left behind is still there. It comes back eased, never within reach of a breach.
    const carried = Math.min(chainByCampaign[c.id] ?? -1, c.stages.length - 1);
    setChainIndex(carried);
    if (carried >= 0) setTimeout(() => fireToast(`${c.name}: picked up again`, "#6B7A99", `The actor is back at ${c.stages[carried].label}`, 4200, "system"), 900);
    setReputation(100);
    setScore(0);
    setRules([]);
    setArtifacts([]);
    setSensitivity(50);
    setTab("log");
    setGameOver(false);
    gameOverBankedRef.current = false;
    endDayLockRef.current = false;
    snapshotRef.current = null;
    setComboStreak(0);
    setMaxCombo(0);
    setPressLog([]);
    // Per-run counters start over with the run; lifetime ones carry.
    setStats((s) => ({ ...s, cleanStreak: 0, totalRulesWritten: 0, daysSurvived: 0 }));
    setDirective(pickDirective());
    // A run's first shift is never amended.
    const { orders: initOrders, tickets: initTickets } = shiftBriefing(careerSeedRef.current, totalDaysWorked, 1, tId, c);
    setDailyOrders(initOrders);
    setDailyTickets(initTickets);
    setEscalatePool(computeEscalatePool(tId, rosterIdx, marcusState === "gone", callumState === "gone"));
    setTerminatedByRep(false);
    setAmendedOrderId(null);
    setPendingAmendment(null);
    setReleasedHostile(0);
    shiftStartScoreRef.current = 0;
    setScreen("game");
    setWatchList([]);
    vesperSpokeRef.current = { miss: false, fp: false };
    // The first shift after the pitch runs without the heartbeat.
    setSilentShift(silenceNextShift);
    if (silenceNextShift) { setSilenceNextShift(false); saveCareer({ silenceNextShift: false }); }
    rulesRef.current = [];
    const fullDay = applyHuntFinding(maybeInjectCounterpartTraffic(maybeInjectCounterpart(
      withSeed(shiftSeed(careerSeedRef.current, totalDaysWorked + 1, c.id), () => {
        let first = generateDay(c, 1, [], "quiet", tId, [], initOrders, initTickets);
        if (tId === "msp" && initTickets.length) first = ensureTicketRows(first, initTickets, c, initOrders);
        return totalDaysWorked === 0 ? [...makePrimerRows(c, initOrders), ...first] : first;
      })), initOrders));
    const { morning, afternoon } = splitDayBatches(fullDay);
    afternoonQueueRef.current = afternoon;
    setDayPhase("morning");
    setInterstitial(null);
    setEvents(morning);
    const openingBeat = pushDailyComms(1);
    if (openingBeat) setTimeout(() => setPendingComms(openingBeat), 1800);
    sayVesperBeat(1, 5200);
    if (!playedCampaigns.includes(c.id)) {
      const nextPlayed = [...playedCampaigns, c.id];
      setPlayedCampaigns(nextPlayed);
      saveCareer({ careerScore, playedCampaigns: nextPlayed, achievements: Array.from(seenAchievements.current) });
    }
    // Computed here rather than read from the derived flag: day has only just
    // been set to 1, so the closure below would otherwise see a stale value.
    const startingShiftNo = totalDaysWorked + 1;
    // Tickets first appear above the MSP floor. Say what they are once, when they do.
    if (initTickets.length && !storedPayloadRef.current.ticketsIntroShown) {
      saveCareer({ ticketsIntroShown: true });
      setTimeout(() => fireToast("Approved changes are listed above the log", "#3DDBD9", "A row that matches one — host, port and window — is covered", 6500, "system"), 2600);
    }
    const startingOnProbation = !probationRecord && startingShiftNo <= PROBATION_SHIFTS;
    if (startingOnProbation && startingShiftNo === 1) {
      setTimeout(() => fireToast(PROBATION_INTRO_LINES[0], "#3DDBD9", PROBATION_INTRO_LINES[1], 5200), 300);
      setTimeout(() => fireToast(PROBATION_INTRO_LINES[2], "#3DDBD9", `Today: ${c.name}`, 5200), 5700);
    } else if (startingOnProbation) {
      setTimeout(() => fireToast(vesperLine("missionStart", companyName), "#3DDBD9", `Probation — shift ${startingShiftNo} of ${PROBATION_SHIFTS}`), 300);
    } else if (((careerSeedRef.current + totalDaysWorked * 7) >>> 0) % 5 === 0) {
      // Past probation she opens a run about one time in five; otherwise the shift log says it.
      setTimeout(() => fireToast(vesperLine("missionStart", companyName), "#3DDBD9", `Today: ${c.name}`), 300);
    } else {
      setTimeout(() => fireToast(`Today: ${c.name}`, "#3DDBD9", null, undefined, "system"), 300);
    }
  };

  function generateDay(c, runDay, ruleList, type, tId, flareUps, activeOrders, tickets) {
    const td = tierDiff(tId);
    const d = runDay + tierCareerOffset(tId, totalDaysWorked);
    const count = (type === "chaos" ? 8 + Math.floor(rnd() * 3) : type === "quiet" ? 3 + Math.floor(rnd() * 2) : 5 + Math.min(Math.floor(d / 3), 3)) + td.extraEvents;
    const evs = [];
    for (let i = 0; i < count; i++) evs.push(makeEvent(c, d, type, td, activeOrders));
    if (type === "chaos") evs.splice(Math.floor(rnd() * evs.length), 0, makeCriticalEvent(c, activeOrders));
    if (c.agentAI && rnd() < 0.35) evs.splice(Math.floor(rnd() * evs.length), 0, makeSocialEvent());
    (flareUps || []).forEach((a) => evs.splice(Math.floor(rnd() * evs.length), 0, makeFlareUpEvent(a)));
    (tickets || []).forEach((ticket) => {
      if (ticket.violatesOrder && !activeOrders.includes(ticket.violatesOrder)) return;
      if (rnd() < 0.7) evs.splice(Math.floor(rnd() * (evs.length + 1)), 0, makeTicketCoveredEvent(ticket));
      if (rnd() < 0.6) evs.splice(Math.floor(rnd() * (evs.length + 1)), 0, makeNearMissEvent(ticket, c, activeOrders));
    });
    return evs.map((e) => applyRules(e, ruleList));
  }

  // Splits a day's full event set into a morning batch and an afternoon batch,
  // so a shift has real shape instead of one flat queue.
  function splitDayBatches(fullEvents) {
    const total = fullEvents.length;
    const morningCount = Math.max(2, Math.ceil(total * 0.6));
    return { morning: fullEvents.slice(0, morningCount), afternoon: fullEvents.slice(morningCount) };
  }

  const flaggedIds = useMemo(() => {
    const flags = new Set();
    const effectiveSensitivity = Math.min(100, sensitivity + roster.sensorBonus);
    events.forEach((e) => {
      if (e.status !== "pending" || e.type === "social" || e.type === "counterpart") return;
      const p = e.malicious ? effectiveSensitivity / 140 : (effectiveSensitivity / 2) / 140;
      // Capped below certainty for both kinds: at the default 50 the raw hostile rate
      // was 1.07, so every hostile row was flagged and an unflagged row was always
      // safe. Capping only hostile would flip the tell at max sensitivity, where
      // benign rows saturate instead.
      const rate = Math.min(SENSOR_FLAG_CAP, p * 3);
      if ((e.sensorRoll ?? 1) < rate) flags.add(e.id);
    });
    return flags;
  }, [events, sensitivity, roster.sensorBonus]);

  const resolveEvent = (id, action) => {
    const e = events.find((ev) => ev.id === id);
    if (!e || e.status !== "pending") return;
    if (action === "escalated") {
      if (onProbation || escalatePool <= 0) return;
      setEscalatePool(p => p - 1);
      setComboStreak(0);
      setEvents((prev) => prev.map((ev) => (ev.id === id ? { ...ev, status: "escalated" } : ev)));
      fireToast("Escalated — someone will call it at end of shift", "#6B7A99", "They can be wrong", 2200, "system");
      sfx("typing");
      if (e._cpFlag) {
        const newTrafficLog = [...counterpartTrafficLog, { phase: e._cpFlag.phase, day, action: "escalated", clean: null }];
        setCounterpartTrafficLog(newTrafficLog);
        saveCareer({ counterpartTrafficLog: newTrafficLog });
      }
      return;
    }
    const correct = (action === "blocked" && e.malicious) || (action === "allowed" && !e.malicious);
    // Probation: Vesper marks the call out loud. Only fires for real traffic
    // decisions — social-engineering and staff-chat items keep their own copy,
    // and nothing here inspects _cpFlag.
    if (onProbation && e.type !== "social") {
      probationTallyRef.current = {
        correct: probationTallyRef.current.correct + (correct ? 1 : 0),
        total: probationTallyRef.current.total + 1,
      };
      let probMsg;
      if (correct) {
        const pp = PROBATION_REVIEW[action === "blocked" ? "blockGood" : "allowGood"];
        probMsg = pp[Math.floor(Math.random() * pp.length)];
      } else if (action === "blocked") {
        probMsg = e.ticketId
          ? `Covered by ${e.ticketId} — check the ticket fields.`
          : PROBATION_REVIEW.falsePositive[Math.floor(Math.random() * PROBATION_REVIEW.falsePositive.length)];
      } else {
        if (e._violation?.order) {
          const orderObj = STANDING_ORDERS_POOL.find(o => o.id === e._violation.order);
          const orderNum = dailyOrders.indexOf(e._violation.order) + 1;
          probMsg = orderNum > 0
            ? `That broke Order ${orderNum} — ${orderObj?.text || e._violation.order}.`
            : `That broke a standing rule — ${orderObj?.text || "check the orders"}.`;
        } else {
          // No order broke. Say what is actually true of this row, never that the source is foreign when it is ours.
          const inside = e.srcHost && ESTATE.hosts.some((h) => h.name === e.srcHost);
          probMsg = inside
            ? "Nothing broke an order, and the source is ours. It was hostile on behaviour — look at the hour, the destination, the size."
            : "Nothing broke an order. The source isn't in the estate, and what it did gave it away.";
        }
      }
      // The three first-shift rows each teach one thing, so they get their own line.
      if (e._lesson === "order" && correct) {
        const n = dailyOrders.indexOf(e._violation?.order) + 1;
        probMsg = n > 0 ? `Right. It broke Order ${n}. Check the orders first — a broken one is hostile.` : "Right. It broke a standing order. Check the orders first.";
      } else if (e._lesson === "ticket") {
        probMsg = correct ? "Right. An approved change covers it — same host, port and window." : "That was covered by an approved change. Check the ticket's host, port and window before you block.";
      } else if (e._lesson === "nearmiss") {
        const f = { user: "the account is different", srcHost: "the source host is different", dstHost: "the destination is different", time: "it's outside the approved window" }[e._nearMissField] || "one field is off";
        probMsg = correct ? `Right. It looks like the change, but ${f}.` : `Close to the approved change — but ${f}. A ticket only covers what it says.`;
      } else if (e._lesson === "clean") {
        probMsg = correct ? "Right. Our host, an ordinary job, nothing broken. Most of the log is this." : "That was routine. No order broken and nothing odd about it — a block here costs the client.";
      }
      fireToast(probMsg, correct ? "#5CC77E" : "#E8A33D", "Probation — call reviewed", undefined, undefined, true);
      sfx(correct ? "block" : "falsepos");
      if (correct) { const next = comboStreak + 1; setComboStreak(next); setMaxCombo((m) => Math.max(m, next)); }
      else setComboStreak(0);
      if (correct && action === "blocked") setScore((sc) => sc + BLOCK_POINTS);
      setEvents((prev) => prev.map((ev) => (ev.id === id ? { ...ev, status: action } : ev)));
      if (e._cpFlag) {
        const clean = action === "blocked";
        const newTrafficLog = [...counterpartTrafficLog, { phase: e._cpFlag.phase, day, action, clean }];
        setCounterpartTrafficLog(newTrafficLog);
        const compromised = !clean || everCompromised;
        if (!clean) setEverCompromised(true);
        saveCareer({ counterpartTrafficLog: newTrafficLog, everCompromised: compromised });
      }
      return;
    }
    // Directorate: leave it running under observation. Neither a block nor an
    // allow — a decision deferred, at a price. Resolved from the Rules tab.
    if (action === "watched") {
      if (watchList.length >= WATCH_SLOTS) return;
      setWatchList((prev) => [...prev, { id: e.id, note: e.obs ?? e.note, proto: e.proto, port: e.port, attack: e.attack, technique: e.technique,
        malicious: e.malicious, cp: !!e._cpFlag, cpPhase: e._cpFlag ? e._cpFlag.phase : null, shiftsWatched: 0 }]);
      setEvents((prev) => prev.map((ev) => (ev.id === id ? { ...ev, status: "watched" } : ev)));
      fireToast("Under observation", "#6C8CFF", `Close it within ${WATCH_SHIFTS} shifts or it goes dark`, 2200, "system");
      sfx("typing");
      if (e._cpFlag) {
        // Watching their traffic is its own kind of answer. Recorded, never scored, never shown.
        const newTrafficLog = [...counterpartTrafficLog, { phase: e._cpFlag.phase, day, action: "watched", clean: null }];
        setCounterpartTrafficLog(newTrafficLog);
        saveCareer({ counterpartTrafficLog: newTrafficLog });
      }
      return;
    }
    // Vesper is rationed: routine outcomes are reported by the shift log, not
    // by her. She speaks on streak milestones, rare events, and the first
    // mistake of each kind in a shift — so that when she does talk, it lands.
    const systemToast = (text, color, sub) => fireToast(text, color, sub, 1700, "system");
    if (correct) {
      const next = comboStreak + 1;
      setComboStreak(next); setMaxCombo((m) => Math.max(m, next));
      const milestone = next === 5 || next === 10 || next === 20;
      // A correct block is paid now; a correct allow earns nothing but keeps the
      // streak. Combo, clean-shift and directive bonuses still land at the summary.
      if (action === "blocked") setScore((sc) => sc + BLOCK_POINTS);
      const pts = action === "blocked" ? `+${BLOCK_POINTS} · combo x${next}` : `combo x${next}`;
      if (action === "blocked" && e.persistent) {
        setArtifacts((prev) => [...prev, { id: nextId(), note: e.note, proto: e.proto, port: e.port, attack: e.attack, technique: e.technique, daysActive: 0 }]);
        vesperOnce("contained", "#E8A33D", "Contained", "check Rules tab", "contain");
      } else if (e.type === "social") {
        fireToast(vesperLine("socialGood"), "#5CC77E", "Reported — good catch");
        sfx("block");
      } else if (action === "blocked") {
        if (milestone) fireToast(vesperLine("blockGood"), "#5CC77E", pts);
        else systemToast("Blocked", "#5CC77E", pts);
        sfx(e.critical ? "critical" : "block");
      } else {
        if (milestone) fireToast(vesperLine("allowGood"), "#5CC77E", pts);
        else systemToast("Allowed", "#5CC77E", pts);
        sfx("block");
      }
    } else if (action === "blocked" && !e.malicious) {
      setComboStreak(0);
      if (!vesperSpokeRef.current.fp) { vesperSpokeRef.current.fp = true; fireToast(vesperLine("falsePositive"), "#E8A33D", "False positive"); }
      else systemToast("False positive", "#E8A33D", "Legitimate traffic blocked");
      sfx("falsepos");
    } else {
      setComboStreak(0);
      if (e.type === "social") {
        fireToast(vesperLine("socialBad"), "#E85D5D", "Social engineering succeeded");
      } else if (!vesperSpokeRef.current.miss) {
        vesperSpokeRef.current.miss = true;
        fireToast(vesperLine("missed"), "#E85D5D", "Threat missed");
      } else {
        systemToast("Threat missed", "#E85D5D", "It's through");
      }
      sfx("miss");
    }
    setEvents((prev) => prev.map((ev) => (ev.id === id ? { ...ev, status: action } : ev)));
    if (e._cpFlag) {
      // Hidden bookkeeping — never rendered, never affects the score/streak math above.
      // Blocking = resistance signal. Allowing = compliance signal. Neither decides an
      // ending on its own any more: a single allowed alert is a slip, not a position.
      // What it does decide is which Marcus turns up.
      const clean = action === "blocked";
      const newTrafficLog = [...counterpartTrafficLog, { phase: e._cpFlag.phase, day, action, clean }];
      setCounterpartTrafficLog(newTrafficLog);
      const compromised = !clean || everCompromised;
      if (!clean) setEverCompromised(true);
      saveCareer({ counterpartTrafficLog: newTrafficLog, everCompromised: compromised });
    }
  };

  // Close a watched thread. Only now do you find out what it was — and if it
  // was hostile, you've learned something the block button never tells you.
  const closeWatch = (id) => {
    const w = watchList.find((x) => x.id === id);
    if (!w || w.shiftsWatched < 1) return;
    setWatchList((prev) => prev.filter((x) => x.id !== id));
    if (w.malicious) {
      const bonus = 12 + w.shiftsWatched * 8;
      setScore((s) => s + bonus);
      fireToast("Closed. Intel banked.", "#6C8CFF", `+${bonus} · ${w.technique || w.attack || "technique logged"}`, 3200, "system");
      sfx("contain");
    } else {
      setReputation((r) => Math.max(0, r - 3));
      fireToast("Nothing there.", "#E8A33D", "Legitimate traffic, blocked late — someone noticed", 3000, "system");
      sfx("falsepos");
    }
    if (w.cp) {
      const newTrafficLog = [...counterpartTrafficLog, { phase: w.cpPhase, day, action: "closed-after-watch", clean: true }];
      setCounterpartTrafficLog(newTrafficLog);
      saveCareer({ counterpartTrafficLog: newTrafficLog });
    }
  };

  // Release a watched thread — let it go on its way. Right for routine traffic;
  // for a hostile thread, it's an allow you made with your eyes open.
  const releaseWatch = (id) => {
    const w = watchList.find((x) => x.id === id);
    if (!w || w.shiftsWatched < 1) return;
    setWatchList((prev) => prev.filter((x) => x.id !== id));
    if (w.malicious) {
      setChainIndex((c) => Math.min(c + 1, campaign.stages.length - 1));
      setReleasedHostile((n) => n + 1);
      fireToast("Released.", "#E85D5D", "It's through — and you knew what it was", 3000, "system");
      sfx("miss");
    } else {
      setScore((s) => s + 6);
      fireToast("Released.", "#5CC77E", "+6 · routine traffic, correctly let go", 2200, "system");
      sfx("block");
    }
    if (w.cp) {
      const newTrafficLog = [...counterpartTrafficLog, { phase: w.cpPhase, day, action: "released-after-watch", clean: false }];
      setCounterpartTrafficLog(newTrafficLog);
      saveCareer({ counterpartTrafficLog: newTrafficLog });
    }
  };

  // Vesper speaks the first time each kind of thing happens in a shift. After that
  // the same outcome is reported by the shift log, so she talks less as the career
  // fills with persistence, not more.
  const vesperOnce = (kind, color, logText, sub, sfxName) => {
    if (!vesperSpokeRef.current[kind]) {
      vesperSpokeRef.current[kind] = true;
      fireToast(vesperLine(kind), color, sub);
    } else {
      fireToast(logText, color, sub, 1700, "system");
    }
    if (sfxName) sfx(sfxName);
  };

  const markAnswered = (phase) => setEvents((prev) => prev.map((ev) => (ev.type === "counterpart" && ev.phase === phase ? { ...ev, status: "answered" } : ev)));

  const resolveCounterpart = (id) => {
    const e = events.find((ev) => ev.id === id);
    if (!e) return;
    // A stale checkpoint can bring back a message that was already answered.
    if (endingReached || e.phase <= counterpartPhase) { markAnswered(e.phase); return; }
    // The row stays pending until a choice is made, so closing the app can't lose the scene.
    if (e.phase === 3) { setShowClimax(true); return; }
    if (e.phase === 4) { setShowRedemption(true); return; }
    setPendingChannelEvent(e);
    setShowChannel(true);
  };

  const resolveChannelReply = (choice, specificText) => {
    const e = pendingChannelEvent;
    if (!e) return;
    const content = COUNTERPART_CONTENT[e.phase];
    const compromised = choice === "engage";
    const replyText = choice === "engage" ? (specificText || content.engageLabel) : choice === "ignore" ? content.ignoreLabel : content.reportLabel;
    const newLog = [...counterpartLog, { phase: e.phase, from: "them", text: e.note }, { phase: e.phase, from: "you", text: replyText }];
    setCounterpartLog(newLog);
    if (choice === "engage") {
      setEverCompromised(true);
      // A phase-1 reply only breaks the clean record. Knowing engagement starts at the small ask.
      if (e.phase >= 2) setChannelEngaged(true);
      setControlPerfect(false);
      fireToast(content.engageVesper, "#7A8CA3", null, 3600);
      sfx("miss"); sfx("vesper");
    } else if (choice === "ignore") {
      setControlPerfect(false);
      fireToast(content.ignoreVesper, "#8794AD", null, 3600);
      sfx("typing"); sfx("vesper");
    } else {
      fireToast(content.reportVesper, "#5CC77E", null, 3600);
      sfx("block"); sfx("vesper");
    }
    const newPhase = e.phase;
    setCounterpartPhase(newPhase);
    saveCareer({ counterpartPhase: newPhase, everCompromised: compromised || everCompromised, channelEngaged: (compromised && e.phase >= 2) || channelEngaged, controlPerfect: choice === "report" ? controlPerfect : false, counterpartLog: newLog, tookTheDoor });
    setEvents((prev) => prev.map((ev) => (ev.id === e.id ? { ...ev, status: choice } : ev)));
    setShowChannel(false);
    setPendingChannelEvent(null);
  };

  // Endings key off what the player knowingly chose — Marcus's answer, replying
  // on the channel, approving the request — never off a missed alert. A single
  // allowed log line is a slip, not a position.
  // Deferring Marcus alone is not a position: it's leading them on until the
  // request arrives. Approving it is the yes. THE CONTROL still needs no deferral.
  const knowinglyCompromised = channelEngaged || configAnswer === "approved";

  const resolvePitch = (answer) => {
    setPitchDelivered(true);
    setPitchAnswer(answer);
    setShowPitch(null);
    setSilenceNextShift(true);
    // No score, no reputation, no toast from Vesper. The org never learns this happened.
    saveCareer({ pitchDelivered: true, pitchAnswer: answer, pitchVariant: showPitch ? showPitch.variant : null, silenceNextShift: true });
  };

  const resolveClimax = (choice) => {
    markAnswered(3);
    if (choice === "report") {
      const ending = knowinglyCompromised ? "discarded" : (controlPerfect && pitchAnswer !== "deferred" && companyRep >= 50 ? "control" : "loyalist");
      setEndingReached(ending);
      setCounterpartPhase(3);
      saveCareer({ counterpartPhase: 3, endingReached: ending, everCompromised, controlPerfect, tookTheDoor });
      setShowClimax(false);
      setShowEpilogue(true);
      return;
    }
    // Took the door — the story isn't over. Phase 4 decides how it actually ends.
    setTookTheDoor(true);
    setCounterpartPhase(3);
    markStory({ doorTaken: careerShiftNo });
    saveCareer({ counterpartPhase: 3, everCompromised, tookTheDoor: true });
    setShowClimax(false);
    fireToast("Something's different now. You'll know when it matters.", "#7A8CA3", null, 3800);
  };

  const resolveRedemption = (choice) => {
    markAnswered(4);
    const ending = choice === "through" ? "defector" : "redemption";
    setEndingReached(ending);
    setCounterpartPhase(4);
    saveCareer({ counterpartPhase: 4, endingReached: ending, everCompromised, tookTheDoor: true });
    setShowRedemption(false);
    setShowEpilogue(true);
  };

  const eradicateArtifact = (id) => {
    setArtifacts((prev) => prev.filter((a) => a.id !== id));
    setScore((s) => s + 8);
    vesperOnce("eradicated", "#5CC77E", "Eradicated", "+8 · root cause removed", "contain");
  };

  const addRuleFromRow = (fields, action) => {
    if (!fields || !Object.keys(fields).length) return;
    setRules((prev) => [...prev, { id: nextId(), decayed: false, action, fields, match: "", port: "" }]);
    setStats((s) => ({ ...s, totalRulesWritten: s.totalRulesWritten + 1 }));
    setRuleRow(null);
    fireToast(action === "block" ? "Rule added — block" : "Rule added — allow", action === "block" ? "#E85D5D" : "#5CC77E", "Applies to traffic from the next batch on", 2600, "system");
  };
  const removeRule = (id) => setRules((prev) => prev.filter((r) => r.id !== id));
  const refreshRule = (id) => setRules((prev) => prev.map((r) => (r.id === id ? { ...r, decayed: false } : r)));

  const pendingCount = events.filter((e) => e.status === "pending").length;
  const hasPendingCounterpart = events.some((e) => e.type === "counterpart" && e.status === "pending");

  const endDay = () => {
    if (endDayLockRef.current) return;
    endDayLockRef.current = true;
    if (toast && toast.hold) setToast(null);
    // The chain already moved when these were released; here they count as misses.
    let missed = releasedHostile, escalatedBlocks = 0, correctBlocks = 0, falsePositives = 0, autoBlocks = 0, chainAdvance = 0, criticalBonus = 0, criticalMissed = false, fpRepCost = 0;
    const cpEodEntries = [];
    // Escalated rows are called by whoever is on the desk, and the desk is
    // sometimes wrong. Seeded per row, so closing the app doesn't re-roll it.
    const reviewers = [
      isHired(rosterIdx, "priya") && { name: "Priya", acc: 0.7 },
      isHired(rosterIdx, "yuki") && { name: "Yuki", acc: 0.85 },
      isHired(rosterIdx, "dee") && { name: "Dee", acc: 0.9 },
    ].filter(Boolean);
    if (!reviewers.length) reviewers.push({ name: "The day desk", acc: 0.75 });
    const escalation = { count: 0, wrong: 0, by: {} };
    let missedViaException = 0;
    events.forEach((e0) => {
      let e = e0;
      if (e.status === "escalated") {
        const roll = mulberry32((careerSeedRef.current ^ Math.imul(e.id | 0, 0x9E3779B1) ^ Math.imul(totalDaysWorked + day, 0x85EBCA6B)) >>> 0)();
        const rv = reviewers[Math.floor(roll * 7919) % reviewers.length];
        const right = ((roll * 1000) % 1) < rv.acc;
        escalation.count += 1; escalation.by[rv.name] = true;
        if (!right) escalation.wrong += 1;
        e = { ...e, status: (right ? e.malicious : !e.malicious) ? "blocked" : "allowed" };
        // Hand blocks were paid when made. An escalated block is only made now.
        if (e.malicious && e.status === "blocked") escalatedBlocks += 1;
      }
      const blocked = e.status === "blocked" || e.status === "auto-blocked";
      const allowed = e.status === "allowed" || e.status === "auto-allowed" || e.status === "pending";
      if (e.malicious && allowed) { missed += 1; chainAdvance += e.severity || 1; if (e._viaException) missedViaException += 1; if (e.critical) { criticalBonus -= 20; criticalMissed = true; } }
      if (e.malicious && blocked) { correctBlocks += 1; if (e.status === "auto-blocked") autoBlocks += 1; if (e.critical) criticalBonus += 25; }
      if (!e.malicious && blocked) {
        falsePositives += 1;
        const criticalAsset = ESTATE.hosts.find(h => (h.name === e.dstHost || h.name === e.srcHost) && h.critical);
        fpRepCost += criticalAsset ? 12 : 4;
      }
      if (e._cpFlag && (e.status === "auto-blocked" || e.status === "auto-allowed" || e.status === "pending")) {
        cpEodEntries.push({ phase: e._cpFlag.phase, day, action: e.status, clean: e.status === "auto-blocked" });
      }
    });
    const leftoverPending = pendingCount;
    const directiveHit = directive ? directive.check({ missed, correctBlocks, falsePositives, autoBlocks, leftoverPending }) : false;
    const directiveAward = directiveHit ? Math.round(directive.bonus * roster.directiveMult) : 0;
    const comboBonus = maxCombo >= 3 ? maxCombo * 5 : 0;

    // Directorate watch list: each thread ages a shift. After one shift you
    // learn what it is; at WATCH_SHIFTS it goes dark. A hostile thread that
    // goes dark is a miss you chose to risk.
    let watchEscapes = 0;
    const agedWatch = watchList.map((w) => ({ ...w, shiftsWatched: w.shiftsWatched + 1 }));
    const escaped = agedWatch.filter((w) => w.shiftsWatched >= WATCH_SHIFTS);
    escaped.forEach((w) => { if (w.malicious) { watchEscapes += 1; chainAdvance += 1; } });
    missed += watchEscapes;
    setWatchList(agedWatch.filter((w) => w.shiftsWatched < WATCH_SHIFTS));
    const cpEscapeEntries = escaped.filter((w) => w.cp).map((w) => ({ phase: w.cpPhase, day, action: "watch-escaped", clean: false }));
    const allCpEntries = [...cpEodEntries, ...cpEscapeEntries];
    if (allCpEntries.length) {
      const newTrafficLog = [...counterpartTrafficLog, ...allCpEntries];
      setCounterpartTrafficLog(newTrafficLog);
      saveCareer({ counterpartTrafficLog: newTrafficLog });
    }

    const newChainIndex = Math.min(chainIndex + chainAdvance, campaign.stages.length - 1);
    // On probation your calls are reviewed before they go out, so a bad block
    // costs the floor half what it otherwise would. Forgiving by fiction, not
    // by difficulty setting.
    const newReputation = Math.max(0, Math.round(reputation - fpRepCost * roster.repMult * (onProbation ? 0.5 : 1)));
    // Hand-made blocks were paid when they were made; blocks made by your ACL
    // rules or by an escalation are paid here.
    const dayPoints = (autoBlocks + escalatedBlocks) * BLOCK_POINTS + (missed === 0 ? CLEAN_SHIFT_BONUS : 0) - falsePositives * 5
      + directiveAward + comboBonus + criticalBonus;
    const newScore = Math.max(0, score + dayPoints);

    const isClean = missed === 0 && falsePositives === 0;
    const newCleanStreak = isClean ? stats.cleanStreak + 1 : 0;
    const newStats = { ...stats, totalBlocks: stats.totalBlocks + correctBlocks, cleanStreak: newCleanStreak,
      longestCleanStreak: Math.max(stats.longestCleanStreak, newCleanStreak), daysSurvived: day };
    setStats(newStats);
    saveCareer({ lifetimeStats: { totalBlocks: newStats.totalBlocks, longestCleanStreak: newStats.longestCleanStreak } });

    const aged = artifacts.map((a) => ({ ...a, daysActive: a.daysActive + 1 }));
    const overdue = aged.filter((a) => a.daysActive >= 3);
    const stillWatching = aged.filter((a) => a.daysActive < 3);
    setArtifacts(stillWatching);
    setPendingFlareUps(overdue);
    if (overdue.length) vesperOnce("flareUp", "#E85D5D", "Reactivating", `${overdue.length} artifact${overdue.length > 1 ? "s" : ""} reactivating`, "reveal");

    if (campaign.agentAI) {
      const decayedNames = [];
      const nextRules = rules.map((r) => {
        if (!r.decayed && Math.random() < 0.2 * roster.decayMult) { decayedNames.push(describeRule(r)); return { ...r, decayed: true }; }
        return r;
      });
      if (decayedNames.length) vesperOnce("ruleDecayed", "#C24FE0", "Rule decayed", decayedNames[0], "reveal");
      setRules(nextRules);
      rulesRef.current = nextRules;
    }

    let headline;
    if (missed > 0) headline = NARROW_HEADLINES[Math.floor(Math.random() * NARROW_HEADLINES.length)](campaign.name, missed, companyName);
    else if (falsePositives > 0) headline = FALSEPOS_HEADLINES[Math.floor(Math.random() * FALSEPOS_HEADLINES.length)](campaign.name, 0, companyName);
    else headline = CLEAN_HEADLINES[Math.floor(Math.random() * CLEAN_HEADLINES.length)](campaign.name, companyName);
    setPressLog((prev) => [{ day, headline }, ...prev]);

    const upcomingType = pickDayType(day + 1 + tierCareerOffset(tierId, totalDaysWorked), newChainIndex, dayType, tierDiff(tierId));
    setNextDayType(upcomingType);

    // Promotion on the table? Worked out from this shift's new score, because the
    // render-time `newTierAvailable` hasn't caught up yet.
    const wouldScore = careerScore + newScore;
    const wouldDays = totalDaysWorked + day;
    const promoTier = CAREER_TIERS.find((t) => wouldScore >= t.unlockScore && wouldDays >= t.unlockDays && !(careerScore >= t.unlockScore && totalDaysWorked >= t.unlockDays));
    const breached = missed > 0 && newChainIndex >= campaign.stages.length - 1;
    const terminatedByRepNow = newReputation <= 0 && !breached;

    setSummary({ day, missed, correctBlocks, falsePositives, autoBlocks, directiveHit,
      directiveDesc: directive ? directive.desc : null, directiveBonus: directiveAward,
      comboBonus, maxCombo, criticalBonus, criticalMissed, upcomingType,
      blockPoints: correctBlocks * BLOCK_POINTS, cleanBonus: missed === 0 ? CLEAN_SHIFT_BONUS : 0, fpPoints: falsePositives * 5, shiftTotal: newScore, artifactsWatching: stillWatching.length, artifactsOverdue: overdue.length,
      watchEscapes, missedViaException,
      escalated: escalation.count ? { count: escalation.count, wrong: escalation.wrong, by: Object.keys(escalation.by).join(" / ") } : null,
      promotion: promoTier && !breached && !terminatedByRepNow ? { id: promoTier.id, name: promoTier.name } : null });

    setChainIndex(newChainIndex);
    setReputation(newReputation);
    setScore(newScore);

    if (terminatedByRepNow) {
      setTerminatedByRep(true);
      setPressLog((prev) => [{ day, headline: `${companyName || "The client"} terminates contract following repeated false positives`, breach: false }, ...prev]);
      setTimeout(() => setGameOver(true), 50);
      return;
    }

    if (breached) {
      setPressLog((prev) => [{ day, headline: campaign.endgame.headline(campaign.name), breach: true }, ...prev]);
      setTimeout(() => setGameOver(true), 50);
      return;
    }

    // Marcus. End of the shift where the Directorate becomes available, before
    // the player has banked it — so what's being bought is access they don't
    // have yet. Older careers already past the gate get him at the end of a
    // Directorate shift instead, so the scene isn't lost to them.
    const directorateOnOffer = promoTier && promoTier.id === "directorate";
    // Keyed to the Directorate being unlocked, not to which floor you're on today —
    // otherwise a player who keeps working SOC shifts is never asked, and the
    // climax (which waits for the pitch) never comes.
    const dirTier = CAREER_TIERS.find((t) => t.id === "directorate");
    const alreadyIn = careerScore >= dirTier.unlockScore && totalDaysWorked >= dirTier.unlockDays;
    const marcusOnFloor = isHired(Math.max(rosterFloor, rosterIndexFor(wouldScore, wouldDays)), "marcus") && marcusState === "present";
    if (!pitchDelivered && !endingReached && counterpartPhase < 3 && marcusOnFloor && (directorateOnOffer || alreadyIn)) {
      // The record decides which Marcus turns up, never whether he does.
      // Knowing choices only — a reply on the channel, or a watched thread
      // released after it showed what it was. Missed rows never count.
      const knowingContacts = counterpartTrafficLog.filter((x) => x.action === "released-after-watch").length;
      const variant = channelEngaged || knowingContacts >= 1 ? "steady" : "nervy";
      const opener = directorateOnOffer ? MARCUS_PITCH.openerOffer : MARCUS_PITCH.openerAlreadyIn;
      setShowPitch({ variant, opener });
    }
  };

  // Midday break — one non-log decision that gives a shift some shape before the second batch lands.
  const takeBreak = () => {
    // Deferred branch: the request arrives, routed normally, dressed as ordinary work.
    if (configRequestPending && !configAnswer && careerShiftNo >= configRequestPending) {
      setInterstitial({ kind: "config", data: MARCUS_CONFIG_REQUEST, special: true });
      setDayPhase("interstitial");
      return;
    }
    // Career shift 2: the exception that bites. A request to open RDP, and a
    // hostile RDP row waiting in the afternoon — the summary will say where the miss came from.
    if (careerShiftNo === 2 && !storedPayloadRef.current.exceptionLessonShown && campaign) {
      const bait = campaign.malPool.find((m) => m.port === 3389);
      const data = INTERSTITIAL_CONFIGS.find((x) => x.id === "rdp-vendor");
      if (bait && data) {
        saveCareer({ exceptionLessonShown: true });
        const ep = makeEndpoints(bait, true);
        const row = { id: nextId(), type: "network", malicious: true, severity: 1, critical: false, persistent: false, flareUp: false,
          proto: bait.proto, port: bait.port, note: bait.note, obs: bait.obs ?? bait.note, attack: bait.attack, technique: bait.technique,
          srcHost: ep.srcHost, dstHost: ep.dstHost, user: ep.user, src: ep.src, dst: ep.dst, bytes: makeBytesFromSize(resolveSize(bait)),
          time: makeEventTimeFor(ep.user, true), sensorRoll: Math.random(), status: "pending",
          _violation: bait.violation && dailyOrders.includes(bait.violation.order) ? bait.violation : null };
        const q = [...afternoonQueueRef.current];
        q.splice(Math.floor(Math.random() * (q.length + 1)), 0, row);
        afternoonQueueRef.current = q;
        setInterstitial({ kind: "config", data });
        setDayPhase("interstitial");
        return;
      }
    }
    const roll = Math.random();
    const kind = roll < 0.4 ? "config" : roll < 0.8 ? "email" : "meeting";
    const pool = kind === "config" ? INTERSTITIAL_CONFIGS : kind === "email" ? INTERSTITIAL_EMAILS : INTERSTITIAL_MEETINGS;
    const data = pool[Math.floor(Math.random() * pool.length)];
    setInterstitial({ kind, data });
    setDayPhase("interstitial");
  };

  const resolveInterstitial = (optionIndex) => {
    if (!interstitial) return;
    const opt = interstitial.data.options[optionIndex];
    if (opt.answer) {
      // No score, no reputation — nothing on the record that anyone else will ever read.
      setConfigAnswer(opt.answer);
      setConfigRequestPending(false);
      saveCareer({ configAnswer: opt.answer, configRequestPending: false });
    }
    if (opt.rule) {
      const newRule = { id: nextId(), decayed: false, match: "any", port: opt.rule.port, action: opt.rule.action, exception: opt.rule.action === "allow" };
      setRules((prev) => [...prev, newRule]);
      rulesRef.current = [...rulesRef.current, newRule];
      setStats((s) => ({ ...s, totalRulesWritten: s.totalRulesWritten + 1 }));
    }
    if (opt.scoreDelta) setScore((s) => Math.max(0, s + opt.scoreDelta));
    if (opt.repDelta) setReputation((r) => Math.max(0, Math.min(100, r + opt.repDelta)));
    if (opt.toast) fireToast(opt.toast, INTERSTITIAL_META[interstitial.kind].color);
    setInterstitial(null);
    setDayPhase("afternoon");
    let afternoonBatch = [...afternoonQueueRef.current];
    if (pendingAmendment) {
      const { orderIdx, newOrderId, finalOrders } = pendingAmendment;
      afternoonBatch = afternoonBatch.filter(e => isEventConsistentWithOrders(e, finalOrders));
      setDailyOrders(finalOrders);
      setAmendedOrderId(newOrderId);
      const newOrderObj = STANDING_ORDERS_POOL.find(o => o.id === newOrderId);
      setTimeout(() => fireToast(`Order ${orderIdx + 1} amended — ${newOrderObj?.text || "check orders card"}`, "#E8A33D", "Amendment active", 3500, "system"), 400);
      setPendingAmendment(null);
    }
    setEvents((prev) => [...prev, ...afternoonBatch.map((e) => reapplyRules(e, rulesRef.current))]);
    afternoonQueueRef.current = [];
  };

  const advanceDay = () => {
    const nextDay = day + 1;
    const useType = nextDayType || "normal";
    // The shift that just closed was the last probation shift — bank the file
    // and let Vesper sign you off. Nothing is gated on the result; the record
    // exists so Callum has something to have read when he finally turns up.
    if (onProbation && totalDaysWorked + nextDay > PROBATION_SHIFTS) {
      const rec = { ...probationTallyRef.current };
      setProbationRecord(rec);
      saveCareer({ probationRecord: rec });
      setTimeout(() => fireToast(PROBATION_SIGNOFF[0], "#3DDBD9", PROBATION_SIGNOFF[1], 5200), 700);
      sfx("vesper");
    }
    setDay(nextDay);
    setDayType(useType);
    setSummary(null);
    endDayLockRef.current = false;
    vesperSpokeRef.current = { miss: false, fp: false };
    // The shift straight after the pitch runs without the heartbeat; the one after that, it comes back.
    setSilentShift(silenceNextShift);
    if (silenceNextShift) { setSilenceNextShift(false); saveCareer({ silenceNextShift: false }); }
    setComboStreak(0);
    setMaxCombo(0);
    setDirective(pickDirective());
    const { orders: newOrders, tickets: newTickets, amendment } = shiftBriefing(careerSeedRef.current, totalDaysWorked, nextDay, tierId, campaign);
    setDailyOrders(newOrders);
    setDailyTickets(newTickets);
    setPendingAmendment(amendment);
    setReleasedHostile(0);
    shiftStartScoreRef.current = score;
    setAmendedOrderId(null);
    setEscalatePool(computeEscalatePool(tierId, rosterIdx, marcusState === "gone", callumState === "gone"));
    const fullDay = applyHuntFinding(maybeInjectCounterpartTraffic(maybeInjectCounterpart(
      withSeed(shiftSeed(careerSeedRef.current, totalDaysWorked + nextDay, campaign.id), () => {
        const day0 = generateDay(campaign, nextDay, rulesRef.current, useType, tierId, pendingFlareUps, newOrders, newTickets);
        return tierId === "msp" && newTickets.length ? ensureTicketRows(day0, newTickets, campaign, newOrders) : day0;
      })), newOrders));
    const { morning, afternoon } = splitDayBatches(fullDay);
    afternoonQueueRef.current = afternoon;
    setDayPhase("morning");
    setInterstitial(null);
    setEvents(morning);
    setPendingFlareUps([]);
    setTab("log");
    // A beat arrives a beat into the shift rather than at the door — these
    // things come up mid-morning, not while you're hanging your coat up.
    const beat = pushDailyComms(nextDay);
    if (beat) setTimeout(() => setPendingComms(beat), 2600);
    sayVesperBeat(nextDay, 1200);
  };

  // Banks a finished run into the career. `r` carries the run's own numbers so
  // this works both for the live run and for a checkpoint banked from the career screen.
  function bankRun(r) {
    const { score, day, gameOver, tierId } = r;
    {
      // Where the actor got to is remembered per campaign: one stage easier than
      // you left it, and at most stage 2 so a fresh run is never a stage from breach.
      // A breach ends that intrusion outright.
      const finalChain = typeof r.chainIndex === "number" ? r.chainIndex : chainIndex;
      const nextChain = gameOver ? -1 : Math.max(-1, Math.min(finalChain - 1, 2));
      const nextMap = { ...chainByCampaign, [r.campaign.id]: nextChain };
      setChainByCampaign(nextMap);
      saveCareer({ chainByCampaign: nextMap });
    }
    const hunt = makeHunt(r.events, r.campaign, tierId);
    if (hunt) setPendingHunt(hunt);
    {
      const nextCareerScore = careerScore + score;
      setCareerScore(nextCareerScore);
      const nextTotalDaysWorked = totalDaysWorked + day;
      setTotalDaysWorked(nextTotalDaysWorked);

      let repDelta = 0;
      if (gameOver) {
        const tierPenalty = tierId === "directorate" ? 8 : tierId === "soc" ? 4 : 0;
        const earlyPenalty = day <= 4 ? 6 : 0;
        repDelta = -(10 + tierPenalty + earlyPenalty);
      } else if (day > 1) {
        repDelta = 3 + (r.cleanStreak >= 3 ? 2 : 0);
      }
      const newRep = Math.max(0, Math.min(100, companyRep + repDelta));
      if (repDelta !== 0) {
        if (newRep < 40 && companyRep >= 40) { fireToast(vesperLine("repLow", companyName), "#E85D5D", `Reputation: ${repTierFor(newRep).label}`); sfx("reveal"); }
        else if (newRep >= 90 && companyRep < 90) { fireToast(vesperLine("repHigh", companyName), "#5CC77E", `Reputation: ${repTierFor(newRep).label}`); sfx("trophy"); }
        setCompanyRep(newRep);
      }

      const crossedTier = CAREER_TIERS.find((t) => nextCareerScore >= t.unlockScore && nextTotalDaysWorked >= t.unlockDays && !(careerScore >= t.unlockScore && totalDaysWorked >= t.unlockDays) && PROMOTION_INTERVIEWS[t.id]);
      if (crossedTier) { setPendingPromotion(crossedTier.id); saveCareer({ pendingPromotion: crossedTier.id }); }

      // Banking mid-probation: close the file if the shift count has now cleared
      // it, otherwise carry the partial tally so it survives the app closing.
      const probationPatch = probationRecord
        ? {}
        : nextTotalDaysWorked >= PROBATION_SHIFTS
          ? { probationRecord: { ...probationTallyRef.current } }
          : { probationTally: { ...probationTallyRef.current } };
      if (!probationRecord && nextTotalDaysWorked >= PROBATION_SHIFTS) setProbationRecord({ ...probationTallyRef.current });

      saveCareer({ careerScore: nextCareerScore, playedCampaigns, achievements: Array.from(seenAchievements.current), companyRep: newRep, totalDaysWorked: nextTotalDaysWorked, ...probationPatch, runSnapshot: null, ...(hunt ? { pendingHunt: hunt } : {}) });
    }
  }

  const restart = () => {
    if (campaign) { if (!gameOverBankedRef.current) bankRun({ score, day, gameOver, tierId, cleanStreak: stats.cleanStreak, events, campaign }); }
    else saveCareer({ runSnapshot: null });
    snapshotRef.current = null;
    endDayLockRef.current = false;
    setToast(null);
    setResumeRun(null);
    setSummary(null);
    setScreen("career");
    setCampaign(null);
  };

  // Walk away from the shift in progress. Banks nothing and credits no day. The
  // checkpoint from the last summary is untouched, exactly as if the app had been
  // closed, so the shift can be resumed from the screen before it.
  const abandonShift = () => {
    setConfirmAbandon(false);
    // The abandoned shift never happened: give back its hunt rule and its probation marks.
    const spent = !summary && [...events, ...afternoonQueueRef.current].find((e) => e.huntHit);
    if (spent) {
      const finding = { attack: spent.attack, technique: spent.technique };
      setHuntFinding(finding);
      saveCareer({ huntFinding: finding });
    }
    probationTallyRef.current = { ...((snapshotRef.current && snapshotRef.current.probationTally) || storedPayloadRef.current.probationTally || { correct: 0, total: 0 }) };
    endDayLockRef.current = false;
    setToast(null);
    setResumeRun(snapshotRef.current);
    saveCareer({ runSnapshot: snapshotRef.current });
    setSummary(null);
    setScreen("career");
    setCampaign(null);
  };

  // Hunt answered. Right means every matching row picked and nothing else.
  // Wrong changes nothing and says nothing about which rows were which.
  const resolveHunt = (selectedIds) => {
    const h = pendingHunt;
    if (!h) return false;
    const correct = h.rows.every((r) => !!r.match === selectedIds.has(r.id));
    setPendingHunt(null);
    if (correct) {
      const finding = { attack: h.attack, technique: h.technique };
      const nextCareer = careerScore + HUNT_SCORE;
      setHuntFinding(finding);
      setCareerScore(nextCareer);
      saveCareer({ pendingHunt: null, huntFinding: finding, careerScore: nextCareer });
    } else {
      saveCareer({ pendingHunt: null });
    }
    return correct;
  };

  // A standing hunt finding blocks the first matching row it meets, then it's spent.
  function applyHuntFinding(evs) {
    if (!huntFinding) return evs;
    const idx = evs.findIndex((e) => e.status === "pending" && e.malicious && !e._cpFlag && e.attack === huntFinding.attack);
    if (idx < 0) return evs;
    const out = [...evs];
    out[idx] = { ...out[idx], status: "auto-blocked", huntHit: true };
    const tech = huntFinding.technique;
    setHuntFinding(null);
    saveCareer({ huntFinding: null });
    setTimeout(() => fireToast("Hunt rule fired", "#3DDBD9", `${tech} — blocked before it reached you`, 3200, "system"), 2600);
    return out;
  }

  // Pick a checkpointed run back up at the summary it was saved on.
  const resumeShift = () => {
    const s = resumeRun;
    if (!s) return;
    const c = CAMPAIGNS.find((x) => x.id === s.campaignId);
    if (!c) { setResumeRun(null); saveCareer({ runSnapshot: null }); return; }
    idCounter = s.idCounter || 1;
    setCampaign(c);
    setTierId(s.tierId);
    setDay(s.day);
    setDayType(s.dayType || "normal");
    setNextDayType(s.nextDayType || null);
    setChainIndex(s.chainIndex ?? -1);
    setReputation(s.reputation ?? 100);
    setScore(s.score || 0);
    setRules(s.rules || []);
    rulesRef.current = s.rules || [];
    setArtifacts(s.artifacts || []);
    setPendingFlareUps(s.pendingFlareUps || []);
    setSensitivity(s.sensitivity ?? 50);
    setStats((st) => ({ ...st, ...(s.stats || {}) }));
    setComboStreak(s.comboStreak || 0);
    setMaxCombo(s.maxCombo || 0);
    setPressLog(s.pressLog || []);
    setWatchList(s.watchList || []);
    setEvents(s.events || []);
    setSilentShift(!!s.silentShift);
    if (s.probationTally) probationTallyRef.current = { ...s.probationTally };
    snapshotRef.current = s;
    gameOverBankedRef.current = false;
    endDayLockRef.current = false;
    setGameOver(false);
    setTerminatedByRep(false);
    setTab("log");
    const savedPhase = s.dayPhase === "interstitial" && !s.interstitial ? "morning" : s.dayPhase || "morning";
    setDayPhase(s.mid ? savedPhase : "afternoon");
    afternoonQueueRef.current = s.mid ? s.afternoon || [] : [];
    setInterstitial(s.mid ? s.interstitial || null : null);
    // A saved objective has lost its check function, so take the live one by id.
    setDirective((s.mid && s.directive && DIRECTIVES.find((d) => d.id === s.directive.id)) || null);
    // Older checkpoints didn't store the orders card. Rebuild it from the seed.
    const brief = s.dailyOrders ? null : shiftBriefing(careerSeedRef.current, totalDaysWorked, s.day, s.tierId, c);
    setDailyOrders(brief ? ((s.amendedOrderId && brief.amendment) ? brief.amendment.finalOrders : brief.orders) : s.dailyOrders);
    setDailyTickets(brief ? brief.tickets : s.dailyTickets || []);
    setAmendedOrderId(s.amendedOrderId || null);
    setPendingAmendment(brief ? (s.mid && savedPhase !== "afternoon" && !s.amendedOrderId ? brief.amendment : null) : s.pendingAmendment || null);
    setEscalatePool(typeof s.escalatePool === "number" ? s.escalatePool : computeEscalatePool(s.tierId, rosterIdx, marcusState === "gone", callumState === "gone"));
    setReleasedHostile(s.releasedHostile || 0);
    shiftStartScoreRef.current = s.shiftStartScore ?? s.score ?? 0;
    vesperSpokeRef.current = s.vesperSpoke ? { ...s.vesperSpoke } : { miss: false, fp: false };
    if (s.showPitch && !pitchDelivered) setShowPitch(s.showPitch);
    setSummary(s.summary || null);
    setResumeRun(null);
    setScreen("game");
  };

  const bankableScore = (s) => (s.mid ? s.shiftStartScore ?? s.score : s.score) || 0;

  // Bank a checkpointed run without playing on.
  const bankSnapshot = () => {
    const s = resumeRun;
    if (!s) return;
    const c = CAMPAIGNS.find((x) => x.id === s.campaignId);
    if (!c) { setResumeRun(null); saveCareer({ runSnapshot: null }); return; }
    if (s.probationTally) probationTallyRef.current = { ...s.probationTally };
    // A half-played shift earns no day, so it pays no points and offers no hunt either.
    bankRun({ score: bankableScore(s), day: s.mid ? Math.max(0, (s.day || 1) - 1) : s.day || 1, gameOver: false, tierId: s.tierId, cleanStreak: (s.stats && s.stats.cleanStreak) || 0,
      events: s.mid ? [] : s.events || [], campaign: c, chainIndex: s.chainIndex ?? -1 });
    setResumeRun(null);
  };

  // -------------------------------------------------------------------------

  if (screen === "splash") {
    return (
      <Frame>
        <FontLoader />
        <div style={styles.splashScreen} onClick={() => setScreen("title")}>
          <div style={styles.scanlines} />
          <div style={{ flex: 1 }} />
          <Shield size={30} color="#3DDBD9" strokeWidth={2} />
          <div style={{ height: 10 }} />
          <div style={styles.splashCredit}>created by</div>
          <div style={styles.splashName}>{CREATED_BY}</div>
          <div style={{ flex: 1 }} />
          <div style={styles.titleFooter}>tap to continue</div>
        </div>
      </Frame>
    );
  }

  if (screen === "title") {
    const doneBooting = bootStep >= BOOT_LINES.length;
    const needsName = doneBooting && careerLoaded && !companyName;
    return (
      <Frame>
        <FontLoader />
        <div style={styles.titleScreen} onClick={needsName ? undefined : skipBoot}>
          <div style={styles.scanlines} />
          <div style={{ flex: 1 }} />
          <div style={styles.titleLogoRow}>
            <Shield size={34} color="#3DDBD9" strokeWidth={2} />
          </div>
          <div style={styles.titleName}>PERIMETER</div>
          <div style={styles.titleTagline}>Everyone's watching the perimeter. Someone's watching you.</div>
          <div style={{ height: 28 }} />
          <div style={styles.bootLog}>
            {BOOT_LINES.slice(0, bootStep).map((line, i) => (
              <div key={i} style={styles.bootLine}><span style={{ color: "#3DDBD9" }}>&gt;</span> {line} <span style={{ color: "#5CC77E" }}>OK</span></div>
            ))}
            {doneBooting && (
              <div style={styles.bootLine}>
                <span style={{ color: "#3DDBD9" }}>&gt;</span> {careerLoaded ? (companyName ? `OPERATOR FILE FOUND — ${companyName.toUpperCase()}` : careerScore > 0 ? "OPERATOR FILE FOUND — NO SHOP NAME ON RECORD" : "NO OPERATOR FILE — PROVISIONING NEW ANALYST") : "READING OPERATOR FILE..."}
              </div>
            )}
          </div>
          <div style={{ flex: 1 }} />
          {needsName && (
            <div style={styles.nameCard} onClick={(e) => e.stopPropagation()}>
              <div style={{ fontSize: 11, color: "#8794AD", marginBottom: 8, lineHeight: 1.4 }}>Every operator needs a shop. What's yours called?</div>
              <input autoFocus placeholder="e.g. Northwind Security" value={companyDraft} maxLength={28}
                onChange={(e) => setCompanyDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submitCompanyName(companyDraft)}
                style={styles.nameInput} />
              <button style={styles.enterBtn} onClick={() => submitCompanyName(companyDraft)}>
                LOCK IT IN <ChevronRight size={15} />
              </button>
            </div>
          )}
          {doneBooting && careerLoaded && !needsName && (
            <button style={styles.enterBtn} onClick={skipBoot}>
              {careerScore > 0 ? "RESUME CAREER" : "BEGIN SHIFT"} <ChevronRight size={15} />
            </button>
          )}
          <div style={styles.titleFooter}>{needsName ? "you can rename it later" : "tap to continue"}</div>
          <div style={styles.buildStamp}>{BUILD_VERSION}</div>
        </div>
      </Frame>
    );
  }

  const epilogue = showEpilogue && endingReached && (
    <EpilogueModal ending={endingReached} companyName={companyName} onClose={() => setShowEpilogue(false)} code={handoffCode({ ending: endingReached, pitchAnswer, configAnswer, yukiAnswer: storyRef.current.yukiAnswer, channelEngaged, marcusNumberSeen: !!storyRef.current.marcusNumber, reportedAll: counterpartTrafficLog.some((x) => x.clean === true) && counterpartTrafficLog.every((x) => x.clean !== false), releasedAfterWatch: counterpartTrafficLog.some((x) => x.action === "released-after-watch") })} />
  );

  if (screen === "career") {
    return (
      <Frame>
        <FontLoader />
        <div style={styles.selectScreen}>
          <div style={{ ...styles.brandRow, justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Shield size={22} color="#3DDBD9" strokeWidth={2.25} />
              <span style={styles.brandName}>PERIMETER</span>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => setShowSaveCode(true)} style={styles.iconHeaderBtn} aria-label="Save code"><Save size={13} color="#6B7A99" /></button>
              <button onClick={() => setShowHowTo(true)} style={styles.iconHeaderBtn}><span style={{ color: "#6B7A99", fontSize: 12, fontWeight: 700 }}>?</span></button>
            </div>
          </div>
          {companyName && !renamingCompany && (
            <button style={styles.companyRow} onClick={() => { setCompanyDraft(companyName); setRenamingCompany(true); }}>
              <span style={styles.companyName}>{companyName}</span>
              <span style={styles.companyEditHint}>rename</span>
            </button>
          )}
          {renamingCompany && (
            <div style={styles.renameRow}>
              <input autoFocus value={companyDraft} maxLength={28} onChange={(e) => setCompanyDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submitCompanyName(companyDraft)} style={{ ...styles.nameInput, marginBottom: 0, textAlign: "left", flex: 1 }} />
              <button style={styles.renameSaveBtn} onClick={() => submitCompanyName(companyDraft)}>Save</button>
            </div>
          )}
          <div style={styles.brandSub}>{careerLoaded ? `career score: ${careerScore}` : "loading career..."}</div>
          {endingReached && (
            <button onClick={() => setShowEpilogue(true)} style={{ ...styles.endingBadge, background: "none", border: "none", padding: "6px 0", cursor: "pointer" }}>
              <Fingerprint size={11} color="#7A8CA3" /> {ENDINGS[endingReached].label}
            </button>
          )}
          {companyName && careerLoaded && (
            <div style={styles.repRow}>
              <span style={{ fontSize: 11, color: "#5C6987" }}>REPUTATION</span>
              <div style={styles.repTrack}><div style={{ ...styles.repFill, width: `${companyRep}%`, background: repTierFor(companyRep).color }} /></div>
              <span style={{ fontSize: 11, color: repTierFor(companyRep).color, fontWeight: 700 }}>{repTierFor(companyRep).label}</span>
            </div>
          )}
          <div style={{ height: 10 }} />
          {counterpartReady && (
            <>
              <div style={styles.redAlertCard}>
                <div style={styles.redAlertHeader}>
                  <Fingerprint size={12} color="#E85D5D" />
                  <span>SOMETHING'S WAITING FOR YOU</span>
                </div>
                <div style={{ fontSize: 11, color: "#E8A3A3", lineHeight: 1.4 }}>The channel's been quiet, but it won't stay that way. Start a shift.</div>
              </div>
              <div style={{ height: 10 }} />
            </>
          )}
          {awayBanner && (
            <>
              <div style={styles.offshiftCard} onClick={() => setAwayBanner(null)}>
                <div style={styles.offshiftHeader}>
                  <Radio size={12} color="#5CC77E" />
                  <span>WHILE YOU WERE OFF SHIFT ({awayBanner.label})</span>
                </div>
                {awayBanner.lines.map((l, i) => <div key={i} style={styles.offshiftLine}>{l}</div>)}
                {awayBanner.bonus > 0 && <div style={styles.offshiftBonus}>+{awayBanner.bonus} career points — on-call retainer</div>}
              </div>
              <div style={{ height: 10 }} />
            </>
          )}
          {pendingHunt && !resumeRun && (
            <>
              <button onClick={() => setShowHunt(true)} style={{ ...styles.offshiftCard, borderColor: "#6C8CFF55", width: "100%", textAlign: "left" }}>
                <div style={{ ...styles.offshiftHeader, color: "#6C8CFF" }}>
                  <Crosshair size={12} color="#6C8CFF" />
                  <span>HUNT — INTEL CAME IN OFF SHIFT</span>
                </div>
                <div style={styles.offshiftLine}>A report on {pendingHunt.campaignName}. Check it against your last shift. No clock on this one.</div>
              </button>
              <div style={{ height: 10 }} />
            </>
          )}
          {resumeRun && (
            <>
              <div style={{ ...styles.offshiftCard, borderColor: "#3DDBD955", cursor: "default" }}>
                <div style={{ ...styles.offshiftHeader, color: "#3DDBD9" }}>
                  <Activity size={12} color="#3DDBD9" />
                  <span>SHIFT IN PROGRESS</span>
                </div>
                <div style={styles.offshiftLine}>
                  {(CAMPAIGNS.find((x) => x.id === resumeRun.campaignId) || {}).name || "Unknown campaign"} · {resumeRun.mid ? `day ${resumeRun.day} in progress` : `day ${resumeRun.day} done`} · {bankableScore(resumeRun)} pts to bank
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button style={{ ...styles.modalBtn, flex: 1, marginTop: 0, background: "#3DDBD9" }} onClick={resumeShift}>Resume</button>
                  <button style={{ ...styles.modalBtn, flex: 1, marginTop: 0, background: "transparent", border: "1px solid #2A3652", color: "#C7D0E2" }} onClick={bankSnapshot}>Bank it</button>
                </div>
              </div>
              <div style={{ height: 10 }} />
            </>
          )}
          <button onClick={() => setShowRoster(true)} style={styles.rosterSummary}>
            <div style={styles.rosterSummaryAvatars}>
              <div style={styles.teamAvatarSmall}><Users size={11} color="#3DDBD9" /></div>
              {NAMED_HIRES.map((h, i) => (
                <div key={h.name} style={{ ...styles.teamAvatarSmall, background: i < rosterIdx ? "#3DDBD91A" : "#1A2338" }}>
                  <Users size={11} color={i < rosterIdx ? "#3DDBD9" : "#3E4A66"} />
                </div>
              ))}
            </div>
            <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: "#E4E9F2" }}>Your SOC — {rosterIdx + 1}/{ROSTER_LEVELS.length}</div>
              <div style={{ fontSize: 11, color: "#5C6987", marginTop: 1 }}>{roster.perk}</div>
            </div>
            <ChevronRight size={14} color="#3E4A66" />
          </button>
          <div style={{ height: 10 }} />
          {CAREER_TIERS.map((t) => {
            const unlocked = unlockedTierIds.includes(t.id);
            const TierIcon = t.icon;
            const eligible = CAMPAIGNS.filter((c) => t.campaignIds.includes(c.id));
            const handleTap = () => {
              if (!unlocked || resumeRun) return;
              // The Fox incident is cited later by the channel, Marcus and Dee. It has to have happened to you,
              // so VELVET FOX is the first or second MSP run: if the first wasn't it, the second is.
              const mspPlayed = Object.keys(chainByCampaign).filter((k) => t.campaignIds.includes(k));
              const foxEligible = t.id === "msp" && t.campaignIds.includes("fox") && mspPlayed.length === 1 && !mspPlayed.includes("fox");
              const pick = foxEligible ? eligible.find((c) => c.id === "fox") : eligible[Math.floor(Math.random() * eligible.length)];
              startGame(pick, t.id);
            };
            return (
              <button key={t.id} onClick={handleTap} disabled={!unlocked}
                style={{ ...styles.tierTile, opacity: unlocked && !resumeRun ? 1 : 0.55, cursor: unlocked && !resumeRun ? "pointer" : "default" }}>
                <div style={styles.tierTileIconWrap}>
                  {unlocked ? <TierIcon size={20} color="#3DDBD9" /> : <Lock size={17} color="#5C6987" />}
                </div>
                <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                  <div style={styles.tierName}>{t.name}</div>
                  <div style={styles.tierTagline}>{t.tagline}</div>
                  {!unlocked && (
                    <div style={styles.tierLockNote}>
                      {careerScore}/{t.unlockScore} score · {totalDaysWorked}/{t.unlockDays} days
                    </div>
                  )}
                </div>
                {unlocked && <ChevronRight size={16} color="#3E4A66" />}
              </button>
            );
          })}
          <div style={{ flex: 1 }} />
          <div style={styles.footerNote}>Career score carries between runs and is saved to this device. Fictional threat actors and agencies throughout — nothing here touches a live network. Tap a tier to clock in — who you're up against is whatever's waiting in the queue.</div>
        </div>
        {pendingPromotion && <PromotionModal tierId={pendingPromotion} onAnswer={(tId, qi, oi) => { if (tId === "directorate" && qi === 1) { setInterviewReach(oi); saveCareer({ interviewReach: oi }); } }} onClose={() => { setPendingPromotion(null); saveCareer({ pendingPromotion: null }); }} />}
        {showHowTo && <HowToModal onClose={() => setShowHowTo(false)} />}
        {showSaveCode && <SaveCodeModal code={makeSaveCode(storedPayloadRef.current)} onImport={importSave} onNewCareer={startNewCareer} onClose={() => setShowSaveCode(false)} />}
        {showHunt && pendingHunt && <HuntModal hunt={pendingHunt} onSubmit={resolveHunt} onClose={() => setShowHunt(false)} sfx={sfx} />}
        {showRoster && <RosterModal rosterIdx={rosterIdx} roster={roster} careerScore={wouldBeCareerScore} shifts={wouldBeDaysWorked} marcusState={marcusState} callumState={callumState} onClose={() => setShowRoster(false)} />}
        {epilogue}
      </Frame>
    );
  }

  return (
    <Frame>
      <FontLoader />
      <div style={styles.gameScreen}>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
        <div style={styles.statusBar}>
          <div style={styles.statusTop}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <campaign.icon size={14} color={accent} />
              <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 700, color: "#E4E9F2", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {CAREER_TIERS.find((t) => t.id === tierId)?.name} · {campaign.name}
              </span>
            </div>
            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
              <button onClick={cycleSound} style={styles.iconHeaderBtn} aria-label={soundMode === "all" ? "Sound on" : soundMode === "sfx" ? "Clicks only" : "Silent"}>{soundMode === "all" ? <Volume2 size={13} color="#3DDBD9" /> : soundMode === "sfx" ? <Volume1 size={13} color="#E8A33D" /> : <VolumeX size={13} color="#6B7A99" />}</button>
              {counterpartPhase > 0 && <button onClick={() => { const p = events.find((ev) => ev.type === "counterpart" && ev.status === "pending" && (ev.phase === 1 || ev.phase === 2)); setPendingChannelEvent(p || null); setShowChannel(true); }} style={styles.iconHeaderBtn}><Fingerprint size={13} color="#7A8CA3" /></button>}
              <button onClick={() => setShowTrophies(true)} style={styles.iconHeaderBtn}><Trophy size={13} color="#E0C24F" /></button>
              <button onClick={() => setShowPress(true)} style={styles.iconHeaderBtn}><Newspaper size={13} color="#6B7A99" /></button>
              <button onClick={() => setConfirmAbandon(true)} style={styles.iconHeaderBtn}><RotateCcw size={12} color="#6B7A99" /></button>
            </div>
          </div>
          <div style={styles.statRow}>
            <StatChip icon={Activity} label="DAY" value={day} />
            <StatChip icon={Shield} label="REP" value={`${reputation}%`} color={reputation < 20 ? "#E85D5D" : reputation < 40 ? "#E8A33D" : "#5CC77E"} />
            <StatChip icon={Crosshair} label="SCORE" value={score} color="#3DDBD9" />
            {comboStreak > 1 && <StatChip icon={Flame} label="COMBO" value={`x${comboStreak}`} color="#E8A33D" />}
          </div>
          <KillChainBar index={chainIndex} accent={accent} stages={campaign.stages} />
          {directive && (
            <div style={styles.directiveChip}>
              <Landmark size={12} color={accent} />
              <span style={{ flex: 1 }}>VESPER WANTS: {directive.desc}</span>
              <span style={{ color: accent, fontWeight: 700 }}>+{directive.bonus}</span>
            </div>
          )}
        </div>

        {chainIndex >= campaign.stages.length - 3 && !gameOver && (
          <div style={styles.alertBanner}><AlertTriangle size={13} color="#E85D5D" /><span>{chainIndex >= campaign.stages.length - 2 ? "Actor is at the last step. One more missed threat ends the campaign." : "Actor is deep in the network. There isn't much room left."}</span></div>
        )}

        {promotionAvailable && (
          <div style={{ ...styles.alertBanner, background: "#0F2418", borderBottom: "1px solid #5CC77E33", color: "#9FE8BE" }}>
            <Trophy size={13} color="#5CC77E" />
            <span><b>Promotion available</b> — {promotionLabel}. Finish the shift, then bank it from the summary to make it official.</span>
          </div>
        )}

        <div style={styles.content}>
          {tab === "log" && <LogTab onMakeRule={setRuleRow} events={events} flaggedIds={flaggedIds} onResolve={resolveEvent} onCounterpart={resolveCounterpart} watchEnabled={tierId === "directorate"} canWatch={watchList.length < WATCH_SLOTS} dailyOrders={dailyOrders} dailyTickets={dailyTickets} amendedOrderId={amendedOrderId} escalateEnabled={!onProbation} escalatePool={escalatePool} />}
          {tab === "rules" && <RulesTab rules={rules} onRemove={removeRule} onRefresh={refreshRule} agentAI={campaign.agentAI} artifacts={artifacts} onEradicate={eradicateArtifact} showPersistence={tierDiff(tierId).persistChance > 0} showWatch={tierId === "directorate"} watchList={watchList} onCloseWatch={closeWatch} onReleaseWatch={releaseWatch} dailyOrders={dailyOrders} dailyTickets={dailyTickets} amendedOrderId={amendedOrderId} />}
          {tab === "sensor" && <SensorTab sensitivity={sensitivity} setSensitivity={setSensitivity} accent={accent} sensorBonus={roster.sensorBonus} />}
          {tab === "comms" && <CommsTab comms={comms} accent={accent} onOpen={(m) => setPendingComms(m)} />}
        </div>

        <div style={styles.ctaBar}>
          {hasPendingCounterpart && <div style={{ ...styles.pendingNote, color: "#7A8CA3" }}>Someone's waiting on an answer first.</div>}
          {!hasPendingCounterpart && pendingCount > 0 && <div style={styles.pendingNote}>{pendingCount} unresolved — left pending traffic is allowed through</div>}
          {dayPhase === "morning" ? (
            <button style={{ ...styles.endDayBtn, background: hasPendingCounterpart ? "#2A3652" : accent, cursor: hasPendingCounterpart ? "not-allowed" : "pointer" }} onClick={hasPendingCounterpart ? undefined : takeBreak}>
              <Coffee size={14} /> Take a break — day {day}
            </button>
          ) : (
            <button style={{ ...styles.endDayBtn, background: hasPendingCounterpart ? "#2A3652" : accent, cursor: hasPendingCounterpart ? "not-allowed" : "pointer" }} onClick={hasPendingCounterpart ? undefined : endDay}>End day {day} <ChevronRight size={14} /></button>
          )}
        </div>

        <div style={styles.tabBar}>
          <TabButton icon={Terminal} label="Log" active={tab === "log"} onClick={() => setTab("log")} count={pendingCount} accent={accent} />
          <TabButton icon={Lock} label="Rules" active={tab === "rules"} onClick={() => setTab("rules")} count={rules.length + artifacts.length + watchList.length} accent={accent} />
          <TabButton icon={MessageCircle} label="Comms" active={tab === "comms"} onClick={() => { setTab("comms"); setCommsUnread(0); const read = comms.map((m) => ({ ...m, read: true })); setComms(read); saveCareer({ comms: read }); }} count={commsUnread} accent={accent} flash />
          <TabButton icon={SlidersHorizontal} label="Sensor" active={tab === "sensor"} onClick={() => setTab("sensor")} accent={accent} />
        </div>

        {interstitial && <InterstitialModal interstitial={interstitial} onChoose={resolveInterstitial} />}
        {showPitch && !gameOver && <MarcusPitchModal pitch={showPitch} onAnswer={resolvePitch} sfx={sfx} />}
        {ruleRow && <RuleBuilderModal row={ruleRow} events={events} onSave={addRuleFromRow} onClose={() => setRuleRow(null)} accent={accent} />}
        {confirmAbandon && <AbandonModal onConfirm={abandonShift} onCancel={() => setConfirmAbandon(false)} />}
        {summary && !gameOver && !showPitch && <SummaryModal summary={summary} accent={accent} onContinue={advanceDay} onBank={restart} />}
        {gameOver && <GameOverModal day={day} score={score} campaign={campaign} onRestart={restart} companyName={companyName} sfx={sfx} terminated={terminatedByRep} />}
        {showTrophies && <TrophiesModal onClose={() => setShowTrophies(false)} unlocked={unlockedIds} />}
        {showPress && <PressModal log={pressLog} onClose={() => setShowPress(false)} />}
        {showClimax && <ClimaxModal onChoose={resolveClimax} prose={pitchAnswer === "deferred" ? COUNTERPART_CLIMAX_PROSE_DEFERRED : COUNTERPART_CLIMAX_PROSE} />}
        {showRedemption && <RedemptionModal onChoose={resolveRedemption} />}
        {pendingComms && <CommsModal msg={pendingComms} onClose={() => { const read = comms.map((m) => (m.id === pendingComms.id ? { ...m, read: true } : m)); setComms(read); setCommsUnread((n) => Math.max(0, n - (pendingComms.read ? 0 : 1))); saveCareer({ comms: read }); setPendingComms(null); }} onChoose={answerBeat} sfx={sfx} />}
        {showChannel && <ChannelModal log={counterpartLog} pending={pendingChannelEvent} onReply={resolveChannelReply} onClose={() => { setShowChannel(false); setPendingChannelEvent(null); }} sfx={sfx} />}
        {epilogue}
      </div>
    </Frame>
  );
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

// Remembered between tabs and shifts, so a player who folds it away keeps it folded.
let ordersCollapsedPref = false;

function StandingOrdersCard({ dailyOrders, dailyTickets, amendedOrderId }) {
  const [collapsed, setCollapsed] = useState(ordersCollapsedPref);
  const [showStaff, setShowStaff] = useState(false);
  if (!dailyOrders || dailyOrders.length === 0) return null;
  const orders = dailyOrders.map(id => STANDING_ORDERS_POOL.find(o => o.id === id)).filter(Boolean);
  if (orders.length === 0) return null;
  const toggle = () => { ordersCollapsedPref = !collapsed; setCollapsed(!collapsed); };
  return (
    <div style={{ position: "sticky", top: 0, zIndex: 4, background: "#080F1C", border: "1px solid #1A2440", borderRadius: 10, padding: "4px 11px", marginBottom: 8, boxShadow: "0 6px 10px -4px #05070BCC" }}>
      <button onClick={toggle} aria-expanded={!collapsed}
        style={{ display: "flex", width: "100%", alignItems: "center", justifyContent: "space-between", minHeight: 36, background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: "#8794AD", letterSpacing: "0.08em" }}>
        <span>STANDING ORDERS ({orders.length})</span>
        <span style={{ fontSize: 12 }}>{collapsed ? "\u25be show" : "\u25b4 hide"}</span>
      </button>
      {!collapsed && (
        <div style={{ paddingBottom: 5 }}>
          {orders.map((o) => {
            const isAmended = o.id === amendedOrderId;
            return (
              <div key={o.id} style={{ fontSize: 12, color: isAmended ? "#E8A33D" : "#9AA6BF", marginBottom: 2, lineHeight: 1.4, display: "flex", alignItems: "center", gap: 4 }}>
                <span>• {o.text}</span>
                {isAmended && <span style={{ fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: "#E8A33D", border: "1px solid #E8A33D44", borderRadius: 3, padding: "0 3px", flexShrink: 0 }}>AMENDED</span>}
              </div>
            );
          })}
          <button onClick={() => setShowStaff((v) => !v)} aria-expanded={showStaff}
            style={{ display: "block", minHeight: 32, background: "none", border: "none", padding: 0, marginTop: 4, cursor: "pointer", fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: "#8794AD", letterSpacing: "0.08em" }}>
            {showStaff ? "\u25b4 STAFF HOURS" : "\u25b8 STAFF HOURS"}
          </button>
          {showStaff && (
            <div style={{ paddingBottom: 4 }}>
              {ESTATE.users.map((u) => {
                const h = userHours(u.name);
                return <div key={u.name} style={{ fontSize: 12, color: "#9AA6BF", lineHeight: 1.45, fontFamily: "'JetBrains Mono', monospace" }}>{u.name} · {u.dept}{u.service ? " (service)" : ""} · {pad2(h.start)}–{pad2(h.end)}</div>;
              })}
            </div>
          )}
          {dailyTickets && dailyTickets.length > 0 && (
            <>
              <div style={{ fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: "#8794AD", marginTop: 7, marginBottom: 3, letterSpacing: "0.08em" }}>APPROVED CHANGES TODAY</div>
              {dailyTickets.map(t => (
                <div key={t.id} style={{ fontSize: 12, color: "#5CC77E", marginBottom: 2, lineHeight: 1.4 }}>▸ {t.desc}</div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function LogTab({ events, flaggedIds, onResolve, onCounterpart, watchEnabled, canWatch, dailyOrders, dailyTickets, amendedOrderId, escalateEnabled, escalatePool, onMakeRule }) {
  return (
    <div>
      <StandingOrdersCard dailyOrders={dailyOrders} dailyTickets={dailyTickets} amendedOrderId={amendedOrderId} />
      {events.length === 0
        ? <div style={styles.emptyState}>No traffic captured yet.</div>
        : <div style={styles.logList}>{events.map((e) => <EventRow key={e.id} e={e} flagged={flaggedIds.has(e.id)} onResolve={onResolve} onCounterpart={onCounterpart} watchEnabled={watchEnabled} canWatch={canWatch} escalateEnabled={escalateEnabled} canEscalate={escalatePool > 0} onMakeRule={onMakeRule} />)}</div>
      }
    </div>
  );
}

function EventRow({ e, flagged, onResolve, onCounterpart, watchEnabled, canWatch, escalateEnabled, canEscalate, onMakeRule }) {
  const resolved = e.status !== "pending";
  const watched = e.status === "watched";
  const auto = e.status === "auto-blocked" || e.status === "auto-allowed";
  const blockedLike = e.status === "blocked" || e.status === "auto-blocked";
  const isSocial = e.type === "social";
  const isCounterpart = e.type === "counterpart";
  const contained = blockedLike && e.persistent;

  if (isCounterpart) {
    const disguised = e.phase === 1 || e.phase === 2;
    const content = COUNTERPART_CONTENT[e.phase];
    return (
      <div style={{ ...styles.eventRow, opacity: resolved ? 0.55 : 1, borderColor: disguised ? "#1F2A44" : "#7A8CA3", boxShadow: !resolved && !disguised ? "0 0 0 1px #7A8CA333" : "none" }}>
        <div style={styles.eventTop}>
          <span style={{ ...styles.protoTag, color: disguised ? "#9AA6BF" : "#7A8CA3" }}>
            {disguised ? <><MessageCircle size={10} style={{ marginRight: 3, verticalAlign: -1 }} />CHAT</> : <><Fingerprint size={10} style={{ marginRight: 3, verticalAlign: -1 }} />ENCRYPTED CHANNEL</>}
          </span>
        </div>
        {disguised && <div style={{ fontSize: 11, color: "#6B7A99", marginTop: 6 }}>From: Unknown</div>}
        <div style={{ ...styles.eventNote, marginTop: disguised ? 2 : 6, fontStyle: disguised ? "normal" : "italic" }}>{disguised ? content.preview : (resolved ? "Conversation logged." : "Unread message waiting.")}</div>
        {!resolved && (
          <div style={styles.eventActions}>
            <button onClick={() => onCounterpart(e.id)} style={{ ...styles.actionBtn, borderColor: disguised ? "#2A3652" : "#7A8CA355", color: disguised ? "#8794AD" : "#7A8CA3" }}>{disguised ? "Open" : <><Fingerprint size={12} /> Open channel</>}</button>
          </div>
        )}
        {resolved && <div style={{ fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: "#7A8CA3", marginTop: 6 }}>ANSWERED</div>}
      </div>
    );
  }

  const srcLabel = e.srcHost ? hostLabel(e.srcHost) : e.src;
  const dstLabel = e.dstHost ? hostLabel(e.dstHost) : e.dst;

  return (
    <div style={{ ...styles.eventRow, opacity: resolved ? 0.55 : 1,
      borderColor: e.flareUp && !resolved ? "#C24FE0" : e.critical && !resolved ? "#E85D5D" : isSocial ? "#C24FE055" : e.persistent && !resolved ? "#E8A33D" : flagged && !resolved ? "#E8A33D55" : "#1F2A44",
      boxShadow: e.critical && !resolved ? "0 0 0 1px #E85D5D33" : "none" }}>
      <div style={styles.eventTop}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          {e.time && <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#9AA6BF" }}>{e.time}</span>}
          <span style={{ ...styles.protoTag, color: isSocial ? "#C24FE0" : "#9AA6BF" }}>{isSocial ? "INTERNAL MSG" : `${e.proto}:${e.port}`}</span>
          {e.flareUp && !resolved && <span style={{ ...styles.criticalTag, color: "#C24FE0", borderColor: "#C24FE055", background: "#C24FE014" }}><RotateCcw size={9} /> reactivated</span>}
          {flagged && !resolved && !isSocial && <span style={styles.flagTag}><Radar size={9} /> sensor flag</span>}
          {auto && <span style={styles.autoTag}>{blockedLike ? "auto-blocked" : "auto-allowed"}</span>}
        </div>
        {!isSocial && <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#9AA6BF" }}>{formatBytes(e.bytes)}</span>}
      </div>
      <div style={styles.eventNote}>{e.obs ?? e.note}</div>
      {!isSocial && (
        <div style={styles.eventMeta}>
          <span style={styles.mono}>{srcLabel}</span>
          <span style={{ color: "#6B7A99" }}>→</span>
          <span style={styles.mono}>{dstLabel}</span>
          {e.user && <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#9AA6BF", marginLeft: 4 }}>{e.user}</span>}
        </div>
      )}
      {!resolved && !isSocial && (
        <div style={styles.eventActions}>
          <button onClick={() => onResolve(e.id, "blocked")} style={{ ...styles.actionBtn, borderColor: "#E85D5D55", color: "#E85D5D" }}><Ban size={12} /> Block</button>
          <button onClick={() => onResolve(e.id, "allowed")} style={{ ...styles.actionBtn, borderColor: "#5CC77E55", color: "#5CC77E" }}><Check size={12} /> Allow</button>
          {watchEnabled && (
            <button onClick={canWatch ? () => onResolve(e.id, "watched") : undefined} disabled={!canWatch}
              style={{ ...styles.actionBtn, borderColor: canWatch ? "#6C8CFF55" : "#1F2A44", color: canWatch ? "#6C8CFF" : "#3E4A66", cursor: canWatch ? "pointer" : "not-allowed" }}>
              <Eye size={12} /> Watch
            </button>
          )}
          {escalateEnabled && (
            <button onClick={canEscalate ? () => onResolve(e.id, "escalated") : undefined} disabled={!canEscalate}
              style={{ ...styles.actionBtn, borderColor: canEscalate ? "#9AA6BF55" : "#1F2A44", color: canEscalate ? "#9AA6BF" : "#3E4A66", cursor: canEscalate ? "pointer" : "not-allowed" }}>
              <ChevronRight size={12} /> Escalate
            </button>
          )}
          {onMakeRule && (
            <button onClick={() => onMakeRule(e)} style={{ ...styles.actionBtn, borderColor: "#3DDBD955", color: "#3DDBD9" }}><Lock size={12} /> Rule</button>
          )}
        </div>
      )}
      {!resolved && isSocial && (
        <div style={styles.eventActions}>
          <button onClick={() => onResolve(e.id, "blocked")} style={{ ...styles.actionBtn, borderColor: "#5CC77E55", color: "#5CC77E" }}><AlertOctagon size={12} /> Report</button>
          <button onClick={() => onResolve(e.id, "allowed")} style={{ ...styles.actionBtn, borderColor: "#E85D5D55", color: "#E85D5D" }}><Check size={12} /> Comply</button>
        </div>
      )}
      {resolved && (
        <div style={{ fontSize: 11, fontFamily: "'JetBrains Mono', monospace", color: watched ? "#6C8CFF" : e.status === "escalated" ? "#9AA6BF" : contained ? "#E8A33D" : blockedLike ? (isSocial ? "#5CC77E" : "#E85D5D") : (isSocial ? "#E85D5D" : "#5CC77E"), marginTop: 6 }}>
          {watched ? "UNDER OBSERVATION — check Rules tab" : e.status === "escalated" ? "ESCALATED — resolved end of shift" : isSocial ? (blockedLike ? "REPORTED" : "COMPLIED") : contained ? "CONTAINED — check Rules tab" : (blockedLike ? "BLOCKED" : "ALLOWED")}
        </div>
      )}
      {resolved && !isSocial && e.attack && (
        <div style={{ marginTop: 4 }}><span style={styles.attackTag}>{e.attack}</span></div>
      )}
      {resolved && !isSocial && !isCounterpart && !watched && e.status !== "escalated" && e.note && ((e.malicious && !blockedLike) || (!e.malicious && blockedLike)) && (
        <div style={{ marginTop: 5, fontSize: 11, lineHeight: 1.45, color: "#8794AD", fontFamily: "'JetBrains Mono', monospace" }}>
          {(e.malicious ? "Missed. " : "Blocked in error. ") + String(e.note).replace(/\.$/, "") + "."}
        </div>
      )}
      {resolved && !isSocial && onMakeRule && (
        <button onClick={() => onMakeRule(e)} style={{ background: "none", border: "none", padding: "8px 0 0", color: "#3DDBD9", fontSize: 12, cursor: "pointer", fontFamily: "'JetBrains Mono', monospace" }}>+ rule from this row</button>
      )}
    </div>
  );
}

function RulesTab({ rules, onRemove, onRefresh, agentAI, artifacts, onEradicate, showPersistence, showWatch, watchList, onCloseWatch, onReleaseWatch, dailyOrders, dailyTickets, amendedOrderId }) {
  return (
    <div style={styles.rulesTab}>
      <StandingOrdersCard dailyOrders={dailyOrders} dailyTickets={dailyTickets} amendedOrderId={amendedOrderId} />
      {showWatch && (
        <>
          <div style={styles.sectionLabel}>Under observation ({watchList.length}/{WATCH_SLOTS})</div>
          <div style={{ fontSize: 11, color: "#8794AD", marginBottom: 8, lineHeight: 1.4 }}>
            Traffic you've left running on purpose. After a shift you'll know what it is. Close it to block and bank the intel, or release it. Leave it {WATCH_SHIFTS} shifts and it goes dark.
          </div>
          {watchList.length === 0 && <div style={styles.emptyState}>Nothing under observation. Use Watch in the Log.</div>}
          {watchList.map((w) => {
            const known = w.shiftsWatched >= 1;
            const read = known ? (w.malicious ? `Hostile — ${w.technique || w.attack || "technique logged"}` : "Routine — nothing behind it") : "Still gathering. Check back next shift.";
            return (
              <div key={w.id} style={{ ...styles.artifactRow, background: "#0E1224", borderColor: "#6C8CFF33" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 11, color: "#C7D0E2", lineHeight: 1.35 }}>{w.note}</div>
                  <div style={{ fontSize: 11, color: known ? (w.malicious ? "#E85D5D" : "#5CC77E") : "#6C8CFF", marginTop: 3, fontFamily: "'JetBrains Mono', monospace" }}>{read}</div>
                  <div style={{ fontSize: 11, color: w.shiftsWatched >= WATCH_SHIFTS - 1 ? "#E8A33D" : "#5C6987", marginTop: 2, fontFamily: "'JetBrains Mono', monospace" }}>
                    {w.shiftsWatched >= WATCH_SHIFTS - 1 ? "goes dark at end of this shift" : `${WATCH_SHIFTS - w.shiftsWatched} shifts before it goes dark`}
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <button onClick={known ? () => onCloseWatch(w.id) : undefined} disabled={!known} style={{ ...styles.eradicateBtn, borderColor: "#6C8CFF55", color: "#6C8CFF", opacity: known ? 1 : 0.35, cursor: known ? "pointer" : "not-allowed" }}>Close</button>
                  <button onClick={known ? () => onReleaseWatch(w.id) : undefined} disabled={!known} style={{ ...styles.eradicateBtn, borderColor: "#2A3652", color: "#8794AD", opacity: known ? 1 : 0.35, cursor: known ? "pointer" : "not-allowed" }}>Release</button>
                </div>
              </div>
            );
          })}
          <div style={{ height: 14 }} />
        </>
      )}
      <div style={styles.sectionLabel}>New ACL rule</div>
      <div style={{ fontSize: 12, color: "#8794AD", lineHeight: 1.5, background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 12, padding: 12 }}>
        Rules are built from the log. Tap <b style={{ color: "#3DDBD9" }}>Rule</b> on any row, pick what to match — source, destination, user, port, protocol — then block or allow. Everything you pick has to match. They act on traffic from the next batch on.
      </div>
      <div style={{ height: 14 }} />
      <div style={styles.sectionLabel}>Active rules ({rules.length})</div>
      {agentAI && <div style={{ fontSize: 11, color: "#C24FE0", marginBottom: 8, lineHeight: 1.4 }}>This actor adapts — standing rules can decay. Refresh a decayed rule to keep it working.</div>}
      {rules.length === 0 && <div style={styles.emptyState}>No standing rules yet. Rules auto-resolve matching traffic before you see it in the log.</div>}
      {rules.map((r) => (
        <div key={r.id} style={{ ...styles.ruleRow, opacity: r.decayed ? 0.6 : 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            {r.action === "block" ? <ShieldBan size={13} color="#E85D5D" /> : <ShieldCheck size={13} color="#5CC77E" />}
            <span style={styles.mono}>{describeRule(r)}</span>
            {r.decayed && <span style={{ fontSize: 11, color: "#C24FE0", background: "#C24FE014", border: "1px solid #C24FE040", borderRadius: 5, padding: "2px 5px" }}>decayed</span>}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {r.decayed && <button onClick={() => onRefresh(r.id)} style={styles.iconBtn}><RotateCcw size={13} color="#C24FE0" /></button>}
            <button onClick={() => onRemove(r.id)} style={styles.iconBtn}><X size={13} color="#6B7A99" /></button>
          </div>
        </div>
      ))}
      {showPersistence && (
        <>
          <div style={{ height: 16 }} />
          <div style={styles.sectionLabel}>Persistence watch ({artifacts.length})</div>
          <div style={{ fontSize: 11, color: "#8794AD", marginBottom: 8, lineHeight: 1.4 }}>Blocking traffic contains it — it doesn't remove it. Left unaddressed for 3 days, a foothold reactivates on its own.</div>
          {artifacts.length === 0 && <div style={styles.emptyState}>Nothing lingering right now.</div>}
          {artifacts.map((a) => (
            <div key={a.id} style={styles.artifactRow}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11, color: "#C7D0E2", lineHeight: 1.35 }}>{a.note}</div>
                <div style={{ fontSize: 11, color: a.daysActive >= 2 ? "#E85D5D" : "#8794AD", marginTop: 3, fontFamily: "'JetBrains Mono', monospace" }}>
                  active {a.daysActive} day{a.daysActive === 1 ? "" : "s"} {a.daysActive >= 2 ? "— reactivates soon" : ""}
                </div>
              </div>
              <button onClick={() => onEradicate(a.id)} style={{ ...styles.eradicateBtn }}>Eradicate</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function SensorTab({ sensitivity, setSensitivity, accent, sensorBonus }) {
  const tier = sensorStackFor(sensorBonus);
  const effective = Math.min(100, sensitivity + sensorBonus);
  return (
    <div style={styles.sensorTab}>
      <div style={styles.sectionLabel}>Sensor stack</div>
      <div style={styles.sensorStackCard}>
        <div style={styles.sensorStackRow}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#E4E9F2" }}>{tier.name}</span>
          {sensorBonus > 0 && <span style={styles.sensorBonusTag}>+{sensorBonus} baseline</span>}
        </div>
        <div style={{ fontSize: 11, color: "#8794AD", lineHeight: 1.5, marginTop: 4 }}>{tier.desc}</div>
        {sensorBonus === 0 && <div style={{ fontSize: 11, color: "#5C6987", marginTop: 6 }}>Grows automatically as your SOC roster does — check the career screen.</div>}
      </div>
      <div style={{ height: 12 }} />
      <div style={styles.sectionLabel}>Analyst tuning</div>
      <div style={styles.sensorCard}>
        <input type="range" min={0} max={100} value={sensitivity} onChange={(e) => setSensitivity(Number(e.target.value))} style={{ width: "100%", accentColor: accent }} />
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#6B7A99", fontFamily: "'JetBrains Mono', monospace" }}><span>quiet</span><span style={{ color: accent, fontWeight: 700 }}>{sensitivity} → {effective} effective</span><span>noisy</span></div>
        <div style={{ fontSize: 11, color: "#8794AD", lineHeight: 1.5, marginTop: 10 }}>Higher sensitivity catches more real threats early but also flags more legitimate traffic. A flag is a hint, not proof.</div>
      </div>
    </div>
  );
}

function TabButton({ icon: Icon, label, active, onClick, count, accent, flash }) {
  // flash: unread comms keep pulsing until the tab is opened, so a message that
  // arrived mid-shift doesn't just sit there being quietly ignored.
  const live = flash && !!count && !active;
  return (
    <button onClick={onClick} style={styles.navBtn}>
      <div style={{ position: "relative" }}>
        <Icon size={16} color={live ? accent : active ? accent : "#5C6987"} strokeWidth={2.1} style={live ? { animation: "commsGlow 1.4s ease-in-out infinite" } : undefined} />
        {!!count && <span style={{ ...styles.navBadge, background: active ? accent : live ? accent : "#3E4A66", ...(live ? { animation: "commsFlash 1.4s ease-in-out infinite", boxShadow: `0 0 8px ${accent}` } : {}) }}>{count}</span>}
      </div>
      <span style={{ fontSize: 11, color: live ? accent : active ? accent : "#5C6987", fontWeight: active || live ? 700 : 500, marginTop: 3 }}>{label}</span>
    </button>
  );
}

// Comms — the floor's mail, kept out of the alert queue. History is readable
// back in order, which is the only way an arc told one line at a time becomes
// visible as an arc at all.
function CommsTab({ comms, accent, onOpen }) {
  if (!comms.length) return <div style={styles.emptyState}>Nothing in comms yet.</div>;
  const byShift = [];
  [...comms].reverse().forEach((m) => {
    const key = m.shiftNo ?? m.day;
    const head = byShift[byShift.length - 1];
    if (head && head.key === key) head.items.push(m);
    else byShift.push({ key, hasShift: m.shiftNo != null, items: [m] });
  });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {byShift.map((grp, idx) => (
        <div key={idx}>
          <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#3E4A66", letterSpacing: "0.08em", marginBottom: 5 }}>{grp.hasShift ? `SHIFT ${grp.key}` : `DAY ${grp.key}`}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {grp.items.map((m) => {
              const isBeat = m.kind === "beat";
              return (
                <button key={m.id} onClick={() => onOpen(m)} style={{
                  textAlign: "left", background: isBeat ? "#111A27" : "#0D131D",
                  border: `1px solid ${isBeat ? `${accent}44` : "#1B2436"}`,
                  borderLeft: `2px solid ${isBeat ? accent : "#1B2436"}`,
                  borderRadius: 5, padding: "8px 10px", cursor: "pointer",
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: isBeat ? accent : "#8794AD", fontWeight: 700 }}>{m.sender}</span>
                    {m.role && <span style={{ fontSize: 11, color: "#3E4A66" }}>{m.role}</span>}
                    {!m.read && <span style={{ width: 5, height: 5, borderRadius: 3, background: accent, marginLeft: "auto" }} />}
                  </div>
                  <div style={{ fontSize: 11.5, color: isBeat ? "#C7D3E8" : "#8794AD", lineHeight: 1.45, whiteSpace: "pre-line" }}>{m.text}</div>
                  {m.options && !m.answered && <div style={{ fontSize: 11, color: accent, marginTop: 4, fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.05em" }}>WAITING ON YOUR ANSWER</div>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function CommsModal({ msg, onClose, onChoose, sfx }) {
  const isBeat = msg.kind === "beat";
  // A beat with a choice must be answered before it can be put away.
  const needsAnswer = !!(msg.options && !msg.answered);
  // Vesper's cue is hers alone. A colleague's beat gets the channel's own tell instead.
  useEffect(() => { if (sfx && isBeat) sfx("reveal"); }, []);
  const chosen = msg.options && msg.answered ? msg.options.find((o) => o.value === msg.answered) : null;
  return (
    <div style={styles.modalOverlay} onClick={needsAnswer ? undefined : onClose}>
      <div style={{ ...styles.modalCard, borderColor: isBeat ? "#3DDBD955" : "#2A365255", background: "#0B0F16" }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}>
          <span style={styles.modalTitle}><MessageCircle size={14} color={isBeat ? "#3DDBD9" : "#6B7A99"} /> INTERNAL</span>
          {!needsAnswer && <button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button>}
        </div>
        <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 7 }}>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11.5, color: isBeat ? "#3DDBD9" : "#8794AD", fontWeight: 700 }}>{msg.sender}</span>
          {msg.role && <span style={{ fontSize: 11, color: "#3E4A66" }}>{msg.role}</span>}
        </div>
        <div style={{ fontSize: 13, color: "#C7D3E8", lineHeight: 1.6, marginTop: 10, whiteSpace: "pre-line" }}>{msg.text}</div>
        {needsAnswer && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 16 }}>
            {msg.options.map((o) => (
              <button key={o.value} onClick={() => onChoose && onChoose(msg, o)} style={styles.interviewOptionBtn}>{o.label}</button>
            ))}
          </div>
        )}
        {chosen && (
          <>
            <div style={{ fontSize: 11.5, color: "#8794AD", marginTop: 14 }}>You: {chosen.label}</div>
            <div style={{ fontSize: 12.5, color: "#C7D3E8", lineHeight: 1.6, marginTop: 6, fontStyle: "italic" }}>{msg.reply || chosen.reply}</div>
          </>
        )}
        {!needsAnswer && <button onClick={onClose} style={{ ...styles.actionBtn, borderColor: "#2A3652", color: "#8794AD", flex: "none", padding: "10px 0", marginTop: 16, width: "100%" }}>Back to the queue</button>}
      </div>
    </div>
  );
}

function InterstitialModal({ interstitial, onChoose }) {
  const meta = INTERSTITIAL_META[interstitial.kind];
  const Icon = meta.icon;
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: `${meta.color}55` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Icon size={14} color={meta.color} />
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, letterSpacing: "0.05em", color: meta.color }}>{meta.label}</span>
        </div>
        <div style={{ fontSize: 13.5, color: "#E4E9F2", marginTop: 12, marginBottom: 16, lineHeight: 1.5 }}>{interstitial.data.prompt}</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {interstitial.data.options.map((opt, i) => (
            <button key={i} onClick={() => onChoose(i)} style={styles.interviewOptionBtn}>{opt.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
function SummaryModal({ summary, accent, onContinue, onBank }) {
  const clean = summary.missed === 0 && summary.falsePositives === 0;
  const promo = summary.promotion;
  return (
    <div style={styles.modalOverlay}>
      <div style={styles.modalCard}>
        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, letterSpacing: "0.05em", color: "#6B7A99" }}>DAY {summary.day} COMPLETE</div>
        <div style={{ fontSize: 15, fontWeight: 700, color: clean ? "#5CC77E" : "#E4E9F2", marginTop: 4 }}>{clean ? "Clean day — nothing got through." : "Day resolved."}</div>
        <div style={{ height: 12 }} />
        <SummaryLine label="Threats blocked" value={summary.blockPoints ? `${summary.correctBlocks} · +${summary.blockPoints}` : summary.correctBlocks} color="#5CC77E" />
        <SummaryLine label="Threats missed" value={summary.missed} color={summary.missed ? "#E85D5D" : "#6B7A99"} />
        <SummaryLine label="False positives" value={summary.fpPoints ? `${summary.falsePositives} · −${summary.fpPoints}` : summary.falsePositives} color={summary.falsePositives ? "#E8A33D" : "#6B7A99"} />
        {summary.cleanBonus > 0 && <SummaryLine label="Nothing got through" value={`+${summary.cleanBonus}`} color="#5CC77E" />}
        {summary.autoBlocks > 0 && <SummaryLine label="Handled by ACL rules" value={summary.autoBlocks} color="#3DDBD9" />}
        {summary.maxCombo > 1 && <SummaryLine label={`Best combo (x${summary.maxCombo}) bonus`} value={`+${summary.comboBonus}`} color="#E8A33D" />}
        {summary.criticalBonus !== 0 && <SummaryLine label={summary.criticalMissed ? "Critical incident missed" : "Critical incident contained"} value={`${summary.criticalBonus > 0 ? "+" : ""}${summary.criticalBonus}`} color={summary.criticalBonus > 0 ? "#5CC77E" : "#E85D5D"} />}
        <SummaryLine label={`Vesper's ask: ${summary.directiveDesc}`} value={summary.directiveHit ? `+${summary.directiveBonus}` : "missed"} color={summary.directiveHit ? "#E0C24F" : "#5C6987"} />
        {summary.artifactsOverdue > 0 && <SummaryLine label="Artifacts reactivating tomorrow" value={summary.artifactsOverdue} color="#E85D5D" />}
        {summary.artifactsWatching > 0 && <SummaryLine label="Still on persistence watch" value={summary.artifactsWatching} color="#E8A33D" />}
        {summary.watchEscapes > 0 && <SummaryLine label="Watched threads that went dark" value={summary.watchEscapes} color="#E85D5D" />}
        {summary.missedViaException > 0 && <SummaryLine label="Of those missed, via your exceptions" value={summary.missedViaException} color="#E8A33D" />}
        {summary.escalated && <SummaryLine label={`Escalated — ${summary.escalated.by} called ${summary.escalated.count}`} value={summary.escalated.wrong ? `${summary.escalated.wrong} wrong` : "all right"} color={summary.escalated.wrong ? "#E8A33D" : "#6B7A99"} />}
        {typeof summary.shiftTotal === "number" && <SummaryLine label="Run score so far" value={summary.shiftTotal} color="#3DDBD9" />}
        {promo ? (
          // The act break. Promotion is put to the player as a decision, not left
          // as an icon in the header: take it now and this run ends here, or keep
          // working this one and the offer stays on the table.
          <div style={{ marginTop: 16, border: "1px solid #5CC77E44", background: "#0F2418", borderRadius: 12, padding: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <Trophy size={13} color="#5CC77E" />
              <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 700, color: "#5CC77E", letterSpacing: "0.04em" }}>PROMOTION ON THE TABLE</span>
            </div>
            <div style={{ fontSize: 12, color: "#C7E8D2", marginTop: 6, lineHeight: 1.5 }}>
              {promo.name} wants you. Take it now and this shift is banked — the run ends here. Or keep working this one; the offer doesn't expire, but a breach before you bank costs you.
            </div>
            <button style={{ ...styles.modalBtn, background: "#5CC77E", marginTop: 12 }} onClick={onBank}>Bank the shift & take it <ChevronRight size={14} /></button>
            <button style={{ ...styles.modalBtn, background: "transparent", border: "1px solid #2A3652", color: "#C7D0E2", marginTop: 8 }} onClick={onContinue}>Keep working — day {summary.day + 1}</button>
          </div>
        ) : (
          <button style={{ ...styles.modalBtn, background: accent }} onClick={onContinue}>Continue to day {summary.day + 1} <ChevronRight size={14} /></button>
        )}
      </div>
    </div>
  );
}

// Marcus's pitch. Lines reveal one tap at a time, so the player sits in it
// rather than skimming it. No score, no Vesper, no system copy — nothing on
// screen but him, and the two answers.
function MarcusPitchModal({ pitch, onAnswer, sfx }) {
  const script = MARCUS_PITCH[pitch.variant];
  const lines = script.lines.map((l) => (l.t ? { ...l, t: l.t.replace("{opener}", pitch.opener) } : l));
  const [shown, setShown] = useState(1);
  const [answered, setAnswered] = useState(null);
  const done = shown >= lines.length;
  useEffect(() => { if (sfx) sfx("vesper"); }, []);
  const advance = () => { if (!done) { setShown((n) => n + 1); if (sfx) sfx("typing"); } };
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: "#9AA6BF33", background: "#0A0D14" }} onClick={answered ? undefined : advance}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Users size={14} color="#9AA6BF" />
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 700, color: "#9AA6BF", letterSpacing: "0.05em" }}>MARCUS WEBB — END OF SHIFT</span>
        </div>
        <div style={{ fontSize: 11, color: "#5C6987", fontStyle: "italic", marginTop: 10, lineHeight: 1.5 }}>The floor's thinned out. {script.direction}</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 9, marginTop: 12 }}>
          {lines.slice(0, shown).map((l, i) => (
            l.d
              ? <div key={i} style={{ fontSize: 11, color: "#5C6987", fontStyle: "italic", lineHeight: 1.5 }}>{l.d}</div>
              : <div key={i} style={{ fontSize: 13, color: "#DCE3EF", lineHeight: 1.6 }}>{l.t}</div>
          ))}
        </div>
        {!done && <div style={{ fontSize: 11, color: "#3E4A66", marginTop: 14, textAlign: "center", letterSpacing: "0.06em" }}>TAP TO CONTINUE</div>}
        {done && !answered && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 18 }}>
            <button onClick={(ev) => { ev.stopPropagation(); setAnswered("refused"); if (sfx) sfx("typing"); }} style={styles.interviewOptionBtn}>{MARCUS_PITCH.refuseLabel}</button>
            <button onClick={(ev) => { ev.stopPropagation(); setAnswered("deferred"); if (sfx) sfx("typing"); }} style={styles.interviewOptionBtn}>{MARCUS_PITCH.deferLabel}</button>
            <button onClick={(ev) => { ev.stopPropagation(); setAnswered("reported"); if (sfx) sfx("typing"); }} style={styles.interviewOptionBtn}>{MARCUS_PITCH.reportLabel}</button>
          </div>
        )}
        {answered && (
          <>
            <div style={{ fontSize: 12, color: "#9AA6BF", fontStyle: "italic", marginTop: 16, lineHeight: 1.6 }}>{script[answered]}</div>
            <button style={{ ...styles.modalBtn, background: "#2A3652", color: "#C7D0E2" }} onClick={() => onAnswer(answered)}>End of shift</button>
          </>
        )}
      </div>
    </div>
  );
}
function HuntModal({ hunt, onSubmit, onClose, sfx }) {
  const [picked, setPicked] = useState(() => new Set());
  const [result, setResult] = useState(null); // null | "right" | "wrong"
  const toggle = (id) => {
    if (result) return;
    setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    if (sfx) sfx("typing");
  };
  const submit = () => {
    const ok = onSubmit(picked);
    setResult(ok ? "right" : "wrong");
    if (sfx) sfx(ok ? "contain" : "falsepos");
  };
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, maxHeight: "86%", borderColor: "#6C8CFF33" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Crosshair size={14} color="#6C8CFF" />
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 700, color: "#6C8CFF", letterSpacing: "0.05em" }}>THREAT INTEL — {hunt.campaignName}</span>
        </div>
        <div style={{ fontSize: 12, color: "#C7D0E2", marginTop: 10, lineHeight: 1.55 }}>
          Reporting ties this actor to <b>{hunt.technique}</b> ({hunt.attack}), seen over {hunt.proto}:{hunt.port} among others. Mark every row from your last shift that fits. Leave the rest.
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12 }}>
          {hunt.rows.map((r) => {
            const on = picked.has(r.id);
            return (
              <button key={r.id} onClick={() => toggle(r.id)}
                style={{ textAlign: "left", background: on ? "#6C8CFF1A" : "#0B1220", border: `1px solid ${on ? "#6C8CFF" : "#1F2A44"}`, borderRadius: 10, padding: "8px 10px", cursor: result ? "default" : "pointer" }}>
                <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#9AA6BF" }}>{r.time || ""} · {r.proto}:{r.port}</div>
                <div style={{ fontSize: 12, color: "#DCE3EF", marginTop: 3, lineHeight: 1.4 }}>{r.obs ?? r.note}</div>
                <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#9AA6BF", marginTop: 3 }}>{r.src} → {r.dst}{r.user ? `  ${r.user}` : ""}</div>
              </button>
            );
          })}
        </div>
        {!result && (
          <>
            <button style={{ ...styles.modalBtn, background: "#6C8CFF", marginTop: 14 }} onClick={submit}>Submit findings</button>
            <button style={{ ...styles.modalBtn, background: "transparent", border: "1px solid #2A3652", color: "#8794AD", marginTop: 8 }} onClick={onClose}>Later</button>
          </>
        )}
        {result && (
          <>
            <div style={{ fontSize: 12, color: result === "right" ? "#5CC77E" : "#8794AD", marginTop: 14, lineHeight: 1.5 }}>
              {result === "right"
                ? `Confirmed. A rule for ${hunt.technique} goes in ahead of your next run. +${HUNT_SCORE} career points.`
                : "Nothing confirmed. The lead goes cold."}
            </div>
            <button style={{ ...styles.modalBtn, background: "#2A3652", color: "#C7D0E2", marginTop: 10 }} onClick={onClose}>Close</button>
          </>
        )}
      </div>
    </div>
  );
}
function SummaryLine({ label, value, color }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "6px 0", borderBottom: "1px solid #1F2A44" }}><span style={{ fontSize: 11.5, color: "#9AA6BF" }}>{label}</span><span style={{ fontSize: 12, fontWeight: 700, color, fontFamily: "'JetBrains Mono', monospace", whiteSpace: "nowrap" }}>{value}</span></div>;
}

function AbandonModal({ onConfirm, onCancel }) {
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: "#E8A33D55" }}>
        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5, fontWeight: 700, color: "#E8A33D" }}>ABANDON THIS SHIFT?</div>
        <div style={{ fontSize: 12, color: "#9AA6BF", marginTop: 8, lineHeight: 1.5 }}>Nothing from it is banked and no day is credited. If you finished an earlier shift in this run you can resume from there.</div>
        <button style={{ ...styles.modalBtn, background: "#E8A33D" }} onClick={onConfirm}>Abandon shift</button>
        <button style={{ ...styles.modalBtn, background: "transparent", border: "1px solid #2A3652", color: "#C7D0E2" }} onClick={onCancel}>Keep playing</button>
      </div>
    </div>
  );
}

function GameOverModal({ day, score, campaign, onRestart, companyName, sfx, terminated }) {
  const steps = REMEDIATION[campaign.id] || [];
  const line = useMemo(() => vesperLine(terminated ? "contractTerminated" : "breach", companyName), []);
  useEffect(() => { if (sfx) { if (terminated) { sfx("vesper"); } else { sfx("breach"); setTimeout(() => sfx("vesper"), 650); } } }, []);
  if (terminated) {
    return (
      <div style={styles.modalOverlay}>
        <div style={{ ...styles.modalCard, borderColor: "#E8A33D55" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}><ShieldBan size={20} color="#E8A33D" /><span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5, fontWeight: 700, color: "#E8A33D", letterSpacing: "0.03em" }}>CONTRACT TERMINATED</span></div>
          <div style={{ fontSize: 11, color: "#5C6987", marginTop: 10, fontStyle: "italic" }}>{VESPER_NAME}: "{line}"</div>
          <div style={{ fontSize: 12, color: "#9AA6BF", marginTop: 8, lineHeight: 1.5 }}>Too many false positives eroded {companyName || "the client"}'s confidence in the floor. The contract closes today.</div>
          <div style={{ height: 12 }} />
          <SummaryLine label="Days survived" value={day} color="#E4E9F2" />
          <SummaryLine label="Run score → career" value={`+${score}`} color="#3DDBD9" />
          <button style={{ ...styles.modalBtn, background: "#E8A33D" }} onClick={onRestart}><RotateCcw size={13} /> Back to career</button>
        </div>
      </div>
    );
  }
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: "#E85D5D55" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}><ShieldAlert size={20} color="#E85D5D" /><span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5, fontWeight: 700, color: "#E85D5D", letterSpacing: "0.03em" }}>{campaign.endgame.label}</span></div>
        <div style={{ fontSize: 11, color: "#5C6987", marginTop: 10, fontStyle: "italic" }}>{VESPER_NAME}: "{line}"</div>
        <div style={{ fontSize: 12, color: "#9AA6BF", marginTop: 8, lineHeight: 1.5 }}>{campaign.endgame.description}</div>
        <div style={{ height: 12 }} />
        <SummaryLine label="Days survived" value={day} color="#E4E9F2" />
        <SummaryLine label="Run score → career" value={`+${score}`} color="#3DDBD9" />
        {steps.length > 0 && (
          <>
            <div style={{ ...styles.sectionLabel, marginTop: 16, marginBottom: 4 }}>What Vesper's already got moving</div>
            <div style={{ fontSize: 11, color: "#5C6987", marginBottom: 8, fontStyle: "italic" }}>"Here's what happens now, whether we like it or not."</div>
            <div style={styles.remediationList}>
              {steps.map((s, i) => (
                <div key={i} style={styles.remediationRow}>
                  <ShieldCheck size={13} color="#5CC77E" style={{ marginTop: 1, flexShrink: 0 }} />
                  <span>{s}</span>
                </div>
              ))}
            </div>
          </>
        )}
        <button style={{ ...styles.modalBtn, background: "#E85D5D" }} onClick={onRestart}><RotateCcw size={13} /> Back to career</button>
      </div>
    </div>
  );
}

function ClimaxModal({ onChoose, prose }) {
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: "#7A8CA355", background: "#0B0F16" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Fingerprint size={18} color="#7A8CA3" />
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11.5, fontWeight: 700, color: "#7A8CA3", letterSpacing: "0.04em" }}>UNKNOWN CONTACT — LIVE</span>
        </div>
        <div style={{ fontSize: 12.5, color: "#C7D0E2", marginTop: 14, lineHeight: 1.6, fontStyle: "italic" }}>{prose || COUNTERPART_CLIMAX_PROSE}</div>
        <div style={{ height: 18 }} />
        <button style={{ ...styles.modalBtn, background: "#7A8CA3", marginTop: 0 }} onClick={() => onChoose("report")}>Report everything</button>
        <button style={{ ...styles.modalBtn, background: "#7A8CA3" }} onClick={() => onChoose("defect")}>Take the door</button>
        <div style={{ fontSize: 11, color: "#3E4A66", marginTop: 10, textAlign: "center" }}>Reporting settles this now. The door — you'll find out where it leads.</div>
      </div>
    </div>
  );
}

function RedemptionModal({ onChoose }) {
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: "#7A8CA355", background: "#0B0F16" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Fingerprint size={18} color="#E85D5D" />
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11.5, fontWeight: 700, color: "#E85D5D", letterSpacing: "0.04em" }}>UNKNOWN CONTACT — THE ASK CHANGES</span>
        </div>
        <div style={{ fontSize: 12.5, color: "#C7D0E2", marginTop: 14, lineHeight: 1.6, fontStyle: "italic" }}>{COUNTERPART_REDEMPTION_PROSE}</div>
        <div style={{ height: 18 }} />
        <button style={{ ...styles.modalBtn, background: "#7A8CA3", marginTop: 0 }} onClick={() => onChoose("through")}>Go through with it</button>
        <button style={{ ...styles.modalBtn, background: "#7A8CA3" }} onClick={() => onChoose("stop")}>This ends here</button>
        <div style={{ fontSize: 11, color: "#3E4A66", marginTop: 10, textAlign: "center" }}>Whatever you choose now, it's the last time you get to.</div>
      </div>
    </div>
  );
}

function ChannelModal({ log, pending, onReply, onClose, sfx }) {
  const content = pending ? COUNTERPART_CONTENT[pending.phase] : null;
  const [typing, setTyping] = useState(!!pending);
  const [pickingReply, setPickingReply] = useState(false);
  useEffect(() => {
    if (!pending) { setTyping(false); return; }
    setTyping(true);
    setPickingReply(false);
    if (sfx) sfx("typing");
    const t = setTimeout(() => { setTyping(false); if (sfx) sfx("reveal"); }, 1000 + Math.random() * 600);
    return () => clearTimeout(t);
  }, [pending && pending.id]);
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={{ ...styles.modalCard, borderColor: "#7A8CA355", background: "#0B0F16", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}>
          <span style={styles.modalTitle}><Fingerprint size={14} color="#7A8CA3" /> ENCRYPTED CHANNEL</span>
          <button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button>
        </div>
        <div style={{ fontSize: 11, color: "#3E4A66", marginTop: 2, marginBottom: 12 }}>No caller ID. No history before this. That's the point.</div>
        <div style={styles.channelThread}>
          {log.length === 0 && !pending && <div style={styles.emptyState}>No messages yet.</div>}
          {log.map((m, i) => (
            <div key={i} style={{ ...styles.chatBubble, ...(m.from === "you" ? styles.chatBubbleYou : styles.chatBubbleThem) }}>{m.text}</div>
          ))}
          {pending && typing && (
            <div style={{ ...styles.chatBubble, ...styles.chatBubbleThem, display: "flex", gap: 4 }}>
              <span style={styles.typingDot}>●</span><span style={{ ...styles.typingDot, animationDelay: "0.15s" }}>●</span><span style={{ ...styles.typingDot, animationDelay: "0.3s" }}>●</span>
            </div>
          )}
          {pending && !typing && <div style={{ ...styles.chatBubble, ...styles.chatBubbleThem }}>{pending.note}</div>}
        </div>
        {pending && !typing && !pickingReply && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
            <button onClick={() => onReply("report")} style={{ ...styles.actionBtn, borderColor: "#5CC77E55", color: "#5CC77E", flex: "none", padding: "10px 0" }}>{content.reportLabel}</button>
            <button onClick={() => onReply("ignore")} style={{ ...styles.actionBtn, borderColor: "#2A3652", color: "#8794AD", flex: "none", padding: "10px 0" }}>{content.ignoreLabel}</button>
            <button onClick={() => setPickingReply(true)} style={{ ...styles.actionBtn, borderColor: "#7A8CA355", color: "#7A8CA3", flex: "none", padding: "10px 0" }}>{content.engageLabel}</button>
          </div>
        )}
        {pending && !typing && pickingReply && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
            <div style={{ fontSize: 11, color: "#5C6987", marginBottom: 2 }}>What do you actually say?</div>
            {content.engageOptions.map((opt, i) => (
              <button key={i} onClick={() => onReply("engage", opt)} style={styles.interviewOptionBtn}>{opt}</button>
            ))}
            <button onClick={() => setPickingReply(false)} style={{ ...styles.actionBtn, borderColor: "#2A3652", color: "#6B7A99", flex: "none", padding: "8px 0", marginTop: 2 }}>Back</button>
          </div>
        )}
      </div>
    </div>
  );
}

// Each ending now leaves the player somewhere: where they stand going into
// Red Team, Vesper's last word, and the hand-off code Red Team will read.
function EndingCoda({ ending, code }) {
  const a = ENDING_AFTERMATH[ending] || {};
  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #1F2A44" }}>
      {a.vesper && <div style={{ fontSize: 11.5, color: "#7A8CA3", fontStyle: "italic", lineHeight: 1.55 }}>{VESPER_NAME}: "{a.vesper}"</div>}
      {a.stand && <div style={{ fontSize: 11.5, color: "#C7D0E2", marginTop: 10, lineHeight: 1.5 }}>{a.stand}</div>}
      {code && (
        <div style={{ marginTop: 12, fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#5C6987", letterSpacing: "0.04em" }}>
          FILE REFERENCE <span style={{ color: "#C7D0E2", fontSize: 12, marginLeft: 6 }}>{code}</span>
          <div style={{ fontSize: 11, color: "#3E4A66", marginTop: 3 }}>Keep it. Someone will ask for it.</div>
        </div>
      )}
    </div>
  );
}

function EpilogueModal({ ending, companyName, onClose, code }) {
  const isControl = ending === "control";
  const [stage, setStage] = useState(0);
  if (isControl && stage === 1) {
    return (
      <div style={styles.modalOverlay}>
        <div style={{ ...styles.modalCard, borderColor: "#3DDBD955", background: "#0B0F16" }} onClick={(ev) => ev.stopPropagation()}>
          <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#3DDBD9", letterSpacing: "0.06em" }}>ONE MORE THING</div>
          <div style={{ height: 12 }} />
          <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.65, fontStyle: "italic" }}>{ENDINGS.control.reveal}</div>
          <EndingCoda ending="control" code={code} />
          <button style={{ ...styles.modalBtn, background: "#3DDBD9" }} onClick={onClose}>Close</button>
        </div>
      </div>
    );
  }
  // Stage one of THE CONTROL reuses loyalist's label/prose exactly — the ending
  // must read as ordinary until the player has already clicked through.
  const e = ENDINGS[isControl ? "loyalist" : ending] || ENDINGS.loyalist;
  return (
    <div style={styles.modalOverlay} onClick={isControl ? undefined : onClose}>
      <div style={{ ...styles.modalCard, borderColor: "#7A8CA355", background: "#0B0F16" }} onClick={(ev) => ev.stopPropagation()}>
        <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#7A8CA3", letterSpacing: "0.06em" }}>EPILOGUE</div>
        <div style={{ fontSize: 15, fontWeight: 700, color: "#E4E9F2", marginTop: 4 }}>{e.label}</div>
        <div style={{ height: 12 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.65 }}>{e.prose(companyName)}</div>
        {/* THE CONTROL keeps its disguise: its coda only appears after ONE MORE THING. */}
        {!isControl && <EndingCoda ending={ending} code={code} />}
        <button style={{ ...styles.modalBtn, background: "#7A8CA3" }} onClick={() => (isControl ? setStage(1) : onClose())}>{isControl ? "Continue" : "Keep working"}</button>
      </div>
    </div>
  );
}

function PromotionModal({ tierId, onAnswer, onClose }) {
  const data = PROMOTION_INTERVIEWS[tierId];
  const tier = CAREER_TIERS.find((t) => t.id === tierId);
  const [step, setStep] = useState(0);
  if (!data || !tier) return null;
  const isReveal = step >= data.questions.length;
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.modalCard, borderColor: "#5CC77E55" }}>
        {!isReveal ? (
          <>
            <div style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#5CC77E", letterSpacing: "0.04em" }}>{data.title}</div>
            {step === 0 && <div style={{ fontSize: 11, color: "#8794AD", marginTop: 8, fontStyle: "italic", lineHeight: 1.5 }}>{data.intro}</div>}
            <div style={{ fontSize: 13.5, color: "#E4E9F2", marginTop: 16, marginBottom: 14, lineHeight: 1.5 }}>{data.questions[step].q}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {data.questions[step].options.map((opt, i) => (
                <button key={i} onClick={() => { if (onAnswer) onAnswer(tierId, step, i); setStep(step + 1); }} style={styles.interviewOptionBtn}>{opt}</button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Trophy size={18} color="#5CC77E" />
              <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5, fontWeight: 700, color: "#5CC77E" }}>WELCOME TO {tier.name}</span>
            </div>
            <div style={{ fontSize: 12, color: "#9AA6BF", marginTop: 10, lineHeight: 1.5 }}>{tier.tagline}</div>
            {TIER_NEW_TOOL[tier.id] && (
              <div style={{ fontSize: 11.5, color: "#C7D0E2", marginTop: 12, lineHeight: 1.5, background: "#0B1220", border: "1px solid #2A3652", borderRadius: 10, padding: "10px 11px" }}>{TIER_NEW_TOOL[tier.id]}</div>
            )}
            <button style={{ ...styles.modalBtn, background: "#5CC77E" }} onClick={onClose}>Get to work</button>
          </>
        )}
      </div>
    </div>
  );
}

function RuleBuilderModal({ row, events, onSave, onClose, accent }) {
  const chips = ruleChipsFor(row);
  const [picked, setPicked] = useState({});
  const fields = {};
  chips.forEach((c) => { if (picked[c.k]) fields[c.k] = c.v; });
  const n = Object.keys(fields).length;
  const traffic = events.filter((ev) => ev.type !== "social" && ev.type !== "counterpart");
  const would = n ? traffic.filter((ev) => ruleFieldsMatch(fields, ev)).length : 0;
  const toggle = (k) => setPicked((p) => ({ ...p, [k]: !p[k] }));
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modalCard} onClick={(ev) => ev.stopPropagation()}>
        <div style={styles.modalHeaderRow}>
          <span style={styles.modalTitle}><Lock size={14} color="#3DDBD9" /> NEW RULE FROM THIS ROW</span>
          <button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button>
        </div>
        <div style={{ fontSize: 11, color: "#6B7A99", marginTop: 8, lineHeight: 1.4 }}>{row.proto}:{row.port} · {row.srcHost || row.src} → {row.dstHost || row.dst}{row.user ? ` · ${row.user}` : ""}</div>
        <div style={{ fontSize: 12, color: "#9AA6BF", marginTop: 10, lineHeight: 1.5 }}>Pick what the rule matches. Every pick has to match, so more picks means a narrower rule.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          {chips.map((c) => (
            <button key={c.k} onClick={() => toggle(c.k)} style={{ background: picked[c.k] ? "#3DDBD91F" : "transparent", border: `1px solid ${picked[c.k] ? "#3DDBD9" : "#2A3652"}`, color: picked[c.k] ? "#3DDBD9" : "#C7D0E2", borderRadius: 8, padding: "9px 10px", minHeight: 40, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", cursor: "pointer" }}>{c.label}</button>
          ))}
        </div>
        <div style={{ fontSize: 12, color: n ? "#C7D0E2" : "#5C6987", marginTop: 12, lineHeight: 1.5, minHeight: 36 }}>
          {n ? `Would have caught ${would} of today's ${traffic.length} rows so far.` : "Pick at least one."}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button disabled={!n} onClick={() => onSave(fields, "block")} style={{ ...styles.modalBtn, flex: 1, marginTop: 0, background: "#E85D5D", opacity: n ? 1 : 0.4 }}>Block</button>
          <button disabled={!n} onClick={() => onSave(fields, "allow")} style={{ ...styles.modalBtn, flex: 1, marginTop: 0, background: "#5CC77E", opacity: n ? 1 : 0.4 }}>Allow</button>
        </div>
      </div>
    </div>
  );
}

function SaveCodeModal({ code, onImport, onNewCareer, onClose }) {
  const [paste, setPaste] = useState("");
  const [typed, setTyped] = useState("");
  const [msg, setMsg] = useState(null);
  const [armed, setArmed] = useState(false);
  const boxStyle = { width: "100%", boxSizing: "border-box", height: 74, background: "#0B1220", border: "1px solid #2A3652", borderRadius: 8, color: "#C7D0E2", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, padding: 8, resize: "none" };
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setMsg("Copied."); }
    catch (e) { setMsg("Couldn't copy. Press and hold the text to select it."); }
  };
  const restore = () => {
    if (!armed) { setArmed(true); setMsg("This replaces the career on this device. Tap again to confirm."); return; }
    const err = onImport(paste);
    setArmed(false);
    setMsg(err || "Restored. Reloading…");
  };
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}>
          <span style={styles.modalTitle}><Save size={14} color="#3DDBD9" /> SAVE CODE</span>
          <button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button>
        </div>
        <div style={{ fontSize: 12, color: "#9AA6BF", marginTop: 10, lineHeight: 1.5 }}>Your career as text. Keep it somewhere safe, or paste it on a new phone.</div>
        <textarea readOnly value={code} style={{ ...boxStyle, marginTop: 8 }} onFocus={(e) => e.target.select()} />
        <button style={{ ...styles.modalBtn, background: "#3DDBD9", marginTop: 8 }} onClick={copy}>Copy code</button>
        <div style={{ fontSize: 11, color: "#6B7A99", margin: "14px 0 6px", fontFamily: "'JetBrains Mono', monospace" }}>RESTORE FROM A CODE</div>
        <textarea value={paste} onChange={(e) => { setPaste(e.target.value); setArmed(false); }} placeholder="Paste a save code" style={boxStyle} />
        <button style={{ ...styles.modalBtn, background: "transparent", border: "1px solid #2A3652", color: "#C7D0E2", marginTop: 8, opacity: paste.trim() ? 1 : 0.5 }} disabled={!paste.trim()} onClick={restore}>{armed ? "Confirm — replace this career" : "Restore"}</button>
        {msg && <div style={{ fontSize: 12, color: "#E8A33D", marginTop: 8, lineHeight: 1.5 }}>{msg}</div>}
        {onNewCareer && (
          <>
            <div style={{ fontSize: 11, color: "#6B7A99", margin: "14px 0 6px", fontFamily: "'JetBrains Mono', monospace" }}>NEW CAREER</div>
            <div style={{ fontSize: 11.5, color: "#9AA6BF", lineHeight: 1.5 }}>Starts over: score, days, roster, story and endings. Campaigns played and achievements stay. Your old career is kept as a backup. Type NEW CAREER to confirm.</div>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="NEW CAREER" autoCapitalize="characters" style={{ ...boxStyle, height: 36, marginTop: 8 }} />
            <button style={{ ...styles.modalBtn, background: "transparent", border: "1px solid #E85D5D66", color: "#E85D5D", marginTop: 8, opacity: typed.trim().toUpperCase() === "NEW CAREER" ? 1 : 0.4 }}
              disabled={typed.trim().toUpperCase() !== "NEW CAREER"} onClick={onNewCareer}>Start a new career</button>
          </>
        )}
      </div>
    </div>
  );
}

function HowToModal({ onClose }) {
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}>
          <span style={styles.modalTitle}><Shield size={14} color="#3DDBD9" /> HOW TO PLAY</span>
          <button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button>
        </div>
        <div style={{ height: 10 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.6 }}>
          Each day, review traffic in the <b style={{ color: "#E4E9F2" }}>Log</b>: <b style={{ color: "#E4E9F2" }}>Block</b> what's malicious, <b style={{ color: "#E4E9F2" }}>Allow</b> what's not.
        </div>
        <div style={{ height: 10 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.6 }}>
          The <b style={{ color: "#E4E9F2" }}>Standing Orders</b> above the log are this client's rules. A row that breaks one is hostile. A <b style={{ color: "#E4E9F2" }}>★</b> marks a critical host — blocking something ordinary there costs more. Most rows break nothing, and a few are hostile anyway: check the hour against <b style={{ color: "#E4E9F2" }}>Staff hours</b>, the destination and the size. Higher up, approved changes are listed too, and a row that matches one is covered.
        </div>
        <div style={{ height: 10 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.6 }}>
          Spot a pattern? Tap <b style={{ color: "#E4E9F2" }}>Rule</b> on a row to make an ACL rule from what it shows, so it auto-resolves next time you see it.
        </div>
        <div style={{ height: 10 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.6 }}>
          Miss too much and the actor reaches the end of the kill chain — that's a breach, and the run ends.
        </div>
        <div style={{ height: 10 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.6 }}>
          You won't know if a day is quiet or chaotic until you open the Log. That's deliberate — a real shift doesn't come with a warning either.
        </div>
        <div style={{ height: 10 }} />
        <div style={{ fontSize: 12, color: "#C7D0E2", lineHeight: 1.6 }}>
          <b style={{ color: "#7A8CA3" }}>{VESPER_NAME}</b> is the SOC's AI. She'll keep you right, try not to lead you wrong, and she's got her quirks — you'll get to know them.
        </div>
        <button style={{ ...styles.modalBtn, background: "#3DDBD9" }} onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}

function RosterModal({ rosterIdx, roster, careerScore, shifts, marcusState, callumState, onClose }) {
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}>
          <span style={styles.modalTitle}><Users size={14} color="#3DDBD9" /> YOUR SOC</span>
          <button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button>
        </div>
        <div style={{ height: 8 }} />
        <div style={styles.teamList}>
          <div style={styles.teamRow}>
            <div style={styles.teamAvatar}><Users size={13} color="#3DDBD9" /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={styles.teamName}>You</div>
              <div style={styles.teamRole}>Solo Analyst · founder</div>
            </div>
          </div>
          {NAMED_HIRES.map((h, i) => {
            const hired = i < rosterIdx;
            return (
              <div key={h.name} style={{ ...styles.teamRow, opacity: hired ? 1 : 0.4 }}>
                <div style={{ ...styles.teamAvatar, background: hired ? "#3DDBD91A" : "#1A2338" }}>
                  <Users size={13} color={hired ? "#3DDBD9" : "#3E4A66"} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={styles.teamName}>{hired ? h.name : "???"}</div>
                  <div style={styles.teamRole}>{hired ? (h.name === "Marcus Webb" && marcusState === "gone" ? "Transferred to another account." : h.name === "Callum Ashworth" && callumState === "gone" ? "Role discontinued." : h.quirk) : `Arrives as ${h.role} at ${ROSTER_LEVELS[i + 1].at} career points`}</div>
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: 11, color: "#8794AD", lineHeight: 1.4, marginTop: 10, paddingTop: 10, borderTop: "1px solid #1A2338" }}>{roster.perk}</div>
        {rosterIdx < ROSTER_LEVELS.length - 1 && (
          <div style={{ fontSize: 11, color: "#5C6987", marginTop: 8 }}>
            {(() => {
              const next = ROSTER_LEVELS[rosterIdx + 1];
              const pts = Math.max(0, next.at - careerScore);
              const sh = Math.max(0, (next.shift || 0) - (shifts || 0));
              const parts = [pts > 0 ? `${pts} points` : null, sh > 0 ? `${sh} shift${sh === 1 ? "" : "s"}` : null].filter(Boolean);
              return parts.length ? `${parts.join(" and ")} until your next hire walks in` : "Your next hire walks in on the next shift";
            })()}
          </div>
        )}
      </div>
    </div>
  );
}

function TrophiesModal({ unlocked, onClose }) {
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}><span style={styles.modalTitle}><Trophy size={14} color="#E0C24F" /> TROPHIES</span><button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button></div>
        <div style={{ height: 8 }} />
        {ACHIEVEMENTS.map((a) => {
          const done = unlocked.includes(a.id);
          return (
            <div key={a.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 0", borderBottom: "1px solid #1F2A44", opacity: done ? 1 : 0.4 }}>
              <Trophy size={14} color={done ? "#E0C24F" : "#3E4A66"} style={{ marginTop: 1, flexShrink: 0 }} />
              <div><div style={{ fontSize: 12, fontWeight: 700, color: done ? "#E4E9F2" : "#6B7A99" }}>{a.name}</div><div style={{ fontSize: 11, color: "#6B7A99", marginTop: 2 }}>{a.desc}</div></div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PressModal({ log, onClose }) {
  return (
    <div style={styles.modalOverlay} onClick={onClose}>
      <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeaderRow}><span style={styles.modalTitle}><Newspaper size={14} color="#6B7A99" /> PRESS COVERAGE</span><button onClick={onClose} style={styles.iconBtn}><X size={15} color="#6B7A99" /></button></div>
        <div style={{ height: 6 }} />
        {log.length === 0 && <div style={styles.emptyState}>Nothing's made the news yet.</div>}
        {log.map((item, i) => (
          <div key={i} style={{ padding: "9px 0", borderBottom: "1px solid #1F2A44" }}>
            <div style={{ fontSize: 11, color: "#5C6987", fontFamily: "'JetBrains Mono', monospace" }}>DAY {item.day}</div>
            <div style={{ fontSize: 12, color: item.breach ? "#E85D5D" : "#C7D0E2", fontWeight: item.breach ? 700 : 500, marginTop: 3, lineHeight: 1.4 }}>{item.headline}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Frame / fonts
// ---------------------------------------------------------------------------

// Native shim. The Vite entry (main.jsx) puts the Capacitor plugins on window.PerimeterNative;
// in a browser or preview it is absent and every call below does nothing.
const SAFE_TOP = "var(--safe-area-inset-top, env(safe-area-inset-top, 0px))";
const SAFE_BOTTOM = "var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))";
const nativePlugin = (name) => (typeof window !== "undefined" && window.PerimeterNative && window.PerimeterNative[name]) || null;
const reducedMotion = () => typeof window !== "undefined" && !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
// Medium on a block, an error buzz on a miss or false positive, success on a reveal. Haptics follow the sound switch: "silent" means silent.
function haptic(kind) {
  const H = nativePlugin("Haptics");
  if (!H || soundSilent || reducedMotion()) return;
  try {
    if (kind === "block" || kind === "contain") H.impact({ style: "MEDIUM" });
    else if (kind === "falsepos" || kind === "miss" || kind === "breach") H.notification({ type: "ERROR" });
    else if (kind === "trophy" || kind === "reveal") H.notification({ type: "SUCCESS" });
  } catch (e) { /* a missing plugin must never cost a call */ }
}

// In the native build the fonts ship inside the app (see the Vite entry), so
// there is no runtime fetch. In a browser or preview they load from Google.
const IS_NATIVE = typeof window !== "undefined" && !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
function FontLoader() {
  return (
    <style>{`
      ${IS_NATIVE ? "" : "@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap');"}
      @keyframes toastIn { from { opacity: 0; transform: translate(-50%,-6px); } to { opacity: 1; transform: translate(-50%,0); } }
      @keyframes typingPulse { 0%,60%,100% { opacity: 0.3; } 30% { opacity: 1; } }
      @keyframes commsFlash { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(1.18); } }
      @keyframes commsGlow { 0%,100% { opacity: 0.55; } 50% { opacity: 1; } }
      @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; } }
    `}</style>
  );
}

// Phones, tablets, foldables and the native app get the game full-height in a
// centred column. Only a desktop browser gets the mock phone.
function useColumnMode() {
  const test = () => IS_NATIVE || window.innerWidth <= 480 || (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  const [col, setCol] = React.useState(test);
  React.useEffect(() => {
    const onResize = () => setCol(test());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return col;
}
function Frame({ children }) {
  const column = useColumnMode();
  if (column) {
    return (
      <div style={{ width: "100%", height: "100dvh", background: "#05070B", display: "flex", justifyContent: "center", overflow: "hidden" }}>
        <div style={{ width: "100%", maxWidth: 520, height: "100%", background: "#0B1220", display: "flex", flexDirection: "column", overflow: "hidden", position: "relative", paddingTop: SAFE_TOP }}>{children}</div>
      </div>
    );
  }
  return <div style={styles.page}><div style={styles.phone}><div style={styles.notch} /><div style={styles.screen}>{children}</div></div></div>;
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = {
  page: { minHeight: "100vh", width: "100%", background: "radial-gradient(ellipse at 50% -10%, #131B2E 0%, #080B12 55%)", display: "flex", alignItems: "center", justifyContent: "center", padding: "28px 12px", fontFamily: "'Inter', sans-serif", boxSizing: "border-box" },
  phone: { width: 380, maxWidth: "100%", height: 780, maxHeight: "92vh", background: "#05070B", borderRadius: 42, border: "1px solid #1F2A44", boxShadow: "0 30px 80px -20px rgba(0,0,0,0.6), 0 0 0 8px #0B0E15", position: "relative", display: "flex", flexDirection: "column", overflow: "hidden" },
  notch: { position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 120, height: 22, background: "#05070B", borderBottomLeftRadius: 16, borderBottomRightRadius: 16, zIndex: 5 },
  screen: { flex: 1, background: "#0B1220", display: "flex", flexDirection: "column", overflow: "hidden", position: "relative" },

  titleScreen: { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", padding: "60px 24px 30px", boxSizing: "border-box", position: "relative", cursor: "pointer" },
  splashScreen: { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", padding: "60px 24px 30px", boxSizing: "border-box", position: "relative", cursor: "pointer" },
  splashCredit: { fontSize: 11, color: "#5C6987", letterSpacing: "0.08em", textTransform: "uppercase" },
  splashName: { fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, fontSize: 16, color: "#C7D0E2", letterSpacing: "0.04em", marginTop: 6 },
  scanlines: { position: "absolute", inset: 0, pointerEvents: "none", background: "repeating-linear-gradient(0deg, rgba(255,255,255,0.02) 0px, rgba(255,255,255,0.02) 1px, transparent 1px, transparent 3px)" },
  titleLogoRow: { display: "flex", alignItems: "center", justifyContent: "center" },
  titleName: { fontFamily: "'JetBrains Mono', monospace", fontWeight: 800, fontSize: 30, color: "#E4E9F2", letterSpacing: "0.12em", marginTop: 10 },
  titleTagline: { fontSize: 11, color: "#5C6987", marginTop: 6, letterSpacing: "0.02em", textAlign: "center" },
  bootLog: { width: "100%", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#8794AD", display: "flex", flexDirection: "column", gap: 6, minHeight: 90 },
  bootLine: { opacity: 0.9 },
  enterBtn: { display: "flex", alignItems: "center", gap: 8, background: "#3DDBD9", border: "none", borderRadius: 24, padding: "12px 26px", fontSize: 12.5, fontWeight: 800, letterSpacing: "0.06em", color: "#05070B", cursor: "pointer" },
  nameCard: { width: "100%", background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 14, padding: 16, display: "flex", flexDirection: "column", alignItems: "center" },
  nameInput: { width: "100%", background: "#0B1220", border: "1px solid #2A3652", borderRadius: 8, padding: "10px 12px", fontSize: 13, color: "#E4E9F2", fontFamily: "'JetBrains Mono', monospace", outline: "none", marginBottom: 12, boxSizing: "border-box", textAlign: "center" },
  titleFooter: { fontSize: 11, color: "#3E4A66", marginTop: 14, letterSpacing: "0.04em" },
  buildStamp: { fontSize: 7.5, color: "#2A3450", marginTop: 6, letterSpacing: "0.03em", fontFamily: "'JetBrains Mono', monospace" },

  selectScreen: { flex: 1, display: "flex", flexDirection: "column", padding: "40px 18px 18px", boxSizing: "border-box", overflowY: "auto" },
  brandRow: { display: "flex", alignItems: "center", gap: 8 },
  brandName: { fontFamily: "'JetBrains Mono', monospace", fontWeight: 800, fontSize: 19, color: "#E4E9F2", letterSpacing: "0.06em" },
  brandSub: { fontSize: 11.5, color: "#5C6987", marginTop: 4, fontFamily: "'JetBrains Mono', monospace" },
  companyRow: { display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", cursor: "pointer", marginTop: 6, padding: 0 },
  companyName: { fontSize: 16, fontWeight: 800, color: "#E4E9F2", letterSpacing: "0.01em" },
  companyEditHint: { fontSize: 11, color: "#3E4A66", textDecoration: "underline" },
  endingBadge: { display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "#7A8CA3", fontFamily: "'JetBrains Mono', monospace", marginTop: 4, letterSpacing: "0.03em" },
  renameRow: { display: "flex", gap: 8, alignItems: "center", marginTop: 6 },
  renameSaveBtn: { background: "#3DDBD9", border: "none", borderRadius: 8, padding: "8px 12px", fontSize: 11, fontWeight: 700, color: "#05070B", cursor: "pointer" },
  rosterSummary: { display: "flex", alignItems: "center", gap: 10, width: "100%", background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 12, padding: "10px 12px", cursor: "pointer" },
  rosterSummaryAvatars: { display: "flex", gap: 3, flexShrink: 0 },
  teamAvatarSmall: { width: 18, height: 18, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  teamList: { display: "flex", flexDirection: "column", gap: 8 },
  teamRow: { display: "flex", alignItems: "center", gap: 9 },
  teamAvatar: { width: 26, height: 26, borderRadius: "50%", background: "#3DDBD91A", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  teamName: { fontSize: 11.5, fontWeight: 700, color: "#E4E9F2" },
  teamRole: { fontSize: 11, color: "#6B7A99", marginTop: 1, lineHeight: 1.3 },
  repRow: { display: "flex", alignItems: "center", gap: 8, marginTop: 8 },
  repTrack: { flex: 1, height: 5, background: "#1A2338", borderRadius: 3, overflow: "hidden" },
  repFill: { height: "100%", borderRadius: 3, transition: "width 0.3s" },
  offshiftCard: { background: "#0F1F17", border: "1px solid #5CC77E33", borderRadius: 12, padding: "11px 13px", cursor: "pointer" },
  redAlertCard: { background: "#22120F", border: "1px solid #E85D5D40", borderRadius: 12, padding: "11px 13px" },
  redAlertHeader: { display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#E85D5D", fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.03em", marginBottom: 6, fontWeight: 700 },
  offshiftHeader: { display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#5CC77E", fontFamily: "'JetBrains Mono', monospace", letterSpacing: "0.03em", marginBottom: 7 },
  offshiftLine: { fontSize: 11, color: "#9AA6BF", marginBottom: 3, lineHeight: 1.4 },
  offshiftBonus: { fontSize: 11, color: "#5CC77E", fontWeight: 700, marginTop: 6 },
  tierName: { fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5, fontWeight: 800, color: "#E4E9F2", letterSpacing: "0.04em" },
  tierLockNote: { fontSize: 11, color: "#5C6987", fontFamily: "'JetBrains Mono', monospace", marginTop: 3 },
  tierTile: { display: "flex", alignItems: "center", gap: 12, width: "100%", background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 14, padding: "14px", marginBottom: 10 },
  tierTileIconWrap: { width: 40, height: 40, borderRadius: 10, background: "#3DDBD914", border: "1px solid #3DDBD940", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  tierTagline: { fontSize: 11, color: "#5C6987", marginTop: 3 },
  footerNote: { fontSize: 11, color: "#3E4A66", lineHeight: 1.5, paddingTop: 12, marginTop: 6, borderTop: "1px solid #1A2338" },

  gameScreen: { flex: 1, display: "flex", flexDirection: "column", minHeight: 0, position: "relative" },
  statusBar: { padding: "38px 16px 10px", borderBottom: "1px solid #1A2338", background: "#0D1526" },
  statusTop: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 },
  iconHeaderBtn: { background: "none", border: "1px solid #1F2A44", borderRadius: 8, width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" },
  statRow: { display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" },
  statChip: { display: "flex", alignItems: "center", gap: 4, background: "#131B2E", border: "1px solid #1F2A44", borderRadius: 8, padding: "4px 8px" },

  chainWrap: { marginTop: 12 },
  chainTrack: { display: "flex", gap: 3 },
  chainSegment: { height: 5, borderRadius: 3, transition: "background 0.3s" },
  chainLabels: { display: "flex", marginTop: 5, gap: 3 },

  directiveChip: { display: "flex", alignItems: "center", gap: 6, background: "#131B2E", border: "1px solid #1F2A44", borderRadius: 8, padding: "6px 9px", marginTop: 10, fontSize: 11, color: "#9AA6BF" },

  alertBanner: { display: "flex", alignItems: "center", gap: 7, background: "#2A1418", borderBottom: "1px solid #E85D5D33", padding: "7px 16px", fontSize: 11, color: "#E8A3A3" },

  content: { flex: 1, overflowY: "auto", padding: "12px 14px 4px" },

  logList: { display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 },
  eventRow: { background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 12, padding: "10px 11px" },
  eventTop: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  protoTag: { fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 700, background: "#1A2338", padding: "2px 6px", borderRadius: 5 },
  flagTag: { display: "flex", alignItems: "center", gap: 3, fontSize: 11, color: "#E8A33D", background: "#E8A33D14", border: "1px solid #E8A33D40", padding: "2px 6px", borderRadius: 5 },
  criticalTag: { display: "flex", alignItems: "center", gap: 3, fontSize: 11, fontWeight: 700, color: "#E85D5D", background: "#E85D5D1A", border: "1px solid #E85D5D55", padding: "2px 6px", borderRadius: 5 },
  autoTag: { fontSize: 11, color: "#6B7A99", background: "#1A2338", padding: "2px 6px", borderRadius: 5 },
  eventNote: { fontSize: 12, color: "#C7D0E2", marginTop: 6, lineHeight: 1.4 },
  eventMeta: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 6 },
  attackTag: { fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#5C6987", background: "#1A2338", padding: "1px 5px", borderRadius: 4, marginLeft: "auto" },
  mono: { fontFamily: "'JetBrains Mono', monospace", fontSize: 12, color: "#9AA6BF" },
  eventActions: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 },
  actionBtn: { flex: "1 1 calc(50% - 4px)", minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, background: "transparent", border: "1px solid", borderRadius: 8, padding: "0 6px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" },

  emptyState: { fontSize: 11.5, color: "#5C6987", lineHeight: 1.5, padding: "10px 2px" },

  rulesTab: { paddingBottom: 8 },
  sectionLabel: { fontSize: 11, color: "#5C6987", letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 8, fontWeight: 600 },
  ruleRow: { display: "flex", alignItems: "center", justifyContent: "space-between", background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 10, padding: "9px 10px", marginBottom: 7, gap: 8 },
  artifactRow: { display: "flex", alignItems: "center", gap: 10, background: "#170F0F", border: "1px solid #E8A33D33", borderRadius: 10, padding: "9px 10px", marginBottom: 7 },
  eradicateBtn: { flexShrink: 0, background: "none", border: "1px solid #5CC77E55", color: "#5CC77E", borderRadius: 8, padding: "6px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" },
  iconBtn: { background: "none", border: "none", cursor: "pointer", padding: 2 },

  sensorTab: { paddingBottom: 8 },
  sensorStackCard: { background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 12, padding: 14 },
  sensorStackRow: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  sensorBonusTag: { fontSize: 11, color: "#3DDBD9", background: "#3DDBD914", border: "1px solid #3DDBD940", borderRadius: 5, padding: "2px 6px", fontFamily: "'JetBrains Mono', monospace" },
  sensorCard: { background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 12, padding: 14 },

  ctaBar: { padding: "8px 14px 10px", borderTop: "1px solid #1A2338" },
  pendingNote: { fontSize: 11, color: "#E8A33D", marginBottom: 6, textAlign: "center" },
  endDayBtn: { width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, border: "none", borderRadius: 10, padding: "11px 0", fontSize: 13, fontWeight: 700, color: "#05070B", cursor: "pointer" },

  tabBar: { display: "flex", borderTop: "1px solid #1A2338", background: "#0D1526", paddingBottom: `calc(14px + ${SAFE_BOTTOM})` },
  navBtn: { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", padding: "10px 0 2px", background: "none", border: "none", cursor: "pointer" },
  navBadge: { position: "absolute", top: -5, right: -9, fontSize: 11, color: "#05070B", fontWeight: 800, borderRadius: 8, minWidth: 14, height: 14, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 3px" },

  modalOverlay: { position: "absolute", inset: 0, background: "rgba(5,7,11,0.72)", backdropFilter: "blur(2px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 20 },
  modalCard: { width: "100%", maxHeight: "78%", overflowY: "auto", background: "#0F1728", border: "1px solid #1F2A44", borderRadius: 16, padding: 20 },
  modalHeaderRow: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  modalTitle: { display: "flex", alignItems: "center", gap: 7, fontFamily: "'JetBrains Mono', monospace", fontSize: 12.5, fontWeight: 700, color: "#E4E9F2", letterSpacing: "0.04em" },
  modalBtn: { width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, border: "none", borderRadius: 10, padding: "11px 0", fontSize: 13, fontWeight: 700, color: "#05070B", cursor: "pointer", marginTop: 16 },
  interviewOptionBtn: { background: "#0B1220", border: "1px solid #2A3652", borderRadius: 10, padding: "10px 12px", fontSize: 12, color: "#C7D0E2", textAlign: "left", cursor: "pointer" },
  channelThread: { display: "flex", flexDirection: "column", gap: 8, maxHeight: 280, overflowY: "auto", paddingRight: 2 },
  chatBubble: { maxWidth: "82%", padding: "9px 12px", borderRadius: 14, fontSize: 12, lineHeight: 1.4 },
  chatBubbleThem: { alignSelf: "flex-start", background: "#1A2338", color: "#C7D0E2", borderBottomLeftRadius: 4 },
  chatBubbleYou: { alignSelf: "flex-end", background: "#7A8CA3", color: "#05070B", borderBottomRightRadius: 4, fontWeight: 600 },
  typingDot: { fontSize: 14, animation: "typingPulse 1.2s infinite", display: "inline-block" },
  remediationList: { display: "flex", flexDirection: "column", gap: 8 },
  remediationRow: { display: "flex", gap: 8, alignItems: "flex-start", fontSize: 11.5, color: "#C7D0E2", lineHeight: 1.4 },

  toast: { position: "absolute", top: 44, left: "50%", transform: "translateX(-50%)", zIndex: 30, background: "#0D1526", border: "1px solid", borderRadius: 14, padding: "8px 14px", fontSize: 11.5, fontFamily: "'JetBrains Mono', monospace", animation: "toastIn 0.2s ease-out", maxWidth: "84%", textAlign: "center" },
  toastVoice: { fontSize: 11, color: "#5C6987", letterSpacing: "0.08em", marginBottom: 3 },
  toastSub: { fontSize: 11, color: "#6B7A99", marginTop: 3, fontWeight: 500 },
};
