$ErrorActionPreference = 'Stop'
if (!$env:JAVA_HOME -or !(Test-Path "$env:JAVA_HOME\bin\javac.exe")) { throw 'Set JAVA_HOME to a JDK 17 installation.' }
if (!$env:ANDROID_HOME) { throw 'Set ANDROID_HOME to the Android SDK directory.' }
foreach ($file in 'platforms\android-35\android.jar','build-tools\35.0.0\apksigner.bat','build-tools\35.0.0\aapt.exe') {
    if (!(Test-Path (Join-Path $env:ANDROID_HOME $file))) { throw "Missing Android SDK component $file" }
}
Push-Location $PSScriptRoot
try {
    if (!((gradle.bat --version) -match '^Gradle 8\.9$')) { throw 'Use Gradle 8.9.' }
    gradle.bat --no-daemon --max-workers=2 :app:assembleDebug
    if ($LASTEXITCODE) { throw 'Android compilation failed.' }
    $apk = 'app\build\outputs\apk\debug\app-debug.apk'
    & "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --verbose $apk
    if ($LASTEXITCODE) { throw 'APK signature verification failed.' }
    $description = & "$env:ANDROID_HOME\build-tools\35.0.0\aapt.exe" dump badging $apk
    if ($LASTEXITCODE -or !($description -match "package: name='hub.phone' versionCode='754' versionName='0.75.1'")) { throw 'Unexpected Android package identity.' }
    $folder=New-Item -ItemType Directory -Force ..\release\0.75.1
    $destination=Join-Path $folder.FullName 'LocalAIHub-Companion-0.75.1-debug.apk'
    Copy-Item -LiteralPath $apk -Destination $destination
    Get-FileHash -LiteralPath $destination
} finally { Pop-Location }
