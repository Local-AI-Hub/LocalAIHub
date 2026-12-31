const path=require('path');
const {spawn}=require('child_process');
const {createInterface}=require('readline');
// PowerShell's late-bound COM marshaller cannot return GUIDs. Declare the
// initial dual-interface slots through each GUID getter in Windows SDK order.
function openProbe(adapter){
  const {address}=adapter;
  if(process.platform!=='win32'||!require('net').isIPv4(address))throw Error();
  const script=String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport,Guid("DCB00005-570F-4A9B-8D69-199FDBA5723B"),InterfaceType(ComInterfaceType.InterfaceIsDual)]
interface Conn {void GetNetwork();void Internet();void Connected();void Connectivity();void ConnectionId();Guid GetAdapterId();}
[ComImport,Guid("DCB00002-570F-4A9B-8D69-199FDBA5723B"),InterfaceType(ComInterfaceType.InterfaceIsDual)]
interface Net {void Name();void SetName();void Description();void SetDescription();Guid GetNetworkId();}
public static class IDs {public static Guid Adapter(object c){return ((Conn)c).GetAdapterId();}public static Guid Network(object n){return ((Net)n).GetNetworkId();}}
"@
$m=[Activator]::CreateInstance([type]::GetTypeFromCLSID([guid]'DCB00C01-570F-4A9B-8D69-199FDBA5723B'))

while ([Console]::ReadLine() -eq 'check') {
$matchesFound=@(foreach($a in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()){
 if($a.OperationalStatus -ne 'Up' -or $a.NetworkInterfaceType -notin 'Ethernet','Wireless80211') {continue}
 if($a.GetIPProperties().UnicastAddresses.Address.IPAddressToString -notcontains '${address}'){continue}
 $p="HKLM:\SYSTEM\CurrentControlSet\Control\Network\{4D36E972-E325-11CE-BFC1-08002BE10318}\$($a.Id)\Connection"
 if((Get-ItemProperty -LiteralPath $p).PnpInstanceID -notmatch '^(PCI|USB)\\'){continue}
 foreach($c in $m.GetNetworkConnections()){
   if([IDs]::Adapter($c) -ne [guid]$a.Id){continue}
   $n=$c.GetNetwork()
   $id=[IDs]::Network($n)
   if(!$c.IsConnected -or $n.GetCategory() -ne 1 -or $id -eq [guid]::Empty){throw 'Not private'}
   ([guid]$a.Id).ToString()+'|'+$id.ToString()
 }
})
if($matchesFound.Count -ne 1){throw 'Unknown network'}
[Console]::WriteLine($matchesFound[0])
}
`;
  // One helper per protected listener. EOF also ends it if Hub exits abruptly.
  const child=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout});
  let pending,closed=false;
  function close(){
    if(closed)return;
    closed=true;
    lines.close();
    child.stdin.destroy();
    child.kill();
    if(pending){clearTimeout(pending.timer);pending.reject(Error());pending=null;}
  }
  child.once('error',close);
  child.once('exit',close);
  child.stdin.on('error',close);
  lines.on('error',close);
  lines.on('line',value=>{
    if(!pending||!/^[a-f0-9-]{36}\|[a-f0-9-]{36}$/i.test(value))return close();
    clearTimeout(pending.timer);
    pending.resolve(value);
    pending=null;
  });
  return {close,read(){
    return new Promise((resolve,reject)=>{
      if(closed||pending)return reject(Error());
      pending={resolve,reject,timer:setTimeout(close,12000)};
      child.stdin.write('check\n');
    });
  }};
}
async function profile(adapter){
  const probe=openProbe(adapter);
  try{return await probe.read();}finally{probe.close();}
}
module.exports={profile,openProbe};
