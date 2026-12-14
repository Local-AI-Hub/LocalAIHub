$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$data = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:HUB_PAINT_INPUT | ConvertFrom-Json
$bitmap = [Drawing.Bitmap]::new([int]$data.width,[int]$data.height)
$g = [Drawing.Graphics]::FromImage($bitmap)
$g.SmoothingMode='AntiAlias'
$g.TextRenderingHint='AntiAliasGridFit'
foreach($s in $data.layers){
  $partial=$null -ne $s.opacity -and $s.opacity -lt 1
  if($s.opacity -eq 0 -and $null -ne $s.opacity){continue}
  if($partial){
    $dest=$g
    $layer=[Drawing.Bitmap]::new($bitmap.Width,$bitmap.Height)
    $g=[Drawing.Graphics]::FromImage($layer)
    $g.SmoothingMode='AntiAlias'
    $g.TextRenderingHint='AntiAliasGridFit'
  }
  $state=$g.Save()
  $cx=[single]$s.center[0]
  $cy=[single]$s.center[1]
  if($s.matrix){
    $m=[Drawing.Drawing2D.Matrix]::new([single]$s.matrix[0],[single]$s.matrix[1],[single]$s.matrix[2],[single]$s.matrix[3],[single]$s.matrix[4],[single]$s.matrix[5])
    $g.Transform=$m
    $m.Dispose()
  }else{
  $g.TranslateTransform($cx,$cy)
  $g.RotateTransform([single]$s.rotation)
  $g.ScaleTransform([single]$s.scale,[single]$s.scale)
  $g.TranslateTransform(-$cx,-$cy)
  }
  $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($s.color))
  if($s.shape -in @('image','rectangle','ellipse','path')){
    $a,$b=$s.pts
    $rect=[Drawing.RectangleF]::new([Math]::Min($a[0],$b[0]),[Math]::Min($a[1],$b[1]),[Math]::Abs($a[0]-$b[0]),[Math]::Abs($a[1]-$b[1]))
    if($s.shape -eq 'image'){
      $im=[Drawing.Image]::FromFile($s.filePath)
      try{$g.DrawImage($im,$rect)}finally{$im.Dispose()}
    }else{
      $outline=[Drawing.Drawing2D.GraphicsPath]::new()
      if($s.shape -eq 'path'){
        $vertices=[Drawing.PointF[]]@($s.route | ForEach-Object {[Drawing.PointF]::new([single]$_[0],[single]$_[1])})
        $outline.AddLines($vertices)
        if($s.path.closed){$outline.CloseFigure()}
      }elseif($s.shape -eq 'ellipse'){$outline.AddEllipse($rect)}else{$outline.AddRectangle($rect)}
      if($s.fill -and ($s.shape -ne 'path' -or $s.path.closed)){
        if($s.texture){
          $texture=[Drawing.Image]::FromFile($s.texture)
          $fill=[Drawing.TextureBrush]::new($texture,[Drawing.Drawing2D.WrapMode]::Clamp)
          $fill.TranslateTransform($rect.X,$rect.Y)
          $fill.ScaleTransform([single]($rect.Width/$texture.Width),[single]($rect.Height/$texture.Height))
        }else{$fill=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($s.fill))}
        $g.FillPath($fill,$outline)
        $fill.Dispose()
        if($s.texture){$texture.Dispose()}
      }
      if(!$s.noStroke){
        $pen=[Drawing.Pen]::new($brush,[single]($s.width*$data.width))
        if($s.dashed){$pen.DashStyle='Dash'}
        $g.DrawPath($pen,$outline)
        $pen.Dispose()
      }
      $outline.Dispose()
    }
  }elseif($s.shape -eq 'text'){
    if($s.textClip -and !$s.path){
      $box=$s.textClip
      $g.SetClip([Drawing.RectangleF]::new($box.x,$box.y,$box.width,$box.height))
    }
    $font=[Drawing.Font]::new([string]$s.font,[single]($s.fontSize*$data.width),[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
    if($font.Name -ne $s.font){
      $font.Dispose()
      $font=[Drawing.Font]::new('Segoe UI',[single]($s.fontSize*$data.width),[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
    }
    $format=[Drawing.StringFormat]::GenericTypographic.Clone()
    $lines=([string]$s.text).Replace("`r",'').Split("`n")
    $tracking=[single]$s.tracking
    $spacing=if($s.lineSpacing){[single]$s.lineSpacing}else{1.2}
    $format.FormatFlags=$format.FormatFlags -bor [Drawing.StringFormatFlags]::MeasureTrailingSpaces
    function Measure-Line([string]$text){
      if(!$text){return 0}
      return $g.MeasureString($text,$font,100000,$format).Width+[Math]::Max(0,$text.Length-1)*$tracking
    }
    if($s.path){
      $lines=@($lines -join ' ')
      $route=$s.route
      $routeLength=0.0
      $distances=[double[]]::new($route.Length)
      for($j=1;$j -lt $route.Length;$j++){
        $dx=$route[$j][0]-$route[$j-1][0]
        $dy=$route[$j][1]-$route[$j-1][1]
        $routeLength+=[Math]::Sqrt($dx*$dx+$dy*$dy)
        $distances[$j]=$routeLength
      }
      $pos=$routeLength*$s.path.offset
      $ascent=$font.Size*$font.FontFamily.GetCellAscent(0)/$font.FontFamily.GetEmHeight(0)
    }elseif($s.wrapWidth){
      $wrapped=[Collections.Generic.List[string]]::new()
      foreach($para in $lines){
        $line=''
        foreach($token in [regex]::Matches($para,'\S+\s*|^\s+')){
          if($line -and (Measure-Line ($line+$token.Value.TrimEnd())) -gt $s.wrapWidth){$wrapped.Add($line.TrimEnd());$line=''}
          foreach($ch in $token.Value.ToCharArray()){
            if($line -and ![char]::IsWhiteSpace($ch) -and (Measure-Line ($line+$ch)) -gt $s.wrapWidth){$wrapped.Add($line.TrimEnd());$line=''}
            $line+=$ch
          }
        }
        $wrapped.Add($line.TrimEnd())
      }
      $lines=$wrapped.ToArray()
    }
    $block=if($s.wrapWidth){$s.wrapWidth}else{($lines | ForEach-Object {Measure-Line $_} | Measure-Object -Maximum).Maximum}
    $glyphIndex=0
    for($i=0;$i -lt $lines.Length;$i++){
      $y=[single]($cy+$i*$font.Size*$spacing-$s.baseline)
      $x=$cx
      if($s.align -eq 'center'){$x+=($block-(Measure-Line $lines[$i]))/2}
      if($s.align -eq 'right'){$x+=$block-(Measure-Line $lines[$i])}
      $runs=if($tracking -or $s.path -or $s.kerning){[Globalization.StringInfo]::GetTextElementEnumerator($lines[$i])}else{@($lines[$i])}
      foreach($run in $runs){
      $kern=if($glyphIndex -lt $s.kerning.Length){[single]$s.kerning[$glyphIndex]}else{0}
      $glyphIndex++
      $x+=$kern
      if($s.path){
        $advance=Measure-Line ([string]$run)
        $pos+=$kern
        $mid=$pos+$advance/2
        $pos+=$advance+$tracking
        if($mid -lt 0 -or $mid -gt $routeLength){continue}
        $j=[Array]::BinarySearch($distances,[double]$mid)
        if($j -lt 0){$j=-$j-1}
        if($j -lt 1){$j=1}
        $length=$distances[$j]-$distances[$j-1]
        if($length -le 0){continue}
        $t=($mid-$distances[$j-1])/$length
        $dx=$route[$j][0]-$route[$j-1][0]
        $dy=$route[$j][1]-$route[$j-1][1]
        $beforeGlyph=$g.Save()
        $g.TranslateTransform([single]($route[$j-1][0]+$t*$dx),[single]($route[$j-1][1]+$t*$dy))
        $g.RotateTransform([single]([Math]::Atan2($dy,$dx)*180/[Math]::PI))
        $x=-$advance/2
        $y=-$ascent-$s.baseline
      }
      $radius=[Math]::Max(1,$font.Size*.045)
      if($s.shadow){
        $shadow=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($s.shadow))
        $g.DrawString([string]$run,$font,$shadow,[single]($x+2*$radius),[single]($y+2*$radius),$format)
        $shadow.Dispose()
      }
      if($s.outline){
        $glyph=[Drawing.Drawing2D.GraphicsPath]::new()
        $glyph.AddString([string]$run,$font.FontFamily,0,$font.Size,[Drawing.PointF]::new($x,$y),$format)
        $edge=[Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml($s.outline),[single](2*$radius))
        $g.DrawPath($edge,$glyph)
        $edge.Dispose()
        $glyph.Dispose()
      }
      $g.DrawString([string]$run,$font,$brush,[single]$x,$y,$format)
        if($s.path){$g.Restore($beforeGlyph)}else{$x+=(Measure-Line ([string]$run))+$tracking}
      }
    }
    $format.Dispose()
    $font.Dispose()
  }else{
    $pen=[Drawing.Pen]::new($brush,[single]($s.width*$data.width))
    if($s.dashed){$pen.DashStyle='Dash'}
    $pen.StartCap='Round'
    $pen.EndCap='Round'
    $pen.LineJoin='Round'
    $points=[Drawing.PointF[]]@($s.pts | ForEach-Object {[Drawing.PointF]::new([single]$_[0],[single]$_[1])})
    if($points.Count -gt 1){$g.DrawLines($pen,$points)}
    else{$r=$pen.Width/2;$g.FillEllipse($brush,[single]($cx-$r),[single]($cy-$r),$pen.Width,$pen.Width)}
    $pen.Dispose()
  }
  $brush.Dispose()
  $g.Restore($state)
  if($partial){
    $g.Dispose()
    $g=$dest
    $matrix=[Drawing.Imaging.ColorMatrix]::new()
    $matrix.Matrix33=[single]$s.opacity
    $attr=[Drawing.Imaging.ImageAttributes]::new()
    $attr.SetColorMatrix($matrix)
    $rect=[Drawing.Rectangle]::new(0,0,$bitmap.Width,$bitmap.Height)
    $g.DrawImage($layer,$rect,0,0,$rect.Width,$rect.Height,[Drawing.GraphicsUnit]::Pixel,$attr)
    $attr.Dispose()
    $layer.Dispose()
  }
}
$bitmap.Save($env:HUB_PAINT_OUTPUT,[Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bitmap.Dispose()