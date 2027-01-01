# Makes a save point of the game's files, on this PC only. publish.ps1 puts it online.
# .\save.ps1 "Make hole 3 longer"
param([string]$Message)
$asked = -not $Message
if ($asked) { $Message = Read-Host 'What did you change?' }
if (-not $Message) { $Message = 'Update the game' }

# Only the game's own files, because everything saved becomes public when it is published.
git -C $PSScriptRoot add -u
git -C $PSScriptRoot add -- .gitignore index.html style.css tests.html README.md *.ps1 js
git -C $PSScriptRoot diff --cached --quiet
if ($LASTEXITCODE -eq 0) { 'Nothing new to save.' }
else {
  git -C $PSScriptRoot commit -q -m $Message
  if ($LASTEXITCODE -eq 0) { "Saved: $Message" } else { 'Could not save. The reason is above.' }
}
if ($asked) { Read-Host 'Press Enter to close' | Out-Null }
