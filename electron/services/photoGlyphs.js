const {runCommand}=require('./commandService');
const script=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore
$family=[Windows.Media.Fonts]::SystemFontFamilies | Where-Object {$_.Source -eq $env:HUB_GLYPH_FONT} | Select-Object -First 1
$missing=!$family
if(!$family){$family=[Windows.Media.FontFamily]::new('Segoe UI')}
$type=[Windows.Media.Typeface]::new($family,[Windows.FontStyles]::Normal,[Windows.FontWeights]::Normal,[Windows.FontStretches]::Normal)
$glyph=$null
if(!$type.TryGetGlyphTypeface([ref]$glyph)){throw 'Cannot read this font.'}
$codes=@($glyph.CharacterToGlyphMap.Keys | Where-Object {$_ -ge 32 -and ($_ -lt 127 -or $_ -gt 159)} | Sort-Object)
@{missing=$missing;total=$codes.Length;codes=@($codes | Select-Object -Skip ([int]$env:HUB_GLYPH_SKIP) -First 96)} | ConvertTo-Json -Compress
`;
async function glyphs({font,offset=0}){
  if(typeof font!=='string'||!/^[\p{L}\p{N} ._-]{1,80}$/u.test(font)||!Number.isInteger(offset)||offset<0||offset>1114111)
    throw Error('Choose a local font and a valid page.');
  const {stdout}=await runCommand('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {env:{HUB_GLYPH_FONT:font,HUB_GLYPH_SKIP:String(offset)},timeoutMs:30000,errorMessage:'Could not read the glyphs. Choose a regular installed Windows font.'});
  return JSON.parse(stdout);
}
module.exports={glyphs};
