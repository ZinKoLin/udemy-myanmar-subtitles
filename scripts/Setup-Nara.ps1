$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = (& py -3.12 -c 'import sys; print(sys.executable)').Trim()
if (-not $python -or -not (Test-Path -LiteralPath $python)) { throw 'Python 3.12 လိုအပ်ပါသည်။ python.org မှ Python 3.12 болон Python Launcher суулгана уу.' }
$runtime = Join-Path $root 'nara-runtime'
$model = Join-Path $runtime 'models\nara-mini-v1'
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
& $python -m pip install --disable-pip-version-check huggingface_hub onnxruntime misaki==0.9.4 phonemizer-fork==3.3.2 espeakng-loader==0.2.4
if ($LASTEXITCODE -ne 0) { throw 'Nara Python package суусангүй. Интернэтээ шалгаад Setup-Nara.bat дахин ажиллуулна уу.' }
& $python (Join-Path $PSScriptRoot 'install_nara_model.py') --target $model
if ($LASTEXITCODE -ne 0) { throw 'Nara model таталт амжилтгүй. Интернэтээ шалгаад Setup-Nara.bat дахин ажиллуулна уу.' }
Write-Host 'Nara model бэлэн. Одоо Start-Nara.bat нээгээд extension popup-оос Connect Nara дарна уу.' -ForegroundColor Green
