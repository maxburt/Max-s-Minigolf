# Saves the game, then puts it online at https://maxburt.github.io/Max-s-Minigolf/
# .\publish.ps1 "Make hole 3 longer"
param([string]$Message)
$asked = -not $Message
if ($asked) { $Message = Read-Host 'What did you change?' }
if (-not $Message) { $Message = 'Update the game' }
try {
  # Mark the page's links with a code for the files' contents, so browsers never mix old files with new.
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $files = @(Join-Path $PSScriptRoot 'style.css') + (Get-ChildItem (Join-Path $PSScriptRoot 'js') -Filter *.js | Sort-Object Name).FullName
  $all = [Text.Encoding]::UTF8.GetBytes((($files | ForEach-Object { (Get-FileHash $_).Hash }) -join ''))
  $code = [BitConverter]::ToString([Security.Cryptography.SHA1]::Create().ComputeHash($all)).Replace('-', '').Substring(0, 8).ToLower()
  $index = Join-Path $PSScriptRoot 'index.html'
  $page = [IO.File]::ReadAllText($index, $utf8)
  $marked = [regex]::Replace($page, '((?:src|href)="(?:js/[^"?]+|style\.css))(?:\?v=\w+)?"', "`$1?v=$code`"")
  if ($marked -ne $page) { [IO.File]::WriteAllText($index, $marked, $utf8) }

  & (Join-Path $PSScriptRoot 'make-share-file.ps1')
  & (Join-Path $PSScriptRoot 'save.ps1') $Message
  git -C $PSScriptRoot pull -q --rebase
  if ($LASTEXITCODE -ne 0) { throw 'GitHub has changes that could not be combined with yours. Nothing was put online.' }
  git -C $PSScriptRoot push -q origin main
  if ($LASTEXITCODE -ne 0) { throw 'GitHub did not accept the update.' }
  'Online in a minute or two: https://maxburt.github.io/Max-s-Minigolf/'
} catch {
  if (-not $asked) { throw }
  "$_"
}
if ($asked) { Read-Host 'Press Enter to close' | Out-Null }
