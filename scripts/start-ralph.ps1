param([ValidateRange(1,10)][int]$Iterations=1, [switch]$Check, [ValidateSet("codex","claude")][string]$Tool="codex")
$ErrorActionPreference = "Stop"
$env:PSModulePath = "$PSHOME\Modules;$env:PSModulePath"
Set-Location (Split-Path $PSScriptRoot)
$git = (Get-Command git.exe).Source
$bash = Join-Path (Split-Path (Split-Path $git)) 'bin\bash.exe'
if (!(Test-Path $bash)) { throw 'Git for Windows Bash not found' }
$env:CLAUDE_CODE_GIT_BASH_PATH=$bash
$env:PATH="$(Get-Location)\.local\bin;$env:PATH"
$jq = '.local/bin/jq.exe'
if (!(Test-Path $jq) -or (Get-FileHash $jq).Hash -ne '23CB60A1354EED6BCC8D9B9735E8C7B388CD1FDCB75726B93BC299EF22DD9334') { throw 'Install and verify jq 1.8.1 as described in README.md' }
if ($Tool -eq "claude") {
$plugin = (claude.exe plugin list --json | ConvertFrom-Json) | Where-Object { $_.id -eq 'superpowers@superpowers-marketplace' -and $_.enabled }
if (!$plugin) { throw 'Superpowers disabled or not installed' }
Write-Output "Superpowers $($plugin.version)"
} else {
  Get-Command codex.exe -ErrorAction Stop | Out-Null
  foreach ($skill in "test-driven-development","verification-before-completion") {
    if (!(Test-Path ".agents/skills/superpowers/$skill/SKILL.md")) { throw "Missing $skill" }
  }
  Write-Output 'Codex + project Superpowers 7.1.0'
}
& $bash -n scripts/ralph/ralph.sh
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& $bash -c 'jq --version && node scripts/ralph/guard.mjs before'
if ($LASTEXITCODE -or $Check) { exit $LASTEXITCODE }
& $bash scripts/ralph/ralph.sh --tool $Tool $Iterations
exit $LASTEXITCODE
