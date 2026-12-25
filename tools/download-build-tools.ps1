$ErrorActionPreference = 'Stop'
$root = Join-Path (Split-Path $PSScriptRoot -Parent) '.local/build-tools'
New-Item -ItemType Directory -Force -Path $root | Out-Null
function Get-VerifiedArchive($Url, $Name, $Sha256) {
    $file = Join-Path $root $Name
    if (!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Sha256) {
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $file
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Sha256) { throw "Checksum mismatch: $Name" }
    return $file
}
$jdkInfo = Invoke-RestMethod 'https://api.adoptium.net/v3/assets/latest/17/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'
$jdk = $jdkInfo[0].binary.package
$jdkArchive = Get-VerifiedArchive $jdk.link 'jdk.zip' $jdk.checksum
$gradleArchive = Get-VerifiedArchive 'https://services.gradle.org/distributions/gradle-8.11.1-bin.zip' 'gradle.zip' 'f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6'
$androidArchive = Get-VerifiedArchive 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip' 'android-tools.zip' '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
foreach ($entry in @(@($jdkArchive,'jdk'),@($gradleArchive,'gradle'),@($androidArchive,'android-cli'))) {
    $destination = Join-Path $root $entry[1]
    if (!(Test-Path -LiteralPath $destination)) { Expand-Archive -LiteralPath $entry[0] -DestinationPath $destination }
}
Write-Output "Build tools downloaded to $root"
