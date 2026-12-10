// Log family is the producing telemetry product, not its transport or a
// database schema grant. Only exact, known source and log pairs are mapped.
// The Supabase source registry (aftershock_curated.event_sources) carries the
// same family for every indexed dataset; keep the two in step.
const families = {
  "defender-xdr": {
    azure: [
      "defender-device-process",
      "defender-device-network",
      "defender-device-file",
      "defender-device-logon",
      "defender-device-registry",
      "defender-device-image-load",
      "defender-device-events",
      "defender-device-network-info",
      "deviceprocessevents",
      "devicenetworkevents",
      "devicefileevents",
      "devicelogonevents",
      "deviceregistryevents",
      "deviceimageloadevents",
      "deviceevents",
      "deviceinfo",
      "devicefilecertificateinfo",
      "devicetvminfogathering",
      "devicetvmsecureconfigurationassessment",
      "identitylogonevents",
      "identityqueryevents",
      "identitydirectoryevents",
      "identityinfo",
      "identityaccountinfo",
      "aadsignineventsbeta",
      "aadspnsignineventsbeta",
      "entraidsigninevents",
      "entraidspnsigninevents",
      "graphapiauditevents",
      "cloudappevents",
      "emailevents",
      "emailattachmentinfo",
      "emailurlinfo",
      "behaviorinfo",
      "behaviorentities",
    ],
    elastic: [
      "defender-xdr-events",
      "defender-endpoint-events",
      "m365_defender.event",
      "microsoft_defender_endpoint.log",
      "m365_defender.alert",
      "m365_defender.incident",
    ],
  },
  "windows-security": {
    azure: ["windows-security", "securityevent"],
    elastic: ["windows-security", "system.security"],
  },
  sysmon: {
    elastic: [
      "windows-sysmon",
      "windows.sysmon",
      "windows.sysmon_operational",
      "logs-windows.sysmon_operational-mizan",
    ],
  },
  powershell: {
    azure: ["pstranscript_cl"],
    elastic: [
      "windows-powershell",
      "windows.powershell_operational",
      "logs-windows.powershell_operational-mizan",
      "mizan_dc.powershell_classic",
    ],
  },
  windows: {
    azure: ["event"],
    elastic: [
      "system.application",
      "system.system",
      "windows.windows_defender",
      "mizan_windows.rdp",
      "mizan_windows.winrm",
      "mizan_windows.wmi",
      "mizan_dc.directory_service",
      "mizan_dc.dns_audit",
      "mizan_dc.kdc",
      "mizan_dc.netlogon",
      "mizan_dc.ntlm",
      "mizan_dc.wmi",
    ],
  },
  entra: {
    azure: [
      "signinlogs",
      "aadnoninteractiveusersigninlogs",
      "aadserviceprincipalsigninlogs",
      "aadmanagedidentitysigninlogs",
      "auditlogs",
      "aadprovisioninglogs",
      "aadriskyusers",
      "aaduserriskevents",
      "microsoftgraphactivitylogs",
      "entra.signins_interactiveuser",
      "entra.signins_noninteractiveuser",
      "entra.signins_managedidentity",
      "entra.signins_serviceprincipal",
      "entra.directoryaudits",
      "entra.provisioning",
      "entra.state_applications",
      "entra.state_authorizationpolicy",
      "entra.state_conditionalaccesspolicies",
      "entra.state_devices",
      "entra.state_domains",
      "entra.state_groups",
      "entra.state_namedlocations",
      "entra.state_oauth2permissiongrants",
      "entra.state_riskyusers",
      "entra.state_roleassignments",
      "entra.state_roledefinitions",
      "entra.state_roleeligibility",
      "entra.state_securitydefaults",
      "entra.state_serviceprincipals",
      "entra.state_users",
      "agenticir.signinlogs",
      "agenticir.aadnoninteractiveusersigninlogs",
      "agenticir.aadmanagedidentitysigninlogs",
      "agenticir.aadserviceprincipalsigninlogs",
      "agenticir.aadprovisioninglogs",
      "agenticir.auditlogs",
      "agenticir.microsoftgraphactivitylogs",
    ],
    elastic: [
      "azure.signinlogs",
      "azure.aadnoninteractiveusersigninlogs",
      "azure.auditlogs",
      "azure.graphactivitylogs",
      "azure.identity_protection",
      "azure.provisioning",
    ],
  },
  azure: {
    azure: [
      "azureactivity",
      "agwaccesslogs",
      "agwfirewalllogs",
      "storagelog",
      "storagebloblogs",
      "azurediagnostics",
      "agenticir.azureactivity",
      "agenticir.azurediagnostics",
      "agenticir.storagebloblogs",
      "azmsvnetconnectionevents",
      "azmsdiagnosticerrorlogs",
      "azmsoperationallogs",
      "azuremetrics",
      "activity_log",
      "diagnostic_blobs",
      "resource_state",
    ],
    elastic: [
      "azure.activitylogs",
      "azure.application_gateway",
      "azure.platformlogs",
      "azure_network_watcher_vnet.log",
    ],
  },
  "microsoft-365": {
    azure: [
      "m365_ual",
      "m365_ual_windows",
      "m365_exchange_message_trace",
      "m365_exchange_mailboxes",
      "officeactivity",
    ],
  },
  network: {
    azure: [
      "asimdnsactivitylogs",
      "dnsquerylogs",
      "ntanetanalytics",
      "ntaipdetails",
      "ntatopologydetails",
    ],
    elastic: ["mizan_egress.proxy"],
  },
  web: {
    azure: ["w3ciislog", "mizaniis_cl", "mizanupload_cl", "httperr_cl"],
    elastic: [
      "iis.access",
      "iis.error",
      "mizanpay.api",
      "mizanpay.app",
      "mizanpay.upload",
    ],
  },
  linux: {
    azure: ["syslog"],
    elastic: ["auditd.log", "system.syslog", "system.auth"],
  },
  kubernetes: {
    elastic: ["k8s.audit", "falco.events"],
  },
  detections: {
    elastic: ["security.alerts"],
  },
  agent: {
    azure: ["heartbeat", "usage", "operation"],
    elastic: [
      "elastic_agent",
      "elastic_agent.filebeat",
      "elastic_agent.metricbeat",
      "elastic_agent.elastic_agent_metrics",
      "elastic_agent.filebeat_metrics",
      "elastic_agent.filebeat_input_metrics",
      "elastic_agent.metricbeat_metrics",
    ],
  },
} as const;

export type LogFamily = keyof typeof families | "other";
const pairs = Object.entries(families).flatMap(([family, producers]) =>
  Object.entries(producers).map(([source, datasets]) => ({
    family: family as LogFamily,
    source,
    datasets: datasets as readonly string[],
  })),
);
const byPair = new Map(
  pairs.flatMap(({ family, source, datasets }) =>
    datasets.map((dataset) => [source + "/" + dataset, family] as const),
  ),
);

export function logFamily(
  source: string | null | undefined,
  dataset: string | null | undefined,
): LogFamily {
  return (
    byPair.get(
      (source ?? "").toLowerCase() + "/" + (dataset ?? "").toLowerCase(),
    ) ?? "other"
  );
}
