# Starts the read-only HID controller reader used by the controller viewer (server.mjs launches this).
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'HidReader.cs')
[ScHidReader]::Run()
