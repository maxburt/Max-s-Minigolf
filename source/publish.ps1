# Puts the current game and its source online at https://maxburt.github.io/Max-s-Minigolf/
# The web folder is a copy of the GitHub repository: the packed game, which the page
# uses, and the separate files it is made from, in source. Edit the files here, not there.
# To describe a change in the history: .\publish.ps1 "Make hole 3 longer"
param([string]$Message = 'Update the game')
$ErrorActionPreference = 'Stop'
$web = Join-Path $PSScriptRoot 'web'
$source = Join-Path $web 'source'
& (Join-Path $PSScriptRoot 'make-share-file.ps1')
Copy-Item (Join-Path $PSScriptRoot "Max's Minigolf.html") (Join-Path $web 'index.html') -Force

# Copy the source afresh, so files deleted here are deleted there too. Only these go online.
if (Test-Path $source) { Remove-Item $source -Recurse -Force }
New-Item -ItemType Directory (Join-Path $source 'js') | Out-Null
foreach ($name in 'index.html', 'style.css', 'tests.html', 'README.md', 'make-share-file.ps1', 'publish.ps1') {
  Copy-Item (Join-Path $PSScriptRoot $name) $source
}
Copy-Item (Join-Path $PSScriptRoot 'js\*.js') (Join-Path $source 'js')

git -C $web add -A index.html README.md source
git -C $web diff --cached --quiet
if ($LASTEXITCODE -eq 0) { 'Nothing has changed since the last time.'; return }
git -C $web commit -q -m $Message
if ($LASTEXITCODE -ne 0) { throw 'Could not save the update.' }
git -C $web push -q -u origin main
if ($LASTEXITCODE -ne 0) { throw 'GitHub did not accept the update.' }
'Online in a minute or two: https://maxburt.github.io/Max-s-Minigolf/'
