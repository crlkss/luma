param([Parameter(Mandatory)][string]$Adb,[string]$Serial='emulator-5564',[int]$Runs=8)
$ErrorActionPreference='Stop'
$package='local.multiverso.luma.android'
$component="$package/.MainActivity"
$result=@()
for($i=0;$i -lt $Runs;$i++){
    & $Adb -s $Serial shell am force-stop $package | Out-Null
    foreach($kind in @('cold','hot')){
        if($kind -eq 'hot'){& $Adb -s $Serial shell input keyevent KEYCODE_HOME | Out-Null}
        $lines=& $Adb -s $Serial shell am start -W -n $component
        $timeField=if($kind -eq 'hot'){'WaitTime'}else{'TotalTime'}
        $line=($lines|Select-String ("^"+$timeField+': (\d+)$') | Select-Object -First 1)
        if(!$line){throw "El inicio $kind falló: $lines"}
        $result+=@{mode=$kind;ms=[int]$line.Matches[0].Groups[1].Value}
    }
}
$result | ConvertTo-Json

