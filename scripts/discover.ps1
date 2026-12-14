$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

$version = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
"Kernel: $([Environment]::OSVersion.VersionString)"
"Architecture: $([Runtime.InteropServices.RuntimeInformation]::OSArchitecture)"
"Registry designation: $($version.ProductName), $($version.DisplayVersion), build $($version.CurrentBuild)"
"PowerShell: $($PSVersionTable.PSVersion)"
foreach ($name in 'qcc','q++','mkqnximage','qemu-system-x86_64','qemu-system-aarch64','vmware','vmrun','VBoxManage','wsl','docker','ssh','scp','python','make','clang','gcc') {
    $available = [bool](Get-Command $name -ErrorAction SilentlyContinue)
    "Command ${name}: $available"
}
foreach ($name in 'QNX_HOST','QNX_TARGET','QNX_CONFIGURATION','QCC_CONF_PATH') {
    $present = [bool][Environment]::GetEnvironmentVariable($name)
    "Environment variable name ${name}: present=$present"
}
foreach ($name in 'vmcompute','vmms','HvHost','WslService','LxssManager') {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if ($service) { "Service ${name}: $($service.Status)" }
    else { "Service ${name}: unavailable to query" }
}
$locations = @('C:\', 'J:\', $env:USERPROFILE, $env:LOCALAPPDATA,
    $env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs'))
$matches = $locations | ForEach-Object {
    Get-ChildItem -Directory -Force -LiteralPath $_ -ErrorAction SilentlyContinue |
        Where-Object Name -Match 'qnx|qemu|vmware|virtualbox'
}
"Recognizable top-level SDK or hypervisor directory matches: $(@($matches | Where-Object { $_ }).Count)"
$uninstallKeys = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')
$installed = @(Get-ItemProperty $uninstallKeys -ErrorAction SilentlyContinue |
    Where-Object DisplayName -Match 'QNX|QEMU|VMware|VirtualBox' | Select-Object -ExpandProperty DisplayName)
if ($installed) { "Matching package names: $($installed -join ', ')" }
else { "Matching package names: none visible" }
try {
    $system = Get-CimInstance Win32_ComputerSystem -ErrorAction Stop
    "CIM HypervisorPresent: $($system.HypervisorPresent)"
} catch {
    "CIM hypervisor probe: $($_.Exception.Message.Trim())"
}
wsl --list --verbose 2>&1 | ForEach-Object { $_.ToString().Replace([string][char]0, '') } |
    Where-Object { $_.Trim() } | Select-Object -First 3
"WSL list exit: $LASTEXITCODE"
docker info --format '{{.ServerVersion}}' 2>&1 | ForEach-Object {
    if ($_.ToString() -match 'permission denied|access is denied') { 'Docker probe: access denied' }
}
"Docker server probe exit: $LASTEXITCODE"
python --version
python -c "import importlib.metadata; print('jsonschema ' + importlib.metadata.version('jsonschema'))"
"QNX SDK/license verification: BLOCKED pending visible SDK installation and operator entitlement verification"
"QNX native execution: BLOCKED pending verified compiler and reachable QNX 8.0 target"
