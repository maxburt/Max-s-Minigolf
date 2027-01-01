# Packs the whole game into one file to send to friends. Run it again after any
# change to the game: friends need the same version as the host to join.
$here = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding $false
function Read-Part($name) { [IO.File]::ReadAllText((Join-Path $here $name), $utf8) }

$page = Read-Part 'index.html'
$css = [regex]::Match($page, '<link rel="stylesheet" href="style\.css[^"]*">').Value
$page = $page.Replace($css, "<style>`n" + (Read-Part 'style.css') + '</style>')
foreach ($m in [regex]::Matches($page, '<script src="(js/[^"?]+)[^"]*"></script>')) {
  $page = $page.Replace($m.Value, "<script>`n" + (Read-Part $m.Groups[1].Value) + '</script>')
}
$out = Join-Path $here "Max's Minigolf.html"
[IO.File]::WriteAllText($out, $page, $utf8)
"Made $out"
