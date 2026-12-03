param([Parameter(Mandatory)][string]$Adb,[string]$Serial='emulator-5564')
$ErrorActionPreference='Stop'
$component='local.multiverso.luma.android/.MainActivity'
$file='/sdcard/luma-r74-layout.xml'
$auto=(& $Adb -s $Serial shell settings get system accelerometer_rotation).Trim()
$rotation=(& $Adb -s $Serial shell settings get system user_rotation).Trim()
function Assert-Navigation([int]$orientation,[string]$direction){
    & $Adb -s $Serial shell settings put system user_rotation $orientation | Out-Null
    $limit=(Get-Date).AddSeconds(25)
    do{
        & $Adb -s $Serial shell uiautomator dump $file | Out-Null
        [xml]$ui=(& $Adb -s $Serial shell cat $file) -join ''
        $homeTabNode=$ui.SelectSingleNode('//node[@text="Inicio"]')
        $movies=$ui.SelectSingleNode('//node[@text="Películas"]')
        $series=$ui.SelectSingleNode('//node[@text="Series"]')
        $list=$ui.SelectSingleNode('//node[@text="Mi lista"]')
        $search=$ui.SelectSingleNode('//node[@text="Buscar"]')
        if($homeTabNode -and $movies -and $series -and $list -and $search) {
            $y=[int]([regex]::Match($homeTabNode.bounds,'^\[\d+,(\d+)').Groups[1].Value)
            $app=$ui.SelectSingleNode('//node[@package="local.multiverso.luma.android"]')
            $height=[int]([regex]::Match($app.bounds,',([0-9]+)\]$').Groups[1].Value)
            if($height -gt 0 -and (($orientation -eq 0 -and $y -gt $height/2) -or ($orientation -eq 1 -and $y -lt $height/2))){
                "$direction : Inicio, Películas, Series, Mi lista y Buscar. y=$y / alto=$height"
                return
            }
        }
        Start-Sleep -Milliseconds 600
    }while((Get-Date) -lt $limit)
    throw "No se confirmó la navegación en $direction"
}
try{
    & $Adb -s $Serial shell settings put system accelerometer_rotation 0 | Out-Null
    & $Adb -s $Serial shell am start -W -n $component | Out-Null
    Assert-Navigation 0 'Vertical'
    Assert-Navigation 1 'Horizontal'
}finally{
    & $Adb -s $Serial shell settings put system user_rotation $rotation | Out-Null
    & $Adb -s $Serial shell settings put system accelerometer_rotation $auto | Out-Null
}

