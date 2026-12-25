$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
$root = Join-Path $project '.local/build-tools'
$env:JAVA_HOME = (Get-ChildItem (Join-Path $root 'jdk') -Directory | Select-Object -First 1).FullName
$env:ANDROID_HOME = Join-Path $root 'sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:GRADLE_USER_HOME = Join-Path $root 'gradle-cache'
$gradle = Join-Path $root 'gradle/gradle-8.11.1/bin/gradle.bat'
Push-Location (Join-Path $project 'android')
try {
    & $gradle --no-daemon :app:assembleDebug
    if ($LASTEXITCODE -ne 0) { throw "Gradle failed with exit code $LASTEXITCODE" }
    Write-Output "APK: $(Join-Path $project 'android/app/build/outputs/apk/debug/app-debug.apk')"
} finally { Pop-Location }
