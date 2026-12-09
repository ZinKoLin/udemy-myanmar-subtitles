param([string]$RecapRoot = (Join-Path (Split-Path -Parent $PSScriptRoot) 'nara-runtime'))
$ErrorActionPreference = 'Stop'
$bridgeScript = Join-Path $PSScriptRoot 'nara_bridge.py'
if (-not (Test-Path -LiteralPath (Join-Path $RecapRoot 'models\nara-mini-v1\synthesize.py'))) { throw 'Nara model မတွေ့ပါ။ Setup-Nara.bat ကို အရင်ဖွင့်ပါ။' }
try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8766/health' -TimeoutSec 2 } catch { $health = $null }
if ($health) {
    if ($health.service -eq 'udemy-nara' -and $health.ok) { Write-Output 'Nara အသင့်ဖြစ်ပြီးသားပါ။'; exit 0 }
    throw 'Port 8766 ကို အခြား app က သုံးနေပါသည်။'
}
$naraPython = (& py -3.12 -c 'import sys; print(sys.executable)').Trim()
if (-not $naraPython -or -not (Test-Path -LiteralPath $naraPython)) { throw 'Python 3.12 မတွေ့ပါ။' }
$naraArgs = '"' + $bridgeScript + '" --recap-root "' + $RecapRoot + '"'
$naraProcess = Start-Process -FilePath $naraPython -ArgumentList $naraArgs -WindowStyle Hidden -PassThru
for ($naraAttempt = 0; $naraAttempt -lt 12; $naraAttempt++) {
    Start-Sleep -Milliseconds 500
    try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8766/health' -TimeoutSec 1 } catch { $health = $null }
    if ($health.service -eq 'udemy-nara' -and $health.ok) {
        Write-Output 'Nara အသင့်ဖြစ်ပါပြီ။ Extension popup မှာ Connect Nara ကို နှိပ်ပါ။'; exit 0
    }
    if ($naraProcess.HasExited) { break }
}
throw 'Nara helper စတင်မရပါ။ Python 3.12 နှင့် model path ကို စစ်ပါ။'
