# Only the signing job runs this script, on a disposable Windows runner.
$ErrorActionPreference = 'Stop'
if (!$env:PFX_B64 -or !$env:PFX_PASSWORD -or !$env:TSA) {
    throw 'Missing Windows signing configuration'
}
$pfx = Join-Path $env:RUNNER_TEMP 'onebridge.pfx'
$config = Join-Path $env:RUNNER_TEMP 'bundle.json'
try {
    [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:PFX_B64))
    $password = ConvertTo-SecureString -String $env:PFX_PASSWORD -AsPlainText -Force
    $cert = Import-PfxCertificate -FilePath $pfx -CertStoreLocation Cert:\CurrentUser\My -Password $password
    if (!$cert.HasPrivateKey) { throw 'Missing code signing private key' }
    $thumb = $cert.Thumbprint
    Remove-Item -LiteralPath $pfx -Force
    Remove-Item Env:PFX_B64
    Remove-Item Env:PFX_PASSWORD

    $cfg = @{bundle = @{windows = @{
        certificateThumbprint = $thumb
        digestAlgorithm = 'sha256'
        timestampUrl = $env:TSA
        tsp = $true
    }}}
    if ($env:UPDATER -eq 'true') {
        if (!$env:TAURI_SIGNING_PRIVATE_KEY -or !$env:ONEBRIDGE_UPDATER_PUBLIC_KEY) {
            throw 'Missing configured updater key pair'
        }
        $cfg.bundle.createUpdaterArtifacts = $true
        $cfg.plugins = @{updater = @{pubkey = $env:ONEBRIDGE_UPDATER_PUBLIC_KEY}}
    }
    $cfg | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 $config
    pnpm tauri bundle --ci --bundles 'msi,nsis' --config $config
    if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed' }
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue

    function Assert-InstallerSignature($file) {
        $sig = Get-AuthenticodeSignature -LiteralPath $file.FullName
        if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne $thumb -or !$sig.TimeStamperCertificate) {
            throw "Invalid Authenticode signature or timestamp on $($file.Name)"
        }
    }
    $msi = @(Get-ChildItem src-tauri/target/release/bundle/msi/*.msi -File)
    $exe = @(Get-ChildItem src-tauri/target/release/bundle/nsis/*.exe -File)
    if ($msi.Count -ne 1 -or $exe.Count -ne 1) { throw 'Expected one MSI and one NSIS installer' }
    Assert-InstallerSignature $msi[0]
    Assert-InstallerSignature $exe[0]

    # Tauri restores the unsigned build output after patching each installer.
    # Inspect the actual application inside the verified MSI.
    $image = Join-Path $env:RUNNER_TEMP 'OneBridge MSI image'
    $extract = Start-Process msiexec.exe -Wait -PassThru -ArgumentList "/a `"$($msi[0].FullName)`" /qn TARGETDIR=`"$image`""
    if ($extract.ExitCode -ne 0) { throw 'MSI extraction failed' }
    $payload = @(Get-ChildItem -LiteralPath $image -Recurse -Filter onebridge.exe -File)
    if ($payload.Count -ne 1) { throw 'Expected one application in the MSI' }
    Assert-InstallerSignature $payload[0]
} finally {
    Remove-Item -LiteralPath $pfx, $config -Force -ErrorAction SilentlyContinue
    if ($thumb) { Remove-Item -LiteralPath "Cert:\CurrentUser\My\$thumb" -DeleteKey -Force }
}
