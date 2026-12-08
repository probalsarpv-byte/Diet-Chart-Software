$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$logDir = Join-Path $root 'validation_logs/R20_1'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$tests = @(
  @{ Name='TypeScript'; File='01_typescript.log'; Exe='npx.cmd'; Args=@('--no-install','tsc','--noEmit') },
  @{ Name='Consolidated regression'; File='02_consolidated.log'; Exe='npm.cmd'; Args=@('run','test:consolidated') },
  @{ Name='R18 precision'; File='03_r18.log'; Exe='npm.cmd'; Args=@('run','test:r18') },
  @{ Name='R18 multidisease'; File='04_r18_multidisease.log'; Exe='npm.cmd'; Args=@('run','test:r18:multidisease') },
  @{ Name='R18.1 food database'; File='05_r181.log'; Exe='npm.cmd'; Args=@('run','test:r181') },
  @{ Name='R19-R20 unit'; File='06_r1920.log'; Exe='npm.cmd'; Args=@('run','test:r1920') },
  @{ Name='R8 browser'; File='07_r8_browser.log'; Exe='npm.cmd'; Args=@('run','test:r8:browser') },
  @{ Name='R9 unit'; File='08_r9_unit.log'; Exe='npm.cmd'; Args=@('run','test:r9') },
  @{ Name='R9 browser'; File='09_r9_browser.log'; Exe='npm.cmd'; Args=@('run','test:r9:browser') },
  @{ Name='R16 safety unit'; File='10_r16_unit.log'; Exe='npm.cmd'; Args=@('run','test:r16') },
  @{ Name='R16 stress'; File='11_r16_stress.log'; Exe='npm.cmd'; Args=@('run','test:r16:stress') },
  @{ Name='R16 browser'; File='12_r16_browser.log'; Exe='npm.cmd'; Args=@('run','test:r16:browser') },
  @{ Name='R19-R20 browser'; File='13_r1920_browser.log'; Exe='npm.cmd'; Args=@('run','test:r1920:browser') },
  @{ Name='Food data transaction validation'; File='14_food_data.log'; Exe='python'; Args=@('scripts/food-data/validate_food_database.py') },
  @{ Name='Production build'; File='15_build.log'; Exe='npm.cmd'; Args=@('run','build') }
)
$results = @()
foreach ($test in $tests) {
  Write-Host ('=' * 80)
  Write-Host ('RUNNING: ' + $test.Name)
  Write-Host ('=' * 80)
  $log = Join-Path $logDir $test.File
  $sw = [Diagnostics.Stopwatch]::StartNew()
  & $test.Exe @($test.Args) 2>&1 | Tee-Object -FilePath $log
  $exitCode = $LASTEXITCODE
  $sw.Stop()
  $status = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
  $results += [pscustomobject]@{ Name=$test.Name; Status=$status; ExitCode=$exitCode; DurationSeconds=[Math]::Round($sw.Elapsed.TotalSeconds,2); Log=$test.File }
  Write-Host ('RESULT: ' + $status + ' EXIT=' + $exitCode + ' DURATION=' + ([Math]::Round($sw.Elapsed.TotalSeconds,2)) + 's')
}
$summary = Join-Path $logDir 'SUMMARY.txt'
Remove-Item $summary -ErrorAction SilentlyContinue
$failures = 0
foreach ($r in $results) { $line = '{0,-34} {1,-4} exit={2,-4} duration={3}s log={4}' -f $r.Name,$r.Status,$r.ExitCode,$r.DurationSeconds,$r.Log; Add-Content $summary $line; if ($r.Status -ne 'PASS') { $failures++ } }
Write-Host ('=' * 80)
Write-Host ('OVERALL: ' + $(if ($failures -eq 0) {'PASS'} else {'FAIL'}))
Get-Content $summary | Write-Host
if ($failures -gt 0) { exit 1 } else { exit 0 }
