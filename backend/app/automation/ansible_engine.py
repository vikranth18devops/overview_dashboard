from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.azure.demo_catalog import SUB_CORE, SUB_SHARED
from app.core.scope_filter import is_sub_rg_enabled, get_disabled_scope
from app.models.entities import AnsibleExecutionJob, AzureResource, FleetServer


TOOL_CATALOG: list[dict[str, Any]] = [
    {
        "id": "azure_monitor_agent",
        "name": "Azure Monitor Agent (AMA)",
        "category": "Observability",
        "description": "Collects guest OS metrics, syslog/EventLogs, and sends telemetry to Log Analytics Workspace.",
        "version": "1.30.0",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "azuremonitoragent", "repo": "packages.microsoft.com/ubuntu/{version}/prod", "service": "azuremonitoragent"},
            "debian": {"manager": "apt", "package": "azuremonitoragent", "repo": "packages.microsoft.com/debian/{version}/prod", "service": "azuremonitoragent"},
            "rhel": {"manager": "dnf", "package": "azuremonitoragent", "repo": "packages.microsoft.com/rhel/{major}/prod", "service": "azuremonitoragent"},
            "windows": {"manager": "win_package", "package": "AzureMonitorWindowsAgent", "repo": "aka.ms/AzureMonitorAgentMSI", "service": "AzureMonitorAgent"},
        },
    },
    {
        "id": "otel_collector",
        "name": "OpenTelemetry Collector",
        "category": "Observability",
        "description": "Vendor-neutral OTLP traces, Prometheus scrape, and host metrics pipeline.",
        "version": "0.108.0",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "otelcol-contrib", "repo": "github.com/open-telemetry/releases/deb", "service": "otelcol-contrib"},
            "debian": {"manager": "apt", "package": "otelcol-contrib", "repo": "github.com/open-telemetry/releases/deb", "service": "otelcol-contrib"},
            "rhel": {"manager": "dnf", "package": "otelcol-contrib", "repo": "github.com/open-telemetry/releases/rpm", "service": "otelcol-contrib"},
            "windows": {"manager": "choco", "package": "otelcol-contrib", "repo": "chocolatey.org", "service": "otelcol-contrib"},
        },
    },
    {
        "id": "node_exporter",
        "name": "Metrics Exporter (Node / Windows)",
        "category": "Monitoring",
        "description": "Auto-selects Prometheus node_exporter on Linux distros and windows_exporter MSI on Windows Server.",
        "version": "1.8.2",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "prometheus-node-exporter", "repo": "ubuntu-universe/{version}", "service": "prometheus-node-exporter"},
            "debian": {"manager": "apt", "package": "prometheus-node-exporter", "repo": "debian-main/{version}", "service": "prometheus-node-exporter"},
            "rhel": {"manager": "dnf", "package": "golang-github-prometheus-node_exporter", "repo": "epel-{major}", "service": "node_exporter"},
            "windows": {"manager": "choco", "package": "prometheus-windows-exporter.install", "repo": "chocolatey.org", "service": "windows_exporter"},
        },
    },
    {
        "id": "docker",
        "name": "Docker Engine / Container Runtime",
        "category": "Runtime",
        "description": "Installs Docker CE per Linux distribution codename or Windows Container Engine + CLI.",
        "version": "27.3.1",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "docker-ce", "repo": "download.docker.com/linux/ubuntu/{codename}", "service": "docker"},
            "debian": {"manager": "apt", "package": "docker-ce", "repo": "download.docker.com/linux/debian/{codename}", "service": "docker"},
            "rhel": {"manager": "dnf", "package": "docker-ce", "repo": "download.docker.com/linux/rhel/{major}", "service": "docker"},
            "windows": {"manager": "choco", "package": "docker-engine", "repo": "chocolatey.org", "service": "docker"},
        },
    },
    {
        "id": "nginx",
        "name": "NGINX Reverse Proxy",
        "category": "Web / Ingress",
        "description": "High-performance reverse proxy & TLS terminator tailored per OS package repository.",
        "version": "1.26.2",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "nginx", "repo": "nginx.org/packages/ubuntu/{codename}", "service": "nginx"},
            "debian": {"manager": "apt", "package": "nginx", "repo": "nginx.org/packages/debian/{codename}", "service": "nginx"},
            "rhel": {"manager": "dnf", "package": "nginx", "repo": "nginx.org/packages/rhel/{major}", "service": "nginx"},
            "windows": {"manager": "choco", "package": "nginx", "repo": "chocolatey.org", "service": "nginx"},
        },
    },
    {
        "id": "trivy",
        "name": "Trivy Vulnerability Scanner",
        "category": "Security",
        "description": "CIS benchmark, filesystem, OS CVE, and container image vulnerability scanner.",
        "version": "0.56.2",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "trivy", "repo": "aquasecurity.github.io/trivy-repo/deb", "service": None},
            "debian": {"manager": "apt", "package": "trivy", "repo": "aquasecurity.github.io/trivy-repo/deb", "service": None},
            "rhel": {"manager": "dnf", "package": "trivy", "repo": "aquasecurity.github.io/trivy-repo/rpm", "service": None},
            "windows": {"manager": "choco", "package": "trivy", "repo": "chocolatey.org", "service": None},
        },
    },
    {
        "id": "dotnet8",
        "name": ".NET 8 LTS Runtime",
        "category": "Runtime",
        "description": "Installs aspnetcore-runtime-8.0 across Ubuntu 22.04/24.04, RHEL 9, and Windows Server.",
        "version": "8.0.11",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "aspnetcore-runtime-8.0", "repo": "packages.microsoft.com/ubuntu/{version}", "service": None},
            "debian": {"manager": "apt", "package": "aspnetcore-runtime-8.0", "repo": "packages.microsoft.com/debian/{version}", "service": None},
            "rhel": {"manager": "dnf", "package": "aspnetcore-runtime-8.0", "repo": "rhel-{major}-appstream", "service": None},
            "windows": {"manager": "choco", "package": "dotnet-8.0-aspnetruntime", "repo": "chocolatey.org", "service": None},
        },
    },
    {
        "id": "python3",
        "name": "Python 3.12 + Pip",
        "category": "Runtime",
        "description": "Consistent Python 3.12 runtime and virtualenv tooling across Linux & Windows hosts.",
        "version": "3.12.7",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "python3 python3-pip python3-venv", "repo": "deadsnakes/ppa", "service": None},
            "debian": {"manager": "apt", "package": "python3 python3-pip python3-venv", "repo": "debian-bookworm", "service": None},
            "rhel": {"manager": "dnf", "package": "python3.12 python3.12-pip", "repo": "rhel-{major}-appstream", "service": None},
            "windows": {"manager": "choco", "package": "python312", "repo": "chocolatey.org", "service": None},
        },
    },
    {
        "id": "git",
        "name": "Git SCM & CLI",
        "category": "Developer Tools",
        "description": "Installs Git source control CLI on Linux & Windows nodes.",
        "version": "2.47.0",
        "os_recipes": {
            "ubuntu": {"manager": "apt", "package": "git", "repo": "ubuntu-main", "service": None},
            "debian": {"manager": "apt", "package": "git", "repo": "debian-main", "service": None},
            "rhel": {"manager": "dnf", "package": "git", "repo": "rhel-baseos", "service": None},
            "windows": {"manager": "choco", "package": "git", "repo": "chocolatey.org", "service": None},
        },
    },
]

TOOL_BY_ID = {t["id"]: t for t in TOOL_CATALOG}

DEMO_FLEET_SERVERS: list[dict[str, Any]] = [
    {
        "hostname": "vm-checkout-batch-01",
        "ip_address": "10.10.2.14",
        "os_family": "linux",
        "os_distribution": "Ubuntu",
        "os_version": "22.04",
        "connection_protocol": "ssh",
        "port": 22,
        "ansible_user": "azureuser",
        "subscription_id": SUB_CORE,
        "resource_group": "rg-checkout-prod-eus",
        "location": "eastus",
        "environment": "production",
        "installed_tools": ["azure_monitor_agent", "git"],
        "tags": {"role": "batch-worker", "tier": "backend"},
    },
    {
        "hostname": "vm-checkout-worker-02",
        "ip_address": "10.10.2.15",
        "os_family": "linux",
        "os_distribution": "Ubuntu",
        "os_version": "24.04",
        "connection_protocol": "ssh",
        "port": 22,
        "ansible_user": "azureuser",
        "subscription_id": SUB_CORE,
        "resource_group": "rg-checkout-prod-eus",
        "location": "eastus",
        "environment": "production",
        "installed_tools": ["azure_monitor_agent"],
        "tags": {"role": "batch-worker", "tier": "backend"},
    },
    {
        "hostname": "vm-orders-etl-rhel01",
        "ip_address": "10.20.4.21",
        "os_family": "linux",
        "os_distribution": "RHEL",
        "os_version": "9.4",
        "connection_protocol": "ssh",
        "port": 22,
        "ansible_user": "cloud-user",
        "subscription_id": SUB_SHARED,
        "resource_group": "rg-aks-orders-weu",
        "location": "westeurope",
        "environment": "production",
        "installed_tools": ["azure_monitor_agent", "python3"],
        "tags": {"role": "etl-processor", "compliance": "cis-l1"},
    },
    {
        "hostname": "vm-telemetry-proxy-deb01",
        "ip_address": "10.10.8.33",
        "os_family": "linux",
        "os_distribution": "Debian",
        "os_version": "12",
        "connection_protocol": "ssh",
        "port": 22,
        "ansible_user": "debian",
        "subscription_id": SUB_SHARED,
        "resource_group": "rg-shared-network-eus",
        "location": "eastus",
        "environment": "production",
        "installed_tools": ["nginx"],
        "tags": {"role": "ingress-proxy", "shared": "true"},
    },
    {
        "hostname": "vm-billing-win22-01",
        "ip_address": "10.30.1.18",
        "os_family": "windows",
        "os_distribution": "Windows Server",
        "os_version": "2022",
        "connection_protocol": "winrm",
        "port": 5986,
        "ansible_user": "azureadmin",
        "subscription_id": SUB_SHARED,
        "resource_group": "rg-billing-stg-eus",
        "location": "eastus",
        "environment": "staging",
        "installed_tools": ["azure_monitor_agent", "dotnet8"],
        "tags": {"role": "iis-api", "framework": "dotnet8"},
    },
    {
        "hostname": "vm-billing-win22-02",
        "ip_address": "10.30.1.19",
        "os_family": "windows",
        "os_distribution": "Windows Server",
        "os_version": "2022",
        "connection_protocol": "winrm",
        "port": 5986,
        "ansible_user": "azureadmin",
        "subscription_id": SUB_SHARED,
        "resource_group": "rg-billing-stg-eus",
        "location": "eastus",
        "environment": "staging",
        "installed_tools": ["dotnet8"],
        "tags": {"role": "iis-api", "framework": "dotnet8"},
    },
    {
        "hostname": "vm-legacy-erp-win19",
        "ip_address": "10.10.5.42",
        "os_family": "windows",
        "os_distribution": "Windows Server",
        "os_version": "2019",
        "connection_protocol": "winrm",
        "port": 5985,
        "ansible_user": "Administrator",
        "subscription_id": SUB_CORE,
        "resource_group": "rg-checkout-data-eus",
        "location": "eastus",
        "environment": "production",
        "installed_tools": ["git"],
        "tags": {"role": "erp-bridge", "tier": "legacy"},
    },
    {
        "hostname": "vm-bastion-ops-lin01",
        "ip_address": "10.10.0.10",
        "os_family": "linux",
        "os_distribution": "Ubuntu",
        "os_version": "22.04",
        "connection_protocol": "ssh",
        "port": 22,
        "ansible_user": "secops",
        "subscription_id": SUB_SHARED,
        "resource_group": "rg-shared-network-eus",
        "location": "eastus",
        "environment": "production",
        "installed_tools": ["trivy", "git", "python3"],
        "tags": {"role": "jumpbox", "shared": "true"},
    },
]


def ensure_fleet_seeded(db: Session, tenant_id: UUID, mock_enabled: bool) -> None:
    if not mock_enabled:
        return

    existing_hosts = {
        h.hostname.lower(): h
        for h in db.query(FleetServer).filter(FleetServer.tenant_id == tenant_id).all()
    }
    vm_resources = {
        r.name.lower(): r
        for r in db.query(AzureResource)
        .filter(
            AzureResource.tenant_id == tenant_id,
            AzureResource.resource_type == "Microsoft.Compute/virtualMachines",
            AzureResource.is_deleted.is_(False),
        )
        .all()
    }

    for spec in DEMO_FLEET_SERVERS:
        if spec["hostname"].lower() in existing_hosts:
            continue
        linked_vm = vm_resources.get(spec["hostname"].lower())
        db.add(
            FleetServer(
                tenant_id=tenant_id,
                resource_id=linked_vm.id if linked_vm else None,
                hostname=spec["hostname"],
                ip_address=spec["ip_address"],
                os_family=spec["os_family"],
                os_distribution=spec["os_distribution"],
                os_version=spec["os_version"],
                architecture="x86_64",
                connection_protocol=spec["connection_protocol"],
                port=spec["port"],
                ansible_user=spec["ansible_user"],
                subscription_id=spec["subscription_id"],
                resource_group=spec["resource_group"],
                location=spec["location"],
                environment=spec["environment"],
                status="online",
                installed_tools=list(spec["installed_tools"]),
                tags=dict(spec["tags"]),
                is_demo=True,
            )
        )

    # Also sync any newly onboarded/discovered non-demo Azure VMs into FleetServer
    for vm_name, vm in vm_resources.items():
        if vm_name in existing_hosts or any(s["hostname"].lower() == vm_name for s in DEMO_FLEET_SERVERS):
            continue
        props = vm.properties or {}
        os_type = str(props.get("osType", "Linux")).lower()
        is_win = "win" in os_type
        db.add(
            FleetServer(
                tenant_id=tenant_id,
                resource_id=vm.id,
                hostname=vm.name,
                ip_address=str(props.get("privateIp") or "10.10.20.10"),
                os_family="windows" if is_win else "linux",
                os_distribution="Windows Server" if is_win else str(props.get("distribution") or "Ubuntu"),
                os_version="2022" if is_win else str(props.get("osVersion") or "22.04"),
                architecture="x86_64",
                connection_protocol="winrm" if is_win else "ssh",
                port=5986 if is_win else 22,
                ansible_user="azureadmin" if is_win else "azureuser",
                subscription_id=vm.subscription_id,
                resource_group=vm.resource_group,
                location=vm.location,
                environment=str((vm.tags or {}).get("env") or "production"),
                status="online" if "running" in str(props.get("powerState", "running")).lower() else "deallocated",
                installed_tools=[],
                tags=vm.tags or {},
                is_demo=vm.is_demo,
            )
        )
    db.commit()


def _distro_key(host: FleetServer) -> str:
    if host.os_family.lower() == "windows":
        return "windows"
    dist = host.os_distribution.lower()
    if "rhel" in dist or "red hat" in dist or "rocky" in dist or "alma" in dist or "centos" in dist:
        return "rhel"
    if "debian" in dist:
        return "debian"
    return "ubuntu"


def resolve_os_install_plan(
    host: FleetServer,
    tool_id: str,
    custom_tool: dict[str, str] | None = None,
) -> dict[str, Any]:
    dkey = _distro_key(host)
    major = host.os_version.split(".")[0]
    codename_map = {"24.04": "noble", "22.04": "jammy", "20.04": "focal", "12": "bookworm", "11": "bullseye"}
    codename = codename_map.get(host.os_version, "stable")

    if tool_id == "custom" and custom_tool:
        pkg = (
            custom_tool.get("windows_package")
            if dkey == "windows"
            else custom_tool.get("rhel_package")
            if dkey == "rhel"
            else custom_tool.get("debian_package")
        ) or custom_tool.get("name", "custom-tool")
        mgr = "choco" if dkey == "windows" else ("dnf" if dkey == "rhel" else "apt")
        return {
            "tool_id": f"custom:{custom_tool.get('name', pkg)}",
            "tool_name": custom_tool.get("name", pkg),
            "os_label": f"{host.os_distribution} {host.os_version}",
            "package_manager": mgr,
            "package": pkg,
            "repository": "custom-defined",
            "service": None,
            "version": "latest",
        }

    tool = TOOL_BY_ID.get(tool_id)
    if not tool:
        return {
            "tool_id": tool_id,
            "tool_name": tool_id,
            "os_label": f"{host.os_distribution} {host.os_version}",
            "package_manager": "choco" if dkey == "windows" else ("dnf" if dkey == "rhel" else "apt"),
            "package": tool_id,
            "repository": "default",
            "service": None,
            "version": "latest",
        }

    recipe = tool["os_recipes"].get(dkey) or tool["os_recipes"]["ubuntu"]
    repo = recipe["repo"].format(version=host.os_version, major=major, codename=codename)
    return {
        "tool_id": tool["id"],
        "tool_name": tool["name"],
        "os_label": f"{host.os_distribution} {host.os_version}",
        "package_manager": recipe["manager"],
        "package": recipe["package"],
        "repository": repo,
        "service": recipe.get("service"),
        "version": tool["version"],
    }


def generate_ansible_inventory(hosts: list[FleetServer]) -> str:
    ubuntu_hosts = [h for h in hosts if h.os_family == "linux" and "ubuntu" in h.os_distribution.lower()]
    debian_hosts = [h for h in hosts if h.os_family == "linux" and "debian" in h.os_distribution.lower()]
    rhel_hosts = [h for h in hosts if h.os_family == "linux" and _distro_key(h) == "rhel"]
    win_hosts = [h for h in hosts if h.os_family == "windows"]

    lines: list[str] = [
        "# Auto-generated Dynamic Ansible Inventory by AAIOP",
        f"# Total Target Hosts: {len(hosts)} (Linux: {len(hosts) - len(win_hosts)}, Windows: {len(win_hosts)})",
        "",
    ]

    def _fmt_linux(h: FleetServer) -> str:
        return (
            f"{h.hostname:<28} ansible_host={h.ip_address} ansible_port={h.port} "
            f"ansible_user={h.ansible_user} os_distro={h.os_distribution.lower().replace(' ', '_')} "
            f"os_version={h.os_version}"
        )

    def _fmt_win(h: FleetServer) -> str:
        scheme = "https" if h.port == 5986 else "http"
        return (
            f"{h.hostname:<28} ansible_host={h.ip_address} ansible_port={h.port} "
            f"ansible_user={h.ansible_user} ansible_winrm_scheme={scheme} os_version={h.os_version}"
        )

    if ubuntu_hosts:
        lines.append("[linux_ubuntu]")
        lines.extend(_fmt_linux(h) for h in ubuntu_hosts)
        lines.append("")
    if debian_hosts:
        lines.append("[linux_debian]")
        lines.extend(_fmt_linux(h) for h in debian_hosts)
        lines.append("")
    if rhel_hosts:
        lines.append("[linux_rhel]")
        lines.extend(_fmt_linux(h) for h in rhel_hosts)
        lines.append("")

    if ubuntu_hosts or debian_hosts or rhel_hosts:
        lines.append("[linux_servers:children]")
        if ubuntu_hosts:
            lines.append("linux_ubuntu")
        if debian_hosts:
            lines.append("linux_debian")
        if rhel_hosts:
            lines.append("linux_rhel")
        lines.append("")
        lines.extend(
            [
                "[linux_servers:vars]",
                "ansible_connection=ssh",
                "ansible_python_interpreter=/usr/bin/python3",
                "ansible_ssh_common_args='-o StrictHostKeyChecking=no'",
                "",
            ]
        )

    if win_hosts:
        lines.append("[windows_servers]")
        lines.extend(_fmt_win(h) for h in win_hosts)
        lines.extend(
            [
                "",
                "[windows_servers:vars]",
                "ansible_connection=winrm",
                "ansible_winrm_transport=ntlm",
                "ansible_winrm_server_cert_validation=ignore",
                "",
            ]
        )

    return "\n".join(lines).strip() + "\n"


def generate_ansible_playbook_yaml(
    tool_ids: list[str],
    hosts: list[FleetServer],
    serial_batch: str = "100%",
    custom_tool: dict[str, str] | None = None,
) -> str:
    has_linux = any(h.os_family == "linux" for h in hosts)
    has_windows = any(h.os_family == "windows" for h in hosts)

    resolved_tools: list[dict[str, Any]] = []
    for tid in tool_ids:
        if tid == "custom" and custom_tool:
            resolved_tools.append(
                {
                    "id": tid,
                    "name": custom_tool.get("name", "Custom Package"),
                    "deb_pkg": custom_tool.get("debian_package") or custom_tool.get("name", "custom-pkg"),
                    "rhel_pkg": custom_tool.get("rhel_package") or custom_tool.get("name", "custom-pkg"),
                    "win_pkg": custom_tool.get("windows_package") or custom_tool.get("name", "custom-pkg"),
                    "deb_service": None,
                    "rhel_service": None,
                    "win_service": None,
                }
            )
        elif tid in TOOL_BY_ID:
            t = TOOL_BY_ID[tid]
            resolved_tools.append(
                {
                    "id": tid,
                    "name": t["name"],
                    "deb_pkg": t["os_recipes"]["ubuntu"]["package"],
                    "rhel_pkg": t["os_recipes"]["rhel"]["package"],
                    "win_pkg": t["os_recipes"]["windows"]["package"],
                    "deb_service": t["os_recipes"]["ubuntu"].get("service"),
                    "rhel_service": t["os_recipes"]["rhel"].get("service"),
                    "win_service": t["os_recipes"]["windows"].get("service"),
                }
            )

    doc: list[str] = [
        "---",
        "# Generated by AAIOP OS-Aware Ansible Automation Engine",
        f"# Targets: {len(hosts)} servers | Batching: {serial_batch} | Tools: {', '.join(t['name'] for t in resolved_tools)}",
        "",
    ]

    if has_linux:
        doc.extend(
            [
                "- name: Provision Tools Across Linux Fleet (Ubuntu / Debian / RHEL)",
                "  hosts: linux_servers",
                "  become: true",
                "  gather_facts: true",
                f"  serial: \"{serial_batch}\"",
                "  tasks:",
                "    - name: Update APT cache on Debian/Ubuntu hosts",
                "      ansible.builtin.apt:",
                "        update_cache: true",
                "        cache_valid_time: 3600",
                "      when: ansible_facts['os_family'] == 'Debian'",
                "",
            ]
        )
        for t in resolved_tools:
            deb_pkgs = t["deb_pkg"].split()
            rhel_pkgs = t["rhel_pkg"].split()
            doc.extend(
                [
                    f"    - name: \"Install {t['name']} on Debian / Ubuntu ({{{{ ansible_facts['distribution'] }}}} {{{{ ansible_facts['distribution_version'] }}}})\"",
                    "      ansible.builtin.apt:",
                    "        name:",
                    *[f"          - {p}" for p in deb_pkgs],
                    "        state: present",
                    "      when: ansible_facts['os_family'] == 'Debian'",
                    "",
                    f"    - name: \"Install {t['name']} on RHEL / Rocky ({{{{ ansible_facts['distribution_version'] }}}})\"",
                    "      ansible.builtin.dnf:",
                    "        name:",
                    *[f"          - {p}" for p in rhel_pkgs],
                    "        state: present",
                    "      when: ansible_facts['os_family'] == 'RedHat'",
                    "",
                ]
            )
            if t["deb_service"] or t["rhel_service"]:
                svc = t["deb_service"] or t["rhel_service"]
                doc.extend(
                    [
                        f"    - name: Ensure {svc} systemd service is enabled & running",
                        "      ansible.builtin.systemd:",
                        f"        name: {svc}",
                        "        enabled: true",
                        "        state: started",
                        "      ignore_errors: \"{{ ansible_check_mode }}\"",
                        "",
                    ]
                )

    if has_windows:
        doc.extend(
            [
                "- name: Provision Tools Across Windows Server Fleet (2019 / 2022)",
                "  hosts: windows_servers",
                "  gather_facts: true",
                f"  serial: \"{serial_batch}\"",
                "  tasks:",
                "    - name: Verify OS version compatibility (Windows Server 2019 / 2022)",
                "      ansible.builtin.debug:",
                "        msg: \"Detected {{ ansible_facts['os_name'] }} ({{ ansible_facts['distribution_version'] }})\"",
                "",
            ]
        )
        for t in resolved_tools:
            doc.extend(
                [
                    f"    - name: \"Install {t['name']} via Chocolatey / WinRM\"",
                    "      chocolatey.chocolatey.win_chocolatey:",
                    f"        name: {t['win_pkg']}",
                    "        state: present",
                    "",
                ]
            )
            if t["win_service"]:
                doc.extend(
                    [
                        f"    - name: Ensure Windows service {t['win_service']} is started",
                        "      ansible.windows.win_service:",
                        f"        name: {t['win_service']}",
                        "        start_mode: auto",
                        "        state: started",
                        "      ignore_errors: \"{{ ansible_check_mode }}\"",
                        "",
                    ]
                )

    return "\n".join(doc)


def execute_ansible_job(
    db: Session,
    *,
    tenant_id: UUID,
    hosts: list[FleetServer],
    tool_ids: list[str],
    job_name: str,
    execution_mode: str = "managed_simulation",
    forks: int = 20,
    serial_batch: str = "100%",
    triggered_by: str = "admin@contoso.onmicrosoft.com",
    custom_tool: dict[str, str] | None = None,
) -> AnsibleExecutionJob:
    t0 = time.monotonic()
    started_at = datetime.now(timezone.utc)
    inventory_ini = generate_ansible_inventory(hosts)
    playbook_yaml = generate_ansible_playbook_yaml(tool_ids, hosts, serial_batch=serial_batch, custom_tool=custom_tool)

    ansible_bin = shutil.which("ansible-playbook")
    use_real_subprocess = (
        execution_mode in {"live_ansible", "dry_run"}
        and ansible_bin is not None
        and len(hosts) > 0
        and not any(h.is_demo for h in hosts)
    )

    host_results: list[dict[str, Any]] = []
    succeeded = 0
    changed_count = 0
    failed = 0

    if use_real_subprocess and ansible_bin:
        with tempfile.TemporaryDirectory(prefix="aaiop_ansible_") as tmpdir:
            inv_path = os.path.join(tmpdir, "inventory.ini")
            pb_path = os.path.join(tmpdir, "playbook.yml")
            with open(inv_path, "w", encoding="utf-8") as f:
                f.write(inventory_ini)
            with open(pb_path, "w", encoding="utf-8") as f:
                f.write(playbook_yaml)
            cmd = [ansible_bin, "-i", inv_path, pb_path, "-f", str(forks)]
            if execution_mode == "dry_run":
                cmd.extend(["--check", "--diff"])
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
            ok_flag = proc.returncode == 0
            for h in hosts:
                plans = [resolve_os_install_plan(h, tid, custom_tool=custom_tool) for tid in tool_ids]
                if ok_flag:
                    succeeded += 1
                    changed_count += 1
                    if execution_mode != "dry_run":
                        merged = list(dict.fromkeys([*(h.installed_tools or []), *[p["tool_id"] for p in plans]]))
                        h.installed_tools = merged
                else:
                    failed += 1
                host_results.append(
                    {
                        "host_id": str(h.id),
                        "hostname": h.hostname,
                        "ip_address": h.ip_address,
                        "os_family": h.os_family,
                        "os_label": f"{h.os_distribution} {h.os_version}",
                        "protocol": h.connection_protocol,
                        "status": "changed" if ok_flag else "failed",
                        "packages_resolved": plans,
                        "duration_ms": round((time.monotonic() - t0) * 1000 / max(1, len(hosts))),
                        "stdout_lines": (proc.stdout + "\n" + proc.stderr).splitlines()[:60],
                    }
                )
    else:
        for h in hosts:
            plans = [resolve_os_install_plan(h, tid, custom_tool=custom_tool) for tid in tool_ids]
            existing = set(h.installed_tools or [])
            if h.status != "online":
                failed += 1
                host_results.append(
                    {
                        "host_id": str(h.id),
                        "hostname": h.hostname,
                        "ip_address": h.ip_address,
                        "os_family": h.os_family,
                        "os_label": f"{h.os_distribution} {h.os_version}",
                        "protocol": h.connection_protocol,
                        "status": "unreachable",
                        "packages_resolved": plans,
                        "duration_ms": 420,
                        "stdout_lines": [
                            f"fatal: [{h.hostname}]: UNREACHABLE! => VM powerState={h.status} ({h.connection_protocol.upper()} port {h.port} unreachable)",
                        ],
                    }
                )
                continue

            new_tools = [p for p in plans if p["tool_id"] not in existing]
            is_changed = len(new_tools) > 0
            succeeded += 1
            if is_changed:
                changed_count += 1
                if execution_mode != "dry_run":
                    h.installed_tools = list(dict.fromkeys([*(h.installed_tools or []), *[p["tool_id"] for p in plans]]))

            trace: list[str] = [
                f"TASK [Gathering Facts] ***",
                f"ok: [{h.hostname}] => os_family={h.os_family} distribution='{h.os_distribution}' version='{h.os_version}' transport={h.connection_protocol.upper()}",
            ]
            for p in plans:
                already = p["tool_id"] in existing
                state_word = "ok" if already else ("changed (check-mode)" if execution_mode == "dry_run" else "changed")
                trace.append(
                    f"TASK [Install {p['tool_name']} via {p['package_manager']}] ***"
                )
                trace.append(
                    f"{state_word}: [{h.hostname}] => pkg='{p['package']}' repo='{p['repository']}' version='{p['version']}'"
                )
                if p.get("service"):
                    trace.append(f"ok: [{h.hostname}] => service '{p['service']}' active & enabled")

            trace.append(
                f"PLAY RECAP [{h.hostname}] : ok={1 + len(plans)} changed={len(new_tools)} unreachable=0 failed=0"
            )
            host_results.append(
                {
                    "host_id": str(h.id),
                    "hostname": h.hostname,
                    "ip_address": h.ip_address,
                    "os_family": h.os_family,
                    "os_label": f"{h.os_distribution} {h.os_version}",
                    "protocol": h.connection_protocol,
                    "status": "changed" if is_changed else "ok",
                    "packages_resolved": plans,
                    "duration_ms": 680 if is_changed else 240,
                    "stdout_lines": trace,
                }
            )

    duration_secs = round(max(0.45, time.monotonic() - t0 + 0.65), 2)
    job = AnsibleExecutionJob(
        tenant_id=tenant_id,
        job_name=job_name,
        tool_ids=tool_ids,
        target_host_ids=[str(h.id) for h in hosts],
        execution_mode=execution_mode,
        forks=forks,
        serial_batch=serial_batch,
        inventory_ini=inventory_ini,
        playbook_yaml=playbook_yaml,
        status="completed_with_warnings" if failed > 0 and succeeded > 0 else ("failed" if failed > 0 and succeeded == 0 else "completed"),
        total_hosts=len(hosts),
        succeeded_hosts=succeeded,
        changed_hosts=changed_count,
        failed_hosts=failed,
        duration_seconds=duration_secs,
        host_results=host_results,
        triggered_by=triggered_by,
        started_at=started_at,
        completed_at=datetime.now(timezone.utc),
        is_demo=any(h.is_demo for h in hosts),
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job
