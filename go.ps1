$ErrorActionPreference = "Stop"
try {
    $num = Read-Host "Episode number? (Press Enter for ep_1, or type 2 / 3)"
    if ([string]::IsNullOrWhiteSpace($num)) { $num = "1" }
    $ep = "ep_$($num.Trim())"

    $src = "D:\gemini\DPROJECTSDWNLD"
    $dst = "D:\PROJECTS\STORY-ONE-USA\episodes\$ep"

    Set-Location "D:\PROJECTS\STORY-ONE-USA"
    Write-Host "`nSyncing with GitHub..." -ForegroundColor Cyan
    cmd /c "git pull --rebase --autostash origin main"

    New-Item -ItemType Directory -Force -Path $dst | Out-Null

    Add-Type -AssemblyName System.Drawing
    $imgs = Get-ChildItem -Path $src -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -match '\.(jpg|jpeg|png)$' -and $_.BaseName -notmatch '^ref' } |
        Sort-Object Name

    if ($imgs.Count -gt 0) {
        Remove-Item "$dst\*.png", "$dst\*.mp4" -Force -ErrorAction SilentlyContinue
        $i = 1
        foreach ($f in $imgs) {
            $orig = [System.Drawing.Image]::FromFile($f.FullName)
            $bmp = New-Object System.Drawing.Bitmap(1080, 1920)
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.DrawImage($orig, 0, 0, 1080, 1920)
            $g.Dispose()
            $orig.Dispose()

            $out = Join-Path $dst ("{0:D2}.png" -f $i)
            $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
            $bmp.Dispose()
            Remove-Item $f.FullName -Force
            Write-Host "OK: $($f.Name) -> $(Split-Path $out -Leaf)" -ForegroundColor Green
            $i++
        }
    }

    $vids = Get-ChildItem -Path $src -Filter "*.mp4" -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime
    if ($vids.Count -gt 0 -and (Test-Path "$dst\episode.json")) {
        $epJson = Get-Content "$dst\episode.json" -Raw | ConvertFrom-Json
        $targetNums = @($epJson.scenes | Where-Object { $_.animateInFlow -eq $true } | ForEach-Object { [int]$_.sceneNumber })
        $idx = 0
        foreach ($v in $vids) {
            if ($v.BaseName -match '^\d{1,2}$') {
                $vNum = [int]$v.BaseName
            } elseif ($idx -lt $targetNums.Count) {
                $vNum = $targetNums[$idx]
            } else {
                break
            }
            $vOut = Join-Path $dst ("{0:D2}.mp4" -f $vNum)
            Move-Item $v.FullName $vOut -Force
            Write-Host "VIDEO: $($v.Name) -> $(Split-Path $vOut -Leaf)" -ForegroundColor Cyan
            $idx++
        }
    }

    $readyPngs = @(Get-ChildItem -Path $dst -Filter "*.png" -ErrorAction SilentlyContinue | Sort-Object Name)
    Write-Host "`nImages Ready in ${ep}: $($readyPngs.Count)/18" -ForegroundColor Yellow

    if ($readyPngs.Count -gt 0) {
        $cols = 6; $rows = 3; $cellW = 270; $cellH = 480
        $grid = New-Object System.Drawing.Bitmap(($cols * $cellW), ($rows * $cellH))
        $gg = [System.Drawing.Graphics]::FromImage($grid)
        $gg.Clear([System.Drawing.Color]::Black)
        $font = New-Object System.Drawing.Font("Arial", 22, [System.Drawing.FontStyle]::Bold)

        for ($k = 0; $k -lt [Math]::Min($readyPngs.Count, 18); $k++) {
            $col = $k % $cols
            $row = [Math]::Floor($k / $cols)
            $img = [System.Drawing.Image]::FromFile($readyPngs[$k].FullName)
            $gg.DrawImage($img, ($col * $cellW), ($row * $cellH), $cellW, $cellH)
            $img.Dispose()
            $gg.DrawString(("{0:D2}" -f ($k + 1)), $font, [System.Drawing.Brushes]::Yellow, ($col * $cellW + 10), ($row * $cellH + 10))
        }

        $previewPath = Join-Path $env:TEMP "story_one_preview_$ep.jpg"
        $grid.Save($previewPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
        $gg.Dispose()
        $grid.Dispose()
        Start-Process $previewPath
    }

    $ans = Read-Host "`nPress ENTER to GitHub Push & Render $ep (or type N to cancel)"
    if ($ans -notmatch '^[Nn]') {
        cmd /c "git add . && git commit -m `"Render $ep`" && git push"
        Write-Host "`nDone! GitHub Actions render started." -ForegroundColor Green
    } else {
        Write-Host "Cancelled." -ForegroundColor Yellow
    }
} catch {
    Write-Host "`nERROR DETAILS: $($_.Exception.Message)" -ForegroundColor Red
}
