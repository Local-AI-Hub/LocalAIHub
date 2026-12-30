const {execFile} = require('child_process');
const {promisify} = require('util');
const crypto = require('crypto');
const path = require('path');

// Use Windows' in-memory CertificateRequest. No certificate store, trust changes or key files.
async function issue(address) {
  if (require('net').isIPv4(address) === false) throw Error('Choose an IPv4 address.');
  const command = [
    "$ErrorActionPreference='Stop'",
    '$key=[Security.Cryptography.RSA]::Create(2048)',
    "$req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Local AI Hub',$key,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)",
    '$san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()',
    "$san.AddIpAddress([Net.IPAddress]::Parse('"+address+"'))",
    '$req.CertificateExtensions.Add($san.Build())',
    '$now=[DateTimeOffset]::UtcNow',
    '$cert=$req.CreateSelfSigned($now.AddMinutes(-10),$now.AddDays(365))',
    '$p=$key.ExportParameters($true)',
    'foreach($v in @("Modulus","Exponent","D","P","Q","DP","DQ","InverseQ")){[Convert]::ToBase64String($p.$v)}',
    '[Convert]::ToBase64String($cert.RawData)'
  ].join(';');
  const {stdout} = await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',command], {windowsHide:true,timeout:20000});
  const parts = stdout.trim().split(/\s+/);
  const cert = new crypto.X509Certificate(Buffer.from(parts.pop(),'base64')).toString();
  const jwk = {kty:'RSA'};
  'n e d p q dp dq qi'.split(' ').forEach((k,i)=>jwk[k]=Buffer.from(parts[i],'base64').toString('base64url'));
  const key = crypto.createPrivateKey({key:jwk,format:'jwk'}).export({type:'pkcs8',format:'pem'});
  return {cert,key,address};
}

function vault() {
  const {app,safeStorage} = require('electron');
  const fs = require('fs');
  const file = path.join(app.getPath('userData'),'phone-v1.bin');
  if (!safeStorage.isEncryptionAvailable()) throw Error('Windows credential protection is unavailable.');
  return {
    read:()=> fs.existsSync(file) ? JSON.parse(safeStorage.decryptString(fs.readFileSync(file))) : {devices:[]},
    write(data) {
      fs.writeFileSync(file+'.tmp',safeStorage.encryptString(JSON.stringify(data)),{flush:true});
      fs.renameSync(file+'.tmp',file);
    }
  };
}
module.exports={issue,vault};
