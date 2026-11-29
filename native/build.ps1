$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET'
$candidates = @(
    (Join-Path $framework 'Framework64/v4.0.30319/csc.exe')
    (Join-Path $framework 'Framework/v4.0.30319/csc.exe')
)
$compiler = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (!$compiler) {
    throw 'The Windows .NET Framework C# compiler was unavailable.'
}
$bin = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force -Path $bin | Out-Null
$source = Join-Path $PSScriptRoot 'PracticeLoopback.cs'
$binary = Join-Path $bin 'WaibaoAudioCapture.exe'
& $compiler /nologo /target:exe /platform:anycpu /optimize+ /warnaserror+ "/out:$binary" $source
if ($LASTEXITCODE -ne 0) {
    throw "C# compilation failed with code $LASTEXITCODE."
}
Get-Item -LiteralPath $binary
