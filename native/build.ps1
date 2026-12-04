# Compila el APK de Cuánto con el JDK de Android Studio, el SDK y el Gradle
# que vive en .tools/. Evita tener que configurar variables de entorno a mano.
#
#   .\build.ps1            -> APK de depuración
#   .\build.ps1 -Release   -> APK de release (sin firmar)
#   .\build.ps1 -Run       -> compila, instala y abre en el teléfono

param(
  [switch]$Release,
  [switch]$Run
)

$ErrorActionPreference = "Stop"
$here = $PSScriptRoot
$root = Split-Path -Parent $here

# --- JDK ---
# Ojo: el JBR que trae Android Studio hoy es Java 25, y Gradle 8.14.2 (el que
# exige cordova-android 15) solo llega hasta Java 24. Por eso el proyecto trae
# su propio JDK 21 en .tools/jdk-21 y ese manda.
$localJdk = Join-Path $root ".tools\jdk-21"
$jbr = "C:\Program Files\Android\Android Studio\jbr"

if (Test-Path (Join-Path $localJdk "bin\javac.exe")) {
  $env:JAVA_HOME = $localJdk
} elseif (Test-Path $jbr) {
  $env:JAVA_HOME = $jbr
} elseif (-not $env:JAVA_HOME) {
  Write-Host "No encuentro un JDK. Corre:  node ..\tools\get-jdk.mjs" -ForegroundColor Red
  exit 1
}

$javaExe = Join-Path $env:JAVA_HOME "bin\java.exe"
if (Test-Path $javaExe) {
  # `java -version` escribe en stderr: con ErrorActionPreference=Stop eso mata el
  # script. Se relaja solo para esta lectura.
  $eap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $jv = (& $javaExe -version 2>&1 | Select-Object -First 1) -replace '.*"([^"]+)".*', '$1'
  $ErrorActionPreference = $eap
  $major = [int]($jv -split '\.')[0]
  if ($major -gt 24) {
    Write-Host "  Aviso: el JDK es Java $jv y Gradle 8.14.2 no soporta más de 24." -ForegroundColor Yellow
    Write-Host "  Corre:  node ..\tools\get-jdk.mjs" -ForegroundColor Yellow
  }
}

# --- SDK de Android ---
$sdk = Join-Path $env:LOCALAPPDATA "Android\sdk"
if (Test-Path $sdk) {
  $env:ANDROID_HOME = $sdk
  $env:ANDROID_SDK_ROOT = $sdk
} elseif (-not $env:ANDROID_HOME) {
  Write-Host "No encuentro el SDK de Android." -ForegroundColor Red
  exit 1
}

# --- Gradle 8.14.2 (el que pide cordova-android 15) ---
$gradleBin = Join-Path $root ".tools\gradle-8.14.2\bin"
if (Test-Path $gradleBin) {
  $env:PATH = "$gradleBin;$env:PATH"
} else {
  Write-Host "Falta Gradle. Corre primero:  node ..\tools\get-gradle.mjs" -ForegroundColor Yellow
  exit 1
}

# Home propio de Gradle en el proyecto: no dependemos del ~/.gradle de cada PC
# (en algunas tiene la librería nativa corrupta y Gradle no arranca).
$gradleHome = Join-Path $root ".tools\gradle-home"
if (-not (Test-Path $gradleHome)) { New-Item -ItemType Directory -Force -Path $gradleHome | Out-Null }
$env:GRADLE_USER_HOME = $gradleHome

Write-Host ""
Write-Host "  JAVA_HOME    $env:JAVA_HOME"
Write-Host "  ANDROID_HOME $env:ANDROID_HOME"
Write-Host "  Gradle       $gradleBin"
Write-Host ""

# --- Aviso temprano si falta la plataforma 36 ---
$plat = Join-Path $env:ANDROID_HOME "platforms\android-36"
if (-not (Test-Path $plat)) {
  Write-Host "  Aviso: no veo platforms\android-36 en el SDK." -ForegroundColor Yellow
  Write-Host "  Android Studio -> SDK Manager -> Android 16 (API 36)." -ForegroundColor Yellow
  Write-Host "  Gradle intentará bajarlo solo; si falla, instálalo ahí." -ForegroundColor Yellow
  Write-Host ""
}

Push-Location $here
try {
  node ..\tools\build-www.mjs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  $target = if ($Release) { "android" } else { "android" }
  $cmd = if ($Run) { "cordova run $target" } else { "cordova build $target" }
  if ($Release) { $cmd += " --release" }

  Write-Host "  -> npx $cmd" -ForegroundColor Cyan
  npx $cmd.Split(" ")
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}

$apk = Join-Path $here "platforms\android\app\build\outputs\apk"
if (Test-Path $apk) {
  Write-Host ""
  Write-Host "  APK generado:" -ForegroundColor Green
  Get-ChildItem $apk -Recurse -Filter "*.apk" | ForEach-Object {
    Write-Host "   $($_.FullName)  ($([math]::Round($_.Length/1MB,1)) MB)"
  }
}
